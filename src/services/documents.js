// Документы листа: подписываемый оригинал, печатная форма со штампами,
// переводы на другие языки (раздел 6.2). Все файлы — в GridFS с SHA-256.
import { getDb } from '../db/client.js';
import { config } from '../config.js';
import { renderSheetPdf } from './pdf.js';
import { putFile, readVerified } from './files.js';
import { templateById } from './sheets.js';
import { AppError } from '../errors.js';
import { STATUS } from '../domain/workflow.js';

export const verifyUrl = (sheet) => `${config.baseUrl}/verify/${sheet.verifyToken}`;

export async function renderOriginal(sheet) {
  const tpl = await templateById(sheet.templateId);
  return renderSheetPdf({
    sheet, tr: tpl.translations[sheet.lang], lang: sheet.lang, observedName: sheet.observedName, variant: 'original',
  });
}

/**
 * PDF для выдачи: на языке оригинала — печатная форма со штампами;
 * на другом языке — перевод с пометкой «Перевод. Подлинник составлен на … языке».
 * Для подтверждённых листов сохраняется в хранилище и выдаётся с проверкой SHA-256.
 */
export async function renderForLang(sheet, lang) {
  const db = getDb();
  const kind = lang === sheet.lang ? 'print' : 'translation';
  const confirmed = sheet.status === STATUS.CONFIRMED;
  if (confirmed) {
    const f = await db.collection('storage.files').findOne({ 'metadata.sheetId': sheet._id, 'metadata.kind': kind, 'metadata.lang': lang });
    if (f) return (await readVerified(f._id)).buffer;
  }
  const tpl = await templateById(sheet.templateId);
  const signatures = await db.collection('signatures').find({ sheetId: sheet._id, status: 'valid' }).sort({ signedAt: 1 }).toArray();
  const legal = signatures.length ? signatures.every((s) => s.legal) : config.signatureMode !== 'demo';
  const buf = await renderSheetPdf({
    sheet, tr: tpl.translations[lang], lang, observedName: sheet.observedName,
    variant: kind, signatures, verifyUrl: verifyUrl(sheet), legal,
  });
  // без второй подписи (запрос пришёлся на момент подтверждения) сохранять нельзя: копия отдаётся всегда
  if (confirmed && signatures.length === 2) {
    await putFile(buf, `${sheet.number}-${lang}-${kind}.pdf`, { sheetId: sheet._id, kind, lang, contentType: 'application/pdf' });
  }
  return buf;
}

export async function originalPdf(sheet) {
  if (!sheet.originalFileId) throw new AppError(404, 'err_not_found');
  return (await readVerified(sheet.originalFileId)).buffer;
}

export async function signatureContainer(sheet) {
  if (!sheet.containerFileId) throw new AppError(404, 'err_not_found');
  return readVerified(sheet.containerFileId);
}
