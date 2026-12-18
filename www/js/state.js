// ─── STATE ───────────────────────────────────────────────────────────────────
var S = {
  user: JSON.parse(localStorage.getItem('user')) || null,
  token: localStorage.getItem('token') || null,
  page: 'dashboard',
  isOnline: navigator.onLine !== false,
  outboxCount: 0,
  syncing: false,
  tasks: [], chains: [], stats: {}, importInfo: null, users: [], contractors: [], ownCompanies: [], specialists: [], notifications: [],
  selChain: null, selChainStep: null, chainMgr: '',
  taskQ: '', taskSt: '', taskPr: '', taskReg: '', taskMgr: '', taskPm: '', taskYear: '', taskOverdue: '',
  taskCustomer: '',
  taskContractor: '',
  taskArch: 'no',
  taskStage: '', taskSort: 'date_desc', taskView: 'all',
  taskFinanceMode: 'customer', taskDistanceFilter: '',
  kanbanQ: '', kanbanReg: '', kanbanMgr: '', kanbanCustomer: '', kanbanQuick: 'all',
  kanbanPhase: 'all', kanbanAutoCollapseEmpty: true, kanbanCollapsedCols: {},
  cardId: null, cardDraft: {}, cardConfirmOpen: false, cardTab: 'main', helpTab: 'quickstart',
  cpTaskId: null, cpMode: 'search', cpQuery: '',
  marches: [], marchId: null,
  contracts: [], contractStats: { total_count: 0, total_amount: 0, total_security: 0, multi_lot_count: 0 },
  contractSearch: '', contractType: 'all', contractCustomer: 'all', contractStatus: 'all', contractYear: 'all',
  contractManager: 'all', contractEntity: 'all', contractFilterOptions: null,
  contractModalId: null, contractEditDraft: null,
  subContracts: [], subPricelists: [],
  subContractSearch: '', subContractStatus: 'all', subContractCompany: 'all', subContractContractor: 'all',
  subPriceSearch: '', subPriceFilter: 'all',
  aiActive: false, aiMode: 'general', aiMessages: [], aiLoading: false, aiStreaming: false, aiStreamText: '',
  supplyTab: 'stages'
};

