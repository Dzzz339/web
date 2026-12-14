/**
 * Единый переиспользуемый modal-picker для крупных справочников
 * (заказчики, контрагенты, договоры, специалисты).
 */
(function(global) {
  'use strict';

  var PAGE_SIZE = 50;
  var _pickerConfigs = Object.create(null);
  var _activeKeydownHandler = null;
  var _listenersBound = false;

  function safeEsc(str) {
    if (typeof global.escHtml === 'function') return global.escHtml(str);
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getState() {
    return (typeof global.S === 'object' && global.S) ? global.S : {};
  }

  function isValidOrgDisplayName(raw) {
    var s = String(raw == null ? '' : raw).trim();
    if (!s) return false;
    if (/^[\s\-—–._/\\,;:]+$/.test(s)) return false;
    if (/^\d+([.,]\d+)?$/.test(s)) return false;
    return true;
  }

  function normalizeOrgSortKey(raw) {
    var s = String(raw == null ? '' : raw).trim();
    s = s.replace(/^[\s"'"«»„“”()]+/, '');
    return s.toLowerCase();
  }

  function sortDirectoryItems(items) {
    return items.slice().sort(function(a, b) {
      var ka = normalizeOrgSortKey(a.sortKey != null ? a.sortKey : a.label);
      var kb = normalizeOrgSortKey(b.sortKey != null ? b.sortKey : b.label);
      return ka.localeCompare(kb, 'ru', { sensitivity: 'base' });
    });
  }

  function buildContractorSubtitle(c, includeType) {
    var parts = [];
    if (c.inn) parts.push('ИНН ' + c.inn);
    if (includeType) {
      parts.push(c.type === 'customer' ? 'Заказчик' : 'Подрядчик');
    }
    var loc = c.city || c.region || '';
    if (loc) parts.push(loc);
    var nameShort = String(c.name_short || '').trim();
    var nameFull = String(c.name_full || '').trim();
    if (nameFull && nameShort && nameFull !== nameShort) {
      parts.push(nameFull.length > 70 ? nameFull.slice(0, 70) + '…' : nameFull);
    }
    return parts.join(' · ');
  }

  function buildContractorSearchText(c, displayName) {
    return [displayName, c.name_short, c.name_full, c.inn, c.city, c.region, c.type]
      .filter(Boolean)
      .join(' ');
  }

  function getItemsForSource(source, cfg) {
    var st = getState();
    var contractors = Array.isArray(st.contractors) ? st.contractors : [];
    var contracts = Array.isArray(st.contracts) ? st.contracts : [];
    var specialists = Array.isArray(st.specialists) ? st.specialists : [];
    var currentVal = cfg && cfg.currentValue != null ? String(cfg.currentValue) : '';
    var clearVal = cfg && cfg.clearValue != null ? String(cfg.clearValue) : '';
    var items = [];
    var seen = Object.create(null);

    if (source === 'customersName') {
      contractors.forEach(function(c) {
        if (!c || c.type !== 'customer') return;
        var name = String(c.name_short || c.name_full || '').trim();
        if (!name || seen[name]) return;
        if (!isValidOrgDisplayName(name) && name !== currentVal) return;
        seen[name] = true;
        items.push({
          value: name,
          label: name,
          sortKey: name,
          subtitle: buildContractorSubtitle(c, false),
          searchText: buildContractorSearchText(c, name)
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'customersId') {
      var custPool = contractors.filter(function(c) { return c && c.type === 'customer'; });
      if (custPool.length === 0) custPool = contractors.filter(Boolean);
      custPool.forEach(function(c) {
        var val = String(c.id);
        if (seen[val]) return;
        var rawName = String(c.name_short || c.name_full || ('Контрагент #' + c.id)).trim();
        if (!isValidOrgDisplayName(rawName) && val !== currentVal) return;
        seen[val] = true;
        var label = rawName + (c.inn ? ' (ИНН ' + c.inn + ')' : '');
        items.push({
          value: val,
          label: label,
          sortKey: rawName,
          subtitle: buildContractorSubtitle(c, false),
          searchText: buildContractorSearchText(c, label)
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'subcontractors') {
      contractors.forEach(function(c) {
        if (!c || c.type === 'customer' || String(c.inn || '').indexOf('CUST-') === 0) return;
        var val = String(c.id);
        if (seen[val]) return;
        var rawName = String(c.name_short || c.name_full || ('Подрядчик #' + c.id)).trim();
        if (!isValidOrgDisplayName(rawName) && val !== currentVal) return;
        seen[val] = true;
        var label = rawName + (c.inn ? ' (ИНН ' + c.inn + ')' : '');
        items.push({
          value: val,
          label: label,
          sortKey: rawName,
          subtitle: buildContractorSubtitle(c, false),
          searchText: buildContractorSearchText(c, label)
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'contractorsId') {
      contractors.forEach(function(c) {
        if (!c) return;
        var val = String(c.id);
        if (seen[val]) return;
        var rawName = String(c.name_short || c.name_full || ('Контрагент #' + c.id)).trim();
        if (!isValidOrgDisplayName(rawName) && val !== currentVal) return;
        seen[val] = true;
        items.push({
          value: val,
          label: rawName,
          sortKey: rawName,
          subtitle: buildContractorSubtitle(c, true),
          searchText: buildContractorSearchText(c, rawName)
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'contractorsName') {
      contractors.forEach(function(c) {
        if (!c) return;
        var name = String(c.name_short || c.name_full || '').trim();
        if (!name || seen[name]) return;
        if (!isValidOrgDisplayName(name) && name !== currentVal) return;
        seen[name] = true;
        items.push({
          value: name,
          label: name,
          sortKey: name,
          subtitle: buildContractorSubtitle(c, true),
          searchText: buildContractorSearchText(c, name)
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'contracts') {
      var sortedContracts = contracts.slice().sort(function(a, b) {
        return (Number(b.id) || 0) - (Number(a.id) || 0);
      });
      sortedContracts.forEach(function(c) {
        if (!c) return;
        var val = String(c.id);
        if (seen[val]) return;
        seen[val] = true;
        var numPart = (c.internal_number ? 'Вн. № ' + c.internal_number : '') +
          (c.contract_number ? (c.internal_number ? ' (№ ' + c.contract_number + ')' : '№ ' + c.contract_number) : '');
        if (!numPart) numPart = 'Договор #' + c.id;
        var custPart = String(c.customer_name || c.customer || 'Заказчик не указан').trim();
        var subjPart = c.contract_type_summary || (c.subject ? String(c.subject).slice(0, 75) : '');
        var regPart = c.our_entity_region || c.region || '';
        var label = numPart + ' · ' + custPart;
        var subtitle = [subjPart, regPart, c.status || ''].filter(Boolean).join(' · ');
        items.push({
          value: val,
          label: label,
          subtitle: subtitle,
          searchText: [
            c.internal_number,
            c.contract_number,
            custPart,
            c.subject,
            c.contract_type_summary,
            regPart,
            c.delivery_place,
            c.our_entity_name
          ].filter(Boolean).join(' ')
        });
      });
    } else if (source === 'specialists') {
      specialists.forEach(function(sp) {
        if (!sp) return;
        var val = String(sp.id);
        if (seen[val]) return;
        var fullName = String(sp.full_name || ('Специалист #' + sp.id)).trim();
        if (!fullName) return;
        seen[val] = true;
        var label = fullName + (sp.contractor_name ? ' (' + sp.contractor_name + ')' : '');
        items.push({
          value: val,
          label: label,
          sortKey: fullName,
          subtitle: [sp.contractor_name || '', sp.phone || ''].filter(Boolean).join(' · '),
          searchText: [fullName, sp.contractor_name, sp.phone].filter(Boolean).join(' ')
        });
      });
      items = sortDirectoryItems(items);
    } else if (source === 'contractFilterCustomers') {
      var rawCustomers = [];
      if (st.contractFilterOptions && Array.isArray(st.contractFilterOptions.customers)) {
        rawCustomers = st.contractFilterOptions.customers;
      } else {
        rawCustomers = contracts.map(function(c) { return c && (c.customer_name || c.customer); });
      }
      rawCustomers.forEach(function(raw) {
        var name = String(raw == null ? '' : raw).trim();
        if (!name || seen[name]) return;
        if (!isValidOrgDisplayName(name) && name !== currentVal) return;
        seen[name] = true;
        items.push({
          value: name,
          label: name,
          sortKey: name,
          subtitle: '',
          searchText: name
        });
      });
      items = sortDirectoryItems(items);
    }

    if (cfg && cfg.extraItem && cfg.extraItem.value != null) {
      var extraVal = String(cfg.extraItem.value);
      if (extraVal !== '' && extraVal !== clearVal && !seen[extraVal]) {
        items.unshift({
          value: extraVal,
          label: String(cfg.extraItem.label || extraVal),
          subtitle: String(cfg.extraItem.subtitle || ''),
          searchText: String(cfg.extraItem.searchText || cfg.extraItem.label || extraVal)
        });
      }
    }

    return items;
  }

  function findFieldElements(id) {
    var hidden = document.getElementById(id);
    var wrap = hidden && typeof hidden.closest === 'function'
      ? hidden.closest('[data-dir-picker-wrap]')
      : null;
    if (!wrap) return { hidden: hidden, wrap: null, trigger: null, labelEl: null, clearBtn: null };
    return {
      hidden: hidden,
      wrap: wrap,
      trigger: wrap.querySelector('.dir-picker-trigger'),
      labelEl: wrap.querySelector('.dir-picker-label'),
      clearBtn: wrap.querySelector('.dir-picker-clear')
    };
  }

  function resolveLabelForValue(cfg, value) {
    var valStr = value == null ? '' : String(value);
    var clearVal = cfg && cfg.clearValue != null ? String(cfg.clearValue) : '';
    if (valStr === '' || valStr === clearVal) return '';
    var list = getItemsForSource(cfg.source, {
      currentValue: valStr,
      clearValue: clearVal,
      extraItem: cfg.extraItem
    });
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].value) === valStr) return list[i].label;
    }
    return valStr;
  }

  function invokeOnChange(cfg, value, item) {
    if (!cfg || !cfg.onChange) return;
    if (typeof cfg.onChange === 'function') {
      cfg.onChange(value, item || null);
      return;
    }
    if (typeof cfg.onChange === 'string' && typeof global[cfg.onChange] === 'function') {
      global[cfg.onChange](value, item || null);
    }
  }

  function setDirectoryPickerValue(id, value, displayLabel, opts) {
    var cfg = _pickerConfigs[id] || { id: id, clearValue: '', allowClear: true };
    var clearVal = cfg.clearValue != null ? String(cfg.clearValue) : '';
    var valStr = value == null ? clearVal : String(value);
    var parts = findFieldElements(id);
    if (!parts.hidden) return false;

    parts.hidden.value = valStr;

    var hasVal = (valStr !== '' && valStr !== clearVal);
    var resolved = '';
    if (hasVal) {
      resolved = (displayLabel != null && String(displayLabel).trim() !== '')
        ? String(displayLabel)
        : (cfg.source ? resolveLabelForValue(cfg, valStr) : valStr);
    }

    if (parts.labelEl) {
      parts.labelEl.textContent = hasVal ? resolved : (cfg.placeholder || '— Выберите —');
      parts.labelEl.classList.toggle('is-placeholder', !hasVal);
    }
    if (parts.trigger) {
      parts.trigger.title = hasVal ? resolved : (cfg.title || cfg.placeholder || 'Выбор из справочника');
    }
    if (parts.wrap) {
      parts.wrap.classList.toggle('has-value', hasVal);
    }
    if (parts.clearBtn) {
      var canClear = cfg.allowClear !== false && !cfg.disabled && hasVal;
      parts.clearBtn.hidden = !canClear;
    }

    if (opts && opts.triggerChange) {
      parts.hidden.dispatchEvent(new Event('change', { bubbles: true }));
      invokeOnChange(cfg, valStr, opts.item || null);
    }
    return true;
  }

  function renderDirectoryPickerField(opts) {
    var cfg = Object.assign({
      id: '',
      source: '',
      value: '',
      label: '',
      placeholder: '— Выберите —',
      title: 'Выбор из справочника',
      searchPlaceholder: 'Поиск по названию, ИНН, номеру...',
      clearValue: '',
      allowClear: true,
      disabled: false,
      required: false,
      ariaLabel: '',
      extraClass: '',
      extraItem: null,
      onChange: null
    }, opts || {});

    if (!cfg.id) return '';
    _pickerConfigs[cfg.id] = cfg;

    var clearVal = cfg.clearValue != null ? String(cfg.clearValue) : '';
    var valStr = cfg.value == null ? clearVal : String(cfg.value);
    var hasVal = (valStr !== '' && valStr !== clearVal);
    var displayLabel = '';

    if (hasVal) {
      displayLabel = (cfg.label != null && String(cfg.label).trim() !== '')
        ? String(cfg.label)
        : resolveLabelForValue(cfg, valStr);
    }

    var wrapClasses = ['dir-picker-field'];
    if (cfg.extraClass) wrapClasses.push(cfg.extraClass);
    if (cfg.disabled) wrapClasses.push('is-disabled');
    if (hasVal) wrapClasses.push('has-value');

    var labelClasses = ['dir-picker-label'];
    if (!hasVal) labelClasses.push('is-placeholder');

    var shownText = hasVal ? displayLabel : cfg.placeholder;
    var showClear = cfg.allowClear !== false && !cfg.disabled && hasVal;
    var ariaAttr = cfg.ariaLabel || cfg.title || cfg.placeholder;

    return '<div class="' + safeEsc(wrapClasses.join(' ')) + '" data-dir-picker-wrap="' + safeEsc(cfg.id) + '">' +
      '<input type="hidden" id="' + safeEsc(cfg.id) + '" value="' + safeEsc(valStr) + '"' +
        (cfg.required ? ' data-required="true"' : '') + '>' +
      '<button type="button" class="dir-picker-trigger" data-dir-picker-open="' + safeEsc(cfg.id) + '"' +
        (cfg.disabled ? ' disabled' : '') +
        ' aria-label="' + safeEsc(ariaAttr) + '"' +
        ' title="' + safeEsc(shownText) + '">' +
        '<span class="' + labelClasses.join(' ') + '">' + safeEsc(shownText) + '</span>' +
        '<span class="dir-picker-caret" aria-hidden="true">▾</span>' +
      '</button>' +
      '<button type="button" class="dir-picker-clear" data-dir-picker-clear="' + safeEsc(cfg.id) + '"' +
        (showClear ? '' : ' hidden') +
        ' aria-label="Очистить выбор" title="Очистить">&times;</button>' +
    '</div>';
  }

  function closeDirectoryPicker(restoreFocusId) {
    var existing = document.getElementById('dir-picker-overlay');
    if (existing) existing.remove();
    if (_activeKeydownHandler) {
      document.removeEventListener('keydown', _activeKeydownHandler, true);
      _activeKeydownHandler = null;
    }
    if (restoreFocusId) {
      var parts = findFieldElements(restoreFocusId);
      if (parts.trigger && !parts.trigger.disabled) {
        parts.trigger.focus();
      }
    }
  }

  function openDirectoryPicker(idOrConfig) {
    var cfg = typeof idOrConfig === 'string' ? _pickerConfigs[idOrConfig] : idOrConfig;
    if (!cfg || cfg.disabled) return;

    closeDirectoryPicker(null);

    var hidden = document.getElementById(cfg.id);
    var currentValue = hidden ? String(hidden.value) : String(cfg.value || '');
    var clearVal = cfg.clearValue != null ? String(cfg.clearValue) : '';
    var allItems = getItemsForSource(cfg.source, {
      currentValue: currentValue,
      clearValue: clearVal,
      extraItem: cfg.extraItem
    });

    var overlay = document.createElement('div');
    overlay.id = 'dir-picker-overlay';
    overlay.className = 'dir-picker-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', cfg.title || 'Выбор из справочника');

    var hasVal = (currentValue !== '' && currentValue !== clearVal);
    var showFooterClear = cfg.allowClear !== false && hasVal;

    overlay.innerHTML =
      '<div class="dir-picker-modal">' +
        '<div class="dir-picker-header">' +
          '<h3 class="dir-picker-title">' + safeEsc(cfg.title || 'Выбор из справочника') + '</h3>' +
          '<button type="button" class="dir-picker-close" aria-label="Закрыть">&times;</button>' +
        '</div>' +
        '<div class="dir-picker-search-wrap">' +
          '<input type="search" class="dir-picker-search" placeholder="' + safeEsc(cfg.searchPlaceholder || 'Поиск...') + '" autocomplete="off">' +
          '<div class="dir-picker-meta"></div>' +
        '</div>' +
        '<div class="dir-picker-list" role="listbox"></div>' +
        (showFooterClear
          ? '<div class="dir-picker-footer">' +
              '<button type="button" class="btn btn-sm btn-ghost dir-picker-reset-btn">Сбросить выбор</button>' +
            '</div>'
          : '') +
      '</div>';

    document.body.appendChild(overlay);

    var searchInput = overlay.querySelector('.dir-picker-search');
    var metaEl = overlay.querySelector('.dir-picker-meta');
    var listEl = overlay.querySelector('.dir-picker-list');
    var closeBtn = overlay.querySelector('.dir-picker-close');
    var resetBtn = overlay.querySelector('.dir-picker-reset-btn');

    var filteredItems = allItems;
    var visibleLimit = PAGE_SIZE;
    var activeIndex = 0;

    function filterItems(query) {
      var q = String(query || '').trim().toLowerCase();
      if (!q) return allItems;
      var tokens = q.split(/\s+/).filter(Boolean);
      return allItems.filter(function(item) {
        var hay = String(item.searchText || (item.label + ' ' + (item.subtitle || ''))).toLowerCase();
        for (var i = 0; i < tokens.length; i++) {
          if (hay.indexOf(tokens[i]) === -1) return false;
        }
        return true;
      });
    }

    function selectItem(item) {
      closeDirectoryPicker(cfg.id);
      setDirectoryPickerValue(cfg.id, item.value, item.label, { triggerChange: true, item: item });
    }

    function updateActiveHighlight() {
      var nodes = listEl.querySelectorAll('.dir-picker-item');
      nodes.forEach(function(node, idx) {
        var isActive = idx === activeIndex;
        node.classList.toggle('is-active', isActive);
        if (isActive && typeof node.scrollIntoView === 'function') {
          node.scrollIntoView({ block: 'nearest' });
        }
      });
    }

    function renderList() {
      var total = filteredItems.length;
      var shown = Math.min(total, visibleLimit);

      if (total === 0) {
        metaEl.textContent = 'Ничего не найдено (всего в справочнике: ' + allItems.length + ')';
        listEl.innerHTML = '<div class="dir-picker-empty">По вашему запросу ничего не найдено</div>';
        activeIndex = -1;
        return;
      }

      if (total > shown) {
        metaEl.textContent = 'Показано ' + shown + ' из ' + total + ' — уточните поиск';
      } else {
        metaEl.textContent = 'Найдено: ' + total;
      }

      var frag = document.createDocumentFragment();
      for (var i = 0; i < shown; i++) {
        var item = filteredItems[i];
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dir-picker-item';
        btn.setAttribute('role', 'option');
        btn.dataset.dirIndex = String(i);
        var isSelected = String(item.value) === currentValue;
        btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        if (isSelected) btn.classList.add('is-selected');
        if (i === activeIndex) btn.classList.add('is-active');

        var titleSpan = document.createElement('span');
        titleSpan.className = 'dir-picker-item-title';
        titleSpan.textContent = item.label;
        btn.appendChild(titleSpan);

        if (item.subtitle) {
          var subSpan = document.createElement('span');
          subSpan.className = 'dir-picker-item-sub';
          subSpan.textContent = item.subtitle;
          btn.appendChild(subSpan);
        }

        frag.appendChild(btn);
      }

      if (total > shown) {
        var moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'dir-picker-more';
        moreBtn.textContent = 'Показать ещё ' + Math.min(PAGE_SIZE, total - shown) + ' (осталось ' + (total - shown) + ')';
        moreBtn.addEventListener('click', function() {
          visibleLimit += PAGE_SIZE;
          renderList();
        });
        frag.appendChild(moreBtn);
      }

      listEl.innerHTML = '';
      listEl.appendChild(frag);
    }

    searchInput.addEventListener('input', function() {
      filteredItems = filterItems(searchInput.value);
      visibleLimit = PAGE_SIZE;
      activeIndex = filteredItems.length ? 0 : -1;
      renderList();
    });

    listEl.addEventListener('click', function(e) {
      var itemBtn = e.target.closest('.dir-picker-item');
      if (!itemBtn) return;
      var idx = parseInt(itemBtn.dataset.dirIndex, 10);
      if (Number.isFinite(idx) && filteredItems[idx]) {
        selectItem(filteredItems[idx]);
      }
    });

    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) closeDirectoryPicker(cfg.id);
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function() { closeDirectoryPicker(cfg.id); });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', function() {
        closeDirectoryPicker(cfg.id);
        setDirectoryPickerValue(cfg.id, clearVal, '', { triggerChange: true, item: null });
      });
    }

    _activeKeydownHandler = function(e) {
      if (!document.getElementById('dir-picker-overlay')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeDirectoryPicker(cfg.id);
        return;
      }
      var maxRendered = Math.min(filteredItems.length, visibleLimit);
      if (!maxRendered) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        activeIndex = (activeIndex + 1) % maxRendered;
        updateActiveHighlight();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        activeIndex = (activeIndex <= 0) ? (maxRendered - 1) : (activeIndex - 1);
        updateActiveHighlight();
      } else if (e.key === 'Enter' && document.activeElement === searchInput) {
        if (activeIndex >= 0 && filteredItems[activeIndex]) {
          e.preventDefault();
          selectItem(filteredItems[activeIndex]);
        }
      }
    };
    document.addEventListener('keydown', _activeKeydownHandler, true);

    renderList();
    setTimeout(function() {
      if (searchInput && document.body.contains(searchInput)) searchInput.focus();
    }, 0);
  }

  function bindGlobalListeners() {
    if (_listenersBound) return;
    _listenersBound = true;
    document.addEventListener('click', function(e) {
      var clearBtn = e.target.closest('[data-dir-picker-clear]');
      if (clearBtn) {
        e.preventDefault();
        e.stopPropagation();
        var clearId = clearBtn.getAttribute('data-dir-picker-clear');
        var clearCfg = _pickerConfigs[clearId];
        if (!clearCfg || clearCfg.disabled) return;
        var clearVal = clearCfg.clearValue != null ? String(clearCfg.clearValue) : '';
        setDirectoryPickerValue(clearId, clearVal, '', { triggerChange: true, item: null });
        return;
      }

      var openBtn = e.target.closest('[data-dir-picker-open]');
      if (openBtn) {
        e.preventDefault();
        if (openBtn.disabled) return;
        var openId = openBtn.getAttribute('data-dir-picker-open');
        openDirectoryPicker(openId);
      }
    });
  }

  bindGlobalListeners();

  global.isValidOrgDisplayName = isValidOrgDisplayName;
  global.normalizeOrgSortKey = normalizeOrgSortKey;
  global.renderDirectoryPickerField = renderDirectoryPickerField;
  global.openDirectoryPicker = openDirectoryPicker;
  global.closeDirectoryPicker = closeDirectoryPicker;
  global.setDirectoryPickerValue = setDirectoryPickerValue;
})(window);
