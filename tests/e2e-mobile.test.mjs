import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

function makeMockPngBuffer(width = 240, height = 160) {
  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 3;
      const isBorder = x < 8 || y < 8 || x >= width - 8 || y >= height - 8;
      const isWall = Math.abs(x - Math.floor(width / 2)) < 2 || (y > 40 && y < 43 && x > 12 && x < width - 12);
      const isGrid = x % 24 === 0 || y % 24 === 0;
      if (isBorder || isWall) {
        raw[px] = 30; raw[px + 1] = 64; raw[px + 2] = 175;
      } else if (isGrid) {
        raw[px] = 226; raw[px + 1] = 232; raw[px + 2] = 240;
      } else {
        raw[px] = 248; raw[px + 1] = 250; raw[px + 2] = 252;
      }
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const MOCK_FLOORPLAN_PNG = makeMockPngBuffer(240, 160);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WWW_DIR = path.join(ROOT, 'www');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR ? path.resolve(process.env.E2E_SCREENSHOT_DIR) : null;

function makeMockXlsxBuffer() {
  const xlsxCode = fs.readFileSync(path.join(WWW_DIR, 'xlsx.full.min.js'), 'utf8');
  const ctx = { window: {}, global: {}, Buffer };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(xlsxCode, ctx);
  const wb = ctx.XLSX.utils.book_new();
  const ws = ctx.XLSX.utils.json_to_sheet([
    { '№': 1, 'Наименование': 'Кабель UTP Cat.6', 'Ед.': 'м', 'Кол-во': 305 },
    { '№': 2, 'Наименование': 'Коммутатор 24p PoE', 'Ед.': 'шт', 'Кол-во': 2 },
  ]);
  ctx.XLSX.utils.book_append_sheet(wb, ws, 'Приложение 2');
  return Buffer.from(ctx.XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

const MOCK_EXPORT_XLSX = makeMockXlsxBuffer();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function createMockServer() {
  const state = {
    mutationLog: [],
    notifications: [
      { id: 1, title: 'Базовая заявка', message: 'Добро пожаловать', type: 'task', link: '#card/1001', is_read: false, created_at: new Date().toISOString() },
    ],
    ports: [
      { id: 11, task_id: '1001', cabinet: 'ШК-1', unit: '4U', patch_panel: 'ПП-1', port_number: '01', marking: '1001-01', cable_mark: 'UTP Cat.6', cable_length: 25, testing_status: 'pass', floor: '2', room: 'Серверная', outlet_marking: 'РМ-1', notes: '', contractor_id: null, contractor_name: 'Штат' },
      { id: 12, task_id: '1001', cabinet: 'ШК-1', unit: '4U', patch_panel: 'ПП-1', port_number: '02', marking: '1001-02', cable_mark: 'UTP Cat.6', cable_length: 32, testing_status: 'pass', floor: '2', room: 'Каб. 204', outlet_marking: 'РМ-2', notes: 'confirmed', contractor_id: null, contractor_name: 'Штат' },
    ],
    materials: [
      { id: 21, material_id: 201, pos_num: 1, name: 'Кабель UTP Cat.6 (бухта 305м)', unit: 'м', plan_qty: 305, shipped_qty: 305, fact_qty: null, price: 85, price_default: 85, total_price: null, supplier: 'ООО «КабельСнаб»', supplier_contractor_id: 1, note: '', is_written_off: false },
    ],
    items: [
      { id: 31, task_id: '1001', name: 'Коммутатор 24p PoE', article: 'SW-24P', manufacturer: 'SNR', quantity: 2, unit: 'шт.', price: 18500, supplier: 'ООО «КабельСнаб»', delivery_date: '2026-12-15' },
    ],
    attachments: [
      { id: 41, task_id: '1001', type: 'photo_general', file_name: 'rack_front.png', original_name: 'rack_front.png', url: '/images/logo.ico', thumb_url: '/images/logo.ico', uploaded_by: 'Петров И.', created_at: new Date().toISOString() },
      { id: 42, task_id: '1001', type: 'project', file_name: 'План_портов_ВСП.png', original_name: 'План_портов_ВСП.png', mime_type: 'image/png', url: '/api/attachments/42/file', thumb_url: '/api/attachments/42/file', uploaded_by: 'Петров И.', created_at: new Date().toISOString() },
    ],
    chatMessages: [
      { id: 501, room_id: 'room-1001', sender_id: 2, full_name: 'Иванов П.', username: 'ivanov', role: 'worker', message_text: 'Привет с объекта', text: 'Привет с объекта', attachments: [], created_at: new Date().toISOString() },
    ],
    shipments: [
      { id: 701, task_id: '1001', shipment_number: 'ОТГ-20261210-27', waybill_number: '601/12012645', shipment_date: '2026-12-10', carrier: 'Деловые Линии', status: 'shipped', items_count: 4, items_amount: 45200, delivery_cost: 3500, shipped_by_name: 'Смирнов Л.' },
      { id: 702, task_id: '1001', shipment_number: 'ОТГ-20261123-26', waybill_number: '68900363', shipment_date: '2026-11-23', carrier: 'СДЭК', status: 'accepted', items_count: 2, items_amount: 18900, delivery_cost: 1200, accepter_name: 'Алексеев С.В.' },
    ],
    subcontracts: [
      {
        id: 801,
        task_id: '1001',
        contractor_id: 2,
        contractor_name: 'ООО «МонтажСтрой»',
        installer_fio: 'Алексеев С.В.',
        contract_number: 'СП-2026-11',
        work_type: 'Монтаж СКС',
        price_agreed: 47500,
        distance_km: 35,
        order_locked: false,
        status: 'created',
        calculation_details: {
          lines: [
            { name: 'Монтаж порта СКС кат.6', unit: 'порт', qty: 12, price: 3000, sum: 36000 },
            { name: 'Проезд / ГСМ по маршруту', unit: 'выезд', qty: 1, price: 3500, sum: 3500 },
          ],
          third_party_lines: [
            { name: 'Алмазное бурение', performer: 'Бригада', payment_type: 'through_contractor', amount: 8000 },
          ],
          order_params: { appendix_num: 2, order_num: 1, work_days: 7, payment_days: 15, has_advance: true, advance_pct: 30, advance_amount: 14250 },
        },
      },
    ],
    ownCompanies: [
      {
        id: 1,
        code: 'ks',
        name_short: 'ООО «Кабельные Системы»',
        name_full: 'Общество с ограниченной ответственностью «Кабельные Системы»',
        inn: '7701234567',
        kpp: '770101001',
        ogrn: '1157746001122',
        director: 'Петров И.В.',
        director_title: 'Генеральный директор',
        address_legal: '125009, г. Москва, ул. Тверская, д. 12, стр. 1',
        address_postal: '125009, г. Москва, а/я 45',
        phone: '+7 (495) 111-22-33',
        email: 'info@kab-sys.ru',
        bank_name: 'ПАО СБЕРБАНК',
        bik: '044525225',
        account_pay: '40702810900000012345',
        account_corr: '30101810400000000225',
        tax_system: 'ОСНО (с НДС 20%)',
        vat_mode: 'with_vat',
        is_default: true,
      },
      {
        id: 2,
        code: 'k10',
        name_short: 'ООО «К10»',
        name_full: 'Общество с ограниченной ответственностью «К10»',
        inn: '7709988776',
        kpp: '770901001',
        ogrn: '1207700112233',
        director: 'Сидоров А.А.',
        director_title: 'Директор',
        address_legal: '190000, г. Санкт-Петербург, Невский пр., д. 50',
        phone: '+7 (812) 444-55-66',
        email: 'k10@stockeasy.ru',
        bank_name: 'АО «ТБАНК»',
        bik: '044525974',
        account_pay: '40702810100000054321',
        account_corr: '30101810145250000974',
        tax_system: 'УСН (без НДС)',
        vat_mode: 'no_vat',
        is_default: false,
      },
    ],
    poas: [
      { id: 91, number: 'ДОВ-45/26', issue_date: '2026-12-01', valid_until: '2027-03-01', person_name: 'Алексеев С.В.', contractor_name: 'Деловые Линии', organization: 'ООО «Кабельные Системы»', computed_status: 'active', scan_url: '/images/logo.ico' },
      { id: 92, number: 'ДОВ-12/26', issue_date: '2026-10-01', valid_until: '2026-11-30', person_name: 'Иванов П.Р.', contractor_name: 'СДЭК', organization: 'ООО «К10»', computed_status: 'expired' },
    ],
    specialists: [
      { id: 10, full_name: 'Алексеев С.В.', position: 'Бригадир СКС', phone: '+7 (999) 000-11-22', auto_number: 'Газель А123ВС77', passport_series_number: '4512 789012', passport_raw: 'ОВД Тверского р-на г. Москвы', active_poas: [{ id: 91, number: 'ДОВ-45/26', contractor: 'Деловые Линии' }], user_username: 'alekseev_sv' },
      { id: 11, full_name: 'Иванов П.Р.', position: 'Монтажник СКС', phone: '+7 (999) 555-33-11', auto_number: 'Лада Ларгус К777ОР77', passport_series_number: '4514 654321', active_poas: [], user_username: '' },
    ],
    permitLetters: [
      { id: 301, source: 'document', doc_type: 'permit_letter', title: 'Письмо на допуск на объект (ПАО Сбербанк, ЖК Олимпус)', doc_date: '2026-12-10', task_id: '1001', task_address: 'Москва, ул. Дыбенко, д. 2/4' },
      { id: 302, source: 'document', doc_type: 'access_order', title: 'Наряд-допуск № 14 (высотные работы)', doc_date: '2026-12-11', task_id: '1001', task_address: 'Москва, ул. Дыбенко, д. 2/4' },
    ],
    task: {
      id: '1001',
      task_number: '1001',
      object_name: 'ЖК «Олимпус», корп. 2',
      address: 'Москва, ул. Дыбенко, д. 2/4',
      customer_name: 'ООО «Облачные технологии»',
      vsp: '068',
      contractor_name: 'ООО «МонтажСтрой»',
      region: 'Москва',
      stage: 'В монтаже',
      stageNum: 1,
      status: 'progress',
      priority: 'normal',
      deadline: '2026-12-28',
      created_at: '2026-12-01T10:00:00Z',
      manager_name: 'Петров И.В.',
      manager_id: 1,
      pm_name: 'Сидорова А.А.',
      plan: 1,
      fact: 0,
      has_unresolved_remarks: false,
      openRemarksCount: 0,
      remarks_history: [],
      contract_id: 501,
      contractor: 'ООО «МонтажСтрой»',
      assignmentStatus: 'accepted',
      amount: 185000,
      tmcAccepted: true,
      rawData: {
        smrSpecification: [
          { name: 'Монтаж порта СКС кат.6', unit: 'порт', qty: 12, price: 3000 },
        ],
        smrThirdParty: [
          { name: 'Проезд / ГСМ', performer: 'Бригада', payment_type: 'through_contractor', amount: 2500 },
        ],
      },
    },
    contract: {
      id: 501,
      internal_number: 'ДОГ-2026-501',
      contract_number: '501/К-2026',
      name: 'Договор о монтаже СКС',
      customer_name: 'ООО «Облачные технологии»',
      company_name: 'ООО «СтокИзи»',
      status: 'active',
      type: 'framework',
      amount: 1450000,
      total_amount: 1450000,
      security_amount: 100000,
      signed_date: '2026-02-01',
      end_date: '2026-12-31',
      manager_name: 'Петров И.В.',
      agreements: [],
      lots: [],
      tasks: [],
      documents: [],
    },
  };

  function readBody(req) {
    return new Promise((resolve) => {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  }

  function sendJson(res, code, obj) {
    const body = JSON.stringify(obj);
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
  }

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath.startsWith('/api/')) {
      const apiPath = urlPath.slice(4);
      const rawBody = (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') ? await readBody(req) : '';
      let parsed = {};
      if (rawBody) {
        try { parsed = JSON.parse(rawBody); } catch { parsed = {}; }
      }

      if (req.method !== 'GET') {
        state.mutationLog.push({ method: req.method, path: apiPath, body: parsed });
      }

      if (apiPath === '/profile') return sendJson(res, 200, { id: 1, username: 'admin', fullName: 'Петров И.В.' });
      if (apiPath === '/stats') return sendJson(res, 200, { total: 1, active: 1, done: 0 });
      if (apiPath === '/tasks') return sendJson(res, 200, [state.task]);
      if (apiPath === '/tasks/1001') return sendJson(res, 200, state.task);
      if (apiPath.startsWith('/export/')) {
        res.writeHead(200, {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent('1001_Приложение_2.xlsx'),
        });
        res.end(MOCK_EXPORT_XLSX);
        return;
      }
      if (apiPath === '/tasks/1001/ports' && req.method === 'GET') return sendJson(res, 200, state.ports);
      if (apiPath.startsWith('/ports/') && req.method === 'PUT') {
        const pid = Number(apiPath.split('/')[2]);
        const port = state.ports.find((p) => p.id === pid);
        if (port && 'notes' in parsed) port.notes = parsed.notes;
        return sendJson(res, 200, { success: true, port });
      }
      if (apiPath === '/tasks/1001/materials' && req.method === 'GET') return sendJson(res, 200, state.materials);
      if (apiPath === '/tasks/1001/materials/save-fact' && req.method === 'POST') {
        for (const it of parsed.items || []) {
          const m = state.materials.find((x) => x.id === it.id || x.material_id === it.material_id);
          if (m) Object.assign(m, it);
        }
        return sendJson(res, 200, { success: true });
      }
      if (apiPath === '/tasks/1001/items' && req.method === 'GET') return sendJson(res, 200, state.items);
      if (apiPath === '/tasks/1001/attachments') return sendJson(res, 200, state.attachments);
      if (/^\/attachments\/\d+(\/file)?$/.test(apiPath)) {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(MOCK_FLOORPLAN_PNG);
        return;
      }
      if (apiPath === '/tasks/1001/shipments') return sendJson(res, 200, state.shipments);
      if (apiPath === '/tasks/1001/subcontracts') return sendJson(res, 200, state.subcontracts);
      if (apiPath === '/tasks/1001/documents') {
        return sendJson(res, 200, [
          {
            id: 701,
            doc_type: 'completion_act',
            title: 'Акт выполненных работ № 1',
            doc_number: 'АВР-01',
            doc_date: '2026-12-20',
            status: 'generated',
            created_by_name: 'Петров И.В.',
            meta: { amount: 39500, status: 'generated' },
            file_url: '/api/documents/701/download',
          },
          {
            id: 702,
            doc_type: 'order_subcontract',
            title: 'Приложение № 2 / Заявка № 1',
            doc_number: 'З-01',
            doc_date: '2026-12-19',
            status: 'signed',
            created_by_name: 'Петров И.В.',
            meta: { amount: 47500, status: 'signed' },
            file_url: '/images/logo.ico',
          },
        ]);
      }
      if (apiPath === '/tasks/1001/history') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/economics' || apiPath === '/tasks/1001/split-economics') {
        return sendJson(res, 200, { customer_budget: 100000, splits: [] });
      }
      if (apiPath === '/tasks/1001/id-checklist') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/id-moderation') {
        const modDocs = [
          { id: 'doc-1', key: 'ks2', code: 'КС-2', title: 'КС-2 (Акт приёмки)', status: 'pending', required: true, available: true, file_url: '/images/logo.ico', file_name: 'ks2_preview.png' },
          { id: 'doc-2', key: 'scheme', code: 'СХМ', title: 'Исполнительная схема', status: 'approved', required: true, available: true, file_url: '/images/logo.ico', file_name: 'scheme.png' },
        ];
        return sendJson(res, 200, {
          task: state.task,
          checklist: modDocs,
          docs: modDocs,
          documents: modDocs,
          attachments: state.attachments,
        });
      }
      if (apiPath === '/chains') return sendJson(res, 200, [{ id: 'Москва', name: 'Москва', count: 1, steps: [] }]);
      if (apiPath === '/marches') return sendJson(res, 200, []);
      if (apiPath === '/import-info') return sendJson(res, 200, { lastImport: '2026-12-11T08:00:00Z' });
      if (apiPath === '/contracts') return sendJson(res, 200, { contracts: [state.contract], stats: { total_count: 1, total_amount: 1450000, total_security: 100000, multi_lot_count: 0 } });
      if (apiPath === '/contracts/501') return sendJson(res, 200, state.contract);
      if (apiPath === '/contractors') return sendJson(res, 200, [{ id: 1, name_short: 'ООО «КабельСнаб»', type: 'supplier', status: 'active', is_own: false }, { id: 2, name_short: 'ООО «МонтажСтрой»', type: 'subcontractor', status: 'active', is_own: false }]);
      if (apiPath === '/specialists') return sendJson(res, 200, state.specialists);
      if (apiPath === '/users') return sendJson(res, 200, [{ id: 1, username: 'admin', fullName: 'Петров И.В.', role: 'admin' }]);
      if (apiPath === '/own-companies') return sendJson(res, 200, state.ownCompanies);
      if (apiPath === '/company-handbook') {
        return sendJson(res, 200, {
          ownCompanies: state.ownCompanies,
          contractor: { id: 2, name_short: 'ООО «МонтажСтрой»', inn: '7711223344', phone: '+7 (495) 999-88-77' },
          specialists: state.specialists,
          poas: state.poas,
          permitLetters: state.permitLetters,
        });
      }
      if (apiPath === '/subcontract-pricelists') {
        return sendJson(res, 200, [
          {
            id: 1,
            name: 'Базовый прайс СМР',
            is_base: true,
            region: 'Москва',
            customer_tag: 'Корпоративный заказчик',
            items: [
              { id: 101, work_name: 'Монтаж порта СКС кат.6', unit: 'порт', price_tier_1: 3000, price_tier_2: 2500, tier_threshold: 10 },
            ],
          },
        ]);
      }
      if (apiPath === '/subcontract-contracts') {
        return sendJson(res, 200, [
          {
            id: 11,
            contractor_id: 2,
            contractor_name: 'ООО «МонтажСтрой»',
            own_company_id: 1,
            contract_number: 'СП-2026-11',
            status: 'created',
            contract_date: '2026-03-01',
          },
        ]);
      }
      if (apiPath === '/document-templates') {
        return sendJson(res, 200, [
          {
            id: 1,
            code: 'subcontract_order',
            name: 'Заказ-наряд (Приложение №1)',
            category: 'orders',
            doc_format: 'word',
            description: 'Типовой заказ-наряд на монтаж СКС',
            template_html: '<h2>Заказ-наряд №{{task.id}}</h2><p>Адрес: {{task.address}}</p>',
            is_system: false,
          },
        ]);
      }
      if (apiPath === '/document-templates-variables') {
        return sendJson(res, 200, [
          {
            group: 'Заявка',
            vars: [
              { code: 'task.id', label: 'Номер заявки' },
              { code: 'task.address', label: 'Адрес объекта' },
            ],
          },
        ]);
      }
      if (apiPath === '/documents/render' && req.method === 'POST') {
        return sendJson(res, 200, {
          title: 'Заказ-наряд №1001',
          status: 'created',
          is_locked: false,
          doc_number: '11',
          template: { code: 'subcontract_order', doc_format: 'word' },
          rendered_html: '<h2>Заказ-наряд №1001</h2><p>Монтаж СКС: Москва, ул. Дыбенко, д. 2/4</p>',
          context: { task: { id: '1001' } },
        });
      }
      if (apiPath === '/customer-tariffs/regions' || apiPath === '/materials/catalog') {
        return sendJson(res, 200, []);
      }
      if (apiPath === '/notifications') return sendJson(res, 200, state.notifications);
      if (apiPath === '/chats') {
        return sendJson(res, 200, {
          generalChat: { id: 'room-general', name: 'Общий чат компании', type: 'group' },
          users: [
            { id: 1, role: 'admin', full_name: 'Петров И.В.', username: 'admin', avatar_url: null, phone: '+7 (495) 555-12-34', direct_room_id: 'room-dm-1', last_message_text: 'Выходите на объект №1001', last_message_time: new Date().toISOString() },
            { id: 9, role: 'installer', full_name: null, avatar_url: null, phone: '' },
          ],
          taskChats: [{ id: 'room-1001', task_id: '1001', address: 'Москва, ул. Дыбенко, д. 2/4', region: 'Москва', status: 'work', last_message_text: 'Привет с объекта', last_message_time: new Date().toISOString(), last_message_sender: 'Иванов П.' }],
        });
      }
      if (apiPath === '/chats/direct' && req.method === 'POST') {
        return sendJson(res, 200, { roomId: 'room-dm-1' });
      }
      if (apiPath === '/chats/room-dm-1/messages' && req.method === 'GET') {
        return sendJson(res, 200, [
          { id: 601, room_id: 'room-dm-1', sender_id: 1, full_name: 'Петров И.В.', username: 'admin', role: 'admin', message_text: 'Выходите на объект №1001', text: 'Выходите на объект №1001', attachments: [], created_at: new Date().toISOString() },
        ]);
      }
      if (apiPath === '/chats/task/1001') {
        return sendJson(res, 200, {
          room: { id: 'room-1001', task_id: '1001' },
          messages: state.chatMessages,
          members: [{ id: 1, username: 'admin', full_name: 'Петров И.В.', role: 'admin', phone: '+7 (495) 555-12-34' }],
        });
      }
      if (apiPath === '/chats/room-1001/messages' && req.method === 'GET') return sendJson(res, 200, state.chatMessages);
      if (apiPath === '/chats/room-1001/messages' && req.method === 'POST') {
        const msgText = parsed.text || parsed.message_text || '';
        const msg = {
          id: 500 + state.chatMessages.length + 1,
          room_id: 'room-1001',
          sender_id: 1,
          full_name: 'Петров И.В.',
          username: 'admin',
          role: 'admin',
          message_text: msgText,
          text: msgText,
          attachments: parsed.attachments || [],
          created_at: new Date().toISOString(),
        };
        state.chatMessages.push(msg);
        return sendJson(res, 200, msg);
      }
      if (apiPath.endsWith('/members')) return sendJson(res, 200, [{ id: 1, username: 'admin', full_name: 'Петров И.В.', fullName: 'Петров И.В.', role: 'admin', phone: '+7 (495) 555-12-34' }]);
      if (apiPath === '/poas') return sendJson(res, 200, []);
      return sendJson(res, 200, { ok: true, success: true });
    }

    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const filePath = path.join(WWW_DIR, rel);
    if (!filePath.startsWith(WWW_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  return { server, state };
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.pageErrors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === 'Fetch.requestPaused') {
        const { requestId, request } = msg.params;
        if (request?.url?.includes('socket.io')) {
          this.send('Fetch.fulfillRequest', {
            requestId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
            body: Buffer.from('/* mocked offline socket.io */').toString('base64'),
          }).catch(() => {});
        } else {
          this.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {});
        }
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const desc = msg.params?.exceptionDetails?.exception?.description || msg.params?.exceptionDetails?.text || 'Uncaught error';
        this.pageErrors.push(desc);
      }
    });
  }

  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluate failed');
    }
    return res.result?.value;
  }

  async screenshot(name) {
    if (!SCREENSHOT_DIR) return;
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(SCREENSHOT_DIR, name), Buffer.from(data, 'base64'));
  }

  close() {
    this.ws.close();
  }
}

