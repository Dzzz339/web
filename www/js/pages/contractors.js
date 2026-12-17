// public/js/pages/contractors.js - Справочники организаций: Заказчики, Поставщики материалов, Логистика / ТК, Подрядчики СМР, Прочие, Собственные юрлица

var contractorSearchTimeout = null;
var contractorTaxLabels = {
  usn: 'УСН (Без НДС)',
  osno: 'ОСНО (НДС 20%)',
  npd: 'Самозанятый (НПД 6%)',
  usn_5: 'УСН (НДС 5%)',
  usn_7: 'УСН (НДС 7%)',
  gph: 'Физлицо (ГПХ 13%)'
};

function pageContractors() {
  S.contractorActiveTab = S.contractorActiveTab || 'subcontractor';
  S.contractorSearch = S.contractorSearch || '';

  // Загружаем актуальный список контрагентов
  api('/contractors').then(function(list) {
    S.contractors = list || [];
    renderContractorsView();
  });

  return `
    <div style="margin-bottom:1.25rem">
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:1rem">
        <div>
          <h1 class="page-title" style="margin:0">Организации</h1>
          <div style="font-size:.82rem; color:var(--text-3); margin-top:2px">
            Единый справочник: Заказчики, Подрядчики СМР, Поставщики ТМЦ, Логистика (ТК), Прочие ДОПы и Собственные юрлица
          </div>
        </div>
        <div id="contractor_top_actions"></div>
      </div>

      <!-- ВЕРХНИЕ ВКЛАДКИ -->
      <div class="swipe-carousel-row" style="border-bottom:1.5px solid var(--border); padding-bottom:6px; margin-bottom:1.25rem">
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'subcontractor' ? '' : 'btn-ghost'}" onclick="setContractorTab('subcontractor')">
          <span class="btn-svg-icon">${ICONS.worker}</span><span>Подрядчики СМР</span> <span id="badge_count_subcontractor" style="opacity:.8">(${getContractorCount('subcontractor')})</span>
        </button>
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'customer' ? '' : 'btn-ghost'}" onclick="setContractorTab('customer')">
          <span class="btn-svg-icon">${ICONS.warehouse}</span><span>Заказчики</span> <span id="badge_count_customer" style="opacity:.8">(${getContractorCount('customer')})</span>
        </button>
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'supplier' ? '' : 'btn-ghost'}" onclick="setContractorTab('supplier')">
          <span class="btn-svg-icon">${ICONS.box}</span><span>Поставщики материалов</span> <span id="badge_count_supplier" style="opacity:.8">(${getContractorCount('supplier')})</span>
        </button>
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'logistics' ? '' : 'btn-ghost'}" onclick="setContractorTab('logistics')">
          <span class="btn-svg-icon">${ICONS.truck}</span><span>Логистика / ТК</span> <span id="badge_count_logistics" style="opacity:.8">(${getContractorCount('logistics')})</span>
        </button>
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'other_expense' ? '' : 'btn-ghost'}" onclick="setContractorTab('other_expense')">
          <span class="btn-svg-icon">${ICONS.tool}</span><span>Прочие (Аренда / Спецтехника)</span> <span id="badge_count_other_expense" style="opacity:.8">(${getContractorCount('other_expense')})</span>
        </button>
        <button class="btn btn-sm carousel-card ${S.contractorActiveTab === 'own' ? '' : 'btn-ghost'}" onclick="setContractorTab('own')">
          <span class="btn-svg-icon">${ICONS.contractors}</span><span>Собственные юрлица</span> <span id="badge_count_own" style="opacity:.8">(${getContractorCount('own')})</span>
        </button>
      </div>
    </div>

    <!-- ФОРМА ДОБАВЛЕНИЯ ОРГАНИЗАЦИИ -->
    <div id="contractor_add_card" class="card p mb" style="display:${S.contractorFormOpen ? 'block' : 'none'}; border:1.5px solid var(--orange); animation: fadeIn 0.15s ease;">
      <div id="contractor_form_container"></div>
    </div>

    <!-- СТРОКА ПОИСКА ОРГАНИЗАЦИЙ (НЕ ПЕРЕСОЗДАЕТСЯ ПРИ ВВОДЕ, ФОКУС НЕ ТЕРЯЕТСЯ) -->
    <div class="card p mb" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap">
      <div style="position:relative; flex:1; min-width:280px">
        <input type="text" id="contractor_search_input" value="${escHtml(S.contractorSearch || '')}"
               placeholder="${getContractorSearchPlaceholder(S.contractorActiveTab)}"
               style="width:100%; padding:9px 12px; border:1px solid var(--border); border-radius:8px; font-size:.88rem"
               oninput="onContractorSearch(this.value)">
        <button id="contractor_search_clear_btn" onclick="clearContractorSearch()"
                style="position:absolute; right:10px; top:50%; transform:translateY(-50%); background:none; border:none; cursor:pointer; color:var(--text-3); font-size:1.1rem; display:${S.contractorSearch ? 'block' : 'none'}"
                title="Очистить поиск">&times;</button>
      </div>
      <div id="contractor_count_badge" style="font-size:.82rem; color:var(--text-3)">Организаций в базе: <b>0</b></div>
    </div>

    <!-- ТАБЛИЦА КОНТРАГЕНТОВ -->
    <div id="contractors_table_container">
      <div class="card p" style="text-align:center; padding:3rem; color:var(--text-3)">Загрузка организаций...</div>
    </div>
  `;
}

function getContractorSearchPlaceholder(tab) {
  var p = {
    customer: '🔍 Поиск заказчика по названию, ИНН, договору или куратору...',
    supplier: '🔍 Поиск поставщика по названию, ИНН, телефону или городу...',
    logistics: '🔍 Поиск транспортной компании по названию, ИНН, телефону или городу...',
    subcontractor: '🔍 Поиск подрядчика по названию, ИНН, договору или директору...',
    other_expense: '🔍 Поиск поставщика доп. услуг (аренда, спецтехника, вышка, бурение)...',
    own: '🔍 Поиск среди собственных компаний группы (ООО "К10", ООО "КС", ООО "Ультима")...'
  };
  return p[tab] || '🔍 Поиск по названию или ИНН...';
}

function getContractorCount(type) {
  if (!S.contractors) return '0';
  if (type === 'own') {
    return S.contractors.filter(c => c.type === 'own' || c.is_own === true).length;
  }
  if (type === 'subcontractor') {
    return S.contractors.filter(c => (c.type === 'subcontractor' || c.type === 'executor' || c.type === 'internal' || !c.type) && !c.is_own).length;
  }
  return S.contractors.filter(c => c.type === type && !c.is_own).length;
}

function setContractorTab(tab) {
  S.contractorActiveTab = tab;
  S.contractorFormOpen = false;
  renderApp();
}

function toggleContractorForm(open) {
  S.contractorFormOpen = (open !== undefined) ? open : !S.contractorFormOpen;
  renderApp();
}

