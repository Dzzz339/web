# PROJECT_CONTEXT.md — Архитектурный контекст и системная спецификация StockEasy

> **Назначение документа:** данный документ является полным, исчерпывающим и эталонным источником архитектурного контекста проекта StockEasy для внешнего AI-архитектора и ведущих разработчиков. Все данные, схемы, пути к файлам, модели, статусы, роли и эндпоинты в документе строго соответствуют реальному исходному коду репозитория (ветка `dev`).

---

## 1. Обзор и технологический стек

### 1.1. Назначение системы
**StockEasy** — специализированная отраслевая ERP/CRM и операционно-учетная система для генподрядных и субподрядных организаций в сфере телекоммуникаций, монтажа структурированных кабельных систем (СКС, ЛВС, ВОЛС), систем видеонаблюдения, СКУД и строительно-монтажных работ (СМР).

Система автоматизирует сквозной производственный и финансовый цикл:
1. **Импорт и обработка заказов:** разбор выгрузок порталов заказчиков (ПАО «Сбербанк», Социальный фонд РФ / ОСФР, ПАО «Ростелеком» и др.), распознавание PDF-сканов нарядов через OCR и LLM.
2. **Контрактование:** реестр генеральных контрактов заказчиков, дополнительных соглашений (ДС), лотов и региональных тарифов; справочник собственных юридических лиц группы («Собственные»: ООО «Кабельные Системы», ООО «К10», ООО «Ультима»).
3. **Субподрядный контур:** назначение 1..N субподрядчиков на один заказ, выбор рамочных договоров субподряда, применение дифференцированных прайс-листов (до/более 3 портов, километраж, суточные), авторасчет стоимости работ и генерация «Приложения № 2 (Заявка к договору субподряда)».
4. **Снабжение и ТМЦ:** спецификации материалов (план по типовику vs факт монтажников), складские остатки (центральные, региональные, склады подрядчиков), партии отгрузок, путевые листы, доверенности по форме М-2, акты расхода материалов.
5. **Полевые работы и СМР:** ведение кабельных журналов (КЖ) и портов, чек-листы входного контроля и обследования объектов, фотоотчеты, фиксация выездов (маршруты/марши).
6. **Исполнительная документация (ИД):** камеральная подготовка альбомов ИД по ГОСТ, генерация структурных схем и паспортов, модерация ИД, отклонение с листом замечаний, выгрузка сводных PDF/XLSX.
7. **Финансы и закрытие:** взаиморасчеты с подрядчиками (авансы, постоплаты, счета), акты КС-2/КС-3 для заказчиков, контроль дебиторской задолженности.

---

### 1.2. Полный технологический стек

#### Backend (Основной сервис)
- **Платформа и рантайм:** Node.js (v18.x / v20.x), стандарт ES Modules (`"type": "module"`).
- **HTTP-фреймворк:** Express 4.18.2.
- **База данных:** PostgreSQL 16 (драйвер `pg` 8.20.0). Пул соединений `pg.Pool`.
- **Реальное время (WebSockets):** `socket.io` 4.8.3 (чаты по задачам, общий чат, системные алерты).
- **Аутентификация и безопасность:** `jsonwebtoken` 9.0.3 (JWT HS256), `bcryptjs` 3.0.3 (хэширование паролей, salt rounds 10), `cors` 2.8.5, строгие заголовки CSP/HSTS/Nosniff.
- **Сжатие трафика:** `compression` 1.8.2 (GZIP-сжатие JSON-ответов с исключением для SSE-стримов).
- **Файловый менеджмент:** `multer` 2.1.1 (обработка `multipart/form-data`, валидация MIME/расширений, защита от path traversal и mojibake UTF-8).
- **Генерация документов:**
  - `docx` 9.7.1 — программная сборка файлов Microsoft Word (.docx) по ГОСТам;
  - `xlsx` 0.18.5 (SheetJS) — генерация и разбор таблиц Excel (.xlsx, .xlsm);
  - `puppeteer-core` 25.11.0 — headless-рендеринг альбомов ИД и сертификатов в PDF через системный Chromium / Microsoft Edge.
- **Интеграция с LLM:** `openai` 7.8.0 (клиент для облачного DeepSeek API `deepseek-chat` и совместимых моделей).

#### AI-Service (Микросервис распознавания PDF/OCR)
- **Платформа:** Python 3.12.
- **Фреймворк:** FastAPI + Uvicorn (стандарт ASGI).
- **Парсинг и OCR:**
  - `pymupdf` (fitz) — извлечение текста, векторизация и растеризация страниц (Zoom 2.5x Grayscale);
  - `easyocr` — оптическое распознавание русско-английского текста на сканах без текстового слоя;
  - `numpy`, `requests`, `python-multipart`.
- **LLM-бэкенд:** локальный Ollama (`qwen2.5:7b`) или облачный DeepSeek API (JSON mode).

#### Frontend
- **Архитектура:** Чистый модульный Vanilla JavaScript (ES6+), без SPA-фреймворков (без React/Vue/Angular), без сборщиков (no Webpack/Vite). Загрузка через версионированные `<script src="...">` теги в `index.html`.
- **Стилизация:** Кастомный CSS3 (`public/css/style.css`), адаптивная верстка (десктоп, планшет, мобильный), шрифт Golos Text.
- **Векторная графика:** Встроенные монохромные SVG-иконки (стиль Lucide / Feather).
- **Работа с таблицами:** Интегрированная библиотека `xlsx.full.min.js`.
- **Редактор схем:** Кастомный векторный редактор на HTML5 Canvas (`public/js/schemeEditor.js`).
- **Автономность и устойчивость:** `public/js/offline.js` (кэширование IndexedDB, очередь неотправленных запросов `outbox`, автосинхронизация при восстановлении сети).

#### Инфраструктура и DevOps
- **Контейнеризация:** Docker, `docker-compose.yml` (сервисы: `web`, `ai`, `db`, `caddy`, `watchtower`).
- **Веб-сервер / Reverse Proxy:** Caddy 2 (`caddy:2-alpine`) с автоматическим получением Let's Encrypt SSL.
- **Автообновление:** Containrrr Watchtower (мониторинг обновлений образов с интервалом 60 секунд).
- **CI/CD:** GitHub Actions (`.github/workflows/deploy.yml` — сборка Docker-образа при push в ветку `dev` и публикация в GitHub Packages Container Registry `ghcr.io/dzzz339/web:latest`).

---

## 2. Структура проекта

