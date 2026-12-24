import { getDb } from '../db/client.js';
import { DEFAULT_SETTINGS } from '../db/schema.js';
import { today } from '../localTime.js';

export async function getSettings() {
  const s = await getDb().collection('settings').findOne({ _id: 'global' });
  return { ...DEFAULT_SETTINGS, ...(s ?? {}) };
}

export async function updateSettings(patch) {
  await getDb().collection('settings').updateOne({ _id: 'global' }, { $set: patch }, { upsert: true });
}

export function emailDomainAllowed(email, settings) {
  const domain = String(email).toLowerCase().split('@')[1];
  return !!domain && settings.allowedDomains.map((d) => d.toLowerCase()).includes(domain);
}

/** Учебный период, в который попадает дата. */
export async function periodForDate(d = today()) {
  return getDb().collection('periods').findOne({ startDate: { $lte: d }, endDate: { $gte: d } });
}

/** Начало текущего учебного года. В каникулы между семестрами текущим остаётся последний начавшийся. */
export async function academicYearStart(d = today()) {
  const p = await getDb().collection('periods').find({ startDate: { $lte: d } }).sort({ startDate: -1 }).limit(1).next();
  if (!p) return null;
  const first = await getDb().collection('periods').find({ academicYear: p.academicYear }).sort({ startDate: 1 }).limit(1).next();
  return first?.startDate ?? null;
}

/** Подразделение и все его потомки (школа → кафедры). */
export async function departmentSubtree(deptId) {
  if (!deptId) return [];
  const [res] = await getDb().collection('departments').aggregate([
    { $match: { _id: deptId } },
    { $graphLookup: { from: 'departments', startWith: '$_id', connectFromField: '_id', connectToField: 'parentId', as: 'desc' } },
    { $project: { ids: { $concatArrays: [['$_id'], '$desc._id'] } } },
  ]).toArray();
  return res?.ids ?? [];
}
