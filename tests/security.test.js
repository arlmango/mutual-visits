// Проверки по итогам аудита безопасности. База своя (суффикс _sec_test): файлы тестов идут параллельно.
import './helpers/env.js';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import session from 'express-session';
import { ObjectId } from 'mongodb';
import request from 'supertest';
import { mongoAvailable, setupDb, newApp, loginAs } from './helpers/fixture.js';
import { fullContent } from './helpers/content.js';
import { disconnect } from '../src/db/client.js';
import { config } from '../src/config.js';
import { safeBack } from '../src/routes/auth.js';
import { loginWithClaims } from '../src/auth/login.js';
import { sanitizeContent } from '../src/domain/validation.js';
import { createApp } from '../src/app.js';
import { DEV_SECRETS } from '../src/devSecrets.js';
import { createIinCrypto } from '../src/domain/iin.js';
import { iinCrypto } from '../src/services/iinCrypto.js';
import { ensureSecrets, reencrypt } from '../scripts/secrets.js';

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

test('с настоящими людьми приложение не запускается на секретах из открытого кода', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mv-')); // без .env проекта
  const file = fileURLToPath(new URL('../src/config.js', import.meta.url));
  const load = (env) => {
    try {
      execFileSync(process.execPath, [file], { cwd: dir, env: { PATH: process.env.PATH, NODE_ENV: 'development', ...env }, stdio: 'pipe' });
      return 'ok';
    } catch (e) { return String(e.stderr); }
  };
  try {
    assert.equal(load({ SIGNATURE_MODE: 'demo' }), 'ok', 'демонстрация работает без .env');
    assert.match(load({ SIGNATURE_MODE: 'ncanode' }), /npm run secrets/);
    assert.match(load({ SIGNATURE_MODE: 'ncanode', ...DEV_SECRETS }), /npm run secrets/, 'значения из кода, вписанные вручную');
    const { added, values } = ensureSecrets(path.join(dir, '.env'));
    assert.equal(added.length, 3);
    assert.equal(fs.statSync(path.join(dir, '.env')).mode & 0o777, 0o600);
    assert.equal(load({ SIGNATURE_MODE: 'ncanode' }), 'ok');
    assert.deepEqual(ensureSecrets(path.join(dir, '.env')), { added: [], values }, 'повторный запуск ничего не меняет');
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});

test('смена ключей: ИИН перешифрован, отпечаток в подписи соответствует профилю', { skip }, async () => {
  const db = fx.db.client.db(config.mongoDb.replace(/_test$/, '_keys_test'));
  await db.dropDatabase();
  try {
    const from = createIinCrypto('старый ключ шифрования', 'старый ключ отпечатка');
    const to = createIinCrypto('новый ключ шифрования', 'новый ключ отпечатка');
    const iin = iinCrypto.decrypt(fx.observer.iinEnc);
    await db.collection('users').insertMany([{ iinEnc: from.encrypt(iin), iinHash: from.hash(iin) }, { iinEnc: null, iinHash: null }]);
    await db.collection('signatures').insertMany([{ certIinHash: from.hash(iin) }, { certIinHash: from.hash('900101300015') }]);
    assert.deepEqual(await reencrypt(db, from, to), { users: 1, skipped: 0, unreadable: 0, signatures: 2 });
    const u = await db.collection('users').findOne({ iinEnc: { $ne: null } });
    assert.equal(to.decrypt(u.iinEnc), iin);
    const sigs = await db.collection('signatures').find().sort({ _id: 1 }).toArray();
    assert.deepEqual(sigs.map((x) => x.certIinHash), [u.iinHash, null]);
    assert.deepEqual(await reencrypt(db, from, to), { users: 0, skipped: 1, unreadable: 0, signatures: 0 });
  } finally {
    await db.dropDatabase();
  }
});

test('демо-режим не отвечает на чужое имя сайта (DNS rebinding)', { skip }, async () => {
  await request(app).get('/login').set('Host', 'evil.example:3000').expect(421);
  await request(app).get('/login').set('Host', 'localhost:3000').expect(200);
  await request(app).get('/login').set('Host', '[::1]:3000').expect(200);
});

test('старая вкладка не затирает более свежий черновик', { skip }, async () => {
  const res = await form(clients.observer, '/sheets', { observedId: String(fx.observed._id), lang: 'ru' }).expect(302);
  const id = res.headers.location.split('/').pop();
  const put = (body) => clients.observer.agent.put(`/api/sheets/${id}`).set('X-CSRF-Token', clients.observer.csrf).set('Accept', 'application/json').send(body);
  const first = await put({ ...fullContent(), revision: 0 }).expect(200);
  assert.equal(first.body.revision, 1);
  await put({ general: { topic: 'из старой вкладки' }, revision: 0 }).expect(409);
  const sheet = await fx.db.collection('sheets').findOne({ _id: new ObjectId(id) });
  assert.equal(sheet.general.topic, fullContent().general.topic);
  await put({ ...fullContent(), revision: 1 }).expect(200);
});