```
stockeasy_local/
├── .env.example                     # Образец переменных окружения для production и разработки
├── AGENTS.md                        # Канонические правила и ограничения разработки Kimi Work
├── Caddyfile                        # Конфигурация веб-сервера Caddy (HTTPS, проксирование 3000/8000)
├── docker-compose.yml               # Описание мультиконтейнерного окружения (web, ai, db, caddy, watchtower)
├── Dockerfile                       # Инструкция сборки production-образа веб-приложения Node.js
├── index.html                       # Главный одностраничный каркас приложения (Single Page Interface)
├── package.json                     # Зависимости, скрипты запуска Node.js (type: module)
├── PROJECT_CONTEXT.md               # Данный файл архитектурной спецификации системы
├── xlsx.full.min.js                 # Локальная минифицированная библиотека SheetJS для браузера
│
├── ai-service/                      # Python микросервис OCR и предварительного анализа документов
│   ├── Dockerfile                   # Контейнеризация FastAPI + PyMuPDF + EasyOCR
│   ├── main.py                      # FastAPI приложение: эндпоинт POST /parse-pdf (стриминг логов + JSON)
│   └── requirements.txt             # Python-зависимости (fastapi, uvicorn, pymupdf, easyocr, requests)
│
├── docs/                            # Проектная документация и согласованные регламенты
│   ├── DATA_FLOW_MAP.md             # Детальная карта потоков данных и жизненного цикла объектов
│   ├── KIMI_WORK_PLAN.md            # Основной план доработок и реестр требований заказчика
│   └── KIMI_WORK_STATE.md           # Актуальное состояние задач, коммитов и выполненных проверок
│
├── public/                          # Клиентская часть приложения (статические ассеты и логика)
│   ├── css/
│   │   └── style.css                # Глобальная таблица стилей, темы, карточки, таблицы, анимации
│   └── js/                          # Модули JavaScript (Vanilla ES6)
│       ├── api.js                   # HTTP-клиент (fetch обертка, ре-аутентификация, перехват ошибок)
│       ├── app.js                   # Точка входа SPA, роутер go(), рендер навигации и сайдбара
│       ├── documentEditor.js        # Визуальный HTML/WYSIWYG-редактор документов перед печатью
│       ├── helpers.js               # Форматирование денег/дат, валидаторы, экранирование HTML, бейджи
│       ├── hints.js                 # Контекстные подсказки и справка к полям интерфейса
│       ├── idModeration.js          # Модуль модерации исполнительной документации и превью PDF
│       ├── offline.js               # Движок оффлайн-работы, IndexedDB кэш и очередь outbox
│       ├── schemeEditor.js          # Интерактивный Canvas-редактор схем расположения рабочих мест
│       ├── state.js                 # Глобальный реактивный объект состояния S, иконки, справочники
│       ├── subcontractWizard.js     # Пошаговый мастер назначения субподрядчика и условий оплаты
│       ├── windowManager.js         # Менеджер плавающих окон, диалогов и модалок
│       └── pages/                   # Модули экранов/разделов интерфейса
│           ├── card.js              # Детальная карточка объекта/заявки (10+ вкладок, СМР, ТМЦ, КЖ)
│           ├── chat.js              # Экран мессенджера (комнаты по задачам, общий чат, вложения)
│           ├── contractors.js       # Справочник контрагентов, специалистов и доверенностей М-2
│           ├── contracts.js         # Реестр генеральных контрактов заказчиков и допсоглашений
│           ├── dashboard.js         # Аналитические дашборды, сводки по регионам и статусам
│           ├── data.js              # Экран импорта Excel-файлов, пакетная загрузка и аудит
│           ├── help.js              # Встроенная пользовательская документация и регламенты
│           ├── kanban.js            # Канбан-доска заявок с группировкой по этапам процесса
│           ├── logs.js              # Просмотр системных событий и аудита изменений
│           ├── marches.js           # Планирование выездов бригад (маршруты, расчет расстояний)
│           ├── profile.js           # Личный кабинет пользователя, смена пароля и аватара
│           ├── subcontracts.js      # Реестр договоров субподряда, собственных юрлиц и прайсов
│           ├── supply.js            # Снабжение, склады, остатки ТМЦ, партии отгрузок и перемещения
│           ├── tasks.js             # Главный реестр заявок (таблица, фильтры, режим «👷 Подряд»)
│           ├── templates.js         # Редактор системных шаблонов печатных форм документов
│           └── users.js             # Управление пользователями, ролями и доступами
│
├── server/                          # Серверная часть приложения (Node.js Express)
│   ├── index.js                     # Главная точка входа: Express, WebSockets, middleware, запуск
│   ├── config/                      # Конфигурационные файлы и схемы
│   │   ├── db.js                    # Пул PostgreSQL, автомиграция таблиц, колонок и индексов
│   │   ├── loadEnv.js               # Загрузка переменных окружения из .env
│   │   ├── processes.js             # Декларативная карта 11 бизнес-процессов и 13 макро-статусов
│   │   └── roles.js                 # Справочник 8 системных ролей и права доступа (RBAC)
│   ├── middleware/                  # Промежуточные обработчики запросов
│   │   ├── auth.js                  # Валидация JWT токенов (Bearer, Cookie, Query) и проверка ролей
│   │   └── upload.js                # Конфигурация Multer (директории, лимиты, белые списки файлов)
│   ├── routes/                      # Контроллеры и REST API эндпоинты
│   │   ├── admin.js                 # Системное администрирование, healthcheck, резервные копии БД
│   │   ├── ai.js                    # Проксирование запросов к LLM (чат-ассистент, аналитика)
│   │   ├── analytics.js             # Аналитические срезы, статистика, импорт сырых строк
│   │   ├── auth.js                  # Авторизация (POST /login), профиль пользователя
│   │   ├── automation.js            # Вебхуки автоматизации и отправка уведомлений
│   │   ├── chats.js                 # REST API комнат, сообщений и участников чатов
│   │   ├── contractors.js           # CRUD контрагентов, специалистов, DaData подсказки
│   │   ├── contracts.js             # CRUD генеральных договоров, ДС, вложений и привязки задач
│   │   ├── directories.js           # Общие системные классификаторы и справочники
│   │   ├── documents.js             # Генерация DOCX/PDF, версионирование, шаблоны документов
│   │   ├── marches.js               # Маршруты выездов (марши), расчет километража
│   │   ├── notifications.js         # Личные уведомления пользователей
│   │   ├── preview.js               # Превью сгенерированных документов и таблиц
│   │   ├── subcontractDms.js        # Собственные юрлица, рамочные договоры подряда, прайсы
│   │   ├── subcontracts.js          # Назначение субподрядов на задачи, фотоотчеты, порты
│   │   ├── supply.js                # Склады, ТМЦ, остатки, движения, накладные, партии отгрузок
│   │   ├── tasks.js                 # Ядро заявок: CRUD, смена статусов, КЖ, порты, чеклисты
│   │   └── users.js                 # Управление учетными записями пользователей системы
│   ├── scripts/                     # Утилиты миграций, сидирования и нормализации данных
│   │   ├── backup_db.js             # Скрипт создания SQL-дампа базы данных
│   │   ├── migrate_contract_agreements.js # Миграция региональных ДС из JSON в таблицу
│   │   ├── seed_document_templates.js     # Начальное наполнение HTML-шаблонов документов
│   │   └── sync_task_subcontracts.js      # Синхронизация назначений субподряда из raw_data
│   ├── services/                    # Доменная бизнес-логика и вспомогательные сервисы
│   │   ├── aiFacade.js              # Единый фасад обращения к LLM и микросервису AI
│   │   ├── aiSqlService.js          # Безопасный генератор SQL-отчетов через LLM
│   │   ├── cableJournalExcelGenerator.js  # Сборка кабельного журнала в Excel (.xlsx)
│   │   ├── cityCoordinates.js       # Офлайн-база геокоординат городов РФ
│   │   ├── contractsImporter.js     # Парсер и импортер реестра контрактов из Excel
│   │   ├── dadata.js                # Интеграция с DaData API (проверка ИНН, банков, адресов)
│   │   ├── directoriesImporter.js   # Импорт реестра доверенностей и специалистов
│   │   ├── documentContext.js       # Сборка полного контекста реквизитов для генерации документов
│   │   ├── docxGenerator.js         # Построение DOCX через библиотеку docx (таблицы, стили)
│   │   ├── docxPreview.js           # Рендеринг DOCX в HTML для предпросмотра в браузере
│   │   ├── geoWorker.js             # Фоновый воркер геокодирования адресов задач
│   │   ├── helpers.js               # Серверные мапперы строк БД в camelCase объекты
│   │   ├── htmlDocxConverter.js     # Конвертер отредактированного HTML в бинарный DOCX
│   │   ├── idExcelGenerator.js      # Генератор исполнительной документации в Excel
│   │   ├── idPdfGenerator.js        # Headless сборка многостраничного альбома ИД в PDF
│   │   ├── materialSpecExcelGenerator.js # Экспорт спецификации материалов заявки в Excel
│   │   ├── materialSpecParser.js    # Импорт спецификаций ТМЦ из файлов заказчика
│   │   ├── notifications.js         # Сервис создания и рассылки системных нотификаций
│   │   ├── pipeline.js              # Конвейерная обработка стадий исполнения заявки
│   │   ├── seafileService.js        # Интеграция с корпоративным облаком Seafile
│   │   └── subcontractDmsService.js # Логика тарификации СМР, прайс-листов и договоров подряда
│   ├── sockets/                     # Модули WebSockets
│   │   └── chat.js                  # Обработка событий Socket.io (сообщения, статусы, комнаты)
│   └── templates/                   # Бинарные шаблоны
│       └── id_shablon_ultima.xlsx   # Эталонный Excel-шаблон альбома ИД
│
└── uploads/                         # Локальное файловое хранилище (в .gitignore)
    ├── archive/                     # Архивные выгрузки
    ├── documents/                   # Сгенерированные акты, заявки, письма, альбомы ИД
    └── templates/                   # Пользовательские шаблоны
```

---

## 3. Модель данных (PostgreSQL)

Схема базы данных создается и эволюционирует идемпотентно через `initDB()` в `server/config/db.js` и `initSubcontractDms()` в `server/services/subcontractDmsService.js` (с использованием `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` и `CREATE INDEX IF NOT EXISTS`).

### 3.1. Исчерпывающий перечень таблиц БД

#### 1. Системные пользователи и доступы
- **`users`** — учетные записи сотрудников и представителей подрядчиков.
  - Поля: `id` (SERIAL PK), `username` (TEXT UNIQUE NOT NULL), `password_hash` (TEXT NOT NULL), `role` (TEXT NOT NULL DEFAULT 'worker'), `full_name` (TEXT), `email` (TEXT), `phone` (TEXT), `avatar_url` (TEXT), `passport_series_number` (TEXT), `passport_issued_by` (TEXT), `passport_issue_date` (DATE), `passport_code` (TEXT), `passport_scan_url` (TEXT), `assigned_regions` (TEXT), `contractor_id` (INTEGER FK -> `contractors.id`), `specialist_id` (INTEGER FK -> `specialists.id`), `created_at` (TIMESTAMPTZ).
  - Индексы: `idx_users_username`, `idx_users_contractor_id`, `idx_users_specialist_id`.

#### 2. Контрагенты, собственные юрлица и монтажники
- **`own_companies`** — собственные юридические лица холдинга/генподрядчика («Собственные»).
  - Поля: `id` (SERIAL PK), `code` (TEXT UNIQUE NOT NULL, e.g. 'KS', 'K10', 'ULTIMA'), `name_short` (TEXT NOT NULL), `name_full` (TEXT NOT NULL), `inn` (TEXT NOT NULL), `kpp` (TEXT), `ogrn` (TEXT), `director` (TEXT NOT NULL), `director_title` (TEXT DEFAULT 'Директор'), `address_legal` (TEXT NOT NULL), `address_postal` (TEXT), `phone` (TEXT), `email` (TEXT), `bank_name` (TEXT), `bik` (TEXT), `account_pay` (TEXT), `account_corr` (TEXT), `vat_mode` (TEXT DEFAULT 'with_vat'), `vat_rate` (NUMERIC(5,2) DEFAULT 0), `tax_system` (VARCHAR(64) DEFAULT 'УСН'), `is_default` (BOOLEAN DEFAULT false), `city` (TEXT), `sro_info` (TEXT), `created_at`, `updated_at`.
