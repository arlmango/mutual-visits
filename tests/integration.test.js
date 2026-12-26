// Интеграционные тесты через HTTP (supertest) на отдельной базе MongoDB:
// серверные проверки доступа, переходы статусов, неизменяемость после подписи,
// отклонение подписей, журнал аудита. Без доступной MongoDB тесты пропускаются.
import './helpers/env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { mongoAvailable, setupDb, newApp, loginAs } from './helpers/fixture.js';
import { fullContent } from './helpers/content.js';
import { disconnect } from '../src/db/client.js';

const available = await mongoAvailable();
const skip = available ? false : 'MongoDB недоступна (MONGODB_URI)';

let fx;
let app;
const clients = {};

before(async () => {
  if (!available) return;
  fx = await setupDb();
  app = newApp();
  for (const k of ['admin', 'head', 'outsideHead', 'observer', 'observed', 'stranger']) clients[k] = await loginAs(app, fx[k]);
});

after(async () => {
  if (available) await disconnect();
});

const form = (c, url, body = {}) => c.agent.post(url).type('form').send({ _csrf: c.csrf, ...body });
const putJson = (c, url, body) => c.agent.put(url).set('X-CSRF-Token', c.csrf).set('Accept', 'application/json').send(body);
const sheetDoc = (id) => fx.db.collection('sheets').findOne({ _id: id });

async function newSheet(observerKey = 'observer', observedKey = 'observed') {
  const res = await form(clients[observerKey], '/sheets', { observedId: String(fx[observedKey]._id), lang: 'ru' }).expect(302);
  const id = res.headers.location.split('/').pop();
  return { id, oid: new ObjectId(id) };
}

async function filledAndSigned() {
  const { id, oid } = await newSheet();
  await putJson(clients.observer, `/api/sheets/${id}`, fullContent()).expect(200);
  await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(302);
  assert.equal((await sheetDoc(oid)).status, 'pending');
  return { id, oid };
}

test('без входа — редирект на вход, API — 401; без CSRF — 403', { skip }, async () => {
  const request = (await import('supertest')).default;
  await request(app).get('/admin/users').expect(302).expect('location', '/login');
  await request(app).put('/api/sheets/000000000000000000000000').send({}).expect(403); // нет CSRF
  await clients.observer.agent.post('/sheets').type('form').send({ observedId: String(fx.observed._id) }).expect(403);
});

test('административные функции закрыты для преподавателя', { skip }, async () => {
  for (const url of ['/admin/registry', '/admin/analytics', '/admin/reports', '/admin/audit', '/admin/users', '/admin/settings', '/admin/templates', '/admin/registry/export.xlsx']) {
    await clients.observer.agent.get(url).expect(403);
  }
  await form(clients.observer, `/admin/users/${fx.observer._id}`, { roles: ['teacher', 'admin'] }).expect(403);
  await clients.head.agent.get('/admin/registry').expect(200);
  await clients.head.agent.get('/admin/audit').expect(403); // журнал — только администратору
  await clients.head.agent.get('/admin/users').expect(403);
  await clients.admin.agent.get('/admin/users').expect(200);
});

test('первый вход: домен вне разрешённых отклоняется, новому пользователю — только роль преподавателя', { skip }, async () => {
  const request = (await import('supertest')).default;
  const a = request.agent(app);
  const csrf = /name="csrf-token" content="([^"]+)"/.exec((await a.get('/login')).text)[1];
  const bad = await a.post('/auth/demo').type('form').send({ _csrf: csrf, email: 'evil@gmail.com', fullName: 'X' }).expect(302);
  assert.match(bad.headers.location, /error=err_domain/);
  assert.match((await a.get(bad.headers.location).expect(200)).text, /заканчивается на @example\.edu\.kz/);
  assert.equal(await fx.db.collection('users').countDocuments({ email: 'evil@gmail.com' }), 0);
  assert.ok(await fx.db.collection('auditLog').findOne({ action: 'login_denied', 'details.email': 'evil@gmail.com' }));
  await a.post('/auth/demo').type('form').send({ _csrf: csrf, email: 'new.person@example.edu.kz', fullName: 'Новый', roles: 'admin' }).expect(302);
  const u = await fx.db.collection('users').findOne({ email: 'new.person@example.edu.kz' });
  assert.deepEqual(u.roles, ['teacher']);
  assert.equal(u.profileComplete, false);
});

