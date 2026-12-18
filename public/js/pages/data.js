function pageData() {
  var info = S.importInfo;
  var curBanner = '';
  if (info && info.importedFrom) {
    curBanner = '<div class="banner banner-ok" style="margin-bottom:1.5rem">' +
      '<div><div class="banner-title">✅ Активный источник данных</div>' +
      '<div class="banner-body"><strong>' + info.importedFrom + '</strong> · ' + new Date(info.importedAt).toLocaleString('ru') + ' · <strong>' + fmtN(info.rowCount) + ' заявок в базе</strong>' +
      '<br><span style="font-size:.78rem">Загрузите новый файл или отправьте данные через API — всё синхронизируется мгновенно.</span></div></div>' +
    '</div>';
  }

  if (S.prefillContractId) {
    var pendingContractId = S.prefillContractId;
    setTimeout(function() {
      if (typeof window.setDirectoryPickerValue === 'function') {
        window.setDirectoryPickerValue('nt_contract_id', String(pendingContractId));
      } else {
        var sel = document.getElementById('nt_contract_id');
        if (sel) sel.value = String(pendingContractId);
      }
      onScenario3ContractChange(pendingContractId);
      delete S.prefillContractId;
    }, 80);
  }
  setTimeout(function() {
    if (typeof window.initScenario3ArchiveHandlers === 'function') {
      window.initScenario3ArchiveHandlers();
    }
  }, 0);

  return '<h1 class="page-title">Данные и интеграции</h1>' +
    curBanner +
    // ВЕРХНЯЯ ПОЛОСА: 3 КОМПАКТНЫХ БЛОКА (СЦЕНАРИИ 1, 2 И ЗАГРУЗКА СЦЕНАРИЯ 3)
    '<div class="data-top-grid">' +

      // СЦЕНАРИЙ 1: УНИВЕРСАЛЬНАЯ ЗАГРУЗКА РЕЕСТРОВ И ТАБЛИЦ
      '<div class="card data-top-card">' +
        '<div>' +
          '<div class="data-top-head">' +
            '<span>📊 Сценарий 1: Таблицы</span>' +
            '<span class="badge b-blue" style="font-size:.68rem">.xlsx / .docx</span>' +
          '</div>' +
          '<p class="data-top-desc">Сводные таблицы заявок, списки монтажников и реестры доверенностей.</p>' +
        '</div>' +
        '<div>' +
          '<div class="upload-zone" id="uzone" onclick="document.getElementById(\'ufile\').click()" style="cursor:pointer; padding:.85rem">' +
            '<input type="file" id="ufile" accept=".xlsx,.xls,.docx">' +
            '<div style="font-size:1.5rem; margin-bottom:.25rem">📂</div>' +
            '<div class="fw6" style="font-size:.82rem">Нажмите или перетащите файл</div>' +
            '<div class="t3" style="font-size:.7rem; margin-top:2px">.xlsx / .xls / .docx</div>' +
          '</div>' +
          '<div id="ustatus" style="margin-top:.5rem"></div>' +
        '</div>' +
      '</div>' +

      // СЦЕНАРИЙ 2: РОБОТ / API ИНТЕГРАЦИЯ
      '<div class="card data-top-card data-top-card-api">' +
        '<div>' +
          '<div class="data-top-head">' +
            '<span>🤖 Сценарий 2: Внешнее API</span>' +
            '<span class="badge b-green" style="font-size:.68rem">REST API</span>' +
          '</div>' +
          '<p class="data-top-desc">Синхронизация с внешними скриптами и порталами заказчиков.</p>' +
          '<div class="data-api-code">' +
            '<span style="color:#22c55e">POST</span> /api/tasks<br>' +
            '<span style="color:#71717a">Authorization: Bearer &lt;TOKEN&gt;</span>' +
          '</div>' +
        '</div>' +
        '<div class="data-api-footer">' +
          '<span class="t3">Статус: <b style="color:var(--green)">Активен</b></span>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="alert(\'API ключ: ' + (S.token ? S.token.slice(0,18)+'...' : 'Не авторизован') + '\')">Ключ доступа</button>' +
        '</div>' +
      '</div>' +

      // СЦЕНАРИЙ 3 (ШАПКА): ЗАГРУЗКА АРХИВОВ И ОЧЕРЕДЬ
      '<div class="card data-top-card">' +
        '<div>' +
          '<div class="data-top-head">' +
            '<span>📦 Сценарий 3: Загрузка и ИИ</span>' +
            '<span class="badge b-orange" style="font-size:.68rem">.zip / .pdf</span>' +
          '</div>' +
          '<div style="display:flex; gap:.35rem; margin-bottom:8px; flex-wrap:wrap">' +
            '<input type="file" id="ai_pdf_upload" accept=".pdf,.zip" multiple style="display:none">' +
            '<button type="button" id="btn_ai_pdf_upload" class="btn btn-xs btn-ghost" style="color:var(--blue); border-color:var(--blue)" title="Извлечь данные из PDF или ZIP-архива(ов)">✨ Заполнить ИИ</button>' +
            '<input type="file" id="ai_zip_upload" accept=".zip" multiple style="display:none">' +
            '<button type="button" id="btn_ai_zip_upload" class="btn btn-xs btn-ghost" title="Загрузить один или несколько ZIP-архивов">📦 Архивы (.zip)</button>' +
            '<input type="file" id="ai_zip_folder_upload" webkitdirectory directory multiple style="display:none">' +
            '<button type="button" id="btn_ai_zip_folder_upload" class="btn btn-xs btn-ghost" title="Выбрать папку с ZIP-архивами на ПК">📁 Папка</button>' +
            '<input type="file" id="nt_scheme_upload" multiple accept="image/*,.pdf,.dwg" style="display:none">' +
            '<button type="button" id="btn_nt_scheme_upload" class="btn btn-xs btn-ghost" title="Прикрепить схему объекта">🗺️ Схема</button>' +
            '<input type="file" id="nt_checklist_upload" multiple accept="image/*,.pdf,.xlsx,.xls,.docx" style="display:none">' +
            '<button type="button" id="btn_nt_checklist_upload" class="btn btn-xs btn-ghost" title="Прикрепить чек-лист обследования">📋 Чек-лист</button>' +
          '</div>' +
          '<div id="nt_archive_dropzone" class="archive-dropzone">' +
            '<span>📦 Перетащите <b>.zip архивы</b> или <b>.pdf</b></span>' +
            '<span class="badge b-gray" style="font-size:.66rem">.zip / .pdf</span>' +
          '</div>' +
        '</div>' +
        '<div id="archive_queue_panel" class="archive-queue-panel" style="display:none; margin-bottom:0">' +
          '<div class="archive-queue-header">' +
            '<span>📋 Очередь (<span id="archive_queue_count">0</span>)</span>' +
            '<button type="button" id="btn_archive_clear_created" class="btn btn-xs btn-ghost" title="Убрать созданные из списка">Очистить созданные</button>' +
          '</div>' +
          '<div id="archive_queue_list" class="archive-queue-list"></div>' +
        '</div>' +
      '</div>' +

    '</div>' +

    // НИЖНЯЯ РАБОЧАЯ ОБЛАСТЬ 50/50: СЛЕВА КРУПНЫЕ ДОКУМЕНТЫ И ТЕКСТ, СПРАВА ПОЛЯ ФОРМЫ
    '<div class="data-split-workspace">' +

      // ЛЕВАЯ ПОЛОВИНА: ПРОСМОТРЩИК ДОКУМЕНТОВ + ПОЛУАВТОМАТ
      '<div class="card data-viewer-card">' +
        '<div id="nt_docs_container" class="data-viewer-container">' +
          '<div class="data-viewer-bar">' +
            '<div role="tablist" class="data-viewer-tabs">' +
              '<button type="button" role="tab" aria-selected="true" aria-controls="doc_tab_content_pdf" class="btn btn-sm btn-ghost tab-btn active" id="tab_btn_pdf">📑 Заказ PDF <span id="tab_badge_pdf" style="display:none; font-size:.7rem; padding:1px 5px; border-radius:4px; background:var(--orange); color:#fff; margin-left:3px;"></span></button>' +
              '<button type="button" role="tab" aria-selected="false" aria-controls="doc_tab_content_scheme" class="btn btn-sm btn-ghost tab-btn" id="tab_btn_scheme">🗺️ Схема <span id="tab_badge_scheme" style="display:none; font-size:.7rem; padding:1px 5px; border-radius:4px; background:var(--orange); color:#fff; margin-left:3px;"></span></button>' +
              '<button type="button" role="tab" aria-selected="false" aria-controls="doc_tab_content_checklist" class="btn btn-sm btn-ghost tab-btn" id="tab_btn_checklist">📋 Чек-лист <span id="tab_badge_checklist" style="display:none; font-size:.7rem; padding:1px 5px; border-radius:4px; background:var(--orange); color:#fff; margin-left:3px;"></span></button>' +
              '<button type="button" role="tab" aria-selected="false" aria-controls="doc_tab_content_extra" class="btn btn-sm btn-ghost tab-btn" id="tab_btn_extra">📎 Доп. файлы <span id="tab_badge_extra" style="display:none; font-size:.7rem; padding:1px 5px; border-radius:4px; background:var(--orange); color:#fff; margin-left:3px;"></span></button>' +
              '<button type="button" role="tab" aria-selected="false" aria-controls="doc_tab_content_text" class="btn btn-sm btn-ghost tab-btn" id="tab_btn_text">📝 Текст <span id="tab_badge_text" style="display:none; font-size:.7rem; padding:1px 5px; border-radius:4px; background:var(--blue); color:#fff; margin-left:3px;"></span></button>' +
            '</div>' +
            '<div class="data-viewer-controls">' +
              '<button type="button" class="btn btn-sm btn-ghost" id="btn_fullscreen_docs" title="Развернуть просмотрщик на весь экран">⛶ На весь экран</button>' +
              '<button type="button" class="btn btn-sm btn-ghost" id="btn_toggle_all_docs">Свернуть ▴</button>' +
            '</div>' +
          '</div>' +

          '<div id="nt_docs_body">' +
            // ТАБ 1: ЗАКАЗ PDF
            '<div id="doc_tab_content_pdf" role="tabpanel">' +
              '<div id="ai_log_box" style="display:none; background:#18181b; color:#22c55e; font-family:monospace; font-size:.75rem; padding:8px 12px; border-radius:6px; max-height:110px; overflow-y:auto; margin-bottom:8px; border:1px solid #27272a;">' +
                '<div id="ai_log_content"></div>' +
              '</div>' +
              '<div id="ai_pdf_preview_wrap" style="display:none;">' +
                '<iframe id="ai_pdf_preview_frame" class="data-viewer-frame" src=""></iframe>' +
              '</div>' +
              '<div id="ai_pdf_empty_msg" class="t3 data-viewer-empty">' +
                'Документ заказа ещё не выбран. Нажмите «✨ Заполнить ИИ» или перетащите .zip архив выше.' +
              '</div>' +
            '</div>' +

            // ТАБ 2: СХЕМА
            '<div id="doc_tab_content_scheme" role="tabpanel" style="display:none;">' +
              '<div id="nt_scheme_chips" style="display:none; margin-bottom:8px;"></div>' +
              '<div id="nt_scheme_preview_wrap" style="display:none;">' +
                '<div id="nt_scheme_preview_content" class="data-viewer-media"></div>' +
              '</div>' +
              '<div id="nt_scheme_empty_msg" class="t3 data-viewer-empty">' +
                'Схема объекта ещё не загружена. Нажмите «🗺️ Схема» выше, чтобы прикрепить файлы.' +
              '</div>' +
            '</div>' +

            // ТАБ 3: ЧЕК-ЛИСТ
            '<div id="doc_tab_content_checklist" role="tabpanel" style="display:none;">' +
              '<div id="nt_checklist_chips" style="display:none; margin-bottom:8px;"></div>' +
              '<div id="nt_checklist_preview_wrap" style="display:none;">' +
                '<div id="nt_checklist_preview_content" class="data-viewer-media"></div>' +
              '</div>' +
              '<div id="nt_checklist_empty_msg" class="t3 data-viewer-empty">' +
                'Чек-лист ещё не загружен. Нажмите «📋 Чек-лист» выше, чтобы прикрепить файлы.' +
              '</div>' +
            '</div>' +

            // ТАБ 4: ДОП. ФАЙЛЫ (ТЗ, АКТЫ .DOCX И Т.Д.)
            '<div id="doc_tab_content_extra" role="tabpanel" style="display:none;">' +
              '<div id="nt_extra_chips" style="display:none; margin-bottom:8px;"></div>' +
              '<div id="nt_extra_preview_wrap" style="display:none;">' +
                '<div id="nt_extra_preview_content" class="data-viewer-media"></div>' +
              '</div>' +
              '<div id="nt_extra_empty_msg" class="t3 data-viewer-empty">' +
                'Дополнительные файлы (ТЗ, Акты, спецификации) из архива появятся здесь.' +
              '</div>' +
            '</div>' +

            // ТАБ 5: РАСПОЗНАННЫЙ ТЕКСТ + ПОЛУАВТОМАТ
            '<div id="doc_tab_content_text" role="tabpanel" style="display:none;">' +
              '<div id="nt_text_source_pills" class="semi-auto-source-pills"></div>' +
              '<div class="semi-auto-hint">Выделите нужный фрагмент текста (адрес, ВСП, сумму, контакт) и нажмите кнопку поля ниже для вставки в 1 клик.</div>' +
              '<div id="nt_extracted_text_box" class="semi-auto-text">Распознанный текст документов появится здесь после разбора PDF или ZIP-архива.</div>' +
              '<div id="nt_semi_auto_targets" class="semi-auto-toolbar">' +
                '<div class="semi-auto-toolbar-label">Полуавтомат — вставить выделенное в поле:</div>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_id">№ Заявки</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_edoNumber">№ ЭДО</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_vsp">№ ВСП</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_region">Регион</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_address">Адрес</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_workType">Вид работ</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_amount" data-insert-num="1">Сумма</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_inOrder" data-insert-num="1">Портов</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_distanceKm" data-insert-num="1">Удалённость</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_manager">Менеджер</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_contact">Контакт</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_obsledovanie" data-insert-append="1">+ Обследование</button>' +
                '<button type="button" class="semi-auto-field-btn" data-insert-target="nt_comment" data-insert-append="1">+ Комментарий</button>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +

      // ПРАВАЯ ПОЛОВИНА: СВЕРКА И ПОЛЯ СОЗДАНИЯ ЗАЯВКИ
      '<div class="card data-form-card">' +
        '<div class="fw7 mb" style="font-size:1rem; display:flex; align-items:center; justify-content:space-between">' +
          '<span>📝 Проверка и создание заявки</span>' +
          '<span class="badge b-orange" style="font-size:.68rem">Сценарий 3</span>' +
        '</div>' +

        // БАННЕРЫ ПРОВЕРКИ И СВЕРКИ АДРЕСА
        '<div id="nt_archive_alerts"></div>' +

        // ОБЩИЙ КОНТЕЙНЕР ПОЛЕЙ ФОРМЫ
        '<div style="display:flex; flex-direction:column; gap:.6rem; font-size:.85rem">' +

          // ВЫБОР ДОГОВОРА ДЛЯ СВЯЗКИ И АВТОЗАПОЛНЕНИЯ
          '<div style="background:#f8fafc; border:1.5px solid var(--border); border-radius:8px; padding:10px 12px; margin-bottom:4px">' +
            '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px">' +
              '<label class="fw6" style="font-size:.78rem; display:flex; align-items:center; gap:6px; color:var(--text)">' +
                '<span>📄 Договор / Контракт</span>' +
                '<span class="badge b-blue" style="font-size:.65rem">Автозаполнение</span>' +
              '</label>' +
              '<span id="nt_contract_autofill_badge" style="display:none; font-size:.72rem; color:var(--green); font-weight:700">✓ Заполнено из договора</span>' +
            '</div>' +
            renderDirectoryPickerField({
              id: 'nt_contract_id',
              source: 'contracts',
              value: S.prefillContractId ? String(S.prefillContractId) : '',
              placeholder: '— Без привязки (выберите договор для автозаполнения) —',
              title: 'Выбор договора / контракта',
              searchPlaceholder: 'Поиск по номеру, заказчику, предмету, региону...',
              onChange: 'onScenario3ContractChange'
            }) +
            '<div style="font-size:.72rem; color:var(--text-3); margin-top:4px">' +
              'При выборе договора автоматически заполнятся: заказчик, регион, адрес, вид работ, куратор и дедлайн.' +
            '</div>' +
          '</div>' +

          '<div class="g2">' +
            '<input id="nt_id" type="text" placeholder="Номер заявки (Обязательно)*" style="font-weight:700; border-color:var(--orange)">' +
            '<input id="nt_edoNumber" type="text" placeholder="№ ЭДО (из папки архива)">' +
          '</div>' +

          '<div class="g2">' +
            '<input id="nt_vsp" type="text" placeholder="№ ВСП / Объект">' +
            '<input id="nt_distanceKm" type="number" step="1" placeholder="Удалённость / дорога (₽)">' +
          '</div>' +

          '<div class="g2">' +
            '<div>' +
              '<label class="t3" style="font-size:.7rem">Заказчик (Организация)</label>' +
              renderDirectoryPickerField({
                id: 'nt_customer',
                source: 'customersName',
                value: '',
                placeholder: '— Выберите заказчика —',
                title: 'Выбор заказчика (организации)',
                searchPlaceholder: 'Поиск по названию, ИНН или городу...'
              }) +
            '</div>' +
            '<div>' +
              '<label class="t3" style="font-size:.7rem">Регион</label>' +
              '<input id="nt_region" type="text" placeholder="Регион" style="width:100%">' +
            '</div>' +
          '</div>' +

          '<input id="nt_address" type="text" placeholder="Адрес объекта">' +

          '<div class="g2">' +
            '<input id="nt_manager" type="text" placeholder="Менеджер / Контакт Заказчика">' +
            '<input id="nt_contact" type="text" placeholder="Контакт на объекте">' +
          '</div>' +

          '<input id="nt_workType" type="text" placeholder="Тип работ">' +

          '<div class="g2">' +
            '<div><label class="t3" style="font-size:.7rem">Сумма договора (₽)</label><input id="nt_amount" type="number" style="width:100%"></div>' +
            '<div><label class="t3" style="font-size:.7rem">Стоимость за ед. (₽)</label><input id="nt_pricePerUnit" type="number" style="width:100%"></div>' +
          '</div>' +

          '<div class="g2">' +
            '<div><label class="t3" style="font-size:.7rem">В заказе (портов)</label><input id="nt_inOrder" type="number" style="width:100%"></div>' +
            '<div><label class="t3" style="font-size:.7rem">Факт (портов)</label><input id="nt_fact" type="number" style="width:100%"></div>' +
          '</div>' +

          '<div class="g2">' +
            '<div><label class="t3" style="font-size:.7rem">Дата заявки</label><input id="nt_dateZayavki" type="date" style="width:100%"></div>' +
            '<div><label class="t3" style="font-size:.7rem">Дедлайн (план)</label><input id="nt_deadline" type="date" style="width:100%"></div>' +
          '</div>' +

          '<div class="g2">' +
            '<input id="nt_techLink" type="url" placeholder="Ссылка на тех.информацию">' +
            '<input id="nt_invoiceInfo" type="text" placeholder="№ счёта / сумма">' +
          '</div>' +

          '<textarea id="nt_obsledovanie" placeholder="Обследование / маркировка портов / особенности (из чек-листа и ТЗ)" style="resize:vertical; min-height:46px"></textarea>' +
          '<textarea id="nt_comment" placeholder="Комментарий" style="resize:vertical; min-height:60px"></textarea>' +
        '</div>' +

        '<div class="data-form-actions">' +
          '<button type="button" id="btn_create_single_task" class="btn btn-create-submit">+ Создать заявку</button>' +
          '<div id="nt_open_created_task_wrap" style="display:none"></div>' +
        '</div>' +
      '</div>' +

    '</div>';
}

