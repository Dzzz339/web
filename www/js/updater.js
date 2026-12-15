// www/js/updater.js — Автоматическое обновление приложения при пуше в Git (ветка phone-master)

(function() {
  'use strict';

  var GITHUB_OWNER = 'Dzzz339';
  var GITHUB_REPO = 'web';
  var GITHUB_BRANCH = 'phone-master';
  var CHECK_INTERVAL_MS = 5 * 60 * 1000; // Фоновая проверка каждые 5 минут (без перегрузки API)
  var MIN_CHECK_GAP_MS = 60 * 1000;      // Не чаще раза в минуту на focus / visibilitychange

  // Текущая встроенная версия и детерминированный ключ релиза (совпадает с www/version.json)
  var EMBEDDED_VERSION = '2.0.1';
  var EMBEDDED_BUILD_ID = '2.0.1-mobile-v2-fullheight';
  var EMBEDDED_RELEASE_KEY = EMBEDDED_VERSION + '@' + EMBEDDED_BUILD_ID;
  var RELEASE_STORAGE_KEY = 'app_installed_release';
  var COMMIT_STORAGE_KEY = 'app_installed_commit_sha';

  window.APP_VERSION = EMBEDDED_VERSION;

  var isUpdatePending = false;
  var latestUpdateData = null;
  var lastCheckAt = 0;

  function notifyUpdateStatus(msg, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type || 'info');
    } else if (typeof window.alert === 'function') {
      window.alert(msg);
    }
  }

  function renderUpdateTopbarButton(info) {
    var container = document.getElementById('update-btn-container');
    var badge = document.getElementById('profile-update-badge');
    var profileContainer = document.getElementById('profile-update-container');
    var mobile = window.matchMedia('(max-width: 768px)').matches || document.body.classList.contains('is-native-phone') || document.body.classList.contains('in-phone-frame');

    if (badge) badge.style.display = info && mobile ? 'flex' : 'none';
    if (profileContainer) {
      profileContainer.innerHTML = info
        ? '<button type="button" class="btn profile-update-action" onclick="showUpdateModal(true)">Доступно обновление Stockeasy' + (info.version ? ' v' + escText(info.version) : '') + '</button>'
        : '';
    }
    if (!container) return;

    if (!info) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML =
      '<button type="button" class="topbar-update-btn" onclick="showUpdateModal(true)" title="Вышло обновление: ' + (info.message ? escText(info.message.slice(0, 60)) : '') + '">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
          '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>' +
          '<polyline points="7 10 12 15 17 10"/>' +
          '<line x1="12" y1="15" x2="12" y2="3"/>' +
        '</svg>' +
        '<span>Обновление</span>' +
      '</button>';
  }

  function showUpdateModal() {
    if (!latestUpdateData) return;

    var existing = document.getElementById('app_update_modal');
    if (existing) existing.remove();

    var isNative = typeof window.Capacitor !== 'undefined' && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    var modal = document.createElement('div');
    modal.id = 'app_update_modal';
    modal.className = 'update-modal-backdrop';

    var commitMsg = latestUpdateData.message || 'Новые улучшения интерфейса и исправления ошибок';
    var verTag = latestUpdateData.version ? ('v' + escText(latestUpdateData.version)) : '';
    var shortSha = latestUpdateData.commitSha ? latestUpdateData.commitSha.slice(0, 7) : '';
    var metaBadge = verTag || (shortSha ? ('<code>' + escText(shortSha) + '</code>') : '');
    var dateStr = latestUpdateData.date ? new Date(latestUpdateData.date).toLocaleString('ru-RU') : 'Только что';

    modal.innerHTML =
      '<div class="update-modal-card">' +
        '<div class="update-modal-icon-wrap">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>' +
            '<polyline points="7 10 12 15 17 10"/>' +
            '<line x1="12" y1="15" x2="12" y2="3"/>' +
          '</svg>' +
        '</div>' +
        '<h3 class="update-modal-title">Доступно обновление Stockeasy</h3>' +
        '<p class="update-modal-sub">Опубликована новая стабильная версия в <b>' + GITHUB_BRANCH + '</b>' + (metaBadge ? ' (' + metaBadge + ')' : '') + '.</p>' +
        '<div class="update-modal-notes">' +
          '<div style="font-size:0.72rem;color:#94a3b8;margin-bottom:4px;font-weight:700;text-transform:uppercase;letter-spacing:0.3px;">Что нового (' + dateStr + '):</div>' +
          '<div style="font-weight:600;color:#0f172a;">' + escText(commitMsg) + '</div>' +
        '</div>' +
        '<div class="update-modal-actions">' +
          '<button type="button" class="update-modal-main-btn" onclick="window.applyAppUpdate()">' +
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21h5v-5"/></svg>' +
            '<span>' + (isNative ? 'Скачать обновление (APK)' : 'Обновить сейчас') + '</span>' +
          '</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window.dismissUpdateModal()" style="color:#64748b;margin-top:4px;">Позже</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(modal);
  }

  function dismissUpdateModal() {
    if (latestUpdateData && latestUpdateData.key) {
      sessionStorage.setItem('app_dismissed_update_' + latestUpdateData.key, '1');
    }
    var existing = document.getElementById('app_update_modal');
    if (existing) existing.remove();
  }

  function applyAppUpdate() {
    if (latestUpdateData) {
      if (latestUpdateData.source === 'manifest' && latestUpdateData.key) {
        localStorage.setItem(RELEASE_STORAGE_KEY, latestUpdateData.key);
      } else if (latestUpdateData.source === 'commit' && latestUpdateData.commitSha) {
        localStorage.setItem(COMMIT_STORAGE_KEY, latestUpdateData.commitSha);
      }
    }

    var isNative = typeof window.Capacitor !== 'undefined' && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
    if (isNative) {
      var apkUrl = (latestUpdateData && latestUpdateData.apkUrl) || 'https://github.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/download/latest/app-release.apk';
      window.open(apkUrl, '_system');
      setTimeout(function() {
        window.location.reload(true);
      }, 1000);
      return;
    }

    if ('caches' in window) {
      caches.keys().then(function(names) {
        return Promise.all(names.map(function(name) { return caches.delete(name); }));
      }).catch(function() {});
    }

    var btn = document.querySelector('.update-modal-main-btn');
    if (btn) btn.innerHTML = '<span>Применение обновления…</span>';

    setTimeout(function() {
      var url = window.location.href.split('#')[0].split('?')[0];
      window.location.href = url + '?_upd=' + Date.now();
    }, 400);
  }

  function handleManifestResult(ver, silent) {
    if (!ver || (!ver.version && !ver.commit)) return;

    var remoteKey = ver.version ? (ver.version + '@' + (ver.commit || '')) : String(ver.commit);
    var savedRelease = localStorage.getItem(RELEASE_STORAGE_KEY);

    if (remoteKey === EMBEDDED_RELEASE_KEY) {
      if (savedRelease !== EMBEDDED_RELEASE_KEY) {
        localStorage.setItem(RELEASE_STORAGE_KEY, EMBEDDED_RELEASE_KEY);
      }
      isUpdatePending = false;
      latestUpdateData = null;
      renderUpdateTopbarButton(null);
      if (!silent) {
        notifyUpdateStatus('У вас установлена актуальная версия v' + EMBEDDED_VERSION, 'success');
      }
      return;
    }

    if (savedRelease === remoteKey) {
      isUpdatePending = false;
      latestUpdateData = null;
      renderUpdateTopbarButton(null);
      if (!silent) {
        notifyUpdateStatus('У вас установлена актуальная версия', 'success');
      }
      return;
    }

    isUpdatePending = true;
    latestUpdateData = {
      source: 'manifest',
      key: remoteKey,
      version: ver.version || '',
      message: (ver.message || '').split('\n')[0],
      date: ver.updatedAt || new Date().toISOString(),
      apkUrl: ver.apkUrl || ('https://github.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/download/latest/app-release.apk')
    };

    renderUpdateTopbarButton(latestUpdateData);

    var isDismissed = sessionStorage.getItem('app_dismissed_update_' + remoteKey);
    if (!isDismissed || !silent) {
      showUpdateModal();
    }
  }

  function handleFallbackCommit(remoteSha, message, date, silent) {
    if (!remoteSha) return;

    // Отдельный ключ COMMIT_STORAGE_KEY исключает коллизию со строкой релиза version.json
    var savedSha = localStorage.getItem(COMMIT_STORAGE_KEY);
    if (!savedSha) {
      localStorage.setItem(COMMIT_STORAGE_KEY, remoteSha);
      if (!silent) {
        notifyUpdateStatus('У вас установлена актуальная версия v' + EMBEDDED_VERSION, 'success');
      }
      return;
    }

    if (remoteSha !== savedSha) {
      isUpdatePending = true;
      latestUpdateData = {
        source: 'commit',
        key: remoteSha,
        commitSha: remoteSha,
        message: (message || '').split('\n')[0],
        date: date || new Date().toISOString(),
        apkUrl: 'https://github.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/download/latest/app-release.apk'
      };

      renderUpdateTopbarButton(latestUpdateData);

      var isDismissed = sessionStorage.getItem('app_dismissed_update_' + remoteSha);
      if (!isDismissed || !silent) {
        showUpdateModal();
      }
    } else {
      isUpdatePending = false;
      latestUpdateData = null;
      renderUpdateTopbarButton(null);
      if (!silent) {
        notifyUpdateStatus('У вас установлена актуальная версия v' + EMBEDDED_VERSION, 'success');
      }
    }
  }

  function checkForAppUpdate(silent) {
    var now = Date.now();
    if (silent && lastCheckAt && (now - lastCheckAt) < MIN_CHECK_GAP_MS) {
      return;
    }
    lastCheckAt = now;

    if (!silent && isUpdatePending && latestUpdateData) {
      showUpdateModal();
      return;
    }

    var rawUrl = 'https://raw.githubusercontent.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/' + GITHUB_BRANCH + '/www/version.json?_t=' + now;
    var apiUrl = 'https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/commits/' + GITHUB_BRANCH + '?_t=' + now;

    fetch(rawUrl, { cache: 'no-store' })
      .then(function(res) {
        if (!res.ok) throw new Error('Manifest HTTP ' + res.status);
        return res.json();
      })
      .then(function(ver) {
        handleManifestResult(ver, silent !== false);
      })
      .catch(function() {
        fetch(apiUrl, { cache: 'no-store' })
          .then(function(res) {
            if (!res.ok) throw new Error('GitHub API ' + res.status);
            return res.json();
          })
          .then(function(commitData) {
            handleFallbackCommit(
              commitData.sha,
              commitData.commit && commitData.commit.message,
              commitData.commit && commitData.commit.committer && commitData.commit.committer.date,
              silent !== false
            );
          })
          .catch(function() {
            if (!silent) {
              notifyUpdateStatus('Не удалось проверить обновления: нет связи с GitHub', 'warning');
            }
          });
      });
  }

  function escText(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Экспорт глобальных функций
  window.checkForAppUpdate = checkForAppUpdate;
  window.showUpdateModal = showUpdateModal;
  window.dismissUpdateModal = dismissUpdateModal;
  window.applyAppUpdate = applyAppUpdate;
  window.refreshUpdateUI = function() { renderUpdateTopbarButton(latestUpdateData); };

  // Запуск фоновой проверки обновлений
  setTimeout(function() { checkForAppUpdate(true); }, 2500);
  setInterval(function() { checkForAppUpdate(true); }, CHECK_INTERVAL_MS);

  // Проверка при возвращении на вкладку / активации окна (с троттлингом MIN_CHECK_GAP_MS)
  window.addEventListener('focus', function() { checkForAppUpdate(true); });
  document.addEventListener('visibilitychange', function() {
    if (document.visibilityState === 'visible') {
      checkForAppUpdate(true);
    }
  });
})();
