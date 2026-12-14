// server/routes/subcontractDms.js
// Маршруты для работы со справочниками «Собственные юрлица», договорами субподряда, прайс-листами и калькулятором СМР

import express from 'express';
import fs from 'fs';
import path from 'path';
import { pool, withTx, httpErr } from '../config/db.js';
import { sendError } from '../utils/sendError.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { MGR, isStaffRole } from '../config/roles.js';
import { calculateSubcontractAmount } from '../services/subcontractDmsService.js';
import { uploadAttachment } from '../middleware/upload.js';
import { generateSubcontractAgreementDocx } from '../services/docxGenerator.js';
import { resolveSubcontractConflict } from '../scripts/sync_task_subcontracts.js';
import {
  extractAgreementId,
  importSberTariffsFromXlsx,
  parseWorkLinesFromTask,
  matchWorkLinesAgainstTariffs
} from '../services/sberTariffsService.js';

const router = express.Router();

const STAFF_ACC = ['admin', 'director', 'manager', 'logistics', 'to_engineer', 'accountant'];
const ADMIN_TARIFF_ROLES = new Set(['admin', 'director', 'manager', 'to_engineer', 'accountant']);

function isWorkerRole(user) {
  return !isStaffRole(user);
}

router.use(
  [
    '/own-companies',
    '/contractors/:id/contracts',
    '/contractors/:id/previous-subcontracts',
    '/contractor-contracts',
    '/subcontract-contracts',
    '/subcontract-pricelists',
    '/subcontracts/calculate',
    '/customer-tariffs'
  ],
  authenticateToken,
  requireRole(...STAFF_ACC)
);
router.use((req, res, next) =>
  (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
   /^\/(subcontract-contracts|subcontract-pricelists|customer-tariffs|contractors\/\d+\/contracts)/.test(req.path))
    ? requireRole(...MGR)(req, res, next)
    : next()
);

// 1. Получить список всех собственных юридических лиц группы («Собственные»)
router.get('/own-companies', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT * FROM own_companies
      ORDER BY is_default DESC, name_short ASC
    `);
    res.json(rows);
  } catch (err) {
    console.error('Error fetching own companies:', err);
    res.status(500).json({ error: 'Ошибка получения собственных юрлиц' });
  }
});

// 2. Получить договоры конкретного подрядчика (с привязкой к собственному юрлицу)
router.get('/contractors/:id/contracts', authenticateToken, async (req, res) => {
  try {
    const contractorId = parseInt(req.params.id, 10);
    if (!contractorId) return res.json([]);

    // Автоматическая подтяжка рамочных договоров из таблицы contracts (если договор был заведен в общем разделе "Договоры")
    const { rows: generalContracts } = await pool.query(`
      SELECT c.*
      FROM contracts c
      WHERE c.customer_id = $1
         OR c.customer_name IN (
           SELECT name_short FROM contractors WHERE id = $1
           UNION
           SELECT name_full FROM contractors WHERE id = $1
         )
    `, [contractorId]);

    for (const gc of generalContracts) {
      const cNum = gc.contract_number || gc.internal_number || `ДГ-${gc.id}`;
      const { rows: exist } = await pool.query(`
        SELECT id FROM contractor_contracts
        WHERE contractor_id = $1 AND (parent_contract_id = $2 OR contract_number = $3)
        LIMIT 1
      `, [contractorId, gc.id, cNum]);

      if (exist.length === 0) {
        await pool.query(`
          INSERT INTO contractor_contracts (
            contractor_id, own_company_id, contract_number, contract_date,
            title, subject, parent_contract_id, status
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `, [
          contractorId,
          gc.own_company_id || null,
          cNum,
          gc.contract_date || new Date(),
          gc.contract_type_summary || gc.subject || `Договор подряда № ${cNum}`,
          gc.subject || gc.contract_type_summary || 'Монтаж СКС и слаботочных систем',
          gc.id,
          gc.status || 'active'
        ]);
      }
    }

    const { rows } = await pool.query(`
      SELECT
        cc.*,
        oc.name_short AS own_company_name,
        oc.inn AS own_company_inn,
        oc.director AS own_company_director,
        COALESCE(pc.internal_number, pc.contract_number) AS parent_contract_number,
        COALESCE(pc.subject, pc.contract_type_summary) AS parent_contract_title,
        pl.id AS price_list_id,
        pl.name AS price_list_name,
        (SELECT COUNT(*) FROM price_list_items pli WHERE pli.price_list_id = pl.id) AS price_items_count
      FROM contractor_contracts cc
      LEFT JOIN own_companies oc ON cc.own_company_id = oc.id
      LEFT JOIN contracts pc ON cc.parent_contract_id = pc.id
      LEFT JOIN contractor_price_lists pl ON pl.contract_id = cc.id AND pl.is_active = true
      WHERE cc.contractor_id = $1 AND cc.status IN ('active', 'created', 'signed')
      ORDER BY (cc.status = 'active') DESC, (cc.status = 'signed') DESC, cc.id DESC
    `, [contractorId]);
    res.json(rows);
  } catch (err) {
    console.error('Error fetching contractor contracts:', err);
    res.status(500).json({ error: 'Ошибка получения договоров подрядчика' });
  }
});

// 3. Создать новый договор с подрядчиком
router.post('/contractors/:id/contracts', authenticateToken, async (req, res) => {
  try {
    const contractorId = parseInt(req.params.id, 10);
    const {
      own_company_id,
      contract_number,
      contract_date,
      title,
      contract_essence,
      parent_contract_id,
      mirror_percent,
      customer_tag,
      subject,
      territory,
      valid_from,
      valid_to,
      status,
      scan_url,
      copy_from_contract_id,
      appendix_type,
      appendix_details
    } = req.body;

    if (!contract_number) {
      return res.status(400).json({ error: 'Номер договора обязателен' });
    }
    if (appendix_type && !['tariff', 'order_fixed', 'order_custom', 'invoice_only'].includes(appendix_type)) {
      return res.status(400).json({ error: 'Недопустимый тип приложения' });
    }
    const serializedAppendixDetails = appendix_details == null || typeof appendix_details === 'string'
      ? appendix_details
      : JSON.stringify(appendix_details);

    const { rows } = await pool.query(`
      INSERT INTO contractor_contracts (
        contractor_id, own_company_id, contract_number, contract_date, title,
        contract_essence, parent_contract_id, mirror_percent,
        customer_tag, subject, territory, valid_from, valid_to, status, scan_url,
        appendix_type, appendix_details
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
      RETURNING *
    `, [
      contractorId,
      own_company_id || null,
      contract_number,
      contract_date || new Date(),
      title || `Договор подряда № ${contract_number}`,
      contract_essence || 'subcontract',
      parent_contract_id || null,
      mirror_percent !== undefined && mirror_percent !== '' ? Number(mirror_percent) : null,
      customer_tag || null,
      subject || 'Монтаж СКС и слаботочных систем',
      territory || '',
      valid_from || contract_date || new Date(),
      valid_to || null,
      status || 'created',
      scan_url || '',
      appendix_type || 'tariff',
      serializedAppendixDetails || null
    ]);

    const newContract = rows[0];

    // Если запрошено копирование прайс-листа с предыдущего договора:
    if (copy_from_contract_id) {
      const srcPlRes = await pool.query(`
        SELECT * FROM contractor_price_lists WHERE contract_id = $1 LIMIT 1
      `, [copy_from_contract_id]);
      if (srcPlRes.rows.length) {
        const srcPl = srcPlRes.rows[0];
        const newPlRes = await pool.query(`
          INSERT INTO contractor_price_lists (contract_id, name, customer_tag, region, is_active)
          VALUES ($1, $2, $3, $4, true)
          RETURNING id
        `, [newContract.id, srcPl.name, newContract.customer_tag || srcPl.customer_tag, srcPl.region]);
        const newPlId = newPlRes.rows[0].id;

        await pool.query(`
          INSERT INTO price_list_items (
            price_list_id, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, is_variable_cost, comment, sort_order
          )
          SELECT
            $1, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, is_variable_cost, comment, sort_order
          FROM price_list_items
          WHERE price_list_id = $2
        `, [newPlId, srcPl.id]);
      }
    }

    res.json(newContract);
  } catch (err) {
    console.error('Error creating contractor contract:', err);
    sendError(res, err);
  }
});

// 4. Получить прайс-лист со всеми позициями
router.get('/contractor-contracts/:contractId/price-list', authenticateToken, async (req, res) => {
  try {
    const contractId = parseInt(req.params.contractId, 10);
    const plRes = await pool.query(`
      SELECT * FROM contractor_price_lists WHERE contract_id = $1 LIMIT 1
    `, [contractId]);

    if (!plRes.rows.length) {
      return res.json({ price_list: null, items: [] });
    }

    const priceList = plRes.rows[0];
    const itemsRes = await pool.query(`
      SELECT * FROM price_list_items WHERE price_list_id = $1 ORDER BY sort_order ASC, id ASC
    `, [priceList.id]);

    res.json({
      price_list: priceList,
      items: itemsRes.rows
    });
  } catch (err) {
    console.error('Error fetching price list:', err);
    res.status(500).json({ error: 'Ошибка получения прайс-листа' });
  }
});

// 4.1. Получить ВСЕ договоры субподряда (для справочника «Договоры субподряда»)
router.get('/subcontract-contracts', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        cc.*,
        c.name_short AS contractor_name,
        c.inn AS contractor_inn,
        c.phone AS contractor_phone,
        c.director AS contractor_director,
        c.type AS contractor_type,
        oc.name_short AS own_company_name,
        oc.inn AS own_company_inn,
        COALESCE(pc.internal_number, pc.contract_number) AS parent_contract_number,
        COALESCE(pc.subject, pc.contract_type_summary) AS parent_contract_title,
        pl.id AS price_list_id,
        pl.name AS price_list_name,
        (SELECT COUNT(*) FROM price_list_items pli WHERE pli.price_list_id = pl.id) AS price_items_count
      FROM contractor_contracts cc
      LEFT JOIN contractors c ON cc.contractor_id = c.id
      LEFT JOIN own_companies oc ON cc.own_company_id = oc.id
      LEFT JOIN contracts pc ON cc.parent_contract_id = pc.id
      LEFT JOIN contractor_price_lists pl ON pl.contract_id = cc.id AND pl.is_active = true
      ORDER BY cc.id DESC
    `);
    res.json(rows);
  } catch (err) {
    console.error('Error fetching subcontract contracts:', err);
    res.status(500).json({ error: 'Ошибка получения реестра договоров субподряда' });
  }
});

