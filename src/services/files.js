// Файлы в GridFS с SHA-256. Целостность проверяется при каждой выдаче.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { bucket, getDb } from '../db/client.js';

export const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export async function putFile(buffer, filename, metadata) {
  const hash = sha256(buffer);
  const upload = bucket().openUploadStream(filename, { metadata: { ...metadata, sha256: hash } });
  await new Promise((resolve, reject) => {
    Readable.from([buffer]).pipe(upload).on('finish', resolve).on('error', reject);
  });
  return { fileId: upload.id, sha256: hash };
}

export async function fileInfo(fileId) {
  return getDb().collection('storage.files').findOne({ _id: fileId });
}

/** Читает файл и сверяет SHA-256 с сохранённым; при расхождении — ошибка. */
export async function readVerified(fileId) {
  const info = await fileInfo(fileId);
  if (!info) throw Object.assign(new Error('Файл не найден'), { status: 404 });
  const chunks = [];
  for await (const c of bucket().openDownloadStream(fileId)) chunks.push(c);
  const buf = Buffer.concat(chunks);
  if (sha256(buf) !== info.metadata?.sha256) {
    throw Object.assign(new Error('Нарушена целостность файла (SHA-256 не совпадает)'), { status: 500 });
  }
  return { buffer: buf, info };
}

export async function findFiles(filter) {
  return getDb().collection('storage.files').find(filter).sort({ uploadDate: -1 }).toArray();
}
