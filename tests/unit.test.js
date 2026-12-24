// Модульные тесты правил: переходы статусов, проверки перед подписью, ИИН,
// рабочие дни, полнота трёх языковых версий формы и интерфейса.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATUS, checkAction, isOverdue, annulsObserverSignature } from '../src/domain/workflow.js';
import { sanitizeContent, validateForSigning } from '../src/domain/validation.js';
import { isValidIin, completeIin, maskIin, createIinCrypto } from '../src/domain/iin.js';
import { addBusinessDays } from '../src/domain/workdays.js';
import { TRANSLATIONS, STRUCTURE, ALL_CRITERIA } from '../src/domain/formTemplate.js';
import { UI } from '../src/domain/i18n.js';
import { fullContent } from './helpers/content.js';

const OBSERVER = 'a'.repeat(24);
const OBSERVED = 'b'.repeat(24);
const OTHER = 'c'.repeat(24);
const sheet = (status, extra = {}) => ({ status, observerId: OBSERVER, observedId: OBSERVED, ...extra });

test('переходы статусов: допустимые действия', () => {
  assert.deepEqual(checkAction('sign', sheet('draft'), OBSERVER), { ok: true, to: STATUS.PENDING });
  assert.deepEqual(checkAction('sign', sheet('returned'), OBSERVER), { ok: true, to: STATUS.PENDING });
  assert.deepEqual(checkAction('sign', sheet('withdrawn'), OBSERVER), { ok: true, to: STATUS.PENDING });
  assert.deepEqual(checkAction('withdraw', sheet('pending'), OBSERVER), { ok: true, to: STATUS.WITHDRAWN });
  assert.deepEqual(checkAction('return', sheet('pending'), OBSERVED, { reason: 'Неверная дата' }), { ok: true, to: STATUS.RETURNED });
  assert.deepEqual(checkAction('confirm', sheet('pending'), OBSERVED), { ok: true, to: STATUS.CONFIRMED });
  assert.equal(checkAction('delete', sheet('draft'), OBSERVER).ok, true);
});

test('переходы статусов: содержимое нельзя менять после подписи', () => {
  for (const s of ['pending', 'confirmed']) {
    assert.equal(checkAction('edit', sheet(s), OBSERVER).reason, 'invalid_status');
    assert.equal(checkAction('sign', sheet(s), OBSERVER).reason, 'invalid_status');
    assert.equal(checkAction('delete', sheet(s), OBSERVER).reason, 'invalid_status');
  }
  assert.equal(checkAction('edit', sheet('draft'), OBSERVER).ok, true);
  assert.equal(checkAction('confirm', sheet('confirmed'), OBSERVED).reason, 'invalid_status');
  assert.equal(checkAction('withdraw', sheet('confirmed'), OBSERVER).reason, 'invalid_status');
  assert.equal(checkAction('return', sheet('draft'), OBSERVED, { reason: 'x' }).reason, 'invalid_status');
});

test('переходы статусов: права участников', () => {
  assert.equal(checkAction('confirm', sheet('pending'), OBSERVER).reason, 'forbidden', 'наблюдатель не подтверждает сам');
  assert.equal(checkAction('return', sheet('pending'), OBSERVER, { reason: 'x' }).reason, 'forbidden');
  assert.equal(checkAction('withdraw', sheet('pending'), OBSERVED).reason, 'forbidden');
  assert.equal(checkAction('edit', sheet('draft'), OBSERVED).reason, 'forbidden');
  assert.equal(checkAction('sign', sheet('draft'), OTHER).reason, 'forbidden');
  assert.equal(checkAction('edit', sheet('draft', { deletedAt: new Date() }), OBSERVER).reason, 'deleted');
  assert.equal(checkAction('fly', sheet('draft'), OBSERVER).reason, 'unknown_action');
});

test('возврат требует причину; возврат и отзыв аннулируют подпись наблюдателя', () => {
  assert.equal(checkAction('return', sheet('pending'), OBSERVED).reason, 'reason_required');
  assert.equal(checkAction('return', sheet('pending'), OBSERVED, { reason: '   ' }).reason, 'reason_required');
  assert.equal(annulsObserverSignature('return'), true);
  assert.equal(annulsObserverSignature('withdraw'), true);
  assert.equal(annulsObserverSignature('confirm'), false);
});

test('отметка «Просрочен»', () => {
  const now = new Date('2026-12-10T12:00:00Z');
  assert.equal(isOverdue(sheet('pending', { dueAt: new Date('2026-12-09') }), now), true);
  assert.equal(isOverdue(sheet('pending', { dueAt: new Date('2026-12-11') }), now), false);
  assert.equal(isOverdue(sheet('confirmed', { dueAt: new Date('2026-12-01') }), now), false);
});

test('проверки перед подписью: полный лист проходит', () => {
  const c = sanitizeContent(fullContent());
  assert.deepEqual(validateForSigning(c, { today: new Date('2026-12-18'), academicYearStart: new Date('2026-09-01') }), []);
});

