// Уведомления в приложении (всегда) и по email (только если задан SMTP_HOST).
import nodemailer from 'nodemailer';
import { getDb } from '../db/client.js';
import { config } from '../config.js';
import { t } from '../domain/i18n.js';

let transport;
function mailer() {
  if (!config.smtp.host) return null;
  transport ??= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  return transport;
}

export function notificationText(n, lang) {
  return t(lang, `notif_${n.type}`, n.params ?? {});
}

/**
 * @param type submitted | returned | confirmed | withdrawn | reminder | report_ready
 * @param params параметры текста (number, reason, due)
 */
export async function notify(userId, type, { sheetId = null, params = {}, link = null } = {}) {
  const db = getDb();
  const now = new Date();
  await db.collection('notifications').insertOne({
    userId, type, sheetId, channel: 'app', params, link, sentAt: now, readAt: null, createdAt: now,
  });
  const m = mailer();
  if (!m) return;
  const user = await db.collection('users').findOne({ _id: userId });
  if (!user?.email) return;
  const lang = user.uiLang ?? 'ru';
  const text = t(lang, `notif_${type}`, params);
  const doc = { userId, type, sheetId, channel: 'email', params, link, sentAt: null, readAt: null, createdAt: now };
  try {
    await m.sendMail({
      from: config.smtp.from,
      to: user.email,
      subject: `[${t(lang, 'app_name')}] ${text}`,
      text: `${text}\n\n${link ? config.baseUrl + link : config.baseUrl}\n\n${t(lang, 'email_footer')}`,
    });
    doc.sentAt = new Date();
  } catch (err) {
    doc.error = String(err.message).slice(0, 500);
  }
  await db.collection('notifications').insertOne(doc);
}

export async function unreadCount(userId) {
  return getDb().collection('notifications').countDocuments({ userId, channel: 'app', readAt: null });
}
