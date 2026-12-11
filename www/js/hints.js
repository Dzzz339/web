/**
 * Stockeasy Field & Stage Guidance Manager
 * Единый справочник подсказок, контекстных тултипов и регламентов этапов
 */

(function() {
  'use strict';

  var APP_HINTS = {
    // 1. Подсказки к полям ввода
    fields: {
      customer: 'Заказчик работ. Определяет требования к отчетным документам, форму согласования и сметные расценки.',
      contract_id: 'Генеральный договор. К нему привязываются сметы, лоты, условия оплат и гарантийные сроки.',
      region: 'Регион или филиал проведения работ (например, Москва, Сибирь, Юг). Влияет на маршрутизацию и логистику.',
      address: 'Точный фактический адрес объекта. Используется для навигатора монтажников и в официальном письме на доступ.',
      tipObj: 'Назначение объекта: офис, отделение банка, склад, торговая точка, производство.',
      workType: 'Категория выполняемых работ (СКС, СКУД, видеонаблюдение, электрика, ТО, демонтаж).',
      gosb: 'Номер ГОСБ заказчика (при наличии). Нужен для штампов исполнительной документации.',
      vsp: 'Номер ВСП/отделения заказчика (например, ВСП 9038/0145). Отображается в кабельном журнале и схеме.',
      status: 'Текущий операционный статус заявки. Меняется по мере продвижения монтажа и приемки.',
      priority: 'Срочность выполнения заявки. Высокий приоритет выделяется красным индикатором в канбане.',
      manager: 'Куратор или представитель со стороны Заказчика, согласующий объемы и подписывающий акты.',
      contractor: 'Субподрядная организация или бригада СМР. Получает наряд, доступ на объект и расчет по факту.',
      assignee: 'Ответственный проект-менеджер в нашей компании, ведущий объект от открытия до оплаты.',
      controller: 'Держатель контракта / старший менеджер, контролирующий финансовую маржинальность.',
      contact: 'Контакты коменданта, инженера объекта или охраны на месте (ФИО, телефон) для согласования допуска.',
      comment: 'Внутренние рабочие заметки для нашей команды. Заказчик их не видит.',
      deadline: 'Крайний срок завершения СМР согласно графику. За 2 дня до срока заявка подсвечивается желтым.',
      amount: 'Плановая стоимость работ по смете договора с Заказчиком.',
      pricePerUnit: 'Расчетная себестоимость за 1 порт по смете (Сумма договора ÷ Количество портов).',
      fact: 'Фактически смонтированное количество портов/линий. На его основе формируются акты КС-2 и расчет монтажникам.',
      inOrder: 'Плановое количество портов или единиц по наряду Заказчика.',
      distanceKm: 'Удаленность объекта от базы (в км). Учитывается при расчете компенсации ГСМ и транспорта.',
      realDistanceKm: 'Фактическое расстояние до объекта от базы/города в километрах (для путевых листов и навигатора).',
      extras: 'Стоимость дополнительных и непредвиденных работ, согласованных с Заказчиком.',
      tmc: 'Стоимость материалов и оборудования, отгруженных под данную заявку со склада.',
      materialsLink: 'Ссылка на Яндекс.Диск или облако с фотоотчетом и замерами Fluke. Должна быть открыта для чтения.',
      idLink: 'Ссылка на готовый PDF-альбом исполнительной документации (ИД), подготовленный проектировщиком.',
      techLink: 'Ссылка на исходные файлы проекта, схемы помещений, ТЗ или проектную документацию (ПД).',
      supplierOrderSigned: 'Отметка о подписании и согласовании заказа в личном кабинете поставщика оборудования.',
      supplierIdUploaded: 'Отметка об успешной загрузке готового комплекта ИД на портал Заказчика/поставщика.',
      subcontract_price: 'Согласованная цена выполнения СМР с подрядчиком за весь объем объекта.',
      access_letter: 'Официальное письмо Заказчику со списком монтажников, паспортными данными и доверенностями на доступ.',
      distributedAt: 'Дата первичного распределения заявки проект-менеджеру или в монтажный отдел.',
      dataVyhoda: 'Дата фактического выезда монтажной бригады на объект для выполнения СМР.',
      smrActualEndDate: 'Фактическая дата завершения СМР бригадой. Фиксирует окончание монтажа для сдачи в проектный отдел.',
      priemka: 'Ссылка на папку в Seafile или Яндекс.Диске с фотоотчетом приемки объекта.',
      obsledovanie: 'Ссылка на папку в Seafile с актом предварительного обследования объекта и фото.',
      dostup: 'Ссылка на папку в Seafile со сканами писем на допуск, списком бригады и согласованиями.',
      edoNumber: 'Номер закрывающего документа (УПД / КС-2 / КС-3 / Акт) в системе ЭДО (СБИС/Диадок).',
      excelComment: 'Комментарий и особые примечания со стороны Заказчика из исходной выгрузки Excel.',
      oplata: 'Согласованная сумма выплаты монтажной бригаде / субподрядчику за выполненный объем.',
      invoiceInfo: 'Номер и дата счета от подрядчика или поставщика оборудования.',
      vedoStatus: 'Текущий статус прохождения и подписания документов в системе электронного документооборота.',
      own_company_id: 'Наше юридическое лицо («Мы»), выступающее стороной договора с Заказчиком.',
      ownCompanyId: 'Наше юридическое лицо («Мы»), выступающее стороной договора с Заказчиком.',
      contract_agreement_id: 'Дополнительное соглашение или Лот к генеральному контракту с Заказчиком.',
      contractAgreementId: 'Дополнительное соглашение или Лот к генеральному контракту с Заказчиком.',
      number: 'Уникальный номер заявки в системе и по учету Заказчика.',
      stageNum: 'Текущий этап заявки согласно сквозному 10-этапному регламенту Stockeasy.',
      macroStatus: 'Макростатус заявки (В работе, ИД, Бухгалтерия, Оплачено, Архив).'
    },

    // 2. Живые примеры для плейсхолдеров
    placeholders: {
      address: 'г. Москва, ул. Ленина, д. 45, корп. 2, вход со двора',
      vsp: 'ВСП 9038/0145',
      gosb: 'ГОСБ 8601',
      tipObj: 'Отделение банка / Офис / Склад',
      workType: 'СКС (16 портов) + видеонаблюдение',
      manager: 'Иванов И.И., куратор УРК',
      contact: 'Комендант Сидоров А.П., 8 (999) 123-45-67 (дежурный)',
      comment: 'Ключи на охране по списку, работы только после 18:00',
      materialsLink: 'https://disk.yandex.ru/d/...',
      idLink: 'https://disk.yandex.ru/d/...',
      techLink: 'https://...'
    },

    // 3. Подсказки по 10 этапам регламента
    stages: {
      0: {
        title: 'Этап 0: Новая заявка',
        role: 'Специалист ТО',
        goal: 'Проверить ТЗ Заказчика, выяснить особенности объекта и назначить куратора.',
        action: 'Назначьте ответственного менеджера и согласуйте дату выезда монтажников.'
      },
      1: {
        title: 'Этап 1: Монтаж на объекте',
        role: 'Монтажная бригада / Менеджер',
        goal: 'Выполнить строительно-монтажные работы и промаркировать порты.',
        action: 'Проведите работы, зафиксируйте фактическое число портов во вкладке «Экономика».'
      },
      2: {
        title: 'Этап 2: Монтаж завершён',
        role: 'Менеджер / Прораб',
        goal: 'Собрать качественные фото и протоколы замеров для проектировщика.',
        action: 'Загрузите фото (общий план, трассы, патч-панель крупно) во вкладке «Документы».'
      },
      3: {
        title: 'Этап 3: В очереди ИД',
        role: 'Проектировщик (ПТО)',
        goal: 'Принять задачу в работу проектным отделом.',
        action: 'Проектировщик нажимает «Взять в работу: ИД в проектировании» (норматив 3 дня).'
      },
      4: {
        title: 'Этап 4: В проектировании',
        role: 'Проектировщик (ПТО)',
        goal: 'Разработать схему объекта, кабельный журнал и скомпоновать альбом ИД.',
        action: 'Прикрепите ссылку на готовый PDF-альбом во вкладке «Документы».'
      },
      5: {
        title: 'Этап 5: ИД готова',
        role: 'Отдел отправки / Менеджер',
        goal: 'Провести нормоконтроль штампов и направить документацию Заказчику.',
        action: 'Проверьте штампы, отправьте комплект Заказчику и переведите на шаг 6.'
      },
      6: {
        title: 'Этап 6: На согласовании у Заказчика',
        role: 'Куратор Заказчика / Проектировщик',
        goal: 'Получить официальное согласование альбома ИД представителем Заказчика.',
        action: 'При получении замечаний внесите их в карточку. Приёмка блокируется замечаниями.'
      },
      7: {
        title: 'Этап 7: К оплате',
        role: 'Менеджер / Бухгалтерия',
        goal: 'Проверить приёмку объекта и ИД, сформировать закрывающие документы КС-2/КС-3.',
        action: 'Убедитесь, что ИД принята, сформируйте закрывающий акт и передайте комплект в бухгалтерию.'
      },
      8: {
        title: 'Этап 8: Ожидает оплаты',
        role: 'Бухгалтерия',
        goal: 'Выставить счет через ЭДО (СБИС/Диадок) и отслеживать поступление денег.',
        action: 'Внесите номер документа в ЭДО и контролируйте банковскую выписку.'
      },
      9: {
        title: 'Этап 9: Оплачено',
        role: 'Финал сделки',
        goal: 'Полный расчет с Заказчиком и выплата монтажной бригаде.',
        action: 'Сделка закрыта, все обязательства выполнены. Заявка отправляется в архив.'
      }
    }
  };

  function safeEscape(str) {
    if (typeof escHtml === 'function') return escHtml(str);
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  // Хелпер создания иконки с тултипом
  window.getHintIcon = function(key) {
    var text = APP_HINTS.fields[key];
    if (!text) return '';
    return '<span class="field-hint-wrap" onclick="event.stopPropagation()">' +
      '<button type="button" class="field-hint-btn" aria-label="Подсказка к полю" onmouseenter="window.adjustFieldHintPos(this)" onclick="window.toggleFieldHint(this, event)">ⓘ</button>' +
      '<span class="field-hint-popup" role="tooltip">' + safeEscape(text) + '</span>' +
    '</span>';
  };

  // Динамическая корректировка положения тултипа, чтобы он не улетал за границы экрана
  window.adjustFieldHintPos = function(btn) {
    if (!btn) return;
    var wrap = btn.closest('.field-hint-wrap');
    if (!wrap) return;
    var rect = btn.getBoundingClientRect();

    // Если кнопка близко к верхнему краю экрана (< 140px) — показываем всплывашку снизу
    if (rect.top < 140) {
      wrap.classList.add('hint-bottom');
    } else {
      wrap.classList.remove('hint-bottom');
    }

    // Если кнопка близко к правому или левому краю окна
    if (window.innerWidth - rect.right < 160) {
      wrap.classList.add('hint-align-right');
      wrap.classList.remove('hint-align-left');
    } else if (rect.left < 160) {
      wrap.classList.add('hint-align-left');
      wrap.classList.remove('hint-align-right');
    } else {
      wrap.classList.remove('hint-align-left');
      wrap.classList.remove('hint-align-right');
    }
  };

  // Клик по иконке переключает подсказку (для удобства на мобильных и тачскринах)
  window.toggleFieldHint = function(btn, ev) {
    if (ev) {
      ev.preventDefault();
      ev.stopPropagation();
    }
    if (!btn) return;
    var wrap = btn.closest('.field-hint-wrap');
    if (!wrap) return;

    window.adjustFieldHintPos(btn);
    var wasActive = wrap.classList.contains('active');

    // Закрываем все другие активные подсказки
    document.querySelectorAll('.field-hint-wrap.active').forEach(function(el) {
      if (el !== wrap) el.classList.remove('active');
    });

    if (wasActive) {
      wrap.classList.remove('active');
    } else {
      wrap.classList.add('active');
    }
  };

  // Глобальное закрытие открытых подсказок при клике в любое другое место
  if (typeof document !== 'undefined') {
    document.addEventListener('click', function(e) {
      if (!e.target.closest('.field-hint-wrap')) {
        document.querySelectorAll('.field-hint-wrap.active').forEach(function(el) {
          el.classList.remove('active');
        });
      }
    });

    // Закрытие по нажатию Esc
    document.addEventListener('keydown', function(e) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        document.querySelectorAll('.field-hint-wrap.active').forEach(function(el) {
          el.classList.remove('active');
        });
      }
    });
  }

  // Хелпер получения текста подсказки
  window.getFieldHintText = function(key) {
    return APP_HINTS.fields[key] || '';
  };

  // Хелпер получения плейсхолдера
  window.getFieldPlaceholder = function(key, defaultVal) {
    return APP_HINTS.placeholders[key] || defaultVal || '';
  };

  // Хелпер рендеринга инфо-плашки текущего этапа
  window.renderStageGuideBanner = function(stageNum) {
    var s = APP_HINTS.stages[stageNum] || APP_HINTS.stages[0];
    if (!s) return '';
    return '<div class="stage-guide-banner">' +
      '<div style="display:flex;align-items:center;gap:10px;min-width:260px;flex:1">' +
        '<span style="font-size:1.3rem;line-height:1">💡</span>' +
        '<div>' +
          '<div style="font-weight:700;font-size:.85rem;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<span>' + safeEscape(s.title) + '</span>' +
            '<span class="badge b-blue" style="font-size:.7rem;padding:1px 6px">' + safeEscape(s.role) + '</span>' +
          '</div>' +
          '<div style="font-size:.78rem;color:var(--text-2);margin-top:2px;line-height:1.3">' +
            '🎯 <b>Цель:</b> ' + safeEscape(s.goal) + ' &nbsp;·&nbsp; <span>' + safeEscape(s.action) + '</span>' +
          '</div>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-xs btn-ghost" onclick="showStageHelpModal(' + stageNum + ')" style="border:1.5px solid var(--border);background:#fff;white-space:nowrap;padding:4px 10px;font-weight:600;font-size:.78rem;color:var(--orange-dark);flex-shrink:0" title="Подробный регламент, правила перехода и частые ошибки">' +
        '❓ Регламент шага' +
      '</button>' +
    '</div>';
  };

  window.APP_HINTS = APP_HINTS;
})();
