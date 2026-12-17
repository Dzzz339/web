import express from 'express';
import { pool } from '../config/db.js';
import { authenticateToken } from '../middleware/auth.js';
import { uploadAttachment, fixUtf8Filename } from '../middleware/upload.js';
import { createNotification } from '../services/notifications.js';
import { canAccessTask } from '../middleware/taskAccess.js';
import { canUseRoom, getOrCreateDirectRoom, getOrCreateTaskRoom } from '../services/chatAccess.js';

const router = express.Router();
router.use('/chats', authenticateToken);

router.param('roomId', async (req, res, next, roomId) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Требуется авторизация', code: 'NO_TOKEN' });
    if (!/^\d+$/.test(String(roomId))) {
      return res.status(400).json({ error: 'Некорректный идентификатор комнаты' });
    }
    const check = await canUseRoom(req.user, Number(roomId));
    if (!check.exists) return res.status(404).json({ error: 'Комната чата не найдена' });
    if (!check.allowed) return res.status(403).json({ error: 'Нет доступа к этому чату' });
    req.chatRoom = check.room;
    next();
  } catch (e) {
    next(e);
  }
});

const WORKER_ROLES = new Set(['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin']);
function isWorkerRole(user) {
  return Boolean(user && WORKER_ROLES.has(String(user.role || '').toLowerCase()));
}