var searchTimeout;
// ─── EVENTS ──────────────────────────────────────────────────────────────────

function parseDate(v) {
    if (!v) return null;
    // 1. Объект даты
    if (v instanceof Date) {
      if (isNaN(v.getTime())) return null;
      var y = v.getFullYear(), mo = v.getMonth() + 1, d = v.getDate();
      return y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    }
    // 2. Число Excel
    if (typeof v === 'number') {
      var parsed = XLSX.SSF.parse_date_code(v);
      if (parsed) return parsed.y + '-' + String(parsed.m).padStart(2, '0') + '-' + String(parsed.d).padStart(2, '0');
      return null;
    }
    // 3. Строка
    var s = String(v).trim();
    if (!s || s.length < 6) return null;

    // Сначала проверяем классический русский формат 02.04.2026 или 02/04/2026
    var mRu = s.match(/^(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})/);
    if (mRu) {
      var dd = parseInt(mRu[1], 10), mm = parseInt(mRu[2], 10), yy = parseInt(mRu[3], 10);
      if (yy < 100) yy += 2000;
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return yy + '-' + String(mm).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
      }
    }

    // Проверяем формат ISO YYYY-MM-DD
    var mIso = s.match(/^(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})/);
    if (mIso) {
      var iy = parseInt(mIso[1], 10), im = parseInt(mIso[2], 10), id = parseInt(mIso[3], 10);
      if (im >= 1 && im <= 12 && id >= 1 && id <= 31) {
        return iy + '-' + String(im).padStart(2, '0') + '-' + String(id).padStart(2, '0');
      }
    }

    // Попытка прочитать длинную строку "Thu Apr 02..."
    var tryNative = new Date(s);
    if (!isNaN(tryNative.getTime())) {
      var ny = tryNative.getFullYear(), nm = tryNative.getMonth() + 1, nd = tryNative.getDate();
      if (ny >= 1900 && ny <= 2100) return ny + '-' + String(nm).padStart(2, '0') + '-' + String(nd).padStart(2, '0');
    }
    return null;
  }

  function parseNum(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return v;
    // Удаляем любые буквы, пробелы (в т.ч. неразрывные) и символы валют
    var s = String(v).replace(/[^0-9.,-]/g, '').replace(',', '.');
    var n = parseFloat(s);
    return isNaN(n) ? 0 : n;
  }

  function clientParseSvodnye(workbook) {
    var sheetNames = workbook.SheetNames.filter(function(n) { return n.startsWith('Заявки'); });
    var allRows = [];
    function normKey(s) { return String(s || '').trim().toLowerCase().replace(/\s+/g, ' '); }
    function strVal(v) { if (v === null || v === undefined) return ''; return String(v).replace(/\n/g, ' ').trim(); }



    function findCol(row, keyMap, variants) {
      for (var i = 0; i < variants.length; i++) {
        var nv = normKey(variants[i]);
        if (keyMap[nv] !== undefined) {
          var v = row[keyMap[nv]];
          if (v !== null && v !== undefined && String(v).trim() !== '') return v;
        }
      }
      return null;
    }


    function buildKeyMap(row) {
      var map = {};
      Object.keys(row).forEach(function(k) { map[normKey(k)] = k; });
      return map;
    }


    for (var si = 0; si < sheetNames.length; si++) {
      var shName = sheetNames[si];
      var ws = workbook.Sheets[shName];
      if (!ws || !ws['!ref']) continue;

      // Разворачиваем вертикальные объединения ячеек, чтобы дочерние строки работ не теряли ID и реквизиты
      var merges = ws['!merges'] || [];
      var mergedBlockMasterKeys = new Set();
      var mergedContinuationKeys = new Set();
      for (var mi = 0; mi < merges.length; mi++) {
        var m = merges[mi];
        if (m.e.r > m.s.r) {
          var topKey = XLSX.utils.encode_cell(m.s);
          var topCell = ws[topKey];
          if (topCell && topCell.v !== undefined && topCell.v !== '') {
            for (var mr = m.s.r; mr <= m.e.r; mr++) {
              for (var mc = m.s.c; mc <= m.e.c; mc++) {
                var cellKey = mr + ':' + mc;
                if (mr === m.s.r && mc === m.s.c) {
                  mergedBlockMasterKeys.add(cellKey);
                  continue;
                }
                var subKey = XLSX.utils.encode_cell({ r: mr, c: mc });
                if (!ws[subKey] || ws[subKey].v === undefined || ws[subKey].v === '') {
                  ws[subKey] = Object.assign({}, topCell);
                  mergedContinuationKeys.add(cellKey);
                }
              }
            }
          }
        }
      }

      var rows = XLSX.utils.sheet_to_json(ws, { defval: null, raw: true });
      if (!rows.length) continue;

      // --- ШАГ 1: ОПРЕДЕЛЯЕМ КОЛОНКИ (ОДИН РАЗ НА ЛИСТ) ---
      var range = XLSX.utils.decode_range(ws['!ref']);
      var keys = [];
      var colIndexByHeader = {};
      for(var C = range.s.c; C <= range.e.c; ++C) {
        var cell = ws[XLSX.utils.encode_cell({r:range.s.r, c:C})];
        if(cell) {
          var hTitle = String(cell.v);
          keys.push(hTitle);
          if (colIndexByHeader[hTitle] === undefined) colIndexByHeader[hTitle] = C;
        }
      }
      
      // Создаем карту соответствия: наше имя -> реальное имя в Excel
      var colMap = {};
      var usedCols = new Set();
      var targets = ['Номер', 'Статус', 'Регион', 'Адрес', 'ТИП РАБОТ', 'Тип объекта', '№ ГОСБ', '№ ВСП', 
                     'Дата заявки', 'Дата окончания работ', 'Текущая дата', 'Менеджер Заказчика', 'Менеджер Сбера', 
                     'Контакт', 'Подрядчик', 'В заказе', 'Факт', 'Обследование', 'Доступ', 
                     'Дата выхода', 'Приёмка', 'Оплата подрядчику', 'ИД', 'Сумма договора', 
                     'Стоимость за ед.', 'Ссылка на Тех.Информацию', '№ документа в ЭДО', 
                     '№ счета/сумма', 'В ЭДО', 'Комментарий', 'дней просрочки', 'Удаленность', 'ТМЦ', 'Допы'];

      // Словарь явных синонимов и типичных опечаток в сводных таблицах
      var keyAliases = {
        '№ документа в ЭДО': ['докуметавэдо', 'документавэдо', 'номердокументавэдо', 'нодокуметавэдо', 'нодокументавэдо', 'документвэдо', 'номерэдо', 'нодокументаэдо', 'нодокуметаэдо'],
        'Приёмка': ['приемкафотоот', 'приемкафото', 'приемка', 'приемкаот', 'приемкаработ', 'приемкафакт'],
        'Статус': ['статус', 'состояние', 'статусзаявки'],
        'Оплата подрядчику': ['оплатаподрядчику', 'оплатаподрядч', 'оплатамонтажнику', 'оплата'],
        'ИД': ['ид', 'исполнительнаядокументация'],
        'В ЭДО': ['вэдо', 'статусвэдо'],
        'дней просрочки': ['днейпросрочки', 'просрочка', 'днейдодедлайна', 'просрочкадней']
      };

      targets.forEach(function(target) {
        var normTarget = target.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');

        // 1. Проверяем точные синонимы из словаря
        if (keyAliases[target]) {
          var aliasMatch = keys.find(function(k) {
            if (usedCols.has(k)) return false;
            var nk = k.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');
            return keyAliases[target].some(function(al){ return nk === al || nk.startsWith(al) || al.startsWith(nk); });
          });
          if (aliasMatch) {
            colMap[target] = aliasMatch;
            usedCols.add(aliasMatch);
            return;
          }
        }
        
        // 2. Ищем идеальное совпадение
        var exactMatch = keys.find(function(k) {
          var nk = k.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');
          return nk === normTarget && !usedCols.has(k);
        });
        
        if (exactMatch) {
          colMap[target] = exactMatch;
          usedCols.add(exactMatch);
          return;
        }

        // 3. Ищем мягкое совпадение
        var bestMatch = null;
        var minDistance = 2;

        for (var i = 0; i < keys.length; i++) {
          var key = String(keys[i]);
          if (usedCols.has(key)) continue;

          var normKey = key.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]/g, '');
          if ((normKey.includes(normTarget) || normTarget.includes(normKey)) && normTarget.length > 2) {
            bestMatch = key;
            break;
          }

          var dist = levenshtein(normKey, normTarget);
          if (dist < minDistance) {
            minDistance = dist;
            bestMatch = key;
          }
        }
        
        if (bestMatch) {
          colMap[target] = bestMatch;
          usedCols.add(bestMatch);
        }
      });

      // --- ШАГ 2: ПАРСИНГ СТРОК И ГРУППИРОВКА ПОЗИЦИЙ ПО ЗАЯВКЕ ---
      var sheetTasks = {};
      var sheetTaskOrder = [];
      var amountColIdx = colMap['Сумма договора'] ? colIndexByHeader[colMap['Сумма договора']] : undefined;
      var inOrderColIdx = colMap['В заказе'] ? colIndexByHeader[colMap['В заказе']] : undefined;
      var factColIdx = colMap['Факт'] ? colIndexByHeader[colMap['Факт']] : undefined;
      var distColIdx = colMap['Удаленность'] ? colIndexByHeader[colMap['Удаленность']] : undefined;

      for (var ri = 0; ri < rows.length; ri++) {
        var row = rows[ri];
        var num = strVal(row[colMap['Номер']]).trim();
        if (!num) continue;

        var excelRowIdx = (typeof row.__rowNum__ === 'number') ? row.__rowNum__ : (range.s.r + 1 + ri);
        var isAmountMergedCont = Boolean(amountColIdx !== undefined && mergedContinuationKeys.has(excelRowIdx + ':' + amountColIdx));
        var isAmountMergedBlock = Boolean(amountColIdx !== undefined && (isAmountMergedCont || mergedBlockMasterKeys.has(excelRowIdx + ':' + amountColIdx)));
        var isInOrderMergedCont = Boolean(inOrderColIdx !== undefined && mergedContinuationKeys.has(excelRowIdx + ':' + inOrderColIdx));
        var isFactMergedCont = Boolean(factColIdx !== undefined && mergedContinuationKeys.has(excelRowIdx + ':' + factColIdx));
        var isDistMergedCont = Boolean(distColIdx !== undefined && mergedContinuationKeys.has(excelRowIdx + ':' + distColIdx));

        var work = strVal(row[colMap['ТИП РАБОТ']]);
        var inOrder = isInOrderMergedCont ? 0 : parseNum(row[colMap['В заказе']]);
        var rawFact = row[colMap['Факт']];
        var hasFact = !isFactMergedCont && rawFact !== null && rawFact !== undefined && String(rawFact).trim() !== '';
        var fact = hasFact ? parseNum(rawFact) : null;
        var priceUnit = parseNum(row[colMap['Стоимость за ед.']]);
        var rowAmount = parseNum(row[colMap['Сумма договора']]);
        var contractor = strVal(row[colMap['Подрядчик']]);
        var distKm = isDistMergedCont ? 0 : parseNum(row[colMap['Удаленность']]);

        var lineAmount = (inOrder > 0 && priceUnit > 0) ? Math.round(inOrder * priceUnit) : 0;
        var itemAmount = isAmountMergedBlock
          ? (lineAmount > 0 ? lineAmount : (isAmountMergedCont ? 0 : rowAmount))
          : (lineAmount > 0 ? lineAmount : (rowAmount || 0));
        var itemPrice = priceUnit || (inOrder > 0 && itemAmount > 0 ? Math.round(itemAmount / inOrder) : 0);
        var effectiveRowAmountForTask = isAmountMergedCont ? 0 : rowAmount;

        var itemObj = {
          workType: work || 'Монтажные работы',
          quantity: inOrder,
          unit: 'шт.',
          priceCustomer: itemPrice,
          amountCustomer: itemAmount,
          contractor: contractor || null,
          distanceKm: distKm || 0
        };

        if (sheetTasks[num]) {
          var existing = sheetTasks[num];
          if (contractor && !existing.contractor) {
            existing.contractor = contractor;
            existing.items.forEach(function(prevIt) {
              if (!prevIt.contractor) prevIt.contractor = contractor;
            });
          } else if (!itemObj.contractor && existing.contractor) {
            itemObj.contractor = existing.contractor;
          }
          existing.items.push(itemObj);
          existing.inOrder = (existing.inOrder || 0) + inOrder;
          if (hasFact) existing.fact = (existing.fact === null ? 0 : (Number(existing.fact) || 0)) + fact;
          if (effectiveRowAmountForTask > 0) existing.amount = (existing.amount || 0) + effectiveRowAmountForTask;
          if (!existing.workType && work) existing.workType = work;
          else if (work && !existing.workType.includes(work)) {
            existing.workType += '; ' + work;
          }

          // Обогащаем статус, ЭДО и приемку из последующих строк заявки (если в первой строке были пустыми)
          var rowRawSt = strVal(row[colMap['Статус']]).toLowerCase();
          if (existing.status !== 'done' && existing.status !== 'paid') {
            if (rowRawSt.includes('оплачен') || rowRawSt.includes('оплата') || rowRawSt.includes('закрыт')) {
              existing.status = 'paid';
              existing.stage = 'payment';
            } else if (rowRawSt.includes('готов') || rowRawSt.includes('сдан') || rowRawSt.includes('принят') || rowRawSt.includes('выполнен') || rowRawSt.includes('завершен') || rowRawSt.includes('ок')) {
              existing.status = 'done';
              existing.stage = 'acceptance';
            }
          }
          var rowEdo = strVal(row[colMap['№ документа в ЭДО']]);
          if (!existing.edoNumber && rowEdo) existing.edoNumber = rowEdo;
          var rowPriemka = strVal(row[colMap['Приёмка']]);
          if (!existing.priemka && rowPriemka) existing.priemka = rowPriemka;
          var rowOplata = strVal(row[colMap['Оплата подрядчику']]);
          if (!existing.oplata && rowOplata) existing.oplata = rowOplata;
          continue;
        }

        var rawStatus = strVal(row[colMap['Статус']]).toLowerCase();
        var status = 'progress';
        if (rawStatus.includes('оплачен') || rawStatus.includes('оплата') || rawStatus.includes('закрыт')) {
          status = 'paid';
        } else if (rawStatus.includes('готов') || rawStatus.includes('сдан') || rawStatus.includes('принят') || rawStatus.includes('выполнен') || rawStatus.includes('завершен') || rawStatus.includes('ок')) {
          status = 'done';
        } else if (rawStatus.includes('отмен') || rawStatus.includes('стоп') || rawStatus.includes('отказ')) {
          status = 'cancelled';
        }

        var dlDate = parseDate(row[colMap['Дата окончания работ']]);
        var overdue = parseNum(row[colMap['дней просрочки']]);
        if (status === 'done' || status === 'paid') {
          overdue = 0;
        } else if (dlDate) {
          var dlParsed = new Date(dlDate + 'T00:00:00');
          var nowZero = new Date();
          nowZero.setHours(0, 0, 0, 0);
          if (!isNaN(dlParsed.getTime())) {
            var diffDays = Math.ceil((nowZero.getTime() - dlParsed.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays > 0) {
              overdue = Math.max(diffDays, overdue > 0 ? overdue : 0);
            } else {
              overdue = 0;
            }
          }
        }
        var addr = strVal(row[colMap['Адрес']]);

        var rawOplata = strVal(row[colMap['Оплата подрядчику']]).toLowerCase();
        var rawPriemka = strVal(row[colMap['Приёмка']]).toLowerCase();
        var rawIdStatus = strVal(row[colMap['ИД']]).toLowerCase();
        var rawObsledovanie = strVal(row[colMap['Обследование']]).toLowerCase();
        var dataVyhoda = parseDate(row[colMap['Дата выхода']]);

        var stage = 'request';
        if (status === 'paid') {
          stage = 'payment';
        } else if (status === 'done' || rawPriemka.includes('принят') || rawPriemka.includes('да') || rawPriemka.includes('+') || rawIdStatus.includes('принят')) {
          stage = 'acceptance';
        } else if (rawOplata.includes('оплач') || rawIdStatus.includes('оплач')) {
          stage = 'payment';
        } else if (fact > 0 && inOrder > 0 && fact >= inOrder) {
          stage = 'control';
        } else if (dataVyhoda || fact > 0 || status === 'progress') {
          stage = 'install';
        } else if (rawObsledovanie && rawObsledovanie !== '-' && rawObsledovanie !== 'нет') {
          stage = 'survey';
        }

        if (stage === 'request' && status !== 'cancelled' && status !== 'done' && status !== 'paid') {
          status = 'pending';
        }

        var taskObj = {
          id: num, 
          sheet: shName,
          _excelRow: excelRowIdx + 1,
          title: num + (addr ? ' — ' + addr.slice(0, 80) : ''),
          region: strVal(row[colMap['Регион']]).split(/[\s,\n]/)[0].trim(),
          address: addr,
          workType: work,
          tipObj: strVal(row[colMap['Тип объекта']]),
          gosb: strVal(row[colMap['№ ГОСБ']]),
          vsp: strVal(row[colMap['№ ВСП']]),
          dateZayavki: parseDate(row[colMap['Дата заявки']]),
          deadline: dlDate,
          currentDate: parseDate(row[colMap['Текущая дата']]),
          manager: strVal(row[colMap['Менеджер Заказчика'] || colMap['Менеджер Сбера'] || colMap['Менеджер']]),
          contact: strVal(row[colMap['Контакт']]),
          contractor: contractor,
          inOrder: inOrder,
          fact: fact,
          obsledovanie: strVal(row[colMap['Обследование']]),
          dostup: strVal(row[colMap['Доступ']]),
          dataVyhoda: dataVyhoda,
          priemka: strVal(row[colMap['Приёмка']]),
          oplata: strVal(row[colMap['Оплата подрядчику']]),
          idStatus: strVal(row[colMap['ИД']]),
          amount: rowAmount,
          distanceKm: distKm,
          pricePerUnit: priceUnit,
          tmc: parseNum(row[colMap['ТМЦ']]),
          extras: parseNum(row[colMap['Допы']]),
          overdueDays: overdue,
          techLink: strVal(row[colMap['Ссылка на Тех.Информацию']]),
          edoNumber: strVal(row[colMap['№ документа в ЭДО']]),
          invoiceInfo: strVal(row[colMap['№ счета/сумма']]),
          vedoStatus: strVal(row[colMap['В ЭДО']]),
          excelComment: strVal(row[colMap['Комментарий']]),
          status: status, 
          stage: stage,
          archived: false,
          items: [itemObj],
          rawData: (function() {
            var raw = {};
            Object.keys(row).forEach(function(k) {
              if (!k.trim().startsWith('__')) raw[k.trim()] = strVal(row[k]);
            });
            return raw;
          })()
        };

        sheetTasks[num] = taskObj;
        sheetTaskOrder.push(num);
      }

      for (var oi = 0; oi < sheetTaskOrder.length; oi++) {
        allRows.push(sheetTasks[sheetTaskOrder[oi]]);
      }
    }
    return allRows;
  }


