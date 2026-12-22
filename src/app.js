import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { config } from './config.js';
import { getClient } from './db/client.js';
import { loadUser, csrf } from './auth/middleware.js';
import { AppError } from './errors.js';
import { t } from './domain/i18n.js';
import { viewHelpers } from './viewHelpers.js';
import authRoutes from './routes/auth.js';
import profileRoutes from './routes/profile.js';
import sheetRoutes from './routes/sheets.js';
import adminDataRoutes from './routes/adminData.js';
import adminManageRoutes from './routes/adminManage.js';
import miscRoutes, { healthRoutes } from './routes/misc.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
// chart.js закрывает подпути через "exports", поэтому берём каталог dist от основного входа
const fontDir = (name) => path.dirname(require.resolve(`@fontsource-variable/${name}/index.css`));
const chartJsPath = path.join(path.dirname(require.resolve('chart.js')), 'chart.umd.min.js');

export function createApp({ sessionStore } = {}) {
  const app = express();
  app.set('views', path.join(dir, 'views'));
  app.set('view engine', 'ejs');
  app.set('trust proxy', config.trustProxy ? 1 : false);
  app.disable('x-powered-by');
  Object.assign(app.locals, viewHelpers, { assetVersion: Date.now().toString(36) }); // сброс кэша стилей при перезапуске

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        // NCALayer слушает локальный WebSocket
        connectSrc: ["'self'", 'wss://127.0.0.1:13579'],
        formAction: ["'self'", ...(config.oidc.issuer ? [new URL(config.oidc.issuer).origin] : [])],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
    hsts: config.isProd,
  }));

  if (!config.isTest) {
    app.use(rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false }));
    app.use(['/auth', '/login'], rateLimit({ windowMs: 60_000, limit: 30 }));
    app.use(['/verify'], rateLimit({ windowMs: 60_000, limit: 30 }));
  }

  app.use('/static', express.static(path.join(dir, 'public'), { maxAge: '1h' }));
  for (const f of ['geologica', 'golos-text']) app.use(`/vendor/fonts/${f}`, express.static(fontDir(f), { maxAge: '7d' }));
  app.get('/vendor/chart.umd.min.js', (req, res) => res.sendFile(chartJsPath, { maxAge: '1d' }));

  // до сессии: проверка живости не должна плодить записи сессий
  app.use('/healthz', healthRoutes);

  app.use(express.urlencoded({ extended: true, limit: '300kb', parameterLimit: 5000 }));
  app.use(express.json({ limit: '1mb' }));

  app.use(session({
    name: 'mv.sid',
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true, // сессия истекает после 8 часов неактивности
    store: sessionStore ?? MongoStore.create({ client: getClient(), dbName: config.mongoDb, collectionName: 'sessions', ttl: config.sessionIdleHours * 3600 }),
    cookie: { httpOnly: true, sameSite: 'lax', secure: config.isProd, maxAge: config.sessionIdleHours * 3600 * 1000 },
  }));

  app.use(loadUser);
  app.use(csrf);

  app.use(authRoutes);
  app.use(profileRoutes);
  app.use(sheetRoutes);
  app.use(adminDataRoutes);
  app.use(adminManageRoutes);
  app.use(miscRoutes);

  app.use((req, res, next) => next(new AppError(404, 'err_not_found')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err); // например, обрыв во время потоковой выдачи ZIP
    // ошибки MongoDB: дубликат уникального ключа и нарушение схемы — это ошибки ввода, а не сервера
    if (err.code === 11000) err = new AppError(409, 'err_duplicate');
    else if (err.code === 121) err = new AppError(400, 'err_invalid_input');
    const status = err instanceof AppError ? err.status : err.status ?? 500;
    if (status >= 500) console.error(err);
    const lang = res.locals.lang ?? 'ru';
    const code = err instanceof AppError ? err.code : 'internal_error';
    const message = err instanceof AppError ? t(lang, code) : (status === 500 ? 'Internal error' : String(err.message));
    if (req.path.startsWith('/api/') || req.get('accept')?.includes('application/json')) {
      const details = Array.isArray(err.details) ? err.details.map((e) => ({ ...e, message: t(lang, `ve_${e.code}`) })) : undefined;
      return res.status(status).json({ error: code, message, details });
    }
    res.status(status);
    if (!res.locals.t) res.locals.t = (k, p) => t(lang, k, p);
    res.render('error', { status, message, details: Array.isArray(err.details) ? err.details : null }, (renderErr, html) => {
      if (renderErr) {
        // ошибка случилась до загрузки контекста страницы (например, на статике) — отвечаем простым текстом
        return res.type('text/plain').send(`${status} ${message}`);
      }
      res.send(html);
    });
  });

  return app;
}
