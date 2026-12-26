// Режим ЭЦП (SIGNATURE_MODE=ncanode) целиком через HTTP: sign-data → CMS из
// «NCALayer» (OpenSSL, тестовые ключи с ИИН) → проверка в имитаторе NCANode →
// один CMS-контейнер с двумя подписями → повторная проверка по QR.
// Пропускается без MongoDB или без OpenSSL ≥ 3.4.
import './helpers/env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { mongoAvailable, setupDb, newApp, loginAs } from './helpers/fixture.js';
import { fullContent } from './helpers/content.js';
import { createPki, opensslAvailable } from './helpers/testpki.js';
import { createMockNcanode } from '../scripts/mock-ncanode.js';
import { disconnect } from '../src/db/client.js';
import { config } from '../src/config.js';
import { iinCrypto } from '../src/services/iinCrypto.js';
import { inspect } from '../src/services/signature/cms.js';
import { publicVerification } from '../src/services/approval.js';

config.mongoDb = config.mongoDb.replace(/_test$/, '_nca_test'); // своя база: файлы тестов идут параллельно
const available = await mongoAvailable();
const skip = !available ? 'MongoDB недоступна (MONGODB_URI)' : !opensslAvailable() ? 'нужен OpenSSL ≥ 3.4' : false;

let fx;
let app;
let pki;
let mock;
let keys;
const clients = {};

before(async () => {
  if (skip) return;
  fx = await setupDb();
  pki = createPki();
  const ca = pki.ca('Test NCA RK');
  const bad = pki.ca('UNTRUSTED CA');
  const iin = (u) => iinCrypto.decrypt(u.iinEnc);
  keys = {
    observer: pki.cert({ issuer: ca, iin: iin(fx.observer), cn: fx.observer.fullName }),
    observed: pki.cert({ issuer: ca, iin: iin(fx.observed), cn: fx.observed.fullName }),
    stranger: pki.cert({ issuer: ca, iin: iin(fx.stranger), cn: fx.stranger.fullName }),
    observerAuth: pki.cert({ issuer: ca, iin: iin(fx.observer), cn: fx.observer.fullName, auth: true }),
    observerExpired: pki.cert({ issuer: ca, iin: iin(fx.observer), cn: fx.observer.fullName, notBefore: '20200101000000Z', notAfter: '20210101000000Z' }),
    observerRevoked: pki.cert({ issuer: ca, iin: iin(fx.observer), cn: fx.observer.fullName }),
    observerUntrusted: pki.cert({ issuer: bad, iin: iin(fx.observer), cn: fx.observer.fullName }),
  };
  mock = createMockNcanode({ revoked: [keys.observerRevoked.serial] });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  config.signatureMode = 'ncanode';
  config.ncanodeUrl = `http://127.0.0.1:${mock.address().port}`;
  app = newApp();
  for (const k of ['observer', 'observed']) clients[k] = await loginAs(app, fx[k]);
});

after(async () => {
  if (skip) return;
  mock.close();
  pki.cleanup();
  await disconnect();
});

const form = (c, url, body = {}) => c.agent.post(url).type('form').send({ _csrf: c.csrf, ...body });
const putJson = (c, url, body) => c.agent.put(url).set('X-CSRF-Token', c.csrf).set('Accept', 'application/json').send(body);
const signError = (res) => new URL(res.headers.location, 'http://x').searchParams.get('error');

async function signData(c, id) {
  const res = await c.agent.get(`/api/sheets/${id}/sign-data`).set('Accept', 'application/json').expect(200);
  return { pdf: Buffer.from(res.body.data, 'base64'), body: res.body };
}