function renderContractorsView() {
  var topActions = document.getElementById('contractor_top_actions');
  var container = document.getElementById('contractors_table_container');
  var formContainer = document.getElementById('contractor_form_container');
  var curTab = S.contractorActiveTab || 'subcontractor';

  // Обновляем счетчики на кнопках
  var bcCust = document.getElementById('badge_count_customer');
  if (bcCust) bcCust.textContent = '(' + getContractorCount('customer') + ')';
  var bcSup = document.getElementById('badge_count_supplier');
  if (bcSup) bcSup.textContent = '(' + getContractorCount('supplier') + ')';
  var bcLog = document.getElementById('badge_count_logistics');
  if (bcLog) bcLog.textContent = '(' + getContractorCount('logistics') + ')';
  var bcSub = document.getElementById('badge_count_subcontractor');
  if (bcSub) bcSub.textContent = '(' + getContractorCount('subcontractor') + ')';
  var bcOth = document.getElementById('badge_count_other_expense');
  if (bcOth) bcOth.textContent = '(' + getContractorCount('other_expense') + ')';
  var bcOwn = document.getElementById('badge_count_own');
  if (bcOwn) bcOwn.textContent = '(' + getContractorCount('own') + ')';

  var tabTitles = {
    customer: 'Заказчика',
    supplier: 'Поставщика материалов',
    logistics: 'ТК / Логистику',
    subcontractor: 'Подрядчика СМР',
    other_expense: 'Контрагента (ДОПы / Аренда)',
    own: 'Собственное юрлицо'
  };

  var _mobCanEditC = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit');
  if (topActions) {
    topActions.innerHTML = _mobCanEditC ? `
      <button class="btn" onclick="toggleContractorForm()">
        ${S.contractorFormOpen ? '✕ Закрыть форму' : '+ Добавить ' + (tabTitles[curTab] || 'организацию')}
      </button>
    ` : '';
  }

  // Рендерим форму добавления с подсказками
  if (formContainer && S.contractorFormOpen && _mobCanEditC) {
    renderContractorAddForm(formContainer, curTab);
  }

  // Фильтруем список организаций по текущей вкладке и строке поиска
  var q = (S.contractorSearch || '').toLowerCase();
  var list = (S.contractors || []).filter(function(c) {
    var matchesType = false;
    if (curTab === 'customer') matchesType = (c.type === 'customer');
    else if (curTab === 'supplier') matchesType = (c.type === 'supplier');
    else if (curTab === 'logistics') matchesType = (c.type === 'logistics');
    else if (curTab === 'other_expense') matchesType = (c.type === 'other_expense');
    else if (curTab === 'own') matchesType = (c.type === 'own' || c.is_own === true);
    else matchesType = ((c.type === 'subcontractor' || c.type === 'executor' || c.type === 'internal' || !c.type) && !c.is_own);

    if (!matchesType) return false;
    if (!q) return true;
    var nameMatch = (c.name_short || '').toLowerCase().includes(q) || (c.name_full || '').toLowerCase().includes(q);
    var innMatch = (c.inn || '').toLowerCase().includes(q);
    var dirMatch = (c.director || '').toLowerCase().includes(q);
    var contractMatch = (c.contract_number || '').toLowerCase().includes(q);
    return nameMatch || innMatch || dirMatch || contractMatch;
  });

  if (!container) return;

  // Обновляем бейдж с количеством и плейсхолдер
  var countBadge = document.getElementById('contractor_count_badge');
  if (countBadge) {
    var titles = {
      customer: 'Заказчиков',
      supplier: 'Поставщиков',
      logistics: 'Транспортных компаний',
      subcontractor: 'Подрядчиков СМР',
      other_expense: 'Прочих контрагентов',
      own: 'Собственных юрлиц'
    };
    countBadge.innerHTML = (titles[curTab] || 'Организаций') + ' в базе: <b>' + list.length + '</b>';
  }
  var searchInp = document.getElementById('contractor_search_input');
  if (searchInp && document.activeElement !== searchInp) {
    searchInp.placeholder = getContractorSearchPlaceholder(curTab);
  }

  if (curTab === 'customer') {
    renderCustomersTable(container, list);
  } else if (curTab === 'supplier') {
    renderSuppliersTable(container, list);
  } else if (curTab === 'logistics') {
    renderLogisticsTable(container, list);
  } else if (curTab === 'other_expense') {
    renderOtherExpenseTable(container, list);
  } else if (curTab === 'own') {
    renderOwnCompaniesTable(container, list);
  } else {
    renderSubcontractorsTable(container, list);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. ТАБЛИЦА «🏛️ ЗАКАЗЧИКИ»
// ─────────────────────────────────────────────────────────────────────────────

function copyContractorRequisites(id) {
  var c = (S.contractors || []).find(function(x){ return x.id === id; });
  if (!c) return;

  var lines = [];
  lines.push('КАРТОЧКА ПРЕДПРИЯТИЯ: ' + (c.name_full || c.name_short));
  lines.push('Краткое наименование: ' + c.name_short);
  if (c.legal_form) lines.push('Организационно-правовая форма: ' + c.legal_form);
  lines.push('ИНН: ' + (c.inn || '—') + (c.kpp ? ' / КПП: ' + c.kpp : ''));
  if (c.ogrn) lines.push('ОГРН/ОГРНИП: ' + c.ogrn);
  if (c.address_legal) lines.push('Юридический адрес: ' + c.address_legal);
  if (c.address_postal) lines.push('Почтовый / фактический адрес: ' + c.address_postal);

  var dirStr = c.director || c.signer_name || '—';
  var posStr = c.signer_position || 'Директор';
  var basisStr = c.acting_basis || 'Устава';
  lines.push('В лице: ' + posStr + ' ' + dirStr + ', действующего на основании ' + basisStr);

  lines.push('');
  lines.push('БАНКОВСКИЕ РЕКВИЗИТЫ:');
  lines.push('Банк: ' + (c.bank_name || '—'));
  lines.push('БИК: ' + (c.bik || '—'));
  if (c.account_corr) lines.push('Корр. счет: ' + c.account_corr);
  lines.push('Расчетный счет: ' + (c.account_pay || '—'));

  if (c.phone || c.email) {
    lines.push('');
    lines.push('КОНТАКТЫ:');
    if (c.phone) lines.push('Телефон: ' + c.phone);
    if (c.email) lines.push('Email: ' + c.email);
    if (c.curator_name) lines.push('Контактное лицо / куратор: ' + c.curator_name);
  }

  var fullText = lines.join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(fullText).then(function() {
      alert('✓ Карточка предприятия скопирована в буфер обмена!\n\n' + fullText);
    }).catch(function() {
      window.prompt('Скопируйте реквизиты:', fullText);
    });
  } else {
    window.prompt('Скопируйте реквизиты:', fullText);
  }
}
window.copyContractorRequisites = copyContractorRequisites;

// ─────────────────────────────────────────────────────────────────────────────
// 1. ТАБЛИЦА «🏛️ ЗАКАЗЧИКИ»
// ─────────────────────────────────────────────────────────────────────────────

function renderCustomersTable(container, list) {
  var rows = list.map(function(c) {
    var contractInfo = c.contract_number
      ? `<div style="font-weight:700; color:var(--orange)">№ ${escHtml(c.contract_number)}</div>`
      : '<span style="color:var(--text-3)">Не указан</span>';
    if (c.contract_date) {
      contractInfo += `<div style="font-size:.73rem; color:var(--text-3)">от ${new Date(c.contract_date).toLocaleDateString('ru')}</div>`;
    }

    var curatorInfo = '—';
    if (c.curator_name) {
      curatorInfo = `<div style="font-weight:600">${escHtml(c.curator_name)}</div>`;
      if (c.curator_phone) curatorInfo += `<div style="font-size:.73rem; color:var(--text-3)">📞 ${escHtml(c.curator_phone)}</div>`;
      if (c.curator_email) curatorInfo += `<div style="font-size:.73rem; color:var(--text-3)">✉️ ${escHtml(c.curator_email)}</div>`;
    }

    var basisInfo = c.director ? `<div style="font-size:.72rem; color:var(--text-3); margin-top:2px">В лице: ${escHtml(c.director)} (на осн. ${escHtml(c.acting_basis || 'Устава')})</div>` : '';

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.9rem">
            ${c.legal_form ? '<span class="badge b-gray" style="font-size:.68rem; margin-right:4px">' + escHtml(c.legal_form) + '</span>' : ''}
            <span data-prov="contractor:${c.id}:name_short">${escHtml(c.name_short)}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b data-prov="contractor:${c.id}:inn" style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· КПП: <span data-prov="contractor:' + c.id + ':kpp">' + escHtml(c.kpp) + '</span>' : ''}
            ${c.ogrn ? '· ОГРН: <span data-prov="contractor:' + c.id + ':ogrn">' + escHtml(c.ogrn) + '</span>' : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.name_full ? '<div style="font-size:.74rem; color:var(--text-3); line-height:1.2; margin-top:2px">' + escHtml(c.name_full) + '</div>' : ''}
          ${c.address_legal ? '<div data-prov="contractor:' + c.id + ':address_legal" style="font-size:.72rem; color:var(--text-3); margin-top:3px">📍 ' + escHtml(c.address_legal) + '</div>' : ''}
          ${basisInfo}
        </td>
        <td style="padding: 10px 12px">${contractInfo}</td>
        <td style="padding: 10px 12px">${curatorInfo}</td>
        <td style="padding: 10px 12px">
          <span class="badge b-green">🟢 Активен</span>
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm btn-ghost" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия (реквизиты)">📋</button>
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit')) ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать заказчика">✏️</button>` : ''}
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_delete')) ? `<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteContractor(${c.id})" title="Удалить">✕</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Заказчик (Организация)</th>
            <th>Генеральный договор</th>
            <th>Куратор и контакты</th>
            <th>Статус</th>
            <th style="width:110px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Заказчики не найдены. Нажмите «+ Добавить Заказчика»</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. ТАБЛИЦА «📦 ПОСТАВЩИКИ МАТЕРИАЛОВ»
// ─────────────────────────────────────────────────────────────────────────────

function renderSuppliersTable(container, list) {
  var rows = list.map(function(c) {
    var contactDisplay = '—';
    if (c.phone || c.email) {
      contactDisplay = `
        ${c.phone ? '<div>📞 ' + escHtml(c.phone) + '</div>' : ''}
        ${c.email ? '<div style="font-size:.73rem; color:var(--text-3)">✉️ ' + escHtml(c.email) + '</div>' : ''}
      `;
    }

    var bankInfo = c.bank_name ? `<div style="font-size:.75rem; color:var(--text-2); margin-top:3px">🏛️ ${escHtml(c.bank_name)} ${c.bik ? '· БИК ' + escHtml(c.bik) : ''}</div>` : '';

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.9rem">
            ${c.legal_form ? '<span class="badge b-gray" style="font-size:.68rem; margin-right:4px">' + escHtml(c.legal_form) + '</span>' : ''}
            <span data-prov="contractor:${c.id}:name_short">${escHtml(c.name_short)}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b data-prov="contractor:${c.id}:inn" style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· <span data-prov="contractor:' + c.id + ':kpp">КПП: ' + escHtml(c.kpp) + '</span>' : ''}
            ${c.ogrn ? '· <span data-prov="contractor:' + c.id + ':ogrn">ОГРН: ' + escHtml(c.ogrn) + '</span>' : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.name_full ? '<div style="font-size:.74rem; color:var(--text-3); margin-top:2px">' + escHtml(c.name_full.slice(0, 90)) + '</div>' : ''}
          ${bankInfo}
        </td>
        <td style="padding: 10px 12px">
          <span class="badge b-yellow">📦 Материалы / Оборудование</span>
        </td>
        <td style="padding: 10px 12px; font-size:.85rem">${contactDisplay}</td>
        <td style="padding: 10px 12px; font-size:.8rem; color:var(--text-3)">
          ${escHtml(c.address_legal ? c.address_legal.slice(0, 60) + '...' : '—')}
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm btn-ghost" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия (реквизиты)">📋</button>
          <button class="btn btn-sm btn-ghost" onclick="viewContractorDetails(${c.id})" title="Доверенности на получение груза">📜 Доверенности</button>
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit')) ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать">✏️</button>` : ''}
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_delete')) ? `<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteContractor(${c.id})" title="Удалить">✕</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Поставщик материалов и оборудования</th>
            <th>Категория</th>
            <th>Контакты</th>
            <th>Склад / Юр. адрес</th>
            <th style="width:160px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Поставщики материалов не найдены. Нажмите «+ Добавить Поставщика материалов»</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. ТАБЛИЦА «🚚 ЛОГИСТИКА / ТК»
// ─────────────────────────────────────────────────────────────────────────────

function renderLogisticsTable(container, list) {
  var rows = list.map(function(c) {
    var contactDisplay = '—';
    if (c.phone || c.email || c.curator_name) {
      contactDisplay = `
        ${c.curator_name ? '<div style="font-weight:600">' + escHtml(c.curator_name) + '</div>' : ''}
        ${c.phone ? '<div>📞 ' + escHtml(c.phone) + '</div>' : ''}
        ${c.email ? '<div style="font-size:.73rem; color:var(--text-3)">✉️ ' + escHtml(c.email) + '</div>' : ''}
      `;
    }

    var bankInfo = c.bank_name ? `<div style="font-size:.75rem; color:var(--text-2); margin-top:3px">🏛️ ${escHtml(c.bank_name)} ${c.bik ? '· БИК ' + escHtml(c.bik) : ''}</div>` : '';

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.9rem">
            ${c.legal_form ? '<span class="badge b-gray" style="font-size:.68rem; margin-right:4px">' + escHtml(c.legal_form) + '</span>' : ''}
            <span data-prov="contractor:${c.id}:name_short">${escHtml(c.name_short)}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b data-prov="contractor:${c.id}:inn" style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· <span data-prov="contractor:' + c.id + ':kpp">КПП: ' + escHtml(c.kpp) + '</span>' : ''}
            ${c.ogrn ? '· <span data-prov="contractor:' + c.id + ':ogrn">ОГРН: ' + escHtml(c.ogrn) + '</span>' : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.name_full ? '<div style="font-size:.74rem; color:var(--text-3); margin-top:2px">' + escHtml(c.name_full.slice(0, 90)) + '</div>' : ''}
          ${bankInfo}
        </td>
        <td style="padding: 10px 12px">
          <span class="badge b-blue">🚚 Логистика / ТК</span>
        </td>
        <td style="padding: 10px 12px; font-size:.85rem">${contactDisplay}</td>
        <td style="padding: 10px 12px; font-size:.8rem; color:var(--text-3)">
          ${escHtml(c.address_legal ? c.address_legal.slice(0, 60) + '...' : '—')}
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm btn-ghost" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия (реквизиты)">📋</button>
          <button class="btn btn-sm btn-ghost" onclick="viewContractorDetails(${c.id})" title="Доверенности на получение груза">📜 Доверенности</button>
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit')) ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать">✏️</button>` : ''}
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_delete')) ? `<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteContractor(${c.id})" title="Удалить">✕</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Транспортная компания (ТК)</th>
            <th>Категория</th>
            <th>Контакты терминала</th>
            <th>Терминал / Юр. адрес</th>
            <th style="width:160px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Транспортные компании не найдены. Нажмите «+ Добавить ТК / Логистику»</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. ТАБЛИЦА «👷 ПОДРЯДЧИКИ СМР»
// ─────────────────────────────────────────────────────────────────────────────

function renderSubcontractorsTable(container, list) {
  var _mobCanEditSub = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit');
  var _mobCanDelSub = typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_delete');
  var rows = list.map(function(c) {
    var specCount = Number(c.specialists_count || 0);
    var specBadge = specCount > 0
      ? `<span class="badge b-blue" style="cursor:pointer; font-weight:700" onclick="viewContractorDetails(${c.id})">👷 ${specCount} монтажников</span>`
      : (_mobCanEditSub
          ? `<span class="badge b-gray" style="cursor:pointer" onclick="openAddInstallerModal(${c.id}, '${escHtml(c.name_short)}')">+ Привязать монтажника</span>`
          : `<span class="badge b-gray">👷 0 монтажников</span>`);

    var subcontractsForC = (S.subContracts || []).filter(function(sc) { return sc.contractor_id === c.id; });
    var contractInfo = subcontractsForC.length > 0
      ? `<button type="button" class="btn btn-xs" style="font-weight:700;color:#1d4ed8;background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;padding:3px 8px;cursor:pointer" onclick="openSubcontractsForContractor(${c.id})" title="Открыть договоры субподряда с этой организацией">📑 Договоры (${subcontractsForC.length} шт.)</button>`
      : (c.contract_number
          ? `<div style="font-weight:600; font-size:.82rem">Договор № ${escHtml(c.contract_number)}</div>`
          : '<span style="color:var(--text-3); font-size:.78rem">Нет договоров</span>');

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.9rem">
            ${c.legal_form ? '<span class="badge b-gray" style="font-size:.68rem; margin-right:4px">' + escHtml(c.legal_form) + '</span>' : ''}
            <span data-prov="contractor:${c.id}:name_short">${escHtml(c.name_short)}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b data-prov="contractor:${c.id}:inn" style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· КПП: <span data-prov="contractor:' + c.id + ':kpp">' + escHtml(c.kpp) + '</span>' : ''}
            ${c.ogrn ? '· ОГРН: <span data-prov="contractor:' + c.id + ':ogrn">' + escHtml(c.ogrn) + '</span>' : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.director ? '<div data-prov="contractor:' + c.id + ':director" style="font-size:.73rem; color:var(--text-3); margin-top:2px">Директор: ' + escHtml(c.director) + '</div>' : ''}
          ${c.phone ? '<div style="font-size:.73rem; color:var(--text-3)">📞 ' + escHtml(c.phone) + '</div>' : ''}
        </td>
        <td style="padding: 10px 12px">${contractInfo}</td>
        <td style="padding: 10px 12px">
          ${specBadge}
        </td>
        <td style="padding: 10px 12px">
          <span class="badge b-green">🟢 Аккредитован</span>
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm btn-ghost" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия (реквизиты)">📋</button>
          <button class="btn btn-sm btn-ghost" onclick="viewContractorDetails(${c.id})" title="Просмотр монтажников и доверенностей">👷 Бригада и документы</button>
          ${_mobCanEditSub ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать">✏️</button>` : ''}
          ${_mobCanDelSub ? `<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteContractor(${c.id})" title="Удалить">✕</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Подрядная организация СМР</th>
            <th>Договоры</th>
            <th>Монтажники в штате</th>
            <th>Статус</th>
            <th style="width:190px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Подрядчики СМР не найдены. Нажмите «+ Добавить Подрядчика СМР»</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. ТАБЛИЦА «🛠️ ПРОЧИЕ КОНТРАГЕНТЫ (АРЕНДА / СПЕЦТЕХНИКА / ДОПЫ)»
// ─────────────────────────────────────────────────────────────────────────────

function renderOtherExpenseTable(container, list) {
  var rows = list.map(function(c) {
    var contactDisplay = '—';
    if (c.phone || c.email || c.curator_name) {
      contactDisplay = `
        ${c.curator_name ? '<div style="font-weight:600">' + escHtml(c.curator_name) + '</div>' : ''}
        ${c.phone ? '<div>📞 ' + escHtml(c.phone) + '</div>' : ''}
        ${c.email ? '<div style="font-size:.73rem; color:var(--text-3)">✉️ ' + escHtml(c.email) + '</div>' : ''}
      `;
    }

    var bankInfo = c.bank_name ? `<div style="font-size:.75rem; color:var(--text-2); margin-top:3px">🏛️ ${escHtml(c.bank_name)} ${c.bik ? '· БИК ' + escHtml(c.bik) : ''}</div>` : '';

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.9rem">
            ${c.legal_form ? '<span class="badge b-gray" style="font-size:.68rem; margin-right:4px">' + escHtml(c.legal_form) + '</span>' : ''}
            <span data-prov="contractor:${c.id}:name_short">${escHtml(c.name_short)}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b data-prov="contractor:${c.id}:inn" style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· <span data-prov="contractor:' + c.id + ':kpp">КПП: ' + escHtml(c.kpp) + '</span>' : ''}
            ${c.ogrn ? '· <span data-prov="contractor:' + c.id + ':ogrn">ОГРН: ' + escHtml(c.ogrn) + '</span>' : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.name_full ? '<div style="font-size:.74rem; color:var(--text-3); margin-top:2px">' + escHtml(c.name_full.slice(0, 90)) + '</div>' : ''}
          ${bankInfo}
        </td>
        <td style="padding: 10px 12px">
          <span class="badge b-yellow">🛠️ Аренда / Спецтехника / ДОПы</span>
          ${c.comment ? '<div style="font-size:.73rem; color:var(--text-3); margin-top:3px">' + escHtml(c.comment) + '</div>' : ''}
        </td>
        <td style="padding: 10px 12px; font-size:.85rem">${contactDisplay}</td>
        <td style="padding: 10px 12px; font-size:.8rem; color:var(--text-3)">
          ${escHtml(c.address_legal ? c.address_legal.slice(0, 60) + '...' : '—')}
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm btn-ghost" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия (реквизиты)">📋</button>
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit')) ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать">✏️</button>` : ''}
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_delete')) ? `<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteContractor(${c.id})" title="Удалить">✕</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Контрагент (ДОП-расходы)</th>
            <th>Услуги / Специфика</th>
            <th>Контакты и куратор</th>
            <th>Банк / Юр. адрес</th>
            <th style="width:130px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Прочие контрагенты не найдены. Нажмите «+ Добавить Контрагента (ДОПы / Аренда)»</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. ТАБЛИЦА «🏛️ СОБСТВЕННЫЕ ЮРЛИЦА («МЫ»)»
// ─────────────────────────────────────────────────────────────────────────────

function renderOwnCompaniesTable(container, list) {
  var rows = list.map(function(c) {
    var vatBadge = '';
    var rate = Number(c.vat_rate || 0);
    if (rate === 0) {
      vatBadge = `<span class="badge b-green" style="font-weight:700">🟢 ${escHtml(c.tax_system || 'УСН без НДС (0%)')}</span>`;
    } else if (rate === 5) {
      vatBadge = `<span class="badge b-blue" style="font-weight:700">🔵 ${escHtml(c.tax_system || 'УСН с НДС 5%')}</span>`;
    } else {
      vatBadge = `<span class="badge b-yellow" style="font-weight:700">🟠 ${escHtml(c.tax_system || 'ОСНО с НДС 22%')}</span>`;
    }

    var dirStr = c.director || c.signer_name || '—';
    var basisStr = c.acting_basis || 'Устава';

    return `
      <tr id="contractor_row_${c.id}" data-contractor-id="${c.id}" style="border-bottom: 1px solid var(--border); transition: background .2s">
        <td style="padding: 10px 12px">
          <div style="font-weight:700; font-size:.95rem; color:var(--text)">
            🏛️ ${escHtml(c.name_short)}
          </div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">
            ИНН: <b style="font-family:monospace; color:var(--text)">${escHtml(c.inn || '—')}</b> ${c.kpp ? '· КПП: ' + escHtml(c.kpp) : ''}
            ${c.ogrn ? '· ОГРН: ' + escHtml(c.ogrn) : ''}
            ${c.tax_system ? '· <span class="badge b-gray" style="font-size:.68rem">' + escHtml(contractorTaxLabels[c.tax_system] || c.tax_system) + '</span>' : ''}
          </div>
          ${c.name_full ? '<div style="font-size:.74rem; color:var(--text-3); line-height:1.2; margin-top:2px">' + escHtml(c.name_full) + '</div>' : ''}
          ${c.address_legal ? '<div style="font-size:.72rem; color:var(--text-3); margin-top:3px">📍 ' + escHtml(c.address_legal) + '</div>' : ''}
        </td>
        <td style="padding: 10px 12px">
          ${vatBadge}
          <div style="font-size:.74rem; color:var(--text-3); margin-top:4px">Ставка НДС: <b>${rate}%</b></div>
        </td>
        <td style="padding: 10px 12px">
          <div style="font-weight:600; font-size:.85rem">${escHtml(dirStr)}</div>
          <div style="font-size:.74rem; color:var(--text-3); margin-top:2px">На основании: <b>${escHtml(basisStr)}</b></div>
          ${c.phone ? '<div style="font-size:.73rem; color:var(--text-3); margin-top:2px">📞 ' + escHtml(c.phone) + '</div>' : ''}
        </td>
        <td style="padding: 10px 12px">
          <div style="font-weight:600; font-size:.82rem">${escHtml(c.bank_name || '—')}</div>
          <div style="font-size:.72rem; font-family:monospace; color:var(--text-3); margin-top:2px">БИК: ${escHtml(c.bik || '—')}</div>
          <div style="font-size:.72rem; font-family:monospace; color:var(--text-2); margin-top:2px">Р/с: ${escHtml(c.account_pay || '—')}</div>
        </td>
        <td style="padding: 10px 12px; text-align:right; white-space:nowrap">
          <button class="btn btn-sm" onclick="copyContractorRequisites(${c.id})" title="Скопировать карточку предприятия в буфер обмена">📋 Карточка</button>
          ${(typeof window.mobileRoleCan !== 'function' || window.mobileRoleCan('contractors_edit')) ? `<button class="btn btn-sm btn-ghost" onclick="editContractor(${c.id})" title="Редактировать реквизиты">✏️</button>` : ''}
        </td>
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <div class="card tbl-wrap">
      <table>
        <thead>
          <tr style="background:var(--bg)">
            <th>Собственная компания («Мы»)</th>
            <th>Налогообложение и НДС</th>
            <th>Руководитель и полномочия</th>
            <th>Банковские реквизиты</th>
            <th style="width:130px"></th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td colspan="5" style="text-align:center; padding:3rem; color:var(--text-3)">Собственные компании не найдены</td></tr>'}
        </tbody>
      </table>
    </div>
  `;
}
var _contractorSearchTimer = null;
function onContractorSearch(val) {
  S.contractorSearch = val;
  var clearBtn = document.getElementById('contractor_search_clear_btn');
  if (clearBtn) clearBtn.style.display = val ? 'block' : 'none';
  clearTimeout(_contractorSearchTimer);
  _contractorSearchTimer = setTimeout(function() {
    renderContractorsView();
  }, 100);
}

function clearContractorSearch() {
  S.contractorSearch = '';
  var inp = document.getElementById('contractor_search_input');
  if (inp) {
    inp.value = '';
    inp.focus();
  }
  var clearBtn = document.getElementById('contractor_search_clear_btn');
  if (clearBtn) clearBtn.style.display = 'none';
  renderContractorsView();
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. ФОРМА ДОБАВЛЕНИЯ КОНТРАГЕНТА (С АВТОПОИСКОМ ПО DADATA)
// ─────────────────────────────────────────────────────────────────────────────

function renderContractorAddForm(container, curTab) {
  var labels = {
    customer: {
      title: '🏛️ Добавить нового Заказчика',
      typeText: 'Заказчик наших услуг (Корпоративные заказчики, ОСФР и др.)',
      contractTitle: 'Генеральный договор',
      curatorPlaceholder: 'ФИО куратора Заказчика',
      btn: '+ Сохранить Заказчика'
    },
    supplier: {
      title: '📦 Добавить Поставщика материалов',
      typeText: 'Поставщик кабеля, оборудования, расходных материалов и ТМЦ',
      contractTitle: 'Договор поставки',
      curatorPlaceholder: 'Менеджер отдела продаж поставщика',
      btn: '+ Сохранить Поставщика'
    },
    logistics: {
      title: '🚚 Добавить Транспортную компанию / Логистику (ТК)',
      typeText: 'Транспортная компания (Деловые Линии, СДЭК, ПЭК, Витэка и др.) для доставки грузов и оборудования',
      contractTitle: 'Договор экспедирования / перевозки',
      curatorPlaceholder: 'Диспетчер / Контакт на терминале ТК',
      btn: '+ Сохранить ТК / Логистику'
    },
    subcontractor: {
      title: '👷 Добавить Подрядчика СМР',
      typeText: 'Монтажная организация или ИП для выполнения работ в полях',
      contractTitle: 'Договор субподряда',
      curatorPlaceholder: 'Главный инженер / Бригадир',
      btn: '+ Сохранить Подрядчика'
    },
    other_expense: {
      title: '🛠️ Добавить Контрагента (ДОПы / Аренда)',
      typeText: 'Поставщик спецтехники (автовышка, бурение), аренды инструмента, ДОП-услуг',
      contractTitle: 'Договор / Счет / Заказ',
      curatorPlaceholder: 'Диспетчер / Менеджер',
      btn: '+ Сохранить Контрагента'
    },
    own: {
      title: '🏛️ Добавить Собственное юридическое лицо группы',
      typeText: 'Юридическое лицо нашей группы («Мы») для выставления счетов и договоров',
      contractTitle: 'Внутренний приказ / Устав',
      curatorPlaceholder: 'Ответственное лицо',
      btn: '+ Сохранить Юрлицо'
    }
  };
  var curInfo = labels[curTab] || labels.subcontractor;

  container.innerHTML = `
    <div class="sec-title" style="margin-bottom:.75rem">${curInfo.title}</div>
    <div style="font-size:.82rem; color:var(--text-3); margin-bottom:1rem">${curInfo.typeText}</div>

    <!-- Блок быстрого поиска по названию / ИНН через DaData -->
    <div style="position:relative; margin-bottom:1.25rem">
      <label style="display:block; font-size:.78rem; font-weight:700; margin-bottom:4px">⚡ Быстрый поиск по названию или ИНН (DaData)</label>
      <input id="nc_search_input" type="text" placeholder="Начните вводить название компании или ИНН..."
             style="width:100%; font-weight:600; padding:9px 12px; border:1.5px solid var(--orange); border-radius:8px"
             oninput="onContractorSearchInput(this.value, 'nc')">
      <div id="nc_suggestions_box" style="display:none; position:absolute; top:100%; left:0; right:0; background:#fff; border:1.5px solid var(--orange); border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,0.15); z-index:100; max-height:240px; overflow-y:auto; margin-top:4px"></div>
    </div>

    <div style="display:grid; grid-template-columns: 1fr 1fr; gap:1.25rem; margin-bottom:1.25rem">
      <!-- Левая колонка: Основные реквизиты предприятия -->
      <div>
        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">ОПФ (форма)</label>
            <input id="nc_legal_form" type="text" placeholder="ООО / ИП / ПАО / СЗ" style="width:100%">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">Краткое наименование *</label>
            <input id="nc_name_short" type="text" placeholder="ООО 'Компания' / ИП Иванов" style="width:100%">
          </div>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Система налогообложения</label>
          <select id="nc_tax_system" style="width:100%; padding:6px; border:1px solid var(--border); border-radius:6px; font-size:.82rem">
            <option value="usn" selected>УСН (Без НДС)</option>
            <option value="osno">ОСНО (НДС 20%)</option>
            <option value="npd">Самозанятый (НПД 6%)</option>
            <option value="usn_5">УСН (НДС 5% - реформа 2025)</option>
            <option value="usn_7">УСН (НДС 7% - реформа 2025)</option>
            <option value="gph">Физлицо (ГПХ, НДФЛ 13%)</option>
          </select>
        </div>

        <div class="g2 mb">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center">
              <label style="font-size:.75rem; font-weight:600">ИНН *</label>
              <span id="nc_inn_status" style="font-size:.7rem; color:var(--text-3)">10 или 12 цифр</span>
            </div>
            <input id="nc_inn" type="text" placeholder="ИНН организации" oninput="onInnDirectInput(this.value, 'nc')">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">КПП</label>
            <input id="nc_kpp" type="text" placeholder="КПП (для юрлиц)">
          </div>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">ОГРН / ОГРНИП</label>
          <input id="nc_ogrn" type="text" placeholder="13 или 15 цифр" style="width:100%">
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Полное наименование (для договоров)</label>
          <textarea id="nc_name_full" placeholder="Полное юр. наименование предприятия" style="width:100%; min-height:48px"></textarea>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Юридический адрес регистрации</label>
          <textarea id="nc_address" placeholder="Адрес регистрации по ЕГРЮЛ/ЕГРИП" style="width:100%; min-height:48px"></textarea>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Почтовый / фактический адрес</label>
          <textarea id="nc_address_postal" placeholder="Почтовый адрес для писем и счетов" style="width:100%; min-height:44px"></textarea>
        </div>
      </div>

      <!-- Правая колонка: Подписант, договор, контакты и банк -->
      <div>
        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">Руководитель (ФИО)</label>
            <input id="nc_director" type="text" placeholder="ФИО Генерального директора" style="width:100%">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">Должность подписанта</label>
            <input id="nc_signer_position" type="text" placeholder="Директор / Генеральный директор" value="Директор" style="width:100%">
          </div>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Действует на основании</label>
          <input id="nc_acting_basis" type="text" placeholder="Устава / Доверенности №..." value="Устава" style="width:100%">
        </div>

        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">${curInfo.contractTitle}</label>
            <input id="nc_contract_number" type="text" placeholder="Номер договора">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">Дата договора</label>
            <input id="nc_contract_date" type="date">
          </div>
        </div>

        <div class="mb">
          <label style="font-size:.75rem; font-weight:600">Куратор / Ответственный контакт</label>
          <input id="nc_curator_name" type="text" placeholder="${curInfo.curatorPlaceholder}" style="width:100%">
        </div>
        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">Телефон</label>
            <input id="nc_phone" type="text" placeholder="+7 (999) 000-00-00">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">Email</label>
            <input id="nc_email" type="email" placeholder="mail@org.ru">
          </div>
        </div>

        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">Банк</label>
            <input id="nc_bank" type="text" placeholder="Название банка">
          </div>
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center">
              <label style="font-size:.75rem; font-weight:600">БИК</label>
              <span id="nc_bik_status" style="font-size:.7rem; color:var(--text-3)">9 цифр</span>
            </div>
            <input id="nc_bik" type="text" placeholder="БИК банка" oninput="onBikDirectInput(this.value, 'nc')">
          </div>
        </div>
        <div class="g2 mb">
          <div>
            <label style="font-size:.75rem; font-weight:600">Корр. счет</label>
            <input id="nc_acc_corr" type="text" placeholder="30101810...">
          </div>
          <div>
            <label style="font-size:.75rem; font-weight:600">Расчетный счет</label>
            <input id="nc_acc_pay" type="text" placeholder="40702810..." style="width:100%">
          </div>
        </div>
      </div>
    </div>

    <div style="text-align:right; border-top:1px solid var(--border); padding-top:12px">
      <button class="btn btn-ghost btn-sm" onclick="toggleContractorForm(false)" style="margin-right:8px">Отмена</button>
      <button class="btn" onclick="saveNewContractor('${curTab}')">${curInfo.btn}</button>
    </div>
  `;
}

function saveNewContractor(tabType) {
  var inn = document.getElementById('nc_inn').value.trim();
  var nameShort = document.getElementById('nc_name_short').value.trim();

  if (!inn || !nameShort) {
    return alert('ИНН и Краткое наименование обязательны!');
  }

  var data = {
    inn: inn,
    kpp: document.getElementById('nc_kpp') ? document.getElementById('nc_kpp').value.trim() : null,
    ogrn: document.getElementById('nc_ogrn') ? document.getElementById('nc_ogrn').value.trim() : null,
    legal_form: document.getElementById('nc_legal_form') ? document.getElementById('nc_legal_form').value.trim() : null,
    name_short: nameShort,
    tax_system: document.getElementById('nc_tax_system') ? document.getElementById('nc_tax_system').value : 'usn',
    name_full: document.getElementById('nc_name_full') ? document.getElementById('nc_name_full').value.trim() : null,
    type: tabType,
    address_legal: document.getElementById('nc_address') ? document.getElementById('nc_address').value.trim() : null,
    address_postal: document.getElementById('nc_address_postal') ? document.getElementById('nc_address_postal').value.trim() : null,
    director: document.getElementById('nc_director') ? document.getElementById('nc_director').value.trim() : null,
    signer_name: document.getElementById('nc_director') ? document.getElementById('nc_director').value.trim() : null,
    signer_position: document.getElementById('nc_signer_position') ? document.getElementById('nc_signer_position').value.trim() : 'Директор',
    acting_basis: document.getElementById('nc_acting_basis') ? document.getElementById('nc_acting_basis').value.trim() : 'Устава',
    contract_number: document.getElementById('nc_contract_number') ? document.getElementById('nc_contract_number').value.trim() : null,
    contract_date: document.getElementById('nc_contract_date') && document.getElementById('nc_contract_date').value ? document.getElementById('nc_contract_date').value : null,
    curator_name: document.getElementById('nc_curator_name') ? document.getElementById('nc_curator_name').value.trim() : null,
    phone: document.getElementById('nc_phone') ? document.getElementById('nc_phone').value.trim() : null,
    email: document.getElementById('nc_email') ? document.getElementById('nc_email').value.trim() : null,
    bank_name: document.getElementById('nc_bank') ? document.getElementById('nc_bank').value.trim() : null,
    bik: document.getElementById('nc_bik') ? document.getElementById('nc_bik').value.trim() : null,
    account_corr: document.getElementById('nc_acc_corr') ? document.getElementById('nc_acc_corr').value.trim() : null,
    account_pay: document.getElementById('nc_acc_pay') ? document.getElementById('nc_acc_pay').value.trim() : null,
    is_own: (tabType === 'own'),
    _prov_dadata_fields: Array.isArray(window._contractorDaDataFields) ? window._contractorDaDataFields : []
  };

  api('/contractors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }).then(function(res) {
    if (res && res.error) return alert(res.error);
    window._contractorDaDataFields = [];
    S.contractorFormOpen = false;
    api('/contractors').then(function(list) {
      S.contractors = list;
      if (tabType === 'supplier' && window._supplierReturn && typeof window.returnToMaterialSupplier === 'function') {
        if (window.returnToMaterialSupplier(res)) return;
      }
      renderApp();
    });
  });
}

function openSubcontractsForContractor(contractorId) {
  S.page = 'subcontracts';
  var c = (S.contractors || []).find(function(x){ return x.id === contractorId; });
  if (c) S.subcontractsQuery = c.name_short || c.inn || '';
  renderApp();
}
window.openSubcontractsForContractor = openSubcontractsForContractor;

function editContractor(id) {
  var c = (S.contractors || []).find(function(x){ return x.id === id; });
  if (!c) return;
  if (window.savePageScroll) window.savePageScroll('contractor_row_' + id);

  var old = document.getElementById('_edit_contractor_modal_backdrop');
  if (old) old.remove();

  var modalHtml = `
    <div class="modal-overlay modal-backdrop" id="_edit_contractor_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px">
      <div class="modal-box card" id="_edit_contractor_modal_box" style="background:#fff;border-radius:14px;max-width:840px;width:100%;max-height:92vh;display:flex;flex-direction:column;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden">
        <div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 20px;border-bottom:1.5px solid var(--border);background:#fafafa;cursor:move;user-select:none">
          <h3 class="modal-title" style="margin:0;font-size:1.05rem;display:flex;align-items:center;gap:8px">
            <span>✏️</span> <span>Редактировать карточку организации: ${escHtml(c.name_short)} (#${c.id})</span>
          </h3>
          <button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById('_edit_contractor_modal_backdrop'); if(b) b.remove();">✕</button>
        </div>

        <div class="modal-body" style="padding:18px 24px;overflow-y:auto;flex:1">
          <!-- Блок быстрого поиска по названию / ИНН через DaData -->
          <div style="position:relative; margin-bottom:1.25rem; background:#fff7ed; border:1px solid #fdba74; border-radius:10px; padding:12px 14px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <label style="font-size:.78rem; font-weight:700; color:#9a3412">⚡ Быстрое обновление реквизитов из ФНС / DaData по названию или ИНН</label>
              <span id="ec_inn_status" style="font-size:.72rem; color:#c2410c">10 или 12 цифр ИНН</span>
            </div>
            <div style="display:flex;gap:8px">
              <input id="ec_search_input" type="text" placeholder="Введите название компании или ИНН..."
                     style="flex:1; font-weight:600; padding:8px 12px; border:1.5px solid var(--orange); border-radius:8px; font-size:.86rem; background:#fff"
                     oninput="onContractorSearchInput(this.value, 'ec')">
              <button type="button" class="btn btn-sm" style="background:var(--orange);color:#fff;font-weight:700;white-space:nowrap" onclick="onInnDirectInput(document.getElementById('ec_inn').value, 'ec')">🔍 Найти в ФНС</button>
            </div>
            <div id="ec_suggestions_box" style="display:none; position:absolute; top:100%; left:0; right:0; background:#fff; border:1.5px solid var(--orange); border-radius:8px; box-shadow:0 8px 24px rgba(0,0,0,0.15); z-index:100; max-height:240px; overflow-y:auto; margin-top:4px"></div>
          </div>

          <form id="edit_contractor_form" onsubmit="saveEditedContractor(event, ${c.id})">
            <div style="display:grid; grid-template-columns: 1fr 1fr; gap:1.25rem; margin-bottom:1.25rem">
              <!-- Левая колонка: Основные реквизиты -->
              <div>
                <div class="g2 mb">
                  <div>
                    <label style="font-size:.75rem; font-weight:600">ОПФ (форма)</label>
                    <input id="ec_legal_form" type="text" value="${escHtml(c.legal_form || '')}" placeholder="ООО / ИП / ПАО" style="width:100%">
                  </div>
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Краткое наименование *</label>
                    <input id="ec_name_short" data-prov="contractor:${c.id}:name_short" type="text" required value="${escHtml(c.name_short || '')}" placeholder="ООО 'Компания' / ИП Иванов" style="width:100%">
                  </div>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Система налогообложения</label>
                  <select id="ec_tax_system" data-prov="contractor:${c.id}:tax_system" style="width:100%; padding:6px; border:1px solid var(--border); border-radius:6px; font-size:.82rem">
                    <option value="usn" ${c.tax_system === 'usn' ? 'selected' : ''}>УСН (Без НДС)</option>
                    <option value="osno" ${c.tax_system === 'osno' ? 'selected' : ''}>ОСНО (НДС 20%)</option>
                    <option value="npd" ${c.tax_system === 'npd' ? 'selected' : ''}>Самозанятый (НПД 6%)</option>
                    <option value="usn_5" ${c.tax_system === 'usn_5' ? 'selected' : ''}>УСН (НДС 5% - реформа 2025)</option>
                    <option value="usn_7" ${c.tax_system === 'usn_7' ? 'selected' : ''}>УСН (НДС 7% - реформа 2025)</option>
                    <option value="gph" ${c.tax_system === 'gph' ? 'selected' : ''}>Физлицо (ГПХ, НДФЛ 13%)</option>
                  </select>
                </div>

                <div class="g2 mb">
                  <div>
                    <label style="font-size:.75rem; font-weight:600">ИНН</label>
                    <input id="ec_inn" data-prov="contractor:${c.id}:inn" type="text" value="${escHtml(c.inn || '')}" placeholder="ИНН организации" oninput="onInnDirectInput(this.value, 'ec')">
                  </div>
                  <div>
                    <label style="font-size:.75rem; font-weight:600">КПП</label>
                    <input id="ec_kpp" data-prov="contractor:${c.id}:kpp" type="text" value="${escHtml(c.kpp || '')}" placeholder="КПП (для юрлиц)">
                  </div>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">ОГРН / ОГРНИП</label>
                  <input id="ec_ogrn" data-prov="contractor:${c.id}:ogrn" type="text" value="${escHtml(c.ogrn || '')}" placeholder="13 или 15 цифр" style="width:100%">
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Полное наименование</label>
                  <textarea id="ec_name_full" data-prov="contractor:${c.id}:name_full" placeholder="Полное юр. наименование предприятия" style="width:100%; min-height:48px">${escHtml(c.name_full || '')}</textarea>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Юридический адрес регистрации</label>
                  <textarea id="ec_address" data-prov="contractor:${c.id}:address_legal" placeholder="Адрес регистрации по ЕГРЮЛ/ЕГРИП" style="width:100%; min-height:48px">${escHtml(c.address_legal || '')}</textarea>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Почтовый / фактический адрес</label>
                  <textarea id="ec_address_postal" placeholder="Почтовый адрес для писем и счетов" style="width:100%; min-height:44px">${escHtml(c.address_postal || '')}</textarea>
                </div>
              </div>

              <!-- Правая колонка: Руководитель, банк и контакты -->
              <div>
                <div class="g2 mb">
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Руководитель (ФИО)</label>
                    <input id="ec_director" type="text" value="${escHtml(c.director || '')}" placeholder="ФИО Генерального директора" style="width:100%">
                  </div>
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Должность подписанта</label>
                    <input id="ec_signer_position" type="text" value="${escHtml(c.signer_position || 'Директор')}" placeholder="Директор" style="width:100%">
                  </div>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Действует на основании</label>
                  <input id="ec_acting_basis" type="text" value="${escHtml(c.acting_basis || 'Устава')}" placeholder="Устава / Доверенности" style="width:100%">
                </div>

                <div class="g2 mb">
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Куратор / Контактное лицо</label>
                    <input id="ec_curator_name" type="text" value="${escHtml(c.curator_name || '')}" placeholder="ФИО контактного лица" style="width:100%">
                  </div>
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Телефон</label>
                    <input id="ec_phone" type="text" value="${escHtml(c.phone || '')}" placeholder="+7 (999) 000-00-00" style="width:100%">
                  </div>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Email</label>
                  <input id="ec_email" type="email" value="${escHtml(c.email || '')}" placeholder="info@company.ru" style="width:100%">
                </div>

                <div class="g2 mb">
                  <div>
                    <label style="font-size:.75rem; font-weight:600">БИК Банка</label>
                    <input id="ec_bik" type="text" value="${escHtml(c.bik || '')}" placeholder="9 цифр" oninput="onBikDirectInput(this.value, 'ec')">
                  </div>
                  <div>
                    <label style="font-size:.75rem; font-weight:600">Банк</label>
                    <input id="ec_bank_name" type="text" value="${escHtml(c.bank_name || '')}" placeholder="Название банка" style="width:100%">
                  </div>
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Корреспондентский счет</label>
                  <input id="ec_account_corr" type="text" value="${escHtml(c.account_corr || '')}" placeholder="30101810..." style="width:100%">
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Расчетный счет</label>
                  <input id="ec_account_pay" type="text" value="${escHtml(c.account_pay || '')}" placeholder="40702810..." style="width:100%">
                </div>

                <div class="mb">
                  <label style="font-size:.75rem; font-weight:600">Комментарий / Заметки</label>
                  <input id="ec_comment" type="text" value="${escHtml(c.comment || '')}" placeholder="Дополнительная информация" style="width:100%">
                </div>
              </div>
            </div>

            <div style="display:flex;justify-content:flex-end;gap:10px;padding-top:14px;border-top:1px solid var(--border)">
              <button type="button" class="btn btn-ghost" onclick="var b=document.getElementById('_edit_contractor_modal_backdrop'); if(b) b.remove();">Отмена</button>
              <button type="submit" class="btn btn-primary" style="padding:8px 24px;font-weight:700">💾 Сохранить изменения</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;

  document.body.insertAdjacentHTML('beforeend', modalHtml);
  window._contractorDaDataFields = [];
  if (typeof window.loadEntityProvenance === 'function') window.loadEntityProvenance('contractor', c.id);

  var modalBox = document.getElementById('_edit_contractor_modal_box');
  var bEl = document.getElementById('_edit_contractor_modal_backdrop');

  if (window.makeWindowDraggableAndMinimizable && modalBox) {
    window.makeWindowDraggableAndMinimizable(modalBox, {
      title: 'Организация: ' + (c.name_short || '#' + c.id),
      icon: '🏢',
      backdrop: bEl,
      onClose: function() {
        if (bEl) bEl.remove();
        if (window.restorePageScroll) window.restorePageScroll();
      }
    });
  }
}
window.editContractor = editContractor;

function saveEditedContractor(event, id) {
  event.preventDefault();
  var payload = {
    legal_form: document.getElementById('ec_legal_form').value.trim(),
    name_short: document.getElementById('ec_name_short').value.trim(),
    tax_system: document.getElementById('ec_tax_system').value,
    inn: document.getElementById('ec_inn').value.trim(),
    kpp: document.getElementById('ec_kpp').value.trim(),
    ogrn: document.getElementById('ec_ogrn').value.trim(),
    name_full: document.getElementById('ec_name_full').value.trim(),
    address_legal: document.getElementById('ec_address').value.trim(),
    address_postal: document.getElementById('ec_address_postal').value.trim(),
    director: document.getElementById('ec_director').value.trim(),
    signer_name: document.getElementById('ec_director').value.trim(),
    signer_position: document.getElementById('ec_signer_position').value.trim(),
    acting_basis: document.getElementById('ec_acting_basis').value.trim(),
    curator_name: document.getElementById('ec_curator_name').value.trim(),
    phone: document.getElementById('ec_phone').value.trim(),
    email: document.getElementById('ec_email').value.trim(),
    bank_name: document.getElementById('ec_bank_name').value.trim(),
    bik: document.getElementById('ec_bik').value.trim(),
    account_corr: document.getElementById('ec_account_corr').value.trim(),
    account_pay: document.getElementById('ec_account_pay').value.trim(),
    comment: document.getElementById('ec_comment').value.trim(),
    _prov_dadata_fields: Array.isArray(window._contractorDaDataFields) ? window._contractorDaDataFields : []
  };

  api('/contractors/' + id, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(res) {
    if (res && res.error) return alert('Ошибка сохранения: ' + res.error);
    window._contractorDaDataFields = [];
    if (typeof window.loadEntityProvenance === 'function') window.loadEntityProvenance('contractor', id, true);
    var b = document.getElementById('_edit_contractor_modal_backdrop');
    if (b) b.remove();
    if (typeof showToast === 'function') showToast('✓ Карточка организации успешно сохранена', 'success');
    api('/contractors').then(function(list) {
      if (Array.isArray(list)) S.contractors = list;
      renderApp();
      if (window.restorePageScroll) window.restorePageScroll('contractor_row_' + id);
    });
  });
}
window.saveEditedContractor = saveEditedContractor;

async function deleteContractor(id) {
  if (!await confirmAction('Удалить организацию? Это действие нельзя отменить.')) return;
  api('/contractors/' + id, { method: 'DELETE' }).then(function(res) {
    if (res && res.error) return alert(res.error);
    S.contractors = S.contractors.filter(c => c.id !== id);
    renderApp();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. ДЕТАЛЬНАЯ КАРТОЧКА ПОДРЯДЧИКА / ПОСТАВЩИКА С МОНТАЖНИКАМИ
// ─────────────────────────────────────────────────────────────────────────────

function closeContractorDetailsModal() {
  var el = document.getElementById('_contractor_details_modal');
  if (el) el.remove();
  if (window.restorePageScroll) window.restorePageScroll();
}
window.closeContractorDetailsModal = closeContractorDetailsModal;

function viewContractorDetails(contractorId) {
  var c = (S.contractors || []).find(function(x){ return x.id === contractorId; });
  if (!c) return;
  if (window.savePageScroll) window.savePageScroll('contractor_row_' + contractorId);

  Promise.all([
    api('/contractors/' + contractorId + '/specialists').catch(() => []),
    api('/powers-of-attorney?contractorId=' + contractorId).catch(() => []),
    api('/contractors/' + contractorId + '/contracts').catch(() => []),
    api('/contractors/' + contractorId + '/org-accounts').catch(() => [])
  ]).then(function(results) {
    var specs = results[0] || [];
    var poas = results[1] || [];
    var contracts = results[2] || [];
    var orgAccounts = Array.isArray(results[3]) ? results[3] : [];

    var existing = document.getElementById('_contractor_details_modal');
    if (existing) existing.remove();

    var modal = document.createElement('div');
    modal.id = '_contractor_details_modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

    function formatRoleLabel(r) {
      var map = {
        admin: 'Админ', director: 'Директор', manager: 'ПМ', to_engineer: 'Инженер ТО',
        logistics: 'Логист', accountant: 'Бухгалтер', designer: 'Проектировщик',
        contractor_admin: 'Кабинет подрядчика', installer: 'Монтажник', worker: 'Монтажник'
      };
      return map[String(r || '').toLowerCase()] || (r || 'Пользователь');
    }

    function formatSpecialistLkBadge(s, extraNote) {
      var roleL = String(s.user_role || '').toLowerCase();
      var isOffice = ['admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer'].includes(roleL);
      if (s.user_username) {
        if (isOffice) {
          return `<span class="badge b-blue" style="font-size:.7rem;margin-left:6px" title="Привязана офисная учётная запись (роль сохранена)">🏢 Офисный ЛК: ${escHtml(s.user_username)} (${escHtml(formatRoleLabel(roleL))})${extraNote ? ' ' + escHtml(extraNote) : ''}</span>`;
        }
        return `<span class="badge b-green" style="font-size:.7rem;margin-left:6px" title="Есть учётная запись монтажника">🔑 ЛК монтажника: ${escHtml(s.user_username)}${extraNote ? ' ' + escHtml(extraNote) : ''}</span>`;
      }
      if (s.suggested_user && s.suggested_user.username) {
        return `<span class="badge b-orange" style="font-size:.7rem;margin-left:6px;background:#fef3c7;color:#92400e;border:1px solid #fcd34d" title="Аккаунт найден по ФИО, но не привязан к карточке">💡 Найден ЛК: ${escHtml(s.suggested_user.username)} (${escHtml(formatRoleLabel(s.suggested_user.role))}) — не привязан</span>`;
      }
      return '<span class="badge b-gray" style="font-size:.7rem;margin-left:6px" title="Нет привязанной учётной записи ЛК">⚪ Нет ЛК монтажника</span>';
    }

    function formatSpecialistPoaBadge(s) {
      var cnt = Number(s.active_poa_count || (Array.isArray(s.active_poas) ? s.active_poas.length : 0) || 0);
      var nums = Array.isArray(s.active_poas) ? s.active_poas.map(function(p){ return p && p.number ? ('№' + p.number) : ''; }).filter(Boolean).join(', ') : '';
      return cnt > 0
        ? `<span class="badge b-blue" style="font-size:.7rem;margin-left:4px" title="Действующие доверенности: ${escHtml(nums)}">📜 ДОВ: ${cnt}</span>`
        : '<span class="badge b-gray" style="font-size:.7rem;margin-left:4px;color:#b45309;background:#fffbeb;border:1px solid #fde68a" title="Нет действующей доверенности на этого монтажника">⚠️ Без ДОВ</span>';
    }

    var specsHtml = specs.length ? specs.map(function(s) {
      var passSnippet = s.passport_raw ? `<div style="font-size:.72rem;color:var(--text-3)">Паспорт: ${escHtml(s.passport_raw.slice(0, 40))}...</div>` : '';
      var lkBtnLabel = s.user_username ? '🔑 Настроить / сбросить ЛК' : (s.suggested_user ? '🔗 Привязать / создать ЛК' : '🔑 Создать / привязать ЛК');
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border);font-size:.85rem;gap:8px">
          <div>
            <b>${escHtml(s.full_name)}</b> <span class="t3" style="font-size:.75rem">(${escHtml(s.position || 'Монтажник')})</span>
            ${formatSpecialistLkBadge(s)}
            ${formatSpecialistPoaBadge(s)}
            ${passSnippet}
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-shrink:0">
            <div style="font-size:.8rem;color:var(--text-2)">${s.phone ? '📞 ' + escHtml(s.phone) : '—'}</div>
            <button type="button" class="btn btn-sm btn-ghost js-spec-lk-btn" data-spec-id="${Number(s.id)}">${lkBtnLabel}</button>
          </div>
        </div>
      `;
    }).join('') : '<div style="color:var(--text-3);padding:1.5rem;text-align:center;font-size:.85rem">Нет привязанных монтажников в штате</div>';

    var contractsHtml = contracts.length ? contracts.map(function(ct) {
      var dStr = ct.contract_date ? new Date(ct.contract_date).toLocaleDateString('ru') : '—';
      var plBadge = ct.price_list_name
        ? `<button type="button" class="btn btn-sm btn-ghost" style="color:var(--blue);font-size:.75rem;padding:2px 8px" onclick="viewContractPriceList(${ct.id}, '${escHtml(ct.contract_number).replace(/'/g, "\\'")}')">📋 Прайс: ${escHtml(ct.price_list_name)}</button>`
        : '<span class="t3" style="font-size:.72rem">Без прайса</span>';
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border);font-size:.85rem">
          <div>
            <b>№ ${escHtml(ct.contract_number)}</b> от ${dStr}
            <div style="font-size:.74rem;color:var(--text-3);margin-top:2px">
              Генподрядчик: <b style="color:var(--text)">${escHtml(ct.own_company_name || 'ООО "Кабельные Системы"')}</b>
            </div>
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            ${plBadge}
          </div>
        </div>
      `;
    }).join('') : '<div style="color:var(--text-3);padding:1rem;text-align:center;font-size:.85rem">Нет рамочных договоров субподряда</div>';

    var poasHtml = poas.length ? poas.map(function(p) {
      var dStr = p.valid_until ? new Date(p.valid_until).toLocaleDateString('ru') : 'Бессрочно';
      var st = p.computed_status === 'expired' ? '<span class="badge b-red">Просрочена</span>' : '<span class="badge b-green">Действует</span>';
      var supplierName = p.contractor_name || p.supplier_contractor_name || '';
      var supplierPart = supplierName ? ` (Поставщик: ${escHtml(supplierName)})` : '';
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border);font-size:.85rem">
          <div>
            <b style="font-family:monospace">№ ${escHtml(p.number)}</b> &bull; ${escHtml(p.person_name)}${supplierPart}
          </div>
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:.75rem;color:var(--text-3)">до ${dStr}</span>
            ${st}
          </div>
        </div>
      `;
    }).join('') : '<div style="color:var(--text-3);padding:1rem;text-align:center;font-size:.85rem">Нет связанных доверенностей</div>';

    var orgAccountsHtml = orgAccounts.length ? orgAccounts.map(function(acc) {
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border);font-size:.85rem;gap:8px">
          <div>
            <b>${escHtml(acc.full_name || acc.username)}</b>
            <span class="badge b-orange" style="font-size:.7rem;margin-left:6px">🏢 Логин: ${escHtml(acc.username)}</span>
            ${acc.phone ? '<div style="font-size:.72rem;color:var(--text-3)">📞 ' + escHtml(acc.phone) + '</div>' : ''}
          </div>
          <button type="button" class="btn btn-sm btn-ghost js-org-account-edit-btn" data-user-id="${Number(acc.id)}">🔑 Настроить / сбросить</button>
        </div>
      `;
    }).join('') : '<div style="color:var(--text-3);padding:.85rem;text-align:center;font-size:.83rem">Кабинет руководителя организации пока не создан</div>';

    modal.innerHTML = `
      <div style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:700px;box-shadow:0 12px 48px rgba(0,0,0,.25);max-height:90vh;display:flex;flex-direction:column">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:1rem;border-bottom:1px solid var(--border);padding-bottom:10px">
          <div>
            <h2 data-prov="contractor:${c.id}:name_short" style="margin:0;font-size:1.25rem">${escHtml(c.name_short)}</h2>
            <div style="font-size:.78rem;color:var(--text-3);margin-top:2px">
              ИНН: <b data-prov="contractor:${c.id}:inn">${escHtml(c.inn)}</b> ${c.contract_number ? '· <span data-prov="contractor:' + c.id + ':contract_number">Договор № ' + escHtml(c.contract_number) + '</span>' : ''}
            </div>
          </div>
          <button onclick="closeContractorDetailsModal()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
        </div>

        <div style="overflow-y:auto;flex:1;padding-right:4px">
          <!-- КАБИНЕТ ОРГАНИЗАЦИИ (ПОДРЯДЧИК) -->
          <div style="margin-bottom:1.25rem">
            <div style="font-weight:700;font-size:.9rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">
              <span>🏢 Кабинет организации (руководитель подрядчика)</span>
              <button type="button" class="btn btn-sm btn-primary js-org-account-add-btn">+ Создать кабинет организации</button>
            </div>
            <div style="background:var(--bg);border-radius:8px;border:1px solid var(--border);max-height:150px;overflow-y:auto">
              ${orgAccountsHtml}
            </div>
          </div>

          <!-- РАМОЧНЫЕ ДОГОВОРЫ И ПРАЙС-ЛИСТЫ СУБПОДРЯДА -->
          <div style="margin-bottom:1.5rem">
            <div style="font-weight:700;font-size:.9rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">
              <span>📑 Рамочные договоры и прайс-листы субподряда (${contracts.length} шт.)</span>
              <button class="btn btn-sm" onclick="openAddContractorContractModal(${c.id}, '${escHtml(c.name_short).replace(/'/g, "\\'")}')">+ Добавить договор</button>
            </div>
            <div style="background:var(--bg);border-radius:8px;border:1px solid var(--border);max-height:200px;overflow-y:auto">
              ${contractsHtml}
            </div>
          </div>

          <!-- БРИГАДА МОНТАЖНИКОВ ПОДРЯДЧИКА -->
          <div style="margin-bottom:1.5rem">
            <div style="font-weight:700;font-size:.9rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">
              <span>👷 Монтажники субподрядчика (${specs.length} чел.)</span>
              <button class="btn btn-sm" onclick="openAddInstallerModal(${c.id}, '${escHtml(c.name_short).replace(/'/g, "\\'")}')">+ Добавить монтажника</button>
            </div>
            <div style="background:var(--bg);border-radius:8px;border:1px solid var(--border);max-height:200px;overflow-y:auto">
              ${specsHtml}
            </div>
          </div>

          <!-- ДОВЕРЕННОСТИ -->
          <div>
            <div style="font-weight:700;font-size:.9rem;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center">
              <span>📜 Доверенности на получение груза / работы <span class="badge b-gray" style="font-size:.72rem;margin-left:4px">${poas.length} шт.</span></span>
              <button type="button" class="btn btn-sm js-add-poa-btn">+ Оформить доверенность</button>
            </div>
            <div style="background:var(--bg);border-radius:8px;border:1px solid var(--border);max-height:160px;overflow-y:auto">
              ${poasHtml}
            </div>
          </div>
        </div>

        <div style="text-align:right;margin-top:1.25rem;border-top:1px solid var(--border);padding-top:10px">
          <button onclick="closeContractorDetailsModal()" class="btn btn-sm btn-ghost">Закрыть</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    if (typeof window.loadEntityProvenance === 'function') window.loadEntityProvenance('contractor', contractorId);
    modal.addEventListener('click', function(e){ if (e.target === modal) closeContractorDetailsModal(); });
    modal.querySelectorAll('.js-spec-lk-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var sId = Number(btn.getAttribute('data-spec-id'));
        var specObj = specs.find(function(x){ return Number(x.id) === sId; });
        if (specObj) openSpecialistAccountModal(contractorId, specObj);
      });
    });
    var addPoaBtn = modal.querySelector('.js-add-poa-btn');
    if (addPoaBtn) {
      addPoaBtn.addEventListener('click', function() {
        openAddContractorPoaModal(contractorId, c.name_short, specs);
      });
    }
    var addOrgBtn = modal.querySelector('.js-org-account-add-btn');
    if (addOrgBtn) {
      addOrgBtn.addEventListener('click', function() {
        openOrgAccountModal(contractorId, c.name_short, null);
      });
    }
    modal.querySelectorAll('.js-org-account-edit-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var uId = Number(btn.getAttribute('data-user-id'));
        var accObj = orgAccounts.find(function(x){ return Number(x.id) === uId; }) || null;
        openOrgAccountModal(contractorId, c.name_short, accObj);
      });
    });
  });
}

function openOrgAccountModal(contractorId, contractorName, existingAcc) {
  var isEdit = Boolean(existingAcc);
  var title = isEdit
    ? ('🏢 Настроить кабинет «' + escHtml(contractorName) + '»')
    : ('🏢 Создать кабинет организации «' + escHtml(contractorName) + '»');

  showModal(title, [
    { key: 'username', label: 'Логин для входа в кабинет организации', value: isEdit ? (existingAcc.username || '') : '', placeholder: 'например: chaika_org', required: true },
    {
      key: 'password',
      label: isEdit ? 'Новый пароль (оставьте пустым, чтобы не менять)' : 'Пароль для входа',
      type: 'password',
      value: '',
      placeholder: 'минимум 6 символов',
      required: !isEdit
    },
    { key: 'fullName', label: 'ФИО ответственного руководителя', value: isEdit ? (existingAcc.full_name || '') : '', placeholder: 'Иванов Иван Иванович' },
    { key: 'phone', label: 'Контактный телефон', value: isEdit ? (existingAcc.phone || '') : '', placeholder: '+7 (999) 000-00-00' }
  ], function(d) {
    var payload = {
      userId: isEdit ? existingAcc.id : undefined,
      username: (d.username || '').trim(),
      fullName: (d.fullName || '').trim(),
      phone: (d.phone || '').trim()
    };
    if (d.password && d.password.trim() !== '') {
      payload.password = d.password.trim();
    }
    api('/contractors/' + contractorId + '/org-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function(res) {
      if (res && res.error) return alert(res.error);
      if (typeof showToast === 'function') showToast('✅ Кабинет организации сохранён: ' + (res.user?.username || payload.username), 'success');
      viewContractorDetails(contractorId);
      if (S.users) api('/users').then(function(list){ S.users = list; });
    }).catch(function(err) {
      alert('Ошибка сохранения кабинета: ' + (err.message || err));
    });
  });
}

function openAddContractorPoaModal(contractorId, contractorName, specs) {
  var old = document.getElementById('_contractor_poa_modal');
  if (old) old.remove();

  var todayIso = new Date().toISOString().slice(0, 10);
  var yearEndIso = new Date().getFullYear() + '-12-31';

  var specOptions = (specs || []).map(function(s) {
    var cnt = Number(s.active_poa_count || (Array.isArray(s.active_poas) ? s.active_poas.length : 0) || 0);
    return `<option value="${Number(s.id)}">${escHtml(s.full_name)} ${cnt > 0 ? '(ДОВ: ' + cnt + ')' : '(без ДОВ)'}</option>`;
  }).join('');

  var ownOptions = (S.ownCompanies || []).map(function(oc) {
    return `<option value="${escHtml(oc.name_short)}">${escHtml(oc.name_short)}</option>`;
  }).join('') || '<option value="ООО &quot;К10&quot;">ООО "К10"</option>';

  var modal = document.createElement('div');
  modal.id = '_contractor_poa_modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:10002;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';
  modal.innerHTML = `
    <div style="background:#fff;border-radius:14px;padding:1.4rem;width:100%;max-width:480px;box-shadow:0 12px 48px rgba(0,0,0,.25)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">
        <div style="font-weight:700;font-size:1.05rem">📜 Новая доверенность · ${escHtml(contractorName)}</div>
        <button type="button" class="js-poa-close" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
      </div>
      <div style="margin-bottom:.85rem">
        <label for="poa_spec_sel" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">МОНТАЖНИК / ПОДОТЧЁТНОЕ ЛИЦО *</label>
        <select id="poa_spec_sel" class="select" style="width:100%">${specOptions || '<option value="">Сначала добавьте монтажника в штат</option>'}</select>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:.85rem">
        <div>
          <label for="poa_num_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">НОМЕР ДОВЕРЕННОСТИ *</label>
          <input id="poa_num_inp" type="text" placeholder="например: ДОВ-2026/01" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:.9rem">
        </div>
        <div>
          <label for="poa_org_sel" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">ОРГАНИЗАЦИЯ-ДОВЕРИТЕЛЬ</label>
          <select id="poa_org_sel" class="select" style="width:100%">${ownOptions}</select>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:1.1rem">
        <div>
          <label for="poa_issue_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">ДАТА ВЫДАЧИ</label>
          <input id="poa_issue_inp" type="date" value="${todayIso}" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:.9rem">
        </div>
        <div>
          <label for="poa_valid_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">ДЕЙСТВУЕТ ДО</label>
          <input id="poa_valid_inp" type="date" value="${yearEndIso}" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:.9rem">
        </div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button type="button" class="btn btn-sm btn-ghost js-poa-close">Отмена</button>
        <button type="button" class="btn btn-sm btn-primary js-poa-save">💾 Сохранить доверенность</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  modal.querySelectorAll('.js-poa-close').forEach(function(b){ b.addEventListener('click', function(){ modal.remove(); }); });
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  var saveBtn = modal.querySelector('.js-poa-save');
  if (saveBtn) {
    saveBtn.addEventListener('click', function() {
      var specSel = document.getElementById('poa_spec_sel');
      var numInp = document.getElementById('poa_num_inp');
      var orgSel = document.getElementById('poa_org_sel');
      var issueInp = document.getElementById('poa_issue_inp');
      var validInp = document.getElementById('poa_valid_inp');

      var specId = specSel && specSel.value ? parseInt(specSel.value, 10) : null;
      var specObj = (specs || []).find(function(x){ return Number(x.id) === specId; });
      var numVal = numInp ? numInp.value.trim() : '';
      if (!specId || !specObj) return alert('Выберите монтажника из штата');
      if (!numVal) return alert('Укажите номер доверенности');

      saveBtn.disabled = true;
      api('/powers-of-attorney', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          number: numVal,
          person_name: specObj.full_name,
          specialist_id: specId,
          contractor_id: contractorId,
          contractor_name: contractorName,
          organization: orgSel ? orgSel.value : '',
          issue_date: issueInp && issueInp.value ? issueInp.value : null,
          valid_until: validInp && validInp.value ? validInp.value : null
        })
      }).then(function(res) {
        saveBtn.disabled = false;
        if (res && res.error) return alert(res.error);
        modal.remove();
        if (typeof showToast === 'function') showToast('✅ Доверенность № ' + numVal + ' оформлена', 'success');
        viewContractorDetails(contractorId);
        if (S.specialists) api('/specialists').then(function(list){ S.specialists = list; });
      }).catch(function(err) {
        saveBtn.disabled = false;
        alert('Ошибка сохранения доверенности: ' + (err.message || err));
      });
    });
  }
}

function openSpecialistAccountModal(contractorId, spec) {
  var hasAccount = Boolean(spec.user_username);
  var curRole = String(spec.user_role || '').toLowerCase();
  var isOfficeAcc = ['admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer'].includes(curRole);

  var old = document.getElementById('_spec_account_modal');
  if (old) old.remove();

  var title = hasAccount
    ? ('🔑 Настроить ЛК: ' + escHtml(spec.full_name))
    : ('🔑 Настроить доступ в ЛК: ' + escHtml(spec.full_name));

  var modal = document.createElement('div');
  modal.id = '_spec_account_modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:10002;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

  var suggested = spec.suggested_user || null;
  var defaultMode = (!hasAccount && suggested) ? 'link' : 'create';

  modal.innerHTML = `
    <div style="background:#fff;border-radius:14px;padding:1.4rem;width:100%;max-width:480px;box-shadow:0 12px 48px rgba(0,0,0,.25)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">
        <div style="font-weight:700;font-size:1.05rem">${title}</div>
        <button type="button" class="js-sa-close" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
      </div>
      ${isOfficeAcc ? `<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:8px;padding:8px 10px;font-size:.8rem;margin-bottom:.85rem">🏢 К карточке привязан офисный аккаунт (<b>${escHtml(spec.user_username)}</b>, роль: <b>${escHtml(curRole)}</b>). При обновлении роль сохранится.</div>` : ''}
      ${!hasAccount ? `
        <div style="margin-bottom:.85rem">
          <label for="sa_mode_sel" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">СПОСОБ НАСТРОЙКИ</label>
          <select id="sa_mode_sel" class="select" style="width:100%">
            <option value="create" ${defaultMode === 'create' ? 'selected' : ''}>🔑 Создать новый ЛК монтажника (логин и пароль)</option>
            <option value="link" ${defaultMode === 'link' ? 'selected' : ''}>🔗 Привязать существующий аккаунт из базы (роль сохранится)</option>
          </select>
        </div>
        <div id="sa_link_box" style="display:${defaultMode === 'link' ? 'block' : 'none'};margin-bottom:.85rem">
          <label for="sa_link_user_sel" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">СУЩЕСТВУЮЩИЙ АККАУНТ В СИСТЕМЕ</label>
          <select id="sa_link_user_sel" class="select" style="width:100%">
            <option value="">Загрузка списка пользователей...</option>
          </select>
          <div style="font-size:.74rem;color:var(--text-3);margin-top:4px">Если это офисный аккаунт (Админ / ПМ), его роль и права сохранятся без изменений.</div>
        </div>
      ` : ''}
      <div id="sa_creds_box" style="display:${defaultMode === 'link' ? 'none' : 'block'}">
        <div style="margin-bottom:.85rem">
          <label for="sa_username_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">ЛОГИН ДЛЯ ВХОДА В ЛК *</label>
          <input id="sa_username_inp" type="text" value="${escHtml(spec.user_username || '')}" placeholder="например: MoiseenkoA" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:.9rem">
        </div>
        <div style="margin-bottom:1rem">
          <label for="sa_password_inp" style="display:block;font-size:.76rem;font-weight:700;color:var(--text-2);margin-bottom:4px">${hasAccount ? 'НОВЫЙ ПАРОЛЬ (оставьте пустым, чтобы не менять)' : 'ПАРОЛЬ ДЛЯ ВХОДА В ЛК *'}</label>
          <input id="sa_password_inp" type="password" value="" placeholder="минимум 6 символов" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-size:.9rem">
        </div>
      </div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button type="button" class="btn btn-sm btn-ghost js-sa-close">Отмена</button>
        <button type="button" class="btn btn-sm btn-primary js-sa-save">💾 Сохранить</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  modal.querySelectorAll('.js-sa-close').forEach(function(b){ b.addEventListener('click', function(){ modal.remove(); }); });
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  var modeSel = document.getElementById('sa_mode_sel');
  var linkBox = document.getElementById('sa_link_box');
  var credsBox = document.getElementById('sa_creds_box');
  var linkUserSel = document.getElementById('sa_link_user_sel');

  if (!hasAccount && modeSel) {
    modeSel.addEventListener('change', function() {
      var isLink = modeSel.value === 'link';
      if (linkBox) linkBox.style.display = isLink ? 'block' : 'none';
      if (credsBox) credsBox.style.display = isLink ? 'none' : 'block';
    });
    api('/contractors/' + contractorId + '/unlinked-users').then(function(list) {
      if (!linkUserSel) return;
      var arr = Array.isArray(list) ? list : [];
      if (!arr.length) {
        linkUserSel.innerHTML = '<option value="">Нет непривязанных аккаунтов</option>';
        return;
      }
      linkUserSel.innerHTML = '<option value="">-- Выберите аккаунт --</option>' + arr.map(function(u) {
        var selAttr = (suggested && Number(suggested.id) === Number(u.id)) ? ' selected' : '';
        var lbl = (u.full_name || u.username) + ' · логин: ' + u.username + ' (' + u.role + ')';
        return `<option value="${Number(u.id)}"${selAttr}>${escHtml(lbl)}</option>`;
      }).join('');
    }).catch(function() {
      if (linkUserSel) linkUserSel.innerHTML = '<option value="">Ошибка загрузки списка</option>';
    });
  }

  var saveBtn = modal.querySelector('.js-sa-save');
  if (saveBtn) {
    saveBtn.addEventListener('click', function() {
      var isLinkMode = Boolean(!hasAccount && modeSel && modeSel.value === 'link');
      var payload = {};
      if (isLinkMode) {
        var uid = linkUserSel && linkUserSel.value ? parseInt(linkUserSel.value, 10) : null;
        if (!uid) return alert('Выберите существующий аккаунт из списка');
        payload = { linkUserId: uid };
      } else {
        var uInp = document.getElementById('sa_username_inp');
        var pInp = document.getElementById('sa_password_inp');
        var uname = uInp ? uInp.value.trim() : '';
        var pwd = pInp ? pInp.value.trim() : '';
        if (!uname) return alert('Укажите логин');
        if (!hasAccount && (!pwd || pwd.length < 6)) return alert('Пароль должен содержать минимум 6 символов');
        payload = { username: uname, role: spec.user_role || 'installer' };
        if (pwd) payload.password = pwd;
      }

      saveBtn.disabled = true;
      api('/contractors/' + contractorId + '/specialists/' + spec.id + '/account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      }).then(function(res) {
        saveBtn.disabled = false;
        if (res && res.error) return alert(res.error);
        modal.remove();
        viewContractorDetails(contractorId);
        if (typeof showToast === 'function') {
          showToast('✅ Доступ в ЛК сохранён: ' + (res.user?.username || payload.username || ''), 'success');
        }
        if (S.users) api('/users').then(function(list){ S.users = list; });
        if (S.specialists) api('/specialists').then(function(list){ S.specialists = list; });
      }).catch(function(err) {
        saveBtn.disabled = false;
        alert('Ошибка настройки ЛК: ' + (err.message || err));
      });
    });
  }
}

function viewContractPriceList(contractId, contractNum) {
  api('/contractor-contracts/' + contractId + '/price-list')
    .then(function(res) {
      if (res.error) throw new Error(res.error);
      var items = res.items || [];
      var ct = res.contract || {};
      var pl = res.priceList || {};

      var rows = items.map(function(it, idx) {
        var tierStr = (it.price_tier1 != null && it.price_tier2 != null)
          ? `${fmtMoney(it.price_tier1)} (1–${it.threshold_tier1}) / ${fmtMoney(it.price_tier2)} (>${it.threshold_tier1})`
          : (it.price_tier1 != null ? fmtMoney(it.price_tier1) : '—');

        return `
          <tr style="border-bottom:1px solid var(--border);font-size:.82rem">
            <td style="padding:6px 8px;color:var(--text-3);text-align:center">${idx + 1}</td>
            <td style="padding:6px 8px;font-weight:600">${escHtml(it.name)}</td>
            <td style="padding:6px 8px;text-align:center">${escHtml(it.unit || 'шт')}</td>
            <td style="padding:6px 8px;text-align:right;font-weight:700;color:var(--blue)">${tierStr}</td>
          </tr>
        `;
      }).join('');

      var pModal = document.createElement('div');
      pModal.id = '_contract_price_list_modal';
      pModal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10000;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(3px)';
      pModal.innerHTML = `
        <div style="background:#fff;border-radius:12px;padding:1.5rem;width:100%;max-width:760px;box-shadow:0 12px 48px rgba(0,0,0,.3);max-height:85vh;display:flex;flex-direction:column">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:1rem;border-bottom:1px solid var(--border);padding-bottom:10px">
            <div>
              <h3 style="margin:0;font-size:1.15rem">📋 Прайс-лист: ${escHtml(pl.name || 'Приложение №1')}</h3>
              <div style="font-size:.78rem;color:var(--text-3);margin-top:2px">
                Договор № <b>${escHtml(contractNum)}</b> · Генподрядчик: <b>${escHtml(ct.own_company_name || 'Группа')}</b>
              </div>
            </div>
            <button onclick="document.getElementById('_contract_price_list_modal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
          </div>
          <div style="overflow-y:auto;flex:1;border:1px solid var(--border);border-radius:6px">
            <table style="width:100%;border-collapse:collapse;text-align:left">
              <thead>
                <tr style="background:var(--bg);font-size:.75rem;color:var(--text-3);border-bottom:1px solid var(--border)">
                  <th style="padding:6px 8px;width:35px;text-align:center">№</th>
                  <th style="padding:6px 8px">Наименование работ / позиции</th>
                  <th style="padding:6px 8px;width:70px;text-align:center">Ед. изм.</th>
                  <th style="padding:6px 8px;width:220px;text-align:right">Тарифы (дифференцированная шкала)</th>
                </tr>
              </thead>
              <tbody>
                ${rows || '<tr><td colspan="4" style="padding:20px;text-align:center;color:var(--text-3)">В прайс-листе нет позиций</td></tr>'}
              </tbody>
            </table>
          </div>
          <div style="text-align:right;margin-top:1rem;border-top:1px solid var(--border);padding-top:8px">
            <button onclick="document.getElementById('_contract_price_list_modal').remove()" class="btn btn-sm btn-ghost">Закрыть</button>
          </div>
        </div>
      `;
      document.body.appendChild(pModal);
      pModal.addEventListener('click', function(e){ if (e.target === pModal) pModal.remove(); });
    })
    .catch(function(err) {
      alert('Ошибка загрузки прайс-листа: ' + err.message);
    });
}

function openAddContractorContractModal(contractorId, contractorName) {
  var ownOptions = (S.ownCompanies || []).map(function(oc) {
    return { value: oc.id, label: oc.name_short + ' (' + (oc.vat_mode === 'with_vat' ? 'с НДС' : 'без НДС') + ')' };
  });

  if (!ownOptions.length) {
    ownOptions = [
      { value: 1, label: 'ООО "Кабельные Системы" (с НДС)' },
      { value: 2, label: 'ООО "К10" (без НДС)' },
      { value: 3, label: 'ООО "Ультима" (СПб)' }
    ];
  }

  showModal('📑 Новый рамочный договор с «' + contractorName + '»', [
    { key: 'ownCompanyId', label: 'Наше юрлицо (Генподрядчик)', type: 'select', value: 2, options: ownOptions, required: true },
    { key: 'contractNumber', label: 'Номер договора', placeholder: 'например: К10/24-СЗ', required: true },
    { key: 'contractDate', label: 'Дата заключения договора', type: 'date', value: new Date().toISOString().slice(0, 10), required: true },
    { key: 'priceProtocol', label: 'Подключить стандартный протокол цен (Приложение №1)?', type: 'select', value: 'yes', options: [
        { value: 'yes', label: '✓ Да, создать Приложение №1 со шкалой (1–3 порта: 3000/2500 ₽, ТКШ, пробег 12 ₽/км)' },
        { value: 'no', label: 'Нет, без прайс-листа (только рамочный договор)' }
      ]
    }
  ], function(d) {
    api('/contractors/' + contractorId + '/contracts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        own_company_id: parseInt(d.ownCompanyId, 10),
        contract_number: d.contractNumber,
        contract_date: d.contractDate,
        create_standard_price_list: d.priceProtocol === 'yes'
      })
    }).then(function(res) {
      if (res && res.error) return alert(res.error);
      alert('✓ Договор успешно добавлен!');
      var oldModal = document.getElementById('_contractor_details_modal');
      if (oldModal) oldModal.remove();
      viewContractorDetails(contractorId);
    }).catch(function(err) {
      alert('Ошибка сохранения договора: ' + err.message);
    });
  });
}

