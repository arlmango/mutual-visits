// Общий отчёт формируется в фоне; по готовности — уведомление автору.
// Сформированные отчёты хранятся в истории с параметрами, автором и файлами.
import { getDb } from '../db/client.js';
import { buildReport } from './exports.js';
import { putFile } from './files.js';
import { notify } from './notifications.js';
import { audit } from './audit.js';
import { AppError } from '../errors.js';
import { filterToQuery } from './filters.js';
import { localDay } from '../localTime.js';

/** При старте: отчёты, прерванные остановкой сервера, уже никто не доделает. */
export async function failInterruptedReports() {
  await getDb().collection('reports').updateMany({ status: 'pending' }, { $set: { status: 'failed', error: 'Сервер был перезапущен' } });
}

export async function startReport(req, f, lang) {
  const db = getDb();
  // отчёт строится по всей базе: второй подряд от того же автора ждёт завершения первого
  if (await db.collection('reports').findOne({ authorId: req.user._id, status: 'pending', createdAt: { $gt: new Date(Date.now() - 10 * 60_000) } })) {
    throw new AppError(409, 'err_report_busy');
  }
  const doc = {
    params: { query: filterToQuery(f), lang }, authorId: req.user._id, authorName: req.user.fullName,
    status: 'pending', createdAt: new Date(),
  };
  const { insertedId } = await db.collection('reports').insertOne(doc);
  await audit(req, 'report_generate', { objectType: 'report', objectId: insertedId, details: doc.params });
  const user = req.user;
  const job = (async () => {
    const started = Date.now();
    try {
      const { pdf, xlsx, summary } = await buildReport(f, user, lang);
      const stamp = localDay();
      const p = await putFile(pdf, `report-${stamp}-${lang}.pdf`, { reportId: insertedId, kind: 'report', lang, contentType: 'application/pdf' });
      const x = await putFile(xlsx, `report-${stamp}-${lang}.xlsx`, { reportId: insertedId, kind: 'report', lang });
      await db.collection('reports').updateOne({ _id: insertedId }, {
        $set: { status: 'ready', pdfFileId: p.fileId, xlsxFileId: x.fileId, summary, durationMs: Date.now() - started, finishedAt: new Date() },
      });
    } catch (err) {
      console.error('[report]', err);
      await db.collection('reports').updateOne({ _id: insertedId }, { $set: { status: 'failed', error: String(err.message).slice(0, 500) } });
      return;
    }
    await notify(user._id, 'report_ready', { params: {}, link: '/admin/reports' });
  })().catch((err) => console.error('[report]', err)); // необработанная ошибка в фоне остановила бы сервер
  return { id: insertedId, job };
}
