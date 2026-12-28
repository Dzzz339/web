function renderToast(content, type, allowHtml) {
  var container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:99999;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
    document.body.appendChild(container);
  }
  var toast = document.createElement('div');
  var bg = type === 'error' ? '#ef4444' : type === 'warning' ? '#f59e0b' : '#10b981';
  if (type === 'info') bg = '#3b82f6';
  toast.style.cssText = 'pointer-events:auto;min-width:240px;max-width:380px;padding:12px 18px;border-radius:10px;background:' + bg + ';color:#fff;font-size:.85rem;font-weight:500;box-shadow:0 8px 24px rgba(0,0,0,0.2);display:flex;align-items:center;gap:10px;transition:all .3s ease;';
  var text = document.createElement('span');
  if (allowHtml) text.innerHTML = String(content);
  else text.textContent = String(content);
  toast.appendChild(text);
  while (container.children.length >= 3) {
    container.removeChild(container.firstElementChild);
  }
  container.appendChild(toast);
  setTimeout(function() {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(function() { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 320);
  }, 2800);
}

function showToast(msg, type) {
  renderToast(msg, type, false);
}

function showToastHtml(html, type) {
  renderToast(html, type, true);
}

function openMaxMessenger(phone, directUrl) {
  if (directUrl && String(directUrl).trim()) {
    var url = String(directUrl).trim();
    var fullUrl = (url.indexOf('://') !== -1) ? url : ('https://' + url);
    window.open(fullUrl, '_blank', 'noopener,noreferrer');
    return;
  }
  if (!phone) return;
  var digits = String(phone).replace(/\D/g, '');
  var formatted = String(phone).trim();
  if (digits.length === 11 && (digits.charAt(0) === '7' || digits.charAt(0) === '8')) {
    formatted = '+7 ' + digits.slice(1, 4) + ' ' + digits.slice(4, 7) + '-' + digits.slice(7, 9) + '-' + digits.slice(9, 11);
  } else if (digits.length === 10) {
    formatted = '+7 ' + digits.slice(0, 3) + ' ' + digits.slice(3, 6) + '-' + digits.slice(6, 8) + '-' + digits.slice(8, 10);
  }

  var textToCopy = formatted || phone;
  var copied = false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(textToCopy);
      copied = true;
    }
  } catch (e) {}

  if (!copied) {
    try {
      var ta = document.createElement('textarea');
      ta.value = textToCopy;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      ta.style.top = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    } catch (e) {}
  }

  if (typeof showToast === 'function') {
    showToast('Номер ' + textToCopy + ' скопирован для поиска в МАКС', 'info');
  }

  window.open('https://web.max.ru', '_blank', 'noopener,noreferrer');
}
window.openMaxMessenger = openMaxMessenger;

function levenshtein(a, b) {
  var tmp;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  if (a.length > b.length) { tmp = a; a = b; b = tmp; }
  var row = Array.from({length: a.length + 1}, (_, i) => i);
  for (var i = 1; i <= b.length; i++) {
    var prev = i;
    for (var j = 1; j <= a.length; j++) {
      var val = b[i-1] === a[j-1] ? row[j-1] : Math.min(row[j-1] + 1, prev + 1, row[j] + 1);
      row[j-1] = prev; prev = val;
    }
    row[a.length] = prev;
  }
  return row[a.length];
}

// Ищет колонку, наиболее похожую на искомую
function findColFuzzy(row, targetName) {
  var keys = Object.keys(row);
  var bestMatch = null;
  var minDistance = 3; // Порог точности (3 опечатки максимум)

  var normTarget = targetName.toLowerCase().replace(/[^а-яёa-z0-9]/g, '');

  for (var key of keys) {
    var normKey = key.toLowerCase().replace(/[^а-яёa-z0-9]/g, '');
    // Если есть точное вхождение подстроки (например, "адрес" в "адрес объекта")
    if (normKey.includes(normTarget) || normTarget.includes(normKey)) return row[key];

    // Иначе считаем расстояние Левенштейна
    var dist = levenshtein(normKey, normTarget);
    if (dist < minDistance) {
      minDistance = dist;
      bestMatch = row[key];
    }
  }
  return bestMatch;
}

function highlight(text, query) {
  if (!query || !text) return text;
  // Разбиваем поиск на отдельные слова, чтобы подсвечивать каждое
  var words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return text;
  
  var escapedWords = words.map(function(w) { 
    return w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); 
  });
  var regex = new RegExp('(' + escapedWords.join('|') + ')', 'gi');
  
  return String(text).replace(regex, '<mark style="background:#ffeb3b; padding:0 2px; border-radius:2px; color:#000;">$1</mark>');
}
function pct(a, b)  { return b > 0 ? Math.round(a / b * 100) : 0; }
function fmtN(n)    { return (n || 0).toLocaleString('ru'); }
function fmtMoney(n) {
  if (n === null || n === undefined || n === '') return '—';
  var num = Number(n);
  if (isNaN(num)) return '—';
  return Math.round(num).toLocaleString('ru-RU') + ' ₽';
}
function formatMoney(n) { return fmtMoney(n); }
function formatMoneyNum(n) {
  if (n === null || n === undefined || n === '') return '0';
  var num = Number(n);
  if (isNaN(num)) return '0';
  return Math.round(num).toLocaleString('ru-RU');
}
window.fmtMoney = fmtMoney;
window.formatMoney = formatMoney;
window.formatMoneyNum = formatMoneyNum;
function fmtMoneyShort(n) {
  if (!n) return '0 ₽';
  var abs = Math.abs(n);
  var sign = n < 0 ? '-' : '';
  if (abs >= 1000000000) {
    return sign + (abs / 1000000000).toFixed(1).replace(/\.0$/, '') + ' млрд ₽';
  }
  if (abs >= 1000000) {
    return sign + (abs / 1000000).toFixed(1).replace(/\.0$/, '') + ' млн ₽';
  }
  if (abs >= 10000) {
    return sign + Math.round(abs / 1000).toLocaleString('ru-RU') + ' тыс. ₽';
  }
  return fmtMoney(n);
}
function safeDateIso(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return val.toISOString().slice(0, 10);
  }
  var s = String(val).trim();
  if (!s) return '';
  if (s.length >= 10 && s[4] === '-' && s[7] === '-') {
    return s.slice(0, 10);
  }
  var ruM = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/);
  if (ruM) {
    var dd = parseInt(ruM[1], 10), mm = parseInt(ruM[2], 10), yy = parseInt(ruM[3], 10);
    if (yy < 100) yy += 2000;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    }
  }
  var d = new Date(s);
  if (!isNaN(d.getTime())) {
    try {
      return d.toISOString().slice(0, 10);
    } catch(e) {}
  }
  return s.slice(0, 10);
}

function safeDateRu(val) {
  var iso = safeDateIso(val);
  return (iso && iso.includes('-')) ? iso.split('-').reverse().join('.') : (val || '');
}

window.safeDateIso = safeDateIso;
window.safeDateRu = safeDateRu;