function openAddInstallerModal(contractorId, contractorName, onSaved) {
  var defaultModalTitle = '👷 Новый монтажник в штат «' + contractorName + '»';
  showModal(defaultModalTitle, [
    {
      key: 'fullName',
      label: 'ФИО монтажника (полностью)',
      required: true,
      placeholder: 'Начните вводить ФИО (например: Иванов Иван)...',
      hint: '💡 При вводе ФИО система ищет специалистов в базе и автоматически подгружает статус учётной записи ЛК, телефон и паспорт',
      autocomplete: {
        minChars: 2,
        search: function(q) {
          return api('/specialists?q=' + encodeURIComponent(q) + '&limit=15');
        },
        renderItem: function(s) {
          var cName = s.contractor_name || s.organization || 'не указана';
          var hasPass = s.passport_series_number || s.passport_raw;
          var passText = s.passport_series_number ? ('🪪 Паспорт: ' + s.passport_series_number) : (hasPass ? '🪪 Паспорт заполнен' : '⚠️ Паспорт не заполнен');
          var phone = s.phone || 'Нет тел.';
          var rLower = String(s.user_role || '').toLowerCase();
          var isOff = ['admin', 'director', 'manager', 'to_engineer', 'logistics', 'accountant', 'designer'].includes(rLower);
          var accBadge = s.user_username
            ? (isOff
                ? '<span class="badge b-blue" style="font-size:.66rem">🏢 Офисный ЛК: ' + escHtml(s.user_username) + '</span>'
                : '<span class="badge b-green" style="font-size:.66rem">🔑 ЛК: ' + escHtml(s.user_username) + '</span>')
            : (s.suggested_user && s.suggested_user.username
                ? '<span class="badge b-orange" style="font-size:.66rem">💡 Аккаунт: ' + escHtml(s.suggested_user.username) + '</span>'
                : '<span class="badge b-gray" style="font-size:.66rem">⚪ Нет ЛК</span>');

          return `
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:2px">
              <strong style="color:var(--text); font-size:.85rem">${escHtml(s.full_name)}</strong>
              <div style="display:flex;gap:4px;align-items:center">
                ${accBadge}
                <span class="badge b-gray" style="font-size:.68rem">${escHtml(s.position || 'Монтажник')}</span>
              </div>
            </div>
            <div style="font-size:.75rem; color:var(--text-3); display:flex; gap:10px; align-items:center; flex-wrap:wrap">
              <span>📞 ${escHtml(phone)}</span>
              <span>${passText}</span>
              <span style="color:var(--text-2); margin-left:auto">🏢 ${escHtml(cName)}</span>
            </div>
          `;
        },
        getValue: function(s) { return s.full_name; },
        badgeText: function(s) {
          var cName = s.contractor_name || s.organization || 'не указана';
          var alreadyInStaff = (Number(s.contractor_id) === Number(contractorId));
          var accBadge = s.user_username
            ? '<span class="badge b-green" style="font-size:.72rem;margin-left:6px">🔑 Есть доступ в ЛК (логин: ' + escHtml(s.user_username) + ' — повторно не создаётся)</span>'
            : (s.suggested_user && s.suggested_user.username
                ? '<span class="badge b-orange" style="font-size:.72rem;margin-left:6px">💡 Найден аккаунт: ' + escHtml(s.suggested_user.username) + ' (' + escHtml(s.suggested_user.role) + ')</span>'
                : '<span class="badge b-gray" style="font-size:.72rem;margin-left:6px">⚪ Нет учётной записи ЛК</span>');
          var poaCnt = Number(s.active_poa_count || 0);
          var poaNums = Array.isArray(s.active_poas) ? s.active_poas.map(function(p){ return p && p.number ? ('№' + p.number) : ''; }).filter(Boolean).join(', ') : '';
          var poaBadge = poaCnt > 0
            ? '<span class="badge b-blue" style="font-size:.72rem;margin-left:6px" title="' + escHtml(poaNums || 'Действующие доверенности') + '">📜 Доверенностей: ' + poaCnt + '</span>'
            : '<span class="badge b-gray" style="font-size:.72rem;margin-left:6px">📜 Доверенностей нет</span>';
          var actionText = alreadyInStaff
            ? ('Уже в штате «' + escHtml(contractorName) + '» · данные и ЛК будут обновлены (дубль не создастся)')
            : (s.contractor_id
                ? ('Будет переведён в «' + escHtml(contractorName) + '» (ранее: ' + escHtml(cName) + ')')
                : ('Будет прикреплён к «' + escHtml(contractorName) + '»'));
          return '✓ Найден в базе (#' + s.id + '): <b>' + escHtml(s.full_name) + '</b> ' + accBadge + ' ' + poaBadge + ' · ' + actionText;
        },
        onSelect: function(s, inputs, modal) {
          modal._extraData.specialistId = s.id;
          modal._extraData.alreadyInStaff = (Number(s.contractor_id) === Number(contractorId));
          modal._extraData.hadLogin = Boolean(s.user_username);
          var titleEl = modal.querySelector('#_mtitle');
          var saveBtnEl = modal.querySelector('#_msave');
          if (titleEl) {
            titleEl.textContent = modal._extraData.alreadyInStaff
              ? ('✏️ Обновить монтажника в штате (#' + s.id + ')')
              : ('🔗 Прикрепить существующего монтажника (#' + s.id + ')');
          }
          if (saveBtnEl) {
            saveBtnEl.textContent = modal._extraData.alreadyInStaff ? 'Обновить данные' : 'Прикрепить к подрядчику';
          }
          if (inputs.phone && s.phone) inputs.phone.value = s.phone;
          if (inputs.position && s.position) inputs.position.value = s.position;
          if (inputs.employmentType && s.employment_type) inputs.employmentType.value = s.employment_type;
          if (inputs.autoNumber && s.auto_number) inputs.autoNumber.value = s.auto_number;
          if (inputs.actingBasis && s.acting_basis) inputs.actingBasis.value = s.acting_basis;
          if (inputs.passportSeriesNumber && s.passport_series_number) inputs.passportSeriesNumber.value = s.passport_series_number;
          if (inputs.passportRaw && s.passport_raw) inputs.passportRaw.value = s.passport_raw;
          if (s.user_username && inputs.username) {
            inputs.username.value = s.user_username;
            if (inputs.accountAction) inputs.accountAction.value = 'none';
          }
        },
        onClear: function(inputs, modal) {
          delete modal._extraData.specialistId;
          delete modal._extraData.alreadyInStaff;
          delete modal._extraData.hadLogin;
          var titleEl = modal.querySelector('#_mtitle');
          var saveBtnEl = modal.querySelector('#_msave');
          if (titleEl) titleEl.textContent = defaultModalTitle;
          if (saveBtnEl) saveBtnEl.textContent = 'Сохранить';
        }
      }
    },
    {
      key: 'accountAction',
      label: 'Учётная запись личного кабинета (ЛК)',
      type: 'select',
      value: 'none',
      options: [
        { value: 'none', label: '⚪ Без создания учётной записи' },
        { value: 'create', label: '🔑 Создать логин для входа в личный кабинет исполнителя' }
      ]
    },
    { key: 'username', label: 'Логин для входа в ЛК', placeholder: 'например: ivanov_ii' },
    { key: 'password', label: 'Пароль для входа в ЛК', placeholder: 'минимум 6 символов (обязательно при создании ЛК)' },
    { key: 'employmentType', label: 'Форма занятости / Статус', type: 'select', value: 'subcontractor_worker', options: [
        { value: 'subcontractor_worker', label: '👷 Монтажник субподрядчика' },
        { value: 'self_employed', label: '💼 Самозанятый (СЗ)' },
        { value: 'sole_proprietor', label: '🏛️ Индивидуальный предприниматель (ИП)' },
        { value: 'staff', label: '🏢 Штатный сотрудник' }
      ]
    },
    { key: 'position', label: 'Должность', value: 'Монтажник СКС' },
    { key: 'phone', label: 'Телефон монтажника', placeholder: '+7 (999) 000-00-00' },
    { key: 'autoNumber', label: 'Автотранспорт для допуска (марка, гос. номер)', placeholder: 'например: Газель А123ВС77' },
    { key: 'actingBasis', label: 'Основание полномочий (Устав / Доверенность)', placeholder: 'например: Доверенность №1 от 10.01.2025' },
    { key: 'passportSeriesNumber', label: 'Серия и Номер паспорта', placeholder: '5014 123456' },
    { key: 'passportRaw', label: 'Полные паспортные данные (для допуска)', type: 'textarea', placeholder: 'Кем и когда выдан, код подразделения' }
  ], function(d) {
    api('/contractors/' + contractorId + '/specialists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        specialistId: d.specialistId || null,
        fullName: d.fullName,
        phone: d.phone,
        position: d.position,
        employmentType: d.employmentType,
        autoNumber: d.autoNumber,
        actingBasis: d.actingBasis,
        passportSeriesNumber: d.passportSeriesNumber,
        passportRaw: d.passportRaw,
        createLogin: d.accountAction === 'create',
        username: d.username,
        password: d.password
      })
    }).then(function(res) {
      if (res && res.error) return alert(res.error);
      var msg = d.specialistId
        ? (d.alreadyInStaff
            ? ('✅ Данные монтажника в штате «' + contractorName + '» обновлены!')
            : ('✅ Существующий монтажник прикреплён к подрядчику «' + contractorName + '»!'))
        : ('✅ Новый монтажник создан и добавлен в штат «' + contractorName + '»!');
      if (res && res.created_user) {
        msg += ' · 🔑 ЛК: ' + res.created_user.username;
      } else if (d.hadLogin && d.username) {
        msg += ' · 🔑 ЛК: ' + d.username;
      }
      if (document.getElementById('_contractor_details_modal')) {
        viewContractorDetails(contractorId);
      }
      if (typeof showToast === 'function') showToast(msg, 'success');
      else alert(msg);
      api('/contractors').then(list => { S.contractors = list; if (S.page === 'contractors') renderApp(); });
      if (S.specialists || typeof onSaved === 'function') {
        api('/specialists').then(specs => {
          S.specialists = specs;
          if (typeof onSaved === 'function') onSaved(res, specs);
        });
      }
      if (S.users) {
        api('/users').then(list => { S.users = list; });
      }
    });
  });
}
window.openAddInstallerModal = openAddInstallerModal;

