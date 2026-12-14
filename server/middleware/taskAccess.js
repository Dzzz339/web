import { pool } from '../config/db.js';
import { STAFF } from '../config/roles.js';

/**
 * Проверка доступа пользователя к заявке:
 * офисные роли (STAFF) имеют доступ ко всем заявкам;
 * полевые роли (installer / contractor / worker / contractor_admin) — только к назначенным им заявкам.
 */
export async function canAccessTask(user, taskId) {
  if (!user || !taskId) return false;
  if (STAFF.includes(String(user.role || '').toLowerCase())) return true;

  const contractorId = user.contractorId ?? user.contractor_id ?? null;
  const specialistId = user.specialistId ?? user.specialist_id ?? null;
  const fullName = String(user.fullName || user.full_name || '').trim();

  const { rows } = await pool.query(`
    SELECT 1
    FROM tasks t
    WHERE t.id = $1
      AND (
        ($2::int IS NOT NULL AND t.contractor_id = $2::int)
        OR ($4::text <> '' AND LOWER(TRIM(COALESCE(t.assignee, ''))) = LOWER($4::text))
        OR EXISTS (
          SELECT 1
          FROM task_subcontracts s
          WHERE s.task_id = t.id
            AND (
              ($2::int IS NOT NULL AND s.contractor_id = $2::int)
              OR ($5::int IS NOT NULL AND s.specialist_id = $5::int)
              OR s.specialist_id IN (SELECT id FROM specialists WHERE user_id = $3::int)
            )
        )
      )
    LIMIT 1
  `, [String(taskId), contractorId, user.id, fullName, specialistId]);

  return rows.length > 0;
}

export async function requireTaskAccess(req, res, next) {
  try {
    if (req.params.tid === 'batch-action') return next();
    if (await canAccessTask(req.user, req.params.tid)) return next();
    return res.status(403).json({ error: 'Нет доступа к заявке' });
  } catch (e) {
    next(e);
  }
}
