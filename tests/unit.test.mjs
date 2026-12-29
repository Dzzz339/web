import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeStorage() {
  const store = new Map();
  return {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(k, String(v)); },
    removeItem(k) { store.delete(k); },
    clear() { store.clear(); },
  };
}

function runScriptInSandbox(relPath, extraGlobals = {}) {
  const code = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const storage = extraGlobals.localStorage || makeStorage();
  const context = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    encodeURIComponent,
    decodeURIComponent,
    localStorage: storage,
    sessionStorage: makeStorage(),
    navigator: { onLine: true },
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement() { return {}; },
    },
    addEventListener() {},
    matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }),
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    ...extraGlobals,
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context, { filename: relPath });
  return context;
}

test('StockeasyMedia compression predicates and dimensions', () => {
  const ctx = runScriptInSandbox('www/js/mobile-media.js');
  const M = ctx.StockeasyMedia;

  assert.equal(M.shouldCompressImage({ type: 'image/jpeg', size: 100 * 1024 }), false);
  assert.equal(M.shouldCompressImage({ type: 'image/png', size: 400 * 1024 }), true);
  assert.equal(M.shouldCompressImage({ type: 'image/svg+xml', size: 800 * 1024 }), false);
  assert.equal(M.shouldCompressImage({ type: 'application/pdf', size: 900 * 1024 }), false);

  assert.deepEqual(JSON.parse(JSON.stringify(M.calcTargetDimensions(800, 600, 1600))), { width: 800, height: 600, scaled: false });
  assert.deepEqual(JSON.parse(JSON.stringify(M.calcTargetDimensions(3200, 2400, 1600))), { width: 1600, height: 1200, scaled: true });
  assert.deepEqual(JSON.parse(JSON.stringify(M.calcTargetDimensions(2000, 4000, 1600))), { width: 800, height: 1600, scaled: true });
});

test('StockeasyPush classifies, seeds silently once, deduplicates, and caps seen IDs', async () => {
  const scheduled = [];
  const storage = makeStorage();
  const ctx = runScriptInSandbox('www/js/mobile-push.js', {
    localStorage: storage,
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: {
        LocalNotifications: {
          createChannel: async () => {},
          checkPermissions: async () => ({ display: 'granted' }),
          schedule: async (arg) => { scheduled.push(...arg.notifications); },
        },
      },
    },
  });
  const P = ctx.StockeasyPush;

  assert.equal(P.classifyNotification({ type: 'chat', message: 'Привет' }).channelId, 'stockeasy_chat');
  assert.equal(P.classifyNotification({ title: 'Новая отгрузка №5', link: '#card/12' }).channelId, 'stockeasy_shipments');
  assert.equal(P.classifyNotification({ message: 'Статус заявки изменён', link: '#card/42' }).taskId, '42');

  const first = P.extractNewNotifications([{ id: 1, is_read: false }, { id: 2, is_read: false }], [], true);
  assert.equal(first.toNotify.length, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(first.nextSeenIds)), ['1', '2']);

  const manyIds = Array.from({ length: 240 }, (_, i) => String(i + 1));
  const second = P.extractNewNotifications(
    [{ id: 2, is_read: false }, { id: 999, is_read: false }, { id: 1000, is_read: true }],
    manyIds,
    false
  );
  assert.deepEqual(JSON.parse(JSON.stringify(second.toNotify.map((n) => n.id))), [999]);
  assert.equal(second.nextSeenIds.length, 200);
  assert.equal(second.nextSeenIds[second.nextSeenIds.length - 1], '1000');

  // processServerNotifications seeds silently on first sync, notifies on next
  P.processServerNotifications([{ id: 10, is_read: false, message: 'Old backlog' }]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(scheduled.length, 0);
  P.processServerNotifications([
    { id: 10, is_read: false, message: 'Old backlog' },
    { id: 11, is_read: false, type: 'shipment', message: 'Отгрузка в пути' },
  ]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].channelId, 'stockeasy_shipments');

  P.setEnabled(false);
  assert.equal(P.isEnabled(), false);
  P.processServerNotifications([{ id: 12, is_read: false, type: 'chat', message: 'Muted' }]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(scheduled.length, 1);
});

test('StockeasyPush syncs and unregisters FCM token via /push/register', async () => {
  const apiCalls = [];
  const storage = makeStorage();
  storage.setItem('stockeasy_fcm_token', 'fcm-device-token-123');

  const ctx = runScriptInSandbox('www/js/mobile-push.js', {
    localStorage: storage,
    APP_VERSION: '1.4.0',
    S: { token: 'jwt-user-token' },
    api: async (url, opts) => {
      apiCalls.push({ url, method: opts.method, body: JSON.parse(opts.body) });
      return { success: true };
    },
  });

  const synced = await ctx.StockeasyPush.syncFcmTokenWithServer();
  assert.equal(synced, true);
  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0].url, '/push/register');
  assert.equal(apiCalls[0].method, 'POST');
  assert.equal(apiCalls[0].body.token, 'fcm-device-token-123');
  assert.equal(apiCalls[0].body.platform, 'android');

  ctx.StockeasyPush.setEnabled(false);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[1].url, '/push/register');
  assert.equal(apiCalls[1].method, 'DELETE');
  assert.equal(apiCalls[1].body.token, 'fcm-device-token-123');
});

test('MobilePullToRefresh guards inner scrolls and computes damped threshold', () => {
  const ctx = runScriptInSandbox('www/js/mobile-gestures.js');
  const G = ctx.MobilePullToRefresh;

  assert.equal(G.canStartPull({ isMobileActive: true, scrollTop: 0, insideModal: false, insideHorizontalScroll: false }), true);
  assert.equal(G.canStartPull({ isMobileActive: false, scrollTop: 0, insideModal: false, insideHorizontalScroll: false }), false);
  assert.equal(G.canStartPull({ isMobileActive: true, scrollTop: 24, insideModal: false, insideHorizontalScroll: false }), false);
  assert.equal(G.canStartPull({ isMobileActive: true, scrollTop: 0, insideModal: true, insideHorizontalScroll: false }), false);
  assert.equal(G.canStartPull({ isMobileActive: true, scrollTop: 0, insideModal: false, insideHorizontalScroll: true }), false);

  const half = G.computePullState(80);
  assert.equal(half.active, true);
  assert.equal(half.offset, 40);
  assert.equal(half.ready, false);

  const ready = G.computePullState(160);
  assert.equal(ready.offset, 80);
  assert.equal(ready.ready, true);

  const capped = G.computePullState(500);
  assert.equal(capped.offset, 110);
});

test('api.js cache key normalization and whitelist cover card & chat endpoints', () => {
  const ctx = runScriptInSandbox('www/js/api.js', { S: { token: 't', isOnline: true } });
  assert.equal(ctx.getApiCacheKey('/tasks/%D0%9B-10/materials?v=1'), 'tasks/Л-10/materials');
  assert.equal(ctx.shouldCacheApiKey('tasks/Л-10/ports'), true);
  assert.equal(ctx.shouldCacheApiKey('tasks/Л-10/materials'), true);
  assert.equal(ctx.shouldCacheApiKey('tasks/Л-10/shipments'), true);
  assert.equal(ctx.shouldCacheApiKey('chats/room-1/messages'), true);
  assert.equal(ctx.shouldCacheApiKey('chats/task/1001'), true);
  assert.equal(ctx.shouldCacheApiKey('notifications'), true);
  assert.equal(ctx.shouldCacheApiKey('tasks/1001/export'), false);
});

