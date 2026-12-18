function getChatUserDisplayName(u) {
  var s = (u && (u.full_name || u.username)) ? String(u.full_name || u.username).trim() : '';
  return s || ('Сотрудник' + (u && u.id ? (' #' + u.id) : ''));
}

function cleanPhoneForTel(raw) {
  if (!raw) return '';
  var s = String(raw).trim();
  var digits = s.replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (/^8\d{10}$/.test(digits)) return '+7' + digits.slice(1);
  if (/^7\d{10}$/.test(digits)) return '+' + digits;
  return digits;
}
window.cleanPhoneForTel = cleanPhoneForTel;

function lookupUserPhone(userId, fallbackName) {
  var sources = []
    .concat((S.chatList && S.chatList.users) || [])
    .concat(S.users || [])
    .concat(S.taskChatMembers || [])
    .concat((S._companyHandbook && S._companyHandbook.specialists) || []);
  for (var i = 0; i < sources.length; i++) {
    var u = sources[i];
    if (!u) continue;
    if (userId != null && String(u.id) === String(userId) && u.phone) return String(u.phone);
    var nm = String(u.full_name || u.username || '').trim().toLowerCase();
    if (fallbackName && nm && nm === String(fallbackName).trim().toLowerCase() && u.phone) return String(u.phone);
  }
  return '';
}

function openChatCallSheet(contacts, title) {
  var seen = {};
  var cleanList = [];
  (contacts || []).forEach(function(c) {
    if (!c || !c.phone) return;
    var tel = cleanPhoneForTel(c.phone);
    if (!tel || tel.length < 5 || seen[tel]) return;
    seen[tel] = true;
    cleanList.push({
      name: c.name || 'Контакт',
      roleLabel: c.roleLabel || '',
      phone: String(c.phone).trim(),
      tel: tel
    });
  });

  if (!cleanList.length) {
    if (typeof showToast === 'function') showToast('Номер телефона не указан в профиле', 'info');
    return;
  }

  var old = document.getElementById('_chat_call_sheet');
  if (old) old.remove();

  var modal = document.createElement('div');
  modal.id = '_chat_call_sheet';
  modal.className = 'modal-overlay';
  modal.onclick = function(e) { if (e.target === modal) modal.remove(); };
  modal.innerHTML = '<div class="modal-box chat-picker-modal">' +
    '<div class="chat-picker-hdr">' +
      '<h3>' + uiIcon('phone', 'se-ic-sm') + ' ' + escHtml(title || 'Позвонить') + '</h3>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_chat_call_sheet\').remove()">✕</button>' +
    '</div>' +
    '<div class="chat-picker-list">' +
      cleanList.map(function(c) {
        return '<div class="chat-call-sheet-row">' +
          '<div class="chat-call-sheet-info">' +
            '<b>' + escHtml(c.name) + '</b>' +
            '<span>' + escHtml((c.roleLabel ? (c.roleLabel + ' · ') : '') + c.phone) + '</span>' +
          '</div>' +
          '<a href="tel:' + escHtml(c.tel) + '" class="chat-call-sheet-btn">' + uiIcon('phone', 'se-ic-xs') + ' Позвонить</a>' +
        '</div>';
      }).join('') +
    '</div>' +
  '</div>';
  document.body.appendChild(modal);
}
window.openChatCallSheet = openChatCallSheet;

function openTaskCallSheet(taskId) {
  var tid = taskId || S.activeTaskChatId || (S.taskChatRoom && S.taskChatRoom.task_id) || S.cardId;
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(tid); }) || {};
  var contacts = [];

  var contactStr = String(t.contact || t.contactInfo || '').trim();
  if (contactStr) {
    var mTel = contactStr.match(/(?:\+7|8|7)[\d\s\-()]{8,16}/);
    if (mTel) {
      contacts.push({ name: contactStr.replace(mTel[0], '').replace(/[,:;.\-]+$/,'').trim() || 'Контакт на объекте', roleLabel: 'Объект', phone: mTel[0] });
    }
  }
  if (t.manager) {
    var mgrPhone = lookupUserPhone(null, t.manager);
    if (mgrPhone) contacts.push({ name: t.manager, roleLabel: 'Менеджер', phone: mgrPhone });
  }
  var subs = (window._curCardSubcontracts && Array.isArray(window._curCardSubcontracts)) ? window._curCardSubcontracts : [];
  subs.forEach(function(s) {
    if (s && String(s.task_id) === String(tid) && s.installer_phone) {
      contacts.push({ name: s.installer_fio || s.contractor_name || 'Монтажник', roleLabel: 'Подрядчик', phone: s.installer_phone });
    }
  });
  (S.taskChatMembers || []).forEach(function(m) {
    if (!m) return;
    var p = m.phone || lookupUserPhone(m.id, m.full_name || m.username);
    if (p) {
      var rInfo = (typeof getUserRoleInfo === 'function') ? getUserRoleInfo(m.role) : { name: '' };
      contacts.push({ name: getChatUserDisplayName(m), roleLabel: rInfo.name || 'Участник', phone: p });
    }
  });

  if (!contacts.length && tid) {
    api('/chats/task/' + encodeURIComponent(tid)).then(function(res) {
      if (res && Array.isArray(res.members)) {
        S.taskChatMembers = res.members;
        var extra = [];
        res.members.forEach(function(m) {
          var p = m.phone || lookupUserPhone(m.id, m.full_name || m.username);
          if (p) extra.push({ name: getChatUserDisplayName(m), roleLabel: 'Участник чата', phone: p });
        });
        openChatCallSheet(extra, 'Позвонить по заявке #' + tid);
      } else {
        openChatCallSheet([], 'Позвонить по заявке #' + tid);
      }
    }).catch(function() {
      openChatCallSheet([], 'Позвонить по заявке #' + tid);
    });
    return;
  }

  openChatCallSheet(contacts, 'Позвонить по заявке #' + (tid || ''));
}
window.openTaskCallSheet = openTaskCallSheet;