test('подтверждённый ЭЦП ИИН меняет только администратор', { skip }, async () => {
  const users = fx.db.collection('users');
  await users.updateOne({ _id: fx.observed._id }, { $set: { iinVerified: true } });
  const profile = { departmentId: String(fx.observed.departmentId), position: 'Преподаватель' };
  const res = await form(clients.observed, '/profile', { ...profile, iin: '900101300015' }).expect(400);
  assert.match(res.text, /только администратор/);
  const stored = () => users.findOne({ _id: fx.observed._id });
  assert.equal((await stored()).iinHash, fx.observed.iinHash);
  await form(clients.observed, '/profile', profile).expect(302); // остальные поля меняются

  const reset = `/admin/users/${fx.observed._id}/iin-reset`;
  await form(clients.observer, reset).expect(403);
  assert.equal((await stored()).iinHash, fx.observed.iinHash);
  await form(clients.admin, reset).expect(302);
  assert.equal((await stored()).iinHash, null);
  assert.equal((await stored()).iinVerified, false);
  await users.updateOne({ _id: fx.observed._id }, { $set: { iinEnc: fx.observed.iinEnc, iinHash: fx.observed.iinHash, iinMasked: fx.observed.iinMasked, profileComplete: true } });
});

test('база не принимает второй профиль с тем же ИИН', { skip }, async () => {
  await assert.rejects(fx.db.collection('users').updateOne({ _id: fx.head._id }, { $set: { iinHash: fx.observer.iinHash } }), { code: 11000 });
});

test('лимит запросов считается по пользователю, а не по общему адресу', { skip }, async () => {
  const limited = createApp({ sessionStore: new session.MemoryStore(), limits: { ip: 1000, login: 100, verify: 2, user: 100, heavy: 2 } });
  const [a, b] = [await loginAs(limited, fx.admin), await loginAs(limited, fx.head)];
  const url = '/admin/analytics/export.xlsx';
  await a.agent.get(url).expect(200);
  await a.agent.get(url).expect(200);
  const blocked = await a.agent.get(url).expect(429);
  assert.match(blocked.text, /Слишком много запросов/);
  await b.agent.get(url).expect(200);
});

test('сессия: гость — 30 минут, вход — не дольше суток', { skip }, async () => {
  const store = new session.MemoryStore();
  const own = createApp({ sessionStore: store });
  const guest = await request(own).get('/login').expect(200);
  const left = new Date(/Expires=([^;]+)/.exec(guest.headers['set-cookie'][0])[1]) - Date.now();
  assert.ok(left > 0 && left <= 30 * 60_000, String(left));

  const c = await loginAs(own, fx.observer);
  await c.agent.get('/notifications').expect(200);
  for (const [sid, raw] of Object.entries(store.sessions)) {
    const data = JSON.parse(raw);
    if (data.userId) store.sessions[sid] = JSON.stringify({ ...data, loginAt: Date.now() - 25 * 3600_000 });
  }
  await c.agent.get('/notifications').expect(302).expect('location', '/login');
});

test('общий отчёт: PDF и XLSX с аналитикой, выдача в журнале, второй запуск ждёт первого', { skip }, async () => {
  const reports = fx.db.collection('reports');
  const { insertedId } = await reports.insertOne({ params: {}, authorId: fx.admin._id, status: 'pending', createdAt: new Date() });
  await form(clients.admin, '/admin/reports').expect(409);
  await reports.deleteOne({ _id: insertedId });

  await form(clients.admin, '/admin/reports').expect(302);
  let rep;
  for (let i = 0; i < 100; i += 1) {
    rep = await reports.findOne({ authorId: fx.admin._id }, { sort: { createdAt: -1 } });
    if (rep.status !== 'pending') break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(rep.status, 'ready', rep.error);
  for (const kind of ['pdf', 'xlsx']) {
    const url = `/admin/reports/${rep._id}/${kind}`;
    await clients.observer.agent.get(url).expect(403);
    const file = await clients.admin.agent.get(url).buffer(true).parse((res, cb) => {
      const chunks = [];
      res.on('data', (x) => chunks.push(x)).on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    assert.equal(file.body.subarray(0, kind === 'pdf' ? 4 : 2).toString(), kind === 'pdf' ? '%PDF' : 'PK');
  }
  assert.equal(await fx.db.collection('auditLog').countDocuments({ action: 'report_download', objectId: rep._id }), 2);
});