test('нельзя выбрать себя посещённым', { skip }, async () => {
  const res = await form(clients.observer, '/sheets', { observedId: String(fx.observer._id) });
  assert.equal(res.status, 400);
});

test('нельзя подписать неполный лист; ошибки возвращаются списком', { skip }, async () => {
  const { id, oid } = await newSheet();
  const draft = fullContent();
  draft.general.present = 99;
  draft.scores.P1 = '';
  await putJson(clients.observer, `/api/sheets/${id}`, draft).expect(200);
  const check = await clients.observer.agent.get(`/api/sheets/${id}/check`).expect(200);
  assert.equal(check.body.ok, false);
  assert.ok(check.body.errors.some((e) => e.code === 'present_gt_enrolled'));
  assert.ok(check.body.errors.some((e) => e.field === 'scores.P1'));
  const res = await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(302);
  assert.match(res.headers.location, /error=err_validation/);
  assert.equal((await sheetDoc(oid)).status, 'draft');
});

test('черновик видит и меняет только наблюдатель', { skip }, async () => {
  const { id } = await newSheet();
  await clients.observed.agent.get(`/sheets/${id}`).expect(403);
  await clients.stranger.agent.get(`/sheets/${id}`).expect(403);
  await clients.head.agent.get(`/sheets/${id}`).expect(403);
  await putJson(clients.observed, `/api/sheets/${id}`, fullContent()).expect((r) => assert.ok([403, 404].includes(r.status)));
  await clients.observer.agent.get(`/sheets/${id}`).expect(200);
});

test('подпись с чужим ИИН, отозванным или просроченным сертификатом отклоняется и журналируется', { skip }, async () => {
  const { id, oid } = await newSheet();
  await putJson(clients.observer, `/api/sheets/${id}`, fullContent()).expect(200);
  for (const [key, code] of [['other_iin', 'sigerr_iin_mismatch'], ['revoked', 'sigerr_revoked'], ['expired', 'sigerr_expired'], ['forged', 'sigerr_invalid']]) {
    const res = await form(clients.observer, `/sheets/${id}/sign`, { demoKey: key }).expect(302);
    assert.match(res.headers.location, new RegExp(`error=${code}`), key);
  }
  assert.equal((await sheetDoc(oid)).status, 'draft');
  assert.equal(await fx.db.collection('signatures').countDocuments({ sheetId: oid }), 0);
  assert.equal(await fx.db.collection('auditLog').countDocuments({ action: 'sheet_sign_rejected', objectId: oid }), 4);
});

test('после подписи содержимое не меняется; посещённый видит лист; подтверждение', { skip }, async () => {
  const { id, oid } = await filledAndSigned();
  const before = await sheetDoc(oid);
  assert.ok(before.originalFileId && before.originalSha256 && before.dueAt);
  // правка, повторная подпись и удаление после подписи запрещены
  await putJson(clients.observer, `/api/sheets/${id}`, { ...fullContent(), conclusion: 'C4' }).expect(409);
  await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(409);
  await form(clients.observer, `/sheets/${id}/delete`).expect(409);
  assert.equal((await sheetDoc(oid)).conclusion, 'C1');
  // наблюдатель не может подтвердить за посещённого, посторонний не видит
  await form(clients.observer, `/sheets/${id}/confirm`, { demoKey: 'own' }).expect(403);
  await clients.stranger.agent.get(`/sheets/${id}`).expect(403);
  await clients.observed.agent.get(`/sheets/${id}`).expect(200);
  // руководитель видит листы своего подразделения на согласовании, чужой — нет
  await clients.head.agent.get(`/sheets/${id}`).expect(200);
  await clients.outsideHead.agent.get(`/sheets/${id}`).expect(403);

  await form(clients.observed, `/sheets/${id}/confirm`, { demoKey: 'own', comment: 'Согласен' }).expect(302);
  const s = await sheetDoc(oid);
  assert.equal(s.status, 'confirmed');
  assert.equal(s.observedComment, 'Согласен');
  assert.equal(s.originalSha256, before.originalSha256, 'посещённый подписал тот же PDF');
  const sigs = await fx.db.collection('signatures').find({ sheetId: oid }).toArray();
  assert.deepEqual(sigs.map((x) => x.role).sort(), ['observed', 'observer']);
  assert.ok(sigs.every((x) => x.mode === 'demo' && x.legal === false && x.docSha256 === before.originalSha256));
  const hist = await fx.db.collection('statusHistory').find({ sheetId: oid }).sort({ at: 1 }).toArray();
  assert.deepEqual(hist.map((h) => h.to), ['draft', 'pending', 'confirmed']);
  for (const a of ['sheet_create', 'sheet_sign', 'sheet_submit', 'sheet_confirm']) {
    assert.ok(await fx.db.collection('auditLog').findOne({ action: a, objectId: oid }), a);
  }
  // документы: оригинал и контейнер с пометкой «без юридической силы»
  const pdf = await clients.observed.agent.get(`/sheets/${id}/original.pdf`).buffer(true).expect(200);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
  const cont = await clients.observer.agent.get(`/sheets/${id}/signature`).expect(200);
  const json = Buffer.isBuffer(cont.body) ? JSON.parse(cont.body.toString('utf8')) : cont.body;
  assert.equal(json.legal, false);
  assert.equal(json.signers.length, 2);
  // после подтверждения ничего не меняется
  await form(clients.observed, `/sheets/${id}/return`, { reason: 'поздно' }).expect(409);
  await form(clients.observer, `/sheets/${id}/withdraw`).expect(409);
  // публичная проверка по QR
  const v = await (await import('supertest')).default(app).get(`/verify/${s.verifyToken}`).expect(200);
  assert.match(v.text, new RegExp(s.number));
});

