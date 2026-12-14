import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pool } from '../config/db.js';
import { sendError } from '../utils/sendError.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { STAFF, MGR } from '../config/roles.js';
import { uploadAttachment } from '../middleware/upload.js';
import {
  runFullImport,
  importSpecialistsFromFile,
  importPowersOfAttorneyFromXlsx,
  syncContractorsFromPOA,
  execPython,
  generateAccessLetterDocxPureJs
} from '../services/directoriesImporter.js';
import { findSuggestedUserForSpecialist } from '../services/helpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../');
const UPLOADS_DIR = path.join(ROOT_DIR, 'uploads');

const router = express.Router();

// GET /api/specialists - List specialists with POA summary
router.get('/specialists', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : '';
    const contractorId = req.query.contractorId ? parseInt(req.query.contractorId) : null;
    const onlyWithPassport = req.query.withPassport === 'true';

    let query = `
      SELECT
        s.*,
        c.name_short AS contractor_name,
        COALESCE(s.user_id, u.id) AS user_id,
        u.username AS user_username,
        u.role AS user_role,
        COALESCE(poa.active_poa_count, 0) AS active_poa_count,
        COALESCE(poa.active_poas, '[]'::jsonb) AS active_poas
      FROM specialists s
      LEFT JOIN contractors c ON c.id = s.contractor_id
      LEFT JOIN LATERAL (
        SELECT id, username, role
        FROM users
        WHERE id = s.user_id OR specialist_id = s.id
        ORDER BY (id = s.user_id) DESC, id ASC
        LIMIT 1
      ) u ON true
      LEFT JOIN (
        SELECT
          specialist_id,
          COUNT(*) FILTER (WHERE status = 'active' OR (valid_until >= CURRENT_DATE)) AS active_poa_count,
          jsonb_agg(
            jsonb_build_object(
              'number', number,
              'valid_until', valid_until,
              'contractor', contractor_name,
              'status', status
            ) ORDER BY valid_until DESC
          ) AS active_poas
        FROM powers_of_attorney
        WHERE specialist_id IS NOT NULL
        GROUP BY specialist_id
      ) poa ON poa.specialist_id = s.id
      WHERE 1=1
    `;
    const params = [];

    if (q) {
      params.push(`%${q}%`);
      query += ` AND (LOWER(s.full_name) LIKE $${params.length} OR LOWER(COALESCE(s.phone, '')) LIKE $${params.length} OR LOWER(COALESCE(s.passport_raw, '')) LIKE $${params.length})`;
    }

    if (contractorId) {
      params.push(contractorId);
      query += ` AND s.contractor_id = $${params.length}`;
    }

    if (onlyWithPassport) {
      query += ` AND (s.passport_raw IS NOT NULL AND s.passport_raw <> '')`;
    }

    query += ` ORDER BY LOWER(TRIM(s.full_name)) ASC, s.id ASC`;

    if (req.query.limit) {
      params.push(parseInt(req.query.limit));
      query += ` LIMIT $${params.length}`;
    }

    const { rows } = await pool.query(query, params);

    const { rows: unlinkedUsers } = await pool.query(
      'SELECT id, username, role, full_name FROM users WHERE specialist_id IS NULL ORDER BY id ASC'
    );

    // Защита персональных данных: маскируем паспортные данные для не-административных ролей
    const role = String(req.user?.role || '').toLowerCase();
    const canSeePassports = ['admin', 'director', 'manager'].includes(role);
    for (const s of rows) {
      if (!s.user_id && !s.user_username) {
        s.suggested_user = findSuggestedUserForSpecialist(s.full_name, unlinkedUsers);
      } else {
        s.suggested_user = null;
      }
      if (!canSeePassports) {
        if (s.passport_series_number) {
          s.passport_series_number = s.passport_series_number.replace(/\d(?=\d{2})/g, '*');
        }
        if (s.passport_raw) {
          s.passport_raw = 'Данные паспорта скрыты';
        }
        if (s.passport_issued_by) s.passport_issued_by = '***';
        if (s.passport_code) s.passport_code = '***';
      }
    }

    res.json(rows);
  } catch (e) {
    sendError(res, e);
  }
});

