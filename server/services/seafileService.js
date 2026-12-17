import fs from 'fs';
import { pool } from '../config/db.js';

function getSeafileConfig() {
  const publicUrl = String(process.env.SEAFILE_URL || '').trim().replace(/\/+$/, '');
  const internalUrl = String(process.env.SEAFILE_INTERNAL_URL || '').trim().replace(/\/+$/, '');
  const token = String(process.env.SEAFILE_API_TOKEN || '').trim();
  const repoId = String(process.env.SEAFILE_REPO_ID || '').trim();
  const rootRaw = String(process.env.SEAFILE_ROOT_DIR || '/Объекты').trim() || '/Объекты';
  const rootDir = rootRaw === '/' ? '' : ('/' + rootRaw.replace(/^\/+|\/+$/g, ''));
  return {
    publicUrl,
    apiBase: internalUrl || publicUrl,
    hasInternalOverride: Boolean(internalUrl),
    token,
    repoId,
    rootDir
  };
}

export function isSeafileConfigured() {
  const cfg = getSeafileConfig();
  return Boolean(cfg.apiBase && cfg.token && cfg.repoId);
}

function sanitizePathPart(str) {
  if (!str) return '';
  return String(str)
    .replace(/^(?:заказ|заявка)[\s_№-]*/i, '')
    .replace(/[\\/:*?"<>|#%&{}$!'@+`|=]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 70);
}

function rewriteUrlOrigin(targetUrl, newOrigin) {
  if (!targetUrl || !newOrigin) return targetUrl;
  try {
    const u = new URL(targetUrl, newOrigin);
    const base = new URL(newOrigin);
    u.protocol = base.protocol;
    u.host = base.host;
    return u.toString();
  } catch {
    return targetUrl;
  }
}

async function ensureSeafileDir(cfg, dirPath) {
  const clean = '/' + String(dirPath || '').replace(/^\/+|\/+$/g, '');
  if (!clean || clean === '/') return;
  const headers = {
    'Authorization': `Token ${cfg.token}`,
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  await fetch(`${cfg.apiBase}/api2/repos/${cfg.repoId}/dir/?p=${encodeURIComponent(clean)}`, {
    method: 'POST',
    headers,
    body: new URLSearchParams({ operation: 'mkdir' })
  }).catch(() => {});
}

export function resolveSeafileSubfolderForCategory(category) {
  if (category === 'scheme') return '02_Схемы_и_Проекты';
  if (category === 'photo_report') return '03_Фотоотчет_монтажника';
  return '01_ТЗ_и_Сметы';
}

/**
 * Создает папку объекта в Seafile (чистое имя = номер заявки без слова "Заказ")
 * со стандартными 4 подпапками и генерирует публичную ссылку (share-link).
 * @param {Object} task
 */
export async function createTaskSeafileFolder(task) {
  if (!isSeafileConfigured()) {
    throw new Error('Seafile не настроен: задайте SEAFILE_URL, SEAFILE_API_TOKEN и SEAFILE_REPO_ID в переменных окружения');
  }
  const cfg = getSeafileConfig();
  const folderName = sanitizePathPart(task.id || 'unknown') || 'unknown';
  const rootDir = cfg.rootDir;
  const targetFolder = `${rootDir}/${folderName}`;

  const headers = { 'Authorization': `Token ${cfg.token}` };

  // 1. Корневая папка (например /Объекты)
  if (rootDir) {
    await ensureSeafileDir(cfg, rootDir);
  }

  // 2. Папка самой заявки (/Объекты/СЗБ-3319-78)
  await ensureSeafileDir(cfg, targetFolder);

  // 3. Стандартные 4 подпапки
  const subfolders = [
    '01_ТЗ_и_Сметы',
    '02_Схемы_и_Проекты',
    '03_Фотоотчет_монтажника',
    '04_Исполнительная_документация_(ИД)'
  ];

  for (const sub of subfolders) {
    await ensureSeafileDir(cfg, `${targetFolder}/${sub}`);
  }

  // 4. Публичная ссылка (Share Link)
  let shareLink = '';
  try {
    const resShare = await fetch(`${cfg.apiBase}/api/v2.1/share-links/`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo_id: cfg.repoId,
        path: targetFolder + '/',
        permissions: { can_edit: true, can_download: true }
      })
    });
    if (resShare.ok) {
      const dataShare = await resShare.json();
      shareLink = dataShare.link || '';
    } else {
      // Попробуем получить уже существующую ссылку, если папка создавалась ранее
      const existingRes = await fetch(
        `${cfg.apiBase}/api/v2.1/share-links/?repo_id=${encodeURIComponent(cfg.repoId)}&path=${encodeURIComponent(targetFolder + '/')}`,
        { headers }
      ).catch(() => null);
      if (existingRes && existingRes.ok) {
        const list = await existingRes.json().catch(() => []);
        if (Array.isArray(list) && list[0]?.link) shareLink = list[0].link;
      }
    }
  } catch (err) {
    console.error('[Seafile] Failed to generate share link:', err.message);
  }

  const publicBase = cfg.publicUrl || cfg.apiBase;
  if (shareLink && publicBase) {
    shareLink = rewriteUrlOrigin(shareLink, publicBase);
  }

  // 5. Опциональный Upload Link
  let uploadLink = '';
  try {
    const resUpload = await fetch(`${cfg.apiBase}/api/v2.1/upload-links/`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        repo_id: cfg.repoId,
        path: targetFolder + '/'
      })
    });
    if (resUpload.ok) {
      const dataUpload = await resUpload.json();
      uploadLink = dataUpload.link || '';
      if (uploadLink && publicBase) uploadLink = rewriteUrlOrigin(uploadLink, publicBase);
    }
  } catch {}

  const finalLink = shareLink || uploadLink || `${publicBase}/#common/lib/${cfg.repoId}${targetFolder}`;

  // 6. Сохраняем ссылку в заявку, если она еще пустая или передан флаг
  await pool.query(
    `UPDATE tasks SET tech_link = COALESCE(NULLIF(tech_link, ''), $1), updated_at = NOW() WHERE id = $2`,
    [finalLink, task.id]
  );

  return {
    success: true,
    folderName,
    folderPath: targetFolder,
    link: finalLink,
    shareLink,
    uploadLink
  };
}

