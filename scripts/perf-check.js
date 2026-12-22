// Проверка нагрузки из ТЗ: 1000 пользователей и 5000 листов. Работает в отдельной базе
// <MONGODB_DB>_perf и удаляет её. Запуск: npm run perf
import 'dotenv/config';
import { execFileSync } from 'node:child_process';

const dbName = `${process.env.MONGODB_DB || 'mutual_visits'}_perf`;
process.env.MONGODB_DB = dbName;
process.env.NODE_ENV = 'test';
execFileSync(process.execPath, ['scripts/seed.js'], { stdio: 'ignore', env: process.env });

const { ObjectId } = await import('mongodb');
const { connect, disconnect } = await import('../src/db/client.js');
const { parseFilter } = await import('../src/services/filters.js');
const { computeAnalytics } = await import('../src/services/analytics.js');
const { buildReport, registryRows } = await import('../src/services/exports.js');
const { renderForLang } = await import('../src/services/documents.js');

const db = await connect();
try {
  const users = db.collection('users');
  const sheets = db.collection('sheets');
  const base = await users.findOne({ email: 'a.serikov@example.edu.kz' });
  const admin = await users.findOne({ email: 'admin@example.edu.kz' });
  const extra = Array.from({ length: 1000 - await users.countDocuments() }, (_, i) => ({
    ...base, _id: new ObjectId(), oidcSub: `perf|${i}`, email: `perf${i}@example.edu.kz`,
    fullName: `Преподаватель ${String(i).padStart(4, '0')}`, iinHash: `perf${i}`,
  }));
  await users.insertMany(extra);
  const sample = await sheets.find({ status: 'confirmed' }).toArray();
  const need = 5000 - await sheets.countDocuments();
  await sheets.insertMany(Array.from({ length: need }, (_, i) => {
    const o = extra[i % extra.length];
    const v = extra[(i * 7 + 1) % extra.length];
    return {
      ...sample[i % sample.length], _id: new ObjectId(), number: `OBS-2026-${10000 + i}`, verifyToken: `perf-${i}`,
      observerId: o._id, observerName: o.fullName, observedId: v._id, observedName: v.fullName,
    };
  }));

  const time = async (name, limitSec, fn) => {
    const t0 = performance.now();
    await fn();
    const sec = (performance.now() - t0) / 1000;
    console.log(`${sec <= limitSec ? 'OK ' : 'МЕДЛЕННО'} ${name}: ${sec.toFixed(2)} с (норма ${limitSec} с)`);
    if (sec > limitSec) process.exitCode = 1;
  };
  const f = parseFilter({});
  console.log(`Пользователей: ${await users.countDocuments()}, листов: ${await sheets.countDocuments()}`);
  await time('реестр', 2, () => registryRows(f, admin, 200));
  await time('аналитика', 2, () => computeAnalytics(f, admin));
  // Страницы целиком, как их получает браузер.
  const { default: request } = await import('supertest');
  const { createApp } = await import('../src/app.js');
  const agent = request.agent(createApp());
  const token = (html) => html.match(/name="_csrf" value="([^"]+)"/)[1];
  const csrf = token((await agent.get('/login')).text); // сначала страница: она выдаёт cookie сессии
  await agent.post('/auth/demo').type('form').send({ _csrf: csrf, userId: String(admin._id) }).expect(302);
  for (const [name, url] of [['страница реестра', '/admin/registry?page=3'], ['страница аналитики', '/admin/analytics']]) {
    await time(name, 2, async () => {
      const res = await agent.get(url).expect(200);
      console.log(`   ${url}: ${Math.round(res.text.length / 1024)} КБ`);
    });
  }
  await time('один PDF', 5, () => renderForLang(sample[0], 'kz'));
  await time('общий отчёт PDF + XLSX', 60, () => buildReport(f, admin, 'ru'));
} finally {
  await db.dropDatabase();
  await disconnect();
}
