import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { pool } from '../config/db.js';
import { JWT_SECRET, authenticateToken, invalidateUserCache } from '../middleware/auth.js';
import { uploadAttachment, UPLOADS_DIR } from '../middleware/upload.js';

// Rate limiting для /login: не более 10 неудачных попыток за 15 минут с одного IP
const loginAttempts = new Map();
const MAX_FAILED_ATTEMPTS = 10;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;

setInterval(() => {
  const now = Date.now();
  for (const [ip, data] of loginAttempts.entries()) {
    if (now - data.firstAttempt > LOCKOUT_WINDOW_MS) {
      loginAttempts.delete(ip);
    }
  }
}, LOCKOUT_WINDOW_MS).unref();

function getClientIp(req) {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

// Предотвращение timing-attack при переборе логинов
const DUMMY_HASH = bcrypt.hashSync('timing-dummy-password-stockeasy', 10);

/**
 * Проверка физического присутствия файла аватарки на сервере.
 * Если ссылка в БД указывает на файл, которого нет на диске (например, удален при пересборке контейнера),
 * функция возвращает null, предотвращая отдачу битых URL и 404-ошибок клиенту.
 */
export function getValidAvatarUrl(url) {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('/uploads/')) {
    const filename = url.replace('/uploads/', '');
    const safeFilename = path.basename(filename);
    const fullPath = path.join(UPLOADS_DIR, safeFilename);
    if (!fs.existsSync(fullPath)) {
      return null;
    }
  }
  return url;
}

const router = express.Router();

router.post('/login', async (req, res) => {
  const ip = getClientIp(req);
  const now = Date.now();
  const attempts = loginAttempts.get(ip);

  if (attempts && attempts.count >= MAX_FAILED_ATTEMPTS) {
    if (now - attempts.firstAttempt < LOCKOUT_WINDOW_MS) {
      const waitMinutes = Math.ceil((LOCKOUT_WINDOW_MS - (now - attempts.firstAttempt)) / 60000);
      return res.status(429).json({
        error: `Слишком много неудачных попыток входа. Пожалуйста, повторите попытку через ${waitMinutes} мин.`
      });
    } else {
      loginAttempts.delete(ip);
    }
  }

  const recordFailedAttempt = () => {
    const cur = loginAttempts.get(ip);
    if (!cur || now - cur.firstAttempt > LOCKOUT_WINDOW_MS) {
      loginAttempts.set(ip, { count: 1, firstAttempt: now });
    } else {
      cur.count += 1;
    }
  };

  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      recordFailedAttempt();
      return res.status(401).json({ error: 'Неверное имя пользователя или пароль' });
    }

    const { rows } = await pool.query(`
      SELECT u.*,
             s.id AS s_id, s.contractor_id AS s_contractor_id, s.full_name AS s_full_name
      FROM users u
      LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
      WHERE LOWER(u.username) = LOWER($1)
      LIMIT 1
    `, [username.trim()]);
    const user = rows[0];

    if (!user) {
      // Имитируем вычисление bcrypt для защиты от timing-атаки
      await bcrypt.compare(password, DUMMY_HASH);
      recordFailedAttempt();
      return res.status(401).json({ error: 'Неверное имя пользователя или пароль' });
    }

    const validPassword = await bcrypt.compare(password, user.password_hash);
    if (!validPassword) {
      recordFailedAttempt();
      return res.status(401).json({ error: 'Неверное имя пользователя или пароль' });
    }

    // Успешный вход — сбрасываем счетчик ошибок для IP
    loginAttempts.delete(ip);

    // Срок действия токена: при "Запомнить меня" — 30 дней, иначе 1 сутки
    const isRemember = Boolean(req.body && req.body.rememberMe);
    const tokenExpires = isRemember ? '30d' : '1d';
    const cookieMaxAge = isRemember ? 30 * 24 * 3600 * 1000 : 24 * 3600 * 1000;

    const effectiveContractorId = user.contractor_id || user.s_contractor_id || null;
    const effectiveSpecialistId = user.specialist_id || user.s_id || null;
    const effectiveFullName = user.full_name || user.s_full_name || '';
    const effectiveRegions = user.assigned_regions || '';

    // Создаем токен (в него упаковываем ID, роль, ФИО и закрепленные регионы)
    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: effectiveFullName,
        full_name: effectiveFullName,
        contractorId: effectiveContractorId,
        contractor_id: effectiveContractorId,
        specialistId: effectiveSpecialistId,
        specialist_id: effectiveSpecialistId,
        assignedRegions: effectiveRegions,
        assigned_regions: effectiveRegions
      },
      JWT_SECRET,
      { expiresIn: tokenExpires, algorithm: 'HS256' }
    );

    let avatarUrl = getValidAvatarUrl(user.avatar_url);
    if (user.avatar_url && !avatarUrl) {
      pool.query('UPDATE users SET avatar_url = NULL WHERE id = $1', [user.id]).catch(() => {});
    }

    // Устанавливаем безопасную авторизационную cookie для бесшовного открытия PDF, <img> и <iframe>
    res.cookie('auth_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: cookieMaxAge
    });

    res.json({
      token,
      rememberMe: isRemember,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: effectiveFullName,
        full_name: effectiveFullName,
        email: user.email,
        avatarUrl: avatarUrl,
        contractorId: effectiveContractorId,
        contractor_id: effectiveContractorId,
        specialistId: effectiveSpecialistId,
        specialist_id: effectiveSpecialistId,
        assignedRegions: effectiveRegions,
        assigned_regions: effectiveRegions
      }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── ВЫХОД ИЗ СИСТЕМЫ (LOGOUT) ──────────────────────────────────────────────
router.post(['/logout', '/auth/logout'], (req, res) => {
  res.clearCookie('auth_token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/'
  });
  res.json({ success: true, message: 'Сессия завершена' });
});


