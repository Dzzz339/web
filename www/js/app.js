function init() {
  setupOfflineListeners();
  if (S.user && !isPageAllowedForRole(S.page, S.user.role)) {
    S.page = getDefaultPageForRole(S.user.role);
  }
  renderNav();
  if (!S.token) {
    renderApp();
    return;
  }
  if (typeof refreshSessionToken === 'function') {
    refreshSessionToken();
  }

  loadNotifications();
  if (window.StockeasyPush && window.StockeasyPush.init) {
    window.StockeasyPush.init();
  }
  if (!window.notifInterval) {
    window.notifInterval = setInterval(loadNotifications, 30000);
  }

  initChatSocket();
  
  setApp('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.75rem">Загрузка…</p></div>');

  // Читаем локальный кэш из IndexedDB, чтобы приложение мгновенно работало даже без сети
  Promise.all([
    idbGet('stats'),
    idbGet('tasks'),
    idbGet('chains'),
    idbGet('import-info'),
    idbGet('marches'),
    idbGet('users'),
    idbGet('contractors'),
    idbGet('contracts')
  ]).then(function(cached) {
    var cachedStats = cached[0] || {};
    var cachedTasks = Array.isArray(cached[1]) ? cached[1] : [];
    var cachedChains = Array.isArray(cached[2]) ? cached[2] : [];
    var cachedImportInfo = cached[3] || null;
    var cachedMarches = Array.isArray(cached[4]) ? cached[4] : [];
    var cachedUsers = Array.isArray(cached[5]) ? cached[5] : [];
    var cachedContractors = Array.isArray(cached[6]) ? cached[6] : [];
    var cachedContracts = Array.isArray(cached[7]) ? cached[7] : [];

    // МГНОВЕННЫЙ СТАРТ: если данные уже есть в локальном кэше (IndexedDB),
    // сразу показываем интерфейс пользователю за 50 мс, не заставляя ждать 30 секунд спиннера!
    var hasLocalCache = cachedTasks.length > 0 || cachedContracts.length > 0;
    if (hasLocalCache) {
      S.stats = cachedStats;
      S.tasks = cachedTasks;
      S.chains = cachedChains;
      S.importInfo = cachedImportInfo;
      S.marches = cachedMarches;
      S.contracts = cachedContracts;
      S.contractors = cachedContractors;
      S.users = cachedUsers;

      if (Array.isArray(S.chains) && S.chains.length) {
        var firstReal = S.chains.find(function(c){ return c.id && c.id !== '(без региона)'; });
        S.selChain = (firstReal || S.chains[0]).id;
      }

      refreshOutboxCount();
      renderApp();
    }

    var isWorkerRole = S.user && (S.user.role === 'worker' || S.user.role === 'installer' || S.user.role === 'contractor' || S.user.role === 'contractor_admin');
    var requests = [
      api('/stats').catch(function(){ return {}; }),
      api('/tasks').catch(function(){ return []; }),
      api('/chains').catch(function(){ return []; }),
      api('/import-info').catch(function(){ return null; }),
      api('/marches').catch(function(){ return []; }),
      !isWorkerRole ? api('/contracts').catch(function(){ return []; }) : Promise.resolve([]),
      !isWorkerRole ? api('/contractors').catch(function(){ return []; }) : Promise.resolve([]),
      !isWorkerRole ? api('/specialists').catch(function(){ return []; }) : Promise.resolve([]),
      (S.user && (S.user.role === 'admin' || S.user.role === 'director')) ? api('/users').catch(function(){ return []; }) : Promise.resolve([]),
      api('/own-companies').catch(function(){ return []; }),
      api('/subcontract-contracts').catch(function(){ return []; }),
      api('/subcontract-pricelists').catch(function(){ return []; }),
      api('/customer-tariffs/regions').catch(function(){ return []; })
    ];

    Promise.all(requests).then(function(res) {
      var netStats = (res[0] && !res[0].error) ? res[0] : cachedStats;
      var netTasks = Array.isArray(res[1]) ? res[1] : cachedTasks;
      var netChains = Array.isArray(res[2]) ? res[2] : cachedChains;
      var netImportInfo = (res[3] && !res[3].error) ? res[3] : cachedImportInfo;
      var netMarches = Array.isArray(res[4]) ? res[4] : cachedMarches;
      var contractsData = (res[5] && res[5].contracts) ? res[5].contracts : (Array.isArray(res[5]) ? res[5] : cachedContracts);
      var netContractors = Array.isArray(res[6]) ? res[6] : cachedContractors;
      var netSpecialists = Array.isArray(res[7]) ? res[7] : [];
      var netUsers = Array.isArray(res[8]) ? res[8] : cachedUsers;
      var netOwnCompanies = Array.isArray(res[9]) ? res[9] : [];
      var netSubContracts = Array.isArray(res[10]) ? res[10] : [];
      var netSubPricelists = Array.isArray(res[11]) ? res[11] : [];
      var netCustomerTariffRegions = Array.isArray(res[12]) ? res[12] : [];

      S.stats = netStats;
      S.tasks = netTasks;
      S.chains = netChains;
      S.importInfo = netImportInfo;
      S.marches = netMarches;
      S.contracts = contractsData;
      if (res[5] && res[5].stats) S.contractStats = res[5].stats;
      S.contractors = netContractors;
      S.specialists = netSpecialists;
      S.users = netUsers;
      S.ownCompanies = netOwnCompanies;
      S.subContracts = netSubContracts;
      S.subPricelists = netSubPricelists;
      S.customerTariffRegions = netCustomerTariffRegions;

      // Обновляем локальный кэш свежими данными с сервера
      if (Array.isArray(netTasks) && netTasks.length) idbSet('tasks', netTasks);
      if (Array.isArray(contractsData) && contractsData.length) idbSet('contracts', contractsData);
      if (Array.isArray(netContractors) && netContractors.length) idbSet('contractors', netContractors);
      if (Array.isArray(netUsers) && netUsers.length) idbSet('users', netUsers);
      if (Array.isArray(netSubContracts) && netSubContracts.length) idbSet('subcontract-contracts', netSubContracts);
      if (Array.isArray(netSubPricelists) && netSubPricelists.length) idbSet('subcontract-pricelists', netSubPricelists);
      if (Array.isArray(netMarches) && netMarches.length) idbSet('marches', netMarches);
      if (netStats && Object.keys(netStats).length) idbSet('stats', netStats);

      if (Array.isArray(S.chains) && S.chains.length) {
        var firstReal = S.chains.find(function(c){ return c.id && c.id !== '(без региона)'; });
        S.selChain = (firstReal || S.chains[0]).id;
      }

      refreshOutboxCount();
      renderApp();

      // Фоновая актуализация профиля текущего пользователя
      if (S.token) {
        api('/profile').then(function(p) {
          if (p && p.id && S.user) {
            var updatedUser = Object.assign({}, S.user, {
              fullName: p.fullName || p.full_name || S.user.fullName,
              email: p.email !== undefined ? p.email : S.user.email,
              avatarUrl: p.avatarUrl || null
            });
            S.user = updatedUser;
            try { localStorage.setItem('user', JSON.stringify(updatedUser)); } catch(e){}
            renderNav();
          }
        }).catch(function(){});
      }

      if (S.isOnline) {
        syncOutbox();
      } else if (S.token && (typeof navigator === 'undefined' || navigator.onLine !== false) && typeof window.checkServerConnectivity === 'function') {
        window.checkServerConnectivity({ silent: true, sync: true });
      }
    }).catch(function(err) {
      console.warn("Network init failed, loading from local offline cache:", err);
      var navOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (navOffline) {
        S.isOnline = false;
      } else if (S.token && typeof window.checkServerConnectivity === 'function') {
        window.checkServerConnectivity({ silent: true, sync: true });
      }
      S.stats = cachedStats;
      S.tasks = cachedTasks;
      S.chains = cachedChains;
      S.importInfo = cachedImportInfo;
      S.marches = cachedMarches;
      S.users = cachedUsers;
      S.contractors = cachedContractors;
      S.contracts = cachedContracts;

      if (Array.isArray(S.chains) && S.chains.length) {
        var firstReal = S.chains.find(function(c){ return c.id && c.id !== '(без региона)'; });
        S.selChain = (firstReal || S.chains[0]).id;
      }

      refreshOutboxCount();
      renderApp();
    });
  });
}


