import { Router } from 'express';
import { getDb } from '../db/client.js';
import { requireAuth } from '../auth/middleware.js';
import { notificationText } from '../services/notifications.js';
import { publicVerification } from '../services/approval.js';

const r = Router();

export const healthRoutes = Router().get('/', async (req, res) => {
  await getDb().command({ ping: 1 });
  res.json({ ok: true });
});

r.get('/notifications', requireAuth, async (req, res) => {
  const items = await getDb().collection('notifications').find({ userId: req.user._id, channel: 'app' })
    .sort({ createdAt: -1 }).limit(200).toArray();
  res.render('notifications', { items: items.map((n) => ({ ...n, text: notificationText(n, res.locals.lang) })) });
});

r.post('/notifications/read', requireAuth, async (req, res) => {
  await getDb().collection('notifications').updateMany({ userId: req.user._id, readAt: null }, { $set: { readAt: new Date() } });
  res.redirect('/notifications');
});

/** Публичная страница проверки по QR-коду: без входа, без содержимого листа. */
r.get('/verify/:token', async (req, res) => {
  const result = await publicVerification(req.params.token);
  res.status(result ? 200 : 404).render('verify', { result });
});

export default r;
