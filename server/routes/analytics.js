import express from 'express';
import { pool } from '../config/db.js';
import { sendError } from '../utils/sendError.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { MGR } from '../config/roles.js';
import { computeStats, buildChainsFromRows, rowToTask, safeDate } from '../services/helpers.js';
import { cleanData, getInitialStage } from '../services/pipeline.js';
import { runBackgroundGeocoding } from '../services/geoWorker.js';
import { recordTaskFieldDiff } from '../services/provenanceService.js';
import { resolveOwnCompanyId } from '../services/ownCompany.js';

const router = express.Router();
const FIN = ['admin', 'director', 'manager', 'accountant'];

router.get('/stats', authenticateToken, requireRole(...FIN), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT 
        COUNT(*) FILTER (WHERE parent_task_id IS NULL)::int AS total,
        COUNT(CASE WHEN status = 'done' AND parent_task_id IS NULL THEN 1 END)::int AS done,
        COUNT(CASE WHEN status = 'cancelled' AND parent_task_id IS NULL THEN 1 END)::int AS cancelled,
        COUNT(CASE WHEN overdue_days > 0 AND parent_task_id IS NULL THEN 1 END)::int AS overdue,
        COALESCE(SUM(CASE WHEN parent_task_id IS NULL THEN amount ELSE 0 END), 0)::numeric AS revenue
      FROM tasks 
      WHERE archived = false
    `);
    const r = rows[0] || {};
    const total = Number(r.total) || 0;
    const done = Number(r.done) || 0;
    const cancelled = Number(r.cancelled) || 0;
    const overdue = Number(r.overdue) || 0;
    const revenue = Number(r.revenue) || 0;
    const pending = total - done - cancelled;

    res.json({
      tasks:   { total, done, pending, cancelled },
      orders:  { total, pending, done },
      supply:  { steps: 6, completed: done, overdue },
      revenue: { total: revenue, month: revenue }
    });
  } catch(e) { sendError(res, e); }
});

// Сводная аналитика дашборда с группировками по Заказчикам, Исполнителям, Оплатам
router.get('/stats/overview', authenticateToken, requireRole(...FIN), async (req, res) => {
  const CALC_PAY = `ROUND(COALESCE(NULLIF(t.fact, 0), t.in_order, 0) * COALESCE(t.price_per_unit, 0)) + COALESCE(t.distance_km, 0) + COALESCE(t.extras, 0)`;
  const EFF_PAY = `CASE WHEN COALESCE(sub.sub_agreed_total, 0) > 0 THEN sub.sub_agreed_total ELSE (${CALC_PAY}) END`;
  const SUB_CTE = `
    WITH sub_totals AS (
      SELECT ts.task_id, SUM(COALESCE(ts.price_agreed, 0))::float AS sub_agreed_total
      FROM task_subcontracts ts
      WHERE COALESCE(ts.status, '') NOT IN ('cancelled', 'replaced')
      GROUP BY ts.task_id
    )
  `;
  try {
    const [cust, exec, fin, cal] = await Promise.all([
      pool.query(`
        SELECT COALESCE(NULLIF(customer, ''), 'ПАО Сбербанк') AS name,
               COUNT(*)::int AS count,
               COUNT(*) FILTER (WHERE status = 'done')::int AS done,
               COUNT(*) FILTER (WHERE overdue_days > 0)::int AS overdue,
               COALESCE(SUM(amount), 0)::float AS "totalAmount"
        FROM tasks
        WHERE archived = false AND parent_task_id IS NULL
        GROUP BY 1
        ORDER BY count DESC
      `),
      pool.query(`
        ${SUB_CTE}
        SELECT COALESCE(NULLIF(t.assignee, ''), NULLIF(t.contractor, ''), 'Не назначен') AS name,
               COUNT(*)::int AS count,
               COUNT(*) FILTER (WHERE t.status = 'done')::int AS done,
               COUNT(*) FILTER (WHERE COALESCE(t.status, '') <> 'done')::int AS "inWork",
               COALESCE(SUM(COALESCE(NULLIF(t.fact, 0), t.in_order, 0)), 0)::int AS ports,
               COALESCE(SUM(${EFF_PAY}), 0)::float AS pay
        FROM tasks t
        LEFT JOIN sub_totals sub ON sub.task_id = t.id
        WHERE t.archived = false
        GROUP BY 1
        ORDER BY count DESC
      `),
      pool.query(`
        ${SUB_CTE}
        SELECT COALESCE(SUM(t.amount) FILTER (WHERE t.parent_task_id IS NULL), 0)::float AS total,
               COALESCE(SUM(t.amount) FILTER (WHERE t.parent_task_id IS NULL AND t.status = 'done' AND LOWER(COALESCE(t.oplata, '')) LIKE '%оплач%'), 0)::float AS paid,
               COALESCE(SUM(t.tmc), 0)::float AS tmc,
               COALESCE(SUM(${EFF_PAY}), 0)::float AS sub_pay
        FROM tasks t
        LEFT JOIN sub_totals sub ON sub.task_id = t.id
        WHERE t.archived = false
      `),
      pool.query(`
        SELECT to_char(deadline, 'YYYY-MM') AS month,
               COUNT(*)::int AS total,
               COUNT(*) FILTER (WHERE overdue_days > 0)::int AS overdue
        FROM tasks
        WHERE archived = false AND parent_task_id IS NULL AND deadline IS NOT NULL
        GROUP BY 1
        ORDER BY 1
      `)
    ]);

    const f = fin.rows[0] || { total: 0, paid: 0, tmc: 0, sub_pay: 0 };
    const totalRevenueFromCustomer = Number(f.total) || 0;
    const totalPaidFromCustomer = Number(f.paid) || 0;
    const totalPayToSubcontractors = Number(f.sub_pay) || 0;
    const totalMaterialsTmc = Number(f.tmc) || 0;

    res.json({
      customers: cust.rows,
      executors: exec.rows,
      finance: {
        customerTotal: totalRevenueFromCustomer,
        customerPaid: totalPaidFromCustomer,
        customerDebt: Math.max(0, totalRevenueFromCustomer - totalPaidFromCustomer),
        subcontractorsPay: totalPayToSubcontractors,
        materialsTmc: totalMaterialsTmc,
        grossMargin: totalRevenueFromCustomer - totalPayToSubcontractors - totalMaterialsTmc
      },
      calendar: cal.rows
    });
  } catch (e) { sendError(res, e); }
});

router.get('/chains', authenticateToken, requireRole(...FIN), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT 
        COALESCE(NULLIF(TRIM(region), ''), 'Прочее') AS region,
        COUNT(*)::int AS total_tasks,
        COUNT(CASE WHEN status = 'done' THEN 1 END)::int AS done_tasks,
        COUNT(CASE WHEN status = 'cancelled' THEN 1 END)::int AS cancelled_tasks,
        COALESCE(SUM(amount), 0)::numeric AS total_amount
      FROM tasks 
      WHERE archived = false
      GROUP BY COALESCE(NULLIF(TRIM(region), ''), 'Прочее')
      ORDER BY total_tasks DESC
    `);
    const steps = ['Заявка','Обследование','Монтаж','Контроль','Приёмка','Оплата'];
    const chains = rows.map(r => {
      const total = Number(r.total_tasks) || 0;
      const done = Number(r.done_tasks) || 0;
      const cancelled = Number(r.cancelled_tasks) || 0;
      const ratio = total > 0 ? done / total : 0;
      const currentStep = Math.min(Math.floor(ratio * steps.length), steps.length - 1);
      return {
        id: r.region,
        name: `${r.region} (${total} заявок)`,
        status: done === total ? 'completed' : 'in_progress',
        steps,
        currentStep,
        totalTasks: total,
        doneTasks: done,
        cancelledTasks: cancelled,
        inProgressTasks: total - done - cancelled,
        totalAmount: Number(r.total_amount) || 0
      };
    });
    res.json(chains);
  } catch(e) { sendError(res, e); }
});

