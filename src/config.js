// Конфигурация из переменных окружения (см. .env.example).
import 'dotenv/config';
import { DEV_SECRETS } from './devSecrets.js';

const env = process.env;
const isProd = env.NODE_ENV === 'production';

// С настоящими людьми (вход через IdP или ЭЦП) нужны свои секреты, даже если NODE_ENV не production.
const realPeople = isProd || env.AUTH_MODE === 'oidc' || env.SIGNATURE_MODE === 'ncanode';

function secret(name) {
  const v = env[name];
  if (v && (v !== DEV_SECRETS[name] || !realPeople)) return v;
  if (realPeople && env.NODE_ENV !== 'test') throw new Error(`Не задан свой секрет ${name}. Создайте секреты: npm run secrets`);
  return DEV_SECRETS[name];
}

export const config = {
  isProd,
  isTest: env.NODE_ENV === 'test',
  port: Number(env.PORT ?? 3000),
  host: env.HOST || undefined,
  baseUrl: (env.BASE_URL ?? `http://localhost:${env.PORT ?? 3000}`).replace(/\/$/, ''),
  mongoUri: env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017',
  mongoDb: env.MONGODB_DB ?? 'mutual_visits',
  sessionSecret: secret('SESSION_SECRET'),
  iinEncKey: secret('IIN_ENC_KEY'),
  iinHmacKey: secret('IIN_HMAC_KEY'),
  sessionIdleHours: 8,
  sessionMaxHours: 24, // даже активная сессия требует нового входа раз в сутки
  // cookie только по HTTPS: в production и везде, где внешний адрес — https
  secureCookies: isProd || /^https:/i.test(env.BASE_URL ?? ''),
  timeZone: env.TIME_ZONE || 'Asia/Almaty', // «сегодня», рабочие дни и показ времени
  trustProxy: env.TRUST_PROXY === '1',

  // demo — локальный вход выбором демо-пользователя; oidc — корпоративный IdP.
  authMode: env.AUTH_MODE ?? 'demo',
  oidc: {
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    redirectUri: env.OIDC_REDIRECT_URI,
    postLogoutRedirectUri: env.OIDC_POST_LOGOUT_REDIRECT_URI,
  },

  // demo — подпись без юридической силы; ncanode — проверка через NCANode.
  signatureMode: env.SIGNATURE_MODE ?? 'demo',
  ncanodeUrl: env.NCANODE_URL,
  ncanodeTimeoutMs: Number(env.NCANODE_TIMEOUT_MS ?? 20000),
  // 1 — NCALayer показывает ключи без проверки цепочки (тестовые ключи НУЦ РК);
  // по умолчанию доступны только действующие сертификаты НУЦ РК.
  ncalayerAnyChain: env.NCALAYER_ANY_CHAIN === '1',

  // 1 — дополнительно вход по ключу ЭЦП (только с настоящей проверкой подписи).
  ecpLogin: env.ECP_LOGIN === '1',

  smtp: {
    host: env.SMTP_HOST,
    port: Number(env.SMTP_PORT ?? 587),
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM ?? 'no-reply@example.edu.kz',
  },
};

// Опечатка в режиме не должна молча включать демо.
for (const [name, value, allowed] of [['AUTH_MODE', config.authMode, ['demo', 'oidc']], ['SIGNATURE_MODE', config.signatureMode, ['demo', 'ncanode']]]) {
  if (!allowed.includes(value)) throw new Error(`${name}: допустимо ${allowed.join(' или ')}, получено «${value}»`);
}
// Демо-подпись пустила бы под любым ИИН, поэтому вход по ЭЦП — только с проверкой в NCANode.
if (config.ecpLogin && config.signatureMode !== 'ncanode') throw new Error('ECP_LOGIN=1 требует SIGNATURE_MODE=ncanode');
if (config.isProd && config.sessionSecret.length < 32) throw new Error('SESSION_SECRET должен быть не короче 32 символов');
// Демо-вход пускает под любым пользователем без пароля — по умолчанию только с этого компьютера.
if (config.authMode === 'demo') config.host ??= '127.0.0.1';

if (config.isProd && config.authMode === 'demo' && env.ALLOW_DEMO_IN_PRODUCTION !== '1') {
  throw new Error('AUTH_MODE=demo запрещён при NODE_ENV=production');
}
if (config.secureCookies && !config.trustProxy && !config.isTest) console.warn('Адрес https, но TRUST_PROXY не равен 1: за обратным прокси вход работать не будет');
