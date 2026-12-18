import express from 'express';
import fs from 'fs';
import path from 'path';
import XLSX from 'xlsx';
import { pool, withTx, httpErr } from '../config/db.js';
import { sendError } from '../utils/sendError.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { STAFF, MGR, isStaffRole } from '../config/roles.js';
import { canAccessTask } from '../middleware/taskAccess.js';
import { resolveOwnCompanyId } from '../services/ownCompany.js';
import { appendHistory, patchRawData } from '../services/taskState.js';

const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function recalcTaskAmount(db, taskId) {
  await db.query(`
    UPDATE tasks t SET amount = s.total
    FROM (
      SELECT SUM(amount_customer) AS total
      FROM task_items
      WHERE task_id = $1 AND COALESCE(price_customer, 0) > 0
    ) s
    WHERE t.id = $1 AND COALESCE(s.total, 0) > 0
  `, [taskId]);
}
import { getOrCreateTaskRoom } from '../services/chatAccess.js';
import { uploadAttachment, UPLOADS_DIR, fixUtf8Filename } from '../middleware/upload.js';
import { rowToTask, safeDate, calcPricePerPort, calcTransport, calcTotal, fmtDate, numToWords, buildApp2, buildInvoice, buildAct, isWorkTaskItem, dedupeWorkTaskItems, getTaskGroupInfo } from '../services/helpers.js';
import { ID_ROLES, ID_STEPS, ID_STAGES, businessDue, hasRole, canStep, canUndo } from '../services/pipeline.js';
import { createNotification, sendEmail } from '../services/notifications.js';
import { cleanAddressDaData } from '../services/dadata.js';
import { runBackgroundGeocoding } from '../services/geoWorker.js';
import { syncSingleTaskSubcontract } from '../scripts/sync_task_subcontracts.js';
import { createTaskSeafileFolder, isSeafileConfigured } from '../services/seafileService.js';
import {
  enqueueArchiveJobs,
  listUserArchiveJobs,
  getUserArchiveFile,
  commitArchiveJobToTask,
  deleteUserArchiveJob
} from '../services/archiveIntakeService.js';
import { generateMaterialSpecExcel } from '../services/materialSpecExcelGenerator.js';
import { recordProvenanceBatch, recordTaskFieldDiff } from '../services/provenanceService.js';

const router = express.Router();

const EXPORT_ROLES = ['admin', 'director', 'manager', 'accountant', 'logistics', 'to_engineer'];
const SAFE_WORKER_RAW_KEYS = [
  'tmcAccepted', 'tmcAcceptedAt', 'tmcAcceptedBy',
  'tmcLogistAccepted', 'tmcLogistAcceptedAt', 'tmcLogistAcceptedBy',
  'photoReportAccepted', 'dataVyhoda', 'smrActualEndDate', 'contractorEndDate',
  'deadline', 'rejectReason', 'rescheduleStatus', 'qcDecision', 'qcNotes'
];
function sanitizeWorkerRawData(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const clean = {};
  for (const k of SAFE_WORKER_RAW_KEYS) {
    if (raw[k] !== undefined) clean[k] = raw[k];
  }
  return clean;
}
function forWorker(task) {
  if (!task || typeof task !== 'object') return task;
  const { history, _history, invoiceInfo, edoNumber, vedoStatus, excelComment, raw_data, rawData, ...rest } = task;
  return {
    ...rest,
    rawData: sanitizeWorkerRawData(rawData ?? raw_data),
    amount: 0,
    tmc: 0,
    tmcRealTotal: 0,
    shipmentsTmcSum: 0,
    shipmentsDeliveryTotal: 0,
    tmcSuppliers: [],
    extras: 0,
    pricePerUnit: 0,
    price_per_unit: 0,
    kmRate: 0,
    distanceKm: 0
  };
}

const WORKER_ROLES_SET = new Set(['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin']);
function isWorkerRole(user) {
  return !isStaffRole(user);
}

let io = null;
router.use((req, res, next) => {
  io = req.app.get('io');
  next();
});

router.get('/tasks/:id/payment-readiness', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id])
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' })
    const t = rowToTask(rows[0])
    const { rows: photoRows } = await pool.query(
      `SELECT 1 FROM task_attachments WHERE task_id=$1 AND type='photo_report' LIMIT 1`, [req.params.id]
    )
    const { rows: notifRows } = await pool.query(
      `SELECT 1 FROM notifications WHERE link=$1 LIMIT 1`, [req.params.id]
    )
    res.json({
      photoReport: photoRows.length > 0,
      notificationSent: notifRows.length > 0,
      supplierOrderSigned: t.supplierOrderSigned,
      supplierIdUploaded: t.supplierIdUploaded,
      overdueReasonProvided: t.overdueDays > 0 ? !!t.overdueReason : true // причина нужна, только если есть просрочка
    })
  } catch(e) { sendError(res, e); }
});

router.get('/tasks', authenticateToken, async (req, res) => {
  try {
    let query = `
      SELECT t.*,
        COALESCE(rm.cnt, 0)::integer AS open_remarks_count,
        COALESCE(sub_agg.subcontracts_count, 0)::integer AS subcontracts_count,
        COALESCE(sub_agg.subcontracts_total_price, 0)::numeric AS subcontracts_total_price,
        COALESCE(sub_agg.subcontracts_ports_sum, 0)::integer AS subcontracts_ports_sum,
        COALESCE(sub_agg.subcontracts_summary, '[]'::json) AS subcontracts_summary,
        COALESCE(ship_agg.shipments_total, 0)::integer AS shipments_total,
        COALESCE(ship_agg.shipments_draft, 0)::integer AS shipments_draft,
        COALESCE(ship_agg.shipments_shipped, 0)::integer AS shipments_shipped,
        COALESCE(ship_agg.shipments_accepted, 0)::integer AS shipments_accepted,
        COALESCE(ship_agg.shipments_carriers, ARRAY[]::text[]) AS shipments_carriers,
        COALESCE(ship_agg.shipments_tracks, ARRAY[]::text[]) AS shipments_tracks,
        COALESCE(ship_agg.shipments_delivery_total, 0)::numeric AS shipments_delivery_total,
        ship_agg.shipments_last_date,
        COALESCE(ship_val_agg.shipments_tmc_sum, 0)::numeric AS shipments_tmc_sum,
        COALESCE(tm_agg.tm_tmc_count, 0)::integer AS tm_tmc_count,
        COALESCE(tm_agg.tm_tmc_total, 0)::numeric AS tm_tmc_total,
        COALESCE(ti_agg.ti_tmc_count, 0)::integer AS ti_tmc_count,
        COALESCE(ti_agg.ti_tmc_total, 0)::numeric AS ti_tmc_total,
        COALESCE(ti_agg.tmc_suppliers, tm_agg.tm_suppliers, ARRAY[]::text[]) AS tmc_suppliers
      FROM tasks t
      LEFT JOIN (
        SELECT task_id, COUNT(*) AS cnt
        FROM remarks
        WHERE resolved_at IS NULL
        GROUP BY task_id
      ) rm ON rm.task_id = t.id
      LEFT JOIN (
        SELECT
          ts.task_id,
          COUNT(*)::integer AS subcontracts_count,
          COALESCE(SUM(ts.price_agreed), 0)::numeric AS subcontracts_total_price,
          COALESCE(SUM(ts.ports_count), 0)::integer AS subcontracts_ports_sum,
          json_agg(
            json_build_object(
              'id', ts.id,
              'contractor_id', ts.contractor_id,
              'contractor_name', COALESCE(ts.contractor_name, ct.name_short, ct.name_full, ''),
              'specialist_id', ts.specialist_id,
              'installer_fio', COALESCE(ts.installer_fio, ''),
              'ports_count', COALESCE(ts.ports_count, 0),
              'price_agreed', COALESCE(ts.price_agreed, 0),
              'contract_number', COALESCE(cc.contract_number, ''),
              'status', ts.status
            ) ORDER BY ts.id
          ) AS subcontracts_summary
        FROM task_subcontracts ts
        LEFT JOIN contractors ct ON ct.id = ts.contractor_id
        LEFT JOIN contractor_contracts cc ON cc.id = ts.contractor_contract_id
        WHERE COALESCE(ts.status, '') NOT IN ('cancelled', 'replaced')
        GROUP BY ts.task_id
      ) sub_agg ON sub_agg.task_id = t.id
      LEFT JOIN (
        SELECT
          ms.task_id,
          COUNT(*)::integer AS shipments_total,
          COUNT(*) FILTER (WHERE ms.status = 'draft')::integer AS shipments_draft,
          COUNT(*) FILTER (WHERE ms.status IN ('shipped', 'in_transit', 'delivered'))::integer AS shipments_shipped,
          COUNT(*) FILTER (WHERE ms.status IN ('accepted', 'accepted_discrepancy'))::integer AS shipments_accepted,
          ARRAY_AGG(DISTINCT NULLIF(TRIM(ms.carrier), '')) FILTER (WHERE NULLIF(TRIM(ms.carrier), '') IS NOT NULL) AS shipments_carriers,
          ARRAY_AGG(DISTINCT NULLIF(TRIM(ms.waybill_number), '')) FILTER (WHERE NULLIF(TRIM(ms.waybill_number), '') IS NOT NULL) AS shipments_tracks,
          COALESCE(SUM(ms.delivery_cost), 0)::numeric AS shipments_delivery_total,
          MAX(ms.shipment_date) AS shipments_last_date
        FROM material_shipments ms
        WHERE COALESCE(ms.status, '') <> 'cancelled'
        GROUP BY ms.task_id
      ) ship_agg ON ship_agg.task_id = t.id
      LEFT JOIN (
        SELECT
          ms.task_id,
          COALESCE(SUM(COALESCE(si.shipped_qty, 0) * COALESCE(si.price_snapshot, 0)), 0)::numeric AS shipments_tmc_sum
        FROM material_shipment_items si
        JOIN material_shipments ms ON ms.id = si.shipment_id
        WHERE COALESCE(ms.status, '') <> 'cancelled'
        GROUP BY ms.task_id
      ) ship_val_agg ON ship_val_agg.task_id = t.id
      LEFT JOIN (
        SELECT
          tm.task_id,
          COUNT(*)::integer AS tm_tmc_count,
          COALESCE(SUM(COALESCE(NULLIF(tm.fact_qty, 0), tm.plan_qty, 0) * COALESCE(tm.price, 0)), 0)::numeric AS tm_tmc_total,
          ARRAY_AGG(DISTINCT NULLIF(TRIM(COALESCE(sc.name_short, tm.supplier)), '')) FILTER (WHERE NULLIF(TRIM(COALESCE(sc.name_short, tm.supplier)), '') IS NOT NULL) AS tm_suppliers
        FROM task_materials tm
        LEFT JOIN contractors sc ON sc.id = tm.supplier_contractor_id
        WHERE LOWER(COALESCE(tm.source, '')) <> 'excel_summary_work'
          AND (
            tm.material_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(tm.article, '')), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(tm.supplier, '')), '') IS NOT NULL
            OR tm.supplier_contractor_id IS NOT NULL
            OR LOWER(COALESCE(tm.source, '')) IN ('items_excel', 'spec_excel', 'typical', 'task_materials', 'manual_material', 'installer_purchased')
          )
        GROUP BY tm.task_id
      ) tm_agg ON tm_agg.task_id = t.id
      LEFT JOIN (
        SELECT
          ti.task_id,
          COUNT(*)::integer AS ti_tmc_count,
          COALESCE(SUM(COALESCE(ti.quantity, 0) * COALESCE(NULLIF(ti.price_contractor, 0), ti.price_customer, 0)), 0)::numeric AS ti_tmc_total,
          ARRAY_AGG(DISTINCT NULLIF(TRIM(COALESCE(sc.name_short, ti.supplier)), '')) FILTER (WHERE NULLIF(TRIM(COALESCE(sc.name_short, ti.supplier)), '') IS NOT NULL) AS tmc_suppliers
        FROM task_items ti
        LEFT JOIN contractors sc ON sc.id = ti.supplier_contractor_id
        WHERE LOWER(COALESCE(ti.source, '')) <> 'excel_summary_work'
          AND (
            ti.material_id IS NOT NULL
            OR NULLIF(TRIM(COALESCE(ti.article_plan, ti.article)), '') IS NOT NULL
            OR NULLIF(TRIM(COALESCE(sc.name_short, ti.supplier)), '') IS NOT NULL
            OR ti.supplier_contractor_id IS NOT NULL
            OR LOWER(COALESCE(ti.source, '')) IN ('items_excel', 'spec_excel', 'typical', 'task_materials', 'manual_material', 'installer_purchased')
          )
        GROUP BY ti.task_id
      ) ti_agg ON ti_agg.task_id = t.id
    `;
    let params = [];

    // Загружаем актуальный профиль пользователя из БД (с привязкой к specialists и contractors)
    let dbUser = req.user;
    if (req.user && req.user.id) {
      const { rows: uRows } = await pool.query(`
        SELECT u.id, u.username, u.role, u.full_name,
               COALESCE(u.contractor_id, s.contractor_id) AS contractor_id,
               COALESCE(u.specialist_id, s.id) AS specialist_id,
               u.assigned_regions,
               c.name_short AS contractor_name
        FROM users u
        LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
        LEFT JOIN contractors c ON c.id = COALESCE(u.contractor_id, s.contractor_id)
        WHERE u.id = $1
        LIMIT 1
      `, [req.user.id]);
      if (uRows.length) dbUser = uRows[0];
    }

    const role = String(dbUser?.role || req.user?.role || '').toLowerCase();
    const isStaff = isStaffRole({ role });
    const isWorker = !isStaff;
    const isContractorAdmin = (role === 'contractor_admin');

    let whereConditions = [];

    // Если зашел не-офисный пользователь (монтажник / кабинет подрядчика):
    // строгий фильтр по contractor_id, exact assignee, или task_subcontracts
    if (isWorker) {
      const contractorId = dbUser.contractor_id ? parseInt(dbUser.contractor_id, 10) : null;
      const specialistId = dbUser.specialist_id ? parseInt(dbUser.specialist_id, 10) : null;
      const fullName = (dbUser.full_name || '').trim();

      params.push(contractorId, fullName, dbUser.id, specialistId);
      whereConditions.push(`(
        ($1::int IS NOT NULL AND t.contractor_id = $1::int)
        OR ($2::text <> '' AND LOWER(TRIM(COALESCE(t.assignee, ''))) = LOWER($2::text))
        OR EXISTS (
          SELECT 1 FROM task_subcontracts ts
          WHERE ts.task_id = t.id
            AND COALESCE(ts.status, '') NOT IN ('cancelled', 'replaced')
            AND (
              ($1::int IS NOT NULL AND ts.contractor_id = $1::int)
              OR ($4::int IS NOT NULL AND ts.specialist_id = $4::int)
              OR ts.specialist_id IN (SELECT id FROM specialists WHERE user_id = $3::int)
            )
        )
      )`);
    } else if (role === 'manager') {
      const managerOrConditions = [];
      const userId = dbUser.id;
      const fullName = (dbUser.full_name || '').trim();
      const username = (dbUser.username || '').trim();

      // t.manager_id = $N (по user.id)
      params.push(userId);
      managerOrConditions.push(`t.manager_id = $${params.length}`);

      if (fullName.length >= 3) {
        params.push(fullName);
        managerOrConditions.push(`t.manager ILIKE '%' || $${params.length} || '%'`);
      }

      if (username.length >= 3) {
        params.push(username);
        managerOrConditions.push(`t.manager = $${params.length}`);
      }

      // assigned_regions
      let regionsArr = [];
      if (Array.isArray(dbUser.assigned_regions)) {
        regionsArr = dbUser.assigned_regions.map(r => String(r).trim()).filter(Boolean);
      } else if (typeof dbUser.assigned_regions === 'string' && dbUser.assigned_regions.trim()) {
        regionsArr = dbUser.assigned_regions.split(/[,;]+/).map(r => r.trim()).filter(Boolean);
      }
      if (regionsArr.length > 0) {
        params.push(regionsArr);
        managerOrConditions.push(`t.region = ANY($${params.length}::text[])`);
      }

      if (managerOrConditions.length > 0) {
        whereConditions.push(`(${managerOrConditions.join(' OR ')})`);
      }
    }

    if (whereConditions.length > 0) {
      query += ` WHERE ${whereConditions.join(' AND ')}`;
    }

    query += ' ORDER BY t.created_at';
    const { rows } = await pool.query(query, params);
    
    // Если не-офисная роль — скрываем коммерческую/финансовую информацию заказчика
    const tasks = rows.map(r => {
      let task = rowToTask(r);
      if (isWorker) {
        if (Array.isArray(task.subcontractsSummary)) {
          const userCid = dbUser.contractor_id;
          const userFio = (dbUser.full_name || '').toLowerCase().trim();
          const userSpecId = dbUser.specialist_id;
          task.subcontractsSummary = task.subcontractsSummary.filter(s => {
            if (isContractorAdmin && userCid && Number(s.contractor_id) === Number(userCid)) return true;
            if (userSpecId && Number(s.specialist_id) === Number(userSpecId)) return true;
            if (userFio && s.installer_fio && s.installer_fio.trim().toLowerCase() === userFio) return true;
            return false;
          });
          task.subcontractsCount = task.subcontractsSummary.length;
          task.subcontractsTotalPrice = task.subcontractsSummary.reduce((acc, s) => acc + (Number(s.price_agreed) || 0), 0);
          task.subcontractsPortsSum = task.subcontractsSummary.reduce((acc, s) => acc + (Number(s.ports_count) || 0), 0);
          task.subcontracts_summary = task.subcontractsSummary;
          task.subcontracts_count = task.subcontractsCount;
          task.subcontracts_total_price = task.subcontractsTotalPrice;
          task.subcontracts_ports_sum = task.subcontractsPortsSum;
        }
        task = forWorker(task);
      }
      return task;
    });

    res.json(tasks);
  } catch(e) { sendError(res, e); }
});

