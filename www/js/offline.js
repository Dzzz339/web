function getOfflineDB() {
  if (_offlineDbPromise) return _offlineDbPromise;
  _offlineDbPromise = new Promise(function(resolve) {
    if (typeof window === 'undefined' || !window.indexedDB) {
      console.warn('[OfflineDB] IndexedDB not available');
      return resolve(null);
    }
    var req = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);
    req.onupgradeneeded = function(e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache');
      }
      if (!db.objectStoreNames.contains('outbox')) {
        db.createObjectStore('outbox', { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = function(e) {
      resolve(e.target.result);
    };
    req.onerror = function(err) {
      console.error('[OfflineDB] Open error:', err);
      resolve(null);
    };
  });
  return _offlineDbPromise;
}

function idbGet(key) {
  return getOfflineDB().then(function(db) {
    if (!db) return null;
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('cache', 'readonly');
        var store = tx.objectStore('cache');
        var req = store.get(key);
        req.onsuccess = function() { resolve(req.result !== undefined ? req.result : null); };
        req.onerror = function() { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
  });
}

function idbSet(key, val) {
  return getOfflineDB().then(function(db) {
    if (!db) return false;
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('cache', 'readwrite');
        var store = tx.objectStore('cache');
        store.put(val, key);
        tx.oncomplete = function() { resolve(true); };
        tx.onerror = function() { resolve(false); };
      } catch (e) {
        resolve(false);
      }
    });
  });
}

function idbAddOutbox(item) {
  return getOfflineDB().then(function(db) {
    if (!db) return null;
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('outbox', 'readwrite');
        var store = tx.objectStore('outbox');
        var req = store.add(item);
        req.onsuccess = function() {
          refreshOutboxCount();
          resolve(req.result);
        };
        req.onerror = function() { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
  });
}

function idbUpdateOutbox(item) {
  return getOfflineDB().then(function(db) {
    if (!db) return false;
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('outbox', 'readwrite');
        var store = tx.objectStore('outbox');
        store.put(item);
        tx.oncomplete = function() {
          refreshOutboxCount();
          resolve(true);
        };
        tx.onerror = function() { resolve(false); };
      } catch (e) {
        resolve(false);
      }
    });
  });
}

function idbGetOutbox() {
  return getOfflineDB().then(function(db) {
    if (!db) return [];
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('outbox', 'readonly');
        var store = tx.objectStore('outbox');
        var req = store.getAll();
        req.onsuccess = function() { resolve(req.result || []); };
        req.onerror = function() { resolve([]); };
      } catch (e) {
        resolve([]);
      }
    });
  });
}

function idbRemoveOutbox(id) {
  return getOfflineDB().then(function(db) {
    if (!db) return false;
    return new Promise(function(resolve) {
      try {
        var tx = db.transaction('outbox', 'readwrite');
        var store = tx.objectStore('outbox');
        store.delete(id);
        tx.oncomplete = function() {
          refreshOutboxCount();
          resolve(true);
        };
        tx.onerror = function() { resolve(false); };
      } catch (e) {
        resolve(false);
      }
    });
  });
}

function refreshOutboxCount() {
  return idbGetOutbox().then(function(items) {
    S.outboxCount = items ? items.length : 0;
    updateNetworkStatusUI();
    return S.outboxCount;
  });
}


