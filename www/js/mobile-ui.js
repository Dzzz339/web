(function() {
  'use strict';

  var mobileQuery = window.matchMedia('(max-width: 768px)');
  var gridOriginals = new Map();
  var textOriginals = new Map();
  var placeholderOriginals = new Map();
  var iconBtnOriginals = new Map();
  var scanScheduled = false;
  var lastMobileState = null;
  var isSanitizing = false;
  var domObserver = null;

  var KEEP_TYPO_SET = new Set(['✔', '↗', '◀', '▶', '©', '®', '™', '↖', '↘', '↙', '↔', '↕']);
  var EMOJI_SEQ_RX = /[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]*)+/gu;
  var EMOJI_TO_ICON_KEY = {
    '🔄': 'refresh',
    '🗑': 'trash', '🗑️': 'trash',
    '✏': 'edit', '✏️': 'edit', '📝': 'edit',
    '👁': 'eye', '👁️': 'eye',
    '🔍': 'search', '🔎': 'search',
    '🧮': 'calc',
    '📄': 'fileText', '📑': 'fileText', '📃': 'fileText', '📜': 'fileText',
    '📋': 'clipboard',
    '💾': 'save',
    '📥': 'download',
    '📤': 'upload',
    '⚙': 'settings', '⚙️': 'settings', '🔧': 'settings', '🛠': 'settings', '🛠️': 'settings',
    '📞': 'phone',
    '📍': 'mapPin', '📌': 'mapPin',
    '🗺': 'map', '🗺️': 'map',
    '📷': 'camera', '📸': 'camera',
    '↩': 'undo', '↩️': 'undo',
    '🔒': 'lock',
    '🔑': 'key',
    '🚚': 'truck',
    '📦': 'box',
    '⚡': 'bolt',
    '🔀': 'chain',
    'ℹ': 'help', 'ℹ️': 'help'
  };

  function stripUiEmojis(raw) {
    if (raw == null) return '';
    var s = String(raw);
    if (!s) return s;

    // Тонкий типографский крестик и плюс вместо эмодзи-версий
    s = s.replace(/\u2716\uFE0F?/g, '✕').replace(/\u2795\uFE0F?/g, '+');

    var hadEmoji = false;
    var leadMatch = s.match(/^[ \t]*(?:[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]*)+)/u);
    var startsWithEmoji = Boolean(leadMatch && (function() {
      var core = leadMatch[0].replace(/[ \t\uFE0F\u200D]/g, '');
      return core && !Array.from(core).every(function(ch) { return KEEP_TYPO_SET.has(ch); });
    })());
    var trailMatch = s.match(/(?:[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|(?:\p{Extended_Pictographic}[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]*)+)[ \t]*$/u);
    var endsWithEmoji = Boolean(trailMatch && (function() {
      var core = trailMatch[0].replace(/[ \t\uFE0F\u200D]/g, '');
      return core && !Array.from(core).every(function(ch) { return KEEP_TYPO_SET.has(ch); });
    })());

    var out = s.replace(EMOJI_SEQ_RX, function(match) {
      var bare = match.replace(/[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]/gu, '');
      if (bare && Array.from(bare).every(function(ch) { return KEEP_TYPO_SET.has(ch); })) {
        return bare;
      }
      hadEmoji = true;
      return '';
    });

    if (!hadEmoji && out === s) return s;
    out = out.replace(/ {2,}/g, ' ');
    if (startsWithEmoji) out = out.replace(/^[ \t]+/, '');
    if (endsWithEmoji) out = out.replace(/[ \t]+$/, '');
    return out;
  }

  function isExcludedElement(el) {
    if (!el || el.nodeType !== 1) return false;
    var tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'TEXTAREA' || tag === 'CODE' || tag === 'PRE') {
      return true;
    }
    return Boolean(el.closest(
      '#desktop-preview-toolbar, #_doc_sheet, .a4-sheet, [contenteditable="true"], ' +
      '.chat-msg-text, .chat-msg-body, .chat-bubble-text, .msg-text, .chat-user-preview'
    ));
  }

  function sanitizeTree(root) {
    if (typeof document === 'undefined' || typeof document.createTreeWalker !== 'function') return;
    var scope = root || document.body;
    if (!scope) return;

    // 1. Иконочные кнопки, состоящие только из эмодзи -> дизайнерские SVG из ICONS / uiIcon
    var buttons = scope.querySelectorAll('button, a.btn, a[class*="btn"], a.mob-hub-ic');
    buttons.forEach(function(btn) {
      if (isExcludedElement(btn)) return;
      if (btn.classList.contains('mob-icon-btn-clean')) return;
      if (btn.querySelector('svg, img, .se-ic, input')) return;
      var rawTxt = (btn.textContent || '').trim();
      if (!rawTxt) return;
      var normalizedKey = rawTxt.replace(/\uFE0F/g, '');
      var iconKey = EMOJI_TO_ICON_KEY[rawTxt] || EMOJI_TO_ICON_KEY[normalizedKey];
      var stripped = stripUiEmojis(rawTxt);
      if (iconKey && (typeof window.uiIcon === 'function' || (typeof window.ICONS === 'object' && window.ICONS[iconKey]))) {
        iconBtnOriginals.set(btn, btn.innerHTML);
        btn.innerHTML = (typeof window.uiIcon === 'function')
          ? window.uiIcon(iconKey, 'se-ic-sm')
          : ('<span class="se-ic se-ic-sm" aria-hidden="true">' + window.ICONS[iconKey] + '</span>');
        btn.classList.add('mob-icon-btn-clean');
      } else if (rawTxt === '✖' || rawTxt === '✖️' || stripped === '✕') {
        iconBtnOriginals.set(btn, btn.innerHTML);
        btn.textContent = '✕';
        btn.classList.add('mob-icon-btn-clean');
      }
    });

    // 2. Текстовые узлы интерфейса (включая option в select и заголовки/бейджи)
    var walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
      acceptNode: function(node) {
        if (!node.parentElement) return NodeFilter.FILTER_REJECT;
        if (isExcludedElement(node.parentElement)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var emptyCandidates = new Set();
    var node;
    while ((node = walker.nextNode())) {
      var raw = node.nodeValue;
      if (!raw) continue;
      var cleaned = stripUiEmojis(raw);
      if (cleaned !== raw) {
        if (!textOriginals.has(node)) textOriginals.set(node, raw);
        node.nodeValue = cleaned;
        var parentEl = node.parentElement;
        if (parentEl && !cleaned.trim()) emptyCandidates.add(parentEl);
      }
    }

    // 3. Скрыть опустевшие декоративные контейнеры (например <span>👁️</span>, <span>⚠️</span>)
    emptyCandidates.forEach(function(el) {
      if (!el || !el.isConnected) return;
      var tag = el.tagName;
      if (tag !== 'SPAN' && tag !== 'DIV' && tag !== 'I' && tag !== 'EM' && tag !== 'SMALL') return;
      if (el.children.length > 0 || el.hasAttribute('onclick')) return;
      if (!(el.textContent || '').trim()) {
        el.classList.add('mob-sanitized-empty');
      }
    });

    // 4. Placeholder в input (🔍 -> векторная лупа через data-mob-search-icon)
    var inputs = scope.querySelectorAll('input[placeholder], textarea[placeholder]');
    inputs.forEach(function(inp) {
      if (isExcludedElement(inp)) return;
      var rawPh = inp.getAttribute('placeholder') || '';
      if (!rawPh) return;
      var cleanedPh = stripUiEmojis(rawPh);
      if (cleanedPh !== rawPh) {
        if (!placeholderOriginals.has(inp)) placeholderOriginals.set(inp, rawPh);
        inp.setAttribute('placeholder', cleanedPh);
        if (/^[ \t]*(?:🔍|🔎)/.test(rawPh) && inp.tagName === 'INPUT') {
          inp.setAttribute('data-mob-search-icon', '1');
        }
      }
    });
  }

  function restoreAll() {
    if (typeof document === 'undefined') return;
    iconBtnOriginals.forEach(function(origHtml, btn) {
      if (btn && btn.isConnected) btn.innerHTML = origHtml;
    });
    iconBtnOriginals.clear();

    textOriginals.forEach(function(origVal, node) {
      if (node && node.isConnected) node.nodeValue = origVal;
    });
    textOriginals.clear();

    placeholderOriginals.forEach(function(origPh, inp) {
      if (inp && inp.isConnected) {
        inp.setAttribute('placeholder', origPh);
      }
    });
    placeholderOriginals.clear();

    document.querySelectorAll('.mob-sanitized-empty').forEach(function(el) {
      el.classList.remove('mob-sanitized-empty');
    });
    document.querySelectorAll('.mob-icon-btn-clean').forEach(function(el) {
      el.classList.remove('mob-icon-btn-clean');
    });
    document.querySelectorAll('[data-mob-search-icon]').forEach(function(el) {
      el.removeAttribute('data-mob-search-icon');
    });
  }

  window.MobileUiSanitizer = {
    stripUiEmojis: stripUiEmojis,
    sanitizeTree: sanitizeTree,
    restoreAll: restoreAll
  };

  function isMobileLayout() {
    return mobileQuery.matches || document.body.classList.contains('is-native-phone') || document.body.classList.contains('in-phone-frame');
  }

  function getTableLabels(table) {
    if (!table.tHead || !table.tHead.rows.length) return [];
    return Array.from(table.tHead.rows[0].cells).map(function(cell, index) {
      var label = cell.textContent.replace(/[▲▼⇅]/g, '').trim();
      if (!label && cell.querySelector('input[type="checkbox"]')) return 'Выбор';
      return label || (index === table.tHead.rows[0].cells.length - 1 ? 'Действия' : '');
    });
  }

  function enhanceTable(table) {
    var parent = table.parentElement;
    if (parent && (parent.classList.contains('tbl-wrap') || parent.classList.contains('table-scroll') || getComputedStyle(parent).overflowX === 'auto')) {
      parent.classList.add('table-scroll');
    } else if (!table.closest('.a4-sheet')) {
      var wrapper = document.createElement('div');
      wrapper.className = 'table-scroll';
      parent.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    }

    var labels = getTableLabels(table);
    Array.from(table.tBodies).forEach(function(body) {
      Array.from(body.rows).forEach(function(row) {
        if (row.parentElement !== body) return;
        Array.from(row.cells).forEach(function(cell, index) {
          if (cell.colSpan > 1) return;
          if (!cell.hasAttribute('data-label')) cell.setAttribute('data-label', labels[index] || '');
        });
      });
    });

    var isPrimaryList = table.classList.contains('tasks-table') ||
      table.matches('#contracts_table_container > .tbl-wrap > table, #contractors_table_container > .tbl-wrap > table');
    table.classList.toggle('mobile-card-table', isMobileLayout() && isPrimaryList);
  }

  function adaptInlineGrid(element) {
    var template = element.style.gridTemplateColumns;
    if (!template || !/minmax\(\s*\d{3,}px/.test(template)) return;
    if (!gridOriginals.has(element)) gridOriginals.set(element, template);
    if (!isMobileLayout()) return;
    element.style.gridTemplateColumns = template.replace(/minmax\(\s*(\d{3,})px\s*,/g, 'minmax(min(100%, $1px),');
  }

  function restoreInlineGrids() {
    gridOriginals.forEach(function(template, element) {
      if (element.isConnected) element.style.gridTemplateColumns = template;
    });
  }

  function scanOverflow() {
    var viewportWidth = document.documentElement.clientWidth;
    document.querySelectorAll('.mobile-overflow-source').forEach(function(element) {
      element.classList.remove('mobile-overflow-source');
    });
    if (!isMobileLayout()) return [];
    var overflowing = [];
    document.querySelectorAll('body *').forEach(function(element) {
      if (element.closest('.kanban, .table-scroll, .swipe-carousel-row, .chain-steps, #_doc_toolbar, #_scheme_canvas_wrap, #desktop-preview-toolbar')) return;
      var style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'fixed') return;
      var rect = element.getBoundingClientRect();
      if (rect.width && (rect.right > viewportWidth + 1 || rect.left < -1)) {
        element.classList.add('mobile-overflow-source');
        overflowing.push({ element: element, left: Math.round(rect.left), right: Math.round(rect.right), width: Math.round(rect.width) });
      }
    });
    return overflowing;
  }

  function scan() {
    if (isSanitizing) return;
    scanScheduled = false;
    var active = isMobileLayout();
    var stateChanged = lastMobileState !== null && lastMobileState !== active;
    lastMobileState = active;
    document.body.classList.toggle('mobile-layout-active', active);
    if (!active) {
      document.body.classList.remove('mob-v2-hub-mode', 'mob-v2-full-mode', 'mob-v2-dash-active');
      if (typeof window.closeMobileHubSheet === 'function') window.closeMobileHubSheet();
    }
    document.querySelectorAll('table').forEach(enhanceTable);
    document.querySelectorAll('[style*="grid-template-columns"]').forEach(adaptInlineGrid);
    if (!active) restoreInlineGrids();
    isSanitizing = true;
    try {
      if (active) sanitizeTree(document.body);
      else restoreAll();
    } finally {
      if (domObserver && typeof domObserver.takeRecords === 'function') domObserver.takeRecords();
      isSanitizing = false;
    }
    if (document.body.classList.contains('debug-mobile-overflow')) scanOverflow();
    if (stateChanged) {
      if (typeof renderNav === 'function') renderNav();
      if (typeof renderApp === 'function' && typeof S !== 'undefined' && S.token) renderApp();
    }
  }

  function scheduleScan() {
    if (isSanitizing || scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(scan);
  }

  window.auditMobileOverflow = scanOverflow;
  window.enhanceMobileLayout = scheduleScan;
  window.toggleMobileOverflowDebug = function(enabled) {
    document.body.classList.toggle('debug-mobile-overflow', enabled !== false);
    return scanOverflow();
  };

  function closeMobileDialog(overlay) {
    if (!overlay) return;
    if (overlay._onKeyDown) document.removeEventListener('keydown', overlay._onKeyDown);
    overlay.remove();
  }

  function showMobileAlert(message) {
    var overlay = document.createElement('div');
    overlay.className = 'mobile-native-dialog mobile-alert-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Сообщение');

    var card = document.createElement('div');
    card.className = 'mobile-dialog-card';
    var text = document.createElement('div');
    text.className = 'mobile-dialog-message';
    text.textContent = String(message == null ? '' : message);
    var actions = document.createElement('div');
    actions.className = 'mobile-dialog-actions';
    var closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.className = 'btn mobile-dialog-close';
    closeButton.textContent = 'Понятно';
    actions.appendChild(closeButton);
    card.appendChild(text);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    closeButton.addEventListener('click', function() { closeMobileDialog(overlay); });
    overlay.addEventListener('click', function(e) {
      if (e.target === overlay) closeMobileDialog(overlay);
    });
    overlay._onKeyDown = function(e) {
      if (e.key === 'Escape') closeMobileDialog(overlay);
    };
    document.addEventListener('keydown', overlay._onKeyDown);
    setTimeout(function() { closeButton.focus(); }, 30);
  }

  var originalAlert = window.alert.bind(window);
  window.alert = function(message) {
    if (!isMobileLayout()) return originalAlert(message);
    showMobileAlert(message);
  };

  document.addEventListener('click', function(e) {
    if (!isMobileLayout()) return;
    var hintButton = e.target.closest('.field-hint-btn');
    if (hintButton) {
      e.preventDefault();
      e.stopPropagation();
      var wrap = hintButton.closest('.field-hint-wrap');
      if (wrap) wrap.classList.toggle('mobile-hint-open');
      return;
    }
    document.querySelectorAll('.field-hint-wrap.mobile-hint-open').forEach(function(wrap) {
      wrap.classList.remove('mobile-hint-open');
    });
    var titled = e.target.closest('[title]');
    if (!titled || e.target.closest('button, a, input, select, textarea, label, [onclick]')) return;
    var hint = titled.getAttribute('title');
    if (hint) showMobileAlert(hint);
  });

  document.addEventListener('DOMContentLoaded', function() {
    scan();
    domObserver = new MutationObserver(scheduleScan);
    domObserver.observe(document.body, { childList: true, subtree: true });
    if (document.body.classList.contains('debug-mobile-overflow')) scanOverflow();
  });

  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', scan);
  else mobileQuery.addListener(scan);

  if (new URLSearchParams(window.location.search).get('debugOverflow') === '1') {
    document.addEventListener('DOMContentLoaded', function() {
      document.body.classList.add('debug-mobile-overflow');
      scanOverflow();
    });
  }
})();