// ─────────────────────────────────────────────────────────────────────────────
// 6. DADATA ПОДСКАЗКИ
// ─────────────────────────────────────────────────────────────────────────────

function onContractorSearchInput(val, prefix) {
  prefix = prefix || 'nc';
  var box = document.getElementById(prefix + '_suggestions_box');
  if (!box) return;

  clearTimeout(contractorSearchTimeout);

  if (!val || val.trim().length < 3) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }

  contractorSearchTimeout = setTimeout(function() {
    api('/dadata/suggest-party?query=' + encodeURIComponent(val.trim())).then(function(list) {
      if (!list || !list.length) {
        box.style.display = 'none';
        box.innerHTML = '';
        return;
      }
      var itemsHtml = list.map(function(item) {
        var safeJson = encodeURIComponent(JSON.stringify(item));
        return `
          <div onclick="selectContractorSuggestion('${safeJson}','${prefix}')"
               style="padding:10px 14px; border-bottom:1px solid #f4f4f5; cursor:pointer; transition:background .12s"
               onmouseover="this.style.background='var(--orange-bg)'"
               onmouseout="this.style.background='#fff'">
            <div style="font-weight:600; font-size:.85rem; color:var(--text)">${item.name_short}</div>
            <div style="font-size:.75rem; color:var(--text-3); margin-top:2px">
              ИНН: <strong>${item.inn || '—'}</strong> ${item.address_legal ? '· ' + item.address_legal.slice(0, 45) + '...' : ''}
            </div>
          </div>
        `;
      }).join('');
      box.innerHTML = itemsHtml;
      box.style.display = 'block';
    });
  }, 300);
}