function updateNetworkStatusUI() {
  var pill = document.getElementById('network-status-pill');
  var dot = document.getElementById('network-status-dot');
  var txt = document.getElementById('network-status-text');
  var banner = document.getElementById('offline-banner');
  var bannerText = document.getElementById('offline-banner-text');
  var outboxBadge = document.getElementById('outbox-badge');
  var compact = window.matchMedia('(max-width: 768px)').matches || document.body.classList.contains('is-native-phone') || document.body.classList.contains('in-phone-frame');

  if (pill && dot && txt) {
    if (S.token) {
      pill.style.display = 'inline-flex';
    } else {
      pill.style.display = 'none';
    }

    if (S.syncing) {
      pill.style.background = 'rgba(59,130,246,0.15)';
      pill.style.color = '#2563eb';
      dot.style.background = '#3b82f6';
      txt.textContent = 'Синхронизация...';
    } else if (!S.isOnline) {
      pill.style.background = 'rgba(239,68,68,0.15)';
      pill.style.color = '#dc2626';
      dot.style.background = '#ef4444';
      txt.textContent = 'Оффлайн' + (S.outboxCount > 0 ? ' (' + S.outboxCount + ')' : '');
    } else if (S.outboxCount > 0) {
      pill.style.background = 'rgba(245,158,11,0.15)';
      pill.style.color = '#d97706';
      dot.style.background = '#f59e0b';
      txt.textContent = 'Очередь: ' + S.outboxCount;
    } else {
      pill.style.background = 'rgba(34,197,94,0.12)';
      pill.style.color = '#16a34a';
      dot.style.background = '#16a34a';
      txt.textContent = 'Онлайн';
    }
  }

  if (banner) {
    if (!S.isOnline && S.token) {
      banner.style.display = 'flex';
      if (bannerText) {
        bannerText.innerHTML = compact
          ? '<strong>Оффлайн</strong> — изменения сохранятся на устройстве'
          : '<strong>Автономный режим:</strong> Связь с сервером прервана. Вы можете продолжать работу — все действия сохраняются на устройстве и отправятся автоматически.';
      }
    } else if (S.outboxCount > 0 && S.token) {
      banner.style.display = 'flex';
      if (bannerText) {
        bannerText.innerHTML = compact
          ? '<strong>Очередь:</strong> ' + S.outboxCount + ' изменений ожидают синхронизации'
          : '<strong>В очереди отправки:</strong> Найдено ' + S.outboxCount + ' локальных изменений, ожидающих синхронизации с сервером.';
      }
    } else {
      banner.style.display = 'none';
    }
  }

  if (outboxBadge) {
    if (S.outboxCount > 0) {
      outboxBadge.style.display = 'inline-block';
      outboxBadge.textContent = S.outboxCount + ' в очереди';
    } else {
      outboxBadge.style.display = 'none';
    }
  }
}

