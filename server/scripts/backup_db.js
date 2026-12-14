import fs from 'fs';
import path from 'path';
import { once } from 'events';
import { fileURLToPath } from 'url';
import { pool } from '../config/db.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../');
export const BACKUPS_DIR = process.env.BACKUPS_DIR
  ? path.resolve(process.env.BACKUPS_DIR)
  : path.join(ROOT_DIR, 'backups');

export const CRITICAL_TABLES = [
  'users',
  'own_companies',
  'contractors',
  'specialists',
  'powers_of_attorney',
  'contracts',
  'contract_agreements',
  'contractor_contracts',
  'contractor_price_lists',
  'price_list_items',
  'materials',
  'warehouses',
  'stock_balances',
  'stock_movements',
  'stock_movement_items',
  'purchase_orders',
  'purchase_order_items',
  'tasks',
  'task_items',
  'task_materials',
  'task_ports',
  'task_subcontracts',
  'task_documents',
  'task_attachments',
  'remarks',
  'invoices',
  'material_shipments',
  'material_shipment_items',
  'chat_rooms',
  'chat_members',
  'chat_messages',
  'notifications'
];

const CHUNK_SIZE = 1000;

async function writeChunk(ws, str) {
  if (!ws.write(str)) {
    await once(ws, 'drain');
  }
}

/**
 * Потоковое создание резервной копии базы данных в формате NDJSON (по 1000 строк чанком)
 * @returns {Promise<{ filename: string, filepath: string, sizeBytes: number, stats: Record<string, number>, createdAt: string }>}
 */
export async function createDatabaseBackup() {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true, mode: 0o700 });
  }

  const createdAt = new Date().toISOString();
  const timestamp = createdAt.replace(/[:.]/g, '-');
  const filename = `backup_stockeasy_${timestamp}.ndjson`;
  const filepath = path.join(BACKUPS_DIR, filename);

  const ws = fs.createWriteStream(filepath, { encoding: 'utf8', mode: 0o600 });
  const stats = {};
  const client = await pool.connect();

  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');

    await writeChunk(
      ws,
      JSON.stringify({
        _meta: {
          version: '3.0',
          format: 'ndjson',
          timestamp: createdAt,
          generator: 'StockEasy Backup Service'
        }
      }) + '\n'
    );

    for (const table of CRITICAL_TABLES) {
      const regRes = await client.query('SELECT to_regclass($1) AS reg', [`public.${table}`]);
      if (!regRes.rows[0]?.reg) {
        stats[table] = 0;
        continue;
      }

      let offset = 0;
      let count = 0;
      while (true) {
        const res = await client.query(
          `SELECT * FROM "${table}" ORDER BY ctid LIMIT $1 OFFSET $2`,
          [CHUNK_SIZE, offset]
        );
        if (!res.rows.length) break;

        for (const row of res.rows) {
          let payload = row;
          if (table === 'users') {
            const { password_hash, ...safeUser } = row;
            payload = safeUser;
          }
          await writeChunk(ws, JSON.stringify({ table, row: payload }) + '\n');
          count++;
        }

        if (res.rows.length < CHUNK_SIZE) break;
        offset += res.rows.length;
      }
      stats[table] = count;
    }

    await client.query('COMMIT');
    ws.end();
    await once(ws, 'finish');

    try { fs.chmodSync(filepath, 0o600); } catch {}
    const fileStats = fs.statSync(filepath);

    rotateBackups(15);

    return {
      filename,
      filepath,
      sizeBytes: fileStats.size,
      stats,
      createdAt
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    ws.destroy();
    try { if (fs.existsSync(filepath)) fs.unlinkSync(filepath); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

function isBackupFilename(name) {
  return name.startsWith('backup_stockeasy_') && (name.endsWith('.ndjson') || name.endsWith('.json'));
}

/**
 * Ротация файлов бэкапа
 */
export function rotateBackups(maxKeep = 15) {
  if (!fs.existsSync(BACKUPS_DIR)) return;
  try {
    const files = fs.readdirSync(BACKUPS_DIR)
      .filter(isBackupFilename)
      .map(f => ({
        name: f,
        time: fs.statSync(path.join(BACKUPS_DIR, f)).mtime.getTime()
      }))
      .sort((a, b) => b.time - a.time);

    if (files.length > maxKeep) {
      const toDelete = files.slice(maxKeep);
      for (const item of toDelete) {
        fs.unlinkSync(path.join(BACKUPS_DIR, item.name));
      }
    }
  } catch (err) {
    console.warn('⚠️ Ошибка ротации бэкапов:', err.message);
  }
}

/**
 * Получить список всех существующих бэкапов
 */
export function listBackups() {
  if (!fs.existsSync(BACKUPS_DIR)) return [];
  try {
    return fs.readdirSync(BACKUPS_DIR)
      .filter(isBackupFilename)
      .map(f => {
        const fullPath = path.join(BACKUPS_DIR, f);
        const stat = fs.statSync(fullPath);
        return {
          filename: f,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString()
        };
      })
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  } catch (err) {
    console.error('Ошибка чтения каталога бэкапов:', err);
    return [];
  }
}

// Запуск напрямую из консоли: node server/scripts/backup_db.js
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createDatabaseBackup()
    .then(res => {
      console.log('✅ Резервная копия базы данных успешно создана:');
      console.log(`📁 Файл: ${res.filename} (${(res.sizeBytes / 1024).toFixed(1)} КБ)`);
      console.log('📊 Статистика строк:');
      for (const [tbl, count] of Object.entries(res.stats)) {
        console.log(`   - ${tbl}: ${count}`);
      }
      process.exit(0);
    })
    .catch(err => {
      console.error('❌ Ошибка создания резервной копии:', err);
      process.exit(1);
    });
}
