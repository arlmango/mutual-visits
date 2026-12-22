import { Router } from 'express';
import { getDb } from '../db/client.js';
import { requireAuth } from '../auth/middleware.js';
import { isValidIin, maskIin } from '../domain/iin.js';
import { LANGS } from '../domain/formTemplate.js';
import { iinCrypto } from '../services/iinCrypto.js';
import { audit } from '../services/audit.js';
import { toId } from '../services/sheets.js';

const r = Router();
r.use('/profile', requireAuth);

r.get('/profile', async (req, res) => {
  const departments = await getDb().collection('departments').find().sort({ type: -1, code: 1 }).toArray();
  res.render('profile', { departments, errors: [], saved: req.query.saved === '1' });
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
    if (!isValidIin(iin)) errors.push('iin');
    // чужой ИИН в профиле позволил бы выдать одного человека за другого
    else if (await db.collection('users').findOne({ iinHash: iinCrypto.hash(iin), _id: { $ne: req.user._id } })) errors.push('iin');
    else Object.assign(set, { iinEnc: iinCrypto.encrypt(iin), iinHash: iinCrypto.hash(iin), iinMasked: maskIin(iin) });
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
    return res.status(400).render('profile', { departments, errors, saved: false });
  }
  res.redirect('/profile?saved=1');
});

export default r;
