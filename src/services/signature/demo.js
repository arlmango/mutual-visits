// ДЕМО-провайдер подписи. НЕ является ЭЦП и не имеет юридической силы:
// сервер моделирует сертификат по выбранному «демо-ключу», чтобы показать все
// проверки (совпадение ИИН, OCSP, срок действия) без NCALayer и НУЦ РК.
// Контейнер — JSON с HMAC для контроля целостности внутри приложения.
import crypto from 'node:crypto';
import { config } from '../../config.js';
import { DEV_SECRETS } from '../../devSecrets.js';

export const DEMO_KEYS = ['own', 'other_iin', 'revoked', 'expired'];
const WARNING = 'DEMO SIGNATURE CONTAINER — не CMS/CAdES, без юридической силы / no legal force';

function mac(parts, key = config.sessionSecret) {
  return crypto.createHmac('sha256', key).update(parts.join('|')).digest('hex');
}

export const demoProvider = {
  mode: 'demo',
  legal: false,
  fileExt: 'demo.json',

  /**
   * @param input.demoKey один из DEMO_KEYS
   * @param input.user    подписант (из БД)
   * @param input.iinHashOf функция HMAC для ИИН
   */
  async verify({ role, docSha256, demoKey, user, iinHashOf }) {
    if (!DEMO_KEYS.includes(demoKey)) return { ok: false, error: 'invalid' };
    const now = new Date();
    const serial = `DEMO-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const expired = demoKey === 'expired';
    const cert = {
      serial,
      subject: `CN=${user.fullName}, SERIALNUMBER=IIN${user.iinMasked ?? ''}, O=DEMO`,
      commonName: user.fullName,
      iinHash: demoKey === 'other_iin' ? iinHashOf('900101300015') : user.iinHash,
      iinMasked: demoKey === 'other_iin' ? '9001******15' : user.iinMasked,
      notBefore: new Date(now.getTime() - 365 * 864e5),
      notAfter: expired ? new Date(now.getTime() - 864e5) : new Date(now.getTime() + 365 * 864e5),
    };
    const ocsp = demoKey === 'revoked' ? 'revoked' : 'good';
    if (expired) return { ok: false, error: 'expired', cert, ocsp };
    if (ocsp === 'revoked') return { ok: false, error: 'revoked', cert, ocsp };
    const signer = {
      role, name: user.fullName, iinMasked: cert.iinMasked, certSerial: serial, signedAt: now.toISOString(),
    };
    signer.mac = mac([docSha256, role, serial, signer.signedAt]);
    return { ok: true, cert, ocsp, chain: 'demo', tspTime: now, signer };
  },

  /** Контейнер со всеми подписями листа (наблюдатель, затем посещённый). */
  buildContainer(docSha256, signers) {
    return Buffer.from(JSON.stringify({ format: 'DEMO-SIGNATURE-CONTAINER', legal: false, warning: WARNING, documentSha256: docSha256, signers }, null, 2));
  },

  /** Проверка контейнера (для страницы проверки по QR). */
  checkContainer(buffer, docSha256) {
    try {
      const c = JSON.parse(buffer.toString('utf8'));
      if (c.documentSha256 !== docSha256) return false;
      // листы, подписанные до появления своего секрета (npm run secrets), проверяются прежним:
      // демо-контейнер всё равно без юридической силы и лишь показывает контроль целостности
      return c.signers.every((s) => [config.sessionSecret, DEV_SECRETS.SESSION_SECRET]
        .some((key) => s.mac === mac([docSha256, s.role, s.certSerial, s.signedAt], key)));
    } catch {
      return false;
    }
  },
};