test('offline.js handleOfflineMutation & applyOptimisticMutation support KJ, TMC, and chat', async () => {
  const idbStore = new Map([
    ['tasks/1001/ports', [{ id: 11, notes: '', cable_length: 15 }]],
    ['tasks/1001/materials', [{ id: 21, material_id: 201, plan_qty: 10, fact_qty: null, price: 100 }]],
    ['chats/room-1001/messages', []],
  ]);
  const outbox = [];
  const chatRenders = [];
  let appRenders = 0;

  const ctx = runScriptInSandbox('www/js/offline.js', {
    S: {
      token: 't',
      isOnline: false,
      outboxCount: 0,
      tasks: [{ id: '1001', title: 'Test' }],
      cardId: '1001',
      user: { id: 7, fullName: 'Тестер' },
      taskChatRoom: { id: 'room-1001', task_id: '1001' },
      taskChatMessages: [],
      activeRoomId: null,
      chatMessages: [],
    },
    renderTaskChatMessages: (tid) => { chatRenders.push(tid); },
    scrollTaskChatToBottom: () => {},
    renderApp: () => { appRenders++; },
    showToast: () => {},
    updateNetworkStatusUI: () => {},
    indexedDB: undefined,
    localStorage: makeStorage(),
  });

  // Wait: offline.js defines idbGet/idbSet/idbAddOutbox at top scope; override via eval in same VM to back with in-memory maps
  vm.runInContext(`
    idbGet = function(k) { return Promise.resolve(__store.has(k) ? __store.get(k) : null); };
    idbSet = function(k, v) { __store.set(k, v); return Promise.resolve(); };
    idbAddOutbox = function(item) { item.id = __outbox.length + 1; __outbox.push(item); S.outboxCount = __outbox.length; return Promise.resolve(item.id); };
  `, Object.assign(ctx, { __store: idbStore, __outbox: outbox }));

  const r1 = await ctx.handleOfflineMutation('/ports/11', 'PUT', { body: JSON.stringify({ notes: 'confirmed' }) });
  assert.equal(r1.offline, true);
  assert.equal(r1.success, true);
  assert.equal(idbStore.get('tasks/1001/ports')[0].notes, 'confirmed');

  const r2 = await ctx.handleOfflineMutation('/tasks/1001/materials/save-fact', 'POST', {
    body: JSON.stringify({ items: [{ id: 21, material_id: 201, fact_qty: 10, price: 150, total_price: 1500 }] }),
  });
  assert.equal(r2.success, true);
  assert.equal(idbStore.get('tasks/1001/materials')[0].fact_qty, 10);
  assert.equal(idbStore.get('tasks/1001/materials')[0].price, 150);

  const r3 = await ctx.handleOfflineMutation('/chats/room-1001/messages', 'POST', {
    body: JSON.stringify({ text: 'Сообщение без сети' }),
  });
  assert.equal(r3.success, true);
  assert.equal(ctx.S.taskChatMessages.length, 1);
  assert.equal(ctx.S.taskChatMessages[0]._offlinePending, true);
  assert.equal(ctx.S.taskChatMessages[0].message_text, 'Сообщение без сети');
  assert.equal(chatRenders.length, 1);
  assert.equal(idbStore.get('chats/room-1001/messages').length, 1);
  assert.equal(appRenders, 0, 'Inline mutations must not force full renderApp');
  assert.equal(outbox.length, 3);
});

test('mobile-policy.js enforces per-role mobile capabilities across all 9 roles without affecting desktop', () => {
  let mobileMedia = true;
  const activeClasses = new Set(['mobile-layout-active']);
  const context = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    encodeURIComponent,
    decodeURIComponent,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    navigator: { onLine: true, userAgent: 'node-test' },
    matchMedia: () => ({ matches: mobileMedia, addEventListener() {}, addListener() {} }),
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      body: {
        classList: {
          contains(cls) { return activeClasses.has(cls); },
        },
      },
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
      createElement() { return {}; },
    },
    addEventListener() {},
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);

  for (const rel of ['www/js/state.js', 'www/js/helpers.js', 'www/js/mobile-policy.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, context, { filename: rel });
  }

  // Alias normalization
  assert.equal(context.normalizeStockRole('worker'), 'installer');
  assert.equal(context.normalizeStockRole('contractor'), 'installer');
  assert.equal(context.normalizeStockRole('foreman'), 'installer');
  assert.equal(context.normalizeStockRole('master'), 'installer');
  assert.equal(context.normalizeStockRole({ role: 'director' }), 'director');

  // Capabilities across all 9 roles
  const expected = {
    admin: {
      contracts_edit: true,
      contracts_delete_import: true,
      users_manage: true,
      smr_calc_edit: true,
      card_tab_finance: true,
      templates_edit: true,
    },
    director: {
      contracts_edit: true,
      contracts_delete_import: true,
      users_manage: false,
      smr_calc_edit: true,
      card_tab_finance: true,
      templates_edit: true,
    },
    manager: {
      task_create: true,
      task_cancel: true,
      contracts_edit: true,
      contractors_delete: false,
      templates_edit: false,
      users_manage: false,
    },
    to_engineer: {
      task_create: true,
      task_cancel: false,
      items_delete: false,
      specialists_edit: false,
      marches_delete: false,
      smr_calc_edit: true,
    },
    logistics: {
      task_create: true,
      shipments_edit: true,
      marches_edit: true,
      contracts_edit: false,
      card_tab_finance: false,
    },
    designer: {
      smr_field_work: true,
      id_submit_review: true,
      contracts_edit: false,
      task_create: false,
      card_tab_finance: false,
    },
    accountant: {
      docs_ks2_ks3: true,
      card_tab_finance: true,
      finance_edit: true,
      contracts_edit: true,
      poa_edit: true,
      task_create: false,
      smr_calc_edit: false,
    },
    installer: {
      smr_field_work: true,
      shipments_accept: true,
      tmc_fact_edit: true,
      smr_calc_edit: false,
      card_tab_finance: false,
      contracts_edit: false,
      users_manage: false,
    },
    contractor_admin: {
      smr_field_work: true,
      shipments_accept: true,
      tmc_fact_edit: true,
      contractor_portal_assign: true,
      contracts_edit: false,
      smr_calc_edit: false,
    },
  };

  for (const [role, checks] of Object.entries(expected)) {
    const caps = context.getRoleCapabilities(role);
    for (const [capKey, capVal] of Object.entries(checks)) {
      assert.equal(caps[capKey], capVal, `Role ${role} cap ${capKey} expected ${capVal}, got ${caps[capKey]}`);
    }
  }

  // Mobile layout active: enforces role permissions
  assert.equal(context.isMobileLayoutActive(), true);
  assert.equal(context.mobileRoleCan('contracts_edit', 'installer'), false);
  assert.equal(context.mobileRoleCan('smr_field_work', 'installer'), true);
  assert.equal(context.mobileRoleCan('users_manage', 'director'), false);
  assert.equal(context.mobileRoleCan('contracts_edit', 'director'), true);

  assert.equal(context.mobileCanEditCardSection('object', { role: 'installer' }), false);
  assert.equal(context.mobileCanEditCardSection('inflow', { role: 'installer' }), false);
  assert.equal(context.mobileCanEditCardSection('team', { role: 'installer' }), true);
  assert.equal(context.mobileCanEditCardSection('team', { role: 'guest' }), false);
  assert.equal(context.mobileCanEditCardSection('object', { role: 'admin' }), true);
  assert.equal(context.mobileCanEditCardSection('inflow', { role: 'admin' }), true);
  assert.equal(context.mobileCanEditCardSection('team', { role: 'admin' }), true);

  // Desktop mode: mobile guards are completely bypassed
  mobileMedia = false;
  activeClasses.clear();
  assert.equal(context.isMobileLayoutActive(), false);
  assert.equal(context.mobileRoleCan('contracts_edit', 'installer'), true);
  assert.equal(context.mobileRoleCan('users_manage', 'director'), true);
  assert.equal(context.mobileCanEditCardSection('object', { role: 'installer' }), true);
  assert.equal(context.mobileCanEditCardSection('inflow', { role: 'installer' }), true);
  assert.equal(context.mobileCanEditCardSection('team', { role: 'installer' }), true);
});