function getDefaultPageForRole(role) {
  var r = String(role || '').toLowerCase();
  if (r === 'worker' || r === 'installer' || r === 'contractor' || r === 'contractor_admin') return 'tasks';
  if (r === 'to_engineer' || r === 'designer') return 'tasks';
  if (r === 'logistics') return 'supply';
  return 'dashboard';
}

function isPageAllowedForRole(page, role) {
  var r = String(role || '').toLowerCase();
  if (r === 'admin') return true;
  if (!page || page === 'profile' || page === 'company_hub') return true;

  if (r === 'contractor_admin') {
    return ['tasks', 'card', 'my_team', 'chat', 'help'].includes(page);
  }
  if (r === 'worker' || r === 'installer' || r === 'contractor') {
    return ['tasks', 'card', 'chat', 'help'].includes(page);
  }
  if (r === 'director') {
    return !['data', 'logs'].includes(page);
  }
  if (r === 'manager') {
    return ['dashboard', 'contracts', 'sub_contracts', 'sub_pricelists', 'customer_tariffs', 'templates', 'tasks', 'card', 'kanban', 'marches', 'march-detail', 'contractors', 'chat', 'help'].includes(page) || page.startsWith('dash-');
  }
  if (r === 'to_engineer' || r === 'logistics') {
    return ['dashboard', 'contracts', 'sub_contracts', 'sub_pricelists', 'customer_tariffs', 'templates', 'supply', 'tasks', 'card', 'kanban', 'marches', 'march-detail', 'contractors', 'data', 'chat', 'help'].includes(page) || page.startsWith('dash-');
  }
  if (r === 'designer') {
    return ['contracts', 'sub_contracts', 'sub_pricelists', 'customer_tariffs', 'templates', 'tasks', 'card', 'kanban', 'chat', 'help'].includes(page);
  }
  if (r === 'accountant') {
    return ['dashboard', 'contracts', 'sub_contracts', 'sub_pricelists', 'customer_tariffs', 'templates', 'tasks', 'card', 'contractors', 'chat', 'help'].includes(page) || page.startsWith('dash-');
  }
  return true;
}

window.getDefaultPageForRole = getDefaultPageForRole;
window.isPageAllowedForRole = isPageAllowedForRole;

function backupCardDraftToLocalStorage() {
  if (S.cardId && S.cardDraft) {
    var hasDraft = (
      Object.keys(S.cardDraft).filter(function(k){ return !k.startsWith('_'); }).length > 0 ||
      !!S.cardDraft._smrDirty ||
      !!S.cardDraft._tmcDirty
    );
    if (hasDraft) {
      try {
        localStorage.setItem('task_draft_' + S.cardId, JSON.stringify(S.cardDraft));
      } catch(e) {}
    } else {
      try {
        localStorage.removeItem('task_draft_' + S.cardId);
      } catch(e) {}
    }
  }
}
window.backupCardDraftToLocalStorage = backupCardDraftToLocalStorage;

function clearCardDraftFromLocalStorage(taskId) {
  var id = taskId || S.cardId;
  if (id) {
    try {
      localStorage.removeItem('task_draft_' + id);
    } catch(e) {}
  }
}
window.clearCardDraftFromLocalStorage = clearCardDraftFromLocalStorage;

function updateCardSaveBar() {
  var host = document.querySelector('.content-wrapper') || document.body;
  var bar = document.getElementById('card_unsaved_bar');
  var hasDraft = S.cardDraft && (
    Object.keys(S.cardDraft).filter(function(k){ return !k.startsWith('_'); }).length > 0 ||
    !!S.cardDraft._smrDirty ||
    !!S.cardDraft._tmcDirty
  );
  backupCardDraftToLocalStorage();
  if (hasDraft) {
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'card_unsaved_bar';
      bar.className = 'unsaved-bar';
      bar.innerHTML = '<span><span class="mob-hide-on-mobile">⚠️ </span>У вас есть несохранённые изменения</span>' +
        '<button class="btn btn-sm" id="cardSaveBtn" onclick="window.saveCard(false)"><span class="mob-hide-on-mobile">💾 </span>Сохранить</button>' +
        '<button class="btn btn-sm btn-ghost" id="cardResetBtn" onclick="window._resetCardDraft()"><span class="mob-hide-on-mobile">↩️ </span>Сбросить</button>';
      host.appendChild(bar);
    } else if (host && bar.parentElement !== host) {
      host.appendChild(bar);
    }
    bar.style.display = 'flex';
  } else {
    if (bar) bar.style.display = 'none';
  }
}
window.updateCardSaveBar = updateCardSaveBar;

