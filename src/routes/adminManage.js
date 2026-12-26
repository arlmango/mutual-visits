// Справочники и настройки (раздел 6.5): пользователи и роли, подразделения,
// учебные периоды и нормы, настройки, шаблоны и переводы, дисциплины/группы.
import { Router } from 'express';
import { ObjectId } from 'mongodb';
import { getDb } from '../db/client.js';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { AppError } from '../errors.js';
import { LANGS } from '../domain/formTemplate.js';
import { parseDate } from '../domain/validation.js';
import { audit } from '../services/audit.js';
import { getSettings, updateSettings, periodForDate } from '../services/settings.js';
import { toId } from '../services/sheets.js';
import { NO_IIN } from './profile.js';

const r = Router();
r.use('/admin', requireAuth);
const admin = requireRole('admin');
const s = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const optId = (v) => (v && /^[a-f0-9]{24}$/i.test(String(v)) ? toId(String(v)) : null);
const ROLES = ['teacher', 'head', 'admin'];

// ---------- Пользователи и роли ----------
r.get('/admin/users', admin, async (req, res) => {
  const db = getDb();
  const users = await db.collection('users').find({}, { projection: { iinEnc: 0, iinHash: 0 } }).sort({ fullName: 1 }).toArray();
  const departments = await db.collection('departments').find().sort({ code: 1 }).toArray();
  res.render('admin/users', { users, departments, roles: ROLES });
});

r.post('/admin/users/:id', admin, async (req, res) => {
  const db = getDb();
  const id = toId(req.params.id);
  const before = await db.collection('users').findOne({ _id: id });
  if (!before) throw new AppError(404, 'err_not_found');
  const rolesIn = [].concat(req.body.roles ?? []).filter((x) => ROLES.includes(x));
  const roles = [...new Set(rolesIn)];
  if (id.equals(req.user._id) && !roles.includes('admin')) throw new AppError(400, 'err_forbidden'); // не лишать себя админ-прав
  const set = {
    roles,
    active: req.body.active === 'on' || id.equals(req.user._id),
    departmentId: optId(req.body.departmentId),
    headOfDepartmentId: roles.includes('head') ? optId(req.body.headOfDepartmentId) : null,
  };
  set.profileComplete = !!(set.departmentId && before.position && before.iinHash);
  await db.collection('users').updateOne({ _id: id }, { $set: set });
  if (String(before.roles) !== String(roles)) {
    await audit(req, 'user_role_change', { objectType: 'user', objectId: id, details: { from: before.roles, to: roles } });
  }
  await audit(req, 'user_update', { objectType: 'user', objectId: id, details: { active: set.active, departmentId: set.departmentId, headOfDepartmentId: set.headOfDepartmentId } });
  if (!set.active) await db.collection('sessions').deleteMany({ session: { $regex: `"userId":"${id}"` } });
  res.redirect('/admin/users');
});

/** Человек сменил ИИН или привязал не тот ключ: сам он этого исправить не может (см. profile.js). */
r.post('/admin/users/:id/iin-reset', admin, async (req, res) => {
  const id = toId(req.params.id);
  const { matchedCount } = await getDb().collection('users').updateOne({ _id: id }, { $set: NO_IIN });
  if (!matchedCount) throw new AppError(404, 'err_not_found');
  await audit(req, 'user_update', { objectType: 'user', objectId: id, details: { iinReset: true } });
  res.redirect('/admin/users');
});

// ---------- Подразделения ----------
r.get('/admin/departments', admin, async (req, res) => {
  const departments = await getDb().collection('departments').find().sort({ code: 1 }).toArray();
  res.render('admin/departments', { departments });
});