function bar(done, total, green) {
  var p = pct(done, total);
  return '<div class="prog"><div class="prog-fill' + (green?' g':'') + '" style="width:' + p + '%"></div></div>';
}
function badge(cls, txt) { return '<span class="badge ' + cls + '">' + txt + '</span>'; }
function stBadge(s) {
  var m = {
    pending:   ['b-gray',   'Не распределено'],
    progress:  ['b-orange', 'В работе'],
    done:      ['b-green',  'Готово'],
    paid:      ['b-blue',   'Оплачен'],   // Новый статус
    cancelled: ['b-red',    'Отменен']
  };
  var v = m[s] || ['b-gray', s||'—']; return badge(v[0], v[1]);
}
var STAGE_KEYS  = ['request','survey','install','control','acceptance','payment'];
var STAGE_NAMES = ['Заявка','Обследование','Монтаж','Контроль','Приёмка','Оплата'];
var STAGE_ICONS = ['📥','📐','🔧','🔍','📋','💳'];
var STAGE_DESCS = [
  'Поступила, распределение и назначение ответственных',
  'Выезд на замеры, согласование схемы и доступа',
  'Прокладка кабеля, монтаж портов на объекте',
  'Прозвонка портов, чек-лист и контрольный фотоотчет',
  'Подписание исполнительной документации (ИД Заказчиком)',
  'Выставление счета, оплата от заказчика, расчёт с подрядчиком'
];

function stageBadge(s) {
  var m = {
    request:    ['b-request',    '1. Заявка'],
    survey:     ['b-survey',     '2. Обследование'],
    install:    ['b-install',    '3. Монтаж'],
    control:    ['b-control',    '4. Контроль'],
    acceptance: ['b-acceptance', '5. Приёмка'],
    payment:    ['b-payment',    '6. Оплата']
  };
  var v = m[s] || ['b-gray', s ? (s.charAt(0).toUpperCase() + s.slice(1)) : '1. Заявка'];
  return '<span class="badge ' + v[0] + '">' + v[1] + '</span>';
}

var ID_ROLES = {
  ADMIN: 'admin',
  DIRECTOR: 'director',
  LEADER: 'leader',
  MANAGER: 'manager',
  DESIGNER: 'designer',
  DISPATCH: 'dispatch',
  PAYMENTS: 'payments',
  WORKER: 'worker'
};

var ID_STEPS = [
  { step: 0, title: 'Монтаж начат', role: 'manager', toStage: 1, action: 'Начать монтаж' },
  { step: 1, title: 'Объект готов', role: 'manager', toStage: 2, action: 'Завершить монтаж' },
  { step: 2, title: 'Материалы переданы', role: 'manager', toStage: 3, action: 'Передать на закрытие СМР' },
  { step: 3, title: 'Взял закрытие СМР в работу', role: 'designer', toStage: 4, action: 'Взять в работу: Закрытие СМР' },
  { step: 4, title: 'ИД готова', role: 'designer', toStage: 5, action: 'Завершить ИД' },
  { step: 5, title: 'ИД отправлена Заказчику', role: 'dispatch', toStage: 6, action: 'Отправить Заказчику' },
  { step: 6, title: 'Заказчик принял ИД', role: 'dispatch', toStage: 7, action: 'Заказчик принял ИД' },
  { step: 7, title: 'Передано на оплату', role: 'payments', toStage: 8, action: 'Передать на оплату' },
  { step: 8, title: 'Оплачено', role: 'payments', toStage: 9, action: 'Подтвердить оплату' }
];

var ID_STAGES = [
  { num: 0, name: 'Новая', icon: '📥', role: 'Специалист ТО' },
  { num: 1, name: 'В монтаже', icon: '🔧', role: 'Менеджер' },
  { num: 2, name: 'Ждёт материалов', icon: '📷', role: 'Менеджер' },
  { num: 3, name: 'Закрытие СМР', icon: '🏁', role: 'Проектировщик' },
  { num: 4, name: 'Проектирование', icon: '📐', role: 'Проектировщик' },
  { num: 5, name: 'Готова к отправке', icon: '✉️', role: 'Отдел отправки' },
  { num: 6, name: 'Ждёт приёмки Заказчиком', icon: '⏳', role: 'Отдел отправки' },
  { num: 7, name: 'К оплате', icon: '📝', role: 'Бухгалтерия' },
  { num: 8, name: 'Ждёт оплаты', icon: '💳', role: 'Бухгалтерия' },
  { num: 9, name: 'Завершена', icon: '✅', role: 'Завершено' }
];

function idStageBadge(stageNum) {
  var s = Number(stageNum != null ? stageNum : 0);
  var stg = ID_STAGES[s] || ID_STAGES[0];
  var colorCls = 'b-gray';
  if (s === 1 || s === 2) colorCls = 'b-install';
  else if (s === 3 || s === 4) colorCls = 'b-survey';
  else if (s === 5 || s === 6) colorCls = 'b-control';
  else if (s === 7 || s === 8) colorCls = 'b-payment';
  else if (s === 9) colorCls = 'b-acceptance';
  return '<span class="badge ' + colorCls + '" style="font-size:.75rem;padding:2px 7px" title="Этап ' + s + ': ' + stg.name + ' (' + stg.role + ')">' + stg.icon + ' ' + s + '. ' + stg.name + '</span>';
}

var MACRO_STATUSES = {
  new: { code: 'new', name: 'Новая', color: '#6B7280', badgeClass: 'b-gray', icon: '📥', step: 0 },
  review: { code: 'review', name: 'Рассмотрение', color: '#3B82F6', badgeClass: 'b-blue', icon: '🔍', step: 1 },
  rejected: { code: 'rejected', name: 'Отклонена / Доработка', color: '#EF4444', badgeClass: 'b-red', icon: '⛔', step: 1.5 },
  in_progress: { code: 'in_progress', name: 'В работе', color: '#8B5CF6', badgeClass: 'b-purple', icon: '🤝', step: 2 },
  assigned: { code: 'assigned', name: 'Назначено исполнителю', color: '#EC4899', badgeClass: 'b-pink', icon: '📋', step: 3 },
  install: { code: 'install', name: 'В монтаже', color: '#F59E0B', badgeClass: 'b-install', icon: '🔧', step: 4 },
  smr_done: { code: 'smr_done', name: 'СМР выполнено', color: '#10B981', badgeClass: 'b-green', icon: '🏁', step: 5 },
  correction: { code: 'correction', name: 'На исправлении', color: '#EF4444', badgeClass: 'b-red', icon: '⚠️', step: 6 },
  id_in_progress: { code: 'id_in_progress', name: 'ИД в разработке', color: '#06B6D4', badgeClass: 'b-cyan', icon: '📐', step: 7 },
  id_delivered: { code: 'id_delivered', name: 'ИД передана', color: '#6366F1', badgeClass: 'b-control', icon: '✉️', step: 8 },
  accepted: { code: 'accepted', name: 'Готово, принято', color: '#059669', badgeClass: 'b-acceptance', icon: '✅', step: 9 },
  billing: { code: 'billing', name: 'Передано в оплату', color: '#0D9488', badgeClass: 'b-payment', icon: '💳', step: 10 },
  paid: { code: 'paid', name: 'Оплачено', color: '#16A34A', badgeClass: 'b-green', icon: '💰', step: 11 },
  archived: { code: 'archived', name: 'В архиве', color: '#4B5563', badgeClass: 'b-gray', icon: '📁', step: 12 }
};