function go(page) {
  if (page !== 'card') {
    var staleUnsavedBar = document.getElementById('card_unsaved_bar');
    if (staleUnsavedBar) staleUnsavedBar.style.display = 'none';
  }
  if (page === 'tasks') {
    S.lastOpenedTaskId = null;
  }
  if (S.page === 'card' && S.cardId) {
    S.lastOpenedTaskId = S.cardId;
  }
  if (S.page === 'card' && S.cardDraft && Object.keys(S.cardDraft).length > 0) {
    if (typeof window.saveCard === 'function') window.saveCard(true);
  }
  if (S.user && !isPageAllowedForRole(page, S.user.role)) {
    if (typeof showToast === "function") showToast("⚠️ Данный раздел недоступен для вашей роли", "warning");
    return;
  }
  S.page = page;
  toggleMobileSidebar(false);
  renderNav();
  renderApp();

  // Подсветка активной вкладки в мобильном навбаре
  var navItems = document.querySelectorAll('.mob-nav-item');
  if (navItems.length) {
    navItems.forEach(function(item) {
      var tab = item.getAttribute('data-tab');
      item.classList.toggle('active', tab === page || (tab === 'dashboard' && page.startsWith('dash-')) || (tab === 'tasks' && page === 'card') || (tab === 'company_hub' && page === 'my_team'));
    });
  }
}
window.go = go;

// ─── SIDEBAR & NAV ───────────────────────────────────────────────────────────

function handleLogoClick() {
  var sb = document.getElementById('sidebar');
  if (sb && sb.classList.contains('collapsed')) {
    toggleSidebarCollapse();
  }
}

function toggleSidebarCollapse() {
  var sb = document.getElementById('sidebar');
  var logo = document.getElementById('sidebar-logo');
  if (!sb) return;
  var isCollapsed = sb.classList.toggle('collapsed');
  var icon = document.getElementById('collapse-icon');
  if (icon) icon.textContent = isCollapsed ? '▶' : '◀';
  if (logo) logo.title = isCollapsed ? 'Нажмите, чтобы развернуть меню' : 'Stockeasy';
  localStorage.setItem('sidebar_collapsed', isCollapsed ? 'true' : 'false');
}

function toggleMobileSidebar(open) {
  var sb = document.getElementById('sidebar');
  var backdrop = document.getElementById('sidebar-backdrop');
  if (!sb || !backdrop) return;
  if (open === undefined) {
    var isOpen = sb.classList.contains('mobile-open');
    sb.classList.toggle('mobile-open', !isOpen);
    backdrop.classList.toggle('active', !isOpen);
  } else {
    sb.classList.toggle('mobile-open', open);
    backdrop.classList.toggle('active', open);
  }
}

function handleMobileTopbarBack() {
  if (typeof window.closeMobileStatusPopover === 'function') window.closeMobileStatusPopover();
  if (S.page === 'card') {
    go('tasks');
    return;
  }
  if (S.page === 'march-detail') {
    go('marches');
    return;
  }
  go(getDefaultPageForRole(S.user && S.user.role));
}
window.handleMobileTopbarBack = handleMobileTopbarBack;

