const TASK_TRACKED_FIELDS = [
  { key: 'region', label: 'Регион' },
  { key: 'address', label: 'Адрес' },
  { key: 'work_type', label: 'Вид работ' },
  { key: 'customer', label: 'Заказчик' },
  { key: 'contractor', label: 'Подрядчик' },
  { key: 'assignee', label: 'Исполнитель' },
  { key: 'manager', label: 'Менеджер' },
  { key: 'contact', label: 'Контакт' },
  { key: 'deadline', label: 'Дедлайн' },
  { key: 'date_zayavki', label: 'Дата заявки' },
  { key: 'in_order', label: 'В заказе (порты)' },
  { key: 'fact', label: 'Факт (порты)' },
  { key: 'amount', label: 'Сумма договора' },
  { key: 'price_per_unit', label: 'Цена за ед.' },
  { key: 'distance_km', label: 'Удалённость (план, км)' },
  { key: 'real_distance_km', label: 'Удалённость (факт, км)' },
  { key: 'km_rate', label: 'Ставка за км' },
  { key: 'tmc', label: 'ТМЦ' },
  { key: 'extras', label: 'Доп. расходы' },
  { key: 'edo_number', label: '№ документа в ЭДО' },
  { key: 'invoice_info', label: '№ счёта / сумма' },
  { key: 'vedo_status', label: 'Статус в ЭДО' },
  { key: 'status', label: 'Статус' },
  { key: 'priority', label: 'Приоритет' },
  { key: 'comment', label: 'Комментарий' },
  { key: 'excel_comment', label: 'Комментарий Excel' },
  { key: 'contract_id', label: 'Договор Заказчика' },
  { key: 'own_company_id', label: 'Юрлицо (Мы)' },
  { key: 'supply_tk', label: 'Перевозчик (ТК)' },
  { key: 'supply_track', label: 'Трек-номер' },
  { key: 'status_supply', label: 'Статус поставки' },
  { key: 'id_status', label: 'Статус ИД' },
  { key: 'oplata', label: 'Оплата подрядчику' },
  { key: 'obsledovanie', label: 'Обследование' },
  { key: 'dostup', label: 'Доступ' },
  { key: 'priemka', label: 'Приёмка' },
  { key: 'data_vyhoda', label: 'Дата выхода' }
];

const FIELD_ALIAS_MAP = {
  workType: 'work_type',
  dateZayavki: 'date_zayavki',
  inOrder: 'in_order',
  pricePerUnit: 'price_per_unit',
  distanceKm: 'distance_km',
  realDistanceKm: 'real_distance_km',
  kmRate: 'km_rate',
  edoNumber: 'edo_number',
  invoiceInfo: 'invoice_info',
  vedoStatus: 'vedo_status',
  excelComment: 'excel_comment',
  contractId: 'contract_id',
  ownCompanyId: 'own_company_id',
  supplyTk: 'supply_tk',
  supplyTrack: 'supply_track',
  statusSupply: 'status_supply',
  idStatus: 'id_status',
  dataVyhoda: 'data_vyhoda',
  smrActualEndDate: 'smr_actual_end_date',
  overdueReason: 'overdue_reason',
  assignmentStatus: 'assignment_status',
  materialsLink: 'materials_link',
  idLink: 'id_link',
  techLink: 'tech_link',
  supplyDate: 'supply_date'
};

export function normalizeFieldKey(key) {
  if (!key) return '';
  const s = String(key).trim();
  if (FIELD_ALIAS_MAP[s]) return FIELD_ALIAS_MAP[s];
  return s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

export function formatProvenanceValue(val) {
  if (val === undefined || val === null) return null;
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) return s.slice(0, 10);
  return s.length > 240 ? `${s.slice(0, 237)}...` : s;
}

function valuesEqualForProv(a, b) {
  const fa = formatProvenanceValue(a);
  const fb = formatProvenanceValue(b);
  if (fa === fb) return true;
  if (fa !== null && fb !== null) {
    const na = Number(fa);
    const nb = Number(fb);
    if (Number.isFinite(na) && Number.isFinite(nb) && fa !== '' && fb !== '') {
      return Math.abs(na - nb) < 0.0001;
    }
  }
  return false;
}

