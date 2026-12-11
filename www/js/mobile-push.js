// www/js/mobile-push.js — Локальные и push-уведомления для заявок, чата и отгрузок
(function(global) {
  'use strict';

  var ENABLED_KEY = 'stockeasy_push_enabled';
  var SEEN_IDS_KEY = 'stockeasy_push_seen_ids';
  var FCM_TOKEN_KEY = 'stockeasy_fcm_token';
  var MAX_SEEN_IDS = 200;

  var _initialized = false;
  var _channelsCreated = false;
  var _listenersBound = false;

  function safeGetStorage(key) {
    try {
      return global.localStorage ? global.localStorage.getItem(key) : null;
    } catch (e) {
      return null;
    }
  }

  function safeSetStorage(key, val) {
    try {
      if (global.localStorage) global.localStorage.setItem(key, val);
    } catch (e) {}
  }

  function isNativeCapacitor() {
    return Boolean(
      global.Capacitor &&
      typeof global.Capacitor.isNativePlatform === 'function' &&
      global.Capacitor.isNativePlatform()
    );
  }

  function getPlugins() {
    return (global.Capacitor && global.Capacitor.Plugins) ? global.Capacitor.Plugins : {};
  }

  function extractTaskId(notif) {
    if (!notif) return null;
    if (notif.task_id || notif.taskId) return String(notif.task_id || notif.taskId);
    var link = String(notif.link || notif.url || '');
    var m = link.match(/(?:^|[#\/?])card[\/=]([^&#/?]+)/i) || link.match(/taskId=([^&#]+)/i);
    if (m && m[1]) {
      try {
        return decodeURIComponent(m[1]);
      } catch (e) {
        return m[1];
      }
    }
    return null;
  }

  function classifyNotification(notif) {
    var src = notif || {};
    var haystack = [
      src.type || '',
      src.category || '',
      src.title || '',
      src.message || '',
      src.body || '',
      src.link || '',
      src.url || ''
    ].join(' ').toLowerCase();

    var category = 'general';
    var channelId = 'stockeasy_tasks';
    var defaultTitle = 'Stockeasy';

    if (/chat|сообщен|comment|коммент|чат/.test(haystack)) {
      category = 'chat';
      channelId = 'stockeasy_chat';
      defaultTitle = 'Новое сообщение в чате';
    } else if (/ship|отгруз|waybill|ттн|delivery/.test(haystack)) {
      category = 'shipment';
      channelId = 'stockeasy_shipments';
      defaultTitle = 'Обновление по отгрузке';
    } else if (/task|заявк|status|статус|remark|замечан|smr|see_task|assign|назнач/.test(haystack)) {
      category = 'task';
      channelId = 'stockeasy_tasks';
      defaultTitle = 'Обновление по заявке';
    }

    var title = String(src.title || '').trim() || defaultTitle;
    var body = String(src.message || src.body || '').trim();
    return {
      category: category,
      channelId: channelId,
      title: title,
      body: body,
      taskId: extractTaskId(src)
    };
  }

  function extractNewNotifications(list, seenIds, isFirstSync) {
    var items = Array.isArray(list) ? list : [];
    var allIds = [];
    var seenOrderSet = Object.create(null);

    function pushUnique(target, set, idStr) {
      if (!idStr || set[idStr]) return;
      set[idStr] = true;
      target.push(idStr);
    }

    var existingSet = Object.create(null);
    var mergedIds = [];
    if (Array.isArray(seenIds)) {
      for (var i = 0; i < seenIds.length; i++) {
        pushUnique(mergedIds, existingSet, String(seenIds[i]));
      }
    }

    for (var j = 0; j < items.length; j++) {
      var item = items[j];
      if (!item || item.id === undefined || item.id === null) continue;
      pushUnique(allIds, seenOrderSet, String(item.id));
    }

    if (isFirstSync) {
      return {
        toNotify: [],
        nextSeenIds: allIds.slice(-MAX_SEEN_IDS)
      };
    }

    var toNotify = [];
    for (var k = 0; k < items.length; k++) {
      var n = items[k];
      if (!n || n.id === undefined || n.id === null) continue;
      var idStr = String(n.id);
      if (!n.is_read && !existingSet[idStr]) {
        toNotify.push(n);
      }
      pushUnique(mergedIds, existingSet, idStr);
    }

    return {
      toNotify: toNotify,
      nextSeenIds: mergedIds.slice(-MAX_SEEN_IDS)
    };
  }

  function isEnabled() {
    return safeGetStorage(ENABLED_KEY) !== 'false';
  }

  function syncFcmTokenWithServer(token) {
    var tok = token || safeGetStorage(FCM_TOKEN_KEY);
    var state = global.S || (typeof S !== 'undefined' ? S : null);
    var apiFn = typeof global.api === 'function' ? global.api : (typeof api === 'function' ? api : null);
    if (!tok || !isEnabled() || !state || !state.token || !apiFn) {
      return Promise.resolve(false);
    }
    try {
      return Promise.resolve(apiFn('/push/register', {
        method: 'POST',
        body: JSON.stringify({
          token: tok,
          platform: 'android',
          appVersion: global.APP_VERSION || '1.4.0'
        })
      })).then(function() {
        return true;
      }).catch(function() {
        return false;
      });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function unregisterFcmToken() {
    var tok = safeGetStorage(FCM_TOKEN_KEY);
    var state = global.S || (typeof S !== 'undefined' ? S : null);
    var apiFn = typeof global.api === 'function' ? global.api : (typeof api === 'function' ? api : null);
    if (!tok || !state || !state.token || !apiFn) {
      return Promise.resolve(false);
    }
    try {
      return Promise.resolve(apiFn('/push/register', {
        method: 'DELETE',
        body: JSON.stringify({ token: tok })
      })).then(function() {
        return true;
      }).catch(function() {
        return false;
      });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function setEnabled(flag) {
    var enabled = Boolean(flag);
    safeSetStorage(ENABLED_KEY, enabled ? 'true' : 'false');
    if (enabled) {
      ensureLocalPermission();
      syncFcmTokenWithServer();
    } else {
      unregisterFcmToken();
    }
    return enabled;
  }

  function ensureChannels() {
    if (_channelsCreated) return Promise.resolve();
    var plugins = getPlugins();
    var local = plugins.LocalNotifications;
    if (!local || typeof local.createChannel !== 'function') {
      return Promise.resolve();
    }
    _channelsCreated = true;
    var channels = [
      { id: 'stockeasy_tasks', name: 'Заявки и статусы', description: 'Новые заявки, назначения и изменения статусов', importance: 4, vibration: true },
      { id: 'stockeasy_chat', name: 'Сообщения чата', description: 'Входящие сообщения и файлы в чатах', importance: 4, vibration: true },
      { id: 'stockeasy_shipments', name: 'Отгрузки ТМЦ', description: 'Обновления по поставкам и отгрузкам', importance: 4, vibration: true }
    ];
    return Promise.all(channels.map(function(ch) {
      return Promise.resolve(local.createChannel(ch)).catch(function() {});
    }));
  }

  function ensureLocalPermission() {
    var plugins = getPlugins();
    var local = plugins.LocalNotifications;
    if (local && typeof local.checkPermissions === 'function') {
      return Promise.resolve(local.checkPermissions()).then(function(perm) {
        if (perm && (perm.display === 'prompt' || perm.display === 'prompt-with-rationale') && typeof local.requestPermissions === 'function') {
          return local.requestPermissions();
        }
        return perm;
      }).catch(function() { return null; });
    }
    if (typeof global.Notification !== 'undefined' && global.Notification.permission === 'default' && typeof global.Notification.requestPermission === 'function') {
      try {
        return Promise.resolve(global.Notification.requestPermission()).catch(function() { return null; });
      } catch (e) {}
    }
    return Promise.resolve(null);
  }

  function navigateFromNotificationData(extra) {
    if (!extra) return;
    var navFn = typeof global.go === 'function' ? global.go : (typeof global.navigate === 'function' ? global.navigate : null);
    if (extra.taskId && typeof global.openCard === 'function') {
      global.openCard(extra.taskId);
      return;
    }
    if ((extra.category === 'chat' || extra.route === 'chat') && navFn) {
      navFn('chat');
      if (extra.roomId && typeof global.openChatRoom === 'function') {
        setTimeout(function() { global.openChatRoom(extra.roomId); }, 150);
      }
      return;
    }
    if (navFn) {
      navFn('tasks');
    }
  }

  function initOptionalFcm() {
    var plugins = getPlugins();
    var push = plugins.PushNotifications;
    if (!push || !isNativeCapacitor()) return;
    if (global.STOCKEASY_FCM_ENABLED !== true) return;
    try {
      if (typeof push.addListener === 'function') {
        push.addListener('registration', function(token) {
          if (token && token.value) {
            safeSetStorage(FCM_TOKEN_KEY, token.value);
            syncFcmTokenWithServer(token.value);
          }
        });
        push.addListener('registrationError', function(err) {
          console.warn('[PushNotifications] registrationError:', err);
        });
        push.addListener('pushNotificationReceived', function(notification) {
          if (!isEnabled()) return;
          var meta = classifyNotification(notification || {});
          notifyLocal({
            title: meta.title,
            body: meta.body || 'Новое событие',
            category: meta.category,
            taskId: meta.taskId,
            route: meta.category === 'chat' ? 'chat' : 'tasks'
          });
        });
        push.addListener('pushNotificationActionPerformed', function(action) {
          var data = action && action.notification && action.notification.data;
          navigateFromNotificationData(data);
        });
      }
      Promise.resolve(push.checkPermissions ? push.checkPermissions() : { receive: 'prompt' })
        .then(function(perm) {
          if (perm && perm.receive === 'granted') return perm;
          if (typeof push.requestPermissions === 'function') return push.requestPermissions();
          return perm;
        })
        .then(function(perm) {
          if (perm && perm.receive === 'granted' && typeof push.register === 'function') {
            push.register();
          }
        })
        .catch(function(err) {
          console.warn('[PushNotifications] FCM init skipped:', err);
        });
    } catch (e) {
      console.warn('[PushNotifications] FCM unavailable:', e);
    }
  }

  function init() {
    if (_initialized) return;
    _initialized = true;

    var plugins = getPlugins();
    var local = plugins.LocalNotifications;
    if (local) {
      ensureChannels();
      if (isEnabled()) {
        ensureLocalPermission();
      }
      if (!_listenersBound && typeof local.addListener === 'function') {
        _listenersBound = true;
        try {
          local.addListener('localNotificationActionPerformed', function(ev) {
            var extra = ev && ev.notification && ev.notification.extra;
            navigateFromNotificationData(extra);
          });
        } catch (e) {}
      }
    }
    initOptionalFcm();
    if (isEnabled() && safeGetStorage(FCM_TOKEN_KEY)) {
      syncFcmTokenWithServer();
    }
  }

  function notifyLocal(payload) {
    if (!isEnabled()) return Promise.resolve(false);
    var opts = payload || {};
    var meta = classifyNotification(opts);
    var title = opts.title || meta.title || 'Stockeasy';
    var body = opts.body || meta.body || '';
    var notifId = Math.max(1, Math.floor((Date.now() + Math.random() * 1000) % 2147483000));

    var plugins = getPlugins();
    var local = plugins.LocalNotifications;
    var extra = {
      category: opts.category || meta.category,
      taskId: opts.taskId || meta.taskId || null,
      roomId: opts.roomId || null,
      route: opts.route || (meta.category === 'chat' ? 'chat' : 'tasks')
    };

    if (opts.forceToast && typeof global.showToast === 'function') {
      global.showToast(title + (body ? ': ' + body : ''), 'info');
    }

    if (local && typeof local.schedule === 'function' && (isNativeCapacitor() || !global.Notification)) {
      return ensureChannels().then(function() {
        return local.schedule({
          notifications: [{
            id: notifId,
            title: title,
            body: body,
            channelId: meta.channelId || 'stockeasy_tasks',
            extra: extra
          }]
        });
      }).then(function() {
        return true;
      }).catch(function(err) {
        console.warn('[LocalNotifications] schedule failed:', err);
        return false;
      });
    }

    if (typeof global.Notification !== 'undefined' && global.Notification.permission === 'granted') {
      try {
        new global.Notification(title, { body: body });
        return Promise.resolve(true);
      } catch (e) {}
    }

    return Promise.resolve(Boolean(opts.forceToast));
  }

  function processServerNotifications(list) {
    var rawSeen = safeGetStorage(SEEN_IDS_KEY);
    var isFirstSync = rawSeen === null;
    var seenIds = [];
    if (!isFirstSync && rawSeen) {
      try {
        var parsed = JSON.parse(rawSeen);
        if (Array.isArray(parsed)) seenIds = parsed;
      } catch (e) {
        seenIds = [];
      }
    }

    var diff = extractNewNotifications(list, seenIds, isFirstSync);
    safeSetStorage(SEEN_IDS_KEY, JSON.stringify(diff.nextSeenIds));

    if (isFirstSync || !isEnabled() || !diff.toNotify.length) {
      return diff;
    }

    diff.toNotify.slice(0, 3).forEach(function(item) {
      var meta = classifyNotification(item);
      notifyLocal({
        title: meta.title,
        body: meta.body,
        category: meta.category,
        taskId: meta.taskId,
        route: meta.category === 'chat' ? 'chat' : 'tasks'
      });
    });
    return diff;
  }

  function notifyIncomingChatMessage(msg) {
    if (!msg || !isEnabled()) return Promise.resolve(false);
    var state = global.S || (typeof S !== 'undefined' ? S : null);
    var currentUserId = (state && state.user) ? (state.user.id || state.user.username) : null;
    var senderId = msg.sender_id !== undefined ? msg.sender_id : msg.senderId;
    if (currentUserId != null && senderId != null && String(senderId) === String(currentUserId)) {
      return Promise.resolve(false);
    }

    var doc = global.document;
    var isVisible = !doc || doc.visibilityState === 'visible';
    var sameMainRoom = Boolean(state && state.page === 'chat' && state.activeRoomId != null && String(state.activeRoomId) === String(msg.room_id));
    var sameTaskRoom = Boolean(state && state.page === 'card' && state.taskChatRoom && String(state.taskChatRoom.id) === String(msg.room_id));
    if (isVisible && (sameMainRoom || sameTaskRoom)) {
      return Promise.resolve(false);
    }

    var senderName = msg.sender_name || msg.senderName || 'Новое сообщение';
    var body = (msg.text && String(msg.text).trim()) ? String(msg.text).trim() : 'Отправлено вложение';
    return notifyLocal({
      category: 'chat',
      title: senderName,
      body: body,
      roomId: msg.room_id,
      route: 'chat'
    });
  }

  function sendTestNotification() {
    return notifyLocal({
      title: 'Stockeasy',
      body: 'Уведомления включены и работают',
      category: 'task',
      forceToast: true
    });
  }

  global.StockeasyPush = {
    classifyNotification: classifyNotification,
    extractNewNotifications: extractNewNotifications,
    isEnabled: isEnabled,
    setEnabled: setEnabled,
    init: init,
    notifyLocal: notifyLocal,
    processServerNotifications: processServerNotifications,
    notifyIncomingChatMessage: notifyIncomingChatMessage,
    syncFcmTokenWithServer: syncFcmTokenWithServer,
    unregisterFcmToken: unregisterFcmToken,
    sendTestNotification: sendTestNotification
  };
})(typeof window !== 'undefined' ? window : globalThis);
