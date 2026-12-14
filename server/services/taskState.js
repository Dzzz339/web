export const appendHistory = (db, taskId, entries) => db.query(
  `UPDATE tasks SET history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1`,
  [taskId, JSON.stringify(Array.isArray(entries) ? entries : [entries])]
);

export const patchRawData = (db, taskId, patch = {}, removeKeys = []) => db.query(
  `UPDATE tasks SET raw_data = (COALESCE(raw_data, '{}'::jsonb) - $3::text[]) || $2::jsonb, updated_at = NOW() WHERE id = $1`,
  [taskId, JSON.stringify(patch || {}), removeKeys]
);