test('mobile-hub.js provides dynamic photo checklists, stage pipeline summary, and 1-screen hub metrics', () => {
  const activeClasses = new Set(['mobile-layout-active']);
  const context = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    setTimeout,
    clearTimeout,
    Intl,
    Map,
    Set,
    navigator: { onLine: true, userAgent: 'Mozilla/5.0' },
    location: { protocol: 'https:', host: 'app.stockeasy.ru', hostname: 'app.stockeasy.ru' },
    innerWidth: 390,
    innerHeight: 844,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }),
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      body: { classList: { contains: (cls) => activeClasses.has(cls), toggle() {}, remove() {} } },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} } }),
    },
    ICONS: { camera: '📷', tasks: '🔌', marches: '🗺️', box: '📦', truck: '🚚', fileText: '📄', worker: '🛠️', calc: '💳' },
    S: { tasks: [], user: { role: 'installer' } },
  };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);

  for (const rel of ['www/js/state.js', 'www/js/helpers.js', 'www/js/mobile-policy.js', 'www/js/mobile-hub.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, context, { filename: rel });
  }

  // 1. Dynamic photo checklists across all 5 work types
  const clSks = context.getPhotoChecklistForTask({ workType: 'Монтаж СКС и ЛВС' });
  const clOpt = context.getPhotoChecklistForTask({ workType: 'Прокладка ВОЛС оптика' });
  const clCctv = context.getPhotoChecklistForTask({ workType: 'Монтаж систем видеонаблюдения' });
  const clSkud = context.getPhotoChecklistForTask({ workType: 'Установка СКУД и ОПС' });
  const clSup = context.getPhotoChecklistForTask({ workType: 'Поставка оборудования' });

  assert.equal(clSks.typeKey, 'sks');
  assert.equal(clSks.items.length, 5);
  assert.equal(clOpt.typeKey, 'optics');
  assert.equal(clOpt.items[2].key, 'splice');
  assert.equal(clCctv.typeKey, 'cctv');
  assert.equal(clCctv.items[1].key, 'camera');
  assert.equal(clSkud.typeKey, 'skud');
  assert.equal(clSkud.items[2].key, 'panel');
  assert.equal(clSup.typeKey, 'supply');
  assert.equal(clSup.items.length, 3);

  const prog = context.computePhotoChecklistProgress(
    { id: '1', workType: 'СКС' },
    [
      { id: 1, type: 'photo_report', comment: '[ФО:before] До монтажа' },
      { id: 2, type: 'photo_report', comment: '[ФО:cabinet] Шкаф' },
    ]
  );
  assert.equal(prog.done, 2);
  assert.equal(prog.total, 5);
  assert.equal(prog.left, 3);
  assert.equal(prog.pct, 40);

  // 2. Dashboard stage pipeline summary
  const dash = context.computeDashboardStagesSummary([
    { id: '1', status: 'pending', stageNum: 0, amount: 100000, overdueDays: 0 },
    { id: '2', status: 'progress', stageNum: 1, amount: 250000, overdueDays: 3 },
    { id: '3', status: 'progress', stageNum: 4, amount: 150000, overdueDays: 0 },
    { id: '4', status: 'done', stageNum: 8, amount: 80000, overdueDays: 0 },
    { id: '5', status: 'paid', stageNum: 9, amount: 120000, overdueDays: 0 },
  ]);
  assert.equal(dash.total, 5);
  assert.equal(dash.overdue, 1);
  assert.equal(dash.revenue, 700000);
  assert.equal(dash.doneCount, 2);
  const byKey = Object.fromEntries(dash.stages.map((s) => [s.key, s]));
  assert.equal(byKey.pending.count, 1);
  assert.equal(byKey.smr.count, 1);
  assert.equal(byKey.id.count, 1);
  assert.equal(byKey.done.count, 1);
  assert.equal(byKey.paid.count, 1);

  // 3. One-screen Card Hub metrics
  const sum = context.computeCardHubSummary(
    {
      id: '1126-01',
      amount: 691222,
      inOrder: 46,
      contract_id: 501,
      workType: 'СКС',
      rawData: {
        smrSpecification: [
          { name: 'Монтаж СКС', qty: 46, price: 2500 },
          { name: 'ТКШ', qty: 1, price: 15000 },
        ],
        smrThirdParty: [{ name: 'Проезд', payer_mode: 'through_contractor', amount: 20000 }],
        subPayments: [{ amount: 50000, date: '2026-12-01' }],
      },
    },
    {
      ports: [
        { id: 1, cable_length: 25, notes: 'confirmed' },
        { id: 2, cable_length: 32, notes: 'confirmed' },
        { id: 3, cable_length: 18, notes: '' },
      ],
      materials: [{ id: 10, plan_qty: 10, fact_qty: 10, price: 1000, total_price: 277883 }],
      deliveryTotal: 19166,
      shipments: [
        { id: 1, status: 'shipped', waybill_number: '601/12012645' },
        { id: 2, status: 'accepted', waybill_number: '588/11230412' },
      ],
      attachments: [{ id: 1, type: 'photo_report', comment: '[ФО:before] 1' }],
      documents: [{ id: 9, title: 'Заказ-наряд № 1' }],
    }
  );
  assert.equal(sum.kjMounted, 2);
  assert.equal(sum.kjPlan, 46);
  assert.equal(sum.kjTotalLen, 75);
  assert.equal(sum.smrTotal, 150000);
  assert.equal(sum.tmcTotal, 277883);
  assert.equal(sum.deliveryTotal, 19166);
  assert.equal(sum.shipmentsTotal, 2);
  assert.equal(sum.shipmentsPending, 1);
  assert.equal(sum.latestTtn, '601/12012645');
  assert.equal(sum.paidSum, 50000);
  assert.equal(sum.balanceLeft, 100000);
  assert.equal(sum.margin, 244173);
  assert.equal(sum.marginPct, 35);
  assert.equal(sum.photo.done, 1);
  assert.equal(sum.photo.total, 5);

  // 4. Quick buttons on Summary screen filtered by role permissions
  context.isPageAllowedForRole = (page, role) => {
    const r = String(role || '').toLowerCase();
    if (r === 'admin' || r === 'director') return true;
    if (r === 'manager' || r === 'accountant') return ['contracts', 'sub_contracts', 'dash-customers'].includes(page);
    return true;
  };
  for (const r of ['manager', 'accountant']) {
    context.S.user = { role: r };
    const html = context.renderMobileDashboardV2({ total: 1, done: 0, pend: 1, overdue: 0, revenue: 100000 });
    assert.equal(html.includes('Договоры'), true, `${r} should see Договоры`);
    assert.equal(html.includes('Субподряд'), true, `${r} should see Субподряд`);
    assert.equal(html.includes('Заказчики'), true, `${r} should see Заказчики`);
    assert.equal(html.includes('Цепи'), false, `${r} must not see Цепи quick button`);
    assert.equal(html.includes('repeat(3,1fr)'), true, `${r} quick grid must have 3 columns`);
  }
  for (const r of ['director', 'admin']) {
    context.S.user = { role: r };
    const html = context.renderMobileDashboardV2({ total: 1, done: 0, pend: 1, overdue: 0, revenue: 100000 });
    assert.equal(html.includes('Цепи'), true, `${r} must see Цепи quick button`);
    assert.equal(html.includes('repeat(4,1fr)'), true, `${r} quick grid must have 4 columns`);
  }

  // 5. v2.1 Hub: top order button, installer logical workflow order, no Полная for installer, order summary calculation
  context.S.user = { role: 'installer' };
  const subOrderTask = {
    id: '1126-01',
    amount: 250000,
    inOrder: 10,
    realDistanceKm: 42,
    workType: 'СКС',
    rawData: {},
  };
  const subOrderCache = {
    subcontracts: [
      {
        id: 77,
        task_id: '1126-01',
        contractor_name: 'ООО «Монтаж»',
        price_agreed: 47500,
        distance_km: 42,
        calculation_details: {
          lines: [
            { name: 'Монтаж порта СКС кат.6', qty: 10, unit: 'порт', price: 3000, sum: 30000 },
            { name: 'Проезд / ГСМ по трассе', qty: 1, unit: 'выезд', price: 5000, sum: 5000 },
          ],
          third_party_lines: [
            { name: 'Алмазное бурение', performer: 'Бригада', payment_type: 'through_contractor', amount: 12500 },
            { name: 'Прямая оплата ТК', performer: 'ТК', payment_type: 'direct', amount: 9900 },
          ],
          order_params: { appendix_num: 2, order_num: 7, work_days: 5, payment_days: 15, has_advance: true, advance_pct: 30, advance_amount: 14250 },
        },
      },
    ],
    shipments: [{ id: 1, status: 'shipped', waybill_number: '601/1201' }],
    ports: [],
    materials: [],
    attachments: [],
    documents: [],
  };
  context._mobHubCache['1126-01'] = subOrderCache;
  const ordSum = context.computeCardHubSummary(subOrderTask, subOrderCache);
  assert.equal(ordSum.orderWorksSum, 30000);
  assert.equal(ordSum.orderRoadSum, 5000);
  assert.equal(ordSum.orderExtrasSum, 12500, 'Direct third-party line must be filtered out for worker');
  assert.equal(ordSum.orderTotal, 47500);
  assert.equal(ordSum.orderDistanceKm, 42);
  assert.equal(ordSum.orderParams.advance_pct, 30);

  const installerHubHtml = context.renderMobileCardHub(subOrderTask, { isWorker: true });
  assert.equal(installerHubHtml.includes('id="mobHubOrderBtn"'), true, 'Top order params button must be present');
  assert.equal(installerHubHtml.includes('mob-hub-full-btn'), false, 'Installer hub must not show ⊞ Полная button');
  assert.equal(installerHubHtml.includes('mob-hub-doc-btn'), true, 'Installer hub must show Заявка button');
  assert.equal(installerHubHtml.includes('<span>Заявка</span>'), true, 'Installer hub Заявка label must be present');
  assert.equal(installerHubHtml.includes('<svg'), true, 'Installer hub must render SVG icons');
  const tileOrder = Array.from(installerHubHtml.matchAll(/data-tile-key="([^"]+)"/g)).map((m) => m[1]);
  assert.deepEqual(tileOrder, ['docs', 'shipments', 'tmc', 'scheme', 'kj', 'photo'], 'Installer tiles must follow logical field sequence');
  assert.equal(installerHubHtml.includes('сначала груз'), true, 'KJ tile must show hint when shipments are still pending');

  context.S.user = { role: 'director' };
  const dirHubHtml = context.renderMobileCardHub(subOrderTask, { isWorker: false });
  assert.equal(dirHubHtml.includes('id="mobHubOrderBtn"'), true, 'Director hub must also show top order params button');
  assert.equal(dirHubHtml.includes('mob-hub-full-btn'), true, 'Director hub must keep ⊞ Полная button');

  // 6. company_hub route is permitted for all roles in app.js
  const appSrc = fs.readFileSync(path.join(ROOT, 'www/js/app.js'), 'utf8');
  const fnMatch = appSrc.match(/function isPageAllowedForRole\(page,\s*role\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'isPageAllowedForRole must exist in www/js/app.js');
  const roleCheckCtx = { window: {} };
  vm.createContext(roleCheckCtx);
  vm.runInContext(fnMatch[0], roleCheckCtx);
  for (const r of ['installer', 'contractor_admin', 'director', 'admin', 'manager', 'logistics', 'accountant', 'designer']) {
    assert.equal(roleCheckCtx.isPageAllowedForRole('company_hub', r), true, `company_hub must be allowed for ${r}`);
  }
});