function renderNav() {
  var sb = document.getElementById('sidebar');
  var topbar = document.getElementById('topbar');
  var navEl = document.getElementById('sidebar-nav');
  var footerEl = document.getElementById('sidebar-footer');
  var topbarTitle = document.getElementById('topbar-title');
  var notifContainer = document.getElementById('notif-container');
  var logo = document.getElementById('sidebar-logo');

  var mobNav = document.getElementById('mobile-bottom-nav');

  // Если не авторизован — скрываем сайдбар, топбар и нижнюю мобильную навигацию
  if (!S.token) {
    document.body.classList.add('not-authenticated');
    document.body.classList.remove('mob-subpage-active');
    document.body.classList.remove('mob-card-page-active');
    document.body.classList.remove('mob-v2-dash-active');
    document.body.classList.remove('mob-card-chat-active');
    document.body.classList.remove('mob-role-worker');
    if (sb) sb.style.display = 'none';
    if (topbar) topbar.style.display = 'none';
    if (mobNav) mobNav.style.setProperty('display', 'none', 'important');
    if (typeof window.syncProvenanceTopbar === 'function') window.syncProvenanceTopbar();
    return;
  }

  // Если авторизован — показываем сайдбар, топбар и навигацию
  document.body.classList.remove('not-authenticated');
  var navUserRole = (S.user && S.user.role) ? String(S.user.role).toLowerCase() : '';
  var isWorkerNavRole = ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].indexOf(navUserRole) !== -1;
  document.body.classList.toggle('mob-role-worker', isWorkerNavRole);
  if (mobNav) {
    mobNav.style.removeProperty('display');
    mobNav.querySelectorAll('.mob-nav-item').forEach(function(item) {
      var tab = item.getAttribute('data-tab');
      var allowed = !S.user || typeof isPageAllowedForRole !== 'function' || isPageAllowedForRole(tab, S.user.role);
      item.style.display = allowed ? '' : 'none';
      item.classList.toggle('active', tab === S.page || (tab === 'dashboard' && S.page.startsWith('dash-')) || (tab === 'tasks' && S.page === 'card') || (tab === 'company_hub' && S.page === 'my_team'));
    });
  }
  if (sb) sb.style.display = 'flex';
  if (topbar) topbar.style.display = 'flex';
  if (notifContainer) notifContainer.style.display = 'block';
  if (typeof window.syncProvenanceTopbar === 'function') window.syncProvenanceTopbar();
  updateNetworkStatusUI();

  // Восстанавливаем сохраненное состояние сворачивания сайдбара
  var isCollapsed = localStorage.getItem('sidebar_collapsed') === 'true';
  if (sb) {
    if (isCollapsed) {
      sb.classList.add('collapsed');
      var icon = document.getElementById('collapse-icon');
      if (icon) icon.textContent = '▶';
      if (logo) logo.title = 'Нажмите, чтобы развернуть меню';
    } else {
      sb.classList.remove('collapsed');
      var icon = document.getElementById('collapse-icon');
      if (icon) icon.textContent = '◀';
      if (logo) logo.title = 'Stockeasy';
    }
  }

  // Контекстная кнопка «Назад» в мобильной шапке для вложенных экранов
  document.body.classList.toggle('mob-subpage-active', S.page === 'card' || S.page === 'march-detail');
  document.body.classList.toggle('mob-card-page-active', S.page === 'card');
  document.body.classList.toggle('mob-v2-dash-active', S.page === 'dashboard');
  if (S.page !== 'card') {
    document.body.classList.remove('mob-card-chat-active', 'mob-v2-hub-mode', 'mob-v2-full-mode');
    if (typeof window.closeMobileHubSheet === 'function') window.closeMobileHubSheet();
  }

  // Обновляем заголовок в топбаре
  var curItem = NAV.find(function(it){ return it.id === S.page; });
  if (topbarTitle) {
    if (S.page === 'profile') {
      topbarTitle.innerHTML = '<span class="topbar-title-icon">' + ICONS.profile + '</span><span>Мой профиль</span>';
    } else if (S.page === 'card' && S.cardId) {
      topbarTitle.innerHTML = '<span class="topbar-title-icon">' + ICONS.tasks + '</span><span>№ ' + escHtml(String(S.cardId)) + '</span>';
    } else if (S.page === 'dashboard' && typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive()) {
      topbarTitle.innerHTML = '<span class="topbar-title-icon">' + (curItem ? curItem.icon : ICONS.dashboard) + '</span><span>Сводка</span>';
    } else if (curItem) {
      topbarTitle.innerHTML = '<span class="topbar-title-icon">' + curItem.icon + '</span><span>' + escHtml(curItem.label) + '</span>';
    } else if (S.page.startsWith('dash-')) {
      var dashItem = NAV.find(function(it){ return it.id === 'dashboard'; });
      var dashChild = dashItem && dashItem.children ? dashItem.children.find(function(c){ return c.id === S.page; }) : null;
      var label = dashChild ? ('Обзор · ' + dashChild.label) : 'Обзор';
      topbarTitle.innerHTML = '<span class="topbar-title-icon">' + (dashItem ? dashItem.icon : ICONS.dashboard) + '</span><span>' + escHtml(label) + '</span>';
    } else {
      topbarTitle.innerHTML = 'Stockeasy';
    }
  }

  // Рендерим категории навигации
  if (navEl) {
    navEl.innerHTML = '';
    NAV_SECTIONS.forEach(function(sec) {
      // Фильтруем пункты по роли пользователя (8 ролей)
      var visibleItems = sec.items.filter(function(item) {
        if (!S.user) return false;
        var role = String(S.user.role || '').toLowerCase();
        if (role === 'admin') return true; // Администратор видит всё

        // Кабинет организации-подрядчика
        if (role === 'contractor_admin') {
          return item.id === 'tasks' || item.id === 'company_hub' || item.id === 'my_team' || item.id === 'chat' || item.id === 'help';
        }
        // Монтажник (полевой) и подрядчик
        if (role === 'worker' || role === 'installer' || role === 'contractor') {
          return item.id === 'tasks' || item.id === 'company_hub' || item.id === 'chat' || item.id === 'help';
        }
        // Руководитель
        if (role === 'director') {
          return item.id !== 'data' && item.id !== 'logs';
        }
        // Менеджер
        if (role === 'manager') {
          return ['dashboard', 'contracts', 'tasks', 'company_hub', 'kanban', 'marches', 'contractors', 'chat', 'help'].includes(item.id);
        }
        // Специалист ТО / Логист (объединенные права: Цепи + Обзор + Маршруты)
        if (role === 'to_engineer' || role === 'logistics') {
          return ['dashboard', 'contracts', 'tasks', 'company_hub', 'kanban', 'marches', 'supply', 'data', 'sub_contracts', 'sub_pricelists', 'customer_tariffs', 'contractors', 'chat', 'help'].includes(item.id);
        }
        // Проектировщик
        if (role === 'designer') {
          return ['contracts', 'tasks', 'company_hub', 'kanban', 'chat', 'help'].includes(item.id);
        }
        // Финансист
        if (role === 'accountant') {
          return ['dashboard', 'contracts', 'tasks', 'company_hub', 'contractors', 'chat', 'help'].includes(item.id);
        }
        return true;
      });

      if (!visibleItems.length) return;

      // Заголовок секции
      var secTitle = document.createElement('div');
      secTitle.className = 'sidebar-sec-title';
      secTitle.textContent = sec.title;
      navEl.appendChild(secTitle);

      // Кнопки разделов
      visibleItems.forEach(function(item) {
        var isDashSub = S.page.startsWith('dash-');
        var isActive = S.page === item.id || (item.id === 'dashboard' && isDashSub);
        var isDashOpen = S.dashMenuOpen !== undefined ? S.dashMenuOpen : (isActive || isDashSub);

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sidebar-item' + (isActive ? ' active' : '');
        btn.title = item.label;

        var arrowHtml = item.hasChildren ? '<span class="sidebar-arrow' + (isDashOpen ? ' open' : '') + '">▶</span>' : '';
        btn.innerHTML = '<span class="sidebar-item-icon">' + item.icon + '</span><span class="sidebar-item-label">' + item.label + '</span>' + arrowHtml;

        btn.onclick = function(e) {
          if (item.hasChildren) {
            var sb = document.getElementById('sidebar');
            if (sb && sb.classList.contains('collapsed')) {
              toggleSidebarCollapse();
            }
            S.dashMenuOpen = !isDashOpen;
            if (S.page !== 'dashboard' && !S.page.startsWith('dash-')) {
              go('dashboard');
            } else {
              renderNav();
            }
          } else {
            go(item.id);
          }
        };
        navEl.appendChild(btn);

        // Рендерим подменю для Обзора
        if (item.hasChildren && item.children && isDashOpen) {
          var subWrap = document.createElement('div');
          subWrap.className = 'sidebar-submenu';
          item.children.forEach(function(sub) {
            var subActive = (sub.id === 'dash-summary' && S.page === 'dashboard') || (S.page === sub.id);
            var subBtn = document.createElement('button');
            subBtn.type = 'button';
            subBtn.className = 'sidebar-subitem' + (subActive ? ' active' : '');
            subBtn.textContent = sub.label;
            subBtn.onclick = function() {
              if (sub.id === 'dash-summary') go('dashboard');
              else go(sub.id);
            };
            subWrap.appendChild(subBtn);
          });
          navEl.appendChild(subWrap);
        }
      });
    });
  }

  // Рендерим футер сайдбара (пользователь + выход)
  if (footerEl) {
    var userName = (S.user && (S.user.fullName || S.user.username)) || 'Пользователь';
    var rInfo = getUserRoleInfo(S.user && S.user.role);
    var userRole = rInfo.icon + ' ' + rInfo.name;
    var initial = (userName.trim()[0] || 'U').toUpperCase();
    var isProfileActive = S.page === 'profile';
    var avatarInner = (S.user && S.user.avatarUrl) 
      ? '<img src="' + escHtml(S.user.avatarUrl) + '" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" onerror="this.parentElement.innerHTML=\'' + initial + '\';if(S.user){S.user.avatarUrl=null;try{localStorage.setItem(\'user\',JSON.stringify(S.user))}catch(e){}}">'
      : initial;

    footerEl.innerHTML = 
      '<div class="sidebar-user' + (isProfileActive ? ' active' : '') + '" onclick="go(\'profile\')" title="' + escHtml(userName) + ' (' + rInfo.name + ') — Профиль">' +
        '<div class="sidebar-user-avatar">' + avatarInner + '</div>' +
        '<div class="sidebar-user-info">' +
          '<div class="sidebar-user-name">' + escHtml(userName) + '</div>' +
          '<div class="sidebar-user-role">' + userRole + '</div>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="sidebar-logout-btn" onclick="doLogout()" title="Выйти из аккаунта">' +
        '<span class="sidebar-item-icon">' + ICONS.logout + '</span>' +
        '<span class="sidebar-item-label">Выход</span>' +
      '</button>';
  }
}

