// Жизненный цикл листа наблюдения (раздел 2 ТЗ) — чистые функции без БД,
// чтобы правила переходов и прав можно было протестировать отдельно.

export const STATUS = Object.freeze({
  DRAFT: 'draft',
  PENDING: 'pending', // «На согласовании»
  RETURNED: 'returned',
  WITHDRAWN: 'withdrawn',
  CONFIRMED: 'confirmed',
});

export const ALL_STATUSES = Object.values(STATUS);

/** Статусы, в которых наблюдатель может менять содержимое (лист — «черновик»). */
export const EDITABLE_STATUSES = [STATUS.DRAFT, STATUS.RETURNED, STATUS.WITHDRAWN];

/**
 * Действие → { from: допустимые статусы, to: новый статус, actor: 'observer' | 'observed' }.
 * Ни одно действие не позволяет менять содержимое после подписи: правка возможна
 * только в EDITABLE_STATUSES, а выход из «На согласовании» — только через
 * возврат/отзыв (с аннулированием подписи наблюдателя) или подтверждение.
 */
export const ACTIONS = Object.freeze({
  edit: { from: EDITABLE_STATUSES, to: null, actor: 'observer' },
  sign: { from: EDITABLE_STATUSES, to: STATUS.PENDING, actor: 'observer' },
  withdraw: { from: [STATUS.PENDING], to: STATUS.WITHDRAWN, actor: 'observer' },
  return: { from: [STATUS.PENDING], to: STATUS.RETURNED, actor: 'observed' },
  confirm: { from: [STATUS.PENDING], to: STATUS.CONFIRMED, actor: 'observed' },
  delete: { from: [STATUS.DRAFT, STATUS.WITHDRAWN], to: null, actor: 'observer' },
});

const sameId = (a, b) => a != null && b != null && String(a) === String(b);

/**
 * Проверяет, может ли пользователь выполнить действие над листом.
 * @returns {{ ok: true, to: string|null } | { ok: false, reason: string }}
 */
export function checkAction(action, sheet, userId, extra = {}) {
  const rule = ACTIONS[action];
  if (!rule) return { ok: false, reason: 'unknown_action' };
  if (sheet.deletedAt) return { ok: false, reason: 'deleted' };
  const actorId = rule.actor === 'observer' ? sheet.observerId : sheet.observedId;
  if (!sameId(actorId, userId)) return { ok: false, reason: 'forbidden' };
  if (!rule.from.includes(sheet.status)) return { ok: false, reason: 'invalid_status' };
  if (action === 'return' && !String(extra.reason ?? '').trim()) {
    return { ok: false, reason: 'reason_required' };
  }
  return { ok: true, to: rule.to };
}

/** Аннулируется ли подпись наблюдателя при переходе. */
export function annulsObserverSignature(action) {
  return action === 'return' || action === 'withdraw';
}

/** Отметка «Просрочен»: лист на согласовании и срок ответа истёк. */
export function isOverdue(sheet, now = new Date()) {
  return sheet.status === STATUS.PENDING && sheet.dueAt != null && new Date(sheet.dueAt) < now;
}

/** Роль пользователя относительно листа. */
export function participation(sheet, userId) {
  if (sameId(sheet.observerId, userId)) return 'observer';
  if (sameId(sheet.observedId, userId)) return 'observed';
  return null;
}