export async function recordProvenanceBatch(db, entries = []) {
  if (!Array.isArray(entries) || entries.length === 0) return 0;
  const colsPerRow = 15;
  const chunkSize = 200;
  let totalInserted = 0;

  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize);
    const values = [];
    const tuples = [];
    let p = 1;

    for (const e of chunk) {
      if (!e || !e.entity_type || !e.entity_id || !e.field_key || !e.source_type) continue;
      tuples.push(
        `($${p},$${p + 1},$${p + 2},$${p + 3},$${p + 4},$${p + 5},$${p + 6},$${p + 7},$${p + 8},$${p + 9},$${p + 10},$${p + 11},$${p + 12},$${p + 13},$${p + 14})`
      );
      p += colsPerRow;
      values.push(
        String(e.entity_type),
        String(e.entity_id),
        e.task_id ? String(e.task_id) : null,
        normalizeFieldKey(e.field_key),
        String(e.source_type),
        e.source_label ? String(e.source_label) : null,
        e.source_file ? String(e.source_file) : null,
        e.source_sheet ? String(e.source_sheet) : null,
        (e.source_row !== null && e.source_row !== undefined && Number.isFinite(Number(e.source_row))) ? parseInt(e.source_row, 10) : null,
        e.source_col ? String(e.source_col) : null,
        (e.actor_id !== null && e.actor_id !== undefined && Number.isFinite(Number(e.actor_id))) ? parseInt(e.actor_id, 10) : null,
        e.actor_name ? String(e.actor_name) : null,
        formatProvenanceValue(e.prev_value),
        formatProvenanceValue(e.new_value),
        e.note ? String(e.note).slice(0, 500) : null
      );
    }

    if (!tuples.length) continue;
    await db.query(
      `INSERT INTO field_provenance (
        entity_type, entity_id, task_id, field_key, source_type,
        source_label, source_file, source_sheet, source_row, source_col,
        actor_id, actor_name, prev_value, new_value, note
      ) VALUES ${tuples.join(', ')}`,
      values
    );
    totalInserted += tuples.length;
  }
  return totalInserted;
}

export async function recordTaskFieldDiff(db, {
  taskId,
  prevTask = null,
  nextTask = null,
  actorId = null,
  actorName = null,
  sourceType = 'manual',
  sourceLabel = 'Правка вручную',
  sourceFile = null,
  sourceSheet = null,
  sourceRow = null,
  note = null,
  onlyKeys = null
}) {
  if (!taskId || !nextTask) return 0;
  const tid = String(taskId);
  const keySet = Array.isArray(onlyKeys) && onlyKeys.length
    ? new Set(onlyKeys.map(normalizeFieldKey))
    : null;

  const entries = [];
  for (const f of TASK_TRACKED_FIELDS) {
    if (keySet && !keySet.has(f.key)) continue;
    const oldVal = prevTask ? prevTask[f.key] : null;
    const newVal = nextTask[f.key];
    if (valuesEqualForProv(oldVal, newVal)) continue;
    if (!prevTask && formatProvenanceValue(newVal) === null) continue;
    // При нулях с первого импорта не пишем пустые 0 для второстепенных числовых полей? Сохраняем, только если не было предыдущего значения и значение > 0 или не пустое
    if (!prevTask && ['tmc', 'extras', 'overdue_days', 'distance_km', 'fact'].includes(f.key) && Number(newVal) === 0) continue;

    entries.push({
      entity_type: 'task',
      entity_id: tid,
      task_id: tid,
      field_key: f.key,
      source_type: sourceType,
      source_label: sourceLabel,
      source_file: sourceFile,
      source_sheet: sourceSheet,
      source_row: sourceRow,
      source_col: null,
      actor_id: actorId,
      actor_name: actorName,
      prev_value: prevTask ? oldVal : null,
      new_value: newVal,
      note
    });
  }

  return recordProvenanceBatch(db, entries);
}

export async function getTaskProvenance(db, taskId) {
  const tid = String(taskId);
  const { rows: taskRows } = await db.query(
    `SELECT t.id, t.import_source, t.sheet, t.first_imported_at, t.last_imported_at, t.created_at,
            t.import_batch_id, t.history, t.parent_task_id,
            ib.file_name AS batch_file_name, ib.user_name AS batch_user_name, ib.imported_at AS batch_imported_at
     FROM tasks t
     LEFT JOIN import_batches ib ON ib.id = t.import_batch_id
     WHERE t.id = $1
     LIMIT 1`,
    [tid]
  );
  if (!taskRows.length) return null;
  const task = taskRows[0];

  const { rows: provRows } = await db.query(
    `SELECT id, entity_type, entity_id, task_id, field_key, source_type, source_label,
            source_file, source_sheet, source_row, source_col, actor_id, actor_name,
            prev_value, new_value, note, created_at
     FROM field_provenance
     WHERE task_id = $1
     ORDER BY created_at ASC, id ASC`,
    [tid]
  );

  const grouped = new Map();
  for (const r of provRows) {
    const composite = `${r.entity_type}:${r.entity_id}:${r.field_key}`;
    if (!grouped.has(composite)) grouped.set(composite, []);
    grouped.get(composite).push(r);
  }

  const fields = {};
  for (const [k, list] of grouped.entries()) {
    const origin = list[0];
    const latest = list[list.length - 1];
    const history = list.slice(-5).reverse();
    fields[k] = {
      origin,
      latest,
      history,
      count: list.length
    };
  }

  const taskFallback = {
    sourceType: task.parent_task_id ? 'inherited' : (task.import_source || task.batch_file_name ? 'excel_import' : 'system'),
    sourceLabel: task.parent_task_id
      ? `Создано при разделении объекта (осн. ${task.parent_task_id})`
      : 'Общий источник заявки (до пополевой трассировки)',
    sourceFile: task.import_source || task.batch_file_name || null,
    batchFileName: task.batch_file_name || null,
    sourceSheet: task.sheet || null,
    actorName: task.batch_user_name || null,
    importedAt: task.first_imported_at || task.batch_imported_at || task.created_at || null,
    lastImportedAt: task.last_imported_at || task.batch_imported_at || null
  };

  return {
    taskId: tid,
    fields,
    taskFallback
  };
}