var _pendingUniversalUpload = {
  file: null,
  wb: null,
  selectedType: 'svodnye',
  detectedType: 'svodnye'
};

function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '0 Б';
  var k = 1024;
  var sizes = ['Б', 'КБ', 'МБ', 'ГБ'];
  var i = Math.floor(Math.log(bytes) / Math.log(k));
  if (i >= sizes.length) i = sizes.length - 1;
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function closeUniversalUploadModal() {
  var m = document.getElementById('universal_upload_modal');
  if (m) m.remove();
  var ufile = document.getElementById('ufile');
  if (ufile) ufile.value = '';
}

function selectUploadType(type) {
  if (!_pendingUniversalUpload) return;
  _pendingUniversalUpload.selectedType = type;
  var types = ['svodnye', 'specialists', 'poa'];
  types.forEach(function(t) {
    var card = document.getElementById('upload_opt_' + t);
    var radio = document.getElementById('upload_radio_' + t);
    if (!card || !radio) return;
    var isSel = (t === type);
    card.style.border = isSel ? '2px solid var(--accent, #ea580c)' : '1.5px solid var(--border, #e2e8f0)';
    card.style.background = isSel ? 'rgba(234, 88, 12, 0.04)' : '#fff';
    radio.style.borderColor = isSel ? 'var(--accent, #ea580c)' : '#cbd5e1';
    radio.style.background = isSel ? 'var(--accent, #ea580c)' : '#fff';
    radio.innerHTML = isSel ? '<span style="display:block;width:6px;height:6px;border-radius:50%;background:#fff;margin:auto"></span>' : '';
  });
}

