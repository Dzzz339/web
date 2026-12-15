// ─── API & RE-AUTHENTICATION ────────────────────────────────────────────────

var pendingAuthQueue = [];
var isReauthActive = false;

function getApiCacheKey(url) {
  var clean = String(url || '').replace(/^\/+/, '').split('?')[0];
  try {
    return decodeURIComponent(clean);
  } catch (e) {
    return clean;
  }
}

function shouldCacheApiKey(cleanKey) {
  var staticKeys = [
    'tasks', 'stats', 'chains', 'import-info', 'marches', 'users',
    'contractors', 'contracts', 'subcontract-contracts',
    'subcontract-pricelists', 'notifications', 'chats'
  ];
  if (staticKeys.indexOf(cleanKey) !== -1) return true;
  if (/^tasks\/[^\/]+(\/(ports|materials|items|attachments|shipments))?$/.test(cleanKey)) return true;
  if (/^chats\/[^\/]+\/messages$/.test(cleanKey)) return true;
  if (/^chats\/task\/[^\/]+$/.test(cleanKey)) return true;
  return false;
}

if (typeof window !== 'undefined') {
  window.getApiCacheKey = getApiCacheKey;
  window.shouldCacheApiKey = shouldCacheApiKey;
}

function showReauthModal() {
  if (isReauthActive) return;
  isReauthActive = true;

  var existing = document.getElementById('reauth_modal');
  if (existing) existing.remove();

  var userName = S.user ? (S.user.fullName || S.user.full_name || S.user.username || 'Пользователь') : 'Пользователь';
  var userLogin = S.user ? (S.user.username || '') : '';

  var modal = document.createElement('div');
  modal.id = 'reauth_modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.7);backdrop-filter:blur(4px);z-index:999999;display:flex;align-items:center;justify-content:center;padding:16px;';
  
  modal.innerHTML = 
    '<div style="background:#fff;border-radius:14px;box-shadow:0 25px 50px -12px rgba(0,0,0,0.25);width:100%;max-width:440px;padding:24px;position:relative;animation:fadeIn 0.2s ease;">' +
      '<div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">' +
        '<div style="width:42px;height:42px;border-radius:10px;background:#fef3c7;color:#d97706;display:flex;align-items:center;justify-content:center;font-size:22px;flex-shrink:0;">🔒</div>' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.15rem;font-weight:700;color:#1e293b;">Сессия завершена</h3>' +
          '<div style="font-size:0.85rem;color:#64748b;margin-top:2px;">Срок действия токена безопасности истёк</div>' +
        '</div>' +
      '</div>' +
      '<p style="font-size:0.9rem;color:#475569;line-height:1.45;margin:0 0 16px 0;">' +
        'Все ваши несохранённые данные <b>в безопасности и не потеряны</b>. Введите пароль для учётной записи <b>' + (userName.replace(/</g,'&lt;')) + '</b> (' + (userLogin.replace(/</g,'&lt;')) + '), чтобы отправить изменения в базу данных.' +
      '</p>' +
      '<div id="reauth_error" style="display:none;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;padding:8px 12px;border-radius:6px;font-size:0.85rem;margin-bottom:12px;"></div>' +
      '<form id="reauth_form" onsubmit="event.preventDefault(); window._submitReauth();">' +
        (!userLogin ? '<div style="margin-bottom:10px;"><label style="font-size:0.8rem;color:#475569;display:block;margin-bottom:4px;">Логин</label><input type="text" id="reauth_login_input" style="width:100%;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:0.95rem;box-sizing:border-box;" required></div>' : '') +
        '<div style="margin-bottom:16px;">' +
          '<label style="font-size:0.8rem;color:#475569;display:block;margin-bottom:4px;font-weight:500;">Пароль</label>' +
          '<input type="password" id="reauth_pass_input" placeholder="Введите ваш пароль" style="width:100%;padding:9px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:0.95rem;box-sizing:border-box;" required autocomplete="current-password">' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:8px;">' +
          '<button type="submit" id="reauth_submit_btn" style="width:100%;padding:11px;background:#ea580c;color:#fff;border:none;border-radius:8px;font-weight:600;font-size:0.95rem;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;">' +
            '<span>Разблокировать и сохранить данные</span>' +
          '</button>' +
          '<button type="button" onclick="window._cancelReauthAndLogout()" style="width:100%;padding:8px;background:none;border:none;color:#64748b;font-size:0.85rem;cursor:pointer;text-decoration:underline;">' +
            'Выйти из аккаунта (несохранённые данные будут сброшены)' +
          '</button>' +
        '</div>' +
      '</form>' +
    '</div>';

  document.body.appendChild(modal);

  setTimeout(function() {
    var pInput = document.getElementById('reauth_pass_input');
    if (pInput) pInput.focus();
  }, 100);
}
window.showReauthModal = showReauthModal;