// Получение одной заявки по ID
router.get('/tasks/:id', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count,
        COALESCE(sub_agg.subcontracts_count, 0)::integer AS subcontracts_count,
        COALESCE(sub_agg.subcontracts_total_price, 0)::numeric AS subcontracts_total_price,
        COALESCE(sub_agg.subcontracts_ports_sum, 0)::integer AS subcontracts_ports_sum,
        COALESCE(sub_agg.subcontracts_summary, '[]'::json) AS subcontracts_summary
      FROM tasks t
      LEFT JOIN (
        SELECT
          ts.task_id,
          COUNT(*)::integer AS subcontracts_count,
          COALESCE(SUM(ts.price_agreed), 0)::numeric AS subcontracts_total_price,
          COALESCE(SUM(ts.ports_count), 0)::integer AS subcontracts_ports_sum,
          json_agg(
            json_build_object(
              'id', ts.id,
              'contractor_id', ts.contractor_id,
              'contractor_name', COALESCE(ts.contractor_name, ct.name_short, ct.name_full, ''),
              'specialist_id', ts.specialist_id,
              'installer_fio', COALESCE(ts.installer_fio, ''),
              'ports_count', COALESCE(ts.ports_count, 0),
              'price_agreed', COALESCE(ts.price_agreed, 0),
              'contract_number', COALESCE(cc.contract_number, ''),
              'status', ts.status
            ) ORDER BY ts.id
          ) AS subcontracts_summary
        FROM task_subcontracts ts
        LEFT JOIN contractors ct ON ct.id = ts.contractor_id
        LEFT JOIN contractor_contracts cc ON cc.id = ts.contractor_contract_id
        WHERE COALESCE(ts.status, '') NOT IN ('cancelled', 'replaced')
        GROUP BY ts.task_id
      ) sub_agg ON sub_agg.task_id = t.id
      WHERE t.id = $1
    `, [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });

    let task = rowToTask(rows[0]);

    // Загружаем актуальный профиль пользователя из БД (с привязкой к specialists и contractors)
    let dbUser = req.user;
    if (req.user && req.user.id) {
      const { rows: uRows } = await pool.query(`
        SELECT u.id, u.username, u.role, u.full_name,
               COALESCE(u.contractor_id, s.contractor_id) AS contractor_id,
               COALESCE(u.specialist_id, s.id) AS specialist_id,
               u.assigned_regions,
               c.name_short AS contractor_name
        FROM users u
        LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
        LEFT JOIN contractors c ON c.id = COALESCE(u.contractor_id, s.contractor_id)
        WHERE u.id = $1
        LIMIT 1
      `, [req.user.id]);
      if (uRows.length) dbUser = uRows[0];
    }

    const role = String(dbUser?.role || req.user?.role || '').toLowerCase();
    const isWorker = !isStaffRole({ role });

    // Доступ к заявке для не-офисных ролей проверен глобальным requireTaskAccess;
    // здесь дополнительно применяем фильтр менеджера и скрытие коммерческих полей для исполнителя.
    if (isWorker) {
      task = forWorker(task);
    } else if (role === 'manager') {
      const uFullName = (dbUser.full_name || '').trim();
      const uUsername = (dbUser.username || '').trim();
      let regionsArr = [];
      if (Array.isArray(dbUser.assigned_regions)) {
        regionsArr = dbUser.assigned_regions.map(r => String(r).trim().toLowerCase()).filter(Boolean);
      } else if (typeof dbUser.assigned_regions === 'string' && dbUser.assigned_regions.trim()) {
        regionsArr = dbUser.assigned_regions.split(/[,;]+/).map(r => r.trim().toLowerCase()).filter(Boolean);
      }

      const isManagerAssigned = (
        (task.manager_id && Number(task.manager_id) === Number(dbUser.id)) ||
        (uFullName && task.manager && task.manager.toLowerCase().includes(uFullName.toLowerCase())) ||
        (uUsername && task.manager && task.manager.toLowerCase().includes(uUsername.toLowerCase())) ||
        (task.region && regionsArr.length > 0 && regionsArr.includes(String(task.region).trim().toLowerCase()))
      );

      if (!isManagerAssigned && (task.manager_id || task.manager)) {
        return res.status(403).json({ error: 'Доступ ограничен: данная заявка закреплена за другим менеджером' });
      }
    }

    res.json(task);
  } catch(e) {
    sendError(res, e);
  }
});

// Получение чата и сообщений по конкретной заявке
router.get('/tasks/:id/chat', authenticateToken, async (req, res) => {
  try {
    const taskId = req.params.id;
    if (!(await canAccessTask(req.user, taskId))) {
      return res.status(403).json({ error: 'Нет доступа к чату этой заявки' });
    }
    const room = await getOrCreateTaskRoom(taskId);
    if (!room) {
      return res.status(404).json({ error: 'Заявка не найдена' });
    }
    const { rows: messages } = await pool.query(`
      SELECT m.id, m.room_id, m.sender_id, m.message_text, m.attachments, m.created_at,
             u.full_name, u.username, u.avatar_url, u.role
      FROM chat_messages m
      LEFT JOIN users u ON u.id = m.sender_id
      WHERE m.room_id = $1
      ORDER BY m.created_at ASC
      LIMIT 250
    `, [room.id]);
    res.json({ room, messages });
  } catch(e) {
    sendError(res, e);
  }
});

// Создание одиночной заявки вручную (или через ИИ)
router.post('/tasks', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics', 'to_engineer'), async (req, res) => {
  try {
    const t = req.body;
    
    // Проверка обязательного поля
    if (!t.id || t.id.trim() === '') {
      return res.status(400).json({ error: 'Номер заявки обязателен' });
    }

    const cleanId = t.id.trim();

    // Проверяем, нет ли уже такой заявки в базе
    const { rows: existing } = await pool.query('SELECT id FROM tasks WHERE id=$1', [cleanId]);
    if (existing.length > 0) {
      return res.status(400).json({ error: `Заявка с номером ${cleanId} уже существует в базе` });
    }

    const edoVal = (t.edoNumber || t.edo_number) ? String(t.edoNumber || t.edo_number).trim() : null;
    if (edoVal && /^\d{5,15}$/.test(edoVal) && !t.allowDuplicateEdo) {
      const { rows: dupEdoRows } = await pool.query(
        'SELECT id, address FROM tasks WHERE edo_number = $1 LIMIT 1',
        [edoVal]
      );
      if (dupEdoRows.length > 0) {
        return res.status(409).json({
          error: `Заявка с № ЭДО ${edoVal} уже существует в базе (№ ${dupEdoRows[0].id})`,
          code: 'DUPLICATE_EDO',
          existingTaskId: dupEdoRows[0].id
        });
      }
    }

    let contractId = (t.contractId || t.contract_id) ? Number(t.contractId || t.contract_id) : null;
    let ownCompanyId = (t.ownCompanyId || t.own_company_id) ? Number(t.ownCompanyId || t.own_company_id) : null;
    let customerName = t.customer || null;

    if (contractId) {
      const { rows: cRows } = await pool.query(
        `SELECT id, customer_name, our_entity_name, own_company_id, amount, contacts_raw, our_entity_region, delivery_place 
         FROM contracts WHERE id = $1`, [contractId]
      );
      if (cRows.length > 0) {
        const c = cRows[0];
        if (!customerName || customerName === 'ПАО Сбербанк' || customerName.trim() === '') {
          customerName = c.customer_name || customerName;
        }
        if (!ownCompanyId) {
          if (c.own_company_id) {
            ownCompanyId = c.own_company_id;
          } else if (c.our_entity_name) {
            ownCompanyId = await resolveOwnCompanyId(pool, c.our_entity_name);
          }
        }
        if (!t.contact && c.contacts_raw) {
          t.contact = c.contacts_raw;
        }
        if (!t.region && c.our_entity_region) {
          t.region = c.our_entity_region;
        }
        if (!t.address && c.delivery_place) {
          t.address = c.delivery_place;
        }
      }
    } else {
      // 1. Поиск по прямому номеру контракта Заказчика (например 5000...) в номере, регионе или ТЗ
      const rawText = String(t.region || '') + ' ' + String(cleanId) + ' ' + String(t.comment || '');
      const mNum = rawText.match(/\b(5000\d{7}|\d{7,12})\b/);
      if (mNum) {
        const cnDigits = mNum[1].replace(/\D/g, '');
        const { rows: matchedNum } = await pool.query(`
          SELECT c.id, c.our_entity_name, c.customer_name, ca.id AS matched_ag_id 
          FROM contracts c
          LEFT JOIN contract_agreements ca
            ON ca.contract_id = c.id
           AND (regexp_replace(COALESCE(ca.external_number, ''), '[^0-9]', '', 'g') = $1 OR ca.region ILIKE $2)
          WHERE regexp_replace(COALESCE(c.contract_number, ''), '[^0-9]', '', 'g') = $1
             OR COALESCE(c.contract_number, '') ILIKE $3
             OR EXISTS (
               SELECT 1 FROM contract_agreements ca2
               WHERE ca2.contract_id = c.id
                 AND regexp_replace(COALESCE(ca2.external_number, ''), '[^0-9]', '', 'g') = $1
             )
          LIMIT 1
        `, [cnDigits, `%${t.region || ''}%`, `%${cnDigits}%`]);
        if (matchedNum.length > 0) {
          contractId = matchedNum[0].id;
          if (matchedNum[0].matched_ag_id && !t.contract_agreement_id) {
            t.contract_agreement_id = matchedNum[0].matched_ag_id;
          }
          if (!customerName) customerName = matchedNum[0].customer_name;
          if (!ownCompanyId && matchedNum[0].our_entity_name) {
            ownCompanyId = await resolveOwnCompanyId(pool, matchedNum[0].our_entity_name);
          }
        }
      }

      // 2. Поиск по Заказчику + Региону
      if (!contractId && t.region) {
        const { rows: matchedReg } = await pool.query(`
          SELECT c.id, c.our_entity_name, c.customer_name, ca.id AS matched_ag_id
          FROM contracts c
          JOIN contract_agreements ca ON ca.contract_id = c.id
          WHERE (ca.region ILIKE $1 OR ca.city ILIKE $1 OR c.delivery_place ILIKE $1)
            AND ($2::text IS NULL OR c.customer_name ILIKE $2)
          LIMIT 1
        `, [`%${t.region.trim()}%`, customerName ? `%${customerName}%` : null]);
        if (matchedReg.length > 0) {
          contractId = matchedReg[0].id;
          if (matchedReg[0].matched_ag_id && !t.contract_agreement_id) {
            t.contract_agreement_id = matchedReg[0].matched_ag_id;
          }
          if (!customerName) customerName = matchedReg[0].customer_name;
          if (!ownCompanyId && matchedReg[0].our_entity_name) {
            ownCompanyId = await resolveOwnCompanyId(pool, matchedReg[0].our_entity_name);
          }
        }
      }
    }

    if (!customerName && (/^(СЗБ|ВВБ|СИБ|УБ|ЦА)-/i.test(cleanId) || String(t.sheet || '').includes('Сбер'))) {
      customerName = 'ПАО Сбербанк';
      if (!ownCompanyId) ownCompanyId = await resolveOwnCompanyId(pool, 'к10');
    }
    const contractLot = (t.contractLot || t.contract_lot) ? Number(t.contractLot || t.contract_lot) : null;
    const contractAgreementId = (t.contractAgreementId || t.contract_agreement_id) ? Number(t.contractAgreementId || t.contract_agreement_id) : null;
    const effectiveCustomer = customerName || t.customer || (/^(СЗБ|ВВБ|СИБ|УБ|ЦА)-/i.test(cleanId) ? 'ПАО Сбербанк' : '—');
    const contractorVal = t.contractor ? String(t.contractor).trim() : null;
    const assigneeVal = t.assignee ? String(t.assignee).trim() : null;
    const initStatus = (contractorVal || assigneeVal) ? 'progress' : (t.status || 'pending');
    const initMacro = contractorVal ? 'assigned' : 'new';
    const initStageNum = contractorVal ? 1 : 0;
    const obslVal = (t.obsledovanie !== undefined && t.obsledovanie !== null && String(t.obsledovanie).trim() !== '')
      ? String(t.obsledovanie).trim()
      : null;
    const distVal = Math.max(0, Number(t.distanceKm ?? t.distance_km) || 0);

    await pool.query(`
      INSERT INTO tasks (
        id, vsp, manager, contact, region, address, work_type, amount, price_per_unit,
        in_order, fact, date_zayavki, deadline, tech_link, invoice_info, comment,
        status, priority, archived, stage, customer, contract_id, contract_lot, own_company_id, contract_agreement_id,
        contractor, assignee, macro_status, stage_num, edo_number, obsledovanie, distance_km
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, 'medium', false, 'request', $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)
    `, [
      cleanId, 
      t.vsp || null, 
      t.manager || null,
      t.contact || null,
      t.region || null, 
      t.address || null, 
      t.workType || null,
      Math.max(0, Number(t.amount) || 0), 
      Math.max(0, Number(t.pricePerUnit) || 0),
      Math.max(0, Number(t.inOrder) || 0), 
      t.fact !== null && t.fact !== undefined && t.fact !== '' ? Math.max(0, Number(t.fact)) : null,
      safeDate(t.dateZayavki), 
      safeDate(t.deadline),
      t.techLink || null, 
      t.invoiceInfo || null, 
      t.comment || null,
      initStatus,
      effectiveCustomer,
      contractId,
      contractLot,
      ownCompanyId,
      contractAgreementId,
      contractorVal,
      assigneeVal,
      initMacro,
      initStageNum,
      edoVal,
      obslVal,
      distVal
    ]);

    // Сразу после создания пробуем найти координаты в фоне
    runBackgroundGeocoding();

    res.json({ success: true, id: cleanId });
  } catch(e) { 
    console.error('POST task error:', e.message); 
    sendError(res, e);
  }
});

router.put('/tasks/:id', authenticateToken, async (req, res) => {
  try {
    const d = req.body;
    const role = req.user ? String(req.user.role || '').toLowerCase() : '';
    const isAdminOrDirector = role === 'admin' || role === 'director';

    const { rows: currentRows } = await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!currentRows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const currentTask = currentRows[0];

    // Защита полей от несанкционированного изменения по ролям (fail-closed)
    delete d._history;
    delete d.history;

    const FIELDS_BY_ROLE = {
      installer: ['fact', 'dataVyhoda', 'data_vyhoda', 'smrActualEndDate', 'smr_actual_end_date', 'statusSmr', 'status_smr', 'obsledovanie', 'dostup', 'priemka', 'assignmentStatus'],
      worker: null,
      contractor_admin: null,
      contractor: null,
      designer: ['materialsLink', 'idLink', 'supplierIdUploaded', 'techLink', 'comment', 'idStatus'],
      logistics: ['tmc', 'comment', 'supplierOrderSigned', 'dostup', 'statusSupply'],
      accountant: ['edoNumber', 'invoiceInfo', 'vedoStatus', 'oplata', 'comment', 'statusFinance']
    };
    FIELDS_BY_ROLE.worker = FIELDS_BY_ROLE.installer;
    FIELDS_BY_ROLE.contractor_admin = FIELDS_BY_ROLE.installer;
    FIELDS_BY_ROLE.contractor = FIELDS_BY_ROLE.installer;

    if (!MGR.includes(role)) {
      const allowed = FIELDS_BY_ROLE[role] || [];
      for (const k of Object.keys(d)) {
        if (!allowed.includes(k)) {
          delete d[k];
        }
      }
    }
    // Если меняется исполнитель — подтягиваем организацию только если подрядчик еще не был назначен
    if (!d.contractor && d.assignee !== undefined && d.assignee) {
      try {
        const { rows: workerRows } = await pool.query(
          `SELECT c.name_short FROM users u JOIN contractors c ON c.id = u.contractor_id WHERE u.full_name = $1 AND u.role IN ('worker', 'installer') LIMIT 1`,
          [d.assignee]
        );
        if (workerRows[0]) d.contractor = workerRows[0].name_short;
      } catch(e) { console.error('Auto-contractor lookup error:', e.message); }
    }
    if (d.assignee !== undefined && d.assignee && !d.assignmentStatus && !d.assignment_status) {
      d.assignmentStatus = 'pending';
    }

    // Синхронизация macro_status и stage_num
    const macroToStage = {
      new: 0,
      assigned: 1,
      install: 2,
      id_in_progress: 4,
      id_delivered: 5,
      accepted: 7,
      billing: 8,
      paid: 9
    };
    const stageToMacro = (sNum) => {
      const n = parseInt(sNum, 10);
      if (n >= 9) return 'paid';
      if (n >= 8) return 'billing';
      if (n >= 7) return 'accepted';
      if (n >= 5) return 'id_delivered';
      if (n >= 3) return 'id_in_progress';
      if (n >= 2) return 'install';
      if (n >= 1) return 'assigned';
      return 'new';
    };

    let targetStageNum = d.stageNum !== undefined && d.stageNum !== null ? Number(d.stageNum) : null;
    let targetMacroStatus = d.macroStatus || null;

    if (targetMacroStatus && targetStageNum === null) {
      targetStageNum = macroToStage[targetMacroStatus.toLowerCase()] ?? null;
    } else if (targetStageNum !== null && !targetMacroStatus) {
      targetMacroStatus = stageToMacro(targetStageNum);
    }

    const currentContractor = currentTask && currentTask.contractor ? String(currentTask.contractor).trim() : '';
    const hasContractor = d.contractor !== undefined;
    const cleanContractor = hasContractor ? (d.contractor ? String(d.contractor).trim() : null) : null;
    const effectiveContractor = hasContractor ? cleanContractor : (currentContractor || null);

    const currentAssignee = currentTask && currentTask.assignee ? String(currentTask.assignee).trim() : '';
    const hasAssignee = d.assignee !== undefined;
    const cleanAssignee = hasAssignee ? (d.assignee ? String(d.assignee).trim() : null) : null;
    const effectiveAssignee = hasAssignee ? cleanAssignee : (currentAssignee || null);

    // Если на заявке есть подрядчик, а макростатус еще new — автоматически переводим в assigned (Этап 1)
    if (effectiveContractor) {
      if (!targetMacroStatus || targetMacroStatus === 'new') {
        const curMacro = currentTask.macro_status || 'new';
        if (curMacro === 'new') {
          targetMacroStatus = 'assigned';
          if (targetStageNum === null || targetStageNum === 0) targetStageNum = 1;
        }
      }
    } else if (hasContractor && !cleanContractor) {
      // Подрядчик был явно снят с заявки
      if (targetMacroStatus === 'assigned' || (!targetMacroStatus && currentTask.macro_status === 'assigned')) {
        targetMacroStatus = 'new';
        targetStageNum = 0;
      }
    }

    const hasStageNum = targetStageNum !== null;

    // Синхронизация основного статуса задачи (status: pending / progress / done / paid)
    let targetStatus = d.status || null;
    if (!targetStatus) {
      if (targetMacroStatus) {
        const msLow = targetMacroStatus.toLowerCase();
        if (['paid', 'billing', 'accepted', 'done'].includes(msLow)) {
          targetStatus = 'done';
        } else if (['assigned', 'install', 'review', 'id_in_progress', 'id_delivered'].includes(msLow)) {
          targetStatus = 'progress';
        } else if (msLow === 'new') {
          targetStatus = (effectiveContractor || effectiveAssignee) ? 'progress' : 'pending';
        }
      } else if (effectiveContractor || effectiveAssignee) {
        if (currentTask.status === 'pending') {
          targetStatus = 'progress';
        }
      } else if (hasContractor && !cleanContractor && !effectiveAssignee) {
        if (currentTask.status === 'progress' && (!currentTask.macro_status || currentTask.macro_status === 'assigned' || currentTask.macro_status === 'new')) {
          targetStatus = 'pending';
        }
      }
    }

    // Защита от рассинхрона: если у заявки есть подрядчик или ПМ, она не должна висеть в "pending"
    if ((effectiveContractor || effectiveAssignee) && (targetStatus === 'pending' || (!targetStatus && currentTask.status === 'pending'))) {
      targetStatus = 'progress';
    }

    // --- АВТОМАТИЧЕСКАЯ ФИКСАЦИЯ ВСЕХ ИЗМЕНЕНИЙ В ЖУРНАЛ ИСТОРИИ ---
    function formatHistoryValue(val) {
      if (val === null || val === undefined || val === '') return '—';
      if (typeof val === 'boolean') return val ? 'Да' : 'Нет';
      if (val instanceof Date) return val.toLocaleDateString('ru-RU');
      if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
        return val.slice(0, 10).split('-').reverse().join('.');
      }
      const str = String(val).trim();
      const DICT = {
        pending: 'Не распределено',
        progress: 'В работе',
        done: 'Завершено',
        paid: 'Оплачено',
        cancelled: 'Отменено',
        new: 'Новая заявка',
        assigned: 'Назначен подрядчик',
        install: 'В монтаже (выход на объект)',
        review: 'Проверка СМР',
        id_in_progress: 'Подготовка ИД',
        id_delivered: 'ИД передана заказчику',
        accepted: 'Принято заказчиком',
        billing: 'Выставлен счёт',
        in_progress: 'В процессе монтажа',
        issues: 'Есть замечания'
      };
      return DICT[str.toLowerCase()] || str;
    }

    const newHistoryEntries = [];
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';

    const checkChange = (label, oldVal, newVal) => {
      const oldFmt = formatHistoryValue(oldVal);
      const newFmt = formatHistoryValue(newVal);
      if (oldFmt !== newFmt) {
        newHistoryEntries.push({
          date: nowRu,
          author: authorName,
          field: label,
          old: oldFmt,
          new: newFmt
        });
      }
    };

    if (targetStatus !== null && targetStatus !== undefined) checkChange('Статус заявки', currentTask.status, targetStatus);
    if (targetMacroStatus !== null && targetMacroStatus !== undefined) checkChange('Макростатус / Этап', currentTask.macro_status, targetMacroStatus);
    if (targetStageNum !== null && targetStageNum !== undefined) checkChange('Номер этапа', currentTask.stage_num, targetStageNum);
    if (hasContractor) checkChange('Подрядчик', currentTask.contractor, cleanContractor);
    if (d.assignee !== undefined) checkChange('Исполнитель (ПМ)', currentTask.assignee, d.assignee);
    if (d.controller !== undefined) checkChange('Контролёр', currentTask.controller, d.controller);
    if (d.dataVyhoda !== undefined || d.data_vyhoda !== undefined) checkChange('Дата выхода на объект', currentTask.data_vyhoda, safeDate(d.dataVyhoda || d.data_vyhoda));
    if (d.smrActualEndDate !== undefined || d.smr_actual_end_date !== undefined) checkChange('Фактическая дата завершения СМР', currentTask.smr_actual_end_date, safeDate(d.smrActualEndDate || d.smr_actual_end_date));
    if (d.statusSmr !== undefined || d.status_smr !== undefined) checkChange('Статус СМР', currentTask.status_smr, d.statusSmr || d.status_smr);
    if (d.fact !== undefined && d.fact !== null) checkChange('Факт (портов)', currentTask.fact, d.fact !== '' ? Number(d.fact) : null);
    if (d.inOrder !== undefined && d.inOrder !== null) checkChange('В заказе (портов)', currentTask.in_order, d.inOrder !== '' ? Number(d.inOrder) : null);
    if (d.deadline !== undefined) checkChange('Срок окончания работ', currentTask.deadline, safeDate(d.deadline));
    if (d.amount !== undefined && d.amount !== null) checkChange('Сумма договора', currentTask.amount, d.amount !== '' ? Number(d.amount) : null);
    if (d.pricePerUnit !== undefined && d.pricePerUnit !== null) checkChange('Цена за ед.', currentTask.price_per_unit, d.pricePerUnit !== '' ? Number(d.pricePerUnit) : null);
    if (d.kmRate !== undefined && d.kmRate !== null) checkChange('Ставка за км', currentTask.km_rate, d.kmRate !== '' ? Number(d.kmRate) : null);
    if (d.distanceKm !== undefined && d.distanceKm !== null) checkChange('Доплата за удаленность (₽)', currentTask.distance_km, d.distanceKm !== '' ? Number(d.distanceKm) : null);
    if (d.realDistanceKm !== undefined && d.realDistanceKm !== null) checkChange('Километраж дороги (км)', currentTask.real_distance_km, d.realDistanceKm !== '' ? Number(d.realDistanceKm) : null);
    if (d.tmc !== undefined && d.tmc !== null) checkChange('Сумма ТМЦ', currentTask.tmc, d.tmc !== '' ? Number(d.tmc) : null);
    if (d.extras !== undefined && d.extras !== null) checkChange('Дополнительные расходы', currentTask.extras, d.extras !== '' ? Number(d.extras) : null);
    if (d.region !== undefined) checkChange('Регион', currentTask.region, d.region);
    if (d.address !== undefined) checkChange('Адрес объекта', currentTask.address, d.address);
    if (d.workType !== undefined || d.work_type !== undefined) checkChange('Тип работ', currentTask.work_type, d.workType || d.work_type);
    if (d.priority !== undefined) checkChange('Приоритет', currentTask.priority, d.priority);
    if (d.contact !== undefined) checkChange('Контакт на объекте', currentTask.contact, d.contact);
    if (d.comment !== undefined) checkChange('Комментарий', currentTask.comment, d.comment);
    if (d.techLink !== undefined || d.tech_link !== undefined) checkChange('Ссылка на документацию', currentTask.tech_link, d.techLink || d.tech_link);
    if (d.obsledovanie !== undefined) checkChange('Обследование', currentTask.obsledovanie, d.obsledovanie);
    if (d.dostup !== undefined) checkChange('Доступ', currentTask.dostup, d.dostup);
    if (d.priemka !== undefined) checkChange('Приёмка', currentTask.priemka, d.priemka);
    if (d.oplata !== undefined) checkChange('Оплата подрядчику', currentTask.oplata, d.oplata);
    if (d.edoNumber !== undefined || d.edo_number !== undefined) checkChange('№ в ЭДО', currentTask.edo_number, d.edoNumber || d.edo_number);
    if (d.invoiceInfo !== undefined || d.invoice_info !== undefined) checkChange('№ счёта/сумма', currentTask.invoice_info, d.invoiceInfo || d.invoice_info);
    if (d.vedoStatus !== undefined || d.vedo_status !== undefined) checkChange('В ЭДО', currentTask.vedo_status, d.vedoStatus || d.vedo_status);
    if (d.idStatus !== undefined || d.id_status !== undefined) checkChange('Статус ИД', currentTask.id_status, d.idStatus || d.id_status);
    if (d.customer !== undefined) checkChange('Заказчик', currentTask.customer, d.customer);
    if (d.contractId !== undefined || d.contract_id !== undefined) checkChange('Генеральный договор', currentTask.contract_id, d.contractId || d.contract_id);
    if (d.contractAgreementId !== undefined || d.contract_agreement_id !== undefined) checkChange('Доп. соглашение (Лот)', currentTask.contract_agreement_id, d.contractAgreementId || d.contract_agreement_id);
    if (d.ownCompanyId !== undefined || d.own_company_id !== undefined) checkChange('Наше юрлицо', currentTask.own_company_id, d.ownCompanyId || d.own_company_id);
    if (d.materialsLink !== undefined || d.materials_link !== undefined) checkChange('Ссылка на материалы', currentTask.materials_link, d.materialsLink || d.materials_link);
    if (d.idLink !== undefined || d.id_link !== undefined) checkChange('Ссылка на готовую ИД', currentTask.id_link, d.idLink || d.id_link);
    if (d.overdueReason !== undefined) checkChange('Причина просрочки', currentTask.overdue_reason, d.overdueReason);
    if (d.assignmentStatus !== undefined || d.assignment_status !== undefined) checkChange('Статус назначения', currentTask.assignment_status, d.assignmentStatus || d.assignment_status);

    // История формируется только сервером; клиентские _history/history отброшены выше

const updateFields = [];
    const updateValues = [];
    let pIdx = 1;

    function addField(col, val, typeCast) {
      updateFields.push(`${col} = $${pIdx++}${typeCast ? '::' + typeCast : ''}`);
      updateValues.push(val);
    }

    if (d.region !== undefined) addField('region', d.region || null);
    if (d.address !== undefined) addField('address', d.address || null);
    if (d.workType !== undefined || d.work_type !== undefined) addField('work_type', d.workType || d.work_type || null);
    if (d.deadline !== undefined) addField('deadline', safeDate(d.deadline), 'date');
    if (d.priority !== undefined) addField('priority', d.priority || null);
    if (d.archived !== undefined) addField('archived', Boolean(d.archived), 'boolean');
    if (d.assignee !== undefined) addField('assignee', d.assignee || null);
    if (d.controller !== undefined) addField('controller', d.controller || null);
    if (d.manager !== undefined) addField('manager', d.manager || null);
    if (d.comment !== undefined) addField('comment', d.comment !== null ? String(d.comment) : null);
    if (d.distributedAt !== undefined || d.distributed_at !== undefined) {
      addField('distributed_at', safeDate(d.distributedAt !== undefined ? d.distributedAt : d.distributed_at), 'date');
    }
    if (d.contact !== undefined) addField('contact', d.contact !== null ? String(d.contact) : null);
    if (d.techLink !== undefined || d.tech_link !== undefined) addField('tech_link', (d.techLink || d.tech_link) || null);
    if (d.fact !== undefined && d.fact !== null) addField('fact', d.fact !== '' ? Math.max(0, Number(d.fact) || 0) : null, 'integer');
    if (d.overdueDays !== undefined && d.overdueDays !== null) addField('overdue_days', Math.max(0, Number(d.overdueDays) || 0), 'integer');
    if (hasContractor) addField('contractor', cleanContractor);
    if (d.inOrder !== undefined && d.inOrder !== null) addField('in_order', d.inOrder !== '' ? Math.max(0, Number(d.inOrder) || 0) : null, 'integer');
    if (d.amount !== undefined && d.amount !== null) addField('amount', d.amount !== '' ? Math.max(0, Number(d.amount) || 0) : null, 'numeric');
    if (d.distanceKm !== undefined || d.distance_km !== undefined) {
      const rawD = d.distanceKm !== undefined ? d.distanceKm : d.distance_km;
      addField('distance_km', (rawD !== null && rawD !== '') ? Math.max(0, Number(rawD) || 0) : null, 'numeric');
    }
    if (d.pricePerUnit !== undefined || d.price_per_unit !== undefined) {
      const rawP = d.pricePerUnit !== undefined ? d.pricePerUnit : d.price_per_unit;
      addField('price_per_unit', (rawP !== null && rawP !== '') ? Math.max(0, Number(rawP) || 0) : null, 'numeric');
    }
    if (d.idStatus !== undefined || d.id_status !== undefined) addField('id_status', (d.idStatus || d.id_status) || null);
    if (d.excelComment !== undefined || d.excel_comment !== undefined) {
      const ec = d.excelComment !== undefined ? d.excelComment : d.excel_comment;
      addField('excel_comment', ec !== null ? String(ec) : null);
    }
    if (d.edoNumber !== undefined || d.edo_number !== undefined) {
      const ed = d.edoNumber !== undefined ? d.edoNumber : d.edo_number;
      addField('edo_number', ed !== null ? String(ed) : null);
    }
    if (d.invoiceInfo !== undefined || d.invoice_info !== undefined) {
      const ii = d.invoiceInfo !== undefined ? d.invoiceInfo : d.invoice_info;
      addField('invoice_info', ii !== null ? String(ii) : null);
    }
    if (d.vedoStatus !== undefined || d.vedo_status !== undefined) {
      const vs = d.vedoStatus !== undefined ? d.vedoStatus : d.vedo_status;
      addField('vedo_status', vs !== null ? String(vs) : null);
    }
    if (d.kmRate !== undefined && d.kmRate !== null) addField('km_rate', d.kmRate !== '' ? Math.max(0, Number(d.kmRate) || 0) : null, 'numeric');
    if (d.tmc !== undefined && d.tmc !== null) addField('tmc', d.tmc !== '' ? Math.max(0, Number(d.tmc) || 0) : null, 'numeric');
    if (d.extras !== undefined && d.extras !== null) addField('extras', d.extras !== '' ? Math.max(0, Number(d.extras) || 0) : null, 'numeric');
    if (d.supplierOrderSigned !== undefined) addField('supplier_order_signed', Boolean(d.supplierOrderSigned), 'boolean');
    if (d.supplierIdUploaded !== undefined) addField('supplier_id_uploaded', Boolean(d.supplierIdUploaded), 'boolean');
    if (d.overdueReason !== undefined) addField('overdue_reason', d.overdueReason || null);
    if (d.assignmentStatus !== undefined || d.assignment_status !== undefined) {
      addField('assignment_status', (d.assignmentStatus || d.assignment_status) || null);
    }
    if (d.customer !== undefined) addField('customer', d.customer || null);
    if (d.managerId !== undefined || d.manager_id !== undefined) {
      const mid = d.managerId !== undefined ? d.managerId : d.manager_id;
      addField('manager_id', mid ? Number(mid) : null, 'integer');
    }
    if (d.designerId !== undefined || d.designer_id !== undefined) {
      const did = d.designerId !== undefined ? d.designerId : d.designer_id;
      addField('designer_id', did ? Number(did) : null, 'integer');
    }
    if (d.materialsLink !== undefined || d.materials_link !== undefined) {
      addField('materials_link', (d.materialsLink || d.materials_link) || null);
    }
    if (d.idLink !== undefined || d.id_link !== undefined) {
      addField('id_link', (d.idLink || d.id_link) || null);
    }
    if (d.stageDue !== undefined || d.stage_due !== undefined) {
      addField('stage_due', safeDate(d.stageDue !== undefined ? d.stageDue : d.stage_due), 'timestamptz');
    }
    if (targetMacroStatus) addField('macro_status', targetMacroStatus);
    if (hasStageNum) addField('stage_num', targetStageNum, 'integer');
    if (d.activeProcesses !== undefined) addField('active_processes', JSON.stringify(d.activeProcesses), 'jsonb');
    if (d.customerId !== undefined || d.customer_id !== undefined) {
      const cid = d.customerId !== undefined ? d.customerId : d.customer_id;
      addField('customer_id', cid ? Number(cid) : null, 'integer');
    }
    if (d.contract_id !== undefined || d.contractId !== undefined) {
      const cid = d.contract_id !== undefined ? d.contract_id : d.contractId;
      addField('contract_id', cid ? Number(cid) : null, 'integer');
    }
    if (d.contract_lot !== undefined || d.contractLot !== undefined) {
      const clot = d.contract_lot !== undefined ? d.contract_lot : d.contractLot;
      addField('contract_lot', clot ? Number(clot) : null, 'integer');
    }
    if (d.rawData !== undefined || d.raw_data !== undefined) {
      const PROTECTED_RAW_KEYS = [
        'tmcAccepted', 'tmcAcceptedAt', 'tmcAcceptedBy', 'tmcAcceptedUserId',
        'tmcLogistAccepted', 'tmcLogistAcceptedAt', 'tmcLogistAcceptedBy', 'tmcLogistAcceptedUserId',
        'adminRollbacks', 'id_moderation', 'id_moderation_status', 'idChecklist', 'id_checklist',
        'archiveCheck'
      ];
      const rawIn = d.rawData !== undefined ? d.rawData : d.raw_data;
      const patch = (rawIn && typeof rawIn === 'object' && !Array.isArray(rawIn)) ? { ...rawIn } : {};
      if (!isAdminOrDirector) {
        PROTECTED_RAW_KEYS.forEach(k => delete patch[k]);
      }
      updateFields.push(`raw_data = COALESCE(raw_data, '{}'::jsonb) || $${pIdx++}::jsonb`);
      updateValues.push(JSON.stringify(patch));
    }
    if (d.own_company_id !== undefined || d.ownCompanyId !== undefined) {
      const oid = d.own_company_id !== undefined ? d.own_company_id : d.ownCompanyId;
      addField('own_company_id', oid ? Number(oid) : null, 'integer');
    }
    if (d.contract_agreement_id !== undefined || d.contractAgreementId !== undefined) {
      const aid = d.contract_agreement_id !== undefined ? d.contract_agreement_id : d.contractAgreementId;
      addField('contract_agreement_id', aid ? Number(aid) : null, 'integer');
    }
    if (d.dataVyhoda !== undefined || d.data_vyhoda !== undefined) {
      addField('data_vyhoda', safeDate(d.dataVyhoda !== undefined ? d.dataVyhoda : d.data_vyhoda), 'date');
    }
    if (d.statusSmr !== undefined || d.status_smr !== undefined) {
      addField('status_smr', (d.statusSmr || d.status_smr) || null);
    }
    if (d.obsledovanie !== undefined) addField('obsledovanie', d.obsledovanie !== null ? String(d.obsledovanie) : null);
    if (d.dostup !== undefined) addField('dostup', d.dostup !== null ? String(d.dostup) : null);
    if (d.priemka !== undefined) addField('priemka', d.priemka !== null ? String(d.priemka) : null);
    if (d.smrActualEndDate !== undefined || d.smr_actual_end_date !== undefined) {
      addField('smr_actual_end_date', safeDate(d.smrActualEndDate !== undefined ? d.smrActualEndDate : d.smr_actual_end_date), 'date');
    }
    if (targetStatus) addField('status', targetStatus);
    if (d.realDistanceKm !== undefined || d.real_distance_km !== undefined) {
      const rawRd = d.realDistanceKm !== undefined ? d.realDistanceKm : d.real_distance_km;
      addField('real_distance_km', (rawRd !== null && rawRd !== '') ? Math.max(0, Number(rawRd) || 0) : null, 'numeric');
    }
    if (d.statusSupply !== undefined || d.status_supply !== undefined) {
      addField('status_supply', (d.statusSupply || d.status_supply) || null);
    }
    if (d.supplyTk !== undefined || d.supply_tk !== undefined) {
      addField('supply_tk', (d.supplyTk !== undefined ? d.supplyTk : d.supply_tk) || null);
    }
    if (d.supplyTrack !== undefined || d.supply_track !== undefined) {
      addField('supply_track', (d.supplyTrack !== undefined ? d.supplyTrack : d.supply_track) || null);
    }
    if (d.supplyDate !== undefined || d.supply_date !== undefined) {
      addField('supply_date', safeDate(d.supplyDate !== undefined ? d.supplyDate : d.supply_date), 'date');
    }
    if (d.statusId !== undefined || d.status_id !== undefined) {
      addField('status_id', (d.statusId || d.status_id) || null);
    }
    if (d.statusActs !== undefined || d.status_acts !== undefined) {
      addField('status_acts', (d.statusActs || d.status_acts) || null);
    }
    if (d.statusPaymentSub !== undefined || d.status_payment_sub !== undefined) {
      addField('status_payment_sub', (d.statusPaymentSub || d.status_payment_sub) || null);
    }
    if (d.statusPaymentCustomer !== undefined || d.status_payment_customer !== undefined) {
      addField('status_payment_customer', (d.statusPaymentCustomer || d.status_payment_customer) || null);
    }

    if (newHistoryEntries.length > 0) {
      updateFields.push(`history = COALESCE(history, '[]'::jsonb) || $${pIdx++}::jsonb`);
      updateValues.push(JSON.stringify(newHistoryEntries));
    }
    updateFields.push('version = version + 1');
    updateFields.push('updated_at = NOW()');

    updateValues.push(req.params.id);
    await pool.query(`
      UPDATE tasks SET ${updateFields.join(', ')} WHERE id = $${pIdx}
    `, updateValues);

    // Сквозная синхронизация фактического объема портов с активным договором подряда (только если исполнитель один)
    if (d.fact !== undefined && d.fact !== null && d.fact !== '') {
      const fPorts = parseInt(d.fact, 10);
      if (!isNaN(fPorts) && fPorts >= 0) {
        try {
          await pool.query(
            `UPDATE task_subcontracts SET ports_count = $1, updated_at = NOW()
             WHERE task_id = $2 AND status = 'active'
               AND (SELECT COUNT(*) FROM task_subcontracts WHERE task_id = $2 AND status = 'active') = 1`,
            [fPorts, req.params.id]
          );
        } catch(scErr) {
          console.error('Error syncing subcontract ports:', scErr.message);
        }
      }
    }

    // Синхронизация с таблицей task_subcontracts при смене или снятии подрядчика
    if (hasContractor) {
      const oldName = (currentTask.contractor || '').trim();
      const oldId = currentTask.contractor_id || null;
      if (cleanContractor) {
        try {
          const { rows: cRows } = await pool.query(
            'SELECT id, inn, phone FROM contractors WHERE LOWER(TRIM(name_short)) = LOWER($1) OR LOWER(TRIM(name_full)) = LOWER($1) LIMIT 1',
            [cleanContractor]
          );
          const cObj = cRows[0] || null;
          const cId = cObj ? cObj.id : null;
          const cInn = cObj ? cObj.inn : null;

          let existingSubs = [];
          if (oldId !== null || oldName) {
            ({ rows: existingSubs } = await pool.query(
              `SELECT id FROM task_subcontracts
               WHERE task_id = $1 AND (($2::int IS NOT NULL AND contractor_id = $2) OR ($3 <> '' AND LOWER(TRIM(contractor_name)) = LOWER(TRIM($3))))
               ORDER BY id DESC LIMIT 1`,
              [req.params.id, oldId, oldName]
            ));
          } else {
            ({ rows: existingSubs } = await pool.query(
              `SELECT id FROM task_subcontracts
               WHERE task_id = $1 AND (($2::int IS NOT NULL AND contractor_id = $2) OR LOWER(TRIM(contractor_name)) = LOWER(TRIM($3)))
               ORDER BY id DESC LIMIT 1`,
              [req.params.id, cId, cleanContractor]
            ));
          }

          if (existingSubs.length > 0) {
            await pool.query(
              `UPDATE task_subcontracts 
               SET contractor_name = $1, contractor_id = $2, contractor_inn = $3, status = 'active', updated_at = NOW() 
               WHERE id = $4`,
              [cleanContractor, cId, cInn, existingSubs[0].id]
            );
          } else {
            await pool.query(
              `INSERT INTO task_subcontracts (task_id, contractor_id, contractor_name, contractor_inn, work_type, status)
               VALUES ($1, $2, $3, $4, 'Монтаж СКС', 'active')`,
              [req.params.id, cId, cleanContractor, cInn]
            );
          }
        } catch(subErr) {
          console.error('Error auto-syncing contractor subcontract:', subErr.message);
        }
      } else if (oldId !== null || oldName) {
        // Подрядчик снят с заявки — отменяем только его строку субподряда
        try {
          await pool.query(
            `UPDATE task_subcontracts SET status = 'cancelled', updated_at = NOW()
             WHERE task_id = $1 AND (($2::int IS NOT NULL AND contractor_id = $2) OR ($3 <> '' AND LOWER(TRIM(contractor_name)) = LOWER(TRIM($3))))`,
            [req.params.id, oldId, oldName]
          );
        } catch(subErr) {
          console.error('Error cancelling subcontract on contractor removal:', subErr.message);
        }
      }
    }

    // --- УВЕДОМЛЕНИЯ И EMAIL ДЛЯ ИСПОЛНИТЕЛЯ ---
    if (d.assignee) {
      pool.query('SELECT id, email FROM users WHERE LOWER(TRIM(full_name)) = LOWER($1) OR LOWER(TRIM(username)) = LOWER($1) OR id::text = $1', [d.assignee])
        .then(({ rows }) => {
          if (rows.length > 0) {
            const targetUser = rows[0];

            // 1. Создаем уведомление для колокольчика в системе
            createNotification(
              targetUser.id,
              `📋 Новая заявка: ${req.params.id}`,
              `Вам назначена заявка по адресу: ${d.address || 'Указан в системе'}`,
              req.params.id
            );

            // 2. Если есть email — отправляем письмо
            if (targetUser.email) {
              sendEmail({
                to: targetUser.email,
                subject: `📋 Новая заявка: ${escHtml(req.params.id)}`,
                html: `
                  <div style="font-family: 'Golos Text', sans-serif, Arial; max-width: 500px; padding: 24px; background: #FFF4EE; border-radius: 12px; border: 1px solid #FFEDD5;">
                    <h2 style="color: #FF6200; margin-top: 0;">Вам назначена заявка ${escHtml(req.params.id)}</h2>
                    <p style="font-size: 14px; color: #333;"><b>Адрес объекта:</b> ${escHtml(d.address || 'Указан в системе')}</p>
                    <p style="font-size: 14px; color: #333;"><b>Тип работ:</b> ${escHtml(d.workType || '—')}</p>
                    <p style="font-size: 14px; color: #333;"><b>Контакт на объекте:</b> ${escHtml(d.contact || '—')}</p>
                    <br>
                    <a href="https://app.stockeasy.ru" style="display: inline-block; background: #FF6200; color: #ffffff; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold; font-size: 14px;">Открыть в Stockeasy</a>
                  </div>
                `
              });
            }
          }
        }).catch(err => console.error('Notification / Email lookup error:', err));
    }

    // --- АВТОСИНХРОНИЗАЦИЯ СУБПОДРЯДОВ ПРИ НАЗНАЧЕНИИ ПОДРЯДЧИКА ---
    if (d.contractor !== undefined) {
      syncSingleTaskSubcontract(pool, req.params.id).catch(err => {
        console.error('Auto-sync subcontract error:', err.message);
      });
    }

    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    if (updatedRows[0]) {
      try {
        const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
        await recordTaskFieldDiff(pool, {
          taskId: req.params.id,
          prevTask: currentTask,
          nextTask: updatedRows[0],
          actorId: req.user?.id || null,
          actorName,
          sourceType: 'manual',
          sourceLabel: 'Правка в карточке'
        });
      } catch (provErr) {
        console.warn('[PROVENANCE] PUT /tasks/:id warning:', provErr.message);
      }
    }

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch(e) { console.error('PUT task error:', e.message); sendError(res, e); }
});

// ─── ПРИНЯЛ / ОТКАЗАЛСЯ (ВХОДНОЙ КОНТРОЛЬ) ───────────────────────────────────
router.post('/tasks/:id/accept', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT assignee, assignment_status, status, history FROM tasks WHERE id=$1', [req.params.id]);
    const task = rows[0];
    if (!task) return res.status(404).json({ error: 'Заявка не найдена' });
    const isManager = MGR.includes(String(req.user.role || '').toLowerCase());
    const me = String(req.user.fullName || '').trim().toLowerCase();
    if (!isManager && (!task.assignee || String(task.assignee).trim().toLowerCase() !== me)) {
      return res.status(403).json({ error: 'Эта заявка назначена не вам' });
    }
    if (!isManager && String(task.status || '').toLowerCase() === 'cancelled') {
      return res.status(409).json({ error: 'Отменённую заявку может вернуть в работу только менеджер или администратор' });
    }

    const { assignee, controller, own_company_id, tech_link } = isManager ? (req.body || {}) : {};
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const acceptEntry = [{
      date: nowRu,
      author: authorName,
      field: 'Входной контроль',
      old: task.assignment_status || 'Ожидает входного контроля',
      new: `Принято в работу (ПМ: ${assignee || task.assignee || authorName})`
    }];

    const reopenStatuses = isManager ? `('new', 'pending', 'cancelled')` : `('new', 'pending')`;
    await pool.query(`
      UPDATE tasks 
      SET 
        assignment_status = 'accepted',
        assignee          = COALESCE(NULLIF($2, ''), assignee),
        controller        = COALESCE(NULLIF($3, ''), controller),
        own_company_id    = COALESCE($4::integer, own_company_id),
        tech_link         = COALESCE(NULLIF($5, ''), tech_link),
        status            = CASE WHEN status IN ${reopenStatuses} THEN 'progress' ELSE status END,
        stage_num         = CASE WHEN stage_num = 0 THEN 1 ELSE stage_num END,
        history           = COALESCE(history, '[]'::jsonb) || $6::jsonb,
        updated_at        = NOW()
      WHERE id = $1
    `, [
      req.params.id,
      assignee || null,
      controller || null,
      own_company_id ? Number(own_company_id) : null,
      tech_link || null,
      JSON.stringify(acceptEntry)
    ]);

    pool.query('SELECT id FROM users WHERE role=$1', ['admin']).then(({ rows: admins }) => {
      admins.forEach(a => createNotification(a.id, `✅ Заявка принята: ${req.params.id}`, `${req.user.fullName} принял заявку в работу`, req.params.id));
    }).catch(err => console.error('Admin notify error:', err.message));

    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch(e) { sendError(res, e); }
});


// Автоматическое создание папки объекта на Seafile (Cloud StockEasy)
router.post('/tasks/:id/create-seafile-folder', authenticateToken, requireRole(...MGR), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Заявка не найдена' });

    const result = await createTaskSeafileFolder(rows[0]);
    res.json(result);
  } catch (err) {
    console.error('Error creating Seafile folder:', err);
    sendError(res, err);
  }
});

router.post('/tasks/:id/decline', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT assignee, history, assignment_status FROM tasks WHERE id=$1', [req.params.id]);
    const task = rows[0];
    if (!task) return res.status(404).json({ error: 'Заявка не найдена' });
    const isManager = MGR.includes(String(req.user.role || '').toLowerCase());
    const me = String(req.user.fullName || '').trim().toLowerCase();
    if (!isManager && (!task.assignee || String(task.assignee).trim().toLowerCase() !== me)) {
      return res.status(403).json({ error: 'Эта заявка назначена не вам' });
    }

    const reason = req.body && req.body.reason ? String(req.body.reason).trim() : '';
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const declineEntry = [{
      date: nowRu,
      author: authorName,
      field: 'Входной контроль',
      old: task.assignment_status || 'Ожидает входного контроля',
      new: 'Отклонено' + (reason ? ': ' + reason : '')
    }];

    await pool.query(
      `UPDATE tasks SET assignment_status='declined', overdue_reason = COALESCE(NULLIF($2, ''), overdue_reason), raw_data = jsonb_set(COALESCE(raw_data, '{}'::jsonb), '{rejectReason}', to_jsonb($2::text)), status = 'cancelled', history = COALESCE(history, '[]'::jsonb) || $3::jsonb, updated_at = NOW() WHERE id=$1`,
      [req.params.id, reason, JSON.stringify(declineEntry)]
    );

    pool.query('SELECT id FROM users WHERE role=$1', ['admin']).then(({ rows: admins }) => {
      admins.forEach(a => createNotification(a.id, `❌ Заявка отклонена: ${req.params.id}`, `${req.user.fullName} отклонил заявку${reason ? ': ' + reason : ''}`, req.params.id));
    }).catch(err => console.error('Admin notify error:', err.message));

    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch(e) { sendError(res, e); }
});

router.delete('/tasks/:id', authenticateToken, requireRole('admin', 'director'), async (req, res) => {
  try {
    await pool.query('DELETE FROM notifications WHERE link=$1', [req.params.id]);
    await pool.query('DELETE FROM tasks WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { sendError(res, e); }
});

// ─── EXT-2: ГРУППОВЫЕ ДЕЙСТВИЯ СО СПИСКОМ ЗАЯВОК ──────────────────────────────
router.post('/tasks/batch-action', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  const { task_ids, action, status, reason, contractor, contractor_name, contractor_id } = req.body || {};
  if (!Array.isArray(task_ids) || task_ids.length === 0) {
    return res.status(400).json({ error: 'Необходимо указать список идентификаторов заявок (task_ids)' });
  }

  const allowedActions = ['set_status', 'accept', 'reject', 'assign_contractor', 'clear_contractor'];
  if (!allowedActions.includes(action)) {
    return res.status(400).json({ error: `Недопустимое действие: ${action}` });
  }
  const ALLOWED_BATCH_STATUSES = ['pending', 'progress', 'done', 'cancelled'];
  if (action === 'set_status' && !ALLOWED_BATCH_STATUSES.includes(String(status || '').trim())) {
    return res.status(400).json({ error: 'Недопустимый статус заявки' });
  }
  const contrNameBatch = (contractor_name || contractor) ? String(contractor_name || contractor).trim() : '';
  if (action === 'assign_contractor' && !contrNameBatch) {
    return res.status(400).json({ error: 'Не указано имя субподрядчика' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    let updatedCount = 0;

    if (action === 'assign_contractor') {
      let targetCId = contractor_id ? parseInt(contractor_id, 10) : null;
      if (!targetCId && contrNameBatch) {
        const { rows: cMatch } = await client.query(
          'SELECT id FROM contractors WHERE LOWER(TRIM(name_short)) = LOWER(TRIM($1)) OR LOWER(TRIM(name_full)) = LOWER(TRIM($1)) LIMIT 1',
          [contrNameBatch]
        );
        if (cMatch.length) targetCId = cMatch[0].id;
      }
      const bulkRes = await client.query(`
        UPDATE tasks
        SET contractor = $2,
            contractor_id = $3,
            history = COALESCE(history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
              'date', $4::text,
              'author', $5::text,
              'field', 'Субподрядчик',
              'old', COALESCE(contractor, 'Не назначен'),
              'new', $6::text
            )),
            updated_at = NOW()
        WHERE id = ANY($1::text[])
      `, [task_ids, contrNameBatch, targetCId, nowRu, authorName, `Назначен (пакетно): ${contrNameBatch}`]);
      updatedCount = bulkRes.rowCount || 0;
    } else {
      for (const tid of task_ids) {
      const { rows } = await client.query('SELECT id, status, assignee, contractor, assignment_status, history, raw_data FROM tasks WHERE id = $1', [tid]);
      if (!rows.length) continue;
      const t = rows[0];
      let hist = Array.isArray(t.history) ? [...t.history] : [];
      let rawData = (t.raw_data && typeof t.raw_data === 'object') ? { ...t.raw_data } : {};

      if (action === 'set_status') {
        if (!status) throw new Error('Не указан статус для обновления');
        const statusEntry = [{
          date: nowRu,
          author: authorName,
          field: 'Статус заявки',
          old: t.status || '—',
          new: `Пакетное изменение: ${status}`
        }];
        await client.query(`
          UPDATE tasks
          SET status = $2,
              history = COALESCE(history, '[]'::jsonb) || $3::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [tid, status, JSON.stringify(statusEntry)]);
        updatedCount++;
      } else if (action === 'accept') {
        const acceptEntry = [{
          date: nowRu,
          author: authorName,
          field: 'Входной контроль',
          old: t.assignment_status || 'Ожидает входного контроля',
          new: `Принято в работу (пакетно, автор: ${authorName})`
        }];
        await client.query(`
          UPDATE tasks
          SET assignment_status = 'accepted',
              status = CASE WHEN status IN ('new', 'pending', 'in_progress', 'cancelled', 'rejected') THEN 'progress' ELSE status END,
              stage_num = CASE WHEN stage_num = 0 THEN 1 ELSE stage_num END,
              assignee = COALESCE(NULLIF(assignee, ''), $2),
              history = COALESCE(history, '[]'::jsonb) || $3::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [tid, authorName, JSON.stringify(acceptEntry)]);
        updatedCount++;
      } else if (action === 'reject') {
        const rejReason = reason ? String(reason).trim() : 'Отклонено при групповом разборе';
        const rawPatch = {
          rejectReason: rejReason,
          rejectedAt: new Date().toISOString(),
          rejectedBy: authorName
        };
        const rejectEntry = [{
          date: nowRu,
          author: authorName,
          field: 'Входной контроль',
          old: t.assignment_status || 'Ожидает входного контроля',
          new: `Отклонено на доработку (пакетно): ${rejReason}`
        }];
        await client.query(`
          UPDATE tasks
          SET assignment_status = 'declined',
              status = 'cancelled',
              overdue_reason = $2,
              raw_data = COALESCE(raw_data, '{}'::jsonb) || $3::jsonb,
              history = COALESCE(history, '[]'::jsonb) || $4::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [tid, rejReason, JSON.stringify(rawPatch), JSON.stringify(rejectEntry)]);
        updatedCount++;
      } else if (action === 'assign_contractor') {
        const contrName = (contractor_name || contractor) ? String(contractor_name || contractor).trim() : '';
        if (!contrName) throw new Error('Не указано имя субподрядчика');
        let targetCId = contractor_id ? parseInt(contractor_id) : null;
        if (!targetCId && contrName) {
          const { rows: cMatch } = await client.query('SELECT id FROM contractors WHERE LOWER(TRIM(name_short)) = LOWER(TRIM($1)) OR LOWER(TRIM(name_full)) = LOWER(TRIM($1)) LIMIT 1', [contrName]);
          if (cMatch.length) targetCId = cMatch[0].id;
        }
        const assignEntry = [{
          date: nowRu,
          author: authorName,
          field: 'Субподрядчик',
          old: t.contractor || 'Не назначен',
          new: `Назначен субподрядчик (пакетно): ${contrName}`
        }];
        await client.query(`
          UPDATE tasks
          SET contractor = $2,
              contractor_id = $3,
              history = COALESCE(history, '[]'::jsonb) || $4::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [tid, contrName, targetCId, JSON.stringify(assignEntry)]);
        updatedCount++;
      } else if (action === 'clear_contractor') {
        const clearEntry = [{
          date: nowRu,
          author: authorName,
          field: 'Субподрядчик',
          old: t.contractor || 'Не назначен',
          new: 'Снят субподрядчик (пакетно)'
        }];
        await client.query(`
          UPDATE tasks
          SET contractor = NULL,
              contractor_id = NULL,
              history = COALESCE(history, '[]'::jsonb) || $2::jsonb,
              updated_at = NOW()
          WHERE id = $1
        `, [tid, JSON.stringify(clearEntry)]);
        updatedCount++;
      }
      }
    }

    const { rows: updatedRows } = await client.query('SELECT * FROM tasks WHERE id = ANY($1)', [task_ids]);
    const updatedTasks = updatedRows.map(rowToTask);

    await client.query('COMMIT');
    res.json({ success: true, updated_count: updatedCount, updatedCount, tasks: updatedTasks });
  } catch (err) {
    await client.query('ROLLBACK');
    sendError(res, err);
  } finally {
    client.release();
  }
});

// ─── EXT-2: ФИКСАЦИЯ И РЕЕСТР ПЕРЕНОСОВ ДЕДЛАЙНА ─────────────────────────────
router.post('/tasks/:id/reschedule', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const { new_deadline, reason, customer_status } = req.body || {};
    if (!new_deadline) {
      return res.status(400).json({ error: 'Не указан новый дедлайн (new_deadline)' });
    }

    const { rows } = await pool.query('SELECT id, deadline, history, raw_data FROM tasks WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const task = rows[0];

    const validStatus = ['pending', 'approved', 'rejected'].includes(customer_status) ? customer_status : 'pending';
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    let hist = Array.isArray(task.history) ? [...task.history] : [];
    let rawData = (task.raw_data && typeof task.raw_data === 'object') ? { ...task.raw_data } : {};

    const reqItem = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      old_deadline: task.deadline ? new Date(task.deadline).toLocaleDateString('en-CA') : null,
      new_deadline,
      reason: reason ? String(reason).trim() : '',
      customer_status: validStatus,
      requested_at: new Date().toISOString(),
      requested_by: authorName,
      updated_at: new Date().toISOString()
    };

    const reschedRawPatch = {
      rescheduleRequests: [...(Array.isArray(rawData.rescheduleRequests) ? rawData.rescheduleRequests : []), reqItem],
      rescheduleStatus: validStatus,
      lastRescheduleReason: reqItem.reason
    };

    const reschedEntry = [{
      date: nowRu,
      author: authorName,
      field: 'Срок окончания работ (перенос)',
      old: task.deadline ? new Date(task.deadline).toLocaleDateString('en-CA') : '—',
      new: `${new_deadline} (Статус согласования: ${validStatus}${reqItem.reason ? ', причина: ' + reqItem.reason : ''})`
    }];

    const { rows: updatedRows } = await pool.query(`
      UPDATE tasks
      SET deadline = $2::date,
          overdue_reason = COALESCE(NULLIF($3, ''), overdue_reason),
          raw_data = COALESCE(raw_data, '{}'::jsonb) || $4::jsonb,
          history = COALESCE(history, '[]'::jsonb) || $5::jsonb,
          updated_at = NOW()
      WHERE id = $1
      RETURNING *
    `, [
      req.params.id,
      new_deadline,
      reqItem.reason,
      JSON.stringify(reschedRawPatch),
      JSON.stringify(reschedEntry)
    ]);

    const updatedTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    res.json({ success: true, task: updatedTask, request: reqItem });
  } catch (e) {
    sendError(res, e);
  }
});

// ─── API: ЖИЗНЕННЫЙ ЦИКЛ ИД И ЗАМЕЧАНИЯ СБЕРА ─────────────────────────────────

// ─── API: НОВЫЕ КОНТЕКСТНЫЕ ДЕЙСТВИЯ (ЗАВЕРШЕНИЕ СМР, ИД, ОПЛАТА) ─────────────────────────────────

// 1. Монтажник отчитывается о сдаче СМР
router.post('/tasks/:id/smr/submit', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });

    const author = req.user ? (req.user.fullName || req.user.username) : 'Монтажник';
    const smrSubmitEntry = [{
      date: new Date().toLocaleString('ru-RU'),
      author: author,
      field: 'СМР',
      old: rows[0].status_smr || 'in_progress',
      new: 'Сдано на проверку куратору'
    }];

    await pool.query(
      "UPDATE tasks SET status_smr = 'review', history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [req.params.id, JSON.stringify(smrSubmitEntry)]
    );
    res.json({ success: true, status_smr: 'review' });
  } catch (e) { sendError(res, e); }
});

// 2. Менеджер / Руководитель принимает СМР (разрешает оплату монтажнику и передачу Заказчику)
router.post('/tasks/:id/smr/accept', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });

    const author = req.user ? (req.user.fullName || req.user.username) : 'Менеджер';
    const smrAcceptEntry = [{
      date: new Date().toLocaleString('ru-RU'),
      author: author,
      field: 'СМР',
      old: rows[0].status_smr || 'review',
      new: 'Принято куратором (оплата монтажнику разрешена)'
    }];

    await pool.query(
      "UPDATE tasks SET status_smr = 'done', macro_status = 'smr_done', history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [req.params.id, JSON.stringify(smrAcceptEntry)]
    );
    res.json({ success: true, status_smr: 'done' });
  } catch (e) { sendError(res, e); }
});

// 3. Менеджер возвращает СМР на доработку
router.post('/tasks/:id/smr/reject', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });

    const reason = (req.body && req.body.reason) ? req.body.reason.trim() : 'Замечания по монтажу';
    const author = req.user ? (req.user.fullName || req.user.username) : 'Менеджер';
    const smrRejectEntry = [{
      date: new Date().toLocaleString('ru-RU'),
      author: author,
      field: 'СМР',
      old: rows[0].status_smr || 'review',
      new: 'Возврат на доработку: ' + reason
    }];

    await pool.query(
      "UPDATE tasks SET status_smr = 'in_progress', history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [req.params.id, JSON.stringify(smrRejectEntry)]
    );
    res.json({ success: true, status_smr: 'in_progress' });
  } catch (e) { sendError(res, e); }
});

// Сохраняем обратную совместимость для complete
router.post('/tasks/:id/smr/complete', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    
    await pool.query(
      "UPDATE tasks SET status_smr = 'done', macro_status = 'smr_done', updated_at = NOW() WHERE id = $1",
      [req.params.id]
    );
    res.json({ success: true, status_smr: 'done' });
  } catch (e) { sendError(res, e); }
});

router.post('/tasks/:id/id/review', authenticateToken, requireRole(...MGR, 'designer'), async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    if (['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master'].includes(role)) {
      return res.status(403).json({ error: 'Отправка ИД на проверку недоступна для монтажника' });
    }
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const reviewEntry = [{ date: nowRu, author: authorName, field: 'Статус ИД', old: rows[0].status_id || '—', new: 'На согласовании (review)' }];

    await pool.query(
      "UPDATE tasks SET status_id = 'review', macro_status = 'review', history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [req.params.id, JSON.stringify(reviewEntry)]
    );
    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch (e) { sendError(res, e); }
});

router.post('/tasks/:id/finance/paid', authenticateToken, requireRole('admin', 'director', 'accountant'), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const nowRu = new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    const authorName = (req.user && (req.user.fullName || req.user.username)) || 'Система';
    const paidEntry = [{ date: nowRu, author: authorName, field: 'Финансы / Оплата', old: 'В процессе', new: 'Оплачено Заказчиком и подрядчику' }];

    await pool.query(
      "UPDATE tasks SET status_payment_customer = 'paid', status_payment_sub = 'paid', macro_status = 'paid', history = COALESCE(history, '[]'::jsonb) || $2::jsonb, updated_at = NOW() WHERE id = $1",
      [req.params.id, JSON.stringify(paidEntry)]
    );
    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch (e) { sendError(res, e); }
});

// Откат на предыдущий этап
router.post('/tasks/:id/undo', authenticateToken, async (req, res) => {
  try {
    const { reason } = req.body || {};
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    const task = rows[0];
    if (!task) return res.status(404).json({ error: 'Заявка не найдена' });

    const curStage = Number(task.stage_num) || 0;
    if (curStage <= 0) {
      return res.status(400).json({ error: 'Заявка уже на начальном этапе' });
    }

    if (!canUndo(req.user, task)) {
      return res.status(403).json({ error: 'У вас нет прав для отката этого этапа' });
    }

    const prevStage = curStage - 1;
    const undoEntry = [{
      date: new Date().toISOString(),
      user: req.user.fullName || req.user.username,
      userId: req.user.id,
      action: `Откат этапа: ${ID_STAGES[curStage]} ➔ ${ID_STAGES[prevStage]}`,
      reason: reason || 'Без указания причины',
      revert: true
    }];

    await pool.query(`
      UPDATE tasks SET
        stage_num  = $1,
        version    = version + 1,
        history    = COALESCE(history, '[]'::jsonb) || $2::jsonb,
        updated_at = NOW()
      WHERE id = $3
    `, [prevStage, JSON.stringify(undoEntry), req.params.id]);

    const { rows: updatedRows } = await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    const updatedTask = rowToTask(updatedRows[0]);
    if (io) io.to('staff').emit('task-updated', updatedTask);
    res.json({ success: true, task: updatedTask, stageNum: prevStage });
  } catch(e) {
    console.error('Undo error:', e.message);
    sendError(res, e);
  }
});

// Отмена заявки с обязательным указанием причины
router.post('/tasks/:id/cancel', authenticateToken, async (req, res) => {
  try {
    const { reason } = req.body || {};
    if (!reason || !reason.trim()) {
      return res.status(400).json({ error: 'Укажите причину отмены заявки' });
    }
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    const task = rows[0];
    if (!task) return res.status(404).json({ error: 'Заявка не найдена' });

    if (!hasRole(req.user, 'admin', 'leader', 'manager', 'dispatch')) {
      return res.status(403).json({ error: 'У вас нет прав для отмены заявки' });
    }

    const cancelEntry = [{
      date: new Date().toISOString(),
      user: req.user.fullName || req.user.username,
      userId: req.user.id,
      action: 'Отмена заявки',
      note: reason.trim()
    }];

    await pool.query(`
      UPDATE tasks SET
        status = 'cancelled',
        overdue_reason = $2,
        history = COALESCE(history, '[]'::jsonb) || $3::jsonb,
        updated_at = NOW()
      WHERE id = $1
    `, [req.params.id, reason.trim(), JSON.stringify(cancelEntry)]);

    const { rows: updatedRows } = await pool.query('SELECT * FROM tasks WHERE id = $1', [req.params.id]);
    const updatedTask = rowToTask(updatedRows[0]);
    if (io) io.to('staff').emit('task-updated', updatedTask);
    res.json({ success: true, task: updatedTask, status: 'cancelled' });
  } catch(e) {
    console.error('Cancel error:', e.message);
    sendError(res, e);
  }
});

// Замечания Сбера: список замечаний (общие по группе разделённого объекта на rootId)
router.get('/tasks/:id/remarks', authenticateToken, async (req, res) => {
  try {
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const groupIds = grp ? grp.groupIds : [req.params.id];
    const { rows } = await pool.query(
      'SELECT * FROM remarks WHERE task_id = ANY($1::text[]) ORDER BY created_at DESC',
      [groupIds]
    );
    const remarks = rows.map(r => ({
      id: r.id,
      taskId: r.task_id,
      text: r.body || '',
      body: r.body || '',
      doc_link: r.link || '',
      link: r.link || '',
      created_at: r.created_at,
      author_id: r.created_by,
      author_name: r.created_name,
      resolved_at: r.resolved_at,
      resolved_by: r.resolved_by,
      resolver_name: r.resolved_name,
      resolution: r.resolution,
      fixed_doc_link: r.resolution_link,
      resolution_link: r.resolution_link
    }));
    res.json(remarks);
  } catch(e) {
    sendError(res, e);
  }
});

// Замечания Сбера: добавить новое замечание (сохраняется на rootId)
router.post('/tasks/:id/remarks', authenticateToken, requireRole(...MGR, 'designer'), async (req, res) => {
  try {
    const text = (req.body?.text || req.body?.body || '').trim();
    const link = (req.body?.link || req.body?.doc_link || '').trim();
    if (!text) {
      return res.status(400).json({ error: 'Текст замечания обязателен' });
    }
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const rootId = grp ? grp.rootId : req.params.id;

    const id = crypto.randomUUID();
    const { rows } = await pool.query(`
      INSERT INTO remarks (id, task_id, body, link, created_by, created_name)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `, [
      id,
      rootId,
      text,
      link,
      req.user.id,
      req.user.fullName || req.user.username
    ]);

    const r = rows[0];
    const remark = {
      id: r.id,
      taskId: r.task_id,
      text: r.body || '',
      body: r.body || '',
      doc_link: r.link || '',
      link: r.link || '',
      created_at: r.created_at,
      author_id: r.created_by,
      author_name: r.created_name
    };

    // Уведомление проектировщику
    pool.query('SELECT designer_id FROM tasks WHERE id=$1', [rootId]).then(({ rows: tRows }) => {
      if (tRows[0] && tRows[0].designer_id) {
        createNotification(
          tRows[0].designer_id,
          `⚠️ Замечание Сбера: ${rootId}`,
          text.slice(0, 100),
          rootId
        );
      }
    }).catch(e => console.error('Remark notify error:', e.message));

    if (io) io.to('staff').emit('task-remarks-updated', { taskId: rootId, remark });
    res.json({ success: true, remark, id: remark.id, text: remark.text });
  } catch(e) {
    sendError(res, e);
  }
});

// Замечания Сбера: закрыть (устранить) замечание
router.post('/tasks/:id/remarks/:remarkId/resolve', authenticateToken, requireRole(...MGR, 'designer'), async (req, res) => {
  try {
    const resolution = (req.body?.resolution || '').trim();
    const fixedLink = (req.body?.fixedLink || req.body?.resolutionLink || '').trim();
    if (!resolution) {
      return res.status(400).json({ error: 'Укажите, как было устранено замечание' });
    }
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const groupIds = grp ? grp.groupIds : [req.params.id];

    const { rows } = await pool.query(`
      UPDATE remarks SET
        resolution      = $1,
        resolution_link = $2,
        resolved_at     = NOW(),
        resolved_by     = $3,
        resolved_name   = $4
      WHERE id = $5 AND task_id = ANY($6::text[])
      RETURNING *
    `, [
      resolution,
      fixedLink,
      req.user.id,
      req.user.fullName || req.user.username,
      req.params.remarkId,
      groupIds
    ]);

    if (!rows[0]) return res.status(404).json({ error: 'Замечание не найдено' });

    const r = rows[0];
    const remark = {
      id: r.id,
      taskId: r.task_id,
      text: r.body || '',
      body: r.body || '',
      doc_link: r.link || '',
      link: r.link || '',
      created_at: r.created_at,
      author_id: r.created_by,
      author_name: r.created_name,
      resolved_at: r.resolved_at,
      resolved_by: r.resolved_by,
      resolver_name: r.resolved_name,
      resolution: r.resolution,
      fixed_doc_link: r.resolution_link,
      resolution_link: r.resolution_link
    };

    if (io) io.to('staff').emit('task-remarks-updated', { taskId: req.params.id, remark });
    res.json({ success: true, remark, id: remark.id });
  } catch(e) {
    sendError(res, e);
  }
});

// ─── API: ВЛОЖЕНИЯ ЗАЯВКИ ────────────────────────────────────────────────────


// --- ИИ ПАРСЕР PDF ЗАЯВОК ---
// --- ИИ ПАРСЕР PDF ЗАЯВОК (Асинхронный через WebSockets) ---

router.post('/ai/parse-pdf', authenticateToken, requireRole(...MGR, 'logistics'), uploadAttachment.single('file'), async (req, res) => {
  const io = req.app.get('io');
  console.log('[AI Parser] Запрос получен. Файл:', req.file ? 'Присутствует' : 'ОТСУТСТВУЕТ');

  if (!req.file) return res.status(400).json({ error: 'Файл не загружен или имеет неверный формат' });

  const filePath = req.file.path;
  const userId = req.user.id;

  // Мгновенный ответ браузеру
  res.json({ success: true, message: 'Файл принят. ИИ начал обработку.' });

  try {
    const aiServiceUrl = process.env.AI_SERVICE_URL || 'http://ai:8000';
    const fileBuffer = fs.readFileSync(filePath);
    fs.unlink(filePath, () => {}); // Удаляем временный файл сразу

    // Формируем отправку файла в ai-service
    const blob = new Blob([fileBuffer], { type: req.file.mimetype });
    const fd = new FormData();
    fd.append('file', blob, req.file.originalname);

    const response = await fetch(`${aiServiceUrl}/parse`, {
      method: 'POST',
      body: fd
    });

    if (!response.ok) {
      throw new Error(`Ошибка от AI-сервиса: ${response.statusText}`);
    }

    // Читаем стриминг от FastAPI построчно
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // Оставляем незавершенную строку

      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line);
          if (item.type === 'log') {
            io.to(`user_${userId}`).emit('ai-log', { message: item.message });
          } else if (item.type === 'result') {
            const parsedData = item.data;

            // ИНСТРУМЕНТ 2: Мгновенная стандартизация адреса через DaData
            if (parsedData && parsedData.address) {
              try {
                const cleanGeo = await cleanAddressDaData(parsedData.address, parsedData.region);
                if (cleanGeo && cleanGeo.address) {
                  parsedData.address = cleanGeo.address; // Подставляем официальный адрес
                }
              } catch (geoErr) {
                console.error('[DaData Auto-clean error]:', geoErr.message);
              }
            }

            io.to(`user_${userId}`).emit('ai-parse-result', parsedData);
          } else if (item.type === 'error') {
            io.to(`user_${userId}`).emit('ai-parse-result', { error: item.message });
          }
        } catch (err) {
          console.error('Ошибка разбора строки стрима:', line);
        }
      }
    }
  } catch (e) {
    console.error('[AI Parser Error]:', e.message);
    io.to(`user_${userId}`).emit('ai-parse-result', { error: `Сбой сервиса ИИ: ${e.message}` });
  }
});

// --- ПАКЕТНАЯ ЗАГРУЗКА И РАЗБОР ZIP-АРХИВОВ ЧЕРЕЗ ИИ ---

router.post('/ai/archives/upload', authenticateToken, requireRole(...MGR, 'logistics'), uploadAttachment.array('files', 30), async (req, res) => {
  try {
    const uploaded = Array.isArray(req.files) ? req.files : [];
    const zipFiles = [];
    for (const f of uploaded) {
      const name = fixUtf8Filename(f.originalname || '');
      if (path.extname(name).toLowerCase() === '.zip') {
        zipFiles.push(f);
      } else {
        fs.unlink(f.path, () => {});
      }
    }
    if (!zipFiles.length) {
      return res.status(400).json({ error: 'Загрузите один или несколько .zip архивов' });
    }
    const jobs = enqueueArchiveJobs(req.user.id, zipFiles, req.app.get('io'));
    res.json({ success: true, jobs });
  } catch (e) {
    sendError(res, e);
  }
});

router.get('/ai/archives', authenticateToken, requireRole(...MGR, 'logistics'), (req, res) => {
  try {
    const jobs = listUserArchiveJobs(req.user.id);
    res.json({ jobs });
  } catch (e) {
    sendError(res, e);
  }
});

router.get('/ai/archives/:jobId/files/:fileKey', authenticateToken, requireRole(...MGR, 'logistics'), (req, res) => {
  try {
    const file = getUserArchiveFile(req.user.id, req.params.jobId, req.params.fileKey);
    const ext = path.extname(file.originalName).toLowerCase();
    const isInline = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext);
    const disp = isInline ? 'inline' : 'attachment';
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox;");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(path.resolve(file.diskPath), {
      headers: {
        'Content-Type': file.mimeType,
        'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`
      }
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    sendError(res, e);
  }
});

