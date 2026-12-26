// Реестр, аналитика, общие отчёты, журнал действий (разделы 6.1–6.4, 6.6).
// Доступ: администратор (всё) и руководитель (только своё подразделение).
import { Router } from 'express';
import { getDb } from '../db/client.js';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { AppError } from '../errors.js';
import { LANGS } from '../domain/formTemplate.js';
import { isOverdue } from '../domain/workflow.js';
import { rt } from '../domain/reportTexts.js';
import { parseFilter, filterToQuery, buildMatch } from '../services/filters.js';
import { computeAnalytics } from '../services/analytics.js';
import { registryRows, registryXlsx, analyticsXlsx, zipSheets } from '../services/exports.js';
import { startReport } from '../services/reports.js';
import { readVerified } from '../services/files.js';
import { audit } from '../services/audit.js';
import { publishedTemplate, toId, headScope, hasRole } from '../services/sheets.js';

const r = Router();
r.use('/admin', requireAuth);
const staff = requireRole('admin', 'head');
const PAGE = 200;

async function filterOptions(user) {
  const db = getDb();
  const all = await db.collection('departments').find().sort({ code: 1 }).toArray();
  let departments = all;
  if (!hasRole(user, 'admin')) {
    const scope = (await headScope(user)).map(String);
    departments = departments.filter((d) => scope.includes(String(d._id)));
  }
  const periods = await db.collection('periods').find().sort({ startDate: -1 }).toArray();
  const users = await db.collection('users').find({ roles: 'teacher' }, { projection: { fullName: 1 } }).sort({ fullName: 1 }).toArray();
  // названия нужны все: руководитель видит и листы своих преподавателей о чужих кафедрах
  return { departments, deptNames: new Map(all.map((d) => [String(d._id), d.name])), periods, users, years: [...new Set(periods.map((p) => p.academicYear))] };
}

const xlsxType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

r.get('/admin/registry', staff, async (req, res) => {
  const f = parseFilter(req.query);
  const total = await getDb().collection('sheets').countDocuments(await buildMatch(f, req.user));
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const page = Math.min(pages - 1, Math.max(0, Number.parseInt(req.query.page ?? '0', 10) || 0));
  const rows = (await registryRows(f, req.user, PAGE, page * PAGE)).map((s) => ({ ...s, overdue: isOverdue(s) }));
  res.render('admin/registry', { f, rows, total, page, pages, qs: filterToQuery(f), ...(await filterOptions(req.user)) });
});

r.get('/admin/registry/export.xlsx', staff, async (req, res) => {
  const f = parseFilter(req.query);
  const buf = await registryXlsx(f, req.user, res.locals.lang);
  await audit(req, 'registry_export', { details: { query: filterToQuery(f) } });
  res.set('Content-Type', xlsxType).set('Content-Disposition', 'attachment; filename="registry.xlsx"').send(Buffer.from(buf));
});

r.get('/admin/registry/export.zip', staff, async (req, res) => {
  const f = parseFilter(req.query);
  const lang = LANGS.includes(req.query.zipLang) ? req.query.zipLang : 'ru';
  await audit(req, 'sheet_zip', { details: { query: filterToQuery(f), lang } });
  res.set('Content-Type', 'application/zip').set('Content-Disposition', `attachment; filename="sheets-${lang}.zip"`);
  await zipSheets(f, req.user, lang, res);
});

r.get('/admin/analytics', staff, async (req, res) => {
  const f = parseFilter(req.query);
  const a = await computeAnalytics(f, req.user);
  const tpl = await publishedTemplate();
  res.render('admin/analytics', { f, a, rt: (k) => rt(res.locals.lang, k), tr: tpl.translations[res.locals.lang], qs: filterToQuery(f), ...(await filterOptions(req.user)) });
});

r.get('/admin/analytics/export.xlsx', staff, async (req, res) => {
  const f = parseFilter(req.query);
  const a = await computeAnalytics(f, req.user);
  const tpl = await publishedTemplate();
  const buf = await analyticsXlsx(a, res.locals.lang, tpl.translations[res.locals.lang]);
  await audit(req, 'analytics_export', { details: { query: filterToQuery(f) } });
  res.set('Content-Type', xlsxType).set('Content-Disposition', 'attachment; filename="analytics.xlsx"').send(Buffer.from(buf));
});

r.get('/admin/reports', staff, async (req, res) => {
  const q = hasRole(req.user, 'admin') ? {} : { authorId: req.user._id };
  const reports = await getDb().collection('reports').find(q).sort({ createdAt: -1 }).limit(100).toArray();
  res.render('admin/reports', { reports, f: parseFilter({}), ...(await filterOptions(req.user)) });
});

r.post('/admin/reports', staff, async (req, res) => {
  const f = parseFilter(req.body);
  const lang = LANGS.includes(req.body.reportLang) ? req.body.reportLang : 'ru';
  await startReport(req, f, lang);
  res.redirect('/admin/reports');
});

r.get('/admin/reports/:id/:kind', staff, async (req, res) => {
  const rep = await getDb().collection('reports').findOne({ _id: toId(req.params.id) });
  if (!rep || rep.status !== 'ready') throw new AppError(404, 'err_not_found');
  if (!hasRole(req.user, 'admin') && !rep.authorId.equals(req.user._id)) throw new AppError(403, 'err_forbidden');
  const fileId = req.params.kind === 'pdf' ? rep.pdfFileId : req.params.kind === 'xlsx' ? rep.xlsxFileId : null;
  if (!fileId) throw new AppError(404, 'err_not_found');
  const { buffer, info } = await readVerified(fileId);
  await audit(req, 'report_download', { objectType: 'report', objectId: rep._id, details: { kind: req.params.kind } });
  res.set('Content-Type', req.params.kind === 'pdf' ? 'application/pdf' : xlsxType)
    .set('Content-Disposition', `attachment; filename="${info.filename}"`).send(buffer);
});

r.get('/admin/audit', requireRole('admin'), async (req, res) => {
  const q = {};
  const action = String(req.query.action ?? '');
  if (/^[a-z_]{1,40}$/.test(action)) q.action = action;
  const page = Math.min(100000, Math.max(0, Number.parseInt(req.query.page ?? '0', 10) || 0));
  const items = await getDb().collection('auditLog').find(q).sort({ at: -1 }).skip(page * 100).limit(100).toArray();
  res.render('admin/audit', { items, action, page });
});

export default r;
