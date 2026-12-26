// Подписание и согласование (разделы 4.4, 4.5): подпись наблюдателя → «На согласовании»,
// отзыв, возврат с причиной (аннулируют подпись наблюдателя), подтверждение подписью посещённого.
import { getDb } from '../db/client.js';
import { config } from '../config.js';
import { AppError, notFound } from '../errors.js';
import { STATUS, EDITABLE_STATUSES, checkAction } from '../domain/workflow.js';
import { validateForSigning, pickContent } from '../domain/validation.js';
import { addBusinessDays } from '../domain/workdays.js';
import { audit } from './audit.js';
import { notify } from './notifications.js';
import { putFile, readVerified, sha256 } from './files.js';
import { getSettings, academicYearStart } from './settings.js';
import { loadSheetFor, addHistory } from './sheets.js';
import { today, localDay } from '../localTime.js';
import { renderOriginal } from './documents.js';
import { iinCrypto } from './iinCrypto.js';
import { demoProvider } from './signature/demo.js';
import { ncanodeProvider } from './signature/ncanode.js';

export const provider = () => (config.signatureMode === 'ncanode' ? ncanodeProvider : demoProvider);

function ensure(check) {
  if (check.ok) return;
  if (check.reason === 'forbidden') throw new AppError(403, 'err_forbidden');
  if (check.reason === 'reason_required') throw new AppError(400, 'err_reason_required');
  if (check.reason === 'deleted') throw notFound();
  throw new AppError(409, 'err_invalid_status');
}

const link = (id) => `/sheets/${id}`;

export async function signingErrors(sheet) {
  const content = pickContent(sheet);
  return validateForSigning(content, { today: today(), academicYearStart: await academicYearStart() });
}

/**
 * Готовит PDF, который подписывает наблюдатель (на языке заполнения). PDF хранится
 * и переиспользуется, пока ревизия листа не изменилась, — подписывается ровно он.
 */
export async function prepareObserverSigning(req, sheetIdRaw) {
  const sheet = await loadSheetFor(req.user, sheetIdRaw);
  ensure(checkAction('sign', sheet, req.user._id));
  const errors = await signingErrors(sheet);
  if (errors.length) throw new AppError(422, 'err_validation', errors);
  if (!req.user.iinHash) throw new AppError(422, 'sigerr_no_iin');
  const s = sheet.signing;
  if (s && s.revision === sheet.revision && s.lang === sheet.lang) {
    const { buffer } = await readVerified(s.fileId);
    return { sheet, buffer, sha256: s.sha256, fileId: s.fileId, revision: sheet.revision };
  }
  const buffer = await renderOriginal(sheet);
  const { fileId, sha256: hash } = await putFile(buffer, `${sheet.number}-r${sheet.revision}-${sheet.lang}.pdf`, {
    sheetId: sheet._id, kind: 'to_sign', lang: sheet.lang, revision: sheet.revision, contentType: 'application/pdf',
  });
  await getDb().collection('sheets').updateOne(
    { _id: sheet._id, revision: sheet.revision },
    { $set: { signing: { fileId, sha256: hash, revision: sheet.revision, lang: sheet.lang } } },
  );
  return { sheet, buffer, sha256: hash, fileId, revision: sheet.revision };
}

async function verifySignature(req, role, docBuffer, docSha256, input, sheet, notSameAs = null) {
  const p = provider();
  const res = await p.verify({
    role, docBuffer, docSha256, user: req.user,
    demoKey: input.demoKey, cmsBase64: input.cms, iinHashOf: (iin) => iinCrypto.hash(iin),
  });
  let error = res.ok ? null : res.error;
  if (!error && (!req.user.iinHash || res.cert.iinHash !== req.user.iinHash)) error = 'iin_mismatch';
  if (!error && notSameAs && res.cert.iinHash === notSameAs) error = 'same_person';
  if (error) {
    await audit(req, 'sheet_sign_rejected', {
      objectType: 'sheet', objectId: sheet._id, details: { role, reason: error, certSerial: res.cert?.serial ?? null },
    });
    throw new AppError(422, `sigerr_${error}`);
  }
  // подпись доказала владение ключом: дальше ИИН профиля меняет только администратор
  if (p.legal && !req.user.iinVerified) await getDb().collection('users').updateOne({ _id: req.user._id }, { $set: { iinVerified: true } });
  return { ...res, provider: p };
}

function signatureDoc(req, sheet, role, revision, docSha256, v, extra = {}) {
  return {
    sheetId: sheet._id, role, signerId: req.user._id, signerName: req.user.fullName, revision,
    mode: v.provider.mode, legal: v.provider.legal,
    certSerial: v.cert.serial, certSubject: v.cert.subject, certCommonName: v.cert.commonName,
    certIinMasked: v.cert.iinMasked, certIinHash: v.cert.iinHash, certNotAfter: v.cert.notAfter ?? null,
    tspTime: v.tspTime ?? null, ocsp: v.ocsp ?? null, chain: v.chain ?? null,
    docSha256, status: 'valid', signedAt: new Date(), ...extra,
  };
}

