// Вход: OpenID Connect (Authorization Code + PKCE) или демо-режим без IdP.
import crypto from 'node:crypto';
import { Router } from 'express';
import * as oidc from 'openid-client';
import { config } from '../config.js';
import { getDb } from '../db/client.js';
import { loginWithClaims, loginWithIinHash } from '../auth/login.js';
import { ncanodeProvider } from '../services/signature/ncanode.js';
import { iinCrypto } from '../services/iinCrypto.js';
import { audit } from '../services/audit.js';
import { LANGS } from '../domain/formTemplate.js';
import { AppError } from '../errors.js';
import { toId } from '../services/sheets.js';

const r = Router();
let oidcConfig;
/** Только путь внутри сайта: «//host», «/\host» и управляющие символы браузер трактует как чужой адрес. */
export function safeBack(v) {
  const s = String(v ?? '');
  return /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(s) ? s : '/';
}

/** Страница, с которой отправили на вход, иначе главная. */
function landing(req) {
  const { returnTo } = req.session;
  delete req.session.returnTo;
  return safeBack(returnTo);
}

function getOidcConfig() {
  const o = config.oidc;
  if (!o.issuer || !o.clientId || !o.redirectUri) throw new Error('OIDC не настроен (OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_REDIRECT_URI)');
  // неудачное обнаружение не кэшируется — иначе вход не заработает до перезапуска
  oidcConfig ??= oidc.discovery(new URL(o.issuer), o.clientId, o.clientSecret).catch((e) => { oidcConfig = undefined; throw e; });
  return oidcConfig;
}

r.get('/login', async (req, res) => {
  if (req.user) return res.redirect('/');
  const demoUsers = config.authMode === 'demo'
    ? await getDb().collection('users').find({ active: true }, { projection: { fullName: 1, email: 1, roles: 1, position: 1 } }).sort({ fullName: 1 }).toArray()
    : [];
  res.render('login', { demoUsers, ecpLogin: config.ecpLogin, error: /^(sig)?err_[a-z_]+$/.test(req.query.error) ? res.locals.t(String(req.query.error)) : null });
});

const ECP_TTL_MS = 5 * 60_000;

/** Одноразовая строка, которую пользователь подписывает своим ключом. */
r.get('/auth/ecp/challenge', (req, res) => {
  if (!config.ecpLogin) throw new AppError(404, 'err_not_found');
  const text = `Вход в систему взаимопосещений ${config.baseUrl}\n${crypto.randomBytes(32).toString('hex')}`;
  const data = Buffer.from(text).toString('base64');
  req.session.ecp = { data, expires: Date.now() + ECP_TTL_MS };
  res.json({ data, anyChain: config.ncalayerAnyChain });
});

r.post('/auth/ecp', async (req, res) => {
  if (!config.ecpLogin) throw new AppError(404, 'err_not_found');
  const challenge = req.session.ecp;
  delete req.session.ecp; // одна попытка на одну строку
  const fail = (code) => res.redirect(`/login?error=${code}`);
  if (!challenge || challenge.expires < Date.now()) return fail('err_ecp_expired');
  const v = await ncanodeProvider.verify({
    cmsBase64: req.body.cms, docBuffer: Buffer.from(challenge.data, 'base64'), iinHashOf: iinCrypto.hash, login: true,
  });
  if (!v.ok) {
    await audit(req, 'login_denied', { details: { reason: v.error, method: 'ecp' } });
    return fail(`sigerr_${v.error}`);
  }
  try {
    await loginWithIinHash(req, v.cert.iinHash);
  } catch (e) {
    if (e instanceof AppError) return fail(e.code);
    throw e;
  }
  return res.redirect(landing(req));
});

r.post('/auth/demo', async (req, res) => {
  if (config.authMode !== 'demo') throw new AppError(404, 'err_not_found');
  const users = getDb().collection('users');
  let claims;
  if (req.body.userId) {
    const u = await users.findOne({ _id: toId(String(req.body.userId)) });
    if (!u) throw new AppError(404, 'err_not_found');
    claims = { sub: u.oidcSub ?? `demo|${u.email}`, email: u.email, name: u.fullName };
  } else {
    const email = String(req.body.email ?? '').trim().toLowerCase().slice(0, 254);
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new AppError(400, 'err_domain');
    claims = { sub: `demo|${email}`, email, name: String(req.body.fullName ?? '').trim().slice(0, 300) || email };
  }
  try {
    await loginWithClaims(req, claims);
  } catch (e) {
    if (e instanceof AppError) return res.redirect(`/login?error=${e.code}`);
    throw e;
  }
  res.redirect(landing(req));
});

r.get('/auth/oidc/login', async (req, res) => {
  if (config.authMode !== 'oidc') throw new AppError(404, 'err_not_found');
  const cfg = await getOidcConfig();
  const codeVerifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  req.session.oidc = { codeVerifier, state, nonce };
  const url = oidc.buildAuthorizationUrl(cfg, {
    redirect_uri: config.oidc.redirectUri,
    scope: 'openid profile email',
    code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
    state,
    nonce,
  });
  res.redirect(url.href);
});

r.get('/auth/oidc/callback', async (req, res) => {
  if (config.authMode !== 'oidc') throw new AppError(404, 'err_not_found');
  const cfg = await getOidcConfig();
  const saved = req.session.oidc ?? {};
  delete req.session.oidc;
  const current = new URL(req.originalUrl, config.oidc.redirectUri);
  let tokens;
  try {
    tokens = await oidc.authorizationCodeGrant(cfg, current, {
      pkceCodeVerifier: saved.codeVerifier, expectedState: saved.state, expectedNonce: saved.nonce, idTokenExpected: true,
    });
  } catch (e) {
    console.error('[oidc]', e.message); // устаревшая или повторно открытая ссылка возврата
    return res.redirect('/login?error=err_login_failed');
  }
  const c = tokens.claims();
  if (c.email_verified === false) return res.redirect('/login?error=err_domain');
  const name = c.name ?? [c.family_name, c.given_name].filter(Boolean).join(' ');
  try {
    await loginWithClaims(req, { sub: c.sub, email: c.email, name });
  } catch (e) {
    if (e instanceof AppError) return res.redirect(`/login?error=${e.code}`);
    throw e;
  }
  req.session.idToken = tokens.id_token;
  res.redirect(landing(req));
});

r.post('/logout', async (req, res) => {
  const idToken = req.session.idToken;
  if (req.user) await audit(req, 'logout', { objectType: 'user', objectId: req.user._id });
  await new Promise((resolve) => req.session.destroy(resolve));
  res.clearCookie('mv.sid');
  if (config.authMode === 'oidc') {
    // RP-initiated logout: завершаем сессию и в IdP.
    try {
      const cfg = await getOidcConfig();
      const url = oidc.buildEndSessionUrl(cfg, {
        id_token_hint: idToken, post_logout_redirect_uri: config.oidc.postLogoutRedirectUri ?? `${config.baseUrl}/login`,
      });
      return res.redirect(url.href);
    } catch (e) {
      console.error('[oidc]', e.message); // IdP недоступен: своя сессия уже завершена
    }
  }
  res.redirect('/login');
});

r.post('/lang', async (req, res) => {
  const lang = LANGS.includes(req.body.lang) ? req.body.lang : 'ru';
  req.session.lang = lang;
  if (req.user) await getDb().collection('users').updateOne({ _id: req.user._id }, { $set: { uiLang: lang } });
  res.redirect(safeBack(req.body.back));
});

export default r;