function applyOptimisticMutation(url, method, body) {
  if (!body) body = {};
  if (typeof S !== 'undefined' && !Array.isArray(S.tasks)) S.tasks = [];

  // 1. Продвижение / откат шага ИД: /tasks/:id/advance, /tasks/:id/revert, /tasks/:id/step
  var advMatch = url.match(/^\/tasks\/([^\/]+)\/advance$/);
  var revMatch = url.match(/^\/tasks\/([^\/]+)\/revert$/);
  var stepMatch = url.match(/^\/tasks\/([^\/]+)\/step$/);
  if (advMatch || revMatch || stepMatch) {
    var taskId = decodeURIComponent(advMatch ? advMatch[1] : (revMatch ? revMatch[1] : stepMatch[1]));
    var isNext = !!advMatch || (stepMatch && body.action === 'next');
    var isRevert = !!revMatch || (stepMatch && body.action === 'revert');
    var task = S.tasks.find(function(t) { return String(t.id) === String(taskId); });
    if (task) {
      var ID_STEPS_LOCAL = [
        { num: 1, name: 'Монтаж начат', role: 'Менеджер', stage: 'В монтаже' },
        { num: 2, name: 'Объект готов', role: 'Менеджер', stage: 'Ждёт материалов' },
        { num: 3, name: 'Материалы переданы', role: 'Менеджер', stage: 'Закрытие СМР' },
        { num: 4, name: 'Взял закрытие СМР в работу', role: 'Проектировщик', stage: 'Проектирование' },
        { num: 5, name: 'ИД готова', role: 'Проектировщик', stage: 'Готова к отправке' },
        { num: 6, name: 'ИД отправлена Заказчику', role: 'Отдел отправки', stage: 'Ждёт приёмки' },
        { num: 7, name: 'Заказчик принял ИД', role: 'Отдел отправки', stage: 'К оплате' },
        { num: 8, name: 'Передано на оплату', role: 'Оплаты', stage: 'Ждёт оплаты' },
        { num: 9, name: 'Оплачено', role: 'Оплаты', stage: 'Завершена' }
      ];

      var curNum = Number(task.stageNum != null ? task.stageNum : 0);
      if (isNext) {
        var nextNum = Math.min(9, curNum + 1);
        task.stageNum = nextNum;
        var stObj = ID_STEPS_LOCAL.find(function(s){ return s.num === nextNum; });
        if (stObj) {
          task.stage = stObj.stage;
          task.current_step_name = stObj.name;
          task.responsible_role = stObj.role;
        }
        if (body.link) {
          if (curNum === 2) task.materialsLink = body.link;
          if (curNum === 4) task.idLink = body.link;
        }
        if (nextNum === 9) task.status = 'done';
      } else if (isRevert) {
        var prevNum = Math.max(0, curNum - 1);
        task.stageNum = prevNum;
        var stObj2 = ID_STEPS_LOCAL.find(function(s){ return s.num === prevNum; });
        if (stObj2) {
          task.stage = stObj2.stage;
          task.current_step_name = stObj2.name;
          task.responsible_role = stObj2.role;
        }
        task.status = 'progress';
      }

      if (body.remarks) {
        if (!Array.isArray(task.remarks_history)) task.remarks_history = [];
        task.remarks_history.unshift({
          id: 'temp_' + Date.now(),
          task_id: taskId,
          remark_text: body.remarks,
          author_name: (S.user && (S.user.fullName || S.user.username)) || 'Пользователь',
          resolved: false,
          created_at: new Date().toISOString()
        });
        task.has_unresolved_remarks = true;
        task.openRemarksCount = (task.openRemarksCount || 0) + 1;
      }
    }
  }

  // 2. Обновление полей заявки: PUT /tasks/:id
  var taskPutMatch = url.match(/^\/tasks\/([^\/]+)$/);
  if (taskPutMatch && method === 'PUT') {
    var tId = taskPutMatch[1];
    var tObj = S.tasks.find(function(t) { return String(t.id) === String(tId); });
    if (tObj) {
      Object.assign(tObj, body);
    }
  }

  // 3. Создание новой заявки: POST /tasks
  if (url === '/tasks' && method === 'POST') {
    var newTask = Object.assign({}, body, {
      id: body.id || ('Л-' + Date.now().toString().slice(-4)),
      _offlineCreated: true
    });
    S.tasks.unshift(newTask);
  }

  // 4. Добавление замечания: POST /tasks/:id/remarks
  var remMatch = url.match(/^\/tasks\/([^\/]+)\/remarks$/);
  if (remMatch && method === 'POST') {
    var remTaskId = remMatch[1];
    var remTask = S.tasks.find(function(t) { return String(t.id) === String(remTaskId); });
    if (remTask) {
      if (!Array.isArray(remTask.remarks_history)) remTask.remarks_history = [];
      remTask.remarks_history.unshift({
        id: 'temp_' + Date.now(),
        task_id: remTaskId,
        remark_text: body.text || body.remark_text || '',
        link: body.link || null,
        author_name: (S.user && (S.user.fullName || S.user.username)) || 'Пользователь',
        resolved: false,
        created_at: new Date().toISOString()
      });
      remTask.has_unresolved_remarks = true;
      remTask.openRemarksCount = (remTask.openRemarksCount || 0) + 1;
    }
  }

  // 5. Закрытие замечания: POST /tasks/:id/remarks/:remId/resolve или PUT
  var remResolveMatch = url.match(/^\/tasks\/([^\/]+)\/remarks\/([^\/]+)(?:\/resolve)?$/);
  if (remResolveMatch && (method === 'POST' || method === 'PUT')) {
    var rTaskId = remResolveMatch[1];
    var rRemId = remResolveMatch[2];
    var rTask = S.tasks.find(function(t) { return String(t.id) === String(rTaskId); });
    if (rTask) {
      if (Array.isArray(rTask.remarks_history)) {
        var remItem = rTask.remarks_history.find(function(r) { return String(r.id) === String(rRemId); });
        if (remItem) {
          remItem.resolved = true;
          remItem.resolution = body.resolution || null;
          remItem.resolved_at = new Date().toISOString();
        }
      }
      rTask.openRemarksCount = Math.max(0, (rTask.openRemarksCount || 1) - 1);
      rTask.has_unresolved_remarks = rTask.openRemarksCount > 0;
    }
  }

  // 6. Контрагенты: POST /contractors
  if (url === '/contractors' && method === 'POST') {
    var newC = Object.assign({}, body, { id: 'temp_' + Date.now() });
    if (!Array.isArray(S.contractors)) S.contractors = [];
    S.contractors.push(newC);
    if (typeof idbSet === 'function') idbSet('contractors', S.contractors);
  }

  var asyncUpdates = [];

  // 7. Кабельный журнал: PUT /ports/:id
  var portMatch = url.match(/^\/ports\/([^\/]+)$/);
  if (portMatch && method === 'PUT' && typeof idbGet === 'function' && typeof idbSet === 'function') {
    var portId = portMatch[1];
    var cardKey = (typeof S !== 'undefined' && S.cardId) ? String(S.cardId) : null;
    if (cardKey) {
      var portsCacheKey = 'tasks/' + cardKey + '/ports';
      asyncUpdates.push(
        Promise.resolve(idbGet(portsCacheKey)).then(function(ports) {
          if (!Array.isArray(ports)) return;
          var changed = false;
          var next = ports.map(function(p) {
            if (String(p.id) !== String(portId)) return p;
            changed = true;
            var updated = Object.assign({}, p);
            if ('notes' in body) updated.notes = body.notes;
            if ('cableLength' in body) updated.cable_length = body.cableLength;
            if ('cable_length' in body) updated.cable_length = body.cable_length;
            if ('testResult' in body) updated.test_result = body.testResult;
            if ('test_result' in body) updated.test_result = body.test_result;
            if ('cabinet' in body) updated.cabinet = body.cabinet;
            if ('unit' in body) updated.unit = body.unit;
            if ('patch_panel' in body) updated.patch_panel = body.patch_panel;
            if ('pp_port' in body) updated.pp_port = body.pp_port;
            if ('marking' in body) updated.marking = body.marking;
            if ('cable_type' in body) updated.cable_type = body.cable_type;
            if ('floor' in body) updated.floor = body.floor;
            if ('room' in body) updated.room = body.room;
            if ('outlet' in body) updated.outlet = body.outlet;
            return updated;
          });
          if (changed) return idbSet(portsCacheKey, next);
        }).catch(function() {})
      );
    }
  }

  // 8. Факт ТМЦ: POST /tasks/:id/materials/save-fact
  var matFactMatch = url.match(/^\/tasks\/([^\/]+)\/materials\/save-fact$/);
  if (matFactMatch && method === 'POST' && Array.isArray(body.items) && typeof idbGet === 'function' && typeof idbSet === 'function') {
    var mTaskId;
    try { mTaskId = decodeURIComponent(matFactMatch[1]); } catch (e) { mTaskId = matFactMatch[1]; }
    var matsCacheKey = 'tasks/' + mTaskId + '/materials';
    asyncUpdates.push(
      Promise.resolve(idbGet(matsCacheKey)).then(function(materials) {
        if (!Array.isArray(materials)) return;
        var incoming = body.items;
        var nextMats = materials.map(function(m) {
          var hit = incoming.find(function(it) {
            return (it.id != null && String(it.id) === String(m.id)) ||
                   (it.material_id != null && String(it.material_id) === String(m.material_id));
          });
          if (!hit) return m;
          var copy = Object.assign({}, m);
          if ('fact_qty' in hit) copy.fact_qty = hit.fact_qty;
          if ('price' in hit) copy.price = hit.price;
          if ('total_price' in hit) copy.total_price = hit.total_price;
          if ('note' in hit) copy.note = hit.note;
          if ('supplier' in hit) copy.supplier = hit.supplier;
          return copy;
        });
        return idbSet(matsCacheKey, nextMats);
      }).catch(function() {})
    );
  }

  // 9. Сообщения чата (заявка / общий мессенджер): POST /chats/:roomId/messages
  var chatMsgMatch = url.match(/^\/chats\/([^\/]+)\/messages$/);
  if (chatMsgMatch && method === 'POST') {
    var cRoomId;
    try { cRoomId = decodeURIComponent(chatMsgMatch[1]); } catch (e) { cRoomId = chatMsgMatch[1]; }
    var curUser = (typeof S !== 'undefined' && S.user) ? S.user : null;
    var cUid = curUser ? (curUser.id || curUser.username || null) : null;
    var cUname = curUser ? (curUser.fullName || curUser.full_name || curUser.username || 'Вы') : 'Вы';
    var optText = (body && (body.text || body.message_text)) ? String(body.text || body.message_text) : '';
    var optMsg = {
      id: 'temp_msg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      room_id: cRoomId,
      sender_id: cUid,
      sender_name: cUname,
      full_name: cUname,
      username: curUser ? (curUser.username || '') : '',
      role: curUser ? (curUser.role || '') : '',
      text: optText,
      message_text: optText,
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      created_at: new Date().toISOString(),
      _offlinePending: true
    };
    if (typeof S !== 'undefined' && S.taskChatRoom && String(S.taskChatRoom.id) === String(cRoomId)) {
      if (!Array.isArray(S.taskChatMessages)) S.taskChatMessages = [];
      S.taskChatMessages.push(optMsg);
      if (typeof window !== 'undefined' && typeof window.renderTaskChatMessages === 'function') {
        window.renderTaskChatMessages(S.taskChatRoom.task_id || S.cardId);
      }
      if (typeof window !== 'undefined' && typeof window.scrollTaskChatToBottom === 'function') {
        window.scrollTaskChatToBottom();
      }
    }
    if (typeof S !== 'undefined' && String(S.activeRoomId) === String(cRoomId)) {
      if (!Array.isArray(S.chatMessages)) S.chatMessages = [];
      S.chatMessages.push(optMsg);
      if (typeof window !== 'undefined' && typeof window.renderChatMessages === 'function') {
        window.renderChatMessages();
      }
      if (typeof window !== 'undefined' && typeof window.scrollChatToBottom === 'function') {
        window.scrollChatToBottom();
      }
    }
    if (typeof idbGet === 'function' && typeof idbSet === 'function') {
      var chatCacheKey = 'chats/' + cRoomId + '/messages';
      asyncUpdates.push(
        Promise.resolve(idbGet(chatCacheKey)).then(function(list) {
          var nextList = Array.isArray(list) ? list.slice() : [];
          nextList.push(optMsg);
          return idbSet(chatCacheKey, nextList);
        }).catch(function() {})
      );
      if (typeof S !== 'undefined' && S.taskChatRoom && String(S.taskChatRoom.id) === String(cRoomId) && S.taskChatRoom.task_id) {
        var taskChatKey = 'chats/task/' + S.taskChatRoom.task_id;
        asyncUpdates.push(
          Promise.resolve(idbGet(taskChatKey)).then(function(cached) {
            if (cached && Array.isArray(cached.messages)) {
              var nextCached = Object.assign({}, cached, { messages: cached.messages.concat([optMsg]) });
              return idbSet(taskChatKey, nextCached);
            }
          }).catch(function() {})
        );
      }
    }
  }

  return asyncUpdates.length ? Promise.all(asyncUpdates) : Promise.resolve();
}

