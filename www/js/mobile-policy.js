// www/js/mobile-policy.js — Полное редактирование включено на всех мобильных экранах (v1.5.0)
(function() {
  'use strict';

  window.MOBILE_FULL_EDITING_ENABLED = true;

  function clearLegacyReadonlyState() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('[data-mobile-readonly-field]').forEach(function(field) {
      if (field._mobileReadonlyState) {
        field.disabled = field._mobileReadonlyState.disabled;
        field.readOnly = field._mobileReadonlyState.readOnly;
        delete field._mobileReadonlyState;
      }
      field.removeAttribute('data-mobile-readonly-field');
    });
    document.querySelectorAll('.mobile-readonly-note').forEach(function(note) {
      note.remove();
    });
  }

  window.showMobileDesktopOnly = function() {
    return true;
  };

  window.enhanceMobilePolicy = function() {
    clearLegacyReadonlyState();
  };

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', clearLegacyReadonlyState);
    } else {
      clearLegacyReadonlyState();
    }
  }
})();