router.post('/ai/archives/:jobId/commit', authenticateToken, requireRole(...MGR, 'logistics'), async (req, res) => {
  try {
    const taskId = String(req.body?.taskId || '').trim();
    if (!taskId) return res.status(400).json({ error: 'Не указан номер созданной заявки' });
    const result = await commitArchiveJobToTask(req.user.id, req.params.jobId, taskId, req.user);
    res.json(result);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    sendError(res, e);
  }
});

router.delete('/ai/archives/:jobId', authenticateToken, requireRole(...MGR, 'logistics'), (req, res) => {
  try {
    deleteUserArchiveJob(req.user.id, req.params.jobId);
    res.json({ success: true });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    sendError(res, e);
  }
});

// Снятие маркера расхождений схемы/адреса после ручной сверки ответственным
router.post('/tasks/:id/archive-check/resolve', authenticateToken, requireRole(...MGR, 'logistics'), async (req, res) => {
  try {
    const taskId = String(req.params.id || '').trim();
    const { rows } = await pool.query('SELECT id, raw_data FROM tasks WHERE id = $1', [taskId]);
    if (!rows[0]) return res.status(404).json({ error: 'Заявка не найдена' });

    const prevRaw = (rows[0].raw_data && typeof rows[0].raw_data === 'object') ? rows[0].raw_data : {};
    const prevCheck = (prevRaw.archiveCheck && typeof prevRaw.archiveCheck === 'object') ? prevRaw.archiveCheck : {};
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const resolvedBy = req.user.fullName || req.user.username || `ID ${req.user.id}`;

    const updated = {
      ...prevCheck,
      needsReview: false,
      resolved: true,
      resolvedBy,
      resolvedAt: new Date().toISOString(),
      resolutionNote: note
    };

    await patchRawData(pool, taskId, { archiveCheck: updated });
    await appendHistory(pool, taskId, {
      date: new Date().toLocaleString('ru-RU'),
      author: resolvedBy,
      field: 'Сверка архива / схемы',
      old: 'Требуется проверка',
      new: 'Проверено (маркер снят)' + (note ? `: ${note}` : '')
    });

    res.json({ success: true, archiveCheck: updated });
  } catch (e) {
    sendError(res, e);
  }
});

