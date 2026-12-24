// ИМИТАТОР NCANode v3 для разработки и тестов — НЕ заменяет NCANode и не делает
// подпись юридически значимой. Отвечает на POST /cms/verify по схеме
// CmsVerificationResponse (openapi.yml NCANode v3) и по-настоящему проверяет
// криптографию CMS над переданным документом (RSA/ECDSA через WebCrypto, pkijs).
// Чего он НЕ делает: не строит цепочку до корня НУЦ РК, не ходит в OCSP/TSP,
// не поддерживает ГОСТ. Вместо этого:
//   * «отозванные» сертификаты — серийные номера (hex) из MOCK_NCANODE_REVOKED;
//   * «недоверенная цепочка» — издатель с CN, содержащим UNTRUSTED;
//   * метка времени — атрибут signingTime (у NCALayer — настоящая метка TSP).
// Запуск: node scripts/mock-ncanode.js  (порт NCANODE_MOCK_PORT, по умолчанию 14579)
import http from 'node:http';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

pkijs.setEngine('node', new pkijs.CryptoEngine({ name: 'node', crypto: crypto.webcrypto }));

const OID = {
  cn: '2.5.4.3', serialNumber: '2.5.4.5', surname: '2.5.4.4', o: '2.5.4.10', c: '2.5.4.6',
  extKeyUsage: '2.5.29.37', clientAuth: '1.3.6.1.5.5.7.3.2',
  messageDigest: '1.2.840.113549.1.9.4', signingTime: '1.2.840.113549.1.9.5', tsToken: '1.2.840.113549.1.9.16.2.14',
};
const HASH = { '2.16.840.1.101.3.4.2.1': 'sha256', '2.16.840.1.101.3.4.2.2': 'sha384', '2.16.840.1.101.3.4.2.3': 'sha512', '1.3.14.3.2.26': 'sha1' };

const rdn = (name, oid) => name.typesAndValues.find((x) => x.type === oid)?.value.valueBlock.value ?? null;
const dn = (name) => name.typesAndValues.map((x) => `${({ [OID.cn]: 'CN', [OID.serialNumber]: 'SERIALNUMBER', [OID.surname]: 'SURNAME', [OID.o]: 'O', [OID.c]: 'C' })[x.type] ?? x.type}=${x.value.valueBlock.value}`).join(', ');
// Серийный номер — hex целыми байтами без знакового 00 (как печатает openssl x509 -serial, в нижнем регистре).
const hex = (cert) => Buffer.from(cert.serialNumber.valueBlock.valueHexView).toString('hex').replace(/^00(?=[89a-f])/, '');

function certInfo(cert, revokedSet) {
  const serial = rdn(cert.subject, OID.serialNumber) ?? '';
  const iin = /^IIN(\d{12})$/.exec(serial)?.[1] ?? null;
  const eku = cert.extensions?.find((e) => e.extnID === OID.extKeyUsage)?.parsedValue?.keyPurposes ?? [];
  const serialHex = hex(cert);
  return {
    valid: true,
    keyUsage: eku.length && eku.every((p) => p === OID.clientAuth) ? 'AUTH' : 'SIGN',
    keyUser: iin ? ['INDIVIDUAL'] : [],
    serialNumber: serialHex,
    notBefore: cert.notBefore.value.toISOString(),
    notAfter: cert.notAfter.value.toISOString(),
    signAlg: cert.signatureAlgorithm.algorithmId,
    subject: { commonName: rdn(cert.subject, OID.cn), iin, dn: dn(cert.subject) },
    issuer: { commonName: rdn(cert.issuer, OID.cn), dn: dn(cert.issuer) },
    revocations: [{ by: 'OCSP', revoked: revokedSet.has(serialHex.toLowerCase()), revocationTime: null, reason: null }],
  };
}

function signerCert(sd, si) {
  const sid = si.sid;
  return (sd.certificates ?? []).find((c) => c instanceof pkijs.Certificate
    && c.issuer.isEqual(sid.issuer) && c.serialNumber.isEqual(sid.serialNumber));
}