function selectContractorSuggestion(encodedJson, prefix) {
  prefix = prefix || 'nc';
  var data = JSON.parse(decodeURIComponent(encodedJson));
  var box = document.getElementById(prefix + '_suggestions_box');
  if (box) box.style.display = 'none';

  var searchInput = document.getElementById(prefix + '_search_input');
  if (searchInput) searchInput.value = data.name_short;

  if (data.inn) document.getElementById(prefix + '_inn').value = data.inn;
  if (data.kpp && document.getElementById(prefix + '_kpp')) document.getElementById(prefix + '_kpp').value = data.kpp;
  if (data.ogrn && document.getElementById(prefix + '_ogrn')) document.getElementById(prefix + '_ogrn').value = data.ogrn;
  if (data.legal_form && document.getElementById(prefix + '_legal_form')) document.getElementById(prefix + '_legal_form').value = data.legal_form;
  if (data.name_short && document.getElementById(prefix + '_name_short')) document.getElementById(prefix + '_name_short').value = data.name_short;
  if (data.name_full && document.getElementById(prefix + '_name_full')) document.getElementById(prefix + '_name_full').value = data.name_full;
  if (data.address_legal && document.getElementById(prefix + '_address')) document.getElementById(prefix + '_address').value = data.address_legal;
  if (data.address_postal && document.getElementById(prefix + '_address_postal')) document.getElementById(prefix + '_address_postal').value = data.address_postal;
  if (data.director && document.getElementById(prefix + '_director')) document.getElementById(prefix + '_director').value = data.director;
  if (data.signer_position && document.getElementById(prefix + '_signer_position')) document.getElementById(prefix + '_signer_position').value = data.signer_position;
  if (data.acting_basis && document.getElementById(prefix + '_acting_basis')) document.getElementById(prefix + '_acting_basis').value = data.acting_basis;

  var ddTracked = [];
  if (data.inn) ddTracked.push('inn');
  if (data.kpp) ddTracked.push('kpp');
  if (data.ogrn) ddTracked.push('ogrn');
  if (data.legal_form) ddTracked.push('legal_form');
  if (data.name_short) ddTracked.push('name_short');
  if (data.name_full) ddTracked.push('name_full');
  if (data.address_legal) ddTracked.push('address_legal');
  if (data.address_postal) ddTracked.push('address_postal');
  if (data.director) { ddTracked.push('director'); ddTracked.push('signer_name'); }
  if (data.signer_position) ddTracked.push('signer_position');
  window._contractorDaDataFields = ddTracked;

  var statusEl = document.getElementById(prefix + '_inn_status');
  if (statusEl && data.inn) statusEl.innerHTML = '<span style="color:var(--green)">✓ Заполнено из DaData</span>';

  [
    prefix+'_inn', prefix+'_kpp', prefix+'_ogrn', prefix+'_legal_form',
    prefix+'_name_short', prefix+'_name_full', prefix+'_address', prefix+'_address_postal',
    prefix+'_director', prefix+'_signer_position', prefix+'_acting_basis'
  ].forEach(function(id) {
    var el = document.getElementById(id);
    if (el && el.value) {
      el.style.background = '#e8f5e9';
      setTimeout(function(){ el.style.background='#fff'; }, 1500);
    }
  });
}