export async function signAsObserver(req, sheetIdRaw, input = {}) {
  const prep = await prepareObserverSigning(req, sheetIdRaw);
  const { sheet } = prep;
  const v = await verifySignature(req, 'observer', prep.buffer, prep.sha256, input, sheet);
  const db = getDb();
  const settings = await getSettings();
  const now = new Date();
  const contentSha256 = sha256(Buffer.from(JSON.stringify(pickContent(sheet))));
  // файл подписи сохраняется до смены статуса: при сбое лист остаётся черновиком
  let cmsFileId = null;
  if (v.cms) {
    ({ fileId: cmsFileId } = await putFile(v.cms, `${sheet.number}-observer.cms`, { sheetId: sheet._id, kind: 'cms_observer', revision: prep.revision }));
  }
  const updated = await db.collection('sheets').findOneAndUpdate(
    { _id: sheet._id, observerId: req.user._id, status: { $in: EDITABLE_STATUSES }, revision: prep.revision },
    {
      $set: {
        status: STATUS.PENDING, contentSha256, originalFileId: prep.fileId, originalSha256: prep.sha256,
        submittedAt: now, dueAt: addBusinessDays(now, settings.responseDays, settings.holidays, localDay),
        overdue: false, reminderSentAt: null, observedComment: null, updatedAt: now,
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw new AppError(409, 'err_stale');
  await db.collection('storage.files').updateOne({ _id: prep.fileId }, { $set: { 'metadata.kind': 'original' } });
  await db.collection('signatures').insertOne(signatureDoc(req, sheet, 'observer', prep.revision, prep.sha256, v, { cmsFileId, demoSigner: v.signer ?? null }));
  await addHistory(sheet._id, sheet.status, STATUS.PENDING, req.user._id);
  await audit(req, 'sheet_sign', { objectType: 'sheet', objectId: sheet._id, details: { role: 'observer', certSerial: v.cert.serial, mode: v.provider.mode } });
  await audit(req, 'sheet_submit', { objectType: 'sheet', objectId: sheet._id, details: { number: sheet.number } });
  await notify(sheet.observedId, 'submitted', { sheetId: sheet._id, params: { number: sheet.number }, link: link(sheet._id) });
  return updated;
}

async function annulObserverSignature(sheetId, reason) {
  await getDb().collection('signatures').updateMany(
    { sheetId, role: 'observer', status: 'valid' },
    { $set: { status: 'annulled', annulledAt: new Date(), annulReason: reason } },
  );
}

async function leavePending(req, sheetIdRaw, action, extra = {}) {
  const sheet = await loadSheetFor(req.user, sheetIdRaw);
  ensure(checkAction(action, sheet, req.user._id, extra));
  const to = action === 'withdraw' ? STATUS.WITHDRAWN : STATUS.RETURNED;
  const actorField = action === 'withdraw' ? 'observerId' : 'observedId';
  const reason = String(extra.reason ?? '').trim().slice(0, 2000) || null;
  const set = { status: to, dueAt: null, overdue: false, updatedAt: new Date() };
  if (action === 'return') Object.assign(set, { returnReason: reason, returnedAt: new Date() });
  const r = await getDb().collection('sheets').findOneAndUpdate(
    { _id: sheet._id, [actorField]: req.user._id, status: STATUS.PENDING },
    { $set: set, $unset: { signing: '' } },
    { returnDocument: 'after' },
  );
  if (!r) throw new AppError(409, 'err_stale');
  await annulObserverSignature(sheet._id, action === 'withdraw' ? 'withdrawn' : 'returned');
  await addHistory(sheet._id, STATUS.PENDING, to, req.user._id, reason);
  return { sheet, updated: r, reason };
}

export async function withdraw(req, sheetIdRaw) {
  const { sheet, updated } = await leavePending(req, sheetIdRaw, 'withdraw');
  await audit(req, 'sheet_withdraw', { objectType: 'sheet', objectId: sheet._id, details: { number: sheet.number } });
  await notify(sheet.observedId, 'withdrawn', { sheetId: sheet._id, params: { number: sheet.number } });
  return updated;
}

export async function returnSheet(req, sheetIdRaw, reasonRaw) {
  const { sheet, updated, reason } = await leavePending(req, sheetIdRaw, 'return', { reason: reasonRaw });
  await audit(req, 'sheet_return', { objectType: 'sheet', objectId: sheet._id, details: { number: sheet.number, reason } });
  await notify(sheet.observerId, 'returned', { sheetId: sheet._id, params: { number: sheet.number, reason }, link: link(sheet._id) });
  return updated;
}

/** PDF, который подписывает посещённый: тот же оригинал, что подписал наблюдатель. */
export async function prepareConfirmSigning(req, sheetIdRaw) {
  const sheet = await loadSheetFor(req.user, sheetIdRaw);
  ensure(checkAction('confirm', sheet, req.user._id));
  if (!req.user.iinHash) throw new AppError(422, 'sigerr_no_iin');
  const { buffer } = await readVerified(sheet.originalFileId);
  return { sheet, buffer, sha256: sheet.originalSha256 };
}

export async function confirm(req, sheetIdRaw, input = {}) {
  const { sheet, buffer, sha256: docSha } = await prepareConfirmSigning(req, sheetIdRaw);
  const comment = String(input.comment ?? '').trim().slice(0, 2000) || null;
  const db = getDb();
  const observerSig = await db.collection('signatures').findOne({ sheetId: sheet._id, role: 'observer', status: 'valid' });
  // два профиля одного человека не должны дать лист, подписанный им с обеих сторон
  const v = await verifySignature(req, 'observed', buffer, docSha, input, sheet, observerSig?.certIinHash);
  const now = new Date();
  // Всё, что может не получиться, делается до смены статуса: подтверждённый лист
  // не должен остаться без подписи посещённого и без контейнера.
  // Подпись наблюдателя сделана в другом режиме (сменили SIGNATURE_MODE) — объединять нечего
  if (!observerSig || observerSig.mode !== v.provider.mode) throw new AppError(409, 'err_sig_mode');
  let container;
  let containerName;
  let cmsFileId = null;
  if (v.provider.mode === 'demo') {
    container = demoProvider.buildContainer(docSha, [observerSig.demoSigner, v.signer]);
    containerName = `${sheet.number}.demo.json`;
  } else {
    // ЭЦП: CMS посещённого хранится отдельно, итоговый контейнер — один CMS
    // SignedData с обоими SignerInfo над тем же PDF (наблюдатель, затем посещённый).
    const { buffer: observerCms } = await readVerified(observerSig.cmsFileId);
    container = ncanodeProvider.buildContainer([observerCms, v.cms]);
    containerName = `${sheet.number}.cms`;
    ({ fileId: cmsFileId } = await putFile(v.cms, `${sheet.number}-observed.cms`, { sheetId: sheet._id, kind: 'cms_observed' }));
  }
  const { fileId: containerFileId } = await putFile(container, containerName, { sheetId: sheet._id, kind: 'signature', mode: v.provider.mode });
  // originalFileId в условии: отзыв и новая подпись во время проверки меняют оригинал
  const updated = await db.collection('sheets').findOneAndUpdate(
    { _id: sheet._id, observedId: req.user._id, status: STATUS.PENDING, revision: sheet.revision, originalFileId: sheet.originalFileId },
    { $set: { status: STATUS.CONFIRMED, containerFileId, confirmedAt: now, observedComment: comment, overdue: false, updatedAt: now } },
    { returnDocument: 'after' },
  );
  if (!updated) throw new AppError(409, 'err_stale');
  const commentSha256 = comment ? sha256(Buffer.from(comment)) : null;
  await db.collection('signatures').insertOne(signatureDoc(req, sheet, 'observed', sheet.revision, docSha, v, { cmsFileId, demoSigner: v.signer ?? null, commentSha256 }));
  await addHistory(sheet._id, STATUS.PENDING, STATUS.CONFIRMED, req.user._id, comment);
  await audit(req, 'sheet_sign', { objectType: 'sheet', objectId: sheet._id, details: { role: 'observed', certSerial: v.cert.serial, mode: v.provider.mode } });
  await audit(req, 'sheet_confirm', { objectType: 'sheet', objectId: sheet._id, details: { number: sheet.number } });
  await notify(sheet.observerId, 'confirmed', { sheetId: sheet._id, params: { number: sheet.number }, link: link(sheet._id) });
  return updated;
}

/** Публичная проверка по QR (без входа): номер, подписанты, время, результат. */
export async function publicVerification(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{10,64}$/.test(token)) return null;
  const db = getDb();
  const sheet = await db.collection('sheets').findOne({ verifyToken: token, deletedAt: { $exists: false } });
  if (!sheet) return null;
  const sigs = await db.collection('signatures').find({ sheetId: sheet._id, status: 'valid' }).sort({ signedAt: 1 }).toArray();
  let integrity = null;
  if (sheet.originalFileId) {
    try {
      await readVerified(sheet.originalFileId);
      integrity = sigs.every((s) => s.docSha256 === sheet.originalSha256);
    } catch {
      integrity = false;
    }
  }
  let containerOk = null;
  if (sheet.containerFileId && sigs.length && sigs.every((s) => s.mode === 'demo')) {
    try {
      const { buffer } = await readVerified(sheet.containerFileId);
      containerOk = demoProvider.checkContainer(buffer, sheet.originalSha256);
    } catch {
      containerOk = false;
    }
  } else if (sheet.containerFileId && sigs.length && sigs.every((s) => s.mode === 'ncanode')) {
    // Повторная проверка контейнера в NCANode над сохранённым PDF (null — сервис недоступен).
    try {
      const [{ buffer }, { buffer: pdf }] = await Promise.all([readVerified(sheet.containerFileId), readVerified(sheet.originalFileId)]);
      containerOk = await ncanodeProvider.checkContainer(buffer, pdf, sigs.map((s) => s.certSerial), (iin) => iinCrypto.hash(iin));
    } catch {
      containerOk = false;
    }
  }
  return { sheet, signatures: sigs, integrity, containerOk };
}

