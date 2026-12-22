// Локальная работа с CMS (CAdES) без криптографии: разбор структуры и объединение
// подписей. Проверку подписи, цепочки, OCSP и TSP выполняет NCANode.
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

const SIGNED_DATA = '1.2.840.113549.1.7.2';
const MAX_CMS_BYTES = 256 * 1024; // CMS одного подписанта с цепочкой и меткой времени — единицы КБ

function parse(der) {
  const buf = Buffer.isBuffer(der) ? der : Buffer.from(der);
  if (buf.length === 0 || buf.length > MAX_CMS_BYTES) throw new Error('cms_size');
  const asn = asn1js.fromBER(new Uint8Array(buf).buffer);
  if (asn.offset === -1) throw new Error('cms_der');
  const ci = new pkijs.ContentInfo({ schema: asn.result });
  if (ci.contentType !== SIGNED_DATA) throw new Error('cms_type');
  return new pkijs.SignedData({ schema: ci.content });
}

/** Base64 → DER с проверкой алфавита (переносы строк и PEM-заголовки NCALayer допускаются). */
export function decodeBase64(b64) {
  if (typeof b64 !== 'string') return null;
  const s = b64.replace(/-----(BEGIN|END) [A-Z0-9 ]+-----/g, '').replace(/\s/g, '');
  if (!s || !/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) return null;
  return Buffer.from(s, 'base64');
}

/**
 * Структура CMS: число подписантов и признак detached (нет вложенного содержимого).
 * Бросает ошибку, если это не CMS SignedData.
 */
export function inspect(der) {
  const sd = parse(der);
  return {
    signers: sd.signerInfos.length,
    detached: !sd.encapContentInfo.eContent,
    certificates: (sd.certificates ?? []).length,
  };
}

/**
 * Объединяет detached-подписи над одним документом в один контейнер SignedData:
 * все SignerInfo (с их подписанными атрибутами и метками времени), сертификаты
 * и алгоритмы хеширования. Сами подписи не меняются, поэтому каждая остаётся
 * проверяемой тем же PDF.
 */
export function mergeDetached(ders) {
  if (!ders.length) throw new Error('cms_empty');
  const all = ders.map(parse);
  if (all.some((sd) => sd.encapContentInfo.eContent)) throw new Error('cms_not_detached');
  const base = all[0];
  const contentType = base.encapContentInfo.eContentType;
  if (all.some((sd) => sd.encapContentInfo.eContentType !== contentType)) throw new Error('cms_content_type');

  const certs = [];
  const seenCerts = new Set();
  const algs = [];
  const seenAlgs = new Set();
  const crls = [];
  for (const sd of all) {
    for (const c of sd.certificates ?? []) {
      const key = Buffer.from(c.toSchema().toBER(false)).toString('base64');
      if (!seenCerts.has(key)) { seenCerts.add(key); certs.push(c); }
    }
    for (const a of sd.digestAlgorithms) {
      const key = Buffer.from(a.toSchema().toBER(false)).toString('base64');
      if (!seenAlgs.has(key)) { seenAlgs.add(key); algs.push(a); }
    }
    crls.push(...(sd.crls ?? []));
  }
  const merged = new pkijs.SignedData({
    version: Math.max(...all.map((sd) => sd.version)),
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: contentType }),
    digestAlgorithms: algs,
    signerInfos: all.flatMap((sd) => sd.signerInfos),
  });
  if (certs.length) merged.certificates = certs;
  if (crls.length) merged.crls = crls;
  const ci = new pkijs.ContentInfo({ contentType: SIGNED_DATA, content: merged.toSchema(true) });
  return Buffer.from(ci.toSchema().toBER(false));
}
