// Ошибки, найденные при проверке кода: каждая сначала воспроизведена здесь. База своя (_rev_test).
import './helpers/env.js';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { mongoAvailable, setupDb, newApp, loginAs } from './helpers/fixture.js';
import { fullContent } from './helpers/content.js';
import { disconnect } from '../src/db/client.js';
import { config } from '../src/config.js';
import { sanitizeContent } from '../src/domain/validation.js';
import { signingErrors } from '../src/services/approval.js';
import { parseFilter } from '../src/services/filters.js';
import { computeAnalytics } from '../src/services/analytics.js';
import { viewHelpers } from '../src/viewHelpers.js';
import * as reports from '../src/services/reports.js';

config.mongoDb = config.mongoDb.replace(/_test$/, '_rev_test');
const available = await mongoAvailable();
const skip = available ? false : 'MongoDB недоступна (MONGODB_URI)';

let fx;
let app;
const clients = {};
const col = (n) => fx.db.collection(n);
const form = (c, url, body = {}) => c.agent.post(url).type('form').send({ _csrf: c.csrf, ...body });

before(async () => {
  if (!available) return;
  fx = await setupDb();
  await col('periods').insertOne({
    academicYear: '2025-2026', semester: 2, startDate: new Date('2026-01-12T00:00:00Z'), endDate: new Date('2026-05-31T23:59:59Z'), norm: { conduct: 3, receive: 3 },
  });
  app = newApp();
  for (const k of ['admin', 'head', 'observer', 'observed']) clients[k] = await loginAs(app, fx[k]);
});

after(async () => {
  mock.timers.reset();
  if (available) await disconnect();
});

/** Подтверждённый лист через обычные запросы. */
async function confirmed(date) {
  const res = await form(clients.observer, '/sheets', { observedId: String(fx.observed._id), lang: 'ru' }).expect(302);
  const id = res.headers.location.split('/').pop();
  await clients.observer.agent.put(`/api/sheets/${id}`).set('X-CSRF-Token', clients.observer.csrf).send(fullContent(date)).expect(200);
  await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(302);
  await form(clients.observed, `/sheets/${id}/confirm`, { demoKey: 'own' }).expect(302);
  return new ObjectId(id);
}

test('дата прошлого учебного года не проходит проверку перед подписью', { skip }, async () => {
  const codes = async (date) => (await signingErrors(sanitizeContent(fullContent(date)))).map((e) => e.code);
  assert.deepEqual(await codes('2026-03-10'), ['date_before_year']);
  assert.deepEqual(await codes('2026-09-01'), []);
});

test('сегодняшнее число — по времени Казахстана, а не по UTC', { skip }, async () => {
  // 24 декабря 01:30 в Астане, а по UTC ещё 23-е
  mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-23T20:30:00Z') });
  try {
    assert.deepEqual(await signingErrors(sanitizeContent(fullContent('2026-12-24'))), []);
    assert.equal((await signingErrors(sanitizeContent(fullContent('2026-12-25'))))[0].code, 'date_future');
  } finally {
    mock.timers.reset();
  }
  assert.equal(viewHelpers.fdt(new Date('2026-12-23T20:30:00Z')), '24.12.2026 01:30');
});

test('план сравнивается с нормой выбранного семестра, без фильтра — только за текущий', { skip }, async () => {
  const id = await confirmed('2026-12-01');
  const old = await confirmed('2026-12-02');
  const prev = await col('periods').findOne({ academicYear: '2025-2026' });
  await col('sheets').updateOne({ _id: old }, { $set: { periodId: prev._id, 'general.date': new Date('2026-03-10T00:00:00Z') } });
  const row = async (q) => {
    const a = await computeAnalytics(parseFilter(q), fx.admin);
    return { ...a.plan.find((p) => p.id.equals(fx.observer._id)), total: a.total };
  };
  const past = await row({ academicYear: '2025-2026', semester: '2' });
  assert.deepEqual([past.conducted, past.normConduct, past.done], [1, 3, false]);
  const all = await row({});
  assert.deepEqual([all.total, all.conducted, all.normConduct], [2, 1, 1]);
  await col('sheets').deleteMany({ _id: { $in: [id, old] } });
});