r.post('/admin/departments', admin, async (req, res) => {
  const db = getDb();
  const doc = {
    code: s(req.body.code, 50), type: req.body.type === 'school' ? 'school' : 'department',
    name: { ru: s(req.body.name_ru), kz: s(req.body.name_kz), en: s(req.body.name_en) },
    parentId: optId(req.body.parentId),
  };
  if (!doc.code || !doc.name.ru) throw new AppError(400, 'err_validation');
  const id = optId(req.body.id);
  if (id) {
    if (doc.parentId?.equals(id)) doc.parentId = null;
    await db.collection('departments').updateOne({ _id: id }, { $set: doc });
  } else await db.collection('departments').insertOne(doc);
  await audit(req, 'department_change', { objectType: 'department', objectId: id, details: doc });
  res.redirect('/admin/departments');
});

// ---------- Учебные периоды и нормы ----------
/** Лист хранит id периода по дате занятия: после смены границ периода связь пересчитывается. */
async function relinkSheets(periodId) {
  const sheets = getDb().collection('sheets');
  const { startDate, endDate } = await getDb().collection('periods').findOne({ _id: periodId });
  const moved = await sheets.distinct('general.date', { periodId, 'general.date': { $ne: null, $not: { $gte: startDate, $lte: endDate } } });
  for (const d of moved) await sheets.updateMany({ periodId, 'general.date': d }, { $set: { periodId: (await periodForDate(d))?._id ?? null } });
  await sheets.updateMany({ 'general.date': { $gte: startDate, $lte: endDate }, periodId: { $ne: periodId } }, { $set: { periodId } });
}

r.get('/admin/periods', admin, async (req, res) => {
  const periods = await getDb().collection('periods').find().sort({ startDate: -1 }).toArray();
  res.render('admin/periods', { periods });
});

r.post('/admin/periods', admin, async (req, res) => {
  const startDate = parseDate(s(req.body.startDate));
  const endDate = parseDate(s(req.body.endDate));
  const academicYear = s(req.body.academicYear, 9);
  const semester = Number(req.body.semester);
  if (!startDate || !endDate || endDate <= startDate || !/^\d{4}-\d{4}$/.test(academicYear) || ![1, 2].includes(semester)) {
    throw new AppError(400, 'err_validation');
  }
  const doc = {
    academicYear, semester, startDate, endDate: new Date(endDate.getTime() + 864e5 - 1),
    norm: { conduct: Math.max(0, Math.min(100, Number.parseInt(req.body.normConduct, 10) || 0)), receive: Math.max(0, Math.min(100, Number.parseInt(req.body.normReceive, 10) || 0)) },
  };
  const id = optId(req.body.id) ?? new ObjectId();
  const col = getDb().collection('periods');
  if (await col.findOne({ _id: { $ne: id }, startDate: { $lte: doc.endDate }, endDate: { $gte: startDate } })) throw new AppError(409, 'err_period_overlap');
  await col.updateOne({ _id: id }, { $set: doc }, { upsert: true });
  await relinkSheets(id);
  await audit(req, 'period_change', { objectType: 'period', objectId: id, details: { academicYear, semester, norm: doc.norm } });
  res.redirect('/admin/periods');
});

// ---------- Настройки ----------
r.get('/admin/settings', admin, async (req, res) => {
  res.render('admin/settings', { settings: await getSettings() });
});

r.post('/admin/settings', admin, async (req, res) => {
  const domains = s(req.body.allowedDomains, 2000).split(/[,\s]+/).map((d) => d.toLowerCase().replace(/^@/, '')).filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
  const holidays = s(req.body.holidays, 4000).split(/[,\s]+/).filter((d) => parseDate(d));
  // домен самого администратора остаётся: без него никто из его домена больше не войдёт
  const own = req.user.email.split('@')[1];
  const reminder = Number.parseInt(req.body.reminderDaysBefore, 10);
  const patch = {
    allowedDomains: domains.length ? [...new Set([...domains, own])] : (await getSettings()).allowedDomains,
    responseDays: Math.max(1, Math.min(60, Number.parseInt(req.body.responseDays, 10) || 5)),
    reminderDaysBefore: Number.isNaN(reminder) ? 1 : Math.max(0, Math.min(30, reminder)),
    holidays,
  };
  await updateSettings(patch);
  await audit(req, 'settings_change', { objectType: 'settings', details: patch });
  res.redirect('/admin/settings');
});