router.put('/chains/:id', authenticateToken, requireRole(...FIN), (req, res) => res.json({ success: true }));

// ─── API: ЖУРНАЛ ИСТОРИИ ИМПОРТОВ (BATCHES) ──────────────────────────────────
router.get('/import/batches', authenticateToken, requireRole(...MGR), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, file_name, user_name, imported_at, total_rows, new_tasks_count, updated_tasks_count, status
      FROM import_batches
      ORDER BY imported_at DESC
      LIMIT 100
    `);
    res.json(rows);
  } catch(e) { sendError(res, e); }
});

router.get('/import/batches/:id/tasks', authenticateToken, requireRole(...MGR), async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT id, region, address, work_type, contractor, amount, date_zayavki, first_imported_at
      FROM tasks
      WHERE import_batch_id = $1
      ORDER BY id
      LIMIT 200
    `, [req.params.id]);
    res.json(rows);
  } catch(e) { sendError(res, e); }
});

// ─── API: IMPORT META ─────────────────────────────────────────────────────────
router.get('/import-info', authenticateToken, requireRole(...MGR), async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM import_meta WHERE id=1');
    const m = rows[0] || {};
    res.json({ importedFrom: m.imported_from||null, importedAt: m.imported_at||null, rowCount: m.row_count||0 });
  } catch(e) { sendError(res, e); }
});

