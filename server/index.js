import './config/loadEnv.js';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';

import { initDB, pool } from './config/db.js';
import { ROOT, UPLOADS_DIR } from './middleware/upload.js';
import { authenticateToken } from './middleware/auth.js';
import { requireTaskAccess } from './middleware/taskAccess.js';
import { runBackgroundGeocoding } from './services/geoWorker.js';
import { ensureGeneralChat, setupChatSocket } from './sockets/chat.js';
import { sendError } from './utils/sendError.js';

import compression from 'compression';

import authRoutes from './routes/auth.js';
import usersRoutes from './routes/users.js';
import contractorsRoutes from './routes/contractors.js';
import notificationsRoutes from './routes/notifications.js';
import chatsRoutes from './routes/chats.js';
import analyticsRoutes from './routes/analytics.js';
import marchesRoutes from './routes/marches.js';
import tasksRoutes from './routes/tasks.js';
import directoriesRoutes from './routes/directories.js';
import aiRoutes from './routes/ai.js';
import supplyRoutes from './routes/supply.js';
import automationRoutes from './routes/automation.js';
import subcontractsRoutes from './routes/subcontracts.js';
import documentsRoutes from './routes/documents.js';
import contractsRoutes from './routes/contracts.js';
import subcontractDmsRoutes from './routes/subcontractDms.js';
import adminRoutes from './routes/admin.js';
import previewRoutes from './routes/preview.js';
import provenanceRoutes from './routes/provenance.js';

function isAllowedOrigin(origin) {
  if (!origin) return true;
  const extra = String(process.env.CORS_ORIGIN || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const allowed = [
    'https://app.stockeasy.ru',
    'https://stockeasy.ru',
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    ...extra
  ];
  if (allowed.includes(origin)) return true;
  if (process.env.NODE_ENV !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return true;
  }
  return false;
}

const app = express();
app.set('trust proxy', 1);
const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
    credentials: true
  }
});

app.set('io', io);

// Порт 3001 по умолчанию для изолированной среды рефакторинга
const PORT = process.env.PORT || 3001;

// Базовые заголовки безопасности HTTP
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(self)');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

app.use(cors({
  origin: (origin, cb) => cb(null, isAllowedOrigin(origin)),
  credentials: true
}));
// GZIP-сжатие всех ответов сервера (уменьшает передаваемый JSON с 26 МБ до 2.7 МБ)
app.use(compression({
  threshold: 1024,
  filter: (req, res) => {
    // Никогда не сжимаем SSE-стримы ИИ-чата и логов, чтобы текст шел по буквам в реальном времени
    if (req.headers['accept'] && req.headers['accept'].includes('text/event-stream')) return false;
    if (req.path && (req.path.includes('/stream') || req.path.includes('/parse'))) return false;
    return compression.filter(req, res);
  }
}));
const largeJson = express.json({ limit: '15mb' });
const mediumJson = express.json({ limit: '5mb' });
const smallJson = express.json({ limit: '1mb' });

app.use('/api/ai', largeJson);
app.use('/api/excel/import-rows', largeJson);
app.use('/api/documents', mediumJson);
app.use((req, res, next) => {
  if (
    req.path.startsWith('/api/ai') ||
    req.path === '/api/excel/import-rows' ||
    req.path.startsWith('/api/documents')
  ) {
    return next();
  }
  return smallJson(req, res, next);
});
app.use(express.urlencoded({ limit: '1mb', extended: true }));

// Статика: тяжелые неизменяемые библиотеки кэшируем, скрипты приложения держим свежими
const staticOptions = {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('xlsx.full.min.js') || filePath.match(/\.(png|jpg|jpeg|gif|ico|svg|woff2?|ttf|eot)$/i)) {
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    } else if (filePath.endsWith('.js') || filePath.endsWith('.css') || filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
};
app.use(express.static(path.join(ROOT, 'public'), staticOptions));
app.use('/images', express.static(path.join(ROOT, 'images'), staticOptions));
app.get('/xlsx.full.min.js', (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
  res.sendFile(path.join(ROOT, 'xlsx.full.min.js'));
});

// Файлы загрузок отдаются только авторизованным пользователям с CSP-песочницей
app.use('/uploads', authenticateToken, (req, res, next) => {
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox;");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
}, express.static(UPLOADS_DIR, { dotfiles: 'deny', index: false }));

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(path.join(ROOT, 'index.html'));
});

// Маршруты API
app.use('/api/tasks/:tid', authenticateToken, requireTaskAccess);
app.use('/api', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api', contractorsRoutes);
app.use('/api', notificationsRoutes);
app.use('/api', chatsRoutes);
app.use('/api', analyticsRoutes);
app.use('/api', marchesRoutes);
app.use('/api', tasksRoutes);
app.use('/api', directoriesRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api', supplyRoutes);
app.use('/api/automation', automationRoutes);
app.use('/api', subcontractsRoutes);
app.use('/api', documentsRoutes);
app.use('/api', contractsRoutes);
app.use('/api', subcontractDmsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', previewRoutes);
app.use('/api', provenanceRoutes);

// Инициализация WebSockets чата
setupChatSocket(io);

// 404 для неизвестных маршрутов API
app.all('/api/*', (req, res) => {
  res.status(404).json({ error: `Эндпоинт ${req.method} ${req.path} не найден` });
});

// Централизованный обработчик ошибок (предотвращает утечку stack trace в production)
app.use((err, req, res, next) => {
  console.error('⚠️ [API UNCAUGHT ERROR]:', err);
  if (res.headersSent) return next(err);
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Размер файла превышает допустимый лимит (100 МБ)' });
  }
  if (err && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) {
    return res.status(400).json({ error: 'Превышено допустимое количество файлов за одну загрузку (максимум 50)' });
  }
  return sendError(res, err);
});

// Запуск сервера
initDB().then(async () => {
  await ensureGeneralChat();
  runBackgroundGeocoding();
  server.listen(PORT, () => console.log(`Stockeasy (refactored): http://localhost:${PORT}`));
}).catch(err => {
  console.error('DB init failed:', err);
  process.exit(1);
});

// Корректное завершение работы (Graceful Shutdown)
function gracefulShutdown(signal) {
  console.log(`\n🛑 Получен сигнал ${signal}. Завершение работы сервера StockEasy...`);
  server.close(async () => {
    console.log('✓ HTTP-сервер и WebSockets остановлены');
    try {
      await pool.end();
      console.log('✓ Пул соединений PostgreSQL закрыт');
    } catch (e) {
      console.error('Ошибка при закрытии пула БД:', e.message);
    }
    process.exit(0);
  });
  setTimeout(() => {
    console.error('⚠️ Принудительный выход по таймауту (10 сек)');
    process.exit(1);
  }, 10000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));