function handleOfflineMutation(url, method, opts) {
  var parsedBody = null;
  if (opts && opts.body) {
    try {
      parsedBody = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
    } catch(e) {
      parsedBody = opts.body;
    }
  }

  var outboxItem = {
    url: url,
    method: method || 'POST',
    body: (opts && typeof opts.body === 'string') ? opts.body : JSON.stringify(parsedBody),
    createdAt: Date.now()
  };

  var isInlineMutation = /^\/ports\/|^\/tasks\/[^\/]+\/materials\/save-fact$|^\/chats\/[^\/]+\/messages$/.test(url);

  return idbAddOutbox(outboxItem).then(function() {
    return applyOptimisticMutation(url, method, parsedBody);
  }).then(function() {
    if (typeof idbSet === 'function' && typeof S !== 'undefined') idbSet('tasks', S.tasks);
    if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
    if (!isInlineMutation && typeof renderApp === 'function') renderApp();
    if (typeof showToast === 'function') {
      showToast('💾 Действие сохранено локально (в очереди: ' + S.outboxCount + ')', 'warning');
    }
    return { ok: true, success: true, offline: true, message: 'Saved offline' };
  });
}

function syncOutbox(options) {
  options = options || {};
  if (S.syncing) return Promise.resolve();

  return idbGetOutbox().then(function(items) {
    if (!items || items.length === 0) {
      S.outboxCount = 0;
      updateNetworkStatusUI();
      return;
    }

    S.syncing = true;
    updateNetworkStatusUI();
    var rejectedCount = 0;

    function finishSync() {
      return idbGetOutbox().then(function(remaining) {
        S.syncing = false;
        S.isOnline = true;
        S.outboxCount = remaining.length;
        updateNetworkStatusUI();
        if (remaining.length === 0) {
          showToast('✅ Все данные синхронизированы с сервером!', 'success');
          return fetchFreshServerData();
        }
        if (rejectedCount > 0) {
          showToast('Изменение сохранено локально, но сервер его отклонил', 'error');
        }
      });
    }

    function saveSyncError(item, status, message) {
      item.status = status;
      item.lastError = message;
      return idbUpdateOutbox(item);
    }

    function processNext(idx) {
      if (idx >= items.length) return finishSync();

      var item = items[idx];
      if (item.status === 'rejected' && !options.manual) {
        return processNext(idx + 1);
      }

      var headers = {
        'Authorization': 'Bearer ' + S.token,
        'Content-Type': 'application/json'
      };

      var fetchOpts = {
        method: item.method,
        headers: headers
      };
      if (item.method !== 'GET' && item.method !== 'HEAD' && item.body !== null && item.body !== undefined && item.body !== 'null') {
        fetchOpts.body = item.body;
      }

      return fetch('/api' + item.url, fetchOpts).then(function(res) {
        if (res.ok) {
          return idbRemoveOutbox(item.id).then(function() {
            return processNext(idx + 1);
          });
        }
        if (res.status >= 400 && res.status < 500) {
          rejectedCount++;
          return saveSyncError(item, 'rejected', 'HTTP ' + res.status + ': сервер отклонил изменение').then(function() {
            return processNext(idx + 1);
          });
        }

        console.warn('[Sync] Server responded with status:', res.status);
        return saveSyncError(item, 'pending', 'HTTP ' + res.status + ': временная ошибка сервера').then(function() {
          S.syncing = false;
          refreshOutboxCount();
        });
      }, function(err) {
        console.warn('[Sync] Network error during sync:', err);
        return saveSyncError(item, 'pending', 'Ошибка сети: ' + err.message).then(function() {
          S.syncing = false;
          S.isOnline = false;
          refreshOutboxCount();
        });
      });
    }

    return processNext(0);
  });
}