// Хелпер: может ли этот пользователь трогать вложения и порты этой заявки
async function canAccessTaskAttachments(user, taskId) {
  return canAccessTask(user, taskId);
}

router.get('/tasks/:id/attachments', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const workerMode = isWorkerRole(req.user);
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const rootId = grp ? grp.rootId : req.params.id;
    const isRootGroupView = !workerMode && grp && grp.groupIds.length > 1 && req.params.id === rootId;

    let rows;
    if (isRootGroupView) {
      const resAtt = await pool.query(
        `SELECT a.id, a.type, a.original_name, a.mime_type, a.size_bytes, a.comment, a.created_at,
                a.task_id AS source_task_id, t.contractor AS task_contractor_name, t.split_part,
                false AS from_contract, NULL::integer AS contract_id
         FROM task_attachments a
         LEFT JOIN tasks t ON t.id = a.task_id
         WHERE a.task_id = ANY($1::text[])
         ORDER BY a.created_at DESC`,
        [grp.groupIds]
      );
      rows = resAtt.rows;
    } else if (workerMode && grp && grp.isChild) {
      const resAtt = await pool.query(
        `SELECT a.id, a.type, a.original_name, a.mime_type, a.size_bytes, a.comment, a.created_at,
                a.task_id AS source_task_id, t.contractor AS task_contractor_name, t.split_part,
                (a.task_id = $2) AS from_root_shared,
                false AS from_contract, NULL::integer AS contract_id
         FROM task_attachments a
         LEFT JOIN tasks t ON t.id = a.task_id
         WHERE a.task_id = $1 OR (a.task_id = $2 AND a.type = 'scheme')
         ORDER BY a.created_at DESC`,
        [req.params.id, rootId]
      );
      rows = resAtt.rows;
    } else {
      const resAtt = await pool.query(
        `SELECT a.id, a.type, a.original_name, a.mime_type, a.size_bytes, a.comment, a.created_at,
                a.task_id AS source_task_id, t.contractor AS task_contractor_name, t.split_part,
                false AS from_contract, NULL::integer AS contract_id
         FROM task_attachments a
         LEFT JOIN tasks t ON t.id = a.task_id
         WHERE a.task_id = $1
         ORDER BY a.created_at DESC`,
        [req.params.id]
      );
      rows = resAtt.rows;
    }

    for (const a of rows) {
      const fixedName = fixUtf8Filename(a.original_name);
      if (fixedName && fixedName !== a.original_name) {
        a.original_name = fixedName;
        pool.query('UPDATE task_attachments SET original_name = $1 WHERE id = $2', [fixedName, a.id]).catch(() => {});
      }
    }

    // Подтягиваем вложения Генерального контракта (ТЗ, проект, смета)
    const { rows: tRows } = await pool.query('SELECT contract_id FROM tasks WHERE id = $1', [rootId]);
    if (tRows.length && tRows[0].contract_id) {
      const cId = tRows[0].contract_id;
      const { rows: cAtts } = await pool.query(`
        SELECT id, 'tz' AS type, original_name, mime_type, size_bytes, comment, created_at, true AS from_contract, contract_id
        FROM contract_attachments
        WHERE contract_id = $1
        ORDER BY created_at DESC
      `, [cId]);
      for (const ca of cAtts) {
        ca.original_name = fixUtf8Filename(ca.original_name);
        rows.push(ca);
      }
    }

    res.json(rows);
  } catch(e) { sendError(res, e); }
});

