import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getDb } from '../db/client.js';
import { t } from '../domain/i18n.js';
import { LANGS } from '../domain/formTemplate.js';
import { AppError } from '../errors.js';
import { unreadCount } from '../services/notifications.js';
import { config } from '../config.js';

const ANON_SESSION_MS = 30 * 60_000; // гостевые сессии нужны только для CSRF-токена страницы входа

export async function loadUser(req, res, next) {
  let uid = req.session?.userId;
  if (uid) {
    req.session.loginAt ??= Date.now(); // сессии, начатые до появления этого поля
    if (Date.now() - req.session.loginAt > config.sessionMaxHours * 3600_000) {
      uid = null;
      await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
    }
  }
  if (uid && ObjectId.isValid(uid)) {
    const user = await getDb().collection('users').findOne({ _id: new ObjectId(String(uid)) });
    if (user?.active) req.user = user;
    // regenerate, а не destroy: следующим обработчикам нужна живая (пустая) сессия
    else await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  }
  if (!req.user && req.session) req.session.cookie.maxAge = ANON_SESSION_MS;
  const lang = req.user?.uiLang ?? req.session?.lang ?? 'ru';
  res.locals.lang = LANGS.includes(lang) ? lang : 'ru';
  res.locals.t = (k, p) => t(res.locals.lang, k, p);
  res.locals.user = req.user ?? null;
  res.locals.authMode = config.authMode;
  res.locals.signatureMode = config.signatureMode;
  res.locals.path = req.path;
  res.locals.hasRole = (r) => !!req.user?.roles?.includes(r);
  // личные страницы не должны оставаться в кэше общего компьютера после выхода
  if (req.user) res.set('Cache-Control', 'no-store');
  res.locals.unread = req.user ? await unreadCount(req.user._id) : 0;
  next();
}

/** Синхронизирующий CSRF-токен в сессии: поле _csrf формы или заголовок X-CSRF-Token. */
export function csrf(req, res, next) {
  req.body ??= {};
  if (req.session && !req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  res.locals.csrf = req.session?.csrf ?? '';
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = Buffer.from(String(req.body._csrf ?? req.get('x-csrf-token') ?? ''));
  const expected = Buffer.from(String(req.session?.csrf ?? ''));
  // сравниваются длины в байтах: иначе не-ASCII токен роняет timingSafeEqual с 500
  const ok = expected.length > 0 && sent.length === expected.length && crypto.timingSafeEqual(sent, expected);
  if (!ok) {
    // вкладка входа, открытая до входа или выхода в другой вкладке: новая страница получит свежий токен
    if (req.path.startsWith('/auth/')) return res.redirect('/login?error=err_csrf');
    return next(new AppError(403, 'err_csrf'));
  }
  next();
}

export function requireAuth(req, res, next) {
  if (req.user) return next();
  // originalUrl: внутри r.use('/profile', …) req.path уже обрезан до «/»
  if (req.originalUrl.startsWith('/api/')) return next(new AppError(401, 'err_forbidden'));
  if (req.method === 'GET' && req.originalUrl !== '/') req.session.returnTo = req.originalUrl; // ссылка из письма откроется после входа
  res.redirect('/login');
}

export function requireProfile(req, res, next) {
  if (req.user?.profileComplete) return next();
  if (req.path.startsWith('/api/')) return next(new AppError(400, 'err_profile'));
  res.redirect('/profile');
}

export const requireRole = (...roles) => (req, res, next) => {
  if (req.user && roles.some((r) => req.user.roles.includes(r))) return next();
  next(new AppError(403, 'err_forbidden'));
};