function macroStatusBadge(code) {
  var s = String(code || 'new').toLowerCase();
  var st = MACRO_STATUSES[s] || MACRO_STATUSES.new;
  return '<span class="badge ' + (st.badgeClass || 'b-gray') + '" style="font-size:.78rem;padding:3px 8px;font-weight:600" title="' + escHtml(st.name) + '">' +
    st.icon + ' ' + escHtml(st.name) + '</span>';
}

function changeTaskMacroStatus(taskId, newStatus, callback) {
  if (!newStatus) return;
  var t = S.tasks.find(function(x){ return String(x.id) === String(taskId); });
  var targetId = (typeof S !== 'undefined' && S.page === 'kanban') ? ('kcard_' + taskId) : ('task_row_' + taskId);
  if (window.savePageScroll) window.savePageScroll(targetId);

  var targetStatus = 'progress';
  var ns = String(newStatus).toLowerCase();
  if (['paid', 'billing', 'accepted', 'done'].includes(ns)) targetStatus = 'done';
  else if (ns === 'new') targetStatus = (t && t.contractor) ? 'progress' : 'pending';

  return api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ macroStatus: newStatus, status: targetStatus })
  })
  .then(function() {
    if (t) {
      t.macroStatus = newStatus;
      t.status = targetStatus;
    }
    if (typeof callback === 'function') callback(null, newStatus);
    else {
      renderApp();
      if (window.restorePageScroll) window.restorePageScroll(targetId);
    }
  })
  .catch(function(err) {
    alert('Ошибка смены статуса: ' + (err.message || err));
    if (typeof callback === 'function') callback(err);
  });
}

function canUserEditField(user, key) {
  if (!user || !user.role) return false;
  var r = String(user.role).trim().toLowerCase();

  // 1. Руководство и Администраторы имеют полный доступ
  if (r === 'admin' || r === 'director') return true;

  // 2. Полевые монтажники и подрядчики
  // Могут менять факт выполнения, дату завершения/выхода, статус СМР и доступы/обследование
  if (r === 'installer' || r === 'worker' || r === 'contractor' || r === 'contractor_admin') {
    return ['fact', 'dataVyhoda', 'smrActualEndDate', 'statusSmr', 'obsledovanie', 'dostup', 'priemka'].includes(key);
  }

  // 3. Проектировщик (ИД)
  if (r === 'designer') {
    return ['materialsLink', 'idLink', 'supplierIdUploaded', 'techLink', 'comment'].includes(key);
  }

  // 4. Логист / Снабжение
  if (r === 'logistics') {
    return ['tmc', 'comment', 'supplierOrderSigned', 'dostup'].includes(key);
  }

  // 5. Бухгалтерия / Финансы
  if (r === 'accountant') {
    return ['edoNumber', 'invoiceInfo', 'vedoStatus', 'oplata', 'comment'].includes(key);
  }

  // 6. Менеджер проекта и Специалист ТО
  if (r === 'manager' || r === 'to_engineer' || r === 'logistics') {
    var lockedForManager = ['amount', 'pricePerUnit'];
    return !lockedForManager.includes(key);
  }

  return false;
}

function isWorkerRole(role) {
  if (!role) return false;
  var r = String(role).trim().toLowerCase();
  return r === 'worker' || r === 'installer' || r === 'contractor' || r === 'contractor_admin';
}

function hasUserRole(user) {
  if (!user) return false;
  var wanted = Array.prototype.slice.call(arguments, 1);
  var roles = (user.role || '').split(',').map(function(r){ return r.trim().toLowerCase(); });
  if (roles.includes('admin') || roles.includes('leader')) return true;
  return wanted.some(function(w){ return roles.includes(String(w).toLowerCase()); });
}

function canUserStep(user, task) {
  var s = Number(task.stageNum != null ? task.stageNum : 0);
  var stepDef = ID_STEPS.find(function(x){ return x.step === s; });
  if (!stepDef) return false;
  return hasUserRole(user, stepDef.role);
}

function canUserUndo(user, task) {
  var s = Number(task.stageNum != null ? task.stageNum : 0);
  if (s <= 0) return false;
  return hasUserRole(user, 'admin', 'leader', 'manager', 'dispatch', 'payments');
}

function advanceIdStep(taskId) { console.warn('advanceIdStep is deprecated'); }
function refreshRemarksList(taskId) {
  var box = document.getElementById('remarksList');
  if (!box) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/remarks')
    .then(function(list){
      if (!list || !list.length) {
        box.innerHTML = '<div class="t3" style="font-size:.8rem;padding:.4rem 0">Замечаний от Заказчика нет</div>';
        return;
      }
      var html = list.map(function(r){
        var isResolved = !!r.resolved_at;
        var rBadge = isResolved
          ? '<span class="badge b-green" style="font-size:.7rem">✓ Устранено</span>'
          : '<span class="badge b-red" style="font-size:.7rem">🔴 Открыто</span>';
        var dateStr = r.created_at ? r.created_at.slice(0, 16).replace('T', ' ') : '';
        var docLink = r.doc_link ? ' <a href="' + escHtml(r.doc_link) + '" target="_blank" rel="noopener noreferrer" style="font-size:.78rem;color:var(--blue)">📄 Ссылка на замечание</a>' : '';
        var resInfo = '';
        if (isResolved) {
          var resDate = r.resolved_at ? r.resolved_at.slice(0, 16).replace('T', ' ') : '';
          var fixLink = r.fixed_doc_link ? ' <a href="' + escHtml(r.fixed_doc_link) + '" target="_blank" rel="noopener noreferrer" style="font-size:.78rem;color:var(--green)">📁 Исправленная ИД</a>' : '';
          resInfo = '<div style="margin-top:4px;padding:4px 8px;background:#f0fdf4;border-radius:4px;border:1px solid #bbf7d0;font-size:.76rem;color:#166534">' +
            '<b>Решение (' + resDate + (r.resolver_name ? ', ' + escHtml(r.resolver_name) : '') + '):</b> ' + escHtml(r.resolution || 'Устранено') + fixLink +
          '</div>';
        } else {
          resInfo = '<div style="margin-top:6px">' +
            '<button class="btn btn-sm" style="font-size:.74rem;padding:3px 8px" onclick="resolveRemarkPrompt(\'' + String(taskId).replace(/'/g,"\\'") + '\',\'' + String(r.id).replace(/'/g,"\\'") + '\')">✓ Устранить замечание</button>' +
          '</div>';
        }

        return '<div style="padding:8px;border-radius:6px;background:#fff;border:1px solid var(--border);margin-bottom:6px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
            '<div>' + rBadge + ' <span style="font-size:.75rem;color:var(--text-3);margin-left:4px">' + dateStr + (r.author_name ? ' (' + escHtml(r.author_name) + ')' : '') + '</span></div>' +
          '</div>' +
          '<div style="font-size:.82rem;color:var(--text);line-height:1.35">' + escHtml(r.text) + docLink + '</div>' +
          resInfo +
        '</div>';
      }).join('');
      box.innerHTML = html;
    })
    .catch(function(err){
      box.innerHTML = '<div class="t3" style="color:var(--red);font-size:.8rem">Ошибка загрузки замечаний: ' + (err.message || err) + '</div>';
    });
}

function addRemarkPrompt(taskId) {
  var text = prompt('Введите суть замечания Заказчика:');
  if (text === null) return;
  if (!text.trim()) return alert('Текст замечания обязателен!');
  var link = prompt('Ссылка на файл или лист замечаний (необязательно):', '');
  api('/tasks/' + encodeURIComponent(taskId) + '/remarks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: text.trim(), link: link ? link.trim() : undefined })
  })
  .then(function(res){
    if (res.error) return alert('Ошибка: ' + res.error);
    var t = S.tasks.find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      t.openRemarksCount = (t.openRemarksCount || 0) + 1;
    }
    refreshRemarksList(taskId);
    renderApp();
  })
  .catch(function(err){
    alert('Ошибка добавления замечания: ' + (err.message || err));
  });
}

