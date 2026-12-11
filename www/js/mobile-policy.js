// www/js/mobile-policy.js — Единая ролевая политика мобильного UI (v1.6.0)
// На телефоне (<=768px / native app) скрывает недоступные для роли вкладки и кнопки редактирования,
// сохраняя полную мобильную правку там, где у роли есть права, и не затрагивая десктоп.
(function() {
  'use strict';

  window.MOBILE_FULL_EDITING_ENABLED = true;

  var ALL_CAPABILITIES = [
    'task_create',
    'task_delete',
    'task_cancel',
    'task_batch',
    'task_reschedule',
    'task_assign_contractor',
    'task_status_change',
    'task_split',
    'task_transition_smr',
    'smr_calc_edit',
    'smr_accept_reject',
    'smr_field_work',
    'items_edit',
    'items_delete',
    'shipments_edit',
    'shipments_accept',
    'tmc_spec_manage',
    'tmc_fact_edit',
    'docs_generate',
    'docs_edit',
    'docs_delete',
    'docs_ks2_ks3',
    'id_moderation',
    'id_submit_review',
    'card_tab_finance',
    'finance_edit',
    'contracts_edit',
    'contracts_delete_import',
    'contractors_edit',
    'contractors_delete',
    'subcontracts_dir_edit',
    'specialists_edit',
    'specialists_delete',
    'poa_edit',
    'poa_delete',
    'templates_edit',
    'users_manage',
    'marches_edit',
    'marches_delete',
    'data_excel_import',
    'contractor_portal_assign'
  ];

  function buildCapMap(enabledKeys) {
    var map = {};
    ALL_CAPABILITIES.forEach(function(key) {
      map[key] = false;
    });
    if (Array.isArray(enabledKeys)) {
      enabledKeys.forEach(function(key) {
        if (Object.prototype.hasOwnProperty.call(map, key)) {
          map[key] = true;
        }
      });
    }
    return map;
  }

  var MANAGER_CAPS = [
    'task_create',
    'task_cancel',
    'task_batch',
    'task_reschedule',
    'task_assign_contractor',
    'task_status_change',
    'task_split',
    'task_transition_smr',
    'smr_calc_edit',
    'smr_accept_reject',
    'smr_field_work',
    'items_edit',
    'items_delete',
    'shipments_edit',
    'shipments_accept',
    'tmc_spec_manage',
    'tmc_fact_edit',
    'docs_generate',
    'docs_edit',
    'docs_delete',
    'docs_ks2_ks3',
    'id_moderation',
    'id_submit_review',
    'card_tab_finance',
    'finance_edit',
    'contracts_edit',
    'contractors_edit',
    'subcontracts_dir_edit',
    'specialists_edit',
    'poa_edit',
    'poa_delete',
    'marches_edit',
    'marches_delete',
    'data_excel_import'
  ];

  var TO_EXCLUDED_FROM_MANAGER = {
    task_cancel: true,
    items_delete: true,
    docs_delete: true,
    specialists_edit: true,
    poa_delete: true,
    marches_delete: true,
    data_excel_import: true
  };

  var ROLE_CAPS_MAP = {
    admin: buildCapMap(ALL_CAPABILITIES),
    director: buildCapMap(ALL_CAPABILITIES.filter(function(k) { return k !== 'users_manage'; })),
    manager: buildCapMap(MANAGER_CAPS),
    to_engineer: buildCapMap(MANAGER_CAPS.filter(function(k) { return !TO_EXCLUDED_FROM_MANAGER[k]; })),
    logistics: buildCapMap([
      'task_create',
      'task_split',
      'smr_calc_edit',
      'items_edit',
      'shipments_edit',
      'tmc_spec_manage',
      'tmc_fact_edit',
      'docs_generate',
      'subcontracts_dir_edit',
      'specialists_edit',
      'poa_edit',
      'marches_edit'
    ]),
    designer: buildCapMap([
      'smr_field_work',
      'id_submit_review'
    ]),
    accountant: buildCapMap([
      'docs_ks2_ks3',
      'card_tab_finance',
      'finance_edit',
      'contracts_edit',
      'poa_edit'
    ]),
    installer: buildCapMap([
      'smr_field_work',
      'shipments_accept',
      'tmc_fact_edit'
    ]),
    contractor_admin: buildCapMap([
      'smr_field_work',
      'shipments_accept',
      'tmc_fact_edit',
      'contractor_portal_assign'
    ])
  };

  var CARD_SECTION_FIELDS = {
    object: ['customer', 'region', 'address', 'gosb', 'vsp', 'tipObj', 'workType', 'contact'],
    inflow: ['amount', 'pricePerUnit', 'inOrder', 'edoNumber', 'realDistanceKm', 'distanceKm'],
    team: ['status', 'priority', 'assignee', 'contractor', 'deadline', 'dataVyhoda', 'comment']
  };

  window.isMobileLayoutActive = function() {
    var hasMobileMedia = false;
    try {
      hasMobileMedia = Boolean(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 768px)').matches);
    } catch (e) {}
    var body = (typeof document !== 'undefined') ? document.body : null;
    var hasMobileClass = Boolean(
      body &&
      body.classList &&
      (body.classList.contains('mobile-layout-active') ||
       body.classList.contains('is-native-phone') ||
       body.classList.contains('in-phone-frame'))
    );
    return hasMobileMedia || hasMobileClass;
  };

  window.normalizeStockRole = function(roleOrUser) {
    var raw = (roleOrUser && typeof roleOrUser === 'object') ? roleOrUser.role : roleOrUser;
    var r = String(raw || '').trim().toLowerCase();
    if (!r) return 'installer';
    if (r === 'worker' || r === 'contractor' || r === 'subcontractor' || r === 'foreman' || r === 'master') {
      return 'installer';
    }
    return r;
  };

  window.getRoleCapabilities = function(roleOrUser) {
    var r = window.normalizeStockRole(roleOrUser);
    return Object.assign({}, ROLE_CAPS_MAP[r] || buildCapMap([]));
  };

  window.mobileRoleCan = function(action, roleOrUser) {
    if (!window.isMobileLayoutActive()) return true;
    var target = roleOrUser !== undefined ? roleOrUser : ((typeof S !== 'undefined' && S.user) ? S.user : null);
    var caps = window.getRoleCapabilities(target);
    return Boolean(caps[action]);
  };

  window.mobileCanEditCardSection = function(sectionKey, user) {
    if (!window.isMobileLayoutActive()) return true;
    var fields = CARD_SECTION_FIELDS[sectionKey];
    if (!fields) return false;
    var targetUser = user !== undefined ? user : ((typeof S !== 'undefined' && S.user) ? S.user : null);
    if (typeof canUserEditField !== 'function') return false;
    return fields.some(function(key) {
      return Boolean(canUserEditField(targetUser, key));
    });
  };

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
