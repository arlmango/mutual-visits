// Общая логика входа по claims IdP (sub, email, name) — для OIDC и демо-режима.
import { getDb } from '../db/client.js';
import { AppError } from '../errors.js';
import { audit } from '../services/audit.js';
import { getSettings, emailDomainAllowed } from '../services/settings.js';

export async function loginWithClaims(req, { sub, email, name }) {
  const normEmail = String(email ?? '').trim().toLowerCase();
  const settings = await getSettings();
  if (!sub || !normEmail || !emailDomainAllowed(normEmail, settings)) {
    await audit(req, 'login_denied', { details: { email: normEmail, reason: 'domain' } });
    throw new AppError(403, 'err_domain');
  }
  const users = getDb().collection('users');
  // Сначала по sub. По email привязывается только ещё не связанный (или демо) профиль:
  // иначе другая учётная запись IdP с тем же адресом получила бы чужие листы и роли.
  let user = await users.findOne({ oidcSub: sub });
  if (!user) {
    user = await users.findOne({ email: normEmail });
    if (user?.oidcSub && !user.oidcSub.startsWith('demo|')) {
      await audit(req, 'login_denied', { objectType: 'user', objectId: user._id, details: { reason: 'sub_mismatch' } });
      throw new AppError(403, 'err_account_link');
    }
  }
  if (user && !user.active) {
    await audit(req, 'login_denied', { objectType: 'user', objectId: user._id, details: { reason: 'inactive' } });
    throw new AppError(403, 'err_inactive');
  }
  const now = new Date();
  if (!user) {
    // Первый вход: профиль из claims IdP, роль по умолчанию — «Преподаватель».
    // Роль администратора самостоятельно получить нельзя.
    user = {
      oidcSub: sub, email: normEmail, fullName: String(name || normEmail).slice(0, 300),
      iinEnc: null, iinHash: null, iinMasked: null, departmentId: null, headOfDepartmentId: null, position: null,
      roles: ['teacher'], active: true, profileComplete: false, uiLang: null, lastLoginAt: now, createdAt: now,
    };
    const { insertedId } = await users.insertOne(user);
    user._id = insertedId;
  } else {
    await users.updateOne({ _id: user._id }, { $set: { oidcSub: sub, lastLoginAt: now, ...(name ? { fullName: String(name).slice(0, 300) } : {}) } });
  }
  await startSession(req, user);
  return user;
}

async function startSession(req, user, details) {
  const { returnTo } = req.session;
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  req.session.userId = String(user._id); // сессия хранится как JSON
  req.session.loginAt = Date.now();
  if (returnTo) req.session.returnTo = returnTo;
  req.user = user;
  await audit(req, 'login', { objectType: 'user', objectId: user._id, details });
}

/** Вход по ЭЦП: только в уже существующий профиль с тем же ИИН, новые профили не создаются. */
export async function loginWithIinHash(req, iinHash) {
  const users = getDb().collection('users');
  const found = iinHash ? await users.find({ iinHash }).limit(2).toArray() : [];
  const user = found.length === 1 ? found[0] : null;
  const settings = await getSettings();
  const reason = !user ? 'ecp_unknown' : !user.active ? 'inactive' : !emailDomainAllowed(user.email, settings) ? 'domain' : null;
  if (reason) {
    await audit(req, 'login_denied', { objectType: 'user', objectId: user?._id ?? null, details: { reason, method: 'ecp' } });
    throw new AppError(403, `err_${reason}`);
  }
  await users.updateOne({ _id: user._id }, { $set: { lastLoginAt: new Date(), iinVerified: true } });
  await startSession(req, user, { method: 'ecp' });
  return user;
}