function executeUniversalUpload() {
  if (!_pendingUniversalUpload || !_pendingUniversalUpload.file) return;
  var info = _pendingUniversalUpload;
  var file = info.file;
  var selectedType = info.selectedType;
  var wb = info.wb;

  closeUniversalUploadModal();

  if (selectedType === 'svodnye') {
    runSvodnyeImport(file, wb);
  } else if (selectedType === 'specialists') {
    runSpecialistsImport(file);
  } else if (selectedType === 'poa') {
    runPoaImport(file);
  }
}

function openUploadTypeModal(file, detectedType, wb) {
  _pendingUniversalUpload = {
    file: file,
    wb: wb,
    selectedType: detectedType,
    detectedType: detectedType
  };

  var old = document.getElementById('universal_upload_modal');
  if (old) old.remove();

  var isDocx = /\.docx$/i.test(file.name || '');
  var ext = (file.name || '').split('.').pop().toUpperCase();

  var modal = document.createElement('div');
  modal.id = 'universal_upload_modal';
  modal.className = 'modal-overlay';
  modal.style.zIndex = '1200';

  function buildCard(type, icon, title, formats, desc) {
    var isSelected = (type === detectedType);
    var isDetected = (type === detectedType);
    var isDisabled = isDocx && (type === 'svodnye' || type === 'poa');

    var borderStyle = isSelected ? '2px solid var(--accent, #ea580c)' : '1.5px solid var(--border, #e2e8f0)';
    var bgStyle = isSelected ? 'rgba(234, 88, 12, 0.04)' : '#fff';
    var clickAttr = isDisabled ? '' : 'onclick="selectUploadType(\'' + type + '\')"';
    var cursorStyle = isDisabled ? 'cursor:not-allowed; opacity:.55; background:#f8fafc;' : 'cursor:pointer;';

    return '<div id="upload_opt_' + type + '" class="upload-type-card" ' + clickAttr + ' ' +
      'style="border-radius:10px; border:' + borderStyle + '; background:' + bgStyle + '; padding:12px 14px; transition:all .15s ease; ' + cursorStyle + '">' +
        '<div style="display:flex; align-items:flex-start; justify-content:space-between; gap:12px">' +
          '<div style="display:flex; align-items:flex-start; gap:12px">' +
            '<div style="font-size:1.6rem; line-height:1; padding-top:2px">' + icon + '</div>' +
            '<div>' +
              '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">' +
                '<span class="fw7" style="font-size:.92rem; color:var(--text)">' + title + '</span>' +
                '<span class="badge b-blue" style="font-size:.65rem; padding:1px 6px">' + formats + '</span>' +
              '</div>' +
              '<div class="t3" style="font-size:.76rem; margin-top:3px; line-height:1.35">' + desc + '</div>' +
              (isDisabled ? '<div style="font-size:.72rem; color:#dc2626; margin-top:4px; font-weight:600">⚠️ Формат .docx поддерживается только для специалистов</div>' : '') +
            '</div>' +
          '</div>' +
          '<div style="display:flex; flex-direction:column; align-items:flex-end; gap:6px; flex-shrink:0">' +
            (isDetected ? '<span class="badge b-green" style="font-size:.68rem; font-weight:700">✓ Распознано</span>' : '') +
            '<div id="upload_radio_' + type + '" style="width:18px; height:18px; border-radius:50%; border:2px solid ' + (isSelected ? 'var(--accent, #ea580c)' : '#cbd5e1') + '; background:' + (isSelected ? 'var(--accent, #ea580c)' : '#fff') + '; display:flex; align-items:center; justify-content:center; margin-top:2px">' +
              (isSelected ? '<span style="display:block;width:6px;height:6px;border-radius:50%;background:#fff;margin:auto"></span>' : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  modal.innerHTML = '<div class="modal-box" style="max-width:580px; width:95%; border-radius:12px; box-shadow:0 20px 25px -5px rgba(0,0,0,0.2), 0 10px 10px -5px rgba(0,0,0,0.1); padding:1.4rem 1.5rem; background:var(--surface,#fff);">' +
    '<div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:.9rem; border-bottom:1px solid var(--border); padding-bottom:.75rem">' +
      '<div style="display:flex; align-items:center; gap:8px">' +
        '<span style="font-size:1.35rem">📥</span>' +
        '<h3 style="margin:0; font-size:1.08rem; font-weight:700">Подтверждение импорта файла</h3>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="closeUniversalUploadModal()" style="font-size:1.1rem; line-height:1; padding:4px 8px">✕</button>' +
    '</div>' +

    '<div style="background:#f8fafc; border:1px solid var(--border); border-radius:8px; padding:10px 14px; margin-bottom:1.1rem; display:flex; align-items:center; justify-content:space-between; gap:12px">' +
      '<div style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:400px">' +
        '<div class="fw6" style="font-size:.88rem; color:var(--text); overflow:hidden; text-overflow:ellipsis" title="' + escHtml(file.name) + '">📄 ' + escHtml(file.name) + '</div>' +
        '<div class="t3" style="font-size:.75rem; margin-top:2px">Размер: ' + formatFileSize(file.size) + '</div>' +
      '</div>' +
      '<span class="badge b-blue" style="font-size:.72rem; font-weight:700">' + ext + '</span>' +
    '</div>' +

    '<div class="t2" style="font-size:.82rem; font-weight:600; margin-bottom:.6rem">' +
      'Система проанализировала файл. Подтвердите или выберите нужный тип данных:' +
    '</div>' +

    '<div style="display:flex; flex-direction:column; gap:.6rem; margin-bottom:1.4rem">' +
      buildCard('svodnye', '📊', 'Сводная таблица заявок', '.xlsx / .xls', 'Импорт и обновление заявок заказчиков (листы «Заявки 20XX»). Пакетная выгрузка по 200 строк с сохранением истории и чатов.') +
      buildCard('specialists', '👷', 'Справочник специалистов', '.docx / .xlsx', 'База полевых монтажников и инженеров с паспортами и телефонами для формирования писем на допуск.') +
      buildCard('poa', '📜', 'Реестр доверенностей', '.xlsx / .xls', 'Реестр доверенностей с номерами, сроками действия и авто-сопоставлением контрагентов.') +
    '</div>' +

    '<div style="display:flex; justify-content:flex-end; gap:.6rem; border-top:1px solid var(--border); padding-top:1rem">' +
      '<button type="button" class="btn btn-ghost" onclick="closeUniversalUploadModal()">Отмена</button>' +
      '<button type="button" class="btn btn-primary" onclick="executeUniversalUpload()" style="font-weight:600; padding:.5rem 1.4rem">' +
        'Запустить импорт →' +
      '</button>' +
    '</div>' +
  '</div>';

  modal.addEventListener('click', function(e) {
    if (e.target === modal) closeUniversalUploadModal();
  });

  document.body.appendChild(modal);
}

// ─── ИМПОРТ: СВОДНЫЕ ТАБЛИЦЫ (НЕИЗМЕННЫЙ АЛГОРИТМ ПАРСИНГА) ───────────────────
function runSvodnyeImport(file, wb) {
  var st = document.getElementById('ustatus');
  function setStatus(html) { if (st) st.innerHTML = html; }
  function showErr(msg) {
    setStatus('<div class="banner" style="background:#FEE2E2;border:1px solid #FECACA"><div><div class="banner-title" style="color:#B91C1C">❌ Ошибка</div><div class="banner-body">' + msg + '</div></div></div>');
  }

  function proceedWithWorkbook(workbook) {
    var hasSheets = workbook.SheetNames.some(function(n){ return n.startsWith('Заявки'); });
    if (!hasSheets) {
      setStatus('<div class="banner banner-warn"><div><div class="banner-title">⚠️ Файл не распознан как сводная таблица</div><div class="banner-body">В файле нет листов «Заявки 20XX». Убедитесь, что выбран корректный файл реестра заявок. Данные не изменены.</div></div></div>');
      return;
    }

    setStatus('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.6rem">Парсинг сводной таблицы заявок…</p></div>');

    setTimeout(function() {
      try {
        var rows = clientParseSvodnye(workbook);
        var total = rows.length;
        var sent = 0;
        var BATCH = 200; // Стабильный размер пачки для Railway
        
        var p = Math.round((sent / total) * 100);
        setStatus(
          '<div style="margin-top:1rem">' +
            '<div style="display:flex; justify-content:space-between; font-size:.8rem; font-weight:600; margin-bottom:6px">' +
              '<span>Импорт в базу...</span><span>' + p + '% (' + sent + ' / ' + total + ')</span>' +
            '</div>' +
            '<div class="prog"><div class="prog-fill" style="width:' + p + '%"></div></div>' +
          '</div>'
        );

        var currentBatchId = null;
        function sendBatch(isFirst) {
          var batch = rows.slice(sent, sent + BATCH);
          if (!batch.length) {
            // Финальная загрузка статистики и данных после успеха
            return Promise.all([api('/stats'), api('/tasks'), api('/chains'), api('/import-info')])
              .then(function(res){
                S.stats=res[0]; S.tasks=res[1]; S.chains=res[2]; S.importInfo=res[3];
                setStatus('<div class="banner banner-ok"><div><div class="banner-title">✅ Импорт успешен!</div><div class="banner-body">Загружено <strong>' + fmtN(total) + ' заявок</strong></div></div><div class="row" style="gap:.5rem"><button class="btn btn-sm" onclick="go(\'tasks\')">К заявкам</button></div></div>');
                renderApp();
              });
          }

          return fetch('/api/excel/import-rows', {
            method: 'POST', 
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '')
            },
            body: JSON.stringify({rows: batch, name: file.name, isFirst: isFirst, totalRows: total, isLast: (sent + batch.length >= total), batchId: currentBatchId})
          })
          .then(function(r) {
            if (!r.ok) throw new Error('Ошибка сервера: ' + r.status);
            return r.json();
          })
          .then(function(result) {
            if (result.error) throw new Error(result.error);
            if (result.batchId) currentBatchId = result.batchId;
            sent += batch.length;
            var p = Math.round((sent / total) * 100);
            setStatus(
              '<div style="margin-top:1rem">' +
                '<div style="display:flex; justify-content:space-between; font-size:.8rem; font-weight:600; margin-bottom:6px">' +
                  '<span>Импорт в базу...</span><span>' + p + '% (' + sent + ' / ' + total + ')</span>' +
                '</div>' +
                '<div class="prog"><div class="prog-fill" style="width:' + p + '%"></div></div>' +
              '</div>'
            );
            return sendBatch(false);
          });
        }

        sendBatch(true).catch(function(e){ showErr(e.message); });
      } catch(e) { showErr('Ошибка парсинга: ' + e.message); }
    }, 50);
  }

  if (wb) {
    proceedWithWorkbook(wb);
  } else {
    setStatus('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.6rem">Читаем файл…</p></div>');
    var reader = new FileReader();
    reader.onload = function(e) {
      try {
        var data = new Uint8Array(e.target.result);
        var parsedWb = XLSX.read(data, {type:'array', cellDates:true, cellFormula:false, cellText:false});
        proceedWithWorkbook(parsedWb);
      } catch(err) {
        showErr('Ошибка чтения файла: ' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }
}

// ─── ИМПОРТ: СПЕЦИАЛИСТЫ (.DOCX / .XLSX) ───────────────────────────────────────
function runSpecialistsImport(file) {
  var st = document.getElementById('ustatus');
  function setStatus(html) { if (st) st.innerHTML = html; }
  function showErr(msg) {
    setStatus('<div class="banner" style="background:#FEE2E2;border:1px solid #FECACA"><div><div class="banner-title" style="color:#B91C1C">❌ Ошибка</div><div class="banner-body">' + msg + '</div></div></div>');
  }

  setStatus('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.6rem">Загрузка и обработка файла специалистов…</p></div>');

  var fd = new FormData();
  fd.append('file', file);

  fetch('/api/directories/upload-specialists', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '')
    },
    body: fd
  })
  .then(function(r) {
    if (!r.ok) return r.json().then(function(j) { throw new Error(j.error || ('Ошибка сервера: ' + r.status)); });
    return r.json();
  })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    if (typeof api === 'function') {
      api('/specialists').then(function(specs) { S.specialists = specs; }).catch(function(){});
    }
    var msg = 'Добавлено новых специалистов: <strong>' + (res.inserted || 0) + '</strong>, обновлено существующих: <strong>' + (res.updated || 0) + '</strong> (всего обработано: ' + (res.total || 0) + ').';
    setStatus(
      '<div class="banner banner-ok"><div>' +
        '<div class="banner-title">✅ Специалисты успешно импортированы!</div>' +
        '<div class="banner-body">' + msg + '</div>' +
      '</div></div>' +
      '<div class="row" style="gap:.5rem; margin-top:.5rem">' +
        '<button class="btn btn-sm" onclick="go(\'users\')">Открыть специалистов</button>' +
      '</div>'
    );
  })
  .catch(function(e) {
    showErr(e.message);
  });
}

