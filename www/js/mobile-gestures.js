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

  if (global.document) {
    if (global.document.readyState === 'loading') {
      global.document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
