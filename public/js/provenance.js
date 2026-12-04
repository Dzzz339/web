// ─── FIELD-LEVEL DATA LINEAGE (PROVENANCE POPOVER & X-RAY MODE) ─────────────
(function() {
  var WORKER_ROLES = ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'];
  window._provCache = window._provCache || {};
  window._provEntityCache = window._provEntityCache || {};
  var _provInFlight = {};
  window._provXrayPinned = false;

  function isOfficeUser() {
    if (typeof S === 'undefined' || !S.user) return false;
    var role = String(S.user.role || '').toLowerCase();
    return WORKER_ROLES.indexOf(role) === -1;
  }

  function esc(str) {
    if (typeof escHtml === 'function') return escHtml(str);
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtDateTimeRu(iso) {
    if (!iso) return '—';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso).slice(0, 16);
      return d.toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return String(iso).slice(0, 16);
    }
  }

  function sourceMeta(sourceType) {
    switch (String(sourceType || '').toLowerCase()) {
      case 'excel_import':
        return { icon: '📄', text: 'Импорт Excel', cls: 'prov-src-excel', badgeCls: 'prov-badge-excel' };
      case 'manual':
        return { icon: '✏️', text: 'Правка вручную', cls: 'prov-src-manual', badgeCls: 'prov-badge-manual' };
      case 'formula':
        return { icon: '🧮', text: 'Расчёт / формула', cls: 'prov-src-formula', badgeCls: 'prov-badge-formula' };
      case 'inherited':
        return { icon: '🔗', text: 'Наследование', cls: 'prov-src-inherited', badgeCls: 'prov-badge-inherited' };
      case 'dadata':
      case 'ai':
        return { icon: '🌐', text: 'Внешний источник / ИИ', cls: 'prov-src-inherited', badgeCls: 'prov-badge-inherited' };
      default:
        return { icon: 'ℹ️', text: 'Системный источник', cls: 'prov-src-fallback', badgeCls: 'prov-badge-fallback' };
    }
  }

  function getActiveTaskId() {
    if (typeof S !== 'undefined' && S.cardId) return String(S.cardId);
    return null;
  }

  function clearMarkerClasses(el) {
    el.classList.remove(
      'prov-has-data',
      'prov-src-excel',
      'prov-src-manual',
      'prov-src-formula',
      'prov-src-inherited',
      'prov-src-fallback'
    );
  }

  function lookupProvRecord(provKey, fallbackTaskId) {
    if (!provKey) return { rec: null, fallback: null };
    var parts = provKey.split(':');
    var eType = parts[0];
    var eId = parts[1];
    if (eType === 'contract' || eType === 'contractor') {
      var eCache = window._provEntityCache[eType + ':' + eId] || null;
      return {
        rec: (eCache && eCache.fields) ? (eCache.fields[provKey] || null) : null,
        fallback: (eCache && eCache.entityFallback) ? eCache.entityFallback : null
      };
    }
    var tid = (eType === 'task' && eId) ? eId : String(fallbackTaskId || getActiveTaskId() || '');
    var tCache = tid ? window._provCache[tid] : null;
    var fb = null;
    if (tCache && tCache.taskFallback && ['task', 'task_item', 'shipment', 'task_subcontract'].indexOf(eType) !== -1) {
      fb = tCache.taskFallback;
    }
    return {
      rec: (tCache && tCache.fields) ? (tCache.fields[provKey] || null) : null,
      fallback: fb
    };
  }

  function isElementEffectivelyEmpty(el) {
    if (!el) return true;
    var tag = String(el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return !el.value || !String(el.value).trim();
    }
    var txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
    return !txt || txt === '—' || txt === '-' || txt === 'Не указан' || txt === 'Не указано';
  }

  window.applyProvenanceMarkers = function(taskId) {
    if (!isOfficeUser()) return;
    var els = document.querySelectorAll('[data-prov], [data-prov-calc]');
    els.forEach(function(el) {
      clearMarkerClasses(el);
      var calcExpr = el.getAttribute('data-prov-calc');
      var provKey = el.getAttribute('data-prov');
      var resolved = lookupProvRecord(provKey, taskId);
      var rec = resolved.rec;
      var fb = resolved.fallback;
      if (rec && rec.latest) {
        var m = sourceMeta(rec.latest.source_type);
        el.classList.add('prov-has-data', m.cls);
      } else if (calcExpr) {
        el.classList.add('prov-has-data', 'prov-src-formula');
      } else if (fb && !isElementEffectivelyEmpty(el)) {
        var fm = sourceMeta(fb.sourceType);
        el.classList.add('prov-has-data', fm.cls);
      }
    });
  };

  function parseProvKeyTarget(provKey) {
    if (!provKey) return null;
    var parts = String(provKey).split(':');
    var eType = parts[0];
    var eId = parts[1];
    if (!eType || !eId) return null;
    if (eType === 'contract' || eType === 'contractor') {
      return { kind: 'entity', entityType: eType, entityId: eId, cacheKey: eType + ':' + eId };
    }
    if (eType === 'task' || eType === 'task_item' || eType === 'shipment' || eType === 'task_subcontract') {
      var tid = (eType === 'task') ? eId : getActiveTaskId();
      if (!tid) return null;
      return { kind: 'task', taskId: String(tid), cacheKey: 'task:' + String(tid) };
    }
    return null;
  }

  window.loadEntityProvenance = function(entityType, entityId, forceRefresh) {
    if (!isOfficeUser() || !entityType || !entityId) return Promise.resolve(null);
    var cacheKey = String(entityType) + ':' + String(entityId);
    if (!forceRefresh && window._provEntityCache[cacheKey]) {
      window.applyProvenanceMarkers();
      return Promise.resolve(window._provEntityCache[cacheKey]);
    }
    if (!forceRefresh && _provInFlight[cacheKey]) {
      return _provInFlight[cacheKey];
    }
    var req = api('/provenance/' + encodeURIComponent(entityType) + '/' + encodeURIComponent(entityId))
      .then(function(data) {
        delete _provInFlight[cacheKey];
        if (data && data.fields) {
          window._provEntityCache[cacheKey] = data;
          window.applyProvenanceMarkers();
        }
        return data;
      })
      .catch(function() {
        delete _provInFlight[cacheKey];
        return null;
      });
    _provInFlight[cacheKey] = req;
    return req;
  };

  window.loadTaskProvenance = function(taskId, forceRefresh) {
    if (!isOfficeUser() || !taskId) return Promise.resolve(null);
    var tid = String(taskId);
    var flightKey = 'task:' + tid;
    if (!forceRefresh && window._provCache[tid]) {
      window.applyProvenanceMarkers(tid);
      return Promise.resolve(window._provCache[tid]);
    }
    if (!forceRefresh && _provInFlight[flightKey]) {
      return _provInFlight[flightKey];
    }
    var req = api('/provenance/task/' + encodeURIComponent(tid))
      .then(function(data) {
        delete _provInFlight[flightKey];
        if (data && data.taskId) {
          window._provCache[tid] = data;
          window.applyProvenanceMarkers(tid);
        }
        return data;
      })
      .catch(function() {
        delete _provInFlight[flightKey];
        return null;
      });
    _provInFlight[flightKey] = req;
    return req;
  };

  function syncXrayBodyAndBtn() {
    var office = isOfficeUser();
    var active = Boolean(window._provXrayPinned) && office;
    if (document.body) {
      document.body.classList.toggle('prov-xray-active', active);
    }
    var btn = document.getElementById('topbar-provenance-btn');
    if (btn) {
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
  }

  window.syncProvenanceTopbar = function() {
    var topBtn = document.getElementById('topbar-provenance-btn');
    var office = isOfficeUser();
    if (topBtn) {
      topBtn.classList.toggle('prov-topbar-hidden', !office);
      if (!topBtn.dataset.provBound) {
        topBtn.dataset.provBound = '1';
        topBtn.addEventListener('click', function() {
          window.toggleProvenanceXray();
        });
      }
    }
    if (!office) {
      window._provXrayPinned = false;
      hidePopover();
    }
    syncXrayBodyAndBtn();
  };

  window.toggleProvenanceXray = function(forceState) {
    if (!isOfficeUser()) return;
    window._provXrayPinned = (typeof forceState === 'boolean') ? forceState : !window._provXrayPinned;
    if (!window._provXrayPinned) {
      hidePopover();
    }
    syncXrayBodyAndBtn();
    window.applyProvenanceMarkers(getActiveTaskId());
  };

  var _popoverEl = null;
  var _hoverTimer = null;
  var _currentTarget = null;

  function ensurePopover() {
    if (_popoverEl && document.body.contains(_popoverEl)) return _popoverEl;
    _popoverEl = document.createElement('div');
    _popoverEl.id = '_prov_popover';
    _popoverEl.className = 'prov-popover';
    _popoverEl.style.display = 'none';
    document.body.appendChild(_popoverEl);
    return _popoverEl;
  }

  function hidePopover() {
    if (_hoverTimer) {
      clearTimeout(_hoverTimer);
      _hoverTimer = null;
    }
    _currentTarget = null;
    if (_popoverEl) _popoverEl.style.display = 'none';
  }

  function renderRecordLocation(r) {
    if (!r) return '';
    var parts = [];
    if (r.source_file) parts.push('<b>' + esc(r.source_file) + '</b>');
    if (r.source_sheet) parts.push('лист «' + esc(r.source_sheet) + '»');
    if (r.source_row) parts.push('стр. ' + esc(r.source_row));
    if (r.note && !parts.length) parts.push(esc(r.note));
    return parts.join(' · ');
  }

  function buildPopoverHtml(target) {
    var calcExpr = target.getAttribute('data-prov-calc');
    var provKey = target.getAttribute('data-prov');
    var resolved = lookupProvRecord(provKey, getActiveTaskId());
    var rec = resolved.rec;
    var fbResolved = resolved.fallback;

    var blocks = [];
    if (calcExpr) {
      blocks.push(
        '<div class="prov-section">' +
          '<div class="prov-sec-head"><span class="prov-badge prov-badge-formula">🧮 Расчёт / формула</span></div>' +
          '<div class="prov-main-text">' + esc(calcExpr) + '</div>' +
        '</div>'
      );
    }

    if (rec && rec.origin) {
      var orig = rec.origin;
      var om = sourceMeta(orig.source_type);
      var origLoc = renderRecordLocation(orig);
      blocks.push(
        '<div class="prov-section">' +
          '<div class="prov-sec-head">' +
            '<span class="prov-badge ' + om.badgeCls + '">' + om.icon + ' Первоисточник: ' + esc(orig.source_label || om.text) + '</span>' +
          '</div>' +
          (origLoc ? '<div class="prov-main-text">' + origLoc + '</div>' : '') +
          '<div class="prov-meta-line">' +
            (orig.actor_name ? esc(orig.actor_name) + ' · ' : '') +
            esc(fmtDateTimeRu(orig.created_at)) +
          '</div>' +
          (orig.new_value ? '<div class="prov-val-line">Исходное значение: <code>' + esc(orig.new_value) + '</code></div>' : '') +
          (orig.note && origLoc !== esc(orig.note) ? '<div class="prov-meta-line">' + esc(orig.note) + '</div>' : '') +
        '</div>'
      );

      var histList = Array.isArray(rec.history) ? rec.history : [];
      var hasChanges = histList.length > 1 || (rec.latest && rec.latest.id !== orig.id);
      if (hasChanges) {
        var rowsHtml = histList.slice(0, 5).map(function(h) {
          var hm = sourceMeta(h.source_type);
          var prevStr = (h.prev_value !== null && h.prev_value !== undefined && h.prev_value !== '') ? esc(h.prev_value) : '—';
          var nextStr = (h.new_value !== null && h.new_value !== undefined && h.new_value !== '') ? esc(h.new_value) : '—';
          return '<div class="prov-hist-row">' +
            '<div class="prov-hist-meta">' + hm.icon + ' ' + esc(h.actor_name || 'Система') + ' · ' + esc(fmtDateTimeRu(h.created_at)) + '</div>' +
            '<div class="prov-hist-diff"><span class="prov-old">' + prevStr + '</span> → <span class="prov-new">' + nextStr + '</span></div>' +
          '</div>';
        }).join('');
        blocks.push(
          '<div class="prov-section prov-section-hist">' +
            '<div class="prov-hist-title">История изменений (последние ' + Math.min(5, histList.length) + ' из ' + esc(rec.count || histList.length) + ')</div>' +
            rowsHtml +
          '</div>'
        );
      }
    } else if (provKey && fbResolved && !isElementEffectivelyEmpty(target)) {
      var fb = fbResolved;
      var fm = sourceMeta(fb.sourceType);
      var fbParts = [];
      if (fb.sourceFile) fbParts.push('<b>' + esc(fb.sourceFile) + '</b>');
      if (fb.sourceSheet) fbParts.push('лист «' + esc(fb.sourceSheet) + '»');
      var lastBatchLine = (fb.batchFileName && fb.sourceFile && fb.batchFileName !== fb.sourceFile)
        ? ('<div class="prov-meta-line">Последний импорт: <b>' + esc(fb.batchFileName) + '</b>' + (fb.lastImportedAt ? ' · ' + esc(fmtDateTimeRu(fb.lastImportedAt)) : '') + '</div>')
        : '';
      blocks.push(
        '<div class="prov-section">' +
          '<div class="prov-sec-head"><span class="prov-badge ' + fm.badgeCls + '">' + fm.icon + ' ' + esc(fb.sourceLabel || fm.text) + '</span></div>' +
          (fbParts.length ? '<div class="prov-main-text">' + fbParts.join(' · ') + '</div>' : '<div class="prov-main-text">Зафиксированных правок по этому полю пока не было.</div>') +
          '<div class="prov-meta-line">' +
            (fb.actorName ? esc(fb.actorName) + ' · ' : '') +
            esc(fmtDateTimeRu(fb.importedAt)) +
          '</div>' +
          lastBatchLine +
        '</div>'
      );
    }

    if (!blocks.length) return '';
    return blocks.join('');
  }

  function renderPopoverContent(target, html) {
    var pop = ensurePopover();
    pop.innerHTML = html;
    pop.style.display = 'block';
    pop.style.visibility = 'hidden';

    var rect = target.getBoundingClientRect();
    var popRect = pop.getBoundingClientRect();
    var vw = window.innerWidth || 1280;
    var vh = window.innerHeight || 800;

    var top = rect.bottom + 8;
    if (top + popRect.height > vh - 12) {
      top = Math.max(10, rect.top - popRect.height - 8);
    }
    var left = rect.left;
    if (left + popRect.width > vw - 12) {
      left = Math.max(12, vw - popRect.width - 12);
    }
    pop.style.top = Math.round(top) + 'px';
    pop.style.left = Math.round(left) + 'px';
    pop.style.visibility = 'visible';
  }

  function showPopoverFor(target) {
    if (!isOfficeUser() || !target || !document.body.contains(target)) return;
    var provKey = target.getAttribute('data-prov');
    var reqInfo = parseProvKeyTarget(provKey);
    var isCached = true;
    if (reqInfo) {
      isCached = reqInfo.kind === 'entity'
        ? Boolean(window._provEntityCache[reqInfo.cacheKey])
        : Boolean(window._provCache[reqInfo.taskId]);
    }

    var html = buildPopoverHtml(target);
    if (reqInfo && !isCached) {
      var loadingHtml = (html || '') + '<div class="prov-loading-line">Загрузка источника…</div>';
      renderPopoverContent(target, loadingHtml);
      var loader = reqInfo.kind === 'entity'
        ? window.loadEntityProvenance(reqInfo.entityType, reqInfo.entityId, false)
        : window.loadTaskProvenance(reqInfo.taskId, false);
      loader.then(function() {
        if (_currentTarget !== target || !_popoverEl || _popoverEl.style.display !== 'block' || !document.body.contains(target)) {
          return;
        }
        var updatedHtml = buildPopoverHtml(target);
        if (updatedHtml) {
          renderPopoverContent(target, updatedHtml);
        } else {
          hidePopover();
        }
      });
      return;
    }

    if (!html) return;
    renderPopoverContent(target, html);
  }

  document.addEventListener('mouseover', function(ev) {
    if (!isOfficeUser() || !window._provXrayPinned || !document.body.classList.contains('prov-xray-active')) return;
    var target = ev.target && ev.target.closest ? ev.target.closest('[data-prov], [data-prov-calc]') : null;
    if (!target) return;
    if (target === _currentTarget && _popoverEl && _popoverEl.style.display === 'block') return;
    hidePopover();
    _currentTarget = target;
    _hoverTimer = setTimeout(function() {
      showPopoverFor(target);
    }, 80);
  });

  document.addEventListener('mouseout', function(ev) {
    if (!_currentTarget) return;
    var rel = ev.relatedTarget;
    if (rel && _currentTarget.contains(rel)) return;
    hidePopover();
  });

  document.addEventListener('keydown', function(ev) {
    if (!isOfficeUser()) return;
    if (ev.key === 'Escape' && window._provXrayPinned) {
      window.toggleProvenanceXray(false);
    }
  });

  window.addEventListener('blur', function() {
    hidePopover();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      window.syncProvenanceTopbar();
    });
  } else {
    window.syncProvenanceTopbar();
  }
})();
