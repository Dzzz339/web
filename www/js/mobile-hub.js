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

  function hIc(name, cls) {
    if (typeof window !== 'undefined' && typeof window.uiIcon === 'function') {
      return window.uiIcon(name, cls);
    }
    var svg = hIcon(name, '');
    return svg ? ('<span class="se-ic' + (cls ? (' ' + cls) : '') + '" aria-hidden="true">' + svg + '</span>') : '';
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
      id:      { key: 'id',      label: 'СМР сдан / ИД',    color: '#C2571A', bg: '#FFF3EB', count: 0, amount: 0, filter: { st: 'progress' } },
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
      { page: 'contracts', icon: hIc('document', 'se-ic-xl'), label: 'Договоры' },
      { page: 'sub_contracts', icon: hIc('handshake', 'se-ic-xl'), label: 'Субподряд' },
      { page: 'supply', icon: hIc('chain', 'se-ic-xl'), label: 'Цепи' },
      { page: 'dash-customers', icon: hIc('bank', 'se-ic-xl'), label: 'Заказчики' }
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
            (overdue > 0 ? (hIc('alert', 'se-ic-xs') + ' Просрочено: ' + overdue) : (hIc('checkCircle', 'se-ic-xs') + ' В графике')) +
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

    var isWorkerUser = hIsWorker();
    var subsList = Array.isArray(c.subcontracts) ? c.subcontracts
      : ((typeof window !== 'undefined' && Array.isArray(window._curCardSubcontracts)) ? window._curCardSubcontracts : []);
    var curSub = subsList.find(function(s) { return s && String(s.task_id) === String(t.id); }) || subsList[0] || null;
    var calcDet = (curSub && curSub.calculation_details && typeof curSub.calculation_details === 'object') ? curSub.calculation_details : {};
    var orderLines = (Array.isArray(calcDet.lines) && calcDet.lines.length) ? calcDet.lines : spec;
    var orderThirdPartyAll = (Array.isArray(calcDet.third_party_lines) && calcDet.third_party_lines.length) ? calcDet.third_party_lines : tp;
    var orderThirdParty = isWorkerUser
      ? orderThirdPartyAll.filter(function(row) {
          return row && row.payer_mode !== 'direct_third_party' && row.payment_type !== 'direct';
        })
      : orderThirdPartyAll;
    var orderParams = (calcDet.order_params && typeof calcDet.order_params === 'object')
      ? calcDet.order_params
      : ((t.rawData && t.rawData.orderParams) || (t.raw_data && t.raw_data.orderParams) || {});
    var orderDistanceKm = Number((curSub && curSub.distance_km) || t.realDistanceKm || t.real_distance_km || 0) || 0;

    var roadRx = /проезд|выезд|дорог|гсм|бензин|удален|удалён|километр|пробег|travel/i;
    var orderRoadSum = 0;
    var orderWorksSum = 0;
    orderLines.forEach(function(row) {
      if (!row) return;
      var lineAmt = Number(row.sum != null ? row.sum : ((Number(row.qty) || 0) * (Number(row.price) || 0))) || 0;
      if (roadRx.test(String(row.name || ''))) orderRoadSum += lineAmt;
      else orderWorksSum += lineAmt;
    });
    var orderExtrasSum = 0;
    orderThirdParty.forEach(function(row) {
      if (!row) return;
      var rowAmt = Number(row.amount) || 0;
      if (roadRx.test(String(row.name || ''))) orderRoadSum += rowAmt;
      else orderExtrasSum += rowAmt;
    });
    if (!isWorkerUser && !orderRoadSum && Number(t.distanceKm) > 0) {
      orderRoadSum = Number(t.distanceKm) || 0;
    }
    var orderTotalRaw = Number(curSub && curSub.price_agreed) || (orderWorksSum + orderRoadSum + orderExtrasSum) || smrTotal;
    var orderDoc = docs.find(function(d) {
      return d && (d.doc_type === 'order_subcontract' || d.doc_type === 'subcontract_agreement' || d.doc_type === 'access_order');
    }) || null;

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
      balanceLeft: Math.round(balanceLeft),
      subcontract: curSub,
      orderLines: orderLines,
      orderThirdParty: orderThirdParty,
      orderParams: orderParams,
      orderDistanceKm: orderDistanceKm,
      orderRoadSum: Math.round(orderRoadSum),
      orderExtrasSum: Math.round(orderExtrasSum),
      orderWorksSum: Math.round(orderWorksSum),
      orderTotal: Math.round(orderTotalRaw),
      orderDoc: orderDoc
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
    var offerEval = window.evaluateMobileOrderOffer(t, sum);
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

    var hdrRightBtns = isWorker
      ? '<button type="button" class="mob-hub-doc-btn" onclick="window.openMobileOrderDocument(\'' + eid + '\')" title="Заявка-оферта (документ)">' + hIc('document', 'se-ic-xs') + '<span>Заявка</span></button>'
      : ('<button type="button" class="mob-hub-ic mob-hub-doc-ic" onclick="window.openMobileOrderDocument(\'' + eid + '\')" title="Заявка-оферта (документ)">' + hIc('document', 'se-ic-sm') + '</button>' +
         '<button type="button" class="mob-hub-full-btn" onclick="window.toggleMobileCardFullMode(true)" title="Полная форма">⊞ Полная</button>');

    var hdrHtml = '<div class="mob-hub-hdr">' +
      '<div class="mob-hub-hdr-l">' +
        statusHtml +
        '<span class="mob-hub-dl' + (hasOvd ? ' is-ovd' : '') + '">' + hEsc(deadlineStr) + (hasOvd ? (' ' + hIc('alert', 'se-ic-xs')) : '') + '</span>' +
      '</div>' +
      '<div class="mob-hub-hdr-r">' +
        '<button type="button" class="mob-hub-ic" onclick="openQuickRouteMapModal(\'' + eid + '\')" title="Карта и маршрут">' + hIc('mapPin', 'se-ic-sm') + '</button>' +
        (cleanPhone
          ? '<a class="mob-hub-ic" href="tel:' + hEsc(cleanPhone) + '" title="Позвонить">' + hIc('phone', 'se-ic-sm') + '</a>'
          : '<button type="button" class="mob-hub-ic" onclick="setCardTab(\'chat\')" title="Чат">' + hIc('chat', 'se-ic-sm') + '</button>') +
        hdrRightBtns +
      '</div>' +
    '</div>' +
    '<div class="mob-hub-obj-strip">' +
      '<span class="mob-hub-addr">' + hIc('home', 'se-ic-xs') + hEsc(t.address || t.title || 'Адрес не указан') + '</span>' +
      '<span class="mob-hub-tag">' + hEsc(isWorker ? (sum.photo.typeLabel + ' · ' + sum.kjPlan + ' п.') : (t.customer || 'Объект')) + '</span>' +
    '</div>';

    var orderSubParts = ['Работы ' + (sum.orderWorksSum > 0 ? hShortMoney(sum.orderWorksSum) : '—')];
    if (sum.orderRoadSum > 0 || sum.orderDistanceKm > 0) {
      orderSubParts.push('Дорога ' + (sum.orderRoadSum > 0 ? hShortMoney(sum.orderRoadSum) : (sum.orderDistanceKm + ' км')));
    } else {
      orderSubParts.push('Дорога');
    }
    if (sum.orderExtrasSum > 0) {
      orderSubParts.push('Допы ' + hShortMoney(sum.orderExtrasSum));
    } else {
      orderSubParts.push('Допы');
    }
    var offerPillHtml = offerEval.isAccepted
      ? '<span class="mob-hub-offer-pill is-accepted">Акцепт' + (offerEval.addendums.length ? (' · ДС ' + offerEval.addendums.length) : '') + '</span>'
      : (offerEval.isSberStandardAuto
          ? '<span class="mob-hub-offer-pill is-sber">Сбер · Стандарт</span>'
          : '<span class="mob-hub-offer-pill is-pending">Оферта</span>');
    var orderBtnHtml = '<button type="button" class="mob-hub-order-strip" id="mobHubOrderBtn" onclick="window.openMobileHubSheet(\'order\', \'' + eid + '\')">' +
      '<span class="mob-hub-order-ic">' + hIcon('clipboard', '') + '</span>' +
      '<div class="mob-hub-order-info">' +
        '<b>Заявка и условия ' + offerPillHtml + '</b>' +
        '<span>' + hEsc(orderSubParts.join(' · ')) + '</span>' +
      '</div>' +
      '<span class="mob-hub-order-val">' + (offerEval.currentTotal > 0 ? hMoney(offerEval.currentTotal) : 'Условия') + '</span>' +
      '<span class="mob-tile-chev">›</span>' +
    '</button>';

    var bodyHtml = '';
    if (isWorker) {
      var kjPct = sum.kjPlan > 0 ? Math.min(100, Math.round((sum.kjMounted / sum.kjPlan) * 100)) : 0;
      var shipBadge = sum.shipmentsPending > 0
        ? '<span class="mob-tile-badge is-warn">' + sum.shipmentsPending + ' ждёт</span>'
        : (sum.shipmentsTotal > 0
            ? '<span class="mob-tile-badge is-green">Принято</span>'
            : '<span class="mob-tile-chev">›</span>');
      var kjBadge = sum.shipmentsPending > 0
        ? '<span class="mob-tile-badge is-amber" title="Есть непринятые отгрузки — примите материалы перед сдачей КЖ">сначала груз</span>'
        : '<span class="mob-tile-chev">›</span>';
      var ctaReady = sum.photo.left === 0;

      bodyHtml = orderBtnHtml +
        '<div class="mob-hub-grid">' +
        '<button type="button" class="mob-hub-tile" data-tile-key="docs" onclick="window.openMobileHubSheet(\'docs\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-slate">' + hIcon('fileText', '📎') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">1 · Документы и допуск</div>' +
          '<div class="mob-tile-val">' + sum.docsCount + ' шт.</div>' +
          '<div class="mob-tile-sub"><span>Заказ · Допуск · ТЗ</span><span>PDF</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile' + (sum.shipmentsPending > 0 ? ' is-alert' : '') + '" data-tile-key="shipments" onclick="window.openMobileHubSheet(\'shipments\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-amber">' + hIcon('truck', '🚚') + '</span>' +
            shipBadge +
          '</div>' +
          '<div class="mob-tile-lbl">2 · Приёмка груза</div>' +
          '<div class="mob-tile-val">' + sum.shipmentsTotal + ' отгр.</div>' +
          '<div class="mob-tile-sub"><span>' + hEsc(sum.latestTtn ? ('ТТН ' + sum.latestTtn) : 'накладные') + '</span><span>→</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" data-tile-key="tmc" onclick="window.openMobileHubSheet(\'tmc\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-green">' + hIcon('box', '📦') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">3 · Сверка ТМЦ</div>' +
          '<div class="mob-tile-val">' + sum.tmcCount + ' поз.</div>' +
          '<div class="mob-tile-sub"><span>факт / ост.</span><span class="mob-tile-badge is-green">= План</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" data-tile-key="scheme" onclick="window.openSchemeEditor(\'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-slate">' + hIcon('map', '') + '</span>' +
            '<span class="mob-tile-chev">›</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">4 · Схема трасс</div>' +
          '<div class="mob-tile-val is-sm">План СКС</div>' +
          '<div class="mob-scheme-mini">' +
            '<svg width="100%" height="14" viewBox="0 0 120 14" fill="none">' +
              '<rect x="3" y="2" width="14" height="10" rx="2" stroke="#94A3B8" stroke-width="1.3"/>' +
              '<path d="M17 7 H56 L70 11 H106" stroke="#F97316" stroke-width="2" stroke-linecap="round"/>' +
              '<circle cx="109" cy="11" r="2.5" fill="#C2571A"/>' +
            '</svg>' +
          '</div>' +
          '<div class="mob-tile-sub"><span>рисовать трассы</span><span>→</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile" data-tile-key="kj" onclick="window.openMobileHubSheet(\'kj\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-blue">' + hIcon('portPlug', '') + '</span>' +
            kjBadge +
          '</div>' +
          '<div class="mob-tile-lbl">5 · Кабельный ж-л</div>' +
          '<div class="mob-tile-val">' + sum.kjMounted + ' / ' + (sum.kjPlan || 0) + '</div>' +
          '<div class="mob-tile-prog"><span style="width:' + kjPct + '%;background:#C2571A"></span></div>' +
          '<div class="mob-tile-sub"><span>длины · порты</span><span>' + sum.kjTotalLen + ' м</span></div>' +
        '</button>' +

        '<button type="button" class="mob-hub-tile' + (sum.photo.left > 0 ? ' is-alert' : '') + '" data-tile-key="photo" onclick="window.openMobileHubSheet(\'photo\', \'' + eid + '\')">' +
          '<div class="mob-tile-top">' +
            '<span class="mob-tile-ic is-orange">' + hIcon('camera', '') + '</span>' +
            '<span class="mob-tile-badge ' + (sum.photo.left > 0 ? 'is-orange' : 'is-green') + '">' + (sum.photo.left > 0 ? ('+' + sum.photo.left + ' фото') : 'Готово') + '</span>' +
          '</div>' +
          '<div class="mob-tile-lbl">6 · Фотоотчёт · ' + hEsc(sum.photo.typeLabel) + '</div>' +
          '<div class="mob-tile-val">' + sum.photo.done + ' / ' + sum.photo.total + '</div>' +
          '<div class="mob-tile-prog"><span style="width:' + sum.photo.pct + '%;background:' + (ctaReady ? '#16A34A' : '#F97316') + '"></span></div>' +
          '<div class="mob-tile-sub"><span>чек-лист</span><span>→</span></div>' +
        '</button>' +
      '</div>' +
      '<button type="button" class="mob-hub-cta' + (ctaReady ? ' is-ready' : '') + '" onclick="' + (ctaReady ? ('window.submitSmr(\'' + eid + '\')') : ('window.openMobileHubSheet(\'photo\', \'' + eid + '\')')) + '">' +
        '<span>' + (ctaReady ? (hIc('checkCircle', 'se-ic-sm') + ' Завершить СМР') : (hIc('lock', 'se-ic-sm') + ' Завершить СМР')) + '</span>' +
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
        ? '<button type="button" class="mob-hub-tile" data-tile-key="payments" onclick="window.openMobileHubSheet(\'payments\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-green">' + hIcon('calc', '💳') + '</span>' +
              '<span class="mob-tile-badge is-green">' + (sum.smrTotal > 0 ? Math.min(100, Math.round((sum.paidSum / sum.smrTotal) * 100)) + '%' : 'Счёт') + '</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Счета и оплаты</div>' +
            '<div class="mob-tile-val is-sm">' + hShortMoney(sum.paidSum) + ' / ' + hShortMoney(sum.smrTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>остаток ' + hShortMoney(sum.balanceLeft) + '</span><span>→</span></div>' +
          '</button>'
        : '<button type="button" class="mob-hub-tile" data-tile-key="scheme" onclick="window.openSchemeEditor(\'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-slate">' + hIcon('map', '') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Схема трасс</div>' +
            '<div class="mob-tile-val is-sm">План СКС</div>' +
            '<div class="mob-tile-sub"><span>рисовать трассы</span><span>→</span></div>' +
          '</button>';

      bodyHtml = balanceHtml +
        orderBtnHtml +
        '<div class="mob-hub-grid">' +
          '<button type="button" class="mob-hub-tile" data-tile-key="docs" onclick="window.openMobileHubSheet(\'docs\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-blue">' + hIcon('fileText', '📄') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">Документы</div>' +
            '<div class="mob-tile-val is-sm">' + sum.docsCount + ' шт.</div>' +
            '<div class="mob-tile-sub"><span>Дог · Заказ · КС</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" data-tile-key="shipments" onclick="window.openMobileHubSheet(\'shipments\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-amber">' + hIcon('truck', '🚚') + '</span>' +
              (sum.shipmentsPending > 0 ? '<span class="mob-tile-badge is-warn">' + sum.shipmentsPending + ' в пути</span>' : '<span class="mob-tile-chev">›</span>') +
            '</div>' +
            '<div class="mob-tile-lbl">Отгрузки</div>' +
            '<div class="mob-tile-val is-sm">' + sum.shipmentsTotal + ' шт.</div>' +
            '<div class="mob-tile-sub"><span>' + hEsc(sum.latestTtn ? ('ТТН ' + sum.latestTtn) : 'список') + '</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" data-tile-key="tmc" onclick="window.openMobileHubSheet(\'tmc\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-red">' + hIcon('box', '📦') + '</span>' +
              tmcBadge +
            '</div>' +
            '<div class="mob-tile-lbl">ТМЦ и доставка</div>' +
            '<div class="mob-tile-val is-sm">' + hMoney(sum.tmcTotal + sum.deliveryTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>' + sum.tmcCount + ' поз. · дост. ' + hShortMoney(sum.deliveryTotal) + '</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" data-tile-key="smr" onclick="window.openMobileHubSheet(\'smr\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-orange">' + hIcon('worker', '🛠️') + '</span>' +
              '<span class="mob-tile-chev">›</span>' +
            '</div>' +
            '<div class="mob-tile-lbl">СМР и допы</div>' +
            '<div class="mob-tile-val is-sm">' + hMoney(sum.orderTotal) + '</div>' +
            '<div class="mob-tile-sub"><span>' + sum.kjPlan + ' п. · ' + sum.orderLines.length + ' поз.</span><span>→</span></div>' +
          '</button>' +

          '<button type="button" class="mob-hub-tile" data-tile-key="photo" onclick="window.openMobileHubSheet(\'photo\', \'' + eid + '\')">' +
            '<div class="mob-tile-top">' +
              '<span class="mob-tile-ic is-slate">' + hIcon('camera', '') + '</span>' +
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

    if (kind === 'order') {
      title = 'Заявка и условия';
      badge = sum.orderTotal > 0 ? hMoney(sum.orderTotal) : 'Условия';
      badgeCls = 'is-orange';
      var op = sum.orderParams || {};
      var curSub = sum.subcontract || {};
      var appNum = op.appendix_num != null ? op.appendix_num : 2;
      var ordNum = op.order_num != null ? op.order_num : (curSub.id || t.id || '—');
      var wDays = op.work_days != null ? op.work_days : '—';
      var pDays = op.payment_days != null ? op.payment_days : '—';
      var hasAdv = Boolean(op.has_advance);
      var advPct = op.advance_pct != null ? Number(op.advance_pct) : 0;
      var advAmt = op.advance_amount != null ? Number(op.advance_amount) : (hasAdv ? Math.round(sum.orderTotal * (advPct / 100)) : 0);
      var hasInt = Boolean(op.has_interim);
      var intPct = op.interim_pct != null ? Number(op.interim_pct) : 0;
      var intAmt = op.interim_amount != null ? Number(op.interim_amount) : 0;
      var finPct = Math.max(0, 100 - (hasAdv ? advPct : 0) - (hasInt ? intPct : 0));
      var finAmt = Math.max(0, sum.orderTotal - (hasAdv ? advAmt : 0) - (hasInt ? intAmt : 0));
      var rawDeadline = t.deadline ? String(t.deadline).slice(0, 10).split('-').reverse().join('.') : '—';
      var rawVyhoda = (t.dataVyhoda || (t.rawData && t.rawData.dataVyhoda)) ? String(t.dataVyhoda || t.rawData.dataVyhoda).slice(0, 10).split('-').reverse().join('.') : '—';
      var contactStr = String(t.contact || t.contactInfo || '').trim();
      var telMatch = contactStr.match(/(?:\+7|8|7)[\d\s\-()]{8,16}/);
      var telHref = telMatch ? telMatch[0].replace(/[^\d+]/g, '') : '';
      var roadRegex = /проезд|выезд|дорог|гсм|бензин|удален|удалён|километр|пробег|travel/i;

      var worksRowsHtml = sum.orderLines.length ? sum.orderLines.map(function(row, idx) {
        var rSum = Number(row.sum != null ? row.sum : ((Number(row.qty) || 0) * (Number(row.price) || 0))) || 0;
        return '<div class="mob-sh-kj-row">' +
          '<span class="mob-sh-kj-num">' + (idx + 1) + '</span>' +
          '<div class="mob-sh-kj-info"><b>' + hEsc(row.name || 'Работа СМР') + '</b><span>' + hEsc(row.qty || 0) + ' ' + hEsc(row.unit || 'шт') + ' × ' + hMoney(row.price || 0) + '</span></div>' +
          '<b class="mob-sh-meta-val">' + hMoney(rSum) + '</b>' +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Позиции работ в заявке ещё не заполнены</div>';

      var roadAndExtraItems = [];
      sum.orderLines.forEach(function(row) {
        if (row && roadRegex.test(String(row.name || ''))) {
          var amt = Number(row.sum != null ? row.sum : ((Number(row.qty) || 0) * (Number(row.price) || 0))) || 0;
          roadAndExtraItems.push({ name: row.name, sub: (row.qty || 1) + ' ' + (row.unit || 'ед.'), amount: amt });
        }
      });
      sum.orderThirdParty.forEach(function(row) {
        if (!row) return;
        roadAndExtraItems.push({
          name: row.name || 'Доп. расход',
          sub: row.performer || 'компенсация в заявке',
          amount: Number(row.amount) || 0
        });
      });

      var roadExtrasHtml = '<div class="mob-sh-card">' +
        '<div class="mob-sh-card-top"><b>Дорога, ГСМ и доп. работы</b><span class="mob-tile-badge is-blue">' + hMoney(sum.orderRoadSum + sum.orderExtrasSum) + '</span></div>' +
        (sum.orderDistanceKm > 0 ? '<div class="mob-sh-kv"><span>Километраж дороги</span><b>' + sum.orderDistanceKm + ' км</b></div>' : '') +
        (roadAndExtraItems.length
          ? roadAndExtraItems.map(function(it) {
              return '<div class="mob-sh-kv"><span>' + hEsc(it.name) + (it.sub ? ' <i style="color:#94A3B8;font-style:normal">(' + hEsc(it.sub) + ')</i>' : '') + '</span><b>' + hMoney(it.amount) + '</b></div>';
            }).join('')
          : '<div class="mob-sh-card-sub">Доп. работы и компенсация ГСМ не выделены отдельно</div>') +
      '</div>';

      var offerSheetEval = window.evaluateMobileOrderOffer(t, sum);
      var docOrderNum = window.getMobileOrderNumber(t, taskId);
      var wDaysSheet = offerSheetEval.currentWorkDays || wDays;
      var pDaysSheet = offerSheetEval.currentPaymentDays || pDays;
      var sheetFinalAmt = Math.max(0, offerSheetEval.currentTotal - (hasAdv ? advAmt : 0) - (hasInt ? intAmt : 0));
      badge = offerSheetEval.currentTotal > 0 ? hMoney(offerSheetEval.currentTotal) : 'Условия';

      body = '<div class="mob-sh-card">' +
          '<div class="mob-sh-card-top"><b>Заявка № ' + hEsc(docOrderNum) + ' · Прил. № ' + hEsc(appNum) + '</b><span class="mob-tile-badge ' + (offerSheetEval.isAccepted ? 'is-green' : (offerSheetEval.isSberStandardAuto ? 'is-amber' : 'is-slate')) + '">' + hEsc(offerSheetEval.isAccepted ? 'Акцепт' : (curSub.contract_number ? ('Дог. ' + curSub.contract_number) : (t.workType || 'СКС'))) + '</span></div>' +
          '<div class="mob-sh-kv"><span>Адрес</span><b style="text-align:right;max-width:65%">' + hEsc(t.address || t.title || '—') + '</b></div>' +
          '<div class="mob-sh-kv"><span>Подрядчик</span><b>' + hEsc(t.contractor || curSub.contractor_name || '—') + '</b></div>' +
          (curSub.installer_fio ? '<div class="mob-sh-kv"><span>Бригадир / монтажник</span><b>' + hEsc(curSub.installer_fio) + '</b></div>' : '') +
          '<div class="mob-sh-kv"><span>Выход / Дедлайн</span><b>' + hEsc(rawVyhoda) + ' → ' + hEsc(rawDeadline) + '</b></div>' +
          '<div class="mob-sh-kv"><span>Срок работ / оплаты</span><b>' + hEsc(wDaysSheet) + ' р.д. / ' + hEsc(pDaysSheet) + ' к.д.</b></div>' +
          (contactStr ? '<div class="mob-sh-kv"><span>Контакт</span>' + (telHref ? ('<a href="tel:' + hEsc(telHref) + '" style="color:#C2571A;font-weight:600;text-align:right">' + hEsc(contactStr) + '</a>') : ('<b style="text-align:right">' + hEsc(contactStr) + '</b>')) + '</div>' : '') +
        '</div>' +
        '<div class="mob-sh-sec-lbl">Состав работ и расценки</div>' +
        worksRowsHtml +
        roadExtrasHtml +
        '<div class="mob-sh-card">' +
          '<div class="mob-sh-card-top"><b>Условия оплаты</b><span class="mob-tile-badge is-green">' + hMoney(offerSheetEval.currentTotal) + '</span></div>' +
          (hasAdv ? '<div class="mob-sh-kv"><span>Аванс (' + advPct + '%)</span><b>' + hMoney(advAmt) + '</b></div>' : '') +
          (hasInt ? '<div class="mob-sh-kv"><span>Промежуточный (' + intPct + '%)</span><b>' + hMoney(intAmt) + '</b></div>' : '') +
          '<div class="mob-sh-kv is-total"><span>Окончательный расчёт (' + finPct + '%)</span><b>' + hMoney(sheetFinalAmt) + '</b></div>' +
          '<div class="mob-sh-card-sub">В течение ' + hEsc(pDaysSheet) + ' календарных дней после приёмки работ</div>' +
        '</div>' +
        '<div class="mob-sh-foot-actions">' +
          (sum.orderDoc ? '<button type="button" class="mob-sh-pri-btn" onclick="window.closeMobileHubSheet(); if(window.openDocumentEditor)window.openDocumentEditor({ documentId:' + Number(sum.orderDoc.id) + ', taskId:\'' + eid + '\' })">' + hIc('document', 'se-ic-sm') + ' Открыть Заявку (А4)</button>' : '') +
          '<button type="button" class="' + (sum.orderDoc ? 'mob-sh-sec-btn' : 'mob-sh-pri-btn') + '" onclick="window.closeMobileHubSheet(); window.openMobileOrderDocument(\'' + eid + '\')">' + hIc('document', 'se-ic-sm') + ' ' + (offerSheetEval.isAccepted ? 'Заявка (акцепт · ДС)' : 'Заявка-оферта и акцепт') + '</button>' +
          (!isWorker && !offerSheetEval.isAccepted ? '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'items\')">' + hIc('settings', 'se-ic-sm') + ' Редактировать в СМР</button>' : '') +
          (offerSheetEval.isAccepted ? '<button type="button" class="mob-sh-sec-btn" onclick="window.closeMobileHubSheet(); window.openMobileAddendumModal(\'' + eid + '\')">+ Допсоглашение</button>' : '') +
        '</div>';
    } else if (kind === 'photo') {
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
            ? ((typeof window.withAuthToken === 'function') ? window.withAuthToken('/api/attachments/' + Number(firstAtt.id) + '/file') : ('/api/attachments/' + Number(firstAtt.id) + '/file'))
            : '';
          return '<div class="mob-sh-fo-row' + (r.done ? '' : ' is-pending') + '">' +
            '<div class="mob-sh-fo-l">' +
              '<span class="mob-sh-fo-chk' + (r.done ? ' is-ok' : '') + '">' + (r.done ? '✓' : '!') + '</span>' +
              '<div class="mob-sh-fo-txt"><b>' + hEsc(r.label) + '</b><span>' + (r.done ? (r.count + ' фото загружено') : 'обязательный кадр') + '</span></div>' +
            '</div>' +
            '<div class="mob-sh-fo-r">' +
              (thumbUrl ? '<img src="' + hEsc(thumbUrl) + '" class="mob-sh-thumb" alt="" onerror="this.style.display=\'none\'">' : '') +
              '<label class="mob-sh-ic-btn" title="Файл">' + hIc('folder', 'se-ic-sm') + '<input type="file" multiple accept="image/*" style="display:none" data-fo-key="' + hEsc(r.key) + '" data-fo-label="' + hEsc(r.label) + '" onchange="window._mobHubUploadFo(this,\'' + eid + '\')"></label>' +
              '<label class="mob-sh-cam-btn">' + hIc('camera', 'se-ic-sm') + ' Снять<input type="file" accept="image/*" capture="environment" style="display:none" data-fo-key="' + hEsc(r.key) + '" data-fo-label="' + hEsc(r.label) + '" onchange="window._mobHubUploadFo(this,\'' + eid + '\')"></label>' +
            '</div>' +
          '</div>';
        }).join('') +
        '<div class="mob-sh-foot-actions">' +
          (isWorker
            ? '<button type="button" class="mob-sh-sec-btn" onclick="window.closeMobileHubSheet()">Готово</button>'
            : '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'items\')">Полная вкладка ФО / СМР →</button>') +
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

      body = (sum.shipmentsPending > 0
          ? '<div class="mob-sh-warn-note">' + hIc('truck', 'se-ic-sm') + ' В пути <b>' + sum.shipmentsPending + '</b> непринятых отгрузок. Рекомендуется сначала принять груз.</div>'
          : '') +
        '<div class="mob-sh-chips-row">' +
          '<div class="mob-sh-chips">' +
            '<button type="button" class="mob-sh-chip' + (sheetState.kjFilter === 'all' ? ' active' : '') + '" onclick="window._mobHubSetKjFilter(\'all\')">Все (' + sum.ports.length + ')</button>' +
            '<button type="button" class="mob-sh-chip' + (sheetState.kjFilter === 'pending' ? ' active' : '') + '" onclick="window._mobHubSetKjFilter(\'pending\')">Незаполн.</button>' +
          '</div>' +
          '<button type="button" class="mob-sh-chip is-blue" onclick="if(typeof addPortRow===\'function\')addPortRow(\'' + eid + '\').then(function(){setTimeout(renderSheetContent,250);})">+ Порт</button>' +
        '</div>' +
        portsHtml +
        '<button type="button" class="mob-sh-scheme-row" onclick="window.closeMobileHubSheet(); window.openSchemeEditor(\'' + eid + '\')">' +
          '<span>' + hIc('map', 'se-ic-sm') + ' Схема трасс на объекте</span><span>Открыть →</span>' +
        '</button>' +
        '<div class="mob-sh-foot-actions">' +
          (isWorker
            ? '<button type="button" class="mob-sh-pri-btn" id="mobSheetKjBuildBtn" onclick="if(typeof window.downloadCableJournalTemplate===\'function\')window.downloadCableJournalTemplate(\'' + eid + '\')">' + hIc('upload', 'se-ic-sm') + ' Выгрузить КЖ (Excel) · ' + sum.kjTotalLen + ' м</button>'
            : '<button type="button" class="mob-sh-pri-btn" id="mobSheetKjBuildBtn" onclick="window._mobHubJumpTab(\'items\')">Полный КЖ / Таблица · ' + sum.kjTotalLen + ' м</button>') +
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
          '<span>' + (isWorker ? ('Позиций: <b>' + sum.tmcCount + ' шт.</b>') : ('Итого: <b>' + hMoney(sum.tmcTotal + sum.deliveryTotal) + '</b>')) + '</span>' +
          (canFact && sum.materials.length ? '<button type="button" class="mob-sh-chip is-green" onclick="window._mobHubFillTmcPlan(\'' + eid + '\')">= План</button>' : '') +
        '</div>' +
        tmcRowsHtml +
        '<div class="mob-sh-foot-actions">' +
          (canFact && sum.materials.length ? '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubSaveTmcFact(\'' + eid + '\')">Сохранить факт ТМЦ</button>' : '') +
          (isWorker
            ? '<button type="button" class="mob-sh-sec-btn" onclick="window.downloadAuthFile && window.downloadAuthFile(\'/api/tasks/\'+encodeURIComponent(\'' + eid + '\')+\'/materials/export-excel\', \'' + eid + '_Спецификация_ТМЦ.xlsx\')">' + hIc('download', 'se-ic-sm') + ' Скачать спецификацию (XLSX)</button>'
            : '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'supply\')">Excel / По типовику / Полная спека →</button>') +
        '</div>';
    } else if (kind === 'shipments') {
      title = 'Отгрузки';
      badge = sum.shipmentsTotal + ' шт.';
      badgeCls = sum.shipmentsPending > 0 ? 'is-orange' : 'is-green';
      var canAccept = hCan('shipments_accept');
      var canEditShip = !isWorker && hCan('shipments_edit');
      var shipsHtml = sum.shipments.length ? sum.shipments.map(function(s) {
        var stText = s.status === 'accepted' ? '✓ Принята' : (s.status === 'shipped' ? 'В пути' : (s.status || 'Черновик'));
        var stIcon = s.status === 'shipped' ? (hIc('truck', 'se-ic-xs') + ' ') : '';
        var isWait = s.status === 'shipped';
        var rawD = s.shipment_date ? String(s.shipment_date).slice(0, 10) : '';
        var dt = (rawD && rawD.indexOf('-') !== -1) ? (rawD.slice(8, 10) + '.' + rawD.slice(5, 7) + '.' + rawD.slice(2, 4)) : (rawD || '—');
        return '<div class="mob-sh-card' + (isWait ? ' is-pending' : '') + '">' +
          '<div class="mob-sh-card-top"><b>' + hEsc(s.shipment_number || ('#' + s.id)) + '</b><span class="mob-tile-badge ' + (isWait ? 'is-warn' : 'is-green') + '">' + stIcon + hEsc(stText) + '</span></div>' +
          '<div class="mob-sh-card-sub">ТТН ' + hEsc(s.waybill_number || '—') + ' · ' + hEsc(dt) + (s.items_count != null ? (' · ' + s.items_count + ' поз.') : '') + (s.carrier ? (' · ' + hEsc(s.carrier)) : '') + '</div>' +
          '<div class="mob-sh-card-btns">' +
            '<button type="button" class="mob-ship-btn" onclick="window.closeMobileHubSheet(); if(window.openViewShipmentModal)window.openViewShipmentModal(\'' + eid + '\',' + Number(s.id) + ',false)">' + hIc('eye', 'se-ic-xs') + ' Просмотр</button>' +
            '<button type="button" class="mob-ship-btn" onclick="if(window.exportShipmentExcel)window.exportShipmentExcel(\'' + eid + '\',' + Number(s.id) + ')">' + hIc('download', 'se-ic-xs') + ' XLSX</button>' +
            (isWait && canAccept ? '<button type="button" class="mob-ship-btn is-primary" onclick="window.closeMobileHubSheet(); if(window.openAcceptShipmentModal)window.openAcceptShipmentModal(\'' + eid + '\',' + Number(s.id) + ')">' + hIc('edit', 'se-ic-xs') + ' Принять</button>' : '') +
          '</div>' +
        '</div>';
      }).join('') : '<div class="mob-sh-empty">Отгрузки пока не формировались</div>';

      body = shipsHtml +
        '<div class="mob-sh-foot-actions">' +
          (canEditShip ? '<button type="button" class="mob-sh-pri-btn" onclick="window.closeMobileHubSheet(); if(window.openCreateShipmentModal)window.openCreateShipmentModal(\'' + eid + '\')">+ Новая отгрузка</button>' : '') +
          (!isWorker
            ? '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'items\')">Все отгрузки в карточке →</button>'
            : '<button type="button" class="mob-sh-sec-btn" onclick="window.closeMobileHubSheet()">Закрыть</button>') +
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
          '<span class="mob-sh-doc-go">' + hIc('eye', 'se-ic-sm') + '</span>' +
        '</button>';
      }).join('') : '<div class="mob-sh-empty">Нет прикреплённых документов</div>';

      body = docsHtml +
        '<div class="mob-sh-foot-actions">' +
          '<button type="button" class="mob-sh-sec-btn" onclick="window.closeMobileHubSheet(); window.openMobileOrderDocument(\'' + eid + '\')">' + hIc('document', 'se-ic-sm') + ' Заявка-оферта (документ)</button>' +
          (hCan('docs_generate') ? '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'files\')">+ Заявка / Письмо / Все файлы</button>' : '<button type="button" class="mob-sh-sec-btn" onclick="window._mobHubJumpTab(\'files\')">Все файлы объекта →</button>') +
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
          '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'items\')">' + hIc('settings', 'se-ic-sm') + ' Полный калькулятор / Разделить</button>' +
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
          '<button type="button" class="mob-sh-pri-btn" onclick="window._mobHubJumpTab(\'finance\')">' + hIc('chart', 'se-ic-sm') + ' Полная вкладка Экономика</button>' +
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

  // ─── 6. ДОКУМЕНТ «ЗАЯВКА» (ОФЕРТА, ЭЛЕКТРОННЫЙ АКЦЕПТ И ДОПСОГЛАШЕНИЯ) ──────

  var OFFER_LS_PREFIX = 'se_mob_order_offer_v1_';

  function _readOfferLocal(taskId) {
    if (typeof localStorage === 'undefined' || !taskId) return {};
    try {
      var raw = localStorage.getItem(OFFER_LS_PREFIX + String(taskId));
      var parsed = raw ? JSON.parse(raw) : {};
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function _writeOfferLocal(taskId, data) {
    if (typeof localStorage === 'undefined' || !taskId) return;
    try {
      localStorage.setItem(OFFER_LS_PREFIX + String(taskId), JSON.stringify(data || {}));
    } catch (_) {}
  }

  function _cloneSafe(val) {
    try {
      return JSON.parse(JSON.stringify(val));
    } catch (_) {
      return val;
    }
  }

  function _formatStampDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso).slice(0, 16);
    var dd = String(d.getDate()).padStart(2, '0');
    var mm = String(d.getMonth() + 1).padStart(2, '0');
    var yyyy = d.getFullYear();
    var hh = String(d.getHours()).padStart(2, '0');
    var mi = String(d.getMinutes()).padStart(2, '0');
    return dd + '.' + mm + '.' + yyyy + ' ' + hh + ':' + mi;
  }

  window.getMobileOrderNumber = function(taskObj, fallbackId) {
    var val = (taskObj && (taskObj.id || taskObj.task_id)) || fallbackId || '—';
    return String(val);
  };

  window.generateMobileAcceptanceCode = function(orderNumber, total, isoTs, addendumIndex) {
    var seed = String(orderNumber || '0') + '|' + Math.round(Number(total) || 0) + '|' + String(isoTs || '') + '|' + String(addendumIndex || '');
    var hash = 2166136261;
    for (var i = 0; i < seed.length; i++) {
      hash ^= seed.charCodeAt(i);
      hash = (hash + (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24)) >>> 0;
    }
    var hex = ('0000' + (hash >>> 0).toString(16).toUpperCase()).slice(-4);
    var cleanOrd = String(orderNumber || '0').replace(/[^a-zA-Z0-9а-яА-Я_-]/g, '');
    return addendumIndex
      ? ('ACPT-DS-' + cleanOrd + '-' + addendumIndex + '-' + hex)
      : ('ACPT-' + cleanOrd + '-' + hex);
  };

  window.getMobileOrderOfferState = function(taskId, curSub) {
    var tid = String(taskId || '');
    var sub = curSub || null;
    if (!sub && typeof window !== 'undefined' && Array.isArray(window._curCardSubcontracts)) {
      sub = window._curCardSubcontracts.find(function(s) { return s && String(s.task_id) === tid; }) || null;
    }
    var calc = (sub && sub.calculation_details && typeof sub.calculation_details === 'object') ? sub.calculation_details : {};
    var local = _readOfferLocal(tid);
    var serverAdd = Array.isArray(calc.addendums) ? calc.addendums : [];
    var localAdd = Array.isArray(local.addendums) ? local.addendums : [];
    var seen = {};
    var mergedAddendums = [];
    serverAdd.concat(localAdd).forEach(function(item, idx) {
      if (!item || typeof item !== 'object') return;
      var k = item.id || (String(item.number || idx) + '|' + String(item.signature_code || item.accepted_at || ''));
      if (seen[k]) return;
      seen[k] = true;
      mergedAddendums.push(item);
    });
    var serverOffer = (calc.offer_acceptance && typeof calc.offer_acceptance === 'object') ? calc.offer_acceptance : null;
    var localOffer = (local.offer_acceptance && typeof local.offer_acceptance === 'object') ? local.offer_acceptance : null;
    var effOffer = (localOffer && localOffer.status === 'accepted' && (!serverOffer || localAdd.length >= serverAdd.length))
      ? localOffer
      : (serverOffer || localOffer || null);
    return {
      offer: effOffer,
      addendums: mergedAddendums
    };
  };

  window.isMobileOrderAccepted = function(taskId, curSub) {
    var st = window.getMobileOrderOfferState(taskId, curSub);
    return Boolean(st.offer && st.offer.status === 'accepted');
  };

  window.evaluateMobileOrderOffer = function(taskObj, sum) {
    var t = taskObj || {};
    var s = sum || window.computeCardHubSummary(t, window.getMobileHubCache(t.id || t.task_id));
    var curSub = s.subcontract || null;
    var st = window.getMobileOrderOfferState(t.id || t.task_id, curSub);
    var isSber = /сбер|sber/i.test(String(t.customer || ''));
    var hasCustomWork = (s.orderLines || []).some(function(row) {
      return !row || (Number(row.price) || 0) <= 0 || Boolean(row.is_custom || row.manual_override || row.isCustom || row.manualOverride);
    });
    var isSberStandardAuto = Boolean(isSber && (s.orderLines || []).length > 0 && Number(s.orderTotal) > 0 && (s.orderThirdParty || []).length === 0 && !hasCustomWork);
    var op = s.orderParams || {};
    var baseTotal = Number(st.offer && st.offer.total != null ? st.offer.total : s.orderTotal) || 0;
    var baseWorkDays = Number(st.offer && st.offer.work_days != null ? st.offer.work_days : (op.work_days != null ? op.work_days : 5)) || 5;
    var basePayDays = Number(st.offer && st.offer.payment_days != null ? st.offer.payment_days : (op.payment_days != null ? op.payment_days : 15)) || 15;
    var curTotal = baseTotal;
    var curWDays = baseWorkDays;
    var curPDays = basePayDays;
    (st.addendums || []).forEach(function(ds) {
      if (!ds) return;
      curTotal = Math.max(0, Math.round((curTotal + (Number(ds.delta_amount) || 0)) * 100) / 100);
      if (ds.new_work_days != null && ds.new_work_days !== '' && Number(ds.new_work_days) > 0) {
        curWDays = Number(ds.new_work_days);
      }
      if (ds.new_payment_days != null && ds.new_payment_days !== '' && Number(ds.new_payment_days) > 0) {
        curPDays = Number(ds.new_payment_days);
      }
    });
    var isAccepted = Boolean(st.offer && st.offer.status === 'accepted');
    return {
      status: isAccepted ? 'accepted' : 'pending',
      isAccepted: isAccepted,
      isSber: isSber,
      isSberStandardAuto: isSberStandardAuto,
      offer: st.offer,
      addendums: st.addendums || [],
      baseTotal: Math.round(baseTotal * 100) / 100,
      currentTotal: Math.round(curTotal * 100) / 100,
      currentWorkDays: curWDays,
      currentPaymentDays: curPDays
    };
  };

  function _refreshOrderOfferViews(taskId) {
    if (typeof window.renderCardSmrCalculator === 'function') {
      try { window.renderCardSmrCalculator(taskId); } catch (_) {}
    }
    if (typeof window.renderMobileWorkerSmrCard === 'function') {
      try { window.renderMobileWorkerSmrCard(taskId); } catch (_) {}
    }
    var hubEl = (typeof document !== 'undefined') ? document.getElementById('mobCardV2Hub') : null;
    if (hubEl && typeof window.renderMobileCardHub === 'function') {
      var taskObj = getTaskById(taskId);
      if (taskObj) {
        try { hubEl.innerHTML = window.renderMobileCardHub(taskObj); } catch (_) {}
      }
    }
  }

  function _syncOfferToServerBestEffort(taskObj, taskId, curSub, offerObj, addendums, agreedTotal, sum) {
    if (typeof window === 'undefined' || typeof window.api !== 'function') return Promise.resolve();
    var cName = (curSub && curSub.contractor_name) || (taskObj && taskObj.contractor) || '';
    if (!curSub && !cName) return Promise.resolve();
    var calcBase = (curSub && curSub.calculation_details && typeof curSub.calculation_details === 'object')
      ? _cloneSafe(curSub.calculation_details)
      : {};
    calcBase.lines = Array.isArray(calcBase.lines) && calcBase.lines.length ? calcBase.lines : _cloneSafe((sum && sum.orderLines) || []);
    calcBase.third_party_lines = Array.isArray(calcBase.third_party_lines) ? calcBase.third_party_lines : _cloneSafe((sum && sum.orderThirdParty) || []);
    calcBase.order_params = calcBase.order_params || _cloneSafe((sum && sum.orderParams) || {});
    calcBase.order_params.work_days = offerObj.current_work_days || offerObj.work_days || calcBase.order_params.work_days;
    calcBase.order_params.payment_days = offerObj.current_payment_days || offerObj.payment_days || calcBase.order_params.payment_days;
    calcBase.offer_acceptance = _cloneSafe(offerObj);
    calcBase.addendums = _cloneSafe(addendums || []);

    var body = {
      subcontract_id: (curSub && curSub.id) || null,
      contractor_id: (curSub && curSub.contractor_id) || null,
      contractor_name: cName,
      own_company_id: (curSub && curSub.own_company_id) || (taskObj && taskObj.own_company_id) || null,
      contractor_contract_id: (curSub && curSub.contractor_contract_id) || null,
      price_list_id: (curSub && curSub.price_list_id) || null,
      work_type: (curSub && curSub.work_type) || (taskObj && taskObj.workType) || 'Монтаж СКС',
      price_agreed: Number(agreedTotal) || 0,
      deadline: (curSub && curSub.deadline) || (taskObj && taskObj.deadline) || null,
      order_params: calcBase.order_params,
      calculation_details: calcBase,
      order_locked: true
    };
    return window.api('/tasks/' + encodeURIComponent(taskId) + '/subcontract-wizard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function(res) {
      if (res && res.subcontract && Array.isArray(window._curCardSubcontracts)) {
        var idx = window._curCardSubcontracts.findIndex(function(x) { return x && x.id === res.subcontract.id; });
        if (idx >= 0) window._curCardSubcontracts[idx] = res.subcontract;
      }
      return res;
    }).catch(function() { return null; });
  }

  window.closeMobileOrderDocument = function() {
    var modal = document.getElementById('mobOrderDocModal');
    if (modal) modal.remove();
  };

  window.closeMobileAddendumModal = function() {
    var modal = document.getElementById('mobAddendumModal');
    if (modal) modal.remove();
  };

  window.copyMobileOrderText = function(taskId) {
    var id = taskId || (typeof S !== 'undefined' && S.cardId);
    var t = getTaskById(id) || {};
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(id));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    var docOrderNum = window.getMobileOrderNumber(t, id);
    var lines = [
      'ЗАЯВКА № ' + docOrderNum,
      'Адрес: ' + (t.address || t.title || '—'),
      'Заказчик: ' + (t.customer || '—'),
      'Подрядчик: ' + (t.contractor || (sum.subcontract && sum.subcontract.contractor_name) || '—'),
      'Срок работ / оплаты: ' + evalOffer.currentWorkDays + ' р.д. / ' + evalOffer.currentPaymentDays + ' к.д.',
      '',
      'Смета работ:'
    ];
    sum.orderLines.forEach(function(r, idx) {
      var rSum = Number(r.sum != null ? r.sum : ((Number(r.qty) || 0) * (Number(r.price) || 0))) || 0;
      lines.push((idx + 1) + '. ' + (r.name || 'Работа') + ' — ' + (r.qty || 0) + ' ' + (r.unit || 'шт') + ' × ' + hMoney(r.price || 0) + ' = ' + hMoney(rSum));
    });
    if (sum.orderDistanceKm > 0 || sum.orderRoadSum > 0 || sum.orderExtrasSum > 0) {
      lines.push('');
      if (sum.orderDistanceKm > 0) lines.push('Километраж дороги: ' + sum.orderDistanceKm + ' км');
      if (sum.orderRoadSum > 0) lines.push('Дорога / ГСМ: ' + hMoney(sum.orderRoadSum));
      if (sum.orderExtrasSum > 0) lines.push('Доп. работы: ' + hMoney(sum.orderExtrasSum));
    }
    lines.push('Итого по заявке: ' + hMoney(evalOffer.currentTotal));
    if (evalOffer.isAccepted && evalOffer.offer) {
      lines.push('Статус оферты: АКЦЕПТОВАНО (' + (evalOffer.offer.signature_code || '') + ') от ' + _formatStampDate(evalOffer.offer.accepted_at));
    }
    if (evalOffer.addendums.length) {
      lines.push('', 'Допсоглашения:');
      evalOffer.addendums.forEach(function(ds) {
        var deltaSign = Number(ds.delta_amount) >= 0 ? ('+' + hMoney(ds.delta_amount)) : ('-' + hMoney(Math.abs(ds.delta_amount)));
        lines.push('ДС № ' + ds.number + ': ' + (ds.reason || '') + ' (' + deltaSign + ') -> ' + hMoney(ds.new_total));
      });
    }
    var txt = lines.join('\n');
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function() {
        if (typeof showToast === 'function') showToast('✓ Условия заявки скопированы', 'success');
      }).catch(function() {
        if (typeof showToast === 'function') showToast('Не удалось скопировать текст', 'warning');
      });
    } else if (typeof showToast === 'function') {
      showToast('Буфер обмена недоступен', 'info');
    }
  };

  window.openMobileOrderDocument = function(taskId) {
    if (typeof document === 'undefined') return;
    var id = taskId || (typeof S !== 'undefined' && S.cardId);
    var t = getTaskById(id) || {};
    var tid = String(t.id || id || '');
    var eid = tid.replace(/'/g, "\\'");
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(tid));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    var op = sum.orderParams || {};
    var curSub = sum.subcontract || {};
    var appNum = op.appendix_num != null ? op.appendix_num : 2;
    var docOrderNum = window.getMobileOrderNumber(t, id);
    var wDays = evalOffer.currentWorkDays;
    var pDays = evalOffer.currentPaymentDays;
    var hasAdv = Boolean(op.has_advance);
    var advPct = op.advance_pct != null ? Number(op.advance_pct) : 0;
    var advAmt = op.advance_amount != null ? Number(op.advance_amount) : (hasAdv ? Math.round(evalOffer.currentTotal * (advPct / 100)) : 0);
    var dl = t.deadline ? String(t.deadline).slice(0, 10).split('-').reverse().join('.') : '—';
    var created = t.dateZayavki ? String(t.dateZayavki).slice(0, 10).split('-').reverse().join('.') : '—';

    var existing = document.getElementById('mobOrderDocModal');
    if (existing) existing.remove();

    var bannerHtml = '';
    if (evalOffer.isAccepted && evalOffer.offer) {
      var off = evalOffer.offer;
      bannerHtml = '<div class="mob-doc-offer-banner is-accepted">' +
        '<div class="mob-doc-offer-b-top"><b>Акцептовано сторонами</b><code>' + hEsc(off.signature_code || '') + '</code></div>' +
        '<div class="mob-doc-offer-b-sub">' + hEsc(off.accepted_by_name || 'Подписант') + ' · ' + hEsc(_formatStampDate(off.accepted_at)) + (off.mode === 'sber_auto_standard' ? ' · Стандарт Сбер по прайсу' : '') + '</div>' +
        '<div class="mob-doc-offer-b-note">Смета, сроки и расчёт зафиксированы. Прямое редактирование закрыто — изменения возможны только через Допсоглашение.</div>' +
      '</div>';
    } else if (evalOffer.isSberStandardAuto) {
      bannerHtml = '<div class="mob-doc-offer-banner is-sber">' +
        '<div class="mob-doc-offer-b-top"><b>Сбер · Стандарт по прайсу</b><span>Авто-оферта</span></div>' +
        '<div class="mob-doc-offer-b-note">Позиции и расценки полностью соответствуют стандартному прайсу — заявка сформирована и готова к акцепту на исполнение.</div>' +
      '</div>';
    } else {
      bannerHtml = '<div class="mob-doc-offer-banner is-pending">' +
        '<div class="mob-doc-offer-b-top"><b>Оферта ожидает акцепта</b><span>Основание для работ и расчёта</span></div>' +
        '<div class="mob-doc-offer-b-note">Подписание (акцепт) сторонами фиксирует стоимость, сроки и условия оплаты. После акцепта правки вносятся только допсоглашением.</div>' +
      '</div>';
    }

    var rowsHtml = sum.orderLines.length ? sum.orderLines.map(function(row, idx) {
      var rSum = Number(row.sum != null ? row.sum : ((Number(row.qty) || 0) * (Number(row.price) || 0))) || 0;
      return '<div class="mob-doc-line">' +
        '<div class="mob-doc-line-l"><b>' + (idx + 1) + '. ' + hEsc(row.name || 'Работа СМР') + '</b><span>' + hEsc(row.qty || 0) + ' ' + hEsc(row.unit || 'шт') + ' × ' + hMoney(row.price || 0) + '</span></div>' +
        '<div class="mob-doc-line-r">' + hMoney(rSum) + '</div>' +
      '</div>';
    }).join('') : '<div class="mob-sh-empty">Работы по заявке пока не добавлены</div>';

    var extrasHtml = sum.orderThirdParty.length ? sum.orderThirdParty.map(function(row) {
      return '<div class="mob-doc-line">' +
        '<div class="mob-doc-line-l"><b>' + hEsc(row.name || 'Доп. расход') + '</b><span>' + hEsc(row.performer || 'компенсация') + '</span></div>' +
        '<div class="mob-doc-line-r">' + hMoney(row.amount || 0) + '</div>' +
      '</div>';
    }).join('') : '';

    var addendumsHtml = '';
    if (evalOffer.addendums.length) {
      addendumsHtml = '<div class="mob-doc-addendums-list">' + evalOffer.addendums.map(function(ds) {
        var deltaNum = Number(ds.delta_amount) || 0;
        var deltaStr = (deltaNum >= 0 ? '+' : '−') + hMoney(Math.abs(deltaNum));
        var termParts = [];
        if (ds.new_work_days) termParts.push('Срок работ: ' + ds.new_work_days + ' р.д.');
        if (ds.new_payment_days) termParts.push('Оплата: ' + ds.new_payment_days + ' к.д.');
        return '<div class="mob-doc-addendum-item">' +
          '<div class="mob-doc-add-top"><b>Допсоглашение № ' + hEsc(ds.number) + '</b><span>' + hEsc(deltaStr) + ' → ' + hMoney(ds.new_total) + '</span></div>' +
          '<div class="mob-doc-add-reason">' + hEsc(ds.reason || 'Изменение условий') + '</div>' +
          (termParts.length ? '<div class="mob-doc-add-meta">' + hEsc(termParts.join(' · ')) + '</div>' : '') +
          '<div class="mob-doc-add-meta">' + hEsc(ds.accepted_by_name || 'Подписант') + ' · ' + hEsc(_formatStampDate(ds.accepted_at)) + ' · <code>' + hEsc(ds.signature_code || '') + '</code></div>' +
        '</div>';
      }).join('') + '</div>';
    }

    var offerSectionNum = extrasHtml ? '4.' : '3.';
    var offerSectionHtml = evalOffer.isAccepted
      ? ('<div class="mob-doc-sec">' + offerSectionNum + ' Электронный акцепт и допсоглашения</div>' +
         '<div class="mob-doc-offer-box is-locked">' +
           '<div class="mob-doc-offer-txt">Оферта акцептована сторонами и имеет силу подписанной Заявки (основание для СМР и расчётов). Одностороннее изменение сметы или сроков заблокировано.</div>' +
           addendumsHtml +
           '<button type="button" class="btn btn-sm btn-primary mob-doc-addendum-btn" id="btnMobOpenAddendum" onclick="window.openMobileAddendumModal(\'' + eid + '\')">+ Оформить допсоглашение</button>' +
         '</div>')
      : ('<div class="mob-doc-sec">' + offerSectionNum + ' Оферта и электронный акцепт</div>' +
         '<div class="mob-doc-offer-box">' +
           '<div class="mob-doc-offer-txt">Настоящая Заявка является офертой и приложением к Договору субподряда. Нажимая «Акцептовать», сторона подтверждает состав сметы, сроки и порядок оплаты (аналог простой электронной подписи).</div>' +
           '<label class="mob-doc-chk-row" for="mobOfferConfirmChk">' +
             '<input type="checkbox" id="mobOfferConfirmChk" onchange="var b=document.getElementById(\'btnMobOfferAccept\');if(b)b.disabled=!this.checked;">' +
             '<span>Подтверждаю смету, сроки и условия оплаты (электронный акцепт)</span>' +
           '</label>' +
           '<button type="button" class="btn btn-sm btn-primary mob-doc-accept-btn" id="btnMobOfferAccept" disabled onclick="window.acceptMobileOrderOffer(\'' + eid + '\')">' +
             (evalOffer.isSberStandardAuto ? 'Акцептовать (стандарт Сбер)' : 'Акцептовать заявку') +
           '</button>' +
         '</div>');

    var modal = document.createElement('div');
    modal.id = 'mobOrderDocModal';
    modal.className = 'mob-doc-modal-overlay';
    modal.addEventListener('click', function(e) {
      if (e.target === modal) window.closeMobileOrderDocument();
    });

    modal.innerHTML = '<div class="mob-doc-paper">' +
      '<div class="mob-doc-topbar">' +
        '<span class="mob-doc-topbar-lbl">ЗАЯВКА № ' + hEsc(docOrderNum) + '</span>' +
        '<button type="button" class="mob-sh-close" onclick="window.closeMobileOrderDocument()">✕</button>' +
      '</div>' +
      '<div class="mob-doc-body">' +
        '<div class="mob-doc-title">ЗАЯВКА № ' + hEsc(docOrderNum) + ' (Прил. № ' + hEsc(appNum) + ')</div>' +
        '<div class="mob-doc-sub">Оферта к Договору субподряда' + (curSub.contract_number ? (' № ' + hEsc(curSub.contract_number)) : '') + ' · Дата: ' + hEsc(created) + ' · Срок: ' + hEsc(dl) + '</div>' +
        bannerHtml +
        '<div class="mob-doc-kv-box">' +
          '<div class="mob-sh-kv"><span>Объект</span><b>' + hEsc(t.address || t.title || '—') + '</b></div>' +
          '<div class="mob-sh-kv"><span>Заказчик</span><b>' + hEsc(t.customer || '—') + '</b></div>' +
          '<div class="mob-sh-kv"><span>Подрядчик</span><b>' + hEsc(t.contractor || curSub.contractor_name || '—') + '</b></div>' +
          (curSub.installer_fio ? '<div class="mob-sh-kv"><span>Исполнитель</span><b>' + hEsc(curSub.installer_fio) + '</b></div>' : '') +
          (curSub.contract_number ? '<div class="mob-sh-kv"><span>Договор</span><b>№ ' + hEsc(curSub.contract_number) + '</b></div>' : '') +
          (sum.orderDistanceKm > 0 ? '<div class="mob-sh-kv"><span>Дорога (км)</span><b>' + sum.orderDistanceKm + ' км</b></div>' : '') +
        '</div>' +
        '<div class="mob-doc-sec">1. Смета: перечень и стоимость работ</div>' +
        rowsHtml +
        (extrasHtml ? ('<div class="mob-doc-sec">2. Дорога, ГСМ и доп. работы</div>' + extrasHtml) : '') +
        '<div class="mob-doc-sec">' + (extrasHtml ? '3.' : '2.') + ' Итого, сроки и условия оплаты</div>' +
        '<div class="mob-doc-kv-box">' +
          '<div class="mob-sh-kv is-total"><span>Итого по заявке</span><b>' + hMoney(evalOffer.currentTotal) + '</b></div>' +
          (evalOffer.addendums.length ? ('<div class="mob-sh-kv"><span>Базовая сумма (оферта)</span><b>' + hMoney(evalOffer.baseTotal) + '</b></div>') : '') +
          '<div class="mob-sh-kv"><span>Срок работ / оплаты</span><b>' + hEsc(wDays) + ' р.д. / ' + hEsc(pDays) + ' к.д.</b></div>' +
          (hasAdv ? '<div class="mob-sh-kv"><span>Аванс (' + advPct + '%)</span><b>' + hMoney(advAmt) + '</b></div>' : '') +
          '<div class="mob-sh-kv"><span>Отгрузок / ТМЦ</span><b>' + sum.shipmentsTotal + ' отгр. · ' + sum.tmcCount + ' поз.</b></div>' +
        '</div>' +
        offerSectionHtml +
      '</div>' +
      '<div class="mob-doc-actions">' +
        '<button type="button" class="mob-sh-sec-btn" onclick="window.copyMobileOrderText(\'' + eid + '\')">' + hIc('clipboard', 'se-ic-sm') + ' Копировать</button>' +
        '<button type="button" class="mob-sh-pri-btn" onclick="window.closeMobileOrderDocument()">Закрыть</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(modal);
  };

  window.acceptMobileOrderOffer = function(taskId) {
    var id = String(taskId || (typeof S !== 'undefined' && S.cardId) || '');
    if (!id) return null;
    if (typeof document !== 'undefined') {
      var chk = document.getElementById('mobOfferConfirmChk');
      if (chk && !chk.checked) {
        if (typeof showToast === 'function') showToast('Отметьте подтверждение условий оферты', 'warning');
        return null;
      }
    }
    var t = getTaskById(id) || { id: id };
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(id));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    var curSub = sum.subcontract || ((typeof window !== 'undefined' && Array.isArray(window._curCardSubcontracts))
      ? (window._curCardSubcontracts.find(function(s) { return s && String(s.task_id) === id; }) || null)
      : null);
    if (evalOffer.isAccepted && evalOffer.offer) {
      return evalOffer.offer;
    }

    var op = sum.orderParams || {};
    var ordNum = window.getMobileOrderNumber(t, id);
    var acceptedAt = new Date().toISOString();
    var userObj = (typeof S !== 'undefined' && S.user) ? S.user : {};
    var signerName = userObj.fullName || userObj.full_name || userObj.name || userObj.username || 'Представитель стороны';
    var signerRole = userObj.role || 'user';
    var wDays = op.work_days != null ? Number(op.work_days) || 5 : 5;
    var pDays = op.payment_days != null ? Number(op.payment_days) || 15 : 15;
    var hasAdv = Boolean(op.has_advance);
    var advPct = op.advance_pct != null ? Number(op.advance_pct) : 0;
    var advAmt = op.advance_amount != null ? Number(op.advance_amount) : (hasAdv ? Math.round(sum.orderTotal * (advPct / 100)) : 0);
    var mode = evalOffer.isSberStandardAuto ? 'sber_auto_standard' : 'manual_offer';
    var sigCode = window.generateMobileAcceptanceCode(ordNum, sum.orderTotal, acceptedAt);

    var offerSnapshot = {
      status: 'accepted',
      order_number: ordNum,
      appendix_num: op.appendix_num != null ? Number(op.appendix_num) : 2,
      total: Math.round(Number(sum.orderTotal || 0) * 100) / 100,
      current_total: Math.round(Number(sum.orderTotal || 0) * 100) / 100,
      work_days: wDays,
      current_work_days: wDays,
      payment_days: pDays,
      current_payment_days: pDays,
      has_advance: hasAdv,
      advance_pct: advPct,
      advance_amount: advAmt,
      lines: _cloneSafe(sum.orderLines || []),
      third_party_lines: _cloneSafe(sum.orderThirdParty || []),
      accepted_at: acceptedAt,
      accepted_by_name: signerName,
      accepted_by_role: signerRole,
      accepted_by_user_id: userObj.id || null,
      mode: mode,
      signature_code: sigCode
    };

    var st = window.getMobileOrderOfferState(id, curSub);
    _writeOfferLocal(id, { offer_acceptance: offerSnapshot, addendums: st.addendums || [] });

    if (curSub) {
      curSub.calculation_details = curSub.calculation_details || {};
      curSub.calculation_details.offer_acceptance = offerSnapshot;
      curSub.calculation_details.addendums = st.addendums || [];
      curSub.order_locked = true;
    }
    var cached = window.getMobileHubCache(id);
    if (cached && Array.isArray(cached.subcontracts)) {
      cached.subcontracts.forEach(function(sc) {
        if (sc && String(sc.task_id) === id) {
          sc.calculation_details = sc.calculation_details || {};
          sc.calculation_details.offer_acceptance = offerSnapshot;
          sc.calculation_details.addendums = st.addendums || [];
          sc.order_locked = true;
        }
      });
      window.updateMobileHubCache(id, { subcontracts: cached.subcontracts });
    }

    _syncOfferToServerBestEffort(t, id, curSub, offerSnapshot, st.addendums || [], offerSnapshot.total, sum);
    if (t.assignmentStatus !== 'accepted' && t.assignment_status !== 'accepted' && typeof window.api === 'function') {
      window.api('/tasks/' + encodeURIComponent(id) + '/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }).catch(function() { return null; });
      t.assignmentStatus = 'accepted';
      t.assignment_status = 'accepted';
    }

    if (typeof showToast === 'function') {
      showToast('✓ Заявка № ' + ordNum + ' акцептована (' + sigCode + ')', 'success');
    }
    if (typeof document !== 'undefined' && document.getElementById('mobOrderDocModal')) {
      window.openMobileOrderDocument(id);
    }
    _refreshOrderOfferViews(id);
    return offerSnapshot;
  };

  window.openMobileAddendumModal = function(taskId) {
    if (typeof document === 'undefined') return;
    var id = String(taskId || (typeof S !== 'undefined' && S.cardId) || '');
    var t = getTaskById(id) || { id: id };
    var eid = id.replace(/'/g, "\\'");
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(id));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    if (!evalOffer.isAccepted) {
      if (typeof showToast === 'function') showToast('Сначала акцептуйте основную Заявку', 'warning');
      window.openMobileOrderDocument(id);
      return;
    }

    var nextNum = evalOffer.addendums.length + 1;
    var docOrderNum = window.getMobileOrderNumber(t, id);
    var old = document.getElementById('mobAddendumModal');
    if (old) old.remove();

    var modal = document.createElement('div');
    modal.id = 'mobAddendumModal';
    modal.className = 'mob-doc-modal-overlay mob-addendum-overlay';
    modal.addEventListener('click', function(e) {
      if (e.target === modal) window.closeMobileAddendumModal();
    });

    modal.innerHTML = '<div class="mob-doc-paper mob-addendum-paper">' +
      '<div class="mob-doc-topbar">' +
        '<span class="mob-doc-topbar-lbl">ДОПСОГЛАШЕНИЕ № ' + nextNum + ' К ЗАЯВКЕ № ' + hEsc(docOrderNum) + '</span>' +
        '<button type="button" class="mob-sh-close" onclick="window.closeMobileAddendumModal()">✕</button>' +
      '</div>' +
      '<div class="mob-doc-body">' +
        '<div class="mob-doc-kv-box">' +
          '<div class="mob-sh-kv"><span>Текущая сумма</span><b>' + hMoney(evalOffer.currentTotal) + '</b></div>' +
          '<div class="mob-sh-kv"><span>Текущие сроки</span><b>' + hEsc(evalOffer.currentWorkDays) + ' р.д. / ' + hEsc(evalOffer.currentPaymentDays) + ' к.д.</b></div>' +
        '</div>' +
        '<label class="mob-add-field">' +
          '<span>Причина / основание изменений *</span>' +
          '<textarea id="mobAddReason" rows="3" placeholder="Например: добавлено алмазное бурение и 20 м кабеля на объекте"></textarea>' +
        '</label>' +
        '<label class="mob-add-field">' +
          '<span>Изменение суммы (± ₽)</span>' +
          '<input type="number" id="mobAddDelta" step="any" value="0" oninput="window._updateMobAddendumPreview(' + Number(evalOffer.currentTotal) + ')">' +
        '</label>' +
        '<div class="mob-add-preview-row" id="mobAddNewTotalPreview">Было: ' + hMoney(evalOffer.currentTotal) + ' → Станет: <b>' + hMoney(evalOffer.currentTotal) + '</b></div>' +
        '<div class="mob-add-terms-grid">' +
          '<label class="mob-add-field">' +
            '<span>Новый срок работ (р.д.)</span>' +
            '<input type="number" id="mobAddWorkDays" min="1" placeholder="' + hEsc(evalOffer.currentWorkDays) + '">' +
          '</label>' +
          '<label class="mob-add-field">' +
            '<span>Новый срок оплаты (к.д.)</span>' +
            '<input type="number" id="mobAddPayDays" min="1" placeholder="' + hEsc(evalOffer.currentPaymentDays) + '">' +
          '</label>' +
        '</div>' +
        '<label class="mob-doc-chk-row" for="mobAddConfirmChk">' +
          '<input type="checkbox" id="mobAddConfirmChk" onchange="var b=document.getElementById(\'btnMobSubmitAddendum\');if(b)b.disabled=!this.checked;">' +
          '<span>Подтверждаю условия допсоглашения (электронный акцепт ДС)</span>' +
        '</label>' +
      '</div>' +
      '<div class="mob-doc-actions">' +
        '<button type="button" class="mob-sh-sec-btn" onclick="window.closeMobileAddendumModal()">Отмена</button>' +
        '<button type="button" class="mob-sh-pri-btn" id="btnMobSubmitAddendum" disabled onclick="window.submitMobileAddendum(\'' + eid + '\')">Акцептовать ДС</button>' +
      '</div>' +
    '</div>';

    document.body.appendChild(modal);
  };

  window._updateMobAddendumPreview = function(baseTotal) {
    var deltaEl = document.getElementById('mobAddDelta');
    var prevEl = document.getElementById('mobAddNewTotalPreview');
    if (!prevEl) return;
    var delta = deltaEl ? (parseFloat(deltaEl.value) || 0) : 0;
    var nextTotal = Math.round((Number(baseTotal || 0) + delta) * 100) / 100;
    prevEl.innerHTML = 'Было: ' + hMoney(baseTotal) + ' → Станет: <b>' + hMoney(nextTotal) + '</b>';
  };

  window.submitMobileAddendum = function(taskId, directData) {
    var id = String(taskId || (typeof S !== 'undefined' && S.cardId) || '');
    if (!id) return null;
    var t = getTaskById(id) || { id: id };
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(id));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    if (!evalOffer.isAccepted || !evalOffer.offer) {
      if (typeof showToast === 'function') showToast('Нельзя оформить ДС без акцепта Заявки', 'warning');
      return null;
    }

    var reason = '';
    var delta = 0;
    var newWDays = null;
    var newPDays = null;
    if (directData && typeof directData === 'object') {
      reason = String(directData.reason || '').trim();
      delta = Number(directData.delta_amount) || 0;
      newWDays = directData.new_work_days ? Number(directData.new_work_days) : null;
      newPDays = directData.new_payment_days ? Number(directData.new_payment_days) : null;
    } else if (typeof document !== 'undefined') {
      var reasonEl = document.getElementById('mobAddReason');
      var deltaEl = document.getElementById('mobAddDelta');
      var wEl = document.getElementById('mobAddWorkDays');
      var pEl = document.getElementById('mobAddPayDays');
      var chkEl = document.getElementById('mobAddConfirmChk');
      reason = reasonEl ? String(reasonEl.value || '').trim() : '';
      delta = deltaEl ? (parseFloat(deltaEl.value) || 0) : 0;
      newWDays = (wEl && wEl.value) ? Math.max(1, parseInt(wEl.value, 10) || 0) : null;
      newPDays = (pEl && pEl.value) ? Math.max(1, parseInt(pEl.value, 10) || 0) : null;
      if (chkEl && !chkEl.checked) {
        if (typeof showToast === 'function') showToast('Подтвердите акцепт допсоглашения', 'warning');
        return null;
      }
    }

    if (!reason) {
      if (typeof showToast === 'function') showToast('Укажите причину допсоглашения', 'warning');
      return null;
    }
    var newTotal = Math.round((evalOffer.currentTotal + delta) * 100) / 100;
    if (newTotal < 0) {
      if (typeof showToast === 'function') showToast('Итоговая сумма после ДС не может быть меньше 0 ₽', 'warning');
      return null;
    }

    var nextNum = evalOffer.addendums.length + 1;
    var docOrderNum = window.getMobileOrderNumber(t, id);
    var acceptedAt = new Date().toISOString();
    var userObj = (typeof S !== 'undefined' && S.user) ? S.user : {};
    var signerName = userObj.fullName || userObj.full_name || userObj.name || userObj.username || 'Представитель стороны';
    var signerRole = userObj.role || 'user';
    var sigCode = window.generateMobileAcceptanceCode(docOrderNum, newTotal, acceptedAt, nextNum);

    var dsItem = {
      id: 'ds-' + nextNum + '-' + Date.now(),
      number: nextNum,
      reason: reason,
      delta_amount: Math.round(delta * 100) / 100,
      previous_total: evalOffer.currentTotal,
      new_total: newTotal,
      new_work_days: newWDays || null,
      new_payment_days: newPDays || null,
      accepted_at: acceptedAt,
      accepted_by_name: signerName,
      accepted_by_role: signerRole,
      accepted_by_user_id: userObj.id || null,
      signature_code: sigCode
    };

    var updatedOffer = _cloneSafe(evalOffer.offer);
    updatedOffer.current_total = newTotal;
    if (newWDays) updatedOffer.current_work_days = newWDays;
    if (newPDays) updatedOffer.current_payment_days = newPDays;
    var nextAddendums = evalOffer.addendums.concat([dsItem]);

    _writeOfferLocal(id, { offer_acceptance: updatedOffer, addendums: nextAddendums });

    var curSub = sum.subcontract || ((typeof window !== 'undefined' && Array.isArray(window._curCardSubcontracts))
      ? (window._curCardSubcontracts.find(function(s) { return s && String(s.task_id) === id; }) || null)
      : null);
    if (curSub) {
      curSub.calculation_details = curSub.calculation_details || {};
      curSub.calculation_details.offer_acceptance = updatedOffer;
      curSub.calculation_details.addendums = nextAddendums;
      curSub.calculation_details.order_params = curSub.calculation_details.order_params || {};
      if (newWDays) curSub.calculation_details.order_params.work_days = newWDays;
      if (newPDays) curSub.calculation_details.order_params.payment_days = newPDays;
      curSub.price_agreed = newTotal;
      curSub.order_locked = true;
    }
    t.price_agreed = newTotal;
    var cached = window.getMobileHubCache(id);
    if (cached && Array.isArray(cached.subcontracts)) {
      cached.subcontracts.forEach(function(sc) {
        if (sc && String(sc.task_id) === id) {
          sc.calculation_details = sc.calculation_details || {};
          sc.calculation_details.offer_acceptance = updatedOffer;
          sc.calculation_details.addendums = nextAddendums;
          sc.price_agreed = newTotal;
          sc.order_locked = true;
        }
      });
      window.updateMobileHubCache(id, { subcontracts: cached.subcontracts });
    }

    _syncOfferToServerBestEffort(t, id, curSub, updatedOffer, nextAddendums, newTotal, sum);
    if (!hIsWorker() && typeof window.api === 'function') {
      window.api('/documents/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task_id: id,
          subcontract_id: (curSub && curSub.id) || null,
          doc_type: 'other',
          doc_number: 'ДС-' + docOrderNum + '-' + nextNum,
          doc_date: acceptedAt.slice(0, 10),
          title: 'Допсоглашение № ' + nextNum + ' к Заявке № ' + docOrderNum,
          status: 'signed',
          content_html: '<h3>Допсоглашение № ' + nextNum + ' к Заявке № ' + hEsc(docOrderNum) + '</h3>' +
            '<p><b>Основание:</b> ' + hEsc(reason) + '</p>' +
            '<p><b>Сумма:</b> ' + hMoney(dsItem.previous_total) + ' → ' + hMoney(newTotal) + ' (' + sigCode + ')</p>'
        })
      }).catch(function() { return null; });
    }

    window.closeMobileAddendumModal();
    if (typeof showToast === 'function') {
      showToast('✓ Допсоглашение № ' + nextNum + ' акцептовано (' + sigCode + ')', 'success');
    }
    if (typeof document !== 'undefined' && document.getElementById('mobOrderDocModal')) {
      window.openMobileOrderDocument(id);
    }
    _refreshOrderOfferViews(id);
    return dsItem;
  };

  // ─── 7. КОМПАКТНАЯ КАРТОЧКА УСЛОВИЙ ВНУТРИ ВКЛАДКИ СМР МОНТАЖНИКА ─────────

  window.renderMobileWorkerSmrCard = function(taskId) {
    if (typeof document === 'undefined') return;
    var el = document.getElementById('mobWorkerOrderSummaryCard');
    if (!el) return;
    var id = taskId || (typeof S !== 'undefined' && S.cardId);
    var t = getTaskById(id) || {};
    if (!hIsWorker()) {
      el.innerHTML = '';
      return;
    }
    var eid = String(t.id || id || '').replace(/'/g, "\\'");
    var sum = window.computeCardHubSummary(t, window.getMobileHubCache(t.id || id));
    var evalOffer = window.evaluateMobileOrderOffer(t, sum);
    var statusBadge = evalOffer.isAccepted
      ? '<span class="mob-hub-offer-pill is-accepted">Акцепт' + (evalOffer.addendums.length ? (' · ДС ' + evalOffer.addendums.length) : '') + '</span>'
      : (evalOffer.isSberStandardAuto ? '<span class="mob-hub-offer-pill is-sber">Сбер · Стандарт</span>' : '<span class="mob-hub-offer-pill is-pending">Ожидает акцепта</span>');
    el.innerHTML = '<div class="card p mb mob-wrk-order-card">' +
      '<div class="mob-wrk-order-top">' +
        '<div>' +
          '<div class="mob-wrk-order-k">Заявка № ' + hEsc(window.getMobileOrderNumber(t, id)) + ' ' + statusBadge + '</div>' +
          '<div class="mob-wrk-order-sum">' + (evalOffer.currentTotal > 0 ? hMoney(evalOffer.currentTotal) : 'По согласованию') + '</div>' +
        '</div>' +
        '<button type="button" class="mob-hub-doc-btn" onclick="window.openMobileOrderDocument(\'' + eid + '\')">' + hIc('document', 'se-ic-xs') + '<span>' + (evalOffer.isAccepted ? 'Заявка' : 'Акцепт') + '</span></button>' +
      '</div>' +
      '<div class="mob-wrk-order-meta">' +
        '<span>Работы: <b>' + hMoney(sum.orderWorksSum) + '</b></span>' +
        '<span>Дорога/ГСМ: <b>' + (sum.orderRoadSum > 0 ? hMoney(sum.orderRoadSum) : (sum.orderDistanceKm > 0 ? (sum.orderDistanceKm + ' км') : '—')) + '</b></span>' +
        '<span>Допы: <b>' + hMoney(sum.orderExtrasSum) + '</b></span>' +
      '</div>' +
      '<div class="mob-wrk-order-pills">' +
        '<button type="button" class="mob-sh-chip" onclick="window.openMobileHubSheet(\'order\', \'' + eid + '\')">' + hIc('clipboard', 'se-ic-xs') + ' Подробнее</button>' +
        '<button type="button" class="mob-sh-chip" onclick="window.openMobileHubSheet(\'tmc\', \'' + eid + '\')">' + hIc('box', 'se-ic-xs') + ' Сверка ТМЦ</button>' +
        '<button type="button" class="mob-sh-chip" onclick="window.openMobileHubSheet(\'kj\', \'' + eid + '\')">' + hIc('portPlug', 'se-ic-xs') + ' КЖ</button>' +
        '<button type="button" class="mob-sh-chip" onclick="window.openMobileHubSheet(\'photo\', \'' + eid + '\')">' + hIc('camera', 'se-ic-xs') + ' ФО</button>' +
      '</div>' +
    '</div>';
  };
})();
