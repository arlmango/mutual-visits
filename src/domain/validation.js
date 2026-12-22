// Приём черновика (белый список полей, приведение типов) и проверки перед
// подписанием (раздел 4.3 ТЗ). Свободный текст сохраняется как есть — на языке ввода.
import { STRUCTURE, ALL_CRITERIA } from './formTemplate.js';

const LIMITS = { short: 300, long: 4000, item: 2000 };
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function str(v, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/\u0000/g, '').trim().slice(0, max);
}

function int(v) {
  if (v === '' || v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 10000 ? n : null;
}

function oneOf(v, list) {
  return list.includes(v) ? v : null;
}

function manyOf(v, list) {
  const arr = Array.isArray(v) ? v : v == null || v === '' ? [] : [v];
  return [...new Set(arr.filter((x) => list.includes(x)))];
}

export function parseDate(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v !== 'string' || !DATE_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : d;
}

function list(v) {
  const arr = Array.isArray(v) ? v : [];
  const out = arr.slice(0, STRUCTURE.maxListItems).map((x) => str(x, LIMITS.item));
  while (out.length < STRUCTURE.maxListItems) out.push('');
  return out;
}

/**
 * Нормализует присланное содержимое листа. Неизвестные поля отбрасываются,
 * неверные значения превращаются в пустые — черновик может быть неполным.
 */
export function sanitizeContent(input = {}) {
  const g = input.general ?? {};
  const p = input.purpose ?? {};
  const e = input.engagement ?? {};
  const scoresIn = input.scores ?? {};
  const scores = {};
  for (const code of ALL_CRITERIA) {
    const raw = scoresIn[code];
    const n = raw === '' || raw == null ? null : Number(raw);
    scores[code] = STRUCTURE.scale.includes(n) ? n : null;
  }
  return {
    general: {
      date: parseDate(g.date),
      discipline: str(g.discipline, LIMITS.short),
      group: str(g.group, LIMITS.short),
      topic: str(g.topic, LIMITS.short),
      enrolled: int(g.enrolled),
      present: int(g.present),
      lessonType: oneOf(g.lessonType, STRUCTURE.lessonTypes),
      room: str(g.room, LIMITS.short),
      timeFrom: TIME_RE.test(str(g.timeFrom, 5)) ? str(g.timeFrom, 5) : '',
      timeTo: TIME_RE.test(str(g.timeTo, 5)) ? str(g.timeTo, 5) : '',
    },
    purpose: {
      text: str(p.text, LIMITS.long),
      visitType: oneOf(p.visitType, STRUCTURE.visitTypes),
      otherText: str(p.otherText, LIMITS.short),
    },
    scores,
    engagement: {
      level: oneOf(e.level, STRUCTURE.engagementLevels),
      activities: manyOf(e.activities, STRUCTURE.activities),
      activitiesOther: str(e.activitiesOther, LIMITS.short),
    },
    practice: manyOf(input.practice, STRUCTURE.practiceElements),
    strengths: list(input.strengths),
    recommendations: list(input.recommendations),
    conclusion: oneOf(input.conclusion, STRUCTURE.conclusions),
  };
}

/**
 * Проверки перед подписанием (4.3.4). Возвращает массив ошибок { field, code };
 * пустой массив — лист можно подписывать.
 * @param ctx.today Date — «сегодня» (UTC-полночь сравнивается по дате)
 * @param ctx.academicYearStart Date|null — начало учебного года
 */
export function validateForSigning(content, ctx = {}) {
  const errors = [];
  const add = (field, code) => errors.push({ field, code });
  const g = content.general ?? {};

  for (const f of ['discipline', 'group', 'topic', 'room']) if (!g[f]) add(`general.${f}`, 'required');
  if (!g.lessonType) add('general.lessonType', 'required');
  if (g.enrolled == null) add('general.enrolled', 'required');
  if (g.present == null) add('general.present', 'required');
  if (g.enrolled != null && g.present != null && g.present > g.enrolled) add('general.present', 'present_gt_enrolled');
  if (!g.timeFrom || !g.timeTo) add('general.time', 'required');
  else if (g.timeFrom >= g.timeTo) add('general.time', 'time_order');

  const date = g.date ? new Date(g.date) : null;
  if (!date) add('general.date', 'required');
  else {
    const today = ctx.today ?? new Date();
    const todayStr = today.toISOString().slice(0, 10);
    const dateStr = date.toISOString().slice(0, 10);
    if (dateStr > todayStr) add('general.date', 'date_future');
    if (ctx.academicYearStart && dateStr < new Date(ctx.academicYearStart).toISOString().slice(0, 10)) {
      add('general.date', 'date_before_year');
    }
  }

  const p = content.purpose ?? {};
  if (!p.text) add('purpose.text', 'required');
  if (!p.visitType) add('purpose.visitType', 'required');
  else if (p.visitType === 'other' && !p.otherText) add('purpose.otherText', 'required');

  for (const code of ALL_CRITERIA) {
    const v = content.scores?.[code];
    if (!STRUCTURE.scale.includes(v)) add(`scores.${code}`, 'score_missing');
  }

  if (!content.engagement?.level) add('engagement.level', 'required');
  if (content.engagement?.activities?.includes('other') && !content.engagement.activitiesOther) {
    add('engagement.activitiesOther', 'required');
  }
  if (!STRUCTURE.conclusions.includes(content.conclusion)) add('conclusion', 'required');
  if (!(content.strengths ?? []).some((s) => s && s.trim())) add('strengths', 'at_least_one');
  if (!(content.recommendations ?? []).some((s) => s && s.trim())) add('recommendations', 'at_least_one');

  return errors;
}

/** Поля, составляющие «содержимое» листа (защищены после подписи). */
export const CONTENT_FIELDS = ['general', 'purpose', 'scores', 'engagement', 'practice', 'strengths', 'recommendations', 'conclusion'];

export function pickContent(sheet) {
  return Object.fromEntries(CONTENT_FIELDS.map((k) => [k, sheet[k]]));
}