export async function recordEntityFieldDiff(db, {
  entityType,
  entityId,
  taskId = null,
  prevObj = null,
  nextObj = null,
  trackedKeys = [],
  actorId = null,
  actorName = null,
  sourceType = 'manual',
  sourceLabel = 'Правка вручную',
  sourceFile = null,
  sourceSheet = null,
  sourceRow = null,
  note = null,
  fieldSourceOverrides = null
}) {
  if (!entityType || !entityId || !nextObj || !Array.isArray(trackedKeys) || !trackedKeys.length) return 0;
  const eid = String(entityId);
  const tid = taskId ? String(taskId) : null;
  const overrides = fieldSourceOverrides && typeof fieldSourceOverrides === 'object' ? fieldSourceOverrides : {};

  const entries = [];
  for (const rawKey of trackedKeys) {
    const key = normalizeFieldKey(rawKey);
    const oldVal = prevObj ? prevObj[key] : null;
    const newVal = nextObj[key];
    if (valuesEqualForProv(oldVal, newVal)) continue;
    if (!prevObj && formatProvenanceValue(newVal) === null) continue;
    if (!prevObj && ['security_amount', 'delivery_cost'].includes(key) && Number(newVal) === 0) continue;

    const ov = overrides[key] || overrides[rawKey] || null;
    entries.push({
      entity_type: String(entityType),
      entity_id: eid,
      task_id: tid,
      field_key: key,
      source_type: (ov && ov.sourceType) ? ov.sourceType : sourceType,
      source_label: (ov && ov.sourceLabel) ? ov.sourceLabel : sourceLabel,
      source_file: (ov && ov.sourceFile !== undefined) ? ov.sourceFile : sourceFile,
      source_sheet: (ov && ov.sourceSheet !== undefined) ? ov.sourceSheet : sourceSheet,
      source_row: (ov && ov.sourceRow !== undefined) ? ov.sourceRow : sourceRow,
      source_col: null,
      actor_id: actorId,
      actor_name: actorName,
      prev_value: prevObj ? oldVal : null,
      new_value: newVal,
      note
    });
  }

  return recordProvenanceBatch(db, entries);
}

export async function getEntityProvenance(db, entityType, entityId) {
  const et = String(entityType);
  const eid = String(entityId);
  const { rows } = await db.query(
    `SELECT id, entity_type, entity_id, task_id, field_key, source_type, source_label,
            source_file, source_sheet, source_row, source_col, actor_id, actor_name,
            prev_value, new_value, note, created_at
     FROM field_provenance
     WHERE entity_type = $1 AND entity_id = $2
     ORDER BY created_at ASC, id ASC`,
    [et, eid]
  );

  const grouped = new Map();
  for (const r of rows) {
    const composite = `${r.entity_type}:${r.entity_id}:${r.field_key}`;
    if (!grouped.has(composite)) grouped.set(composite, []);
    grouped.get(composite).push(r);
  }

  const fields = {};
  for (const [k, list] of grouped.entries()) {
    fields[k] = {
      origin: list[0],
      latest: list[list.length - 1],
      history: list.slice(-5).reverse(),
      count: list.length
    };
  }

  let entityFallback = null;
  const numId = parseInt(eid, 10);
  if (et === 'contract' && Number.isInteger(numId)) {
    const cRes = await db.query('SELECT id, contract_number, created_at, updated_at FROM contracts WHERE id = $1 LIMIT 1', [numId]);
    if (cRes.rows[0]) {
      entityFallback = {
        sourceType: 'system',
        sourceLabel: 'Карточка договора (до пополевой трассировки)',
        sourceFile: null,
        sourceSheet: null,
        actorName: null,
        importedAt: cRes.rows[0].created_at || cRes.rows[0].updated_at || null
      };
    }
  } else if (et === 'contractor' && Number.isInteger(numId)) {
    const kRes = await db.query('SELECT id, name_short, inn, created_at, updated_at FROM contractors WHERE id = $1 LIMIT 1', [numId]);
    if (kRes.rows[0]) {
      entityFallback = {
        sourceType: 'system',
        sourceLabel: 'Карточка контрагента (до пополевой трассировки)',
        sourceFile: null,
        sourceSheet: null,
        actorName: null,
        importedAt: kRes.rows[0].created_at || kRes.rows[0].updated_at || null
      };
    }
  }

  return { entityType: et, entityId: eid, fields, entityFallback };
}
