// www/js/mobile-gestures.js — Жест Pull-to-Refresh для мобильных экранов
(function(global) {
  'use strict';

  var DEFAULT_THRESHOLD = 68;
  var DEFAULT_MAX_PULL = 110;
  var _initialized = false;
  var _refreshing = false;
  var _pullState = {
    tracking: false,
    startY: 0,
    startX: 0,
    offset: 0,
    ready: false
  };

  function canStartPull(params) {
    var p = params || {};
    return Boolean(
      p.isMobileActive &&
      Number(p.scrollTop) <= 2 &&
      !p.insideModal &&
      !p.insideHorizontalScroll
    );
  }

  function computePullState(deltaY, threshold, maxPull) {
    var th = typeof threshold === 'number' && threshold > 0 ? threshold : DEFAULT_THRESHOLD;
    var cap = typeof maxPull === 'number' && maxPull > 0 ? maxPull : DEFAULT_MAX_PULL;
    var dy = Number(deltaY) || 0;
    var damped = Math.min(cap, Math.max(0, Math.round(dy * 0.5)));
    return {
      active: dy > 6,
      offset: damped,
      progress: Math.min(1, Math.max(0, damped / th)),
      ready: damped >= th
    };
  }

  function ensureIndicator() {
    var doc = global.document;
    if (!doc || !doc.body) return null;
    var el = doc.getElementById('mob-ptr-indicator');
    if (el) return el;
    el = doc.createElement('div');
    el.id = 'mob-ptr-indicator';
    el.className = 'mob-ptr-indicator';
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<span class="mob-ptr-spinner"></span><span class="mob-ptr-label">Потяните для обновления</span>';
    doc.body.appendChild(el);
    return el;
  }

  function updateIndicatorVisual(opts) {
    var el = ensureIndicator();
    if (!el) return;
    var lbl = el.querySelector('.mob-ptr-label');
    if (opts.refreshing) {
      el.classList.add('is-visible', 'is-refreshing');
      el.classList.remove('is-ready');
      el.style.transform = '';
      if (lbl) lbl.textContent = 'Обновление…';
      return;
    }
    el.classList.remove('is-refreshing');
    if (!opts.active || opts.offset <= 6) {
      el.classList.remove('is-visible', 'is-ready');
      el.style.transform = '';
      if (lbl) lbl.textContent = 'Потяните для обновления';
      return;
    }
    el.classList.add('is-visible');
    if (opts.ready) {
      el.classList.add('is-ready');
      if (lbl) lbl.textContent = 'Отпустите для обновления';
    } else {
      el.classList.remove('is-ready');
      if (lbl) lbl.textContent = 'Потяните для обновления';
    }
    var translateY = Math.min(36, Math.max(0, Math.round(opts.offset * 0.4)));
    el.style.transform = 'translate(-50%, ' + translateY + 'px)';
  }

  function refreshActiveView() {
    if (_refreshing) return Promise.resolve();
    _refreshing = true;
    updateIndicatorVisual({ refreshing: true });

    var state = global.S || (typeof S !== 'undefined' ? S : {});
    var workPromise;

    try {
      if (state.outboxCount > 0 && typeof global.manualSync === 'function') {
        workPromise = Promise.resolve(global.manualSync());
      } else if (state.page === 'chat') {
        var jobs = [];
        if (typeof global.reloadChatList === 'function') {
          jobs.push(Promise.resolve(global.reloadChatList()));
        }
        if (state.activeRoomId && typeof global.openChatRoom === 'function') {
          jobs.push(Promise.resolve(global.openChatRoom(state.activeRoomId)));
        }
        workPromise = jobs.length ? Promise.all(jobs) : Promise.resolve();
      } else if (typeof global.fetchFreshServerData === 'function') {
        workPromise = Promise.resolve(global.fetchFreshServerData());
      } else {
        workPromise = Promise.resolve();
      }
    } catch (e) {
      workPromise = Promise.reject(e);
    }

    function finish() {
      _refreshing = false;
      setTimeout(function() {
        updateIndicatorVisual({ active: false, offset: 0, refreshing: false });
      }, 180);
    }

    return Promise.resolve(workPromise).then(function(res) {
      finish();
      return res;
    }, function() {
      finish();
    });
  }

  function isBlockingContainer(target) {
    if (!target || typeof target.closest !== 'function') return { insideModal: false, insideHorizontalScroll: false };
    var modalEl = target.closest(
      '.modal-backdrop.open, .mob-modal-overlay, #modal_id_moderation, #modal_id_checklist, #_mmodal, ' +
      '.mob-filters-sheet.open, .mob-card-drawer.open, #mob-bottom-drawer.open, .mob-v2-sheet-overlay.is-open, #_scheme_editor_modal'
    );
    var horizEl = target.closest('.swipe-carousel-row, .chain-steps');
    var innerScroll = target.closest('#chat-messages, .task-chat-messages, .mob-card-tab-pane, .mob-modal-scroll-body');
    var innerScrolled = Boolean(innerScroll && innerScroll.scrollTop > 2);
    return {
      insideModal: Boolean(modalEl || innerScrolled),
      insideHorizontalScroll: Boolean(horizEl)
    };
  }

  function getMainScrollTop(target) {
    var doc = global.document;
    var mainEl = doc ? doc.querySelector('.main') : null;
    var mainTop = mainEl ? mainEl.scrollTop : 0;
    var winTop = global.scrollY || (doc && doc.documentElement ? doc.documentElement.scrollTop : 0) || 0;
    var pane = target && typeof target.closest === 'function' ? target.closest('.page') : null;
    var paneTop = pane ? pane.scrollTop : 0;
    return Math.max(mainTop, winTop, paneTop);
  }

  function bindTouchEvents() {
    var doc = global.document;
    if (!doc) return;

    doc.addEventListener('touchstart', function(e) {
      if (_refreshing || !e.touches || e.touches.length !== 1) return;
      var body = doc.body;
      var isMobile = Boolean(body && body.classList.contains('mobile-layout-active'));
      var guards = isBlockingContainer(e.target);
      var ok = canStartPull({
        isMobileActive: isMobile,
        scrollTop: getMainScrollTop(e.target),
        insideModal: guards.insideModal,
        insideHorizontalScroll: guards.insideHorizontalScroll
      });
      _pullState.tracking = ok;
      _pullState.startY = e.touches[0].clientY;
      _pullState.startX = e.touches[0].clientX;
      _pullState.offset = 0;
      _pullState.ready = false;
    }, { passive: true });

    doc.addEventListener('touchmove', function(e) {
      if (!_pullState.tracking || _refreshing || !e.touches || e.touches.length !== 1) return;
      var dy = e.touches[0].clientY - _pullState.startY;
      var dx = Math.abs(e.touches[0].clientX - _pullState.startX);
      if (dy <= 0 || dx > dy) {
        if (_pullState.offset > 0) {
          _pullState.offset = 0;
          _pullState.ready = false;
          updateIndicatorVisual({ active: false, offset: 0 });
        }
        return;
      }
      if (getMainScrollTop(e.target) > 2) {
        _pullState.tracking = false;
        updateIndicatorVisual({ active: false, offset: 0 });
        return;
      }
      var st = computePullState(dy);
      _pullState.offset = st.offset;
      _pullState.ready = st.ready;
      updateIndicatorVisual({ active: st.active, offset: st.offset, ready: st.ready });
    }, { passive: true });

    function onTouchEnd() {
      if (!_pullState.tracking) return;
      var shouldRefresh = _pullState.ready && !_refreshing;
      _pullState.tracking = false;
      _pullState.offset = 0;
      _pullState.ready = false;
      if (shouldRefresh) {
        refreshActiveView();
      } else {
        updateIndicatorVisual({ active: false, offset: 0 });
      }
    }

    doc.addEventListener('touchend', onTouchEnd, { passive: true });
    doc.addEventListener('touchcancel', onTouchEnd, { passive: true });
  }

  function init() {
    if (_initialized) return;
    _initialized = true;
    ensureIndicator();
    bindTouchEvents();
  }

  global.MobilePullToRefresh = {
    canStartPull: canStartPull,
    computePullState: computePullState,
    refreshActiveView: refreshActiveView,
    triggerRefresh: refreshActiveView,
    init: init
  };

  // ─── ГОРИЗОНТАЛЬНЫЙ СВАЙП ДЛЯ ВКЛАДОК И ПОДСЕКЦИЙ (v2.1.6) ──────────────────
  var SWIPE_MIN_DIST = 48;
  var SWIPE_FLICK_DIST = 28;
  var SWIPE_FLICK_MS = 220;
  var SWIPE_AXIS_RATIO = 1.35;
  var SWIPE_MAX_DY = 95;
  var _swipeInitDone = false;
  var _swipeState = {
    tracking: false,
    locked: false,
    startX: 0,
    startY: 0,
    startAt: 0,
    target: null,
    previewEls: []
  };

  function decideSwipeDirection(dx, dy, dtMs, opts) {
    var cfg = opts || {};
    var minDist = cfg.minDistance || SWIPE_MIN_DIST;
    var flickDist = cfg.flickDistance || SWIPE_FLICK_DIST;
    var flickMaxMs = cfg.flickMaxMs || SWIPE_FLICK_MS;
    var ratio = cfg.ratio || SWIPE_AXIS_RATIO;
    var maxDy = cfg.maxDy || SWIPE_MAX_DY;
    var absDx = Math.abs(Number(dx) || 0);
    var absDy = Math.abs(Number(dy) || 0);
    var dt = Number(dtMs) || 0;
    if (absDy > maxDy) return null;
    if (absDx <= absDy * ratio) return null;
    if (absDx >= minDist || (absDx >= flickDist && dt > 0 && dt <= flickMaxMs)) {
      return dx < 0 ? 'next' : 'prev';
    }
    return null;
  }

  function computeStepIndex(currentIndex, total, direction) {
    var idx = Number(currentIndex);
    var count = Number(total);
    if (!Number.isFinite(idx) || !Number.isFinite(count) || count < 2) return null;
    if (direction === 'next') return idx < count - 1 ? idx + 1 : null;
    if (direction === 'prev') return idx > 0 ? idx - 1 : null;
    return null;
  }

  function canStartHorizontalSwipe(params) {
    var p = params || {};
    return Boolean(
      p.isMobileActive &&
      !p.insideModal &&
      !p.insideHorizontalScroller &&
      !p.insideRangeOrCanvas &&
      (p.touchCount === undefined || p.touchCount === 1)
    );
  }

  function isElVisibleForSwipe(el) {
    if (!el || !global.getComputedStyle) return false;
    var st = global.getComputedStyle(el);
    return Boolean(st && st.display !== 'none' && st.visibility !== 'hidden');
  }

  function inspectSwipeGuards(target) {
    var doc = global.document;
    if (!target || typeof target.closest !== 'function') {
      return { insideModal: false, insideHorizontalScroller: false, insideRangeOrCanvas: false };
    }
    var modalEl = target.closest(
      '.modal-backdrop.open, .mob-modal-overlay, #modal_id_moderation, #modal_id_checklist, #_mmodal, ' +
      '.mob-filters-sheet.open, .mob-card-drawer.open, #mob-bottom-drawer.open, .mob-v2-sheet-overlay.is-open, ' +
      '#_scheme_editor_modal, .mob-doc-modal-overlay, .smr-price-picker-overlay, .xlsx-preview-overlay, .smr-add-menu'
    );
    var openModal = doc && doc.querySelector(
      '.modal-backdrop.open, .mob-modal-overlay, #modal_id_moderation, #modal_id_checklist, #_mmodal, ' +
      '.mob-v2-sheet-overlay.is-open, #_scheme_editor_modal, .mob-doc-modal-overlay, .smr-price-picker-overlay, .xlsx-preview-overlay'
    );
    var explicitHoriz = target.closest('.swipe-carousel-row, .chain-steps, #portsTableBody, .kj-table tbody, .kj-mob-pager, .kanban');
    var tableWrap = target.closest('.table-scroll, .smr-spec-wrap, .smr-tp-wrap');
    var overflowHoriz = Boolean(tableWrap && tableWrap.scrollWidth > tableWrap.clientWidth + 4);
    var rangeOrCanvas = Boolean(
      target.closest('input[type="range"], canvas, #_scheme_canvas_wrap, textarea, [contenteditable="true"]') ||
      ((target.tagName === 'INPUT' || target.tagName === 'SELECT') && doc && doc.activeElement === target)
    );
    return {
      insideModal: Boolean(modalEl || openModal),
      insideHorizontalScroller: Boolean(explicitHoriz || overflowHoriz),
      insideRangeOrCanvas: rangeOrCanvas
    };
  }

  function resolveSwipeHost(target) {
    var doc = global.document;
    if (!doc || !target || typeof target.closest !== 'function') return null;
    var state = global.S || (typeof S !== 'undefined' ? S : {});

    var smrPane = target.closest('#cardTabPane-items');
    if (smrPane && isElVisibleForSwipe(smrPane) && !target.closest('#mobSmrSecTabs')) {
      var smrBtns = Array.prototype.slice.call(doc.querySelectorAll('#mobSmrSecTabs .mob-sec-tab[data-smr-tab]')).filter(isElVisibleForSwipe);
      var smrCur = smrBtns.findIndex(function(b) { return b.classList.contains('active'); });
      var activeKey = smrCur >= 0 ? smrBtns[smrCur].getAttribute('data-smr-tab') : '';
      var smrPreview = [];
      if (activeKey === 'spec' || activeKey === 'order' || activeKey === 'tp') {
        smrPreview = Array.prototype.slice.call(smrPane.querySelectorAll('[data-smr-part="' + activeKey + '"]')).filter(isElVisibleForSwipe);
      } else if (activeKey) {
        var activeBlock = smrPane.querySelector('[data-smr-slide="' + activeKey + '"]');
        if (activeBlock && isElVisibleForSwipe(activeBlock)) smrPreview = [activeBlock];
      }
      return {
        kind: 'smr',
        buttons: smrBtns,
        currentIndex: smrCur,
        previewEls: smrPreview,
        activate: function(idx, dir) {
          var key = smrBtns[idx] && smrBtns[idx].getAttribute('data-smr-tab');
          if (key && typeof global.setMobileSmrSlide === 'function') {
            return global.setMobileSmrSlide(key, { fromSwipe: true, direction: dir });
          }
          if (smrBtns[idx]) smrBtns[idx].click();
          return true;
        }
      };
    }

    var finPane = target.closest('#cardTabPane-finance');
    if (finPane && isElVisibleForSwipe(finPane) && !target.closest('#mobFinSecTabs')) {
      var finBtns = Array.prototype.slice.call(doc.querySelectorAll('#mobFinSecTabs .mob-sec-tab[data-fin-tab]')).filter(isElVisibleForSwipe);
      var finCur = finBtns.findIndex(function(b) { return b.classList.contains('active'); });
      var finKey = finCur >= 0 ? finBtns[finCur].getAttribute('data-fin-tab') : '';
      var finGroup = finKey ? finPane.querySelector('[data-fin-slide="' + finKey + '"]') : null;
      return {
        kind: 'finance',
        buttons: finBtns,
        currentIndex: finCur,
        previewEls: (finGroup && isElVisibleForSwipe(finGroup)) ? [finGroup] : [],
        activate: function(idx, dir) {
          var key = finBtns[idx] && finBtns[idx].getAttribute('data-fin-tab');
          if (key && typeof global.setMobileFinanceSlide === 'function') {
            return global.setMobileFinanceSlide(key, { fromSwipe: true, direction: dir });
          }
          if (finBtns[idx]) finBtns[idx].click();
          return true;
        }
      };
    }

    var cardZone = target.closest('.mob-card-hero, #cardTabPane-supply, #cardTabPane-files, #cardTabPane-history');
    if (cardZone && isElVisibleForSwipe(cardZone)) {
      var cardBtns = Array.prototype.slice.call(doc.querySelectorAll('.mob-card-subtab-bar .mob-card-subtab-pill[data-card-tab]')).filter(isElVisibleForSwipe);
      var cardCur = cardBtns.findIndex(function(b) { return b.classList.contains('active'); });
      var pEl = target.closest('.mob-card-hero, .card-tab-pane');
      return {
        kind: 'card-tabs',
        buttons: cardBtns,
        currentIndex: cardCur,
        previewEls: pEl ? [pEl] : [],
        activate: function(idx) {
          var tab = cardBtns[idx] && cardBtns[idx].getAttribute('data-card-tab');
          if (tab && typeof global.setCardTab === 'function') {
            global.setCardTab(tab);
            return true;
          }
          if (cardBtns[idx]) cardBtns[idx].click();
          return true;
        }
      };
    }

    if (state.page === 'tasks' && (target.closest('.mob-tasks-feed') || target.closest('.mob-tasks-summary-strip'))) {
      var chipBtns = Array.prototype.slice.call(doc.querySelectorAll('.mob-tasks-quick-chips .mob-quick-chip')).filter(isElVisibleForSwipe);
      var chipCur = chipBtns.findIndex(function(b) { return b.classList.contains('active'); });
      var tasksFeed = doc.querySelector('.mob-tasks-feed');
      return {
        kind: 'tasks',
        buttons: chipBtns,
        currentIndex: chipCur,
        previewEls: tasksFeed ? [tasksFeed] : [],
        activate: function(idx) {
          if (chipBtns[idx]) chipBtns[idx].click();
          return true;
        }
      };
    }

    var chRoot = (state.page === 'company_hub') ? target.closest('.ch-root') : null;
    if (chRoot && !target.closest('.ch-tabs')) {
      var chBtns = Array.prototype.slice.call(chRoot.querySelectorAll('.ch-tabs .ch-tab')).filter(isElVisibleForSwipe);
      var chCur = chBtns.findIndex(function(b) { return b.classList.contains('active'); });
      var chList = chRoot.querySelector('.ch-list');
      return {
        kind: 'company_hub',
        buttons: chBtns,
        currentIndex: chCur,
        previewEls: chList ? [chList] : [],
        activate: function(idx) {
          if (chBtns[idx]) chBtns[idx].click();
          return true;
        }
      };
    }

    if (state.page === 'supply' && target.closest('#app') && !target.closest('.mob-supply-tabs')) {
      var supBtns = Array.prototype.slice.call(doc.querySelectorAll('.mob-supply-tabs .btn')).filter(isElVisibleForSwipe);
      var supCur = supBtns.findIndex(function(b) { return b.classList.contains('btn-primary'); });
      return {
        kind: 'supply',
        buttons: supBtns,
        currentIndex: supCur,
        previewEls: [],
        activate: function(idx) {
          if (supBtns[idx]) supBtns[idx].click();
          return true;
        }
      };
    }

    var chatCol = (state.page === 'chat') ? target.closest('.chat-sidebar-col') : null;
    var chatMain = chatCol ? chatCol.closest('.chat-main-container') : null;
    if (chatCol && chatMain && !chatMain.classList.contains('chat-open-mobile')) {
      var bDir = doc.getElementById('chatTabBtn_direct');
      var bTsk = doc.getElementById('chatTabBtn_tasks');
      var chatBtns = [bDir, bTsk].filter(isElVisibleForSwipe);
      var secTasks = doc.getElementById('chat-section-tasks');
      var chatCur = (secTasks && isElVisibleForSwipe(secTasks)) ? 1 : 0;
      return {
        kind: 'chat-sidebar',
        buttons: chatBtns,
        currentIndex: chatCur,
        previewEls: [],
        activate: function(idx) {
          if (chatBtns[idx]) chatBtns[idx].click();
          return true;
        }
      };
    }

    return null;
  }

  function applySwipePreview(els, dx, canAdvance) {
    if (!els || !els.length) return;
    var factor = canAdvance ? 0.28 : 0.12;
    var clamped = Math.max(-52, Math.min(52, Math.round(dx * factor)));
    for (var i = 0; i < els.length; i++) {
      els[i].style.transition = 'none';
      els[i].style.transform = 'translateX(' + clamped + 'px)';
    }
  }

  function clearSwipePreview(els) {
    if (!els || !els.length) return;
    for (var i = 0; i < els.length; i++) {
      els[i].style.transition = '';
      els[i].style.transform = '';
    }
  }

  function triggerSwipe(targetEl, direction) {
    var doc = global.document;
    var body = doc && doc.body;
    if (!body || !body.classList.contains('mobile-layout-active')) return false;
    var guards = inspectSwipeGuards(targetEl);
    if (!canStartHorizontalSwipe({
      isMobileActive: true,
      insideModal: guards.insideModal,
      insideHorizontalScroller: guards.insideHorizontalScroller,
      insideRangeOrCanvas: guards.insideRangeOrCanvas,
      touchCount: 1
    })) {
      return false;
    }
    var host = resolveSwipeHost(targetEl);
    if (!host || host.currentIndex < 0) return false;
    var nextIdx = computeStepIndex(host.currentIndex, host.buttons.length, direction);
    if (nextIdx === null) return false;
    return Boolean(host.activate(nextIdx, direction));
  }

  function bindSwipeTouchEvents() {
    var doc = global.document;
    if (!doc) return;

    doc.addEventListener('touchstart', function(e) {
      if (!e.touches || e.touches.length !== 1) {
        clearSwipePreview(_swipeState.previewEls);
        _swipeState.tracking = false;
        _swipeState.locked = false;
        _swipeState.previewEls = [];
        return;
      }
      var body = doc.body;
      var isMobile = Boolean(body && body.classList.contains('mobile-layout-active'));
      var guards = inspectSwipeGuards(e.target);
      var ok = canStartHorizontalSwipe({
        isMobileActive: isMobile,
        insideModal: guards.insideModal,
        insideHorizontalScroller: guards.insideHorizontalScroller,
        insideRangeOrCanvas: guards.insideRangeOrCanvas,
        touchCount: e.touches.length
      });
      if (!ok) {
        _swipeState.tracking = false;
        _swipeState.locked = false;
        return;
      }
      var host = resolveSwipeHost(e.target);
      if (!host || host.buttons.length < 2 || host.currentIndex < 0) {
        _swipeState.tracking = false;
        _swipeState.locked = false;
        return;
      }
      _swipeState.tracking = true;
      _swipeState.locked = false;
      _swipeState.startX = e.touches[0].clientX;
      _swipeState.startY = e.touches[0].clientY;
      _swipeState.startAt = Date.now();
      _swipeState.target = e.target;
      _swipeState.host = host;
      _swipeState.previewEls = host.previewEls || [];
    }, { passive: true });

    doc.addEventListener('touchmove', function(e) {
      if (!_swipeState.tracking || !e.touches || e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - _swipeState.startX;
      var dy = e.touches[0].clientY - _swipeState.startY;
      var absDx = Math.abs(dx);
      var absDy = Math.abs(dy);
      if (!_swipeState.locked) {
        if (absDy > 16 && absDy >= absDx) {
          _swipeState.tracking = false;
          _swipeState.previewEls = [];
          return;
        }
        if (absDx > 14 && absDx > absDy * 1.25) {
          _swipeState.locked = true;
        }
      }
      if (_swipeState.locked && _swipeState.host) {
        var dir = dx < 0 ? 'next' : 'prev';
        var canAdv = computeStepIndex(_swipeState.host.currentIndex, _swipeState.host.buttons.length, dir) !== null;
        applySwipePreview(_swipeState.previewEls, dx, canAdv);
      }
    }, { passive: true });

    function onSwipeTouchEnd(e) {
      if (!_swipeState.tracking) return;
      var host = _swipeState.host;
      var previewEls = _swipeState.previewEls;
      var touch = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
      var dx = touch ? (touch.clientX - _swipeState.startX) : 0;
      var dy = touch ? (touch.clientY - _swipeState.startY) : 0;
      var dt = Date.now() - _swipeState.startAt;

      clearSwipePreview(previewEls);
      _swipeState.tracking = false;
      _swipeState.locked = false;
      _swipeState.target = null;
      _swipeState.host = null;
      _swipeState.previewEls = [];

      if (!touch || !host) return;
      var dir = decideSwipeDirection(dx, dy, dt);
      if (!dir) return;
      var nextIdx = computeStepIndex(host.currentIndex, host.buttons.length, dir);
      if (nextIdx === null) return;
      host.activate(nextIdx, dir);
    }

    doc.addEventListener('touchend', onSwipeTouchEnd, { passive: true });
    doc.addEventListener('touchcancel', function() {
      clearSwipePreview(_swipeState.previewEls);
      _swipeState.tracking = false;
      _swipeState.locked = false;
      _swipeState.target = null;
      _swipeState.host = null;
      _swipeState.previewEls = [];
    }, { passive: true });
  }

  function initSwipeEngine() {
    if (_swipeInitDone) return;
    _swipeInitDone = true;
    bindSwipeTouchEvents();
  }

  global.MobileSwipeEngine = {
    decideSwipeDirection: decideSwipeDirection,
    computeStepIndex: computeStepIndex,
    canStartHorizontalSwipe: canStartHorizontalSwipe,
    triggerSwipe: triggerSwipe,
    init: initSwipeEngine
  };

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', function() {
        init();
        initSwipeEngine();
      });
    } else {
      init();
      initSwipeEngine();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