async function waitFor(fn, timeoutMs = 6000, intervalMs = 80) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

async function launchChrome(cdpPort, userDataDir) {
  const proc = spawn(CHROME_PATH, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--window-size=360,800',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: 'ignore' });

  const targets = await waitFor(async () => {
    try {
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
      const arr = await r.json();
      return arr.find((t) => t.type === 'page');
    } catch {
      return null;
    }
  }, 10000, 100);

  return { proc, wsUrl: targets.webSocketDebuggerUrl };
}

test('Mobile E2E (360x800): tabs, modals, compression, PTR, push, offline replay & 1280x800 desktop check', async (t) => {
  if (!fs.existsSync(CHROME_PATH)) {
    t.skip(`Google Chrome not found at ${CHROME_PATH}`);
    return;
  }

  const { server, state } = createMockServer();
  const httpPort = await getFreePort();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stockeasy-e2e-'));

  await new Promise((resolve) => server.listen(httpPort, '127.0.0.1', resolve));
  const { proc: chromeProc, wsUrl } = await launchChrome(cdpPort, userDataDir);
  const cdp = new CDPClient(wsUrl);

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Fetch.enable', {
      patterns: [{ urlPattern: 'https://*' }],
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 360,
      height: 800,
      deviceScaleFactor: 2,
      mobile: true,
    });

    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `
        window.STOCKEASY_API_BASE = '';
        window.open = function() { return null; };
        localStorage.setItem('token', 'e2e-token');
        localStorage.setItem('user', JSON.stringify({
          id: 1,
          username: 'admin',
          fullName: 'Петров И.В.',
          role: 'admin'
        }));
      `,
    });

    await cdp.send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/index.html` });
    try {
      await waitFor(() => cdp.eval(`Boolean(window.S && Array.isArray(window.S.tasks) && window.S.tasks.length > 0 && typeof window.go === 'function' && typeof window.openCard === 'function')`), 8000);
    } catch (bootErr) {
      const diag = await cdp.eval(`({
        readyState: document.readyState,
        hasS: typeof window.S !== 'undefined',
        tasksLen: window.S && window.S.tasks ? window.S.tasks.length : -1,
        hasGo: typeof window.go,
        hasOpenCard: typeof window.openCard,
        token: localStorage.getItem('token'),
        text: document.body ? document.body.innerText.slice(0, 300) : '',
      })`).catch((e) => ({ evalErr: e.message }));
      throw new Error(`${bootErr.message}; pageErrors=${JSON.stringify(cdp.pageErrors)}; diag=${JSON.stringify(diag)}; mutations=${JSON.stringify(state.mutationLog)}`);
    }
    await cdp.eval(`go('tasks')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-task-card') && document.querySelector('#tq[data-mob-search-icon="1"]'))`), 8000);

    // Clear initial page errors from CDN socket.io offline attempt if any shouldn't crash app
    cdp.pageErrors.length = 0;

    // 1. Mobile layout active & zero horizontal overflow on tasks feed (v2.1.4 cleanup + XLSX preview)
    const tasksAudit = await cdp.eval(`(() => {
      const card = document.querySelector('.mob-task-card');
      const switcher = document.querySelector('.tasks-mode-switcher');
      const actionTexts = card ? Array.from(card.querySelectorAll('.mob-task-actions button')).map(b => b.textContent.trim()) : [];
      const idPill = card?.querySelector('.mob-task-id-pill');
      const statusPill = card?.querySelector('.mob-status-pill');
      const titleBtn = card?.querySelector('.mob-task-title-btn');
      const actBtn = card?.querySelector('.mob-card-btn');
      const activeChip = document.querySelector('.mob-quick-chip.active');
      const stStyle = statusPill ? getComputedStyle(statusPill) : null;
      const riskBadge = card?.querySelector('.mob-risk-badge');
      const refBtn = document.getElementById('btnRefreshTasksServer');
      const tqEl = document.getElementById('tq');
      return {
        mobileActive: document.body.classList.contains('mobile-layout-active'),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        cardsCount: document.querySelectorAll('.mob-task-card').length,
        modeSwitcherHidden: !switcher || getComputedStyle(switcher).display === 'none',
        hasOpenButton: actionTexts.some(t => t === 'Открыть'),
        hasXlsxButton: actionTexts.some(t => t.includes('XLSX')),
        hasCustomerName: Boolean(card && card.innerText.includes('Облачные технологии')),
        hasVsp: Boolean(card && card.innerText.includes('ВСП № 068')),
        hasDeadlineLine: Boolean(card && card.innerText.includes('Порты:')),
        riskText: riskBadge ? riskBadge.innerText : '',
        refreshHasSvg: Boolean(refBtn?.querySelector('svg')),
        refreshText: refBtn ? refBtn.innerText : '',
        tqPlaceholder: tqEl ? (tqEl.getAttribute('placeholder') || '') : '',
        tqHasSearchAttr: Boolean(tqEl && tqEl.getAttribute('data-mob-search-icon') === '1'),
        bodyTabular: getComputedStyle(document.body).fontVariantNumeric,
        idWeight: idPill ? parseInt(getComputedStyle(idPill).fontWeight, 10) : 999,
        statusWeight: stStyle ? parseInt(stStyle.fontWeight, 10) : 999,
        statusBg: stStyle ? stStyle.backgroundColor : '',
        titleWeight: titleBtn ? parseInt(getComputedStyle(titleBtn).fontWeight, 10) : 0,
        actWeight: actBtn ? parseInt(getComputedStyle(actBtn).fontWeight, 10) : 999,
        chipBorderBottom: activeChip ? parseFloat(getComputedStyle(activeChip).borderBottomWidth) : 0,
      };
    })()`);
    assert.equal(tasksAudit.mobileActive, true);
    assert.ok(tasksAudit.cardsCount >= 1);
    assert.ok(tasksAudit.scrollWidth <= tasksAudit.innerWidth + 2, `Tasks overflow: ${tasksAudit.scrollWidth} > ${tasksAudit.innerWidth}`);
    assert.equal(tasksAudit.modeSwitcherHidden, true, 'Top mode switcher pills must be hidden on mobile');
    assert.equal(tasksAudit.hasOpenButton, false, 'Mobile task card must not show duplicate Открыть button');
    assert.equal(tasksAudit.hasXlsxButton, true, 'Mobile task card must keep XLSX button');
    assert.equal(tasksAudit.hasCustomerName, false, 'Mobile task card must omit redundant customer name row');
    assert.equal(tasksAudit.hasVsp, true, 'Mobile task card must keep compact ВСП number');
    assert.equal(tasksAudit.hasDeadlineLine, true, 'Mobile task card must keep deadline & ports info row');
    assert.doesNotMatch(tasksAudit.riskText, /[🔴🔥⚠️⏳🟢]/u, 'Risk badge must not show emojis on mobile');
    assert.equal(tasksAudit.refreshHasSvg, true, 'Tasks refresh button must render custom SVG icon');
    assert.doesNotMatch(tasksAudit.refreshText, /🔄/u, 'Tasks refresh button must not render emoji');
    assert.equal(tasksAudit.tqHasSearchAttr, true, 'Search input #tq must get vector search icon attr on mobile');
    assert.doesNotMatch(tasksAudit.tqPlaceholder, /🔍/u, 'Search placeholder #tq must strip emoji on mobile');
    assert.match(tasksAudit.bodyTabular, /tabular-nums/, 'Mobile body must enforce tabular-nums');
    assert.ok(tasksAudit.idWeight <= 500, `Task ID pill weight too heavy: ${tasksAudit.idWeight}`);
    assert.ok(tasksAudit.statusWeight <= 500, `Status pill weight too heavy: ${tasksAudit.statusWeight}`);
    assert.notEqual(tasksAudit.statusBg, 'rgb(255, 98, 0)', 'Status pill should use calm pastel background');
    assert.equal(tasksAudit.titleWeight, 600, `Task title weight must be semibold 600, got ${tasksAudit.titleWeight}`);
    assert.ok(tasksAudit.actWeight <= 500, `Action button weight too heavy: ${tasksAudit.actWeight}`);
    assert.ok(tasksAudit.chipBorderBottom >= 2, `Active quick filter tab must show 2px underline, got ${tasksAudit.chipBorderBottom}`);
    await cdp.screenshot('e2e_v214_tasks_clean.png');

    await cdp.eval(`document.querySelector('.mob-task-card .mob-task-actions button[title="Скачать XLSX"]')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_xlsx_preview_modal') && document.querySelector('#_xlsx_preview_modal td'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const xlsxModalCheck = await cdp.eval(`({
      hasCableRow: Boolean(document.getElementById('_xlsx_preview_modal')?.innerText?.includes('Кабель UTP Cat.6')),
      hasDlBtn: Boolean(document.getElementById('_xlsx_preview_dl_btn')),
      closeBtns: document.querySelectorAll('#_xlsx_preview_modal button[id="_xlsx_preview_close_btn"], #_xlsx_preview_modal .mobile-sheet-close').length,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })`);
    assert.equal(xlsxModalCheck.hasCableRow, true, 'XLSX preview modal must render spreadsheet contents');
    assert.equal(xlsxModalCheck.hasDlBtn, true, 'XLSX preview modal must show Скачать / Открыть action');
    assert.equal(xlsxModalCheck.closeBtns, 1, 'XLSX preview modal must have a single close button');
    assert.ok(xlsxModalCheck.scrollWidth <= xlsxModalCheck.innerWidth + 2, `XLSX modal overflow: ${xlsxModalCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v214_xlsx_preview.png');
    await cdp.eval(`document.getElementById('_xlsx_preview_close_btn')?.click();`);
    await waitFor(() => cdp.eval(`!document.getElementById('_xlsx_preview_modal')`), 4000);

    // Pull-to-Refresh + Notification Push test
    await cdp.eval(`window.MobilePullToRefresh.triggerRefresh()`);
    state.notifications.push({ id: 99, title: 'Новая заявка №1002', message: 'Назначена заявка №1002', type: 'task', link: '#card/1001', is_read: false, created_at: new Date().toISOString() });
    const diff = await cdp.eval(`window.StockeasyPush.processServerNotifications(${JSON.stringify(state.notifications)})`);
    assert.equal(diff.toNotify.length, 1);

    // 2. Open Card & test working tabs: items (closing slide for KJ), supply (TMC), FO checklist & photo compression
    await cdp.eval(`openCard('1001')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-main'))`));
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('closing');`);
    try {
      await waitFor(() => cdp.eval(`Boolean(document.querySelector('.kj-card-row') && document.querySelector('.tmc-card-row'))`), 8000);
    } catch (cardErr) {
      const cardDiag = await cdp.eval(`({
        portsHtml: (document.getElementById('portsList') || {}).innerHTML?.slice(0, 300),
        matsHtml: (document.getElementById('cardMaterialsContainer') || {}).innerHTML?.slice(0, 300),
        smrHtml: (document.getElementById('smrChecklistContainer') || {}).innerHTML?.slice(0, 200),
        pageErrors: ${JSON.stringify(cdp.pageErrors)},
      })`).catch((e) => ({ evalErr: e.message }));
      throw new Error(`${cardErr.message}; pageErrors=${JSON.stringify(cdp.pageErrors)}; cardDiag=${JSON.stringify(cardDiag)}`);
    }

    // Click KJ 1-tap mount pill + verify 1-screen compact horizontal swipe KJ card
    const kjLabelAfter = await cdp.eval(`(async () => {
      const lbl = document.querySelector('.kj-mounted-label');
      lbl.click();
      await new Promise(r => setTimeout(r, 150));
      return document.querySelector('.kj-mounted-pill-lbl').textContent.trim();
    })()`);
    assert.equal(kjLabelAfter, '✓ Смонтирован');
    assert.ok(state.mutationLog.some((m) => m.method === 'PUT' && m.path === '/ports/11' && m.body.notes === 'confirmed'));

    const kjSwipeCheck = await cdp.eval(`(async () => {
      const tbody = document.getElementById('portsTableBody');
      const card = document.querySelector('#portsTableBody .kj-card-row');
      const pager = document.getElementById('kjMobPager');
      const sumGrid = document.querySelector('#portsList .kj-summary-grid');
      const countBadge = document.getElementById('portsCountBadge');
      const infoBefore = document.getElementById('kjMobPagerInfo')?.textContent?.trim() || '';
      const overflowX = tbody ? getComputedStyle(tbody).overflowX : '';
      const cardHeight = card ? Math.round(card.getBoundingClientRect().height) : 999;
      const sumGridHeight = sumGrid ? Math.round(sumGrid.getBoundingClientRect().height) : 999;
      const badgeRect = countBadge ? countBadge.getBoundingClientRect() : null;
      const badgeText = countBadge ? countBadge.textContent.trim() : '';
      document.getElementById('kjMobNext')?.click();
      await new Promise(r => setTimeout(r, 380));
      const scrollAfter = tbody ? Math.round(tbody.scrollLeft) : 0;
      const infoAfter = document.getElementById('kjMobPagerInfo')?.textContent?.trim() || '';
      document.getElementById('kjMobPrev')?.click();
      await new Promise(r => setTimeout(r, 380));
      return {
        pagerVisible: Boolean(pager && getComputedStyle(pager).display !== 'none'),
        overflowX,
        cardHeight,
        sumGridHeight,
        badgeHeight: badgeRect ? Math.round(badgeRect.height) : 999,
        badgeText,
        infoBefore,
        scrollAfter,
        infoAfter,
      };
    })()`);
    assert.equal(kjSwipeCheck.pagerVisible, true, 'Mobile KJ swipe pager must be visible');
    assert.equal(kjSwipeCheck.overflowX, 'auto', 'KJ tbody must scroll horizontally on mobile');
    assert.ok(kjSwipeCheck.cardHeight <= 460, `KJ mobile port card must fit on one screen (<=460px), got ${kjSwipeCheck.cardHeight}px`);
    assert.ok(kjSwipeCheck.sumGridHeight <= 165, `KJ 2x2 summary grid must be compact (<=165px), got ${kjSwipeCheck.sumGridHeight}px`);
    assert.ok(kjSwipeCheck.badgeHeight <= 28, `portsCountBadge must stay single-line (<=28px), got ${kjSwipeCheck.badgeHeight}px`);
    assert.equal(kjSwipeCheck.badgeText, '2 порта · 57.0 м');
    assert.equal(kjSwipeCheck.infoBefore, 'Порт 1 из 2 · Свайп');
    assert.ok(kjSwipeCheck.scrollAfter > 100, `KJ next button must scroll horizontally, got scrollLeft=${kjSwipeCheck.scrollAfter}`);
    assert.equal(kjSwipeCheck.infoAfter, 'Порт 2 из 2 · Свайп');

    await cdp.eval(`document.querySelector('#portsList')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v14_kj_cards.png');
    await cdp.screenshot('e2e_v214_kj_swipe.png');

    // Click TMC = Plan quick fill and save
    await cdp.eval(`setCardTab('supply')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-tmc-fill-plan'))`), 6000);
    const tmcFactValue = await cdp.eval(`(async () => {
      const btn = document.querySelector('.mob-tmc-fill-plan');
      btn.click();
      return document.querySelector('#fact_mat_21')?.value;
    })()`);
    assert.equal(tmcFactValue, '305');
    await cdp.eval(`document.querySelector('#cardMaterialsContainer')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v14_tmc_cards.png');

    // FO 5-point checklist + client-side image compression
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('closing');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#workerPhotoChecklistBox'))`), 6000);
    const foCheck = await cdp.eval(`(async () => {
      const box = document.querySelector('#workerPhotoChecklistBox');
      if (box) box.scrollIntoView({ block: 'start' });
      const canvas = document.createElement('canvas');
      canvas.width = 2200;
      canvas.height = 1600;
      const g = canvas.getContext('2d');
      const imgData = g.createImageData(2200, 1600);
      const buf = imgData.data;
      let seed = 1337;
      for (let i = 0; i < buf.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        buf[i] = (seed >> 16) & 255;
        buf[i + 1] = (seed >> 8) & 255;
        buf[i + 2] = seed & 255;
        buf[i + 3] = 255;
      }
      g.putImageData(imgData, 0, 0);
      const rawBlob = await new Promise(r => canvas.toBlob(r, 'image/png'));
      const rawFile = new File([rawBlob], 'site_photo.png', { type: 'image/png' });
      const compressed = await window.StockeasyMedia.compressImageFile(rawFile);
      return {
        foVisible: Boolean(box && getComputedStyle(box).display !== 'none'),
        rawSize: rawFile.size,
        compressedSize: compressed.size,
        compressedType: compressed.type,
        compressedName: compressed.name,
      };
    })()`);
    assert.equal(foCheck.foVisible, true);
    assert.ok(foCheck.rawSize > 300 * 1024, `Expected synthetic PNG > 300KB, got ${foCheck.rawSize}`);
    assert.equal(foCheck.compressedType, 'image/jpeg');
    assert.ok(foCheck.compressedSize < foCheck.rawSize);
    await cdp.screenshot('e2e_v14_fo_checklist.png');

    // 3. Test all remaining modals at 360x800 (assert zero right-edge clipping on footer buttons & close cleanly)
    async function verifyAndCloseModal(openExpr, selector, screenshotName = null, closeExpr = null) {
      await cdp.eval(openExpr);
      await waitFor(() => cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return Boolean(el && getComputedStyle(el).display !== 'none'); })()`), 6000);
      await new Promise((r) => setTimeout(r, 150));
      if (screenshotName) await cdp.screenshot(screenshotName);
      const metrics = await cdp.eval(`(() => {
        const root = document.querySelector(${JSON.stringify(selector)});
        const buttons = Array.from(root.querySelectorAll('.mob-modal-footer button, .modal-footer button, .modal-actions button, .id-mod-actions button, #_mmodal_box button'))
          .filter(b => getComputedStyle(b).display !== 'none');
        const clipped = buttons.filter(b => {
          const r = b.getBoundingClientRect();
          return r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1 || r.bottom > window.innerHeight + 1);
        }).map(b => b.textContent.trim() + ':' + JSON.stringify(b.getBoundingClientRect()));
        const box = root.querySelector('.modal-box, .mob-modal-card, .id-mod-box, #_mmodal_box') || root;
        const boxRect = box.getBoundingClientRect();
        return {
          clipped,
          boxRight: Math.round(boxRect.right),
          winWidth: window.innerWidth,
        };
      })()`);
      assert.deepEqual(metrics.clipped, [], `Clipped modal buttons in ${selector}: ${metrics.clipped.join(', ')}`);
      assert.ok(metrics.boxRight <= metrics.winWidth + 1, `Modal ${selector} overflows width: ${metrics.boxRight} > ${metrics.winWidth}`);
      if (closeExpr) {
        await cdp.eval(closeExpr);
      } else {
        await cdp.eval(`document.querySelector(${JSON.stringify(selector)})?.remove()`);
      }
    }

    await verifyAndCloseModal(`openAddItemModal('1001')`, '#modal_item_add', 'e2e_v14_modal_add_item.png');
    await verifyAndCloseModal(`window.openCableJournalGeneratorModal('1001')`, '#_kj_generator_modal');
    await verifyAndCloseModal(`openAccessLetterModal('1001')`, '#_access_letter_modal');
    await verifyAndCloseModal(`window.openSplitTaskModal('1001')`, '#_split_task_modal');

    // ID Moderation modal with tab toggle + sanitizer check
    await cdp.eval(`window.openIdModerationModal('1001')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#modal_id_moderation'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const idModCheck = await cdp.eval(`(() => {
      window._setIdModMobPane('preview');
      const rightDisplay = getComputedStyle(document.querySelector('.id-mod-right')).display;
      window._setIdModMobPane('list');
      const leftDisplay = getComputedStyle(document.querySelector('.id-mod-left')).display;
      const box = document.querySelector('#modal_id_moderation .id-mod-box');
      const chkTitle = document.querySelector('#modal_id_moderation .id-mod-chk-title');
      const closeBtn = document.getElementById('btnIdModerationClose');
      const activeModTab = document.querySelector('#modal_id_moderation .id-mod-mob-tab.active');
      const modTabSt = activeModTab ? getComputedStyle(activeModTab) : null;
      const docCards = document.querySelectorAll('#modal_id_moderation .moderation-doc-card');
      const docActionBtns = Array.from(document.querySelectorAll('#modal_id_moderation .id-mod-doc-actions > button.btn'));
      const footerBtns = Array.from(document.querySelectorAll('#modal_id_moderation .id-mod-actions > button.btn'));
      return {
        tabsOk: rightDisplay !== 'none' && leftDisplay !== 'none',
        boxText: box ? box.innerText : '',
        chkTransform: chkTitle ? getComputedStyle(chkTitle).textTransform : '',
        closeBorder: closeBtn ? getComputedStyle(closeBtn).borderColor : '',
        tabBg: modTabSt ? modTabSt.backgroundColor : '',
        tabRadius: modTabSt ? modTabSt.borderRadius : '',
        tabBottomColor: modTabSt ? modTabSt.borderBottomColor : '',
        tabBottomW: modTabSt ? parseFloat(modTabSt.borderBottomWidth) : 0,
        docCardCount: docCards.length,
        docBtnHeights: docActionBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
        docBtnRadii: docActionBtns.map((b) => getComputedStyle(b).borderRadius),
        footerBtnHeights: footerBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
        footerBtnRadii: footerBtns.map((b) => getComputedStyle(b).borderRadius),
      };
    })()`);
    assert.equal(idModCheck.tabsOk, true);
    assert.doesNotMatch(idModCheck.boxText, /[👁📋⚠️⏳🚚⚙️↩🚀]/u, 'ID moderation modal must hide system emojis on mobile');
    assert.equal(idModCheck.chkTransform, 'none', 'ID moderation checklist heading must be sentence-case on mobile');
    assert.notEqual(idModCheck.closeBorder, 'rgb(255, 98, 0)', 'ID moderation close button must not keep loud orange border');
    assert.equal(idModCheck.tabBg, 'rgba(0, 0, 0, 0)', 'ID moderation active tab must be flat transparent underline style');
    assert.equal(idModCheck.tabRadius, '0px', 'ID moderation active tab must not have rounded pill corners');
    assert.equal(idModCheck.tabBottomColor, 'rgb(17, 24, 39)', 'ID moderation active tab underline must be #111827');
    assert.ok(idModCheck.tabBottomW >= 2, `ID moderation active tab underline too thin: ${idModCheck.tabBottomW}`);
    assert.ok(idModCheck.docCardCount >= 2, `Expected >=2 moderation doc cards, got ${idModCheck.docCardCount}`);
    assert.ok(idModCheck.docBtnHeights.every((h) => h === 34), `ID mod doc action buttons must all be 34px tall: ${idModCheck.docBtnHeights}`);
    assert.ok(idModCheck.docBtnRadii.every((r) => parseFloat(r) <= 8), `ID mod doc action buttons radius <=8px: ${idModCheck.docBtnRadii}`);
    assert.ok(idModCheck.footerBtnHeights.every((h) => h === 40), `ID mod footer buttons must all be 40px tall: ${idModCheck.footerBtnHeights}`);
    assert.ok(idModCheck.footerBtnRadii.every((r) => parseFloat(r) <= 8), `ID mod footer buttons radius <=8px: ${idModCheck.footerBtnRadii}`);
    await cdp.screenshot('e2e_v14_modal_id_mod.png');
    await cdp.eval(`document.querySelector('#modal_id_moderation')?.remove()`);

    // Contract modal
    await cdp.eval(`openContractModal(501)`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#contract_detail_modal_backdrop'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const contractModalAudit = await cdp.eval(`(() => {
      const m = document.getElementById('contract_detail_modal');
      const activeTab = m?.querySelector('.swipe-carousel-row > .btn:not(.btn-ghost)');
      const st = activeTab ? getComputedStyle(activeTab) : null;
      return {
        text: m ? m.innerText : '',
        activeTabBg: st ? st.backgroundColor : '',
        activeTabRadius: st ? st.borderRadius : '',
        activeTabBottomColor: st ? st.borderBottomColor : '',
      };
    })()`);
    assert.doesNotMatch(contractModalAudit.text, /[🟡🏛🏢📍📅⏳💰👤✏️]/u, 'Contract detail modal must hide emojis on mobile');
    assert.equal(contractModalAudit.activeTabBg, 'rgba(0, 0, 0, 0)', 'Contract detail modal active tab must use flat underline style');
    assert.equal(contractModalAudit.activeTabRadius, '0px', 'Contract detail modal active tab must not be rounded pill');
    assert.equal(contractModalAudit.activeTabBottomColor, 'rgb(17, 24, 39)', 'Contract detail modal active tab underline must be #111827');
    await cdp.eval(`document.querySelector('#contract_detail_modal_backdrop')?.remove()`);
    await verifyAndCloseModal(`openContractModal(501)`, '#contract_detail_modal_backdrop', 'e2e_v14_modal_contract.png');

    // showModal (#_mmodal) via real specialist creation modal in users.js
    await verifyAndCloseModal('window.openAddSpecialistModal()', '#_mmodal');

    // 3.5 Full Mobile Editing (v1.5.0): SMR calculator, contracts form, subcontracts/pricelists, users, templates, A4 editor
    // Ensure zero desktop-only readonly banners exist
    const readonlyCount = await cdp.eval(`document.querySelectorAll('.mobile-readonly-note').length`);
    assert.equal(readonlyCount, 0, 'Zero .mobile-readonly-note banners expected on mobile full-edit mode');

    // A) SMR Calculator (#cardSmrCalculatorBlock) + v2.1.4 geometric layout, raised .unsaved-bar, v2.1.6 swipes, pricelist picker & wizard single-close check
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('spec');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardSmrCalculatorBlock .smr-spec-row input'))`), 6000);
    const smrCheck = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const beforeRows = document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length;
      const firstInp = document.querySelector('#cardSmrCalculatorBlock .smr-spec-row input');
      const editable = Boolean(firstInp && !firstInp.readOnly && !firstInp.disabled);
      window._addCustomCardSmrLine('1001');
      const afterRows = document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length;
      const ordBoxBefore = document.getElementById('sub_order_params_box_1001');
      const tpBoxBefore = document.querySelector('#cardSmrCalculatorBlock .smr-tp-box');
      const saveBtn = document.getElementById('save_smr_spec_btn');
      const unsavedBar = document.getElementById('card_unsaved_bar');
      const cardBnav = document.getElementById('mob-card-bottom-bar');
      const uRect = unsavedBar ? unsavedBar.getBoundingClientRect() : null;
      const bRect = cardBnav ? cardBnav.getBoundingClientRect() : null;
      const app1Btn = document.querySelector('#cardSmrCalculatorBlock .smr-btn-app1');
      const docxBtn = document.querySelector('#cardSmrCalculatorBlock .smr-btn-subcontract-docx');
      const firstRowEl = document.querySelector('#cardSmrCalculatorBlock .smr-spec-row');
      const firstRowHeight = firstRowEl ? Math.round(firstRowEl.getBoundingClientRect().height) : 999;
      const smrSecTitle = document.querySelector('#cardSmrCalculatorBlock .sec-title');
      const smrTotalLbl = document.querySelector('#cardSmrCalculatorBlock .smr-total-lbl');
      const smrSpecTotal = document.getElementById('smr_spec_total_1001');
      const toolbarText = Array.from(document.querySelectorAll('#cardSmrCalculatorBlock .smr-toolbar-actions button')).filter(isElVis).map(b => b.innerText).join(' ');
      const delBtn = document.querySelector('#cardSmrCalculatorBlock .smr-spec-row .smr-cell-del button');
      const delRect = delBtn ? delBtn.getBoundingClientRect() : null;
      const calcBtn = document.querySelector('#cardSmrCalculatorBlock .smr-spec-row .smr-price-wrap button');
      return {
        beforeRows,
        afterRows,
        editable,
        firstRowHeight,
        hdrBadgesHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-hdr-badges')),
        hdrSubHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-hdr-subtitle')),
        customBtnHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-btn-custom-work')),
        techEditHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-tech-edit-btn')),
        taxBoxHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-tax-calc-box')),
        finBoxHidden: !isElVis(document.querySelector('#cardSmrCalculatorBlock .smr-fin-balance-box')),
        ordHiddenOnSpec: !isElVis(ordBoxBefore),
        tpHiddenOnSpec: !isElVis(tpBoxBefore),
        saveBtnVisible: isElVis(saveBtn),
        sameToolbarHeight: Boolean(app1Btn && docxBtn && Math.abs(app1Btn.getBoundingClientRect().height - docxBtn.getBoundingClientRect().height) <= 2),
        unsavedVisible: isElVis(unsavedBar),
        unsavedAboveBnav: Boolean(uRect && bRect && uRect.bottom <= bRect.top + 1),
        unsavedText: unsavedBar ? unsavedBar.innerText : '',
        toolbarText,
        delSquareCentered: Boolean(delRect && Math.abs(delRect.width - delRect.height) <= 1 && getComputedStyle(delBtn).justifyContent === 'center'),
        calcSvgCentered: Boolean(calcBtn?.querySelector('svg') && getComputedStyle(calcBtn).justifyContent === 'center'),
        smrSecTransform: smrSecTitle ? getComputedStyle(smrSecTitle).textTransform : '',
        smrTotalTransform: smrTotalLbl ? getComputedStyle(smrTotalLbl).textTransform : '',
        specTotalTabular: smrSpecTotal ? getComputedStyle(smrSpecTotal).fontVariantNumeric : '',
        saveBtnWeight: saveBtn ? parseInt(getComputedStyle(saveBtn).fontWeight, 10) : 999,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        noteCount: document.querySelectorAll('#cardSmrCalculatorBlock .mobile-readonly-note').length,
      };
    })()`);
    assert.equal(smrCheck.editable, true, 'SMR calculator inputs must be editable on mobile');
    assert.ok(smrCheck.firstRowHeight <= 135, `SMR spec row must be compact (<=135px), got ${smrCheck.firstRowHeight}px`);
    assert.equal(smrCheck.afterRows, smrCheck.beforeRows + 1, 'Adding SMR custom line must add row');
    assert.equal(smrCheck.noteCount, 0);
    assert.equal(smrCheck.hdrBadgesHidden, true, 'SMR Прайс-лист / Заявка badge line must be hidden on mobile');
    assert.equal(smrCheck.hdrSubHidden, true, 'SMR verbose subtitle must be hidden on mobile');
    assert.equal(smrCheck.customBtnHidden, true, 'SMR Произвольная работа button must be hidden on mobile');
    assert.equal(smrCheck.techEditHidden, true, 'SMR tech folder Изменить button must be hidden on mobile');
    assert.equal(smrCheck.taxBoxHidden, true, 'SMR Налогообложение block must be hidden on mobile');
    assert.equal(smrCheck.finBoxHidden, true, 'SMR Финансовый баланс block must be hidden on mobile');
    assert.equal(smrCheck.ordHiddenOnSpec, true, 'Order params block must sit on its own swipe slide');
    assert.equal(smrCheck.tpHiddenOnSpec, true, 'Additional expenses block must sit on its own swipe slide');
    assert.equal(smrCheck.saveBtnVisible, true, 'SMR Сохранить изменения button must stay visible on mobile');
    assert.equal(smrCheck.sameToolbarHeight, true, 'SMR toolbar buttons must have uniform geometric height');
    assert.equal(smrCheck.unsavedVisible, true, '#card_unsaved_bar must become visible on SMR edit');
    assert.equal(smrCheck.unsavedAboveBnav, true, '#card_unsaved_bar must sit cleanly above .mob-card-bottom-bar without overlap');
    assert.doesNotMatch(smrCheck.unsavedText, /[⚠️💾↩️]/u, '#card_unsaved_bar must hide emojis on mobile');
    assert.doesNotMatch(smrCheck.toolbarText, /[🔀🧮📄🤝🖨️]/u, 'SMR toolbar must hide emojis on mobile');
    assert.equal(smrCheck.delSquareCentered, true, 'SMR row delete button must be square and centered');
    assert.equal(smrCheck.calcSvgCentered, true, 'SMR row calc button must render centered SVG icon');
    assert.equal(smrCheck.smrSecTransform, 'none', 'SMR section title must be sentence-case on mobile');
    assert.equal(smrCheck.smrTotalTransform, 'none', 'SMR total label must be sentence-case on mobile');
    assert.match(smrCheck.specTotalTabular, /tabular-nums/, 'SMR total must enforce tabular-nums');
    assert.ok(smrCheck.saveBtnWeight <= 500, `Main Save button weight too heavy: ${smrCheck.saveBtnWeight}`);
    assert.ok(smrCheck.scrollWidth <= smrCheck.innerWidth + 2, `SMR horizontal overflow: ${smrCheck.scrollWidth} > ${smrCheck.innerWidth}`);
    await cdp.eval(`document.querySelector('#save_smr_spec_btn')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v214_unsaved_bar.png');
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v15_smr_header.png');
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock .smr-toolbar')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v214_smr_toolbar.png');
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock .smr-spec-table')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v15_smr_calc.png');
    await cdp.screenshot('e2e_v216_smr_spec.png');

    // Switch via swipe to Сумма заявки (order) & Доп. расходы (tp)
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.querySelector('#cardSmrCalculatorBlock .smr-spec-table'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-items')?.getAttribute('data-active-smr-slide') === 'order'`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const smrOrderCheck = await cdp.eval(`(() => {
      const ordBox = document.getElementById('sub_order_params_box_1001');
      const ordSaveBtn = document.querySelector('#cardSmrCalculatorBlock .sub-order-save-btn');
      const paramsRow = ordBox?.querySelector('.sub-order-params-row');
      const paramFieldTops = paramsRow ? Array.from(paramsRow.querySelectorAll('.sub-order-field')).map(el => Math.round(el.getBoundingClientRect().top)) : [];
      return {
        ordVisible: Boolean(ordBox && getComputedStyle(ordBox).display !== 'none'),
        ordSaveBg: ordSaveBtn ? getComputedStyle(ordSaveBtn).backgroundColor : '',
        ordSaveWeight: ordSaveBtn ? parseInt(getComputedStyle(ordSaveBtn).fontWeight, 10) : 999,
        params4ColSingleRow: paramFieldTops.length === 4 && Math.max(...paramFieldTops) - Math.min(...paramFieldTops) <= 2,
        paramsOverflow: paramsRow ? paramsRow.scrollWidth - paramsRow.clientWidth : 0,
      };
    })()`);
    assert.equal(smrOrderCheck.ordVisible, true, 'Order params slide must show after swipe');
    assert.equal(smrOrderCheck.ordSaveBg, 'rgb(255, 255, 255)', 'Order agreement button must use outlined white style');
    assert.ok(smrOrderCheck.ordSaveWeight <= 500, `Order agreement button weight too heavy: ${smrOrderCheck.ordSaveWeight}`);
    assert.equal(smrOrderCheck.params4ColSingleRow, true, 'Order params must align cleanly in a 4-column single strip');
    assert.ok(smrOrderCheck.paramsOverflow <= 1, `Order params row horizontal overflow: ${smrOrderCheck.paramsOverflow}px`);
    await cdp.eval(`document.querySelector('#sub_order_params_box_1001')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v216_smr_order.png');

    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.getElementById('sub_order_params_box_1001'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-items')?.getAttribute('data-active-smr-slide') === 'tp'`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const smrTpCheck = await cdp.eval(`(() => {
      const tpBox = document.querySelector('#cardSmrCalculatorBlock .smr-tp-box');
      const tpTotalLbl = document.querySelector('#cardSmrCalculatorBlock .smr-tp-total-lbl');
      return {
        tpVisible: Boolean(tpBox && getComputedStyle(tpBox).display !== 'none'),
        tpTotalTransform: tpTotalLbl ? getComputedStyle(tpTotalLbl).textTransform : '',
      };
    })()`);
    assert.equal(smrTpCheck.tpVisible, true, 'Additional expenses slide must show after swipe');
    assert.equal(smrTpCheck.tpTotalTransform, 'none', 'SMR additional expenses total label must be sentence-case on mobile');
    await cdp.screenshot('e2e_v214_smr_bottom.png');
    await cdp.screenshot('e2e_v216_smr_tp.png');

    await cdp.eval(`if (window.setMobileSmrSlide) setMobileSmrSlide('spec'); if (typeof window._resetCardDraft === 'function') window._resetCardDraft();`);
    await waitFor(() => cdp.eval(`!document.getElementById('card_unsaved_bar') || getComputedStyle(document.getElementById('card_unsaved_bar')).display === 'none'`), 4000);

    // Pricelist mobile bottom-sheet picker test
    await cdp.eval(`setCardTab('items')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardSmrCalculatorBlock .smr-btn-pricelist'))`), 6000);
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock .smr-btn-pricelist')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_smr_pricelist_picker_modal') && document.querySelector('#_smr_picker_list .smr-price-picker-row'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const pickerRowsBefore = await cdp.eval(`document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length`);
    await cdp.screenshot('e2e_v214_pricelist_picker.png');
    await cdp.eval(`document.querySelector('#_smr_picker_list .smr-price-picker-row')?.click();`);
    await waitFor(() => cdp.eval(`!document.getElementById('_smr_pricelist_picker_modal') && document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length === ${pickerRowsBefore + 1}`), 4000);

    // Приложение № 1 (Заказ) must open Document Editor cleanly without auth error
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock .smr-btn-app1')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_doc_editor_modal') && document.getElementById('_doc_sheet')?.innerText?.includes('Заказ-наряд'))`), 6000);
    await cdp.eval(`document.getElementById('_doc_editor_modal')?.remove();`);

    // Subcontract Wizard modal single-close check
    await cdp.eval(`window.openSubcontractWizardModal('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#_subcontract_wizard_modal .mobile-sheet-close'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const wizCloseCheck = await cdp.eval(`(() => {
      const m = document.getElementById('_subcontract_wizard_modal');
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const visCloseBtns = m ? Array.from(m.querySelectorAll('button')).filter(b => {
        if (!isElVis(b)) return false;
        const txt = (b.textContent || '').trim();
        return txt === '✕' || txt === '×' || txt === 'Закрыть' || b.classList.contains('mobile-sheet-close') || b.classList.contains('wiz-inner-close-btn');
      }) : [];
      return {
        visCloseCount: visCloseBtns.length,
        visCloseTexts: visCloseBtns.map(b => b.textContent.trim()),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(wizCloseCheck.visCloseCount, 1, `Wizard modal must show exactly 1 close button on mobile, got: ${JSON.stringify(wizCloseCheck.visCloseTexts)}`);
    assert.ok(wizCloseCheck.scrollWidth <= wizCloseCheck.innerWidth + 2, `Wizard modal overflow: ${wizCloseCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v214_wizard_single_close.png');
    await cdp.eval(`document.querySelector('#_subcontract_wizard_modal .mobile-sheet-close')?.click();`);
    await waitFor(() => cdp.eval(`!document.getElementById('_subcontract_wizard_modal')`), 4000);
    await cdp.eval(`if (typeof window._resetCardDraft === 'function') window._resetCardDraft();`);

    // B) Contracts page + openContractForm(501)
    await cdp.eval(`go('contracts')`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('contract_form_modal_backdrop'))`), 6000);
    await verifyAndCloseModal(`openContractForm(501)`, '#contract_form_modal_backdrop', 'e2e_v15_contract_form.png', `closeContractFormModal()`);
    const contractFormEditable = await cdp.eval(`(() => {
      openContractForm(501);
      const inp = document.getElementById('cf_purchase_id') || document.getElementById('cf_terms_text');
      const notes = document.querySelectorAll('.mobile-readonly-note').length;
      const ok = Boolean(inp && !inp.readOnly && !inp.disabled);
      closeContractFormModal();
      return { ok, notes };
    })()`);
    assert.equal(contractFormEditable.ok, true, 'Contract form fields must be editable on mobile');
    assert.equal(contractFormEditable.notes, 0);

    // C) Subcontract Price List Items & Subcontract Contract Modals
    await cdp.eval(`go('sub_pricelists')`);
    await waitFor(() => cdp.eval(`typeof window.openSubPriceListItemsModal === 'function'`), 6000);
    await verifyAndCloseModal(`window.openSubPriceListItemsModal(1)`, '#_sub_items_modal_backdrop', 'e2e_v15_sub_items.png');
    await verifyAndCloseModal(`window.openSubContractModal(null)`, '#_sub_contract_modal_backdrop');

    // D) Templates Modal
    await cdp.eval(`go('templates')`);
    await waitFor(() => cdp.eval(`typeof window.openCreateTemplateModal === 'function'`), 6000);
    await verifyAndCloseModal(`window.openCreateTemplateModal()`, '#_edit_tmpl_modal', 'e2e_v15_template_modal.png');

    // E) Users Add Form (#user_add_card)
    await cdp.eval(`go('users'); toggleUserForm(true);`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('nu_name'))`), 6000);
    const userAddOk = await cdp.eval(`(() => {
      const inp = document.getElementById('nu_name');
      return {
        editable: Boolean(inp && !inp.readOnly && !inp.disabled),
        notes: document.querySelectorAll('.mobile-readonly-note').length,
      };
    })()`);
    assert.equal(userAddOk.editable, true, 'Users add form must be editable on mobile');
    assert.equal(userAddOk.notes, 0);

    // F) A4 Document Editor (#_doc_editor_modal)
    await cdp.eval(`window.openDocumentEditor({ templateCode: 'subcontract_order', taskId: '1001' })`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_doc_sheet') && document.getElementById('_doc_sheet').innerText.includes('Заказ-наряд'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const docEditorState = await cdp.eval(`(() => {
      const sheet = document.getElementById('_doc_sheet');
      const saveBtn = document.getElementById('_doc_save_btn');
      const printBtn = document.getElementById('_doc_print_btn');
      const closeBtn = document.getElementById('_doc_close_btn');
      const statusSel = document.getElementById('_doc_edit_status');
      const banner = document.getElementById('_doc_locked_banner');
      const actionBtns = Array.from(document.querySelectorAll('#_doc_editor_modal .doc-ed-actions-row > button.btn:not(#_doc_close_btn), #_doc_editor_modal .doc-ed-dl-wrap > button.btn'));
      return {
        contentEditable: sheet ? sheet.getAttribute('contenteditable') : null,
        saveDisabled: saveBtn ? saveBtn.disabled : true,
        statusDisabled: statusSel ? statusSel.disabled : true,
        bannerDisplay: banner ? getComputedStyle(banner).display : null,
        printBg: printBtn ? getComputedStyle(printBtn).backgroundColor : '',
        closeTop: closeBtn ? Math.round(closeBtn.getBoundingClientRect().top) : 999,
        closeRadius: closeBtn ? getComputedStyle(closeBtn).borderRadius : '',
        actionHeights: actionBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
        actionRadii: actionBtns.map((b) => getComputedStyle(b).borderRadius),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(docEditorState.contentEditable, 'true', 'A4 sheet must be editable on mobile');
    assert.equal(docEditorState.saveDisabled, false, 'A4 save button must be enabled on mobile');
    assert.equal(docEditorState.statusDisabled, false, 'A4 status selector must be enabled on mobile');
    assert.equal(docEditorState.bannerDisplay, 'none', 'A4 locked banner must remain hidden when document is editable');
    assert.equal(docEditorState.printBg, 'rgb(255, 255, 255)', 'Print/PDF button must be calm white secondary button on mobile');
    assert.ok(docEditorState.closeTop <= 20, `Close button must sit neatly at top-right: ${docEditorState.closeTop}`);
    assert.ok(parseFloat(docEditorState.closeRadius) <= 8, `Close button radius <=8px: ${docEditorState.closeRadius}`);
    assert.equal(docEditorState.actionHeights.length, 4, `Expected 4 editor header buttons, got ${docEditorState.actionHeights.length}`);
    assert.ok(docEditorState.actionHeights.every((h) => h === 36), `All 4 doc editor buttons must be 36px tall: ${docEditorState.actionHeights}`);
    assert.ok(docEditorState.actionRadii.every((r) => parseFloat(r) <= 8), `Doc editor buttons radius <=8px: ${docEditorState.actionRadii}`);
    assert.ok(docEditorState.scrollWidth <= docEditorState.innerWidth + 2, `A4 editor overflow: ${docEditorState.scrollWidth} > ${docEditorState.innerWidth}`);
    await cdp.screenshot('e2e_v15_doc_editor.png');
    await cdp.eval(`document.getElementById('_doc_editor_modal')?.remove()`);
    await cdp.eval(`openCard('1001')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-main'))`), 6000);

    // 4. Field Offline Queue E2E: KJ + TMC + Chat while offline -> online FIFO replay
    state.mutationLog.length = 0;
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await cdp.eval(`S.isOnline = false; window.dispatchEvent(new Event('offline'));`);
    await new Promise((r) => setTimeout(r, 100));

    // Perform 3 mutations offline while inside Card 1001
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('closing');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.kj-mounted-label') && document.querySelector('#fact_mat_21'))`), 6000);

    await cdp.eval(`document.querySelector('.kj-mounted-label').click()`);
    await cdp.eval(`document.querySelector('#fact_mat_21').value = '290'; window.saveTaskMaterialsFact('1001', { silent: true })`);

    await cdp.eval(`setCardTab('chat')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#taskChatInput_tab'))`), 6000);
    await cdp.eval(`
      const inp = document.querySelector('#taskChatInput_tab');
      inp.value = 'Оффлайн тест из поля';
      window.sendTaskChatMessage('1001', 'tab');
    `);
    await new Promise((r) => setTimeout(r, 250));

    const offlineStatus = await cdp.eval(`(async () => {
      const box = await window.idbGetOutbox();
      return {
        outboxCount: box.length,
        urls: box.map(x => x.method + ' ' + x.url),
        msgVisible: document.body.innerText.includes('Оффлайн тест из поля'),
      };
    })()`);
    assert.ok(offlineStatus.outboxCount >= 3, `Expected >= 3 queued items, got ${JSON.stringify(offlineStatus)}`);
    assert.ok(offlineStatus.urls.some((u) => u.includes('/chats/room-1001/messages')), `Expected offline chat enqueue in ${JSON.stringify(offlineStatus)}`);
    assert.equal(offlineStatus.msgVisible, true, 'Optimistic offline chat message must appear in DOM');

    // Restore online and flush outbox
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await cdp.eval(`(async () => {
      S.isOnline = true;
      await window._offlineSyncOutbox({ manual: true });
    })()`);
    const remainingOutbox = await cdp.eval(`window.idbGetOutbox()`);
    assert.equal(remainingOutbox.length, 0, 'Outbox must drain cleanly to 0 after online sync');

    const pathsSynced = state.mutationLog.map((m) => `${m.method} ${m.path}`);
    assert.ok(pathsSynced.includes('PUT /ports/11'), `Missing synced PUT /ports/11 in ${pathsSynced}`);
    assert.ok(pathsSynced.includes('POST /tasks/1001/materials/save-fact'), `Missing synced TMC in ${pathsSynced}`);
    assert.ok(pathsSynced.includes('POST /chats/room-1001/messages'), `Missing synced chat in ${pathsSynced}`);
    assert.ok(
      pathsSynced.indexOf('PUT /ports/11') < pathsSynced.indexOf('POST /tasks/1001/materials/save-fact') &&
      pathsSynced.indexOf('POST /tasks/1001/materials/save-fact') < pathsSynced.indexOf('POST /chats/room-1001/messages'),
      `FIFO replay order violated: ${JSON.stringify(pathsSynced)}`
    );

    // 4b. Verify false-offline recovery while server is actually reachable (pull-to-refresh & probe)
    const recoveredOnline = await cdp.eval(`(async () => {
      S.isOnline = false;
      if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
      await window.checkServerConnectivity({ force: true, silent: true });
      return S.isOnline;
    })()`);
    assert.equal(recoveredOnline, true, 'App must recover from stale S.isOnline = false when server responds');

    const recoveredViaPtr = await cdp.eval(`(async () => {
      S.isOnline = false;
      if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
      await window.MobilePullToRefresh.triggerRefresh();
      return S.isOnline;
    })()`);
    assert.equal(recoveredViaPtr, true, 'Pull-to-Refresh must clear stale offline state when server responds');

    // 5. Profile notifications toggle + test button
    await cdp.eval(`go('profile')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mob_push_enabled_toggle'))`), 6000);
    await cdp.eval(`
      document.getElementById('toast-container')?.replaceChildren();
      document.querySelector('.mob-profile-notif-card')?.scrollIntoView({ block: 'center' });
      document.querySelector('.mob-profile-notif-test-btn').click();
    `);
    await cdp.screenshot('e2e_v14_profile_notif.png');

    // 5b. Mobile Role-Based Hiding (360x800): installer, designer, director, accountant, logistics
    await cdp.eval(`window.__e2eOrigUser = Object.assign({}, window.S.user);`);

    const switchRoleMobile = async (role) => {
      await cdp.eval(`(() => {
        const u = Object.assign({}, window.__e2eOrigUser, { role: ${JSON.stringify(role)} });
        window.S.user = u;
        localStorage.setItem('user', JSON.stringify(u));
        if (typeof window.renderNav === 'function') window.renderNav();
      })()`);
    };

    // 5b-1: Installer — hides bottom-nav forbidden tabs, finance tab, card edit modals, SMR calc add/del; preserves KJ/TMC/FO field work
    await switchRoleMobile('installer');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openCard('1001'); setCardTab('main');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-main') && getComputedStyle(document.querySelector('#cardTabPane-main')).display !== 'none')`), 6000);
    await new Promise((r) => setTimeout(r, 150));

    const installerCardCheck = await cdp.eval(`(() => {
      const navChecks = Array.from(document.querySelectorAll('#mobile-bottom-nav .mob-nav-item')).map(btn => ({
        tab: btn.dataset.tab,
        visible: getComputedStyle(btn).display !== 'none',
        allowed: typeof window.isPageAllowedForRole === 'function' ? window.isPageAllowedForRole(btn.dataset.tab, 'installer') : true,
      }));
      const finPill = document.querySelector('.mob-card-subtab-pill[data-card-tab="finance"], .card-tab-btn[data-tab="finance"]');
      const finPane = document.getElementById('cardTabPane-finance');
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const hubEl = document.getElementById('mobCardV2Hub');
      const balTile = document.getElementById('mobHubBalanceTile');
      const heroEdits = Array.from(document.querySelectorAll('.mob-hero-edit-btn, .mob-slide-action-ic')).filter(isElVis).length;
      const modalBtns = Array.from(document.querySelectorAll('[onclick*="openCardSectionModal"]')).filter(el => {
        const oc = el.getAttribute('onclick') || '';
        return isElVis(el) && (oc.includes("openCardSectionModal('object'") || oc.includes("openCardSectionModal('inflow'"));
      }).length;
      return {
        navChecks,
        hubVisible: isElVis(hubEl) && !balTile,
        finTabHidden: !isElVis(finPill) && !finPane,
        heroEdits,
        modalBtns,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(installerCardCheck.navChecks.length >= 4);
    for (const nc of installerCardCheck.navChecks) {
      assert.equal(nc.visible, nc.allowed, `Installer bottom-nav tab ${nc.tab} visibility mismatch`);
    }
    assert.equal(installerCardCheck.hubVisible, true, 'Installer must see 1-screen Mobile v2 Hub without Balance tile');
    assert.equal(installerCardCheck.finTabHidden, true, 'Installer must not see finance tab on mobile');
    assert.equal(installerCardCheck.heroEdits, 0, 'Installer must not see hero/object edit icons on mobile');
    assert.equal(installerCardCheck.modalBtns, 0, 'Installer must not see object/inflow section edit modal triggers on mobile');
    assert.ok(installerCardCheck.scrollWidth <= installerCardCheck.innerWidth + 2, `Installer card overflow: ${installerCardCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v16_installer_card.png');

    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('closing');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.kj-mounted-label') && document.querySelector('#fact_mat_21') && document.querySelector('#workerPhotoChecklistBox'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const installerSmrCheck = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('#cardTabPane-items button')).filter(b => getComputedStyle(b).display !== 'none');
      const hasSmrAdd = btns.some(b => b.textContent.includes('Добавить позицию из прайса')) || Boolean(document.querySelector('[id^="btnAddSecondContractorTop_"]'));
      const hasSmrDel = Array.from(document.querySelectorAll('#cardTabPane-items .smr-spec-row button')).some(b => getComputedStyle(b).display !== 'none');
      const ownSel = document.getElementById('smr_spec_own_company');
      const kjLbl = document.querySelector('.kj-mounted-label');
      const factInp = document.querySelector('#fact_mat_21');
      const foBox = document.querySelector('#workerPhotoChecklistBox');
      if (foBox) foBox.scrollIntoView({ block: 'nearest' });
      return {
        hasSmrAdd,
        hasSmrDel,
        ownCompanyLocked: !ownSel || Boolean(ownSel.disabled),
        kjVisible: Boolean(kjLbl && getComputedStyle(kjLbl).display !== 'none'),
        tmcEditable: Boolean(factInp && !factInp.disabled && !factInp.readOnly),
        foVisible: Boolean(foBox && getComputedStyle(foBox).display !== 'none'),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(installerSmrCheck.hasSmrAdd, false, 'Installer must not see SMR calc add/split controls on mobile');
    assert.equal(installerSmrCheck.hasSmrDel, false, 'Installer must not see SMR calc delete button on mobile');
    assert.equal(installerSmrCheck.ownCompanyLocked, true, 'Installer must not change own company in SMR calc on mobile');
    assert.equal(installerSmrCheck.kjVisible, true, 'Installer must keep KJ 1-tap toggle on mobile');
    assert.equal(installerSmrCheck.tmcEditable, true, 'Installer must keep TMC fact input editable on mobile');
    assert.equal(installerSmrCheck.foVisible, true, 'Installer must keep FO checklist on mobile');
    assert.ok(installerSmrCheck.scrollWidth <= installerSmrCheck.innerWidth + 2, `Installer SMR overflow: ${installerSmrCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v16_installer_smr.png');

    // 5b-2: Designer on contracts — hides + Новый контракт, Импорт реестра, and ✏️ Изменить
    await switchRoleMobile('designer');
    await cdp.eval(`go('contracts')`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('contracts_stats_widget'))`), 6000);
    const designerListCheck = await cdp.eval(`(() => {
      const visibleText = Array.from(document.querySelectorAll('button')).filter(b => getComputedStyle(b).display !== 'none').map(b => b.textContent);
      return {
        hasNewContract: visibleText.some(t => t.includes('Новый контракт')),
        hasImport: visibleText.some(t => t.includes('Импорт реестра')),
      };
    })()`);
    assert.equal(designerListCheck.hasNewContract, false, 'Designer must not see + Новый контракт on mobile');
    assert.equal(designerListCheck.hasImport, false, 'Designer must not see Импорт реестра on mobile');

    await cdp.eval(`openContractModal(501)`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('contract_detail_modal') && document.getElementById('contract_detail_modal').innerText.includes('ДОГ-2026-501'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const designerModalCheck = await cdp.eval(`(() => {
      const modal = document.getElementById('contract_detail_modal');
      const hasEditBtn = modal ? Array.from(modal.querySelectorAll('button')).some(b => getComputedStyle(b).display !== 'none' && (b.getAttribute('onclick') || '').includes('openContractForm')) : true;
      return {
        hasEditBtn,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(designerModalCheck.hasEditBtn, false, 'Designer must not see ✏️ Изменить on contract modal on mobile');
    assert.ok(designerModalCheck.scrollWidth <= designerModalCheck.innerWidth + 2);
    await cdp.screenshot('e2e_v16_designer_contracts.png');
    await cdp.eval(`closeContractModal()`);

    // 5b-3: Director on users — hides + Добавить пользователя, editUser, deleteUser, and toggleUserForm(true)
    await switchRoleMobile('director');
    await cdp.eval(`window.S.userFormOpen = false; window.S.teamActiveTab = 'users'; go('users');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('user_add_card'))`), 6000);
    await cdp.eval(`toggleUserForm(true);`);
    await new Promise((r) => setTimeout(r, 120));
    const directorUsersCheck = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter(b => getComputedStyle(b).display !== 'none' && b.getClientRects().length > 0);
      const addCard = document.getElementById('user_add_card');
      const th = document.querySelector('#app thead th');
      const activeTab = document.querySelector('#app .swipe-carousel-row > .btn.carousel-card:not(.btn-ghost)');
      const tabSt = activeTab ? getComputedStyle(activeTab) : null;
      return {
        hasAddUser: btns.some(b => b.textContent.includes('Добавить пользователя') || (b.getAttribute('onclick') || '').includes('toggleUserForm(')),
        hasEditUser: btns.some(b => (b.getAttribute('onclick') || '').includes('editUser(')),
        hasDeleteUser: btns.some(b => (b.getAttribute('onclick') || '').includes('deleteUser(')),
        addCardDisplay: addCard ? getComputedStyle(addCard).display : null,
        thTransform: th ? getComputedStyle(th).textTransform : '',
        thWeight: th ? parseInt(getComputedStyle(th).fontWeight, 10) : 999,
        activeTabBg: tabSt ? tabSt.backgroundColor : '',
        activeTabRadius: tabSt ? tabSt.borderRadius : '',
        activeTabBottomColor: tabSt ? tabSt.borderBottomColor : '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(directorUsersCheck.hasAddUser, false, 'Director must not see + Добавить пользователя on mobile');
    assert.equal(directorUsersCheck.hasEditUser, false, 'Director must not see editUser on mobile');
    assert.equal(directorUsersCheck.hasDeleteUser, false, 'Director must not see deleteUser on mobile');
    assert.equal(directorUsersCheck.addCardDisplay, 'none', 'Director toggleUserForm(true) must stay blocked on mobile');
    assert.equal(directorUsersCheck.thTransform, 'none', 'Users table header must not force uppercase on mobile');
    assert.ok(directorUsersCheck.thWeight <= 500, `Users table header weight too heavy: ${directorUsersCheck.thWeight}`);
    assert.equal(directorUsersCheck.activeTabBg, 'rgba(0, 0, 0, 0)', 'Users active tab must use flat underline style');
    assert.equal(directorUsersCheck.activeTabRadius, '0px', 'Users active tab must not have rounded pill corners');
    assert.equal(directorUsersCheck.activeTabBottomColor, 'rgb(17, 24, 39)', 'Users active tab underline must be #111827');
    assert.ok(directorUsersCheck.scrollWidth <= directorUsersCheck.innerWidth + 2);
    await cdp.screenshot('e2e_v16_director_users.png');

    // 5b-4: Accountant on Card 1001 — sees Balance tile in Mobile v2 Hub + finance pill in full mode, does NOT see cancel task / SMR calc add
    await switchRoleMobile('accountant');
    await cdp.eval(`openCard('1001'); setCardTab('main'); if (typeof toggleMobileCardFullMode === 'function') toggleMobileCardFullMode(false);`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobCardV2Hub') && document.querySelector('#mobHubBalanceTile') && document.querySelector('.mob-card-subtab-pill[data-card-tab="finance"]'))`), 6000);
    const accountantCardCheck = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const balTile = document.getElementById('mobHubBalanceTile');
      const finPane = document.getElementById('cardTabPane-finance');
      const hasCancelBtn = Array.from(document.querySelectorAll('button')).some(b => isElVis(b) && b.textContent.includes('Отменить заявку'));
      return {
        finTabVisible: isElVis(balTile) && Boolean(finPane),
        hasCancelBtn,
      };
    })()`);
    assert.equal(accountantCardCheck.finTabVisible, true, 'Accountant must see Balance tile & finance pane on mobile Hub');
    assert.equal(accountantCardCheck.hasCancelBtn, false, 'Accountant must not see cancel task button on mobile');
    await cdp.eval(`toggleMobileCardFullMode(true)`);
    await waitFor(() => cdp.eval(`(() => { const p = document.querySelector('.mob-card-subtab-pill[data-card-tab="finance"]'); return Boolean(p && getComputedStyle(p).display !== 'none' && p.getClientRects().length > 0); })()`), 4000);
    await cdp.eval(`toggleMobileCardFullMode(false)`);
    await cdp.eval(`setCardTab('items')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-items'))`), 6000);
    const accountantSmrAdd = await cdp.eval(`Array.from(document.querySelectorAll('#cardTabPane-items button')).some(b => getComputedStyle(b).display !== 'none' && b.textContent.includes('Добавить позицию из прайса'))`);
    assert.equal(accountantSmrAdd, false, 'Accountant must not see SMR calc add button on mobile');

    // 5b-5: Logistics — hides + Новый контракт, allows task creation in Kanban
    await switchRoleMobile('logistics');
    await cdp.eval(`go('contracts')`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('contracts_stats_widget'))`), 6000);
    const logisticsNewContract = await cdp.eval(`Array.from(document.querySelectorAll('button')).some(b => getComputedStyle(b).display !== 'none' && b.textContent.includes('Новый контракт'))`);
    assert.equal(logisticsNewContract, false, 'Logistics must not see + Новый контракт on mobile');
    await cdp.eval(`go('kanban')`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('ntask'))`), 6000);
    const logisticsCanCreateTask = await cdp.eval(`Boolean(document.getElementById('ntask') && getComputedStyle(document.getElementById('ntask')).display !== 'none' && document.getElementById('addBtn') && getComputedStyle(document.getElementById('addBtn')).display !== 'none')`);
    assert.equal(logisticsCanCreateTask, true, 'Logistics must keep task creation controls on mobile');

    // 5c. Mobile v2 (v2.0.0) checks on 360x800: Сводка, 1-экранный Хаб, 1-тап шторки, динамический ФО, схема
    await switchRoleMobile('admin');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); go('dashboard');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobDashV2') && document.getElementById('mobDashStagesGrid'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const dashV2Check = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const dash = document.getElementById('mobDashV2');
      const quick = dash?.querySelector('.mob-dash-quick-grid');
      const bnav = document.getElementById('mobile-bottom-nav');
      const stages = document.querySelectorAll('#mobDashStagesGrid .mob-stage-tile').length;
      const navDashLbl = document.querySelector('#mobile-bottom-nav .mob-nav-item[data-tab="dashboard"] .mob-nav-label')?.textContent?.trim() || '';
      const gapToBottomNav = (bnav && quick) ? Math.round(bnav.getBoundingClientRect().top - quick.getBoundingClientRect().bottom) : -1;
      const stageAmt = document.querySelector('#mobDashStagesGrid .mob-stage-amt');
      const stageName = document.querySelector('#mobDashStagesGrid .mob-stage-name');
      const stageAmtSt = stageAmt ? getComputedStyle(stageAmt) : null;
      const stageNameSt = stageName ? getComputedStyle(stageName) : null;
      return {
        dashVisible: isElVis(dash),
        stages,
        navDashLbl,
        gapToBottomNav,
        stageAmtSize: stageAmtSt ? parseFloat(stageAmtSt.fontSize) : 0,
        stageNameSize: stageNameSt ? parseFloat(stageNameSt.fontSize) : 99,
        stageAmtWeight: stageAmtSt ? parseInt(stageAmtSt.fontWeight, 10) : 999,
        stageNameWeight: stageNameSt ? parseInt(stageNameSt.fontWeight, 10) : 999,
        stageAmtTabular: stageAmtSt ? stageAmtSt.fontVariantNumeric : '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(dashV2Check.dashVisible, true, 'Mobile v2 dashboard (#mobDashV2) must be visible');
    assert.equal(dashV2Check.stages, 5, 'Summary stages grid must render 5 stage tiles');
    assert.equal(dashV2Check.navDashLbl, 'Сводка', 'Mobile dashboard nav label must be Сводка');
    assert.ok(dashV2Check.gapToBottomNav >= 0 && dashV2Check.gapToBottomNav <= 28, `Summary gap to bottom nav out of range: ${dashV2Check.gapToBottomNav}px`);
    assert.ok(dashV2Check.stageAmtSize >= dashV2Check.stageNameSize + 6, `Stage amount font-size (${dashV2Check.stageAmtSize}) must clearly dominate stage name (${dashV2Check.stageNameSize})`);
    assert.ok(dashV2Check.stageNameWeight <= 500, `Stage name weight too heavy: ${dashV2Check.stageNameWeight}`);
    assert.ok(dashV2Check.stageAmtWeight <= 600, `Stage amount weight must be <= 600, got ${dashV2Check.stageAmtWeight}`);
    assert.match(dashV2Check.stageAmtTabular, /tabular-nums/, 'Stage amount must use tabular-nums');
    assert.ok(dashV2Check.scrollWidth <= dashV2Check.innerWidth + 2, `Summary overflow: ${dashV2Check.scrollWidth}`);
    await cdp.screenshot('e2e_v20_summary_stages.png');

    // 5c-2: Installer 1-screen Hub + Dynamic FO Sheet + KJ Sheet + Docs Sheet
    await switchRoleMobile('installer');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openCard('1001'); setCardTab('main'); if (typeof toggleMobileCardFullMode === 'function') toggleMobileCardFullMode(false);`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobCardV2Hub') && document.querySelectorAll('#mobCardV2Hub .mob-hub-tile').length === 6)`), 6000);
    await new Promise((r) => setTimeout(r, 150));
      const hubInstallerCheck = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const hub = document.getElementById('mobCardV2Hub');
      const cardBar = document.querySelector('.mob-card-bottom-bar');
      const tilesEls = Array.from(document.querySelectorAll('#mobCardV2Hub .mob-hub-tile'));
      const tileKeys = tilesEls.map(el => el.getAttribute('data-tile-key'));
      const ctaEl = hub?.querySelector('.mob-hub-cta');
      const tiles = tilesEls.length;
      const lastTileBottom = tilesEls.length ? tilesEls[tilesEls.length - 1].getBoundingClientRect().bottom : 0;
      const ctaGap = ctaEl ? Math.round(ctaEl.getBoundingClientRect().top - lastTileBottom) : 99;
      const balTile = document.getElementById('mobHubBalanceTile');
      const orderBtn = document.getElementById('mobHubOrderBtn');
      const fullBtn = hub?.querySelector('.mob-hub-full-btn');
      const subbar = document.querySelector('.mob-card-subtab-bar');
      const gapToCardBar = (cardBar && hub) ? Math.round(cardBar.getBoundingClientRect().top - hub.getBoundingClientRect().bottom) : -1;
      return {
        hubVisible: isElVis(hub),
        tiles,
        tileKeys,
        hasOrderBtn: isElVis(orderBtn),
        hasFullBtn: isElVis(fullBtn),
        ctaGap,
        hasBalance: Boolean(balTile),
        subbarHidden: !isElVis(subbar),
        gapToCardBar,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(hubInstallerCheck.hubVisible, true, 'Mobile v2 Hub must be visible for installer');
    assert.equal(hubInstallerCheck.tiles, 6, 'Mobile v2 Hub must have 6 quick tiles');
    assert.deepEqual(hubInstallerCheck.tileKeys, ['docs', 'shipments', 'tmc', 'scheme', 'kj', 'photo'], 'Installer tiles must match field workflow order');
    assert.equal(hubInstallerCheck.hasOrderBtn, true, 'Installer hub must show top Заявка и условия button');
    assert.equal(hubInstallerCheck.hasFullBtn, false, 'Installer hub must hide ⊞ Полная button');
    assert.ok(hubInstallerCheck.ctaGap >= 6, `Last hub tile overlaps CTA button (gap=${hubInstallerCheck.ctaGap}px)`);
    assert.equal(hubInstallerCheck.hasBalance, false, 'Installer must not have Balance tile');
    assert.equal(hubInstallerCheck.subbarHidden, true, 'Duplicate subtab bar must be hidden in Hub mode');
    assert.ok(hubInstallerCheck.gapToCardBar >= 0 && hubInstallerCheck.gapToCardBar <= 28, `Installer hub gap to bottom bar out of range: ${hubInstallerCheck.gapToCardBar}px`);
    assert.ok(hubInstallerCheck.scrollWidth <= hubInstallerCheck.innerWidth + 2, `Hub installer overflow: ${hubInstallerCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v20_hub_installer.png');
    await cdp.screenshot('e2e_v21_hub_installer.png');

    // v2.1 Order & Params sheet + Printable A4 order modal
    await cdp.eval(`document.getElementById('mobHubOrderBtn')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobV2SheetOverlay.is-open .mob-sh-body')?.textContent?.includes('Дорога, ГСМ'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const orderSheetCheck = await cdp.eval(`({
      hasRoad: Boolean(document.querySelector('#mobV2SheetOverlay')?.textContent?.includes('Проезд / ГСМ')),
      hasExtras: Boolean(document.querySelector('#mobV2SheetOverlay')?.textContent?.includes('Алмазное бурение')),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })`);
    assert.equal(orderSheetCheck.hasRoad, true, 'Order sheet must show road/fuel line');
    assert.equal(orderSheetCheck.hasExtras, true, 'Order sheet must show extra works line');
    assert.ok(orderSheetCheck.scrollWidth <= orderSheetCheck.innerWidth + 2, `Order sheet overflow: ${orderSheetCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v21_sheet_order.png');

    await cdp.eval(`closeMobileHubSheet(); openMobileOrderDocument('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobOrderDocModal'))`), 4000);
    const orderDocCheck = await cdp.eval(`(() => {
      const modal = document.getElementById('mobOrderDocModal');
      const txt = modal ? modal.innerText : '';
      return {
        textOk: txt.includes('ЗАЯВКА № 1001') && !txt.includes('ЗАКАЗ-НАРЯД'),
        hasOfferBox: Boolean(modal && modal.querySelector('.mob-doc-offer-box')),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(orderDocCheck.textOk, true, 'Order document modal must render ЗАЯВКА № 1001 (not Заказ-наряд)');
    assert.equal(orderDocCheck.hasOfferBox, true, 'Order document must include offer acceptance section');
    assert.ok(orderDocCheck.scrollWidth <= orderDocCheck.innerWidth + 2);
    await cdp.eval(`closeMobileOrderDocument();`);

    // v2.1 Installer clean СМР tab + swipe between Заявка -> Отгрузки -> Сдача и КЖ
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('worker_order');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobWorkerOrderSummaryCard .mob-wrk-order-card'))`), 6000);
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.querySelector('#mobWorkerOrderSummaryCard'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-items')?.getAttribute('data-active-smr-slide') === 'shipments' && document.querySelectorAll('#shipmentsListContainer .mob-ship-card').length === 2`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const smrShipsCheck = await cdp.eval(`(() => {
      const vw = window.innerWidth;
      const cards = Array.from(document.querySelectorAll('#shipmentsListContainer .mob-ship-card'));
      const btns = Array.from(document.querySelectorAll('#shipmentsListContainer .mob-ship-btn'));
      const deskWrap = document.querySelector('#shipmentsListContainer .shipments-desktop-wrap');
      const calcBlock = document.getElementById('cardSmrCalculatorBlock');
      const outlineBtn = btns.find(b => b.classList.contains('btn-outline') && !b.classList.contains('is-primary'));
      return {
        deskHidden: !deskWrap || getComputedStyle(deskWrap).display === 'none',
        calcHidden: !calcBlock || getComputedStyle(calcBlock).display === 'none',
        cardsCount: cards.length,
        cardsFit: cards.every(c => c.getBoundingClientRect().right <= vw + 1),
        btnsFit: btns.every(b => b.getBoundingClientRect().right <= vw + 1 && b.getBoundingClientRect().height <= 40),
        outlineNotOrange: outlineBtn ? !getComputedStyle(outlineBtn).backgroundColor.includes('255, 98, 0') && !getComputedStyle(outlineBtn).backgroundColor.includes('249, 115, 22') : false,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: vw,
      };
    })()`);
    assert.equal(smrShipsCheck.deskHidden, true, 'Desktop shipments table must stay hidden on mobile');
    assert.equal(smrShipsCheck.calcHidden, true, 'Heavy desktop SMR calculator must stay hidden for installer on mobile');
    assert.equal(smrShipsCheck.cardsCount, 2, 'Mobile shipments list must render 2 cards');
    assert.equal(smrShipsCheck.cardsFit, true, 'All mobile shipment cards must fit within 360px');
    assert.equal(smrShipsCheck.btnsFit, true, 'All shipment action buttons must fit cleanly without huge height');
    assert.equal(smrShipsCheck.outlineNotOrange, true, 'Secondary shipment outline buttons must not be solid orange');
    assert.ok(smrShipsCheck.scrollWidth <= smrShipsCheck.innerWidth + 2, `Mobile shipments tab overflow: ${smrShipsCheck.scrollWidth}`);
    await cdp.eval(`document.getElementById('shipmentsBlock')?.scrollIntoView({ block: 'start' });`);
    await cdp.screenshot('e2e_v21_smr_shipments.png');

    // v2.1.1 Compact SMR closing checklist check (swipe to Сдача и КЖ)
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.getElementById('shipmentsBlock'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-items')?.getAttribute('data-active-smr-slide') === 'closing'`), 4000);
    await cdp.eval(`document.getElementById('smrClosingBlock')?.scrollIntoView({ block: 'start' });`);
    await new Promise((r) => setTimeout(r, 150));
    const smrChecklistCheck = await cdp.eval(`(() => {
      const vw = window.innerWidth;
      const rows = Array.from(document.querySelectorAll('#smrChecklistContainer .smr-chk-row'));
      const titles = Array.from(document.querySelectorAll('#smrChecklistContainer .smr-chk-row-title'));
      const descs = Array.from(document.querySelectorAll('#smrChecklistContainer .smr-chk-row-desc'));
      const dateInp = document.getElementById('cardSmrActualEndDate');
      const dateRow = dateInp ? dateInp.closest('.smr-chk-row') : null;
      const dateTitle = dateRow ? dateRow.querySelector('.smr-chk-row-title') : null;
      const dTitleR = dateTitle ? dateTitle.getBoundingClientRect() : null;
      const dInpR = dateInp ? dateInp.getBoundingClientRect() : null;
      return {
        rowCount: rows.length,
        allTitlesWide: titles.length === 5 && titles.every(t => t.getBoundingClientRect().width >= 160),
        allDescsWide: descs.length === 5 && descs.every(d => d.getBoundingClientRect().width >= 120),
        dateNoOverlap: Boolean(dTitleR && dInpR && dTitleR.bottom <= dInpR.top + 2),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: vw,
      };
    })()`);
    assert.equal(smrChecklistCheck.rowCount, 5, 'SMR checklist must render 5 rows');
    assert.equal(smrChecklistCheck.allTitlesWide, true, 'All SMR checklist row titles must span full row width (>=160px)');
    assert.equal(smrChecklistCheck.allDescsWide, true, 'All SMR checklist descriptions must stay readable (>=120px)');
    assert.equal(smrChecklistCheck.dateNoOverlap, true, 'SMR end date input must sit cleanly below title row');
    assert.ok(smrChecklistCheck.scrollWidth <= smrChecklistCheck.innerWidth + 2, `SMR checklist overflow: ${smrChecklistCheck.scrollWidth}`);
    await cdp.eval(`document.getElementById('smrChecklistContainer')?.scrollIntoView({ block: 'start' });`);
    await cdp.screenshot('e2e_v211_smr_checklist.png');

    // Toggle collapse / expand on SMR installer checklist
    const smrCollapseCheck = await cdp.eval(`(() => {
      const card = document.querySelector('#smrChecklistContainer .smr-chk-card');
      const head = document.querySelector('#smrChecklistContainer .smr-chk-head');
      const list = document.querySelector('#smrChecklistContainer .smr-chk-list');
      head.click();
      const collapsedClass = card.classList.contains('is-collapsed');
      const hiddenDisplay = getComputedStyle(list).display;
      return { collapsedClass, hiddenDisplay };
    })()`);
    assert.equal(smrCollapseCheck.collapsedClass, true, 'SMR checklist card must collapse on header tap');
    assert.equal(smrCollapseCheck.hiddenDisplay, 'none', 'SMR checklist list must be hidden when collapsed');
    await cdp.screenshot('e2e_v214_checklist_collapsed.png');
    await cdp.eval(`document.querySelector('#smrChecklistContainer .smr-chk-head')?.click();`);

    await cdp.eval(`if (typeof toggleMobileCardFullMode === 'function') toggleMobileCardFullMode(false); setCardTab('main');`);

    // v2.1.1 Mobile Chat: DM list never stuck on "Загрузка...", "+ Новый" picker, DM/Task call buttons
    await cdp.eval(`go('chat');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#chat-sidebar-users .chat-user-row'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const chatListCheck = await cdp.eval(`({
      txt: document.getElementById('chat-sidebar-users')?.innerText || '',
      hasNameless: Boolean(document.getElementById('chat-sidebar-users')?.innerText?.includes('Сотрудник #9')),
      hasAdmin: Boolean(document.getElementById('chat-sidebar-users')?.innerText?.includes('Петров И.В.')),
      hasNewBtn: Boolean(document.getElementById('btnNewDirectChat')),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })`);
    assert.equal(chatListCheck.txt.includes('Загрузка...'), false, 'Chat list must not stay stuck on Загрузка...');
    assert.equal(chatListCheck.hasNameless, true, 'Chat list must handle users with missing full_name/username');
    assert.equal(chatListCheck.hasAdmin, true, 'Chat list must show Петров И.В.');
    assert.equal(chatListCheck.hasNewBtn, true, 'Chat list must show + Новый button');
    assert.ok(chatListCheck.scrollWidth <= chatListCheck.innerWidth + 2, `Chat list overflow: ${chatListCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v211_chat_list.png');

    await cdp.eval(`document.getElementById('btnNewDirectChat')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_new_chat_picker_modal') && document.querySelector('#_new_chat_picker_list .chat-picker-row'))`), 4000);
    await cdp.eval(`document.querySelector('#_new_chat_picker_list .btn-primary')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('chat-main-container')?.classList.contains('chat-open-mobile') && document.getElementById('mainChatCallBtn')?.style.display !== 'none')`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const dmCallHref = await cdp.eval(`document.getElementById('mainChatCallBtn')?.getAttribute('href') || ''`);
    assert.equal(dmCallHref, 'tel:+74955551234', 'DM call button must link to normalized tel:+74955551234');
    await cdp.screenshot('e2e_v211_chat_dm_call.png');

    await cdp.eval(`closeMobileChat(); switchChatSidebarTab('tasks'); document.querySelector('#chat-sidebar-tasks-list > div[onclick]')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('chat-main-container')?.classList.contains('chat-open-mobile') && S.activeTaskChatId === '1001')`), 4000);
    await cdp.eval(`openTaskCallSheet('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#_chat_call_sheet .chat-call-sheet-btn[href^="tel:"]'))`), 4000);
    await cdp.eval(`document.getElementById('_chat_call_sheet')?.remove(); switchChatSidebarTab('direct'); closeMobileChat();`);

    // v2.1 Company Handbook + Bottom Nav check for installer (4 tabs: Заявки, Компания, Чаты, Профиль)
    await cdp.eval(`go('company_hub');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('companyHubRoot') && document.querySelectorAll('#companyHubRoot .ch-card').length >= 1)`), 6000);
    await new Promise((r) => setTimeout(r, 180));
    const companyNavCheck = await cdp.eval(`(() => {
      const bnav = document.getElementById('mobile-bottom-nav');
      const bnavRect = bnav ? bnav.getBoundingClientRect() : null;
      const visibleTabs = Array.from(document.querySelectorAll('#mobile-bottom-nav .mob-nav-item')).filter(el => getComputedStyle(el).display !== 'none');
      const labelsOk = visibleTabs.every(el => {
        const lbl = el.querySelector('.mob-nav-label');
        return lbl && bnavRect && lbl.getBoundingClientRect().bottom <= bnavRect.bottom + 1;
      });
      const chTabSt = document.querySelector('#companyHubRoot .ch-tab.active') ? getComputedStyle(document.querySelector('#companyHubRoot .ch-tab.active')) : null;
      return {
        tabNames: visibleTabs.map(el => el.getAttribute('data-tab')),
        labelsOk,
        chTabBg: chTabSt ? chTabSt.backgroundColor : '',
        chTabRadius: chTabSt ? chTabSt.borderRadius : '',
        chTabBottomColor: chTabSt ? chTabSt.borderBottomColor : '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.deepEqual(companyNavCheck.tabNames, ['tasks', 'company_hub', 'chat', 'profile'], 'Installer bottom nav must show 4 tabs including Компания');
    assert.equal(companyNavCheck.labelsOk, true, 'Bottom nav labels must not clip below nav bar');
    assert.equal(companyNavCheck.chTabBg, 'rgba(0, 0, 0, 0)', 'Company hub active tab must use flat underline style');
    assert.equal(companyNavCheck.chTabRadius, '0px', 'Company hub active tab must not have rounded corners');
    assert.equal(companyNavCheck.chTabBottomColor, 'rgb(17, 24, 39)', 'Company hub active tab underline must be #111827');
    assert.ok(companyNavCheck.scrollWidth <= companyNavCheck.innerWidth + 2, `Company hub companies tab overflow: ${companyNavCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v21_company_hub.png');

    for (const chTab of ['poas', 'team', 'permits']) {
      await cdp.eval(`window.setCompanyHubTab(${JSON.stringify(chTab)});`);
      await waitFor(() => cdp.eval(`Boolean(document.querySelector('#companyHubRoot .ch-card'))`), 4000);
      const sw = await cdp.eval(`({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
      assert.ok(sw.sw <= sw.iw + 2, `Company hub tab ${chTab} overflow: ${sw.sw} > ${sw.iw}`);
    }
    await cdp.eval(`openCard('1001'); setCardTab('main');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobCardV2Hub'))`), 4000);

    // Photo sheet: default SKS vs dynamic Video surveillance template
    await cdp.eval(`openMobileHubSheet('photo', '1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobV2SheetOverlay.is-open .mob-sh-fo-row'))`), 4000);
    const sksFoCount = await cdp.eval(`document.querySelectorAll('#mobV2SheetOverlay .mob-sh-fo-row').length`);
    assert.ok(sksFoCount >= 5, `Expected >=5 FO items for default SKS, got ${sksFoCount}`);

    await cdp.eval(`(() => {
      const t = S.tasks.find(x => String(x.id) === '1001');
      if (t) {
        window.__e2eOrigWorkType = t.workType;
        t.workType = 'Видеонаблюдение';
      }
      document.getElementById('toast-container')?.replaceChildren();
      openMobileHubSheet('photo', '1001');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobV2SheetOverlay.is-open')?.textContent?.includes('Камера и крепёж'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const cctvFoCheck = await cdp.eval(`({
      rows: document.querySelectorAll('#mobV2SheetOverlay .mob-sh-fo-row').length,
      hasCameraItem: Boolean(document.querySelector('#mobV2SheetOverlay')?.textContent?.includes('Камера и крепёж')),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })`);
    assert.equal(cctvFoCheck.hasCameraItem, true, 'Dynamic FO sheet must switch items for Видеонаблюдение');
    assert.ok(cctvFoCheck.scrollWidth <= cctvFoCheck.innerWidth + 2, `FO sheet overflow: ${cctvFoCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v20_sheet_photo.png');
    await cdp.eval(`(() => {
      const t = S.tasks.find(x => String(x.id) === '1001');
      if (t) t.workType = window.__e2eOrigWorkType;
      delete window.__e2eOrigWorkType;
    })()`);

    // KJ quick sheet
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openMobileHubSheet('kj', '1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobV2SheetOverlay.is-open .mob-sh-kj-row'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const kjSheetCheck = await cdp.eval(`({
      rows: document.querySelectorAll('#mobV2SheetOverlay .mob-sh-kj-row').length,
      lenInputs: document.querySelectorAll('#mobV2SheetOverlay .mob-sh-len-inp').length,
      toggles: document.querySelectorAll('#mobV2SheetOverlay .mob-sh-kj-tog').length,
      hasBuildBtn: Boolean(document.getElementById('mobSheetKjBuildBtn')),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    })`);
    assert.ok(kjSheetCheck.rows >= 1, 'KJ sheet must render cable lines');
    assert.ok(kjSheetCheck.lenInputs >= 1, 'KJ sheet must render length inputs');
    assert.ok(kjSheetCheck.toggles >= 1, 'KJ sheet must render mount toggles');
    assert.equal(kjSheetCheck.hasBuildBtn, true, 'KJ sheet must render build journal button');
    assert.ok(kjSheetCheck.scrollWidth <= kjSheetCheck.innerWidth + 2, `KJ sheet overflow: ${kjSheetCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v20_sheet_kj.png');

    // Docs sheet & close
    await cdp.eval(`openMobileHubSheet('docs', '1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobV2SheetOverlay.is-open .mob-sh-body')?.textContent?.trim())`), 4000);
    await cdp.eval(`closeMobileHubSheet();`);
    await new Promise((r) => setTimeout(r, 250));

    // 5c-3: Director Hub with Balance tile + Full Mode toggle
    await switchRoleMobile('director');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openCard('1001'); setCardTab('main'); if (typeof toggleMobileCardFullMode === 'function') toggleMobileCardFullMode(false);`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobCardV2Hub') && document.getElementById('mobHubBalanceTile'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const hubDirectorCheck = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const hub = document.getElementById('mobCardV2Hub');
      const cardBar = document.querySelector('.mob-card-bottom-bar');
      const gapToCardBar = (cardBar && hub) ? Math.round(cardBar.getBoundingClientRect().top - hub.getBoundingClientRect().bottom) : -1;
      return {
        balVisible: isElVis(document.getElementById('mobHubBalanceTile')),
        tiles: document.querySelectorAll('#mobCardV2Hub .mob-hub-tile').length,
        gapToCardBar,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(hubDirectorCheck.balVisible, true, 'Director Hub must show Balance tile');
    assert.equal(hubDirectorCheck.tiles, 6, 'Director Hub must show 6 quick tiles');
    assert.ok(hubDirectorCheck.gapToCardBar >= 0 && hubDirectorCheck.gapToCardBar <= 28, `Director hub gap to bottom bar out of range: ${hubDirectorCheck.gapToCardBar}px`);
    assert.ok(hubDirectorCheck.scrollWidth <= hubDirectorCheck.innerWidth + 2, `Director hub overflow: ${hubDirectorCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v20_hub_director.png');

    await cdp.eval(`toggleMobileCardFullMode(true);`);
    await waitFor(() => cdp.eval(`(() => { const bar = document.querySelector('.mob-card-subtab-bar'); return document.body.classList.contains('mob-v2-full-mode') && Boolean(bar && getComputedStyle(bar).display !== 'none'); })()`), 4000);
    await cdp.eval(`toggleMobileCardFullMode(false);`);

    // 5c-4: Mobile Scheme Editor Dock + Auto-Backdrop from Task Attachments (Stage 1 / v2.1.1)
    await switchRoleMobile('installer');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openSchemeEditor('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_scheme_editor_modal')?.classList.contains('mob-scheme-active') && document.getElementById('_scheme_canvas')?.getAttribute('data-backdrop-loaded') === '1')`), 6000);
    await new Promise((r) => setTimeout(r, 180));
    const schemeMobCheck = await cdp.eval(`(() => {
      const isElVis = (el) => Boolean(el && getComputedStyle(el).display !== 'none' && el.getClientRects().length > 0);
      const hdr = document.querySelector('#_scheme_editor_modal .mob-scheme-hdr');
      return {
        dockVisible: isElVis(document.querySelector('#_scheme_editor_modal .mob-scheme-dock')),
        portBtn: isElVis(document.getElementById('_mob_scheme_port_btn')),
        bgBtn: isElVis(document.getElementById('_mob_scheme_bg_btn')),
        colorBtn: isElVis(document.getElementById('_mob_scheme_color_btn')),
        moreBtn: isElVis(document.getElementById('_mob_scheme_more_btn')),
        backdropLoaded: document.getElementById('_scheme_canvas')?.getAttribute('data-backdrop-loaded') === '1',
        hdrHeight: hdr ? Math.round(hdr.getBoundingClientRect().height) : 999,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(schemeMobCheck.dockVisible, true, 'Mobile scheme dock must be visible');
    assert.equal(schemeMobCheck.portBtn, true, 'Mobile scheme port button must be visible');
    assert.equal(schemeMobCheck.bgBtn, true, 'Mobile scheme plan backdrop button must be visible');
    assert.equal(schemeMobCheck.colorBtn, true, 'Mobile scheme color button must be visible');
    assert.equal(schemeMobCheck.moreBtn, true, 'Mobile scheme more button must be visible');
    assert.equal(schemeMobCheck.backdropLoaded, true, 'Scheme editor must auto-load task plan attachment #42 as backdrop');
    assert.ok(schemeMobCheck.hdrHeight <= 56, `Mobile scheme header must fit in single row (<=56px), got ${schemeMobCheck.hdrHeight}px`);
    assert.ok(schemeMobCheck.scrollWidth <= schemeMobCheck.innerWidth + 2, `Mobile scheme overflow: ${schemeMobCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v20_scheme_mobile.png');
    await cdp.screenshot('e2e_v211_scheme_backdrop.png');

    await cdp.eval(`document.getElementById('_mob_scheme_bg_btn')?.click();`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('_mob_scheme_bg_sheet') && document.getElementById('_mob_scheme_pick_file_btn') && document.getElementById('_mob_scheme_att_list')?.textContent?.includes('План_портов_ВСП.png'))`), 4000);
    await cdp.eval(`document.getElementById('_mob_scheme_bg_sheet')?.remove(); document.getElementById('_scheme_close_btn')?.click();`);
    await waitFor(() => cdp.eval(`!document.getElementById('_scheme_editor_modal')`), 4000);
    await switchRoleMobile('admin');

    // 5c-5: Tall real Android viewport 412x915 (is-native-phone, no preview bezel) full-height check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 412,
      height: 915,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await cdp.eval(`(() => {
      document.getElementById('toast-container')?.replaceChildren();
      document.body.classList.remove('in-phone-frame');
      document.body.classList.add('is-native-phone');
      const tb = document.getElementById('desktop-preview-toolbar');
      if (tb) tb.style.display = 'none';
      if (window.enhanceMobileLayout) window.enhanceMobileLayout();
      go('dashboard');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobDashV2') && document.body.classList.contains('mob-v2-dash-active'))`), 6000);
    await new Promise((r) => setTimeout(r, 180));
    const tallDashCheck = await cdp.eval(`(() => {
      const dash = document.getElementById('mobDashV2');
      const quick = dash?.querySelector('.mob-dash-quick-grid');
      const bnav = document.getElementById('mobile-bottom-nav');
      return {
        gapToBottomNav: (bnav && quick) ? Math.round(bnav.getBoundingClientRect().top - quick.getBoundingClientRect().bottom) : -1,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(tallDashCheck.gapToBottomNav >= 0 && tallDashCheck.gapToBottomNav <= 24, `Tall 412x915 summary gap out of range: ${tallDashCheck.gapToBottomNav}px`);
    assert.ok(tallDashCheck.scrollWidth <= tallDashCheck.innerWidth + 2, `Tall 412x915 summary overflow: ${tallDashCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v201_summary_412x915.png');

    await switchRoleMobile('installer');
    await cdp.eval(`document.getElementById('toast-container')?.replaceChildren(); openCard('1001'); setCardTab('main'); if (typeof toggleMobileCardFullMode === 'function') toggleMobileCardFullMode(false);`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobCardV2Hub') && document.querySelectorAll('#mobCardV2Hub .mob-hub-tile').length === 6)`), 6000);
    await new Promise((r) => setTimeout(r, 180));
    const tallHubCheck = await cdp.eval(`(() => {
      const hub = document.getElementById('mobCardV2Hub');
      const cardBar = document.querySelector('.mob-card-bottom-bar');
      const tilesEls = Array.from(document.querySelectorAll('#mobCardV2Hub .mob-hub-tile'));
      const ctaEl = hub?.querySelector('.mob-hub-cta');
      const lastTileBottom = tilesEls.length ? tilesEls[tilesEls.length - 1].getBoundingClientRect().bottom : 0;
      return {
        ctaGap: ctaEl ? Math.round(ctaEl.getBoundingClientRect().top - lastTileBottom) : 99,
        gapToCardBar: (cardBar && hub) ? Math.round(cardBar.getBoundingClientRect().top - hub.getBoundingClientRect().bottom) : -1,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(tallHubCheck.ctaGap >= 6, `Tall 412x915 last tile overlaps CTA button (gap=${tallHubCheck.ctaGap}px)`);
    assert.ok(tallHubCheck.gapToCardBar >= 0 && tallHubCheck.gapToCardBar <= 24, `Tall 412x915 hub gap out of range: ${tallHubCheck.gapToCardBar}px`);
    assert.ok(tallHubCheck.scrollWidth <= tallHubCheck.innerWidth + 2, `Tall 412x915 hub overflow: ${tallHubCheck.scrollWidth}`);
    await cdp.screenshot('e2e_v201_hub_412x915.png');
    await switchRoleMobile('admin');

    // 5c-6: v2.1.6 Polish @ 360x800 — Economy hints, zero blue, zero purple explanation, white/gray depth & app-wide swipes
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 360,
      height: 800,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await switchRoleMobile('admin');
    await cdp.eval(`(() => {
      document.getElementById('toast-container')?.replaceChildren();
      document.body.classList.remove('in-phone-frame');
      document.body.classList.add('is-native-phone');
      if (window.enhanceMobileLayout) window.enhanceMobileLayout();
      openCard('1001');
      if (window.toggleMobileCardFullMode) window.toggleMobileCardFullMode(true, 'finance');
      else setCardTab('finance');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobFinSecTabs') && document.querySelector('#cardTabPane-finance .field-hint-btn'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));

    const v216BlueFinder = `((rootEl) => {
      const blueSet = new Set(['rgb(37, 99, 235)', 'rgb(59, 130, 246)', 'rgb(29, 78, 216)', 'rgb(30, 64, 175)', 'rgb(239, 246, 255)', 'rgb(219, 234, 254)', 'rgb(191, 219, 254)', 'rgb(147, 197, 253)', 'rgb(2, 132, 199)', 'rgb(3, 105, 161)', 'rgb(224, 242, 254)', 'rgb(240, 249, 255)']);
      if (!rootEl) return [];
      const hits = [];
      const els = [rootEl].concat(Array.from(rootEl.querySelectorAll('*')));
      for (const el of els) {
        const st = getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || el.getClientRects().length === 0) continue;
        for (const prop of ['color', 'backgroundColor', 'borderTopColor', 'borderLeftColor']) {
          const val = st[prop];
          if (blueSet.has(val)) {
            hits.push({ tag: el.tagName, cls: el.className, id: el.id, prop, val, txt: (el.textContent || '').trim().slice(0, 40) });
          }
        }
      }
      return hits;
    })`;

    const finAudit = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-finance');
      const hintBtns = Array.from(pane.querySelectorAll('.field-hint-btn')).filter(b => getComputedStyle(b).display !== 'none' && b.getClientRects().length > 0);
      const maxHintW = Math.max(0, ...hintBtns.map(b => Math.round(b.getBoundingClientRect().width)));
      const maxHintH = Math.max(0, ...hintBtns.map(b => Math.round(b.getBoundingClientRect().height)));
      const activeTab = document.querySelector('#mobFinSecTabs .mob-sec-tab.active');
      const tabSt = activeTab ? getComputedStyle(activeTab) : null;
      const inBanner = pane.querySelector('.econ-col-banner-in');
      const innerStatBox = pane.querySelector('[data-fin-slide="inflow"] .card');
      const blueHits = ${v216BlueFinder}(pane);
      return {
        hintCount: hintBtns.length,
        maxHintW,
        maxHintH,
        tabBg: tabSt ? tabSt.backgroundColor : '',
        tabRadius: tabSt ? tabSt.borderRadius : '',
        tabBottomColor: tabSt ? tabSt.borderBottomColor : '',
        inBannerBg: inBanner ? getComputedStyle(inBanner).backgroundColor : '',
        inBannerWeight: inBanner ? getComputedStyle(inBanner).fontWeight : '',
        finCardBg: innerStatBox ? getComputedStyle(innerStatBox).backgroundColor : '',
        blueHits,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(finAudit.hintCount >= 4, `Expected >=4 hint buttons on Economy inflow slide, got ${finAudit.hintCount}`);
    assert.ok(finAudit.maxHintW <= 20 && finAudit.maxHintH <= 20, `Economy hint icons still too big: ${finAudit.maxHintW}x${finAudit.maxHintH}`);
    assert.equal(finAudit.tabBg, 'rgba(0, 0, 0, 0)', 'Economy subtabs must use transparent underline style');
    assert.equal(finAudit.tabRadius, '0px', 'Economy subtabs must not have rounded pills');
    assert.equal(finAudit.tabBottomColor, 'rgb(17, 24, 39)', 'Economy active subtab underline must be #111827');
    assert.equal(finAudit.inBannerBg, 'rgb(255, 255, 255)', 'Economy inflow banner must be crisp white without blue tint');
    assert.equal(finAudit.inBannerWeight, '400', 'Economy inflow banner must not be bold on mobile');
    assert.equal(finAudit.finCardBg, 'rgb(255, 255, 255)', 'Economy card must sit white on #EFEFF4 gray');
    assert.deepEqual(finAudit.blueHits, [], `Economy inflow must have zero blue elements, found: ${JSON.stringify(finAudit.blueHits)}`);
    assert.ok(finAudit.scrollWidth <= finAudit.innerWidth + 2);
    await cdp.screenshot('e2e_v216_finance_inflow.png');

    // Swipe through Economy slides: inflow -> costs -> subcontract -> balance
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.querySelector('#cardTabPane-finance [data-fin-slide="inflow"] .card'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-finance')?.getAttribute('data-active-fin-slide') === 'costs'`), 4000);
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.querySelector('#cardTabPane-finance [data-fin-slide="costs"] .card'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-finance')?.getAttribute('data-active-fin-slide') === 'subcontract'`), 4000);
    await cdp.eval(`window.MobileSwipeEngine.triggerSwipe(document.querySelector('#cardTabPane-finance [data-fin-slide="subcontract"] .card'), 'next');`);
    await waitFor(() => cdp.eval(`document.getElementById('cardTabPane-finance')?.getAttribute('data-active-fin-slide') === 'balance'`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const finBalAudit = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-finance');
      const innerMetric = pane.querySelector('[data-fin-slide="balance"] .card [style*="background"]');
      return {
        activeSlide: pane.getAttribute('data-active-fin-slide'),
        innerMetricBg: innerMetric ? getComputedStyle(innerMetric).backgroundColor : '',
        marginBadgeHidden: (() => {
          const b = pane.querySelector('.econ-balance-margin-badge');
          return !b || getComputedStyle(b).display === 'none';
        })(),
        blueHits: ${v216BlueFinder}(pane),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(finBalAudit.activeSlide, 'balance');
    assert.equal(finBalAudit.innerMetricBg, 'rgb(246, 247, 250)', 'Nested metric boxes inside Economy cards must use #F6F7FA contrast surface');
    assert.equal(finBalAudit.marginBadgeHidden, true, 'Profit/loss badge in Economy balance must be hidden on mobile');
    assert.deepEqual(finBalAudit.blueHits, [], `Economy balance must have zero blue, found: ${JSON.stringify(finBalAudit.blueHits)}`);
    await cdp.screenshot('e2e_v216_finance_balance.png');

    // Audit SMR colors, contrast & empty Доп. расходы purple text removal
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('spec');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobSmrSecTabs') && document.querySelector('#cardSmrCalculatorBlock .smr-spec-row'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const smrV216Audit = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-items');
      const tab = document.querySelector('#mobSmrSecTabs .mob-sec-tab.active');
      const mainBg = getComputedStyle(document.querySelector('main.main')).backgroundColor;
      const shellBg = getComputedStyle(document.querySelector('#cardSmrCalculatorBlock .smr-card-shell')).backgroundColor;
      const specRowBg = getComputedStyle(document.querySelector('#cardSmrCalculatorBlock .smr-spec-row')).backgroundColor;
      const smrTab = getComputedStyle(tab);
      const hitsSpec = ${v216BlueFinder}(pane);
      window.setMobileSmrSlide('order');
      const ordBox = document.getElementById('sub_order_params_box_1001');
      const ordBg = getComputedStyle(ordBox).backgroundColor;
      const advChk = document.getElementById('sub_order_has_advance_1001');
      const chkAccent = advChk ? getComputedStyle(advChk).accentColor : '';
      const hitsOrder = ${v216BlueFinder}(pane);
      window.setMobileSmrSlide('closing');
      const hitsClosing = ${v216BlueFinder}(pane);
      window.setMobileSmrSlide('spec');
      return {
        mainBg,
        shellBg,
        specRowBg,
        ordBg,
        chkAccent,
        smrTabBg: smrTab.backgroundColor,
        smrTabRadius: smrTab.borderRadius,
        smrTabBottomColor: smrTab.borderBottomColor,
        hitsSpec,
        hitsOrder,
        hitsClosing,
      };
    })()`);
    assert.equal(smrV216Audit.mainBg, 'rgb(239, 239, 244)', 'Mobile main background must be #EFEFF4');
    assert.equal(smrV216Audit.shellBg, 'rgba(0, 0, 0, 0)', '.smr-card-shell must unwrap transparently on #EFEFF4');
    assert.equal(smrV216Audit.specRowBg, 'rgb(246, 247, 250)', 'Nested SMR spec rows must use #F6F7FA surface inside white section');
    assert.equal(smrV216Audit.ordBg, 'rgb(255, 251, 244)', 'Order box must use warm cream #FFFBF4 surface');
    assert.equal(smrV216Audit.chkAccent, 'rgb(194, 87, 26)', 'Checkboxes must use warm terracotta #C2571A accent instead of blue');
    assert.equal(smrV216Audit.smrTabBg, 'rgba(0, 0, 0, 0)', 'SMR quick menu tabs must be flat underline style');
    assert.equal(smrV216Audit.smrTabRadius, '0px');
    assert.equal(smrV216Audit.smrTabBottomColor, 'rgb(17, 24, 39)');
    assert.deepEqual(smrV216Audit.hitsSpec, [], `SMR spec must have zero blue: ${JSON.stringify(smrV216Audit.hitsSpec)}`);
    assert.deepEqual(smrV216Audit.hitsOrder, [], `SMR order must have zero blue: ${JSON.stringify(smrV216Audit.hitsOrder)}`);
    assert.deepEqual(smrV216Audit.hitsClosing, [], `SMR closing/KJ must have zero blue: ${JSON.stringify(smrV216Audit.hitsClosing)}`);

    // Verify empty Доп. расходы hides purple explanatory text
    await cdp.eval(`(() => {
      window.__e2eSavedTp = (window._taskThirdPartySpec && window._taskThirdPartySpec['1001']) ? window._taskThirdPartySpec['1001'].slice() : [];
      window._taskThirdPartySpec['1001'] = [];
      window._renderCardSmrTable('1001');
      if (window.setMobileSmrSlide) window.setMobileSmrSlide('tp');
    })()`);
    await new Promise((r) => setTimeout(r, 150));
    const tpEmptyAudit = await cdp.eval(`(() => {
      const box = document.querySelector('#cardSmrCalculatorBlock .smr-tp-box');
      const emptyRow = box ? box.querySelector('.smr-tp-empty-row') : null;
      return {
        boxBg: box ? getComputedStyle(box).backgroundColor : '',
        emptyHidden: !emptyRow || getComputedStyle(emptyRow).display === 'none',
        hasPurpleHintText: Boolean(box && box.innerText.includes('Дополнительных расходов по объекту нет')),
      };
    })()`);
    assert.equal(tpEmptyAudit.boxBg, 'rgb(255, 255, 255)', 'Additional expenses card must be crisp white on #EFEFF4');
    assert.equal(tpEmptyAudit.emptyHidden, true, 'Empty additional expenses row must be hidden on mobile');
    assert.equal(tpEmptyAudit.hasPurpleHintText, false, 'Purple explanatory text must be completely hidden on mobile');
    await cdp.screenshot('e2e_v216_smr_tp_empty.png');
    await cdp.eval(`(() => {
      window._taskThirdPartySpec['1001'] = window.__e2eSavedTp || [];
      delete window.__e2eSavedTp;
      window._renderCardSmrTable('1001');
      if (window.setMobileSmrSlide) window.setMobileSmrSlide('spec');
    })()`);

    // Supply / TMC tab audit: zero blue + nested contrast surface
    await cdp.eval(`setCardTab('supply');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardMaterialsBlock .tmc-card-row'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const tmcV216Audit = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-supply');
      const matBlock = document.getElementById('cardMaterialsBlock');
      const row = pane.querySelector('.tmc-card-row');
      return {
        matBlockBg: matBlock ? getComputedStyle(matBlock).backgroundColor : '',
        rowBg: row ? getComputedStyle(row).backgroundColor : '',
        blueHits: ${v216BlueFinder}(pane),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(tmcV216Audit.matBlockBg, 'rgb(255, 255, 255)', 'TMC outer card must be white');
    assert.equal(tmcV216Audit.rowBg, 'rgb(246, 247, 250)', 'TMC nested card row must be #F6F7FA (no white-on-white)');
    assert.deepEqual(tmcV216Audit.blueHits, [], `Supply/TMC tab must have zero blue: ${JSON.stringify(tmcV216Audit.blueHits)}`);
    await cdp.screenshot('e2e_v216_supply_tmc.png');

    // Files & Document Registry tab audit: uniform grids, crisp 7-8px rounding, zero blue
    await cdp.eval(`setCardTab('files');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-files .docs-registry-toolbar > .btn') && document.querySelector('#cardDocumentsContainer .docs-registry-table tbody tr'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const filesAudit = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-files');
      const toolbarBtns = Array.from(pane.querySelectorAll('.docs-registry-toolbar > .btn')).filter((b) => getComputedStyle(b).display !== 'none');
      const finBtns = Array.from(pane.querySelectorAll('.docs-fin-upload-row > .btn'));
      const rowActions = Array.from(document.querySelectorAll('#cardDocumentsContainer .docs-reg-actions-cell > button.btn, #cardDocumentsContainer .docs-reg-actions-cell > a.badge'));
      const subEl = pane.querySelector('.docs-registry-sub');
      return {
        toolbarCount: toolbarBtns.length,
        subHidden: !subEl || getComputedStyle(subEl).display === 'none',
        toolbarHeights: toolbarBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
        toolbarRadii: toolbarBtns.map((b) => parseFloat(getComputedStyle(b).borderRadius)),
        finHeights: finBtns.map((b) => Math.round(b.getBoundingClientRect().height)),
        finRadii: finBtns.map((b) => parseFloat(getComputedStyle(b).borderRadius)),
        docRows: document.querySelectorAll('#cardDocumentsContainer .docs-registry-table tbody tr').length,
        rowActionHeights: rowActions.map((b) => Math.round(b.getBoundingClientRect().height)),
        rowActionRadii: rowActions.map((b) => parseFloat(getComputedStyle(b).borderRadius)),
        blueHits: ${v216BlueFinder}(pane),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(filesAudit.toolbarCount >= 6, `Expected >=6 toolbar buttons in Files tab, got ${filesAudit.toolbarCount}`);
    assert.equal(filesAudit.subHidden, true, 'Verbose document registry subtitle must be hidden on mobile');
    assert.ok(filesAudit.toolbarHeights.every((h) => h === 40), `Files toolbar buttons must all be 40px tall: ${filesAudit.toolbarHeights}`);
    assert.ok(filesAudit.toolbarRadii.every((r) => r <= 8), `Files toolbar buttons must have crisp <=8px radius: ${filesAudit.toolbarRadii}`);
    assert.ok(filesAudit.finHeights.every((h) => h === 38), `Files bottom upload buttons must all be 38px tall: ${filesAudit.finHeights}`);
    assert.ok(filesAudit.finRadii.every((r) => r <= 8), `Files bottom upload buttons must have <=8px radius: ${filesAudit.finRadii}`);
    assert.ok(filesAudit.docRows >= 2, `Expected >=2 doc registry cards, got ${filesAudit.docRows}`);
    assert.ok(filesAudit.rowActionHeights.every((h) => h === 32), `Doc row action buttons must all be 32px tall: ${filesAudit.rowActionHeights}`);
    assert.ok(filesAudit.rowActionRadii.every((r) => r <= 8), `Doc row action buttons must have <=8px radius: ${filesAudit.rowActionRadii}`);
    assert.deepEqual(filesAudit.blueHits, [], `Files tab must have zero blue accents: ${JSON.stringify(filesAudit.blueHits)}`);
    assert.ok(filesAudit.scrollWidth <= filesAudit.innerWidth + 2, `Files tab overflow: ${filesAudit.scrollWidth} > ${filesAudit.innerWidth}`);
    await cdp.screenshot('e2e_v217_files_registry.png');

    // v2.1.8: Order Offer Document -> Electronic Accept -> Bilateral SMR Lock -> Addendum flow
    await cdp.eval(`(() => {
      localStorage.removeItem('se_mob_order_offer_v1_1001');
      if (Array.isArray(window._curCardSubcontracts)) {
        window._curCardSubcontracts.forEach((s) => {
          if (s && String(s.task_id) === '1001') {
            window.__e2eOrigSubPrice = s.price_agreed;
            s.order_locked = false;
            if (s.calculation_details) {
              delete s.calculation_details.offer_acceptance;
              delete s.calculation_details.addendums;
            }
          }
        });
      }
      openMobileOrderDocument('1001');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobOfferConfirmChk') && document.getElementById('btnMobOfferAccept'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const orderOfferCheck = await cdp.eval(`(() => {
      const modal = document.getElementById('mobOrderDocModal');
      const title = modal.querySelector('.mob-doc-title')?.innerText || '';
      const custKv = Array.from(modal.querySelectorAll('.mob-doc-kv-box .mob-sh-kv')).find((el) => el.innerText.includes('Заказчик'));
      const custLblR = custKv ? custKv.querySelector('span').getBoundingClientRect() : null;
      const custValR = custKv ? custKv.querySelector('b').getBoundingClientRect() : null;
      const custGap = (custLblR && custValR) ? Math.round(custValR.left - custLblR.right) : 0;
      const acceptBtn = document.getElementById('btnMobOfferAccept');
      return {
        title,
        custGap,
        acceptDisabledBefore: Boolean(acceptBtn && acceptBtn.disabled),
        blueHits: ${v216BlueFinder}(modal),
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(orderOfferCheck.title.includes('ЗАЯВКА № 1001'), `Order title must use task ID 1001, got: ${orderOfferCheck.title}`);
    assert.ok(orderOfferCheck.custGap >= 8, `Customer label and name must have clear >=8px gap, got ${orderOfferCheck.custGap}`);
    assert.equal(orderOfferCheck.acceptDisabledBefore, true, 'Accept button must remain disabled until confirmation checkbox checked');
    assert.deepEqual(orderOfferCheck.blueHits, [], `Order offer modal must have zero blue accents: ${JSON.stringify(orderOfferCheck.blueHits)}`);
    assert.ok(orderOfferCheck.scrollWidth <= orderOfferCheck.innerWidth + 2);
    await cdp.screenshot('e2e_v218_order_offer.png');

    // Check confirmation box & accept the order offer
    await cdp.eval(`(() => {
      const chk = document.getElementById('mobOfferConfirmChk');
      chk.checked = true;
      chk.dispatchEvent(new Event('change'));
      document.getElementById('btnMobOfferAccept').click();
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobOrderDocModal .mob-doc-offer-banner.is-accepted') && document.getElementById('btnMobOpenAddendum'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const acceptedCheck = await cdp.eval(`(() => {
      const modal = document.getElementById('mobOrderDocModal');
      const codeEl = modal.querySelector('.mob-doc-offer-banner.is-accepted code');
      return {
        bannerTxt: modal.querySelector('.mob-doc-offer-banner.is-accepted')?.innerText || '',
        code: codeEl ? codeEl.innerText.trim() : '',
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.ok(acceptedCheck.bannerTxt.includes('Акцептовано сторонами'), 'Accepted banner must be shown');
    assert.match(acceptedCheck.code, /^ACPT-1001-[0-9A-F]{4}$/, `Invalid acceptance code: ${acceptedCheck.code}`);
    assert.ok(acceptedCheck.scrollWidth <= acceptedCheck.innerWidth + 2);
    await cdp.screenshot('e2e_v218_order_accepted.png');
    await cdp.eval(`closeMobileOrderDocument();`);

    // Verify SMR tab is now bilaterally locked on mobile
    await cdp.eval(`setCardTab('items'); if (window.setMobileSmrSlide) setMobileSmrSlide('spec');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardSmrCalculatorBlock .smr-offer-accepted-banner'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const smrLockCheck = await cdp.eval(`(() => {
      const rowsBefore = (window._taskSmrSpec && window._taskSmrSpec['1001']) ? window._taskSmrSpec['1001'].length : 0;
      window._addCardSmrLine('1001', 'port_6');
      const rowsAfter = (window._taskSmrSpec && window._taskSmrSpec['1001']) ? window._taskSmrSpec['1001'].length : 0;
      const nameInputs = Array.from(document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row input'));
      const saveBtn = document.getElementById('save_smr_spec_btn');
      return {
        hasLockBanner: Boolean(document.querySelector('#cardSmrCalculatorBlock .smr-offer-accepted-banner')),
        allInputsDisabled: nameInputs.length > 0 && nameInputs.every((inp) => inp.disabled),
        saveDisabled: Boolean(saveBtn && saveBtn.disabled),
        rowsBefore,
        rowsAfter,
      };
    })()`);
    assert.equal(smrLockCheck.hasLockBanner, true, 'Locked SMR tab must display acceptance lock banner');
    assert.equal(smrLockCheck.allInputsDisabled, true, 'All SMR inputs must be disabled after offer acceptance');
    assert.equal(smrLockCheck.saveDisabled, true, 'Direct SMR save button must be disabled after offer acceptance');
    assert.equal(smrLockCheck.rowsAfter, smrLockCheck.rowsBefore, 'Direct SMR line mutation must be blocked when accepted');
    await cdp.screenshot('e2e_v218_smr_locked.png');

    // Create & accept Addendum #1 via modal (+15000)
    await cdp.eval(`openMobileAddendumModal('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('mobAddendumModal'))`), 4000);
    await cdp.eval(`(() => {
      document.getElementById('mobAddReason').value = 'Добавлено бурение перекрытия';
      const delta = document.getElementById('mobAddDelta');
      delta.value = '15000';
      delta.dispatchEvent(new Event('input'));
      const chk = document.getElementById('mobAddConfirmChk');
      chk.checked = true;
      chk.dispatchEvent(new Event('change'));
      document.getElementById('btnMobSubmitAddendum').click();
    })()`);
    await cdp.eval(`openMobileOrderDocument('1001');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mobOrderDocModal .mob-doc-addendum-item'))`), 4000);
    await new Promise((r) => setTimeout(r, 150));
    const addendumCheck = await cdp.eval(`(() => {
      const modal = document.getElementById('mobOrderDocModal');
      const totalTxt = modal.querySelector('.mob-doc-kv-box .mob-sh-kv.is-total b')?.innerText || '';
      const dsTxt = modal.querySelector('.mob-doc-addendum-item')?.innerText || '';
      return { totalTxt, dsTxt };
    })()`);
    assert.ok(addendumCheck.dsTxt.includes('Допсоглашение № 1'), `Missing Addendum #1: ${addendumCheck.dsTxt}`);
    assert.ok(addendumCheck.dsTxt.includes('Добавлено бурение перекрытия'), 'Addendum reason missing');
    assert.ok(addendumCheck.totalTxt.replace(/\s+/g, ' ').includes('62 500'), `Updated total after +15000 should be 62 500 ₽, got ${addendumCheck.totalTxt}`);
    await cdp.screenshot('e2e_v218_order_addendum.png');

    // Clean up v2.1.8 offer lock state before switching to desktop checks
    await cdp.eval(`(() => {
      closeMobileOrderDocument();
      localStorage.removeItem('se_mob_order_offer_v1_1001');
      if (Array.isArray(window._curCardSubcontracts)) {
        window._curCardSubcontracts.forEach((s) => {
          if (s && String(s.task_id) === '1001') {
            s.order_locked = false;
            if (window.__e2eOrigSubPrice !== undefined) s.price_agreed = window.__e2eOrigSubPrice;
            if (s.calculation_details) {
              delete s.calculation_details.offer_acceptance;
              delete s.calculation_details.addendums;
            }
          }
        });
      }
      const t = S.tasks.find((x) => String(x.id) === '1001');
      if (t && window.__e2eOrigSubPrice !== undefined) t.price_agreed = window.__e2eOrigSubPrice;
      delete window.__e2eOrigSubPrice;
      if (typeof window.renderCardSmrCalculator === 'function') window.renderCardSmrCalculator('1001');
    })()`);

    // App-wide horizontal swipes: Supply page, Tasks page, Company Hub, Chat sidebar
    await cdp.eval(`go('supply');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-supply-tabs .btn'))`), 4000);
    const supplySwipeOk = await cdp.eval(`(() => {
      const blueHits = ${v216BlueFinder}(document.getElementById('app'));
      const ok = window.MobileSwipeEngine.triggerSwipe(document.getElementById('app'), 'next');
      return { ok, tabAfter: S.supplyTab, blueHits };
    })()`);
    assert.equal(supplySwipeOk.ok, true, 'Supply page must swipe between stages -> cpsat');
    assert.equal(supplySwipeOk.tabAfter, 'cpsat');
    assert.deepEqual(supplySwipeOk.blueHits, [], `Supply page must have zero blue: ${JSON.stringify(supplySwipeOk.blueHits)}`);

    await cdp.eval(`go('tasks');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-tasks-feed'))`), 4000);
    const tasksSwipeOk = await cdp.eval(`(() => {
      const ok = window.MobileSwipeEngine.triggerSwipe(document.querySelector('.mob-tasks-feed'), 'next');
      const activeText = document.querySelector('.mob-tasks-quick-chips .mob-quick-chip.active')?.innerText || '';
      return { ok, activeText };
    })()`);
    assert.equal(tasksSwipeOk.ok, true, 'Tasks feed must swipe between quick filter tabs');
    assert.match(tasksSwipeOk.activeText, /В работе/, 'Swiping next from Все заявки must activate В работе');

    await cdp.eval(`go('company_hub'); if (window.setCompanyHubTab) setCompanyHubTab('companies');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#companyHubRoot .ch-list') && S.companyHubTab === 'companies')`), 4000);
    const chSwipeOk = await cdp.eval(`(() => {
      const ok = window.MobileSwipeEngine.triggerSwipe(document.querySelector('#companyHubRoot .ch-list'), 'next');
      return { ok, tabAfter: S.companyHubTab };
    })()`);
    assert.equal(chSwipeOk.ok, true, 'Company hub must swipe between tabs');
    assert.equal(chSwipeOk.tabAfter, 'poas');

    await cdp.eval(`go('chat'); if (window.switchChatSidebarTab) switchChatSidebarTab('direct');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.chat-sidebar-col') && S.chatSidebarTab === 'direct')`), 4000);
    const chatSwipeOk = await cdp.eval(`(() => {
      const ok = window.MobileSwipeEngine.triggerSwipe(document.querySelector('.chat-sidebar-col'), 'next');
      return { ok, tabAfter: S.chatSidebarTab };
    })()`);
    assert.equal(chatSwipeOk.ok, true, 'Chat sidebar must swipe between Диалоги -> Заявки');
    assert.equal(chatSwipeOk.tabAfter, 'tasks');

    // Reset viewport back to 412x915 or switch straight to 1280x800 desktop check
    await switchRoleMobile('admin');

    // 6. Desktop 1280x800 regression check
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.eval(`(() => {
      document.getElementById('toast-container')?.replaceChildren();
      document.body.classList.remove('in-phone-frame', 'is-native-phone');
      const tb = document.getElementById('desktop-preview-toolbar');
      if (tb) tb.style.display = 'none';
      openCard('1001');
      setCardTab('items');
      if (window.enhanceMobileLayout) window.enhanceMobileLayout();
    })()`);
    await waitFor(() => cdp.eval(`Boolean(!document.body.classList.contains('mobile-layout-active') && document.querySelector('.kj-table'))`), 8000);
    await new Promise((r) => setTimeout(r, 200));

    const desktopCheck = await cdp.eval(`(() => {
      const hiddenSelectors = ['.kj-mounted-pill-lbl', '.mob-tmc-fill-plan', '.mob-office-fo-checklist', '#mob-ptr-indicator', '.id-mod-mob-tabs', '#mobCardV2Hub', '#mobDashV2', '#mobV2SheetOverlay'];
      const hiddenStates = hiddenSelectors.map(sel => {
        const el = document.querySelector(sel);
        return { sel, exists: Boolean(el), display: el ? getComputedStyle(el).display : 'none' };
      });
      const kj = document.querySelector('.kj-table');
      const kjPager = document.getElementById('kjMobPager');
      const tmc = document.querySelector('.tmc-fact-table');
      const smr = document.querySelector('.smr-spec-table');
      const smrTax = document.querySelector('.smr-tax-calc-box');
      const smrFin = document.querySelector('.smr-fin-balance-box');
      const ordBox = document.getElementById('sub_order_params_box_1001');
      const tpBox = document.querySelector('#cardSmrCalculatorBlock .smr-tp-box');
      const closingBox = document.getElementById('smrClosingBlock');
      const mobSmrTabs = document.getElementById('mobSmrSecTabs');
      const mobFinTabs = document.getElementById('mobFinSecTabs');
      const mobMainTabs = document.getElementById('mobMainCarouselTabs');
      const shipTable = document.querySelector('#shipmentsListContainer .shipments-desktop-wrap table');
      const shipMobList = document.querySelector('#shipmentsListContainer .mob-ship-list');
      const desktopSecTitle = document.querySelector('.sec-title');
      return {
        mobileActive: document.body.classList.contains('mobile-layout-active'),
        hiddenStates,
        kjDisplay: kj ? getComputedStyle(kj).display : null,
        kjPagerHidden: !kjPager || getComputedStyle(kjPager).display === 'none',
        tmcDisplay: tmc ? getComputedStyle(tmc).display : null,
        smrDisplay: smr ? getComputedStyle(smr).display : null,
        smrTaxVisible: Boolean(smrTax && getComputedStyle(smrTax).display !== 'none'),
        smrFinVisible: Boolean(smrFin && getComputedStyle(smrFin).display !== 'none'),
        allSmrBlocksVisible: Boolean(
          ordBox && getComputedStyle(ordBox).display !== 'none' &&
          tpBox && getComputedStyle(tpBox).display !== 'none' &&
          closingBox && getComputedStyle(closingBox).display !== 'none'
        ),
        mobSecTabsHidden: Boolean(
          (!mobSmrTabs || getComputedStyle(mobSmrTabs).display === 'none') &&
          (!mobFinTabs || getComputedStyle(mobFinTabs).display === 'none') &&
          (!mobMainTabs || getComputedStyle(mobMainTabs).display === 'none')
        ),
        shipTableDisplay: shipTable ? getComputedStyle(shipTable).display : null,
        shipMobHidden: !shipMobList || getComputedStyle(shipMobList).display === 'none',
        secTitleTransform: desktopSecTitle ? getComputedStyle(desktopSecTitle).textTransform : '',
      };
    })()`);
    assert.equal(desktopCheck.mobileActive, false);
    for (const h of desktopCheck.hiddenStates) {
      if (h.exists) assert.equal(h.display, 'none', `Mobile element ${h.sel} must be hidden on desktop`);
    }
    assert.equal(desktopCheck.kjDisplay, 'table');
    assert.equal(desktopCheck.kjPagerHidden, true, 'Mobile KJ pager must stay hidden on desktop');
    assert.equal(desktopCheck.tmcDisplay, 'table');
    assert.equal(desktopCheck.smrDisplay, 'table');
    assert.equal(desktopCheck.smrTaxVisible, true, 'Desktop SMR tax box must stay visible');
    assert.equal(desktopCheck.smrFinVisible, true, 'Desktop SMR financial balance must stay visible');
    assert.equal(desktopCheck.allSmrBlocksVisible, true, 'All desktop SMR sections must stay simultaneously visible');
    assert.equal(desktopCheck.mobSecTabsHidden, true, 'Mobile quick-select subtab bars must stay hidden on desktop');
    assert.equal(desktopCheck.shipTableDisplay, 'table');
    assert.equal(desktopCheck.shipMobHidden, true);
    assert.equal(desktopCheck.secTitleTransform, 'uppercase', 'Desktop .sec-title text-transform must stay unchanged');
    await cdp.screenshot('e2e_v14_desktop_1280.png');

    await cdp.eval(`setCardTab('finance');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-finance .econ-col-in'))`), 4000);
    const desktopFinAllVisible = await cdp.eval(`(() => {
      const pane = document.getElementById('cardTabPane-finance');
      const cards = Array.from(pane.querySelectorAll('[data-fin-slide]'));
      const badge = pane.querySelector('.econ-balance-margin-badge');
      return cards.length === 4 && cards.every(el => getComputedStyle(el).display !== 'none') && Boolean(badge && getComputedStyle(badge).display !== 'none');
    })()`);
    assert.equal(desktopFinAllVisible, true, 'Desktop Economy must show all 4 groups and profit badge simultaneously in 2 columns');

    await cdp.eval(`setCardTab('files');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardDocumentsContainer .docs-registry-table'))`), 4000);
    const desktopDocsCheck = await cdp.eval(`(() => {
      const tbl = document.querySelector('#cardDocumentsContainer .docs-registry-table');
      const sub = document.querySelector('#cardTabPane-files .docs-registry-sub');
      return {
        tableDisplay: tbl ? getComputedStyle(tbl).display : '',
        subVisible: Boolean(sub && getComputedStyle(sub).display !== 'none'),
      };
    })()`);
    assert.equal(desktopDocsCheck.tableDisplay, 'table', 'Desktop document registry must stay a normal table');
    assert.equal(desktopDocsCheck.subVisible, true, 'Desktop document registry subtitle must stay visible');

    // Desktop parity check for v2 containers on Card main tab, Tasks & Dashboard: Hub/DashV2 stay hidden, desktop KPI & switcher stay visible
    await cdp.eval(`setCardTab('main');`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('cardTabPane-main'))`), 4000);
    const desktopCardV2Hidden = await cdp.eval(`(() => {
      const h = document.getElementById('mobCardV2Hub');
      return !h || getComputedStyle(h).display === 'none';
    })()`);
    assert.equal(desktopCardV2Hidden, true, '#mobCardV2Hub must remain hidden on desktop 1280x800 main tab');

    await cdp.eval(`go('tasks');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.tasks-mode-switcher'))`), 4000);
    const desktopSwitcherVisible = await cdp.eval(`getComputedStyle(document.querySelector('.tasks-mode-switcher')).display !== 'none'`);
    assert.equal(desktopSwitcherVisible, true, 'Desktop tasks mode switcher must remain visible on 1280x800');

    await cdp.eval(`go('dashboard');`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-dash-kpi-grid'))`), 4000);
    const desktopDashCheck = await cdp.eval(`(() => {
      const v2 = document.getElementById('mobDashV2');
      const kpi = document.querySelector('.mob-dash-kpi-grid');
      return {
        v2Hidden: !v2 || getComputedStyle(v2).display === 'none',
        kpiVisible: Boolean(kpi && getComputedStyle(kpi).display !== 'none'),
      };
    })()`);
    assert.equal(desktopDashCheck.v2Hidden, true, '#mobDashV2 must remain hidden on desktop 1280x800');
    assert.equal(desktopDashCheck.kpiVisible, true, 'Desktop KPI grid must remain visible on desktop 1280x800');

    // Desktop parity check for non-admin roles: all controls stay visible at 1280x800
    await cdp.eval(`(() => {
      const u = Object.assign({}, window.__e2eOrigUser, { role: 'director' });
      window.S.user = u;
      localStorage.setItem('user', JSON.stringify(u));
      window.S.userFormOpen = false;
      window.S.teamActiveTab = 'users';
      if (typeof window.renderNav === 'function') window.renderNav();
      go('users');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('user_add_card'))`), 6000);
    const desktopDirectorUsers = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter(b => getComputedStyle(b).display !== 'none' && b.getClientRects().length > 0);
      return {
        hasAddUser: btns.some(b => b.textContent.includes('Добавить пользователя')),
        hasEditUser: btns.some(b => (b.getAttribute('onclick') || '').includes('editUser(')),
      };
    })()`);
    assert.equal(desktopDirectorUsers.hasAddUser, true, 'Desktop 1280x800 must keep + Добавить пользователя for director');
    assert.equal(desktopDirectorUsers.hasEditUser, true, 'Desktop 1280x800 must keep editUser for director');

    await cdp.eval(`(() => {
      const u = Object.assign({}, window.__e2eOrigUser, { role: 'designer' });
      window.S.user = u;
      localStorage.setItem('user', JSON.stringify(u));
      if (typeof window.renderNav === 'function') window.renderNav();
      go('contracts');
    })()`);
    await waitFor(() => cdp.eval(`Boolean(document.getElementById('contracts_stats_widget'))`), 6000);
    const desktopDesignerContracts = await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button')).filter(b => getComputedStyle(b).display !== 'none' && b.getClientRects().length > 0);
      return {
        hasNewContract: btns.some(b => b.textContent.includes('Новый контракт')),
        hasImport: btns.some(b => b.textContent.includes('Импорт реестра')),
      };
    })()`);
    assert.equal(desktopDesignerContracts.hasNewContract, true, 'Desktop 1280x800 must keep + Новый контракт for designer');
    assert.equal(desktopDesignerContracts.hasImport, true, 'Desktop 1280x800 must keep Импорт реестра for designer');

    await cdp.eval(`(() => {
      window.S.user = Object.assign({}, window.__e2eOrigUser);
      localStorage.setItem('user', JSON.stringify(window.S.user));
      if (typeof window.renderNav === 'function') window.renderNav();
    })()`);

    assert.deepEqual(cdp.pageErrors, [], `Unexpected page errors: ${cdp.pageErrors.join(' | ')}`);
  } finally {
    cdp.close();
    chromeProc.kill('SIGKILL');
    await new Promise((r) => server.close(r));
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