// 4.2. Создать новый договор субподряда
router.post('/subcontract-contracts', authenticateToken, async (req, res) => {
  try {
    const {
      contractor_id,
      own_company_id,
      contract_number,
      contract_date,
      title,
      contract_essence,
      parent_contract_id,
      mirror_percent,
      customer_tag,
      subject,
      territory,
      valid_from,
      valid_to,
      status,
      scan_url,
      create_price_list,
      appendix_type,
      appendix_details
    } = req.body;

    if (!contract_number) {
      return res.status(400).json({ error: 'Номер договора обязателен' });
    }
    if (!contractor_id) {
      return res.status(400).json({ error: 'Исполнитель обязателен' });
    }

    const { rows } = await pool.query(`
      INSERT INTO contractor_contracts (
        contractor_id, own_company_id, contract_number, contract_date, title,
        contract_essence, parent_contract_id, mirror_percent,
        customer_tag, subject, territory, valid_from, valid_to, status, scan_url
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      RETURNING *
    `, [
      contractor_id,
      own_company_id || null,
      contract_number,
      contract_date || new Date(),
      title || `Договор субподряда № ${contract_number}`,
      contract_essence || 'subcontract',
      parent_contract_id || null,
      mirror_percent !== undefined && mirror_percent !== '' ? Number(mirror_percent) : null,
      customer_tag || '',
      subject || 'Монтаж СКС и слаботочных систем',
      territory || '',
      valid_from || contract_date || new Date(),
      valid_to || null,
      status || 'created',
      scan_url || ''
    ]);

    const newContract = rows[0];

    // Опционально создаем привязанный прайс-лист со стандартными позициями
    if (create_price_list) {
      const plRes = await pool.query(`
        INSERT INTO contractor_price_lists (contract_id, contractor_id, name, customer_tag, is_active)
        VALUES ($1, $2, $3, $4, true)
        RETURNING id
      `, [newContract.id, contractor_id, `Прайс-лист к договору № ${contract_number}`, customer_tag || '']);
      const plId = plRes.rows[0].id;

      // Копируем позиции из базового прайса
      const defPl = await pool.query(`SELECT id FROM contractor_price_lists WHERE is_default = true LIMIT 1`);
      if (defPl.rows.length) {
        await pool.query(`
          INSERT INTO price_list_items (
            price_list_id, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order
          )
          SELECT $1, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order
          FROM price_list_items
          WHERE price_list_id = $2
        `, [plId, defPl.rows[0].id]);
      }
    }

    // Возвращаем контракт с обогащенными полями
    const enriched = await pool.query(`
      SELECT
        cc.*,
        c.name_short AS contractor_name,
        c.inn AS contractor_inn,
        oc.name_short AS own_company_name,
        COALESCE(pc.internal_number, pc.contract_number) AS parent_contract_number,
        COALESCE(pc.subject, pc.contract_type_summary) AS parent_contract_title,
        pl.id AS price_list_id,
        pl.name AS price_list_name
      FROM contractor_contracts cc
      LEFT JOIN contractors c ON cc.contractor_id = c.id
      LEFT JOIN own_companies oc ON cc.own_company_id = oc.id
      LEFT JOIN contracts pc ON cc.parent_contract_id = pc.id
      LEFT JOIN contractor_price_lists pl ON pl.contract_id = cc.id
      WHERE cc.id = $1
    `, [newContract.id]);

    res.json(enriched.rows[0]);
  } catch (err) {
    console.error('Error creating subcontract contract:', err);
    sendError(res, err);
  }
});

const CONTRACT_STATUS_ORDER = { created: 0, agreed: 1, sent: 2, signed: 3, terminated: 4 };

async function changeContractStatus(c, id, nextStatus, user, reason) {
  const allowedStatuses = Object.keys(CONTRACT_STATUS_ORDER);
  if (!allowedStatuses.includes(nextStatus)) {
    throw httpErr(400, `Недопустимый статус. Разрешены: ${allowedStatuses.join(', ')}`);
  }
  const { rows: [cur] } = await c.query('SELECT * FROM contractor_contracts WHERE id = $1 FOR UPDATE', [id]);
  if (!cur) throw httpErr(404, 'Договор не найден');
  if (cur.status === nextStatus) return cur;

  const curRank = CONTRACT_STATUS_ORDER[cur.status];
  const nextRank = CONTRACT_STATUS_ORDER[nextStatus];
  if (curRank !== undefined && nextRank < curRank) {
    const role = String(user?.role || '').toLowerCase();
    if (!['admin', 'director'].includes(role)) {
      throw httpErr(403, `Откат статуса «${cur.status}» -> «${nextStatus}» разрешён только администратору или директору`);
    }
    if (!String(reason || '').trim()) {
      throw httpErr(400, 'Укажите причину отката статуса договора');
    }
  }

  const auditEntry = [{
    at: new Date().toISOString(),
    by: user?.fullName || user?.username || 'Система',
    userId: user?.id || null,
    from: cur.status,
    to: nextStatus,
    reason: String(reason || '').trim() || null
  }];

  const { rows: [updated] } = await c.query(`
    UPDATE contractor_contracts
    SET status = $1,
        terms_json = jsonb_set(
          COALESCE(terms_json, '{}'::jsonb),
          '{audit}',
          COALESCE(terms_json->'audit', '[]'::jsonb) || $2::jsonb,
          true
        ),
        updated_at = NOW()
    WHERE id = $3
    RETURNING *
  `, [nextStatus, JSON.stringify(auditEntry), id]);

  await c.query(`
    UPDATE task_documents
    SET status = $1, updated_at = NOW()
    WHERE subcontract_contract_id = $2
  `, [nextStatus, id]);

  return updated;
}

// 4.3. Обновить договор субподряда
router.put('/subcontract-contracts/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const {
      contractor_id,
      own_company_id,
      contract_number,
      contract_date,
      title,
      contract_essence,
      parent_contract_id,
      mirror_percent,
      customer_tag,
      subject,
      territory,
      valid_from,
      valid_to,
      status,
      scan_url,
      reason
    } = req.body;

    const currentRes = await pool.query('SELECT * FROM contractor_contracts WHERE id = $1', [id]);
    if (!currentRes.rows.length) return res.status(404).json({ error: 'Договор не найден' });
    const current = currentRes.rows[0];

    const userRole = req.user?.role || 'user';
    const isCreated = (current.status === 'created');

    // Если договор согласован, передан, подписан или расторгнут — редактирование основных реквизитов закрыто (кроме админа)
    if (!isCreated && userRole !== 'admin') {
      const hasRestrictedChanges =
        (contract_number !== undefined && contract_number !== current.contract_number) ||
        (contractor_id !== undefined && Number(contractor_id) !== Number(current.contractor_id)) ||
        (own_company_id !== undefined && Number(own_company_id) !== Number(current.own_company_id)) ||
        (contract_essence !== undefined && contract_essence !== current.contract_essence) ||
        (parent_contract_id !== undefined && Number(parent_contract_id || 0) !== Number(current.parent_contract_id || 0)) ||
        (mirror_percent !== undefined && Number(mirror_percent || 0) !== Number(current.mirror_percent || 0)) ||
        (territory !== undefined && territory !== current.territory);

      if (hasRestrictedChanges) {
        return res.status(403).json({
          error: `Договор находится в статусе «${current.status}». Редактирование реквизитов закрыто.`
        });
      }
    }

    await withTx(async (c) => {
      const { rows } = await c.query(`
        UPDATE contractor_contracts SET
          contractor_id = COALESCE($1, contractor_id),
          own_company_id = COALESCE($2, own_company_id),
          contract_number = COALESCE($3, contract_number),
          contract_date = COALESCE($4, contract_date),
          title = COALESCE($5, title),
          contract_essence = COALESCE($6, contract_essence),
          parent_contract_id = $7,
          mirror_percent = $8,
          customer_tag = $9,
          subject = $10,
          territory = $11,
          valid_from = COALESCE($12, valid_from),
          valid_to = COALESCE($13, valid_to),
          scan_url = $14,
          updated_at = NOW()
        WHERE id = $15
        RETURNING *
      `, [
        contractor_id,
        own_company_id || null,
        contract_number,
        contract_date,
        title,
        contract_essence || current.contract_essence || 'subcontract',
        parent_contract_id !== undefined ? (parent_contract_id || null) : current.parent_contract_id,
        mirror_percent !== undefined && mirror_percent !== '' ? Number(mirror_percent) : current.mirror_percent,
        customer_tag !== undefined ? (customer_tag || '') : current.customer_tag,
        subject !== undefined ? (subject || '') : current.subject,
        territory !== undefined ? (territory || '') : current.territory,
        valid_from || null,
        valid_to || null,
        scan_url !== undefined ? (scan_url || '') : current.scan_url,
        id
      ]);

      if (!rows.length) throw httpErr(404, 'Договор не найден');

      if (status !== undefined && status !== null && status !== '' && status !== current.status) {
        await changeContractStatus(c, id, status, req.user, reason);
      }
    });

    const enriched = await pool.query(`
      SELECT
        cc.*,
        c.name_short AS contractor_name,
        c.inn AS contractor_inn,
        oc.name_short AS own_company_name,
        COALESCE(pc.internal_number, pc.contract_number) AS parent_contract_number,
        COALESCE(pc.subject, pc.contract_type_summary) AS parent_contract_title,
        pl.id AS price_list_id,
        pl.name AS price_list_name
      FROM contractor_contracts cc
      LEFT JOIN contractors c ON cc.contractor_id = c.id
      LEFT JOIN own_companies oc ON cc.own_company_id = oc.id
      LEFT JOIN contracts pc ON cc.parent_contract_id = pc.id
      LEFT JOIN contractor_price_lists pl ON pl.contract_id = cc.id
      WHERE cc.id = $1
    `, [id]);

    res.json(enriched.rows[0]);
  } catch (err) {
    console.error('Error updating subcontract contract:', err);
    sendError(res, err);
  }
});