// ─── ОБНОВЛЕНИЕ ТОКЕНА (REFRESH) ───────────────────────────────────────────
router.post(['/refresh', '/auth/refresh'], authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT u.id, u.username, u.role, u.full_name, u.contractor_id, u.specialist_id, u.assigned_regions,
             s.id AS s_id, s.contractor_id AS s_contractor_id, s.full_name AS s_full_name
      FROM users u
      LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
      WHERE u.id = $1
      LIMIT 1
    `, [req.user.id]);
    if (!rows.length) return res.status(401).json({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' });
    const u = rows[0];
    const effectiveContractorId = u.contractor_id || u.s_contractor_id || null;
    const effectiveSpecialistId = u.specialist_id || u.s_id || null;
    const effectiveFullName = u.full_name || u.s_full_name || '';
    const effectiveRegions = u.assigned_regions || '';

    const newToken = jwt.sign(
      {
        id: u.id,
        username: u.username,
        role: u.role,
        fullName: effectiveFullName,
        full_name: effectiveFullName,
        contractorId: effectiveContractorId,
        contractor_id: effectiveContractorId,
        specialistId: effectiveSpecialistId,
        specialist_id: effectiveSpecialistId,
        assignedRegions: effectiveRegions,
        assigned_regions: effectiveRegions
      },
      JWT_SECRET,
      { expiresIn: '7d', algorithm: 'HS256' }
    );
    res.cookie('auth_token', newToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 3600 * 1000
    });
    res.json({ success: true, token: newToken });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── ПРОФИЛЬ ТЕКУЩЕГО ПОЛЬЗОВАТЕЛЯ ──────────────────────────────────────────
router.get('/profile', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT u.id, u.username, u.role, u.full_name, u.email, u.avatar_url, u.contractor_id, u.specialist_id, u.created_at, u.assigned_regions,
             s.id AS s_id, s.contractor_id AS s_contractor_id, s.full_name AS s_full_name,
             c.name_short AS contractor_name
      FROM users u
      LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
      LEFT JOIN contractors c ON c.id = COALESCE(u.contractor_id, s.contractor_id)
      WHERE u.id = $1
      LIMIT 1
    `, [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

    const effectiveContractorId = user.contractor_id || user.s_contractor_id || null;
    const effectiveSpecialistId = user.specialist_id || user.s_id || null;
    const effectiveFullName = user.full_name || user.s_full_name || '';
    const effectiveRegions = user.assigned_regions || '';

    let avatarUrl = getValidAvatarUrl(user.avatar_url);
    if (user.avatar_url && !avatarUrl) {
      pool.query('UPDATE users SET avatar_url = NULL WHERE id = $1', [user.id]).catch(() => {});
    }

    res.json({
      id: user.id,
      username: user.username,
      role: user.role,
      fullName: effectiveFullName,
      full_name: effectiveFullName,
      email: user.email,
      avatarUrl: avatarUrl,
      assignedRegions: effectiveRegions,
      assigned_regions: effectiveRegions,
      contractorId: effectiveContractorId,
      contractor_id: effectiveContractorId,
      specialistId: effectiveSpecialistId,
      specialist_id: effectiveSpecialistId,
      contractorName: user.contractor_name,
      createdAt: user.created_at
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.put('/profile', authenticateToken, async (req, res) => {
  try {
    const { email, currentPassword, newPassword } = req.body;
    
    // Получаем текущего пользователя для проверки пароля
    const { rows } = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
    const user = rows[0];
    if (!user) return res.status(404).json({ error: 'Пользователь не найден' });

    let newPasswordHash = null;
    if (newPassword && newPassword.trim() !== '') {
      if (!currentPassword) {
        return res.status(400).json({ error: 'Для смены пароля необходимо ввести текущий пароль' });
      }
      const validCurrent = await bcrypt.compare(currentPassword, user.password_hash);
      if (!validCurrent) {
        return res.status(400).json({ error: 'Текущий пароль указан неверно' });
      }
      if (newPassword.trim().length < 6) {
        return res.status(400).json({ error: 'Новый пароль должен быть не менее 6 символов' });
      }
      const salt = await bcrypt.genSalt(10);
      newPasswordHash = await bcrypt.hash(newPassword.trim(), salt);
    }

    const cleanEmail = email && String(email).trim() ? String(email).trim() : null;
    let query = 'UPDATE users SET email = COALESCE($1, email)';
    let params = [cleanEmail];

    if (newPasswordHash) {
      query += ', password_hash = $' + (params.length + 1);
      params.push(newPasswordHash);
    }

    query += ' WHERE id = $' + (params.length + 1) + ' RETURNING id, username, role, full_name, email, avatar_url';
    params.push(req.user.id);

    const { rows: updatedRows } = await pool.query(query, params);
    const updated = updatedRows[0];
    invalidateUserCache(req.user.id);

    res.json({
      success: true,
      user: {
        id: updated.id,
        username: updated.username,
        role: updated.role,
        fullName: updated.full_name,
        email: updated.email,
        avatarUrl: getValidAvatarUrl(updated.avatar_url)
      }
    });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/profile/avatar', authenticateToken, uploadAttachment.single('avatar'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Файл не загружен' });
    const avatarUrl = '/uploads/' + req.file.filename;

    const { rows: curRows } = await pool.query('SELECT avatar_url FROM users WHERE id = $1', [req.user.id]);
    if (curRows[0] && curRows[0].avatar_url && curRows[0].avatar_url.startsWith('/uploads/')) {
      const oldFilename = curRows[0].avatar_url.replace('/uploads/', '');
      fs.unlink(path.join(UPLOADS_DIR, oldFilename), () => {});
    }

    await pool.query('UPDATE users SET avatar_url = $1 WHERE id = $2', [avatarUrl, req.user.id]);
    res.json({ success: true, avatarUrl });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/profile/avatar', authenticateToken, async (req, res) => {
  try {
    const { rows: curRows } = await pool.query('SELECT avatar_url FROM users WHERE id = $1', [req.user.id]);
    if (curRows[0] && curRows[0].avatar_url && curRows[0].avatar_url.startsWith('/uploads/')) {
      const oldFilename = curRows[0].avatar_url.replace('/uploads/', '');
      fs.unlink(path.join(UPLOADS_DIR, oldFilename), () => {});
    }
    await pool.query('UPDATE users SET avatar_url = NULL WHERE id = $1', [req.user.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

export default router;