function doLogout() {
  document.body.classList.add('not-authenticated');
  var mobNav = document.getElementById('mobile-bottom-nav');
  if (mobNav) mobNav.style.setProperty('display', 'none', 'important');
  localStorage.clear();
  location.reload();
}

function setApp(html) { document.getElementById('app').innerHTML = html; }
var kanbanSearchTimeout = null;
var searchTimeout = null;

// ─── RENDER ───────────────────────────────────────────────────────────────────
function renderApp() {
  if (!S.token) {
    document.body.classList.add('not-authenticated');
    var mobNav = document.getElementById('mobile-bottom-nav');
    if (mobNav) mobNav.style.setProperty('display', 'none', 'important');
    setApp(pageLogin());
    setTimeout(function() {
      var uEl = document.getElementById('luser');
      var savedLogin = localStorage.getItem('saved_login');
      if (uEl) {
        if (savedLogin) {
          uEl.value = savedLogin;
          var pEl = document.getElementById('lpass');
          if (pEl) pEl.focus();
        } else {
          uEl.focus();
        }
      }
    }, 50);
    return;
  }
  document.body.classList.remove('not-authenticated');
  if (S.user && !isPageAllowedForRole(S.page, S.user.role)) {
    S.page = getDefaultPageForRole(S.user.role);
    renderNav();
  }
  if (document.body) {
    document.body.classList.toggle('page-kanban-active', S.page === 'kanban');
  }

  // 1. ЗАПОМИНАЕМ ФОКУС И СКРОЛЛЫ (Безопасно)
  var kanbanScrollState = null;
  if (S.page === 'kanban') {
    var kBoard = document.querySelector('.kanban');
    if (kBoard) {
      kanbanScrollState = {
        boardLeft: kBoard.scrollLeft,
        cols: {}
      };
      document.querySelectorAll('.kcol').forEach(function(col) {
        var colCards = col.querySelector('.kcol-cards');
        var colStatus = col.getAttribute('data-status') || col.id;
        if (colCards && colStatus) {
          kanbanScrollState.cols[colStatus] = colCards.scrollTop;
        }
      });
    }
  }

  var activeEl = document.activeElement;
  var activeId = (activeEl && activeEl.id) ? activeEl.id : null;
  var activeName = (activeEl && activeEl.name) ? activeEl.name : null;
  var activePlaceholder = (activeEl && activeEl.placeholder) ? activeEl.placeholder : null;
  var start = null, end = null;
  
  // Проверяем, поддерживает ли элемент выделение (только для текстовых инпутов)
  try {
    if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA')) {
      start = activeEl.selectionStart;
      end = activeEl.selectionEnd;
    }
  } catch (e) {
    // Игнорируем, если элемент не поддерживает выбор (например, чекбоксы)
  }

  // 2. Отрисовка страницы (с защитой от падений интерфейса)
  try {
    if      (S.page === 'dashboard' || S.page.startsWith('dash-')) setApp(pageDash());
    else if (S.page === 'users')     setApp(pageUsers());
    else if (S.page === 'logs')      setApp(pageLogs());
    else if (S.page === 'aichat')    go('tasks');
    else if (S.page === 'chat')      setApp(pageChat());
    else if (S.page === 'contracts') setApp(pageContracts());
    else if (S.page === 'sub_contracts') setApp(pageSubContracts());
    else if (S.page === 'sub_pricelists') setApp(pageSubPricelists());
    else if (S.page === 'customer_tariffs') setApp(pageCustomerTariffs());
    else if (S.page === 'templates') renderTemplatesPage();
    else if (S.page === 'contractors') setApp(pageContractors());
    else if (S.page === 'company_hub') setApp(pageCompanyHub());
    else if (S.page === 'my_team')     setApp(pageMyTeam());
    else if (S.page === 'supply')    setApp(pageSupply());
    else if (S.page === 'kanban')    setApp(pageKanban());
    else if (S.page === 'tasks')     setApp(pageTasks());
    else if (S.page === 'card') {
      setApp(pageCard());
      if (S.cardId && typeof window.hydrateCardAsyncBlocks === 'function') {
        window.hydrateCardAsyncBlocks(S.cardId);
      } else {
        if (window.renderCardSmrCalculator && S.cardId) window.renderCardSmrCalculator(S.cardId);
        if (window.renderSmrChecklist && S.cardId) window.renderSmrChecklist(S.cardId);
      }
    }
    else if (S.page === 'data')      setApp(pageData());
    else if (S.page === 'marches')   setApp(pageMarches());
    else if (S.page === 'march-detail') setApp(pageMarchDetail());
    else if (S.page === 'profile')   setApp(pageProfile());
    else if (S.page === 'help')      setApp(pageHelp());
  } catch (renderErr) {
    console.error('Ошибка рендеринга раздела ' + S.page + ':', renderErr);
    setApp('<div class="banner banner-warn" style="margin:2rem;padding:1.5rem;background:#fef2f2;border:1.5px solid #f87171;border-radius:10px">' +
      '<h3 style="color:#b91c1c;margin:0 0 .5rem 0">⚠️ Ошибка при открытии раздела «' + (typeof escHtml === 'function' ? escHtml(S.page) : S.page) + '»</h3>' +
      '<p style="color:#7f1d1d;font-size:.9rem;margin:0 0 1rem 0">Текст ошибки: <b>' + (typeof escHtml === 'function' ? escHtml(renderErr.message) : renderErr.message) + '</b></p>' +
      '<pre style="background:#fff;padding:.75rem;border-radius:6px;font-size:.78rem;overflow-x:auto;color:#991b1b">' + (renderErr.stack || '') + '</pre>' +
      '<button class="btn btn-sm btn-primary" onclick="location.reload()" style="margin-top:1rem">🔄 Перезагрузить страницу</button>' +
    '</div>');
  }

  // 3. Вешаем события заново
  try {
    bindEvents();
  } catch (evErr) {
    console.warn('[bindEvents] Ошибка привязки событий:', evErr);
  }

  // 3.1. Восстанавливаем скролл канбана (доска и колонки)
  if (S.page === 'kanban' && kanbanScrollState) {
    var newBoard = document.querySelector('.kanban');
    if (newBoard) newBoard.scrollLeft = kanbanScrollState.boardLeft;
    document.querySelectorAll('.kcol').forEach(function(col) {
      var colCards = col.querySelector('.kcol-cards');
      var colStatus = col.getAttribute('data-status') || col.id;
      if (colCards && colStatus && kanbanScrollState.cols[colStatus] !== undefined) {
        colCards.scrollTop = kanbanScrollState.cols[colStatus];
      }
    });
  }

  // 3.2. Если было сохранено целевое место (строка таблицы, карточка), восстанавливаем
  if (window.restorePageScroll && window._savedScrollState && window._savedScrollState.targetId) {
    window.restorePageScroll();
  }

  // 3.3. Если открыт выбор подрядчика (S.cpTaskId) вне страницы tasks, рендерим его модалку
  var oldCp = document.getElementById('_app_contractor_picker_modal');
  if (oldCp) oldCp.remove();
  if (S.cpTaskId && S.page !== 'tasks' && typeof renderContractorPicker === 'function') {
    var cpWrap = document.createElement('div');
    cpWrap.innerHTML = renderContractorPicker();
    if (cpWrap.firstElementChild) {
      cpWrap.firstElementChild.id = '_app_contractor_picker_modal';
      document.body.appendChild(cpWrap.firstElementChild);
    }
  }

  // 4. ВОЗВРАЩАЕМ ФОКУС
  var elToFocus = null;
  if (activeId) {
    elToFocus = document.getElementById(activeId);
  } else if (activeName) {
    try {
      elToFocus = document.querySelector('input[name="' + CSS.escape(activeName) + '"], textarea[name="' + CSS.escape(activeName) + '"], select[name="' + CSS.escape(activeName) + '"]');
    } catch(e) {}
  } else if (activePlaceholder) {
    try {
      elToFocus = document.querySelector('input[placeholder="' + CSS.escape(activePlaceholder) + '"]');
    } catch(e) {}
  }
  if (elToFocus) {
    elToFocus.focus();
    if (start !== null && elToFocus.setSelectionRange) {
      try { elToFocus.setSelectionRange(start, end); } catch(e) {}
    }
  }
  if (typeof window.refreshUpdateUI === 'function') window.refreshUpdateUI();
}



