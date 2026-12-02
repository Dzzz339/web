import { pool } from '../config/db.js';
import { createNotification, sendEmail } from '../services/notifications.js';

// Авто-создание «Общего чата» компании при старте
export async function ensureGeneralChat() {
  try {
    const { rows } = await pool.query("SELECT id FROM chat_rooms WHERE type = 'group' AND name = 'Общий чат'");
    if (rows.length === 0) {
      await pool.query("INSERT INTO chat_rooms (name, type) VALUES ('Общий чат', 'group')");
      console.log('[Chat] Создан Общий чат компании');
    }
  } catch(e) { console.error('General chat error:', e.message); }
}

const WORKER_ROLES = new Set(['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin']);

async function isWorkerUserId(userId) {
  if (!userId) return false;
  const { rows } = await pool.query('SELECT role FROM users WHERE id = $1 LIMIT 1', [userId]);
  if (!rows.length) return false;
  return WORKER_ROLES.has(String(rows[0].role || '').toLowerCase());
}

async function canWorkerUseSocketRoom(userId, roomId) {
  const { rows: roomRows } = await pool.query('SELECT type FROM chat_rooms WHERE id = $1 LIMIT 1', [roomId]);
  if (!roomRows.length || roomRows[0].type === 'group') return false;
  const { rows: memRows } = await pool.query(
    'SELECT 1 FROM chat_members WHERE room_id = $1 AND user_id = $2 LIMIT 1',
    [roomId, userId]
  );
  return memRows.length > 0;
}

export function setupChatSocket(io) {
  // WebSockets подсоединение и умная адресация
  io.on('connection', (socket) => {
    
    // При подключении привязываем сокет к персональному каналу пользователя
    socket.on('init-user', async (userId) => {
      if (!userId) return;
      socket.userId = userId;
      socket.join(`user_${userId}`); // Личный канал пользователя (например, user_3)

      // Автоматически подключаем пользователя ко всем его комнатам
      try {
        const { rows } = await pool.query('SELECT room_id FROM chat_members WHERE user_id = $1', [userId]);
        rows.forEach(r => socket.join(`room_${r.room_id}`));
        
        if (!(await isWorkerUserId(userId))) {
          const { rows: gen } = await pool.query("SELECT id FROM chat_rooms WHERE type = 'group' LIMIT 1");
          if (gen.length) socket.join(`room_${gen[0].id}`);
        }
      } catch(e) {}
    });

    socket.on('join-room', async (roomId) => {
      if (!roomId) return;
      try {
        if (socket.userId && (await isWorkerUserId(socket.userId))) {
          if (!(await canWorkerUseSocketRoom(socket.userId, roomId))) return;
        }
        socket.join(`room_${roomId}`);
      } catch(e) {}
    });

    // Отправка сообщения
    socket.on('send-message', async (data) => {
      if ((!data.text || !data.text.trim()) && (!data.attachments || !data.attachments.length)) return;
      if (!data.roomId || !data.senderId) return;

      try {
        if (await isWorkerUserId(data.senderId)) {
          if (!(await canWorkerUseSocketRoom(data.senderId, data.roomId))) return;
        }
        const attachments = Array.isArray(data.attachments) ? data.attachments : [];
        // 1. Сохраняем сообщение в базу
        const { rows } = await pool.query(
          'INSERT INTO chat_messages (room_id, sender_id, message_text, attachments) VALUES ($1, $2, $3, $4) RETURNING *',
          [data.roomId, data.senderId, data.text || '', JSON.stringify(attachments)]
        );
        
        const { rows: userRows } = await pool.query('SELECT full_name, username, avatar_url, role FROM users WHERE id = $1', [data.senderId]);
        const sender = userRows[0] || {};
        const senderName = sender.full_name || sender.username || 'Пользователь';

        const msg = {
          ...rows[0],
          full_name: senderName,
          username: sender.username || '',
          avatar_url: sender.avatar_url || null,
          role: sender.role || 'user'
        };

        // 2. Отправляем сообщение в комнату чата по WebSockets
        io.to(`room_${data.roomId}`).emit('new-message', msg);

        // 3. Уведомления
        const { rows: roomRows } = await pool.query('SELECT type, task_id FROM chat_rooms WHERE id = $1', [data.roomId]);
        
        if (roomRows.length > 0 && roomRows[0].type === 'direct') {
          // Находим получателя (того, кто НЕ является отправителем)
          const { rows: recipients } = await pool.query(`
            SELECT u.id, u.email, u.full_name 
            FROM chat_members cm 
            JOIN users u ON u.id = cm.user_id 
            WHERE cm.room_id = $1 AND cm.user_id != $2
          `, [data.roomId, data.senderId]);

          recipients.forEach(recipient => {
            // А. Создаем уведомление в Колокольчик 🔔
            createNotification(
              recipient.id,
              `💬 Сообщение от ${senderName}`,
              (data.text || 'Вложение').slice(0, 90),
              'chat'
            );

            // Б. Отправляем Email (если у получателя указан адрес)
            if (recipient.email) {
              sendEmail({
                to: recipient.email,
                subject: `💬 Новое сообщение от ${senderName}`,
                html: `
                  <div style="font-family: 'Golos Text', sans-serif, Arial; max-width: 500px; padding: 24px; background: #FFF4EE; border-radius: 12px; border: 1px solid #FFEDD5;">
                    <h3 style="color: #FF6200; margin-top: 0;">Новое сообщение от ${senderName}</h3>
                    <div style="font-size: 14px; color: #333; background: #ffffff; padding: 14px; border-radius: 8px; border: 1px solid #E4E4E7; margin: 12px 0;">
                      "${data.text || 'Вложение'}"
                    </div>
                    <br>
                    <a href="https://app.stockeasy.ru" style="display: inline-block; background: #FF6200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px;">Ответить в Stockeasy</a>
                  </div>
                `
              });
            }
          });
        } else if (roomRows.length > 0 && roomRows[0].type === 'task' && roomRows[0].task_id) {
          const taskId = roomRows[0].task_id;
          const { rows: taskRows } = await pool.query(
            'SELECT manager, assignee FROM tasks WHERE id = $1',
            [taskId]
          );
          const t = taskRows[0] || {};
          const participantNames = [t.manager, t.assignee].filter(Boolean);

          const { rows: notifyUsers } = await pool.query(`
            SELECT id FROM users
            WHERE (full_name = ANY($1) OR role IN ('admin', 'director'))
              AND id != $2
            LIMIT 10
          `, [participantNames, data.senderId]);

          notifyUsers.forEach(u => {
            createNotification(
              u.id,
              `💬 Заявка ${taskId}: ${senderName}`,
              (data.text || 'Вложение').slice(0, 90),
              taskId
            );
          });
        }
      } catch(e) { console.error('Socket message error:', e.message); }
    });
  });
}
