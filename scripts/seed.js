// Наполнение БД демонстрационными данными (вымышленные люди и синтетические ИИН).
// ВНИМАНИЕ: удаляет базу MONGODB_DB целиком. Запуск: npm run seed
import { config } from '../src/config.js';
import { connect, getDb, disconnect } from '../src/db/client.js';
import { bootstrap } from '../src/server.js';
import { completeIin, maskIin } from '../src/domain/iin.js';
import { ALL_CRITERIA, STRUCTURE } from '../src/domain/formTemplate.js';
import { iinCrypto } from '../src/services/iinCrypto.js';
import { createSheet, saveDraft } from '../src/services/sheets.js';
import { signAsObserver, confirm, returnSheet, withdraw } from '../src/services/approval.js';
import { addBusinessDays } from '../src/domain/workdays.js';

if (config.isProd && !process.argv.includes('--force')) {
  console.error('Отказ: NODE_ENV=production. Используйте --force, если действительно нужно.');
  process.exit(1);
}

let seed = 20261218;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
const DOMAIN = 'example.edu.kz';

await connect();
console.log(`Очистка базы ${config.mongoDb}…`);
await getDb().dropDatabase();
const db = await bootstrap();

const settingsPatch = { allowedDomains: [DOMAIN], responseDays: 5, reminderDaysBefore: 1, holidays: ['2026-12-16', '2026-12-17'] };
await db.collection('settings').updateOne({ _id: 'global' }, { $set: settingsPatch }, { upsert: true });

const dept = async (code, type, ru, kz, en, parentId = null) =>
  (await db.collection('departments').insertOne({ code, type, name: { ru, kz, en }, parentId })).insertedId;
const sIT = await dept('SIT', 'school', 'Школа информационных технологий', 'Ақпараттық технологиялар мектебі', 'School of Information Technology');
const dCS = await dept('SIT-CS', 'department', 'Кафедра компьютерных наук', 'Компьютерлік ғылымдар кафедрасы', 'Department of Computer Science', sIT);
const dSE = await dept('SIT-SE', 'department', 'Кафедра программной инженерии', 'Бағдарламалық инженерия кафедрасы', 'Department of Software Engineering', sIT);
const sBus = await dept('SB', 'school', 'Школа бизнеса', 'Бизнес мектебі', 'School of Business');
const dMg = await dept('SB-MG', 'department', 'Кафедра менеджмента', 'Менеджмент кафедрасы', 'Department of Management', sBus);

await db.collection('periods').insertMany([
  { academicYear: '2025-2026', semester: 2, startDate: new Date('2026-01-12T00:00:00Z'), endDate: new Date('2026-05-31T23:59:59Z'), norm: { conduct: 2, receive: 1 } },
  { academicYear: '2026-2027', semester: 1, startDate: new Date('2026-09-01T00:00:00Z'), endDate: new Date('2026-12-31T23:59:59Z'), norm: { conduct: 2, receive: 2 } },
  { academicYear: '2026-2027', semester: 2, startDate: new Date('2027-01-11T00:00:00Z'), endDate: new Date('2027-05-31T23:59:59Z'), norm: { conduct: 2, receive: 2 } },
]);

for (const v of ['Базы данных NoSQL', 'Алгоритмы и структуры данных', 'Веб-разработка', 'Менеджмент проектов', 'Introduction to Programming']) {
  await db.collection('catalog').insertOne({ kind: 'discipline', value: v });
}
for (const v of ['SE-2301', 'SE-2302', 'CS-2401', 'BM-2301']) await db.collection('catalog').insertOne({ kind: 'group', value: v });

let iinSeq = 1000;
function synthIin(birth) {
  for (;;) {
    const iin = completeIin(`${birth}3${String(iinSeq++).padStart(4, '0')}`);
    if (iin) return iin;
  }
}
async function user(login, fullName, roles, departmentId, position, birth, extra = {}) {
  const iin = birth ? synthIin(birth) : null;
  const doc = {
    oidcSub: `demo|${login}@${DOMAIN}`, email: `${login}@${DOMAIN}`, fullName, roles, active: true,
    departmentId, headOfDepartmentId: null, position,
    iinEnc: iin ? iinCrypto.encrypt(iin) : null, iinHash: iin ? iinCrypto.hash(iin) : null, iinMasked: iin ? maskIin(iin) : null,
    profileComplete: !!(departmentId && position && iin), uiLang: null, lastLoginAt: null, createdAt: new Date(), ...extra,
  };
  doc._id = (await db.collection('users').insertOne(doc)).insertedId;
  return doc;
}