function resolveRemarkPrompt(taskId, remarkId) {
  var resolution = prompt('Опишите, что было исправлено в альбоме ИД:');
  if (resolution === null) return;
  if (!resolution.trim()) return alert('Описание исправления обязательно!');
  var fixedLink = prompt('Ссылка на обновленный альбом ИД (необязательно):', '');
  api('/tasks/' + encodeURIComponent(taskId) + '/remarks/' + remarkId + '/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ resolution: resolution.trim(), fixedLink: fixedLink ? fixedLink.trim() : undefined })
  })
  .then(function(res){
    if (res.error) return alert('Ошибка: ' + res.error);
    var t = S.tasks.find(function(x){ return String(x.id) === String(taskId); });
    if (t && Number(t.openRemarksCount) > 0) {
      t.openRemarksCount--;
    }
    refreshRemarksList(taskId);
    renderApp();
  })
  .catch(function(err){
    alert('Ошибка закрытия замечания: ' + (err.message || err));
  });
}
function getTaskFinance(t) {
  var amount = Number(t.amount) || 0;
  var unitPrice = Number(t.pricePerUnit) || 0;
  var fact = Number(t.fact) || 0;
  var inOrder = Number(t.inOrder) || 0;
  var ports = fact > 0 ? fact : inOrder;
  
  var realKm = (t.realDistanceKm != null && t.realDistanceKm > 0) ? Number(t.realDistanceKm) : ((t.real_distance_km != null && t.real_distance_km > 0) ? Number(t.real_distance_km) : null);

  // Явные финансовые источники компенсации дороги / удаленности в рублях
  var explicitTransport = (t.transportCost != null && t.transportCost !== '') ? Number(t.transportCost) :
    ((t.transport_cost != null && t.transport_cost !== '') ? Number(t.transport_cost) :
    ((t.transportAmount != null && t.transportAmount !== '') ? Number(t.transportAmount) :
    ((t.transport_amount != null && t.transport_amount !== '') ? Number(t.transport_amount) :
    ((t.distanceCost != null && t.distanceCost !== '') ? Number(t.distanceCost) :
    ((t.distance_cost != null && t.distance_cost !== '') ? Number(t.distance_cost) : null)))));

  var rawTransport = Number(t.distanceKm != null ? t.distanceKm : t.distance_km) || 0;
  
  // Определяем сумму компенсации дороги в рублях:
  // Физическое расстояние в километрах (realKm) не является стоимостью и не должно само по себе увеличивать сумму.
  var transport = 0;
  if (explicitTransport != null && !isNaN(explicitTransport)) {
    transport = Math.max(0, explicitTransport);
  } else if (rawTransport > 0) {
    // Если rawTransport численно совпадает с расстоянием в км (realKm), это километраж, а не сумма в рублях
    if (realKm != null && rawTransport === realKm) {
      transport = 0;
    } else {
      transport = rawTransport;
    }
  }
  
  var extras = Number(t.extras) || 0;
  var tmc = Number(t.tmc) || 0;
  var work = Math.round(ports > 0 ? (ports * unitPrice) : 0);
  
  // Сумма договора от Заказчика (amount) является мастер-суммой:
  var total = amount > 0 ? amount : (work + transport + extras + tmc);
  
  // Если ставка за единицу не была задана напрямую, рассчитываем её от суммы договора:
  if (unitPrice === 0 && amount > 0 && ports > 0) {
    var netWork = Math.max(0, amount - transport - extras - tmc);
    unitPrice = Math.round(netWork / ports);
    work = netWork;
  } else if (work === 0 && amount > 0) {
    work = Math.max(0, amount - transport - extras - tmc);
  }
  
  return {
    unitPrice: unitPrice,
    work: work,
    transport: transport,
    extras: extras,
    po: work + transport + extras,
    tmc: tmc,
    total: total,
    details: 'Работа: ' + fmtMoney(work) + ' + Удаленность: ' + fmtMoney(transport) + ' + Допы: ' + fmtMoney(extras)
  };
}