// ─── СТРАНИЦЫ СПРАВОЧНИКОВ СУБПОДРЯДА ───────────────────────────────────────
// Реализованы в public/js/pages/subcontracts.js


// ─── HELPERS ─────────────────────────────────────────────────────────────────
// Загрузка и показ уведомлений

function loadNotifications() {
  if (!S.token) return;
  api('/notifications').then(function(list) {
    if (!Array.isArray(list)) return;
    S.notifications = list;
    if (window.StockeasyPush && window.StockeasyPush.processServerNotifications) {
      window.StockeasyPush.processServerNotifications(list);
    }
    
    var unreadCount = list.filter(n => !n.is_read).length;
    var badge = document.getElementById('notif-badge');
    var container = document.getElementById('notif-container');

    if (container) container.style.display = 'block';
    
    if (badge) {
      if (unreadCount > 0) {
        badge.textContent = unreadCount;
        badge.style.display = 'inline-block';
      } else {
        badge.style.display = 'none';
      }
    }
  });
}

function toggleNotifications() {
  var box = document.getElementById('notif-dropdown');
  if (!box) return;
  var isHidden = box.style.display === 'none';

  if (isHidden) {
    // 1. Сначала запрашиваем СВЕЖИЕ уведомления с сервера
    api('/notifications').then(function(list) {
      if (Array.isArray(list)) {
        S.notifications = list;
        
        // Обновляем бейдж с цифрой
        var unreadCount = list.filter(n => !n.is_read).length;
        var badge = document.getElementById('notif-badge');
        if (badge) {
          badge.textContent = unreadCount;
          badge.style.display = unreadCount > 0 ? 'inline-block' : 'none';
        }

        // Рендерим список
        var items = list.map(function(n) {
          var bg = n.is_read ? '#fff' : 'var(--orange-bg)';
          var relatedTask = n.link ? S.tasks.find(function(x){ return String(x.id) === String(n.link); }) : null;
          var showActions = relatedTask && relatedTask.assignmentStatus === 'pending' && relatedTask.assignee === (S.user.fullName || '');
          var actionsHtml = showActions
            ? '<div style="display:flex;gap:.4rem;margin-top:6px" onclick="event.stopPropagation()">' +
                '<button class="btn btn-sm" onclick="acceptTaskFromNotif(\'' + n.link + '\')">✅ Принять</button>' +
                '<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="declineTaskFromNotif(\'' + n.link + '\')">❌ Отказаться</button>' +
              '</div>'
            : '';
          return `
            <div style="padding:10px 14px; border-bottom:1px solid #f4f4f5; background:${bg}; cursor:pointer" onclick="openNotifLink('${n.link || ''}')">
              <div style="font-weight:600; color:var(--text); margin-bottom:2px">${n.title}</div>
              <div style="color:var(--text-2); font-size:.75rem">${n.body || ''}</div>
              <div style="color:var(--text-3); font-size:.65rem; margin-top:4px">${new Date(n.created_at).toLocaleString('ru')}</div>
              ${actionsHtml}
            </div>
          `;
        }).join('');
        
        document.getElementById('notif-list').innerHTML = items || '<div style="padding:15px; text-align:center; color:var(--text-3)">Нет уведомлений</div>';
      }
      box.style.display = 'block';
    });
  } else {
    box.style.display = 'none';
  }
}

function markNotifsRead() {
  api('/notifications/read-all', { method: 'PUT' }).then(function() {
    loadNotifications();
    var box = document.getElementById('notif-dropdown');
    if (box) box.style.display = 'none';
  });
}

function openNotifLink(link) {
  var box = document.getElementById('notif-dropdown');
  if (box) box.style.display = 'none';
  if (link) openCard(link); // Если в ссылке был ID заявки - открываем её
}

// Закрытие выпадашки при клике мимо
document.addEventListener('click', function(e) {
  var container = document.getElementById('notif-container');
  var box = document.getElementById('notif-dropdown');
  if (box && container && !container.contains(e.target)) {
    box.style.display = 'none';
  }
});