window._submitReauth = function() {
  var pInput = document.getElementById('reauth_pass_input');
  var uInput = document.getElementById('reauth_login_input');
  var errBox = document.getElementById('reauth_error');
  var btn = document.getElementById('reauth_submit_btn');

  var password = pInput ? pInput.value : '';
  var username = uInput ? uInput.value.trim() : (S.user ? S.user.username : '');

  if (!username || !password) {
    if (errBox) {
      errBox.textContent = 'Пожалуйста, введите пароль';
      errBox.style.display = 'block';
    }
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '⏳ Проверяем...';
  }
  if (errBox) errBox.style.display = 'none';

  fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: username, password: password })
  })
  .then(function(r) { return r.json().then(function(d){ return { ok: r.ok, status: r.status, data: d }; }); })
  .then(function(res) {
    if (!res.ok || !res.data || !res.data.token) {
      if (errBox) {
        errBox.textContent = (res.data && res.data.error) ? res.data.error : 'Неверный пароль. Попробуйте еще раз.';
        errBox.style.display = 'block';
      }
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = '<span>Разблокировать и сохранить данные</span>';
      }
      if (pInput) {
        pInput.focus();
        pInput.select();
      }
      return;
    }

    // Успешная повторная авторизация!
    S.token = res.data.token;
    if (res.data.user) {
      S.user = res.data.user;
      try { localStorage.setItem('user', JSON.stringify(S.user)); } catch(e){}
    }
    try { localStorage.setItem('token', S.token); } catch(e){}

    // Закрываем модальное окно
    var modal = document.getElementById('reauth_modal');
    if (modal) modal.remove();
    isReauthActive = false;

    if (typeof showToast === 'function') {
      showToast('🟢 Авторизация восстановлена! Сохраняем изменения...', 'success');
    }

    // Переигрываем все зависшие вызовы API с новым токеном!
    var queue = pendingAuthQueue.slice();
    pendingAuthQueue = [];
    queue.forEach(function(item) {
      item.opts = item.opts || {};
      item.opts.headers = item.opts.headers || {};
      item.opts.headers['Authorization'] = 'Bearer ' + S.token;
      api(item.url, item.opts).then(item.resolve).catch(item.reject);
    });
  })
  .catch(function(err) {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '<span>Разблокировать и сохранить данные</span>';
    }
    if (errBox) {
      errBox.textContent = 'Ошибка связи с сервером. Попробуйте еще раз.';
      errBox.style.display = 'block';
    }
  });
};

window._cancelReauthAndLogout = async function() {
  var hasDraft = S.cardDraft && (
    Object.keys(S.cardDraft).filter(function(k){ return !k.startsWith('_'); }).length > 0 ||
    !!S.cardDraft._smrDirty ||
    !!S.cardDraft._tmcDirty
  );
  if (hasDraft) {
    if (!await confirmAction('Внимание: у вас есть несохранённые данные в карточке! При выходе они будут потеряны. Вы действительно хотите выйти?')) {
      return;
    }
  }
  pendingAuthQueue = [];
  isReauthActive = false;
  var modal = document.getElementById('reauth_modal');
  if (modal) modal.remove();
  if (typeof doLogout === 'function') doLogout();
  else { localStorage.clear(); location.reload(); }
};

var _apiRecoveryTimer = null;
var _apiLastGetProbeAt = 0;

function markApiReachable() {
  if (typeof window !== 'undefined') window._apiLastSuccessAt = Date.now();
  if (typeof S !== 'undefined' && !S.isOnline) {
    S.isOnline = true;
    if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
  }
}