function getTaskContractorFinance(t) {
  var items = (t.items && Array.isArray(t.items)) ? t.items : ((window._taskItemsMap && window._taskItemsMap[t.id]) || null);
  var work = 0;
  var transport = 0;
  var unitPrice = 0;
  var total = 0;
  var ports = Number(t.fact) || Number(t.inOrder) || 0;

  // 1. Индивидуальные договорные условия по конкретной заявке (доп. заказ к договору)
  var raw = t.rawData || {};
  var customRate = Number(raw.subRate || raw.sub_rate || t.contractor_rate) || 0;
  var smrSpecTotal = (raw.smrTaxDetails && Number(raw.smrTaxDetails.totalWithTax)) || Number(raw.smr_amount) || Number(t.smr_amount) || 0;
  var customTotal = Number(raw.subTotal || raw.sub_total || t.contractor_total || t.price_agreed || smrSpecTotal) || 0;
  var customDist = Number(raw.subDist || raw.sub_dist || t.contractor_transport) || 0;
  var customExtras = Number(raw.subExtras || raw.sub_extras) || 0;

  if (Array.isArray(raw.extraExpensesList) && raw.extraExpensesList.length > 0) {
    var subExps = raw.extraExpensesList.filter(function(x){ return x.payer_mode === 'through_contractor'; });
    var expExtras = subExps.filter(function(x){ return x.category === 'dop'; }).reduce(function(a,b){ return a + (Number(b.amount)||0); }, 0);
    var expDist = subExps.filter(function(x){ return x.category === 'transport'; }).reduce(function(a,b){ return a + (Number(b.amount)||0); }, 0);
    if (customExtras === 0 && expExtras > 0) customExtras = expExtras;
    if (customDist === 0 && expDist > 0) customDist = expDist;
  }

  if (customRate > 0 || customTotal > 0) {
    if (customRate > 0) {
      unitPrice = customRate;
      var count = ports > 0 ? ports : 1;
      work = count * customRate;
      transport = customDist;
      total = work + transport + customExtras;
    } else {
      total = customTotal;
      transport = customDist;
      work = Math.max(0, total - transport - customExtras);
      unitPrice = ports > 0 ? Math.round(work / ports) : work;
    }
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: (String(t.oplata || '')).toLowerCase().includes('оплач'),
      isCustom: true
    };
  }

  // 2. Если есть назначенные субподряды с зафиксированной стоимостью (task_subcontracts)
  var subTotalAgg = Number(t.subcontractsTotalPrice || t.subcontracts_total_price) || 0;
  if (subTotalAgg > 0) {
    total = subTotalAgg;
    work = total;
    var count = ports || 1;
    unitPrice = count > 0 ? Math.round(work / count) : work;
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: (String(t.oplata || '')).toLowerCase().includes('оплач')
    };
  }
  if (t.subcontracts && Array.isArray(t.subcontracts) && t.subcontracts.length > 0) {
    t.subcontracts.forEach(function(s) {
      total += Number(s.price_agreed || 0);
    });
    work = total;
    var count = ports || 1;
    unitPrice = count > 0 ? Math.round(work / count) : work;
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: (String(t.oplata || '')).toLowerCase().includes('оплач')
    };
  }

  // 3. Если есть спецификация с заполненными ставками подрядчика
  if (items && items.length > 0 && items.some(function(it){ return (Number(it.price_contractor || it.priceContractor) || 0) > 0; })) {
    items.forEach(function(it) {
      var q = Number(it.quantity) || 1;
      var pr = Number(it.price_contractor || it.priceContractor) || 0;
      var am = Number(it.amount_contractor || it.amountContractor) || (q * pr);
      work += am;
      if (pr > 0 && unitPrice === 0) unitPrice = pr;
      transport += Number(it.distance_km || it.distanceKm) || 0;
    });
    total = work + transport;
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: (String(t.oplata || '')).toLowerCase().includes('оплач')
    };
  } 

  // 4. Если есть явная сумма оплаты из исходного реестра (t.oplata)
  var parsedOplata = 0;
  if (t.oplata) {
    var clean = String(t.oplata).replace(/[^\d.,]/g, '').replace(',', '.');
    parsedOplata = parseFloat(clean) || 0;
  }
  var taskAmt = Number(t.amount || 0);
  if (parsedOplata > 0 && parsedOplata < 500000 && (!taskAmt || parsedOplata <= taskAmt * 1.5)) {
    total = parsedOplata;
    var count = ports || 1;
    unitPrice = count > 0 ? Math.round(total / count) : total;
    work = total;
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: (String(t.oplata || '')).toLowerCase().includes('оплач')
    };
  }

  // 5. Нормативный типовой расчет: применяется ТОЛЬКО для Сбербанка и ТОЛЬКО на малых объемах (до 10 портов)
  var custName = String(t.customer || '').toLowerCase();
  var isSber = custName.includes('сбер') || custName.includes('sber');

  if (t.contractor && isSber && ports > 0 && ports <= 10) {
    unitPrice = ports >= 3 ? 3750 : (ports === 2 ? 4250 : 5000);
    work = ports * unitPrice;
    var custFin = getTaskFinance(t);
    if (custFin.transport > 0) {
      transport = Math.round(custFin.transport * 0.75);
    }
    total = work + transport;
    return {
      unitPrice: unitPrice,
      work: work,
      transport: transport,
      total: total,
      isPaid: false,
      isDefaultSber: true
    };
  }

  // 6. Для всех остальных заказчиков (Судебный Департамент, разовые договоры, тендеры) или крупных объемов:
  // Если условия индивидуально не согласованы — возвращаем 0 (Не оценено), не рисуя фиктивные миллионы!
  return {
    unitPrice: 0,
    work: 0,
    transport: 0,
    total: 0,
    isPaid: false,
    unassigned: true
  };
}
function prBadge(p) {
  var m = {high:['b-red','🔴 Высокий'], medium:['b-orange','🟡 Средний'], low:['b-green','🟢 Низкий']};
  var v = m[p] || ['b-gray', p||'—']; return badge(v[0], v[1]);
}
function calculateTransport(km, customRate) {
  if (!km || km <= 0) return 0;
  if (customRate && customRate > 0) return Math.round(km * 2 * customRate);

  var rate = 0;
  if (km > 200) rate  = 35;
  else if (km > 100) rate = 30;
  else if (km > 50)  rate = 25;
  else if (km > 10)  rate = 15;

  return Math.round(km * 2 * rate);
}
function importBanner() {
  var info = S.importInfo;
  if (info && info.importedFrom) {
    var dt = new Date(info.importedAt).toLocaleString('ru');
    return '<div class="banner banner-ok">' +
      '<div><div class="banner-title">📂 Данные загружены</div>' +
      '<div class="banner-body">' + info.importedFrom + ' &nbsp;·&nbsp; ' + dt + ' &nbsp;·&nbsp; <strong>' + fmtN(info.rowCount) + ' заявок</strong></div></div>' +
      '<button class="btn btn-sm btn-ghost" onclick="go(\'data\')">Обновить</button></div>';
  }
  return '<div class="banner banner-warn">' +
    '<div><div class="banner-title">⚠️ Нет данных</div>' +
    '<div class="banner-body">Загрузите файл Сводные таблицы</div></div>' +
    '<button class="btn btn-sm" onclick="go(\'data\')">Загрузить</button></div>';
}

// ─── PAGE: PROFILE ───────────────────────────────────────────────────────────

function finRow(label, val) {
  return '<tr style="border-bottom:1px solid var(--border)">' +
    '<td style="padding:6px 4px;color:var(--text-2)">' + label + '</td>' +
    '<td style="padding:6px 4px;text-align:right">' + fmtMoney(val) + '</td>' +
  '</tr>';
}

