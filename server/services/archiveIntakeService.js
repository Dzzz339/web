import fs from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import crypto from 'crypto';
import { pool, httpErr } from '../config/db.js';
import { UPLOADS_DIR, fixUtf8Filename } from '../middleware/upload.js';
import { cleanAddressDaData } from './dadata.js';
import { uploadFilesToSeafileTaskFolder, isSeafileConfigured } from './seafileService.js';
import { patchRawData } from './taskState.js';

const STAGING_ROOT = path.join(os.tmpdir(), 'stockeasy_archive_staging');
if (!fs.existsSync(STAGING_ROOT)) fs.mkdirSync(STAGING_ROOT, { recursive: true });

const MAX_ARCHIVE_FILES = 50;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const JOB_TTL_MS = 6 * 60 * 60 * 1000;

const ALLOWED_INNER_EXT = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.docx', '.doc', '.xlsx', '.xls', '.txt', '.csv', '.flw'
]);

const CP866_HIGH =
  '\u0410\u0411\u0412\u0413\u0414\u0415\u0416\u0417\u0418\u0419\u041A\u041B\u041C\u041D\u041E\u041F' +
  '\u0420\u0421\u0422\u0423\u0424\u0425\u0426\u0427\u0428\u0429\u042A\u042B\u042C\u042D\u042E\u042F' +
  '\u0430\u0431\u0432\u0433\u0434\u0435\u0436\u0437\u0438\u0439\u043A\u043B\u043C\u043D\u043E\u043F' +
  '\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255D\u255C\u255B\u2510' +
  '\u2514\u2534\u252C\u251C\u2500\u253C\u255E\u255F\u255A\u2554\u2569\u2566\u2560\u2550\u256C\u2567' +
  '\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256B\u256A\u2518\u250C\u2588\u2584\u258C\u2590\u2580' +
  '\u0440\u0441\u0442\u0443\u0444\u0445\u0446\u0447\u0448\u0449\u044A\u044B\u044C\u044D\u044E\u044F' +
  '\u0401\u0451\u0404\u0454\u0407\u0457\u040E\u045E\u00B0\u2219\u00B7\u221A\u2116\u00A4\u25A0\u00A0';

export function decodeCp866(buf) {
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    out += b < 0x80 ? String.fromCharCode(b) : CP866_HIGH[b - 0x80];
  }
  return out;
}

/**
 * Чистый Node.js парсер ZIP-буфера (поддержка Store=0 и Deflate=8, UTF-8 и DOS CP866, защита от Zip-Slip).
 */