router.post('/tasks/:id/attachments', authenticateToken, uploadAttachment.array('files', 50), async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' })
    }
    const type = req.body.type
    const allowedTypes = ['photo_report', 'scheme', 'act', 'receipt', 'pi_excel', 'order_pdf', 'checklist', 'tz', 'project', 'estimate', 'spec', 'contract_doc', 'other'];
    if (!allowedTypes.includes(type)) {
      return res.status(400).json({ error: 'Некорректный тип вложения' })
    }
    const inserted = []
    for (const file of req.files) {
      const cleanOriginalName = fixUtf8Filename(file.originalname);
      const { rows } = await pool.query(
        `INSERT INTO task_attachments (task_id, type, file_path, original_name, mime_type, size_bytes, uploaded_by, comment)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, type, original_name, mime_type, size_bytes, comment, created_at`,
        [req.params.id, type, file.filename, cleanOriginalName, file.mimetype, file.size, req.user.id, req.body.comment || null]
      )
      inserted.push(rows[0])
    }
    res.json(inserted)
  } catch(e) { sendError(res, e); }
});

router.get('/attachments/:attachmentId/file', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM task_attachments WHERE id = $1', [req.params.attachmentId])
    const att = rows[0]
    if (!att) return res.status(404).json({ error: 'Файл не найден' })
    let hasAccess = await canAccessTaskAttachments(req.user, att.task_id);
    if (!hasAccess && att.type === 'scheme') {
      const { rows: childRows } = await pool.query('SELECT id FROM tasks WHERE parent_task_id = $1', [att.task_id]);
      for (const cr of childRows) {
        if (await canAccessTaskAttachments(req.user, cr.id)) {
          hasAccess = true;
          break;
        }
      }
    }
    if (!hasAccess) {
      return res.status(403).json({ error: 'Нет доступа' })
    }
    const cleanName = fixUtf8Filename(att.original_name || att.file_path);
    const ext = path.extname(cleanName).toLowerCase();
    const disp = ['.flw', '.zip', '.rar', '.7z'].includes(ext) ? 'attachment' : 'inline';
    res.sendFile(path.join(UPLOADS_DIR, att.file_path), {
      headers: { 'Content-Disposition': `${disp}; filename*=UTF-8''${encodeURIComponent(cleanName)}` }
    })
  } catch(e) { sendError(res, e); }
});

router.delete('/attachments/:attachmentId', authenticateToken, async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM task_attachments WHERE id = $1', [req.params.attachmentId])
    const att = rows[0]
    if (!att) return res.status(404).json({ error: 'Файл не найден' })
    const role = String(req.user?.role || '').toLowerCase();
    // Удалять может админ, руководитель, или сам загрузивший
    if (!['admin', 'director'].includes(role) && att.uploaded_by !== req.user.id) {
      return res.status(403).json({ error: 'Нет доступа' })
    }
    await pool.query('DELETE FROM task_attachments WHERE id = $1', [req.params.attachmentId])
    fs.unlink(path.join(UPLOADS_DIR, att.file_path), () => {}) // не блокируем ответ, если файла вдруг нет
    res.json({ success: true })
  } catch(e) { sendError(res, e); }
});

// ─── Хелперы общего Кабельного журнала (КЖ) с привязкой к исполнителю ───────
async function resolvePortOwner(taskId) {
  const grp = await getTaskGroupInfo(pool, taskId);
  const rootId = grp ? grp.rootId : taskId;
  const groupIds = grp ? grp.groupIds : [taskId];
  const curTask = grp ? grp.task : null;
  let contractorId = curTask?.contractor_id ? Number(curTask.contractor_id) : null;
  let contractorName = (curTask?.contractor || '').trim();

  if (!contractorId || !contractorName) {
    const { rows: subRows } = await pool.query(
      `SELECT contractor_id, contractor_name
       FROM task_subcontracts
       WHERE task_id = $1 AND COALESCE(status, '') NOT IN ('cancelled', 'replaced', 'closed')
       ORDER BY id DESC LIMIT 1`,
      [taskId]
    );
    if (subRows[0]) {
      if (!contractorId && subRows[0].contractor_id) contractorId = Number(subRows[0].contractor_id);
      if (!contractorName && subRows[0].contractor_name) contractorName = String(subRows[0].contractor_name).trim();
    }
  }
  return { grp, rootId, groupIds, sourceTaskId: taskId, contractorId, contractorName };
}

async function getUserEffectiveContractorId(user) {
  if (!user || !user.id) return user?.contractorId ? Number(user.contractorId) : null;
  const { rows } = await pool.query(
    `SELECT COALESCE(u.contractor_id, s.contractor_id) AS eff_cid
     FROM users u
     LEFT JOIN specialists s ON s.id = u.specialist_id OR s.user_id = u.id
     WHERE u.id = $1 LIMIT 1`,
    [user.id]
  );
  return rows[0]?.eff_cid ? Number(rows[0].eff_cid) : (user.contractorId ? Number(user.contractorId) : null);
}

// ─── API: ПРОТОКОЛ ИЗМЕРЕНИЙ (КЖ/ПИ) ─────────────────────────────────────────
router.get('/tasks/:id/ports', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const { groupIds } = await resolvePortOwner(req.params.id);
    const { rows } = await pool.query(
      `SELECT p.*,
              COALESCE(NULLIF(TRIM(p.contractor_name), ''), t.contractor, '') AS resolved_contractor_name,
              COALESCE(p.source_task_id, p.task_id) AS effective_source_task_id
       FROM task_ports p
       LEFT JOIN tasks t ON t.id = COALESCE(p.source_task_id, p.task_id)
       WHERE p.task_id = ANY($1::text[])
       ORDER BY p.id ASC`,
      [groupIds]
    );
    const workerMode = isWorkerRole(req.user);
    let workerAllowedTasks = null;
    let workerCid = null;
    if (workerMode) {
      workerAllowedTasks = new Set();
      workerCid = await getUserEffectiveContractorId(req.user);
      for (const gid of groupIds) {
        if (await canAccessTaskAttachments(req.user, gid)) {
          workerAllowedTasks.add(gid);
        }
      }
    }

    const enriched = rows.map(r => {
      const ownerTaskId = r.effective_source_task_id || r.task_id;
      let canEdit = true;
      if (workerMode) {
        const ownsTask = workerAllowedTasks.has(ownerTaskId);
        const mismatchContr = Boolean(workerCid && r.contractor_id && Number(r.contractor_id) !== workerCid);
        canEdit = Boolean(ownsTask && !mismatchContr);
      }
      return {
        ...r,
        source_task_id: ownerTaskId,
        contractor_name: r.resolved_contractor_name || r.contractor_name || '',
        can_edit: canEdit
      };
    });
    res.json(enriched);
  } catch(e) { sendError(res, e); }
});

router.post('/tasks/:id/ports', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const owner = await resolvePortOwner(req.params.id);
    const workerMode = isWorkerRole(req.user);
    const {
      portNumber, patchPanel, room, marking, cableLength, cabinet, unit, crimping, testingStatus,
      building, floor, cableMark, outletMarking, notes,
      contractorId, contractorName, sourceTaskId
    } = req.body;

    let rowSourceTaskId = owner.sourceTaskId;
    let rowContractorId = owner.contractorId;
    let rowContractorName = owner.contractorName;
    if (!workerMode) {
      if (sourceTaskId && owner.groupIds.includes(String(sourceTaskId))) {
        rowSourceTaskId = String(sourceTaskId);
      }
      if (contractorId !== undefined) rowContractorId = contractorId ? parseInt(contractorId, 10) : null;
      if (contractorName !== undefined) rowContractorName = String(contractorName || '').trim();
    }

    const { rows } = await pool.query(
      `INSERT INTO task_ports (
        task_id, source_task_id, contractor_id, contractor_name,
        port_number, patch_panel, room, marking, cable_length, cabinet, unit, crimping, testing_status,
        building, floor, cable_mark, outlet_marking, notes
      )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING *`,
      [
        owner.rootId,
        rowSourceTaskId,
        rowContractorId,
        rowContractorName || null,
        portNumber || null,
        patchPanel || null,
        room || null,
        marking || null,
        cableLength !== null && cableLength !== undefined && cableLength !== '' ? Number(cableLength) : null,
        cabinet || null,
        unit || null,
        crimping || null,
        testingStatus || null,
        building || null,
        floor || null,
        cableMark || null,
        outletMarking || null,
        notes || null
      ]
    );
    res.json({ ...rows[0], can_edit: true });
  } catch(e) { sendError(res, e); }
});

router.post('/tasks/:id/ports/batch', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const { ports, replaceExisting, replaceAllGroup } = req.body;
    if (!Array.isArray(ports)) return res.status(400).json({ error: 'ports must be an array' });

    const owner = await resolvePortOwner(req.params.id);
    const workerMode = isWorkerRole(req.user);
    const numVal = v => (v === '' || v == null || !Number.isFinite(Number(v))) ? null : Number(v);
    const rowsPayload = ports.map(p => {
      const rawCid = (!workerMode && p.contractorId !== undefined)
        ? (p.contractorId != null && p.contractorId !== '' && Number.isFinite(Number(p.contractorId)) ? parseInt(p.contractorId, 10) : null)
        : owner.contractorId;
      const rawCname = (!workerMode && p.contractorName !== undefined)
        ? (String(p.contractorName || '').trim() || null)
        : (owner.contractorName || null);
      const rawSrc = (!workerMode && p.sourceTaskId && owner.groupIds.includes(String(p.sourceTaskId)))
        ? String(p.sourceTaskId)
        : owner.sourceTaskId;
      return {
        source_task_id: rawSrc,
        contractor_id: rawCid,
        contractor_name: rawCname,
        port_number: p.portNumber ?? p.port_number ?? null,
        patch_panel: p.patchPanel ?? p.patch_panel ?? null,
        room: p.room ?? null,
        marking: p.marking ?? null,
        cable_length: numVal(p.cableLength ?? p.cable_length),
        cabinet: p.cabinet ?? null,
        unit: p.unit ?? null,
        crimping: p.crimping ?? null,
        testing_status: p.testingStatus ?? p.testing_status ?? null,
        building: p.building ?? null,
        floor: p.floor ?? null,
        cable_mark: p.cableMark ?? p.cable_mark ?? null,
        outlet_marking: p.outletMarking ?? p.outlet_marking ?? null,
        notes: p.notes ?? null
      };
    });

    const inserted = await withTx(async (c) => {
      if (replaceExisting) {
        if (!workerMode && owner.groupIds.length <= 1 && replaceAllGroup !== false) {
          await c.query('DELETE FROM task_ports WHERE task_id = ANY($1::text[])', [owner.groupIds]);
        } else if (!workerMode && replaceAllGroup === true) {
          await c.query('DELETE FROM task_ports WHERE task_id = ANY($1::text[])', [owner.groupIds]);
        } else {
          // Удаляем строго строки только текущей части заявки (не затрагивая строки другого подрядчика)
          await c.query(
            'DELETE FROM task_ports WHERE task_id = ANY($1::text[]) AND COALESCE(source_task_id, task_id) = $2',
            [owner.groupIds, req.params.id]
          );
        }
      }
      if (!rowsPayload.length) return [];
      const { rows } = await c.query(`
        INSERT INTO task_ports (
          task_id, source_task_id, contractor_id, contractor_name,
          port_number, patch_panel, room, marking, cable_length, cabinet, unit, crimping, testing_status,
          building, floor, cable_mark, outlet_marking, notes
        )
        SELECT $1, x.source_task_id, x.contractor_id, x.contractor_name,
               x.port_number, x.patch_panel, x.room, x.marking, x.cable_length, x.cabinet, x.unit, x.crimping, x.testing_status,
               x.building, x.floor, x.cable_mark, x.outlet_marking, x.notes
        FROM jsonb_to_recordset($2::jsonb) AS x(
          source_task_id text, contractor_id integer, contractor_name text,
          port_number text, patch_panel text, room text, marking text, cable_length numeric,
          cabinet text, unit text, crimping text, testing_status text,
          building text, floor text, cable_mark text, outlet_marking text, notes text
        )
        RETURNING *
      `, [owner.rootId, JSON.stringify(rowsPayload)]);
      return rows.map(r => ({ ...r, can_edit: true }));
    });
    res.json({ success: true, count: inserted.length, rows: inserted });
  } catch(e) { sendError(res, e); }
});

router.put('/ports/:rowId', authenticateToken, async (req, res) => {
  try {
    const { rows: existing } = await pool.query(
      'SELECT task_id, source_task_id, contractor_id FROM task_ports WHERE id=$1',
      [req.params.rowId]
    );
    if (!existing[0]) return res.status(404).json({ error: 'Строка не найдена' });
    const portRow = existing[0];
    const ownerTaskId = portRow.source_task_id || portRow.task_id;
    const workerMode = isWorkerRole(req.user);

    if (workerMode) {
      if (!(await canAccessTaskAttachments(req.user, ownerTaskId))) {
        return res.status(403).json({ error: 'Нельзя изменять строки КЖ другого исполнителя' });
      }
      const wCid = await getUserEffectiveContractorId(req.user);
      if (wCid && portRow.contractor_id && Number(portRow.contractor_id) !== wCid) {
        return res.status(403).json({ error: 'Нельзя изменять строки КЖ другого исполнителя' });
      }
    } else if (!(await canAccessTaskAttachments(req.user, portRow.task_id))) {
      return res.status(403).json({ error: 'Нет доступа' });
    }

    const {
      portNumber, patchPanel, room, marking, cableLength, cabinet, unit, crimping, testingStatus,
      building, floor, cableMark, outletMarking, notes,
      contractorId, contractorName, sourceTaskId
    } = req.body;
    const { rows } = await pool.query(
      `UPDATE task_ports SET
        port_number   = CASE WHEN $2::boolean THEN $3 ELSE port_number END,
        patch_panel   = CASE WHEN $4::boolean THEN $5 ELSE patch_panel END,
        room          = CASE WHEN $6::boolean THEN $7 ELSE room END,
        marking       = CASE WHEN $8::boolean THEN $9 ELSE marking END,
        cable_length  = CASE WHEN $10::boolean THEN $11::numeric ELSE cable_length END,
        cabinet       = CASE WHEN $12::boolean THEN $13 ELSE cabinet END,
        unit          = CASE WHEN $14::boolean THEN $15 ELSE unit END,
        crimping      = CASE WHEN $16::boolean THEN $17 ELSE crimping END,
        testing_status= CASE WHEN $18::boolean THEN $19 ELSE testing_status END,
        building      = CASE WHEN $20::boolean THEN $21 ELSE building END,
        floor         = CASE WHEN $22::boolean THEN $23 ELSE floor END,
        cable_mark    = CASE WHEN $24::boolean THEN $25 ELSE cable_mark END,
        outlet_marking= CASE WHEN $26::boolean THEN $27 ELSE outlet_marking END,
        notes         = CASE WHEN $28::boolean THEN $29 ELSE notes END,
        contractor_id = CASE WHEN $30::boolean THEN $31::integer ELSE contractor_id END,
        contractor_name = CASE WHEN $32::boolean THEN $33 ELSE contractor_name END,
        source_task_id = CASE WHEN $34::boolean THEN $35 ELSE source_task_id END
       WHERE id=$1 RETURNING *`,
      [
        req.params.rowId,
        portNumber !== undefined, portNumber || null,
        patchPanel !== undefined, patchPanel || null,
        room !== undefined, room || null,
        marking !== undefined, marking || null,
        cableLength !== undefined, (cableLength !== '' && cableLength !== null) ? Number(cableLength) : null,
        cabinet !== undefined, cabinet || null,
        unit !== undefined, unit || null,
        crimping !== undefined, crimping || null,
        testingStatus !== undefined, testingStatus || null,
        building !== undefined, building || null,
        floor !== undefined, floor || null,
        cableMark !== undefined, cableMark || null,
        outletMarking !== undefined, outletMarking || null,
        notes !== undefined, notes || null,
        !workerMode && contractorId !== undefined, contractorId ? parseInt(contractorId, 10) : null,
        !workerMode && contractorName !== undefined, contractorName ? String(contractorName).trim() : null,
        !workerMode && sourceTaskId !== undefined, sourceTaskId || null
      ]
    );
    res.json({ ...rows[0], can_edit: true });
  } catch(e) { sendError(res, e); }
});