test('возврат требует причину, аннулирует подпись; после исправления — повторная подпись', { skip }, async () => {
  const { id, oid } = await filledAndSigned();
  await form(clients.observed, `/sheets/${id}/return`, { reason: '  ' }).expect(400);
  assert.equal((await sheetDoc(oid)).status, 'pending');
  await form(clients.observed, `/sheets/${id}/return`, { reason: 'Неверно указана группа' }).expect(302);
  let s = await sheetDoc(oid);
  assert.equal(s.status, 'returned');
  assert.equal(s.returnReason, 'Неверно указана группа');
  const annulled = await fx.db.collection('signatures').findOne({ sheetId: oid, role: 'observer' });
  assert.equal(annulled.status, 'annulled');
  // наблюдатель исправляет и подписывает заново
  await putJson(clients.observer, `/api/sheets/${id}`, { ...fullContent(), general: { ...fullContent().general, group: 'SE-2302' } }).expect(200);
  await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(302);
  s = await sheetDoc(oid);
  assert.equal(s.status, 'pending');
  assert.equal(s.general.group, 'SE-2302');
  assert.equal(await fx.db.collection('signatures').countDocuments({ sheetId: oid, role: 'observer', status: 'valid' }), 1);
  const hist = await fx.db.collection('statusHistory').find({ sheetId: oid }).sort({ at: 1 }).toArray();
  assert.deepEqual(hist.map((h) => h.to), ['draft', 'pending', 'returned', 'pending']);
  assert.equal(hist[2].comment, 'Неверно указана группа');
  assert.ok(await fx.db.collection('auditLog').findOne({ action: 'sheet_return', objectId: oid }));
});

test('отзыв наблюдателем: подпись аннулирована, лист снова редактируемый', { skip }, async () => {
  const { id, oid } = await filledAndSigned();
  await form(clients.observed, `/sheets/${id}/withdraw`).expect(403);
  await form(clients.observer, `/sheets/${id}/withdraw`).expect(302);
  assert.equal((await sheetDoc(oid)).status, 'withdrawn');
  assert.equal((await fx.db.collection('signatures').findOne({ sheetId: oid })).status, 'annulled');
  await putJson(clients.observer, `/api/sheets/${id}`, fullContent()).expect(200);
});

test('MongoDB-валидатор отклоняет оценку вне шкалы и лист «сам себе»', { skip }, async () => {
  const s = await fx.db.collection('sheets').findOne({});
  await assert.rejects(fx.db.collection('sheets').updateOne({ _id: s._id }, { $set: { 'scores.P1': 7 } }), /Document failed validation/);
  await assert.rejects(fx.db.collection('sheets').updateOne({ _id: s._id }, { $set: { observedId: s.observerId } }), /Document failed validation/);
});

test('ИИН в базе не хранится открытым текстом', { skip }, async () => {
  const docs = await fx.db.collection('users').find({ iinEnc: { $ne: null } }).toArray();
  for (const u of docs) {
    assert.match(u.iinEnc, /^v1:/);
    assert.match(u.iinMasked, /^\d{4}\*{6}\d{2}$/);
    assert.equal(JSON.stringify(u).match(/\b\d{12}\b/), null);
  }
});