// ─── ИМПОРТ: ДОВЕРЕННОСТИ (.XLSX) ─────────────────────────────────────────────
function runPoaImport(file) {
  var st = document.getElementById('ustatus');
  function setStatus(html) { if (st) st.innerHTML = html; }
  function showErr(msg) {
    setStatus('<div class="banner" style="background:#FEE2E2;border:1px solid #FECACA"><div><div class="banner-title" style="color:#B91C1C">❌ Ошибка</div><div class="banner-body">' + msg + '</div></div></div>');
  }

  setStatus('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.6rem">Загрузка реестра доверенностей и сопоставление контрагентов…</p></div>');

  var fd = new FormData();
  fd.append('file', file);

  fetch('/api/directories/upload-poa', {
    method: 'POST',
    headers: {
      'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '')
    },
    body: fd
  })
  .then(function(r) {
    if (!r.ok) return r.json().then(function(j) { throw new Error(j.error || ('Ошибка сервера: ' + r.status)); });
    return r.json();
  })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    var p = res.poa || {};
    var c = res.contractors || {};
    if (typeof api === 'function') {
      api('/contractors').then(function(conts) { S.contractors = conts; }).catch(function(){});
      api('/powers-of-attorney').then(function(poas) { S.powersOfAttorney = poas; }).catch(function(){});
    }
    var msg = 'Доверенностей добавлено: <strong>' + (p.inserted || 0) + '</strong>, обновлено: <strong>' + (p.updated || 0) + '</strong>.<br>' +
              'Контрагентов связано и актуализировано: <strong>' + ((c.added || 0) + (c.updated || 0)) + '</strong>.';
    setStatus(
      '<div class="banner banner-ok"><div>' +
        '<div class="banner-title">✅ Реестр доверенностей успешно импортирован!</div>' +
        '<div class="banner-body">' + msg + '</div>' +
      '</div></div>' +
      '<div class="row" style="gap:.5rem; margin-top:.5rem">' +
        '<button class="btn btn-sm" onclick="go(\'contractors\')">К контрагентам</button>' +
        '<button class="btn btn-sm btn-ghost" onclick="go(\'users\')">К доверенностям</button>' +
      '</div>'
    );
  })
  .catch(function(e) {
    showErr(e.message);
  });
}

// ─── ТОЧКА ВХОДА ДЛЯ ЗАГРУЗКИ ФАЙЛА В СЦЕНАРИИ 1 ──────────────────────────────
function doUpload(file) {
  if (!file) return;
  var name = file.name || '';
  var isDocx = /\.docx$/i.test(name);
  var isXls = /\.(xlsx|xls)$/i.test(name);

  if (!isDocx && !isXls) {
    alert('Неподдерживаемый формат файла. Пожалуйста, выберите файл .xlsx, .xls или .docx');
    return;
  }

  var st = document.getElementById('ustatus');
  function setStatus(html) { if (st) st.innerHTML = html; }

  // 1. Файл Word (.docx) — гарантированно справочник специалистов
  if (isDocx) {
    openUploadTypeModal(file, 'specialists', null);
    return;
  }

  // 2. Файлы Excel (.xlsx / .xls) — анализируем листы и структуру
  setStatus('<div class="spin-wrap"><div class="spin"></div><p style="margin-top:.6rem">Анализируем структуру файла…</p></div>');

  var reader = new FileReader();
  reader.onload = function(e) {
    try {
      var data = new Uint8Array(e.target.result);
      var wb = XLSX.read(data, {type:'array', cellDates:true, cellFormula:false, cellText:false});
      var sheetNames = wb.SheetNames || [];

      var hasSvodnyeSheets = sheetNames.some(function(n){ return /^Заявки/i.test(n) || n.indexOf('Заявки') !== -1; });
      var hasPoaSheets = sheetNames.some(function(n){ return /довер/i.test(n); });
      var hasSpecSheets = sheetNames.some(function(n){ return /специалист|монтажн|паспорт|сотрудник/i.test(n); });

      var detected = 'svodnye';
      if (hasSvodnyeSheets) {
        detected = 'svodnye';
      } else if (hasPoaSheets) {
        detected = 'poa';
      } else if (hasSpecSheets) {
        detected = 'specialists';
      } else {
        // Дополнительная проверка шапки первого листа
        try {
          var firstSheet = wb.Sheets[sheetNames[0]];
          if (firstSheet) {
            var rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1, range: 0, defval: '' });
            var flatStr = (rows.slice(0, 5).flat() || []).join(' ').toLowerCase();
            if (/довер/i.test(flatStr)) detected = 'poa';
            else if (/монтажн|паспорт|специалист/i.test(flatStr)) detected = 'specialists';
            else detected = 'svodnye';
          }
        } catch(_) {
          detected = 'svodnye';
        }
      }

      setStatus('');
      openUploadTypeModal(file, detected, wb);
    } catch(err) {
      setStatus('<div class="banner" style="background:#FEE2E2;border:1px solid #FECACA"><div><div class="banner-title" style="color:#B91C1C">❌ Ошибка чтения файла</div><div class="banner-body">' + err.message + '</div></div></div>');
    }
  };
  reader.readAsArrayBuffer(file);
}



// ─── ACTIONS ─────────────────────────────────────────────────────────────────
function processPdfWithAi(inputEl) {
  var files = inputEl && inputEl.files ? Array.from(inputEl.files) : [];
  if (!files.length) return;
  var zipFiles = files.filter(function(f) { return /\.zip$/i.test(f.name || ''); });
  if (zipFiles.length) {
    uploadArchiveBatch(zipFiles);
    inputEl.value = '';
    return;
  }
  var file = files[0];
  if (!/\.pdf$/i.test(file.name || '')) {
    alert('Выберите .pdf файл заказа или .zip архив(ы)');
    inputEl.value = '';
    return;
  }

  S.activeArchiveJobId = null;
  S.pendingPdfFile = file; // Запоминаем файл для прикрепления к заявке

  switchDocTab('pdf');
  updateDocTabBadges();

  var emptyMsg = document.getElementById('ai_pdf_empty_msg');
  if (emptyMsg) emptyMsg.style.display = 'none';

  // Загружаем PDF в превью прямо в браузере
  var previewWrap = document.getElementById('ai_pdf_preview_wrap');
  var previewFrame = document.getElementById('ai_pdf_preview_frame');
  if (previewWrap && previewFrame) {
    previewFrame.src = URL.createObjectURL(file);
    previewWrap.style.display = 'block';
  }
  var fd = new FormData();
  fd.append('file', file);

  var btn = document.getElementById('btn_ai_pdf_upload') || inputEl.nextElementSibling;
  S.aiParserBtnText = btn.innerHTML; // Запоминаем текст кнопки
  S.aiParserBtn = btn;
  S.aiParserInput = inputEl;

  btn.innerHTML = '<span class="btn-spinner"></span> Анализ документа...';
  btn.disabled = true;

  var logBox = document.getElementById('ai_log_box');
  var logContent = document.getElementById('ai_log_content');
  if (logBox && logContent) {
    logContent.innerHTML = '';
    logBox.style.display = 'block';
    logBox.classList.add('terminal-pulse');
  }
  fetch('/api/ai/parse-pdf', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + S.token },
    body: fd
  })
  .then(function(r) {
    if (!r.ok) return r.text().then(function(text) { throw new Error(text); });
    return r.json();
  })
  .catch(function(e) {
    btn.innerHTML = S.aiParserBtnText;
    btn.disabled = false;
    inputEl.value = '';
    alert('Ошибка загрузки файла: ' + e.message);
  });
}

// ─── TABS & PENDING FILES (Заказ / Схема / Чек-лист / Доп. файлы) ────────────
S.pendingSchemeFiles = S.pendingSchemeFiles || [];
S.pendingChecklistFiles = S.pendingChecklistFiles || [];
S.pendingExtraFiles = S.pendingExtraFiles || [];
S.archiveJobs = S.archiveJobs || [];
S.activeArchiveJobId = S.activeArchiveJobId || null;
S._archiveBlobUrls = S._archiveBlobUrls || [];
S._extractedTexts = S._extractedTexts || {};
S._activeTextSource = S._activeTextSource || 'order';
S._lastTextSelection = '';
S._activeMatchedAgreementId = null;

var TEXT_SOURCE_LABELS = {
  order: 'Заказ PDF',
  checklist: 'Чек-лист',
  tz: 'ТЗ / Акты',
  scheme: 'Шапка схемы'
};

window.renderExtractedTextPanel = function(extractedObj) {
  S._extractedTexts = (extractedObj && typeof extractedObj === 'object') ? extractedObj : {};
  S._lastTextSelection = '';
  var pillsEl = document.getElementById('nt_text_source_pills');
  var boxEl = document.getElementById('nt_extracted_text_box');
  var keys = ['order', 'checklist', 'tz', 'scheme'].filter(function(k) {
    return S._extractedTexts[k] && String(S._extractedTexts[k]).trim().length > 0;
  });

  if (!keys.length) {
    if (pillsEl) pillsEl.innerHTML = '';
    if (boxEl) boxEl.textContent = 'Распознанный текст документов появится здесь после разбора PDF или ZIP-архива.';
    if (typeof updateDocTabBadges === 'function') updateDocTabBadges();
    return;
  }

  if (keys.indexOf(S._activeTextSource) === -1) {
    S._activeTextSource = keys[0];
  }
  if (pillsEl) {
    pillsEl.innerHTML = keys.map(function(k) {
      var act = k === S._activeTextSource ? ' active' : '';
      return '<button type="button" class="semi-auto-pill' + act + '" data-text-source="' + k + '">' +
        escHtml(TEXT_SOURCE_LABELS[k] || k) + '</button>';
    }).join('');
  }
  if (boxEl) {
    boxEl.textContent = String(S._extractedTexts[S._activeTextSource] || '');
  }
  if (typeof updateDocTabBadges === 'function') updateDocTabBadges();
};