const admin = await user('admin', 'Администратор Демо', ['admin', 'teacher'], dCS, 'Методист', '800101');
const head = await user('head.sit', 'Руководитель ШИТ Демо', ['head', 'teacher'], sIT, 'Декан школы', '750505', { headOfDepartmentId: sIT });
const T = [
  await user('a.serikov', 'Сериков Арман (демо)', ['teacher'], dCS, 'Старший преподаватель', '880312'),
  await user('m.ivanova', 'Иванова Мария (демо)', ['teacher'], dCS, 'Доцент', '850721'),
  await user('d.zhumabaeva', 'Жумабаева Динара (демо)', ['teacher'], dSE, 'Ассистент-профессор', '900215'),
  await user('o.petrov', 'Петров Олег (демо)', ['teacher'], dSE, 'Преподаватель', '920930'),
  await user('e.kassymov', 'Касымов Ерлан (демо)', ['teacher'], dSE, 'Старший преподаватель', '870101'),
  await user('a.smith', 'Smith Anna (demo)', ['teacher'], dMg, 'Senior Lecturer', '830606'),
  await user('a.nurlanova', 'Нурланова Алия (демо)', ['teacher'], dMg, 'Преподаватель', '940404'),
];
await user('new.teacher', 'Новиков Илья (профиль не заполнен)', ['teacher'], null, null, null);
const everyone = [admin, head, ...T];

const reqOf = (u) => ({ user: u, ip: '127.0.0.1' });
const texts = {
  ru: { purpose: 'Плановое взаимопосещение по графику кафедры.', s: ['Чёткая структура занятия', 'Активное вовлечение студентов'], r: ['Больше времени на рефлексию', 'Добавить формирующее оценивание'] },
  kz: { purpose: 'Кафедра кестесі бойынша жоспарлы өзара қатысу.', s: ['Сабақ құрылымы нақты', 'Студенттер белсенді қатысты'], r: ['Рефлексияға көбірек уақыт бөлу', 'Қалыптастырушы бағалауды қосу'] },
  en: { purpose: 'Scheduled peer observation according to the department plan.', s: ['Clear lesson structure', 'Students were actively engaged'], r: ['Allow more time for reflection', 'Add formative assessment'] },
};

function content(lang, date, bias) {
  const scores = Object.fromEntries(ALL_CRITERIA.map((c) => [c, Math.max(0, Math.min(3, Math.round(bias + (rnd() - 0.5) * 2)))]));
  const avg = Object.values(scores).reduce((a, b) => a + b, 0) / ALL_CRITERIA.length;
  const enrolled = 20 + Math.floor(rnd() * 15);
  const tx = texts[lang];
  return {
    general: {
      date, discipline: pick(['Базы данных NoSQL', 'Алгоритмы и структуры данных', 'Веб-разработка', 'Менеджмент проектов', 'Introduction to Programming']),
      group: pick(['SE-2301', 'SE-2302', 'CS-2401', 'BM-2301']), topic: pick(['Агрегации в MongoDB', 'Индексы и производительность', 'REST API', 'Agile-практики', 'Recursion']),
      enrolled, present: enrolled - Math.floor(rnd() * 5), lessonType: pick(STRUCTURE.lessonTypes),
      room: pick(['C1.2.240', 'B2.1.105', 'Online (Teams)', 'Lab 3.3']), timeFrom: '10:00', timeTo: '10:50',
    },
    purpose: { text: tx.purpose, visitType: pick(['scheduled', 'scheduled', 'follow_up', 'after_comments']), otherText: '' },
    scores,
    engagement: { level: avg > 2.4 ? 'high' : avg > 1.8 ? 'active' : avg > 1.2 ? 'moderate' : 'low', activities: STRUCTURE.activities.filter(() => rnd() < 0.35 ).filter((a) => a !== 'other'), activitiesOther: '' },
    practice: STRUCTURE.practiceElements.filter(() => rnd() < 0.4),
    strengths: [tx.s[0], rnd() < 0.5 ? tx.s[1] : '', ''],
    recommendations: [tx.r[0], rnd() < 0.5 ? tx.r[1] : '', ''],
    conclusion: avg > 2.3 ? 'C1' : avg > 1.7 ? 'C2' : avg > 1.2 ? 'C3' : 'C4',
  };
}