test('ЭЦП: отклонение неподходящих подписей, затем подпись, согласование и проверка контейнера', { skip }, async () => {
  const created = await form(clients.observer, '/sheets', { observedId: String(fx.observed._id), lang: 'ru' }).expect(302);
  const id = created.headers.location.split('/').pop();
  const oid = new ObjectId(id);
  await putJson(clients.observer, `/api/sheets/${id}`, fullContent()).expect(200);

  const { pdf, body } = await signData(clients.observer, id);
  assert.equal(body.iin, iinCrypto.decrypt(fx.observer.iinEnc), 'ИИН для фильтра ключей NCALayer');
  assert.ok(pdf.subarray(0, 5).equals(Buffer.from('%PDF-')));

  const attempt = async (cms) => signError(await form(clients.observer, `/sheets/${id}/sign`, { cms }).expect(302));
  assert.equal(await attempt(pki.sign(pdf, keys.stranger)), 'sigerr_iin_mismatch');
  assert.equal(await attempt(pki.sign(pdf, keys.observerAuth)), 'sigerr_key_usage');
  assert.equal(await attempt(pki.sign(pdf, keys.observerExpired)), 'sigerr_expired');
  assert.equal(await attempt(pki.sign(pdf, keys.observerRevoked)), 'sigerr_revoked');
  assert.equal(await attempt(pki.sign(pdf, keys.observerUntrusted)), 'sigerr_chain');
  assert.equal(await attempt(pki.sign(Buffer.from('другой документ'), keys.observer)), 'sigerr_doc_mismatch');
  assert.equal(await attempt('не base64!'), 'sigerr_invalid');
  assert.equal(await attempt(Buffer.from('not a cms').toString('base64')), 'sigerr_invalid');

  const saved = config.ncanodeUrl;
  config.ncanodeUrl = 'http://127.0.0.1:1';
  assert.equal(await attempt(pki.sign(pdf, keys.observer)), 'sigerr_unavailable');
  config.ncanodeUrl = saved;

  assert.equal((await fx.db.collection('sheets').findOne({ _id: oid })).status, 'draft');
  const rejected = await fx.db.collection('auditLog').countDocuments({ action: 'sheet_sign_rejected', objectId: oid });
  assert.ok(rejected >= 8, 'каждый отказ в журнале аудита');

  // Корректная подпись наблюдателя
  const ok = await form(clients.observer, `/sheets/${id}/sign`, { cms: pki.sign(pdf, keys.observer) }).expect(302);
  assert.equal(ok.headers.location, `/sheets/${id}`);
  const pending = await fx.db.collection('sheets').findOne({ _id: oid });
  assert.equal(pending.status, 'pending');
  const sig = await fx.db.collection('signatures').findOne({ sheetId: oid, role: 'observer', status: 'valid' });
  assert.equal(sig.mode, 'ncanode');
  assert.equal(sig.legal, true);
  assert.equal(sig.certSerial, keys.observer.serial);
  assert.ok(sig.tspTime && sig.cmsFileId);

  // Посещённый подписывает тот же PDF; подпись наблюдателя ему не подходит
  const second = await signData(clients.observed, id);
  assert.equal(second.body.sha256, pending.originalSha256);
  const confirmAttempt = async (cms) => form(clients.observed, `/sheets/${id}/confirm`, { cms, comment: 'Согласен' }).expect(302);
  assert.equal(signError(await confirmAttempt(pki.sign(second.pdf, keys.observer))), 'sigerr_iin_mismatch');
  await confirmAttempt(pki.sign(second.pdf, keys.observed));
  const confirmed = await fx.db.collection('sheets').findOne({ _id: oid });
  assert.equal(confirmed.status, 'confirmed');

  // Один контейнер CMS с двумя подписями над тем же PDF
  const container = await clients.observer.agent.get(`/sheets/${id}/signature`).buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  }).expect(200).expect('content-type', /pkcs7-signature/);
  assert.deepEqual(inspect(container.body), { signers: 2, detached: true, certificates: 3 });

  // Проверка по QR: контейнер повторно проверяется в NCANode
  const v = await publicVerification(confirmed.verifyToken);
  assert.equal(v.integrity, true);
  assert.equal(v.containerOk, true);
  config.ncanodeUrl = 'http://127.0.0.1:1';
  assert.equal((await publicVerification(confirmed.verifyToken)).containerOk, null, 'NCANode недоступен — результат неизвестен');
  config.ncanodeUrl = saved;
});

test('один человек не подписывает лист с обеих сторон из двух профилей', { skip }, async () => {
  const users = fx.db.collection('users');
  const res = await form(clients.observer, '/sheets', { observedId: String(fx.observed._id), lang: 'ru' }).expect(302);
  const id = res.headers.location.split('/').pop();
  await putJson(clients.observer, `/api/sheets/${id}`, fullContent()).expect(200);
  await form(clients.observer, `/sheets/${id}/sign`, { cms: pki.sign((await signData(clients.observer, id)).pdf, keys.observer) }).expect(302);
  assert.equal((await users.findOne({ _id: fx.observer._id })).iinVerified, true, 'подпись подтвердила ИИН');

  const own = ({ iinEnc, iinHash, iinMasked }) => ({ iinEnc, iinHash, iinMasked });
  await users.updateOne({ _id: fx.observer._id }, { $set: { iinEnc: null, iinHash: null, iinMasked: null } });
  await users.updateOne({ _id: fx.observed._id }, { $set: own(fx.observer) });
  const { pdf } = await signData(clients.observed, id);
  const refused = await form(clients.observed, `/sheets/${id}/confirm`, { cms: pki.sign(pdf, keys.observer), comment: '' }).expect(302);
  assert.equal(signError(refused), 'sigerr_same_person');
  assert.equal((await fx.db.collection('sheets').findOne({ _id: new ObjectId(id) })).status, 'pending');
  await users.updateOne({ _id: fx.observed._id }, { $set: own(fx.observed) });
  await users.updateOne({ _id: fx.observer._id }, { $set: own(fx.observer) });
});

test('в базе нет открытого ИИН из сертификата', { skip }, async () => {
  const { getDb } = await import('../src/db/client.js');
  const docs = await getDb().collection('signatures').find().toArray();
  assert.ok(docs.length);
  assert.doesNotMatch(JSON.stringify(docs), /IIN\d{12}/);
});

