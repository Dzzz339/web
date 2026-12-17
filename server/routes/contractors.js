import express from 'express';
import bcrypt from 'bcryptjs';
import { pool } from '../config/db.js';
import { authenticateToken, requireRole, invalidateUserCache } from '../middleware/auth.js';
import { STAFF, isStaffRole } from '../config/roles.js';
import { syncContractorsFromPOA } from '../services/directoriesImporter.js';
import { findSuggestedUserForSpecialist } from '../services/helpers.js';
import { recordEntityFieldDiff } from '../services/provenanceService.js';

const CONTRACTOR_TRACKED_KEYS = [
  'inn', 'kpp', 'ogrn', 'name_short', 'name_full', 'legal_form',
  'address_legal', 'address_postal', 'director', 'signer_name', 'signer_position',
  'bank_name', 'bik', 'account_pay', 'account_corr', 'phone', 'email',
  'tax_system', 'contract_number', 'status', 'type'
];

const OFFICE_PRESERVED_ROLES = new Set(['admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer']);

const router = express.Router();

// Получить список всех контрагентов (доступно всем офисным ролям)
router.get('/contractors', authenticateToken, async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (role === 'worker' || role === 'installer') {
    return res.status(403).json({ error: 'Нет доступа для полевого монтажника' });
  }
  try {
    const { type } = req.query;
    let query = `
      SELECT c.*,
        oc.vat_rate AS own_vat_rate, oc.tax_system AS own_tax_system, oc.code AS own_company_code,
        (SELECT COUNT(*) FROM specialists s WHERE s.contractor_id = c.id) AS specialists_count,
        (SELECT COUNT(*) FROM contractor_contracts cc WHERE cc.contractor_id = c.id) AS subcontracts_count
      FROM contractors c
      LEFT JOIN own_companies oc ON c.own_company_id = oc.id
    `;
    const params = [];
    if (type && type !== 'all') {
      if (type === 'own') {
        query += ' WHERE (c.type = $1 OR c.is_own = true)';
        params.push('own');
      } else if (type === 'subcontractor') {
        query += " WHERE (c.type = 'subcontractor' OR c.type = 'executor' OR c.type = 'internal' OR c.type IS NULL) AND (c.is_own IS NOT TRUE)";
      } else {
        query += " WHERE c.type = $1 AND (c.is_own IS NOT TRUE OR $1 = 'own')";
        params.push(type);
      }
    }
    query += ' ORDER BY c.is_own DESC, c.name_short ASC';
    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Получить специалистов конкретного подрядчика СМР
router.get('/contractors/:id/specialists', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT s.*,
        COALESCE(s.user_id, u.id) AS user_id,
        u.username AS user_username,
        u.role AS user_role,
        COALESCE(
          json_agg(json_build_object(
            'id', p.id,
            'number', p.number,
            'valid_until', p.valid_until,
            'contractor', p.contractor_name
          )) FILTER (WHERE p.id IS NOT NULL), '[]'
        ) AS active_poas
      FROM specialists s
      LEFT JOIN LATERAL (
        SELECT id, username, role
        FROM users
        WHERE id = s.user_id OR specialist_id = s.id
        ORDER BY (id = s.user_id) DESC, id ASC
        LIMIT 1
      ) u ON true
      LEFT JOIN powers_of_attorney p ON p.specialist_id = s.id AND (p.valid_until IS NULL OR p.valid_until >= CURRENT_DATE)
      WHERE s.contractor_id = $1
      GROUP BY s.id, u.id, u.username, u.role
      ORDER BY s.full_name ASC
    `, [req.params.id]);

    const { rows: unlinkedUsers } = await pool.query(
      'SELECT id, username, role, full_name FROM users WHERE specialist_id IS NULL ORDER BY id ASC'
    );

    const userRole = String(req.user?.role || '').toLowerCase();
    const canSeePassports = ['admin', 'director', 'manager'].includes(userRole);
    const enriched = rows.map(r => {
      const item = {
        ...r,
        active_poa_count: Array.isArray(r.active_poas) ? r.active_poas.length : 0,
        suggested_user: (!r.user_id && !r.user_username)
          ? findSuggestedUserForSpecialist(r.full_name, unlinkedUsers)
          : null
      };
      if (!canSeePassports) {
        if (item.passport_series_number) {
          item.passport_series_number = String(item.passport_series_number).replace(/\d(?=\d{2})/g, '*');
        }
        if (item.passport_raw) {
          item.passport_raw = 'Данные паспорта скрыты';
        }
        if (item.passport_issued_by) item.passport_issued_by = '***';
        if (item.passport_code) item.passport_code = '***';
      }
      return item;
    });

    res.json(enriched);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Непривязанные учётные записи пользователей (для привязки офисных/существующих ЛК в карточке подрядчика)
router.get('/contractors/:id/unlinked-users', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, username, role, full_name, contractor_id
      FROM users
      WHERE specialist_id IS NULL
      ORDER BY COALESCE(NULLIF(TRIM(full_name), ''), username) ASC
    `);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Добавить монтажника напрямую к подрядчику (или привязать существующего "покрасить")
router.post('/contractors/:id/specialists', authenticateToken, async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'director', 'manager', 'to_engineer'].includes(role)) {
    return res.status(403).json({ error: 'Недостаточно прав' });
  }
  try {
    const contractorId = parseInt(req.params.id);
    const {
      specialistId,
      fullName,
      phone,
      passportRaw,
      passportSeriesNumber,
      passportIssuedBy,
      passportIssueDate,
      passportCode,
      position,
      autoNumber,
      employmentType,
      actingBasis
    } = req.body;

    if (!fullName && !specialistId) {
      return res.status(400).json({ error: 'ФИО специалиста обязательно' });
    }

    if (req.body.createLogin) {
      const uname = String(req.body.username || '').trim();
      const rawPass = String(req.body.password || '');
      if (!uname) {
        return res.status(400).json({ error: 'Логин обязателен для создания учетной записи' });
      }
      if (!rawPass || rawPass.length < 6) {
        return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
      }
    } else if (req.body.username) {
      const rawPass = String(req.body.password || '');
      if (!rawPass || rawPass.length < 6) {
        return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
      }
    }

    // Получаем краткое имя подрядчика для поля organization
    const { rows: cRows } = await pool.query('SELECT name_short FROM contractors WHERE id = $1', [contractorId]);
    const contractorOrgName = cRows.length ? cRows[0].name_short : null;

    let targetId = specialistId ? parseInt(specialistId) : null;

    // Если ID не передан явно, ищем в базе по точному совпадению ФИО
    if (!targetId && fullName) {
      const trimmed = fullName.trim();
      const { rows: existRows } = await pool.query(
        'SELECT id FROM specialists WHERE LOWER(TRIM(full_name)) = LOWER($1) LIMIT 1',
        [trimmed]
      );
      if (existRows.length > 0) {
        targetId = existRows[0].id;
      }
    }

    let resultRow;
    if (targetId) {
      // Обновляем существующего специалиста ("красим" под нового подрядчика)
      const { rows } = await pool.query(`
        UPDATE specialists
        SET contractor_id = $1,
            organization = COALESCE($2, organization),
            full_name = COALESCE(NULLIF($3, ''), full_name),
            phone = COALESCE(NULLIF($4, ''), phone),
            passport_raw = COALESCE(NULLIF($5, ''), passport_raw),
            passport_series_number = COALESCE(NULLIF($6, ''), passport_series_number),
            passport_issued_by = COALESCE(NULLIF($7, ''), passport_issued_by),
            passport_issue_date = COALESCE(NULLIF($8, ''), passport_issue_date),
            passport_code = COALESCE(NULLIF($9, ''), passport_code),
            position = COALESCE(NULLIF($10, ''), position),
            auto_number = COALESCE(NULLIF($11, ''), auto_number),
            employment_type = COALESCE(NULLIF($12, ''), employment_type),
            acting_basis = COALESCE(NULLIF($13, ''), acting_basis)
        WHERE id = $14
        RETURNING *
      `, [
        contractorId,
        contractorOrgName,
        fullName ? fullName.trim() : null,
        phone || null,
        passportRaw || null,
        passportSeriesNumber || null,
        passportIssuedBy || null,
        passportIssueDate || null,
        passportCode || null,
        position || null,
        autoNumber || null,
        employmentType || null,
        actingBasis || null,
        targetId
      ]);
      resultRow = rows[0];
    } else {
      // Создаем новую запись специалиста в справочнике
      const { rows } = await pool.query(`
        INSERT INTO specialists (
          full_name, phone, passport_raw, passport_series_number, passport_issued_by,
          passport_issue_date, passport_code, position, contractor_id, organization,
          auto_number, employment_type, acting_basis
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        RETURNING *
      `, [
        fullName.trim(),
        phone || null,
        passportRaw || null,
        passportSeriesNumber || null,
        passportIssuedBy || null,
        passportIssueDate || null,
        passportCode || null,
        position || 'Монтажник СКС',
        contractorId,
        contractorOrgName,
        autoNumber || null,
        employmentType || 'subcontractor_worker',
        actingBasis || null
      ]);
      resultRow = rows[0];
    }

    if (resultRow && resultRow.id) {
      const targetName = (resultRow.full_name || '').trim();
      let uId = null;
      const { rows: bySpec } = await pool.query(
        `SELECT id FROM users WHERE specialist_id = $1 ORDER BY id ASC LIMIT 1`,
        [resultRow.id]
      );
      if (bySpec.length) {
        uId = bySpec[0].id;
      } else if (targetName) {
        const { rows: byName } = await pool.query(
          `SELECT id FROM users
           WHERE specialist_id IS NULL
             AND LOWER(TRIM(full_name)) = LOWER(TRIM($1))
             AND LOWER(role) NOT IN ('admin','director','manager','to_engineer','logistics','accountant','designer')
           LIMIT 2`,
          [targetName]
        );
        if (byName.length === 1) uId = byName[0].id;
      }
      if (uId) {
        await pool.query(`
          UPDATE users SET
            specialist_id = $1,
            contractor_id = COALESCE(contractor_id, $2),
            role = CASE WHEN role IN ('admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer') THEN role ELSE 'installer' END,
            phone = COALESCE(NULLIF($3, ''), phone),
            passport_series_number = COALESCE(NULLIF($4, ''), passport_series_number),
            passport_issued_by = COALESCE(NULLIF($5, ''), passport_issued_by),
            passport_code = COALESCE(NULLIF($6, ''), passport_code),
            full_name = COALESCE(NULLIF($7, ''), full_name)
          WHERE id = $8
        `, [
          resultRow.id,
          contractorId,
          resultRow.phone || null,
          resultRow.passport_series_number || null,
          resultRow.passport_issued_by || null,
          resultRow.passport_code || null,
          targetName,
          uId
        ]);
        await pool.query('UPDATE specialists SET user_id = $1 WHERE id = $2', [uId, resultRow.id]);
        invalidateUserCache(uId);
        resultRow.user_id = uId;
      }
    }

    // Создание или привязка логина в ЛК (если запрошено явно)
    if ((req.body.createLogin || req.body.username) && req.body.username) {
      const uname = String(req.body.username).trim();
      const rawPass = String(req.body.password || '');
      if (!rawPass || rawPass.length < 6) {
        return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
      }
      const specFinalId = resultRow.id;

      // Защита от создания дублирующей учётной записи ЛК для того же специалиста
      const { rows: linkedUsers } = await pool.query(
        `SELECT u.id, u.username
         FROM users u
         LEFT JOIN specialists s ON s.id = $1
         WHERE u.specialist_id = $1 OR u.id = s.user_id
         ORDER BY u.id ASC LIMIT 1`,
        [specFinalId]
      );
      if (linkedUsers.length > 0 && linkedUsers[0].username.toLowerCase() !== uname.toLowerCase()) {
        return res.status(409).json({
          error: `У специалиста уже есть учётная запись ЛК (логин: ${linkedUsers[0].username}). Используйте настройку существующего ЛК вместо создания дубля.`
        });
      }

      const hash = await bcrypt.hash(rawPass, 10);

      const { rows: existUsers } = await pool.query('SELECT id, specialist_id FROM users WHERE LOWER(TRIM(username)) = LOWER($1) LIMIT 1', [uname]);
      let uId;
      if (existUsers.length > 0) {
        if (!existUsers[0].specialist_id || Number(existUsers[0].specialist_id) !== Number(specFinalId)) {
          return res.status(409).json({ error: `Логин «${uname}» занят другой учётной записью` });
        }
        if (!['admin', 'director'].includes(role)) {
          return res.status(403).json({ error: 'Сброс пароля существующей учётной записи доступен только администратору или руководителю' });
        }
        uId = existUsers[0].id;
        await pool.query(
          'UPDATE users SET specialist_id = $1, contractor_id = COALESCE(contractor_id, $2), password_hash = $3 WHERE id = $4',
          [specFinalId, contractorId, hash, uId]
        );
        invalidateUserCache(uId);
      } else {
        const { rows: newU } = await pool.query(`
          INSERT INTO users (username, password_hash, role, full_name, phone, contractor_id, specialist_id)
          VALUES ($1, $2, 'installer', $3, $4, $5, $6)
          RETURNING id
        `, [uname, hash, (fullName ? fullName.trim() : null) || resultRow.full_name, phone || resultRow.phone, contractorId, specFinalId]);
        uId = newU[0].id;
      }
      await pool.query('UPDATE specialists SET user_id = $1 WHERE id = $2', [uId, specFinalId]);
      resultRow.user_id = uId;
      resultRow.user_username = uname;
      resultRow.created_user = { id: uId, username: uname };
    }

    res.json(resultRow);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Вспомогательная функция создания/настройки ЛК специалиста (переиспользуется админом и кабинетом подрядчика)
async function upsertSpecialistAccount(contractorId, specId, { username, password, role = 'installer', forceInstallerOnly = false, linkUserId = null } = {}) {
  const { rows: spRows } = await pool.query(
    'SELECT * FROM specialists WHERE id = $1 AND contractor_id = $2',
    [specId, contractorId]
  );
  if (!spRows.length) {
    const err = new Error('Специалист не найден у данного подрядчика');
    err.status = 404;
    throw err;
  }
  const specialist = spRows[0];

  // Привязка уже существующего аккаунта без изменения его роли и пароля
  if (linkUserId) {
    if (forceInstallerOnly) {
      const err = new Error('Недостаточно прав для привязки существующего системного аккаунта');
      err.status = 403;
      throw err;
    }
    const uid = parseInt(linkUserId, 10);
    const { rows: uRows } = await pool.query(
      'SELECT id, username, role, specialist_id, contractor_id FROM users WHERE id = $1 LIMIT 1',
      [uid]
    );
    if (!uRows.length) {
      const err = new Error('Выбранный пользователь не найден');
      err.status = 404;
      throw err;
    }
    const existingU = uRows[0];
    if (existingU.specialist_id && Number(existingU.specialist_id) !== Number(specId)) {
      const err = new Error(`Аккаунт «${existingU.username}» уже привязан к другому специалисту`);
      err.status = 409;
      throw err;
    }
    const { rows: updU } = await pool.query(
      `UPDATE users
       SET specialist_id = $1,
           contractor_id = COALESCE(contractor_id, $2)
       WHERE id = $3
       RETURNING id, username, role, contractor_id, specialist_id`,
      [specId, contractorId, uid]
    );
    await pool.query('UPDATE specialists SET user_id = $1 WHERE id = $2', [uid, specId]);
    return { ok: true, linked: true, user: updU[0] };
  }

  if (!username || !String(username).trim()) {
    const err = new Error('Необходимо указать имя пользователя (логин)');
    err.status = 400;
    throw err;
  }
  const cleanUsername = String(username).trim();
  const targetRole = forceInstallerOnly ? 'installer' : (role ? String(role).trim().toLowerCase() : 'installer');

  let targetUserId = specialist.user_id;
  if (!targetUserId) {
    const { rows: uBySpec } = await pool.query(
      'SELECT id FROM users WHERE specialist_id = $1 LIMIT 1',
      [specId]
    );
    if (uBySpec.length) targetUserId = uBySpec[0].id;
  }

  if (targetUserId) {
    const { rows: roleCheck } = await pool.query('SELECT role FROM users WHERE id = $1 LIMIT 1', [targetUserId]);
    const curRole = String(roleCheck[0]?.role || '').toLowerCase();
    if (forceInstallerOnly && curRole && !['installer', 'worker'].includes(curRole)) {
      const err = new Error('Нельзя изменять учётную запись с другой ролью');
      err.status = 403;
      throw err;
    }
    const preservedRole = OFFICE_PRESERVED_ROLES.has(curRole) ? curRole : targetRole;

    const { rows: dupRows } = await pool.query(
      'SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER($1) AND id <> $2',
      [cleanUsername, targetUserId]
    );
    if (dupRows.length) {
      const err = new Error('Пользователь с таким логином уже существует');
      err.status = 409;
      throw err;
    }

    let newPasswordHash = null;
    if (password && String(password).trim() !== '') {
      const rawPass = String(password).trim();
      if (rawPass.length < 6) {
        const err = new Error('Пароль должен содержать минимум 6 символов');
        err.status = 400;
        throw err;
      }
      newPasswordHash = await bcrypt.hash(rawPass, 10);
    }

    const { rows: updatedRows } = await pool.query(`
      UPDATE users SET
        username = $1,
        password_hash = COALESCE($2, password_hash),
        role = COALESCE($3, role),
        contractor_id = CASE WHEN role IN ('admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer') THEN COALESCE(contractor_id, $4) ELSE $4 END,
        specialist_id = $5,
        full_name = COALESCE(NULLIF(full_name, ''), $6),
        phone = COALESCE(NULLIF(phone, ''), $7),
        passport_series_number = COALESCE(NULLIF(passport_series_number, ''), $8),
        passport_issued_by = COALESCE(NULLIF(passport_issued_by, ''), $9)
      WHERE id = $10
      RETURNING id, username, role, contractor_id, specialist_id
    `, [
      cleanUsername,
      newPasswordHash,
      preservedRole,
      contractorId,
      specId,
      specialist.full_name || null,
      specialist.phone || null,
      specialist.passport_series_number || null,
      specialist.passport_issued_by || null,
      targetUserId
    ]);

    await pool.query('UPDATE specialists SET user_id = $1, contractor_id = $2 WHERE id = $3', [targetUserId, contractorId, specId]);
    return { ok: true, user: updatedRows[0] };
  }

  const { rows: dupRows } = await pool.query(
    'SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER($1)',
    [cleanUsername]
  );
  if (dupRows.length) {
    const err = new Error('Пользователь с таким логином уже существует');
    err.status = 409;
    throw err;
  }

  const rawPass = String(password || '').trim();
  if (!rawPass || rawPass.length < 6) {
    const err = new Error('Пароль обязателен и должен содержать минимум 6 символов');
    err.status = 400;
    throw err;
  }
  const hash = await bcrypt.hash(rawPass, 10);

  const { rows: newRows } = await pool.query(`
    INSERT INTO users (
      username, password_hash, role, full_name, phone, contractor_id, specialist_id,
      passport_series_number, passport_issued_by
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING id, username, role, contractor_id, specialist_id
  `, [
    cleanUsername,
    hash,
    targetRole,
    specialist.full_name || null,
    specialist.phone || null,
    contractorId,
    specId,
    specialist.passport_series_number || null,
    specialist.passport_issued_by || null
  ]);
  const newUser = newRows[0];

  await pool.query('UPDATE specialists SET user_id = $1, contractor_id = $2 WHERE id = $3', [newUser.id, contractorId, specId]);
  return { ok: true, user: newUser };
}

// Проверка прав и получение contractor_id текущего руководителя подрядчика строго из БД
async function resolveContractorAdminScope(req) {
  const { rows } = await pool.query(`
    SELECT u.id, u.role, u.contractor_id, c.name_short AS contractor_name, c.inn, c.phone
    FROM users u
    LEFT JOIN contractors c ON c.id = u.contractor_id
    WHERE u.id = $1
    LIMIT 1
  `, [req.user?.id]);
  const row = rows[0];
  if (!row || String(row.role || '').toLowerCase() !== 'contractor_admin') {
    const err = new Error('Доступ разрешён только для кабинета организации-подрядчика');
    err.status = 403;
    throw err;
  }
  if (!row.contractor_id) {
    const err = new Error('Учётная запись подрядчика не привязана к организации');
    err.status = 403;
    throw err;
  }
  return {
    userId: row.id,
    contractorId: parseInt(row.contractor_id, 10),
    contractorName: row.contractor_name || '',
    contractorInn: row.inn || '',
    contractorPhone: row.phone || ''
  };
}

// Управление учетной записью ЛК специалиста подрядчика (создание/сброс пароля/привязка)
router.post(
  ['/contractors/:contractorId/specialists/:specId/account', '/api/contractors/:contractorId/specialists/:specId/account'],
  authenticateToken,
  requireRole('admin', 'director', 'manager', 'to_engineer'),
  async (req, res) => {
    try {
      const contractorId = parseInt(req.params.contractorId, 10);
      const specId = parseInt(req.params.specId, 10);
      const result = await upsertSpecialistAccount(contractorId, specId, req.body || {});
      return res.json(result);
    } catch (e) {
      return res.status(e.status || 500).json({ error: e.message });
    }
  }
);

// Список учётных записей «Кабинет подрядчика» (contractor_admin) для карточки организации
router.get('/contractors/:id/org-accounts', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const contractorId = parseInt(req.params.id, 10);
    const { rows } = await pool.query(`
      SELECT id, username, role, full_name, phone, email, created_at
      FROM users
      WHERE contractor_id = $1 AND role = 'contractor_admin'
      ORDER BY id ASC
    `, [contractorId]);
    res.json(rows);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Создание или настройка ЛК «Кабинет подрядчика» (contractor_admin) для организации
router.post('/contractors/:id/org-account', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const contractorId = parseInt(req.params.id, 10);
    const { userId, username, password, fullName, phone } = req.body || {};
    if (!username || !String(username).trim()) {
      return res.status(400).json({ error: 'Логин обязателен' });
    }
    const cleanUsername = String(username).trim();

    const { rows: cRows } = await pool.query('SELECT id, name_short, director, phone FROM contractors WHERE id = $1 LIMIT 1', [contractorId]);
    if (!cRows.length) return res.status(404).json({ error: 'Организация не найдена' });
    const cObj = cRows[0];

    if (userId) {
      const uid = parseInt(userId, 10);
      const { rows: uRows } = await pool.query(
        `SELECT id FROM users WHERE id = $1 AND contractor_id = $2 AND role = 'contractor_admin' LIMIT 1`,
        [uid, contractorId]
      );
      if (!uRows.length) return res.status(404).json({ error: 'Учётная запись кабинета организации не найдена' });

      const { rows: dupRows } = await pool.query(
        'SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER($1) AND id <> $2 LIMIT 1',
        [cleanUsername, uid]
      );
      if (dupRows.length) return res.status(409).json({ error: `Логин «${cleanUsername}» уже занят` });

      let newHash = null;
      if (password && String(password).trim() !== '') {
        const rawPass = String(password).trim();
        if (rawPass.length < 6) return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
        newHash = await bcrypt.hash(rawPass, 10);
      }

      const { rows: updated } = await pool.query(`
        UPDATE users SET
          username = $1,
          password_hash = COALESCE($2, password_hash),
          full_name = COALESCE(NULLIF($3, ''), full_name),
          phone = COALESCE(NULLIF($4, ''), phone)
        WHERE id = $5
        RETURNING id, username, role, full_name, phone, contractor_id, specialist_id
      `, [cleanUsername, newHash, fullName ? String(fullName).trim() : null, phone ? String(phone).trim() : null, uid]);
      return res.json({ ok: true, user: updated[0] });
    }

    const { rows: dupRows } = await pool.query('SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER($1) LIMIT 1', [cleanUsername]);
    if (dupRows.length) return res.status(409).json({ error: `Логин «${cleanUsername}» уже занят` });

    const rawPass = String(password || '').trim();
    if (!rawPass || rawPass.length < 6) {
      return res.status(400).json({ error: 'Пароль обязателен и должен содержать минимум 6 символов' });
    }
    const hash = await bcrypt.hash(rawPass, 10);
    const effName = (fullName && String(fullName).trim()) || cObj.director || cObj.name_short;
    const effPhone = (phone && String(phone).trim()) || cObj.phone || null;

    const { rows: created } = await pool.query(`
      INSERT INTO users (username, password_hash, role, full_name, phone, contractor_id, specialist_id)
      VALUES ($1, $2, 'contractor_admin', $3, $4, $5, NULL)
      RETURNING id, username, role, full_name, phone, contractor_id, specialist_id
    `, [cleanUsername, hash, effName, effPhone, contractorId]);

    res.status(201).json({ ok: true, user: created[0] });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Получить подробную карточку конкретного контрагента
router.get('/contractors/:id', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT c.*,
        oc.vat_rate AS own_vat_rate, oc.tax_system AS own_tax_system, oc.code AS own_company_code,
        (SELECT COUNT(*) FROM specialists s WHERE s.contractor_id = c.id) AS specialists_count,
        (SELECT COUNT(*) FROM contractor_contracts cc WHERE cc.contractor_id = c.id) AS subcontracts_count
      FROM contractors c
      LEFT JOIN own_companies oc ON c.own_company_id = oc.id
      WHERE c.id = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Контрагент не найден' });
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Создать нового подрядчика/контрагента
router.post('/contractors', authenticateToken, async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'director', 'manager', 'to_engineer'].includes(role)) {
    return res.status(403).json({ error: 'Создание контрагентов доступно только Администратору, Руководителю и Менеджеру' });
  }
  try {
    const d = req.body;
    const { rows } = await pool.query(`
      INSERT INTO contractors (
        inn, kpp, ogrn, name_short, name_full, legal_form, address_legal, address_postal, director,
        signer_name, signer_position, acting_basis, bank_name, bik, account_corr, account_pay, phone, email, type,
        contract_number, contract_date, curator_name, curator_phone, curator_email, comment, is_own, tax_system
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9,
        $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
        $20, $21, $22, $23, $24, $25, $26, $27
      )
      RETURNING *
    `, [
      (d.inn && d.inn.trim()) ? d.inn.trim() : null, d.kpp || null, d.ogrn || null, d.name_short, d.name_full || null, d.legal_form || null,
      d.address_legal || null, d.address_postal || d.address_actual || null, d.director || null,
      d.signer_name || d.director || null, d.signer_position || 'Директор', d.acting_basis || 'Устава',
      d.bank_name || d.bank || null, d.bik || null, d.account_corr || d.ks || null, d.account_pay || d.rs || null, d.phone || null, d.email || null,
      d.type || 'subcontractor',
      d.contract_number || null, d.contract_date || null, d.curator_name || null, d.curator_phone || null, d.curator_email || null,
      d.comment || null, d.is_own === true || d.is_own === 'true',
      d.tax_system || d.taxSystem || 'usn'
    ]);
    if (rows[0]) {
      try {
        const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
        const dadataSet = Array.isArray(d._prov_dadata_fields) ? d._prov_dadata_fields : [];
        const overrides = {};
        for (const df of dadataSet) {
          overrides[String(df)] = { sourceType: 'dadata', sourceLabel: 'ФНС / DaData' };
        }
        await recordEntityFieldDiff(pool, {
          entityType: 'contractor',
          entityId: String(rows[0].id),
          prevObj: null,
          nextObj: rows[0],
          trackedKeys: CONTRACTOR_TRACKED_KEYS,
          actorId: req.user?.id || null,
          actorName,
          sourceType: 'manual',
          sourceLabel: 'Создание контрагента',
          fieldSourceOverrides: overrides
        });
      } catch (provErr) {
        console.warn('[PROVENANCE] POST /contractors warning:', provErr.message);
      }
    }
    res.json(rows[0]);
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Обновить данные подрядчика
router.put('/contractors/:id', authenticateToken, async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'director', 'manager', 'to_engineer'].includes(role)) {
    return res.status(403).json({ error: 'Редактирование контрагентов доступно только Администратору, Руководителю и Менеджеру' });
  }
  try {
    const d = req.body;
    const { rows: prevRows } = await pool.query('SELECT * FROM contractors WHERE id = $1', [req.params.id]);
    const prevContractor = prevRows[0] || null;
    const { rows: updRows } = await pool.query(`
      UPDATE contractors SET
        inn = COALESCE($2, inn),
        kpp = COALESCE($3, kpp),
        name_short = COALESCE($4, name_short),
        name_full = COALESCE($5, name_full),
        address_legal = COALESCE($6, address_legal),
        director = COALESCE($7, director),
        bank_name = COALESCE($8, bank_name),
        bik = COALESCE($9, bik),
        account_corr = COALESCE($10, account_corr),
        account_pay = COALESCE($11, account_pay),
        phone = COALESCE($12, phone),
        email = COALESCE($13, email),
        status = COALESCE($14, status),
        type = COALESCE($15, type),
        contract_number = COALESCE($16, contract_number),
        contract_date = COALESCE($17, contract_date),
        curator_name = COALESCE($18, curator_name),
        curator_phone = COALESCE($19, curator_phone),
        curator_email = COALESCE($20, curator_email),
        comment = COALESCE($21, comment),
        ogrn = COALESCE($22, ogrn),
        legal_form = COALESCE($23, legal_form),
        address_postal = COALESCE($24, address_postal),
        acting_basis = COALESCE($25, acting_basis),
        signer_name = COALESCE($26, signer_name),
        signer_position = COALESCE($27, signer_position),
        is_own = COALESCE($28, is_own),
        tax_system = COALESCE($29, tax_system),
        updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [
      req.params.id, d.inn, d.kpp, d.name_short, d.name_full, d.address_legal, d.director,
      d.bank_name, d.bik, d.account_corr, d.account_pay, d.phone, d.email, d.status, d.type,
      d.contract_number, d.contract_date, d.curator_name, d.curator_phone, d.curator_email, d.comment,
      d.ogrn, d.legal_form, d.address_postal, d.acting_basis, d.signer_name, d.signer_position,
      d.is_own != null ? (d.is_own === true || d.is_own === 'true') : null,
      d.tax_system || d.taxSystem || null
    ]);
    if (updRows[0]) {
      try {
        const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
        const dadataSet = Array.isArray(d._prov_dadata_fields) ? d._prov_dadata_fields : [];
        const overrides = {};
        for (const df of dadataSet) {
          overrides[String(df)] = { sourceType: 'dadata', sourceLabel: 'ФНС / DaData' };
        }
        await recordEntityFieldDiff(pool, {
          entityType: 'contractor',
          entityId: String(updRows[0].id),
          prevObj: prevContractor,
          nextObj: updRows[0],
          trackedKeys: CONTRACTOR_TRACKED_KEYS,
          actorId: req.user?.id || null,
          actorName,
          sourceType: 'manual',
          sourceLabel: 'Правка контрагента',
          fieldSourceOverrides: overrides
        });
      } catch (provErr) {
        console.warn('[PROVENANCE] PUT /contractors warning:', provErr.message);
      }
    }
    res.json({ success: true, contractor: updRows[0] || null });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Удалить подрядчика
router.delete('/contractors/:id', authenticateToken, async (req, res) => {
  const role = String(req.user.role || '').toLowerCase();
  if (!['admin', 'director'].includes(role)) {
    return res.status(403).json({ error: 'Удаление контрагентов доступно только Администратору и Руководителю' });
  }
  try {
    await pool.query('DELETE FROM contractors WHERE id = $1', [req.params.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// Запрос к DaData по ИНН компании (Party)
router.get('/dadata/party', authenticateToken, requireRole(...STAFF), async (req, res) => {
  const inn = req.query.inn;
  if (!inn || !process.env.DADATA_API_KEY) return res.json(null);

  try {
    const response = await fetch("https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": `Token ${process.env.DADATA_API_KEY}`
      },
      body: JSON.stringify({ query: inn, count: 1 })
    });

    if (!response.ok) throw new Error(await response.text());

    const result = await response.json();
    if (result && result.suggestions && result.suggestions[0]) {
      const s = result.suggestions[0].data;
      const opfType = (s.opf && s.opf.type) || '';
      const isIp = opfType === 'INDIVIDUAL' || s.inn?.length === 12;
      const legalForm = (s.opf && (s.opf.short || s.opf.type)) || (isIp ? 'ИП' : 'ООО');
      const directorName = s.management ? s.management.name : (isIp ? (s.name.full || result.suggestions[0].value) : '');
      const signerPos = s.management ? (s.management.post || 'Директор') : (isIp ? 'Индивидуальный предприниматель' : 'Директор');
      const actingBasis = isIp ? 'Свидетельства о гос. регистрации' : 'Устава';

      res.json({
        inn: s.inn,
        kpp: s.kpp || '',
        ogrn: s.ogrn || '',
        legal_form: legalForm,
        name_short: s.name.short_with_opf || s.name.short || result.suggestions[0].value,
        name_full: s.name.full_with_opf || s.name.full || '',
        address_legal: s.address ? s.address.value : '',
        address_postal: s.address ? s.address.value : '',
        director: directorName,
        signer_name: directorName,
        signer_position: signerPos,
        acting_basis: actingBasis
      });
    } else {
      res.json(null);
    }
  } catch (e) {
    console.error("DaData Party error:", e.message);
    res.json(null);
  }
});

// Запрос к DaData по БИК банка
router.get('/dadata/bank', authenticateToken, requireRole(...STAFF), async (req, res) => {
  const bik = req.query.bik;
  if (!bik || !process.env.DADATA_API_KEY) return res.json(null);

  try {
    const response = await fetch("https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": `Token ${process.env.DADATA_API_KEY}`
      },
      body: JSON.stringify({ query: bik, count: 1 })
    });

    if (!response.ok) throw new Error(await response.text());

    const result = await response.json();
    if (result && result.suggestions && result.suggestions[0]) {
      const s = result.suggestions[0].data;
      res.json({
        bank_name: result.suggestions[0].value,
        bik: s.bik,
        account_corr: s.correspondent_account || ''
      });
    } else {
      res.json(null);
    }
  } catch (e) {
    console.error("DaData Bank error:", e.message);
    res.json(null);
  }
});

// Живой поиск компаний по Названию или ИНН через DaData Suggestions
router.get('/dadata/suggest-party', authenticateToken, requireRole(...STAFF), async (req, res) => {
  const query = req.query.query;
  if (!query || query.trim().length < 3 || !process.env.DADATA_API_KEY) return res.json([]);

  try {
    const response = await fetch("https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/party", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "Authorization": `Token ${process.env.DADATA_API_KEY}`
      },
      body: JSON.stringify({ query: query, count: 5 })
    });

    if (!response.ok) throw new Error(await response.text());

    const result = await response.json();
    const suggestions = (result.suggestions || []).map(s => {
      const d = s.data || {};
      const opfType = (d.opf && d.opf.type) || '';
      const isIp = opfType === 'INDIVIDUAL' || d.inn?.length === 12;
      const legalForm = (d.opf && (d.opf.short || d.opf.type)) || (isIp ? 'ИП' : 'ООО');
      const directorName = d.management ? d.management.name : (isIp ? (d.name?.full || s.value) : '');
      const signerPos = d.management ? (d.management.post || 'Директор') : (isIp ? 'Индивидуальный предприниматель' : 'Директор');
      const actingBasis = isIp ? 'Свидетельства о гос. регистрации' : 'Устава';

      return {
        value: s.value,
        inn: d.inn || '',
        kpp: d.kpp || '',
        ogrn: d.ogrn || '',
        legal_form: legalForm,
        name_short: (d.name && (d.name.short_with_opf || d.name.short)) || s.value,
        name_full: (d.name && (d.name.full_with_opf || d.name.full)) || '',
        address_legal: d.address ? d.address.value : '',
        address_postal: d.address ? d.address.value : '',
        director: directorName,
        signer_name: directorName,
        signer_position: signerPos,
        acting_basis: actingBasis
      };
    });

    res.json(suggestions);
  } catch (e) {
    console.error("DaData Suggest Party error:", e.message);
    res.json([]);
  }
});

// Синхронизация контрагентов из реестра доверенностей через DaData
router.post('/contractors/sync-from-poa', authenticateToken, requireRole('admin', 'director'), async (req, res) => {
  try {
    const result = await syncContractorsFromPOA();
    res.json(result);
  } catch (e) {
    console.error("DaData Sync from POA error:", e.message);
    res.status(500).json({ error: e.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// ПОРТАЛ ОРГАНИЗАЦИИ-ПОДРЯДЧИКА (contractor_admin): «Мои монтажники» и назначения
// ─────────────────────────────────────────────────────────────────────────────

router.get('/contractor-portal/team', authenticateToken, requireRole('contractor_admin'), async (req, res) => {
  try {
    const scope = await resolveContractorAdminScope(req);
    const { rows } = await pool.query(`
      SELECT s.*,
        COALESCE(u.id, s.user_id) AS user_id,
        u.username AS user_username,
        u.role AS user_role,
        COALESCE(
          json_agg(json_build_object(
            'id', p.id,
            'number', p.number,
            'valid_until', p.valid_until,
            'contractor', p.contractor_name
          )) FILTER (WHERE p.id IS NOT NULL), '[]'
        ) AS active_poas
      FROM specialists s
      LEFT JOIN LATERAL (
        SELECT id, username, role
        FROM users
        WHERE specialist_id = s.id OR id = s.user_id
        ORDER BY (specialist_id = s.id) DESC, id ASC
        LIMIT 1
      ) u ON true
      LEFT JOIN powers_of_attorney p ON p.specialist_id = s.id AND (p.valid_until IS NULL OR p.valid_until >= CURRENT_DATE)
      WHERE s.contractor_id = $1
      GROUP BY s.id, u.id, u.username, u.role
      ORDER BY LOWER(TRIM(s.full_name)) ASC, s.id ASC
    `, [scope.contractorId]);

    res.json({
      contractor: {
        id: scope.contractorId,
        name_short: scope.contractorName,
        inn: scope.contractorInn,
        phone: scope.contractorPhone
      },
      specialists: rows
    });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

router.post('/contractor-portal/specialists', authenticateToken, requireRole('contractor_admin'), async (req, res) => {
  try {
    const scope = await resolveContractorAdminScope(req);
    const {
      fullName,
      phone,
      passportRaw,
      passportSeriesNumber,
      passportIssuedBy,
      passportIssueDate,
      passportCode,
      position,
      autoNumber,
      employmentType,
      actingBasis,
      createLogin,
      username,
      password
    } = req.body || {};

    if (!fullName || !String(fullName).trim()) {
      return res.status(400).json({ error: 'ФИО монтажника обязательно' });
    }
    const cleanFullName = String(fullName).trim();

    if (createLogin) {
      if (!username || !String(username).trim()) {
        return res.status(400).json({ error: 'Логин обязателен при создании ЛК' });
      }
      if (!password || String(password).trim().length < 6) {
        return res.status(400).json({ error: 'Пароль должен содержать минимум 6 символов' });
      }
      const { rows: dupU } = await pool.query('SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER($1) LIMIT 1', [String(username).trim()]);
      if (dupU.length) return res.status(409).json({ error: `Логин «${String(username).trim()}» уже занят` });
    }

    const { rows: existSpecs } = await pool.query(
      'SELECT id, contractor_id FROM specialists WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1)) LIMIT 1',
      [cleanFullName]
    );

    let specRow;
    if (existSpecs.length > 0) {
      const existing = existSpecs[0];
      if (existing.contractor_id && Number(existing.contractor_id) !== scope.contractorId) {
        return res.status(403).json({ error: 'Этот специалист закреплён за другой организацией. Обратитесь к администратору.' });
      }
      const { rows: upd } = await pool.query(`
        UPDATE specialists SET
          contractor_id = $1,
          organization = COALESCE($2, organization),
          phone = COALESCE(NULLIF($3, ''), phone),
          passport_raw = COALESCE(NULLIF($4, ''), passport_raw),
          passport_series_number = COALESCE(NULLIF($5, ''), passport_series_number),
          passport_issued_by = COALESCE(NULLIF($6, ''), passport_issued_by),
          passport_issue_date = COALESCE($7, passport_issue_date),
          passport_code = COALESCE(NULLIF($8, ''), passport_code),
          position = COALESCE(NULLIF($9, ''), position),
          auto_number = COALESCE(NULLIF($10, ''), auto_number),
          employment_type = COALESCE(NULLIF($11, ''), employment_type),
          acting_basis = COALESCE(NULLIF($12, ''), acting_basis)
        WHERE id = $13
        RETURNING *
      `, [
        scope.contractorId, scope.contractorName, phone || null, passportRaw || null, passportSeriesNumber || null,
        passportIssuedBy || null, passportIssueDate || null, passportCode || null,
        position || null, autoNumber || null, employmentType || null, actingBasis || null,
        existing.id
      ]);
      specRow = upd[0];
    } else {
      const { rows: ins } = await pool.query(`
        INSERT INTO specialists (
          full_name, phone, passport_raw, passport_series_number, passport_issued_by,
          passport_issue_date, passport_code, organization, position, contractor_id,
          auto_number, employment_type, acting_basis
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        RETURNING *
      `, [
        cleanFullName, phone || null, passportRaw || null, passportSeriesNumber || null, passportIssuedBy || null,
        passportIssueDate || null, passportCode || null, scope.contractorName, position || 'Монтажник СКС',
        scope.contractorId, autoNumber || null, employmentType || 'subcontractor_worker', actingBasis || null
      ]);
      specRow = ins[0];
    }

    if (createLogin) {
      const accRes = await upsertSpecialistAccount(scope.contractorId, specRow.id, {
        username,
        password,
        forceInstallerOnly: true
      });
      specRow.user_id = accRes.user.id;
      specRow.user_username = accRes.user.username;
      specRow.user_role = accRes.user.role;
      specRow.created_user = accRes.user;
    }

    res.status(201).json(specRow);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

router.post('/contractor-portal/specialists/:specId/account', authenticateToken, requireRole('contractor_admin'), async (req, res) => {
  try {
    const scope = await resolveContractorAdminScope(req);
    const specId = parseInt(req.params.specId, 10);
    const { rows: spCheck } = await pool.query('SELECT id, contractor_id FROM specialists WHERE id = $1 LIMIT 1', [specId]);
    if (!spCheck.length) return res.status(404).json({ error: 'Специалист не найден' });
    if (Number(spCheck[0].contractor_id) !== scope.contractorId) {
      return res.status(403).json({ error: 'Нельзя управлять доступом специалиста другой организации' });
    }
    if (req.body && req.body.linkUserId) {
      return res.status(403).json({ error: 'Привязка существующих системных аккаунтов доступна только офисной администрации' });
    }
    const result = await upsertSpecialistAccount(scope.contractorId, specId, {
      username: req.body?.username,
      password: req.body?.password,
      forceInstallerOnly: true
    });
    res.json(result);
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

router.patch('/contractor-portal/tasks/:taskId/assign-installer', authenticateToken, requireRole('contractor_admin'), async (req, res) => {
  try {
    const scope = await resolveContractorAdminScope(req);
    const { taskId } = req.params;
    const rawSpecId = req.body ? req.body.specialist_id : null;
    const specIdNum = (rawSpecId !== null && rawSpecId !== undefined && String(rawSpecId).trim() !== '')
      ? parseInt(rawSpecId, 10)
      : null;

    const { rows: tRows } = await pool.query(
      'SELECT id, contractor, contractor_id, work_type, deadline, in_order, assignment_status FROM tasks WHERE id = $1 LIMIT 1',
      [taskId]
    );
    if (!tRows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const task = tRows[0];

    const { rows: activeSubs } = await pool.query(
      `SELECT id, contractor_id, contractor_name
       FROM task_subcontracts
       WHERE task_id = $1 AND COALESCE(status, '') NOT IN ('cancelled', 'replaced')
       ORDER BY id ASC`,
      [taskId]
    );

    const contrNameL = scope.contractorName.trim().toLowerCase();
    const taskOwnedByOrg =
      Number(task.contractor_id) === scope.contractorId ||
      (contrNameL && String(task.contractor || '').trim().toLowerCase().includes(contrNameL)) ||
      activeSubs.some(s =>
        Number(s.contractor_id) === scope.contractorId ||
        (contrNameL && String(s.contractor_name || '').trim().toLowerCase().includes(contrNameL))
      );

    if (!taskOwnedByOrg) {
      return res.status(403).json({ error: 'Доступ запрещён: заявка не относится к вашей организации' });
    }

    let spec = null;
    if (specIdNum !== null) {
      const { rows: spRows } = await pool.query(
        'SELECT * FROM specialists WHERE id = $1 AND contractor_id = $2 LIMIT 1',
        [specIdNum, scope.contractorId]
      );
      if (!spRows.length) {
        return res.status(403).json({ error: 'Можно назначать только монтажников своей организации' });
      }
      spec = spRows[0];
    }

    const instFio = spec ? (spec.full_name || null) : null;
    const instPhone = spec ? (spec.phone || null) : null;
    const instPass = spec ? (spec.passport_raw || spec.passport_series_number || null) : null;
    const instAuto = spec ? (spec.auto_number || null) : null;

    const matchingSub = activeSubs.find(s =>
      Number(s.contractor_id) === scope.contractorId ||
      (contrNameL && String(s.contractor_name || '').trim().toLowerCase().includes(contrNameL))
    );

    let savedSub;
    if (matchingSub) {
      const { rows: updSub } = await pool.query(`
        UPDATE task_subcontracts
        SET contractor_id = COALESCE(contractor_id, $1),
            contractor_name = COALESCE(NULLIF(contractor_name, ''), $2),
            specialist_id = $3,
            installer_fio = $4,
            installer_phone = $5,
            installer_passport = $6,
            auto_number = $7,
            updated_at = NOW()
        WHERE id = $8
        RETURNING *
      `, [scope.contractorId, scope.contractorName, specIdNum, instFio, instPhone, instPass, instAuto, matchingSub.id]);
      savedSub = updSub[0];
    } else {
      const { rows: insSub } = await pool.query(`
        INSERT INTO task_subcontracts (
          task_id, contractor_id, contractor_name, work_type, status, deadline, ports_count,
          specialist_id, installer_fio, installer_phone, installer_passport, auto_number
        ) VALUES ($1, $2, $3, $4, 'assigned', $5, $6, $7, $8, $9, $10, $11)
        RETURNING *
      `, [
        taskId, scope.contractorId, scope.contractorName,
        task.work_type || 'Монтаж СКС', task.deadline || null,
        parseInt(task.in_order, 10) || 0,
        specIdNum, instFio, instPhone, instPass, instAuto
      ]);
      savedSub = insSub[0];
    }

    await pool.query(
      `UPDATE tasks
       SET assignment_status = CASE WHEN assignment_status = 'pending' OR assignment_status IS NULL THEN 'accepted' ELSE assignment_status END,
           updated_at = NOW()
       WHERE id = $1`,
      [taskId]
    );

    res.json({ success: true, subcontract: savedSub });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

// Справочник «Компания»: свои юрлица, доверенности, бригада и письма на допуск (с учётом области доступа)
router.get('/company-handbook', authenticateToken, async (req, res) => {
  try {
    const { rows: uRows } = await pool.query(`
      SELECT u.id, u.role, u.full_name, u.contractor_id, u.specialist_id,
             COALESCE(u.contractor_id, sp.contractor_id) AS resolved_contractor_id,
             COALESCE(u.specialist_id, sp.id) AS resolved_specialist_id
      FROM users u
      LEFT JOIN LATERAL (
        SELECT id, contractor_id
        FROM specialists
        WHERE id = u.specialist_id OR user_id = u.id
        ORDER BY (id = u.specialist_id) DESC, id ASC
        LIMIT 1
      ) sp ON true
      WHERE u.id = $1
      LIMIT 1
    `, [req.user?.id]);

    const dbUser = uRows[0] || req.user || {};
    const staff = isStaffRole(dbUser);
    const isContractorAdmin = String(dbUser.role || '').toLowerCase() === 'contractor_admin';
    const contractorId = dbUser.resolved_contractor_id ? Number(dbUser.resolved_contractor_id) : null;
    const specialistId = dbUser.resolved_specialist_id ? Number(dbUser.resolved_specialist_id) : null;
    const userId = dbUser.id ? Number(dbUser.id) : null;
    const fullName = String(dbUser.full_name || '').trim();

    const { rows: ownCompanies } = await pool.query(`
      SELECT * FROM own_companies
      ORDER BY is_default DESC, name_short ASC
    `);

    let contractor = null;
    if (!staff && contractorId) {
      const { rows: cRows } = await pool.query(
        'SELECT id, name_short, name_full, inn, kpp, phone, email, address_legal FROM contractors WHERE id = $1 LIMIT 1',
        [contractorId]
      );
      contractor = cRows[0] || null;
    }

    const specBaseSql = `
      SELECT s.*,
        COALESCE(u.id, s.user_id) AS user_id,
        u.username AS user_username,
        u.role AS user_role,
        COALESCE(
          json_agg(json_build_object(
            'id', p.id,
            'number', p.number,
            'valid_until', p.valid_until,
            'contractor', COALESCE(c.name_short, p.contractor_name)
          )) FILTER (WHERE p.id IS NOT NULL), '[]'
        ) AS active_poas
      FROM specialists s
      LEFT JOIN LATERAL (
        SELECT id, username, role
        FROM users
        WHERE specialist_id = s.id OR id = s.user_id
        ORDER BY (specialist_id = s.id) DESC, id ASC
        LIMIT 1
      ) u ON true
      LEFT JOIN powers_of_attorney p ON p.specialist_id = s.id AND (p.valid_until IS NULL OR p.valid_until >= CURRENT_DATE)
      LEFT JOIN contractors c ON c.id = p.contractor_id
    `;
    let rawSpecs = [];
    if (staff) {
      const { rows } = await pool.query(`${specBaseSql} GROUP BY s.id, u.id, u.username, u.role ORDER BY s.full_name ASC LIMIT 200`);
      rawSpecs = rows;
    } else if (contractorId) {
      const { rows } = await pool.query(`${specBaseSql} WHERE s.contractor_id = $1 GROUP BY s.id, u.id, u.username, u.role ORDER BY s.full_name ASC`, [contractorId]);
      rawSpecs = rows;
    } else if (specialistId || userId) {
      const { rows } = await pool.query(`${specBaseSql} WHERE ($1::int IS NOT NULL AND s.id = $1::int) OR ($2::int IS NOT NULL AND s.user_id = $2::int) GROUP BY s.id, u.id, u.username, u.role ORDER BY s.full_name ASC`, [specialistId, userId]);
      rawSpecs = rows;
    }
    const specialists = rawSpecs.map(({ user_username, ...rest }) => (
      (staff || isContractorAdmin) ? { ...rest, user_username } : rest
    ));

    const poaBaseSql = `
      SELECT p.*,
        s.full_name AS specialist_name,
        s.phone AS specialist_phone,
        s.contractor_id AS specialist_contractor_id,
        c.name_short AS supplier_contractor_name,
        CASE
          WHEN p.valid_until IS NOT NULL AND p.valid_until < CURRENT_DATE THEN 'expired'
          WHEN p.valid_until IS NOT NULL AND p.valid_until <= CURRENT_DATE + INTERVAL '30 days' THEN 'expiring'
          ELSE 'active'
        END AS computed_status
      FROM powers_of_attorney p
      LEFT JOIN specialists s ON s.id = p.specialist_id
      LEFT JOIN contractors c ON c.id = p.contractor_id
    `;
    let poas = [];
    if (staff) {
      const { rows } = await pool.query(`${poaBaseSql} ORDER BY p.valid_until DESC NULLS LAST, p.id DESC LIMIT 200`);
      poas = rows;
    } else {
      const { rows } = await pool.query(`
        ${poaBaseSql}
        WHERE (
          ($1::int IS NOT NULL AND (s.contractor_id = $1::int OR p.contractor_id = $1::int))
          OR ($2::int IS NOT NULL AND p.specialist_id = $2::int)
          OR ($3::int IS NOT NULL AND s.user_id = $3::int)
          OR ($4::text <> '' AND LOWER(TRIM(COALESCE(p.person_name, ''))) = LOWER($4::text))
        )
        ORDER BY p.valid_until DESC NULLS LAST, p.id DESC
      `, [contractorId, specialistId, userId, fullName]);
      poas = rows;
    }

    const taskAccessPredicate = `
      t.id IS NOT NULL
      AND (
        ($1::int IS NOT NULL AND t.contractor_id = $1::int)
        OR ($3::text <> '' AND LOWER(TRIM(COALESCE(t.assignee, ''))) = LOWER($3::text))
        OR EXISTS (
          SELECT 1 FROM task_subcontracts ts
          WHERE ts.task_id = t.id
            AND (
              ($1::int IS NOT NULL AND ts.contractor_id = $1::int)
              OR ($4::int IS NOT NULL AND ts.specialist_id = $4::int)
              OR ($2::int IS NOT NULL AND ts.specialist_id IN (SELECT id FROM specialists WHERE user_id = $2::int))
            )
        )
      )
    `;
    const accessParams = [contractorId, userId, fullName, specialistId];

    const docQuerySql = `
      SELECT 'document' AS source, d.id, d.task_id, d.doc_type, d.title, d.doc_date, d.created_at,
             t.address AS task_address
      FROM task_documents d
      LEFT JOIN tasks t ON t.id = d.task_id
      WHERE d.doc_type IN ('permit_letter', 'access_order', 'work_permit')
      ${staff ? '' : `AND ${taskAccessPredicate}`}
      ORDER BY d.created_at DESC NULLS LAST, d.id DESC
      LIMIT 100
    `;
    const attQuerySql = `
      SELECT 'attachment' AS source, a.id, a.task_id,
             COALESCE(NULLIF(a.type, ''), 'permit_letter') AS doc_type,
             COALESCE(NULLIF(a.original_name, ''), NULLIF(a.comment, ''), 'Письмо на допуск') AS title,
             a.created_at::date AS doc_date,
             a.created_at,
             t.address AS task_address
      FROM task_attachments a
      LEFT JOIN tasks t ON t.id = a.task_id
      WHERE (
        a.type IN ('permit_letter', 'access_letter', 'work_permit')
        OR LOWER(COALESCE(a.original_name, '')) LIKE '%допуск%'
        OR LOWER(COALESCE(a.comment, '')) LIKE '%допуск%'
      )
      ${staff ? '' : `AND ${taskAccessPredicate}`}
      ORDER BY a.created_at DESC NULLS LAST, a.id DESC
      LIMIT 100
    `;

    const [{ rows: permitDocs }, { rows: permitAtts }] = await Promise.all([
      pool.query(docQuerySql, staff ? [] : accessParams),
      pool.query(attQuerySql, staff ? [] : accessParams)
    ]);

    const permitLetters = [...permitDocs, ...permitAtts]
      .sort((a, b) => new Date(b.created_at || b.doc_date || 0) - new Date(a.created_at || a.doc_date || 0))
      .slice(0, 100);

    res.json({ ownCompanies, contractor, specialists, poas, permitLetters });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message });
  }
});

export default router;
