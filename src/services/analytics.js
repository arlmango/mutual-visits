// Аналитика (раздел 6.3) — агрегации MongoDB только по подтверждённым листам
// (сроки согласования — по всем отправленным). Одна функция питает дашборд,
// XLSX-выгрузку и общий отчёт.
import { getDb } from '../db/client.js';
import { STRUCTURE, ALL_CRITERIA } from '../domain/formTemplate.js';
import { STATUS } from '../domain/workflow.js';
import { buildMatch, scopeDepartments } from './filters.js';
import { periodForDate } from './settings.js';

const round = (x, n = 2) => (x == null || Number.isNaN(x) ? null : Math.round(x * 10 ** n) / 10 ** n);
const toMap = (arr) => Object.fromEntries(arr.map((x) => [x._id ?? '—', x.n]));

const sumBy = (arr, fn) => arr.reduce((a, x) => a + fn(x), 0);

/** Самые частые записи наблюдателей в разделе 7 или 8 листа. */
const topTexts = (field) => [
  { $unwind: `$${field}` }, { $project: { text: { $trim: { input: `$${field}` } } } }, { $match: { text: { $ne: '' } } },
  { $group: { _id: '$text', n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }, { $limit: 6 },
];

async function planPeriods(f) {
  const chosen = !!(f.periodId || f.academicYear || f.semester);
  if (!chosen) {
    const p = await periodForDate(f.dateTo ?? f.dateFrom ?? undefined);
    return { chosen, periods: p ? [p] : [] };
  }
  const q = {};
  if (f.periodId) q._id = f.periodId;
  if (f.academicYear) q.academicYear = f.academicYear;
  if (f.semester) q.semester = f.semester;
  return { chosen, periods: await getDb().collection('periods').find(q).sort({ startDate: 1 }).toArray() };
}

export async function computeAnalytics(f, user) {
  const db = getDb();
  const match = await buildMatch(f, user, { confirmedOnly: true });
  const [facets] = await db.collection('sheets').aggregate([
    { $match: match },
    {
      $facet: {
        total: [{ $count: 'n' }],
        byMonth: [{ $group: { _id: { $dateToString: { format: '%Y-%m', date: '$general.date' } }, n: { $sum: 1 } } }, { $sort: { _id: 1 } }],
        byDept: [{ $group: { _id: '$departmentId', n: { $sum: 1 } } }],
        conclusions: [{ $group: { _id: '$conclusion', n: { $sum: 1 } } }],
        lessonTypes: [{ $group: { _id: '$general.lessonType', n: { $sum: 1 } } }],
        visitTypes: [{ $group: { _id: '$purpose.visitType', n: { $sum: 1 } } }],
        strengths: topTexts('strengths'),
        recommendations: topTexts('recommendations'),
        best: [
          { $match: { conclusion: 'C1' } },
          { $project: { name: '$observedName', discipline: '$general.discipline', topic: '$general.topic', date: '$general.date', avg: { $avg: { $map: { input: { $objectToArray: '$scores' }, in: '$$this.v' } } } } },
          { $sort: { avg: -1, date: -1 } }, { $limit: 3 },
        ],
        engagement: [{ $group: { _id: '$engagement.level', n: { $sum: 1 } } }],
        activities: [{ $unwind: '$engagement.activities' }, { $group: { _id: '$engagement.activities', n: { $sum: 1 } } }],
        practice: [{ $unwind: '$practice' }, { $group: { _id: '$practice', n: { $sum: 1 } } }],
        scores: [
          { $project: { s: { $objectToArray: '$scores' } } }, { $unwind: '$s' }, { $match: { 's.v': { $ne: null } } },
          { $group: { _id: { k: '$s.k', v: '$s.v' }, n: { $sum: 1 } } },
        ],
        received: [{ $group: { _id: '$observedId' } }],
        matrix: [{ $group: { _id: { o: '$observerName', v: '$observedName' }, n: { $sum: 1 } } }, { $sort: { '_id.o': 1, '_id.v': 1 } }],
        revisit: [
          { $match: { conclusion: { $in: ['C3', 'C4'] } } }, { $sort: { 'general.date': -1 } },
          { $project: { number: 1, observedName: 1, observerName: 1, conclusion: 1, date: '$general.date' } },
        ],
      },
    },
  ]).toArray();

  // Оценки: среднее и распределение 0–3 по каждому из 16 критериев и по разделам 3, 4, 6.
  const crit = Object.fromEntries(ALL_CRITERIA.map((c) => [c, { dist: [0, 0, 0, 0], sum: 0, n: 0 }]));
  for (const { _id, n } of facets.scores) {
    const c = crit[_id.k];
    if (!c) continue;
    c.dist[_id.v] += n;
    c.sum += _id.v * n;
    c.n += n;
  }
  const criteria = ALL_CRITERIA.map((code) => ({ code, avg: round(crit[code].sum / crit[code].n), dist: crit[code].dist, n: crit[code].n }));
  const sections = STRUCTURE.scoredSections.map((s) => {
    const sum = s.criteria.reduce((a, c) => a + crit[c].sum, 0);
    const n = s.criteria.reduce((a, c) => a + crit[c].n, 0);
    return { code: s.code, avg: round(sum / n) };
  });
  const distTotal = [0, 1, 2, 3].map((v) => criteria.reduce((a, c) => a + c.dist[v], 0));
  const weakest = criteria.filter((c) => c.avg != null).sort((a, b) => a.avg - b.avg).slice(0, 5);

  // Подразделения
  const depts = await db.collection('departments').find().toArray();
  const deptName = new Map(depts.map((d) => [String(d._id), d.name]));
  const byDept = facets.byDept.map((x) => ({ id: x._id, name: deptName.get(String(x._id)) ?? null, n: x.n })).sort((a, b) => b.n - a.n);

  // План и охват: преподаватели в зоне фильтра против нормы периода.
  const scope = await scopeDepartments(f, user);
  const tq = { roles: 'teacher', profileComplete: true, active: true };
  if (scope) tq.departmentId = { $in: scope };
  const teachers = await db.collection('users').find(tq, { projection: { fullName: 1, departmentId: 1 } }).sort({ fullName: 1 }).toArray();
  // Норма задана на семестр, поэтому считаются только посещения тех же семестров:
  // выбранных в фильтре (нормы складываются), иначе — текущего.
  const { periods, chosen } = await planPeriods(f);
  const norm = { conduct: sumBy(periods, (p) => p.norm.conduct), receive: sumBy(periods, (p) => p.norm.receive) };
  const inPlan = { $match: { $and: [match, { periodId: { $in: periods.map((p) => p._id) } }] } };
  const perUser = async (field) => new Map((await db.collection('sheets').aggregate([inPlan, { $group: { _id: `$${field}`, n: { $sum: 1 } } }]).toArray())
    .map((x) => [String(x._id), x.n]));
  const [cMap, rMap] = await Promise.all([perUser('observerId'), perUser('observedId')]);
  const visited = new Set(facets.received.map((x) => String(x._id)));
  const plan = teachers.map((u) => {
    const conducted = cMap.get(String(u._id)) ?? 0;
    const received = rMap.get(String(u._id)) ?? 0;
    return {
      id: u._id, name: u.fullName, department: deptName.get(String(u.departmentId)) ?? null,
      conducted, received, normConduct: norm.conduct, normReceive: norm.receive,
      done: periods.length > 0 && conducted >= norm.conduct && received >= norm.receive,
    };
  });
  const covered = plan.filter((p) => visited.has(String(p.id))).length;
  const coverageByDept = {};
  for (const p of plan) {
    const k = p.department?.ru ?? '—';
    coverageByDept[k] ??= { total: 0, covered: 0, name: p.department };
    coverageByDept[k].total += 1;
    if (visited.has(String(p.id))) coverageByDept[k].covered += 1;
  }

  // Сроки согласования — по всем листам в фильтре, кроме черновиков.
  const allMatch = await buildMatch(f, user, { ignoreStatus: true });
  const [timing] = await db.collection('sheets').aggregate([
    { $match: allMatch },
    {
      $group: {
        _id: null,
        pending: { $sum: { $cond: [{ $eq: ['$status', STATUS.PENDING] }, 1, 0] } },
        overdue: { $sum: { $cond: [{ $and: [{ $eq: ['$status', STATUS.PENDING] }, { $lt: ['$dueAt', new Date()] }] }, 1, 0] } },
        avgMs: { $avg: { $cond: [{ $eq: ['$status', STATUS.CONFIRMED] }, { $subtract: ['$confirmedAt', '$submittedAt'] }, null] } },
      },
    },
  ]).toArray();

  const label = periods.map((p) => `${p.academicYear} / ${p.semester}`).join(', ') || '—';
  return {
    periodLabel: chosen ? label : null,
    planLabel: label,
    total: facets.total[0]?.n ?? 0,
    byMonth: facets.byMonth,
    byDept,
    conclusions: Object.fromEntries(STRUCTURE.conclusions.map((c) => [c, toMap(facets.conclusions)[c] ?? 0])),
    lessonTypes: Object.fromEntries(STRUCTURE.lessonTypes.map((c) => [c, toMap(facets.lessonTypes)[c] ?? 0])),
    visitTypes: Object.fromEntries(STRUCTURE.visitTypes.map((c) => [c, toMap(facets.visitTypes)[c] ?? 0])),
    strengths: facets.strengths.map((x) => ({ text: x._id, n: x.n })),
    recommendations: facets.recommendations.map((x) => ({ text: x._id, n: x.n })),
    best: facets.best,
    engagement: Object.fromEntries(STRUCTURE.engagementLevels.map((c) => [c, toMap(facets.engagement)[c] ?? 0])),
    activities: Object.fromEntries(STRUCTURE.activities.map((c) => [c, toMap(facets.activities)[c] ?? 0])),
    practice: Object.fromEntries(STRUCTURE.practiceElements.map((c) => [c, toMap(facets.practice)[c] ?? 0])),
    criteria, sections, distTotal, weakest,
    plan, coverage: { teachers: plan.length, covered, share: plan.length ? round(covered / plan.length, 3) : null, byDept: Object.values(coverageByDept) },
    timing: { pending: timing?.pending ?? 0, overdue: timing?.overdue ?? 0, avgConfirmDays: timing?.avgMs ? round(timing.avgMs / 864e5, 1) : null },
    matrix: facets.matrix.map((m) => ({ observer: m._id.o, observed: m._id.v, n: m.n })),
    revisit: facets.revisit,
  };
}