function getSelectedTextForSemiAuto() {
  var boxEl = document.getElementById('nt_extracted_text_box');
  var sel = window.getSelection ? window.getSelection() : null;
  if (sel && sel.rangeCount > 0 && boxEl) {
    var txt = String(sel.toString() || '').trim();
    if (txt && boxEl.contains(sel.anchorNode)) {
      S._lastTextSelection = txt;
      return txt;
    }
  }
  return String(S._lastTextSelection || '').trim();
}

function insertTextIntoField(targetId, isNum, isAppend) {
  var raw = getSelectedTextForSemiAuto();
  if (!raw) {
    if (typeof showToast === 'function') {
      showToast('Сначала выделите фрагмент текста в окне выше', 'warn');
    } else {
      alert('Сначала выделите фрагмент текста в окне выше');
    }
    return;
  }
  var el = document.getElementById(targetId);
  if (!el) return;

  var val = raw.replace(/\s+/g, ' ').trim();
  if (isNum) {
    var cleaned = val.replace(/\s+/g, '').replace(',', '.').match(/-?\d+(?:\.\d+)?/);
    if (!cleaned) {
      if (typeof showToast === 'function') showToast('В выделенном фрагменте не найдено число', 'warn');
      return;
    }
    val = String(Math.round(Number(cleaned[0])));
  }

  if (isAppend && el.value.trim()) {
    el.value = el.value.trim() + '; ' + val;
  } else {
    el.value = val;
  }

  if (targetId === 'nt_amount' || targetId === 'nt_inOrder') {
    var amtEl = document.getElementById('nt_amount');
    var ordEl = document.getElementById('nt_inOrder');
    var ppuEl = document.getElementById('nt_pricePerUnit');
    var amt = amtEl ? Number(amtEl.value) : 0;
    var ord = ordEl ? Number(ordEl.value) : 0;
    if (ppuEl && amt > 0 && ord > 0) {
      ppuEl.value = String(Math.round(amt / ord));
    }
  }

  el.classList.remove('field-flash-ok');
  void el.offsetWidth;
  el.classList.add('field-flash-ok');
  setTimeout(function() { el.classList.remove('field-flash-ok'); }, 1300);
}

function setDocsFullscreen(enable) {
  var cont = document.getElementById('nt_docs_container');
  var btn = document.getElementById('btn_fullscreen_docs');
  var bd = document.getElementById('nt_docs_fs_backdrop');
  if (!cont) return;

  var shouldEnable = (enable !== undefined) ? Boolean(enable) : !cont.classList.contains('docs-fullscreen-active');
  if (shouldEnable) {
    if (!bd) {
      bd = document.createElement('div');
      bd.id = 'nt_docs_fs_backdrop';
      bd.className = 'docs-fs-backdrop';
      bd.addEventListener('click', function() { setDocsFullscreen(false); });
      document.body.appendChild(bd);
    }
    var body = document.getElementById('nt_docs_body');
    if (body) body.style.display = 'block';
    cont.classList.add('docs-fullscreen-active');
    if (btn) btn.textContent = '✕ Свернуть экран';
  } else {
    cont.classList.remove('docs-fullscreen-active');
    if (bd) bd.remove();
    if (btn) btn.textContent = '⛶ На весь экран';
  }
}

function updateCreateButtonForJob(job) {
  var createBtn = document.getElementById('btn_create_single_task');
  var openWrap = document.getElementById('nt_open_created_task_wrap');
  if (!createBtn) return;

  if (job && job.status === 'created' && job.createdTaskId) {
    createBtn.disabled = true;
    createBtn.textContent = '📌 Заявка ' + job.createdTaskId + ' уже создана';
    if (openWrap) {
      openWrap.style.display = 'block';
      openWrap.innerHTML = '<button type="button" class="btn btn-sm btn-ghost" data-open-created-task="' + escHtml(job.createdTaskId) + '">Открыть заявку →</button>';
    }
  } else {
    createBtn.disabled = false;
    createBtn.textContent = '+ Создать заявку';
    if (openWrap) {
      openWrap.style.display = 'none';
      openWrap.innerHTML = '';
    }
  }
}

function revokeArchiveBlobUrls() {
  if (!Array.isArray(S._archiveBlobUrls)) { S._archiveBlobUrls = []; return; }
  S._archiveBlobUrls.forEach(function(u) {
    try { URL.revokeObjectURL(u); } catch (e) {}
  });
  S._archiveBlobUrls = [];
}

function getArchiveFileTabType(category) {
  if (category === 'order_pdf') return 'pdf';
  if (category === 'scheme') return 'scheme';
  if (category === 'checklist') return 'checklist';
  return 'extra';
}

