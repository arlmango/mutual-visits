import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { getDb } from '../db/client.js';
import { t } from '../domain/i18n.js';
import { LANGS } from '../domain/formTemplate.js';
import { AppError } from '../errors.js';
import { unreadCount } from '../services/notifications.js';
import { config } from '../config.js';

export async function loadUser(req, res, next) {
  const uid = req.session?.userId;
  if (uid && ObjectId.isValid(uid)) {
    const user = await getDb().collection('users').findOne({ _id: new ObjectId(String(uid)) });
    if (user?.active) req.user = user;
    else await new Promise((r) => req.session.destroy(r));
  }
  const lang = req.user?.uiLang ?? req.session?.lang ?? 'ru';
  res.locals.lang = LANGS.includes(lang) ? lang : 'ru';
  res.locals.t = (k, p) => t(res.locals.lang, k, p);
  res.locals.user = req.user ?? null;
  res.locals.authMode = config.authMode;
  res.locals.signatureMode = config.signatureMode;
  res.locals.path = req.path;
  res.locals.hasRole = (r) => !!req.user?.roles?.includes(r);
  res.locals.unread = req.user ? await unreadCount(req.user._id) : 0;
  next();
}

/** Синхронизирующий CSRF-токен в сессии: поле _csrf формы или заголовок X-CSRF-Token. */
export function csrf(req, res, next) {
  if (req.session && !req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('base64url');
  res.locals.csrf = req.session?.csrf ?? '';
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const sent = String(req.body?._csrf ?? req.get('x-csrf-token') ?? '');
  const expected = String(req.session?.csrf ?? '');
  const ok = sent.length === expected.length && expected.length > 0
    && crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
  if (!ok) return next(new AppError(403, 'err_forbidden', 'csrf'));
  next();
}

export function requireAuth(req, res, next) {
  if (req.user) return next();
  if (req.path.startsWith('/api/')) return next(new AppError(401, 'err_forbidden'));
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
