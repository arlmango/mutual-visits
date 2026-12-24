// Фоновая задача: отметка «Просрочен» и напоминание за N дней до срока ответа.
import { getDb } from '../db/client.js';
import { STATUS } from '../domain/workflow.js';
import { notify } from './notifications.js';
import { getSettings } from './settings.js';
import { localDay } from '../localTime.js';

export async function runDeadlineSweep(now = new Date()) {
  const db = getDb();
  const settings = await getSettings();
  const sheets = db.collection('sheets');
  const marked = await sheets.updateMany(
    { status: STATUS.PENDING, dueAt: { $lt: now }, overdue: { $ne: true } },
    { $set: { overdue: true } },
  );
  const soon = new Date(now.getTime() + settings.reminderDaysBefore * 864e5);
  const toRemind = await sheets.find({
    status: STATUS.PENDING, dueAt: { $gte: now, $lte: soon }, reminderSentAt: null, deletedAt: { $exists: false },
  }).toArray();
  for (const s of toRemind) {
    const r = await sheets.updateOne({ _id: s._id, reminderSentAt: null }, { $set: { reminderSentAt: now } });
    if (r.modifiedCount) {
      await notify(s.observedId, 'reminder', {
        sheetId: s._id, params: { number: s.number, due: localDay(s.dueAt) }, link: `/sheets/${s._id}`,
      });
    }
  }
  return { overdueMarked: marked.modifiedCount, reminded: toRemind.length };
}

export function startScheduler(intervalMs = 10 * 60 * 1000) {
  const tick = () => runDeadlineSweep().catch((e) => console.error('[scheduler]', e.message));
  tick();
  const h = setInterval(tick, intervalMs);
  h.unref();
  return h;
}