export function readZipEntriesFromBuffer(zipBuf) {
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    throw new Error('Файл не является корректным ZIP-архивом');
  }
  const minOff = Math.max(0, zipBuf.length - 65557);
  let eocd = -1;
  for (let i = zipBuf.length - 22; i >= minOff; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new Error('Не найдена структура каталога ZIP (EOCD)');

  const cdCount = zipBuf.readUInt16LE(eocd + 10);
  const cdOffset = zipBuf.readUInt32LE(eocd + 16);
  if (cdCount > MAX_ARCHIVE_FILES * 4) {
    throw new Error(`Слишком много записей в архиве (${cdCount})`);
  }

  const entries = [];
  let pos = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < cdCount && pos + 46 <= zipBuf.length; i++) {
    if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
    const flags = zipBuf.readUInt16LE(pos + 8);
    const method = zipBuf.readUInt16LE(pos + 10);
    const compressedSize = zipBuf.readUInt32LE(pos + 20);
    const uncompressedSize = zipBuf.readUInt32LE(pos + 24);
    const fnLen = zipBuf.readUInt16LE(pos + 28);
    const exLen = zipBuf.readUInt16LE(pos + 30);
    const cmLen = zipBuf.readUInt16LE(pos + 32);
    const localOff = zipBuf.readUInt32LE(pos + 42);

    const fnBuf = zipBuf.subarray(pos + 46, pos + 46 + fnLen);
    const rawName = (flags & 0x800) ? fnBuf.toString('utf8') : decodeCp866(fnBuf);
    pos += 46 + fnLen + exLen + cmLen;

    const cleanRel = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanRel || cleanRel.startsWith('__MACOSX/') || path.posix.basename(cleanRel) === '.DS_Store') {
      continue;
    }
    if (cleanRel.split('/').some(seg => seg === '..')) {
      throw new Error(`Небезопасный путь в архиве: ${cleanRel}`);
    }

    const isDir = cleanRel.endsWith('/');
    if (isDir) {
      entries.push({ path: cleanRel, isDir: true, data: null });
      continue;
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new Error('Превышен лимит размера распакованного архива (100 МБ)');
    }
    if (entries.filter(e => !e.isDir).length >= MAX_ARCHIVE_FILES) {
      throw new Error(`Слишком много файлов в архиве (лимит ${MAX_ARCHIVE_FILES})`);
    }

    if (localOff + 30 > zipBuf.length || zipBuf.readUInt32LE(localOff) !== 0x04034b50) {
      throw new Error(`Повреждён локальный заголовок ZIP для ${cleanRel}`);
    }
    const lFnLen = zipBuf.readUInt16LE(localOff + 26);
    const lExLen = zipBuf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lFnLen + lExLen;
    const compSlice = zipBuf.subarray(dataStart, dataStart + compressedSize);

    let data;
    if (method === 0) {
      data = Buffer.from(compSlice);
    } else if (method === 8) {
      data = zlib.inflateRawSync(compSlice);
    } else {
      throw new Error(`Неподдерживаемый метод сжатия ZIP (${method}) для ${cleanRel}`);
    }
    entries.push({ path: cleanRel, isDir: false, data });
  }
  return entries;
}

export function classifyArchiveFile(filename) {
  const base = path.basename(String(filename || '')).toLowerCase();
  const ext = path.extname(base);
  if (/чек[\s_-]*лист|обследован/i.test(base)) return 'checklist';
  if (ext === '.pdf' && /заказ/i.test(base)) return 'order_pdf';
  if (['.jpg', '.jpeg', '.png', '.webp', '.gif'].includes(ext) || /схем/i.test(base)) return 'scheme';
  if (['.docx', '.doc', '.pdf'].includes(ext) && /(^|[\s_.-])(тз|техн|акт|смет)/i.test(base)) return 'tz';
  if (ext === '.pdf') return 'order_pdf';
  return 'other';
}

export function guessMimeType(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.doc') return 'application/msword';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.xls') return 'application/vnd.ms-excel';
  if (ext === '.txt') return 'text/plain; charset=utf-8';
  if (ext === '.csv') return 'text/csv; charset=utf-8';
  return 'application/octet-stream';
}

function extractDocxXmlText(docxBuf) {
  try {
    const entries = readZipEntriesFromBuffer(docxBuf);
    const docEntry = entries.find(e => !e.isDir && e.path === 'word/document.xml');
    if (!docEntry || !docEntry.data) return '';
    const xml = docEntry.data.toString('utf8');
    return xml
      .replace(/<\/w:tc>/g, ' | ')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{2,}/g, '\n')
      .trim();
  } catch {
    return '';
  }
}

function unpackArchiveToStaging(zipBuf, stagingDir) {
  const entries = readZipEntriesFromBuffer(zipBuf);
  let edoNumber = '';
  const files = [];

  for (const entry of entries) {
    const parts = entry.path.split('/').filter(Boolean);
    if (parts.length && /^\d{6,12}$/.test(parts[0]) && !edoNumber) {
      edoNumber = parts[0];
    }
    if (entry.isDir) continue;

    const originalName = path.posix.basename(entry.path);
    const ext = path.extname(originalName).toLowerCase();
    if (!ALLOWED_INNER_EXT.has(ext)) {
      continue;
    }

    const fileKey = crypto.randomUUID().slice(0, 12);
    const diskName = `${fileKey}${ext}`;
    const diskPath = path.join(stagingDir, diskName);
    const resolvedDir = path.resolve(stagingDir);
    const resolvedTarget = path.resolve(diskPath);
    if (!resolvedTarget.startsWith(resolvedDir + path.sep)) {
      throw new Error('Нарушение безопасности пути распаковки');
    }

    fs.writeFileSync(diskPath, entry.data);
    files.push({
      key: fileKey,
      category: classifyArchiveFile(originalName),
      originalName,
      mimeType: guessMimeType(originalName),
      sizeBytes: entry.data.length,
      diskPath
    });
  }

  return { edoNumber, files };
}