test('offline.js & api.js recover online state automatically and avoid false offline locks', async () => {
  const fetchCalls = [];
  let fetchHandler = async () => ({ ok: true, status: 200, json: async () => ({ id: 1 }) });
  const storage = makeStorage();
  const idbStore = new Map([['tasks', [{ id: '1001' }]]]);
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    encodeURIComponent,
    decodeURIComponent,
    localStorage: storage,
    sessionStorage: makeStorage(),
    navigator: { onLine: true },
    matchMedia: () => ({ matches: true }),
    document: { visibilityState: 'visible', readyState: 'complete', body: { classList: { contains: () => true } }, addEventListener() {}, getElementById: () => null },
    addEventListener() {},
    fetch: (url, opts) => {
      fetchCalls.push(String(url));
      return fetchHandler(String(url), opts || {});
    },
    indexedDB: undefined,
    S: { token: 'tok', isOnline: false, outboxCount: 0, syncing: false, tasks: [], chains: [], user: { role: 'admin' } },
    renderApp: () => {},
    showToast: () => {},
    showReauthModal: () => {},
    updateNetworkStatusUI: () => {},
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const rel of ['www/js/offline.js', 'www/js/api.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
  }
  vm.runInContext(`
    idbGet = function(k) { return Promise.resolve(__store.has(k) ? __store.get(k) : null); };
    idbSet = function(k, v) { __store.set(k, v); return Promise.resolve(); };
    idbGetOutbox = function() { return Promise.resolve([]); };
  `, Object.assign(ctx, { __store: idbStore }));

  // 1. Any HTTP response < 500 (including 401/403/404) marks server reachable
  for (const code of [200, 401, 403, 404]) {
    ctx.S.isOnline = false;
    fetchHandler = async () => ({ ok: code >= 200 && code < 300, status: code, json: async () => ({}) });
    const res = await ctx.checkServerConnectivity({ force: true, silent: true });
    assert.equal(res.online, true, `HTTP ${code} must count as reachable server`);
    assert.equal(ctx.S.isOnline, true, `S.isOnline must become true on HTTP ${code}`);
  }

  // 2. /api/profile 500 falls back to /api/stats 200
  ctx.S.isOnline = false;
  fetchCalls.length = 0;
  fetchHandler = async (url) => {
    if (url === '/api/profile') return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ total: 1 }) };
  };
  const fallbackRes = await ctx.checkServerConnectivity({ force: true, silent: true });
  assert.equal(fallbackRes.online, true);
  assert.deepEqual(fetchCalls, ['/api/profile', '/api/stats']);

  // 3. 503 or network reject marks offline
  ctx.S.isOnline = true;
  fetchHandler = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const downRes = await ctx.checkServerConnectivity({ force: true, silent: true });
  assert.equal(downRes.online, false);
  assert.equal(downRes.reason, 'HTTP 503');
  assert.equal(ctx.S.isOnline, false);

  // 4. api(): recent success + single dropped GET must NOT flip S.isOnline to false
  ctx.S.isOnline = true;
  ctx._apiLastSuccessAt = Date.now();
  fetchHandler = async (url) => {
    if (url.indexOf('/api/profile') === 0 || url.indexOf('/api/stats') === 0) {
      return { ok: true, status: 200, json: async () => ({ id: 1 }) };
    }
    throw new TypeError('Failed to fetch');
  };
  const cachedTasks = await ctx.api('/tasks');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(Array.isArray(cachedTasks) && cachedTasks.length === 1, true);
  assert.equal(ctx.S.isOnline, true, 'Transient GET error right after success must not lock app offline');

  // 5. api(): AbortError must NOT flip S.isOnline to false
  ctx.S.isOnline = true;
  fetchHandler = async () => {
    const err = new Error('The user aborted a request');
    err.name = 'AbortError';
    throw err;
  };
  await ctx.api('/tasks');
  assert.equal(ctx.S.isOnline, true, 'AbortError must not mark server offline');

  // 6. api(): 403/401 restores S.isOnline = true before rejecting
  ctx.S.isOnline = true;
  fetchHandler = async () => {
    ctx.S.isOnline = false;
    return { ok: false, status: 403, json: async () => ({ error: 'Forbidden' }) };
  };
  await assert.rejects(() => ctx.api('/tasks'), (e) => e.status === 403);
  assert.equal(ctx.S.isOnline, true, 'HTTP 403 must restore S.isOnline = true');
});