async function backdate(sheetId, date, { submittedDays = 1, confirmDays = null } = {}) {
  const submittedAt = new Date(date.getTime() + submittedDays * 864e5 + 15 * 3600e3);
  const set = { submittedAt, dueAt: addBusinessDays(submittedAt, 5, settingsPatch.holidays) };
  if (confirmDays != null) set.confirmedAt = new Date(submittedAt.getTime() + confirmDays * 864e5);
  await db.collection('sheets').updateOne({ _id: sheetId }, { $set: set });
  await db.collection('signatures').updateMany({ sheetId, role: 'observer' }, { $set: { signedAt: submittedAt, tspTime: submittedAt } });
  if (set.confirmedAt) await db.collection('signatures').updateMany({ sheetId, role: 'observed' }, { $set: { signedAt: set.confirmedAt, tspTime: set.confirmedAt } });
  return set;
}

let made = 0;
const pairs = [];
for (const o of everyone) for (const v of T) if (!o._id.equals(v._id)) pairs.push([o, v]);
const langs = ['ru', 'ru', 'ru', 'kz', 'en'];
// 26 подтверждённых листов (сентябрь — начало декабря 2026)
for (let i = 0; i < 26; i++) {
  const [o, v] = pick(pairs);
  const lang = v === T[5] ? 'en' : pick(langs);
  const date = new Date(Date.UTC(2026, 8 + Math.floor(rnd() * 3), 2 + Math.floor(rnd() * 26)));
  const s = await createSheet(reqOf(o), String(v._id), lang);
  await saveDraft(reqOf(o), s._id, content(lang, date.toISOString().slice(0, 10), 1.4 + rnd() * 1.6));
  await signAsObserver(reqOf(o), s._id, { demoKey: 'own' });
  await confirm(reqOf(v), s._id, { demoKey: 'own', comment: rnd() < 0.2 ? 'Согласен с оценками.' : '' });
  await backdate(s._id, date, { confirmDays: Math.floor(rnd() * 5) });
  made++;
}

// Лист на согласовании, просроченный
{
  const s = await createSheet(reqOf(T[0]), String(T[2]._id), 'ru');
  const date = new Date(Date.UTC(2026, 10, 24));
  await saveDraft(reqOf(T[0]), s._id, content('ru', '2026-11-24', 2.2));
  await signAsObserver(reqOf(T[0]), s._id, { demoKey: 'own' });
  await backdate(s._id, date);
  await db.collection('sheets').updateOne({ _id: s._id }, { $set: { overdue: true } });
}
// Лист на согласовании у посещённого — для демонстрации подтверждения
{
  const s = await createSheet(reqOf(T[1]), String(T[0]._id), 'kz');
  await saveDraft(reqOf(T[1]), s._id, content('kz', '2026-12-15', 2.6));
  await signAsObserver(reqOf(T[1]), s._id, { demoKey: 'own' });
}
// Возвращённый лист
{
  const s = await createSheet(reqOf(T[3]), String(T[1]._id), 'ru');
  await saveDraft(reqOf(T[3]), s._id, content('ru', '2026-12-10', 1.8));
  await signAsObserver(reqOf(T[3]), s._id, { demoKey: 'own' });
  await returnSheet(reqOf(T[1]), s._id, 'Ошибка в данных: указана неверная группа.');
}
// Отозванный лист
{
  const s = await createSheet(reqOf(T[4]), String(T[3]._id), 'en');
  await saveDraft(reqOf(T[4]), s._id, content('en', '2026-12-11', 2.0));
  await signAsObserver(reqOf(T[4]), s._id, { demoKey: 'own' });
  await withdraw(reqOf(T[4]), s._id);
}
// Черновик (частично заполнен)
{
  const s = await createSheet(reqOf(T[0]), String(T[1]._id), 'ru');
  await saveDraft(reqOf(T[0]), s._id, { general: { date: '2026-12-17', discipline: 'Базы данных NoSQL', group: 'SE-2301' } });
}

console.log(`Готово: ${everyone.length + 1} пользователей, ${made} подтверждённых листов + 5 в других статусах.`);
console.log('Демо-вход: http://localhost:' + config.port + '/login');
await disconnect();