router.delete('/ports/:rowId', authenticateToken, async (req, res) => {
  try {
    const { rows: existing } = await pool.query(
      'SELECT task_id, source_task_id, contractor_id FROM task_ports WHERE id=$1',
      [req.params.rowId]
    );
    if (!existing[0]) return res.status(404).json({ error: 'Строка не найдена' });
    const portRow = existing[0];
    const ownerTaskId = portRow.source_task_id || portRow.task_id;
    const workerMode = isWorkerRole(req.user);

    if (workerMode) {
      if (!(await canAccessTaskAttachments(req.user, ownerTaskId))) {
        return res.status(403).json({ error: 'Нельзя удалять строки КЖ другого исполнителя' });
      }
      const wCid = await getUserEffectiveContractorId(req.user);
      if (wCid && portRow.contractor_id && Number(portRow.contractor_id) !== wCid) {
        return res.status(403).json({ error: 'Нельзя удалять строки КЖ другого исполнителя' });
      }
    } else if (!(await canAccessTaskAttachments(req.user, portRow.task_id))) {
      return res.status(403).json({ error: 'Нет доступа' });
    }

    await pool.query('DELETE FROM task_ports WHERE id=$1', [req.params.rowId]);
    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = COALESCE(t.parent_task_id, t.id) AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [portRow.task_id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch(e) { sendError(res, e); }
});

// ─── API: ЧЕК-ЛИСТ ОБСЛЕДОВАНИЯ ОБЪЕКТА (ТМЦ И ХАРАКТЕРИСТИКИ СКС) ───────────
router.get('/tasks/:id/checklist', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const rootId = grp ? grp.rootId : req.params.id;
    const { rows } = await pool.query(
      'SELECT * FROM task_checklists WHERE task_id = $1 ORDER BY id DESC LIMIT 1',
      [rootId]
    );
    res.json(rows[0] || null);
  } catch(e) { sendError(res, e); }
});

router.post('/tasks/:id/checklist', authenticateToken, async (req, res) => {
  try {
    if (!(await canAccessTaskAttachments(req.user, req.params.id))) {
      return res.status(403).json({ error: 'Нет доступа к этой заявке' });
    }
    const grp = await getTaskGroupInfo(pool, req.params.id);
    const rootId = grp ? grp.rootId : req.params.id;

    const b = req.body || {};
    const { rows: existing } = await pool.query('SELECT id FROM task_checklists WHERE task_id = $1', [rootId]);

    const params = [
      rootId,
      b.inspectionDate || null,
      b.znoNumber || rootId,
      b.address || null,
      b.roomName || null,
      b.inspectorName || req.user.fullName || null,
      b.sbsContact || null,
      b.workType || null,
      Number(b.portsInstallQty) || 0,
      Number(b.portsRelocateQty) || 0,
      Number(b.portsDismantleQty) || 0,
      Number(b.portsRestoreQty) || 0,
      b.mountSurface || null,
      Boolean(b.hasFloorHatches),
      Boolean(b.hasDrops),
      b.outletSurface || null,
      Boolean(b.tableExists),
      Boolean(b.workplaceOccupied),
      b.tableInstallDate || null,
      Boolean(b.raisedFloor),
      Number(b.ceilingHeightMm) || 0,
      Boolean(b.hasInterfloorPass),
      Boolean(b.interfloorHasSpace),
      Boolean(b.hasMetalTray),
      Boolean(b.metalTrayHasSpace),
      Boolean(b.hasTrunking),
      b.trunkingBrandSize || null,
      b.trunkingSize || null,
      Boolean(b.trunkingInstallNeeded),
      Number(b.trunkingInstallMeters) || 0,
      Boolean(b.electricSocketsReady),
      b.electricSocketsMountType || null,
      Boolean(b.hasServerRoom),
      b.serverRoomInfo || null,
      Boolean(b.hasTelecomRack),
      b.telecomRackInfo || null,
      Boolean(b.patchPanelInstallNeeded),
      b.freePatchPanelNum || null,
      b.portsMarking || null,
      Boolean(b.materialsNeeded),
      Number(b.matPatchPanelsQty) || 0,
      Number(b.matCableOrganizersQty) || 0,
      Number(b.matKeystoneBlackQty) || 0,
      Number(b.matKeystoneWhiteQty) || 0,
      Number(b.matFaceplatesFramesQty) || 0,
      Number(b.matCableMeters) || 0,
      Number(b.matSurfaceBoxesQty) || 0,
      b.notes || null,
      JSON.stringify(b.rawChecklistData || {}),
      req.user.id
    ];

    let result;
    if (existing && existing.length > 0) {
      // Обновляем существующий чек-лист
      const updateQuery = `
        UPDATE task_checklists SET
          inspection_date = $2, zno_number = $3, address = $4, room_name = $5,
          inspector_name = $6, sbs_contact = $7, work_type = $8,
          ports_install_qty = $9, ports_relocate_qty = $10, ports_dismantle_qty = $11, ports_restore_qty = $12,
          mount_surface = $13, has_floor_hatches = $14, has_drops = $15, outlet_surface = $16,
          table_exists = $17, workplace_occupied = $18, table_install_date = $19, raised_floor = $20,
          ceiling_height_mm = $21, has_interfloor_pass = $22, interfloor_has_space = $23,
          has_metal_tray = $24, metal_tray_has_space = $25, has_trunking = $26, trunking_brand_size = $27,
          trunking_size = $28, trunking_install_needed = $29, trunking_install_meters = $30,
          electric_sockets_ready = $31, electric_sockets_mount_type = $32, has_server_room = $33,
          server_room_info = $34, has_telecom_rack = $35, telecom_rack_info = $36,
          patch_panel_install_needed = $37, free_patch_panel_num = $38, ports_marking = $39,
          materials_needed = $40, mat_patch_panels_qty = $41, mat_cable_organizers_qty = $42,
          mat_keystone_black_qty = $43, mat_keystone_white_qty = $44, mat_faceplates_frames_qty = $45,
          mat_cable_meters = $46, mat_surface_boxes_qty = $47, notes = $48, raw_checklist_data = $49,
          updated_at = NOW()
        WHERE task_id = $1 RETURNING *
      `;
      result = await pool.query(updateQuery, params.slice(0, 49));
    } else {
      // Создаем новую запись
      const insertQuery = `
        INSERT INTO task_checklists (
          task_id, inspection_date, zno_number, address, room_name,
          inspector_name, sbs_contact, work_type,
          ports_install_qty, ports_relocate_qty, ports_dismantle_qty, ports_restore_qty,
          mount_surface, has_floor_hatches, has_drops, outlet_surface,
          table_exists, workplace_occupied, table_install_date, raised_floor,
          ceiling_height_mm, has_interfloor_pass, interfloor_has_space,
          has_metal_tray, metal_tray_has_space, has_trunking, trunking_brand_size,
          trunking_size, trunking_install_needed, trunking_install_meters,
          electric_sockets_ready, electric_sockets_mount_type, has_server_room,
          server_room_info, has_telecom_rack, telecom_rack_info,
          patch_panel_install_needed, free_patch_panel_num, ports_marking,
          materials_needed, mat_patch_panels_qty, mat_cable_organizers_qty,
          mat_keystone_black_qty, mat_keystone_white_qty, mat_faceplates_frames_qty,
          mat_cable_meters, mat_surface_boxes_qty, notes, raw_checklist_data,
          created_by
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
          $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
          $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44,
          $45, $46, $47, $48, $49, $50
        ) RETURNING *
      `;
      result = await pool.query(insertQuery, params);
    }

    res.json(result.rows[0]);
  } catch(e) { sendError(res, e); }
});