- **`contractors`** — внешние и внутренние организации (субподрядчики, заказчики, поставщики, транспортные компании).
  - Поля: `id` (SERIAL PK), `inn` (TEXT), `kpp` (TEXT), `ogrn` (TEXT), `name_short` (TEXT NOT NULL), `name_full` (TEXT), `legal_form` (TEXT), `type` (TEXT DEFAULT 'subcontractor' — enums см. ниже), `is_own` (BOOLEAN DEFAULT false), `own_company_id` (INTEGER FK -> `own_companies.id`), `status` (TEXT DEFAULT 'active'), `address_legal` (TEXT), `address_postal` (TEXT), `director` (TEXT), `signer_name` (TEXT), `signer_position` (TEXT DEFAULT 'Директор'), `acting_basis` (TEXT DEFAULT 'Устава'), `bank_name` (TEXT), `bik` (TEXT), `account_corr` (TEXT), `account_pay` (TEXT), `phone` (TEXT), `email` (TEXT), `contract_number` (TEXT), `contract_date` (DATE), `curator_name` (TEXT), `curator_phone` (TEXT), `curator_email` (TEXT), `comment` (TEXT), `tax_system` (TEXT DEFAULT 'usn'), `created_at`, `updated_at`.
  - Индексы: `idx_contractors_inn`, `idx_contractors_name`, `idx_contractors_type`, `idx_contractors_is_own`.
- **`specialists`** — физические лица (монтажники, инженеры, руководители бригад).
  - Поля: `id` (SERIAL PK), `full_name` (TEXT NOT NULL), `phone` (TEXT), `passport_series_number` (TEXT), `passport_issued_by` (TEXT), `passport_issue_date` (TEXT), `passport_code` (TEXT), `passport_raw` (TEXT), `organization` (TEXT DEFAULT 'ООО "Ультима"'), `position` (TEXT DEFAULT 'Монтажник СКС'), `employment_type` (TEXT DEFAULT 'subcontractor_worker'), `acting_basis` (TEXT), `auto_number` (TEXT), `contractor_id` (INTEGER FK -> `contractors.id`), `user_id` (INTEGER FK -> `users.id`), `created_at`.
  - Индексы: `idx_specialists_name`, `idx_specialists_contractor`, `idx_specialists_user_id`, `idx_specialists_employment`.

#### 3. Генеральные договоры с Заказчиками
- **`contracts`** — генеральные рамочные договоры с клиентами (Сбербанк, ОСФР, Ростелеком).
  - Поля: `id` (SERIAL PK), `internal_number` (TEXT), `contract_number` (TEXT), `contract_date` (DATE), `contract_type_summary` (TEXT DEFAULT 'СМР / СКС и ЛВС'), `customer_name` (TEXT), `customer_id` (INTEGER FK -> `contractors.id`), `our_entity_region` (TEXT), `our_entity_name` (TEXT), `own_company_id` (INTEGER FK -> `own_companies.id`), `delivery_place` (TEXT), `subject` (TEXT), `terms_text` (TEXT DEFAULT ''), `zakupki_url` (TEXT), `deadline_raw` (TEXT), `deadline_date` (DATE), `payment_terms` (TEXT), `security_amount` (NUMERIC DEFAULT 0), `security_condition` (TEXT), `discount_percent` (NUMERIC DEFAULT 0), `amount` (NUMERIC DEFAULT 0), `platform` (TEXT), `cloud_url` (TEXT), `contacts_raw` (TEXT), `status` (TEXT DEFAULT 'active'), `lots` (JSONB DEFAULT '[]'), `manager_id` (INTEGER FK -> `users.id`), `manager_name` (TEXT), `checklist` (JSONB DEFAULT '{}'), `closing_priority` (TEXT DEFAULT 'P3'), `closing_docs_plan_date` (DATE), `contract_law_type` (TEXT DEFAULT '223-ФЗ'), `payments` (JSONB DEFAULT '[]'), `penalties` (JSONB), `purchase_id` (TEXT), `raw_data` (JSONB), `created_at`, `updated_at`.
  - Индексы: `idx_contracts_internal_number`, `idx_contracts_contract_number`, `idx_contracts_customer_id`, `idx_contracts_status`, `idx_contracts_own_company_id`, `idx_contracts_manager_id`.
- **`contract_attachments`** — файлы приложений к договорам.
  - Поля: `id` (SERIAL PK), `contract_id` (INTEGER FK -> `contracts.id` ON DELETE CASCADE), `file_path` (TEXT NOT NULL), `original_name` (TEXT NOT NULL), `mime_type` (TEXT), `size_bytes` (INTEGER), `uploaded_by` (INTEGER FK -> `users.id`), `uploader_name` (TEXT), `comment` (TEXT), `created_at`.
- **`contract_agreements`** — региональные дополнительные соглашения (ДС) и лоты к гендоговорам.
  - Поля: `id` (SERIAL PK), `contract_id` (INTEGER FK -> `contracts.id` ON DELETE CASCADE), `agreement_number` (INTEGER DEFAULT 1), `agreement_code` (TEXT), `external_number` (TEXT), `agreement_date` (DATE), `deadline` (DATE), `region` (TEXT NOT NULL), `city` (TEXT), `price_unit` (NUMERIC DEFAULT 0), `price_list` (JSONB DEFAULT '[]'), `amount` (NUMERIC DEFAULT 0), `status` (TEXT DEFAULT 'active'), `comment` (TEXT), `geo_lat` (NUMERIC(10,6)), `geo_lon` (NUMERIC(10,6)), `created_at`, `updated_at`.
  - Индексы: `idx_contract_agreements_contract_id`, `idx_contract_agreements_region`, `idx_contract_agreements_ext_num`.

#### 4. Договоры субподряда и прайс-листы (Subcontract DMS)
- **`contractor_contracts`** — рамочные договоры между собственным юрлицом и субподрядчиком.
  - Поля: `id` (SERIAL PK), `contractor_id` (INTEGER FK -> `contractors.id` ON DELETE CASCADE), `own_company_id` (INTEGER FK -> `own_companies.id`), `contract_number` (TEXT NOT NULL), `contract_date` (DATE NOT NULL), `title` (TEXT), `customer_tag` (TEXT), `subject` (TEXT), `territory` (TEXT), `valid_from` (DATE), `valid_to` (DATE), `status` (TEXT DEFAULT 'active'), `scan_url` (TEXT), `contract_essence` (TEXT DEFAULT 'subcontract'), `parent_contract_id` (INTEGER FK -> `contracts.id`), `mirror_percent` (NUMERIC(5,2)), `appendix_type` (TEXT DEFAULT 'tariff'), `appendix_details` (TEXT), `terms_json` (JSONB DEFAULT '{}'), `created_at`, `updated_at`.
- **`contractor_price_lists`** — протоколы согласования цен (Приложения № 1 к договорам субподряда).
  - Поля: `id` (SERIAL PK), `contract_id` (INTEGER FK -> `contractor_contracts.id` ON DELETE CASCADE), `contractor_id` (INTEGER FK -> `contractors.id`), `name` (TEXT NOT NULL), `customer_tag` (TEXT), `region` (TEXT), `is_active` (BOOLEAN DEFAULT true), `is_default` (BOOLEAN DEFAULT false), `created_at`, `updated_at`.
- **`price_list_items`** — расценки на виды работ со ступенчатой шкалой объемов.
  - Поля: `id` (SERIAL PK), `price_list_id` (INTEGER FK -> `contractor_price_lists.id` ON DELETE CASCADE), `work_code` (TEXT), `work_name` (TEXT NOT NULL), `unit` (TEXT DEFAULT 'шт'), `price_tier_1` (NUMERIC DEFAULT 0 — до порога), `price_tier_2` (NUMERIC DEFAULT 0 — свыше порога), `tier_threshold` (NUMERIC DEFAULT 3), `is_variable_cost` (BOOLEAN DEFAULT false — км, суточные), `comment` (TEXT), `sort_order` (INTEGER DEFAULT 0), `created_at`.