// 4.3.1. Быстрое изменение статуса договора субподряда (конвейер статусов)
router.patch('/subcontract-contracts/:id/status', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { status, reason } = req.body;
    const updated = await withTx((c) => changeContractStatus(c, id, status, req.user, reason));
    res.json(updated);
  } catch (err) {
    console.error('Error changing contract status:', err);
    sendError(res, err);
  }
});

// 4.4. Удалить договор субподряда (только в статусе created / черновик)
router.delete('/subcontract-contracts/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const checkRes = await pool.query('SELECT status FROM contractor_contracts WHERE id = $1', [id]);
    if (!checkRes.rows.length) return res.status(404).json({ error: 'Договор не найден' });

    const curStatus = checkRes.rows[0].status;
    const userRole = req.user?.role || 'user';
    if (curStatus !== 'created' && curStatus !== 'terminated' && userRole !== 'admin') {
      return res.status(403).json({
        error: `Удаление договора запрещено в статусе «${curStatus}». Удалять можно только черновики (в статусе «Создан»).`
      });
    }

    await pool.query('DELETE FROM contractor_contracts WHERE id = $1', [id]);
    res.json({ success: true, id });
  } catch (err) {
    console.error('Error deleting contract:', err);
    sendError(res, err);
  }
});

// 4.4.1. Загрузка файла (скана) договора субподряда -> автоматический перевод в статус "signed"
router.post('/subcontract-contracts/:id/upload', authenticateToken, uploadAttachment.single('file'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не передан' });
    }
    const scanUrl = '/uploads/' + req.file.filename;
    const { rows } = await pool.query(`
      UPDATE contractor_contracts SET
        scan_url = $1,
        status = CASE WHEN status IN ('created', 'agreed', 'sent') THEN 'signed' ELSE status END,
        updated_at = NOW()
      WHERE id = $2
      RETURNING *
    `, [scanUrl, id]);

    if (!rows.length) {
      return res.status(404).json({ error: 'Договор не найден' });
    }

    // Синхронизируем скан и статус в реестре task_documents
    await pool.query(`
      UPDATE task_documents SET
        file_url = $1,
        status = 'signed',
        updated_at = NOW()
      WHERE subcontract_contract_id = $2
    `, [scanUrl, id]);

    res.json({
      success: true,
      scan_url: scanUrl,
      original_name: req.file.originalname,
      contract: rows[0]
    });
  } catch (err) {
    console.error('Error uploading contract scan:', err);
    sendError(res, err);
  }
});