// Эндпоинт для сводной аналитики/прогноза по материалам на основе всех чек-листов
router.get('/checklists/materials-summary', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT 
        COUNT(*) as total_checklists,
        SUM(mat_patch_panels_qty) as total_patch_panels,
        SUM(mat_cable_organizers_qty) as total_cable_organizers,
        SUM(mat_keystone_black_qty) as total_keystone_black,
        SUM(mat_keystone_white_qty) as total_keystone_white,
        SUM(mat_faceplates_frames_qty) as total_faceplates,
        SUM(mat_cable_meters) as total_cable_meters,
        SUM(mat_surface_boxes_qty) as total_surface_boxes,
        ROUND(AVG(NULLIF(mat_cable_meters, 0) / NULLIF(ports_install_qty, 0)), 1) as avg_cable_per_port
      FROM task_checklists
    `);
    res.json(rows[0]);
  } catch(e) { sendError(res, e); }
});




router.get('/export/app2/:id', authenticateToken, requireRole(...EXPORT_ROLES), handleMaterialSpecExport);
router.get('/export/:type/:id', authenticateToken, requireRole(...EXPORT_ROLES), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'Заявка не найдена' });
    const task = rowToTask(rows[0]);
    const type = req.params.type;
    const { contractorId, contractorName } = req.query || {};
    const targetContractor = (contractorName && contractorName.trim()) || (task.contractor && task.contractor.trim()) || null;

    let wb, suffix;
    if (type === 'invoice') {
      wb = buildInvoice(task, targetContractor);
      suffix = targetContractor ? `_Счёт_${targetContractor}` : '_Счёт';
    } else if (type === 'act') {
      wb = buildAct(task, targetContractor);
      suffix = targetContractor ? `_Акт_${targetContractor}` : '_Акт';
    } else {
      // Приложение №2: ищем позиции task_items
      let itemsQuery = 'SELECT * FROM task_items WHERE task_id = $1';
      const params = [req.params.id];
      if (contractorId) {
        itemsQuery += ' AND contractor_id = $2';
        params.push(contractorId);
      } else if (targetContractor) {
        itemsQuery += ' AND (LOWER(TRIM(contractor_name)) = LOWER(TRIM($2)) OR contractor_name IS NULL)';
        params.push(targetContractor);
      }
      itemsQuery += ' ORDER BY id ASC';
      const itemsRes = await pool.query(itemsQuery, params);
      wb = buildApp2(task, targetContractor, itemsRes.rows);
      suffix = targetContractor ? `_Приложение_2_${targetContractor}` : '_Приложение_2';
    }
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    const filename = (task.id + suffix + '.xlsx').replace(/[/\\?%*:|"<>]/g, '-');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(filename));
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  } catch(e) { sendError(res, e); }
});

// ─── API: ПОДТАБЛИЦА СОСТАВА РАБОТ (TASK_ITEMS) ──────────────────────────────
router.get('/tasks/:id/items', authenticateToken, async (req, res) => {
  try {
    const kind = String(req.query.kind || 'materials').toLowerCase();
    let { rows } = await pool.query(
      `SELECT ti.*, c.name_short AS contractor_short_name, c.inn AS contractor_inn,
              sc.name_short AS supplier_contractor_name
       FROM task_items ti
       LEFT JOIN contractors c ON c.id = ti.contractor_id
       LEFT JOIN contractors sc ON sc.id = ti.supplier_contractor_id
       WHERE ti.task_id = $1
       ORDER BY COALESCE(ti.sort_order, ti.id::numeric) ASC, ti.id ASC`,
      [req.params.id]
    );

    if (kind === 'works') {
      const workRows = dedupeWorkTaskItems(rows.filter(isWorkTaskItem));
      return res.json(isWorkerRole(req.user) ? workRows.map(it => ({
        ...it,
        price_customer: null,
        amount_customer: null,
        price_contractor: null,
        amount_contractor: null
      })) : workRows);
    }

    // По умолчанию ('materials') скрываем строки СМР-работ из блока «Материалы и оборудование»
    if (kind !== 'all') {
      rows = rows.filter(it => !isWorkTaskItem(it));
    }

    // Если материалов в task_items нет, но есть task_materials — авто-синхронизируем сериализованно под advisory-lock
    if (!rows.length && kind !== 'works') {
      rows = await withTx(async (c) => {
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['items-sync:' + req.params.id]);
        const precheck = await c.query(
          `SELECT ti.*, c.name_short AS contractor_short_name, c.inn AS contractor_inn,
                  sc.name_short AS supplier_contractor_name
           FROM task_items ti
           LEFT JOIN contractors c ON c.id = ti.contractor_id
           LEFT JOIN contractors sc ON sc.id = ti.supplier_contractor_id
           WHERE ti.task_id = $1
           ORDER BY COALESCE(ti.sort_order, ti.id::numeric) ASC, ti.id ASC`,
          [req.params.id]
        );
        const existingNonWorks = precheck.rows.filter(it => !isWorkTaskItem(it));
        if (existingNonWorks.length) {
          return kind === 'all' ? precheck.rows : existingNonWorks;
        }
        const { rows: mats } = await c.query(
          `SELECT tm.*, sc.name_short AS supplier_contractor_name
           FROM task_materials tm
           LEFT JOIN contractors sc ON sc.id = tm.supplier_contractor_id
           WHERE tm.task_id = $1
           ORDER BY tm.id ASC`,
          [req.params.id]
        );
        if (!mats.length) return [];
        for (const m of mats) {
          const qty = m.plan_qty !== null && m.plan_qty !== undefined ? Number(m.plan_qty) : null;
          const pr = Number(m.price || 0) || 0;
          const tot = qty !== null ? Math.round(qty * pr) : 0;
          const { rows: insertedTi } = await c.query(
            `INSERT INTO task_items (
              task_id, work_type, quantity, unit, price_customer, amount_customer,
              price_contractor, amount_contractor, article, article_plan,
              manufacturer, supplier, supplier_contractor_id, source, shipment_method, status,
              demand_name, material_id
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'pending',$16,$17)
            RETURNING id`,
            [
              req.params.id, m.item_name || 'Материал', qty, m.unit || 'шт',
              pr, tot, pr, tot, m.article || null, m.article || null,
              m.manufacturer || null, m.supplier || null, m.supplier_contractor_id || null,
              m.source || null, m.shipment_method || null,
              m.demand_name || m.item_name || null, m.material_id || null
            ]
          );
          if (insertedTi.length) {
            await c.query('UPDATE task_materials SET task_item_id = $1 WHERE id = $2', [insertedTi[0].id, m.id]);
          }
        }
        const recheck = await c.query(
          `SELECT ti.*, c.name_short AS contractor_short_name, c.inn AS contractor_inn,
                  sc.name_short AS supplier_contractor_name
           FROM task_items ti
           LEFT JOIN contractors c ON c.id = ti.contractor_id
           LEFT JOIN contractors sc ON sc.id = ti.supplier_contractor_id
           WHERE ti.task_id = $1
           ORDER BY COALESCE(ti.sort_order, ti.id::numeric) ASC, ti.id ASC`,
          [req.params.id]
        );
        return kind === 'all' ? recheck.rows : recheck.rows.filter(it => !isWorkTaskItem(it));
      });
    }

    if (isWorkerRole(req.user)) {
      res.json(rows.map(it => ({
        ...it,
        price_customer: null,
        amount_customer: null,
        price_contractor: null,
        amount_contractor: null,
        supplier: null,
        supplier_contractor_id: null,
        supplier_contractor_name: null,
        source: null
      })));
    } else {
      res.json(rows);
    }
  } catch (e) {
    sendError(res, e);
  }
});

router.post('/tasks/:id/items', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics', 'to_engineer'), async (req, res) => {
  try {
    const {
      work_type,
      quantity,
      unit = 'шт.',
      price_customer = 0,
      amount_customer = 0,
      contractor_id = null,
      contractor_name = null,
      price_contractor = 0,
      amount_contractor = 0,
      distance_km = 0,
      status = 'pending',
      comment = null,
      article = null,
      supplier = null,
      article_plan = null,
      article_fact = null,
      shipment_date = null,
      shipment_method = null,
      manufacturer = null,
      supplier_contractor_id = null,
      source = null,
      material_id = null,
      demand_name = null
    } = req.body;

    if (!work_type || !work_type.trim()) {
      return res.status(400).json({ error: 'Наименование работы обязательно' });
    }

    const hasQty = quantity !== undefined && quantity !== null && String(quantity).trim() !== '';
    const parsedQty = hasQty ? Number(quantity) : NaN;
    const effectiveQty = Number.isFinite(parsedQty) ? parsedQty : null;

    let effectiveSupplier = supplier ? String(supplier).trim() : null;
    let validSupplierContractorId = null;
    if (supplier_contractor_id !== undefined && supplier_contractor_id !== null && supplier_contractor_id !== '') {
      const scId = parseInt(supplier_contractor_id, 10);
      if (Number.isInteger(scId) && scId > 0) {
        const { rows: scRows } = await pool.query(
          "SELECT id, name_short FROM contractors WHERE id = $1 AND type = 'supplier' AND is_own IS NOT TRUE AND status = 'active'",
          [scId]
        );
        if (!scRows.length) {
          return res.status(400).json({ error: 'Поставщик не найден или неактивен' });
        }
        validSupplierContractorId = scRows[0].id;
        if (!effectiveSupplier) effectiveSupplier = scRows[0].name_short;
      }
    }

    const calcAmountCust = amount_customer !== undefined && amount_customer !== null && amount_customer !== ''
      ? Number(amount_customer)
      : (effectiveQty !== null ? effectiveQty * Number(price_customer || 0) : 0);
    const calcAmountCont = amount_contractor !== undefined && amount_contractor !== null && amount_contractor !== ''
      ? Number(amount_contractor)
      : (effectiveQty !== null ? effectiveQty * Number(price_contractor || 0) : 0);
    const effectiveArtPlan = article_plan ? String(article_plan).trim() : (article ? String(article).trim() : null);
    const effectiveArtFact = article_fact ? String(article_fact).trim() : null;
    const effectiveShipMethod = shipment_method ? String(shipment_method).trim() : null;
    const effectiveManuf = manufacturer ? String(manufacturer).trim() : null;
    const effectiveSource = source ? String(source).trim() : null;
    const effectiveMatId = material_id ? parseInt(material_id, 10) : null;
    const effectiveDemandName = demand_name ? String(demand_name).trim() : work_type.trim();

    const { rows } = await pool.query(
      `INSERT INTO task_items (
        task_id, work_type, quantity, unit,
        price_customer, amount_customer,
        contractor_id, contractor_name,
        price_contractor, amount_contractor,
        distance_km, status, comment,
        article, supplier,
        article_plan, article_fact, shipment_date, shipment_method,
        manufacturer, supplier_contractor_id, source, material_id, demand_name
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
      RETURNING *`,
      [
        req.params.id, work_type.trim(), effectiveQty, unit || 'шт.',
        Number(price_customer) || 0, calcAmountCust,
        contractor_id ? parseInt(contractor_id, 10) : null, contractor_name ? contractor_name.trim() : null,
        Number(price_contractor) || 0, calcAmountCont,
        Number(distance_km) || 0, status || 'pending', comment || null,
        effectiveArtPlan, effectiveSupplier,
        effectiveArtPlan, effectiveArtFact, shipment_date || null, effectiveShipMethod,
        effectiveManuf, validSupplierContractorId, effectiveSource, effectiveMatId, effectiveDemandName
      ]
    );

    // Авто-пересчет суммы в tasks
    await recalcTaskAmount(pool, req.params.id);

    // Синхронизация правок с task_materials (вкладка "Закрытие и учет ТМЦ")
    if (rows[0]) {
      const it = rows[0];
      const pr = it.price_customer || it.price_contractor || 0;
      const tot = it.quantity !== null && it.quantity !== undefined ? Math.round(Number(it.quantity) * Number(pr)) : null;
      await pool.query(`
        INSERT INTO task_materials (
          task_id, task_item_id, item_name, article, unit, plan_qty, fact_qty, price, total_price,
          supplier, supplier_contractor_id, source, manufacturer, shipment_method,
          material_id, demand_name
        ) VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9, $10, $11, $12, $13, $14, $15)
      `, [
        req.params.id, it.id, it.work_type, it.article_plan || it.article || null, it.unit || 'шт',
        it.quantity, pr, tot,
        it.supplier || null, it.supplier_contractor_id || null, it.source || null,
        it.manufacturer || null, it.shipment_method || null, it.material_id || null,
        it.demand_name || it.work_type
      ]);
      try {
        const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
        const eid = String(it.id);
        await recordProvenanceBatch(pool, [
          { entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'work_type', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.work_type },
          { entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'quantity', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.quantity },
          { entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'price_contractor', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.price_contractor },
          { entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'price_customer', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.price_customer },
          ...(it.supplier ? [{ entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'supplier', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.supplier }] : []),
          ...(it.article_plan || it.article ? [{ entity_type: 'task_item', entity_id: eid, task_id: req.params.id, field_key: 'article', source_type: 'manual', source_label: 'Добавлено в карточке', actor_id: req.user?.id, actor_name: actorName, new_value: it.article_plan || it.article }] : [])
        ]);
      } catch (provErr) {
        console.warn('[PROVENANCE] POST /items warning:', provErr.message);
      }
    }

    res.json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

// Дублировать / разделить позицию материала (для разделения по источникам поставки)
router.post('/tasks/:id/items/:itemId/duplicate', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics', 'to_engineer'), async (req, res) => {
  try {
    const { id, itemId } = req.params;
    const { rows: source } = await pool.query('SELECT * FROM task_items WHERE id = $1 AND task_id = $2', [itemId, id]);
    if (!source.length) return res.status(404).json({ error: 'Позиция не найдена' });
    const s = source[0];

    // 1. Исходная запись и определение материнской (корневой) позиции
    const rootParentId = s.parent_item_id || s.id;

    // 2. Получаем все строки заявки в порядке отображения
    const { rows: allItems } = await pool.query(
      'SELECT id, parent_item_id, pos_label, sort_order FROM task_items WHERE task_id = $1 ORDER BY COALESCE(sort_order, id::numeric) ASC, id ASC',
      [id]
    );

    // Вычисляем базовый номер материнской строки (например, 19)
    let basePos = null;
    const rootItem = allItems.find(it => Number(it.id) === Number(rootParentId));
    if (rootItem && rootItem.pos_label) {
      basePos = String(rootItem.pos_label).split('-')[0].trim();
    }
    if (!basePos) {
      // Ищем порядковый номер среди корневых (не дочерних) элементов
      const rootItems = allItems.filter(it => !it.parent_item_id);
      const rIdx = rootItems.findIndex(it => Number(it.id) === Number(rootParentId));
      basePos = (rIdx !== -1) ? String(rIdx + 1) : String(rootParentId);
      // Сохраняем pos_label для материнской строки, если еще не было
      await pool.query('UPDATE task_items SET pos_label = $1 WHERE id = $2 AND pos_label IS NULL', [basePos, rootParentId]);
    }

    // Считаем существующие копии для этой материнской позиции
    const { rows: existingChildren } = await pool.query(
      'SELECT id, pos_label FROM task_items WHERE task_id = $1 AND parent_item_id = $2',
      [id, rootParentId]
    );
    const childNum = existingChildren.length + 1;
    const newPosLabel = `${basePos}-${childNum}`;

    // 3. Вычисляем порядок сортировки, чтобы дубликат встал сразу за последним элементом своего семейства
    let lastFamilyIdx = -1;
    for (let i = allItems.length - 1; i >= 0; i--) {
      const it = allItems[i];
      if (Number(it.id) === Number(rootParentId) || Number(it.parent_item_id) === Number(rootParentId)) {
        lastFamilyIdx = i;
        break;
      }
    }
    if (lastFamilyIdx === -1) {
      lastFamilyIdx = allItems.findIndex(it => Number(it.id) === Number(itemId));
    }

    let newSortOrder;
    if (lastFamilyIdx !== -1) {
      const currentEff = (allItems[lastFamilyIdx].sort_order !== null && allItems[lastFamilyIdx].sort_order !== undefined)
        ? Number(allItems[lastFamilyIdx].sort_order)
        : Number(allItems[lastFamilyIdx].id);
      const nextItem = allItems[lastFamilyIdx + 1];
      if (nextItem) {
        const nextEff = (nextItem.sort_order !== null && nextItem.sort_order !== undefined)
          ? Number(nextItem.sort_order)
          : Number(nextItem.id);
        if (nextEff > currentEff) {
          newSortOrder = (currentEff + nextEff) / 2;
        } else {
          newSortOrder = currentEff + 0.1;
        }
      } else {
        newSortOrder = currentEff + 1;
      }
    } else {
      newSortOrder = Number(itemId) + 1;
    }

    const { rows: copy } = await pool.query(`
      INSERT INTO task_items (
        task_id, work_type, quantity, unit,
        price_customer, amount_customer,
        contractor_id, contractor_name,
        price_contractor, amount_contractor,
        distance_km, status, comment,
        article, supplier,
        article_plan, article_fact, shipment_date, shipment_method,
        manufacturer, supplier_contractor_id, source, material_id, demand_name,
        sort_order, pos_label, parent_item_id
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27)
      RETURNING *
    `, [
      s.task_id, s.work_type, s.quantity, s.unit,
      s.price_customer, s.amount_customer,
      s.contractor_id, s.contractor_name,
      s.price_contractor, s.amount_contractor,
      s.distance_km, s.status, s.comment,
      s.article, s.supplier,
      s.article_plan, s.article_fact, s.shipment_date, s.shipment_method,
      s.manufacturer, s.supplier_contractor_id, s.source, s.material_id, s.demand_name,
      newSortOrder, newPosLabel, rootParentId
    ]);

    // Синхронизируем дубликат и в task_materials с привязкой task_item_id
    await pool.query(`
      INSERT INTO task_materials (
        task_id, item_name, article, unit, plan_qty, fact_qty, price, total_price, supplier, supplier_contractor_id, source, manufacturer, shipment_method, material_id, demand_name, task_item_id
      ) VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
    `, [
      s.task_id, s.work_type, s.article_plan || s.article, s.unit || 'шт',
      s.quantity, s.price_customer || s.price_contractor || 0,
      s.amount_customer || s.amount_contractor || 0, s.supplier, s.supplier_contractor_id,
      s.source || 'task_items',
      s.manufacturer, s.shipment_method, s.material_id, s.demand_name || s.work_type,
      copy[0].id
    ]);

    res.json(copy[0]);
  } catch (e) {
    sendError(res, e);
  }
});

router.post('/tasks/:id/items/batch', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics', 'to_engineer'), async (req, res) => {
  try {
    const { items, replaceExisting } = req.body;
    if (!Array.isArray(items)) return res.status(400).json({ error: 'items must be an array' });

    const normalizedItems = [];
    for (const it of items) {
      const name = String(it.work_type || it.name || '').trim();
      if (!name) continue;
      const qty = Number(it.quantity || it.qty || 1) || 1;
      const unit = it.unit || 'шт.';
      const priceCust = Number(it.price_customer || it.priceCustomer || 0) || 0;
      const amountCust = Number(it.amount_customer || it.amountCustomer || (qty * priceCust)) || 0;
      const priceCont = Number(it.price_contractor || it.priceContractor || 0) || 0;
      const amountCont = Number(it.amount_contractor || it.amountContractor || (qty * priceCont)) || 0;
      const article = it.article ? String(it.article).trim() : null;
      const artPlan = it.article_plan ? String(it.article_plan).trim() : article;
      const artFact = it.article_fact ? String(it.article_fact).trim() : null;
      const shipDate = it.shipment_date || null;
      const shipMethod = it.shipment_method ? String(it.shipment_method).trim() : null;
      const supplier = it.supplier ? String(it.supplier).trim() : null;
      normalizedItems.push({
        work_type: name,
        quantity: qty,
        unit,
        price_customer: priceCust,
        amount_customer: amountCust,
        contractor_id: it.contractor_id ? parseInt(it.contractor_id, 10) || null : null,
        contractor_name: it.contractor_name || null,
        price_contractor: priceCont,
        amount_contractor: amountCont,
        article: artPlan,
        supplier,
        article_plan: artPlan,
        article_fact: artFact,
        shipment_date: shipDate,
        shipment_method: shipMethod
      });
    }

    const inserted = await withTx(async (c) => {
      if (replaceExisting) {
        await c.query('DELETE FROM task_materials WHERE task_id = $1 AND (is_written_off IS FALSE OR is_written_off IS NULL)', [req.params.id]);
        await c.query('DELETE FROM task_items WHERE task_id = $1', [req.params.id]);
      }
      if (!normalizedItems.length) {
        await recalcTaskAmount(c, req.params.id);
        return [];
      }
      const { rows } = await c.query(`
        INSERT INTO task_items (
          task_id, work_type, quantity, unit,
          price_customer, amount_customer,
          contractor_id, contractor_name,
          price_contractor, amount_contractor,
          article, supplier, status,
          article_plan, article_fact, shipment_date, shipment_method
        )
        SELECT $1, x.work_type, x.quantity, x.unit,
               x.price_customer, x.amount_customer,
               x.contractor_id, x.contractor_name,
               x.price_contractor, x.amount_contractor,
               x.article, x.supplier, 'pending',
               x.article_plan, x.article_fact, x.shipment_date, x.shipment_method
        FROM jsonb_to_recordset($2::jsonb) AS x(
          work_type text, quantity numeric, unit text,
          price_customer numeric, amount_customer numeric,
          contractor_id integer, contractor_name text,
          price_contractor numeric, amount_contractor numeric,
          article text, supplier text,
          article_plan text, article_fact text, shipment_date date, shipment_method text
        )
        RETURNING *
      `, [req.params.id, JSON.stringify(normalizedItems)]);

      const insertedIds = rows.map(r => r.id);
      if (insertedIds.length) {
        await c.query(`
          INSERT INTO task_materials (
            task_id, task_item_id, pos_num, item_name, article, unit, plan_qty, fact_qty, price, total_price, supplier, source
          )
          SELECT task_id, id, (ROW_NUMBER() OVER (ORDER BY id))::text, work_type, COALESCE(article_plan, article),
                 COALESCE(NULLIF(unit, ''), 'шт'), COALESCE(quantity, 1), NULL,
                 COALESCE(NULLIF(price_customer, 0), price_contractor, 0),
                 COALESCE(NULLIF(amount_customer, 0), amount_contractor, COALESCE(quantity, 1) * COALESCE(NULLIF(price_customer, 0), price_contractor, 0), 0),
                 supplier, 'items_excel'
          FROM task_items
          WHERE id = ANY($1::int[])
          ORDER BY id
        `, [insertedIds]);
      }

      await recalcTaskAmount(c, req.params.id);
      return rows;
    });

    res.json({ success: true, count: inserted.length, rows: inserted });
  } catch (e) {
    sendError(res, e);
  }
});

router.put('/tasks/:id/items/:itemId', authenticateToken, requireRole('admin', 'director', 'manager', 'logistics', 'to_engineer'), async (req, res) => {
  try {
    const { rows: prevItemRows } = await pool.query(
      'SELECT * FROM task_items WHERE id = $1 AND task_id = $2',
      [req.params.itemId, req.params.id]
    );
    const prevItem = prevItemRows[0] || null;
    const {
      work_type,
      quantity,
      unit,
      price_customer,
      amount_customer,
      contractor_id,
      contractor_name,
      price_contractor,
      amount_contractor,
      distance_km,
      status,
      comment,
      article,
      supplier,
      article_plan,
      article_fact,
      shipment_date,
      shipment_method,
      manufacturer,
      supplier_contractor_id,
      source,
      material_id,
      demand_name
    } = req.body;

    const hasQty = quantity !== undefined;
    let effectiveQty = undefined;
    if (hasQty) {
      if (quantity === null || String(quantity).trim() === '') {
        effectiveQty = null;
      } else {
        const p = Number(quantity);
        effectiveQty = Number.isFinite(p) ? p : null;
      }
    }

    let effectiveSupplier = supplier !== undefined ? (supplier ? String(supplier).trim() : null) : undefined;
    let validSupplierContractorId = undefined;
    if (supplier_contractor_id !== undefined) {
      if (supplier_contractor_id === null || String(supplier_contractor_id).trim() === '') {
        validSupplierContractorId = null;
      } else {
        const scId = parseInt(supplier_contractor_id, 10);
        if (Number.isInteger(scId) && scId > 0) {
          const { rows: scRows } = await pool.query(
            "SELECT id, name_short FROM contractors WHERE id = $1 AND type = 'supplier' AND is_own IS NOT TRUE AND status = 'active'",
            [scId]
          );
          if (!scRows.length) {
            return res.status(400).json({ error: 'Поставщик не найден или неактивен' });
          }
          validSupplierContractorId = scRows[0].id;
          if (effectiveSupplier === undefined) effectiveSupplier = scRows[0].name_short;
        } else {
          return res.status(400).json({ error: 'Некорректный ID поставщика' });
        }
      }
    }

    const calcAmountCust = amount_customer !== undefined ? Number(amount_customer) : undefined;
    const calcAmountCont = amount_contractor !== undefined ? Number(amount_contractor) : undefined;

    const effectiveArticle = article !== undefined ? (article ? String(article).trim() : null) : undefined;
    let effectiveArticlePlan = article_plan !== undefined ? (article_plan ? String(article_plan).trim() : null) : undefined;
    if (effectiveArticle !== undefined && effectiveArticlePlan === undefined) {
      effectiveArticlePlan = effectiveArticle;
    }

    const { rows } = await pool.query(
      `UPDATE task_items SET
        work_type               = COALESCE($1, work_type),
        quantity                = CASE WHEN $2::boolean THEN $3::numeric ELSE quantity END,
        unit                    = COALESCE($4, unit),
        price_customer          = COALESCE($5, price_customer),
        amount_customer         = COALESCE($6, amount_customer),
        contractor_id           = $7,
        contractor_name         = COALESCE($8, contractor_name),
        price_contractor        = COALESCE($9, price_contractor),
        amount_contractor       = COALESCE($10, amount_contractor),
        distance_km             = COALESCE($11, distance_km),
        status                  = COALESCE($12, status),
        comment                 = COALESCE($13, comment),
        article                 = CASE WHEN $16::boolean THEN $14 ELSE article END,
        supplier                = CASE WHEN $17::boolean THEN $15 ELSE supplier END,
        article_plan            = CASE WHEN $20::boolean THEN $18 ELSE article_plan END,
        article_fact            = CASE WHEN $21::boolean THEN $19 ELSE article_fact END,
        shipment_date           = CASE WHEN $23::boolean THEN $22::date ELSE shipment_date END,
        shipment_method         = CASE WHEN $25::boolean THEN $24 ELSE shipment_method END,
        manufacturer            = CASE WHEN $27::boolean THEN $26 ELSE manufacturer END,
        supplier_contractor_id  = CASE WHEN $29::boolean THEN $28::integer ELSE supplier_contractor_id END,
        source                  = CASE WHEN $31::boolean THEN $30 ELSE source END,
        material_id             = CASE WHEN $33::boolean THEN $32::integer ELSE material_id END,
        demand_name             = CASE WHEN $35::boolean THEN $34 ELSE demand_name END,
        updated_at              = NOW()
      WHERE id = $36 AND task_id = $37
      RETURNING *`,
      [
        work_type ? work_type.trim() : null,
        hasQty, effectiveQty,
        unit || null,
        price_customer !== undefined ? Number(price_customer) : null,
        calcAmountCust,
        contractor_id !== undefined ? (contractor_id ? parseInt(contractor_id, 10) : null) : null,
        contractor_name !== undefined ? (contractor_name ? contractor_name.trim() : null) : null,
        price_contractor !== undefined ? Number(price_contractor) : null,
        calcAmountCont,
        distance_km !== undefined ? Number(distance_km) : null,
        status || null,
        comment !== undefined ? comment : null,
        effectiveArticle !== undefined ? effectiveArticle : null,
        effectiveSupplier !== undefined ? effectiveSupplier : null,
        effectiveArticle !== undefined,
        effectiveSupplier !== undefined,
        effectiveArticlePlan !== undefined ? effectiveArticlePlan : null,
        article_fact !== undefined ? (article_fact ? String(article_fact).trim() : null) : null,
        effectiveArticlePlan !== undefined,
        article_fact !== undefined,
        shipment_date !== undefined ? (shipment_date || null) : null,
        shipment_date !== undefined,
        shipment_method !== undefined ? (shipment_method ? String(shipment_method).trim() : null) : null,
        shipment_method !== undefined,
        manufacturer !== undefined ? (manufacturer ? String(manufacturer).trim() : null) : null,
        manufacturer !== undefined,
        validSupplierContractorId !== undefined ? validSupplierContractorId : null,
        supplier_contractor_id !== undefined,
        source !== undefined ? (source ? String(source).trim() : null) : null,
        source !== undefined,
        material_id !== undefined ? (material_id ? parseInt(material_id, 10) : null) : null,
        material_id !== undefined,
        demand_name !== undefined ? (demand_name ? String(demand_name).trim() : null) : null,
        demand_name !== undefined,
        req.params.itemId,
        req.params.id
      ]
    );

    // Авто-пересчет суммы в tasks
    await recalcTaskAmount(pool, req.params.id);

    // Синхронизация правок с task_materials (вкладка "Закрытие и учет ТМЦ")
    if (rows[0]) {
      const it = rows[0];
      // Ищем связанную запись строго по task_item_id
      const { rows: tmLinked } = await pool.query(
        'SELECT id FROM task_materials WHERE task_id = $1 AND task_item_id = $2',
        [req.params.id, it.id]
      );
      let targetTmId = tmLinked.length ? tmLinked[0].id : null;
      if (!targetTmId) {
        // Безопасное сопоставление одной не привязанной записи в рамках заявки
        const { rows: tmSafe } = await pool.query(
          'SELECT id FROM task_materials WHERE task_id = $1 AND task_item_id IS NULL AND LOWER(TRIM(item_name)) = LOWER(TRIM($2)) LIMIT 1',
          [req.params.id, it.work_type]
        );
        if (tmSafe.length) {
          targetTmId = tmSafe[0].id;
          await pool.query('UPDATE task_materials SET task_item_id = $1 WHERE id = $2', [it.id, targetTmId]);
        }
      }

      if (targetTmId) {
        await pool.query(`
          UPDATE task_materials SET
            item_name = COALESCE($1, item_name),
            plan_qty = CASE WHEN $2::boolean THEN $3::numeric ELSE plan_qty END,
            unit = COALESCE($4, unit),
            price = COALESCE($5, price),
            total_price = CASE
              WHEN fact_qty IS NOT NULL AND COALESCE($5, price) IS NOT NULL THEN ROUND(fact_qty * COALESCE($5, price))
              ELSE total_price
            END,
            supplier = CASE WHEN $6::boolean THEN $7 ELSE supplier END,
            supplier_contractor_id = CASE WHEN $8::boolean THEN $9::integer ELSE supplier_contractor_id END,
            article = COALESCE($10, article),
            manufacturer = COALESCE($11, manufacturer),
            source = COALESCE($12, source),
            shipment_method = COALESCE($13, shipment_method),
            material_id = COALESCE($14, material_id),
            demand_name = COALESCE(demand_name, $15)
          WHERE id = $16 AND (is_written_off IS FALSE OR is_written_off IS NULL)
        `, [
          it.work_type, hasQty, effectiveQty,
          it.unit,
          it.price_customer || it.price_contractor || null,
          supplier !== undefined, it.supplier,
          supplier_contractor_id !== undefined, it.supplier_contractor_id || null,
          it.article_plan || it.article,
          it.manufacturer || null,
          it.source || null,
          it.shipment_method || null,
          it.material_id || null,
          it.demand_name || it.work_type,
          targetTmId
        ]);
      } else {
        await pool.query(`
          INSERT INTO task_materials (
            task_id, task_item_id, item_name, article, unit, plan_qty, fact_qty, price, total_price,
            supplier, supplier_contractor_id, source, manufacturer, shipment_method,
            material_id, demand_name
          ) VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $8, $9, $10, $11, $12, $13, $14, $15)
        `, [
          req.params.id, it.id, it.work_type, it.article_plan || it.article || null, it.unit || 'шт',
          it.quantity, it.price_customer || it.price_contractor || 0,
          it.quantity !== null && it.quantity !== undefined ? Math.round(Number(it.quantity) * Number(it.price_customer || it.price_contractor || 0)) : null,
          it.supplier || null, it.supplier_contractor_id || null, it.source || null,
          it.manufacturer || null, it.shipment_method || null, it.material_id || null,
          it.demand_name || it.work_type
        ]);
      }
    }

    if (rows[0]) {
      try {
        const nextIt = rows[0];
        const eid = String(nextIt.id);
        const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
        const itemEntries = [];
        for (const fk of ['work_type', 'quantity', 'price_contractor', 'price_customer', 'supplier', 'article']) {
          const oldV = prevItem ? prevItem[fk] : null;
          const newV = nextIt[fk];
          const oldS = oldV === null || oldV === undefined ? '' : String(oldV).trim();
          const newS = newV === null || newV === undefined ? '' : String(newV).trim();
          if (oldS !== newS) {
            itemEntries.push({
              entity_type: 'task_item',
              entity_id: eid,
              task_id: req.params.id,
              field_key: fk,
              source_type: 'manual',
              source_label: 'Правка позиции',
              actor_id: req.user?.id || null,
              actor_name: actorName,
              prev_value: prevItem ? oldV : null,
              new_value: newV
            });
          }
        }
        await recordProvenanceBatch(pool, itemEntries);
      } catch (provErr) {
        console.warn('[PROVENANCE] PUT /items warning:', provErr.message);
      }
    }

    res.json(rows[0]);
  } catch (e) {
    sendError(res, e);
  }
});

router.delete('/tasks/:id/items/:itemId', authenticateToken, requireRole('admin', 'director', 'manager'), async (req, res) => {
  try {
    await pool.query('DELETE FROM task_items WHERE id = $1 AND task_id = $2', [req.params.itemId, req.params.id]);
    // Авто-пересчет суммы в tasks (не обнуляет сумму при удалении последней позиции)
    await recalcTaskAmount(pool, req.params.id);
    const { rows: updatedRows } = await pool.query(`
      SELECT t.*,
        (SELECT COUNT(*) FROM remarks rm WHERE rm.task_id = t.id AND rm.resolved_at IS NULL)::integer AS open_remarks_count
      FROM tasks t WHERE t.id = $1
    `, [req.params.id]);

    let fullTask = updatedRows[0] ? rowToTask(updatedRows[0]) : null;
    if (fullTask && !isStaffRole(req.user)) fullTask = forWorker(fullTask);
    res.json({ success: true, task: fullTask });
  } catch (e) {
    sendError(res, e);
  }
});

// Получить все версии счетов/актов по заявке
router.get('/tasks/:id/invoices', authenticateToken, requireRole(...STAFF), async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM invoices WHERE task_id = $1 ORDER BY doc_type, version DESC',
      [req.params.id]
    )
    res.json(rows)
  } catch(e) { sendError(res, e); }
});

// Выпустить новую версию счёта или акта (замораживает текущие данные заявки)
router.post('/tasks/:id/invoices', authenticateToken, requireRole('admin', 'director', 'manager', 'accountant'), async (req, res) => {
  try {
    const docType = req.body.docType === 'act' ? 'act' : 'invoice';
    const created = await withTx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`inv:${req.params.id}:${docType}`]);
      const { rows: taskRows } = await c.query('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
      if (!taskRows.length) throw httpErr(404, 'Заявка не найдена');
      const task = rowToTask(taskRows[0]);

      const { rows: verRows } = await c.query(
        'SELECT COALESCE(MAX(version),0) as maxv FROM invoices WHERE task_id=$1 AND doc_type=$2',
        [req.params.id, docType]
      );
      const nextVersion = Number(verRows[0].maxv) + 1;

      const ports = task.fact || task.inOrder || 0;
      const km = Number(task.distanceKm) || 0;
      const total = calcTotal(ports, km);

      const { rows } = await c.query(
        `INSERT INTO invoices (task_id, doc_type, version, status, amount, snapshot, issued_by, issued_at)
         VALUES ($1,$2,$3,'issued',$4,$5,$6,NOW()) RETURNING *`,
        [req.params.id, docType, nextVersion, total, JSON.stringify(task), req.user.id]
      );
      return rows[0];
    });
    res.json(created);
  } catch (e) { sendError(res, e); }
});

// Сменить статус конкретной версии счёта/акта
router.put('/invoices/:invId', authenticateToken, requireRole('admin', 'director', 'accountant'), async (req, res) => {
  try {
    const { rows: invCheck } = await pool.query('SELECT task_id FROM invoices WHERE id = $1', [req.params.invId]);
    if (!invCheck.length) return res.status(404).json({ error: 'Не найдено' });
    if (!(await canAccessTask(req.user, invCheck[0].task_id))) {
      return res.status(403).json({ error: 'Нет доступа к заявке' });
    }
    const status = req.body.status
    if (!['draft','issued','approved','paid'].includes(status)) {
      return res.status(400).json({ error: 'Некорректный статус' })
    }
    const approvedAtSql = status === 'approved' ? 'NOW()' : 'approved_at'
    const { rows } = await pool.query(
      `UPDATE invoices SET status=$2, approved_at=${approvedAtSql} WHERE id=$1 RETURNING *`,
      [req.params.invId, status]
    )
    if (!rows.length) return res.status(404).json({ error: 'Не найдено' })
    res.json(rows[0])
  } catch(e) { sendError(res, e); }
});

// ─── ВЫГРУЗКА СПЕЦИФИКАЦИИ МАТЕРИАЛОВ (ПРИЛОЖЕНИЕ № 2) В EXCEL ───────────────
async function handleMaterialSpecExport(req, res) {
  try {
    const { id } = req.params;
    const { buffer } = await generateMaterialSpecExcel(id);
    const safeAscii = 'App2_Spec_' + encodeURIComponent(id).replace(/%/g, '_') + '.xlsx';
    const utf8Filename = `${id}_Приложение_2_Спецификация_ТМЦ.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(utf8Filename)}`);
    res.send(buffer);
  } catch (err) {
    console.error('Error exporting material spec Excel:', err);
    sendError(res, err);
  }
}

router.get('/tasks/:id/materials/export-excel', authenticateToken, requireRole(...EXPORT_ROLES), handleMaterialSpecExport);
router.get('/tasks/:id/specification.xlsx', authenticateToken, requireRole(...EXPORT_ROLES), handleMaterialSpecExport);
router.get('/export/:id', authenticateToken, requireRole(...EXPORT_ROLES), (req, res) => res.redirect('/api/tasks/' + req.params.id + '/materials/export-excel'))

// ─── РАЗДЕЛЕНИЕ ОБЪЕКТА НА ДОЧЕРНЮЮ ЗАЯВКУ И СВОДНАЯ ЭКОНОМИКА ─────────────
router.post('/tasks/:id/split', authenticateToken, requireRole('admin', 'director', 'manager', 'to_engineer', 'logistics'), async (req, res) => {
  const client = await pool.connect();
  try {
    const sourceTaskId = req.params.id;
    const grp = await getTaskGroupInfo(client, sourceTaskId);
    if (!grp) {
      return res.status(404).json({ error: 'Заявка не найдена' });
    }
    const rootId = grp.rootId;
    const rootTask = grp.groupTasks.find(t => t.id === rootId) || grp.task;
    const sourceTask = grp.task;

    // Выбираем следующий свободный номер части и ID (<rootId>_2, <rootId>_3, ...)
    const usedParts = grp.groupTasks
      .map(t => Number(t.split_part) || 1)
      .filter(n => Number.isFinite(n));
    let nextPart = Math.max(1, ...usedParts) + 1;
    let newTaskId = `${rootId}_${nextPart}`;
    while (true) {
      const { rows: dup } = await client.query('SELECT 1 FROM tasks WHERE id = $1 LIMIT 1', [newTaskId]);
      if (!dup.length) break;
      nextPart += 1;
      newTaskId = `${rootId}_${nextPart}`;
    }

    const body = req.body || {};
    const transferList = Array.isArray(body.materialTransfers) ? body.materialTransfers : [];
    const transferByItemId = new Map();
    const transferByMatId = new Map();
    for (const tr of transferList) {
      if (!tr) continue;
      const qty = Math.max(0, Number(tr.transfer_qty ?? tr.qty ?? 0) || 0);
      if (tr.task_item_id) transferByItemId.set(Number(tr.task_item_id), qty);
      if (tr.task_material_id) transferByMatId.set(Number(tr.task_material_id), qty);
    }

    const childInOrder = Math.max(0, parseInt(body.in_order ?? body.ports ?? 0, 10) || 0);
    const nowIso = new Date().toISOString();
    const actorName = req.user?.fullName || req.user?.username || 'Система';

    await client.query('BEGIN');

    const childHistory = [{
      date: nowIso,
      user: actorName,
      action: `Создана дочерняя заявка (часть ${nextPart}) при разделении объекта ${rootId}`
    }];
    const childRawData = {
      splitFromTaskId: rootId,
      splitSourceTaskId: sourceTaskId,
      splitPart: nextPart,
      splitCreatedAt: nowIso,
      isSplitPart: true
    };

    await client.query(
      `INSERT INTO tasks (
        id, parent_task_id, split_part, sheet,
        customer, customer_id, contract_id, contract_lot, contract_agreement_id, own_company_id,
        region, address, clean_address, geo_lat, geo_lon, tip_obj, gosb, vsp, work_type,
        date_zayavki, deadline, date_vnesen, manager, manager_id, designer_id, contact,
        tech_link, id_link, materials_link, status_id, id_moderation_status,
        priority, stage, stage_num, macro_status, active_processes,
        status, contractor, contractor_id, assignee, assignment_status,
        amount, in_order, fact, price_per_unit, distance_km, extras, tmc,
        history, raw_data, comment
      ) VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15, $16, $17, $18, $19,
        $20, $21, $22, $23, $24, $25, $26,
        $27, $28, $29, $30, $31,
        $32, $33, $34, $35, $36,
        'new', NULL, NULL, NULL, 'pending',
        0, $37, NULL, 0, 0, 0, 0,
        $38, $39, $40
      )`,
      [
        newTaskId, rootId, nextPart, rootTask.sheet || null,
        rootTask.customer || 'ПАО Сбербанк', rootTask.customer_id || null, rootTask.contract_id || null,
        rootTask.contract_lot || null, rootTask.contract_agreement_id || null, rootTask.own_company_id || null,
        rootTask.region || null, rootTask.address || null, rootTask.clean_address || null,
        rootTask.geo_lat || null, rootTask.geo_lon || null, rootTask.tip_obj || null,
        rootTask.gosb || null, rootTask.vsp || null, rootTask.work_type || null,
        rootTask.date_zayavki || null, rootTask.deadline || null, rootTask.date_vnesen || null,
        rootTask.manager || null, rootTask.manager_id || null, rootTask.designer_id || null, rootTask.contact || null,
        rootTask.tech_link || null, rootTask.id_link || '', rootTask.materials_link || '',
        rootTask.status_id || 'pending', rootTask.id_moderation_status || 'pending',
        rootTask.priority || 'normal', 'Заявка', 0, 'new', JSON.stringify(['0']),
        childInOrder,
        JSON.stringify(childHistory), JSON.stringify(childRawData),
        body.comment ? String(body.comment).trim() : `Разделение объекта ${rootId} (часть ${nextPart})`
      ]
    );

    // Если передано количество портов для 2-й заявки и у источника были плановые порты — по желанию уменьшаем in_order у источника
    if (childInOrder > 0 && body.subtractPortsFromSource) {
      await client.query(
        'UPDATE tasks SET in_order = GREATEST(0, COALESCE(in_order, 0) - $1) WHERE id = $2',
        [childInOrder, sourceTaskId]
      );
    }

    // Дописываем запись в историю родительской/исходной заявки
    await appendHistory(client, rootId, [{
      date: nowIso,
      user: actorName,
      action: `Объект разделён: создана дочерняя заявка ${newTaskId} (часть ${nextPart})`
    }]);

    // Копируем спецификацию ТМЦ (строго БЕЗ СМР-работ) из sourceTaskId в newTaskId
    const { rows: srcItems } = await client.query(
      'SELECT * FROM task_items WHERE task_id = $1 ORDER BY COALESCE(sort_order, id::numeric) ASC, id ASC',
      [sourceTaskId]
    );
    const tmcItems = srcItems.filter(it => !isWorkTaskItem(it));

    const { rows: srcMats } = await client.query(
      'SELECT * FROM task_materials WHERE task_id = $1 ORDER BY id ASC',
      [sourceTaskId]
    );
    const tmcMats = srcMats.filter(m => !isWorkTaskItem({ ...m, work_type: m.item_name }));

    const itemIdMap = new Map();
    const itemTransferApplied = new Map();
    let copiedItemsCount = 0;

    for (const it of tmcItems) {
      const srcQty = Math.max(0, Number(it.quantity) || 0);
      // Проверяем перенос по task_item_id или связанному task_material
      let reqQty = transferByItemId.has(Number(it.id)) ? transferByItemId.get(Number(it.id)) : null;
      if (reqQty === null) {
        const linkedMat = tmcMats.find(m => Number(m.task_item_id) === Number(it.id));
        if (linkedMat && transferByMatId.has(Number(linkedMat.id))) {
          reqQty = transferByMatId.get(Number(linkedMat.id));
        }
      }
      const transferQty = Math.min(srcQty, Math.max(0, Number(reqQty || 0) || 0));
      const remainQty = Math.max(0, Math.round((srcQty - transferQty) * 1000) / 1000);
      const priceCust = Number(it.price_customer) || 0;
      const priceContr = Number(it.price_contractor) || 0;

      const { rows: insTi } = await client.query(
        `INSERT INTO task_items (
          task_id, work_type, quantity, unit,
          price_customer, amount_customer,
          price_contractor, amount_contractor,
          status, comment, article, supplier,
          article_plan, article_fact, shipment_method,
          manufacturer, supplier_contractor_id, source,
          demand_name, sort_order, pos_label, material_id
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
        RETURNING id`,
        [
          newTaskId, it.work_type, transferQty, it.unit || 'шт.',
          priceCust, Math.round(transferQty * priceCust * 100) / 100,
          priceContr, Math.round(transferQty * priceContr * 100) / 100,
          it.comment || null, it.article || null, it.supplier || null,
          it.article_plan || it.article || null, it.article_fact || null, it.shipment_method || null,
          it.manufacturer || null, it.supplier_contractor_id || null, it.source || null,
          it.demand_name || it.work_type || null, it.sort_order || null, it.pos_label || null, it.material_id || null
        ]
      );
      if (insTi[0]) {
        itemIdMap.set(Number(it.id), insTi[0].id);
        itemTransferApplied.set(Number(it.id), transferQty);
        copiedItemsCount++;
      }

      if (transferQty > 0) {
        await client.query(
          `UPDATE task_items
           SET quantity = $1,
               amount_customer = $2,
               amount_contractor = $3,
               updated_at = NOW()
           WHERE id = $4`,
          [
            remainQty,
            Math.round(remainQty * priceCust * 100) / 100,
            Math.round(remainQty * priceContr * 100) / 100,
            it.id
          ]
        );
      }
    }

    let copiedMaterialsCount = 0;
    for (const m of tmcMats) {
      const srcQty = Math.max(0, Number(m.plan_qty) || 0);
      let reqQty = transferByMatId.has(Number(m.id)) ? transferByMatId.get(Number(m.id)) : null;
      if (reqQty === null && m.task_item_id && itemTransferApplied.has(Number(m.task_item_id))) {
        reqQty = itemTransferApplied.get(Number(m.task_item_id));
      }
      const transferQty = Math.min(srcQty, Math.max(0, Number(reqQty || 0) || 0));
      const remainQty = Math.max(0, Math.round((srcQty - transferQty) * 1000) / 1000);
      const priceVal = Number(m.price) || 0;
      const mappedTiId = m.task_item_id ? (itemIdMap.get(Number(m.task_item_id)) || null) : null;

      await client.query(
        `INSERT INTO task_materials (
          task_id, material_id, plan_qty, fact_qty, calc_details, source,
          is_written_off, written_off_at, supplier, pos_num, item_name, model,
          article, unit, price, total_price, mass_kg, note,
          supplier_contractor_id, manufacturer, shipment_method, demand_name,
          task_item_id, is_equipment
        ) VALUES ($1,$2,$3,0,$4,$5,false,NULL,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)`,
        [
          newTaskId, m.material_id || null, transferQty, m.calc_details || null, m.source || null,
          m.supplier || null, m.pos_num || null, m.item_name || null, m.model || null,
          m.article || null, m.unit || 'шт.', priceVal, Math.round(transferQty * priceVal * 100) / 100,
          m.mass_kg || null, m.note || null,
          m.supplier_contractor_id || null, m.manufacturer || null, m.shipment_method || null, m.demand_name || null,
          mappedTiId, Boolean(m.is_equipment)
        ]
      );
      copiedMaterialsCount++;

      if (transferQty > 0) {
        await client.query(
          `UPDATE task_materials SET plan_qty = $1, total_price = $2 WHERE id = $3`,
          [remainQty, Math.round(remainQty * priceVal * 100) / 100, m.id]
        );
      }
    }

    // Пересчитываем tasks.tmc для источника и новой дочерней заявки
    for (const tid of [sourceTaskId, newTaskId]) {
      const { rows: matRows } = await client.query(
        'SELECT plan_qty, fact_qty, price, item_name, source, article, supplier_contractor_id, material_id FROM task_materials WHERE task_id = $1',
        [tid]
      );
      let tmcSum = 0;
      const pureMats = matRows.filter(mr => !isWorkTaskItem({ ...mr, work_type: mr.item_name }));
      if (pureMats.length > 0) {
        for (const mr of pureMats) {
          const q = Number(mr.fact_qty) > 0 ? Number(mr.fact_qty) : (Number(mr.plan_qty) || 0);
          tmcSum += q * (Number(mr.price) || 0);
        }
      } else {
        const { rows: tiRows } = await client.query('SELECT * FROM task_items WHERE task_id = $1', [tid]);
        for (const ti of tiRows.filter(it => !isWorkTaskItem(it))) {
          tmcSum += (Number(ti.quantity) || 0) * (Number(ti.price_contractor) || Number(ti.price_customer) || 0);
        }
      }
      await client.query('UPDATE tasks SET tmc = $1 WHERE id = $2', [Math.round(tmcSum * 100) / 100, tid]);
    }

    const { rows: createdRows } = await client.query('SELECT * FROM tasks WHERE id = $1', [newTaskId]);
    if (createdRows[0]) {
      const actorName = req.user?.fullName || req.user?.username || 'Пользователь';
      await recordTaskFieldDiff(client, {
        taskId: newTaskId,
        prevTask: null,
        nextTask: createdRows[0],
        actorId: req.user?.id || null,
        actorName,
        sourceType: 'inherited',
        sourceLabel: 'Разделение объекта',
        note: `Скопировано из осн. заявки ${rootId}`
      });
      if (itemIdMap.size > 0) {
        const splitEntries = [];
        for (const [, newTiId] of itemIdMap.entries()) {
          splitEntries.push({
            entity_type: 'task_item',
            entity_id: String(newTiId),
            task_id: newTaskId,
            field_key: 'work_type',
            source_type: 'inherited',
            source_label: 'Разделение объекта',
            actor_id: req.user?.id || null,
            actor_name: actorName,
            note: `Скопировано из осн. заявки ${rootId}`
          });
        }
        await recordProvenanceBatch(client, splitEntries);
      }
    }
    await client.query('COMMIT');

    const newTask = rowToTask(createdRows[0]);
    if (io) io.to('staff').emit('task-updated', { taskId: rootId });

    res.json({
      success: true,
      rootId,
      task: newTask,
      copiedItemsCount,
      copiedMaterialsCount
    });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('Error splitting task:', e);
    sendError(res, e);
  } finally {
    client.release();
  }
});

router.get('/tasks/:id/split-summary', authenticateToken, async (req, res) => {
  if (isWorkerRole(req.user)) {
    return res.status(403).json({ error: 'Сводная экономика объекта недоступна для монтажника' });
  }
  try {
    const grp = await getTaskGroupInfo(pool, req.params.id);
    if (!grp) return res.status(404).json({ error: 'Заявка не найдена' });
    const { rootId, groupTasks, groupIds } = grp;
    const rootTask = groupTasks.find(t => t.id === rootId) || grp.task;

    const [subsRes, matsRes, itemsRes, shipsRes] = await Promise.all([
      pool.query(
        `SELECT * FROM task_subcontracts
         WHERE task_id = ANY($1::text[]) AND COALESCE(status, '') NOT IN ('cancelled', 'replaced')
         ORDER BY id DESC`,
        [groupIds]
      ),
      pool.query(
        `SELECT tm.*, COALESCE(tm.price, m.price_default, 0) AS eff_price
         FROM task_materials tm
         LEFT JOIN materials m ON tm.material_id = m.id
         WHERE tm.task_id = ANY($1::text[])`,
        [groupIds]
      ),
      pool.query(
        `SELECT * FROM task_items WHERE task_id = ANY($1::text[])`,
        [groupIds]
      ),
      pool.query(
        `SELECT task_id, COUNT(*)::int AS cnt, COALESCE(SUM(delivery_cost), 0)::numeric AS delivery_sum
         FROM material_shipments
         WHERE task_id = ANY($1::text[]) AND COALESCE(status, '') <> 'cancelled'
         GROUP BY task_id`,
        [groupIds]
      )
    ]);

    const customerRevenue = Number(rootTask.amount) || 0;
    let vatRate = 0;
    if (rootTask.own_company_id) {
      const { rows: ocRows } = await pool.query('SELECT vat_rate FROM own_companies WHERE id = $1 LIMIT 1', [rootTask.own_company_id]);
      if (ocRows[0]) vatRate = Number(ocRows[0].vat_rate) || 0;
    }
    const vatAmount = vatRate > 0 ? Math.round(customerRevenue * (vatRate / (100 + vatRate))) : 0;

    const shipByTask = new Map(shipsRes.rows.map(r => [r.task_id, { cnt: Number(r.cnt) || 0, deliverySum: Number(r.delivery_sum) || 0 }]));

    let totalSmr = 0;
    let totalTmc = 0;
    let totalDelivery = 0;
    let totalExtrasDirect = 0;
    let totalPaid = 0;
    let totalRemaining = 0;

    const parts = groupTasks.map((t, idx) => {
      const raw = (t.raw_data && typeof t.raw_data === 'object') ? t.raw_data : {};
      const sub = subsRes.rows.find(s => s.task_id === t.id) || null;
      const tMats = matsRes.rows.filter(m => m.task_id === t.id && !isWorkTaskItem({ ...m, work_type: m.item_name }));
      const tItems = itemsRes.rows.filter(it => it.task_id === t.id && !isWorkTaskItem(it));

      let tmcTotal = 0;
      if (tMats.length > 0) {
        tmcTotal = tMats.reduce((sum, m) => {
          const q = Number(m.fact_qty) > 0 ? Number(m.fact_qty) : (Number(m.plan_qty) || 0);
          return sum + q * (Number(m.eff_price) || 0);
        }, 0);
      } else if (tItems.length > 0) {
        tmcTotal = tItems.reduce((sum, it) => {
          return sum + (Number(it.quantity) || 0) * (Number(it.price_contractor) || Number(it.price_customer) || 0);
        }, 0);
      } else {
        tmcTotal = Number(t.tmc) || 0;
      }
      tmcTotal = Math.round(tmcTotal * 100) / 100;

      const smrTotal = sub && Number(sub.price_agreed) > 0
        ? Math.round(Number(sub.price_agreed) * 100) / 100
        : Math.round(((Number(t.fact ?? t.in_order ?? 0) * Number(t.price_per_unit || 0)) + Number(t.distance_km || 0) + Number(t.extras || 0)) * 100) / 100;

      const extraList = Array.isArray(raw.extraExpensesList) ? raw.extraExpensesList : [];
      const extrasDirect = Math.round(extraList.filter(e => e.payer_mode === 'direct_third_party').reduce((a, b) => a + (Number(b.amount) || 0), 0) * 100) / 100;
      const extrasThroughSub = Math.round(extraList.filter(e => e.payer_mode === 'through_contractor').reduce((a, b) => a + (Number(b.amount) || 0), 0) * 100) / 100;

      const shipInfo = shipByTask.get(t.id) || { cnt: 0, deliverySum: 0 };
      const payments = Array.isArray(raw.subPayments) ? raw.subPayments : [];
      const paidTotal = Math.round(payments.reduce((a, p) => a + (Number(p.amount) || 0), 0) * 100) / 100;
      const remainingToPay = Math.max(0, Math.round((smrTotal - paidTotal) * 100) / 100);

      totalSmr += smrTotal;
      totalTmc += tmcTotal;
      totalDelivery += shipInfo.deliverySum;
      totalExtrasDirect += extrasDirect;
      totalPaid += paidTotal;
      totalRemaining += remainingToPay;

      return {
        taskId: t.id,
        splitPart: t.split_part ? Number(t.split_part) : (idx + 1),
        isRoot: t.id === rootId,
        contractor: t.contractor || sub?.contractor_name || 'Не назначен',
        contractorId: t.contractor_id || sub?.contractor_id || null,
        status: t.status || 'new',
        inOrder: Number(t.in_order) || 0,
        fact: t.fact !== null && t.fact !== undefined ? Number(t.fact) : null,
        subcontractId: sub ? sub.id : null,
        smrTotal,
        tmcTotal,
        shipmentsCount: shipInfo.cnt,
        deliveryCost: Math.round(shipInfo.deliverySum * 100) / 100,
        extrasDirect,
        extrasThroughSub,
        paidTotal,
        remainingToPay,
        paymentsCount: payments.length,
        payments
      };
    });

    const totalCost = Math.round((totalSmr + totalTmc + totalDelivery + totalExtrasDirect + vatAmount) * 100) / 100;
    const netMargin = Math.round((customerRevenue - totalCost) * 100) / 100;
    const netMarginPct = customerRevenue > 0 ? Math.round((netMargin / customerRevenue) * 1000) / 10 : 0;

    res.json({
      rootId,
      isSplitGroup: groupIds.length > 1,
      customer: rootTask.customer || 'ПАО Сбербанк',
      customerRevenue,
      vatRate,
      vatAmount,
      totalSmr: Math.round(totalSmr * 100) / 100,
      totalTmc: Math.round(totalTmc * 100) / 100,
      totalDelivery: Math.round(totalDelivery * 100) / 100,
      totalExtrasDirect: Math.round(totalExtrasDirect * 100) / 100,
      totalPaid: Math.round(totalPaid * 100) / 100,
      totalRemaining: Math.round(totalRemaining * 100) / 100,
      totalCost,
      netMargin,
      netMarginPct,
      parts
    });
  } catch (e) {
    console.error('Error computing split summary:', e);
    sendError(res, e);
  }
});

// ─── СТАРЫЕ ЭНДПОИНТЫ (для совместимости) ───────────────────────────────────
router.get('/files', authenticateToken, (req, res) => res.json([]))
router.post('/excel/upload', authenticateToken, (req, res) => res.json({ success: false, error: 'Use /api/excel/import-rows' }))
router.get('/excel/:filename', authenticateToken, (req, res) => res.status(404).json({ error: 'not found' }))


export default router;
