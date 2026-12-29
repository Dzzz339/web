
  window._activeSubcontractIdx = window._activeSubcontractIdx || {};
  window._setActiveSubcontract = function(taskId, idx) {
    window._activeSubcontractIdx[taskId] = idx;
    window.renderCardSmrCalculator(taskId);
  };

  window.addNewSubcontractToTask = function(taskId) {
    if (typeof window.openSplitTaskModal === 'function') {
      window.openSplitTaskModal(taskId);
    }
  };

  window.openSplitTaskModal = function(taskId) {
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (!t) return;
    var rootId = t.parentTaskId || t.parent_task_id || t.id;
    var existing = document.getElementById('_split_task_modal');
    if (existing) existing.remove();

    var modal = document.createElement('div');
    modal.id = '_split_task_modal';
    modal.className = 'modal-overlay split-modal-overlay';
    modal.innerHTML =
      '<div class="modal-box split-modal-box">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">' +
          '<h3 style="margin:0;font-size:1rem">🔀 Разделить объект ' + escHtml(rootId) + '</h3>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="splitModalCloseBtn">✕</button>' +
        '</div>' +
        '<div class="split-modal-hint">' +
          'Создастся отдельная связанная дочерняя заявка (с пустыми ценами и условиями СМР для 2-го подрядчика). ' +
          'Спецификация ТМЦ скопируется с сохранением поставщиков и цен — оставьте <b>0</b> в колонке переноса, чтобы разделить количества вручную позже, либо сразу укажите сколько перенести.<br>' +
          '<b>Кабельный журнал (КЖ) и ИД</b> останутся общими для всего объекта.' +
        '</div>' +
        '<div class="split-modal-ports-row">' +
          '<label for="splitModalPortsInput" style="font-weight:600">Портов во 2-ю заявку (план):</label>' +
          '<input type="number" min="0" id="splitModalPortsInput" class="split-modal-inp" value="0">' +
          '<label style="display:inline-flex;align-items:center;gap:5px;cursor:pointer">' +
            '<input type="checkbox" id="splitModalSubPortsChk">' +
            '<span>Вычесть из плана текущей (' + (Number(t.inOrder) || 0) + ' шт.)</span>' +
          '</label>' +
        '</div>' +
        '<div style="font-size:.78rem;font-weight:700;margin-bottom:4px">Спецификация ТМЦ для переноса во 2-ю заявку:</div>' +
        '<div id="splitModalTmcContainer" class="split-modal-table-wrap">' +
          '<div style="padding:12px;text-align:center;color:var(--text-3);font-size:.78rem">Загрузка спецификации ТМЦ…</div>' +
        '</div>' +
        '<div class="split-modal-actions mob-modal-footer">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="splitModalCancelBtn">Отмена</button>' +
          '<button type="button" class="btn btn-sm btn-primary" id="splitModalConfirmBtn">🔀 Создать 2-ю заявку</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(modal);
    var closeFn = function() { modal.remove(); };
    document.getElementById('splitModalCloseBtn').addEventListener('click', closeFn);
    document.getElementById('splitModalCancelBtn').addEventListener('click', closeFn);

    var loadedItems = [];
    api('/tasks/' + encodeURIComponent(taskId) + '/items?kind=materials')
      .then(function(items) {
        loadedItems = Array.isArray(items) ? items : [];
        var wrap = document.getElementById('splitModalTmcContainer');
        if (!wrap) return;
        if (!loadedItems.length) {
          wrap.innerHTML = '<div style="padding:10px;color:var(--text-3);font-size:.78rem">Позиций ТМЦ в заявке пока нет (будет создана пустая дочерняя заявка).</div>';
          return;
        }
        var rowsHtml = loadedItems.map(function(it) {
          var q = Number(it.quantity) || 0;
          var pr = Number(it.price_contractor || it.price_customer || 0);
          var sup = it.supplier_contractor_name || it.supplier || '—';
          return '<tr>' +
            '<td><b>' + escHtml(it.work_type || it.demand_name || 'Позиция') + '</b>' +
              (it.article_plan || it.article ? ('<div style="font-size:.7rem;color:var(--text-3)">Арт: ' + escHtml(it.article_plan || it.article) + '</div>') : '') +
            '</td>' +
            '<td>' + escHtml(sup) + '</td>' +
            '<td style="white-space:nowrap">' + window.fmtMoney(pr) + '</td>' +
            '<td style="white-space:nowrap"><b>' + q + '</b> ' + escHtml(it.unit || 'шт.') + '</td>' +
            '<td><input type="number" min="0" max="' + q + '" step="any" class="split-modal-inp js-split-transfer-qty" data-item-id="' + Number(it.id) + '" value="0"></td>' +
          '</tr>';
        }).join('');
        wrap.innerHTML =
          '<table class="split-modal-table">' +
            '<thead><tr><th>Материал / Оборудование</th><th>Поставщик</th><th>Цена</th><th>В 1-й заявке</th><th>Во 2-ю заявку</th></tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>';
      })
      .catch(function(err) {
        var wrap = document.getElementById('splitModalTmcContainer');
        if (wrap) wrap.innerHTML = '<div style="padding:10px;color:var(--red);font-size:.78rem">Ошибка загрузки ТМЦ: ' + escHtml(err.message) + '</div>';
      });

    document.getElementById('splitModalConfirmBtn').addEventListener('click', function() {
      var confirmBtn = document.getElementById('splitModalConfirmBtn');
      if (confirmBtn) { confirmBtn.disabled = true; confirmBtn.textContent = 'Создание...'; }

      var inOrderVal = parseInt(document.getElementById('splitModalPortsInput')?.value, 10) || 0;
      var subFromSource = Boolean(document.getElementById('splitModalSubPortsChk')?.checked);
      var materialTransfers = [];
      modal.querySelectorAll('.js-split-transfer-qty').forEach(function(inp) {
        var itemId = Number(inp.getAttribute('data-item-id'));
        var qtyVal = Math.max(0, parseFloat(inp.value) || 0);
        if (itemId && qtyVal > 0) {
          materialTransfers.push({ task_item_id: itemId, transfer_qty: qtyVal });
        }
      });

      api('/tasks/' + encodeURIComponent(taskId) + '/split', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          in_order: inOrderVal,
          subtractPortsFromSource: subFromSource,
          materialTransfers: materialTransfers
        })
      }).then(function(res) {
        if (!res || !res.task) throw new Error(res?.error || 'Не удалось разделить объект');
        modal.remove();
        if (typeof showToast === 'function') {
          showToast('🔀 Создана дочерняя заявка ' + res.task.id + ' (ТМЦ скопировано: ' + (res.copiedItemsCount || 0) + ' поз.)', 'success');
        }
        return api('/tasks').then(function(allTasks) {
          if (Array.isArray(allTasks)) S.tasks = allTasks;
          S.cardTab = 'items';
          if (typeof window.openCard === 'function') {
            window.openCard(res.task.id);
          } else if (typeof renderApp === 'function') {
            renderApp();
          }
        });
      }).catch(function(err) {
        if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = '🔀 Создать 2-ю заявку'; }
        alert('Ошибка разделения объекта: ' + (err.message || err));
      });
    });
  };
// public/js/subcontractWizard.js
// Интеллектуальный конструктор (Wizard) назначения подрядчика,
// калькулятор СМР по дифференцированной шкале объемов и выбор «Собственного» юрлица (КС, К10, Ультима).

