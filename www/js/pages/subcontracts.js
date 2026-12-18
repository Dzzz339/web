  window._onSubPriceContractChange = function(sel) {
    var opt = sel.options[sel.selectedIndex];
    if (!opt || !opt.value) return;
    var cust = opt.getAttribute('data-customer') || '';
    var terr = opt.getAttribute('data-territory') || '';
    var tagEl = document.getElementById('spl_customer_tag');
    var regEl = document.getElementById('spl_region');
    if (tagEl && !tagEl.value && cust) tagEl.value = cust;
    if (regEl && !regEl.value && terr) regEl.value = terr;
  };
// public/js/pages/subcontracts.js
// Справочники «Договоры субподряда» и «Прайсы субподряда»
// Сквозная связка расценок с калькулятором сметы СМР и заявками

(function() {
  'use strict';

  var formatMoney = window.formatMoney || function(n) { return (typeof fmtMoney === 'function') ? fmtMoney(n) : (Math.round(Number(n)||0).toLocaleString('ru-RU') + ' ₽'); };
  var formatMoneyNum = window.formatMoneyNum || function(n) { return Math.round(Number(n)||0).toLocaleString('ru-RU'); };

  // ─── 1. ХЕЛПЕРЫ И ПОИСК ПРАЙС-ЛИСТА ДЛЯ ЗАЯВКИ (УНИВЕРСАЛЬНЫЙ МОСТ) ─────────

  /**
   * Интеллектуальный подбор прайс-листа субподряда (по правилам руководства):
   * 1. Персональный прайс исполнителя (если с субподрядчиком заключен свой прайс под заказчика/регион)
   * 2. Базовый (рекомендованный руководством) прайс для связки: Регион + Заказчик
   *    (например: Базовый / Север / Сбербанк vs Базовый / Поволжье / Сбербанк)
   * 3. Базовый по региону или базовый по заказчику
   * 4. Общесистемный базовый шаблон
   */
  window.findSubcontractPriceList = function(contractorId, customerTag, region) {
    var pricelists = S.subPricelists || [];
    if (!pricelists.length) return null;

    var cId = contractorId ? parseInt(contractorId, 10) : null;
    var custLower = String(customerTag || '').trim().toLowerCase();
    var regLower = String(region || '').trim().toLowerCase();
    var isSber = custLower.includes('сбер') || custLower.includes('sber');

    // 1. Поиск персонального прайса конкретного исполнителя
    if (cId) {
      var contractorLists = pricelists.filter(function(pl) {
        return pl.is_active && (pl.contractor_id === cId || pl.effective_contractor_id === cId);
      });

      if (contractorLists.length === 1) {
        return contractorLists[0];
      }
      if (contractorLists.length > 1) {
        // Точное совпадение: Заказчик + Регион
        if (custLower && regLower) {
          var matchBoth = contractorLists.find(function(pl) {
            var tag = String(pl.customer_tag || '').toLowerCase();
            var reg = String(pl.region || '').toLowerCase();
            return (tag && (tag.includes(custLower) || custLower.includes(tag))) &&
                   (reg && (reg.includes(regLower) || regLower.includes(reg)));
          });
          if (matchBoth) return matchBoth;
        }

        // Совпадение по заказчику
        if (custLower) {
          var matchCust = contractorLists.find(function(pl) {
            var tag = String(pl.customer_tag || pl.name || '').toLowerCase();
            return tag && (tag.includes(custLower) || custLower.includes(tag));
          });
          if (matchCust) return matchCust;
        }

        // Совпадение по региону
        if (regLower) {
          var matchReg = contractorLists.find(function(pl) {
            var reg = String(pl.region || pl.name || '').toLowerCase();
            return reg && (reg.includes(regLower) || regLower.includes(reg));
          });
          if (matchReg) return matchReg;
        }

        return contractorLists[0];
      }
    }

    // 2. Поиск базового (рекомендованного руководством) прайса
    // Базовые прайсы: имеют флаг is_default или не привязаны к конкретному исполнителю
    var baseLists = pricelists.filter(function(pl) {
      return pl.is_active && (pl.is_default || !pl.contractor_id);
    });

    if (baseLists.length > 0) {
      // 2.1. Точное совпадение: Заказчик + Регион (например: Север + Сбербанк)
      if (custLower && regLower) {
        var baseBoth = baseLists.find(function(pl) {
          var tag = String(pl.customer_tag || '').toLowerCase();
          var reg = String(pl.region || '').toLowerCase();
          return (tag && (tag.includes(custLower) || custLower.includes(tag))) &&
                 (reg && (reg.includes(regLower) || regLower.includes(reg)));
        });
        if (baseBoth) return baseBoth;
      }

      // 2.2. Совпадение по региону (например: Север / Поволжье / Сибирь)
      if (regLower) {
        var baseReg = baseLists.find(function(pl) {
          var reg = String(pl.region || pl.name || '').toLowerCase();
          return reg && (reg.includes(regLower) || regLower.includes(reg));
        });
        if (baseReg) return baseReg;
      }

      // 2.3. Совпадение по заказчику (например: Сбербанк)
      if (custLower) {
        var baseCust = baseLists.find(function(pl) {
          var tag = String(pl.customer_tag || pl.name || '').toLowerCase();
          return tag && (tag.includes(custLower) || custLower.includes(tag));
        });
        if (baseCust) return baseCust;
      }

      // 2.4. Дефолтный прайс
      var defPl = baseLists.find(function(pl) { return pl.is_default; });
      if (defPl) return defPl;

      return baseLists[0];
    }

    // 3. Fallback: любой первый активный прайс
    var anyActive = pricelists.find(function(pl) { return pl.is_active; });
    return anyActive || pricelists[0] || null;
  };

  /**
   * Получить динамический расчет СМР на основе данных из справочника «Прайсы субподряда»
   */
  window.getSubcontractCalculation = function(params) {
    params = params || {};
    var customPrice = (params.customPrice !== undefined && params.customPrice !== '' && params.customPrice !== null) ? parseFloat(params.customPrice) : null;

    // Фиксированная договорная цена
    if (customPrice !== null && !isNaN(customPrice) && customPrice > 0 && params.pricingMode === 'custom') {
      return {
        totalAmount: customPrice,
        worksAmount: customPrice,
        transportAmount: 0,
        priceListName: 'Фиксированная договорная цена',
        isRecommended: false,
        lines: [
          { name: params.customDesc || 'Согласованная стоимость работ по договору', qty: 1, unit: 'объект', price: customPrice, sum: customPrice }
        ]
      };
    }

    var pl = window.findSubcontractPriceList(params.contractorId, params.customerTag, params.region);
    var items = (pl && Array.isArray(pl.items)) ? pl.items : [];
    var isRecommended = Boolean(pl && (pl.is_default || !pl.contractor_id));

    // Хелпер для поиска позиции прайса
    function findItem(code) {
      return items.find(function(it) { return it.work_code === code; });
    }

    var ports = parseInt(params.ports, 10) || 0;
    var portType = params.portType || 'port_5e';
    var distanceKm = parseFloat(params.distanceKm) || 0;
    var cabinetType = params.cabinetType || '';

    var lines = [];
    var worksAmount = 0;
    var transportAmount = 0;

    // 1. Расчет портов
    if (ports > 0) {
      var itPort = findItem(portType) || findItem('port_5e');
      var t1 = itPort ? Number(itPort.price_tier_1 || 3000) : 3000;
      var t2 = itPort ? Number(itPort.price_tier_2 || 2500) : 2500;
      var th = itPort ? Number(itPort.tier_threshold || 3) : 3;
      var pName = itPort ? itPort.work_name : 'Монтаж порта СКС';

      var unitP = ports > th ? t2 : t1;
      var pSum = ports * unitP;
      lines.push({
        name: pName + (ports > th ? ' (шкала: >' + th + ' шт)' : ' (шкала: 1–' + th + ' шт)'),
        qty: ports,
        unit: 'шт',
        price: unitP,
        sum: pSum
      });
      worksAmount += pSum;
    }

    // 2. Расчет шкафа ТКШ
    if (cabinetType) {
      var itCab = findItem(cabinetType);
      if (itCab) {
        var cabPrice = Number(itCab.price_tier_1 || 0);
        lines.push({
          name: itCab.work_name,
          qty: 1,
          unit: itCab.unit || 'шт',
          price: cabPrice,
          sum: cabPrice
        });
        worksAmount += cabPrice;
      }
    }

    // 3. Расчет транспорта
    var itKmRate = findItem('km_rate');
    var itKmCity = findItem('km_city');
    var kmRateVal = itKmRate ? Number(itKmRate.price_tier_1 || 12) : 12;
    var kmCityVal = itKmCity ? Number(itKmCity.price_tier_1 || 300) : 300;

    if (distanceKm > 10) {
      var billableKm = Math.round(distanceKm - 10);
      var kmSum = billableKm * kmRateVal;
      lines.push({
        name: 'Транспортные расходы (свыше 10 км: ' + billableKm + ' км × ' + kmRateVal + ' ₽)',
        qty: billableKm,
        unit: 'км',
        price: kmRateVal,
        sum: kmSum
      });
      transportAmount += kmSum;
    } else if (distanceKm > 0) {
      lines.push({
        name: 'Выезд внутри города (<10 км)',
        qty: 1,
        unit: 'выезд',
        price: kmCityVal,
        sum: kmCityVal
      });
      transportAmount += kmCityVal;
    }

    return {
      totalAmount: worksAmount + transportAmount,
      worksAmount: worksAmount,
      transportAmount: transportAmount,
      priceListId: pl ? pl.id : null,
      priceListName: pl ? pl.name : 'Базовый типовой прайс',
      isRecommended: isRecommended,
      lines: lines
    };
  };

  function replaceSubcontractSearchResults(kind) {
    var isContracts = kind === 'contracts';
    var html = isContracts ? window.pageSubContracts() : window.pageSubPricelists();
    var temp = document.createElement('div');
    temp.innerHTML = html;
    var resultId = isContracts ? 'sub_contract_results' : 'sub_price_results';
    var current = document.getElementById(resultId);
    var next = temp.querySelector('#' + resultId);
    if (current && next) current.replaceWith(next);
  }

  window.onSubContractSearchInput = function(value) {
    S.subContractSearch = value;
    clearTimeout(window._subContractSearchTimeout);
    window._subContractSearchTimeout = setTimeout(function() { replaceSubcontractSearchResults('contracts'); }, 250);
  };

  window.onSubPriceSearchInput = function(value) {
    S.subPriceSearch = value;
    clearTimeout(window._subPriceSearchTimeout);
    window._subPriceSearchTimeout = setTimeout(function() { replaceSubcontractSearchResults('prices'); }, 250);
  };

  // ─── 2. СТРАНИЦА: «ДОГОВОРЫ СУБПОДРЯДА» ─────────────────────────────────────

  window.pageSubContracts = function() {
    var contracts = S.subContracts || [];
    var q = String(S.subContractSearch || '').trim().toLowerCase();
    var filterStatus = S.subContractStatus || 'all';
    var filterCompany = S.subContractCompany || 'all';
    var filterContractor = S.subContractContractor || 'all';

    // Фильтрация
    var filtered = contracts.filter(function(c) {
      var cSt = c.status || 'created';
      if (filterStatus !== 'all') {
        if (filterStatus === 'signed' && (cSt === 'signed' || cSt === 'active')) {
          // match
        } else if (filterStatus !== cSt) {
          return false;
        }
      }
      if (filterCompany !== 'all' && String(c.own_company_id) !== String(filterCompany)) return false;
      if (filterContractor !== 'all' && String(c.contractor_id) !== String(filterContractor)) return false;
      if (q) {
        var match = (c.contract_number && c.contract_number.toLowerCase().includes(q)) ||
                    (c.title && c.title.toLowerCase().includes(q)) ||
                    (c.contractor_name && c.contractor_name.toLowerCase().includes(q)) ||
                    (c.contractor_inn && c.contractor_inn.includes(q)) ||
                    (c.subject && c.subject.toLowerCase().includes(q)) ||
                    (c.customer_tag && c.customer_tag.toLowerCase().includes(q)) ||
                    (c.territory && c.territory.toLowerCase().includes(q)) ||
                    (c.parent_contract_number && c.parent_contract_number.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });

    // Сводка по 5-ступенчатому конвейеру статусов
    var totalCount = contracts.length;
    var createdCount = contracts.filter(function(c) { return (c.status || 'created') === 'created'; }).length;
    var agreedSentCount = contracts.filter(function(c) { return c.status === 'agreed' || c.status === 'sent'; }).length;
    var signedCount = contracts.filter(function(c) { return c.status === 'signed' || c.status === 'active'; }).length;
    var withPriceCount = contracts.filter(function(c) { return Boolean(c.price_list_id); }).length;
    var ownCount = (S.ownCompanies || []).length || 3;

    // Опции фильтров
    var ownOpts = (S.ownCompanies || []).map(function(oc) {
      return '<option value="' + oc.id + '" ' + (String(filterCompany) === String(oc.id) ? 'selected' : '') + '>' + escHtml(oc.name_short) + '</option>';
    }).join('');

    var subContractors = (S.contractors || []).filter(function(c) {
      return c && c.type !== 'customer' && !String(c.inn || '').startsWith('CUST-');
    });

    var contractorOpts = subContractors.map(function(c) {
      return '<option value="' + c.id + '" ' + (String(filterContractor) === String(c.id) ? 'selected' : '') + '>' + escHtml(c.name_short) + '</option>';
    }).join('');

    return '<div style="animation:fadeIn 0.15s ease; padding:0 0 2rem 0; margin-bottom:1.25rem">' +
      window.renderSubcontractWorkspaceNav('sub_contracts') +
      // Заголовок
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px;margin-bottom:1.5rem">' +
        '<div>' +
          '<h1 class="page-title" style="margin:0;display:flex;align-items:center;gap:10px;font-size:1.45rem;font-weight:800"><span>📑 Договоры субподряда</span></h1>' +
          '<div style="font-size:.84rem;color:var(--text-3);margin-top:4px">' +
            'Реестр договоров субподряда: СМР, ПИР, поставка, услуги, зеркальный субподряд под %. Встроенный редактор А4, конвейер согласования и учет сканов' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:100%">' +
          '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px;font-weight:600" onclick="go(\'sub_pricelists\')">📊 Прайсы субподряда →</button>' +
          ((typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit'))
            ? '<button type="button" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px" onclick="openSubContractModal()">+ Новый договор субподряда</button>'
            : '') +
        '</div>' +
      '</div>' +

      // Сводные карточки
      '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:14px;margin-bottom:1.5rem">' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase;letter-spacing:.03em">Всего договоров</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:var(--text);margin-top:6px">' + totalCount + '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:4px">В реестре системы</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid #fef08a;background:#fefce8;box-shadow:0 2px 8px rgba(161,98,7,0.04)">' +
          '<div style="font-size:.74rem;color:#854d0e;font-weight:700;text-transform:uppercase;letter-spacing:.03em">🟡 Создан (Черновики)</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#ca8a04;margin-top:6px">' + createdCount + '</div>' +
          '<div style="font-size:.74rem;color:#854d0e;margin-top:4px">Редактирование открыто</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid #bfdbfe;background:#eff6ff;box-shadow:0 2px 8px rgba(30,64,175,0.04)">' +
          '<div style="font-size:.74rem;color:#1e40af;font-weight:700;text-transform:uppercase;letter-spacing:.03em">🔵 На согласовании / Передан</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#2563eb;margin-top:6px">' + agreedSentCount + '</div>' +
          '<div style="font-size:.74rem;color:#1e40af;margin-top:4px">Реквизиты заблокированы</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid #86efac;background:#f0fdf4;box-shadow:0 2px 8px rgba(22,101,52,0.04)">' +
          '<div style="font-size:.74rem;color:#166534;font-weight:700;text-transform:uppercase;letter-spacing:.03em">🟢 Подписаны</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#15803d;margin-top:6px">' + signedCount + '</div>' +
          '<div style="font-size:.74rem;color:#166534;margin-top:4px">Со сканом подписей сторон</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase;letter-spacing:.03em">С привязанным прайсом</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#475569;margin-top:6px">' + withPriceCount + '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:4px">Приложение №1 к договору</div>' +
        '</div>' +
      '</div>' +

      // Панель фильтров
      '<div class="card mb-3" style="padding:14px 18px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.02)">' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center">' +
          '<div style="flex:1;min-width:240px;position:relative">' +
            '<input type="text" id="sub_contract_q" value="' + escHtml(S.subContractSearch || '') + '" ' +
              'placeholder="🔍 Поиск по номеру, исполнителю, ИНН, территории, заказчику..." ' +
              'oninput="onSubContractSearchInput(this.value)" ' +
              'style="width:100%;padding:8px 14px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
          '</div>' +
          '<div style="min-width:190px">' +
            '<select onchange="S.subContractCompany=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff">' +
              '<option value="all">Все юрлица группы</option>' +
              ownOpts +
            '</select>' +
          '</div>' +
          '<div style="min-width:190px">' +
            '<select onchange="S.subContractContractor=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff">' +
              '<option value="all">Все исполнители</option>' +
              contractorOpts +
            '</select>' +
          '</div>' +
          '<div style="min-width:180px">' +
            '<select onchange="S.subContractStatus=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff;font-weight:600">' +
              '<option value="all" ' + (filterStatus === 'all' ? 'selected' : '') + '>Любой статус</option>' +
              '<option value="created" ' + (filterStatus === 'created' ? 'selected' : '') + '>🟡 Создан</option>' +
              '<option value="agreed" ' + (filterStatus === 'agreed' ? 'selected' : '') + '>🔵 Согласован</option>' +
              '<option value="sent" ' + (filterStatus === 'sent' ? 'selected' : '') + '>🟣 Передан на подпись</option>' +
              '<option value="signed" ' + (filterStatus === 'signed' ? 'selected' : '') + '>🟢 Подписан</option>' +
              '<option value="terminated" ' + (filterStatus === 'terminated' ? 'selected' : '') + '>🔴 Расторгнут</option>' +
            '</select>' +
          '</div>' +
          (q || filterStatus !== 'all' || filterCompany !== 'all' || filterContractor !== 'all' ?
            '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);border-radius:8px;padding:8px 14px" onclick="S.subContractSearch=\'\';S.subContractStatus=\'all\';S.subContractCompany=\'all\';S.subContractContractor=\'all\';renderApp()">Сбросить</button>' : '') +
        '</div>' +
      '</div>' +

      // Таблица договоров
      '<div id="sub_contract_results" class="card tbl-wrap" style="background:#fff;border-radius:12px;border:1.5px solid var(--border);overflow:hidden;overflow-x:auto;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
        '<div style="padding:12px 18px;border-bottom:1px solid var(--border);background:#fafafa;display:flex;justify-content:space-between;align-items:center">' +
          '<div style="font-weight:700;font-size:.88rem;color:var(--text)">' +
            'Список договоров субподряда (' + filtered.length + ')' +
          '</div>' +
        '</div>' +
        '<table style="width:100%;border-collapse:collapse;font-size:.83rem">' +
          '<thead><tr style="background:#f8fafc;border-bottom:1.5px solid var(--border);color:var(--text-3);font-size:.74rem;text-transform:uppercase;letter-spacing:.03em">' +
            '<th style="padding:12px 16px;text-align:left;min-width:140px">№ и дата договора</th>' +
            '<th style="padding:12px 16px;text-align:left;min-width:210px">Субподрядчик (Исполнитель)</th>' +
            '<th style="padding:12px 16px;text-align:left;min-width:140px">Заказчик (Юрлицо группы)</th>' +
            '<th style="padding:12px 16px;text-align:left;min-width:230px">Суть договора / Территория</th>' +
            '<th style="padding:12px 16px;text-align:left;min-width:170px">Привязанный прайс</th>' +
            '<th style="padding:12px 16px;text-align:left;min-width:140px">Статус</th>' +
            '<th style="padding:12px 16px;text-align:right;min-width:230px">Действия</th>' +
          '</tr></thead>' +
          '<tbody>' +
            (filtered.length ? filtered.map(function(c) {
              var st = c.status || 'created';
              var stBadge = '';
              if (st === 'created') {
                stBadge = '<span class="badge" style="background:#fef9c3;color:#854d0e;border:1px solid #fde047;font-size:.74rem;padding:3px 10px;border-radius:14px;font-weight:700">🟡 Создан</span>';
              } else if (st === 'agreed') {
                stBadge = '<span class="badge" style="background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;font-size:.74rem;padding:3px 10px;border-radius:14px;font-weight:700">🔵 Согласован</span>';
              } else if (st === 'sent') {
                stBadge = '<span class="badge" style="background:#f3e8ff;color:#7e22ce;border:1px solid #d8b4fe;font-size:.74rem;padding:3px 10px;border-radius:14px;font-weight:700">🟣 Передан на подпись</span>';
              } else if (st === 'signed' || st === 'active') {
                stBadge = '<span class="badge" style="background:#f0fdf4;color:#166534;border:1px solid #86efac;font-size:.74rem;padding:3px 10px;border-radius:14px;font-weight:700">🟢 Подписан</span>';
              } else if (st === 'terminated') {
                stBadge = '<span class="badge" style="background:#fee2e2;color:#991b1b;border:1px solid #fca5a5;font-size:.74rem;padding:3px 10px;border-radius:14px;font-weight:700">🔴 Расторгнут</span>';
              } else {
                stBadge = '<span class="badge b-gray" style="font-size:.74rem;padding:3px 10px;border-radius:14px">' + escHtml(st) + '</span>';
              }

              var ownName = c.own_company_name || 'ООО "Кабельные Системы"';
              var ownBadge = ownName.includes('К10') ?
                '<span style="display:inline-block;padding:3px 8px;border-radius:6px;background:#e0f2fe;color:#0369a1;border:1px solid #bae6fd;font-weight:700;font-size:.74rem">ООО «К10»</span>' :
                (ownName.includes('Ультима') ?
                '<span style="display:inline-block;padding:3px 8px;border-radius:6px;background:#f3e8ff;color:#7e22ce;border:1px solid #e9d5ff;font-weight:700;font-size:.74rem">ООО «Ультима»</span>' :
                '<span style="display:inline-block;padding:3px 8px;border-radius:6px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;font-weight:700;font-size:.74rem">ООО «КС»</span>');

              var cDate = c.contract_date ? new Date(c.contract_date).toLocaleDateString('ru-RU') : '—';

              // Суть договора (по замечанию руководства)
              var essenceLabels = {
                subcontract: '🔨 Подряд / СМР',
                design: '📐 ПИР',
                supply: '📦 Поставка',
                services: '💼 Услуги',
                mirror: '🔗 Зеркальный субподряд под %',
                cooperation: '🤝 Сотрудничество',
                sales: '🛒 Купля-продажа'
              };
              var ess = c.contract_essence || 'subcontract';
              var essenceHtml = '';
              if (ess === 'mirror') {
                var pct = (c.mirror_percent !== null && c.mirror_percent !== undefined) ? (c.mirror_percent + '%') : 'под %';
                essenceHtml = '<div style="display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:4px;background:#fef3c7;color:#92400e;border:1px solid #fde68a;font-weight:700;font-size:.72rem">🔗 Зеркальный (' + pct + ')</div>' +
                  (c.parent_contract_number ? '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">к генподряду № ' + escHtml(c.parent_contract_number) + '</div>' : '');
              } else {
                essenceHtml = '<div style="font-weight:700;color:var(--text);font-size:.82rem">' + (essenceLabels[ess] || c.subject || 'Монтаж СКС') + '</div>';
              }

              var appType = c.appendix_type || (c.price_list_id ? 'tariff' : 'invoice_only');
              var plHtml = '';

              if (appType === 'invoice_only') {
                plHtml = '<div style="display:flex;flex-direction:column;gap:2px">' +
                  '<span style="font-weight:600;color:var(--text-2);font-size:.80rem">Без типового прайса</span>' +
                  '<span style="font-size:.73rem;color:var(--text-3)">Разовые работы по счёту и актам</span>' +
                '</div>';
              } else if (appType === 'order_fixed') {
                plHtml = '<div style="display:flex;flex-direction:column;gap:2px">' +
                  '<div style="display:flex;align-items:center;gap:6px">' +
                    '<span style="font-weight:700;color:#059669;font-size:.80rem">Приложение-заявка</span>' +
                    '<span class="badge b-green" style="font-size:.68rem;padding:2px 6px">1 строка</span>' +
                  '</div>' +
                  '<span style="font-size:.73rem;color:var(--text-3)">' + escHtml(c.appendix_details || 'От суммы 550 тыс. ₽ / 152 порта') + '</span>' +
                '</div>';
              } else if (appType === 'order_custom') {
                plHtml = '<div style="display:flex;flex-direction:column;gap:2px">' +
                  '<div style="display:flex;align-items:center;gap:6px">' +
                    '<span style="font-weight:700;color:#059669;font-size:.80rem">Приложение-заявка</span>' +
                    '<span class="badge b-green" style="font-size:.68rem;padding:2px 6px">смета</span>' +
                  '</div>' +
                  '<span style="font-size:.73rem;color:var(--text-3)">' + escHtml(c.appendix_details || 'Своя таблица работ и общая сумма') + '</span>' +
                '</div>';
              } else {
                // tariff
                var pCount = c.price_items_count || (c.price_list_id ? 22 : 0);
                plHtml = '<div style="display:flex;flex-direction:column;gap:2px">' +
                  '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
                    '<span style="font-weight:700;color:#1d4ed8;font-size:.80rem">' + escHtml(c.price_list_name || 'Приложение №1 (Тарифная сетка Заказчика)') + '</span>' +
                    '<span class="badge b-blue" style="font-size:.68rem;padding:2px 6px">' + pCount + ' поз.</span>' +
                  '</div>' +
                  '<span style="font-size:.73rem;color:var(--text-3)">Тарифная сетка (' + pCount + ' расценки)</span>' +
                '</div>';
              }

              var canEditSub = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit');
              var isDraft = (st === 'created');

              // Кнопка DOCX - открывает во встроенном редакторе Stockeasy (Алексей: "открыть в редакторе!")
              var docxBtn = '<button type="button" class="btn btn-xs btn-ghost" style="border:1.5px solid #93c5fd;color:#1d4ed8;padding:5px 10px;border-radius:6px;font-weight:700;font-size:.78rem;display:inline-flex;align-items:center;gap:4px" onclick="window.openDocumentEditor({ templateCode: \'subcontract_agreement\', subcontractContractId: ' + c.id + ' })" title="Открыть договор во встроенном редакторе Stockeasy (А4, предпросмотр, правка, печать/PDF)">' +
                '📄 DOCX' +
              '</button>';

              // Кнопка Редактировать / Просмотр
              var editBtn = (isDraft && canEditSub) ?
                '<button type="button" class="btn btn-xs btn-ghost" style="border:1.5px solid var(--border);padding:5px 12px;border-radius:6px;font-weight:600;font-size:.78rem;color:var(--text)" onclick="openSubContractModal(' + c.id + ')">Редактировать</button>' :
                '<button type="button" class="btn btn-xs btn-ghost" style="border:1.5px solid #e2e8f0;padding:5px 10px;border-radius:6px;font-weight:500;font-size:.78rem;color:var(--text-3);background:#f8fafc" onclick="openSubContractModal(' + c.id + ')" title="Договор передан/подписан. Доступен режим просмотра">👁️ Просмотр</button>';

              // Кнопка Удалить (активна ТОЛЬКО в статусе created / черновик)
              var delBtn = (isDraft && canEditSub) ?
                '<button type="button" class="btn btn-xs btn-ghost" style="color:#ef4444;border:1.5px solid #fecaca;padding:5px 9px;border-radius:6px" onclick="deleteSubContract(' + c.id + ')" title="Удалить черновик договора">✕</button>' :
                '';

              // Скан подписанного договора (Алексей: "эта кнопка должна быть в списке")
              var scanBtn = c.scan_url ?
                '<a href="' + escHtml(c.scan_url) + '" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:4px;font-size:.72rem;color:#15803d;font-weight:700;text-decoration:none;background:#dcfce7;border:1px solid #86efac;padding:3px 8px;border-radius:6px" title="Открыть прикрепленный скан подписанного договора">📎 Скан (.pdf)</a>' :
                (canEditSub ? '<button type="button" class="btn btn-xs btn-ghost" style="display:inline-flex;align-items:center;gap:4px;font-size:.72rem;color:#475569;font-weight:600;border:1px dashed #cbd5e1;padding:3px 8px;border-radius:6px;background:#fff" onclick="window.quickUploadSubContractScan(' + c.id + ')" title="Прикрепить скан подписанного договора">📎 + Скан</button>' : '');

              return '<tr style="border-bottom:1px solid var(--border);transition:background .1s" onmouseover="this.style.background=\'#f9fafb\'" onmouseout="this.style.background=\'#fff\'">' +
                '<td style="padding:14px 16px">' +
                  '<div style="font-weight:700;color:var(--text);font-size:.88rem">' + escHtml(c.contract_number || 'Б/Н') + '</div>' +
                  '<div style="font-size:.75rem;color:var(--text-3);margin-top:3px">от ' + cDate + '</div>' +
                '</td>' +
                '<td style="padding:14px 16px">' +
                  '<div style="font-weight:600;color:var(--text);font-size:.86rem">' + escHtml(c.contractor_name || '—') + '</div>' +
                  '<div style="font-size:.74rem;color:var(--text-3);font-family:monospace;margin-top:3px">ИНН: ' + escHtml(c.contractor_inn || '—') + (c.contractor_phone ? ' • ' + escHtml(c.contractor_phone) : '') + '</div>' +
                '</td>' +
                '<td style="padding:14px 16px">' +
                  ownBadge +
                '</td>' +
                '<td style="padding:14px 16px">' +
                  essenceHtml +
                  (c.territory ? '<div style="font-size:.74rem;color:var(--text-2);margin-top:3px">📍 ' + escHtml(c.territory) + '</div>' : '') +
                  (c.customer_tag ? '<div style="font-size:.72rem;color:#475569;margin-top:2px">🏷️ ' + escHtml(c.customer_tag) + '</div>' : '') +
                '</td>' +
                '<td style="padding:14px 16px">' +
                  plHtml +
                '</td>' +
                '<td style="padding:14px 16px">' +
                  stBadge +
                '</td>' +
                '<td style="padding:14px 16px;text-align:right">' +
                  '<div style="display:flex;gap:6px;justify-content:flex-end;align-items:center;flex-wrap:wrap">' +
                    scanBtn +
                    docxBtn +
                    editBtn +
                    delBtn +
                  '</div>' +
                '</td>' +
              '</tr>';
            }).join('') :
            '<tr><td colspan="7" style="padding:36px;text-align:center;color:var(--text-3)">' +
              (q ? 'По вашему запросу договоров не найдено' : 'Договоры субподряда пока не заведены. Нажмите «+ Новый договор субподряда»') +
            '</td></tr>') +
          '</tbody>' +
        '</table>' +
      '</div>' +
    '</div>';
  };

  // ─── 3. СТРАНИЦА: «ПРАЙСЫ СУБПОДРЯДА» ──────────────────────────────────────

  window.pageSubPricelists = function() {
    var pricelists = S.subPricelists || [];
    var q = String(S.subPriceSearch || '').trim().toLowerCase();
    var filterType = S.subPriceFilter || 'all'; // all | base | personal
    var filterRegion = S.subPriceRegion || 'all';
    var filterCustomer = S.subPriceCustomer || 'all';
    var viewMode = S.subPriceViewMode || 'table'; // table (по умолчанию) | cards

    // Собираем уникальные регионы и заказчиков для фильтров
    var distinctRegions = [];
    var distinctCustomers = [];
    pricelists.forEach(function(pl) {
      if (pl.region && !distinctRegions.includes(pl.region)) distinctRegions.push(pl.region);
      if (pl.customer_tag && !distinctCustomers.includes(pl.customer_tag)) distinctCustomers.push(pl.customer_tag);
    });

    var filtered = pricelists.filter(function(pl) {
      var isBase = Boolean(pl.is_default || !pl.contractor_id);
      if (filterType === 'base' && !isBase) return false;
      if (filterType === 'personal' && isBase) return false;
      if (filterRegion !== 'all' && String(pl.region || '') !== String(filterRegion)) return false;
      if (filterCustomer !== 'all' && String(pl.customer_tag || '') !== String(filterCustomer)) return false;

      if (q) {
        var match = (pl.name && pl.name.toLowerCase().includes(q)) ||
                    (pl.customer_tag && pl.customer_tag.toLowerCase().includes(q)) ||
                    (pl.contractor_name && pl.contractor_name.toLowerCase().includes(q)) ||
                    (pl.region && pl.region.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });

    var totalCount = pricelists.length;
    var baseCount = pricelists.filter(function(p) { return Boolean(p.is_default || !p.contractor_id); }).length;
    var personalCount = pricelists.filter(function(p) { return Boolean(p.contractor_id); }).length;
    var regionsCount = distinctRegions.length || 1;

    // Опции фильтров
    var regionOpts = distinctRegions.map(function(r) {
      return '<option value="' + escHtml(r) + '" ' + (filterRegion === r ? 'selected' : '') + '>📍 ' + escHtml(r) + '</option>';
    }).join('');

    var customerOpts = distinctCustomers.map(function(c) {
      return '<option value="' + escHtml(c) + '" ' + (filterCustomer === c ? 'selected' : '') + '>🏷️ ' + escHtml(c) + '</option>';
    }).join('');

    return '<div style="animation:fadeIn 0.15s ease; padding:0 0 2rem 0; margin-bottom:1.25rem">' +
      window.renderSubcontractWorkspaceNav('sub_pricelists') +
      // Заголовок
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px;margin-bottom:1.5rem">' +
        '<div>' +
          '<h1 class="page-title" style="margin:0;display:flex;align-items:center;gap:10px;font-size:1.45rem;font-weight:800"><span style="display:inline-flex;align-items:center;gap:8px">' + ICONS.calc + ' Прайсы субподряда</span></h1>' +
          '<div style="font-size:.84rem;color:var(--text-3);margin-top:4px">' +
            'Реестр тарифных сеток СМР: базовые (рекомендации руководства по регионам и заказчикам) и персональные прайсы исполнителей' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
          '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px;font-weight:600;display:inline-flex;align-items:center;gap:6px" onclick="go(\'sub_contracts\')">' + ICONS.contracts + ' Договоры субподряда →</button>' +
          ((typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit'))
            ? '<button type="button" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px" onclick="openSubPriceListModal()">+ Создать прайс-лист</button>'
            : '') +
        '</div>' +
      '</div>' +

      // Сводные карточки
      '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(220px, 1fr));gap:14px;margin-bottom:1.5rem">' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase;letter-spacing:.03em">Всего прайсов</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:var(--text);margin-top:6px">' + totalCount + '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:4px">В реестре системы</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid #86efac;background:#f0fdf4;box-shadow:0 2px 8px rgba(22,101,52,0.04)">' +
          '<div style="font-size:.74rem;color:#166534;font-weight:700;text-transform:uppercase;letter-spacing:.03em">Базовые (Рекомендованные)</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#15803d;margin-top:6px">' + baseCount + '</div>' +
          '<div style="font-size:.74rem;color:#166534;margin-top:4px">Сетки руководства по регионам</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid #bfdbfe;background:#eff6ff;box-shadow:0 2px 8px rgba(30,64,175,0.04)">' +
          '<div style="font-size:.74rem;color:#1e40af;font-weight:700;text-transform:uppercase;letter-spacing:.03em">Персональные прайсы</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:#1d4ed8;margin-top:6px">' + personalCount + '</div>' +
          '<div style="font-size:.74rem;color:#1e40af;margin-top:4px">Индивидуальные соглашения</div>' +
        '</div>' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase;letter-spacing:.03em">Охвачено регионов</div>' +
          '<div style="font-size:1.75rem;font-weight:800;color:var(--text);margin-top:6px">' + regionsCount + '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:4px">Север, Поволжье, Сибирь...</div>' +
        '</div>' +
      '</div>' +

      // Фильтры и переключатель вида
      '<div class="card mb-3" style="padding:14px 18px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.02)">' +
        '<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center;justify-content:space-between">' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;flex:1">' +
            '<div style="flex:1;min-width:240px">' +
              '<input type="text" id="sub_price_q" value="' + escHtml(S.subPriceSearch || '') + '" ' +
                'placeholder="🔍 Поиск по названию прайса, исполнителю, региону..." ' +
                'oninput="onSubPriceSearchInput(this.value)" ' +
                'style="width:100%;padding:8px 14px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
            '</div>' +
            '<div style="min-width:180px">' +
              '<select onchange="S.subPriceFilter=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff">' +
                '<option value="all" ' + (filterType === 'all' ? 'selected' : '') + '>Все типы прайсов</option>' +
                '<option value="base" ' + (filterType === 'base' ? 'selected' : '') + '>⭐ Только базовые (рекомендации)</option>' +
                '<option value="personal" ' + (filterType === 'personal' ? 'selected' : '') + '>👤 Только персональные</option>' +
              '</select>' +
            '</div>' +
            '<div style="min-width:170px">' +
              '<select onchange="S.subPriceRegion=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff">' +
                '<option value="all">Все регионы</option>' +
                regionOpts +
              '</select>' +
            '</div>' +
            '<div style="min-width:170px">' +
              '<select onchange="S.subPriceCustomer=this.value; renderApp()" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.84rem;background:#fff">' +
                '<option value="all">Все заказчики</option>' +
                customerOpts +
              '</select>' +
            '</div>' +
            (q || filterType !== 'all' || filterRegion !== 'all' || filterCustomer !== 'all' ?
              '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);border-radius:8px;padding:8px 14px" onclick="S.subPriceSearch=\'\';S.subPriceFilter=\'all\';S.subPriceRegion=\'all\';S.subPriceCustomer=\'all\';renderApp()">Сбросить</button>' : '') +
          '</div>' +

          // Переключатель Таблица / Плитка
          '<div style="display:flex;border:1.5px solid var(--border);border-radius:8px;overflow:hidden">' +
            '<button type="button" class="btn btn-sm" style="padding:6px 12px;border-radius:0;border:none;' + (viewMode === 'table' ? 'background:#2563eb;color:#fff;font-weight:700' : 'background:#fff;color:var(--text)') + '" onclick="S.subPriceViewMode=\'table\';renderApp()" title="Табличный реестр (рекомендуется)">☰ Таблица</button>' +
            '<button type="button" class="btn btn-sm" style="padding:6px 12px;border-radius:0;border:none;' + (viewMode === 'cards' ? 'background:#2563eb;color:#fff;font-weight:700' : 'background:#fff;color:var(--text)') + '" onclick="S.subPriceViewMode=\'cards\';renderApp()" title="Плиточный вид">⊞ Плитка</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // ─── РЕЖИМ 1: ТАБЛИЧНЫЙ РЕЕСТР (УДОБНО ДЛЯ БОЛЬШОГО КОЛИЧЕСТВА) ─────────
      (viewMode === 'table' ?
        '<div id="sub_price_results" class="card tbl-wrap" style="background:#fff;border-radius:12px;border:1.5px solid var(--border);overflow:hidden;overflow-x:auto;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="padding:12px 18px;border-bottom:1px solid var(--border);background:#fafafa;display:flex;justify-content:space-between;align-items:center">' +
            '<div style="font-weight:700;font-size:.88rem;color:var(--text)">' +
              'Реестр прайс-листов субподряда (' + filtered.length + ')' +
            '</div>' +
          '</div>' +
          '<table style="width:100%;border-collapse:collapse;font-size:.83rem">' +
            '<thead><tr style="background:#f8fafc;border-bottom:1.5px solid var(--border);color:var(--text-3);font-size:.74rem;text-transform:uppercase;letter-spacing:.03em">' +
              '<th style="padding:12px 16px;text-align:left;min-width:210px">Название прайс-листа</th>' +
              '<th style="padding:12px 16px;text-align:left;min-width:140px">Тип прайса</th>' +
              '<th style="padding:12px 16px;text-align:left;min-width:130px">Регион</th>' +
              '<th style="padding:12px 16px;text-align:left;min-width:130px">Заказчик</th>' +
              '<th style="padding:12px 16px;text-align:left;min-width:180px">Исполнитель</th>' +
              '<th style="padding:12px 16px;text-align:left;min-width:260px">Ключевые тарифы СМР (превью)</th>' +
              '<th style="padding:12px 16px;text-align:center;width:75px">Позиций</th>' +
              '<th style="padding:12px 16px;text-align:right;min-width:200px">Действия</th>' +
            '</tr></thead>' +
            '<tbody>' +
              (filtered.length ? filtered.map(function(pl) {
                var items = pl.items || [];
                var p5e = items.find(function(it){ return it.work_code === 'port_5e'; }) || { price_tier_1: 3000, price_tier_2: 2500 };
                var p6 = items.find(function(it){ return it.work_code === 'port_6' || it.work_code === 'port_optics'; }) || { price_tier_1: 3500, price_tier_2: 3000 };
                var km = items.find(function(it){ return it.work_code === 'km_rate'; }) || { price_tier_1: 12 };
                var daily = items.find(function(it){ return it.work_code === 'daily_rate'; }) || { price_tier_1: 700 };

                var isBase = Boolean(pl.is_default || !pl.contractor_id);
                var typeBadge = isBase ?
                  '<span class="badge" style="background:#f0fdf4;color:#166534;border:1px solid #86efac;padding:3px 8px;border-radius:6px;font-weight:700;font-size:.74rem">⭐ Базовый (Реком.)</span>' :
                  '<span class="badge" style="background:#f5f3ff;color:#6b21a8;border:1px solid #d8b4fe;padding:3px 8px;border-radius:6px;font-weight:700;font-size:.74rem">👤 Персональный</span>';

                var regionHtml = pl.region ?
                  '<span style="font-weight:600;color:var(--text)">📍 ' + escHtml(pl.region) + '</span>' :
                  '<span style="color:var(--text-3)">Все регионы (РФ)</span>';

                var customerHtml = pl.customer_tag ?
                  '<span class="badge" style="background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;padding:3px 8px;border-radius:6px;font-size:.74rem;font-weight:600">🏷️ ' + escHtml(pl.customer_tag) + '</span>' :
                  '<span style="color:var(--text-3)">Все заказчики</span>';

                var contractorHtml = pl.contractor_name ?
                  '<div><div style="font-weight:600;color:var(--text)">' + escHtml(pl.contractor_name) + '</div>' + (pl.contract_number ? '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">Договор № ' + escHtml(pl.contract_number) + '</div>' : '') + '</div>' :
                  '<span style="color:var(--text-3);font-size:.78rem">Все исполнители региона</span>';

                return '<tr style="border-bottom:1px solid var(--border);transition:background .1s" onmouseover="this.style.background=\'#f9fafb\'" onmouseout="this.style.background=\'#fff\'">' +
                  '<td style="padding:12px 16px">' +
                    '<div style="font-weight:700;color:var(--text);font-size:.88rem">' + escHtml(pl.name) + '</div>' +
                  '</td>' +
                  '<td style="padding:12px 16px">' +
                    typeBadge +
                  '</td>' +
                  '<td style="padding:12px 16px">' +
                    regionHtml +
                  '</td>' +
                  '<td style="padding:12px 16px">' +
                    customerHtml +
                  '</td>' +
                  '<td style="padding:12px 16px">' +
                    contractorHtml +
                  '</td>' +
                  '<td style="padding:12px 16px">' +
                    '<div style="display:flex;gap:5px;flex-wrap:wrap;font-size:.76rem">' +
                      '<span style="background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;padding:2px 7px;border-radius:5px" title="Порт СКС 5e (1–3 / >3 шт)">5e: <b>' + p5e.price_tier_1 + ' / ' + p5e.price_tier_2 + ' ₽</b></span>' +
                      '<span style="background:#f8fafc;color:#334155;border:1px solid #e2e8f0;padding:2px 7px;border-radius:5px" title="Порт кат. 6 / Оптика">Кат.6: <b>' + p6.price_tier_1 + ' / ' + p6.price_tier_2 + ' ₽</b></span>' +
                      '<span style="background:#f8fafc;color:#334155;border:1px solid #e2e8f0;padding:2px 7px;border-radius:5px" title="Дорога свыше 10 км">Км: <b>' + km.price_tier_1 + ' ₽</b></span>' +
                      '<span style="background:#f8fafc;color:#334155;border:1px solid #e2e8f0;padding:2px 7px;border-radius:5px" title="Суточные командировки">Сут: <b>' + daily.price_tier_1 + ' ₽</b></span>' +
                    '</div>' +
                  '</td>' +
                  '<td style="padding:12px 16px;text-align:center">' +
                    '<span class="badge b-blue" style="font-size:.72rem;padding:3px 7px">' + (items.length || 0) + ' поз.</span>' +
                  '</td>' +
                  '<td style="padding:12px 16px;text-align:right">' +
                    '<div style="display:flex;gap:6px;justify-content:flex-end;align-items:center">' +
                      '<button type="button" class="btn btn-xs btn-primary" style="padding:5px 10px;font-weight:600;border-radius:6px" onclick="openSubPriceListItemsModal(' + pl.id + ')">📋 Позиции</button>' +
                      ((typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit')) ? (
                        '<button type="button" class="btn btn-xs btn-ghost" style="border:1.5px solid var(--border);padding:5px 8px;border-radius:6px" onclick="openSubPriceListModal(' + pl.id + ')" title="Редактировать параметры прайса">⚙️</button>' +
                        '<button type="button" class="btn btn-xs btn-ghost" style="border:1.5px solid #bfdbfe;color:#1d4ed8;padding:5px 8px;border-radius:6px" onclick="cloneSubPriceList(' + pl.id + ')" title="Клонировать прайс (создать копию для другого региона)">📄 Копия</button>' +
                        '<button type="button" class="btn btn-xs btn-ghost" style="color:var(--red);border:1.5px solid #fecaca;padding:5px 8px;border-radius:6px" onclick="deleteSubPriceList(' + pl.id + ')" title="Удалить прайс">🗑️</button>'
                      ) : '') +
                    '</div>' +
                  '</td>' +
                '</tr>';
              }).join('') :
              '<tr><td colspan="8" style="padding:36px;text-align:center;color:var(--text-3)">' +
                (q ? 'По вашему запросу прайс-листов не найдено' : 'Прайс-листы пока не созданы. Нажмите «+ Создать прайс-лист»') +
              '</td></tr>') +
            '</tbody>' +
          '</table>' +
        '</div>' :

        // ─── РЕЖИМ 2: ПЛИТОЧНЫЙ ВИД ───────────────────────────────────────────
        '<div id="sub_price_results" style="display:grid;grid-template-columns:repeat(auto-fill, minmax(360px, 1fr));gap:18px">' +
          (filtered.length ? filtered.map(function(pl) {
            var items = pl.items || [];
            var p5e = items.find(function(it){ return it.work_code === 'port_5e'; }) || { price_tier_1: 3000, price_tier_2: 2500 };
            var p6 = items.find(function(it){ return it.work_code === 'port_6' || it.work_code === 'port_optics'; }) || { price_tier_1: 3500, price_tier_2: 3000 };
            var km = items.find(function(it){ return it.work_code === 'km_rate'; }) || { price_tier_1: 12 };
            var daily = items.find(function(it){ return it.work_code === 'daily_rate'; }) || { price_tier_1: 700 };

            var isBase = Boolean(pl.is_default || !pl.contractor_id);

            return '<div class="card" style="background:#fff;border:' + (isBase ? '2px solid #86efac' : '1.5px solid var(--border)') + ';border-radius:14px;padding:20px 22px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:' + (isBase ? '0 4px 16px rgba(22,101,52,0.06)' : '0 2px 8px rgba(0,0,0,0.03)') + '">' +
              '<div>' +
                '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:10px">' +
                  '<div style="flex:1">' +
                    '<div style="font-weight:800;font-size:1.02rem;color:var(--text);line-height:1.35">' + escHtml(pl.name) + '</div>' +
                    (pl.contractor_name ?
                      '<div style="font-size:.80rem;color:#1e40af;font-weight:600;margin-top:4px">👤 Исполнитель: ' + escHtml(pl.contractor_name) + '</div>' :
                      '<div style="font-size:.80rem;color:#15803d;font-weight:600;margin-top:4px">⭐ Базовый (рекомендован руководством)</div>') +
                  '</div>' +
                  (isBase ? '<span class="badge b-green" style="font-size:.72rem;padding:4px 10px;white-space:nowrap;font-weight:700">Базовый</span>' : '<span class="badge b-purple" style="font-size:.72rem;padding:4px 8px">Персональный</span>') +
                '</div>' +

                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">' +
                  (pl.region ? '<span style="font-size:.74rem;color:#0369a1;background:#e0f2fe;border:1px solid #bae6fd;padding:3px 8px;border-radius:12px;font-weight:600">📍 ' + escHtml(pl.region) + '</span>' : '<span style="font-size:.74rem;color:var(--text-3);background:#f1f5f9;padding:3px 8px;border-radius:12px">📍 Все регионы</span>') +
                  (pl.customer_tag ? '<span style="font-size:.74rem;color:#334155;background:#f1f5f9;border:1px solid #cbd5e1;padding:3px 8px;border-radius:12px;font-weight:600">🏷️ ' + escHtml(pl.customer_tag) + '</span>' : '') +
                '</div>' +

                // Превью тарифов
                '<div style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:10px;padding:12px 16px;margin-bottom:16px;font-size:.82rem;display:flex;flex-direction:column;gap:8px">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:5px;border-bottom:1px dashed #e2e8f0">' +
                    '<span style="color:var(--text-2)">Порт СКС 5e:</span>' +
                    '<span style="font-weight:700;color:var(--text)">' + p5e.price_tier_1 + ' ₽ <span style="font-weight:400;color:var(--text-3)">(1–3)</span> / ' + p5e.price_tier_2 + ' ₽ <span style="font-weight:400;color:var(--text-3)">(>3)</span></span>' +
                  '</div>' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:5px;border-bottom:1px dashed #e2e8f0">' +
                    '<span style="color:var(--text-2)">Порт кат. 6 / Оптика:</span>' +
                    '<span style="font-weight:700;color:var(--text)">' + p6.price_tier_1 + ' ₽ / ' + p6.price_tier_2 + ' ₽</span>' +
                  '</div>' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:5px;border-bottom:1px dashed #e2e8f0">' +
                    '<span style="color:var(--text-2)">Дорога (>10 км):</span>' +
                    '<span style="font-weight:700;color:var(--text)">' + km.price_tier_1 + ' ₽ / км</span>' +
                  '</div>' +
                  '<div style="display:flex;justify-content:space-between;align-items:center">' +
                    '<span style="color:var(--text-2)">Суточные командировки:</span>' +
                    '<span style="font-weight:700;color:var(--text)">' + daily.price_tier_1 + ' ₽ / день</span>' +
                  '</div>' +
                '</div>' +
              '</div>' +

              // Нижняя плашка с кнопками
              '<div>' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;padding-top:8px;border-top:1px solid #f1f5f9;font-size:.78rem;color:var(--text-3)">' +
                  '<span>Всего позиций: <b>' + items.length + '</b></span>' +
                  (pl.contract_number ? '<span style="font-weight:600">Договор № ' + escHtml(pl.contract_number) + '</span>' : '') +
                '</div>' +
                '<div style="display:flex;gap:6px;align-items:center">' +
                  '<button type="button" class="btn btn-sm btn-primary" style="flex:1;padding:8px 10px;font-weight:600;border-radius:8px" onclick="openSubPriceListItemsModal(' + pl.id + ')">📋 Позиции (' + items.length + ')</button>' +
                  ((typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit')) ? (
                    '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 10px;border-radius:8px" onclick="openSubPriceListModal(' + pl.id + ')">⚙️</button>' +
                    '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #bfdbfe;color:#1d4ed8;padding:8px 10px;border-radius:8px" title="Клонировать прайс" onclick="cloneSubPriceList(' + pl.id + ')">📄</button>' +
                    '<button type="button" class="btn btn-sm btn-ghost" style="color:var(--red);border:1.5px solid #fecaca;padding:8px 10px;border-radius:8px" title="Удалить прайс" onclick="deleteSubPriceList(' + pl.id + ')">🗑️</button>'
                  ) : '') +
                '</div>' +
              '</div>' +
            '</div>';
          }).join('') :
          '<div style="grid-column:1/-1;padding:48px;text-align:center;color:var(--text-3);background:#fff;border-radius:12px;border:1.5px solid var(--border)">' +
            'Прайс-листы не найдены. Нажмите «+ Создать прайс-лист»' +
          '</div>') +
        '</div>') +
    '</div>';
  };

  // ─── 4. МОДАЛКА: СОЗДАНИЕ / РЕДАКТИРОВАНИЕ / КЛОНИРОВАНИЕ ПРАЙС-ЛИСТА ─────────

  window.cloneSubPriceList = function(sourceId) {
    window.openSubPriceListModal(null, sourceId);
  };

  window.toggleSubPriceType = function(val) {
    var cWrap = document.getElementById('spl_contractor_wrap');
    if (cWrap) {
      cWrap.style.display = (val === 'personal') ? 'block' : 'none';
    }
  };

  window.openSubPriceListModal = function(priceListId, copyFromId) {
    if (typeof window.mobileRoleCan === 'function' && !window.mobileRoleCan('subcontracts_dir_edit')) return;
    var pl = priceListId ? (S.subPricelists || []).find(function(x){ return x.id === priceListId; }) : null;
    var srcPl = copyFromId ? (S.subPricelists || []).find(function(x){ return x.id === copyFromId; }) : null;
    var isEdit = Boolean(pl);
    var isClone = Boolean(srcPl);

    var subContractors = (S.contractors || []).filter(function(x) {
      return x && x.type !== 'customer' && !String(x.inn || '').startsWith('CUST-');
    });

    var selectedContractorId = pl ? pl.contractor_id : (srcPl ? srcPl.contractor_id : null);
    var contractorOpts = subContractors.map(function(ct) {
      var sel = (selectedContractorId === ct.id) ? 'selected' : '';
      return '<option value="' + ct.id + '" ' + sel + '>' + escHtml(ct.name_short) + ' (ИНН ' + escHtml(ct.inn || '—') + ')</option>';
    }).join('');

    // Список прайсов для выбора источника позиций
    var sourceOpts = '<option value="">— Не копировать позиции (пустой прайс) —</option>' + (S.subPricelists || []).map(function(p) {
      var sel = copyFromId === p.id ? 'selected' : '';
      return '<option value="' + p.id + '" ' + sel + '>' + escHtml(p.name) + (p.region ? ' (' + escHtml(p.region) + ')' : '') + '</option>';
    }).join('');

    var defaultName = '';
    if (isEdit) defaultName = pl.name;
    else if (isClone) defaultName = 'Копия: ' + srcPl.name;

    var defaultRegion = pl ? (pl.region || '') : (srcPl ? (srcPl.region || '') : '');
    var defaultTag = pl ? (pl.customer_tag || '') : (srcPl ? (srcPl.customer_tag || '') : '');
    var isBase = pl ? Boolean(pl.is_default || !pl.contractor_id) : (srcPl ? Boolean(srcPl.is_default || !srcPl.contractor_id) : true);

    var modalTitle = isEdit ? 'Настройки прайс-листа' : (isClone ? 'Клонирование прайс-листа' : 'Новый прайс-лист субподряда');

    var modalHtml = '<div class="modal-overlay modal-backdrop mob-modal-overlay" id="_sub_price_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px">' +
      '<div class="modal-box card mob-modal-card" style="background:#fff;border-radius:14px;max-width:620px;width:100%;max-height:92vh;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden;display:flex;flex-direction:column">' +
        '<div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 20px;border-bottom:1.5px solid var(--border);background:#fafafa;cursor:move;user-select:none">' +
          '<h3 class="modal-title" style="margin:0;font-size:1.1rem;display:flex;align-items:center;gap:8px">' +
            '<span>📊</span> <span>' + modalTitle + '</span>' +
          '</h3>' +
          '<button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById(\'_sub_price_modal_backdrop\'); if(b) b.remove();">✕</button>' +
        '</div>' +

        '<div class="modal-body" style="padding:20px 24px;overflow-y:auto;flex:1">' +
          '<form id="sub_price_form" onsubmit="saveSubPriceList(event, ' + (isEdit ? pl.id : 'null') + ')">' +
            '<input type="hidden" id="spl_copy_from_id" value="' + (copyFromId || '') + '">' +

            '<div style="display:flex;flex-direction:column;gap:14px;margin-bottom:16px">' +
              // 1. Выбор типа прайса (Базовый vs Персональный)
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:6px">Тип прайса *</label>' +
                '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
                  '<label style="border:1.5px solid ' + (isBase ? '#15803d' : 'var(--border)') + ';background:' + (isBase ? '#f0fdf4' : '#fff') + ';border-radius:8px;padding:10px 12px;cursor:pointer;display:flex;align-items:flex-start;gap:8px" onclick="document.getElementById(\'rb_base\').checked=true;toggleSubPriceType(\'base\')">' +
                    '<input type="radio" id="rb_base" name="spl_type" value="base" ' + (isBase ? 'checked' : '') + ' onchange="toggleSubPriceType(this.value)" style="margin-top:2px">' +
                    '<div>' +
                      '<div style="font-weight:700;font-size:.84rem;color:#166534">⭐ Базовый (Рекомендованный)</div>' +
                      '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">Утвержден руководством по умолчанию для региона/заказчика</div>' +
                    '</div>' +
                  '</label>' +
                  '<label style="border:1.5px solid ' + (!isBase ? '#6b21a8' : 'var(--border)') + ';background:' + (!isBase ? '#faf5ff' : '#fff') + ';border-radius:8px;padding:10px 12px;cursor:pointer;display:flex;align-items:flex-start;gap:8px" onclick="document.getElementById(\'rb_personal\').checked=true;toggleSubPriceType(\'personal\')">' +
                    '<input type="radio" id="rb_personal" name="spl_type" value="personal" ' + (!isBase ? 'checked' : '') + ' onchange="toggleSubPriceType(this.value)" style="margin-top:2px">' +
                    '<div>' +
                      '<div style="font-weight:700;font-size:.84rem;color:#6b21a8">👤 Персональный прайс</div>' +
                      '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">Индивидуальные ставки конкретного субподрядчика</div>' +
                    '</div>' +
                  '</label>' +
                '</div>' +
              '</div>' +

              // 2. Исполнитель (только для персонального)
              '<div id="spl_contractor_wrap" style="display:' + (isBase ? 'none' : 'block') + '">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Исполнитель (Субподрядчик) *</label>' +
                '<select id="spl_contractor_id" style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
                  '<option value="">-- Выберите субподрядчика из базы --</option>' +
                  contractorOpts +
                '</select>' +
              '</div>' +

              // 3. Название прайса
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Название прайс-листа *</label>' +
                '<input type="text" id="spl_name" required value="' + escHtml(defaultName) + '" placeholder="Например: Базовый прайс СМР (Север / ХМАО)" style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
              '</div>' +

              // 4. Регион действия + быстрые подсказки
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Регион действия (территория)</label>' +
                '<input type="text" id="spl_region" value="' + escHtml(defaultRegion) + '" placeholder="Например: Север (ХМАО / ЯНАО), Поволжье, Сибирь..." style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Север (ХМАО / ЯНАО)\'">Север (ХМАО/ЯНАО)</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Поволжье\'">Поволжье</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Сибирь\'">Сибирь</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Москва и МО\'">Москва и МО</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Урал\'">Урал</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Дальний Восток\'">Дальний Восток</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_region\').value=\'Все регионы\'">Все регионы</button>' +
                '</div>' +
              '</div>' +

              // 5. Заказчик / Направление + быстрые подсказки
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Заказчик / Направление работ</label>' +
                '<input type="text" id="spl_customer_tag" value="' + escHtml(defaultTag) + '" placeholder="Корпоративный заказчик, ОСФР, Россельхоз, Разовые объекты..." style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff">' +
                '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_customer_tag\').value=\'Корпоративный заказчик\'">Корпоративный заказчик</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_customer_tag\').value=\'ОСФР\'">ОСФР</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_customer_tag\').value=\'Росприроднадзор\'">Росприроднадзор</button>' +
                  '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);font-size:.72rem;padding:2px 8px" onclick="document.getElementById(\'spl_customer_tag\').value=\'Коммерческие объекты\'">Коммерческие</button>' +
                '</div>' +
              '</div>' +

              // 6. Источник копирования позиций (если создается новый или клон)
              (!isEdit ?
                '<div style="background:#eff6ff;padding:12px 14px;border-radius:8px;border:1.5px solid #bfdbfe">' +
                  '<label style="display:block;font-size:.76rem;font-weight:700;color:#1e40af;margin-bottom:4px">Скопировать 22 позиции тарифов из прайса:</label>' +
                  '<select id="spl_source_select" onchange="document.getElementById(\'spl_copy_from_id\').value=this.value" style="width:100%;padding:7px 10px;border:1.5px solid #93c5fd;border-radius:6px;font-size:.84rem;background:#fff">' +
                    sourceOpts +
                  '</select>' +
                  '<div style="font-size:.72rem;color:#1e40af;margin-top:4px">Все позиции будут автоматически продублированы, после чего вы сможете изменить ставки в 1 клик</div>' +
                '</div>' : '') +
            '</div>' +

            '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:10px;border-top:1.5px solid var(--border);padding-top:14px">' +
              '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 16px;border-radius:8px" onclick="var b=document.getElementById(\'_sub_price_modal_backdrop\'); if(b) b.remove();">Отмена</button>' +
              '<button type="submit" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px">' + (isEdit ? 'Сохранить изменения' : (isClone ? 'Создать копию' : 'Создать прайс-лист')) + '</button>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>' +
    '</div>';

    var oldB = document.getElementById('_sub_price_modal_backdrop');
    if (oldB) oldB.remove();

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    var bEl = document.getElementById('_sub_price_modal_backdrop');
    var box = bEl ? bEl.querySelector('.modal-box') : null;
    if (box && window.makeWindowDraggableAndMinimizable) {
      window.makeWindowDraggableAndMinimizable(box, {
        title: modalTitle,
        icon: '📊',
        backdrop: bEl,
        onClose: function() { bEl.remove(); }
      });
    }
  };

  window.saveSubPriceList = function(e, priceListId) {
    e.preventDefault();

    var typeEl = document.querySelector('input[name="spl_type"]:checked');
    var isBase = typeEl ? (typeEl.value === 'base') : true;

    var copyFromEl = document.getElementById('spl_copy_from_id');
    var copyFromId = copyFromEl ? (parseInt(copyFromEl.value, 10) || null) : null;
    var sourceSelectEl = document.getElementById('spl_source_select');
    if (!copyFromId && sourceSelectEl) {
      copyFromId = parseInt(sourceSelectEl.value, 10) || null;
    }

    var contractorId = isBase ? null : (parseInt(document.getElementById('spl_contractor_id')?.value, 10) || null);

    var payload = {
      name: document.getElementById('spl_name').value.trim(),
      contractor_id: contractorId,
      customer_tag: document.getElementById('spl_customer_tag').value.trim(),
      region: document.getElementById('spl_region').value.trim(),
      is_default: isBase,
      copy_from_id: copyFromId
    };

    var url = priceListId ? '/subcontract-pricelists/' + priceListId : '/subcontract-pricelists';
    var method = priceListId ? 'PUT' : 'POST';

    api(url, {
      method: method,
      body: JSON.stringify(payload)
    }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка: ' + res.error);
        return;
      }
      var backdrop = document.getElementById('_sub_price_modal_backdrop') || document.getElementById('sub_price_modal_backdrop');
      if (backdrop) backdrop.remove();

      api('/subcontract-pricelists').then(function(list) {
        if (Array.isArray(list)) S.subPricelists = list;
        renderApp();
      });
    }).catch(function(err) {
      alert('Ошибка соединения: ' + (err.message || err));
    });
  };

  window.setSubContractValidTo = function(mode) {
    var vToInput = document.getElementById('sc_valid_to');
    var vFromInput = document.getElementById('sc_valid_from');
    if (!vToInput) return;
    var baseDate = (vFromInput && vFromInput.value) ? new Date(vFromInput.value) : new Date();
    if (isNaN(baseDate.getTime())) baseDate = new Date();

    if (mode === 'year_end') {
      var yr = baseDate.getFullYear();
      vToInput.value = yr + '-12-31';
      if (typeof showToast === 'function') showToast('Срок установлен: до конца ' + yr + ' года (31.12.' + yr + ')', 'info');
    } else if (mode === 'plus_12m') {
      var target = new Date(baseDate);
      target.setFullYear(target.getFullYear() + 1);
      var m = String(target.getMonth() + 1).padStart(2, '0');
      var d = String(target.getDate()).padStart(2, '0');
      vToInput.value = target.getFullYear() + '-' + m + '-' + d;
      if (typeof showToast === 'function') showToast('Срок установлен: +12 месяцев (с автопролонгацией)', 'info');
    } else if (mode === 'full_execution') {
      vToInput.value = '';
      if (typeof showToast === 'function') showToast('Срок: до момента полного исполнения всех обязательств', 'info');
    }
  };

  window.openNewContractInEditor = function() {
    var contractorId = document.getElementById('sc_contractor_id') ? parseInt(document.getElementById('sc_contractor_id').value, 10) : null;
    var num = document.getElementById('sc_number') ? document.getElementById('sc_number').value.trim() : '';
    var date = document.getElementById('sc_date') ? document.getElementById('sc_date').value : '';
    var subj = document.getElementById('sc_subject') ? document.getElementById('sc_subject').value : 'Монтаж СКС и слаботочных систем';

    if (typeof window.openDocumentEditor === 'function') {
      window.openDocumentEditor({
        templateCode: 'subcontract_agreement',
        customData: {
          contractorId: contractorId,
          number: num,
          date: date,
          subject: subj
        }
      });
      var b = document.getElementById('_sub_contract_modal_backdrop');
      if (b) b.remove();
    } else {
      alert('Редактор документов загружается...');
    }
  };

  window.openSubContractModal = function(contractId) {
    var canEditSub = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit');
    var c = contractId ? (S.subContracts || []).find(function(x){ return x.id === contractId; }) : null;
    var isEdit = Boolean(c);
    if (!isEdit && !canEditSub) return;
    var curStatus = c ? (c.status || 'created') : 'created';
    var isCreated = (curStatus === 'created');
    var isLocked = (isEdit && !isCreated) || !canEditSub;

    var statusNames = {
      created: '🟡 Создан (Черновик)',
      agreed: '🔵 Согласован',
      sent: '🟣 Передан на подпись',
      signed: '🟢 Подписан',
      terminated: '🔴 Расторгнут'
    };

    var ownList = S.ownCompanies || [];
    var ownOpts = ownList.map(function(oc) {
      var sel = (c && c.own_company_id === oc.id) ? 'selected' : '';
      return '<option value="' + oc.id + '" ' + sel + '>' + escHtml(oc.name_short) + ' (ИНН ' + escHtml(oc.inn) + ')</option>';
    }).join('');

    var subContractors = (S.contractors || []).filter(function(x) {
      return x && x.type !== 'customer' && !String(x.inn || '').startsWith('CUST-');
    });

    var contractorOpts = subContractors.map(function(ct) {
      var sel = (c && c.contractor_id === ct.id) ? 'selected' : '';
      return '<option value="' + ct.id + '" ' + sel + '>' + escHtml(ct.name_short) + ' (ИНН ' + escHtml(ct.inn || '—') + ')</option>';
    }).join('');

    // Контракты генподряда для выбора родительского контракта (при зеркальном субподряде)
    var parentContractOpts = (S.contracts || []).map(function(pc) {
      var sel = (c && c.parent_contract_id === pc.id) ? 'selected' : '';
      var num = pc.internal_number || pc.contract_number || ('№' + pc.id);
      var cust = pc.customer || pc.customer_name || 'Заказчик';
      return '<option value="' + pc.id + '" ' + sel + ' data-customer="' + escHtml(cust) + '">' + escHtml(num) + ' (' + escHtml(cust) + ')</option>';
    }).join('');

    var cDate = c && c.contract_date ? c.contract_date.split('T')[0] : new Date().toISOString().split('T')[0];
    var vFrom = c && c.valid_from ? c.valid_from.split('T')[0] : cDate;
    var vTo = c && c.valid_to ? c.valid_to.split('T')[0] : '';
    var curEssence = c ? (c.contract_essence || 'subcontract') : 'subcontract';

    var modalHtml = '<div class="modal-overlay modal-backdrop mob-modal-overlay" id="_sub_contract_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px">' +
      '<div class="modal-box card mob-modal-card" style="background:#fff;border-radius:14px;max-width:680px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden">' +
        '<div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 20px;border-bottom:1.5px solid var(--border);background:#fafafa;cursor:move;user-select:none">' +
          '<h3 class="modal-title" style="margin:0;font-size:1.05rem;display:flex;align-items:center;gap:8px">' +
            '<span>📑</span> <span>' + (isEdit ? (isLocked ? 'Просмотр договора субподряда' : 'Редактирование договора субподряда') : 'Новый договор субподряда (Черновик)') + '</span>' +
          '</h3>' +
          '<button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById(\'_sub_contract_modal_backdrop\'); if(b) b.remove();">✕</button>' +
        '</div>' +

        '<div class="modal-body" style="padding:20px 24px;overflow-y:auto;flex:1">' +
          (isLocked ?
            '<div style="background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 12px;margin-bottom:14px;font-size:.82rem;color:#92400e;display:flex;align-items:center;gap:8px">' +
              '<span style="font-size:1.1rem">🔒</span>' +
              '<span>Договор находится в статусе <b>«' + (statusNames[curStatus] || curStatus) + '»</b>. Основные реквизиты закрыты от изменений. Доступно изменение статуса и скана.</span>' +
            '</div>' : '') +

          '<form id="sub_contract_form" onsubmit="saveSubContract(event, ' + (isEdit ? c.id : 'null') + ')">' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-bottom:14px">' +
              // Исполнитель
              '<div style="grid-column:1/-1">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Исполнитель (Субподрядчик) *</label>' +
                '<select id="sc_contractor_id" required ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
                  '<option value="">-- Выберите исполнителя из базы --</option>' +
                  contractorOpts +
                '</select>' +
              '</div>' +

              // Заказчик (Юрлицо группы)
              '<div style="grid-column:1/-1">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Заказчик (Юридическое лицо группы) *</label>' +
                '<select id="sc_own_company_id" required ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
                  ownOpts +
                '</select>' +
              '</div>' +

              // Номер договора
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Номер договора *</label>' +
                '<input type="text" id="sc_number" required value="' + escHtml(c ? c.contract_number : '') + '" placeholder="Например: 2026/СКС-ПНР" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
              '</div>' +

              // Дата договора
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Дата договора *</label>' +
                '<input type="date" id="sc_date" required value="' + cDate + '" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
              '</div>' +

              // Суть договора (по замечанию руководства)
              '<div style="grid-column:1/-1">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Суть договора * (определяет типовой предмет и шаблон)</label>' +
                '<select id="sc_contract_essence" ' + (isLocked ? 'disabled' : '') + ' onchange="window._onSubContractEssenceChange(this.value)" style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + ';font-weight:600">' +
                  '<option value="subcontract" ' + (curEssence === 'subcontract' ? 'selected' : '') + '>🔨 Подряд / СМР (Строительно-монтажные и пусконаладочные работы)</option>' +
                  '<option value="design" ' + (curEssence === 'design' ? 'selected' : '') + '>📐 ПИР (Проектно-изыскательские работы)</option>' +
                  '<option value="supply" ' + (curEssence === 'supply' ? 'selected' : '') + '>📦 Поставка (Оборудование, кабельная продукция и материалы)</option>' +
                  '<option value="services" ' + (curEssence === 'services' ? 'selected' : '') + '>💼 Услуги (Телеком, аудит, регламентное обслуживание)</option>' +
                  '<option value="mirror" ' + (curEssence === 'mirror' ? 'selected' : '') + '>🔗 Зеркальный субподряд под % (жесткая ссылка на верхний контракт)</option>' +
                  '<option value="cooperation" ' + (curEssence === 'cooperation' ? 'selected' : '') + '>🤝 Сотрудничество и партнерство</option>' +
                  '<option value="sales" ' + (curEssence === 'sales' ? 'selected' : '') + '>🛒 Купля-продажа материальных ценностей</option>' +
                '</select>' +
              '</div>' +

              // Блок параметров зеркального субподряда (показывается только если суть = mirror)
              '<div id="sc_mirror_block" style="display:' + (curEssence === 'mirror' ? 'block' : 'none') + ';grid-column:1/-1;background:#fffbeb;border:1.5px solid #fde68a;border-radius:10px;padding:14px;margin-bottom:4px">' +
                '<div style="font-size:.82rem;font-weight:700;color:#92400e;margin-bottom:10px;display:flex;align-items:center;gap:6px">' +
                  '<span>🔗 Параметры зеркального субподряда</span>' +
                  '<span style="font-weight:400;font-size:.76rem;color:#b45309">(субчик работает под процент, со ссылкой на контракт генподряда)</span>' +
                '</div>' +
                '<div style="display:grid;grid-template-columns:2fr 1fr;gap:12px">' +
                  '<div>' +
                    '<label style="display:block;font-size:.76rem;font-weight:700;color:#92400e;margin-bottom:4px">Родительский контракт генподряда *</label>' +
                    '<select id="sc_parent_contract_id" ' + (isLocked ? 'disabled' : '') + ' onchange="window._onSubContractParentContractChange(this.value)" style="width:100%;padding:8px 10px;border:1px solid #d97706;border-radius:6px;font-size:.84rem;background:#fff">' +
                      '<option value="">-- Выберите контракт генподряда --</option>' +
                      parentContractOpts +
                    '</select>' +
                  '</div>' +
                  '<div>' +
                    '<label style="display:block;font-size:.76rem;font-weight:700;color:#92400e;margin-bottom:4px">Процент субподрядчика (%)</label>' +
                    '<input type="number" id="sc_mirror_percent" step="0.01" min="0" max="100" placeholder="Например: 85.00" value="' + escHtml(c ? (c.mirror_percent || '') : '') + '" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:8px 10px;border:1px solid #d97706;border-radius:6px;font-size:.84rem;background:#fff">' +
                  '</div>' +
                '</div>' +
              '</div>' +

              // Территория действия (отдельное поле по требованию руководства)
              
              // Тип приложения (по схеме Алексея: тарифная сетка, разовое к заявке или по счёту)
              '<div style="grid-column:1/-1;background:#f8fafc;padding:12px 14px;border-radius:8px;border:1.5px solid var(--border)">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Тип приложения (прайса) к договору *</label>' +
                '<select id="sc_appendix_type" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff;font-weight:600">' +
                  '<option value="tariff" ' + ((c ? c.appendix_type : 'tariff') === 'tariff' ? 'selected' : '') + '>📊 Приложение №1: Тарифная сетка на период (22 расценки)</option>' +
                  '<option value="order_fixed" ' + ((c && c.appendix_type === 'order_fixed') ? 'selected' : '') + '>📝 Приложение-заявка (разовый заказ-наряд, 1 строка от суммы/портов)</option>' +
                  '<option value="order_custom" ' + ((c && c.appendix_type === 'order_custom') ? 'selected' : '') + '>📋 Приложение-заявка (своя таблица работ и сметы по объекту)</option>' +
                  '<option value="invoice_only" ' + ((c && c.appendix_type === 'invoice_only') ? 'selected' : '') + '>🧾 Без типового прайса (разовые работы по счёту и актам)</option>' +
                '</select>' +
                '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px">Определяет, как формируется расчет: по периодической тарифной сетке или уникально под объект</div>' +
              '</div>' +
'<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Территория действия</label>' +
                '<input type="text" id="sc_territory" value="' + escHtml(c ? (c.territory || '') : '') + '" placeholder="г. Архангельск, Архангельская обл., СЗФО" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
                '<div style="font-size:.72rem;color:var(--text-3);margin-top:3px">Вставляется в предмет договора отдельным абзацем</div>' +
              '</div>' +

              // Тэг / Конечный заказчик
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Тэг / Конечный заказчик</label>' +
                '<input type="text" id="sc_customer_tag" value="' + escHtml(c ? (c.customer_tag || '') : '') + '" placeholder="Росприроднадзор, ОСФР, Корпоративный заказчик..." ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
                '<div style="font-size:.72rem;color:var(--text-3);margin-top:3px">СМР, ПИР или наименование заказчика</div>' +
              '</div>' +

              // Действует с
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Действует с</label>' +
                '<input type="date" id="sc_valid_from" value="' + vFrom + '" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
              '</div>' +

              // Действует по (с быстрыми кнопками выбора срока по Алексею)
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Действует по</label>' +
                '<input type="date" id="sc_valid_to" value="' + vTo + '" ' + (isLocked ? 'disabled' : '') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:' + (isLocked ? '#f8fafc' : '#fff') + '">' +
                (!isLocked ? (
                  '<div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap">' +
                    '<button type="button" class="btn btn-xs btn-ghost" style="font-size:.7rem;padding:2px 7px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;cursor:pointer" onclick="setSubContractValidTo(\'plus_12m\')" title="Прибавить 12 месяцев (с автопролонгацией)">🔄 +12 мес</button>' +
                    '<button type="button" class="btn btn-xs btn-ghost" style="font-size:.7rem;padding:2px 7px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;cursor:pointer" onclick="setSubContractValidTo(\'year_end\')" title="Установить 31 декабря текущего года">📅 До конца года</button>' +
                    '<button type="button" class="btn btn-xs btn-ghost" style="font-size:.7rem;padding:2px 7px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;cursor:pointer" onclick="setSubContractValidTo(\'full_execution\')" title="Бессрочно до полного исполнения всех обязательств">♾️ До исполнения</button>' +
                  '</div>'
                ) : '') +
              '</div>' +

              // Статус договора (скрыт при СОЗДАНИИ по замечанию Алексея)
              (isEdit ? (
                '<div style="grid-column:1/-1">' +
                  '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px">Статус договора (Конвейер согласования)</label>' +
                  '<select id="sc_status" ' + (canEditSub ? '' : 'disabled') + ' style="width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:8px;font-size:.86rem;background:#fff;font-weight:600">' +
                    '<option value="created" ' + (curStatus === 'created' ? 'selected' : '') + '>🟡 Создан (Черновик — доступно редактирование данных)</option>' +
                    '<option value="agreed" ' + (curStatus === 'agreed' ? 'selected' : '') + '>🔵 Согласован (Согласовано юристами/сторонами — редактирование закрывается)</option>' +
                    '<option value="sent" ' + (curStatus === 'sent' ? 'selected' : '') + '>🟣 Передан на подпись (Отправлен на подпись — редактирование запрещено)</option>' +
                    '<option value="signed" ' + (curStatus === 'signed' || curStatus === 'active' ? 'selected' : '') + '>🟢 Подписан (Получен скан подписи сторон — редактирование запрещено)</option>' +
                    '<option value="terminated" ' + (curStatus === 'terminated' ? 'selected' : '') + '>🔴 Расторгнут (Действие прекращено — редактирование запрещено)</option>' +
                  '</select>' +
                  '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px">После отправки на согласование или подписание реквизиты блокируются от случайных правок</div>' +
                '</div>'
              ) : (
                '<input type="hidden" id="sc_status" value="created">'
              )) +

              // Скан подписанного договора (доступен и при создании, и при редактировании)
              '<div style="grid-column:1/-1;border:1.5px dashed #cbd5e1;background:#f8fafc;padding:12px 14px;border-radius:8px">' +
                '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text);margin-bottom:6px">📎 Скан / Файл подписанного договора (.pdf, .docx, .jpg, .png)</label>' +
                (c && c.scan_url ? (
                  '<div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;padding:6px 10px;background:#f0fdf4;border:1px solid #86efac;border-radius:6px">' +
                    '<span style="font-size:1.1rem">✅</span>' +
                    '<div style="flex:1;font-size:.82rem;color:#166534">' +
                      'Прикреплен скан: <a href="' + escHtml(c.scan_url) + '" target="_blank" rel="noopener noreferrer" style="font-weight:700;color:#15803d;text-decoration:underline">Открыть файл скана</a>' +
                    '</div>' +
                  '</div>'
                ) : '') +
                (canEditSub ? (
                  '<input type="file" id="sc_file_upload" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.zip,.rar" style="font-size:.82rem;width:100%">' +
                  '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px">При загрузке скана статус договора будет автоматически установлен в «🟢 Подписан»</div>'
                ) : '') +
              '</div>' +

              // Опция создания привязанного прайс-листа (только для нового)
              (!isEdit ?
                '<div style="grid-column:1/-1;background:#eff6ff;padding:12px 14px;border-radius:8px;border:1.5px solid #bfdbfe">' +
                  '<label style="display:flex;align-items:center;gap:10px;font-size:.84rem;font-weight:600;color:#1e40af;cursor:pointer">' +
                    '<input type="checkbox" id="sc_create_pl" checked style="accent-color:#2563eb;width:18px;height:18px"> ' +
                    'Автоматически создать привязанный прайс-лист (Приложение №1) на основе типового' +
                  '</label>' +
                '</div>' : '') +
            '</div>' +

            // Подвал модалки
            '<div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1.5px solid var(--border);padding-top:14px;margin-top:14px;flex-wrap:wrap">' +
              '<div class="mob-modal-footer-actions">' +
                (isEdit ? (
                  '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #93c5fd;color:#1d4ed8;font-weight:700;padding:8px 14px;border-radius:8px;display:inline-flex;align-items:center;gap:5px" onclick="window.openDocumentEditor({ templateCode: \'subcontract_agreement\', subcontractContractId: ' + c.id + ' }); var b=document.getElementById(\'_sub_contract_modal_backdrop\'); if(b) b.remove();">' +
                    '<span>📄</span> Открыть в редакторе DOCX' +
                  '</button>'
                ) : (
                  '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #93c5fd;color:#1d4ed8;font-weight:700;padding:8px 14px;border-radius:8px;display:inline-flex;align-items:center;gap:5px" onclick="window.openNewContractInEditor()" title="Сформировать текст договора в онлайн-редакторе по шаблону">' +
                    '<span>📄</span> Вставить в шаблон и открыть' +
                  '</button>'
                )) +
              '</div>' +
              '<div class="mob-modal-footer-actions" style="display:flex;gap:10px;align-items:center">' +
                '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 16px;border-radius:8px" onclick="var b=document.getElementById(\'_sub_contract_modal_backdrop\'); if(b) b.remove();">' + (canEditSub ? 'Отмена' : 'Закрыть') + '</button>' +
                (canEditSub ? (
                  '<button type="submit" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px">' +
                    (isLocked ? 'Сохранить статус' : 'Сохранить договор') +
                  '</button>'
                ) : '') +
              '</div>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>' +
    '</div>';

    var oldB = document.getElementById('_sub_contract_modal_backdrop');
    if (oldB) oldB.remove();

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    var bEl = document.getElementById('_sub_contract_modal_backdrop');
    var box = bEl ? bEl.querySelector('.modal-box') : null;
    if (box && window.makeWindowDraggableAndMinimizable) {
      window.makeWindowDraggableAndMinimizable(box, {
        title: isEdit ? (isLocked ? 'Просмотр договора субподряда' : 'Редактирование договора субподряда') : 'Новый договор субподряда',
        icon: '📑',
        backdrop: bEl,
        onClose: function() { bEl.remove(); }
      });
    }
  };

  // Переключение отображения полей зеркального субподряда
  window._onSubContractEssenceChange = function(essence) {
    var block = document.getElementById('sc_mirror_block');
    if (block) {
      block.style.display = (essence === 'mirror') ? 'block' : 'none';
    }
  };

  // Автоподстановка заказчика из родительского контракта генподряда
  window._onSubContractParentContractChange = function(parentContractId) {
    if (!parentContractId) return;
    var pc = (S.contracts || []).find(function(x){ return String(x.id) === String(parentContractId); });
    if (!pc) return;
    var tagEl = document.getElementById('sc_customer_tag');
    var terrEl = document.getElementById('sc_territory');
    if (tagEl && (!tagEl.value || tagEl.value.trim() === '')) {
      tagEl.value = pc.customer || pc.customer_name || '';
    }
    if (terrEl && (!terrEl.value || terrEl.value.trim() === '')) {
      terrEl.value = pc.territory || pc.region || '';
    }
  };

  window.saveSubContract = function(e, contractId) {
    e.preventDefault();

    var c = contractId ? (S.subContracts || []).find(function(x){ return x.id === contractId; }) : null;
    var curStatus = c ? (c.status || 'created') : 'created';
    var isLocked = Boolean(c && curStatus !== 'created');

    var newStatus = document.getElementById('sc_status').value;

    var payload = {};

    if (isLocked) {
      // Если договор заблокирован (согласован, передан, подписан) — передаем только статус
      payload.status = newStatus;
    } else {
      var essence = document.getElementById('sc_contract_essence') ? document.getElementById('sc_contract_essence').value : 'subcontract';
      var parentCid = document.getElementById('sc_parent_contract_id') ? parseInt(document.getElementById('sc_parent_contract_id').value, 10) : null;
      var mirrorPct = document.getElementById('sc_mirror_percent') ? document.getElementById('sc_mirror_percent').value.trim() : null;

      payload = {
        contractor_id: parseInt(document.getElementById('sc_contractor_id').value, 10),
        own_company_id: parseInt(document.getElementById('sc_own_company_id').value, 10),
        contract_number: document.getElementById('sc_number').value.trim(),
        contract_date: document.getElementById('sc_date').value,
        contract_essence: essence,
        parent_contract_id: parentCid || null,
        mirror_percent: mirrorPct !== '' && mirrorPct !== null ? Number(mirrorPct) : null,
        customer_tag: document.getElementById('sc_customer_tag') ? document.getElementById('sc_customer_tag').value.trim() : '',
        territory: document.getElementById('sc_territory') ? document.getElementById('sc_territory').value.trim() : '',
        valid_from: document.getElementById('sc_valid_from') ? document.getElementById('sc_valid_from').value || null : null,
        valid_to: document.getElementById('sc_valid_to') ? document.getElementById('sc_valid_to').value || null : null,
        status: newStatus,
        appendix_type: document.getElementById('sc_appendix_type') ? document.getElementById('sc_appendix_type').value : 'tariff'
      };

      var createPlEl = document.getElementById('sc_create_pl');
      if (createPlEl && createPlEl.checked) {
        payload.create_price_list = true;
      }
    }

    var url = contractId ? '/subcontract-contracts/' + contractId : '/subcontract-contracts';
    var method = contractId ? 'PUT' : 'POST';
    var fileInput = document.getElementById('sc_file_upload');
    var selectedFile = fileInput && fileInput.files && fileInput.files[0];

    api(url, {
      method: method,
      body: JSON.stringify(payload)
    }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка сохранения: ' + res.error);
        return;
      }
      var targetContractId = contractId || (res && res.id);

      function finalize() {
        var backdrop = document.getElementById('_sub_contract_modal_backdrop') || document.getElementById('sub_contract_modal_backdrop');
        if (backdrop) backdrop.remove();

        Promise.all([
          api('/subcontract-contracts'),
          api('/subcontract-pricelists')
        ]).then(function(data) {
          if (Array.isArray(data[0])) S.subContracts = data[0];
          if (Array.isArray(data[1])) S.subPricelists = data[1];
          if (typeof showToast === 'function') showToast('Договор успешно сохранен!', 'success');
          renderApp();
        });
      }

      if (selectedFile && targetContractId) {
        var formData = new FormData();
        formData.append('file', selectedFile);
        fetch('/api/subcontract-contracts/' + targetContractId + '/upload', {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + (localStorage.getItem('token') || '')
          },
          body: formData
        }).then(function(r) { return r.json(); }).then(function(uploadData) {
          if (uploadData && uploadData.error) {
            alert('Договор сохранен, но ошибка загрузки скана: ' + uploadData.error);
          }
          finalize();
        }).catch(function(err) {
          alert('Договор сохранен, но ошибка при передаче файла: ' + err.message);
          finalize();
        });
      } else {
        finalize();
      }
    }).catch(function(err) {
      alert('Ошибка соединения: ' + (err.message || err));
    });
  };

  window.deleteSubContract = async function(contractId) {
    if (!await confirmAction('Вы уверены, что хотите удалить этот договор субподряда?')) return;
    api('/subcontract-contracts/' + contractId, { method: 'DELETE' }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка: ' + res.error);
        return;
      }
      S.subContracts = (S.subContracts || []).filter(function(x) { return x.id !== contractId; });
      if (typeof showToast === 'function') showToast('Договор удален', 'info');
      renderApp();
    });
  };

  // Быстрая загрузка скана прямо из таблицы договоров субподряда
  window.quickUploadSubContractScan = function(contractId) {
    var c = (S.subContracts || []).find(function(x){ return x.id === contractId; });
    var title = c ? ('№ ' + (c.contract_number || contractId)) : ('ID ' + contractId);

    var old = document.getElementById('_quick_scan_modal_backdrop');
    if (old) old.remove();

    var modalHtml = '<div class="modal-overlay modal-backdrop" id="_quick_scan_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px">' +
      '<div class="modal-box card" style="background:#fff;border-radius:14px;max-width:480px;width:100%;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden">' +
        '<div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1.5px solid var(--border);background:#fafafa">' +
          '<h3 class="modal-title" style="margin:0;font-size:1rem;font-weight:700;display:flex;align-items:center;gap:6px">' +
            '<span>📎</span> <span>Прикрепить скан: Договор ' + escHtml(title) + '</span>' +
          '</h3>' +
          '<button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById(\'_quick_scan_modal_backdrop\'); if(b) b.remove();">✕</button>' +
        '</div>' +
        '<div class="modal-body" style="padding:20px 22px">' +
          '<p style="font-size:.84rem;color:var(--text-2);margin:0 0 14px 0">' +
            'Прикрепите скан подписанного сторонами договора (.pdf, .jpg, .png, .docx). После успешной загрузки статус договора автоматически изменится на <b>«🟢 Подписан»</b>.' +
          '</p>' +
          '<div style="border:1.5px dashed #cbd5e1;background:#f8fafc;padding:16px;border-radius:10px;text-align:center">' +
            '<input type="file" id="_quick_scan_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.zip,.rar" style="font-size:.84rem;width:100%">' +
          '</div>' +
          '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">' +
            '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px" onclick="var b=document.getElementById(\'_quick_scan_modal_backdrop\'); if(b) b.remove();">Отмена</button>' +
            '<button type="button" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px" onclick="window._submitQuickUploadScan(' + contractId + ')">Загрузить скан</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

    document.body.insertAdjacentHTML('beforeend', modalHtml);
  };

  window._submitQuickUploadScan = function(contractId) {
    var fileInput = document.getElementById('_quick_scan_file');
    var file = fileInput && fileInput.files && fileInput.files[0];
    if (!file) {
      alert('Пожалуйста, выберите файл скана на компьютере');
      return;
    }

    var formData = new FormData();
    formData.append('file', file);

    fetch('/api/subcontract-contracts/' + contractId + '/upload', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + (localStorage.getItem('token') || '')
      },
      body: formData
    }).then(function(r) { return r.json(); }).then(function(data) {
      if (data && data.error) {
        alert('Ошибка загрузки: ' + data.error);
        return;
      }
      var b = document.getElementById('_quick_scan_modal_backdrop');
      if (b) b.remove();
      if (typeof showToast === 'function') showToast('Скан договора успешно прикреплен! Статус: Подписан', 'success');

      api('/subcontract-contracts').then(function(list) {
        if (Array.isArray(list)) S.subContracts = list;
        renderApp();
      });
    }).catch(function(err) {
      alert('Ошибка сети: ' + err.message);
    });
  };

  window.setSubPriceListDefault = function(priceListId) {
    api('/subcontract-pricelists/' + priceListId, {
      method: 'PUT',
      body: JSON.stringify({ is_default: true })
    }).then(function(res) {
      api('/subcontract-pricelists').then(function(list) {
        if (Array.isArray(list)) S.subPricelists = list;
        renderApp();
      });
    });
  };

  window.deleteSubPriceList = async function(priceListId) {
    if (!await confirmAction('Вы уверены, что хотите удалить этот прайс-лист?')) return;
    api('/subcontract-pricelists/' + priceListId, { method: 'DELETE' }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка: ' + res.error);
        return;
      }
      S.subPricelists = (S.subPricelists || []).filter(function(x) { return x.id !== priceListId; });
      renderApp();
    });
  };

  // ─── 6. МОДАЛКА: ПРОСМОТР И РЕДАКТИРОВАНИЕ ПОЗИЦИЙ ПРАЙС-ЛИСТА ───────────────

  window.openSubPriceListItemsModal = function(priceListId) {
    var pl = (S.subPricelists || []).find(function(x){ return x.id === priceListId; });
    if (!pl) return;

    var canEditSub = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit');
    var disAttr = canEditSub ? '' : ' disabled';
    var items = pl.items || [];

    var rowsHtml = items.map(function(it, idx) {
      return '<tr class="sub-item-card-row" style="border-bottom:1px solid #f1f5f9;transition:background .1s" onmouseover="this.style.background=\'#f9fafb\'" onmouseout="this.style.background=\'#fff\'">' +
        '<td class="si-cell si-cell-num" data-label="#" style="padding:8px 10px;font-size:.76rem;color:var(--text-3);font-family:monospace">' + (idx + 1) + '</td>' +
        '<td class="si-cell si-cell-name" data-label="Наименование" style="padding:8px 10px">' +
          '<input type="text" id="it_name_' + it.id + '" value="' + escHtml(it.work_name) + '"' + disAttr + ' style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;background:#fff">' +
        '</td>' +
        '<td class="si-cell si-cell-unit" data-label="Ед." style="padding:8px 10px;width:75px">' +
          '<input type="text" id="it_unit_' + it.id + '" value="' + escHtml(it.unit || 'шт') + '"' + disAttr + ' style="width:100%;padding:6px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:center;background:#fff">' +
        '</td>' +
        '<td class="si-cell si-cell-t1" data-label="Тариф 1 (₽)" style="padding:8px 10px;width:105px">' +
          '<input type="number" id="it_t1_' + it.id + '" value="' + (it.price_tier_1 || 0) + '"' + disAttr + ' style="width:100%;padding:6px 10px;border:1.5px solid #93c5fd;border-radius:6px;font-size:.85rem;font-weight:700;text-align:right;background:#eff6ff">' +
        '</td>' +
        '<td class="si-cell si-cell-t2" data-label="Тариф 2 (₽)" style="padding:8px 10px;width:105px">' +
          '<input type="number" id="it_t2_' + it.id + '" value="' + (it.price_tier_2 || 0) + '"' + disAttr + ' style="width:100%;padding:6px 10px;border:1.5px solid #86efac;border-radius:6px;font-size:.85rem;font-weight:700;text-align:right;background:#f0fdf4;color:#15803d">' +
        '</td>' +
        '<td class="si-cell si-cell-th" data-label="Порог" style="padding:8px 10px;width:65px">' +
          '<input type="number" id="it_th_' + it.id + '" value="' + (it.tier_threshold || 1) + '"' + disAttr + ' style="width:100%;padding:6px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:center;background:#fff">' +
        '</td>' +
        '<td class="si-cell si-cell-actions" data-label="Действия" style="padding:8px 10px;text-align:right;width:85px">' +
          (canEditSub ? (
            '<div style="display:flex;gap:6px;justify-content:flex-end">' +
              '<button type="button" class="btn btn-xs btn-primary" style="padding:6px 9px;border-radius:6px" title="Сохранить позицию" onclick="saveSubPriceListItem(' + pl.id + ', ' + it.id + ')">💾</button>' +
              '<button type="button" class="btn btn-xs btn-ghost" style="color:#ef4444;border:1.5px solid #fecaca;padding:6px 8px;border-radius:6px" title="Удалить" onclick="deleteSubPriceListItem(' + pl.id + ', ' + it.id + ')">✕</button>' +
            '</div>'
          ) : '') +
        '</td>' +
      '</tr>';
    }).join('');

    var modalHtml = '<div class="modal-overlay modal-backdrop mob-modal-overlay" id="_sub_items_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px">' +
      '<div class="modal-box card mob-modal-card" style="background:#fff;border-radius:14px;max-width:960px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden">' +
        '<div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 20px;border-bottom:1.5px solid var(--border);background:#fafafa;cursor:move;user-select:none">' +
          '<div>' +
            '<h3 class="modal-title" style="margin:0;font-size:1.15rem;display:flex;align-items:center;gap:8px">' +
              '<span>📋</span> <span>Позиции прайс-листа: <b>' + escHtml(pl.name) + '</b></span>' +
            '</h3>' +
            '<div style="font-size:.76rem;color:var(--text-3);margin-top:3px">Тариф 1 — ставка до порога (напр. 1–3 порта), Тариф 2 — оптовая ставка свыше порога</div>' +
          '</div>' +
          '<button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById(\'_sub_items_modal_backdrop\'); if(b) b.remove();">✕</button>' +
        '</div>' +

        '<div class="modal-body" style="padding:16px 20px;overflow-y:auto;flex:1;display:flex;flex-direction:column">' +
          // Форма быстрого добавления позиции
          (canEditSub ? (
          '<div class="sub-items-add-form" style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:10px;padding:12px 14px;margin-bottom:14px;display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap">' +
            '<div style="flex:2;min-width:200px">' +
              '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Новая работа / услуга</label>' +
              '<input type="text" id="new_it_name" placeholder="Например: Алмазное бурение d=110мм" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;background:#fff">' +
            '</div>' +
            '<div style="width:70px">' +
              '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Ед.</label>' +
              '<input type="text" id="new_it_unit" value="шт" style="width:100%;padding:8px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:center;background:#fff">' +
            '</div>' +
            '<div style="width:100px">' +
              '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Тариф 1 (₽)</label>' +
              '<input type="number" id="new_it_t1" placeholder="3000" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:right;background:#fff">' +
            '</div>' +
            '<div style="width:100px">' +
              '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Тариф 2 (₽)</label>' +
              '<input type="number" id="new_it_t2" placeholder="2500" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:right;background:#fff">' +
            '</div>' +
            '<div style="width:70px">' +
              '<label style="display:block;font-size:.74rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Порог</label>' +
              '<input type="number" id="new_it_th" value="3" style="width:100%;padding:8px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;text-align:center;background:#fff">' +
            '</div>' +
            '<button type="button" class="btn btn-sm btn-primary" style="padding:8px 14px;font-weight:700;border-radius:6px" onclick="addNewPriceListItem(' + pl.id + ')">+ Добавить позицию</button>' +
          '</div>'
          ) : '') +

          // Скроллируемая таблица
          '<div class="sub-items-table-wrap" style="flex:1;overflow-y:auto;border:1.5px solid var(--border);border-radius:10px;background:#fff">' +
            '<table class="sub-items-table" style="width:100%;border-collapse:collapse;font-size:.82rem">' +
              '<thead><tr style="background:#f8fafc;border-bottom:1.5px solid var(--border);position:sticky;top:0;z-index:2;color:var(--text-3);font-size:.74rem;text-transform:uppercase;letter-spacing:.03em">' +
                '<th style="padding:10px 12px;text-align:left;width:35px">#</th>' +
                '<th style="padding:10px 12px;text-align:left">Наименование работы / услуги</th>' +
                '<th style="padding:10px 12px;text-align:center;width:75px">Ед. изм.</th>' +
                '<th style="padding:10px 12px;text-align:right;width:105px">Тариф 1 (до)</th>' +
                '<th style="padding:10px 12px;text-align:right;width:105px">Тариф 2 (от)</th>' +
                '<th style="padding:10px 12px;text-align:center;width:65px">Порог</th>' +
                '<th style="padding:10px 12px;text-align:right;width:85px">Действия</th>' +
              '</tr></thead>' +
              '<tbody>' +
                rowsHtml +
              '</tbody>' +
            '</table>' +
          '</div>' +

          '<div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center;border-top:1.5px solid var(--border);padding-top:12px;margin-top:12px">' +
            '<div style="font-size:.76rem;color:var(--text-3)">Изменения вступают в силу немедленно для всех связанных смет</div>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 18px;border-radius:8px" onclick="var b=document.getElementById(\'_sub_items_modal_backdrop\'); if(b) b.remove();">Закрыть</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

    var oldB = document.getElementById('_sub_items_modal_backdrop');
    if (oldB) oldB.remove();

    document.body.insertAdjacentHTML('beforeend', modalHtml);

    var bEl = document.getElementById('_sub_items_modal_backdrop');
    var box = bEl ? bEl.querySelector('.modal-box') : null;
    if (box && window.makeWindowDraggableAndMinimizable) {
      window.makeWindowDraggableAndMinimizable(box, {
        title: 'Позиции: ' + (pl.name || 'Прайс'),
        icon: '📋',
        backdrop: bEl,
        onClose: function() { bEl.remove(); }
      });
    }
  };

  window.openSubPriceItemsModal = window.openSubPriceListItemsModal;

  window.saveSubPriceListItem = function(priceListId, itemId) {
    var name = document.getElementById('it_name_' + itemId).value.trim();
    var unit = document.getElementById('it_unit_' + itemId).value.trim();
    var t1 = parseFloat(document.getElementById('it_t1_' + itemId).value) || 0;
    var t2 = parseFloat(document.getElementById('it_t2_' + itemId).value) || t1;
    var th = parseFloat(document.getElementById('it_th_' + itemId).value) || 1;

    api('/subcontract-pricelists/' + priceListId + '/items/' + itemId, {
      method: 'PUT',
      body: JSON.stringify({
        work_name: name,
        unit: unit,
        price_tier_1: t1,
        price_tier_2: t2,
        tier_threshold: th
      })
    }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка: ' + res.error);
        return;
      }
      // Обновляем в локальном стейте
      var pl = (S.subPricelists || []).find(function(x){ return x.id === priceListId; });
      if (pl && pl.items) {
        var it = pl.items.find(function(x){ return x.id === itemId; });
        if (it) {
          it.work_name = name;
          it.unit = unit;
          it.price_tier_1 = t1;
          it.price_tier_2 = t2;
          it.tier_threshold = th;
        }
      }
      if (event && event.target) {
        var btn = event.target;
        var orig = btn.innerHTML;
        btn.innerHTML = '✓';
        setTimeout(function(){ btn.innerHTML = orig; }, 800);
      }
    });
  };

  window.addNewPriceListItem = function(priceListId) {
    var name = document.getElementById('new_it_name').value.trim();
    if (!name) {
      alert('Укажите наименование работы');
      return;
    }
    var unit = document.getElementById('new_it_unit').value.trim() || 'шт';
    var t1 = parseFloat(document.getElementById('new_it_t1').value) || 0;
    var t2 = parseFloat(document.getElementById('new_it_t2').value) || t1;
    var th = parseFloat(document.getElementById('new_it_th').value) || 1;

    api('/subcontract-pricelists/' + priceListId + '/items', {
      method: 'POST',
      body: JSON.stringify({
        work_name: name,
        unit: unit,
        price_tier_1: t1,
        price_tier_2: t2,
        tier_threshold: th
      })
    }).then(function(newItem) {
      if (newItem && newItem.error) {
        alert('Ошибка: ' + newItem.error);
        return;
      }
      var backdrop = document.getElementById('_sub_items_modal_backdrop') || document.getElementById('sub_items_modal_backdrop');
      if (backdrop) backdrop.remove();

      api('/subcontract-pricelists').then(function(list) {
        if (Array.isArray(list)) S.subPricelists = list;
        openSubPriceListItemsModal(priceListId);
      });
    });
  };

  window.deleteSubPriceListItem = async function(priceListId, itemId) {
    if (!await confirmAction('Удалить эту позицию из прайса?')) return;
    api('/subcontract-pricelists/' + priceListId + '/items/' + itemId, {
      method: 'DELETE'
    }).then(function(res) {
      var pl = (S.subPricelists || []).find(function(x){ return x.id === priceListId; });
      if (pl && pl.items) {
        pl.items = pl.items.filter(function(x){ return x.id !== itemId; });
      }
      var backdrop = document.getElementById('_sub_items_modal_backdrop') || document.getElementById('sub_items_modal_backdrop');
      if (backdrop) backdrop.remove();
      openSubPriceListItemsModal(priceListId);
    });
  };

  // ─── 4. УНИВЕРСАЛЬНАЯ ПАНЕЛЬ НАВИГАЦИИ ПО ПРАЙСАМ И ДОГОВОРАМ ───────────────
  window.renderSubcontractWorkspaceNav = function(activeTab) {
    var tabs = [
      { id: 'customer_tariffs', icon: ICONS.warehouse, label: 'Тарифная сетка Заказчиков' },
      { id: 'sub_pricelists',   icon: ICONS.calc,      label: 'Прайсы субподряда (Расход)' },
      { id: 'sub_contracts',    icon: ICONS.contracts, label: 'Договоры субподряда' }
    ];

    var html = '<div class="swipe-carousel-row" style="padding-bottom:10px;margin-bottom:1.25rem;border-bottom:1.5px solid var(--border);">';
    tabs.forEach(function(t) {
      var isActive = (activeTab === t.id);
      var btnStyle = isActive
        ? 'background:var(--primary,#1a73e8);color:#fff;border:none;box-shadow:0 2px 8px rgba(26,115,232,0.3)'
        : 'background:#f8f9fa;color:var(--text);border:1.5px solid var(--border)';
      html += '<button type="button" class="btn btn-sm carousel-card" style="font-weight:700;border-radius:10px;padding:8px 14px;display:inline-flex;align-items:center;gap:7px;cursor:pointer;flex-shrink:0;' + btnStyle + '" onclick="go(\'' + t.id + '\')">' +
        '<span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px">' + t.icon + '</span> ' +
        '<span>' + escHtml(t.label) + '</span>' +
      '</button>';
    });

    html += '<button type="button" class="btn btn-sm btn-ghost carousel-card" style="font-weight:600;border-radius:10px;padding:8px 14px;border:1.5px solid var(--border);display:inline-flex;align-items:center;gap:6px;flex-shrink:0;margin-left:auto" onclick="S.contractorActiveTab=\'own\';go(\'contractors\')">' +
      '<span style="display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px">' + ICONS.contractors + '</span> Собственные юрлица группы' +
    '</button>';
    html += '</div>';

    return html;
  };

  // ─── 5. СТРАНИЦА: «ПРАЙСЫ ЗАКАЗЧИКОВ — СБЕРБАНК 2026 (ВХОД)» ────────────────
  function renderCustomerTariffsRowsHtml(tariffs, curRegion, curCategory, q) {
    var filtered = (tariffs || []).filter(function(t) {
      if (curCategory !== 'all' && t.work_category !== curCategory) return false;
      if (q) {
        var match = (t.work_name && t.work_name.toLowerCase().includes(q)) ||
                    (t.work_name_norm && t.work_name_norm.toLowerCase().includes(q)) ||
                    (t.work_code && t.work_code.toLowerCase().includes(q)) ||
                    (t.location_name && t.location_name.toLowerCase().includes(q)) ||
                    (t.work_category && t.work_category.toLowerCase().includes(q)) ||
                    (t.contract_agreement_number && t.contract_agreement_number.toLowerCase().includes(q)) ||
                    (t.agreement_id_norm && t.agreement_id_norm.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });

    var rowsHtml = filtered.map(function(t, idx) {
      var p = Number(t.price || 0);
      var recSub = Number(t.recommended_subcontract_price || (p * 0.38));
      var margin = p > 0 ? Math.round(((p - recSub) / p) * 100) : 60;
      var isRemote = t.is_remote_location;

      var badgeCat = '<span class="badge" style="background:#e8f0fe;color:#1a73e8;font-size:.7rem;padding:2px 8px;border-radius:4px">' + escHtml(t.work_category || 'СМР') + '</span>';
      if (isRemote) {
        badgeCat = '<span class="badge" style="background:#fef7e0;color:#b06000;font-size:.7rem;padding:2px 8px;border-radius:4px">🚗 Удаленный НП</span>';
      }

      var tierBadge = '<span class="badge" style="background:#f1f3f4;color:var(--text);font-size:.7rem;padding:2px 6px;border-radius:4px">' + escHtml(t.tier_range || '—') + '</span>';
      var codeBadge = t.work_code
        ? '<span class="badge" style="background:#eef2ff;color:#3730a3;font-family:monospace;font-size:.69rem;padding:2px 6px;border-radius:4px">' + escHtml(t.work_code) + '</span>'
        : '';

      return '<tr style="border-bottom:1px solid var(--border);transition:background .1s" onmouseover="this.style.background=\'#f8f9fa\'" onmouseout="this.style.background=\'transparent\'">' +
        '<td style="padding:10px 12px;font-size:.82rem;color:var(--text-3);text-align:center">' + (idx + 1) + '</td>' +
        '<td style="padding:10px 12px">' +
          '<div style="font-weight:700;font-size:.88rem;color:var(--text)">' + escHtml(t.work_name) + '</div>' +
          (t.location_name ? '<div style="font-size:.76rem;color:var(--text-3);margin-top:2px">📍 ' + escHtml(t.location_name) + '</div>' : '') +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">' + badgeCat + ' ' + tierBadge + ' ' + codeBadge + '</div>' +
        '</td>' +
        '<td style="padding:10px 12px;text-align:center;font-size:.84rem;font-weight:600">' + escHtml(t.unit || 'порт') + '</td>' +
        '<td style="padding:10px 12px;text-align:right">' +
          '<div style="font-weight:800;font-size:.95rem;color:#137333">' + formatMoney(p) + '</div>' +
          '<div style="font-size:.72rem;color:var(--text-3)">Тариф Заказчика (Вход)</div>' +
        '</td>' +
        '<td style="padding:10px 12px;text-align:right">' +
          '<div style="font-weight:700;font-size:.9rem;color:#c5221f">' + formatMoney(recSub) + '</div>' +
          '<div style="font-size:.72rem;color:var(--text-3)">Расход субподряда (~' + margin + '% маржа)</div>' +
        '</td>' +
        '<td style="padding:10px 12px;text-align:center">' +
          '<button type="button" class="btn btn-xs btn-ghost" style="border:1px solid var(--border);border-radius:6px;font-weight:600;font-size:.76rem;padding:4px 8px" onclick="openGenerateSubPriceFromSberModal(\'' + escHtml(curRegion) + '\')">✨ В прайс</button>' +
        '</td>' +
      '</tr>';
    }).join('');

    if (!rowsHtml) {
      if (S._customerTariffRegionsLoaded && (!S.customerTariffRegions || !S.customerTariffRegions.length)) {
        return '<tr><td colspan="6" style="padding:40px;text-align:center;color:var(--text-3)">Тарифная сетка Заказчика ещё не загружена в систему.</td></tr>';
      }
      if (S._customerTariffDataLoadingFor === curRegion || S._customerTariffRegionsLoading) {
        return '<tr><td colspan="6" style="padding:40px;text-align:center;color:var(--text-3)">Загрузка тарифов…</td></tr>';
      }
      return '<tr><td colspan="6" style="padding:40px;text-align:center;color:var(--text-3)">Позиций по заданному фильтру не найдено</td></tr>';
    }
    return rowsHtml;
  }

  var _tariffSearchTimer = null;
  window._filterCustomerTariffsTable = function(val) {
    S.tariffSearch = val || '';
    clearTimeout(_tariffSearchTimer);
    _tariffSearchTimer = setTimeout(function() {
      var tbody = document.getElementById('_customer_tariffs_tbody');
      if (!tbody) return;
      var regions = S.customerTariffRegions || [];
      var curRegion = S.selectedTariffRegion || (regions[0] ? regions[0].region : '');
      var curCategory = S.selectedTariffCategory || 'all';
      var q = String(S.tariffSearch || '').trim().toLowerCase();
      tbody.innerHTML = renderCustomerTariffsRowsHtml(S.customerTariffData || [], curRegion, curCategory, q);
    }, 120);
  };

  if (!window._customerTariffsUploadBound) {
    window._customerTariffsUploadBound = true;
    document.addEventListener('click', function(ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('#_btn_upload_customer_tariffs_xlsx') : null;
      if (!btn) return;
      var inp = document.getElementById('_input_upload_customer_tariffs_xlsx');
      if (inp) {
        inp.value = '';
        inp.click();
      }
    });
    document.addEventListener('change', function(ev) {
      var inp = ev.target;
      if (!inp || inp.id !== '_input_upload_customer_tariffs_xlsx') return;
      var file = inp.files && inp.files[0];
      if (!file) return;
      var btn = document.getElementById('_btn_upload_customer_tariffs_xlsx');
      var origText = btn ? btn.textContent : '📥 Загрузить прайс (.xlsx)';
      if (btn) {
        btn.disabled = true;
        btn.textContent = '⏳ Загрузка прайса...';
      }
      var fd = new FormData();
      fd.append('file', file);
      api('/customer-tariffs/import-xlsx', { method: 'POST', body: fd })
        .then(function(res) {
          if (btn) {
            btn.disabled = false;
            btn.textContent = origText;
          }
          if (res && res.error) {
            if (typeof showToast === 'function') showToast('Ошибка: ' + res.error, 'error');
            else alert('Ошибка: ' + res.error);
            return;
          }
          S._customerTariffRegionsLoaded = false;
          S._customerTariffRegionsLoading = false;
          S._customerTariffDataLoadedFor = null;
          S._customerTariffDataLoadingFor = null;
          S.customerTariffRegions = [];
          S.customerTariffData = [];
          S.selectedTariffRegion = '';
          var msg = 'Загружена сетка: ' + (res.regionsCount || 0) + ' рег., ' + (res.totalInserted || 0) + ' позиций';
          if (typeof showToast === 'function') showToast(msg, 'success');
          else alert(msg);
          renderApp();
        })
        .catch(function(err) {
          if (btn) {
            btn.disabled = false;
            btn.textContent = origText;
          }
          var errMsg = (err && err.message) ? err.message : 'Ошибка загрузки файла';
          if (typeof showToast === 'function') showToast(errMsg, 'error');
          else alert(errMsg);
        });
    });
  }

  window.pageCustomerTariffs = function() {
    var regions = S.customerTariffRegions || [];
    var curRegion = S.selectedTariffRegion || (regions[0] ? regions[0].region : '');
    var curCategory = S.selectedTariffCategory || 'all';
    var q = String(S.tariffSearch || '').trim().toLowerCase();

    // Ленивая загрузка регионов: строго один раз (без цикла при пустом [])
    if (!S._customerTariffRegionsLoaded && !S._customerTariffRegionsLoading) {
      S._customerTariffRegionsLoading = true;
      api('/customer-tariffs/regions').then(function(res) {
        S._customerTariffRegionsLoading = false;
        S._customerTariffRegionsLoaded = true;
        if (Array.isArray(res)) {
          S.customerTariffRegions = res;
          if (res.length > 0 && !S.selectedTariffRegion) {
            S.selectedTariffRegion = res[0].region;
          }
        }
        renderApp();
      }).catch(function() {
        S._customerTariffRegionsLoading = false;
        S._customerTariffRegionsLoaded = true;
        renderApp();
      });
    }

    // Ленивая загрузка тарифов для текущего региона (только когда регионы действительно есть)
    if (regions.length > 0 && curRegion && S._customerTariffDataLoadedFor !== curRegion && S._customerTariffDataLoadingFor !== curRegion) {
      S._customerTariffDataLoadingFor = curRegion;
      api('/customer-tariffs?region=' + encodeURIComponent(curRegion) + '&limit=500').then(function(res) {
        S._customerTariffDataLoadingFor = null;
        S._customerTariffDataLoadedFor = curRegion;
        S.customerTariffData = (res && Array.isArray(res.rows)) ? res.rows : [];
        S.customerTariffDataRegion = curRegion;
        renderApp();
      }).catch(function() {
        S._customerTariffDataLoadingFor = null;
        S._customerTariffDataLoadedFor = curRegion;
        S.customerTariffData = [];
        S.customerTariffDataRegion = curRegion;
        renderApp();
      });
    }

    var tariffs = (curRegion && S.customerTariffDataRegion === curRegion && S.customerTariffData) ? S.customerTariffData : [];

    // Метаданные текущего региона
    var regInfo = regions.find(function(r){ return r.region === curRegion; }) || {};
    var contractNum = regInfo.contract_agreement_number || (regions.length ? 'ГК-СБЕР-2026' : '—');
    var totalRegionItems = tariffs.length;
    var remoteCount = tariffs.filter(function(t){ return t.is_remote_location; }).length;
    var basePortItem = tariffs.find(function(t){ return t.work_category === 'СКС' && t.tier_range === 'до 48'; });
    var basePortPrice = basePortItem ? Number(basePortItem.price) : 0;
    var totalAllRegions = regions.reduce(function(acc, r) { return acc + (Number(r.total_items) || 0); }, 0);

    // Категории для фильтра
    var categories = [
      { id: 'all', label: 'Все позиции' },
      { id: 'СКС', label: 'СКС (порты 5е)' },
      { id: 'Оптика', label: 'Оптика (OS2/OM3)' },
      { id: 'Шкафы', label: 'Шкафы 42U/32U' },
      { id: 'Патч-панели и аксессуары', label: 'Патч-панели и органайзеры' },
      { id: 'Демонтаж и реконструкция', label: 'Демонтаж и перенос' },
      { id: 'Логистика (расстояние)', label: 'Логистика (км)' },
      { id: 'Логистика (удаленные НП)', label: 'Удаленные НП (фикс)' },
      { id: 'Монтаж из давальческих ТМЦ', label: 'Давальческие ТМЦ' }
    ];

    var regOptions = regions.length
      ? regions.map(function(r) {
          return '<option value="' + escHtml(r.region) + '" ' + (curRegion === r.region ? 'selected' : '') + '>' +
            escHtml(r.region) + (r.contract_agreement_number ? ' (' + escHtml(r.contract_agreement_number) + ')' : '') +
          '</option>';
        }).join('')
      : '<option value="">Нет загруженных регионов</option>';

    var catButtons = categories.map(function(c) {
      var active = (curCategory === c.id);
      var st = active
        ? 'background:var(--primary,#1a73e8);color:#fff;font-weight:700'
        : 'background:#f1f3f4;color:var(--text);font-weight:600';
      return '<button type="button" class="btn btn-xs" style="border-radius:8px;padding:6px 12px;border:none;' + st + '" onclick="S.selectedTariffCategory=\'' + c.id + '\';renderApp()">' + escHtml(c.label) + '</button>';
    }).join('');

    var tableRows = renderCustomerTariffsRowsHtml(tariffs, curRegion, curCategory, q);

    return '<div style="padding:0 0 2rem 0; margin-bottom:1.25rem">' +
      // Навигационные вкладки
      window.renderSubcontractWorkspaceNav('customer_tariffs') +

      // Заголовок страницы
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:14px;margin-bottom:1.5rem">' +
        '<div>' +
          '<h1 class="page-title" style="margin:0;display:flex;align-items:center;gap:10px;font-size:1.45rem;font-weight:800">' +
            '<span style="display:inline-flex;align-items:center;gap:8px">' + uiIcon('warehouse', 'se-ic-lg') + ' Прайсы Заказчиков: Генеральная тарифная сетка</span>' +
          '</h1>' +
          '<div style="font-size:.84rem;color:var(--text-3);margin-top:4px">' +
            'Утвержденная сетка тарифов по регионам РФ (' + regions.length + '): эталон входного аудита смет, исключающий занижение расценок заказчиком' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">' +
          (!isWorkerRole(S.user && S.user.role) && (typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit'))
            ? '<input type="file" id="_input_upload_customer_tariffs_xlsx" accept=".xlsx,.xls" style="display:none">' +
              '<button type="button" id="_btn_upload_customer_tariffs_xlsx" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px;font-weight:700">📥 Загрузить прайс (.xlsx)</button>'
            : '') +
          '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px;font-weight:600;display:inline-flex;align-items:center;gap:6px" onclick="openQuickAuditModal()"><span class="btn-svg-icon" style="margin-right:0">' + ICONS.search + '</span> Экспресс-аудит цены</button>' +
          ((typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('subcontracts_dir_edit'))
            ? '<button type="button" class="btn btn-sm btn-primary" style="padding:8px 18px;font-weight:700;border-radius:8px" onclick="openGenerateSubPriceFromSberModal(\'' + escHtml(curRegion) + '\')">✨ Сформировать прайс субподряда</button>'
            : '') +
        '</div>' +
      '</div>' +

      // Сводные KPI-карточки региона
      '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(210px, 1fr));gap:14px;margin-bottom:1.5rem">' +
        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase">Текущий регион</div>' +
          '<div style="font-size:1.4rem;font-weight:800;color:var(--text);margin-top:6px">' + escHtml(curRegion || '—') + '</div>' +
          '<div style="font-size:.75rem;color:var(--text-3);margin-top:4px">Контракт: <b>' + escHtml(contractNum) + '</b></div>' +
        '</div>' +

        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase">Базовый порт СКС (до 48)</div>' +
          '<div style="font-size:1.4rem;font-weight:800;color:#137333;margin-top:6px">' + (basePortPrice > 0 ? formatMoney(basePortPrice) : '—') + '</div>' +
          '<div style="font-size:.75rem;color:var(--text-3);margin-top:4px">Официальный тариф банка за 1 порт</div>' +
        '</div>' +

        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase">Удаленные НП региона</div>' +
          '<div style="font-size:1.4rem;font-weight:800;color:#b06000;margin-top:6px">' + remoteCount + ' пунктов</div>' +
          '<div style="font-size:.75rem;color:var(--text-3);margin-top:4px">Фиксированная ставка выезда</div>' +
        '</div>' +

        '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
          '<div style="font-size:.74rem;color:var(--text-3);font-weight:700;text-transform:uppercase">Всего позиций в сетке</div>' +
          '<div style="font-size:1.4rem;font-weight:800;color:var(--text);margin-top:6px">' + totalRegionItems + ' позиций</div>' +
          '<div style="font-size:.75rem;color:var(--text-3);margin-top:4px">Всего по РФ: <b>' + totalAllRegions.toLocaleString('ru-RU') + '</b> (' + regions.length + ' рег.)</div>' +
        '</div>' +
      '</div>' +

      // Фильтры и селектор региона
      '<div class="card" style="padding:16px 20px;border-radius:12px;border:1.5px solid var(--border);background:#fff;margin-bottom:1.5rem">' +
        '<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px">' +
          '<div style="min-width:260px">' +
            '<label for="_customer_tariff_region_sel" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-3);margin-bottom:4px">ВЫБОР РЕГИОНА ТАРИФА (' + regions.length + '):</label>' +
            '<select id="_customer_tariff_region_sel" class="select" style="width:100%" onchange="S.selectedTariffRegion=this.value;S._customerTariffDataLoadedFor=null;renderApp()">' +
              regOptions +
            '</select>' +
          '</div>' +
          '<div style="flex:1;min-width:240px">' +
            '<label for="_customer_tariff_search_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-3);margin-bottom:4px">ПОИСК ПО РАБОТАМ И НАСЕЛЕННЫМ ПУНКТАМ:</label>' +
            '<input id="_customer_tariff_search_inp" type="text" class="form-control" placeholder="Например: порт 5е, 42U, Нарьян-Мар, Стрежевой..." value="' + escHtml(S.tariffSearch || '') + '" oninput="window._filterCustomerTariffsTable(this.value)" style="width:100%;font-size:.9rem;border-radius:8px">' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid #f1f3f4">' +
          '<span style="font-size:.78rem;font-weight:700;color:var(--text-3);margin-right:4px">Категория:</span>' +
          catButtons +
        '</div>' +
      '</div>' +

      // Таблица тарифов
      '<div class="card" style="padding:0;border-radius:12px;border:1.5px solid var(--border);background:#fff;overflow:hidden;box-shadow:0 2px 8px rgba(0,0,0,0.03)">' +
        '<div style="overflow-x:auto">' +
          '<table style="width:100%;border-collapse:collapse;text-align:left">' +
            '<thead>' +
              '<tr style="background:#f8f9fa;border-bottom:1.5px solid var(--border)">' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3);width:40px;text-align:center">№</th>' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3)">НАИМЕНОВАНИЕ РАБОТ / НАСЕЛЕННЫЙ ПУНКТ</th>' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3);width:80px;text-align:center">ЕД. ИЗМ.</th>' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3);width:160px;text-align:right">ТАРИФ ЗАКАЗЧИКА (ВХОД)</th>' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3);width:180px;text-align:right">РАСХОД СУБПОДРЯДА</th>' +
                '<th style="padding:12px;font-size:.76rem;font-weight:700;color:var(--text-3);width:100px;text-align:center">ДЕЙСТВИЕ</th>' +
              '</tr>' +
            '</thead>' +
            '<tbody id="_customer_tariffs_tbody">' +
              tableRows +
            '</tbody>' +
          '</table>' +
        '</div>' +
      '</div>' +
    '</div>';
  };

  // ─── 6. МОДАЛЬНОЕ ОКНО: ГЕНЕРАЦИЯ ПРАЙСА СУБПОДРЯДА ИЗ СЕТКИ СБЕРА ──────────
  window.openGenerateSubPriceFromSberModal = function(defaultRegion) {
    var regions = S.customerTariffRegions || [];
    var reg = defaultRegion || S.selectedTariffRegion || (regions[0] ? regions[0].region : 'Чита');

    var regOpts = regions.map(function(r) {
      return '<option value="' + escHtml(r.region) + '" ' + (reg === r.region ? 'selected' : '') + '>' + escHtml(r.region) + '</option>';
    }).join('');

    var subContractors = (S.contractors || []).filter(function(c) {
      return c && c.type !== 'customer' && !String(c.inn || '').startsWith('CUST-');
    });

    var contractorOpts = '<option value="">-- Базовый (общесистемный для региона) --</option>' +
      subContractors.map(function(c) {
        return '<option value="' + c.id + '">👤 ' + escHtml(c.name_short) + ' (ИНН ' + (c.inn || '—') + ')</option>';
      }).join('');

    var modalId = '_sub_gen_price_modal';
    var old = document.getElementById(modalId);
    if (old) old.remove();

    var backdrop = document.createElement('div');
    backdrop.id = modalId;
    backdrop.className = 'modal-backdrop';
    backdrop.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px';

    var box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:14px;max-width:540px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,0.2);overflow:hidden;animation:slideDown 0.15s ease';

    box.innerHTML = '<div style="padding:16px 20px;border-bottom:1.5px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
        '<div style="font-weight:800;font-size:1.15rem;display:flex;align-items:center;gap:8px"><span>✨ Сформировать прайс субподряда</span></div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()" style="font-size:1.2rem;line-height:1;border:none">✕</button>' +
      '</div>' +
      '<div style="padding:20px">' +
        '<div style="margin-bottom:14px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:6px">РЕГИОН ТАРИФНОЙ СЕТКИ:</label>' +
          '<select id="_gen_sub_region" class="form-control" style="width:100%;font-weight:700">' + regOpts + '</select>' +
        '</div>' +
        '<div style="margin-bottom:14px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:6px">ЦЕЛЕВАЯ МАРЖА КОМПАНИИ (%):</label>' +
          '<div style="display:flex;align-items:center;gap:12px">' +
            '<input type="range" id="_gen_sub_margin_slider" min="30" max="80" value="60" style="flex:1" oninput="document.getElementById(\'_gen_sub_margin_val\').value=this.value">' +
            '<input type="number" id="_gen_sub_margin_val" class="form-control" value="60" min="20" max="85" style="width:80px;text-align:center;font-weight:800" oninput="document.getElementById(\'_gen_sub_margin_slider\').value=this.value">' +
            '<span style="font-weight:700">%</span>' +
          '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:4px">Ставка субподрядчику составит <b>40%</b> от официального контракта Заказчика.</div>' +
        '</div>' +
        '<div style="margin-bottom:14px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:6px">ПРИВЯЗКА (ПО УМОЛЧАНИЮ ИЛИ ПОДРЯДЧИК):</label>' +
          '<select id="_gen_sub_contractor" class="form-control" style="width:100%">' + contractorOpts + '</select>' +
        '</div>' +
        '<div style="margin-bottom:20px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:6px">НАЗВАНИЕ СОЗДАВАЕМОГО ПРАЙС-ЛИСТА:</label>' +
          '<input type="text" id="_gen_sub_name" class="form-control" style="width:100%" placeholder="Например: Базовый прайс субподряда 2026 (Сибирь)">' +
        '</div>' +
        '<div style="display:flex;gap:10px;justify-content:flex-end">' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">Отмена</button>' +
          '<button type="button" class="btn btn-sm btn-primary" style="font-weight:700;padding:8px 20px" onclick="submitGenerateSubPrice(\'' + modalId + '\')">🚀 Сформировать прайс</button>' +
        '</div>' +
      '</div>';

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
  };

  window.submitGenerateSubPrice = function(modalId) {
    var regEl = document.getElementById('_gen_sub_region');
    var marginEl = document.getElementById('_gen_sub_margin_val');
    var cEl = document.getElementById('_gen_sub_contractor');
    var nameEl = document.getElementById('_gen_sub_name');

    var region = regEl ? regEl.value : '';
    var margin = marginEl ? parseInt(marginEl.value, 10) : 60;
    var cId = cEl && cEl.value ? parseInt(cEl.value, 10) : null;
    var name = nameEl && nameEl.value ? nameEl.value.trim() : ('Прайс субподряда 2026 (' + region + ') — маржа ' + margin + '%');

    api('/customer-tariffs/generate-subcontract-price', {
      method: 'POST',
      body: JSON.stringify({
        region: region,
        marginPercent: margin,
        contractorId: cId,
        name: name,
        isDefault: !cId
      })
    }).then(function(res) {
      if (res && res.error) {
        alert('Ошибка: ' + res.error);
        return;
      }
      var m = document.getElementById(modalId);
      if (m) m.remove();

      // Обновляем список прайсов субподряда
      api('/subcontract-pricelists').then(function(list) {
        if (Array.isArray(list)) S.subPricelists = list;
        alert('✅ Успешно! Создан прайс субподряда "' + name + '" (' + (res.itemsCount || 0) + ' позиций)');
        go('sub_pricelists');
      });
    }).catch(function(err) {
      alert('Ошибка формирования прайса: ' + err.message);
    });
  };

  // ─── 7. МОДАЛЬНОЕ ОКНО: АУДИТ СМЕТЫ ЗАЯВКИ ПО СЕТКЕ СБЕРА 2026 ───────────────
  window.openTaskAuditModal = function(taskId) {
    var modalId = '_task_audit_modal';
    var old = document.getElementById(modalId);
    if (old) old.remove();

    var backdrop = document.createElement('div');
    backdrop.id = modalId;
    backdrop.className = 'modal-backdrop';
    backdrop.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px';

    var box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:14px;max-width:580px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,0.2);overflow:hidden;animation:slideDown 0.15s ease';

    box.innerHTML = '<div style="padding:16px 20px;border-bottom:1.5px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
        '<div style="font-weight:800;font-size:1.15rem;display:flex;align-items:center;gap:8px"><span>🏛️ Входной аудит цены по тарифной сетке</span></div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()" style="font-size:1.2rem;line-height:1;border:none">✕</button>' +
      '</div>' +
      '<div id="_task_audit_content" style="padding:24px;text-align:center;color:var(--text-3)">Загрузка аудита тарифов...</div>';

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);

    api('/customer-tariffs/audit-task/' + encodeURIComponent(taskId)).then(function(res) {
      var contentEl = document.getElementById('_task_audit_content');
      if (!contentEl) return;

      if (res && res.error) {
        contentEl.innerHTML = '<div style="color:#c5221f;font-weight:700">Ошибка: ' + escHtml(res.error) + '</div>';
        return;
      }

      var isUnder = res.status === 'underpriced';
      var isMatch = res.status === 'match';
      var isOver = res.status === 'overpriced';

      var statusColor = isMatch ? '#137333' : (isUnder ? '#c5221f' : '#1a73e8');
      var statusBg = isMatch ? '#e6f4ea' : (isUnder ? '#fce8e6' : '#e8f0fe');
      var resolvedLabel = res.resolved_by === 'agreement_id' && res.agreement_id_norm
        ? (' (по № прил. ' + escHtml(res.agreement_id_norm) + ')')
        : '';

      var linesHtml = '';
      if (Array.isArray(res.line_items) && res.line_items.length > 0) {
        linesHtml = res.line_items.map(function(li) {
          var codePill = li.work_code
            ? '<span style="font-family:monospace;background:#eef2ff;color:#3730a3;padding:1px 5px;border-radius:4px;font-size:.72rem;margin-right:4px">' + escHtml(li.work_code) + '</span>'
            : '';
          if (li.matched) {
            return '<div style="padding:4px 0;border-bottom:1px dashed #eef1f5">' +
              codePill + '<b>' + escHtml(li.tariff_work_name || li.raw_title) + '</b> — ' +
              li.qty + ' ' + escHtml(li.unit || 'шт') + ' × ' + formatMoney(li.unit_price) +
              ' = <b>' + formatMoney(li.line_total) + '</b></div>';
          }
          return '<div style="padding:4px 0;border-bottom:1px dashed #eef1f5;color:#b06000">' +
            codePill + '⚠️ Не сопоставлено: ' + escHtml(li.raw_title) + ' (' + li.qty + ')</div>';
        }).join('');
      } else {
        linesHtml = '<div>• <b>СМР:</b> ' + escHtml(res.smr.work_name) + ' (' + res.smr.ports + ' порт.) = <b>' + formatMoney(res.smr.expected) + '</b> (' + formatMoney(res.smr.unit_price) + '/порт)</div>';
      }

      contentEl.innerHTML = '<div style="text-align:left">' +
        // Статус бейдж
        '<div style="background:' + statusBg + ';border:1.5px solid ' + statusColor + ';border-radius:10px;padding:12px 16px;margin-bottom:16px">' +
          '<div style="font-size:1.1rem;font-weight:800;color:' + statusColor + ';display:flex;align-items:center;gap:8px">' +
            escHtml(res.label) +
          '</div>' +
          '<div style="font-size:.84rem;color:var(--text);margin-top:6px;line-height:1.4">' +
            escHtml(res.message) +
          '</div>' +
        '</div>' +

        // Сравнительная таблица
        '<div style="background:#f8f9fa;border-radius:10px;border:1px solid var(--border);padding:14px;margin-bottom:16px">' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.85rem">' +
            '<span style="color:var(--text-3)">Заявка:</span>' +
            '<span style="font-weight:800">' + escHtml(taskId) + '</span>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.85rem">' +
            '<span style="color:var(--text-3)">Регион тарифа:</span>' +
            '<span style="font-weight:700">' + escHtml(res.sber_region || '—') + resolvedLabel + '</span>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.85rem">' +
            '<span style="color:var(--text-3)">Номер контракта:</span>' +
            '<span style="font-weight:700;color:#1a73e8">' + escHtml(res.contract_agreement_number || '—') + '</span>' +
          '</div>' +
          '<div style="border-top:1px dashed var(--border);margin:8px 0"></div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.88rem">' +
            '<span style="color:var(--text-3)">Фактическая сумма в заявке:</span>' +
            '<span style="font-weight:800;font-size:1.05rem">' + formatMoney(res.actual_amount) + '</span>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.88rem">' +
            '<span style="color:var(--text-3)">Расчет по тарифу контракта:</span>' +
            '<span style="font-weight:800;font-size:1.05rem;color:#137333">' + formatMoney(res.expected_total) + '</span>' +
          '</div>' +
          '<div style="display:flex;justify-content:space-between;padding:4px 0;font-size:.88rem">' +
            '<span style="color:var(--text-3)">Разница (отклонение):</span>' +
            '<span style="font-weight:800;color:' + statusColor + '">' + (res.diff > 0 ? '+' : '') + formatMoneyNum(res.diff) + ' ₽ (' + (res.diff_percent > 0 ? '+' : '') + res.diff_percent + '%)</span>' +
          '</div>' +
        '</div>' +

        // Детализация работ и дороги
        '<div style="font-size:.8rem;color:var(--text-3);margin-bottom:6px;font-weight:700">ДЕТАЛИЗАЦИЯ ПО ТАРИФУ:</div>' +
        '<div style="font-size:.82rem;line-height:1.5;background:#fff;border:1px solid var(--border);border-radius:8px;padding:10px;max-height:220px;overflow-y:auto">' +
          linesHtml +
          '<div style="padding-top:4px">• <b>Логистика:</b> ' + (res.road.type === 'remote_fixed' ? ('Удаленный НП (' + escHtml(res.road.location || '') + ') = <b>' + formatMoney(res.road.price) + '</b>') : (res.road.price > 0 ? ('Выезд (' + escHtml(res.road.tier || '') + ') = <b>' + formatMoney(res.road.price) + '</b>') : 'В пределах адм. центра (0 ₽)')) + '</div>' +
        '</div>' +

        '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:20px">' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="go(\'customer_tariffs\');document.getElementById(\'' + modalId + '\').remove()">🏛️ Вся сетка тарифов →</button>' +
          '<button type="button" class="btn btn-sm btn-primary" onclick="document.getElementById(\'' + modalId + '\').remove()">Понятно</button>' +
        '</div>' +
      '</div>';
    }).catch(function(err) {
      var contentEl = document.getElementById('_task_audit_content');
      if (contentEl) contentEl.innerHTML = '<div style="color:#c5221f">Ошибка связи с сервером: ' + escHtml(err.message) + '</div>';
    });
  };

  window.openQuickAuditModal = function() {
    var regions = S.customerTariffRegions || [];
    var regOpts = regions.map(function(r) {
      return '<option value="' + escHtml(r.region) + '">' + escHtml(r.region) + '</option>';
    }).join('');

    var modalId = '_quick_audit_modal';
    var old = document.getElementById(modalId);
    if (old) old.remove();

    var backdrop = document.createElement('div');
    backdrop.id = modalId;
    backdrop.className = 'modal-backdrop';
    backdrop.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:9999;padding:20px';

    var box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:14px;max-width:540px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,0.2);overflow:hidden;animation:slideDown 0.15s ease';

    box.innerHTML = '<div style="padding:16px 20px;border-bottom:1.5px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
        '<div style="font-weight:800;font-size:1.15rem;display:flex;align-items:center;gap:8px"><span>🔍 Экспресс-аудит цены объекта</span></div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()" style="font-size:1.2rem;line-height:1;border:none">✕</button>' +
      '</div>' +
      '<div style="padding:20px">' +
        '<div style="margin-bottom:12px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:4px">РЕГИОН:</label>' +
          '<select id="_qa_region" class="form-control" style="width:100%;font-weight:700">' + regOpts + '</select>' +
        '</div>' +
        '<div style="margin-bottom:12px">' +
          '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:4px">АДРЕС ИЛИ НАСЕЛЕННЫЙ ПУНКТ:</label>' +
          '<input type="text" id="_qa_address" class="form-control" placeholder="Например: пгт Чара или г. Чита ул. Ленина 1" style="width:100%">' +
        '</div>' +
        '<div style="display:flex;gap:12px;margin-bottom:12px">' +
          '<div style="flex:1">' +
            '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:4px">ПОРТОВ СКС:</label>' +
            '<input type="number" id="_qa_ports" class="form-control" value="1" min="1" style="width:100%;font-weight:700">' +
          '</div>' +
          '<div style="flex:1">' +
            '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:4px">РАССТОЯНИЕ (КМ):</label>' +
            '<input type="number" id="_qa_km" class="form-control" value="0" min="0" style="width:100%">' +
          '</div>' +
          '<div style="flex:1.5">' +
            '<label style="display:block;font-size:.8rem;font-weight:700;color:var(--text-3);margin-bottom:4px">СУММА В СМЕТЕ (₽):</label>' +
            '<input type="number" id="_qa_amount" class="form-control" placeholder="14962.50" style="width:100%;font-weight:800;color:#137333">' +
          '</div>' +
        '</div>' +
        '<div id="_qa_result" style="display:none;margin-top:14px;border-radius:10px;padding:12px;font-size:.88rem"></div>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:20px">' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">Закрыть</button>' +
          '<button type="button" class="btn btn-sm btn-primary" onclick="submitQuickAudit()">🔍 Сверить с тарифом Заказчика</button>' +
        '</div>' +
      '</div>';

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
  };

  window.submitQuickAudit = function() {
    var reg = document.getElementById('_qa_region').value;
    var addr = document.getElementById('_qa_address').value;
    var ports = parseInt(document.getElementById('_qa_ports').value, 10) || 1;
    var km = parseFloat(document.getElementById('_qa_km').value) || 0;
    var amt = parseFloat(document.getElementById('_qa_amount').value) || 0;

    api('/customer-tariffs/audit', {
      method: 'POST',
      body: JSON.stringify({
        region: reg,
        address: addr,
        workType: 'СКС',
        portsCount: ports,
        amount: amt,
        distanceKm: km
      })
    }).then(function(res) {
      var rEl = document.getElementById('_qa_result');
      if (!rEl) return;
      rEl.style.display = 'block';

      var isMatch = res.status === 'match';
      var isUnder = res.status === 'underpriced';
      rEl.style.background = isMatch ? '#e6f4ea' : (isUnder ? '#fce8e6' : '#e8f0fe');
      rEl.style.border = '1.5px solid ' + (isMatch ? '#137333' : (isUnder ? '#c5221f' : '#1a73e8'));
      rEl.style.color = isMatch ? '#137333' : (isUnder ? '#c5221f' : '#1a73e8');

      rEl.innerHTML = '<div style="font-weight:800;font-size:1rem;margin-bottom:4px">' + escHtml(res.label) + '</div>' +
        '<div style="color:var(--text);font-size:.84rem;margin-bottom:8px">' + escHtml(res.message) + '</div>' +
        '<div style="font-size:.82rem;color:var(--text-3)">Контракт: <b>' + escHtml(res.contract_agreement_number || '—') + '</b> | Ожидалось: <b>' + formatMoney(res.expected_total) + '</b> | Разница: <b>' + formatMoneyNum(res.diff) + ' ₽</b></div>';
    });
  };


  // ─── 8. БЫСТРЫЙ БЕЙДЖ АУДИТА ТАРИФА ДЛЯ ТАБЛИЦЫ ЗАЯВОК ─────────────────────
    window.normalizeSberRegion = function(rawRegion, rawAddress) {
    var str = (String(rawRegion || '') + ' ' + String(rawAddress || '')).toLowerCase();
    if (str.includes('чита') || str.includes('забайкал')) return 'Чита';
    if (str.includes('бурят') || str.includes('улан-уд')) return 'Улан-Удэ';
    if (str.includes('томск')) return 'Томск';
    if (str.includes('ижевск') || str.includes('удмурт')) return 'Ижевск';
    if (str.includes('волог') || str.includes('череповец')) return 'Вологда';
    if (str.includes('курск')) return 'Курск';
    if (str.includes('липецк')) return 'Липецк';
    if (str.includes('анадыр') || str.includes('чукот')) return 'Анадырь';
    if (str.includes('барнаул') || str.includes('алтайский край')) return 'Барнаул';
    if (str.includes('смоленск')) return 'Смоленск';
    if (str.includes('архангельск') || str.includes('северодвинск')) return 'Архангельск';
    if (str.includes('сургут') || str.includes('ханты') || str.includes('хмао') || str.includes('югр')) return 'Ханты-Мансийск Сургут';
    if (str.includes('салехард') || str.includes('уренгой') || str.includes('янао') || str.includes('надым')) return 'Н Уренгой Салехард';
    if (str.includes('орел') || str.includes('орёл')) return 'Орел';
    if (str.includes('горно-алтайск') || str.includes('республика алтай')) return 'Горно-Алтайск';
    if (str.includes('калуг')) return 'Калуга';
    if (str.includes('омск')) return 'Омск';
    if (str.includes('курган')) return 'Курган';
    if (str.includes('ленинградск') || str.includes(' ло ') || str.includes('ло,') || str.includes('выборг') || str.includes('гатчин')) return 'ЛО Санкт-Петербург';
    if (str.includes('петербург') || str.includes('спб')) return 'Санкт-Петербург';
    if (str.includes('кемеров') || str.includes('кузбасс') || str.includes('новокузнецк') || str.includes('белово')) return 'Кемерово';
    if (str.includes('перм') || str.includes('березники')) return 'Пермь';
    if (str.includes('красноярск') || str.includes('норильск')) return 'Красноярск';
    if (str.includes('мурманск')) return 'Мурманск';
    if (str.includes('тула') || str.includes('тульск')) return 'Тула';
    if (str.includes('твер')) return 'Тверь';
    if (str.includes('абакан') || str.includes('хакас')) return 'Абакан';
    if (str.includes('кызыл') || str.includes('тыва') || str.includes('тува')) return 'Кызыл';
    if (str.includes('рязан')) return 'Рязань';
    if (str.includes('калининград')) return 'Калининград';
    if (str.includes('сыктывкар') || str.includes('коми') || str.includes('ухт') || str.includes('воркут') || str.includes('печор') || str.includes('усинск') || str.includes('нарьян-мар')) return 'Сыктывкар';
    if (str.includes('петрозаводск') || str.includes('карели')) return 'Петрозаводск';
    if (str.includes('псков') || str.includes('великие луки')) return 'Псков';
    if (str.includes('новгород') || str.includes('боровичи')) return 'Великий Новгород';
    if (str.includes('луганск') || str.includes('лнр')) return 'Луганск';
    if (str.includes('донецк') || str.includes('днр')) return 'Донецк';
    if (str.includes('крым') || str.includes('симферополь') || str.includes('севастополь')) return 'Симферополь';
    return null;
  };

  window.renderQuickTaskTariffBadge = function(t) {
    if (!t) return '';
    var amt = Number(t.amount || 0);
    var rawRegText = (t.raw_data && t.raw_data['Регион']) ? String(t.raw_data['Регион']) : '';
    var reg = t.region || '';
    var agMatch = (rawRegText + ' ' + reg).match(/\b(5000\d{7})\b/);
    var agId = agMatch ? agMatch[1] : null;
    var regInfo = agId
      ? (S.customerTariffRegions || []).find(function(r){ return r.agreement_id_norm === agId; })
      : null;
    var sberReg = regInfo ? regInfo.region : (window.normalizeSberRegion ? window.normalizeSberRegion(reg, t.address) : null);
    if (!sberReg) return '';

    var tid = String(t.id).replace(/'/g, "\\'");

    // Ищем базовую ставку региона из кэша
    if (!regInfo) {
      regInfo = (S.customerTariffRegions || []).find(function(r){ return r.region === sberReg; });
    }
    var basePrice = regInfo ? Number(regInfo.base_port_price || 0) : 0;

    if (amt <= 0) {
      return '<div style="margin-top:2px"><span class="badge" style="background:#fff3e0;color:#e65100;font-size:.67rem;padding:1px 5px;border-radius:4px;cursor:pointer;font-weight:700" onclick="event.stopPropagation();openTaskAuditModal(\'' + tid + '\')" title="Сумма заявки не заполнена (клик для аудита тарифа)">⚠️ Нет суммы</span></div>';
    }

    if (basePrice > 0 && amt < (basePrice - 100)) {
      var pct = Math.round(((basePrice - amt) / basePrice) * 100);
      return '<div style="margin-top:2px"><span class="badge" style="background:#fce8e6;color:#c5221f;font-size:.67rem;padding:1px 5px;border-radius:4px;cursor:pointer;font-weight:700" onclick="event.stopPropagation();openTaskAuditModal(\'' + tid + '\')" title="Смета занижена на ' + pct + '% (базовый тариф ' + formatMoneyNum(basePrice) + ' ₽)! Клик для деталей">⚠️ -' + pct + '%</span></div>';
    }

    if (basePrice > 0 && Math.abs(amt - basePrice) <= 100) {
      return '<div style="margin-top:2px"><span class="badge" style="background:#e6f4ea;color:#137333;font-size:.67rem;padding:1px 5px;border-radius:4px;cursor:pointer;font-weight:700" onclick="event.stopPropagation();openTaskAuditModal(\'' + tid + '\')" title="Смета точно соответствует утвержденному тарифу Заказчика">✅ Тариф ' + escHtml(sberReg) + '</span></div>';
    }

    return '<div style="margin-top:2px"><span class="badge" style="background:#e8f0fe;color:#1a73e8;font-size:.67rem;padding:1px 5px;border-radius:4px;cursor:pointer;font-weight:700" onclick="event.stopPropagation();openTaskAuditModal(\'' + tid + '\')" title="Тарифная сетка Заказчика (' + escHtml(sberReg) + ')">🏛️ Тариф ' + escHtml(sberReg) + '</span></div>';
  };

})();