test('вход по ЭЦП: только свой профиль, одноразовая строка, отозванный ключ не пускает', { skip }, async () => {
  const { default: request } = await import('supertest');
  config.ecpLogin = true;
  const attempt = async (signer, { replay } = {}) => {
    const agent = request.agent(app);
    const csrf = /name="csrf-token" content="([^"]+)"|name="_csrf" value="([^"]+)"/.exec((await agent.get('/login')).text).slice(1).find(Boolean);
    const { body } = await agent.get('/auth/ecp/challenge').expect(200);
    const cms = pki.sign(replay ?? Buffer.from(body.data, 'base64'), signer);
    const res = await agent.post('/auth/ecp').type('form').send({ _csrf: csrf, cms }).expect(302);
    return { agent, location: res.headers.location, signed: Buffer.from(body.data, 'base64') };
  };
  const { decodeBase64 } = await import('../src/services/signature/cms.js');
  const b64 = pki.sign(Buffer.from('x'), keys.observer);
  assert.deepEqual(decodeBase64(`-----BEGIN CMS-----\n${b64}\n-----END CMS-----\n`), Buffer.from(b64, 'base64'), 'PEM от NCALayer');
  const ok = await attempt(keys.observer);
  assert.equal(ok.location, '/');
  await ok.agent.get('/notifications').expect(200);
  assert.equal((await attempt(keys.observerAuth)).location, '/', 'ключ AUTH годится для входа');
  assert.match((await attempt(keys.observer, { replay: ok.signed })).location, /sigerr_doc_mismatch/);
  assert.match((await attempt(keys.observerRevoked)).location, /sigerr_revoked/);
  assert.match((await attempt(keys.observerUntrusted)).location, /sigerr_chain/);
  const unknown = pki.cert({ issuer: pki.ca('Test NCA RK 2'), iin: '880101999999', cn: 'Nobody' });
  assert.match((await attempt(unknown)).location, /err_ecp_unknown/);
  config.ecpLogin = false;
  await request(app).get('/auth/ecp/challenge').expect(404);
});

test('привязка ЭЦП: ИИН берётся из ключа, вводить его не нужно', { skip }, async () => {
  const users = fx.db.collection('users');
  const cleared = { iinEnc: null, iinHash: null, iinMasked: null, profileComplete: false };
  await users.updateOne({ _id: fx.stranger._id }, { $set: cleared });
  const c = await loginAs(app, fx.stranger);
  const link = async (signer, { from = '/profile/ecp/challenge' } = {}) => {
    const { body } = await c.agent.get(from).expect(200);
    const res = await form(c, '/profile/ecp', { cms: pki.sign(Buffer.from(body.data, 'base64'), signer) }).expect(302);
    return res.headers.location;
  };
  const stored = () => users.findOne({ _id: fx.stranger._id });

  const page = await c.agent.get('/profile').expect(200);
  assert.match(page.text, /Привязать ЭЦП/);
  assert.equal(await link(keys.observer), '/profile?error=err_ecp_linked', 'ключ уже привязан к другому профилю');
  assert.equal(await link(keys.observerRevoked), '/profile?error=sigerr_revoked');
  config.ecpLogin = true;
  assert.equal(await link(keys.stranger, { from: '/auth/ecp/challenge' }), '/profile?error=err_ecp_expired', 'подпись для входа не годится для привязки');
  config.ecpLogin = false;
  assert.equal((await form(c, '/profile/ecp', { cms: 'x' }).expect(302)).headers.location, '/profile?error=err_ecp_expired', 'без строки');
  assert.equal((await stored()).iinHash, null);

  assert.equal(await link(keys.stranger), '/profile?linked=1');
  const u = await stored();
  const iin = iinCrypto.decrypt(fx.stranger.iinEnc);
  assert.equal(u.iinHash, iinCrypto.hash(iin));
  assert.equal(iinCrypto.decrypt(u.iinEnc), iin);
  assert.equal(u.profileComplete, true);
  const done = (await c.agent.get('/profile?linked=1').expect(200)).text;
  assert.match(done, /ЭЦП привязана/);
  assert.ok(!done.includes(iin), 'на странице только маска');
  const log = await fx.db.collection('auditLog').find({ objectId: fx.stranger._id }).toArray();
  assert.ok(!JSON.stringify(log).includes(iin));

  // захваченная сессия не привяжет к профилю другой ключ
  const foreign = pki.cert({ issuer: pki.ca('Test NCA RK 3'), iin: '900101300015', cn: 'Чужой' });
  assert.equal(await link(foreign), '/profile?error=err_iin_locked');

  // ИИН, вписанный кем-то вручную, уступает владельцу ключа
  await users.updateOne({ _id: fx.stranger._id }, { $set: { ...cleared, iinVerified: false } });
  await users.updateOne({ _id: fx.head._id }, { $set: { iinEnc: fx.stranger.iinEnc, iinHash: fx.stranger.iinHash, iinMasked: fx.stranger.iinMasked } });
  assert.equal(await link(keys.stranger), '/profile?linked=1');
  assert.equal((await users.findOne({ _id: fx.head._id })).iinHash, null);
  assert.equal((await stored()).iinVerified, true);

  config.signatureMode = 'demo';
  await c.agent.get('/profile/ecp/challenge').expect(404);
  config.signatureMode = 'ncanode';
});