function buildLocalFallbackParsed(files, edoNumber) {
  const orderFile = files.find(f => f.category === 'order_pdf') || files.find(f => f.originalName.toLowerCase().endsWith('.pdf'));
  let taskId = '';
  if (orderFile) {
    const m = orderFile.originalName.match(/([А-ЯЁA-Z]{2,5}-\d{2,6}-\d{1,4})/i);
    if (m) taskId = m[1].toUpperCase();
  }

  let docxCombined = '';
  for (const f of files) {
    if (f.originalName.toLowerCase().endsWith('.docx')) {
      docxCombined += '\n' + extractDocxXmlText(fs.readFileSync(f.diskPath));
    }
  }

  let contractNumber = '';
  const mCn = docxCombined.match(/\b(5000\d{7})\b/);
  if (mCn) contractNumber = mCn[1];

  let vsp = '';
  const mVsp = docxCombined.match(/\b(\d{4}\s*\/\s*адм)\b/i);
  if (mVsp) vsp = mVsp[1].replace(/\s+/g, ' ').trim();

  let obsParts = [];
  const mLen = docxCombined.match(/Длина\s+трассы\s+(\d+)\s*м/i);
  if (mLen) obsParts.push(`Трасса: ${mLen[1]} м`);

  let address = '';
  const mAddr = docxCombined.match(/((?:г\.\s*Москва|Москва)[^|\n]{5,100})/i);
  if (mAddr) address = mAddr[1].trim();

  return {
    id: taskId,
    edoNumber: edoNumber || '',
    contractNumber,
    vsp,
    address,
    region: /москва/i.test(address) ? 'Москва' : '',
    obsledovanie: obsParts.join(' | '),
    distanceCost: 0
  };
}

function collectLocalExtractedText(files) {
  let tz = '';
  for (const f of files || []) {
    if (f.originalName.toLowerCase().endsWith('.docx') && fs.existsSync(f.diskPath)) {
      const txt = extractDocxXmlText(fs.readFileSync(f.diskPath));
      if (txt) tz += `\n\n[${f.originalName}]\n${txt}`;
    }
  }
  return {
    order: '',
    checklist: '',
    tz: tz.trim().slice(0, 8000),
    scheme: ''
  };
}

// Хранилище задач в памяти процесса + автоочистка старше 6 часов
const jobsMap = new Map();
const queue = [];
let workerActive = false;
let ioRef = null;

function toPublicJob(job) {
  return {
    jobId: job.jobId,
    archiveName: job.archiveName,
    status: job.status,
    createdAt: job.createdAt,
    edoNumber: job.edoNumber,
    files: job.files.map(f => ({
      key: f.key,
      category: f.category,
      originalName: f.originalName,
      mimeType: f.mimeType,
      sizeBytes: f.sizeBytes
    })),
    parsed: job.parsed || null,
    addressCheck: job.addressCheck || null,
    warnings: job.warnings || [],
    duplicateTask: job.duplicateTask || null,
    matchedContract: job.matchedContract || null,
    extractedText: job.extractedText || null,
    logs: job.logs || [],
    error: job.error || null,
    createdTaskId: job.createdTaskId || null,
    seafile: job.seafile || null
  };
}

function emitJobUpdate(job) {
  if (!ioRef) return;
  ioRef.to(`user_${job.userId}`).emit('archive-job-update', toPublicJob(job));
}

