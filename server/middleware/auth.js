import '../config/loadEnv.js';
import jwt from 'jsonwebtoken';
import { pool } from '../config/db.js';

export const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET не задан или короче 32 символов');
}

const userCache = new Map();
const USER_CACHE_TTL_MS = 15_000;

export function invalidateUserCache(id) {
  if (id !== undefined && id !== null) userCache.delete(Number(id));
}

export async function loadUser(id) {
  const numId = Number(id);
  if (!Number.isInteger(numId) || numId <= 0) return null;
  const hit = userCache.get(numId);
  if (hit && hit.exp > Date.now()) return hit.u;

  const { rows } = await pool.query(`
    SELECT u.id, u.username, u.role, u.full_name, u.contractor_id, u.specialist_id, u.assigned_regions,
           s.id AS s_id, s.contractor_id AS s_contractor_id, s.full_name AS s_full_name
    FROM users u
    LEFT JOIN LATERAL (
      SELECT id, contractor_id, full_name
      FROM specialists
      WHERE id = u.specialist_id OR user_id = u.id
      ORDER BY (id = u.specialist_id) DESC NULLS LAST, id ASC
      LIMIT 1
    ) s ON true
    WHERE u.id = $1
    LIMIT 1
  `, [numId]);

  const r = rows[0];
  if (!r) {
    userCache.set(numId, { u: null, exp: Date.now() + USER_CACHE_TTL_MS });
    return null;
  }

  const effectiveContractorId = r.contractor_id || r.s_contractor_id || null;
  const effectiveSpecialistId = r.specialist_id || r.s_id || null;
  const effectiveFullName = r.full_name || r.s_full_name || '';
  const effectiveRegions = r.assigned_regions || '';

  const u = {
    id: r.id,
    username: r.username,
    role: r.role,
    fullName: effectiveFullName,
    full_name: effectiveFullName,
    contractorId: effectiveContractorId,
    contractor_id: effectiveContractorId,
    specialistId: effectiveSpecialistId,
    specialist_id: effectiveSpecialistId,
    assignedRegions: effectiveRegions,
    assigned_regions: effectiveRegions
  };
  userCache.set(numId, { u, exp: Date.now() + USER_CACHE_TTL_MS });
  return u;
}

export function authenticateToken(req, res, next) {
  let token = null;

  // 1. Извлекаем из заголовка Authorization (Bearer <token> или прямой токен)
  const authHeader = req.headers['authorization'];
  if (authHeader) {
    if (authHeader.startsWith('Bearer ')) {
      token = authHeader.substring(7).trim();
    } else {
      token = authHeader.trim();
    }
  }

  // 2. Извлекаем из Cookie 'auth_token' (для бесшовного открытия в новой вкладке, <img> и <iframe>)
  if (!token && req.headers.cookie) {
    const match = req.headers.cookie.match(/(?:^|;\s*)auth_token=([^;]+)/);
    if (match) {
      try {
        token = decodeURIComponent(match[1]);
      } catch (e) {
        token = match[1];
      }
    }
  }

  if (!token) return res.status(401).json({ error: 'Требуется авторизация', code: 'NO_TOKEN' });

  jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }, async (err, decoded) => {
    if (err) {
      const isExpired = err.name === 'TokenExpiredError';
      return res.status(401).json({
        error: isExpired ? 'Срок действия сессии истёк' : 'Невалидный токен',
        code: isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN'
      });
    }
    try {
      const freshUser = await loadUser(decoded && decoded.id);
      if (!freshUser) {
        return res.status(401).json({ error: 'Пользователь не найден', code: 'USER_NOT_FOUND' });
      }
      req.user = freshUser;
      next();
    } catch (dbErr) {
      next(dbErr);
    }
  });
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Требуется авторизация', code: 'NO_TOKEN' });
    const userRole = String(req.user.role || '').toLowerCase();
    // Администратор всегда имеет полный доступ
    if (userRole === 'admin') return next();
    
    // Поддержка алиасов полевых исполнителей: worker / contractor -> installer
    // contractor_admin сохраняет самостоятельную роль, но допускается на полевые маршруты, где разрешён installer
    const isFieldAlias = ['worker', 'contractor', 'installer'].includes(userRole);
    const normalizedRole = isFieldAlias ? 'installer' : userRole;
    const normalizedAllowed = allowedRoles.map(r => ['worker', 'contractor', 'installer'].includes(String(r).toLowerCase()) ? 'installer' : String(r).toLowerCase());

    if (normalizedAllowed.includes(normalizedRole) || (userRole === 'contractor_admin' && normalizedAllowed.includes('installer'))) {
      return next();
    }
    return res.status(403).json({ error: 'Недостаточно прав доступа для роли «' + (req.user.role || 'нет роли') + '»' });
  };
}