function triggerBackgroundConnectivityProbe(delayMs) {
  if (typeof window === 'undefined' || typeof window.checkServerConnectivity !== 'function') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (delayMs > 0) {
    if (_apiRecoveryTimer) return;
    _apiRecoveryTimer = setTimeout(function() {
      _apiRecoveryTimer = null;
      window.checkServerConnectivity({ silent: true, sync: true, refreshOnRecover: true });
    }, delayMs);
  } else {
    var now = Date.now();
    if (now - _apiLastGetProbeAt < 4000) return;
    _apiLastGetProbeAt = now;
    window.checkServerConnectivity({ silent: true, sync: true, refreshOnRecover: true });
  }
}

// Тихое продление активной сессии (Silent Refresh)
function refreshSessionToken() {
  if (!S.token || !S.isOnline) return Promise.resolve();
  return fetch('/api/refresh', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + S.token,
      'Content-Type': 'application/json'
    }
  }).then(function(r) {
    if (r && r.status < 500) markApiReachable();
    if (r.ok) {
      return r.json().then(function(data) {
        if (data && data.token) {
          S.token = data.token;
          try { localStorage.setItem('token', S.token); } catch(e){}
        }
      });
    }
  }).catch(function(e) {
    console.warn('[Session] Silent refresh skipped:', e);
  });
}
window.refreshSessionToken = refreshSessionToken;

// Автопродление сессии каждые 4 часа
setInterval(refreshSessionToken, 4 * 60 * 60 * 1000);