#### 5. Ядро заявок и производственных задач
- **`tasks`** — ключевая сущность заказа/заявки на объекте.
  - Поля:
    - Идентификаторы и связи: `id` (TEXT PK, e.g. 'СИБ-8288-18'), `customer` (TEXT), `customer_id` (INTEGER FK -> `contractors.id`), `contract_id` (INTEGER FK -> `contracts.id`), `contract_lot` (INTEGER), `contract_agreement_id` (INTEGER FK -> `contract_agreements.id`), `own_company_id` (INTEGER FK -> `own_companies.id`), `manager_id` (INTEGER FK -> `users.id`), `designer_id` (INTEGER FK -> `users.id`), `contractor_id` (INTEGER FK -> `contractors.id`), `import_batch_id` (INTEGER FK -> `import_batches.id`);
    - Адрес и локация: `sheet` (TEXT), `region` (TEXT), `address` (TEXT), `clean_address` (TEXT), `tip_obj` (TEXT), `gosb` (TEXT), `vsp` (TEXT), `geo_lat` (TEXT), `geo_lon` (TEXT), `distance_km` (NUMERIC), `real_distance_km` (NUMERIC), `km_rate` (NUMERIC);
    - Объемы и сроки: `work_type` (TEXT), `in_order` (INTEGER DEFAULT 0), `fact` (INTEGER DEFAULT 0), `date_zayavki` (DATE), `deadline` (DATE), `date_vnesen` (DATE), `data_vyhoda` (DATE), `smr_actual_end_date` (DATE), `stage_due` (TIMESTAMPTZ), `overdue_days` (INTEGER DEFAULT 0), `overdue_reason` (TEXT);
    - Финансы заказчика: `price_per_unit` (NUMERIC), `amount` (NUMERIC), `tmc` (NUMERIC), `extras` (NUMERIC);
    - Ответственные лица: `manager` (TEXT), `contact` (TEXT), `contractor` (TEXT — строковое имя главного подрядчика), `assignee` (TEXT), `controller` (TEXT);
    - Статусы жизненного цикла: `status` (TEXT DEFAULT 'progress'), `stage` (TEXT), `stage_num` (INTEGER DEFAULT 0), `macro_status` (TEXT DEFAULT 'new'), `active_processes` (JSONB DEFAULT '["0"]'), `priority` (TEXT DEFAULT 'low'), `archived` (BOOLEAN DEFAULT false), `version` (INTEGER DEFAULT 0);
    - Статусы параллельных направлений: `status_smr` (TEXT DEFAULT 'pending'), `status_supply` (TEXT DEFAULT 'none'), `status_id` (TEXT DEFAULT 'pending'), `status_acts` (TEXT DEFAULT 'pending'), `status_payment_sub` (TEXT DEFAULT 'pending'), `status_payment_customer` (TEXT DEFAULT 'pending'), `id_moderation_status` (TEXT DEFAULT 'pending'), `id_moderation_notes` (TEXT);
    - Логистика и ссылки: `supply_tk` (TEXT), `supply_track` (TEXT), `supply_date` (DATE), `tech_link` (TEXT), `materials_link` (TEXT), `id_link` (TEXT), `edo_number` (TEXT), `invoice_info` (TEXT), `supplier_order_signed` (BOOLEAN), `supplier_id_uploaded` (BOOLEAN);
    - Данные и аудит: `history` (JSONB DEFAULT '[]'), `raw_data` (JSONB DEFAULT '{}'), `excel_comment` (TEXT), `comment` (TEXT), `created_at`, `updated_at`.
  - Индексы: `idx_tasks_region`, `idx_tasks_status`, `idx_tasks_macro_status`, `idx_tasks_status_smr`, `idx_tasks_status_supply`, `idx_tasks_status_id`, `idx_tasks_customer`, `idx_tasks_contract_id`, `idx_tasks_manager_id`, `idx_tasks_designer_id`, `idx_tasks_archived`.

#### 6. Субподряды, спецификации и кабельный журнал
- **`task_subcontracts`** — назначенные на заявку исполнители (связь 1 задача -> N субподрядов).
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `contractor_id` (INTEGER FK -> `contractors.id`), `contractor_name` (TEXT), `contractor_inn` (TEXT), `own_company_id` (INTEGER FK -> `own_companies.id`), `contractor_contract_id` (INTEGER FK -> `contractor_contracts.id`), `price_list_id` (INTEGER FK -> `contractor_price_lists.id`), `work_type` (TEXT NOT NULL), `status` (TEXT NOT NULL DEFAULT 'assigned'), `ports_count` (INTEGER DEFAULT 0), `price_agreed` (NUMERIC DEFAULT 0), `distance_km` (NUMERIC DEFAULT 0), `calculation_details` (JSONB DEFAULT '{}'), `order_locked` (BOOLEAN DEFAULT false), `assigned_date` (DATE), `deadline` (DATE), `date_start` (DATE), `date_finish` (DATE), `specialist_id` (INTEGER FK -> `specialists.id`), `installer_fio` (TEXT), `installer_phone` (TEXT), `installer_passport` (TEXT), `auto_number` (TEXT), `tmc_issued` (JSONB DEFAULT '[]'), `report_photos` (JSONB DEFAULT '[]'), `cable_journal` (TEXT), `comment` (TEXT), `created_at`, `updated_at`.
  - Индексы: `idx_task_subcontracts_task_id`, `idx_task_subcontracts_contractor_id`, `idx_task_subcontracts_status`.
- **`task_items`** — спецификация работ и услуг заявки (СМР, ПНР, демонтаж, допработы).
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `work_type` (TEXT NOT NULL), `quantity` (NUMERIC DEFAULT 1), `unit` (TEXT DEFAULT 'шт.'), `price_customer` (NUMERIC DEFAULT 0), `amount_customer` (NUMERIC DEFAULT 0), `contractor_id` (INTEGER FK -> `contractors.id`), `contractor_name` (TEXT), `price_contractor` (NUMERIC DEFAULT 0), `amount_contractor` (NUMERIC DEFAULT 0), `distance_km` (NUMERIC DEFAULT 0), `status` (TEXT DEFAULT 'pending'), `article` (TEXT), `article_plan` (TEXT), `article_fact` (TEXT), `supplier` (TEXT), `supplier_contractor_id` (INTEGER FK -> `contractors.id`), `shipment_date` (DATE), `shipment_method` (TEXT), `manufacturer` (TEXT), `source` (TEXT), `demand_name` (TEXT), `sort_order` (NUMERIC), `pos_label` (TEXT), `parent_item_id` (INTEGER FK -> `task_items.id`), `material_id` (INTEGER FK -> `materials.id`), `comment` (TEXT), `created_at`, `updated_at`.
  - Индексы: `idx_task_items_task_id`, `idx_task_items_contractor_id`, `idx_task_items_supplier_contractor`, `idx_task_items_sort_order`.
- **`task_ports`** — кабельный журнал портов СКС.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `port_number` (TEXT), `patch_panel` (TEXT), `room` (TEXT), `marking` (TEXT), `cable_length` (NUMERIC), `cabinet` (TEXT), `unit` (TEXT), `crimping` (TEXT), `testing_status` (TEXT), `building` (TEXT), `floor` (TEXT), `cable_mark` (TEXT), `outlet_marking` (TEXT), `notes` (TEXT), `created_at`.
  - Индексы: `idx_task_ports_task_id`.
- **`task_checklists`** — результаты предмонтажного обследования и чек-листы объекта.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `inspection_date` (DATE), `zno_number` (TEXT), `address` (TEXT), `room_name` (TEXT), `inspector_name` (TEXT), `sbs_contact` (TEXT), `work_type` (TEXT), `ports_install_qty` (INTEGER), `ports_relocate_qty` (INTEGER), `ports_dismantle_qty` (INTEGER), `ports_restore_qty` (INTEGER), `mount_surface` (TEXT), `has_floor_hatches` (BOOLEAN), `ceiling_height_mm` (INTEGER), `has_trunking` (BOOLEAN), `trunking_install_needed` (BOOLEAN), `trunking_install_meters` (NUMERIC), `electric_sockets_ready` (BOOLEAN), `has_server_room` (BOOLEAN), `has_telecom_rack` (BOOLEAN), `patch_panel_install_needed` (BOOLEAN), `notes` (TEXT), `raw_checklist_data` (JSONB), `created_by` (INTEGER FK -> `users.id`), `created_at`, `updated_at`.
  - Индексы: `idx_task_checklists_task_id`, `idx_task_checklists_zno`.

#### 7. Складской учет, ТМЦ и отгрузки
- **`materials`** — справочник номенклатуры ТМЦ (кабели, модули, патч-панели, кабель-каналы).
  - Поля: `id` (SERIAL PK), `code` (TEXT UNIQUE NOT NULL), `name` (TEXT NOT NULL), `category` (TEXT), `unit` (TEXT NOT NULL DEFAULT 'шт'), `package_qty` (NUMERIC DEFAULT 1), `package_unit` (TEXT), `price_default` (NUMERIC DEFAULT 0), `min_stock_alert` (NUMERIC DEFAULT 0), `manufacturer` (TEXT), `is_active` (BOOLEAN DEFAULT true), `created_at`.
  - Индексы: `idx_materials_code`, `idx_materials_category`.
- **`warehouses`** — склады хранения ТМЦ.
  - Поля: `id` (SERIAL PK), `name` (TEXT NOT NULL), `type` (TEXT DEFAULT 'contractor' — 'central', 'regional', 'contractor', 'transit'), `contractor_id` (INTEGER FK -> `contractors.id` ON DELETE CASCADE), `region` (TEXT), `address` (TEXT), `is_active` (BOOLEAN DEFAULT true), `created_at`.
- **`stock_balances`** — текущие остатки ТМЦ на складах.
  - Поля: `id` (SERIAL PK), `warehouse_id` (INTEGER NOT NULL FK -> `warehouses.id` ON DELETE CASCADE), `material_id` (INTEGER NOT NULL FK -> `materials.id` ON DELETE CASCADE), `quantity` (NUMERIC DEFAULT 0), `reserved_qty` (NUMERIC DEFAULT 0), `in_transit_qty` (NUMERIC DEFAULT 0), `updated_at`, UNIQUE(`warehouse_id`, `material_id`).
- **`stock_movements`** — журнал перемещений и списаний ТМЦ.
  - Поля: `id` (SERIAL PK), `movement_type` (TEXT NOT NULL — 'receipt', 'transfer', 'task_consumption', 'return', 'adjustment'), `source_warehouse_id` (INTEGER FK -> `warehouses.id`), `target_warehouse_id` (INTEGER FK -> `warehouses.id`), `task_id` (TEXT FK -> `tasks.id`), `status` (TEXT NOT NULL DEFAULT 'completed'), `doc_number` (TEXT), `comment` (TEXT), `created_by` (INTEGER FK -> `users.id`), `confirmed_by` (INTEGER FK -> `users.id`), `created_at`, `confirmed_at`.
