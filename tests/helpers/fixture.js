// Тестовая база: схема, подразделения, период и пользователи с синтетическими ИИН.
import { MongoClient } from 'mongodb';
import session from 'express-session';
import request from 'supertest';
import { config } from '../../src/config.js';
import { connect, getDb } from '../../src/db/client.js';
import { bootstrap } from '../../src/server.js';
import { createApp } from '../../src/app.js';
import { completeIin, maskIin } from '../../src/domain/iin.js';
import { iinCrypto } from '../../src/services/iinCrypto.js';

/** true, если MongoDB доступна (иначе интеграционные тесты пропускаются). */
export async function mongoAvailable() {
  const c = new MongoClient(config.mongoUri, { serverSelectionTimeoutMS: 1500 });
  try {
    await c.connect();
    await c.db('admin').command({ ping: 1 });
    return true;
  } catch {
    return false;
  } finally {
    await c.close().catch(() => {});
  }
}

export async function setupDb() {
  if (!config.mongoDb.endsWith('_test')) throw new Error(`Тесты удаляют базу; имя должно оканчиваться на _test: ${config.mongoDb}`);
  await connect();
  await getDb().dropDatabase();
  const db = await bootstrap();
  await db.collection('settings').updateOne({ _id: 'global' }, { $set: { allowedDomains: ['example.edu.kz'] } });
  const school = (await db.collection('departments').insertOne({ code: 'S', type: 'school', name: { ru: 'Школа', kz: 'Мектеп', en: 'School' }, parentId: null })).insertedId;
  const dA = (await db.collection('departments').insertOne({ code: 'S-A', type: 'department', name: { ru: 'Кафедра А', kz: 'А кафедрасы', en: 'Dept A' }, parentId: school })).insertedId;
  const other = (await db.collection('departments').insertOne({ code: 'X', type: 'school', name: { ru: 'Другая', kz: 'Басқа', en: 'Other' }, parentId: null })).insertedId;
  await db.collection('periods').insertOne({
    academicYear: '2026-2027', semester: 1, startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-12-31T23:59:59Z'), norm: { conduct: 1, receive: 1 },
  });

  let seq = 100;
  const user = async (login, roles, departmentId, extra = {}) => {
    let iin;
    do iin = completeIin(`880101${String(seq++).padStart(5, '0')}`); while (!iin);
    const doc = {
      oidcSub: `demo|${login}@example.edu.kz`, email: `${login}@example.edu.kz`, fullName: `Тест ${login}`, roles, active: true,
      departmentId, headOfDepartmentId: null, position: 'Преподаватель',
      iinEnc: iinCrypto.encrypt(iin), iinHash: iinCrypto.hash(iin), iinMasked: maskIin(iin),
      profileComplete: true, uiLang: null, lastLoginAt: null, createdAt: new Date(), ...extra,
    };
    doc._id = (await db.collection('users').insertOne(doc)).insertedId;
    return doc;
  };
  return {
    db,
    admin: await user('admin', ['admin', 'teacher'], dA),
    head: await user('head', ['head', 'teacher'], school, { headOfDepartmentId: school }),
    outsideHead: await user('head2', ['head', 'teacher'], other, { headOfDepartmentId: other }),
    observer: await user('observer', ['teacher'], dA),
    observed: await user('observed', ['teacher'], dA),
    stranger: await user('stranger', ['teacher'], dA),
  };
}

export function newApp() {
  return createApp({ sessionStore: new session.MemoryStore() });
}

const csrfOf = (html) => /name="csrf-token" content="([^"]+)"/.exec(html)?.[1];

/** Клиент с сессией: вход демо-пользователем, затем csrf для форм и API. */
export async function loginAs(app, user) {
  const agent = request.agent(app);
  const page = await agent.get('/login');
  let csrf = csrfOf(page.text);
  await agent.post('/auth/demo').type('form').send({ _csrf: csrf, userId: String(user._id) }).expect(302);
  const after = await agent.get('/notifications').expect(200);
  csrf = csrfOf(after.text);
  return { agent, csrf };
}