// Векторные дизайнерские двухтоновые SVG-иконки (графит + оранжевый акцент Stockeasy)
var ICONS = {
  tasks:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="3.5" rx="1"/><line x1="8.5" y1="11" x2="15.5" y2="11"/><line x1="8.5" y1="14.5" x2="13.2" y2="14.5"/><line x1="13.5" y1="17.5" x2="15.8" y2="17.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  clipboard:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="3.5" rx="1"/><line x1="8.5" y1="11" x2="15.5" y2="11"/><line x1="8.5" y1="14.5" x2="13.2" y2="14.5"/><line x1="13.5" y1="17.5" x2="15.8" y2="17.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  kanban:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="11" y="4" width="5" height="10" rx="1.5"/><rect x="19" y="4" width="5" height="14" rx="1.5"/></svg>',
  marches:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>',
  supply:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  dashboard:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
  analytics:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="19.5" x2="20" y2="19.5"/><line x1="7" y1="19.5" x2="7" y2="14.5"/><line x1="12" y1="19.5" x2="12" y2="12"/><line x1="17" y1="19.5" x2="17" y2="10"/><polyline points="6 11 10.2 8.2 13.5 9.8 17.5 6.2"/><circle cx="18.8" cy="5" r="1.35" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  chart:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="19.5" x2="20" y2="19.5"/><line x1="7" y1="19.5" x2="7" y2="14.5"/><line x1="12" y1="19.5" x2="12" y2="12"/><line x1="17" y1="19.5" x2="17" y2="10"/><polyline points="6 11 10.2 8.2 13.5 9.8 17.5 6.2"/><circle cx="18.8" cy="5" r="1.35" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  contracts:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.8L18.5 7.7V19a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z"/><polyline points="14 3.5 14 8 18.5 8"/><line x1="8.5" y1="11.5" x2="14.5" y2="11.5"/><line x1="8.5" y1="14.8" x2="12" y2="14.8"/><polyline points="12.5 17 14 18.3 16.5 15.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  document:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.8L18.5 7.7V19a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z"/><polyline points="14 3.5 14 8 18.5 8"/><line x1="8.5" y1="11.5" x2="14.5" y2="11.5"/><line x1="8.5" y1="14.8" x2="12" y2="14.8"/><polyline points="12.5 17 14 18.3 16.5 15.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  contractors: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="20.5" x2="21" y2="20.5"/><path d="M5 20.5V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v15.5"/><path d="M15 9.5l4 1.5v9.5"/><rect x="7.5" y="7" width="1.6" height="1.6" rx="0.2"/><rect x="11" y="7" width="1.6" height="1.6" rx="0.2"/><rect x="7.5" y="11" width="1.6" height="1.6" rx="0.2"/><rect x="11" y="11" width="1.6" height="1.6" rx="0.2"/><path d="M8.5 20.5v-4.5h3v4.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  building:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="3" y1="20.5" x2="21" y2="20.5"/><path d="M5 20.5V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v15.5"/><path d="M15 9.5l4 1.5v9.5"/><rect x="7.5" y="7" width="1.6" height="1.6" rx="0.2"/><rect x="11" y="7" width="1.6" height="1.6" rx="0.2"/><rect x="7.5" y="11" width="1.6" height="1.6" rx="0.2"/><rect x="11" y="11" width="1.6" height="1.6" rx="0.2"/><path d="M8.5 20.5v-4.5h3v4.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  users:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/><path d="M21 21v-2a4 4 0 0 0-3-3.85"/></svg>',
  data:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/></svg>',
  stocky:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="14" x="3" y="6" rx="3"/><path d="M12 2v4"/><circle cx="9" cy="13" r="1.5" fill="currentColor"/><circle cx="15" cy="13" r="1.5" fill="currentColor"/><path d="M9 17h6"/></svg>',
  chat:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 11.5a7.5 7.5 0 0 1-11.2 6.5L4.5 19.2l1.2-3.5A7.5 7.5 0 1 1 14.8 5"/><circle cx="18.2" cy="6.8" r="1.6" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  tech:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>',
  calc:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="16" y1="14" x2="16" y2="18"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M8 18h.01"/><path d="M12 18h.01"/></svg>',
  box:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9.5h15v10a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-10Z"/><path d="M4.5 9.5 6.8 5h10.4l2.3 4.5"/><path d="M10.2 5v7.2h3.6V5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  clip:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
  logs:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1-2.5-2.5Z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/></svg>',
  profile:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.2" r="3.6"/><path d="M5.5 20a6.5 6.5 0 0 1 9.6-5.7"/><path d="M18.2 18.2a6.4 6.4 0 0 1 .3 1.8"/><circle cx="17.2" cy="15.8" r="1.2" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  user:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8.2" r="3.6"/><path d="M5.5 20a6.5 6.5 0 0 1 9.6-5.7"/><path d="M18.2 18.2a6.4 6.4 0 0 1 .3 1.8"/><circle cx="17.2" cy="15.8" r="1.2" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  help:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  logout:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>',
  thumbUp:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h3Z"/></svg>',
  thumbDown:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-3Z"/></svg>',
  copy:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>',
  bell:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  menu:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>',
  search:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.8" cy="10.8" r="6.3"/><line x1="15.5" y1="15.5" x2="20" y2="20"/><path d="M7.6 9.8a3.4 3.4 0 0 1 3.2-2.4" stroke="var(--ic-accent,#FF6200)"/></svg>',
  chevronLeft: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
  chevronRight:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
  check:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
  checkCircle: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.8 10.6A8 8 0 1 1 14.5 4.4"/><polyline points="8.8 12.2 11.2 14.6 15.8 9.8"/><circle cx="18.2" cy="6.6" r="1.3" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  clock:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  hourglass:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="6.5" y1="4" x2="17.5" y2="4"/><line x1="6.5" y1="20" x2="17.5" y2="20"/><path d="M8 4v3.2a4 4 0 0 0 1.7 3.3L12 12l-2.3 1.5A4 4 0 0 0 8 16.8V20"/><path d="M16 4v3.2a4 4 0 0 1-1.7 3.3L12 12l2.3 1.5a4 4 0 0 1 1.7 3.3V20"/><path d="M9.8 19.6 12 16.8l2.2 2.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  alert:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.4 4.8 3.6 17a1.8 1.8 0 0 0 1.6 2.7h13.6a1.8 1.8 0 0 0 1.6-2.7L13.6 4.8a1.8 1.8 0 0 0-3.2 0Z"/><line x1="12" y1="9.5" x2="12" y2="13.8"/><circle cx="12" cy="16.6" r="1.1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  layers:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  inbox:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
  tool:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4l-4.5 4.5a1.8 1.8 0 0 0 2.6 2.6l4.5-4.5a4 4 0 0 0 5.4-5.4l-2 2-2.6-2.6 2-2Z"/><path d="m14.2 14.2 4.6 4.6a1.6 1.6 0 0 0 2.2-2.2l-4.6-4.6"/><path d="m4.5 5.5 2-1 2.2 2.2-1.2 1.2-2.2-2.2Z"/><line x1="8" y1="8" x2="10.5" y2="10.5"/><circle cx="19" cy="17.8" r="1.05" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  wrench:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4l-4.5 4.5a1.8 1.8 0 0 0 2.6 2.6l4.5-4.5a4 4 0 0 0 5.4-5.4l-2 2-2.6-2.6 2-2Z"/><path d="m14.2 14.2 4.6 4.6a1.6 1.6 0 0 0 2.2-2.2l-4.6-4.6"/><path d="m4.5 5.5 2-1 2.2 2.2-1.2 1.2-2.2-2.2Z"/><line x1="8" y1="8" x2="10.5" y2="10.5"/><circle cx="19" cy="17.8" r="1.05" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  fileText:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5h7.8L18.5 7.7V19a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5Z"/><polyline points="14 3.5 14 8 18.5 8"/><line x1="8.5" y1="11.5" x2="14.5" y2="11.5"/><line x1="8.5" y1="14.8" x2="12" y2="14.8"/><polyline points="12.5 17 14 18.3 16.5 15.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  printer:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
  userCheck:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 19 13 23 9"/></svg>',
  trash:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 6.5V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.7"/><path d="M6.2 6.8 7 19a1.5 1.5 0 0 0 1.5 1.5h7A1.5 1.5 0 0 0 17 19l.8-12.2"/><line x1="10" y1="10.5" x2="10" y2="16.5"/><line x1="12" y1="10.5" x2="12" y2="16.5"/><line x1="14" y1="10.5" x2="14" y2="16.5"/><line x1="4" y1="6.8" x2="20" y2="6.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  spark:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z"/></svg>',
  download:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/><line x1="12" y1="4" x2="12" y2="15"/><polyline points="8.2 11.5 12 15.3 15.8 11.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  upload:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/><line x1="12" y1="5.2" x2="12" y2="16"/><polyline points="8.2 9 12 5.2 15.8 9" stroke="var(--ic-accent,#FF6200)"/></svg>',
  cancel:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>',
  link:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 13.5 8.2 15.8a3.2 3.2 0 1 1-4.5-4.5l2.8-2.8a3.2 3.2 0 0 1 4.5 0"/><path d="M13.5 10.5 15.8 8.2a3.2 3.2 0 1 1 4.5 4.5l-2.8 2.8a3.2 3.2 0 0 1-4.5 0"/><line x1="9.5" y1="14.5" x2="14.5" y2="9.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  chain:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.5 13.5 8.2 15.8a3.2 3.2 0 1 1-4.5-4.5l2.8-2.8a3.2 3.2 0 0 1 4.5 0"/><path d="M13.5 10.5 15.8 8.2a3.2 3.2 0 1 1 4.5 4.5l-2.8 2.8a3.2 3.2 0 0 1-4.5 0"/><line x1="9.5" y1="14.5" x2="14.5" y2="9.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  trendingUp:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg>',
  warehouse:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 10h6"/><path d="M9 14h6"/><path d="M9 18h6"/></svg>',
  truck:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 16.5V7a1.5 1.5 0 0 1 1.5-1.5H14v11H9.5"/><path d="M14 9.5h4.2l2.3 3.2v3.8h-1.8"/><line x1="14" y1="12.5" x2="20.2" y2="12.5"/><circle cx="7.2" cy="17.2" r="2.1"/><circle cx="17" cy="17.2" r="2.1"/><circle cx="17" cy="17.2" r="0.95" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  worker:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 15.5a7.5 7.5 0 0 1 15 0"/><path d="M3 15.5h18l-.8 2.2a1.2 1.2 0 0 1-1.1.8H4.9a1.2 1.2 0 0 1-1.1-.8L3 15.5Z"/><path d="M10 11.5V6.8a1.2 1.2 0 0 1 1.2-1.2h1.6A1.2 1.2 0 0 1 14 6.8v4.7" stroke="var(--ic-accent,#FF6200)"/></svg>',
  scroll:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 18V6a2 2 0 0 1 2-2h8.5a2 2 0 0 1 0 4H16.5"/><path d="M16.5 4v14a2 2 0 0 1-2 2H6a2 2 0 0 1 0-4h8.5"/><line x1="10" y1="8.5" x2="14" y2="8.5"/><line x1="10" y1="11.5" x2="14" y2="11.5"/><line x1="10" y1="14.5" x2="12" y2="14.5"/><circle cx="14" cy="14.5" r="1.25" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  poa:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 18V6a2 2 0 0 1 2-2h8.5a2 2 0 0 1 0 4H16.5"/><path d="M16.5 4v14a2 2 0 0 1-2 2H6a2 2 0 0 1 0-4h8.5"/><line x1="10" y1="8.5" x2="14" y2="8.5"/><line x1="10" y1="11.5" x2="14" y2="11.5"/><line x1="10" y1="14.5" x2="12" y2="14.5"/><circle cx="14" cy="14.5" r="1.25" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  rocket:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  bookOpen:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>',
  filter:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>',
  refresh:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18.8 8.5A7.5 7.5 0 0 0 5.3 10.5"/><path d="M5.2 15.5a7.5 7.5 0 0 0 13.5-2"/><polyline points="15.5 8.5 19.2 8.5 19.2 4.8" stroke="var(--ic-accent,#FF6200)"/><polyline points="8.5 15.5 4.8 15.5 4.8 19.2" stroke="var(--ic-accent,#FF6200)"/></svg>',
  camera:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6H8l1.2-2h5.6L16 6h1.5A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5v-8Z"/><circle cx="12" cy="12.5" r="3.2"/><circle cx="17" cy="9.2" r="1.1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  phone:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4.5h3l1.3 3.6-1.8 1.5a11.5 11.5 0 0 0 6.4 6.4l1.5-1.8 3.6 1.3v3A2 2 0 0 1 17.5 20.5 14 14 0 0 1 3.5 6.5a2 2 0 0 1 2-2Z"/><path d="M14.5 5.5a5 5 0 0 1 4 4" stroke="var(--ic-accent,#FF6200)"/><path d="M14.5 2.8a7.8 7.8 0 0 1 6.7 6.7" stroke="var(--ic-accent,#FF6200)"/></svg>',
  mapPin:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19 10c0 5.5-7 11.5-7 11.5S5 15.5 5 10a7 7 0 1 1 14 0Z"/><path d="M14.8 10.6A2.9 2.9 0 1 1 11.4 7.2"/><circle cx="14.2" cy="8.2" r="1.1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  map:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 6.5 9 4l6 2.5L20.5 4v13.5L15 20l-6-2.5L3.5 20V6.5Z"/><line x1="9" y1="4" x2="9" y2="17.5"/><line x1="15" y1="6.5" x2="15" y2="20"/><circle cx="17.7" cy="11.5" r="1.2" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  home:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 11.2 12 4l8.5 7.2"/><path d="M5.5 9.8V19a1.5 1.5 0 0 0 1.5 1.5h10a1.5 1.5 0 0 0 1.5-1.5V9.8"/><path d="M9.8 20.5v-5.3a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v5.3"/><line x1="16.8" y1="4.8" x2="16.8" y2="7.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  folder:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 18.5V6.5a1.5 1.5 0 0 1 1.5-1.5h4.2l1.8 2h7.5a1.5 1.5 0 0 1 1.5 1.5V10"/><path d="M3.5 18.5 5 10.5a1.2 1.2 0 0 1 1.2-1h4.6"/><path d="M14.2 9.5h5.2a1.1 1.1 0 0 1 1.1 1.3l-1.3 6.8a1.5 1.5 0 0 1-1.5 1.2H4.7a1.2 1.2 0 0 1-1.2-1.3Z"/><circle cx="12.5" cy="9.5" r="1.1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  bank:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 3.8 3.8 8.8 20.2 8.8"/><line x1="5" y1="18" x2="19" y2="18"/><line x1="3.5" y1="20.5" x2="20.5" y2="20.5"/><line x1="6.5" y1="9" x2="6.5" y2="18"/><line x1="10.2" y1="9" x2="10.2" y2="18"/><line x1="13.8" y1="9" x2="13.8" y2="18"/><line x1="17.5" y1="9" x2="17.5" y2="18"/><circle cx="12" cy="6.8" r="1.05" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  handshake:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5h2.5v7H3"/><path d="M21 8.5h-2.5v7H21"/><path d="M5.5 9.5 9 8l3.5 2 3-2 3 1.5"/><path d="M18.5 14.5 15 17.5a1.5 1.5 0 0 1-2.1 0l-1.4-1.4"/><path d="M5.5 14.5 9.5 18a1.5 1.5 0 0 0 2.1 0l4.4-4.2-2.8-2.3-2.2 1.8a1.5 1.5 0 0 1-2.1-.2"/><circle cx="4.2" cy="12" r="1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  ruler:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="m16.2 3.8 4 4L7.8 20.2l-4-4L16.2 3.8Z"/><line x1="14" y1="6" x2="16" y2="8"/><line x1="8" y1="12" x2="10" y2="14"/><line x1="6" y1="14" x2="8" y2="16"/><line x1="11" y1="9" x2="13.4" y2="11.4" stroke="var(--ic-accent,#FF6200)"/></svg>',
  portPlug:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="3.5" width="10" height="5.5" rx="1"/><path d="M6 9h12v5.5l-2 3H8l-2-3V9Z"/><line x1="9" y1="14" x2="15" y2="14"/><line x1="10" y1="17.5" x2="10" y2="21"/><line x1="14" y1="17.5" x2="14" y2="21"/><line x1="9.5" y1="3.5" x2="9.5" y2="6.3" stroke="var(--ic-accent,#FF6200)"/><line x1="12" y1="3.5" x2="12" y2="6.3" stroke="var(--ic-accent,#FF6200)"/><line x1="14.5" y1="3.5" x2="14.5" y2="6.3" stroke="var(--ic-accent,#FF6200)"/></svg>',
  palette:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.5a8.5 8.5 0 1 0 0 17h1.4a2 2 0 0 0 1.5-3.3 1.7 1.7 0 0 1 1.3-2.7h1.8a2.5 2.5 0 0 0 2.5-2.5A8.5 8.5 0 0 0 12 3.5Z"/><circle cx="7.8" cy="11.2" r="1.1"/><circle cx="10.2" cy="7.8" r="1.1"/><circle cx="14.2" cy="7.8" r="1.1"/><circle cx="16.5" cy="11.2" r="1.35" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  image:       '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="17" height="15" rx="2.2"/><path d="m4.5 16.5 4.8-4.8 3.6 3.6 2.8-2.8 4.3 4.3"/><circle cx="15.5" cy="8.8" r="1.4" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  eye:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 12s3.7-6 9.5-6 9.5 6 9.5 6-3.7 6-9.5 6-9.5-6-9.5-6Z"/><circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="1.2" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  edit:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 19.5 6 14.5 16.5 4a2.1 2.1 0 0 1 3 3L9 17.5l-4.5 2Z"/><line x1="14.2" y1="6.3" x2="17.7" y2="9.8" stroke="var(--ic-accent,#FF6200)"/></svg>',
  save:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 4h11l3 3v12a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19V5.5A1.5 1.5 0 0 1 5.5 4Z"/><path d="M7.5 4v5h7.5V4"/><path d="M7.5 20.5v-6.5h9v6.5"/><line x1="12.5" y1="6" x2="12.5" y2="7.5" stroke="var(--ic-accent,#FF6200)"/></svg>',
  undo:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 9.5H15a4.5 4.5 0 1 1 0 9h-4"/><polyline points="9.5 6 5.5 9.5 9.5 13" stroke="var(--ic-accent,#FF6200)"/></svg>',
  lock:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8.2 10.5V7.8a3.8 3.8 0 1 1 7.6 0v2.7"/><circle cx="12" cy="14.5" r="1.2" fill="var(--ic-accent,#FF6200)" stroke="none"/><line x1="12" y1="15.2" x2="12" y2="17.2" stroke="var(--ic-accent,#FF6200)"/></svg>',
  key:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M13.8 14.2a4.6 4.6 0 1 0-4-4L4 16v3.5h3.5l1.2-1.2v-1.8h1.8l1.3-1.3 2-1Z"/><circle cx="15.6" cy="8.4" r="1.3" stroke="var(--ic-accent,#FF6200)"/></svg>',
  megaphone:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 5 8.5 9H5.5a1.5 1.5 0 0 0-1.5 1.5v3A1.5 1.5 0 0 0 5.5 15h3l9 4V5Z"/><path d="M7.5 15v3.5a1.5 1.5 0 0 0 3 0V16"/><path d="M17.5 9.2a2.8 2.8 0 0 1 0 5.6" stroke="var(--ic-accent,#FF6200)"/></svg>',
  car:         '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5H3.5v-3.5l1.8-1 2.2-3.5h7.2l2.6 3.5 2.7.8a1.2 1.2 0 0 1 .8 1.1v2.6h-1.6"/><line x1="9.2" y1="16.5" x2="14.8" y2="16.5"/><line x1="6.8" y1="12" x2="16.8" y2="12"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><circle cx="17" cy="17" r="0.95" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  bolt:        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="13.5 3.5 6 13.2 11.5 13.2 10.5 20.5 18 10.8 12.5 10.8 13.5 3.5"/><circle cx="12" cy="12" r="1.1" fill="var(--ic-accent,#FF6200)" stroke="none"/></svg>',
  settings:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v2m0 12v2M4 12h2m12 0h2m-2.3-5.7-1.4 1.4m-8.6 8.6-1.4 1.4m11.4 0-1.4-1.4M7.7 7.7 6.3 6.3"/><circle cx="12" cy="12" r="5.5"/><circle cx="12" cy="12" r="2.1" stroke="var(--ic-accent,#FF6200)"/></svg>'
};

function uiIcon(name, cls) {
  var svg = (typeof ICONS !== 'undefined' && ICONS[name]) ? ICONS[name] : '';
  if (!svg) return '';
  return '<span class="se-ic' + (cls ? (' ' + cls) : '') + '" aria-hidden="true">' + svg + '</span>';
}
if (typeof window !== 'undefined') window.uiIcon = uiIcon;

// ─── 8 РОЛЕЙ СИСТЕМЫ ────────────────────────────────────────────────────────
var STOCK_ROLES = {
  admin: {
    code: 'admin',
    name: 'Администратор',
    icon: ICONS.tool,
    badgeClass: 'b-red',
    description: 'Полный доступ, системные настройки'
  },
  director: {
    code: 'director',
    name: 'Руководитель',
    icon: ICONS.userCheck,
    badgeClass: 'b-purple',
    description: 'Сквозной обзор, общая аналитика, отчеты'
  },
  manager: {
    code: 'manager',
    name: 'Менеджер',
    icon: ICONS.tasks,
    badgeClass: 'b-blue',
    description: 'Ведение заявок, аналитика по регионам'
  },
  to_engineer: {
    code: 'to_engineer',
    name: 'Специалист ТО / Логист',
    icon: ICONS.tech,
    badgeClass: 'b-cyan',
    description: 'Внешние договоры, ТЗ, цепи поставок, логистика и аналитика'
  },
  logistics: {
    code: 'logistics',
    name: 'Специалист по логистике',
    icon: ICONS.box,
    badgeClass: 'b-yellow',
    description: 'Склады, ТМЦ, снабжение, отгрузки'
  },
  designer: {
    code: 'designer',
    name: 'Проектировщик',
    icon: ICONS.fileText,
    badgeClass: 'b-teal',
    description: 'Сроки, материалы, схемы, выпуск ИД'
  },
  accountant: {
    code: 'accountant',
    name: 'Финансист',
    icon: ICONS.calc,
    badgeClass: 'b-green',
    description: 'Финансовая аналитика, счета, оплаты КС-2/КС-3'
  },
  installer: {
    code: 'installer',
    name: 'Монтажник',
    icon: ICONS.worker,
    badgeClass: 'b-gray',
    description: 'Полевой интерфейс, наряды, списание ТМЦ'
  },
  contractor_admin: {
    code: 'contractor_admin',
    name: 'Кабинет подрядчика',
    icon: ICONS.contractors,
    badgeClass: 'b-orange',
    description: 'Заявки организации-подрядчика, управление штатом и доступами монтажников'
  }
};

var STOCK_ROLE_LIST = Object.values(STOCK_ROLES);

function getUserRoleInfo(roleCode) {
  if (!roleCode) return STOCK_ROLES.installer;
  var r = String(roleCode).trim().toLowerCase();
  if (r === 'worker') return STOCK_ROLES.installer;
  return STOCK_ROLES[r] || { code: r, name: r, icon: ICONS.profile, badgeClass: 'b-gray', description: '' };
}

var NAV_SECTIONS = [
  {
    title: 'ОСНОВНОЕ',
    items: [
      { id: 'contracts',   icon: ICONS.contracts,   label: 'Контракты' },
      { id: 'tasks',       icon: ICONS.tasks,       label: 'Заявки' },
      { id: 'company_hub', icon: ICONS.contractors, label: 'Компания' },
      { id: 'my_team',     icon: ICONS.users,       label: 'Мои монтажники' },
      { id: 'kanban',      icon: ICONS.kanban,      label: 'Канбан' },
      { id: 'marches',     icon: ICONS.marches,     label: 'Маршруты' },
      { id: 'supply',      icon: ICONS.supply,      label: 'Цепи' }
    ]
  },
  {
    title: 'АНАЛИТИКА',
    items: [
      { 
        id: 'dashboard',   
        icon: ICONS.dashboard,   
        label: 'Обзор',
        hasChildren: true,
        children: [
          { id: 'dash-summary',     label: 'Сводка' },
          { id: 'dash-customers',   label: 'Заказчики' },
          { id: 'dash-executors',   label: 'Исполнители' },
          { id: 'dash-calendar',    label: 'Календарь' },
          { id: 'dash-materials',   label: 'Материалы' },
          { id: 'dash-payments-in', label: 'Оплаты нам' },
          { id: 'dash-payments-out',label: 'Оплаты наши' }
        ]
      }
    ]
  },
  {
    title: 'СПРАВОЧНИКИ',
    items: [
      { id: 'contractors',     icon: ICONS.contractors, label: 'Организации' },
      { id: 'sub_contracts',   icon: ICONS.contracts,   label: 'Договоры субподряда' },
      { id: 'customer_tariffs',icon: ICONS.warehouse,   label: 'Тарифная сетка Заказчика' },
      { id: 'sub_pricelists',  icon: ICONS.calc,        label: 'Прайсы субподряда' },
      { id: 'templates',       icon: ICONS.fileText,    label: 'Шаблоны документов' },
      { id: 'users',           icon: ICONS.users,       label: 'Люди' }
    ]
  },
  {
    title: 'СЕРВИС',
    items: [
      { id: 'data',        icon: ICONS.data,        label: 'Данные' },
      { id: 'chat',        icon: ICONS.chat,        label: 'Чат' },
      { id: 'logs',        icon: ICONS.logs,        label: 'Журнал' },
      { id: 'help',        icon: ICONS.help,        label: 'Инструкция' }
    ]
  }
];

var NAV = [];
NAV_SECTIONS.forEach(function(sec) {
  NAV = NAV.concat(sec.items);
});

// ─── OFFLINE-FIRST & INDEXEDDB ────────────────────────────────────────────────
var OFFLINE_DB_NAME = 'StockeasyOfflineDB';
var OFFLINE_DB_VERSION = 1;
var _offlineDbPromise = null;