- **`stock_movement_items`** — строки документов движения ТМЦ.
  - Поля: `id` (SERIAL PK), `movement_id` (INTEGER NOT NULL FK -> `stock_movements.id` ON DELETE CASCADE), `material_id` (INTEGER NOT NULL FK -> `materials.id`), `quantity` (NUMERIC NOT NULL), `unit_price` (NUMERIC DEFAULT 0).
- **`task_materials`** — спецификация потребности и списания ТМЦ по конкретной заявке.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `material_id` (INTEGER FK -> `materials.id`), `task_item_id` (INTEGER FK -> `task_items.id`), `plan_qty` (NUMERIC), `fact_qty` (NUMERIC DEFAULT 0), `pos_num` (TEXT), `item_name` (TEXT), `model` (TEXT), `article` (TEXT), `unit` (TEXT), `price` (NUMERIC), `total_price` (NUMERIC), `mass_kg` (NUMERIC), `manufacturer` (TEXT), `supplier` (TEXT), `supplier_contractor_id` (INTEGER FK -> `contractors.id`), `shipment_method` (TEXT), `demand_name` (TEXT), `source` (TEXT DEFAULT 'template'), `is_written_off` (BOOLEAN DEFAULT false), `written_off_at` (TIMESTAMPTZ), `note` (TEXT).
  - Индексы: `idx_task_materials_task`, `idx_task_materials_mat`, `idx_task_materials_task_item_id`.
- **`suppliers`** — внешние вендоры и поставщики оборудования (ЭТМ, Русский Свет, ДКС).
  - Поля: `id` (SERIAL PK), `name` (TEXT NOT NULL), `contact` (TEXT), `phone` (TEXT), `email` (TEXT), `lead_time_days` (INTEGER DEFAULT 14), `min_order_amount` (NUMERIC DEFAULT 0), `is_active` (BOOLEAN DEFAULT true), `created_at`.
- **`purchase_orders`** — заказы на закупку оборудования поставщикам.
  - Поля: `id` (SERIAL PK), `order_number` (TEXT UNIQUE NOT NULL), `supplier_id` (INTEGER FK -> `suppliers.id`), `target_warehouse_id` (INTEGER FK -> `warehouses.id`), `status` (TEXT DEFAULT 'draft'), `total_amount` (NUMERIC DEFAULT 0), `order_date` (DATE), `expected_delivery_date` (DATE), `received_date` (DATE), `notes` (TEXT), `created_by` (INTEGER FK -> `users.id`), `created_at`, `updated_at`.
- **`purchase_order_items`** — товарные позиции заказа поставщику.
  - Поля: `id` (SERIAL PK), `purchase_order_id` (INTEGER NOT NULL FK -> `purchase_orders.id` ON DELETE CASCADE), `material_id` (INTEGER NOT NULL FK -> `materials.id`), `quantity` (NUMERIC NOT NULL), `package_units` (NUMERIC DEFAULT 1), `unit_price` (NUMERIC DEFAULT 0), `total_price` (NUMERIC DEFAULT 0).
- **`material_shipments`** — партии комплектации и отгрузок ТМЦ на объекты.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `shipment_number` (TEXT NOT NULL), `shipment_date` (DATE), `status` (TEXT NOT NULL DEFAULT 'draft' — 'draft', 'shipped', 'accepted', 'accepted_discrepancy', 'rejected'), `carrier` (TEXT), `waybill_number` (TEXT), `delivery_cost` (NUMERIC DEFAULT 0), `comment` (TEXT), `created_by` (INTEGER FK -> `users.id`), `shipped_by` (INTEGER FK -> `users.id`), `shipped_at` (TIMESTAMPTZ), `accepted_by` (INTEGER FK -> `users.id`), `accepted_at` (TIMESTAMPTZ), `acceptance_result` (TEXT), `acceptance_comment` (TEXT), `logist_accepted_by` (INTEGER FK -> `users.id`), `logist_accepted_at` (TIMESTAMPTZ), `updated_at`.
  - Индексы: `idx_material_shipments_task`, `idx_material_shipments_status`, `idx_material_shipments_date`.
- **`material_shipment_items`** — строки отгрузочной партии со слепком цен и наименований.
  - Поля: `id` (SERIAL PK), `shipment_id` (INTEGER NOT NULL FK -> `material_shipments.id` ON DELETE CASCADE), `task_item_id` (INTEGER FK -> `task_items.id`), `task_material_id` (INTEGER FK -> `task_materials.id`), `shipped_qty` (NUMERIC NOT NULL CHECK (shipped_qty > 0)), `accepted_qty` (NUMERIC), `fact_qty` (NUMERIC), `item_name_snapshot` (TEXT NOT NULL), `article_snapshot` (TEXT), `manufacturer_snapshot` (TEXT), `unit_snapshot` (TEXT DEFAULT 'шт.'), `source_snapshot` (TEXT), `supplier_snapshot` (TEXT), `supplier_contractor_id_snapshot` (INTEGER FK -> `contractors.id`), `price_snapshot` (NUMERIC DEFAULT 0), `discrepancy_reason` (TEXT), `created_at`.

#### 8. Документы, доверенности, замечания и счета
- **`task_documents`** — сформированные и зарегистрированные документы по заявкам и договорам.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT FK -> `tasks.id` ON DELETE CASCADE), `contract_id` (INTEGER FK -> `contracts.id`), `subcontract_id` (INTEGER FK -> `task_subcontracts.id`), `poa_id` (INTEGER FK -> `powers_of_attorney.id`), `doc_type` (TEXT NOT NULL), `doc_number` (TEXT), `doc_date` (DATE), `title` (TEXT NOT NULL), `file_url` (TEXT), `file_type` (TEXT DEFAULT 'docx'), `doc_format` (TEXT DEFAULT 'word'), `content_html` (TEXT), `content_json` (JSONB), `meta` (JSONB DEFAULT '{}'), `status` (TEXT DEFAULT 'generated'), `created_by` (INTEGER FK -> `users.id`), `created_at`, `updated_at`.
  - Индексы: `idx_task_docs_task_id`, `idx_task_docs_subcontract_id`, `idx_task_docs_contract_id`, `idx_task_docs_type`.
- **`document_templates`** — HTML-шаблоны документов с переменными подстановки.
  - Поля: `id` (SERIAL PK), `code` (TEXT UNIQUE NOT NULL), `name` (TEXT NOT NULL), `category` (TEXT NOT NULL), `doc_format` (TEXT DEFAULT 'word'), `description` (TEXT), `template_html` (TEXT NOT NULL), `default_meta` (JSONB), `is_system` (BOOLEAN DEFAULT false), `created_at`, `updated_at`.
- **`powers_of_attorney`** — журнал доверенностей (в т.ч. типовая форма № М-2).
  - Поля: `id` (SERIAL PK), `number` (TEXT NOT NULL), `issue_date` (DATE), `valid_until` (DATE), `person_name` (TEXT NOT NULL), `specialist_id` (INTEGER FK -> `specialists.id`), `contractor_id` (INTEGER FK -> `contractors.id`), `contractor_name` (TEXT), `organization` (TEXT), `status` (TEXT DEFAULT 'active'), `scan_url` (TEXT), `document_id` (INTEGER), `created_at`.
  - Индексы: `idx_poa_specialist`, `idx_poa_valid_until`, `idx_poa_contractor_id`.
- **`remarks`** — журнал замечаний и предписаний по объекту/заявке.
  - Поля: `id` (TEXT PK), `task_id` (TEXT NOT NULL FK -> `tasks.id` ON DELETE CASCADE), `body` (TEXT NOT NULL), `link` (TEXT), `created_by` (INTEGER NOT NULL FK -> `users.id`), `created_name` (TEXT NOT NULL), `created_at`, `resolved_at`, `resolved_by` (INTEGER FK -> `users.id`), `resolved_name` (TEXT), `resolution` (TEXT), `resolution_link` (TEXT).
- **`invoices`** — счета на оплату и закрывающие финансовые срезы.
  - Поля: `id` (SERIAL PK), `task_id` (TEXT FK -> `tasks.id` ON DELETE CASCADE), `doc_type` (TEXT DEFAULT 'invoice'), `version` (INTEGER DEFAULT 1), `status` (TEXT DEFAULT 'draft'), `amount` (NUMERIC), `snapshot` (JSONB), `issued_by` (INTEGER FK -> `users.id`), `issued_at` (TIMESTAMPTZ), `approved_at` (TIMESTAMPTZ), `created_at`.

#### 9. Маршруты, коммуникации и ИИ
- **`marches`** — маршрутные листы объезда объектов бригадами монтажников.
  - Поля: `id` (TEXT PK), `name` (TEXT NOT NULL), `base_city` (TEXT), `km_rate` (NUMERIC DEFAULT 70), `points` (JSONB DEFAULT '[]'), `params` (JSONB DEFAULT '{}'), `status` (TEXT DEFAULT 'draft'), `contractor_id` (INTEGER FK -> `contractors.id`), `contractor_name` (TEXT), `start_date` (DATE), `end_date` (DATE), `created_at`.