async function verifySigner(sd, i, data, revokedSet) {
  const si = sd.signerInfos[i];
  const cert = signerCert(sd, si);
  if (!cert) return { status: 'INDETERMINATE', subIndication: 'NO_SIGNING_CERTIFICATE_FOUND', certificates: [], tsp: null };
  const info = certInfo(cert, revokedSet);
  const attrs = si.signedAttrs?.attributes ?? [];
  const md = attrs.find((a) => a.type === OID.messageDigest)?.values[0]?.valueBlock.valueHexView;
  const st = attrs.find((a) => a.type === OID.signingTime)?.values[0];
  const hashName = HASH[si.digestAlgorithm.algorithmId] ?? 'sha256';
  const genTime = st?.toDate ? st.toDate().toISOString() : null;
  const out = {
    status: 'VALID', subIndication: null, message: 'MOCK', adesLevel: genTime ? 'T' : 'B',
    bestSignatureTime: genTime, certificates: [info],
    tsp: genTime ? { genTime, policy: 'MOCK (signingTime)', tsa: 'MOCK', serialNumber: null, hash: null, tspHashAlgorithm: hashName } : null,
  };
  if (!md || !data || !crypto.createHash(hashName).update(data).digest().equals(Buffer.from(md))) {
    return { ...out, status: 'INVALID', subIndication: 'HASH_FAILURE' };
  }
  let ok = false;
  try {
    ok = await sd.verify({ signer: i, data: new Uint8Array(data).buffer, checkChain: false });
  } catch {
    ok = false;
  }
  if (!ok) return { ...out, status: 'INVALID', subIndication: 'SIG_CRYPTO_FAILURE' };
  const now = new Date();
  if (info.revocations[0].revoked) return { ...out, status: 'INDETERMINATE', subIndication: 'REVOKED_NO_POE' };
  if (cert.notAfter.value < now || cert.notBefore.value > now) {
    info.valid = false;
    return { ...out, status: 'INDETERMINATE', subIndication: 'OUT_OF_BOUNDS_NO_POE' };
  }
  if (/UNTRUSTED/.test(info.issuer.commonName ?? '')) {
    info.valid = false;
    return { ...out, status: 'INDETERMINATE', subIndication: 'NO_CERTIFICATE_CHAIN_FOUND' };
  }
  return out;
}

export async function verifyCms(body, revokedSet = new Set()) {
  const der = Buffer.from(String(body?.cms ?? ''), 'base64');
  const asn = asn1js.fromBER(new Uint8Array(der).buffer);
  if (!der.length || asn.offset === -1) return { code: 400, json: { status: 400, message: 'Invalid CMS' } };
  let sd;
  try {
    sd = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: asn.result }).content });
  } catch {
    return { code: 400, json: { status: 400, message: 'Invalid CMS' } };
  }
  const data = body.data ? Buffer.from(String(body.data), 'base64') : (sd.encapContentInfo.eContent ? Buffer.from(sd.encapContentInfo.eContent.getValue()) : null);
  const signers = [];
  for (let i = 0; i < sd.signerInfos.length; i += 1) signers.push(await verifySigner(sd, i, data, revokedSet));
  return { code: 200, json: { status: 200, message: '', valid: signers.length > 0 && signers.every((s) => s.status === 'VALID'), signers } };
}

export function createMockNcanode({ revoked = [] } = {}) {
  const revokedSet = new Set(revoked.map((s) => s.toLowerCase()));
  return http.createServer((req, res) => {
    const send = (code, json) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (req.method === 'GET' && req.url === '/actuator/health') return send(200, { status: 'UP', mock: true });
    if (req.method !== 'POST' || req.url !== '/cms/verify') return send(404, { status: 404, message: 'Not found' });
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 40 * 1024 * 1024) req.destroy(); else chunks.push(c); });
    req.on('end', async () => {
      try {
        const r = await verifyCms(JSON.parse(Buffer.concat(chunks).toString('utf8')), revokedSet);
        send(r.code, r.json);
      } catch {
        send(400, { status: 400, message: 'Bad request' });
      }
    });
    return undefined;
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.NCANODE_MOCK_PORT ?? 14579);
  const revoked = (process.env.MOCK_NCANODE_REVOKED ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  createMockNcanode({ revoked }).listen(port, '127.0.0.1', () => {
    console.log(`ИМИТАТОР NCANode (не для боевого использования): http://127.0.0.1:${port}/cms/verify`);
  });
}
