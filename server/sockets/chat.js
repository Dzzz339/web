import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';
import { createNotification, sendEmail } from '../services/notifications.js';
import { JWT_SECRET, loadUser } from '../middleware/auth.js';
import { isStaffRole } from '../config/roles.js';
import { canUseRoom } from '../services/chatAccess.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function extractSocketToken(socket) {
  const authTok = socket.handshake?.auth?.token;
  if (authTok && String(authTok).trim()) return String(authTok).trim();

  const headerAuth = socket.handshake?.headers?.authorization;
  if (headerAuth && headerAuth.startsWith('Bearer ')) {
    return headerAuth.slice(7).trim();
  }

  const cookieHdr = socket.handshake?.headers?.cookie;
  if (cookieHdr) {
    const m = cookieHdr.match(/(?:^|;\s*)auth_token=([^;]+)/);
    if (m) {
      try {
        return decodeURIComponent(m[1]);
      } catch {
        return m[1];
      }
    }
  }
  return '';
}

// Авто-создание «Общего чата» компании при старте
export async function ensureGeneralChat() {
  try {
    const { rows } = await pool.query("SELECT id FROM chat_rooms WHERE type = 'group' AND name = 'Общий чат'");
    if (rows.length === 0) {
      await pool.query("INSERT INTO chat_rooms (name, type) VALUES ('Общий чат', 'group')");
      console.log('[Chat] Создан Общий чат компании');
    }
  } catch (e) { console.error('General chat error:', e.message); }
}

export function setupChatSocket(io) {
  io.use(async (socket, next) => {
    try {
      const token = extractSocketToken(socket);
      if (!token) return next(new Error('unauthorized'));
      const payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
      const u = await loadUser(payload && payload.id);
      if (!u) return next(new Error('unauthorized'));
      socket.user = u;
      socket.userId = u.id;
      next();
    } catch {
      next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const u = socket.user;
    socket.join(`user_${u.id}`);
    if (isStaffRole(u)) {
      socket.join('staff');
    }

    try {
      const { rows } = await pool.query('SELECT room_id FROM chat_members WHERE user_id = $1', [u.id]);
      rows.forEach(r => socket.join(`room_${r.room_id}`));

      if (isStaffRole(u)) {
        const { rows: gen } = await pool.query("SELECT id FROM chat_rooms WHERE type = 'group' ORDER BY id ASC LIMIT 1");
        if (gen.length) socket.join(`room_${gen[0].id}`);
      }
    } catch (e) {
      console.error('[Socket init]', e.message);
    }

    // Обратная совместимость со старыми клиентами: payload игнорируется
    socket.on('init-user', () => {});

    socket.on('join-room', async (roomId) => {
      const id = Number(roomId);
      if (!Number.isInteger(id) || id <= 0) return;
      try {
        const access = await canUseRoom(u, id);
        if (!access.allowed) return;
        socket.join(`room_${id}`);
      } catch (e) {
        console.error('[Socket join-room]', e.message);
      }
    });

    // Отправка сообщения
    socket.on('send-message', async (data) => {
      if (!data) return;
      const roomId = Number(data.roomId);
      if (!Number.isInteger(roomId) || roomId <= 0) return;
      if ((!data.text || !String(data.text).trim()) && (!Array.isArray(data.attachments) || !data.attachments.length)) return;

      try {
        const access = await canUseRoom(u, roomId);
        if (!access.allowed) return;

        const senderId = u.id;
        const textVal = String(data.text || '');
        const attachments = Array.isArray(data.attachments) ? data.attachments : [];

        // 1. Сохраняем сообщение в базу
        const { rows } = await pool.query(
          'INSERT INTO chat_messages (room_id, sender_id, message_text, attachments) VALUES ($1, $2, $3, $4) RETURNING *',
          [roomId, senderId, textVal, JSON.stringify(attachments)]
        );

        const { rows: userRows } = await pool.query('SELECT full_name, username, avatar_url, role FROM users WHERE id = $1', [senderId]);
        const sender = userRows[0] || {};
        const senderName = sender.full_name || sender.username || u.fullName || u.username || 'Пользователь';

        const msg = {
          ...rows[0],
          full_name: senderName,
          username: sender.username || '',
          avatar_url: sender.avatar_url || null,
          role: sender.role || 'user'
        };

        // 2. Отправляем сообщение в комнату чата по WebSockets
        io.to(`room_${roomId}`).emit('new-message', msg);

        // 3. Уведомления
        const room = access.room;
        if (room && room.type === 'direct') {
          const { rows: recipients } = await pool.query(`
            SELECT u.id, u.email, u.full_name
            FROM chat_members cm
            JOIN users u ON u.id = cm.user_id
            WHERE cm.room_id = $1 AND cm.user_id != $2
          `, [roomId, senderId]);

          recipients.forEach(recipient => {
            createNotification(
              recipient.id,
              `💬 Сообщение от ${senderName}`,
              (textVal || 'Вложение').slice(0, 90),
              'chat'
            );

            if (recipient.email) {
              const safeSender = esc(senderName);
              const safeBody = esc(textVal || 'Вложение').replace(/\n/g, '<br>');
              sendEmail({
                to: recipient.email,
                subject: `💬 Новое сообщение от ${senderName}`,
                html: `
                  <div style="font-family: 'Golos Text', sans-serif, Arial; max-width: 500px; padding: 24px; background: #FFF4EE; border-radius: 12px; border: 1px solid #FFEDD5;">
                    <h3 style="color: #FF6200; margin-top: 0;">Новое сообщение от ${safeSender}</h3>
                    <div style="font-size: 14px; color: #333; background: #ffffff; padding: 14px; border-radius: 8px; border: 1px solid #E4E4E7; margin: 12px 0;">
                      "${safeBody}"
                    </div>
                    <br>
                    <a href="https://app.stockeasy.ru" style="display: inline-block; background: #FF6200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px;">Ответить в Stockeasy</a>
                  </div>
                `
              });
            }
          });
        } else if (room && room.type === 'task' && room.task_id) {
          const taskId = room.task_id;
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
            ORDER BY (full_name = ANY($1)) DESC, id ASC
            LIMIT 50
          `, [participantNames, senderId]);

          notifyUsers.forEach(nu => {
            createNotification(
              nu.id,
              `💬 Заявка ${taskId}: ${senderName}`,
              (textVal || 'Вложение').slice(0, 90),
              taskId
            );
          });
        }
      } catch (e) {
        console.error('Socket message error:', e.message);
      }
    });
  });
}