test('настройки: напоминание можно поставить на 0 дней; свой домен нельзя убрать случайно', { skip }, async () => {
  await form(clients.admin, '/admin/settings', { allowedDomains: 'other.kz', responseDays: '5', reminderDaysBefore: '0', holidays: '' }).expect(302);
  const s = await col('settings').findOne({ _id: 'global' });
  assert.equal(s.reminderDaysBefore, 0);
  assert.deepEqual([...s.allowedDomains].sort(), ['example.edu.kz', 'other.kz']);
});

test('периоды: пересечение дат отклоняется, новый период подхватывает уже созданные листы', { skip }, async () => {
  const period = { academicYear: '2026-2027', semester: '2', startDate: '2027-01-11', endDate: '2027-05-31', normConduct: '2', normReceive: '2' };
  await form(clients.admin, '/admin/periods', { ...period, startDate: '2026-12-01' }).expect(409);
  const { insertedId } = await col('sheets').insertOne({
    ...(await col('sheets').findOne({})) ?? {}, _id: new ObjectId(), number: 'OBS-2027-0001', verifyToken: 'rev-period', status: 'draft', revision: 0, lang: 'ru',
    templateId: new ObjectId(), templateVersion: 1, observerId: fx.observer._id, observedId: fx.observed._id, createdAt: new Date(),
    periodId: null, general: { date: new Date('2027-02-01T00:00:00Z') },
  });
  await form(clients.admin, '/admin/periods', period).expect(302);
  const p = await col('periods').findOne({ academicYear: '2026-2027', semester: 2 });
  assert.equal(String((await col('sheets').findOne({ _id: insertedId })).periodId), String(p._id));
  await col('sheets').deleteOne({ _id: insertedId });
});

test('после входа открывается страница, на которую вела ссылка', { skip }, async () => {
  for (const url of ['/notifications', '/profile', '/my/observed']) {
    const agent = request.agent(app);
    await agent.get(url).expect(302).expect('location', '/login');
    await agent.get(`/api/sheets/${fx.observer._id}/check`).expect(401); // не страница: адрес возврата не меняет
    const csrf = /name="csrf-token" content="([^"]+)"/.exec((await agent.get('/login')).text)[1];
    await agent.post('/auth/demo').type('form').send({ _csrf: csrf, userId: String(fx.observer._id) }).expect(302).expect('location', url);
  }
});

test('устаревшая вкладка: вход просит повторить, остальные формы объясняют причину', { skip }, async () => {
  const agent = request.agent(app);
  await agent.get('/login');
  await agent.post('/auth/demo').type('form').send({ _csrf: 'old', userId: String(fx.observer._id) }).expect(302).expect('location', '/login?error=err_csrf');
  const page = await agent.get('/login?error=err_csrf').expect(200);
  assert.match(page.text, /Страница устарела/);
  const res = await clients.observer.agent.post('/logout').type('form').send({ _csrf: 'old' }).expect(403);
  assert.match(res.text, /Страница устарела/);
});

test('отчёт, прерванный перезапуском, не висит вечно в статусе «формируется»', { skip }, async () => {
  const { insertedId } = await col('reports').insertOne({ params: {}, authorId: fx.admin._id, status: 'pending', createdAt: new Date() });
  await reports.failInterruptedReports();
  assert.equal((await col('reports').findOne({ _id: insertedId })).status, 'failed');
});

test('PDF без второй подписи не попадает в постоянный кэш', { skip }, async () => {
  const id = await confirmed('2026-12-03');
  const sig = await col('signatures').findOne({ sheetId: id, role: 'observed' });
  await col('signatures').deleteOne({ _id: sig._id }); // момент между сменой статуса и записью подписи
  await clients.observer.agent.get(`/sheets/${id}/pdf/ru`).expect(200);
  assert.equal(await col('storage.files').countDocuments({ 'metadata.sheetId': id, 'metadata.kind': 'print' }), 0);
  await col('signatures').insertOne(sig);
  await clients.observer.agent.get(`/sheets/${id}/pdf/ru`).expect(200);
  assert.equal(await col('storage.files').countDocuments({ 'metadata.sheetId': id, 'metadata.kind': 'print' }), 1);
});

test('руководитель видит подразделение посещённого и за пределами своей зоны', { skip }, async () => {
  const id = await confirmed('2026-12-04');
  const other = await col('departments').findOne({ code: 'X' });
  await col('sheets').updateOne({ _id: id }, { $set: { departmentId: other._id } });
  const page = await clients.head.agent.get('/admin/registry').expect(200);
  assert.match(page.text, /<td>Другая<\/td>/);
});