async function resolveWorkerIdentity(user) {
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.full_name, u.contractor_id, u.specialist_id,
            COALESCE(u.contractor_id, sp.contractor_id) AS effective_contractor_id
     FROM users u
     LEFT JOIN specialists sp ON sp.id = u.specialist_id OR sp.user_id = u.id
     WHERE u.id = $1
     LIMIT 1`,
    [user.id]
  );
  const row = rows[0] || {};
  return {
    id: user.id,
    username: row.username || user.username || '',
    fullName: row.full_name || user.fullName || '',
    contractorId: row.effective_contractor_id || user.contractorId || null,
    specialistId: row.specialist_id || user.specialistId || null
  };
}

async function fetchDirectUsersWithPreview(currentUserId, extraWhereSql, params) {
  const { rows } = await pool.query(
    `SELECT sub.*,
            dm.direct_room_id,
            dm.last_message_text,
            dm.last_message_time
     FROM (
       SELECT DISTINCT ON (u.id)
              u.id, u.username, u.role, u.full_name, u.avatar_url,
              COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(sp.phone), '')) AS phone
       FROM users u
       LEFT JOIN specialists sp ON sp.id = u.specialist_id OR sp.user_id = u.id
       WHERE u.id != $1
       ${extraWhereSql || ''}
       ORDER BY u.id, (sp.id = u.specialist_id) DESC NULLS LAST, sp.id ASC NULLS LAST
     ) sub
     LEFT JOIN LATERAL (
       SELECT r.id AS direct_room_id,
              lm.message_text AS last_message_text,
              lm.created_at AS last_message_time
       FROM chat_rooms r
       JOIN chat_members cm1 ON cm1.room_id = r.id AND cm1.user_id = $1
       JOIN chat_members cm2 ON cm2.room_id = r.id AND cm2.user_id = sub.id
       LEFT JOIN LATERAL (
         SELECT m.message_text, m.created_at
         FROM chat_messages m
         WHERE m.room_id = r.id
         ORDER BY m.created_at DESC
         LIMIT 1
       ) lm ON true
       WHERE r.type = 'direct'
       ORDER BY COALESCE(lm.created_at, r.created_at) DESC
       LIMIT 1
     ) dm ON true
     ORDER BY dm.last_message_time DESC NULLS LAST,
              LOWER(COALESCE(NULLIF(TRIM(sub.full_name), ''), sub.username)) ASC`,
    params
  );
  return rows;
}

async function fetchRoomMembers(roomId) {
  const { rows } = await pool.query(`
    SELECT u.id, u.username, u.full_name, u.avatar_url, u.role,
           COALESCE(NULLIF(TRIM(u.phone), ''), NULLIF(TRIM(sp.phone), '')) AS phone
    FROM chat_members cm
    JOIN users u ON u.id = cm.user_id
    LEFT JOIN LATERAL (
      SELECT phone FROM specialists
      WHERE id = u.specialist_id OR user_id = u.id
      ORDER BY (id = u.specialist_id) DESC, id ASC
      LIMIT 1
    ) sp ON true
    WHERE cm.room_id = $1
    ORDER BY COALESCE(NULLIF(TRIM(u.full_name), ''), u.username) ASC
  `, [roomId]);
  return rows;
}

async function getAllowedDirectUsersForWorker(user) {
  const ident = await resolveWorkerIdentity(user);
  return fetchDirectUsersWithPreview(
    ident.id,
    `AND (
      LOWER(COALESCE(u.role, '')) NOT IN ('worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin')
      OR ($2::integer IS NOT NULL AND COALESCE(u.contractor_id, sp.contractor_id) = $2::integer)
      OR EXISTS (
        SELECT 1
        FROM chat_members cm1
        JOIN chat_members cm2 ON cm1.room_id = cm2.room_id
        JOIN chat_rooms r ON r.id = cm1.room_id
        WHERE cm1.user_id = $1 AND cm2.user_id = u.id AND r.type != 'group'
      )
    )`,
    [ident.id, ident.contractorId]
  );
}

async function isWorkerAllowedDirectTarget(user, targetUserId) {
  const targetIdNum = parseInt(targetUserId, 10);
  if (!Number.isInteger(targetIdNum) || targetIdNum <= 0) return false;
  const allowed = await getAllowedDirectUsersForWorker(user);
  return allowed.some(u => Number(u.id) === targetIdNum);
}

async function canWorkerAccessTaskForChat(user, taskId) {
  const ident = await resolveWorkerIdentity(user);
  const uName = ident.fullName.trim();
  const uLogin = ident.username.trim();
  const { rows } = await pool.query(
    `SELECT 1 FROM tasks t
     WHERE t.id = $1 AND (
       ($2::integer IS NOT NULL AND t.contractor_id = $2::integer)
       OR (t.assignee IS NOT NULL AND TRIM(t.assignee) != '' AND (LOWER(TRIM(t.assignee)) = LOWER($3) OR LOWER(TRIM(t.assignee)) = LOWER($4)))
       OR EXISTS (
         SELECT 1 FROM task_subcontracts ts
         WHERE ts.task_id = t.id AND (
           ($2::integer IS NOT NULL AND ts.contractor_id = $2::integer)
           OR ($5::integer IS NOT NULL AND ts.specialist_id = $5::integer)
           OR ($3 != '' AND ts.installer_fio ILIKE $6)
         )
       )
     )
     LIMIT 1`,
    [taskId, ident.contractorId, uName, uLogin, ident.specialistId, `%${uName}%`]
  );
  return rows.length > 0;
}

async function canWorkerAccessRoom(user, roomId) {
  const { rows: roomRows } = await pool.query('SELECT id, type FROM chat_rooms WHERE id = $1', [roomId]);
  const room = roomRows[0];
  if (!room) return { exists: false, allowed: false };
  if (room.type === 'group') return { exists: true, allowed: false };
  const { rows: memRows } = await pool.query(
    'SELECT 1 FROM chat_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
    [room.id, user.id]
  );
  return { exists: true, allowed: memRows.length > 0 };
}

// Получить или создать чат конкретной заявки
router.get('/chats/task/:taskId', authenticateToken, async (req, res) => {
  try {
    const { taskId } = req.params;
    let { rows: rooms } = await pool.query(
      "SELECT * FROM chat_rooms WHERE task_id = $1 AND type = 'task' LIMIT 1",
      [taskId]
    );

    let room = rooms[0];
    let isMember = false;
    if (room) {
      const { rows: mRows } = await pool.query(
        'SELECT 1 FROM chat_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
        [room.id, req.user.id]
      );
      isMember = mRows.length > 0;
    }

    if (!isMember && !(await canAccessTask(req.user, taskId))) {
      return res.status(403).json({ error: 'Нет доступа к чату этой заявки' });
    }

    if (!room) {
      room = await getOrCreateTaskRoom(taskId);
      if (!room) {
        return res.status(404).json({ error: 'Заявка не найдена' });
      }
    }

    // Авто-добавление участников по умолчанию: создатель, менеджер, исполнитель
    const { rows: taskRow } = await pool.query('SELECT manager, assignee FROM tasks WHERE id = $1', [taskId]);
    const t = taskRow[0] || {};
    const defaultNames = [t.manager, t.assignee].filter(Boolean);

    let initialUserIds = [req.user.id];
    if (defaultNames.length > 0) {
      const { rows: defUsers } = await pool.query('SELECT id FROM users WHERE full_name = ANY($1)', [defaultNames]);
      defUsers.forEach(u => initialUserIds.push(u.id));
    }

    for (const uid of initialUserIds) {
      await pool.query(
        'INSERT INTO chat_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [room.id, uid]
      );
    }

    // Сообщения
    const { rows: messages } = await pool.query(`
      SELECT m.id, m.room_id, m.sender_id, m.message_text, m.attachments, m.created_at,
             u.full_name, u.username, u.avatar_url, u.role
      FROM chat_messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.room_id = $1
      ORDER BY m.created_at ASC
      LIMIT 250
    `, [room.id]);

    // Участники
    const members = await fetchRoomMembers(room.id);

    res.json({ room, messages, members });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Загрузка фото/файла в чат
router.post('/chats/:roomId/upload', authenticateToken, uploadAttachment.fields([{ name: 'files', maxCount: 50 }, { name: 'file', maxCount: 1 }]), async (req, res) => {
  try {
    if (isWorkerRole(req.user)) {
      const check = await canWorkerAccessRoom(req.user, req.params.roomId);
      if (!check.exists) return res.status(404).json({ error: 'Комната чата не найдена' });
      if (!check.allowed) return res.status(403).json({ error: 'Нет доступа к этому чату' });
    }
    const uploaded = [
      ...(req.files && Array.isArray(req.files.files) ? req.files.files : []),
      ...(req.files && Array.isArray(req.files.file) ? req.files.file : [])
    ];
    if (!uploaded.length && req.file) uploaded.push(req.file);
    if (!uploaded.length) return res.status(400).json({ error: 'Файл не прикреплен' });
    const items = uploaded.map((f) => ({
      url: `/uploads/${f.filename}`,
      name: fixUtf8Filename(f.originalname),
      size: f.size,
      type: f.mimetype
    }));
    res.json({
      ...items[0],
      files: items
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Отправка сообщения через REST API (дублирует сокет для надёжности)
router.post('/chats/:roomId/messages', authenticateToken, async (req, res) => {
  try {
    if (isWorkerRole(req.user)) {
      const check = await canWorkerAccessRoom(req.user, req.params.roomId);
      if (!check.exists) return res.status(404).json({ error: 'Комната чата не найдена' });
      if (!check.allowed) return res.status(403).json({ error: 'Нет доступа к этому чату' });
    }
    const { text, attachments } = req.body;
    if (!text && (!attachments || !attachments.length)) {
      return res.status(400).json({ error: 'Текст или вложение обязательно' });
    }
    const { rows } = await pool.query(
      'INSERT INTO chat_messages (room_id, sender_id, message_text, attachments) VALUES ($1, $2, $3, $4) RETURNING *',
      [req.params.roomId, req.user.id, text || '', JSON.stringify(attachments || [])]
    );
    const { rows: userRows } = await pool.query(
      'SELECT full_name, username, avatar_url, role FROM users WHERE id = $1',
      [req.user.id]
    );
    const u = userRows[0] || {};
    const msg = {
      ...rows[0],
      full_name: u.full_name || u.username || 'Пользователь',
      username: u.username || '',
      avatar_url: u.avatar_url || null,
      role: u.role || 'user'
    };
    const io = req.app.get('io');
    if (io) {
      io.to(`room_${req.params.roomId}`).emit('new-message', msg);
    }
    res.json(msg);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Получить список всех диалогов текущего пользователя
router.get('/chats', authenticateToken, async (req, res) => {
  try {
    const worker = isWorkerRole(req.user);

    // 1. Пользователи для создания ЛС 1-на-1 с учетом ролевой изоляции монтажников
    const users = worker
      ? await getAllowedDirectUsersForWorker(req.user)
      : await fetchDirectUsersWithPreview(req.user.id, '', [req.user.id]);
    
    // 2. Общий чат компании (скрыт для монтажников)
    let generalChat = null;
    if (!worker) {
      const { rows: general } = await pool.query("SELECT id, name, type FROM chat_rooms WHERE type = 'group' LIMIT 1");
      generalChat = general[0] || null;
    }
    
    // 3. Чаты по заявкам (комнаты type = 'task')
    let taskRoomsQuery;
    let taskParams;
    if (['admin', 'director'].includes(req.user.role)) {
      taskRoomsQuery = `
        SELECT r.id, r.name, r.type, r.task_id, r.created_at,
               t.address, t.status, t.region, t.macro_status,
               (SELECT COUNT(*)::int FROM chat_members WHERE room_id = r.id) AS members_count,
               lm.message_text AS last_message_text,
               lm.created_at AS last_message_time,
               lm.sender_name AS last_message_sender
        FROM chat_rooms r
        LEFT JOIN tasks t ON t.id = r.task_id
        LEFT JOIN LATERAL (
          SELECT m.message_text, m.created_at, COALESCE(u.full_name, u.username) AS sender_name
          FROM chat_messages m
          LEFT JOIN users u ON u.id = m.sender_id
          WHERE m.room_id = r.id
          ORDER BY m.created_at DESC
          LIMIT 1
        ) lm ON true
        WHERE r.type = 'task'
        ORDER BY COALESCE(lm.created_at, r.created_at) DESC
        LIMIT 100
      `;
      taskParams = [];
    } else {
      taskRoomsQuery = `
        SELECT r.id, r.name, r.type, r.task_id, r.created_at,
               t.address, t.status, t.region, t.macro_status,
               (SELECT COUNT(*)::int FROM chat_members WHERE room_id = r.id) AS members_count,
               lm.message_text AS last_message_text,
               lm.created_at AS last_message_time,
               lm.sender_name AS last_message_sender
        FROM chat_rooms r
        JOIN chat_members cm ON cm.room_id = r.id AND cm.user_id = $1
        LEFT JOIN tasks t ON t.id = r.task_id
        LEFT JOIN LATERAL (
          SELECT m.message_text, m.created_at, COALESCE(u.full_name, u.username) AS sender_name
          FROM chat_messages m
          LEFT JOIN users u ON u.id = m.sender_id
          WHERE m.room_id = r.id
          ORDER BY m.created_at DESC
          LIMIT 1
        ) lm ON true
        WHERE r.type = 'task'
        ORDER BY COALESCE(lm.created_at, r.created_at) DESC
        LIMIT 100
      `;
      taskParams = [req.user.id];
    }
    const { rows: taskChats } = await pool.query(taskRoomsQuery, taskParams);

    res.json({ users, generalChat, taskChats });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Получить сообщения комнаты (с avatar_url отправителя)
router.get('/chats/:roomId/messages', authenticateToken, async (req, res) => {
  try {
    if (isWorkerRole(req.user)) {
      const check = await canWorkerAccessRoom(req.user, req.params.roomId);
      if (!check.exists) return res.status(404).json({ error: 'Комната чата не найдена' });
      if (!check.allowed) return res.status(403).json({ error: 'Нет доступа к этому чату' });
    }
    const { rows } = await pool.query(`
      SELECT m.id, m.room_id, m.sender_id, m.message_text, m.attachments, m.created_at, u.full_name, u.username, u.avatar_url, u.role
      FROM chat_messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.room_id = $1
      ORDER BY m.created_at ASC
      LIMIT 250
    `, [req.params.roomId]);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Получить список участников комнаты
router.get('/chats/:roomId/members', authenticateToken, async (req, res) => {
  try {
    if (isWorkerRole(req.user)) {
      const check = await canWorkerAccessRoom(req.user, req.params.roomId);
      if (!check.exists) return res.status(404).json({ error: 'Комната чата не найдена' });
      if (!check.allowed) return res.status(403).json({ error: 'Нет доступа к этому чату' });
    }
    const rows = await fetchRoomMembers(req.params.roomId);
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Добавить участника в комнату чата
router.post('/chats/:roomId/members', authenticateToken, async (req, res) => {
  try {
    if (isWorkerRole(req.user)) {
      return res.status(403).json({ error: 'Добавлять участников в беседу может только ПМ или сотрудник офиса' });
    }
    const { userId } = req.body;
    if (!userId) return res.status(400).json({ error: 'Пользователь не указан' });

    const room = req.chatRoom;
    if (room.type === 'direct') {
      return res.status(400).json({ error: 'В личный чат нельзя добавлять участников' });
    }
    const actorRole = String(req.user?.role || '').toLowerCase();
    if (room.type === 'group' && !['admin', 'director', 'manager'].includes(actorRole)) {
      return res.status(403).json({ error: 'Недостаточно прав' });
    }

    const { rows: userRows } = await pool.query('SELECT id, full_name, username, role, avatar_url FROM users WHERE id = $1', [userId]);
    const targetUser = userRows[0];
    if (!targetUser) return res.status(404).json({ error: 'Пользователь не найден' });

    await pool.query(
      'INSERT INTO chat_members (room_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [room.id, userId]
    );

    const adderName = req.user.full_name || req.user.username || 'Коллега';
    const targetName = targetUser.full_name || targetUser.username;

    // Уведомление добавленному пользователю в колокольчик 🔔
    createNotification(
      userId,
      `💬 Вас добавили в чат заявки ${room.task_id || ''}`,
      `${adderName} добавил(а) вас в обсуждение`,
      room.task_id || 'chat'
    );

    // Системное сообщение в чат
    const sysText = `➕ ${adderName} добавил(а) в чат: ${targetName}`;
    const { rows: msgRows } = await pool.query(
      'INSERT INTO chat_messages (room_id, sender_id, message_text, attachments) VALUES ($1, $2, $3, $4) RETURNING *',
      [room.id, req.user.id, sysText, JSON.stringify([])]
    );

    const io = req.app.get('io');
    if (io) {
      const msg = {
        ...msgRows[0],
        full_name: 'Система',
        username: 'system',
        avatar_url: null,
        role: 'system'
      };
      io.to(`room_${room.id}`).emit('new-message', msg);
      io.to(`user_${userId}`).emit('added-to-room', { roomId: room.id, taskId: room.task_id });
    }

    res.json({ success: true, member: targetUser });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Удалить участника из комнаты
router.delete('/chats/:roomId/members/:userId', authenticateToken, async (req, res) => {
  try {
    const { roomId, userId } = req.params;
    const { rows: roomRows } = await pool.query('SELECT * FROM chat_rooms WHERE id = $1', [roomId]);
    const room = roomRows[0];
    if (!room) return res.status(404).json({ error: 'Комната чата не найдена' });

    const role = String(req.user?.role || '').toLowerCase();
    const isSelf = Number(req.user.id) === Number(userId);
    const isPrivileged = ['admin', 'director', 'manager'].includes(role) || (room.created_by && Number(room.created_by) === Number(req.user.id));
    if (!isSelf && !isPrivileged) {
      return res.status(403).json({ error: 'Недостаточно прав для удаления участников из чата' });
    }

    const { rows: userRows } = await pool.query('SELECT id, full_name, username FROM users WHERE id = $1', [userId]);
    const targetUser = userRows[0];

    await pool.query('DELETE FROM chat_members WHERE room_id = $1 AND user_id = $2', [roomId, userId]);

    if (targetUser) {
      const removerName = req.user.full_name || req.user.username || 'Коллега';
      const targetName = targetUser.full_name || targetUser.username;
      const sysText = `➖ ${removerName} удалил(а) из чата: ${targetName}`;
      const { rows: msgRows } = await pool.query(
        'INSERT INTO chat_messages (room_id, sender_id, message_text, attachments) VALUES ($1, $2, $3, $4) RETURNING *',
        [room.id, req.user.id, sysText, JSON.stringify([])]
      );
      const io = req.app.get('io');
      if (io) {
        io.to(`room_${room.id}`).emit('new-message', {
          ...msgRows[0],
          full_name: 'Система',
          username: 'system',
          avatar_url: null,
          role: 'system'
        });
      }
    }

    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Получить или создать ЛС с конкретным пользователем
router.post('/chats/direct', authenticateToken, async (req, res) => {
  try {
    const targetUserId = Number(req.body?.targetUserId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === req.user.id) {
      return res.status(400).json({ error: 'Некорректный получатель' });
    }
    if (isWorkerRole(req.user)) {
      const allowed = await isWorkerAllowedDirectTarget(req.user, targetUserId);
      if (!allowed) {
        return res.status(403).json({ error: 'Общение с сотрудниками других подрядных организаций недоступно' });
      }
    }
    const roomId = await getOrCreateDirectRoom(req.user.id, targetUserId);
    res.json({ roomId });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

export default router;