function renderDirectUsersList(users, query) {
  var sidebar = document.getElementById('chat-sidebar-users');
  if (!sidebar) return;
  var list = Array.isArray(users) ? users.slice() : ((S.chatList && Array.isArray(S.chatList.users)) ? S.chatList.users.slice() : []);
  var q = String(query != null ? query : (S._directChatQuery || '')).trim().toLowerCase();
  S._directChatQuery = q;

  if (q) {
    list = list.filter(function(u) {
      var roleInfo = getUserRoleInfo(u && u.role);
      var hay = (getChatUserDisplayName(u) + ' ' + (roleInfo.name || '') + ' ' + (u.last_message_text || '')).toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  list.sort(function(a, b) {
    var aHas = Boolean((a && (a.direct_room_id || a.last_message_text || a.last_message_time)));
    var bHas = Boolean((b && (b.direct_room_id || b.last_message_text || b.last_message_time)));
    if (aHas !== bHas) return aHas ? -1 : 1;
    var at = a && a.last_message_time ? (Date.parse(a.last_message_time) || 0) : 0;
    var bt = b && b.last_message_time ? (Date.parse(b.last_message_time) || 0) : 0;
    if (at !== bt) return bt - at;
    return getChatUserDisplayName(a).localeCompare(getChatUserDisplayName(b), 'ru');
  });

  if (!list.length) {
    sidebar.innerHTML = '<div class="chat-empty-state">' +
      '<div>' + (q ? 'По запросу собеседники не найдены' : 'Нет доступных собеседников') + '</div>' +
      (!q ? '<button type="button" class="btn btn-sm btn-ghost" onclick="reloadChatList()" style="margin-top:8px">' + uiIcon('refresh', 'se-ic-sm') + ' Обновить</button>' : '') +
    '</div>';
    return;
  }

  sidebar.innerHTML = list.map(function(u) {
    var displayName = getChatUserDisplayName(u);
    var initial = (displayName.charAt(0) || 'U').toUpperCase();
    var avatarContent = u.avatar_url
      ? '<img src="' + escHtml(u.avatar_url) + '" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" onerror="this.parentElement.innerHTML=\'' + escHtml(initial) + '\'">'
      : escHtml(initial);
    var roleInfo = getUserRoleInfo(u.role);
    var rawPhone = u.phone || '';
    var tel = cleanPhoneForTel(rawPhone);
    var nameEscAttr = escHtml(displayName.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    var avEscAttr = escHtml(String(u.avatar_url || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    var phEscAttr = escHtml(String(rawPhone).replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
    var preview = u.last_message_text
      ? '<div class="chat-user-preview">' + escHtml(u.last_message_text) + '</div>'
      : '';
    var timeHtml = u.last_message_time
      ? '<span class="chat-user-time">' + escHtml(formatChatTime(u.last_message_time)) + '</span>'
      : '';

    return '<div class="chat-user-row" onclick="openDirectChat(' + Number(u.id) + ', \'' + nameEscAttr + '\', \'' + avEscAttr + '\', \'' + phEscAttr + '\')">' +
      '<div class="chat-user-avatar">' + avatarContent + '</div>' +
      '<div class="chat-user-meta">' +
        '<div class="chat-user-top">' +
          '<span class="chat-user-name">' + escHtml(displayName) + '</span>' +
          timeHtml +
        '</div>' +
        '<div class="chat-user-role"><span class="chat-role-icon">' + roleInfo.icon + '</span> ' + escHtml(roleInfo.name) + '</div>' +
        preview +
      '</div>' +
      (tel ? '<a href="tel:' + escHtml(tel) + '" class="chat-row-call-btn" onclick="event.stopPropagation()" title="Позвонить ' + escHtml(rawPhone) + '">' + uiIcon('phone', 'se-ic-sm') + '</a>' : '') +
    '</div>';
  }).join('');
}

window.handleDirectChatSearch = function(q) {
  renderDirectUsersList(null, q);
};

window.openNewChatPickerModal = function() {
  var old = document.getElementById('_new_chat_picker_modal');
  if (old) old.remove();

  var modal = document.createElement('div');
  modal.id = '_new_chat_picker_modal';
  modal.className = 'modal-overlay';
  modal.onclick = function(e) { if (e.target === modal) modal.remove(); };
  modal.innerHTML = '<div class="modal-box chat-picker-modal">' +
    '<div class="chat-picker-hdr">' +
      '<h3>' + uiIcon('chat', 'se-ic-sm') + ' Начать диалог</h3>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_new_chat_picker_modal\').remove()">✕</button>' +
    '</div>' +
    '<input type="text" id="newChatPickerSearch" class="input chat-picker-search" placeholder="Поиск по имени или роли..." oninput="window.filterNewChatPicker(this.value)">' +
    '<div id="_new_chat_picker_list" class="chat-picker-list">Загрузка сотрудников…</div>' +
  '</div>';
  document.body.appendChild(modal);

  function fillPicker(q) {
    var box = document.getElementById('_new_chat_picker_list');
    if (!box) return;
    var users = (S.chatList && Array.isArray(S.chatList.users)) ? S.chatList.users : [];
    var lq = String(q || '').trim().toLowerCase();
    var filtered = lq ? users.filter(function(u) {
      var r = getUserRoleInfo(u && u.role);
      return (getChatUserDisplayName(u) + ' ' + (r.name || '')).toLowerCase().indexOf(lq) !== -1;
    }) : users;

    if (!filtered.length) {
      box.innerHTML = '<div class="chat-empty-state">Сотрудники не найдены</div>';
      return;
    }

    box.innerHTML = filtered.map(function(u) {
      var nm = getChatUserDisplayName(u);
      var r = getUserRoleInfo(u && u.role);
      var tel = cleanPhoneForTel(u && u.phone);
      var nmAttr = escHtml(nm.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      var avAttr = escHtml(String((u && u.avatar_url) || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      var phAttr = escHtml(String((u && u.phone) || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
      return '<div class="chat-picker-row">' +
        '<div class="chat-picker-info">' +
          '<b>' + escHtml(nm) + '</b>' +
          '<span><span class="chat-role-icon">' + r.icon + '</span> ' + escHtml(r.name) + '</span>' +
        '</div>' +
        '<div class="chat-picker-acts">' +
          (tel ? '<a href="tel:' + escHtml(tel) + '" class="chat-row-call-btn" title="Позвонить">' + uiIcon('phone', 'se-ic-sm') + '</a>' : '') +
          '<button type="button" class="btn btn-xs btn-primary" onclick="document.getElementById(\'_new_chat_picker_modal\').remove();openDirectChat(' + Number(u.id) + ',\'' + nmAttr + '\',\'' + avAttr + '\',\'' + phAttr + '\')">' + uiIcon('chat', 'se-ic-xs') + ' Написать</button>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  window.filterNewChatPicker = fillPicker;

  if (S.chatList && Array.isArray(S.chatList.users) && S.chatList.users.length) {
    fillPicker('');
  } else {
    api('/chats').then(function(res) {
      if (res) S.chatList = res;
      fillPicker(document.getElementById('newChatPickerSearch')?.value || '');
    }).catch(function() {
      var box = document.getElementById('_new_chat_picker_list');
      if (box) box.innerHTML = '<div class="chat-empty-state">Не удалось загрузить список сотрудников</div>';
    });
  }
};

function pageChat() {
  // Запускаем подключение WebSockets если ещё не подключены
  initChatSocket();

  if (!S.chatSidebarTab) S.chatSidebarTab = 'direct';
  var isWorker = S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());

  setTimeout(function() {
    if (S.chatList && Array.isArray(S.chatList.users)) {
      renderDirectUsersList(S.chatList.users, S._directChatQuery || '');
    }
    if (S.chatList && Array.isArray(S.chatList.taskChats) && window.renderTaskChatsList) {
      window.renderTaskChatsList(S.chatList.taskChats);
    }
    api('/chats').then(function(res) {
      if (!res) throw new Error('Пустой ответ сервера');
      S.chatList = res;
      renderDirectUsersList(res.users || [], S._directChatQuery || '');
      if (window.renderTaskChatsList) {
        window.renderTaskChatsList(res.taskChats);
      }
      var badge = document.getElementById('chatTabBadge_tasks');
      if (badge && res.taskChats) {
        badge.textContent = res.taskChats.length || '';
      }
    }).catch(function() {
      var sidebar = document.getElementById('chat-sidebar-users');
      if (sidebar && (!S.chatList || !Array.isArray(S.chatList.users))) {
        sidebar.innerHTML = '<div class="chat-empty-state">' +
          '<div>Не удалось загрузить диалоги</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="reloadChatList()" style="margin-top:8px">🔄 Повторить</button>' +
        '</div>';
      }
    });
  }, 0);

  if (S.aiActive) {
    setTimeout(initAiChat, 30);
  }

  var isTasksTab = S.chatSidebarTab === 'tasks';
  var taskCount = (S.chatList && S.chatList.taskChats) ? S.chatList.taskChats.length : '';

  return `
    <h1 class="page-title mob-hide-page-title">Мессенджер</h1>
    <div class="card chat-main-container" id="chat-main-container">
      
      <!-- Левая колонка: Вкладки и Список чатов -->
      <div class="chat-sidebar-col">
        
        <!-- Переключатель вкладок: Диалоги vs Заявки -->
        <div style="display:flex; border-bottom:1px solid var(--border); background:#fff; flex-shrink:0">
          <button type="button" id="chatTabBtn_direct" onclick="switchChatSidebarTab('direct')"
            style="flex:1; padding:10px 6px; border:none; background:${!isTasksTab ? 'var(--orange-bg)' : '#fff'}; font-weight:${!isTasksTab ? '700' : '600'}; color:${!isTasksTab ? 'var(--orange-dark)' : 'var(--text-2)'}; cursor:pointer; font-size:.8rem; border-bottom:2px solid ${!isTasksTab ? 'var(--orange)' : 'transparent'}; display:inline-flex; align-items:center; justify-content:center; gap:6px;">
            <span class="btn-svg-icon">${ICONS.chat}</span><span>Диалоги</span>
          </button>
          <button type="button" id="chatTabBtn_tasks" onclick="switchChatSidebarTab('tasks')"
            style="flex:1; padding:10px 6px; border:none; background:${isTasksTab ? 'var(--orange-bg)' : '#fff'}; font-weight:${isTasksTab ? '700' : '600'}; color:${isTasksTab ? 'var(--orange-dark)' : 'var(--text-2)'}; cursor:pointer; font-size:.8rem; border-bottom:2px solid ${isTasksTab ? 'var(--orange)' : 'transparent'}; display:inline-flex; align-items:center; justify-content:center; gap:6px;">
            <span class="btn-svg-icon">${ICONS.tasks}</span><span>Заявки</span> <span id="chatTabBadge_tasks" class="badge b-gray" style="font-size:.65rem; padding:1px 5px; border-radius:10px">${taskCount}</span>
          </button>
        </div>

        <!-- Секция: Личные и Общий чат -->
        <div id="chat-section-direct" style="overflow-y:auto; flex:1; display:${!isTasksTab ? 'block' : 'none'}">
          ${!isWorker ? `
          <!-- Общий чат -->
          <div onclick="openGeneralChat()" 
               style="padding:12px 14px; border-bottom:1px solid var(--border); cursor:pointer; display:flex; align-items:center; gap:10px; background:${!S.aiActive && S.activeRoomId && !S.activeTaskChatId ? 'var(--orange-bg)' : '#fff'}"
               onmouseover="this.style.background='var(--orange-bg)'" onmouseout="if(S.aiActive || !S.activeRoomId || S.activeTaskChatId) this.style.background='#fff'">
            <div style="background:#2563eb; color:#fff; width:36px; height:36px; border-radius:50%; display:flex; align-items:center; justify-content:center; font-size:1.1rem; flex-shrink:0;">
              <span style="display:inline-flex;width:18px;height:18px;">${ICONS.chat}</span>
            </div>
            <div>
              <div style="font-weight:700; font-size:.9rem">Общий чат компании</div>
              <div style="font-size:.72rem; color:var(--text-3)">Все сотрудники</div>
            </div>
          </div>
          ` : ''}
          <div class="chat-direct-toolbar">
            <input type="text" id="directChatSearchInput" class="chat-direct-search" placeholder="Найти сотрудника..." value="${escHtml(S._directChatQuery || '')}" oninput="handleDirectChatSearch(this.value)">
            <button type="button" id="btnNewDirectChat" class="chat-new-btn" onclick="openNewChatPickerModal()">+ Новый</button>
          </div>
          <div style="padding:6px 14px; font-size:.7rem; font-weight:700; color:var(--text-3); text-transform:uppercase;">Личные сообщения</div>
          <div id="chat-sidebar-users">Загрузка...</div>
        </div>

        <!-- Секция: Чаты по заявкам -->
        <div id="chat-section-tasks" style="flex:1; display:${isTasksTab ? 'flex' : 'none'}; flex-direction:column; min-height:0; overflow:hidden">
          <div style="padding:8px 10px; border-bottom:1px solid var(--border); background:#fff; flex-shrink:0">
            <input type="text" id="taskChatSearchInput" placeholder="Номер, адрес, регион..."
              oninput="handleTaskChatSidebarSearch(this.value)"
              style="width:100%; padding:6px 10px; border:1px solid var(--border); border-radius:6px; font-size:.8rem; outline:none">
          </div>
          <div id="chat-sidebar-tasks-list" style="flex:1; overflow-y:auto">
            <div style="padding:1.5rem 1rem; text-align:center; color:var(--text-3); font-size:.82rem;">Загрузка чатов заявок...</div>
          </div>
        </div>

      </div>

      <!-- Правая колонка: Окно переписки -->
      <div class="chat-conversation-col">
        ${S.aiActive ? `
        <!-- ШАПКА СТОКИ -->
        <div style="padding:12px 16px; border-bottom:1px solid var(--border); display:flex; flex-direction:column; gap:8px">
          <div style="display:flex; align-items:center; justify-content:space-between">
            <div style="font-weight:700; font-size:1rem; display:flex; align-items:center; gap:8px;">
              <span style="width:20px;height:20px;display:inline-flex;color:var(--orange);">${ICONS.stocky}</span>
              <span>Стоки</span>
              <span id="ai-mode-label" style="font-size:.75rem; color:var(--text-3); font-weight:normal;"></span>
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
              <button type="button" class="btn btn-sm btn-ghost" onclick="clearAiChatHistory()" style="font-size:.72rem; padding:3px 8px; color:var(--text-3);" title="Очистить диалог со Стоки">🗑️ Очистить</button>

            </div>
          </div>

          <!-- Панель управления Стоки: Автоматизация и контекст заявки -->
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            ${S.user && S.user.role === 'admin' ? `
              <button class="btn btn-sm btn-analytics-styled ${S.workflowOpen ? 'active' : ''}" id="wf-toggle-btn" onclick="toggleWorkflowPanel()" title="Построитель сценариев автоматизации">
                ⚡ <span>Автоматизация</span>
              </button>
              <button class="btn btn-sm btn-analytics-styled" onclick="openFullAutomationModal()" title="Центр полной автоматизации и типовых сценариев">
                🎛️ <span>Полная автоматизация</span>
              </button>
            ` : ''}

            <!-- Поиск заявки для контекста -->
            <div class="ai-task-search-wrap" id="ai-task-search-container" style="flex:1; min-width:220px;">
              <div id="ai-task-selected-wrap" style="display:none; align-items:center; gap:8px;">
                <div class="ai-task-selected-badge">
                  <span id="ai-task-selected-text"></span>
                  <span class="clear-btn" onclick="clearAiSelectedTask()" title="Снять выбор заявки">✕</span>
                </div>
              </div>
              <input type="text" id="ai-task-search-input" class="ai-task-search-input" placeholder="Поиск заявки для контекста (номер, адрес, регион...)" oninput="handleAiTaskSearch(this.value)" onfocus="handleAiTaskSearch(this.value)" autocomplete="off">
              <div id="ai-task-dropdown" class="ai-task-dropdown"></div>
              <select id="ai-task-select" style="display:none;"></select>
            </div>
            <button class="btn btn-sm btn-analytics-styled" onclick="insertAiCardContext()" title="Подставить данные заявки в вопрос">${ICONS.clip} <span>Вставить контекст</span></button>
          </div>
        </div>

        <!-- ПАНЕЛЬ АВТОМАТИЗАЦИИ (WORKFLOW) -->
        <div id="workflow-panel" class="workflow-panel" style="display:${S.workflowOpen ? 'block' : 'none'};"></div>

        <!-- ИИ-сообщения -->
        <div id="ai-messages" style="flex:1; min-height:0; overflow-y:auto; padding:16px; display:flex; flex-direction:column; gap:10px; background:var(--bg)">
          <div style="text-align:center; color:var(--text-3); margin-top:2rem" id="ai-empty">
            <div style="width:48px; height:48px; border-radius:12px; background:var(--orange-bg); color:var(--orange); display:inline-flex; align-items:center; justify-content:center; margin-bottom:8px;">
              ${ICONS.stocky}
            </div>
            <div style="font-weight:700; color:var(--text); font-size:1rem; margin-bottom:4px;">Привет! Я Стоки</div>
            <div style="font-size:.82rem;">Задайте любой вопрос по заявкам, аналитике, дефицитам ТМЦ, сметам или стандартам монтажа</div>
          </div>
        </div>

        <!-- ИИ-ввод -->
        <div id="ai-image-preview-container" class="ai-image-preview-container" style="display:none"></div>
        <div id="ai-input-area" style="padding:10px 16px; border-top:1px solid var(--border); display:flex; gap:10px; background:#fff; align-items:center;">
          <input type="file" id="ai-file-input-chat" accept="image/*" style="display:none" onchange="handleAiImageFileSelect(this.files)">
          <button type="button" class="btn btn-sm btn-ghost" onclick="triggerAiImageUpload()" title="Прикрепить фото или план БТИ (Ctrl+V)" style="padding:6px 10px;">${uiIcon('camera', 'se-ic-md')}</button>
          <input id="ai_text_input" type="text" placeholder="Задайте вопрос Стоки или прикрепите фото (Ctrl+V)..." style="flex:1" onkeydown="if(event.key==='Enter') sendAiMessage(); if(event.key==='Escape') stopAiGeneration();">
          <button class="btn" id="ai-send-btn" onclick="sendAiMessage()">Отправить ➔</button>
        </div>
        ` : `
        <!-- Шапка активного чата -->
        <div style="padding:10px 16px; border-bottom:1px solid var(--border); display:flex; align-items:center; justify-content:space-between; min-height:52px; background:#fafafa" id="chat-title-box">
          <div style="display:flex; align-items:center; gap:8px; width:100%; min-width:0">
            <button type="button" class="btn btn-sm btn-ghost chat-back-btn" onclick="closeMobileChat()" style="margin-right:4px;">
              <span class="btn-svg-icon">${ICONS.chevronLeft}</span><span>Чаты</span>
            </button>
            <div style="font-weight:700; font-size:1rem; display:flex; align-items:center; gap:10px; flex:1; min-width:0; overflow:hidden" id="chat-title">
              <span>Выберите чат слева</span>
            </div>
            <a id="mainChatCallBtn" href="#" class="btn btn-xs btn-ghost mob-chat-call-btn" style="display:none;text-decoration:none" onclick="return window._onMainChatCallClick(event)" title="Позвонить">${uiIcon('phone', 'se-ic-sm')}</a>
            <button type="button" id="mainChatFilesFilterBtn" class="btn btn-xs btn-ghost mob-chat-files-btn${S._mainChatOnlyFiles ? ' is-active' : ''}" onclick="window.toggleMainChatFilesFilter()" title="Показать только сообщения с файлами">Файлы</button>
          </div>
        </div>

        <!-- Сообщения (скроллится ТОЛЬКО этот блок) -->
        <div id="chat-messages" style="flex:1; min-height:0; overflow-y:auto; padding:16px; display:flex; flex-direction:column; gap:10px; background:var(--bg)">
          <div style="text-align:center; color:var(--text-3); margin-top:2rem">Выберите собеседника или заявку слева, чтобы начать переписку</div>
        </div>

        <!-- Прикрепленные вложения перед отправкой -->
        <div id="mainChatPendingAttachments" class="task-chat-pending-bar" style="display:none"></div>

        <!-- Поле ввода (ВСЕГДА прижато к низу) -->
        <div id="chat-input-area" class="mob-chat-composer" style="padding:10px 14px; border-top:1px solid var(--border); display:none; gap:8px; background:#fff; align-items:center;">
          <button type="button" class="btn btn-sm btn-ghost mob-chat-attach-btn" onclick="triggerMainChatUpload()" title="Прикрепить файл или фото">+</button>
          <input type="file" id="mainChatFileInput" multiple style="display:none" onchange="handleMainChatFileUpload(event)">
          <input id="chat_text_input" type="text" class="input mob-chat-input" placeholder="Комментарий..." style="flex:1; font-size:.85rem; padding:7px 10px;" onkeydown="if(event.key==='Enter') sendChatMessage()">
          <button class="btn btn-sm btn-primary mob-chat-send-btn" onclick="sendChatMessage()" style="padding:7px 14px; font-weight:600; display:inline-flex; align-items:center; gap:6px;"><span class="btn-svg-icon">${ICONS.chat}</span><span class="mob-chat-send-label">Отправить</span></button>
        </div>
        `}
      </div>

    </div>
  `;
}

// ─── СТРАНИЦА «СТОКИ» (ОТДЕЛЬНАЯ ЯЧЕЙКА В МЕНЮ) ─────────────────────────────
function pageAiChat() {
  initChatSocket();
  setTimeout(function() {
    initAiChat();
  }, 30);

  return `
    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:1rem; flex-wrap:wrap; gap:10px;">
      <div style="display:flex; align-items:center; gap:10px;">
        <div style="width:36px; height:36px; border-radius:10px; background:var(--orange); color:#fff; display:flex; align-items:center; justify-content:center; flex-shrink:0; padding:6px;">
          ${ICONS.stocky}
        </div>
        <div>
          <h1 class="page-title" style="margin:0; font-size:1.3rem;">Стоки</h1>
          <div style="font-size:.78rem; color:var(--text-3);" id="ai-mode-label">Умный помощник Stockeasy</div>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:8px;">
        <button type="button" class="btn btn-sm btn-ghost" onclick="clearAiChatHistory()" style="font-size:.75rem; padding:4px 10px; color:var(--text-3);" title="Очистить диалог со Стоки">🗑️ Очистить</button>

      </div>
    </div>

    <div class="card" style="display:flex; flex-direction:column; height:74vh; overflow:hidden; background:#fff;">
      <!-- ШАПКА РЕЖИМОВ И КОНТЕКСТА -->
      <div style="padding:12px 16px; border-bottom:1px solid var(--border); display:flex; flex-direction:column; gap:10px; background:#fafafa;">
        <!-- Панель управления Стоки: Автоматизация и контекст заявки -->
        <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
          ${S.user && S.user.role === 'admin' ? `
            <button class="btn btn-sm btn-analytics-styled ${S.workflowOpen ? 'active' : ''}" id="wf-toggle-btn" onclick="toggleWorkflowPanel()" title="Построитель сценариев автоматизации">
              ⚡ <span>Автоматизация</span>
            </button>
            <button class="btn btn-sm btn-analytics-styled" onclick="openFullAutomationModal()" title="Центр полной автоматизации и типовых сценариев">
              🎛️ <span>Полная автоматизация</span>
            </button>
          ` : ''}

          <!-- Поиск заявки для контекста -->
          <div class="ai-task-search-wrap" id="ai-task-search-container" style="flex:1; min-width:220px;">
            <div id="ai-task-selected-wrap" style="display:none; align-items:center; gap:8px;">
              <div class="ai-task-selected-badge">
                <span id="ai-task-selected-text"></span>
                <span class="clear-btn" onclick="clearAiSelectedTask()" title="Снять выбор заявки">✕</span>
              </div>
            </div>
            <input type="text" id="ai-task-search-input" class="ai-task-search-input" placeholder="🔍 Поиск заявки для контекста (номер, адрес, регион...)" oninput="handleAiTaskSearch(this.value)" onfocus="handleAiTaskSearch(this.value)" autocomplete="off">
            <div id="ai-task-dropdown" class="ai-task-dropdown"></div>
            <select id="ai-task-select" style="display:none;"></select>
          </div>
          <button class="btn btn-sm btn-analytics-styled" onclick="insertAiCardContext()" title="Подставить данные заявки в вопрос">${ICONS.clip} <span>Вставить контекст</span></button>
        </div>

        <!-- КНОПОЧНЫЕ ИНСТРУМЕНТЫ СТОКИ (CV / QC / BTI / ОСТАТКИ) -->
        <div class="ai-tool-chips">
          <button type="button" class="ai-tool-chip ${S.aiCurrentScenario === 'qc' ? 'active' : ''}" onclick="selectAiScenario('qc')" title="Фото-контроль узла монтажа (стойка, розетка, гофра, маркировка ССМ 1.1)">
            📷 Фото-контроль приёмки
          </button>
          <button type="button" class="ai-tool-chip ${S.aiCurrentScenario === 'bti' ? 'active' : ''}" onclick="selectAiScenario('bti')" title="Подбор камер и расчет материалов по плану БТИ или фото помещения">
            📐 Расчёт по плану БТИ
          </button>
        </div>
      </div>

      <!-- ПАНЕЛЬ АВТОМАТИЗАЦИИ (WORKFLOW) -->
      <div id="workflow-panel" class="workflow-panel" style="display:${S.workflowOpen ? 'block' : 'none'};"></div>

      <!-- ИИ-сообщения -->
      <div id="ai-messages" style="flex:1; min-height:0; overflow-y:auto; padding:16px; display:flex; flex-direction:column; gap:12px; background:var(--bg);">
        <div style="text-align:center; color:var(--text-3); margin-top:2rem" id="ai-empty">
          <div style="width:48px; height:48px; border-radius:12px; background:var(--orange-bg); color:var(--orange); display:inline-flex; align-items:center; justify-content:center; margin-bottom:8px;">
            ${ICONS.stocky}
          </div>
          <div style="font-weight:700; color:var(--text); font-size:1rem; margin-bottom:4px;">Привет! Я Стоки</div>
          <div style="font-size:.82rem;">Задайте любой вопрос по заявкам, аналитике, дефицитам ТМЦ, сметам или стандартам монтажа</div>
        </div>
      </div>


      <!-- Превью прикрепленного изображения -->
      <div id="ai-image-preview-container" class="ai-image-preview-container" style="display:none"></div>

      <!-- Ввод -->
      <div id="ai-input-area" style="padding:10px 16px; border-top:1px solid var(--border); display:flex; gap:10px; background:#fff; align-items:center;">
        <input type="file" id="ai-file-input-chat" accept="image/*" style="display:none" onchange="handleAiImageFileSelect(this.files)">
        <button type="button" class="btn btn-sm btn-ghost" onclick="triggerAiImageUpload()" title="Прикрепить фото или план БТИ (Ctrl+V)" style="padding:6px 10px; font-size:1.1rem;">📷</button>
        <input id="ai_text_input" type="text" placeholder="Задайте вопрос Стоки или прикрепите фото (Ctrl+V)..." style="flex:1" onkeydown="if(event.key==='Enter') sendAiMessage(); if(event.key==='Escape') stopAiGeneration();">
        <button class="btn" id="ai-send-btn" onclick="sendAiMessage()">Отправить ➔</button>
      </div>
    </div>
  `;
}

// ─── ЛОГИКА МЕССЕНДЖЕРА ───────────────────────────────────────────────────────

function initChatSocket() {
  if (S.socket) {
    if (S.user && S.user.id && !S.socket._userInited) {
      S.socket.emit('init-user', S.user.id);
      S.socket._userInited = true;
    }
    return;
  }
  if (typeof io === 'undefined') return console.error('Socket.io client script not loaded');

  S.socket = io();

  // При входе регистрируем ID нашего пользователя на сервере
  if (S.user && S.user.id) {
    S.socket.emit('init-user', S.user.id);
    S.socket._userInited = true;
  }

  S.socket.on('connect', function() {
    if (typeof window !== 'undefined') window._apiLastSuccessAt = Date.now();
    if (typeof S !== 'undefined' && S.isOnline === false) {
      S.isOnline = true;
      if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
      if (S.outboxCount > 0 && typeof window._offlineSyncOutbox === 'function') {
        window._offlineSyncOutbox();
      }
    }
    if (S.user && S.user.id) {
      S.socket.emit('init-user', S.user.id);
      S.socket._userInited = true;
    }
    if (S.taskChatRoom && S.taskChatRoom.id) {
      S.socket.emit('join-room', S.taskChatRoom.id);
    }
  });

  S.socket.on('added-to-room', function(data) {
    if (data && data.roomId) {
      S.socket.emit('join-room', data.roomId);
      if (window.reloadChatList) window.reloadChatList();
    }
  });

  S.socket.on('new-message', function(msg) {
    if (String(msg.room_id) === String(S.activeRoomId)) {
      S.chatMessages = S.chatMessages || [];
      // Защита: добавляем только если такого сообщения еще нет в списке
      if (!S.chatMessages.some(m => m.id === msg.id)) {
        S.chatMessages.push(msg);
        renderChatMessages();
        scrollChatToBottom();
      }
    }
    if (S.taskChatRoom && String(msg.room_id) === String(S.taskChatRoom.id)) {
      S.taskChatMessages = S.taskChatMessages || [];
      if (!S.taskChatMessages.some(function(m) { return m.id === msg.id; })) {
        S.taskChatMessages.push(msg);
        if (window.renderTaskChatMessages) {
          window.renderTaskChatMessages(S.taskChatRoom.task_id);
        }
        if (window.scrollTaskChatToBottom) {
          window.scrollTaskChatToBottom();
        }
      }
    }
    // Обновляем превью в списке чатов мессенджера
    if (window.reloadChatList) {
      window.reloadChatList();
    }
    if (window.StockeasyPush && window.StockeasyPush.notifyIncomingChatMessage) {
      window.StockeasyPush.notifyIncomingChatMessage(msg);
    }
  });
  S.socket.on('ai-log', function(data) {
    var content = document.getElementById('ai_log_content');
    var box = document.getElementById('ai_log_box');
    if (content && box) {
      var time = new Date().toLocaleTimeString('ru', {hour: '2-digit', minute:'2-digit', second:'2-digit'});
      var line = document.createElement('div');
      line.style.marginBottom = '2px';
      line.innerHTML = '<span style="color:#71717a">[' + time + ']</span> ' + escHtml(data.message);
      content.appendChild(line);
      box.scrollTop = box.scrollHeight;
    }
  });
  S.socket.on('ai-parse-result', function(data) {
    var btn = S.aiParserBtn;
    var inputEl = S.aiParserInput;
    
    var logBox = document.getElementById('ai_log_box');
    if (logBox) logBox.classList.remove('terminal-pulse');
    if (inputEl) inputEl.value = '';

    // Сброс кнопки (она крутила спиннер во время обработки)
    if (btn && S.aiParserBtnText) {
      btn.innerHTML = S.aiParserBtnText;
      btn.disabled = false;
    }

    if (data.error) {
      alert('Ошибка ИИ: ' + data.error);
      return;
    }

    // Автозаполнение полей
    if (data.id) document.getElementById('nt_id').value = data.id;
    if (data.vsp) document.getElementById('nt_vsp').value = data.vsp;
    if (data.region) document.getElementById('nt_region').value = data.region;
    if (data.address) document.getElementById('nt_address').value = data.address;
    if (data.workType) document.getElementById('nt_workType').value = data.workType;
    if (data.dateZayavki) document.getElementById('nt_dateZayavki').value = data.dateZayavki;
    if (data.amount) document.getElementById('nt_amount').value = data.amount;
    if (data.inOrder) document.getElementById('nt_inOrder').value = data.inOrder;
    if (data.manager) document.getElementById('nt_manager').value = data.manager;
    if (data.contact) document.getElementById('nt_contact').value = data.contact;
    if (data.comment) document.getElementById('nt_comment').value = data.comment;

    // Факт оставляем пустым!

    // Авторасчет: Стоимость за ед. = Сумма с НДС / Порты
    if (data.amount && data.inOrder && Number(data.inOrder) > 0) {
      document.getElementById('nt_pricePerUnit').value = Math.round(Number(data.amount) / Number(data.inOrder));
    }

    // Подсветка зеленым заполненных полей
    ['nt_id', 'nt_vsp', 'nt_region', 'nt_address', 'nt_manager', 'nt_contact', 'nt_workType', 'nt_inOrder', 'nt_dateZayavki', 'nt_amount', 'nt_pricePerUnit', 'nt_comment'].forEach(function(id) {
      var el = document.getElementById(id);
      if (el && el.value) {
        el.style.backgroundColor = '#e8f5e9';
        setTimeout(function(){ el.style.backgroundColor = '#fff'; }, 2000);
      }
    });
  });
}

function openGeneralChat() {
  var isWorker = S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  if (isWorker) return;
  if (!S.chatList || !S.chatList.generalChat) return;
  S.activeTaskChatId = null;
  S.activeDirectPeer = null;
  openChatRoom(S.chatList.generalChat.id, 'Общий чат компании', 'megaphone');
}

function updateMainChatCallBtn() {
  var btn = document.getElementById('mainChatCallBtn');
  if (!btn) return;
  if (S.activeTaskChatId) {
    btn.style.display = 'inline-flex';
    btn.setAttribute('href', '#call');
    btn.classList.add('has-phone');
    btn.title = 'Позвонить по заявке';
    return;
  }
  if (S.activeDirectPeer) {
    var tel = cleanPhoneForTel(S.activeDirectPeer.phone || lookupUserPhone(S.activeDirectPeer.id, S.activeDirectPeer.name));
    btn.style.display = 'inline-flex';
    if (tel) {
      btn.setAttribute('href', 'tel:' + tel);
      btn.classList.add('has-phone');
      btn.title = 'Позвонить ' + S.activeDirectPeer.name;
    } else {
      btn.setAttribute('href', '#no-phone');
      btn.classList.remove('has-phone');
      btn.title = 'Телефон не указан';
    }
    return;
  }
  btn.style.display = 'none';
}

window._onMainChatCallClick = function(ev) {
  if (S.activeTaskChatId) {
    if (ev) ev.preventDefault();
    openTaskCallSheet(S.activeTaskChatId);
    return false;
  }
  if (S.activeDirectPeer) {
    var tel = cleanPhoneForTel(S.activeDirectPeer.phone || lookupUserPhone(S.activeDirectPeer.id, S.activeDirectPeer.name));
    if (!tel) {
      if (ev) ev.preventDefault();
      if (typeof showToast === 'function') showToast('Телефон не указан в профиле сотрудника', 'info');
      return false;
    }
    return true;
  }
  if (ev) ev.preventDefault();
  return false;
};

function openDirectChat(targetUserId, targetName, targetAvatar, targetPhone) {
  S.activeTaskChatId = null;
  S.activeDirectPeer = {
    id: targetUserId,
    name: targetName,
    phone: targetPhone || lookupUserPhone(targetUserId, targetName)
  };
  api('/chats/direct', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetUserId: targetUserId })
  }).then(function(res) {
    if (res && res.roomId) {
      openChatRoom(res.roomId, targetName, 'chat');
    }
  }).catch(function(err) {
    alert((err && err.message) || 'Не удалось открыть диалог');
  });
}

function closeMobileChat() {
  var cont = document.getElementById('chat-main-container');
  if (cont) cont.classList.remove('chat-open-mobile');
}
window.closeMobileChat = closeMobileChat;

function openChatRoom(roomId, title, iconKey) {
  var wasAi = S.aiActive;
  S.aiActive = false;
  S.activeTaskChatId = null;
  if (wasAi) {
    renderApp();
  }
  S.activeRoomId = roomId;

  var cont = document.getElementById('chat-main-container');
  if (cont) cont.classList.add('chat-open-mobile');

  var titleEl = document.getElementById('chat-title');
  if (titleEl) titleEl.innerHTML = (iconKey ? uiIcon(iconKey, 'se-ic-md') : '') + '<span>' + escHtml(title) + '</span>';
  var inputArea = document.getElementById('chat-input-area');
  if (inputArea) inputArea.style.display = 'flex';
  updateMainChatCallBtn();

  // Входим в комнату на сервере по WebSocket
  if (S.socket) S.socket.emit('join-room', roomId);

  // Качаем историю сообщений
  api('/chats/' + roomId + '/messages').then(function(messages) {
    S.chatMessages = messages || [];
    renderChatMessages();
    scrollChatToBottom();
  });
}

function openTaskChatInMessenger(taskId) {
  var wasAi = S.aiActive;
  S.aiActive = false;
  S.activeDirectPeer = null;
  S.activeTaskChatId = taskId;
  if (wasAi) {
    renderApp();
  }

  var cont = document.getElementById('chat-main-container');
  if (cont) cont.classList.add('chat-open-mobile');

  var titleEl = document.getElementById('chat-title');
  if (titleEl) {
    titleEl.innerHTML = '<div style="display:flex;align-items:center;gap:8px"><span>💬 Заявка #' + escHtml(String(taskId)) + '</span><span class="spin" style="width:14px;height:14px"></span></div>';
  }
  var inputArea = document.getElementById('chat-input-area');
  if (inputArea) inputArea.style.display = 'flex';
  updateMainChatCallBtn();

  renderTaskChatsList();

  api('/chats/task/' + encodeURIComponent(taskId)).then(function(res) {
    if (!res || !res.room) return;
    var room = res.room;
    S.activeRoomId = room.id;
    S.taskChatRoom = room;
    S.taskChatMessages = res.messages || [];
    S.taskChatMembers = res.members || [];
    S.chatMessages = res.messages || [];

    if (S.socket) S.socket.emit('join-room', room.id);

    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
    var statBadge = (typeof macroStatusBadge === 'function') ? macroStatusBadge(t.macroStatus || t.status || 'new') : '';
    var membersCount = (res.members || []).length;

    if (titleEl) {
      titleEl.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; width:100%; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px; min-width:0;">
            <div style="background:var(--orange-bg); color:var(--orange); font-weight:800; font-size:.95rem; padding:3px 8px; border-radius:6px; border:1px solid #fed7aa; flex-shrink:0;">
              #${escHtml(String(taskId))}
            </div>
            <div style="min-width:0;">
              <div style="font-weight:700; font-size:.88rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                ${escHtml(t.address || t.title || room.name || 'Объект')}
              </div>
              <div style="font-size:.7rem; color:var(--text-3); display:flex; align-items:center; gap:6px;">
                <span>${escHtml(t.region || '')}</span>
                ${statBadge}
              </div>
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:4px; flex-shrink:0;">
            <button type="button" class="btn btn-xs btn-ghost chat-members-btn" onclick="openChatMembersModal(${room.id}, '${escHtml(String(taskId))}')" title="Управление участниками" style="font-size:.76rem; padding:4px 6px;">
              👥 <span class="mob-hide-on-mobile">Участники </span>(${membersCount})
            </button>
            <button type="button" class="btn btn-xs btn-ghost mob-chat-card-btn" onclick="openCard('${escHtml(String(taskId))}')" title="Перейти в карточку заявки" style="font-size:.76rem; padding:4px 6px; font-weight:600;">
              <span class="mob-hide-on-mobile">В карточку </span>↗
            </button>
          </div>
        </div>
      `;
    }

    renderChatMessages();
    scrollChatToBottom();
  }).catch(function(err) {
    alert('Не удалось загрузить чат заявки: ' + err.message);
  });
}
window.openTaskChatInMessenger = openTaskChatInMessenger;

function switchChatSidebarTab(tab) {
  S.chatSidebarTab = tab;
  var btnDirect = document.getElementById('chatTabBtn_direct');
  var btnTasks = document.getElementById('chatTabBtn_tasks');
  var secDirect = document.getElementById('chat-section-direct');
  var secTasks = document.getElementById('chat-section-tasks');

  if (tab === 'tasks') {
    if (btnDirect) {
      btnDirect.style.background = '#fff';
      btnDirect.style.color = 'var(--text-2)';
      btnDirect.style.fontWeight = '500';
      btnDirect.style.borderBottom = '2px solid transparent';
    }
    if (btnTasks) {
      btnTasks.style.background = 'var(--orange-bg)';
      btnTasks.style.color = 'var(--orange-dark)';
      btnTasks.style.fontWeight = '700';
      btnTasks.style.borderBottom = '2px solid var(--orange)';
    }
    if (secDirect) secDirect.style.display = 'none';
    if (secTasks) secTasks.style.display = 'flex';
    renderTaskChatsList();
  } else {
    if (btnDirect) {
      btnDirect.style.background = 'var(--orange-bg)';
      btnDirect.style.color = 'var(--orange-dark)';
      btnDirect.style.fontWeight = '700';
      btnDirect.style.borderBottom = '2px solid var(--orange)';
    }
    if (btnTasks) {
      btnTasks.style.background = '#fff';
      btnTasks.style.color = 'var(--text-2)';
      btnTasks.style.fontWeight = '500';
      btnTasks.style.borderBottom = '2px solid transparent';
    }
    if (secDirect) secDirect.style.display = 'block';
    if (secTasks) secTasks.style.display = 'none';
  }
}
window.switchChatSidebarTab = switchChatSidebarTab;

function renderTaskChatCardHtml(t) {
  var isSel = (S.activeTaskChatId && String(S.activeTaskChatId) === String(t.task_id));
  var bg = isSel ? 'var(--orange-bg)' : '#fff';
  var statBadge = (typeof macroStatusBadge === 'function') ? macroStatusBadge(t.macro_status || t.status || 'new') : '';
  var lastTime = t.last_message_time ? formatChatTime(t.last_message_time) : '';
  var lastPreview = t.last_message_text
    ? ((t.last_message_sender ? ('<b>' + escHtml(t.last_message_sender) + ':</b> ') : '') + escHtml(t.last_message_text))
    : '<span style="color:var(--text-3);font-style:italic">Пока нет сообщений</span>';

  return `
    <div onclick="openTaskChatInMessenger('${escHtml(String(t.task_id))}')"
         style="padding:10px 12px; border-bottom:1px solid var(--border); cursor:pointer; background:${bg}; border-left:${isSel ? '3px solid var(--orange)' : 'none'}; transition:background 0.12s;"
         onmouseover="if('${isSel}'!=='true') this.style.background='var(--orange-bg)'"
         onmouseout="if('${isSel}'!=='true') this.style.background='#fff'">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:3px">
        <div style="display:flex; align-items:center; gap:6px">
          <span style="font-weight:800; font-size:.88rem; color:var(--text)">#${escHtml(String(t.task_id))}</span>
          ${statBadge}
        </div>
        <span style="font-size:.68rem; color:var(--text-3)">${lastTime}</span>
      </div>
      <div style="font-size:.76rem; color:var(--text-2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; margin-bottom:3px">
        ${escHtml(t.address || t.region || 'Адрес не указан')}
      </div>
      <div style="font-size:.72rem; color:var(--text-3); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">
        ${lastPreview}
      </div>
    </div>
  `;
}

function renderTaskChatsList(taskChats) {
  var list = taskChats || (S.chatList && S.chatList.taskChats) || [];
  var el = document.getElementById('chat-sidebar-tasks-list');
  if (!el) return;

  var existingIds = list.map(function(t) { return String(t.task_id); });
  var unstartedTasks = (S.tasks || []).filter(function(t) {
    return t && !existingIds.includes(String(t.id));
  }).slice(0, 10);

  if (!list.length && !unstartedTasks.length) {
    el.innerHTML = '<div style="padding:1.5rem 1rem; text-align:center; color:var(--text-3); font-size:.82rem;">' +
      '<div style="font-size:1.8rem; margin-bottom:6px">📋</div>' +
      '<div style="font-weight:600">Нет активных чатов по заявкам</div>' +
      '<div style="font-size:.74rem; margin-top:4px">Используйте поиск выше, чтобы открыть обсуждение любой заявки</div>' +
    '</div>';
    return;
  }

  var html = list.length ? list.map(renderTaskChatCardHtml).join('') : '';
  if (unstartedTasks.length) {
    html += '<div style="padding:6px 12px; font-size:.7rem; font-weight:700; color:var(--text-3); text-transform:uppercase; background:#f1f5f9; border-bottom:1px solid var(--border)">Начать чат по заявке</div>';
    html += unstartedTasks.map(function(t) {
      return '<div onclick="openTaskChatInMessenger(\'' + escHtml(String(t.id)) + '\')" ' +
        'style="padding:9px 12px; border-bottom:1px solid var(--border); cursor:pointer; background:#fff">' +
        '<div style="display:flex; align-items:center; justify-content:space-between">' +
          '<span style="font-weight:700; font-size:.85rem; color:var(--orange)">+ #' + escHtml(String(t.id)) + '</span>' +
          '<span style="font-size:.7rem; color:var(--text-3)">' + escHtml(t.region || '') + '</span>' +
        '</div>' +
        '<div style="font-size:.74rem; color:var(--text-2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">' +
          escHtml(t.address || t.title || 'Открыть чат') +
        '</div>' +
      '</div>';
    }).join('');
  }
  el.innerHTML = html;
}
window.renderTaskChatsList = renderTaskChatsList;

function handleTaskChatSidebarSearch(q) {
  var query = (q || '').trim().toLowerCase();
  var allTaskChats = (S.chatList && S.chatList.taskChats) || [];

  if (!query) {
    renderTaskChatsList(allTaskChats);
    return;
  }

  var filtered = allTaskChats.filter(function(t) {
    var hay = (String(t.task_id) + ' ' + (t.address || '') + ' ' + (t.region || '') + ' ' + (t.last_message_text || '')).toLowerCase();
    return hay.indexOf(query) > -1;
  });

  var existingIds = allTaskChats.map(function(t){ return String(t.task_id); });
  var matchedTasks = (S.tasks || []).filter(function(t) {
    if (existingIds.includes(String(t.id))) return false;
    var hay = (String(t.id) + ' ' + (t.address || '') + ' ' + (t.region || '') + ' ' + (t.manager || '')).toLowerCase();
    return hay.indexOf(query) > -1;
  }).slice(0, 10);

  var el = document.getElementById('chat-sidebar-tasks-list');
  if (!el) return;

  var html = '';
  if (filtered.length) {
    html += filtered.map(renderTaskChatCardHtml).join('');
  }

  if (matchedTasks.length) {
    html += '<div style="padding:6px 12px; font-size:.7rem; font-weight:700; color:var(--text-3); text-transform:uppercase; background:#f1f5f9; border-bottom:1px solid var(--border)">Начать чат по заявке</div>';
    html += matchedTasks.map(function(t) {
      return `
        <div onclick="openTaskChatInMessenger('${escHtml(String(t.id))}')"
             style="padding:8px 12px; border-bottom:1px solid var(--border); cursor:pointer; background:#fff"
             onmouseover="this.style.background='var(--orange-bg)'" onmouseout="this.style.background='#fff'">
          <div style="display:flex; align-items:center; justify-content:space-between">
            <span style="font-weight:700; font-size:.85rem; color:var(--orange)">+ #${escHtml(String(t.id))}</span>
            <span style="font-size:.7rem; color:var(--text-3)">${escHtml(t.region || '')}</span>
          </div>
          <div style="font-size:.74rem; color:var(--text-2); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">
            ${escHtml(t.address || t.title || 'Открыть чат')}
          </div>
        </div>
      `;
    }).join('');
  }

  if (!html) {
    html = '<div style="padding:1.5rem 1rem; text-align:center; color:var(--text-3); font-size:.82rem;">Заявок не найдено</div>';
  }

  el.innerHTML = html;
}
window.handleTaskChatSidebarSearch = handleTaskChatSidebarSearch;

function formatChatTime(isoString) {
  if (!isoString) return '';
  var d = new Date(isoString);
  var now = new Date();
  var isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('ru', { day: '2-digit', month: '2-digit' });
}

window.toggleMainChatFilesFilter = function() {
  S._mainChatOnlyFiles = !S._mainChatOnlyFiles;
  var btn = document.getElementById('mainChatFilesFilterBtn');
  if (btn) btn.classList.toggle('is-active', !!S._mainChatOnlyFiles);
  renderChatMessages();
};

function renderChatMessages() {
  var box = document.getElementById('chat-messages');
  if (!box) return;

  var allMsgs = S.chatMessages || [];
  var parseAtts = function(m) {
    if (!m || !m.attachments) return [];
    if (Array.isArray(m.attachments)) return m.attachments;
    if (typeof m.attachments === 'string') {
      try { var p = JSON.parse(m.attachments); return Array.isArray(p) ? p : []; } catch(e){ return []; }
    }
    return [];
  };
  var list = S._mainChatOnlyFiles ? allMsgs.filter(function(m) { return parseAtts(m).length > 0; }) : allMsgs;

  if (!list.length) {
    box.innerHTML = S._mainChatOnlyFiles
      ? '<div style="text-align:center; color:var(--text-3); margin-top:2rem">В этом чате пока нет файлов</div>'
      : '<div style="text-align:center; color:var(--text-3); margin-top:2rem">Нет сообщений. Напишите первым!</div>';
    return;
  }

  var currentUserId = S.user ? S.user.id : null;

  var html = list.map(function(m) {
    if (m.role === 'system' || m.full_name === 'Система') {
      return `
        <div style="align-self:center; font-size:.74rem; color:var(--text-3); background:#f1f5f9; padding:4px 12px; border-radius:12px; margin:4px 0; border:1px solid var(--border)">
          ${escHtml(m.message_text)}
        </div>
      `;
    }

    var isMe = (m.sender_id === currentUserId || (S.user && m.username === S.user.username));
    var bg = isMe ? 'var(--orange-bg)' : '#fff';
    var align = isMe ? 'flex-end' : 'flex-start';
    var border = isMe ? '1px solid #fed7aa' : '1px solid var(--border)';
    var time = m.created_at ? new Date(m.created_at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : '';
    var senderName = escHtml(m.full_name || m.username || 'Пользователь');

    var roleBadge = '';
    var r = (m.role || '').toLowerCase();
    if (r === 'admin') roleBadge = '<span class="badge b-red" style="font-size:.62rem;padding:0 5px">Админ</span>';
    else if (r === 'director') roleBadge = '<span class="badge b-purple" style="font-size:.62rem;padding:0 5px">Директор</span>';
    else if (r === 'manager') roleBadge = '<span class="badge b-blue" style="font-size:.62rem;padding:0 5px">Менеджер</span>';
    else if (r === 'worker' || r === 'installer') roleBadge = '<span class="badge b-orange" style="font-size:.62rem;padding:0 5px">Исполнитель</span>';
    else if (r === 'contractor') roleBadge = '<span class="badge b-yellow" style="font-size:.62rem;padding:0 5px">Подрядчик</span>';
    else if (r === 'designer') roleBadge = '<span class="badge b-cyan" style="font-size:.62rem;padding:0 5px">Проектировщик</span>';

    var attachments = parseAtts(m);
    var attHtml = window.renderOkdeskChatAttachments ? window.renderOkdeskChatAttachments(attachments) : '';

    return `
      <div class="chat-msg-bubble ${isMe ? 'is-mine' : 'is-theirs'}" style="align-self:${align}; max-width:75%; background:${bg}; border:${border}; border-radius:10px; padding:8px 12px; box-shadow:var(--shadow)">
        <div style="display:flex; align-items:center; gap:6px; margin-bottom:3px; flex-wrap:wrap">
          <span style="font-size:.72rem; font-weight:700; color:${isMe ? 'var(--orange-dark)' : 'var(--blue)'}">
            ${isMe ? 'Вы' : senderName}
          </span>
          ${roleBadge}
        </div>
        ${m.message_text ? `<div style="font-size:.85rem; color:var(--text); word-break:break-word; white-space:pre-wrap;">${escHtml(m.message_text)}</div>` : ''}
        ${attHtml}
        <div style="font-size:.65rem; color:var(--text-3); text-align:right; margin-top:4px">${time}</div>
      </div>
    `;
  }).join('');

  box.innerHTML = html;
}

function triggerMainChatUpload() {
  var fi = document.getElementById('mainChatFileInput');
  if (fi) fi.click();
}
window.triggerMainChatUpload = triggerMainChatUpload;

function handleMainChatFileUpload(event) {
  var rawFiles = event.target.files ? Array.prototype.slice.call(event.target.files) : [];
  if (!rawFiles.length) return;
  if (!S.activeRoomId) {
    alert('Сначала выберите чат');
    event.target.value = '';
    return;
  }

  var uploadBtn = event.target.previousElementSibling;
  var origHtml = uploadBtn ? uploadBtn.innerHTML : '📎';
  if (uploadBtn) {
    uploadBtn.innerHTML = '⏳';
    uploadBtn.disabled = true;
  }

  var prep = (window.StockeasyMedia && typeof window.StockeasyMedia.compressImageFiles === 'function')
    ? window.StockeasyMedia.compressImageFiles(rawFiles)
    : Promise.resolve(rawFiles);

  prep.then(function(files) {
    var formData = new FormData();
    for (var i = 0; i < files.length; i++) {
      formData.append('files', files[i], files[i].name || ('file_' + (i + 1)));
    }
    return fetch('/api/chats/' + encodeURIComponent(S.activeRoomId) + '/upload', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + (S.token || '') },
      body: formData
    }).then(function(r) {
      if (!r.ok) {
        return r.json().catch(function() { return { error: 'Ошибка сервера: ' + r.status }; }).then(function(err) {
          throw new Error((err && err.error) ? err.error : ('Ошибка сервера: ' + r.status));
        });
      }
      return r.json();
    }).then(function(res) {
      return { res: res, files: files };
    });
  })
  .then(function(bundle) {
    var res = bundle.res;
    var files = bundle.files;
    if (uploadBtn) {
      uploadBtn.innerHTML = origHtml;
      uploadBtn.disabled = false;
    }
    event.target.value = '';
    S.mainChatPendingAttachments = S.mainChatPendingAttachments || [];
    var items = (res && Array.isArray(res.files) && res.files.length) ? res.files : [res];
    items.forEach(function(item, idx) {
      if (!item || !item.url) return;
      var fallbackFile = files[idx] || files[0];
      S.mainChatPendingAttachments.push({
        url: item.url,
        name: item.name || (fallbackFile ? fallbackFile.name : 'Файл'),
        size: item.size || (fallbackFile ? fallbackFile.size : 0),
        type: item.type || (fallbackFile ? fallbackFile.type : '')
      });
    });
    renderMainChatPendingAttachments();
  })
  .catch(function(err) {
    if (uploadBtn) {
      uploadBtn.innerHTML = origHtml;
      uploadBtn.disabled = false;
    }
    event.target.value = '';
    alert('Не удалось прикрепить файл: ' + err.message);
  });
}
window.handleMainChatFileUpload = handleMainChatFileUpload;

function renderMainChatPendingAttachments() {
  var bar = document.getElementById('mainChatPendingAttachments');
  if (!bar) return;
  var pending = S.mainChatPendingAttachments || [];
  if (!pending.length) {
    bar.innerHTML = '';
    bar.style.display = 'none';
    return;
  }
  bar.style.display = 'flex';
  bar.innerHTML = pending.map(function(att, idx) {
    return `
      <div class="task-chat-pending-item">
        <span>📎 ${escHtml(att.name || 'Файл')}</span>
        <button type="button" onclick="removeMainChatPendingAttachment(${idx})" style="background:none;border:none;cursor:pointer;color:var(--red);font-weight:bold;padding:0 3px">✕</button>
      </div>
    `;
  }).join('');
}
window.renderMainChatPendingAttachments = renderMainChatPendingAttachments;

function removeMainChatPendingAttachment(idx) {
  if (!S.mainChatPendingAttachments) return;
  S.mainChatPendingAttachments.splice(idx, 1);
  renderMainChatPendingAttachments();
}
window.removeMainChatPendingAttachment = removeMainChatPendingAttachment;

function sendChatMessage() {
  var input = document.getElementById('chat_text_input');
  if (!input) return;
  var text = input.value.trim();
  var pending = (S.mainChatPendingAttachments || []).slice();
  if ((!text && !pending.length) || !S.activeRoomId) return;

  var currentUserId = S.user ? (S.user.id || S.user.username) : null;

  input.value = '';
  S.mainChatPendingAttachments = [];
  renderMainChatPendingAttachments();

  if (S.isOnline !== false && S.socket && S.socket.connected) {
    S.socket.emit('send-message', {
      roomId: S.activeRoomId,
      senderId: currentUserId,
      text: text,
      attachments: pending
    });
    input.focus();
  } else {
    api('/chats/' + encodeURIComponent(S.activeRoomId) + '/messages', {
      method: 'POST',
      body: JSON.stringify({ text: text, attachments: pending })
    }).then(function(msg) {
      if (msg && !msg.offline && msg.id) {
        S.chatMessages = S.chatMessages || [];
        if (!S.chatMessages.some(function(m){ return m.id === msg.id; })) {
          S.chatMessages.push(msg);
          renderChatMessages();
          scrollChatToBottom();
        }
      }
      input.focus();
    }).catch(function(e) {
      alert('Ошибка отправки: ' + e.message);
    });
  }
}

function scrollChatToBottom() {
  var box = document.getElementById('chat-messages');
  if (box) setTimeout(function(){ box.scrollTop = box.scrollHeight; }, 50);
}

function reloadChatList() {
  api('/chats').then(function(res) {
    if (!res) return;
    S.chatList = res;
    renderDirectUsersList(res.users || [], S._directChatQuery || '');
    if (window.renderTaskChatsList) {
      window.renderTaskChatsList(res.taskChats);
    }
    var badge = document.getElementById('chatTabBadge_tasks');
    if (badge && res.taskChats) {
      badge.textContent = res.taskChats.length || '';
    }
  }).catch(function() {});
}
window.reloadChatList = reloadChatList;

// ─── УПРАВЛЕНИЕ УЧАСТНИКАМИ ЧАТА ─────────────────────────────────────────────

function openChatMembersModal(roomId, taskId) {
  var id = roomId || (S.taskChatRoom && S.taskChatRoom.id);
  var tid = taskId || (S.taskChatRoom && S.taskChatRoom.task_id);
  if (!id) return;

  api('/chats/' + id + '/members').then(function(members) {
    S.taskChatMembers = members || [];
    renderChatMembersModalDOM(id, tid, members || []);
  }).catch(function(e) {
    alert('Не удалось загрузить участников: ' + e.message);
  });
}
window.openChatMembersModal = openChatMembersModal;

function renderChatMembersModalDOM(roomId, taskId, members) {
  var existing = document.getElementById('_chat_members_modal');
  if (existing) existing.remove();

  var currentUserId = S.user ? S.user.id : null;
  var canManage = S.user && (['admin', 'director', 'manager'].includes(S.user.role));

  var modal = document.createElement('div');
  modal.id = '_chat_members_modal';
  modal.className = 'modal-overlay';
  modal.onclick = function(e) {
    if (e.target === modal) modal.remove();
  };

  var allUsers = S.users || [];
  var memberIds = members.map(function(m) { return m.id; });
  var candidateUsers = allUsers.filter(function(u) { return !memberIds.includes(u.id); });

  var membersListHtml = members.map(function(m) {
    var initial = (m.full_name ? m.full_name.charAt(0) : (m.username ? m.username.charAt(0) : '?')).toUpperCase();
    var avatarHtml = m.avatar_url
      ? '<img src="' + escHtml(m.avatar_url) + '" style="width:32px;height:32px;border-radius:50%;object-fit:cover" alt="">'
      : '<div style="width:32px;height:32px;border-radius:50%;background:var(--orange);color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.8rem">' + initial + '</div>';

    var roleInfo = (typeof getUserRoleInfo === 'function') ? getUserRoleInfo(m.role) : { name: m.role || '', icon: ICONS.profile };
    var memberName = getChatUserDisplayName(m);
    var memberTel = cleanPhoneForTel(m.phone || lookupUserPhone(m.id, memberName));
    var callBtn = memberTel
      ? '<a href="tel:' + escHtml(memberTel) + '" class="chat-row-call-btn" title="Позвонить ' + escHtml(m.phone || '') + '">' + uiIcon('phone', 'se-ic-sm') + '</a>'
      : '';

    var removeBtn = (canManage && m.id !== currentUserId)
      ? '<button type="button" class="btn btn-xs btn-ghost" style="color:var(--red);padding:2px 6px" onclick="removeChatMember(' + roomId + ', ' + m.id + ', \'' + taskId + '\')" title="Исключить из чата">✕</button>'
      : '';

    return '<div style="display:flex;align-items:center;justify-content:space-between;padding:8px 10px;border-bottom:1px solid var(--border);border-radius:6px">' +
      '<div style="display:flex;align-items:center;gap:10px">' +
        avatarHtml +
        '<div>' +
          '<div style="font-weight:600;font-size:.85rem;color:var(--text)">' + escHtml(memberName) + (m.id === currentUserId ? ' <span style="font-size:.7rem;color:var(--text-3)">(Вы)</span>' : '') + '</div>' +
          '<div style="font-size:.7rem;color:var(--text-3)"><span class="chat-role-icon">' + roleInfo.icon + '</span> ' + roleInfo.name + '</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px">' + callBtn + removeBtn + '</div>' +
    '</div>';
  }).join('');

  var candidateOptions = '<option value="">— Выберите сотрудника для добавления —</option>' +
    candidateUsers.map(function(u) {
      var r = (typeof getUserRoleInfo === 'function') ? getUserRoleInfo(u.role) : { name: u.role || '' };
      return '<option value="' + u.id + '">' + escHtml(u.full_name || u.username) + ' (' + r.name + ')</option>';
    }).join('');

  modal.innerHTML = '<div class="modal-box" style="max-width:480px;width:95%">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">' +
      '<div style="display:flex;align-items:center;gap:8px">' +
        '<span style="font-size:1.3rem">👥</span>' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.05rem">Участники чата заявки #' + escHtml(String(taskId)) + '</h3>' +
          '<div style="font-size:.72rem;color:var(--text-3)">Все участники получают уведомления об обновлениях</div>' +
        '</div>' +
      '</div>' +
      '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_chat_members_modal\').remove()">✕</button>' +
    '</div>' +

    '<div style="margin-bottom:1rem;max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;padding:4px">' +
      (membersListHtml || '<div class="p t3" style="text-align:center">Нет участников</div>') +
    '</div>' +

    (canManage ? (
      '<div style="background:#f8fafc;padding:12px;border-radius:8px;border:1px solid var(--border)">' +
        '<div style="font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:6px">➕ Добавить сотрудника в чат</div>' +
        '<div style="display:flex;gap:6px">' +
          '<select id="_add_chat_member_select" class="input" style="flex:1;font-size:.82rem">' +
            candidateOptions +
          '</select>' +
          '<button type="button" class="btn btn-sm btn-primary" onclick="addChatMember(' + roomId + ', \'' + taskId + '\')" style="white-space:nowrap">Добавить</button>' +
        '</div>' +
      '</div>'
    ) : '') +
  '</div>';

  document.body.appendChild(modal);
}

function addChatMember(roomId, taskId) {
  var sel = document.getElementById('_add_chat_member_select');
  if (!sel || !sel.value) return;
  var userId = Number(sel.value);

  api('/chats/' + roomId + '/members', {
    method: 'POST',
    body: JSON.stringify({ userId: userId })
  }).then(function(res) {
    if (res && res.success) {
      openChatMembersModal(roomId, taskId);
      updateChatMembersCountUI(roomId);
    }
  }).catch(function(e) {
    alert('Ошибка добавления участника: ' + e.message);
  });
}
window.addChatMember = addChatMember;

async function removeChatMember(roomId, userId, taskId) {
  if (!await confirmAction('Исключить этого пользователя из обсуждения заявки?')) return;
  api('/chats/' + roomId + '/members/' + userId, {
    method: 'DELETE'
  }).then(function(res) {
    if (res && res.success) {
      openChatMembersModal(roomId, taskId);
      updateChatMembersCountUI(roomId);
    }
  }).catch(function(e) {
    alert('Ошибка удаления: ' + e.message);
  });
}
window.removeChatMember = removeChatMember;

function updateChatMembersCountUI(roomId) {
  api('/chats/' + roomId + '/members').then(function(members) {
    S.taskChatMembers = members || [];
    var count = (members || []).length;
    var btns = document.querySelectorAll('.chat-members-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].innerHTML = '👥 Участники (' + count + ')';
    }
  });
}
window.updateChatMembersCountUI = updateChatMembersCountUI;

// ─── ЛОГИКА СТОКИ (ИИ-АССИСТЕНТ) ─────────────────────────────────────────────

function openAiChat() {
  go('aichat');
}

function setAiMode(mode) {
  S.aiMode = mode || 'general';
  var label = document.getElementById('ai-mode-label');
  if (label) label.textContent = '— универсальный помощник: аналитика, снабжение, ТМЦ, техпомощь';

  var input = document.getElementById('ai_text_input');
  if (input) {
    input.placeholder = 'Спросите Стоки: аналитика по объектам, дефициты ТМЦ, сметы, подрядчики или стандарты...';
    input.focus();
  }
}

function initAiChat() {
  initAiTaskPicker();

  // Регистрация слушателя вставки из буфера обмена Ctrl+V (картинки, скриншоты)
  if (!window._aiPasteListenerAttached) {
    window._aiPasteListenerAttached = true;
    document.addEventListener('paste', function(e) {
      var isAiActive = Boolean(document.getElementById('ai_text_input'));
      if (!isAiActive) return;
      var clipboardData = e.clipboardData || (e.originalEvent && e.originalEvent.clipboardData);
      if (!clipboardData || !clipboardData.items) return;
      for (var i = 0; i < clipboardData.items.length; i++) {
        var item = clipboardData.items[i];
        if (item.type && item.type.indexOf('image') !== -1) {
          var blob = item.getAsFile();
          if (blob) {
            handleAiImageFileSelect([blob]);
            e.preventDefault();
            break;
          }
        }
      }
    });
  }

  // Регистрация Drag & Drop для перетаскивания изображений
  if (!window._aiDropListenerAttached) {
    window._aiDropListenerAttached = true;
    window.addEventListener('dragover', function(e) {
      if (document.getElementById('ai-messages')) e.preventDefault();
    });
    window.addEventListener('drop', function(e) {
      var box = document.getElementById('ai-messages');
      if (!box) return;
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length && files[0].type.startsWith('image/')) {
        e.preventDefault();
        handleAiImageFileSelect(files);
      }
    });
  }
  setAiMode('general');
  if (S.workflowOpen) {
    renderWorkflowPanel();
    var btn = document.getElementById('wf-toggle-btn');
    if (btn) btn.classList.add('active');
  }
  renderAiMessages();

  // Загружаем историю переписки со Стоки, если ещё не загружалась в этой сессии
  if (!S.aiHistoryLoaded) {
    api('/ai/history').then(function(res) {
      if (res && res.messages && res.messages.length) {
        S.aiHistoryLoaded = true;
        S.aiMessages = res.messages.map(function(m) {
          var time = m.created_at ? new Date(m.created_at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }) : '';
          return {
            id: m.id,
            role: m.role,
            content: m.content,
            image: m.image_url,
            rating: m.rating,
            ratingComment: m.rating_comment,
            time: time
          };
        });
        renderAiMessages();
      }
    }).catch(function(e) {
      console.warn('Не удалось загрузить историю диалога со Стоки:', e);
    });
  }
}

// ─── ЖИВОЙ ПОИСК ЗАЯВОК ДЛЯ КОНТЕКСТА ─────────────────────────────────────────

function initAiTaskPicker() {
  var sel = document.getElementById('ai-task-select');
  if (sel && (!sel.options.length || !sel.options[0].getAttribute('data-init'))) {
    sel.setAttribute('data-init', '1');
    sel.innerHTML = '<option value="">— выберите заявку для контекста —</option>' +
      (S.tasks || []).map(function(t) {
        return '<option value="' + escHtml(String(t.id)) + '">' +
          escHtml((t.id || '') + (t.address ? ' — ' + t.address.slice(0, 40) : '') + (t.region ? ' [' + t.region + ']' : '')) +
          '</option>';
      }).join('');
    if (S.aiSelectedTaskId) sel.value = S.aiSelectedTaskId;
  }

  if (S.aiSelectedTaskId) {
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(S.aiSelectedTaskId); });
    if (t) updateAiSelectedTaskUI(t);
  }

  if (!window._aiTaskDropdownListenerAttached) {
    window._aiTaskDropdownListenerAttached = true;
    document.addEventListener('click', function(e) {
      var container = document.getElementById('ai-task-search-container');
      var dd = document.getElementById('ai-task-dropdown');
      if (dd && container && !container.contains(e.target)) {
        dd.style.display = 'none';
      }
    });
  }
}

function handleAiTaskSearch(q) {
  var dd = document.getElementById('ai-task-dropdown');
  if (!dd) return;

  var tasks = S.tasks || [];
  var query = (q || '').trim().toLowerCase();
  var filtered = [];

  if (!query) {
    filtered = tasks.slice(0, 25);
  } else {
    var words = query.split(/\s+/).filter(Boolean);
    filtered = tasks.filter(function(t) {
      var text = (
        (t.id || '') + ' ' +
        (t.address || '') + ' ' +
        (t.region || '') + ' ' +
        (t.manager || '') + ' ' +
        (t.contractor || '') + ' ' +
        (t.assignee || '') + ' ' +
        (t.vsp || '')
      ).toLowerCase();
      return words.every(function(w){ return text.indexOf(w) > -1; });
    }).slice(0, 35);
  }

  if (!filtered.length) {
    dd.innerHTML = '<div style="padding:10px 12px; font-size:.8rem; color:var(--text-3); text-align:center;">Заявок не найдено</div>';
    dd.style.display = 'block';
    return;
  }

  dd.innerHTML = filtered.map(function(t) {
    var safeId = escHtml(String(t.id));
    var safeAddr = escHtml(t.address || t.title || 'Адрес не указан');
    var safeReg = escHtml(t.region || '—');
    var safeStat = escHtml(t.status || '');
    return `
      <div class="ai-task-option" onclick="selectAiTask('${safeId}')">
        <div class="ai-task-option-id">
          <span>#${safeId}</span>
          <span class="badge b-gray" style="font-size:.68rem;">${safeReg}</span>
        </div>
        <div class="ai-task-option-sub">${safeAddr} · ${safeStat}</div>
      </div>
    `;
  }).join('');
  dd.style.display = 'block';
}

function selectAiTask(taskId) {
  S.aiSelectedTaskId = taskId;
  var sel = document.getElementById('ai-task-select');
  if (sel) sel.value = taskId;

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (t) updateAiSelectedTaskUI(t);

  var dd = document.getElementById('ai-task-dropdown');
  if (dd) dd.style.display = 'none';
}

function updateAiSelectedTaskUI(t) {
  var wrap = document.getElementById('ai-task-selected-wrap');
  var textEl = document.getElementById('ai-task-selected-text');
  var inp = document.getElementById('ai-task-search-input');
  if (wrap && textEl && inp) {
    textEl.textContent = '#' + t.id + ' (' + (t.address ? t.address.slice(0, 35) : (t.region || '')) + ')';
    wrap.style.display = 'flex';
    inp.style.display = 'none';
  }
}

function clearAiSelectedTask() {
  S.aiSelectedTaskId = null;
  var sel = document.getElementById('ai-task-select');
  if (sel) sel.value = '';

  var wrap = document.getElementById('ai-task-selected-wrap');
  var inp = document.getElementById('ai-task-search-input');
  if (wrap && inp) {
    wrap.style.display = 'none';
    inp.style.display = 'block';
    inp.value = '';
    inp.focus();
  }
}

function checkAiHealth(showAlert) {
  var badge = document.getElementById('ai-health-status');
  if (badge) badge.remove();
}

function showAiLoadingIndicator(subtitle) {
  removeAiLoadingIndicator();
  var box = document.getElementById('ai-messages');
  if (!box) return;

  var div = document.createElement('div');
  div.id = 'ai-stream-box';
  div.style.cssText = 'align-self:flex-start; max-width:82%; background:#fff; border:1px solid var(--border); border-radius:10px; padding:10px 14px; box-shadow:var(--shadow); margin-bottom:4px;';
  div.innerHTML = `
    <div style="font-size:.72rem; font-weight:700; color:var(--orange); margin-bottom:6px; display:flex; align-items:center; gap:6px;">
      <span style="width:16px;height:16px;display:inline-flex;">${ICONS.stocky}</span> Стоки
    </div>
    <div class="ai-stream-status" style="display:inline-flex; align-items:center; gap:8px; color:var(--text-2); font-size:.84rem; padding:2px 0;">
      <span class="stocky-spinner stocky-spinner-lg"></span>
      <span style="font-weight:600; color:var(--orange);">Стоки думает…</span>
      <span style="font-size:.75rem; color:var(--text-3);">${escHtml(subtitle || 'Формирую ответ...')}</span>
    </div>
    <div class="ai-stream-text" style="display:none; font-size:.85rem; color:var(--text); white-space:pre-wrap; word-break:break-word;"></div>
  `;
  box.appendChild(div);
  scrollAiToBottom();
}

function removeAiLoadingIndicator() {
  var streamEl = document.getElementById('ai-stream-box');
  if (streamEl) {
    var status = streamEl.querySelector('.ai-stream-status');
    if (status) status.remove();
    var textSlot = streamEl.querySelector('.ai-stream-text');
    if (!textSlot || !textSlot.textContent.trim()) {
      streamEl.remove();
    }
  }
}

function formatAiMessageContent(rawText) {
  var escaped = escHtml(rawText || '');
  // Очистка от звёздочек markdown (**жирный**, *курсив*)
  escaped = escaped.replace(/\*\*(.*?)\*\*/g, '<b>$1</b>');
  escaped = escaped.replace(/\*(.*?)\*/g, '$1');
  // Подсветка вердиктов фотоконтроля
  // Поддержка кликабельных ссылок вида [Название](url) от Стоки
  escaped = escaped.replace(/\[([^\]]+)\]\(([^\)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" style="color:var(--blue);font-weight:700;text-decoration:underline;">$1 ↗</a>');

  escaped = escaped.replace(/(✅\s*ПРИНЯТО\s*БЕЗ\s*ЗАМЕЧАНИЙ[^\n]*)/gi, '<div class="ai-qc-badge-pass">$1</div>');
  escaped = escaped.replace(/(⚠️\s*ТРЕБУЕТСЯ\s*УСТРАНЕНИЕ\s*ЗАМЕЧАНИЙ[^\n]*)/gi, '<div class="ai-qc-badge-warning">$1</div>');
  escaped = escaped.replace(/(✅\s*ПРИНЯТО[^\n]*)/gi, function(match) {
    if (match.includes('ai-qc-badge')) return match;
    return '<div class="ai-qc-badge-pass">' + match + '</div>';
  });
  // Находим [#12345] или [Заявка #12345] или #12345 и превращаем в кликабельные кнопки для перехода к карточке заявки
  return escaped.replace(/\[?(?:заявка\s*)?#(\d{1,8})\]?/gi, function(match, id) {
    return '<button type="button" class="ai-task-link-badge" onclick="openCard(\'' + id + '\')" title="Открыть карточку заявки #' + id + '">#' + id + '</button>';
  });
}

function renderAiMessages() {
  var box = document.getElementById('ai-messages');
  if (!box) return;
  if (!S.aiMessages || !S.aiMessages.length) {
    box.innerHTML = `
      <div style="text-align:center; color:var(--text-3); margin-top:2rem" id="ai-empty">
        <div style="width:48px; height:48px; border-radius:12px; background:var(--orange-bg); color:var(--orange); display:inline-flex; align-items:center; justify-content:center; margin-bottom:8px;">
          ${ICONS.stocky}
        </div>
        <div style="font-weight:700; color:var(--text); font-size:1rem; margin-bottom:4px;">Привет! Я Стоки</div>
        <div style="font-size:.82rem;">Задайте любой вопрос по заявкам, аналитике, дефицитам ТМЦ, сметам или стандартам монтажа</div>
      </div>
    `;
    return;
  }
  var html = S.aiMessages.map(function(m, idx) {
    var isUser = m.role === 'user';
    var bg = isUser ? 'var(--orange-bg)' : '#fff';
    var align = isUser ? 'flex-end' : 'flex-start';
    var border = isUser ? '1px solid #fed7aa' : '1px solid var(--border)';
    var imgHtml = (m.image || m.image_url)
      ? '<div class="ai-msg-image-wrap"><img src="' + escHtml(m.image || m.image_url) + '" class="ai-msg-image-thumb" onclick="window.open(this.src,\'_blank\')" title="Нажмите, чтобы открыть фото в полном размере"></div>'
      : '';
    var contentHtml = m.isHtml ? m.isHtml : (imgHtml + '<div style="font-size:.85rem; color:var(--text); white-space:pre-wrap; word-break:break-word" class="ai-msg-content">' + (isUser ? escHtml(m.content) : formatAiMessageContent(m.content)) + '</div>');
    var stoppedTag = m.stopped ? '<div class="ai-stopped-tag">⏹️ Генерация остановлена</div>' : '';

    var footerHtml = '';
    if (!isUser) {
      var isLiked = m.rating === 'like';
      var isDisliked = m.rating === 'dislike';
      footerHtml = `
        <div class="ai-msg-footer">
          <div class="ai-rating-actions">
            <button type="button" class="ai-feedback-btn ${isLiked ? 'active-like' : ''}" onclick="rateAiMessage(${idx}, 'like')">
              ${ICONS.thumbUp}
            </button>
            <button type="button" class="ai-feedback-btn ${isDisliked ? 'active-dislike' : ''}" onclick="rateAiMessage(${idx}, 'dislike')">
              ${ICONS.thumbDown}
            </button>
            <button type="button" class="ai-feedback-btn" onclick="copyAiMessageText(${idx})">
              ${ICONS.copy}
            </button>
          </div>
          <div class="ai-msg-time">${m.time || ''}</div>
        </div>
      `;
    } else {
      footerHtml = `<div style="font-size:.65rem; color:var(--text-3); text-align:right; margin-top:6px">${m.time || ''}</div>`;
    }

    // Проверяем, является ли сообщение разбором фотоконтроля монтажа (QC)
    var isQcVerdict = !isUser && m.content && (
      m.content.indexOf('ПРИНЯТО') !== -1 ||
      m.content.indexOf('ЗАМЕЧАНИ') !== -1 ||
      m.content.indexOf('дефект') !== -1 ||
      m.content.indexOf('ЧЕК-ЛИСТ') !== -1 ||
      m.content.indexOf('Маркировка') !== -1
    );

    var canReview = window.canUserAcceptQc ? window.canUserAcceptQc() : (
      S.user && ['admin', 'director', 'manager', 'to_engineer', 'controller'].includes(String(S.user.role || '').toLowerCase())
    );

    var qcButtonsHtml = '';
    var effectiveTaskId = S.aiSelectedTaskId || (window._curTaskId ? window._curTaskId : (S.tasks && S.tasks[0] ? S.tasks[0].id : null));
    if (isQcVerdict && effectiveTaskId && canReview) {
      var qcTaskId = escHtml(String(effectiveTaskId));
      qcButtonsHtml = `
        <div style="margin-top:10px; padding-top:8px; border-top:1px dashed var(--border); display:flex; align-items:center; gap:8px; flex-wrap:wrap">
          <span style="font-size:.72rem; font-weight:700; color:var(--text-3)">Решение проверяющего:</span>
          <button type="button" class="btn btn-xs" onclick="window.submitTaskQcDecision('${qcTaskId}', 'accepted')" style="background:#16a34a; color:#fff; font-weight:700; padding:3px 10px; font-size:.74rem; border-radius:4px" title="Принять монтаж без замечаний">✓ Принять</button>
          <button type="button" class="btn btn-xs" onclick="window.submitTaskQcDecision('${qcTaskId}', 'accepted_notes')" style="background:#d97706; color:#fff; font-weight:700; padding:3px 10px; font-size:.74rem; border-radius:4px" title="Принять с замечаниями для устранения">⚠️ С замечанием</button>
          <button type="button" class="btn btn-xs" onclick="window.submitTaskQcDecision('${qcTaskId}', 'rejected')" style="background:#dc2626; color:#fff; font-weight:700; padding:3px 10px; font-size:.74rem; border-radius:4px" title="Отклонить монтаж на доработку подрядчиком">❌ На доработку</button>
        </div>
      `;
    }

    return `
      <div style="align-self:${align}; max-width:82%; background:${bg}; border:${border}; border-radius:10px; padding:10px 14px; box-shadow:var(--shadow)">
        <div style="font-size:.72rem; font-weight:700; color:${isUser ? 'var(--orange-dark)' : 'var(--orange)'}; margin-bottom:4px; display:flex; align-items:center; gap:6px;">
          ${isUser ? 'Вы' : '<span style="width:16px;height:16px;display:inline-flex;">' + ICONS.stocky + '</span> Стоки'}
        </div>
        ${contentHtml}
        ${stoppedTag}
        ${qcButtonsHtml}
        ${footerHtml}
      </div>
    `;
  }).join('');
  box.innerHTML = html;
  scrollAiToBottom();
}

// ─── ПЛАВНЫЙ ВЫВОД ТЕКСТА СТОКИ (TYPEWRITER BUFFER) ──────────────────────────
var _aiSmoothTicker = null;
var _aiCurrentLength = 0;
var _aiStreamTargetText = '';
var _aiStreamIsDone = false;
var _aiStreamOnComplete = null;

function startAiSmoothTyping(onComplete) {
  stopAiSmoothTyping();
  _aiCurrentLength = 0;
  _aiStreamTargetText = '';
  _aiStreamIsDone = false;
  _aiStreamOnComplete = onComplete || null;

  _aiSmoothTicker = setInterval(function() {
    var box = document.getElementById('ai-messages');
    if (!box) {
      stopAiSmoothTyping();
      return;
    }

    var streamEl = document.getElementById('ai-stream-box');
    if (!streamEl) return;

    var statusEl = streamEl.querySelector('.ai-stream-status');
    var textSlot = streamEl.querySelector('.ai-stream-text');

    var targetLen = _aiStreamTargetText.length;

    // Пока нейросеть думает и нет текста — кружок со спиннером крутится внутри блока ответа
    if (targetLen === 0) {
      if (_aiStreamIsDone) {
        stopAiSmoothTyping();
        streamEl.remove();
        if (_aiStreamOnComplete) {
          var cb = _aiStreamOnComplete;
          _aiStreamOnComplete = null;
          cb('');
        }
      }
      return;
    }

    // Текст поступил — убираем спиннер статуса и показываем текст
    if (statusEl) statusEl.remove();
    if (textSlot && textSlot.style.display === 'none') {
      textSlot.style.display = 'block';
    }

    if (_aiCurrentLength < targetLen) {
      // Адаптивная скорость: чем больше накопилось в буфере, тем быстрее печатаем
      var diff = targetLen - _aiCurrentLength;
      var step = 1;
      if (diff > 120) step = 8;
      else if (diff > 60) step = 4;
      else if (diff > 25) step = 2;
      else step = 1;

      _aiCurrentLength = Math.min(_aiCurrentLength + step, targetLen);
      if (textSlot) {
        textSlot.textContent = _aiStreamTargetText.slice(0, _aiCurrentLength);
        var cursor = document.createElement('span');
        cursor.className = 'ai-stream-cursor';
        textSlot.appendChild(cursor);
      }
      scrollAiToBottom();
    } else if (_aiStreamIsDone && _aiCurrentLength >= targetLen) {
      if (textSlot) {
        textSlot.textContent = _aiStreamTargetText;
      }
      stopAiSmoothTyping();
      streamEl.remove();
      if (_aiStreamOnComplete) {
        var cb = _aiStreamOnComplete;
        _aiStreamOnComplete = null;
        cb(_aiStreamTargetText);
      }
    }
  }, 25);
}

function feedAiStreamText(text) {
  _aiStreamTargetText = text || '';
}

function finishAiStream(onComplete) {
  _aiStreamIsDone = true;
  if (onComplete) _aiStreamOnComplete = onComplete;
}

function stopAiSmoothTyping() {
  if (_aiSmoothTicker) {
    clearInterval(_aiSmoothTicker);
    _aiSmoothTicker = null;
  }
}

function renderAiStreamingReply() {
  feedAiStreamText(S.aiStreamText || '');
}

function scrollAiToBottom() {
  var box = document.getElementById('ai-messages');
  if (box) setTimeout(function(){ box.scrollTop = box.scrollHeight; }, 30);
}

function insertAiCardContext() {
  var taskId = S.aiSelectedTaskId;
  if (!taskId) {
    var sel = document.getElementById('ai-task-select');
    if (sel && sel.value) taskId = sel.value;
  }
  if (!taskId) {
    alert('Пожалуйста, сначала найдите и выберите заявку для контекста');
    var inp = document.getElementById('ai-task-search-input');
    if (inp) inp.focus();
    return;
  }
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
  if (!t) { alert('Заявка не найдена'); return; }
  var ctx = [
    'Заявка #' + t.id,
    'Регион: ' + (t.region || '—'),
    'Адрес: ' + (t.address || '—'),
    'Тип объекта: ' + (t.tip_obj || t.tipObj || '—'),
    'Вид работ: ' + (t.work_type || t.workType || '—'),
    'ГСБ/ВСП: ' + (t.gosb || '—') + '/' + (t.vsp || '—'),
    'Статус: ' + (t.status || '—'),
    'Этап: ' + (t.stage || '—'),
    'Менеджер: ' + (t.manager || '—'),
    'Подрядчик: ' + (t.contractor || '—'),
    'Исполнитель: ' + (t.assignee || '—'),
    'Контролёр: ' + (t.controller || '—'),
    'Портов (заказ): ' + (t.inOrder != null ? t.inOrder : '—'),
    'Портов (факт): ' + (t.fact != null ? t.fact : '—'),
    'Дистанция (км): ' + (t.distanceKm != null ? t.distanceKm : '—'),
    'Цена за порт: ' + (t.pricePerUnit != null ? t.pricePerUnit : '—'),
    'Сумма договора: ' + (t.amount != null ? t.amount : '—'),
    'Срок: ' + (t.deadline || '—'),
    'Просрочка (дней): ' + (t.overdueDays != null ? t.overdueDays : '—'),
    'Комментарий: ' + (t.comment || '—')
  ].join('\n');
  
  var input = document.getElementById('ai_text_input');
  if (!input) return;
  var prefix = 'Контекст заявки:\n' + ctx + '\n\n';
  input.value = (input.value ? input.value + ' ' : '') + prefix.replace(/\n/g, ' | ');
  input.focus();
  alert('Контекст заявки #' + t.id + ' вставлен в поле ввода');
}

function sendAiMessage() {
  var input = document.getElementById('ai_text_input');
  if (!input) return;
  var text = input.value.trim();
  var attachedImage = S.aiPendingImage;
  var attachedScenario = S.aiCurrentScenario;

  // Разрешаем отправку, если есть текст ИЛИ прикрепленное фото
  if ((!text && !attachedImage) || S.aiLoading || S.aiStreaming) return;

  var mode = S.aiMode || 'general';
  var cardCtx = null;
  var taskId = S.aiSelectedTaskId;
  if (!taskId) {
    var sel = document.getElementById('ai-task-select');
    if (sel && sel.value) taskId = sel.value;
  }
  if (taskId) {
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
    if (t) {
      cardCtx = 'Заявка #' + t.id + ' [' + (t.region||'') + '] ' + (t.address||'') +
        ', статус: ' + (t.status||'') + ', этап: ' + (t.stage||'') +
        ', порты заказ/факт: ' + (t.inOrder||0) + '/' + (t.fact||0) +
        ', сумма: ' + (t.amount||0) + ', подрядчик: ' + (t.contractor||'') +
        ', исполнитель: ' + (t.assignee||'') + ', срок: ' + (t.deadline||'') +
        ', просрочка: ' + (t.overdueDays||0) + ' дн';
    }
  }

  // Текст по умолчанию, если отправлено только фото
  var displayText = text;
  if (!displayText && attachedImage) {
    if (attachedScenario === 'qc') displayText = '📷 Проверь качество монтажа узла на фото (маркировка, трасса, крепёж)';
    else if (attachedScenario === 'bti') displayText = '📐 Выполни расчёт оборудования и материалов по плану / схеме помещения';
    else displayText = '📷 Анализ прикреплённого изображения';
  }

  // Добавляем сообщение пользователя
  S.aiMessages = S.aiMessages || [];
  S.aiMessages.push({
    role: 'user',
    content: displayText,
    image: attachedImage,
    time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  });
  renderAiMessages();
  input.value = '';

  // Очищаем превью вложения
  clearAiPendingImage();

  // Переключаем кнопку в режим "Остановить"
  setAiButtonToStopMode();

  // Автоматическое определение расчёта спецификации оборудования / материалов
  var isDeviceCalc = !attachedImage && ((mode === 'parse_devices') ||
    /(?:расчёт|расчет|посчитай|рассчитай|смета).*(?:материал|тмц|оборудован|расходник)/i.test(text) ||
    /(?:\d+\s*(?:арм|wifi|wi-fi|точек|камер|коммутатор|шкаф|сервер))/i.test(text));

  if (isDeviceCalc) {
    mode = 'parse_devices';
  } else {
    mode = 'general';
  }

  _aiAbortController = new AbortController();

  // ─── РЕЖИМ: parse_devices (обычный JSON, без streaming) ─────────────────────
  if (mode === 'parse_devices') {
    S.aiLoading = true;
    showAiLoadingIndicator('Анализирую оборудование и считаю материалы по нормам СКС...');

    fetch('/api/ai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify({ message: displayText, mode: mode, cardContext: cardCtx, image: attachedImage || undefined, scenario: attachedScenario || undefined }),
      signal: _aiAbortController.signal
    })
    .then(function(r) {
      if (r.status === 429) { throw { limit: true, message: 'Достигнут дневной лимит сообщений' }; }
      if (r.status === 403) { throw { message: 'Нет доступа к этому режиму' }; }
      if (!r.ok) { return r.text().then(function(){ throw new Error('HTTP ' + r.status); }); }
      return r.json();
    })
    .then(function(data) {
      removeAiLoadingIndicator();
      if (!data || !data.success) {
        throw new Error(data && data.error ? data.error : 'Пустой ответ сервера');
      }
      renderMaterialsCalculatorResponse(data);
    })
    .catch(function(err) {
      if (err && (err.name === 'AbortError' || err.message === 'The user aborted a request.')) {
        return;
      }
      removeAiLoadingIndicator();
      console.error('[Стоки parse_devices error]:', err);
      S.aiMessages = S.aiMessages || [];
      var friendlyMsg = (err && err.limit)
        ? 'Достигнут дневной лимит сообщений.'
        : 'Извините, сейчас возникла заминка при расчёте. Пожалуйста, попробуйте повторить запрос.';
      S.aiMessages.push({
        role: 'assistant',
        content: friendlyMsg,
        time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
      });
      renderAiMessages();
    })
    .finally(function() {
      S.aiLoading = false;
      resetAiSendBtn();
      _aiAbortController = null;
    });
    return;
  }

  // ─── СТРИМИНГОВЫЙ ЕДИНЫЙ РЕЖИМ (SSE) ─────────────────────────────────────────
  S.aiLoading = true;
  S.aiStreaming = true;
  S.aiStreamText = '';
  
  var loadSubtitle = 'Анализирую данные и формирую ответ...';
  showAiLoadingIndicator(loadSubtitle);

  var incomingMessageId = null;

  startAiSmoothTyping(function(finalMsg) {
    removeAiLoadingIndicator();
    S.aiStreaming = false; S.aiLoading = false;
    resetAiSendBtn();
    finalMsg = finalMsg || 'Извините, не удалось сформировать ответ. Пожалуйста, попробуйте повторить запрос.';
    S.aiMessages.push({
      id: incomingMessageId,
      role: 'assistant',
      content: finalMsg,
      time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
    });
    renderAiMessages();
    _aiAbortController = null;
    _aiCurrentReader = null;
  });

  fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
    body: JSON.stringify({ message: displayText, mode: mode, cardContext: cardCtx, image: attachedImage || undefined, scenario: attachedScenario || undefined }),
    signal: _aiAbortController.signal
  }).then(function(r) {
    if (r.status === 429) { throw { limit: true, message: 'Достигнут дневной лимит сообщений' }; }
    if (r.status === 403) { throw { message: 'Нет доступа к этому режиму' }; }
    if (!r.ok) { return r.text().then(function(){ throw new Error('HTTP ' + r.status); }); }
    return r;
  }).then(function(res) {
    if (!res.body || !res.body.getReader) { throw new Error('Нет streaming-поддержки'); }
    var reader = res.body.getReader();
    _aiCurrentReader = reader;
    var decoder = new TextDecoder('utf-8');
    var buffer = '';
    var hasStreamStarted = false;

    function pump() {
      return reader.read().then(function(result) {
        if (result.done) {
          _aiCurrentReader = null;
          finishAiStream(function(finalMsg) {
            removeAiLoadingIndicator();
            S.aiStreaming = false; S.aiLoading = false;
            resetAiSendBtn();
            finalMsg = finalMsg || 'Извините, не удалось сформировать ответ. Пожалуйста, попробуйте повторить запрос.';
            S.aiMessages.push({
              id: incomingMessageId,
              role: 'assistant',
              content: finalMsg,
              time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
            });
            renderAiMessages();
            _aiAbortController = null;
          });
          return;
        }

        if (!hasStreamStarted) {
          hasStreamStarted = true;
        }

        buffer += decoder.decode(result.value, { stream: true });
        var lines = buffer.split('\n');
        buffer = lines.pop(); // последняя неполная строка
        for (var i = 0; i < lines.length; i++) {
          var s = lines[i].trim();
          if (!s.startsWith('data:')) continue;
          var payload = s.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            var obj = JSON.parse(payload);
            if (obj.messageId) {
              incomingMessageId = obj.messageId;
            }
            if (obj.error) {
              console.error('[Стоки SSE Error]:', obj.error); S.aiStreamText = 'Извините, возникла заминка при формировании ответа. Пожалуйста, попробуйте повторить запрос.';
              renderAiStreamingReply();
              break;
            }
            if (obj.delta) {
              S.aiStreamText += obj.delta;
              renderAiStreamingReply();
            }
          } catch (e) {
            console.error('SSE parse error:', e);
          }
        }
        return pump();
      });
    }
    return pump();
  }).catch(function(err) {
    if (err && (err.name === 'AbortError' || err.message === 'The user aborted a request.')) {
      return;
    }
    stopAiSmoothTyping();
    removeAiLoadingIndicator();
    console.error('[Стоки stream error]:', err);
    var friendlyMsg = (err && err.limit)
      ? 'Достигнут дневной лимит сообщений.'
      : 'Извините, сейчас возникла заминка при обработке запроса. Пожалуйста, попробуйте отправить его ещё раз.';
    S.aiMessages = S.aiMessages || [];
    S.aiMessages.push({
      role: 'assistant',
      content: friendlyMsg,
      time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
    });
    S.aiStreaming = false; S.aiLoading = false;
    _aiAbortController = null;
    _aiCurrentReader = null;
    resetAiSendBtn();
    renderAiMessages();
  });
}

var _aiAbortController = null;
var _aiCurrentReader = null;

function setAiButtonToStopMode() {
  var sendBtn = document.getElementById('ai-send-btn');
  if (sendBtn) {
    sendBtn.outerHTML = '<button class="btn btn-ai-stop" id="ai-stop-btn" onclick="stopAiGeneration()" title="Остановить генерацию ответа (Esc)"><span class="stop-icon">■</span> Остановить</button>';
  }
}

function resetAiSendBtn() {
  var stopBtn = document.getElementById('ai-stop-btn');
  if (stopBtn) {
    stopBtn.outerHTML = '<button class="btn" id="ai-send-btn" onclick="sendAiMessage()">Отправить ➔</button>';
  } else {
    var sendBtn = document.getElementById('ai-send-btn');
    if (sendBtn) {
      sendBtn.disabled = false;
      sendBtn.innerHTML = 'Отправить ➔';
    }
  }
}

function stopAiGeneration() {
  if (!S.aiStreaming && !S.aiLoading) return;

  if (_aiAbortController) {
    try { _aiAbortController.abort(); } catch(e){}
    _aiAbortController = null;
  }

  if (_aiCurrentReader) {
    try { _aiCurrentReader.cancel(); } catch(e){}
    _aiCurrentReader = null;
  }

  stopAiSmoothTyping();
  removeAiLoadingIndicator();

  // Сохраняем накопленный к моменту остановки текст ответа
  var partialText = (_aiStreamTargetText && _aiCurrentLength > 0 ? _aiStreamTargetText.slice(0, _aiCurrentLength) : _aiStreamTargetText) || S.aiStreamText || '';
  partialText = partialText.trim();

  var streamBox = document.getElementById('ai-stream-box');
  if (streamBox) streamBox.remove();

  if (partialText) {
    S.aiMessages = S.aiMessages || [];
    S.aiMessages.push({
      role: 'assistant',
      content: partialText,
      stopped: true,
      time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
    });
  }

  S.aiStreaming = false;
  S.aiLoading = false;
  S.aiStreamText = '';
  resetAiSendBtn();
  renderAiMessages();
  showToast('Генерация ответа остановлена ⏹️', 'warning');
}

function rateAiMessage(index, rating) {
  var m = (S.aiMessages || [])[index];
  if (!m) return;

  var newRating = (m.rating === rating) ? null : rating;
  m.rating = newRating;
  renderAiMessages();

  if (m.id) {
    api('/ai/messages/' + m.id + '/rate', {
      method: 'POST',
      body: JSON.stringify({ rating: newRating })
    }).catch(function(err) {
      console.error('Ошибка сохранения отметки:', err);
    });
  }

  if (newRating === 'like') {
    showToast('Отметка: Норм 👍');
  } else if (newRating === 'dislike') {
    showToast('Отметка: Дизлайк 👎 (учтём для улучшения ответов)');
  } else {
    showToast('Отметка снята');
  }
}

function copyAiMessageText(index) {
  var m = (S.aiMessages || [])[index];
  if (!m || !m.content) return;
  var text = m.content;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function() {
      showToast('Ответ скопирован в буфер 📋', 'info');
    }).catch(function() {
      fallbackCopyText(text);
    });
  } else {
    fallbackCopyText(text);
  }
}

function fallbackCopyText(text) {
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
    showToast('Ответ скопирован в буфер 📋', 'info');
  } catch(e) {
    alert('Не удалось скопировать в буфер');
  }
  document.body.removeChild(ta);
}

async function clearAiChatHistory() {
  if (!await confirmAction('Вы уверены, что хотите очистить переписку со Стоки?')) return;
  api('/ai/history', { method: 'DELETE' }).then(function() {
    S.aiMessages = [];
    renderAiMessages();
    showToast('История переписки со Стоки очищена', 'info');
  }).catch(function(err) {
    console.error('Ошибка очистки истории:', err);
    S.aiMessages = [];
    renderAiMessages();
  });
}

// Глобальная обработка клавиши Escape для быстрой остановки генерации Стоки
if (!window._aiEscapeListenerAttached) {
  window._aiEscapeListenerAttached = true;
  window.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && (S.aiStreaming || S.aiLoading)) {
      stopAiGeneration();
    }
  });
}

// ─── Умный калькулятор материалов (parse_devices) ────────────────────────────

function renderMaterialsCalculatorResponse(data) {
  var parsed = data.parsed || {};
  var materials = data.materials || {};
  var intro = data.reply || 'Рассчитан перечень материалов по нормам СКС на основе указанного оборудования:';
  var devicesStr = Object.keys(parsed).map(function(k) { return parsed[k] + ' ' + k; }).join(', ');
  var rowsHtml = Object.keys(materials).map(function(mat) {
    return '<tr class="mcalc-row"><td>' + escHtml(mat) + '</td><td style="text-align:right; font-weight:600">' + materials[mat] + '</td></tr>';
  }).join('');
  var matCount = Object.keys(materials).length;

  var html = '<div class="mcalc-root">' +
    '<div style="font-size:.85rem; color:var(--text); margin-bottom:8px; line-height:1.45;">' + escHtml(intro) + '</div>' +
    '<div class="mcalc-devices">Распознанные устройства: <strong>' + escHtml(devicesStr || '—') + '</strong></div>' +
    '<table class="mcalc-table"><thead><tr><th>Материал</th><th style="text-align:right">Количество</th></tr></thead>' +
    '<tbody>' + (rowsHtml || '<tr><td colspan="2" class="t3">Материалы не определены</td></tr>') + '</tbody></table>' +
    (matCount > 0 ? '<button class="btn btn-sm mcalc-btn" onclick="reserveMaterials(this, ' + escHtml(JSON.stringify(materials).replace(/"/g, '&quot;')) + ')">📋 Зарезервировать под заявку</button>' : '') +
    '<div class="mcalc-reserve-result-slot"></div>' +
    '</div>';

  S.aiMessages = S.aiMessages || [];
  S.aiMessages.push({
    id: data.messageId || null,
    role: 'assistant',
    content: intro,
    time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' }),
    isHtml: html
  });
  renderAiMessages();

}



function quickAiAsk(q) {
  var inp = document.getElementById('ai_text_input');
  if (inp) {
    inp.value = q;
    sendAiMessage();
  }
}

// ═══════════════════════════════════════════════════════════════════════════════
// ⚡ WORKFLOW BUILDER — Построитель сценариев автоматизации
// ═══════════════════════════════════════════════════════════════════════════════


// Инициализация состояния Workflow
function initWorkflowState() {
  if (!S.workflowSteps) S.workflowSteps = [];
  if (S.workflowOpen === undefined) S.workflowOpen = false;
  if (!S.workflowContext) S.workflowContext = {};
}

// Описания типов шагов
var WF_STEP_TYPES = {
  find: {
    label: 'Найти заявки',
    icon: '🔍',
    badge: 'wf-badge-find',
    desc: 'Фильтр по региону, статусу, подрядчику, просрочке',
    defaultParams: { region: '', status: '', contractor: '', overdue: false }
  },
  assign: {
    label: 'Назначить подрядчика',
    icon: '👤',
    badge: 'wf-badge-assign',
    desc: 'Массово обновить исполнителя / подрядчика',
    defaultParams: { assignee: '', contractor: '' }
  },
  status: {
    label: 'Изменить статус',
    icon: '🏷️',
    badge: 'wf-badge-status',
    desc: 'Перевести заявки в другой статус',
    defaultParams: { newStatus: 'progress' }
  },
  show: {
    label: 'Показать список',
    icon: '📋',
    badge: 'wf-badge-show',
    desc: 'Вывести результирующие заявки в чат таблицей',
    defaultParams: {}
  },
  ask: {
    label: 'Спросить Стоки',
    icon: '💬',
    badge: 'wf-badge-ask',
    desc: 'Передать заявки в ИИ для анализа',
    defaultParams: { question: '' }
  },
  notify_chat: {
    label: 'Написать в чат',
    icon: '💬',
    badge: 'wf-badge-chat',
    desc: 'Личное сообщение исполнителю по заявке',
    defaultParams: { recipient: '', message: 'Внимание по заявке #{id} ({address}): пожалуйста, обновите статус.' }
  },
  notify_email: {
    label: 'Сообщить на почту',
    icon: '📧',
    badge: 'wf-badge-email',
    desc: 'Email-оповещение о просрочке / статусе',
    defaultParams: { to: '', subject: 'Срочно: Просрочка по заявке #{id}', text: 'По заявке #{id} ({address}) зафиксирована просрочка {overdueDays} дн. Примите срочные меры.' }
  },
  notify_system: {
    label: 'Системное уведомление',
    icon: '🔔',
    badge: 'wf-badge-notify',
    desc: 'Колокольчик в системе',
    defaultParams: { title: 'Внимание по заявке #{id}', text: 'Заявка #{id}: требуется внимание.' }
  }
};

// ── Открыть/закрыть панель ───────────────────────────────────────────────────
function toggleWorkflowPanel() {
  initWorkflowState();
  S.workflowOpen = !S.workflowOpen;
  var btn = document.getElementById('wf-toggle-btn');
  if (btn) {
    btn.classList.toggle('active', S.workflowOpen);
  }
  var panel = document.getElementById('workflow-panel');
  if (panel) {
    panel.style.display = S.workflowOpen ? 'block' : 'none';
    if (S.workflowOpen) {
      renderWorkflowPanel();
    }
  }
}

// ── Рендер всей панели ───────────────────────────────────────────────────────
function renderWorkflowPanel() {
  var panel = document.getElementById('workflow-panel');
  if (!panel) return;
  initWorkflowState();

  var stepsHtml = renderWorkflowStepsHtml();
  var hasSteps = S.workflowSteps.length > 0;
  var running = !!S.workflowRunning;

  panel.innerHTML = `
    <div class="workflow-header">
      <div class="workflow-title">
        ⚡ Построитель сценариев
        <span style="font-size:.72rem; font-weight:400; color:var(--text-3);">(${S.workflowSteps.length} шаг${S.workflowSteps.length === 1 ? '' : (S.workflowSteps.length >= 2 && S.workflowSteps.length <= 4 ? 'а' : 'ов')})</span>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <button class="btn btn-sm" onclick="openFullAutomationModal()" style="font-size:.73rem; padding:3px 9px; border:1px solid var(--orange); color:var(--orange); background:#fff; border-radius:6px; cursor:pointer; font-weight:600; display:inline-flex; align-items:center; gap:4px;">
          🎛️ Шаблоны и полная настройка
        </button>
        <span style="font-size:.72rem; color:var(--text-3);">Шаги выполняются слева направо</span>
      </div>
    </div>

    <div class="workflow-steps-row" id="wf-steps-row">
      ${stepsHtml}
    </div>

    <div class="workflow-actions" style="position:relative;">
      <button class="wf-btn-add" onclick="openAddStepMenu(event, this)" id="wf-add-btn">
        ＋ Добавить шаг
      </button>
      ${hasSteps ? `
        <button class="wf-btn-run" id="wf-run-btn" onclick="runWorkflow()" ${running ? 'disabled' : ''}>
          ${running ? '<span class="stocky-spinner" style="border-color:rgba(255,255,255,.35);border-top-color:#fff;margin-right:4px;"></span> Выполняется…' : '▶ Запустить'}
        </button>
        <button class="wf-btn-clear" onclick="clearWorkflow()" ${running ? 'disabled' : ''}>🗑 Очистить</button>
      ` : ''}
    </div>
    <div id="wf-progress-wrap" style="display:none;" class="wf-progress">
      <span id="wf-progress-text">Выполнение…</span>
      <div class="wf-progress-bar-wrap">
        <div class="wf-progress-bar" id="wf-progress-bar" style="width:0%"></div>
      </div>
    </div>
  `;

  // Закрытие меню шагов при клике вне
  if (!window._wfMenuListenerAttached) {
    window._wfMenuListenerAttached = true;
    document.addEventListener('click', function(e) {
      var menu = document.getElementById('wf-add-menu');
      var btn = document.getElementById('wf-add-btn');
      if (menu && btn && !btn.contains(e.target) && !menu.contains(e.target)) {
        menu.remove();
      }
    });
  }
}

// ── Рендер строки шагов ──────────────────────────────────────────────────────
function renderWorkflowStepsHtml() {
  if (!S.workflowSteps.length) {
    return '<div style="font-size:.8rem; color:var(--text-3); padding:8px 0;">Нажмите «+ Добавить шаг», чтобы начать строить сценарий</div>';
  }
  return S.workflowSteps.map(function(step, idx) {
    var typeInfo = WF_STEP_TYPES[step.type] || {};
    var arrow = idx < S.workflowSteps.length - 1
      ? '<div class="workflow-step-arrow">→</div>'
      : '';
    var stateClass = step._state === 'running' ? ' wf-running'
      : step._state === 'done' ? ' wf-done'
      : step._state === 'error' ? ' wf-error' : '';
    var stateIcon = step._state === 'done' ? ' ✅' : step._state === 'error' ? ' ❌' : '';

    return `
      <div class="workflow-step-card${stateClass}" id="wf-card-${idx}">
        <button class="wf-step-remove" onclick="removeWorkflowStep(${idx})" title="Удалить шаг">✕</button>
        <div class="wf-step-type-badge ${typeInfo.badge || ''}">${typeInfo.icon || ''} ${typeInfo.label || step.type}${stateIcon}</div>
        <div class="wf-step-form">
          ${renderStepForm(step, idx)}
        </div>
        ${step._result ? `<div style="margin-top:5px; font-size:.72rem; color:#166534; font-weight:600;">${escHtml(step._result)}</div>` : ''}
      </div>
      ${arrow}
    `;
  }).join('');
}

// ── Форма параметров для каждого типа шага ───────────────────────────────────
function renderStepForm(step, idx) {
  var p = step.params || {};

  // Уникальные значения из S.tasks для подсказок
  var regions = [];
  var contractors = [];
  var assignees = [];
  (S.tasks || []).forEach(function(t) {
    if (t.region && regions.indexOf(t.region) === -1) regions.push(t.region);
    if (t.contractor && contractors.indexOf(t.contractor) === -1) contractors.push(t.contractor);
    if (t.assignee && assignees.indexOf(t.assignee) === -1) assignees.push(t.assignee);
  });
  regions.sort(); contractors.sort(); assignees.sort();

  var regionOptions = '<option value="">— Любой —</option>' +
    regions.slice(0, 60).map(function(r){ return '<option value="' + escHtml(r) + '"' + (p.region === r ? ' selected' : '') + '>' + escHtml(r) + '</option>'; }).join('');

  var statusOptions = [
    ['', '— Любой —'],
    ['pending', 'Ожидание'],
    ['progress', 'В работе'],
    ['done', 'Выполнено'],
    ['closed', 'Закрыто']
  ].map(function(s){ return '<option value="' + s[0] + '"' + (p.status === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('');

  var contractorOptions = '<option value="">— Любой —</option>' +
    contractors.slice(0, 40).map(function(c){ return '<option value="' + escHtml(c) + '"' + (p.contractor === c ? ' selected' : '') + '>' + escHtml(c) + '</option>'; }).join('');

  var assigneeOptions = '<option value="">— не менять —</option>' +
    assignees.slice(0, 40).map(function(a){ return '<option value="' + escHtml(a) + '"' + (p.assignee === a ? ' selected' : '') + '>' + escHtml(a) + '</option>'; }).join('');

  var assigneeContractorOptions = '<option value="">— не менять —</option>' +
    contractors.slice(0, 40).map(function(c){ return '<option value="' + escHtml(c) + '"' + (p.contractor === c ? ' selected' : '') + '>' + escHtml(c) + '</option>'; }).join('');

  var newStatusOptions = [
    ['pending', 'Ожидание'],
    ['progress', 'В работе'],
    ['done', 'Выполнено'],
    ['closed', 'Закрыто']
  ].map(function(s){ return '<option value="' + s[0] + '"' + (p.newStatus === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('');

  switch (step.type) {
    case 'find':
      return `
        <select onchange="updateWfParam(${idx},'region',this.value)">${regionOptions}</select>
        <select onchange="updateWfParam(${idx},'status',this.value)">${statusOptions}</select>
        <select onchange="updateWfParam(${idx},'contractor',this.value)">${contractorOptions}</select>
        <label style="display:flex;align-items:center;gap:5px;font-size:.75rem;cursor:pointer;">
          <input type="checkbox" ${p.overdue ? 'checked' : ''} onchange="updateWfParam(${idx},'overdue',this.checked)">
          Только просроченные
        </label>
        <label style="display:flex;align-items:center;gap:5px;font-size:.75rem;cursor:pointer;">
          <input type="number" min="0" style="width:55px;" placeholder="от" value="${p.minDays || ''}" onchange="updateWfParam(${idx},'minDays',this.value)">
          дн. просрочки и более
        </label>
      `;
    case 'assign':
      return `
        <div style="font-size:.72rem;color:var(--text-3);">Исполнитель:</div>
        <select onchange="updateWfParam(${idx},'assignee',this.value)">${assigneeOptions}</select>
        <div style="font-size:.72rem;color:var(--text-3);">Подрядчик:</div>
        <select onchange="updateWfParam(${idx},'contractor',this.value)">${assigneeContractorOptions}</select>
        <div style="font-size:.7rem;color:var(--text-3);margin-top:2px;">Применится ко всем найденным заявкам</div>
      `;
    case 'status':
      return `
        <div style="font-size:.72rem;color:var(--text-3);">Новый статус:</div>
        <select onchange="updateWfParam(${idx},'newStatus',this.value)">${newStatusOptions}</select>
        <div style="font-size:.7rem;color:var(--text-3);margin-top:2px;">Применится ко всем найденным заявкам</div>
      `;
    case 'show':
      return `<div style="font-size:.75rem;color:var(--text-3);">Выводит таблицу найденных заявок прямо в чат</div>`;
    case 'ask':
      return `
        <input type="text" placeholder="Вопрос Стоки по найденным заявкам…" value="${escHtml(p.question || '')}" oninput="updateWfParam(${idx},'question',this.value)" style="font-size:.76rem;">
      `;
    case 'notify_chat':
      return `
        <div style="font-size:.72rem;color:var(--text-3);">Кому (пусто = исполнителю заявки):</div>
        <input type="text" placeholder="Исполнитель из заявки или логин..." value="${escHtml(p.recipient || '')}" oninput="updateWfParam(${idx},'recipient',this.value)" style="font-size:.76rem;margin-bottom:4px;">
        <div style="font-size:.72rem;color:var(--text-3);">Шаблон сообщения ({id}, {address}, {overdueDays}):</div>
        <textarea rows="2" style="font-size:.75rem;width:100%;resize:vertical;" oninput="updateWfParam(${idx},'message',this.value)">${escHtml(p.message || '')}</textarea>
      `;
    case 'notify_email':
      return `
        <div style="font-size:.72rem;color:var(--text-3);">Email получателя (пусто = email исполнителя):</div>
        <input type="text" placeholder="name@company.ru или имя..." value="${escHtml(p.to || '')}" oninput="updateWfParam(${idx},'to',this.value)" style="font-size:.76rem;margin-bottom:4px;">
        <div style="font-size:.72rem;color:var(--text-3);">Тема письма:</div>
        <input type="text" placeholder="Тема письма..." value="${escHtml(p.subject || '')}" oninput="updateWfParam(${idx},'subject',this.value)" style="font-size:.76rem;margin-bottom:4px;">
        <div style="font-size:.72rem;color:var(--text-3);">Текст письма ({id}, {address}, {overdueDays}):</div>
        <textarea rows="2" style="font-size:.75rem;width:100%;resize:vertical;" oninput="updateWfParam(${idx},'text',this.value)">${escHtml(p.text || '')}</textarea>
      `;
    case 'notify_system':
      return `
        <div style="font-size:.72rem;color:var(--text-3);">Заголовок уведомления:</div>
        <input type="text" placeholder="Заголовок..." value="${escHtml(p.title || '')}" oninput="updateWfParam(${idx},'title',this.value)" style="font-size:.76rem;margin-bottom:4px;">
        <div style="font-size:.72rem;color:var(--text-3);">Текст ({id}, {address}):</div>
        <textarea rows="2" style="font-size:.75rem;width:100%;resize:vertical;" oninput="updateWfParam(${idx},'text',this.value)">${escHtml(p.text || '')}</textarea>
      `;
    default:
      return '<div style="font-size:.75rem;color:var(--text-3);">Нет параметров</div>';
  }
}

// ── Обновить параметр шага в реальном времени ────────────────────────────────
function updateWfParam(idx, key, value) {
  initWorkflowState();
  if (!S.workflowSteps[idx]) return;
  if (!S.workflowSteps[idx].params) S.workflowSteps[idx].params = {};
  S.workflowSteps[idx].params[key] = value;
}

// ── Меню добавления шага ─────────────────────────────────────────────────────
function openAddStepMenu(e, btn) {
  if (e && e.stopPropagation) e.stopPropagation();
  // Убираем уже открытое меню
  var existing = document.getElementById('wf-add-menu');
  if (existing) { existing.remove(); return; }

  var parent = (btn && btn.parentElement) ? btn.parentElement : document.body;

  var menu = document.createElement('div');
  menu.id = 'wf-add-menu';
  menu.className = 'wf-add-menu';

  var items = [
    { type: 'find',          icon: '🔍', label: 'Найти заявки',           sub: 'По региону, статусу, подрядчику' },
    { type: 'assign',        icon: '👤', label: 'Назначить подрядчика',    sub: 'Массовое обновление исполнителя' },
    { type: 'status',        icon: '🏷️', label: 'Изменить статус',         sub: 'Перевести в другой статус' },
    { type: 'notify_chat',   icon: '💬', label: 'Написать человеку в чат', sub: 'Личное сообщение исполнителю' },
    { type: 'notify_email',  icon: '📧', label: 'Сообщить на почту',       sub: 'Email о просрочке или статусе' },
    { type: 'notify_system', icon: '🔔', label: 'Системное уведомление',   sub: 'Колокольчик в шапке' },
    { type: 'show',          icon: '📋', label: 'Показать список',         sub: 'Вывести таблицу в чат' },
    { type: 'ask',           icon: '🤖', label: 'Спросить Стоки',          sub: 'ИИ-анализ найденных заявок' }
  ];

  menu.innerHTML = items.map(function(it) {
    return `
      <div class="wf-add-menu-item" onclick="addWorkflowStep('${it.type}', event)">
        <div class="wf-menu-icon">${it.icon}</div>
        <div>
          <div style="font-weight:600;">${it.label}</div>
          <div style="font-size:.7rem;color:var(--text-3);">${it.sub}</div>
        </div>
      </div>
    `;
  }).join('');

  parent.appendChild(menu);
}

// ── Добавить шаг ─────────────────────────────────────────────────────────────
function addWorkflowStep(type, e) {
  if (e && e.stopPropagation) e.stopPropagation();
  initWorkflowState();
  var typeInfo = WF_STEP_TYPES[type];
  S.workflowSteps.push({
    type: type,
    params: Object.assign({}, typeInfo ? typeInfo.defaultParams : {}),
    _state: null,
    _result: null
  });
  // Закрыть меню
  var menu = document.getElementById('wf-add-menu');
  if (menu) menu.remove();
  renderWorkflowPanel();
}

// ── Удалить шаг ──────────────────────────────────────────────────────────────
function removeWorkflowStep(idx) {
  initWorkflowState();
  S.workflowSteps.splice(idx, 1);
  renderWorkflowPanel();
}

// ── Очистить все шаги ────────────────────────────────────────────────────────
function clearWorkflow() {
  initWorkflowState();
  S.workflowSteps = [];
  S.workflowContext = {};
  renderWorkflowPanel();
}

// ── Обновить прогресс-бар ────────────────────────────────────────────────────
function wfSetProgress(pct, text) {
  var wrap = document.getElementById('wf-progress-wrap');
  var bar = document.getElementById('wf-progress-bar');
  var label = document.getElementById('wf-progress-text');
  if (wrap) wrap.style.display = pct < 100 ? 'flex' : 'none';
  if (bar) bar.style.width = pct + '%';
  if (label) label.textContent = text || '';
}

// ── Пометить карточку шага ───────────────────────────────────────────────────
function wfMarkStep(idx, state, resultText) {
  initWorkflowState();
  if (S.workflowSteps[idx]) {
    S.workflowSteps[idx]._state = state;
    S.workflowSteps[idx]._result = resultText || null;
  }
  var card = document.getElementById('wf-card-' + idx);
  if (card) {
    card.className = 'workflow-step-card' + (state === 'running' ? ' wf-running' : state === 'done' ? ' wf-done' : state === 'error' ? ' wf-error' : '');
    var badge = card.querySelector('.wf-step-type-badge');
    if (badge) {
      var typeInfo = WF_STEP_TYPES[S.workflowSteps[idx].type] || {};
      var stateIcon = state === 'done' ? ' ✅' : state === 'error' ? ' ❌' : '';
      badge.textContent = (typeInfo.icon || '') + ' ' + (typeInfo.label || '') + stateIcon;
    }
    var resultEl = card.querySelector('[data-wf-result]');
    if (!resultEl && resultText) {
      var div = document.createElement('div');
      div.setAttribute('data-wf-result', '1');
      div.style.cssText = 'margin-top:5px;font-size:.72rem;color:#166534;font-weight:600;';
      div.textContent = resultText;
      card.appendChild(div);
    } else if (resultEl && resultText) {
      resultEl.textContent = resultText;
    }
  }
}

// ── Добавить сообщение в AI-чат (от имени Workflow) ─────────────────────────
function addWorkflowChatMessage(html, plainText) {
  S.aiMessages = S.aiMessages || [];
  var time = new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  S.aiMessages.push({
    role: 'assistant',
    content: plainText || '',
    time: time,
    isHtml: `
      <div style="align-self:flex-start; max-width:92%; background:#fff; border:1.5px solid var(--orange); border-radius:10px; padding:10px 14px; box-shadow:0 2px 8px rgba(255,98,0,0.08);">
        <div style="font-size:.72rem; font-weight:700; color:var(--orange-dark); margin-bottom:6px; display:flex; align-items:center; gap:5px;">
          ⚡ Сценарий автоматизации
        </div>
        ${html}
        <div style="font-size:.65rem; color:var(--text-3); text-align:right; margin-top:6px;">${time}</div>
      </div>
    `
  });
  renderAiMessages();
}

// ═══════════════════════════════════════════════════════════════════════════════
// ⚡ ИСПОЛНИТЕЛИ ШАГОВ
// ═══════════════════════════════════════════════════════════════════════════════

// Шаг: Найти заявки
function executeStepFind(params) {
  var tasks = S.tasks || [];
  var filtered = tasks.filter(function(t) {
    if (params.region && t.region !== params.region) return false;
    if (params.status && t.status !== params.status) return false;
    if (params.contractor && t.contractor !== params.contractor) return false;
    if (params.overdue && !(t.overdueDays > 0)) return false;
    if (params.minDays && Number(params.minDays) > 0 && !(t.overdueDays >= Number(params.minDays))) return false;
    return true;
  });
  return Promise.resolve(filtered);
}

// Шаг: Назначить подрядчика / исполнителя
function executeStepAssign(params, tasks) {
  if (!tasks || !tasks.length) return Promise.resolve({ updated: 0 });
  if (!params.assignee && !params.contractor) return Promise.resolve({ updated: 0, skipped: true });

  var body = {};
  if (params.assignee) body.assignee = params.assignee;
  if (params.contractor) body.contractor = params.contractor;

  var done = 0;
  var total = tasks.length;

  // Батч-запросы с показом прогресса
  var promises = tasks.map(function(t, i) {
    return fetch('/api/tasks/' + encodeURIComponent(t.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify(body)
    }).then(function(r) {
      done++;
      var pct = Math.round((done / total) * 100);
      wfSetProgress(pct, 'Обновление ' + done + '/' + total + '…');
      return r.ok ? 1 : 0;
    }).catch(function() { done++; return 0; });
  });

  return Promise.all(promises).then(function(results) {
    var updated = results.reduce(function(s, v){ return s + v; }, 0);
    // Обновляем S.tasks локально чтобы данные не устарели
    tasks.forEach(function(t) {
      var local = (S.tasks || []).find(function(x){ return x.id === t.id; });
      if (local) {
        if (params.assignee) local.assignee = params.assignee;
        if (params.contractor) local.contractor = params.contractor;
      }
    });
    return { updated: updated, total: total };
  });
}

// Шаг: Изменить статус
function executeStepStatus(params, tasks) {
  if (!tasks || !tasks.length) return Promise.resolve({ updated: 0 });
  if (!params.newStatus) return Promise.resolve({ updated: 0, skipped: true });

  var body = { status: params.newStatus };
  var done = 0;
  var total = tasks.length;

  var promises = tasks.map(function(t) {
    return fetch('/api/tasks/' + encodeURIComponent(t.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify(body)
    }).then(function(r) {
      done++;
      var pct = Math.round((done / total) * 100);
      wfSetProgress(pct, 'Обновление ' + done + '/' + total + '…');
      return r.ok ? 1 : 0;
    }).catch(function() { done++; return 0; });
  });

  return Promise.all(promises).then(function(results) {
    var updated = results.reduce(function(s, v){ return s + v; }, 0);
    tasks.forEach(function(t) {
      var local = (S.tasks || []).find(function(x){ return x.id === t.id; });
      if (local && params.newStatus) local.status = params.newStatus;
    });
    return { updated: updated, total: total };
  });
}

// Шаг: Показать таблицу заявок в чат
function executeStepShow(tasks) {
  if (!tasks || !tasks.length) {
    addWorkflowChatMessage('<div style="color:var(--text-3);font-size:.82rem;">Нет заявок для отображения</div>', 'Нет заявок');
    return Promise.resolve();
  }

  var shown = tasks.slice(0, 50);
  var more = tasks.length > 50 ? tasks.length - 50 : 0;

  var rowsHtml = shown.map(function(t) {
    var statusLabels = { pending: 'Ожидание', progress: 'В работе', done: 'Выполнено', closed: 'Закрыто' };
    var overdueStr = (t.overdueDays > 0) ? '<span style="color:#b91c1c;font-weight:600;">+' + t.overdueDays + ' дн.</span>' : '—';
    return `<tr>
      <td style="font-weight:600;color:var(--orange-dark);">#${escHtml(String(t.id))}</td>
      <td>${escHtml(t.region || '—')}</td>
      <td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escHtml(t.address || '—')}</td>
      <td>${escHtml(t.assignee || '—')}</td>
      <td>${escHtml(statusLabels[t.status] || t.status || '—')}</td>
      <td>${overdueStr}</td>
    </tr>`;
  }).join('');

  var tableHtml = `
    <div style="font-size:.82rem;color:var(--text);margin-bottom:6px;font-weight:600;">📋 Найдено заявок: <strong>${tasks.length}</strong>${more ? ' (показаны первые 50)' : ''}</div>
    <div style="overflow-x:auto;max-height:280px;overflow-y:auto;">
      <table class="wf-result-table">
        <thead><tr>
          <th>№</th><th>Регион</th><th>Адрес</th><th>Исполнитель</th><th>Статус</th><th>Просрочка</th>
        </tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
    ${more ? '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px;">... и ещё ' + more + ' заявок</div>' : ''}
  `;

  addWorkflowChatMessage(tableHtml, 'Найдено заявок: ' + tasks.length);
  return Promise.resolve();
}

// Шаг: Спросить Стоки с контекстом заявок
function executeStepAsk(params, tasks) {
  if (!params.question || !params.question.trim()) {
    return Promise.resolve({ skipped: true });
  }

  var tasksSummary = (tasks || []).slice(0, 30).map(function(t) {
    return '#' + t.id + ' [' + (t.region || '') + '] ' + (t.address || '') +
      ' · статус: ' + (t.status || '') +
      ' · исполнитель: ' + (t.assignee || '—') +
      ' · просрочка: ' + (t.overdueDays || 0) + ' дн.';
  }).join('\n');

  var message = 'Контекст: найдено ' + (tasks || []).length + ' заявок:\n' + tasksSummary + '\n\nВопрос: ' + params.question;

  // Устанавливаем режим general, добавляем сообщение пользователя
  S.aiMessages = S.aiMessages || [];
  S.aiMessages.push({
    role: 'user',
    content: '⚡ [Автоматизация] ' + params.question,
    time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
  });
  renderAiMessages();

  _aiAbortController = new AbortController();
  setAiButtonToStopMode();
  var stepMsgId = null;

  return fetch('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
    body: JSON.stringify({ message: message, mode: 'general' }),
    signal: _aiAbortController.signal
  }).then(function(r) {
    if (!r.ok) {
      resetAiSendBtn();
      throw new Error('Ошибка запроса к ИИ');
    }
    // Streaming SSE
    return new Promise(function(resolve) {
      if (!r.body || !r.body.getReader) { resetAiSendBtn(); resolve(); return; }
      var reader = r.body.getReader();
      _aiCurrentReader = reader;
      var decoder = new TextDecoder('utf-8');
      var buffer = '';
      S.aiStreamText = '';

      startAiSmoothTyping(function(finalMsg) {
        removeAiLoadingIndicator();
        resetAiSendBtn();
        finalMsg = finalMsg || 'Извините, не удалось сформировать ответ. Пожалуйста, попробуйте повторить запрос.';
        S.aiMessages.push({
          id: stepMsgId,
          role: 'assistant',
          content: finalMsg,
          time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
        });
        renderAiMessages();
        _aiAbortController = null;
        _aiCurrentReader = null;
        resolve();
      });

      function pump() {
        reader.read().then(function(result) {
          if (result.done) {
            _aiCurrentReader = null;
            finishAiStream(function(finalMsg) {
              removeAiLoadingIndicator();
              resetAiSendBtn();
              finalMsg = finalMsg || 'Извините, не удалось сформировать ответ. Пожалуйста, попробуйте повторить запрос.';
              S.aiMessages.push({
                id: stepMsgId,
                role: 'assistant',
                content: finalMsg,
                time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
              });
              renderAiMessages();
              _aiAbortController = null;
              resolve();
            });
            return;
          }
          buffer += decoder.decode(result.value, { stream: true });
          var lines = buffer.split('\n');
          buffer = lines.pop();
          lines.forEach(function(line) {
            var s = line.trim();
            if (!s.startsWith('data:')) return;
            var payload = s.slice(5).trim();
            if (payload === '[DONE]') return;
            try {
              var obj = JSON.parse(payload);
              if (obj.messageId) stepMsgId = obj.messageId;
              if (obj.delta) { S.aiStreamText += obj.delta; renderAiStreamingReply(); }
            } catch(e) {}
          });
          pump();
        }).catch(function(err) {
          resetAiSendBtn();
          _aiAbortController = null;
          _aiCurrentReader = null;
          resolve();
        });
      }
      pump();
    });
  }).catch(function(err) {
    resetAiSendBtn();
    _aiAbortController = null;
    _aiCurrentReader = null;
    throw err;
  });
}

// ── Подстановка переменных заявки в шаблон ───────────────────────────────────
function formatWfTemplate(template, task) {
  if (!template) return '';
  task = task || {};
  return template
    .replace(/\{id\}/g, task.id || '')
    .replace(/\{address\}/g, task.address || task.region || '')
    .replace(/\{region\}/g, task.region || '')
    .replace(/\{contractor\}/g, task.contractor || '')
    .replace(/\{assignee\}/g, task.assignee || '')
    .replace(/\{status\}/g, task.status || '')
    .replace(/\{deadline\}/g, task.deadline || '')
    .replace(/\{overdueDays\}/g, task.overdueDays || '0');
}

// Шаг: Отправка личного сообщения в чат исполнителю
function executeStepNotifyChat(params, tasks) {
  if (!tasks || !tasks.length) return Promise.resolve({ sent: 0, total: 0 });
  var total = tasks.length;
  var done = 0;
  var sent = 0;

  var promises = tasks.map(function(t) {
    var recipientName = (params.recipient && params.recipient.trim()) ? params.recipient.trim() : (t.assignee || t.contractor);
    var text = formatWfTemplate(params.message || 'Внимание по заявке #{id}: {address}', t);

    return fetch('/api/automation/send-chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify({
        targetUserName: recipientName,
        text: text,
        taskId: t.id
      })
    }).then(function(r) {
      done++;
      wfSetProgress(Math.round((done / total) * 100), 'Отправка в чат ' + done + '/' + total);
      if (r.ok) sent++;
      return r.ok ? 1 : 0;
    }).catch(function() { done++; return 0; });
  });

  return Promise.all(promises).then(function() {
    return { sent: sent, total: total };
  });
}

// Шаг: Отправка email о просрочке / статусе
function executeStepNotifyEmail(params, tasks) {
  if (!tasks || !tasks.length) return Promise.resolve({ sent: 0, total: 0 });
  var total = tasks.length;
  var done = 0;
  var sent = 0;

  var promises = tasks.map(function(t) {
    var recipient = (params.to && params.to.trim()) ? params.to.trim() : (t.assignee || t.contractor);
    var subject = formatWfTemplate(params.subject || '⚠️ Уведомление по заявке #{id}', t);
    var text = formatWfTemplate(params.text || 'По заявке #{id} ({address}) зафиксирована просрочка {overdueDays} дн.', t);

    return fetch('/api/automation/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify({
        to: recipient,
        subject: subject,
        text: text,
        taskId: t.id
      })
    }).then(function(r) {
      done++;
      wfSetProgress(Math.round((done / total) * 100), 'Отправка email ' + done + '/' + total);
      if (r.ok) sent++;
      return r.ok ? 1 : 0;
    }).catch(function() { done++; return 0; });
  });

  return Promise.all(promises).then(function() {
    return { sent: sent, total: total };
  });
}

// Шаг: Создание системного колокольчик-уведомления
function executeStepNotifySystem(params, tasks) {
  if (!tasks || !tasks.length) return Promise.resolve({ created: 0, total: 0 });
  var total = tasks.length;
  var done = 0;
  var created = 0;

  var promises = tasks.map(function(t) {
    var title = formatWfTemplate(params.title || 'Внимание по заявке #{id}', t);
    var body = formatWfTemplate(params.text || 'Заявка #{id}: требуется внимание ({address}).', t);

    return fetch('/api/automation/notify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify({
        userName: t.assignee || null,
        title: title,
        body: body,
        taskId: t.id
      })
    }).then(function(r) {
      done++;
      if (r.ok) created++;
      return r.ok ? 1 : 0;
    }).catch(function() { done++; return 0; });
  });

  return Promise.all(promises).then(function() {
    return { created: created, total: total };
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// ⚡ ГЛАВНЫЙ ОРКЕСТРАТОР СЦЕНАРИЯ
// ═══════════════════════════════════════════════════════════════════════════════

async function runWorkflow() {
  initWorkflowState();

  if (!S.workflowSteps.length) {
    alert('Добавьте хотя бы один шаг перед запуском сценария');
    return;
  }

  // Проверяем, что есть хотя бы шаг «Найти» или уже есть контекст заявок
  var hasFindStep = S.workflowSteps.some(function(s){ return s.type === 'find'; });
  if (!hasFindStep && !(S.workflowContext.tasks && S.workflowContext.tasks.length)) {
    if (!await confirmAction('Нет шага «Найти заявки». Другие шаги будут применены ко всем ' + (S.tasks || []).length + ' заявкам из базы. Продолжить?')) return;
    S.workflowContext.tasks = S.tasks || [];
  }

  S.workflowRunning = true;

  // Сброс состояния шагов
  S.workflowSteps.forEach(function(s) { s._state = null; s._result = null; });
  S.workflowContext = {};
  renderWorkflowPanel();

  var runBtn = document.getElementById('wf-run-btn');
  if (runBtn) { runBtn.disabled = true; runBtn.innerHTML = '<span class="stocky-spinner" style="border-color:rgba(255,255,255,.35);border-top-color:#fff;margin-right:4px;"></span> Выполняется…'; }

  // Сообщение старта в чат
  addWorkflowChatMessage(
    '<div style="font-size:.82rem;">🚀 Запуск сценария из <strong>' + S.workflowSteps.length + '</strong> шагов…</div>',
    'Запуск сценария'
  );

  // Последовательное выполнение через цепочку промисов
  var chain = Promise.resolve();
  var totalSteps = S.workflowSteps.length;

  S.workflowSteps.forEach(function(step, idx) {
    chain = chain.then(function() {
      wfMarkStep(idx, 'running', null);
      wfSetProgress(Math.round((idx / totalSteps) * 100), 'Шаг ' + (idx + 1) + '/' + totalSteps + ': ' + (WF_STEP_TYPES[step.type] || {}).label);

      var contextTasks = S.workflowContext.tasks || [];

      if (step.type === 'find') {
        return executeStepFind(step.params || {}).then(function(found) {
          S.workflowContext.tasks = found;
          var msg = 'Найдено: ' + found.length + ' заявок';
          wfMarkStep(idx, 'done', msg);
          addWorkflowChatMessage(
            '<div>🔍 <strong>Фильтрация заявок</strong><br><span style="color:var(--text-2);font-size:.8rem;">Результат: найдено <strong>' + found.length + '</strong> заявок по заданным критериям</span></div>',
            msg
          );
        });
      } else if (step.type === 'assign') {
        return executeStepAssign(step.params || {}, contextTasks).then(function(res) {
          var msg;
          if (res.skipped) {
            msg = 'Пропущено: не заданы исполнитель/подрядчик';
            wfMarkStep(idx, 'error', msg);
          } else {
            msg = 'Обновлено: ' + res.updated + '/' + res.total;
            wfMarkStep(idx, 'done', msg);
            var parts = [];
            if (step.params.assignee) parts.push('исполнитель → ' + step.params.assignee);
            if (step.params.contractor) parts.push('подрядчик → ' + step.params.contractor);
            addWorkflowChatMessage(
              '<div>👤 <strong>Назначение</strong><br><span style="font-size:.8rem;color:var(--text-2);">Обновлено <strong>' + res.updated + '</strong> из ' + res.total + ' заявок<br>' + parts.join(', ') + '</span></div>',
              msg
            );
          }
        });
      } else if (step.type === 'status') {
        return executeStepStatus(step.params || {}, contextTasks).then(function(res) {
          var statusLabels = { pending: 'Ожидание', progress: 'В работе', done: 'Выполнено', closed: 'Закрыто' };
          var newLabel = statusLabels[step.params.newStatus] || step.params.newStatus;
          var msg = res.skipped ? 'Пропущено: не задан статус' : 'Обновлено: ' + res.updated + '/' + res.total;
          wfMarkStep(idx, res.skipped ? 'error' : 'done', msg);
          if (!res.skipped) {
            addWorkflowChatMessage(
              '<div>🏷️ <strong>Смена статуса</strong><br><span style="font-size:.8rem;color:var(--text-2);">Обновлено <strong>' + res.updated + '</strong> заявок → <strong>' + newLabel + '</strong></span></div>',
              msg
            );
          }
        });
      } else if (step.type === 'notify_chat') {
        return executeStepNotifyChat(step.params || {}, contextTasks).then(function(res) {
          var msg = 'Отправлено: ' + res.sent + ' из ' + res.total + ' сообщений в чат';
          wfMarkStep(idx, 'done', msg);
          addWorkflowChatMessage(
            '<div>💬 <strong>Оповещение в личный чат</strong><br><span style="font-size:.8rem;color:var(--text-2);">' + msg + '</span></div>',
            msg
          );
        });
      } else if (step.type === 'notify_email') {
        return executeStepNotifyEmail(step.params || {}, contextTasks).then(function(res) {
          var msg = 'Отправлено: ' + res.sent + ' из ' + res.total + ' email';
          wfMarkStep(idx, 'done', msg);
          addWorkflowChatMessage(
            '<div>📧 <strong>Email-оповещение</strong><br><span style="font-size:.8rem;color:var(--text-2);">' + msg + '</span></div>',
            msg
          );
        });
      } else if (step.type === 'notify_system') {
        return executeStepNotifySystem(step.params || {}, contextTasks).then(function(res) {
          var msg = 'Создано ' + res.created + ' системных уведомлений';
          wfMarkStep(idx, 'done', msg);
          addWorkflowChatMessage(
            '<div>🔔 <strong>Системные уведомления</strong><br><span style="font-size:.8rem;color:var(--text-2);">' + msg + '</span></div>',
            msg
          );
        });
      } else if (step.type === 'show') {
        return executeStepShow(contextTasks).then(function() {
          wfMarkStep(idx, 'done', 'Показано: ' + contextTasks.length);
        });
      } else if (step.type === 'ask') {
        return executeStepAsk(step.params || {}, contextTasks).then(function() {
          wfMarkStep(idx, 'done', 'ИИ ответил');
        });
      }
      return Promise.resolve();
    }).catch(function(err) {
      wfMarkStep(idx, 'error', 'Ошибка: ' + (err && err.message ? err.message : 'неизвестно'));
      addWorkflowChatMessage(
        '<div style="color:#b91c1c;">❌ Ошибка на шаге ' + (idx + 1) + ': ' + escHtml(err && err.message ? err.message : 'неизвестная ошибка') + '</div>',
        'Ошибка'
      );
      // Продолжаем следующие шаги
    });
  });

  chain.then(function() {
    S.workflowRunning = false;
    wfSetProgress(100, '');
    renderWorkflowPanel();
    addWorkflowChatMessage(
      '<div style="color:#166534;font-weight:700;">✅ Сценарий завершён!</div>',
      'Сценарий завершён'
    );
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// 🎛️ ЦЕНТР ПОЛНОЙ АВТОМАТИЗАЦИИ И ТИПОВЫХ СЦЕНАРИЕВ
// ═══════════════════════════════════════════════════════════════════════════════

var WF_PRESETS = [
  {
    id: 'preset_overdue',
    title: '🚨 Контроль и эскалация просрочек',
    desc: 'Находит просроченные заявки, отправляет email куратору, персональное сообщение в чат исполнителю и выводит список.',
    tags: ['Типовой', 'Просрочки', 'Email + Чат'],
    steps: [
      { type: 'find', params: { region: '', status: '', contractor: '', overdue: true, minDays: '1' } },
      { type: 'notify_email', params: { to: '', subject: '⚠️ Срочно: Просрочка по заявке #{id}', text: 'По объекту #{id} ({address}) зафиксирована задержка {overdueDays} дн. Срочно обновите статус.' } },
      { type: 'notify_chat', params: { recipient: '', message: 'Внимание по заявке #{id} ({address}): просрочка {overdueDays} дн. Подготовьте отчет.' } },
      { type: 'show', params: {} }
    ]
  },
  {
    id: 'preset_dispatch',
    title: '📦 Распределение новых типовых заявок',
    desc: 'Фильтрует новые заявки в ожидании (pending), назначает исполнителя/подрядчика, переводит в работу (progress) и уведомляет.',
    tags: ['Типовой', 'Маршрутизация', 'Статусы'],
    steps: [
      { type: 'find', params: { region: '', status: 'pending', contractor: '', overdue: false } },
      { type: 'assign', params: { assignee: '', contractor: '' } },
      { type: 'status', params: { newStatus: 'progress' } },
      { type: 'notify_chat', params: { recipient: '', message: 'Вам назначена новая заявка #{id} по адресу: {address}. Начинайте работы.' } },
      { type: 'show', params: {} }
    ]
  },
  {
    id: 'preset_remind_out',
    title: '🚚 Оповещение бригады о выезде на монтаж',
    desc: 'Напоминает монтажникам в личный чат о запланированном выезде на объект и проверяет ТМЦ.',
    tags: ['Монтажники', 'Чат', 'Колокольчик'],
    steps: [
      { type: 'find', params: { region: '', status: 'progress', contractor: '', overdue: false } },
      { type: 'notify_chat', params: { recipient: '', message: 'Напоминание: запланирован выезд по заявке #{id} ({address}). Проверьте наличие материалов.' } },
      { type: 'notify_system', params: { title: 'Выезд на объект #{id}', text: 'Заявка #{id}: запланирован выезд бригады ({address}).' } }
    ]
  },
  {
    id: 'preset_close_done',
    title: '🏁 Массовое закрытие и сдача объектов',
    desc: 'Переводит выполненные заявки (done) в статус «Закрыто» (closed) и выводит итоговую ведомость.',
    tags: ['Закрытие', 'Отчетность'],
    steps: [
      { type: 'find', params: { region: '', status: 'done', contractor: '', overdue: false } },
      { type: 'status', params: { newStatus: 'closed' } },
      { type: 'show', params: {} }
    ]
  }
];

// Открыть окно полной автоматизации
function openFullAutomationModal() {
  var existing = document.getElementById('wf-full-modal');
  if (existing) existing.remove();

  var modal = document.createElement('div');
  modal.id = 'wf-full-modal';
  modal.className = 'wf-modal-overlay';
  modal.onclick = function(e) {
    if (e.target === modal) closeFullAutomationModal();
  };

  modal.innerHTML = `
    <div class="wf-modal-container" onclick="event.stopPropagation()">
      <div class="wf-modal-header">
        <div style="display:flex; align-items:center; gap:10px;">
          <div style="width:36px; height:36px; border-radius:10px; background:var(--orange-bg); color:var(--orange); display:flex; align-items:center; justify-content:center; font-size:1.2rem;">
            🎛️
          </div>
          <div>
            <div style="font-weight:700; font-size:1.15rem; color:var(--text);">Центр полной автоматизации</div>
            <div style="font-size:.78rem; color:var(--text-3);">Управление сценариями обработки типовых заявок и рассылок</div>
          </div>
        </div>
        <button class="wf-modal-close" onclick="closeFullAutomationModal()">✕</button>
      </div>

      <div class="wf-modal-body" id="wf-modal-body">
        ${renderFullAutomationModalBody()}
      </div>
    </div>
  `;

  document.body.appendChild(modal);
}

// Закрыть окно полной автоматизации
function closeFullAutomationModal() {
  var m = document.getElementById('wf-full-modal');
  if (m) m.remove();
}

// Содержимое тела окна
function renderFullAutomationModalBody() {
  initWorkflowState();

  // Сохраненные пользовательские сценарии из localStorage
  var saved = [];
  try {
    saved = JSON.parse(localStorage.getItem('stockeasy_custom_scenarios') || '[]');
  } catch(e) {}

  var presetsHtml = WF_PRESETS.map(function(p) {
    var tagsHtml = (p.tags || []).map(function(t){ return '<span class="wf-preset-tag">' + escHtml(t) + '</span>'; }).join('');
    var stepsPills = p.steps.map(function(s, idx) {
      var info = WF_STEP_TYPES[s.type] || { icon: '⚙️', label: s.type };
      return '<span class="wf-preset-step-pill">' + info.icon + ' ' + escHtml(info.label) + '</span>';
    }).join(' → ');

    return `
      <div class="wf-preset-card">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:6px;">
          <div style="font-weight:700; font-size:.92rem; color:var(--text);">${escHtml(p.title)}</div>
        </div>
        <div style="font-size:.78rem; color:var(--text-2); line-height:1.45; margin-bottom:10px;">${escHtml(p.desc)}</div>
        <div style="margin-bottom:10px; display:flex; gap:5px; flex-wrap:wrap;">${tagsHtml}</div>
        <div style="font-size:.74rem; color:var(--text-3); margin-bottom:12px; background:#f9fafb; padding:8px 10px; border-radius:6px; border:1px solid #f3f4f6;">
          <strong>Цепочка шагов:</strong><br><div style="margin-top:4px; display:flex; gap:4px; align-items:center; flex-wrap:wrap;">${stepsPills}</div>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-sm btn-analytics-styled" onclick="loadPresetWorkflow('${p.id}', false)" style="flex:1;">
            📥 Загрузить в конструктор
          </button>
          <button class="wf-btn-run" onclick="loadPresetWorkflow('${p.id}', true)" style="font-size:.78rem; padding:6px 12px;">
            ▶ Запустить сразу
          </button>
        </div>
      </div>
    `;
  }).join('');

  var savedHtml = saved.length ? saved.map(function(s, i) {
    var stepsPills = (s.steps || []).map(function(st) {
      var info = WF_STEP_TYPES[st.type] || { icon: '⚙️', label: st.type };
      return '<span class="wf-preset-step-pill">' + info.icon + ' ' + escHtml(info.label) + '</span>';
    }).join(' → ');

    return `
      <div class="wf-saved-item">
        <div style="flex:1;">
          <div style="font-weight:700; font-size:.88rem; color:var(--text);">${escHtml(s.name || 'Сценарий #' + (i+1))}</div>
          <div style="font-size:.72rem; color:var(--text-3); margin-top:2px;">Сохранено: ${escHtml(s.date || '—')} · ${s.steps.length} шаг(ов)</div>
          <div style="margin-top:6px; display:flex; gap:4px; align-items:center; flex-wrap:wrap;">${stepsPills}</div>
        </div>
        <div style="display:flex; gap:6px; align-items:center;">
          <button class="btn btn-sm" onclick="loadCustomWorkflow(${i})" style="font-size:.76rem; padding:4px 8px; border:1px solid var(--border); background:#fff;">Загрузить</button>
          <button class="btn btn-sm" onclick="deleteCustomWorkflow(${i})" style="font-size:.76rem; padding:4px 8px; border:1px solid #fee2e2; color:#b91c1c; background:#fff;">✕</button>
        </div>
      </div>
    `;
  }).join('') : '<div style="font-size:.8rem; color:var(--text-3); padding:12px; text-align:center;">У вас пока нет сохранённых сценариев. Настройте шаги в конструкторе и сохраните как шаблон.</div>';

  return `
    <div style="margin-bottom:20px;">
      <div style="font-weight:700; font-size:.96rem; margin-bottom:12px; display:flex; align-items:center; gap:6px; color:var(--text);">
        <span>⚡ Готовые типовые сценарии</span>
        <span style="font-size:.75rem; color:var(--text-3); font-weight:normal;">(нажмите, чтобы применить к вашим заявкам)</span>
      </div>
      <div class="wf-presets-grid">
        ${presetsHtml}
      </div>
    </div>

    <hr style="border:none; border-top:1px solid var(--border); margin:20px 0;">

    <div>
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
        <div style="font-weight:700; font-size:.96rem; color:var(--text);">
          💾 Мои сохранённые сценарии (${saved.length})
        </div>
        <div style="display:flex; gap:8px; align-items:center;">
          <input type="text" id="wf-save-name-input" placeholder="Название текущего сценария..." style="font-size:.78rem; padding:5px 10px; border:1px solid var(--border); border-radius:6px; min-width:200px;">
          <button class="btn btn-sm btn-analytics-styled" onclick="saveCurrentWorkflowAsPreset()">
            💾 Сохранить текущий
          </button>
        </div>
      </div>
      <div class="wf-saved-list">
        ${savedHtml}
      </div>
    </div>
  `;
}

// Загрузить готовый пресет
function loadPresetWorkflow(presetId, andRun) {
  var preset = WF_PRESETS.find(function(p){ return p.id === presetId; });
  if (!preset) return;

  initWorkflowState();
  S.workflowSteps = JSON.parse(JSON.stringify(preset.steps));
  S.workflowOpen = true;

  var panel = document.getElementById('workflow-panel');
  if (panel) panel.style.display = 'block';

  var btn = document.getElementById('wf-toggle-btn');
  if (btn) btn.classList.add('active');

  renderWorkflowPanel();
  closeFullAutomationModal();

  if (andRun) {
    setTimeout(function() { runWorkflow(); }, 150);
  } else {
    alert('Сценарий «' + preset.title + '» загружен в конструктор. Проверьте параметры и нажмите «▶ Запустить».');
  }
}

// Сохранить текущую цепочку шагов как свой сценарий
function saveCurrentWorkflowAsPreset() {
  initWorkflowState();
  if (!S.workflowSteps.length) {
    alert('Конструктор пуст. Добавьте шаги перед сохранением.');
    return;
  }
  var inp = document.getElementById('wf-save-name-input');
  var name = (inp && inp.value.trim()) ? inp.value.trim() : ('Сценарий ' + new Date().toLocaleDateString('ru'));

  var saved = [];
  try { saved = JSON.parse(localStorage.getItem('stockeasy_custom_scenarios') || '[]'); } catch(e) {}

  saved.push({
    name: name,
    date: new Date().toLocaleString('ru', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' }),
    steps: JSON.parse(JSON.stringify(S.workflowSteps))
  });

  try {
    localStorage.setItem('stockeasy_custom_scenarios', JSON.stringify(saved));
  } catch(e) {}

  var body = document.getElementById('wf-modal-body');
  if (body) body.innerHTML = renderFullAutomationModalBody();
  alert('Сценарий «' + name + '» успешно сохранён!');
}

// Загрузить пользовательский сценарий
function loadCustomWorkflow(idx) {
  var saved = [];
  try { saved = JSON.parse(localStorage.getItem('stockeasy_custom_scenarios') || '[]'); } catch(e) {}
  if (!saved[idx]) return;

  initWorkflowState();
  S.workflowSteps = JSON.parse(JSON.stringify(saved[idx].steps || []));
  S.workflowOpen = true;

  var panel = document.getElementById('workflow-panel');
  if (panel) panel.style.display = 'block';

  var btn = document.getElementById('wf-toggle-btn');
  if (btn) btn.classList.add('active');

  renderWorkflowPanel();
  closeFullAutomationModal();
  alert('Пользовательский сценарий «' + saved[idx].name + '» загружен в конструктор.');
}

// Удалить пользовательский сценарий
async function deleteCustomWorkflow(idx) {
  if (!await confirmAction('Удалить этот сохранённый сценарий?')) return;
  var saved = [];
  try { saved = JSON.parse(localStorage.getItem('stockeasy_custom_scenarios') || '[]'); } catch(e) {}
  saved.splice(idx, 1);
  try { localStorage.setItem('stockeasy_custom_scenarios', JSON.stringify(saved)); } catch(e) {}

  var body = document.getElementById('wf-modal-body');
  if (body) body.innerHTML = renderFullAutomationModalBody();
}



function reserveMaterials(btn, materials) {
  var sel = document.getElementById('ai-task-select');
  var taskId = (sel && sel.value) ? sel.value : (S.aiSelectedTaskId || S.cardId || null);
  if (!taskId) {
    alert('Пожалуйста, выберите заявку в поле поиска сверху для привязки и бронирования материалов.');
    var searchInp = document.getElementById('ai-task-search-input');
    if (searchInp) searchInp.focus();
    return;
  }
  var targetTask = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  var taskAddr = targetTask ? (targetTask.address || targetTask.region || '') : '';

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="stocky-spinner" style="margin-right:5px;"></span> Резервирование…';
  }

  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/reserve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
    body: JSON.stringify({ materials: materials })
  })
  .then(function(r){ return r.json(); })
  .then(function(res) {
    if (res && res.success) {
      var matCount = Object.keys(materials).length;
      var matList = Object.keys(materials).map(function(k){ return k + ' (' + materials[k] + ')'; }).join(', ');

      if (btn) {
        btn.disabled = true;
        btn.style.background = '#15803d';
        btn.style.color = '#ffffff';
        btn.style.borderColor = '#15803d';
        btn.style.opacity = '1';
        btn.innerHTML = '✅ Зарезервировано под заявку #' + escHtml(taskId);
      }

      var slot = btn ? btn.parentElement.querySelector('.mcalc-reserve-result-slot') : null;
      var successCard = `
        <div class="mcalc-success-box">
          <div style="font-weight:700; font-size:.9rem; display:flex; align-items:center; gap:6px; color:#15803d;">
            <span>✅ Материалы успешно забронированы!</span>
          </div>
          <div style="margin-top:6px; font-size:.82rem; line-height:1.45; color:#166534;">
            <div>📋 Заявка: <strong>#${escHtml(taskId)}</strong> ${taskAddr ? '— ' + escHtml(taskAddr) : ''}</div>
            <div>🏢 Склад: <strong>Центральный склад (Stockeasy)</strong></div>
            <div>📦 Забронировано: <strong>${matCount} наим.</strong> (${escHtml(matList)})</div>
            <div>⏱️ Время фиксации: <strong>${new Date().toLocaleTimeString('ru', {hour:'2-digit', minute:'2-digit'})}</strong></div>
          </div>
        </div>
      `;
      if (slot) {
        slot.innerHTML = successCard;
      }

      S.aiMessages = S.aiMessages || [];
      S.aiMessages.push({
        role: 'assistant',
        content: '✅ Спецификация материалов успешно забронирована на складе и привязана к заявке #' + taskId + (taskAddr ? ' (' + taskAddr + ')' : '') + '.',
        time: new Date().toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
      });
      renderAiMessages();
    } else {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '📋 Зарезервировать под заявку';
      }
      alert('Ошибка резервирования: ' + ((res && res.error) || 'не удалось сохранить'));
    }
  })
  .catch(function(err) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '📋 Зарезервировать под заявку';
    }
    alert('Ошибка соединения: ' + err.message);
  });
}


// ─── ФОТОКОНТРОЛЬ И АНАЛИЗ ПЛАНОВ БТИ (VISION) ──────────────────────────────
S.aiPendingImage = null;
S.aiPendingImageName = '';
S.aiCurrentScenario = null; // 'qc' | 'bti' | null

function triggerAiImageUpload() {
  var fileInp = document.getElementById('ai-file-input-chat');
  if (fileInp) fileInp.click();
}

function handleAiImageFileSelect(files, forcedScenario) {
  if (!files || !files.length) return;
  var file = files[0];
  if (!file.type || !file.type.startsWith('image/')) {
    alert('Пожалуйста, выберите файл изображения (JPG, PNG, WebP и т.д.)');
    return;
  }
  if (file.size > 15 * 1024 * 1024) {
    alert('Размер изображения превышает 15 МБ. Выберите файл меньшего размера.');
    return;
  }

  var reader = new FileReader();
  reader.onload = function(e) {
    S.aiPendingImage = e.target.result;
    S.aiPendingImageName = file.name || 'image.jpg';
    if (forcedScenario) {
      S.aiCurrentScenario = forcedScenario;
    } else if (!S.aiCurrentScenario) {
      S.aiCurrentScenario = 'qc';
    }
    renderAiImagePreview();
    updateAiToolChipsUI();
  };
  reader.readAsDataURL(file);
}

function renderAiImagePreview() {
  var box = document.getElementById('ai-image-preview-container');
  if (!box) return;
  if (!S.aiPendingImage) {
    box.style.display = 'none';
    box.innerHTML = '';
    return;
  }
  var scLabel = S.aiCurrentScenario === 'bti' ? '📐 Расчёт по плану БТИ' : '📷 Фото-контроль приёмки';
  box.style.display = 'flex';
  box.innerHTML = `
    <div class="ai-preview-thumb-box">
      <img src="${S.aiPendingImage}" class="ai-preview-thumb-img" alt="Превью">
    </div>
    <div class="ai-preview-meta">
      <div class="ai-preview-title">${escHtml(S.aiPendingImageName || 'Изображение')}</div>
      <div class="ai-preview-scenario-badge">${scLabel}</div>
    </div>
    <button type="button" class="ai-preview-close-btn" onclick="clearAiPendingImage()" title="Удалить фото">&times;</button>
  `;
}

function clearAiPendingImage() {
  S.aiPendingImage = null;
  S.aiPendingImageName = '';
  S.aiCurrentScenario = null;
  var inp = document.getElementById('ai-file-input-chat');
  if (inp) inp.value = '';
  renderAiImagePreview();
  updateAiToolChipsUI();
}

function selectAiScenario(scenario) {
  if (scenario === 'stock') {
    var input = document.getElementById('ai_text_input');
    if (input) input.value = 'Покажи свободные остатки материалов на Центральном складе и дефициты';
    sendAiMessage();
    return;
  }

  S.aiCurrentScenario = scenario;
  updateAiToolChipsUI();

  var input = document.getElementById('ai_text_input');
  if (scenario === 'qc') {
    if (input && !input.value) input.placeholder = '📷 Прикрепите фото узла монтажа или нажмите Enter...';
    if (!S.aiPendingImage) triggerAiImageUpload();
  } else if (scenario === 'bti') {
    if (input && !input.value) input.placeholder = '📐 Прикрепите план БТИ или фото помещения для расчёта...';
    if (!S.aiPendingImage) triggerAiImageUpload();
  }
}

function updateAiToolChipsUI() {
  var chips = document.querySelectorAll('.ai-tool-chip');
  chips.forEach(function(c) {
    var isQc = c.textContent.indexOf('Фото-контроль') !== -1;
    var isBti = c.textContent.indexOf('плану БТИ') !== -1;
    if (isQc && S.aiCurrentScenario === 'qc') c.classList.add('active');
    else if (isBti && S.aiCurrentScenario === 'bti') c.classList.add('active');
    else c.classList.remove('active');
  });
}


// ─── РЕШЕНИЯ ПРОВЕРЯЮЩЕГО ВНУТРИ ЧАТА СО СТОКИ ──────────────────────────
window.submitTaskQcDecision = async function(taskId, decision) {
  if (!taskId) return;
  var r = String((S.user && S.user.role) || '').toLowerCase();
  var canReview = ['admin', 'director', 'manager', 'to_engineer', 'controller'].includes(r);
  if (!canReview) {
    return alert('У вас нет прав проверяющего (требуется роль инженера технадзора, менеджера или руководства).');
  }

  var decisionLabels = {
    'accepted': 'Принято без замечаний',
    'accepted_notes': 'Принято с замечаниями',
    'rejected': 'Отклонено на доработку'
  };

  function executeSave(notes) {
    var payload = {
      qcDecision: decision,
      qcNotes: notes || '',
      qcDecidedBy: S.user ? (S.user.full_name || S.user.username) : 'Куратор',
      qcDecidedAt: new Date().toISOString()
    };

    if (decision === 'accepted') {
      payload.photoReportAccepted = true;
      payload.priemka = 'Принято (фото)';
    } else if (decision === 'accepted_notes') {
      payload.photoReportAccepted = true;
      payload.priemka = 'Принято с замеч. (' + (notes ? notes.slice(0, 30) : 'гарантия') + ')';
    } else if (decision === 'rejected') {
      payload.photoReportAccepted = false;
      payload.priemka = 'На доработке (' + (notes ? notes.slice(0, 30) : 'дефекты') + ')';
    }

    api('/tasks/' + encodeURIComponent(taskId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function() {
      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
      if (t) {
        t.priemka = payload.priemka;
        if (!t.rawData) t.rawData = {};
        t.rawData.photoReportAccepted = payload.photoReportAccepted;
        t.rawData.qcDecision = decision;
        t.rawData.qcNotes = notes;
      }
      var toastType = decision === 'accepted' ? 'success' : (decision === 'accepted_notes' ? 'info' : 'error');
      if (typeof showToast === 'function') {
        showToast('✓ Вердикт по объекту #' + taskId + ' зафиксирован: ' + decisionLabels[decision], toastType);
      } else {
        alert('Вердикт по объекту #' + taskId + ' зафиксирован: ' + decisionLabels[decision]);
      }
    }).catch(function(err) {
      alert('Ошибка сохранения вердикта: ' + err.message);
    });
  }

  if (decision === 'accepted') {
    if (!await confirmAction('Утвердить приемку монтажа по объекту #' + taskId + ' без замечаний?')) return;
    executeSave('');
  } else if (decision === 'accepted_notes') {
    var inputNotes = prompt('Укажите замечания / гарантийные недочеты для устранения:');
    if (inputNotes === null) return;
    executeSave(inputNotes.trim());
  } else if (decision === 'rejected') {
    var reason = prompt('Укажите причину отклонения на доработку:');
    if (reason === null) return;
    if (!reason.trim()) return alert('Для отклонения на доработку укажите причину.');
    executeSave(reason.trim());
  }
};