// ---------- Шаблоны и переводы ----------
r.get('/admin/templates', admin, async (req, res) => {
  const templates = await getDb().collection('templates').find({}, { projection: { translations: 0 } }).sort({ version: -1 }).toArray();
  res.render('admin/templates', { templates });
});

r.get('/admin/templates/:id', admin, async (req, res) => {
  const tpl = await getDb().collection('templates').findOne({ _id: toId(req.params.id) });
  if (!tpl) throw new AppError(404, 'err_not_found');
  res.render('admin/template-edit', { tpl, langs: LANGS });
});

r.post('/admin/templates/new-version', admin, async (req, res) => {
  const col = getDb().collection('templates');
  const latest = await col.find({ code: 'observation' }).sort({ version: -1 }).limit(1).next();
  if (latest.status === 'draft') return res.redirect(`/admin/templates/${latest._id}`);
  const { insertedId } = await col.insertOne({
    code: 'observation', version: latest.version + 1, status: 'draft', structure: latest.structure,
    translations: latest.translations, createdAt: new Date(),
  });
  await audit(req, 'template_change', { objectType: 'template', objectId: insertedId, details: { version: latest.version + 1 } });
  res.redirect(`/admin/templates/${insertedId}`);
});

/** Меняются только тексты существующих ключей; коды структуры неизменны. */
function mergeTexts(base, input) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const k of Object.keys(base)) {
    if (input?.[k] === undefined) continue;
    if (typeof base[k] === 'string') out[k] = s(input[k], 1000) || base[k];
    else if (base[k] && typeof base[k] === 'object') out[k] = mergeTexts(base[k], input[k]);
  }
  return out;
}

r.post('/admin/templates/:id', admin, async (req, res) => {
  const col = getDb().collection('templates');
  const tpl = await col.findOne({ _id: toId(req.params.id) });
  if (!tpl) throw new AppError(404, 'err_not_found');
  if (tpl.status !== 'draft') throw new AppError(409, 'err_invalid_status'); // опубликованная версия не редактируется
  const translations = mergeTexts(tpl.translations, req.body.tr ?? {});
  await col.updateOne({ _id: tpl._id, status: 'draft' }, { $set: { translations } });
  await audit(req, 'template_change', { objectType: 'template', objectId: tpl._id, details: { version: tpl.version } });
  if (req.body.publish === '1') {
    // сначала новая, потом старая: при сбое между запросами опубликованная версия всё равно есть
    await col.updateOne({ _id: tpl._id }, { $set: { status: 'published', publishedAt: new Date() } });
    await col.updateMany({ code: tpl.code, status: 'published', _id: { $ne: tpl._id } }, { $set: { status: 'archived' } });
    await audit(req, 'template_publish', { objectType: 'template', objectId: tpl._id, details: { version: tpl.version } });
  }
  res.redirect(`/admin/templates/${tpl._id}`);
});

// ---------- Справочники: дисциплины и группы ----------
r.get('/admin/catalog', admin, async (req, res) => {
  const items = await getDb().collection('catalog').find().sort({ kind: 1, value: 1 }).toArray();
  res.render('admin/catalog', { items });
});

r.post('/admin/catalog', admin, async (req, res) => {
  const kind = req.body.kind === 'group' ? 'group' : 'discipline';
  const col = getDb().collection('catalog');
  if (req.body.deleteId) {
    await col.deleteOne({ _id: toId(String(req.body.deleteId)) });
  } else {
    const value = s(req.body.value);
    if (value) await col.updateOne({ kind, value }, { $setOnInsert: { kind, value } }, { upsert: true });
  }
  await audit(req, 'catalog_change', { objectType: 'catalog', details: { kind, value: s(req.body.value), deleteId: req.body.deleteId ?? null } });
  res.redirect('/admin/catalog');
});

export default r;
