// ИИН: проверка контрольного разряда, шифрование AES-256-GCM, HMAC для сверки
// с ИИН из сертификата без расшифровки, частичная маскировка (9001******12).
import crypto from 'node:crypto';

const W1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const W2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];

export function iinCheckDigit(first11) {
  const d = [...first11].map(Number);
  let s = d.reduce((acc, x, i) => acc + x * W1[i], 0) % 11;
  if (s === 10) s = d.reduce((acc, x, i) => acc + x * W2[i], 0) % 11;
  return s === 10 ? null : s;
}

export function isValidIin(iin) {
  if (typeof iin !== 'string' || !/^\d{12}$/.test(iin)) return false;
  const check = iinCheckDigit(iin.slice(0, 11));
  return check !== null && check === Number(iin[11]);
}

/** Достраивает 11 цифр до корректного ИИН (используется для синтетических демо-данных). */
export function completeIin(first11) {
  const c = iinCheckDigit(first11);
  return c === null ? null : first11 + c;
}

export function maskIin(iin) {
  return iin ? `${iin.slice(0, 4)}******${iin.slice(10)}` : '';
}

function keyFrom(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest();
}

export function createIinCrypto(encSecret, hmacSecret) {
  if (!encSecret || !hmacSecret) throw new Error('IIN_ENC_KEY и IIN_HMAC_KEY обязательны');
  const key = keyFrom(encSecret);
  return {
    encrypt(iin) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      const enc = Buffer.concat([cipher.update(iin, 'utf8'), cipher.final()]);
      return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
    },
    decrypt(blob) {
      const [v, iv, tag, data] = String(blob).split(':');
      if (v !== 'v1') throw new Error('unknown IIN cipher version');
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
      d.setAuthTag(Buffer.from(tag, 'base64'));
      return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
    },
    hash(iin) {
      return crypto.createHmac('sha256', String(hmacSecret)).update(iin).digest('hex');
    },
  };
}