function escHtml(s) {
  if (!s) return '';
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function cleanContractNumber(num) {
  if (!num) return '';
  return String(num).replace(/^[№\s#]+/, '').trim();
}

/**
 * Определение параметров последней загрузки реестра / пакета импорта
 */
function getLatestImportMetrics(tasks) {
  var maxBatchId = 0;
  var maxImportTime = 0;
  if (Array.isArray(tasks)) {
    for (var i = 0; i < tasks.length; i++) {
      var t = tasks[i];
      if (t.importBatchId && t.importBatchId > maxBatchId) {
        maxBatchId = t.importBatchId;
      }
      var d = t.lastImportedAt || t.firstImportedAt || t.createdAt;
      if (d) {
        var ms = new Date(d).getTime();
        if (!isNaN(ms) && ms > maxImportTime) {
          maxImportTime = ms;
        }
      }
    }
  }
  return {
    maxBatchId: maxBatchId > 0 ? maxBatchId : null,
    maxImportTime: maxImportTime > 0 ? maxImportTime : null
  };
}

/**
 * Проверка соответствия заявки выбранному этапу регламента
 * Поддерживает этап "1. Новые (дата последней загрузки)", отбирая заявки,
 * которые только поступили в базу с последним импортом, независимо от даты в Excel.
 */
function isTaskMatchingStage(t, stageKey, latestInfo) {
  if (!stageKey || stageKey === 'all') return true;

  if (stageKey === 'new') {
    // 1. По ID пакета последней загрузки
    if (latestInfo && latestInfo.maxBatchId && t.importBatchId === latestInfo.maxBatchId) {
      if (t.status !== 'cancelled' && t.status !== 'paid' && t.status !== 'done') {
        return true;
      }
    }

    // 2. По временному окну последней загрузки (сессия импорта)
    if (latestInfo && latestInfo.maxImportTime) {
      var tTime = new Date(t.lastImportedAt || t.firstImportedAt || t.createdAt || 0).getTime();
      if (!isNaN(tTime) && Math.abs(latestInfo.maxImportTime - tTime) <= 2 * 3600 * 1000) {
        if (t.status !== 'cancelled' && t.status !== 'paid' && t.status !== 'done') {
          return true;
        }
      }
    }

    // 3. Либо явный статус 'new' / П0
    var ms = String(t.macroStatus || '').toLowerCase().trim();
    if (ms === 'new') {
      return true;
    }

    return false;
  }

  var ms = String(t.macroStatus || '').toLowerCase().trim();
  if (stageKey === 'review') return ms === 'review';
  if (stageKey === 'rejected') return ms === 'rejected' || ms === 'cancelled' || t.status === 'cancelled';
  if (stageKey === 'in_progress') return ms === 'in_progress';
  if (stageKey === 'assigned') return ms === 'assigned';
  if (stageKey === 'install') return ms === 'install' || t.stage === 'install';
  if (stageKey === 'smr_done') return ms === 'smr_done' || ms === 'correction';
  if (stageKey === 'id_in_progress') return ms === 'id_in_progress';
  if (stageKey === 'accepted') return ms === 'accepted' || ms === 'id_delivered' || t.stage === 'acceptance';
  if (stageKey === 'billing') return ms === 'billing';
  if (stageKey === 'paid') return ms === 'paid' || ms === 'archived' || t.status === 'paid' || t.stage === 'payment';

  return ms === stageKey || t.stage === stageKey;
}

// ─── Карта маршрута ──────────────────────────────────────────────────────────

function showModal(title, fields, onSave) {
  var existing = document.getElementById('_mmodal');
  if (existing) existing.remove();

  var rows = fields.map(function(f) {
    var inp;
    if (f.type === 'select') {
      inp = '<select id="mf_' + f.key + '" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-family:inherit;font-size:.9rem;background:#fff">' +
        f.options.map(function(o){ return '<option value="' + o.value + '"' + (o.value == f.value ? ' selected' : '') + '>' + o.label + '</option>'; }).join('') +
      '</select>';
    } else if (f.type === 'textarea') {
      inp = '<textarea id="mf_' + f.key + '" rows="3" placeholder="' + escHtml(f.placeholder||'') + '" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-family:inherit;font-size:.9rem;resize:vertical">' + escHtml(String(f.value||'')) + '</textarea>';
    } else {
      var acWrapperStart = f.autocomplete ? '<div class="modal-ac-wrapper">' : '';
      var acWrapperEnd = f.autocomplete ? '<div id="mf_sugg_' + f.key + '" class="modal-suggest-dropdown" style="display:none"></div></div><div id="mf_badge_' + f.key + '" class="modal-ac-badge" style="display:none"></div>' : '';
      inp = acWrapperStart + '<input id="mf_' + f.key + '" type="' + (f.type||'text') + '" value="' + escHtml(String(f.value||'')) + '" placeholder="' + escHtml(f.placeholder||'') + '" autocomplete="off" style="width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:8px;font-family:inherit;font-size:.9rem">' + acWrapperEnd;
    }
    return '<div style="margin-bottom:.85rem">' +
      '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:5px;text-transform:uppercase;letter-spacing:.03em">' +
        f.label + (f.required ? ' <span style="color:var(--red)">*</span>' : '') +
      '</label>' + inp +
      (f.hint ? '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px">' + f.hint + '</div>' : '') +
      (f.hintId ? '<div id="' + f.hintId + '" style="font-size:.72rem;color:var(--orange);margin-top:4px"></div>' : '') +
    '</div>';
  }).join('');

  var modal = document.createElement('div');
  modal.id = '_mmodal';
  modal.className = 'mob-modal-overlay';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:10000;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';
  modal._extraData = {};

  modal.innerHTML =
    '<div class="mob-modal-card mob-mmodal-card" style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:480px;box-shadow:0 12px 48px rgba(0,0,0,.22);max-height:90vh;overflow-y:auto">' +
      '<div class="mob-mmodal-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1.25rem">' +
        '<div id="_mtitle" style="font-weight:700;font-size:1.05rem">' + title + '</div>' +
        '<button onclick="document.getElementById(\'_mmodal\').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1;padding:0 4px">×</button>' +
      '</div>' +
      rows +
      '<div class="mob-modal-footer mob-mmodal-footer" style="display:flex;gap:.6rem;justify-content:flex-end;margin-top:1.25rem">' +
        '<button onclick="document.getElementById(\'_mmodal\').remove()" class="btn btn-ghost btn-sm">Отмена</button>' +
        '<button id="_msave" class="btn btn-sm">Сохранить</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  // Map of form input elements for easy cross-referencing
  var formInputs = {};
  fields.forEach(function(f) {
    formInputs[f.key] = document.getElementById('mf_' + f.key);
  });

  // Навешиваем onInput колбеки если заданы в полях
  fields.forEach(function(f) {
    if (!f.onInput) return;
    var el = formInputs[f.key];
    if (el) el.addEventListener('input', function() { f.onInput(el.value); });
  });

  // Навешиваем автодополнение autocomplete
  fields.forEach(function(f) {
    if (!f.autocomplete) return;
    var ac = f.autocomplete;
    var inp = formInputs[f.key];
    var suggBox = document.getElementById('mf_sugg_' + f.key);
    var badgeBox = document.getElementById('mf_badge_' + f.key);
    if (!inp || !suggBox) return;

    var timer = null;
    var activeIdx = -1;
    var currentItems = [];

    function hideSugg() {
      suggBox.style.display = 'none';
      suggBox.innerHTML = '';
      activeIdx = -1;
      currentItems = [];
    }

    function renderSuggList(items) {
      currentItems = items || [];
      activeIdx = -1;
      if (!currentItems.length) {
        suggBox.innerHTML = '<div class="modal-suggest-empty">Ничего не найдено в базе</div>';
        suggBox.style.display = 'block';
        return;
      }
      var html = currentItems.map(function(item, idx) {
        var itemBody = ac.renderItem ? ac.renderItem(item) : ('<div style="font-weight:600">' + escHtml(ac.getValue ? ac.getValue(item) : (item.name || item.title || '')) + '</div>');
        return '<div class="modal-suggest-item" data-idx="' + idx + '">' + itemBody + '</div>';
      }).join('');
      suggBox.innerHTML = html;
      suggBox.style.display = 'block';

      var itemEls = suggBox.querySelectorAll('.modal-suggest-item');
      itemEls.forEach(function(el) {
        var idx = parseInt(el.getAttribute('data-idx'));
        el.addEventListener('mouseenter', function() {
          highlightIdx(idx);
        });
        el.addEventListener('mousedown', function(e) {
          e.preventDefault();
          selectItem(currentItems[idx]);
        });
      });
    }

    function highlightIdx(idx) {
      activeIdx = idx;
      var itemEls = suggBox.querySelectorAll('.modal-suggest-item');
      itemEls.forEach(function(el, i) {
        if (i === activeIdx) {
          el.classList.add('is-active');
          if (el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
        } else {
          el.classList.remove('is-active');
        }
      });
    }

    function selectItem(item) {
      if (!item) return;
      var val = ac.getValue ? ac.getValue(item) : (item.name || item.title || '');
      inp.value = val;
      hideSugg();

      if (badgeBox) {
        var text = ac.badgeText ? ac.badgeText(item) : ('✓ Выбрано: <b>' + escHtml(val) + '</b>');
        badgeBox.innerHTML = '<span>' + text + '</span>' +
          '<button type="button" class="modal-ac-badge-reset">Сбросить</button>';
        badgeBox.style.display = 'flex';
        var resetBtn = badgeBox.querySelector('.modal-ac-badge-reset');
        if (resetBtn) {
          resetBtn.addEventListener('click', function() {
            badgeBox.style.display = 'none';
            badgeBox.innerHTML = '';
            delete modal._extraData[f.key + '_selected'];
            if (ac.onClear) ac.onClear(formInputs, modal);
            inp.focus();
          });
        }
      }

      modal._extraData[f.key + '_selected'] = item;
      if (ac.onSelect) {
        ac.onSelect(item, formInputs, modal);
      }
    }

    inp.addEventListener('input', function() {
      clearTimeout(timer);
      var q = inp.value.trim();
      var minChars = ac.minChars != null ? ac.minChars : 2;

      // Если изменили текст после выбора — сбрасываем бейдж
      if (badgeBox && badgeBox.style.display !== 'none') {
        badgeBox.style.display = 'none';
        badgeBox.innerHTML = '';
        delete modal._extraData[f.key + '_selected'];
        if (ac.onClear) ac.onClear(formInputs, modal);
      }

      if (q.length < minChars) {
        hideSugg();
        return;
      }

      timer = setTimeout(function() {
        var res = ac.search(q);
        if (res && typeof res.then === 'function') {
          res.then(function(items) {
            if (inp.value.trim() === q) {
              renderSuggList(items);
            }
          }).catch(function(e) {
            console.error('Autocomplete search error:', e);
            hideSugg();
          });
        } else if (Array.isArray(res)) {
          renderSuggList(res);
        }
      }, ac.debounceMs || 180);
    });

    inp.addEventListener('keydown', function(e) {
      if (suggBox.style.display !== 'none' && currentItems.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          var next = activeIdx + 1;
          if (next >= currentItems.length) next = 0;
          highlightIdx(next);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          var prev = activeIdx - 1;
          if (prev < 0) prev = currentItems.length - 1;
          highlightIdx(prev);
          return;
        }
        if (e.key === 'Enter') {
          if (activeIdx >= 0 && activeIdx < currentItems.length) {
            e.preventDefault();
            e.stopPropagation();
            selectItem(currentItems[activeIdx]);
            return;
          }
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          hideSugg();
          return;
        }
      }
    });

    inp.addEventListener('blur', function() {
      setTimeout(function() {
        hideSugg();
      }, 200);
    });
  });

  // Закрытие выпадающих списков при клике вне
  document.addEventListener('click', function onDocClick(e) {
    if (!document.getElementById('_mmodal')) {
      document.removeEventListener('click', onDocClick);
      return;
    }
    fields.forEach(function(f) {
      if (!f.autocomplete) return;
      var el = formInputs[f.key];
      var wrap = el ? el.closest('.modal-ac-wrapper') : null;
      if (wrap && !wrap.contains(e.target)) {
        var box = document.getElementById('mf_sugg_' + f.key);
        if (box) box.style.display = 'none';
      }
    });
  });

  document.getElementById('_msave').onclick = function() {
    var data = {};
    var ok = true;
    fields.forEach(function(f) {
      var el = formInputs[f.key];
      if (!el) return;
      data[f.key] = el.value.trim !== undefined ? el.value.trim() : el.value;
      if (f.required && !data[f.key]) {
        el.style.borderColor = 'var(--red)';
        el.focus();
        ok = false;
      }
    });
    if (!ok) return;
    if (modal._extraData) {
      Object.assign(data, modal._extraData);
    }
    modal.remove();
    onSave(data, modal);
  };

  modal.addEventListener('keydown', function(e){
    if (e.key === 'Escape') modal.remove();
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') {
      var openDropdown = modal.querySelector('.modal-suggest-dropdown:not([style*="display: none"]):not([style*="display:none"])');
      if (openDropdown && openDropdown.querySelector('.modal-suggest-item.is-active')) {
        return;
      }
      var btn = document.getElementById('_msave');
      if (btn) btn.click();
    }
  });

  setTimeout(function(){
    var el = formInputs[fields[0].key];
    if (el) { el.focus(); if (el.select) el.select(); }
  }, 60);
}

// Диалог подтверждения вместо confirm()
function showConfirm(msg, onYes, onNo, options) {
  options = options || {};
  var modal = document.createElement('div');
  modal.className = 'app-confirm-overlay';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', 'Подтверждение действия');

  var card = document.createElement('div');
  card.className = 'app-confirm-card';
  var text = document.createElement('div');
  text.className = 'app-confirm-message';
  text.textContent = String(msg || '');
  var actions = document.createElement('div');
  actions.className = 'app-confirm-actions';
  var noButton = document.createElement('button');
  noButton.type = 'button';
  noButton.className = 'btn btn-ghost btn-sm app-confirm-cancel';
  noButton.textContent = options.noText || 'Отмена';
  var yesButton = document.createElement('button');
  yesButton.type = 'button';
  yesButton.className = 'btn btn-sm app-confirm-yes';
  yesButton.textContent = options.yesText || 'Удалить';
  actions.appendChild(noButton);
  actions.appendChild(yesButton);
  card.appendChild(text);
  card.appendChild(actions);
  modal.appendChild(card);
  document.body.appendChild(modal);

  var settled = false;
  function close() {
    modal.remove();
    document.removeEventListener('keydown', onKeyDown);
  }
  function cancel() {
    if (settled) return;
    settled = true;
    close();
    if (typeof onNo === 'function') onNo();
  }
  function accept() {
    if (settled) return;
    settled = true;
    close();
    if (typeof onYes === 'function') onYes();
  }
  function onKeyDown(e) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    cancel();
  }

  noButton.addEventListener('click', cancel);
  yesButton.addEventListener('click', accept);
  modal.addEventListener('click', function(e) { if (e.target === modal) cancel(); });
  document.addEventListener('keydown', onKeyDown);
  setTimeout(function() { yesButton.focus(); }, 60);
}

function confirmAction(msg) {
  var isMobile = window.matchMedia('(max-width: 768px)').matches ||
    document.body.classList.contains('is-native-phone') ||
    document.body.classList.contains('in-phone-frame');
  if (!isMobile) return Promise.resolve(window.confirm(msg));
  return new Promise(function(resolve) {
    showConfirm(msg, function() { resolve(true); }, function() { resolve(false); }, {
      yesText: 'Подтвердить',
      noText: 'Отмена'
    });
  });
}

// Исправление кракозябр (Latin-1 mojibake -> UTF-8 русский текст)
function fixMojibake(str) {
  if (!str || typeof str !== 'string') return '';
  try {
    if (/[\u00C0-\u00FF]/.test(str)) {
      var bytes = new Uint8Array(str.length);
      for (var i = 0; i < str.length; i++) {
        bytes[i] = str.charCodeAt(i) & 0xff;
      }
      var decoded = new TextDecoder('utf-8').decode(bytes);
      if (!decoded.includes('\uFFFD') && /[\u0400-\u04FF]/.test(decoded)) {
        return decoded;
      }
    }
  } catch(e) {}
  return str;
}
window.fixMojibake = fixMojibake;

// Добавление токена авторизации к локальным URL для iframe, прямой загрузки или window.open
function withAuthToken(url) {
  if (!url || typeof url !== 'string') return url || '';
  var apiBase = (typeof window !== 'undefined' && window.STOCKEASY_API_BASE) ? String(window.STOCKEASY_API_BASE).replace(/\/+$/, '') : '';
  if (apiBase && (url.startsWith('/api') || url.startsWith('/uploads'))) {
    url = apiBase + url;
  }
  var token = (window.S && window.S.token) || localStorage.getItem('token') || '';
  if (!token) return url;

  // Не добавляем токен к сторонним внешним доменам (Yandex, Mail, Google и т.д.)
  if (/^https?:\/\//i.test(url)) {
    try {
      var parsed = new URL(url, window.location.origin);
      var apiOrigin = '';
      if (apiBase) {
        try { apiOrigin = new URL(apiBase).origin; } catch (e2) {}
      }
      if (parsed.origin !== window.location.origin && (!apiOrigin || parsed.origin !== apiOrigin)) {
        return url;
      }
    } catch (e) {
      return url;
    }
  }

  // Не трогаем blob: и data: ссылки
  if (/^(blob|data):/i.test(url)) {
    return url;
  }

  // Отделяем хэш (#page=3 и т.д.)
  var hashIdx = url.indexOf('#');
  var baseAndQuery = hashIdx !== -1 ? url.slice(0, hashIdx) : url;
  var hash = hashIdx !== -1 ? url.slice(hashIdx) : '';

  // Если токен уже есть, не дублируем
  if (/[?&]token=/.test(baseAndQuery)) {
    return url;
  }

  var sep = baseAndQuery.indexOf('?') === -1 ? '?' : '&';
  return baseAndQuery + sep + 'token=' + encodeURIComponent(token) + hash;
}
window.withAuthToken = withAuthToken;

// Сохранение Blob на диск / открытие на Android через Native FileProvider мост
function saveBlobFile(blob, filename, mimeType) {
  var safeName = filename || 'document';
  var resolvedMime = mimeType || (blob && blob.type) || 'application/octet-stream';

  if (typeof window !== 'undefined' &&
      window.StockeasyNativeFiles &&
      typeof window.StockeasyNativeFiles.saveAndOpenBase64 === 'function') {
    return new Promise(function(resolve, reject) {
      var reader = new FileReader();
      reader.onload = function() {
        try {
          var dataUrl = String(reader.result || '');
          var commaIdx = dataUrl.indexOf(',');
          var base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
          var rawRes = window.StockeasyNativeFiles.saveAndOpenBase64(base64, safeName, resolvedMime);
          var parsed = { ok: true };
          if (typeof rawRes === 'string' && rawRes.trim()) {
            try { parsed = JSON.parse(rawRes); } catch (e) {}
          }
          if (parsed && parsed.ok === false) {
            var errMsg = parsed.error || 'Не удалось открыть файл';
            if (typeof showToast === 'function') showToast(errMsg, 'error');
            reject(new Error(errMsg));
            return;
          }
          if (typeof showToast === 'function') {
            showToast('Файл открыт: ' + safeName, 'success');
          }
          resolve(parsed);
        } catch (err) {
          if (typeof showToast === 'function') {
            showToast('Ошибка сохранения файла: ' + err.message, 'error');
          }
          reject(err);
        }
      };
      reader.onerror = function() {
        var err = new Error('Не удалось прочитать файл для сохранения');
        if (typeof showToast === 'function') showToast(err.message, 'error');
        reject(err);
      };
      reader.readAsDataURL(blob);
    });
  }

  var bUrl = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = bUrl;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function() { URL.revokeObjectURL(bUrl); }, 15000);
  if (typeof showToast === 'function') {
    showToast('Файл успешно скачан: ' + safeName, 'success');
  }
  return Promise.resolve({ ok: true, filename: safeName });
}
window.saveBlobFile = saveBlobFile;