// ─── API: IMPORT ROWS (батчи от браузера) ────────────────────────────────────
router.post('/excel/import-rows', authenticateToken, requireRole('admin', 'director', 'manager'), async (req, res) => {
  try {
    let { rows: newBatch, name, isFirst, totalRows, batchId } = req.body;
    newBatch = await cleanData(newBatch);
    if (!Array.isArray(newBatch)) return res.status(400).json({ error: 'rows must be array' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      let currentBatchId = batchId;
      const batchActorName = req.user?.fullName || req.user?.username || 'Администратор';
      if (isFirst || !currentBatchId) {
        const authorName = batchActorName;

        const { rows: bRows } = await client.query(`
          INSERT INTO import_batches (file_name, user_name, total_rows, imported_at, status)
          VALUES ($1, $2, $3, NOW(), 'processing')
          RETURNING id
        `, [name || 'Реестр.xlsx', authorName, Number(totalRows) || 0]);
        currentBatchId = bRows[0].id;
      }

      // Предзагрузка контрактов по префиксам номеров заявок (без N+1)
      const prefixes = [...new Set(
        newBatch
          .map(t => String(t.id || '').match(/^(\d{4}-\d{2})/)?.[1])
          .filter(Boolean)
      )];
      const contractsByPrefix = new Map();
      if (prefixes.length) {
        const { rows: prefRows } = await client.query(
          'SELECT id, internal_number, our_entity_name, customer_name FROM contracts WHERE internal_number = ANY($1::text[])',
          [prefixes]
        );
        for (const cr of prefRows) {
          if (!contractsByPrefix.has(cr.internal_number)) {
            contractsByPrefix.set(cr.internal_number, cr);
          }
        }
      }

      let batchNewCount = 0;
      let batchUpdatedCount = 0;

      // Upsert каждой заявки из батча
      for (const t of newBatch) {
        let resolvedCustomer = t.customer || null;
        let resolvedContractId = (t.contractId || t.contract_id) ? Number(t.contractId || t.contract_id) : null;
        let resolvedOwnCompanyId = (t.ownCompanyId || t.own_company_id) ? Number(t.ownCompanyId || t.own_company_id) : null;

        if (!resolvedContractId) {
          const mPrefix = String(t.id).match(/^(\d{4}-\d{2})/);
          if (mPrefix && contractsByPrefix.has(mPrefix[1])) {
            const matchedC = contractsByPrefix.get(mPrefix[1]);
            resolvedContractId = matchedC.id;
            if (!resolvedCustomer) resolvedCustomer = matchedC.customer_name;
            if (!resolvedOwnCompanyId && matchedC.our_entity_name) {
              resolvedOwnCompanyId = await resolveOwnCompanyId(client, matchedC.our_entity_name);
            }
          }
          if (!resolvedContractId && t.region) {
            const mNum = String(t.region).match(/\b(5000\d{7}|\d{7,12})\b/);
            if (mNum) {
              const { rows: matchedNum } = await client.query(`
                SELECT c.id, c.our_entity_name, c.customer_name FROM contracts c
                WHERE c.contract_number = $1
                   OR EXISTS (SELECT 1 FROM contract_agreements ca WHERE ca.contract_id = c.id AND ca.external_number = $1)
                LIMIT 1
              `, [mNum[1]]);
              if (matchedNum.length > 0) {
                resolvedContractId = matchedNum[0].id;
                if (!resolvedCustomer) resolvedCustomer = matchedNum[0].customer_name;
                if (!resolvedOwnCompanyId && matchedNum[0].our_entity_name) {
                  resolvedOwnCompanyId = await resolveOwnCompanyId(client, matchedNum[0].our_entity_name);
                }
              }
            }
          }
        }
        if (!resolvedCustomer && (String(t.id).startsWith('СЗБ-') || String(t.id).startsWith('ВВБ-') || String(t.id).startsWith('СИБ-') || String(t.sheet || '').includes('Сбер'))) {
          resolvedCustomer = 'ПАО Сбербанк';
          if (!resolvedOwnCompanyId) resolvedOwnCompanyId = await resolveOwnCompanyId(client, 'к10');
        }

        const { rows: prevTaskRows } = await client.query('SELECT * FROM tasks WHERE id = $1', [t.id]);
        const prevTaskForProv = prevTaskRows[0] || null;

        const upsertRes = await client.query(`
          INSERT INTO tasks (
            id, sheet, region, address, work_type, tip_obj, gosb, vsp,
            date_zayavki, deadline, date_vnesen, manager, contact, contractor,
            in_order, fact, obsledovanie, dostup, data_vyhoda, priemka, oplata,
            id_status, amount, distance_km, price_per_unit,
            tech_link, edo_number, invoice_info, vedo_status, excel_comment,
            status, priority, overdue_days, stage, archived, raw_data,
            import_source, first_imported_at, last_imported_at, import_batch_id,
            customer, contract_id, own_company_id, macro_status, stage_num
          ) VALUES (
            $1,$2,$3,$4,$5,$6,$7,$8,
            $9,$10,$11,$12,$13,$14,
            $15,$16,$17,$18,$19,$20,$21,
            $22,$23,$24,$25,
            $26,$27,$28,$29,$30,
            $31,$32,$33,$34,false,$35,
            $36, NOW(), NOW(), $37,
            $38, $39, $40, $41, $42
          )
          ON CONFLICT (id) DO UPDATE SET
            import_source = COALESCE(tasks.import_source, EXCLUDED.import_source),
            last_imported_at = NOW(),
            import_batch_id  = EXCLUDED.import_batch_id,
            sheet         = EXCLUDED.sheet,
            region        = EXCLUDED.region,
            address       = EXCLUDED.address,
            work_type     = EXCLUDED.work_type,
            tip_obj       = EXCLUDED.tip_obj,
            gosb          = EXCLUDED.gosb,
            vsp           = EXCLUDED.vsp,
            date_zayavki  = EXCLUDED.date_zayavki,
            deadline      = EXCLUDED.deadline,
            date_vnesen   = EXCLUDED.date_vnesen,
            manager       = EXCLUDED.manager,
            in_order       = COALESCE(NULLIF(tasks.in_order, 0), EXCLUDED.in_order),
            fact           = COALESCE(NULLIF(tasks.fact, 0), EXCLUDED.fact),
            amount         = COALESCE(NULLIF(tasks.amount, 0), EXCLUDED.amount),
            distance_km    = COALESCE(NULLIF(tasks.distance_km, 0), EXCLUDED.distance_km),
            price_per_unit = COALESCE(NULLIF(tasks.price_per_unit, 0), EXCLUDED.price_per_unit),
            tmc           = COALESCE(NULLIF(tasks.tmc, 0), tasks.tmc),
            extras        = COALESCE(NULLIF(tasks.extras, 0), tasks.extras),
            obsledovanie  = EXCLUDED.obsledovanie,
            dostup        = EXCLUDED.dostup,
            data_vyhoda   = EXCLUDED.data_vyhoda,
            priemka       = EXCLUDED.priemka,
            oplata        = EXCLUDED.oplata,
            id_status     = EXCLUDED.id_status,
            tech_link     = EXCLUDED.tech_link,
            edo_number    = EXCLUDED.edo_number,
            invoice_info  = EXCLUDED.invoice_info,
            vedo_status   = EXCLUDED.vedo_status,
            excel_comment = EXCLUDED.excel_comment,
            status        = CASE 
                              WHEN tasks.status IN ('done', 'paid', 'cancelled') THEN tasks.status 
                              WHEN EXCLUDED.status IN ('done', 'paid', 'cancelled') THEN EXCLUDED.status
                              WHEN COALESCE(NULLIF(EXCLUDED.contractor, ''), NULLIF(tasks.contractor, '')) IS NOT NULL THEN 'progress' 
                              ELSE EXCLUDED.status 
                            END,
            macro_status  = CASE
                              WHEN tasks.macro_status IN ('accepted', 'billing', 'paid', 'archived') THEN tasks.macro_status
                              WHEN EXCLUDED.status = 'paid' THEN 'paid'
                              WHEN EXCLUDED.status = 'done' THEN 'accepted'
                              WHEN tasks.macro_status IS NOT NULL AND tasks.macro_status != 'new' THEN tasks.macro_status
                              WHEN COALESCE(NULLIF(EXCLUDED.contractor, ''), NULLIF(tasks.contractor, '')) IS NOT NULL THEN 'assigned'
                              ELSE COALESCE(tasks.macro_status, 'new')
                            END,
            stage_num     = CASE
                              WHEN tasks.stage_num IS NOT NULL AND tasks.stage_num >= 7 THEN tasks.stage_num
                              WHEN EXCLUDED.status = 'paid' THEN 8
                              WHEN EXCLUDED.status = 'done' THEN 7
                              WHEN tasks.stage_num IS NOT NULL AND tasks.stage_num > 0 THEN tasks.stage_num
                              WHEN COALESCE(NULLIF(EXCLUDED.contractor, ''), NULLIF(tasks.contractor, '')) IS NOT NULL THEN 1
                              ELSE COALESCE(tasks.stage_num, 0)
                            END,
            priority      = EXCLUDED.priority,
            overdue_days  = EXCLUDED.overdue_days,
            archived      = false,
            updated_at    = NOW(),
            raw_data      = EXCLUDED.raw_data,
            customer      = COALESCE(tasks.customer, EXCLUDED.customer),
            contract_id   = COALESCE(tasks.contract_id, EXCLUDED.contract_id),
            own_company_id = COALESCE(tasks.own_company_id, EXCLUDED.own_company_id),
            contact       = COALESCE(NULLIF(tasks.contact, ''),    EXCLUDED.contact),
            contractor    = COALESCE(NULLIF(tasks.contractor, ''), EXCLUDED.contractor),
            stage         = COALESCE(tasks.stage,                  EXCLUDED.stage),
            assignee      = tasks.assignee,
            controller    = tasks.controller,
            comment       = tasks.comment,
            distributed_at= tasks.distributed_at,
            history       = tasks.history
          RETURNING *, (xmax = 0) AS _inserted
        `, [
          t.id, t.sheet, t.region, t.address, t.workType, t.tipObj, t.gosb, t.vsp,
          safeDate(t.dateZayavki), safeDate(t.deadline), safeDate(t.currentDate), t.manager, t.contact, t.contractor,
          Number(t.inOrder)||0, Number(t.fact)||0, t.obsledovanie, t.dostup,
          safeDate(t.dataVyhoda), t.priemka, t.oplata,
          t.idStatus, Number(t.amount)||0, Number(t.distanceKm)||0, Number(t.pricePerUnit)||0,
          t.techLink, t.edoNumber, t.invoiceInfo, t.vedoStatus, t.excelComment,
          (t.status === 'done' || t.status === 'paid' || t.status === 'cancelled') ? t.status : ((t.contractor && String(t.contractor).trim()) ? 'progress' : (t.status||'progress')), 
          t.priority||'low', Number(t.overdueDays)||0,
          t.stage || getInitialStage(t.status, t),
          JSON.stringify(t.rawData || {}),
          name || 'Реестр.xlsx',
          currentBatchId,
          resolvedCustomer,
          resolvedContractId,
          resolvedOwnCompanyId,
          (t.status === 'done' || t.status === 'paid') ? (t.status === 'paid' ? 'paid' : 'accepted') : ((t.contractor && String(t.contractor).trim()) ? 'assigned' : 'new'),
          (t.status === 'done' || t.status === 'paid') ? (t.status === 'paid' ? 8 : 7) : ((t.contractor && String(t.contractor).trim()) ? 1 : 0)
        ]);

        if (upsertRes.rows[0]) {
          if (upsertRes.rows[0]._inserted) batchNewCount++;
          else batchUpdatedCount++;
          await recordTaskFieldDiff(client, {
            taskId: t.id,
            prevTask: prevTaskForProv,
            nextTask: upsertRes.rows[0],
            actorId: req.user?.id || null,
            actorName: batchActorName,
            sourceType: 'excel_import',
            sourceLabel: 'Импорт Excel',
            sourceFile: name || 'Реестр.xlsx',
            sourceSheet: t.sheet || null,
            sourceRow: (t._excelRow && Number.isFinite(Number(t._excelRow))) ? Number(t._excelRow) : null
          });
        }

        if (Array.isArray(t.items) && t.items.length > 0) {
          await client.query(`
            DELETE FROM task_items ti
            WHERE ti.task_id = $1
              AND COALESCE(ti.source, 'excel_summary_work') = 'excel_summary_work'
              AND NOT EXISTS (SELECT 1 FROM task_materials tm WHERE tm.task_item_id = ti.id)
          `, [t.id]);
          const itemPayload = t.items.map(item => {
            const q = Number(item.quantity) || 1;
            const priceCust = Number(item.priceCustomer) || 0;
            const amountCust = Number(item.amountCustomer) || (q * priceCust);
            const contractor = item.contractor ? String(item.contractor).trim() : null;
            return {
              work_type: item.workType || 'Работа',
              quantity: q,
              unit: item.unit || 'шт.',
              price_customer: priceCust,
              amount_customer: amountCust,
              contractor_name: contractor,
              distance_km: Number(item.distanceKm) || 0
            };
          });
          await client.query(`
            INSERT INTO task_items (
              task_id, work_type, quantity, unit,
              price_customer, amount_customer,
              contractor_name, distance_km, status, source
            )
            SELECT $1, x.work_type, x.quantity, x.unit,
                   x.price_customer, x.amount_customer,
                   x.contractor_name, x.distance_km, 'pending', 'excel_summary_work'
            FROM jsonb_to_recordset($2::jsonb) AS x(
              work_type text, quantity numeric, unit text,
              price_customer numeric, amount_customer numeric,
              contractor_name text, distance_km numeric
            )
          `, [t.id, JSON.stringify(itemPayload)]);
        }
      }

      if (currentBatchId) {
        await client.query(`
          UPDATE import_batches SET
            new_tasks_count = COALESCE(new_tasks_count, 0) + $1,
            updated_tasks_count = COALESCE(updated_tasks_count, 0) + $2
          WHERE id = $3
        `, [batchNewCount, batchUpdatedCount, currentBatchId]);
      }

      // Последний батч — обновляем метаданные
      const isDone = req.body.isLast === true || !totalRows || (newBatch.length < 500);
      if (isDone) {
        if (name) {
          const { rows: cnt } = await client.query('SELECT COUNT(*) FROM tasks WHERE archived=false');
          await client.query(`
            UPDATE import_meta SET imported_from=$1, imported_at=NOW(), row_count=$2 WHERE id=1
          `, [name, Number(cnt[0].count)]);
        }

        if (currentBatchId) {
          const { rows: bStats } = await client.query(
            'SELECT COUNT(*) AS total_in_batch FROM tasks WHERE import_batch_id = $1',
            [currentBatchId]
          );
          const tot = Number(bStats[0]?.total_in_batch || 0);

          await client.query(`
            UPDATE import_batches SET
              total_rows = GREATEST(COALESCE(total_rows, 0), $1, $2),
              status = 'completed',
              imported_at = NOW()
            WHERE id = $3
          `, [tot, Number(totalRows) || 0, currentBatchId]);
        }

        runBackgroundGeocoding();
      }

      await client.query('COMMIT');
      res.json({ success: true, done: isDone, batchId: currentBatchId });
    } catch(e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  } catch(e) {
    console.error('import-rows error:', e.message);
    sendError(res, e);
  }
});

export default router;
