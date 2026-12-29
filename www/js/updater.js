// www/js/updater.js — Автоматическое обновление приложения при пуше в Git (ветка phone-master)

(function() {
  'use strict';

  var GITHUB_OWNER = 'Dzzz339';
  var GITHUB_REPO = 'web';
  var GITHUB_BRANCH = 'phone-master';
  var GITHUB_LIVE_TAG = 'android-live';
  var CHECK_INTERVAL_MS = 5 * 60 * 1000; // Фоновая проверка каждые 5 минут (без перегрузки API)
  var MIN_CHECK_GAP_MS = 60 * 1000;      // Не чаще раза в минуту на focus / visibilitychange

  // Текущая встроенная версия и детерминированный ключ релиза (совпадает с www/version.json)
  var EMBEDDED_VERSION = '2.1.8';
  var EMBEDDED_BUILD_ID = '2.1.8-order-offer-accept';
  var EMBEDDED_RELEASE_KEY = EMBEDDED_VERSION + '@' + EMBEDDED_BUILD_ID;
  var RELEASE_STORAGE_KEY = 'app_installed_release';
  var COMMIT_STORAGE_KEY = 'app_installed_commit_sha';
  var LAST_EMBEDDED_KEY = 'app_last_embedded_release';

  window.APP_VERSION = EMBEDDED_VERSION;

  // После установки нового APK очищаем устаревший fallback SHA и синхронизируем встроенный ключ релиза
  try {
    if (localStorage.getItem(LAST_EMBEDDED_KEY) !== EMBEDDED_RELEASE_KEY) {
      localStorage.setItem(LAST_EMBEDDED_KEY, EMBEDDED_RELEASE_KEY);
      localStorage.setItem(RELEASE_STORAGE_KEY, EMBEDDED_RELEASE_KEY);
      localStorage.removeItem(COMMIT_STORAGE_KEY);
    }
  } catch (_) {}

  var isUpdatePending = false;
  var latestUpdateData = null;
  var lastCheckAt = 0;

  function parseSemverParts(v) {
    if (v === null || v === undefined) return null;
    var core = String(v).trim().replace(/^v/i, '').split('-')[0].trim();
    if (!core || !/^\d+(?:\.\d+)*$/.test(core)) return null;
    return core.split('.').map(function(n) { return parseInt(n, 10); });
  }

  function compareSemver(a, b) {
    var pa = parseSemverParts(a);
    var pb = parseSemverParts(b);
    if (!pa || !pb) return null;
    var len = Math.max(pa.length, pb.length);
    for (var i = 0; i < len; i++) {
      var va = i < pa.length ? pa[i] : 0;
      var vb = i < pb.length ? pb[i] : 0;
      if (va < vb) return -1;
      if (va > vb) return 1;
    }
    return 0;
  }

  function parseReleaseManifestFromReleaseApi(rel) {
    if (!rel || typeof rel !== 'object') return null;
    var body = String(rel.body || '');
    var m = body.match(/<!--\s*STOCKEASY_RELEASE_MANIFEST:\s*(\{[\s\S]*?\})\s*-->/);
    if (!m) return null;
    var ver;
    try {
      ver = JSON.parse(m[1]);
    } catch (_) {
      return null;
    }
    if (!ver || (!ver.version && !ver.commit)) return null;
    if (Array.isArray(rel.assets) && rel.assets.length) {
      var expectedName = ver.version ? ('stockeasy-v' + ver.version + '.apk') : '';
      var matchedAsset = null;
      if (expectedName) {
        matchedAsset = rel.assets.find(function(a) { return a && a.name === expectedName; }) || null;
      }
      if (!matchedAsset) {
        matchedAsset = rel.assets.find(function(a) { return a && a.name === 'app-release.apk'; }) || null;
      }
      if (matchedAsset && matchedAsset.browser_download_url) {
        ver.apkUrl = matchedAsset.browser_download_url;
      }
    }
    return ver;
  }

  function buildDownloadUrl(rawUrl, releaseKey) {
    var base = String(rawUrl || ('https://github.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/download/latest/app-release.apk'));
    if (!releaseKey) return base;
    var hashIdx = base.indexOf('#');
    var hashPart = hashIdx >= 0 ? base.slice(hashIdx) : '';
    var beforeHash = hashIdx >= 0 ? base.slice(0, hashIdx) : base;
    if (/[?&]_v=/.test(beforeHash)) return base;
    var sep = beforeHash.indexOf('?') >= 0 ? '&' : '?';
    return beforeHash + sep + '_v=' + encodeURIComponent(String(releaseKey)) + hashPart;
  }

  function isNativeCapacitor() {
    return typeof window.Capacitor !== 'undefined' &&
      Boolean(window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  }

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

    var isNative = isNativeCapacitor();
    var modal = document.createElement('div');
    modal.id = 'app_update_modal';
    modal.className = 'update-modal-backdrop';

    var commitMsg = latestUpdateData.message || 'Новые улучшения интерфейса и исправления ошибок';
    var verTag = latestUpdateData.version ? ('v' + escText(latestUpdateData.version)) : '';
    var shortSha = latestUpdateData.commitSha ? latestUpdateData.commitSha.slice(0, 7) : '';
    var metaBadge = verTag || (shortSha ? ('<code>' + escText(shortSha) + '</code>') : '');
    var verSummary = latestUpdateData.version
      ? ('Установлена <b>v' + escText(EMBEDDED_VERSION) + '</b> → доступна <b>v' + escText(latestUpdateData.version) + '</b>.')
      : ('Опубликована новая стабильная версия в <b>' + GITHUB_BRANCH + '</b>' + (metaBadge ? ' (' + metaBadge + ')' : '') + '.');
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
        '<p class="update-modal-sub">' + verSummary + '</p>' +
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
    var isNative = isNativeCapacitor();
    if (isNative) {
      var apkUrl = (latestUpdateData && latestUpdateData.apkUrl) || 'https://github.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/download/latest/app-release.apk';
      var downloadUrl = buildDownloadUrl(apkUrl, latestUpdateData && latestUpdateData.key);
      dismissUpdateModal();
      window.open(downloadUrl, '_system');
      return;
    }

    if (latestUpdateData) {
      if (latestUpdateData.source === 'manifest' && latestUpdateData.key) {
        localStorage.setItem(RELEASE_STORAGE_KEY, latestUpdateData.key);
      } else if (latestUpdateData.source === 'commit' && latestUpdateData.commitSha) {
        localStorage.setItem(COMMIT_STORAGE_KEY, latestUpdateData.commitSha);
      }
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
    var semverCmp = (ver.version && EMBEDDED_VERSION) ? compareSemver(ver.version, EMBEDDED_VERSION) : null;

    if (remoteKey === EMBEDDED_RELEASE_KEY || (semverCmp !== null && semverCmp < 0)) {
      if (savedRelease !== EMBEDDED_RELEASE_KEY) {
        localStorage.setItem(RELEASE_STORAGE_KEY, EMBEDDED_RELEASE_KEY);
      }
      localStorage.removeItem(COMMIT_STORAGE_KEY);
      isUpdatePending = false;
      latestUpdateData = null;
      renderUpdateTopbarButton(null);
      if (!silent) {
        notifyUpdateStatus('У вас установлена актуальная версия v' + EMBEDDED_VERSION, 'success');
      }
      return;
    }

    if (!isNativeCapacitor() && savedRelease === remoteKey) {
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

    if (isNativeCapacitor()) {
      var liveRawUrl = 'https://raw.githubusercontent.com/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/' + GITHUB_LIVE_TAG + '/www/version.json?_t=' + now;
      var releaseApiUrl = 'https://api.github.com/repos/' + GITHUB_OWNER + '/' + GITHUB_REPO + '/releases/tags/latest?_t=' + now;

      fetch(liveRawUrl, { cache: 'no-store' })
        .then(function(res) {
          if (!res.ok) throw new Error('Live manifest HTTP ' + res.status);
          return res.json();
        })
        .then(function(ver) {
          if (!ver || (!ver.version && !ver.commit)) throw new Error('Invalid live manifest');
          handleManifestResult(ver, silent !== false);
        })
        .catch(function() {
          fetch(releaseApiUrl, { cache: 'no-store' })
            .then(function(res) {
              if (!res.ok) throw new Error('Release API HTTP ' + res.status);
              return res.json();
            })
            .then(function(rel) {
              var manifest = parseReleaseManifestFromReleaseApi(rel);
              if (!manifest) throw new Error('Missing release manifest');
              handleManifestResult(manifest, silent !== false);
            })
            .catch(function() {
              if (!silent) {
                notifyUpdateStatus('Не удалось проверить обновления: нет связи с GitHub', 'warning');
              }
            });
        });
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
  window._updaterUtils = {
    compareSemver: compareSemver,
    parseReleaseManifestFromReleaseApi: parseReleaseManifestFromReleaseApi,
    buildDownloadUrl: buildDownloadUrl
  };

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
