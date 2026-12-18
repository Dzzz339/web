// public/js/schemeEditor.js
// Графический редактор исполнительных схем трасс СКС и розеток (HTML5 Canvas)
// Полная сквозная интеграция с карточкой заявки, вложениями и Альбомом ИД (PDF/Excel)

(function() {
  'use strict';

  function seIc(name, cls) {
    if (typeof window !== 'undefined' && typeof window.uiIcon === 'function') {
      return window.uiIcon(name, cls);
    }
    var svg = (typeof ICONS !== 'undefined' && ICONS[name]) ? ICONS[name] : '';
    return svg ? ('<span class="se-ic' + (cls ? (' ' + cls) : '') + '" aria-hidden="true">' + svg + '</span>') : '';
  }

  var _state = {
    taskId: null,
    canvas: null,
    ctx: null,
    width: 1400,
    height: 900,
    mode: 'line', // 'pencil', 'line', 'rect', 'outlet', 'cabinet', 'text', 'eraser'
    color: '#1d4ed8', // Cat 5e синий
    lineWidth: 3,
    showGrid: true,
    gridSize: 25,
    isDrawing: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    backgroundImage: null, // подложка БТИ / эвакуации
    undoStack: [],
    redoStack: [],
    maxUndo: 25,
    outletCounter: 1,
    taskData: null,
    zoom: 1,
    panX: 0,
    panY: 0,
    pinchDist: 0,
    pinchMidX: 0,
    pinchMidY: 0,
    taskAttachments: [],
    backdropCandidates: [],
    pdfDoc: null,
    pdfPage: 1,
    pdfNumPages: 0,
    pdfLabel: ''
  };

  var _pdfJsPromise = null;

  function _apiBase() {
    return (typeof window !== 'undefined' && typeof window.STOCKEASY_API_BASE === 'string' && window.STOCKEASY_API_BASE)
      ? window.STOCKEASY_API_BASE.replace(/\/+$/, '')
      : '';
  }

  function _attachmentFileUrl(att) {
    if (!att || !att.id) return '';
    var rel = (att.from_contract && att.contract_id)
      ? ('/api/contracts/' + encodeURIComponent(att.contract_id) + '/attachments/' + encodeURIComponent(att.id) + '/download')
      : ('/api/attachments/' + encodeURIComponent(att.id) + '/file');
    if (typeof window.withAuthToken === 'function') return window.withAuthToken(rel);
    return _apiBase() + rel;
  }

  function _ensurePdfJs() {
    if (typeof window !== 'undefined' && window.pdfjsLib && window.pdfjsLib.getDocument) {
      return Promise.resolve(window.pdfjsLib);
    }
    if (_pdfJsPromise) return _pdfJsPromise;
    _pdfJsPromise = new Promise(function(resolve, reject) {
      if (typeof document === 'undefined') { reject(new Error('No document')); return; }
      var script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
      script.async = true;
      script.onload = function() {
        if (window.pdfjsLib && window.pdfjsLib.getDocument) {
          if (window.pdfjsLib.GlobalWorkerOptions) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
          }
          resolve(window.pdfjsLib);
        } else {
          _pdfJsPromise = null;
          reject(new Error('pdfjsLib not initialized'));
        }
      };
      script.onerror = function() {
        _pdfJsPromise = null;
        reject(new Error('Не удалось загрузить PDF-рендерер'));
      };
      document.head.appendChild(script);
    });
    return _pdfJsPromise;
  }

  function _isMobScheme() {
    return typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive();
  }

  function _rankBackdropAttachments(atts) {
    if (!Array.isArray(atts)) return [];
    var planRe = /схем|план|порт|бти|черт|располож|plan|scheme|floor|layout|скс/i;
    var scored = [];
    atts.forEach(function(a, idx) {
      if (!a || !a.id) return;
      var t = String(a.type || a.category || '').toLowerCase();
      var nm = String(a.original_name || '');
      var cm = String(a.comment || '');
      var mime = String(a.mime_type || '').toLowerCase();
      var isPdf = mime === 'application/pdf' || /\.pdf$/i.test(nm);
      var isImg = mime.indexOf('image/') === 0 || /\.(png|jpe?g|webp|gif|bmp)$/i.test(nm);
      if (!isPdf && !isImg) return;
      if (t === 'photo_report') return;

      var tier = 3;
      if (t === 'scheme') tier = 1;
      else if (t === 'project' || t === 'plan' || planRe.test(nm + ' ' + cm)) tier = 2;
      else if (t === 'tz' || t === 'order_pdf' || isPdf || isImg) tier = 3;

      scored.push({ att: a, tier: tier, isPdf: isPdf, isImg: isImg, idx: idx });
    });
    scored.sort(function(x, y) {
      if (x.tier !== y.tier) return x.tier - y.tier;
      var da = x.att.created_at ? Date.parse(x.att.created_at) || 0 : 0;
      var db = y.att.created_at ? Date.parse(y.att.created_at) || 0 : 0;
      if (db !== da) return db - da;
      return x.idx - y.idx;
    });
    return scored.map(function(s) {
      s.att._backdropTier = s.tier;
      s.att._isPdf = s.isPdf;
      return s.att;
    });
  }

  function _updatePdfPager() {
    var wrap = document.getElementById('_scheme_canvas_wrap');
    var old = document.getElementById('_scheme_pdf_pager');
    if (old) old.remove();
    if (!wrap || !_state.pdfDoc || !_state.pdfNumPages || _state.pdfNumPages <= 1) return;

    var bar = document.createElement('div');
    bar.id = '_scheme_pdf_pager';
    bar.className = 'mob-scheme-pdf-pager';
    bar.innerHTML =
      '<button type="button" id="_scheme_pdf_prev"' + (_state.pdfPage <= 1 ? ' disabled' : '') + '>◀</button>' +
      '<span>Стр. ' + _state.pdfPage + ' / ' + _state.pdfNumPages + '</span>' +
      '<button type="button" id="_scheme_pdf_next"' + (_state.pdfPage >= _state.pdfNumPages ? ' disabled' : '') + '>▶</button>';
    wrap.appendChild(bar);

    var prev = document.getElementById('_scheme_pdf_prev');
    var next = document.getElementById('_scheme_pdf_next');
    if (prev) prev.onclick = function() {
      if (_state.pdfPage > 1) _renderPdfPageAsBackdrop(_state.pdfDoc, _state.pdfPage - 1, _state.pdfLabel);
    };
    if (next) next.onclick = function() {
      if (_state.pdfPage < _state.pdfNumPages) _renderPdfPageAsBackdrop(_state.pdfDoc, _state.pdfPage + 1, _state.pdfLabel);
    };
  }

  function _applyImageAsBackdrop(img, opts) {
    if (!img) return;
    var nw = img.naturalWidth || img.width || 1400;
    var nh = img.naturalHeight || img.height || 900;
    var maxNative = Math.max(nw, nh) || 1400;
    var targetMax = Math.min(1400, Math.max(900, maxNative));
    var ratio = targetMax / maxNative;
    var w = Math.max(320, Math.round(nw * ratio));
    var h = Math.max(320, Math.round(nh * ratio));

    _state.width = w;
    _state.height = h;
    _state.backgroundImage = img;
    _state.zoom = 1;
    _state.panX = 0;
    _state.panY = 0;

    var stage = document.getElementById('_scheme_canvas_stage');
    if (stage) stage.style.transform = '';

    if (_state.canvas) {
      _state.canvas.width = w;
      _state.canvas.height = h;
      _state.canvas.setAttribute('data-backdrop-loaded', '1');
    }

    if (!opts || opts.hideGrid !== false) {
      _state.showGrid = false;
      var gridCb = document.getElementById('_scheme_grid_checkbox');
      if (gridCb) gridCb.checked = false;
    }

    _redrawAll();
    _saveSnapshot();
  }

  function _renderPdfPageAsBackdrop(pdfDoc, pageNum, sourceLabel, opts) {
    return pdfDoc.getPage(pageNum).then(function(page) {
      var vp1 = page.getViewport({ scale: 1 });
      var scale = 1400 / Math.max(vp1.width || 1000, vp1.height || 1000, 1);
      scale = Math.max(0.8, Math.min(2.5, scale));
      var vp = page.getViewport({ scale: scale });
      var cv = document.createElement('canvas');
      cv.width = Math.round(vp.width);
      cv.height = Math.round(vp.height);
      return page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function() {
        return new Promise(function(resolve) {
          var img = new Image();
          img.onload = function() {
            _state.pdfDoc = pdfDoc;
            _state.pdfPage = pageNum;
            _state.pdfNumPages = pdfDoc.numPages || 1;
            _state.pdfLabel = sourceLabel || '';
            _applyImageAsBackdrop(img, opts);
            _updatePdfPager();
            resolve(true);
          };
          img.src = cv.toDataURL('image/png');
        });
      });
    });
  }

  function _loadPdfArrayBufferAsBackdrop(buf, sourceLabel, opts) {
    return _ensurePdfJs().then(function(pdfjs) {
      return pdfjs.getDocument({ data: buf }).promise;
    }).then(function(pdf) {
      return _renderPdfPageAsBackdrop(pdf, 1, sourceLabel, opts);
    }).catch(function(err) {
      if (!opts || !opts.silent) {
        if (typeof showToast === 'function') showToast('Не удалось открыть PDF как подложку — выберите фото/скриншот плана', 'warning');
      }
      throw err;
    });
  }

  function _loadAttachmentAsBackdrop(att, opts) {
    if (!att || !att.id) return Promise.resolve(false);
    var url = _attachmentFileUrl(att);
    var token = (window.S && window.S.token) || (typeof localStorage !== 'undefined' ? localStorage.getItem('token') : '') || '';
    var headers = token ? { 'Authorization': 'Bearer ' + token } : {};
    var isPdf = (att.mime_type === 'application/pdf') || /\.pdf$/i.test(att.original_name || '');

    return fetch(url, { headers: headers }).then(function(res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (isPdf) {
        return res.arrayBuffer().then(function(buf) {
          return _loadPdfArrayBufferAsBackdrop(buf, att.original_name || 'План.pdf', opts);
        });
      }
      return res.blob().then(function(blob) {
        return new Promise(function(resolve, reject) {
          var objUrl = URL.createObjectURL(blob);
          var img = new Image();
          img.onload = function() {
            _state.pdfDoc = null;
            _state.pdfPage = 1;
            _state.pdfNumPages = 0;
            _updatePdfPager();
            _applyImageAsBackdrop(img, opts);
            try { URL.revokeObjectURL(objUrl); } catch (e) {}
            if (!opts || !opts.silent) {
              if (typeof showToast === 'function') showToast('✓ Подложка применена: ' + (att.original_name || 'план'), 'success');
            }
            resolve(true);
          };
          img.onerror = function() {
            try { URL.revokeObjectURL(objUrl); } catch (e) {}
            reject(new Error('Image decode failed'));
          };
          img.src = objUrl;
        });
      });
    });
  }

  /**
   * Открыть графический редактор схемы СКС
   * @param {string} taskId
   */
  window.openSchemeEditor = function(taskId) {
    _state.taskId = taskId;
    _state.taskData = (window.S && window.S.tasks) ? window.S.tasks.find(function(t) { return String(t.id) === String(taskId); }) : null;
    _state.undoStack = [];
    _state.redoStack = [];
    _state.backgroundImage = null;
    _state.outletCounter = 1;
    _state.mode = 'line';
    _state.color = '#ea580c';
    _state.showGrid = true;
    _state.width = 1400;
    _state.height = 900;
    _state.zoom = 1;
    _state.panX = 0;
    _state.panY = 0;
    _state.taskAttachments = [];
    _state.backdropCandidates = [];
    _state.pdfDoc = null;
    _state.pdfPage = 1;
    _state.pdfNumPages = 0;
    var isMob = _isMobScheme();

    // Удаляем предыдущую модалку, если осталась
    var old = document.getElementById('_scheme_editor_modal');
    if (old) old.remove();

    var modal = document.createElement('div');
    modal.id = '_scheme_editor_modal';
    modal.className = 'modal-overlay' + (isMob ? ' mob-scheme-active' : '');
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.85);z-index:999999;display:flex;flex-direction:column;padding:0;overflow:hidden;backdrop-filter:blur(4px)';

    modal.innerHTML = 
      '<div style="display:flex;flex-direction:column;width:100%;height:100vh;background:#f8fafc;overflow:hidden">' +
        // 1. Верхний заголовок и основные кнопки
        '<header class="mob-scheme-hdr" style="display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:#0f172a;color:#fff;border-bottom:1px solid #334155;flex-wrap:wrap;gap:8px">' +
          '<div class="mob-scheme-hdr-title" style="display:flex;align-items:center;gap:8px;min-width:0;max-width:100%">' +
            seIc('ruler', 'se-ic-lg') +
            '<div style="min-width:0">' +
              '<div style="font-weight:700;font-size:.95rem;letter-spacing:.2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Схема · № ' + escHtml(taskId) + '</div>' +
              '<div class="scheme-desk-only" style="font-size:.76rem;color:#94a3b8">' + escHtml((_state.taskData && _state.taskData.address) || 'Чертеж помещения, трасс кабеля и розеток') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="mob-scheme-hdr-actions" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%">' +
            '<button type="button" class="btn btn-sm scheme-desk-only" id="_scheme_task_bg_btn" style="background:#334155;color:#fff;cursor:pointer;font-size:.82rem;font-weight:600;display:inline-flex;align-items:center;gap:5px" title="Выбрать план/схему из вложений заявки">' + seIc('folder', 'se-ic-sm') + ' Из заявки</button>' +
            '<label class="btn btn-sm scheme-desk-only" style="background:#334155;color:#fff;cursor:pointer;font-size:.82rem;font-weight:600;display:inline-flex;align-items:center;gap:5px" title="Загрузить фото/план помещения (БТИ, план эвакуации) в качестве подложки">' +
              '<span style="display:inline-flex;align-items:center;gap:5px">' + seIc('image', 'se-ic-sm') + ' Подложка (план БТИ)</span>' +
              '<input type="file" id="_scheme_backdrop_input" accept="image/*,application/pdf,.pdf" style="display:none">' +
            '</label>' +
            '<button type="button" class="btn btn-sm" id="_scheme_undo_btn" style="background:#334155;color:#fff;font-size:.82rem" title="Отменить последнее действие (Ctrl+Z)">' + seIc('undo', 'se-ic-sm') + '</button>' +
            '<button type="button" class="btn btn-sm scheme-desk-only" id="_scheme_clear_btn" style="background:#475569;color:#fff;font-size:.82rem" title="Очистить холст">' + seIc('trash', 'se-ic-sm') + ' Очистить</button>' +
            '<button type="button" class="btn btn-sm" id="_scheme_save_btn" style="background:#16a34a;color:#fff;font-weight:700;font-size:.82rem;padding:6px 12px;box-shadow:0 2px 8px rgba(22,163,74,0.4);--ic-accent:#FFE4D0" title="Сохранить схему в заявку (будет вшита в Альбом ИД)">' + seIc('save', 'se-ic-sm') + ' Сохранить</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" id="_scheme_close_btn" style="color:#94a3b8;font-size:1.2rem;padding:2px 8px;line-height:1" title="Закрыть редактор">✕</button>' +
          '</div>' +
        '</header>' +

        // 2. Панель инструментов (Toolbar — сворачивается на мобильном в нижнюю панель)
        '<div class="scheme-desk-only" style="display:flex;justify-content:space-between;align-items:center;padding:8px 20px;background:#ffffff;border-bottom:1.5px solid #e2e8f0;flex-wrap:wrap;gap:12px;box-shadow:0 1px 4px rgba(0,0,0,0.03)">' +
          // Режимы рисования
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%">' +
            '<span style="font-size:.76rem;font-weight:700;color:#64748b;text-transform:uppercase;margin-right:4px">Инструменты:</span>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="line" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Прямая линия (ровная трасса СКС)">' + seIc('ruler', 'se-ic-xs') + ' Линия</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="pencil" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Карандаш (свободная трасса кабеля)">' + seIc('edit', 'se-ic-xs') + ' Карандаш</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="rect" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Комната / стена / стол">⬜ Комната</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="outlet" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Штамп информационной розетки 2xRJ45">' + seIc('portPlug', 'se-ic-xs') + ' Розетка RJ-45</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="cabinet" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Штамп телеком-шкафа (ТКШ)">🗄️ Шкаф ТКШ</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="text" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Подписать помещение / кабинет">🔤 Текст</button>' +
            '<button type="button" class="btn btn-sm _scheme_tool_btn" data-mode="eraser" style="font-size:.8rem;padding:4px 10px;font-weight:600" title="Ластик">🧹 Ластик</button>' +
          '</div>' +

          // Цвета и толщина
          '<div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;max-width:100%">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%">' +
              '<span style="font-size:.76rem;font-weight:700;color:#64748b;text-transform:uppercase">Тип линии:</span>' +
              '<button type="button" class="_scheme_color_btn active" data-color="#1d4ed8" style="width:24px;height:24px;border-radius:50%;background:#1d4ed8;border:2px solid #fff;box-shadow:0 0 0 2px #1d4ed8;cursor:pointer" title="Витая пара Cat 5e/6 (Синий)"></button>' +
              '<button type="button" class="_scheme_color_btn" data-color="#16a34a" style="width:24px;height:24px;border-radius:50%;background:#16a34a;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;cursor:pointer" title="Запас / Резерв (Зеленый)"></button>' +
              '<button type="button" class="_scheme_color_btn" data-color="#ea580c" style="width:24px;height:24px;border-radius:50%;background:#ea580c;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;cursor:pointer" title="Оптика / Магистраль (Оранжевый)"></button>' +
              '<button type="button" class="_scheme_color_btn" data-color="#0f172a" style="width:24px;height:24px;border-radius:50%;background:#0f172a;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;cursor:pointer" title="Стены / Перегородки (Черный)"></button>' +
              '<button type="button" class="_scheme_color_btn" data-color="#dc2626" style="width:24px;height:24px;border-radius:50%;background:#dc2626;border:2px solid #fff;box-shadow:0 0 0 1px #cbd5e1;cursor:pointer" title="Электропитание / Опасность (Красный)"></button>' +
            '</div>' +

            '<div style="display:flex;align-items:center;gap:6px">' +
              '<span style="font-size:.76rem;font-weight:700;color:#64748b;text-transform:uppercase">Толщина:</span>' +
              '<select id="_scheme_width_select" style="font-size:.8rem;padding:3px 8px;border-radius:6px;border:1px solid #cbd5e1;font-weight:600">' +
                '<option value="2">2 px (тонкая)</option>' +
                '<option value="4" selected>4 px (нормальная)</option>' +
                '<option value="7">7 px (жирная)</option>' +
                '<option value="12">12 px (трасса-короб)</option>' +
              '</select>' +
            '</div>' +

            '<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:.82rem;font-weight:600;color:#475569">' +
              '<input type="checkbox" id="_scheme_grid_checkbox" checked> <span>Сетка</span>' +
            '</label>' +
          '</div>' +
        '</div>' +

        // 3. Рабочая область с холстом (Canvas workspace)
        '<div id="_scheme_canvas_wrap" style="flex:1;overflow:auto;display:flex;align-items:center;justify-content:center;background:#cbd5e1;padding:20px;position:relative">' +
          '<div id="_scheme_canvas_stage" style="box-shadow:0 12px 36px rgba(0,0,0,0.25);border-radius:6px;background:#fff;line-height:0;position:relative;transform-origin:center center">' +
            '<canvas id="_scheme_canvas" width="' + _state.width + '" height="' + _state.height + '" style="display:block;cursor:crosshair;border-radius:6px"></canvas>' +
            // Нижний штамп по ГОСТу в правом нижнем углу холста (водяной блок)
            '<div id="_scheme_stamp" class="scheme-desk-only" style="position:absolute;bottom:0;right:0;width:340px;background:rgba(255,255,255,0.95);border-top:1.5px solid #0f172a;border-left:1.5px solid #0f172a;padding:8px 12px;font-family:sans-serif;font-size:11px;color:#0f172a;line-height:1.35;pointer-events:none;border-bottom-right-radius:6px">' +
              '<div style="font-weight:800;font-size:12px;border-bottom:1px solid #cbd5e1;padding-bottom:3px;margin-bottom:3px;text-transform:uppercase">Исполнительная схема трасс СКС</div>' +
              '<div>Заказчик: <b>' + escHtml((_state.taskData && _state.taskData.customer) || 'ПАО Сбербанк') + '</b></div>' +
              '<div>Объект: <b>' + escHtml((_state.taskData && _state.taskData.address) || '—') + '</b></div>' +
              '<div style="display:flex;justify-content:space-between;margin-top:2px;font-size:10px;color:#475569">' +
                '<span>Заявка № ' + escHtml(taskId) + '</span>' +
                '<span>Лист 5 (ИД-05)</span>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
        // 4. Мобильная компактная нижняя панель инструментов (Этап 1: трассы + порты + подложка)
        '<div class="mob-scheme-dock" id="_mob_scheme_dock">' +
          '<button type="button" class="mob-scheme-dock-btn active" data-mob-mode="line">' + seIc('ruler', 'se-ic-xs') + ' Трасса</button>' +
          '<button type="button" class="mob-scheme-dock-btn" data-mob-mode="outlet" id="_mob_scheme_port_btn">' + seIc('portPlug', 'se-ic-xs') + ' Порт #1</button>' +
          '<button type="button" class="mob-scheme-dock-btn" id="_mob_scheme_bg_btn">' + seIc('image', 'se-ic-xs') + ' План</button>' +
          '<button type="button" class="mob-scheme-dock-btn" id="_mob_scheme_color_btn">' + seIc('palette', 'se-ic-xs') + ' Цвет</button>' +
          '<button type="button" class="mob-scheme-dock-btn" id="_mob_scheme_more_btn">⋯ Ещё</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(modal);

    _initCanvas();
    _bindEvents();
    _checkAndLoadExistingScheme(taskId);
  };

  function _initCanvas() {
    _state.canvas = document.getElementById('_scheme_canvas');
    if (!_state.canvas) return;
    _state.ctx = _state.canvas.getContext('2d');
    _redrawAll();
    _saveSnapshot();
  }

  function _redrawAll() {
    var ctx = _state.ctx;
    var w = _state.width;
    var h = _state.height;

    ctx.clearRect(0, 0, w, h);

    // Белый фон
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    // Подложка (план БТИ), если есть
    if (_state.backgroundImage) {
      try {
        ctx.drawImage(_state.backgroundImage, 0, 0, w, h);
      } catch (e) {
        console.error('Error drawing background:', e);
      }
    }

    // Сетка (если включена)
    if (_state.showGrid) {
      ctx.save();
      ctx.strokeStyle = '#f1f5f9';
      ctx.lineWidth = 1;
      var step = _state.gridSize;
      ctx.beginPath();
      for (var x = step; x < w; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
      }
      for (var y = step; y < h; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
      }
      ctx.stroke();

      // Усиленная сетка 100px
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      for (var x2 = step * 4; x2 < w; x2 += step * 4) {
        ctx.moveTo(x2, 0);
        ctx.lineTo(x2, h);
      }
      for (var y2 = step * 4; y2 < h; y2 += step * 4) {
        ctx.moveTo(0, y2);
        ctx.lineTo(w, y2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  function _saveSnapshot() {
    if (!_state.canvas) return;
    try {
      var dataUrl = _state.canvas.toDataURL('image/png');
      _state.undoStack.push(dataUrl);
      if (_state.undoStack.length > _state.maxUndo) {
        _state.undoStack.shift();
      }
      _state.redoStack = [];
    } catch (e) {
      console.warn('Could not save canvas snapshot:', e);
    }
  }

  function _undo() {
    if (_state.undoStack.length <= 1) {
      if (typeof showToast === 'function') showToast('Нечего отменять', 'info');
      return;
    }
    var current = _state.undoStack.pop();
    _state.redoStack.push(current);
    var prev = _state.undoStack[_state.undoStack.length - 1];
    var img = new Image();
    img.onload = function() {
      _state.ctx.clearRect(0, 0, _state.width, _state.height);
      _state.ctx.drawImage(img, 0, 0);
    };
    img.src = prev;
  }

  function _bindEvents() {
    var c = _state.canvas;
    if (!c) return;

    // Режимы инструментов
    var toolBtns = document.querySelectorAll('._scheme_tool_btn');
    toolBtns.forEach(function(btn) {
      if (btn.getAttribute('data-mode') === _state.mode) {
        btn.classList.add('btn-primary');
      } else {
        btn.classList.add('btn-ghost');
      }
      btn.onclick = function() {
        toolBtns.forEach(function(b){ b.classList.remove('btn-primary'); b.classList.add('btn-ghost'); });
        btn.classList.remove('btn-ghost');
        btn.classList.add('btn-primary');
        _state.mode = btn.getAttribute('data-mode');
      };
    });

    // Цвета
    var colorBtns = document.querySelectorAll('._scheme_color_btn');
    colorBtns.forEach(function(btn) {
      btn.onclick = function() {
        colorBtns.forEach(function(b){ b.style.boxShadow = '0 0 0 1px #cbd5e1'; });
        btn.style.boxShadow = '0 0 0 2px ' + btn.getAttribute('data-color');
        _state.color = btn.getAttribute('data-color');
      };
    });

    // Толщина
    var wSel = document.getElementById('_scheme_width_select');
    if (wSel) {
      wSel.onchange = function() {
        _state.lineWidth = Number(wSel.value) || 4;
      };
    }

    // Сетка
    var gridCb = document.getElementById('_scheme_grid_checkbox');
    if (gridCb) {
      gridCb.onchange = function() {
        _state.showGrid = gridCb.checked;
        _redrawAll();
        if (_state.undoStack.length > 0) {
          var last = _state.undoStack[_state.undoStack.length - 1];
          var img = new Image();
          img.onload = function() {
            _state.ctx.drawImage(img, 0, 0);
          };
          img.src = last;
        }
      };
    }

    // Загрузка подложки (БТИ: фото или PDF с телефона)
    var bgInp = document.getElementById('_scheme_backdrop_input');
    function applyBackdropFile(file) {
      if (!file) return;
      var isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
      if (isPdf) {
        var pdfReader = new FileReader();
        pdfReader.onload = function(evt) {
          _loadPdfArrayBufferAsBackdrop(evt.target.result, file.name || 'План.pdf', { silent: false }).then(function() {
            if (typeof showToast === 'function') showToast('✓ План PDF загружен как подложка', 'success');
          }).catch(function() {});
        };
        pdfReader.readAsArrayBuffer(file);
        return;
      }
      var reader = new FileReader();
      reader.onload = function(evt) {
        var img = new Image();
        img.onload = function() {
          _state.pdfDoc = null;
          _state.pdfPage = 1;
          _state.pdfNumPages = 0;
          _updatePdfPager();
          _applyImageAsBackdrop(img, { hideGrid: true });
          if (typeof showToast === 'function') showToast('✓ План помещения загружен как подложка', 'success');
        };
        img.src = evt.target.result;
      };
      reader.readAsDataURL(file);
    }

    if (bgInp) {
      bgInp.onchange = function(e) {
        applyBackdropFile(e.target.files && e.target.files[0]);
        bgInp.value = '';
      };
    }

    function openBackdropPickerSheet() {
      var oldSh = document.getElementById('_mob_scheme_bg_sheet');
      if (oldSh) oldSh.remove();
      var sh = document.createElement('div');
      sh.id = '_mob_scheme_bg_sheet';
      sh.className = 'mob-scheme-backdrop-sheet';
      var clearBtnHtml = _state.backgroundImage
        ? '<button type="button" class="mob-sh-sec-btn" id="_mob_scheme_clear_bg_btn">' + seIc('trash', 'se-ic-sm') + ' Убрать подложку (чистый лист)</button>'
        : '';
      sh.innerHTML = '<div class="mob-v2-sheet" style="transform:none">' +
        '<div class="mob-sh-handle"><span></span></div>' +
        '<div class="mob-sh-hdr"><div class="mob-sh-title"><h3>Подложка схемы</h3></div><button type="button" class="mob-sh-close" onclick="document.getElementById(\'_mob_scheme_bg_sheet\').remove()">✕</button></div>' +
        '<div class="mob-sh-body">' +
          '<button type="button" class="mob-sh-pri-btn" id="_mob_scheme_pick_file_btn">' + seIc('camera', 'se-ic-sm') + ' Выбрать фото / PDF с телефона</button>' +
          clearBtnHtml +
          '<div class="mob-sh-sec-lbl">Планы и файлы из заявки</div>' +
          '<div id="_mob_scheme_att_list" class="mob-sh-empty">Загрузка файлов заявки…</div>' +
        '</div>' +
      '</div>';
      sh.addEventListener('click', function(ev) { if (ev.target === sh) sh.remove(); });
      document.body.appendChild(sh);

      var pickBtn = document.getElementById('_mob_scheme_pick_file_btn');
      if (pickBtn) {
        pickBtn.onclick = function() {
          var inp = document.getElementById('_scheme_backdrop_input');
          sh.remove();
          if (inp) inp.click();
        };
      }
      var clrBgBtn = document.getElementById('_mob_scheme_clear_bg_btn');
      if (clrBgBtn) {
        clrBgBtn.onclick = function() {
          _state.backgroundImage = null;
          _state.pdfDoc = null;
          _state.pdfNumPages = 0;
          _state.width = 1400;
          _state.height = 900;
          _state.showGrid = true;
          if (_state.canvas) {
            _state.canvas.width = 1400;
            _state.canvas.height = 900;
            _state.canvas.removeAttribute('data-backdrop-loaded');
          }
          _updatePdfPager();
          _redrawAll();
          _saveSnapshot();
          sh.remove();
          if (typeof showToast === 'function') showToast('Подложка убрана', 'info');
        };
      }

      function renderCandidates(atts) {
        var box = document.getElementById('_mob_scheme_att_list');
        if (!box) return;
        var ranked = _rankBackdropAttachments(atts);
        if (!ranked.length) {
          box.className = 'mob-sh-empty';
          box.textContent = 'В заявке нет изображений или PDF планов';
          return;
        }
        box.className = '';
        box.innerHTML = ranked.map(function(a) {
          var nm = a.original_name || ('Файл #' + a.id);
          var badge = a._backdropTier === 1 ? 'СХЕМА' : (a._isPdf ? 'PDF' : (a._backdropTier === 2 ? 'ПЛАН' : 'IMG'));
          var badgeCls = a._backdropTier === 1 ? 'is-green' : (a._isPdf ? 'is-orange' : 'is-blue');
          return '<button type="button" class="mob-sh-doc-row" style="width:100%;margin-bottom:6px" data-att-id="' + Number(a.id) + '">' +
            '<span class="mob-sh-ext ' + badgeCls + '">' + badge + '</span>' +
            '<div class="mob-sh-doc-info"><b>' + escHtml(nm) + '</b><span>' + (a._backdropTier === 1 ? 'Текущая схема объекта' : (a._backdropTier === 2 ? 'План / чертёж из заявки' : 'Использовать как подложку')) + '</span></div>' +
            '<span>→</span>' +
          '</button>';
        }).join('');
        box.querySelectorAll('button[data-att-id]').forEach(function(b) {
          b.onclick = function() {
            var aid = b.getAttribute('data-att-id');
            var found = ranked.find(function(x) { return String(x.id) === String(aid); });
            if (found) {
              _loadAttachmentAsBackdrop(found, { hideGrid: true }).then(function() {
                sh.remove();
              }).catch(function(err) {
                if (typeof showToast === 'function') showToast('Не удалось загрузить подложку: ' + (err && err.message || ''), 'warning');
              });
            }
          };
        });
      }

      if (Array.isArray(_state.taskAttachments) && _state.taskAttachments.length) {
        renderCandidates(_state.taskAttachments);
      } else if (typeof api === 'function' && _state.taskId) {
        api('/tasks/' + encodeURIComponent(_state.taskId) + '/attachments').then(function(atts) {
          _state.taskAttachments = Array.isArray(atts) ? atts : [];
          renderCandidates(_state.taskAttachments);
        }).catch(function() {
          renderCandidates([]);
        });
      } else {
        renderCandidates([]);
      }
    }

    // Мобильный нижний док инструментов + выбор подложки из вложений заявки
    var dockBtns = document.querySelectorAll('.mob-scheme-dock-btn[data-mob-mode]');
    dockBtns.forEach(function(btn) {
      btn.onclick = function() {
        dockBtns.forEach(function(b) { b.classList.remove('active'); });
        btn.classList.add('active');
        _state.mode = btn.getAttribute('data-mob-mode');
        toolBtns.forEach(function(b) {
          var match = b.getAttribute('data-mode') === _state.mode;
          b.classList.toggle('btn-primary', match);
          b.classList.toggle('btn-ghost', !match);
        });
      };
    });

    var mobColorBtn = document.getElementById('_mob_scheme_color_btn');
    if (mobColorBtn) {
      var mobColors = ['#ea580c', '#1d4ed8', '#16a34a', '#dc2626', '#0f172a'];
      var mobColorNames = { '#ea580c': 'Оранжевый', '#1d4ed8': 'Синий', '#16a34a': 'Зелёный', '#dc2626': 'Красный', '#0f172a': 'Чёрный' };
      mobColorBtn.onclick = function() {
        var idx = mobColors.indexOf(_state.color);
        _state.color = mobColors[(idx + 1) % mobColors.length];
        if (typeof showToast === 'function') showToast('Цвет линии: ' + (mobColorNames[_state.color] || _state.color), 'info');
      };
    }

    var mobMoreBtn = document.getElementById('_mob_scheme_more_btn');
    if (mobMoreBtn) {
      mobMoreBtn.onclick = function() {
        var m = document.getElementById('_scheme_editor_modal');
        if (m) m.classList.toggle('mob-scheme-tools-expanded');
      };
    }

    var mobBgBtn = document.getElementById('_mob_scheme_bg_btn');
    if (mobBgBtn) mobBgBtn.onclick = openBackdropPickerSheet;
    var deskTaskBgBtn = document.getElementById('_scheme_task_bg_btn');
    if (deskTaskBgBtn) deskTaskBgBtn.onclick = openBackdropPickerSheet;

    // Кнопка отмены
    var undoBtn = document.getElementById('_scheme_undo_btn');
    if (undoBtn) undoBtn.onclick = _undo;

    // Кнопка очистки
    var clearBtn = document.getElementById('_scheme_clear_btn');
    if (clearBtn) {
      clearBtn.onclick = async function() {
        if (!await confirmAction('Очистить весь чертеж?')) return;
        _state.backgroundImage = null;
        _redrawAll();
        _saveSnapshot();
      };
    }

    // Закрытие
    var closeBtn = document.getElementById('_scheme_close_btn');
    if (closeBtn) {
      closeBtn.onclick = function() {
        var modal = document.getElementById('_scheme_editor_modal');
        if (modal) modal.remove();
      };
    }

    // Сохранение схемы в заявку
    var saveBtn = document.getElementById('_scheme_save_btn');
    if (saveBtn) {
      saveBtn.onclick = _saveSchemeToTask;
    }

    // Горячие клавиши Ctrl+Z
    window.addEventListener('keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        var m = document.getElementById('_scheme_editor_modal');
        if (m) {
          e.preventDefault();
          _undo();
        }
      }
    });

    // ─── МЫШЬ И СЕНСОРНЫЕ СОБЫТИЯ ХОЛСТА ──────────────────────────────────────
    function getCoords(e) {
      var rect = c.getBoundingClientRect();
      var clientX = e.clientX;
      var clientY = e.clientY;
      if (e.touches && e.touches[0]) {
        clientX = e.touches[0].clientX;
        clientY = e.touches[0].clientY;
      }
      var scaleX = c.width / rect.width;
      var scaleY = c.height / rect.height;
      return {
        x: (clientX - rect.left) * scaleX,
        y: (clientY - rect.top) * scaleY
      };
    }

    c.onmousedown = function(e) {
      var pt = getCoords(e);
      _onPointerDown(pt.x, pt.y);
    };

    c.onmousemove = function(e) {
      var pt = getCoords(e);
      _onPointerMove(pt.x, pt.y);
    };

    c.onmouseup = function(e) {
      var pt = getCoords(e);
      _onPointerUp(pt.x, pt.y);
    };

    c.onmouseleave = function() {
      if (_state.isDrawing) {
        _state.isDrawing = false;
        _saveSnapshot();
      }
    };

    // Touch события + pinch-zoom 2 пальцами для смартфонов и планшетов
    function applyStageTransform() {
      var stage = document.getElementById('_scheme_canvas_stage');
      if (stage) {
        stage.style.transform = 'translate(' + _state.panX + 'px,' + _state.panY + 'px) scale(' + _state.zoom + ')';
      }
    }

    c.ontouchstart = function(e) {
      e.preventDefault();
      if (e.touches && e.touches.length === 2) {
        _state.isDrawing = false;
        var dx = e.touches[0].clientX - e.touches[1].clientX;
        var dy = e.touches[0].clientY - e.touches[1].clientY;
        _state.pinchDist = Math.hypot(dx, dy);
        _state.pinchMidX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        _state.pinchMidY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        return;
      }
      var pt = getCoords(e);
      _onPointerDown(pt.x, pt.y);
    };

    c.ontouchmove = function(e) {
      e.preventDefault();
      if (e.touches && e.touches.length === 2 && _state.pinchDist > 0) {
        var dx = e.touches[0].clientX - e.touches[1].clientX;
        var dy = e.touches[0].clientY - e.touches[1].clientY;
        var dist = Math.hypot(dx, dy);
        var midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        var midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
        _state.zoom = Math.max(0.6, Math.min(3.0, _state.zoom * (dist / _state.pinchDist)));
        _state.panX += (midX - _state.pinchMidX);
        _state.panY += (midY - _state.pinchMidY);
        _state.pinchDist = dist;
        _state.pinchMidX = midX;
        _state.pinchMidY = midY;
        applyStageTransform();
        return;
      }
      var pt = getCoords(e);
      _onPointerMove(pt.x, pt.y);
    };

    c.ontouchend = function(e) {
      e.preventDefault();
      if (!e.touches || e.touches.length < 2) _state.pinchDist = 0;
      _onPointerUp(_state.lastX, _state.lastY);
    };
  }

  function _onPointerDown(x, y) {
    var ctx = _state.ctx;
    _state.isDrawing = true;
    _state.startX = x;
    _state.startY = y;
    _state.lastX = x;
    _state.lastY = y;

    if (_state.mode === 'pencil' || _state.mode === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(x, y);
    } else if (_state.mode === 'outlet') {
      _drawOutletStamp(x, y);
      _state.isDrawing = false;
      _saveSnapshot();
    } else if (_state.mode === 'cabinet') {
      _drawCabinetStamp(x, y);
      _state.isDrawing = false;
      _saveSnapshot();
    } else if (_state.mode === 'text') {
      _promptText(x, y);
      _state.isDrawing = false;
    }
  }

  function _onPointerMove(x, y) {
    if (!_state.isDrawing) return;
    var ctx = _state.ctx;

    if (_state.mode === 'pencil') {
      ctx.strokeStyle = _state.color;
      ctx.lineWidth = _state.lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineTo(x, y);
      ctx.stroke();
      _state.lastX = x;
      _state.lastY = y;
    } else if (_state.mode === 'eraser') {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, _state.lineWidth * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      _state.lastX = x;
      _state.lastY = y;
    } else if (_state.mode === 'line' || _state.mode === 'rect') {
      // Предпросмотр с восстановлением последнего снимка
      if (_state.undoStack.length > 0) {
        var last = _state.undoStack[_state.undoStack.length - 1];
        var img = new Image();
        img.onload = function() {
          ctx.clearRect(0, 0, _state.width, _state.height);
          ctx.drawImage(img, 0, 0);

          ctx.strokeStyle = _state.color;
          ctx.lineWidth = _state.lineWidth;
          ctx.lineCap = 'round';
          ctx.beginPath();

          if (_state.mode === 'line') {
            ctx.moveTo(_state.startX, _state.startY);
            ctx.lineTo(x, y);
            ctx.stroke();
          } else if (_state.mode === 'rect') {
            ctx.strokeRect(_state.startX, _state.startY, x - _state.startX, y - _state.startY);
          }
        };
        img.src = last;
      }
      _state.lastX = x;
      _state.lastY = y;
    }
  }

  function _onPointerUp(x, y) {
    if (!_state.isDrawing) return;
    _state.isDrawing = false;
    var ctx = _state.ctx;

    if (_state.mode === 'line') {
      ctx.strokeStyle = _state.color;
      ctx.lineWidth = _state.lineWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(_state.startX, _state.startY);
      ctx.lineTo(x, y);
      ctx.stroke();
    } else if (_state.mode === 'rect') {
      ctx.strokeStyle = _state.color;
      ctx.lineWidth = _state.lineWidth;
      ctx.strokeRect(_state.startX, _state.startY, x - _state.startX, y - _state.startY);
    }

    _saveSnapshot();
  }

  // Штамп розетки 2xRJ-45 (ГОСТ СКС)
  function _drawOutletStamp(x, y) {
    var ctx = _state.ctx;
    var defaultLabel = 'РМ-' + _state.outletCounter;
    var label = _isMobScheme()
      ? defaultLabel
      : prompt('Номер розетки / рабочего места:', defaultLabel + ' (1.' + (_state.outletCounter < 10 ? '0' + _state.outletCounter : _state.outletCounter) + ')');
    if (label === null) return;
    _state.outletCounter++;
    var mobPortBtn = document.getElementById('_mob_scheme_port_btn');
    if (mobPortBtn) mobPortBtn.innerHTML = seIc('portPlug', 'se-ic-xs') + ' Порт #' + _state.outletCounter;

    ctx.save();
    // Корпус розетки (квадрат)
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 2.5;
    ctx.fillRect(x - 14, y - 14, 28, 28);
    ctx.strokeRect(x - 14, y - 14, 28, 28);

    // Внутренний треугольник / пиктограмма розетки
    ctx.fillStyle = '#1d4ed8';
    ctx.beginPath();
    ctx.moveTo(x - 7, y + 8);
    ctx.lineTo(x, y - 6);
    ctx.lineTo(x + 7, y + 8);
    ctx.closePath();
    ctx.fill();

    // Подпись с номером
    if (label) {
      ctx.font = 'bold 12px sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + 18, y);
    }
    ctx.restore();
  }

  // Штамп шкафа ТКШ
  function _drawCabinetStamp(x, y) {
    var ctx = _state.ctx;
    var label = prompt('Обозначение шкафа:', 'ТКШ-1 (24U)');
    if (label === null) return;

    ctx.save();
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.fillRect(x - 24, y - 24, 48, 48);
    ctx.strokeRect(x - 24, y - 24, 48, 48);

    // Диагональный крест телекоммуникационного шкафа
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x - 20, y - 20);
    ctx.lineTo(x + 20, y + 20);
    ctx.moveTo(x + 20, y - 20);
    ctx.lineTo(x - 20, y + 20);
    ctx.stroke();

    if (label) {
      ctx.font = 'bold 13px sans-serif';
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + 30, y);
    }
    ctx.restore();
  }

  // Подпись помещения
  function _promptText(x, y) {
    var text = prompt('Введите название кабинета или помещения:');
    if (!text || !text.trim()) return;

    var ctx = _state.ctx;
    ctx.save();
    ctx.font = 'bold 15px sans-serif';
    ctx.fillStyle = _state.color || '#0f172a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text.trim(), x, y);
    ctx.restore();

    _saveSnapshot();
  }

  // Проверка и автозагрузка схемы или плана/чертежа из вложений заявки
  function _checkAndLoadExistingScheme(taskId) {
    if (typeof api !== 'function') return;
    api('/tasks/' + encodeURIComponent(taskId) + '/attachments').then(function(atts) {
      var list = Array.isArray(atts) ? atts : [];
      _state.taskAttachments = list;
      var candidates = _rankBackdropAttachments(list);
      _state.backdropCandidates = candidates;

      var mobBgBtn = document.getElementById('_mob_scheme_bg_btn');
      if (mobBgBtn) {
        mobBgBtn.innerHTML = seIc('image', 'se-ic-xs') + (candidates.length ? (' План (' + candidates.length + ')') : ' План');
      }
      var deskBtn = document.getElementById('_scheme_task_bg_btn');
      if (deskBtn) {
        deskBtn.innerHTML = seIc('folder', 'se-ic-sm') + (candidates.length ? (' Из заявки (' + candidates.length + ')') : ' Из заявки');
      }

      var primary = candidates.find(function(a) { return a._backdropTier <= 2; });
      if (primary && !_state.backgroundImage) {
        _loadAttachmentAsBackdrop(primary, { silent: true, hideGrid: true }).then(function() {
          if (typeof showToast === 'function') {
            var label = primary._backdropTier === 1 ? 'Загружена схема заявки' : 'Подставлен план из заявки';
            showToast('ℹ️ ' + label + ': ' + (primary.original_name || ''), 'info');
          }
        }).catch(function(e) {
          console.warn('Could not auto-load task backdrop:', e);
        });
      }
    }).catch(function(e) {
      console.warn('Could not check existing scheme:', e);
    });
  }

  // Сохранить готовую схему на сервер в материалы заявки (со сжатием JPEG)
  function _saveSchemeToTask() {
    var canvas = _state.canvas;
    var taskId = _state.taskId;
    if (!canvas || !taskId) return;

    var saveBtn = document.getElementById('_scheme_save_btn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.innerHTML = seIc('hourglass', 'se-ic-sm') + '...';
    }

    // Впечатываем угловой штамп в результирующий холст
    var finalCanvas = document.createElement('canvas');
    finalCanvas.width = _state.width;
    finalCanvas.height = _state.height;
    var fctx = finalCanvas.getContext('2d');

    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, _state.width, _state.height);
    fctx.drawImage(canvas, 0, 0);

    // Угловой штамп ГОСТ
    var stampW = Math.min(360, Math.max(240, _state.width - 20));
    var stampH = 75;
    var stampX = _state.width - stampW - 10;
    var stampY = _state.height - stampH - 10;

    fctx.save();
    fctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    fctx.strokeStyle = '#0f172a';
    fctx.lineWidth = 1.5;
    fctx.fillRect(stampX, stampY, stampW, stampH);
    fctx.strokeRect(stampX, stampY, stampW, stampH);

    fctx.fillStyle = '#0f172a';
    fctx.font = 'bold 12px sans-serif';
    fctx.fillText('ИСПОЛНИТЕЛЬНАЯ СХЕМА ТРАСС СКС', stampX + 10, stampY + 18);

    fctx.font = '11px sans-serif';
    fctx.fillStyle = '#334155';
    var cust = (_state.taskData && _state.taskData.customer) || 'ПАО Сбербанк';
    var addr = (_state.taskData && _state.taskData.address) || '—';
    if (addr.length > 42) addr = addr.slice(0, 40) + '...';
    fctx.fillText('Заказчик: ' + cust, stampX + 10, stampY + 36);
    fctx.fillText('Объект: ' + addr, stampX + 10, stampY + 52);

    fctx.font = 'bold 10px sans-serif';
    fctx.fillStyle = '#1d4ed8';
    fctx.fillText('Заявка № ' + taskId + ' · Лист 5 (ИД-05)', stampX + 10, stampY + 68);
    fctx.restore();

    finalCanvas.toBlob(function(blob) {
      if (!blob) {
        alert('Ошибка создания файла схемы');
        if (saveBtn) { saveBtn.disabled = false; saveBtn.innerHTML = seIc('save', 'se-ic-sm') + ' Сохранить'; }
        return;
      }

      var fd = new FormData();
      fd.append('files', blob, 'Исполнительная_схема_СКС.jpg');
      fd.append('type', 'scheme');
      fd.append('comment', 'Исполнительная схема трасс СКС и розеток (создана в редакторе)');

      var token = (window.S && window.S.token) || localStorage.getItem('token');
      fetch(_apiBase() + '/api/tasks/' + encodeURIComponent(taskId) + '/attachments', {
        method: 'POST',
        headers: token ? { 'Authorization': 'Bearer ' + token } : {},
        body: fd
      }).then(function(res) {
        if (!res.ok) throw new Error('Ошибка сервера: ' + res.statusText);
        return res.json();
      }).then(function() {
        if (typeof showToast === 'function') {
          showToast('✓ Исполнительная схема сжата и сохранена в заявку', 'success');
        } else {
          alert('Исполнительная схема успешно сохранена!');
        }

        if (typeof refreshAttachmentsList === 'function') refreshAttachmentsList(taskId);
        if (typeof loadCardDocuments === 'function') loadCardDocuments(taskId);
        if (typeof updateMobileHubCache === 'function') {
          api('/tasks/' + encodeURIComponent(taskId) + '/attachments').then(function(atts) {
            if (Array.isArray(atts)) updateMobileHubCache(taskId, { attachments: atts });
          }).catch(function(){});
        }

        var modal = document.getElementById('_scheme_editor_modal');
        if (modal) modal.remove();
      }).catch(function(err) {
        alert('Ошибка сохранения схемы: ' + err.message);
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.innerHTML = seIc('save', 'se-ic-sm') + ' Сохранить';
        }
      });
    }, 'image/jpeg', 0.85);
  }

})();