function pageLogin() {
  return `
    <div class="login-screen">
      <div class="login-card">
        <div class="login-header">
          <div class="login-logo-badge">
            <img src="images/logo.ico" alt="Stockeasy" onerror="this.style.display='none'">
          </div>
          <h1 class="login-title">Вход в Stockeasy</h1>
          <p class="login-subtitle">Единая система управления проектами и заявками</p>
        </div>

        <div id="lerr" class="login-error-alert" role="alert">
          <span style="font-size:1.15rem;line-height:1">⚠️</span>
          <span id="lerr-text"></span>
        </div>

        <form id="login-form" onsubmit="event.preventDefault(); doLogin();" autocomplete="on">
          <div class="login-group">
            <label class="login-label" for="luser">Логин или имя пользователя</label>
            <div class="login-input-wrap">
              <input id="luser" name="username" class="login-input" type="text" placeholder="Введите ваш логин" autocomplete="username" autofocus required>
            </div>
          </div>

          <div class="login-group">
            <label class="login-label" for="lpass">Пароль</label>
            <div class="login-input-wrap">
              <input id="lpass" name="password" class="login-input login-input-pass" type="password" placeholder="Введите пароль" autocomplete="current-password" required>
              <button type="button" class="login-eye-btn" onclick="toggleLoginPassword()" title="Показать или скрыть пароль" aria-label="Показать пароль">
                <svg id="eye-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
                  <circle cx="12" cy="12" r="3"></circle>
                </svg>
              </button>
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;margin:2px 0 16px 0;font-size:.82rem;">
            <label style="display:flex;align-items:center;gap:8px;color:var(--text-2);cursor:pointer;user-select:none;">
              <input type="checkbox" id="lremember" name="remember" checked style="accent-color:var(--orange, #f97316);width:16px;height:16px;cursor:pointer;">
              <span>Запомнить меня на этом устройстве</span>
            </label>
          </div>

          <button id="lbtn" type="submit" class="login-submit-btn">
            <span id="lbtn-text">Войти в систему</span>
          </button>
        </form>

        <div class="login-footer-info">
          Корпоративный доступ &bull; Stockeasy &copy; ${new Date().getFullYear()}
        </div>
      </div>
    </div>
  `;
}

function toggleLoginPassword() {
  var pInput = document.getElementById('lpass');
  var eyeIcon = document.getElementById('eye-icon');
  if (!pInput) return;
  if (pInput.type === 'password') {
    pInput.type = 'text';
    if (eyeIcon) {
      eyeIcon.innerHTML = `
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path>
        <line x1="1" y1="1" x2="23" y2="23"></line>
      `;
    }
  } else {
    pInput.type = 'password';
    if (eyeIcon) {
      eyeIcon.innerHTML = `
        <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
        <circle cx="12" cy="12" r="3"></circle>
      `;
    }
  }
}