function appendJobLog(job, message) {
  const line = String(message || '').trim();
  if (!line) return;
  job.logs.push({ ts: Date.now(), message: line });
  if (job.logs.length > 80) job.logs.shift();
  if (ioRef) {
    ioRef.to(`user_${job.userId}`).emit('archive-job-log', { jobId: job.jobId, message: line });
  }
}

async function enrichParsedWithDb(parsed, edoNumber) {
  const p = Object.assign({}, parsed || {});
  if (edoNumber && !p.edoNumber) p.edoNumber = edoNumber;

  if (p.address) {
    try {
      const cleanGeo = await cleanAddressDaData(p.address, p.region);
      if (cleanGeo && cleanGeo.address) {
        p.address = cleanGeo.address;
      }
      if (cleanGeo && cleanGeo.region && !p.region) {
        p.region = cleanGeo.region;
      }
    } catch (e) {
      console.warn('[Archive DaData warn]:', e.message);
    }
  }

  let matchedContract = null;
  if (p.contractNumber) {
    const cnDigits = String(p.contractNumber).replace(/\D/g, '');
    if (cnDigits) {
      const { rows } = await pool.query(`
        SELECT c.id, c.internal_number, c.contract_number, c.customer_name,
               c.our_entity_region, c.delivery_place,
               ca.id AS agreement_id, ca.region AS agreement_region, ca.city AS agreement_city
        FROM contracts c
        LEFT JOIN contract_agreements ca
          ON ca.contract_id = c.id
         AND regexp_replace(COALESCE(ca.external_number, ''), '[^0-9]', '', 'g') = $1
        WHERE regexp_replace(COALESCE(c.contract_number, ''), '[^0-9]', '', 'g') = $1
           OR COALESCE(c.contract_number, '') ILIKE $2
           OR ca.id IS NOT NULL
        ORDER BY (regexp_replace(COALESCE(c.contract_number, ''), '[^0-9]', '', 'g') = $1) DESC,
                 (ca.id IS NOT NULL) DESC,
                 c.id DESC
        LIMIT 1
      `, [cnDigits, `%${cnDigits}%`]);
      if (rows[0]) {
        matchedContract = rows[0];
        const agRegion = String(matchedContract.agreement_region || matchedContract.agreement_city || '').trim();
        if (agRegion) {
          const curReg = String(p.region || '').trim();
          const hasCyr = /[а-яёА-ЯЁ]{2,}/.test(curReg);
          const inAddr = curReg && p.address && p.address.toLowerCase().includes(curReg.toLowerCase().slice(0, 4));
          if (!curReg || !hasCyr || (p.address && !inAddr)) {
            p.region = agRegion;
          }
        }
      }
    }
  }
  if (!matchedContract && p.region) {
    const { rows } = await pool.query(`
      SELECT c.id, c.internal_number, c.contract_number, c.customer_name, c.our_entity_region, c.delivery_place,
             ca.id AS agreement_id, ca.region AS agreement_region, ca.city AS agreement_city
      FROM contracts c
      LEFT JOIN contract_agreements ca ON ca.contract_id = c.id
      WHERE (ca.region ILIKE $1 OR ca.city ILIKE $1 OR c.our_entity_region ILIKE $1 OR c.delivery_place ILIKE $1)
        AND COALESCE(c.customer_name, '') ILIKE '%Сбер%'
      ORDER BY c.id DESC
      LIMIT 1
    `, [`%${String(p.region).trim()}%`]);
    if (rows[0]) matchedContract = rows[0];
  }

  let duplicateTask = null;
  const checkId = p.id ? String(p.id).trim() : null;
  const checkEdo = p.edoNumber ? String(p.edoNumber).trim() : null;
  if (checkId || checkEdo) {
    const { rows } = await pool.query(`
      SELECT id, status, edo_number, address
      FROM tasks
      WHERE ($1::text IS NOT NULL AND id = $1)
         OR ($2::text IS NOT NULL AND edo_number = $2)
      LIMIT 1
    `, [checkId, checkEdo]);
    if (rows[0]) duplicateTask = rows[0];
  }

  return { parsed: p, matchedContract, duplicateTask };
}

