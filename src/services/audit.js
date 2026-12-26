// Журнал действий (раздел 6.6): только insertOne, записи не изменяются и не удаляются.
import { getDb } from '../db/client.js';

export const AUDIT_ACTIONS = [
  'login', 'login_denied', 'logout', 'profile_update',
  'sheet_create', 'sheet_update', 'sheet_lang_change', 'sheet_delete',
  'sheet_sign', 'sheet_sign_rejected', 'sheet_submit', 'sheet_return', 'sheet_withdraw', 'sheet_confirm',
  'sheet_pdf', 'sheet_translation', 'sheet_zip', 'registry_export',
  'report_generate', 'report_download', 'analytics_export',
  'user_role_change', 'user_update', 'department_change', 'period_change', 'settings_change',
  'template_change', 'template_publish', 'catalog_change',
];

/**
 * @param ctx  { user?, ip? } — обычно req (берутся req.user и req.ip)
 */
export async function audit(ctx, action, { objectType = null, objectId = null, details = null } = {}) {
  await getDb().collection('auditLog').insertOne({
    userId: ctx?.user?._id ?? null,
    userName: ctx?.user?.fullName ?? null,
    at: new Date(),
    ip: ctx?.ip ?? null,
    action,
    objectType,
    objectId,
    details,
  });
}