// Авторизованное скачивание файла через fetch (Blob) с корректным именем из Content-Disposition
function downloadAuthFile(url, defaultFilename) {
  if (!url) return Promise.resolve();
  var authUrl = withAuthToken(url);
  var token = (window.S && window.S.token) || localStorage.getItem('token') || '';

  if (typeof showToast === 'function') {
    showToast('Скачивание файла...', 'info');
  }

  return fetch(authUrl, {
    headers: token ? { 'Authorization': 'Bearer ' + token } : {}
  })
    .then(function(res) {
      if (!res.ok) {
        return res.json().catch(function(){ return { error: 'Статус сервера ' + res.status }; }).then(function(err){
          throw new Error(err.error || ('Ошибка загрузки файла (' + res.status + ')'));
        });
      }
      var disposition = res.headers.get('Content-Disposition') || '';
      var filename = defaultFilename || 'document';
      var matchUtf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      if (matchUtf8 && matchUtf8[1]) {
        try { filename = decodeURIComponent(matchUtf8[1]); } catch(e) {}
      } else {
        var matchAscii = disposition.match(/filename="?([^";]+)"?/i);
        if (matchAscii && matchAscii[1]) {
          filename = matchAscii[1];
        }
      }
      return res.blob().then(function(blob) {
        return saveBlobFile(blob, filename, blob.type);
      });
    })
    .catch(function(err) {
      if (typeof showToast === 'function') {
        showToast('Ошибка скачивания файла: ' + err.message, 'error');
      } else {
        alert('Ошибка скачивания файла: ' + err.message);
      }
    });
}
window.downloadAuthFile = downloadAuthFile;

// ─── Функции маршрутов ────────────────────────────────────────────────────────