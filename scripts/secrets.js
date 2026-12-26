// npm run secrets [база ...] — создаёт недостающие секреты в .env и перешифровывает ИИН.
// Без своих ключей ИИН зашифрованы значением из открытого кода, то есть не защищены.
// Прежние ключи: OLD_IIN_ENC_KEY и OLD_IIN_HMAC_KEY, иначе — значения для разработки.
// Скрипт можно запускать повторно: уже перешифрованные записи пропускаются.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';
import { DEV_SECRETS } from '../src/devSecrets.js';
import { createIinCrypto } from '../src/domain/iin.js';

/** Дописывает в файл только отсутствующие секреты; существующие не меняет. */
export function ensureSecrets(file) {
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = dotenv.parse(text);
  const added = Object.keys(DEV_SECRETS).filter((k) => !have[k]);
  if (added.length) {
    const kept = text.split('\n').filter((l) => !added.some((k) => new RegExp(`^\\s*${k}\\s*=`).test(l))).join('\n').trimEnd();
    const lines = added.map((k) => `${k}=${crypto.randomBytes(48).toString('base64url')}`);
    fs.writeFileSync(file, `${[kept, ...lines].filter(Boolean).join('\n')}\n`, { mode: 0o600 });
  }
  if (fs.existsSync(file)) fs.chmodSync(file, 0o600); // читает только владелец
  return { added, values: dotenv.parse(fs.readFileSync(file, 'utf8')) };
}

export async function reencrypt(db, from, to) {
  const hashes = new Map();
  const res = { users: 0, skipped: 0, unreadable: 0, signatures: 0 };
  for (const u of await db.collection('users').find({ iinEnc: { $type: 'string' } }).toArray()) {
    let iin = null;
    try {
      iin = to.decrypt(u.iinEnc);
      res.skipped += 1;
    } catch {
      try { iin = from.decrypt(u.iinEnc); } catch { res.unreadable += 1; continue; }
      await db.collection('users').updateOne({ _id: u._id }, { $set: { iinEnc: to.encrypt(iin), iinHash: to.hash(iin) } });
      res.users += 1;
    }
    hashes.set(from.hash(iin), to.hash(iin));
  }
  const current = new Set(hashes.values());
  for (const s of await db.collection('signatures').find({ certIinHash: { $type: 'string' } }, { projection: { certIinHash: 1 } }).toArray()) {
    if (current.has(s.certIinHash)) continue;
    // владельца такого ИИН в базе больше нет: старый отпечаток можно подобрать, поэтому он стирается
    await db.collection('signatures').updateOne({ _id: s._id }, { $set: { certIinHash: hashes.get(s.certIinHash) ?? null } });
    res.signatures += 1;
  }
  return res;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { added, values } = ensureSecrets(path.resolve('.env'));
  console.log(added.length ? `В .env добавлены: ${added.join(', ')}` : 'Все секреты уже есть в .env');
  const from = createIinCrypto(process.env.OLD_IIN_ENC_KEY || DEV_SECRETS.IIN_ENC_KEY, process.env.OLD_IIN_HMAC_KEY || DEV_SECRETS.IIN_HMAC_KEY);
  const to = createIinCrypto(values.IIN_ENC_KEY, values.IIN_HMAC_KEY);
  const client = await new MongoClient(process.env.MONGODB_URI || values.MONGODB_URI || 'mongodb://127.0.0.1:27017').connect();
  const names = process.argv.slice(2);
  for (const name of names.length ? names : [values.MONGODB_DB || 'mutual_visits']) {
    const r = await reencrypt(client.db(name), from, to);
    console.log(`${name}: ИИН перешифровано ${r.users}, уже с новым ключом ${r.skipped}, не читаются ${r.unreadable}, отпечатков в подписях обновлено ${r.signatures}`);
  }
  await client.close();
}