var innDirectTimeout = null;
function onInnDirectInput(val, prefix) {
  prefix = prefix || 'nc';
  clearTimeout(innDirectTimeout);
  var clean = (val || '').trim().replace(/\D/g, '');
  var statusEl = document.getElementById(prefix + '_inn_status');

  if (clean.length === 10 || clean.length === 12) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--orange)">Поиск в DaData...</span>';
    innDirectTimeout = setTimeout(function() {
      api('/dadata/party?inn=' + clean).then(function(party) {
        if (!party) {
          if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">Не найдено в DaData</span>';
          return;
        }
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--green)">✓ Найдено в ФНС</span>';

        var shortEl = document.getElementById(prefix + '_name_short');
        if (shortEl && (!shortEl.value || shortEl.value.trim() === '')) {
          shortEl.value = party.name_short || '';
        }
        var kppEl = document.getElementById(prefix + '_kpp');
        if (kppEl && party.kpp) kppEl.value = party.kpp;

        var ogrnEl = document.getElementById(prefix + '_ogrn');
        if (ogrnEl && party.ogrn) ogrnEl.value = party.ogrn;

        var lfEl = document.getElementById(prefix + '_legal_form');
        if (lfEl && party.legal_form) lfEl.value = party.legal_form;

        var fullEl = document.getElementById(prefix + '_name_full');
        if (fullEl && party.name_full) fullEl.value = party.name_full;

        var addrEl = document.getElementById(prefix + '_address');
        if (addrEl && party.address_legal) addrEl.value = party.address_legal;

        var postalEl = document.getElementById(prefix + '_address_postal');
        if (postalEl && party.address_postal) postalEl.value = party.address_postal;

        var dirEl = document.getElementById(prefix + '_director');
        if (dirEl && party.director) dirEl.value = party.director;

        var posEl = document.getElementById(prefix + '_signer_position');
        if (posEl && party.signer_position) posEl.value = party.signer_position;

        var basisEl = document.getElementById(prefix + '_acting_basis');
        if (basisEl && party.acting_basis) basisEl.value = party.acting_basis;

        var ddList = ['inn'];
        if (party.name_short) ddList.push('name_short');
        if (party.kpp) ddList.push('kpp');
        if (party.ogrn) ddList.push('ogrn');
        if (party.legal_form) ddList.push('legal_form');
        if (party.name_full) ddList.push('name_full');
        if (party.address_legal) ddList.push('address_legal');
        if (party.address_postal) ddList.push('address_postal');
        if (party.director) { ddList.push('director'); ddList.push('signer_name'); }
        if (party.signer_position) ddList.push('signer_position');
        window._contractorDaDataFields = ddList;

        [
          prefix + '_name_short', prefix + '_kpp', prefix + '_ogrn', prefix + '_legal_form',
          prefix + '_name_full', prefix + '_address', prefix + '_address_postal',
          prefix + '_director', prefix + '_signer_position', prefix + '_acting_basis'
        ].forEach(function(id) {
          var el = document.getElementById(id);
          if (el && el.value) {
            el.style.background = '#e8f5e9';
            setTimeout(function() { el.style.background = '#fff'; }, 1500);
          }
        });
      }).catch(function() {
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">Ошибка связи с DaData</span>';
      });
    }, 350);
  } else {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">10 или 12 цифр</span>';
  }
}

