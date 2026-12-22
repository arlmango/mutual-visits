// Фильтры реестра/аналитики (раздел 6.1) → запрос MongoDB. Один и тот же фильтр
// используется для таблицы, XLSX, ZIP, дашборда и общего отчёта, поэтому цифры совпадают.
import { ObjectId } from 'mongodb';
import { getDb } from '../db/client.js';
import { ALL_STATUSES, STATUS } from '../domain/workflow.js';
import { STRUCTURE, LANGS } from '../domain/formTemplate.js';
import { parseDate } from '../domain/validation.js';
import { departmentSubtree } from './settings.js';
import { headScope, hasRole } from './sheets.js';

const oid = (v) => (typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v) ? new ObjectId(v) : null);

/** Нормализованные параметры фильтра из query-строки. */
export function parseFilter(q = {}) {
  return {
    academicYear: typeof q.academicYear === 'string' && /^\d{4}-\d{4}$/.test(q.academicYear) ? q.academicYear : '',
    semester: ['1', '2'].includes(String(q.semester ?? '')) ? Number(q.semester) : null,
    periodId: oid(q.periodId),
    dateFrom: parseDate(q.dateFrom ?? ''),
    dateTo: parseDate(q.dateTo ?? ''),
    departmentId: oid(q.departmentId),
    observerId: oid(q.observerId),
    observedId: oid(q.observedId),
    status: [...ALL_STATUSES, 'overdue'].includes(q.status) ? q.status : '',
    lessonType: STRUCTURE.lessonTypes.includes(q.lessonType) ? q.lessonType : '',
    lang: LANGS.includes(q.lang) ? q.lang : '',
    conclusion: STRUCTURE.conclusions.includes(q.conclusion) ? q.conclusion : '',
  };
}

export function filterToQuery(f) {
  const out = {};
  for (const [k, v] of Object.entries(f)) {
    if (v == null || v === '') continue;
    out[k] = v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
  }
  return new URLSearchParams(out).toString();
}

/**
 * @param f        результат parseFilter
 * @param user     текущий пользователь (руководитель ограничен своим подразделением)
 * @param opts.confirmedOnly — для аналитики и отчётов
 */
export async function buildMatch(f, user, { confirmedOnly = false, ignoreStatus = false } = {}) {
  const db = getDb();
  const and = [{ deletedAt: { $exists: false } }];
  if (f.periodId) and.push({ periodId: f.periodId });
  if (f.academicYear || f.semester) {
    const pq = {};
    if (f.academicYear) pq.academicYear = f.academicYear;
    if (f.semester) pq.semester = f.semester;
    const ids = (await db.collection('periods').find(pq, { projection: { _id: 1 } }).toArray()).map((p) => p._id);
    and.push({ periodId: { $in: ids } });
  }
  if (f.dateFrom || f.dateTo) {
    const d = {};
    if (f.dateFrom) d.$gte = f.dateFrom;
    if (f.dateTo) d.$lte = f.dateTo;
    and.push({ 'general.date': d });
  }
  if (f.departmentId) and.push({ departmentId: { $in: await departmentSubtree(f.departmentId) } });
  if (f.observerId) and.push({ observerId: f.observerId });
  if (f.observedId) and.push({ observedId: f.observedId });
  if (f.lessonType) and.push({ 'general.lessonType': f.lessonType });
  if (f.lang) and.push({ lang: f.lang });
  if (f.conclusion) and.push({ conclusion: f.conclusion });
  if (confirmedOnly) and.push({ status: STATUS.CONFIRMED });
  else if (!ignoreStatus && f.status === 'overdue') and.push({ status: STATUS.PENDING, dueAt: { $lt: new Date() } });
  else if (!ignoreStatus && f.status) and.push({ status: f.status });

  if (!hasRole(user, 'admin')) {
    // Руководитель видит листы своего подразделения (кроме черновиков наблюдателей).
    const scope = await headScope(user);
    and.push({ $or: [{ departmentId: { $in: scope } }, { observerDepartmentId: { $in: scope } }] });
    and.push({ status: { $in: [STATUS.PENDING, STATUS.CONFIRMED] } });
  }
  return { $and: and };
}

/** Подразделения, по которым строится аналитика (с учётом фильтра и зоны руководителя). */
export async function scopeDepartments(f, user) {
  if (f.departmentId) {
    const ids = await departmentSubtree(f.departmentId);
    if (hasRole(user, 'admin')) return ids;
    const scope = await headScope(user);
    return ids.filter((id) => scope.some((s) => s.equals(id)));
  }
  if (hasRole(user, 'admin')) return null; // весь университет
  return headScope(user);
}