- **`chat_rooms`**, **`chat_members`**, **`chat_messages`** — встроенный защищенный корпоративный мессенджер.
  - `chat_rooms`: `id` (SERIAL PK), `name` (TEXT), `type` (TEXT DEFAULT 'direct'), `task_id` (TEXT FK -> `tasks.id` ON DELETE SET NULL), `created_at`.
  - `chat_members`: `id` (SERIAL PK), `room_id` (INTEGER FK -> `chat_rooms.id` ON DELETE CASCADE), `user_id` (INTEGER FK -> `users.id` ON DELETE CASCADE), `joined_at`, UNIQUE(`room_id`, `user_id`).
  - `chat_messages`: `id` (SERIAL PK), `room_id` (INTEGER FK -> `chat_rooms.id` ON DELETE CASCADE), `sender_id` (INTEGER FK -> `users.id`), `message_text` (TEXT NOT NULL), `attachments` (JSONB DEFAULT '[]'), `created_at`.
- **`notifications`** — персональные колокольчик-уведомления сотрудников.
  - Поля: `id` (SERIAL PK), `user_id` (INTEGER FK -> `users.id` ON DELETE CASCADE), `title` (TEXT NOT NULL), `body` (TEXT), `link` (TEXT), `is_read` (BOOLEAN DEFAULT false), `created_at`.
- **`ai_messages`** — история диалогов с встроенным ИИ-ассистентом («Стоки»).
  - Поля: `id` (SERIAL PK), `user_id` (INTEGER FK -> `users.id` ON DELETE CASCADE), `mode` (TEXT NOT NULL — analytics, forecast, tech, general, parse_devices), `role` (TEXT NOT NULL — user, assistant), `content` (TEXT NOT NULL), `tokens_used` (INTEGER), `rating` (TEXT), `rating_comment` (TEXT), `image_url` (TEXT), `created_at`, `updated_at`.
- **`import_batches`**, **`import_meta`** — журнал загрузок реестров Excel.
  - `import_batches`: `id` (SERIAL PK), `file_name` (TEXT NOT NULL), `user_name` (TEXT), `imported_at`, `total_rows` (INTEGER), `new_tasks_count` (INTEGER), `updated_tasks_count` (INTEGER), `status` (TEXT DEFAULT 'completed').

---

### 3.2. Системные перечисления (Enums) и кодовые значения

1. **Роли пользователей (`ROLES`):**
   - `admin` — Администратор (полный доступ, системные настройки, логи);
   - `director` — Руководитель (сквозной обзор, отчеты, аналитика, KPI);
   - `manager` — Менеджер проектов (ведение заявок, назначение подрядчиков);
   - `to_engineer` — Специалист ТО (контракты заказчиков, ТЗ, приемка СМР);
   - `logistics` — Логист (склады, ТМЦ, партии отгрузок, перемещения);
   - `designer` — Проектировщик (кабельные журналы, разработка альбомов ИД);
   - `accountant` — Финансист (взаиморасчеты, счета, акты КС-2/КС-3);
   - `installer` (алиас `worker`) — Монтажник / полевой специалист подрядчика.

2. **Макро-статусы заявок (`tasks.macro_status`):**
   `new` (0: Новая) -> `review` (1: Рассмотрение) -> `rejected` (1.5: Отклонена) -> `in_progress` (2: Поиск подрядчика) -> `assigned` (3: Назначено исполнителю) -> `install` (4: В монтаже) -> `smr_done` (5: СМР выполнено) -> `correction` (6: На исправлении) -> `id_in_progress` (7: ИД в разработке, параллельный) -> `id_delivered` (8: ИД передана, параллельный) -> `accepted` (9: Принято Заказчиком) -> `billing` (10: В оплате) -> `paid` (11: Оплачено) -> `archived` (12: В архиве).

3. **Статусы параллельных треков заявки:**
   - `status_smr`: `pending` (ожидание), `in_progress` (в работе), `done` (выполнено);
   - `status_supply`: `none` (нет отгрузок), `ordered` (заказано), `shipped` (отгружено), `delivered` (доставлено), `accepted` (принято монтажником);
   - `status_id`: `pending` (не начата), `in_progress` (в разработке), `delivered` (передана), `accepted` (согласована в ЕИС), `rejected` (замечания);
   - `id_moderation_status`: `pending`, `accepted`, `rejected`;
   - `status_acts`: `pending`, `ready`, `signed`;
   - `status_payment_sub` / `status_payment_customer`: `pending`, `partial`, `paid`.

4. **Типы контрагентов (`contractors.type`):**
   - `own` — собственное юрлицо группы;
   - `subcontractor` — субподрядная организация / ИП / бригада;
   - `customer` — генеральный заказчик (банк, ведомство);
   - `supplier` — поставщик кабеля и оборудования;
   - `logistics` — транспортная компания;
   - `other_expense` — спецтехника, аренда подъемников и прочие расходы.

---

## 4. Бизнес-логика и жизненный цикл заявок (Core Domain)

### 4.1. Сквозная процессная модель (11 процессов)
Согласно `server/config/processes.js`, жизненный цикл заявки разбит на 11 регламентированных шагов:

| № | Код процесса | Название | Ответственная роль | Разрешенные роли | Входной документ | Выходной артефакт |
|---|---|---|---|---|---|---|
| **P0** | `p0_intake` | Разбор новых заявок | `manager` | admin, director, manager | Выгрузка портала / скан наряда | Карточка объекта (`macro_status: new`) |
| **P1** | `p1_review` | Рассмотрение заявки | `manager` | admin, director, manager | ТЗ и параметры объекта | Решение: принятие (`in_progress`) или отказ (`rejected`) |
| **P2** | `p2_assign` | Назначение подрядчиков | `manager` | admin, director, manager | Карточка заявки | Записи в `task_subcontracts` (`macro_status: assigned`) |
| **P3** | `p3_contracting` | Комплектация и контракты | `logistics` | admin, director, manager, logistics, to_engineer | Спецификация ТМЦ + подряд | Приложение №2, Доверенность М-2, Партия отгрузки |
| **P4** | `p4_install` | Монтаж на объекте (СМР) | `installer` | admin, director, manager, installer | Допуск + ТМЦ | Фотоотчет, Кабельный журнал (`macro_status: install`) |
| **P5a**| `p5a_acceptance_smr` | Приемка СМР куратором | `to_engineer` | admin, director, manager, to_engineer | Отчет монтажников | Приемка (`smr_done`) или возврат на дефектовку (`correction`)|
| **P5b**| `p5b_design_id` | Выпуск ИД (параллельный)| `designer` | admin, director, manager, designer, to_engineer | КЖ + схемы + фото | Альбом ИД по ГОСТ (`status_id: id_in_progress`) |
| **P6** | `p6_handover_id` | Передача ИД заказчику | `to_engineer` | admin, director, manager, to_engineer | Готовый альбом ИД | Реестр передачи в ЭДО (`status_id: id_delivered`) |
| **P7** | `p7_customer_acceptance` | Финальная приемка | `manager` | admin, director, manager | Сданный СМР + согласованная ИД | Протокол/акт Заказчика (`macro_status: accepted`) |
| **P8a**| `p8a_subcontractor_payment`| Расчеты с подрядчиками | `accountant` | admin, director, accountant | Акты и счета субподрядчика | Платежные поручения, закрытие выплат (`status_payment_sub`)|
| **P8b**| `p8b_customer_billing` | Закрытие с Заказчиком | `accountant` | admin, director, manager, accountant | Акт сдачи Заказчику | Формы КС-2, справки КС-3, счет Заказчику |
| **P9** | `p9_payment` | Оплата от Заказчика | `accountant` | admin, director, accountant | Банковская выписка | Фиксация поступления денег (`macro_status: paid`) |
| **P10**| `p10_archive` | Архив заявок | `admin` | admin, director | Закрытый пакет документов | Архивная карточка (только чтение, `archived: true`) |

---

### 4.2. Матрица прав и изоляция коммерческих данных (Data Isolation & RBAC)

1. **Коммерческая тайна Заказчика:**
   - Если пользователь имеет роль `installer` / `worker` или привязан к подрядчику (`user.contractor_id IS NOT NULL`):
     - Цены продажи Заказчику (`amount`, `price_per_unit`, `price_customer`, `amount_customer`) на сервере **принудительно обнуляются** (`= 0`).
     - Пользователь видит **только свои субподряды** (`subcontractsSummary` фильтруется строго по его `contractor_id`).
     - Заявки без назначенного подрядчика (`TASK-EMPTY`) полностью скрываются из выборки.
2. **Контроль серверных действий:**
   - Скрытие кнопок в UI **никогда не является единственной защитой**. Каждый маршрут проверяет роли через middleware `requireRole(...)`.
   - Акцепт отгрузки ТМЦ монтажником разрешен только монтажнику этого объекта; откат приемки разрешен только логисту или администратору.
   - Списание ТМЦ и закрытие наряда блокируются при отсутствии необходимых реквизитов.

---

## 5. Архитектура Backend и API

### 5.1. Аутентификация и сессии (`server/middleware/auth.js`)
- Механизм: Stateless JWT (HS256).
- Извлечение токена происходит в 3 этапа:
  1. Заголовок `Authorization: Bearer <token>` (штатные AJAX/Fetch вызовы);
  2. Cookie `auth_token` (для открытия PDF/DOCX в новых вкладках браузера и `<iframe>`);
  3. Query-параметр `?token=<token>` (для прямых ссылок на экспорт и скачивание файлов).
