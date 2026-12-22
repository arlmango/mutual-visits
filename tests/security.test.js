// Проверки по итогам аудита безопасности. База своя (суффикс _sec_test): файлы тестов идут параллельно.
import './helpers/env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { mongoAvailable, setupDb, newApp, loginAs } from './helpers/fixture.js';
import { fullContent } from './helpers/content.js';
import { disconnect } from '../src/db/client.js';
import { config } from '../src/config.js';
import { safeBack } from '../src/routes/auth.js';
import { loginWithClaims } from '../src/auth/login.js';
import { sanitizeContent } from '../src/domain/validation.js';

config.mongoDb = config.mongoDb.replace(/_test$/, '_sec_test');
const available = await mongoAvailable();
const skip = available ? false : 'MongoDB недоступна (MONGODB_URI)';

let fx;
let app;
const clients = {};

before(async () => {
  if (!available) return;
  fx = await setupDb();
  app = newApp();
  for (const k of ['admin', 'observer', 'observed']) clients[k] = await loginAs(app, fx[k]);
});

after(async () => {
  if (available) await disconnect();
});

const form = (c, url, body = {}) => c.agent.post(url).type('form').send({ _csrf: c.csrf, ...body });

test('возврат после смены языка — только на свой сайт', () => {
  for (const bad of ['//evil.kz', '/\\evil.kz', '/\t/evil.kz', '/\n/evil.kz', 'https://evil.kz', 'evil', ['//a', '/b'], undefined]) {
    assert.equal(safeBack(bad), '/', String(bad));
  }
  assert.equal(safeBack('/admin/registry'), '/admin/registry');
});

test('неверные типы полей не попадают в лист', () => {
  const c = sanitizeContent({ general: { timeFrom: ['10:00'], discipline: { toString: 1 } } });
  assert.equal(c.general.timeFrom, '');
  assert.equal(c.general.discipline, '');
});

test('чужая учётная запись IdP с тем же email не получает профиль', { skip }, async () => {
  await fx.db.collection('users').updateOne({ _id: fx.stranger._id }, { $set: { oidcSub: 'idp|original' } });
  const req = { session: { regenerate: (cb) => cb() } };
  await assert.rejects(loginWithClaims(req, { sub: 'idp|attacker', email: fx.stranger.email, name: 'X' }), { code: 'err_account_link' });
  assert.equal((await fx.db.collection('users').findOne({ _id: fx.stranger._id })).oidcSub, 'idp|original');
});

test('CSRF: не-ASCII токен и пустое тело дают 403, а не 500; healthz не создаёт сессию', { skip }, async () => {
  const c = clients.observer;
  await c.agent.post('/logout').type('form').send({ _csrf: 'ж'.repeat(c.csrf.length) }).expect(403);
  await c.agent.post('/logout').expect(403);
  const health = await request(app).get('/healthz').expect(200);
  assert.equal(health.headers['set-cookie'], undefined);
  await request(app).get('/login?error=constructor').expect(200);
  const page = await c.agent.get('/my/visited').expect(200);
  assert.equal(page.headers['cache-control'], 'no-store');
});

test('нельзя указать в профиле чужой ИИН', { skip }, async () => {
  const { iinCrypto } = await import('../src/services/iinCrypto.js');
  await form(clients.observer, '/profile', {
    departmentId: String(fx.observer.departmentId), position: 'Преподаватель', iin: iinCrypto.decrypt(fx.observed.iinEnc),
  }).expect(400);
  assert.equal((await fx.db.collection('users').findOne({ _id: fx.observer._id })).iinHash, fx.observer.iinHash);
});

test('дубликат в справочнике — 409, а не 500', { skip }, async () => {
  await form(clients.admin, '/admin/departments', { code: 'S', name_ru: 'Дубль' }).expect(409);
});

test('лист не подтверждается, если подписи сделаны в разных режимах', { skip }, async () => {
  const res = await form(clients.observer, '/sheets', { observedId: String(fx.observed._id), lang: 'ru' }).expect(302);
  const id = res.headers.location.split('/').pop();
  await clients.observer.agent.put(`/api/sheets/${id}`).set('X-CSRF-Token', clients.observer.csrf)
    .send(fullContent()).expect(200);
  await form(clients.observer, `/sheets/${id}/sign`, { demoKey: 'own' }).expect(302);
  const _id = new ObjectId(id);
  await fx.db.collection('signatures').updateOne({ sheetId: _id }, { $set: { mode: 'ncanode' } });
  await form(clients.observed, `/sheets/${id}/confirm`, { demoKey: 'own' }).expect(409);
  assert.equal((await fx.db.collection('sheets').findOne({ _id })).status, 'pending');
  assert.equal(await fx.db.collection('signatures').countDocuments({ sheetId: _id }), 1);
});
