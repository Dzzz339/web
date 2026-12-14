import fs from 'fs';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import path from 'path';
import { computeDeadlineDate } from '../services/contractsImporter.js';
import { initSubcontractDms } from '../services/subcontractDmsService.js';
import { initCustomerTariffsTable } from '../services/sberTariffsService.js';

const { Pool } = pg;

const connectionString = process.env.DATABASE_URL || 'postgres://postgres@localhost:5432/stockeasy_db';
const isLocal = !connectionString || connectionString.includes('localhost') || connectionString.includes('127.0.0.1') || connectionString.includes('@db:') || connectionString.includes('stockeasy-db');

export const pool = new Pool({
  connectionString: connectionString,
  ssl: isLocal ? false : { rejectUnauthorized: false },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

// Защита от аварийного падения сервера при разрыве неактивного соединения в пуле
pool.on('error', (err) => {
  console.error('⚠️ [DB POOL ERROR] Непредвиденная ошибка неактивного клиента БД:', err.message);
});

export async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            SERIAL PRIMARY KEY,
      username      TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role          TEXT NOT NULL DEFAULT 'worker',
      full_name     TEXT,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // Создание таблицы подрядчиков
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contractors (
      id            SERIAL PRIMARY KEY,
      inn           TEXT UNIQUE,
      kpp           TEXT,
      name_short    TEXT NOT NULL,
      name_full     TEXT,
      address_legal TEXT,
      director      TEXT,
      bank_name     TEXT,
      bik           TEXT,
      account_corr  TEXT,
      account_pay   TEXT,
      phone         TEXT,
      email         TEXT,
      status        TEXT DEFAULT 'active',
      created_at    TIMESTAMPTZ DEFAULT NOW(),
      updated_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contractors_inn ON contractors(inn)`);
  await pool.query(`ALTER TABLE contractors ALTER COLUMN inn DROP NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contractors_name ON contractors(name_short)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_username ON users(username)`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_contractor_id ON users(contractor_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS specialists (
      id                      SERIAL PRIMARY KEY,
      full_name               TEXT NOT NULL,
      phone                   TEXT,
      passport_series_number  TEXT,
      passport_issued_by      TEXT,
      passport_issue_date     TEXT,
      passport_code           TEXT,
      passport_raw            TEXT,
      organization            TEXT,
      position                TEXT DEFAULT 'Монтажник СКС',
      contractor_id           INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
      user_id                 INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at              TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE specialists ALTER COLUMN organization DROP DEFAULT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_specialists_name ON specialists(full_name)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_specialists_contractor ON specialists(contractor_id)`);
  await pool.query(`ALTER TABLE specialists ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_specialists_user_id ON specialists(user_id)`);
  await pool.query(`ALTER TABLE specialists ADD COLUMN IF NOT EXISTS auto_number TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS specialist_id INTEGER REFERENCES specialists(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_users_specialist_id ON users(specialist_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tasks (
      id          TEXT PRIMARY KEY,
      sheet       TEXT,
      region      TEXT,
      address     TEXT,
      work_type   TEXT,
      tip_obj     TEXT,
      gosb        TEXT,
      vsp         TEXT,
      date_zayavki DATE,
      deadline    DATE,
      date_vnesen DATE,
      manager     TEXT,
      contact     TEXT,
      contractor  TEXT,
      in_order    INTEGER DEFAULT 0,
      fact        INTEGER DEFAULT 0,
      obsledovanie TEXT,
      dostup      TEXT,
      data_vyhoda DATE,
      priemka     TEXT,
      oplata      TEXT,
      id_status   TEXT,
      amount      NUMERIC DEFAULT 0,
      distance_km NUMERIC DEFAULT 0,
      price_per_unit NUMERIC DEFAULT 0,
      tech_link   TEXT,
      edo_number  TEXT,
      invoice_info TEXT,
      vedo_status TEXT,
      excel_comment TEXT,
      status      TEXT DEFAULT 'progress',
      priority    TEXT DEFAULT 'low',
      overdue_days INTEGER DEFAULT 0,
      stage       TEXT,
      archived    BOOLEAN DEFAULT false,
      assignee    TEXT,
      controller  TEXT,
      comment     TEXT,
      distributed_at DATE,
      history     JSONB DEFAULT '[]',
      own_company_id INTEGER,
      created_at  TIMESTAMPTZ DEFAULT NOW(),
      updated_at  TIMESTAMPTZ DEFAULT NOW(),
      raw_data    JSONB DEFAULT '{}'
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS marches (
      id          TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      base_city   TEXT,
      km_rate     NUMERIC DEFAULT 70,
      points      JSONB DEFAULT '[]',
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS params JSONB DEFAULT '{}';
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'draft';
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL;
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS contractor_name TEXT;
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS start_date DATE;
    ALTER TABLE marches ADD COLUMN IF NOT EXISTS end_date DATE;
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS import_meta (
      id          INTEGER PRIMARY KEY DEFAULT 1,
      imported_from TEXT,
      imported_at TIMESTAMPTZ,
      row_count   INTEGER DEFAULT 0
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS import_batches (
      id SERIAL PRIMARY KEY,
      file_name TEXT NOT NULL,
      user_name TEXT DEFAULT 'Администратор',
      imported_at TIMESTAMPTZ DEFAULT NOW(),
      total_rows INTEGER DEFAULT 0,
      new_tasks_count INTEGER DEFAULT 0,
      updated_tasks_count INTEGER DEFAULT 0,
      status TEXT DEFAULT 'completed'
    );
  `);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS import_source TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS first_imported_at TIMESTAMPTZ DEFAULT NOW()`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS last_imported_at TIMESTAMPTZ DEFAULT NOW()`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS import_batch_id INTEGER`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_import_batch ON tasks(import_batch_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS field_provenance (
      id BIGSERIAL PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      task_id TEXT,
      field_key TEXT NOT NULL,
      source_type TEXT NOT NULL,
      source_label TEXT,
      source_file TEXT,
      source_sheet TEXT,
      source_row INTEGER,
      source_col TEXT,
      actor_id INTEGER,
      actor_name TEXT,
      prev_value TEXT,
      new_value TEXT,
      note TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_field_provenance_entity ON field_provenance(entity_type, entity_id, field_key, created_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_field_provenance_task ON field_provenance(task_id, created_at ASC)`);

  await pool.query(`
    INSERT INTO import_meta (id) VALUES (1) ON CONFLICT (id) DO NOTHING
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_region   ON tasks(region)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_status   ON tasks(status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_archived ON tasks(archived)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_sheet    ON tasks(sheet)`);

  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS date_vnesen DATE`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS raw_data JSONB DEFAULT '{}'`);
  await pool.query('ALTER TABLE tasks ADD COLUMN IF NOT EXISTS km_rate NUMERIC DEFAULT 0');
  await pool.query('ALTER TABLE tasks ADD COLUMN IF NOT EXISTS real_distance_km NUMERIC DEFAULT NULL');
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS tmc NUMERIC DEFAULT 0`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS extras NUMERIC DEFAULT 0`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS geo_lat TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS geo_lon TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS clean_address TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS supplier_order_signed BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS supplier_id_uploaded BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS overdue_reason TEXT`);
  await pool.query('ALTER TABLE tasks ADD COLUMN IF NOT EXISTS assignment_status TEXT DEFAULT NULL');

  // Новые статусы параллельных процессов (Заказчик, СМР, Снабжение, ИД, Бухгалтерия)
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_smr TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_supply TEXT DEFAULT 'none'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS supply_tk TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS supply_track TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS supply_date DATE`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_id TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_acts TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_payment_sub TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS status_payment_customer TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS id_moderation_status TEXT DEFAULT 'pending'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS id_moderation_notes TEXT`);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_status_smr ON tasks(status_smr)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_status_supply ON tasks(status_supply)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_status_id ON tasks(status_id)`);

  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_series_number TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_issued_by TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_issue_date DATE`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_code TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS passport_scan_url TEXT`);
  await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS assigned_regions TEXT`);

  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'subcontractor'`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS contract_number TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS contract_date DATE`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS curator_name TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS curator_phone TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS curator_email TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS comment TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS ogrn TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS legal_form TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS address_postal TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS acting_basis TEXT DEFAULT 'Устава'`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS signer_name TEXT`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS signer_position TEXT DEFAULT 'Директор'`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS is_own BOOLEAN DEFAULT false`);

  // Инициализация собственных юрлиц группы (own_companies) и инфраструктуры субподрядов
  try {
    await initSubcontractDms(pool);
  } catch (dmsErr) {
    console.error('[DB] Subcontract DMS init error:', dmsErr.message);
  }

  // Таблица тарифных сеток Заказчика (Сбербанк 2026 и др.)
  try {
    await initCustomerTariffsTable(pool);
  } catch (tarErr) {
    console.error('[DB] Customer tariffs init error:', tarErr.message);
  }

  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS own_company_id INTEGER REFERENCES own_companies(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS own_company_id INTEGER REFERENCES own_companies(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_own_company_id ON tasks(own_company_id)`);
  await pool.query(`ALTER TABLE contractors ADD COLUMN IF NOT EXISTS tax_system TEXT DEFAULT 'usn'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contractors_type ON contractors(type)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contractors_is_own ON contractors(is_own)`);

  await pool.query(`ALTER TABLE specialists ADD COLUMN IF NOT EXISTS employment_type TEXT DEFAULT 'subcontractor_worker'`);
  await pool.query(`ALTER TABLE specialists ADD COLUMN IF NOT EXISTS acting_basis TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_specialists_employment ON specialists(employment_type)`);

  // Классификация контрагентов и синхронизация собственных юрлиц (ТОЛЬКО при ALLOW_DEMO_SEED === 'true')
  if (process.env.ALLOW_DEMO_SEED === 'true') {
    await pool.query(`
      UPDATE contractors SET type = 'customer'
      WHERE inn IN ('7707083893', '2901004169')
         OR name_short ILIKE '%сбербанк%'
         OR name_short ILIKE '%осфр%'
         OR name_short ILIKE '%пенсионный%'
         OR name_short ILIKE '%социальный фонд%';
    `);

    await pool.query(`
      UPDATE contractors SET type = 'supplier'
      WHERE name_short ILIKE '%электротехмонтаж%'
         OR name_short ILIKE '%этм%'
         OR name_short ILIKE '%русский свет%'
         OR name_short ILIKE '%дкс%'
         OR name_short ILIKE '%рубеж%'
         OR name_short ILIKE '%телеком-снаб%'
         OR name_short ILIKE '%кабельторг%';
    `);

    await pool.query(`
      UPDATE contractors SET type = 'logistics'
      WHERE name_short ILIKE '%деловые линии%'
         OR name_short ILIKE '%сдэк%'
         OR name_short ILIKE '%пэк%'
         OR name_short ILIKE '%витэка%'
         OR name_short ILIKE '%энергия%'
         OR name_short ILIKE '%байкал%'
         OR name_short ILIKE '%желдор%'
         OR name_short ILIKE '%транспортн%'
         OR name_short ILIKE '%логистик%'
         OR name_short ILIKE '%возовоз%'
         OR name_short ILIKE '%грузовоз%';
    `);

    await pool.query(`
      UPDATE contractors SET type = 'other_expense'
      WHERE name_short ILIKE '%аренда%'
         OR name_short ILIKE '%вышк%'
         OR name_short ILIKE '%бурен%'
         OR name_short ILIKE '%спецтехник%'
         OR name_short ILIKE '%манипулятор%'
         OR name_short ILIKE '%инструмент%';
    `);

    await pool.query(`
      UPDATE contractors SET type = 'subcontractor'
      WHERE (type = 'executor' OR type = 'internal' OR type IS NULL) AND is_own IS NOT TRUE;
    `);

    // Синхронизация собственных юрлиц (ООО «К10», ООО «Кабельные Системы», ООО «Ультима») в справочник организаций
    await pool.query(`
      INSERT INTO contractors (
        inn, kpp, ogrn, name_short, name_full, legal_form, address_legal, address_postal, director,
        signer_name, signer_position, acting_basis, bank_name, bik, account_corr, account_pay, phone, email,
        type, is_own, own_company_id, status
      )
      SELECT
        oc.inn, oc.kpp, oc.ogrn, oc.name_short, oc.name_full, 'ООО', oc.address_legal, oc.address_postal, oc.director,
        oc.director, oc.director_title, 'Устава', oc.bank_name, oc.bik, oc.account_corr, oc.account_pay, oc.phone, oc.email,
        'own', true, oc.id, 'active'
      FROM own_companies oc
      ON CONFLICT (inn) DO UPDATE SET
        is_own = true,
        own_company_id = EXCLUDED.own_company_id,
        type = 'own',
        name_short = EXCLUDED.name_short,
        name_full = EXCLUDED.name_full,
        director = EXCLUDED.director,
        signer_name = EXCLUDED.signer_name,
        signer_position = EXCLUDED.signer_position,
        address_legal = EXCLUDED.address_legal,
        address_postal = EXCLUDED.address_postal,
        bank_name = EXCLUDED.bank_name,
        bik = EXCLUDED.bik,
        account_corr = EXCLUDED.account_corr,
        account_pay = EXCLUDED.account_pay;
    `);

    await pool.query(`
      INSERT INTO contractors (inn, name_short, name_full, type, status, contract_number)
      VALUES ('7707083893', 'ПАО СБЕРБАНК', 'Публичное акционерное общество «Сбербанк России»', 'customer', 'active', 'ГК-СБЕР-2024')
      ON CONFLICT (inn) DO UPDATE SET type = 'customer';
    `);
    await pool.query(`
      INSERT INTO contractors (inn, name_short, name_full, type, status, contract_number)
      VALUES ('2901004169', 'ОСФР по Архангельской обл.', 'Отделение Фонда пенсионного и социального страхования РФ по Архангельской обл. и НАО', 'customer', 'active', '0224100001826000158')
      ON CONFLICT (inn) DO UPDATE SET type = 'customer';
    `);
  } else {
    console.log('[DB] Пропущен демо-сид контрагентов и собственных юрлиц (ALLOW_DEMO_SEED !== "true", режим защиты боевой БД)');
  }

  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS customer TEXT DEFAULT 'ПАО Сбербанк'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_customer ON tasks(customer)`);

  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stage_num INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS version INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS designer_id INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS materials_link TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS id_link TEXT DEFAULT ''`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS stage_due TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS macro_status TEXT DEFAULT 'new'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS active_processes JSONB DEFAULT '["0"]'`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_stage_num ON tasks(stage_num)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_manager_id ON tasks(manager_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_designer_id ON tasks(designer_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_macro_status ON tasks(macro_status)`);

  // Реестр генеральных договоров
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contracts (
      id                    SERIAL PRIMARY KEY,
      internal_number       TEXT,
      contract_number       TEXT,
      contract_date         DATE,
      contract_type_summary TEXT DEFAULT 'СМР / СКС и ЛВС',
      customer_name         TEXT,
      customer_id           INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
      our_entity_region     TEXT,
      our_entity_name       TEXT,
      own_company_id        INTEGER REFERENCES own_companies(id) ON DELETE SET NULL,
      delivery_place        TEXT,
      subject               TEXT,
      terms_text            TEXT DEFAULT '',
      zakupki_url           TEXT,
      deadline_raw          TEXT,
      deadline_date         DATE,
      payment_terms         TEXT,
      security_amount       NUMERIC DEFAULT 0,
      security_condition    TEXT DEFAULT '',
      discount_percent      NUMERIC DEFAULT 0,
      amount                NUMERIC DEFAULT 0,
      platform              TEXT DEFAULT '',
      cloud_url             TEXT DEFAULT '',
      contacts_raw          TEXT DEFAULT '',
      status                TEXT DEFAULT 'active',
      lots                  JSONB DEFAULT '[]',
      raw_data              JSONB DEFAULT '{}',
      created_at            TIMESTAMPTZ DEFAULT NOW(),
      updated_at            TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_internal_number ON contracts(internal_number)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_contract_number ON contracts(contract_number)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_customer_id ON contracts(customer_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_customer_name ON contracts(customer_name)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_date ON contracts(contract_date)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_type ON contracts(contract_type_summary)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_status ON contracts(status)`);

  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS contract_lot INTEGER DEFAULT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_contract_id ON tasks(contract_id)`);

  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS manager_name TEXT`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS checklist JSONB DEFAULT '{}'`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS own_company_id INTEGER REFERENCES own_companies(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS closing_priority TEXT DEFAULT 'P3'`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS closing_docs_plan_date DATE DEFAULT NULL`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS contract_law_type TEXT DEFAULT '223-ФЗ'`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS payments JSONB DEFAULT '[]'`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS penalties JSONB DEFAULT '{"amount": 0, "status": "none", "comment": ""}'`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS purchase_id TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_closing_priority ON contracts(closing_priority)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_contract_law_type ON contracts(contract_law_type)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_manager_id ON contracts(manager_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contracts_own_company_id ON contracts(own_company_id)`);
  try {
    await initSubcontractDms(pool);
  } catch (dmsErr) {
    console.error('[DB] Subcontract DMS post-contracts init error:', dmsErr.message);
  }
  if (process.env.ALLOW_DEMO_SEED === 'true') {
    await pool.query(`
      UPDATE contracts c SET own_company_id = oc.id
      FROM own_companies oc
      WHERE c.own_company_id IS NULL AND (
        oc.name_short = c.our_entity_name
        OR oc.name_full = c.our_entity_name
        OR (c.our_entity_name ILIKE '%К10%' AND oc.code = 'K10')
        OR (c.our_entity_name ILIKE '%Кабельные%' AND oc.code = 'KS')
        OR (c.our_entity_name ILIKE '%Ультима%' AND oc.code = 'ULTIMA')
      )
    `);
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS contract_attachments (
      id            SERIAL PRIMARY KEY,
      contract_id   INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
      file_path     TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type     TEXT,
      size_bytes    INTEGER DEFAULT 0,
      uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      uploader_name TEXT,
      comment       TEXT,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contract_attachments_contract_id ON contract_attachments(contract_id)`);

  // Дополнительные региональные соглашения к генеральным контрактам (ДС / Лоты / Регионы)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS contract_agreements (
      id                 SERIAL PRIMARY KEY,
      contract_id        INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
      agreement_number   INTEGER NOT NULL DEFAULT 1,
      agreement_code     TEXT,
      external_number    TEXT,
      region             TEXT NOT NULL,
      city               TEXT,
      price_unit         NUMERIC DEFAULT 0,
      price_list         JSONB DEFAULT '[]',
      amount             NUMERIC DEFAULT 0,
      status             TEXT DEFAULT 'active',
      comment            TEXT,
      geo_lat            NUMERIC(10, 6),
      geo_lon            NUMERIC(10, 6),
      created_at         TIMESTAMPTZ DEFAULT NOW(),
      updated_at         TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contract_agreements_contract_id ON contract_agreements(contract_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contract_agreements_region ON contract_agreements(region)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contract_agreements_ext_num ON contract_agreements(external_number)`);
  await pool.query(`ALTER TABLE contract_agreements ADD COLUMN IF NOT EXISTS geo_lat NUMERIC(10, 6)`);
  await pool.query(`ALTER TABLE contract_agreements ADD COLUMN IF NOT EXISTS geo_lon NUMERIC(10, 6)`);
  await pool.query(`ALTER TABLE contract_agreements ADD COLUMN IF NOT EXISTS agreement_date DATE`);
  await pool.query(`ALTER TABLE contract_agreements ADD COLUMN IF NOT EXISTS deadline DATE`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_contract_agreements_date ON contract_agreements(agreement_date)`);

  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS contract_agreement_id INTEGER REFERENCES contract_agreements(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_contract_agreement_id ON tasks(contract_agreement_id)`);

  // Автоматическая самомиграция соглашений, если таблица еще пуста
  try {
    const agrCountRes = await pool.query('SELECT COUNT(*) FROM contract_agreements');
    if (parseInt(agrCountRes.rows[0].count, 10) === 0) {
      console.log('[DB] contract_agreements пуста, запуск автоматической миграции ДС...');
      const { migrateContractAgreements } = await import('../scripts/migrate_contract_agreements.js');
      await migrateContractAgreements();
      const { populateAgreementCoordinates } = await import('../scripts/populate_agreement_coords.js');
      await populateAgreementCoordinates();
      console.log('[DB] Автоматическая миграция ДС успешно завершена!');
    }
  } catch (err) {
    console.warn('[DB] Предупреждение при авто-миграции соглашений:', err.message);
  }

  // Автоматический перерасчет deadline_date для существующих договоров, где он еще не заполнен
  try {
    const uncomputed = await pool.query(`SELECT id, deadline_raw, contract_date FROM contracts WHERE deadline_date IS NULL AND deadline_raw IS NOT NULL`);
    for (const c of uncomputed.rows) {
      const dl = computeDeadlineDate(c.deadline_raw, c.contract_date);
      if (dl) {
        await pool.query('UPDATE contracts SET deadline_date = $1 WHERE id = $2', [dl, c.id]);
      }
    }
  } catch (err) {
    console.warn('[DB] Warning updating contract deadlines:', err.message);
  }

  // Таблица исходящих субподрядов (1 входящая заявка -> N исполнителей)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_subcontracts (
      id                 SERIAL PRIMARY KEY,
      task_id            TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      contractor_id      INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
      work_type          TEXT NOT NULL,
      status             TEXT NOT NULL DEFAULT 'assigned',
      assigned_date      DATE DEFAULT CURRENT_DATE,
      deadline           DATE,
      date_start         DATE,
      date_finish        DATE,
      price_agreed       NUMERIC DEFAULT 0,
      specialist_id      INTEGER REFERENCES specialists(id) ON DELETE SET NULL,
      installer_fio      TEXT,
      installer_phone    TEXT,
      installer_passport TEXT,
      auto_number        TEXT,
      tmc_issued         JSONB DEFAULT '[]',
      report_photos      JSONB DEFAULT '[]',
      cable_journal      TEXT,
      comment            TEXT,
      created_at         TIMESTAMPTZ DEFAULT NOW(),
      updated_at         TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_subcontracts_task_id ON task_subcontracts(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_subcontracts_contractor_id ON task_subcontracts(contractor_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_subcontracts_status ON task_subcontracts(status)`);

  // Добавляем новые колонки в существующую таблицу через ALTER (для безопасного обновления)
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS date_start DATE`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS date_finish DATE`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS contractor_name TEXT`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS contractor_inn TEXT`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS own_company_id INTEGER REFERENCES own_companies(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS contractor_contract_id INTEGER REFERENCES contractor_contracts(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS price_list_id INTEGER REFERENCES contractor_price_lists(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS calculation_details JSONB DEFAULT '{}'`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS ports_count INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS distance_km NUMERIC DEFAULT 0`);
  await pool.query(`ALTER TABLE task_subcontracts ADD COLUMN IF NOT EXISTS order_locked BOOLEAN DEFAULT false`);

  // Инициализация инфраструктуры договоров субподряда и прайс-листов
  try {
    await initSubcontractDms(pool);
  } catch (dmsErr) {
    console.error('[DB] Subcontract DMS post-subcontracts init error:', dmsErr.message);
  }

  // Реестр сформированных и прикрепленных документов
  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_documents (
      id              SERIAL PRIMARY KEY,
      task_id         TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      subcontract_id  INTEGER REFERENCES task_subcontracts(id) ON DELETE SET NULL,
      doc_type        TEXT NOT NULL,
      doc_number      TEXT,
      doc_date        DATE DEFAULT CURRENT_DATE,
      title           TEXT NOT NULL,
      file_url        TEXT NOT NULL,
      file_type       TEXT DEFAULT 'docx',
      meta            JSONB DEFAULT '{}',
      status          TEXT DEFAULT 'generated',
      created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_task_id ON task_documents(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_subcontract_id ON task_documents(subcontract_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_type ON task_documents(doc_type)`);
  await pool.query(`ALTER TABLE task_documents ALTER COLUMN task_id DROP NOT NULL`);
  await pool.query(`ALTER TABLE task_documents ALTER COLUMN file_url DROP NOT NULL`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS subcontract_contract_id INTEGER`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS doc_format TEXT DEFAULT 'word'`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS content_html TEXT`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS content_json JSONB`);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_contract_id ON task_documents(contract_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_subcontract_contract_id ON task_documents(subcontract_contract_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS document_templates (
      id              SERIAL PRIMARY KEY,
      code            TEXT UNIQUE NOT NULL,
      name            TEXT NOT NULL,
      category        TEXT NOT NULL,
      doc_format      TEXT NOT NULL DEFAULT 'word',
      description     TEXT,
      template_html   TEXT NOT NULL,
      default_meta    JSONB DEFAULT '{}',
      is_system       BOOLEAN DEFAULT FALSE,
      created_at      TIMESTAMPTZ DEFAULT NOW(),
      updated_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_doc_templates_code ON document_templates(code)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_doc_templates_category ON document_templates(category)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS remarks (
      id              TEXT PRIMARY KEY,
      task_id         TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      body            TEXT NOT NULL,
      link            TEXT DEFAULT '',
      created_by      INTEGER NOT NULL REFERENCES users(id),
      created_name    TEXT NOT NULL,
      created_at      TIMESTAMPTZ DEFAULT NOW(),
      resolved_at     TIMESTAMPTZ,
      resolved_by     INTEGER REFERENCES users(id),
      resolved_name   TEXT,
      resolution      TEXT,
      resolution_link TEXT
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_remarks_task ON remarks(task_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_rooms (
      id         SERIAL PRIMARY KEY,
      name       TEXT,
      type       TEXT NOT NULL DEFAULT 'direct',
      task_id    TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_rooms_task_id ON chat_rooms(task_id) WHERE task_id IS NOT NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_members (
      id        SERIAL PRIMARY KEY,
      room_id   INTEGER REFERENCES chat_rooms(id) ON DELETE CASCADE,
      user_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
      joined_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(room_id, user_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id           SERIAL PRIMARY KEY,
      room_id      INTEGER REFERENCES chat_rooms(id) ON DELETE CASCADE,
      sender_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
      message_text TEXT NOT NULL,
      attachments  JSONB DEFAULT '[]',
      created_at   TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_chat_messages_room_id ON chat_messages(room_id, created_at)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
      id         SERIAL PRIMARY KEY,
      user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
      title      TEXT NOT NULL,
      body       TEXT,
      link       TEXT,
      is_read    BOOLEAN DEFAULT false,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS user_push_tokens (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
      token       TEXT NOT NULL UNIQUE,
      platform    TEXT DEFAULT 'android',
      app_version TEXT,
      updated_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_id ON user_push_tokens(user_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_attachments (
      id            SERIAL PRIMARY KEY,
      task_id       TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      type          TEXT NOT NULL,
      file_path     TEXT NOT NULL,
      original_name TEXT,
      mime_type     TEXT,
      size_bytes    INTEGER,
      uploaded_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
      comment       TEXT,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_attachments_task_id ON task_attachments(task_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_items (
      id                SERIAL PRIMARY KEY,
      task_id           TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      work_type         TEXT NOT NULL,
      quantity          NUMERIC DEFAULT 1,
      unit              TEXT DEFAULT 'шт.',
      price_customer    NUMERIC DEFAULT 0,
      amount_customer   NUMERIC DEFAULT 0,
      contractor_id     INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
      contractor_name   TEXT,
      price_contractor  NUMERIC DEFAULT 0,
      amount_contractor NUMERIC DEFAULT 0,
      distance_km       NUMERIC DEFAULT 0,
      status            TEXT DEFAULT 'pending',
      comment           TEXT,
      created_at        TIMESTAMPTZ DEFAULT NOW(),
      updated_at        TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_items_task_id ON task_items(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_items_contractor_id ON task_items(contractor_id)`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS article TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS supplier TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS article_plan TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS article_fact TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS shipment_date DATE`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS shipment_method TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS manufacturer TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS supplier_contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_items_supplier_contractor ON task_items(supplier_contractor_id)`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS source TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS demand_name TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS sort_order NUMERIC`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_items_sort_order ON task_items(task_id, sort_order)`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS pos_label TEXT`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS parent_item_id INTEGER REFERENCES task_items(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_items_parent_id ON task_items(parent_item_id)`);


  await pool.query(`
    CREATE TABLE IF NOT EXISTS powers_of_attorney (
      id              SERIAL PRIMARY KEY,
      number          TEXT NOT NULL,
      issue_date      DATE,
      valid_until     DATE,
      person_name     TEXT NOT NULL,
      specialist_id   INTEGER REFERENCES specialists(id) ON DELETE SET NULL,
      contractor_name TEXT,
      organization    TEXT,
      status          TEXT DEFAULT 'active',
      created_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`ALTER TABLE task_documents ADD COLUMN IF NOT EXISTS poa_id INTEGER REFERENCES powers_of_attorney(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_docs_poa_id ON task_documents(poa_id)`);
  await pool.query(`ALTER TABLE powers_of_attorney ADD COLUMN IF NOT EXISTS scan_url TEXT`);
  await pool.query(`ALTER TABLE powers_of_attorney ADD COLUMN IF NOT EXISTS document_id INTEGER`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_poa_specialist ON powers_of_attorney(specialist_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_poa_person ON powers_of_attorney(person_name)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_poa_valid_until ON powers_of_attorney(valid_until)`);
  await pool.query(`ALTER TABLE powers_of_attorney ADD COLUMN IF NOT EXISTS contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_poa_contractor_id ON powers_of_attorney(contractor_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS invoices (
      id            SERIAL PRIMARY KEY,
      task_id       TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      doc_type      TEXT NOT NULL DEFAULT 'invoice',
      version       INTEGER NOT NULL DEFAULT 1,
      status        TEXT NOT NULL DEFAULT 'draft',
      amount        NUMERIC,
      snapshot      JSONB,
      issued_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
      issued_at     TIMESTAMPTZ,
      approved_at   TIMESTAMPTZ,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_invoices_task_id ON invoices(task_id)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_ports (
      id            SERIAL PRIMARY KEY,
      task_id       TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      port_number   TEXT,
      patch_panel   TEXT,
      room          TEXT,
      marking       TEXT,
      cable_length  NUMERIC,
      cabinet       TEXT,
      unit          TEXT,
      crimping      TEXT,
      testing_status TEXT,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_ports_task_id ON task_ports(task_id)`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS cabinet TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS unit TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS crimping TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS testing_status TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS building TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS floor TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS cable_mark TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS outlet_marking TEXT`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS notes TEXT`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS smr_actual_end_date DATE`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS contractor_id INTEGER`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS split_part INTEGER DEFAULT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_tasks_parent_task_id ON tasks(parent_task_id)`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS contractor_id INTEGER DEFAULT NULL`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS contractor_name TEXT DEFAULT NULL`);
  await pool.query(`ALTER TABLE task_ports ADD COLUMN IF NOT EXISTS source_task_id TEXT DEFAULT NULL`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_checklists (
      id                          SERIAL PRIMARY KEY,
      task_id                     TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      inspection_date             DATE,
      zno_number                  TEXT,
      address                     TEXT,
      room_name                   TEXT,
      inspector_name              TEXT,
      sbs_contact                 TEXT,
      work_type                   TEXT,
      ports_install_qty           INTEGER DEFAULT 0,
      ports_relocate_qty          INTEGER DEFAULT 0,
      ports_dismantle_qty         INTEGER DEFAULT 0,
      ports_restore_qty           INTEGER DEFAULT 0,
      mount_surface               TEXT,
      has_floor_hatches           BOOLEAN DEFAULT false,
      has_drops                   BOOLEAN DEFAULT false,
      outlet_surface              TEXT,
      table_exists                BOOLEAN DEFAULT false,
      workplace_occupied          BOOLEAN DEFAULT false,
      table_install_date          DATE,
      raised_floor                BOOLEAN DEFAULT false,
      ceiling_height_mm           INTEGER DEFAULT 0,
      has_interfloor_pass         BOOLEAN DEFAULT false,
      interfloor_has_space        BOOLEAN DEFAULT false,
      has_metal_tray              BOOLEAN DEFAULT false,
      metal_tray_has_space        BOOLEAN DEFAULT false,
      has_trunking                BOOLEAN DEFAULT false,
      trunking_brand_size         TEXT,
      trunking_size               TEXT,
      trunking_install_needed     BOOLEAN DEFAULT false,
      trunking_install_meters     NUMERIC DEFAULT 0,
      electric_sockets_ready      BOOLEAN DEFAULT false,
      electric_sockets_mount_type TEXT,
      has_server_room             BOOLEAN DEFAULT false,
      server_room_info            TEXT,
      has_telecom_rack            BOOLEAN DEFAULT false,
      telecom_rack_info           TEXT,
      patch_panel_install_needed  BOOLEAN DEFAULT false,
      free_patch_panel_num        TEXT,
      ports_marking               TEXT,
      materials_needed            BOOLEAN DEFAULT false,
      mat_patch_panels_qty        INTEGER DEFAULT 0,
      mat_cable_organizers_qty    INTEGER DEFAULT 0,
      mat_keystone_black_qty      INTEGER DEFAULT 0,
      mat_keystone_white_qty      INTEGER DEFAULT 0,
      mat_faceplates_frames_qty   INTEGER DEFAULT 0,
      mat_cable_meters            NUMERIC DEFAULT 0,
      mat_surface_boxes_qty       INTEGER DEFAULT 0,
      notes                       TEXT,
      raw_checklist_data          JSONB DEFAULT '{}',
      created_by                  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at                  TIMESTAMPTZ DEFAULT NOW(),
      updated_at                  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_checklists_task_id ON task_checklists(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_checklists_zno ON task_checklists(zno_number)`);

  // Дополнительные колонки для task_checklists
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS ports_install INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS ports_move INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS ports_dismantle INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS ports_restore INTEGER DEFAULT 0`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS surface_type TEXT`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS socket_surface TEXT`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS ceiling_height NUMERIC DEFAULT 2.5`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS has_cable_channel BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS cable_channel_size TEXT`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS add_cable_channel_needed BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS add_cable_channel_meters NUMERIC DEFAULT 0`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS has_tray BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS has_floor_passage BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS has_server_room BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS has_telecom_closet BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS patch_panel_needed BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS patch_panel_free_num TEXT`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS port_marking TEXT`);
  await pool.query(`ALTER TABLE task_checklists ADD COLUMN IF NOT EXISTS raw_checklist_json JSONB DEFAULT '{}'`);

  // Таблица переписки с ИИ-ассистентом
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ai_messages (
      id          SERIAL PRIMARY KEY,
      user_id     INTEGER REFERENCES users(id) ON DELETE CASCADE,
      mode        TEXT NOT NULL,          -- analytics | forecast | tech | general | parse_devices
      role        TEXT NOT NULL,          -- user | assistant
      content     TEXT NOT NULL,
      tokens_used INTEGER DEFAULT 0,
      created_at  TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_msg_user ON ai_messages(user_id, created_at)`);
  await pool.query(`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS rating TEXT`);
  await pool.query(`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS rating_comment TEXT`);
  await pool.query(`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS image_url TEXT`);
  await pool.query(`ALTER TABLE ai_messages ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_ai_msg_rating ON ai_messages(rating)`);

  // 1. Таблица материалов (ТМЦ)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS materials (
      id              SERIAL PRIMARY KEY,
      code            TEXT UNIQUE NOT NULL,
      name            TEXT NOT NULL,
      category        TEXT,                   -- 'cable', 'conduit', 'keystone', 'patchcord', 'hardware', 'box'
      unit            TEXT NOT NULL DEFAULT 'шт',
      package_qty     NUMERIC DEFAULT 1,     -- норма отгрузки / квант (бухта 305м, хлыст 2м)
      package_unit    TEXT,                   -- 'бухта 305м', 'хлыст 2м', 'упаковка 100шт'
      price_default   NUMERIC DEFAULT 0,
      min_stock_alert NUMERIC DEFAULT 0,     -- неснижаемый порог остатка
      is_active       BOOLEAN DEFAULT true,
      created_at      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_materials_code ON materials(code)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_materials_category ON materials(category)`);
  await pool.query(`ALTER TABLE materials ADD COLUMN IF NOT EXISTS manufacturer TEXT`);
  await pool.query(`ALTER TABLE materials ADD COLUMN IF NOT EXISTS is_equipment BOOLEAN DEFAULT false`);
  await pool.query(`UPDATE materials SET is_equipment = true WHERE is_equipment IS NOT TRUE AND LOWER(COALESCE(category, '')) LIKE '%оборудован%'`);
  await pool.query(`ALTER TABLE task_items ADD COLUMN IF NOT EXISTS material_id INTEGER REFERENCES materials(id) ON DELETE SET NULL`);

  // 2. Таблица складов (центральные, региональные, виртуальные склады подрядчиков)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS warehouses (
      id            SERIAL PRIMARY KEY,
      name          TEXT NOT NULL,
      type          TEXT NOT NULL DEFAULT 'contractor', -- 'central', 'regional', 'contractor', 'transit'
      contractor_id INTEGER REFERENCES contractors(id) ON DELETE CASCADE,
      region        TEXT,
      address       TEXT,
      is_active     BOOLEAN DEFAULT true,
      created_at    TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_warehouses_contractor ON warehouses(contractor_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_warehouses_type ON warehouses(type)`);

  // 3. Остатки ТМЦ на складах / у подрядчиков
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_balances (
      id             SERIAL PRIMARY KEY,
      warehouse_id   INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
      material_id    INTEGER NOT NULL REFERENCES materials(id) ON DELETE CASCADE,
      quantity       NUMERIC NOT NULL DEFAULT 0,  -- фактический остаток
      reserved_qty   NUMERIC NOT NULL DEFAULT 0,  -- зарезервировано под заявки
      in_transit_qty NUMERIC NOT NULL DEFAULT 0,  -- в пути
      updated_at     TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(warehouse_id, material_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_stock_balances_wh ON stock_balances(warehouse_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_stock_balances_mat ON stock_balances(material_id)`);

  // 4. Журнал товародвижений
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id                  SERIAL PRIMARY KEY,
      movement_type       TEXT NOT NULL,      -- 'receipt', 'transfer', 'task_consumption', 'return', 'adjustment'
      source_warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE SET NULL,
      target_warehouse_id INTEGER REFERENCES warehouses(id) ON DELETE SET NULL,
      task_id             TEXT REFERENCES tasks(id) ON DELETE SET NULL,
      status              TEXT NOT NULL DEFAULT 'completed', -- 'draft', 'in_transit', 'completed', 'cancelled'
      doc_number          TEXT,
      comment             TEXT,
      created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
      confirmed_by        INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at          TIMESTAMPTZ DEFAULT NOW(),
      confirmed_at        TIMESTAMPTZ
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_stock_movements_task ON stock_movements(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_stock_movements_type ON stock_movements(movement_type)`);

  // 5. Позиции товародвижения
  await pool.query(`
    CREATE TABLE IF NOT EXISTS stock_movement_items (
      id          SERIAL PRIMARY KEY,
      movement_id INTEGER NOT NULL REFERENCES stock_movements(id) ON DELETE CASCADE,
      material_id INTEGER NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
      quantity    NUMERIC NOT NULL,
      unit_price  NUMERIC DEFAULT 0
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_stock_movement_items_mov ON stock_movement_items(movement_id)`);

  // 6. Спецификация материалов заявки (план по типовику vs факт подрядчика)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS task_materials (
      id             SERIAL PRIMARY KEY,
      task_id        TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      material_id    INTEGER NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
      plan_qty       NUMERIC NOT NULL DEFAULT 0,
      fact_qty       NUMERIC DEFAULT 0,
      calc_details   TEXT,
      source         TEXT DEFAULT 'template', -- 'template', 'ai', 'manual'
      is_written_off BOOLEAN DEFAULT false,
      written_off_at TIMESTAMPTZ,
      UNIQUE(task_id, material_id)
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_materials_task ON task_materials(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_materials_mat ON task_materials(material_id)`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS supplier TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS supplier_contractor_id INTEGER REFERENCES contractors(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_materials_supplier_contractor ON task_materials(supplier_contractor_id)`);
  await pool.query(`ALTER TABLE task_materials ALTER COLUMN material_id DROP NOT NULL`);
  await pool.query(`ALTER TABLE task_materials ALTER COLUMN plan_qty DROP NOT NULL`);
  await pool.query(`ALTER TABLE task_materials DROP CONSTRAINT IF EXISTS task_materials_task_id_material_id_key`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS pos_num TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS item_name TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS model TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS article TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS unit TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS price NUMERIC`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS total_price NUMERIC`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS mass_kg NUMERIC`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS note TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS manufacturer TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS shipment_method TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS demand_name TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS is_equipment BOOLEAN DEFAULT false`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS serial_number TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS installation_location TEXT`);
  await pool.query(`ALTER TABLE task_materials ADD COLUMN IF NOT EXISTS task_item_id INTEGER REFERENCES task_items(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_task_materials_task_item_id ON task_materials(task_item_id)`);

  // 7. Поставщики ТМЦ
  await pool.query(`
    CREATE TABLE IF NOT EXISTS suppliers (
      id               SERIAL PRIMARY KEY,
      name             TEXT NOT NULL,
      contact          TEXT,
      phone            TEXT,
      email            TEXT,
      lead_time_days   INTEGER DEFAULT 14,
      min_order_amount NUMERIC DEFAULT 0,
      is_active        BOOLEAN DEFAULT true,
      created_at       TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  // 8. Заказы поставщикам
  await pool.query(`
    CREATE TABLE IF NOT EXISTS purchase_orders (
      id                     SERIAL PRIMARY KEY,
      order_number           TEXT UNIQUE NOT NULL,
      supplier_id            INTEGER REFERENCES suppliers(id) ON DELETE SET NULL,
      target_warehouse_id    INTEGER REFERENCES warehouses(id) ON DELETE SET NULL,
      status                 TEXT NOT NULL DEFAULT 'draft', -- 'draft', 'ordered', 'in_transit', 'received', 'cancelled'
      total_amount           NUMERIC DEFAULT 0,
      order_date             DATE DEFAULT CURRENT_DATE,
      expected_delivery_date DATE,
      received_date          DATE,
      notes                  TEXT,
      created_by             INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at             TIMESTAMPTZ DEFAULT NOW(),
      updated_at             TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status)`);

  // 9. Позиции заказа поставщику
  await pool.query(`
    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id                SERIAL PRIMARY KEY,
      purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      material_id       INTEGER NOT NULL REFERENCES materials(id) ON DELETE RESTRICT,
      quantity          NUMERIC NOT NULL,
      package_units     NUMERIC DEFAULT 1,
      unit_price        NUMERIC DEFAULT 0,
      total_price       NUMERIC DEFAULT 0
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po ON purchase_order_items(purchase_order_id)`);

  // 10. Отгрузки материалов (минимальная модель material_shipments, material_shipment_items — задачи 5.1–5.4)
  await pool.query(`
    CREATE TABLE IF NOT EXISTS material_shipments (
      id                  SERIAL PRIMARY KEY,
      task_id             TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      shipment_number     TEXT NOT NULL,
      shipment_date       DATE DEFAULT CURRENT_DATE,
      status              TEXT NOT NULL DEFAULT 'draft', -- 'draft', 'shipped', 'accepted', 'accepted_discrepancy', 'rejected'
      carrier             TEXT, -- перевозчик / способ доставки
      comment             TEXT,
      created_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at          TIMESTAMPTZ DEFAULT NOW(),
      shipped_by          INTEGER REFERENCES users(id) ON DELETE SET NULL,
      shipped_at          TIMESTAMPTZ,
      accepted_by         INTEGER REFERENCES users(id) ON DELETE SET NULL,
      accepted_at         TIMESTAMPTZ,
      acceptance_result   TEXT, -- 'full', 'discrepancy', 'rejected'
      acceptance_comment  TEXT,
      logist_accepted_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      logist_accepted_at  TIMESTAMPTZ,
      updated_at          TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipments_task ON material_shipments(task_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipments_status ON material_shipments(status)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipments_date ON material_shipments(shipment_date)`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS material_shipment_items (
      id                              SERIAL PRIMARY KEY,
      shipment_id                     INTEGER NOT NULL REFERENCES material_shipments(id) ON DELETE CASCADE,
      task_item_id                    INTEGER REFERENCES task_items(id) ON DELETE SET NULL,
      task_material_id                INTEGER REFERENCES task_materials(id) ON DELETE SET NULL,
      shipped_qty                     NUMERIC NOT NULL CHECK (shipped_qty > 0),
      accepted_qty                    NUMERIC DEFAULT NULL,
      fact_qty                        NUMERIC DEFAULT NULL,
      item_name_snapshot              TEXT NOT NULL,
      article_snapshot                TEXT,
      manufacturer_snapshot           TEXT,
      unit_snapshot                   TEXT DEFAULT 'шт.',
      source_snapshot                 TEXT,
      supplier_snapshot               TEXT,
      supplier_contractor_id_snapshot INTEGER REFERENCES contractors(id) ON DELETE SET NULL,
      price_snapshot                  NUMERIC DEFAULT 0,
      created_at                      TIMESTAMPTZ DEFAULT NOW()
    )
  `);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipment_items_shipment ON material_shipment_items(shipment_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipment_items_task_item ON material_shipment_items(task_item_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS idx_material_shipment_items_task_material ON material_shipment_items(task_material_id)`);
  await pool.query(`ALTER TABLE material_shipment_items ADD COLUMN IF NOT EXISTS discrepancy_reason TEXT`);
  await pool.query(`ALTER TABLE material_shipments ADD COLUMN IF NOT EXISTS logist_accepted_by INTEGER REFERENCES users(id) ON DELETE SET NULL`);
  await pool.query(`ALTER TABLE material_shipments ADD COLUMN IF NOT EXISTS logist_accepted_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE material_shipments ADD COLUMN IF NOT EXISTS waybill_number TEXT`);
  await pool.query(`ALTER TABLE material_shipments ADD COLUMN IF NOT EXISTS delivery_cost NUMERIC DEFAULT 0`);

  await seedMaterialsAndWarehouses();

  const userCount = await pool.query('SELECT COUNT(*) FROM users');
  if (parseInt(userCount.rows[0].count) === 0) {
    const initialAdminUsername = String(process.env.INITIAL_ADMIN_USERNAME || '').trim();
    const initialAdminPassword = String(process.env.INITIAL_ADMIN_PASSWORD || '');
    if (!initialAdminUsername || !initialAdminPassword) {
      console.warn('Initial admin not created: set INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD for cold initialization');
    } else {
      const salt = await bcrypt.genSalt(10);
      const hash = await bcrypt.hash(initialAdminPassword, salt);
      await pool.query(
        'INSERT INTO users (username, password_hash, role, full_name) VALUES ($1, $2, $3, $4)',
        [initialAdminUsername, hash, 'admin', String(process.env.INITIAL_ADMIN_FULL_NAME || 'Администратор').trim()]
      );
      console.log('Initial admin user created from environment configuration');
    }
  }

  if (process.env.ALLOW_DEMO_SEED === 'true') {
    try {
      await pool.query(`
        UPDATE tasks SET stage = CASE
          WHEN LOWER(COALESCE(oplata, '')) ~ '(оплач|да|\\+)' OR status = 'paid' OR LOWER(COALESCE(id_status, '')) ~ 'оплач' THEN 'payment'
          WHEN LOWER(COALESCE(priemka, '')) ~ '(принят|да|\\+)' OR status = 'done' OR LOWER(COALESCE(id_status, '')) ~ 'принят' THEN 'acceptance'
          WHEN fact > 0 AND in_order > 0 AND fact >= in_order THEN 'control'
          WHEN data_vyhoda IS NOT NULL OR fact > 0 OR status = 'progress' THEN 'install'
          WHEN obsledovanie IS NOT NULL AND obsledovanie NOT IN ('', '-', 'нет') THEN 'survey'
          ELSE 'request'
        END
        WHERE stage IS NULL OR stage = '' OR (stage = 'install' AND status = 'pending' AND fact = 0 AND data_vyhoda IS NULL);
      `);
      await pool.query(`
        UPDATE tasks SET stage_num = CASE
          WHEN LOWER(COALESCE(oplata, '')) ~ '(оплач|да|\\+)' OR status = 'paid' OR LOWER(COALESCE(id_status, '')) ~ 'оплач' THEN 9
          WHEN LOWER(COALESCE(priemka, '')) ~ '(принят|да|\\+)' OR status = 'done' OR LOWER(COALESCE(id_status, '')) ~ 'принят' THEN 7
          WHEN stage = 'payment' THEN 7
          WHEN stage = 'acceptance' THEN 6
          WHEN stage = 'control' THEN 3
          WHEN stage = 'install' OR stage = 'survey' THEN 1
          ELSE 0
        END
        WHERE stage_num IS NULL OR stage_num = 0;
      `);

      await pool.query(`
        UPDATE tasks SET macro_status = CASE
          WHEN stage_num >= 9 OR LOWER(COALESCE(oplata, '')) ~ '(оплач|да|\\+)' OR status = 'paid' THEN 'paid'
          WHEN stage_num >= 7 OR LOWER(COALESCE(priemka, '')) ~ '(принят|да|\\+)' OR status = 'done' THEN 'accepted'
          WHEN stage_num = 6 THEN 'id_delivered'
          WHEN stage_num = 5 THEN 'id_in_progress'
          WHEN stage_num = 4 OR stage_num = 3 THEN 'install'
          WHEN stage_num = 2 OR stage_num = 1 THEN 'assigned'
          ELSE 'new'
        END
        WHERE macro_status IS NULL OR macro_status = 'new';
      `);

      // Исправление рассинхрона: если подрядчик или ПМ назначен, задача не может быть в 'pending' ("Не распределено")
      await pool.query(`
        UPDATE tasks
        SET status = 'progress',
            macro_status = CASE WHEN macro_status IS NULL OR macro_status = 'new' THEN 'assigned' ELSE macro_status END,
            stage_num = CASE WHEN stage_num IS NULL OR stage_num = 0 THEN 1 ELSE stage_num END
        WHERE status = 'pending'
          AND (
            (contractor IS NOT NULL AND TRIM(contractor) != '')
            OR (assignee IS NOT NULL AND TRIM(assignee) != '')
          );
      `);
    } catch(err) {
      console.error('Stage/macro_status backfill migration error:', err.message);
    }

    // Автоматический импорт договоров при первой инициализации
    try {
      const { rows: contractCount } = await pool.query('SELECT COUNT(*) as cnt FROM contracts');
      if (parseInt(contractCount[0]?.cnt || 0, 10) === 0) {
        const excelPath = path.join(process.cwd(), 'Reestr_kontraktov_ot_14_10_2017.xlsx');
        if (fs.existsSync(excelPath)) {
          console.log('[DB] Реестр договоров пуст, запускаем автоматический импорт...');
          const { importContractsFromExcel } = await import('../services/contractsImporter.js');
          const res = await importContractsFromExcel(excelPath, pool);
          console.log(`[DB] Автоимпорт договоров завершен: импортировано ${res.importedCount} шт.`);
        }
      }
    } catch (err) {
      console.warn('[DB] Пропуск автоимпорта договоров:', err.message);
    }
  } else {
    console.log('[DB] Пропущен массовый пересчет stage/status задач и автоимпорт договоров (ALLOW_DEMO_SEED !== "true", режим защиты боевой БД)');
  }

  // Идемпотентное самовосстановление связей users ↔ specialists ↔ contractors ↔ task_subcontracts
  try {
    await autoHealEntityLinks(pool);
  } catch (err) {
    console.warn('[DB] Предупреждение при самовосстановлении связей:', err.message);
  }

  // Синхронизация последовательностей ID для исключения duplicate key при вставках
  try {
    await syncDatabaseSequences(pool);
  } catch (err) {
    console.warn('[DB] Ошибка синхронизации последовательностей:', err.message);
  }

  console.log('DB initialized');
}

export async function seedMaterialsAndWarehouses() {
  try {
    if (process.env.ALLOW_DEMO_SEED === 'true') {
      // 1. Создаем Центральный склад по умолчанию
      await pool.query(`
        INSERT INTO warehouses (name, type, region, address)
        SELECT 'Центральный склад', 'central', 'Москва', 'г. Москва'
        WHERE NOT EXISTS (SELECT 1 FROM warehouses WHERE type = 'central');
      `);

      // 2. Создаем виртуальные склады для всех подрядчиков
      await pool.query(`
        INSERT INTO warehouses (name, type, contractor_id)
        SELECT 'Склад ' || name_short, 'contractor', id
        FROM contractors
        WHERE id NOT IN (SELECT contractor_id FROM warehouses WHERE contractor_id IS NOT NULL);
      `);

      // 3. Базовый справочник материалов СКС (типовик Сбера)
      const defaultMaterials = [
        { code: 'CABLE-UTP-5E-CU', name: 'Кабель UTP 4 пары Cat.5e Cu (бухта 305м)', category: 'cable', unit: 'м', package_qty: 305, package_unit: 'бухта 305м', price: 45, min_alert: 610 },
        { code: 'KEYSTONE-RJ45-5E', name: 'Модуль Keystone RJ-45 Cat.5e UTP', category: 'keystone', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 120, min_alert: 50 },
        { code: 'PATCH-CORD-2M', name: 'Патч-корд UTP Cat.5e 2.0м', category: 'patchcord', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 150, min_alert: 40 },
        { code: 'PATCH-CORD-1M', name: 'Патч-корд UTP Cat.5e 1.0м', category: 'patchcord', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 110, min_alert: 40 },
        { code: 'FACEPLATE-1P', name: 'Лицевая панель / рамка суппорта 1 порт', category: 'hardware', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 80, min_alert: 30 },
        { code: 'SURFACE-BOX-1P', name: 'Коробка накладная 1 порт RJ-45', category: 'box', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 95, min_alert: 30 },
        { code: 'CORRUGATED-16', name: 'Труба гофрированная ПВХ ф16 с протяжкой', category: 'conduit', unit: 'м', package_qty: 100, package_unit: 'бухта 100м', price: 15, min_alert: 200 },
        { code: 'CABLE-TRUNK-40X25', name: 'Кабель-канал 40х25 мм с крышкой (хлыст 2м)', category: 'conduit', unit: 'м', package_qty: 2, package_unit: 'хлыст 2м', price: 110, min_alert: 40 },
        { code: 'CABLE-TRUNK-25X16', name: 'Кабель-канал 25х16 мм с крышкой (хлыст 2м)', category: 'conduit', unit: 'м', package_qty: 2, package_unit: 'хлыст 2м', price: 75, min_alert: 40 },
        { code: 'PATCH-PANEL-24', name: 'Патч-панель 19" 1U 24 порта Cat.5e', category: 'hardware', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 2800, min_alert: 5 },
        { code: 'CABLE-ORG-1U', name: 'Кабельный органайзер 19" 1U', category: 'hardware', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 650, min_alert: 5 },
        { code: 'MARKING-LABEL', name: 'Маркировочные этикетки / бирки', category: 'hardware', unit: 'шт', package_qty: 1, package_unit: 'шт', price: 5, min_alert: 100 }
      ];

      for (const m of defaultMaterials) {
        await pool.query(`
          INSERT INTO materials (code, name, category, unit, package_qty, package_unit, price_default, min_stock_alert)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          ON CONFLICT (code) DO UPDATE SET
            name = EXCLUDED.name,
            category = EXCLUDED.category,
            unit = EXCLUDED.unit,
            package_qty = EXCLUDED.package_qty,
            package_unit = EXCLUDED.package_unit
        `, [m.code, m.name, m.category, m.unit, m.package_qty, m.package_unit, m.price, m.min_alert]);
      }

      // 4. Базовые поставщики ТМЦ
      const defaultSuppliers = [
        { name: 'ТД ТЕЛЕКОМ-СНАБ', contact: 'Иванов С.В.', phone: '+7 (495) 123-45-67', email: 'sales@telecom-snab.ru', lead_time_days: 14, min_order: 50000 },
        { name: 'ЛКС Кабель-Системы', contact: 'Петрова Е.А.', phone: '+7 (495) 765-43-21', email: 'orders@lks-cable.ru', lead_time_days: 10, min_order: 30000 },
        { name: 'СпецЭлектроКомплект', contact: 'Смирнов Д.М.', phone: '+7 (812) 555-88-99', email: 'zakaz@specelectro.ru', lead_time_days: 7, min_order: 15000 }
      ];

      for (const s of defaultSuppliers) {
        await pool.query(`
          INSERT INTO suppliers (name, contact, phone, email, lead_time_days, min_order_amount)
          SELECT $1, $2, $3, $4, $5, $6
          WHERE NOT EXISTS (SELECT 1 FROM suppliers WHERE name = $1);
        `, [s.name, s.contact, s.phone, s.email, s.lead_time_days, s.min_order]);
      }
    } else {
      console.log('[DB] Пропущен демо-сид складов, материалов и поставщиков (ALLOW_DEMO_SEED !== "true", режим защиты боевой БД)');
    }

    // 5. Безопасные витрины данных для ИИ (AI Read-Only Views)
    await pool.query(`
      CREATE OR REPLACE VIEW v_ai_users AS
      SELECT id, full_name, username, role, phone, email, created_at
      FROM users;
    `);

    await pool.query(`
      CREATE OR REPLACE VIEW v_ai_tasks AS
      SELECT id, sheet, region, address, clean_address, work_type, tip_obj, date_zayavki,
             deadline, data_vyhoda, manager, contact, contractor, assignee, controller,
             status, priority, overdue_days, stage, amount, priemka, oplata, id_status,
             comment, excel_comment, date_vnesen
      FROM tasks
      WHERE archived = false;
    `);

    await pool.query(`
      CREATE OR REPLACE VIEW v_ai_contractors AS
      SELECT id, inn, name_short, name_full, director, phone, email, status, type
      FROM contractors;
    `);

    await pool.query(`
      CREATE OR REPLACE VIEW v_ai_stock AS
      SELECT m.id AS material_id, m.code AS material_code, m.name AS material_name,
             m.category, m.unit, w.name AS warehouse_name, w.type AS warehouse_type,
             COALESCE(sb.quantity, 0) AS total_quantity,
             COALESCE(sb.reserved_qty, 0) AS reserved_qty,
             (COALESCE(sb.quantity, 0) - COALESCE(sb.reserved_qty, 0)) AS free_stock
      FROM stock_balances sb
      JOIN materials m ON m.id = sb.material_id
      JOIN warehouses w ON w.id = sb.warehouse_id;
    `);

    await pool.query(`
      CREATE OR REPLACE VIEW v_ai_remarks AS
      SELECT r.id, r.task_id, r.body, r.created_name, r.created_at, r.resolved_at,
             t.region, t.address, t.contractor, t.assignee
      FROM remarks r
      JOIN tasks t ON t.id = r.task_id
      WHERE t.archived = false;
    `);

    console.log('[DB] Безопасные витрины данных v_ai_* успешно инициализированы');

    // Волна 4: последовательность заказов, уникальные индексы и ON DELETE SET NULL для remarks
    await pool.query(`CREATE SEQUENCE IF NOT EXISTS purchase_order_seq`);
    await pool.query(`ALTER TABLE contractor_contracts ADD COLUMN IF NOT EXISTS terms_json JSONB DEFAULT '{}'::jsonb`).catch(() => {});
    for (const ddl of [
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_version ON invoices(task_id, doc_type, version)`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_agreements_number ON contract_agreements(contract_id, agreement_number) WHERE agreement_number IS NOT NULL`,
      `CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username_lower ON users(LOWER(username))`
    ]) {
      try {
        await pool.query(ddl);
      } catch (idxErr) {
        console.warn('[DB] Индекс пропущен (возможны дубли):', idxErr.message);
      }
    }
    try {
      await pool.query(`ALTER TABLE remarks ALTER COLUMN created_by DROP NOT NULL`);
      await pool.query(`
        ALTER TABLE remarks DROP CONSTRAINT IF EXISTS remarks_created_by_fkey,
          ADD CONSTRAINT remarks_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      `);
      await pool.query(`
        ALTER TABLE remarks DROP CONSTRAINT IF EXISTS remarks_resolved_by_fkey,
          ADD CONSTRAINT remarks_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE SET NULL
      `);
    } catch (fkErr) {
      console.warn('[DB] Remarks FK update warning:', fkErr.message);
    }

    // EXT-3: Идемпотентная авто-сшивка существующих пользователей и специалистов по ФИО
    await syncExistingUsersAndSpecialists(pool);

    try {
      if (process.env.ALLOW_DEMO_SEED === 'true') {
        const { syncSubcontractsForTasks } = await import('../scripts/sync_task_subcontracts.js');
        await syncSubcontractsForTasks(pool);
      }
      const { seedTemplates } = await import('../scripts/seed_document_templates.js');
      await seedTemplates();
    } catch (e) {
      console.error('[DB] Subcontracts / Templates auto-sync error:', e.message);
    }
  } catch (err) {
    console.error('[DB] Ошибка сидирования материалов/складов:', err);
  }
}

export async function syncExistingUsersAndSpecialists(dbPool = pool) {
  try {
    const { rows: matches } = await dbPool.query(`
      SELECT u.id AS u_id, s.id AS s_id,
             u.full_name AS u_full_name, s.full_name AS s_full_name,
             u.contractor_id AS u_contractor_id, s.contractor_id AS s_contractor_id,
             u.phone AS u_phone, s.phone AS s_phone,
             u.passport_series_number AS u_pass_num, s.passport_series_number AS s_pass_num,
             u.passport_issued_by AS u_pass_issued, s.passport_issued_by AS s_pass_issued,
             u.passport_code AS u_pass_code, s.passport_code AS s_pass_code
      FROM users u
      JOIN specialists s ON (
        u.specialist_id = s.id OR
        s.user_id = u.id OR
        (
          u.specialist_id IS NULL
          AND s.user_id IS NULL
          AND LOWER(COALESCE(u.role, '')) IN ('installer', 'worker')
          AND LOWER(TRIM(u.full_name)) = LOWER(TRIM(s.full_name))
          AND (SELECT COUNT(*) FROM specialists s2 WHERE LOWER(TRIM(s2.full_name)) = LOWER(TRIM(s.full_name))) = 1
        )
      )
      WHERE u.full_name IS NOT NULL AND TRIM(u.full_name) != ''
    `);

    for (const r of matches) {
      const mergedContractorId = r.u_contractor_id || r.s_contractor_id || null;
      const mergedPhone = (r.u_phone && r.u_phone.trim()) || (r.s_phone && r.s_phone.trim()) || null;
      const mergedPassNum = (r.u_pass_num && r.u_pass_num.trim()) || (r.s_pass_num && r.s_pass_num.trim()) || null;
      const mergedPassIssued = (r.u_pass_issued && r.u_pass_issued.trim()) || (r.s_pass_issued && r.s_pass_issued.trim()) || null;
      const mergedPassCode = (r.u_pass_code && r.u_pass_code.trim()) || (r.s_pass_code && r.s_pass_code.trim()) || null;

      await dbPool.query(`
        UPDATE users SET
          specialist_id = COALESCE(specialist_id, $1),
          contractor_id = COALESCE(contractor_id, $2),
          phone = COALESCE(NULLIF(phone, ''), $3),
          passport_series_number = COALESCE(NULLIF(passport_series_number, ''), $4),
          passport_issued_by = COALESCE(NULLIF(passport_issued_by, ''), $5),
          passport_code = COALESCE(NULLIF(passport_code, ''), $6)
        WHERE id = $7
      `, [r.s_id, mergedContractorId, mergedPhone, mergedPassNum, mergedPassIssued, mergedPassCode, r.u_id]);

      await dbPool.query(`
        UPDATE specialists SET
          user_id = COALESCE(user_id, $1),
          contractor_id = COALESCE(contractor_id, $2),
          phone = COALESCE(NULLIF(phone, ''), $3),
          passport_series_number = COALESCE(NULLIF(passport_series_number, ''), $4),
          passport_issued_by = COALESCE(NULLIF(passport_issued_by, ''), $5),
          passport_code = COALESCE(NULLIF(passport_code, ''), $6)
        WHERE id = $7
      `, [r.u_id, mergedContractorId, mergedPhone, mergedPassNum, mergedPassIssued, mergedPassCode, r.s_id]);
    }
  } catch (err) {
    console.error('[DB] Ошибка авто-сшивки пользователей и специалистов:', err.message);
  }
}

export async function autoHealEntityLinks(dbPool = pool) {
  try {
    // 1. Связка users ↔ specialists по user_id / specialist_id / ФИО
    // 1.1 users.specialist_id IS NOT NULL -> specialists.user_id = users.id (не перезаписываем валидную привязку дублем)
    await dbPool.query(`
      WITH first_user_per_spec AS (
        SELECT DISTINCT ON (specialist_id) id AS user_id, specialist_id
        FROM users
        WHERE specialist_id IS NOT NULL
        ORDER BY specialist_id, id ASC
      )
      UPDATE specialists s
      SET user_id = f.user_id
      FROM first_user_per_spec f
      WHERE s.id = f.specialist_id
        AND (
          s.user_id IS NULL
          OR NOT EXISTS (
            SELECT 1 FROM users u2 WHERE u2.id = s.user_id AND u2.specialist_id = s.id
          )
        )
    `);

    // 1.2 specialists.user_id IS NOT NULL -> users.specialist_id = specialists.id
    await dbPool.query(`
      UPDATE users u
      SET specialist_id = s.id
      FROM specialists s
      WHERE s.user_id = u.id AND (u.specialist_id IS NULL OR u.specialist_id <> s.id)
    `);

    // 1.3 Роли installer/worker без specialist_id связываем со specialists по ФИО
    await dbPool.query(`
      UPDATE users u
      SET specialist_id = s.id
      FROM specialists s
      WHERE u.role IN ('installer', 'worker', 'foreman', 'master', 'contractor', 'subcontractor')
        AND u.specialist_id IS NULL
        AND u.full_name IS NOT NULL AND TRIM(u.full_name) <> ''
        AND LOWER(TRIM(s.full_name)) = LOWER(TRIM(u.full_name))
    `);

    await dbPool.query(`
      UPDATE specialists s
      SET user_id = u.id
      FROM users u
      WHERE u.role IN ('installer', 'worker', 'foreman', 'master', 'contractor', 'subcontractor')
        AND s.user_id IS NULL
        AND u.full_name IS NOT NULL AND TRIM(u.full_name) <> ''
        AND LOWER(TRIM(s.full_name)) = LOWER(TRIM(u.full_name))
    `);

    // 1.4 Сшивка powers_of_attorney.specialist_id по person_name
    await dbPool.query(`
      UPDATE powers_of_attorney p
      SET specialist_id = s.id
      FROM specialists s
      WHERE p.specialist_id IS NULL
        AND p.person_name IS NOT NULL AND TRIM(p.person_name) <> ''
        AND LOWER(TRIM(s.full_name)) = LOWER(TRIM(p.person_name))
    `);

    // 1.5 Сшивка powers_of_attorney.contractor_id по contractor_name
    await dbPool.query(`
      UPDATE powers_of_attorney p
      SET contractor_id = c.id
      FROM contractors c
      WHERE p.contractor_id IS NULL
        AND p.contractor_name IS NOT NULL AND TRIM(p.contractor_name) <> ''
        AND (
          LOWER(TRIM(c.name_short)) = LOWER(TRIM(p.contractor_name))
          OR LOWER(TRIM(c.name_full)) = LOWER(TRIM(p.contractor_name))
        )
    `);

    // 2. Проброс contractor_id между specialists и users
    // 2.1 specialists.contractor_id -> users.contractor_id
    await dbPool.query(`
      UPDATE users u
      SET contractor_id = s.contractor_id
      FROM specialists s
      WHERE (u.specialist_id = s.id OR s.user_id = u.id)
        AND s.contractor_id IS NOT NULL
        AND u.contractor_id IS NULL
    `);

    // 2.2 users.contractor_id -> specialists.contractor_id
    await dbPool.query(`
      UPDATE specialists s
      SET contractor_id = u.contractor_id
      FROM users u
      WHERE (u.specialist_id = s.id OR s.user_id = u.id)
        AND u.contractor_id IS NOT NULL
        AND s.contractor_id IS NULL
    `);

    // 2.3 Безопасная сшивка ИП ↔ специалист (только при точном совпадении ФИО)
    await dbPool.query(`
      UPDATE specialists s
      SET contractor_id = c.id,
          organization = c.name_short
      FROM contractors c
      WHERE s.contractor_id IS NULL
        AND c.type IN ('subcontractor', 'executor')
        AND c.is_own IS NOT TRUE
        AND s.full_name IS NOT NULL AND TRIM(s.full_name) <> ''
        AND (
          (c.director IS NOT NULL AND TRIM(c.director) <> '' AND LOWER(TRIM(c.director)) = LOWER(TRIM(s.full_name)))
          OR LOWER(TRIM(c.name_short)) = 'ип ' || LOWER(TRIM(s.full_name))
          OR LOWER(TRIM(c.name_full)) = 'индивидуальный предприниматель ' || LOWER(TRIM(s.full_name))
        )
    `);

    // 3. Связка task_subcontracts с contractors и единственным специалистом подрядчика
    // 3.1 Если contractor_id IS NULL, но есть contractor_name или contractor_inn
    await dbPool.query(`
      UPDATE task_subcontracts ts
      SET contractor_id = c.id
      FROM contractors c
      WHERE ts.contractor_id IS NULL
        AND (
          (ts.contractor_inn IS NOT NULL AND ts.contractor_inn <> '' AND c.inn = ts.contractor_inn)
          OR (ts.contractor_name IS NOT NULL AND ts.contractor_name <> '' AND (
            LOWER(TRIM(c.name_short)) = LOWER(TRIM(ts.contractor_name))
            OR LOWER(TRIM(c.name_full)) = LOWER(TRIM(ts.contractor_name))
          ))
        )
    `);

    // 3.2 Если specialist_id IS NULL, а у contractor_id ровно 1 специалист
    await dbPool.query(`
      WITH single_specialists AS (
        SELECT contractor_id, MAX(id) AS spec_id
        FROM specialists
        GROUP BY contractor_id
        HAVING COUNT(*) = 1
      )
      UPDATE task_subcontracts ts
      SET
        specialist_id = ss.spec_id,
        installer_fio = COALESCE(NULLIF(ts.installer_fio, ''), sp.full_name),
        installer_phone = COALESCE(NULLIF(ts.installer_phone, ''), sp.phone),
        installer_passport = COALESCE(
          NULLIF(ts.installer_passport, ''),
          NULLIF(sp.passport_raw, ''),
          NULLIF(TRIM(CONCAT_WS(', ', sp.passport_series_number, sp.passport_issued_by, sp.passport_issue_date::text)), '')
        ),
        auto_number = COALESCE(NULLIF(ts.auto_number, ''), sp.auto_number)
      FROM single_specialists ss
      JOIN specialists sp ON sp.id = ss.spec_id
      WHERE ts.contractor_id = ss.contractor_id
        AND ts.specialist_id IS NULL
    `);
  } catch (err) {
    console.warn('[DB] Предупреждение autoHealEntityLinks:', err.message);
  }
}

export async function syncDatabaseSequences(targetPool = pool) {
  const tables = [
    'material_shipments', 'material_shipment_items',
    'task_materials', 'task_subcontracts', 'subcontracts', 'subcontract_orders',
    'contractors', 'users', 'contractor_specialists', 'specialists', 'contracts',
    'cable_journal', 'cable_routes', 'cable_port_bindings',
    'project_documents', 'documents',
    'task_items', 'contractor_contracts', 'task_documents', 'task_ports'
  ];
  for (const tbl of tables) {
    try {
      await targetPool.query(`
        SELECT setval(
          pg_get_serial_sequence($1, 'id'),
          COALESCE((SELECT MAX(id) FROM ${tbl}), 1),
          (SELECT MAX(id) FROM ${tbl}) IS NOT NULL
        )
      `, [tbl]);
    } catch (err) {
      // Игнорируем таблицы без serial sequence или отсутствующие
    }
  }
}

export const httpErr = (status, message) => Object.assign(new Error(message), { status });

export async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}