function api(url, opts) {
  opts = opts || {};
  opts.headers = opts.headers || {};
  if (S.token) {
    opts.headers['Authorization'] = 'Bearer ' + S.token;
  }

  var method = (opts.method || 'GET').toUpperCase();

  // Если оффлайн и запрос на изменение данных (POST/PUT/DELETE)
  if (!S.isOnline && method !== 'GET') {
    return handleOfflineMutation(url, method, opts);
  }

  // Если оффлайн и GET-запрос: читаем из IndexedDB кэша и мягко перепроверяем связь в фоне
  if (!S.isOnline && method === 'GET') {
    triggerBackgroundConnectivityProbe(0);
    var cacheKey = getApiCacheKey(url);
    return idbGet(cacheKey).then(function(cached) {
      if (cached !== null && cached !== undefined) {
        return cached;
      }
      return { error: 'Offline', cached: false };
    }).catch(function(cacheCause) {
      var cacheError = new Error('Ошибка чтения локального кэша в offline-режиме');
      cacheError.isCacheError = true;
      cacheError.cause = cacheCause;
      throw cacheError;
    });
  }

  if (method === 'POST' || method === 'PUT' || method === 'DELETE' || method === 'PATCH') {
    if (!opts.headers['Content-Type'] && !(opts.body instanceof FormData)) {
      opts.headers['Content-Type'] = 'application/json';
    }
  }

  return fetch('/api' + url, opts).then(function(r) {
    if (r && r.status < 500) {
      markApiReachable();
    }
    if (r.status === 401) {
      // Запросы логина и рефреша не должны рекурсивно вызывать окно авторизации
      if (url === '/login' || url === '/refresh' || url === '/auth/refresh') {
        return r.json().then(function(errData) {
          var err = new Error((errData && errData.error) || 'Ошибка авторизации');
          err.status = 401;
          err.data = errData;
          err.isAuthError = true;
          throw err;
        });
      }

      // Если пользователь авторизован, но токен истек — открываем повторный вход БЕЗ потери данных
      if (S.token) {
        return new Promise(function(resolve, reject) {
          pendingAuthQueue.push({ url: url, opts: opts, resolve: resolve, reject: reject });
          showReauthModal();
        });
      }

      return r.json().then(function(errData) {
        var err = new Error((errData && errData.error) || 'Требуется авторизация');
        err.status = 401;
        err.data = errData;
        err.isAuthError = true;
        throw err;
      });
    }

    if (r.status === 403) {
      return r.json().catch(function(){ return { error: 'Доступ ограничен (403)' }; }).then(function(errData) {
        var msg = (errData && errData.error) || 'Доступ ограничен (403)';
        var err = new Error(msg);
        err.status = 403;
        err.data = errData;
        err.isAuthError = true;
        throw err;
      });
    }

    if (!S.isOnline) {
      S.isOnline = true;
      updateNetworkStatusUI();
    }

    return r.json().catch(function(parseCause) {
      var parseError = new Error('Не удалось разобрать JSON-ответ сервера (HTTP ' + r.status + ')');
      parseError.status = r.status;
      parseError.isParseError = true;
      parseError.cause = parseCause;
      throw parseError;
    }).then(function(data) {
      if (!r.ok) {
        var httpError = new Error((data && data.error) || ('HTTP ' + r.status));
        httpError.status = r.status;
        httpError.data = data;
        httpError.isHttpError = true;
        throw httpError;
      }
      if (method === 'GET') {
        var cleanKey = getApiCacheKey(url);
        if (shouldCacheApiKey(cleanKey)) {
          var toStore = cleanKey === 'contracts' && data && data.contracts ? data.contracts : data;
          idbSet(cleanKey, toStore);
        }
      }
      return data;
    });
  }).catch(function(err) {
    // HTTP, JSON и ошибки кэша не являются потерей сети и не должны попадать в outbox.
    if (err && (err.status !== undefined || err.isHttpError || err.isParseError || err.isCacheError || err.isAuthError)) {
      throw err;
    }

    if (err && err.name === 'AbortError') {
      if (method === 'GET') {
        var abortKey = getApiCacheKey(url);
        return idbGet(abortKey).then(function(cached) {
          if (cached !== null && cached !== undefined) return cached;
          throw err;
        });
      }
      throw err;
    }

    var recentSuccess = (typeof window !== 'undefined') && (Date.now() - (window._apiLastSuccessAt || 0) < 4000);
    var navOnline = (typeof navigator === 'undefined') || navigator.onLine !== false;
    if (method === 'GET' && S.isOnline && navOnline && recentSuccess) {
      triggerBackgroundConnectivityProbe(0);
      var softKey = getApiCacheKey(url);
      return idbGet(softKey).then(function(cached) {
        if (cached !== null && cached !== undefined) return cached;
        return { error: 'Network error' };
      });
    }

    console.warn("API Network Error:", url, err);
    S.isOnline = false;
    if (typeof updateNetworkStatusUI === 'function') updateNetworkStatusUI();
    triggerBackgroundConnectivityProbe(3000);

    if (method !== 'GET') {
      return handleOfflineMutation(url, method, opts);
    } else {
      var cacheKey = getApiCacheKey(url);
      return idbGet(cacheKey).then(function(cached) {
        if (cached !== null && cached !== undefined) {
          return cached;
        }
        return { error: 'Network error' };
      }).catch(function(cacheCause) {
        var cacheError = new Error('Ошибка чтения локального кэша после сетевого сбоя');
        cacheError.isCacheError = true;
        cacheError.cause = cacheCause;
        throw cacheError;
      });
    }
  });
}

function uploadAttachments(taskId, type, files, comment) {
  var rawFiles = files ? Array.prototype.slice.call(files) : [];
  var prep = (window.StockeasyMedia && typeof window.StockeasyMedia.compressImageFiles === 'function')
    ? window.StockeasyMedia.compressImageFiles(rawFiles)
    : Promise.resolve(rawFiles);

  return prep.then(function(readyFiles) {
    var fd = new FormData();
    for (var i = 0; i < readyFiles.length; i++) {
      var f = readyFiles[i];
      fd.append('files', f, f.name || ('photo_' + (i + 1) + '.jpg'));
    }
    fd.append('type', type);
    if (comment) fd.append('comment', comment);
    return fetch('/api/tasks/' + taskId + '/attachments', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + S.token },
      body: fd
    }).then(function(r) {
      if (!r.ok) {
        return r.json().catch(function() { return { error: 'HTTP ' + r.status }; }).then(function(err) {
          throw new Error(err.error || ('HTTP ' + r.status));
        });
      }
      return r.json();
    });
  });
}

function loadAttachments(taskId) {
  return api('/tasks/' + taskId + '/attachments');
}

function deleteAttachment(attId) {
  return api('/attachments/' + attId, { method: 'DELETE' });
}
