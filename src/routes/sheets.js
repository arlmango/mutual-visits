// Кабинет преподавателя: «Я посетил», «Посетили меня», заполнение, подписание,
// согласование, выгрузка документов. Права проверяются в сервисах для каждого листа.
import { Router } from 'express';
import { getDb } from '../db/client.js';
import { requireAuth, requireProfile } from '../auth/middleware.js';
import { AppError } from '../errors.js';
import { LANGS } from '../domain/formTemplate.js';
import { EDITABLE_STATUSES, STATUS, participation } from '../domain/workflow.js';
import { t } from '../domain/i18n.js';
import * as sheets from '../services/sheets.js';
import * as approval from '../services/approval.js';
import * as docs from '../services/documents.js';
import { audit } from '../services/audit.js';
import { periodForDate, departmentSubtree } from '../services/settings.js';
import { DEMO_KEYS } from '../services/signature/demo.js';
import { iinCrypto } from '../services/iinCrypto.js';
import { config } from '../config.js';

const r = Router();
r.use(['/my', '/sheets', '/api/sheets'], requireAuth);

r.get('/', requireAuth, (req, res) => res.redirect('/my/visited'));

r.get('/my/visited', async (req, res) => {
  res.render('my-list', { mode: 'visited', items: await sheets.listMine(req.user._id, 'observer') });
});

r.get('/my/observed', async (req, res) => {
  res.render('my-list', { mode: 'observed', items: await sheets.listMine(req.user._id, 'observed') });
});

/** Выбор посещаемого преподавателя (раздел 4.2). */
r.get('/sheets/new', requireProfile, async (req, res) => {
  const db = getDb();
  const q = String(req.query.q ?? '').trim().slice(0, 100);
  const filter = { ...sheets.teacherFilter(), _id: { $ne: req.user._id } };
  if (q) filter.fullName = { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  const departments = await db.collection('departments').find().sort({ code: 1 }).toArray();
  const deptRaw = String(req.query.departmentId ?? '');
  if (/^[a-f0-9]{24}$/.test(deptRaw)) {
    filter.departmentId = { $in: await departmentSubtree(sheets.toId(deptRaw)) };
  }
  const teachers = await db.collection('users').find(filter, { projection: { fullName: 1, departmentId: 1, position: 1 } })
    .sort({ fullName: 1 }).limit(200).toArray();
  const period = await periodForDate(new Date());
  const counts = period ? await db.collection('sheets').aggregate([
    { $match: { periodId: period._id, status: STATUS.CONFIRMED, observedId: { $in: teachers.map((x) => x._id) } } },
    { $group: { _id: '$observedId', n: { $sum: 1 } } },
  ]).toArray() : [];
  const cnt = new Map(counts.map((c) => [String(c._id), c.n]));
  res.render('teacher-picker', {
    teachers: teachers.map((x) => ({ ...x, visits: cnt.get(String(x._id)) ?? 0 })),
    departments, q, departmentId: deptRaw, period,
  });
});

r.post('/sheets', requireProfile, async (req, res) => {
  const s = await sheets.createSheet(req, String(req.body.observedId ?? ''), LANGS.includes(req.body.lang) ? req.body.lang : res.locals.lang);
  res.redirect(`/sheets/${s._id}`);
});

async function viewData(req, sheet) {
  const tpl = await sheets.templateById(sheet.templateId);
  return {
    sheet,
    tpl,
    tr: tpl.translations[sheet.lang],
    role: participation(sheet, req.user._id),
    history: await sheets.sheetHistory(sheet._id),
    signatures: await sheets.sheetSignatures(sheet._id),
    verifyUrl: docs.verifyUrl(sheet),
    catalog: await getDb().collection('catalog').find().sort({ value: 1 }).toArray(),
  };
}

r.get('/sheets/:id', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  const data = await viewData(req, sheet);
  const editable = data.role === 'observer' && EDITABLE_STATUSES.includes(sheet.status);
  res.render(editable ? 'sheet-edit' : 'sheet-view', { ...data, editable });
});

/** Автосохранение черновика (JSON, CSRF в заголовке). */
r.put('/api/sheets/:id', async (req, res) => {
  const s = await sheets.saveDraft(req, req.params.id, req.body ?? {});
  res.json({ ok: true, revision: s.revision, savedAt: s.updatedAt });
});

r.get('/api/sheets/:id/check', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  const errors = await approval.signingErrors(sheet);
  res.json({ ok: errors.length === 0, errors: errors.map((e) => ({ ...e, message: t(res.locals.lang, `ve_${e.code}`) })) });
});

r.post('/sheets/:id/lang', async (req, res) => {
  await sheets.changeLang(req, req.params.id, String(req.body.lang ?? ''));
  res.redirect(`/sheets/${req.params.id}`);
});