function fetchArchiveFileBlobUrl(jobId, fileKey) {
  return fetch('/api/ai/archives/' + encodeURIComponent(jobId) + '/files/' + encodeURIComponent(fileKey), {
    headers: { 'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '') }
  }).then(function(r) {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.blob();
  }).then(function(blob) {
    var u = URL.createObjectURL(blob);
    S._archiveBlobUrls.push(u);
    return u;
  });
}

function previewArchiveFileInTab(tabType, jobId, fileObj) {
  if (tabType === 'pdf') {
    var pdfEmpty = document.getElementById('ai_pdf_empty_msg');
    var pdfWrap = document.getElementById('ai_pdf_preview_wrap');
    var pdfFrame = document.getElementById('ai_pdf_preview_frame');
    if (!pdfWrap || !pdfFrame) return;
    if (pdfEmpty) pdfEmpty.style.display = 'none';
    fetchArchiveFileBlobUrl(jobId, fileObj.key).then(function(url) {
      pdfFrame.src = url;
      pdfWrap.style.display = 'block';
    }).catch(function() {});
    return;
  }

  var wrap = document.getElementById('nt_' + tabType + '_preview_wrap');
  var content = document.getElementById('nt_' + tabType + '_preview_content');
  var emptyMsg = document.getElementById('nt_' + tabType + '_empty_msg');
  if (!wrap || !content) return;
  if (emptyMsg) emptyMsg.style.display = 'none';

  var lower = String(fileObj.originalName || '').toLowerCase();
  var isImg = /\.(jpg|jpeg|png|webp|gif)$/i.test(lower);
  var isPdf = /\.pdf$/i.test(lower);

  if (!isImg && !isPdf) {
    content.innerHTML = '<div style="padding:1.5rem; color:var(--text-2);">' +
      '<div style="font-size:2.2rem; margin-bottom:6px;">📄</div>' +
      '<div style="font-weight:600; margin-bottom:6px;">' + escHtml(fileObj.originalName) + '</div>' +
      '<div class="t3" style="font-size:.78rem;">Файл из архива (' + Math.max(1, Math.round((fileObj.sizeBytes || 0) / 1024)) + ' КБ) будет прикреплён к заявке и загружен в Seafile.</div>' +
    '</div>';
    wrap.style.display = 'block';
    content.style.display = 'block';
    return;
  }

  content.innerHTML = '<div class="t3" style="padding:1.5rem;">Загрузка превью…</div>';
  wrap.style.display = 'block';
  fetchArchiveFileBlobUrl(jobId, fileObj.key).then(function(url) {
    if (isImg) {
      content.innerHTML = '<img src="' + url + '" class="data-viewer-img" alt="' + escHtml(fileObj.originalName) + '">';
    } else {
      content.innerHTML = '<iframe src="' + url + '" class="data-viewer-subframe"></iframe>';
    }
    content.style.display = 'block';
  }).catch(function(e) {
    content.innerHTML = '<div class="t3" style="padding:1.5rem;">Не удалось загрузить превью (' + escHtml(e.message) + ')</div>';
  });
}

function renderArchiveJobTabsPreview(job) {
  revokeArchiveBlobUrls();
  var byTab = { pdf: [], scheme: [], checklist: [], extra: [] };
  (job.files || []).forEach(function(f) {
    var tt = getArchiveFileTabType(f.category);
    byTab[tt].push(f);
  });

  if (byTab.pdf.length) {
    previewArchiveFileInTab('pdf', job.jobId, byTab.pdf[0]);
  } else {
    var pw = document.getElementById('ai_pdf_preview_wrap');
    var pf = document.getElementById('ai_pdf_preview_frame');
    var pe = document.getElementById('ai_pdf_empty_msg');
    if (pf) pf.src = '';
    if (pw) pw.style.display = 'none';
    if (pe) pe.style.display = 'block';
  }

  ['scheme', 'checklist', 'extra'].forEach(function(tt) {
    var list = byTab[tt];
    var chipsEl = document.getElementById('nt_' + tt + '_chips');
    var wrapEl = document.getElementById('nt_' + tt + '_preview_wrap');
    var contEl = document.getElementById('nt_' + tt + '_preview_content');
    var emptyEl = document.getElementById('nt_' + tt + '_empty_msg');
    if (!list.length) {
      if (chipsEl) { chipsEl.style.display = 'none'; chipsEl.innerHTML = ''; }
      if (wrapEl) wrapEl.style.display = 'none';
      if (contEl) contEl.innerHTML = '';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';
    if (chipsEl) {
      var icon = tt === 'scheme' ? '🗺️' : (tt === 'checklist' ? '📋' : '📎');
      chipsEl.style.display = 'block';
      chipsEl.innerHTML = '<div style="display:flex; gap:6px; flex-wrap:wrap;">' +
        list.map(function(f) {
          var kb = Math.max(1, Math.round((f.sizeBytes || 0) / 1024));
          return '<button type="button" class="btn btn-xs btn-ghost" data-archive-preview="' + escHtml(f.key) + '" data-archive-tab="' + tt + '" style="background:var(--orange-bg); border:1px solid var(--border); font-size:.76rem;">' +
            icon + ' ' + escHtml(f.originalName) + ' <span class="t3">(' + kb + ' КБ)</span></button>';
        }).join('') +
      '</div>';
    }
    previewArchiveFileInTab(tt, job.jobId, list[0]);
  });

  if (typeof updateDocTabBadges === 'function') updateDocTabBadges();
}

function renderArchiveAlerts(job) {
  var box = document.getElementById('nt_archive_alerts');
  if (!box) return;
  if (!job) { box.innerHTML = ''; return; }

  var html = '';
  if (job.status === 'error') {
    html += '<div class="archive-alert archive-alert-error"><b>❌ Ошибка архива ' + escHtml(job.archiveName) + ':</b> ' + escHtml(job.error || 'Неизвестная ошибка') + '</div>';
  }
  if (job.addressCheck && job.addressCheck.severity === 'error') {
    html += '<div class="archive-alert archive-alert-error"><b>❗ Расхождение адресов:</b> ' +
      (job.addressCheck.messages || []).map(escHtml).join('<br>') + '</div>';
  } else if (job.addressCheck && job.addressCheck.messages && job.addressCheck.messages.length) {
    html += '<div class="archive-alert archive-alert-warn"><b>⚠️ Проверка схемы:</b> ' +
      job.addressCheck.messages.map(escHtml).join(' ') + '</div>';
  }
  if (job.duplicateTask) {
    html += '<div class="archive-alert archive-alert-warn"><b>⚠️ Возможный дубль:</b> в базе уже есть заявка <b>' +
      escHtml(job.duplicateTask.id) + '</b> (ЭДО ' + escHtml(job.duplicateTask.edo_number || '—') + ').</div>';
  }
  if (Array.isArray(job.warnings) && job.warnings.length) {
    var filteredW = job.warnings.filter(function(w) { return !job.duplicateTask || w.indexOf(job.duplicateTask.id) === -1; });
    if (filteredW.length) {
      html += '<div class="archive-alert archive-alert-warn">' + filteredW.map(escHtml).join('<br>') + '</div>';
    }
  }
  if (job.status === 'ready' && (!job.addressCheck || job.addressCheck.severity !== 'error')) {
    html += '<div class="archive-alert archive-alert-info">✅ Анализ завершён (<b>' + escHtml(job.archiveName) + '</b>). Проверьте реквизиты, даты, регион, договор и нажмите <b>«+ Создать заявку»</b>.</div>';
  }
  if (job.status === 'created') {
    html += '<div class="archive-alert archive-alert-info">📌 Заявка <b>' + escHtml(job.createdTaskId) + '</b> создана из архива <b>' + escHtml(job.archiveName) + '</b>.' +
      (job.seafile && job.seafile.configured && job.seafile.uploaded > 0
        ? ' В Seafile загружено файлов: ' + job.seafile.uploaded + '.'
        : '') +
    '</div>';
  }
  box.innerHTML = html;
}

function renderArchiveLogs(job) {
  var logBox = document.getElementById('ai_log_box');
  var logContent = document.getElementById('ai_log_content');
  if (!logBox || !logContent) return;
  if (!job || !Array.isArray(job.logs) || !job.logs.length) {
    logBox.style.display = 'none';
    logBox.classList.remove('terminal-pulse');
    logContent.innerHTML = '';
    return;
  }
  logBox.style.display = 'block';
  if (job.status === 'processing' || job.status === 'queued') {
    logBox.classList.add('terminal-pulse');
  } else {
    logBox.classList.remove('terminal-pulse');
  }
  logContent.innerHTML = job.logs.map(function(l) {
    var tm = new Date(l.ts || Date.now()).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return '<div style="margin-bottom:2px"><span style="color:#71717a">[' + tm + ']</span> ' + escHtml(l.message) + '</div>';
  }).join('');
  logBox.scrollTop = logBox.scrollHeight;
}

function applyArchiveJobToForm(job) {
  if (!job) return;
  S.activeArchiveJobId = job.jobId;
  S._activeMatchedAgreementId = (job.matchedContract && job.matchedContract.agreement_id) ? job.matchedContract.agreement_id : null;
  S.pendingPdfFile = null;
  S.pendingSchemeFiles = [];
  S.pendingChecklistFiles = [];
  S.pendingExtraFiles = [];

  renderArchiveQueuePanel();
  renderArchiveLogs(job);
  renderArchiveAlerts(job);
  renderArchiveJobTabsPreview(job);
  window.renderExtractedTextPanel(job.extractedText || null);
  updateCreateButtonForJob(job);

  var d = job.parsed || {};
  var setVal = function(id, v) {
    var el = document.getElementById(id);
    if (el) el.value = (v !== undefined && v !== null) ? String(v) : '';
  };

  setVal('nt_id', d.id || '');
  setVal('nt_edoNumber', d.edoNumber || job.edoNumber || '');
  setVal('nt_vsp', d.vsp || '');
  setVal('nt_distanceKm', d.distanceCost ? String(d.distanceCost) : '');
  setVal('nt_region', d.region || '');
  setVal('nt_address', d.address || '');
  setVal('nt_manager', d.manager || '');
  setVal('nt_contact', d.contact || '');
  setVal('nt_workType', d.workType || '');
  setVal('nt_amount', d.amount || '');
  setVal('nt_inOrder', d.inOrder || '');
  setVal('nt_fact', '');
  setVal('nt_dateZayavki', d.dateZayavki || '');
  setVal('nt_deadline', d.deadline || '');
  setVal('nt_obsledovanie', d.obsledovanie || '');
  setVal('nt_comment', d.comment || '');

  if (d.amount && d.inOrder && Number(d.inOrder) > 0) {
    setVal('nt_pricePerUnit', Math.round(Number(d.amount) / Number(d.inOrder)));
  } else {
    setVal('nt_pricePerUnit', '');
  }

  if (job.matchedContract && job.matchedContract.id) {
    if (typeof window.setDirectoryPickerValue === 'function') {
      window.setDirectoryPickerValue('nt_contract_id', String(job.matchedContract.id));
    }
    var custName = job.matchedContract.customer_name || 'ПАО Сбербанк';
    if (typeof window.setDirectoryPickerValue === 'function') {
      window.setDirectoryPickerValue('nt_customer', custName, custName);
    }
  } else {
    if (typeof window.setDirectoryPickerValue === 'function') {
      window.setDirectoryPickerValue('nt_contract_id', '', '');
      var defCust = /^(СЗБ|УБ|ЦА|ВВБ|СИБ)-/i.test(String(d.id || '')) ? 'ПАО Сбербанк' : '';
      window.setDirectoryPickerValue('nt_customer', defCust, defCust);
    }
  }

  switchDocTab('pdf');
}

function renderArchiveQueuePanel() {
  var panel = document.getElementById('archive_queue_panel');
  var listEl = document.getElementById('archive_queue_list');
  var cntEl = document.getElementById('archive_queue_count');
  if (!panel || !listEl) return;

  var jobs = Array.isArray(S.archiveJobs) ? S.archiveJobs : [];
  if (cntEl) cntEl.textContent = String(jobs.length);
  if (!jobs.length) {
    panel.style.display = 'none';
    listEl.innerHTML = '';
    return;
  }

  panel.style.display = 'block';
  listEl.innerHTML = jobs.map(function(j) {
    var isActive = S.activeArchiveJobId === j.jobId;
    var badgeCls = 'archive-badge-queued';
    var badgeTxt = '⏳ В очереди';
    if (j.status === 'processing') {
      badgeCls = 'archive-badge-processing';
      badgeTxt = '⚙️ Разбор...';
    } else if (j.status === 'ready') {
      if ((j.addressCheck && j.addressCheck.severity === 'error') || j.duplicateTask) {
        badgeCls = 'archive-badge-warn';
        badgeTxt = (j.addressCheck && j.addressCheck.severity === 'error') ? '❗ Адрес' : '⚠️ Дубль';
      } else {
        badgeCls = 'archive-badge-ready';
        badgeTxt = '✅ Готово';
      }
    } else if (j.status === 'created') {
      badgeCls = 'archive-badge-created';
      badgeTxt = '📌 Создана';
    } else if (j.status === 'error') {
      badgeCls = 'archive-badge-error';
      badgeTxt = '❌ Ошибка';
    }

    var taskTitle = (j.parsed && j.parsed.id) ? j.parsed.id : (j.createdTaskId || '');
    var subParts = [];
    if (j.edoNumber) subParts.push('ЭДО ' + j.edoNumber);
    if (taskTitle) subParts.push('Заявка ' + taskTitle);
    if (j.files && j.files.length) subParts.push('файлов: ' + j.files.length);

    return '<div class="archive-queue-item' + (isActive ? ' is-active' : '') + (j.status === 'created' ? ' is-created' : '') + '" data-archive-select="' + escHtml(j.jobId) + '">' +
      '<div class="archive-queue-main">' +
        '<div class="archive-queue-name" title="' + escHtml(j.archiveName) + '">📦 ' + escHtml(j.archiveName) + '</div>' +
        '<div class="archive-queue-sub">' + escHtml(subParts.join(' · ') || 'Подготовка...') + '</div>' +
      '</div>' +
      '<div class="archive-queue-actions">' +
        '<span class="archive-badge ' + badgeCls + '">' + badgeTxt + '</span>' +
        '<button type="button" class="archive-remove-btn" data-archive-remove="' + escHtml(j.jobId) + '" title="Убрать из списка">&times;</button>' +
      '</div>' +
    '</div>';
  }).join('');
}

function uploadArchiveBatch(fileList) {
  var files = Array.from(fileList || []).filter(function(f) { return /\.zip$/i.test(f.name || ''); });
  if (!files.length) {
    alert('Выберите один или несколько файлов формата .zip');
    return;
  }

  var fd = new FormData();
  files.forEach(function(f) { fd.append('files', f, f.name); });

  var zipBtn = document.getElementById('btn_ai_zip_upload');
  var origHtml = zipBtn ? zipBtn.innerHTML : '';
  if (zipBtn) {
    zipBtn.innerHTML = '<span class="btn-spinner"></span> Загрузка...';
    zipBtn.disabled = true;
  }

  fetch('/api/ai/archives/upload', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '') },
    body: fd
  }).then(function(r) {
    return r.json().then(function(j) {
      if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
      return j;
    });
  }).then(function(res) {
    if (zipBtn) { zipBtn.innerHTML = origHtml; zipBtn.disabled = false; }
    var added = Array.isArray(res.jobs) ? res.jobs : [];
    if (!Array.isArray(S.archiveJobs)) S.archiveJobs = [];
    var rank = { queued: 0, processing: 1, ready: 2, error: 2, created: 3 };
    var mergedAdded = [];
    var dupNames = [];
    added.forEach(function(j) {
      if (j.alreadyInQueue) dupNames.push(j.archiveName);
      var idx = S.archiveJobs.findIndex(function(x) { return x.jobId === j.jobId; });
      if (idx === -1) {
        S.archiveJobs.push(j);
        mergedAdded.push(j);
      } else {
        var cur = S.archiveJobs[idx];
        var curRank = rank[cur.status] !== undefined ? rank[cur.status] : 0;
        var incRank = rank[j.status] !== undefined ? rank[j.status] : 0;
        if (incRank >= curRank) {
          S.archiveJobs[idx] = j;
        }
        mergedAdded.push(S.archiveJobs[idx]);
      }
    });
    renderArchiveQueuePanel();
    if (!S.activeArchiveJobId && mergedAdded[0]) {
      var firstJob = mergedAdded[0];
      S.activeArchiveJobId = firstJob.jobId;
      if (firstJob.status === 'ready' || firstJob.status === 'error' || firstJob.status === 'created') {
        applyArchiveJobToForm(firstJob);
      } else {
        renderArchiveQueuePanel();
        renderArchiveLogs(firstJob);
        renderArchiveJobTabsPreview(firstJob);
      }
    } else if (dupNames.length === added.length && mergedAdded[0]) {
      applyArchiveJobToForm(mergedAdded[0]);
    }
    if (typeof showToast === 'function') {
      var newCount = added.filter(function(j) { return !j.alreadyInQueue; }).length;
      if (dupNames.length > 0 && newCount === 0) {
        showToast('Архив уже есть в очереди разбора (' + dupNames.join(', ') + ')', 'warn');
      } else if (dupNames.length > 0) {
        showToast('Новых архивов: ' + newCount + ' (пропущено дублей в очереди: ' + dupNames.length + ')', 'info');
      } else {
        showToast('Загружено архивов: ' + newCount + '. Идёт фоновый разбор.', 'info');
      }
    }
  }).catch(function(e) {
    if (zipBtn) { zipBtn.innerHTML = origHtml; zipBtn.disabled = false; }
    alert('Ошибка загрузки архивов: ' + e.message);
  });
}

window.onArchiveJobSocketUpdate = function(job) {
  if (!job || !job.jobId) return;
  if (!Array.isArray(S.archiveJobs)) S.archiveJobs = [];
  var idx = S.archiveJobs.findIndex(function(x) { return x.jobId === job.jobId; });
  if (idx === -1) S.archiveJobs.push(job);
  else S.archiveJobs[idx] = job;

  if (S.page !== 'data') return;
  renderArchiveQueuePanel();

  var activeJob = S.archiveJobs.find(function(x) { return x.jobId === S.activeArchiveJobId; });
  if (S.activeArchiveJobId === job.jobId) {
    if (job.status === 'ready' || job.status === 'error') {
      applyArchiveJobToForm(job);
    } else {
      renderArchiveLogs(job);
      renderArchiveAlerts(job);
    }
  } else if (job.status === 'ready' && (!activeJob || (activeJob.status !== 'ready' && activeJob.status !== 'processing' && activeJob.status !== 'queued'))) {
    applyArchiveJobToForm(job);
  }
};

window.onArchiveJobSocketLog = function(data) {
  if (!data || !data.jobId) return;
  var jobs = Array.isArray(S.archiveJobs) ? S.archiveJobs : [];
  var job = jobs.find(function(x) { return x.jobId === data.jobId; });
  if (job) {
    if (!Array.isArray(job.logs)) job.logs = [];
    job.logs.push({ ts: Date.now(), message: data.message });
    if (S.page === 'data' && S.activeArchiveJobId === job.jobId) {
      renderArchiveLogs(job);
    }
  }
};

window.loadNextReadyArchiveJob = function() {
  var jobs = Array.isArray(S.archiveJobs) ? S.archiveJobs : [];
  var nextReady = jobs.find(function(x) { return x.status === 'ready'; });
  if (nextReady) {
    applyArchiveJobToForm(nextReady);
    return true;
  }
  return false;
};

