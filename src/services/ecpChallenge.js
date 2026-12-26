// Подтверждение владения ключом ЭЦП: пользователь подписывает одноразовую строку,
// сервер проверяет подпись в NCANode. Нужно для входа и для привязки ключа к профилю.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { ncanodeProvider } from './signature/ncanode.js';
import { iinCrypto } from './iinCrypto.js';

const TTL_MS = 5 * 60_000;
// Назначение входит в подписываемый текст и сверяется: подпись для входа не годится для привязки
const PURPOSE = { login: 'Вход в систему взаимопосещений', link: 'Привязка ЭЦП к профилю в системе взаимопосещений' };

export function issueChallenge(req, purpose) {
  const data = Buffer.from(`${PURPOSE[purpose]} ${config.baseUrl}\n${crypto.randomBytes(32).toString('hex')}`).toString('base64');
  req.session.ecp = { purpose, data, expires: Date.now() + TTL_MS };
  return { data, anyChain: config.ncalayerAnyChain };
}

/** { ok, iin, iinHash } или { ok: false, error: код сообщения }. Открытый ИИН не сохранять и не журналировать. */
export async function verifyChallenge(req, purpose) {
  const challenge = req.session.ecp;
  delete req.session.ecp; // одна попытка на одну строку
  if (challenge?.purpose !== purpose || challenge.expires < Date.now()) return { ok: false, error: 'err_ecp_expired' };
  let iin = null;
  const v = await ncanodeProvider.verify({
    cmsBase64: req.body.cms, docBuffer: Buffer.from(challenge.data, 'base64'), login: true,
    iinHashOf: (x) => { iin = x; return iinCrypto.hash(x); },
  });
  return v.ok ? { ok: true, iin, iinHash: v.cert.iinHash } : { ok: false, error: `sigerr_${v.error}`, denied: v.error };
}