(function() {
  'use strict';

  // 1. Быстрый локальный расчет СМР по правилам Алексея (шкала до 3 / более 3 портов, км сверх 10 км, шкафы)
  function calcSmrLocal(params) {
    if (typeof window.getSubcontractCalculation === 'function') {
      var dynRes = window.getSubcontractCalculation(params);
      if (dynRes && Array.isArray(dynRes.lines) && dynRes.lines.length > 0) {
        return dynRes;
      }
    }
    var ports = parseInt(params.ports, 10) || 0;
    var portType = params.portType || 'port_5e';
    var distanceKm = parseFloat(params.distanceKm) || 0;
    var cabinetType = params.cabinetType || '';
    var customPrice = (params.customPrice !== undefined && params.customPrice !== '' && params.customPrice !== null) ? parseFloat(params.customPrice) : null;

    // Если задана фиксированная/согласованная цена вручную (сценарий копирования предыдущего подряда, например 50 000 ₽):
    if (customPrice !== null && !isNaN(customPrice) && customPrice > 0 && params.pricingMode === 'custom') {
      return {
        totalAmount: customPrice,
        worksAmount: customPrice,
        transportAmount: 0,
        lines: [
          { name: params.customDesc || 'Согласованная стоимость работ (по аналогии с предыдущим подрядом)', qty: 1, unit: 'объект', price: customPrice, sum: customPrice }
        ]
      };
    }

    var portPrices = {
      port_5e: { name: 'Базовая стоимость работ 1 порт СКС 5е', t1: 3000, t2: 2500, th: 3 },
      port_6:  { name: 'Базовая стоимость работ 1 порт СКС 6',  t1: 3500, t2: 3000, th: 3 },
      port_6a: { name: 'Базовая стоимость работ 1 порт СКС 6А', t1: 3500, t2: 3000, th: 3 },
      port_optics: { name: 'Базовая стоимость работ дуплексный оптический порт', t1: 3500, t2: 3000, th: 3 },
      port_reinstall: { name: 'Демонтаж с последующим монтажом за порт', t1: 1200, t2: 1000, th: 3 },
      port_move: { name: 'Перемещение/восстановление портов в помещении', t1: 1700, t2: 1500, th: 3 }
    };

    var cabinetPrices = {
      tksh_42u: { name: 'Монтаж напольного ТКШ 42-47/48U', price: 10000 },
      tksh_32u: { name: 'Монтаж напольного ТКШ 32U', price: 8000 },
      tksh_18u: { name: 'Монтаж навесного ТКШ 18-22U', price: 6500 },
      tksh_swap: { name: 'Демонтаж старого ТКШ и монтаж в новый', price: 10000 },
      tksh_reterminate: { name: 'Перешивка портов при замене ТКШ (за порт)', price: 500 },
      tksh_demount_42u: { name: 'Демонтаж напольного ТКШ 42U', price: 7000 },
      tksh_demount_32u: { name: 'Демонтаж напольного ТКШ 24U-40U', price: 6000 },
      tksh_demount_18u: { name: 'Демонтаж навесного ТКШ до 22U', price: 5000 },
      tksh_mod_600: { name: 'Модернизация шкафа 600мм', price: 3000 },
      tksh_mod_800: { name: 'Модернизация шкафа 800мм', price: 3000 }
    };

    var lines = [];
    var worksAmount = 0;
    var transportAmount = 0;

    // Расчет по портам
    if (ports > 0) {
      var pCfg = portPrices[portType] || portPrices.port_5e;
      var unitP = ports > pCfg.th ? pCfg.t2 : pCfg.t1;
      var pSum = ports * unitP;
      lines.push({
        name: pCfg.name + (ports > pCfg.th ? ' (шкала: >3 шт)' : ' (шкала: 1-3 шт)'),
        qty: ports,
        unit: 'шт',
        price: unitP,
        sum: pSum
      });
      worksAmount += pSum;
    }

    // Расчет по шкафам
    if (cabinetType && cabinetPrices[cabinetType]) {
      var cCfg = cabinetPrices[cabinetType];
      lines.push({
        name: cCfg.name,
        qty: 1,
        unit: 'шт',
        price: cCfg.price,
        sum: cCfg.price
      });
      worksAmount += cCfg.price;
    }

    // Транспортные расходы
    if (distanceKm > 10) {
      var billableKm = Math.round(distanceKm - 10);
      var kmTariff = 12; // 12 ₽/км по прайсу из ТЗ
      var kmSum = billableKm * kmTariff;
      lines.push({
        name: 'Транспортные расходы (свыше 10 км: ' + billableKm + ' км × ' + kmTariff + ' ₽)',
        qty: billableKm,
        unit: 'км',
        price: kmTariff,
        sum: kmSum
      });
      transportAmount += kmSum;
    } else if (distanceKm > 0) {
      lines.push({
        name: 'Выезд внутри города (<10 км)',
        qty: 1,
        unit: 'выезд',
        price: 300,
        sum: 300
      });
      transportAmount += 300;
    }

    if (Array.isArray(params.extraItems) && params.extraItems.length > 0) {
      params.extraItems.forEach(function(it) {
        var name = String(it.work_name || it.name || '').trim();
        var qty = Number(it.quantity !== undefined ? it.quantity : it.qty);
        var price = Number(it.unit_price !== undefined ? it.unit_price : it.price);
        var unit = String(it.unit || 'шт').trim() || 'шт';
        if (name && isFinite(qty) && qty > 0 && isFinite(price) && price >= 0) {
          var sum = Math.round(qty * price * 100) / 100;
          lines.push({
            name: name,
            qty: qty,
            unit: unit,
            price: price,
            sum: sum
          });
          worksAmount += sum;
        }
      });
    }

    return {
      totalAmount: worksAmount + transportAmount,
      worksAmount: worksAmount,
      transportAmount: transportAmount,
      lines: lines
    };
  }

  // 2. Рендеринг единой спецификации и расчета стоимости СМР на карточке заявки
  window._taskSmrSpec = window._taskSmrSpec || {};
  window._taskThirdPartySpec = window._taskThirdPartySpec || {};

  // Функция глобальной загрузки субподрядов карточки (изолирована для мастера)
  window.loadSubcontractWizardSubcontracts = function(taskId, callback) {
    if (typeof api !== 'function') return Promise.resolve([]);
    return api('/tasks/' + encodeURIComponent(taskId) + '/subcontracts')
      .then(function(subs) {
        window._curCardSubcontracts = Array.isArray(subs) ? subs : [];
        if (typeof callback === 'function') callback(window._curCardSubcontracts);
        return window._curCardSubcontracts;
      })
      .catch(function(err) {
        console.warn('Could not load card subcontracts:', err);
        window._curCardSubcontracts = [];
        if (typeof callback === 'function') callback([]);
        return [];
      });
  };

  // Экспорт документов (Заказ-наряд, КС-2, Счет) — изолирован для мастера
  window.exportSubcontractWizardDoc = function(type, taskId, contrName) {
    var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
    var curSub = (window._curCardSubcontracts || [])[activeIdx] || (window._curCardSubcontracts || [])[0] || null;
    var subId = curSub ? curSub.id : null;
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var targetContr = (contrName && contrName.trim()) || (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';
    var docTypeMap = {
      app2: 'order_subcontract',
      act: 'act',
      invoice: 'invoice'
    };
    var dt = docTypeMap[type] || 'order_subcontract';

    if (type === 'app2' && typeof window.openDocumentEditor === 'function') {
      window.openDocumentEditor({
        templateCode: 'order_subcontract',
        taskId: taskId,
        subcontractId: subId,
        onSaved: function() {
          if (typeof window.loadCardDocuments === 'function') {
            window.loadCardDocuments(taskId);
          }
        }
      });
      return;
    }

    if (typeof api !== 'function') return;
    if (typeof showToast === 'function') showToast('Формирование документа...', 'info');
    var fallbackUrl = '/api/export/' + encodeURIComponent(type || 'app2') + '/' + encodeURIComponent(taskId) + (targetContr ? ('?contractorName=' + encodeURIComponent(targetContr)) : '');
    var fallbackName = String(taskId).replace(/\//g, '-') + '_' + (type || 'doc') + '.xlsx';

    api('/tasks/' + encodeURIComponent(taskId) + '/documents/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc_type: dt, subcontract_id: subId, contractor_name: targetContr || undefined })
    }).then(function(res) {
      if (res && res.download_url) {
        if (typeof window.openFilePreviewModal === 'function' && /\.(docx|pdf|xlsx)(\?|$)/i.test(res.download_url)) {
          window.openFilePreviewModal(null, null, res.download_url, res.title || ('Документ № ' + taskId));
        } else if (typeof window.downloadAuthFile === 'function') {
          window.downloadAuthFile(res.download_url, (res.title || (String(taskId).replace(/\//g, '-') + '_' + dt)) + '.docx');
        }
        if (typeof showToast === 'function') showToast('Документ сформирован!', 'success');
      } else if (typeof window.downloadAuthFile === 'function') {
        window.downloadAuthFile(fallbackUrl, fallbackName);
      }
    }).catch(function() {
      if (typeof window.downloadAuthFile === 'function') {
        window.downloadAuthFile(fallbackUrl, fallbackName);
      }
    });
  };

  // Модалка переключения договоров и прайс-листов подрядчика (например, К10 ↔ КС для Елагина)
  window.openContractorContractPickerModal = function(taskId, contrName) {
    var old = document.getElementById('_contr_contracts_modal');
    if (old) old.remove();

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var cName = (contrName && contrName.trim()) || (t.contractor && t.contractor.trim()) || (S.cardDraft && S.cardDraft.contractor ? S.cardDraft.contractor.trim() : '');
    if (!cName) {
      alert('Сначала назначьте исполнителя СМР!');
      return;
    }

    var cObj = (S.contractors || []).find(function(c){
      if (!c) return false;
      var cShort = (c.name_short || '').trim().toLowerCase();
      var cFull = (c.name_full || '').trim().toLowerCase();
      var cNameLower = cName.trim().toLowerCase();
      return cShort === cNameLower || cFull === cNameLower || cShort.includes(cNameLower) || cNameLower.includes(cShort);
    });
    if (!cObj) {
      var modal = document.createElement('div');
      modal.id = '_contr_contracts_modal';
      modal.className = 'modal-overlay';
      modal.innerHTML = '<div class="modal-box" style="max-width:520px;width:95%">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;border-bottom:1.5px solid var(--border);padding-bottom:.75rem">' +
          '<h3 style="margin:0;font-size:1.1rem">📑 Договор с подрядчиком</h3>' +
          '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_contr_contracts_modal\').remove()">✕</button>' +
        '</div>' +
        '<div style="padding:10px 0;font-size:.88rem;color:var(--text)">' +
          'Исполнитель <b>' + escHtml(cName) + '</b> назначен на заявку. Зарегистрировать договор и привязать прайс-лист можно в мастере поручения.' +
        '</div>' +
        '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">' +
          '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'_contr_contracts_modal\').remove()">Закрыть</button>' +
          '<button type="button" class="btn btn-primary" onclick="document.getElementById(\'_contr_contracts_modal\').remove();openSubcontractWizardModal(\'' + escHtml(taskId) + '\')">🪄 Настроить в мастере</button>' +
        '</div>' +
      '</div>';
      document.body.appendChild(modal);
      return;
    }

    var modal = document.createElement('div');
    modal.id = '_contr_contracts_modal';
    modal.className = 'modal-overlay';
    modal.innerHTML = '<div class="modal-box" style="max-width:620px;width:95%;max-height:85vh;overflow-y:auto">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;border-bottom:1.5px solid var(--border);padding-bottom:.75rem">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.1rem;display:flex;align-items:center;gap:6px">' +
            '<span>📑 Выбор договора и прайс-листа подрядчика</span>' +
          '</h3>' +
          '<div style="font-size:.78rem;color:var(--text-3);margin-top:2px">Исполнитель: <b>' + escHtml(cName) + '</b> • Заявка № <b>' + escHtml(taskId) + '</b></div>' +
        '</div>' +
        '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_contr_contracts_modal\').remove()">✕</button>' +
      '</div>' +
      '<div id="_contr_contracts_list_box" style="padding:10px;text-align:center;color:var(--text-3)">Загрузка договоров подрядчика…</div>' +
      '<div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;border-top:1px solid var(--border);padding-top:10px">' +
        '<button type="button" class="btn btn-sm btn-primary" onclick="document.getElementById(\'_contr_contracts_modal\').remove();openSubContractModal(null, ' + cObj.id + ', \'' + escHtml(taskId) + '\')" style="font-weight:700">+ Заключить новый договор</button>' +
        '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'_contr_contracts_modal\').remove()">Закрыть</button>' +
      '</div>' +
    '</div>';

    document.body.appendChild(modal);

    api('/contractors/' + cObj.id + '/contracts')
      .then(function(contracts) {
        var box = document.getElementById('_contr_contracts_list_box');
        if (!box) return;

        if (!contracts || !contracts.length) {
          box.innerHTML = '<div style="padding:24px 16px;text-align:center;color:var(--text-2)">' +
            '<div style="font-size:2rem;margin-bottom:8px">📑</div>' +
            '<div style="font-weight:700;font-size:1rem;color:var(--text);margin-bottom:4px">У подрядчика нет заключенных договоров</div>' +
            '<div style="font-size:.82rem;color:var(--text-3);max-width:420px;margin:0 auto 16px">Пока субподрядчик без договора, он не может быть назначен на объект. Заключите договор субподряда прямо сейчас:</div>' +
            '<button type="button" class="btn btn-sm btn-primary" onclick="document.getElementById(\'_contr_contracts_modal\').remove();openSubContractModal(null, ' + cObj.id + ', \'' + escHtml(taskId) + '\')" style="padding:8px 20px;font-weight:700;font-size:.88rem">+ Заключить договор субподряда</button>' +
          '</div>';
          return;
        }

        var curSub = (window._curCardSubcontracts || [])[0] || null;
        var curContractId = curSub ? curSub.contractor_contract_id : null;
        var curOwnId = t.own_company_id || (t.customer && t.customer.toLowerCase().includes('сбер') ? 2 : 1);

        box.innerHTML = '<div style="display:flex;flex-direction:column;gap:10px">' +
          contracts.map(function(c) {
            var isCurrent = (curContractId && c.id === curContractId) || (!curContractId && c.own_company_id === curOwnId);
            var dtStr = c.contract_date ? (' от ' + String(c.contract_date).slice(0,10).split('-').reverse().join('.')) : '';
            return '<div style="border:1.5px solid ' + (isCurrent ? '#3b82f6' : 'var(--border)') + ';background:' + (isCurrent ? '#eff6ff' : '#fff') + ';border-radius:8px;padding:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;text-align:left">' +
              '<div style="flex:1">' +
                '<div style="display:flex;align-items:center;gap:6px">' +
                  '<span style="font-weight:700;font-size:.9rem;color:var(--text)">№ ' + escHtml(c.contract_number) + dtStr + '</span>' +
                  (isCurrent ? '<span class="badge b-blue" style="font-size:.7rem">Текущий</span>' : '') +
                '</div>' +
                '<div style="font-size:.78rem;color:var(--text-2);margin-top:3px">' +
                  'Собственное юрлицо («Мы»): <b style="color:var(--text)">' + escHtml(c.own_company_name || 'Не указано') + '</b>' +
                '</div>' +
                '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">' +
                  'Предмет: ' + escHtml(c.subject || 'СКС и связь') + ' • Заказчик: ' + escHtml(c.customer_tag || 'Все') +
                '</div>' +
                '<div style="font-size:.74rem;color:var(--blue);margin-top:3px;font-weight:600">' +
                  '📊 Прайс-лист: ' + escHtml(c.price_list_name || 'Базовый') + ' (' + (c.price_items_count || 0) + ' позиций)' +
                '</div>' +
              '</div>' +
              '<div>' +
                '<button type="button" class="btn btn-sm ' + (isCurrent ? 'btn-ghost' : 'btn-primary') + '" onclick="window._applyContractorContract(\'' + escHtml(taskId) + '\', ' + c.id + ', ' + c.own_company_id + ', ' + (c.price_list_id || 'null') + ', \'' + escHtml(c.contract_number).replace(/'/g, "\\'") + '\', \'' + escHtml(c.contract_date || '').replace(/'/g, "\\'") + '\', \'' + escHtml(c.own_company_name || '').replace(/'/g, "\\'") + '\', ' + Number(c.price_items_count || 0) + ')" style="font-size:.78rem;white-space:nowrap">' +
                  (isCurrent ? '✓ Выбран' : 'Выбрать этот договор') +
                '</button>' +
              '</div>' +
            '</div>';
          }).join('') +
        '</div>';
      })
      .catch(function(err) {
        var box = document.getElementById('_contr_contracts_list_box');
        if (box) box.innerHTML = '<div style="color:var(--red);padding:10px">Ошибка загрузки договоров: ' + escHtml(err.message) + '</div>';
      });
  };

  window._applyContractorContract = function(taskId, contractId, ownCompanyId, priceListId, contractNumber, contractDate, ownCompanyName, priceItemsCount) {
    if (priceListId && Number(priceItemsCount) === 0) {
      if (typeof showToast === 'function') showToast('Выбранный прайс не содержит позиций. Выберите другой договор или заполните прайс.', 'error');
      return;
    }
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (t) {
      t.own_company_id = Number(ownCompanyId);
    }
    var contrName = (t && t.contractor) || '';
    var cObj = (S.contractors || []).find(function(c){ return c.name_short === contrName; });

    var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
    var targetSub = (window._curCardSubcontracts || [])[activeIdx] || (window._curCardSubcontracts || [])[0] || null;

    var payload = {
      contractor_id: cObj ? cObj.id : (targetSub ? targetSub.contractor_id : null),
      contractor_name: contrName || (targetSub ? targetSub.contractor_name : ''),
      contractor_contract_id: Number(contractId),
      own_company_id: Number(ownCompanyId),
      price_list_id: priceListId ? Number(priceListId) : null
    };

    var modal = document.getElementById('_contr_contracts_modal');
    if (modal) modal.remove();

    var url = targetSub && targetSub.id ? ('/subcontracts/' + targetSub.id) : ('/tasks/' + encodeURIComponent(taskId) + '/subcontracts');
    var method = targetSub && targetSub.id ? 'PUT' : 'POST';

    api(url, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function(saved) {
      window.loadSubcontractWizardSubcontracts(taskId, function() {
        if (typeof showToast === 'function') {
          showToast('Договор ' + contractNumber + ' (' + ownCompanyName + ') успешно зафиксирован в базе!', 'success');
        }
        window.renderCardSmrCalculator(taskId);
      });
    }).catch(function(err) {
      alert('Ошибка привязки договора: ' + (err.message || err));
    });
  };

  window._taskSmrRoundConfig = window._taskSmrRoundConfig || {};
  window._taskSmrSpecUnrounded = window._taskSmrSpecUnrounded || {};

  window._markSmrDirty = function(taskId) {
    if (typeof S !== 'undefined') {
      S.cardDraft = S.cardDraft || {};
      S.cardDraft._smrDirty = true;
      S.cardDraft._smrTaskId = taskId;
    }
    if (typeof window._ensureCardUnsavedBar === 'function') {
      window._ensureCardUnsavedBar(taskId);
    }
  };

  // Калькулятор расчета налогов и сметы (НДС 20%, 5%, 7%, УСН, Самозанятые 6%, ГПХ 13%)
  window._calculateSmrTaxes = function(baseSum, taxConfigOrMode, isTaxIncluded, taskId) {
    baseSum = Math.round((Number(baseSum) || 0) * 100) / 100;
    var mode = 'usn';
    var included = true;

    if (taxConfigOrMode && typeof taxConfigOrMode === 'object') {
      mode = taxConfigOrMode.mode || 'usn';
      included = taxConfigOrMode.included !== undefined ? !!taxConfigOrMode.included : true;
    } else if (typeof taxConfigOrMode === 'string') {
      if (isTaxIncluded !== undefined) {
        mode = taxConfigOrMode;
        included = !!isTaxIncluded;
      } else if (taxConfigOrMode.endsWith('_plus')) {
        mode = taxConfigOrMode.replace(/_plus$/, '');
        included = false;
      } else if (taxConfigOrMode.endsWith('_inc')) {
        mode = taxConfigOrMode.replace(/_inc$/, '');
        included = true;
      } else if (taxConfigOrMode === 'npd_6' || taxConfigOrMode === 'gph_13') {
        mode = taxConfigOrMode;
        included = false;
      } else {
        mode = taxConfigOrMode;
        included = true;
      }
    }

    var res = {
      mode: mode,
      taxIncluded: included,
      baseSum: baseSum,
      sumWithoutTax: baseSum,
      taxAmount: 0,
      totalWithTax: baseSum,
      unroundedTotal: baseSum,
      taxTitle: 'Без налога',
      taxRateNote: 'Не облагается (УСН / патент)',
      baseNote: 'Базовая сумма без налога'
    };

    switch (mode) {
      case 'usn':
        res.sumWithoutTax = baseSum;
        res.taxAmount = 0;
        res.totalWithTax = baseSum;
        res.taxTitle = 'Без налога';
        res.taxRateNote = 'Не облагается (УСН / патент)';
        res.baseNote = 'Полная сумма без налога';
        break;

      case 'npd_6':
        if (included) {
          res.totalWithTax = baseSum;
          res.taxAmount = Math.round(baseSum * 0.06 * 100) / 100;
          res.sumWithoutTax = Math.round((baseSum - res.taxAmount) * 100) / 100;
          res.taxTitle = 'НПД (6%)';
          res.taxRateNote = 'Включен в цену (уплачивает самозанятый)';
          res.baseNote = 'На руки самозанятому';
        } else {
          // Налог сверху (компенсация налога через деление на 1 - 0.06 = 0.94)
          res.sumWithoutTax = baseSum;
          res.totalWithTax = Math.round((baseSum / 0.94) * 100) / 100;
          res.taxAmount = Math.round((res.totalWithTax - baseSum) * 100) / 100;
          res.taxTitle = 'НПД (6%) сверху';
          res.taxRateNote = 'Компенсация налога: сумма / 0.94';
          res.baseNote = 'Согласовано чистыми на руки';
        }
        break;

      case 'osno_20':
      case 'osno_20_inc':
      case 'osno_20_plus':
        if (included) {
          res.totalWithTax = baseSum;
          res.sumWithoutTax = Math.round((baseSum / 1.20) * 100) / 100;
          res.taxAmount = Math.round((baseSum - res.sumWithoutTax) * 100) / 100;
          res.taxTitle = 'НДС (20%) в т.ч.';
          res.taxRateNote = 'Расчетная ставка 20/120';
          res.baseNote = 'Базовая стоимость без НДС';
        } else {
          res.sumWithoutTax = baseSum;
          res.taxAmount = Math.round(baseSum * 0.20 * 100) / 100;
          res.totalWithTax = Math.round((baseSum + res.taxAmount) * 100) / 100;
          res.taxTitle = 'НДС (20%) сверху';
          res.taxRateNote = 'Прямая ставка 20%';
          res.baseNote = 'Базовая стоимость без НДС';
        }
        break;

      case 'usn_5':
      case 'usn_5_inc':
      case 'usn_5_plus':
        if (included) {
          res.totalWithTax = baseSum;
          res.sumWithoutTax = Math.round((baseSum / 1.05) * 100) / 100;
          res.taxAmount = Math.round((baseSum - res.sumWithoutTax) * 100) / 100;
          res.taxTitle = 'НДС (5%) в т.ч. (УСН 2025)';
          res.taxRateNote = 'Расчетная ставка 5/105';
          res.baseNote = 'Базовая стоимость без НДС';
        } else {
          res.sumWithoutTax = baseSum;
          res.taxAmount = Math.round(baseSum * 0.05 * 100) / 100;
          res.totalWithTax = Math.round((baseSum + res.taxAmount) * 100) / 100;
          res.taxTitle = 'НДС (5%) сверху (УСН 2025)';
          res.taxRateNote = 'Прямая ставка 5%';
          res.baseNote = 'Базовая стоимость до начисления НДС';
        }
        break;

      case 'usn_7':
      case 'usn_7_inc':
      case 'usn_7_plus':
        if (included) {
          res.totalWithTax = baseSum;
          res.sumWithoutTax = Math.round((baseSum / 1.07) * 100) / 100;
          res.taxAmount = Math.round((baseSum - res.sumWithoutTax) * 100) / 100;
          res.taxTitle = 'НДС (7%) в т.ч. (УСН 2025)';
          res.taxRateNote = 'Расчетная ставка 7/107';
          res.baseNote = 'Базовая стоимость без НДС';
        } else {
          res.sumWithoutTax = baseSum;
          res.taxAmount = Math.round(baseSum * 0.07 * 100) / 100;
          res.totalWithTax = Math.round((baseSum + res.taxAmount) * 100) / 100;
          res.taxTitle = 'НДС (7%) сверху (УСН 2025)';
          res.taxRateNote = 'Прямая ставка 7%';
          res.baseNote = 'Базовая стоимость до начисления НДС';
        }
        break;

      case 'gph_13':
        if (included) {
          res.totalWithTax = baseSum;
          res.taxAmount = Math.round(baseSum * 0.13 * 100) / 100;
          res.sumWithoutTax = Math.round((baseSum - res.taxAmount) * 100) / 100;
          res.taxTitle = 'НДФЛ (13%)';
          res.taxRateNote = 'Удерживается налоговым агентом при выплате';
          res.baseNote = 'Сумма к выплате на руки';
        } else {
          res.sumWithoutTax = baseSum;
          res.totalWithTax = Math.round((baseSum / 0.87) * 100) / 100;
          res.taxAmount = Math.round((res.totalWithTax - baseSum) * 100) / 100;
          res.taxTitle = 'НДФЛ (13%) сверху';
          res.taxRateNote = 'Налог налогового агента: сумма / 0.87';
          res.baseNote = 'Согласовано чистыми на руки';
        }
        break;

      default:
        res.sumWithoutTax = baseSum;
        res.taxAmount = 0;
        res.totalWithTax = baseSum;
        break;
    }

    res.unroundedTotal = Math.round(res.totalWithTax * 100) / 100;
    var isRounded = taskId && window._taskSmrRoundConfig && !!window._taskSmrRoundConfig[taskId];
    if (isRounded) {
      res.isRounded = true;
      res.totalWithTax = Math.round(res.totalWithTax);
      res.roundDiff = Math.round((res.totalWithTax - res.unroundedTotal) * 100) / 100;
    } else {
      res.isRounded = false;
      res.roundDiff = 0;
    }

    return res;
  };

  window.fmtMoneyPrecise = function(n) {
    var num = Number(n);
    if (isNaN(num)) return '0 ₽';
    if (num === 0) return '0 ₽';
    var hasDecimals = Math.abs(num - Math.round(num)) >= 0.005;
    if (hasDecimals) {
      return num.toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ₽';
    } else {
      return Math.round(num).toLocaleString('ru-RU') + ' ₽';
    }
  };

  window._evalMathExpression = function(expr) {
    if (expr === undefined || expr === null) return 0;
    if (typeof expr === 'number') return isFinite(expr) ? (Math.round(expr * 100) / 100) : 0;
    var s = String(expr).trim();
    if (!s) return 0;

    // Убираем пробелы, неразрывные пробелы
    s = s.replace(/[\s\u00A0]/g, '');
    // Заменяем запятые на точки
    s = s.replace(/,/g, '.');

    // Функция для преобразования конструкций с процентами (+ Y% или - Y%)
    // Например: 12500 - 15% -> (12500 * (1 - (15 / 100)))
    // Или: (14963 / 1.2) - 10% -> ((14963 / 1.2) * (1 - (10 / 100)))
    function replacePercentOps(str) {
      var guard = 0;
      while (guard++ < 20) {
        var m = str.match(/([+\-*/])([0-9.]+)%/);
        if (!m) break;
        var op = m[1];
        var pctVal = m[2];
        var matchIdx = m.index;

        if (op === '*' || op === '/') {
          str = str.slice(0, matchIdx + 1) + '(' + pctVal + '/100)' + str.slice(matchIdx + m[0].length);
          continue;
        }

        var leftIdx = matchIdx - 1;
        if (leftIdx < 0) {
          str = str.slice(0, matchIdx) + '(' + op + '(' + pctVal + '/100))' + str.slice(matchIdx + m[0].length);
          continue;
        }

        var leftExpr = '';
        if (str[leftIdx] === ')') {
          var depth = 1;
          var p = leftIdx - 1;
          while (p >= 0 && depth > 0) {
            if (str[p] === ')') depth++;
            else if (str[p] === '(') depth--;
            p--;
          }
          var startIdx = p + 1;
          leftExpr = str.slice(startIdx, leftIdx + 1);
          var signFactor = op === '+' ? '+' : '-';
          var replacement = '(' + leftExpr + '*(1' + signFactor + '(' + pctVal + '/100)))';
          str = str.slice(0, startIdx) + replacement + str.slice(matchIdx + m[0].length);
        } else {
          var p = leftIdx;
          while (p >= 0 && /[0-9.]/.test(str[p])) {
            p--;
          }
          var startIdx = p + 1;
          leftExpr = str.slice(startIdx, leftIdx + 1);
          if (!leftExpr) {
            str = str.slice(0, matchIdx + 1) + '(' + pctVal + '/100)' + str.slice(matchIdx + m[0].length);
          } else {
            var signFactor = op === '+' ? '+' : '-';
            var replacement = '(' + leftExpr + '*(1' + signFactor + '(' + pctVal + '/100)))';
            str = str.slice(0, startIdx) + replacement + str.slice(matchIdx + m[0].length);
          }
        }
      }
      str = str.replace(/([0-9.]+)%/g, '($1/100)');
      return str;
    }

    s = replacePercentOps(s);

    if (!/^[0-9+\-*/.()]+$/.test(s)) {
      return null;
    }

    try {
      var fn = new Function('return (' + s + ');');
      var res = fn();
      if (typeof res !== 'number' || isNaN(res) || !isFinite(res)) {
        return null;
      }
      return Math.round(res * 100) / 100;
    } catch (e) {
      return null;
    }
  };

  // Получение конфигурации налога по заявке
  window._getTaskSmrTaxConfig = function(taskId) {
    window._taskSmrTax = window._taskSmrTax || {};
    var raw = window._taskSmrTax[taskId];
    if (raw && typeof raw === 'object' && raw.mode) {
      return {
        mode: raw.mode,
        included: raw.included !== undefined ? !!raw.included : true
      };
    }
    if (typeof raw === 'string') {
      if (raw.endsWith('_plus')) {
        return { mode: raw.replace(/_plus$/, ''), included: false };
      }
      if (raw.endsWith('_inc')) {
        return { mode: raw.replace(/_inc$/, ''), included: true };
      }
      if (raw === 'npd_6' || raw === 'gph_13') {
        return { mode: raw, included: false };
      }
      return { mode: raw, included: true };
    }

    // Определение режима по умолчанию на основе профиля назначенного подрядчика
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var curSub = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var contrName = (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';
    var contrObj = contrName ? (S.contractors || []).find(function(c){
      if (!c) return false;
      var cShort = (c.name_short || '').trim().toLowerCase();
      var cFull = (c.name_full || '').trim().toLowerCase();
      var cTarget = contrName.trim().toLowerCase();
      return cShort === cTarget || cFull === cTarget || cShort.includes(cTarget) || cTarget.includes(cShort);
    }) : null;

    var cTax = contrObj && contrObj.tax_system ? String(contrObj.tax_system).toLowerCase() : 'usn';
    if (cTax === 'npd' || cTax.includes('самозан') || cTax === 'npd_6') {
      return { mode: 'npd_6', included: false };
    }
    if (cTax === 'osno' || cTax.includes('20')) {
      return { mode: 'osno_20', included: true };
    }
    if (cTax === 'usn_5') {
      return { mode: 'usn_5', included: true };
    }
    if (cTax === 'usn_7') {
      return { mode: 'usn_7', included: true };
    }
    if (cTax === 'gph' || cTax.includes('13')) {
      return { mode: 'gph_13', included: false };
    }
    return { mode: 'usn', included: true };
  };

  window._setTaskSmrTaxConfig = function(taskId, mode, included) {
    window._taskSmrTax = window._taskSmrTax || {};
    var cur = window._getTaskSmrTaxConfig(taskId);
    if (mode !== undefined && mode !== null) cur.mode = mode;
    if (included !== undefined && included !== null) cur.included = !!included;
    window._taskSmrTax[taskId] = cur;
    if (typeof window._markSmrDirty === 'function') {
      window._markSmrDirty(taskId);
    }
    window._refreshSmrCalculations(taskId);
  };

  window._onSmrTaxModeChange = function(taskId, mode) {
    var cur = window._getTaskSmrTaxConfig(taskId);
    cur.mode = mode;
    var chk = document.getElementById('smr_tax_included_' + taskId);
    var lbl = document.getElementById('smr_tax_included_label_' + taskId);
    if (chk && lbl) {
      if (mode === 'usn') {
        chk.disabled = true;
        lbl.style.opacity = '.55';
        lbl.style.cursor = 'not-allowed';
      } else {
        chk.disabled = false;
        lbl.style.opacity = '1';
        lbl.style.cursor = 'pointer';
      }
    }
    window._setTaskSmrTaxConfig(taskId, mode, cur.included);
  };

  window._onSmrTaxIncludedChange = function(taskId, isIncluded) {
    window._setTaskSmrTaxConfig(taskId, null, isIncluded);
  };

  window._setSmrRounding = function(taskId, isRounded) {
    window._taskSmrRoundConfig = window._taskSmrRoundConfig || {};
    window._taskSmrSpecUnrounded = window._taskSmrSpecUnrounded || {};

    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId];
    if (!spec || !spec.length) return;

    var taxCfg = window._getTaskSmrTaxConfig(taskId);

    if (isRounded) {
      if (!window._taskSmrSpecUnrounded[taskId]) {
        window._taskSmrSpecUnrounded[taskId] = JSON.parse(JSON.stringify(spec));
      }
      window._taskSmrRoundConfig[taskId] = true;

      var currentBase = spec.reduce(function(a, l){ return a + (Number(l.sum) || 0); }, 0);
      var taxCalc = window._calculateSmrTaxes(currentBase, taxCfg.mode, taxCfg.included, taskId);
      var targetTotal = Math.round(taxCalc.unroundedTotal || taxCalc.totalWithTax);

      var targetBase = targetTotal;
      var mode = taxCfg.mode;
      var included = taxCfg.included;
      if (mode === 'usn_7' && !included) targetBase = Math.round((targetTotal / 1.07) * 100) / 100;
      else if (mode === 'usn_5' && !included) targetBase = Math.round((targetTotal / 1.05) * 100) / 100;
      else if (mode === 'osno_20' && !included) targetBase = Math.round((targetTotal / 1.20) * 100) / 100;
      else if (mode === 'npd_6' && !included) targetBase = Math.round((targetTotal * 0.94) * 100) / 100;
      else if (mode === 'gph_13' && !included) targetBase = Math.round((targetTotal * 0.87) * 100) / 100;

      var delta = Math.round((targetBase - currentBase) * 100) / 100;
      if (Math.abs(delta) >= 0.005) {
        var last = spec[spec.length - 1];
        last.sum = Math.round((Number(last.sum) + delta) * 100) / 100;
        if (last.qty > 0) {
          last.price = Math.round((last.sum / last.qty) * 100) / 100;
        }
      }
    } else {
      window._taskSmrRoundConfig[taskId] = false;
      if (window._taskSmrSpecUnrounded[taskId]) {
        window._taskSmrSpec[taskId] = JSON.parse(JSON.stringify(window._taskSmrSpecUnrounded[taskId]));
        delete window._taskSmrSpecUnrounded[taskId];
      }
    }

    if (typeof window._markSmrDirty === 'function') {
      window._markSmrDirty(taskId);
    }
    window._renderCardSmrTable(taskId);
  };

  // Вычисление математических выражений в ячейках сметы (по типу 1С: ввод формул прямо в поле)
  window._onSmrCellExprChange = function(taskId, idx, field, inputEl) {
    if (!inputEl) return;
    var rawVal = inputEl.value;
    var evaluated = window._evalMathExpression(rawVal);
    if (evaluated === null || evaluated < 0 || isNaN(evaluated)) {
      inputEl.style.borderColor = '#ef4444';
      inputEl.style.background = '#fef2f2';
      setTimeout(function() {
        if (inputEl) {
          inputEl.style.borderColor = '';
          inputEl.style.background = '';
        }
      }, 1500);
      return;
    }
    inputEl.value = evaluated;
    window._updateCardSmrLine(taskId, idx, field, evaluated);
  };

  // Модальное окно расчета цены позиции от согласованной общей суммы (от обратного)
  window._openBudgetDistributorModal = function(taskId, targetRowIdx) {
    var old = document.getElementById('_smr_budget_dist_modal');
    if (old) old.remove();

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var spec = (window._taskSmrSpec && window._taskSmrSpec[taskId]) || [];
    var thirdParty = (window._taskThirdPartySpec && window._taskThirdPartySpec[taskId]) || [];

    if (!spec.length) {
      alert('Сначала добавьте хотя бы одну строку в спецификацию сметы!');
      return;
    }

    targetRowIdx = (targetRowIdx !== undefined && targetRowIdx !== null && spec[targetRowIdx]) ? Number(targetRowIdx) : 0;

    // Считаем доп. расходы по объекту (проезд, проживание, бурение...)
    var totalTp = thirdParty.reduce(function(acc, tp){ return acc + (Number(tp.amount) || 0); }, 0);

    // Считаем сумму других строк сметы
    var otherRowsSum = 0;
    spec.forEach(function(l, i) {
      if (i !== targetRowIdx) {
        otherRowsSum += (Number(l.qty) || 0) * (Number(l.price) || 0);
      }
    });

    var custAmount = Number(t.amount || 0);
    var initialTotalBudget = custAmount > 0 ? custAmount : (otherRowsSum + (Number(spec[targetRowIdx].qty) || 1) * (Number(spec[targetRowIdx].price) || 0) + totalTp);
    if (!initialTotalBudget || initialTotalBudget <= 0) initialTotalBudget = 50000;

    var initialDeductions = totalTp + otherRowsSum;
    var initialQty = Number(spec[targetRowIdx].qty) || 1;

    var modal = document.createElement('div');
    modal.id = '_smr_budget_dist_modal';
    modal.className = 'modal-overlay';
    modal.style.zIndex = '10000';

    var rowOptions = spec.map(function(l, idx) {
      return '<option value="' + idx + '"' + (idx === targetRowIdx ? ' selected' : '') + '>' +
        (idx + 1) + '. ' + escHtml(l.name || 'Позиция ' + (idx + 1)) + ' (' + l.qty + ' ' + escHtml(l.unit || 'шт') + ')' +
      '</option>';
    }).join('');

    modal.innerHTML = '<div class="modal-box" style="max-width:520px;width:95%;padding:18px 20px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1.5px solid var(--border);padding-bottom:10px">' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-size:1.25rem">🧮</span>' +
          '<h3 style="margin:0;font-size:1.05rem;font-weight:700;color:var(--text)">Расчет цены от согласованной суммы</h3>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_smr_budget_dist_modal\').remove()">✕</button>' +
      '</div>' +

      '<div style="font-size:.78rem;color:var(--text-3);margin-bottom:14px">' +
        'Определение цены единицы «от обратного»: из общей суммы договора вычитаются сопутствующие расходы (транспорт, проживание, спецтехника), а остаток делится на объём.' +
      '</div>' +

      '<div style="display:flex;flex-direction:column;gap:12px">' +
        '<div>' +
          '<label style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Целевая строка сметы для подстановки цены:</label>' +
          '<select id="_smr_dist_target_row" onchange="window._onSmrBudgetDistRowChange(\'' + escHtml(taskId) + '\', this.value)" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.82rem;font-weight:600;background:#fff">' +
            rowOptions +
          '</select>' +
        '</div>' +

        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Общая сумма договора (₽):</label>' +
            '<input type="number" id="_smr_dist_total_budget" value="' + initialTotalBudget + '" step="any" oninput="window._recalcBudgetDist(\'' + escHtml(taskId) + '\')" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-weight:700;font-size:.92rem" />' +
            (custAmount > 0 ? ('<button type="button" class="btn btn-xs btn-ghost" onclick="document.getElementById(\'_smr_dist_total_budget\').value=' + custAmount + ';window._recalcBudgetDist(\'' + escHtml(taskId) + '\')" style="font-size:.7rem;padding:2px 4px;margin-top:3px;color:var(--primary)">Взять от Заказчика (' + window.fmtMoneyPrecise(custAmount) + ')</button>') : '') +
          '</div>' +

          '<div>' +
            '<label style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Вычесть расходы / логистику (₽):</label>' +
            '<input type="number" id="_smr_dist_deductions" value="' + initialDeductions + '" step="any" oninput="window._recalcBudgetDist(\'' + escHtml(taskId) + '\')" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-weight:700;font-size:.92rem" />' +
            (totalTp > 0 ? ('<button type="button" class="btn btn-xs btn-ghost" onclick="document.getElementById(\'_smr_dist_deductions\').value=' + totalTp + ';window._recalcBudgetDist(\'' + escHtml(taskId) + '\')" style="font-size:.7rem;padding:2px 4px;margin-top:3px;color:#7e22ce">Доп. расходы (' + window.fmtMoneyPrecise(totalTp) + ')</button>') : '') +
          '</div>' +
        '</div>' +

        '<div>' +
          '<label style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Количество единиц (объем работ):</label>' +
          '<input type="number" id="_smr_dist_qty" value="' + initialQty + '" min="0.001" step="any" oninput="window._recalcBudgetDist(\'' + escHtml(taskId) + '\')" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-weight:700;font-size:.92rem" />' +
        '</div>' +

        '<div id="_smr_dist_preview_box" style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px;padding:12px 14px;margin-top:4px">' +
          '<div style="font-size:.75rem;color:#166534;font-weight:600;margin-bottom:2px">Формула: (Сумма договора - Расходы) / Объём</div>' +
          '<div id="_smr_dist_formula_text" style="font-family:monospace;font-size:.84rem;color:#15803d;margin-bottom:6px">...</div>' +
          '<div style="display:flex;align-items:baseline;justify-content:space-between">' +
            '<span style="font-size:.82rem;font-weight:700;color:#166534">Расчетная цена за единицу:</span>' +
            '<span id="_smr_dist_result_price" style="font-size:1.3rem;font-weight:900;color:#15803d">0 ₽</span>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px;border-top:1px solid var(--border);padding-top:12px">' +
        '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'_smr_budget_dist_modal\').remove()">Отмена</button>' +
        '<button type="button" class="btn btn-primary" id="_smr_dist_apply_btn" onclick="window._applyBudgetDistResult(\'' + escHtml(taskId) + '\')" style="font-weight:700;padding:6px 16px">' +
          '✓ Применить цену в смету' +
        '</button>' +
      '</div>' +
    '</div>';

    document.body.appendChild(modal);
    window._recalcBudgetDist(taskId);
  };

  window._onSmrBudgetDistRowChange = function(taskId, rowIdx) {
    var spec = (window._taskSmrSpec && window._taskSmrSpec[taskId]) || [];
    var row = spec[rowIdx];
    if (row) {
      var qtyInp = document.getElementById('_smr_dist_qty');
      if (qtyInp) qtyInp.value = Number(row.qty) || 1;
      window._recalcBudgetDist(taskId);
    }
  };

  window._recalcBudgetDist = function(taskId) {
    var totalInp = document.getElementById('_smr_dist_total_budget');
    var dedInp = document.getElementById('_smr_dist_deductions');
    var qtyInp = document.getElementById('_smr_dist_qty');
    var formulaText = document.getElementById('_smr_dist_formula_text');
    var resPriceEl = document.getElementById('_smr_dist_result_price');
    var applyBtn = document.getElementById('_smr_dist_apply_btn');

    if (!totalInp || !dedInp || !qtyInp) return;

    var total = Math.max(0, parseFloat(totalInp.value) || 0);
    var ded = Math.max(0, parseFloat(dedInp.value) || 0);
    var qty = Math.max(0.001, parseFloat(qtyInp.value) || 1);

    var rem = Math.max(0, total - ded);
    var calculatedPrice = Math.round((rem / qty) * 100) / 100;

    if (formulaText) {
      formulaText.textContent = '(' + window.fmtMoneyPrecise(total) + ' - ' + window.fmtMoneyPrecise(ded) + ') / ' + qty + ' = ' + window.fmtMoneyPrecise(calculatedPrice);
    }
    if (resPriceEl) {
      resPriceEl.textContent = window.fmtMoneyPrecise(calculatedPrice);
    }
    if (applyBtn) {
      applyBtn.disabled = calculatedPrice <= 0;
    }
  };

  window._applyBudgetDistResult = function(taskId) {
    var targetRowSel = document.getElementById('_smr_dist_target_row');
    var totalInp = document.getElementById('_smr_dist_total_budget');
    var dedInp = document.getElementById('_smr_dist_deductions');
    var qtyInp = document.getElementById('_smr_dist_qty');

    if (!targetRowSel || !totalInp || !dedInp || !qtyInp) return;

    var rowIdx = parseInt(targetRowSel.value, 10);
    var total = Math.max(0, parseFloat(totalInp.value) || 0);
    var ded = Math.max(0, parseFloat(dedInp.value) || 0);
    var qty = Math.max(0.001, parseFloat(qtyInp.value) || 1);

    var rem = Math.max(0, total - ded);
    var calculatedPrice = Math.round((rem / qty) * 100) / 100;

    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId];
    if (spec && spec[rowIdx]) {
      spec[rowIdx].price = calculatedPrice;
      var priceInp = document.getElementById('smr_row_price_inp_' + taskId + '_' + rowIdx);
      if (priceInp) priceInp.value = calculatedPrice;
      window._updateCardSmrLine(taskId, rowIdx, 'price', calculatedPrice);
    }

    var m = document.getElementById('_smr_budget_dist_modal');
    if (m) m.remove();

    if (typeof showToast === 'function') {
      showToast('Цена ' + window.fmtMoneyPrecise(calculatedPrice) + ' применена в смету', 'success');
    }
  };

  function isMobileOfferLocked(taskId, optSub) {
    var isMob = typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive();
    if (!isMob || typeof window.isMobileOrderAccepted !== 'function') return false;
    var curSub = optSub || ((window._curCardSubcontracts || []).find(function(s) { return s && String(s.task_id) === String(taskId); }) || null);
    return window.isMobileOrderAccepted(taskId, curSub);
  }

  function guardMobileOfferLocked(taskId, silent) {
    if (!isMobileOfferLocked(taskId)) return false;
    if (!silent && typeof showToast === 'function') {
      showToast('Заявка акцептована — изменения возможны только через Допсоглашение', 'warning');
    }
    return true;
  }

  // Методы управления дополнительными расходами по объекту (проезд, проживание, бурильщики, спецтехника, инструмент)
  window._addThirdPartyLine = function(taskId, presetKey) {
    if (guardMobileOfferLocked(taskId)) return;
    window._taskThirdPartySpec = window._taskThirdPartySpec || {};
    if (!window._taskThirdPartySpec[taskId]) window._taskThirdPartySpec[taskId] = [];

    var presets = {
      travel: { name: 'Проезд / ГСМ / Транспортные расходы', performer: 'Транспортная компания / ГСМ', contract_info: 'Чеки / путевые', payment_type: 'through_contractor', amount: 5000 },
      hotel: { name: 'Проживание в гостинице / найм жилья', performer: 'Гостиница / наймодатель', contract_info: 'Квитанции', payment_type: 'through_contractor', amount: 7500 },
      driller: { name: 'Алмазное бурение технологических отверстий', performer: 'Специалист по бурению', contract_info: 'Договор / чек', payment_type: 'through_contractor', amount: 0 },
      lift: { name: 'Аренда автовышки с машинистом', performer: 'Оператор спецтехники', contract_info: 'Договор аренды', payment_type: 'direct', amount: 15000 },
      tools: { name: 'Аренда специнструмента / расходники', performer: 'Поставщик / Аренда', contract_info: 'Чек / накладная', payment_type: 'through_contractor', amount: 3000 },
      custom: { name: 'Дополнительные расходы по объекту', performer: 'Исполнитель / Поставщик', contract_info: 'Договор / чек', payment_type: 'through_contractor', amount: 5000 }
    };

    var item = presets[presetKey] || presets.custom;
    window._taskThirdPartySpec[taskId].push(JSON.parse(JSON.stringify(item)));
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window._renderCardSmrTable(taskId);
  };

  window._updateThirdPartyLine = function(taskId, idx, field, val) {
    if (guardMobileOfferLocked(taskId)) return;
    var list = window._taskThirdPartySpec && window._taskThirdPartySpec[taskId];
    if (!list || !list[idx]) return;
    if (field === 'amount') {
      list[idx].amount = Math.max(0, parseFloat(val) || 0);
      window._refreshSmrCalculations(taskId);
    } else {
      list[idx][field] = val;
      if (field === 'payment_type') {
        window._refreshSmrCalculations(taskId);
      }
    }
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._removeThirdPartyLine = function(taskId, idx) {
    if (guardMobileOfferLocked(taskId)) return;
    var list = window._taskThirdPartySpec && window._taskThirdPartySpec[taskId];
    if (!list) return;
    list.splice(idx, 1);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window._renderCardSmrTable(taskId);
  };


  window._getSubOrderTotalAmount = function(taskId) {
    var spec = (window._taskSmrSpec && window._taskSmrSpec[taskId]) || [];
    var thirdParty = (window._taskThirdPartySpec && window._taskThirdPartySpec[taskId]) || [];
    var totalSubAmount = 0;
    spec.forEach(function(l) {
      totalSubAmount += Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * 100) / 100;
    });
    var totalThirdPartyAmount = 0;
    thirdParty.forEach(function(tp) {
      if (tp.payment_type !== 'direct') {
        totalThirdPartyAmount += Math.round(Number(tp.amount) || 0);
      }
    });
    var taxCfg = window._getTaskSmrTaxConfig(taskId);
    var taxCalc = window._calculateSmrTaxes(totalSubAmount, taxCfg.mode, taxCfg.included, taskId);
    return Math.round((taxCalc.totalWithTax + totalThirdPartyAmount) * 100) / 100;
  };

  window._updateSubOrderFinalLabels = function(taskId) {
    var total = window._getSubOrderTotalAmount(taskId);
    var hasAdv = Boolean(document.getElementById('sub_order_has_advance_' + taskId)?.checked);
    var advPct = hasAdv ? (parseFloat(document.getElementById('sub_order_advance_pct_' + taskId)?.value) || 0) : 0;
    var advAmt = hasAdv ? (parseFloat(document.getElementById('sub_order_advance_amount_' + taskId)?.value) || 0) : 0;

    var hasInt = Boolean(document.getElementById('sub_order_has_interim_' + taskId)?.checked);
    var intPct = hasInt ? (parseFloat(document.getElementById('sub_order_interim_pct_' + taskId)?.value) || 0) : 0;
    var intAmt = hasInt ? (parseFloat(document.getElementById('sub_order_interim_amount_' + taskId)?.value) || 0) : 0;

    var finalPct = Math.max(0, 100 - advPct - intPct);
    var finalAmt = Math.max(0, total - advAmt - intAmt);

    var payDays = document.getElementById('sub_order_payment_days_' + taskId)?.value || '15';

    var elTotal = document.getElementById('sub_order_total_display_' + taskId);
    if (elTotal) elTotal.textContent = window.fmtMoneyPrecise(total);

    var elPct = document.getElementById('sub_order_final_pct_label_' + taskId);
    if (elPct) elPct.textContent = finalPct + '%';

    var elDays = document.getElementById('sub_order_payment_days_label_' + taskId);
    if (elDays) elDays.textContent = payDays;

    var elAmt = document.getElementById('sub_order_final_amount_label_' + taskId);
    if (elAmt) elAmt.textContent = window.fmtMoneyPrecise(finalAmt);
  };

  window._onSubOrderAdvanceToggle = function(taskId, checked) {
    var box = document.getElementById('sub_order_advance_box_' + taskId);
    if (box) box.classList.toggle('is-hidden', !checked);
    if (checked) {
      var pctInp = document.getElementById('sub_order_advance_pct_' + taskId);
      var amtInp = document.getElementById('sub_order_advance_amount_' + taskId);
      var pct = pctInp ? (parseFloat(pctInp.value) || 45) : 45;
      if (pctInp) pctInp.value = pct;
      var total = window._getSubOrderTotalAmount(taskId);
      if (amtInp) amtInp.value = Math.round(total * (pct / 100));
    }
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._onSubOrderAdvancePctInput = function(taskId, val) {
    var pct = parseFloat(val) || 0;
    var total = window._getSubOrderTotalAmount(taskId);
    var amtInp = document.getElementById('sub_order_advance_amount_' + taskId);
    if (amtInp) amtInp.value = Math.round(total * (pct / 100));
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._onSubOrderAdvanceAmountInput = function(taskId, val) {
    var amt = parseFloat(val) || 0;
    var total = window._getSubOrderTotalAmount(taskId);
    var pctInp = document.getElementById('sub_order_advance_pct_' + taskId);
    if (pctInp && total > 0) pctInp.value = Math.round((amt / total) * 100);
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._onSubOrderInterimToggle = function(taskId, checked) {
    var box = document.getElementById('sub_order_interim_box_' + taskId);
    if (box) box.classList.toggle('is-hidden', !checked);
    if (checked) {
      var pctInp = document.getElementById('sub_order_interim_pct_' + taskId);
      var amtInp = document.getElementById('sub_order_interim_amount_' + taskId);
      var pct = pctInp ? (parseFloat(pctInp.value) || 20) : 20;
      if (pctInp) pctInp.value = pct;
      var total = window._getSubOrderTotalAmount(taskId);
      if (amtInp) amtInp.value = Math.round(total * (pct / 100));
    }
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._onSubOrderInterimPctInput = function(taskId, val) {
    var pct = parseFloat(val) || 0;
    var total = window._getSubOrderTotalAmount(taskId);
    var amtInp = document.getElementById('sub_order_interim_amount_' + taskId);
    if (amtInp) amtInp.value = Math.round(total * (pct / 100));
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._onSubOrderInterimAmountInput = function(taskId, val) {
    var amt = parseFloat(val) || 0;
    var total = window._getSubOrderTotalAmount(taskId);
    var pctInp = document.getElementById('sub_order_interim_pct_' + taskId);
    if (pctInp && total > 0) pctInp.value = Math.round((amt / total) * 100);
    window._updateSubOrderFinalLabels(taskId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window.renderCardSmrCalculator = function(taskId) {
    var cont = document.getElementById('cardSmrCalculatorBlock');
    if (!cont) return;

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (!t) return;

    // Проверка статуса входного контроля заявки
    var isAccepted = (
      t.assignmentStatus === 'accepted' ||
      t.assignment_status === 'accepted' ||
      (t.stage_num !== undefined && t.stage_num !== null && Number(t.stage_num) > 0) ||
      (t.status && t.status !== 'new' && t.status !== 'created') ||
      (t.contractor && String(t.contractor).trim().length > 0)
    );

    var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
    var mobCanEditSmr = (typeof window.mobileRoleCan === 'function') ? window.mobileRoleCan('smr_calc_edit') : true;
    var hideSmrControls = isWorker || !mobCanEditSmr;
    var canEditSmrTech = !isWorker && (!(typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive()) || (typeof canUserEditField === 'function' && canUserEditField(S.user, 'techLink')));
    var curSubForLock = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var isOrderLocked = Boolean(curSubForLock && (curSubForLock.order_locked || curSubForLock.status === 'in_progress' || t.status === 'progress' || t.status === 'in_progress'));
    var isWorkerLocked = Boolean(isWorker && isOrderLocked);

    var curSub = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var taskContr = (t.contractor && t.contractor.trim()) || (S.cardDraft && S.cardDraft.contractor ? S.cardDraft.contractor.trim() : '');
    var contrName = taskContr || (curSub && curSub.contractor_name) || '';
    var contrObj = contrName ? (S.contractors || []).find(function(c){
      if (!c) return false;
      var cShort = (c.name_short || '').trim().toLowerCase();
      var cFull = (c.name_full || '').trim().toLowerCase();
      var cTarget = contrName.trim().toLowerCase();
      return cShort === cTarget || cFull === cTarget || cShort.includes(cTarget) || cTarget.includes(cShort);
    }) : null;

    // Инициализация спецификации СМР (одна работа = одна строка)
    if (curSub && curSub.calculation_details && Array.isArray(curSub.calculation_details.lines) && curSub.calculation_details.lines.length) {
      if (!S.cardDraft || !S.cardDraft._smrDirty) {
        window._taskSmrSpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.lines));
        if (Array.isArray(curSub.calculation_details.third_party_lines)) {
          window._taskThirdPartySpec = window._taskThirdPartySpec || {};
          window._taskThirdPartySpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.third_party_lines));
        }
        if (curSub.calculation_details.tax_details) {
          window._taskSmrTaxConfig = window._taskSmrTaxConfig || {};
          window._taskSmrTaxConfig[taskId] = {
            mode: curSub.calculation_details.tax_details.mode,
            included: curSub.calculation_details.tax_details.taxIncluded
          };
        }
      }
    }

    // Подбор типовой расценки субподрядчика для строки работы из сводной заявки
    function extractWorkLineQty(text, fallbackQty) {
      var s = String(text || '').trim();
      var m = s.match(/(?:в\s+кол-ве\s*:?\s*|[:\-]\s*)(\d+(?:[.,]\d+)?)\s*(?:шт\.?|порт(?:ов|а)?|компл\.?)?\.?\s*$/i) ||
              s.match(/\(\s*(\d+(?:[.,]\d+)?)\s*шт\.?\s*\)\s*$/i);
      if (m) {
        var q = Number(String(m[1]).replace(',', '.'));
        if (isFinite(q) && q > 0) return q;
      }
      return fallbackQty > 0 ? fallbackQty : 1;
    }

    function guessDefaultSubRate(workText, qty) {
      var s = String(workText || '').toLowerCase().replace(/ё/g, 'е');
      var q = Number(qty || 1) || 1;
      if ((s.includes('при замене') || s.includes('замене ткш') || s.includes('замене шкаф')) && s.includes('порт')) {
        return { unit: 'порт', price: 500 };
      }
      if (s.includes('новый ткш') || s.includes('новый телекоммуникационный шкаф') || (s.includes('демонтаж') && s.includes('последующим') && (s.includes('ткш') || s.includes('шкаф')))) {
        return { unit: 'шт', price: 10000 };
      }
      if ((s.includes('ткш') || s.includes('шкаф')) && s.includes('демонтаж')) {
        if (s.includes('42u')) return { unit: 'шт', price: 7000 };
        if (s.includes('32u') || s.includes('24u') || s.includes('40u')) return { unit: 'шт', price: 6000 };
        return { unit: 'шт', price: 5000 };
      }
      if (s.includes('ткш') || s.includes('шкаф')) {
        if (s.includes('42u') || s.includes('47u') || s.includes('48u')) return { unit: 'шт', price: 10000 };
        if (s.includes('32u')) return { unit: 'шт', price: 8000 };
        return { unit: 'шт', price: 6500 };
      }
      if (s.includes('перемещен') || s.includes('восстановлен')) {
        return { unit: 'порт', price: q > 3 ? 1500 : 1700 };
      }
      if (s.includes('демонтаж') && s.includes('последующ')) {
        return { unit: 'порт', price: q > 3 ? 1000 : 1200 };
      }
      if (s.includes('демонтаж')) {
        return { unit: 'порт', price: 1000 };
      }
      if (s.includes('оптич') || s.includes('волокн') || s.includes('os2') || s.includes('om3')) {
        return { unit: 'порт', price: q > 3 ? 3000 : 3500 };
      }
      if (s.includes('патч-панел') || s.includes('организатор') || s.includes('органайзер') || s.includes('вентиляторн') || s.includes('заземл')) {
        return { unit: 'шт', price: 1500 };
      }
      if (s.includes('скс') || s.includes('5е') || s.includes('5e') || s.includes('порт')) {
        return { unit: 'порт', price: q > 3 ? 2500 : 3000 };
      }
      return { unit: 'шт', price: 0 };
    }

    function buildDefaultSmrSpecLines(taskObj, cachedWorkRows) {
      var specLines = [];
      var defaultPorts = parseInt(taskObj.in_order ?? taskObj.inOrder ?? 0, 10) || 0;
      var rawItems = Array.isArray(cachedWorkRows) ? cachedWorkRows : [];

      if (rawItems.length > 0) {
        rawItems.forEach(function(it) {
          var wt = String(it.work_type || it.title || 'Монтажные работы').trim();
          var q = Number(it.quantity || it.qty || 0);
          if (!isFinite(q) || q <= 0) q = extractWorkLineQty(wt, defaultPorts || 1);
          var guess = guessDefaultSubRate(wt, q);
          specLines.push({
            name: wt,
            qty: q,
            unit: guess.unit,
            price: guess.price,
            sum: Math.round(q * guess.price * 100) / 100
          });
        });
      } else {
        var wtFull = String(taskObj.work_type || taskObj.workType || '').trim();
        var parts = wtFull ? wtFull.split(/\s*[;\n]+\s*/).map(function(p){ return p.trim(); }).filter(Boolean) : [];
        if (parts.length > 1) {
          parts.forEach(function(p) {
            var q = extractWorkLineQty(p, 1);
            var guess = guessDefaultSubRate(p, q);
            specLines.push({
              name: p,
              qty: q,
              unit: guess.unit,
              price: guess.price,
              sum: Math.round(q * guess.price * 100) / 100
            });
          });
        } else {
          var isSber = (taskObj.customer || '').toLowerCase().includes('сбер') || (taskObj.id && String(taskObj.id).includes('СЗБ'));
          var qSingle = parts.length === 1 ? extractWorkLineQty(parts[0], defaultPorts) : defaultPorts;
          var pPrice = qSingle > 3 ? 2500 : 3000;
          var defaultLineName = isSber
            ? (parts[0] || ('Базовая стоимость работ 1 порт СКС 5е' + (qSingle > 3 ? ' (шкала >3 шт)' : ' (шкала 1-3 шт)')))
            : (wtFull || 'Монтаж СКС и линий связи');
          var gSingle = guessDefaultSubRate(defaultLineName, qSingle);
          var rateSingle = gSingle.price || pPrice;
          specLines.push({
            name: defaultLineName,
            qty: qSingle,
            unit: gSingle.unit || 'порт',
            price: rateSingle,
            sum: Math.round(qSingle * rateSingle * 100) / 100
          });
        }
      }

      var km = parseFloat(taskObj.distance_km || taskObj.distanceKm || 0);
      if (km > 10 && km <= 2000) {
        var billableKm = Math.round(km - 10);
        specLines.push({
          name: 'Транспортные расходы (компенсация проезда авто свыше 10 км: ' + billableKm + ' км × 12 ₽)',
          qty: billableKm,
          unit: 'км',
          price: 12,
          sum: billableKm * 12
        });
      } else if (km > 0 && km <= 10) {
        specLines.push({
          name: 'Выезд внутри города (<10 км)',
          qty: 1,
          unit: 'выезд',
          price: 300,
          sum: 300
        });
      }
      return specLines;
    }

    window._taskWorkItemsCache = window._taskWorkItemsCache || {};
    window._taskWorkItemsLoading = window._taskWorkItemsLoading || {};
    var hasSavedSubLines = Boolean(curSub && curSub.calculation_details && Array.isArray(curSub.calculation_details.lines) && curSub.calculation_details.lines.length);
    if (!hasSavedSubLines && (!S.cardDraft || !S.cardDraft._smrDirty) && !window._taskWorkItemsCache[taskId] && !window._taskWorkItemsLoading[taskId]) {
      window._taskWorkItemsLoading[taskId] = true;
      api('/tasks/' + encodeURIComponent(taskId) + '/items?kind=works').then(function(workRows) {
        window._taskWorkItemsLoading[taskId] = false;
        window._taskWorkItemsCache[taskId] = Array.isArray(workRows) ? workRows : [];
        if (window._taskWorkItemsCache[taskId].length > 0 && (!S.cardDraft || !S.cardDraft._smrDirty)) {
          delete window._taskSmrSpec[taskId];
          if (document.getElementById('cardSmrCalculatorBlock')) {
            window.renderCardSmrCalculator(taskId);
          }
        }
      }).catch(function() {
        window._taskWorkItemsLoading[taskId] = false;
        window._taskWorkItemsCache[taskId] = [];
      });
    }

    if (!window._taskSmrSpec[taskId] || !window._taskSmrSpec[taskId].length) {
      if (hasSavedSubLines) {
        window._taskSmrSpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.lines));
      } else {
        window._taskSmrSpec[taskId] = buildDefaultSmrSpecLines(t, window._taskWorkItemsCache[taskId]);
      }
    }

    // Инициализация спецификации дополнительных расходов (бурильщики, проживание, спецтехника)
    if (!window._taskThirdPartySpec[taskId]) {
      if (curSub && curSub.calculation_details && Array.isArray(curSub.calculation_details.third_party_lines)) {
        window._taskThirdPartySpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.third_party_lines));
      } else {
        window._taskThirdPartySpec[taskId] = [];
      }
    }

    // Инициализация налогового режима сметы СМР
    window._taskSmrTax = window._taskSmrTax || {};
    if (!window._taskSmrTax[taskId]) {
      var savedTaxDetails = (curSub && curSub.calculation_details && curSub.calculation_details.tax_details) ||
                            (t.rawData && t.rawData.smrTaxDetails);
      if (savedTaxDetails) {
        if (typeof savedTaxDetails === 'object' && savedTaxDetails.mode) {
          window._taskSmrTax[taskId] = {
            mode: savedTaxDetails.mode,
            included: savedTaxDetails.taxIncluded !== undefined ? !!savedTaxDetails.taxIncluded : (savedTaxDetails.mode !== 'npd_6' && savedTaxDetails.mode !== 'gph_13')
          };
        } else if (typeof savedTaxDetails === 'string') {
          window._taskSmrTax[taskId] = savedTaxDetails;
        }
      } else {
        window._taskSmrTax[taskId] = window._getTaskSmrTaxConfig(taskId);
      }
    }

    // Определяем привязанное собственное юрлицо («Мы» / Генподрядчик)
    var curOwnId = t.own_company_id || (t.customer && t.customer.toLowerCase().includes('сбер') ? 2 : 1);
    var ownList = S.ownCompanies || [];

    var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
    if (activeIdx >= (window._curCardSubcontracts || []).length) activeIdx = 0;
    if (window._curCardSubcontracts && window._curCardSubcontracts.length > 0) {
      curSub = window._curCardSubcontracts[activeIdx];
    }

    var hasContract = Boolean(curSub && curSub.contractor_contract_id);
    var contractTitle = hasContract
      ? ('№ ' + escHtml(curSub.contract_number) + (curSub.contract_date ? (' от ' + escHtml(String(curSub.contract_date).slice(0,10).split('-').reverse().join('.'))) : '') + (curSub.own_company_name ? ' (' + escHtml(curSub.own_company_name) + ')' : ''))
      : '<span style="color:#b45309;font-weight:700">⚠️ Договор не выбран</span>';

    var priceTitle = (curSub && curSub.price_list_name)
      ? escHtml(curSub.price_list_name)
      : (hasContract ? 'По соглашению к договору' : '<span style="color:var(--text-3)">Не привязан</span>');

    // Адрес и маршрут на Яндекс.Картах
    var taskAddr = String(t.address || '').trim();
    var taskReg = String(t.region || '').trim();
    var baseCity = taskReg ? ('г. ' + taskReg.replace(/область|обл\.|край|респ\.|республика/gi, '').trim()) : 'База';
    var yandexRouteUrl = 'https://yandex.ru/maps/?rtext=' + encodeURIComponent(baseCity) + '~' + encodeURIComponent(taskAddr || taskReg) + '&rtt=auto';

    // Баннер ожидания входного контроля ПМ
    var pendingBannerHtml = !isAccepted ? (
      '<div style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:8px;padding:12px;margin-bottom:12px;display:flex;align-items:center;gap:12px">' +
        '<div style="font-size:1.6rem">⏳</div>' +
        '<div style="flex:1">' +
          '<div style="font-weight:700;color:#92400e;font-size:.88rem">Заявка ожидает входного контроля ПМ</div>' +
          '<div style="font-size:.78rem;color:#b45309;margin-top:2px">' +
            'Назначение подрядчика и утверждение сметы СМР станут активны после подтверждения заявки на вкладке «Информация» (Шаг 1: проверка технической информации).' +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-primary" onclick="if(window.switchCardTab)window.switchCardTab(\'main\');else if(window.setCardTab)window.setCardTab(\'main\')" style="font-size:.78rem;white-space:nowrap">📋 Перейти к подтверждению →</button>' +
      '</div>'
    ) : '';

    // Баннер технических материалов и схем Заказчика для подрядчика
    var techLink = t.tech_link || t.techLink || (t.rawData && (t.rawData['Ссылка на тех. инфу'] || t.rawData['Ссылка на тех.инфу'] || t.rawData['Ссылка на диск'])) || '';
    var materialsTaskBanner = '<div id="_materials_task_banner_' + escHtml(taskId) + '" class="smr-materials-banner" style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px;padding:10px 14px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
      '<div class="smr-materials-head" style="display:flex;align-items:center;gap:10px">' +
        '<span class="smr-materials-ic" style="font-size:1.3rem">📁</span>' +
        '<div>' +
          '<div class="smr-materials-title" style="font-weight:700;color:#166534;font-size:.84rem">Файлы и документация ТЗ для субподрядчика</div>' +
          '<div class="smr-materials-sub" style="font-size:.74rem;color:#15803d">Папка на Cloud StockEasy / Яндекс.Диске с исходниками и проектом</div>' +
        '</div>' +
      '</div>' +
      '<div class="smr-materials-actions" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
        (techLink
          ? ('<a href="' + escHtml(techLink) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost smr-tech-open-btn" style="color:#166534;border:1px solid #86efac;font-size:.76rem;font-weight:700">↗ Открыть папку ТЗ на Облаке</a>')
          : ('<span class="smr-tech-empty" style="font-size:.75rem;color:var(--text-3)">Папка не привязана</span>' + (canEditSmrTech ? '<button type="button" class="btn btn-sm btn-ghost smr-tech-create-btn" onclick="window.editCardTechLink(\'' + escHtml(taskId) + '\')" style="color:#16a34a;border:1px dashed #86efac;font-size:.76rem;font-weight:700">⚡ Создать на Облаке</button>' : ''))) +
        (canEditSmrTech ? '<button type="button" class="btn btn-sm btn-ghost smr-tech-edit-btn" onclick="window.editCardTechLink(\'' + escHtml(taskId) + '\')" style="font-size:.76rem">✏️ ' + (techLink ? 'Изменить' : 'Ввести вручную') + '</button>' : '') +
        (techLink ? ('<button type="button" class="btn btn-sm btn-ghost smr-tech-copy-btn" onclick="window.shareTechLinkWithContractor(\'' + escHtml(taskId) + '\')" style="font-size:.76rem" title="Скопировать ссылку для отправки субподрядчику">📋 Скопировать ссылку</button>') : '') +
      '</div>' +
    '</div>';

    var allCardSubs = window._curCardSubcontracts || [];
    var mismatchedSubs = (!isWorker && taskContr) ? allCardSubs.filter(function(s) {
      if (!s || String(s.task_id) !== String(taskId)) return false;
      var st = String(s.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'replaced' || st === 'closed') return false;
      var sName = String(s.contractor_name || '').trim().toLowerCase();
      var tName = taskContr.trim().toLowerCase();
      return Boolean(sName && tName && sName !== tName && !sName.includes(tName) && !tName.includes(sName));
    }) : [];

    var contrMismatchBannerHtml = mismatchedSubs.length > 0 ? (
      '<div id="_smr_mismatch_banner_' + escHtml(taskId) + '" style="background:#fff7ed;border:1.5px solid #fdba74;border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<div style="font-size:.82rem;color:#9a3412;line-height:1.4">' +
          '<b>⚠️ Обнаружено расхождение подрядчиков:</b> в заявке указан «<b>' + escHtml(taskContr) + '</b>», но ниже активно поручение на другого подрядчика: ' +
          mismatchedSubs.map(function(ms) {
            return '<b>«' + escHtml(ms.contractor_name || 'Подрядчик') + '»</b> (#' + ms.id + ')';
          }).join(', ') +
        '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          mismatchedSubs.map(function(ms) {
            return '<button type="button" class="btn btn-xs btn-ghost js-close-mismatched-sub-btn" data-sub-id="' + Number(ms.id) + '" style="border:1.5px solid #f97316;color:#c2410c;font-weight:700;padding:4px 10px">✖ Закрыть поручение #' + Number(ms.id) + '</button>';
          }).join('') +
        '</div>' +
      '</div>'
    ) : '';

    var multiSubTabsHtml = '';

    var workerSmrNoticeHtml = isWorker
      ? '<div style="margin-top:6px;padding:6px 10px;background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;font-size:.76rem;color:#1e40af">ℹ️ Смета составлена исходя из типовых цен по региону либо по утверждённому сторонами прайсу. Изменение условий приведёт к созданию нового соглашения / договора.</div>'
      : '';

    var contrHeaderHtml = contrName ? (
      multiSubTabsHtml +
      '<div class="smr-contr-box" style="background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;padding:12px;margin-bottom:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px">' +
          '<div style="flex:1">' +
            '<div style="font-size:.72rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Исполнитель СМР на объекте</div>' +
            '<div style="font-size:1.1rem;font-weight:700;color:var(--text);margin-top:2px"><span class="mob-hide-on-mobile">🏢 </span>' + escHtml(contrName) + '</div>' +
            '<div style="font-size:.78rem;color:var(--text-2);margin-top:2px;display:flex;gap:12px;flex-wrap:wrap">' +
              (contrObj && contrObj.inn ? ('<span>ИНН: <b>' + escHtml(contrObj.inn) + '</b></span>') : '') +
              (contrObj && contrObj.phone ? ('<span>Тел: <a href="tel:' + escHtml(contrObj.phone.replace(/[^\d+]/g,'')) + '" style="color:var(--green);font-weight:600">' + escHtml(contrObj.phone) + '</a></span>') : '') +
              '<span>Договор: <b style="color:var(--blue)">' + contractTitle + '</b></span>' +
              '<span>Прайс: <b>' + priceTitle + '</b></span>' +
              (function() {
                var cSpecs = (S.specialists || []).filter(function(sp) {
                  if (!sp) return false;
                  var spOrg = (sp.contractor_name || sp.organization || sp.company || '').trim().toLowerCase();
                  var cNameL = (contrName || '').trim().toLowerCase();
                  return cNameL && spOrg && (spOrg === cNameL || spOrg.includes(cNameL) || cNameL.includes(spOrg));
                });
                if (cSpecs.length > 0) {
                  return '<span class="badge b-green" style="font-size:.72rem" title="Монтажники привязаны к исполнителю"><span class="mob-hide-on-mobile">👷 </span>Бригада: ' + cSpecs.length + ' чел.</span>';
                }
                if (hideSmrControls) return '';
                return '<span class="badge b-orange" style="font-size:.72rem;background:#fffbeb;color:#b45309;border:1px solid #fde68a" title="Не указан список сотрудников для писем на допуск"><span class="mob-hide-on-mobile">⚠️ </span>Бригада не указана</span> <button type="button" class="btn-link" onclick="openAccessLetterModal(\'' + escHtml(taskId) + '\')" style="font-size:.72rem;color:var(--blue);text-decoration:underline">+ Добавить монтажников</button>';
              })() +
            '</div>' +
            workerSmrNoticeHtml +
          '</div>' +
          (!hideSmrControls ? (
            '<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="openContractorPicker(\'' + escHtml(taskId) + '\')" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : '') + ' style="font-size:.78rem;font-weight:600"><span class="mob-hide-on-mobile">🔍 </span>Сменить исполнителя</button>' +
              (hasContract ? (
                '<button type="button" class="btn btn-sm btn-ghost" onclick="window.openContractorContractPickerModal(\'' + escHtml(taskId) + '\',\'' + escHtml(contrName) + '\')" style="font-size:.78rem;color:var(--blue);font-weight:700" title="Просмотреть или сменить договор"><span class="mob-hide-on-mobile">📑 </span>Договор: ' + escHtml(curSub.contract_number) + '</button>'
              ) : (
                '<button type="button" class="btn btn-sm btn-primary" onclick="window.openContractorContractPickerModal(\'' + escHtml(taskId) + '\',\'' + escHtml(contrName) + '\')" style="font-size:.78rem;font-weight:700;box-shadow:0 1px 3px rgba(37,99,235,0.2)" title="Выбрать действующий договор или заключить новый"><span class="mob-hide-on-mobile">📑 </span>Выбрать договор субподряда</button>'
              )) +
              '<button type="button" class="btn btn-sm btn-ghost" style="color:var(--red);border:1px solid #fca5a5;font-size:.78rem" onclick="if(window.removeContractorFromTask)window.removeContractorFromTask(\'' + escHtml(taskId) + '\')"><span class="mob-hide-on-mobile">❌ </span>Убрать</button>' +
            '</div>'
          ) : '') +
        '</div>' +
      '</div>'
    ) : (hideSmrControls ? (
      '<div style="background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;padding:12px;margin-bottom:12px">' +
        '<div style="font-size:.72rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Исполнитель СМР на объекте</div>' +
        '<div style="font-size:1.05rem;font-weight:700;color:var(--text);margin-top:2px"><span class="mob-hide-on-mobile">👷 </span>' + (isWorker ? escHtml((S.user && (S.user.fullName || S.user.username)) || 'Монтажник') : 'Не назначен') + '</div>' +
        workerSmrNoticeHtml +
      '</div>'
    ) : (
      '<div class="smr-unassigned-banner" style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:8px;padding:12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">' +
        '<div>' +
          '<div style="font-weight:700;color:#92400e;font-size:.9rem">Исполнитель СМР еще не назначен</div>' +
          '<div style="font-size:.78rem;color:#b45309;margin-top:2px">' + (!isAccepted ? 'Назначение подрядчика станет доступно после входного контроля заявки' : 'Назначьте подрядчика для расчета сметы и формирования Заказа') + '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-primary" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="openSubcontractWizardModal(\'' + escHtml(taskId) + '\')"') + '>+ Назначить исполнителя</button>' +
      '</div>'
    ));

    var isContractorAdmin = Boolean(typeof S !== 'undefined' && S.user && String(S.user.role || '').toLowerCase() === 'contractor_admin');
    var orgInstallerAssignHtml = '';
    if (isContractorAdmin) {
      if (!S._myTeamLoaded && !S._myTeamLoading) {
        S._myTeamLoading = true;
        api('/contractor-portal/team').then(function(res) {
          S._myTeamLoading = false;
          S._myTeamLoaded = true;
          if (res && !res.error) {
            S._myTeamContractor = res.contractor || null;
            S._myTeamSpecialists = Array.isArray(res.specialists) ? res.specialists : [];
          }
          if (window.renderCardSmrCalculator) window.renderCardSmrCalculator(taskId);
        }).catch(function() {
          S._myTeamLoading = false;
          S._myTeamLoaded = true;
        });
      }
      var orgSpecs = S._myTeamSpecialists || [];
      var curSpecId = (curSub && curSub.specialist_id) ? String(curSub.specialist_id) : '';
      var orgSpecOptions = '<option value="">— Не назначен —</option>' + orgSpecs.map(function(sp) {
        var selAttr = (curSpecId && String(sp.id) === curSpecId) ? ' selected' : '';
        return '<option value="' + sp.id + '"' + selAttr + '>' + escHtml(sp.full_name) + (sp.phone ? ' (' + escHtml(sp.phone) + ')' : '') + '</option>';
      }).join('');
      orgInstallerAssignHtml = '<div id="org_assign_installer_box_' + escHtml(taskId) + '" style="background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">' +
        '<div>' +
          '<div style="font-size:.74rem;color:var(--text-3);text-transform:uppercase;font-weight:700">👷 Монтажник вашей организации на объекте</div>' +
          '<div style="font-size:.86rem;margin-top:2px">Текущий исполнитель: <b>' + escHtml((curSub && curSub.installer_fio) || 'Не назначен') + '</b></div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<label for="org_assign_spec_sel_' + escHtml(taskId) + '" style="font-size:.78rem;color:var(--text-2)">Выбрать:</label>' +
          '<select class="select" id="org_assign_spec_sel_' + escHtml(taskId) + '">' + orgSpecOptions + '</select>' +
          '<button type="button" class="btn btn-sm btn-primary" id="org_assign_spec_save_' + escHtml(taskId) + '">Сохранить назначение</button>' +
        '</div>' +
      '</div>';
    }

    var html = '<div class="card p smr-card-shell" style="margin-bottom:1rem;border:1.5px solid var(--border);background:#fff">' +
      '<div class="smr-part-spec-head" data-smr-part="spec">' +
        '<div class="smr-card-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.85rem">' +
          '<div>' +
            '<div class="sec-title" style="margin:0;font-size:1.05rem;display:flex;align-items:center;gap:6px">' +
              '<span><span class="mob-hide-on-mobile">🛠️ </span>Спецификация и расчет стоимости СМР</span>' +
              '<span class="smr-hdr-badges" style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap">' +
                '<span class="badge b-blue" style="font-size:.72rem">Прайс-лист</span>' +
                '<span style="font-size:.8rem;font-weight:600;color:var(--blue);margin-left:4px">· Заявка (соглашение) к договору</span>' +
              '</span>' +
            '</div>' +
            '<div class="smr-hdr-subtitle" style="font-size:.78rem;color:var(--text-3);margin-top:2px">Единый расчет: одна работа = одна строка, компенсация проезда и сопоставление с договором Заказчика</div>' +
          '</div>' +
          '<div class="smr-hdr-route" style="display:flex;gap:6px;align-items:center">' +
            (taskAddr ? ('<a href="' + escHtml(yandexRouteUrl) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost smr-route-btn" style="color:#2563eb;font-weight:600;font-size:.76rem" title="Построить маршрут и замерить километраж в Яндекс.Картах"><span class="mob-hide-on-mobile">📍 </span>Маршрут (Яндекс.Карты)</a>') : '') +
          '</div>' +
        '</div>' +

        pendingBannerHtml +
        materialsTaskBanner +
        contrMismatchBannerHtml +
        contrHeaderHtml +
        orgInstallerAssignHtml +
      '</div>' +

      // Контейнер с таблицей спецификации
      '<div id="card_smr_spec_table_box"></div>' +
    '</div>';

    cont.innerHTML = html;
    if (!isWorker) {
      cont.querySelectorAll('.js-close-mismatched-sub-btn').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var subId = Number(btn.getAttribute('data-sub-id'));
          if (!subId) return;
          btn.disabled = true;
          btn.textContent = 'Закрытие...';
          api('/subcontracts/' + subId, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: 'replaced' })
          }).then(function(res) {
            if (res && res.error) {
              btn.disabled = false;
              btn.textContent = '✖ Закрыть поручение #' + subId;
              return alert(res.error);
            }
            if (typeof showToast === 'function') showToast('✅ Лишнее поручение #' + subId + ' закрыто', 'success');
            if (typeof window.loadCardSubcontracts === 'function') {
              window.loadCardSubcontracts(taskId);
            } else if (typeof window.loadSubcontractWizardSubcontracts === 'function') {
              window.loadSubcontractWizardSubcontracts(taskId, function() {
                window.renderCardSmrCalculator(taskId);
              });
            }
          }).catch(function(err) {
            btn.disabled = false;
            btn.textContent = '✖ Закрыть поручение #' + subId;
            alert('Ошибка закрытия поручения: ' + (err.message || err));
          });
        });
      });
    }
    if (isContractorAdmin) {
      var saveAssignBtn = document.getElementById('org_assign_spec_save_' + taskId);
      var selAssignEl = document.getElementById('org_assign_spec_sel_' + taskId);
      if (saveAssignBtn && selAssignEl) {
        saveAssignBtn.addEventListener('click', function() {
          var chosenSpecId = selAssignEl.value ? parseInt(selAssignEl.value, 10) : null;
          saveAssignBtn.disabled = true;
          api('/contractor-portal/tasks/' + encodeURIComponent(taskId) + '/assign-installer', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ specialist_id: chosenSpecId })
          }).then(function(res) {
            saveAssignBtn.disabled = false;
            if (res && res.error) return alert(res.error);
            if (typeof showToast === 'function') showToast('✅ Монтажник на объект назначен', 'success');
            if (typeof window.loadCardSubcontracts === 'function') window.loadCardSubcontracts(taskId);
          }).catch(function(err) {
            saveAssignBtn.disabled = false;
            alert('Ошибка назначения монтажника: ' + (err.message || err));
          });
        });
      }
    }
    window._renderCardSmrTable(taskId);
  };

  // 3. Рендеринг таблицы спецификации СМР и привлеченных третьих лиц
  window._renderCardSmrTable = function(taskId) {
    var box = document.getElementById('card_smr_spec_table_box');
    if (!box) return;

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var isAccepted = (
      t.assignmentStatus === 'accepted' ||
      t.assignment_status === 'accepted' ||
      (t.stage_num !== undefined && t.stage_num !== null && Number(t.stage_num) > 0) ||
      (t.status && t.status !== 'new' && t.status !== 'created') ||
      (t.contractor && String(t.contractor).trim().length > 0)
    );

    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId] ? window._taskSmrSpec[taskId] : [];
    var thirdParty = window._taskThirdPartySpec && window._taskThirdPartySpec[taskId] ? window._taskThirdPartySpec[taskId] : [];

    var curOwnId = t.own_company_id || (t.customer && t.customer.toLowerCase().includes('сбер') ? 2 : 1);
    var ownList = S.ownCompanies || [];
    var curSub = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
    var mobCanEditSmr = (typeof window.mobileRoleCan === 'function') ? window.mobileRoleCan('smr_calc_edit') : true;
    var isOrderLocked = Boolean(curSub && (curSub.order_locked || curSub.status === 'in_progress' || t.status === 'progress' || t.status === 'in_progress'));
    var isOfferAcceptedLock = isMobileOfferLocked(taskId, curSub);
    var isWorkerLocked = Boolean(isWorker && (isOrderLocked || isOfferAcceptedLock));
    var isSmrLockedForUi = isWorkerLocked || !mobCanEditSmr || isOfferAcceptedLock;
    var hideSmrControls = isWorker || !mobCanEditSmr;
    var contrName = (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';

    var contrObj = contrName ? (S.contractors || []).find(function(c){
      if (!c) return false;
      var cShort = (c.name_short || '').trim().toLowerCase();
      var cFull = (c.name_full || '').trim().toLowerCase();
      var cTarget = contrName.trim().toLowerCase();
      return cShort === cTarget || cFull === cTarget || cShort.includes(cTarget) || cTarget.includes(cShort);
    }) : null;

    var cTax = contrObj && contrObj.tax_system ? String(contrObj.tax_system).toLowerCase() : 'usn';
    var cTaxLabelsMap = {
      usn: 'УСН (Без НДС)',
      osno: 'ОСНО (НДС 20%)',
      npd: 'Самозанятый (НПД 6%)',
      usn_5: 'УСН (НДС 5%)',
      usn_7: 'УСН (НДС 7%)',
      gph: 'Физлицо (ГПХ 13%)'
    };
    var cTaxLabel = cTaxLabelsMap[cTax] || 'УСН (Без НДС)';
    var contrTaxHint = contrName ? (contrName + ' (по профилю: ' + cTaxLabel + ')') : 'Исполнитель еще не назначен (по умолч. УСН)';

    var taxCfg = window._getTaskSmrTaxConfig(taskId);
    var curTaxMode = taxCfg.mode;
    var isTaxIncluded = taxCfg.included;

    var taxOptions = [
      { v: 'usn',     l: 'Без НДС (УСН / патент)' },
      { v: 'npd_6',   l: 'Самозанятый (НПД 6%)' },
      { v: 'osno_20', l: 'ОСНО (НДС 20%)' },
      { v: 'usn_5',   l: 'УСН (НДС 5%)' },
      { v: 'usn_7',   l: 'УСН (НДС 7%)' },
      { v: 'gph_13',  l: 'Физлицо ГПХ (НДФЛ 13%)' }
    ];

    var totalSubAmount = 0;
    var rowsHtml = spec.map(function(l, idx) {
      var rowSum = Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * 100) / 100;
      totalSubAmount += rowSum;
      return '<tr class="smr-spec-row" style="border-bottom:1px solid var(--border);font-size:.82rem">' +
        '<td class="smr-cell smr-cell-num" data-label="№" style="padding:6px 8px;font-weight:600;color:var(--text-3);text-align:center">' + (idx + 1) + '</td>' +
        '<td class="smr-cell smr-cell-name" data-label="Наименование" style="padding:6px 8px">' +
          '<input type="text" value="' + escHtml(l.name || '') + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:100%;min-width:240px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;font-weight:600;font-size:.82rem" placeholder="Наименование работы / позиции" oninput="window._updateCardSmrLine(\'' + escHtml(taskId) + '\', ' + idx + ', \'name\', this.value)">' +
        '</td>' +
        '<td class="smr-cell smr-cell-unit" data-label="Ед." style="padding:6px 8px;text-align:center;color:var(--text-2)">' +
          '<input type="text" value="' + escHtml(l.unit || 'шт') + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:48px;padding:3px 4px;border:1px solid var(--border);border-radius:4px;text-align:center;font-size:.8rem" oninput="window._updateCardSmrLine(\'' + escHtml(taskId) + '\', ' + idx + ', \'unit\', this.value)">' +
        '</td>' +
        '<td class="smr-cell smr-cell-qty" data-label="Кол-во" style="padding:6px 8px;text-align:center">' +
          '<input type="text" id="smr_row_qty_inp_' + escHtml(taskId) + '_' + idx + '" value="' + l.qty + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:65px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;text-align:center;font-weight:700" onchange="window._onSmrCellExprChange(\'' + escHtml(taskId) + '\', ' + idx + ', \'qty\', this)" onkeydown="if(event.key===\'Enter\'){this.blur();}">' +
        '</td>' +
        '<td class="smr-cell smr-cell-price" data-label="Цена (₽)" style="padding:6px 8px;text-align:right">' +
          '<div class="smr-price-wrap" style="display:flex;align-items:center;justify-content:flex-end;gap:3px">' +
            '<input type="text" id="smr_row_price_inp_' + escHtml(taskId) + '_' + idx + '" value="' + l.price + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:80px;padding:3px 6px;border:1px solid var(--border);border-radius:4px;text-align:right;font-weight:600" onchange="window._onSmrCellExprChange(\'' + escHtml(taskId) + '\', ' + idx + ', \'price\', this)" onkeydown="if(event.key===\'Enter\'){this.blur();}">' +
            (!isAccepted || isSmrLockedForUi ? '' : ('<button type="button" class="btn btn-xs btn-ghost" style="padding:2px 4px;font-size:.72rem;color:var(--text-3)" title="Рассчитать цену от согласованной суммы" onclick="window._openBudgetDistributorModal(\'' + escHtml(taskId) + '\', ' + idx + ')"><span class="mob-hide-on-mobile">🧮</span><span class="mob-only-inline-ic">' + (typeof uiIcon === 'function' ? uiIcon('calc', 'se-ic-sm') : ICONS.calc) + '</span></button>')) +
          '</div>' +
        '</td>' +
        '<td id="smr_row_sum_' + escHtml(taskId) + '_' + idx + '" class="smr-cell smr-cell-sum" data-label="Стоимость" style="padding:6px 8px;text-align:right;font-weight:700;color:var(--text)">' + window.fmtMoneyPrecise(rowSum) + '</td>' +
        '<td class="smr-cell smr-cell-del" data-label="Удалить" style="padding:6px 8px;text-align:center">' +
          ((!isAccepted || isSmrLockedForUi) ? '' : ('<button type="button" class="btn btn-sm btn-ghost" onclick="window._removeCardSmrLine(\'' + escHtml(taskId) + '\', ' + idx + ')" style="padding:1px 6px;color:var(--red);font-size:.8rem" title="Удалить позицию">✕</button>')) +
        '</td>' +
      '</tr>';
    }).join('');
    totalSubAmount = Math.round(totalSubAmount * 100) / 100;

    if (!spec.length) {
      rowsHtml = '<tr><td colspan="7" style="padding:14px;text-align:center;color:var(--text-3);font-size:.82rem">Спецификация пуста. Нажмите «+ Добавить позицию из прайса» ниже.</td></tr>';
    }

    // Таблица дополнительных расходов по объекту (проезд, проживание, бурение, вышка, инструмент, расходники)
    var totalThirdPartyAmount = 0;
    var thirdPartyDirectSum = 0;
    var tpRowsHtml = thirdParty.map(function(tp, tpIdx) {
      var tpSum = Math.round(Number(tp.amount) || 0);
      totalThirdPartyAmount += tpSum;
      if (tp.payment_type === 'direct') thirdPartyDirectSum += tpSum;
      var isDirect = tp.payment_type === 'direct';

      return '<tr class="smr-tp-row" style="border-bottom:1px solid #e9d5ff;font-size:.82rem">' +
        '<td class="smr-tp-cell smr-tp-cell-num" data-label="№" style="padding:6px 8px;font-weight:600;color:#7e22ce;text-align:center">' + (tpIdx + 1) + '</td>' +
        '<td class="smr-tp-cell smr-tp-cell-name" data-label="Статья расхода" style="padding:6px 8px">' +
          '<input type="text" value="' + escHtml(tp.name || '') + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:100%;padding:3px 6px;border:1px solid #d8b4fe;border-radius:4px;font-weight:600;font-size:.8rem" placeholder="Статья расхода (проезд, проживание...)" oninput="window._updateThirdPartyLine(\'' + escHtml(taskId) + '\', ' + tpIdx + ', \'name\', this.value)">' +
        '</td>' +
        '<td class="smr-tp-cell smr-tp-cell-perf" data-label="Исполнитель" style="padding:6px 8px">' +
          '<input type="text" value="' + escHtml(tp.performer || '') + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:100%;padding:3px 6px;border:1px solid #d8b4fe;border-radius:4px;font-size:.8rem" placeholder="Получатель / Исполнитель" oninput="window._updateThirdPartyLine(\'' + escHtml(taskId) + '\', ' + tpIdx + ', \'performer\', this.value)">' +
        '</td>' +
        '<td class="smr-tp-cell smr-tp-cell-payer" data-label="Плательщик" style="padding:6px 8px;text-align:center">' +
          '<select ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="padding:3px 6px;border:1px solid #d8b4fe;border-radius:4px;font-size:.76rem;background:#fff" onchange="window._updateThirdPartyLine(\'' + escHtml(taskId) + '\', ' + tpIdx + ', \'payment_type\', this.value)">' +
            '<option value="through_contractor"' + (!isDirect ? ' selected' : '') + '>Подрядчик СМР (в смете)</option>' +
            '<option value="direct"' + (isDirect ? ' selected' : '') + '>Генподрядчик напрямую («Мы»)</option>' +
          '</select>' +
        '</td>' +
        '<td id="tp_row_sum_' + escHtml(taskId) + '_' + tpIdx + '" class="smr-tp-cell smr-tp-cell-sum" data-label="Сумма (₽)" style="padding:6px 8px;text-align:right">' +
          '<input type="number" min="0" step="any" value="' + (tp.amount || 0) + '" ' + ((!isAccepted || isSmrLockedForUi) ? 'disabled ' : '') + 'style="width:90px;padding:3px 6px;border:1px solid #d8b4fe;border-radius:4px;text-align:right;font-weight:700;color:#581c87" oninput="window._updateThirdPartyLine(\'' + escHtml(taskId) + '\', ' + tpIdx + ', \'amount\', this.value)">' +
        '</td>' +
        '<td class="smr-tp-cell smr-tp-cell-del" data-label="Удалить" style="padding:6px 8px;text-align:center">' +
          ((!isAccepted || isSmrLockedForUi) ? '' : ('<button type="button" class="btn btn-sm btn-ghost" onclick="window._removeThirdPartyLine(\'' + escHtml(taskId) + '\', ' + tpIdx + ')" style="padding:1px 6px;color:var(--red);font-size:.8rem" title="Удалить расход">✕</button>')) +
        '</td>' +
      '</tr>';
    }).join('');

    if (!thirdParty.length) {
      tpRowsHtml = '<tr class="smr-tp-empty-row"><td colspan="6" style="padding:10px;text-align:center;color:#7e22ce;font-size:.78rem">Дополнительных расходов по объекту нет. Нажмите кнопки выше для добавления проезда, проживания, бурения или спецтехники.</td></tr>';
    }

    // Расчет финансового баланса:
    // Заказчик (платят нам) → Расход: Подрядчик (СМР) → Расход: Доп. расходы → Нам (Операционный остаток)
    var custAmount = Number(t.amount || 0);
    var taxCalc = window._calculateSmrTaxes(totalSubAmount, curTaxMode, isTaxIncluded, taskId);
    var totalOutflow = taxCalc.totalWithTax + totalThirdPartyAmount;
    if (typeof window.updateMobileHubCache === 'function') {
      window.updateMobileHubCache(taskId, { smrTotal: totalOutflow });
    }
    var netMargin = custAmount > 0 ? (custAmount - totalOutflow) : 0;
    var netMarginPct = custAmount > 0 ? Math.round((netMargin / custAmount) * 100) : 0;
    var curOwnObj = ownList.find(function(oc){ return oc.id === curOwnId; }) || {};
    var curOwnName = curOwnObj.name_short || 'Генподрядчик';

    var ownSelectHtml = '<select id="smr_spec_own_company" class="select" ' + ((hideSmrControls || isOfferAcceptedLock) ? 'disabled ' : 'onchange="window._onSmrOwnCompanyChange(\'' + escHtml(taskId) + '\', this.value)" ') + 'style="padding:4px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.8rem;font-weight:600">' +
      ownList.map(function(oc) {
        var isSel = (oc.id === curOwnId) ? ' selected' : '';
        return '<option value="' + oc.id + '"' + isSel + '>' + escHtml(oc.name_short) + ' (Директор: ' + escHtml(oc.director || '') + ')</option>';
      }).join('') +
    '</select>';

    var priceListPickerHtml = '<div class="smr-price-picker-wrap" style="position:relative;display:inline-block">' +
      '<button type="button" class="btn btn-sm btn-ghost smr-btn-pricelist" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._toggleSmrAddMenu(\'' + escHtml(taskId) + '\')"') + ' style="color:var(--primary);font-weight:600;border:1.5px solid var(--border);padding:4px 10px;font-size:.78rem">' +
        '+ Добавить позицию из прайса ▾' +
      '</button>' +
      '<div id="smr_add_menu_' + escHtml(taskId) + '" class="smr-add-menu" style="display:none;position:absolute;top:100%;left:0;z-index:100;background:#fff;border:1.5px solid var(--border);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.15);min-width:340px;max-height:360px;overflow-y:auto;padding:6px">' +
        '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);padding:4px 8px;text-transform:uppercase">Шкафы ТКШ</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_42u\')">Монтаж напольного ТКШ 42-48U (10 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_32u\')">Монтаж напольного ТКШ 32U (8 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_18u\')">Монтаж навесного ТКШ 18-22U (6 500 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_swap\')">Замена ТКШ с переносом (10 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_demount_42u\')">Демонтаж напольного ТКШ 42U (7 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_demount_18u\')">Демонтаж навесного ТКШ 18-22U (5 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_mod_600\')">Модернизация шкафа (3 000 ₽)</div>' +
        '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);padding:4px 8px;text-transform:uppercase;border-top:1px solid #f1f5f9;margin-top:4px">СКС, Монтаж и Оптика</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'port_5e\')">Монтаж порта СКС кат. 5е (2 500 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'port_6\')">Монтаж порта СКС кат. 6/6А (3 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'port_optics\')">Оптический порт (дуплекс) OS2/OM3 (3 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'cable_utp\')">Прокладка витой пары UTP 4 пары (50 ₽/м)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'socket_rj45\')">Установка розетки RJ-45 с расключением (350 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'cable_duct\')">Монтаж кабель-канала до 40мм (120 ₽/м)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'patch_panel\')">Монтаж и расшивка патч-панели 24 порта (2 500 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'fluke_test\')">Тестирование и маркировка портов (150 ₽/порт)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'port_reinstall\')">Демонтаж с монтажом за порт (1 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'port_move\')">Перемещение портов (1 500 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'tksh_reterminate\')">Перешивка портов при замене ТКШ (500 ₽/порт)</div>' +
        '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);padding:4px 8px;text-transform:uppercase;border-top:1px solid #f1f5f9;margin-top:4px">Транспортные и командировочные (по договору)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'travel_city\')">🚗 Выезд внутри города (<10 км) (300 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'travel_km\')">🚗 Проезд авто свыше 10 км (12 ₽/км)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'travel_daily\')">🥪 Оплата суточных монтажника (700 ₽/день)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'travel_hotel\')">🏨 Проживание в гостинице / найм жилья (2 500 ₽/сут)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'travel_delivery\')">📦 Доставка оборудования и материалов (2 000 ₽)</div>' +
        '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);padding:4px 8px;text-transform:uppercase;border-top:1px solid #f1f5f9;margin-top:4px">Прочее</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'repeat_visit\')">Повторный выезд на объект (3 000 ₽)</div>' +
        '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', \'custom\')">Произвольная доп. работа (+5 000 ₽)</div>' +
      '</div>' +
    '</div>';

    var thirdPartyPaymentNote = totalThirdPartyAmount > 0
      ? (thirdPartyDirectSum > 0 ? ('В т.ч. напрямую от Нас: ' + fmtMoney(thirdPartyDirectSum)) : 'Через основного подрядчика')
      : 'Нет затрат';

    var offerLockEval = (isOfferAcceptedLock && typeof window.evaluateMobileOrderOffer === 'function')
      ? window.evaluateMobileOrderOffer(t)
      : null;
    var offerLockBannerHtml = isOfferAcceptedLock ? (
      '<div class="smr-offer-accepted-banner">' +
        '<div class="smr-offer-lock-top">' +
          '<span class="smr-offer-lock-badge">Акцепт ' + escHtml((offerLockEval && offerLockEval.offer && offerLockEval.offer.signature_code) || '') + '</span>' +
          '<span class="smr-offer-lock-sum">' + (offerLockEval ? window.fmtMoneyPrecise(offerLockEval.currentTotal) : '') + '</span>' +
        '</div>' +
        '<div class="smr-offer-lock-txt">Заявка № ' + escHtml(String(t.id || taskId)) + ' акцептована сторонами — прямые правки сметы и условий заблокированы. Изменения оформляются только допсоглашением.</div>' +
        '<div class="smr-offer-lock-btns">' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window.openMobileOrderDocument(\'' + escHtml(taskId) + '\')">Открыть Заявку</button>' +
          '<button type="button" class="btn btn-sm btn-primary" onclick="window.openMobileAddendumModal(\'' + escHtml(taskId) + '\')">+ Допсоглашение</button>' +
        '</div>' +
      '</div>'
    ) : '';

    box.innerHTML = offerLockBannerHtml + '<div class="smr-part-spec-body" data-smr-part="spec">' +
      '<div class="smr-toolbar" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
      '<div class="smr-toolbar-actions" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
        ((!hideSmrControls && !isOfferAcceptedLock) ? priceListPickerHtml : '') +
        (!hideSmrControls ? '<button type="button" class="btn btn-sm btn-ghost smr-btn-split" id="btnAddSecondContractorTop_' + escHtml(taskId) + '" data-task-id="' + escHtml(taskId) + '" style="color:var(--blue);border:1.5px dashed #93c5fd;font-weight:700;font-size:.78rem;padding:4px 10px;display:inline-flex;align-items:center;gap:5px" title="Создать связанную дочернюю заявку для 2-го исполнителя (со скопированной спекой ТМЦ, общим КЖ и ИД)"><span class="mob-hide-on-mobile">🔀 </span>Разделить объект (2-й исполнитель)</button>' : '') +
        (!isSmrLockedForUi ? (
          '<button type="button" class="btn btn-sm btn-ghost smr-btn-custom-work" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addCustomCardSmrLine(\'' + escHtml(taskId) + '\')"') + ' style="font-size:.78rem;font-weight:600;border:1.5px dashed var(--border);padding:4px 10px">' +
            '+ Произвольная работа' +
          '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost smr-btn-budget" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._openBudgetDistributorModal(\'' + escHtml(taskId) + '\')"') + ' style="font-size:.78rem;font-weight:600;border:1.5px solid var(--border);padding:4px 10px;color:var(--text)" title="Рассчитать цену за единицу от согласованного бюджета">' +
            '<span class="mob-hide-on-mobile">🧮 </span>Расчет от общей суммы' +
          '</button>'
        ) : '') +
        (hideSmrControls
          ? '<button type="button" class="btn btn-sm btn-primary smr-btn-app1" id="btnWorkerPrintOrder_' + escHtml(taskId) + '" title="Открыть Приложение № 1 (Заказ) в режиме просмотра и печати"><span class="mob-hide-on-mobile">🖨️ </span>Приложение № 1 (Заказ)</button>'
          : '<button type="button" class="btn btn-sm btn-primary smr-btn-app1" onclick="window.exportSubcontractWizardDoc(\'app2\', \'' + escHtml(taskId) + '\')" style="font-size:.78rem;font-weight:700;padding:4px 12px;display:inline-flex;align-items:center;gap:5px" title="Сформировать официальное Приложение № 1 (Заказ на объект) к договору субподряда"><span class="mob-hide-on-mobile">📄 </span>Приложение № 1 (Заказ)</button>'
        ) +
        '<button type="button" class="btn btn-sm btn-ghost smr-btn-subcontract-docx" onclick="window.downloadSubcontractDocx(\'' + escHtml(taskId) + '\')" style="font-size:.78rem;font-weight:700;padding:4px 11px;border:1.5px solid #93c5fd;color:#1d4ed8;display:inline-flex;align-items:center;gap:5px" title="Сформировать официальный Договор субподряда (.docx) с Приложениями № 1 и № 2 по форме ООО «Кабельные Системы» / ООО «К10»">' +
          '<span class="mob-hide-on-mobile">🤝 </span>Договор субподряда (.docx)' +
        '</button>' +
        (!hideSmrControls ? (
          '<div class="dropdown smr-docs-dropdown-wrap" style="position:relative;display:inline-block">' +
            '<button type="button" class="btn btn-sm btn-ghost smr-btn-docs" onclick="window._toggleCardSmrDocsMenu(\'' + escHtml(taskId) + '\')" style="font-size:.78rem;font-weight:600;padding:4px 10px;border:1.5px solid var(--border)">' +
              'Документы ▾' +
            '</button>' +
            '<div id="card_smr_docs_menu_' + escHtml(taskId) + '" style="display:none;position:absolute;left:0;top:100%;margin-top:4px;background:#fff;border:1.5px solid var(--border);border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,0.12);z-index:99;min-width:180px;padding:4px 0">' +
              '<div style="padding:6px 12px;font-size:.78rem;cursor:pointer" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._toggleCardSmrDocsMenu(\'' + escHtml(taskId) + '\'); window.exportSubcontractWizardDoc(\'act\',\'' + escHtml(taskId) + '\',\'' + escHtml(contrName) + '\')">✅ Акт сдачи-приемки (КС-2)</div>' +
              '<div style="padding:6px 12px;font-size:.78rem;cursor:pointer" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._toggleCardSmrDocsMenu(\'' + escHtml(taskId) + '\'); window.exportSubcontractWizardDoc(\'invoice\',\'' + escHtml(taskId) + '\',\'' + escHtml(contrName) + '\')">💰 Счет на оплату</div>' +
              '<div style="padding:6px 12px;font-size:.78rem;cursor:pointer" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._toggleCardSmrDocsMenu(\'' + escHtml(taskId) + '\'); openAccessLetterModal(\'' + escHtml(taskId) + '\')">🪪 Письмо на допуск</div>' +
            '</div>' +
          '</div>'
        ) : '') +
      '</div>' +
      '<div class="smr-toolbar-own" style="display:flex;align-items:center;gap:8px">' +
        '<span style="font-size:.78rem;color:var(--text-2);font-weight:600">Генподрядчик («Мы»):</span>' +
        ownSelectHtml +
      '</div>' +
    '</div>' +

    '<div class="smr-spec-wrap" style="overflow-x:auto;border:1.5px solid var(--border);border-radius:6px;margin-bottom:14px">' +
      '<table class="smr-spec-table" style="width:100%;border-collapse:collapse;text-align:left">' +
        '<thead><tr style="background:var(--bg);font-size:.76rem;color:var(--text-3);border-bottom:1px solid var(--border)">' +
          '<th style="padding:6px 8px;width:35px;text-align:center">№</th>' +
          '<th style="padding:6px 8px">Наименование работы / позиции прайс-листа</th>' +
          '<th style="padding:6px 8px;text-align:center;width:60px">Ед.</th>' +
          '<th style="padding:6px 8px;text-align:center;width:80px">Кол-во</th>' +
          '<th style="padding:6px 8px;text-align:right;width:115px">Цена (₽)</th>' +
          '<th style="padding:6px 8px;text-align:right;width:110px">Стоимость (₽)</th>' +
          '<th style="padding:6px 8px;text-align:center;width:40px"></th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
        '<tfoot><tr class="smr-total-row" style="background:var(--bg);font-size:.82rem;font-weight:700;border-top:2px solid var(--border)">' +
          '<td colspan="5" class="smr-total-lbl" style="padding:8px 10px;text-align:right;color:var(--text-2)">Итого по работам:</td>' +
          '<td id="smr_spec_total_' + escHtml(taskId) + '" style="padding:8px;text-align:right;color:var(--text);font-size:.92rem">' + window.fmtMoneyPrecise(taxCalc.totalWithTax) + '</td>' +
          '<td></td>' +
        '</tr></tfoot>' +
      '</table>' +
    '</div>' +
    (function(){
      var defaultSuggs = [
        'Монтаж СКС и линий связи (по прайс-листу подрядчика)',
        'Монтаж кабельных трасс, лотков и кабель-каналов',
        'Прокладка кабеля UTP / FTP (витая пара)',
        'Установка и подключение розеток RJ-45',
        'Установка и сборка телекоммуникационного шкафа 19\"',
        'Кроссировка и маркировка патч-панелей',
        'Тестирование и паспортизация портов СКС (Fluke)',
        'Установка и настройка оборудования (коммутаторы, маршрутизаторы)',
        'Монтаж и юстировка точек доступа Wi-Fi',
        'Монтаж оптического кросса и сварка ВОЛС',
        'Алмазное бурение отверстий в стенах и перекрытиях',
        'Демонтажные работы кабельных линий и оборудования'
      ];
      var usedSet = new Set(defaultSuggs);
      (S.tasks || []).forEach(function(item){
        var arr = (item.rawData && item.rawData.smrSpecification) || [];
        if (Array.isArray(arr)) {
          arr.forEach(function(w){ if(w && w.name && w.name.trim()) usedSet.add(w.name.trim()); });
        }
      });
      return '<datalist id="smr_work_suggestions_' + escHtml(taskId) + '">' +
        Array.from(usedSet).map(function(sug){ return '<option value="' + escHtml(sug) + '"></option>'; }).join('') +
      '</datalist>';
    })() +
    '</div>' +

    // Лаконичный блок налогообложения и взаиморасчетов (по типу 1С)
    '<div id="smr_tax_calc_box_' + escHtml(taskId) + '" class="smr-tax-calc-box" style="border:1.5px solid var(--border);border-radius:8px;background:var(--bg);padding:12px 14px;margin-bottom:14px;box-shadow:0 1px 3px rgba(0,0,0,0.03)">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:10px">' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-size:1.25rem">🧮</span>' +
          '<div>' +
            '<div style="font-weight:700;font-size:.88rem;color:var(--text);display:flex;align-items:center;gap:6px">' +
              '<span>Налогообложение и взаиморасчеты</span>' +
            '</div>' +
            '<div id="smr_tax_contractor_hint_' + escHtml(taskId) + '" style="font-size:.74rem;color:var(--text-3);margin-top:1px">' +
              'По подрядчику: <b>' + escHtml(contrTaxHint) + '</b>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap">' +
          '<div style="display:flex;align-items:center;gap:6px">' +
            '<span style="font-size:.78rem;font-weight:600;color:var(--text-2)">Режим:</span>' +
            '<select id="smr_tax_mode_' + escHtml(taskId) + '" ' + ((!isAccepted || isSmrLockedForUi || hideSmrControls) ? 'disabled ' : '') + 'onchange="window._onSmrTaxModeChange(\'' + escHtml(taskId) + '\', this.value)" style="padding:4px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.82rem;font-weight:700;background:#fff;color:var(--text)">' +
              taxOptions.map(function(opt){
                return '<option value="' + opt.v + '"' + (curTaxMode === opt.v ? ' selected' : '') + '>' + opt.l + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +
          '<label id="smr_tax_included_label_' + escHtml(taskId) + '" style="display:flex;align-items:center;gap:6px;font-size:.8rem;font-weight:600;color:var(--text);cursor:' + ((curTaxMode === 'usn' || hideSmrControls) ? 'not-allowed;opacity:.55' : 'pointer') + ';user-select:none">' +
            '<input type="checkbox" id="smr_tax_included_' + escHtml(taskId) + '" ' + (!isAccepted || curTaxMode === 'usn' || hideSmrControls ? 'disabled ' : '') + (isTaxIncluded ? 'checked ' : '') + 'onchange="window._onSmrTaxIncludedChange(\'' + escHtml(taskId) + '\', this.checked)" style="width:15px;height:15px;cursor:pointer">' +
            '<span>Налог включен в цену</span>' +
          '</label>' +
        '</div>' +
      '</div>' +

      // Компактный блок из 3 строк (вместо громоздких карточек по скринам 10-11)
      '<div style="background:#fff;border:1px solid var(--border);border-radius:6px;padding:8px 14px;display:flex;flex-direction:column;gap:6px">' +
        // Строка 1: Итого по работам
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #f1f5f9;padding-bottom:4px">' +
          '<div style="font-size:.8rem;color:var(--text-2);font-weight:600">Итого по работам:</div>' +
          '<div style="text-align:right">' +
            '<span id="smr_tax_sum_without_' + escHtml(taskId) + '" style="font-size:.95rem;font-weight:700;color:var(--text)">' + window.fmtMoneyPrecise(taxCalc.sumWithoutTax) + '</span>' +
            '<span id="smr_tax_sub_label_' + escHtml(taskId) + '" style="font-size:.68rem;color:var(--text-3);margin-left:6px">(' + taxCalc.baseNote + ')</span>' +
          '</div>' +
        '</div>' +
        // Строка 2: Налог в цене (да/нет)
        '<div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #f1f5f9;padding-bottom:4px">' +
          '<div style="font-size:.8rem;color:var(--text-2);font-weight:600">Налог в цене (да/нет):</div>' +
          '<div style="text-align:right;font-size:.85rem">' +
            '<span id="smr_tax_vat_title_' + escHtml(taskId) + '" style="font-weight:600;color:var(--text-3);margin-right:6px">' + (isTaxIncluded ? 'Да' : 'Нет') + ' · ' + taxCalc.taxTitle + '</span>' +
            '<span id="smr_tax_vat_amount_' + escHtml(taskId) + '" style="font-weight:700;color:#7c3aed">' + (taxCalc.taxAmount > 0 ? window.fmtMoneyPrecise(taxCalc.taxAmount) : '0 ₽') + '</span>' +
            '<span id="smr_tax_vat_note_' + escHtml(taskId) + '" style="font-size:.68rem;color:var(--text-3);margin-left:6px">' + taxCalc.taxRateNote + '</span>' +
          '</div>' +
        '</div>' +
        // Строка 3: Итого к выплате
        '<div style="display:flex;justify-content:space-between;align-items:center;padding-top:2px">' +
          '<div style="font-size:.82rem;font-weight:700;color:var(--primary);text-transform:uppercase">Итого к выплате:</div>' +
          '<div style="text-align:right">' +
            '<span id="smr_tax_total_with_' + escHtml(taskId) + '" style="font-size:1.1rem;font-weight:800;color:var(--primary)">' + window.fmtMoneyPrecise(taxCalc.totalWithTax) + '</span>' +
            '<span style="font-size:.68rem;color:var(--text-3);margin-left:6px">(с учетом налога / к перечислению)</span>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // Блок округления до целых рублей (компактный: Да / Нет)
      ((!hideSmrControls && !isOfferAcceptedLock) ? (
        '<div id="smr_round_box_' + escHtml(taskId) + '" style="margin-top:8px;padding:6px 12px;background:#fff;border:1px solid #cbd5e1;border-radius:6px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">' +
          '<div style="display:flex;align-items:center;gap:6px">' +
            '<span style="font-size:1rem">🪙</span>' +
            '<span style="font-size:.78rem;font-weight:700;color:var(--text)">Округлить до целых рублей?</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;align-items:center">' +
            '<button type="button" class="btn btn-xs ' + (!taxCalc.isRounded ? 'btn-primary' : 'btn-ghost') + '" onclick="window._setSmrRounding(\'' + escHtml(taskId) + '\', false)" style="padding:2px 14px;font-size:.76rem;font-weight:600" title="' + window.fmtMoneyPrecise(taxCalc.unroundedTotal) + '">Нет</button>' +
            '<button type="button" class="btn btn-xs ' + (taxCalc.isRounded ? 'btn-primary' : 'btn-ghost') + '" onclick="window._setSmrRounding(\'' + escHtml(taskId) + '\', true)" style="padding:2px 14px;font-size:.76rem;font-weight:600" title="' + window.fmtMoney(Math.round(taxCalc.unroundedTotal)) + '">Да</button>' +
          '</div>' +
        '</div>'
      ) : '') +
    '</div>' +

    // Компактный блок параметров Заявки и условий оплаты (Приложение к Договору субподряда) — выше доп. расходов
    (function() {
      var totOrdAmt = Math.round((taxCalc.totalWithTax + totalThirdPartyAmount) * 100) / 100;
      var derived = window._deriveTaskOrderParamsDefaults(t, curSub, totOrdAmt);
      var appNum = derived.appendix_num;
      var ordNum = derived.order_num;
      var wDays = derived.work_days;
      var pDays = derived.payment_days;
      var hasAdv = derived.has_advance;
      var advPct = derived.advance_pct;
      var advAmt = derived.advance_amount;
      var hasInt = derived.has_interim;
      var intPct = derived.interim_pct;
      var intAmt = derived.interim_amount;
      var finPct = derived.final_pct;
      var finAmt = derived.final_amount;
      var paramsDisabledAttr = (isSmrLockedForUi || hideSmrControls) ? 'disabled ' : '';

      return '<div class="smr-part-order" data-smr-part="order">' +
      (isWorkerLocked ? (
        '<div class="smr-worker-locked-note" style="background:#fef2f2;border:1.5px solid #fca5a5;border-radius:8px;padding:8px 12px;margin-bottom:12px;display:flex;align-items:center;gap:8px;color:#991b1b;font-size:.82rem;font-weight:700">' +
          '<span>🔒 Заказ в работе. Изменение расценок, сметы СМР и доп. расходов заблокировано для исполнителя.</span>' +
        '</div>'
      ) : '') +
      '<div id="sub_order_params_box_' + escHtml(taskId) + '" class="sub-order-box">' +
        '<div class="sub-order-head">' +
          '<span class="sub-order-title"><span class="mob-hide-on-mobile">📋 </span>Параметры Заявки и условия оплаты' + (hideSmrControls ? ' <span class="badge b-gray">Только просмотр</span>' : '') + '</span>' +
          '<span class="sub-order-total-pill"><span class="sub-order-total-lbl">Сумма Заявки:</span> <b id="sub_order_total_display_' + escHtml(taskId) + '">' + window.fmtMoneyPrecise(totOrdAmt) + '</b></span>' +
        '</div>' +
        '<div class="sub-order-params-row">' +
          '<label class="sub-order-field" for="sub_order_appendix_num_' + escHtml(taskId) + '">' +
            '<span>Прил. №</span>' +
            '<input type="number" id="sub_order_appendix_num_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-xs" value="' + appNum + '" ' + paramsDisabledAttr + '>' +
          '</label>' +
          '<label class="sub-order-field" for="sub_order_order_num_' + escHtml(taskId) + '">' +
            '<span>Заявка №</span>' +
            '<input type="number" id="sub_order_order_num_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-sm" value="' + ordNum + '" ' + paramsDisabledAttr + '>' +
          '</label>' +
          '<label class="sub-order-field" for="sub_order_work_days_' + escHtml(taskId) + '">' +
            '<span>Срок работ</span>' +
            '<input type="number" id="sub_order_work_days_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-xs" value="' + wDays + '" ' + paramsDisabledAttr + '>' +
            '<span class="sub-order-unit">р.д.</span>' +
          '</label>' +
          '<label class="sub-order-field" for="sub_order_payment_days_' + escHtml(taskId) + '">' +
            '<span>Срок оплаты</span>' +
            '<input type="number" id="sub_order_payment_days_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-xs" value="' + pDays + '" ' + paramsDisabledAttr + '>' +
            '<span class="sub-order-unit">к.д.</span>' +
          '</label>' +
        '</div>' +
        '<div class="sub-order-pay-row">' +
          '<span class="sub-order-pay-title">Оплата:</span>' +
          '<div class="sub-order-pay-item">' +
            '<label class="sub-order-chk">' +
              '<input type="checkbox" id="sub_order_has_advance_' + escHtml(taskId) + '" ' + (hasAdv ? 'checked ' : '') + paramsDisabledAttr + '>' +
              '<span>Аванс</span>' +
            '</label>' +
            '<div id="sub_order_advance_box_' + escHtml(taskId) + '" class="sub-order-pay-inputs' + (hasAdv ? '' : ' is-hidden') + '">' +
              '<input type="number" id="sub_order_advance_pct_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-pct" aria-label="Процент аванса" value="' + advPct + '" ' + paramsDisabledAttr + '>' +
              '<span class="sub-order-unit">%</span>' +
              '<input type="number" id="sub_order_advance_amount_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-amt" aria-label="Сумма аванса" value="' + advAmt + '" ' + paramsDisabledAttr + '>' +
              '<span class="sub-order-unit">₽</span>' +
            '</div>' +
          '</div>' +
          '<div class="sub-order-pay-item">' +
            '<label class="sub-order-chk">' +
              '<input type="checkbox" id="sub_order_has_interim_' + escHtml(taskId) + '" ' + (hasInt ? 'checked ' : '') + paramsDisabledAttr + '>' +
              '<span>Промеж.</span>' +
            '</label>' +
            '<div id="sub_order_interim_box_' + escHtml(taskId) + '" class="sub-order-pay-inputs' + (hasInt ? '' : ' is-hidden') + '">' +
              '<input type="number" id="sub_order_interim_pct_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-pct" aria-label="Процент промежуточного платежа" value="' + intPct + '" ' + paramsDisabledAttr + '>' +
              '<span class="sub-order-unit">%</span>' +
              '<input type="number" id="sub_order_interim_amount_' + escHtml(taskId) + '" class="sub-order-inp sub-order-inp-amt" aria-label="Сумма промежуточного платежа" value="' + intAmt + '" ' + paramsDisabledAttr + '>' +
              '<span class="sub-order-unit">₽</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="sub-order-footer">' +
          '<div class="sub-order-final">' +
            '<b>Окончательный расчет:</b>' +
            '<span id="sub_order_final_pct_label_' + escHtml(taskId) + '">' + finPct + '%</span>' +
            '<span>в течение <span id="sub_order_payment_days_label_' + escHtml(taskId) + '">' + pDays + '</span> дн. после приемки —</span>' +
            '<b id="sub_order_final_amount_label_' + escHtml(taskId) + '" class="sub-order-final-amt">' + window.fmtMoneyPrecise(finAmt) + '</b>' +
          '</div>' +
          (!hideSmrControls ? (
            '<button type="button" class="btn btn-sm btn-primary sub-order-save-btn" id="btnSaveAndCreateAgreement_' + escHtml(taskId) + '"' + (isOfferAcceptedLock ? ' disabled' : '') + '>' +
              '<span class="mob-hide-on-mobile">📄 </span>Сохранить и создать соглашение' +
            '</button>'
          ) : '') +
        '</div>' +
      '</div>' +
      '</div>';
    })() +

    // Блок дополнительных расходов по объекту (проезд, проживание, бурильщики, вышка, инструмент)
    '<div class="smr-part-tp" data-smr-part="tp">' +
    '<div class="smr-tp-box" style="border:1.5px solid #e9d5ff;border-radius:8px;background:#faf5ff;padding:12px;margin-bottom:14px">' +
      '<div class="smr-tp-head" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;flex-wrap:wrap;gap:8px">' +
        '<div>' +
          '<div class="smr-tp-title" style="font-weight:700;font-size:.88rem;color:#581c87;display:flex;align-items:center;gap:6px">' +
            '<span><span class="mob-hide-on-mobile">🚜 </span>Дополнительные расходы по объекту<span class="mob-hide-on-mobile"> (проезд, проживание, спецтехника, инструмент)</span></span>' +
            '<span class="badge smr-tp-badge" style="background:#f3e8ff;color:#7e22ce;border:1px solid #d8b4fe;font-size:.7rem">Доп. расходы</span>' +
          '</div>' +
          '<div class="smr-tp-sub" style="font-size:.76rem;color:#6b21a8;margin-top:2px">' +
            'Затраты на проезд, проживание, алмазное бурение или автовышку. Укажите плательщика: генподрядчик напрямую («Мы») или через подрядчика СМР.' +
          '</div>' +
        '</div>' +
        (!isSmrLockedForUi ? (
          '<div class="smr-tp-chips" style="display:flex;gap:5px;flex-wrap:wrap;align-items:center">' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'travel\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem">' +
              '+ Проезд / ГСМ' +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'hotel\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem">' +
              '+ Проживание' +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'driller\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem;font-weight:700">' +
              '+ Алмазное бурение' +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'lift\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem">' +
              '+ Автовышка' +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'tools\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem">' +
              '+ Инструмент' +
            '</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" ' + (!isAccepted ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._addThirdPartyLine(\'' + escHtml(taskId) + '\', \'custom\')"') + ' style="color:#6b21a8;border:1px solid #d8b4fe;font-size:.74rem">' +
              '+ Произвольный' +
            '</button>' +
          '</div>'
        ) : '') +
      '</div>' +
      '<div class="smr-tp-wrap" style="overflow-x:auto;border:1px solid #e9d5ff;border-radius:6px;background:#fff">' +
        '<table class="smr-tp-table" style="width:100%;border-collapse:collapse;text-align:left">' +
          '<thead><tr style="background:#f5f3ff;font-size:.75rem;color:#6b21a8;border-bottom:1px solid #e9d5ff">' +
            '<th style="padding:6px 8px;width:30px;text-align:center">№</th>' +
            '<th style="padding:6px 8px">Статья расхода</th>' +
            '<th style="padding:6px 8px">Получатель / Исполнитель</th>' +
            '<th style="padding:6px 8px;text-align:center;width:180px">Плательщик</th>' +
            '<th style="padding:6px 8px;text-align:right;width:105px">Сумма (₽)</th>' +
            '<th style="padding:6px 8px;text-align:center;width:35px"></th>' +
          '</tr></thead>' +
          '<tbody>' + tpRowsHtml + '</tbody>' +
          '<tfoot><tr class="smr-tp-total-row" style="background:#f5f3ff;font-size:.8rem;font-weight:700;border-top:1.5px solid #d8b4fe">' +
            '<td colspan="4" class="smr-tp-total-lbl" style="padding:6px 10px;text-align:right;color:#6b21a8">Итого доп. расходы:</td>' +
            '<td id="tp_spec_total_' + escHtml(taskId) + '" style="padding:6px 8px;text-align:right;color:#581c87;font-size:.88rem">' + window.fmtMoneyPrecise(totalThirdPartyAmount) + '</td>' +
            '<td></td>' +
          '</tr></tfoot>' +
        '</table>' +
      '</div>' +
    '</div>' +
    '</div>' +

    // Кнопка добавления второго/следующего исполнителя СМР (1 ко многим)
    (!hideSmrControls ? (
      '<div class="smr-split-bottom-wrap" style="margin-bottom:14px;display:flex;justify-content:flex-end;max-width:100%">' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnAddSecondContractorBottom_' + escHtml(taskId) + '" data-task-id="' + escHtml(taskId) + '" style="color:var(--blue);border:1.5px dashed #93c5fd;font-weight:700;font-size:.78rem;padding:6px 14px;display:inline-flex;align-items:center;gap:6px;white-space:normal;text-align:left;max-width:100%;height:auto;line-height:1.3">' +
          '<span>🔀 Разделить объект (добавить 2-го исполнителя в отдельной заявке)</span>' +
        '</button>' +
      '</div>'
    ) : '') +

    // Финансовый баланс по заявке (скрыт для монтажника и на компактной мобильной форме)
    (!hideSmrControls ? (
      '<div id="smr_financial_balance_box_' + escHtml(taskId) + '" class="smr-fin-balance-box" style="background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;padding:12px 16px;margin-bottom:12px">' +
        '<div style="font-size:.74rem;font-weight:700;color:var(--text-3);text-transform:uppercase;margin-bottom:8px">' +
          '📊 Финансовый баланс по объекту (Заказчик → Мы → Подрядчик / Расходы):' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px">' +
          '<div style="background:#fff;border:1.5px solid var(--border);border-radius:6px;padding:8px 12px">' +
            '<div style="font-size:.72rem;color:var(--text-3);font-weight:600">📥 ВХОД ОТ ЗАКАЗЧИКА (Платят нам)</div>' +
            '<div id="smr_balance_cust_' + escHtml(taskId) + '" style="font-size:1.1rem;font-weight:800;color:var(--text);margin-top:2px">' + window.fmtMoneyPrecise(custAmount) + '</div>' +
            '<div style="font-size:.7rem;color:var(--text-2);margin-top:1px">' + escHtml(t.customer || 'Заказчик') + '</div>' +
          '</div>' +
          '<div style="background:#fff;border:1.5px solid var(--border);border-radius:6px;padding:8px 12px">' +
            '<div style="font-size:.72rem;color:#b45309;font-weight:600">📤 РАСХОД: ПОДРЯДЧИК (СМР)</div>' +
            '<div id="smr_balance_sub_' + escHtml(taskId) + '" style="font-size:1.1rem;font-weight:800;color:#b45309;margin-top:2px">' + window.fmtMoneyPrecise(taxCalc.totalWithTax) + '</div>' +
            '<div id="smr_balance_sub_note_' + escHtml(taskId) + '" style="font-size:.7rem;color:var(--text-2);margin-top:1px">' + escHtml(contrName || 'Исполнитель СМР') + (taxCalc.taxAmount > 0 ? (' · ' + taxCalc.taxTitle + ': ' + window.fmtMoneyPrecise(taxCalc.taxAmount)) : ' · Без НДС') + '</div>' +
          '</div>' +
          '<div style="background:#fff;border:1.5px solid var(--border);border-radius:6px;padding:8px 12px">' +
            '<div style="font-size:.72rem;color:#6b21a8;font-weight:600">📤 ДОП. РАСХОДЫ ПО ОБЪЕКТУ</div>' +
            '<div id="smr_balance_tp_' + escHtml(taskId) + '" style="font-size:1.1rem;font-weight:800;color:#6b21a8;margin-top:2px">' + window.fmtMoneyPrecise(totalThirdPartyAmount) + '</div>' +
            '<div id="smr_balance_tp_note_' + escHtml(taskId) + '" style="font-size:.7rem;color:var(--text-2);margin-top:1px">' + escHtml(thirdPartyPaymentNote) + '</div>' +
          '</div>' +
          '<div id="smr_balance_margin_box_' + escHtml(taskId) + '" style="background:' + (netMargin >= 0 ? '#f0fdf4' : '#fef2f2') + ';border:1.5px solid ' + (netMargin >= 0 ? '#86efac' : '#fca5a5') + ';border-radius:6px;padding:8px 12px">' +
            '<div style="font-size:.72rem;color:' + (netMargin >= 0 ? '#166534' : '#991b1b') + ';font-weight:700">💰 ОПЕРАЦИОННЫЙ ОСТАТОК (ДО ВЫЧЕТА ТМЦ)</div>' +
            '<div id="smr_balance_margin_' + escHtml(taskId) + '" style="font-size:1.15rem;font-weight:900;color:' + (netMargin >= 0 ? '#16a34a' : '#dc2626') + ';margin-top:2px">' + window.fmtMoneyPrecise(netMargin) + ' <span style="font-size:.8rem;font-weight:700">(' + netMarginPct + '%)</span></div>' +
            '<div style="font-size:.7rem;color:' + (netMargin >= 0 ? '#15803d' : '#b91c1c') + ';margin-top:1px">' + escHtml(curOwnName) + '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<div class="smr-save-bar" data-smr-part="calc-save" style="display:flex;justify-content:flex-end;align-items:center">' +
        '<button type="button" class="btn btn-sm btn-primary" id="save_smr_spec_btn" ' + ((!isAccepted || isOfferAcceptedLock) ? 'disabled style="opacity:.6;cursor:not-allowed"' : 'onclick="window._saveCardSmrSpec(\'' + escHtml(taskId) + '\')"') + ' style="padding:6px 16px;font-weight:700">' +
          '<span class="mob-hide-on-mobile">💾 </span>Сохранить изменения' +
        '</button>' +
      '</div>'
    ) : (!isSmrLockedForUi ? (
      '<div class="smr-save-bar" data-smr-part="calc-save" style="display:flex;justify-content:flex-end;align-items:center;margin-top:8px">' +
        '<button type="button" class="btn btn-sm btn-primary" id="save_smr_spec_btn" ' + (!isAccepted ? 'disabled' : '') + '>💾 Сохранить черновик сметы</button>' +
      '</div>'
    ) : ''));

    var workerPrintOrderBtn = box.querySelector('#btnWorkerPrintOrder_' + escHtml(taskId));
    if (workerPrintOrderBtn) {
      workerPrintOrderBtn.addEventListener('click', function() {
        if (typeof window.openDocumentEditor === 'function') {
          window.openDocumentEditor({ templateCode: 'order_subcontract', taskId: taskId, readOnly: true });
        } else {
          window.exportSubcontractWizardDoc('app2', taskId);
        }
      });
    }
    if (isWorker) {
      var workerSaveSmrBtn = box.querySelector('#save_smr_spec_btn');
      if (workerSaveSmrBtn) {
        workerSaveSmrBtn.addEventListener('click', function() {
          window._saveCardSmrSpec(taskId);
        });
      }
    }

    var topAddSecondBtn = box.querySelector('#btnAddSecondContractorTop_' + escHtml(taskId));
    if (topAddSecondBtn) {
      topAddSecondBtn.addEventListener('click', function() {
        window.addNewSubcontractToTask(taskId);
      });
    }
    var bottomAddSecondBtn = box.querySelector('#btnAddSecondContractorBottom_' + escHtml(taskId));
    if (bottomAddSecondBtn) {
      bottomAddSecondBtn.addEventListener('click', function() {
        window.addNewSubcontractToTask(taskId);
      });
    }

    // Слушатели параметров Заявки и условий оплаты (к Договору субподряда)
    ['sub_order_appendix_num_', 'sub_order_order_num_', 'sub_order_work_days_'].forEach(function(prefix) {
      var fld = box.querySelector('#' + prefix + escHtml(taskId));
      if (fld) {
        fld.addEventListener('input', function() {
          if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
        });
      }
    });
    var payDaysInp = box.querySelector('#sub_order_payment_days_' + escHtml(taskId));
    if (payDaysInp) {
      payDaysInp.addEventListener('input', function() {
        window._updateSubOrderFinalLabels(taskId);
        if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
      });
    }
    var hasAdvChk = box.querySelector('#sub_order_has_advance_' + escHtml(taskId));
    if (hasAdvChk) {
      hasAdvChk.addEventListener('change', function() {
        window._onSubOrderAdvanceToggle(taskId, this.checked);
      });
    }
    var advPctInp = box.querySelector('#sub_order_advance_pct_' + escHtml(taskId));
    if (advPctInp) {
      advPctInp.addEventListener('input', function() {
        window._onSubOrderAdvancePctInput(taskId, this.value);
      });
    }
    var advAmtInp = box.querySelector('#sub_order_advance_amount_' + escHtml(taskId));
    if (advAmtInp) {
      advAmtInp.addEventListener('input', function() {
        window._onSubOrderAdvanceAmountInput(taskId, this.value);
      });
    }
    var hasIntChk = box.querySelector('#sub_order_has_interim_' + escHtml(taskId));
    if (hasIntChk) {
      hasIntChk.addEventListener('change', function() {
        window._onSubOrderInterimToggle(taskId, this.checked);
      });
    }
    var intPctInp = box.querySelector('#sub_order_interim_pct_' + escHtml(taskId));
    if (intPctInp) {
      intPctInp.addEventListener('input', function() {
        window._onSubOrderInterimPctInput(taskId, this.value);
      });
    }
    var intAmtInp = box.querySelector('#sub_order_interim_amount_' + escHtml(taskId));
    if (intAmtInp) {
      intAmtInp.addEventListener('input', function() {
        window._onSubOrderInterimAmountInput(taskId, this.value);
      });
    }
    var saveCreateAgrBtn = box.querySelector('[id="btnSaveAndCreateAgreement_' + taskId + '"]');
    if (saveCreateAgrBtn) {
      saveCreateAgrBtn.addEventListener('click', function() {
        window.saveAndCreateAgreement(taskId);
      });
    }
    if (typeof window.syncMobileSmrSlideUI === 'function') {
      window.syncMobileSmrSlideUI();
    }
  };

  // Мгновенный пересчет сумм и финансового баланса без перерисовки DOM (сохраняет фокус ввода)
  window._refreshSmrCalculations = function(taskId) {
    var spec = (window._taskSmrSpec && window._taskSmrSpec[taskId]) || [];
    var thirdParty = (window._taskThirdPartySpec && window._taskThirdPartySpec[taskId]) || [];
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;

    var totalSubAmount = 0;
    spec.forEach(function(l) {
      totalSubAmount += Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * 100) / 100;
    });
    totalSubAmount = Math.round(totalSubAmount * 100) / 100;

    var totalThirdPartyAmount = 0;
    var thirdPartyDirectSum = 0;
    thirdParty.forEach(function(tp) {
      var s = Math.round((Number(tp.amount) || 0) * 100) / 100;
      totalThirdPartyAmount += s;
      if (tp.payment_type === 'direct') thirdPartyDirectSum += s;
    });
    totalThirdPartyAmount = Math.round(totalThirdPartyAmount * 100) / 100;
    thirdPartyDirectSum = Math.round(thirdPartyDirectSum * 100) / 100;

    var taxCfg = window._getTaskSmrTaxConfig(taskId);
    var taxCalc = window._calculateSmrTaxes(totalSubAmount, taxCfg.mode, taxCfg.included, taskId);

    var custAmount = Number(t.amount || 0);
    var totalOutflow = Math.round((taxCalc.totalWithTax + totalThirdPartyAmount) * 100) / 100;
    var netMargin = custAmount > 0 ? (Math.round((custAmount - totalOutflow) * 100) / 100) : 0;
    var netMarginPct = custAmount > 0 ? Math.round((netMargin / custAmount) * 100) : 0;

    var curSub = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var contrName = (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';

    var elSubTotal = document.getElementById('smr_spec_total_' + taskId);
    if (elSubTotal) elSubTotal.textContent = window.fmtMoneyPrecise(taxCalc.totalWithTax);

    var elTaxWithout = document.getElementById('smr_tax_sum_without_' + taskId);
    if (elTaxWithout) elTaxWithout.textContent = window.fmtMoneyPrecise(taxCalc.sumWithoutTax);

    var elTaxVatTitle = document.getElementById('smr_tax_vat_title_' + taskId);
    if (elTaxVatTitle) elTaxVatTitle.textContent = (taxCfg.included ? 'Да' : 'Нет') + ' · ' + taxCalc.taxTitle;

    var elTaxVatAmount = document.getElementById('smr_tax_vat_amount_' + taskId);
    if (elTaxVatAmount) elTaxVatAmount.textContent = taxCalc.taxAmount > 0 ? window.fmtMoneyPrecise(taxCalc.taxAmount) : 'Без налога (0 ₽)';

    var elTaxVatNote = document.getElementById('smr_tax_vat_note_' + taskId);
    if (elTaxVatNote) elTaxVatNote.textContent = taxCalc.taxRateNote;

    var elTaxBaseNote = document.getElementById('smr_tax_sub_label_' + taskId);
    if (elTaxBaseNote) elTaxBaseNote.textContent = taxCalc.baseNote;

    var elTaxTotalWith = document.getElementById('smr_tax_total_with_' + taskId);
    if (elTaxTotalWith) elTaxTotalWith.textContent = window.fmtMoneyPrecise(taxCalc.totalWithTax);

    var elTpTotal = document.getElementById('tp_spec_total_' + taskId);
    if (elTpTotal) elTpTotal.textContent = window.fmtMoneyPrecise(totalThirdPartyAmount);

    var elBalSub = document.getElementById('smr_balance_sub_' + taskId);
    if (elBalSub) elBalSub.textContent = window.fmtMoneyPrecise(taxCalc.totalWithTax);

    var elBalSubNote = document.getElementById('smr_balance_sub_note_' + taskId);
    if (elBalSubNote) {
      elBalSubNote.textContent = (contrName || 'Исполнитель СМР') + (taxCalc.taxAmount > 0 ? (' · ' + taxCalc.taxTitle + ': ' + window.fmtMoneyPrecise(taxCalc.taxAmount)) : ' · Без НДС');
    }

    var elBalTp = document.getElementById('smr_balance_tp_' + taskId);
    if (elBalTp) elBalTp.textContent = window.fmtMoneyPrecise(totalThirdPartyAmount);

    var elBalTpNote = document.getElementById('smr_balance_tp_note_' + taskId);
    if (elBalTpNote) {
      elBalTpNote.textContent = totalThirdPartyAmount > 0
        ? (thirdPartyDirectSum > 0 ? ('В т.ч. напрямую от Нас: ' + window.fmtMoneyPrecise(thirdPartyDirectSum)) : 'Через основного подрядчика')
        : 'Нет затрат';
    }

    var elBalMargin = document.getElementById('smr_balance_margin_' + taskId);
    if (elBalMargin) {
      elBalMargin.innerHTML = window.fmtMoneyPrecise(netMargin) + ' <span style="font-size:.8rem;font-weight:700">(' + netMarginPct + '%)</span>';
      elBalMargin.style.color = netMargin >= 0 ? '#16a34a' : '#dc2626';
    }

    var elBalBox = document.getElementById('smr_balance_margin_box_' + taskId);
    if (elBalBox) {
      elBalBox.style.background = netMargin >= 0 ? '#f0fdf4' : '#fef2f2';
      elBalBox.style.borderColor = netMargin >= 0 ? '#86efac' : '#fca5a5';
    }

    var elRoundBox = document.getElementById('smr_round_box_' + taskId);
    if (elRoundBox) {
      elRoundBox.innerHTML =
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<span style="font-size:1rem">🪙</span>' +
          '<span style="font-size:.78rem;font-weight:700;color:var(--text)">Округлить до целых рублей?</span>' +
        '</div>' +
        '<div style="display:flex;gap:6px;align-items:center">' +
          '<button type="button" class="btn btn-xs ' + (!taxCalc.isRounded ? 'btn-primary' : 'btn-ghost') + '" onclick="window._setSmrRounding(\'' + escHtml(taskId) + '\', false)" style="padding:2px 14px;font-size:.76rem;font-weight:600" title="' + window.fmtMoneyPrecise(taxCalc.unroundedTotal) + '">Нет</button>' +
          '<button type="button" class="btn btn-xs ' + (taxCalc.isRounded ? 'btn-primary' : 'btn-ghost') + '" onclick="window._setSmrRounding(\'' + escHtml(taskId) + '\', true)" style="padding:2px 14px;font-size:.76rem;font-weight:600" title="' + window.fmtMoney(Math.round(taxCalc.unroundedTotal)) + '">Да</button>' +
        '</div>';
    }

    if (typeof window._updateSubOrderFinalLabels === 'function') {
      window._updateSubOrderFinalLabels(taskId);
    }


  };

  window._deriveTaskOrderParamsDefaults = function(taskObj, curSub, totalOrderAmt) {
    taskObj = taskObj || {};
    var calcDetails = (curSub && curSub.calculation_details) || {};
    var ordParams = calcDetails.order_params ||
                    (taskObj.raw_data && taskObj.raw_data.orderParams) ||
                    (taskObj.rawData && taskObj.rawData.orderParams) || {};
    var raw = taskObj.rawData || taskObj.raw_data || {};

    function parseOrderNumCandidate(v) {
      if (v === undefined || v === null || v === '') return null;
      if (typeof v === 'number' && isFinite(v) && v > 0) return Math.floor(v);
      var m = String(v).trim().match(/(\d{1,6})/);
      if (m) {
        var n = parseInt(m[1], 10);
        if (isFinite(n) && n > 0) return n;
      }
      return null;
    }

    function parseFlexibleDate(val) {
      if (!val) return null;
      var s = String(val).trim();
      var iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (iso) {
        var dIso = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
        return isNaN(dIso.getTime()) ? null : dIso;
      }
      var ru = s.match(/^(\d{2})\.(\d{2})\.(\d{4})/);
      if (ru) {
        var dRu = new Date(Number(ru[3]), Number(ru[2]) - 1, Number(ru[1]));
        return isNaN(dRu.getTime()) ? null : dRu;
      }
      return null;
    }

    function calcBusinessDays(startDate, endDate) {
      if (!startDate || !endDate || endDate.getTime() < startDate.getTime()) return null;
      var cur = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
      var target = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
      var count = 0;
      var guard = 0;
      while (cur.getTime() <= target.getTime() && guard < 366) {
        var day = cur.getDay();
        if (day !== 0 && day !== 6) count++;
        cur.setDate(cur.getDate() + 1);
        guard++;
      }
      if (count <= 0) count = 1;
      if (count > 60) count = 60;
      return count;
    }

    var appNum = (ordParams.appendix_num !== undefined && ordParams.appendix_num !== null && ordParams.appendix_num !== '')
      ? parseInt(ordParams.appendix_num, 10)
      : (curSub && curSub.appendix_num ? parseInt(curSub.appendix_num, 10) : 2);
    if (!isFinite(appNum) || appNum <= 0) appNum = 2;

    var ordNum = (ordParams.order_num !== undefined && ordParams.order_num !== null && ordParams.order_num !== '')
      ? parseInt(ordParams.order_num, 10)
      : (curSub && curSub.order_num
        ? parseInt(curSub.order_num, 10)
        : (parseOrderNumCandidate(taskObj.orderNumber || taskObj.order_number || raw.orderNumber || raw.order_num) ||
           parseOrderNumCandidate(taskObj.id) ||
           (curSub && curSub.id ? parseInt(curSub.id, 10) : 1)));
    if (!isFinite(ordNum) || ordNum <= 0) ordNum = 1;

    var startD = parseFlexibleDate(taskObj.dataVyhoda || taskObj.data_vyhoda || taskObj.dateZayavki || taskObj.date_zayavki || taskObj.created_at);
    var endD = parseFlexibleDate(taskObj.deadline);
    var computedWDays = calcBusinessDays(startD, endD);
    var rawWDays = parseInt(taskObj.workDays || taskObj.work_days || raw.workDays || raw.work_days || 0, 10);
    var wDays = (ordParams.work_days !== undefined && ordParams.work_days !== null && ordParams.work_days !== '')
      ? parseInt(ordParams.work_days, 10)
      : (curSub && curSub.work_days
        ? parseInt(curSub.work_days, 10)
        : (rawWDays > 0 ? rawWDays : (computedWDays || 5)));
    if (!isFinite(wDays) || wDays <= 0) wDays = 5;

    var contractsList = (typeof S !== 'undefined' && Array.isArray(S.contracts)) ? S.contracts : [];
    var linkedCtr = contractsList.find(function(c) {
      return c && ((curSub && curSub.contractor_contract_id && String(c.id) === String(curSub.contractor_contract_id)) ||
                   (taskObj.contract_id && String(c.id) === String(taskObj.contract_id)));
    });
    var rawPDays = parseInt(
      (curSub && curSub.payment_days) ||
      (linkedCtr && (linkedCtr.payment_days || linkedCtr.paymentDays || linkedCtr.payment_term_days)) ||
      raw.paymentDays || raw.payment_days || taskObj.payment_days || 0,
      10
    );
    var pDays = (ordParams.payment_days !== undefined && ordParams.payment_days !== null && ordParams.payment_days !== '')
      ? parseInt(ordParams.payment_days, 10)
      : (rawPDays > 0 ? rawPDays : 15);
    if (!isFinite(pDays) || pDays <= 0) pDays = 15;

    var totOrdAmt = Math.round((Number(totalOrderAmt) || 0) * 100) / 100;
    var rawAdvPct = parseFloat((curSub && curSub.advance_pct) || raw.advancePct || raw.advance_pct || 0) || 0;
    var rawAdvAmt = parseFloat((curSub && curSub.advance_amount) || taskObj.advanceAmount || taskObj.advance_amount || raw.advanceAmount || 0) || 0;
    var hasAdv = ordParams.has_advance !== undefined
      ? Boolean(ordParams.has_advance)
      : (rawAdvPct > 0 || rawAdvAmt > 0);
    var advPct = ordParams.advance_pct !== undefined
      ? (parseFloat(ordParams.advance_pct) || 0)
      : (rawAdvPct > 0 ? rawAdvPct : (hasAdv && totOrdAmt > 0 && rawAdvAmt > 0 ? Math.round((rawAdvAmt / totOrdAmt) * 100) : 45));
    var advAmt = ordParams.advance_amount !== undefined
      ? (parseFloat(ordParams.advance_amount) || 0)
      : (rawAdvAmt > 0 ? rawAdvAmt : (hasAdv ? Math.round(totOrdAmt * (advPct / 100)) : 0));
    var hasInt = Boolean(ordParams.has_interim);
    var intPct = ordParams.interim_pct !== undefined ? (parseFloat(ordParams.interim_pct) || 0) : 0;
    var intAmt = ordParams.interim_amount !== undefined ? (parseFloat(ordParams.interim_amount) || 0) : 0;
    var finPct = Math.max(0, 100 - (hasAdv ? advPct : 0) - (hasInt ? intPct : 0));
    var finAmt = Math.max(0, totOrdAmt - (hasAdv ? advAmt : 0) - (hasInt ? intAmt : 0));

    return {
      appendix_num: appNum,
      order_num: ordNum,
      work_days: wDays,
      payment_days: pDays,
      has_advance: hasAdv,
      advance_pct: advPct,
      advance_amount: advAmt,
      has_interim: hasInt,
      interim_pct: intPct,
      interim_amount: intAmt,
      final_pct: finPct,
      final_amount: finAmt,
      total_amount: totOrdAmt
    };
  };

  window._getSmrPricePickerItems = function(filterQ) {
    var q = (filterQ || '').toLowerCase().trim();
    var allItems = [];
    var priceLists = window._cachedSubcontractPriceLists || [];
    priceLists.forEach(function(pl) {
      if (Array.isArray(pl.items)) {
        pl.items.forEach(function(it) {
          var itemName = it.name || it.work_name || '';
          if (!itemName) return;
          allItems.push({
            name: itemName,
            unit: it.unit || 'шт',
            price: Number(it.price !== undefined ? it.price : it.price_tier_1) || 0,
            category: it.category || pl.name || 'Прайс-лист',
            price_list_name: pl.name || ''
          });
        });
      }
    });

    if (!allItems.length) {
      allItems = [
        { name: 'Монтаж напольного ТКШ 42-48U', unit: 'шт', price: 10000, category: 'Шкафы ТКШ' },
        { name: 'Монтаж напольного ТКШ 32U', unit: 'шт', price: 8000, category: 'Шкафы ТКШ' },
        { name: 'Монтаж навесного ТКШ 18-22U', unit: 'шт', price: 6500, category: 'Шкафы ТКШ' },
        { name: 'Замена ТКШ с переносом', unit: 'шт', price: 10000, category: 'Шкафы ТКШ' },
        { name: 'Монтаж порта СКС кат. 5е', unit: 'порт', price: 2500, category: 'СКС и Оптика' },
        { name: 'Монтаж порта СКС кат. 6/6А', unit: 'порт', price: 3000, category: 'СКС и Оптика' },
        { name: 'Оптический порт (дуплекс) OS2/OM3', unit: 'порт', price: 3000, category: 'СКС и Оптика' },
        { name: 'Прокладка витой пары UTP 4 пары', unit: 'м', price: 50, category: 'СКС и Оптика' },
        { name: 'Установка розетки RJ-45 с расключением', unit: 'шт', price: 350, category: 'СКС и Оптика' },
        { name: 'Монтаж кабель-канала до 40мм', unit: 'м', price: 120, category: 'СКС и Оптика' },
        { name: 'Монтаж и расшивка патч-панели 24 порта', unit: 'шт', price: 2500, category: 'СКС и Оптика' },
        { name: 'Тестирование и маркировка портов (Fluke)', unit: 'порт', price: 150, category: 'Пусконаладка' },
        { name: 'Транспортные расходы (свыше 10 км)', unit: 'км', price: 12, category: 'Транспорт' },
        { name: 'Суточные расходы монтажника (день)', unit: 'день', price: 700, category: 'Транспорт' },
        { name: 'Проживание в гостинице / найм жилья', unit: 'сут', price: 2500, category: 'Транспорт' }
      ];
    }

    if (q) {
      allItems = allItems.filter(function(it) {
        return (it.name || '').toLowerCase().includes(q) || (it.category || '').toLowerCase().includes(q);
      });
    }
    return allItems;
  };

  window._toggleSmrAddMenu = function(taskId) {
    var isMobileView = document.body.classList.contains('mobile-layout-active') || window.innerWidth <= 768;
    if (isMobileView && typeof window._openMobileSmrPricePicker === 'function') {
      window._openMobileSmrPricePicker(taskId);
      return;
    }
    var m = document.getElementById('smr_add_menu_' + taskId);
    if (!m) return;
    if (m.style.display !== 'none') {
      m.style.display = 'none';
      return;
    }
    m.style.display = 'block';

    if (!window._cachedSubcontractPriceLists) {
      m.innerHTML = '<div style="padding:10px;text-align:center;color:var(--text-3);font-size:.78rem">Загрузка позиций из прайсов субподряда...</div>';
      api('/subcontract-pricelists').then(function(lists) {
        window._cachedSubcontractPriceLists = Array.isArray(lists) ? lists : [];
        window._renderSmrAddMenuItems(taskId);
      }).catch(function() {
        window._cachedSubcontractPriceLists = [];
        window._renderSmrAddMenuItems(taskId);
      });
    } else {
      window._renderSmrAddMenuItems(taskId);
    }
  };

  window._openMobileSmrPricePicker = function(taskId) {
    var old = document.getElementById('_smr_pricelist_picker_modal');
    if (old) old.remove();

    var modal = document.createElement('div');
    modal.id = '_smr_pricelist_picker_modal';
    modal.className = 'modal-overlay smr-price-picker-overlay';
    modal.style.zIndex = '99999';
    modal.innerHTML =
      '<div class="smr-price-picker-sheet" role="dialog" aria-modal="true" aria-label="Позиции прайс-листа">' +
        '<div class="smr-price-picker-hdr">' +
          '<div class="smr-price-picker-title">Позиции прайс-листа</div>' +
          '<button type="button" class="smr-price-picker-close" id="_smr_picker_close_btn">Закрыть</button>' +
        '</div>' +
        '<div class="smr-price-picker-search-wrap">' +
          '<input type="search" id="_smr_picker_search" class="smr-price-picker-search" placeholder="Поиск работ по прайсу..." />' +
        '</div>' +
        '<div id="_smr_picker_list" class="smr-price-picker-list">' +
          '<div style="padding:18px;text-align:center;color:#71717A;font-size:.82rem">Загрузка прайс-листа...</div>' +
        '</div>' +
      '</div>';

    document.body.appendChild(modal);
    modal.addEventListener('click', function(e) {
      if (e.target === modal) modal.remove();
    });
    modal.querySelector('#_smr_picker_close_btn').addEventListener('click', function() { modal.remove(); });
    modal.querySelector('#_smr_picker_search').addEventListener('input', function() {
      window._renderMobileSmrPricePickerList(taskId, this.value);
    });

    if (!window._cachedSubcontractPriceLists && typeof api === 'function') {
      api('/subcontract-pricelists').then(function(lists) {
        window._cachedSubcontractPriceLists = Array.isArray(lists) ? lists : [];
        window._renderMobileSmrPricePickerList(taskId, '');
      }).catch(function() {
        window._cachedSubcontractPriceLists = [];
        window._renderMobileSmrPricePickerList(taskId, '');
      });
    } else {
      window._renderMobileSmrPricePickerList(taskId, '');
    }
  };

  window._renderMobileSmrPricePickerList = function(taskId, filterQ) {
    var listEl = document.getElementById('_smr_picker_list');
    if (!listEl) return;

    var allItems = window._getSmrPricePickerItems(filterQ);
    window._mobSmrPickerFiltered = allItems;

    if (!allItems.length) {
      listEl.innerHTML = '<div style="padding:18px;text-align:center;color:#71717A;font-size:.84rem">Ничего не найдено</div>';
      return;
    }

    var byCategory = {};
    allItems.forEach(function(it, idx) {
      var cat = it.category || 'Прочее';
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push({ item: it, idx: idx });
    });

    listEl.innerHTML = Object.keys(byCategory).map(function(cat) {
      return '<div class="smr-price-picker-cat">' + escHtml(cat) + '</div>' +
        byCategory[cat].map(function(entry) {
          var it = entry.item;
          return '<button type="button" class="smr-price-picker-row" data-picker-idx="' + entry.idx + '">' +
            '<span class="smr-price-picker-row-info">' +
              '<span class="smr-price-picker-row-name">' + escHtml(it.name) + '</span>' +
              '<span class="smr-price-picker-row-meta">' + escHtml(fmtMoney(it.price)) + ' / ' + escHtml(it.unit) + '</span>' +
            '</span>' +
            '<span class="smr-price-picker-row-add">+</span>' +
          '</button>';
        }).join('');
    }).join('');

    listEl.querySelectorAll('.smr-price-picker-row').forEach(function(rowBtn) {
      rowBtn.addEventListener('click', function() {
        var idx = parseInt(this.getAttribute('data-picker-idx'), 10);
        var item = window._mobSmrPickerFiltered && window._mobSmrPickerFiltered[idx];
        if (!item) return;
        window._addCardSmrLine(taskId, null, { name: item.name, unit: item.unit, price: item.price });
        if (typeof showToast === 'function') {
          showToast('Добавлено: ' + item.name, 'success');
        }
        var m = document.getElementById('_smr_pricelist_picker_modal');
        if (m) m.remove();
      });
    });
  };

  window._renderSmrAddMenuItems = function(taskId, filterQ) {
    var m = document.getElementById('smr_add_menu_' + taskId);
    if (!m) return;

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    var contrName = t.contractor || (t.subcontract && t.subcontract.contractor_name) || '';

    var allItems = window._getSmrPricePickerItems(filterQ);

    var byCategory = {};
    allItems.forEach(function(it) {
      var cat = it.category || 'Прочее';
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(it);
    });

    var groupsHtml = Object.keys(byCategory).map(function(cat) {
      var catItems = byCategory[cat];
      return '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);padding:4px 8px;text-transform:uppercase;background:#f8fafc;border-radius:4px;margin-top:4px">' + escHtml(cat) + '</div>' +
        catItems.map(function(it) {
          return '<div style="padding:5px 8px;border-radius:4px;cursor:pointer;font-size:.8rem;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #f1f5f9" onmouseover="this.style.background=\'#f1f5f9\'" onmouseout="this.style.background=\'\'" onclick="window._addCardSmrLine(\'' + escHtml(taskId) + '\', null, { name: \'' + escHtml(it.name).replace(/'/g, "\\'") + '\', unit: \'' + escHtml(it.unit).replace(/'/g, "\\'") + '\', price: ' + it.price + ' }); document.getElementById(\'smr_add_menu_' + escHtml(taskId) + '\').style.display=\'none\'">' +
            '<span style="font-weight:600;color:var(--text)">' + escHtml(it.name) + '</span>' +
            '<span style="font-weight:700;color:var(--primary);margin-left:8px;white-space:nowrap">' + fmtMoney(it.price) + ' / ' + escHtml(it.unit) + '</span>' +
          '</div>';
        }).join('');
    }).join('');

    m.innerHTML = '<div style="padding:6px;border-bottom:1px solid var(--border);margin-bottom:4px;display:flex;gap:6px">' +
      '<input type="text" placeholder="🔍 Поиск по позициям прайса..." value="' + escHtml(filterQ || '') + '" oninput="window._renderSmrAddMenuItems(\'' + escHtml(taskId) + '\', this.value)" style="flex:1;padding:4px 8px;font-size:.78rem;border:1px solid var(--border);border-radius:4px" autofocus>' +
      '<button type="button" class="btn btn-xs btn-ghost" onclick="window.openQuickSubcontractCreateModal(\'' + escHtml(taskId) + '\',\'' + escHtml(contrName) + '\')" style="font-size:.74rem;white-space:nowrap;color:var(--green);font-weight:700" title="Создать новый прайс субподряда">+ Создать прайс</button>' +
    '</div>' +
    '<div style="max-height:300px;overflow-y:auto">' + (groupsHtml || '<div style="padding:10px;text-align:center;color:var(--text-3);font-size:.78rem">Ничего не найдено</div>') + '</div>';
  };

  window._updateCardSmrLine = function(taskId, idx, field, val) {
    if (guardMobileOfferLocked(taskId)) return;
    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId];
    if (!spec || !spec[idx]) return;
    if (field === 'qty') {
      spec[idx].qty = Math.max(0, parseFloat(val) || 0);

      // Динамический пересчет тарифа для портов СКС 5е (1-3 шт -> 3000 ₽, >3 шт -> 2500 ₽)
      var lineName = (spec[idx].name || '').toLowerCase();
      if (lineName.includes('порт') && (lineName.includes('5e') || lineName.includes('5е') || lineName.includes('скс'))) {
        var newPrice = spec[idx].qty > 3 ? 2500 : 3000;
        spec[idx].price = newPrice;
        var pInp = document.getElementById('smr_row_price_inp_' + taskId + '_' + idx);
        if (pInp && document.activeElement !== pInp) pInp.value = newPrice;
      }

      spec[idx].sum = Math.round(spec[idx].qty * spec[idx].price * 100) / 100;
      var sumEl = document.getElementById('smr_row_sum_' + taskId + '_' + idx);
      if (sumEl) sumEl.textContent = window.fmtMoneyPrecise(spec[idx].sum);
      window._refreshSmrCalculations(taskId);
    } else if (field === 'price') {
      spec[idx].price = Math.max(0, parseFloat(val) || 0);
      spec[idx].sum = Math.round(spec[idx].qty * spec[idx].price * 100) / 100;
      var sumEl = document.getElementById('smr_row_sum_' + taskId + '_' + idx);
      if (sumEl) sumEl.textContent = window.fmtMoneyPrecise(spec[idx].sum);
      window._refreshSmrCalculations(taskId);
    } else if (field === 'name') {
      spec[idx].name = String(val || '');
    } else if (field === 'unit') {
      spec[idx].unit = String(val || '');
    }
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
  };

  window._addCustomCardSmrLine = function(taskId) {
    if (guardMobileOfferLocked(taskId)) return;
    window._taskSmrSpec = window._taskSmrSpec || {};
    if (!window._taskSmrSpec[taskId]) window._taskSmrSpec[taskId] = [];
    window._taskSmrSpec[taskId].push({
      name: '',
      unit: 'шт',
      qty: 1,
      price: 0,
      sum: 0
    });
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window._renderCardSmrTable(taskId);
  };

  window._removeCardSmrLine = function(taskId, idx) {
    if (guardMobileOfferLocked(taskId)) return;
    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId];
    if (!spec) return;
    spec.splice(idx, 1);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window._renderCardSmrTable(taskId);
  };

  window._addCardSmrLine = function(taskId, itemKey, customObj) {
    if (guardMobileOfferLocked(taskId)) return;
    window._taskSmrSpec = window._taskSmrSpec || {};
    if (!window._taskSmrSpec[taskId]) window._taskSmrSpec[taskId] = [];
    var spec = window._taskSmrSpec[taskId];
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;

    if (customObj) {
      spec.push({
        name: customObj.name,
        qty: Number(customObj.qty) || 1,
        unit: customObj.unit || 'шт',
        price: Number(customObj.price) || 0,
        sum: Math.round((Number(customObj.qty) || 1) * (Number(customObj.price) || 0) * 100) / 100
      });
      if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
      window._renderCardSmrTable(taskId);
      return;
    }

    var catalog = {
      // Шкафы ТКШ
      tksh_42u: { name: 'Монтаж напольного ТКШ 42-48U', qty: 1, unit: 'шт', price: 10000 },
      tksh_32u: { name: 'Монтаж напольного ТКШ 32U', qty: 1, unit: 'шт', price: 8000 },
      tksh_18u: { name: 'Монтаж навесного ТКШ 18-22U', qty: 1, unit: 'шт', price: 6500 },
      tksh_swap: { name: 'Замена ТКШ с перемонтажом оборудования', qty: 1, unit: 'шт', price: 10000 },
      tksh_reterminate: { name: 'Перешивка портов при замене ТКШ (за порт)', qty: 10, unit: 'порт', price: 500 },
      tksh_demount_42u: { name: 'Демонтаж напольного ТКШ 42U', qty: 1, unit: 'шт', price: 7000 },
      tksh_demount_18u: { name: 'Демонтаж навесного ТКШ до 22U', qty: 1, unit: 'шт', price: 5000 },
      tksh_mod_600: { name: 'Модернизация шкафа 600мм', qty: 1, unit: 'шт', price: 3000 },
      // СКС и Оптика
      port_5e: { name: 'Монтаж порта СКС кат. 5е', qty: 1, unit: 'порт', price: 3000 },
      port_6: { name: 'Монтаж порта СКС кат. 6/6А', qty: 1, unit: 'порт', price: 3000 },
      port_optics: { name: 'Монтаж оптического порта (дуплекс) OS2/OM3', qty: 2, unit: 'порт', price: 3000 },
      port_reinstall: { name: 'Демонтаж с последующим монтажом за порт', qty: 1, unit: 'порт', price: 1000 },
      port_move: { name: 'Перемещение/восстановление портов', qty: 1, unit: 'порт', price: 1500 },
      cable_utp: { name: 'Прокладка кабеля UTP витая пара', qty: 50, unit: 'м', price: 50 },
      socket_rj45: { name: 'Установка розетки RJ-45 с расключением', qty: 2, unit: 'шт', price: 350 },
      cable_duct: { name: 'Монтаж кабель-канала до 40мм', qty: 10, unit: 'м', price: 120 },
      patch_panel: { name: 'Монтаж и расшивка патч-панели 24 порта', qty: 1, unit: 'шт', price: 2500 },
      fluke_test: { name: 'Тестирование и маркировка портов (Fluke)', qty: 10, unit: 'порт', price: 150 },
      // Транспорт и командировочные расходы (по прайсу ТЗ)
      travel_city: { name: 'Выезд внутри города (<10 км)', qty: 1, unit: 'выезд', price: 300 },
      travel_km: { name: 'Транспортные расходы (компенсация авто свыше 10 км)', qty: Math.max(1, Math.round(parseFloat(t.distance_km || 0) > 10 ? (parseFloat(t.distance_km || 0) - 10) : 50)), unit: 'км', price: 12 },
      travel_daily: { name: 'Суточные расходы монтажника (700 ₽/день)', qty: 2, unit: 'день', price: 700 },
      travel_hotel: { name: 'Проживание в гостинице / найм жилья', qty: 2, unit: 'сут', price: 2500 },
      travel_delivery: { name: 'Доставка оборудования и материалов на объект', qty: 1, unit: 'рейс', price: 2000 },
      repeat_visit: { name: 'Повторный выезд на объект', qty: 1, unit: 'выезд', price: 3000 },
      custom: { name: 'Дополнительные работы по согласованию', qty: 1, unit: 'усл', price: 5000 }
    };

    var item = catalog[itemKey] || catalog.custom;
    spec.push({
      name: item.name,
      qty: item.qty,
      unit: item.unit,
      price: item.price,
      sum: item.qty * item.price
    });
    var menu = document.getElementById('smr_add_menu_' + taskId);
    if (menu) menu.style.display = 'none';
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window._renderCardSmrTable(taskId);
  };

  window._onSmrOwnCompanyChange = function(taskId, ownCompanyId) {
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (t) t.own_company_id = Number(ownCompanyId);
    if (typeof window._markSmrDirty === 'function') window._markSmrDirty(taskId);
    window.renderCardSmrCalculator(taskId);
  };

  window._saveCardSmrSpec = function(taskId, options) {
    options = options || {};
    if (!options._allowOfferSync && guardMobileOfferLocked(taskId, options.silent)) {
      return Promise.resolve({ locked: true });
    }
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (!t) return Promise.resolve();
    var spec = window._taskSmrSpec && window._taskSmrSpec[taskId] ? window._taskSmrSpec[taskId] : [];
    var totalBaseAmount = spec.reduce(function(acc, l){ return acc + (Number(l.sum) || 0); }, 0);
    var thirdParty = window._taskThirdPartySpec && window._taskThirdPartySpec[taskId] ? window._taskThirdPartySpec[taskId] : [];

    var taxCfg = window._getTaskSmrTaxConfig(taskId);
    var taxCalc = window._calculateSmrTaxes(totalBaseAmount, taxCfg.mode, taxCfg.included, taskId);

    var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
    var curSub = (window._curCardSubcontracts || [])[activeIdx] || (window._curCardSubcontracts || [])[0] || null;
    var cName = (curSub && curSub.contractor_name) || t.contractor || '';
    if (!cName) {
      if (!options.silent) alert('Пожалуйста, сначала назначьте исполнителя СМР (подрядчика)!');
      return Promise.resolve();
    }

    var cObj = (S.contractors || []).find(function(c){ return c.name_short === cName; });
    var ownId = (curSub && curSub.own_company_id) || t.own_company_id || (t.customer && t.customer.toLowerCase().includes('сбер') ? 2 : 1);
    var ports = 0;
    spec.forEach(function(l){
      if (l.name && l.name.toLowerCase().includes('порт')) ports += (Number(l.qty) || 0);
    });

    var appendixNumEl = document.getElementById('sub_order_appendix_num_' + taskId);
    var orderNumEl = document.getElementById('sub_order_order_num_' + taskId);
    var workDaysEl = document.getElementById('sub_order_work_days_' + taskId);
    var paymentDaysEl = document.getElementById('sub_order_payment_days_' + taskId);
    var hasAdvanceEl = document.getElementById('sub_order_has_advance_' + taskId);
    var advancePctEl = document.getElementById('sub_order_advance_pct_' + taskId);
    var advanceAmountEl = document.getElementById('sub_order_advance_amount_' + taskId);
    var hasInterimEl = document.getElementById('sub_order_has_interim_' + taskId);
    var interimPctEl = document.getElementById('sub_order_interim_pct_' + taskId);
    var interimAmountEl = document.getElementById('sub_order_interim_amount_' + taskId);

    var existingOrderParams = (curSub && curSub.calculation_details && curSub.calculation_details.order_params) ||
                              (t.raw_data && t.raw_data.orderParams) ||
                              (t.rawData && t.rawData.orderParams) || {};

    var orderParams = {
      appendix_num: appendixNumEl ? parseInt(appendixNumEl.value, 10) || 2 : (existingOrderParams.appendix_num || 2),
      order_num: orderNumEl ? parseInt(orderNumEl.value, 10) || 1 : (existingOrderParams.order_num || (curSub ? curSub.id : 1)),
      work_days: workDaysEl ? parseInt(workDaysEl.value, 10) || 5 : (existingOrderParams.work_days || 5),
      payment_days: paymentDaysEl ? parseInt(paymentDaysEl.value, 10) || 15 : (existingOrderParams.payment_days || 15),
      has_advance: hasAdvanceEl ? !!hasAdvanceEl.checked : Boolean(existingOrderParams.has_advance),
      advance_pct: advancePctEl ? parseFloat(advancePctEl.value) || 0 : (existingOrderParams.advance_pct || 0),
      advance_amount: advanceAmountEl ? parseFloat(advanceAmountEl.value) || 0 : (existingOrderParams.advance_amount || 0),
      has_interim: hasInterimEl ? !!hasInterimEl.checked : Boolean(existingOrderParams.has_interim),
      interim_pct: interimPctEl ? parseFloat(interimPctEl.value) || 0 : (existingOrderParams.interim_pct || 0),
      interim_amount: interimAmountEl ? parseFloat(interimAmountEl.value) || 0 : (existingOrderParams.interim_amount || 0)
    };

    var offerStateMeta = (typeof window.getMobileOrderOfferState === 'function')
      ? window.getMobileOrderOfferState(taskId, curSub)
      : { offer: null, addendums: [] };

    var payload = {
      subcontract_id: curSub ? curSub.id : null,
      contractor_id: (curSub && curSub.contractor_id) || (cObj ? cObj.id : null),
      contractor_name: cName,
      own_company_id: ownId,
      contractor_contract_id: (curSub && curSub.contractor_contract_id) || null,
      price_list_id: (curSub && curSub.price_list_id) || null,
      agreement_number: (curSub && curSub.agreement_number) || 'Приложение № ' + orderParams.appendix_num + ' (Заявка № ' + orderParams.order_num + ')',
      agreement_date: (curSub && curSub.agreement_date) || new Date().toISOString().slice(0, 10),
      work_type: t.work_type || 'Монтаж СКС',
      price_agreed: (typeof window._getSubOrderTotalAmount === 'function') ? window._getSubOrderTotalAmount(taskId) : taxCalc.totalWithTax,
      deadline: t.deadline || null,
      order_params: orderParams,
      calculation_details: {
        lines: spec,
        third_party_lines: thirdParty,
        tax_details: taxCalc,
        order_params: orderParams,
        offer_acceptance: offerStateMeta.offer || undefined,
        addendums: (offerStateMeta.addendums && offerStateMeta.addendums.length) ? offerStateMeta.addendums : undefined
      },
      ports_count: ports || parseInt(t.in_order ?? t.inOrder ?? 0, 10) || 0,
      distance_km: parseFloat(t.distance_km || 0)
    };

    var btn = document.getElementById('save_smr_spec_btn');
    if (btn && !options.silent) { btn.disabled = true; btn.textContent = 'Сохранение…'; }

    return api('/tasks/' + encodeURIComponent(taskId) + '/subcontract-wizard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(function(res) {
      var savedTotal = (typeof window._getSubOrderTotalAmount === 'function') ? window._getSubOrderTotalAmount(taskId) : taxCalc.totalWithTax;
      if (!options.silent && typeof showToast === 'function') showToast('✅ Спецификация и расчет СМР сохранены!', 'success');
      t.price_agreed = savedTotal;
      t.rawData = t.rawData || {};
      t.rawData.smrTaxDetails = taxCalc;
      if (res && res.subcontract) {
        if (!window._curCardSubcontracts) window._curCardSubcontracts = [];
        var exIdx = window._curCardSubcontracts.findIndex(function(s){ return s.id === res.subcontract.id; });
        if (exIdx >= 0) window._curCardSubcontracts[exIdx] = res.subcontract;
        else window._curCardSubcontracts.unshift(res.subcontract);
      }
      return res;
    })
    .catch(function(err) {
      console.error('Error saving smr spec:', err);
      if (!options.silent) alert('Ошибка сохранения сметы: ' + err.message);
      throw err;
    })
    .finally(function() {
      if (btn && !options.silent) { btn.disabled = false; btn.innerHTML = '<span class="mob-hide-on-mobile">💾 </span>Сохранить изменения'; }
    });
  };

  // 4. КОНСТРУКТОР-WIZARD НАЗНАЧЕНИЯ ПОДРЯДЧИКА
  window.openSubcontractWizardModal = function(taskId, editSubId) {
    var old = document.getElementById('_subcontract_wizard_modal');
    if (old) old.remove();

    var targetId = (typeof S !== 'undefined' && S.page === 'kanban') ? ('kcard_' + taskId) : ('task_row_' + taskId);
    if (window.savePageScroll) window.savePageScroll(targetId);

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var editSub = editSubId ? ((window._curCardSubcontracts || []).find(function(s){ return String(s.id) === String(editSubId); }) || null) : null;
    window._wizEditSubId = editSub ? editSub.id : (editSubId || null);
    window._wizIsEditMode = Boolean(editSub);

    var subsList = (S.contractors || []).filter(function(c) {
      if (!c || !c.name_short) return false;
      if (c.type === 'customer') return false;
      if (String(c.inn || '').startsWith('CUST-')) return false;
      return true;
    }).sort(function(a, b) {
      return (a.name_short || '').localeCompare(b.name_short || '', 'ru');
    });

    // Определяем начального подрядчика
    var initialCId = '';
    var initialCName = '';
    var initialCInn = '';

    if (editSub && editSub.contractor_id) {
      initialCId = String(editSub.contractor_id);
      initialCName = editSub.contractor_name || '';
      initialCInn = editSub.contractor_inn || '';
    } else if (t.contractor) {
      var matchC = subsList.find(function(c){ return c.name_short.trim().toLowerCase() === t.contractor.trim().toLowerCase(); });
      if (matchC) {
        initialCId = String(matchC.id);
        initialCName = matchC.name_short;
        initialCInn = matchC.inn || '';
      }
    }

    var defaultPorts = parseInt(t.in_order ?? t.inOrder ?? 0, 10) || 0;
    var defaultKm = parseFloat(t.distance_km || 0) || 0;

    var modal = document.createElement('div');
    modal.id = '_subcontract_wizard_modal';
    modal.className = 'modal-overlay';
    modal.innerHTML = '<div class="modal-box" style="max-width:680px;width:95%;max-height:90vh;overflow-y:auto">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem;border-bottom:1.5px solid var(--border);padding-bottom:.75rem">' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.15rem;display:flex;align-items:center;gap:6px">' +
            '<span>🤝 Конструктор поручения подрядчику</span>' +
          '</h3>' +
          '<div style="font-size:.78rem;color:var(--text-3);margin-top:2px">Заявка № <b>' + escHtml(taskId) + '</b> • ' + escHtml(t.address || t.region || '') + '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost wiz-inner-close-btn" onclick="document.getElementById(\'_subcontract_wizard_modal\').remove()">✕</button>' +
      '</div>' +

      // ШАГ 1: ВЫБОР ПОДРЯДЧИКА
      '<div class="card p" style="margin-bottom:10px;background:#f8fafc;border:1px solid var(--border)">' +
        '<div style="font-weight:700;font-size:.85rem;color:var(--text);margin-bottom:6px">Шаг 1. Организация / Исполнитель СМР *</div>' +
        '<input type="hidden" id="wiz_contractor_id" value="' + escHtml(initialCId) + '">' +
        '<input type="hidden" id="wiz_contractor_name" value="' + escHtml(initialCName) + '">' +

        '<div id="wiz_c_selected_box" class="mob-wiz-selected-row" style="display:' + (initialCName ? 'flex' : 'none') + ';align-items:center;justify-content:space-between;padding:8px 12px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px">' +
          '<div>' +
            '<div style="font-weight:700;color:#166534;font-size:.9rem">🏢 <span id="wiz_selected_c_name">' + escHtml(initialCName) + '</span></div>' +
            '<div style="font-size:.76rem;color:#15803d">ИНН: <span id="wiz_selected_c_inn">' + escHtml(initialCInn || '—') + '</span></div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window._wizClearContractor()" style="font-size:.78rem;color:#166534">Сменить ✕</button>' +
        '</div>' +

        '<div id="wiz_c_picker_box" style="display:' + (initialCName ? 'none' : 'block') + '">' +
          '<input type="text" id="wiz_c_search" placeholder="🔍 Начните вводить название (Хомич, Елагин...) или ИНН..." style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;margin-bottom:6px" oninput="window._wizFilterContractors(this.value)">' +
          '<div id="wiz_contractors_list" style="max-height:130px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;background:#fff"></div>' +
        '</div>' +
      '</div>' +

      // КОНФЛИКТ 2 ПОДРЯДЧИКОВ (явный выбор replace / split)
      '<div id="wiz_conflict_container" style="display:none;margin-bottom:10px"></div>' +

      // ШАГ 2: ПРОВЕРКА ДОГОВОРА И ПРАЙС-ЛИСТА (СЕРДЦЕ ЛОГИКИ АЛЕКСЕЯ)
      '<div id="wiz_step2_container" style="display:' + (initialCId ? 'block' : 'none') + ';margin-bottom:10px">' +
        '<div class="card p" style="border:1.5px solid var(--border);background:#fff">' +
          '<div style="font-weight:700;font-size:.85rem;color:var(--text);margin-bottom:8px">Шаг 2. Договор, Собственное юрлицо и расчет цен</div>' +
          '<div id="wiz_contracts_loading" class="t3" style="font-size:.8rem">Проверка договоров и прайсов подрядчика…</div>' +
          '<div id="wiz_contracts_body"></div>' +
        '</div>' +
      '</div>' +

      // ШАГ 3: МОНТАЖНИК, АВТО И ДЕДЛАЙН
      '<div id="wiz_step3_container" style="display:' + (initialCId ? 'block' : 'none') + ';margin-bottom:12px">' +
        '<div class="card p" style="border:1.5px solid var(--border);background:#fff">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
            '<div style="font-weight:700;font-size:.85rem;color:var(--text)">Шаг 3. Монтажник на объекте (для Заказ-наряда и Допуска)</div>' +
            '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
              '<label style="display:inline-flex;align-items:center;gap:5px;font-size:.74rem;color:var(--text-2);cursor:pointer;user-select:none">' +
                '<input type="checkbox" id="wiz_spec_show_all">' +
                '<span>Вся база</span>' +
              '</label>' +
              '<button type="button" class="btn btn-xs btn-ghost" id="wiz_btn_add_specialist" style="border:1px dashed #93c5fd;color:var(--blue);font-weight:700;font-size:.74rem;padding:3px 8px">+ Добавить монтажника</button>' +
            '</div>' +
          '</div>' +

          '<input type="hidden" id="wiz_specialist_id" value="' + escHtml(editSub && editSub.specialist_id ? String(editSub.specialist_id) : '') + '">' +
          '<input type="hidden" id="wiz_installer_fio" value="' + escHtml(editSub && editSub.installer_fio ? editSub.installer_fio : '') + '">' +

          '<div id="wiz_spec_selected_box" class="mob-wiz-selected-row" style="display:none;align-items:center;justify-content:space-between;padding:8px 12px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px;margin-bottom:8px;gap:8px">' +
            '<div>' +
              '<div style="font-weight:700;color:#166534;font-size:.88rem;display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                '<span id="wiz_spec_selected_name"></span>' +
                '<span id="wiz_spec_selected_badges"></span>' +
              '</div>' +
              '<div id="wiz_spec_selected_meta" style="font-size:.75rem;color:#15803d;margin-top:2px"></div>' +
            '</div>' +
            '<button type="button" class="btn btn-sm btn-ghost" id="wiz_spec_clear_btn" style="font-size:.76rem;color:#166534">Сменить ✕</button>' +
          '</div>' +

          '<div id="wiz_spec_picker_box" style="margin-bottom:8px">' +
            '<input type="text" id="wiz_spec_search_inp" placeholder="🔍 Поиск монтажника по ФИО, телефону или логину..." autocomplete="off" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;margin-bottom:6px">' +
            '<div id="wiz_spec_count_hint" style="font-size:.72rem;color:var(--text-3);margin-bottom:4px"></div>' +
            '<div id="wiz_spec_results_list" style="max-height:190px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;background:#fff"></div>' +
          '</div>' +

          '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:8px">' +
            '<div>' +
              '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Телефон</label>' +
              '<input type="text" id="wiz_installer_phone" placeholder="+7..." value="' + escHtml(editSub && editSub.installer_phone ? editSub.installer_phone : '') + '" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '</div>' +
            '<div>' +
              '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Паспорт</label>' +
              '<input type="text" id="wiz_installer_pass" placeholder="Серия, номер, кем выдан" value="' + escHtml(editSub && editSub.installer_passport ? editSub.installer_passport : '') + '" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '</div>' +
            '<div>' +
              '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Госномер авто</label>' +
              '<input type="text" id="wiz_installer_auto" placeholder="х777хх 178" value="' + escHtml(editSub && editSub.auto_number ? editSub.auto_number : '') + '" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '</div>' +
            '<div>' +
              '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Срок (дедлайн)</label>' +
              '<input type="date" id="wiz_deadline" value="' + ((editSub && editSub.deadline) ? String(editSub.deadline).slice(0, 10) : (t.deadline ? String(t.deadline).slice(0, 10) : '')) + '" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // КНОПКИ ДЕЙСТВИЯ
      '<div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center;border-top:1.5px solid var(--border);padding-top:12px">' +
        '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'_subcontract_wizard_modal\').remove()">Отмена</button>' +
        '<button type="button" class="btn btn-primary" id="wiz_save_btn" onclick="window._wizSubmit(\'' + escHtml(taskId) + '\')" style="padding:8px 18px;font-weight:700">' +
          '✓ Подтвердить и сформировать поручение' +
        '</button>' +
      '</div>' +
    '</div>';

    document.body.appendChild(modal);

    var specSearchInp = document.getElementById('wiz_spec_search_inp');
    var specShowAllChk = document.getElementById('wiz_spec_show_all');
    var specClearBtn = document.getElementById('wiz_spec_clear_btn');
    var specAddBtn = document.getElementById('wiz_btn_add_specialist');

    if (specSearchInp) {
      specSearchInp.addEventListener('input', function() {
        var curCid = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
        var curCname = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
        var curShowAll = specShowAllChk ? specShowAllChk.checked : false;
        window._wizRenderSpecialistsOptions(curCid, curCname, curShowAll, null, specSearchInp.value);
      });
    }
    if (specShowAllChk) {
      specShowAllChk.addEventListener('change', function() {
        window._wizOnShowAllSpecsChange(specShowAllChk.checked);
      });
    }
    if (specClearBtn) {
      specClearBtn.addEventListener('click', function() {
        window._wizClearSpecialistSelection();
      });
    }
    if (specAddBtn) {
      specAddBtn.addEventListener('click', function() {
        var curCid = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
        var curCname = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
        if (!curCid) return alert('Сначала выберите организацию-подрядчика на Шаге 1');
        if (typeof window.openAddInstallerModal !== 'function') {
          return alert('Форма добавления монтажника недоступна на текущей странице');
        }
        window.openAddInstallerModal(parseInt(curCid, 10), curCname, function(savedSpec) {
          if (!document.getElementById('_subcontract_wizard_modal')) return;
          var newId = savedSpec && savedSpec.id ? String(savedSpec.id) : '';
          window._wizRenderSpecialistsOptions(curCid, curCname, false, newId, '');
          if (newId) window._wizOnSpecialistSelect(newId);
        });
      });
    }

    if (initialCId) {
      window._wizRenderSpecialistsOptions(initialCId, initialCName, false, editSub && editSub.specialist_id ? editSub.specialist_id : '');
      window._wizLoadContractorData(initialCId, taskId);
    } else {
      window._wizRenderSpecialistsOptions('', '', true, '');
      window._wizFilterContractors('');
    }
    var hasLoadedForTask = Array.isArray(window._curCardSubcontracts) && window._curCardSubcontracts.some(function(s) {
      return String(s.task_id) === String(taskId);
    });
    if (!hasLoadedForTask && typeof window.loadSubcontractWizardSubcontracts === 'function') {
      window.loadSubcontractWizardSubcontracts(taskId, function() {
        var curCid = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
        var curCname = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
        window._wizUpdateConflictUi(curCid, curCname);
      });
    } else {
      window._wizUpdateConflictUi(initialCId, initialCName);
    }
  };

  // Фильтр подрядчиков в модалке
  window._wizFilterContractors = function(q) {
    var query = (q || '').trim().toLowerCase();
    var listEl = document.getElementById('wiz_contractors_list');
    if (!listEl) return;

    var subsList = (S.contractors || []).filter(function(c) {
      if (!c || !c.name_short) return false;
      if (c.type === 'customer') return false;
      if (String(c.inn || '').startsWith('CUST-')) return false;
      return true;
    });

    var filtered = subsList.filter(function(c) {
      if (!query) return true;
      return (c.name_short || '').toLowerCase().indexOf(query) !== -1 ||
             (c.inn || '').toLowerCase().indexOf(query) !== -1;
    });

    if (!filtered.length) {
      listEl.innerHTML = '<div style="padding:10px;text-align:center;color:var(--text-3);font-size:.82rem">Подрядчик не найден</div>';
      return;
    }

    listEl.innerHTML = filtered.map(function(c) {
      var sName = escHtml(c.name_short);
      var sInn = escHtml(c.inn || '—');
      return '<div style="cursor:pointer;padding:8px 12px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center" ' +
        'onmouseover="this.style.background=\'var(--bg)\'" onmouseout="this.style.background=\'\'" ' +
        'onclick="window._wizSelectContractor(\'' + c.id + '\', \'' + sName.replace(/'/g, "\\'") + '\', \'' + sInn.replace(/'/g, "\\'") + '\')">' +
          '<div style="font-weight:700;font-size:.85rem;color:var(--text)">🏢 ' + sName + '</div>' +
          '<div class="t3" style="font-size:.76rem">ИНН ' + sInn + '</div>' +
      '</div>';
    }).join('');
  };

  window._wizSelectContractor = function(id, name, inn) {
    var inpHid = document.getElementById('wiz_contractor_id');
    var inpNameHid = document.getElementById('wiz_contractor_name');
    if (inpHid) inpHid.value = id;
    if (inpNameHid) inpNameHid.value = name;

    var sNameEl = document.getElementById('wiz_selected_c_name');
    var sInnEl = document.getElementById('wiz_selected_c_inn');
    if (sNameEl) sNameEl.textContent = name;
    if (sInnEl) sInnEl.textContent = inn;

    var selBox = document.getElementById('wiz_c_selected_box');
    var pickBox = document.getElementById('wiz_c_picker_box');
    if (selBox) selBox.style.display = 'flex';
    if (pickBox) pickBox.style.display = 'none';

    var step2 = document.getElementById('wiz_step2_container');
    var step3 = document.getElementById('wiz_step3_container');
    if (step2) step2.style.display = 'block';
    if (step3) step3.style.display = 'block';

    var taskId = (window._curWizTask && window._curWizTask.id) || S.cardId;
    window._wizRenderSpecialistsOptions(id, name, false, '');
    window._wizUpdateConflictUi(id, name);
    window._wizLoadContractorData(id, taskId);
  };

  window._wizGetActiveOtherSubs = function(contractorId, contractorName) {
    if (window._wizIsEditMode) return [];
    var taskId = (window._curWizTask && window._curWizTask.id) || S.cardId;
    var cid = contractorId ? String(contractorId) : '';
    var cNameL = String(contractorName || '').trim().toLowerCase();
    return (window._curCardSubcontracts || []).filter(function(s) {
      if (!s || String(s.task_id) !== String(taskId)) return false;
      var st = String(s.status || '').toLowerCase();
      if (st === 'cancelled' || st === 'replaced' || st === 'closed') return false;
      var sameId = cid && s.contractor_id && String(s.contractor_id) === cid;
      var sameName = cNameL && s.contractor_name && String(s.contractor_name).trim().toLowerCase() === cNameL;
      return !sameId && !sameName;
    });
  };

  window._wizUpdateConflictUi = function(contractorId, contractorName) {
    var box = document.getElementById('wiz_conflict_container');
    if (!box) return;
    if (!contractorId && !contractorName) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }
    var otherActive = window._wizGetActiveOtherSubs(contractorId, contractorName);
    if (!otherActive.length) {
      box.style.display = 'none';
      box.innerHTML = '';
      return;
    }

    var curListHtml = otherActive.map(function(s) {
      return '<div style="font-size:.78rem;color:#7c2d12;margin-top:2px">• <b>' + escHtml(s.contractor_name || 'Подрядчик') + '</b> (' + (Number(s.ports_count) || 0) + ' шт., статус: ' + escHtml(s.status || 'assigned') + ')</div>';
    }).join('');

    var tId = (window._curWizTask && window._curWizTask.id) || '';
    box.style.display = 'block';
    box.innerHTML = '<div class="card p" style="border:1.5px solid #f59e0b;background:#fffbeb">' +
      '<div style="font-weight:700;font-size:.85rem;color:#92400e;margin-bottom:4px">⚠️ На заявке уже назначен активный подрядчик</div>' +
      curListHtml +
      '<div style="font-size:.76rem;color:#92400e;margin-top:6px;margin-bottom:8px">Выберите, как оформить новое поручение для «' + escHtml(contractorName) + '»:</div>' +
      '<div style="display:flex;flex-direction:column;gap:6px">' +
        '<label style="display:flex;align-items:flex-start;gap:8px;padding:8px 10px;background:#fff;border:1px solid #fde68a;border-radius:6px;cursor:pointer">' +
          '<input type="radio" name="wiz_conflict_mode" id="wiz_cm_replace" value="replace" checked style="margin-top:3px">' +
          '<span style="font-size:.82rem"><b>🔄 Заменить текущего подрядчика на этой заявке</b><br><span style="font-size:.74rem;color:var(--text-3)">Предыдущее поручение закроется со статусом «Заменён», заявка перейдёт новому подрядчику.</span></span>' +
        '</label>' +
        (tId ? (
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;background:#eff6ff;border:1px dashed #93c5fd;border-radius:6px">' +
            '<span style="font-size:.76rem;color:#1e3a8a">Нужно оставить обоих подрядчиков? Разделите объект на отдельную связанную заявку:</span>' +
            '<button type="button" class="btn btn-xs btn-primary" id="wizOpenSplitObjBtn">🔀 Разделить объект →</button>' +
          '</div>'
        ) : '') +
      '</div>' +
    '</div>';
    var splitRedirectBtn = document.getElementById('wizOpenSplitObjBtn');
    if (splitRedirectBtn && tId) {
      splitRedirectBtn.addEventListener('click', function() {
        var modalEl = document.getElementById('_subcontract_wizard_modal');
        if (modalEl) modalEl.remove();
        if (typeof window.openSplitTaskModal === 'function') window.openSplitTaskModal(tId);
      });
    }
  };

  window._wizOnConflictModeChange = function() {};

  function formatWizSpecBadges(sp) {
    if (!sp) return '';
    var rLower = String(sp.user_role || '').toLowerCase();
    var isOffice = ['admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer'].includes(rLower);
    var lkBadge = '';
    if (sp.user_username) {
      lkBadge = isOffice
        ? '<span class="badge b-blue" style="font-size:.66rem">🏢 Офисный ЛК: ' + escHtml(sp.user_username) + '</span>'
        : '<span class="badge b-green" style="font-size:.66rem">🔑 ЛК: ' + escHtml(sp.user_username) + '</span>';
    } else if (sp.suggested_user && sp.suggested_user.username) {
      lkBadge = '<span class="badge b-orange" style="font-size:.66rem">💡 Аккаунт: ' + escHtml(sp.suggested_user.username) + ' (не привязан)</span>';
    } else {
      lkBadge = '<span class="badge b-gray" style="font-size:.66rem">⚪ Нет ЛК</span>';
    }
    var poaCnt = Number(sp.active_poa_count || 0);
    var poaBadge = poaCnt > 0
      ? '<span class="badge b-blue" style="font-size:.66rem">📜 ДОВ: ' + poaCnt + '</span>'
      : '';
    return lkBadge + (poaBadge ? ' ' + poaBadge : '');
  }

  window._wizClearSpecialistSelection = function() {
    var hid = document.getElementById('wiz_specialist_id');
    var fio = document.getElementById('wiz_installer_fio');
    var phone = document.getElementById('wiz_installer_phone');
    var pass = document.getElementById('wiz_installer_pass');
    var auto = document.getElementById('wiz_installer_auto');
    if (hid) hid.value = '';
    if (fio) fio.value = '';
    if (phone) phone.value = '';
    if (pass) pass.value = '';
    if (auto) auto.value = '';

    var selBox = document.getElementById('wiz_spec_selected_box');
    var pickBox = document.getElementById('wiz_spec_picker_box');
    if (selBox) selBox.style.display = 'none';
    if (pickBox) pickBox.style.display = 'block';

    var cId = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
    var cName = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
    var chk = document.getElementById('wiz_spec_show_all');
    var searchInp = document.getElementById('wiz_spec_search_inp');
    window._wizRenderSpecialistsOptions(cId, cName, chk ? chk.checked : false, '', searchInp ? searchInp.value : '');
    if (searchInp) searchInp.focus();
  };

  window._wizRenderSpecialistsOptions = function(contractorId, contractorName, showAll, selectedSpecId, searchQuery) {
    var listEl = document.getElementById('wiz_spec_results_list');
    var hintEl = document.getElementById('wiz_spec_count_hint');
    var chkEl = document.getElementById('wiz_spec_show_all');
    var searchEl = document.getElementById('wiz_spec_search_inp');
    var selBox = document.getElementById('wiz_spec_selected_box');
    var pickBox = document.getElementById('wiz_spec_picker_box');
    if (!listEl) return;

    var allSpecs = (S.specialists || []).slice().sort(function(a, b) {
      return String(a.full_name || '').trim().localeCompare(String(b.full_name || '').trim(), 'ru');
    });

    var cidNum = contractorId ? Number(contractorId) : null;
    var cNameL = String(contractorName || '').trim().toLowerCase();
    var staffSpecs = allSpecs.filter(function(sp) {
      if (!sp) return false;
      if (cidNum && Number(sp.contractor_id) === cidNum) return true;
      var spOrg = String(sp.contractor_name || sp.organization || '').trim().toLowerCase();
      return Boolean(cNameL && spOrg && (spOrg === cNameL || spOrg.includes(cNameL) || cNameL.includes(spOrg)));
    });
    var staffIds = new Set(staffSpecs.map(function(sp) { return String(sp.id); }));
    var otherSpecs = allSpecs.filter(function(sp) { return !staffIds.has(String(sp.id)); });

    var forceShowAll = Boolean(showAll || staffSpecs.length === 0);
    if (chkEl && selectedSpecId !== null && searchQuery === undefined) chkEl.checked = forceShowAll;

    var curVal = selectedSpecId !== undefined && selectedSpecId !== null
      ? String(selectedSpecId)
      : (document.getElementById('wiz_specialist_id') ? document.getElementById('wiz_specialist_id').value : '');

    if (!curVal && staffSpecs.length === 1 && !window._wizIsEditMode && searchQuery === undefined) {
      curVal = String(staffSpecs[0].id);
      window._wizOnSpecialistSelect(curVal);
      return;
    }

    var q = String(searchQuery !== undefined ? searchQuery : (searchEl ? searchEl.value : '')).trim().toLowerCase();
    var poolList = (forceShowAll || q.length >= 2)
      ? staffSpecs.concat(otherSpecs)
      : staffSpecs;

    var filtered = poolList.filter(function(sp) {
      if (!q) return true;
      var hay = [
        sp.full_name,
        sp.phone,
        sp.user_username,
        sp.contractor_name,
        sp.organization
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    if (hintEl) {
      if (staffSpecs.length === 0 && !q) {
        hintEl.textContent = 'У подрядчика нет монтажников в штате — показана вся база (' + filtered.length + ')';
      } else if (q) {
        hintEl.textContent = 'Найдено по запросу: ' + filtered.length + ' из ' + poolList.length;
      } else {
        hintEl.textContent = forceShowAll
          ? ('Штат: ' + staffSpecs.length + ' · Вся база: ' + filtered.length)
          : ('В штате подрядчика: ' + staffSpecs.length + ' чел.');
      }
    }

    var capped = filtered.slice(0, 60);
    if (!capped.length) {
      listEl.innerHTML = '<div style="padding:10px;text-align:center;color:var(--text-3);font-size:.8rem">Совпадений не найдено. Нажмите «+ Добавить монтажника» или включите «Вся база».</div>';
    } else {
      listEl.innerHTML = capped.map(function(sp) {
        var isStaff = staffIds.has(String(sp.id));
        var isSelected = curVal && String(sp.id) === curVal;
        var orgName = sp.contractor_name || sp.organization || '';
        var orgTag = isStaff
          ? '<span style="color:#166534;font-weight:600">Штат</span>'
          : (orgName ? ('🏢 ' + escHtml(orgName)) : 'Без организации');
        return '<div class="wiz-spec-row" data-spec-id="' + Number(sp.id) + '" style="cursor:pointer;padding:7px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;background:' + (isSelected ? '#eff6ff' : '#fff') + '">' +
          '<div style="min-width:0">' +
            '<div style="font-weight:700;font-size:.84rem;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
              '<span>👷 ' + escHtml(sp.full_name) + '</span>' +
              formatWizSpecBadges(sp) +
            '</div>' +
            '<div style="font-size:.73rem;color:var(--text-3);margin-top:2px;display:flex;gap:8px;flex-wrap:wrap">' +
              '<span>' + orgTag + '</span>' +
              (sp.phone ? ('<span>📞 ' + escHtml(sp.phone) + '</span>') : '') +
              (sp.passport_series_number || sp.passport_raw ? '<span>🪪 Паспорт есть</span>' : '<span style="color:#b45309">⚠️ Нет паспорта</span>') +
            '</div>' +
          '</div>' +
          '<span style="font-size:.74rem;color:var(--blue);font-weight:700;flex-shrink:0">' + (isSelected ? '✓ Выбран' : 'Выбрать') + '</span>' +
        '</div>';
      }).join('') + (filtered.length > 60 ? '<div style="padding:6px 10px;font-size:.73rem;color:var(--text-3);text-align:center;background:#f8fafc">Показаны первые 60 из ' + filtered.length + ' — уточните поиск по ФИО</div>' : '');

      listEl.querySelectorAll('.wiz-spec-row').forEach(function(rowEl) {
        rowEl.addEventListener('click', function() {
          window._wizOnSpecialistSelect(rowEl.getAttribute('data-spec-id'));
        });
      });
    }

    if (curVal && selBox && pickBox && selectedSpecId !== null) {
      var spObj = allSpecs.find(function(s){ return String(s.id) === curVal; });
      if (spObj) {
        var nameEl = document.getElementById('wiz_spec_selected_name');
        var badgesEl = document.getElementById('wiz_spec_selected_badges');
        var metaEl = document.getElementById('wiz_spec_selected_meta');
        if (nameEl) nameEl.textContent = '👷 ' + (spObj.full_name || '');
        if (badgesEl) badgesEl.innerHTML = formatWizSpecBadges(spObj);
        if (metaEl) metaEl.textContent = [spObj.phone ? ('📞 ' + spObj.phone) : '', spObj.contractor_name || spObj.organization || ''].filter(Boolean).join(' · ');
        selBox.style.display = 'flex';
        pickBox.style.display = 'none';
      } else {
        selBox.style.display = 'none';
        pickBox.style.display = 'block';
      }
    } else if (!curVal && selBox && pickBox) {
      var curFioFallback = document.getElementById('wiz_installer_fio') ? document.getElementById('wiz_installer_fio').value : '';
      if (!curFioFallback) {
        selBox.style.display = 'none';
        pickBox.style.display = 'block';
      }
    }
  };

  window._wizOnShowAllSpecsChange = function(checked) {
    var cId = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
    var cName = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
    var curSpec = document.getElementById('wiz_specialist_id') ? document.getElementById('wiz_specialist_id').value : '';
    var searchEl = document.getElementById('wiz_spec_search_inp');
    window._wizRenderSpecialistsOptions(cId, cName, checked, curSpec, searchEl ? searchEl.value : '');
  };

  window._wizOnManualFioInput = function() {};

  window._wizClearContractor = function() {
    var inpHid = document.getElementById('wiz_contractor_id');
    var inpNameHid = document.getElementById('wiz_contractor_name');
    if (inpHid) inpHid.value = '';
    if (inpNameHid) inpNameHid.value = '';
    var hidSpec = document.getElementById('wiz_specialist_id');
    if (hidSpec) hidSpec.value = '';
    var fioInp = document.getElementById('wiz_installer_fio');
    if (fioInp) fioInp.value = '';
    var phoneInp = document.getElementById('wiz_installer_phone');
    if (phoneInp) phoneInp.value = '';
    var passInp = document.getElementById('wiz_installer_pass');
    if (passInp) passInp.value = '';
    var autoInp = document.getElementById('wiz_installer_auto');
    if (autoInp) autoInp.value = '';
    window._wizRenderSpecialistsOptions('', '', true, '');

    var selBox = document.getElementById('wiz_c_selected_box');
    var pickBox = document.getElementById('wiz_c_picker_box');
    if (selBox) selBox.style.display = 'none';
    if (pickBox) pickBox.style.display = 'block';

    var conflictContainer = document.getElementById('wiz_conflict_container');
    if (conflictContainer) { conflictContainer.style.display = 'none'; conflictContainer.innerHTML = ''; }
    var step2 = document.getElementById('wiz_step2_container');
    var step3 = document.getElementById('wiz_step3_container');
    if (step2) step2.style.display = 'none';
    if (step3) step3.style.display = 'none';
  };

  // Загрузка договоров и предыдущих подрядов подрядчика
  window._wizLoadContractorData = function(contractorId, taskId) {
    var loadEl = document.getElementById('wiz_contracts_loading');
    var bodyEl = document.getElementById('wiz_contracts_body');
    if (loadEl) loadEl.style.display = 'block';
    if (bodyEl) bodyEl.innerHTML = '';

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    window._curWizTask = t;
    var isSber = (t.customer || '').toLowerCase().includes('сбер');

    Promise.all([
      api('/contractors/' + contractorId + '/contracts').catch(function(){ return []; }),
      api('/contractors/' + contractorId + '/previous-subcontracts').catch(function(){ return []; })
    ]).then(function(res) {
      if (loadEl) loadEl.style.display = 'none';
      var contracts = res[0] || [];
      var prevSubs = res[1] || [];

      window._curWizContracts = contracts;
      window._curWizPrevSubs = prevSubs;

      var defOwnId = t.own_company_id || (t.contract && t.contract.own_company_id) || (isSber ? 2 : 1);

      // Рассчитываем текущую сметную стоимость с вкладки Исполнение / СМР
      var existingSmrTotal = 0;
      if (window._taskSmrSpec && window._taskSmrSpec[taskId]) {
        window._taskSmrSpec[taskId].forEach(function(x){ existingSmrTotal += (Number(x.qty)||1)*(Number(x.price)||0); });
      }
      if (window._taskThirdPartySpec && window._taskThirdPartySpec[taskId]) {
        window._taskThirdPartySpec[taskId].forEach(function(tp){ existingSmrTotal += Number(tp.amount)||0; });
      }
      if (!existingSmrTotal && t.rawData && t.rawData.subTotal) {
        existingSmrTotal = Number(t.rawData.subTotal) || 0;
      }

      var html = '<div style="display:flex;flex-direction:column;gap:12px">';

      // 1. Выбор Собственного юрлица («Генподрядчик (Мы)»)
      html += '<div style="background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;padding:10px 12px">' +
        '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text);margin-bottom:4px">Генподрядчик (Мы) *</label>' +
        '<select class="select" id="wiz_own_company_id" style="width:100%">' +
          (S.ownCompanies || []).map(function(oc) {
            var isSel = (oc.id === defOwnId) ? ' selected' : '';
            return '<option value="' + oc.id + '"' + isSel + '>' + escHtml(oc.name_short) + ' (' + (oc.vat_mode === 'with_vat' ? 'с НДС' : 'без НДС') + ')</option>';
          }).join('') +
        '</select>' +
      '</div>';

      // 2. Список ВСЕХ договоров субподряда
      html += '<div style="background:#fff;border:1.5px solid var(--border);border-radius:8px;padding:12px">' +
        '<div style="font-weight:700;font-size:.84rem;color:var(--text);margin-bottom:8px">Рамочные договоры подрядчика в системе:</div>';

      if (contracts.length > 0) {
        html += '<div style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px">';
        contracts.forEach(function(c, cIdx) {
          var isChecked = cIdx === 0 ? ' checked' : '';
          var statusBadge = c.status === 'active'
            ? '<span class="badge b-green" style="font-size:.68rem">🟢 Действует</span>'
            : (c.status === 'signed' ? '<span class="badge b-blue" style="font-size:.68rem">🔵 Подписан</span>' : '<span class="badge b-gray" style="font-size:.68rem">⚡ Создан</span>');
          var plBadge = c.price_items_count > 0
            ? '<span class="badge b-blue" style="font-size:.68rem">📊 Прайс-лист (' + c.price_items_count + ' поз.)</span>'
            : '';

          var dStr = c.contract_date ? String(c.contract_date).slice(0, 10).split('-').reverse().join('.') : 'б/д';

          html += '<div style="border:1.5px solid #cbd5e1;background:#f8fafc;border-radius:6px;padding:8px 10px;display:flex;align-items:flex-start;gap:8px">' +
            '<input type="radio" name="wiz_contract_choice" id="wiz_ct_' + c.id + '" value="' + c.id + '"' + isChecked + ' style="margin-top:3px;cursor:pointer">' +
            '<div style="flex:1">' +
              '<label for="wiz_ct_' + c.id + '" style="font-weight:700;font-size:.85rem;color:var(--text);cursor:pointer;display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                '<span>№ ' + escHtml(c.contract_number || 'б/н') + ' от ' + dStr + '</span>' +
                statusBadge + plBadge +
              '</label>' +
              '<div style="font-size:.76rem;color:var(--text-3);margin-top:2px">' +
                'Генподрядчик: <b>' + escHtml(c.own_company_name || 'Генподрядчик') + '</b>' +
                (c.subject ? (' • ' + escHtml(c.subject)) : '') +
              '</div>' +
            '</div>' +
          '</div>';
        });
        html += '</div>';
      } else {
        html += '<div style="color:var(--text-3);font-size:.8rem;padding:6px 0;margin-bottom:8px">У данного подрядчика пока нет зарегистрированных рамочных договоров.</div>';
      }

      // Вариант заключения нового договора
      var isNewChecked = contracts.length === 0 ? ' checked' : '';
      html += '<div style="border:1.5px solid var(--border);background:#fafaf9;border-radius:6px;padding:8px 10px">' +
        '<div style="display:flex;align-items:flex-start;gap:8px">' +
          '<input type="radio" name="wiz_contract_choice" id="wiz_ct_new" value="new"' + isNewChecked + ' style="margin-top:3px;cursor:pointer">' +
          '<div style="flex:1">' +
            '<label for="wiz_ct_new" style="font-weight:700;font-size:.85rem;color:var(--text);cursor:pointer">' +
              '➕ Заключить новый договор подряда' +
            '</label>' +
            '<div id="wiz_new_contract_fields" style="display:' + (contracts.length === 0 ? 'block' : 'none') + ';margin-top:8px">' +
              '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
                '<div>' +
                  '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Номер договора *</label>' +
                  '<input type="text" id="wiz_new_num" placeholder="№ 01/..." style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
                '</div>' +
                '<div>' +
                  '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Дата договора</label>' +
                  '<input type="date" id="wiz_new_date" value="' + new Date().toISOString().slice(0, 10) + '" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
                '</div>' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.74rem;color:var(--text-3);margin-bottom:2px">Ссылка на скан договора</label>' +
                '<input type="text" id="wiz_new_scan" placeholder="https://cloud... или диск" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

      html += '</div>';

      // 3. Компактная плашка только для чтения с текущей расчетной суммой из вкладки «Исполнение / СМР»
      html += '<div style="border:1.5px solid #bfdbfe;border-radius:8px;padding:10px 14px;background:#eff6ff;margin-top:4px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<div>' +
            '<div style="font-weight:700;font-size:.84rem;color:#1e40af">Текущая расчетная сумма работ по объекту:</div>' +
            '<div style="font-size:.73rem;color:#2563eb">Смета работ и условия оплаты формируются на вкладке «Исполнение / СМР»</div>' +
          '</div>' +
          '<div style="font-size:1.05rem;font-weight:800;color:#1d4ed8">' +
            fmtMoney(existingSmrTotal || 0) +
          '</div>' +
        '</div>' +
      '</div>';

      html += '</div>';
      bodyEl.innerHTML = html;

      var contractRadios = bodyEl.querySelectorAll('input[name="wiz_contract_choice"]');
      contractRadios.forEach(function(r) {
        r.addEventListener('change', function() {
          window._wizOnContractChoiceChange(this.value);
        });
      });
    });
  };

  window._wizOnContractChoiceChange = function(val) {
    var newBox = document.getElementById('wiz_new_contract_fields');
    if (newBox) newBox.style.display = (val === 'new') ? 'block' : 'none';
  };

  window._wizToggleMode = function(mode, taskId) {
    var copyInp = document.getElementById('wiz_copy_inputs');
    var newInp = document.getElementById('wiz_new_contract_fields');
    var calcBox = document.getElementById('wiz_calc_params_box');

    if (copyInp) copyInp.style.display = mode === 'copy' ? 'grid' : 'none';
    if (newInp) newInp.style.display = mode === 'new' ? 'block' : 'none';
    if (calcBox) calcBox.style.display = mode === 'copy' ? 'none' : 'block';

    window._wizUpdateSummary();
  };

  window._wizUpdateSummary = function(src) {
    var sumEl = document.getElementById('wiz_calc_summary');
    if (!sumEl) return;

    var modeEl = document.querySelector('input[name="wiz_mode"]:checked');
    var mode = modeEl ? modeEl.value : 'price';

    if (mode === 'copy') {
      var customP = document.getElementById('wiz_custom_price') ? parseFloat(document.getElementById('wiz_custom_price').value) : 0;
      sumEl.innerHTML = 'Согласованная сумма: <span style="color:var(--green)">' + fmtMoney(customP || 0) + '</span>';
      return;
    }

    var mTotalEl = document.getElementById('wiz_manual_total');
    var mTotal = mTotalEl ? (parseFloat(mTotalEl.value) || 0) : 0;

    if (mTotal > 0) {
      sumEl.innerHTML = 'Согласованная сумма по Заказ-наряду: <span style="color:var(--green);font-weight:700">' + fmtMoney(mTotal) + '</span>';
    } else {
      sumEl.innerHTML = 'Сумма определяется сметой на вкладке «Исполнение»';
    }
  };

  window._wizOnSpecialistSelect = function(val) {
    var hid = document.getElementById('wiz_specialist_id');
    var fio = document.getElementById('wiz_installer_fio');
    var phone = document.getElementById('wiz_installer_phone');
    var pass = document.getElementById('wiz_installer_pass');
    var auto = document.getElementById('wiz_installer_auto');
    var selBox = document.getElementById('wiz_spec_selected_box');
    var pickBox = document.getElementById('wiz_spec_picker_box');

    if (hid) hid.value = val || '';
    if (!val) return;

    var sp = (S.specialists || []).find(function(s){ return String(s.id) === String(val); });
    if (sp) {
      if (fio) fio.value = sp.full_name || '';
      if (phone) phone.value = sp.phone || '';
      if (pass) pass.value = sp.passport_raw || sp.passport_series_number || '';
      if (auto) auto.value = sp.auto_number || '';
      if (selBox && pickBox) {
        var nameEl = document.getElementById('wiz_spec_selected_name');
        var badgesEl = document.getElementById('wiz_spec_selected_badges');
        var metaEl = document.getElementById('wiz_spec_selected_meta');
        if (nameEl) nameEl.textContent = '👷 ' + (sp.full_name || '');
        if (badgesEl) badgesEl.innerHTML = formatWizSpecBadges(sp);
        if (metaEl) metaEl.textContent = [sp.phone ? ('📞 ' + sp.phone) : '', sp.contractor_name || sp.organization || ''].filter(Boolean).join(' · ');
        selBox.style.display = 'flex';
        pickBox.style.display = 'none';
      }
    }
  };

  // 5. ОТПРАВКА И СОХРАНЕНИЕ НАЗНАЧЕНИЯ ПОДРЯДЧИКА
  window._wizSubmit = function(taskId) {
    var cId = document.getElementById('wiz_contractor_id') ? document.getElementById('wiz_contractor_id').value : '';
    var cName = document.getElementById('wiz_contractor_name') ? document.getElementById('wiz_contractor_name').value : '';
    if (!cId && !cName) return alert('Пожалуйста, выберите подрядчика!');

    var otherActive = window._wizGetActiveOtherSubs ? window._wizGetActiveOtherSubs(cId, cName) : [];
    var conflictMode = null;
    if (otherActive.length > 0) {
      var cmEl = document.querySelector('input[name="wiz_conflict_mode"]:checked');
      conflictMode = cmEl ? cmEl.value : null;
      if (!conflictMode) {
        return alert('На заявке уже есть активный подрядчик. Выберите замену или разделите объект.');
      }
    }

    var btn = document.getElementById('wiz_save_btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Сохранение...'; }

    var modeEl = document.querySelector('input[name="wiz_mode"]:checked');
    var mode = modeEl ? modeEl.value : 'price';

    var curTask = window._curWizTask || (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    var ports = Number(curTask.inOrder ?? curTask.in_order ?? curTask.ports ?? 0) || 0;
    var portType = curTask.port_type || 'port_5e';
    var cab = curTask.cabinet_type || '';
    var km = parseFloat(curTask.distance_km || 0);

    var calcRes = calcSmrLocal({
      contractorId: cId,
      customerTag: curTask.customer || curTask.customer_tag || '',
      region: curTask.region || curTask.chain || '',
      ports: ports,
      portType: portType,
      cabinetType: cab,
      distanceKm: km
    });

    var finalPrice = calcRes.totalAmount;
    var ownCompanyId = document.getElementById('wiz_own_company_id') ? parseInt(document.getElementById('wiz_own_company_id').value, 10) : null;
    var contractId = null;
    var priceListId = calcRes.priceListId;
    var calcDetails = calcRes;

    var selectedChoice = document.querySelector('input[name="wiz_contract_choice"]:checked');
    var choiceVal = selectedChoice ? selectedChoice.value : null;
    if (choiceVal && choiceVal !== 'new') {
      contractId = parseInt(choiceVal, 10);
      var chosenC = (window._curWizContracts || []).find(function(c){ return String(c.id) === String(choiceVal); });
      if (chosenC) {
        if (chosenC.price_list_id) priceListId = chosenC.price_list_id;
        if (!ownCompanyId && chosenC.own_company_id) ownCompanyId = chosenC.own_company_id;
      }
    }

    if (!priceListId && calcRes.priceListId) {
      priceListId = calcRes.priceListId;
    }

    var mTotal = document.getElementById('wiz_manual_total') ? parseFloat(document.getElementById('wiz_manual_total').value) : 0;
    var mRate = document.getElementById('wiz_manual_rate') ? parseFloat(document.getElementById('wiz_manual_rate').value) : 0;
    if (mTotal > 0) {
      finalPrice = mTotal;
      calcDetails = Object.assign({}, calcRes, { manualOverride: { total: mTotal, rate: ports > 0 ? Math.round(mTotal / ports) : mTotal, originalCalc: calcRes.totalAmount } });
    } else if (mRate > 0) {
      finalPrice = Math.round(mRate * ports);
      calcDetails = Object.assign({}, calcRes, { manualOverride: { total: finalPrice, rate: mRate, originalCalc: calcRes.totalAmount } });
    } else if (!finalPrice && window._taskSmrSpec && window._taskSmrSpec[taskId]) {
      var specSum = 0;
      window._taskSmrSpec[taskId].forEach(function(x){ specSum += (Number(x.qty)||1)*(Number(x.price)||0); });
      if (specSum > 0) finalPrice = specSum;
    }

    var specId = document.getElementById('wiz_specialist_id') ? document.getElementById('wiz_specialist_id').value : '';
    var fio = document.getElementById('wiz_installer_fio') ? document.getElementById('wiz_installer_fio').value : '';
    var phone = document.getElementById('wiz_installer_phone') ? document.getElementById('wiz_installer_phone').value : '';
    var pass = document.getElementById('wiz_installer_pass') ? document.getElementById('wiz_installer_pass').value : '';
    var auto = document.getElementById('wiz_installer_auto') ? document.getElementById('wiz_installer_auto').value : '';
    var deadline = document.getElementById('wiz_deadline') ? document.getElementById('wiz_deadline').value : '';

    var payload = {
      subcontract_id: window._wizEditSubId || null,
      contractor_id: cId ? parseInt(cId, 10) : null,
      contractor_name: cName,
      own_company_id: ownCompanyId,
      contractor_contract_id: contractId,
      price_list_id: priceListId,
      work_type: cab ? ('Монтаж СКС и шкафа ТКШ') : 'Монтаж СКС',
      price_agreed: finalPrice,
      deadline: deadline || null,
      specialist_id: specId ? parseInt(specId, 10) : null,
      installer_fio: String(fio || '').trim(),
      installer_phone: phone || null,
      installer_passport: pass || null,
      auto_number: auto || null,
      calculation_details: calcDetails,
      ports_count: ports,
      distance_km: km,
      conflict_mode: conflictMode || undefined
    };

    api('/tasks/' + encodeURIComponent(taskId) + '/subcontract-wizard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    .then(function(res) {
      if (res && res.code === 'ACTIVE_SUBCONTRACT_EXISTS' && Array.isArray(res.active_subcontracts)) {
        window._curCardSubcontracts = res.active_subcontracts.map(function(s) { return Object.assign({ task_id: taskId }, s); });
        window._wizUpdateConflictUi(cId, cName);
        throw new Error(res.error || 'На заявке уже назначен активный подрядчик');
      }
      if (res.error) throw new Error(res.error);

      // Обновляем задачу в локальном состоянии
      var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
      if (t) {
        t.contractor = cName;
        if (!t.assignmentStatus || t.assignmentStatus === 'pending') {
          t.assignmentStatus = 'accepted';
          t.assignment_status = 'accepted';
        }
        t.own_company_id = ownCompanyId;
        t.macroStatus = 'assigned';
        t.stageNum = 1;
        t.stage = 'survey';
        if (!t.rawData) t.rawData = {};
        t.rawData.subRate = mRate || (ports > 0 ? Math.round(finalPrice / ports) : finalPrice);
        t.rawData.subTotal = finalPrice;
      }

      // Синхронизируем во всех элементах интерфейса (вкладка Информация)
      var inpContr = document.getElementById('task_edit_contractor') || document.querySelector('input[name="contractor"]');
      if (inpContr) inpContr.value = cName;
      if (S.cardDraft) S.cardDraft.contractor = cName;

      var modalEl = document.getElementById('_subcontract_wizard_modal');
      if (modalEl) modalEl.remove();

      // Обновляем блоки на карточке
      if (window._taskSmrTax) delete window._taskSmrTax[taskId];
      if (typeof window.loadCardSubcontracts === 'function') {
        window.loadCardSubcontracts(taskId);
      }
      if (typeof window.renderCardSmrCalculator === 'function') {
        window.renderCardSmrCalculator(taskId);
      }
      if (typeof renderApp === 'function') renderApp();
      if (typeof window.restorePageScroll === 'function') window.restorePageScroll('task_row_' + taskId);
    })
    .catch(function(err) {
      alert('Ошибка сохранения поручения: ' + err.message);
    })
    .finally(function() {
      if (btn) { btn.disabled = false; btn.textContent = '✓ Подтвердить и сформировать поручение'; }
    });
  };

})();


// ─── БЫСТРОЕ СОЗДАНИЕ ДОГОВОРА СУБПОДРЯДА ─────────────────────────────────────
window.openQuickSubcontractCreateModal = function(taskId, contrName) {
  var old = document.getElementById('_quick_subcontract_modal');
  if (old) old.remove();

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
  var cName = (contrName && contrName.trim()) || (t.contractor && t.contractor.trim()) || (S.cardDraft && S.cardDraft.contractor ? S.cardDraft.contractor.trim() : '');
  var cObj = (S.contractors || []).find(function(c){
    if (!c) return false;
    var cs = (c.name_short || '').toLowerCase();
    var cn = cName.toLowerCase();
    return cs === cn || cs.includes(cn) || cn.includes(cs);
  }) || { name_short: cName, inn: '' };

  var curYear = new Date().getFullYear();
  var randNum = Math.floor(100 + Math.random() * 900);
  var defNum = 'СУБ-' + curYear + '-' + randNum;
  var defDate = new Date().toISOString().slice(0, 10);

  var ownList = (S.ownCompanies && S.ownCompanies.length > 0) ? S.ownCompanies : [
    { id: 'ks', name: 'ООО "Кабельные Системы"', director: 'Городович Милана Владимировна' },
    { id: 'k10', name: 'ООО "К10"', director: 'Чайка Алексей Николаевич' }
  ];

  var modal = document.createElement('div');
  modal.id = '_quick_subcontract_modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = '<div class="modal-box" style="max-width:540px;width:95%;background:#fff;border-radius:12px;padding:20px;box-shadow:0 20px 45px rgba(0,0,0,0.25)">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;border-bottom:1.5px solid var(--border);padding-bottom:10px">' +
      '<h3 style="margin:0;font-size:1.1rem;display:flex;align-items:center;gap:6px"><span>📑 Создать договор субподряда</span></h3>' +
      '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_quick_subcontract_modal\').remove()" style="font-size:1.2rem;line-height:1">✕</button>' +
    '</div>' +
    '<form id="_quick_sub_form" onsubmit="event.preventDefault(); window._submitQuickSubcontract(\'' + escHtml(taskId) + '\')">' +
      '<div style="margin-bottom:10px">' +
        '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">ГЕНПОДРЯДЧИК («МЫ»):</label>' +
        '<select id="_qsub_own" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;font-weight:600">' +
          ownList.map(function(oc){ return '<option value="' + oc.id + '">' + escHtml(oc.name) + (oc.director ? ' (Директор: ' + escHtml(oc.director) + ')' : '') + '</option>'; }).join('') +
        '</select>' +
      '</div>' +
      '<div style="margin-bottom:10px">' +
        '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">СУБПОДРЯДЧИК (ИСПОЛНИТЕЛЬ СМР):</label>' +
        '<input type="text" id="_qsub_contr" value="' + escHtml(cObj.name_short || cName) + '" readonly style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:#f8fafc;font-weight:700;color:var(--text)">' +
        (cObj.inn ? '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">ИНН: ' + escHtml(cObj.inn) + '</div>' : '') +
      '</div>' +
      '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">НОМЕР ДОГОВОРА:</label>' +
          '<input type="text" id="_qsub_number" value="' + escHtml(defNum) + '" required style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.88rem;font-weight:700">' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">ДАТА ДОГОВОРА:</label>' +
          '<input type="date" id="_qsub_date" value="' + defDate + '" required style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.88rem">' +
        '</div>' +
      '</div>' +
      '<div style="margin-bottom:10px">' +
        '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">ПРЕДМЕТ ДОГОВОРА:</label>' +
        '<input type="text" id="_qsub_subject" value="Выполнение строительно-монтажных работ (СМР) по объектам связи" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
      '</div>' +
      '<div style="margin-bottom:14px">' +
        '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-3);margin-bottom:3px">ТИПОВОЙ ПРАЙС-ЛИСТ К ДОГОВОРУ:</label>' +
        '<select id="_qsub_pricelist" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '<option value="Прайс-лист КС (Разовые/СФР)">Прайс-лист КС (Разовые/СФР)</option>' +
          '<option value="Типовой норматив (<=10 портов)">Типовой норматив (<=10 портов)</option>' +
          '<option value="Индивидуальный расчет">Индивидуальный расчет по смете</option>' +
        '</select>' +
      '</div>' +
      '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;border-top:1px solid var(--border);padding-top:12px">' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_quick_subcontract_modal\').remove()">Отмена</button>' +
        '<button type="submit" class="btn btn-sm btn-primary" style="font-weight:700">✓ Создать и привязать договор</button>' +
      '</div>' +
    '</form>' +
  '</div>';
  document.body.appendChild(modal);
};

window._submitQuickSubcontract = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  var ownId = document.getElementById('_qsub_own').value;
  var num = document.getElementById('_qsub_number').value.trim();
  var dt = document.getElementById('_qsub_date').value;
  var sub = document.getElementById('_qsub_subject').value.trim();
  var pl = document.getElementById('_qsub_pricelist').value;
  var contrName = document.getElementById('_qsub_contr').value.trim();

  var payload = {
    contract_number: num,
    contract_date: dt,
    customer_name: contrName,
    own_company: ownId,
    subject: sub,
    contract_type: 'subcontract',
    status: 'active'
  };

  api('/contracts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(res) {
    if (res && res.id) {
      if (!Array.isArray(S.contracts)) S.contracts = [];
      S.contracts.push(res);
      if (t) {
        t.contract_id = res.id;
        t.contractor_contract_id = res.id;
        t.contractor_contract_title = num + ' от ' + dt;
        t.contractor_pricelist = pl;
        if (!t.rawData) t.rawData = {};
        t.rawData.contractor_pricelist = pl;
        t.rawData.subcontract_number = num;
      }
      var m = document.getElementById('_quick_subcontract_modal');
      if (m) m.remove();
      if (typeof showToast === 'function') showToast('Договор ' + num + ' успешно создан и привязан!', 'success');
      renderApp();
    } else {
      alert('Ошибка сохранения договора: ' + (res.error || 'неизвестная ошибка'));
    }
  }).catch(function(err) {
    if (t) {
      t.contractor_contract_title = num + ' от ' + dt;
      t.contractor_pricelist = pl;
      if (!t.rawData) t.rawData = {};
      t.rawData.contractor_pricelist = pl;
      t.rawData.subcontract_number = num;
    }
    var m = document.getElementById('_quick_subcontract_modal');
    if (m) m.remove();
    if (typeof showToast === 'function') showToast('Договор ' + num + ' сохранен в заявке!', 'success');
    renderApp();
  });
};

window.saveAndCreateAgreement = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var contrName = t.contractor || (S.cardDraft && S.cardDraft.contractor) || '';
  if (!contrName) {
    return alert('Пожалуйста, сначала назначьте исполнителя СМР (подрядчика)!');
  }

  var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
  var curSub = (window._curCardSubcontracts || [])[activeIdx] || (window._curCardSubcontracts || [])[0] || null;

  if (!curSub || !curSub.contractor_contract_id) {
    return alert('Пожалуйста, сначала выберите договор субподряда (кнопка «Выбрать договор субподряда»)!');
  }

  if (typeof window._saveCardSmrSpec === 'function') {
    window._saveCardSmrSpec(taskId, { silent: true })
      .then(function() {
        if (typeof showToast === 'function') {
          showToast('Соглашение о цене сохранено в базе данных! Формируем документ...', 'success');
        }
        window.previewSubcontractAgreementDocx(taskId);
      })
      .catch(function(err) {
        alert('Ошибка сохранения сметы соглашения: ' + (err.message || err));
      });
  }
};

