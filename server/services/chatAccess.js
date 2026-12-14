import { pool, withTx, httpErr } from '../config/db.js';
import { isStaffRole } from '../config/roles.js';

export async function canUseRoom(user, roomId) {
  const rid = Number(roomId);
  if (!user || !Number.isInteger(rid) || rid <= 0) {
    return { exists: false, allowed: false, room: null };
  }
  const { rows } = await pool.query(`
    SELECT r.*,
           EXISTS (SELECT 1 FROM chat_members m WHERE m.room_id = r.id AND m.user_id = $2) AS is_member
    FROM chat_rooms r
    WHERE r.id = $1
    LIMIT 1
  `, [rid, user.id]);

  const room = rows[0];
  if (!room) return { exists: false, allowed: false, room: null };

  if (room.type === 'group') {
    return { exists: true, allowed: isStaffRole(user), room };
  }
  if (room.type === 'direct') {
    return { exists: true, allowed: Boolean(room.is_member), room };
  }
  if (room.type === 'task') {
    const role = String(user.role || '').toLowerCase();
    const allowed = Boolean(room.is_member) || role === 'admin' || role === 'director';
    return { exists: true, allowed, room };
  }
  return { exists: true, allowed: Boolean(room.is_member), room };
}

export async function getOrCreateDirectRoom(userA, userB) {
  const a0 = Number(userA);
  const b0 = Number(userB);
  if (!Number.isInteger(a0) || !Number.isInteger(b0) || a0 <= 0 || b0 <= 0 || a0 === b0) {
    throw httpErr(400, 'Некорректный получатель');
  }
  const [a, b] = [a0, b0].sort((x, y) => x - y);

  return withTx(async (c) => {
    const uRes = await c.query('SELECT COUNT(*)::int AS cnt FROM users WHERE id = ANY($1::int[])', [[a, b]]);
    if ((uRes.rows[0]?.cnt || 0) < 2) {
      throw httpErr(404, 'Пользователь не найден');
    }

    await c.query('SELECT pg_advisory_xact_lock($1, $2)', [a, b]);
    const ex = await c.query(`
      SELECT r.id
      FROM chat_rooms r
      WHERE r.type = 'direct'
        AND (SELECT COUNT(*) FROM chat_members m WHERE m.room_id = r.id) = 2
        AND EXISTS (SELECT 1 FROM chat_members WHERE room_id = r.id AND user_id = $1)
        AND EXISTS (SELECT 1 FROM chat_members WHERE room_id = r.id AND user_id = $2)
      ORDER BY r.id ASC
      LIMIT 1
    `, [a, b]);
    if (ex.rows[0]) return ex.rows[0].id;

    const { rows: [room] } = await c.query("INSERT INTO chat_rooms (type) VALUES ('direct') RETURNING id");
    await c.query('INSERT INTO chat_members (room_id, user_id) VALUES ($1, $2), ($1, $3)', [room.id, a, b]);
    return room.id;
  });
}

export async function getOrCreateTaskRoom(taskId) {
  const tid = String(taskId || '').trim();
  if (!tid) return null;

  await pool.query(`
    INSERT INTO chat_rooms (name, type, task_id)
    SELECT $1, 'task', id
    FROM tasks
    WHERE id = $2
    ON CONFLICT (task_id) WHERE task_id IS NOT NULL DO NOTHING
  `, [`Чат по заявке ${tid}`, tid]);

  const { rows } = await pool.query(
    "SELECT * FROM chat_rooms WHERE task_id = $1 AND type = 'task' LIMIT 1",
    [tid]
  );
  return rows[0] || null;
}