async function callAiServiceArchive(job) {
  const aiServiceUrl = String(process.env.AI_SERVICE_URL || 'http://ai:8000').replace(/\/+$/, '');
  const zipBuf = fs.readFileSync(job.zipPath);
  const blob = new Blob([zipBuf], { type: 'application/zip' });
  const fd = new FormData();
  fd.append('file', blob, job.archiveName);

  const response = await fetch(`${aiServiceUrl}/parse-archive`, {
    method: 'POST',
    body: fd,
    signal: AbortSignal.timeout(240000)
  });

  if (!response.ok) {
    throw new Error(`AI-сервис вернул HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let resultPayload = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';

    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const item = JSON.parse(line);
        if (item.type === 'log') {
          appendJobLog(job, item.message);
        } else if (item.type === 'result') {
          resultPayload = item.data;
        } else if (item.type === 'error') {
          throw new Error(item.message || 'Ошибка разбора архива в AI-сервисе');
        }
      } catch (e) {
        if (e.message && !e.message.includes('JSON')) throw e;
      }
    }
  }

  return resultPayload;
}

async function processSingleJob(job) {
  job.status = 'processing';
  emitJobUpdate(job);
  appendJobLog(job, `Начат разбор архива ${job.archiveName}...`);

  let parsed = null;
  let addressCheck = null;
  let warnings = [];
  let extractedText = null;

  try {
    const aiResult = await callAiServiceArchive(job);
    if (aiResult && aiResult.parsed) {
      parsed = aiResult.parsed;
      addressCheck = aiResult.addressCheck || null;
      warnings = Array.isArray(aiResult.warnings) ? aiResult.warnings : [];
      extractedText = aiResult.extractedText || null;
    } else if (aiResult) {
      parsed = aiResult;
    }
  } catch (aiErr) {
    console.warn(`[Archive Queue] AI fallback for ${job.archiveName}:`, aiErr.message);
    appendJobLog(job, `⚠️ AI-сервис недоступен (${aiErr.message}) — заполняем базовые реквизиты.`);
    parsed = buildLocalFallbackParsed(job.files, job.edoNumber);
    extractedText = collectLocalExtractedText(job.files);
    warnings.push(`AI-сервис недоступен (${aiErr.message}); проверьте поля формы вручную.`);
    addressCheck = {
      severity: 'info',
      orderAddress: parsed.address || '',
      checklistAddress: '',
      schemeAddress: '',
      messages: ['Сверьте адрес на документах вручную.']
    };
  } finally {
    // Исходный .zip больше не нужен — файлы уже лежат в stagingDir
    if (job.zipPath && fs.existsSync(job.zipPath)) {
      fs.unlink(job.zipPath, () => {});
      job.zipPath = null;
    }
  }

  try {
    const enriched = await enrichParsedWithDb(parsed, job.edoNumber);
    job.parsed = enriched.parsed;
    job.matchedContract = enriched.matchedContract;
    job.duplicateTask = enriched.duplicateTask;
    job.addressCheck = addressCheck;
    job.extractedText = extractedText;
    job.warnings = warnings;
    if (job.duplicateTask) {
      job.warnings.push(`В базе уже есть заявка № ${job.duplicateTask.id} (ЭДО ${job.duplicateTask.edo_number || '—'}).`);
    }
    job.status = 'ready';
    emitJobUpdate(job);
  } catch (dbErr) {
    job.status = 'error';
    job.error = dbErr.message;
    emitJobUpdate(job);
  }
}

async function drainQueue() {
  if (workerActive) return;
  workerActive = true;
  try {
    while (queue.length > 0) {
      const nextId = queue.shift();
      const job = jobsMap.get(nextId);
      if (!job || job.status !== 'queued') continue;
      await processSingleJob(job);
    }
  } finally {
    workerActive = false;
  }
}

function cleanupExpiredJobs() {
  const now = Date.now();
  for (const [jobId, job] of jobsMap.entries()) {
    if (now - job.createdAt > JOB_TTL_MS && job.status !== 'processing') {
      try { fs.rmSync(job.stagingDir, { recursive: true, force: true }); } catch {}
      jobsMap.delete(jobId);
    }
  }
}

export function enqueueArchiveJobs(userId, uploadedFiles, io) {
  if (io) ioRef = io;
  cleanupExpiredJobs();

  const createdJobs = [];
  for (const file of uploadedFiles) {
    const jobId = crypto.randomUUID().slice(0, 12);
    const stagingDir = path.join(STAGING_ROOT, jobId);
    fs.mkdirSync(stagingDir, { recursive: true });

    const stagedZipPath = path.join(stagingDir, 'source.zip');
    const originalArchiveName = fixUtf8Filename(file.originalname || 'archive.zip');
    const job = {
      jobId,
      userId,
      archiveName: originalArchiveName,
      status: 'queued',
      createdAt: Date.now(),
      stagingDir,
      zipPath: stagedZipPath,
      edoNumber: '',
      files: [],
      parsed: null,
      addressCheck: null,
      warnings: [],
      duplicateTask: null,
      matchedContract: null,
      extractedText: null,
      logs: [],
      error: null,
      createdTaskId: null,
      seafile: null
    };

    try {
      const zipBuf = fs.readFileSync(file.path);
      try { fs.unlinkSync(file.path); } catch {}
      fs.writeFileSync(stagedZipPath, zipBuf);

      const unpacked = unpackArchiveToStaging(zipBuf, stagingDir);
      job.edoNumber = unpacked.edoNumber;
      job.files = unpacked.files;
      if (!job.files.length) {
        throw new Error('В архиве не найдено поддерживаемых файлов (PDF, JPG, PNG, DOCX)');
      }

      // Защита от повторной загрузки того же архива в активную очередь
      const incomingTotalSize = unpacked.files.reduce((acc, f) => acc + (Number(f.sizeBytes) || 0), 0);
      let existingDup = null;
      for (const existing of jobsMap.values()) {
        if (Number(existing.userId) !== Number(userId) || existing.status === 'error') continue;
        if (unpacked.edoNumber && existing.edoNumber === unpacked.edoNumber) {
          existingDup = existing;
          break;
        }
        if (!unpacked.edoNumber && existing.archiveName === originalArchiveName) {
          const exSize = (existing.files || []).reduce((acc, f) => acc + (Number(f.sizeBytes) || 0), 0);
          if (exSize === incomingTotalSize) {
            existingDup = existing;
            break;
          }
        }
      }
      if (existingDup) {
        try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
        createdJobs.push({ ...toPublicJob(existingDup), alreadyInQueue: true });
        continue;
      }

      jobsMap.set(jobId, job);
      queue.push(jobId);
      emitJobUpdate(job);
      createdJobs.push(toPublicJob(job));
    } catch (e) {
      try { if (fs.existsSync(file.path)) fs.unlinkSync(file.path); } catch {}
      job.status = 'error';
      job.error = e.message;
      try { if (fs.existsSync(stagedZipPath)) fs.unlinkSync(stagedZipPath); } catch {}
      job.zipPath = null;
      jobsMap.set(jobId, job);
      emitJobUpdate(job);
      createdJobs.push(toPublicJob(job));
    }
  }

  drainQueue().catch(err => console.error('[Archive Queue Fatal]:', err.message));
  return createdJobs;
}

export function listUserArchiveJobs(userId) {
  cleanupExpiredJobs();
  const res = [];
  for (const job of jobsMap.values()) {
    if (Number(job.userId) === Number(userId)) {
      res.push(toPublicJob(job));
    }
  }
  return res.sort((a, b) => a.createdAt - b.createdAt);
}

export function getUserArchiveFile(userId, jobId, fileKey) {
  const job = jobsMap.get(jobId);
  if (!job) throw httpErr(404, 'Архив не найден');
  if (Number(job.userId) !== Number(userId)) throw httpErr(403, 'Нет доступа к этому архиву');
  const file = job.files.find(f => f.key === fileKey);
  if (!file || !fs.existsSync(file.diskPath)) throw httpErr(404, 'Файл не найден');
  return file;
}

export async function commitArchiveJobToTask(userId, jobId, taskId, userObj) {
  const job = jobsMap.get(jobId);
  if (!job) throw httpErr(404, 'Архив не найден или устарел');
  if (Number(job.userId) !== Number(userId)) throw httpErr(403, 'Нет доступа к этому архиву');
  if (job.status === 'created' && job.createdTaskId) {
    throw httpErr(409, `Этот архив уже привязан к заявке ${job.createdTaskId}`);
  }

  const { rows: tRows } = await pool.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (!tRows[0]) throw httpErr(404, 'Созданная заявка не найдена');
  const taskRow = tRows[0];

  const validTypes = new Set(['scheme', 'order_pdf', 'checklist', 'tz', 'other']);
  const inserted = [];
  const filesForSeafile = [];

  for (const f of job.files) {
    if (!fs.existsSync(f.diskPath)) continue;
    const ext = path.extname(f.originalName).toLowerCase();
    const uuidFilename = crypto.randomUUID() + ext;
    const destPath = path.join(UPLOADS_DIR, uuidFilename);
    fs.copyFileSync(f.diskPath, destPath);

    const attType = validTypes.has(f.category) ? f.category : 'other';
    const { rows } = await pool.query(
      `INSERT INTO task_attachments (task_id, type, file_path, original_name, mime_type, size_bytes, uploaded_by, comment)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, type, original_name, mime_type, size_bytes, created_at`,
      [taskId, attType, uuidFilename, f.originalName, f.mimeType, f.sizeBytes, userObj.id, `Из архива ${job.archiveName}`]
    );
    inserted.push(rows[0]);
    filesForSeafile.push({
      category: attType,
      originalName: f.originalName,
      mimeType: f.mimeType,
      diskPath: destPath
    });
  }

  let seafileResult = { configured: isSeafileConfigured(), uploaded: 0, failed: 0, link: null };
  if (seafileResult.configured) {
    try {
      seafileResult = await uploadFilesToSeafileTaskFolder(taskRow, filesForSeafile);
    } catch (sfErr) {
      console.error('[Archive Seafile Error]:', sfErr.message);
      seafileResult = { configured: true, uploaded: 0, failed: filesForSeafile.length, error: sfErr.message, link: null };
    }
  }

  let checkMarker = null;
  if (
    job.addressCheck &&
    (job.addressCheck.severity === 'error' ||
      (Array.isArray(job.addressCheck.messages) && job.addressCheck.messages.length > 0))
  ) {
    checkMarker = {
      needsReview: true,
      severity: job.addressCheck.severity === 'error' ? 'error' : 'warn',
      messages: job.addressCheck.messages || [],
      orderAddress: job.addressCheck.orderAddress || '',
      checklistAddress: job.addressCheck.checklistAddress || '',
      schemeAddress: job.addressCheck.schemeAddress || '',
      archiveName: job.archiveName,
      createdAt: new Date().toISOString(),
      resolved: false
    };
    await patchRawData(pool, taskId, { archiveCheck: checkMarker });
  }

  job.status = 'created';
  job.createdTaskId = taskId;
  job.seafile = seafileResult;
  emitJobUpdate(job);

  // Удаляем временную папку архива после переноса файлов в постоянные вложения
  try { fs.rmSync(job.stagingDir, { recursive: true, force: true }); } catch {}

  return {
    success: true,
    attachmentsCount: inserted.length,
    attachments: inserted,
    seafile: seafileResult,
    archiveCheck: checkMarker,
    job: toPublicJob(job)
  };
}

export function deleteUserArchiveJob(userId, jobId) {
  const job = jobsMap.get(jobId);
  if (!job) return false;
  if (Number(job.userId) !== Number(userId)) throw httpErr(403, 'Нет доступа к этому архиву');
  try { fs.rmSync(job.stagingDir, { recursive: true, force: true }); } catch {}
  jobsMap.delete(jobId);
  return true;
}