window.previewSubcontractAgreementDocx = function(taskId) {
  var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
  var curSub = (window._curCardSubcontracts || [])[activeIdx] || (window._curCardSubcontracts || [])[0] || null;
  var subId = curSub ? curSub.id : null;

  if (typeof window.openDocumentEditor === 'function') {
    window.openDocumentEditor({
      templateCode: 'order_subcontract',
      taskId: taskId,
      subcontractId: subId,
      onSaved: function() {
        if (typeof window.loadCardDocuments === 'function') {
          window.loadCardDocuments(taskId);
        }
      }
    });
    return;
  }

  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var cName = (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';

  if (typeof api !== 'function') return;
  if (typeof showToast === 'function') showToast('Подготовка печатной формы документа...', 'info');

  api('/tasks/' + encodeURIComponent(taskId) + '/documents/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      doc_type: 'order_subcontract',
      subcontract_id: subId,
      contractor_name: cName || undefined
    })
  }).then(function(res) {
    if (res && res.download_url) {
      if (typeof window.openFilePreviewModal === 'function') {
        window.openFilePreviewModal(null, null, res.download_url, 'Соглашение о договорной цене — ' + (curSub && curSub.contract_number ? ('№ ' + curSub.contract_number) : taskId));
      } else if (typeof window.downloadAuthFile === 'function') {
        window.downloadAuthFile(res.download_url, 'Соглашение_' + String(taskId).replace(/\//g, '-') + '.docx');
      }
    } else {
      if (typeof showToast === 'function') showToast('Ошибка формирования печатной формы', 'error');
    }
  }).catch(function(err) {
    alert('Ошибка генерации документа: ' + (err.message || err));
  });
};

  window._toggleCardSmrDocsMenu = function(taskId) {
    var m = document.getElementById('card_smr_docs_menu_' + taskId);
    if (m) m.style.display = m.style.display === 'none' ? 'block' : 'none';
  };

  window.downloadSubcontractDocx = function(taskId) {
    var curSub = (window._curCardSubcontracts || []).find(function(s){ return String(s.task_id) === String(taskId); }) || null;
    var subId = curSub ? curSub.id : null;

    if (typeof window.openDocumentEditor === 'function') {
      window.openDocumentEditor({
        templateCode: 'subcontract_agreement',
        taskId: taskId,
        subcontractId: subId,
        onSaved: function() {
          if (typeof window.loadCardDocuments === 'function') {
            window.loadCardDocuments(taskId);
          }
        }
      });
      return;
    }

    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    var cName = (t.contractor && t.contractor.trim()) || (curSub && curSub.contractor_name) || '';

    if (typeof api !== 'function') return;
    if (typeof showToast === 'function') showToast('Формирование договора субподряда...', 'info');

    api('/tasks/' + encodeURIComponent(taskId) + '/documents/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doc_type: 'subcontract_agreement',
        subcontract_id: subId,
        contractor_name: cName || undefined
      })
    }).then(function(res) {
      if (res && res.download_url) {
        if (typeof window.downloadAuthFile === 'function') {
          window.downloadAuthFile(res.download_url, (res.title || ('Договор_субподряда_' + String(taskId).replace(/\//g, '-'))) + '.docx');
        }
        if (typeof showToast === 'function') showToast('Договор субподряда сформирован!', 'success');
      } else {
        if (typeof showToast === 'function') showToast('Ошибка формирования документа', 'error');
      }
    }).catch(function(err) {
      alert('Ошибка формирования договора: ' + (err.message || err));
    });
  };