var bikDirectTimeout = null;
function onBikDirectInput(val, prefix) {
  prefix = prefix || 'nc';
  clearTimeout(bikDirectTimeout);
  var clean = (val || '').trim().replace(/\D/g, '');
  var statusEl = document.getElementById(prefix + '_bik_status');

  if (clean.length === 9) {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--orange)">Поиск банка...</span>';
    bikDirectTimeout = setTimeout(function() {
      api('/dadata/bank?bik=' + clean).then(function(bank) {
        if (!bank) {
          if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">Банк не найден</span>';
          return;
        }
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--green)">✓ Банк найден</span>';

        var bankEl = document.getElementById(prefix + '_bank');
        if (bankEl && bank.bank_name) bankEl.value = bank.bank_name;

        var corrEl = document.getElementById(prefix + '_acc_corr');
        if (corrEl && bank.account_corr) corrEl.value = bank.account_corr;

        [prefix + '_bank', prefix + '_acc_corr'].forEach(function(id) {
          var el = document.getElementById(id);
          if (el && el.value) {
            el.style.background = '#e8f5e9';
            setTimeout(function() { el.style.background = '#fff'; }, 1500);
          }
        });
      }).catch(function() {
        if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">Ошибка связи</span>';
      });
    }, 350);
  } else {
    if (statusEl) statusEl.innerHTML = '<span style="color:var(--text-3)">9 цифр</span>';
  }
}