var _connectivityProbePromise = null;

function isServerReachableHttpStatus(status) {
  var code = Number(status) || 0;
  return code >= 200 && code < 500;
}

function fetchWithTimeout(url, headers, timeoutMs) {
  var controller = (typeof AbortController === 'function') ? new AbortController() : null;
  var timer = null;
  var fetchOpts = { method: 'GET', cache: 'no-store' };
  if (headers) fetchOpts.headers = headers;
  if (controller) {
    fetchOpts.signal = controller.signal;
    timer = setTimeout(function() {
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
  }
  return fetch(url, fetchOpts).then(function(r) {
    if (timer) clearTimeout(timer);
    return r;
  }, function(err) {
    if (timer) clearTimeout(timer);
    throw err;
  });
}

function checkServerConnectivity(opts) {
  opts = opts || {};
  if (_connectivityProbePromise && !opts.force) {
    return _connectivityProbePromise;
  }

  var timeoutMs = opts.timeoutMs || 6000;
  var hasToken = Boolean(typeof S !== 'undefined' && S.token);
  var paths = hasToken ? ['/api/profile', '/api/stats'] : ['/api/stats'];
  var headers = hasToken ? { 'Authorization': 'Bearer ' + S.token } : null;
  var lastStatus = 0;
  var lastErr = null;

  function finishOnline(status, ok) {
    var wasOffline = Boolean(typeof S !== 'undefined' && S.isOnline === false);
    if (typeof S !== 'undefined') S.isOnline = true;
    if (typeof window !== 'undefined') window._apiLastSuccessAt = Date.now();
    if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
    if (status === 401 && opts.triggerReauth && typeof showReauthModal === 'function') {
      showReauthModal();
    }
    if (wasOffline && opts.notifyOnRecover && typeof showToast === 'function' && status !== 401) {
      showToast('🟢 Связь с сервером восстановлена!', 'success');
    }
    if (opts.sync && ok && typeof S !== 'undefined' && S.outboxCount > 0) {
      syncOutbox({ manual: !opts.silent });
    }
    if (wasOffline && opts.refreshOnRecover && ok && status !== 401) {
      _runFetchFreshServerData();
    }
    return { online: true, status: status, authExpired: status === 401, recovered: wasOffline };
  }

  function probeAt(idx) {
    if (idx >= paths.length) {
      if (typeof S !== 'undefined') S.isOnline = false;
      if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
      var reason = 'нет ответа от сервера';
      if (lastStatus >= 500) reason = 'HTTP ' + lastStatus;
      else if (lastErr && lastErr.name === 'AbortError') reason = 'таймаут';
      return { online: false, status: lastStatus || 0, reason: reason };
    }

    return fetchWithTimeout(paths[idx], headers, timeoutMs).then(function(r) {
      lastStatus = r && r.status ? Number(r.status) : 0;
      if (isServerReachableHttpStatus(lastStatus)) {
        return finishOnline(lastStatus, Boolean(r.ok));
      }
      return probeAt(idx + 1);
    }).catch(function(err) {
      lastErr = err;
      return probeAt(idx + 1);
    });
  }

  var p = probeAt(0).then(function(res) {
    if (_connectivityProbePromise === p) _connectivityProbePromise = null;
    return res;
  }, function(err) {
    if (_connectivityProbePromise === p) _connectivityProbePromise = null;
    throw err;
  });
  _connectivityProbePromise = p;
  return p;
}

function manualSync() {
  if (S.syncing) return Promise.resolve();
  showToast('🔄 Проверка связи с сервером...', 'info');
  return checkServerConnectivity({ silent: false, sync: false, triggerReauth: true, force: true }).then(function(res) {
    if (res && res.online) {
      if (res.authExpired) return res;
      if (S.outboxCount > 0) {
        return syncOutbox({ manual: true });
      }
      return _runFetchFreshServerData().then(function() {
        showToast('🟢 Связь с сервером активна', 'success');
        return res;
      });
    }
    var reasonText = (res && res.reason) ? (' (' + res.reason + ')') : '';
    showToast('❌ Сервер недоступен' + reasonText + '. Изменения сохраняются локально.', 'warning');
    return res;
  });
}

function _runFetchFreshServerData() {
  if (!S.token || !S.isOnline) return Promise.resolve();
  var isWorker = S.user && (S.user.role === 'worker' || S.user.role === 'installer');
  var requests = [
    api('/stats').catch(function(){ return {}; }),
    api('/tasks').catch(function(){ return []; }),
    api('/chains').catch(function(){ return []; }),
    api('/import-info').catch(function(){ return null; }),
    api('/marches').catch(function(){ return []; })
  ];
  if (!isWorker) {
    requests.push(api('/contracts').catch(function(){ return []; }));
    requests.push(api('/contractors').catch(function(){ return []; }));
  }
  if (S.user && (S.user.role === 'admin' || S.user.role === 'director')) {
    requests.push(api('/users').catch(function(){ return []; }));
  }
  return Promise.all(requests).then(function(res) {
    if (res[0] && !res[0].error) S.stats = res[0];
    if (Array.isArray(res[1])) S.tasks = res[1];
    if (Array.isArray(res[2])) S.chains = res[2];
    if (res[3] && !res[3].error) S.importInfo = res[3];
    if (Array.isArray(res[4])) S.marches = res[4];
    var offset = 5;
    if (!isWorker) {
      if (res[offset] && res[offset].contracts) S.contracts = res[offset].contracts;
      else if (Array.isArray(res[offset])) S.contracts = res[offset];
      offset++;
      if (Array.isArray(res[offset])) S.contractors = res[offset];
      offset++;
    }
    if (S.user && (S.user.role === 'admin' || S.user.role === 'director')) {
      if (Array.isArray(res[offset])) S.users = res[offset];
    }
    renderApp();
  }).catch(function(e) {
    console.warn('[fetchFreshServerData] error:', e);
  });
}

function fetchFreshServerData() {
  if (!S.token) return Promise.resolve();
  if (!S.isOnline) {
    return checkServerConnectivity({ silent: true, sync: true }).then(function(res) {
      if (res && res.online && !res.authExpired && S.isOnline) {
        return _runFetchFreshServerData();
      }
    });
  }
  return _runFetchFreshServerData();
}

function setupOfflineListeners() {
  if (window._offlineListenersSetup) return;
  window._offlineListenersSetup = true;

  window.addEventListener('online', function() {
    var wasOffline = !S.isOnline;
    checkServerConnectivity({ silent: false, sync: true, force: true }).then(function(res) {
      if (res && res.online) {
        if (wasOffline) {
          showToast('🟢 Связь с сервером восстановлена!', 'success');
          if (!res.authExpired) _runFetchFreshServerData();
        }
      } else {
        console.warn('Browser online event fired, but server is still unreachable:', res && res.reason);
      }
    });
  });

  window.addEventListener('offline', function() {
    S.isOnline = false;
    updateNetworkStatusUI();
    showToast('🟡 Переход в автономный режим (оффлайн)', 'warning');
  });

  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible' && S.token && (!S.isOnline || S.outboxCount > 0)) {
        checkServerConnectivity({ silent: true, sync: true, notifyOnRecover: true, refreshOnRecover: true });
      }
    });
  }

  window.addEventListener('focus', function() {
    if (S.token && (!S.isOnline || S.outboxCount > 0)) {
      checkServerConnectivity({ silent: true, sync: true, notifyOnRecover: true, refreshOnRecover: true });
    }
  });

  setInterval(function() {
    if (!S.token) return;
    if (!S.isOnline || S.outboxCount > 0) {
      checkServerConnectivity({ silent: true, sync: true, notifyOnRecover: true, refreshOnRecover: true });
    }
  }, 8000);

  if (S.token && !S.isOnline) {
    setTimeout(function() {
      if (S.token && !S.isOnline) {
        checkServerConnectivity({ silent: true, sync: true, refreshOnRecover: true });
      }
    }, 1500);
  }

  refreshOutboxCount();
}

if (typeof window !== 'undefined') {
  window._offlineSyncOutbox = syncOutbox;
  window.idbGetOutbox = idbGetOutbox;
  window.handleOfflineMutation = handleOfflineMutation;
  window.applyOptimisticMutation = applyOptimisticMutation;
  window.checkServerConnectivity = checkServerConnectivity;
  window.isServerReachableHttpStatus = isServerReachableHttpStatus;
}

// ─── API ──────────────────────────────────────────────────────────────────────