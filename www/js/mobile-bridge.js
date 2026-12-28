/**
 * Stockeasy Mobile Bridge for Android (Capacitor)
 * 
 * 1. Интеграция API: перенаправление относительных /api, /uploads и /socket.io на https://app.stockeasy.ru
 * 2. Аппаратная кнопка "Назад" (Back Button) на Android: закрытие меню, модалок или возврат по истории
 * 3. Safe Area Insets (вырезы камер и жестовые полосы Android)
 * 4. Оффлайн-синхронизация с сервером при восстановлении связи
 * 5. Эмулятор мобильного экрана смартфона при открытии в браузере и Live Preview
 */

(function() {
  'use strict';

  // 1. Базовый адрес API для мобильного приложения
  if (typeof window.STOCKEASY_API_BASE === 'undefined') {
    window.STOCKEASY_API_BASE = 'https://app.stockeasy.ru';
  }

  // 2. Перехватчик fetch для работы с удаленным бэкендом
  var originalFetch = window.fetch;
  window.fetch = function(resource, init) {
    if (typeof resource === 'string') {
      if (resource.startsWith('/api') || resource.startsWith('/uploads') || resource.startsWith('/socket.io')) {
        resource = window.STOCKEASY_API_BASE + resource;
      }
    } else if (resource && typeof resource.url === 'string') {
      if (resource.url.startsWith('/api') || resource.url.startsWith('/uploads') || resource.url.startsWith('/socket.io')) {
        resource = new Request(window.STOCKEASY_API_BASE + resource.url, resource);
      }
    }
    return originalFetch(resource, init);
  };

  // 2.1 Перехватчик window.open для относительных /api и /uploads в Capacitor
  if (typeof window.open === 'function') {
    var originalWindowOpen = window.open.bind(window);
    window.open = function(url, target, features) {
      if (typeof url === 'string' && (url.startsWith('/api') || url.startsWith('/uploads'))) {
        url = window.STOCKEASY_API_BASE + url;
        if (typeof window.withAuthToken === 'function') {
          url = window.withAuthToken(url);
        }
      }
      return originalWindowOpen(url, target, features);
    };
  }

  // 3. Надежный перехват Socket.IO: подключаемся к https://app.stockeasy.ru вместо localhost
  var _realIo = window.io;
  function wrapIo(fn) {
    return function(uri, opts) {
      if (!uri || uri === '/' || (typeof window !== 'undefined' && uri === window.location.origin)) {
        uri = window.STOCKEASY_API_BASE;
      }
      opts = opts || {};
      opts.transports = ['websocket', 'polling'];
      try {
        return fn(uri, opts);
      } catch (err) {
        console.warn('[MobileBridge] Ошибка инициализации сокета:', err);
        return { on: function(){}, emit: function(){} };
      }
    };
  }

  try {
    Object.defineProperty(window, 'io', {
      configurable: true,
      enumerable: true,
      get: function() {
        return _realIo;
      },
      set: function(val) {
        _realIo = typeof val === 'function' ? wrapIo(val) : val;
      }
    });
    if (_realIo) window.io = wrapIo(_realIo);
  } catch (e) {
    if (window.io) window.io = wrapIo(window.io);
  }

  // 4. Безопасные отступы для экранов Android (Safe Area)
  function applySafeAreaStyles() {
    var style = document.createElement('style');
    style.id = 'stockeasy-mobile-safe-area';
    style.innerHTML = `
      :root {
        --safe-top: env(safe-area-inset-top, 0px);
        --safe-bottom: env(safe-area-inset-bottom, 0px);
      }
      body {
        padding-top: 0;
        padding-bottom: var(--safe-bottom);
        user-select: text;
        -webkit-touch-callout: default;
      }
      .topbar {
        padding-top: var(--safe-top) !important;
      }
      .mobile-action-bar {
        padding-bottom: max(12px, var(--safe-bottom)) !important;
      }
      button, a, input, select {
        touch-action: manipulation;
      }
      button, a, nav, .badge {
        user-select: none;
        -webkit-user-select: none;
      }
      input, textarea, [contenteditable="true"] {
        user-select: text;
        -webkit-user-select: text;
        -webkit-touch-callout: default;
      }
    `;
    document.head.appendChild(style);
  }

  // 5. Часы в верхней панели смартфона
  function updateSimClock() {
    var clock = document.getElementById('sim-clock');
    if (clock) {
      var d = new Date();
      var hh = String(d.getHours()).padStart(2, '0');
      var mm = String(d.getMinutes()).padStart(2, '0');
      clock.textContent = hh + ':' + mm;
    }
  }

  // 6. Помощник отображения в корпусе смартфона (Live Preview / Браузер)
  function initDesktopDevicePreview() {
    var isCapacitor = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (isCapacitor) {
      document.body.classList.add('is-native-phone');
      return;
    }

    // В Live Preview / обычном браузере ВСЕГДА по умолчанию отображаем в рамке смартфона!
    document.body.classList.add('in-phone-frame');
    updateSimClock();
    setInterval(updateSimClock, 10000);

    // Панель быстрого переключения в правом верхнем углу (вне экрана телефона)
    if (!document.getElementById('desktop-preview-toolbar')) {
      var bar = document.createElement('div');
      bar.id = 'desktop-preview-toolbar';
      bar.style.cssText = 'position:fixed; top:12px; right:12px; z-index:99999; background:rgba(15,23,42,0.88); backdrop-filter:blur(8px); color:#fff; padding:5px 12px; border-radius:20px; font-size:11px; font-family:-apple-system,BlinkMacSystemFont,sans-serif; display:flex; align-items:center; gap:8px; box-shadow:0 8px 24px rgba(0,0,0,0.35); border:1px solid rgba(255,255,255,0.18);';
      bar.innerHTML = `
        <span style="font-weight:600; color:#38bdf8;">📱 Корпус смартфона</span>
        <button id="toggle-device-btn" style="background:#0284c7; color:#fff; border:none; padding:3px 10px; border-radius:12px; font-size:10px; font-weight:700; cursor:pointer;">
          Развернуть
        </button>
      `;
      document.body.appendChild(bar);

      var toggleBtn = document.getElementById('toggle-device-btn');
      if (toggleBtn) {
        toggleBtn.addEventListener('click', function() {
          var isPhone = document.body.classList.toggle('in-phone-frame');
          toggleBtn.textContent = isPhone ? 'Развернуть' : 'В рамку телефона';
        });
      }
    }
  }

  // 7. Обработка аппаратной кнопки "Назад" в Android (Capacitor App Plugin)
  function initBackButtonHandler() {
    if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
      var App = window.Capacitor.Plugins.App;
      App.addListener('backButton', function() {
        if (document.getElementById('app_update_modal') && typeof window.dismissUpdateModal === 'function') {
          window.dismissUpdateModal();
          return;
        }
        if (document.getElementById('_mob_status_popover_backdrop') && typeof window.closeMobileStatusPopover === 'function') {
          window.closeMobileStatusPopover();
          return;
        }
        if (window.S && S.page === 'tasks' && S.tasksFiltersOpen && typeof window.toggleTasksFilters === 'function') {
          window.toggleTasksFilters();
          return;
        }
        var nativeDialogs = Array.from(document.querySelectorAll('.mobile-native-dialog, .app-confirm-overlay'));
        if (nativeDialogs.length) {
          var nativeDialog = nativeDialogs[nativeDialogs.length - 1];
          var dialogClose = nativeDialog.querySelector('.mobile-dialog-close, .app-confirm-cancel');
          if (dialogClose) dialogClose.click();
          return;
        }

        var hubSheet = document.getElementById('mobV2SheetOverlay');
        if (hubSheet && hubSheet.classList.contains('is-open')) {
          if (typeof window.closeMobileHubSheet === 'function') window.closeMobileHubSheet();
          return;
        }

        var sheets = Array.from(document.querySelectorAll('.mobile-bottom-sheet-overlay')).filter(function(overlay) {
          return getComputedStyle(overlay).display !== 'none';
        });
        if (sheets.length) {
          var sheet = sheets[sheets.length - 1];
          var sheetClose = sheet.querySelector('.mobile-sheet-close');
          if (sheetClose) sheetClose.click();
          return;
        }

        var schemeModal = document.getElementById('_scheme_editor_modal');
        if (schemeModal) {
          var schemeClose = document.getElementById('_scheme_close_btn');
          if (schemeClose) schemeClose.click();
          else schemeModal.remove();
          return;
        }

        var cardSectionModal = document.getElementById('_card_section_modal');
        if (cardSectionModal) {
          if (typeof window.closeCardSectionModal === 'function') window.closeCardSectionModal();
          else cardSectionModal.remove();
          return;
        }

        var docModal = document.getElementById('_doc_editor_modal');
        if (docModal) {
          var docClose = docModal.querySelector('button[onclick*="_doc_editor_modal"], .modal-close-btn');
          if (docClose) docClose.click();
          else docModal.remove();
          return;
        }

        var ncoModal = document.getElementById('new_customer_org_modal');
        if (ncoModal) {
          var ncoClose = document.getElementById('nco_btn_close');
          if (ncoClose) ncoClose.click();
          else ncoModal.remove();
          return;
        }

        var wizModal = document.getElementById('_subcontract_wizard_modal');
        if (wizModal) {
          wizModal.remove();
          return;
        }

        var extraModalIds = ['_xlsx_preview_modal', '_smr_pricelist_picker_modal', 'modal_id_checklist', 'modal_id_moderation', '_mmodal', '_split_task_modal', '_quick_catalog_picker_modal', '_kj_generator_modal', '_access_letter_modal', '_upload_doc_modal', '_edit_doc_modal', '_sub_price_modal_backdrop', '_sub_contract_modal_backdrop', '_sub_items_modal_backdrop', '_edit_tmpl_modal'];
        for (var em = 0; em < extraModalIds.length; em++) {
          var emEl = document.getElementById(extraModalIds[em]);
          if (emEl) {
            emEl.remove();
            return;
          }
        }

        var contractFormBackdrop = document.getElementById('contract_form_modal_backdrop');
        if (contractFormBackdrop && getComputedStyle(contractFormBackdrop).display !== 'none') {
          if (typeof window.closeContractFormModal === 'function') window.closeContractFormModal();
          else contractFormBackdrop.style.display = 'none';
          return;
        }

        var contractBackdrop = document.getElementById('contract_detail_modal_backdrop');
        if (contractBackdrop && getComputedStyle(contractBackdrop).display !== 'none') {
          if (typeof window.closeContractModal === 'function') window.closeContractModal();
          else contractBackdrop.style.display = 'none';
          return;
        }

        var modals = Array.from(document.querySelectorAll('.modal-overlay')).filter(function(overlay) {
          return getComputedStyle(overlay).display !== 'none';
        });
        var modal = modals[modals.length - 1];
        if (modal) {
          var closeBtn = modal.querySelector('.modal-close-btn, button[onclick*="closeModal"]');
          if (closeBtn) closeBtn.click();
          else modal.style.display = 'none';
          return;
        }

        // Закрытие открытого диалога в мессенджере
        var openChat = document.querySelector('.chat-main-container.chat-open-mobile');
        if (openChat && typeof window.closeMobileChat === 'function') {
          window.closeMobileChat();
          return;
        }

        var sidebar = document.getElementById('sidebar');
        if (sidebar && sidebar.classList.contains('mobile-open')) {
          if (typeof window.toggleMobileSidebar === 'function') {
            window.toggleMobileSidebar(false);
          } else {
            sidebar.classList.remove('mobile-open');
          }
          return;
        }

        if (window.S && window.S.page && window.S.page !== 'tasks' && window.S.page !== 'dashboard') {
          if (typeof window.go === 'function') {
            window.go('tasks');
            return;
          }
        }

        App.exitApp();
      });

      App.addListener('appStateChange', function(state) {
        if (state && state.isActive && window.S && S.token && (!S.isOnline || S.outboxCount > 0)) {
          if (typeof window.checkServerConnectivity === 'function') {
            window.checkServerConnectivity({ silent: true, sync: true, notifyOnRecover: true, refreshOnRecover: true });
          } else if (typeof window.manualSync === 'function') {
            window.manualSync();
          }
        }
      });
    }
  }

  // 8. Инициализация при загрузке документа
  document.addEventListener('DOMContentLoaded', function() {
    applySafeAreaStyles();
    initDesktopDevicePreview();
    initBackButtonHandler();
  });
})();