window.initScenario3ArchiveHandlers = function() {
  var aiPdfInp = document.getElementById('ai_pdf_upload');
  var aiPdfBtn = document.getElementById('btn_ai_pdf_upload');
  var aiZipInp = document.getElementById('ai_zip_upload');
  var aiZipBtn = document.getElementById('btn_ai_zip_upload');
  var aiDirInp = document.getElementById('ai_zip_folder_upload');
  var aiDirBtn = document.getElementById('btn_ai_zip_folder_upload');
  var schInp = document.getElementById('nt_scheme_upload');
  var schBtn = document.getElementById('btn_nt_scheme_upload');
  var chkInp = document.getElementById('nt_checklist_upload');
  var chkBtn = document.getElementById('btn_nt_checklist_upload');
  var dropzone = document.getElementById('nt_archive_dropzone');
  var queuePanel = document.getElementById('archive_queue_panel');
  var docsCont = document.getElementById('nt_docs_container');
  var toggleDocsBtn = document.getElementById('btn_toggle_all_docs');
  var fsDocsBtn = document.getElementById('btn_fullscreen_docs');
  var createBtn = document.getElementById('btn_create_single_task');
  var openCreatedWrap = document.getElementById('nt_open_created_task_wrap');
  var clearCreatedBtn = document.getElementById('btn_archive_clear_created');
  var textBoxEl = document.getElementById('nt_extracted_text_box');
  var textPillsEl = document.getElementById('nt_text_source_pills');
  var semiToolbarEl = document.getElementById('nt_semi_auto_targets');

  if (aiPdfBtn && aiPdfInp && !aiPdfBtn.dataset.bound) {
    aiPdfBtn.dataset.bound = '1';
    aiPdfBtn.addEventListener('click', function() { aiPdfInp.click(); });
    aiPdfInp.addEventListener('change', function() { processPdfWithAi(this); });
  }
  if (aiZipBtn && aiZipInp && !aiZipBtn.dataset.bound) {
    aiZipBtn.dataset.bound = '1';
    aiZipBtn.addEventListener('click', function() { aiZipInp.click(); });
    aiZipInp.addEventListener('change', function() { uploadArchiveBatch(this.files); this.value = ''; });
  }
  if (aiDirBtn && aiDirInp && !aiDirBtn.dataset.bound) {
    aiDirBtn.dataset.bound = '1';
    aiDirBtn.addEventListener('click', function() { aiDirInp.click(); });
    aiDirInp.addEventListener('change', function() { uploadArchiveBatch(this.files); this.value = ''; });
  }
  if (schBtn && schInp && !schBtn.dataset.bound) {
    schBtn.dataset.bound = '1';
    schBtn.addEventListener('click', function() { schInp.click(); });
    schInp.addEventListener('change', function() { handlePendingFiles('scheme', this); });
  }
  if (chkBtn && chkInp && !chkBtn.dataset.bound) {
    chkBtn.dataset.bound = '1';
    chkBtn.addEventListener('click', function() { chkInp.click(); });
    chkInp.addEventListener('change', function() { handlePendingFiles('checklist', this); });
  }

  if (dropzone && !dropzone.dataset.bound) {
    dropzone.dataset.bound = '1';
    dropzone.addEventListener('dragover', function(e) { e.preventDefault(); dropzone.classList.add('is-drag'); });
    dropzone.addEventListener('dragleave', function() { dropzone.classList.remove('is-drag'); });
    dropzone.addEventListener('drop', function(e) {
      e.preventDefault();
      dropzone.classList.remove('is-drag');
      var files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
      if (!files.length) return;
      var zips = files.filter(function(f) { return /\.zip$/i.test(f.name || ''); });
      if (zips.length) {
        uploadArchiveBatch(zips);
      } else {
        var pdfs = files.filter(function(f) { return /\.pdf$/i.test(f.name || ''); });
        if (pdfs.length && aiPdfInp) {
          var dt = new DataTransfer();
          dt.items.add(pdfs[0]);
          aiPdfInp.files = dt.files;
          processPdfWithAi(aiPdfInp);
        }
      }
    });
  }

  if (queuePanel && !queuePanel.dataset.bound) {
    queuePanel.dataset.bound = '1';
    queuePanel.addEventListener('click', function(e) {
      var rmBtn = e.target.closest('[data-archive-remove]');
      if (rmBtn) {
        e.stopPropagation();
        var rmId = rmBtn.getAttribute('data-archive-remove');
        fetch('/api/ai/archives/' + encodeURIComponent(rmId), {
          method: 'DELETE',
          headers: { 'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '') }
        }).catch(function() {});
        S.archiveJobs = (S.archiveJobs || []).filter(function(j) { return j.jobId !== rmId; });
        if (S.activeArchiveJobId === rmId) {
          S.activeArchiveJobId = null;
          renderArchiveAlerts(null);
          renderArchiveLogs(null);
        }
        renderArchiveQueuePanel();
        return;
      }
      var selEl = e.target.closest('[data-archive-select]');
      if (selEl) {
        var selId = selEl.getAttribute('data-archive-select');
        var found = (S.archiveJobs || []).find(function(j) { return j.jobId === selId; });
        if (found) applyArchiveJobToForm(found);
      }
    });
  }

  if (docsCont && !docsCont.dataset.bound) {
    docsCont.dataset.bound = '1';
    docsCont.addEventListener('click', function(e) {
      var tabBtn = e.target.closest('[role="tab"]');
      if (tabBtn && tabBtn.id) {
        var tabName = tabBtn.id.replace('tab_btn_', '');
        switchDocTab(tabName);
        return;
      }
      var pvBtn = e.target.closest('[data-archive-preview]');
      if (pvBtn && S.activeArchiveJobId) {
        var fk = pvBtn.getAttribute('data-archive-preview');
        var tt = pvBtn.getAttribute('data-archive-tab');
        var aj = (S.archiveJobs || []).find(function(x) { return x.jobId === S.activeArchiveJobId; });
        var fo = aj && (aj.files || []).find(function(f) { return f.key === fk; });
        if (fo) previewArchiveFileInTab(tt, aj.jobId, fo);
      }
    });
  }

  if (toggleDocsBtn && !toggleDocsBtn.dataset.bound) {
    toggleDocsBtn.dataset.bound = '1';
    toggleDocsBtn.addEventListener('click', toggleAllDocs);
  }
  if (fsDocsBtn && !fsDocsBtn.dataset.bound) {
    fsDocsBtn.dataset.bound = '1';
    fsDocsBtn.addEventListener('click', function() { setDocsFullscreen(); });
  }
  if (!window._docsFsEscBound) {
    window._docsFsEscBound = true;
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape') {
        var c = document.getElementById('nt_docs_container');
        if (c && c.classList.contains('docs-fullscreen-active')) {
          setDocsFullscreen(false);
        }
      }
    });
  }
  if (createBtn && !createBtn.dataset.bound) {
    createBtn.dataset.bound = '1';
    createBtn.addEventListener('click', function() {
      if (typeof createSingleTask === 'function') createSingleTask(createBtn);
    });
  }
  if (openCreatedWrap && !openCreatedWrap.dataset.bound) {
    openCreatedWrap.dataset.bound = '1';
    openCreatedWrap.addEventListener('click', function(e) {
      var b = e.target.closest('[data-open-created-task]');
      if (b && typeof openCard === 'function') {
        openCard(b.getAttribute('data-open-created-task'));
      }
    });
  }
  if (clearCreatedBtn && !clearCreatedBtn.dataset.bound) {
    clearCreatedBtn.dataset.bound = '1';
    clearCreatedBtn.addEventListener('click', function() {
      var createdJobs = (S.archiveJobs || []).filter(function(j) { return j.status === 'created'; });
      createdJobs.forEach(function(j) {
        fetch('/api/ai/archives/' + encodeURIComponent(j.jobId), {
          method: 'DELETE',
          headers: { 'Authorization': 'Bearer ' + (S.token || localStorage.getItem('token') || '') }
        }).catch(function() {});
      });
      S.archiveJobs = (S.archiveJobs || []).filter(function(j) { return j.status !== 'created'; });
      if (S.activeArchiveJobId && !S.archiveJobs.some(function(j) { return j.jobId === S.activeArchiveJobId; })) {
        S.activeArchiveJobId = null;
        renderArchiveAlerts(null);
        renderArchiveLogs(null);
        window.renderExtractedTextPanel(null);
        updateCreateButtonForJob(null);
      }
      renderArchiveQueuePanel();
    });
  }
  if (textBoxEl && !textBoxEl.dataset.bound) {
    textBoxEl.dataset.bound = '1';
    textBoxEl.addEventListener('mouseup', function() { getSelectedTextForSemiAuto(); });
    textBoxEl.addEventListener('keyup', function() { getSelectedTextForSemiAuto(); });
  }
  if (textPillsEl && !textPillsEl.dataset.bound) {
    textPillsEl.dataset.bound = '1';
    textPillsEl.addEventListener('click', function(e) {
      var pill = e.target.closest('[data-text-source]');
      if (!pill) return;
      S._activeTextSource = pill.getAttribute('data-text-source');
      window.renderExtractedTextPanel(S._extractedTexts);
    });
  }
  if (semiToolbarEl && !semiToolbarEl.dataset.bound) {
    semiToolbarEl.dataset.bound = '1';
    semiToolbarEl.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-insert-target]');
      if (!btn) return;
      insertTextIntoField(
        btn.getAttribute('data-insert-target'),
        btn.getAttribute('data-insert-num') === '1',
        btn.getAttribute('data-insert-append') === '1'
      );
    });
  }

  // Синхронизируем очередь с сервером (например, после переключения страниц)
  api('/ai/archives').then(function(res) {
    if (res && Array.isArray(res.jobs)) {
      S.archiveJobs = res.jobs;
      renderArchiveQueuePanel();
      if (S.activeArchiveJobId) {
        var act = S.archiveJobs.find(function(x) { return x.jobId === S.activeArchiveJobId; });
        if (act) applyArchiveJobToForm(act);
      }
    }
  }).catch(function() {});
};

// Обработчик выбора договора в Сценарии 3: автозаполнение полей заявки
function onScenario3ContractChange(contractId) {
  var badge = document.getElementById('nt_contract_autofill_badge');
  if (!contractId) {
    if (badge) badge.style.display = 'none';
    return;
  }
  var c = (S.contracts || []).find(function(x) { return String(x.id) === String(contractId); });
  if (!c) return;

  // 1. Заказчик
  if (c.customer_name) {
    if (typeof window.setDirectoryPickerValue === 'function') {
      window.setDirectoryPickerValue('nt_customer', c.customer_name, c.customer_name);
    } else {
      var custSelect = document.getElementById('nt_customer');
      if (custSelect) custSelect.value = c.customer_name;
    }
  }

  // 2. Регион
  var regEl = document.getElementById('nt_region');
  if (regEl && c.our_entity_region) {
    regEl.value = c.our_entity_region;
  }

  // 3. Адрес объекта
  var addrEl = document.getElementById('nt_address');
  if (addrEl && c.delivery_place) {
    addrEl.value = c.delivery_place;
  }

  // 4. Вид работ
  var wtEl = document.getElementById('nt_workType');
  if (wtEl && (c.contract_type_summary || c.subject)) {
    wtEl.value = c.contract_type_summary || c.subject;
  }

  // 5. Менеджер / куратор заказчика
  var mgrEl = document.getElementById('nt_manager');
  if (mgrEl && (c.manager_name || c.contacts_raw)) {
    mgrEl.value = c.manager_name ? (c.manager_name + (c.contacts_raw ? ' (' + c.contacts_raw + ')' : '')) : c.contacts_raw;
  }

  // 6. Комментарий
  var commEl = document.getElementById('nt_comment');
  if (commEl && c.subject) {
    var contractLabel = c.internal_number ? ('Вн. № ' + c.internal_number) : (c.contract_number ? ('№ ' + c.contract_number) : ('ID ' + c.id));
    commEl.value = 'По договору ' + contractLabel + ': ' + c.subject;
  }

  // 7. Дедлайн
  var dlEl = document.getElementById('nt_deadline');
  if (dlEl && c.deadline_date) {
    dlEl.value = String(c.deadline_date).slice(0, 10);
  }

  // 8. Ссылка на диск / облако
  var techEl = document.getElementById('nt_techLink');
  if (techEl && c.cloud_url && !techEl.value.trim()) {
    techEl.value = c.cloud_url;
  }

  // 9. Префикс для ID заявки, если еще не введен
  var idEl = document.getElementById('nt_id');
  if (idEl && !idEl.value.trim()) {
    var prefix = c.internal_number ? (c.internal_number + '-') : (c.contract_number ? (c.contract_number + '-') : 'З-');
    idEl.value = prefix;
    idEl.focus();
  }

  if (badge) {
    badge.style.display = 'inline';
    badge.textContent = '✓ Заполнено из договора';
    setTimeout(function() {
      if (badge) badge.style.display = 'none';
    }, 4500);
  }
}