// POST /api/specialists - Create or update specialist (avoiding duplicates)
router.post('/specialists', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics'), async (req, res) => {
  try {
    const full_name = req.body.full_name || req.body.fullName;
    const phone = req.body.phone;
    const passport_series_number = req.body.passport_series_number || req.body.passportSeriesNumber;
    const passport_issued_by = req.body.passport_issued_by || req.body.passportIssuedBy;
    const passport_issue_date = req.body.passport_issue_date || req.body.passportIssueDate;
    const passport_code = req.body.passport_code || req.body.passportCode;
    const passport_raw = req.body.passport_raw || req.body.passportRaw;
    const auto_number = req.body.auto_number || req.body.autoNumber;
    const organization = req.body.organization;
    const position = req.body.position;
    const contractor_id = req.body.contractor_id || req.body.contractorId;
    const employment_type = req.body.employment_type || req.body.employmentType;
    const acting_basis = req.body.acting_basis || req.body.actingBasis;
    const specialist_id = req.body.specialist_id || req.body.specialistId;
    const specialistId = req.body.specialistId;

    if (!full_name || !full_name.trim()) {
      return res.status(400).json({ error: 'ФИО специалиста обязательно' });
    }

    let targetId = specialist_id || specialistId ? parseInt(specialist_id || specialistId) : null;
    if (!targetId) {
      const { rows: existingRows } = await pool.query(
        'SELECT id FROM specialists WHERE LOWER(TRIM(full_name)) = LOWER($1) LIMIT 1',
        [full_name.trim()]
      );
      if (existingRows.length > 0) {
        targetId = existingRows[0].id;
      }
    }

    if (targetId) {
      const { rows } = await pool.query(
        `UPDATE specialists SET
          full_name = COALESCE(NULLIF($1, ''), full_name),
          phone = COALESCE(NULLIF($2, ''), phone),
          passport_series_number = COALESCE(NULLIF($3, ''), passport_series_number),
          passport_issued_by = COALESCE(NULLIF($4, ''), passport_issued_by),
          passport_issue_date = COALESCE(NULLIF($5, ''), passport_issue_date),
          passport_code = COALESCE(NULLIF($6, ''), passport_code),
          passport_raw = COALESCE(NULLIF($7, ''), passport_raw),
          organization = COALESCE(NULLIF($8, ''), organization),
          position = COALESCE(NULLIF($9, ''), position),
          contractor_id = COALESCE($10, contractor_id),
          auto_number = COALESCE(NULLIF($11, ''), auto_number),
          employment_type = COALESCE(NULLIF($12, ''), employment_type),
          acting_basis = COALESCE(NULLIF($13, ''), acting_basis)
        WHERE id = $14
        RETURNING *`,
        [
          full_name.trim(),
          phone || null,
          passport_series_number || null,
          passport_issued_by || null,
          passport_issue_date || null,
          passport_code || null,
          passport_raw || null,
          organization || null,
          position || null,
          contractor_id ? parseInt(contractor_id) : null,
          auto_number || null,
          employment_type || null,
          acting_basis || null,
          targetId
        ]
      );
      if (rows.length) await syncSpecialistToUser(rows[0]);
      return res.json(rows[0]);
    }

    let finalOrg = organization;
    if (!finalOrg && contractor_id) {
      const cRes = await pool.query('SELECT name_short FROM contractors WHERE id = $1', [contractor_id]);
      if (cRes.rows.length) finalOrg = cRes.rows[0].name_short;
    }
    if (!finalOrg) finalOrg = null;

    const { rows } = await pool.query(
      `INSERT INTO specialists
       (full_name, phone, passport_series_number, passport_issued_by, passport_issue_date, passport_code, passport_raw, organization, position, contractor_id, auto_number, employment_type, acting_basis)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        full_name.trim(),
        phone || null,
        passport_series_number || null,
        passport_issued_by || null,
        passport_issue_date || null,
        passport_code || null,
        passport_raw || null,
        finalOrg,
        position || 'Монтажник СКС',
        contractor_id || null,
        auto_number || null,
        employment_type || 'subcontractor_worker',
        acting_basis || null
      ]
    );
    if (rows.length) await syncSpecialistToUser(rows[0]);
    res.status(201).json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

// Helper for two-way sync Specialist -> User
async function syncSpecialistToUser(spec) {
  if (!spec || !spec.id) return;
  const targetName = (spec.full_name || '').trim();
  if (!targetName) return;

  try {
    const { rows: uRows } = await pool.query(`
      SELECT id FROM users
      WHERE specialist_id = $1 OR (specialist_id IS NULL AND LOWER(TRIM(full_name)) = LOWER(TRIM($2)))
      ORDER BY id ASC LIMIT 1
    `, [spec.id, targetName]);

    if (uRows.length) {
      const uId = uRows[0].id;
      await pool.query(`
        UPDATE users SET
          specialist_id = $1,
          full_name = COALESCE(NULLIF($2, ''), full_name),
          phone = COALESCE(NULLIF($3, ''), phone),
          contractor_id = COALESCE($4, contractor_id),
          passport_series_number = COALESCE(NULLIF($5, ''), passport_series_number),
          passport_issued_by = COALESCE(NULLIF($6, ''), passport_issued_by),
          passport_code = COALESCE(NULLIF($7, ''), passport_code)
        WHERE id = $8
      `, [
        spec.id,
        spec.full_name,
        spec.phone || null,
        spec.contractor_id || null,
        spec.passport_series_number || null,
        spec.passport_issued_by || null,
        spec.passport_code || null,
        uId
      ]);

      await pool.query('UPDATE specialists SET user_id = $1 WHERE id = $2', [uId, spec.id]);
    }
  } catch (err) {
    console.error('Error in syncSpecialistToUser:', err.message);
  }
}

// PUT /api/specialists/:id - Update specialist
router.put('/specialists/:id', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const full_name = req.body.full_name || req.body.fullName;
    const phone = req.body.phone;
    const passport_series_number = req.body.passport_series_number || req.body.passportSeriesNumber;
    const passport_issued_by = req.body.passport_issued_by || req.body.passportIssuedBy;
    const passport_issue_date = req.body.passport_issue_date || req.body.passportIssueDate;
    const passport_code = req.body.passport_code || req.body.passportCode;
    const passport_raw = req.body.passport_raw || req.body.passportRaw;
    const auto_number = req.body.auto_number || req.body.autoNumber;
    const organization = req.body.organization;
    const position = req.body.position;
    const contractor_id = req.body.contractor_id || req.body.contractorId;
    const employment_type = req.body.employment_type || req.body.employmentType;
    const acting_basis = req.body.acting_basis || req.body.actingBasis;

    const { rows } = await pool.query(
      `UPDATE specialists
       SET full_name = COALESCE($1, full_name),
           phone = COALESCE($2, phone),
           passport_series_number = COALESCE($3, passport_series_number),
           passport_issued_by = COALESCE($4, passport_issued_by),
           passport_issue_date = COALESCE($5, passport_issue_date),
           passport_code = COALESCE($6, passport_code),
           passport_raw = COALESCE($7, passport_raw),
           organization = COALESCE($8, organization),
           position = COALESCE($9, position),
           contractor_id = COALESCE($10, contractor_id),
           auto_number = COALESCE($11, auto_number),
           employment_type = COALESCE($12, employment_type),
           acting_basis = COALESCE($13, acting_basis)
       WHERE id = $14
       RETURNING *`,
      [
        full_name ? full_name.trim() : null,
        phone || null,
        passport_series_number || null,
        passport_issued_by || null,
        passport_issue_date || null,
        passport_code || null,
        passport_raw || null,
        organization || null,
        position || null,
        contractor_id || null,
        auto_number !== undefined ? (auto_number || null) : null,
        employment_type || null,
        acting_basis || null,
        id
      ]
    );

    if (rows.length === 0) return res.status(404).json({ error: 'Специалист не найден' });
    await syncSpecialistToUser(rows[0]);
    res.json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

// DELETE /api/specialists/:id - Delete specialist
router.delete('/specialists/:id', authenticateToken, requireRole('admin', 'director'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await pool.query('DELETE FROM specialists WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (e) {
    sendError(res, e);
  }
});

// GET /api/powers-of-attorney - List powers of attorney
router.get('/powers-of-attorney', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const status = req.query.status || 'all'; // all, active, expiring, expired
    const q = req.query.q ? String(req.query.q).trim().toLowerCase() : '';
    const specialistId = req.query.specialistId ? parseInt(req.query.specialistId) : null;
    const contractorId = req.query.contractorId ? parseInt(req.query.contractorId) : null;

    let query = `
      SELECT
        p.*,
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
      WHERE 1=1
    `;
    const params = [];

    if (specialistId) {
      params.push(specialistId);
      query += ` AND p.specialist_id = $${params.length}`;
    }

    if (contractorId) {
      params.push(contractorId);
      query += ` AND (p.contractor_id = $${params.length} OR p.specialist_id IN (SELECT id FROM specialists WHERE contractor_id = $${params.length}))`;
    }

    if (q) {
      params.push(`%${q}%`);
      query += ` AND (LOWER(p.number) LIKE $${params.length} OR LOWER(p.person_name) LIKE $${params.length} OR LOWER(COALESCE(p.contractor_name, '')) LIKE $${params.length})`;
    }

    if (status === 'active') {
      query += ` AND (p.valid_until IS NULL OR p.valid_until >= CURRENT_DATE)`;
    } else if (status === 'expiring') {
      query += ` AND (p.valid_until >= CURRENT_DATE AND p.valid_until <= CURRENT_DATE + INTERVAL '30 days')`;
    } else if (status === 'expired') {
      query += ` AND (p.valid_until < CURRENT_DATE)`;
    }

    query += ` ORDER BY p.valid_until DESC NULLS LAST, p.issue_date DESC NULLS LAST`;

    const { rows } = await pool.query(query, params);
    res.json(rows);
  } catch (e) {
    sendError(res, e);
  }
});

// POST /api/powers-of-attorney/parse-file - Parse uploaded PDF/scan of POA (form M-2)
router.post('/powers-of-attorney/parse-file', authenticateToken, requireRole(...MGR, 'logistics'), uploadAttachment.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Файл не прикреплен' });
  }

  const uploadedPath = req.file.path;
  const fileUrl = `/uploads/${req.file.filename}`;

  try {
    const scriptPath = path.join(ROOT_DIR, 'server', 'scripts', 'parse_poa.py');
    execPython(scriptPath, [uploadedPath], async (err, stdout, stderr) => {
      if (err) {
        console.error('[POA Parse] Python error:', err, stderr);
        return res.status(500).json({ error: 'Не удалось распознать документ доверенности: ' + (stderr || err.message) });
      }

      let parsed = {};
      try {
        parsed = JSON.parse(stdout.trim());
      } catch (jsonErr) {
        console.error('[POA Parse] JSON parse error:', jsonErr, stdout);
        return res.status(500).json({ error: 'Ошибка формата данных при распознавании' });
      }

      // Дополнительно сопоставляем специалиста, организацию и контрагента в БД
      if (parsed.person_name) {
        const sRes = await pool.query('SELECT * FROM specialists WHERE full_name ILIKE $1 LIMIT 1', [`%${parsed.person_name.trim()}%`]);
        if (sRes.rows.length) {
          parsed.specialist_id = sRes.rows[0].id;
          if (!parsed.passport_series && sRes.rows[0].passport_series_number) {
            parsed.passport_series = sRes.rows[0].passport_series_number;
          }
        }
      }

      if (parsed.organization) {
        const orgClean = parsed.organization.replace(/["'«»]/g, '').trim();
        const oRes = await pool.query('SELECT * FROM own_companies WHERE name_short ILIKE $1 OR name_full ILIKE $1 OR code ILIKE $1 LIMIT 1', [`%${orgClean}%`]);
        if (oRes.rows.length) {
          parsed.organization = oRes.rows[0].name_short;
          parsed.own_company_id = oRes.rows[0].id;
        }
      }

      if (parsed.contractor_name) {
        const cClean = parsed.contractor_name.replace(/["'«»]/g, '').trim();
        const cRes = await pool.query('SELECT * FROM contractors WHERE name_short ILIKE $1 OR name_full ILIKE $1 LIMIT 1', [`%${cClean}%`]);
        if (cRes.rows.length) {
          parsed.contractor_id = cRes.rows[0].id;
        }
      }

      res.json({
        ok: true,
        data: parsed,
        file_url: fileUrl,
        filename: req.file.originalname
      });
    });
  } catch (e) {
    console.error('[POA Parse] Server error:', e);
    sendError(res, e);
  }
});

// POST /api/powers-of-attorney - Create power of attorney
router.post('/powers-of-attorney', authenticateToken, requireRole(...MGR, 'logistics'), async (req, res) => {
  try {
    const {
      number,
      issue_date,
      valid_until,
      person_name,
      specialist_id,
      contractor_id,
      contractor_name,
      organization,
      scan_url,
      document_id
    } = req.body;

    if (!number || !person_name) {
      return res.status(400).json({ error: 'Номер и подотчетное лицо обязательны' });
    }

    let status = 'active';
    if (valid_until) {
      const today = new Date().toISOString().slice(0, 10);
      if (valid_until < today) status = 'expired';
      else {
        const dDiff = (new Date(valid_until) - new Date(today)) / (1000 * 60 * 60 * 24);
        if (dDiff <= 30) status = 'expiring';
      }
    }

    // Защита: организация доверителя (наше юрлицо) не должна перезаписывать организацию специалиста
    let effectiveSpecialistId = specialist_id ? parseInt(specialist_id, 10) : null;
    if (!effectiveSpecialistId && person_name) {
      const spCheck = await pool.query('SELECT id, organization, contractor_id FROM specialists WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1)) LIMIT 1', [person_name.trim()]);
      if (spCheck.rows.length) {
        effectiveSpecialistId = spCheck.rows[0].id;
      }
    }

    let effectiveContractorId = contractor_id ? parseInt(contractor_id, 10) : null;
    if (!effectiveContractorId && contractor_name && String(contractor_name).trim()) {
      const cCheck = await pool.query(
        'SELECT id FROM contractors WHERE LOWER(TRIM(name_short)) = LOWER(TRIM($1)) OR LOWER(TRIM(name_full)) = LOWER(TRIM($1)) LIMIT 1',
        [String(contractor_name).trim()]
      );
      if (cCheck.rows.length) {
        effectiveContractorId = cCheck.rows[0].id;
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO powers_of_attorney
       (number, issue_date, valid_until, person_name, specialist_id, contractor_id, contractor_name, organization, status, scan_url, document_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        number.trim(),
        issue_date || null,
        valid_until || null,
        person_name.trim(),
        effectiveSpecialistId || null,
        effectiveContractorId || null,
        contractor_name || null,
        organization || null,
        status,
        scan_url || null,
        document_id || null
      ]
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

// PUT /api/powers-of-attorney/:id - Update power of attorney
router.put('/powers-of-attorney/:id', authenticateToken, requireRole(...MGR, 'logistics'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    const {
      number,
      issue_date,
      valid_until,
      person_name,
      specialist_id,
      contractor_id,
      contractor_name,
      organization,
      scan_url,
      document_id
    } = req.body;

    let status = 'active';
    if (valid_until) {
      const today = new Date().toISOString().slice(0, 10);
      if (valid_until < today) status = 'expired';
      else {
        const dDiff = (new Date(valid_until) - new Date(today)) / (1000 * 60 * 60 * 24);
        if (dDiff <= 30) status = 'expiring';
      }
    }

    let effectiveSpecialistId = specialist_id ? parseInt(specialist_id, 10) : null;
    if (!effectiveSpecialistId && person_name) {
      const spCheck = await pool.query('SELECT id FROM specialists WHERE LOWER(TRIM(full_name)) = LOWER(TRIM($1)) LIMIT 1', [person_name.trim()]);
      if (spCheck.rows.length) {
        effectiveSpecialistId = spCheck.rows[0].id;
      }
    }

    let effectiveContractorId = contractor_id ? parseInt(contractor_id, 10) : null;
    if (!effectiveContractorId && contractor_name && String(contractor_name).trim()) {
      const cCheck = await pool.query(
        'SELECT id FROM contractors WHERE LOWER(TRIM(name_short)) = LOWER(TRIM($1)) OR LOWER(TRIM(name_full)) = LOWER(TRIM($1)) LIMIT 1',
        [String(contractor_name).trim()]
      );
      if (cCheck.rows.length) {
        effectiveContractorId = cCheck.rows[0].id;
      }
    }

    const { rows } = await pool.query(
      `UPDATE powers_of_attorney
       SET number = COALESCE($1, number),
           issue_date = $2,
           valid_until = $3,
           person_name = COALESCE($4, person_name),
           specialist_id = $5,
           contractor_id = COALESCE($6, contractor_id),
           contractor_name = $7,
           organization = COALESCE($8, organization),
           status = $9,
           scan_url = COALESCE($10, scan_url),
           document_id = COALESCE($11, document_id)
       WHERE id = $12
       RETURNING *`,
      [
        number ? number.trim() : null,
        issue_date || null,
        valid_until || null,
        person_name ? person_name.trim() : null,
        effectiveSpecialistId || null,
        effectiveContractorId || null,
        contractor_name || null,
        organization || null,
        status,
        scan_url || null,
        document_id || null,
        id
      ]
    );

    if (rows.length === 0) return res.status(404).json({ error: 'Доверенность не найдена' });
    res.json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

// DELETE /api/powers-of-attorney/:id - Delete power of attorney
router.delete('/powers-of-attorney/:id', authenticateToken, requireRole('admin', 'director', 'manager'), async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    await pool.query('DELETE FROM powers_of_attorney WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (e) {
    sendError(res, e);
  }
});

// POST /api/tasks/:id/access-letter - Generate DOCX access letter
router.post('/tasks/:id/access-letter', authenticateToken, requireRole(...MGR, 'logistics'), async (req, res) => {
  try {
    const taskId = req.params.id;
    const { specialistIds, contractorName, responsibleInfo, customTaskInfo } = req.body;

    if (!Array.isArray(specialistIds) || specialistIds.length === 0) {
      return res.status(400).json({ error: 'Выберите хотя бы одного специалиста для допуска' });
    }

    // Get task details
    const taskRes = await pool.query(
      'SELECT id, address, gosb, vsp, customer, contact FROM tasks WHERE id = $1 LIMIT 1',
      [taskId]
    );
    const task = taskRes.rows[0] || { id: taskId };

    // Get specialists details
    const specsRes = await pool.query(
      'SELECT * FROM specialists WHERE id = ANY($1::int[]) ORDER BY id ASC',
      [specialistIds]
    );
    const specialists = specsRes.rows;

    const tplCustom = path.join(UPLOADS_DIR, 'templates', 'access_letter_template.docx');
    const tplDefault = path.join(ROOT_DIR, 'документы', 'Dlya_poluchenia_dopuska.docx');
    let templatePath = null;
    if (fs.existsSync(tplCustom)) {
      templatePath = tplCustom;
    } else if (fs.existsSync(tplDefault)) {
      templatePath = tplDefault;
    }

    if (!templatePath) {
      return res.status(500).json({ error: 'Шаблон письма не найден. Загрузите файл "Dlya_poluchenia_dopuska.docx" в разделе "Команда" или "Данные"' });
    }

    const templateBuf = fs.readFileSync(templatePath);

    // Build task info string
    const parts = [];
    if (task.address) parts.push(task.address);
    if (task.vsp) parts.push(`ВСП ${task.vsp}`);
    if (task.gosb) parts.push(`ГОСБ ${task.gosb}`);
    parts.push(`Заявка № ${task.id}`);
    if (task.contact) parts.push(`Контакт: ${task.contact}`);
    const taskInfoStr = customTaskInfo || parts.join(', ');

    const cfg = {
      contractor_name: contractorName || 'ООО "Ультима"',
      responsible_info: responsibleInfo || '8(923) 102-40-42, ПМ – Чайка Алексей Николаевич',
      task_info: taskInfoStr,
      specialists: specialists.map(s => ({
        full_name: s.full_name,
        passport_raw: s.passport_raw || s.passport_series_number || 'Паспортные данные уточняются',
        phone: s.phone || ''
      }))
    };

    const outBuf = generateAccessLetterDocxPureJs(templateBuf, cfg);

    const cleanTaskId = String(task.id).replace(/[^a-zA-Z0-9_-]/g, '_');
    const downloadName = `Pismo_na_dopusk_${cleanTaskId}.docx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}`);
    res.send(outBuf);
  } catch (e) {
    console.error('[AccessLetter] Generation failed:', e);
    sendError(res, e);
  }
});

// POST /api/directories/upload-specialists - Upload specialists file (.docx or .xlsx)
router.post('/directories/upload-specialists', authenticateToken, requireRole('admin', 'director', 'manager'), uploadAttachment.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Файл не прикреплен' });
  }
  const uploadedPath = req.file.path;
  try {
    const result = await importSpecialistsFromFile(uploadedPath);
    res.json({ ok: true, ...result });
  } catch (e) {
    console.error('[UploadSpecialists] Error:', e);
    sendError(res, e);
  } finally {
    try { if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath); } catch (_) {}
  }
});

// POST /api/directories/upload-poa - Upload powers of attorney (.xlsx)
router.post('/directories/upload-poa', authenticateToken, requireRole('admin', 'director', 'manager'), uploadAttachment.single('file'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'Файл не прикреплен' });
  }
  const uploadedPath = req.file.path;
  try {
    const poaResult = await importPowersOfAttorneyFromXlsx(uploadedPath);
    let contrResult = { added: 0, updated: 0 };
    try {
      contrResult = await syncContractorsFromPOA();
    } catch (cErr) {
      console.warn('[UploadPOA] Warning syncing contractors:', cErr.message);
    }
    res.json({ ok: true, poa: poaResult, contractors: contrResult });
  } catch (e) {
    console.error('[UploadPOA] Error:', e);
    sendError(res, e);
  } finally {
    try { if (fs.existsSync(uploadedPath)) fs.unlinkSync(uploadedPath); } catch (_) {}
  }
});

// POST /api/directories/reimport - Force reimport from disk (if files exist on server)
router.post('/directories/reimport', authenticateToken, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: 'Только для администраторов' });
  try {
    const result = await runFullImport();
    res.json(result);
  } catch (e) {
    sendError(res, e);
  }
});

export default router;
