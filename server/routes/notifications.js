import express from 'express';
import { pool } from '../config/db.js';
import { authenticateToken } from '../middleware/auth.js';
import { registerPushToken, unregisterPushToken } from '../services/fcmPush.js';

const router = express.Router();

// Получить список уведомлений текущего пользователя
router.get('/notifications', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 20',
      [req.user.id]
    );
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Пометить все как прочитанные
router.put('/notifications/read-all', authenticateToken, async (req, res) => {
  try {
    await pool.query('UPDATE notifications SET is_read = true WHERE user_id = $1', [req.user.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Зарегистрировать / обновить FCM-токен мобильного устройства
router.post('/push/register', authenticateToken, async (req, res) => {
  try {
    const { token, platform, appVersion } = req.body || {};
    if (!token || typeof token !== 'string' || token.trim().length < 10) {
      return res.status(400).json({ error: 'Invalid push token' });
    }
    await registerPushToken(
      req.user.id,
      token.trim(),
      typeof platform === 'string' && platform.trim() ? platform.trim() : 'android',
      typeof appVersion === 'string' && appVersion.trim() ? appVersion.trim() : null
    );
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// Отвязать FCM-токен при отключении уведомлений
router.delete('/push/register', authenticateToken, async (req, res) => {
  try {
    const { token } = req.body || {};
    await unregisterPushToken(req.user.id, typeof token === 'string' && token.trim() ? token.trim() : null);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

export default router;