function bindEvents() {
  // chain region rows
  document.querySelectorAll('[data-cid]').forEach(function(el) {
    el.addEventListener('click', function() { S.selChain = decodeURIComponent(el.dataset.cid); S.selChainStep = null; renderApp(); });
  });
  // chain step click
  document.querySelectorAll('[data-step]').forEach(function(el) {
    el.addEventListener('click', function() {
      var key = el.dataset.step;
      S.selChainStep = S.selChainStep === key ? null : key;
      renderApp();
    });
  });
  // chain manager filter
  var cmf = document.getElementById('chain_mgr_filter');
  if (cmf) cmf.addEventListener('change', function(){ S.chainMgr = this.value; renderApp(); });
  // kanban move
  document.querySelectorAll('.kmove').forEach(function(sel) {
    sel.addEventListener('change', function() { moveTask(sel.dataset.tid, sel.value); });
  });
  // kanban filters
  var kq = document.getElementById('kq');
  if (kq) {
    kq.addEventListener('input', function(){
      var val = this.value;
      clearTimeout(kanbanSearchTimeout);
      kanbanSearchTimeout = setTimeout(function() {
        S.kanbanQ = val;
        renderApp();
      }, 200);
    });
  }
  var kreg = document.getElementById('kreg');
  if (kreg) kreg.addEventListener('change', function(){ S.kanbanReg = this.value; renderApp(); });
  var kmgr = document.getElementById('kmgr');
  if (kmgr) kmgr.addEventListener('change', function(){ S.kanbanMgr = this.value; renderApp(); });
  var kcust = document.getElementById('kcust');
  if (kcust) kcust.addEventListener('change', function(){ S.kanbanCustomer = this.value; renderApp(); });

  // kanban horizontal mousewheel scroll
  if (S.page === 'kanban') {
    var kBoard = document.querySelector('.kanban');
    if (kBoard) {
      kBoard.addEventListener('wheel', function(e) {
        var cards = e.target.closest('.kcol-cards');
        var isAtLimit = false;
        if (cards) {
          var atTop = cards.scrollTop <= 0 && e.deltaY < 0;
          var atBottom = (cards.scrollTop + cards.clientHeight >= cards.scrollHeight - 2) && e.deltaY > 0;
          isAtLimit = atTop || atBottom;
        }
        if (!cards || isAtLimit) {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            kBoard.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }
      }, { passive: false });
    }
  }
  // add task
  var addBtn = document.getElementById('addBtn');
  if (addBtn) addBtn.addEventListener('click', addTask);
  var ntask = document.getElementById('ntask');
  if (ntask) ntask.addEventListener('keypress', function(e){ if(e.key==='Enter') addTask(); });
    // Живое отслеживание изменений карточки заявки (с показом плашки сохранения)
  // Живое отслеживание изменений карточки заявки (с показом плашки сохранения)
  var cardForm = document.getElementById('cardForm');
  if (cardForm) {
    cardForm.addEventListener('change', function(e) {
      var el = e.target;
      if (el.closest && (el.closest('#portsBlock') || el.closest('#taskMaterialsBlock'))) return;
      var fieldName = el.name || el.dataset.key || el.getAttribute('data-field');
      if (!fieldName) return;
      var newVal = (el.type === 'checkbox') ? el.checked : el.value;
      if (fieldName === 'smrActualEndDate') {
        delete S.cardDraft[fieldName];
        updateCardSaveBar();
        window.updateField(S.cardId, fieldName, newVal);
        return;
      }
      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(S.cardId); });
      if (!t) return;
      var origVal = t[fieldName];
      var isBool = typeof newVal === 'boolean';
      var same = false;
      if (isBool) {
        same = (!!origVal === newVal);
      } else if (el.type === 'date') {
        var oStr = origVal ? String(origVal).slice(0, 10) : '';
        var nStr = newVal ? String(newVal).slice(0, 10) : '';
        same = (oStr === nStr);
      } else if (el.type === 'number') {
        same = (newVal === '' && (origVal === null || origVal === undefined || origVal === '')) || (Number(origVal) === Number(newVal));
      } else {
        same = (String(origVal || '') === String(newVal));
      }
      if (same) {
        delete S.cardDraft[fieldName];
      } else {
        S.cardDraft[fieldName] = newVal;
      }

      if (fieldName === 'amount' || fieldName === 'inOrder') {
        var aInput = cardForm.querySelector('input[name="amount"]');
        var oInput = cardForm.querySelector('input[name="inOrder"]');
        var pInput = cardForm.querySelector('input[name="pricePerUnit"]');
        if (aInput && oInput && pInput) {
          var aVal = parseFloat(aInput.value) || 0;
          var oVal = parseFloat(oInput.value) || 0;
          if (aVal > 0 && oVal > 0) {
            var calcUnitPrice = Math.round(aVal / oVal);
            pInput.value = calcUnitPrice;
            S.cardDraft['pricePerUnit'] = calcUnitPrice;
          }
        }
      }
      updateCardSaveBar();
    });

    // Для текстовых и числовых полей — отмечаем несохраненные изменения при вводе
    cardForm.addEventListener('input', function(e) {
      var el = e.target;
      if (el.closest && (el.closest('#portsBlock') || el.closest('#taskMaterialsBlock'))) return;
      if (el.type === 'checkbox' || el.type === 'radio' || el.id === 'cardSmrActualEndDate') return;
      var fieldName = el.name || el.dataset.key || el.getAttribute('data-field');
      if (!fieldName) return;
      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(S.cardId); });
      if (!t) return;
      var origVal = t[fieldName];
      var same = false;
      if (el.type === 'date') {
        var oStr = origVal ? String(origVal).slice(0, 10) : '';
        var nStr = el.value ? String(el.value).slice(0, 10) : '';
        same = (oStr === nStr);
      } else if (el.type === 'number') {
        same = (el.value === '' && (origVal === null || origVal === undefined || origVal === '')) || (Number(origVal) === Number(el.value));
      } else {
        same = (String(origVal || '') === String(el.value || ''));
      }
      if (same) {
        delete S.cardDraft[fieldName];
      } else {
        S.cardDraft[fieldName] = el.value;
      }
      updateCardSaveBar();
    });
  }
  var cardConfirmCancelBtn = document.getElementById('cardConfirmCancelBtn');
  if (cardConfirmCancelBtn) cardConfirmCancelBtn.addEventListener('click', function(){ S.cardConfirmOpen = false; renderApp(); });
  var cardConfirmOkBtn = document.getElementById('cardConfirmOkBtn');
  if (cardConfirmOkBtn) cardConfirmOkBtn.addEventListener('click', function(){
    if (typeof window.saveCard === 'function') window.saveCard(false);
  });
  // task filters: быстрый поиск с дебаунсом
  var tq = document.getElementById('tq');
  if (tq) {
    tq.addEventListener('input', function() {
      var val = this.value;
      clearTimeout(searchTimeout); 
      searchTimeout = setTimeout(function() {
        S.taskQ = val;
        renderApp(); 
      }, 300);
    });
  }
  // file upload
  var ufile = document.getElementById('ufile');
  if (ufile) ufile.addEventListener('change', function(){ if(this.files[0]) doUpload(this.files[0]); });
  var uzone = document.getElementById('uzone');
  if (uzone) {
    uzone.addEventListener('dragover', function(e){ e.preventDefault(); uzone.classList.add('drag'); });
    uzone.addEventListener('dragleave', function(){ uzone.classList.remove('drag'); });
    uzone.addEventListener('drop', function(e){
      e.preventDefault(); uzone.classList.remove('drag');
      if (e.dataTransfer.files[0]) doUpload(e.dataTransfer.files[0]);
    });
  }

  if (typeof window.bindTasksEvents === 'function') {
    window.bindTasksEvents();
  }
}

window.addEventListener('beforeunload', function() {
  if (S.cardDraft && Object.keys(S.cardDraft).length > 0 && S.cardId) {
    if (typeof window.saveCard === 'function') window.saveCard(true);
  }
});

// ─── Парсинг Excel на стороне браузера ───────────────────────────────────────

function doLogin() {
  var uInput = document.getElementById('luser');
  var pInput = document.getElementById('lpass');
  var errBox = document.getElementById('lerr');
  var errText = document.getElementById('lerr-text');
  var btn = document.getElementById('lbtn');
  var btnText = document.getElementById('lbtn-text');

  if (!uInput || !pInput) return;

  var u = uInput.value.trim();
  var p = pInput.value;

  if (errBox) errBox.style.display = 'none';

  if (!u || !p) {
    if (errBox && errText) {
      errText.textContent = 'Пожалуйста, введите логин и пароль';
      errBox.style.display = 'flex';
    }
    if (!u) uInput.focus();
    else pInput.focus();
    return;
  }

  // Индикация процесса входа
  if (btn) {
    btn.disabled = true;
    if (btnText) btnText.textContent = 'Входим в систему...';
  }

  var remEl = document.getElementById('lremember');
  var remember = remEl ? remEl.checked : true;

  fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: u, password: p, rememberMe: remember })
  })
  .then(function(r) { return r.json().then(function(data) { return { status: r.status, data: data }; }); })
  .then(function(res) {
    if (res.status !== 200) {
      if (errBox && errText) {
        errText.textContent = (res.data && res.data.error) ? res.data.error : 'Неверный логин или пароль';
        errBox.style.display = 'flex';
      }
      if (btn) {
        btn.disabled = false;
        if (btnText) btnText.textContent = 'Войти в систему';
      }
      pInput.focus();
      pInput.select();
    } else {
      S.token = res.data.token;
      S.user = res.data.user;
      localStorage.setItem('token', S.token);
      localStorage.setItem('user', JSON.stringify(S.user));
      if (remember) {
        localStorage.setItem('saved_login', u);
      } else {
        localStorage.removeItem('saved_login');
      }
      location.reload();
    }
  })
  .catch(function(err) {
    if (errBox && errText) {
      errText.textContent = 'Ошибка связи с сервером. Попробуйте еще раз.';
      errBox.style.display = 'flex';
    }
    if (btn) {
      btn.disabled = false;
      if (btnText) btnText.textContent = 'Войти в систему';
    }
  });
}

// --- ЛОГИКА ПОДРЯДЧИКОВ ---


// Запуск приложения
init();