test('v2.1.1 chat helpers, scheme attachment ranking, and compressed SMR checklist', () => {
  // 1. chat.js: safe display name when full_name/username missing + cleanPhoneForTel
  const chatSrc = fs.readFileSync(path.join(ROOT, 'www/js/pages/chat.js'), 'utf8');
  assert.match(chatSrc, /getChatUserDisplayName\(/);
  assert.doesNotMatch(chatSrc, /var displayName = u\.full_name \|\| u\.username;\s*\n\s*var initial = \(displayName\.trim\(\)/, 'Must not crash calling .trim() on undefined username');
  const fnNameMatch = chatSrc.match(/function getChatUserDisplayName\(u\)\s*\{[\s\S]*?\n\}/);
  const fnPhoneMatch = chatSrc.match(/function cleanPhoneForTel\(raw\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnNameMatch && fnPhoneMatch, 'Expected chat helper functions');
  const chatCtx = { window: {} };
  vm.createContext(chatCtx);
  vm.runInContext(fnNameMatch[0] + '\n' + fnPhoneMatch[0], chatCtx);
  assert.equal(chatCtx.getChatUserDisplayName({ id: 9, full_name: null }), 'Сотрудник #9');
  assert.equal(chatCtx.cleanPhoneForTel('8 (495) 555-12-34'), '+74955551234');
  assert.equal(chatCtx.cleanPhoneForTel('+7 903 111-22-33'), '+79031112233');

  // 2. schemeEditor.js: attachment URL uses /file, compresses JPEG 0.85, ranks scheme -> plan -> tz, excludes photo_report
  const schemeSrc = fs.readFileSync(path.join(ROOT, 'www/js/schemeEditor.js'), 'utf8');
  assert.match(schemeSrc, /'\/api\/attachments\/' \+ encodeURIComponent\(att\.id\) \+ '\/file'/);
  assert.match(schemeSrc, /'image\/jpeg',\s*0\.85/);
  const rankMatch = schemeSrc.match(/function _rankBackdropAttachments\(atts\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(rankMatch, 'Expected _rankBackdropAttachments in schemeEditor.js');
  const rankCtx = {};
  vm.createContext(rankCtx);
  vm.runInContext(rankMatch[0], rankCtx);
  const ranked = rankCtx._rankBackdropAttachments([
    { id: 1, type: 'photo_report', original_name: 'План_фото.jpg', mime_type: 'image/jpeg' },
    { id: 2, type: 'tz', original_name: 'ТЗ.pdf', mime_type: 'application/pdf' },
    { id: 3, type: 'project', original_name: 'План_этажа.png', mime_type: 'image/png' },
    { id: 4, type: 'scheme', original_name: 'Схема.jpg', mime_type: 'image/jpeg' },
  ]);
  assert.deepEqual(Array.from(ranked, (x) => x.id), [4, 3, 2], 'Must exclude photo_report and prioritize scheme -> plan -> tz');

  // 3. card.js: SMR checklist uses 2-row responsive classes & /file thumb URLs
  const cardSrc = fs.readFileSync(path.join(ROOT, 'www/js/pages/card.js'), 'utf8');
  assert.match(cardSrc, /smr-chk-card/);
  assert.match(cardSrc, /smr-chk-row-top/);
  assert.match(cardSrc, /smr-chk-row-bottom/);
  assert.doesNotMatch(cardSrc, /'\/api\/attachments\/' \+ Number\(a\.id\) \)/, 'Thumb URLs must end with /file');
});

test('v2.1.2 designer two-tone SVG icon set replaces emojis on key mobile views', () => {
  const ctx = {
    console,
    Date,
    Math,
    JSON,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseFloat,
    parseInt,
    isNaN,
    navigator: { onLine: true, userAgent: 'Mozilla/5.0 Android' },
    innerWidth: 390,
    innerHeight: 844,
    localStorage: makeStorage(),
    sessionStorage: makeStorage(),
    matchMedia: () => ({ matches: true, addEventListener() {}, addListener() {} }),
    document: {
      visibilityState: 'visible',
      readyState: 'complete',
      body: { classList: { contains: () => true, toggle() {}, remove() {} } },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ style: {}, addEventListener() {}, classList: { add() {}, remove() {}, toggle() {} } }),
    },
    S: {
      tasks: [
        {
          id: '1126-01',
          address: 'г. Москва, ул. Вавилова 19',
          customer: 'ПАО Сбербанк',
          workType: 'СКС',
          amount: 100000,
          smrTotal: 40000,
          status: 'progress',
          stageNum: 1,
          deadline: '2026-12-25',
        },
      ],
      ownCompanies: [{ id: 1, name_short: 'ООО ИнвестСтрой', inn: '7701234567' }],
      user: { role: 'installer' },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  for (const rel of ['www/js/state.js', 'www/js/helpers.js', 'www/js/mobile-policy.js', 'www/js/mobile-hub.js', 'www/js/pages/company-hub.js']) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, ctx, { filename: rel });
  }

  const designerKeys = [
    'camera', 'phone', 'mapPin', 'map', 'home', 'clipboard', 'document', 'folder',
    'scroll', 'building', 'bank', 'handshake', 'chain', 'truck', 'box', 'worker',
    'wrench', 'ruler', 'portPlug', 'palette', 'image', 'download', 'upload', 'eye',
    'edit', 'save', 'trash', 'undo', 'refresh', 'search', 'lock', 'key', 'alert',
    'checkCircle', 'hourglass', 'chat', 'megaphone', 'car', 'bolt', 'settings', 'user', 'chart',
  ];
  assert.equal(designerKeys.length, 42);
  for (const k of designerKeys) {
    const svg = ctx.ICONS[k];
    assert.ok(svg && svg.startsWith('<svg viewBox="0 0 24 24"'), `ICONS.${k} must be a 24x24 SVG`);
    assert.equal(svg.includes('--ic-accent'), true, `ICONS.${k} must use --ic-accent two-tone highlight`);
  }

  const wrapped = ctx.uiIcon('camera', 'se-ic-sm');
  assert.ok(wrapped.startsWith('<span class="se-ic se-ic-sm" aria-hidden="true"><svg'));

  const emojiRe = /[\p{Extended_Pictographic}]/u;
  const dashHtml = ctx.renderMobileDashboardV2({ total: 1, pend: 1, done: 0, overdue: 0, revenue: 100000 });
  assert.equal(dashHtml.includes('<svg'), true, 'Dashboard v2 must render SVG icons');
  assert.equal(emojiRe.test(dashHtml), false, 'Dashboard v2 must not render raw emojis');

  const instHub = ctx.renderMobileCardHub(ctx.S.tasks[0], { isWorker: true });
  assert.equal(emojiRe.test(instHub), false, 'Installer mobile hub must not render raw emojis');

  ctx.S.user = { role: 'director' };
  const dirHub = ctx.renderMobileCardHub(ctx.S.tasks[0], { isWorker: false });
  assert.equal(emojiRe.test(dirHub), false, 'Director mobile hub must not render raw emojis');

  const companyHtml = ctx.pageCompanyHub();
  assert.equal(companyHtml.includes('<svg'), true, 'Company hub must render SVG icons');
  assert.equal(emojiRe.test(companyHtml), false, 'Company hub must not render raw emojis');
});

test('updater.js native Android check is never suppressed by stale localStorage and opens APK URL without writing app_installed_release', async () => {
  const opened = [];
  const appended = [];
  const fetchedUrls = [];
  const storage = makeStorage();
  const session = makeStorage();
  // Simulate stale localStorage from an earlier update tap on an old APK
  storage.setItem('app_installed_release', '9.9.9@future');

  const ctx = {
    console,
    Date,
    Promise,
    String,
    Boolean,
    setTimeout: () => 0,
    setInterval: () => 0,
    localStorage: storage,
    sessionStorage: session,
    navigator: { userAgent: 'Android' },
    Capacitor: { isNativePlatform: () => true },
    matchMedia: () => ({ matches: true }),
    addEventListener() {},
    open: (url, target) => opened.push({ url, target }),
    fetch: async (url) => {
      fetchedUrls.push(url);
      return {
        ok: true,
        json: async () => ({
          version: '9.9.9',
          commit: 'future',
          message: 'Future release',
          apkUrl: 'https://example.com/stockeasy-v999.apk',
        }),
      };
    },
    document: {
      visibilityState: 'visible',
      addEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      createElement: () => ({ id: '', className: '', innerHTML: '', remove() {} }),
      body: {
        classList: { contains: () => true },
        appendChild: (el) => appended.push(el),
      },
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);

  const code = fs.readFileSync(path.join(ROOT, 'www/js/updater.js'), 'utf8');
  vm.runInContext(code, ctx, { filename: 'www/js/updater.js' });

  ctx.checkForAppUpdate(false);
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(fetchedUrls.length, 1);
  assert.match(fetchedUrls[0], /\/android-live\/www\/version\.json/, 'Native Android check must read atomic android-live tag');
  assert.equal(appended.length, 1, 'Native APK check must still open update modal even when localStorage has remote release key');
  assert.equal(appended[0].innerHTML.includes('Скачать обновление (APK)'), true);

  storage.removeItem('app_installed_release');
  ctx.applyAppUpdate();

  assert.equal(storage.getItem('app_installed_release'), null, 'Native applyAppUpdate must NOT mark release installed before APK finishes installing');
  assert.deepEqual(opened, [{ url: 'https://example.com/stockeasy-v999.apk?_v=9.9.9%40future', target: '_system' }]);
});

test('v2.1.7 updater blocks downgrades, clears stale commit SHA, and falls back to release manifest on native Android', async () => {
  const code = fs.readFileSync(path.join(ROOT, 'www/js/updater.js'), 'utf8');

  function makeUpdaterEnv({ rawResponse, releaseResponse, initialStorage = {} }) {
    const appended = [];
    const fetchedUrls = [];
    const toasts = [];
    const storage = makeStorage();
    for (const [k, v] of Object.entries(initialStorage)) storage.setItem(k, v);
    const session = makeStorage();

    const ctx = {
      console,
      Date,
      Promise,
      String,
      Boolean,
      Math,
      parseInt,
      encodeURIComponent,
      setTimeout: () => 0,
      setInterval: () => 0,
      localStorage: storage,
      sessionStorage: session,
      navigator: { userAgent: 'Android' },
      Capacitor: { isNativePlatform: () => true },
      matchMedia: () => ({ matches: true }),
      addEventListener() {},
      showToast: (msg, type) => toasts.push({ msg, type }),
      open() {},
      fetch: async (url) => {
        fetchedUrls.push(url);
        if (url.includes('/android-live/www/version.json')) {
          return rawResponse();
        }
        if (url.includes('/releases/tags/latest')) {
          return releaseResponse();
        }
        throw new Error(`Unexpected fallback fetch URL on native Android: ${url}`);
      },
      document: {
        visibilityState: 'visible',
        addEventListener() {},
        getElementById: () => null,
        querySelector: () => null,
        createElement: () => ({ id: '', className: '', innerHTML: '', remove() {} }),
        body: {
          classList: { contains: () => true },
          appendChild: (el) => appended.push(el),
        },
      },
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.createContext(ctx);
    vm.runInContext(code, ctx, { filename: 'www/js/updater.js' });
    return { ctx, appended, fetchedUrls, toasts, storage };
  }

  // 1. Downgrade blocked: remote 2.1.6 against embedded 2.1.7 -> 0 modals + clears stale commit SHA
  const downgradeEnv = makeUpdaterEnv({
    initialStorage: { app_installed_commit_sha: 'deadbeef123' },
    rawResponse: async () => ({
      ok: true,
      json: async () => ({ version: '2.1.6', commit: '2.1.6-mobile-swipes-palette' }),
    }),
    releaseResponse: async () => ({ ok: false }),
  });
  downgradeEnv.ctx.checkForAppUpdate(false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(downgradeEnv.appended.length, 0, 'Downgrade to 2.1.6 must never open update modal');
  assert.equal(downgradeEnv.storage.getItem('app_installed_commit_sha'), null, 'Stale commit SHA must be cleared');
  assert.equal(downgradeEnv.ctx._updaterUtils.compareSemver('2.1.6', '2.1.7'), -1);
  assert.equal(downgradeEnv.ctx._updaterUtils.compareSemver('2.1.10', '2.1.7'), 1);

  // 2. Same release clears stale commit SHA and opens zero modals
  const sameEnv = makeUpdaterEnv({
    initialStorage: { app_installed_commit_sha: 'oldsha' },
    rawResponse: async () => ({
      ok: true,
      json: async () => ({ version: '2.1.7', commit: '2.1.7-atomic-updater' }),
    }),
    releaseResponse: async () => ({ ok: false }),
  });
  sameEnv.ctx.checkForAppUpdate(false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sameEnv.appended.length, 0, 'Matching version release must not open update modal');
  assert.equal(sameEnv.storage.getItem('app_installed_commit_sha'), null);

  // 3. Raw fails on native Android -> falls back to releases/tags/latest manifest, never commits/phone-master
  const fallbackEnv = makeUpdaterEnv({
    rawResponse: async () => ({ ok: false, status: 404 }),
    releaseResponse: async () => ({
      ok: true,
      json: async () => ({
        body: 'Release notes\n<!-- STOCKEASY_RELEASE_MANIFEST:{"version":"2.2.0","commit":"2.2.0-next","message":"Next update","apkUrl":"https://fallback/old.apk"} -->',
        assets: [
          { name: 'app-release.apk', browser_download_url: 'https://assets.example.com/app-release.apk' },
          { name: 'stockeasy-v2.2.0.apk', browser_download_url: 'https://assets.example.com/stockeasy-v2.2.0.apk' },
        ],
      }),
    }),
  });
  fallbackEnv.ctx.checkForAppUpdate(false);
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(fallbackEnv.fetchedUrls.some((u) => u.includes('/commits/')), false, 'Native Android must never call commits/phone-master fallback');
  assert.equal(fallbackEnv.fetchedUrls.some((u) => u.includes('/releases/tags/latest')), true);
  assert.equal(fallbackEnv.appended.length, 1, 'Valid future release manifest from Release API must open modal');
  assert.equal(fallbackEnv.appended[0].innerHTML.includes('v2.2.0'), true);
});

test('v2.1.4 exports, Android FileProvider bridge, derived SMR order params, collapsible checklist, and CSS fixes', () => {
  // 1. MainActivity exposes StockeasyNativeFiles JavascriptInterface with FileProvider
  const mainAct = fs.readFileSync(path.join(ROOT, 'android/app/src/main/java/ru/stockeasy/app/MainActivity.java'), 'utf8');
  assert.match(mainAct, /StockeasyNativeFiles/);
  assert.match(mainAct, /saveAndOpenBase64/);
  assert.match(mainAct, /FileProvider\.getUriForFile/);

  // 2. card.js uses saveBlobFile / openXlsxBlobPreviewModal + collapsible SMR checklist + valid KJ pager
  const cardSrc = fs.readFileSync(path.join(ROOT, 'www/js/pages/card.js'), 'utf8');
  assert.match(cardSrc, /window\.openXlsxBlobPreviewModal/);
  assert.match(cardSrc, /window\.exportTask\s*=\s*exportTask/);
  assert.match(cardSrc, /smr-chk-toggle-btn/);
  assert.match(cardSrc, /is-collapsed/);
  assert.match(cardSrc, /kjMobPager/);

  // 3. subcontractWizard.js avoids bare unauthenticated window.open('/api/export/...')
  const wizSrc = fs.readFileSync(path.join(ROOT, 'www/js/subcontractWizard.js'), 'utf8');
  assert.doesNotMatch(wizSrc, /window\.open\(\s*url\s*,\s*'_blank'\s*\)/);
  assert.doesNotMatch(wizSrc, /window\.open\(\s*res\.download_url\s*,\s*'_blank'\s*\)/);
  assert.match(wizSrc, /window\._openMobileSmrPricePicker/);
  assert.match(wizSrc, /wiz-inner-close-btn/);

  // 4. style.css has valid .unsaved-bar mobile rules (no broken comma + @media)
  const styleCss = fs.readFileSync(path.join(ROOT, 'www/css/style.css'), 'utf8');
  assert.doesNotMatch(styleCss, /body\.in-phone-frame \.unsaved-bar,\s*\r?\n\s*@media/);

  // 5. Execute _deriveTaskOrderParamsDefaults against task fields
  const deriveMatch = wizSrc.match(/window\._deriveTaskOrderParamsDefaults\s*=\s*function\([\s\S]*?\n  \};/);
  assert.ok(deriveMatch, 'Expected _deriveTaskOrderParamsDefaults in subcontractWizard.js');
  const ctx = {
    S: {
      contracts: [{ id: 501, payment_days: 21 }],
    },
    window: {},
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(deriveMatch[0], ctx);

  const derived = ctx._deriveTaskOrderParamsDefaults(
    {
      id: 'СЗБ-0349-32',
      dateZayavki: '2026-12-07', // Mon
      deadline: '2026-12-11',    // Fri => 5 business days
      contract_id: 501,
    },
    null,
    40000
  );
  assert.equal(derived.appendix_num, 2);
  assert.equal(derived.order_num, 349);
  assert.equal(derived.work_days, 5);
  assert.equal(derived.payment_days, 21);
});

test('v2.1.5 mobile typography tokens, tabular-nums, and sentence-case CSS guards', () => {
  const styleCss = fs.readFileSync(path.join(ROOT, 'www/css/style.css'), 'utf8');
  assert.match(styleCss, /tabular-nums lining-nums/);
  assert.match(styleCss, /\.smr-total-lbl,\s*\.smr-tp-total-lbl,\s*\.id-mod-sla-cap,\s*\.id-mod-chk-title\s*\{\s*text-transform:\s*uppercase;/);

  const v2Css = fs.readFileSync(path.join(ROOT, 'www/css/mobile-v2.css'), 'utf8');
  assert.match(v2Css, /font-variant-numeric:\s*tabular-nums lining-nums/);
  assert.match(v2Css, /\.mob-tasks-quick-chips\.swipe-carousel-row/);
  assert.match(v2Css, /\.sub-order-params-row[\s\S]*?repeat\(4,\s*minmax\(0,\s*1fr\)\)/);

  const wizSrc = fs.readFileSync(path.join(ROOT, 'www/js/subcontractWizard.js'), 'utf8');
  assert.match(wizSrc, /class="smr-total-lbl"[^>]*>Итого по работам:/);
  assert.match(wizSrc, /class="smr-tp-total-lbl"[^>]*>Итого доп\. расходы:/);

  const ver = JSON.parse(fs.readFileSync(path.join(ROOT, 'www/version.json'), 'utf8'));
  const updSrc = fs.readFileSync(path.join(ROOT, 'www/js/updater.js'), 'utf8');
  assert.equal(ver.version, '2.1.8');
  assert.match(updSrc, /EMBEDDED_VERSION = '2\.1\.8'/);

  // MobileUiSanitizer strips system emojis while keeping typographic arrows/checkmarks
  const uiCtx = runScriptInSandbox('www/js/mobile-ui.js', {
    alert() {},
    URLSearchParams,
    location: { search: '' },
    document: {
      body: { classList: { toggle() {}, remove() {}, contains() { return false; } } },
      visibilityState: 'visible',
      readyState: 'complete',
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    },
  });
  const S = uiCtx.MobileUiSanitizer;
  assert.equal(S.stripUiEmojis('🏛️ Сторона 1 (Заказчик)'), 'Сторона 1 (Заказчик)');
  assert.equal(S.stripUiEmojis('🟡 Р3 Обычный'), 'Р3 Обычный');
  assert.equal(S.stripUiEmojis('🚚 Перейти к ТМЦ и отгрузкам ↗'), 'Перейти к ТМЦ и отгрузкам ↗');
  assert.equal(S.stripUiEmojis('▶ Далее ◀ Назад ✓ Готово × ✕'), '▶ Далее ◀ Назад ✓ Готово × ✕');
  assert.equal(S.stripUiEmojis('✖ Закрыть'), '✕ Закрыть');
  assert.equal(S.stripUiEmojis('© Stockeasy ®'), '© Stockeasy ®');
});

test('v2.1.6 MobileSwipeEngine computes swipe direction, bounds, and guard conditions', () => {
  const ctx = runScriptInSandbox('www/js/mobile-gestures.js');
  const Sw = ctx.MobileSwipeEngine;
  assert.ok(Sw, 'MobileSwipeEngine must be exported');

  // Swipe thresholds & axis dominance
  assert.equal(Sw.decideSwipeDirection(-70, 8, 300), 'next');
  assert.equal(Sw.decideSwipeDirection(70, -10, 300), 'prev');
  assert.equal(Sw.decideSwipeDirection(-34, 4, 150), 'next'); // fast flick
  assert.equal(Sw.decideSwipeDirection(-20, 4, 300), null); // too short
  assert.equal(Sw.decideSwipeDirection(-45, 50, 300), null); // diagonal / mostly vertical
  assert.equal(Sw.decideSwipeDirection(-120, 105, 300), null); // excessive vertical drift

  // Bounds
  assert.equal(Sw.computeStepIndex(0, 5, 'prev'), null);
  assert.equal(Sw.computeStepIndex(0, 5, 'next'), 1);
  assert.equal(Sw.computeStepIndex(4, 5, 'next'), null);
  assert.equal(Sw.computeStepIndex(4, 5, 'prev'), 3);
  assert.equal(Sw.computeStepIndex(0, 1, 'next'), null);

  // Start guards
  assert.equal(Sw.canStartHorizontalSwipe({
    isMobileActive: true, insideModal: false, insideHorizontalScroller: false, insideRangeOrCanvas: false, touchCount: 1,
  }), true);
  assert.equal(Sw.canStartHorizontalSwipe({
    isMobileActive: false, insideModal: false, insideHorizontalScroller: false, insideRangeOrCanvas: false, touchCount: 1,
  }), false);
  assert.equal(Sw.canStartHorizontalSwipe({
    isMobileActive: true, insideModal: true, insideHorizontalScroller: false, insideRangeOrCanvas: false, touchCount: 1,
  }), false);
  assert.equal(Sw.canStartHorizontalSwipe({
    isMobileActive: true, insideModal: false, insideHorizontalScroller: true, insideRangeOrCanvas: false, touchCount: 1,
  }), false);
  assert.equal(Sw.canStartHorizontalSwipe({
    isMobileActive: true, insideModal: false, insideHorizontalScroller: false, insideRangeOrCanvas: true, touchCount: 1,
  }), false);
});

test('v2.1.8 mobile order offer uses top task number, detects Sber standard auto-offer, locks on accept, and applies addendums', async () => {
  const sberTask = {
    id: '1126-01',
    order_number: 1,
    customer: 'ПАО Сбербанк',
    contractor: 'СЗ Хомич А.И.',
    amount: 300000,
    inOrder: 46,
    rawData: {
      smrSpecification: [
        { name: 'Монтаж порта СКС', unit: 'порт', qty: 46, price: 2500, sum: 115000 },
        { name: 'Монтаж ТКШ', unit: 'шт', qty: 1, price: 15000, sum: 15000 },
      ],
      smrThirdParty: [],
      orderParams: { appendix_num: 2, order_num: 1, work_days: 5, payment_days: 15 },
    },
  };
  const customTask = {
    id: '1126-02',
    customer: 'АО «Московское протезно-ортопедическое предприятие»',
    contractor: 'ООО «МонтажСтрой»',
    rawData: {
      smrSpecification: [{ name: 'Монтаж СКС', unit: 'порт', qty: 10, price: 3000, sum: 30000 }],
      smrThirdParty: [{ name: 'Проезд / ГСМ', amount: 20000 }],
    },
  };

  const ctx = runScriptInSandbox('www/js/mobile-hub.js', {
    S: {
      user: { id: 17, role: 'contractor', fullName: 'Хомич А.И.' },
      tasks: [sberTask, customTask],
      contracts: [],
    },
    api: async () => ({ ok: true }),
    showToast() {},
  });

  // 1. Order number comes from top task.id, not fallback sub-order "1"
  assert.equal(ctx.getMobileOrderNumber(sberTask), '1126-01');

  // 2. Sber price-list auto-offer detection vs non-Sber / with third-party extras
  const sberEval = ctx.evaluateMobileOrderOffer(sberTask);
  assert.equal(sberEval.isSber, true);
  assert.equal(sberEval.isSberStandardAuto, true);
  assert.equal(sberEval.currentTotal, 130000);

  const customEval = ctx.evaluateMobileOrderOffer(customTask);
  assert.equal(customEval.isSber, false);
  assert.equal(customEval.isSberStandardAuto, false);
  assert.equal(customEval.currentTotal, 50000);

  // 3. Accept offer creates immutable stamp, sets accepted lock, and blocks duplicate re-accept
  const snap = ctx.acceptMobileOrderOffer('1126-01');
  assert.ok(snap, 'acceptMobileOrderOffer must return acceptance snapshot');
  assert.equal(snap.status, 'accepted');
  assert.equal(snap.mode, 'sber_auto_standard');
  assert.equal(snap.order_number, '1126-01');
  assert.match(snap.signature_code, /^ACPT-1126-01-[0-9A-F]{4}$/);
  assert.equal(ctx.isMobileOrderAccepted('1126-01'), true);

  // 4. Addendum changes terms only via DS and updates current total & work days
  const ds1 = ctx.submitMobileAddendum('1126-01', {
    reason: 'Доп. сварка оптики',
    delta_amount: 15000,
    new_work_days: 7,
    new_payment_days: 20,
  });
  assert.ok(ds1, 'submitMobileAddendum must return addendum entry');
  assert.equal(ds1.number, 1);
  assert.equal(ds1.previous_total, 130000);
  assert.equal(ds1.new_total, 145000);
  assert.match(ds1.signature_code, /^ACPT-DS-1126-01-1-[0-9A-F]{4}$/);

  const afterEval = ctx.evaluateMobileOrderOffer(sberTask);
  assert.equal(afterEval.isAccepted, true);
  assert.equal(afterEval.baseTotal, 130000);
  assert.equal(afterEval.currentTotal, 145000);
  assert.equal(afterEval.currentWorkDays, 7);
  assert.equal(afterEval.currentPaymentDays, 20);
  assert.equal(afterEval.addendums.length, 1);

  // 5. Verify subcontractWizard.js enforces mobile lock guards across all edit paths
  const wizSrc = fs.readFileSync(path.join(ROOT, 'www/js/subcontractWizard.js'), 'utf8');
  assert.match(wizSrc, /function isMobileOfferLocked\(/);
  assert.match(wizSrc, /function guardMobileOfferLocked\(/);
  assert.match(wizSrc, /smr-offer-accepted-banner/);
});
