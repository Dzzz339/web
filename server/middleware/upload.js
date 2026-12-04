import multer from 'multer';
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(__dirname, '../..');
export const UPLOADS_DIR = process.env.UPLOADS_DIR || path.join(ROOT, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/**
 * Исправление кодировки имен файлов (Latin-1 mojibake -> правильный UTF-8)
 * Возникает из-за особенностей декодирования multipart заголовков busboy/multer
 */
export function fixUtf8Filename(name) {
  if (!name || typeof name !== 'string') return '';
  try {
    if (/[\u00C0-\u00FF]/.test(name)) {
      const decoded = Buffer.from(name, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD') && /[\u0400-\u04FF]/.test(decoded)) {
        return decoded;
      }
    }
  } catch (e) {}
  return name;
}

const ALLOWED_EXTENSIONS = new Set([
  '.jpg', '.jpeg', '.png', '.webp', '.gif',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx',
  '.txt', '.csv', '.zip', '.rar', '.7z',
  '.flw'
]);

export const MAX_UPLOAD_FILES = 50;

const DANGEROUS_EXTENSIONS = new Set([
  '.html', '.htm', '.svg', '.xml', '.xhtml',
  '.js', '.mjs', '.cjs', '.php', '.phtml',
  '.exe', '.bat', '.cmd', '.sh', '.ps1', '.vbs',
  '.py', '.cgi', '.jsp', '.asp', '.aspx', '.jar'
]);

const attachmentStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    file.originalname = fixUtf8Filename(file.originalname);
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    file.originalname = fixUtf8Filename(file.originalname);
    const ext = (path.extname(file.originalname) || '').toLowerCase();
    cb(null, crypto.randomUUID() + ext);
  }
});

export const uploadAttachment = multer({
  storage: attachmentStorage,
  fileFilter: (req, file, cb) => {
    file.originalname = fixUtf8Filename(file.originalname);
    const ext = (path.extname(file.originalname) || '').toLowerCase();

    if (DANGEROUS_EXTENSIONS.has(ext)) {
      const err = new Error(`Загрузка файлов с расширением «${ext}» запрещена из соображений безопасности`);
      err.status = 400;
      return cb(err);
    }

    if (!ALLOWED_EXTENSIONS.has(ext)) {
      const err = new Error(`Недопустимый формат файла «${ext || 'без расширения'}». Разрешены: фото/сканы (JPG, PNG, WEBP, GIF), документы (PDF, DOC/DOCX, XLS/XLSX, TXT, CSV), архивы (ZIP, RAR, 7Z) и тесты Fluke (FLW)`);
      err.status = 400;
      return cb(err);
    }

    cb(null, true);
  },
  limits: { fileSize: 100 * 1024 * 1024 }
});

export const upload = uploadAttachment;