/**
 * Создает структуру папок заявки в Seafile и загружает туда файлы из архива по подпапкам.
 * @param {Object} task
 * @param {Array<{category: string, originalName: string, mimeType?: string, diskPath: string}>} filesList
 */
export async function uploadFilesToSeafileTaskFolder(task, filesList = []) {
  if (!isSeafileConfigured()) {
    return { configured: false, uploaded: 0, failed: 0, errors: [], link: null, folderPath: null };
  }
  const cfg = getSeafileConfig();
  const folderInfo = await createTaskSeafileFolder(task);
  const headers = { 'Authorization': `Token ${cfg.token}` };

  let uploaded = 0;
  let failed = 0;
  const errors = [];

  for (const f of filesList) {
    try {
      if (!f.diskPath || !fs.existsSync(f.diskPath)) {
        failed++;
        errors.push(`${f.originalName}: файл не найден на диске`);
        continue;
      }
      const subName = resolveSeafileSubfolderForCategory(f.category);
      const subPath = `${folderInfo.folderPath}/${subName}`;

      const linkRes = await fetch(
        `${cfg.apiBase}/api2/repos/${cfg.repoId}/upload-link/?p=${encodeURIComponent(subPath)}`,
        { headers }
      );
      if (!linkRes.ok) {
        failed++;
        errors.push(`${f.originalName}: upload-link ${linkRes.status}`);
        continue;
      }
      const rawLinkText = await linkRes.text();
      let uploadUrl = rawLinkText.trim();
      try {
        uploadUrl = JSON.parse(uploadUrl);
      } catch {
        uploadUrl = uploadUrl.replace(/^"+|"+$/g, '');
      }
      if (cfg.hasInternalOverride) {
        uploadUrl = rewriteUrlOrigin(uploadUrl, cfg.apiBase);
      }

      const buf = fs.readFileSync(f.diskPath);
      const blob = new Blob([buf], { type: f.mimeType || 'application/octet-stream' });
      const fd = new FormData();
      fd.append('file', blob, f.originalName);
      fd.append('parent_dir', subPath);
      fd.append('replace', '1');

      const upRes = await fetch(uploadUrl, {
        method: 'POST',
        headers,
        body: fd
      });
      if (!upRes.ok) {
        failed++;
        errors.push(`${f.originalName}: upload HTTP ${upRes.status}`);
        continue;
      }
      uploaded++;
    } catch (e) {
      failed++;
      errors.push(`${f.originalName}: ${e.message}`);
    }
  }

  return {
    configured: true,
    uploaded,
    failed,
    errors,
    link: folderInfo.link,
    folderPath: folderInfo.folderPath
  };
}
