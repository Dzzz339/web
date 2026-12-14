import '../config/loadEnv.js';
import pg from 'pg';
import OpenAI from 'openai';
import { pool } from '../config/db.js';
import { isStaffRole } from '../config/roles.js';

const aiPool = process.env.AI_DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.AI_DATABASE_URL, max: 3, idleTimeoutMillis: 30000 })
  : null;

function getSqlAiConfig() {
  const url = (process.env.AI_BASE_URL || 'https://api.deepseek.com/v1').replace(/\/+$/, '');
  const key = String(process.env.AI_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  const model = process.env.AI_MODEL || 'deepseek-chat';
  return { url, key, model };
}

let _aiClient = null;
let _cachedKey = null;
let _cachedUrl = null;

function getAiClient() {
  const { url, key } = getSqlAiConfig();
  if (!url || !key) return null;
  if (!_aiClient || _cachedKey !== key || _cachedUrl !== url) {
    _cachedKey = key;
    _cachedUrl = url;
    _aiClient = new OpenAI({ baseURL: url, apiKey: key });
  }
  return _aiClient;
}

/**
 * Описание безопасных витрин данных Stockeasy для ИИ
 */
const AI_VIEWS_SCHEMA = `
БЕЗОПАСНЫЕ ТАБЛИЦЫ (ВИДЫ) БАЗЫ ДАННЫХ STOCKEASY:

1. v_ai_users (Сотрудники и пользователи платформы):
   - id (INTEGER): уникальный ID
   - full_name (TEXT): ФИО сотрудника (например: 'Елагин Алексей', 'Стоякин В.И.')
   - username (TEXT): логин
   - role (TEXT): роль ('admin' - администратор, 'manager' - менеджер, 'designer' - проектировщик ИД, 'dispatcher' - диспетчер, 'payments' - бухгалтер, 'worker' - монтажник/исполнитель)
   - phone (TEXT): контактный телефон
   - email (TEXT): эл. почта
   - created_at (TIMESTAMPTZ): дата регистрации

2. v_ai_tasks (Заявки и объекты, ТОЛЬКО активные, не в архиве):
   - id (TEXT): номер заявки (например, '1044', '2081')
   - sheet (TEXT): реестр/направление
   - region (TEXT): регион (например: 'Архангельская обл', 'Вологодская обл', 'Санкт-Петербург')
   - address (TEXT): адрес объекта
   - clean_address (TEXT): нормализованный адрес
   - work_type (TEXT): тип работ
   - tip_obj (TEXT): тип объекта (офис, банкомат, отделение)
   - date_zayavki (DATE): дата заявки
   - deadline (DATE): крайний срок выполнения
   - data_vyhoda (DATE): запланированная дата выезда на монтаж
   - manager (TEXT): ФИО менеджера
   - contact (TEXT): контакт куратора объекта
   - contractor (TEXT): назначенный подрядчик / организация
   - assignee (TEXT): исполнитель / монтажник
   - controller (TEXT): контролер качества
   - status (TEXT): статус задачи ('progress' - в работе, 'done' - выполнена)
   - priority (TEXT): приоритет ('low', 'medium', 'high')
   - overdue_days (INTEGER): количество дней просрочки (0 если нет просрочки)
   - stage (TEXT): текущий технологический этап
   - amount (NUMERIC): сумма заявки в рублях
   - priemka (TEXT): статус сдачи монтажа ('готово', 'принято', 'не сдано')
   - oplata (TEXT): статус оплаты заказчиком ('оплачено', 'не оплачено')
   - id_status (TEXT): статус исполнительной документации (ИД)
   - comment (TEXT): замечание или рабочий комментарий
   - excel_comment (TEXT): служебный комментарий

3. v_ai_contractors (Подрядные организации и заказчики):
   - id (INTEGER): ID организации
   - inn (TEXT): ИНН
   - name_short (TEXT): краткое наименование (например: 'ИП Елагин', 'ПАО СБЕРБАНК')
   - name_full (TEXT): полное наименование
   - director (TEXT): директор / руководитель
   - phone (TEXT): телефон
   - email (TEXT): почта
   - status (TEXT): 'active' / 'inactive'
   - type (TEXT): 'customer' (заказчик), 'subcontractor' (подрядчик), 'supplier' (поставщик)

4. v_ai_stock (Остатки материалов на складах):
   - material_name (TEXT): наименование кабеля/оборудования
   - material_code (TEXT): артикул/код
   - category (TEXT): категория ('cable', 'keystone', 'box', 'conduit', 'hardware')
   - unit (TEXT): ед. изм. ('м', 'шт')
   - warehouse_name (TEXT): название склада
   - warehouse_type (TEXT): тип склада ('central' - центральный, 'regional' - региональный, 'contractor' - подрядчика)
   - total_quantity (NUMERIC): общий остаток
   - reserved_qty (NUMERIC): в резерве под выезды
   - free_stock (NUMERIC): свободно к выдаче

5. v_ai_remarks (Замечания инспекторов по объектам):
   - id (INTEGER): ID замечания
   - task_id (TEXT): номер заявки
   - body (TEXT): текст замечания/брака
   - created_name (TEXT): кто выставил (инспектор)
   - created_at (TIMESTAMPTZ): когда создано
   - resolved_at (TIMESTAMPTZ): когда устранено (если NULL — замечание ОТКРЫТО!)
   - region (TEXT): регион объекта
   - address (TEXT): адрес объекта
   - contractor (TEXT): подрядчик объекта
`;

/**
 * Валидатор SQL-запроса, сгенерированного ИИ
 */
export function validateAiSql(sqlQuery) {
  if (!sqlQuery || typeof sqlQuery !== 'string') {
    return { valid: false, error: 'Пустой запрос' };
  }

  // Очистка от markdown-оберток ```sql ... ```
  let clean = sqlQuery.trim()
    .replace(/^```(?:sql)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  // Удаляем точку с запятой в конце
  clean = clean.replace(/;+\s*$/, '').trim();

  if (clean.toUpperCase() === 'NONE' || clean.length < 6) {
    return { valid: false, isNone: true };
  }

  // 1. Должен начинаться строго с SELECT
  if (!clean.toUpperCase().startsWith('SELECT')) {
    return { valid: false, error: 'Разрешены только запросы на чтение (SELECT)' };
  }

  // 2. Блокировка опасных ключевых слов, системных таблиц, подзапросов и инъекций
  const forbiddenPattern = /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|GRANT|REVOKE|EXEC|EXECUTE|UNION|INTERSECT|EXCEPT|WITH|INTO|COPY|FILE|SYSTEM|PG_SLEEP|PG_READ_FILE|PG_READ_BINARY_FILE|PG_LS_DIR|PG_STAT_FILE|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND|LO_IMPORT|LO_EXPORT|DBLINK|QUERY_TO_XML|CURRENT_SETTING|SET_CONFIG|INET_SERVER_ADDR|PG_CATALOG|INFORMATION_SCHEMA)\b|;|--|\/\*/i;
  if (forbiddenPattern.test(clean)) {
    return { valid: false, error: 'Обнаружены недопустимые операторы или системные функции' };
  }

  // Запрет подзапросов в FROM/JOIN и неявных comma-join (FROM v_ai_users, users)
  if (/\b(?:FROM|JOIN)\s*\(/i.test(clean)) {
    return { valid: false, error: 'Подзапросы в FROM/JOIN запрещены' };
  }
  const fromClauseRegex = /\bFROM\s+([^;]+?)(?=\bWHERE\b|\bGROUP\b|\bORDER\b|\bLIMIT\b|\bHAVING\b|\)|$)/gi;
  let fromClauseMatch;
  while ((fromClauseMatch = fromClauseRegex.exec(clean)) !== null) {
    if (fromClauseMatch[1].includes(',')) {
      return { valid: false, error: 'Неявные объединения через запятую (comma-join) запрещены' };
    }
  }

  // 3. Проверка источников: разрешены ТОЛЬКО безопасные витрины v_ai_*
  const allowedViews = ['v_ai_users', 'v_ai_tasks', 'v_ai_contractors', 'v_ai_stock', 'v_ai_remarks'];
  const fromJoinRegex = /\b(?:FROM|JOIN)\s+([a-zA-Z0-9_]+)/gi;
  let match;
  let sourcesFound = 0;
  while ((match = fromJoinRegex.exec(clean)) !== null) {
    const table = match[1].toLowerCase();
    if (!allowedViews.includes(table)) {
      return { valid: false, error: `Доступ к таблице "${table}" запрещен. Разрешены только витрины v_ai_*` };
    }
    sourcesFound++;
  }

  if (sourcesFound === 0) {
    return { valid: false, error: 'В запросе не указана ни одна разрешенная витрина данных' };
  }

  // 4. Ограничение количества строк (не более 50 строк)
  const limitMatch = clean.match(/\bLIMIT\s+(\d+)\b/i);
  if (!limitMatch) {
    clean += ' LIMIT 30';
  } else if (Number(limitMatch[1]) > 50) {
    return { valid: false, error: 'LIMIT не может превышать 50 строк' };
  }

  return { valid: true, sql: clean };
}

/**
 * Безопасное выполнение SQL-запроса в PostgreSQL в READ ONLY транзакции с таймаутом
 */
export async function executeAiSql(validSql) {
  const db = aiPool || pool;
  const client = await db.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query('SET LOCAL statement_timeout = 3000');
    const res = await client.query(validSql);
    await client.query('COMMIT');
    return {
      success: true,
      rows: res.rows || [],
      rowCount: res.rowCount || 0
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[AI SQL Execute Error]:', err.message, '| Query:', validSql);
    return {
      success: false,
      error: err.message
    };
  } finally {
    client.release();
  }
}

/**
 * Генерация и выполнение безопасного SQL-запроса по вопросу пользователя
 */
export async function generateAndRunSqlContext(userQuery, user) {
  if (!isStaffRole(user)) return null;
  if (!userQuery || typeof userQuery !== 'string') return null;
  const q = userQuery.trim();

  // Приветствия и общие фразы не требуют обращения к БД
  if (/^(?:привет|здравствуй|здравствуйте|добрый\s+(?:день|вечер|утро)|хай|ку|салют|приветик|спасибо|благодарю)[!.,?\s]*$/i.test(q)) {
    return null;
  }

  const aiClient = getAiClient();
  if (!aiClient) return null;

  const systemPrompt = `Ты — экспертный SQL-аналитик для корпоративной базы данных PostgreSQL платформы Stockeasy.
Твоя задача: по вопросу пользователя составить ТОЧНЫЙ и БЕЗОПАСНЫЙ запрос SELECT к витринам данных.

${AI_VIEWS_SCHEMA}

ПРАВИЛА ГЕНЕРАЦИИ SQL (ОБЯЗАТЕЛЬНЫ):
1. Используй ТОЛЬКО витрины: v_ai_users, v_ai_tasks, v_ai_contractors, v_ai_stock, v_ai_remarks. Других таблиц не существует.
2. Никаких INSERT, UPDATE, DELETE, DROP, ALTER. Строго один SELECT.
3. Поиск по фамилиям, именам, городам делай НЕЧУВСТВИТЕЛЬНЫМ к регистру через ILIKE и символы %:
   - Если спросили про сотрудника или подрядчика (например, Елагин, Стоякин, Иванов):
     Ищи по v_ai_users (full_name ILIKE '%елагин%' OR username ILIKE '%елагин%') 
     И/ИЛИ по v_ai_tasks (contractor ILIKE '%елагин%' OR assignee ILIKE '%елагин%' OR manager ILIKE '%елагин%').
   - Если спросили "какие есть сотрудники" или "кто работает":
     SELECT id, full_name, username, role, phone FROM v_ai_users ORDER BY role, full_name LIMIT 30
   - Если спросили "сколько заявок выполнил [Имя]":
     SELECT 
       COUNT(*) AS total_count,
       COUNT(*) FILTER (WHERE status = 'done' OR LOWER(COALESCE(priemka, '')) IN ('готово', 'принято') OR LOWER(COALESCE(oplata, '')) LIKE '%оплачен%') AS done_count,
       COUNT(*) FILTER (WHERE status != 'done' AND LOWER(COALESCE(priemka, '')) NOT IN ('готово', 'принято')) AS in_work_count,
       COALESCE(SUM(amount), 0) AS total_amount
     FROM v_ai_tasks 
     WHERE contractor ILIKE '%[корень_фамилии]%' OR assignee ILIKE '%[корень_фамилии]%' OR manager ILIKE '%[корень_фамилии]%'
   - Если спросили остатки по материалу или складу:
     SELECT material_name, warehouse_name, free_stock, unit FROM v_ai_stock WHERE material_name ILIKE '%[материал]%' LIMIT 20
4. Если вопрос НЕ относится к данным из базы (например, "как настроить роутер Mikrotik", "напиши письмо заказчику") — верни строго одно слово: NONE.
5. Формат ответа: ТОЛЬКО чистый SQL запрос в одну строку или блок. Без пояснений, без markdown-кавычек, без точки с запятой.`;

  try {
    const completion = await aiClient.chat.completions.create({
      model: getSqlAiConfig().model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: q }
      ],
      temperature: 0.0,
      max_tokens: 300
    });

    const rawSql = (completion.choices[0]?.message?.content || '').trim();
    if (!rawSql || rawSql.toUpperCase() === 'NONE') {
      return null;
    }

    const validation = validateAiSql(rawSql);
    if (!validation.valid) {
      if (validation.isNone) return null;
      console.warn('[AI SQL Validation Warning]:', validation.error, '| Raw:', rawSql);
      return null;
    }

    const execResult = await executeAiSql(validation.sql);
    if (!execResult.success) {
      return `=== ОШИБКА ЗАПРОСА К БАЗЕ ДАННЫХ ===\nЗапрос: ${validation.sql}\nОшибка: ${execResult.error}`;
    }

    const rows = execResult.rows;
    if (rows.length === 0) {
      return `=== РЕЗУЛЬТАТ ЗАПРОСА К БАЗЕ ДАННЫХ ===
Запрос: ${validation.sql}
По данному запросу в системе Stockeasy найдено ровно 0 записей (данные отсутствуют).
ИНСТРУКЦИЯ ДЛЯ ОТВЕТА: Четко ответь пользователю, что по его запросу в базе данных числится 0 записей. Не говори, что не хватает информации, прямо назови точный результат: 0.`;
    }

    return `=== АКТУАЛЬНЫЕ ДАННЫЕ ИЗ БАЗЫ ДАННЫХ STOCKEASY (SQL) ===
Запрос к витрине: ${validation.sql}
Найдено записей: ${rows.length}
Данные:
${JSON.stringify(rows, null, 2)}
ИНСТРУКЦИЯ ДЛЯ ОТВЕТА: Опирайся на приведенные выше точные данные из базы данных. Ответь кратко, понятно и по-русски, с указанием конкретных имен, цифр и статусов. Номера заявок указывай в квадратных скобках (например [#1234]).`;
  } catch (err) {
    console.error('[AI SQL Context Generation Error]:', err.message);
    return null;
  }
}