window.onBikDirectInput = onBikDirectInput;
window.fillBankFromDaData = function(prefix) {
  prefix = prefix || 'nc';
  var inp = document.getElementById(prefix + '_bik');
  var val = inp ? inp.value : '';
  onBikDirectInput(val, prefix);
};

document.addEventListener('click', function(e) {
  var box = document.getElementById('nc_suggestions_box');
  if (box && !box.contains(e.target)) {
    box.style.display = 'none';
  }
  var portalAddBtn = e.target.closest('#btn_portal_add_spec');
  if (portalAddBtn) {
    openPortalAddSpecialistModal();
    return;
  }
  var portalRefBtn = e.target.closest('#btn_portal_refresh_team');
  if (portalRefBtn) {
    S._myTeamLoaded = false;
    S._myTeamLoading = false;
    renderApp();
    return;
  }
  var portalLkBtn = e.target.closest('.js-portal-spec-lk-btn');
  if (portalLkBtn) {
    var specId = Number(portalLkBtn.getAttribute('data-spec-id'));
    var sp = (S._myTeamSpecialists || []).find(function(x){ return Number(x.id) === specId; });
    if (sp) openPortalSpecialistAccountModal(sp);
  }
});

function loadMyTeamData(force) {
  if (!force && (S._myTeamLoaded || S._myTeamLoading)) return;
  S._myTeamLoading = true;
  api('/contractor-portal/team').then(function(res) {
    S._myTeamLoading = false;
    S._myTeamLoaded = true;
    if (res && !res.error) {
      S._myTeamContractor = res.contractor || null;
      S._myTeamSpecialists = Array.isArray(res.specialists) ? res.specialists : [];
    }
    if (S.page === 'my_team') renderApp();
  }).catch(function() {
    S._myTeamLoading = false;
    S._myTeamLoaded = true;
    if (S.page === 'my_team') renderApp();
  });
}

function openPortalAddSpecialistModal() {
  var orgName = (S._myTeamContractor && S._myTeamContractor.name_short) || 'Организация';
  showModal('👷 Новый монтажник в штат «' + escHtml(orgName) + '»', [
    { key: 'fullName', label: 'ФИО монтажника (полностью)', required: true, placeholder: 'Иванов Иван Иванович' },
    { key: 'position', label: 'Должность', value: 'Монтажник СКС' },
    { key: 'phone', label: 'Телефон', placeholder: '+7 (999) 000-00-00' },
    { key: 'autoNumber', label: 'Автомобиль (марка, госномер)', placeholder: 'Газель А123ВС77' },
    { key: 'passportSeriesNumber', label: 'Серия и номер паспорта', placeholder: '5014 123456' },
    { key: 'passportRaw', label: 'Паспортные данные (для допуска)', type: 'textarea', placeholder: 'Кем и когда выдан, код подразделения' },
    {
      key: 'accountAction',
      label: 'Личный кабинет монтажника (ЛК)',
      type: 'select',
      value: 'create',
      options: [
        { value: 'create', label: '🔑 Сразу создать логин для входа монтажника' },
        { value: 'none', label: '⚪ Без создания ЛК (только карточка в штате)' }
      ]
    },
    { key: 'username', label: 'Логин для входа', placeholder: 'например: ivanov_ii' },
    { key: 'password', label: 'Пароль (минимум 6 символов)', type: 'password', placeholder: 'минимум 6 символов' }
  ], function(d) {
    api('/contractor-portal/specialists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: d.fullName,
        position: d.position,
        phone: d.phone,
        autoNumber: d.autoNumber,
        passportSeriesNumber: d.passportSeriesNumber,
        passportRaw: d.passportRaw,
        createLogin: d.accountAction === 'create',
        username: d.username,
        password: d.password
      })
    }).then(function(res) {
      if (res && res.error) return alert(res.error);
      if (typeof showToast === 'function') showToast('✅ Монтажник добавлен в штат', 'success');
      S._myTeamLoaded = false;
      renderApp();
    }).catch(function(err) {
      alert('Ошибка добавления монтажника: ' + (err.message || err));
    });
  });
}

function openPortalSpecialistAccountModal(spec) {
  var hasAccount = Boolean(spec.user_username);
  var title = hasAccount
    ? ('🔑 Настроить / сбросить ЛК: ' + escHtml(spec.full_name))
    : ('🔑 Создать ЛК монтажника: ' + escHtml(spec.full_name));

  showModal(title, [
    { key: 'username', label: 'Логин монтажника', value: spec.user_username || '', placeholder: 'например: ivanov_ii', required: true },
    {
      key: 'password',
      label: hasAccount ? 'Новый пароль (оставьте пустым, чтобы не менять)' : 'Пароль для входа',
      type: 'password',
      value: '',
      placeholder: 'минимум 6 символов',
      required: !hasAccount
    }
  ], function(d) {
    var payload = { username: (d.username || '').trim() };
    if (d.password && d.password.trim() !== '') payload.password = d.password.trim();
    api('/contractor-portal/specialists/' + spec.id + '/account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function(res) {
      if (res && res.error) return alert(res.error);
      if (typeof showToast === 'function') showToast('✅ Доступ в ЛК сохранён: ' + (res.user?.username || payload.username), 'success');
      S._myTeamLoaded = false;
      renderApp();
    }).catch(function(err) {
      alert('Ошибка настройки ЛК: ' + (err.message || err));
    });
  });
}

function pageMyTeam() {
  loadMyTeamData(false);
  var org = S._myTeamContractor || {};
  var specs = S._myTeamSpecialists || [];
  var withLkCount = specs.filter(function(s){ return Boolean(s.user_username); }).length;

  var rowsHtml = specs.length ? specs.map(function(s) {
    var lkBadge = s.user_username
      ? '<span class="badge b-green" style="font-size:.74rem">🔑 ЛК: ' + escHtml(s.user_username) + '</span>'
      : '<span class="badge b-gray" style="font-size:.74rem">⚪ Нет ЛК</span>';
    var poas = Array.isArray(s.active_poas) ? s.active_poas : [];
    var poaBadge = poas.length
      ? '<span class="badge b-blue" style="font-size:.72rem" title="' + escHtml(poas.map(function(p){ return '№' + p.number; }).join(', ')) + '">📜 Доверенностей: ' + poas.length + '</span>'
      : '<span class="t3" style="font-size:.74rem">Нет доверенностей</span>';
    var btnLabel = s.user_username ? '🔑 Настроить / сбросить ЛК' : '🔑 Выдать доступ в ЛК';

    return `
      <tr style="border-bottom:1px solid var(--border)">
        <td style="padding:10px 12px">
          <div style="font-weight:700;font-size:.9rem;color:var(--text)">${escHtml(s.full_name)}</div>
          <div style="font-size:.76rem;color:var(--text-3)">${escHtml(s.position || 'Монтажник СКС')}</div>
        </td>
        <td style="padding:10px 12px;font-size:.82rem">
          <div>${s.phone ? '📞 ' + escHtml(s.phone) : '<span class="t3">Телефон не указан</span>'}</div>
          ${s.auto_number ? '<div style="font-size:.74rem;color:var(--text-3)">🚗 ' + escHtml(s.auto_number) + '</div>' : ''}
        </td>
        <td style="padding:10px 12px">${lkBadge}</td>
        <td style="padding:10px 12px">${poaBadge}</td>
        <td style="padding:10px 12px;text-align:right">
          <button type="button" class="btn btn-sm btn-ghost js-portal-spec-lk-btn" data-spec-id="${Number(s.id)}">${btnLabel}</button>
        </td>
      </tr>
    `;
  }).join('') : (
    '<tr><td colspan="5" style="padding:2rem;text-align:center;color:var(--text-3)">' +
      (S._myTeamLoading ? 'Загрузка штата организации…' : 'В штате вашей организации пока нет добавленных монтажников.') +
    '</td></tr>'
  );

  return `
    <div id="my_team_root">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:12px;margin-bottom:1.25rem">
        <div>
          <h1 class="page-title" style="margin:0">👷 Мои монтажники</h1>
          <div style="font-size:.85rem;color:var(--text-3);margin-top:4px">
            Организация: <b>${escHtml(org.name_short || (S.user && (S.user.contractorName || S.user.fullName)) || '—')}</b>
            ${org.inn ? ' · ИНН: <b>' + escHtml(org.inn) + '</b>' : ''}
          </div>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <button type="button" id="btn_portal_refresh_team" class="btn btn-sm btn-ghost">🔄 Обновить</button>
          <button type="button" id="btn_portal_add_spec" class="btn btn-sm btn-primary">+ Добавить монтажника</button>
        </div>
      </div>

      <div class="card p" style="margin-bottom:1rem;display:flex;gap:16px;flex-wrap:wrap;align-items:center;background:#f8fafc">
        <div>Всего в штате: <b>${specs.length}</b></div>
        <div>С доступом в ЛК: <b style="color:var(--green)">${withLkCount}</b></div>
        <div class="t3" style="font-size:.8rem">Назначить монтажника на конкретную заявку можно внутри карточки заявки на вкладке «Исполнение / СМР».</div>
      </div>

      <div class="card tbl-wrap">
        <table style="width:100%;border-collapse:collapse;text-align:left">
          <thead>
            <tr style="background:var(--bg);border-bottom:1.5px solid var(--border);font-size:.76rem;color:var(--text-3)">
              <th style="padding:10px 12px">ФИО / Должность</th>
              <th style="padding:10px 12px">Контакты и авто</th>
              <th style="padding:10px 12px">Учётная запись ЛК</th>
              <th style="padding:10px 12px">Доверенности</th>
              <th style="padding:10px 12px;text-align:right">Доступ</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}
window.pageMyTeam = pageMyTeam;
window.loadMyTeamData = loadMyTeamData;
window.openPortalAddSpecialistModal = openPortalAddSpecialistModal;
window.openPortalSpecialistAccountModal = openPortalSpecialistAccountModal;