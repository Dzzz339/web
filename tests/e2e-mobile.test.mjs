import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WWW_DIR = path.join(ROOT, 'www');
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR ? path.resolve(process.env.E2E_SCREENSHOT_DIR) : null;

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
    ],
    materials: [
      { id: 21, material_id: 201, pos_num: 1, name: 'Кабель UTP Cat.6 (бухта 305м)', unit: 'м', plan_qty: 305, shipped_qty: 305, fact_qty: null, price: 85, price_default: 85, total_price: null, supplier: 'ООО «КабельСнаб»', supplier_contractor_id: 1, note: '', is_written_off: false },
    ],
    items: [
      { id: 31, task_id: '1001', name: 'Коммутатор 24p PoE', article: 'SW-24P', manufacturer: 'SNR', quantity: 2, unit: 'шт.', price: 18500, supplier: 'ООО «КабельСнаб»', delivery_date: '2026-12-15' },
    ],
    attachments: [
      { id: 41, task_id: '1001', type: 'photo_general', file_name: 'rack_front.png', original_name: 'rack_front.png', url: '/images/logo.ico', thumb_url: '/images/logo.ico', uploaded_by: 'Петров И.', created_at: new Date().toISOString() },
    ],
    chatMessages: [
      { id: 501, room_id: 'room-1001', sender_id: 2, full_name: 'Иванов П.', username: 'ivanov', role: 'worker', message_text: 'Привет с объекта', text: 'Привет с объекта', attachments: [], created_at: new Date().toISOString() },
    ],
    task: {
      id: '1001',
      task_number: '1001',
      object_name: 'ЖК «Олимпус», корп. 2',
      address: 'Москва, ул. Дыбенко, д. 2/4',
      customer_name: 'ООО «Облачные технологии»',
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

      if (apiPath === '/stats') return sendJson(res, 200, { total: 1, active: 1, done: 0 });
      if (apiPath === '/tasks') return sendJson(res, 200, [state.task]);
      if (apiPath === '/tasks/1001') return sendJson(res, 200, state.task);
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
      if (apiPath === '/tasks/1001/shipments') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/subcontracts') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/documents') return sendJson(res, 200, { documents: [], docs: [] });
      if (apiPath === '/tasks/1001/history') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/economics' || apiPath === '/tasks/1001/split-economics') {
        return sendJson(res, 200, { customer_budget: 100000, splits: [] });
      }
      if (apiPath === '/tasks/1001/id-checklist') return sendJson(res, 200, []);
      if (apiPath === '/tasks/1001/id-moderation') {
        return sendJson(res, 200, {
          task: state.task,
          checklist: [
            { id: 'doc-1', key: 'ks2', title: 'КС-2 (Акт приёмки)', status: 'pending', required: true, file_url: '/images/logo.ico', file_name: 'ks2_preview.png' },
            { id: 'doc-2', key: 'scheme', title: 'Исполнительная схема', status: 'approved', required: true, file_url: '/images/logo.ico', file_name: 'scheme.png' },
          ],
          docs: [
            { key: 'ks2', title: 'КС-2 (Акт приёмки)', status: 'pending', url: '/images/logo.ico', name: 'ks2_preview.png' },
            { key: 'scheme', title: 'Исполнительная схема', status: 'approved', url: '/images/logo.ico', name: 'scheme.png' },
          ],
          attachments: state.attachments,
        });
      }
      if (apiPath === '/chains') return sendJson(res, 200, [{ id: 'Москва', name: 'Москва', count: 1, steps: [] }]);
      if (apiPath === '/marches') return sendJson(res, 200, []);
      if (apiPath === '/import-info') return sendJson(res, 200, { lastImport: '2026-12-11T08:00:00Z' });
      if (apiPath === '/contracts') return sendJson(res, 200, { contracts: [state.contract], stats: { total_count: 1, total_amount: 1450000, total_security: 100000, multi_lot_count: 0 } });
      if (apiPath === '/contracts/501') return sendJson(res, 200, state.contract);
      if (apiPath === '/contractors') return sendJson(res, 200, [{ id: 1, name_short: 'ООО «КабельСнаб»', type: 'supplier', status: 'active', is_own: false }, { id: 2, name_short: 'ООО «МонтажСтрой»', type: 'subcontractor', status: 'active', is_own: false }]);
      if (apiPath === '/specialists') return sendJson(res, 200, [{ id: 10, full_name: 'Алексеев С.В.', phone: '+79990001122', role: 'installer' }]);
      if (apiPath === '/users') return sendJson(res, 200, [{ id: 1, username: 'admin', fullName: 'Петров И.В.', role: 'admin' }]);
      if (apiPath === '/own-companies') return sendJson(res, 200, [{ id: 1, name_short: 'ООО «СтокИзи»', inn: '7701234567', director: 'Петров И.В.' }]);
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
          generalRoom: { id: 'room-general', name: 'Общий чат', unread: 0 },
          taskChats: [{ id: 'room-1001', task_id: '1001', title: '№1001 ЖК «Олимпус»', unread: 0 }],
          directChats: [],
        });
      }
      if (apiPath === '/chats/task/1001') {
        return sendJson(res, 200, { room: { id: 'room-1001', task_id: '1001' }, messages: state.chatMessages });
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
      if (apiPath.endsWith('/members')) return sendJson(res, 200, [{ id: 1, username: 'admin', fullName: 'Петров И.В.', role: 'admin' }]);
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
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('.mob-task-card'))`), 8000);

    // Clear initial page errors from CDN socket.io offline attempt if any shouldn't crash app
    cdp.pageErrors.length = 0;

    // 1. Mobile layout active & zero horizontal overflow on tasks feed
    const tasksAudit = await cdp.eval(`({
      mobileActive: document.body.classList.contains('mobile-layout-active'),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      cardsCount: document.querySelectorAll('.mob-task-card').length,
    })`);
    assert.equal(tasksAudit.mobileActive, true);
    assert.ok(tasksAudit.cardsCount >= 1);
    assert.ok(tasksAudit.scrollWidth <= tasksAudit.innerWidth + 2, `Tasks overflow: ${tasksAudit.scrollWidth} > ${tasksAudit.innerWidth}`);

    // Pull-to-Refresh + Notification Push test
    await cdp.eval(`window.MobilePullToRefresh.triggerRefresh()`);
    state.notifications.push({ id: 99, title: 'Новая заявка №1002', message: 'Назначена заявка №1002', type: 'task', link: '#card/1001', is_read: false, created_at: new Date().toISOString() });
    const diff = await cdp.eval(`window.StockeasyPush.processServerNotifications(${JSON.stringify(state.notifications)})`);
    assert.equal(diff.toNotify.length, 1);

    // 2. Open Card & test working tabs: items, KJ, TMC, FO checklist & photo compression
    await cdp.eval(`openCard('1001')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardTabPane-main'))`));
    await cdp.eval(`setCardTab('items')`);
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

    // Click KJ 1-tap mount pill
    const kjLabelAfter = await cdp.eval(`(async () => {
      const lbl = document.querySelector('.kj-mounted-label');
      lbl.click();
      await new Promise(r => setTimeout(r, 150));
      return document.querySelector('.kj-mounted-pill-lbl').textContent.trim();
    })()`);
    assert.equal(kjLabelAfter, '✓ Смонтирован');
    assert.ok(state.mutationLog.some((m) => m.method === 'PUT' && m.path === '/ports/11' && m.body.notes === 'confirmed'));

    await cdp.eval(`document.querySelector('#portsList')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v14_kj_cards.png');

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
    await cdp.eval(`setCardTab('items')`);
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

    // ID Moderation modal with tab toggle check
    await cdp.eval(`window.openIdModerationModal('1001')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#modal_id_moderation'))`), 6000);
    await new Promise((r) => setTimeout(r, 150));
    const idModTabsOk = await cdp.eval(`(() => {
      window._setIdModMobPane('preview');
      const rightDisplay = getComputedStyle(document.querySelector('.id-mod-right')).display;
      window._setIdModMobPane('list');
      const leftDisplay = getComputedStyle(document.querySelector('.id-mod-left')).display;
      return rightDisplay !== 'none' && leftDisplay !== 'none';
    })()`);
    assert.equal(idModTabsOk, true);
    await cdp.screenshot('e2e_v14_modal_id_mod.png');
    await cdp.eval(`document.querySelector('#modal_id_moderation')?.remove()`);

    // Contract modal
    await verifyAndCloseModal(`openContractModal(501)`, '#contract_detail_modal_backdrop', 'e2e_v14_modal_contract.png');

    // showModal (#_mmodal) via real specialist creation modal in users.js
    await verifyAndCloseModal('window.openAddSpecialistModal()', '#_mmodal');

    // 3.5 Full Mobile Editing (v1.5.0): SMR calculator, contracts form, subcontracts/pricelists, users, templates, A4 editor
    // Ensure zero desktop-only readonly banners exist
    const readonlyCount = await cdp.eval(`document.querySelectorAll('.mobile-readonly-note').length`);
    assert.equal(readonlyCount, 0, 'Zero .mobile-readonly-note banners expected on mobile full-edit mode');

    // A) SMR Calculator (#cardSmrCalculatorBlock)
    await cdp.eval(`setCardTab('items')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#cardSmrCalculatorBlock .smr-spec-row input'))`), 6000);
    const smrCheck = await cdp.eval(`(() => {
      const beforeRows = document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length;
      const firstInp = document.querySelector('#cardSmrCalculatorBlock .smr-spec-row input');
      const editable = Boolean(firstInp && !firstInp.readOnly && !firstInp.disabled);
      window._addCustomCardSmrLine('1001');
      const afterRows = document.querySelectorAll('#cardSmrCalculatorBlock .smr-spec-row').length;
      document.querySelector('#cardSmrCalculatorBlock')?.scrollIntoView({ block: 'start' });
      return {
        beforeRows,
        afterRows,
        editable,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        noteCount: document.querySelectorAll('#cardSmrCalculatorBlock .mobile-readonly-note').length,
      };
    })()`);
    assert.equal(smrCheck.editable, true, 'SMR calculator inputs must be editable on mobile');
    assert.equal(smrCheck.afterRows, smrCheck.beforeRows + 1, 'Adding SMR custom line must add row');
    assert.equal(smrCheck.noteCount, 0);
    assert.ok(smrCheck.scrollWidth <= smrCheck.innerWidth + 2, `SMR horizontal overflow: ${smrCheck.scrollWidth} > ${smrCheck.innerWidth}`);
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v15_smr_header.png');
    await cdp.eval(`document.querySelector('#cardSmrCalculatorBlock .smr-spec-table')?.scrollIntoView({ block: 'start' })`);
    await cdp.screenshot('e2e_v15_smr_calc.png');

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
      const statusSel = document.getElementById('_doc_edit_status');
      const banner = document.getElementById('_doc_locked_banner');
      return {
        contentEditable: sheet ? sheet.getAttribute('contenteditable') : null,
        saveDisabled: saveBtn ? saveBtn.disabled : true,
        statusDisabled: statusSel ? statusSel.disabled : true,
        bannerDisplay: banner ? getComputedStyle(banner).display : null,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      };
    })()`);
    assert.equal(docEditorState.contentEditable, 'true', 'A4 sheet must be editable on mobile');
    assert.equal(docEditorState.saveDisabled, false, 'A4 save button must be enabled on mobile');
    assert.equal(docEditorState.statusDisabled, false, 'A4 status selector must be enabled on mobile');
    assert.equal(docEditorState.bannerDisplay, 'none', 'A4 locked banner must remain hidden when document is editable');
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
    await cdp.eval(`setCardTab('items')`);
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

    // 5. Profile notifications toggle + test button
    await cdp.eval(`go('profile')`);
    await waitFor(() => cdp.eval(`Boolean(document.querySelector('#mob_push_enabled_toggle'))`), 6000);
    await cdp.eval(`
      document.getElementById('toast-container')?.replaceChildren();
      document.querySelector('.mob-profile-notif-card')?.scrollIntoView({ block: 'center' });
      document.querySelector('.mob-profile-notif-test-btn').click();
    `);
    await cdp.screenshot('e2e_v14_profile_notif.png');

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
      const hiddenSelectors = ['.kj-mounted-pill-lbl', '.mob-tmc-fill-plan', '.mob-office-fo-checklist', '#mob-ptr-indicator', '.id-mod-mob-tabs'];
      const hiddenStates = hiddenSelectors.map(sel => {
        const el = document.querySelector(sel);
        return { sel, exists: Boolean(el), display: el ? getComputedStyle(el).display : 'none' };
      });
      const kj = document.querySelector('.kj-table');
      const tmc = document.querySelector('.tmc-fact-table');
      const smr = document.querySelector('.smr-spec-table');
      return {
        mobileActive: document.body.classList.contains('mobile-layout-active'),
        hiddenStates,
        kjDisplay: kj ? getComputedStyle(kj).display : null,
        tmcDisplay: tmc ? getComputedStyle(tmc).display : null,
        smrDisplay: smr ? getComputedStyle(smr).display : null,
      };
    })()`);
    assert.equal(desktopCheck.mobileActive, false);
    for (const h of desktopCheck.hiddenStates) {
      if (h.exists) assert.equal(h.display, 'none', `Mobile element ${h.sel} must be hidden on desktop`);
    }
    assert.equal(desktopCheck.kjDisplay, 'table');
    assert.equal(desktopCheck.tmcDisplay, 'table');
    assert.equal(desktopCheck.smrDisplay, 'table');
    await cdp.screenshot('e2e_v14_desktop_1280.png');

    assert.deepEqual(cdp.pageErrors, [], `Unexpected page errors: ${cdp.pageErrors.join(' | ')}`);
  } finally {
    cdp.close();
    chromeProc.kill('SIGKILL');
    await new Promise((r) => server.close(r));
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