r.post('/sheets/:id/delete', async (req, res) => {
  await sheets.deleteSheet(req, req.params.id);
  res.redirect('/my/visited');
});

/** Страница подписания: результат проверок 4.3 и выбор способа подписи. */
r.get('/sheets/:id/sign', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  const role = participation(sheet, req.user._id);
  const mode = role === 'observed' && sheet.status === STATUS.PENDING ? 'confirm' : 'observer';
  if (mode === 'observer' && !(role === 'observer' && EDITABLE_STATUSES.includes(sheet.status))) throw new AppError(409, 'err_invalid_status');
  const errors = mode === 'observer' ? await approval.signingErrors(sheet) : [];
  res.render('sign', { ...(await viewData(req, sheet)), mode, errors, demoKeys: DEMO_KEYS, signError: /^(sigerr|err)_[a-z_]+$/.test(req.query.error) ? String(req.query.error) : null });
});

function signErrorRedirect(res, id, e) {
  if (e instanceof AppError && e.status === 422) return res.redirect(`/sheets/${id}/sign?error=${encodeURIComponent(e.code)}`);
  throw e;
}

r.post('/sheets/:id/sign', async (req, res) => {
  try {
    await approval.signAsObserver(req, req.params.id, { demoKey: req.body.demoKey, cms: req.body.cms });
  } catch (e) {
    return signErrorRedirect(res, req.params.id, e);
  }
  res.redirect(`/sheets/${req.params.id}`);
});

r.post('/sheets/:id/confirm', async (req, res) => {
  try {
    await approval.confirm(req, req.params.id, { demoKey: req.body.demoKey, cms: req.body.cms, comment: req.body.comment });
  } catch (e) {
    return signErrorRedirect(res, req.params.id, e);
  }
  res.redirect(`/sheets/${req.params.id}`);
});

/** Данные для NCALayer: PDF (base64), который будет подписан. */
r.get('/api/sheets/:id/sign-data', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  const prep = sheet.status === STATUS.PENDING
    ? await approval.prepareConfirmSigning(req, req.params.id)
    : await approval.prepareObserverSigning(req, req.params.id);
  // ИИН владельца профиля — фильтр ключей в NCALayer (signerParams.iin), чтобы
  // нельзя было случайно выбрать чужой ключ; отдаётся только самому пользователю.
  let iin = null;
  try {
    iin = req.user.iinEnc ? iinCrypto.decrypt(req.user.iinEnc) : null;
  } catch {
    iin = null;
  }
  res.set('Cache-Control', 'no-store');
  res.json({ data: prep.buffer.toString('base64'), sha256: prep.sha256, iin, anyChain: config.ncalayerAnyChain });
});

r.post('/sheets/:id/withdraw', async (req, res) => {
  await approval.withdraw(req, req.params.id);
  res.redirect(`/sheets/${req.params.id}`);
});

r.post('/sheets/:id/return', async (req, res) => {
  await approval.returnSheet(req, req.params.id, req.body.reason);
  res.redirect('/my/observed');
});

function sendFile(res, buf, name, type, inline = false) {
  res.set('Content-Type', type);
  res.set('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${name}"`);
  res.send(buf);
}

/** Предпросмотр PDF черновика (не сохраняется, не подписывается). */
r.get('/sheets/:id/preview.pdf', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  sendFile(res, await docs.renderOriginal(sheet), `${sheet.number}-preview.pdf`, 'application/pdf', true);
});

r.get('/sheets/:id/original.pdf', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  sendFile(res, await docs.originalPdf(sheet), `${sheet.number}-${sheet.lang}-original.pdf`, 'application/pdf');
});

r.get('/sheets/:id/signature', async (req, res) => {
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  if (sheet.status !== STATUS.CONFIRMED) throw new AppError(409, 'err_invalid_status');
  const { buffer, info } = await docs.signatureContainer(sheet);
  sendFile(res, buffer, info.filename, info.metadata.mode === 'demo' ? 'application/json' : 'application/pkcs7-signature');
});

/** PDF со штампами на языке оригинала или перевод (6.2). */
r.get('/sheets/:id/pdf/:lang', async (req, res) => {
  const lang = LANGS.includes(req.params.lang) ? req.params.lang : null;
  if (!lang) throw new AppError(404, 'err_not_found');
  const sheet = await sheets.loadSheetFor(req.user, req.params.id);
  if (![STATUS.PENDING, STATUS.CONFIRMED].includes(sheet.status)) throw new AppError(409, 'err_invalid_status');
  const buf = await docs.renderForLang(sheet, lang);
  await audit(req, lang === sheet.lang ? 'sheet_pdf' : 'sheet_translation', { objectType: 'sheet', objectId: sheet._id, details: { lang } });
  sendFile(res, buf, `${sheet.number}-${lang}.pdf`, 'application/pdf');
});

export default r;