- При истечении токена сервер возвращает HTTP `401` с кодом `TOKEN_EXPIRED`. Клиент перехватывает это событие в `public/js/api.js` и открывает модальное окно переаутентификации без сброса несохраненных данных пользователя.

---

### 5.2. Каталог основных API-эндпоинтов

Всего в системе зарегистрировано **246 эндпоинтов**. Ниже приведена структурированная сводка по функциональным доменам:

#### Аутентификация и профиль (`server/routes/auth.js`)
- `POST /api/login` — вход по логину/паролю, возвращает `{ token, user }`. В токен JWT и объект пользователя прокидываются эффективные идентификаторы: `effectiveContractorId`, `effectiveSpecialistId`, `fullName`, `assignedRegions`.
- `GET /api/profile` — получение данных профиля текущего пользователя (с автоматической гидратацией связанного специалиста и подрядчика).
- `PUT /api/profile` — обновление ФИО, телефона, email текущего пользователя.
- `POST /api/profile/avatar` — загрузка аватара пользователя (multipart).
- `DELETE /api/profile/avatar` — удаление аватара.

#### Управление пользователями и правами (`server/routes/users.js`)
- `GET /api/users` — список пользователей системы.
- `POST /api/users` — создание пользователя (поддерживает роли `admin`, `director`, `manager`, `to_engineer`, `logist`, `installer`, `worker`, `viewer` и двустороннюю привязку к `specialists` и `contractors`).
- `PUT /api/users/:id` — редактирование пользователя (двусторонняя синхронизация `users.specialist_id` и `users.contractor_id` со `specialists`).
- `DELETE /api/users/:id` — удаление пользователя.

#### Управление контрагентами и специалистами (`server/routes/contractors.js`)
- `GET /api/contractors` / `POST /api/contractors` — реестр подрядчиков.
- `GET /api/contractors/:id` / `PUT /api/contractors/:id` — карточка подрядчика.
- `GET /api/contractors/:id/specialists` / `POST /api/contractors/:id/specialists` — специалисты (монтажники) подрядчика.
- `POST /api/contractors/:contractorId/specialists/:specId/account` — создание или сброс пароля личного кабинета (учетной записи `users` с ролью `installer`) для конкретного специалиста с двусторонней синхронизацией связей `users` ↔ `specialists` ↔ `contractors`.

#### Управление заявками (`server/routes/tasks.js`)
- `GET /api/tasks` — выборка реестра заявок (поддерживает пагинацию, полнотекстовый поиск `q`, фильтры по региону, статусу, заказчику, менеджеру, а также агрегацию субподрядов `subcontracts_count`, `subcontracts_total_price`, `subcontracts_summary`).
  * **RBAC-фильтрация для монтажников (`installer`/`worker`):** сервер строго изолирует заявки монтажника — возвращаются только заявки, где специалист назначен в `task_subcontracts`, либо привязан его подрядчик, либо точное совпадение по `assignee` (исключены пустые строки `assignee = ''`). Сводка субподрядов `subcontractsSummary` фильтруется только по назначенным записям.
  * **RBAC-фильтрация для менеджеров (`manager`):** заявки фильтруются по `manager_id = user.id`, текстовому совпадению `tasks.manager`, либо по вхождению региона заявки в закрепленный список `user.assigned_regions`.
- `GET /api/tasks/:id` — детальная информация по карточке заявки (с защитой доступа по ролям).
- `POST /api/tasks` — ручное создание новой заявки.
- `PUT /api/tasks/:id` — обновление полей заявки (автоматически пишет аудит в `history`).
- `DELETE /api/tasks/:id` — удаление заявки (требует роль `admin`).
- `POST /api/tasks/batch-action` — групповые операции над заявками (назначение подрядчика, смена статуса, снятие подрядчика).
- `POST /api/tasks/:id/accept` / `decline` — принятие / отклонение заявки.
- `POST /api/tasks/:id/smr/submit` / `accept` / `reject` / `complete` — жизненный цикл приемки СМР.
- `POST /api/tasks/:id/id/review` — перевод ИД на проверку.
- `GET /api/tasks/:id/ports` / `POST /api/tasks/:id/ports/batch` — чтение и пакетное обновление портов КЖ.
- `GET /api/tasks/:id/items` / `POST /api/tasks/:id/items` — спецификация работ.
- `POST /api/tasks/:id/items/:itemId/duplicate` — дублирование строки спецификации.
- `GET /api/tasks/:id/checklist` / `POST /api/tasks/:id/checklist` — работа с чек-листом объекта.
- `GET /api/tasks/:id/remarks` / `POST /api/tasks/:id/remarks` — замечания по объекту.

#### Субподрядный документооборот (`server/routes/subcontractDms.js`, `subcontracts.js`)
- `GET /api/own-companies` / `POST /api/own-companies` — справочник собственных юрлиц группы.
- `GET /api/contractor-contracts` / `POST /api/contractor-contracts` — договоры субподряда.
- `GET /api/subcontract-pricelists` / `POST /api/subcontract-pricelists` — прайс-листы субподрядчиков.
- `POST /api/subcontract-pricelists/:id/copy` — дублирование прайс-листа.
- `POST /api/subcontract-pricelists/calculate` — расчет стоимости СМР по прайсу с учетом дифференцированной шкалы.
- `POST /api/tasks/:taskId/subcontract-wizard` — сохранение параметров назначения субподрядчика из Мастера субподряда (включает защиту сметных линий `lines`, `third_party_lines`, `tax_details`, предотвращая затирание детализированного расчета при смене дедлайна или статуса).
- `GET /api/tasks/:id/subcontracts` — список назначенных субподрядов по заявке.
- `POST /api/tasks/:id/subcontracts` — назначение субподрядчика на заявку.
- `PUT /api/tasks/:id/subcontracts/:subId` — изменение параметров субподряда (объем, цена, сроки).
- `DELETE /api/tasks/:id/subcontracts/:subId` — снятие субподрядчика.

#### Снабжение, склады и партии отгрузок (`server/routes/supply.js`)
- `GET /api/materials` / `POST /api/materials` — номенклатура ТМЦ.
- `GET /api/warehouses` / `POST /api/warehouses` — склады.
- `GET /api/stock-balances` — остатки ТМЦ на складах и у подрядчиков.
- `POST /api/stock-movements` — создание перемещения/списания ТМЦ.
- `GET /api/tasks/:id/materials` — спецификация материалов заявки.
- `POST /api/tasks/:id/materials` / `PUT /api/tasks/:id/materials/:matId` — редактирование ТМЦ заявки.
- `POST /api/tasks/:id/materials/write-off` — фактическое списание материалов под заявку.
- `GET /api/tasks/:id/shipments` / `POST /api/tasks/:id/shipments` — реестр партий отгрузок.
- `POST /api/tasks/:id/shipments/:shipmentId/accept` — подтверждение приемки партии монтажником (с фиксацией расхождений).
- `POST /api/tasks/:id/shipments/:shipmentId/rollback` — откат статуса отгрузки логистом.

#### Документы и генерация печатных форм (`server/routes/documents.js`)
- `GET /api/tasks/:id/documents` — список документов объекта.
- `POST /api/tasks/:id/documents/generate` — программная генерация DOCX/PDF по коду шаблона (`order_subcontract`, `permit_letter`, `tmc_act`, `id_album` и др.).
- `GET /api/documents/:id/download` — скачивание бинарного файла документа.
- `PUT /api/documents/:id/content` — сохранение отредактированного в веб-редакторе HTML-содержимого документа.
- `POST /api/documents/:id/export-docx` — пересборка отредактированного HTML в чистый файл DOCX.

#### Модерация ИД (`server/routes/tasks.js`, `server/routes/preview.js`)
- `GET /api/tasks/:id/id-album.pdf` — динамическая сборка и отдача альбома ИД в PDF.
- `POST /api/tasks/:id/id-moderation/accept` — утверждение альбома ИД инженером.
- `POST /api/tasks/:id/id-moderation/reject` — отклонение ИД с указанием типа дефекта и комментария.

---

## 6. Архитектура Frontend

### 6.1. Организация и маршрутизация
- Навигация управляется функцией `go(pageName)` в `public/js/app.js`.
- При вызове `go(page)` проверяются права текущей роли (`isPageAllowedForRole`), сохраняются черновые изменения открытой карточки (`backupCardDraftToLocalStorage`), обновляется состояние `S.page`, перерисовывается сайдбар (`renderNav()`) и вызывается основной рендер приложения `renderApp()`.
- Доступные маршруты страниц: `dashboard`, `tasks`, `card`, `kanban`, `contracts`, `sub_contracts`, `sub_pricelists`, `customer_tariffs`, `contractors`, `supply`, `marches`, `march-detail`, `templates`, `users`, `data`, `chat`, `logs`, `profile`, `help`.

---

### 6.2. Управление состоянием (`public/js/state.js`)
Центральное хранилище состояния — глобальный объект `S`:
- **Пользователь и сеть:** `S.user`, `S.token`, `S.isOnline`, `S.outboxCount`, `S.syncing`.
- **Коллекции данных:** `S.tasks`, `S.contracts`, `S.contractors`, `S.specialists`, `S.ownCompanies`, `S.subContracts`, `S.subPricelists`, `S.marches`, `S.users`, `S.notifications`.
- **Фильтры таблиц:** `S.taskQ`, `S.taskSt`, `S.taskReg`, `S.taskMgr`, `S.taskCustomer`, `S.taskContractor`, `S.taskAppMode` (обычный режим vs `subcontract`).
- **Карточка объекта:** `S.cardId`, `S.cardTab` (активная вкладка: `main`, `items`, `materials`, `shipments`, `subcontracts`, `kzh`, `id`, `chat`), `S.cardDraft` (черновые изменения полей), `S.cardConfirmOpen`.

