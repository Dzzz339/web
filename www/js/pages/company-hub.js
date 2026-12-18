// www/js/pages/company-hub.js — Справочник «Компания» (конторы, доверенности, бригада, допуски)
(function() {
  'use strict';

  function chEsc(v) {
    if (typeof escHtml === 'function') return escHtml(v == null ? '' : String(v));
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function chIc(name, cls) {
    if (typeof window !== 'undefined' && typeof window.uiIcon === 'function') {
      return window.uiIcon(name, cls);
    }
    var svg = (typeof ICONS !== 'undefined' && ICONS[name]) ? ICONS[name] : '';
    return svg ? ('<span class="se-ic' + (cls ? (' ' + cls) : '') + '" aria-hidden="true">' + svg + '</span>') : '';
  }

  function chIsStaff(role) {
    if (typeof isWorkerRole === 'function') return !isWorkerRole(role);
    var r = String(role || '').toLowerCase();
    return ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].indexOf(r) === -1;
  }

  function chIsContractorAdmin(role) {
    return String(role || '').toLowerCase() === 'contractor_admin';
  }

  function chFmtDate(d) {
    if (!d) return '—';
    var s = String(d).slice(0, 10);
    if (s.indexOf('-') !== -1) return s.split('-').reverse().join('.');
    return s;
  }

  function copyPlainText(text, label) {
    if (!text) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() {
        if (typeof showToast === 'function') showToast('✓ Скопировано: ' + (label || 'текст'), 'success');
      }).catch(function() {
        fallbackCopy(text, label);
      });
      return;
    }
    fallbackCopy(text, label);
  }

  function fallbackCopy(text, label) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      if (typeof showToast === 'function') showToast('✓ Скопировано: ' + (label || 'текст'), 'success');
    } catch (e) {
      if (typeof showToast === 'function') showToast('Скопируйте вручную', 'info');
    }
  }

  function buildCompanyCopyText(c) {
    if (!c) return '';
    var parts = [];
    if (c.name_full || c.name_short) parts.push(c.name_full || c.name_short);
    if (c.inn) parts.push('ИНН: ' + c.inn + (c.kpp ? (' / КПП: ' + c.kpp) : ''));
    if (c.ogrn) parts.push('ОГРН: ' + c.ogrn);
    if (c.address_legal) parts.push('Юр. адрес: ' + c.address_legal);
    if (c.address_postal && c.address_postal !== c.address_legal) parts.push('Почт. адрес: ' + c.address_postal);
    if (c.bank_name) parts.push('Банк: ' + c.bank_name);
    if (c.bik) parts.push('БИК: ' + c.bik);
    if (c.account_pay) parts.push('Р/с: ' + c.account_pay);
    if (c.account_corr) parts.push('К/с: ' + c.account_corr);
    if (c.director) parts.push((c.director_title || 'Директор') + ': ' + c.director);
    if (c.phone) parts.push('Тел.: ' + c.phone);
    if (c.email) parts.push('Email: ' + c.email);
    return parts.join('\n');
  }

  function normalizeHandbookData(res, partial) {
    var d = res || {};
    var ownList = Array.isArray(d.ownCompanies) && d.ownCompanies.length
      ? d.ownCompanies
      : (Array.isArray(S.ownCompanies) ? S.ownCompanies : []);
    return {
      ownCompanies: ownList,
      contractor: d.contractor || S._myTeamContractor || null,
      specialists: Array.isArray(d.specialists) ? d.specialists : [],
      poas: Array.isArray(d.poas) ? d.poas : [],
      permitLetters: Array.isArray(d.permitLetters) ? d.permitLetters : [],
      _partialFallback: Boolean(partial)
    };
  }

  window.loadCompanyHandbook = function(force) {
    if (!S.token) return Promise.resolve();
    if (!force && (S._companyHandbookLoaded || S._companyHandbookLoading)) {
      return Promise.resolve(S._companyHandbook);
    }
    S._companyHandbookLoading = true;
    return api('/company-handbook').then(function(res) {
      S._companyHandbookLoading = false;
      S._companyHandbookLoaded = true;
      if (res && !res.error) {
        S._companyHandbook = normalizeHandbookData(res, false);
        if (S._companyHandbook.ownCompanies.length) {
          S.ownCompanies = S._companyHandbook.ownCompanies;
        }
      } else {
        throw new Error((res && res.error) || 'handbook unavailable');
      }
      if (S.page === 'company_hub' && typeof renderApp === 'function') renderApp();
      return S._companyHandbook;
    }).catch(function() {
      // Fallback до деплоя /company-handbook на бэкенде
      var role = S.user ? S.user.role : '';
      var reqs = [
        (Array.isArray(S.ownCompanies) && S.ownCompanies.length) ? Promise.resolve(S.ownCompanies) : api('/own-companies').catch(function() { return []; }),
        chIsContractorAdmin(role) ? api('/contractor-portal/team').catch(function() { return null; }) : Promise.resolve(null),
        chIsStaff(role) ? api('/powers-of-attorney').catch(function() { return []; }) : Promise.resolve([]),
        chIsStaff(role) ? ((Array.isArray(S.specialists) && S.specialists.length) ? Promise.resolve(S.specialists) : api('/specialists').catch(function() { return []; })) : Promise.resolve([])
      ];
      return Promise.all(reqs).then(function(arr) {
        S._companyHandbookLoading = false;
        S._companyHandbookLoaded = true;
        var own = Array.isArray(arr[0]) ? arr[0] : [];
        var teamRes = arr[1];
        var poas = Array.isArray(arr[2]) ? arr[2] : [];
        var specs = (teamRes && Array.isArray(teamRes.specialists))
          ? teamRes.specialists
          : (Array.isArray(arr[3]) ? arr[3] : []);
        S._companyHandbook = normalizeHandbookData({
          ownCompanies: own,
          contractor: (teamRes && teamRes.contractor) || null,
          specialists: specs,
          poas: poas,
          permitLetters: []
        }, true);
        if (S.page === 'company_hub' && typeof renderApp === 'function') renderApp();
        return S._companyHandbook;
      });
    });
  };

  window.setCompanyHubTab = function(tab) {
    S.companyHubTab = tab || 'companies';
    if (S.page === 'company_hub' && typeof renderApp === 'function') renderApp();
  };

  window.setCompanyPoaFilter = function(flt) {
    S._companyPoaFilter = flt || 'all';
    if (S.page === 'company_hub' && typeof renderApp === 'function') renderApp();
  };

  window.copyCompanyCardText = function(companyId) {
    var data = S._companyHandbook || normalizeHandbookData({}, true);
    var c = (data.ownCompanies || []).find(function(x) { return String(x.id) === String(companyId); });
    if (c) copyPlainText(buildCompanyCopyText(c), c.name_short || 'Реквизиты');
  };

  window.copyCompanyInn = function(companyId) {
    var data = S._companyHandbook || normalizeHandbookData({}, true);
    var c = (data.ownCompanies || []).find(function(x) { return String(x.id) === String(companyId); });
    if (c && c.inn) copyPlainText(c.inn, 'ИНН ' + c.inn);
  };

  window.copySpecialistPassport = function(specId) {
    var data = S._companyHandbook || normalizeHandbookData({}, true);
    var sp = (data.specialists || []).find(function(x) { return String(x.id) === String(specId); });
    if (!sp) return;
    var lines = [
      sp.full_name || '',
      sp.passport_series_number ? ('Паспорт: ' + sp.passport_series_number) : '',
      sp.passport_raw || '',
      sp.auto_number ? ('Авто: ' + sp.auto_number) : '',
      sp.phone ? ('Тел.: ' + sp.phone) : ''
    ].filter(Boolean).join('\n');
    copyPlainText(lines, sp.full_name || 'Данные сотрудника');
  };

  window.closeCompanyCardDocument = function() {
    var el = document.getElementById('mobCompanyDocModal');
    if (el) el.remove();
  };

  window.openCompanyCardDocument = function(companyId) {
    if (typeof document === 'undefined') return;
    var data = S._companyHandbook || normalizeHandbookData({}, true);
    var c = (data.ownCompanies || []).find(function(x) { return String(x.id) === String(companyId); });
    if (!c) return;
    var old = document.getElementById('mobCompanyDocModal');
    if (old) old.remove();

    var rows = [
      ['Краткое наименование', c.name_short],
      ['Полное наименование', c.name_full],
      ['ИНН / КПП', (c.inn || '—') + (c.kpp ? (' / ' + c.kpp) : '')],
      ['ОГРН', c.ogrn],
      ['Система налогообложения', c.tax_system || (c.vat_mode === 'with_vat' ? 'ОСНО (с НДС)' : 'УСН (без НДС)')],
      ['Юридический адрес', c.address_legal],
      ['Почтовый адрес', c.address_postal],
      ['Банк', c.bank_name],
      ['БИК', c.bik],
      ['Расчётный счёт (Р/с)', c.account_pay],
      ['Корр. счёт (К/с)', c.account_corr],
      [c.director_title || 'Руководитель', c.director],
      ['Телефон', c.phone],
      ['Email', c.email]
    ].filter(function(r) { return r[1]; });

    var modal = document.createElement('div');
    modal.id = 'mobCompanyDocModal';
    modal.className = 'mob-doc-modal-overlay';
    modal.style.display = 'flex';
    modal.addEventListener('click', function(e) {
      if (e.target === modal) window.closeCompanyCardDocument();
    });

    modal.innerHTML = '<div class="mob-doc-paper">' +
      '<div class="mob-doc-topbar">' +
        '<span>КАРТОЧКА ПРЕДПРИЯТИЯ</span>' +
        '<button type="button" class="mob-sh-close" onclick="window.closeCompanyCardDocument()">✕</button>' +
      '</div>' +
      '<div class="mob-doc-body">' +
        '<div class="mob-doc-title">' + chEsc(c.name_short || c.name_full || 'Организация') + '</div>' +
        (c.name_full ? '<div class="mob-doc-sub">' + chEsc(c.name_full) + '</div>' : '') +
        '<div class="mob-doc-kv-box">' +
          rows.map(function(r) {
            return '<div class="mob-ch-doc-kv"><span>' + chEsc(r[0]) + '</span><b>' + chEsc(r[1]) + '</b></div>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="mob-doc-actions">' +
        '<button type="button" class="mob-sh-sec-btn" onclick="window.copyCompanyCardText(' + Number(c.id) + ')">' + chIc('clipboard', 'se-ic-sm') + ' Копировать всё</button>' +
        '<button type="button" class="mob-sh-pri-btn" onclick="window.closeCompanyCardDocument()">Закрыть</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(modal);
  };

  window.openHandbookPermit = function(source, docId, taskId, name) {
    if (source === 'attachment') {
      if (typeof openAttachment === 'function') {
        openAttachment(Number(docId), false, null, name || 'Письмо на допуск');
      }
      return;
    }
    if (typeof window.openDocumentEditor === 'function') {
      window.openDocumentEditor({ documentId: Number(docId), taskId: taskId || undefined });
    }
  };

  window._chOpenSpecAccount = function(specId) {
    var data = S._companyHandbook || {};
    var sp = (data.specialists || []).find(function(x) { return String(x.id) === String(specId); });
    if (sp && typeof window.openPortalSpecialistAccountModal === 'function') {
      window.openPortalSpecialistAccountModal(sp);
    }
  };

  window.pageCompanyHub = function() {
    window.loadCompanyHandbook(false);
    var curTab = S.companyHubTab || 'companies';
    var poaFlt = S._companyPoaFilter || 'all';
    var data = S._companyHandbook || normalizeHandbookData({}, true);
    var role = S.user ? String(S.user.role || '').toLowerCase() : '';
    var canManageTeam = chIsContractorAdmin(role);
    var ownList = data.ownCompanies || [];
    var poas = data.poas || [];
    var specs = data.specialists || [];
    var permits = data.permitLetters || [];

    var tabHtml = '<div class="ch-tabs">' +
      '<button type="button" class="ch-tab' + (curTab === 'companies' ? ' active' : '') + '" data-ch-tab="companies" onclick="window.setCompanyHubTab(\'companies\')"><span>' + chIc('building', 'se-ic-xs') + ' Конторы</span><b>' + ownList.length + '</b></button>' +
      '<button type="button" class="ch-tab' + (curTab === 'poas' ? ' active' : '') + '" data-ch-tab="poas" onclick="window.setCompanyHubTab(\'poas\')"><span>' + chIc('scroll', 'se-ic-xs') + ' Довер.</span><b>' + poas.length + '</b></button>' +
      '<button type="button" class="ch-tab' + (curTab === 'team' ? ' active' : '') + '" data-ch-tab="team" onclick="window.setCompanyHubTab(\'team\')"><span>' + chIc('worker', 'se-ic-xs') + ' Бригада</span><b>' + specs.length + '</b></button>' +
      '<button type="button" class="ch-tab' + (curTab === 'permits' ? ' active' : '') + '" data-ch-tab="permits" onclick="window.setCompanyHubTab(\'permits\')"><span>' + chIc('document', 'se-ic-xs') + ' Допуски</span><b>' + permits.length + '</b></button>' +
    '</div>';

    var bodyHtml = '';
    if (curTab === 'companies') {
      bodyHtml = ownList.length ? ownList.map(function(c) {
        var vatLabel = c.tax_system || (c.vat_mode === 'with_vat' ? 'С НДС' : 'Без НДС');
        return '<article class="ch-card">' +
          '<div class="ch-card-head">' +
            '<div class="ch-card-title-wrap">' +
              '<b class="ch-card-title">' + chEsc(c.name_short || c.name_full || 'Организация') + '</b>' +
              (c.name_full ? '<span class="ch-card-sub">' + chEsc(c.name_full) + '</span>' : '') +
            '</div>' +
            '<span class="badge ' + (c.is_default ? 'b-blue' : 'b-gray') + '">' + chEsc(vatLabel) + '</span>' +
          '</div>' +
          '<div class="ch-kv-grid">' +
            '<div class="ch-kv"><span>ИНН / КПП</span><b>' + chEsc(c.inn || '—') + (c.kpp ? (' / ' + chEsc(c.kpp)) : '') + '</b></div>' +
            (c.ogrn ? '<div class="ch-kv"><span>ОГРН</span><b>' + chEsc(c.ogrn) + '</b></div>' : '') +
            (c.address_legal ? '<div class="ch-kv is-full"><span>Юр. адрес</span><b>' + chEsc(c.address_legal) + '</b></div>' : '') +
            (c.bank_name ? '<div class="ch-kv is-full"><span>Банк</span><b>' + chEsc(c.bank_name) + (c.bik ? (' · БИК ' + chEsc(c.bik)) : '') + '</b></div>' : '') +
            (c.account_pay ? '<div class="ch-kv is-full"><span>Р/с</span><b style="font-family:monospace">' + chEsc(c.account_pay) + '</b></div>' : '') +
            (c.account_corr ? '<div class="ch-kv is-full"><span>К/с</span><b style="font-family:monospace">' + chEsc(c.account_corr) + '</b></div>' : '') +
            (c.director ? '<div class="ch-kv"><span>' + chEsc(c.director_title || 'Директор') + '</span><b>' + chEsc(c.director) + '</b></div>' : '') +
            (c.phone ? '<div class="ch-kv"><span>Телефон</span><a href="tel:' + chEsc(String(c.phone).replace(/[^\d+]/g, '')) + '">' + chEsc(c.phone) + '</a></div>' : '') +
          '</div>' +
          '<div class="ch-card-actions">' +
            '<button type="button" class="ch-act-btn is-primary" onclick="window.copyCompanyCardText(' + Number(c.id) + ')">' + chIc('clipboard', 'se-ic-xs') + ' Копировать</button>' +
            (c.inn ? '<button type="button" class="ch-act-btn" onclick="window.copyCompanyInn(' + Number(c.id) + ')">ИНН</button>' : '') +
            '<button type="button" class="ch-act-btn" onclick="window.openCompanyCardDocument(' + Number(c.id) + ')">' + chIc('document', 'se-ic-xs') + ' Карточка</button>' +
          '</div>' +
        '</article>';
      }).join('') : '<div class="ch-empty">Список собственных организаций группы пока пуст</div>';
    } else if (curTab === 'poas') {
      var filteredPoas = poas.filter(function(p) {
        var st = p.computed_status || p.status || 'active';
        if (poaFlt === 'active') return st !== 'expired';
        if (poaFlt === 'expired') return st === 'expired';
        return true;
      });
      var fltBar = '<div class="mob-sh-chips ch-sub-chips">' +
        '<button type="button" class="mob-sh-chip' + (poaFlt === 'all' ? ' active' : '') + '" onclick="window.setCompanyPoaFilter(\'all\')">Все (' + poas.length + ')</button>' +
        '<button type="button" class="mob-sh-chip' + (poaFlt === 'active' ? ' active' : '') + '" onclick="window.setCompanyPoaFilter(\'active\')">Действуют</button>' +
        '<button type="button" class="mob-sh-chip' + (poaFlt === 'expired' ? ' active' : '') + '" onclick="window.setCompanyPoaFilter(\'expired\')">Истекли</button>' +
      '</div>';
      var poaCards = filteredPoas.length ? filteredPoas.map(function(p) {
        var st = p.computed_status || p.status || 'active';
        var stBadge = st === 'expired'
          ? '<span class="badge b-red">Просрочена</span>'
          : (st === 'expiring' ? '<span class="badge b-amber">Истекает</span>' : '<span class="badge b-green">Действует</span>');
        var supplierName = p.contractor_name || p.supplier_contractor_name || '';
        return '<article class="ch-card">' +
          '<div class="ch-card-head">' +
            '<b class="ch-card-title">Доверенность № ' + chEsc(p.number || p.id) + '</b>' +
            stBadge +
          '</div>' +
          '<div class="ch-kv-grid">' +
            '<div class="ch-kv is-full"><span>На кого (сотрудник)</span><b>' + chEsc(p.person_name || p.specialist_name || '—') + '</b></div>' +
            (supplierName ? '<div class="ch-kv is-full"><span>Контрагент / поставщик</span><b>' + chEsc(supplierName) + '</b></div>' : '') +
            (p.organization ? '<div class="ch-kv is-full"><span>Выдана от юрлица</span><b>' + chEsc(p.organization) + '</b></div>' : '') +
            '<div class="ch-kv"><span>Выдана</span><b>' + chEsc(chFmtDate(p.issue_date)) + '</b></div>' +
            '<div class="ch-kv"><span>Действует до</span><b>' + chEsc(p.valid_until ? chFmtDate(p.valid_until) : 'Бессрочно') + '</b></div>' +
          '</div>' +
          ((p.scan_url || p.document_id) ? (
            '<div class="ch-card-actions">' +
              (p.scan_url ? '<button type="button" class="ch-act-btn is-primary" onclick="if(window.downloadAuthFile)window.downloadAuthFile(\'' + chEsc(String(p.scan_url).replace(/'/g, "\\'")) + '\', \'Доверенность_' + chEsc(String(p.number || p.id)) + '.pdf\')">' + chIc('download', 'se-ic-xs') + ' Скан М-2</button>' : '') +
              (p.document_id ? '<button type="button" class="ch-act-btn" onclick="if(window.openDocumentEditor)window.openDocumentEditor({ documentId:' + Number(p.document_id) + ' })">' + chIc('eye', 'se-ic-xs') + ' Документ</button>' : '') +
            '</div>'
          ) : '') +
        '</article>';
      }).join('') : '<div class="ch-empty">Доверенности по выбранному фильтру не найдены</div>';
      bodyHtml = fltBar + poaCards;
    } else if (curTab === 'team') {
      var orgCard = data.contractor ? (
        '<article class="ch-card ch-org-banner">' +
          '<div class="ch-card-head">' +
            '<div class="ch-card-title-wrap"><b class="ch-card-title">' + chEsc(data.contractor.name_short || 'Подрядчик') + '</b><span class="ch-card-sub">Ваша организация</span></div>' +
            (canManageTeam ? '<button type="button" class="ch-act-btn is-primary" onclick="if(window.openPortalAddSpecialistModal)window.openPortalAddSpecialistModal()">+ Монтажник</button>' : '') +
          '</div>' +
          '<div class="ch-kv-grid">' +
            (data.contractor.inn ? '<div class="ch-kv"><span>ИНН</span><b>' + chEsc(data.contractor.inn) + '</b></div>' : '') +
            (data.contractor.phone ? '<div class="ch-kv"><span>Телефон</span><a href="tel:' + chEsc(String(data.contractor.phone).replace(/[^\d+]/g, '')) + '">' + chEsc(data.contractor.phone) + '</a></div>' : '') +
          '</div>' +
        '</article>'
      ) : '';

      var specCards = specs.length ? specs.map(function(s) {
        var activePoas = Array.isArray(s.active_poas) ? s.active_poas : [];
        var passStr = [s.passport_series_number, s.passport_raw].filter(Boolean).join(' · ');
        return '<article class="ch-card">' +
          '<div class="ch-card-head">' +
            '<div class="ch-card-title-wrap">' +
              '<b class="ch-card-title">' + chEsc(s.full_name || 'Сотрудник') + '</b>' +
              '<span class="ch-card-sub">' + chEsc(s.position || 'Монтажник СКС') + '</span>' +
            '</div>' +
            (activePoas.length ? '<span class="badge b-blue">' + chIc('scroll', 'se-ic-xs') + ' ДОВ: ' + activePoas.length + '</span>' : '<span class="badge b-gray">Штат</span>') +
          '</div>' +
          '<div class="ch-kv-grid">' +
            (s.phone ? '<div class="ch-kv"><span>Телефон</span><a href="tel:' + chEsc(String(s.phone).replace(/[^\d+]/g, '')) + '">' + chEsc(s.phone) + '</a></div>' : '') +
            (s.auto_number ? '<div class="ch-kv"><span>Автомобиль</span><b>' + chIc('car', 'se-ic-xs') + ' ' + chEsc(s.auto_number) + '</b></div>' : '') +
            (passStr ? '<div class="ch-kv is-full"><span>Паспорт для допуска</span><b>' + chEsc(passStr) + '</b></div>' : '') +
            (activePoas.length ? '<div class="ch-kv is-full"><span>Доверенности</span><b>' + chEsc(activePoas.map(function(p) { return '№' + p.number + (p.contractor ? (' (' + p.contractor + ')') : ''); }).join(', ')) + '</b></div>' : '') +
            (s.user_username ? '<div class="ch-kv is-full"><span>ЛК в приложении</span><b style="color:#16A34A">' + chEsc(s.user_username) + '</b></div>' : '') +
          '</div>' +
          '<div class="ch-card-actions">' +
            '<button type="button" class="ch-act-btn" onclick="window.copySpecialistPassport(' + Number(s.id) + ')">' + chIc('clipboard', 'se-ic-xs') + ' Данные / Паспорт</button>' +
            (canManageTeam ? '<button type="button" class="ch-act-btn is-primary" onclick="window._chOpenSpecAccount(' + Number(s.id) + ')">' + chIc('key', 'se-ic-xs') + ' ' + (s.user_username ? 'ЛК' : 'Выдать ЛК') + '</button>' : '') +
          '</div>' +
        '</article>';
      }).join('') : '<div class="ch-empty">Список сотрудников бригады пуст</div>';
      bodyHtml = orgCard + specCards;
    } else if (curTab === 'permits') {
      var typeMap = {
        permit_letter: 'Письмо на допуск',
        access_letter: 'Письмо на допуск',
        work_permit: 'Наряд-допуск',
        access_order: 'Заказ-наряд'
      };
      bodyHtml = permits.length ? permits.map(function(p) {
        var typeLbl = typeMap[p.doc_type] || 'Допуск';
        var tidEsc = chEsc(String(p.task_id || '').replace(/'/g, "\\'"));
        var nmEsc = chEsc(String(p.title || 'Письмо на допуск').replace(/'/g, "\\'"));
        return '<article class="ch-card">' +
          '<div class="ch-card-head">' +
            '<span class="badge b-blue">' + chEsc(typeLbl) + '</span>' +
            '<span class="ch-date">' + chEsc(chFmtDate(p.doc_date || p.created_at)) + '</span>' +
          '</div>' +
          '<b class="ch-card-title" style="display:block;margin-top:6px">' + chEsc(p.title || 'Документ на допуск') + '</b>' +
          '<div class="ch-card-sub" style="margin-top:3px">' +
            (p.task_id ? ('Заявка № ' + chEsc(p.task_id)) : '') +
            (p.task_address ? (' · ' + chEsc(p.task_address)) : '') +
          '</div>' +
          '<div class="ch-card-actions">' +
            '<button type="button" class="ch-act-btn is-primary" onclick="window.openHandbookPermit(\'' + chEsc(p.source || 'document') + '\',' + Number(p.id) + ',\'' + tidEsc + '\',\'' + nmEsc + '\')">' + chIc('eye', 'se-ic-xs') + ' Открыть</button>' +
            (p.task_id ? '<button type="button" class="ch-act-btn" onclick="openCard(\'' + tidEsc + '\')">К заявке →</button>' : '') +
          '</div>' +
        '</article>';
      }).join('') : '<div class="ch-empty">Сформированных писем на допуск по вашим заявкам пока нет</div>';
    }

    return '<section class="ch-root" id="companyHubRoot">' +
      '<div class="ch-hdr">' +
        '<div>' +
          '<h1 class="ch-title">' + chIc('building', 'se-ic-xl') + '<span>Компания</span></h1>' +
          '<div class="ch-sub">Реквизиты контор, доверенности, бригада и допуски</div>' +
        '</div>' +
        '<button type="button" class="ch-refresh-btn" onclick="window.loadCompanyHandbook(true)" title="Обновить справочник">' + chIc('refresh', 'se-ic-md') + '</button>' +
      '</div>' +
      (data._partialFallback ? '<div class="ch-sync-note">Показаны базовые данные: после обновления сервера появятся все доверенности и письма на допуск.</div>' : '') +
      tabHtml +
      '<div class="ch-list">' +
        (S._companyHandbookLoading && !ownList.length && !poas.length && !specs.length ? '<div class="ch-empty">Загрузка справочника…</div>' : bodyHtml) +
      '</div>' +
    '</section>';
  };
})();
