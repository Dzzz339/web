// www/js/mobile-hub.js — Mobile v2: пульт объекта в 1 экран, шторки 1-тап действий,
// динамические чек-листы ФО по типу работ и сводка по этапам («Сводка»).
(function() {
  'use strict';

  var hubCache = {};
  window._mobHubCache = hubCache;

  var sheetState = {
    open: false,
    kind: null,
    taskId: null,
    kjFilter: 'all'
  };

  function hEsc(v) {
    if (typeof escHtml === 'function') return escHtml(v == null ? '' : String(v));
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function hMoney(n) {
    if (typeof fmtMoney === 'function') return fmtMoney(n);
    var num = Math.round(Number(n) || 0);
    return num.toLocaleString('ru-RU') + ' ₽';
  }

  function hShortMoney(n) {
    var num = Math.round(Number(n) || 0);
    if (Math.abs(num) >= 1000000) return (num / 1000000).toFixed(1).replace('.0', '') + 'M ₽';
    if (Math.abs(num) >= 10000) return Math.round(num / 1000) + 'к ₽';
    return num.toLocaleString('ru-RU') + ' ₽';
  }

  function hCan(action) {
    return (typeof window.mobileRoleCan === 'function') ? Boolean(window.mobileRoleCan(action)) : true;
  }

  function hIsWorker(user) {
    var u = user || (typeof S !== 'undefined' ? S.user : null);
    if (!u) return false;
    if (typeof isWorkerRole === 'function') return Boolean(isWorkerRole(u.role));
    var r = String(u.role || '').toLowerCase();
    return ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].indexOf(r) !== -1;
  }

  function hIcon(name, fallback) {
    return (typeof ICONS !== 'undefined' && ICONS[name]) ? ICONS[name] : (fallback || '');
  }

  function getTaskById(taskId) {
    if (typeof S === 'undefined' || !Array.isArray(S.tasks)) return null;
    for (var i = 0; i < S.tasks.length; i++) {
      if (String(S.tasks[i].id) === String(taskId)) return S.tasks[i];
    }
    return null;
  }

  // ─── 1. ДИНАМИЧЕСКИЕ ЧЕК-ЛИСТЫ ФО ПО ТИПУ РАБОТ ─────────────────────────────

  var PHOTO_TEMPLATES = {
    sks: {
      typeKey: 'sks',
      typeLabel: 'СКС / ЛВС',
      items: [
        { key: 'before',  label: '1. Общий вид зоны работ ДО монтажа' },
        { key: 'cabinet', label: '2. Телекоммуникационный шкаф / патч-панель' },
        { key: 'routes',  label: '3. Проложенные трассы / кабель-канал' },
        { key: 'outlets', label: '4. Розетки и маркировка портов крупным планом' },
        { key: 'after',   label: '5. Общий вид ПОСЛЕ монтажа (итог)' }
      ]
    },
    optics: {
      typeKey: 'optics',
      typeLabel: 'Оптика / ВОЛС',
      items: [
        { key: 'before', label: '1. Общий вид зоны работ ДО монтажа' },
        { key: 'cross',  label: '2. Оптический кросс / муфта' },
        { key: 'splice', label: '3. Сварка / гильзы / укладка волокон' },
        { key: 'otdr',   label: '4. Маркировка и замеры ВОЛС' },
        { key: 'after',  label: '5. Общий вид ПОСЛЕ монтажа (итог)' }
      ]
    },
    cctv: {
      typeKey: 'cctv',
      typeLabel: 'Видеонаблюдение',
      items: [
        { key: 'before', label: '1. Точка установки ДО монтажа' },
        { key: 'camera', label: '2. Камера и крепёж крупным планом' },
        { key: 'nvr',    label: '3. Коммутация / видеорегистратор' },
        { key: 'screen', label: '4. Картинка с монитора / угол обзора' },
        { key: 'after',  label: '5. Общий вид ПОСЛЕ монтажа (итог)' }
      ]
    },
    skud: {
      typeKey: 'skud',
      typeLabel: 'СКУД / ОПС',
      items: [
        { key: 'before', label: '1. Точка установки ДО монтажа' },
        { key: 'device', label: '2. Считыватель / замок / датчик' },
        { key: 'panel',  label: '3. Контроллер / шкаф / питание АКБ' },
        { key: 'test',   label: '4. Проверка срабатывания' },
        { key: 'after',  label: '5. Общий вид ПОСЛЕ монтажа (итог)' }
      ]
    },
    supply: {
      typeKey: 'supply',
      typeLabel: 'Поставка / Обследование',
      items: [
        { key: 'before', label: '1. Место работ / упаковка груза' },
        { key: 'serial', label: '2. Шильдики / серийные номера' },
        { key: 'after',  label: '3. Комплектность / итог приёмки' }
      ]
    }
  };

  window.getPhotoChecklistForTask = function(task) {
    var t = task || {};
    var hay = [
      t.workType, t.work_type, t.tipObj, t.tip_obj, t.title
    ].filter(Boolean).join(' ').toLowerCase();

    var key = 'sks';
    if (/оптик|волс|сварк|волокн|sfp|odf/.test(hay)) key = 'optics';
    else if (/видео|камер|свн|сот|cctv|регистратор/.test(hay)) key = 'cctv';
    else if (/скуд|опс|пожар|доступ|считыват|замок|турникет/.test(hay)) key = 'skud';
    else if (/поставк|обслед|аудит|сервис|доставк/.test(hay)) key = 'supply';

    var tpl = PHOTO_TEMPLATES[key];
    return {
      typeKey: tpl.typeKey,
      typeLabel: tpl.typeLabel,
      items: tpl.items.map(function(x) { return { key: x.key, label: x.label }; })
    };
  };

  window.computePhotoChecklistProgress = function(task, attachments) {
    var tpl = window.getPhotoChecklistForTask(task);
    var list = Array.isArray(attachments) ? attachments : [];
    var done = 0;
    var rows = tpl.items.map(function(fo) {
      var tag = '[ФО:' + fo.key + ']';
      var matched = list.filter(function(a) {
        return a && a.comment && String(a.comment).indexOf(tag) !== -1;
      });
      if (matched.length > 0) done++;
      return {
        key: fo.key,
        label: fo.label,
        done: matched.length > 0,
        count: matched.length,
        files: matched
      };
    });
    var total = rows.length || 1;
    var left = Math.max(0, total - done);
    var pct = Math.round((done / total) * 100);
    return {
      typeKey: tpl.typeKey,
      typeLabel: tpl.typeLabel,
      done: done,
      total: total,
      left: left,
      pct: pct,
      rows: rows
    };
  };

  // ─── 2. СВОДКА ПО ЭТАПАМ («СВОДКА» ВМЕСТО «ПУЛЬСА») ──────────────────────────

  window.computeDashboardStagesSummary = function(tasks) {
    var list = Array.isArray(tasks) ? tasks : [];
    var buckets = {
      pending: { key: 'pending', label: 'Новые / Распред.', color: '#64748B', bg: '#F1F5F9', count: 0, amount: 0, filter: { st: 'pending' } },
      smr:     { key: 'smr',     label: 'В монтаже',        color: '#EA580C', bg: '#FFF7ED', count: 0, amount: 0, filter: { st: 'progress' } },
      id:      { key: 'id',      label: 'СМР сдан / ИД',    color: '#2563EB', bg: '#EFF6FF', count: 0, amount: 0, filter: { st: 'progress' } },
      done:    { key: 'done',    label: 'Готово / Закрытие',color: '#16A34A', bg: '#F0FDF4', count: 0, amount: 0, filter: { st: 'done' } },
      paid:    { key: 'paid',    label: 'Оплачено',         color: '#0F766E', bg: '#F0FDFA', count: 0, amount: 0, filter: { st: 'paid' } }
    };

    var overdue = 0;
    var revenue = 0;
    var doneCount = 0;

    list.forEach(function(t) {
      if (!t) return;
      var st = String(t.status || 'pending').toLowerCase();
      var stg = Number(t.stageNum != null ? t.stageNum : (t.stage_num != null ? t.stage_num : 0));
      var amt = Number(t.amount) || 0;
      revenue += amt;
      if ((Number(t.overdueDays) || 0) > 0 && st !== 'done' && st !== 'paid' && st !== 'cancelled') {
        overdue++;
      }
      if (st === 'cancelled') return;
      if (st === 'paid') {
        buckets.paid.count++; buckets.paid.amount += amt; doneCount++;
      } else if (st === 'done') {
        buckets.done.count++; buckets.done.amount += amt; doneCount++;
      } else if (stg >= 2) {
        buckets.id.count++; buckets.id.amount += amt;
      } else if (st === 'progress' || (t.contractor && String(t.contractor).trim()) || stg === 1) {
        buckets.smr.count++; buckets.smr.amount += amt;
      } else {
        buckets.pending.count++; buckets.pending.amount += amt;
      }
    });

    var total = list.length || 1;
    var order = ['pending', 'smr', 'id', 'done', 'paid'];
    var stages = order.map(function(k) {
      var b = buckets[k];
      return {
        key: b.key,
        label: b.label,
        color: b.color,
        bg: b.bg,
        count: b.count,
        amount: b.amount,
        pct: Math.round((b.count / total) * 100),
        filter: b.filter
      };
    });

    return {
      total: list.length,
      overdue: overdue,
      revenue: revenue,
      doneCount: doneCount,
      stages: stages
    };
  };

  window.renderMobileDashboardV2 = function(stats) {
    var tasks = (typeof S !== 'undefined' && Array.isArray(S.tasks)) ? S.tasks : [];
    var sum = window.computeDashboardStagesSummary(tasks);
    var useLiveSum = sum.total > 0 && (!stats || !(Number(stats.total) > 0));
    var total = useLiveSum ? sum.total : ((stats && stats.total != null) ? Number(stats.total) : sum.total);
    var overdue = useLiveSum ? sum.overdue : ((stats && stats.overdue != null) ? Number(stats.overdue) : sum.overdue);
    var revenue = useLiveSum ? sum.revenue : ((stats && stats.revenue != null) ? Number(stats.revenue) : sum.revenue);
    var done = useLiveSum ? sum.doneCount : ((stats && stats.done != null) ? Number(stats.done) : sum.doneCount);
    var inWork = useLiveSum ? Math.max(0, sum.total - sum.doneCount) : ((stats && stats.pend != null) ? Number(stats.pend) : Math.max(0, total - done));
    var readyPct = total > 0 ? Math.round((done / total) * 100) : 0;

    var stagesHtml = sum.stages.map(function(s) {
      var filterJson = JSON.stringify(s.filter).replace(/"/g, '&quot;');
      return '<button type="button" class="mob-stage-tile" onclick="filterAndGoTasks(' + filterJson + ')">' +
        '<div class="mob-stage-top">' +
          '<span class="mob-stage-dot" style="background:' + s.color + '"></span>' +
          '<span class="mob-stage-name">' + hEsc(s.label) + '</span>' +
          '<span class="mob-stage-cnt" style="background:' + s.bg + ';color:' + s.color + '">' + s.count + '</span>' +
        '</div>' +
        '<div class="mob-stage-amt">' + hShortMoney(s.amount) + '</div>' +
        '<div class="mob-stage-bar"><span style="width:' + Math.max(s.count ? 8 : 0, s.pct) + '%;background:' + s.color + '"></span></div>' +
      '</button>';
    }).join('');

    var userRole = (typeof S !== 'undefined' && S.user && S.user.role) ? S.user.role : '';
    var quickDefs = [
      { page: 'contracts', icon: '📑', label: 'Договоры' },
      { page: 'sub_contracts', icon: '🤝', label: 'Субподряд' },
      { page: 'supply', icon: '⛓️', label: 'Цепи' },
      { page: 'dash-customers', icon: '🏛️', label: 'Заказчики' }
    ].filter(function(q) {
      return !userRole || typeof isPageAllowedForRole !== 'function' || isPageAllowedForRole(q.page, userRole);
    });
    var quickHtml = quickDefs.length
      ? '<div class="mob-dash-quick-grid" style="grid-template-columns:repeat(' + quickDefs.length + ',1fr)">' +
          quickDefs.map(function(q) {
            return '<button type="button" class="mob-dash-qbtn" onclick="go(\'' + q.page + '\')"><span>' + q.icon + '</span><b>' + q.label + '</b></button>';
          }).join('') +
        '</div>'
      : '';

    return '<section class="mob-dash-v2" id="mobDashV2">' +
      '<div class="mob-dash-hero-card">' +
        '<div class="mob-dash-hero-top">' +
          '<div>' +
            '<div class="mob-dash-hero-lbl">Портфель объектов</div>' +
            '<div class="mob-dash-hero-sum">' + hMoney(revenue) + '</div>' +
          '</div>' +
          '<button type="button" class="mob-dash-ovd-pill' + (overdue > 0 ? ' has-ovd' : '') + '" onclick="filterAndGoTasks({ovd:\'yes\'})">' +
            (overdue > 0 ? ('⚠ Просрочено: ' + overdue) : '✓ В графике') +
          '</button>' +
        '</div>' +
        '<div class="mob-dash-hero-kpis">' +
          '<button type="button" class="mob-dash-kpi" onclick="filterAndGoTasks({})"><span>Всего</span><b>' + total + '</b></button>' +
          '<button type="button" class="mob-dash-kpi" onclick="filterAndGoTasks({st:\'progress\'})"><span>В работе</span><b>' + inWork + '</b></button>' +
          '<button type="button" class="mob-dash-kpi" onclick="filterAndGoTasks({st:\'done\'})"><span>Готово</span><b>' + readyPct + '%</b></button>' +
        '</div>' +
      '</div>' +

      '<div class="mob-dash-sec-hdr">' +
        '<span>Сводка по этапам</span>' +
        '<button type="button" class="mob-dash-link" onclick="filterAndGoTasks({})">Все заявки →</button>' +
      '</div>' +
      '<div class="mob-dash-stages-grid" id="mobDashStagesGrid">' + stagesHtml + '</div>' +
      quickHtml +
    '</section>';
  };

  // ─── 3. КЭШ ДАННЫХ ПУЛЬТА И РАСЧЁТ ПЛИТОК КАРТОЧКИ ─────────────────────────

  window.getMobileHubCache = function(taskId) {
    return hubCache[String(taskId)] || {};
  };

  window.updateMobileHubCache = function(taskId, patch) {
    if (!taskId || !patch) return;
    var key = String(taskId);
    hubCache[key] = Object.assign({}, hubCache[key] || {}, patch);
    window.refreshMobileCardHub(key);
  };

  window.computeCardHubSummary = function(task, cache) {
    var t = task || {};
    var c = cache || {};

    var atts = Array.isArray(c.attachments) ? c.attachments
      : ((typeof window !== 'undefined' && window._curTaskPhotoAttachments && window._curTaskPhotoAttachments[t.id]) || []);
    var photo = window.computePhotoChecklistProgress(t, atts);

    var ports = Array.isArray(c.ports) ? c.ports : [];
    var kjMounted = 0;
    var kjTotalLen = 0;
    ports.forEach(function(p) {
      if (p && p.notes && String(p.notes).indexOf('confirmed') !== -1) kjMounted++;
      kjTotalLen += Number(p && p.cable_length) || 0;
    });
    if (!ports.length && t.fact != null && t.fact !== '') {
      kjMounted = Number(t.fact) || 0;
    }
    var kjPlan = Number(t.inOrder != null ? t.inOrder : t.ports) || ports.length;

    var materials = Array.isArray(c.materials) ? c.materials : [];
    var items = Array.isArray(c.items) ? c.items : [];
    var tmcCount = Math.max(materials.length, items.length);

    var tmcTotal = 0;
    if (c.tmcTotal != null) {
      tmcTotal = Number(c.tmcTotal) || 0;
    } else if (materials.length) {
      materials.forEach(function(m) {
        var qty = (m.fact_qty != null && m.fact_qty !== '') ? Number(m.fact_qty) : (Number(m.plan_qty) || 0);
        var price = Number(m.price || m.price_default || 0);
        tmcTotal += (m.total_price != null && m.fact_qty != null) ? Number(m.total_price) : (qty * price);
      });
    } else if (items.length) {
      items.forEach(function(it) {
        tmcTotal += Number(it.amount_contractor) || ((Number(it.quantity) || 0) * (Number(it.price_contractor || it.price || 0)));
      });
    } else {
      tmcTotal = Number(t.tmc) || 0;
    }

    var deliveryTotal = (c.deliveryTotal != null) ? (Number(c.deliveryTotal) || 0) : (Number(window._cardDeliveryCost) || 0);
    var tmcCustTotal = (c.tmcCustTotal != null) ? (Number(c.tmcCustTotal) || 0) : 0;
    if (!tmcCustTotal && items.length) {
      items.forEach(function(it) {
        tmcCustTotal += Number(it.amount_customer) || ((Number(it.quantity) || 0) * (Number(it.price_customer || 0)));
      });
    }
    var tmcMarginPct = tmcCustTotal > 0 ? Math.round(((tmcCustTotal - (tmcTotal + deliveryTotal)) / tmcCustTotal) * 100) : null;

    var shipments = Array.isArray(c.shipments) ? c.shipments : [];
    var shipmentsTotal = shipments.length;
    var shipmentsPending = shipments.filter(function(s) { return s && s.status === 'shipped'; }).length;
    var latestTtn = '';
    for (var si = 0; si < shipments.length; si++) {
      if (shipments[si] && shipments[si].waybill_number) {
        latestTtn = String(shipments[si].waybill_number);
        break;
      }
    }

    var docs = Array.isArray(c.documents) ? c.documents : [];
    var nonPhotoAtts = atts.filter(function(a) { return a && a.type !== 'photo_report'; });
    var docsCount = docs.length + nonPhotoAtts.length + (t.contract_id ? 1 : 0);

    var spec = (t.rawData && Array.isArray(t.rawData.smrSpecification)) ? t.rawData.smrSpecification : [];
    var tp = (t.rawData && Array.isArray(t.rawData.smrThirdParty)) ? t.rawData.smrThirdParty : [];
    var smrRowsCount = spec.length;
    var smrTotal = 0;
    if (c.smrTotal != null) {
      smrTotal = Number(c.smrTotal) || 0;
    } else {
      spec.forEach(function(row) {
        smrTotal += (Number(row.qty) || 0) * (Number(row.price) || 0);
      });
      tp.forEach(function(row) {
        if (row && row.payer_mode === 'through_contractor') smrTotal += Number(row.amount) || 0;
      });
    }

    var amount = Number(t.amount) || 0;
    if (typeof getTaskFinance === 'function') {
      var tf = getTaskFinance(t);
      if (tf && tf.total > 0) amount = tf.total;
    }
    var directTp = 0;
    tp.forEach(function(row) {
      if (row && row.payer_mode !== 'through_contractor') directTp += Number(row.amount) || 0;
    });
    var costTotal = smrTotal + tmcTotal + deliveryTotal + directTp;
    var margin = amount - costTotal;
    var marginPct = amount > 0 ? Math.round((margin / amount) * 100) : 0;

    var payments = Array.isArray(t._payments) ? t._payments
      : ((t.rawData && Array.isArray(t.rawData.subPayments)) ? t.rawData.subPayments : []);
    var paidSum = payments.reduce(function(acc, p) { return acc + (Number(p && p.amount) || 0); }, 0);
    var balanceLeft = Math.max(0, smrTotal - paidSum);

    return {
      photo: photo,
      ports: ports,
      kjMounted: kjMounted,
      kjPlan: kjPlan,
      kjTotalLen: Math.round(kjTotalLen * 10) / 10,
      materials: materials,
      items: items,
      tmcCount: tmcCount,
      tmcTotal: Math.round(tmcTotal),
      deliveryTotal: Math.round(deliveryTotal),
      tmcMarginPct: tmcMarginPct,
      shipments: shipments,
      shipmentsTotal: shipmentsTotal,
      shipmentsPending: shipmentsPending,
      latestTtn: latestTtn,
      documents: docs,
      attachments: atts,
      docsCount: docsCount,
      smrTotal: Math.round(smrTotal),
      smrRowsCount: smrRowsCount,
      amount: Math.round(amount),
      margin: Math.round(margin),
      marginPct: marginPct,
      paidSum: Math.round(paidSum),
      balanceLeft: Math.round(balanceLeft)
    };
  };

  // ─── 4. ПЛИТОЧНЫЙ ЭКРАН ОБЪЕКТА (1 ЭКРАН БЕЗ ПРОКРУТКИ) ──────────────────────

  window.renderMobileCardHub = function(t, ctx) {
    if (!t) return '';
    ctx = ctx || {};
    var isWorker = ctx.isWorker !== undefined ? ctx.isWorker : hIsWorker();
    var eid = String(t.id || '').replace(/'/g, "\\'");
    var cache = window.getMobileHubCache(t.id);
    var sum = window.computeCardHubSummary(t, cache);
    var effSt = ctx.effSt || (typeof resolveMobileTaskStatus === 'function' ? resolveMobileTaskStatus(t) : String(t.status || 'progress'));
    var fallbackStMap = { pending: 'Не распред.', progress: 'В работе', done: 'Готово', paid: 'Оплачен', cancelled: 'Отменен' };
    var stLbl = ctx.stLbl || (typeof getMobileStatusLabel === 'function' ? getMobileStatusLabel(effSt) : (fallbackStMap[effSt] || 'В работе'));
    var deadlineStr = ctx.deadlineStr || (t.deadline ? String(t.deadline).slice(0, 10).split('-').reverse().join('.') : '—');
    var hasOvd = Boolean(ctx.overdueBadge || (Number(t.overdueDays) || 0) > 0);
    var cleanPhone = ctx.cleanPhone || '';
    var canFinance = !isWorker && hCan('card_tab_finance');
    var canChangeSt = !isWorker && hCan('task_status_change');

    var statusHtml = canChangeSt
      ? '<button type="button" class="mob-hub-st-pill st-' + hEsc(effSt) + '" onclick="if(window.openMobileStatusPopover)window.openMobileStatusPopover(this, \'' + eid + '\')">' +
          '<span>' + hEsc(stLbl) + '</span><span>▾</span>' +
        '</button>'
      : '<span class="mob-hub-st-pill st-' + hEsc(effSt) + '">' + hEsc(stLbl) + '</span>';

    var hdrHtml = '<div class="mob-hub-hdr">' +
      '<div class="mob-hub-hdr-l">' +
        statusHtml +
        '<span class="mob-hub-dl' + (hasOvd ? ' is-ovd' : '') + '">' + hEsc(deadlineStr) + (hasOvd ? ' ⚠' : '') + '</span>' +
      '</div>' +
      '<div class="mob-hub-hdr-r">' +
        '<button type="button" class="mob-hub-ic" onclick="openQuickRouteMapModal(\'' + eid + '\')" title="Карта и маршрут">📍</button>' +
        (cleanPhone
          ? '<a class="mob-hub-ic" href="tel:' + hEsc(cleanPhone) + '" title="Позвонить">📞</a>'
          : '<button type="button" class="mob-hub-ic" onclick="setCardTab(\'chat\')" title="Чат">💬</button>') +
        '<button type="button" class="mob-hub-full-btn" onclick="window.toggleMobileCardFullMode(true)" title="Полная форма">⊞ Полная</button>' +
      '</div>' +
    '</div>' +
    '<div class="mob-hub-obj-strip">' +
      '<span class="mob-hub-addr">🏠 ' + hEsc(t.address || t.title || 'Адрес не указан') + '</span>' +
      '<span class="mob-hub-tag">' + hEsc(isWorker ? (sum.photo.typeLabel + ' · ' + sum.kjPlan + ' п.') : (t.customer || 'Объект')) + '</span>' +
    '</div>';

    var bodyHtml = '';
    if (isWorker) {
      var kjPct = sum.kjPlan > 0 ? Math.min(100, Math.round((sum.kjMounted / sum.kjPlan) * 100)) : 0;
      var shipBadge = sum.shipmentsPending > 0
        ? '<span class="mob-tile-badge is-warn">' + sum.shipmentsPending + ' ждёт</span>'
        : '<span class="mob-tile-chev">›</span>';
      var ctaReady = sum.photo.left === 0;

      bodyHtml = '<div class="mob-hub-grid">' +
        '<button type="button" class="mob-hub-tile' + (sum.photo.left > 0 ? ' is-alert' : '') + '" onclick="window.openMobileHubSheet(\'photo\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-orange">' + hIcon('camera', '📷') + '</span>' +
            '<span class="mob-tile-badge ' + (sum.photo.left > 0 ? 'is-orange' : 'is-green') + '">' + (sum.photo.left > 0 ? ('+' + sum.photo.left + ' фото') : 'Готово') + '</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">Фотоотчёт · ' + hEsc(sum.photo.typeLabel) + '</div>' +
          '<div class="mob-tile-val">' + sum.photo.done + ' / ' + sum.photo.total + '</div>' +
          '<div class="mob-tile-prog"><span style="width:' + sum.photo.pct + '%;background:' + (ctaReady ? '#16A34A' : '#F97316') + '"></span></div>' +
          '<div class="mob-tile-sub"><span>чек-лист</span><span>→</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'kj\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-blue">' + hIcon('tasks', '🔌') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">Кабельный ж-л</div>' +
          '<div class="mob-tile-val">' + sum.kjMounted + ' / ' + (sum.kjPlan || 0) + '</div>' +
          '<div class="mob-tile-prog"><span style="width:' + kjPct + '%;background:#2563EB"></span></div>' +
          '<div class="mob-tile-sub"><span>длины · порты</span><span>' + sum.kjTotalLen + ' м</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" onclick="window.openSchemeEditor(\'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-slate">' + hIcon('marches', '🗺️') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">Схема трасс</div>' +
          '<div class="mob-tile-val is-sm">План СКС</div>' +
          '<div class="mob-scheme-mini">' +
            '<svg width="100%" height="14" viewBox="0 0 120 14" fill="none">' +
              '<rect x="3" y="2" width="14" height="10" rx="2" stroke="#94A3B8" stroke-width="1.3"/>' +
              '<path d="M17 7 H56 L70 11 H106" stroke="#F97316" stroke-width="2" stroke-linecap="round"/>' +
              '<circle cx="109" cy="11" r="2.5" fill="#2563EB"/>' +
            '</svg>' +
          '</div>' +
          '<div class="mob-tile-sub"><span>рисовать трассы</span><span>→</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'tmc\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-green">' + hIcon('box', '📦') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">Сверка ТМЦ</div>' +
          '<div class="mob-tile-val">' + sum.tmcCount + ' поз.</div>' +
          '<div class="mob-tile-sub"><span>факт / ост.</span><span class="mob-tile-badge is-green">= План</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile' + (sum.shipmentsPending > 0 ? ' is-alert' : '') + '" onclick="window.openMobileHubSheet(\'shipments\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-amber">' + hIcon('truck', '🚚') + '</span>' +
            shipBadge +
          '</div>' +
          '<div class="mob-tile-lbl">Приёмка груза</div>' +
          '<div class="mob-tile-val">' + sum.shipmentsTotal + ' отгр.</div>' +
          '<div class="mob-tile-sub"><span>' + hEsc(sum.latestTtn ? ('ТТН ' + sum.latestTtn) : 'накладные') + '</span><span>→</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'docs\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-slate">' + hIcon('fileText', '📎') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">Документы</div>' +
          '<div class="mob-tile-val">' + sum.docsCount + ' шт.</div>' +
          '<div class="mob-tile-sub"><span>Заказ · ТЗ · М-2</span><span>PDF</span></div>' +
        '</button>' +
      '</div>' +
      '<button type="button" class="mob-hub-cta' + (ctaReady ? ' is-ready' : '') + '" onclick="' + (ctaReady ? ('window.submitSmr(\'' + eid + '\')') : ('window.openMobileHubSheet(\'photo\', \'' + eid + '\')')) + '">' +
        '<span>' + (ctaReady ? '✓ Завершить СМР' : '🔒 Завершить СМР') + '</span>' +
        '<span class="mob-hub-cta-tag">' + (ctaReady ? 'Сдать сейчас →' : ('доснять ' + sum.photo.left + ' фото')) + '</span>' +
      '</button>';
    } else {
      var balanceHtml = canFinance
        ? '<button type="button" class="mob-hub-balance" id="mobHubBalanceTile" data-card-tab="finance" onclick="window.openMobileHubSheet(\'balance\', \'' + eid + '\')">' +
            '<div class="mob-bal-top">' +
              '<div>' +
                '<div class="mob-bal-k">Вход (Заказчик)</div>' +
                '<div class="mob-bal-sum">' + hMoney(sum.amount) + '</div>' +
              '</div>' +
              '<div class="mob-bal-r">' +
                '<div class="mob-bal-k">Маржа объекта</div>' +
                '<div class="mob-bal-margin">' +
                  '<span>' + (sum.margin >= 0 ? '+' : '') + hMoney(sum.margin) + '</span>' +
                  '<span class="mob-bal-pct">' + (sum.marginPct >= 0 ? '+' : '') + sum.marginPct + '%</span>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="mob-bal-div"></div>' +
            '<div class="mob-bal-strip">' +
              '<div><span>СМР (' + sum.kjPlan + ' п.)</span><b>' + hShortMoney(sum.smrTotal) + '</b></div>' +
              '<div><span>ТМЦ + дост.</span><b>' + hShortMoney(sum.tmcTotal + sum.deliveryTotal) + '</b></div>' +
              '<div><span>Оплачено</span><b>' + hShortMoney(sum.paidSum) + '</b></div>' +
            '</div>' +
          '</button>'
        : '';

      var tmcBadge = (sum.tmcMarginPct !== null)
        ? '<span class="mob-tile-badge ' + (sum.tmcMarginPct < 0 ? 'is-red' : 'is-green') + '">' + (sum.tmcMarginPct >= 0 ? '+' : '') + sum.tmcMarginPct + '%</span>'
        : '<span class="mob-tile-chev">›</span>';

      var sixthTile = canFinance
        ? '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'payments\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-green">' + hIcon('calc', '💳') + '</span>' +
              '<span class="mob-tile-badge is-green">' + (sum.smrTotal > 0 ? Math.min(100, Math.round((sum.paidSum / sum.smrTotal) * 100)) + '%' : 'Счёт') + '</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Счета и оплаты</div>' +
            '<div class="mob-tile-val is-sm">' + hShortMoney(sum.paidSum) + ' / ' + hShortMoney(sum.smrTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>остаток ' + hShortMoney(sum.balanceLeft) + '</span><span>→</span></div>' +
          '</button>'
        : '<button type="button" class="mob-hub-tile" onclick="window.openSchemeEditor(\'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-slate">' + hIcon('marches', '🗺️') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Схема трасс</div>' +
            '<div class="mob-tile-val is-sm">План СКС</div>' +
            '<div class="mob-tile-sub"><span>рисовать трассы</span><span>→</span></div>' +
          '</button>';

      bodyHtml = balanceHtml +
        '<div class="mob-hub-grid">' +
          '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'smr\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-orange">' + hIcon('worker', '🛠️') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">СМР подрядчика</div>' +
            '<div class="mob-tile-val is-sm">' + hMoney(sum.smrTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>' + sum.kjPlan + ' п. · ' + sum.smrRowsCount + ' поз.</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'tmc\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-red">' + hIcon('box', '📦') + '</span>' +
              tmcBadge +
            '</div>' +
            '<div class="mob-tile-lbl">ТМЦ и доставка</div>' +
            '<div class="mob-tile-val is-sm">' + hMoney(sum.tmcTotal + sum.deliveryTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>' + sum.tmcCount + ' поз. · дост. ' + hShortMoney(sum.deliveryTotal) + '</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'shipments\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-amber">' + hIcon('truck', '🚚') + '</span>' +
              (sum.shipmentsPending > 0 ? '<span class="mob-tile-badge is-warn">' + sum.shipmentsPending + ' в пути</span>' : '<span class="mob-tile-chev">›</span>') +
            '</div>' +
            '<div class="mob-tile-lbl">Отгрузки</div>' +
            '<div class="mob-tile-val is-sm">' + sum.shipmentsTotal + ' шт.</div>' +
            '<div class="mob-tile-sub"><span>' + hEsc(sum.latestTtn ? ('ТТН ' + sum.latestTtn) : 'список') + '</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'docs\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-blue">' + hIcon('fileText', '📄') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Документы</div>' +
            '<div class="mob-tile-val is-sm">' + sum.docsCount + ' шт.</div>' +
            '<div class="mob-tile-sub"><span>Дог · Заказ · КС</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" onclick="window.openMobileHubSheet(\'photo\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-slate">' + hIcon('camera', '📷') + '</span>' +
              '<span class="mob-tile-badge is-blue">Поле</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">ФО · КЖ · Схема</div>' +
            '<div class="mob-tile-val is-sm">' + sum.photo.done + '/' + sum.photo.total + ' · ' + sum.kjMounted + '/' + sum.kjPlan + '</div>' +
            '<div class="mob-tile-sub"><span>' + hEsc(sum.photo.typeLabel) + '</span><span>→</span></div>' +
          '</button>' +

          sixthTile +
        '</div>';
    }

    return '<div class="mob-card-v2-hub" id="mobCardV2Hub" data-task-id="' + hEsc(t.id) + '">' +
      hdrHtml +
      '<div class="mob-hub-body">' + bodyHtml + '</div>' +
    '</div>';
  };

  window.refreshMobileCardHub = function(taskId) {
    if (typeof document === 'undefined') return;
    var el = document.getElementById('mobCardV2Hub');
    if (!el) return;
    if (taskId && String(el.getAttribute('data-task-id')) !== String(taskId)) return;
    var t = getTaskById(taskId || el.getAttribute('data-task-id'));
    if (!t) return;
    var tmp = document.createElement('div');
    tmp.innerHTML = window.renderMobileCardHub(t);
    var nextEl = tmp.firstElementChild;
    if (nextEl && el.parentNode) el.parentNode.replaceChild(nextEl, el);
  };

  window.toggleMobileCardFullMode = function(forceVal, targetTab) {
    if (typeof S === 'undefined') return;
    var next = (forceVal !== undefined) ? Boolean(forceVal) : !Boolean(S.mobCardFullMode);
    S.mobCardFullMode = next;
    if (typeof document !== 'undefined' && document.body) {
      var curTab = S.cardTab || 'main';
      document.body.classList.toggle('mob-v2-full-mode', next);
      document.body.classList.toggle('mob-v2-hub-mode', S.page === 'card' && curTab === 'main' && !next);
    }
    if (targetTab && typeof window.setCardTab === 'function') {
      window.setCardTab(targetTab);
    }
  };

  // ─── 5. ШТОРКИ ДЕЙСТВИЙ В 1 ТАП ────────────────────────────────────────────

  function ensureSheetOverlay() {
    var ov = document.getElementById('mobV2SheetOverlay');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'mobV2SheetOverlay';
      ov.className = 'mob-v2-sheet-overlay';
      ov.addEventListener('click', function(e) {
        if (e.target === ov) window.closeMobileHubSheet();
      });
      document.body.appendChild(ov);
    }
    return ov;
  }

  window.closeMobileHubSheet = function() {
    sheetState.open = false;
    sheetState.kind = null;
    var ov = document.getElementById('mobV2SheetOverlay');
    if (ov) {
      ov.classList.remove('is-open');
      setTimeout(function() {
        if (!sheetState.open && ov.parentNode) ov.style.display = 'none';
      }, 200);
    }
  };

  window.openMobileHubSheet = function(kind, taskId) {
    var id = taskId || (typeof S !== 'undefined' && S.cardId) || sheetState.taskId;
    sheetState.open = true;
    sheetState.kind = kind;
    sheetState.taskId = id;
    renderSheetContent();
    var ov = ensureSheetOverlay();
    ov.style.display = 'flex';
    requestAnimationFrame(function() {
      ov.classList.add('is-open');
    });
  };

  function jumpToFullTab(tabName) {
    window.closeMobileHubSheet();
    window.toggleMobileCardFullMode(true, tabName);
  }
  window._mobHubJumpTab = jumpToFullTab;

  window._mobHubSetKjFilter = function(flt) {
    sheetState.kjFilter = flt;
    renderSheetContent();
  };

  window._mobHubSavePortField = function(portId, taskId, field, value) {
    if (typeof savePortField === 'function') {
      savePortField(portId, taskId, field, value);
    }
    var c = window.getMobileHubCache(taskId);
    if (Array.isArray(c.ports)) {
      c.ports.forEach(function(p) {
        if (String(p.id) === String(portId)) {
          if (field === 'cableLength') p.cable_length = (value === '' ? null : Number(value));
          if (field === 'notes') p.notes = value;
        }
      });
      window.updateMobileHubCache(taskId, { ports: c.ports });
      var t = getTaskById(taskId);
      if (t) {
        var s = window.computeCardHubSummary(t, window.getMobileHubCache(taskId));
        var btn = document.getElementById('mobSheetKjBuildBtn');
        if (btn) btn.textContent = 'Сформировать КЖ · ' + s.kjTotalLen + ' м';
      }
    }
  };

  window._mobHubTogglePort = function(portId, taskId) {
    var c = window.getMobileHubCache(taskId);
    var cur = '';
    if (Array.isArray(c.ports)) {
      var found = c.ports.find(function(p) { return String(p.id) === String(portId); });
      if (found) cur = (found.notes && found.notes.indexOf('confirmed') !== -1) ? '' : 'confirmed';
    }
    window._mobHubSavePortField(portId, taskId, 'notes', cur);
    var rowCb = document.querySelector('#portsTableBody tr[data-port-id="' + portId + '"] .port-mounted-checkbox');
    if (rowCb) rowCb.checked = (cur === 'confirmed');
    renderSheetContent();
  };

  window._mobHubUploadFo = function(input, taskId) {
    var files = input && input.files;
    if (!files || !files.length) return;
    var foKey = input.getAttribute('data-fo-key') || '';
    var foLabel = input.getAttribute('data-fo-label') || '';
    var commentStr = foKey ? ('[ФО:' + foKey + '] ' + foLabel) : foLabel;
    if (typeof uploadAttachments === 'function') {
      uploadAttachments(taskId, 'photo_report', files, commentStr).then(function() {
        if (typeof showToast === 'function') showToast('✓ Фото по пункту ФО загружено', 'success');
        if (typeof refreshAttachmentsList === 'function') refreshAttachmentsList(taskId);
        setTimeout(renderSheetContent, 200);
      }).catch(function(err) {
        if (typeof showToast === 'function') showToast('Ошибка загрузки: ' + ((err && err.message) || err), 'error');
      });
    }
  };

  window._mobHubFillTmcPlan = function(taskId) {
    var c = window.getMobileHubCache(taskId);
    var mats = Array.isArray(c.materials) ? c.materials : [];
    mats.forEach(function(m, idx) {
      var rk = m.id || m.material_id || ('row_' + idx);
      var planVal = m.plan_qty != null ? m.plan_qty : (m.quantity != null ? m.quantity : 0);
      m.fact_qty = planVal;
      var sheetInp = document.getElementById('mob_sheet_tmc_' + rk);
      if (sheetInp) sheetInp.value = planVal;
      var domInp = document.getElementById('fact_mat_' + rk);
      if (domInp) domInp.value = planVal;
    });
    window.updateMobileHubCache(taskId, { materials: mats });
    if (typeof showToast === 'function') showToast('Факт заполнен по плану', 'info');
  };

  window._mobHubSaveTmcFact = function(taskId) {
    var c = window.getMobileHubCache(taskId);
    var mats = Array.isArray(c.materials) ? c.materials : [];
    mats.forEach(function(m, idx) {
      var rk = m.id || m.material_id || ('row_' + idx);
      var sheetInp = document.getElementById('mob_sheet_tmc_' + rk);
      var domInp = document.getElementById('fact_mat_' + rk);
      if (sheetInp && domInp) domInp.value = sheetInp.value;
    });
    if (typeof window.saveTaskMaterialsFact === 'function') {
      Promise.resolve(window.saveTaskMaterialsFact(taskId)).then(function() {
        if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
        window.closeMobileHubSheet();
      });
    }
  };

  function renderSheetContent() {
    var ov = ensureSheetOverlay();
    var kind = sheetState.kind;
    var taskId = sheetState.taskId;
    var t = getTaskById(taskId) || {};
    var eid = String(t.id || taskId || '').replace(/'/g, "\\'");
    var isWorker = hIsWorker();
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(t.id || taskId));

    var title = 'Раздел';
    var badge = '';
    var badgeCls = 'is-slate';
    var body = '';

    if (kind === 'photo') {
      title = 'Фотоотчёт';
      badge = sum.photo.done + ' / ' + sum.photo.total;
      badgeCls = sum.photo.left > 0 ? 'is-orange' : 'is-green';
      body = '<div class="mob-sh-prog-box">' +
          '<div class="mob-sh-prog-top"><span>' + hEsc(sum.photo.typeLabel) + '</span><span>' + sum.photo.pct + '%' + (sum.photo.left ? (' · осталось ' + sum.photo.left) : ' · готово') + '</span></div>' +
          '<div class="mob-sh-prog-track"><span style="width:' + sum.photo.pct + '%;background:' + (sum.photo.left ? '#F97316' : '#16A34A') + '"></span></div>' +
        '</div>' +
        sum.photo.rows.map(function(r) {
          var firstAtt = r.files[0] || null;
          var thumbUrl = (firstAtt && firstAtt.id)
            ? ((typeof window.withAuthToken === 'function') ? window.withAuthToken('/api/attachments/' + Number(firstAtt.id)) : ('/api/attachments/' + Number(firstAtt.id)))
            : '';
          return '<div class="mob-sh-fo-row' + (r.done ? '' : ' is-pending') + '">' +
            '<div class="mob-sh-fo-l">' +
              '<span class="mob-sh-fo-chk' + (r.done ? ' is-ok' : '') + '">' + (r.done ? '✓' : '!') + '</span>' +
              '<div class="mob-sh-fo-txt"><b>' + hEsc(r.label) + '</b><span>' + (r.done ? (r.count + ' фото загружено') : 'обязательный кадр') + '</span></div>' +
            '</div>' +
            '<div class="mob-sh-fo-r">' +
              (thumbUrl ? '<img src="' + hEsc(thumbUrl) + '" class="mob-sh-thumb" alt="" onerror="this.style.display=\'none\'">' : '') +
              '<label class="mob-sh-ic-btn" title="Файл">📁<input type="file" multiple accept="image/*" style="display:none" data-fo-key="' + hEsc(r.key) + '" data-fo-label="' + hEsc(r.label) + '" onchange="window._mobHubUploadFo(this,\'' + eid + '\')"></label>' +
              '<label class="mob-sh-cam-btn">📷 Снять<input type="file" accept="image/*" capture="environment" style="display:none" data-fo-key="' + hEsc(r.key) + '" data-fo-label="' + hEsc(r.label) + '" onchange="window._mobHubUploadFo(this,\'' + eid + '\')"></label>' +
            '</div>' +
          '</div>';
        }).join('') +
        '<div class="mob-sh-foot-actions">' +
          '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'items\')">Полная вкладка ФО / СМР →</button>' +
        '</div>';
    } else if (kind === 'kj') {
      title = 'Кабельный ж-л';
      badge = sum.kjMounted + ' / ' + sum.kjPlan + ' п.';
      badgeCls = 'is-blue';
      var filtered = sum.ports.filter(function(p) {
        if (sheetState.kjFilter !== 'pending') return true;
        var hasLen = Number(p.cable_length) > 0;
        var isConf = p.notes && String(p.notes).indexOf('confirmed') !== -1;
        return !hasLen || !isConf;
      });
      var canKjEdit = hCan('smr_field_work');
      var portsHtml = filtered.length ? filtered.map(function(p, idx) {
        var isConf = Boolean(p.notes && String(p.notes).indexOf('confirmed') !== -1);
        var lenVal = (p.cable_length != null && p.cable_length !== '') ? p.cable_length : '';
        var titleStr = [p.cabinet, p.patch_panel, p.outlet_marking || p.marking || p.room].filter(Boolean).join(' · ') || ('Порт ' + (idx + 1));
        var subStr = [p.cable_mark || 'UTP', p.floor ? ('эт. ' + p.floor) : ''].filter(Boolean).join(' · ');
        return '<div class="mob-sh-kj-row">' +
          '<span class="mob-sh-kj-num">' + hEsc(p.port_number || String(idx + 1)) + '</span>' +
          '<div class="mob-sh-kj-info"><b>' + hEsc(titleStr) + '</b><span>' + hEsc(subStr) + '</span></div>' +
          '<input type="number" class="mob-sh-len-inp" ' + (canKjEdit ? '' : 'disabled ') + 'value="' + hEsc(lenVal) + '" placeholder="__" oninput="window._mobHubSavePortField(' + p.id + ',\'' + eid + '\',\'cableLength\',this.value)" />' +
          '<button type="button" class="mob-sh-kj-tog' + (isConf ? ' is-done' : '') + '" ' + (canKjEdit ? '' : 'disabled ') + 'onclick="window._mobHubTogglePort(' + p.id + ',\'' + eid + '\')">' + (isConf ? '✓' : 'Смонт.') + '</button>' +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Нет строк КЖ по фильтру</div>';

      body = '<div class="mob-sh-chips-row">' +
          '<div class="mob-sh-chips">' +
            '<button type="button" class="mob-sh-chip' + (sheetState.kjFilter === 'all' ? ' active' : '') + '" onclick="window._mobHubSetKjFilter(\'all\')">Все (' + sum.ports.length + ')</button>' +
            '<button type="button" class="mob-sh-chip' + (sheetState.kjFilter === 'pending' ? ' active' : '') + '" onclick="window._mobHubSetKjFilter(\'pending\')">Незаполн.</button>' +
          '</div>' +
          '<button type="button" class="mob-sh-chip is-blue" onclick="if(typeof addPortRow===\'function\')addPortRow(\'' + eid + '\').then(function(){setTimeout(renderSheetContent,250);})">+ Порт</button>' +
        '</div>' +
        portsHtml +
        '<button type="button" class="mob-sh-scheme-row" onclick="window.closeMobileHubSheet(); window.openSchemeEditor(\'' + eid + '\')">' +
          '<span>🗺️ Схема трасс на объекте</span><span>Открыть →</span>' +
        '</button>' +
        '<div class="mob-sh-foot-actions">' +
          '<button type="button" class="mob-sh-pri-btn" id="mobSheetKjBuildBtn" onclick="window._mobHubJumpTab(\'items\')">Полный КЖ / Таблица · ' + sum.kjTotalLen + ' м</button>' +
        '</div>';
    } else if (kind === 'tmc') {
      title = 'ТМЦ и сверка';
      badge = sum.tmcCount + ' поз.';
      badgeCls = 'is-green';
      var listTmc = sum.materials.length ? sum.materials : sum.items;
      var canFact = hCan('tmc_fact_edit');
      var tmcRowsHtml = listTmc.length ? listTmc.map(function(m, idx) {
        var rk = m.id || m.material_id || ('row_' + idx);
        var nm = m.name || m.work_type || 'Материал';
        var unit = m.unit || 'шт';
        var plan = (m.plan_qty != null ? m.plan_qty : (m.quantity != null ? m.quantity : '—'));
        var fact = (m.fact_qty != null ? m.fact_qty : '');
        return '<div class="mob-sh-kj-row">' +
          '<div class="mob-sh-kj-info"><b>' + hEsc(nm) + '</b><span>План: ' + hEsc(plan) + ' ' + hEsc(unit) + '</span></div>' +
          (sum.materials.length
            ? '<input type="number" id="mob_sheet_tmc_' + hEsc(rk) + '" class="mob-sh-len-inp" ' + (canFact ? '' : 'disabled ') + 'value="' + hEsc(fact) + '" placeholder="Факт" />'
            : '<span class="mob-sh-meta-val">' + hMoney(m.amount_contractor || 0) + '</span>') +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Спецификация материалов пока пуста</div>';

      body = '<div class="mob-sh-top-bar">' +
          '<span>Итого: <b>' + hMoney(sum.tmcTotal + sum.deliveryTotal) + '</b></span>' +
          (canFact && sum.materials.length ? '<button type="button" class="mob-sh-chip is-green" onclick="window._mobHubFillTmcPlan(\'' + eid + '\')">= План</button>' : '') +
        '</div>' +
        tmcRowsHtml +
        '<div class="mob-sh-foot-actions">' +
          (canFact && sum.materials.length ? '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubSaveTmcFact(\'' + eid + '\')">Сохранить факт ТМЦ</button>' : '') +
          '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'supply\')">Excel / По типовику / Полная спека →</button>' +
        '</div>';
    } else if (kind === 'shipments') {
      title = 'Отгрузки';
      badge = sum.shipmentsTotal + ' шт.';
      badgeCls = sum.shipmentsPending > 0 ? 'is-orange' : 'is-green';
      var canAccept = hCan('shipments_accept');
      var canEditShip = !isWorker && hCan('shipments_edit');
      var shipsHtml = sum.shipments.length ? sum.shipments.map(function(s) {
        var stText = s.status === 'accepted' ? '✓ Принята' : (s.status === 'shipped' ? 'В пути' : (s.status || 'Черновик'));
        var isWait = s.status === 'shipped';
        var dt = s.shipment_date ? String(s.shipment_date).slice(0, 10).split('-').reverse().join('.') : '—';
        return '<div class="mob-sh-card' + (isWait ? ' is-pending' : '') + '">' +
          '<div class="mob-sh-card-top"><b>' + hEsc(s.shipment_number || ('#' + s.id)) + '</b><span class="mob-tile-badge ' + (isWait ? 'is-warn' : 'is-green') + '">' + hEsc(stText) + '</span></div>' +
          '<div class="mob-sh-card-sub">ТТН ' + hEsc(s.waybill_number || '—') + ' · ' + hEsc(dt) + (s.carrier ? (' · ' + hEsc(s.carrier)) : '') + '</div>' +
          '<div class="mob-sh-card-btns">' +
            '<button type="button" class="mob-sh-chip" onclick="window.closeMobileHubSheet(); if(window.openViewShipmentModal)window.openViewShipmentModal(\'' + eid + '\',' + Number(s.id) + ',false)">👁️ Открыть</button>' +
            (isWait && canAccept ? '<button type="button" class="mob-sh-chip is-green" onclick="window.closeMobileHubSheet(); if(window.openViewShipmentModal)window.openViewShipmentModal(\'' + eid + '\',' + Number(s.id) + ',true)">✍️ Принять</button>' : '') +
          '</div>' +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Отгрузки пока не формировались</div>';

      body = shipsHtml +
        '<div class="mob-sh-foot-actions">' +
          (canEditShip ? '<button type="button" class="mob-sh-pri-btn" onclick="window.closeMobileHubSheet(); if(window.openCreateShipmentModal)window.openCreateShipmentModal(\'' + eid + '\')">+ Новая отгрузка</button>' : '') +
          '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'items\')">Все отгрузки в карточке →</button>' +
        '</div>';
    } else if (kind === 'docs') {
      title = 'Документы';
      badge = sum.docsCount + ' шт.';
      badgeCls = 'is-slate';
      var docRows = [];
      if (!isWorker && t.contract_id) {
        docRows.push({
          ext: 'ДОГ',
          cls: 'is-slate',
          name: 'Ген. договор #' + t.contract_id,
          meta: t.customer || 'Контракт с заказчиком',
          onOpen: 'window.closeMobileHubSheet(); if(typeof openContractModal===\'function\')openContractModal(' + Number(t.contract_id) + ');'
        });
      }
      sum.documents.forEach(function(d) {
        docRows.push({
          ext: 'А4',
          cls: 'is-blue',
          name: d.title || d.doc_type || ('Документ #' + d.id),
          meta: d.doc_date ? String(d.doc_date).slice(0, 10) : 'сформирован',
          onOpen: 'window.closeMobileHubSheet(); if(window.openDocumentEditor)window.openDocumentEditor({ documentId:' + Number(d.id) + ', taskId:\'' + eid + '\' });'
        });
      });
      sum.attachments.forEach(function(a) {
        if (!a || a.type === 'photo_report') return;
        var nm = (typeof fixMojibake === 'function' ? fixMojibake(a.original_name) : a.original_name) || 'Файл';
        docRows.push({
          ext: a.type === 'scheme' ? 'СХМ' : 'PDF',
          cls: a.type === 'scheme' ? 'is-blue' : 'is-red',
          name: nm,
          meta: a.size_bytes ? (Math.round(a.size_bytes / 1024) + ' КБ') : (a.type || 'вложение'),
          onOpen: 'if(typeof openAttachment===\'function\')openAttachment(' + Number(a.id) + ',' + Boolean(a.from_contract) + ',' + (a.contract_id || 'null') + ',\'' + String(nm).replace(/'/g, "\\'") + '\');'
        });
      });
      var docsHtml = docRows.length ? docRows.map(function(d) {
        return '<button type="button" class="mob-sh-doc-row" onclick="' + d.onOpen + '">' +
          '<span class="mob-sh-ext ' + d.cls + '">' + hEsc(d.ext) + '</span>' +
          '<div class="mob-sh-doc-info"><b>' + hEsc(d.name) + '</b><span>' + hEsc(d.meta) + '</span></div>' +
          '<span class="mob-sh-doc-go">👁️</span>' +
        '</button>';
      }).join('') : '<div class="mob-sh-empty">Нет прикреплённых документов</div>';

      body = docsHtml +
        '<div class="mob-sh-foot-actions">' +
          (hCan('docs_generate') ? '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'files\')">+ Заказ-наряд / Письмо / Все файлы</button>' : '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'files\')">Открыть раздел Документы →</button>') +
        '</div>';
    } else if (kind === 'smr') {
      title = 'СМР подрядчика';
      badge = hMoney(sum.smrTotal);
      badgeCls = 'is-orange';
      var spec = (t.rawData && Array.isArray(t.rawData.smrSpecification)) ? t.rawData.smrSpecification : [];
      var specHtml = spec.length ? spec.map(function(row, idx) {
        var rowSum = (Number(row.qty) || 0) * (Number(row.price) || 0);
        return '<div class="mob-sh-kj-row">' +
          '<span class="mob-sh-kj-num">' + (idx + 1) + '</span>' +
          '<div class="mob-sh-kj-info"><b>' + hEsc(row.name || 'Работа СМР') + '</b><span>' + hEsc(row.qty || 0) + ' ' + hEsc(row.unit || 'шт') + ' × ' + hMoney(row.price || 0) + '</span></div>' +
          '<b class="mob-sh-meta-val">' + hMoney(rowSum) + '</b>' +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Калькуляция СМР пока не заполнена</div>';

      body = specHtml +
        '<div class="mob-sh-foot-actions">' +
          '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'items\')">⚙️ Полный калькулятор / Разделить</button>' +
        '</div>';
    } else if (kind === 'balance' || kind === 'payments') {
      title = kind === 'balance' ? 'Финансовый баланс' : 'Счета и оплаты';
      badge = (sum.margin >= 0 ? '+' : '') + hMoney(sum.margin);
      badgeCls = sum.margin >= 0 ? 'is-green' : 'is-red';
      body = '<div class="mob-sh-card">' +
          '<div class="mob-sh-kv"><span>Вход (Заказчик)</span><b>' + hMoney(sum.amount) + '</b></div>' +
          '<div class="mob-sh-kv"><span>СМР подрядчика</span><b>− ' + hMoney(sum.smrTotal) + '</b></div>' +
          '<div class="mob-sh-kv"><span>ТМЦ + доставка</span><b>− ' + hMoney(sum.tmcTotal + sum.deliveryTotal) + '</b></div>' +
          '<div class="mob-sh-div"></div>' +
          '<div class="mob-sh-kv is-total"><span>Маржа</span><b style="color:' + (sum.margin >= 0 ? '#16A34A' : '#DC2626') + '">' + (sum.margin >= 0 ? '+' : '') + hMoney(sum.margin) + ' (' + sum.marginPct + '%)</b></div>' +
        '</div>' +
        '<div class="mob-sh-card">' +
          '<div class="mob-sh-kv"><span>Выплачено по СМР</span><b style="color:#16A34A">' + hMoney(sum.paidSum) + '</b></div>' +
          '<div class="mob-sh-kv"><span>Остаток к оплате</span><b style="color:#EA580C">' + hMoney(sum.balanceLeft) + '</b></div>' +
        '</div>' +
        '<div class="mob-sh-foot-actions">' +
          '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'finance\')">📊 Полная вкладка Экономика</button>' +
        '</div>';
    }

    ov.innerHTML = '<div class="mob-v2-sheet">' +
      '<div class="mob-sh-handle"><span></span></div>' +
      '<div class="mob-sh-hdr">' +
        '<div class="mob-sh-title"><h3>' + hEsc(title) + '</h3><span class="mob-tile-badge ' + badgeCls + '">' + hEsc(badge) + '</span></div>' +
        '<button type="button" class="mob-sh-close" onclick="window.closeMobileHubSheet()">✕</button>' +
      '</div>' +
      '<div class="mob-sh-body">' + body + '</div>' +
    '</div>';
  }
})();
