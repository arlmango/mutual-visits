import { Router } from 'express';
import { getDb } from '../db/client.js';
import { requireAuth } from '../auth/middleware.js';
import { isValidIin, maskIin } from '../domain/iin.js';
import { LANGS } from '../domain/formTemplate.js';
import { iinCrypto } from '../services/iinCrypto.js';
import { audit } from '../services/audit.js';
import { toId } from '../services/sheets.js';
import { issueChallenge, verifyChallenge } from '../services/ecpChallenge.js';
import { config } from '../config.js';
import { AppError } from '../errors.js';

const r = Router();
export const NO_IIN = { iinEnc: null, iinHash: null, iinMasked: null, iinVerified: false, profileComplete: false };
r.use('/profile', requireAuth);

const iinFields = (iin) => ({ iinEnc: iinCrypto.encrypt(iin), iinHash: iinCrypto.hash(iin), iinMasked: maskIin(iin) });
/** Чужой ИИН в профиле позволил бы выдать одного человека за другого. */
const iinTaken = (iin, userId) => getDb().collection('users').findOne({ iinHash: iinCrypto.hash(iin), _id: { $ne: userId } }, { projection: { iinVerified: 1 } });
/** Подтверждённый ключом ИИН сам пользователь не меняет: захваченная сессия не должна привязать чужой ключ. */
const iinLocked = (user, iin) => !!user.iinVerified && !!user.iinHash && iinCrypto.hash(iin) !== user.iinHash;

r.get('/profile', async (req, res) => {
  const departments = await getDb().collection('departments').find().sort({ type: -1, code: 1 }).toArray();
  res.render('profile', {
    departments, errors: [], saved: req.query.saved === '1', linked: req.query.linked === '1',
    ecpError: /^(sig)?err_[a-z_]+$/.test(req.query.error) ? res.locals.t(String(req.query.error)) : null,
  });
});

r.post('/profile', async (req, res) => {
  const db = getDb();
  const errors = [];
  const set = {};
  const position = String(req.body.position ?? '').trim().slice(0, 200);
  set.position = position || null;
  let deptId = null;
  try {
    deptId = req.body.departmentId ? toId(String(req.body.departmentId)) : null;
  } catch { /* неверный id — ниже ошибка */ }
  if (deptId && !(await db.collection('departments').findOne({ _id: deptId }))) deptId = null;
  set.departmentId = deptId;
  if (!deptId) errors.push('department');
  if (!position) errors.push('position');
  const iin = String(req.body.iin ?? '').replace(/\s/g, '');
  if (iin) {
    if (iinLocked(req.user, iin)) errors.push('iin_locked');
    else if (!isValidIin(iin)) errors.push('iin');
    else if (await iinTaken(iin, req.user._id)) errors.push('iin');
    else Object.assign(set, iinFields(iin));
  } else if (!req.user.iinHash) errors.push('iin');
  if (LANGS.includes(req.body.uiLang)) set.uiLang = req.body.uiLang;
  const hasIin = !!(set.iinHash ?? req.user.iinHash);
  set.profileComplete = !!(set.departmentId && set.position && hasIin);
  await db.collection('users').updateOne({ _id: req.user._id }, { $set: set });
  await audit(req, 'profile_update', {
    objectType: 'user', objectId: req.user._id, details: { fields: Object.keys(set).filter((k) => !k.startsWith('iin')), iinChanged: !!set.iinHash },
  });
  if (errors.length) {
    Object.assign(req.user, set);
    const departments = await db.collection('departments').find().sort({ type: -1, code: 1 }).toArray();
    return res.status(400).render('profile', { departments, errors, saved: false, linked: false, ecpError: null });
  }
  res.redirect('/profile?saved=1');
});

// Привязка ключа: ИИН берётся из проверенного сертификата, вводить его не нужно.
r.use('/profile/ecp', (req, res, next) => next(config.signatureMode === 'ncanode' ? undefined : new AppError(404, 'err_not_found')));

r.get('/profile/ecp/challenge', (req, res) => res.json(issueChallenge(req, 'link')));

r.post('/profile/ecp', async (req, res) => {
  const v = await verifyChallenge(req, 'link');
  let { error } = v;
  if (v.ok && !v.iin) error = 'err_ecp_no_iin';
  else if (v.ok && iinLocked(req.user, v.iin)) error = 'err_iin_locked';
  else if (v.ok) {
    const other = await iinTaken(v.iin, req.user._id);
    if (other?.iinVerified) error = 'err_ecp_linked';
    else if (other) {
      // ИИН там был введён вручную, а здесь доказан ключом: у чужого профиля он снимается
      await getDb().collection('users').updateOne({ _id: other._id, iinVerified: { $ne: true } }, { $set: NO_IIN });
      await audit(req, 'user_update', { objectType: 'user', objectId: other._id, details: { iinReset: true, reason: 'proved_by_key' } });
    }
  }
  if (error) return res.redirect(`/profile?error=${error}`);
  await getDb().collection('users').updateOne({ _id: req.user._id }, {
    $set: { ...iinFields(v.iin), iinVerified: true, profileComplete: !!(req.user.departmentId && req.user.position) },
  });
  await audit(req, 'profile_update', { objectType: 'user', objectId: req.user._id, details: { fields: [], iinChanged: v.iinHash !== req.user.iinHash, method: 'ecp' } });
  res.redirect('/profile?linked=1');
});

export default r;
