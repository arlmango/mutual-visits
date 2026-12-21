// Интеграция с ЭЦП НУЦ РК: подпись создаётся в браузере через NCALayer
// (CMS/CAdES detached над PDF с меткой времени TSP), проверка — на сервере через
// NCANode v3 (https://github.com/ncanode-kz/NCANode): POST /cms/verify проверяет
// подпись над переданным PDF, цепочку до корня НУЦ РК, OCSP, срок и метку времени.
//
// Разбор ответа следует схеме CmsVerificationResponse из openapi.yml NCANode v3:
// { valid, signers: [{ status: VALID|INVALID|INDETERMINATE, subIndication,
//   certificates: [{ valid, keyUsage, serialNumber, notBefore, notAfter,
//   subject: { iin, commonName, dn }, revocations: [{ by, revoked }] }],
//   tsp: { genTime, ... } }] }.
// Проверено на имитаторе NCANode (scripts/mock-ncanode.js); с реальным NCANode
// и ключами НУЦ РК — нет (см. README).
import { config } from '../../config.js';
import { decodeBase64, inspect, mergeDetached } from './cms.js';

const maskIin = (iin) => `${iin.slice(0, 4)}******${iin.slice(10)}`;

async function callVerify(cmsDer, docBuffer) {
  if (!config.ncanodeUrl) return { error: 'unavailable' };
  try {
    const r = await fetch(`${config.ncanodeUrl.replace(/\/$/, '')}/cms/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        cms: cmsDer.toString('base64'),
        data: docBuffer.toString('base64'), // detached: подписан именно этот PDF
        revocationCheck: ['OCSP'],
      }),
      signal: AbortSignal.timeout(config.ncanodeTimeoutMs),
    });
    const body = await r.json().catch(() => null);
    if (!body) return { error: 'unavailable' };
    if (!r.ok && r.status >= 500) return { error: 'unavailable' };
    if (!r.ok) return { error: 'invalid', body };
    return { body };
  } catch {
    return { error: 'unavailable' };
  }
}

/** Причина отказа по subIndication (ETSI EN 319 102-1) и полям сертификата. */
function signerError(signer, cert) {
  const sub = String(signer.subIndication ?? '');
  if ((cert.revocations ?? []).some((x) => x.revoked === true) || /REVOKED/.test(sub)) return 'revoked';
  if (/EXPIRED|OUT_OF_BOUNDS|NOT_YET_VALID/.test(sub)) return 'expired';
  if (/HASH_FAILURE/.test(sub)) return 'doc_mismatch';
  if (/TIMESTAMP/.test(sub)) return 'tsp';
  if (/CHAIN|NO_CERTIFICATE|CERTIFICATE_CHAIN|NO_POE|TRY_LATER/.test(sub)) return 'chain';
  if (signer.status && signer.status !== 'VALID') return 'invalid';
  if (cert.valid === false) return 'chain';
  return null;
}

/** Данные подписанта из элемента signers[] ответа NCANode. */
function readSigner(signer, iinHashOf) {
  const certs = signer.certificates ?? [];
  // certificates[] — цепочка; сертификат подписанта — тот, у которого есть ИИН
  // и назначение SIGN (у корневого и промежуточных ИИН нет).
  const cert = certs.find((c) => c.subject?.iin && c.keyUsage === 'SIGN')
    ?? certs.find((c) => c.subject?.iin) ?? certs[0] ?? {};
  const iin = cert.subject?.iin ? String(cert.subject.iin) : null;
  const info = {
    serial: String(cert.serialNumber ?? ''),
    subject: String(cert.subject?.dn ?? ''),
    commonName: String(cert.subject?.commonName ?? ''),
    iinHash: iin && /^\d{12}$/.test(iin) ? iinHashOf(iin) : null,
    iinMasked: iin && /^\d{12}$/.test(iin) ? maskIin(iin) : null,
    notBefore: cert.notBefore ? new Date(cert.notBefore) : null,
    notAfter: cert.notAfter ? new Date(cert.notAfter) : null,
  };
  const genTime = signer.tsp?.genTime ?? signer.bestSignatureTime;
  const tspTime = signer.tsp?.genTime ? new Date(genTime) : null;
  let error = signerError(signer, cert);
  if (!error && cert.keyUsage && cert.keyUsage !== 'SIGN') error = 'key_usage'; // ключ AUTH не подписывает документы
  if (!error && info.notAfter && info.notAfter < (tspTime ?? new Date())) error = 'expired';
  if (!error && !tspTime) error = 'tsp'; // ТЗ: CAdES с меткой времени TSP обязательна
  return { cert: info, tspTime, error };
}

export const ncanodeProvider = {
  mode: 'ncanode',
  legal: true,
  fileExt: 'cms',

  /** Проверка CMS одного подписанта над PDF. */
  async verify({ cmsBase64, docBuffer, iinHashOf }) {
    const der = decodeBase64(cmsBase64);
    if (!der) return { ok: false, error: 'invalid' };
    let shape;
    try {
      shape = inspect(der);
    } catch {
      return { ok: false, error: 'invalid' };
    }
    // Один подписант и detached: иначе в контейнер мог бы попасть чужой SignerInfo
    // или подписан не PDF, а вложенное содержимое.
    if (shape.signers !== 1 || !shape.detached) return { ok: false, error: 'invalid' };

    const res = await callVerify(der, docBuffer);
    if (res.error) return { ok: false, error: res.error };
    const signers = res.body.signers ?? [];
    if (signers.length !== 1) return { ok: false, error: 'invalid' };
    const s = readSigner(signers[0], iinHashOf);
    if (s.error) return { ok: false, error: s.error, cert: s.cert, ocsp: s.error === 'revoked' ? 'revoked' : null };
    if (res.body.valid !== true) return { ok: false, error: 'invalid', cert: s.cert };
    return { ok: true, cert: s.cert, ocsp: 'good', chain: 'trusted', tspTime: s.tspTime, cms: der };
  },

  /** Один контейнер CMS с подписями наблюдателя и посещённого (обе — над тем же PDF). */
  buildContainer(cmsList) {
    return mergeDetached(cmsList);
  },

  /**
   * Повторная проверка итогового контейнера (страница проверки по QR):
   * все подписи действительны и совпадают по серийным номерам с сохранёнными.
   * null — NCANode недоступен.
   */
  async checkContainer(der, docBuffer, expectedSerials, iinHashOf) {
    const res = await callVerify(der, docBuffer);
    if (res.error === 'unavailable') return null;
    if (res.error || res.body.valid !== true) return false;
    const signers = (res.body.signers ?? []).map((x) => readSigner(x, iinHashOf));
    if (signers.length !== expectedSerials.length || signers.some((x) => x.error)) return false;
    const got = signers.map((x) => x.cert.serial.toLowerCase()).sort();
    const want = expectedSerials.map((x) => String(x).toLowerCase()).sort();
    return got.every((v, i) => v === want[i]);
  },
};