test('проверки перед подписью: обязательные поля, оценки, числа, даты', () => {
  const input = fullContent();
  input.general.present = 40; // больше, чем по списку
  input.general.date = '2027-01-10'; // в будущем
  input.general.topic = '';
  input.general.timeFrom = '11:00';
  input.scores.M3 = '';
  input.strengths = ['', '', ''];
  input.purpose.visitType = 'other';
  input.purpose.otherText = '';
  const errors = validateForSigning(sanitizeContent(input), { today: new Date('2026-12-18'), academicYearStart: new Date('2026-09-01') });
  const has = (field, code) => errors.some((e) => e.field === field && e.code === code);
  assert.ok(has('general.present', 'present_gt_enrolled'));
  assert.ok(has('general.date', 'date_future'));
  assert.ok(has('general.topic', 'required'));
  assert.ok(has('general.time', 'time_order'));
  assert.ok(has('scores.M3', 'score_missing'));
  assert.ok(has('strengths', 'at_least_one'));
  assert.ok(has('purpose.otherText', 'required'));

  const early = fullContent();
  early.general.date = '2026-08-20';
  const e2 = validateForSigning(sanitizeContent(early), { today: new Date('2026-12-18'), academicYearStart: new Date('2026-09-01') });
  assert.ok(e2.some((e) => e.code === 'date_before_year'));
});

test('нормализация черновика: только коды, лишние поля отброшены, текст — как введён', () => {
  const c = sanitizeContent({
    general: { lessonType: 'Лекция', enrolled: '-5', date: '2026-02-30', topic: 'Тақырып <b>' },
    scores: { P1: '7', P2: '2', ZZ: 1 },
    engagement: { activities: ['group', 'hack', 'group'] },
    conclusion: 'C9',
    status: 'confirmed',
  });
  assert.equal(c.general.lessonType, null, 'текстовая подпись вместо кода не принимается');
  assert.equal(c.general.enrolled, null);
  assert.equal(c.general.date, null, 'несуществующая дата');
  assert.equal(c.general.topic, 'Тақырып <b>', 'свободный текст хранится как есть (экранируется при выводе)');
  assert.equal(c.scores.P1, null);
  assert.equal(c.scores.P2, 2);
  assert.equal('ZZ' in c.scores, false);
  assert.deepEqual(c.engagement.activities, ['group']);
  assert.equal(c.conclusion, null);
  assert.equal('status' in c, false);
  assert.equal(c.strengths.length, STRUCTURE.maxListItems);
});

test('ИИН: контрольный разряд, маска, шифрование и HMAC', () => {
  const iin = completeIin('88031230100');
  assert.ok(iin && isValidIin(iin));
  const broken = iin.slice(0, 11) + String((Number(iin[11]) + 1) % 10);
  assert.equal(isValidIin(broken), false);
  assert.equal(isValidIin('12345'), false);
  assert.equal(maskIin('900101300012'), '9001******12');
  const c = createIinCrypto('enc-key', 'hmac-key');
  const blob = c.encrypt(iin);
  assert.ok(!blob.includes(iin), 'ИИН не хранится открытым текстом');
  assert.equal(c.decrypt(blob), iin);
  assert.notEqual(c.encrypt(iin), blob, 'случайный IV');
  assert.equal(c.hash(iin), c.hash(iin));
  assert.notEqual(c.hash(iin), createIinCrypto('enc-key', 'other').hash(iin));
  assert.throws(() => createIinCrypto('', 'x'));
});

test('срок ответа в рабочих днях с учётом выходных и праздников', () => {
  // пятница 2026-12-11 + 5 рабочих дней = пятница 2026-12-18
  assert.equal(addBusinessDays(new Date('2026-12-11T10:00:00Z'), 5).toISOString().slice(0, 10), '2026-12-18');
  // с праздниками 16 и 17 декабря срок сдвигается на вторник 2026-12-22
  // понедельник 02:00 в Астане — ещё воскресенье по UTC; срок считается от местного понедельника
  const astana = (d) => new Date(d.getTime() + 5 * 3600e3).toISOString().slice(0, 10);
  assert.equal(astana(addBusinessDays(new Date('2026-12-06T21:00:00Z'), 5, [], astana)), '2026-12-14');
  assert.equal(addBusinessDays(new Date('2026-12-11T10:00:00Z'), 5, ['2026-12-16', '2026-12-17']).toISOString().slice(0, 10), '2026-12-22');
});

function keyPaths(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? keyPaths(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

test('шаблон формы: RU/KZ/EN содержат одинаковый набор текстов для всех кодов', () => {
  const ru = keyPaths(TRANSLATIONS.ru).sort();
  for (const lang of ['kz', 'en']) assert.deepEqual(keyPaths(TRANSLATIONS[lang]).sort(), ru, `ключи ${lang}`);
  for (const lang of ['ru', 'kz', 'en']) {
    const tr = TRANSLATIONS[lang];
    for (const c of ALL_CRITERIA) assert.ok(tr.criteria[c]?.trim(), `${lang}: критерий ${c}`);
    for (const c of STRUCTURE.conclusions) assert.ok(tr.conclusions[c]?.trim(), `${lang}: заключение ${c}`);
    for (const c of STRUCTURE.activities) assert.ok(tr.activities[c]?.trim(), `${lang}: вид деятельности ${c}`);
    for (const c of STRUCTURE.practiceElements) assert.ok(tr.practiceElements[c]?.trim(), `${lang}: элемент практики ${c}`);
    for (const c of STRUCTURE.lessonTypes) assert.ok(tr.lessonTypes[c]?.trim(), `${lang}: вид занятия ${c}`);
    for (const c of STRUCTURE.engagementLevels) assert.ok(tr.engagementLevels[c]?.trim(), `${lang}: вовлечённость ${c}`);
    for (const c of STRUCTURE.visitTypes) assert.ok(tr.visitTypes[c]?.trim(), `${lang}: цель ${c}`);
  }
});

test('интерфейс: строки RU/KZ/EN совпадают по ключам', () => {
  const ru = Object.keys(UI.ru).sort();
  assert.deepEqual(Object.keys(UI.kz).sort(), ru);
  assert.deepEqual(Object.keys(UI.en).sort(), ru);
});
