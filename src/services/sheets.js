// Листы наблюдения: создание, черновик, доступ. Переходы статусов — в approval.js.
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getDb } from '../db/client.js';
import { AppError, notFound, forbidden } from '../errors.js';
import { sanitizeContent, CONTENT_FIELDS } from '../domain/validation.js';
import { STATUS, EDITABLE_STATUSES, checkAction, isOverdue } from '../domain/workflow.js';
import { LANGS } from '../domain/formTemplate.js';
import { audit } from './audit.js';
import { periodForDate, departmentSubtree } from './settings.js';
import { localDay } from '../localTime.js';

export const hasRole = (user, role) => !!user?.roles?.includes(role);

export function toId(v) {
  if (v instanceof ObjectId) return v;
  if (typeof v === 'string' && ObjectId.isValid(v) && /^[a-f0-9]{24}$/i.test(v)) return new ObjectId(v);
  throw notFound();
}

export async function publishedTemplate() {
  return getDb().collection('templates').find({ code: 'observation', status: 'published' }).sort({ version: -1 }).limit(1).next();
}

export async function templateById(id) {
  return getDb().collection('templates').findOne({ _id: id });
}

async function nextNumber(year) {
  const r = await getDb().collection('counters').findOneAndUpdate(
    { _id: `sheet-${year}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' },
  );
  return `OBS-${year}-${String(r.seq).padStart(4, '0')}`;
}

export async function addHistory(sheetId, from, to, by, comment = null) {
  await getDb().collection('statusHistory').insertOne({ sheetId, from, to, by, at: new Date(), comment });
}

/** Пользователь, которого можно выбрать посещаемым (раздел 4.2). */
export function teacherFilter() {
  return { roles: 'teacher', profileComplete: true, active: true };
}

export async function createSheet(req, observedIdRaw, lang = 'ru') {
  const user = req.user;
  if (!user.profileComplete || !hasRole(user, 'teacher')) throw new AppError(400, 'err_profile');
  const observedId = toId(observedIdRaw);
  if (observedId.equals(user._id)) throw new AppError(400, 'err_self');
  const db = getDb();
  const observed = await db.collection('users').findOne({ _id: observedId, ...teacherFilter() });
  if (!observed) throw new AppError(400, 'err_target');
  const tpl = await publishedTemplate();
  const now = new Date();
  const period = await periodForDate();
  const sheet = {
    number: await nextNumber(localDay(now).slice(0, 4)),
    templateId: tpl._id,
    templateVersion: tpl.version,
    lang: LANGS.includes(lang) ? lang : 'ru',
    observerId: user._id,
    observedId,
    observerName: user.fullName,
    observedName: observed.fullName,
    observerDepartmentId: user.departmentId ?? null,
    departmentId: observed.departmentId ?? null,
    periodId: period?._id ?? null,
    status: STATUS.DRAFT,
    revision: 0,
    ...sanitizeContent({}),
    verifyToken: crypto.randomBytes(18).toString('base64url'),
    overdue: false,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await db.collection('sheets').insertOne(sheet);
  await addHistory(insertedId, null, STATUS.DRAFT, user._id);
  await audit(req, 'sheet_create', { objectType: 'sheet', objectId: insertedId, details: { number: sheet.number } });
  return { ...sheet, _id: insertedId };
}

/** Объясняет, почему условное обновление не сработало. */
async function explainNoMatch(sheetId, userId, action) {
  const s = await getDb().collection('sheets').findOne({ _id: sheetId });
  if (!s || s.deletedAt) throw notFound();
  const c = checkAction(action, s, userId);
  if (!c.ok && c.reason === 'forbidden') throw forbidden();
  if (!c.ok) throw new AppError(409, 'err_invalid_status');
  throw new AppError(409, 'err_stale');
}

/**
 * Автосохранение черновика. Условие обновления в самой операции MongoDB
 * (наблюдатель + редактируемый статус) — подписанный лист изменить нельзя
 * ни через интерфейс, ни через API, даже при гонке запросов.
 */
export async function saveDraft(req, sheetIdRaw, input) {
  const sheetId = toId(sheetIdRaw);
  const content = sanitizeContent(input);
  const period = await periodForDate(content.general.date ?? undefined);
  const db = getDb();
  // форма из старой вкладки не должна затереть более свежий черновик
  const known = Number.isInteger(input?.revision) ? { revision: input.revision } : {};
  const r = await db.collection('sheets').findOneAndUpdate(
    { _id: sheetId, observerId: req.user._id, status: { $in: EDITABLE_STATUSES }, deletedAt: { $exists: false }, ...known },
    { $set: { ...content, periodId: period?._id ?? null, updatedAt: new Date() }, $inc: { revision: 1 } },
    { returnDocument: 'after' },
  );
  if (!r) await explainNoMatch(sheetId, req.user._id, 'edit');
  // Журнал: не чаще одной записи об изменении листа за 2 минуты (автосохранение каждые 30 с).
  const recent = await db.collection('auditLog').findOne({
    action: 'sheet_update', objectId: sheetId, userId: req.user._id, at: { $gt: new Date(Date.now() - 120000) },
  });
  if (!recent) await audit(req, 'sheet_update', { objectType: 'sheet', objectId: sheetId, details: { number: r.number } });
  return r;
}

export async function changeLang(req, sheetIdRaw, lang) {
  if (!LANGS.includes(lang)) throw new AppError(400, 'err_validation');
  const sheetId = toId(sheetIdRaw);
  const r = await getDb().collection('sheets').findOneAndUpdate(
    { _id: sheetId, observerId: req.user._id, status: { $in: EDITABLE_STATUSES }, deletedAt: { $exists: false } },
    { $set: { lang, updatedAt: new Date() }, $inc: { revision: 1 } },
    { returnDocument: 'after' },
  );
  if (!r) await explainNoMatch(sheetId, req.user._id, 'edit');
  await audit(req, 'sheet_lang_change', { objectType: 'sheet', objectId: sheetId, details: { lang } });
  return r;
}

export async function deleteSheet(req, sheetIdRaw) {
  const sheetId = toId(sheetIdRaw);
  const r = await getDb().collection('sheets').findOneAndUpdate(
    { _id: sheetId, observerId: req.user._id, status: { $in: [STATUS.DRAFT, STATUS.WITHDRAWN] }, deletedAt: { $exists: false } },
    { $set: { deletedAt: new Date() } },
  );
  if (!r) await explainNoMatch(sheetId, req.user._id, 'delete');
  await audit(req, 'sheet_delete', { objectType: 'sheet', objectId: sheetId, details: { number: r.number } });
}

/** Зона видимости руководителя: его подразделение и все дочерние. */
export async function headScope(user) {
  if (!hasRole(user, 'head') || !user.headOfDepartmentId) return [];
  return departmentSubtree(user.headOfDepartmentId);
}

/** Может ли пользователь видеть лист (проверка на сервере для каждого запроса). */
export async function canView(user, sheet) {
  if (!sheet || sheet.deletedAt) return false;
  if (hasRole(user, 'admin')) return true;
  if (sheet.observerId.equals(user._id)) return true;
  const visibleToOthers = [STATUS.PENDING, STATUS.CONFIRMED].includes(sheet.status);
  if (sheet.observedId.equals(user._id)) return visibleToOthers;
  if (hasRole(user, 'head') && visibleToOthers) {
    const scope = await headScope(user);
    return scope.some((id) => id.equals(sheet.departmentId) || id.equals(sheet.observerDepartmentId));
  }
  return false;
}

export async function loadSheetFor(user, sheetIdRaw) {
  const sheet = await getDb().collection('sheets').findOne({ _id: toId(sheetIdRaw) });
  if (!sheet || sheet.deletedAt) throw notFound();
  if (!(await canView(user, sheet))) throw forbidden();
  sheet.overdue = isOverdue(sheet);
  return sheet;
}

export async function sheetHistory(sheetId) {
  return getDb().collection('statusHistory').aggregate([
    { $match: { sheetId } }, { $sort: { at: 1 } },
    { $lookup: { from: 'users', localField: 'by', foreignField: '_id', as: 'u', pipeline: [{ $project: { fullName: 1 } }] } },
    { $set: { byName: { $first: '$u.fullName' } } }, { $unset: 'u' },
  ]).toArray();
}

export async function sheetSignatures(sheetId) {
  return getDb().collection('signatures').find({ sheetId }).sort({ signedAt: 1 }).toArray();
}

export async function listMine(userId, role) {
  const filter = role === 'observer'
    ? { observerId: userId, deletedAt: { $exists: false } }
    : { observedId: userId, status: { $in: [STATUS.PENDING, STATUS.CONFIRMED] }, deletedAt: { $exists: false } };
  const list = await getDb().collection('sheets').find(filter, { projection: { scores: 0, strengths: 0, recommendations: 0 } })
    .sort({ updatedAt: -1 }).limit(500).toArray();
  return list.map((s) => ({ ...s, overdue: isOverdue(s) }));
}

export { CONTENT_FIELDS };