// 4.4.2. Скачать официальную печатную форму договора субподряда (.docx)
router.get('/subcontract-contracts/:id/docx', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const cRes = await pool.query('SELECT * FROM contractor_contracts WHERE id = $1', [id]);
    if (!cRes.rows.length) return res.status(404).json({ error: 'Договор субподряда не найден' });
    const contract = cRes.rows[0];

    const contrRes = await pool.query('SELECT * FROM contractors WHERE id = $1', [contract.contractor_id]);
    const contractor = contrRes.rows[0] || {};

    let ownCompany = {};
    if (contract.own_company_id) {
      const ownRes = await pool.query('SELECT * FROM own_companies WHERE id = $1', [contract.own_company_id]);
      if (ownRes.rows.length) ownCompany = ownRes.rows[0];
    }

    const buffer = await generateSubcontractAgreementDocx({
      contract,
      contractor,
      ownCompany
    });

    const safeNum = (contract.contract_number || id).replace(/[\s\/\\:*?"<>|]+/g, '_');
    const filename = `Dogovor_subpodryada_${safeNum}.docx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buffer);
  } catch (err) {
    console.error('Error generating subcontract docx:', err);
    sendError(res, err);
  }
});

// 4.5. Получить ВСЕ прайс-листы субподряда (для справочника «Прайсы субподряда»)
router.get('/subcontract-pricelists', authenticateToken, async (req, res) => {
  try {
    const { rows: plRows } = await pool.query(`
      SELECT
        pl.*,
        cc.contract_number,
        cc.contract_date,
        cc.title AS contract_title,
        COALESCE(pl.contractor_id, cc.contractor_id) AS effective_contractor_id,
        c.name_short AS contractor_name,
        c.inn AS contractor_inn,
        c.phone AS contractor_phone,
        oc.name_short AS own_company_name
      FROM contractor_price_lists pl
      LEFT JOIN contractor_contracts cc ON pl.contract_id = cc.id
      LEFT JOIN contractors c ON c.id = COALESCE(pl.contractor_id, cc.contractor_id)
      LEFT JOIN own_companies oc ON cc.own_company_id = oc.id
      ORDER BY pl.is_default DESC, pl.id ASC
    `);

    const { rows: itemRows } = await pool.query(`
      SELECT * FROM price_list_items ORDER BY price_list_id ASC, sort_order ASC, id ASC
    `);

    const itemsByPl = {};
    itemRows.forEach(it => {
      if (!itemsByPl[it.price_list_id]) itemsByPl[it.price_list_id] = [];
      itemsByPl[it.price_list_id].push(it);
    });

    const result = plRows.map(pl => {
      return {
        ...pl,
        items: itemsByPl[pl.id] || []
      };
    });

    res.json(result);
  } catch (err) {
    console.error('Error fetching subcontract pricelists:', err);
    res.status(500).json({ error: 'Ошибка получения прайс-листов субподряда' });
  }
});

// 4.6. Создать новый прайс-лист
router.post('/subcontract-pricelists', authenticateToken, async (req, res) => {
  try {
    const {
      name,
      contractor_id,
      contract_id,
      customer_tag,
      region,
      is_default,
      copy_from_id
    } = req.body;

    if (!name) {
      return res.status(400).json({ error: 'Название прайс-листа обязательно' });
    }

    const { rows } = await pool.query(`
      INSERT INTO contractor_price_lists (
        contract_id, contractor_id, name, customer_tag, region, is_active, is_default
      ) VALUES ($1, $2, $3, $4, $5, true, $6)
      RETURNING *
    `, [
      contract_id || null,
      contractor_id || null,
      name,
      customer_tag || '',
      region || '',
      Boolean(is_default)
    ]);

    const newPl = rows[0];

    // Копируем позиции только из явно выбранного источника
    const srcId = copy_from_id || null;
    if (srcId) {
      await pool.query(`
        INSERT INTO price_list_items (
          price_list_id, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order
        )
        SELECT $1, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order
        FROM price_list_items
        WHERE price_list_id = $2
      `, [newPl.id, srcId]);
    }

    const itemRows = await pool.query(`SELECT * FROM price_list_items WHERE price_list_id = $1 ORDER BY sort_order ASC, id ASC`, [newPl.id]);
    res.json({
      ...newPl,
      items: itemRows.rows
    });
  } catch (err) {
    console.error('Error creating subcontract pricelist:', err);
    sendError(res, err);
  }
});

// 4.7. Обновить прайс-лист (метаданные или сделать дефолтным)
router.put('/subcontract-pricelists/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    const { name, customer_tag, region, is_active, is_default, contractor_id, contract_id } = req.body;

    const { rows } = await pool.query(`
      UPDATE contractor_price_lists SET
        name = COALESCE($1, name),
        customer_tag = COALESCE($2, customer_tag),
        region = COALESCE($3, region),
        is_active = COALESCE($4, is_active),
        is_default = COALESCE($5, is_default),
        contractor_id = $6,
        contract_id = $7,
        updated_at = NOW()
      WHERE id = $8
      RETURNING *
    `, [
      name,
      customer_tag,
      region,
      is_active,
      is_default,
      contractor_id || null,
      contract_id || null,
      id
    ]);

    if (!rows.length) return res.status(404).json({ error: 'Прайс-лист не найден' });
    const itemRows = await pool.query(`SELECT * FROM price_list_items WHERE price_list_id = $1 ORDER BY sort_order ASC, id ASC`, [id]);
    res.json({
      ...rows[0],
      items: itemRows.rows
    });
  } catch (err) {
    console.error('Error updating subcontract pricelist:', err);
    sendError(res, err);
  }
});

// 4.8. Добавить позицию в прайс-лист
router.post('/subcontract-pricelists/:id/items', authenticateToken, async (req, res) => {
  try {
    const priceListId = parseInt(req.params.id, 10);
    const { work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order } = req.body;

    if (!work_name) return res.status(400).json({ error: 'Наименование позиции обязательно' });

    const { rows } = await pool.query(`
      INSERT INTO price_list_items (
        price_list_id, work_code, work_name, unit, price_tier_1, price_tier_2, tier_threshold, sort_order
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *
    `, [
      priceListId,
      work_code || `custom_${Date.now()}`,
      work_name,
      unit || 'шт',
      Number(price_tier_1) || 0,
      Number(price_tier_2) || Number(price_tier_1) || 0,
      Number(tier_threshold) || 1,
      Number(sort_order) || 50
    ]);

    res.json(rows[0]);
  } catch (err) {
    console.error('Error adding pricelist item:', err);
    sendError(res, err);
  }
});

// 4.9. Обновить позицию в прайс-листе
router.put('/subcontract-pricelists/:id/items/:itemId', authenticateToken, async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    const { work_name, unit, price_tier_1, price_tier_2, tier_threshold } = req.body;

    const { rows } = await pool.query(`
      UPDATE price_list_items SET
        work_name = COALESCE($1, work_name),
        unit = COALESCE($2, unit),
        price_tier_1 = COALESCE($3, price_tier_1),
        price_tier_2 = COALESCE($4, price_tier_2),
        tier_threshold = COALESCE($5, tier_threshold)
      WHERE id = $6
      RETURNING *
    `, [work_name, unit, price_tier_1, price_tier_2, tier_threshold, itemId]);

    if (!rows.length) return res.status(404).json({ error: 'Позиция не найдена' });
    res.json(rows[0]);
  } catch (err) {
    console.error('Error updating pricelist item:', err);
    sendError(res, err);
  }
});

// 4.10. Удалить позицию из прайс-листа
router.delete('/subcontract-pricelists/:id/items/:itemId', authenticateToken, async (req, res) => {
  try {
    const itemId = parseInt(req.params.itemId, 10);
    await pool.query('DELETE FROM price_list_items WHERE id = $1', [itemId]);
    res.json({ success: true, id: itemId });
  } catch (err) {
    console.error('Error deleting pricelist item:', err);
    sendError(res, err);
  }
});

// 4.11. Удалить прайс-лист
router.delete('/subcontract-pricelists/:id', authenticateToken, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    await pool.query('DELETE FROM contractor_price_lists WHERE id = $1', [id]);
    res.json({ success: true, id });
  } catch (err) {
    console.error('Error deleting pricelist:', err);
    sendError(res, err);
  }
});

// 5. Предыдущие подряды подрядчика (для быстрого копирования условий в 2 клика: Казанка -> Юргинское)
router.get('/contractors/:id/previous-subcontracts', authenticateToken, async (req, res) => {
  try {
    const contractorId = parseInt(req.params.id, 10);
    const { rows } = await pool.query(`
      SELECT
        s.id,
        s.task_id,
        s.work_type,
        s.price_agreed,
        s.deadline,
        s.assigned_date,
        s.installer_fio,
        s.installer_phone,
        s.installer_passport,
        s.auto_number,
        s.specialist_id,
        s.own_company_id,
        s.contractor_contract_id,
        t.address,
        t.region,
        t.customer,
        oc.name_short AS own_company_name,
        cc.contract_number
      FROM task_subcontracts s
      JOIN tasks t ON s.task_id = t.id
      LEFT JOIN own_companies oc ON s.own_company_id = oc.id
      LEFT JOIN contractor_contracts cc ON s.contractor_contract_id = cc.id
      WHERE s.contractor_id = $1
      ORDER BY s.id DESC
      LIMIT 10
    `, [contractorId]);

    res.json(rows);
  } catch (err) {
    console.error('Error fetching previous subcontracts:', err);
    res.status(500).json({ error: 'Ошибка получения истории подрядов' });
  }
});

// 6. Калькулятор субподряда (порты по шкале + км сверх 10км + шкафы + доп. позиции)
router.post('/subcontracts/calculate', authenticateToken, async (req, res) => {
  try {
    const { contractorId, customerTag, ports, portType, distanceKm, cabinetType, contractorContractId, extraItems } = req.body;
    if (!contractorId && !contractorContractId) {
      return res.status(400).json({ error: 'Не указан подрядчик' });
    }

    const result = await calculateSubcontractAmount(pool, {
      contractorId: contractorId ? parseInt(contractorId, 10) : null,
      contractorContractId: contractorContractId ? parseInt(contractorContractId, 10) : null,
      customerTag: customerTag || null,
      ports: parseInt(ports, 10) || 0,
      portType: portType || 'port_5e',
      distanceKm: parseFloat(distanceKm) || 0,
      cabinetType: cabinetType || null,
      extraItems: Array.isArray(extraItems) ? extraItems : []
    });

    res.json(result);
  } catch (err) {
    console.error('Error calculating subcontract:', err);
    sendError(res, err);
  }
});

// 7. Сохранение назначения подрядчика из Конструктора (Wizard)
router.post('/tasks/:taskId/subcontract-wizard', authenticateToken, async (req, res) => {
  try {
    const { taskId } = req.params;
    const {
      contractor_id,
      contractor_name,
      own_company_id,
      contractor_contract_id,
      price_list_id,
      work_type,
      price_agreed,
      deadline,
      specialist_id,
      installer_fio,
      installer_phone,
      installer_passport,
      auto_number,
      calculation_details,
      ports_count,
      distance_km,
      comment,
      order_locked,
      conflict_mode
    } = req.body;

    if (!contractor_id && !contractor_name) {
      return res.status(400).json({ error: 'Необходимо указать подрядчика' });
    }

    let cId = contractor_id ? parseInt(contractor_id, 10) : null;
    let cName = contractor_name || '';

    if (cId && !cName) {
      const cRes = await pool.query('SELECT name_short FROM contractors WHERE id = $1', [cId]);
      if (cRes.rows.length) cName = cRes.rows[0].name_short;
    }

    const workerMode = isWorkerRole(req.user);

    // Проверяем, есть ли уже субподряд для этой задачи и этого подрядчика
    let existingSub = null;
    if (req.body.subcontract_id) {
      existingSub = await pool.query(
        `SELECT id, task_id, contractor_id, contractor_name, own_company_id, contractor_contract_id, price_list_id,
                work_type, price_agreed, deadline, calculation_details, ports_count, distance_km, comment,
                specialist_id, installer_fio, installer_phone, installer_passport, auto_number, order_locked, status
         FROM task_subcontracts WHERE id = $1 AND task_id = $2`,
        [req.body.subcontract_id, taskId]
      );
    }
    if (!existingSub || !existingSub.rows.length) {
      existingSub = await pool.query(`
        SELECT id, task_id, contractor_id, contractor_name, own_company_id, contractor_contract_id, price_list_id,
               work_type, price_agreed, deadline, calculation_details, ports_count, distance_km, comment,
               specialist_id, installer_fio, installer_phone, installer_passport, auto_number, order_locked, status
        FROM task_subcontracts
        WHERE task_id = $1
          AND COALESCE(status, '') NOT IN ('cancelled', 'replaced', 'closed')
          AND (contractor_id = $2 OR contractor_name = $3)
        ORDER BY id DESC LIMIT 1
      `, [taskId, cId, cName]);
    }

    let existingRow = existingSub.rows.length ? existingSub.rows[0] : null;
    if (!workerMode && !existingRow) {
      const conflictRes = await resolveSubcontractConflict(pool, {
        taskId,
        cId,
        cName,
        conflictMode: conflict_mode
      });
      if (conflictRes.conflict) {
        return res.status(409).json({
          error: 'На заявке уже назначен активный подрядчик. Передайте conflict_mode: replace для замены или используйте «Разделить объект» (POST /api/tasks/:id/split) для добавления 2-го исполнителя в отдельной заявке.',
          code: 'ACTIVE_SUBCONTRACT_EXISTS',
          active_subcontracts: conflictRes.activeOtherSubs
        });
      }
    }
    if (workerMode) {
      if (!existingRow) {
        return res.status(403).json({ error: 'Монтажник не может создавать новые поручения или назначать подрядчика' });
      }
      const { rows: uRows } = await pool.query(
        `SELECT COALESCE(u.contractor_id, sp.contractor_id) AS eff_cid, u.specialist_id, u.full_name
         FROM users u
         LEFT JOIN specialists sp ON sp.id = u.specialist_id OR sp.user_id = u.id
         WHERE u.id = $1 LIMIT 1`,
        [req.user.id]
      );
      const wIdent = uRows[0] || {};
      const wCid = wIdent.eff_cid || req.user.contractorId || null;
      const wSpecId = wIdent.specialist_id || req.user.specialistId || null;
      const wName = String(wIdent.full_name || req.user.fullName || '').trim().toLowerCase();
      const ownsSub =
        (wCid && existingRow.contractor_id && Number(existingRow.contractor_id) === Number(wCid)) ||
        (wSpecId && existingRow.specialist_id && Number(existingRow.specialist_id) === Number(wSpecId)) ||
        (wName && existingRow.installer_fio && String(existingRow.installer_fio).trim().toLowerCase() === wName);
      if (!ownsSub) {
        return res.status(403).json({ error: 'Нет доступа к редактированию чужого поручения субподряда' });
      }
      const { rows: tStatusRows } = await pool.query('SELECT status FROM tasks WHERE id = $1', [taskId]);
      const tStatus = String(tStatusRows[0]?.status || '').toLowerCase();
      if (existingRow.order_locked || existingRow.status === 'in_progress' || ['progress', 'in_progress'].includes(tStatus)) {
        return res.status(403).json({ error: 'Заказ уже принят в работу. Корректировка сметы заблокирована.' });
      }
    }

    let existingCalc = null;
    if (existingRow && existingRow.calculation_details) {
      existingCalc = typeof existingRow.calculation_details === 'string'
        ? (function(){ try { return JSON.parse(existingRow.calculation_details); } catch(e){ return null; } })()
        : existingRow.calculation_details;
    }

    let calcObj = calculation_details !== undefined ? calculation_details : null;
    if (workerMode && existingCalc) {
      calcObj = calcObj || {};
      if (existingCalc.tax_details) calcObj.tax_details = existingCalc.tax_details;
      if (existingCalc.order_params) calcObj.order_params = existingCalc.order_params;
    } else if (req.body.order_params) {
      calcObj = calcObj || {};
      calcObj.order_params = req.body.order_params;
    }

    const incomingHasLines = calcObj && Array.isArray(calcObj.lines) && calcObj.lines.length > 0;
    const existingHasLines = existingCalc && Array.isArray(existingCalc.lines) && existingCalc.lines.length > 0;
    const existingHasTp = existingCalc && Array.isArray(existingCalc.third_party_lines) && existingCalc.third_party_lines.length > 0;

    let finalPriceAgreed = price_agreed || 0;
    let finalPortsCount = (ports_count !== undefined && ports_count !== null) ? (Number(ports_count) || 0) : 0;

    // Защита сохраненной детальной сметы и допрасходов при вызове из краткого Конструктора поручения
    if (!incomingHasLines && (existingHasLines || existingHasTp)) {
      calcObj = calcObj || {};
      if (existingHasLines) calcObj.lines = existingCalc.lines;
      if (existingHasTp) calcObj.third_party_lines = existingCalc.third_party_lines;
      if (existingCalc.tax_details && !calcObj.tax_details) calcObj.tax_details = existingCalc.tax_details;
      if (existingCalc.order_params) {
        calcObj.order_params = Object.assign({}, existingCalc.order_params, calcObj.order_params || {});
      }

      // Сохраняем полную сумму сметы (с учетом допрасходов 30 000 ₽)
      if (Number(existingRow.price_agreed) > 0) {
        finalPriceAgreed = Number(existingRow.price_agreed);
      }

      // Защищаем объем портов, вычисленный по строкам сметы (> 0)
      let existingPortsFromLines = 0;
      (existingCalc.lines || []).forEach(l => {
        if (l.name && String(l.name).toLowerCase().includes('порт')) {
          existingPortsFromLines += (Number(l.qty) || 0);
        }
      });
      if (existingPortsFromLines > 0) {
        finalPortsCount = existingPortsFromLines;
      }
    }

    if (finalPortsCount <= 0) {
      const tInOrderRes = await pool.query('SELECT in_order FROM tasks WHERE id = $1 LIMIT 1', [taskId]);
      finalPortsCount = parseInt(tInOrderRes.rows[0]?.in_order, 10) || 0;
    }

    // Автоподстановка единственного специалиста подрядчика, если данные монтажника не указаны
    let finalSpecId = specialist_id || (existingRow ? existingRow.specialist_id : null) || null;
    let finalInstallerFio = installer_fio || (existingRow ? existingRow.installer_fio : '') || '';
    let finalInstallerPhone = installer_phone || (existingRow ? existingRow.installer_phone : '') || '';
    let finalInstallerPass = installer_passport || (existingRow ? existingRow.installer_passport : '') || '';
    let finalAutoNumber = auto_number || (existingRow ? existingRow.auto_number : '') || '';

    // Если передано ФИО монтажника вручную без specialist_id — находим или создаём специалиста в штате подрядчика
    if (!finalSpecId && finalInstallerFio && finalInstallerFio.trim() && cId) {
      const cleanFio = finalInstallerFio.trim();
      const { rows: matchedByFio } = await pool.query(
        `SELECT * FROM specialists
         WHERE contractor_id = $1 AND LOWER(TRIM(full_name)) = LOWER($2)
         ORDER BY id ASC LIMIT 1`,
        [cId, cleanFio]
      );
      if (matchedByFio.length) {
        finalSpecId = matchedByFio[0].id;
      } else {
        const { rows: insertedSpec } = await pool.query(
          `INSERT INTO specialists (full_name, phone, passport_raw, auto_number, contractor_id, organization, position)
           VALUES ($1, $2, $3, $4, $5, $6, 'Монтажник СКС')
           RETURNING *`,
          [cleanFio, finalInstallerPhone || null, finalInstallerPass || null, finalAutoNumber || null, cId, cName || null]
        );
        if (insertedSpec.length) finalSpecId = insertedSpec[0].id;
      }
    }

    if ((!finalSpecId || !finalInstallerFio) && cId) {
      const { rows: singleSpecs } = await pool.query(
        'SELECT * FROM specialists WHERE contractor_id = $1',
        [cId]
      );
      if (singleSpecs.length === 1) {
        const sp = singleSpecs[0];
        if (!finalSpecId) finalSpecId = sp.id;
        if (!finalInstallerFio) finalInstallerFio = sp.full_name || '';
        if (!finalInstallerPhone) finalInstallerPhone = sp.phone || '';
        if (!finalInstallerPass) {
          finalInstallerPass = sp.passport_raw || [
            sp.passport_series_number,
            sp.passport_issued_by ? `выдан ${sp.passport_issued_by}` : '',
            sp.passport_issue_date ? `от ${new Date(sp.passport_issue_date).toLocaleDateString('ru-RU')}` : '',
            sp.passport_code ? `код ${sp.passport_code}` : ''
          ].filter(Boolean).join(', ');
        }
        if (!finalAutoNumber) finalAutoNumber = sp.auto_number || '';
      }
    }

    const subcontractId = await withTx(async (tx) => {
      let sid;
      if (existingRow) {
        sid = existingRow.id;
        const updCid = workerMode ? existingRow.contractor_id : cId;
        const updCname = workerMode ? existingRow.contractor_name : cName;
        const updOwnId = workerMode ? existingRow.own_company_id : (own_company_id || null);
        const updContractId = workerMode ? existingRow.contractor_contract_id : (contractor_contract_id || null);
        const updPriceListId = workerMode ? existingRow.price_list_id : (price_list_id || null);
        const updDeadline = workerMode ? existingRow.deadline : (deadline || null);
        const updSpecId = workerMode ? existingRow.specialist_id : finalSpecId;
        const updFio = workerMode ? (existingRow.installer_fio || '') : (finalInstallerFio || '');
        const updPhone = workerMode ? (existingRow.installer_phone || '') : (finalInstallerPhone || '');
        const updPass = workerMode ? (existingRow.installer_passport || '') : (finalInstallerPass || '');
        const updAuto = workerMode ? (existingRow.auto_number || '') : (finalAutoNumber || '');
        const updOrderLocked = workerMode ? null : (order_locked !== undefined ? !!order_locked : null);
        await tx.query(`
          UPDATE task_subcontracts SET
            contractor_id = $1,
            contractor_name = $2,
            own_company_id = $3,
            contractor_contract_id = $4,
            price_list_id = $5,
            work_type = COALESCE($6, work_type),
            price_agreed = $7,
            deadline = $8,
            specialist_id = $9,
            installer_fio = $10,
            installer_phone = $11,
            installer_passport = $12,
            auto_number = $13,
            calculation_details = CASE WHEN $14::jsonb IS NOT NULL THEN $14::jsonb ELSE calculation_details END,
            ports_count = $15,
            distance_km = $16,
            comment = COALESCE($17, comment),
            order_locked = CASE WHEN $18::boolean IS NOT NULL THEN $18::boolean ELSE order_locked END,
            updated_at = NOW()
          WHERE id = $19
        `, [
          updCid, updCname, updOwnId, updContractId, updPriceListId,
          work_type, finalPriceAgreed || 0, updDeadline, updSpecId,
          updFio, updPhone, updPass, updAuto,
          calcObj !== null ? JSON.stringify(calcObj) : null,
          finalPortsCount || 0, distance_km || 0, comment || '',
          updOrderLocked,
          sid
        ]);
      } else {
        const insRes = await tx.query(`
          INSERT INTO task_subcontracts (
            task_id, contractor_id, contractor_name, own_company_id, contractor_contract_id, price_list_id,
            work_type, price_agreed, deadline, specialist_id, installer_fio, installer_phone, installer_passport,
            auto_number, calculation_details, ports_count, distance_km, comment, order_locked
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
          RETURNING id
        `, [
          taskId, cId, cName, own_company_id || null, contractor_contract_id || null, price_list_id || null,
          work_type || 'Монтаж СКС', finalPriceAgreed || 0, deadline || null, finalSpecId,
          finalInstallerFio || '', finalInstallerPhone || '', finalInstallerPass || '', finalAutoNumber || '',
          calcObj ? JSON.stringify(calcObj) : '{}',
          finalPortsCount || 0, distance_km || 0, comment || '',
          order_locked !== undefined ? !!order_locked : false
        ]);
        sid = insRes.rows[0].id;
      }

      if (contractor_contract_id) {
        await tx.query(
          `UPDATE contractor_contracts SET status = 'active', updated_at = NOW() WHERE id = $1 AND status = 'created'`,
          [contractor_contract_id]
        );
      }

      // Синхронизируем подрядчика, собственное юрлицо и историю в таблице tasks атомарно
      const curTaskRes = await tx.query('SELECT contractor FROM tasks WHERE id = $1', [taskId]);
      const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
      const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';

      const wizardEntry = [{
        date: nowRu,
        author: authorName,
        field: 'Смета СМР и поручение подрядчику',
        old: curTaskRes.rows[0] && curTaskRes.rows[0].contractor ? curTaskRes.rows[0].contractor : '—',
        new: `${cName} (Согласовано по смете: ${Math.round(finalPriceAgreed || 0).toLocaleString('ru-RU')} ₽)`
      }];

      const incomingOrderParams = (calcObj && calcObj.order_params) || req.body.order_params || (calculation_details && calculation_details.order_params);
      const rawPatch = incomingOrderParams ? { orderParams: incomingOrderParams } : {};

      await tx.query(`
        UPDATE tasks SET
          contractor = CASE WHEN $8::boolean THEN COALESCE(NULLIF(contractor, ''), $1) ELSE $1 END,
          contractor_id = CASE WHEN $8::boolean THEN COALESCE(contractor_id, $6) ELSE COALESCE($6, contractor_id) END,
          own_company_id = COALESCE($2, own_company_id),
          amount = CASE WHEN (amount IS NULL OR amount = 0) THEN $3 ELSE amount END,
          status = CASE WHEN status IN ('pending', 'new', 'cancelled') THEN 'progress' ELSE status END,
          assignment_status = CASE WHEN assignment_status = 'pending' OR assignment_status IS NULL THEN 'accepted' ELSE assignment_status END,
          macro_status = CASE WHEN (macro_status IS NULL OR macro_status = 'new') THEN 'assigned' ELSE macro_status END,
          stage_num = CASE WHEN (stage_num IS NULL OR stage_num = 0) THEN 1 ELSE stage_num END,
          raw_data = COALESCE(raw_data, '{}'::jsonb) || $7::jsonb,
          history = COALESCE(history, '[]'::jsonb) || $5::jsonb,
          updated_at = NOW()
        WHERE id = $4
      `, [cName, own_company_id || null, price_agreed || 0, taskId, JSON.stringify(wizardEntry), cId || null, JSON.stringify(rawPatch), conflict_mode === 'split']);

      return sid;
    });

    // Возвращаем полный объект субподряда
    const fullRes = await pool.query(`
      SELECT
        s.*,
        oc.name_short AS own_company_name,
        cc.contract_number,
        c.inn AS contractor_inn
      FROM task_subcontracts s
      LEFT JOIN own_companies oc ON s.own_company_id = oc.id
      LEFT JOIN contractor_contracts cc ON s.contractor_contract_id = cc.id
      LEFT JOIN contractors c ON s.contractor_id = c.id
      WHERE s.id = $1
    `, [subcontractId]);

    res.json({
      success: true,
      subcontract: fullRes.rows[0]
    });
  } catch (err) {
    console.error('Error saving subcontract wizard:', err);
    sendError(res, err);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 🏛️ ТАРИФЫ СБЕРБАНКА 2026 И ВХОДНОЙ АУДИТ СМЕТ ЗАКАЗЧИКА
// ─────────────────────────────────────────────────────────────────────────────

export function normalizeSberRegion(rawRegion, rawAddress) {
  const str = `${rawRegion || ''} ${rawAddress || ''}`.toLowerCase();
  if (str.includes('чита') || str.includes('забайкал')) return 'Чита';
  if (str.includes('бурят') || str.includes('улан-уд')) return 'Улан-Удэ';
  if (str.includes('томск')) return 'Томск';
  if (str.includes('ижевск') || str.includes('удмурт')) return 'Ижевск';
  if (str.includes('волог') || str.includes('череповец')) return 'Вологда';
  if (str.includes('курск')) return 'Курск';
  if (str.includes('липецк')) return 'Липецк';
  if (str.includes('анадыр') || str.includes('чукот')) return 'Анадырь';
  if (str.includes('барнаул') || str.includes('алтайский край')) return 'Барнаул';
  if (str.includes('смоленск')) return 'Смоленск';
  if (str.includes('архангельск') || str.includes('северодвинск')) return 'Архангельск';
  if (str.includes('сургут') || str.includes('ханты') || str.includes('хмао') || str.includes('югр')) return 'Ханты-Мансийск Сургут';
  if (str.includes('салехард') || str.includes('уренгой') || str.includes('янао') || str.includes('надым')) return 'Н Уренгой Салехард';
  if (str.includes('орел') || str.includes('орёл')) return 'Орел';
  if (str.includes('горно-алтайск') || str.includes('республика алтай')) return 'Горно-Алтайск';
  if (str.includes('калуг')) return 'Калуга';
  if (str.includes('омск')) return 'Омск';
  if (str.includes('курган')) return 'Курган';
  if (str.includes('ленинградск') || str.includes(' ло ') || str.includes('ло,') || str.includes('выборг') || str.includes('гатчин')) return 'ЛО Санкт-Петербург';
  if (str.includes('петербург') || str.includes('спб')) return 'Санкт-Петербург';
  if (str.includes('кемеров') || str.includes('кузбасс') || str.includes('новокузнецк') || str.includes('белово')) return 'Кемерово';
  if (str.includes('перм') || str.includes('березники')) return 'Пермь';
  if (str.includes('красноярск') || str.includes('норильск')) return 'Красноярск';
  if (str.includes('мурманск')) return 'Мурманск';
  if (str.includes('тула') || str.includes('тульск')) return 'Тула';
  if (str.includes('твер')) return 'Тверь';
  if (str.includes('абакан') || str.includes('хакас')) return 'Абакан';
  if (str.includes('кызыл') || str.includes('тыва') || str.includes('тува')) return 'Кызыл';
  if (str.includes('рязан')) return 'Рязань';
  if (str.includes('калининград')) return 'Калининград';
  if (str.includes('сыктывкар') || str.includes('коми') || str.includes('ухт') || str.includes('воркут') || str.includes('печор') || str.includes('усинск') || str.includes('нарьян-мар')) return 'Сыктывкар';
  if (str.includes('петрозаводск') || str.includes('карели')) return 'Петрозаводск';
  if (str.includes('псков') || str.includes('великие луки')) return 'Псков';
  if (str.includes('новгород') || str.includes('боровичи')) return 'Великий Новгород';
  if (str.includes('луганск') || str.includes('лнр')) return 'Луганск';
  if (str.includes('донецк') || str.includes('днр')) return 'Донецк';
  if (str.includes('крым') || str.includes('симферополь') || str.includes('севастополь')) return 'Симферополь';
  return null;
}

function escapeRegexChars(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findBestRemoteLocation(address, remoteRows, sberRegion) {
  if (!address || !Array.isArray(remoteRows) || !remoteRows.length) return null;
  const addrLower = String(address).toLowerCase().replace(/ё/g, 'е');
  const regStopWords = new Set(
    String(sberRegion || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .split(/[\s,.-]+/)
      .filter(Boolean)
  );
  const stopWords = new Set([
    'россия', 'республика', 'респ', 'область', 'обл', 'край', 'округ', 'район', 'р-н',
    'поселок', 'посёлок', 'деревня', 'город', 'село', 'пгт', 'ул', 'улица', 'пр', 'пр-кт',
    'проспект', 'коми', 'югра', 'хмао', 'янао', 'архангельская', 'вологодская', 'забайкальский',
    'красноярский', 'томская', 'мурманская', 'новгородская', 'псковская', 'карелия', 'бурятия', 'чукотка'
  ]);

  let bestRow = null;
  let bestLen = 0;

  for (const r of remoteRows) {
    const loc = String(r.location_name || '').toLowerCase().replace(/ё/g, 'е');
    if (!loc) continue;
    const keywords = loc
      .split(/[,.\s/()]+/)
      .map(w => w.trim())
      .filter(w => w.length >= 4 && !stopWords.has(w) && !regStopWords.has(w));
    for (const k of keywords) {
      const rx = new RegExp(`(?:^|[^а-яёa-z0-9])${escapeRegexChars(k)}(?:$|[^а-яёa-z0-9])`, 'i');
      if (rx.test(addrLower) && k.length > bestLen) {
        bestLen = k.length;
        bestRow = r;
      }
    }
  }
  return bestRow;
}

export async function performTariffAudit({
  taskId,
  region,
  address,
  workType,
  portsCount,
  amount,
  distanceKm,
  rawData = null,
  contractAgreementNumber = null,
  taskItems = null,
  lines = null
}) {
  const agreementSourceText = contractAgreementNumber || (rawData && rawData['Регион']) || region || '';
  const extractedAgreementId = extractAgreementId(agreementSourceText);
  const fallbackRegion = normalizeSberRegion(region, address);

  const actualAmount = Number(amount || 0);
  const ports = Number(portsCount || 1) > 0 ? Number(portsCount || 1) : 1;
  const dist = Number(distanceKm || 0);

  let sberRegion = null;
  let resolvedBy = null;
  let regionTariffs = [];

  try {
    if (extractedAgreementId) {
      const agRes = await pool.query(
        'SELECT DISTINCT region FROM customer_tariffs WHERE agreement_id_norm = $1 LIMIT 1',
        [extractedAgreementId]
      );
      if (agRes.rows.length) {
        sberRegion = agRes.rows[0].region;
        resolvedBy = 'agreement_id';
      }
    }

    if (!sberRegion && fallbackRegion) {
      sberRegion = fallbackRegion;
      resolvedBy = 'region_name';
    }

    if (sberRegion) {
      const tarRes = await pool.query(
        'SELECT * FROM customer_tariffs WHERE region = $1 ORDER BY is_remote_location ASC, id ASC',
        [sberRegion]
      );
      regionTariffs = tarRes.rows;
    }
  } catch (dbErr) {
    if (dbErr.code !== '42P01') throw dbErr;
  }

  if (!sberRegion || !regionTariffs.length) {
    return {
      status: 'unknown_region',
      badge_class: 'bg-secondary text-white',
      label: 'ℹ️ Индивидуально',
      region: region || 'Не указан',
      sber_region: sberRegion || null,
      agreement_id_norm: extractedAgreementId || null,
      resolved_by: null,
      contract: null,
      contract_agreement_number: null,
      expected_total: actualAmount,
      actual_amount: actualAmount,
      diff: 0,
      diff_percent: 0,
      line_items: [],
      unmatched_lines: [],
      smr: { category: 'СКС', tier: 'до 48', ports, unit_price: 0, expected: 0, work_name: workType || 'Не сопоставлено' },
      road: { type: 'none', price: 0 },
      message: regionTariffs.length === 0 && sberRegion
        ? 'Тарифная сетка Заказчика не загружена в базу данных.'
        : 'Регион не входит в утвержденную сетку Сбербанка на 2026 год либо расценка договорная.'
    };
  }

  const regMetaRow = regionTariffs.find(t => t.contract_agreement_number) || regionTariffs[0];
  const contractNumber = regMetaRow?.contract_agreement_number || 'ГК-СБЕР-2026';
  const agreementIdNorm = regMetaRow?.agreement_id_norm || extractedAgreementId || null;

  // 1. Построчный разбор и сопоставление работ (по work_code и нормализованному имени)
  const parsedLines = parseWorkLinesFromTask({ work_type: workType, in_order: ports }, taskItems || [], lines);
  const lineMatch = matchWorkLinesAgainstTariffs(parsedLines, regionTariffs, { totalPortsHint: ports });
  let lineItems = lineMatch.line_items;
  let unmatchedLines = lineMatch.unmatched_lines;
  const matchedLineCount = lineItems.filter(l => l.matched).length;

  let tier = 'до 48';
  const effectivePorts = lineMatch.effective_ports > 0 ? lineMatch.effective_ports : ports;
  if (effectivePorts >= 49 && effectivePorts <= 96) tier = '49-96';
  else if (effectivePorts >= 97 && effectivePorts <= 144) tier = '97-144';
  else if (effectivePorts > 144) tier = '145+';

  let category = 'СКС';
  const wtLower = (workType || '').toLowerCase();
  if (wtLower.includes('оптик') || wtLower.includes('волокн') || wtLower.includes('os2') || wtLower.includes('om3')) category = 'Оптика';
  else if (wtLower.includes('шкаф') || wtLower.includes('стойк')) category = 'Шкафы';

  let smrExpected = lineMatch.smr_total;
  let smrUnitPrice = 0;
  let smrWorkName = 'Базовая стоимость работ СКС';

  if (matchedLineCount > 0) {
    const firstMatched = lineItems.find(l => l.matched);
    category = firstMatched.work_category || category;
    if (matchedLineCount === 1) {
      smrUnitPrice = firstMatched.unit_price;
      smrWorkName = firstMatched.tariff_work_name || firstMatched.raw_title;
    } else {
      smrUnitPrice = effectivePorts > 0 ? Math.round((smrExpected / effectivePorts) * 100) / 100 : smrExpected;
      smrWorkName = `${matchedLineCount} поз. по тарифу контракта`;
    }
  } else {
    // Fallback на базовую категорию, если work_type не распарсился построчно
    const smrTariff = regionTariffs.find(
      t => !t.is_remote_location && t.work_category === category && t.tier_range === tier
    ) || regionTariffs.find(t => !t.is_remote_location && t.work_code === 'SKS_5E_LE48');
    smrUnitPrice = smrTariff ? Number(smrTariff.price) : 0;
    smrExpected = Math.round(smrUnitPrice * ports * 100) / 100;
    smrWorkName = smrTariff?.work_name || smrWorkName;
  }

  // 2. Логистика: удаленный НП (с учетом точной суммы в поле «Удаленность» или по адресу) либо пояс км
  const remoteRows = regionTariffs.filter(t => t.is_remote_location);
  const distanceRows = regionTariffs.filter(t => !t.is_remote_location && t.work_category === 'Логистика (расстояние)');
  const remoteItem = findBestRemoteLocation(address, remoteRows, sberRegion);

  let roadExpected = 0;
  let roadDetails = null;

  if (dist > 2000) {
    // В выгрузке Сбера в поле «Удаленность» обычно передана уже денежная ставка логистики в рублях
    const exactRemote = remoteItem && Math.abs(Number(remoteItem.price) - dist) <= 100 ? remoteItem : null;
    const exactLogTariff = exactRemote ||
      distanceRows.find(t => Math.abs(Number(t.price) - dist) <= 50) ||
      remoteRows.find(t => Math.abs(Number(t.price) - dist) <= 50);

    if (exactLogTariff) {
      roadExpected = Number(exactLogTariff.price);
      roadDetails = exactLogTariff.is_remote_location
        ? {
            type: 'remote_fixed',
            location: exactLogTariff.location_name,
            work_code: exactLogTariff.work_code,
            price: roadExpected,
            work_name: exactLogTariff.work_name
          }
        : {
            type: 'distance_tier',
            tier: exactLogTariff.tier_range,
            work_code: exactLogTariff.work_code,
            km: dist,
            price: roadExpected
          };
    } else if (remoteItem) {
      roadExpected = Number(remoteItem.price);
      roadDetails = {
        type: 'remote_fixed',
        location: remoteItem.location_name,
        work_code: remoteItem.work_code,
        price: roadExpected,
        work_name: remoteItem.work_name
      };
    } else {
      roadExpected = dist;
      roadDetails = {
        type: 'declared_logistics',
        tier: 'Удаленность по заявке',
        price: roadExpected
      };
    }
  } else if (remoteItem) {
    roadExpected = Number(remoteItem.price);
    roadDetails = {
      type: 'remote_fixed',
      location: remoteItem.location_name,
      work_code: remoteItem.work_code,
      price: roadExpected,
      work_name: remoteItem.work_name
    };
  } else if (dist > 0) {
    let distTier = '0-50 км';
    if (dist > 50 && dist <= 100) distTier = '50-100 км';
    else if (dist > 100 && dist <= 200) distTier = '101-200 км';
    else if (dist > 200 && dist <= 300) distTier = '201-300 км';
    else if (dist > 300 && dist <= 500) distTier = '301-500 км';
    else if (dist > 500 && dist <= 700) distTier = '501-700 км';
    else if (dist > 700) distTier = 'свыше 700 км';

    const distTariff = distanceRows.find(t => t.tier_range === distTier);
    if (distTariff) {
      roadExpected = Number(distTariff.price);
      roadDetails = {
        type: 'distance_tier',
        tier: distTier,
        work_code: distTariff.work_code,
        km: dist,
        price: roadExpected
      };
    } else {
      roadExpected = dist * 70;
      roadDetails = {
        type: 'km_calc',
        km: dist,
        rate: 70,
        price: roadExpected
      };
    }
  }

  const expectedTotal = Math.round((smrExpected + roadExpected) * 100) / 100;
  const diff = Math.round((actualAmount - expectedTotal) * 100) / 100;
  const diffPercent = expectedTotal > 0 ? Math.round((diff / expectedTotal) * 100) : 0;

  const isDirectMatch = Math.abs(diff) <= 100;
  const isSmrOnlyMatch = Math.abs(actualAmount - smrExpected) <= 100;
  const isUnitMatch = smrUnitPrice > 0 && Math.abs(actualAmount - smrUnitPrice) <= 100;

  let status = 'match';
  let badgeClass = 'bg-success text-white';
  let label = '✅ По тарифу Сбера';
  let message = `Смета соответствует утвержденному контракту Сбербанка 2026 (${contractNumber}).`;

  if (actualAmount === 0) {
    status = 'zero';
    badgeClass = 'bg-warning text-dark';
    label = '⚠️ Нет суммы';
    message = `Сумма в заявке не заполнена. Тариф Сбера: ${expectedTotal.toLocaleString('ru-RU')} ₽ (СМР: ${smrExpected.toLocaleString('ru-RU')} ₽ + Дорога: ${roadExpected.toLocaleString('ru-RU')} ₽).`;
  } else if (isDirectMatch || isSmrOnlyMatch || isUnitMatch) {
    status = 'match';
    badgeClass = 'bg-success text-white';
    label = '✅ По тарифу Сбера';
    message = `Смета ${actualAmount.toLocaleString('ru-RU')} ₽ полностью соответствует контракту Сбера (${contractNumber}).`;
  } else if (diff < -100) {
    status = 'underpriced';
    badgeClass = 'bg-danger text-white';
    label = `⚠️ Занижено на ${Math.abs(diffPercent)}% (${Math.abs(Math.round(diff)).toLocaleString('ru-RU')} ₽)`;
    message = `Внимание! Банк занизил смету на ${Math.abs(Math.round(diff)).toLocaleString('ru-RU')} ₽ относительно официального контракта Сбербанка ${contractNumber}. Утвержденный тариф: ${expectedTotal.toLocaleString('ru-RU')} ₽.`;
  } else if (diff > 100) {
    status = 'overpriced';
    badgeClass = 'bg-info text-white';
    label = `🟢 Выше тарифа (+${diffPercent}%)`;
    message = `Сумма в заявке (${actualAmount.toLocaleString('ru-RU')} ₽) выше расчетного тарифа (${expectedTotal.toLocaleString('ru-RU')} ₽). Включены доп. работы или согласованные компенсации.`;
  }

  return {
    status,
    badge_class: badgeClass,
    label,
    message,
    sber_region: sberRegion,
    agreement_id_norm: agreementIdNorm,
    resolved_by: resolvedBy,
    contract_agreement_number: contractNumber,
    actual_amount: actualAmount,
    expected_total: expectedTotal,
    diff,
    diff_percent: diffPercent,
    line_items: lineItems,
    unmatched_lines: unmatchedLines,
    smr: {
      category,
      tier,
      ports: effectivePorts,
      unit_price: smrUnitPrice,
      expected: smrExpected,
      work_name: smrWorkName
    },
    road: roadDetails || { type: 'none', price: 0 }
  };
}

// 0. Загрузить и распарсить Excel-шахматку тарифов Заказчика (.xlsx -> плоская таблица customer_tariffs)
router.post('/customer-tariffs/import-xlsx', authenticateToken, (req, res, next) => {
  const role = String(req.user?.role || '').toLowerCase();
  if (!ADMIN_TARIFF_ROLES.has(role)) {
    return res.status(403).json({ error: 'Загрузка тарифной сетки Заказчика доступна только офисным ролям' });
  }
  next();
}, uploadAttachment.single('file'), async (req, res) => {
  const tmpPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Выберите Excel-файл (.xlsx / .xls) с тарифной сеткой Заказчика' });
    }
    const ext = path.extname(req.file.originalname || '').toLowerCase();
    if (ext !== '.xlsx' && ext !== '.xls') {
      return res.status(400).json({ error: `Неподдерживаемый формат «${ext || 'без расширения'}». Загрузите файл .xlsx` });
    }

    const result = await importSberTariffsFromXlsx(pool, tmpPath, {
      customerTag: req.body?.customerTag || 'ПАО Сбербанк',
      contractTitle: req.body?.contractTitle || req.file.originalname || 'Контракт Сбербанк 2026 (3 категория)'
    });
    res.json(result);
  } catch (err) {
    console.error('Error importing customer tariffs xlsx:', err);
    res.status(400).json({ error: 'Ошибка импорта прайса Заказчика: ' + err.message });
  } finally {
    if (tmpPath) {
      fs.promises.unlink(tmpPath).catch(() => {});
    }
  }
});

// 1. Получить реестр тарифов Сбербанка 2026 (с фильтрацией и пагинацией)
router.get('/customer-tariffs', authenticateToken, async (req, res) => {
  try {
    const { region, category, search, agreement, work_code, limit = 100, offset = 0 } = req.query;
    let sql = 'SELECT * FROM customer_tariffs WHERE 1=1';
    const params = [];

    if (region && region !== 'all') {
      params.push(region);
      sql += ` AND region = $${params.length}`;
    }
    if (agreement && agreement !== 'all') {
      const agId = extractAgreementId(agreement) || String(agreement).trim();
      params.push(agId);
      sql += ` AND agreement_id_norm = $${params.length}`;
    }
    if (work_code && work_code !== 'all') {
      params.push(String(work_code).trim());
      sql += ` AND work_code = $${params.length}`;
    }
    if (category && category !== 'all') {
      params.push(category);
      sql += ` AND work_category = $${params.length}`;
    }
    if (search) {
      params.push(`%${search.trim()}%`);
      sql += ` AND (work_name ILIKE $${params.length} OR work_name_norm ILIKE $${params.length} OR work_code ILIKE $${params.length} OR location_name ILIKE $${params.length} OR contract_agreement_number ILIKE $${params.length} OR agreement_id_norm ILIKE $${params.length})`;
    }

    const countRes = await pool.query(sql.replace('SELECT *', 'SELECT COUNT(*)'), params);
    const total = parseInt(countRes.rows[0].count, 10);

    params.push(parseInt(limit, 10));
    sql += ` ORDER BY is_remote_location ASC, work_category ASC, id ASC LIMIT $${params.length}`;
    params.push(parseInt(offset, 10));
    sql += ` OFFSET $${params.length}`;

    const { rows } = await pool.query(sql, params);
    res.json({ total, rows });
  } catch (err) {
    if (err.code === '42P01') {
      return res.json({ total: 0, rows: [] });
    }
    console.error('Error fetching customer tariffs:', err);
    sendError(res, err);
  }
});

// 2. Получить список 37 регионов Сбербанка с номерами контрактов
router.get('/customer-tariffs/regions', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        region,
        min(contract_agreement_number) AS contract_agreement_number,
        min(agreement_id_norm) AS agreement_id_norm,
        min(contract_title) AS contract_title,
        count(*) AS total_items,
        count(*) FILTER (WHERE is_remote_location = true) AS remote_locations_count,
        min(price) FILTER (WHERE work_category = 'СКС' AND tier_range = 'до 48') AS base_port_price
      FROM customer_tariffs
      GROUP BY region
      ORDER BY region ASC
    `);
    res.json(rows);
  } catch (err) {
    if (err.code === '42P01') {
      return res.json([]);
    }
    console.error('Error fetching tariff regions:', err);
    res.status(500).json({ error: 'Ошибка получения регионов тарифов' });
  }
});

// 3. Выполнить аудит сметы заявки по тарифной сетке Сбербанка
router.post('/customer-tariffs/audit', authenticateToken, async (req, res) => {
  try {
    const { taskId, region, address, workType, portsCount, amount, distanceKm, lines, contractAgreementNumber } = req.body;
    const auditResult = await performTariffAudit({
      taskId,
      region,
      address,
      workType,
      portsCount,
      amount,
      distanceKm,
      lines,
      contractAgreementNumber
    });
    res.json(auditResult);
  } catch (err) {
    console.error('Error auditing tariff:', err);
    sendError(res, err);
  }
});

// 3б. Построчное сопоставление и расчёт сметы по номеру приложения или региону
router.post('/customer-tariffs/match-lines', authenticateToken, async (req, res) => {
  try {
    const { agreementNumber, region, address, lines, workType, portsCount, distanceKm, amount } = req.body || {};
    const auditResult = await performTariffAudit({
      region,
      address,
      workType,
      portsCount,
      amount,
      distanceKm,
      contractAgreementNumber: agreementNumber,
      lines
    });
    res.json(auditResult);
  } catch (err) {
    console.error('Error matching tariff lines:', err);
    sendError(res, err);
  }
});

// 4. Аудит конкретной заявки по ID
router.get('/customer-tariffs/audit-task/:id', authenticateToken, async (req, res) => {
  try {
    const taskRes = await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!taskRes.rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const t = taskRes.rows[0];

    let taskItems = [];
    try {
      const itemsRes = await pool.query('SELECT * FROM task_items WHERE task_id = $1 ORDER BY id ASC', [t.id]);
      taskItems = itemsRes.rows;
    } catch (e) {
      if (e.code !== '42P01') throw e;
    }

    const auditResult = await performTariffAudit({
      taskId: t.id,
      region: t.region,
      address: t.address,
      workType: t.work_type,
      portsCount: t.in_order,
      amount: t.amount,
      distanceKm: t.distance_km,
      rawData: t.raw_data,
      taskItems
    });

    const rawContractAmt = t.raw_data && t.raw_data['Сумма договора'] !== undefined
      ? Number(String(t.raw_data['Сумма договора']).replace(/\s+/g, '').replace(',', '.'))
      : null;

    res.json({
      ...auditResult,
      raw_contract_amount: Number.isFinite(rawContractAmt) ? rawContractAmt : null
    });
  } catch (err) {
    console.error('Error auditing task tariff:', err);
    sendError(res, err);
  }
});

// 5. Создать прайс субподряда из тарифа Сбера по региону с целевой маржой
router.post('/customer-tariffs/generate-subcontract-price', authenticateToken, async (req, res) => {
  try {
    const {
      region,
      name,
      marginPercent = 60,
      contractorId = null,
      isDefault = false
    } = req.body;

    if (!region) return res.status(400).json({ error: 'Регион обязателен' });

    // Получаем тарифы Сбера для указанного региона
    const tariffsRes = await pool.query(`
      SELECT * FROM customer_tariffs
      WHERE region = $1 AND is_remote_location = false
      ORDER BY id ASC
    `, [region]);

    if (!tariffsRes.rows.length) {
      return res.status(404).json({ error: `Тарифы Сбербанка для региона "${region}" не найдены` });
    }

    const subFactor = Math.max(0.1, (100 - Number(marginPercent || 60)) / 100);
    const plName = name || `Прайс субподряда 2026 (${region}) — маржа ${marginPercent}%`;

    const newPlId = await withTx(async (c) => {
      // Создаем новый прайс-лист в contractor_price_lists
      const insPl = await c.query(`
        INSERT INTO contractor_price_lists (name, customer_tag, region, contractor_id, is_default, is_active)
        VALUES ($1, $2, $3, $4, $5, true)
        RETURNING id
      `, [plName, `ПАО Сбербанк (${region})`, region, contractorId ? parseInt(contractorId, 10) : null, !!isDefault]);

      const plId = insPl.rows[0].id;

      // Генерируем элементы прайса
      let sortOrder = 1;
      for (const t of tariffsRes.rows) {
        const origPrice = Number(t.price);
        let pTier1 = Math.round((origPrice * subFactor) / 50) * 50;
        let pTier2 = Math.round((pTier1 * 0.9) / 50) * 50;
        let isVar = t.work_category && t.work_category.includes('Логистика');

        let workCode = t.work_code || ('WORK_' + sortOrder);
        if (!t.work_code) {
          if (t.work_category === 'СКС') workCode = 'PORT_5E_' + (t.tier_range || '1');
          else if (t.work_category === 'Оптика') workCode = 'PORT_OPT_' + (t.tier_range || '1');
          else if (t.work_category === 'Шкафы') workCode = 'CAB_INSTALL_' + sortOrder;
          else if (t.work_category && t.work_category.includes('Логистика')) workCode = 'ROAD_KM_' + sortOrder;
        }

        await c.query(`
          INSERT INTO price_list_items (
            price_list_id, work_code, work_name, unit, price_tier_1, price_tier_2,
            tier_threshold, is_variable_cost, comment, sort_order
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        `, [
          plId,
          workCode,
          t.work_name,
          t.unit || 'шт',
          pTier1,
          pTier2,
          t.tier_range === 'до 48' ? 48 : (t.tier_range === '49-96' ? 96 : 3),
          isVar,
          `Сформирован из тарифа Сбера 2026: ${origPrice.toLocaleString('ru-RU')} ₽ (маржа: ${marginPercent}%)`,
          sortOrder++
        ]);
      }
      return plId;
    });

    res.json({
      success: true,
      priceListId: newPlId,
      name: plName,
      itemsCount: tariffsRes.rows.length
    });
  } catch (err) {
    console.error('Error generating subcontract price from tariffs:', err);
    sendError(res, err);
  }
});

export default router;