---

### 6.3. Ключевые интерактивные модули
1. **Мастер субподряда (`public/js/subcontractWizard.js`):**
   - Модальный пошаговый мастер назначения подрядчика на заявку.
   - Позволяет выбрать организацию, связать с рамочным договором субподряда, выбрать прайс-лист, распределить порты между несколькими исполнителями (например, 616 + 718 портов), задать условия авансирования (процент/сумма) и сгенерировать Приложение № 2.
2. **Асинхронная гидратация карточки (`hydrateCardAsyncBlocks` в `public/js/pages/card.js`):**
   - Тяжелые блоки карточки (спецификация СМР, материалы, отгрузки, субподряды, кабельный журнал) загружаются точечно через отдельные микро-запросы без блокировки общего рендера страницы.
3. **Оффлайн-движок (`public/js/offline.js`):**
   - Все GET-ответы кэшируются в IndexedDB.
   - Все мутирующие POST/PUT/DELETE запросы при разрыве связи складываются в очередь `outbox` в IndexedDB и автоматически отправляются на сервер при событии `window.addEventListener('online')`.

---

## 7. Инфраструктура, запуск и интеграции

### 7.1. Переменные окружения (`.env`)

| Переменная | Обязательность | Назначение |
|---|---|---|
| `PORT` | Опционально (дефолт 3001) | Сетевой порт HTTP-сервера Node.js |
| `NODE_ENV` | Обязательно | Режим работы (`production` / `development`) |
| `DATABASE_URL` | Обязательно | Строка подключения к PostgreSQL (`postgres://user:pass@host:5432/db`) |
| `JWT_SECRET` | Обязательно в prod | Секретный ключ подписи JSON Web Token |
| `ALLOW_DEMO_SEED` | **КРИТИЧНО** | Флаг разрешения сидирования демо-данных. В production строго `false` (защищает рабочие базы от перезаписи юрлиц и организаций) |
| `INITIAL_ADMIN_USERNAME` | Опционально | Логин администратора при первой инициализации чистой БД |
| `INITIAL_ADMIN_PASSWORD` | Опционально | Пароль администратора при первой инициализации чистой БД |
| `DADATA_API_KEY` | Опционально | API-ключ сервиса DaData для автоподстановки адресов и реквизитов по ИНН |
| `DADATA_SECRET_KEY` | Опционально | Секретный ключ DaData для стандартизации ФИО и паспортов |
| `AI_SERVICE_URL` | Опционально | URL микросервиса FastAPI OCR (по умолчанию `http://ai:8000`) |
| `AI_BASE_URL` | Опционально | Базовый URL API языковой модели (по умолчанию `https://api.deepseek.com/v1`) |
| `AI_API_KEY` | Опционально | API-ключ DeepSeek / OpenAI для ИИ-ассистента и разбора ТЗ |
| `AI_MODEL` | Опционально | Название используемой LLM-модели (дефолт `deepseek-chat`) |
| `RESEND_API_KEY` | Опционально | Ключ Resend API для отправки почтовых оповещений |
| `SEAFILE_URL` / `SEAFILE_API_TOKEN` / `SEAFILE_REPO_ID` | Опционально | Интеграция с корпоративным хранилищем файлов Seafile |
| `UPLOADS_DIR` | Опционально | Пользовательский путь к директории хранения загружаемых файлов |
| `PUPPETEER_EXECUTABLE_PATH` | Опционально | Явный путь к бинарному файлу Chromium/Edge для сборки PDF |

---

### 7.2. Команды управления проектом

```bash
# 1. Локальная установка зависимостей
npm install

# 2. Запуск сервера в режиме разработки
npm start
# (запускает: node --max-old-space-size=1024 server/index.js)

# 3. Синтаксическая проверка файлов перед коммитом
node --check server/index.js
node --check public/js/pages/tasks.js
node --check public/js/pages/card.js

# 4. Проверка чистоты git-диффа (пробелы, переносы строк)
git diff --check

# 5. Запуск Docker Compose окружения
docker compose up -d --build

# 6. Просмотр логов веб-контейнера
docker compose logs -f --tail=100 web

# 7. Перезапуск веб-сервера в Docker
docker compose restart web
```

---

## 8. Паттерны, соглашения по коду и «правила игры»

В проекте действуют строгие архитектурные правила, зафиксированные в файле `AGENTS.md`. Их соблюдение обязательно:

1. **Минимальный объем вмешательства (No Unrelated Changes):**
   - Запрещен масштабный рефакторинг legacy-кода ради абстрактной красоты. Исправления вносятся точечно в рамках назначенной задачи.
   - Запрещен перевод проекта на сборщики (Vite, Webpack) или фреймворки (React, Vue).
2. **Каноничные выпадающие списки (Селекты):**
   - Единственный разрешенный класс оформления нативного селекта — `<select class="select" id="...">`.
   - Запрещено использовать для селектов классы `input`, `form-control`, `btn` или вешать локальные inline-стили.
   - Запрещено создавать модальные пикеры (modal-picker) для списков менее 50 элементов — используется стандартный нативный `<select>`.
3. **Каноничные вкладки (Tabs):**
   - Вкладки переключают видимость блоков внутри уже открытого экрана (`display: block` / `none`).
   - Активная кнопка обозначается `tab-btn active`, неактивная — `tab-btn`.
   - **Строжайше запрещено** вызывать `renderApp()` или заново перезагружать модальное окно/карточку при обычном переключении внутренней вкладки.
4. **Единая модель фильтрации (Deferred Filters):**
   - Если на панели фильтров присутствует кнопка «Показать» — применяется отложенная модель: ввод в поля меняет только черновые переменные; перерисовка и выборка происходят только по клику на «Показать». Смешивание немедленных и отложенных фильтров на одной панели запрещено.
5. **Запрет inline-обработчиков событий:**
   - В новом и модифицируемом HTML-коде **запрещено** использовать inline-атрибуты `onclick="..."`, `onchange="..."`, `oninput="..."`.
   - Привязка обработчиков выполняется исключительно через `addEventListener` с защитой от повторного связывания (`if (!btn._bound) { btn._bound = true; ... }`).
6. **Защита официальных документов от фиктивных данных (No Fictional Data):**
   - Запрещено подставлять в документы, протоколы и акты вымышленные данные (статусы «PASS», фиктивные печати, подписи, неизмеренные длины кабелей). Если измерение или реквизит отсутствует — поле остается пустым.
7. **Безопасность рабочей БД:**
   - Любые скрипты массовой перезаписи или демо-сидирования обязаны быть закрыты проверкой `if (process.env.ALLOW_DEMO_SEED === 'true')`.

---

## 9. Текущее состояние и технический долг

### 9.1. Полностью стабилизированные модули
- ✅ **Режим «👷 Подряд» в реестре заявок:** 9 колонок, учет распределения портов, сводка выплат и остатков, быстрый переход к СМР без падений в консоли (пакет `SUB-TAB`, коммиты `e26f713`, `f3c0fd7`).
- ✅ **Безопасный старт production-БД:** защита боевых таблиц `own_companies`, `contractors` и `contracts` от затирания демо-данными (пакет `SAFE-PROD-DB`, коммиты `e7d0813`, `098fda7`).
- ✅ **Комплекс субподрядных доработок (EXT-1 – EXT-5):**
  - Поддержка нескольких исполнителей на объекте;
  - Мастер субподряда с расчетом авансов и печатью Приложения № 2;
  - Партии отгрузок ТМЦ, накладные, путевые листы и учет стоимости доставки;
  - Асинхронная гидратация тяжелых вкладок карточки заявки;
  - Синхронизация последовательностей ID PostgreSQL (`syncDatabaseSequences`).

### 9.2. Известный техдолг и архитектурные ограничения
1. **Legacy inline-обработчики в старых файлах:** в модулях `public/js/pages/card.js` и `public/js/pages/tasks.js` еще остаются устаревшие фрагменты разметки со строковыми `onclick="openCard(...)"`. Они переводятся на `addEventListener` точечно по мере доработки разделов (массовая замена запрещена `AGENTS.md`).
2. **Управление перерисовкой интерфейса:** исторически вызов `renderApp()` использовался для синхронизации любых изменений. В карточке объекта `card.js` и мастере субподряда внедрена локальная точечная гидратация DOM, однако в разделах `contracts.js` и `marches.js` пока сохраняются полные вызовы `renderApp()`.
3. **Отложенный блок шаблонов договоров:** разработка новых юридических шаблонов для ООО / ИП / Самозанятых временно отложена заказчиком до отдельного этапа.
4. **Оптимизация размера клиентских скриптов:** файл `public/js/pages/card.js` имеет большой объем (более 10 000 строк). Разбиение его на изолированные компоненты (вкладка СМР, вкладка ТМЦ, вкладка ИД) запланировано отдельной согласованной задачей.

---
*Документ составлен и верифицирован по состоянию кодовой базы на 23 ноября 2026 года.*
