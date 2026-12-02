import pg from 'pg';

// Безопасный подбор подрядчика и специалиста (без опасного нечёткого поиска по имени вроде «Алексей»)
export async function resolveSafeContractorAndSpecialist(pool, rawContr) {
  const cleanRaw = String(rawContr || '').trim();
  if (!cleanRaw) {
    return { contrId: null, contrName: '', specId: null, specFio: null, specPhone: null, specPass: null, specAuto: null };
  }

  let contrId = null;
  let contrName = cleanRaw;

  // 1. Точное совпадение (в т.ч. без хвостовых уточнений в скобках или пробелов)
  const strippedParens = cleanRaw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const { rows: exactMatches } = await pool.query(
    `SELECT id, name_short FROM contractors
     WHERE LOWER(TRIM(name_short)) = LOWER(TRIM($1))
        OR LOWER(TRIM(name_full)) = LOWER(TRIM($1))
        OR ($2 <> '' AND (LOWER(TRIM(name_short)) = LOWER(TRIM($2)) OR LOWER(TRIM(name_full)) = LOWER(TRIM($2))))
     LIMIT 1`,
    [cleanRaw, strippedParens]
  );

  if (exactMatches.length > 0) {
    contrId = exactMatches[0].id;
    contrName = exactMatches[0].name_short;
  } else {
    // 2. Поиск по ИНН, если он присутствует в строке
    const innMatch = cleanRaw.match(/\b(\d{10}|\d{12})\b/);
    if (innMatch) {
      const { rows: innRows } = await pool.query(
        `SELECT id, name_short FROM contractors WHERE inn = $1 AND type != 'customer' LIMIT 1`,
        [innMatch[1]]
      );
      if (innRows.length > 0) {
        contrId = innRows[0].id;
        contrName = innRows[0].name_short;
      }
    }

    // 3. Безопасный подбор по полной фамилии/названию организации (минимум 2 слова или явная фамилия без отчества/имени)
    if (!contrId) {
      const withoutOrg = strippedParens
        .replace(/^(?:ИП|ООО|СЗ|АО|ЗАО|ПАО)\s+/i, '')
        .replace(/[,«»"']/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const tokens = withoutOrg.split(/\s+/).filter(w => w.length >= 3 && !/^(?:от|плательщик|нпд|самозанятый)$/i.test(w));
      if (tokens.length === 1) {
        const w = tokens[0];
        const { rows: singleWordMatches } = await pool.query(
          `SELECT id, name_short FROM contractors
           WHERE type != 'customer'
             AND (
               LOWER(TRIM(REGEXP_REPLACE(name_short, '^(ИП|ООО|СЗ|АО|ЗАО|ПАО)\\s+', '', 'i'))) = LOWER($1)
               OR LOWER(TRIM(name_short)) ~* ('(^|\\s)' || $2 || '(\\s|$)')
             )
           ORDER BY id ASC LIMIT 2`,
          [w, w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')]
        );
        // Берём только если совпадение однозначное или слово не является типичным именем
        const commonFirstNames = new Set(['алексей', 'александр', 'андрей', 'антон', 'артем', 'борис', 'вадим', 'василий', 'виктор', 'виталий', 'владимир', 'вячеслав', 'геннадий', 'георгий', 'григорий', 'даниил', 'денис', 'дмитрий', 'евгений', 'егор', 'иван', 'игорь', 'илья', 'кирилл', 'константин', 'лев', 'леонид', 'максим', 'михаил', 'никита', 'николай', 'олег', 'павел', 'петр', 'роман', 'руслан', 'сергей', 'станислав', 'степан', 'тимур', 'федор', 'юрий', 'ярослав']);
        if (singleWordMatches.length === 1 && !commonFirstNames.has(w.toLowerCase())) {
          contrId = singleWordMatches[0].id;
          contrName = singleWordMatches[0].name_short;
        }
      } else if (tokens.length >= 2) {
        const t1 = tokens[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const t2 = tokens[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const { rows: multiWordMatches } = await pool.query(
          `SELECT id, name_short FROM contractors
           WHERE type != 'customer'
             AND name_short ~* $1 AND name_short ~* $2
           ORDER BY id ASC LIMIT 1`,
          [`(^|\\s)${t1}(\\s|$)`, `(^|\\s)${t2}(\\s|$)`]
        );
        if (multiWordMatches.length > 0) {
          contrId = multiWordMatches[0].id;
          contrName = multiWordMatches[0].name_short;
        }
      }
    }
  }

  // Если подрядчик так и не найден — создаём карточку подрядчика по ИНН или как новое юрлицо
  if (!contrId) {
    const innMatch = cleanRaw.match(/\b(\d{10}|\d{12})\b/);
    const realInn = innMatch ? innMatch[1] : null;
    try {
      let newContr;
      if (realInn) {
        const res = await pool.query(
          `INSERT INTO contractors (name_short, name_full, inn, type, status)
           VALUES ($1, $1, $2, 'subcontractor', 'active')
           ON CONFLICT (inn) DO UPDATE SET name_short = EXCLUDED.name_short
           RETURNING id, name_short`,
          [cleanRaw, realInn]
        );
        newContr = res.rows;
      } else {
        const res = await pool.query(
          `INSERT INTO contractors (name_short, name_full, inn, type, status)
           VALUES ($1, $1, NULL, 'subcontractor', 'active')
           RETURNING id, name_short`,
          [cleanRaw]
        );
        newContr = res.rows;
      }
      if (newContr && newContr.length > 0) {
        contrId = newContr[0].id;
        contrName = newContr[0].name_short;
      }
    } catch (e) {
      console.warn(`Could not insert contractor for "${cleanRaw}":`, e.message);
    }
  }

  // Подбор монтажника ТОЛЬКО из штата найденного подрядчика (не по всей базе!)
  let specId = null;
  let specFio = null;
  let specPhone = null;
  let specPass = null;
  let specAuto = null;

  if (contrId) {
    const { rows: staffSpecs } = await pool.query(
      `SELECT id, full_name, phone, passport_raw, passport_series_number, auto_number
       FROM specialists
       WHERE contractor_id = $1
       ORDER BY id ASC`,
      [contrId]
    );
    let chosenSpec = null;
    if (staffSpecs.length === 1) {
      chosenSpec = staffSpecs[0];
    } else if (staffSpecs.length > 1) {
      const cleanPerson = strippedParens.replace(/^(?:ИП|ООО|СЗ|АО|ЗАО|ПАО)\s+/i, '').trim().toLowerCase();
      chosenSpec = staffSpecs.find(sp => {
        const spFio = String(sp.full_name || '').trim().toLowerCase();
        return spFio === cleanPerson || (cleanPerson.length >= 6 && (spFio.includes(cleanPerson) || cleanPerson.includes(spFio)));
      }) || null;
    }
    if (chosenSpec) {
      specId = chosenSpec.id;
      specFio = chosenSpec.full_name;
      specPhone = chosenSpec.phone;
      specPass = chosenSpec.passport_raw || chosenSpec.passport_series_number;
      specAuto = chosenSpec.auto_number;
    }
  }

  return { contrId, contrName, specId, specFio, specPhone, specPass, specAuto };
}

// Единая проверка и применение конфликта 2 подрядчиков (replace / split)
export async function resolveSubcontractConflict(db, { taskId, cId, cName, conflictMode, splitAdjustments }) {
  const { rows: activeRows } = await db.query(
    `SELECT id, contractor_id, contractor_name, ports_count, price_agreed, status
     FROM task_subcontracts
     WHERE task_id = $1
       AND COALESCE(status, '') NOT IN ('cancelled', 'replaced', 'closed')
     ORDER BY id ASC`,
    [taskId]
  );

  const cNameNorm = String(cName || '').trim().toLowerCase();
  const activeOtherSubs = activeRows.filter(r => {
    const sameId = cId && r.contractor_id && Number(r.contractor_id) === Number(cId);
    const sameName = cNameNorm && r.contractor_name && String(r.contractor_name).trim().toLowerCase() === cNameNorm;
    return !sameId && !sameName;
  });

  if (activeOtherSubs.length === 0) {
    return { conflict: false, activeOtherSubs: [] };
  }

  if (conflictMode !== 'replace' && conflictMode !== 'split') {
    return { conflict: true, activeOtherSubs };
  }

  if (conflictMode === 'replace') {
    const replaceIds = activeOtherSubs.map(r => r.id);
    await db.query(
      `UPDATE task_subcontracts
       SET status = 'replaced',
           comment = COALESCE(NULLIF(comment, '') || E'\n', '') || $2,
           updated_at = NOW()
       WHERE id = ANY($1::int[]) AND task_id = $3`,
      [replaceIds, `Заменено на подрядчика: ${cName || cId}`, taskId]
    );
  } else if (conflictMode === 'split' && Array.isArray(splitAdjustments)) {
    for (const adj of splitAdjustments) {
      const adjId = parseInt(adj && adj.id, 10);
      const adjPorts = Number(adj && adj.ports_count);
      if (adjId > 0 && Number.isFinite(adjPorts) && adjPorts >= 0) {
        await db.query(
          `UPDATE task_subcontracts SET ports_count = $1, updated_at = NOW() WHERE id = $2 AND task_id = $3`,
          [Math.round(adjPorts), adjId, taskId]
        );
      }
    }
  }

  return { conflict: false, activeOtherSubs, appliedMode: conflictMode };
}

export async function syncSubcontractsForTasks(pool) {
  // 1. Get all tasks with a contractor
  const { rows: tasks } = await pool.query(`
    SELECT id, contractor, work_type, deadline, status, amount, in_order
    FROM tasks 
    WHERE contractor IS NOT NULL AND TRIM(contractor) != ''
  `);

  console.log(`[SyncSubcontracts] Found ${tasks.length} tasks with contractor`);

  let synced = 0;
  let created = 0;

  for (const t of tasks) {
    const rawContr = t.contractor.trim();
    if (!rawContr) continue;

    // Check if task already has a subcontract
    const { rows: existingSubs } = await pool.query(
      `SELECT id, contractor_id FROM task_subcontracts WHERE task_id = $1 AND COALESCE(status, '') NOT IN ('cancelled', 'replaced') LIMIT 1`,
      [t.id]
    );

    const { contrId, contrName, specId, specFio, specPhone, specPass, specAuto } =
      await resolveSafeContractorAndSpecialist(pool, rawContr);

    const subStatus = (t.status === 'done') ? 'smr_done' : (t.status === 'progress' ? 'in_progress' : 'assigned');
    const workType = t.work_type || 'Монтаж СКС';
    const priceAgreed = 0;
    const portsCount = parseInt(t.in_order, 10) || 0;

    if (existingSubs.length > 0) {
      // Update existing subcontract with current contractor
      await pool.query(
        `UPDATE task_subcontracts 
         SET contractor_id = $1,
             contractor_name = $2
         WHERE id = $3`,
        [contrId, contrName, existingSubs[0].id]
      );
      synced++;
    } else {
      // Create subcontract
      await pool.query(
        `INSERT INTO task_subcontracts (
          task_id, contractor_id, contractor_name, work_type, status,
          deadline, price_agreed, specialist_id, installer_fio,
          installer_phone, installer_passport, auto_number, ports_count
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          t.id,
          contrId,
          contrName,
          workType,
          subStatus,
          t.deadline || null,
          priceAgreed,
          specId,
          specFio,
          specPhone,
          specPass,
          specAuto,
          portsCount
        ]
      );
      created++;
    }
  }

  console.log(`[SyncSubcontracts] Done: created ${created} new subcontracts, synced ${synced} existing.`);
  return { created, synced, total: tasks.length };
}

function hashCode(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

export async function syncSingleTaskSubcontract(pool, taskId) {
  const { rows } = await pool.query(
    `SELECT id, contractor, work_type, deadline, status, amount, in_order FROM tasks WHERE id = $1`,
    [taskId]
  );
  if (!rows.length) return null;
  const t = rows[0];
  const rawContr = (t.contractor || '').trim();
  if (!rawContr) {
    await pool.query(
      `UPDATE task_subcontracts SET contractor_id = NULL, contractor_name = NULL WHERE task_id = $1`,
      [taskId]
    );
    return null;
  }

  const { rows: existingSubs } = await pool.query(
    `SELECT id, contractor_id FROM task_subcontracts WHERE task_id = $1 AND COALESCE(status, '') NOT IN ('cancelled', 'replaced') LIMIT 1`,
    [t.id]
  );

  const { contrId, contrName, specId, specFio, specPhone, specPass, specAuto } =
    await resolveSafeContractorAndSpecialist(pool, rawContr);

  const subStatus = (t.status === 'done') ? 'smr_done' : (t.status === 'progress' ? 'in_progress' : 'assigned');
  const workType = t.work_type || 'Монтаж СКС';
  const priceAgreed = 0;
  const portsCount = parseInt(t.in_order, 10) || 0;

  if (existingSubs.length > 0) {
    const { rows: updated } = await pool.query(
      `UPDATE task_subcontracts 
       SET contractor_id = $1,
           contractor_name = $2
       WHERE id = $3
       RETURNING *`,
      [contrId, contrName, existingSubs[0].id]
    );
    return updated[0];
  } else {
    const { rows: created } = await pool.query(
      `INSERT INTO task_subcontracts (
        task_id, contractor_id, contractor_name, work_type, status,
        deadline, price_agreed, specialist_id, installer_fio,
        installer_phone, installer_passport, auto_number, ports_count
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      RETURNING *`,
      [
        t.id,
        contrId,
        contrName,
        workType,
        subStatus,
        t.deadline || null,
        priceAgreed,
        specId,
        specFio,
        specPhone,
        specPass,
        specAuto,
        portsCount
      ]
    );
    return created[0];
  }
}

// Standalone execution
if (process.argv[1] && process.argv[1].includes('sync_task_subcontracts')) {
  const pool = new pg.Pool({ connectionString: 'postgres://postgres:postgres@localhost:5432/stockeasy_db' });
  syncSubcontractsForTasks(pool)
    .then(res => {
      console.log('Result:', res);
      return pool.end();
    })
    .catch(err => {
      console.error(err);
      process.exit(1);
    });
}
