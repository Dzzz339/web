function cleanContractNumber(num) {
  if (!num) return '';
  return String(num).replace(/^[№\s#]+/, '').trim();
}

function cardMobCan(action) {
  return (typeof window.mobileRoleCan === 'function') ? window.mobileRoleCan(action) : true;
}

function cardMobSecCan(sectionKey) {
  return (typeof window.mobileCanEditCardSection === 'function')
    ? window.mobileCanEditCardSection(sectionKey, (typeof S !== 'undefined') ? S.user : null)
    : true;
}

function getContractSortKey(c) {
  var internal = String(c.internal_number || '').trim();
  var m = internal.match(/^(\d{2})(\d{2})-(\d+)/);
  if (m) {
    var month = m[1], year = '20' + m[2], seq = m[3].padStart(4, '0');
    return parseInt(year + month + seq, 10);
  }
  if (c.contract_date) {
    var d = new Date(c.contract_date);
    if (!isNaN(d.getTime())) return d.getTime();
  }
  return Number(c.id) || 0;
}

window.toggleCardContractPicker = function(force) {
  S._cardContractPickerOpen = force !== undefined ? force : !S._cardContractPickerOpen;
  var box = document.getElementById('card_contract_picker_box');
  if (box) {
    box.style.display = S._cardContractPickerOpen ? 'block' : 'none';
  } else {
    renderApp();
  }
};

window.setCardContractFilterMode = function(mode) {
  S._cardContractFilterMode = mode;
  renderApp();
};

window.onCardOwnCompanyChange = function(val) {
  var numVal = val === '' ? null : Number(val);
  var ownCompanies = Array.isArray(S.ownCompanies) ? S.ownCompanies : [];
  if (numVal !== null && (!Number.isInteger(numVal) || !ownCompanies.some(function(oc){ return Number(oc.id) === numVal; }))) return;
  if (!S.cardDraft) S.cardDraft = {};
  S.cardDraft.own_company_id = numVal;
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(S.cardId); });
  if (t) {
    t.own_company_id = numVal;
    api('/tasks/' + encodeURIComponent(t.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ own_company_id: numVal })
    }).catch(function(e){ console.error('Error auto-saving own_company_id:', e); });
  }
  renderApp();
};

window.toggleTaskEditLock = function() {
  if (S._taskEditUnlocked === undefined || S._taskEditUnlocked === true) {
    S._taskEditUnlocked = false;
    if (typeof showToast === 'function') showToast('🔒 Заявка заблокирована от редактирования', 'info');
  } else {
    S._taskEditUnlocked = true;
    if (typeof showToast === 'function') showToast('🔓 Заявка разблокирована для редактирования', 'info');
  }
  renderApp();
};

window.approveTaskEntry = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;

  var assigneeVal = (S.cardDraft && S.cardDraft.assignee !== undefined) ? S.cardDraft.assignee : (t.assignee || '');
  if (!assigneeVal) {
    assigneeVal = (S.user && S.user.full_name) ? S.user.full_name : '';
    if (!assigneeVal && S.users && S.users.length) {
      var pm = S.users.find(function(u){ return u.role === 'manager'; }) || S.users[0];
      if (pm) assigneeVal = pm.full_name;
    }
  }

  var isSber = !(t.customer) || String(t.customer).toLowerCase().includes('сбер');
  var defaultCtrl = isSber ? 'Городович И.О.' : 'Городович М.В.';
  var controllerVal = (S.cardDraft && S.cardDraft.controller !== undefined) ? S.cardDraft.controller : (t.controller || defaultCtrl);

  var payload = {
    assignee: assigneeVal,
    controller: controllerVal,
    assignmentStatus: 'accepted'
  };

  if (S.cardDraft && S.cardDraft.own_company_id !== undefined) {
    payload.own_company_id = S.cardDraft.own_company_id;
  }

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(function() {
    return api('/tasks/' + encodeURIComponent(taskId) + '/accept', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        assignee: assigneeVal,
        controller: controllerVal,
        own_company_id: payload.own_company_id,
        tech_link: t.tech_link || t.techLink || null
      })
    }).catch(function(){ return {}; });
  })
  .then(function() {
    t.assignee = assigneeVal;
    t.controller = controllerVal;
    t.assignmentStatus = 'accepted';
    t.assignment_status = 'accepted';
    t.status = 'progress';
    t.stage_num = 1;
    if (payload.own_company_id) t.own_company_id = payload.own_company_id;
    S.cardDraft = {};
    S._taskEditUnlocked = false;
    showToast('✅ Заявка принята в работу! Режим защиты включен.', 'success');
    renderApp();
  })
  .catch(function(err) {
    alert('Ошибка подтверждения заявки: ' + err.message);
  });
};

window.editCardTechLink = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var curLink = t.tech_link || t.techLink || '';

  var old = document.getElementById('_tech_link_modal');
  if (old) old.remove();

  var modal = document.createElement('div');
  modal.id = '_tech_link_modal';
  modal.className = 'modal-overlay';
  modal.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.5);display:flex;align-items:center;justify-content:center;z-index:99999;';
  modal.innerHTML = '<div style="background:#fff;border-radius:12px;padding:22px 26px;max-width:540px;width:92%;box-shadow:0 16px 40px rgba(0,0,0,0.3)">' +
    '<h3 style="margin-top:0;font-size:1.15rem;display:flex;align-items:center;gap:6px">' +
      '<span>📁 Ссылка на Облако ТЗ / Яндекс.Диск</span>' +
    '</h3>' +
    '<div style="font-size:.82rem;color:var(--text-3);margin-bottom:14px">Укажите ссылку на папку с технической документацией и проектом объекта для субподрядчика:</div>' +

    '<!-- Блок автоматического создания папки в Seafile -->' +
    '<div style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px;padding:12px 14px;margin-bottom:16px">' +
      '<div style="font-weight:700;color:#166534;font-size:.85rem;margin-bottom:3px;display:flex;align-items:center;gap:6px">' +
        '<span>⚡ Автоматическая папка на Cloud StockEasy</span>' +
      '</div>' +
      '<div style="font-size:.74rem;color:#15803d;margin-bottom:10px;line-height:1.4">' +
        'Создаст папку объекта с подпапками (01_ТЗ, 02_Схемы, 03_Фотоотчет, 04_ИД) и сразу сгенерирует готовую публичную ссылку.' +
      '</div>' +
      '<button type="button" id="_seafile_create_btn" class="btn btn-sm" style="background:#16a34a;color:#fff;font-weight:700;border:none;border-radius:6px;padding:7px 14px;cursor:pointer;width:100%;font-size:.82rem">' +
        '⚡ Создать папку на Cloud StockEasy' +
      '</button>' +
    '</div>' +

    '<div style="font-size:.8rem;font-weight:600;margin-bottom:4px;color:var(--text-2)">Или вставьте прямую ссылку вручную:</div>' +
    '<input type="url" id="_tech_link_inp" value="' + escHtml(curLink) + '" placeholder="https://cloud.stockeasy.ru/d/... или https://disk.yandex.ru/d/..." style="width:100%;padding:9px 12px;font-size:.88rem;border:1.5px solid var(--border);border-radius:6px;box-sizing:border-box;margin-bottom:18px">' +

    '<div style="display:flex;justify-content:space-between;align-items:center">' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_tech_link_modal\').remove()">Отмена</button>' +
      '<button type="button" id="_tech_link_save_btn" class="btn btn-sm btn-primary" style="padding:7px 18px;font-weight:700">💾 Сохранить ссылку</button>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  var inp = document.getElementById('_tech_link_inp');
  if (inp) { inp.focus(); }

  function syncAllViews(newLink) {
    t.tech_link = newLink;
    t.techLink = newLink;
    if (window._curWizTask && String(window._curWizTask.id) === String(taskId)) {
      window._curWizTask.tech_link = newLink;
      window._curWizTask.techLink = newLink;
    }
    // Если открыт визард субподряда, точечно обновляем плашку ссылки
    var wizBanner = document.querySelector('.materials-task-banner') || document.getElementById('_materials_task_banner_' + taskId);
    if (wizBanner && window.renderSubcontractWizardStep) {
      try { window.renderSubcontractWizardStep(); } catch(e){}
    } else {
      if (!document.getElementById('_subcontract_wizard_modal')) {
        renderApp();
      }
    }
    if (window.renderCardSmrCalculator) window.renderCardSmrCalculator(taskId);
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  }

  // Обработчик авто-создания папки Seafile
  var seafileBtn = document.getElementById('_seafile_create_btn');
  if (seafileBtn) {
    seafileBtn.onclick = function() {
      seafileBtn.disabled = true;
      seafileBtn.textContent = '⏳ Создание папки и структуры на Облаке...';
      api('/tasks/' + encodeURIComponent(taskId) + '/create-seafile-folder', { method: 'POST' })
        .then(function(res) {
          if (res && res.link) {
            inp.value = res.link;
            syncAllViews(res.link);
            showToast('✅ Папка на Облаке успешно создана и привязана!', 'success');
            setTimeout(function() {
              if (document.getElementById('_tech_link_modal')) {
                document.getElementById('_tech_link_modal').remove();
              }
            }, 600);
          } else {
            throw new Error((res && res.error) || 'Не удалось получить ссылку');
          }
        })
        .catch(function(err) {
          seafileBtn.disabled = false;
          seafileBtn.textContent = '⚡ Создать папку на Cloud StockEasy';
          alert('Ошибка создания папки на Облаке: ' + (err.message || err));
        });
    };
  }

  // Обработчик ручного сохранения ссылки
  document.getElementById('_tech_link_save_btn').onclick = function() {
    var newLink = (inp ? inp.value : '').trim();
    var btn = this;
    btn.disabled = true;
    btn.textContent = '⏳ Сохранение...';

    api('/tasks/' + encodeURIComponent(taskId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tech_link: newLink, techLink: newLink })
    }).then(function() {
      syncAllViews(newLink);
      modal.remove();
      showToast('✅ Ссылка на тех. документацию сохранена', 'success');
    }).catch(function(err) {
      btn.disabled = false;
      btn.textContent = '💾 Сохранить ссылку';
      alert('Ошибка сохранения ссылки: ' + (err.message || err));
    });
  };
};

window.shareTechLinkWithContractor = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var link = t.tech_link || t.techLink || '';
  if (!link) {
    return alert('Ссылка на техническую информацию еще не заполнена. Сначала укажите ссылку на папку объекта.');
  }
  showToast('✓ Входящие материалы Заказчика прикреплены к заданию подрядчику', 'success');
};

window.openDeclineTaskModal = function(taskId) {
  var old = document.getElementById('_decline_task_modal');
  if (old) old.remove();

  var modal = document.createElement('div');
  modal.id = '_decline_task_modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = '<div class="modal-box" style="max-width:500px;width:92%">' +
    '<h3 style="margin-top:0;color:#dc2626;display:flex;align-items:center;gap:6px">' +
      '<span>❌ Отклонить заявку (Входной контроль)</span>' +
    '</h3>' +
    '<p style="font-size:.82rem;color:var(--text-2);margin-bottom:12px">' +
      'Укажите причину отклонения заявки <b>' + escHtml(taskId) + '</b>. Заявка будет переведена в статус «Отменена».' +
    '</p>' +
    '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_decline_reason_inp\').value=this.textContent" style="font-size:.72rem">Отсутствует ТЗ / материалы</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_decline_reason_inp\').value=this.textContent" style="font-size:.72rem">Не наш регион обслуживания</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_decline_reason_inp\').value=this.textContent" style="font-size:.72rem">Сроки не согласованы</button>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_decline_reason_inp\').value=this.textContent" style="font-size:.72rem">Отозвана Заказчиком</button>' +
    '</div>' +
    '<textarea id="_decline_reason_inp" placeholder="Введите причину отклонения..." style="width:100%;height:80px;padding:8px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;box-sizing:border-box"></textarea>' +
    '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">' +
      '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'_decline_task_modal\').remove()">Отмена</button>' +
      '<button type="button" class="btn btn-primary" style="background:#dc2626;border-color:#dc2626" onclick="submitDeclineTaskEntry(\'' + escHtml(taskId) + '\')">Подтвердить отказ</button>' +
    '</div>' +
  '</div>';
  document.body.appendChild(modal);
};

window.submitDeclineTaskEntry = function(taskId) {
  var inp = document.getElementById('_decline_reason_inp');
  var reason = inp ? inp.value.trim() : '';
  if (!reason) {
    alert('Пожалуйста, укажите причину отклонения заявки');
    return;
  }
  api('/tasks/' + encodeURIComponent(taskId) + '/decline', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason })
  })
  .then(function() {
    var m = document.getElementById('_decline_task_modal');
    if (m) m.remove();
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      t.assignmentStatus = 'declined';
      t.assignment_status = 'declined';
      t.status = 'cancelled';
      t.overdueReason = reason;
    }
    showToast('Заявка отклонена', 'warning');
    renderApp();
  })
  .catch(function(err) {
    alert('Ошибка отклонения заявки: ' + err.message);
  });
};

window.acceptTask = function(taskId) { window.approveTaskEntry(taskId); };
window.declineTask = function(taskId) { window.openDeclineTaskModal(taskId); };

window._takeTaskToStage = async function(taskId, stageNum) {
  var stgName = (ID_STAGES[stageNum] ? ID_STAGES[stageNum].name : ('Этап ' + stageNum));
  if (!await confirmAction('Перевести заявку на этап ' + stageNum + ' (' + stgName + ')?')) return;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stageNum: stageNum })
  }).then(function() {
    showToast('Этап успешно обновлен: ' + stgName, 'success');
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      t.stageNum = stageNum;
      t.stage_num = stageNum;
    }
    openCard(taskId);
  }).catch(function(err) {
    alert('Ошибка смены этапа: ' + (err.message || err));
  });
};

window.cardTransitionToSmr = async function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  var curStage = t ? (t.stageNum != null ? t.stageNum : (t.stage_num != null ? t.stage_num : 0)) : 0;
  if (curStage === 0) {
    if (!await confirmAction('Перевести заявку на Этап 1 «В монтаже» и перейти во вкладку «Исполнение / СМР»?')) {
      setCardTab('items');
      return;
    }
    api('/tasks/' + encodeURIComponent(taskId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stageNum: 1 })
    }).then(function() {
      showToast('Заявка переведена на этап 1: В монтаже', 'success');
      if (t) {
        t.stageNum = 1;
        t.stage_num = 1;
      }
      setCardTab('items');
    }).catch(function(err) {
      alert('Ошибка обновления этапа: ' + (err.message || err));
      setCardTab('items');
    });
  } else {
    setCardTab('items');
  }
};

window.confirmSmrDate = function(taskId, dateVal) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
  var payload = { smrActualEndDate: dateVal };
  if (t) {
    t.smrActualEndDate = dateVal;
    t.smr_actual_end_date = dateVal;
    t.smrDateConfirmed = true;
    if (!t.statusSmr || t.statusSmr === 'in_progress') {
      t.statusSmr = 'done';
      t.status_smr = 'done';
      payload.statusSmr = 'done';
    }
  }
  var inp = document.getElementById('cardSmrActualEndDate');
  if (inp) inp.value = dateVal;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(res) {
    if (res && res.task) {
      if (t) Object.assign(t, res.task);
      var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(taskId); });
      if (idx !== -1) S.tasks[idx] = res.task;
    }
    if (typeof showToast === 'function') showToast('Дата завершения СМР подтверждена: ' + dateVal.split('-').reverse().join('.'), 'success');
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    renderApp();
  }).catch(function(err) {
    console.error('Ошибка подтверждения даты СМР:', err);
    if (typeof showToast === 'function') showToast('Ошибка сохранения: ' + err.message, 'error');
  });
};

window.confirmSmrFact = function(taskId, factVal) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
  var num = Number(factVal);
  var payload = { fact: num };
  if (t) {
    t.fact = num;
    t.factConfirmed = true;
  }
  var inp = document.querySelector('#smrClosingBlock input[name=fact]');
  if (inp) inp.value = factVal;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }).then(function(res) {
    if (res && res.task) {
      if (t) Object.assign(t, res.task);
      var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(taskId); });
      if (idx !== -1) S.tasks[idx] = res.task;
    }
    if (typeof showToast === 'function') showToast('Объем портов подтвержден: ' + factVal + ' шт.', 'success');
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    renderApp();
  }).catch(function(err) {
    console.error('Ошибка подтверждения факта портов:', err);
    if (typeof showToast === 'function') showToast('Ошибка сохранения: ' + err.message, 'error');
  });
};

window.rejectSmrFact = function(taskId) {
  var val = prompt('Укажите фактическое подтвержденное количество портов (по КЖ/фото):', '0');
  if (val === null) return;
  var num = parseInt(val, 10);
  if (isNaN(num) || num < 0) return alert('Введите корректное число портов.');
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
  if (t) {
    t.fact = num;
    t.factConfirmed = true;
  }
  var inp = document.querySelector('#smrClosingBlock input[name=fact]');
  if (inp) inp.value = num;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fact: num })
  }).then(function(res) {
    if (res && res.task) {
      if (t) Object.assign(t, res.task);
      var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(taskId); });
      if (idx !== -1) S.tasks[idx] = res.task;
    }
    if (typeof showToast === 'function') showToast('Объем скорректирован менеджером: ' + num + ' шт.', 'info');
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    renderApp();
  }).catch(function(err) {
    console.error('Ошибка корректировки факта портов:', err);
    if (typeof showToast === 'function') showToast('Ошибка сохранения: ' + err.message, 'error');
  });
};

window.openCableJournalGeneratorModal = function(taskId) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var planCount = Number(t.inOrder ?? t.in_order ?? t.ports ?? '');
  if (!Number.isFinite(planCount) || planCount <= 0) planCount = 0;

  var oldM = document.getElementById('_kj_generator_modal');
  if (oldM) oldM.remove();

  var defaultBuilding = (t.address ? t.address.split(',')[0].trim() : (t.customer || 'Основной'));
  if (!defaultBuilding || defaultBuilding.length > 30) defaultBuilding = 'Основное здание';

  var modal = document.createElement('div');
  modal.id = '_kj_generator_modal';
  modal.className = 'mob-modal-overlay';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);z-index:99999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(3px)';

  modal.innerHTML = '<div class="mob-modal-card" style="background:#fff;border-radius:12px;box-shadow:0 20px 40px rgba(0,0,0,0.25);width:100%;max-width:640px;max-height:92vh;overflow-y:auto;border:1px solid #cbd5e1;display:flex;flex-direction:column">' +
    '<div style="padding:14px 20px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;background:#f8fafc;border-top-left-radius:12px;border-top-right-radius:12px">' +
      '<div style="display:flex;align-items:center;gap:10px">' +
        '<span style="font-size:1.35rem">⚡</span>' +
        '<div>' +
          '<div style="font-weight:700;font-size:1.05rem;color:#0f172a">Мастер структуры Кабельного Журнала (КЖ)</div>' +
          '<div style="font-size:.74rem;color:#64748b">Инженерный расчет Алексея: шкафы, юниты, патч-панели К/Т и контрольные суммы</div>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_kj_generator_modal\').remove()" style="font-size:1.2rem;line-height:1;color:#64748b">&times;</button>' +
    '</div>' +

    '<div style="padding:18px 20px;display:flex;flex-direction:column;gap:12px;font-size:.84rem">' +
      '<div style="background:#f1f5f9;padding:10px 14px;border-radius:6px;border-left:4px solid #3b82f6;font-size:.78rem;color:#334155;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
        '<div>Объект: <b>#' + escHtml(t.id) + '</b> (' + escHtml(t.address || '—') + ')</div>' +
        '<div>Портов в заказе: <b style="color:#2563eb;font-size:.9rem">' + planCount + ' шт.</b></div>' +
      '</div>' +

      '<!-- 1. Параметры шкафа и размещения -->' +
      '<div class="mob-modal-grid-3" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Шкаф / ТКШ:</label>' +
          '<input type="text" id="kj_gen_cabinet" value="ТКШ-1" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px">' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Емкость шкафа (U):</label>' +
          '<input type="text" id="kj_gen_cabinet_units" value="24U" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px">' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Этаж шкафа:</label>' +
          '<input type="text" id="kj_gen_cab_floor" value="2" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px;text-align:center" onchange="window._updateKjGenPreview()">' +
        '</div>' +
      '</div>' +

      '<!-- 2. Параметры ТЗ: ПП и порты -->' +
      '<div class="mob-modal-grid-3" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px">' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Рабочих портов (ТЗ):</label>' +
          '<input type="number" id="kj_gen_active_ports" min="1" max="2000" value="' + planCount + '" class="inp" style="width:100%;font-size:.85rem;font-weight:700;padding:5px 8px" oninput="window._updateKjGenPreview()">' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Патч-панелей (по ТЗ):</label>' +
          '<input type="number" id="kj_gen_panels_count" min="1" max="50" value="11" class="inp" style="width:100%;font-size:.85rem;font-weight:700;padding:5px 8px" oninput="window._updateKjGenPreview()">' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Портов в одной ПП:</label>' +
          '<select id="kj_gen_panel_cap" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px" onchange="window._updateKjGenPreview()">' +
            '<option value="24" selected>24 порта (стандарт)</option>' +
            '<option value="48">48 портов</option>' +
            '<option value="16">16 портов</option>' +
          '</select>' +
        '</div>' +
      '</div>' +

      '<!-- 3. Разделение типов линий К / Т и чередование юнитов -->' +
      '<div style="background:#f8fafc;padding:10px 14px;border-radius:8px;border:1px solid #e2e8f0;display:flex;flex-direction:column;gap:8px">' +
        '<label style="display:flex;align-items:center;gap:8px;font-size:.82rem;font-weight:700;color:#1e293b;cursor:pointer">' +
          '<input type="checkbox" id="kj_gen_split_kt" checked onchange="window._updateKjGenPreview()">' +
          'Разделять типы: Компьютерные («К») и Телефонные («Т») по отдельным патч-панелям' +
        '</label>' +
        '<div style="font-size:.74rem;color:#64748b">' +
          'При разделении порты делятся 50/50: ПП-1..ПП-5 под компьютерные розетки («К»), ПП-6..ПП-10 под телефонные розетки («Т»), ПП-11 — резервная панель.' +
        '</div>' +
        '<label style="display:flex;align-items:center;gap:8px;font-size:.78rem;color:#475569;cursor:pointer;margin-top:2px">' +
          '<input type="checkbox" id="kj_gen_no_organizers" checked onchange="window._updateKjGenPreview()">' +
          'Без кабельных органайзеров (чередование ПП и коммутаторов: U1, U3, U5, ..., U21)' +
        '</label>' +
      '</div>' +

      '<!-- 4. Формула маркировки и кабель -->' +
      '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Формат маркировки розетки РМ:</label>' +
          '<select id="kj_gen_marking_fmt" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px" onchange="window._updateKjGenPreview()">' +
            '<option value="alexei_kt" selected>Этаж.ПортТип (2.1К, 2.24К, 2.25К, 1.1Т) — эталон Алексея</option>' +
            '<option value="floor_port">Этаж.Порт (2.1, 2.2, 1.1...)</option>' +
            '<option value="panel_port">ПП.Порт (1.01, 1.02...)</option>' +
            '<option value="seq">Сквозной (1, 2, ... N)</option>' +
          '</select>' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.74rem;font-weight:700;color:#475569;margin-bottom:4px">Марка кабеля из спецификации:</label>' +
          '<input type="text" id="kj_gen_cable_mark" value="UTP 4x2x0.52 Cat.5e LSZH" class="inp" style="width:100%;font-size:.82rem;padding:5px 8px">' +
        '</div>' +
      '</div>' +

      '<!-- 5. Плашка расчета контрольных сумм и структуры -->' +
      '<div id="kj_gen_preview_box" style="background:#eff6ff;border:1.5px solid #bfdbfe;border-radius:8px;padding:10px 14px;font-size:.78rem;color:#1e40af;line-height:1.45">' +
      '</div>' +

      '<label style="display:flex;align-items:center;gap:8px;font-size:.78rem;color:#475569;cursor:pointer">' +
        '<input type="checkbox" id="kj_gen_replace_existing" checked>' +
        'Очистить текущие строки КЖ и сформировать новую структуру' +
      '</label>' +
    '</div>' +

    '<div class="mob-modal-footer" style="padding:14px 20px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;gap:8px;background:#f8fafc;border-bottom-left-radius:12px;border-bottom-right-radius:12px">' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_kj_generator_modal\').remove()">Отмена</button>' +
      '<button type="button" class="btn btn-sm btn-primary" id="kj_gen_execute_btn" onclick="window._executeKjGeneration(\'' + taskId + '\')" style="font-weight:700">⚡ Сгенерировать порты КЖ</button>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  window._updateKjGenPreview();
};

window._updateKjGenPreview = function() {
  var previewBox = document.getElementById('kj_gen_preview_box');
  if (!previewBox) return;

  var activePorts = parseInt(document.getElementById('kj_gen_active_ports')?.value, 10);
  if (!Number.isFinite(activePorts) || activePorts <= 0) {
    previewBox.innerHTML = '<div style="font-weight:700;color:#b45309">Укажите положительное плановое количество рабочих портов. Фактический объём не используется как план.</div>';
    return;
  }
  var cap = parseInt(document.getElementById('kj_gen_panel_cap')?.value) || 24;
  var totalPanels = parseInt(document.getElementById('kj_gen_panels_count')?.value) || 11;
  var splitKT = Boolean(document.getElementById('kj_gen_split_kt')?.checked);
  var cabinet = document.getElementById('kj_gen_cabinet')?.value || 'ТКШ-1';

  var totalPhysicalPorts = totalPanels * cap;
  var reservePorts = Math.max(0, totalPhysicalPorts - activePorts);
  var occupiedUnits = totalPanels * 2 - 1; // чередование ПП и коммутатора без органайзеров

  var previewHtml = '<div style="font-weight:700;font-size:.84rem;margin-bottom:4px;color:#1d4ed8">📊 Инженерный расчет контрольных сумм:</div>' +
    '• Всего патч-панелей в шкафу <b>' + escHtml(cabinet) + '</b>: <b>' + totalPanels + ' шт.</b> по ' + cap + ' портов = <b>' + totalPhysicalPorts + ' физических линий</b>.<br>' +
    '• Рабочих линий по ТЗ: <b>' + activePorts + ' шт.</b> | Резервная емкость: <b>' + reservePorts + ' портов</b> (статус «Резерв», не PASS).<br>' +
    '• Занято юнитов в шкафу без органайзеров (чередование с коммутаторами): <b>' + occupiedUnits + 'U</b> (U1..U' + occupiedUnits + ').<br>';

  if (splitKT) {
    var half = Math.ceil(activePorts / 2);
    previewHtml += '• <b>Компьютерные порты («К»):</b> ' + half + ' шт. (ПП-1 .. ПП-5, маркировка <code style="background:#dbeafe;padding:1px 4px">2.1К .. 2.24К, 2.25К ..</code>).<br>' +
      '• <b>Телефонные порты («Т»):</b> ' + (activePorts - half) + ' шт. (ПП-6 .. ПП-10, маркировка <code style="background:#dbeafe;padding:1px 4px">1.1Т .. 1.24Т</code>).<br>' +
      '• <b>ПП-11 (Резервная):</b> 24 свободных порта в горячий резерв.';
  } else {
    previewHtml += '• Сквозное заполнение панелей ПП-1..ПП-' + totalPanels + '.';
  }

  previewBox.innerHTML = previewHtml;
};

window._executeKjGeneration = function(taskId) {
  var btn = document.getElementById('kj_gen_execute_btn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Генерация...';
  }

  var activePorts = parseInt(document.getElementById('kj_gen_active_ports')?.value, 10);
  if (!Number.isFinite(activePorts) || activePorts <= 0) {
    if (typeof showToast === 'function') showToast('Укажите положительное плановое количество рабочих портов', 'error');
    else alert('Укажите положительное плановое количество рабочих портов');
    if (btn) { btn.disabled = false; btn.textContent = '⚡ Сгенерировать порты КЖ'; }
    return;
  }
  var cap = parseInt(document.getElementById('kj_gen_panel_cap')?.value) || 24;
  var totalPanels = parseInt(document.getElementById('kj_gen_panels_count')?.value) || 11;
  var splitKT = Boolean(document.getElementById('kj_gen_split_kt')?.checked);
  var cabinet = (document.getElementById('kj_gen_cabinet')?.value || 'ТКШ-1').trim();
  var cabFloor = (document.getElementById('kj_gen_cab_floor')?.value || '2').trim();
  var cableMark = (document.getElementById('kj_gen_cable_mark')?.value || 'UTP 4x2x0.52 Cat.5e LSZH').trim();
  var replaceExisting = Boolean(document.getElementById('kj_gen_replace_existing')?.checked);

  var totalPhysicalPorts = totalPanels * cap;
  var ports = [];

  var halfK = splitKT ? Math.ceil(activePorts / 2) : activePorts;
  var halfT = splitKT ? (activePorts - halfK) : 0;

  var kCounter = 0;
  var tCounter = 0;

  for (var pIdx = 1; pIdx <= totalPanels; pIdx++) {
    var unitNum = (pIdx * 2 - 1) + 'U'; // U1, U3, U5, ..., U21
    var ppName = 'ПП-' + pIdx;

    for (var portNum = 1; portNum <= cap; portNum++) {
      var globalPhysicalIdx = (pIdx - 1) * cap + portNum;
      var isK = false;
      var isT = false;
      var isReserve = false;
      var lineMarking = '';
      var outletMarking = '';
      var floorTerm = cabFloor;
      var roomName = 'Рабочее место на ' + floorTerm + ' этаже';
      var testingStatus = 'untested';

      if (splitKT) {
        if (pIdx <= 5 && kCounter < halfK) {
          isK = true;
          kCounter++;
          // Формула Алексея: =Этаж & "." & (Порт_ПП + (№_ПП - 1) * 24) & Тип
          lineMarking = floorTerm + '.' + kCounter + 'К';
          outletMarking = lineMarking;
        } else if (pIdx > 5 && pIdx <= 10 && tCounter < halfT) {
          isT = true;
          tCounter++;
          lineMarking = floorTerm + '.' + tCounter + 'Т';
          outletMarking = lineMarking;
        } else {
          isReserve = true;
          lineMarking = 'РЕЗЕРВ';
          outletMarking = 'РЕЗЕРВ';
          roomName = 'Резервная емкость шкафа';
          testingStatus = 'reserve';
        }
      } else {
        if (globalPhysicalIdx <= activePorts) {
          lineMarking = floorTerm + '.' + globalPhysicalIdx;
          outletMarking = lineMarking;
        } else {
          isReserve = true;
          lineMarking = 'РЕЗЕРВ';
          outletMarking = 'РЕЗЕРВ';
          roomName = 'Резервная емкость шкафа';
          testingStatus = 'reserve';
        }
      }

      ports.push({
        portNumber: String(portNum),
        patchPanel: ppName,
        room: roomName,
        marking: lineMarking,
        cableLength: null, // пусто для ввода монтажником!
        cabinet: cabinet,
        unit: unitNum,
        crimping: 'T568B',
        testingStatus: testingStatus,
        building: 'Основное здание',
        floor: floorTerm,
        cableMark: cableMark,
        outletMarking: outletMarking,
        notes: isReserve ? 'Резервный порт' : ''
      });
    }
  }

  api('/tasks/' + taskId + '/ports/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ports: ports, replaceExisting: replaceExisting })
  }).then(function(res) {
    var modalEl = document.getElementById('_kj_generator_modal');
    if (modalEl) modalEl.remove();
    if (typeof showToast === 'function') {
      showToast('✓ Сформировано ' + ports.length + ' линий КЖ (' + activePorts + ' рабочих + ' + (totalPhysicalPorts - activePorts) + ' резервных)', 'success');
    }
    refreshPortsList(taskId);
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  }).catch(function(err) {
    alert('Ошибка генерации портов: ' + (err.message || err));
    if (btn) {
      btn.disabled = false;
      btn.textContent = '⚡ Сгенерировать порты КЖ';
    }
  });
};

window.generateSequentialPorts = window.openCableJournalGeneratorModal;

window.downloadCableJournalTemplate = function(taskId) {
  var id = taskId || S.cardId;
  if (!id) return alert('Укажите заявку');
  window.downloadAuthFile('/api/tasks/' + encodeURIComponent(id) + '/cable-journal.xlsx', id + '_Кабельный_журнал.xlsx');
};

window.downloadFlukeProtocol = function(taskId) {
  var id = taskId || S.cardId;
  if (!id) return alert('Укажите заявку');
  window.downloadAuthFile('/api/tasks/' + encodeURIComponent(id) + '/fluke-protocol.xlsx', id + '_Протокол_измерений_Fluke.xlsx');
};

window.cardOpenCloudFolderModal = function(taskId, fieldKey) {
  var old = document.getElementById('_cloud_folder_modal');
  if (old) old.remove();

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
  var fieldLabels = {
    priemka: 'Приёмка (фотоматериалы)',
    obsledovanie: 'Обследование объекта (акт, фото)',
    dostup: 'Допуск на объект (письма, заявки)'
  };
  var fieldTitle = fieldLabels[fieldKey] || 'Папка документов';
  var curVal = (t[fieldKey] || '').trim();

  var taskNum = t.id || '';
  var shortCategory = fieldKey === 'priemka' ? 'Приемка' : (fieldKey === 'obsledovanie' ? 'Обследование' : 'Допуск');
  var year = (t.dateZayavki || t.created_at || new Date().toISOString()).slice(0, 4);
  var rawAddr = (t.address || '').split(',')[0].replace(/[^\wа-яА-Я0-9\s-]/gi, '').trim();
  var safeAddr = rawAddr || 'Объект';
  var defaultCatalog = 'Заявки/' + year + '/' + taskNum + '_' + safeAddr;
  var defaultPath = defaultCatalog + '/' + shortCategory;

  var hasLink = curVal && (curVal.startsWith('http://') || curVal.startsWith('https://') || curVal.startsWith('Заявки/'));

  var modal = document.createElement('div');
  modal.id = '_cloud_folder_modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = '<div class="modal-box" style="max-width:620px;width:95%;border-radius:12px;padding:20px">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">' +
      '<div style="display:flex;align-items:center;gap:10px">' +
        '<span style="font-size:1.4rem">☁️</span>' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.1rem;color:var(--text)">Папка в Seafile: ' + escHtml(fieldTitle) + '</h3>' +
          '<div style="font-size:.75rem;color:var(--text-3);margin-top:2px">Единое корпоративное хранилище cloud.stockeasy.ru</div>' +
        '</div>' +
      '</div>' +
      '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_cloud_folder_modal\').remove()" style="font-size:1.1rem;padding:2px 8px">✕</button>' +
    '</div>' +

    // Информационная плашка объекта и каталога по умолчанию
    '<div style="background:#f8fafc;border:1.5px solid #e2e8f0;border-radius:8px;padding:12px 14px;margin-bottom:14px">' +
      '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;margin-bottom:8px">' +
        '<div>' +
          '<div style="font-size:.72rem;font-weight:700;color:var(--text-3);text-transform:uppercase">Объект заявки №' + escHtml(taskNum) + '</div>' +
          '<div style="font-weight:700;color:var(--text);font-size:.88rem;margin-top:2px">🏛️ ' + escHtml(t.address || 'Адрес не указан') + '</div>' +
        '</div>' +
        '<span class="badge b-blue" style="font-size:.72rem;padding:2px 8px">Каталог Seafile</span>' +
      '</div>' +
      '<div style="background:#fff;border:1px solid #cbd5e1;border-radius:6px;padding:8px 10px;display:flex;align-items:center;justify-content:space-between;gap:8px">' +
        '<div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
          '<span style="font-size:.72rem;color:var(--text-3);display:block">Каталог по умолчанию в хранилище:</span>' +
          '<code style="font-weight:700;color:var(--blue);font-size:.82rem">' + escHtml(defaultPath) + '</code>' +
        '</div>' +
        '<button type="button" class="btn btn-xs btn-ghost" onclick="navigator.clipboard.writeText(\'' + escHtml(defaultPath) + '\');showToast(\'Путь скопирован в буфер\', \'info\')" style="border:1px solid var(--border);white-space:nowrap;padding:4px 8px;font-size:.74rem;background:#fff">' +
          '📋 Скопировать путь' +
        '</button>' +
      '</div>' +
    '</div>' +

    // Пошаговая инструкция
    '<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:.78rem;color:#1e40af">' +
      '<div style="font-weight:700;margin-bottom:4px;display:flex;align-items:center;gap:6px">' +
        '<span>💡 Порядок работы с облаком Seafile:</span>' +
      '</div>' +
      '<ol style="margin:0;padding-left:18px;line-height:1.45">' +
        '<li>Нажмите кнопку <b>«🌐 Открыть cloud.stockeasy.ru»</b> ниже — откроется окно облака с вашей авторизацией.</li>' +
        '<li>Перейдите в библиотеку <b>Заявки</b> по пути выше (или создайте папку для объекта).</li>' +
        '<li>Нажмите на папке <b>«Поделиться» &rarr; «Ссылка общего доступа»</b> и вставьте полученную ссылку ниже (или нажмите «Использовать путь по умолчанию»).</li>' +
      '</ol>' +
    '</div>' +

    // Поле ввода ссылки / пути
    '<div style="margin-bottom:14px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
        '<label style="font-size:.78rem;font-weight:700;color:var(--text)">Ссылка общего доступа или каталог:</label>' +
        '<button type="button" class="btn-link" onclick="document.getElementById(\'_cloud_folder_input_url\').value=\'' + escHtml(defaultPath) + '\'" style="font-size:.72rem;color:var(--blue);text-decoration:underline">' +
          '⚡ Использовать путь по умолчанию' +
        '</button>' +
      '</div>' +
      '<input type="text" id="_cloud_folder_input_url" value="' + escHtml(curVal) + '" placeholder="https://cloud.stockeasy.ru/d/... или ' + escHtml(defaultPath) + '" style="width:100%;padding:8px 12px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;box-sizing:border-box">' +
      '<div style="font-size:.72rem;color:var(--text-3);margin-top:4px">' +
        'После сохранения кнопка перехода в эту папку будет доступна прямо в строке «' + escHtml(fieldTitle) + '» на вкладке Информация.' +
      '</div>' +
    '</div>' +

    // Нижние кнопки
    '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;padding-top:12px;border-top:1px solid var(--border)">' +
      '<div style="display:flex;gap:8px">' +
        '<button type="button" class="btn btn-sm" onclick="window.open(\'https://cloud.stockeasy.ru\', \'seafile_win\', \'width=1150,height=750,menubar=no,toolbar=no\')" style="background:#0284c7;color:#fff;border:none;display:inline-flex;align-items:center;gap:6px;font-weight:600">' +
          '🌐 Открыть cloud.stockeasy.ru ↗' +
        '</button>' +
        (hasLink && curVal.startsWith('http') ? (
          '<a href="' + escHtml(curVal) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" style="color:var(--green);border:1px solid #86efac;display:inline-flex;align-items:center;gap:4px">' +
            '📂 Перейти в папку ↗' +
          '</a>'
        ) : '') +
      '</div>' +
      '<div style="display:flex;gap:6px">' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_cloud_folder_modal\').remove()">Отмена</button>' +
        '<button type="button" class="btn btn-sm btn-primary" onclick="window.cardSaveCloudFolderLink(\'' + escHtml(taskId) + '\', \'' + fieldKey + '\')">💾 Сохранить в заявку</button>' +
      '</div>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });
  setTimeout(function(){
    var inp = document.getElementById('_cloud_folder_input_url');
    if (inp) inp.focus();
  }, 100);
};

window.cardSaveCloudFolderLink = function(taskId, fieldKey) {
  var inp = document.getElementById('_cloud_folder_input_url');
  var url = inp ? inp.value.trim() : '';

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify((function(){ var d = {}; d[fieldKey] = url; return d; })())
  }).then(function() {
    showToast('Ссылка на папку сохранена', 'success');
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    if (t) t[fieldKey] = url;
    var modal = document.getElementById('_cloud_folder_modal');
    if (modal) modal.remove();
    var cardFieldInp = document.getElementById('card_field_' + fieldKey);
    if (cardFieldInp) cardFieldInp.value = url;
    openCard(taskId);
  }).catch(function(err) {
    alert('Ошибка сохранения ссылки: ' + (err.message || err));
  });
};

window.filterCardContractsList = function(q) {
  var qy = String(q || '').toLowerCase().trim();
  var inp = document.getElementById('card_contract_search_inp');
  if (inp && inp.value !== q) inp.value = q;
  var items = document.querySelectorAll('#card_contract_items_list .card-contract-picker-item');
  items.forEach(function(el) {
    var searchStr = el.getAttribute('data-search') || '';
    if (!qy || searchStr.indexOf(qy) !== -1) {
      el.style.display = '';
    } else {
      el.style.display = 'none';
    }
  });
};

window.selectCardContract = function(cId) {
  var valStr = cId ? String(cId) : '';
  var numVal = cId ? Number(cId) : null;
  S.cardDraft.contract_id = numVal;

  var sel = document.getElementById('card_contract_select');
  if (sel) {
    sel.value = valStr;
  }
  var t = S.tasks.find(function(x){ return String(x.id) === String(S.cardId); });
  if (t) {
    t.contract_id = numVal;
    t.contractId = numVal;
  }
  if (!numVal) {
    S.cardDraft.contract_agreement_id = null;
    if (t) {
      t.contract_agreement_id = null;
      t.contractAgreementId = null;
    }
  } else {
    var matchedC = (S.contracts || []).find(function(x){ return Number(x.id) === numVal; });
    if (matchedC) {
      if (matchedC.customer_name) {
        S.cardDraft.customer = matchedC.customer_name;
        if (t) t.customer = matchedC.customer_name;
      }
      if (matchedC.amount && (!t.amount || Number(t.amount) === 0)) {
        var contractAmount = Number(matchedC.amount) || 0;
        S.cardDraft.amount = contractAmount;
        if (t) t.amount = contractAmount;
        var ports = parseFloat(t.inOrder || t.ports || t.fact) || 0;
        if (ports > 0 && contractAmount > 0) {
          var uPrice = Math.round(contractAmount / ports);
          S.cardDraft.pricePerUnit = uPrice;
          if (t) t.pricePerUnit = uPrice;
        }
      }
      if (matchedC.our_entity_name) {
        var foundOwn = (S.ownCompanies || []).find(function(oc){ return oc.name_short === matchedC.our_entity_name; });
        if (foundOwn) {
          S.cardDraft.own_company_id = foundOwn.id;
          if (t) t.own_company_id = foundOwn.id;
        }
      }
      if (matchedC.agreements && matchedC.agreements.length > 0 && t && t.region) {
        var regLow = String(t.region).trim().toLowerCase();
        var agFound = matchedC.agreements.find(function(a) {
          var aReg = (a.region || a.city || '').toLowerCase();
          return aReg && (regLow.includes(aReg) || aReg.includes(regLow));
        });
        if (agFound) {
          S.cardDraft.contract_agreement_id = agFound.id;
          t.contract_agreement_id = agFound.id;
          t.contractAgreementId = agFound.id;
        }
      }
    }
  }
  S._cardContractPickerOpen = false;
  renderApp();
};

window.onCardAgreementChange = function(agId) {
  var numVal = agId ? Number(agId) : null;
  S.cardDraft.contract_agreement_id = numVal;
  var t = S.tasks.find(function(x){ return String(x.id) === String(S.cardId); });
  if (t) {
    t.contract_agreement_id = numVal;
    t.contractAgreementId = numVal;
    if (numVal) {
      var curC = (S.contracts || []).find(function(x){ return Number(x.id) === Number(t.contract_id || t.contractId); });
      if (curC && curC.agreements) {
        var ag = curC.agreements.find(function(a){ return Number(a.id) === numVal; });
        if (ag && (!t.region || t.region === '—')) {
          t.region = ag.region || ag.city || t.region;
          S.cardDraft.region = t.region;
        }
      }
    }
  }
  renderApp();
};

window.recalcCardUnitPrice = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var curAmount = parseFloat(Object.prototype.hasOwnProperty.call(S.cardDraft, 'amount') ? S.cardDraft.amount : t.amount) || 0;
  var curPorts = parseFloat(Object.prototype.hasOwnProperty.call(S.cardDraft, 'inOrder') ? S.cardDraft.inOrder : (t.inOrder || t.ports || t.fact)) || 0;
  if (!curAmount || !curPorts) {
    alert('Для расчета единичной стоимости укажите сумму договора и количество портов (в заказе).');
    return;
  }
  var unitPrice = Math.round(curAmount / curPorts);
  S.cardDraft.pricePerUnit = unitPrice;
  t.pricePerUnit = unitPrice;
  var inp = document.querySelector('[data-key="pricePerUnit"]');
  if (inp) inp.value = unitPrice;
  if (typeof showToast === 'function') showToast('Стоимость за единицу: ' + unitPrice.toLocaleString('ru-RU') + ' ₽', 'success');
  renderApp();
};

function exportDoc(type, id, contractorName) {
  var url = '/api/export/' + type + '/' + encodeURIComponent(id);
  if (contractorName) {
    url += '?contractorName=' + encodeURIComponent(contractorName);
  }
  fetch(url, {
    headers: { 'Authorization': 'Bearer ' + S.token }
  })
    .then(function(r) {
      if (!r.ok) {
        return r.json().catch(function(){ return { error: 'Ошибка сервера (' + r.status + ')' }; }).then(function(e){
          throw new Error(e.error || ('Ошибка экспорта (' + r.status + ')'));
        });
      }
      return r.blob();
    })
    .then(function(blob) {
      var suffix = type === 'invoice' ? '_Счёт' : type === 'act' ? '_Акт' : (contractorName ? '_Приложение_2_' + contractorName.replace(/[/\\?%*:|"<>]/g, '_') : '_Приложение_2');
      var filename = String(id).replace(/\//g, '-') + suffix + '.xlsx';
      if (typeof window.saveBlobFile === 'function') {
        return window.saveBlobFile(blob, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      var bUrl = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = bUrl;
      a.download = filename;
      document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(bUrl);
    })
    .catch(function(e) {
      if (typeof showToast === 'function') showToast('Ошибка экспорта: ' + e.message, 'error');
      else alert('Ошибка экспорта: ' + e.message);
    });
}
window.exportDoc = exportDoc;

window.openXlsxBlobPreviewModal = function(blob, filename) {
  var old = document.getElementById('_xlsx_preview_modal');
  if (old) old.remove();

  var safeName = filename || 'export.xlsx';
  var saveMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  if (typeof window.XLSX === 'undefined' || !blob || typeof blob.arrayBuffer !== 'function') {
    if (typeof window.saveBlobFile === 'function') {
      return window.saveBlobFile(blob, safeName, saveMime);
    }
    return Promise.resolve();
  }

  return blob.arrayBuffer().then(function(buf) {
    var wb = window.XLSX.read(new Uint8Array(buf), { type: 'array' });
    var sheetNames = (wb && Array.isArray(wb.SheetNames)) ? wb.SheetNames : [];
    if (!sheetNames.length) {
      if (typeof window.saveBlobFile === 'function') {
        return window.saveBlobFile(blob, safeName, saveMime);
      }
      return;
    }

    var sheetsData = sheetNames.map(function(name) {
      var ws = wb.Sheets[name];
      var html = ws ? window.XLSX.utils.sheet_to_html(ws, { editable: false }) : '';
      return { name: name, html: html };
    });

    var modal = document.createElement('div');
    modal.id = '_xlsx_preview_modal';
    modal.className = 'modal-overlay xlsx-preview-overlay';
    modal.style.zIndex = '99999';

    var tabsHtml = sheetsData.length > 1
      ? '<div class="xlsx-preview-tabs">' + sheetsData.map(function(sh, idx) {
          return '<button type="button" class="xlsx-preview-tab' + (idx === 0 ? ' is-active' : '') + '" data-sheet-idx="' + idx + '">' + escHtml(sh.name) + '</button>';
        }).join('') + '</div>'
      : '';

    var panesHtml = sheetsData.map(function(sh, idx) {
      return '<div class="xlsx-preview-pane' + (idx === 0 ? ' is-active' : '') + '" data-sheet-idx="' + idx + '">' +
        (sh.html || '<div class="t3" style="padding:16px;text-align:center">Лист не содержит данных</div>') +
      '</div>';
    }).join('');

    modal.innerHTML =
      '<div class="xlsx-preview-sheet" role="dialog" aria-modal="true" aria-label="' + escHtml(safeName) + '">' +
        '<div class="xlsx-preview-hdr">' +
          '<div class="xlsx-preview-title" title="' + escHtml(safeName) + '">' + escHtml(safeName) + '</div>' +
          '<div class="xlsx-preview-hdr-actions">' +
            '<button type="button" class="xlsx-preview-dl-btn" id="_xlsx_preview_dl_btn">' + uiIcon('download', 'se-ic-xs') + '<span>Скачать / Открыть</span></button>' +
            '<button type="button" class="xlsx-preview-close-btn" id="_xlsx_preview_close_btn">Закрыть</button>' +
          '</div>' +
        '</div>' +
        tabsHtml +
        '<div class="xlsx-preview-body">' + panesHtml + '</div>' +
      '</div>';

    document.body.appendChild(modal);

    modal.addEventListener('click', function(e) {
      if (e.target === modal) modal.remove();
    });
    var closeBtn = modal.querySelector('#_xlsx_preview_close_btn');
    if (closeBtn) closeBtn.addEventListener('click', function() { modal.remove(); });
    var dlBtn = modal.querySelector('#_xlsx_preview_dl_btn');
    if (dlBtn) {
      dlBtn.addEventListener('click', function() {
        if (typeof window.saveBlobFile === 'function') {
          window.saveBlobFile(blob, safeName, saveMime);
        }
      });
    }
    modal.querySelectorAll('.xlsx-preview-tab').forEach(function(tabBtn) {
      tabBtn.addEventListener('click', function() {
        var idx = this.getAttribute('data-sheet-idx');
        modal.querySelectorAll('.xlsx-preview-tab').forEach(function(b) {
          b.classList.toggle('is-active', b.getAttribute('data-sheet-idx') === idx);
        });
        modal.querySelectorAll('.xlsx-preview-pane').forEach(function(p) {
          p.classList.toggle('is-active', p.getAttribute('data-sheet-idx') === idx);
        });
      });
    });
  }).catch(function(err) {
    console.warn('[XLSX preview fallback]', err);
    if (typeof window.saveBlobFile === 'function') {
      return window.saveBlobFile(blob, safeName, saveMime);
    }
  });
};

function exportTask(id) {
  if (typeof showToast === 'function') {
    showToast('Формирование XLSX...', 'info');
  }
  var defaultFilename = String(id).replace(/\//g, '-') + '_Приложение_2.xlsx';
  var resolvedFilename = defaultFilename;
  return fetch('/api/export/' + encodeURIComponent(id), {
    headers: { 'Authorization': 'Bearer ' + S.token }
  })
    .then(function(r) {
      if (!r.ok) {
        return r.json().catch(function(){ return { error: 'Ошибка сервера (' + r.status + ')' }; }).then(function(e){
          throw new Error(e.error || ('Ошибка экспорта (' + r.status + ')'));
        });
      }
      var disposition = r.headers.get('Content-Disposition') || '';
      var matchUtf8 = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      if (matchUtf8 && matchUtf8[1]) {
        try { resolvedFilename = decodeURIComponent(matchUtf8[1]); } catch (e) {}
      } else {
        var matchAscii = disposition.match(/filename="?([^";]+)"?/i);
        if (matchAscii && matchAscii[1]) resolvedFilename = matchAscii[1];
      }
      return r.blob();
    })
    .then(function(blob) {
      var isMobileView = document.body.classList.contains('mobile-layout-active') ||
        (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
      if (isMobileView && typeof window.openXlsxBlobPreviewModal === 'function') {
        return window.openXlsxBlobPreviewModal(blob, resolvedFilename);
      }
      if (typeof window.saveBlobFile === 'function') {
        return window.saveBlobFile(blob, resolvedFilename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = resolvedFilename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    })
    .catch(function(e) {
      if (typeof showToast === 'function') showToast('Ошибка экспорта: ' + e.message, 'error');
      else alert('Ошибка экспорта: ' + e.message);
    });
}
window.exportTask = exportTask;


function setCardTab(tabName) {
  if ((tabName === 'finance' || tabName === 'fin') && !cardMobCan('card_tab_finance')) {
    tabName = 'main';
  }
  if (!document.getElementById('cardTabPane-' + tabName)) {
    console.error('Не найдена вкладка карточки: ' + tabName);
    return;
  }
  S.cardTab = tabName;
  document.body.classList.toggle('mob-v2-full-mode', Boolean(S.mobCardFullMode));
  document.body.classList.toggle('mob-v2-hub-mode', S.page === 'card' && tabName === 'main' && !S.mobCardFullMode);
  var btns = document.querySelectorAll('.card-tab-btn');
  for (var i = 0; i < btns.length; i++) {
    if (btns[i].getAttribute('data-tab') === tabName) {
      btns[i].classList.add('active');
    } else {
      btns[i].classList.remove('active');
    }
  }
  var mobCardBtns = document.querySelectorAll('.mob-card-bnav-btn, .mob-card-subtab-pill');
  for (var m = 0; m < mobCardBtns.length; m++) {
    var dt = mobCardBtns[m].getAttribute('data-card-tab');
    var isMatch = (dt === tabName) || (dt === 'files' && tabName === 'docs') || (dt === 'finance' && tabName === 'fin');
    mobCardBtns[m].classList.toggle('active', isMatch);
    if (isMatch && mobCardBtns[m].classList.contains('mob-card-subtab-pill')) {
      try {
        mobCardBtns[m].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      } catch (e) {}
    }
  }
  document.body.classList.toggle('mob-card-chat-active', tabName === 'chat');
  var panes = document.querySelectorAll('.card-tab-pane');
  for (var j = 0; j < panes.length; j++) {
    if (panes[j].id === 'cardTabPane-' + tabName) {
      panes[j].style.display = 'block';
    } else {
      panes[j].style.display = 'none';
    }
  }
  if (tabName === 'main' && window._activeLeafletMap) {
    setTimeout(function(){ window._activeLeafletMap.invalidateSize(); }, 60);
  }
  if (tabName === 'items') {
    if (typeof window.renderMobileWorkerSmrCard === 'function' && S.cardId) {
      window.renderMobileWorkerSmrCard(S.cardId);
    }
    if (typeof window.syncMobileSmrSlideUI === 'function') {
      window.syncMobileSmrSlideUI();
    }
  }
  if ((tabName === 'items' || tabName === 'supply') && S.cardId) {
    if (!S.cardDraft || !S.cardDraft._tmcDirty) {
      loadCardMaterials(S.cardId);
    }
    refreshTaskItemsList(S.cardId);
    if (tabName === 'items') {
      loadCardSubcontracts(S.cardId);
      if (window.renderSmrChecklist) window.renderSmrChecklist(S.cardId);
      if (window.loadCardShipments) window.loadCardShipments(S.cardId);
    }
  }
  if ((tabName === 'files' || tabName === 'docs') && S.cardId) {
    loadCardDocuments(S.cardId);
    if (typeof loadCardChecklistForDocs === 'function') loadCardChecklistForDocs(S.cardId);
  }
  if (tabName === 'finance' && S.cardId) {
    if (typeof window.loadSplitEconomicsSummary === 'function') window.loadSplitEconomicsSummary(S.cardId);
  }
  if (tabName === 'chat' && S.cardId) {
    loadTaskChat(S.cardId);
  }
  if (tabName === 'history' && S.cardId) {
    if (window.refreshCardHistory) window.refreshCardHistory(S.cardId);
  }
  if (typeof window.updateCardSaveBar === 'function') {
    window.updateCardSaveBar();
  }
  if (document.body.classList.contains('mobile-layout-active')) {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}
window.setCardTab = setCardTab;

window.hydrateCardAsyncBlocks = function(taskId) {
  var id = taskId || S.cardId;
  if (!id) return;
  if (typeof refreshTaskItemsList === 'function') refreshTaskItemsList(id);
  if (typeof loadCardMaterials === 'function') loadCardMaterials(id);
  if (typeof loadCardSubcontracts === 'function') loadCardSubcontracts(id);
  if (typeof loadCardShipments === 'function') loadCardShipments(id);
  if (typeof renderCardSmrCalculator === 'function') renderCardSmrCalculator(id);
  if (typeof window.renderMobileWorkerSmrCard === 'function') window.renderMobileWorkerSmrCard(id);
  if (typeof renderSmrChecklist === 'function') renderSmrChecklist(id);
  if (typeof refreshPortsList === 'function') refreshPortsList(id);
  if (typeof loadCardDocuments === 'function') loadCardDocuments(id);
  if (typeof loadCardChecklistForDocs === 'function') loadCardChecklistForDocs(id);
  if (typeof bindCardRoleToolbarActions === 'function') bindCardRoleToolbarActions(id);
  if (typeof window.loadTaskProvenance === 'function') window.loadTaskProvenance(id);
  if (typeof refreshAttachmentsList === 'function') refreshAttachmentsList(id);
  if (typeof refreshRemarksList === 'function') refreshRemarksList(id);
  if (typeof window.loadSplitEconomicsSummary === 'function') window.loadSplitEconomicsSummary(id);
  if (S.cardTab === 'chat' || S.taskChatDrawerOpen || S.isOnline !== false) {
    if (typeof loadTaskChat === 'function') loadTaskChat(id);
  }
  if (S.cardTab === 'history' && window.refreshCardHistory) {
    window.refreshCardHistory(id);
  }
};

function openCard(id) {
  if (S.page !== 'card') {
    S._cardOriginPage = S.page || 'tasks';
    var targetId = (S._cardOriginPage === 'kanban') ? ('kcard_' + id) : ('task_row_' + id);
    if (window.savePageScroll) window.savePageScroll(targetId);
  }
  var isSwitchingTask = String(S.cardId || '') !== String(id || '');
  S.cardId = id;
  S.lastOpenedTaskId = id;
  if (isSwitchingTask) S.mobCardFullMode = false;
  if (S.page !== 'card' || isSwitchingTask) {
    S._mobSmrSlide = null;
    S._mobFinSlide = null;
  }
  if (!S.cardTab) S.cardTab = 'main';
  S.cardDraft = {};
  S.cardConfirmOpen = false;
  if (S.taskChatRoom && String(S.taskChatRoom.task_id) !== String(id)) {
    S.taskChatRoom = null;
    S.taskChatMessages = [];
    S.taskChatPendingAttachments = [];
  }
  S.page = 'card';
  renderNav();
  renderApp();
  window.scrollTo(0,0);
  window.hydrateCardAsyncBlocks(id);

  // Принудительно запрашиваем свежие актуальные данные заявки с сервера,
  // чтобы исключить рассинхрон при совместной работе нескольких пользователей
  api('/tasks/' + encodeURIComponent(id)).then(function(freshTask) {
    if (freshTask && !freshTask.error) {
      if (!Array.isArray(S.tasks)) S.tasks = [];
      var idx = S.tasks.findIndex(function(x) { return String(x.id) === String(id); });
      if (idx !== -1) {
        S.tasks[idx] = freshTask;
      } else {
        S.tasks.push(freshTask);
      }
      if (S.page === 'card' && String(S.cardId) === String(id)) {
        if (!S.cardDraft || Object.keys(S.cardDraft).length === 0) {
          renderApp();
          if (window.hydrateCardAsyncBlocks) window.hydrateCardAsyncBlocks(id);
        }
      }
    }
  }).catch(function(e) {
    console.warn('Could not refresh card from server:', e);
  });
}

async function returnFromCard() {
  var hasDraft = S.cardDraft && (
    Object.keys(S.cardDraft).filter(function(k){ return !k.startsWith('_'); }).length > 0 ||
    !!S.cardDraft._smrDirty ||
    !!S.cardDraft._tmcDirty
  );
  if (hasDraft) {
    if (await confirmAction('В заявке есть несохранённые изменения!\n\nНажмите «ОК», чтобы сохранить их в базу данных перед выходом,\nили «Отмена», чтобы сбросить несохранённые правки.')) {
      if (typeof window.saveCard === 'function') {
        window.saveCard(false).then(function() {
          _doReturn();
        });
        return;
      }
    } else {
      if (typeof window._resetCardDraft === 'function') window._resetCardDraft();
      else S.cardDraft = {};
    }
  }
  _doReturn();

  function _doReturn() {
    S.lastOpenedTaskId = null;
    var orig = S._cardOriginPage || 'tasks';
    var targetId = (orig === 'kanban') ? ('kcard_' + S.cardId) : ('task_row_' + S.cardId);
    go(orig);
    setTimeout(function() {
      if (window.restorePageScroll) window.restorePageScroll(targetId);
    }, 40);
  }
}
window.returnFromCard = returnFromCard;

window.closeCardSectionModal = function() {
  var m = document.getElementById('_card_section_modal');
  if (m) m.remove();
  if (typeof window.restorePageScroll === 'function') window.restorePageScroll();
};

window.openCardSectionModal = function(sectionKey, taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var eid = String(t.id).replace(/'/g, "\\'");

  var oldModal = document.getElementById('_card_section_modal');
  if (oldModal) oldModal.remove();

  var secMeta = {
    inflow: { title: 'Параметры заказа по договору (Вход)', icon: '💰', badge: 'Входные данные' },
    object: { title: 'Объект, Договор и Стороны', icon: '🏛️', badge: 'Карточка объекта' },
    team: { title: 'Команда, Сроки и Регламент', icon: '👥', badge: 'Управление' },
    files: { title: 'Файлы ТЗ договора и материалы заявки', icon: '📁', badge: 'Документы' },
    map: { title: 'Интерактивная карта объекта', icon: '🗺️', badge: 'Геолокация' },
    lineage: { title: 'Происхождение заявки (Data Lineage)', icon: '📌', badge: 'Аудит данных' }
  }[sectionKey] || { title: 'Секция заявки', icon: '📄', badge: 'Подокно' };

  var isWorkerSec = (typeof isWorkerRole === 'function')
    ? isWorkerRole(S.user && S.user.role)
    : Boolean(S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase()));
  var isMobileSec = (typeof window.isMobileLayoutActive === 'function') && window.isMobileLayoutActive();
  if (isWorkerSec && (sectionKey === 'inflow' || sectionKey === 'lineage')) {
    return;
  }
  if (isMobileSec && ((sectionKey === 'object' && !cardMobSecCan('object')) || (sectionKey === 'inflow' && !cardMobSecCan('inflow')))) {
    return;
  }

  var editableFieldsCount = 0;
  function secFieldAttrs(fieldKey) {
    var canEdit = !isMobileSec || (typeof canUserEditField === 'function' && canUserEditField(S.user, fieldKey));
    if (canEdit) {
      editableFieldsCount++;
      return 'class="modal-field-input" data-key="' + fieldKey + '"';
    }
    return 'class="modal-field-input mob-field-locked" data-key="' + fieldKey + '" disabled';
  }

  var modal = document.createElement('div');
  modal.className = 'modal-overlay card-section-modal-overlay';
  modal.id = '_card_section_modal';
  modal.style.zIndex = '10005';

  var contentHtml = '';

  if (sectionKey === 'inflow') {
    var curAmt = (S.cardDraft && S.cardDraft.amount !== undefined) ? S.cardDraft.amount : (t.amount || '');
    var curPrice = (S.cardDraft && S.cardDraft.pricePerUnit !== undefined) ? S.cardDraft.pricePerUnit : (t.pricePerUnit || '');
    var curInOrder = (S.cardDraft && S.cardDraft.inOrder !== undefined) ? S.cardDraft.inOrder : (t.inOrder || '');
    var curEdo = (S.cardDraft && S.cardDraft.edoNumber !== undefined) ? S.cardDraft.edoNumber : (t.edoNumber || '');
    var curRealDist = (S.cardDraft && S.cardDraft.realDistanceKm !== undefined) ? S.cardDraft.realDistanceKm : (t.realDistanceKm || '');
    var curDistKm = (S.cardDraft && S.cardDraft.distanceKm !== undefined) ? S.cardDraft.distanceKm : (t.distanceKm || '');

    contentHtml = 
      '<div style="display:flex;flex-direction:column;gap:10px">' +
        '<div style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:8px;padding:8px 12px;font-size:.78rem;color:#1e40af">' +
          'Входные параметры заказа: плановые объемы, расценки по договору и доплата за удаленность.' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Сумма договора / заявки (₽)</label>' +
          '<div class="field-val"><input type="number" ' + secFieldAttrs('amount') + ' value="' + escHtml(String(curAmt)) + '" placeholder="0" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Стоимость за единицу (₽)</label>' +
          '<div class="field-val"><input type="number" ' + secFieldAttrs('pricePerUnit') + ' value="' + escHtml(String(curPrice)) + '" placeholder="0" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">В заказе Заказчика (план, портов)</label>' +
          '<div class="field-val"><input type="number" ' + secFieldAttrs('inOrder') + ' value="' + escHtml(String(curInOrder)) + '" placeholder="1" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">№ документа в ЭДО</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('edoNumber') + ' value="' + escHtml(String(curEdo)) + '" placeholder="Номер в ЭДО" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Километраж дороги (км)</label>' +
          '<div class="field-val"><input type="number" ' + secFieldAttrs('realDistanceKm') + ' value="' + escHtml(String(curRealDist)) + '" placeholder="0" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Доплата за удаленность (₽)</label>' +
          '<div class="field-val"><input type="number" ' + secFieldAttrs('distanceKm') + ' value="' + escHtml(String(curDistKm)) + '" placeholder="0" style="width:100%"></div>' +
        '</div>' +
        (cardMobCan('task_transition_smr') ? (
          '<div style="margin-top:8px;padding-top:10px;border-top:1px solid var(--border)">' +
            '<button type="button" class="btn btn-sm btn-primary" onclick="window.closeCardSectionModal();window.cardTransitionToSmr(\'' + eid + '\')" style="width:100%;font-size:.84rem;padding:7px;background:#16a34a;border-color:#16a34a;font-weight:700">🚀 Передать в монтаж (на этап СМР) →</button>' +
          '</div>'
        ) : '') +
      '</div>';
  } else if (sectionKey === 'object') {
    var curCust = (S.cardDraft && S.cardDraft.customer !== undefined) ? S.cardDraft.customer : (t.customer || '');
    var curReg = (S.cardDraft && S.cardDraft.region !== undefined) ? S.cardDraft.region : (t.region || '');
    var curAddr = (S.cardDraft && S.cardDraft.address !== undefined) ? S.cardDraft.address : (t.address || '');
    var curContact = (S.cardDraft && S.cardDraft.contact !== undefined) ? S.cardDraft.contact : (t.contact || '');
    var curGosb = (S.cardDraft && S.cardDraft.gosb !== undefined) ? S.cardDraft.gosb : (t.gosb || '');
    var curVsp = (S.cardDraft && S.cardDraft.vsp !== undefined) ? S.cardDraft.vsp : (t.vsp || '');
    var curTipObj = (S.cardDraft && S.cardDraft.tipObj !== undefined) ? S.cardDraft.tipObj : (t.tipObj || '');
    var curWorkType = (S.cardDraft && S.cardDraft.workType !== undefined) ? S.cardDraft.workType : (t.workType || '');

    contentHtml =
      '<div style="display:flex;flex-direction:column;gap:10px">' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Заказчик</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('customer') + ' value="' + escHtml(String(curCust)) + '" placeholder="Заказчик" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Регион</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('region') + ' value="' + escHtml(String(curReg)) + '" placeholder="Регион" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Адрес объекта</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('address') + ' value="' + escHtml(String(curAddr)) + '" placeholder="Адрес" style="width:100%"></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
          '<div class="field-compact">' +
            '<label class="field-lbl">№ ГОСБ</label>' +
            '<div class="field-val"><input type="text" ' + secFieldAttrs('gosb') + ' value="' + escHtml(String(curGosb)) + '" placeholder="ГОСБ" style="width:100%"></div>' +
          '</div>' +
          '<div class="field-compact">' +
            '<label class="field-lbl">№ ВСП</label>' +
            '<div class="field-val"><input type="text" ' + secFieldAttrs('vsp') + ' value="' + escHtml(String(curVsp)) + '" placeholder="ВСП" style="width:100%"></div>' +
          '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
          '<div class="field-compact">' +
            '<label class="field-lbl">Тип объекта</label>' +
            '<div class="field-val"><input type="text" ' + secFieldAttrs('tipObj') + ' value="' + escHtml(String(curTipObj)) + '" placeholder="Тип" style="width:100%"></div>' +
          '</div>' +
          '<div class="field-compact">' +
            '<label class="field-lbl">Тип работ</label>' +
            '<div class="field-val"><input type="text" ' + secFieldAttrs('workType') + ' value="' + escHtml(String(curWorkType)) + '" placeholder="Работы" style="width:100%"></div>' +
          '</div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Контакт на объекте</label>' +
          '<div class="field-val"><textarea ' + secFieldAttrs('contact') + ' rows="3" style="width:100%">' + escHtml(String(curContact)) + '</textarea></div>' +
        '</div>' +
      '</div>';
  } else if (sectionKey === 'team') {
    var curStatus = (S.cardDraft && S.cardDraft.status !== undefined) ? S.cardDraft.status : (t.status || 'pending');
    var curPrio = (S.cardDraft && S.cardDraft.priority !== undefined) ? S.cardDraft.priority : (t.priority || 'medium');
    var curAssignee = (S.cardDraft && S.cardDraft.assignee !== undefined) ? S.cardDraft.assignee : (t.assignee || '');
    var curContr = (S.cardDraft && S.cardDraft.contractor !== undefined) ? S.cardDraft.contractor : (t.contractor || '');
    var curDl = (S.cardDraft && S.cardDraft.deadline !== undefined) ? S.cardDraft.deadline : (t.deadline || '');
    var curVyh = (S.cardDraft && S.cardDraft.dataVyhoda !== undefined) ? S.cardDraft.dataVyhoda : (t.dataVyhoda || '');
    var curComm = (S.cardDraft && S.cardDraft.comment !== undefined) ? S.cardDraft.comment : (t.comment || '');

    contentHtml =
      '<div style="display:flex;flex-direction:column;gap:10px">' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Статус заявки</label>' +
          '<div class="field-val">' +
            '<select ' + secFieldAttrs('status') + ' style="width:100%">' +
              '<option value="pending"' + (curStatus === 'pending' ? ' selected' : '') + '>Не распределено</option>' +
              '<option value="progress"' + (curStatus === 'progress' ? ' selected' : '') + '>В работе</option>' +
              '<option value="done"' + (curStatus === 'done' ? ' selected' : '') + '>Готово</option>' +
              '<option value="paid"' + (curStatus === 'paid' ? ' selected' : '') + '>Оплачен</option>' +
              '<option value="cancelled"' + (curStatus === 'cancelled' ? ' selected' : '') + '>Отменен</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Приоритет</label>' +
          '<div class="field-val">' +
            '<select ' + secFieldAttrs('priority') + ' style="width:100%">' +
              '<option value="high"' + (curPrio === 'high' ? ' selected' : '') + '>🔴 Высокий</option>' +
              '<option value="medium"' + (curPrio === 'medium' ? ' selected' : '') + '>🟡 Средний</option>' +
              '<option value="low"' + (curPrio === 'low' ? ' selected' : '') + '>🟢 Низкий</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Проект-менеджер (ПМ)</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('assignee') + ' value="' + escHtml(String(curAssignee)) + '" placeholder="ПМ" style="width:100%"></div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Субподрядчик</label>' +
          '<div class="field-val"><input type="text" ' + secFieldAttrs('contractor') + ' value="' + escHtml(String(curContr)) + '" placeholder="Субподрядчик" style="width:100%"></div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
          '<div class="field-compact">' +
            '<label class="field-lbl">Дедлайн (план)</label>' +
            '<div class="field-val"><input type="date" ' + secFieldAttrs('deadline') + ' value="' + (curDl ? String(curDl).slice(0, 10) : '') + '" style="width:100%"></div>' +
          '</div>' +
          '<div class="field-compact">' +
            '<label class="field-lbl">Дата выхода</label>' +
            '<div class="field-val"><input type="date" ' + secFieldAttrs('dataVyhoda') + ' value="' + (curVyh ? String(curVyh).slice(0, 10) : '') + '" style="width:100%"></div>' +
          '</div>' +
        '</div>' +
        '<div class="field-compact">' +
          '<label class="field-lbl">Внутренний комментарий</label>' +
          '<div class="field-val"><textarea ' + secFieldAttrs('comment') + ' rows="3" style="width:100%">' + escHtml(String(curComm)) + '</textarea></div>' +
        '</div>' +
      '</div>';
  } else if (sectionKey === 'files') {
    contentHtml =
      '<div style="display:flex;flex-direction:column;gap:12px">' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<label class="btn btn-sm btn-ghost" style="padding:4px 8px;border:1px solid var(--border);cursor:pointer">📷 Фото<input type="file" multiple accept="image/*" style="display:none" onchange="handleAttachmentUpload(\'' + eid + '\',\'photo_report\',this.files);window.closeCardSectionModal();"></label>' +
          '<label class="btn btn-sm btn-ghost" style="padding:4px 8px;border:1px solid var(--border);cursor:pointer">🗺️ Схема<input type="file" multiple accept="image/*,.pdf,.dwg" style="display:none" onchange="handleAttachmentUpload(\'' + eid + '\',\'scheme\',this.files);window.closeCardSectionModal();"></label>' +
          '<label class="btn btn-sm btn-ghost" style="padding:4px 8px;border:1px solid var(--border);cursor:pointer">📋 Чек-лист<input type="file" multiple accept="image/*,.pdf,.xlsx,.xls,.docx" style="display:none" onchange="handleAttachmentUpload(\'' + eid + '\',\'checklist\',this.files);window.closeCardSectionModal();"></label>' +
          '<label class="btn btn-sm btn-primary" style="padding:4px 10px;cursor:pointer">+ Добавить файл<input type="file" multiple accept="*/*" style="display:none" onchange="handleAttachmentUpload(\'' + eid + '\',\'act\',this.files);window.closeCardSectionModal();"></label>' +
        '</div>' +
        '<div id="modalAttachmentsList" style="min-height:80px;font-size:.82rem;background:#f8fafc;padding:10px;border-radius:6px;border:1px solid var(--border)">' +
          (document.getElementById('attachmentsList') ? document.getElementById('attachmentsList').innerHTML : 'Загрузка материалов...') +
        '</div>' +
      '</div>';
  } else if (sectionKey === 'map') {
    var mapAddr = t.address || t.region || 'Россия';
    contentHtml =
      '<div style="display:flex;flex-direction:column;gap:10px">' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
          '<a href="https://yandex.ru/maps/?rtext=~' + encodeURIComponent('Россия, ' + mapAddr) + '&rtt=auto" target="_blank" rel="noopener noreferrer" class="btn btn-sm" style="background:#fff1f2;color:#be123c;border:1px solid #fecdd3;font-weight:700">📍 Маршрут (Яндекс.Карты) ↗</a>' +
          '<a href="https://2gis.ru/search/' + encodeURIComponent('Россия, ' + mapAddr) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm" style="background:#f0fdfa;color:#0f766e;border:1px solid #99f6e4;font-weight:700">🗺️ 2ГИС ↗</a>' +
        '</div>' +
        '<div style="height:320px;border-radius:8px;overflow:hidden;border:1px solid var(--border)">' +
          '<iframe src="https://yandex.ru/map-widget/v1/?text=' + encodeURIComponent('Россия, ' + mapAddr) + '&z=14" width="100%" height="100%" frameborder="0" allowfullscreen="true" style="position:relative;border:none;"></iframe>' +
        '</div>' +
      '</div>';
  } else if (sectionKey === 'lineage') {
    contentHtml =
      '<div style="display:flex;flex-direction:column;gap:8px;font-size:.82rem">' +
        '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>Поступила в систему:</span><b style="color:var(--blue)">' + (t.firstImportedAt ? new Date(t.firstImportedAt).toLocaleString('ru-RU') : (t.dateZayavki ? t.dateZayavki.slice(0,10).split('-').reverse().join('.') : '—')) + '</b></div>' +
        '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>Исходный реестр:</span><b>' + escHtml(t.importSource || t.sheet || 'Excel-импорт') + '</b></div>' +
        (t.dateZayavki ? '<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>Дата по Заказчику:</span><b>' + t.dateZayavki.slice(0,10).split('-').reverse().join('.') + '</b></div>' : '') +
        '<div style="display:flex;justify-content:space-between;padding:6px 0"><span>ID в базе:</span><code>' + escHtml(t.id) + '</code></div>' +
      '</div>';
  }

  var showModalSave = !isMobileSec || ((sectionKey === 'inflow' || sectionKey === 'object' || sectionKey === 'team') && editableFieldsCount > 0);

  modal.innerHTML = 
    '<div class="modal-box card-section-modal-box">' +
      '<div class="modal-header" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding-bottom:8px;margin-bottom:12px;border-bottom:1px solid var(--border)">' +
        '<div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">' +
          '<span style="font-size:1.25rem">' + secMeta.icon + '</span>' +
          '<div style="min-width:0">' +
            '<div style="font-weight:700;font-size:.95rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(secMeta.title) + '</div>' +
            '<div style="font-size:.7rem;color:var(--text-3)">Заявка #' + escHtml(t.id) + ' · ' + escHtml(secMeta.badge) + '</div>' +
          '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost btn-close" onclick="window.closeCardSectionModal()" style="font-size:1.15rem;padding:2px 8px;cursor:pointer">✕</button>' +
      '</div>' +
      '<div class="modal-body" style="margin-bottom:14px">' +
        contentHtml +
      '</div>' +
      '<div class="modal-footer" style="display:flex;justify-content:flex-end;gap:8px;padding-top:10px;border-top:1px solid var(--border)">' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="window.closeCardSectionModal()">Закрыть</button>' +
        (showModalSave ? '<button type="button" class="btn btn-sm btn-primary" onclick="if(window.saveCard)window.saveCard(false).then(function(){ window.closeCardSectionModal(); });else window.closeCardSectionModal();">✓ Сохранить и закрыть</button>' : '') +
      '</div>' +
    '</div>';

  modal.addEventListener('input', function(e) {
    var el = e.target;
    var k = el.dataset.key;
    if (!k) return;
    if (!S.cardDraft) S.cardDraft = {};
    S.cardDraft[k] = el.value;
    var target = document.querySelector('#cardForm [data-key="' + k + '"], #cardForm [name="' + k + '"]');
    if (target && target !== el) {
      target.value = el.value;
    }
    if (typeof window.updateCardSaveBar === 'function') window.updateCardSaveBar();
  });

  modal.addEventListener('change', function(e) {
    var el = e.target;
    var k = el.dataset.key;
    if (!k) return;
    if (!S.cardDraft) S.cardDraft = {};
    S.cardDraft[k] = (el.type === 'checkbox') ? el.checked : el.value;
    var target = document.querySelector('#cardForm [data-key="' + k + '"], #cardForm [name="' + k + '"]');
    if (target && target !== el) {
      if (el.type === 'checkbox') target.checked = el.checked;
      else target.value = el.value;
    }
    if (typeof window.updateCardSaveBar === 'function') window.updateCardSaveBar();
  });

  document.body.appendChild(modal);
};

function pageCard() {
  var t = S.tasks.find(function(x){ return String(x.id) === String(S.cardId); });
  if (!t) return '<div class="card p"><p class="t3">Заявка не найдена.</p><button class="btn" onclick="returnFromCard()">← Назад</button></div>';

  // Автоматическое восстановление локального черновика при сбое или открытии
  if ((!S.cardDraft || Object.keys(S.cardDraft).length === 0) && S.cardId) {
    try {
      var savedDraftStr = localStorage.getItem('task_draft_' + S.cardId);
      if (savedDraftStr) {
        var parsedDraft = JSON.parse(savedDraftStr);
        if (parsedDraft && typeof parsedDraft === 'object' && Object.keys(parsedDraft).length > 0) {
          S.cardDraft = parsedDraft;
          setTimeout(function() {
            if (typeof window.updateCardSaveBar === 'function') window.updateCardSaveBar();
            if (typeof showToast === 'function') {
              showToast('📋 Восстановлен локальный черновик заявки №' + S.cardId, 'info');
            }
          }, 50);
        }
      }
    } catch(e) {}
  }

  var statusOpts = [
    {v: 'pending',   l: 'Не распределено'},
    {v: 'progress',  l: 'В работе'},
    {v: 'done',      l: 'Готово'},
    {v: 'paid',      l: 'Оплачен'},
    {v: 'cancelled', l: 'Отменен'}
  ].map(function(opt) {
    var curStatus = Object.prototype.hasOwnProperty.call(S.cardDraft,'status') ? S.cardDraft.status : t.status;
    return '<option value="' + opt.v + '"' + (curStatus === opt.v ? ' selected' : '') + '>' + opt.l + '</option>';
  }).join('');
  var prioOpts = ['high','medium','low'].map(function(v){
    var labels = {high:'🔴 Высокий',medium:'🟡 Средний',low:'🟢 Низкий'};
    var curPriority = Object.prototype.hasOwnProperty.call(S.cardDraft,'priority') ? S.cardDraft.priority : t.priority;
    return '<option value="'+v+'"'+(curPriority===v?' selected':'')+'>'+labels[v]+'</option>';
  }).join('');

  var curAssignee = Object.prototype.hasOwnProperty.call(S.cardDraft,'assignee') ? S.cardDraft.assignee : t.assignee;
  var pmUsers = (S.users || []).filter(function(u) {
    var r = String(u.role || '').toLowerCase();
    return r === 'manager' || r === 'admin' || r === 'director';
  });
  var hasCurInPm = pmUsers.some(function(u) { return u.full_name === curAssignee; });
  var assigneeOpts = '<option value="">— (Не назначен) —</option>';
  if (curAssignee && !hasCurInPm) {
    assigneeOpts += '<option value="' + escHtml(curAssignee) + '" selected>⚠️ ' + escHtml(curAssignee) + ' (текущий)</option>';
  }
  assigneeOpts += pmUsers.map(function(u) {
    if (!u.full_name) return '';
    var roleLabel = u.role === 'manager' ? 'ПМ' : (u.role === 'director' ? 'Руководитель' : 'Админ');
    var phoneLabel = u.phone ? (' · 📞 ' + u.phone) : '';
    return '<option value="' + escHtml(u.full_name) + '"' + (curAssignee === u.full_name ? ' selected' : '') + '>#' + u.id + ' — ' + escHtml(u.full_name) + ' (' + roleLabel + phoneLabel + ')</option>';
  }).join('');

  var curContractId = Object.prototype.hasOwnProperty.call(S.cardDraft, 'contract_id')
    ? S.cardDraft.contract_id
    : (t.contract_id != null ? t.contract_id : t.contractId);

  var linkedPreContract = curContractId ? (S.contracts || []).find(function(c){ return String(c.id) === String(curContractId); }) : null;
  if (linkedPreContract && linkedPreContract.customer_name) {
    var cPreLow = linkedPreContract.customer_name.toLowerCase();
    var tPreLow = String(t.customer || '').toLowerCase();
    if (!t.customer || (tPreLow.includes('сбер') && !cPreLow.includes('сбер'))) {
      t.customer = linkedPreContract.customer_name;
    }
  }

  var taskCustomer = Object.prototype.hasOwnProperty.call(S.cardDraft, 'customer')
    ? String(S.cardDraft.customer || '').trim()
    : String(t.customer || '').trim();
  var isSber = !taskCustomer || taskCustomer.toLowerCase().includes('сбер');

  var controllerOpts = (function() {
    var curCtrl = Object.prototype.hasOwnProperty.call(S.cardDraft, 'controller') ? S.cardDraft.controller : (t.controller || (isSber ? 'Городович И.О.' : 'Городович М.В.'));
    var presets = [
      { v: 'Городович И.О.', l: 'Городович И.О. (Директор ООО «К10»)' },
      { v: 'Городович М.В.', l: 'Городович М.В. (Директор ООО «Кабельные Системы»)' },
      { v: 'Бондаренко Ф.А.', l: 'Бондаренко Ф.А. (Директор ООО «Ультима»)' }
    ];
    (S.users || []).filter(function(u){ return u.role === 'director' || u.role === 'admin'; }).forEach(function(u){
      if (!presets.some(function(p){ return p.v === u.full_name; })) {
        presets.push({ v: u.full_name, l: u.full_name + ' (' + (u.role === 'director' ? 'Директор' : 'Руководство') + ')' });
      }
    });
    if (curCtrl && !presets.some(function(p){ return p.v === curCtrl; })) {
      presets.unshift({ v: curCtrl, l: curCtrl });
    }
    return presets.map(function(p) {
      return '<option value="' + escHtml(p.v) + '"' + (curCtrl === p.v ? ' selected' : '') + '>' + escHtml(p.l) + '</option>';
    }).join('');
  })();

  var contractorOpts = '<option value="">— (Своими силами / Не назначен) —</option>' + (S.contractors || [])
    .filter(function(c) { return c.type !== 'customer'; })
    .map(function(c) {
      var curContractor = Object.prototype.hasOwnProperty.call(S.cardDraft,'contractor') ? S.cardDraft.contractor : (t.contractor||'');
      if (!c.name_short) return '';
      return '<option value="' + c.name_short + '"' + (curContractor.trim() === c.name_short ? ' selected' : '') + '>' + c.name_short + '</option>';
    }).join('');

  if (t.contractor && !(S.contractors || []).filter(function(c){ return c.type !== 'customer'; }).some(function(c){ return c.name_short === t.contractor.trim(); })) {
    contractorOpts += '<option value="' + t.contractor + '" selected>⚠️ ' + t.contractor + ' (из Excel)</option>';
  }

  // Привязка к генеральному контракту по реальным реквизитам: номер контракта, Заказчик и регион (Отказ от слепой привязки по 0926-02 - замечание Алексея, скрин12)
  if (!curContractId) {
    var rawTextToSearch = (String(t.region || '') + ' ' + String(t.comment || '') + ' ' + String(t.tzText || '') + ' ' + String(t.id || ''));
    var extNumMatch = rawTextToSearch.match(/\b(5000\d{7}|\d{8,12})\b/);
    if (extNumMatch) {
      var numTarget = extNumMatch[1];
      var matchedByNum = (S.contracts || []).find(function(c) {
        if (c.contract_number && c.contract_number.includes(numTarget)) return true;
        if (c.agreements && c.agreements.some(function(ag) { return ag.external_number && ag.external_number.includes(numTarget); })) return true;
        return false;
      });
      if (matchedByNum) {
        curContractId = matchedByNum.id;
        t.contract_id = matchedByNum.id;
        t.contractId = matchedByNum.id;
        if (matchedByNum.agreements && !t.contract_agreement_id) {
          var matchedAg = matchedByNum.agreements.find(function(ag) { return ag.external_number && ag.external_number.includes(numTarget); });
          if (matchedAg) t.contract_agreement_id = matchedAg.id;
        }
      }
    }

    if (!curContractId && t.region) {
      var regLower = String(t.region).trim().toLowerCase();
      var matchedByReg = (S.contracts || []).find(function(c) {
        if (!matchesTaskCustomer(c)) return false;
        if (c.agreements && c.agreements.some(function(ag) {
          var agReg = (ag.region || ag.city || '').toLowerCase();
          return agReg && (regLower.includes(agReg) || agReg.includes(regLower));
        })) return true;
        var cPlace = (c.delivery_place || '').toLowerCase();
        return cPlace && (regLower.includes(cPlace) || cPlace.includes(regLower));
      });
      if (matchedByReg) {
        curContractId = matchedByReg.id;
        t.contract_id = matchedByReg.id;
        t.contractId = matchedByReg.id;
        if (matchedByReg.agreements && !t.contract_agreement_id) {
          var matchedAg2 = matchedByReg.agreements.find(function(ag) {
            var agReg = (ag.region || ag.city || '').toLowerCase();
            return agReg && (regLower.includes(agReg) || agReg.includes(regLower));
          });
          if (matchedAg2) t.contract_agreement_id = matchedAg2.id;
        }
      }
    }
  }

  if (curContractId) {
    var curAutoC = (S.contracts || []).find(function(c){ return String(c.id) === String(curContractId); });
    if (curAutoC && curAutoC.customer_name) {
      var autoLow = curAutoC.customer_name.toLowerCase();
      var tCustLow = String(t.customer || '').toLowerCase();
      if (!t.customer || (tCustLow.includes('сбер') && !autoLow.includes('сбер'))) {
        t.customer = curAutoC.customer_name;
        if (!Object.prototype.hasOwnProperty.call(S.cardDraft, 'customer')) {
          taskCustomer = curAutoC.customer_name;
          isSber = false;
        }
      }
    }
  }

  var allContracts = (S.contracts || []).slice().sort(function(a, b) {
    return getContractSortKey(b) - getContractSortKey(a);
  });

  function matchesTaskCustomer(c) {
    var cCust = (c.customer_name || '').toLowerCase();
    var cEnt = (c.our_entity_name || '').toLowerCase();
    if (isSber) {
      return cCust.includes('сбер') || cEnt.includes('к10');
    }
    if (!taskCustomer) return true;
    var tLow = taskCustomer.toLowerCase();
    return cCust.includes(tLow) || tLow.includes(cCust);
  }

  var customerContractsCount = allContracts.filter(matchesTaskCustomer).length;
  var filterMode = S._cardContractFilterMode || 'customer';

  var sortedContracts = allContracts.filter(function(c) {
    if (filterMode === 'all') return true;
    return matchesTaskCustomer(c) || String(c.id) === String(curContractId);
  });

  var contractOpts = '<option value="">— (Не привязан к договору) —</option>' + sortedContracts.map(function(c) {
    var isSel = String(curContractId) === String(c.id);
    var cleanNum = cleanContractNumber(c.contract_number);
    var label = (c.internal_number ? 'Вн. ' + c.internal_number : '') + (cleanNum ? ' (№ ' + cleanNum + ')' : '') + ' · ' + (c.customer_name || '') + ' · ' + (c.contract_type_summary || '');
    return '<option value="' + c.id + '"' + (isSel ? ' selected' : '') + '>' + escHtml(label) + '</option>';
  }).join('');

  function field(lbl, key, type, compact) {
    var isDirty = Object.prototype.hasOwnProperty.call(S.cardDraft, key);
    var val = isDirty ? S.cardDraft[key] : (t[key] || '');
    if (key === 'customer' && !isDirty) {
      var cid = Object.prototype.hasOwnProperty.call(S.cardDraft, 'contract_id') ? S.cardDraft.contract_id : (t.contract_id != null ? t.contract_id : t.contractId);
      var curC = cid ? (S.contracts || []).find(function(x){ return String(x.id) === String(cid); }) : null;
      if (curC && curC.customer_name) {
        var cLow = curC.customer_name.toLowerCase();
        var tLow = String(val || '').toLowerCase();
        if (!val || (tLow.includes('сбер') && !cLow.includes('сбер'))) {
          val = curC.customer_name;
          t.customer = curC.customer_name;
        }
      }
    }
    var hintHtml = (typeof getHintIcon === 'function') ? getHintIcon(key) : '';
    var ph = (typeof getFieldPlaceholder === 'function') ? getFieldPlaceholder(key) : '';

    var isAdminOrDirector = S.user && (S.user.role === 'admin' || S.user.role === 'director');
    var fieldIsWorker = S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
    var provSnakeKey = String(key || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    var provAttr = fieldIsWorker ? '' : (' data-prov="task:' + eid + ':' + escHtml(provSnakeKey) + '"');
    var provReadonlyCalcAttr = '';
    var isManuallyLocked = (S._taskEditUnlocked === false);
    var isViewLocked = isManuallyLocked || (!isAdminOrDirector && t.assignmentStatus === 'accepted' && S._taskEditUnlocked !== true);
    var canEdit = canUserEditField(S.user, key) && !isManuallyLocked;
    if (!canEdit || (isViewLocked && !isManuallyLocked && !['status', 'fact', 'dataVyhoda', 'obsledovanie', 'dostup', 'priemka', 'deadline'].includes(key))) {
      var displayVal = val;
      if (type === 'checkbox') {
        displayVal = val ? '✅ Да' : '❌ Нет';
      } else if (type === 'date') {
        displayVal = val ? String(val).slice(0, 10).split('-').reverse().join('.') : '—';
      } else if (type === 'number') {
        var num = parseFloat(val);
        var isCurrency = ['amount', 'pricePerUnit', 'distanceKm', 'extras', 'tmc'].includes(key);
        if (key === 'pricePerUnit' && (!num || num <= 0)) {
          var curAmt = parseFloat(t.amount) || 0;
          var curPts = parseFloat(t.inOrder || t.ports || t.fact) || 0;
          if (curAmt > 0 && curPts > 0) {
            num = Math.round(curAmt / curPts);
            displayVal = num.toLocaleString('ru-RU') + ' ₽ <span class="t3" style="font-size:.7rem">(расчет)</span>';
            if (!fieldIsWorker) provReadonlyCalcAttr = ' data-prov-calc="' + escHtml('Авторасчёт: ' + curAmt.toLocaleString('ru-RU') + ' ₽ ÷ ' + curPts + ' ед.') + '"';
          } else {
            displayVal = '—';
          }
        } else if (key === 'realDistanceKm') {
          displayVal = (!isNaN(num) && val !== '' && val != null) ? (num.toLocaleString('ru-RU') + ' км') : '—';
        } else {
          displayVal = (!isNaN(num) && val !== '' && val != null) ? (num.toLocaleString('ru-RU') + (isCurrency ? ' ₽' : '')) : '—';
        }
      } else if (type === 'url' || ((key === 'priemka' || key === 'obsledovanie' || key === 'dostup') && typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://')))) {
        displayVal = val ? ('<a href="' + escHtml(val) + '" target="_blank" rel="noopener noreferrer" style="color:var(--blue);text-decoration:underline;word-break:break-all">🔗 Открыть ссылку (Seafile)</a>') : '—';
      } else if (key === 'contract_id') {
        var curC = (S.contracts || []).find(function(x){ return String(x.id) === String(val || curContractId); });
        var cleanNum = curC ? cleanContractNumber(curC.contract_number) : '';
        displayVal = curC
          ? ((curC.internal_number ? ('[Вн. ' + escHtml(curC.internal_number) + '] ') : '') + (cleanNum ? ('№ ' + escHtml(cleanNum) + ' · ') : '') + escHtml(curC.customer_name || curC.name_short || '—'))
          : '—';
      } else if (key === 'status') {
        displayVal = stBadge(val);
      } else if (key === 'priority') {
        var prioLabels = { high: '🔴 Высокий', medium: '🟡 Средний', low: '🟢 Низкий' };
        displayVal = prioLabels[val] || val || '—';
      } else if (!displayVal) {
        displayVal = '<span class="t3">—</span>';
      } else {
        displayVal = escHtml(String(displayVal));
      }

      var lockTitle = isManuallyLocked ? 'Заявка заблокирована от редактирования (нажмите «Разблокировать» вверху)' : (isViewLocked ? 'Поле защищено от изменений после входного контроля' : 'Поле защищено вашей ролью');
      if (compact) {
        var nowrapStyle = (key === 'address' || key === 'contact' || type === 'textarea') ? '' : 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        return '<div class="field-compact">' +
          '<div class="field-lbl">' + lbl + hintHtml + '</div>' +
          '<div class="field-val"' + provAttr + provReadonlyCalcAttr + '>' +
            '<div class="field-val-locked" title="' + lockTitle + '">' +
              '<div style="flex:1;min-width:0;line-height:1.25;' + nowrapStyle + '">' + displayVal + '</div>' +
              '<span class="t3" style="font-size:.7rem;opacity:.55;flex-shrink:0;cursor:help;margin-left:4px">🔒</span>' +
            '</div>' +
          '</div>' +
        '</div>';
      }

      return '<div class="field-row">' +
        '<div class="field-lbl">' + lbl + hintHtml + '</div>' +
        '<div class="field-val"' + provAttr + provReadonlyCalcAttr + ' style="display:flex;align-items:center;justify-content:space-between;color:var(--text);font-weight:500;padding:5px 0">' +
          '<span>' + displayVal + '</span>' +
          '<span class="t3" style="font-size:.72rem;opacity:.55;cursor:help" title="' + lockTitle + '">🔒</span>' +
        '</div>' +
      '</div>';
    }

    var inp = '';
    if (key === 'contract_id') {
      var curC = (S.contracts || []).find(function(x){ return String(x.id) === String(val || curContractId); });
      if (!curC && t.region) {
        var mNum = String(t.region).match(/\b(5000\d{7}|\d{7,12})\b/);
        if (mNum) {
          curC = (S.contracts || []).find(function(c) {
            return String(c.contract_number || '').includes(mNum[1]) ||
                   JSON.stringify(c.lots || []).includes(mNum[1]) ||
                   JSON.stringify(c.raw_data || {}).includes(mNum[1]);
          });
        }
      }
      if (curC && !curContractId) {
        curContractId = curC.id;
        t.contract_id = curC.id;
      }
      var cleanNum = curC ? cleanContractNumber(curC.contract_number) : '';
      var showPicker = S._cardContractPickerOpen || !curC;

      var curAgId = Object.prototype.hasOwnProperty.call(S.cardDraft, 'contract_agreement_id')
        ? S.cardDraft.contract_agreement_id
        : (t.contract_agreement_id != null ? t.contract_agreement_id : t.contractAgreementId);

      var agreementSelectorHtml = '';
      if (curC && curC.agreements && curC.agreements.length > 0) {
        var agOptionsHtml = '<option value="">— Выберите региональное ДС / Лот —</option>' + (curC.agreements || []).map(function(ag) {
          var isAgSel = String(curAgId) === String(ag.id);
          var agCode = ag.agreement_code || ('ДС-' + ag.agreement_number);
          var regCity = ag.city || ag.region || 'Регион не указан';
          var extNum = ag.external_number ? (' · № ' + ag.external_number) : '';
          var dStr = ag.agreement_date ? (' от ' + new Date(ag.agreement_date).toLocaleDateString('ru-RU')) : '';
          return '<option value="' + ag.id + '"' + (isAgSel ? ' selected' : '') + '>' + escHtml(agCode + ' (' + regCity + ')' + extNum + dStr) + '</option>';
        }).join('');

        agreementSelectorHtml = '<div style="margin-bottom:6px;padding:6px 10px;background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
          '<span style="font-size:.76rem;font-weight:700;color:var(--text);white-space:nowrap">📑 Доп. соглашение (Лот / Регион):</span>' +
          '<select id="card_contract_agreement_select" style="flex:1;min-width:200px;font-size:.78rem;padding:3px 6px;border:1px solid var(--border);border-radius:4px;background:#fff" onchange="window.onCardAgreementChange(this.value)">' +
            agOptionsHtml +
          '</select>' +
        '</div>';
      }

      var selectedContractCard = curC ? (
        '<div style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:6px;padding:6px 10px;margin-bottom:6px;box-shadow:0 1px 2px rgba(0,0,0,0.02)">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1">' +
              (curC.internal_number ? '<span class="badge b-orange" style="font-weight:700;font-size:.74rem;font-family:monospace;padding:1px 5px">Вн. ' + escHtml(curC.internal_number) + '</span>' : '') +
              (cleanNum ? '<span class="badge b-blue" style="font-weight:600;font-size:.74rem;padding:1px 5px">№ ' + escHtml(cleanNum) + '</span>' : '') +
              '<span style="font-weight:700;font-size:.82rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' + escHtml(curC.customer_name || '') + '">' + escHtml(curC.customer_name || 'Заказчик') + '</span>' +
              '<span style="font-size:.74rem;color:var(--text-2);white-space:nowrap">(' + escHtml(curC.contract_type_summary || 'СМР') + ' · 🏢 ' + escHtml(curC.our_entity_name || (isSber ? 'ООО «К10»' : 'ООО "Кабельные Системы"')) + ')</span>' +
            '</div>' +
            '<div style="display:flex;gap:4px;flex-shrink:0">' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="openContractModal(' + curC.id + ')" style="padding:2px 7px;font-size:.72rem;border:1px solid #bbf7d0;background:#fff" title="Открыть карточку генерального договора">👁️ Договор</button>' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="toggleCardContractPicker()" style="padding:2px 7px;font-size:.72rem;color:var(--text-3);border:1px solid var(--border);background:#fff" title="Выбрать другой договор или отвязать">' + (showPicker ? 'Скрыть ▲' : 'Сменить ✕') + '</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      ) : '';

      var pickerDisplay = showPicker ? 'block' : 'none';

      var customerLabel = taskCustomer || 'Заказчик';
      var quickFiltersHtml = '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px;align-items:center">' +
        '<button type="button" class="btn btn-sm ' + (filterMode !== 'all' ? 'btn-primary' : 'btn-ghost') + '" onclick="setCardContractFilterMode(\'customer\')" style="padding:2px 8px;font-size:.72rem">✓ Только ' + escHtml(customerLabel) + ' (' + customerContractsCount + ')</button>' +
        '<button type="button" class="btn btn-sm ' + (filterMode === 'all' ? 'btn-primary' : 'btn-ghost') + '" onclick="setCardContractFilterMode(\'all\')" style="padding:2px 8px;font-size:.72rem">Все заказчики (' + allContracts.length + ')</button>' +
        '<div style="width:1px;height:14px;background:#cbd5e1;margin:0 2px"></div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="filterCardContractsList(\'0526\')" style="padding:1px 6px;font-size:.72rem;background:#fef3c7;color:#92400e;border-color:#fde68a">0526 (Май 26)</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="filterCardContractsList(\'0326\')" style="padding:1px 6px;font-size:.72rem;background:#f1f5f9;color:#334155;border-color:#cbd5e1">0326 (Март 26)</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="filterCardContractsList(\'0126\')" style="padding:1px 6px;font-size:.72rem;background:#f1f5f9;color:#334155;border-color:#cbd5e1">0126</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="filterCardContractsList(\'0925\')" style="padding:1px 6px;font-size:.72rem;background:#f1f5f9;color:#334155;border-color:#cbd5e1">0925</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="filterCardContractsList(\'0725\')" style="padding:1px 6px;font-size:.72rem;background:#f1f5f9;color:#334155;border-color:#cbd5e1">0725</button>' +
      '</div>';

      var contractsItemsHtml = sortedContracts.slice(0, 100).map(function(c) {
        var isThisSel = String(curContractId) === String(c.id);
        var cleanN = cleanContractNumber(c.contract_number);
        var searchHaystack = ((c.internal_number || '') + ' ' + cleanN + ' ' + (c.customer_name || '') + ' ' + (c.contract_type_summary || '') + ' ' + (c.our_entity_name || '')).toLowerCase();
        return '<div class="card-contract-picker-item" data-search="' + escHtml(searchHaystack) + '" onclick="selectCardContract(' + c.id + ')" style="padding:6px 8px;border-radius:6px;cursor:pointer;border-bottom:1px solid #f1f5f9;background:' + (isThisSel ? '#ecfdf5' : '#fff') + ';transition:background .15s" onmouseover="if(!' + isThisSel + ')this.style.background=\'#f8fafc\'" onmouseout="if(!' + isThisSel + ')this.style.background=\'#fff\'">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              (c.internal_number ? '<span class="badge b-orange" style="font-size:.72rem;font-family:monospace;padding:1px 5px">Вн. ' + escHtml(c.internal_number) + '</span>' : '') +
              (cleanN ? '<span class="badge b-gray" style="font-size:.72rem;padding:1px 5px">№ ' + escHtml(cleanN) + '</span>' : '') +
              (c.contract_type_summary ? '<span style="font-size:.72rem;color:var(--text-2);max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(c.contract_type_summary) + '</span>' : '') +
            '</div>' +
            (isThisSel ? '<span style="color:var(--green);font-size:.75rem;font-weight:700">✓ Выбран</span>' : '') +
          '</div>' +
          '<div style="font-size:.78rem;font-weight:600;color:var(--text);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(c.customer_name || '') + '">' +
            '🏛️ ' + escHtml(c.customer_name || 'Не указан') +
          '</div>' +
        '</div>';
      }).join('');

      var pickerHtml = '<div id="card_contract_picker_box" style="display:' + pickerDisplay + ';border:1.5px solid var(--orange);border-radius:8px;padding:8px;background:#fff;margin-top:4px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
          '<span style="font-size:.78rem;font-weight:700;color:var(--text)">Выбор генерального контракта:</span>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="selectCardContract(\'\')" style="font-size:.72rem;color:var(--red);padding:1px 6px">✕ Отвязать от договора</button>' +
        '</div>' +
        '<input type="text" id="card_contract_search_inp" placeholder="🔍 Поиск по номеру договора, заказчику или региону..." oninput="filterCardContractsList(this.value)" style="width:100%;padding:5px 8px;font-size:.82rem;border:1px solid var(--border);border-radius:6px;margin-bottom:6px">' +
        quickFiltersHtml +
        '<div id="card_contract_items_list" style="max-height:220px;overflow-y:auto;border:1px solid #e2e8f0;border-radius:6px;background:#fff">' +
          contractsItemsHtml +
        '</div>' +
      '</div>';

      inp = '<div style="width:100%">' +
        '<select name="contract_id" data-key="contract_id" id="card_contract_select" style="display:none">' + contractOpts + '</select>' +
        selectedContractCard +
        agreementSelectorHtml +
        pickerHtml +
      '</div>';
    }
    else if (key === 'status') {
      inp = '<div style="display:flex;align-items:center;gap:8px">' +
        stBadge(val) +
        '<span class="t3" style="font-size:.72rem">🔒 Управляется регламентом шагов</span>' +
      '</div>';
    }
    else if (key === 'stage') {
      var stageNamesRu = { request: '1. Заявка', survey: '2. Обследование', install: '3. Монтаж', control: '4. Контроль', acceptance: '5. Приёмка', payment: '6. Оплата' };
      inp = '<div style="display:flex;align-items:center;gap:8px">' +
        '<span class="badge b-blue" style="font-size:.76rem">' + (stageNamesRu[val] || val || '—') + '</span>' +
        '<span class="t3" style="font-size:.72rem">🔒 Синхронизируется автоматически</span>' +
      '</div>';
    }
    else if (key === 'stageNum') {
      inp = '<div style="display:flex;align-items:center;gap:8px">' +
        idStageBadge(val) +
        '<span class="t3" style="font-size:.72rem">🔒 Переход кнопкой «Шаг» выше</span>' +
      '</div>';
    }
    else if (key === 'priority') inp = '<select name="'+key+'" data-key="'+key+'">'+prioOpts+'</select>';
    else if (key === 'assignee' && ['admin', 'director', 'manager'].includes(String(S.user ? S.user.role : '').toLowerCase())) inp = '<select name="'+key+'" data-key="'+key+'">' + assigneeOpts + '</select>';
    else if (key === 'controller' && ['admin', 'director', 'manager', 'to_engineer'].includes(String(S.user ? S.user.role : '').toLowerCase())) {
      inp = '<select name="'+key+'" data-key="'+key+'" style="width:100%">' + controllerOpts + '</select>';
    }
    else if (key === 'contractor' && ['admin', 'director', 'manager'].includes(String(S.user ? S.user.role : '').toLowerCase())) {
      var curContrName = String(val || '').trim();
      var contrObj = (S.contractors || []).find(function(c){ return c.name_short === curContrName; });

      var contrCard = curContrName ? (
        '<div style="width:100%;background:#f8fafc;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;margin-bottom:4px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
            '<div>' +
              '<div style="font-weight:700;font-size:.85rem;color:var(--text)">🏢 ' + escHtml(curContrName) + '</div>' +
              (contrObj && contrObj.inn ? '<div style="font-size:.74rem;color:var(--text-3)">ИНН: ' + escHtml(contrObj.inn) + '</div>' : '') +
            '</div>' +
            '<div style="display:flex;gap:4px;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="openContractorPicker(\'' + eid + '\')" style="font-size:.74rem;padding:2px 7px" title="Выбрать другого подрядчика">🔍 Сменить</button>' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="openSubcontractModal(\'' + eid + '\')" style="font-size:.74rem;padding:2px 7px;color:var(--primary);font-weight:600" title="Редактировать условия договора, монтажников и дедлайн">✏️ Условия и монтажники</button>' +
              (curStageNum === 0 ? ('<button type="button" class="btn btn-sm btn-primary" onclick="window._takeTaskToStage(\'' + eid + '\', 1)" style="font-size:.74rem;padding:2px 8px;background:#16a34a;border-color:#16a34a;font-weight:700" title="Перевести заявку на Этап 1 (В монтаже)">👷 В монтаж →</button>') : '') +
            '</div>' +
          '</div>' +
        '</div>'
      ) : (
        '<div style="display:flex;align-items:center;justify-content:space-between;width:100%;padding:4px 0">' +
          '<span class="t3" style="font-size:.84rem">— Не назначен —</span>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="openContractorPicker(\'' + eid + '\')" style="color:var(--orange-dark);font-weight:600;font-size:.78rem;padding:2px 8px">' +
            '+ Назначить подрядчика' +
          '</button>' +
        '</div>'
      );

      inp = '<input type="hidden" name="contractor" data-key="contractor" value="' + escHtml(curContrName) + '">' + contrCard;
    }
    else if (key === 'customer' && ['admin', 'director', 'manager', 'to_engineer'].includes(String(S.user ? S.user.role : '').toLowerCase())) {
      var custOptsList = [];
      (S.contractors || []).filter(function(c){ return c.type === 'customer'; }).forEach(function(c){
        if (!custOptsList.includes(c.name_short)) custOptsList.push(c.name_short);
      });
      (S.contracts || []).forEach(function(c){
        if (c.customer_name && !custOptsList.includes(c.customer_name)) custOptsList.push(c.customer_name);
      });
      if (!custOptsList.length) custOptsList.push('Заказчик');
      if (val && !custOptsList.includes(val)) custOptsList.unshift(val);

      var custDatalistOptions = custOptsList.map(function(opt) {
        return '<option value="' + escHtml(opt) + '">';
      }).join('');
      inp = '<div style="position:relative;width:100%">' +
        '<input type="text" list="card_customer_datalist" name="customer" data-key="customer" value="' + escHtml(val) + '" placeholder="🔍 Начните ввод заказчика..." style="width:100%;padding:5px 8px;font-size:.82rem;font-weight:600;border:1.5px solid var(--border);border-radius:6px;box-sizing:border-box" autocomplete="off">' +
        '<datalist id="card_customer_datalist">' + custDatalistOptions + '</datalist>' +
      '</div>';
    }
    else if (key === 'contact') {
      var rawContact = String(val || '');
      var phoneMatch = rawContact.match(/(?:\+7|8)[\s\-(]?\d{3}[\s\-)]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}/);
      var cleanPhone = phoneMatch ? phoneMatch[0].replace(/[^\d+]/g, '') : null;
      var emailMatch = rawContact.match(/([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9_-]+)/);
      var maxLinkMatch = rawContact.match(/(?:https?:\/\/)?(?:web\.)?max\.ru\/[^\s,;]+/i);

      var quickContactActions = '';
      if (cleanPhone || emailMatch || maxLinkMatch) {
        var callBtn = cleanPhone ? '<a href="tel:' + cleanPhone + '" class="btn btn-sm btn-ghost" style="color:var(--green);font-size:.75rem;padding:2px 8px;border:1px solid var(--border)" title="Позвонить">📞 ' + escHtml(phoneMatch[0]) + '</a>' : '';
        var waBtn = cleanPhone ? '<a href="https://wa.me/' + cleanPhone.replace('+','') + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" style="color:#16a34a;font-size:.75rem;padding:2px 8px;border:1px solid var(--border)" title="Написать в WhatsApp">💬 WhatsApp</a>' : '';
        var tgBtn = cleanPhone ? '<a href="https://t.me/+' + cleanPhone.replace('+','') + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" style="color:#0284c7;font-size:.75rem;padding:2px 8px;border:1px solid var(--border)" title="Написать в Telegram">✈️ Telegram</a>' : '';
        var maxPhone = cleanPhone ? escHtml(cleanPhone) : '';
        var maxDirect = maxLinkMatch ? escHtml(maxLinkMatch[0]) : '';
        var maxBtn = (cleanPhone || maxLinkMatch) ? '<button type="button" onclick="openMaxMessenger(\'' + maxPhone + '\',\'' + maxDirect + '\')" class="btn btn-sm btn-ghost" style="color:#2563eb;font-size:.75rem;padding:2px 8px;border:1px solid var(--border);cursor:pointer;background:transparent" title="Открыть в мессенджере МАКС (номер скопируется в буфер для поиска)">💬 МАКС</button>' : '';
        var mailBtn = emailMatch ? '<a href="mailto:' + emailMatch[0] + '" class="btn btn-sm btn-ghost" style="color:var(--blue);font-size:.75rem;padding:2px 8px;border:1px solid var(--border)" title="Отправить E-mail">✉️ ' + escHtml(emailMatch[0]) + '</a>' : '';

        quickContactActions = '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:5px">' + callBtn + waBtn + tgBtn + maxBtn + mailBtn + '</div>';
      }

      inp = '<div style="width:100%">' +
        '<textarea name="'+key+'" data-key="'+key+'" style="width:100%;font-size:.82rem;min-height:54px;transition:min-height .2s ease" rows="3" onfocus="this.style.minHeight=\'110px\'" onblur="if(this.value.length < 120) this.style.minHeight=\'54px\'">' + escHtml(rawContact) + '</textarea>' +
        quickContactActions +
      '</div>';
    }
    else if (key === 'pricePerUnit') {
      var curAmount = parseFloat(Object.prototype.hasOwnProperty.call(S.cardDraft, 'amount') ? S.cardDraft.amount : t.amount) || 0;
      var curPorts = parseFloat(Object.prototype.hasOwnProperty.call(S.cardDraft, 'inOrder') ? S.cardDraft.inOrder : (t.inOrder || t.ports || t.fact)) || 0;
      var calcPrice = (curAmount > 0 && curPorts > 0) ? Math.round(curAmount / curPorts) : 0;
      var curVal = (calcPrice > 0) ? calcPrice : ((val !== '' && val != null) ? val : '');
      var ppCalcAttr = (!fieldIsWorker && calcPrice > 0) ? (' data-prov-calc="' + escHtml('Авторасчёт: ' + curAmount.toLocaleString('ru-RU') + ' ₽ ÷ ' + curPorts + ' ед.') + '"') : '';

      inp = '<div style="display:flex;gap:4px;align-items:center;width:100%"' + ppCalcAttr + '>' +
        '<input type="number" name="pricePerUnit" data-key="pricePerUnit" value="' + String(curVal).replace(/"/g,'&quot;') + '" placeholder="0" style="flex:1">' +
        (calcPrice > 0 ? ('<span class="badge b-blue" style="font-size:.7rem;padding:2px 6px;white-space:nowrap" title="Автоматический расчет: ' + curAmount + ' ÷ ' + curPorts + ' портов">=(Сумма/План)</span>') : '') +
      '</div>';
    }
    else if (key === 'priemka' || key === 'obsledovanie' || key === 'dostup') {
      var isUrl = typeof val === 'string' && (val.startsWith('http://') || val.startsWith('https://'));
      var isPath = typeof val === 'string' && val.trim().length > 0 && !isUrl;
      var openLink = isUrl ? val : (isPath ? 'https://cloud.stockeasy.ru' : '');
      inp = '<div style="display:flex;gap:4px;align-items:center;width:100%">' +
        '<input type="text" name="' + key + '" data-key="' + key + '" id="card_field_' + key + '" value="' + String(val).replace(/"/g,'&quot;') + '" placeholder="Папка или ссылка в облаке" style="flex:1;min-width:0;font-size:.82rem">' +
        (openLink ? ('<a href="' + escHtml(openLink) + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;color:#0284c7;white-space:nowrap;border:1px solid var(--border)" title="Открыть папку в Seafile">☁️ Открыть</a>') : '') +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="window.cardOpenCloudFolderModal(\'' + escHtml(t.id) + '\', \'' + key + '\')" style="padding:2px 7px;font-size:.74rem;color:var(--primary);white-space:nowrap;border:1px solid var(--border)" title="Создать или привязать папку в cloud.stockeasy.ru">☁️ Seafile</button>' +
      '</div>';
    }
    else if (type === 'textarea') inp = '<textarea name="'+key+'" data-key="'+key+'"' + (ph ? (' placeholder="' + escHtml(ph) + '"') : '') + ' style="width:100%;font-size:.82rem;min-height:54px;transition:min-height .2s ease" onfocus="this.style.minHeight=\'110px\'" onblur="if(this.value.length < 120) this.style.minHeight=\'54px\'">'+val+'</textarea>';
    else if (type === 'checkbox') inp = '<input type="checkbox" name="'+key+'" data-key="'+key+'"'+(val ? ' checked' : '')+'>';
    else if (type === 'date') {
      var dVal = val ? String(val).slice(0, 10) : '';
      inp = '<input type="date" name="'+key+'" data-key="'+key+'" value="'+dVal+'" style="width:100%">';
    }
    else inp = '<input type="'+(type||'text')+'" name="'+key+'" data-key="'+key+'"' + (ph ? (' placeholder="' + escHtml(ph) + '"') : '') + ' value="'+String(val).replace(/"/g,'&quot;')+'">';
    var dirtyMark = isDirty ? ' <span class="badge b-orange" style="font-size:10px;padding:1px 5px">изменено</span>' : '';
    if (compact) {
      return '<div class="field-compact">' +
        '<div class="field-lbl">' + lbl + hintHtml + dirtyMark + '</div>' +
        '<div class="field-val"' + provAttr + '>' + inp + '</div>' +
      '</div>';
    }
    return '<div class="field-row"><div class="field-lbl">'+lbl+hintHtml+dirtyMark+'</div><div class="field-val"' + provAttr + '>'+inp+'</div></div>';
  }

  // История изменений
  var hist = ((t.history || t._history || [])).slice().reverse();
  var histHtml = hist.length ? hist.map(function(h){
    var authorHtml = h.author ? ' <span class="badge b-gray" style="font-size:10px;padding:1px 5px;margin-left:5px">' + h.author + '</span>' : '';
    return '<div class="hist-item" style="padding:6px 0;border-bottom:1px solid var(--border)">' + (h.date || '—') + authorHtml + '<br><span class="t3">' + (h.field || 'Поле') + ':</span> <span style="text-decoration:line-through;color:var(--red);opacity:0.8">' + (h.old||'—') + '</span> &rarr; <b style="color:var(--text)">' + (h.new||'—') + '</b></div>';
  }).join('') : '<div class="t3" style="font-size:.78rem;padding:.5rem 0">Изменений не было</div>';
  // Карта — Leaflet + Nominatim с умным геокодированием
  var mapRegion = (t.region||'').trim();
  var mapAddress = (t.address||'').trim();
  var mapFullAddr = (mapRegion ? mapRegion + ', ' : '') + mapAddress;

  // Очищаем адрес: убираем сокращения типа "с.", "ул.", "пгт" для лучшего поиска
  function cleanAddr(s) {
    return s
      .replace(/\bс\.\s*/g,'').replace(/\bпгт\.?\s*/g,'').replace(/\bул\.\s*/g,'')
      .replace(/\bд\.\s*/g,'').replace(/\bпр-кт\s*/g,'').replace(/\bпр\.\s*/g,'')
      .replace(/\bпер\.\s*/g,'').replace(/\bпос\.\s*/g,'')
      .trim();
  }

  // Строим умные варианты запросов по очереди (от точного к широкому)
  var addrParts = mapAddress.split(',').map(function(s){ return s.trim(); }).filter(Boolean);
  var lastParts = addrParts.slice(-3).join(', ');   // последние 3 части (улица, номер)
  var cityParts = addrParts.slice(-2).join(', ');   // последние 2 части

  var mapQueries = [
    // 1. Самый точный поиск: Страна + Регион + Полный адрес
    'Россия, ' + mapRegion + ', ' + cleanAddr(mapAddress),

    // 2. Если полный адрес сложный, ищем: Страна + Регион + Улица/Дом
    'Россия, ' + mapRegion + ', ' + cleanAddr(lastParts),

    // 3. Запасной вариант (если в Excel регион написан с ошибкой): просто адрес
    'Россия, ' + cleanAddr(mapAddress),

    // 4. Крайний случай: если ничего не нашли, просто ткнуть в центр региона
    'Россия, ' + mapRegion
  ].filter(function(q, i, arr){ return arr.indexOf(q) === i; });

  var mapId = 'leafmap' + Date.now();
  var dgisUrl  = 'https://2gis.ru/search/' + encodeURIComponent('Россия, ' + mapFullAddr);
  var yandexUrl = 'https://yandex.ru/maps/?rtext=~' + encodeURIComponent('Россия, ' + mapFullAddr) + '&rtt=auto';

  // Кнопки карт — показываются ВСЕГДА под картой
  var mapNavBtns = '<div style="display:flex;gap:.5rem;margin-top:.6rem;flex-wrap:wrap">' +
    '<a href="' + dgisUrl + '" target="_blank" class="btn btn-sm" style="background:#3069b0;gap:5px;color:#fff">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="white"><circle cx="12" cy="10" r="4"/><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="white"/></svg>' +
      '2ГИС' +
    '</a>' +
    '<a href="' + yandexUrl + '" target="_blank" class="btn btn-sm" style="background:#fc3f1d;gap:5px;color:#fff;font-weight:700" title="Построить маршрут на Яндекс.Картах (Навигатор)">' +
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="white"><circle cx="12" cy="10" r="4"/><path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" fill="white"/></svg>' +
      'Маршрут (Яндекс.Карты)' +
    '</a>' +
  '</div>';

  var mapHtml = '<div id="'+mapId+'" style="height:260px;border-radius:var(--radius);overflow:hidden;background:#f0f0f0;display:flex;align-items:center;justify-content:center;color:#888;font-size:.82rem">Загрузка карты…</div>' +
    mapNavBtns;

  setTimeout(function(){
    var el = document.getElementById(mapId);
    if (!el) return;

    function tryGeocode(queries, cb) {
      if (!queries.length) { cb(null); return; }
      var url = 'https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=ru&accept-language=ru&q=' + encodeURIComponent(queries[0]);
      fetch(url)
        .then(function(r){ return r.json(); })
        .then(function(d){
          if (d && d[0]) cb(d[0], queries[0]);
          else tryGeocode(queries.slice(1), cb);
        })
        .catch(function(){ tryGeocode(queries.slice(1), cb); });
    }

    function renderLeaflet() {
      if (t.geoLat && t.geoLon) {
        var lat = parseFloat(t.geoLat), lng = parseFloat(t.geoLon);
        el.innerHTML = '';
        var map = L.map(el).setView([lat, lng], 16);
        window._activeLeafletMap = map;
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OSM' }).addTo(map);
        L.marker([lat, lng]).addTo(map).bindPopup(t.cleanAddress || t.address).openPopup();
        return;
      }
      tryGeocode(mapQueries, function(result, matchedQuery) {
        if (!result) {
          // Геокодирование не удалось — показываем заглушку, кнопки уже есть под картой
          el.style.background = '#f8f8f8';
          el.innerHTML = '<div style="text-align:center;padding:1.5rem 1rem">' +
            '<div style="font-size:1.6rem;margin-bottom:.5rem">🗺️</div>' +
            '<div style="color:#555;font-size:.82rem;margin-bottom:.3rem">Адрес не найден на карте</div>' +
            '<div style="color:#aaa;font-size:.72rem">Воспользуйтесь кнопками ниже для&nbsp;просмотра</div>' +
          '</div>';
          return;
        }
        var lat = parseFloat(result.lat), lng = parseFloat(result.lon);
        // Если нашли только регион (широкий результат) — используем зум поменьше
        var isApprox = result.type === 'administrative' || result.type === 'state' || result.class === 'boundary';
        var zoom = isApprox ? 11 : 15;
        el.innerHTML = '';
        el.style.display = 'block';
        var map = L.map(el).setView([lat, lng], zoom);
        window._activeLeafletMap = map;
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
          attribution: '© <a href="https://osm.org/copyright">OSM</a>',
          maxZoom: 19
        }).addTo(map);
        var popup = isApprox
          ? '<div style="font-size:.78rem;color:#888">⚠️ Приблизительно<br>' + mapAddress + '</div>'
          : mapAddress;
        L.marker([lat, lng]).addTo(map).bindPopup(popup).openPopup();
      });
    }

    if (window.L) { renderLeaflet(); }
    else {
      var css = document.createElement('link'); css.rel='stylesheet'; css.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
      var s = document.createElement('script'); s.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      s.onload = renderLeaflet; document.head.appendChild(s);
    }
  }, 150);

  setTimeout(function(){
    loadCardSubcontracts(t.id);
    loadCardDocuments(t.id);
  }, 50);

  var eid = t.id.replace(/'/g, "\\'");
  var stageLabel = {request:'\u0417\u0430\u044f\u0432\u043a\u0430',survey:'\u041e\u0431\u0441\u043b\u0435\u0434\u043e\u0432\u0430\u043d\u0438\u0435',install:'\u041c\u043e\u043d\u0442\u0430\u0436',control:'\u041a\u043e\u043d\u0442\u0440\u043e\u043b\u044c',acceptance:'\u041f\u0440\u0438\u0451\u043c\u043a\u0430',payment:'\u041e\u043f\u043b\u0430\u0442\u0430'};
  var stageOpts = ['request','survey','install','control','acceptance','payment'].map(function(v){
    var curStage = Object.prototype.hasOwnProperty.call(S.cardDraft,'stage') ? S.cardDraft.stage : t.stage;
    return '<option value="'+v+'"'+(curStage===v?' selected':'')+'>'+stageLabel[v]+'</option>';
  }).join('');
  var docBtns =
    '<button class="btn btn-sm btn-ghost" onclick="window.print()" title="Распечатать карточку объекта / сохранить в PDF">🖨️ Печать</button>';

  var curStageNum = Number(t.stageNum != null ? t.stageNum : 0);
  if (curStageNum < 0) curStageNum = 0;
  if (curStageNum > 9) curStageNum = 9;
  var isLocked = ['accepted', 'billing', 'paid', 'archived'].includes((t.macroStatus || '').toLowerCase()) || t.status === 'cancelled' || curStageNum >= 8;

  var cancelBtn = '';
  if (t.status === 'cancelled') {
    cancelBtn = '<span class="badge b-red" style="padding:6px 12px;font-weight:700">🚫 Заявка отменена' + (t.overdueReason ? ': ' + escHtml(t.overdueReason) : '') + '</span>';
  } else if (!isLocked && cardMobCan('task_cancel')) {
    cancelBtn = '<button class="btn btn-sm btn-ghost" style="color:var(--red);border-color:rgba(239,68,68,0.3)" onclick="cancelTaskPrompt(\'' + eid + '\')" title="Отменить заявку с указанием причины">🚫 Отменить заявку</button>';
  }

  var isManagerOrAdmin = S.user && ['admin', 'director', 'manager', 'to_engineer'].includes(String(S.user.role||'').toLowerCase());
  var isWorker = S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  if (typeof document !== 'undefined' && document.body) {
    document.body.classList.toggle('mob-role-worker', Boolean(isWorker));
  }

  var macroStatusHtml = isManagerOrAdmin
    ? '<div style="display:flex;align-items:center;gap:6px">' +
        '<select onchange="changeTaskMacroStatus(\'' + eid + '\', this.value)" style="background:#ffffff;color:#0f172a;font-weight:600;font-size:.82rem;padding:5px 10px;border:1.5px solid #cbd5e1;border-radius:6px;cursor:pointer;outline:none;box-shadow:0 1px 2px rgba(0,0,0,0.05)">' +
          Object.keys(MACRO_STATUSES).map(function(k){
            var curMs = (t.macroStatus || 'new').toLowerCase();
            if (curMs === 'assigned' && !t.contractor && !t.assignee) curMs = 'in_progress';
            return '<option value="' + k + '"' + (curMs === k ? ' selected' : '') + ' style="color:#0f172a;background:#ffffff">' + MACRO_STATUSES[k].icon + ' ' + MACRO_STATUSES[k].name + '</option>';
          }).join('') +
        '</select>' +
      '</div>'
    : '<div style="display:flex;align-items:center;gap:6px">' +
        macroStatusBadge((t.macroStatus === 'assigned' && !t.contractor && !t.assignee) ? 'in_progress' : (t.macroStatus || 'new')) +
      '</div>';

  var dateZayavkiStr = t.dateZayavki ? t.dateZayavki.slice(0, 10).split('-').reverse().join('.') : '—';
  var datePpStr = t.currentDate
    ? (String(t.currentDate).slice(0, 10).includes('-') ? String(t.currentDate).slice(0, 10).split('-').reverse().join('.') : String(t.currentDate).slice(0, 10))
    : ((t.rawData && (t.rawData['текущая дата'] || t.rawData['текущяя дата'] || t.rawData['дата с пп'] || t.rawData['дата_внесения'])) || '—');
  var curDeadlineVal = Object.prototype.hasOwnProperty.call(S.cardDraft, 'deadline') ? S.cardDraft.deadline : t.deadline;
  var deadlineStr = curDeadlineVal ? String(curDeadlineVal).slice(0, 10).split('-').reverse().join('.') : '—';

  var overdueBadge = '';
  if (curDeadlineVal) {
    var dl = new Date(curDeadlineVal);
    var now = new Date();
    var isDone = ['accepted', 'billing', 'paid', 'archived', 'done'].includes((t.macroStatus || t.status || '').toLowerCase());
    if (!isDone && dl < now) {
      var diffDays = Math.max(1, Math.floor((now - dl) / (1000 * 60 * 60 * 24)));
      overdueBadge = ' <span class="badge b-red" style="padding:1px 5px;font-size:.68rem;font-weight:700" title="Просрочено на ' + diffDays + ' дн.">⚠️ +' + diffDays + ' дн.</span>';
    }
  }

  var edoNumVal = t.edoNumber || (t.rawData && (t.rawData['№ документа в эдо'] || t.rawData['№ в эдо'] || t.rawData['номер в эдо'] || t.rawData['эдо'])) || '';
  var edoBadge = edoNumVal
    ? '<span class="badge b-blue" style="font-size:.82rem;font-weight:700;padding:2px 8px;letter-spacing:0.3px;cursor:pointer" onclick="if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(\'' + escHtml(edoNumVal) + '\');}if(window.showToast)showToast(\'Номер ЭДО скопирован: ' + escHtml(edoNumVal) + '\')" title="Номер документа в ЭДО Заказчика (кликните, чтобы скопировать)">ЭДО: ' + escHtml(edoNumVal) + '</span>'
    : '<span class="badge b-gray" style="font-size:.74rem;padding:2px 6px;color:var(--text-3)" title="Номер документа в ЭДО не указан">ЭДО: —</span>';

  var datesBlock = '<div class="card-sticky-dates" title="Ключевые даты заявки: поступление, ПП и дедлайн">' +
    '<div title="Дата поступления заявки от Заказчика"><span style="color:var(--text-3);font-size:.7rem">Заявка:</span> <b>' + dateZayavkiStr + '</b></div>' +
    '<div style="color:var(--border)">|</div>' +
    '<div title="Дата планового подтверждения (ПП) / дата внесения из реестра"><span style="color:var(--text-3);font-size:.7rem">ПП:</span> <b style="color:var(--blue)">' + datePpStr + '</b></div>' +
    '<div style="color:var(--border)">|</div>' +
    '<div title="Плановый срок завершения (дедлайн)"><span style="color:var(--text-3);font-size:.7rem">Дедлайн:</span> <b>' + deadlineStr + '</b>' + overdueBadge + '</div>' +
  '</div>';

  var hdr = '<div class="card-hdr" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.4rem">' +
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<button class="btn btn-sm btn-ghost" onclick="returnFromCard()" title="Вернуться назад к списку" style="font-weight:600;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">← ' + (S._cardOriginPage === 'kanban' ? 'Канбан' : 'Заявки') + '</button>' +
      '<h1 style="margin:0;font-size:1.2rem;display:inline-block;white-space:nowrap">' + t.id + '</h1>' +
      edoBadge +
      macroStatusHtml +
      '<span id="card_autosave_indicator" style="font-size:.76rem;font-weight:600;margin-left:6px"></span>' +
    '</div>' +
    '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' +
      datesBlock +
      '<div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">' +
        '<a href="https://yandex.ru/maps/?rtext=~' + encodeURIComponent('Россия, ' + mapFullAddr) + '&rtt=auto" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" title="Построить автомобильный маршрут на Яндекс.Картах" style="font-size:.78rem;font-weight:600;padding:4px 8px;color:#fc3f1d;border-color:rgba(252,63,29,0.3);display:inline-flex;align-items:center;gap:4px">' + ICONS.marches + ' Маршрут</a>' +
        '<button class="btn btn-sm btn-ghost" onclick="toggleTaskChatDrawer(\'' + eid + '\')" title="Открыть чат по заявке сбоку" style="font-size:.78rem;font-weight:600;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + ICONS.chat + ' Чат</button>' +
        (isManagerOrAdmin ? '<button class="btn btn-sm btn-ghost" style="color:var(--red);border-color:rgba(239,68,68,0.25);font-size:.78rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px" onclick="deleteTaskPrompt(\'' + eid + '\')" title="Удалить заявку из базы">' + ICONS.trash + '</button>' : '') +
        '<button class="btn btn-sm btn-ghost" onclick="window.print()" title="Распечатать карточку объекта / сохранить в PDF" style="font-size:.78rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + ICONS.printer + '</button>' +
      '</div>' +
    '</div>' +
  '</div>';

  var cancelledBanner = t.status === 'cancelled'
    ? '<div class="banner banner-warn" style="background:#fee2e2;border:1.5px solid #f87171;margin-bottom:1rem">' +
        '<div>' +
          '<div class="banner-title" style="color:#b91c1c;font-size:.95rem">🚫 Заявка отменена</div>' +
          '<div class="banner-body" style="color:#7f1d1d">Причина: <strong>' + escHtml(t.overdueReason || 'Причина не указана') + '</strong></div>' +
        '</div>' +
      '</div>'
    : '';

  var curStg = ID_STAGES[curStageNum] || ID_STAGES[0];
  var nextStepDef = curStageNum < 9 ? ID_STEPS[curStageNum] : null;

  var idStageHelp = [
    'Специалист ТО проверяет ТЗ, изучает Заказчика, выясняет ключевые моменты и передает ответственному менеджеру.',
    'Монтаж на объекте начат. Исполнители выполняют прокладку и установку оборудования.',
    'Монтаж завершён. Менеджер собирает фотоотчёт и результаты замеров для передачи в проектный отдел.',
    'Закрытие СМР. Проверка протоколов измерений портов, КЖ и чек-листа СМР для сдачи в проектный отдел.',
    'ИД в проектировании. Проектировщик подготавливает комплект исполнительной документации.',
    'Исполнительная документация готова. Отдел отправки проверяет альбом и направляет Заказчику.',
    'ИД на согласовании у Заказчика. При наличии правок вносите замечания в карточку. Приёмка блокируется открытыми замечаниями.',
    'ИД успешно согласована и принята Заказчиком. Пакет документов передан на оплату.',
    'Заявка ожидает поступления оплаты от Заказчика.',
    'Заявка успешно завершена и полностью оплачена.'
  ];

  var isDueOverdue = t.stageDue && new Date(t.stageDue) < new Date();
  var dueStr = t.stageDue ? t.stageDue.slice(0, 10).split('-').reverse().join('.') : '';

  var stepperHtml = '';
  ID_STAGES.forEach(function(stg, idx) {
    var isCurrent = (idx === curStageNum);
    var isPassed = (idx < curStageNum);
    var stepBg = isCurrent ? 'var(--orange-bg)' : (isPassed ? 'var(--green-bg)' : '#f8fafc');
    var stepBorder = isCurrent ? 'var(--orange)' : (isPassed ? 'var(--green)' : 'var(--border)');
    var stepColor = isCurrent ? 'var(--orange-dark)' : (isPassed ? 'var(--green)' : 'var(--text-3)');
    var stepFontWeight = isCurrent ? '700' : '500';

    stepperHtml += '<div class="step ' + (isCurrent ? 'active' : (isPassed ? 'done' : '')) + '" style="flex:1;min-width:110px;padding:8px 6px;border-radius:8px;border:1.5px solid ' + stepBorder + ';background:' + stepBg + ';color:' + stepColor + ';text-align:center;transition:all .15s" title="' + stg.name + ' (' + stg.role + ')">' +
      '<div style="font-size:1.1rem;margin-bottom:2px">' + stg.icon + '</div>' +
      '<div style="font-size:.75rem;font-weight:' + stepFontWeight + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + idx + '. ' + stg.name + '</div>' +
      '<div style="font-size:.65rem;opacity:.8;margin-top:1px">' + stg.role + '</div>' +
      (isCurrent ? '<div style="font-size:.65rem;color:var(--orange);font-weight:700;margin-top:2px">● ТЕКУЩИЙ</div>' : '') +
      (isPassed ? '<div style="font-size:.65rem;color:var(--green);font-weight:600;margin-top:2px">✓ Пройден</div>' : '') +
    '</div>';

    if (idx < ID_STAGES.length - 1) {
      stepperHtml += '<div style="color:var(--text-3);font-size:.9rem;user-select:none;padding:0 1px">→</div>';
    }
  });

  var canStepNow = canUserStep(S.user, t);
  var canUndoNow = canUserUndo(S.user, t);

  // ─── 1. SMART ACTION CENTER ───
  var checklistHtml = '';
  var canAdvance = true;
  var advanceBlockReason = '';

  if (curStageNum === 0) {
    var hasCont = !!(t.contractor && t.contractor.trim());
    if (hasCont) {
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Подрядчик назначен: <b>' + escHtml(t.contractor) + '</b></span></div>';
    } else {
      canAdvance = false;
      advanceBlockReason = 'Не назначен подрядчик на заявку';
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon fail">✕</span><span style="color:var(--red)">Подрядчик не назначен</span><span class="checklist-action-link" onclick="setCardTab(\'items\')">Назначить в спецификации →</span></div>';
    }
  } else if (curStageNum === 1) {
    var factVal = Number(t.fact) || 0;
    if (factVal > 0) {
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Фактический объем подтвержден: <b>' + factVal + ' ед.</b></span></div>';
    } else {
      canAdvance = false;
      advanceBlockReason = 'Укажите фактический объем выполненных работ';
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon fail">✕</span><span style="color:var(--red)">Фактический объем не указан (Факт = 0)</span><span class="checklist-action-link" onclick="setCardTab(\'finance\')">Указать факт в финансах →</span></div>';
    }
  } else if (curStageNum === 2) {
    var hasMat = !!(t.materialsLink && t.materialsLink.trim());
    if (hasMat) {
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Ссылка на материалы указана: <a href="' + escHtml(t.materialsLink) + '" target="_blank" rel="noopener noreferrer">Яндекс.Диск</a></span></div>';
    } else {
      canAdvance = false;
      advanceBlockReason = 'Загрузите фотоотчёт или укажите ссылку на Яндекс.Диск';
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon fail">✕</span><span style="color:var(--red)">Нет фотоотчёта или ссылки на Яндекс.Диск</span><span class="checklist-action-link" onclick="setCardTab(\'files\')">Загрузить во вкладке «Файлы» →</span></div>';
    }
  } else if (curStageNum === 4) {
    var hasId = !!(t.idLink && t.idLink.trim());
    if (hasId) {
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Альбом ИД прикреплен: <a href="' + escHtml(t.idLink) + '" target="_blank" rel="noopener noreferrer">Открыть альбом</a></span></div>';
    } else {
      canAdvance = false;
      advanceBlockReason = 'Прикрепите ссылку на готовую ИД';
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon fail">✕</span><span style="color:var(--red)">Ссылка на готовую ИД не указана</span><span class="checklist-action-link" onclick="setCardTab(\'files\')">Прикрепить ссылку на ИД →</span></div>';
    }
  } else if (curStageNum === 6) {
    var openRem = Number(t.openRemarksCount || 0);
    if (openRem === 0) {
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Все замечания Заказчика устранены (открытых замечаний нет)</span></div>';
    } else {
      canAdvance = false;
      advanceBlockReason = 'Устраните открытые замечания Заказчика (' + openRem + ' шт.)';
      checklistHtml += '<div class="checklist-item"><span class="checklist-icon fail">✕</span><span style="color:var(--red)">Открыто замечаний Заказчика: <b>' + openRem + ' шт.</b></span><span class="checklist-action-link" onclick="setCardTab(\'files\');setTimeout(function(){var el=document.getElementById(\'remarksBlock\');if(el)el.scrollIntoView({behavior:\'smooth\'});},50)">Устранить замечания →</span></div>';
    }
  } else {
    checklistHtml += '<div class="checklist-item"><span class="checklist-icon ok">✓</span><span>Условия этапа регламента соблюдены</span></div>';
  }

  var smartActionBox = (typeof renderStageGuideBanner === 'function') ? renderStageGuideBanner(curStageNum) : '';

  var curTab = S.cardTab || 'main';
  if ((curTab === 'finance' || curTab === 'fin') && !cardMobCan('card_tab_finance')) {
    curTab = 'main';
    S.cardTab = 'main';
  }
  var openRemCount = Number(t.openRemarksCount || 0);
  var remarksTabBadge = openRemCount > 0
    ? ' <span class="card-tab-badge badge-red">' + openRemCount + '</span>'
    : '';

  var isAccepted = (t.assignmentStatus === 'accepted' || t.assignment_status === 'accepted') ||
                   (Number(t.stage_num || t.stageNum || 0) > 0) ||
                   (t.status && !['new', 'pending', 'cancelled'].includes(t.status)) ||
                   (Boolean(t.contractor && t.contractor.trim()));

  var techLinkVal = String(t.tech_link || t.techLink || t.materials_link || t.materialsLink || '').trim();

  var compactActionBar = (function() {
    var stageObj = (typeof APP_HINTS !== 'undefined' && APP_HINTS.stages && APP_HINTS.stages[curStageNum]) || { title: curStg.name, role: curStg.role, goal: idStageHelp[curStageNum] || curStg.name };
    var idModStatus = String(t.idModerationStatus || t.id_moderation_status || 'pending').toLowerCase();
    var idActuallyAccepted = (idModStatus === 'accepted' || idModStatus === 'approved');
    var displayTitle = stageObj.title || curStg.name;
    var displayRole = stageObj.role || curStg.role;
    var displayGoal = stageObj.goal || '';
    var stageWarningBadge = '';

    if (isWorker) {
      var smrStBanner = String(t.statusSmr || t.status_smr || 'in_progress').toLowerCase();
      if (smrStBanner === 'done') {
        displayTitle = 'СМР приняты куратором';
        displayRole = 'Монтажник';
        displayGoal = 'Монтажные работы приняты. Завершите отчёт по ТМЦ и акты.';
      } else if (smrStBanner === 'review') {
        displayTitle = 'СМР сданы на проверку';
        displayRole = 'Монтажник';
        displayGoal = 'Ожидайте проверки фотоотчёта и объёмов куратором.';
      } else {
        displayTitle = 'Монтаж на объекте (СМР)';
        displayRole = 'Монтажник';
        displayGoal = 'Выполните работы, заполните КЖ и отчитайтесь по потраченным ТМЦ.';
      }
    } else if (curStageNum >= 7 && !idActuallyAccepted) {
      if (curStageNum === 7) displayTitle = 'Этап 7: К оплате';
      stageWarningBadge = '<span class="badge b-amber">⚠️ ИД не принята модерацией</span>';
    }
    var canEditTechLink = !isWorker && (
      !(typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive()) ||
      (typeof canUserEditField === 'function' && canUserEditField(S.user, 'techLink'))
    );
    var techBtn = techLinkVal
      ? ('<a href="' + escHtml(techLinkVal) + '" target="_blank" rel="noopener noreferrer" class="btn btn-xs btn-primary carousel-card" style="background:#2563eb;color:#fff;font-weight:700;font-size:.76rem;padding:3px 9px;text-decoration:none;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Открыть папку с ТЗ на Яндекс.Диске">' + ICONS.fileText + ' Диск Заказчика ↗</a>' +
         (canEditTechLink ? '<button type="button" class="btn btn-xs btn-ghost carousel-card" onclick="window.editCardTechLink(\'' + eid + '\')" style="font-size:.72rem;padding:2px 6px;border:1px solid #bfdbfe;color:#1d4ed8;background:#fff;flex-shrink:0" title="Изменить ссылку на Яндекс.Диск">' + ICONS.tool + '</button>' : ''))
      : (canEditTechLink ? '<button type="button" class="btn btn-xs btn-ghost carousel-card" onclick="window.editCardTechLink(\'' + eid + '\')" style="font-size:.74rem;padding:3px 8px;border:1px dashed #3b82f6;color:#1d4ed8;background:#eff6ff;display:inline-flex;align-items:center;gap:4px;flex-shrink:0">' + ICONS.link + ' + Диск</button>' : '');

    var entryActions = '';
    if (!isWorker) {
      if (!isAccepted) {
        entryActions = '<div style="display:inline-flex;gap:4px;align-items:center;flex-shrink:0">' +
          '<button type="button" class="btn btn-xs btn-primary carousel-card" onclick="approveTaskEntry(\'' + eid + '\')" style="background:#16a34a;border-color:#16a34a;font-weight:700;padding:3px 9px;font-size:.76rem;display:inline-flex;align-items:center;gap:4px">' + ICONS.check + ' Принять</button>' +
          '<button type="button" class="btn btn-xs btn-ghost carousel-card" onclick="openDeclineTaskModal(\'' + eid + '\')" style="color:#dc2626;border:1px solid #fca5a5;background:#fff;font-size:.74rem;padding:2px 7px;display:inline-flex;align-items:center;gap:4px">' + ICONS.cancel + ' Отклонить</button>' +
        '</div>';
      } else {
        var stageActionBtn = '';
        if (curStageNum === 3) {
          stageActionBtn = '<button type="button" class="btn btn-xs btn-primary carousel-card" onclick="window._takeTaskToStage(\'' + eid + '\', 4)" style="background:#2563eb;border-color:#2563eb;font-weight:700;padding:3px 10px;font-size:.76rem;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Принять задачу в работу проектным отделом (норматив 3 дня)">' + ICONS.fileText + ' В работу (ИД)</button>';
        } else if (curStageNum === 4) {
          stageActionBtn = '<button type="button" class="btn btn-xs btn-primary carousel-card" onclick="window._takeTaskToStage(\'' + eid + '\', 5)" style="background:#16a34a;border-color:#16a34a;font-weight:700;padding:3px 10px;font-size:.76rem;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Завершить разработку альбома ИД и передать на согласование">' + ICONS.check + ' ИД готова</button>';
        } else if (curStageNum === 2 || (curStageNum === 1 && (Number(t.fact) > 0 || (t.rawData && t.rawData.dataVyhoda)))) {
          stageActionBtn = '<button type="button" class="btn btn-xs btn-primary carousel-card" onclick="window._takeTaskToStage(\'' + eid + '\', 3)" style="background:#059669;border-color:#059669;font-weight:700;padding:3px 10px;font-size:.76rem;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Завершить СМР и перейти к закрытию и ИД">' + uiIcon('check', 'se-ic-xs') + ' Закрыть СМР</button>';
        }

        entryActions = '<div style="display:inline-flex;gap:4px;align-items:center;flex-shrink:0">' +
          stageActionBtn +
          '<button type="button" class="btn btn-xs btn-ghost carousel-card" onclick="toggleTaskEditLock()" style="padding:2px 8px;font-size:.72rem;border:1px solid ' + (S._taskEditUnlocked === false ? '#bbf7d0' : '#fca5a5') + ';background:' + (S._taskEditUnlocked === false ? '#f0fdf4' : '#fff') + ';color:' + (S._taskEditUnlocked === false ? '#15803d' : '#b91c1c') + ';font-weight:600;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="' + (S._taskEditUnlocked === false ? 'Разблокировать поля для редактирования' : 'Заблокировать поля от случайных изменений') + '">' +
            (S._taskEditUnlocked === false ? (uiIcon('tool', 'se-ic-xs') + ' Разблокировать') : (uiIcon('cancel', 'se-ic-xs') + ' Заблокировать')) +
          '</button>' +
        '</div>';
      }
    } else {
      if (curStageNum === 1 || curStageNum === 2) {
        entryActions = '<button type="button" class="btn btn-xs btn-primary carousel-card" onclick="window._takeTaskToStage(\'' + eid + '\', 3)" style="background:#059669;border-color:#059669;font-weight:700;padding:3px 10px;font-size:.76rem;display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Завершить монтаж и сдать СМР">' + uiIcon('check', 'se-ic-xs') + ' Сдать СМР куратору</button>';
      }
    }

    return '<div class="stage-guide-banner" style="margin:4px 0 6px;padding:6px 10px;background:#f8fafc;border:1.5px solid var(--border);border-radius:8px;display:flex;flex-direction:column;gap:5px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;width:100%;flex-wrap:wrap">' +
        '<div style="display:flex;align-items:center;gap:6px;min-width:0;overflow:hidden;flex-wrap:wrap">' +
          '<span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;flex-shrink:0;color:var(--orange)">' + ICONS.spark + '</span>' +
          '<span style="font-weight:700;font-size:.82rem;color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + escHtml(displayTitle) + '</span>' +
          '<span class="badge b-blue" style="font-size:.65rem;padding:1px 5px;flex-shrink:0">' + escHtml(displayRole) + '</span>' +
          stageWarningBadge +
        '</div>' +
        (displayGoal ? ('<div style="font-size:.74rem;color:var(--text-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px" title="' + escHtml(displayGoal) + '">🎯 ' + escHtml(displayGoal) + '</div>') : '') +
      '</div>' +
      '<div class="swipe-carousel-row" style="padding:2px 0 0 0;margin:0;gap:6px;width:100%">' +
        techBtn +
        (!isWorker ? '<button type="button" class="btn btn-xs btn-ghost carousel-card" onclick="showStageHelpModal(' + curStageNum + ')" style="border:1px solid var(--border);background:#fff;white-space:nowrap;padding:3px 8px;font-weight:600;font-size:.74rem;color:var(--orange-dark);display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="Подробный регламент шага"><span class="btn-svg-icon" style="margin-right:0">' + ICONS.help + '</span> Регламент</button>' : '') +
        entryActions +
      '</div>' +
    '</div>';
  })();

  var tabsNav = '<div class="card-tabs-nav swipe-carousel-row">' +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'main' ? 'active' : '') + '" data-tab="main" onclick="setCardTab(\'main\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.tasks + '</span><span>Информация</span>' +
    '</button>' +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'items' ? 'active' : '') + '" data-tab="items" onclick="setCardTab(\'items\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.worker + '</span><span>Исполнение / СМР</span>' +
    '</button>' +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'supply' ? 'active' : '') + '" data-tab="supply" onclick="setCardTab(\'supply\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.box + '</span><span>Закрытие и учет ТМЦ</span>' +
    '</button>' +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'files' ? 'active' : '') + '" data-tab="files" onclick="setCardTab(\'files\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.clip + '</span><span>Документы</span>' + remarksTabBadge +
    '</button>' +
    ((isWorker || !cardMobCan('card_tab_finance')) ? '' : '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'finance' ? 'active' : '') + '" data-tab="finance" onclick="setCardTab(\'finance\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.calc + '</span><span>Экономика</span>' +
    '</button>') +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'chat' ? 'active' : '') + '" data-tab="chat" onclick="setCardTab(\'chat\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.chat + '</span><span>Чат</span>' +
    '</button>' +
    '<button type="button" class="card-tab-btn carousel-card ' + (curTab === 'history' ? 'active' : '') + '" data-tab="history" onclick="setCardTab(\'history\')" style="padding:5px 12px;font-size:.82rem">' +
      '<span class="btn-svg-icon">' + ICONS.clock + '</span><span>История</span>' +
    '</button>' +
  '</div>';

  var rootTaskId = t.parentTaskId || t.parent_task_id || t.id;
  var splitGroup = (S.tasks || []).filter(function(x) {
    var xRoot = x.parentTaskId || x.parent_task_id || x.id;
    return String(xRoot) === String(rootTaskId);
  }).sort(function(a, b) {
    if (String(a.id) === String(rootTaskId)) return -1;
    if (String(b.id) === String(rootTaskId)) return 1;
    return (Number(a.splitPart || a.split_part || 99) - Number(b.splitPart || b.split_part || 99));
  });

  var splitGroupBarHtml = (!isWorker && splitGroup.length > 1) ? (
    '<div class="split-group-bar" id="splitGroupBar">' +
      '<span class="split-group-title">🔀 Объект разделён (' + splitGroup.length + '):</span>' +
      splitGroup.map(function(part, idx) {
        var isCur = String(part.id) === String(t.id);
        var partNum = part.splitPart || part.split_part || (idx + 1);
        var partContr = part.contractor ? (' · ' + part.contractor) : ' · Подрядчик не выбран';
        return '<button type="button" class="btn btn-xs split-group-btn ' + (isCur ? 'btn-primary' : 'btn-ghost') + ' js-split-group-open" data-task-id="' + escHtml(part.id) + '">' +
          escHtml(partNum + '. ' + part.id + partContr) +
        '</button>';
      }).join('') +
      '<button type="button" class="btn btn-xs split-group-add-btn" id="btnSplitGroupAdd" data-task-id="' + escHtml(rootTaskId) + '">+ Разделить ещё</button>' +
    '</div>'
  ) : '';

  var mobCardHeroHtml = (function() {
    var rawSt = (t.status ? String(t.status) : 'pending').toLowerCase();
    var effSt = (typeof resolveMobileTaskStatus === 'function')
      ? resolveMobileTaskStatus(t)
      : ((rawSt === 'in_progress' || rawSt === 'assigned')
          ? 'progress'
          : ((rawSt === 'pending' && !t._manualStatus && ((t.contractor && String(t.contractor).trim()) || (t.assignee && String(t.assignee).trim()))) ? 'progress' : (['pending', 'progress', 'done', 'paid', 'cancelled'].includes(rawSt) ? rawSt : 'pending')));
    var fallbackStLabels = { pending: 'Не распределено', progress: 'В работе', done: 'Готово', paid: 'Оплачен', cancelled: 'Отменен' };
    var stLbl = (typeof getMobileStatusLabel === 'function') ? getMobileStatusLabel(effSt) : (fallbackStLabels[effSt] || 'Не распределено');
    var statusPill = (isManagerOrAdmin && cardMobCan('task_status_change'))
      ? '<button type="button" class="mob-status-pill mob-st-' + effSt + ' is-interactive" onclick="if(window.openMobileStatusPopover)window.openMobileStatusPopover(this, \'' + eid + '\')" title="Сменить статус">' +
          '<span>' + escHtml(stLbl) + '</span><span class="mob-status-caret">▾</span>' +
        '</button>'
      : '<span class="mob-status-pill mob-st-' + effSt + '">' + escHtml(stLbl) + '</span>';
    var splitLinks = (!isWorker && splitGroup.length > 1)
      ? ('<div class="mob-card-hero-splits swipe-carousel-row">' +
          splitGroup.map(function(part, idx) {
            var isCur = String(part.id) === String(t.id);
            var partNum = part.splitPart || part.split_part || (idx + 1);
            return '<button type="button" class="mob-card-split-chip carousel-card' + (isCur ? ' active' : '') + '" onclick="openCard(\'' + String(part.id).replace(/'/g, "\\'") + '\')">' +
              escHtml(partNum + '. ' + part.id) +
            '</button>';
          }).join('') +
        '</div>')
      : '';
    return '<section class="mob-card-hero">' +
      '<div class="mob-task-card-head">' +
        '<div class="mob-task-id-group">' +
          '<span class="mob-task-dot st-' + effSt + '"></span>' +
          '<span class="mob-task-id-pill">№ ' + escHtml(t.id) + '</span>' +
          (edoNumVal ? '<span class="badge b-blue" style="font-size:.66rem;padding:2px 6px">ЭДО: ' + escHtml(edoNumVal) + '</span>' : '') +
        '</div>' +
        '<div class="mob-card-hero-right">' +
          statusPill +
          '<button type="button" class="mob-hero-ic-btn" onclick="openQuickRouteMapModal(\'' + eid + '\')" title="Маршрут / карта">' + ICONS.map + '</button>' +
          '<button type="button" class="mob-hero-ic-btn" onclick="exportTask(\'' + eid + '\')" title="Скачать XLSX">' + ICONS.download + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="mob-card-hero-title-row">' +
        '<div class="mob-card-hero-title">' + escHtml(t.workType || 'СКС') + (t.title && t.title !== t.address ? (' — ' + escHtml(t.title)) : '') + '</div>' +
        ((!isWorker && cardMobSecCan('object')) ? '<button type="button" class="mob-hero-edit-btn" onclick="window.openCardSectionModal(\'object\', \'' + eid + '\')" title="Редактировать объект">' + uiIcon('edit', 'se-ic-sm') + '</button>' : '') +
      '</div>' +
      '<button type="button" class="mob-card-hero-addr" onclick="openQuickRouteMapModal(\'' + eid + '\')">' +
        '<svg class="mob-task-pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>' +
        '<span>' + escHtml(t.address || 'Адрес не указан') + '</span>' +
        '<span class="mob-card-hero-dl">' + escHtml(deadlineStr) + (overdueBadge ? (' ' + uiIcon('alert', 'se-ic-xs')) : '') + '</span>' +
      '</button>' +
      splitLinks +
    '</section>';
  })();

  var mobCardSubtabBar = '<div class="mob-card-subtab-bar swipe-carousel-row">' +
    '<button type="button" class="mob-card-subtab-pill mob-hub-return-pill carousel-card" onclick="if(window.toggleMobileCardFullMode)window.toggleMobileCardFullMode(false,\'main\')">← Пульт</button>' +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + (curTab === 'main' ? ' active' : '') + '" data-card-tab="main" onclick="setCardTab(\'main\')">Обзор</button>' +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + (curTab === 'items' ? ' active' : '') + '" data-card-tab="items" onclick="setCardTab(\'items\')">СМР и спека</button>' +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + (curTab === 'supply' ? ' active' : '') + '" data-card-tab="supply" onclick="setCardTab(\'supply\')">Снабжение / ТМЦ</button>' +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + ((curTab === 'files' || curTab === 'docs') ? ' active' : '') + '" data-card-tab="files" onclick="setCardTab(\'files\')">Документы' + (openRemCount > 0 ? ' (' + openRemCount + ')' : '') + '</button>' +
    ((!isWorker && cardMobCan('card_tab_finance')) ? '<button type="button" class="mob-card-subtab-pill carousel-card' + ((curTab === 'finance' || curTab === 'fin') ? ' active' : '') + '" data-card-tab="finance" onclick="setCardTab(\'finance\')">Экономика</button>' : '') +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + (curTab === 'chat' ? ' active' : '') + '" data-card-tab="chat" onclick="setCardTab(\'chat\')">Чат</button>' +
    '<button type="button" class="mob-card-subtab-pill carousel-card' + (curTab === 'history' ? ' active' : '') + '" data-card-tab="history" onclick="setCardTab(\'history\')">История</button>' +
  '</div>';

  var stickyHeader = '<div class="card-sticky-topbar">' +
    hdr +
    splitGroupBarHtml +
    compactActionBar +
    tabsNav +
  '</div>' + mobCardHeroHtml + mobCardSubtabBar;

  var rawExtraRows = (function() {
    var knownKeys = [
      'номер заявки','номер','id','наименование','название','дата_внесения','дата внесения','дата с пп','текущая дата','текущяя дата',
      'регион','адрес','тип объекта','тип работ','тип работ ','тип',
      '№ госб','госб','№всп','№ всп','всп',
      'дата заявки','дата окончания работ','текущяя дата','текущая дата',
      'кол-во дней просрочки','дней просрочки','просрочка',
      'статус','статус ','приоритет','ид','ид ',
      'сумма договора','сумма договора ','стоимость за ед.','стоимость за ед',
      ' удаленность','удаленность','удалённость',
      'доп. расходы','доп расходы','тмц','тмц (материалы)','итого платит заказчик','итого платит сбербанк',
      'кол-во в заказе (портов)','в заказе','кол-во в заказе','факт','факт выходов',
      'обследование','доступ','приемка','приёмка','оплата','статус ид',
      'менеджер заказчика','менеджер сбера','менеджер','контрагент','контакт на объекте','контакт',
      'контактное лицо','телефон','контролер','контролёр',
      'ссылка на тех.инфо','ссылка на техинфо','тех.инфо',
      '№ документа в эдо','№ в эдо','номер в эдо','эдо',
      '№ счета / сумма','№ счёта / сумма','счет','счёт',
      'в эдо','внутренний комментарий','комментарий','комментарий из excel',
      'дата распределения','дата выхода','срок ид','стадия ид',
      'материалы','исходники','альбом'
    ];
    var raw = t.rawData || {};
    var extra = Object.keys(raw).filter(function(k) {
      return knownKeys.indexOf(k.toLowerCase().trim()) === -1 && raw[k] !== '' && raw[k] != null;
    }).map(function(k) {
      return [k, raw[k]];
    });
    if (!extra.length) return '';
    function fmtRaw(v) {
      var s = String(v);
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0,10).split('-').reverse().join('.');
      if (/^\d{2}\.\d{2}\.\d{4}/.test(s)) return s.slice(0,10);
      if (/^https?:\/\//i.test(s)) return '<a href="'+s+'" target="_blank" rel="noopener noreferrer">🔗 Открыть</a>';
      var n = parseFloat(s.replace(/\s/g,'').replace(',','.'));
      if (!isNaN(n) && s.replace(/[\d\s.,]/g,'') === '') return n.toLocaleString('ru-RU');
      return s;
    }
    var rows = extra.map(function(pair) {
      return '<div class="field-compact"><div class="field-lbl" style="color:var(--text-3)">'+escHtml(pair[0])+'</div>' +
        '<div class="field-val" style="font-size:.82rem">'+fmtRaw(pair[1])+'</div></div>';
    }).join('');
    return '<details style="margin-top:10px;border:1.5px solid var(--border);border-radius:6px;padding:6px 10px;background:#f8fafc">' +
      '<summary style="font-weight:600;font-size:.78rem;cursor:pointer;color:var(--text-2);user-select:none">📋 Дополнительно из Excel (' + extra.length + ' колонок)</summary>' +
      '<div style="margin-top:8px;display:grid;grid-template-columns:1fr 1fr;gap:8px">' + rows + '</div>' +
    '</details>';
  })();

  var phoneMatch = (t.contact || '').match(/(?:\+7|8)[\s\-(]?\d{3}[\s\-)]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}/);
  var cleanPhone = phoneMatch ? phoneMatch[0].replace(/[^\d+]/g, '') : null;
  var quickActionsBar = '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:.85rem">' +
    '<a href="https://yandex.ru/maps/?rtext=~' + encodeURIComponent('Россия, ' + mapFullAddr) + '&rtt=auto" target="_blank" rel="noopener noreferrer" class="quick-contact-btn nav-btn" style="background:#fff1f2;color:#be123c;border-color:#fecdd3;font-weight:700">📍 Маршрут (Яндекс.Карты)</a>' +
    '<a href="https://2gis.ru/search/' + encodeURIComponent('Россия, ' + mapFullAddr) + '" target="_blank" rel="noopener noreferrer" class="quick-contact-btn nav-btn" style="background:#f0fdfa;color:#0f766e;border-color:#99f6e4">🗺️ 2ГИС</a>' +
    (cleanPhone ? '<a href="tel:' + cleanPhone + '" class="quick-contact-btn call-btn">📞 Позвонить (' + escHtml(phoneMatch[0]) + ')</a>' : '') +
  '</div>';

  var curContract = (S.contracts || []).find(function(x){
    var cid = (t.contract_id != null ? t.contract_id : t.contractId) || curContractId;
    return String(x.id) === String(cid);
  });
  var ownCompanies = Array.isArray(S.ownCompanies) ? S.ownCompanies : [];
  var curOwnCompanyId = t.own_company_id || (curContract && curContract.own_company_id) || null;
  if (!curOwnCompanyId && curContract && curContract.our_entity_name) {
    var contractOwnCompany = ownCompanies.find(function(oc) {
      return oc.name_short === curContract.our_entity_name || oc.name_full === curContract.our_entity_name;
    });
    if (contractOwnCompany) curOwnCompanyId = contractOwnCompany.id;
  }
  var selectedOwnCompany = ownCompanies.find(function(oc){ return Number(oc.id) === Number(curOwnCompanyId); }) || null;
  var defaultOurEntity = selectedOwnCompany
    ? selectedOwnCompany.name_short
    : ((curContract && curContract.our_entity_name) || 'Не выбрано — настройте собственные юрлица');

  var ownOpts = '<option value="">' + (ownCompanies.length ? 'Выберите собственное юрлицо' : 'Настройте собственные юрлица в справочнике') + '</option>' + ownCompanies.map(function(oc) {
    var isSel = Number(curOwnCompanyId) === Number(oc.id) ? ' selected' : '';
    var taxInfo = oc.tax_system ? (' · ' + oc.tax_system) : (Number(oc.vat_rate) > 0 ? (' · НДС ' + oc.vat_rate + '%') : ' · без НДС');
    return '<option value="' + oc.id + '"' + isSel + '>' + escHtml(oc.name_short) + escHtml(taxInfo) + '</option>';
  }).join('');

  var isViewLocked = (t.assignmentStatus === 'accepted' && !S._taskEditUnlocked);

  function renderOurEntityHtml(compact) {
    if (isWorker) return '';
    var content = isViewLocked
      ? ('<div class="field-val-locked" title="Поле защищено"><span>🏢 ' + escHtml(defaultOurEntity) + '</span><span class="t3" style="font-size:.7rem;opacity:.55">🔒</span></div>')
      : ('<select class="select" aria-label="Собственное юрлицо заявки" name="own_company_id" data-key="own_company_id" id="card_own_company_select" onchange="onCardOwnCompanyChange(this.value)">' + ownOpts + '</select>');
    if (compact) {
      return '<div class="field-compact">' +
        '<div class="field-lbl">Генподрядчик («Мы»)</div>' +
        '<div class="field-val">' + content + '</div>' +
      '</div>';
    }
    return '<div class="field-row">' +
      '<div class="field-lbl">Генподрядчик (Мы)</div>' +
      '<div class="field-val" style="display:flex;align-items:center;padding:3px 0">' +
        (isViewLocked
          ? ('<span style="font-weight:700;color:var(--text);font-size:.88rem">🏢 ' + escHtml(defaultOurEntity) + '</span>')
          : ('<select class="select" aria-label="Собственное юрлицо заявки" name="own_company_id" data-key="own_company_id" id="card_own_company_select" onchange="onCardOwnCompanyChange(this.value)">' + ownOpts + '</select>')) +
      '</div>' +
    '</div>';
  }
  var ourEntityHtml = renderOurEntityHtml(false);

  var assignedContrObj = (S.contractors || []).find(function(c){ return c.name_short === String(t.contractor || '').trim(); });
  var contrCleanPhone = (assignedContrObj && assignedContrObj.phone) ? assignedContrObj.phone.replace(/[^\d+]/g, '') : '';
  function renderContrPhoneHtml(compact) {
    if (!assignedContrObj || !assignedContrObj.phone) return '';
    var content = '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<a href="tel:' + contrCleanPhone + '" style="font-weight:600;color:var(--green);font-size:.82rem">📞 ' + escHtml(assignedContrObj.phone) + '</a>' +
      '<a href="https://wa.me/' + contrCleanPhone.replace('+','') + '" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-ghost" style="padding:1px 6px;font-size:.72rem;color:#16a34a" title="Написать в WhatsApp">💬 WA</a>' +
      '<button type="button" onclick="openMaxMessenger(\'' + escHtml(contrCleanPhone) + '\')" class="btn btn-sm btn-ghost" style="padding:1px 6px;font-size:.72rem;color:#2563eb;cursor:pointer;background:transparent" title="Открыть в мессенджере МАКС">💬 МАКС</button>' +
    '</div>';
    if (compact) {
      return '<div class="field-compact" style="margin-top:4px">' +
        '<div class="field-lbl">Телефон субподрядчика</div>' +
        '<div class="field-val" style="padding-top:2px">' + content + '</div>' +
      '</div>';
    }
    return '<div class="field-row">' +
      '<div class="field-lbl">Телефон субподрядчика</div>' +
      '<div class="field-val" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + content + '</div>' +
    '</div>';
  }
  var contrPhoneHtml = renderContrPhoneHtml(false);

  var isAccepted = (t.assignmentStatus === 'accepted' || t.assignment_status === 'accepted');
  var attachmentsBlock = '<div class="card p" id="attachmentsBlock" style="border:1.5px solid var(--border);background:#fff">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem;flex-wrap:wrap;gap:8px">' +
      '<div style="display:flex;align-items:center;gap:8px">' +
        '<span style="font-size:1.15rem">📁</span>' +
        '<div>' +
          '<div class="sec-title" style="margin:0;font-size:.95rem;font-weight:700">Файлы ТЗ договора и материалы заявки</div>' +
          '<div style="font-size:.72rem;color:var(--text-3)">Документы из Генерального контракта (ТЗ, сметы) и файлы объекта</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">' +
        '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'files\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
        '<label class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;border:1px solid var(--border);cursor:pointer">📷 Фото<input type="file" multiple accept="image/*" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'photo_report\',this.files)"></label>' +
        '<label class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;border:1px solid var(--border);cursor:pointer">🗺️ Схема<input type="file" multiple accept="image/*,.pdf,.dwg" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'scheme\',this.files)"></label>' +
        '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;border:1px solid #2563eb;color:#2563eb;font-weight:700;cursor:pointer" onclick="window.openSchemeEditor(\''+t.id+'\')" title="Нарисовать схему в онлайн-редакторе">✏️ Нарисовать схему</button>' +
        '<label class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;border:1.5px solid #3b82f6;color:#1d4ed8;font-weight:700;cursor:pointer" title="Загрузить Техническое задание (ТЗ) или Смету">📑 ТЗ / Смета<input type="file" multiple accept=".pdf,.docx,.doc,.xlsx,.xls,.dwg,image/*" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'tz\',this.files)"></label>' +
        '<label class="btn btn-sm btn-ghost" style="padding:2px 7px;font-size:.74rem;border:1px solid var(--border);cursor:pointer">📋 Чек-лист<input type="file" multiple accept="image/*,.pdf,.xlsx,.xls,.docx,.flw" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'checklist\',this.files)"></label>' +
        '<label class="btn btn-sm btn-primary" style="padding:2px 8px;font-size:.74rem;cursor:pointer">+ Добавить файл<input type="file" multiple accept="*/*" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'act\',this.files)"></label>' +
      '</div>' +
    '</div>' +
    '<div id="attachmentsList" class="t3" style="min-height:50px;font-size:.82rem">Загрузка материалов...</div>' +
  '</div>';

  var customerInflowCard = '<div class="card p" style="border:1.5px solid var(--border);background:#fff">' +
    '<div class="sec-title" style="margin-bottom:.5rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
      '<span style="display:flex;align-items:center;gap:6px">💰 Параметры заказа по договору (Вход)</span>' +
      '<div style="display:flex;align-items:center;gap:6px">' +
        '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'inflow\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
        '<span class="badge b-blue" style="font-size:.72rem">Из договора / Excel</span>' +
      '</div>' +
    '</div>' +
    '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
      field('Сумма договора / заявки', 'amount', 'number', true) +
      field('Стоимость за единицу', 'pricePerUnit', 'number', true) +
      field('В заказе Заказчика (план, портов)', 'inOrder', 'number', true) +
      (isWorker ? '' : field('№ документа в ЭДО', 'edoNumber', 'text', true)) +
      field('Километраж дороги (км)', 'realDistanceKm', 'number', true) +
      field('Доплата за удаленность (₽)', 'distanceKm', 'number', true) +
    '</div>' +
    (cardMobCan('task_transition_smr') ? (
      '<div style="margin-top:10px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
        '<span style="font-size:.74rem;color:var(--text-3)">Проверили данные Заказчика и подрядчика?</span>' +
        '<button type="button" class="btn btn-sm btn-primary" onclick="window.cardTransitionToSmr(\'' + eid + '\')" style="font-size:.82rem;padding:5px 14px;font-weight:700;background:#16a34a;border-color:#16a34a">🚀 Передать в монтаж (на этап СМР) →</button>' +
      '</div>'
    ) : '') +
  '</div>';

  var mobCardMainView = (function() {
    var contractLabel = curContract ? (curContract.number || curContract.title || ('Договор #' + curContract.id)) : (t.contractNumber || 'Не привязан');
    var factDisplay = (t.fact !== null && t.fact !== undefined && t.fact !== '') ? t.fact : '—';
    var orderDisplay = (t.inOrder != null ? t.inOrder : (t.in_order != null ? t.in_order : 0));
    var smrStCur = String(t.statusSmr || t.status_smr || 'in_progress').toLowerCase();
    var smrLblCur = smrStCur === 'done' ? 'СМР приняты' : (smrStCur === 'review' ? 'На приёмке' : (smrStCur === 'issues' ? 'Доработки' : 'В работе'));
    var supView = (typeof window.getTaskSupplyView === 'function') ? window.getTaskSupplyView(t) : null;
    var supStLbl = supView
      ? (supView.status === 'delivered' ? 'Доставлено' : (supView.status === 'shipped' ? 'В пути / отгружено' : (supView.status === 'pending' ? 'Ожидает отгрузки' : 'Нет ТМЦ')))
      : 'Нет данных';
    var idDynSt = (typeof window.computeTaskDynamicIdStatus === 'function') ? window.computeTaskDynamicIdStatus(t) : { label: curStg.name, badgeClass: 'b-blue' };

    var slides = [];
    var slideLabels = [];
    // Слайд 1: Основная информация
    slides.push(
      '<div class="mob-card-slide">' +
        '<div class="mob-card-slide-hdr">' +
          '<span class="mob-card-slide-title">Основная информация</span>' +
          (cardMobSecCan('object') ? '<button type="button" class="mob-slide-action-ic" onclick="window.openCardSectionModal(\'object\', \'' + eid + '\')" title="Открыть секцию в подокне">✏️</button>' : '') +
        '</div>' +
        '<div class="mob-slide-kv">' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.contractors + ' Клиент</span><span class="mob-slide-v">' + escHtml(t.customer || 'ПАО Сбербанк') + '</span></div>' +
          (!isWorker ? '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.contracts + ' Договор</span><span class="mob-slide-v is-link">' + escHtml(contractLabel) + '</span></div>' : '') +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.box + ' Объект</span><span class="mob-slide-v">' + escHtml((t.vsp ? ('ВСП ' + t.vsp + ' · ') : '') + (t.region || '—')) + '</span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.clock + ' Сроки</span><span class="mob-slide-v">' + escHtml(dateZayavkiStr + ' → ' + deadlineStr) + overdueBadge + '</span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.tasks + ' Объём</span><span class="mob-slide-v"><b>' + escHtml(factDisplay + ' / ' + orderDisplay) + ' п.</b></span></div>' +
        '</div>' +
      '</div>'
    );
    slideLabels.push('Объект');
    // Слайд 2: Исполнение и СМР
    slides.push(
      '<div class="mob-card-slide">' +
        '<div class="mob-card-slide-hdr">' +
          '<span class="mob-card-slide-title">Исполнение и СМР</span>' +
          '<button type="button" class="mob-slide-pill-btn" onclick="setCardTab(\'items\')">Открыть →</button>' +
        '</div>' +
        '<div class="mob-slide-kv">' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.worker + ' Подрядчик</span><span class="mob-slide-v">' + escHtml(t.contractor || 'Не назначен') + '</span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.spark + ' Статус СМР</span><span class="mob-slide-v"><span class="badge b-orange">' + escHtml(smrLblCur) + '</span></span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.tasks + ' Смонтировано</span><span class="mob-slide-v"><b>' + escHtml(factDisplay + ' / ' + orderDisplay) + ' портов</b></span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.clock + ' Этап ИД</span><span class="mob-slide-v">' + escHtml((curStageNum) + '. ' + curStg.name) + '</span></div>' +
        '</div>' +
      '</div>'
    );
    slideLabels.push('СМР');
    // Слайд 3: Снабжение и ТМЦ
    slides.push(
      '<div class="mob-card-slide">' +
        '<div class="mob-card-slide-hdr">' +
          '<span class="mob-card-slide-title">Снабжение и ТМЦ</span>' +
          '<button type="button" class="mob-slide-pill-btn" onclick="setCardTab(\'supply\')">ТМЦ →</button>' +
        '</div>' +
        '<div class="mob-slide-kv">' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.box + ' Статус</span><span class="mob-slide-v"><span class="badge b-blue">' + escHtml(supStLbl) + '</span></span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.truck + ' ТК / Поставщик</span><span class="mob-slide-v">' + escHtml((supView && (supView.suppliers.length ? supView.suppliers.join(', ') : supView.carriers.join(', '))) || 'Не указаны') + '</span></div>' +
          (!isWorker ? '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.calc + ' Стоимость ТМЦ</span><span class="mob-slide-v"><b>' + escHtml(supView ? fmtMoney(supView.tmcSum) : fmtMoney(t.tmc || 0)) + '</b></span></div>' : '') +
        '</div>' +
      '</div>'
    );
    slideLabels.push('ТМЦ');
    // Слайд 4: Документы и ИД
    slides.push(
      '<div class="mob-card-slide">' +
        '<div class="mob-card-slide-hdr">' +
          '<span class="mob-card-slide-title">Документы и ИД</span>' +
          '<button type="button" class="mob-slide-pill-btn" onclick="setCardTab(\'files\')">Файлы →</button>' +
        '</div>' +
        '<div class="mob-slide-kv">' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.fileText + ' Статус ИД</span><span class="mob-slide-v"><span class="badge ' + escHtml(idDynSt.badgeClass || 'b-gray') + '">' + escHtml(idDynSt.label) + '</span></span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.alert + ' Замечания</span><span class="mob-slide-v">' + (openRemCount > 0 ? '<span class="badge b-red">' + openRemCount + ' открытых</span>' : '<span style="color:#16A34A;font-weight:600">Замечаний нет</span>') + '</span></div>' +
        '</div>' +
        '<div class="mob-slide-btns">' +
          '<button type="button" class="mob-card-btn" onclick="window.openSchemeEditor(\'' + eid + '\')">📐 Схема СКС</button>' +
          '<button type="button" class="mob-card-btn" onclick="window.openCardSectionModal(\'files\', \'' + eid + '\')">📁 Материалы</button>' +
        '</div>' +
      '</div>'
    );
    slideLabels.push('Документы');
    // Слайд 5 (только для офисных ролей с доступом к экономике): Экономика и вход
    if (!isWorker && cardMobCan('card_tab_finance')) {
      slides.push(
        '<div class="mob-card-slide">' +
          '<div class="mob-card-slide-hdr">' +
            '<span class="mob-card-slide-title">Экономика и вход</span>' +
            '<button type="button" class="mob-slide-pill-btn" onclick="setCardTab(\'finance\')">Подробнее →</button>' +
          '</div>' +
          '<div class="mob-slide-kv">' +
            '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.calc + ' Договор (Вход)</span><span class="mob-slide-v"><b>' + fmtMoney(t.amount || 0) + '</b></span></div>' +
            '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.fileText + ' № в ЭДО</span><span class="mob-slide-v">' + escHtml(edoNumVal || '—') + '</span></div>' +
            '<div class="mob-slide-kv-row"><span class="mob-slide-k">' + ICONS.truck + ' Удалённость</span><span class="mob-slide-v">' + fmtMoney(t.distanceKm || 0) + '</span></div>' +
          '</div>' +
          (cardMobSecCan('inflow') ? (
            '<div class="mob-slide-btns">' +
              '<button type="button" class="mob-card-btn is-primary" onclick="window.openCardSectionModal(\'inflow\', \'' + eid + '\')">Параметры входа</button>' +
            '</div>'
          ) : '') +
        '</div>'
      );
      slideLabels.push('Экономика');
    }

    var mainCarouselTabsHtml = '<div class="mob-sec-subtab-bar swipe-carousel-row" id="mobMainCarouselTabs">' +
      slideLabels.map(function(lbl, idx) {
        return '<button type="button" class="mob-sec-tab carousel-card' + (idx === 0 ? ' active' : '') + '" data-carousel-idx="' + idx + '" onclick="window._scrollMobCardCarousel(' + idx + ')">' + escHtml(lbl) + '</button>';
      }).join('') +
    '</div>';

    var dotsHtml = slides.map(function(_, idx) {
      return '<button type="button" class="mob-card-dot' + (idx === 0 ? ' active' : '') + '" onclick="window._scrollMobCardCarousel(' + idx + ')" aria-label="Секция ' + (idx + 1) + '"></button>';
    }).join('');

    var pmInitial = (t.assignee || '?').trim().charAt(0).toUpperCase();
    var contrInitial = (t.contractor || '?').trim().charAt(0).toUpperCase();

    var teamAccordion = '<details class="mob-card-accordion" open>' +
      '<summary>' +
        '<span class="mob-acc-left"><span class="mob-acc-ic is-green">' + ICONS.users + '</span><span><span class="mob-acc-title">Ответственные</span><span class="mob-acc-sub">ПМ и подрядчик по заявке</span></span></span>' +
        '<span class="mob-acc-chev">⌄</span>' +
      '</summary>' +
      '<div class="mob-acc-body">' +
        '<div class="mob-person-row">' +
          '<span class="mob-person-av is-blue">' + escHtml(pmInitial) + '</span>' +
          '<div class="mob-person-info"><div class="mob-person-lbl">Проект-менеджер</div><div class="mob-person-val">' + escHtml(t.assignee || 'Не назначен') + '</div></div>' +
        '</div>' +
        '<div class="mob-person-row">' +
          '<span class="mob-person-av is-orange">' + escHtml(contrInitial) + '</span>' +
          '<div class="mob-person-info"><div class="mob-person-lbl">Подрядчик СМР</div><div class="mob-person-val">' + escHtml(t.contractor || 'Не назначен') + '</div></div>' +
          ((!isWorker && cardMobCan('task_assign_contractor')) ? '<button type="button" class="mob-card-btn" onclick="openContractorPicker(\'' + eid + '\')">' + (t.contractor ? 'Сменить' : 'Назначить') + '</button>' : '') +
        '</div>' +
        (t.contact ? '<div class="mob-person-row"><div class="mob-person-info"><div class="mob-person-lbl">Контакт на объекте</div><div class="mob-person-val">' + escHtml(t.contact) + '</div></div>' + (cleanPhone ? '<a href="tel:' + cleanPhone + '" class="mob-card-btn is-green">📞 Позвонить</a>' : '') + '</div>' : '') +
        (cardMobSecCan('team') ? (
          '<div class="mob-acc-actions">' +
            '<button type="button" class="mob-card-btn" onclick="window.openCardSectionModal(\'team\', \'' + eid + '\')">Сроки и команда в подокне →</button>' +
          '</div>'
        ) : '') +
      '</div>' +
    '</details>';

    var routeAccordion = '<details class="mob-card-accordion">' +
      '<summary>' +
        '<span class="mob-acc-left"><span class="mob-acc-ic is-blue">' + ICONS.marches + '</span><span><span class="mob-acc-title">Навигатор и карта</span><span class="mob-acc-sub">' + escHtml((t.realDistanceKm ? (t.realDistanceKm + ' км · ') : '') + (t.region || 'Геолокация объекта')) + '</span></span></span>' +
        '<span class="mob-acc-chev">⌄</span>' +
      '</summary>' +
      '<div class="mob-acc-body">' +
        '<div class="mob-slide-btns">' +
          '<a href="https://yandex.ru/maps/?rtext=~' + encodeURIComponent('Россия, ' + mapFullAddr) + '&rtt=auto" target="_blank" rel="noopener noreferrer" class="mob-card-btn">📍 Яндекс.Карты</a>' +
          '<a href="https://2gis.ru/search/' + encodeURIComponent('Россия, ' + mapFullAddr) + '" target="_blank" rel="noopener noreferrer" class="mob-card-btn">🗺️ 2ГИС</a>' +
          '<button type="button" class="mob-card-btn is-primary" onclick="window.openCardSectionModal(\'map\', \'' + eid + '\')">Карта в подокне →</button>' +
        '</div>' +
      '</div>' +
    '</details>';

    var lineageAccordion = !isWorker ? (
      '<details class="mob-card-accordion">' +
        '<summary>' +
          '<span class="mob-acc-left"><span class="mob-acc-ic is-slate">' + ICONS.clock + '</span><span><span class="mob-acc-title">Происхождение и история</span><span class="mob-acc-sub">' + escHtml(t.importSource || t.sheet || 'Excel-импорт') + '</span></span></span>' +
          '<span class="mob-acc-chev">⌄</span>' +
        '</summary>' +
        '<div class="mob-acc-body">' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">Поступила:</span><span class="mob-slide-v">' + escHtml(dateZayavkiStr) + '</span></div>' +
          '<div class="mob-slide-kv-row"><span class="mob-slide-k">Дата ПП:</span><span class="mob-slide-v">' + escHtml(datePpStr) + '</span></div>' +
          '<div class="mob-acc-actions">' +
            '<button type="button" class="mob-card-btn" onclick="window.openCardSectionModal(\'lineage\', \'' + eid + '\')">Data Lineage →</button>' +
            '<button type="button" class="mob-card-btn is-primary" onclick="setCardTab(\'history\')">Журнал истории →</button>' +
          '</div>' +
        '</div>' +
      '</details>'
    ) : '';

    return '<div class="mob-card-main-view">' +
      mainCarouselTabsHtml +
      '<div class="mob-card-carousel swipe-carousel-row" onscroll="window._syncMobCardCarouselDots(this)">' + slides.join('') + '</div>' +
      '<div class="mob-card-carousel-dots" id="mobCardCarouselDots">' + dotsHtml + '</div>' +
      '<div class="mob-card-accordions">' + teamAccordion + routeAccordion + lineageAccordion + '</div>' +
    '</div>';
  })();

  var mobCardV2HubHtml = (typeof window.renderMobileCardHub === 'function')
    ? window.renderMobileCardHub(t, { isWorker: isWorker, deadlineStr: deadlineStr, overdueBadge: overdueBadge, cleanPhone: cleanPhone, curTab: curTab })
    : '';

  var paneMain = '<div id="cardTabPane-main" class="card-tab-pane" style="display:' + (curTab === 'main' ? 'block' : 'none') + '">' +
    mobCardV2HubHtml +
    mobCardMainView +
    '<div class="card-info-dashboard">' +
      '<!-- ЛЕВАЯ КОЛОНКА -->' +
      '<div style="display:flex;flex-direction:column;gap:.75rem">' +
        '<!-- 1. Объект и Генеральный контракт -->' +
        '<div class="card p">' +
          '<div class="sec-title" style="margin-bottom:.5rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
            '<span>🏛️ Объект, Договор и Стороны</span>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'object\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
              '<span class="badge b-gray" style="font-size:.72rem">Карточка объекта</span>' +
            '</div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Заказчик', 'customer', null, true) +
            renderOurEntityHtml(true) +
          '</div>' +
          (isWorker ? '' : '<div style="margin-bottom:6px">' + field('Генеральный контракт', 'contract_id', 'select', true) + '</div>') +
          '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;margin-bottom:6px">' +
            field('Регион', 'region', 'text', true) +
            field('Адрес объекта', 'address', 'text', true) +
          '</div>' +
          (!isWorker ? (
            '<details style="margin-bottom:8px;background:#f8fafc;border:1px solid var(--border);border-radius:6px;padding:6px 10px">' +
              '<summary style="cursor:pointer;font-size:.78rem;font-weight:600;color:var(--text-2);user-select:none;display:flex;align-items:center;justify-content:space-between">' +
                '<span>📋 Реквизиты объекта / отделения / филиала ▾</span>' +
                '<span style="font-size:.72rem;color:var(--text-3)">' + ((t.gosb || t.vsp || t.tipObj) ? 'ГОСБ: ' + escHtml(t.gosb||'—') + ' · ВСП: ' + escHtml(t.vsp||'—') : 'развернуть') + '</span>' +
              '</summary>' +
              '<div style="margin-top:8px">' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
                  field('№ ГОСБ', 'gosb', 'text', true) +
                  field('№ ВСП', 'vsp', 'text', true) +
                '</div>' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
                  field('Тип объекта', 'tipObj', 'text', true) +
                  field('Тип работ', 'workType', 'text', true) +
                '</div>' +
              '</div>' +
            '</details>'
          ) : '') +
          '<div>' +
            field('Контакт на объекте', 'contact', 'textarea', true) +
          '</div>' +
        '</div>' +
 
        '<!-- 2. Карта объекта -->' +
        '<div class="card p">' +
          '<div class="sec-title" style="margin-bottom:.4rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
            '<span>🗺️ Карта объекта</span>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'map\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
              '<span style="font-size:.74rem;color:var(--text-3)">Геолокация по адресу</span>' +
            '</div>' +
          '</div>' +
          mapHtml +
        '</div>' +
      '</div>' +
 
      '<!-- ПРАВАЯ КОЛОНКА -->' +
      '<div style="display:flex;flex-direction:column;gap:.75rem">' +
        '<!-- 1. Команда, Сроки и Регламент -->' +
        '<div class="card p">' +
          '<div class="sec-title" style="margin-bottom:.5rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
            '<span>👥 Команда, Сроки и Регламент</span>' +
            '<div style="display:flex;align-items:center;gap:6px">' +
              '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'team\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
              '<span class="badge b-blue" style="font-size:.72rem">Контроль процесса</span>' +
            '</div>' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Статус заявки', 'status', null, true) +
            field('Приоритет', 'priority', 'select', true) +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Проект-менеджер (ПМ)', 'assignee', 'select', true) +
            (isWorker ? '' : field('Ответственное лицо (Заказчик)', 'manager', 'text', true)) +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Дата распределения', 'distributedAt', 'date', true) +
            field('Дедлайн Заказчика (план)', 'deadline', 'date', true) +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Дата выхода', 'dataVyhoda', 'date', true) +
            field('Приёмка (фото)', 'priemka', 'text', true) +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">' +
            field('Обследование', 'obsledovanie', 'text', true) +
            field('Доступ', 'dostup', 'text', true) +
          '</div>' +
          (isWorker ? '' :
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:6px;padding-top:6px;border-top:1px dashed var(--border)">' +
              field('Внутренний комментарий', 'comment', 'textarea', true) +
              field('Комментарий Заказчика', 'excelComment', 'textarea', true) +
            '</div>' +
            rawExtraRows
          ) +
          (t.status === 'cancelled'
            ? '<div style="margin-top:8px;padding-top:6px;border-top:1px solid var(--border)"><span class="badge b-red" style="padding:4px 8px;font-weight:700">🚫 Заявка отменена' + (t.overdueReason ? ': ' + escHtml(t.overdueReason) : '') + '</span></div>'
            : ((!isLocked && cardMobCan('task_cancel'))
                ? '<div style="margin-top:8px;padding-top:6px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
                    '<span style="font-size:.74rem;color:var(--text-3)">Если работы невозможны:</span>' +
                    '<button type="button" class="btn btn-sm btn-ghost" style="color:var(--red);border-color:rgba(239,68,68,0.3);font-size:.74rem;padding:2px 7px" onclick="cancelTaskPrompt(\'' + eid + '\')" title="Отменить заявку с указанием причины">🚫 Отменить заявку</button>' +
                  '</div>'
                : '')) +
        '</div>' +
 
        '<!-- 2. Параметры заказа по договору (Вход) -->' +
        (isWorker ? '' : customerInflowCard) +
        '<!-- 3. Файлы ТЗ договора и материалы заявки (Пункты 14, 15) -->' +
        attachmentsBlock +
 
        '<!-- 4. Data Lineage -->' +
        (isWorker ? '' : '<div class="card p" style="background:#f8fafc;border:1.5px solid var(--border)">' +
          '<div class="sec-title" style="margin-bottom:.3rem;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px">' +
            '<span style="display:flex;align-items:center;gap:6px">📌 Происхождение заявки (Data Lineage)</span>' +
            '<button type="button" class="btn-open-subwin" onclick="event.stopPropagation();window.openCardSectionModal(\'lineage\',\'' + eid + '\')" title="Открыть в отдельном подокне">🗗 В подокне</button>' +
          '</div>' +
          '<div style="display:flex;flex-direction:column;gap:4px;font-size:.76rem">' +
            '<div style="display:flex;justify-content:space-between"><span>Поступила в систему:</span><b style="color:var(--blue)">' + (t.firstImportedAt ? new Date(t.firstImportedAt).toLocaleString('ru-RU') : (t.dateZayavki ? t.dateZayavki.slice(0,10).split('-').reverse().join('.') : '—')) + '</b></div>' +
            '<div style="display:flex;justify-content:space-between"><span>Исходный реестр:</span><b style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(t.importSource || t.sheet || '') + '">' + escHtml(t.importSource || t.sheet || 'Excel-импорт') + '</b></div>' +
            (t.dateZayavki ? '<div style="display:flex;justify-content:space-between"><span>Дата по Заказчику:</span><b>' + t.dateZayavki.slice(0,10).split('-').reverse().join('.') + '</b></div>' : '') +
          '</div>' +
        '</div>') +
      '</div>' +
    '</div>' +
  '</div>';

  var isItemsCollapsed = false;
  try { isItemsCollapsed = localStorage.getItem('se_collapse_itemsBlock') === '1'; } catch (e) {}

  var canEditItemsToolbar = !isLocked && S.user && (
    (typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive())
      ? cardMobCan('items_edit')
      : ['admin','director','manager','to_engineer'].includes(String(S.user.role||'').toLowerCase())
  );

  var itemsBlock = '<div class="card p' + (isItemsCollapsed ? ' card-section-collapsed' : '') + '" id="itemsBlock" data-smr-slide="items" style="margin-bottom:1rem;border:1.5px solid var(--border)">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.75rem">' +
      '<div style="display:flex;align-items:center;gap:10px">' +
        '<div class="sec-title" style="margin:0;font-size:1.05rem;display:inline-flex;align-items:center;gap:6px">' + uiIcon('box', 'se-ic-md') + '<span>Материалы и оборудование</span></div>' +
        '<span id="cardItemsCountBadge" class="badge b-gray" style="font-size:.74rem">0 позиций</span>' +
        '<button type="button" class="btn btn-sm btn-ghost card-collapse-btn" id="btnToggleItemsBlock" aria-expanded="' + (!isItemsCollapsed) + '">' + (isItemsCollapsed ? '▾ Развернуть' : '▴ Свернуть') + '</button>' +
        ((isWorker || !cardMobCan('items_edit')) ? '<span class="badge b-gray">Только просмотр</span>' : '') +
      '</div>' +
      '<div id="itemsBlockToolbar" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%">' +
        (canEditItemsToolbar
          ? ('<label class="btn btn-sm btn-ghost" style="cursor:pointer" title="Загрузить перечень материалов из Excel">' +
               uiIcon('download', 'se-ic-sm') + ' Загрузить из Excel' +
               '<input type="file" accept=".xlsx,.xls" style="display:none" onchange="uploadMaterialsExcel(this.files[0], \'' + eid + '\')">' +
             '</label>' +
             '<button class="btn btn-sm btn-ghost" onclick="window.openSberTemplateModal(\'' + eid + '\')" title="Заполнить типовой спецификацией материалов (Банкомат, РМ, Wi-Fi, ВОЛС)">' + uiIcon('bolt', 'se-ic-sm') + ' По типовику</button>' +
             '<button class="btn btn-sm btn-outline" onclick="window.duplicateLastTaskItem(\'' + eid + '\')" title="+С Копировать строку (дублировать выбранную или последнюю позицию для быстрого ввода)">+С Копировать</button>' +
             '<button class="btn btn-sm btn-primary" onclick="openAddItemModal(\'' + eid + '\')" title="Добавить строку в спецификацию">+ Добавить строку</button>' +
             '<button class="btn btn-sm btn-ghost" style="border:1.5px solid #16a34a;color:#15803d;font-weight:700" onclick="window.downloadAuthFile(\'/api/tasks/\' + encodeURIComponent(\'' + eid + '\') + \'/materials/export-excel\', \'' + eid + '_Приложение_2_Спецификация_ТМЦ.xlsx\')" title="Выгрузить спецификацию материалов в Excel с разбивкой по поставщикам (Приложение №2)">' + uiIcon('chart', 'se-ic-sm') + ' Экспорт в Excel (Прил. №2)</button>')
          : '') +
      '</div>' +
    '</div>' +
    (!isWorker ? (
      '<div id="cardItemsSummaryBar" style="display:flex;gap:18px;background:var(--bg);padding:10px 14px;border-radius:8px;border:1px solid var(--border);margin-bottom:.75rem;font-size:.82rem;flex-wrap:wrap;align-items:center">' +
        '<div>Сумма ТМЦ: <b id="cardSummaryCont" style="font-size:1.15rem;font-weight:800;color:var(--text)">0 ₽</b></div>' +
        '<div>Стоимость доставок: <b id="cardSummaryDelivery" style="font-size:1.0rem;font-weight:700;color:var(--text-2)">0 ₽</b></div>' +
        '<div style="background:#eff6ff;padding:4px 10px;border-radius:6px;border:1px solid #bfdbfe">' +
          'ИТОГО ТМЦ + доставка: <b id="cardSummaryTotalWithDelivery" style="font-size:1.15rem;font-weight:800;color:#1e40af">0 ₽</b>' +
        '</div>' +
        '<div>В т.ч. для Заказчика: <b id="cardSummaryCust" style="color:var(--text-2)">0 ₽</b></div>' +
        '<div>Маржа по ТМЦ: <b id="cardSummaryMargin" style="color:var(--green)">0 ₽</b></div>' +
      '</div>' +
      '<div id="itemsBlockBody" class="card-collapsible-body">' +
      (cardMobCan('items_edit') ? (
        '<div id="materialsGroupActionBar" style="display:none;background:#f8fafc;border:1.5px solid #cbd5e1;border-radius:8px;padding:8px 12px;margin-bottom:.75rem;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<span style="font-weight:700;font-size:.8rem;color:var(--text)">Выбрано: <span id="batchSelectedCount">0</span> поз.</span>' +
          '<label style="display:flex;align-items:center;gap:4px;font-size:.78rem">Источник: ' +
            '<select class="select" id="batchSourceSelect">' +
              '<option value="">-- Не менять --</option>' +
              '<option value="warehouse">Склад</option>' +
              '<option value="supplier">Поставщик</option>' +
            '</select>' +
          '</label>' +
          '<label style="display:flex;align-items:center;gap:4px;font-size:.78rem">Поставщик: ' +
            '<select class="select" id="batchSupplierSelect">' +
              '<option value="">-- Не менять --</option>' +
            '</select>' +
          '</label>' +
          '<input list="shipmentMethodsDL" id="batchShipmentMethod" placeholder="Способ доставки..." style="width:140px;height:28px;padding:2px 6px;font-size:.78rem;border:1px solid var(--border);border-radius:4px">' +
          '<button type="button" class="btn btn-sm btn-primary" id="batchApplyBtn">Применить</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="batchClearBtn" style="color:var(--red)">Очистить источник</button>' +
          '<button type="button" class="btn btn-sm btn-outline" id="batchCreateShipmentBtn">🚚 Сформировать отгрузку</button>' +
        '</div>'
      ) : '')
    ) : '<div id="itemsBlockBody" class="card-collapsible-body">') +
    '<div id="taskItemsList" class="t3">Загрузка позиций…</div>' +
    (!isWorker ? (
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-top:.75rem">' +
        '<div id="cardContractorOrdersBar" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;font-size:.78rem"></div>' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:100%">' +
          '<label style="font-size:.76rem;color:var(--text-3);display:flex;align-items:center;gap:4px">' +
            'Доставка: ' +
            '<select class="select" id="itemsFilterDelivery" style="padding:2px 6px;font-size:.76rem;height:26px">' +
              '<option value="">-- Способ доставки: Все --</option>' +
            '</select>' +
          '</label>' +
          '<div id="cardItemsTableFooterTotal" style="font-size:.82rem;font-weight:700;color:var(--text);background:var(--bg);padding:4px 10px;border-radius:6px;border:1px solid var(--border)">' +
            'ИТОГО: <span id="cardFooterTotalAmount" style="font-size:1.05rem;font-weight:800;color:#1e40af">0 ₽</span>' +
          '</div>' +
        '</div>' +
      '</div>'
    ) : '') +
    '</div>' +
  '</div>';

  var materialsBlockActions = isWorker
    ? ('<button type="button" class="btn btn-sm btn-ghost" id="btnWorkerDownloadSpec" title="Получить / скачать спецификацию ТМЦ от логиста (.xlsx)">📥 Получить спецификацию (.xlsx)</button>' +
       '<button type="button" class="btn btn-sm btn-ghost" id="btnWorkerEquipmentAct" title="Сформировать или просмотреть Акт смонтированного оборудования">📋 Акт смонтированного оборудования</button>')
    : ((cardMobCan('tmc_spec_manage')
        ? ('<label class="btn btn-sm btn-primary" style="cursor:pointer;font-weight:700" title="Загрузить готовую спецификацию от проектного отдела (.xlsx)">' +
             '📥 Загрузить спецификацию (.xlsx)' +
             '<input type="file" accept=".xlsx,.xls" style="display:none" onchange="window.uploadMaterialSpecExcel(this.files[0], \'' + eid + '\')">' +
           '</label>' +
           '<button class="btn btn-sm btn-outline" onclick="window.addManualMaterialPrompt(\'' + eid + '\')" title="Добавить позицию ТМЦ вручную">+ Позиция</button>' +
           '<button class="btn btn-sm btn-ghost" onclick="recalculateTaskMaterials(\'' + eid + '\')" title="Пересчитать плановые нормы по типовику и объему заявки">🔄 По типовику</button>')
        : '') +
       '<button type="button" class="btn btn-sm btn-ghost" id="btnOfficeEquipmentAct" title="Сформировать или просмотреть Акт смонтированного оборудования">📋 Акт смонтированного оборудования</button>');

  var materialsBlock = '<div class="card p" id="cardMaterialsBlock" style="margin-top:0">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.5rem">' +
      '<div class="sec-title" style="margin:0">📦 Спецификация ТМЦ объекта (сквозной учет: Спета / Склад / ИД)</div>' +
      '<div style="display:flex;gap:.4rem;align-items:center;flex-wrap:wrap">' +
        materialsBlockActions +
      '</div>' +
    '</div>' +
    '<div id="cardMaterialsContainer" class="t3">Загрузка материалов…</div>' +
  '</div>';

  var showSubcontractsBlock = cardMobCan('smr_calc_edit') || cardMobCan('smr_accept_reject') || cardMobCan('smr_field_work');
  var subcontractsBlock = !showSubcontractsBlock ? '' : ('<div class="card p" id="subcontractsBlock" data-smr-slide="subcontracts" style="margin-bottom:1rem;border:1.5px solid var(--border)">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.75rem">' +
      '<div>' +
        '<div class="sec-title" style="margin:0;font-size:1.05rem">🤝 Исходящие поручения субподрядчикам</div>' +
        '<div style="font-size:.78rem;color:var(--text-3);margin-top:2px">Назначение подрядчиков (СКС, ВОЛС, ПНР), формирование Заказ-нарядов и Писем на допуск</div>' +
      '</div>' +
      ((!isLocked && cardMobCan('smr_calc_edit')) ? '<button class="btn btn-sm btn-primary" onclick="openSubcontractWizardModal(\'' + eid + '\')">🪄 Мастер назначения субподряда</button>' : '') +
    '</div>' +
    '<div id="cardSubcontractsContainer" class="t3">Загрузка субподрядов…</div>' +
    (function() {
      var isManager = S.user && ['admin', 'director', 'manager', 'to_engineer'].includes(String(S.user.role||'').toLowerCase());
      var smrSt = t.status_smr || 'in_progress';

      if (smrSt === 'done') {
        return '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<div style="display:flex;align-items:center;gap:6px">' +
            '<span class="badge b-green" style="font-size:.84rem;padding:4px 10px;font-weight:600">✅ СМР приняты куратором</span>' +
            '<span class="t3" style="font-size:.78rem">Выплата монтажникам разрешена</span>' +
          '</div>' +
          ((isManager && cardMobCan('smr_accept_reject')) ? '<button class="btn btn-sm btn-ghost" style="color:var(--text-3);font-size:.74rem" onclick="rejectSmr(\''+eid+'\')" title="Отозвать приёмку и вернуть на проверку">↩️ Отозвать приёмку</button>' : '') +
        '</div>';
      }

      if (smrSt === 'review') {
        if (isWorker || !cardMobCan('smr_accept_reject')) {
          return '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);text-align:right">' +
            '<span class="badge b-blue" style="font-size:.84rem;padding:4px 10px">⏳ СМР сданы куратору (ожидают проверки)</span>' +
          '</div>';
        }
        return '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
          '<div>' +
            '<span class="badge b-blue" style="font-size:.8rem;padding:3px 8px;font-weight:600">Монтажник сдал СМР</span>' +
            '<span class="t3" style="font-size:.76rem;margin-left:6px">Проверьте фотоотчёт</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;max-width:100%">' +
            '<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="rejectSmr(\''+eid+'\')">↩️ На доработку</button>' +
            '<button class="btn btn-sm btn-primary" onclick="acceptSmr(\''+eid+'\')">🤝 Принять СМР (разрешить оплату)</button>' +
          '</div>' +
        '</div>';
      }

      // in_progress (монтаж идет)
      if (isWorker) {
        return cardMobCan('smr_field_work') ? (
          '<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);text-align:right">' +
            '<button class="btn btn-sm btn-primary" onclick="submitSmr(\''+eid+'\')">' + uiIcon('wrench', 'se-ic-sm') + ' Завершить СМР (сдать куратору)</button>' +
          '</div>'
        ) : '';
      }
      var inProgBtns = '';
      if (cardMobCan('smr_field_work')) {
        inProgBtns += '<button class="btn btn-sm btn-ghost" onclick="submitSmr(\''+eid+'\')" title="Отметить готовность монтажа">' + uiIcon('wrench', 'se-ic-sm') + ' Завершить СМР</button>';
      }
      if (cardMobCan('smr_accept_reject')) {
        inProgBtns += '<button class="btn btn-sm btn-primary" onclick="acceptSmr(\''+eid+'\')" title="Принять СМР сразу и разрешить оплату">' + uiIcon('handshake', 'se-ic-sm') + ' Принять СМР (разрешить оплату)</button>';
      }
      return inProgBtns ? ('<div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:flex-end;gap:6px;flex-wrap:wrap;max-width:100%">' + inProgBtns + '</div>') : '';
    })() +
  '</div>');

  var smrClosingBlock = (function() {
    var rawDate = t.smrActualEndDate || t.smr_actual_end_date || (t.rawData && t.rawData.smrActualEndDate) || '';
    var formattedDate = rawDate ? String(rawDate).slice(0, 10) : '';
    var reportedDate = t.contractorEndDate || (t.rawData && t.rawData.contractorEndDate) || '';
    var reportedDateStr = reportedDate ? String(reportedDate).slice(0, 10) : '';
    var isDateConfirmed = Boolean(t.smrDateConfirmed || (formattedDate && reportedDateStr && formattedDate === reportedDateStr));

    var reportedPorts = t.contractorFact != null ? t.contractorFact : null;
    var mountedPorts = (window._curTaskMountedPorts && window._curTaskMountedPorts[t.id] !== undefined)
      ? Number(window._curTaskMountedPorts[t.id])
      : null;
    var curFact = mountedPorts !== null ? mountedPorts : (t.fact != null && t.fact !== '' ? t.fact : null);
    var isFactConfirmed = Boolean(t.factConfirmed);

    var curStage = Number(t.stage_num !== undefined ? t.stage_num : t.stageNum) || 0;
    var stageTitle = (ID_STAGES[curStage] && ID_STAGES[curStage].name) || ('Этап ' + curStage);
    var smrSt = t.statusSmr || t.status_smr || 'in_progress';
    var workerSmrBadge = smrSt === 'done'
      ? '<span class="badge b-green" style="font-size:.75rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('checkCircle', 'se-ic-xs') + ' СМР приняты куратором</span>'
      : (smrSt === 'review'
          ? '<span class="badge b-blue" style="font-size:.75rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('hourglass', 'se-ic-xs') + ' Заявлено на приёмку</span>'
          : (smrSt === 'issues'
              ? '<span class="badge b-orange" style="font-size:.75rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('alert', 'se-ic-xs') + ' Требуются доработки</span>'
              : '<span class="badge b-orange" style="font-size:.75rem;padding:4px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('wrench', 'se-ic-xs') + ' СМР в работе</span>'));

    var officeSmrFieldsHtml = (!isWorker && cardMobCan('smr_accept_reject')) ? (
      '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(240px, 1fr));gap:12px;margin-bottom:1rem;background:var(--bg,#f8fafc);padding:10px 12px;border-radius:6px;border:1px solid var(--border)">' +
        '<div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
            '<label style="font-size:.78rem;font-weight:700;color:var(--text-2);margin:0">Фактическая дата завершения СМР:</label>' +
            (reportedDateStr ? ('<span class="badge ' + (isDateConfirmed ? 'b-green' : 'b-amber') + '" style="font-size:.7rem;padding:1px 6px">' + (isDateConfirmed ? '✓ Подтверждена' : 'Заявлена: ' + reportedDateStr.split('-').reverse().join('.')) + '</span>') : '') +
          '</div>' +
          '<input type="date" class="inp" name="smrActualEndDate" data-key="smrActualEndDate" id="cardSmrActualEndDate" value="' + escHtml(formattedDate) + '" style="padding:4px 8px;font-size:.84rem;width:100%">' +
          (reportedDateStr && !isDateConfirmed ? (
            '<div style="display:flex;gap:4px;margin-top:4px">' +
              '<button type="button" class="btn btn-xs btn-primary" onclick="window.confirmSmrDate(\'' + eid + '\', \'' + reportedDateStr + '\')" style="font-size:.7rem;padding:2px 6px">✓ Подтвердить дату</button>' +
              '<button type="button" class="btn btn-xs btn-ghost" onclick="var inp=document.getElementById(\'cardSmrActualEndDate\');if(inp){inp.focus();}" style="font-size:.7rem;padding:2px 6px">' + uiIcon('edit', 'se-ic-xs') + ' Скорректировать</button>' +
            '</div>'
          ) : '') +
        '</div>' +
        '<div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
            '<div style="display:flex;align-items:center;gap:4px">' +
              '<label style="font-size:.78rem;font-weight:700;color:var(--text-2);margin:0;display:inline-flex;align-items:center;gap:4px">' + uiIcon('portPlug', 'se-ic-sm') + ' Фактически смонтировано (портов):</label>' +
            '</div>' +
            (reportedPorts !== null && reportedPorts !== '' ? ('<span class="badge ' + (isFactConfirmed ? 'b-green' : 'b-amber') + '" style="font-size:.7rem;padding:1px 6px">' + (isFactConfirmed ? '✓ Подтверждено' : 'Заявлено: ' + reportedPorts + ' шт.') + '</span>') : '') +
          '</div>' +
          '<input type="number" class="inp" min="0" name="fact" data-key="fact" id="cardSmrFact" value="' + (curFact !== null ? curFact : '') + '" readonly title="Заполняется автоматически по отметкам «Монт.✓» в кабельном журнале" style="padding:4px 8px;font-size:.84rem;width:100%">' +
          (reportedPorts !== null && reportedPorts !== '' && !isFactConfirmed ? (
            '<div style="display:flex;gap:4px;margin-top:4px">' +
              '<button type="button" class="btn btn-xs btn-primary" onclick="window.confirmSmrFact(\'' + eid + '\', ' + reportedPorts + ')" style="font-size:.7rem;padding:2px 6px">✓ Подтвердить</button>' +
              '<button type="button" class="btn btn-xs btn-ghost" onclick="var inp=document.querySelector(\'#smrClosingBlock input[name=fact]\');if(inp){inp.focus();inp.select();}" style="font-size:.7rem;padding:2px 6px">' + uiIcon('edit', 'se-ic-xs') + ' Скорректировать</button>' +
              '<button type="button" class="btn btn-xs btn-ghost" style="color:var(--red)" onclick="window.rejectSmrFact(\'' + eid + '\')" style="font-size:.7rem;padding:2px 6px">✗ Отклонить</button>' +
            '</div>'
          ) : '') +
        '</div>' +
        '<div>' +
          '<label style="font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:4px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('clipboard', 'se-ic-sm') + ' Статус монтажных работ:</label>' +
          '<select class="inp" name="statusSmr" data-key="statusSmr" style="padding:4px 8px;font-size:.84rem;width:100%">' +
            '<option value="in_progress"' + (t.statusSmr === 'in_progress' ? ' selected' : '') + '>В процессе монтажа</option>' +
            '<option value="done"' + (t.statusSmr === 'done' || curStage >= 2 ? ' selected' : '') + '>СМР полностью завершены</option>' +
            '<option value="issues"' + (t.statusSmr === 'issues' ? ' selected' : '') + '>Есть замечания / доработки</option>' +
          '</select>' +
        '</div>' +
      '</div>'
    ) : '';

    var workerKjHintHtml = isWorker ? (
      '<div id="workerKjHintBox" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:6px;padding:8px 12px;margin-bottom:8px;font-size:.76rem;color:#1e40af;line-height:1.45">' +
        '<b>Подсказка по КЖ (основной инструмент монтажника):</b> ' +
        'отмечайте выполненные порты галочкой <b>«Монт.✓»</b> в таблице — количество смонтированных портов в п. 1 чек-листа обновится автоматически. ' +
        'Для работы с Excel сначала нажмите <b>«Выгрузить КЖ (Excel)»</b> (в файле уже будут текущие строки, длины и статусы проверки портов), заполните его и загрузите обратно через <b>«Загрузить КЖ из Excel»</b>.' +
      '</div>'
    ) : '';

    return '<div class="card p mb" id="smrClosingBlock" data-smr-slide="closing" style="border:1.5px solid var(--border);border-radius:8px;background:var(--surface,#fff);margin-bottom:1rem">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem;padding-bottom:.5rem;border-bottom:1.5px solid var(--border);flex-wrap:wrap;gap:8px">' +
        '<div>' +
          '<div class="sec-title" style="margin:0;font-size:1.05rem;display:flex;align-items:center;gap:6px">' +
            uiIcon('checkCircle', 'se-ic-md') + '<span>Закрытие СМР и сдача объекта</span>' +
          '</div>' +
          '<div style="font-size:.78rem;color:var(--text-3);margin-top:2px">' +
            'Фиксация факта монтажа, кабельный журнал (КЖ), результаты прозвонки портов и сдача в проектный отдел' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
          ((!isWorker && cardMobCan('id_moderation')) ? '<button type="button" class="btn btn-sm btn-ghost" onclick="window.openIdModerationModal(\'' + eid + '\')" style="font-weight:700;color:var(--blue);border:1px solid var(--blue)">' + uiIcon('eye', 'se-ic-sm') + ' Модерация ИД</button>' : '') +
          (isWorker
            ? workerSmrBadge
            : (curStage < 3 && cardMobCan('smr_accept_reject')
                ? '<button type="button" class="btn btn-sm btn-primary" onclick="window._takeTaskToStage(\'' + eid + '\', 3)" style="font-weight:700">' + uiIcon('checkCircle', 'se-ic-sm') + ' Перевести в «Закрытие СМР»</button>'
                : '<span class="badge b-green" style="font-size:.75rem;padding:4px 8px">✓ Этап: ' + escHtml(stageTitle) + '</span>'
              )
          ) +
        '</div>' +
      '</div>' +
      '<div id="smrChecklistContainer" style="margin-bottom:1rem"></div>' +
      officeSmrFieldsHtml +
      '<div id="portsBlock">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem;flex-wrap:wrap;gap:8px">' +
          '<div class="sec-title" style="margin:0;font-size:.95rem;display:flex;align-items:center;gap:6px">' +
            uiIcon('chart', 'se-ic-sm') + '<span>КЖ / Кабельный журнал и протокол измерений портов</span>' +
            '<span id="portsCountBadge" class="badge b-gray" style="font-size:.72rem">0 портов</span>' +
          '</div>' +
          '<div class="kj-actions-grid" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
            (cardMobCan('smr_field_work') ? (
              '<button type="button" class="btn btn-sm btn-outline" onclick="window.openCableJournalGeneratorModal(\'' + eid + '\')" title="Мастер автоматической генерации строк КЖ по шкафам и патч-панелям">' + uiIcon('bolt', 'se-ic-sm') + ' Мастер генерации КЖ</button>' +
              '<button type="button" class="btn btn-sm kj-scheme-btn" style="background:#2563eb;color:#fff;font-weight:700;--ic-accent:#FFE4D0" onclick="window.openSchemeEditor(\'' + eid + '\')" title="Графический редактор схемы СКС: нарисовать трассы, шкаф и розетки">' + uiIcon('ruler', 'se-ic-sm') + ' Схема трасс и розеток</button>' +
              '<label class="btn btn-sm btn-ghost" style="cursor:pointer" title="Загрузить заполненный кабельный журнал (Excel .xlsx) обратно в таблицу портов">' +
                uiIcon('download', 'se-ic-sm') + ' Загрузить КЖ из Excel' +
                '<input type="file" accept=".xlsx,.xls" style="display:none" onchange="uploadCableJournalExcel(this.files[0], \'' + eid + '\')">' +
              '</label>'
            ) : '') +
            (isWorker
              ? '<button type="button" class="btn btn-sm btn-ghost" onclick="window.downloadCableJournalTemplate(\'' + eid + '\')" title="Выгрузить текущий кабельный журнал и статусы проверки портов в Excel (.xlsx). Заполните файл и загрузите обратно через «Загрузить КЖ из Excel»">' + uiIcon('upload', 'se-ic-sm') + ' Выгрузить КЖ (Excel)</button>'
              : '<button type="button" class="btn btn-sm btn-ghost" onclick="window.downloadCableJournalTemplate(\'' + eid + '\')" title="Скачать эталонный Кабельный журнал по структуре KZh.xlsx">' + uiIcon('chart', 'se-ic-sm') + ' Шаблон КЖ (Excel)</button>') +
            (!isWorker ? '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #0f766e;color:#0f766e;font-weight:700" onclick="window.downloadFlukeProtocol(\'' + eid + '\')" title="Скачать официальный Протокол измерений Fluke MS2-100 для альбома ИД">' + uiIcon('bolt', 'se-ic-sm') + ' Протокол Fluke</button>' : '') +
            (cardMobCan('smr_field_work') ? '<button type="button" class="btn btn-sm btn-primary" onclick="addPortRow(\'' + eid + '\')" title="Добавить новую строку порта в таблицу КЖ вручную">+ Добавить порт</button>' : '') +
          '</div>' +
        '</div>' +
        workerKjHintHtml +
        '<div id="portsList" class="t3">Загрузка…</div>' +
      '</div>' +
    '</div>';
  })();

  var isShipmentsCollapsed = false;
  try { isShipmentsCollapsed = localStorage.getItem('se_collapse_shipmentsBlock') === '1'; } catch (e) {}

  var shipmentsBlock = '<div class="card p' + (isShipmentsCollapsed ? ' card-section-collapsed' : '') + '" id="shipmentsBlock" data-smr-slide="shipments" style="margin-bottom:1rem;border:1.5px solid var(--border)">' +
    '<div class="card-collapse-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:.75rem">' +
      '<div style="display:flex;align-items:center;gap:10px">' +
        '<div class="sec-title" style="margin:0;font-size:1.05rem;display:inline-flex;align-items:center;gap:6px">' + uiIcon('truck', 'se-ic-md') + '<span>Отгрузки материалов</span></div>' +
        '<span id="cardShipmentsCountBadge" class="badge b-gray" style="font-size:.74rem">0 отгрузок</span>' +
        '<button type="button" class="btn btn-sm btn-ghost card-collapse-btn" id="btnToggleShipmentsBlock" aria-expanded="' + (!isShipmentsCollapsed) + '">' + (isShipmentsCollapsed ? '▾ Развернуть' : '▴ Свернуть') + '</button>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:6px">' +
        (!isLocked && cardMobCan('shipments_edit') && S.user && ['admin','director','manager','to_engineer','logistics'].includes(String(S.user.role||'').toLowerCase())
          ? '<button type="button" class="btn btn-sm btn-outline" id="btnNewShipmentFromBlock" style="font-size:.78rem">+ Новая отгрузка</button>'
          : '') +
      '</div>' +
    '</div>' +
    '<div id="shipmentsListContainer" class="card-collapsible-body">' +
      '<div style="text-align:center;padding:12px;color:var(--text-3);font-size:.8rem"><div class="spin" style="margin:0 auto 6px;width:16px;height:16px"></div>Загрузка отгрузок…</div>' +
    '</div>' +
  '</div>';

  if (S._mobSlideTaskId !== String(t.id)) {
    S._mobSlideTaskId = String(t.id);
    S._mobSmrSlide = null;
    S._mobFinSlide = null;
  }

  var smrSecTabs = isWorker
    ? [
        { key: 'worker_order', label: 'Заявка' },
        { key: 'shipments', label: 'Отгрузки' },
        { key: 'closing', label: 'Сдача и КЖ' }
      ]
    : [
        { key: 'spec', label: 'Спецификация' },
        { key: 'order', label: 'Сумма заявки' },
        { key: 'tp', label: 'Доп. расходы' }
      ]
        .concat(showSubcontractsBlock ? [{ key: 'subcontracts', label: 'Поручения' }] : [])
        .concat([
          { key: 'items', label: 'Комплектация' },
          { key: 'shipments', label: 'Отгрузки' },
          { key: 'closing', label: 'Сдача и КЖ' }
        ]);
  var smrAllowedKeys = smrSecTabs.map(function(x) { return x.key; });
  var activeSmrSlide = (S._mobSmrSlide && smrAllowedKeys.indexOf(S._mobSmrSlide) !== -1)
    ? S._mobSmrSlide
    : smrSecTabs[0].key;
  S._mobSmrSlide = activeSmrSlide;

  var mobSmrSecTabsHtml = '<div class="mob-sec-subtab-bar swipe-carousel-row" id="mobSmrSecTabs">' +
    smrSecTabs.map(function(tab) {
      var act = (tab.key === activeSmrSlide) ? ' active' : '';
      return '<button type="button" class="mob-sec-tab carousel-card' + act + '" data-smr-tab="' + tab.key + '" onclick="window.setMobileSmrSlide(\'' + tab.key + '\')">' + tab.label + '</button>';
    }).join('') +
  '</div>';

  var paneItems = '<div id="cardTabPane-items" class="card-tab-pane" data-active-smr-slide="' + escHtml(activeSmrSlide) + '" style="display:' + (curTab === 'items' ? 'block' : 'none') + '">' +
    mobSmrSecTabsHtml +
    '<div id="mobWorkerOrderSummaryCard" class="mob-only-worker-smr-card" data-smr-slide="worker_order"></div>' +
    '<div id="cardSmrCalculatorBlock" style="margin-bottom:1rem"></div>' +
    (!isWorker ? subcontractsBlock : '') +
    itemsBlock +
    shipmentsBlock +
    smrClosingBlock +
  '</div>';

  var paneSupply = '<div id="cardTabPane-supply" class="card-tab-pane" style="display:' + (curTab === 'supply' ? 'block' : 'none') + '">' +
    materialsBlock +
  '</div>';

  var remarksBadge = Number(t.openRemarksCount || 0) > 0
    ? '<span class="badge b-red" style="font-size:11px;padding:2px 7px;margin-left:6px">⚠️ ' + t.openRemarksCount + ' открыто</span>'
    : '<span class="badge b-green" style="font-size:11px;padding:2px 7px;margin-left:6px">✓ Нет замечаний</span>';

  var remarksBlock = '<div class="card p" id="remarksBlock">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem">' +
      '<div class="sec-title" style="margin:0;display:flex;align-items:center">Замечания Заказчика ' + remarksBadge + '</div>' +
      '<button class="btn btn-sm btn-ghost" onclick="addRemarkPrompt(\'' + eid + '\')">+ Замечание</button>' +
    '</div>' +
    '<div id="remarksList" class="t3">Загрузка…</div>' +
  '</div>';

  var docsRegistryToolbar = isWorker
    ? ('<div class="docs-registry-toolbar" style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn btn-sm" id="btnDocWorkerViewOrder" title="Просмотреть Приложение № 2 / Заявку (только просмотр)">' + uiIcon('document', 'se-ic-sm') + ' Приложение № 2 / Заявка (Заказ)</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnDocWorkerViewSpec" title="Скачать / просмотреть спецификацию оборудования и материалов (только просмотр)">' + uiIcon('chart', 'se-ic-sm') + ' Спецификация ТМЦ (Прил. №2)</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnDocWorkerCompletionAct" title="Создать или просмотреть Акт выполненных работ">' + uiIcon('handshake', 'se-ic-sm') + ' Акт вып. работ</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnDocWorkerInvoice" title="Создать или просмотреть Счёт на оплату">💰 Счёт</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnDocWorkerTmcAct" title="Создать или просмотреть Отчет монтажника (ТМЦ)">' + uiIcon('box', 'se-ic-sm') + ' Отчет монтажника (ТМЦ)</button>' +
        '<button type="button" class="btn btn-sm" id="btnDocWorkerScheme" title="Открыть графический редактор схемы СКС: создать или просмотреть схему">' + uiIcon('ruler', 'se-ic-sm') + ' Нарисовать схему СКС</button>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="btnDocWorkerViewAccess" title="Просмотреть оформленный Допуск на объект (только просмотр)">🪪 Допуск на объект</button>' +
      '</div>')
    : ('<div class="docs-registry-toolbar" style="display:flex;gap:6px;flex-wrap:wrap">' +
        (cardMobCan('docs_generate') ? '<button type="button" class="btn btn-sm btn-primary" onclick="generateTaskDoc(\'' + eid + '\', \'order_subcontract\')" title="Сформировать Приложение № 2 (Заявка на выполнение работ) к Договору субподряда">' + uiIcon('document', 'se-ic-sm') + ' Приложение № 2 / Заявка (Заказ)</button>' : '') +
        '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #2563eb;color:#1d4ed8;font-weight:700" onclick="window.downloadAuthFile(\'/api/tasks/\' + encodeURIComponent(\'' + eid + '\') + \'/materials/export-excel\', \'' + eid + '_Приложение_2_Спецификация_ТМЦ.xlsx\')" title="Скачать спецификацию оборудования и материалов (Приложение № 2) в Excel">' + uiIcon('chart', 'se-ic-sm') + ' Спецификация ТМЦ (Прил. №2)</button>' +
        (cardMobCan('docs_generate') ? (
          '<button type="button" class="btn btn-sm btn-ghost" onclick="generateTaskDoc(\'' + eid + '\', \'completion_act\')" title="Акт выполненных работ к заказу на работы («Сдал/Принял»)">' + uiIcon('handshake', 'se-ic-sm') + ' Акт вып. работ</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="generateTaskDoc(\'' + eid + '\', \'invoice\')" title="Сформировать счёт на оплату">💰 Счёт</button>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="generateTaskDoc(\'' + eid + '\', \'tmc_act\')" title="Отчет монтажника по израсходованным материалам (Акт ТМЦ)">' + uiIcon('box', 'se-ic-sm') + ' Отчет монтажника (ТМЦ)</button>'
        ) : '') +
        '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid #16a34a;color:#15803d;font-weight:700" onclick="window.downloadAuthFile(\'/api/tasks/' + encodeURIComponent(t.id) + '/id-album.xlsx\', \'ID_Album_' + encodeURIComponent(t.id) + '.xlsx\')" title="Скачать альбом ИД в Excel (.xlsx) по ГОСТу">' + uiIcon('chart', 'se-ic-sm') + ' Альбом ИД (.xlsx)</button>' +
        (cardMobCan('id_moderation') ? '<button type="button" class="btn btn-sm btn-primary docs-btn-id-mod" onclick="window.openIdModerationModal(\'' + eid + '\')" style="background:#0f766e;font-weight:700;--ic-accent:#FFE4D0" title="Интерактивная модерация комплекта ИД (Сплит-скрин)">' + uiIcon('eye', 'se-ic-sm') + ' Модерация ИД</button>' : '') +
        (cardMobCan('smr_field_work') ? '<button type="button" class="btn btn-sm" style="background:#2563eb;color:#fff;font-weight:700;--ic-accent:#FFE4D0" onclick="window.openSchemeEditor(\'' + eid + '\')" title="Открыть графический редактор схемы СКС: нарисовать трассы кабеля, розетки и шкаф или загрузить план БТИ">' + uiIcon('ruler', 'se-ic-sm') + ' Нарисовать схему СКС</button>' : '') +
        (cardMobCan('docs_generate') ? '<button type="button" class="btn btn-sm btn-ghost" onclick="openAccessLetterModal(\'' + eid + '\')" title="Допуск на объект: Письмо на допуск, Заказ-наряд или Наряд-допуск" style="border:1px solid #fed7aa;background:#fff7ed;color:#c2410c;font-weight:700">🪪 Допуск на объект ▾</button>' : '') +
        (cardMobCan('docs_ks2_ks3') ? '<button type="button" class="btn btn-sm btn-primary" id="btnOfficeKs2Ks3" data-task-id="' + eid + '" title="Сформировать КС-2 и КС-3 в Excel (.xlsx)">' + uiIcon('chart', 'se-ic-sm') + ' КС-2 / КС-3 (.xlsx)</button>' : '') +
        (cardMobCan('docs_generate') ? '<button type="button" class="btn btn-sm btn-outline" onclick="openUploadTaskDocModal(\'' + eid + '\')" title="Учесть входящий счет, акт выполненных работ или скан от контрагента" style="font-weight:700;border:1.5px dashed var(--blue);color:var(--blue)">📎 Учесть Счет / Акт контрагента</button>' : '') +
      '</div>');

  var docsRegistryBlock = '<div class="card p mb docs-registry-card" style="border:1.5px solid var(--border)">' +
    '<div class="docs-registry-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:.75rem">' +
      '<div>' +
        '<div class="sec-title" style="margin:0;font-size:1.05rem;display:inline-flex;align-items:center;gap:6px">' + uiIcon('clipboard', 'se-ic-md') + '<span>Реестр документов по заявке</span></div>' +
        '<div class="docs-registry-sub" style="font-size:.78rem;color:var(--text-3);margin-top:2px">' +
          (isWorker
            ? 'Документы по объекту: Заявка (Прил. №2), Спецификация ТМЦ, Допуск на объект, Схема СКС, Акты, Счёт и Отчет монтажника (ТМЦ)'
            : 'Управленческий учет: Заявка (Прил. №2), Акты выполненных работ, Счета, Отчеты монтажника (ТМЦ), Допуски на объект и Альбом ИД') +
        '</div>' +
      '</div>' +
      docsRegistryToolbar +
    '</div>' +
    '<div id="cardDocumentsContainer" class="t3">Загрузка документов…</div>' +
    ((!isWorker && cardMobCan('id_submit_review'))
      ? ('<div class="docs-registry-submit-row" style="margin-top:10px;text-align:right;">' +
          (t.status_id !== 'review' && t.status_id !== 'done' ? '<button class="btn btn-sm btn-primary" onclick="submitIdReview(\''+eid+'\')">📤 Отправить ИД на проверку</button>' : '<span class="badge b-blue">ИД отправлена</span>') +
        '</div>')
      : '') +
  '</div>';

  var sharedIdBannerHtml = (t.parentTaskId || t.parent_task_id) ? (
    '<div class="split-shared-banner">' +
      '<span>🔗 <b>Общая ИД и замечания объекта:</b> Альбом ИД, чек-лист обследования и замечания Заказчика общие с основной заявкой <b>' + escHtml(rootTaskId) + '</b>.</span>' +
      (!isWorker ? ('<button type="button" class="btn btn-xs btn-outline" id="btnOpenRootIdTask" data-task-id="' + escHtml(rootTaskId) + '">Открыть осн. заявку ' + escHtml(rootTaskId) + ' →</button>') : '') +
    '</div>'
  ) : '';

  var paneFiles = '<div id="cardTabPane-files" class="card-tab-pane" style="display:' + ((curTab === 'files' || curTab === 'docs') ? 'block' : 'none') + '">' +
    sharedIdBannerHtml +
    docsRegistryBlock +
    '<div id="cardChecklistDocsBlock" class="mb"></div>' +
    remarksBlock +
    (!isWorker ? (function() {
      var isMob = (typeof window.isMobileLayoutActive === 'function') && window.isMobileLayoutActive();
      var canPortalOrder = !isMob || (typeof canUserEditField !== 'function') || canUserEditField(S.user, 'supplierOrderSigned');
      var canPortalId = !isMob || (typeof canUserEditField !== 'function') || canUserEditField(S.user, 'supplierIdUploaded');
      return '<div class="card p mb docs-portal-card" style="display:flex;align-items:center;gap:1.5rem;flex-wrap:wrap;padding:10px 14px;background:#f8fafc;border:1px solid var(--border)">' +
        '<span style="font-size:.78rem;font-weight:700;color:var(--text)">🌐 Отметки Портала поставщика:</span>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:.8rem;cursor:' + (canPortalOrder ? 'pointer' : 'not-allowed;opacity:.65') + ';user-select:none">' +
          '<input type="checkbox" name="supplierOrderSigned" data-key="supplierOrderSigned" ' + (t.supplierOrderSigned ? 'checked ' : '') + (canPortalOrder ? '' : 'disabled ') + 'style="width:16px;height:16px;cursor:pointer"> ' +
          '<span>Заказ подписан на Портале</span>' +
        '</label>' +
        '<label style="display:inline-flex;align-items:center;gap:6px;font-size:.8rem;cursor:' + (canPortalId ? 'pointer' : 'not-allowed;opacity:.65') + ';user-select:none">' +
          '<input type="checkbox" name="supplierIdUploaded" data-key="supplierIdUploaded" ' + (t.supplierIdUploaded ? 'checked ' : '') + (canPortalId ? '' : 'disabled ') + 'style="width:16px;height:16px;cursor:pointer"> ' +
          '<span>ИД загружена на Портал</span>' +
        '</label>' +
      '</div>';
    })() : '') +
    '<div class="card p mb docs-fin-card">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem">' +
        '<div class="sec-title" style="margin:0">Акты и финансовые документы</div>' +
      '</div>' +
      '<div class="docs-fin-upload-row" style="display:flex;gap:.4rem;margin-top:.8rem;flex-wrap:wrap">' +
        '<label class="btn btn-sm btn-ghost">📄 Акт<input type="file" multiple accept="image/*,.pdf,.flw" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'act\',this.files)"></label>' +
        '<label class="btn btn-sm btn-ghost">🧾 Чек<input type="file" multiple accept="image/*,.pdf" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'receipt\',this.files)"></label>' +
        '<label class="btn btn-sm btn-ghost">📊 Excel ПИ<input type="file" multiple accept=".xlsx,.xls" style="display:none" onchange="handleAttachmentUpload(\''+t.id+'\',\'pi_excel\',this.files)"></label>' +
      '</div>' +
    '</div>' +
  '</div>';

  var paneFinance = (function() {
    if (isWorker || !cardMobCan('card_tab_finance')) return '';
    var curC = (S.contracts || []).find(function(x){
      var cid = (t.contract_id != null ? t.contract_id : t.contractId) || curContractId;
      return String(x.id) === String(cid);
    });
    var curContractTitle = curC
      ? ((curC.contract_number ? ('Договор № ' + escHtml(curC.contract_number)) : ('Контракт #' + curC.id)) +
         (curC.internal_number ? (' · Вн. ' + escHtml(curC.internal_number)) : '') +
         ' с ' + escHtml(curC.customer_name || 'Заказчиком'))
      : 'Генеральный контракт не привязан';

    var amountVal = parseFloat(t.amount) || 0;
    var distanceVal = parseFloat(t.distanceKm) || 0;
    var extrasVal = parseFloat(t.extras) || 0;
    var tmcVal = parseFloat(t.tmc) || 0;
    var inOrderVal = parseFloat(t.inOrder ?? t.ports ?? 0) || 0;
    var parsedFactVal = parseFloat(t.fact);
    var isFactKnown = t.fact !== null && t.fact !== undefined && t.fact !== '' && Number.isFinite(parsedFactVal);
    var factVal = isFactKnown ? parsedFactVal : null;
    var effectivePorts = isFactKnown ? factVal : inOrderVal;

    // Расчет ставки за ед. по формуле Алексея: =(сумма - транспорт) / портов
    var calcUnitRate = (inOrderVal > 0) ? Math.round((amountVal - distanceVal) / inOrderVal) : 0;
    var calculatedUnitRateStr = calcUnitRate > 0 ? (calcUnitRate.toLocaleString('ru-RU') + ' ₽ / ед.') : '—';

    var totalCustomerAmount = getTaskFinance(t).total;
    if (totalCustomerAmount === 0 && amountVal > 0) totalCustomerAmount = amountVal;

    // Сопутствующие затраты (ДОПы + ТК) из t.rawData.extraExpensesList
    var extraExpenses = (t.rawData && Array.isArray(t.rawData.extraExpensesList)) ? t.rawData.extraExpensesList : [];
    var dopExpenses = extraExpenses.filter(function(x){ return x.category === 'dop'; });
    var transportExpenses = extraExpenses.filter(function(x){ return x.category === 'transport'; });

    var dopSubcontract = dopExpenses.filter(function(x){ return x.payer_mode === 'through_contractor'; }).reduce(function(a, b){ return a + (Number(b.amount) || 0); }, 0);
    var dopDirect = dopExpenses.filter(function(x){ return x.payer_mode === 'direct_third_party'; }).reduce(function(a, b){ return a + (Number(b.amount) || 0); }, 0);
    var costDopsTotal = (extraExpenses.length > 0 || dopExpenses.length > 0) ? (dopSubcontract + dopDirect) : extrasVal;

    var transportSubcontract = transportExpenses.filter(function(x){ return x.payer_mode === 'through_contractor'; }).reduce(function(a, b){ return a + (Number(b.amount) || 0); }, 0);
    var transportDirect = transportExpenses.filter(function(x){ return x.payer_mode === 'direct_third_party'; }).reduce(function(a, b){ return a + (Number(b.amount) || 0); }, 0);
    var costTransportTotal = (extraExpenses.length > 0 || transportExpenses.length > 0) ? (transportSubcontract + transportDirect) : distanceVal;

    // Субподрядчик
    var taskContr = (t.contractor || '').trim();
    var curSub = (window._curCardSubcontracts || [])[0] || null;

    var subTitle = taskContr
      ? ('🏢 ' + escHtml(taskContr) + (curSub && curSub.deadline ? (' · Дедлайн: ' + curSub.deadline.slice(0, 10).split('-').reverse().join('.')) : ''))
      : 'Подрядчик пока не выбран';

    // Формула Алексея для субподряда: Сумма = (ед * факт + уд + доп)
    var subRate = (t.rawData && t.rawData.subRate != null) ? Number(t.rawData.subRate) : (curSub && curSub.price_agreed && effectivePorts > 0 ? Math.round(curSub.price_agreed / effectivePorts) : 500);
    var subDist = (t.rawData && t.rawData.subDist != null)
      ? Number(t.rawData.subDist)
      : (transportSubcontract > 0 ? transportSubcontract : (distanceVal > 0 ? Math.round(distanceVal * 0.5) : 0));
    var subExtras = (t.rawData && t.rawData.subExtras != null)
      ? Number(t.rawData.subExtras)
      : (dopSubcontract > 0 ? dopSubcontract : 0);

    var subWorkCost = Math.round(subRate * effectivePorts);
    var calculatedSubTotal = curSub && curSub.price_agreed > 0
      ? Number(curSub.price_agreed)
      : (subWorkCost + subDist + subExtras);

    // Налоговый режим только фактически выбранного собственного юрлица
    var ownComp = ownCompanies.find(function(c){ return Number(c.id) === Number(curOwnCompanyId); }) || null;
    var vatRate = ownComp ? (Number(ownComp.vat_rate) || 0) : 0;
    var vatAmount = vatRate > 0 ? Math.round(totalCustomerAmount * (vatRate / (100 + vatRate))) : 0;

    // 5 статей затрат + налог НДС
    var costMaterials = tmcVal;
    var totalCost = subWorkCost + costMaterials + costDopsTotal + costTransportTotal + vatAmount;
    var operatingMargin = totalCustomerAmount - totalCost;
    var marginPercent = totalCustomerAmount > 0 ? Math.round((operatingMargin / totalCustomerAmount) * 1000) / 10 : 0;

    // Реестр выплат субподрядчику
    var payments = (t._payments || (t.rawData && t.rawData.subPayments) || []);
    var totalPaid = payments.reduce(function(acc, p){ return acc + (Number(p.amount) || 0); }, 0);
    var remainingToPay = Math.max(0, calculatedSubTotal - totalPaid);
    var remainingColor = (remainingToPay === 0 && calculatedSubTotal > 0) ? 'var(--green)' : 'var(--orange-dark)';

    var paymentsListHtml = payments.length ? payments.map(function(p, pIdx) {
      return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg);padding:6px 8px;border-radius:4px;margin-bottom:4px;font-size:.78rem">' +
        '<div>' +
          '<b>' + fmtMoney(p.amount) + '</b> <span class="t3">(' + (p.date || '—') + ')</span>' +
          '<div style="font-size:.72rem;color:var(--text-3)">' + escHtml(p.note || 'Выплата по заказ-наряду') + '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="removeSubPayment(\'' + eid + '\', ' + pIdx + ')" style="color:var(--red);padding:1px 5px;font-size:.72rem">✕</button>' +
      '</div>';
    }).join('') : '<div class="t3" style="font-size:.76rem;padding:4px 0">Выплат подрядчику пока не зафиксировано</div>';

    // Список сопутствующих расходов
    var expensesListHtml = extraExpenses.length ? extraExpenses.map(function(exp, idx) {
      var isDop = exp.category === 'dop';
      var catBadge = isDop
        ? '<span class="badge" style="background:#ffedd5;color:#9a3412;font-size:.7rem;font-weight:600">🛠️ ДОПы</span>'
        : '<span class="badge" style="background:#e0f2fe;color:#0369a1;font-size:.7rem;font-weight:600">🚚 ТК/Транспорт</span>';

      var isThroughSub = exp.payer_mode === 'through_contractor';
      var payerBadge = isThroughSub
        ? '<span class="badge b-green" style="font-size:.68rem" title="В смету субподрядчику (компенсация)">👷 В смету монтажнику</span>'
        : '<span class="badge b-blue" style="font-size:.68rem" title="Напрямую третьему лицу / ТК (прямой расход Генподрядчика)">🏢 Напрямую 3-му лицу</span>';

      return '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg);padding:6px 10px;border-radius:6px;margin-bottom:6px;font-size:.78rem;border:1px solid var(--border)">' +
        '<div style="flex:1;min-width:0;padding-right:8px">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            catBadge +
            payerBadge +
            '<b style="color:var(--text)">' + escHtml(exp.title || 'Расход') + '</b>' +
            (exp.date ? ('<span class="t3" style="font-size:.7rem">(' + exp.date + ')</span>') : '') +
          '</div>' +
          (exp.comment ? ('<div style="font-size:.71rem;color:var(--text-3);margin-top:2px">' + escHtml(exp.comment) + '</div>') : '') +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-weight:700;font-size:.88rem;color:var(--text)">' + fmtMoney(exp.amount) + '</span>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window._removeExtraExpense(\'' + eid + '\', ' + idx + ')" style="color:var(--red);padding:2px 6px;font-size:.72rem" title="Удалить расход">✕</button>' +
        '</div>' +
      '</div>';
    }).join('') : '<div style="background:var(--bg);padding:8px 10px;border-radius:6px;border:1px dashed var(--border);font-size:.76rem;color:var(--text-3);margin-bottom:8px">Позиции сопутствующих расходов еще не добавлены. Базовые значения из заявки: ДОПы — <b>' + fmtMoney(extrasVal) + '</b>, Транспорт/ТК — <b>' + fmtMoney(distanceVal) + '</b>. Нажмите «+ Добавить расход» для детализации.</div>';

    var splitChildNotice = (t.parentTaskId || t.parent_task_id) ? (
      '<div class="split-shared-banner">' +
        '<span>🔀 <b>Дочерняя часть объекта ' + escHtml(rootTaskId) + ':</b> доход от Заказчика и общая рентабельность объекта считаются в основной заявке, а здесь учитываются только СМР, ТМЦ и оплаты этого исполнителя.</span>' +
        '<button type="button" class="btn btn-xs btn-primary" id="btnOpenRootEconTask" data-task-id="' + escHtml(rootTaskId) + '">📊 Открыть сводную экономику ' + escHtml(rootTaskId) + '</button>' +
      '</div>'
    ) : '';

    var finAllowedSlides = ['inflow', 'costs', 'subcontract', 'balance'];
    var activeFinSlide = (S._mobFinSlide && finAllowedSlides.indexOf(S._mobFinSlide) !== -1) ? S._mobFinSlide : 'inflow';
    S._mobFinSlide = activeFinSlide;
    var mobFinSecTabsHtml = '<div class="mob-sec-subtab-bar swipe-carousel-row" id="mobFinSecTabs">' +
      [
        { key: 'inflow', label: 'Вход' },
        { key: 'costs', label: 'Затраты' },
        { key: 'subcontract', label: 'Субподряд' },
        { key: 'balance', label: 'Баланс' }
      ].map(function(tab) {
        var act = (tab.key === activeFinSlide) ? ' active' : '';
        return '<button type="button" class="mob-sec-tab carousel-card' + act + '" data-fin-tab="' + tab.key + '" onclick="window.setMobileFinanceSlide(\'' + tab.key + '\')">' + tab.label + '</button>';
      }).join('') +
    '</div>';

    return '<div id="cardTabPane-finance" class="card-tab-pane" data-active-fin-slide="' + escHtml(activeFinSlide) + '" style="display:' + ((curTab === 'finance' || curTab === 'fin') ? 'block' : 'none') + '">' +
      mobFinSecTabsHtml +
      splitChildNotice +
      '<div id="splitEconomicsContainer"></div>' +
      '<div class="econ-grid-wrap" style="display:grid;grid-template-columns:1.05fr 0.95fr;gap:1.25rem;align-items:start">' +

        // ЛЕВАЯ КОЛОНКА: ВХОД (ЗАКАЗЧИК)
        '<div class="econ-col econ-col-in" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="econ-slide-group" data-fin-slide="inflow" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="econ-col-banner econ-col-banner-in" style="font-weight:700;font-size:.86rem;color:var(--blue);display:flex;align-items:center;gap:6px;background:#eff6ff;padding:6px 10px;border-radius:6px;border:1px solid #bfdbfe">' +
            '<span>📥</span> ВХОД: ДОГОВОР И ЗАКАЗЧИК' +
          '</div>' +

          '<div class="card p">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:.75rem">' +
              '<div>' +
                '<div class="sec-title" style="margin:0">Финансовые показатели контракта</div>' +
                '<div style="font-size:.76rem;color:var(--text-3);margin-top:2px">' + curContractTitle + '</div>' +
              '</div>' +
              (curC ? '<button type="button" class="btn btn-sm btn-ghost" onclick="openContractModal(' + curC.id + ')" style="font-size:.74rem">👁️ Договор</button>' : '') +
            '</div>' +

            field('Сумма договора', 'amount', 'number') +

            '<div class="field-row">' +
              '<div class="field-lbl">Стоимость за ед.</div>' +
              '<div class="field-val" style="display:flex;align-items:center;justify-content:space-between">' +
                '<span style="font-weight:700;color:var(--blue);font-size:.92rem">' + calculatedUnitRateStr + '</span>' +
                '<span class="t3" style="font-size:.7rem;opacity:.7">=(Сумма - Транспорт) / Порты</span>' +
              '</div>' +
            '</div>' +

            field('Транспорт / Удалёнка (₽)', 'distanceKm', 'number') +
            field('Доп. расходы (₽)', 'extras', 'number') +
            field('ТМЦ — Материалы (₽)', 'tmc', 'number') +

            '<div class="field-row" style="background:#f0fdf4;padding:8px 10px;border-radius:6px;border:1px solid #bbf7d0;margin-top:6px">' +
              '<div class="field-lbl" style="font-weight:700;color:#166534">ИТОГО от Заказчика</div>' +
              '<div class="field-val" style="display:flex;align-items:center;justify-content:space-between">' +
                '<span style="font-weight:800;font-size:1.15rem;color:#15803d">' + fmtMoney(totalCustomerAmount) + '</span>' +
                (totalCustomerAmount > 0 ? '<span class="badge b-green" style="font-size:.7rem">✓ Смета согласована</span>' : '') +
              '</div>' +
            '</div>' +
            (isFactKnown && inOrderVal > 0 && factVal !== inOrderVal
              ? '<div style="margin-top:6px;padding:5px 8px;border-radius:4px;background:#fffbeb;border:1px solid #fde68a;font-size:.73rem;color:#92400e;line-height:1.3">' +
                  '⚠️ <b>Внимание:</b> факт портов (' + factVal + ' шт.) отличается от заказа (' + inOrderVal + ' шт.). Требуется перерасчет сметы.' +
                '</div>'
              : ''
            ) +

            '<div class="divider"></div>' +
            '<div style="font-weight:700;font-size:.82rem;color:var(--text-2);margin-bottom:8px">Объемы выполнения:</div>' +
            field('В заказе (портов)', 'inOrder', 'number') +
            field('Факт выполненных портов', 'fact', 'number') +
            field('Оплата подрядчику (план)', 'oplata') +
          '</div>' +

          '<div class="card p">' +
            '<div class="sec-title" style="margin-bottom:.5rem">Счета и ЭДО с Заказчиком</div>' +
            field('№ документа в ЭДО', 'edoNumber') +
            field('№ счёта / сумма', 'invoiceInfo') +
            field('Статус в ЭДО', 'vedoStatus') +
            '<div style="display:flex;gap:.5rem;margin-top:.75rem;flex-wrap:wrap">' +
              '<button class="btn btn-sm btn-primary" onclick="exportDoc(\'invoice\',\'' + eid + '\')">📄 Выгрузить Счёт</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="exportDoc(\'act\',\'' + eid + '\')">✔ Выгрузить Акт (КС-2)</button>' +
              '<button type="button" class="btn btn-sm btn-primary" id="btnEconKs2Ks3" data-task-id="' + eid + '">📊 КС-2 / КС-3 (.xlsx)</button>' +
            '</div>' +
          '</div>' +
          '</div>' +
        '</div>' +

        // ПРАВАЯ КОЛОНКА: ВЫХОД (СЕБЕСТОИМОСТЬ: 5 СТАТЕЙ ЗАТРАТ + НАЛОГИ)
        '<div class="econ-col econ-col-out" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="econ-slide-group" data-fin-slide="costs" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="econ-col-banner econ-col-banner-out" style="font-weight:700;font-size:.86rem;color:var(--orange-dark);display:flex;align-items:center;gap:6px;background:#fffbeb;padding:6px 10px;border-radius:6px;border:1px solid #fde68a">' +
            '<span>📤</span> ВЫХОД: СЕБЕСТОИМОСТЬ (5 СТАТЕЙ ЗАТРАТ + НАЛОГИ)' +
          '</div>' +

          // КАРТОЧКА 1: ТМЦ
          '<div class="card p">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">' +
              '<div>' +
                '<div class="sec-title" style="margin:0">Статья 3: ТМЦ (Материалы со склада)</div>' +
                '<div style="font-size:.76rem;color:var(--text-3)">Списание со склада и факт расхода на объекте</div>' +
              '</div>' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="setCardTab(\'supply\')" style="font-size:.74rem">📦 На склад →</button>' +
            '</div>' +

            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">' +
              '<div style="background:var(--bg);padding:8px 10px;border-radius:6px">' +
                '<div class="t3" style="font-size:.72rem">Стоимость материалов (ТМЦ)</div>' +
                '<div style="font-weight:700;font-size:1rem;color:var(--text);margin-top:2px"' + (isWorker ? '' : ' data-prov-calc="' + escHtml('Стоимость ТМЦ объекта: ' + fmtMoney(tmcVal)) + '"') + '>' + fmtMoney(tmcVal) + '</div>' +
              '</div>' +
              '<div style="background:var(--bg);padding:8px 10px;border-radius:6px">' +
                '<div class="t3" style="font-size:.72rem">Статус списания ТМЦ</div>' +
                '<div style="font-weight:700;font-size:.85rem;color:var(--green);margin-top:4px">' + (tmcVal > 0 ? '✓ Списано по акту' : 'По нормативу портов') + '</div>' +
              '</div>' +
            '</div>' +

            '<div style="font-size:.8rem;color:var(--text-2);border-top:1px dashed var(--border);padding-top:8px">' +
              '<div style="display:flex;justify-content:space-between;margin-bottom:4px">' +
                '<span>Кабель UTP Cat.5e, патч-панели, розетки, органайзеры</span>' +
                '<b>' + fmtMoney(tmcVal) + '</b>' +
              '</div>' +
            '</div>' +
          '</div>' +

          // КАРТОЧКА 2: СОПУТСТВУЮЩИЕ ЗАТРАТЫ (ДОПЫ + ТК)
          '<div class="card p">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:.75rem">' +
              '<div>' +
                '<div class="sec-title" style="margin:0">Сопутствующие затраты (ДОПы + ТК)</div>' +
                '<div style="font-size:.76rem;color:var(--text-3);margin-top:2px">Спецработы, бурение, вышка, доставка ТК, выезды бригад</div>' +
              '</div>' +
              '<button type="button" class="btn btn-sm btn-primary" onclick="window._openAddExtraExpense(\'' + eid + '\')" style="font-size:.74rem">+ Добавить расход</button>' +
            '</div>' +

            expensesListHtml +

            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;background:var(--bg);padding:8px 10px;border-radius:6px;border:1px solid var(--border);margin-top:8px;font-size:.78rem">' +
              '<div>' +
                '<div class="t3" style="font-size:.71rem;display:flex;align-items:center;gap:4px"' + (isWorker ? '' : ' data-prov-calc="' + escHtml('ДОПы = в смету (' + fmtMoney(dopSubcontract) + ') + 3-м лицам (' + fmtMoney(dopDirect) + ')') + '"') + '>🛠️ <b>Статья 4 (ДОПы):</b> ' + fmtMoney(costDopsTotal) + '</div>' +
                '<div style="font-size:.71rem;color:var(--text-3);margin-top:2px">В смету монтажнику: ' + fmtMoney(dopSubcontract) + ' · 3-м лицам: ' + fmtMoney(dopDirect) + '</div>' +
              '</div>' +
              '<div>' +
                '<div class="t3" style="font-size:.71rem;display:flex;align-items:center;gap:4px"' + (isWorker ? '' : ' data-prov-calc="' + escHtml('ТК/Транспорт = монтажнику (' + fmtMoney(transportSubcontract) + ') + прямо в ТК (' + fmtMoney(transportDirect) + ')') + '"') + '>🚚 <b>Статья 5 (ТК/Транспорт):</b> ' + fmtMoney(costTransportTotal) + '</div>' +
                '<div style="font-size:.71rem;color:var(--text-3);margin-top:2px">Монтажнику: ' + fmtMoney(transportSubcontract) + ' · Прямо в ТК: ' + fmtMoney(transportDirect) + '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '</div>' +

          // КАРТОЧКА 3: РАСЧЕТ С СУБПОДРЯДЧИКОМ
          '<div class="econ-slide-group" data-fin-slide="subcontract" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="card p">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:.75rem">' +
              '<div>' +
                '<div class="sec-title" style="margin:0">Статья 2: СМР и расчет с субподрядчиком</div>' +
                '<div style="font-size:.78rem;color:var(--text-3);margin-top:2px">' + subTitle + '</div>' +
              '</div>' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="setCardTab(\'items\')" style="font-size:.74rem">👷 В поручения →</button>' +
            '</div>' +

            // Формула Алексея
            '<div style="background:#fffbeb;border:1.5px solid #fde68a;border-radius:6px;padding:8px 10px;margin-bottom:10px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center">' +
                '<span style="font-size:.78rem;font-weight:700;color:#92400e">Формула: (Ставка × ' + (isFactKnown ? 'Факт' : 'В заказе') + ') + Удаленка + Доп</span>' +
                '<span style="font-size:.72rem;color:#b45309">' + (isFactKnown ? 'расчет по факту' : 'плановый расчет') + '</span>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:4px">' +
                '<div style="font-weight:800;font-size:1.18rem;color:#b45309">' +
                  fmtMoney(calculatedSubTotal) +
                '</div>' +
                ((curSub && Number(curSub.price_agreed) > 0) ? '<span class="badge b-green" style="font-size:.72rem">📄 Из заказ-наряда</span>' : '') +
              '</div>' +
            '</div>' +

            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:.82rem;margin-bottom:10px">' +
              '<div>' +
                '<label class="t3" style="display:block;font-size:.72rem;margin-bottom:2px">Ставка за порт (₽)</label>' +
                '<input type="number" id="sub_rate_input" value="' + subRate + '" oninput="window._recalcSubFinance(\'' + eid + '\')" style="width:100%;padding:4px 8px;font-size:.82rem" placeholder="₽ / ед">' +
              '</div>' +
              '<div>' +
                '<label class="t3" style="display:block;font-size:.72rem;margin-bottom:2px">' + (isFactKnown ? 'Факт портов (из заявки)' : 'В заказе (план портов)') + '</label>' +
                '<div style="padding:5px 8px;background:var(--bg);border:1px solid var(--border);border-radius:4px;font-weight:700;color:var(--text)">' + effectivePorts + ' шт.' + (!isFactKnown ? ' <span class="t3" style="font-weight:normal;font-size:.7rem">(факт не указан)</span>' : '') + '</div>' +
              '</div>' +
              '<div>' +
                '<label class="t3" style="display:block;font-size:.72rem;margin-bottom:2px">Удалёнка подрядчика (₽)</label>' +
                '<input type="number" id="sub_distance_input" value="' + subDist + '" oninput="window._recalcSubFinance(\'' + eid + '\')" style="width:100%;padding:4px 8px;font-size:.82rem" placeholder="0">' +
              '</div>' +
              '<div>' +
                '<label class="t3" style="display:block;font-size:.72rem;margin-bottom:2px">Доп. расходы подрядчика (₽)</label>' +
                '<input type="number" id="sub_extras_input" value="' + subExtras + '" oninput="window._recalcSubFinance(\'' + eid + '\')" style="width:100%;padding:4px 8px;font-size:.82rem" placeholder="0">' +
              '</div>' +
            '</div>' +

            '<div class="divider"></div>' +

            // Реестр выплат подрядчику
            '<div style="margin-bottom:8px">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
                '<span style="font-weight:700;font-size:.8rem;color:var(--text)">Выплаты подрядчику (факт):</span>' +
                '<button type="button" class="btn btn-sm btn-ghost" onclick="window._openAddSubPayment(\'' + eid + '\')" style="font-size:.74rem;color:var(--primary);padding:2px 6px">+ Добавить выплату</button>' +
              '</div>' +
              '<div id="subcontractPaymentsList">' +
                paymentsListHtml +
              '</div>' +
            '</div>' +

            // Остаток к выплате
            '<div style="display:flex;justify-content:space-between;align-items:center;background:var(--bg);padding:8px 10px;border-radius:6px;border:1px solid var(--border);margin-top:8px">' +
              '<div>' +
                '<span style="font-size:.78rem;font-weight:600">Остаток к выплате монтажнику:</span>' +
                (remainingToPay === 0 && calculatedSubTotal > 0 && totalPaid > 0
                  ? '<div style="font-size:.72rem;color:var(--green);font-weight:700">✓ Выплачено полностью</div>'
                  : (totalPaid > 0
                      ? '<div style="font-size:.72rem;color:var(--text-3)">Оплачено ' + fmtMoney(totalPaid) + ' из ' + fmtMoney(calculatedSubTotal) + '</div>'
                      : '<div style="font-size:.72rem;color:var(--text-3)">Выплат еще не производилось</div>'
                    )
                ) +
              '</div>' +
              '<span style="font-weight:800;font-size:1.05rem;color:' + remainingColor + '">' + fmtMoney(remainingToPay) + '</span>' +
            '</div>' +

          '</div>' +

          (function() {
            var settlements = (t.rawData && Array.isArray(t.rawData.contractorSettlements)) ? t.rawData.contractorSettlements : [];
            var totalInvoiced = settlements.reduce(function(acc, s){ return acc + (Number(s.invoice_amount) || 0); }, 0);
            var totalSettlementPaid = settlements.reduce(function(acc, s){ return acc + (Number(s.payment_amount) || 0); }, 0);
            var settlementRemaining = Math.max(0, totalInvoiced - totalSettlementPaid);

            var settlementsTableRows = settlements.length ? settlements.map(function(s, idx) {
              var invDate = s.invoice_date ? safeDateRu(s.invoice_date) : '—';
              var payDate = s.payment_date ? safeDateRu(s.payment_date) : '—';
              var invAmt = Number(s.invoice_amount) || 0;
              var payAmt = Number(s.payment_amount) || 0;
              var remAmt = Math.max(0, invAmt - payAmt);
              var pTypeBadge = s.payment_type === 'advance'
                ? '<span class="badge b-yellow" style="font-size:.65rem">Аванс</span>'
                : (s.payment_type === 'final' ? '<span class="badge b-green" style="font-size:.65rem">Расчёт</span>' : '<span class="badge b-gray" style="font-size:.65rem">' + escHtml(s.payment_type || '—') + '</span>');

              return '<tr>' +
                '<td style="padding:5px 8px;font-size:.78rem;font-weight:600">' + escHtml(s.invoice_number || 'б/н') + ' <span class="t3">от ' + invDate + '</span></td>' +
                '<td style="padding:5px 8px;font-size:.78rem;font-weight:700;color:var(--text);text-align:right">' + fmtMoney(invAmt) + '</td>' +
                '<td style="padding:5px 8px;font-size:.78rem;text-align:center">' + payDate + ' ' + pTypeBadge + '</td>' +
                '<td style="padding:5px 8px;font-size:.78rem;font-weight:700;color:var(--green);text-align:right">' + fmtMoney(payAmt) + '</td>' +
                '<td style="padding:5px 8px;font-size:.78rem;font-weight:700;color:' + (remAmt === 0 ? 'var(--green)' : 'var(--orange-dark)') + ';text-align:right">' + fmtMoney(remAmt) + '</td>' +
                '<td style="padding:5px 8px;text-align:center">' +
                  '<button type="button" class="btn btn-xs btn-ghost btn-remove-contractor-settlement" data-task-id="' + eid + '" data-settlement-idx="' + idx + '" style="color:var(--red);padding:1px 5px" title="Удалить запись">✕</button>' +
                '</td>' +
              '</tr>';
            }).join('') : '<tr><td colspan="6" style="text-align:center;padding:10px;font-size:.76rem;color:var(--text-3)">Счета и оплаты подрядчика пока не зафиксированы. Нажмите «+ Добавить счёт / оплату».</td></tr>';

            var settlementComparisonHtml = totalCustomerAmount > 0 ? (
              '<div style="background:#f8fafc;border:1px solid var(--border);border-radius:6px;padding:8px 10px;margin-top:8px;font-size:.75rem;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
                '<span>📥 Вход: <b>' + fmtMoney(totalCustomerAmount) + '</b></span>' +
                '<span>📤 Счета подрядчика: <b>' + fmtMoney(totalInvoiced) + '</b></span>' +
                '<span>📊 Доля: <b>' + (totalCustomerAmount > 0 ? Math.round(totalInvoiced / totalCustomerAmount * 100) : 0) + '%</b></span>' +
                '<span data-prov-calc="' + escHtml('Ожидаемая маржа = Вход (' + fmtMoney(totalCustomerAmount) + ') − Счета подрядчика (' + fmtMoney(totalInvoiced) + ')') + '" style="color:' + ((totalCustomerAmount - totalInvoiced) >= 0 ? 'var(--green)' : 'var(--red)') + ';font-weight:700">Ожидаемая маржа: ' + fmtMoney(totalCustomerAmount - totalInvoiced) + '</span>' +
              '</div>'
            ) : '';

            return '<div class="card p" id="contractorSettlementsBlock" style="border:1.5px solid var(--border);margin-top:.75rem">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.5rem;flex-wrap:wrap;gap:6px">' +
                '<div>' +
                  '<div class="sec-title" style="margin:0;font-size:.88rem">💼 Взаиморасчёты с подрядчиком (счета и оплаты)</div>' +
                  '<div style="font-size:.73rem;color:var(--text-3)">Фиксация счетов исполнителя, авансов и окончательных расчетов</div>' +
                '</div>' +
                '<button type="button" class="btn btn-sm btn-primary" id="btnOpenAddSettlementModal" data-task-id="' + eid + '" style="font-size:.74rem;padding:3px 8px">+ Добавить счёт / оплату</button>' +
              '</div>' +
              '<div style="overflow-x:auto;border:1px solid var(--border);border-radius:6px">' +
                '<table style="width:100%;border-collapse:collapse;font-size:.78rem">' +
                  '<thead><tr style="background:var(--bg);border-bottom:1px solid var(--border);color:var(--text-3);font-size:.72rem">' +
                    '<th style="padding:6px 8px;text-align:left">№ и дата счёта</th>' +
                    '<th style="padding:6px 8px;text-align:right">Сумма счёта</th>' +
                    '<th style="padding:6px 8px;text-align:center">Оплата (дата / тип)</th>' +
                    '<th style="padding:6px 8px;text-align:right">Сумма оплаты</th>' +
                    '<th style="padding:6px 8px;text-align:right">Остаток к выплате</th>' +
                    '<th style="padding:6px 8px;text-align:center;width:40px"></th>' +
                  '</tr></thead>' +
                  '<tbody>' + settlementsTableRows + '</tbody>' +
                  (settlements.length ? ('<tfoot><tr style="background:var(--bg);font-weight:700;border-top:1.5px solid var(--border);font-size:.78rem">' +
                    '<td style="padding:6px 8px">ИТОГО:</td>' +
                    '<td style="padding:6px 8px;text-align:right">' + fmtMoney(totalInvoiced) + '</td>' +
                    '<td></td>' +
                    '<td style="padding:6px 8px;text-align:right;color:var(--green)">' + fmtMoney(totalSettlementPaid) + '</td>' +
                    '<td style="padding:6px 8px;text-align:right;color:' + (settlementRemaining === 0 ? 'var(--green)' : 'var(--orange-dark)') + '">' + fmtMoney(settlementRemaining) + '</td>' +
                    '<td></td>' +
                  '</tr></tfoot>') : '') +
                '</table>' +
              '</div>' +
              settlementComparisonHtml +
            '</div>';
          })() +
          '</div>' +

          // КАРТОЧКА 4: СКВОЗНОЙ ФИНАНСОВЫЙ БАЛАНС И 5 СТАТЕЙ ЗАТРАТ
          '<div class="econ-slide-group" data-fin-slide="balance" style="display:flex;flex-direction:column;gap:1rem">' +
          '<div class="card p" style="border:1.5px solid ' + (operatingMargin >= 0 ? '#bbf7d0' : '#fecaca') + ';background:' + (operatingMargin >= 0 ? '#f0fdf4' : '#fef2f2') + '">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:.75rem">' +
              '<div>' +
                '<div class="sec-title" style="margin:0;color:' + (operatingMargin >= 0 ? '#166534' : '#991b1b') + '">📊 Финансовый баланс объекта</div>' +
                '<div style="font-size:.76rem;color:var(--text-3);margin-top:2px">Сквозной расчет: Доход Заказчика − 5 статей затрат − Налог НДС</div>' +
              '</div>' +
              '<span class="badge econ-balance-margin-badge ' + (operatingMargin >= 0 ? 'b-green' : 'b-red') + '" style="font-size:.76rem;font-weight:700">' +
                (operatingMargin >= 0 ? '✓ Прибыль ' + (marginPercent > 0 ? '+' : '') + marginPercent + '%' : '⚠️ Убыток ' + marginPercent + '%') +
              '</span>' +
            '</div>' +

            // Плашка налогового режима юрлица
            '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid rgba(0,0,0,0.06);margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;max-width:100%">' +
                '<span style="font-size:.82rem;font-weight:700;color:var(--text)">🏛️ Юрлицо и режим:</span>' +
                '<select class="select" style="max-width:100%;min-width:0" aria-label="Собственное юрлицо для налогового режима" onchange="onCardOwnCompanyChange(this.value)">' + ownOpts + '</select>' +
              '</div>' +
              '<div style="font-size:.73rem;color:var(--text-3)">' +
                (!ownComp ? 'Собственное юрлицо не выбрано' : (vatRate > 0 ? ('НДС ' + vatRate + '% к уплате: <b>' + fmtMoney(vatAmount) + '</b>') : '<span style="color:var(--green);font-weight:600">✓ Без НДС (0 ₽)</span>')) +
              '</div>' +
            '</div>' +

            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px">' +
              '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid rgba(0,0,0,0.06)">' +
                '<div class="t3" style="font-size:.72rem">Выручка от Заказчика (Вход)</div>' +
                '<div style="font-weight:800;font-size:1.08rem;color:var(--blue);margin-top:2px">' + fmtMoney(totalCustomerAmount) + '</div>' +
              '</div>' +
              '<div style="background:#ffffff;padding:8px 10px;border-radius:6px;border:1px solid rgba(0,0,0,0.06)">' +
                '<div class="t3" style="font-size:.72rem">Итого себестоимость + налог (Выход)</div>' +
                '<div style="font-weight:800;font-size:1.08rem;color:var(--text);margin-top:2px">' + fmtMoney(totalCost) + '</div>' +
              '</div>' +
            '</div>' +

            '<div style="background:#ffffff;padding:10px 12px;border-radius:6px;border:1px solid rgba(0,0,0,0.06);font-size:.79rem;margin-bottom:10px">' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">1. 📥 Выручка Заказчика (по смете договора):</span>' +
                '<b style="color:var(--blue)">+ ' + fmtMoney(totalCustomerAmount) + '</b>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">2. 📤 СМР — Монтажные работы (' + effectivePorts + ' портов):</span>' +
                '<b>− ' + fmtMoney(subWorkCost) + '</b>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">3. 📦 ТМЦ — Материалы со склада:</span>' +
                '<b>− ' + fmtMoney(costMaterials) + '</b>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">4. 🛠️ Сопутствующие ДОПы (бурение, вышка, проживание):</span>' +
                '<span>' +
                  '<b>− ' + fmtMoney(costDopsTotal) + '</b>' +
                  (dopSubcontract > 0 ? (' <span class="t3" style="font-size:.68rem">(монтажнику ' + fmtMoney(dopSubcontract) + ')</span>') : '') +
                '</span>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">5. 🚚 Транспорт и логистика (ТК / выезд):</span>' +
                '<span>' +
                  '<b>− ' + fmtMoney(costTransportTotal) + '</b>' +
                  (transportSubcontract > 0 ? (' <span class="t3" style="font-size:.68rem">(монтажнику ' + fmtMoney(transportSubcontract) + ')</span>') : '') +
                '</span>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:3px 0;border-bottom:1px dashed var(--border)">' +
                '<span class="t3">6. 🏛️ Налог НДС (' + (ownComp ? escHtml(ownComp.code || ownComp.name_short) + ' · ' + vatRate + '%' : 'юрлицо не выбрано') + '):</span>' +
                '<b style="color:' + (vatAmount > 0 ? '#9a3412' : 'var(--text-3)') + '">− ' + fmtMoney(vatAmount) + '</b>' +
              '</div>' +
              '<div style="display:flex;justify-content:space-between;padding:6px 0 2px;font-weight:700">' +
                '<span>ИТОГО затраты и налоги объекта:</span>' +
                '<span>' + fmtMoney(totalCost) + '</span>' +
              '</div>' +
            '</div>' +

            '<div style="display:flex;justify-content:space-between;align-items:center;background:#ffffff;padding:10px 12px;border-radius:6px;border:1.5px solid ' + (operatingMargin >= 0 ? '#86efac' : '#fca5a5') + '">' +
              '<div>' +
                '<div style="font-size:.75rem;text-transform:uppercase;font-weight:700;color:var(--text-3)">Чистая операционная маржа</div>' +
                '<div style="font-size:.74rem;color:var(--text-2)">Рентабельность сделки: <b>' + (marginPercent > 0 ? '+' : '') + marginPercent + '%</b></div>' +
              '</div>' +
              '<div style="text-align:right">' +
                '<div style="font-weight:900;font-size:1.25rem;color:' + (operatingMargin >= 0 ? '#15803d' : '#b91c1c') + '">' +
                  (operatingMargin >= 0 ? '+' : '') + fmtMoney(operatingMargin) +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '</div>' +

        '</div>' +

      '</div>' +
    '</div>';
  })();

  var paneHistory = '<div id="cardTabPane-history" class="card-tab-pane" style="display:' + (curTab === 'history' ? 'block' : 'none') + '">' +
    '<div class="card p">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">' +
        '<div class="sec-title" style="margin:0">История изменений заявки</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="refreshCardHistory(\'' + eid + '\')" title="Обновить журнал истории">🔄 Обновить</button>' +
      '</div>' +
      '<div id="cardHistoryContainer">' + histHtml + '</div>' +
    '</div>' +
  '</div>';

  var paneChat = '<div id="cardTabPane-chat" class="card-tab-pane" style="display:' + (curTab === 'chat' ? 'block' : 'none') + '">' +
    renderTaskChatComponent(eid, false) +
  '</div>';

  var taskChatDrawerHtml = '<div id="taskChatDrawer" class="task-chat-drawer' + (S.taskChatDrawerOpen ? ' open' : '') + '">' +
    renderTaskChatComponent(eid, true) +
  '</div>';

  var hasDraft = S.cardDraft && (
    Object.keys(S.cardDraft).filter(function(k){ return !k.startsWith('_'); }).length > 0 ||
    !!S.cardDraft._smrDirty ||
    !!S.cardDraft._tmcDirty
  );
  var unsavedBar = hasDraft
    ? '<div class="unsaved-bar" id="card_unsaved_bar">' +
        '<span><span class="mob-hide-on-mobile">⚠️ </span>У вас есть несохранённые изменения</span>' +
        '<button class="btn btn-sm" id="cardSaveBtn" onclick="window.saveCard(false)"><span class="mob-hide-on-mobile">💾 </span>Сохранить</button>' +
        '<button class="btn btn-sm btn-ghost" id="cardResetBtn" onclick="window._resetCardDraft()"><span class="mob-hide-on-mobile">↩️ </span>Сбросить</button>' +
      '</div>'
    : '';

  var chatMsgsCount = (S.taskChatRoom && String(S.taskChatRoom.task_id) === String(t.id) && Array.isArray(S.taskChatMessages))
    ? S.taskChatMessages.length
    : 0;

  var mobCardBottomBar = '<nav class="mob-card-bottom-bar" id="mob-card-bottom-bar" aria-label="Навигация карточки заявки">' +
    '<button type="button" class="mob-card-bnav-btn' + (curTab === 'main' ? ' active' : '') + '" data-card-tab="main" onclick="if(typeof window.toggleMobileCardFullMode===\'function\')window.toggleMobileCardFullMode(false);setCardTab(\'main\')">' +
      '<span class="mob-card-bnav-ic">' + ICONS.tasks + '</span><span class="mob-card-bnav-lbl">Пульт</span>' +
    '</button>' +
    '<button type="button" class="mob-card-bnav-btn' + (curTab === 'items' ? ' active' : '') + '" data-card-tab="items" onclick="setCardTab(\'items\')">' +
      '<span class="mob-card-bnav-ic">' + ICONS.worker + '</span><span class="mob-card-bnav-lbl">СМР</span>' +
    '</button>' +
    '<button type="button" class="mob-card-bnav-btn is-center-chat' + (curTab === 'chat' ? ' active' : '') + '" data-card-tab="chat" onclick="setCardTab(\'chat\')">' +
      '<span class="mob-card-bnav-ic">' + ICONS.chat + (chatMsgsCount > 0 ? '<span class="mob-card-bnav-badge">' + chatMsgsCount + '</span>' : '') + '</span><span class="mob-card-bnav-lbl">Чат</span>' +
    '</button>' +
    '<button type="button" class="mob-card-bnav-btn' + ((curTab === 'files' || curTab === 'docs') ? ' active' : '') + '" data-card-tab="files" onclick="setCardTab(\'files\')">' +
      '<span class="mob-card-bnav-ic">' + ICONS.clip + (openRemCount > 0 ? '<span class="mob-card-bnav-badge is-red">' + openRemCount + '</span>' : '') + '</span><span class="mob-card-bnav-lbl">Файлы</span>' +
    '</button>' +
    '<button type="button" class="mob-card-bnav-btn' + (curTab === 'supply' ? ' active' : '') + '" data-card-tab="supply" onclick="setCardTab(\'supply\')">' +
      '<span class="mob-card-bnav-ic">' + ICONS.box + '</span><span class="mob-card-bnav-lbl">ТМЦ</span>' +
    '</button>' +
  '</nav>';

  var mobileActionBar = '';

  var confirmModal = S.cardConfirmOpen
    ? '<div class="modal-overlay" id="cardConfirmOverlay">' +
        '<div class="modal-box">' +
          '<h3>Подтвердите изменения</h3>' +
          Object.keys(S.cardDraft).map(function(k){
            var oldV = t[k];
            var newV = S.cardDraft[k];
            var isBool = typeof newV === 'boolean';
            var oldStr = isBool ? (oldV ? 'Да' : 'Нет') : String(oldV || '—');
            var newStr = isBool ? (newV ? 'Да' : 'Нет') : String(newV || '—');
            return '<div class="field-row"><div class="field-lbl">'+(fieldLabels[k]||k)+'</div>' +
              '<div class="field-val"><span style="text-decoration:line-through;color:var(--red)">'+oldStr+'</span> &rarr; <b>'+newStr+'</b></div></div>';
          }).join('') +
          '<div style="display:flex;gap:.5rem;margin-top:1rem;justify-content:flex-end">' +
            '<button class="btn btn-sm btn-ghost" id="cardConfirmCancelBtn">Отмена</button>' +
            '<button class="btn btn-sm" id="cardConfirmOkBtn">Подтвердить и сохранить</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    : '';

  document.body.classList.toggle('mob-card-chat-active', curTab === 'chat');
  document.body.classList.toggle('mob-v2-full-mode', Boolean(S.mobCardFullMode));
  document.body.classList.toggle('mob-v2-hub-mode', curTab === 'main' && !S.mobCardFullMode);

  var existingUb = document.getElementById('card_unsaved_bar');
  if (existingUb) existingUb.remove();

  return stickyHeader +
    cancelledBanner +
    '<form id="cardForm" onsubmit="return false;">' +
      paneMain +
      paneItems +
      paneSupply +
      paneFiles +
      paneFinance +
      paneHistory +
      paneChat +
    '</form>' +
    mobileActionBar +
    mobCardBottomBar +
    unsavedBar +
    confirmModal +
    taskChatDrawerHtml;
}

function refreshTaskItemsList(taskId) {
  var el = document.getElementById('taskItemsList');
  if (!el) return;
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  el.innerHTML = '<div style="text-align:center;padding:16px 0;color:var(--text-3);font-size:.82rem"><div class="spin" style="margin:0 auto 6px;width:18px;height:18px;border-top-color:var(--blue)"></div>Загрузка позиций спецификации…</div>';

  api('/tasks/' + encodeURIComponent(taskId) + '/items')
    .then(function(items) {
      if (!Array.isArray(items) || !items.length) {
        el.innerHTML = isWorker
          ? '<div class="t3" style="padding:.6rem 0;font-size:.82rem">Позиции материалов пока не внесены.</div>'
          : '<div class="t3" style="padding:.6rem 0;font-size:.82rem">Позиции материалов пока не внесены. Нажмите «+ Добавить» или «⚡ По типовику Заказчика», чтобы сформировать спецификацию.</div>';
        updateItemsSummary(taskId, []);
        return;
      }

      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
      var isLocked = t && (['accepted','billing','paid','archived'].includes((t.macroStatus||'').toLowerCase()) || t.status === 'cancelled' || (t.stageNum != null && t.stageNum >= 8));

      var STANDARD_SOURCES = [
        '🏬 Склад компании',
        '🏬 Центральный склад',
        '🏬 Склад объекта',
        '🚚 ЭТМ',
        '🚚 Линдекс',
        '🚚 Анлан',
        '🚚 Инсистем',
        '🚚 Русский Свет',
        '🚚 ДНС / Ситилинк',
        '🛒 Закупка в розницу',
        '📦 Давальческий материал Заказчика'
      ];

      window._currentTaskItems = items;
      var childCounters = {};
      var rowNumbers = items.map(function(it, idx) {
        if (it.pos_label) return String(it.pos_label);
        if (it.parent_item_id) {
          var pId = it.parent_item_id;
          childCounters[pId] = (childCounters[pId] || 0) + 1;
          var pIdx = items.findIndex(function(x) { return Number(x.id) === Number(pId); });
          var pNum = (pIdx !== -1) ? (pIdx + 1) : '?';
          return pNum + '-' + childCounters[pId];
        }
        return String(idx + 1);
      });

      var isItemsReadonly = isWorker || !cardMobCan('items_edit');
      var canDelItem = cardMobCan('items_delete');
      if (isItemsReadonly) {
        var workerRows = items.map(function(it, idx) {
          var artPlan = it.article_plan || it.article || '';
          var manufCell = it.manufacturer
            ? '<span style="font-size:.76rem;color:var(--text)">' + escHtml(it.manufacturer) + '</span>'
            : '<span class="t3" style="font-size:.7rem">—</span>';
          var qtyVal = (it.quantity !== null && it.quantity !== undefined && it.quantity !== '') ? it.quantity : '—';
          var dispNum = it.pos_label || rowNumbers[idx] || String(idx + 1);
          var numHtml = String(dispNum).includes('-')
            ? '<span class="badge b-blue" style="font-size:.72rem;padding:1px 5px;font-weight:700">' + escHtml(dispNum) + '</span>'
            : escHtml(dispNum);

          return '<tr class="task-item-card-row" data-item-id="' + it.id + '" style="border-bottom:1px solid var(--border);font-size:.78rem">' +
            '<td class="ti-cell ti-cell-num" data-label="№" style="padding:5px 6px;font-weight:600;color:var(--text-3);text-align:center;white-space:nowrap">' + numHtml + '</td>' +
            '<td class="ti-cell ti-cell-name" data-label="Материал" style="padding:5px 6px">' +
              '<div style="font-weight:600;color:var(--text)">' + escHtml(it.work_type) + '</div>' +
              (it.demand_name && it.demand_name !== it.work_type ? ('<div style="font-size:.68rem;color:var(--text-3)">Потребность: ' + escHtml(it.demand_name) + '</div>') : '') +
              (it.comment ? ('<div style="font-size:.68rem;color:var(--text-2);margin-top:2px">💬 ' + escHtml(it.comment) + '</div>') : '') +
            '</td>' +
            '<td class="ti-cell" data-label="Артикул" style="padding:5px 6px;white-space:nowrap;font-size:.76rem">' + (artPlan ? escHtml(artPlan) : '<span class="t3">—</span>') + '</td>' +
            '<td class="ti-cell" data-label="Производитель" style="padding:5px 6px;white-space:nowrap">' + manufCell + '</td>' +
            '<td class="ti-cell ti-cell-qty" data-label="Кол-во" style="padding:5px 6px;white-space:nowrap;font-weight:700">' + escHtml(String(qtyVal)) + ' ' + escHtml(it.unit || 'шт.') + '</td>' +
            '<td class="ti-cell" data-label="Доставка" style="padding:5px 6px;white-space:nowrap;font-size:.76rem;color:var(--text-3)">' +
              (it.shipment_method ? escHtml(it.shipment_method) : '<span class="t3" style="font-size:.7rem">—</span>') +
            '</td>' +
          '</tr>';
        }).join('');

        el.innerHTML = '<div style="overflow-x:auto;max-width:100%">' +
          '<table class="task-items-table" style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
            '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border)">' +
              '<th style="padding:5px 6px;width:30px;text-align:center">№</th>' +
              '<th style="padding:5px 6px">Наименование материала</th>' +
              '<th style="padding:5px 6px;width:110px">Артикул</th>' +
              '<th style="padding:5px 6px;width:110px">Производитель</th>' +
              '<th style="padding:5px 6px;width:95px">Кол-во</th>' +
              '<th style="padding:5px 6px;width:120px">Доставка</th>' +
            '</tr></thead>' +
            '<tbody>' + workerRows + '</tbody>' +
          '</table></div>';

        updateItemsSummary(taskId, items);
        if (window.loadCardShipments) window.loadCardShipments(taskId);
        return;
      }

      var rows = items.map(function(it, idx) {
        var selectDisabled = isLocked ? ' disabled' : '';

        var artPlan = it.article_plan || it.article || '';
        var artCell = '<input type="text" class="field-input item-article-inp" id="item_art_' + it.id + '" data-item-id="' + it.id + '" value="' + escHtml(artPlan) + '" placeholder="Артикул..."' + selectDisabled + ' style="width:100%;min-width:75px;max-width:125px;padding:2px 4px;font-size:.76rem;height:24px">';

        var manufCell = it.manufacturer
          ? '<span style="font-size:.76rem;color:var(--text)">' + escHtml(it.manufacturer) + '</span>'
          : '<span class="t3" style="font-size:.7rem">—</span>';

        var curSupp = it.supplier || '';
        var curSource = it.source || (curSupp.toLowerCase().includes('склад') ? 'warehouse' : (curSupp ? 'supplier' : ''));
        var sourceBadge = '';
        if (curSource === 'warehouse') {
          sourceBadge = '<span class="badge" style="background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;font-size:.68rem;padding:1px 6px;margin-bottom:3px;display:inline-block">Склад' + (curSupp ? ': ' + escHtml(curSupp) : '') + '</span>';
        } else if (curSupp) {
          sourceBadge = '<span class="badge" style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;font-size:.68rem;padding:1px 6px;margin-bottom:3px;display:inline-block">Поставщик: ' + escHtml(curSupp) + '</span>';
        } else {
          sourceBadge = '<span class="badge" style="background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:.68rem;padding:1px 6px;margin-bottom:3px;display:inline-block">Источник не выбран</span>';
        }

        var suppOptions = '<option value="">(Не выбран)</option>' +
          '<optgroup label="Склад">' +
            '<option value="__wh_company__"' + (curSupp === 'Склад компании' ? ' selected' : '') + '>Склад компании</option>' +
            '<option value="__wh_central__"' + (curSupp === 'Центральный склад' ? ' selected' : '') + '>Центральный склад</option>' +
            '<option value="__wh_object__"' + (curSupp === 'Склад объекта' ? ' selected' : '') + '>Склад объекта</option>' +
          '</optgroup>' +
          '<optgroup label="Поставщики">';

        var activeSuppliers = (S.contractors || []).filter(function(c) {
          return c.type === 'supplier' && c.is_own !== true && c.status === 'active';
        });
        var foundSuppInActive = false;
        activeSuppliers.forEach(function(sc) {
          var isSel = (it.supplier_contractor_id && sc.id && Number(it.supplier_contractor_id) === Number(sc.id));
          if (isSel) foundSuppInActive = true;
          suppOptions += '<option value="' + sc.id + '"' + (isSel ? ' selected' : '') + '>' + escHtml(sc.name_short) + '</option>';
        });
        suppOptions += '</optgroup>';
        if (!foundSuppInActive && curSource !== 'warehouse' && (it.supplier_contractor_id || it.supplier)) {
          var histVal = it.supplier_contractor_id ? String(it.supplier_contractor_id) : (it.supplier || '');
          var histLabel = it.supplier_contractor_name || it.supplier || ('Поставщик #' + it.supplier_contractor_id);
          suppOptions = '<option value="' + escHtml(histVal) + '" selected>' + escHtml(histLabel) + ' (текущий / архив)</option>' + suppOptions;
        }

        var unitPrice = Number(it.price_contractor || it.price_customer || 0);
        var qtyVal = (it.quantity !== null && it.quantity !== undefined && it.quantity !== '') ? it.quantity : '';
        var lineSum = qtyVal !== '' ? (Number(qtyVal) * unitPrice) : (Number(it.amount_contractor || it.amount_customer || 0));
        var escTaskId = String(taskId).replace(/'/g, "\\'");

        var dispNum = it.pos_label || rowNumbers[idx] || String(idx + 1);
        var numHtml = String(dispNum).includes('-')
          ? '<span class="badge b-blue" style="font-size:.72rem;padding:1px 5px;font-weight:700">' + escHtml(dispNum) + '</span>'
          : escHtml(dispNum);
        var pAttrName = isWorker ? '' : (' data-prov="task_item:' + it.id + ':work_type"');
        var pAttrQty = isWorker ? '' : (' data-prov="task_item:' + it.id + ':quantity"');
        var pAttrPrice = isWorker ? '' : (' data-prov="task_item:' + it.id + ':price_contractor"');
        var pAttrSupp = isWorker ? '' : (' data-prov="task_item:' + it.id + ':supplier"');
        var pAttrSumCalc = isWorker ? '' : (' data-prov-calc="' + escHtml('Расчёт строки: ' + (qtyVal || 0) + ' × ' + unitPrice + ' ₽ = ' + fmtMoney(lineSum)) + '"');

        return '<tr class="task-item-card-row" data-item-id="' + it.id + '" style="border-bottom:1px solid var(--border);font-size:.78rem">' +
          '<td class="ti-cell ti-cell-chk" data-label="Выбор" style="padding:4px 6px;text-align:center">' +
            '<input type="checkbox" class="task-item-chk" value="' + it.id + '">' +
          '</td>' +
          '<td class="ti-cell ti-cell-num" data-label="№" style="padding:4px 6px;font-weight:600;color:var(--text-3);text-align:center;white-space:nowrap">' + numHtml + '</td>' +
          '<td class="ti-cell ti-cell-name" data-label="Наименование" style="padding:4px 6px;max-width:240px"' + pAttrName + '>' +
            '<div style="font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escHtml(it.work_type) + '">' + escHtml(it.work_type) + '</div>' +
            (it.demand_name && it.demand_name !== it.work_type ? ('<div style="font-size:.68rem;color:var(--text-3)" title="Исходная потребность">Потребность: ' + escHtml(it.demand_name) + '</div>') : '') +
            (it.comment ? ('<div style="font-size:.68rem;color:var(--text-2);margin-top:2px" title="Комментарий">💬 ' + escHtml(it.comment) + '</div>') : '') +
          '</td>' +
          '<td class="ti-cell" data-label="Артикул" style="padding:4px 6px;white-space:nowrap">' + artCell + '</td>' +
          '<td class="ti-cell" data-label="Производитель" style="padding:4px 6px;white-space:nowrap">' + manufCell + '</td>' +
          '<td class="ti-cell ti-cell-qty" data-label="Кол-во" style="padding:4px 6px;white-space:nowrap"' + pAttrQty + '>' +
            '<div style="display:inline-flex;align-items:center;gap:3px">' +
              '<input type="number" min="0" step="any" class="field-input" value="' + qtyVal + '" id="item_qty_' + it.id + '"' + selectDisabled + ' style="width:58px;padding:2px 4px;font-size:.78rem;font-weight:700;text-align:right;height:24px" oninput="window.calcItemRowSum(' + it.id + ')" onchange="window.updateItemInline(\'' + escTaskId + '\', ' + it.id + ', \'quantity\', this.value)">' +
              '<span style="font-size:.72rem;color:var(--text-3)">' + escHtml(it.unit || 'шт.') + '</span>' +
            '</div>' +
          '</td>' +
          '<td class="ti-cell ti-cell-price" data-label="Цена (₽)" style="padding:4px 6px;white-space:nowrap"' + pAttrPrice + '>' +
            '<input type="number" min="0" step="any" class="field-input" value="' + unitPrice + '" id="item_price_' + it.id + '"' + selectDisabled + ' style="width:72px;padding:2px 4px;font-size:.78rem;text-align:right;height:24px" oninput="window.calcItemRowSum(' + it.id + ')" onchange="window.updateItemInline(\'' + escTaskId + '\', ' + it.id + ', \'price\', this.value)">' +
          '</td>' +
          '<td class="ti-cell ti-cell-sum" data-label="Сумма" style="padding:4px 6px;white-space:nowrap">' +
            '<span id="item_sum_' + it.id + '"' + pAttrSumCalc + ' style="font-weight:700;color:var(--text)">' + fmtMoney(lineSum) + '</span>' +
          '</td>' +
          '<td class="ti-cell ti-cell-supp" data-label="Поставщик / склад" style="padding:4px 6px;min-width:140px"' + pAttrSupp + '>' +
            '<div>' + sourceBadge + '</div>' +
            '<select class="select" id="item_supplier_' + it.id + '"' + selectDisabled + ' aria-label="Поставщик / склад">' +
              suppOptions +
            '</select>' +
            (!isLocked ? ('<button type="button" class="btn btn-xs btn-ghost" data-new-supplier-task="' + escHtml(taskId) + '" data-new-supplier-row="' + it.id + '" style="font-size:.7rem;padding:1px 4px;margin-top:2px;display:inline-block">+ Новый поставщик</button>') : '') +
          '</td>' +
          '<td class="ti-cell" data-label="Доставка" style="padding:4px 6px;white-space:nowrap;font-size:.76rem;color:var(--text-3)">' +
            (it.shipment_method ? escHtml(it.shipment_method) : '<span class="t3" style="font-size:.7rem">—</span>') +
          '</td>' +
          '<td class="ti-cell ti-cell-actions" data-label="Действия" style="padding:4px 6px;text-align:right;white-space:nowrap">' +
            (!isLocked ? '<button class="btn btn-xs btn-outline" onclick="window.duplicateTaskItem(\'' + escTaskId + '\', ' + it.id + ')" title="+С Копировать строку (дублировать для быстрого ввода)" style="padding:2px 5px;font-weight:700;color:var(--blue);margin-right:2px">+С</button>' : '') +
            (!isLocked ? '<button class="btn btn-xs btn-ghost" onclick="window.openLinkCatalogModal(\'' + escTaskId + '\', ' + it.id + ', \'' + escHtml(it.work_type).replace(/'/g, "\\'") + '\')" title="📦 Привязать к справочнику ТМЦ (каталогу)" style="padding:2px 5px">📦</button> ' : '') +
            (!isLocked ? '<button class="btn btn-xs btn-ghost" onclick="openEditItemModal(\'' + escTaskId + '\',' + it.id + ')" title="✏️ Редактировать детально" style="padding:2px 5px">✏️</button> ' : '') +
            ((!isLocked && canDelItem) ? '<button class="btn btn-xs btn-ghost" style="color:var(--red);padding:2px 5px" onclick="deleteItemModal(\'' + escTaskId + '\',' + it.id + ')" title="✕ Удалить">✕</button>' : '') +
          '</td>' +
        '</tr>';
      }).join('');

      el.innerHTML = '<div style="overflow-x:auto;max-width:100%">' +
        '<table class="task-items-table" style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
          '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border)">' +
            '<th style="padding:5px 6px;width:28px;text-align:center"><input type="checkbox" id="selectAllTaskItems" title="Выбрать все на текущем экране"></th>' +
            '<th style="padding:5px 6px;width:24px;text-align:center">№</th>' +
            '<th style="padding:5px 6px">Наименование материала</th>' +
            '<th style="padding:5px 6px;width:100px">Артикул</th>' +
            '<th style="padding:5px 6px;width:100px">Производитель</th>' +
            '<th style="padding:5px 6px;width:95px">Кол-во</th>' +
            '<th style="padding:5px 6px;width:85px">Цена (₽)</th>' +
            '<th style="padding:5px 6px;width:95px">Сумма (₽)</th>' +
            '<th style="padding:5px 6px;width:160px">Источник / Поставщик</th>' +
            '<th style="padding:5px 6px;width:110px">Доставка</th>' +
            '<th style="padding:5px 6px;width:115px;text-align:right">Действия</th>' +
          '</tr></thead>' +
          '<tbody>' + rows + '</tbody>' +
        '</table></div>';

      // Привязка обработчиков событий (без inline-обработчиков)
      var bSrc = document.getElementById('batchSourceSelect');
      if (bSrc && !bSrc._hasTmcListener) {
        bSrc._hasTmcListener = true;
        bSrc.addEventListener('change', function() { window.onBatchSourceChange(this.value); });
      }
      var bApply = document.getElementById('batchApplyBtn');
      if (bApply && !bApply._hasTmcListener) {
        bApply._hasTmcListener = true;
        bApply.addEventListener('click', function() { window.applyMaterialsBatchAction(taskId); });
      }
      var bClear = document.getElementById('batchClearBtn');
      if (bClear && !bClear._hasTmcListener) {
        bClear._hasTmcListener = true;
        bClear.addEventListener('click', function() { window.clearMaterialsBatchSource(taskId); });
      }
      var bShip = document.getElementById('batchCreateShipmentBtn');
      if (bShip && !bShip._hasTmcListener) {
        bShip._hasTmcListener = true;
        bShip.addEventListener('click', function() { window.openCreateShipmentModal(taskId); });
      }
      var bNewShip = document.getElementById('btnNewShipmentFromBlock');
      if (bNewShip && !bNewShip._hasTmcListener) {
        bNewShip._hasTmcListener = true;
        bNewShip.addEventListener('click', function() { window.openCreateShipmentModal(taskId); });
      }

      var selAll = document.getElementById('selectAllTaskItems');
      if (selAll) {
        selAll.addEventListener('change', function() {
          window.toggleSelectAllTaskItems(this.checked);
        });
      }

      el.querySelectorAll('.task-item-chk').forEach(function(chk) {
        chk.addEventListener('change', window.onTaskItemCheckChange);
      });

      el.querySelectorAll('.item-article-inp').forEach(function(inp) {
        inp.addEventListener('change', function() {
          var itemId = parseInt(this.getAttribute('data-item-id'), 10);
          window.updateItemInline(taskId, itemId, 'article', this.value);
        });
        inp.addEventListener('keydown', function(e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            this.blur();
          }
        });
      });

      el.querySelectorAll('select[id^="item_supplier_"]').forEach(function(sel) {
        sel.addEventListener('change', function() {
          var itemId = parseInt(this.id.replace('item_supplier_', ''), 10);
          window.onItemSupplierChange(taskId, itemId, this.value, this);
        });
      });

      el.querySelectorAll('[data-new-supplier-task]').forEach(function(button) {
        button.addEventListener('click', function() {
          window.openNewSupplierForMaterial(button.getAttribute('data-new-supplier-task'), button.getAttribute('data-new-supplier-row'));
        });
      });

      var supplierReturn = window._supplierReturn;
      if (supplierReturn && String(supplierReturn.taskId) === String(taskId) && supplierReturn.createdSupplierId) {
        var createdSelect = document.getElementById('item_supplier_' + supplierReturn.rowKey);
        if (createdSelect) {
          var optExists = Array.from(createdSelect.options).some(function(o) { return o.value === String(supplierReturn.createdSupplierId); });
          if (!optExists) {
            var newOpt = document.createElement('option');
            newOpt.value = String(supplierReturn.createdSupplierId);
            newOpt.textContent = supplierReturn.createdSupplierName || ('Поставщик #' + supplierReturn.createdSupplierId);
            createdSelect.appendChild(newOpt);
          }
          createdSelect.value = String(supplierReturn.createdSupplierId);
          window.onItemSupplierChange(taskId, parseInt(supplierReturn.rowKey, 10), String(supplierReturn.createdSupplierId), createdSelect);
        }
        window._supplierReturn = null;
      }

      // Обновляем селект поставщиков в групповой панели
      var bSuppSel = document.getElementById('batchSupplierSelect');
      if (bSuppSel) {
        var activeSupps = (S.contractors || []).filter(function(c) {
          return c.type === 'supplier' && c.is_own !== true && c.status === 'active';
        });
        bSuppSel.innerHTML = '<option value="">-- Не менять --</option>' +
          activeSupps.map(function(s) {
            return '<option value="' + s.id + '">' + escHtml(s.name_short) + '</option>';
          }).join('');
      }

      updateItemsSummary(taskId, items);
      if (window.loadCardShipments) window.loadCardShipments(taskId);
    })
    .catch(function(err) {
      el.innerHTML = '<div class="t3" style="color:var(--red);font-size:.8rem">Ошибка загрузки позиций: ' + (err.message || err) + '</div>';
    });
}

window.calcItemRowSum = function(id) {
  var qInput = document.getElementById('item_qty_' + id);
  var pInput = document.getElementById('item_price_' + id);
  var sumEl = document.getElementById('item_sum_' + id);
  if (!qInput || !pInput || !sumEl) return;
  var rawQ = qInput.value;
  var q = (rawQ !== '' && !isNaN(Number(rawQ))) ? Number(rawQ) : 0;
  var p = parseFloat(pInput.value) || 0;
  var s = q * p;
  sumEl.textContent = fmtMoney(s);
};

window.updateItemInline = function(taskId, itemId, field, val) {
  var qInput = document.getElementById('item_qty_' + itemId);
  var pInput = document.getElementById('item_price_' + itemId);
  var rawQ = qInput ? qInput.value : (field === 'quantity' ? val : '');
  var q = (rawQ !== '' && !isNaN(Number(rawQ))) ? Number(rawQ) : null;
  var p = pInput ? (parseFloat(pInput.value) || 0) : (field === 'price' ? (parseFloat(val) || 0) : 0);
  var lineSum = q !== null ? q * p : 0;

  var postBody = {};
  if (field === 'quantity') {
    postBody.quantity = q;
    postBody.amount_customer = lineSum;
    postBody.amount_contractor = lineSum;
  } else if (field === 'price') {
    postBody.price_customer = p;
    postBody.price_contractor = p;
    postBody.amount_customer = lineSum;
    postBody.amount_contractor = lineSum;
  } else if (field === 'article') {
    postBody.article = val ? String(val).trim() : null;
    postBody.article_plan = postBody.article;
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/items/' + itemId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(postBody)
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка обновления: ' + res.error);
    if (typeof showToast === 'function') showToast('✓ Сохранено', 'success');
    api('/tasks/' + encodeURIComponent(taskId) + '/items').then(function(items) {
      updateItemsSummary(taskId, items);
      if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
    });
  })
  .catch(function(err) {
    alert('Ошибка сохранения: ' + (err.message || err));
  });
};

window.onItemSupplierChange = function(taskId, itemId, val, selEl) {
  var payload = {};
  if (val === '__wh_company__' || val === '__wh_central__' || val === '__wh_object__') {
    var whNames = {
      '__wh_company__': 'Склад компании',
      '__wh_central__': 'Центральный склад',
      '__wh_object__': 'Склад объекта'
    };
    payload.source = 'warehouse';
    payload.supplier = whNames[val] || 'Склад';
    payload.supplier_contractor_id = null;
  } else if (val && !isNaN(parseInt(val, 10))) {
    var scId = parseInt(val, 10);
    var found = (S.contractors || []).find(function(c) { return c.id === scId; });
    payload.source = 'supplier';
    payload.supplier_contractor_id = scId;
    payload.supplier = found ? (found.name_short || found.name) : null;
  } else if (!val) {
    payload.source = null;
    payload.supplier = null;
    payload.supplier_contractor_id = null;
  } else {
    // Историческое/архивное сохраненное значение
    payload.source = val.toLowerCase().includes('склад') ? 'warehouse' : 'supplier';
    payload.supplier = val;
    payload.supplier_contractor_id = null;
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/items/' + itemId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка сохранения поставщика: ' + res.error);
    if (typeof showToast === 'function') showToast('✓ Источник поставки сохранен: ' + (payload.supplier || 'Не назначен'), 'success');
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
  })
  .catch(function(err) {
    alert('Ошибка обновления поставщика: ' + (err.message || err));
  });
};

window.toggleSelectAllTaskItems = function(checked) {
  var chks = document.querySelectorAll('.task-item-chk');
  chks.forEach(function(chk) { chk.checked = checked; });
  window.onTaskItemCheckChange();
};

window.onTaskItemCheckChange = function() {
  var chks = document.querySelectorAll('.task-item-chk:checked');
  var bar = document.getElementById('materialsGroupActionBar');
  var countEl = document.getElementById('batchSelectedCount');
  var allChks = document.querySelectorAll('.task-item-chk');
  var selectAllEl = document.getElementById('selectAllTaskItems');

  if (countEl) countEl.textContent = String(chks.length);
  if (bar) {
    bar.style.display = chks.length > 0 ? 'flex' : 'none';
  }
  if (selectAllEl) {
    selectAllEl.checked = (allChks.length > 0 && chks.length === allChks.length);
  }
};

window.onBatchSourceChange = function(sourceVal) {
  var suppSel = document.getElementById('batchSupplierSelect');
  if (!suppSel) return;
  if (sourceVal === 'warehouse') {
    suppSel.value = '';
    suppSel.disabled = true;
  } else {
    suppSel.disabled = false;
  }
};

window.applyMaterialsBatchAction = function(taskId) {
  var chks = document.querySelectorAll('.task-item-chk:checked');
  if (!chks.length) return alert('Выберите хотя бы одну позицию для групповой операции');

  var ids = Array.from(chks).map(function(c) { return parseInt(c.value, 10); }).filter(Boolean);
  var srcSel = document.getElementById('batchSourceSelect');
  var suppSel = document.getElementById('batchSupplierSelect');
  var shipInput = document.getElementById('batchShipmentMethod');

  var sourceVal = srcSel ? srcSel.value : '';
  var suppIdVal = suppSel && suppSel.value ? parseInt(suppSel.value, 10) : null;
  var shipMethodVal = shipInput ? shipInput.value.trim() : '';

  if (!sourceVal && !suppIdVal && !shipMethodVal) {
    return alert('Укажите источник, поставщика или способ доставки для применения');
  }

  var payload = {
    ids: ids,
    source: sourceVal || (suppIdVal ? 'supplier' : undefined),
    supplier_contractor_id: suppIdVal || undefined,
    shipment_method: shipMethodVal || undefined
  };

  var btnApply = document.getElementById('batchApplyBtn');
  var btnClear = document.getElementById('batchClearBtn');
  if (btnApply) { btnApply.disabled = true; btnApply.textContent = '⏳ Применение...'; }
  if (btnClear) { btnClear.disabled = true; }

  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + S.token
    },
    body: JSON.stringify(payload)
  })
  .then(function(r) { return r.json().then(function(d) { return { status: r.status, data: d }; }); })
  .then(function(res) {
    if (res.status >= 400 || (res.data && res.data.error)) {
      alert('Ошибка групповой операции: ' + (res.data && res.data.error ? res.data.error : 'HTTP ' + res.status));
      if (btnApply) { btnApply.disabled = false; btnApply.textContent = 'Применить'; }
      if (btnClear) { btnClear.disabled = false; }
      return;
    }
    if (typeof showToast === 'function') showToast('✓ Групповые изменения применены (' + ids.length + ' поз.)', 'success');
    var bar = document.getElementById('materialsGroupActionBar');
    if (bar) bar.style.display = 'none';
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
  })
  .catch(function(err) {
    alert('Ошибка сети: ' + (err.message || err));
    if (btnApply) { btnApply.disabled = false; btnApply.textContent = 'Применить'; }
    if (btnClear) { btnClear.disabled = false; }
  });
};

window.clearMaterialsBatchSource = async function(taskId) {
  var chks = document.querySelectorAll('.task-item-chk:checked');
  if (!chks.length) return alert('Выберите хотя бы одну позицию для очистки источника');

  var ids = Array.from(chks).map(function(c) { return parseInt(c.value, 10); }).filter(Boolean);
  if (!await confirmAction('Очистить источник и поставщика для ' + ids.length + ' позиций?')) return;

  var btnApply = document.getElementById('batchApplyBtn');
  var btnClear = document.getElementById('batchClearBtn');
  if (btnApply) { btnApply.disabled = true; }
  if (btnClear) { btnClear.disabled = true; btnClear.textContent = '⏳ Очистка...'; }

  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + S.token
    },
    body: JSON.stringify({ ids: ids, clear_source: true })
  })
  .then(function(r) { return r.json().then(function(d) { return { status: r.status, data: d }; }); })
  .then(function(res) {
    if (res.status >= 400 || (res.data && res.data.error)) {
      alert('Ошибка очистки источника: ' + (res.data && res.data.error ? res.data.error : 'HTTP ' + res.status));
      if (btnApply) { btnApply.disabled = false; }
      if (btnClear) { btnClear.disabled = false; btnClear.textContent = 'Очистить источник'; }
      return;
    }
    if (typeof showToast === 'function') showToast('✓ Источник очищен для ' + ids.length + ' поз.', 'success');
    var bar = document.getElementById('materialsGroupActionBar');
    if (bar) bar.style.display = 'none';
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
  })
  .catch(function(err) {
    alert('Ошибка сети: ' + (err.message || err));
    if (btnApply) { btnApply.disabled = false; }
    if (btnClear) { btnClear.disabled = false; btnClear.textContent = 'Очистить источник'; }
  });
};

window.duplicateTaskItem = function(taskId, itemId) {
  api('/tasks/' + encodeURIComponent(taskId) + '/items/' + itemId + '/duplicate', {
    method: 'POST'
  })
  .then(function(res) {
    if (res.error) return alert('Ошибка дублирования позиции: ' + res.error);
    if (typeof showToast === 'function') showToast('✓ Позиция продублирована для разделения по источникам', 'success');
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
  })
  .catch(function(err) {
    alert('Ошибка дублирования: ' + (err.message || err));
  });
};

window.duplicateLastTaskItem = function(taskId) {
  var checkedChks = document.querySelectorAll('#taskItemsList .task-item-chk:checked');
  var targetId = null;
  if (checkedChks && checkedChks.length > 0) {
    targetId = checkedChks[0].value;
  } else {
    var rows = document.querySelectorAll('#taskItemsList tr[data-item-id]');
    if (!rows || !rows.length) return alert('Нет строк для копирования');
    var lastRow = rows[rows.length - 1];
    targetId = lastRow.getAttribute('data-item-id');
  }
  if (!targetId) return alert('Идентификатор строки для копирования не найден');
  window.duplicateTaskItem(taskId, targetId);
};

window._cardItemsTotal = 0;
window._cardDeliveryCost = 0;
window._activeSourceFilter = null;
window._activeDeliveryFilter = '';

window.updateTotalWithDelivery = function() {
  var tmc = window._cardItemsTotal || 0;
  var del = window._cardDeliveryCost || 0;
  var tot = tmc + del;
  var itemsCnt = Array.isArray(window._currentTaskItems) ? window._currentTaskItems.length : 0;
  var contEl = document.getElementById('cardSummaryCont');
  if (contEl) {
    contEl.textContent = fmtMoney(tmc);
    contEl.setAttribute('data-prov-calc', 'Сумма по ' + itemsCnt + ' поз. спецификации = ' + fmtMoney(tmc));
  }
  var delEl = document.getElementById('cardSummaryDelivery');
  if (delEl) {
    delEl.textContent = fmtMoney(del);
    delEl.setAttribute('data-prov-calc', 'Сумма стоимости доставок по отгрузкам и позициям = ' + fmtMoney(del));
  }
  var el = document.getElementById('cardSummaryTotalWithDelivery');
  if (el) {
    el.textContent = fmtMoney(tot);
    el.setAttribute('data-prov-calc', 'ИТОГО = ТМЦ (' + fmtMoney(tmc) + ') + Доставка (' + fmtMoney(del) + ')');
  }
  var footEl = document.getElementById('cardFooterTotalAmount');
  if (footEl && !window._activeSourceFilter && !window._activeDeliveryFilter) {
    footEl.textContent = fmtMoney(tot);
    footEl.setAttribute('data-prov-calc', 'ИТОГО = ТМЦ (' + fmtMoney(tmc) + ') + Доставка (' + fmtMoney(del) + ')');
  }
  if (typeof window.applyProvenanceMarkers === 'function' && typeof S !== 'undefined' && S.cardId) {
    window.applyProvenanceMarkers(S.cardId);
  }
};

window.applyItemsTableFilters = function() {
  var currentSource = window._activeSourceFilter;
  var currentDel = window._activeDeliveryFilter || '';

  var ordersBar = document.getElementById('cardContractorOrdersBar');
  if (ordersBar) {
    ordersBar.querySelectorAll('.filter-source-badge').forEach(function(b) {
      var bType = b.getAttribute('data-filter-type');
      var bVal = b.getAttribute('data-filter-val');
      var isActive = false;
      if (!currentSource && bType === 'all') isActive = true;
      else if (currentSource && currentSource.type === bType && currentSource.val === bVal) isActive = true;
      if (isActive) {
        b.style.outline = '2px solid var(--blue, #2563eb)';
        b.style.outlineOffset = '1px';
      } else {
        b.style.outline = 'none';
      }
    });
  }

  var rows = document.querySelectorAll('#taskItemsList tbody tr[data-item-id]');
  var visibleCount = 0;
  var visibleSum = 0;

  rows.forEach(function(tr) {
    var itemId = tr.getAttribute('data-item-id');
    var it = (window._currentTaskItems || []).find(function(x) { return String(x.id) === String(itemId); });
    if (!it) {
      tr.style.display = '';
      return;
    }

    var matchSource = true;
    if (currentSource) {
      var itSrc = it.source || (it.supplier && it.supplier.toLowerCase().includes('склад') ? 'warehouse' : (it.supplier ? 'supplier' : ''));
      if (currentSource.type === 'source') {
        if (currentSource.val === 'unset') {
          matchSource = (!itSrc || itSrc === 'unset');
        } else {
          matchSource = (itSrc === currentSource.val);
        }
      } else if (currentSource.type === 'supplier') {
        var itSupp = it.supplier_contractor_name || it.supplier || '';
        matchSource = (itSupp === currentSource.val);
      }
    }

    var matchDel = true;
    if (currentDel) {
      matchDel = (it.shipment_method === currentDel);
    }

    if (matchSource && matchDel) {
      tr.style.display = '';
      visibleCount++;
      var p = Number(it.price_contractor || it.price_customer || 0);
      var q = (it.quantity !== null && it.quantity !== undefined && it.quantity !== '') ? Number(it.quantity) : 0;
      visibleSum += (q * p);
    } else {
      tr.style.display = 'none';
    }
  });

  var footEl = document.getElementById('cardFooterTotalAmount');
  if (footEl) {
    if (currentSource || currentDel) {
      footEl.textContent = fmtMoney(visibleSum) + ' (отфильтровано ' + visibleCount + ' поз.)';
    } else {
      var tmc = window._cardItemsTotal || 0;
      var del = window._cardDeliveryCost || 0;
      footEl.textContent = fmtMoney(tmc + del);
    }
  }
};

function updateItemsSummary(taskId, items) {
  var countBadge = document.getElementById('cardItemsCountBadge');
  if (countBadge) countBadge.textContent = (items ? items.length : 0) + ' позиций';
  var tabBadge = document.getElementById('cardTabItemsBadge');
  if (tabBadge) tabBadge.textContent = (items && items.length) ? String(items.length) : '';

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  var defaultContr = t ? (t.contractor || (t.subcontract && t.subcontract.contractor_name) || '') : '';

  var totalCust = 0, totalCont = 0;
  var contractorsMap = {};

  (items || []).forEach(function(it) {
    totalCust += Number(it.amount_customer) || 0;
    totalCont += Number(it.amount_contractor) || 0;
    var cName = it.contractor_name || defaultContr;
    if (!cName && it.contractor_id) {
      var found = (S.contractors || []).find(function(c) { return c.id === it.contractor_id; });
      if (found) cName = found.name_short;
    }
    if (cName) {
      contractorsMap[cName] = (contractorsMap[cName] || 0) + 1;
    }
  });

  window._cardItemsTotal = totalCont;
  window.updateTotalWithDelivery();
  if (typeof window.updateMobileHubCache === 'function') {
    window.updateMobileHubCache(taskId, { items: items || [], tmcTotal: totalCont, tmcCustTotal: totalCust });
  }

  var margin = totalCust - totalCont;
  var marginPct = totalCust > 0 ? Math.round((margin / totalCust) * 100) : 0;

  var custEl = document.getElementById('cardSummaryCust');
  if (custEl) {
    custEl.textContent = fmtMoney(totalCust);
    custEl.setAttribute('data-prov-calc', 'Сумма для Заказчика по позициям спецификации = ' + fmtMoney(totalCust));
  }

  var contEl = document.getElementById('cardSummaryCont');
  if (contEl) contEl.textContent = fmtMoney(totalCont);

  var marginEl = document.getElementById('cardSummaryMargin');
  if (marginEl) {
    marginEl.textContent = fmtMoney(margin) + ' (' + marginPct + '%)';
    marginEl.style.color = margin >= 0 ? 'var(--green)' : 'var(--red)';
    marginEl.setAttribute('data-prov-calc', 'Маржа ТМЦ = Заказчик (' + fmtMoney(totalCust) + ') − Себестоимость (' + fmtMoney(totalCont) + ')');
  }
  if (typeof window.applyProvenanceMarkers === 'function') {
    window.applyProvenanceMarkers(taskId);
  }

  // Обновляем селект способов доставки
  var delSel = document.getElementById('itemsFilterDelivery');
  if (delSel) {
    var curDelVal = window._activeDeliveryFilter || '';
    var methods = [];
    (items || []).forEach(function(it) {
      if (it.shipment_method && !methods.includes(it.shipment_method)) {
        methods.push(it.shipment_method);
      }
    });
    delSel.innerHTML = '<option value="">-- Способ доставки: Все --</option>' +
      methods.map(function(m) {
        return '<option value="' + escHtml(m) + '"' + (m === curDelVal ? ' selected' : '') + '>' + escHtml(m) + '</option>';
      }).join('');
    if (!delSel._hasFilterListener) {
      delSel._hasFilterListener = true;
      delSel.addEventListener('change', function() {
        window._activeDeliveryFilter = this.value;
        window.applyItemsTableFilters();
      });
    }
  }

  // Комплектация по источникам поставки (с выводом сумм в рублях)
  var ordersBar = document.getElementById('cardContractorOrdersBar');
  if (ordersBar) {
    var sourceStats = {
      unset: { count: 0, amount: 0 },
      warehouse: { count: 0, amount: 0 },
      suppliers: {}
    };

    (items || []).forEach(function(it) {
      var linePrice = Number(it.price_contractor || it.price_customer || 0);
      var lineQty = (it.quantity !== null && it.quantity !== undefined && it.quantity !== '') ? Number(it.quantity) : 0;
      var lineAmt = lineQty * linePrice;

      var src = it.source || (it.supplier && it.supplier.toLowerCase().includes('склад') ? 'warehouse' : (it.supplier ? 'supplier' : ''));
      if (!src || src === 'unset') {
        sourceStats.unset.count++;
        sourceStats.unset.amount += lineAmt;
      } else if (src === 'warehouse') {
        sourceStats.warehouse.count++;
        sourceStats.warehouse.amount += lineAmt;
      } else {
        var suppName = it.supplier_contractor_name || it.supplier || 'Поставщик';
        if (!sourceStats.suppliers[suppName]) {
          sourceStats.suppliers[suppName] = { count: 0, amount: 0 };
        }
        sourceStats.suppliers[suppName].count++;
        sourceStats.suppliers[suppName].amount += lineAmt;
      }
    });

    var badges = [];
    badges.push('<span class="badge filter-source-badge" data-filter-type="all" style="cursor:pointer;background:#f1f5f9;border:1px solid #cbd5e1;color:var(--text);padding:3px 8px;font-size:.74rem;font-weight:700" title="Показать все строки">Все (' + (items ? items.length : 0) + ' поз. • ' + fmtMoney(totalCont) + ')</span>');

    if (sourceStats.warehouse.count > 0) {
      badges.push('<span class="badge filter-source-badge" data-filter-type="source" data-filter-val="warehouse" style="cursor:pointer;background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:3px 8px;font-size:.74rem;font-weight:600" title="Фильтровать по складу">Склад (' + sourceStats.warehouse.count + ' поз. • ' + fmtMoney(sourceStats.warehouse.amount) + ')</span>');
    }
    Object.keys(sourceStats.suppliers).forEach(function(sName) {
      var st = sourceStats.suppliers[sName];
      badges.push('<span class="badge filter-source-badge" data-filter-type="supplier" data-filter-val="' + escHtml(sName) + '" style="cursor:pointer;background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;padding:3px 8px;font-size:.74rem;font-weight:600" title="Фильтровать по поставщику ' + escHtml(sName) + '">Поставщик: ' + escHtml(sName) + ' (' + st.count + ' поз. • ' + fmtMoney(st.amount) + ')</span>');
    });
    if (sourceStats.unset.count > 0) {
      badges.push('<span class="badge filter-source-badge" data-filter-type="source" data-filter-val="unset" style="cursor:pointer;background:#fffbeb;border:1px solid #fde68a;color:#92400e;padding:3px 8px;font-size:.74rem;font-weight:600" title="Позиции без назначенного источника">Источник не выбран (' + sourceStats.unset.count + ' поз. • ' + fmtMoney(sourceStats.unset.amount) + ')</span>');
    }

    ordersBar.innerHTML = '<span style="font-weight:600;color:var(--text-3);margin-right:2px">Источники:</span> ' + badges.join(' ');

    ordersBar.querySelectorAll('.filter-source-badge').forEach(function(badge) {
      badge.addEventListener('click', function() {
        var fType = this.getAttribute('data-filter-type');
        var fVal = this.getAttribute('data-filter-val');
        if (fType === 'all') {
          window._activeSourceFilter = null;
        } else if (window._activeSourceFilter && window._activeSourceFilter.type === fType && window._activeSourceFilter.val === fVal) {
          window._activeSourceFilter = null;
        } else {
          window._activeSourceFilter = { type: fType, val: fVal };
        }
        window.applyItemsTableFilters();
      });
    });
  }

  window.applyItemsTableFilters();
}

window.openLinkCatalogModal = function(taskId, itemId, currentName) {
  var oldM = document.getElementById('_link_catalog_modal');
  if (oldM) oldM.remove();

  var modal = document.createElement('div');
  modal.id = '_link_catalog_modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = '<div class="modal-box" style="max-width:620px;width:95%;border-radius:10px;padding:20px">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">' +
      '<div style="display:flex;align-items:center;gap:8px">' +
        '<span style="font-size:1.3rem">📦</span>' +
        '<div>' +
          '<h3 style="margin:0;font-size:1.05rem;color:var(--text)">Привязка позиции к справочнику ТМЦ</h3>' +
          '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">Выберите товар из каталога для подстановки артикула, единицы и цены</div>' +
        '</div>' +
      '</div>' +
      '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_link_catalog_modal\').remove()" style="font-size:1.1rem;padding:2px 8px">✕</button>' +
    '</div>' +
    '<div style="background:var(--bg);padding:8px 10px;border-radius:6px;border:1px solid var(--border);margin-bottom:12px;font-size:.78rem">' +
      'Текущая строка: <b>' + escHtml(currentName || '—') + '</b>' +
    '</div>' +
    '<input type="text" id="_link_catalog_search" class="inp" placeholder="🔍 Поиск по названию, артикулу или производителю каталога..." style="width:100%;padding:6px 10px;font-size:.82rem;margin-bottom:10px" oninput="window._filterLinkCatalogList()">' +
    '<div id="_link_catalog_list" style="max-height:280px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;background:var(--card,#fff)">' +
      '<div style="padding:16px;text-align:center;color:var(--text-3);font-size:.8rem"><div class="spin" style="margin:0 auto 6px;width:18px;height:18px"></div>Загрузка каталога материалов…</div>' +
    '</div>' +
    '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_link_catalog_modal\').remove()">Отмена</button>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  api('/materials').then(function(catalog) {
    window._cachedCatalogMaterials = (catalog || []).filter(function(m) { return m.is_active !== false; });
    window._curLinkTaskId = taskId;
    window._curLinkItemId = itemId;
    window._filterLinkCatalogList();
    setTimeout(function() {
      var sInp = document.getElementById('_link_catalog_search');
      if (sInp) sInp.focus();
    }, 100);
  }).catch(function(err) {
    var listEl = document.getElementById('_link_catalog_list');
    if (listEl) listEl.innerHTML = '<div style="padding:12px;color:var(--red);font-size:.8rem">Ошибка загрузки справочника: ' + (err.message || err) + '</div>';
  });
};

window._filterLinkCatalogList = function() {
  var listEl = document.getElementById('_link_catalog_list');
  if (!listEl) return;
  var qInp = document.getElementById('_link_catalog_search');
  var q = qInp ? qInp.value.toLowerCase().trim() : '';
  var all = window._cachedCatalogMaterials || [];
  var filtered = all.filter(function(m) {
    if (m.is_active === false) return false;
    if (!q) return true;
    return (m.name && m.name.toLowerCase().includes(q)) ||
           (m.code && m.code.toLowerCase().includes(q)) ||
           (m.manufacturer && m.manufacturer.toLowerCase().includes(q)) ||
           (m.category && m.category.toLowerCase().includes(q));
  });

  if (!filtered.length) {
    listEl.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-3);font-size:.8rem">В каталоге ничего не найдено по запросу «' + escHtml(q) + '»</div>';
    return;
  }

  listEl.innerHTML = filtered.slice(0, 50).map(function(m) {
    var details = [];
    if (m.code) details.push('Арт: <b>' + escHtml(m.code) + '</b>');
    if (m.manufacturer) details.push('Производитель: <b>' + escHtml(m.manufacturer) + '</b>');
    details.push('Ед: ' + escHtml(m.unit || 'шт'));
    if (m.price_default) details.push('Базовая цена: ' + m.price_default + ' ₽');

    return '<div style="padding:8px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;cursor:pointer;gap:8px" onmouseover="this.style.background=\'var(--bg)\'" onmouseout="this.style.background=\'\'" onclick="window._applyCatalogLink(' + m.id + ')">' +
      '<div style="min-width:0">' +
        '<div style="font-weight:600;font-size:.82rem;color:var(--text)">' + escHtml(m.name) + '</div>' +
        '<div style="font-size:.72rem;color:var(--text-3)">' + details.join(' · ') + '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-xs btn-outline" style="white-space:nowrap;padding:2px 8px;font-size:.72rem">Выбрать ↵</button>' +
    '</div>';
  }).join('');
};

window._applyCatalogLink = function(catalogId) {
  var all = window._cachedCatalogMaterials || [];
  var m = all.find(function(x) { return x.id === catalogId; });
  if (!m) return;
  var taskId = window._curLinkTaskId;
  var itemId = window._curLinkItemId;

  api('/tasks/' + encodeURIComponent(taskId) + '/materials/' + encodeURIComponent(itemId) + '/bind', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ material_id: catalogId })
  }).then(function(res) {
    if (res && res.error) {
      alert('Ошибка привязки каталога: ' + res.error);
      return;
    }
    var modal = document.getElementById('_link_catalog_modal');
    if (modal) modal.remove();
    if (typeof showToast === 'function') showToast('✓ Позиция привязана к каталогу ТМЦ: ' + m.name, 'success');
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
  }).catch(function(err) {
    alert('Ошибка привязки каталога: ' + (err.message || err));
  });
};

// ─── ФУНКЦИИ УПРАВЛЕНИЯ И ОТОБРАЖЕНИЯ ОТГРУЗОК (Задачи 5.1–5.4) ────────────

window.loadCardShipments = function(taskId) {
  var container = document.getElementById('shipmentsListContainer');
  var badge = document.getElementById('cardShipmentsCountBadge');
  if (!container) return;
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());

  var bNew = document.getElementById('btnNewShipmentFromBlock');
  if (bNew && !bNew._hasTmcListener) {
    bNew._hasTmcListener = true;
    bNew.addEventListener('click', function() { window.openCreateShipmentModal(taskId); });
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/shipments')
    .then(function(list) {
      if (!Array.isArray(list)) list = [];
      if (badge) badge.textContent = list.length + ' отгрузок';

      var totalDelivery = 0;
      list.forEach(function(s) {
        if (s.status !== 'cancelled') {
          totalDelivery += Number(s.delivery_cost) || 0;
        }
      });
      window._cardDeliveryCost = totalDelivery;
      if (typeof window.updateTotalWithDelivery === 'function') {
        window.updateTotalWithDelivery();
      }
      if (typeof window.updateMobileHubCache === 'function') {
        window.updateMobileHubCache(taskId, { shipments: list, deliveryTotal: totalDelivery });
      }

      if (!list.length) {
        container.innerHTML = isWorker
          ? '<div class="t3" style="padding:.6rem 0;font-size:.82rem">Отгрузки по заявке пока не формировались.</div>'
          : '<div class="t3" style="padding:.6rem 0;font-size:.82rem">Отгрузки по заявке пока не формировались. Выберите строки в спецификации комплектации и нажмите «🚚 Сформировать отгрузку».</div>';
        return;
      }

      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
      var isLogistAccepted = Boolean((t.rawData && t.rawData.tmcLogistAccepted) || (t.raw_data && t.raw_data.tmcLogistAccepted) || t.tmcLogistAccepted);
      var userRole = S.user ? String(S.user.role || '').toLowerCase() : '';
      var canAcceptShipment = !isLogistAccepted && (
        (typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive())
          ? cardMobCan('shipments_accept')
          : ['worker', 'foreman', 'contractor', 'subcontractor', 'installer', 'master', 'admin', 'director', 'manager', 'to_engineer'].includes(userRole)
      );

      var rowsHtml = list.map(function(s) {
        var statusBadge = '';
        if (s.status === 'shipped') {
          statusBadge = '<span class="badge b-blue" style="font-size:.72rem">🚚 Отгружено</span>';
        } else if (s.status === 'accepted') {
          statusBadge = '<span class="badge b-green" style="font-size:.72rem">✓ Принято</span>';
        } else if (s.status === 'accepted_discrepancy') {
          statusBadge = '<span class="badge b-amber" style="font-size:.72rem">⚠️ С расхожд.</span>';
        } else {
          statusBadge = '<span class="badge b-amber" style="font-size:.72rem">📝 Черновик</span>';
        }

        var dateStr = s.shipment_date ? String(s.shipment_date).slice(0, 10) : '—';
        var carrierStr = s.carrier ? escHtml(s.carrier) : '—';
        var whoStr = '';
        if (s.status === 'accepted' || s.status === 'accepted_discrepancy') {
          whoStr = 'Принял: <b>' + escHtml(s.accepter_name || s.accepted_by_name || 'Подрядчик') + '</b>';
        } else if (s.status === 'shipped') {
          whoStr = 'Отправил: <b>' + escHtml(s.shipped_by_name || s.created_by_name || 'Пользователь') + '</b>';
        } else {
          whoStr = 'Создал: <b>' + escHtml(s.created_by_name || 'Пользователь') + '</b>';
        }

        var waybillStr = s.waybill_number ? escHtml(s.waybill_number) : '—';
        var itemsSumStr = typeof fmtMoney === 'function' ? fmtMoney(s.items_amount || 0) : ((s.items_amount || 0) + ' ₽');
        var delivSumStr = Number(s.delivery_cost) ? (typeof fmtMoney === 'function' ? fmtMoney(s.delivery_cost) : (s.delivery_cost + ' ₽')) : '0 ₽';

        var actionsHtml = '<button type="button" class="btn btn-xs btn-outline btn-view-shipment" data-shipment-id="' + s.id + '">👁️ Просмотр</button>';
        actionsHtml += ' <button type="button" class="btn btn-xs btn-outline btn-export-shipment" data-shipment-id="' + s.id + '" style="margin-left:3px" title="Скачать Excel отгрузки">📥 XLSX</button>';
        if (s.status === 'shipped' && canAcceptShipment) {
          actionsHtml += ' <button type="button" class="btn btn-xs btn-primary btn-accept-shipment" data-shipment-id="' + s.id + '" style="margin-left:3px">✍️ Принять</button>';
        } else if (s.status === 'draft' && !isWorker && cardMobCan('shipments_edit')) {
          actionsHtml += ' <button type="button" class="btn btn-xs btn-outline btn-edit-shipment" data-shipment-id="' + s.id + '" style="margin-left:3px">✏️</button>';
          actionsHtml += ' <button type="button" class="btn btn-xs btn-ghost btn-del-shipment" data-shipment-id="' + s.id + '" style="color:var(--red);margin-left:3px" title="Удалить черновик">🗑️</button>';
        }
        if (['admin', 'director'].includes(userRole) && ['shipped', 'accepted', 'accepted_discrepancy'].includes(s.status)) {
          actionsHtml += ' <button type="button" class="btn btn-xs btn-ghost btn-rollback-shipment" data-shipment-id="' + s.id + '" style="color:var(--orange);margin-left:3px;font-weight:700" title="↩️ Откатить статус (Администратор)">↩️ Откатить (Админ)</button>';
        }

        return '<tr style="border-bottom:1px solid var(--border);font-size:.78rem">' +
          '<td style="padding:5px 6px;font-weight:700;color:var(--text)"' + (isWorker ? '' : ' data-prov="shipment:' + s.id + ':shipment_number"') + '>' + escHtml(s.shipment_number) + '</td>' +
          '<td style="padding:5px 6px;font-family:monospace;font-size:.75rem"' + (isWorker ? '' : ' data-prov="shipment:' + s.id + ':waybill_number"') + '>' + waybillStr + '</td>' +
          '<td style="padding:5px 6px;white-space:nowrap"' + (isWorker ? '' : ' data-prov="shipment:' + s.id + ':shipment_date"') + '>' + escHtml(dateStr) + '</td>' +
          '<td style="padding:5px 6px"' + (isWorker ? '' : ' data-prov="shipment:' + s.id + ':carrier"') + '>' + carrierStr + '</td>' +
          '<td style="padding:5px 6px;white-space:nowrap"' + (isWorker ? '' : ' data-prov="shipment:' + s.id + ':status"') + '>' + statusBadge + '</td>' +
          (!isWorker ? '<td style="padding:5px 6px;text-align:right;font-weight:600" data-prov-calc="' + escHtml('Сумма по позициям отгрузки (' + (s.items_count || 0) + ' поз.) = ' + itemsSumStr) + '">' + itemsSumStr + '</td>' : '') +
          (!isWorker ? '<td style="padding:5px 6px;text-align:right;color:var(--text-2)" data-prov="shipment:' + s.id + ':delivery_cost">' + delivSumStr + '</td>' : '') +
          '<td style="padding:5px 6px;font-size:.74rem;color:var(--text-2)">' + whoStr + '</td>' +
          '<td style="padding:5px 6px;text-align:center;font-weight:600">' + (s.items_count || 0) + '</td>' +
          '<td style="padding:5px 6px;text-align:right;white-space:nowrap">' + actionsHtml + '</td>' +
        '</tr>';
      }).join('');

      var mobileCardsHtml = list.map(function(s) {
        var statusBadge = '';
        if (s.status === 'shipped') {
          statusBadge = '<span class="badge b-blue" style="font-size:.68rem;display:inline-flex;align-items:center;gap:3px">' + uiIcon('truck', 'se-ic-xs') + ' В пути</span>';
        } else if (s.status === 'accepted') {
          statusBadge = '<span class="badge b-green" style="font-size:.68rem">✓ Принято</span>';
        } else if (s.status === 'accepted_discrepancy') {
          statusBadge = '<span class="badge b-amber" style="font-size:.68rem;display:inline-flex;align-items:center;gap:3px">' + uiIcon('alert', 'se-ic-xs') + ' Расхожд.</span>';
        } else {
          statusBadge = '<span class="badge b-amber" style="font-size:.68rem;display:inline-flex;align-items:center;gap:3px">' + uiIcon('document', 'se-ic-xs') + ' Черновик</span>';
        }

        var rawD = s.shipment_date ? String(s.shipment_date).slice(0, 10) : '';
        var shortDt = rawD && rawD.indexOf('-') !== -1
          ? (rawD.slice(8, 10) + '.' + rawD.slice(5, 7) + '.' + rawD.slice(2, 4))
          : (rawD || '—');
        var ttnStr = s.waybill_number ? escHtml(s.waybill_number) : 'б/н';
        var cntStr = (s.items_count || 0) + ' поз.';
        var carrierPart = s.carrier ? (' · ' + escHtml(s.carrier)) : '';
        var sumPart = (!isWorker && Number(s.items_amount || 0) > 0)
          ? (' · ' + (typeof fmtMoney === 'function' ? fmtMoney(s.items_amount) : (s.items_amount + ' ₽')) + (Number(s.delivery_cost) ? (' (+дост. ' + fmtMoney(s.delivery_cost) + ')') : ''))
          : '';
        var whoLabel = '';
        if (s.status === 'accepted' || s.status === 'accepted_discrepancy') {
          whoLabel = 'Принял: ' + escHtml(s.accepter_name || s.accepted_by_name || 'Подрядчик');
        } else if (s.status === 'shipped') {
          whoLabel = 'Отправил: ' + escHtml(s.shipped_by_name || s.created_by_name || 'Логист');
        } else {
          whoLabel = 'Создал: ' + escHtml(s.created_by_name || 'Пользователь');
        }

        var mobBtns = '<button type="button" class="btn btn-xs btn-outline mob-ship-btn btn-view-shipment" data-shipment-id="' + s.id + '">' + uiIcon('eye', 'se-ic-xs') + ' Просмотр</button>' +
          '<button type="button" class="btn btn-xs btn-outline mob-ship-btn btn-export-shipment" data-shipment-id="' + s.id + '" title="Скачать Excel отгрузки">' + uiIcon('download', 'se-ic-xs') + ' XLSX</button>';
        if (s.status === 'shipped' && canAcceptShipment) {
          mobBtns += '<button type="button" class="btn btn-xs btn-primary mob-ship-btn is-primary btn-accept-shipment" data-shipment-id="' + s.id + '">' + uiIcon('edit', 'se-ic-xs') + ' Принять</button>';
        } else if (s.status === 'draft' && !isWorker && cardMobCan('shipments_edit')) {
          mobBtns += '<button type="button" class="btn btn-xs btn-outline mob-ship-btn is-icon btn-edit-shipment" data-shipment-id="' + s.id + '" title="Редактировать">' + uiIcon('edit', 'se-ic-xs') + '</button>';
          mobBtns += '<button type="button" class="btn btn-xs btn-outline mob-ship-btn is-icon is-danger btn-del-shipment" data-shipment-id="' + s.id + '" title="Удалить черновик">' + uiIcon('trash', 'se-ic-xs') + '</button>';
        }
        if (['admin', 'director'].includes(userRole) && ['shipped', 'accepted', 'accepted_discrepancy'].includes(s.status)) {
          mobBtns += '<button type="button" class="btn btn-xs btn-outline mob-ship-btn is-icon is-warn btn-rollback-shipment" data-shipment-id="' + s.id + '" title="Откатить статус">' + uiIcon('undo', 'se-ic-xs') + '</button>';
        }

        return '<article class="mob-ship-card' + (s.status === 'shipped' ? ' is-waiting' : '') + '">' +
          '<div class="mob-ship-top">' +
            '<b class="mob-ship-num">' + escHtml(s.shipment_number || ('#' + s.id)) + '</b>' +
            statusBadge +
          '</div>' +
          '<div class="mob-ship-meta">ТТН ' + ttnStr + ' · ' + escHtml(shortDt) + ' · ' + escHtml(cntStr) + '</div>' +
          '<div class="mob-ship-sub">' + whoLabel + carrierPart + sumPart + '</div>' +
          '<div class="mob-ship-actions">' + mobBtns + '</div>' +
        '</article>';
      }).join('');

      container.innerHTML = '<div class="shipments-desktop-wrap" style="overflow-x:auto;max-width:100%">' +
        '<table style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
          '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border)">' +
            '<th style="padding:5px 6px">№ отгрузки</th>' +
            '<th style="padding:5px 6px">№ ТТН / накладной</th>' +
            '<th style="padding:5px 6px;width:90px">Дата</th>' +
            '<th style="padding:5px 6px">Перевозчик / доставка</th>' +
            '<th style="padding:5px 6px;width:110px">Статус</th>' +
            (!isWorker ? '<th style="padding:5px 6px;text-align:right">Сумма ТМЦ</th>' : '') +
            (!isWorker ? '<th style="padding:5px 6px;text-align:right">Доставка</th>' : '') +
            '<th style="padding:5px 6px">Автор / Отправитель</th>' +
            '<th style="padding:5px 6px;width:60px;text-align:center">Поз.</th>' +
            '<th style="padding:5px 6px;width:130px;text-align:right">Действия</th>' +
          '</tr></thead>' +
          '<tbody>' + rowsHtml + '</tbody>' +
        '</table></div>' +
        '<div class="mob-ship-list">' + mobileCardsHtml + '</div>';

      // Навешивание слушателей событий
      container.querySelectorAll('.btn-view-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.openViewShipmentModal(taskId, sId, false);
        });
      });
      container.querySelectorAll('.btn-export-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.exportShipmentExcel(taskId, sId);
        });
      });
      container.querySelectorAll('.btn-accept-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.openAcceptShipmentModal(taskId, sId);
        });
      });
      container.querySelectorAll('.btn-edit-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.openViewShipmentModal(taskId, sId, true);
        });
      });
      container.querySelectorAll('.btn-del-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.deleteShipmentDraft(taskId, sId);
        });
      });
      container.querySelectorAll('.btn-rollback-shipment').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var sId = parseInt(this.getAttribute('data-shipment-id'), 10);
          window.adminRollbackShipment(taskId, sId);
        });
      });
      if (typeof window.loadTaskProvenance === 'function') {
        window.loadTaskProvenance(taskId, true);
      }
    })
    .catch(function(err) {
      container.innerHTML = '<div style="padding:8px;color:var(--red);font-size:.8rem">Ошибка загрузки отгрузок: ' + (err.message || err) + '</div>';
    });
};

window.exportShipmentExcel = function(taskId, shipmentId) {
  var filename = 'Отгрузка_' + encodeURIComponent(shipmentId) + '.xlsx';
  if (typeof window.downloadAuthFile === 'function') {
    window.downloadAuthFile('/api/tasks/' + encodeURIComponent(taskId) + '/shipments/' + encodeURIComponent(shipmentId) + '/export-excel', filename);
  } else {
    window.open('/api/tasks/' + encodeURIComponent(taskId) + '/shipments/' + encodeURIComponent(shipmentId) + '/export-excel', '_blank');
  }
};

window.deleteShipmentDraft = async function(taskId, shipmentId) {
  if (!await confirmAction('Удалить черновик отгрузки #' + shipmentId + '?')) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + shipmentId, {
    method: 'DELETE'
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка удаления отгрузки: ' + res.error);
    if (typeof showToast === 'function') showToast('✓ Черновик отгрузки удален', 'success');
    window.loadCardShipments(taskId);
  })
  .catch(function(err) {
    alert('Сетевая ошибка удаления: ' + (err.message || err));
  });
};

window.adminRollbackLogist = function(taskId) {
  var reason = prompt('Укажите причину отката утверждения снабжения (обязательно):');
  if (reason === null) return;
  reason = (reason || '').trim();
  if (!reason) return alert('Причина отката обязательна!');
  api('/tasks/' + encodeURIComponent(taskId) + '/materials/rollback-logist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason })
  }).then(function(res) {
    if (res && res.error) return alert('Ошибка отката снабжения: ' + res.error);
    if (typeof showToast === 'function') showToast('↩️ Утверждение снабжения успешно отозвано администратором', 'success');
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      if (t.rawData) { t.rawData.tmcLogistAccepted = false; }
      if (t.raw_data) { t.raw_data.tmcLogistAccepted = false; }
    }
    loadCardMaterials(taskId);
    if (window.loadCardShipments) window.loadCardShipments(taskId);
  }).catch(function(err) {
    alert('Ошибка отката: ' + (err.message || err));
  });
};

window.adminRollbackShipment = function(taskId, shipmentId) {
  var reason = prompt('Укажите причину отката отгрузки (обязательно):');
  if (reason === null) return;
  reason = (reason || '').trim();
  if (!reason) return alert('Причина отката обязательна!');
  api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + encodeURIComponent(shipmentId) + '/rollback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason })
  }).then(function(res) {
    if (res && res.error) return alert('Ошибка отката отгрузки: ' + res.error);
    if (typeof showToast === 'function') showToast('↩️ Отгрузка успешно откачена администратором', 'success');
    if (window.loadCardShipments) window.loadCardShipments(taskId);
    loadCardMaterials(taskId);
  }).catch(function(err) {
    alert('Ошибка отката: ' + (err.message || err));
  });
};

window.openCreateShipmentModal = function(taskId, preselectedIds) {
  var oldM = document.getElementById('modal_create_shipment');
  if (oldM) oldM.remove();

  api('/tasks/' + encodeURIComponent(taskId) + '/items')
    .then(function(items) {
      if (!Array.isArray(items) || !items.length) {
        return alert('В заявке нет позиций спецификации комплектации для отгрузки');
      }

      var checkedIds = preselectedIds || [];
      if (!checkedIds.length) {
        var chks = document.querySelectorAll('.task-item-chk:checked');
        checkedIds = Array.from(chks).map(function(c) { return parseInt(c.value, 10); }).filter(Boolean);
      }
      var hasPreselected = checkedIds.length > 0;

      var now = new Date();
      var dateStr = now.toISOString().slice(0, 10);
      var defaultNum = 'ОТГ-' + dateStr.replace(/-/g, '') + '-' + (items.length);

      var firstCarrier = '';
      for (var k = 0; k < items.length; k++) {
        if (items[k].shipment_method) { firstCarrier = items[k].shipment_method; break; }
      }

      var rowsHtml = items.map(function(it, idx) {
        var isChecked = hasPreselected ? checkedIds.includes(it.id) : true;
        var artPlan = it.article_plan || it.article || '—';
        var manuf = it.manufacturer || '—';
        var supp = it.supplier || (it.source === 'warehouse' ? 'Склад' : '—');
        var planQty = it.quantity !== null && it.quantity !== undefined ? it.quantity : '—';
        var defaultShipQty = (it.quantity !== null && Number(it.quantity) > 0) ? it.quantity : 1;

        return '<tr style="border-bottom:1px solid var(--border);font-size:.78rem">' +
          '<td style="padding:5px 6px;text-align:center">' +
            '<input type="checkbox" class="c-ship-include" value="' + it.id + '"' + (isChecked ? ' checked' : '') + '>' +
          '</td>' +
          '<td style="padding:5px 6px;text-align:center;color:var(--text-3)">' + (idx + 1) + '</td>' +
          '<td style="padding:5px 6px;font-weight:600">' + escHtml(it.work_type) + '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(artPlan) + '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(manuf) + '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(supp) + '</td>' +
          '<td style="padding:5px 6px;text-align:right;font-size:.76rem">' + planQty + ' ' + escHtml(it.unit || 'шт.') + '</td>' +
          '<td style="padding:5px 6px;text-align:center">' +
            '<input type="number" step="any" min="0.001" class="field-input c-ship-qty" data-item-id="' + it.id + '" value="' + defaultShipQty + '" style="width:68px;padding:2px 4px;font-size:.8rem;text-align:right;font-weight:700">' +
          '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(it.unit || 'шт.') + '</td>' +
        '</tr>';
      }).join('');

      var modal = document.createElement('div');
      modal.id = 'modal_create_shipment';
      modal.className = 'modal-overlay';
      modal.innerHTML = '<div class="modal-box" style="max-width:860px;width:95%;padding:22px;border-radius:12px;max-height:92vh;display:flex;flex-direction:column">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;border-bottom:1px solid var(--border);padding-bottom:10px">' +
          '<div style="display:flex;align-items:center;gap:8px">' +
            '<span style="font-size:1.3rem">🚚</span>' +
            '<div>' +
              '<h3 style="margin:0;font-size:1.1rem;color:var(--text)">Формирование отгрузки ТМЦ</h3>' +
              '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">Выберите строки комплектации и укажите отгружаемое количество</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnCloseCreateShipmentModal" style="font-size:1.2rem;line-height:1">✕</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;margin-bottom:12px;background:var(--bg);padding:10px;border-radius:8px;border:1px solid var(--border)">' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Номер отгрузки *</label>' +
            '<input type="text" id="c_shipment_number" class="field-input" value="' + escHtml(defaultNum) + '" placeholder="ОТГ-..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Дата отгрузки *</label>' +
            '<input type="date" id="c_shipment_date" class="field-input" value="' + escHtml(dateStr) + '" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Перевозчик / доставка</label>' +
            '<input type="text" id="c_shipment_carrier" class="field-input" value="' + escHtml(firstCarrier) + '" placeholder="Деловые Линии / курьер..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">№ ТТН / накладной</label>' +
            '<input type="text" id="c_shipment_waybill" class="field-input" placeholder="14101416805..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Стоимость доставки (₽)</label>' +
            '<input type="number" step="any" min="0" id="c_shipment_delivery_cost" class="field-input" value="0" placeholder="0" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div style="grid-column:1 / -1">' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Комментарий</label>' +
            '<input type="text" id="c_shipment_comment" class="field-input" placeholder="Дополнительная информация к отгрузке..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
        '</div>' +
        '<div class="shipment-modal-items-wrap" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:12px">' +
          '<table style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
            '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border);position:sticky;top:0;z-index:2">' +
              '<th style="padding:5px 6px;width:30px;text-align:center"><input type="checkbox" id="c_ship_select_all" checked title="Выбрать все"></th>' +
              '<th style="padding:5px 6px;width:24px;text-align:center">№</th>' +
              '<th style="padding:5px 6px">Наименование</th>' +
              '<th style="padding:5px 6px;width:95px">Артикул</th>' +
              '<th style="padding:5px 6px;width:95px">Производитель</th>' +
              '<th style="padding:5px 6px;width:110px">Источник / Поставщик</th>' +
              '<th style="padding:5px 6px;width:80px;text-align:right">План</th>' +
              '<th style="padding:5px 6px;width:90px;text-align:center">Отгрузка *</th>' +
              '<th style="padding:5px 6px;width:40px">Ед.</th>' +
            '</tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
        '<div class="shipment-modal-footer" style="display:flex;justify-content:space-between;align-items:center;margin-top:auto">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnCancelCreateShipment">Отмена</button>' +
          '<div class="shipment-modal-footer-actions" style="display:flex;gap:8px">' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnSaveShipmentDraftAction">Сохранить черновик</button>' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnSubmitShipmentAction">Отгрузить ↵</button>' +
          '</div>' +
        '</div>' +
      '</div>';

      document.body.appendChild(modal);

      // Привязка обработчиков
      var btnClose = document.getElementById('btnCloseCreateShipmentModal');
      if (btnClose) btnClose.addEventListener('click', function() { modal.remove(); });
      var btnCancel = document.getElementById('btnCancelCreateShipment');
      if (btnCancel) btnCancel.addEventListener('click', function() { modal.remove(); });

      var selAll = document.getElementById('c_ship_select_all');
      if (selAll) {
        selAll.addEventListener('change', function() {
          var chks = modal.querySelectorAll('.c-ship-include');
          chks.forEach(function(c) { c.checked = selAll.checked; });
        });
      }

      function submitShipmentForm(targetStatus) {
        var numInp = document.getElementById('c_shipment_number');
        var dateInp = document.getElementById('c_shipment_date');
        var carrierInp = document.getElementById('c_shipment_carrier');
        var waybillInp = document.getElementById('c_shipment_waybill');
        var delivInp = document.getElementById('c_shipment_delivery_cost');
        var commInp = document.getElementById('c_shipment_comment');

        var numVal = numInp ? numInp.value.trim() : '';
        var dateVal = dateInp ? dateInp.value.trim() : '';
        var carrierVal = carrierInp ? carrierInp.value.trim() : '';
        var waybillVal = waybillInp ? waybillInp.value.trim() : '';
        var delivVal = delivInp && delivInp.value !== '' ? parseFloat(delivInp.value) : 0;
        if (isNaN(delivVal) || delivVal < 0) delivVal = 0;
        var commVal = commInp ? commInp.value.trim() : '';

        var checkedChks = modal.querySelectorAll('.c-ship-include:checked');
        if (!checkedChks.length) {
          return alert('Выберите хотя бы одну позицию для отгрузки');
        }

        var shipmentItems = [];
        var hasInvalidQty = false;

        checkedChks.forEach(function(c) {
          var itemId = parseInt(c.value, 10);
          var qtyInp = modal.querySelector('.c-ship-qty[data-item-id="' + itemId + '"]');
          var qVal = qtyInp ? parseFloat(qtyInp.value) : NaN;
          if (isNaN(qVal) || qVal <= 0) {
            hasInvalidQty = true;
          }
          shipmentItems.push({
            task_item_id: itemId,
            shipped_qty: qVal
          });
        });

        if (hasInvalidQty) {
          return alert('Отгружаемое количество для всех выбранных позиций должно быть положительным числом (> 0)');
        }

        var btnDraft = document.getElementById('btnSaveShipmentDraftAction');
        var btnShip = document.getElementById('btnSubmitShipmentAction');
        if (btnDraft) btnDraft.disabled = true;
        if (btnShip) btnShip.disabled = true;

        api('/tasks/' + encodeURIComponent(taskId) + '/shipments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            shipment_number: numVal || undefined,
            shipment_date: dateVal || undefined,
            carrier: carrierVal || undefined,
            waybill_number: waybillVal || undefined,
            delivery_cost: delivVal,
            comment: commVal || undefined,
            status: targetStatus,
            items: shipmentItems
          })
        })
        .then(function(res) {
          if (res && res.error) {
            if (btnDraft) btnDraft.disabled = false;
            if (btnShip) btnShip.disabled = false;
            return alert('Ошибка формирования отгрузки: ' + res.error);
          }
          modal.remove();
          if (typeof showToast === 'function') {
            showToast(targetStatus === 'shipped' ? '✓ Отгрузка сформирована и отправлена' : '✓ Черновик отгрузки сохранен', 'success');
          }
          window.loadCardShipments(taskId);
        })
        .catch(function(err) {
          if (btnDraft) btnDraft.disabled = false;
          if (btnShip) btnShip.disabled = false;
          alert('Сетевая ошибка: ' + (err.message || err));
        });
      }

      var btnSaveDraft = document.getElementById('btnSaveShipmentDraftAction');
      if (btnSaveDraft) btnSaveDraft.addEventListener('click', function() { submitShipmentForm('draft'); });
      var btnSubmit = document.getElementById('btnSubmitShipmentAction');
      if (btnSubmit) btnSubmit.addEventListener('click', function() { submitShipmentForm('shipped'); });
    })
    .catch(function(err) {
      alert('Ошибка загрузки позиций спецификации: ' + (err.message || err));
    });
};

window.openViewShipmentModal = function(taskId, shipmentId, isEditMode) {
  var oldM = document.getElementById('modal_view_shipment');
  if (oldM) oldM.remove();

  api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + shipmentId)
    .then(function(s) {
      if (!s || s.error) return alert('Ошибка загрузки отгрузки: ' + ((s && s.error) || 'Не найдена'));

      var isShipped = s.status === 'shipped';
      var isDraft = s.status === 'draft';
      var isAccepted = s.status === 'accepted';
      var isAcceptedDisc = s.status === 'accepted_discrepancy';
      var isAcceptedStatus = isAccepted || isAcceptedDisc;
      var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
      var isLogistAccepted = Boolean((t.rawData && t.rawData.tmcLogistAccepted) || (t.raw_data && t.raw_data.tmcLogistAccepted) || t.tmcLogistAccepted);
      var userRole = S.user ? String(S.user.role || '').toLowerCase() : '';
      var isWorker = ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(userRole);
      var editable = !isWorker && cardMobCan('shipments_edit') && isDraft && isEditMode;
      var canAcceptShipment = !isLogistAccepted && (
        (typeof window.isMobileLayoutActive === 'function' && window.isMobileLayoutActive())
          ? cardMobCan('shipments_accept')
          : ['worker', 'foreman', 'contractor', 'subcontractor', 'installer', 'master', 'admin', 'director', 'manager', 'to_engineer'].includes(userRole)
      );

      var items = s.items || [];
      var bannerHtml = '';
      if (isAccepted) {
        bannerHtml = '<div style="background:#f0fdf4;border:1px solid #86efac;color:#166534;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.8rem;font-weight:600;display:flex;align-items:center;gap:6px">' +
          '<span>✅</span> <span>Отгрузка принята подрядчиком без расхождений. Принял: <b>' + escHtml(s.accepter_name || s.accepted_by_name || 'Подрядчик') + '</b>' + (s.accepted_at ? ' (' + String(s.accepted_at).slice(0, 16).replace('T', ' ') + ')' : '') + '</span>' +
        '</div>';
      } else if (isAcceptedDisc) {
        bannerHtml = '<div style="background:#fff7ed;border:1px solid #fdba74;color:#9a3412;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.8rem;font-weight:600;display:flex;align-items:center;gap:6px">' +
          '<span>⚠️</span> <span>Отгрузка принята с расхождениями! Принял: <b>' + escHtml(s.accepter_name || s.accepted_by_name || 'Подрядчик') + '</b>' + (s.accepted_at ? ' (' + String(s.accepted_at).slice(0, 16).replace('T', ' ') + ')' : '') + (s.acceptance_comment ? ' · <i>' + escHtml(s.acceptance_comment) + '</i>' : '') + '</span>' +
        '</div>';
      } else if (isShipped) {
        bannerHtml = '<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.8rem;font-weight:600;display:flex;align-items:center;gap:6px">' +
          '<span>🔒</span> <span>Отгрузка сформирована и отправлена. Исторический документ защищен от изменений. Ожидает приёмки подрядчиком.</span>' +
        '</div>';
      } else {
        bannerHtml = '<div style="background:#fffbeb;border:1px solid #fde68a;color:#92400e;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.8rem;font-weight:600;display:flex;align-items:center;gap:6px">' +
          '<span>📝</span> <span>Черновик отгрузки. Можно редактировать поля и состав позиций перед отправкой.</span>' +
        '</div>';
      }

      var rowsHtml = items.map(function(it, idx) {
        var art = it.article_snapshot || '—';
        var manuf = it.manufacturer_snapshot || '—';
        var supp = it.supplier_snapshot || (it.source_snapshot === 'warehouse' ? 'Склад' : (it.source_snapshot || '—'));
        var unit = it.unit_snapshot || 'шт.';

        var qtyCell = editable
          ? ('<input type="number" step="any" min="0.001" class="field-input v-ship-qty" data-item-id="' + (it.task_item_id || it.id) + '" value="' + it.shipped_qty + '" style="width:72px;padding:2px 4px;font-size:.8rem;text-align:right;font-weight:700">')
          : ('<span style="font-weight:700;color:var(--text)">' + it.shipped_qty + '</span>');

        var delBtn = editable
          ? ('<button type="button" class="btn btn-xs btn-ghost btn-remove-ship-item" data-idx="' + idx + '" style="color:var(--red);padding:1px 5px" title="Удалить из отгрузки">✕</button>')
          : '';

        var acceptedTd = '';
        if (isAcceptedStatus) {
          var accVal = it.accepted_qty !== null && it.accepted_qty !== undefined ? it.accepted_qty : it.shipped_qty;
          var hasDiff = Number(accVal) !== Number(it.shipped_qty);
          acceptedTd = '<td style="padding:5px 6px;text-align:center;font-weight:700;' + (hasDiff ? 'color:var(--amber,#d97706)' : 'color:var(--green,#16a34a)') + '">' + accVal + '</td>';
          if (s.status === 'accepted_discrepancy') {
            var discReason = it.discrepancy_reason ? escHtml(it.discrepancy_reason) : (hasDiff ? 'Расхождение' : '—');
            acceptedTd += '<td style="padding:5px 6px;font-size:.74rem;color:var(--text-2)">' + discReason + '</td>';
          }
        }

        return '<tr style="border-bottom:1px solid var(--border);font-size:.78rem" data-row-idx="' + idx + '">' +
          '<td style="padding:5px 6px;text-align:center;color:var(--text-3)">' + (idx + 1) + '</td>' +
          '<td style="padding:5px 6px;font-weight:600">' + escHtml(it.item_name_snapshot) + '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(art) + '</td>' +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(manuf) + '</td>' +
          (!isWorker ? '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(supp) + '</td>' : '') +
          '<td style="padding:5px 6px;text-align:center">' + qtyCell + '</td>' +
          acceptedTd +
          '<td style="padding:5px 6px;font-size:.74rem">' + escHtml(unit) + '</td>' +
          (editable ? ('<td style="padding:5px 6px;text-align:center">' + delBtn + '</td>') : '') +
        '</tr>';
      }).join('');

      var statusBadge = '';
      if (s.status === 'shipped') {
        statusBadge = '<span class="badge b-blue" style="font-size:.72rem">🚚 Отгружено</span>';
      } else if (s.status === 'accepted') {
        statusBadge = '<span class="badge b-green" style="font-size:.72rem">✓ Принято</span>';
      } else if (s.status === 'accepted_discrepancy') {
        statusBadge = '<span class="badge b-amber" style="font-size:.72rem">⚠️ С расхожд.</span>';
      } else {
        statusBadge = '<span class="badge b-amber" style="font-size:.72rem">📝 Черновик</span>';
      }

      var dateStr = s.shipment_date ? String(s.shipment_date).slice(0, 10) : '';
      var waybillVal = s.waybill_number ? escHtml(s.waybill_number) : '—';
      var delivCostVal = Number(s.delivery_cost) || 0;
      var delivCostStr = typeof fmtMoney === 'function' ? fmtMoney(delivCostVal) : (delivCostVal + ' ₽');
      var itemsAmountVal = Number(s.items_amount) || 0;
      var itemsAmountStr = typeof fmtMoney === 'function' ? fmtMoney(itemsAmountVal) : (itemsAmountVal + ' ₽');

      var headerHtml = '';
      if (!editable) {
        // Режим только для чтения (Задачи 5.3, 5.4)
        headerHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;margin-bottom:12px;background:var(--bg);padding:10px 12px;border-radius:8px;border:1px solid var(--border)">' +
          '<div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Номер отгрузки</div>' +
            '<div style="font-weight:700;font-size:.9rem;color:var(--text)">' + escHtml(s.shipment_number) + ' ' + statusBadge + '</div>' +
          '</div>' +
          '<div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">№ ТТН / накладной</div>' +
            '<div style="font-weight:600;font-size:.85rem;font-family:monospace">' + waybillVal + '</div>' +
          '</div>' +
          '<div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Дата отгрузки</div>' +
            '<div style="font-weight:600;font-size:.85rem">' + escHtml(dateStr || '—') + '</div>' +
          '</div>' +
          '<div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Перевозчик / доставка</div>' +
            '<div style="font-size:.85rem">' + escHtml(s.carrier || '—') + '</div>' +
          '</div>' +
          (!isWorker ? (
            '<div>' +
              '<div style="font-size:.72rem;color:var(--text-3)">Сумма ТМЦ по накладной</div>' +
              '<div style="font-weight:700;font-size:.9rem;color:var(--text)">' + itemsAmountStr + '</div>' +
            '</div>' +
            '<div>' +
              '<div style="font-size:.72rem;color:var(--text-3)">Стоимость доставки</div>' +
              '<div style="font-weight:700;font-size:.9rem;color:var(--blue)">' + delivCostStr + '</div>' +
            '</div>'
          ) : '') +
          '<div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Создал / Отправил</div>' +
            '<div style="font-size:.78rem">' + escHtml(s.shipped_by_name || s.created_by_name || 'Пользователь') + (s.shipped_at ? ' (' + String(s.shipped_at).slice(0, 16).replace('T', ' ') + ')' : '') + '</div>' +
          '</div>' +
          (s.comment ? ('<div style="grid-column:1 / -1;font-size:.78rem;color:var(--text-2)"><span style="font-weight:700">Комментарий:</span> ' + escHtml(s.comment) + '</div>') : '') +
        '</div>';
      } else {
        // Режим редактирования черновика
        headerHtml = '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;margin-bottom:12px;background:var(--bg);padding:10px;border-radius:8px;border:1px solid var(--border)">' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Номер отгрузки *</label>' +
            '<input type="text" id="v_shipment_number" class="field-input" value="' + escHtml(s.shipment_number) + '" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Дата отгрузки *</label>' +
            '<input type="date" id="v_shipment_date" class="field-input" value="' + escHtml(dateStr) + '" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Перевозчик / доставка</label>' +
            '<input type="text" id="v_shipment_carrier" class="field-input" value="' + escHtml(s.carrier || '') + '" placeholder="Деловые Линии / курьер..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">№ ТТН / накладной</label>' +
            '<input type="text" id="v_shipment_waybill" class="field-input" value="' + escHtml(s.waybill_number || '') + '" placeholder="14101416805..." style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Стоимость доставки (₽)</label>' +
            '<input type="number" step="any" min="0" id="v_shipment_delivery_cost" class="field-input" value="' + (s.delivery_cost !== null && s.delivery_cost !== undefined ? s.delivery_cost : 0) + '" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
          '<div style="grid-column:1 / -1">' +
            '<label style="display:block;font-size:.72rem;font-weight:700;margin-bottom:3px">Комментарий</label>' +
            '<input type="text" id="v_shipment_comment" class="field-input" value="' + escHtml(s.comment || '') + '" style="width:100%;padding:4px 8px;font-size:.82rem">' +
          '</div>' +
        '</div>';
      }

      var footerHtml = '';
      if (!editable) {
        footerHtml = '<div class="shipment-modal-footer" style="display:flex;justify-content:space-between;align-items:center">' +
          '<button type="button" class="btn btn-sm btn-outline" id="btnExportShipmentExcel" style="display:flex;align-items:center;gap:4px">📥 Скачать Excel</button>' +
          '<div class="shipment-modal-footer-actions" style="display:flex;gap:8px">' +
            (isShipped && canAcceptShipment ? '<button type="button" class="btn btn-sm btn-primary" id="btnAcceptShipmentFromView">✍️ Принять отгрузку</button>' : '') +
            '<button type="button" class="btn btn-sm btn-ghost" id="btnCloseShipmentViewModal">Закрыть</button>' +
          '</div>' +
        '</div>';
      } else {
        footerHtml = '<div class="shipment-modal-footer" style="display:flex;justify-content:space-between;align-items:center">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnDeleteDraftShipmentAction" style="color:var(--red)">Удалить черновик</button>' +
          '<div class="shipment-modal-footer-actions" style="display:flex;gap:8px">' +
            '<button type="button" class="btn btn-sm btn-ghost" id="btnCloseShipmentViewModal">Закрыть</button>' +
            '<button type="button" class="btn btn-sm btn-outline" id="btnSaveDraftShipmentAction">Сохранить изменения</button>' +
            '<button type="button" class="btn btn-sm btn-primary" id="btnShipDraftShipmentAction">Отгрузить ↵</button>' +
          '</div>' +
        '</div>';
      }

      var modal = document.createElement('div');
      modal.id = 'modal_view_shipment';
      modal.className = 'modal-overlay';
      modal.innerHTML = '<div class="modal-box" style="max-width:860px;width:95%;padding:22px;border-radius:12px;max-height:92vh;display:flex;flex-direction:column">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:10px">' +
          '<div style="display:flex;align-items:center;gap:8px">' +
            '<span style="font-size:1.3rem">🚚</span>' +
            '<div>' +
              '<h3 style="margin:0;font-size:1.1rem;color:var(--text)">Отгрузка ' + escHtml(s.shipment_number) + '</h3>' +
              '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">Спецификация отгруженных материалов по заявке</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnTopCloseShipmentModal" style="font-size:1.2rem;line-height:1">✕</button>' +
        '</div>' +
        bannerHtml +
        headerHtml +
        '<div class="shipment-modal-items-wrap" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:12px">' +
          '<table style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
            '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border);position:sticky;top:0;z-index:2">' +
              '<th style="padding:5px 6px;width:24px;text-align:center">№</th>' +
              '<th style="padding:5px 6px">Наименование (снимок)</th>' +
              '<th style="padding:5px 6px;width:95px">Артикул</th>' +
              '<th style="padding:5px 6px;width:95px">Производитель</th>' +
              (!isWorker ? '<th style="padding:5px 6px;width:110px">Источник / Поставщик</th>' : '') +
              '<th style="padding:5px 6px;width:90px;text-align:center">Отгружено</th>' +
              (isAcceptedStatus ? '<th style="padding:5px 6px;width:80px;text-align:center">Принято</th>' : '') +
              (s.status === 'accepted_discrepancy' ? '<th style="padding:5px 6px;width:120px">Причина</th>' : '') +
              '<th style="padding:5px 6px;width:40px">Ед.</th>' +
              (editable ? '<th style="padding:5px 6px;width:30px;text-align:center">✕</th>' : '') +
            '</tr></thead>' +
            '<tbody id="v_shipment_tbody">' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
        footerHtml +
      '</div>';

      document.body.appendChild(modal);

      var btnCloseTop = document.getElementById('btnTopCloseShipmentModal');
      if (btnCloseTop) btnCloseTop.addEventListener('click', function() { modal.remove(); });
      var btnCloseBottom = document.getElementById('btnCloseShipmentViewModal');
      if (btnCloseBottom) btnCloseBottom.addEventListener('click', function() { modal.remove(); });

      var btnExport = document.getElementById('btnExportShipmentExcel');
      if (btnExport) {
        btnExport.addEventListener('click', function() {
          window.exportShipmentExcel(taskId, shipmentId);
        });
      }
      var btnAcceptFromView = document.getElementById('btnAcceptShipmentFromView');
      if (btnAcceptFromView) {
        btnAcceptFromView.addEventListener('click', function() {
          modal.remove();
          window.openAcceptShipmentModal(taskId, shipmentId);
        });
      }

      if (editable) {
        // Удаление строки из черновика
        modal.querySelectorAll('.btn-remove-ship-item').forEach(function(btn) {
          btn.addEventListener('click', function() {
            var tr = this.closest('tr');
            if (tr) tr.remove();
          });
        });

        // Удаление черновика
        var btnDel = document.getElementById('btnDeleteDraftShipmentAction');
        if (btnDel) {
          btnDel.addEventListener('click', function() {
            modal.remove();
            window.deleteShipmentDraft(taskId, shipmentId);
          });
        }

        function submitDraftUpdate(targetStatus) {
          var numInp = document.getElementById('v_shipment_number');
          var dateInp = document.getElementById('v_shipment_date');
          var carrierInp = document.getElementById('v_shipment_carrier');
          var waybillInp = document.getElementById('v_shipment_waybill');
          var delivInp = document.getElementById('v_shipment_delivery_cost');
          var commInp = document.getElementById('v_shipment_comment');

          var waybillVal = waybillInp ? waybillInp.value.trim() : '';
          var delivVal = delivInp && delivInp.value !== '' ? parseFloat(delivInp.value) : 0;
          if (isNaN(delivVal) || delivVal < 0) delivVal = 0;

          var rows = modal.querySelectorAll('#v_shipment_tbody tr');
          if (!rows.length) {
            return alert('В отгрузке должна оставаться хотя бы одна позиция');
          }

          var updatedItems = [];
          var hasInvalidQty = false;

          rows.forEach(function(tr) {
            var idx = parseInt(tr.getAttribute('data-row-idx'), 10);
            var origItem = items[idx];
            if (!origItem) return;

            var qtyInp = tr.querySelector('.v-ship-qty');
            var qVal = qtyInp ? parseFloat(qtyInp.value) : NaN;
            if (isNaN(qVal) || qVal <= 0) hasInvalidQty = true;

            updatedItems.push({
              task_item_id: origItem.task_item_id,
              task_material_id: origItem.task_material_id,
              shipped_qty: qVal
            });
          });

          if (hasInvalidQty) {
            return alert('Отгружаемое количество для всех позиций должно быть положительным числом (> 0)');
          }

          var btnSave = document.getElementById('btnSaveDraftShipmentAction');
          var btnShip = document.getElementById('btnShipDraftShipmentAction');
          if (btnSave) btnSave.disabled = true;
          if (btnShip) btnShip.disabled = true;

          api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + shipmentId, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              shipment_number: numInp ? numInp.value.trim() : undefined,
              shipment_date: dateInp ? dateInp.value.trim() : undefined,
              carrier: carrierInp ? carrierInp.value.trim() : undefined,
              waybill_number: waybillVal || undefined,
              delivery_cost: delivVal,
              comment: commInp ? commInp.value.trim() : undefined,
              status: targetStatus,
              items: updatedItems
            })
          })
          .then(function(res) {
            if (res && res.error) {
              if (btnSave) btnSave.disabled = false;
              if (btnShip) btnShip.disabled = false;
              return alert('Ошибка обновления отгрузки: ' + res.error);
            }
            modal.remove();
            if (typeof showToast === 'function') {
              showToast(targetStatus === 'shipped' ? '✓ Отгрузка успешно отправлена' : '✓ Изменения черновика сохранены', 'success');
            }
            window.loadCardShipments(taskId);
          })
          .catch(function(err) {
            if (btnSave) btnSave.disabled = false;
            if (btnShip) btnShip.disabled = false;
            alert('Сетевая ошибка: ' + (err.message || err));
          });
        }

        var btnSave = document.getElementById('btnSaveDraftShipmentAction');
        if (btnSave) btnSave.addEventListener('click', function() { submitDraftUpdate('draft'); });
        var btnShip = document.getElementById('btnShipDraftShipmentAction');
        if (btnShip) btnShip.addEventListener('click', function() { submitDraftUpdate('shipped'); });
      }
    })
    .catch(function(err) {
      alert('Ошибка открытия отгрузки: ' + (err.message || err));
    });
};

window.openAcceptShipmentModal = function(taskId, shipmentId) {
  var oldM = document.getElementById('modal_accept_shipment');
  if (oldM) oldM.remove();

  api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + shipmentId)
    .then(function(s) {
      if (!s || s.error) return alert('Ошибка загрузки отгрузки: ' + ((s && s.error) || 'Не найдена'));
      if (s.status !== 'shipped') {
        return alert('Принять можно только отгрузку в статусе "shipped" (отгружено). Текущий статус: ' + s.status);
      }

      var userRole = S.user ? String(S.user.role || '').toLowerCase() : '';
      var isWorker = ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(userRole);
      var items = s.items || [];
      var rowsHtml = items.map(function(it, idx) {
        var art = it.article_snapshot || '—';
        var manuf = it.manufacturer_snapshot || '—';
        var supp = it.supplier_snapshot || (it.source_snapshot === 'warehouse' ? 'Склад' : (it.source_snapshot || '—'));
        var unit = it.unit_snapshot || 'шт.';
        var shippedQty = Number(it.shipped_qty) || 0;

        return '<tr style="border-bottom:1px solid var(--border);font-size:.78rem" data-item-id="' + it.id + '">' +
          '<td style="padding:6px 6px;text-align:center;color:var(--text-3)">' + (idx + 1) + '</td>' +
          '<td style="padding:6px 6px;font-weight:600">' + escHtml(it.item_name_snapshot) + '</td>' +
          '<td style="padding:6px 6px;font-size:.74rem">' + escHtml(art) + '</td>' +
          '<td style="padding:6px 6px;font-size:.74rem">' + escHtml(manuf) + '</td>' +
          (!isWorker ? '<td style="padding:6px 6px;font-size:.74rem">' + escHtml(supp) + '</td>' : '') +
          '<td style="padding:6px 6px;text-align:center;font-weight:700">' + shippedQty + ' ' + escHtml(unit) + '</td>' +
          '<td style="padding:6px 6px;text-align:center">' +
            '<input type="number" step="any" min="0" class="field-input acc-qty-input" data-item-id="' + it.id + '" data-shipped-qty="' + shippedQty + '" value="' + shippedQty + '" style="width:72px;padding:3px 6px;text-align:right;font-weight:700">' +
          '</td>' +
          '<td style="padding:6px 6px">' +
            '<input type="text" class="field-input acc-disc-input" data-item-id="' + it.id + '" placeholder="Причина (бой, недовоз...)" style="width:100%;padding:3px 6px;font-size:.74rem">' +
          '</td>' +
        '</tr>';
      }).join('');

      var modal = document.createElement('div');
      modal.id = 'modal_accept_shipment';
      modal.className = 'modal-overlay';
      modal.innerHTML = '<div class="modal-box" style="max-width:860px;width:95%;padding:22px;border-radius:12px;max-height:92vh;display:flex;flex-direction:column">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;border-bottom:1px solid var(--border);padding-bottom:10px">' +
          '<div style="display:flex;align-items:center;gap:8px">' +
            '<span style="font-size:1.3rem">✍️</span>' +
            '<div>' +
              '<h3 style="margin:0;font-size:1.1rem;color:var(--text)">Приёмка отгрузки ' + escHtml(s.shipment_number) + '</h3>' +
              '<div style="font-size:.74rem;color:var(--text-3);margin-top:2px">Подтвердите фактическое получение ТМЦ на объекте</div>' +
            '</div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnCloseAcceptShipmentTop" style="font-size:1.2rem;line-height:1">✕</button>' +
        '</div>' +
        '<div style="background:#eff6ff;border:1px solid #bfdbfe;color:#1e40af;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:.8rem">' +
          'Проверьте количество поступивших позиций. Если фактическое количество отличается от отгруженного, укажите причину расхождения в строке и обязательный комментарий к приёмке.' +
        '</div>' +
        '<div class="shipment-modal-items-wrap" style="flex:1;overflow-y:auto;border:1px solid var(--border);border-radius:6px;margin-bottom:12px">' +
          '<table style="width:100%;border-collapse:collapse;text-align:left;line-height:1.25">' +
            '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border);position:sticky;top:0;z-index:2">' +
              '<th style="padding:5px 6px;width:24px;text-align:center">№</th>' +
              '<th style="padding:5px 6px">Наименование</th>' +
              '<th style="padding:5px 6px;width:95px">Артикул</th>' +
              '<th style="padding:5px 6px;width:95px">Производитель</th>' +
              (!isWorker ? '<th style="padding:5px 6px;width:105px">Источник</th>' : '') +
              '<th style="padding:5px 6px;width:80px;text-align:center">Отгружено</th>' +
              '<th style="padding:5px 6px;width:90px;text-align:center">Принято *</th>' +
              '<th style="padding:5px 6px;width:160px">Причина расхождения</th>' +
            '</tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
        '</div>' +
        '<div style="margin-bottom:12px">' +
          '<label style="display:block;font-size:.74rem;font-weight:700;margin-bottom:3px">Комментарий к приёмке (обязателен при расхождениях)</label>' +
          '<input type="text" id="acc_general_comment" class="field-input" placeholder="Например: приняты все позиции, упаковка цела / недовоз 2 шт..." style="width:100%;padding:5px 8px;font-size:.82rem">' +
        '</div>' +
        '<div class="shipment-modal-footer" style="display:flex;justify-content:space-between;align-items:center">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnCancelAcceptShipment">Отмена</button>' +
          '<button type="button" class="btn btn-sm btn-primary" id="btnConfirmAcceptShipmentAction">Подтвердить приёмку ТМЦ ↵</button>' +
        '</div>' +
      '</div>';

      document.body.appendChild(modal);

      var btnCloseTop = document.getElementById('btnCloseAcceptShipmentTop');
      if (btnCloseTop) btnCloseTop.addEventListener('click', function() { modal.remove(); });
      var btnCancel = document.getElementById('btnCancelAcceptShipment');
      if (btnCancel) btnCancel.addEventListener('click', function() { modal.remove(); });

      var btnConfirm = document.getElementById('btnConfirmAcceptShipmentAction');
      if (btnConfirm) {
        btnConfirm.addEventListener('click', function() {
          var commInp = document.getElementById('acc_general_comment');
          var commentVal = commInp ? commInp.value.trim() : '';

          var payloadItems = [];
          var hasDiscrepancy = false;
          var hasInvalid = false;

          var qtyInputs = modal.querySelectorAll('.acc-qty-input');
          qtyInputs.forEach(function(inp) {
            var itemId = parseInt(inp.getAttribute('data-item-id'), 10);
            var shippedQty = parseFloat(inp.getAttribute('data-shipped-qty')) || 0;
            var accVal = parseFloat(inp.value);

            if (isNaN(accVal) || accVal < 0) {
              hasInvalid = true;
            }

            var discInp = modal.querySelector('.acc-disc-input[data-item-id="' + itemId + '"]');
            var discVal = discInp ? discInp.value.trim() : '';

            if (Math.abs(accVal - shippedQty) > 0.0001) {
              hasDiscrepancy = true;
            }

            payloadItems.push({
              id: itemId,
              accepted_qty: accVal,
              discrepancy_reason: discVal || undefined
            });
          });

          if (hasInvalid) {
            return alert('Принятое количество должно быть неотрицательным числом (>= 0)');
          }

          if (hasDiscrepancy && !commentVal) {
            return alert('При наличии расхождений комментарий к приёмке обязателен!');
          }

          btnConfirm.disabled = true;

          api('/tasks/' + encodeURIComponent(taskId) + '/shipments/' + shipmentId + '/accept', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              acceptance_comment: commentVal || undefined,
              items: payloadItems
            })
          })
          .then(function(res) {
            if (res && res.error) {
              btnConfirm.disabled = false;
              return alert('Ошибка приёмки отгрузки: ' + res.error);
            }
            modal.remove();
            if (typeof showToast === 'function') {
              showToast('✓ Отгрузка успешно принята' + (res.status === 'accepted_discrepancy' || (res.shipment && res.shipment.status === 'accepted_discrepancy') ? ' (с расхождениями)' : ''), 'success');
            }
            window.loadCardShipments(taskId);
            if (typeof window.loadCardMaterials === 'function') {
              window.loadCardMaterials(taskId);
            }
          })
          .catch(function(err) {
            btnConfirm.disabled = false;
            alert('Сетевая ошибка при приёмке: ' + (err.message || err));
          });
        });
      }
    })
    .catch(function(err) {
      alert('Ошибка открытия приёмки: ' + (err.message || err));
    });
};


function openAddItemModal(taskId) {
  var activeSuppliers = (S.contractors || []).filter(function(c) {
    return c.type === 'supplier' && !c.is_own && c.status === 'active';
  });

  var suppOptions = '<option value="">(Не назначен)</option>' +
    activeSuppliers.map(function(c) {
      return '<option value="' + c.id + '">' + escHtml(c.name_short || c.name) + '</option>';
    }).join('');

  var modalId = 'modal_item_add';
  var oldM = document.getElementById(modalId);
  if (oldM) oldM.remove();

  var html = '<div class="modal-overlay" id="' + modalId + '" onclick="if(event.target===this)this.remove()">' +
    '<div class="modal-box" style="max-width:580px;width:95%;padding:22px;border-radius:12px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">' +
        '<div style="font-weight:700;font-size:1.1rem">📦 Добавить позицию комплектации</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">✕</button>' +
      '</div>' +
      '<form id="form_add_task_item" onsubmit="submitTaskItemForm(event, \'' + escHtml(taskId) + '\')">' +
        '<div style="margin-bottom:10px">' +
          '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Наименование позиции *</label>' +
          '<input type="text" id="m_item_name" required placeholder="Например: Кабель витая пара UTP cat.6 LSZH" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
        '</div>' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Артикул</label>' +
            '<input type="text" id="m_item_article_plan" placeholder="CS1-1C6AU-11..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Производитель</label>' +
            '<input type="text" id="m_item_manufacturer" placeholder="Hyperline, Legrand, DKC..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
        '</div>' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Плановое количество *</label>' +
            '<input type="number" id="m_item_qty" step="any" min="0" value="0" required style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Единица изм.</label>' +
            '<input type="text" id="m_item_unit" value="шт." list="unitsListDL" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
            '<datalist id="unitsListDL"><option value="шт."><option value="м"><option value="компл."><option value="уп."><option value="порт"></datalist>' +
          '</div>' +
        '</div>' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Источник</label>' +
            '<select class="select" id="m_item_source">' +
              '<option value="">(Источник не выбран)</option>' +
              '<option value="warehouse">Склад</option>' +
              '<option value="supplier">Поставщик</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Поставщик</label>' +
            '<select class="select" id="m_item_supplier_contractor_id">' +
              suppOptions +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Способ доставки</label>' +
            '<input list="shipmentMethodsDL" id="m_item_shipment_method" placeholder="СДЭК, Деловые Линии, Самовывоз..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
            '<datalist id="shipmentMethodsDL">' +
              '<option value="СДЭК">' +
              '<option value="Деловые Линии">' +
              '<option value="ПЭК">' +
              '<option value="Самовывоз со склада">' +
              '<option value="Доставка поставщика">' +
              '<option value="Курьер">' +
            '</datalist>' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Комментарий</label>' +
            '<input type="text" id="m_item_comment" placeholder="Примечание по комплектации..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
        '</div>' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Цена Заказчика (₽)</label>' +
            '<input type="number" id="m_item_price_cust" step="any" min="0" value="0" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Себестоимость / Закупка (₽)</label>' +
            '<input type="number" id="m_item_price_cont" step="any" min="0" value="0" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
        '</div>' +
        '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">' +
          '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">Отмена</button>' +
          '<button type="submit" class="btn btn-primary">✓ Добавить в спецификацию</button>' +
        '</div>' +
      '</form>' +
    '</div>' +
  '</div>';

  document.body.insertAdjacentHTML('beforeend', html);
  setTimeout(function(){ var inp = document.getElementById('m_item_name'); if (inp) inp.focus(); }, 50);
}

function submitTaskItemForm(e, taskId, itemId) {
  e.preventDefault();
  var name = (document.getElementById('m_item_name').value || '').trim();
  if (!name) return alert('Наименование позиции обязательно');

  var artPlan = (document.getElementById('m_item_article_plan') ? document.getElementById('m_item_article_plan').value : '').trim();
  var manufacturer = (document.getElementById('m_item_manufacturer') ? document.getElementById('m_item_manufacturer').value : '').trim() || null;
  var source = (document.getElementById('m_item_source') ? document.getElementById('m_item_source').value : '').trim() || null;
  var suppSelect = document.getElementById('m_item_supplier_contractor_id');
  var rawSuppVal = suppSelect ? suppSelect.value : '';
  var isKeepSupplier = (rawSuppVal === '__keep__');
  var suppId = null;
  var suppName = null;

  if (isKeepSupplier) {
    // Сохраняем текущего поставщика без перезаписи
  } else if (rawSuppVal && !isNaN(parseInt(rawSuppVal, 10))) {
    suppId = parseInt(rawSuppVal, 10);
    var foundSc = (S.contractors || []).find(function(c) { return c.id === suppId; });
    suppName = foundSc ? (foundSc.name_short || foundSc.name) : ((suppSelect && suppSelect.selectedIndex > 0) ? suppSelect.options[suppSelect.selectedIndex].text : null);
  }

  var shipMethod = (document.getElementById('m_item_shipment_method') ? document.getElementById('m_item_shipment_method').value : '').trim() || null;
  var comment = (document.getElementById('m_item_comment') ? document.getElementById('m_item_comment').value : '').trim() || null;

  var qtyInput = document.getElementById('m_item_qty');
  var rawQty = qtyInput ? qtyInput.value.trim() : '';
  var qty = (rawQty !== '' && !isNaN(Number(rawQty))) ? Number(rawQty) : null;

  var unit = (document.getElementById('m_item_unit') ? document.getElementById('m_item_unit').value : 'шт.').trim() || 'шт.';
  var priceCust = parseFloat(document.getElementById('m_item_price_cust') ? document.getElementById('m_item_price_cust').value : 0) || 0;
  var priceCont = parseFloat(document.getElementById('m_item_price_cont') ? document.getElementById('m_item_price_cont').value : 0) || 0;

  var finalSupplier = null;
  if (source === 'warehouse') {
    finalSupplier = 'Склад';
    suppId = null;
    isKeepSupplier = false;
  } else if (source === 'supplier') {
    finalSupplier = suppName || null;
  }

  var payload = {
    work_type: name,
    article: artPlan || null,
    article_plan: artPlan || null,
    manufacturer: manufacturer,
    source: source,
    supplier_contractor_id: isKeepSupplier ? undefined : suppId,
    supplier: isKeepSupplier ? undefined : finalSupplier,
    shipment_method: shipMethod,
    comment: comment,
    quantity: qty,
    unit: unit,
    price_customer: priceCust,
    amount_customer: (qty !== null && qty !== undefined) ? qty * priceCust : 0,
    price_contractor: priceCont,
    amount_contractor: (qty !== null && qty !== undefined) ? qty * priceCont : 0
  };
  if (isKeepSupplier) {
    delete payload.supplier_contractor_id;
    delete payload.supplier;
  }

  var url = itemId
    ? ('/tasks/' + encodeURIComponent(taskId) + '/items/' + itemId)
    : ('/tasks/' + encodeURIComponent(taskId) + '/items');
  var method = itemId ? 'PUT' : 'POST';

  api(url, {
    method: method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка сохранения: ' + res.error);
    var m = document.getElementById('modal_item_add') || document.getElementById('modal_item_edit');
    if (m) m.remove();
    refreshTaskItemsList(taskId);
    if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
    if (typeof showToast === 'function') showToast(itemId ? '✓ Позиция обновлена' : '✓ Позиция добавлена');
  })
  .catch(function(err) {
    alert('Ошибка: ' + (err.message || err));
  });
}

function openEditItemModal(taskId, itemId) {
  api('/tasks/' + encodeURIComponent(taskId) + '/items')
    .then(function(list) {
      var it = (list || []).find(function(x) { return x.id === itemId; });
      if (!it) return alert('Позиция не найдена');

      var activeSuppliers = (S.contractors || []).filter(function(c) {
        return c.type === 'supplier' && !c.is_own && c.status === 'active';
      });

      var foundSuppInActive = false;
      var suppOptions = '<option value="">(Не назначен)</option>';
      activeSuppliers.forEach(function(c) {
        var sel = (it.supplier_contractor_id && Number(it.supplier_contractor_id) === Number(c.id));
        if (sel) foundSuppInActive = true;
        suppOptions += '<option value="' + c.id + '"' + (sel ? ' selected' : '') + '>' + escHtml(c.name_short || c.name) + '</option>';
      });

      // Если у строки был неактивный supplier_contractor_id или исторический текстовый поставщик,
      // добавляем опцию сохранения текущего поставщика (keep/legacy)
      if (!foundSuppInActive && (it.supplier_contractor_id || it.supplier)) {
        var histLabel = it.supplier_contractor_name || it.supplier || ('Поставщик #' + it.supplier_contractor_id);
        suppOptions = '<option value="__keep__" selected>Текущий: ' + escHtml(histLabel) + ' (сохранить)</option>' + suppOptions;
      }

      var modalId = 'modal_item_edit';
      var oldM = document.getElementById(modalId);
      if (oldM) oldM.remove();

      var qtyVal = (it.quantity !== null && it.quantity !== undefined) ? it.quantity : '';
      var curSource = it.source || (it.supplier && it.supplier.toLowerCase().includes('склад') ? 'warehouse' : (it.supplier ? 'supplier' : ''));

      var html = '<div class="modal-overlay" id="' + modalId + '" onclick="if(event.target===this)this.remove()">' +
        '<div class="modal-box" style="max-width:580px;width:95%;padding:22px;border-radius:12px">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">' +
            '<div style="font-weight:700;font-size:1.1rem">✏️ Редактировать позицию комплектации</div>' +
            '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">✕</button>' +
          '</div>' +
          '<form id="form_edit_task_item" onsubmit="submitTaskItemForm(event, \'' + escHtml(taskId) + '\', ' + itemId + ')">' +
            '<div style="margin-bottom:10px">' +
              '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Наименование позиции *</label>' +
              '<input type="text" id="m_item_name" required value="' + escHtml(it.work_type || '') + '" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
            '</div>' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Артикул</label>' +
                '<input type="text" id="m_item_article_plan" value="' + escHtml(it.article_plan || it.article || '') + '" placeholder="CS1-1C6AU-11..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Производитель</label>' +
                '<input type="text" id="m_item_manufacturer" value="' + escHtml(it.manufacturer || '') + '" placeholder="Hyperline, Legrand, DKC..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
            '</div>' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Плановое количество</label>' +
                '<input type="number" id="m_item_qty" step="any" min="0" value="' + qtyVal + '" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Единица изм.</label>' +
                '<input type="text" id="m_item_unit" value="' + escHtml(it.unit || 'шт.') + '" list="unitsListDL" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
            '</div>' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Источник</label>' +
                '<select class="select" id="m_item_source">' +
                  '<option value="">(Источник не выбран)</option>' +
                  '<option value="warehouse"' + (curSource === 'warehouse' ? ' selected' : '') + '>Склад</option>' +
                  '<option value="supplier"' + (curSource === 'supplier' ? ' selected' : '') + '>Поставщик</option>' +
                '</select>' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Поставщик</label>' +
                '<select class="select" id="m_item_supplier_contractor_id">' +
                  suppOptions +
                '</select>' +
              '</div>' +
            '</div>' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Способ доставки</label>' +
                '<input list="shipmentMethodsDL" id="m_item_shipment_method" value="' + escHtml(it.shipment_method || '') + '" placeholder="СДЭК, Деловые Линии, Самовывоз..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Комментарий</label>' +
                '<input type="text" id="m_item_comment" value="' + escHtml(it.comment || '') + '" placeholder="Примечание по комплектации..." style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
            '</div>' +
            '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Цена Заказчика (₽)</label>' +
                '<input type="number" id="m_item_price_cust" step="any" min="0" value="' + (it.price_customer || 0) + '" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
              '<div>' +
                '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Себестоимость / Закупка (₽)</label>' +
                '<input type="number" id="m_item_price_cont" step="any" min="0" value="' + (it.price_contractor || 0) + '" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '</div>' +
            '</div>' +
            '<div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:14px">' +
              '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'' + modalId + '\').remove()">Отмена</button>' +
              '<button type="submit" class="btn btn-primary">✓ Сохранить изменения</button>' +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>';

      document.body.insertAdjacentHTML('beforeend', html);
    })
    .catch(function(err) {
      alert('Ошибка загрузки позиции: ' + (err.message || err));
    });
}

window.openSberTemplateModal = function(taskId) {
  var oldM = document.getElementById('modal_sber_presets');
  if (oldM) oldM.remove();

  var html = '<div class="modal-overlay" id="modal_sber_presets" onclick="if(event.target===this)this.remove()">' +
    '<div class="modal-box" style="max-width:620px;width:95%;padding:22px;border-radius:12px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">' +
        '<div>' +
          '<div style="font-weight:700;font-size:1.1rem;display:flex;align-items:center;gap:6px">' +
            '<span>⚡</span> Типовые спецификации материалов Заказчика' +
          '</div>' +
          '<div class="t3" style="font-size:.78rem;margin-top:2px">Сформировать спецификацию по отраслевому стандарту СКС</div>' +
        '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'modal_sber_presets\').remove()">✕</button>' +
      '</div>' +
      '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px">' +
        '<div style="border:1.5px solid var(--border);border-radius:8px;padding:12px;background:var(--bg);cursor:pointer;transition:all .15s" onclick="document.getElementById(\'sber_preset_type\').value=\'atm\';window._updateSberPresetDesc()">' +
          '<div style="font-weight:700;font-size:.88rem;margin-bottom:4px">🏧 Банкомат / УС</div>' +
          '<div class="t3" style="font-size:.74rem">Розетка 2хRJ-45, кабель UTP cat.6 (40м), патч-корды 4шт, Keystone, короб/гофра</div>' +
        '</div>' +
        '<div style="border:1.5px solid var(--border);border-radius:8px;padding:12px;background:var(--bg);cursor:pointer;transition:all .15s" onclick="document.getElementById(\'sber_preset_type\').value=\'workplaces\';window._updateSberPresetDesc()">' +
          '<div style="font-weight:700;font-size:.88rem;margin-bottom:4px">💻 Рабочие места (РМ)</div>' +
          '<div class="t3" style="font-size:.74rem">По 2 порта на РМ: розетки, кабель cat.6 (45м/РМ), патч-корды, патч-панели 19", короб</div>' +
        '</div>' +
        '<div style="border:1.5px solid var(--border);border-radius:8px;padding:12px;background:var(--bg);cursor:pointer;transition:all .15s" onclick="document.getElementById(\'sber_preset_type\').value=\'wifi_cctv\';window._updateSberPresetDesc()">' +
          '<div style="font-weight:700;font-size:.88rem;margin-bottom:4px">📶 Wi-Fi / Видеокамеры</div>' +
          '<div class="t3" style="font-size:.74rem">Точки AP/IP-камеры: кабель cat.6 (50м/тчк), разъемы RJ-45, модули Keystone, гофра d20</div>' +
        '</div>' +
        '<div style="border:1.5px solid var(--border);border-radius:8px;padding:12px;background:var(--bg);cursor:pointer;transition:all .15s" onclick="document.getElementById(\'sber_preset_type\').value=\'vols\';window._updateSberPresetDesc()">' +
          '<div style="font-weight:700;font-size:.88rem;margin-bottom:4px">🌐 ВОЛС / Оптика</div>' +
          '<div class="t3" style="font-size:.74rem">Оптический кабель 8/16 волокон (150м), кроссы 19", пигтейлы, патч-корды LC/SC, КДЗС</div>' +
        '</div>' +
      '</div>' +
      '<form onsubmit="window.applySberPreset(event, \'' + escHtml(taskId) + '\')">' +
        '<div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Выбранный типовик</label>' +
            '<select id="sber_preset_type" onchange="window._updateSberPresetDesc()" style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
              '<option value="atm">🏧 Подключение банкомата / УС</option>' +
              '<option value="workplaces">💻 Рабочие места (РМ, по 2 порта)</option>' +
              '<option value="wifi_cctv">📶 Точки Wi-Fi / Видеокамеры</option>' +
              '<option value="vols">🌐 ВОЛС (Оптическая магистраль)</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.78rem;font-weight:700;margin-bottom:4px">Количество единиц</label>' +
            '<input type="number" id="sber_preset_count" min="1" max="500" value="1" required style="width:100%;padding:6px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
        '</div>' +
        '<div id="sber_preset_preview" style="background:#f8fafc;border:1px dashed var(--border);padding:10px 14px;border-radius:6px;font-size:.78rem;margin-bottom:14px;color:var(--text-2)">' +
        '</div>' +
        '<div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center">' +
          '<label style="display:flex;align-items:center;gap:6px;font-size:.78rem;cursor:pointer">' +
            '<input type="checkbox" id="sber_replace_existing"> Заменить существующие материалы' +
          '</label>' +
          '<div class="mob-modal-footer-actions" style="display:flex;gap:8px">' +
            '<button type="button" class="btn btn-ghost" onclick="document.getElementById(\'modal_sber_presets\').remove()">Отмена</button>' +
            '<button type="submit" class="btn btn-primary">⚡ Сформировать спецификацию</button>' +
          '</div>' +
        '</div>' +
      '</form>' +
    '</div>' +
  '</div>';

  document.body.insertAdjacentHTML('beforeend', html);

  window._updateSberPresetDesc = function() {
    var type = document.getElementById('sber_preset_type').value;
    var cnt = parseInt(document.getElementById('sber_preset_count').value, 10) || 1;
    var pEl = document.getElementById('sber_preset_preview');
    if (!pEl) return;
    if (type === 'atm') {
      pEl.innerHTML = '<b>Состав на ' + cnt + ' банкомат(а/ов):</b><br>' +
        '• Розетка RJ-45 cat.6 (2 порта): ' + (1 * cnt) + ' шт.<br>' +
        '• Кабель витая пара UTP cat.6 LSZH: ' + (40 * cnt) + ' м<br>' +
        '• Патч-корд RJ-45 cat.6 (1м/2м/3м): ' + (4 * cnt) + ' шт.<br>' +
        '• Модуль Keystone RJ-45 cat.6: ' + (2 * cnt) + ' шт.<br>' +
        '• Кабель-канал/гофротруба ПВХ d20: ' + (15 * cnt) + ' м';
    } else if (type === 'workplaces') {
      pEl.innerHTML = '<b>Состав на ' + cnt + ' рабочих мест (РМ, ' + (cnt * 2) + ' портов):</b><br>' +
        '• Розетка настенная 2хRJ-45 cat.6: ' + cnt + ' шт.<br>' +
        '• Кабель витая пара UTP 4 пары кат.6 LSZH: ' + (cnt * 45) + ' м<br>' +
        '• Патч-корд коммутационный 1м кат.6: ' + (cnt * 2) + ' шт.<br>' +
        '• Патч-корд абонентский 3м кат.6: ' + (cnt * 2) + ' шт.<br>' +
        '• Патч-панель 24 порта кат.6 19" 1U: ' + Math.max(1, Math.ceil((cnt * 2) / 24)) + ' шт.<br>' +
        '• Короб кабельный 100х50: ' + (cnt * 5) + ' м';
    } else if (type === 'wifi_cctv') {
      pEl.innerHTML = '<b>Состав на ' + cnt + ' точек AP / камер:</b><br>' +
        '• Точка доступа Wi-Fi / Камера IP: ' + cnt + ' шт.<br>' +
        '• Кабель витая пара UTP кат.6 LSZH: ' + (cnt * 50) + ' м<br>' +
        '• Разъем RJ-45 cat.6 с колпачком: ' + (cnt * 2) + ' шт.<br>' +
        '• Модуль Keystone RJ-45 кат.6: ' + cnt + ' шт.<br>' +
        '• Гофротруба ПВХ d20 с протяжкой: ' + (cnt * 30) + ' м';
    } else if (type === 'vols') {
      pEl.innerHTML = '<b>Состав на ' + cnt + ' оптическую линию(й):</b><br>' +
        '• Кабель оптический 8 волокон 9/125 SM: ' + (cnt * 150) + ' м<br>' +
        '• Оптический кросс 19" 1U на 8/16 портов: ' + (cnt * 2) + ' шт.<br>' +
        '• Пигтейл оптический SM SC/UPC (или LC/UPC): ' + (cnt * 16) + ' шт.<br>' +
        '• Оптический патч-корд дуплексный 2м: ' + (cnt * 4) + ' шт.<br>' +
        '• Комплект гильз КДЗС: ' + (cnt * 16) + ' шт.';
    }
  };
  window._updateSberPresetDesc();
  var cntInput = document.getElementById('sber_preset_count');
  if (cntInput) cntInput.addEventListener('input', window._updateSberPresetDesc);
};

window.applySberPreset = function(e, taskId) {
  e.preventDefault();
  var type = document.getElementById('sber_preset_type').value;
  var cnt = parseInt(document.getElementById('sber_preset_count').value, 10) || 1;
  var replaceExisting = document.getElementById('sber_replace_existing').checked;

  var items = [];
  if (type === 'atm') {
    items.push({ work_type: 'Розетка настенная 2хRJ-45 cat.6', article_plan: 'SBR-SOCK-2X6', quantity: 1 * cnt, unit: 'шт.', supplier: 'Инсистем', price_customer: 480, price_contractor: 350 });
    items.push({ work_type: 'Кабель витая пара UTP 4 пары cat.6 LSZH нг(А)-HFLTx', article_plan: 'CS1-1C6AU-11', quantity: 40 * cnt, unit: 'м', supplier: 'Инсистем', price_customer: 72, price_contractor: 55 });
    items.push({ work_type: 'Патч-корд RJ-45 cat.6 LSZH серый 2м / 3м', article_plan: 'SBR-PC6-2M', quantity: 4 * cnt, unit: 'шт.', supplier: 'Инсистем', price_customer: 240, price_contractor: 180 });
    items.push({ work_type: 'Модуль Keystone RJ-45 cat.6 неэкранированный', article_plan: 'KEYSTONE-C6-UTP', quantity: 2 * cnt, unit: 'шт.', supplier: 'Инсистем', price_customer: 190, price_contractor: 130 });
    items.push({ work_type: 'Короб кабельный ПВХ 25х16 / гофротруба d20 с протяжкой', article_plan: 'PVC-BOX-2516', quantity: 15 * cnt, unit: 'м', supplier: 'Склад', price_customer: 85, price_contractor: 60 });
  } else if (type === 'workplaces') {
    items.push({ work_type: 'Розетка настенная 2хRJ-45 cat.6 (рабочее место РМ)', article_plan: 'SBR-SOCK-2X6-RM', quantity: cnt, unit: 'шт.', supplier: 'Инсистем', price_customer: 520, price_contractor: 380 });
    items.push({ work_type: 'Кабель витая пара UTP 4 пары cat.6 LSZH нг(А)-HFLTx', article_plan: 'CS1-1C6AU-11', quantity: cnt * 45, unit: 'м', supplier: 'Инсистем', price_customer: 72, price_contractor: 55 });
    items.push({ work_type: 'Патч-корд коммутационный 1м cat.6 LSZH', article_plan: 'PC-C6-1M-LSZH', quantity: cnt * 2, unit: 'шт.', supplier: 'Инсистем', price_customer: 195, price_contractor: 140 });
    items.push({ work_type: 'Патч-корд абонентский 3м cat.6 LSZH', article_plan: 'PC-C6-3M-LSZH', quantity: cnt * 2, unit: 'шт.', supplier: 'Инсистем', price_customer: 260, price_contractor: 190 });
    items.push({ work_type: 'Патч-панель 24 порта cat.6 19" 1U', article_plan: 'PP-24-C6-1U', quantity: Math.max(1, Math.ceil((cnt * 2) / 24)), unit: 'шт.', supplier: 'Инсистем', price_customer: 3200, price_contractor: 2400 });
    items.push({ work_type: 'Короб кабельный 100х50 мм с разделительной перегородкой', article_plan: 'BOX-100X50-DIV', quantity: cnt * 5, unit: 'м', supplier: 'Склад', price_customer: 380, price_contractor: 290 });
  } else if (type === 'wifi_cctv') {
    items.push({ work_type: 'Точка доступа Wi-Fi / IP-видеокамера', article_plan: 'AP-CCTV-DEV', quantity: cnt, unit: 'шт.', supplier: 'Заказчик', price_customer: 0, price_contractor: 0 });
    items.push({ work_type: 'Кабель витая пара UTP 4 пары cat.6 LSZH нг(А)-HFLTx', article_plan: 'CS1-1C6AU-11', quantity: cnt * 50, unit: 'м', supplier: 'Инсистем', price_customer: 72, price_contractor: 55 });
    items.push({ work_type: 'Разъем RJ-45 cat.6 с защитным колпачком', article_plan: 'RJ45-C6-BOOT', quantity: cnt * 2, unit: 'шт.', supplier: 'Инсистем', price_customer: 45, price_contractor: 30 });
    items.push({ work_type: 'Модуль Keystone RJ-45 cat.6 в патч-панель', article_plan: 'KEYSTONE-C6-UTP', quantity: cnt, unit: 'шт.', supplier: 'Инсистем', price_customer: 190, price_contractor: 130 });
    items.push({ work_type: 'Гофротруба ПВХ d20 мм с протяжкой', article_plan: 'CORR-PVC-20', quantity: cnt * 30, unit: 'м', supplier: 'Склад', price_customer: 28, price_contractor: 20 });
  } else if (type === 'vols') {
    items.push({ work_type: 'Кабель оптический 8 волокон 9/125 SM для внутренней/внешней прокладки', article_plan: 'FO-8F-SM-LSZH', quantity: cnt * 150, unit: 'м', supplier: 'Инсистем', price_customer: 95, price_contractor: 75 });
    items.push({ work_type: 'Оптический кросс 19" 1U на 8/16 портов SC/LC', article_plan: 'ODF-19-1U-16', quantity: cnt * 2, unit: 'шт.', supplier: 'Инсистем', price_customer: 2800, price_contractor: 2100 });
    items.push({ work_type: 'Пигтейл оптический SM SC/UPC (или LC/UPC) 1.5м', article_plan: 'PIGTAIL-SM-SC', quantity: cnt * 16, unit: 'шт.', supplier: 'Инсистем', price_customer: 140, price_contractor: 95 });
    items.push({ work_type: 'Оптический патч-корд дуплексный LC-LC / SC-LC 2м', article_plan: 'FO-PATCH-2M', quantity: cnt * 4, unit: 'шт.', supplier: 'Инсистем', price_customer: 420, price_contractor: 310 });
    items.push({ work_type: 'Комплект гильз КДЗС 45мм / 60мм', article_plan: 'KDZS-60MM', quantity: cnt * 16, unit: 'шт.', supplier: 'Инсистем', price_customer: 25, price_contractor: 15 });
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/items/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ items: items, replaceExisting: replaceExisting })
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка создания позиций: ' + res.error);
    var m = document.getElementById('modal_sber_presets');
    if (m) m.remove();
    refreshTaskItemsList(taskId);
    if (typeof showToast === 'function') showToast('✓ Сформировано ' + (res.count || items.length) + ' типовых позиций');
  })
  .catch(function(err) {
    alert('Ошибка: ' + (err.message || err));
  });
};

function uploadMaterialsExcel(file, taskId) {
  if (!file) return;
  if (!window.XLSX) {
    return alert('Библиотека XLSX еще не загрузилась. Подождите 1-2 секунды и попробуйте снова.');
  }

  var listEl = document.getElementById('taskItemsList');
  if (listEl) {
    listEl.innerHTML = '<div style="text-align:center;padding:26px 16px;background:#f8fafc;border:1.5px dashed #93c5fd;border-radius:8px">' +
      '<div class="spin" style="margin:0 auto 10px;width:24px;height:24px;border-top-color:var(--blue)"></div>' +
      '<div style="font-weight:700;font-size:.9rem;color:var(--text)">⏳ Идет чтение и импорт Excel-файла...</div>' +
      '<div style="font-size:.76rem;color:var(--text-3);margin-top:4px">Пожалуйста, подождите. Позиции считываются и сохраняются в базу данных.</div>' +
    '</div>';
  }

  var reader = new FileReader();
  reader.onload = async function(e) {
    try {
      var data = new Uint8Array(e.target.result);
      var wb = XLSX.read(data, { type: 'array' });
      var firstSheet = wb.Sheets[wb.SheetNames[0]];
      var rows = XLSX.utils.sheet_to_json(firstSheet, { header: 1 });
      if (!rows || rows.length < 2) {
        if (listEl) refreshTaskItemsList(taskId);
        return alert('Файл пуст или содержит только заголовки');
      }

      var headerIdx = 0;
      for (var i = 0; i < Math.min(10, rows.length); i++) {
        var rStr = (rows[i] || []).join(' ').toLowerCase();
        if (rStr.includes('наименование') || rStr.includes('кол-во') || rStr.includes('артикул')) {
          headerIdx = i;
          break;
        }
      }

      var headers = (rows[headerIdx] || []).map(function(h) { return String(h || '').trim(); });
      var findCol = function(pattern) {
        return headers.findIndex(function(h) { return pattern.test(h.toLowerCase()); });
      };

      var colName = findCol(/наименование|материал|товар|номенклатур|оборудован/);
      var colUnit = findCol(/ед\.\s*изм|ед|единиц/);
      var colQty = findCol(/кол-во|количество|qty/);
      var colArt = findCol(/артикул|код|марк/);
      var colSupp = findCol(/поставщик|склад|источник/);

      var supplierCols = [];
      headers.forEach(function(h, cIdx) {
        var hl = h.toLowerCase();
        if (hl.includes('инсистем') || hl.includes('склад') || hl.includes('анлан') || hl.includes('линдекс') || hl.includes('этм')) {
          supplierCols.push({ idx: cIdx, name: h.replace(/\s*\?.*$/, '').trim() });
        }
      });

      var parsedItems = [];
      for (var r = headerIdx + 1; r < rows.length; r++) {
        var row = rows[r];
        if (!row || !row.length) continue;
        var name = colName !== -1 ? String(row[colName] || '').trim() : '';
        if (!name || name === 'Итого' || name === 'ИТОГО') continue;

        var unit = colUnit !== -1 ? String(row[colUnit] || 'шт.').trim() : 'шт.';
        var qty = colQty !== -1 ? (parseFloat(String(row[colQty] || '1').replace(',', '.')) || 1) : 1;
        var art = colArt !== -1 ? String(row[colArt] || '').trim() : '';

        var supp = colSupp !== -1 ? String(row[colSupp] || '').trim() : '';
        if (!supp && supplierCols.length > 0) {
          for (var s = 0; s < supplierCols.length; s++) {
            var val = parseFloat(String(row[supplierCols[s].idx] || '0').replace(',', '.')) || 0;
            if (val > 0) {
              supp = supplierCols[s].name;
              break;
            }
          }
        }

        parsedItems.push({
          work_type: name,
          unit: unit || 'шт.',
          quantity: qty,
          article: art || null,
          supplier: supp || null,
          price_customer: 0,
          amount_customer: 0,
          price_contractor: 0,
          amount_contractor: 0
        });
      }

      if (!parsedItems.length) {
        if (listEl) refreshTaskItemsList(taskId);
        return alert('Не удалось распознать позиции материалов в файле. Проверьте колонки (Наименование, Ед. изм., Кол-во, Артикул).');
      }

      var replaceExisting = await confirmAction('Найдено позиций материалов: ' + parsedItems.length + '.\nЗаменить текущую спецификацию? Нажмите «OK» для полной замены или «Отмена» для добавления в конец.');

      if (listEl) {
        listEl.innerHTML = '<div style="text-align:center;padding:26px 16px;background:#f8fafc;border:1.5px dashed #93c5fd;border-radius:8px">' +
          '<div class="spin" style="margin:0 auto 10px;width:24px;height:24px;border-top-color:var(--blue)"></div>' +
          '<div style="font-weight:700;font-size:.9rem;color:var(--text)">⏳ Сохранение ' + parsedItems.length + ' позиций в базу данных...</div>' +
          '<div style="font-size:.76rem;color:var(--text-3);margin-top:4px">Спецификация синхронизируется со складом и накладной ТМЦ.</div>' +
        '</div>';
      }

      api('/tasks/' + encodeURIComponent(taskId) + '/items/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: parsedItems, replaceExisting: replaceExisting })
      })
      .then(function(res) {
        if (res.error) {
          if (listEl) refreshTaskItemsList(taskId);
          return alert('Ошибка загрузки спецификации: ' + res.error);
        }
        if (typeof showToast === 'function') showToast('✓ Загружено материалов: ' + (res.count || parsedItems.length), 'success');
        refreshTaskItemsList(taskId);
        if (typeof loadCardMaterials === 'function') loadCardMaterials(taskId);
      })
      .catch(function(err) {
        if (listEl) refreshTaskItemsList(taskId);
        alert('Ошибка импорта материалов: ' + (err.message || err));
      });
    } catch(err) {
      if (listEl) refreshTaskItemsList(taskId);
      alert('Ошибка чтения файла Excel: ' + (err.message || err));
    }
  };
  reader.readAsArrayBuffer(file);
}

// Алиасы обратной совместимости
window.addItemPrompt = openAddItemModal;
window.editItemModal = openEditItemModal;
window.openAddItemModal = openAddItemModal;
window.openEditItemModal = openEditItemModal;
window.uploadMaterialsExcel = uploadMaterialsExcel;
window.submitTaskItemForm = submitTaskItemForm;

async function deleteItemModal(taskId, itemId) {
  if (!await confirmAction('Удалить эту позицию из спецификации?')) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/items/' + itemId, {
    method: 'DELETE'
  })
  .then(function(res) {
    if (res.error) return alert('Ошибка: ' + res.error);
    refreshTaskItemsList(taskId);
  })
  .catch(function(err) {
    alert('Ошибка удаления позиции: ' + (err.message || err));
  });
}



window.openFilePreviewModal = function(source, id, filePath, fileName) {
  var old = document.getElementById('_file_preview_modal');
  if (old) old.remove();

  var modal = document.createElement('div');
  modal.id = '_file_preview_modal';
  modal.className = 'modal-overlay';
  modal.style.zIndex = '99999';
  modal.innerHTML = '<div class="modal-box" style="max-width:1050px;width:95%;max-height:92vh;display:flex;flex-direction:column;padding:0;border-radius:12px;background:#f8fafc;overflow:hidden">' +
    '<div style="padding:14px 20px;background:#fff;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
      '<div style="display:flex;align-items:center;gap:10px;min-width:0">' +
        '<span style="font-size:1.3rem">👁️</span>' +
        '<div style="min-width:0">' +
          '<div style="font-weight:700;font-size:1rem;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escHtml(fileName || 'Предпросмотр документа') + '</div>' +
          '<div style="font-size:.74rem;color:var(--text-3)">Встроенный просмотрщик документов Stockeasy</div>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;align-items:center;gap:8px">' +
        '<a id="_fprev_dl_btn" href="#" download style="display:none" class="btn btn-sm btn-ghost">📥 Скачать</a>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_file_preview_modal\').remove()" style="font-size:1.2rem;line-height:1">&times;</button>' +
      '</div>' +
    '</div>' +
    '<div id="_fprev_body" style="flex:1;overflow:auto;padding:20px;min-height:350px;background:#f1f5f9;display:flex;align-items:center;justify-content:center">' +
      '<div style="text-align:center;color:var(--text-3)"><div class="spin" style="margin:0 auto 12px"></div>Загрузка и подготовка предпросмотра документа...</div>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  var query = '';
  if (source && id) query = 'source=' + encodeURIComponent(source) + '&id=' + encodeURIComponent(id);
  else if (filePath) query = 'file_path=' + encodeURIComponent(filePath);

  api('/preview/attachment?' + query)
    .then(function(res) {
      var body = document.getElementById('_fprev_body');
      var dlBtn = document.getElementById('_fprev_dl_btn');
      if (!body) return;

      if (res.downloadUrl && dlBtn) {
        dlBtn.href = '#';
        dlBtn.removeAttribute('download');
        dlBtn.style.display = 'inline-flex';
        dlBtn.onclick = function(e) {
          e.preventDefault();
          if (typeof window.downloadAuthFile === 'function') {
            window.downloadAuthFile(res.downloadUrl, res.fileName || fileName || 'document');
          }
        };
      }

      if (res.type === 'docx') {
        body.style.display = 'block';
        body.style.padding = '24px';
        body.innerHTML = res.html || '<div style="color:var(--red);text-align:center">Документ пуст</div>';
      } else if (res.type === 'xlsx') {
        body.style.display = 'block';
        body.style.padding = '14px';
        body.style.background = '#fff';
        if (res.sheets && res.sheets.length > 0) {
          var tabs = '<div style="display:flex;gap:4px;margin-bottom:10px;border-bottom:1px solid var(--border);padding-bottom:6px;overflow-x:auto">' +
            res.sheets.map(function(sh, idx) {
              return '<button type="button" class="btn btn-xs ' + (idx === 0 ? 'btn-primary' : 'btn-ghost') + '" onclick="window._switchModalXlsxTab(' + idx + ', this)" style="font-size:.74rem;padding:3px 10px">' + escHtml(sh.name) + ' (' + sh.displayedRows + ' стр.)</button>';
            }).join('') +
          '</div>';
          var panes = res.sheets.map(function(sh, idx) {
            return '<div id="_m_xlsx_sh_' + idx + '" class="_modal_xlsx_pane" style="display:' + (idx === 0 ? 'block' : 'none') + ';overflow:auto;max-height:72vh;font-size:.8rem">' +
              sh.html +
              (sh.isTruncated ? '<div style="padding:8px;background:#fffbeb;font-size:.74rem;color:#b45309;text-align:center;margin-top:8px">Показаны первые ' + sh.displayedRows + ' строк из ' + sh.totalRows + '. Для полного анализа скачайте файл.</div>' : '') +
            '</div>';
          }).join('');
          body.innerHTML = tabs + panes;
        } else {
          body.innerHTML = '<div style="color:var(--red);text-align:center">Таблица не содержит данных</div>';
        }
      } else if (res.type === 'pdf') {
        body.style.display = 'block';
        body.style.padding = '0';
        body.innerHTML = '<iframe src="' + res.url + '" style="width:100%;height:80vh;border:none;background:#525659"></iframe>';
      } else if (res.type === 'image') {
        body.innerHTML = '<img src="' + res.url + '" style="max-width:100%;max-height:78vh;border-radius:8px;box-shadow:0 4px 16px rgba(0,0,0,0.15)">';
      } else {
        body.innerHTML = '<div style="text-align:center;padding:2rem">' +
          '<div style="font-size:3rem;margin-bottom:8px">📁</div>' +
          '<div style="font-weight:700;font-size:1.1rem;margin-bottom:6px">' + escHtml(res.fileName || 'Файл') + '</div>' +
          '<div style="color:var(--text-3);font-size:.85rem;margin-bottom:16px">Формат не поддерживает мгновенный просмотр в браузере</div>' +
          '<button type="button" class="btn btn-primary" style="padding:8px 18px" onclick="if(window.downloadAuthFile)window.downloadAuthFile(\'' + escHtml(res.downloadUrl).replace(/'/g, "\\'") + '\', \'' + escHtml(res.fileName || fileName || 'document').replace(/'/g, "\\'") + '\')">📥 Скачать файл</button>' +
        '</div>';
      }
    })
    .catch(function(err) {
      var body = document.getElementById('_fprev_body');
      if (body) body.innerHTML = '<div style="color:var(--red);text-align:center;padding:2rem">Ошибка загрузки файла: ' + escHtml(err.message) + '</div>';
    });
};

window._switchModalXlsxTab = function(idx, btn) {
  var parent = btn.parentElement;
  if (parent) {
    parent.querySelectorAll('button').forEach(function(b){ b.className = 'btn btn-xs btn-ghost'; });
    btn.className = 'btn btn-xs btn-primary';
  }
  var container = document.getElementById('_fprev_body');
  if (container) {
    container.querySelectorAll('._modal_xlsx_pane').forEach(function(p){ p.style.display = 'none'; });
    var target = document.getElementById('_m_xlsx_sh_' + idx);
    if (target) target.style.display = 'block';
  }
};

function openAttachment(id, fromContract, contractId, fileName) {
  var source = fromContract ? 'contract' : 'task';
  window.openFilePreviewModal(source, id, null, fileName || 'Документ');
}

window.approveTaskPhotoReport = async function(taskId) {
  if (!await confirmAction('Подтвердить приемку фотоотчета с объекта?')) return;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoReportAccepted: true, priemka: 'Принято (фото)' })
  }).then(function() {
    window._curPhotoReportAccepted = true;
    showToast('✓ Фотоотчет успешно принят куратором', 'success');
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      t.priemka = 'Принято (фото)';
      if (!t.rawData) t.rawData = {};
      t.rawData.photoReportAccepted = true;
    }
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  }).catch(function(err) {
    alert('Ошибка приемки фотоотчета: ' + err.message);
  });
};

function handleAttachmentUpload(taskId, type, files) {
  if (!files || !files.length) return;
  var el = document.getElementById('attachmentsList');
  if (el) el.innerHTML = '<span class="t3" style="color:var(--orange-dark);font-weight:600">⏳ Загрузка файлов на сервер...</span>';
  uploadAttachments(taskId, type, files).then(function() {
    var msg = files.length > 1 ? ('✓ Успешно прикреплено файлов: ' + files.length) : '✓ Файл успешно прикреплен к заявке';
    showToast(msg, 'success');
    refreshAttachmentsList(taskId);
  }).catch(function(err) {
    showToast('Ошибка загрузки файла: ' + (err.message || err), 'error');
    refreshAttachmentsList(taskId);
  });
}
window.handleAttachmentUpload = handleAttachmentUpload;

async function handleAttachmentDelete(attId, taskId) {
  if (!await confirmAction('Удалить этот файл из материалов заявки?')) return;
  deleteAttachment(attId).then(function() {
    showToast('Файл удален', 'info');
    refreshAttachmentsList(taskId);
  }).catch(function(err) {
    showToast('Ошибка удаления файла: ' + (err.message || err), 'error');
  });
}
window.handleAttachmentDelete = handleAttachmentDelete;

function refreshAttachmentsList(taskId) {
  var el = document.getElementById('attachmentsList');
  loadAttachments(taskId).then(function(list) {
    list = Array.isArray(list) ? list : [];
    var photoList = list.filter(function(a){ return a.type === 'photo_report' || a.type === 'scheme' || (a.mime_type && a.mime_type.startsWith('image/')); });
    var docList = list.filter(function(a){ return !photoList.includes(a); });

    var photoCount = photoList.length;
    if (!window._curTaskPhotos) window._curTaskPhotos = {};
    if (!window._curTaskPhotoAttachments) window._curTaskPhotoAttachments = {};
    window._curTaskPhotos[taskId] = photoCount;
    window._curTaskPhotoAttachments[taskId] = list.filter(function(a){ return a.type === 'photo_report'; });
    window._curPhotoReportsCount = photoCount;
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    if (typeof window.updateMobileHubCache === 'function') {
      window.updateMobileHubCache(taskId, { attachments: list });
    }

    if (!el) return;

    if (!list.length) {
      el.innerHTML = '<span class="t3">Пока ничего не загружено</span>';
      return;
    }

    var typeLabels = { photo_report: '📷 Фото', scheme: '🗺️ Схема', act: '📄 Акт', receipt: '🧾 Чек', pi_excel: '📊 Excel ПИ', order_pdf: '📑 Заказ (PDF)', checklist: '📋 Чек-лист', tz: '📑 ТЗ', project: '📐 Проект', estimate: '💰 Смета' };

    var html = '';

    // 1. Сетка фотоотчетов (Grid Gallery)
    if (photoList.length > 0) {
      html += '<div style="margin-bottom:12px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
          '<div style="font-weight:700;font-size:.82rem;color:var(--text)">📷 Фотоотчет и схемы с объекта (' + photoList.length + ' шт.)</div>' +
          '<div style="display:flex;gap:6px;align-items:center;">' +
          '<button type="button" class="btn btn-xs btn-outline" onclick="window.runAiPhotoQcForTask(\'' + escHtml(taskId) + '\')" style="color:var(--orange-dark);border-color:var(--orange);background:var(--orange-bg);font-size:.72rem;font-weight:700" title="Проверить качество монтажа на фото через ИИ Стоки">🤖 ИИ-Фотоконтроль</button>' +
          '<button type="button" class="btn btn-xs btn-outline" onclick="window.approveTaskPhotoReport(\'' + escHtml(taskId) + '\')" style="color:#16a34a;border-color:#86efac;font-size:.72rem;font-weight:700" title="Подтвердить приемку фотоотчета куратором">✓ Принять фотоотчет</button>' +
        '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(110px, 1fr));gap:8px">' +
        photoList.map(function(a) {
          var cleanName = (typeof fixMojibake === 'function' ? fixMojibake(a.original_name) : a.original_name) || 'фото';
          var isFromContract = Boolean(a.from_contract);
          var downloadCall = 'openAttachment(' + a.id + ', ' + isFromContract + ', ' + (a.contract_id || 'null') + ')';
          var deleteBtn = isFromContract ? '' : ('<button type="button" class="btn btn-xs btn-ghost" onclick="handleAttachmentDelete(' + a.id + ',\'' + escHtml(taskId) + '\')" style="color:var(--red);padding:0 3px;font-size:.72rem;line-height:1" title="Удалить">&times;</button>');
          var isImg = a.mime_type && a.mime_type.startsWith('image/');
          var authThumb = (isImg && typeof window.withAuthToken === 'function') ? window.withAuthToken('/api/attachments/' + a.id) : (isImg ? ('/api/attachments/' + a.id) : '');
          return '<div class="att-photo-card" style="background:#fff;border:1.5px solid var(--border);border-radius:6px;padding:6px;display:flex;flex-direction:column;justify-content:space-between;font-size:.75rem;min-height:75px">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
              '<span style="font-size:.7rem;font-weight:700;color:var(--blue)">' + (isImg ? '📷 Фото' : '🗺️ Схема') + '</span>' +
              deleteBtn +
            '</div>' +
            (authThumb ? ('<a href="javascript:void(0)" onclick="' + downloadCall + '" class="att-photo-thumb-link"><img src="' + escHtml(authThumb) + '" class="fo-thumb-img" loading="lazy" alt="" onerror="this.parentElement.style.display=\'none\'"></a>') : '') +
            '<a href="javascript:void(0)" onclick="' + downloadCall + '" style="font-weight:600;color:var(--text);overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;line-height:1.2;font-size:.74rem" title="' + escHtml(cleanName) + '">' + escHtml(cleanName) + '</a>' +
            '<div style="margin-top:4px;display:flex;justify-content:space-between;align-items:center">' +
              '<span style="font-size:.65rem;color:var(--text-3)">' + (a.size_bytes ? Math.round(a.size_bytes/1024) + ' КБ' : '') + '</span>' +
              '<button type="button" onclick="window.runAiPhotoQcSingle(\'' + escHtml(taskId) + '\', ' + a.id + ')" class="btn btn-xs btn-ghost" style="padding:1px 4px;font-size:.68rem;color:var(--orange-dark);font-weight:600" title="Отправить это фото Стоки на проверку качества">🤖 ИИ-Оценка</button>' +
              '<button type="button" onclick="' + downloadCall + '" class="btn btn-xs btn-ghost" style="padding:1px 4px;font-size:.68rem;color:var(--blue)">Открыть ↗</button>' +
            '</div>' +
          '</div>';
        }).join('') +
        '</div>' +
      '</div>';
    }

    // 2. Список документов (акты, спецификации, документы из договора)
    if (docList.length > 0) {
      html += '<div>' +
        '<div style="font-weight:700;font-size:.82rem;color:var(--text);margin-bottom:6px">📑 Документы и материалы Заказчика (' + docList.length + ' шт.)</div>' +
        docList.map(function(a) {
          var cleanName = (typeof fixMojibake === 'function' ? fixMojibake(a.original_name) : a.original_name) || 'документ';
          var isFromContract = Boolean(a.from_contract);
          var downloadCall = 'openAttachment(' + a.id + ', ' + isFromContract + ', ' + (a.contract_id || 'null') + ')';
          var contractBadge = isFromContract ? ' <span class="badge b-purple" style="font-size:.66rem;padding:1px 5px">📑 Из договора</span>' : '';
          var deleteBtn = isFromContract ? '' : (' <button class="btn btn-sm btn-ghost" onclick="handleAttachmentDelete(' + a.id + ',\'' + escHtml(taskId) + '\')" title="Удалить">✖</button>');

          return '<div class="field-row" style="padding:4px 0">' +
            '<div class="field-lbl">' + (typeLabels[a.type] || a.type) + contractBadge + '</div>' +
            '<div class="field-val"><a href="javascript:void(0)" onclick="' + downloadCall + '" style="font-weight:600">' + escHtml(cleanName) + '</a>' + deleteBtn + '</div>' +
          '</div>';
        }).join('') +
      '</div>';
    }

    el.innerHTML = html;
  }).catch(function(err) {
    console.warn('Error loading attachments for task ' + taskId + ':', err);
    if (el) el.innerHTML = '<span class="t3" style="color:var(--text-3)">Пока ничего не загружено</span>';
  });
}
window.refreshAttachmentsList = refreshAttachmentsList;

function refreshPortsList(taskId) {
  var el = document.getElementById('portsList');
  if (!el) return Promise.resolve();

  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var planPorts = Number(t.inOrder || t.ports || 0);
  var factPorts = (t.fact != null && t.fact !== '') ? Number(t.fact) : null;

  // Сбрасываем локальный счетчик для защиты от подтягивания чужих данных от предыдущих задач
  if (!window._curTaskPorts) window._curTaskPorts = {};
  if (window._curTaskPorts[taskId] !== undefined) {
    window._curPortsCount = window._curTaskPorts[taskId];
  } else {
    window._curPortsCount = 0;
  }

  return api('/tasks/' + encodeURIComponent(taskId) + '/ports').then(function(rows) {
    var allRows = Array.isArray(rows) ? rows : [];
    var pCount = allRows.length;
    if (!window._curTaskPorts) window._curTaskPorts = {};
    window._curTaskPorts[taskId] = pCount;
    window._curPortsCount = pCount;

    var isWorkerRole = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
    var rootTaskId = t.parentTaskId || t.parent_task_id || taskId;
    var splitParts = (typeof S !== 'undefined' && Array.isArray(S.tasks)) ? S.tasks.filter(function(x) {
      return String(x.parentTaskId || x.parent_task_id || x.id) === String(rootTaskId);
    }) : [];
    var isSplitObj = splitParts.length > 1 || allRows.some(function(r) {
      return r.source_task_id && String(r.source_task_id) !== String(taskId);
    });

    if (!window._kjContrFilter) window._kjContrFilter = {};
    var activeFilterVal = (!isWorkerRole && window._kjContrFilter[taskId]) ? window._kjContrFilter[taskId] : '';
    var filteredRows = activeFilterVal
      ? allRows.filter(function(r) { return String(r.source_task_id || r.task_id || '') === String(activeFilterVal); })
      : allRows;

    var totalLen = 0;
    var passCount = 0;
    var failCount = 0;
    var measuredCount = 0;
    var mountedCount = 0;

    allRows.forEach(function(r) {
      var l = Number(r.cable_length) || 0;
      if (l > 0) {
        totalLen += l;
        measuredCount++;
      }
      if (r.notes && r.notes.includes('confirmed')) mountedCount++;
      var st = String(r.testing_status || '').toLowerCase();
      if (st === 'pass' || st === 'ok' || st === 'годен' || st === '+') passCount++;
      else if (st === 'fail' || st === 'ошибка' || st === 'брак' || st === '-') failCount++;
    });

    factPorts = mountedCount;
    if (!window._curTaskMountedPorts) window._curTaskMountedPorts = {};
    window._curTaskMountedPorts[taskId] = mountedCount;
    var factInput = document.getElementById('cardSmrFact');
    if (factInput) factInput.value = mountedCount;

    var unmeasuredCount = pCount - measuredCount;
    if (!window._curTaskTotalCableLen) window._curTaskTotalCableLen = {};
    window._curTaskTotalCableLen[taskId] = totalLen;

    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    if (typeof window.updateMobileHubCache === 'function') {
      window.updateMobileHubCache(taskId, { ports: allRows });
    }

function _formatPortsCountLabel(count) {
  var n = Math.abs(parseInt(count, 10) || 0);
  var mod100 = n % 100;
  var mod10 = n % 10;
  var word = 'портов';
  if (mod100 < 11 || mod100 > 14) {
    if (mod10 === 1) word = 'порт';
    else if (mod10 >= 2 && mod10 <= 4) word = 'порта';
  }
  return n + ' ' + word;
}

    var badgeEl = document.getElementById('portsCountBadge');
    if (badgeEl) {
      badgeEl.textContent = _formatPortsCountLabel(pCount) + (totalLen > 0 ? (' · ' + totalLen.toFixed(1) + ' м') : '');
      badgeEl.className = pCount > 0 ? 'badge b-blue' : 'badge b-gray';
    }

    // Сводная шапка КЖ
    var avgLenStr = measuredCount > 0 ? (totalLen / measuredCount).toFixed(1) + ' м' : '—';
    var planProgressStr = planPorts > 0 ? (Math.round((pCount / planPorts) * 100) + '% от плана') : (pCount + ' линий');

    var sharedToolbarHtml = '';
    if (isSplitObj) {
      var filterSelectHtml = '';
      if (!isWorkerRole) {
        var uniqSources = [];
        var seenSrc = {};
        allRows.forEach(function(r) {
          var sid = String(r.source_task_id || r.task_id || '');
          if (sid && !seenSrc[sid]) {
            seenSrc[sid] = true;
            uniqSources.push({ id: sid, label: (r.contractor_name ? (r.contractor_name + ' (' + sid + ')') : sid) });
          }
        });
        splitParts.forEach(function(sp) {
          var sid = String(sp.id);
          if (!seenSrc[sid]) {
            seenSrc[sid] = true;
            uniqSources.push({ id: sid, label: (sp.contractor ? (sp.contractor + ' (' + sid + ')') : sid) });
          }
        });
        filterSelectHtml = '<label style="display:inline-flex;align-items:center;gap:6px;margin:0">' +
          '<span>Исполнитель в КЖ:</span>' +
          '<select class="select" id="kjContractorFilter">' +
            '<option value="">Все исполнители (' + allRows.length + ')</option>' +
            uniqSources.map(function(src) {
              return '<option value="' + escHtml(src.id) + '"' + (String(activeFilterVal) === src.id ? ' selected' : '') + '>' + escHtml(src.label) + '</option>';
            }).join('') +
          '</select>' +
        '</label>';
      }
      sharedToolbarHtml = '<div class="kj-toolbar-split">' +
        '<span>🔗 <b>Общий Кабельный журнал объекта ' + escHtml(rootTaskId) + '</b>' + (isWorkerRole ? ' (чужие строки доступны только для просмотра)' : '') + '</span>' +
        filterSelectHtml +
      '</div>';
    }

    var summaryHeaderHtml = sharedToolbarHtml +
      '<div class="kj-summary-grid" style="display:grid;grid-template-columns:repeat(auto-fit, minmax(160px, 1fr));gap:8px;margin-bottom:12px">' +
      '<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px">' +
        '<div style="font-size:.68rem;color:var(--text-3);text-transform:uppercase;font-weight:700">По плану / РД</div>' +
        '<div style="font-size:1.15rem;font-weight:700;color:var(--text)">' + (planPorts ? (planPorts + ' шт.') : '—') + '</div>' +
        '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">Смонтировано (Монт.✓): <b id="portsMountedFactCount">' + factPorts + ' шт.</b></div>' +
      '</div>' +
      '<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px">' +
        '<div style="font-size:.68rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Внесено в КЖ</div>' +
        '<div style="font-size:1.15rem;font-weight:700;color:var(--text)" id="portsTotalCount">' + pCount + ' шт.</div>' +
        '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">' + planProgressStr + '</div>' +
      '</div>' +
      '<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px">' +
        '<div style="font-size:.68rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Проложено кабеля</div>' +
        '<div style="font-size:1.15rem;font-weight:700;color:var(--text)" id="portsTotalLen">' + (totalLen > 0 ? (totalLen.toFixed(1) + ' м') : '0 м') + '</div>' +
        '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">Средняя трасса: <b>' + avgLenStr + '</b></div>' +
      '</div>' +
      '<div style="background:var(--bg);border:1px solid var(--border);border-radius:6px;padding:8px 10px">' +
        '<div style="font-size:.68rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Замеры тестером (Fluke)</div>' +
        '<div style="font-size:1.15rem;font-weight:700;color:' + (passCount > 0 ? 'var(--green)' : 'var(--text)') + '" id="portsTotalStats">' +
          '<span style="color:var(--green)">✓ ' + passCount + '</span>' +
          (failCount > 0 ? ' <span style="color:var(--red);font-size:.9rem">/ ✗ ' + failCount + '</span>' : '') +
        '</div>' +
        '<div style="font-size:.72rem;color:var(--text-3);margin-top:2px">Не измерено: <b id="portsUnmeasuredCount">' + unmeasuredCount + ' шт.</b></div>' +
      '</div>' +
    '</div>';

    if (!filteredRows.length) {
      el.innerHTML = summaryHeaderHtml +
        '<div style="padding:24px 16px;text-align:center;border:1.5px dashed var(--border);border-radius:6px;background:var(--bg)">' +
          '<div style="font-size:1.6rem;margin-bottom:6px">📊</div>' +
          '<div style="font-weight:700;font-size:.9rem;color:var(--text)">' + (allRows.length ? 'По выбранному исполнителю строк нет' : 'Кабельный журнал пока пуст') + '</div>' +
          '<div style="font-size:.78rem;color:var(--text-3);margin-top:4px;max-width:440px;margin-left:auto;margin-right:auto">' +
            'Воспользуйтесь «⚡ Мастером генерации КЖ» для автоматического создания шкафов и патч-панелей, загрузите готовую таблицу Excel или добавляйте линии вручную.' +
          '</div>' +
          (cardMobCan('smr_field_work') ? (
            '<div style="display:flex;justify-content:center;gap:8px;margin-top:14px;flex-wrap:wrap">' +
              '<button type="button" class="btn btn-sm btn-primary" onclick="window.openCableJournalGeneratorModal(\'' + taskId + '\')">⚡ Мастер генерации КЖ</button>' +
              '<label class="btn btn-sm btn-outline" style="cursor:pointer">' +
                '📥 Загрузить КЖ из Excel' +
                '<input type="file" accept=".xlsx,.xls" style="display:none" onchange="uploadCableJournalExcel(this.files[0], \'' + taskId + '\')">' +
              '</label>' +
              '<button type="button" class="btn btn-sm btn-ghost" onclick="addPortRow(\'' + taskId + '\')">+ Добавить строку</button>' +
            '</div>'
          ) : '') +
        '</div>';
      var emptyFltEl = document.getElementById('kjContractorFilter');
      if (emptyFltEl) {
        emptyFltEl.addEventListener('change', function() {
          window._kjContrFilter[taskId] = this.value;
          refreshPortsList(taskId);
        });
      }
      return;
    }

    var rowsHtml = filteredRows.map(function(r, idx) {
      var st = String(r.testing_status || '').toLowerCase();
      var isReserve = (st === 'reserve') || (r.marking && r.marking.toUpperCase().includes('РЕЗЕРВ'));
      var isPass = (st === 'pass' || st === 'ok' || st === 'годен' || st === '+') && !isReserve;
      var isFail = (st === 'fail' || st === 'ошибка' || st === 'брак' || st === '-') && !isReserve;
      var cLenVal = (r.cable_length != null && r.cable_length !== '') ? r.cable_length : '';
      var isConfirmed = (r.notes && r.notes.includes('confirmed'));
      var canEditRow = (r.can_edit !== false) && cardMobCan('smr_field_work');
      var rowDisabledAttr = canEditRow ? '' : 'disabled ';
      var contrLabel = r.contractor_name || (r.source_task_id ? r.source_task_id : '—');

      var testSelectHtml = '';
      if (isReserve) {
        testSelectHtml = '<span class="badge b-gray" style="font-size:.7rem;padding:2px 6px">⚪ Резерв</span>';
      } else {
        testSelectHtml = '<select class="input input-sm port-status-select" ' + rowDisabledAttr + 'style="width:100%;padding:2px 3px;font-size:.73rem;font-weight:600;color:' + (isPass ? 'var(--green)' : (isFail ? 'var(--red)' : 'var(--text-3)')) + '" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'testingStatus\',this.value); this.style.color = (this.value===\'pass\'?\'var(--green)\':(this.value===\'fail\'?\'var(--red)\':\'var(--text-3)\'))">' +
          '<option value="untested"' + (!isPass && !isFail ? ' selected' : '') + ' style="color:var(--text-3)">○ Не измер.</option>' +
          '<option value="pass"' + (isPass ? ' selected' : '') + ' style="color:var(--green)">✓ PASS</option>' +
          '<option value="fail"' + (isFail ? ' selected' : '') + ' style="color:var(--red)">✗ FAIL</option>' +
          '<option value="reserve"' + (isReserve ? ' selected' : '') + ' style="color:var(--text-3)">⚪ Резерв</option>' +
        '</select>';
      }

      var confirmCheckbox = '<label class="kj-mounted-label" style="display:flex;align-items:center;justify-content:center;cursor:' + (canEditRow ? 'pointer' : 'not-allowed') + '" title="Подтверждение фактической длины монтажником">' +
        '<input type="checkbox" class="port-mounted-checkbox" ' + rowDisabledAttr + (isConfirmed ? 'checked ' : '') + 'onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'notes\',this.checked?\'confirmed\':\'\');var l=this.parentElement.querySelector(\'.kj-mounted-pill-lbl\');if(l)l.textContent=this.checked?\'✓ Смонтирован\':\'Монт. ✓\';">' +
        '<span class="kj-mounted-pill-lbl">' + (isConfirmed ? '✓ Смонтирован' : 'Монт. ✓') + '</span>' +
      '</label>';

      return '<tr class="kj-card-row ' + (canEditRow ? '' : 'kj-row-readonly') + '" style="border-bottom:1px solid var(--border);font-size:.78rem;' + (isReserve ? 'background:#f8fafc;opacity:.85' : '') + '" data-port-id="' + r.id + '"' + (!canEditRow ? ' title="Строка другого исполнителя (только просмотр)"' : '') + '>' +
        '<td class="kj-cell kj-cell-num" data-label="№" style="padding:3px 4px;text-align:center;color:var(--text-3);font-size:.72rem">' + (idx + 1) + '</td>' +
        '<td class="kj-cell kj-cell-contr" data-label="Исполнитель" style="padding:3px 4px"><span class="kj-contr-badge" title="' + escHtml(contrLabel + (r.source_task_id ? (' · ' + r.source_task_id) : '')) + '">' + escHtml(contrLabel) + '</span></td>' +
        '<!-- ШКАФ (слева) -->' +
        '<td class="kj-cell kj-cell-cab" data-label="Шкаф" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem" value="' + (r.cabinet || '').replace(/"/g, '&quot;') + '" placeholder="ТКШ-1" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'cabinet\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-unit" data-label="Юнит" style="padding:3px 4px;text-align:center">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;text-align:center" value="' + (r.unit || '').replace(/"/g, '&quot;') + '" placeholder="24U" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'unit\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-pp" data-label="ПП №" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;text-align:center" value="' + (r.patch_panel || '').replace(/"/g, '&quot;') + '" placeholder="ПП-1" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'patchPanel\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-port" data-label="Порт ПП" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;text-align:center;font-weight:600" value="' + (r.port_number || '').replace(/"/g, '&quot;') + '" placeholder="1" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'portNumber\',this.value)">' +
        '</td>' +
        '<!-- ТРАССА (центр) -->' +
        '<td class="kj-cell kj-cell-mark" data-label="Маркировка" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;font-weight:700;color:' + (isReserve ? 'var(--text-3)' : 'var(--blue)') + '" value="' + (r.marking || '').replace(/"/g, '&quot;') + '" placeholder="2.1К" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'marking\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-cable" data-label="Кабель" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem" value="' + (r.cable_mark || '').replace(/"/g, '&quot;') + '" placeholder="UTP Cat.5e" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'cableMark\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-len" data-label="Длина (м)" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm port-len-input" ' + rowDisabledAttr + 'data-field="cableLength" style="width:100%;padding:2px 4px;font-size:.76rem;text-align:right;font-weight:600" value="' + cLenVal + '" placeholder="0" oninput="_updatePortsTotalsUI(\'' + taskId + '\')" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'cableLength\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-mounted" data-label="Монтаж" style="padding:3px 4px;text-align:center">' + confirmCheckbox + '</td>' +
        '<td class="kj-cell kj-cell-test" data-label="Тест Fluke" style="padding:3px 4px">' + testSelectHtml + '</td>' +
        '<!-- РАБОЧЕЕ МЕСТО (справа) -->' +
        '<td class="kj-cell kj-cell-floor" data-label="Этаж" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;text-align:center" value="' + (r.floor || '').replace(/"/g, '&quot;') + '" placeholder="2" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'floor\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-room" data-label="Помещение / РМ" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem" value="' + (r.room || '').replace(/"/g, '&quot;') + '" placeholder="Рабочее место" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'room\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-outlet" data-label="Розетка РМ" style="padding:3px 4px">' +
          '<input type="text" class="input input-sm" ' + rowDisabledAttr + 'style="width:100%;padding:2px 4px;font-size:.76rem;font-weight:600" value="' + (r.outlet_marking || r.marking || '').replace(/"/g, '&quot;') + '" placeholder="2.1К" onchange="savePortField(' + r.id + ',\'' + taskId + '\',\'outletMarking\',this.value)">' +
        '</td>' +
        '<td class="kj-cell kj-cell-del" data-label="Удалить" style="padding:3px 4px;text-align:center">' +
          (canEditRow
            ? '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 5px;color:var(--red);opacity:.7;font-size:.74rem" title="Удалить строку" onclick="deletePortRow(' + r.id + ',\'' + taskId + '\')">✖</button>'
            : '<span class="t3" title="Строка другого исполнителя (только просмотр)">🔒</span>') +
        '</td>' +
      '</tr>';
    }).join('');

    var pagerHtml = '<div class="kj-mob-pager" id="kjMobPager" data-total="' + filteredRows.length + '">' +
      '<button type="button" class="kj-mob-pager-btn" id="kjMobPrev" aria-label="Предыдущий порт" disabled>‹</button>' +
      '<span class="kj-mob-pager-info" id="kjMobPagerInfo">Порт 1 из ' + filteredRows.length + (filteredRows.length > 1 ? ' · Свайп' : '') + '</span>' +
      '<button type="button" class="kj-mob-pager-btn" id="kjMobNext" aria-label="Следующий порт"' + (filteredRows.length <= 1 ? ' disabled' : '') + '>›</button>' +
    '</div>';

    el.innerHTML = summaryHeaderHtml +
      pagerHtml +
      '<div class="kj-table-wrap" style="overflow-x:auto;border:1.5px solid var(--border);border-radius:6px;margin-bottom:10px;background:var(--card)">' +
        '<table class="kj-table" style="width:100%;border-collapse:collapse;text-align:left;font-size:.78rem;min-width:1120px">' +
          '<thead><tr style="background:var(--bg);font-size:.72rem;color:var(--text-3);border-bottom:1.5px solid var(--border)">' +
            '<th style="padding:6px 4px;width:26px;text-align:center">№</th>' +
            '<th style="padding:6px 4px;width:130px">Исполнитель</th>' +
            '<th style="padding:6px 4px;width:85px">Шкаф</th>' +
            '<th style="padding:6px 4px;width:45px;text-align:center">Юнит</th>' +
            '<th style="padding:6px 4px;width:60px;text-align:center">ПП №</th>' +
            '<th style="padding:6px 4px;width:55px;text-align:center">Порт ПП</th>' +
            '<th style="padding:6px 4px;width:80px">Маркировка</th>' +
            '<th style="padding:6px 4px;width:125px">Марка кабеля</th>' +
            '<th style="padding:6px 4px;width:70px;text-align:right">Длина (м)</th>' +
            '<th style="padding:6px 4px;width:50px;text-align:center" title="Подтверждение длины монтажником">Монт.✓</th>' +
            '<th style="padding:6px 4px;width:95px">Тест Fluke</th>' +
            '<th style="padding:6px 4px;width:50px;text-align:center">Этаж</th>' +
            '<th style="padding:6px 4px;min-width:110px">Помещение / РМ</th>' +
            '<th style="padding:6px 4px;width:80px">Розетка РМ</th>' +
            '<th style="padding:6px 4px;width:28px;text-align:center"></th>' +
          '</tr></thead>' +
          '<tbody id="portsTableBody">' + rowsHtml + '</tbody>' +
        '</table>' +
      '</div>';

    var fltEl = document.getElementById('kjContractorFilter');
    if (fltEl) {
      fltEl.addEventListener('change', function() {
        window._kjContrFilter[taskId] = this.value;
        refreshPortsList(taskId);
      });
    }

    var portsBody = document.getElementById('portsTableBody');
    (function setupKjMobileSwipePager() {
      var prevBtn = document.getElementById('kjMobPrev');
      var nextBtn = document.getElementById('kjMobNext');
      var infoEl = document.getElementById('kjMobPagerInfo');
      if (!portsBody || !infoEl) return;
      var cards = Array.prototype.slice.call(portsBody.querySelectorAll('tr.kj-card-row'));
      var total = cards.length;
      if (!total) return;

      function getStepWidth() {
        var firstCard = cards[0];
        var cw = firstCard ? firstCard.getBoundingClientRect().width : 0;
        var base = cw || portsBody.clientWidth || 320;
        return base + 10;
      }

      function updatePagerState() {
        var step = getStepWidth();
        var activeIdx = step > 0 ? (Math.round(portsBody.scrollLeft / step) + 1) : 1;
        if (activeIdx < 1) activeIdx = 1;
        if (activeIdx > total) activeIdx = total;
        infoEl.textContent = 'Порт ' + activeIdx + ' из ' + total + (total > 1 ? ' · Свайп' : '');
        if (prevBtn) prevBtn.disabled = activeIdx <= 1;
        if (nextBtn) nextBtn.disabled = activeIdx >= total;
      }

      if (prevBtn) {
        prevBtn.addEventListener('click', function() {
          var step = getStepWidth();
          portsBody.scrollBy({ left: -step, behavior: 'smooth' });
        });
      }
      if (nextBtn) {
        nextBtn.addEventListener('click', function() {
          var step = getStepWidth();
          portsBody.scrollBy({ left: step, behavior: 'smooth' });
        });
      }
      var scrollRaf = null;
      portsBody.addEventListener('scroll', function() {
        if (scrollRaf) return;
        scrollRaf = requestAnimationFrame(function() {
          scrollRaf = null;
          updatePagerState();
        });
      }, { passive: true });
      updatePagerState();
    })();
    if (portsBody) {
      portsBody.addEventListener('keydown', async function(event) {
        if (event.key !== 'Enter' && event.key !== 'Tab') return;
        var target = event.target;
        if (!target || !target.matches('input, select, textarea') || target.disabled || target.readOnly) return;
        var fields = Array.prototype.slice.call(portsBody.querySelectorAll('input, select, textarea')).filter(function(field) {
          return !field.disabled && !field.readOnly && field.type !== 'hidden';
        });
        var currentIndex = fields.indexOf(target);
        if (currentIndex < 0) return;

        var nextField = null;
        if (event.key === 'Enter') {
          var row = target.closest('tr');
          var columnIndex = target.closest('td') ? target.closest('td').cellIndex : -1;
          var nextRow = row && row.nextElementSibling;
          if (nextRow && columnIndex >= 0) {
            nextField = nextRow.children[columnIndex] ? nextRow.children[columnIndex].querySelector('input, select, textarea') : null;
          } else if (!nextRow && columnIndex >= 0) {
            event.preventDefault();
            event.stopPropagation();
            if (typeof target.onchange === 'function') target.onchange();
            if (await confirmAction('Добавить новую строку?')) {
              addPortRow(taskId).then(function() {
                var newBody = document.getElementById('portsTableBody');
                if (newBody) {
                  var newRows = newBody.querySelectorAll('tr');
                  var lastR = newRows[newRows.length - 1];
                  if (lastR && lastR.children[columnIndex]) {
                    var nf = lastR.children[columnIndex].querySelector('input, select, textarea');
                    if (nf && !nf.disabled && !nf.readOnly) {
                      nf.focus();
                      if (typeof nf.select === 'function' && nf.type !== 'checkbox') nf.select();
                    }
                  }
                }
              });
            } else {
              target.focus();
            }
            return;
          }
        } else {
          nextField = fields[currentIndex + (event.shiftKey ? -1 : 1)] || null;
        }

        event.preventDefault();
        event.stopPropagation();
        target.blur();
        if (nextField && !nextField.disabled && !nextField.readOnly) {
          nextField.focus();
          if (typeof nextField.select === 'function' && nextField.type !== 'checkbox') nextField.select();
        }
      });
    }
  }).catch(function(err) {
    console.error('Ошибка загрузки портов КЖ:', err);
    if (!window._curTaskPorts) window._curTaskPorts = {};
    window._curTaskPorts[taskId] = 0;
    window._curPortsCount = 0;
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    if (el) {
      el.innerHTML = '<div style="padding:16px;text-align:center;border:1.5px dashed var(--border);border-radius:6px;background:var(--bg)">' +
        '<div style="font-size:1.4rem;margin-bottom:4px">⚠️</div>' +
        '<div style="font-weight:600;font-size:.85rem;color:var(--text)">Не удалось загрузить кабельный журнал</div>' +
        '<div style="font-size:.75rem;color:var(--text-3);margin-top:2px">' + escHtml(err && err.message ? err.message : 'Ошибка при обращении к серверу') + '</div>' +
        '<button type="button" class="btn btn-xs btn-ghost" style="margin-top:8px" onclick="refreshPortsList(\'' + taskId + '\')">🔄 Повторить попытку</button>' +
      '</div>';
    }
  });
}

function savePortField(rowId, taskId, field, value) {
  var data = {};
  if (field === 'cableLength') {
    if (value !== null && value !== undefined && value !== '') {
      var parsedL = parseFloat(String(value).replace(',', '.'));
      data[field] = !isNaN(parsedL) ? parsedL : null;
    } else {
      data[field] = null;
    }
  } else {
    data[field] = value;
  }

  api('/ports/' + rowId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  }).then(function() {
    var mountedCount = _updatePortsTotalsUI(taskId);
    if (field === 'notes') updateField(taskId, 'fact', mountedCount);
  }).catch(function(err) {
    console.error('Ошибка сохранения ячейки порта:', err);
  });
}

function _updatePortsTotalsUI(taskId) {
  var rows = document.querySelectorAll('#portsTableBody tr');
  var pCount = rows.length;
  var totalLen = 0;
  var passCount = 0;
  var failCount = 0;
  var measuredCount = 0;
  var mountedCount = 0;

  rows.forEach(function(r) {
    var lenInp = r.querySelector('.port-len-input');
    if (lenInp && lenInp.value) {
      var l = parseFloat(String(lenInp.value).replace(',', '.'));
      if (!isNaN(l) && l > 0) {
        totalLen += l;
        measuredCount++;
      }
    }
    if (r.querySelector('.port-mounted-checkbox:checked')) mountedCount++;
    var sel = r.querySelector('.port-status-select');
    if (sel) {
      if (sel.value === 'pass') passCount++;
      else if (sel.value === 'fail') failCount++;
    }
  });

  if (!window._curTaskPorts) window._curTaskPorts = {};
  window._curTaskPorts[taskId] = pCount;
  window._curPortsCount = pCount;
  if (!window._curTaskMountedPorts) window._curTaskMountedPorts = {};
  window._curTaskMountedPorts[taskId] = mountedCount;
  var factInput = document.getElementById('cardSmrFact');
  if (factInput) factInput.value = mountedCount;
  var mountedFactEl = document.getElementById('portsMountedFactCount');
  if (mountedFactEl) mountedFactEl.textContent = mountedCount + ' шт.';

  if (!window._curTaskTotalCableLen) window._curTaskTotalCableLen = {};
  window._curTaskTotalCableLen[taskId] = totalLen;

  var totalCountEl = document.getElementById('portsTotalCount');
  if (totalCountEl) totalCountEl.textContent = pCount + ' шт.';
  var totalLenEl = document.getElementById('portsTotalLen');
  if (totalLenEl) totalLenEl.textContent = totalLen > 0 ? (totalLen.toFixed(1) + ' м') : '0 м';
  var totalStatsEl = document.getElementById('portsTotalStats');
  if (totalStatsEl) {
    totalStatsEl.innerHTML = '<span style="color:var(--green)">✓ ' + passCount + '</span>' +
      (failCount > 0 ? ' <span style="color:var(--red);font-size:.9rem">/ ✗ ' + failCount + '</span>' : '');
  }
  var unmeasuredEl = document.getElementById('portsUnmeasuredCount');
  if (unmeasuredEl) unmeasuredEl.textContent = (pCount - measuredCount) + ' шт.';

  var badgeEl = document.getElementById('portsCountBadge');
  if (badgeEl) {
    badgeEl.textContent = _formatPortsCountLabel(pCount) + (totalLen > 0 ? (' · ' + totalLen.toFixed(1) + ' м') : '');
    badgeEl.className = pCount > 0 ? 'badge b-blue' : 'badge b-gray';
  }

  if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  return mountedCount;
}

function addPortRow(taskId) {
  var rows = document.querySelectorAll('#portsTableBody tr');
  var count = rows.length;
  var nextNum = count + 1;
  var defaultCabinet = 'ТКШ-1';
  var defaultPatch = 'ПП-1';
  var defaultFloor = '1';
  var defaultBuilding = 'Корпус 1';
  var defaultCableMark = 'UTP Cat.5e';

  if (count > 0) {
    var lastRow = rows[count - 1];
    var inps = lastRow.querySelectorAll('input');
    if (inps && inps.length >= 10) {
      if (inps[0].value) defaultBuilding = inps[0].value;
      if (inps[1].value) defaultFloor = inps[1].value;
      if (inps[2].value) defaultCabinet = inps[2].value;
      if (inps[3].value) defaultPatch = inps[3].value;
      var lastPNum = parseInt(inps[4].value);
      if (!isNaN(lastPNum)) {
        if (lastPNum >= 24) {
          var pMatch = defaultPatch.match(/\d+/);
          var nextPIdx = pMatch ? (parseInt(pMatch[0]) + 1) : 2;
          defaultPatch = 'ПП-' + nextPIdx;
          nextNum = 1;
        } else {
          nextNum = lastPNum + 1;
        }
      }
      if (inps[8].value) defaultCableMark = inps[8].value;
    }
  }

  var nextMark = defaultFloor + '.' + (nextNum < 10 ? '0' + nextNum : nextNum);

  return api('/tasks/' + taskId + '/ports', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      portNumber: String(nextNum),
      marking: nextMark,
      room: '',
      cabinet: defaultCabinet,
      unit: '',
      patchPanel: defaultPatch,
      building: defaultBuilding,
      floor: defaultFloor,
      cableMark: defaultCableMark,
      outletMarking: '',
      cableLength: null,
      crimping: 'T568B',
      testingStatus: 'untested'
    })
  }).then(function() {
    return refreshPortsList(taskId);
  });
}

async function deletePortRow(rowId, taskId) {
  if (!await confirmAction('Удалить эту строку кабельного журнала?')) return;
  api('/ports/' + rowId, { method: 'DELETE' }).then(function() {
    refreshPortsList(taskId);
  });
}

function uploadCableJournalExcel(file, taskId) {
  if (!file) return;
  if (!window.XLSX) {
    return alert('Библиотека XLSX еще не загрузилась. Подождите 1-2 секунды и попробуйте снова.');
  }

  var reader = new FileReader();
  reader.onload = async function(e) {
    try {
      var data = new Uint8Array(e.target.result);
      var wb = XLSX.read(data, { type: 'array' });
      var sheetName = wb.SheetNames[0];
      for (var s = 0; s < wb.SheetNames.length; s++) {
        var sn = wb.SheetNames[s].toLowerCase();
        if (sn.includes('кж') || sn.includes('кабель') || sn.includes('порт') || sn.includes('journal')) {
          sheetName = wb.SheetNames[s];
          break;
        }
      }

      var sheet = wb.Sheets[sheetName];
      var rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (!rows || rows.length < 2) {
        return alert('Файл пуст или содержит только одну строку.');
      }

      // Определение строки заголовков (учитываем файлы с шапкой-метаданными вроде "Позиции в шкафу...")
      var headerIdx = 0;
      for (var i = 0; i < Math.min(15, rows.length); i++) {
        var rowText = (rows[i] || []).join(' ').toLowerCase();
        if (rowText.includes('маркировк') || rowText.includes('пп порт') || rowText.includes('пп №') || (rowText.includes('порт') && rowText.includes('№ п/п'))) {
          headerIdx = i;
          break;
        }
      }

      var headers = (rows[headerIdx] || []).map(function(h) { return String(h || '').trim().toLowerCase(); });

      var findCol = function(patterns) {
        return headers.findIndex(function(h) {
          return patterns.some(function(p) { return h.includes(p); });
        });
      };

      var colBuilding = findCol(['корпус', 'здание', 'строение', 'объект']);
      var colFloor    = findCol(['этаж', 'ярус']);
      var colPatch    = findCol(['пп №', 'пп', 'патч-панель', 'кросс', 'панель', 'patch']);
      var colPort     = findCol(['пп порт', 'порт пп', 'порт', 'port']);
      var colMarking  = findCol(['маркировка', 'бирка', 'marking']);
      var colCableMark= findCol(['марка кабеля', 'тип кабеля', 'кабель']);
      var colLen      = findCol(['длина', 'метраж', 'length', 'м.']);
      var colRoom     = findCol(['кабинет', 'помещен', 'комнат', 'room']);
      var colOutlet   = findCol(['маркировка порта рм', 'розетк', 'рм', 'порт рм', 'точка']);
      var colCabinet  = findCol(['шкаф', 'ткш', 'стойка', 'rack', 'cabinet']);
      var colUnit     = findCol(['юнит', 'unit', ' u']);
      var colTesting  = findCol(['тест', 'правильн', 'статус', 'fluke', 'годен', 'результат']);
      var colNotes    = findCol(['примечание', 'комментар', 'note']);

      var parsedPorts = [];
      for (var r = headerIdx + 1; r < rows.length; r++) {
        var row = rows[r];
        if (!row || !row.length) continue;

        var portNumber  = colPort !== -1 ? String(row[colPort] || '').trim() : '';
        var marking     = colMarking !== -1 ? String(row[colMarking] || '').trim() : '';
        var building    = colBuilding !== -1 ? String(row[colBuilding] || '').trim() : '';
        var floor       = colFloor !== -1 ? String(row[colFloor] || '').trim() : '';
        var cabinet     = colCabinet !== -1 ? String(row[colCabinet] || '').trim() : 'ТКШ-1';
        var unit        = colUnit !== -1 ? String(row[colUnit] || '').trim() : '';
        var patchPanel  = colPatch !== -1 ? String(row[colPatch] || '').trim() : '';
        var cableMark   = colCableMark !== -1 ? String(row[colCableMark] || '').trim() : '';
        var room        = colRoom !== -1 ? String(row[colRoom] || '').trim() : '';
        var outletMark  = colOutlet !== -1 ? String(row[colOutlet] || '').trim() : '';
        var notes       = colNotes !== -1 ? String(row[colNotes] || '').trim() : '';

        var rawLen = colLen !== -1 ? String(row[colLen] != null ? row[colLen] : '').trim().replace(',', '.') : '';
        var cableLength = rawLen !== '' ? parseFloat(rawLen) : null;
        if (isNaN(cableLength)) cableLength = null;

        var rawTesting  = colTesting !== -1 ? String(row[colTesting] || '').trim() : '';

        if (!portNumber && !marking && !room && !cabinet && !patchPanel && cableLength == null) continue;

        if (!portNumber && marking) portNumber = marking;
        else if (!portNumber) portNumber = String(parsedPorts.length + 1);

        var testingStatus = 'untested';
        var tLower = rawTesting.toLowerCase();
        if (tLower.includes('fail') || tLower.includes('ошиб') || tLower.includes('брак') || tLower.includes('не') || tLower === '-') {
          testingStatus = 'fail';
        } else if (tLower.includes('pass') || tLower.includes('ok') || tLower.includes('годен') || tLower === '+') {
          testingStatus = 'pass';
        } else if (cableLength != null && cableLength > 0) {
          testingStatus = 'pass';
        }

        parsedPorts.push({
          portNumber: portNumber,
          marking: marking,
          building: building,
          floor: floor,
          cabinet: cabinet,
          unit: unit,
          patchPanel: patchPanel,
          cableMark: cableMark,
          room: room,
          outletMarking: outletMark,
          cableLength: cableLength,
          notes: notes,
          crimping: 'T568B',
          testingStatus: testingStatus
        });
      }

      if (!parsedPorts.length) {
        if (typeof showToast === 'function') {
          showToast('Не удалось распознать строки кабельного журнала в файле. Скачайте типовой шаблон по кнопке «Шаблон Excel» в шапке КЖ.', 'error');
        } else {
          alert('Не удалось распознать строки кабельного журнала в файле. Скачайте типовой шаблон по кнопке «Шаблон Excel» в шапке КЖ.');
        }
        return;
      }

      var replaceExisting = await confirmAction(
        'Найдено ' + parsedPorts.length + ' записей портов.\n\n' +
        'Нажмите «ОК», чтобы заменить текущий кабельный журнал новыми данными из файла.\n' +
        'Нажмите «Отмена», чтобы добавить найденные строки к уже существующим.'
      );

      api('/tasks/' + taskId + '/ports/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ports: parsedPorts, replaceExisting: replaceExisting })
      }).then(function(res) {
        if (res && res.error) return alert('Ошибка загрузки: ' + res.error);
        if (typeof showToast === 'function') {
          showToast('Кабельный журнал загружен (' + (res.count || parsedPorts.length) + ' портов)', 'success');
        } else {
          alert('Кабельный журнал успешно загружен (' + (res.count || parsedPorts.length) + ' портов)');
        }
        refreshPortsList(taskId);
      }).catch(function(err) {
        alert('Ошибка при сохранении кабельного журнала: ' + (err.message || err));
      });

    } catch(err) {
      alert('Ошибка при чтении файла Excel: ' + (err.message || err));
    }
  };
  reader.readAsArrayBuffer(file);
}

// Экспорт функций в window
window.refreshPortsList = refreshPortsList;
window.savePortField = savePortField;
window.addPortRow = addPortRow;
window.deletePortRow = deletePortRow;
window.uploadCableJournalExcel = uploadCableJournalExcel;
window.savePortRow = function(rowId, taskId) { /* legacy stub */ };

var fieldLabels = {
  status: 'Статус заявки',
  priority: 'Приоритет',
  stage: 'Этап',
  stageNum: 'Номер этапа',
  stage_num: 'Номер этапа',
  macroStatus: 'Макростатус',
  macro_status: 'Макростатус',
  assignee: 'Проект-менеджер (ПМ)',
  customer: 'Заказчик',
  contract_id: 'Генеральный договор',
  contractId: 'Генеральный договор',
  contract_agreement_id: 'Доп. соглашение (Лот)',
  contractAgreementId: 'Доп. соглашение (Лот)',
  own_company_id: 'Наше юрлицо',
  ownCompanyId: 'Наше юрлицо',
  controller: 'Контролёр (Держатель контракта)',
  comment: 'Комментарий',
  distributedAt: 'Дата распределения',
  distributed_at: 'Дата распределения',
  contact: 'Контакт на объекте',
  techLink: 'Ссылка на тех. инфу',
  tech_link: 'Ссылка на тех. инфу',
  materialsLink: 'Ссылка на материалы',
  materials_link: 'Ссылка на материалы',
  idLink: 'Ссылка на готовую ИД',
  id_link: 'Ссылка на готовую ИД',
  deadline: 'Срок окончания работ',
  dateZayavki: 'Дата заявки',
  date_zayavki: 'Дата заявки',
  fact: 'Факт (портов)',
  inOrder: 'В заказе (портов)',
  in_order: 'В заказе (портов)',
  obsledovanie: 'Обследование',
  dostup: 'Доступ',
  dataVyhoda: 'Дата выхода на объект',
  data_vyhoda: 'Дата выхода на объект',
  priemka: 'Приёмка',
  oplata: 'Оплата подрядчику',
  edoNumber: '№ документа в ЭДО',
  edo_number: '№ документа в ЭДО',
  invoiceInfo: '№ счёта/сумма',
  invoice_info: '№ счёта/сумма',
  vedoStatus: 'В ЭДО',
  vedo_status: 'В ЭДО',
  region: 'Регион',
  address: 'Адрес объекта',
  workType: 'Тип работ',
  work_type: 'Тип работ',
  tipObj: 'Тип объекта',
  tip_obj: 'Тип объекта',
  gosb: '№ ГОСБ',
  vsp: '№ ВСП',
  manager: 'Ответственное лицо (Заказчик)',
  amount: 'Сумма договора',
  overdueDays: 'Дней просрочки',
  overdue_days: 'Дней просрочки',
  contractor: 'Подрядчик (СМР)',
  realDistanceKm: 'Километраж дороги (км)',
  real_distance_km: 'Километраж дороги (км)',
  distanceKm: 'Доплата за удаленность (₽)',
  distance_km: 'Доплата за удаленность (₽)',
  kmRate: 'Ставка за км',
  km_rate: 'Ставка за км',
  pricePerUnit: 'Стоимость за ед.',
  price_per_unit: 'Стоимость за ед.',
  idStatus: 'Статус ИД',
  id_status: 'Статус ИД',
  excelComment: 'Комментарий Заказчика',
  excel_comment: 'Комментарий Заказчика',
  supplierOrderSigned: 'Заказ подписан на портале',
  supplier_order_signed: 'Заказ подписан на портале',
  supplierIdUploaded: 'ИД загружена на портал',
  supplier_id_uploaded: 'ИД загружена на портал',
  overdueReason: 'Причина просрочки',
  overdue_reason: 'Причина просрочки',
  statusSmr: 'Статус СМР',
  status_smr: 'Статус СМР',
  smrActualEndDate: 'Фактическая дата завершения СМР',
  smr_actual_end_date: 'Фактическая дата завершения СМР',
  tmc: 'Сумма ТМЦ',
  extras: 'Дополнительные расходы',
  assignmentStatus: 'Статус назначения',
  assignment_status: 'Статус назначения'
};

window._ensureCardUnsavedBar = function(taskId) {
  var host = document.querySelector('.content-wrapper') || document.body;
  var bar = document.getElementById('card_unsaved_bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'unsaved-bar';
    bar.id = 'card_unsaved_bar';
    bar.innerHTML = '<span><span class="mob-hide-on-mobile">⚠️ </span>У вас есть несохранённые изменения</span>' +
      '<button class="btn btn-sm" id="cardSaveBtn" onclick="window.saveCard(false)"><span class="mob-hide-on-mobile">💾 </span>Сохранить</button>' +
      '<button class="btn btn-sm btn-ghost" id="cardResetBtn" onclick="window._resetCardDraft()"><span class="mob-hide-on-mobile">↩️ </span>Сбросить</button>';
    host.appendChild(bar);
  } else if (host && bar.parentElement !== host) {
    host.appendChild(bar);
  }
  bar.style.display = 'flex';
};

window._resetCardDraft = function() {
  var taskId = S.cardId;
  if (taskId) {
    if (window._taskSmrSpec) delete window._taskSmrSpec[taskId];
    if (window._taskThirdPartySpec) delete window._taskThirdPartySpec[taskId];
    if (window._taskSmrTaxConfig) delete window._taskSmrTaxConfig[taskId];
    if (window._taskSmrRoundConfig) delete window._taskSmrRoundConfig[taskId];
    if (window._taskSmrSpecUnrounded) delete window._taskSmrSpecUnrounded[taskId];
  }
  var wasTmcDirty = !!(S.cardDraft && S.cardDraft._tmcDirty);
  S.cardDraft = {};
  S.cardConfirmOpen = false;
  if (typeof window.clearCardDraftFromLocalStorage === 'function') {
    window.clearCardDraftFromLocalStorage(taskId);
  }
  var bar = document.getElementById('card_unsaved_bar');
  if (bar) bar.style.display = 'none';
  if (taskId && typeof loadCardSubcontracts === 'function') {
    loadCardSubcontracts(taskId);
  }
  if (taskId && wasTmcDirty && typeof loadCardMaterials === 'function') {
    loadCardMaterials(taskId);
  }
  if (typeof showToast === 'function') showToast('↩️ Несохранённые изменения сброшены', 'info');
  renderApp();
};

function saveCard(silent) {
  var t = S.tasks.find(function(x){ return String(x.id) === String(S.cardId); });
  if (!t) return Promise.resolve();

  var isSmrDirty = !!(S.cardDraft && S.cardDraft._smrDirty);
  var isTmcDirty = !!(S.cardDraft && S.cardDraft._tmcDirty);
  var data = Object.assign({}, S.cardDraft);
  delete data._smrDirty;
  delete data._smrTaskId;
  delete data._tmcDirty;
  delete data._tmcTaskId;

  var hasFieldDraft = Object.keys(data).length > 0;
  if (!hasFieldDraft && !isSmrDirty && !isTmcDirty) {
    S.cardConfirmOpen = false;
    if (!silent) renderApp();
    return Promise.resolve();
  }

  var now = new Date().toLocaleString('ru');
  var author = S.user ? (S.user.full_name || S.user.username) : 'Система';
  var hist = (t.history || t._history || []).slice();

  if (hasFieldDraft) {
    Object.keys(data).forEach(function(k){
      var oldV = t[k], newV = data[k];
      var isBool = typeof newV === 'boolean';
      var oldStr = isBool ? (!!oldV ? 'Да' : 'Нет') : String(oldV||'');
      var newStr = isBool ? (newV ? 'Да' : 'Нет') : String(newV);
      if (oldStr !== newStr) {
        hist.push({date:now, author:author, field:fieldLabels[k]||k, old:oldStr, new:newStr});
      }
    });
  }

  // Фиксация изменений сметы в истории изменений заявки
  var taskId = S.cardId;
  if (isSmrDirty && window._taskSmrSpec && window._taskSmrSpec[taskId]) {
    var spec = window._taskSmrSpec[taskId];
    var totalBase = spec.reduce(function(acc, l){ return acc + (Number(l.sum) || 0); }, 0);
    var taxCfg = window._getTaskSmrTaxConfig ? window._getTaskSmrTaxConfig(taskId) : { mode: 'usn', included: true };
    var taxCalc = window._calculateSmrTaxes ? window._calculateSmrTaxes(totalBase, taxCfg.mode, taxCfg.included, taskId) : { totalWithTax: totalBase, taxTitle: 'Без налога' };

    var orderTotalAmount = (typeof window._getSubOrderTotalAmount === 'function') ? window._getSubOrderTotalAmount(taskId) : taxCalc.totalWithTax;
    var oldAgreedStr = t.price_agreed ? fmtMoney(t.price_agreed) : '—';
    var newAgreedStr = fmtMoney(orderTotalAmount) + ' (позиций: ' + spec.length + ', режим: ' + taxCalc.taxTitle + (taxCalc.isRounded ? ', округлено до целых рублей' : '') + ')';
    hist.push({
      date: now,
      author: author,
      field: 'Смета СМР и расчет подряда',
      old: oldAgreedStr,
      new: newAgreedStr
    });
    data.price_agreed = orderTotalAmount;
  }

  data.history = hist;
  data._history = hist;

  // Очищаем черновик перед отправкой
  S.cardDraft = {};
  S.cardConfirmOpen = false;

  var bar = document.getElementById('card_unsaved_bar');
  if (bar) bar.style.display = 'none';

  var saveInd = document.getElementById('card_autosave_indicator');
  if (saveInd) {
    saveInd.textContent = '⏳ Сохранение в базу данных...';
    saveInd.style.color = '#b45309';
  }

  // Параллельно сохраняем спецификацию субподряда и фактический расход ТМЦ
  var promises = [];
  if (isSmrDirty && typeof window._saveCardSmrSpec === 'function') {
    promises.push(window._saveCardSmrSpec(taskId, { silent: true }));
  }
  if (isTmcDirty && typeof window.saveTaskMaterialsFact === 'function') {
    promises.push(window.saveTaskMaterialsFact(taskId, { silent: true }));
  }

  return Promise.all(promises).then(function() {
    if (hasFieldDraft || isSmrDirty) {
      return api('/tasks/' + S.cardId, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
    }
    return Promise.resolve({ success: true, task: t });
  })
    .then(function(res){
      if (res && res.task) {
        Object.assign(t, res.task);
        var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(S.cardId); });
        if (idx !== -1) S.tasks[idx] = res.task;
      } else {
        Object.assign(t, data);
        t.history = hist;
        t._history = hist;
      }
      if (typeof window.clearCardDraftFromLocalStorage === 'function') {
        window.clearCardDraftFromLocalStorage(taskId);
      }
      if (saveInd) {
        saveInd.textContent = '✓ Сохранено в журнал';
        saveInd.style.color = '#16a34a';
        setTimeout(function() {
          if (saveInd && saveInd.textContent === '✓ Сохранено в журнал') saveInd.textContent = '';
        }, 2500);
      }
      if (!silent) {
        renderApp();
        if (typeof window.hydrateCardAsyncBlocks === 'function') {
          window.hydrateCardAsyncBlocks(t.id);
        }
        if (typeof showToast === 'function') showToast('✓ Все изменения успешно сохранены в базу данных', 'success');
      }
      if (S.cardTab === 'history' && window.refreshCardHistory) {
        window.refreshCardHistory(t.id);
      }
      if (typeof window.loadTaskProvenance === 'function') {
        window.loadTaskProvenance(t.id, true);
      }
    })
    .catch(function(e){
      console.error('Ошибка сохранения карточки:', e);
      if (saveInd) {
        saveInd.textContent = '⚠️ Ошибка сохранения';
        saveInd.style.color = '#dc2626';
      }
      if (!silent) alert('Ошибка сохранения: ' + e.message);
    });
}
window.saveCard = saveCard;

async function cancelTaskPrompt(taskId) {
  if (!await confirmAction('Вы уверены, что хотите отменить заявку ' + taskId + '?\nДействие переведёт заявку в архив с фиксацией официальной причины.')) return;
  var reason = prompt('Укажите официальную причину отмены заявки:');
  if (reason === null) return;
  if (!reason.trim()) return alert('Причина отмены обязательна!');

  api('/tasks/' + encodeURIComponent(taskId) + '/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason.trim() })
  })
  .then(function(res) {
    if (res.error) return alert('Ошибка: ' + res.error);
    var t = S.tasks.find(function(x){ return String(x.id) === String(taskId); });
    if (t) {
      t.status = 'cancelled';
      t.overdueReason = reason.trim();
    }
    renderApp();
  })
  .catch(function(err) {
    alert('Ошибка отмены заявки: ' + (err.message || err));
  });
}

async function deleteTaskPrompt(taskId) {
  if (!await confirmAction('Вы действительно хотите БЕЗВОЗВРАТНО УДАЛИТЬ заявку ' + taskId + ' из базы?\nЭто действие удалит саму заявку и все прикрепленные к ней данные.')) return;
  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'DELETE'
  })
  .then(function(res) {
    if (res && res.error) return alert('Ошибка удаления: ' + res.error);
    S.tasks = (S.tasks || []).filter(function(x){ return String(x.id) !== String(taskId); });
    if (typeof showToast === 'function') {
      showToast('🗑️ Заявка ' + taskId + ' успешно удалена', 'info');
    }
    returnFromCard();
  })
  .catch(function(err) {
    alert('Ошибка удаления заявки: ' + (err.message || err));
  });
}
window.deleteTaskPrompt = deleteTaskPrompt;

// ─────────────────────────────────────────────────────────────────────────────
// МОДАЛЬНОЕ ОКНО ФОРМИРОВАНИЯ ПИСЬМА НА ДОПУСК (Word .docx)
// ─────────────────────────────────────────────────────────────────────────────

function openAccessLetterModal(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || { id: taskId };

  var p = S.specialists ? Promise.resolve(S.specialists) : api('/specialists').then(function(specs){ S.specialists = specs; return specs; });

  p.then(function(specialists) {
    var existing = document.getElementById('_access_letter_modal');
    if (existing) existing.remove();

    var defaultContractor = t.contractor || 'ООО "К10"';
    var defaultResponsible = '8(923) 102-40-42, ПМ – Чайка Алексей Николаевич';

    var parts = [];
    if (t.customer) parts.push('Заказчик: ' + t.customer);
    if (t.address) parts.push(t.address);
    if (t.vsp) parts.push('ВСП ' + t.vsp);
    if (t.gosb) parts.push('ГОСБ ' + t.gosb);
    parts.push('Заявка № ' + t.id);
    if (t.contact) parts.push('Контакт: ' + t.contact);
    var defaultTaskInfo = parts.join(', ');

    var specsList = specialists || [];

    var modal = document.createElement('div');
    modal.id = '_access_letter_modal';
    modal.className = 'mob-modal-overlay';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

    modal.innerHTML = `
      <div class="mob-modal-card" style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:640px;box-shadow:0 12px 48px rgba(0,0,0,.25);max-height:92vh;display:flex;flex-direction:column">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">
          <div>
            <div style="font-weight:700;font-size:1.1rem">🪪 Допуск на объект (.docx)</div>
            <div style="font-size:.8rem;color:var(--text-3);margin-top:2px">Объект: <b>${escHtml(t.id)}</b> (${escHtml(t.customer || 'Заказчик')}, ${escHtml(t.address || '')})</div>
          </div>
          <button onclick="document.getElementById('_access_letter_modal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
        </div>

        <!-- 3 ВИДА ДОКУМЕНТОВ ДОПУСКА (ПО АЛЕКСЕЮ ЧАЙКЕ) -->
        <div style="margin-bottom:12px;background:#f8fafc;padding:10px 12px;border-radius:8px;border:1.5px solid var(--border)">
          <label style="display:block;font-size:.76rem;font-weight:700;color:var(--text);margin-bottom:6px">Выберите вид документа допуска:</label>
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:6px">
            <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:6px;border:1.5px solid #3b82f6;background:#eff6ff;cursor:pointer" id="alm_lbl_permit_letter">
              <input type="radio" name="alm_doc_type" value="permit_letter" checked onchange="window.handleAlmDocTypeChange(this.value)">
              <span style="font-size:.82rem;font-weight:700;color:#1d4ed8">✉️ Письмо на допуск</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:6px;border:1.5px solid var(--border);background:#fff;cursor:pointer" id="alm_lbl_access_order">
              <input type="radio" name="alm_doc_type" value="access_order" onchange="window.handleAlmDocTypeChange(this.value)">
              <span style="font-size:.82rem;font-weight:700;color:var(--text)">📋 Заказ-наряд на работы</span>
            </label>
            <label style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:6px;border:1.5px solid var(--border);background:#fff;cursor:pointer" id="alm_lbl_work_permit">
              <input type="radio" name="alm_doc_type" value="work_permit" onchange="window.handleAlmDocTypeChange(this.value)">
              <span style="font-size:.82rem;font-weight:700;color:var(--text)">🛡️ Наряд-допуск</span>
            </label>
          </div>
          <div id="alm_type_hint" style="font-size:.73rem;color:var(--text-3);margin-top:6px">
            ✉️ <strong>Письмо на допуск (письмо-список)</strong> — официальное письмо на владельца / службу безопасности объекта со списком монтажников и паспортными данными.
          </div>
        </div>

        <div style="overflow-y:auto;flex:1;padding-right:4px">
          <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Организация подрядчика</label>
              <input type="text" id="alm_contractor" value="${escHtml(defaultContractor)}" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
            </div>
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Ответственный руководитель (ПМ)</label>
              <input type="text" id="alm_responsible" value="${escHtml(defaultResponsible)}" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
            </div>
          </div>

          <div style="margin-bottom:12px">
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Данные объекта и основание (автозаполнение из заявки)</label>
            <textarea id="alm_task_info" rows="2" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;resize:vertical">${escHtml(defaultTaskInfo)}</textarea>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <label style="font-size:.75rem;font-weight:700;color:var(--text-2);text-transform:uppercase">Выберите монтажников для допуска:</label>
            <input type="text" id="alm_search" placeholder="Быстрый поиск..." oninput="filterAlmSpecialists(this.value)" style="padding:4px 8px;font-size:.8rem;border:1px solid var(--border);border-radius:4px;width:160px">
          </div>

          <div id="alm_specialists_list" style="border:1.5px solid var(--border);border-radius:8px;max-height:240px;overflow-y:auto;padding:6px;background:var(--bg)">
            ${specsList.map(function(s) {
              var hasPass = s.passport_raw && s.passport_raw.trim() !== '';
              var passSnippet = s.passport_raw || s.passport_series_number || 'Паспортные данные не заполнены';
              return `
                <label class="alm-spec-item" data-name="${escHtml((s.full_name||'').toLowerCase())}" style="display:flex;align-items:flex-start;gap:8px;padding:6px 8px;border-radius:6px;cursor:pointer;margin-bottom:4px;background:#fff;border:1px solid var(--border);user-select:none">
                  <input type="checkbox" name="alm_spec_cb" value="${s.id}" style="margin-top:3px">
                  <div style="flex:1;min-width:0">
                    <div style="display:flex;justify-content:space-between;align-items:center">
                      <span style="font-weight:600;font-size:.85rem">${escHtml(s.full_name)}</span>
                      <span style="font-size:.72rem;color:var(--text-3)">${escHtml(s.phone || 'без телефона')}</span>
                    </div>
                    <div style="font-size:.74rem;color:${hasPass ? 'var(--text-2)' : 'var(--red)'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                      ${hasPass ? '🪪 ' + escHtml(passSnippet) : '⚠️ Паспорт не заполнен'}
                    </div>
                  </div>
                </label>
              `;
            }).join('')}
          </div>
        </div>

        <div class="mob-modal-footer" style="display:flex;justify-content:space-between;align-items:center;margin-top:1.25rem;border-top:1px solid var(--border);padding-top:12px">
          <div style="font-size:.8rem;color:var(--text-3)">
            Выбрано: <b id="alm_selected_count">0</b> чел.
          </div>
          <div class="mob-modal-footer-actions" style="display:flex;gap:8px">
            <button onclick="document.getElementById('_access_letter_modal').remove()" class="btn btn-ghost btn-sm">Отмена</button>
            <button id="alm_download_btn" class="btn btn-sm btn-primary" onclick="downloadAccessLetter('${escHtml(taskId)}')">📥 Сформировать и скачать (.docx)</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

    var cbs = modal.querySelectorAll('input[name="alm_spec_cb"]');
    cbs.forEach(function(cb){
      cb.addEventListener('change', function(){
        var sel = modal.querySelectorAll('input[name="alm_spec_cb"]:checked').length;
        var cntEl = document.getElementById('alm_selected_count');
        if (cntEl) cntEl.textContent = sel;
      });
    });
  });
}

window.handleAlmDocTypeChange = function(type) {
  var hintEl = document.getElementById('alm_type_hint');
  var lblPermit = document.getElementById('alm_lbl_permit_letter');
  var lblOrder = document.getElementById('alm_lbl_access_order');
  var lblHazard = document.getElementById('alm_lbl_work_permit');

  [lblPermit, lblOrder, lblHazard].forEach(function(l){
    if (l) {
      l.style.borderColor = 'var(--border)';
      l.style.backgroundColor = '#fff';
      var sp = l.querySelector('span');
      if (sp) sp.style.color = 'var(--text)';
    }
  });

  if (type === 'access_order') {
    if (lblOrder) {
      lblOrder.style.borderColor = '#c2410c';
      lblOrder.style.backgroundColor = '#fff7ed';
      var sp = lblOrder.querySelector('span');
      if (sp) sp.style.color = '#c2410c';
    }
    if (hintEl) hintEl.innerHTML = '📋 <strong>Заказ-наряд на работы</strong> — распорядительный документ организации: определяет бригаду (старший, монтажники), инструктаж по режиму, перечень и сроки выполнения работ.';
  } else if (type === 'work_permit') {
    if (lblHazard) {
      lblHazard.style.borderColor = '#dc2626';
      lblHazard.style.backgroundColor = '#fef2f2';
      var sp = lblHazard.querySelector('span');
      if (sp) sp.style.color = '#dc2626';
    }
    if (hintEl) hintEl.innerHTML = '🛡️ <strong>Наряд-допуск</strong> — отдельный документ для работ с повышенной опасностью (высотные, в действующих электроустановках, в закрытых зонах объекта).';
  } else {
    if (lblPermit) {
      lblPermit.style.borderColor = '#3b82f6';
      lblPermit.style.backgroundColor = '#eff6ff';
      var sp = lblPermit.querySelector('span');
      if (sp) sp.style.color = '#1d4ed8';
    }
    if (hintEl) hintEl.innerHTML = '✉️ <strong>Письмо на допуск (письмо-список)</strong> — официальное письмо на владельца / службу безопасности объекта со списком монтажников и паспортными данными.';
  }
};

function filterAlmSpecialists(val) {
  var q = (val || '').toLowerCase().trim();
  var items = document.querySelectorAll('.alm-spec-item');
  items.forEach(function(el){
    var name = el.getAttribute('data-name') || '';
    el.style.display = (!q || name.includes(q)) ? 'flex' : 'none';
  });
}

function downloadAccessLetter(taskId) {
  var modal = document.getElementById('_access_letter_modal');
  if (!modal) return;

  var selectedTypeRadio = modal.querySelector('input[name="alm_doc_type"]:checked');
  var selectedType = selectedTypeRadio ? selectedTypeRadio.value : 'permit_letter';

  var contractorName = (document.getElementById('alm_contractor') ? document.getElementById('alm_contractor').value : '').trim();
  var responsibleInfo = (document.getElementById('alm_responsible') ? document.getElementById('alm_responsible').value : '').trim();
  var customTaskInfo = (document.getElementById('alm_task_info') ? document.getElementById('alm_task_info').value : '').trim();

  var checkedCbs = modal.querySelectorAll('input[name="alm_spec_cb"]:checked');
  var specialistIds = Array.from(checkedCbs).map(function(cb){ return parseInt(cb.value); });

  if (specialistIds.length === 0) {
    return alert('Пожалуйста, выберите хотя бы одного специалиста для допуска');
  }

  var selectedSpecs = (S.specialists || []).filter(function(s){ return specialistIds.includes(s.id); });

  modal.remove();

  if (typeof window.openDocumentEditor === 'function') {
    window.openDocumentEditor({
      templateCode: selectedType,
      taskId: taskId,
      customData: {
        specialists: selectedSpecs,
        responsible_info: responsibleInfo,
        contractor_name: contractorName,
        task_info: customTaskInfo
      },
      onSaved: function() {
        loadCardDocuments(taskId);
      }
    });
    return;
  }

  var btn = document.getElementById('alm_download_btn');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ Генерация Word...';
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/documents/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      doc_type: selectedType,
      meta: {
        specialists: selectedSpecs,
        responsible_info: responsibleInfo,
        contractor_name: contractorName,
        task_info: customTaskInfo
      }
    })
  })
  .then(function(res) {
    if (res && res.error) throw new Error(res.error);
    if (res.file_url) {
      var a = document.createElement('a');
      a.href = res.file_url;
      a.download = (res.title || selectedType) + '.docx';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    showToast('✅ Документ допуска сформирован и сохранен в реестре!', 'success');
    modal.remove();
    loadCardDocuments(taskId);
  })
  .catch(function(err) {
    alert('Не удалось сформировать документ допуска: ' + err.message);
    if (btn) {
      btn.disabled = false;
      btn.textContent = '📥 Сформировать и скачать (.docx)';
    }
  });
}

// ─── ЧЕК-ЛИСТ ЗАКАЗЧИКА И СПЕЦИФИКАЦИЯ МАТЕРИАЛОВ В КАРТОЧКЕ ───────────────────────

function uploadChecklistPdf(file, optTaskId) {
  if (!file) return;
  if (!file.name.match(/\.pdf$/i)) {
    alert('Пожалуйста, выберите файл в формате PDF');
    return;
  }
  var formData = new FormData();
  formData.append('file', file);
  if (optTaskId) formData.append('task_id', optTaskId);

  var checklistCont = document.getElementById('cardChecklistDocsBlock');
  if (checklistCont) checklistCont.innerHTML = '<div class="card p" style="color:var(--blue);font-weight:600">⏳ Идет распознавание чек-листа Заказчика…</div>';

  fetch('/api/checklists/upload', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + S.token },
    body: formData
  })
  .then(function(r) {
    if (!r.ok) return r.json().then(function(j) { throw new Error(j.error || 'Ошибка распознавания'); });
    return r.json();
  })
  .then(function(res) {
    alert('✅ Чек-лист Заказчика успешно распознан!\nЗаявка: ' + res.task_id + '\nПортов к монтажу: ' + (res.checklist.ports_install || 1));
    api('/tasks').then(function(tasks) {
      S.tasks = tasks;
      openCard(res.task_id);
    });
  })
  .catch(function(err) {
    alert('❌ Ошибка загрузки чек-листа: ' + err.message);
    if (optTaskId && typeof loadCardChecklistForDocs === 'function') loadCardChecklistForDocs(optTaskId);
  });
}

window.openNewSupplierForMaterial = function(taskId, rowKey) {
  var rows = {};
  document.querySelectorAll('#cardMaterialsContainer [id^="fact_mat_"]').forEach(function(input) {
    var key = input.id.replace('fact_mat_', '');
    var price = document.getElementById('price_mat_' + key);
    var supplier = document.getElementById('supp_mat_' + key);
    rows[key] = {
      fact: input.value,
      price: price ? price.value : '',
      supplier: supplier ? supplier.value : ''
    };
  });
  window._supplierReturn = {
    taskId: taskId,
    rowKey: String(rowKey),
    rows: rows,
    cardDraft: Object.assign({}, S.cardDraft || {}),
    cardTab: S.cardTab || 'items',
    createdSupplierId: null
  };
  S.contractorActiveTab = 'supplier';
  S.contractorFormOpen = true;
  S.page = 'contractors';
  renderApp();
};

window.returnToMaterialSupplier = function(createdSupplier) {
  var context = window._supplierReturn;
  if (!context || !createdSupplier || !createdSupplier.id) return false;
  context.createdSupplierId = Number(createdSupplier.id);
  context.createdSupplierName = createdSupplier.name_short || createdSupplier.name || ('Поставщик #' + createdSupplier.id);
  if (!createdSupplier.type) createdSupplier.type = 'supplier';
  if (!createdSupplier.status) createdSupplier.status = 'active';
  if (Array.isArray(S.contractors) && !S.contractors.some(function(c) { return Number(c.id) === Number(createdSupplier.id); })) {
    S.contractors.push(createdSupplier);
  }
  S.cardTab = context.cardTab || 'items';
  openCard(context.taskId);
  return true;
};

function loadCardMaterials(taskId) {
  var cont = document.getElementById('cardMaterialsContainer');
  if (!cont) return;
  cont.innerHTML = '<div class="t3">Загрузка спецификации…</div>';
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());

  if (!window._curTaskTotalCableLen) window._curTaskTotalCableLen = {};
  api('/tasks/' + taskId + '/ports').then(function(ports) {
    if (Array.isArray(ports)) {
      var cLen = 0;
      ports.forEach(function(p) { if (p.cable_length) cLen += Number(p.cable_length) || 0; });
      window._curTaskTotalCableLen[taskId] = cLen;
    }
  }).catch(function(){});

  api('/tasks/' + encodeURIComponent(taskId) + '/materials')
  .then(function(materials) {
    materials = Array.isArray(materials) ? materials : [];

    window._curMaterialsWrittenOff = materials.some(function(m){ return m.is_written_off; });
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    if (typeof window.updateMobileHubCache === 'function') {
      window.updateMobileHubCache(taskId, { materials: materials });
    }

    var hasSpec = materials.length > 0;
    var hasEquipment = materials.some(function(m){ return Boolean(m.is_equipment); });
    var btnSpecTop = document.getElementById('btnWorkerDownloadSpec');
    if (btnSpecTop) {
      btnSpecTop.disabled = !hasSpec;
      btnSpecTop.title = hasSpec ? 'Получить / скачать спецификацию ТМЦ от логиста (.xlsx)' : 'Спецификация ТМЦ ещё не загружена логистом';
    }
    ['btnWorkerEquipmentAct', 'btnOfficeEquipmentAct'].forEach(function(btnId) {
      var eqBtn = document.getElementById(btnId);
      if (eqBtn) {
        eqBtn.disabled = !hasEquipment;
        eqBtn.title = hasEquipment
          ? 'Сформировать или просмотреть Акт смонтированного оборудования'
          : 'В спецификации нет позиций с отметкой «Оборудование»';
      }
    });

    var html = '';

    // Электронный акцепт ТМЦ в подотчет (без бумажной М-15) и блокировка логистом
    var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
    var isCustodyAccepted = Boolean((t.rawData && t.rawData.tmcAccepted) || (t.raw_data && t.raw_data.tmcAccepted) || t.tmcAccepted);
    var isLogistAccepted = Boolean((t.rawData && t.rawData.tmcLogistAccepted) || (t.raw_data && t.raw_data.tmcLogistAccepted) || t.tmcLogistAccepted);
    var canFact = cardMobCan('tmc_fact_edit');
    var canSpec = cardMobCan('tmc_spec_manage');

    if (isLogistAccepted) {
      var logistByStr = (t.rawData && t.rawData.tmcLogistAcceptedBy) || (t.raw_data && t.raw_data.tmcLogistAcceptedBy) || 'Логист';
      var logistAtStr = (t.rawData && t.rawData.tmcLogistAcceptedAt) || (t.raw_data && t.raw_data.tmcLogistAcceptedAt) || '';
      html += '<div style="background:#f1f5f9;border:1.5px solid #94a3b8;border-radius:6px;padding:8px 12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-size:1.25rem">🔒</span>' +
          '<div>' +
            '<div style="font-weight:700;font-size:.82rem;color:#334155">Отчёт по ТМЦ утверждён логистом (редактирование заблокировано)</div>' +
            '<div style="font-size:.73rem;color:#64748b">Утвердил: <b>' + escHtml(logistByStr) + '</b>' + (logistAtStr ? ' · ' + escHtml(logistAtStr) : '') + ' · Спецификация и фактический расход закрыты от изменений</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<span class="badge b-gray" style="font-size:.72rem;font-weight:700">🔒 Закрыто логистом</span>' +
          (['admin', 'director'].includes(String(S.user && S.user.role || '').toLowerCase())
            ? '<button type="button" class="btn btn-sm btn-ghost" id="btnAdminRollbackLogist" style="color:var(--orange);border:1px solid var(--orange);font-size:.74rem;padding:2px 8px;font-weight:700">↩️ Откатить (Админ)</button>'
            : '') +
        '</div>' +
      '</div>';
    }

    if (isCustodyAccepted) {
      var acceptedByStr = (t.rawData && t.rawData.tmcAcceptedBy) || (t.raw_data && t.raw_data.tmcAcceptedBy) || t.contractor || 'Исполнитель';
      var acceptedAtStr = (t.rawData && t.rawData.tmcAcceptedAt) || (t.raw_data && t.raw_data.tmcAcceptedAt) || '';
      html += '<div style="background:#f0fdf4;border:1.5px solid #86efac;border-radius:6px;padding:8px 12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-size:1.25rem">✅</span>' +
          '<div>' +
            '<div style="font-weight:700;font-size:.82rem;color:#166534">ТМЦ приняты в подотчет исполнителем (электронный акцепт)</div>' +
            '<div style="font-size:.73rem;color:#15803d">Принял: <b>' + escHtml(acceptedByStr) + '</b> · ' + (acceptedAtStr ? escHtml(acceptedAtStr) + ' · ' : '') + 'Ответственность по Договору подряда (без М-15)</div>' +
          '</div>' +
        '</div>' +
        '<span class="badge b-green" style="font-size:.72rem;font-weight:700">✓ Мат. ответственность принята</span>' +
      '</div>';
    } else {
      html += '<div style="background:#eff6ff;border:1.5px solid #bfdbfe;border-radius:6px;padding:8px 12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:8px">' +
          '<span style="font-size:1.25rem">📦</span>' +
          '<div>' +
            '<div style="font-weight:700;font-size:.82rem;color:#1e40af">Электронный акцепт ТМЦ в подотчет (без бумажной накладной М-15)</div>' +
            '<div style="font-size:.73rem;color:#2563eb">Материалы передаются монтажнику под материальную ответственность в соответствии с Договором подряда</div>' +
          '</div>' +
        '</div>' +
        (canFact ? '<button type="button" class="btn btn-sm btn-primary" onclick="window.acceptTmcCustody(\'' + encodeURIComponent(taskId) + '\')" style="font-weight:700;font-size:.76rem">✍️ Принять ТМЦ в подотчет</button>' : '') +
      '</div>';
    }

    function bindRollbackLogistBtn() {
      var btn = cont.querySelector('#btnAdminRollbackLogist');
      if (btn) {
        btn.addEventListener('click', function() {
          if (typeof window.adminRollbackLogist === 'function') {
            window.adminRollbackLogist(taskId);
          }
        });
      }
    }

    function bindTmcWorkerAddBtns() {
      ['btnAddOwnMaterialEmpty', 'btnAddOwnMaterialList'].forEach(function(id) {
        var btn = cont.querySelector('#' + id);
        if (btn && !btn._bound) {
          btn._bound = true;
          btn.addEventListener('click', function() {
            window.addManualMaterialPrompt(taskId);
          });
        }
      });
    }

    if (!materials || !materials.length) {
      if (isWorker) {
        html += '<div class="t3" style="margin-bottom:12px">Спецификация материалов ещё не подготовлена логистом.</div>' +
          ((!isLogistAccepted && canFact)
            ? ('<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
                '<button type="button" class="btn btn-sm btn-ghost" id="btnAddOwnMaterialEmpty" title="Нажмите, если вы докупили расходные материалы самостоятельно на месте и хотите добавить их в отчёт по ТМЦ">+ Докупил сам (ТМЦ)</button>' +
                '<span class="t3" title="Используйте кнопку «+ Докупил сам (ТМЦ)», только если вы самостоятельно приобрели материалы на месте для закрытия в отчёте">ⓘ</span>' +
              '</div>')
            : '');
      } else {
        html += '<div class="t3" style="margin-bottom:12px">Спецификация материалов ещё не рассчитана и не загружена.</div>' +
          '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
            ((!isLogistAccepted && canSpec) ? (
              '<label class="btn btn-sm btn-primary" style="cursor:pointer;font-weight:700">' +
                '📥 Загрузить спецификацию (.xlsx)' +
                '<input type="file" accept=".xlsx,.xls" style="display:none" onchange="window.uploadMaterialSpecExcel(this.files[0], \'' + encodeURIComponent(taskId) + '\')">' +
              '</label>' +
              '<button class="btn btn-sm btn-outline" onclick="window.addManualMaterialPrompt(\'' + encodeURIComponent(taskId) + '\')">+ Позиция вручную</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="recalculateTaskMaterials(\'' + encodeURIComponent(taskId) + '\')">⚡ Рассчитать по типовику</button>'
            ) : '') +
          '</div>';
      }
      cont.innerHTML = html;
      bindRollbackLogistBtn();
      bindTmcWorkerAddBtns();
      return;
    }

    // Таблица материалов (план vs факт с ценами и суммами списания для накладной)
    var allWrittenOff = materials.every(function(m){ return m.is_written_off; });
    var totalTmcSum = null;

    html += '<table class="tmc-fact-table" style="width:100%;border-collapse:collapse;font-size:.82rem;margin-bottom:10px">' +
      '<thead><tr style="border-bottom:1px solid var(--border);color:var(--text-3);text-align:left">' +
        '<th style="padding:6px 4px;width:35px">Поз.</th>' +
        '<th style="padding:6px 4px">Наименование / Модель / Артикул</th>' +
        '<th style="padding:6px 4px;text-align:right">Принято / План</th>' +
        '<th style="padding:6px 4px;text-align:right">Факт расход</th>' +
        '<th style="padding:6px 4px;text-align:right">Остаток</th>' +
        '<th style="padding:6px 4px;text-align:right">Цена за ед.</th>' +
        '<th style="padding:6px 4px;text-align:right">Сумма (₽)</th>' +
        '<th style="padding:6px 4px;width:130px">Примечание</th>' +
        (!allWrittenOff && !isLogistAccepted ? '<th style="padding:6px 4px;text-align:center;width:25px"></th>' : '') +
      '</tr></thead><tbody>';

    materials.forEach(function(m, idx) {
      var isDone = m.is_written_off;
      var isOwnPurchased = (m.source === 'installer_purchased');
      var isEquipment = Boolean(m.is_equipment);
      var hasFactQty = m.fact_qty !== null && m.fact_qty !== undefined && m.fact_qty !== '';
      var parsedFactQty = hasFactQty ? Number(m.fact_qty) : null;
      var curQty = parsedFactQty !== null && Number.isFinite(parsedFactQty) ? parsedFactQty : null;
      var price = (m.price != null && !isNaN(parseFloat(m.price))) ? parseFloat(m.price) : (parseFloat(m.price_default) || (m.code && m.code.includes('CABLE') ? 45 : (m.code && m.code.includes('KEYSTONE') ? 120 : (m.code && m.code.includes('PATCH') ? 150 : 80))));
      var itemSum = curQty === null ? null : Math.round(curQty * price);
      if (itemSum !== null) totalTmcSum = (totalTmcSum === null ? 0 : totalTmcSum) + itemSum;

      var rowKey = m.id || m.material_id || ('row_' + idx);

      var factValue = curQty === null ? '' : String(curQty);
      var factDisabled = (!isCustodyAccepted || isLogistAccepted || !canFact) ? ' disabled title="' + (!canFact ? 'Редактирование ТМЦ недоступно для вашей роли' : (isLogistAccepted ? 'Заблокировано логистом' : 'Доступно после акцепта ТМЦ подрядчиком')) + '"' : '';
      var factInput = isDone
        ? '<span style="font-weight:700;color:var(--green)">' + (curQty === null ? 'Не заполнено' : curQty + ' ' + (m.unit || 'шт')) + '</span>'
        : '<input type="number" step="any" min="0" value="' + factValue + '" id="fact_mat_' + rowKey + '" oninput="window._onTmcFactRowChange(\'' + encodeURIComponent(taskId) + '\',\'' + rowKey + '\')" onchange="window._onTmcFactRowChange(\'' + encodeURIComponent(taskId) + '\',\'' + rowKey + '\')" style="width:70px;padding:3px 6px;text-align:right;font-size:.82rem;font-weight:600"' + factDisabled + '>';

      var canEditPrice = !isDone && !isLogistAccepted && canFact && (!isWorker || isOwnPurchased);
      var priceInput = !canEditPrice
        ? '<span style="color:var(--text-2);font-size:.8rem">' + price.toLocaleString('ru-RU') + ' ₽</span>'
        : '<div style="display:flex;align-items:center;justify-content:flex-end;gap:3px">' +
            '<input type="number" step="any" min="0" value="' + price + '" id="price_mat_' + rowKey + '" oninput="window._onTmcFactRowChange(\'' + encodeURIComponent(taskId) + '\',\'' + rowKey + '\')" onchange="window._onTmcFactRowChange(\'' + encodeURIComponent(taskId) + '\',\'' + rowKey + '\')" style="width:70px;padding:3px 6px;text-align:right;font-size:.82rem" title="Цена за единицу ТМЦ"' + factDisabled + '>' +
            '<span style="font-size:.74rem;color:var(--text-3)">₽</span>' +
          '</div>';

      var noteInput = (isDone || isLogistAccepted || !canFact)
        ? '<span style="font-size:.74rem;color:var(--text-3)">' + escHtml(m.note || '—') + '</span>'
        : '<input type="text" id="note_mat_' + rowKey + '" value="' + escHtml(m.note || '') + '" placeholder="Примечание..." style="width:100%;min-width:90px;padding:2px 4px;font-size:.76rem" class="inp" oninput="window._onTmcFactChange(\'' + encodeURIComponent(taskId) + '\')"' + factDisabled + '>';

      var planQty = parseFloat(m.plan_qty) || 0;
      var quickFillPlanBtn = (!isDone && !isLogistAccepted && isCustodyAccepted && canFact && planQty > 0)
        ? ('<button type="button" class="btn btn-xs btn-ghost mob-tmc-fill-plan" onclick="var inp=document.getElementById(\'fact_mat_' + rowKey + '\');if(inp){inp.value=' + planQty + ';window._onTmcFactRowChange(\'' + encodeURIComponent(taskId) + '\',\'' + rowKey + '\');}">= План</button>')
        : '';
      var factWrapHtml = '<div class="tmc-fact-input-row">' + factInput + quickFillPlanBtn + '</div>';
      var planDisplay = '';
      if (m.accepted_qty !== null && m.accepted_qty !== undefined) {
        planDisplay = '<b style="color:var(--text)">' + m.accepted_qty + '</b> / ' + m.plan_qty + ' ' + (m.unit || 'шт');
      } else {
        planDisplay = m.plan_qty + ' ' + (m.unit || 'шт');
      }

      var remainder = curQty === null ? null : planQty - curQty;
      var remainderHtml = remainder === null
        ? '<span style="color:var(--text-3)">Не заполнено</span>'
        : (remainder >= 0
          ? '<span style="color:var(--green);font-weight:600">' + (remainder % 1 === 0 ? remainder : remainder.toFixed(1)) + ' ' + (m.unit || 'шт') + '</span>'
          : '<span style="color:var(--red);font-weight:600">Перерасход (+' + Math.abs(remainder % 1 === 0 ? remainder : remainder.toFixed(1)) + ' ' + (m.unit || 'шт') + ')</span>');

      var isCable = (m.name && m.name.toLowerCase().includes('кабель')) || (m.code && m.code.includes('CABLE')) || (m.unit === 'м' && m.name && m.name.toLowerCase().includes('витая'));
      var kjTotalCableLen = (window._curTaskTotalCableLen && window._curTaskTotalCableLen[taskId] !== undefined)
        ? window._curTaskTotalCableLen[taskId]
        : (window._curTotalCableLen || 0);

      var cableMatchHtml = '';
      if (isCable && curQty !== null) {
        if (kjTotalCableLen > 0) {
          var diffPct = Math.round(((curQty - kjTotalCableLen) / kjTotalCableLen) * 100);
          var badgeText = (diffPct > 0 ? ('+' + diffPct + '%') : (diffPct === 0 ? '0% чистый' : (diffPct + '%')));
          var isStandard = diffPct >= 0 && diffPct <= 15;
          cableMatchHtml = '<div style="margin-top:4px;background:#f8fafc;border:1px solid #e2e8f0;padding:4px 6px;border-radius:4px;font-size:.7rem;text-align:left">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:3px">' +
              '<span style="font-weight:600;color:#2563eb">📏 По КЖ: ' + kjTotalCableLen.toFixed(1) + ' м</span>' +
              '<span class="badge ' + (isStandard ? 'b-green' : 'b-amber') + '" style="font-size:.65rem;padding:1px 4px">' + badgeText + '</span>' +
            '</div>' +
            (!isDone && !isLogistAccepted && canFact ? (
              '<div style="display:flex;align-items:center;gap:3px">' +
                '<select class="inp" id="reserve_sel_' + rowKey + '" style="font-size:.7rem;padding:1px 3px;height:22px" onchange="window._applyCableReserve(\'' + encodeURIComponent(taskId) + '\', \'' + rowKey + '\', this.value, ' + kjTotalCableLen + ')">' +
                  '<option value="">Запас...</option>' +
                  '<option value="0">0% (' + Math.round(kjTotalCableLen) + ' м)</option>' +
                  '<option value="5">+5% (' + Math.round(kjTotalCableLen * 1.05) + ' м)</option>' +
                  '<option value="7"' + (diffPct === 7 ? ' selected' : '') + '>+7% (' + Math.round(kjTotalCableLen * 1.07) + ' м, стандарт)</option>' +
                  '<option value="10">+10% (' + Math.round(kjTotalCableLen * 1.10) + ' м)</option>' +
                '</select>' +
                '<button type="button" class="btn btn-xs btn-outline" style="font-size:.66rem;padding:1px 4px;height:22px;white-space:nowrap" onclick="window._applyCableReserve(\'' + encodeURIComponent(taskId) + '\', \'' + rowKey + '\', \'7\', ' + kjTotalCableLen + ')" title="Подставить стандартный запас +7%">⚡ +7%</button>' +
              '</div>'
            ) : '') +
          '</div>';
        } else {
          cableMatchHtml = '<div style="font-size:.68rem;color:var(--text-3);margin-top:2px">📏 Длины в КЖ пока не заполнены</div>';
        }
      }

      var equipmentMetaHtml = '';
      if (isEquipment) {
        if (isDone || isLogistAccepted || !canFact) {
          if (m.serial_number || m.installation_location) {
            equipmentMetaHtml = '<div class="t3">' +
              (m.serial_number ? 'S/N: <b>' + escHtml(m.serial_number) + '</b> ' : '') +
              (m.installation_location ? 'Место: ' + escHtml(m.installation_location) : '') +
            '</div>';
          }
        } else {
          equipmentMetaHtml = '<div style="display:flex;gap:4px;margin-top:4px;flex-wrap:wrap">' +
            '<input type="text" class="inp tmc-equip-input" id="serial_mat_' + rowKey + '" value="' + escHtml(m.serial_number || '') + '" placeholder="Заводской / серийный №" style="width:140px;padding:2px 6px;font-size:.74rem"' + factDisabled + '>' +
            '<input type="text" class="inp tmc-equip-input" id="loc_mat_' + rowKey + '" value="' + escHtml(m.installation_location || '') + '" placeholder="Место установки" style="width:140px;padding:2px 6px;font-size:.74rem"' + factDisabled + '>' +
          '</div>';
        }
      }

      var officeEquipToggleHtml = (!isWorker && canSpec && !isDone && !isLogistAccepted && m.id)
        ? ' <label class="t3" title="Отметить позицию как смонтированное оборудование (попадёт в Акт приемки оборудования)"><input type="checkbox" class="tmc-equip-toggle" data-item-id="' + Number(m.id) + '"' + (isEquipment ? ' checked' : '') + '> Оборудование</label>'
        : '';

      var detailsStr = '';
      if (isEquipment) detailsStr += '<span class="badge b-blue" style="font-size:.68rem;margin-right:4px">Оборудование</span>';
      if (isOwnPurchased) detailsStr += '<span class="badge b-yellow" style="font-size:.68rem;margin-right:4px">Докуплено</span>';
      if (m.model) detailsStr += '<span class="badge b-gray" style="font-size:.68rem;margin-right:4px">' + escHtml(m.model) + '</span>';
      if (m.code) detailsStr += '<span style="font-size:.7rem;color:var(--text-3)">Арт: ' + escHtml(m.code) + '</span>';
      if (m.calc_details) detailsStr += '<div style="font-size:.68rem;color:var(--text-3)">' + escHtml(m.calc_details) + '</div>';

      var canDeleteRow = !allWrittenOff && !isLogistAccepted && (!isWorker ? canSpec : (isOwnPurchased && canFact));
      var deleteColHtml = !allWrittenOff && !isLogistAccepted
        ? ('<td style="padding:6px 4px;text-align:center">' +
            (canDeleteRow
              ? '<button type="button" class="btn btn-xs btn-ghost" style="color:var(--red);padding:1px 5px" onclick="window.deleteTaskMaterial(\'' + encodeURIComponent(taskId) + '\', ' + m.id + ')" title="Удалить позицию">✕</button>'
              : '') +
          '</td>')
        : '';

      html += '<tr class="tmc-card-row" style="border-bottom:1px solid var(--border)">' +
        '<td class="tmc-cell tmc-cell-pos" data-label="Поз." style="padding:6px 4px;color:var(--text-3);font-size:.74rem;text-align:center">' + (m.pos_num || (idx + 1)) + '</td>' +
        '<td class="tmc-cell tmc-cell-name" data-label="Наименование" style="padding:6px 4px">' +
          '<div style="font-weight:600">' + escHtml(m.name) + officeEquipToggleHtml + '</div>' +
          (detailsStr ? '<div style="margin-top:2px">' + detailsStr + '</div>' : '') +
          equipmentMetaHtml +
        '</td>' +
        '<td class="tmc-cell tmc-cell-plan" data-label="План / Принято" style="padding:6px 4px;text-align:right;white-space:nowrap;color:var(--text-2)">' + planDisplay + '</td>' +
        '<td class="tmc-cell tmc-cell-fact" data-label="Факт расход" style="padding:6px 4px;text-align:right;white-space:nowrap">' + factWrapHtml + cableMatchHtml + '</td>' +
        '<td class="tmc-cell tmc-cell-rem" data-label="Остаток" style="padding:6px 4px;text-align:right;white-space:nowrap">' + remainderHtml + '</td>' +
        '<td class="tmc-cell tmc-cell-price" data-label="Цена за ед." style="padding:6px 4px;text-align:right;white-space:nowrap">' + priceInput + '</td>' +
        '<td class="tmc-cell tmc-cell-sum" data-label="Сумма" style="padding:6px 4px;text-align:right;white-space:nowrap;font-weight:700;color:var(--text)" id="sum_mat_' + rowKey + '">' + (itemSum === null ? 'Не заполнено' : itemSum.toLocaleString('ru-RU') + ' ₽') + '</td>' +
        '<td class="tmc-cell tmc-cell-note" data-label="Примечание" style="padding:6px 4px">' + noteInput + '</td>' +
        deleteColHtml +
      '</tr>';
    });

    html += '<tr class="tmc-total-row" style="background:var(--bg);font-weight:700;border-top:2px solid var(--border)">' +
      '<td colspan="7" style="padding:8px 6px;text-align:right">ИТОГО себестоимость ТМЦ по объекту:</td>' +
      '<td style="padding:8px 6px;text-align:right;font-size:.92rem;color:var(--blue)" id="tmcTotalSummarySum">' + (totalTmcSum === null ? 'Не заполнено' : totalTmcSum.toLocaleString('ru-RU') + ' ₽') + '</td>' +
      (!allWrittenOff && !isLogistAccepted ? '<td></td>' : '') +
    '</tr>';

    html += '</tbody></table>';

    if (allWrittenOff) {
      html += '<div style="background:#ecfdf5;color:#065f46;padding:10px 14px;border-radius:6px;font-size:.8rem;font-weight:600;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;border:1px solid #86efac">' +
        '<div style="display:flex;align-items:center;gap:6px"><span>✅</span> ТМЦ списаны со склада в подотчет объекта на сумму <b>' + (totalTmcSum === null ? 'Не заполнено' : totalTmcSum.toLocaleString('ru-RU') + ' ₽') + '</b></div>' +
      '</div>';
    } else {
      var canLogistAccept = ['logistics', 'admin', 'director', 'manager', 'to_engineer'].includes(S.user && S.user.role);
      var logistBtnHtml = (!isLogistAccepted && canLogistAccept && canSpec)
        ? '<button type="button" class="btn btn-sm btn-outline" id="btnAcceptLogistReport" style="color:var(--blue);font-weight:700">🔒 Утвердить отчёт логистом</button>'
        : '';

      html += '<div class="tmc-actions-bar" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<div style="display:flex;gap:6px">' +
          ((!isWorker && canSpec) ? '<button class="btn btn-sm btn-primary" onclick="writeOffTaskMaterials(\'' + encodeURIComponent(taskId) + '\')" title="Списать фактически израсходованные ТМЦ с фиксацией в себестоимости"' + (isLogistAccepted ? ' disabled' : '') + '>✅ Списать ТМЦ по факту</button>' : '') +
          (canFact ? '<button class="btn btn-sm" onclick="saveTaskMaterialsFact(\'' + encodeURIComponent(taskId) + '\')" title="Сохранить введенные количества факта"' + (!isCustodyAccepted || isLogistAccepted ? ' disabled' : '') + '>💾 Сохранить факт</button>' : '') +
        '</div>' +
        '<div style="display:flex;gap:6px;align-items:center">' +
          logistBtnHtml +
          (!isLogistAccepted
            ? (isWorker
                ? (canFact ? '<button type="button" class="btn btn-sm btn-ghost" id="btnAddOwnMaterialList" title="Если вы докупили материал самостоятельно на месте, добавьте его сюда с указанием количества и цены по чеку">+ Докупил сам (ТМЦ)</button>' : '')
                : (canSpec ? '<button class="btn btn-sm btn-outline" onclick="window.addManualMaterialPrompt(\'' + encodeURIComponent(taskId) + '\')">+ Позиция вручную</button>' : ''))
            : '') +
        '</div>' +
      '</div>';
    }

    cont.innerHTML = html;
    bindRollbackLogistBtn();
    bindTmcWorkerAddBtns();

    cont.querySelectorAll('.tmc-equip-input').forEach(function(inp) {
      inp.addEventListener('input', function() {
        window._onTmcFactChange(taskId);
      });
    });

    cont.querySelectorAll('.tmc-equip-toggle').forEach(function(cb) {
      cb.addEventListener('change', function() {
        var itemId = cb.getAttribute('data-item-id');
        var checked = cb.checked;
        cb.disabled = true;
        api('/tasks/' + encodeURIComponent(taskId) + '/materials/' + encodeURIComponent(itemId) + '/equipment', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ is_equipment: checked })
        }).then(function(res) {
          if (res && res.error) throw new Error(res.error);
          if (typeof showToast === 'function') {
            showToast(checked ? 'Отмечено как оборудование' : 'Снята отметка «Оборудование»', 'success');
          }
          loadCardMaterials(taskId);
        }).catch(function(err) {
          cb.checked = !checked;
          cb.disabled = false;
          alert('Ошибка обновления признака оборудования: ' + (err.message || err));
        });
      });
    });

    var btnAcceptLogist = cont.querySelector('#btnAcceptLogistReport');
    if (btnAcceptLogist) {
      btnAcceptLogist.addEventListener('click', async function() {
        if (!await confirmAction('Утвердить отчёт по ТМЦ логистом? После подтверждения дальнейшее редактирование фактического расхода и состава материалов будет заблокировано.')) return;
        btnAcceptLogist.disabled = true;
        api('/tasks/' + encodeURIComponent(taskId) + '/materials/accept-logist', { method: 'POST' })
          .then(function(res) {
            if (res && res.error) {
              btnAcceptLogist.disabled = false;
              return alert('Ошибка утверждения логистом: ' + res.error);
            }
            if (typeof showToast === 'function') showToast('✓ Отчёт по ТМЦ утверждён логистом. Редактирование заблокировано', 'success');
            if (t.rawData) { t.rawData.tmcLogistAccepted = true; }
            if (t.raw_data) { t.raw_data.tmcLogistAccepted = true; }
            loadCardMaterials(taskId);
          })
          .catch(function(err) {
            btnAcceptLogist.disabled = false;
            alert('Сетевая ошибка: ' + (err.message || err));
          });
      });
    }
  })
  .catch(function(err) {
    cont.innerHTML = '<div style="color:var(--red)">Ошибка загрузки материалов: ' + err.message + '</div>';
  });
}

function recalculateTaskMaterials(taskId) {
  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/calculate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
    body: JSON.stringify({})
  })
  .then(function(r){ return r.json(); })
  .then(function(res) {
    if (res.success) {
      loadCardMaterials(taskId);
    } else {
      alert('Ошибка: ' + (res.error || 'не удалось рассчитать'));
    }
  });
}

window._onTmcFactChange = function(taskId) {
  if (!S.cardDraft) S.cardDraft = {};
  S.cardDraft._tmcDirty = true;
  S.cardDraft._tmcTaskId = taskId;
  if (typeof window.updateCardSaveBar === 'function') {
    window.updateCardSaveBar();
  } else if (typeof window._ensureCardUnsavedBar === 'function') {
    window._ensureCardUnsavedBar(taskId);
  }
};

window._onTmcFactRowChange = function(taskId, rowKey) {
  var factInp = document.getElementById('fact_mat_' + rowKey);
  var priceInp = document.getElementById('price_mat_' + rowKey);
  var sumEl = document.getElementById('sum_mat_' + rowKey);

  var qty = factInp && factInp.value.trim() !== '' ? Number(factInp.value) : null;
  if (qty !== null && (!Number.isFinite(qty) || qty < 0)) qty = null;
  var pr = priceInp && priceInp.value.trim() !== '' ? Number(priceInp.value) : null;
  if (pr !== null && (!Number.isFinite(pr) || pr < 0)) pr = null;

  var rowSum = qty === null || pr === null ? null : Math.round(qty * pr);
  if (sumEl) sumEl.textContent = rowSum === null ? 'Не заполнено' : rowSum.toLocaleString('ru-RU') + ' ₽';

  var totalAll = null;
  var allFactInputs = document.querySelectorAll('[id^="fact_mat_"]');
  allFactInputs.forEach(function(fInp) {
    if (fInp.value.trim() === '') return;
    var k = fInp.id.replace('fact_mat_', '');
    var pInp = document.getElementById('price_mat_' + k);
    var q = Number(fInp.value);
    var p = pInp && pInp.value.trim() !== '' ? Number(pInp.value) : null;
    if (!Number.isFinite(q) || q < 0 || p === null || !Number.isFinite(p) || p < 0) return;
    totalAll = (totalAll === null ? 0 : totalAll) + Math.round(q * p);
  });

  var totalEl = document.getElementById('tmcTotalSummarySum');
  if (totalEl) totalEl.textContent = totalAll === null ? 'Не заполнено' : totalAll.toLocaleString('ru-RU') + ' ₽';

  window._onTmcFactChange(taskId);
};

window._applyCableReserve = function(taskId, rowKey, pctVal, baseLen) {
  if (pctVal === '' || pctVal === undefined || pctVal === null) return;
  var pct = parseFloat(pctVal);
  if (isNaN(pct)) return;
  var calcMeters = Math.round(baseLen * (1 + pct / 100));
  var inp = document.getElementById('fact_mat_' + rowKey);
  if (inp) {
    inp.value = calcMeters;
    window._onTmcFactRowChange(taskId, rowKey);
  }
};

window._openQuickCatalogPicker = function(taskId, tmId, rowKey) {
  var oldM = document.getElementById('_quick_catalog_picker_modal');
  if (oldM) oldM.remove();

  var modal = document.createElement('div');
  modal.id = '_quick_catalog_picker_modal';
  modal.className = 'mob-modal-overlay';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.65);z-index:999999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(3px)';

  modal.innerHTML = '<div class="mob-modal-card" style="background:#fff;border-radius:10px;box-shadow:0 20px 40px rgba(0,0,0,0.25);width:100%;max-width:640px;max-height:85vh;overflow:hidden;border:1px solid #cbd5e1;display:flex;flex-direction:column">' +
    '<div style="padding:14px 18px;border-bottom:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:center;background:#f8fafc">' +
      '<div style="font-weight:700;font-size:1rem;color:#0f172a">🔗 Привязать позицию к каталогу номенклатуры</div>' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_quick_catalog_picker_modal\').remove()" style="font-size:1.1rem;padding:2px 8px;color:#64748b">✕</button>' +
    '</div>' +
    '<div style="padding:12px 18px;border-bottom:1px solid #e2e8f0;background:#fff">' +
      '<input type="text" id="_quick_cat_search" placeholder="🔍 Поиск по названию, категории или артикулу..." class="inp" style="width:100%;font-size:.85rem;padding:6px 10px" oninput="window._filterQuickCatalogList(\'' + encodeURIComponent(taskId) + '\', ' + tmId + ', \'' + rowKey + '\')">' +
    '</div>' +
    '<div id="_quick_cat_list" style="padding:8px 18px;overflow-y:auto;flex:1;max-height:50vh;display:flex;flex-direction:column;gap:6px">' +
      '<div style="text-align:center;padding:20px;color:#64748b">⏳ Загрузка каталога...</div>' +
    '</div>' +
    '<div style="padding:10px 18px;border-top:1px solid #e2e8f0;display:flex;justify-content:flex-end;background:#f8fafc">' +
      '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_quick_catalog_picker_modal\').remove()">Закрыть</button>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);

  fetch('/api/materials', { headers: { 'Authorization': 'Bearer ' + S.token } })
    .then(function(r) { return r.json(); })
    .then(function(materials) {
      window._cachedMaterialsCatalog = materials || [];
      window._filterQuickCatalogList(taskId, tmId, rowKey);
    })
    .catch(function(err) {
      var list = document.getElementById('_quick_cat_list');
      if (list) list.innerHTML = '<div style="color:var(--red);padding:10px">Ошибка загрузки: ' + (err.message || err) + '</div>';
    });
};

window._filterQuickCatalogList = function(taskId, tmId, rowKey) {
  var list = document.getElementById('_quick_cat_list');
  if (!list) return;
  var q = (document.getElementById('_quick_cat_search')?.value || '').toLowerCase().trim();
  var all = window._cachedMaterialsCatalog || [];
  var filtered = all.filter(function(m) {
    if (!q) return true;
    return (m.name && m.name.toLowerCase().includes(q)) ||
           (m.code && m.code.toLowerCase().includes(q)) ||
           (m.category && m.category.toLowerCase().includes(q));
  });

  if (!filtered.length) {
    list.innerHTML = '<div style="text-align:center;padding:16px;color:#94a3b8;font-size:.84rem">Ничего не найдено</div>';
    return;
  }

  list.innerHTML = filtered.slice(0, 40).map(function(m) {
    return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid #e2e8f0;border-radius:6px;gap:8px;background:#fff">' +
      '<div style="flex:1">' +
        '<div style="font-weight:600;font-size:.84rem;color:#0f172a">' + escHtml(m.name) + '</div>' +
        '<div style="font-size:.74rem;color:#64748b;display:flex;gap:8px;margin-top:2px">' +
          (m.category ? '<span class="badge b-gray" style="font-size:.68rem">' + escHtml(m.category) + '</span>' : '') +
          (m.code ? '<span>Арт: ' + escHtml(m.code) + '</span>' : '') +
          '<span>Ед: ' + escHtml(m.unit || 'шт') + '</span>' +
          '<span>Базовая цена: ' + (m.price_default || 0) + ' ₽</span>' +
        '</div>' +
      '</div>' +
      '<button type="button" class="btn btn-xs btn-primary" onclick="window._bindCatalogItemToRow(\'' + encodeURIComponent(taskId || '') + '\', ' + (tmId || 0) + ', \'' + (rowKey || '') + '\', ' + m.id + ')" style="font-size:.76rem;font-weight:700">Выбрать</button>' +
    '</div>';
  }).join('');
};

window._bindCatalogItemToRow = function(taskId, tmId, rowKey, matId) {
  var mat = (window._cachedMaterialsCatalog || []).find(function(x) { return x.id === matId; });
  if (!mat) return;

  if (tmId && taskId) {
    fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/' + tmId + '/bind', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
      body: JSON.stringify({ material_id: matId })
    }).then(function(r) { return r.json(); })
      .then(function(res) {
        var m = document.getElementById('_quick_catalog_picker_modal');
        if (m) m.remove();
        if (typeof showToast === 'function') showToast('Номенклатура привязана: ' + mat.name, 'success');
        loadCardMaterials(taskId);
      }).catch(function(err) {
        alert('Ошибка привязки: ' + (err.message || err));
      });
  } else {
    var prInp = document.getElementById('price_mat_' + rowKey);
    if (prInp && mat.price_default) prInp.value = mat.price_default;
    var m = document.getElementById('_quick_catalog_picker_modal');
    if (m) m.remove();
    window._onTmcFactRowChange(taskId, rowKey);
  }
};

function saveTaskMaterialsFact(taskId, options) {
  options = options || {};
  return api('/tasks/' + encodeURIComponent(taskId) + '/materials')
    .then(function(materials) {
      if (materials && materials.error) throw new Error(materials.error);
      if (!materials || !materials.length) return Promise.resolve({ success: true });
      var items = [];
      materials.forEach(function(m, idx) {
        var rowKey = m.id || m.material_id || ('row_' + idx);
        var inp = document.getElementById('fact_mat_' + rowKey);
        var priceInp = document.getElementById('price_mat_' + rowKey);
        var suppInp = document.getElementById('supp_mat_' + rowKey);
        var noteInp = document.getElementById('note_mat_' + rowKey);
        var serialInp = document.getElementById('serial_mat_' + rowKey);
        var locInp = document.getElementById('loc_mat_' + rowKey);

        var qty = inp
          ? (inp.value.trim() !== '' ? Number(inp.value) : null)
          : (m.fact_qty !== null && m.fact_qty !== undefined && m.fact_qty !== '' ? Number(m.fact_qty) : null);
        if (qty !== null && !Number.isFinite(qty)) qty = null;
        var price = priceInp
          ? (priceInp.value.trim() !== '' ? Number(priceInp.value) : null)
          : (m.price !== null && m.price !== undefined && m.price !== '' ? Number(m.price) : null);
        if (price !== null && !Number.isFinite(price)) price = null;
        var total = qty !== null && price !== null ? Math.round(qty * price) : null;
        var noteVal = noteInp ? noteInp.value.trim() : (m.note || null);

        var item = {
          id: m.id,
          material_id: m.material_id,
          fact_qty: qty,
          price: price,
          total_price: total,
          note: noteVal,
          supplier: m.supplier || null,
          supplier_contractor_id: m.supplier_contractor_id || null
        };
        if (serialInp) item.serial_number = serialInp.value.trim();
        if (locInp) item.installation_location = locInp.value.trim();
        if (suppInp && suppInp.value !== 'keep') {
          var selection = suppInp.value;
          var selectedOrg = selection.startsWith('org:')
            ? (S.contractors || []).find(function(org) {
                return selection === 'org:' + Number(org.id) && org.type === 'supplier' &&
                  org.is_own !== true && org.status === 'active';
              })
            : null;
          item.supplier = selectedOrg ? selectedOrg.name_short : (selection === 'legacy' ? (m.supplier || null) : null);
          item.supplier_contractor_id = selectedOrg ? Number(selectedOrg.id) : null;
        }
        items.push(item);
      });

      return api('/tasks/' + encodeURIComponent(taskId) + '/materials/save-fact', {
        method: 'POST',
        body: JSON.stringify({ items: items })
      })
      .then(function(res) {
        if (res && res.success) {
          if (!options.silent) {
            if (typeof showToast === 'function') showToast('✅ Фактический расход, цены и поставщики ТМЦ сохранены', 'success');
            else alert('✅ Фактический расход, цены и поставщики ТМЦ сохранены!');
          }
          if (S.cardDraft) {
            delete S.cardDraft._tmcDirty;
            delete S.cardDraft._tmcTaskId;
          }
          if (typeof window.updateCardSaveBar === 'function') window.updateCardSaveBar();
          loadCardMaterials(taskId);
        } else {
          if (!options.silent) alert('Ошибка сохранения: ' + (res.error || 'неизвестная ошибка'));
        }
        return res;
      })
      .catch(function(err) {
        if (!options.silent) alert('Ошибка сохранения факта: ' + (err.message || err));
        throw err;
      });
    });
}
window.saveTaskMaterialsFact = saveTaskMaterialsFact;

window.uploadMaterialSpecExcel = function(file, taskId) {
  if (!file) return;
  var formData = new FormData();
  formData.append('file', file);

  if (typeof showToast === 'function') showToast('⏳ Разбор спецификации ТМЦ из Excel...', 'info');
  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/import-excel', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + S.token },
    body: formData
  })
  .then(function(r) {
    if (!r.ok) return r.json().then(function(e) { throw new Error(e.error || 'Ошибка загрузки'); });
    return r.json();
  })
  .then(function(res) {
    if (typeof showToast === 'function') showToast('✅ Загружено ' + res.count + ' позиций спецификации!', 'success');
    else alert('✅ Загружено ' + res.count + ' позиций спецификации!');
    loadCardMaterials(taskId);
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  })
  .catch(function(err) {
    alert('Ошибка импорта спецификации: ' + err.message);
  });
};

window.addManualMaterialPrompt = function(taskId) {
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  var name = prompt(isWorker
    ? 'Введите наименование материала, докупленного самостоятельно:'
    : 'Введите наименование материала / оборудования:');
  if (!name || !name.trim()) return;
  var qtyStr = prompt(isWorker ? 'Количество (по чеку):' : 'Количество (план):', '1');
  var qty = parseFloat(qtyStr);
  if (!Number.isFinite(qty) || qty < 0) return alert('Укажите корректное количество');
  var unit = prompt('Единица измерения (шт, м, компл):', 'шт') || 'шт';
  var model = prompt('Тип / марка (модель):', '') || '';
  var article = prompt('Артикул / код продукции:', '') || '';
  var supplier = isWorker
    ? 'Докуплено монтажником'
    : (prompt('Поставщик (Склад компании, ЭТМ, Русский Свет и т.д.):', 'Склад компании') || '');
  var priceStr = prompt(isWorker ? 'Цена за единицу по чеку (₽):' : 'Цена за единицу (₽, опционально):', '0');
  var price = parseFloat(priceStr) || 0;
  var payload = {
    name: name.trim(),
    model: model.trim(),
    article: article.trim(),
    supplier: supplier.trim(),
    unit: unit.trim(),
    plan_qty: isWorker ? 0 : qty,
    price: price
  };
  if (isWorker) {
    payload.fact_qty = qty;
    payload.source = 'installer_purchased';
  }

  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/add-item', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
    body: JSON.stringify(payload)
  })
  .then(function(r) { return r.json(); })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    if (typeof showToast === 'function') showToast('Позиция добавлена в спецификацию!', 'success');
    loadCardMaterials(taskId);
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  })
  .catch(function(e) {
    alert('Ошибка добавления: ' + e.message);
  });
};

window.deleteTaskMaterial = async function(taskId, itemId) {
  if (!await confirmAction('Удалить эту позицию из спецификации объекта?')) return;
  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/' + encodeURIComponent(itemId), {
    method: 'DELETE',
    headers: { 'Authorization': 'Bearer ' + S.token }
  })
  .then(function(r) { return r.json(); })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    if (typeof showToast === 'function') showToast('Позиция удалена');
    loadCardMaterials(taskId);
    if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
  })
  .catch(function(e) {
    alert('Ошибка удаления: ' + e.message);
  });
};

window.updateMaterialSupplier = function(taskId, materialId, supplier) {
  api('/tasks/' + encodeURIComponent(taskId) + '/materials/save-fact', {
    method: 'POST',
    body: JSON.stringify({ items: [{ material_id: materialId, supplier: supplier }] })
  })
  .then(function(res) {
    if (res && res.success) {
      if (typeof showToast === 'function') showToast('Поставщик сохранен: ' + (supplier || 'не выбран'));
    }
  })
  .catch(function(err) {
    console.error('Ошибка сохранения поставщика:', err);
  });
};

function writeOffTaskMaterials(taskId) {
  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials', { headers: { 'Authorization': 'Bearer ' + S.token } })
    .then(function(r){ return r.json(); })
    .then(async function(materials) {
      if (!materials || !materials.length) return alert('Спецификация материалов пуста');
      var items = [];
      var missingFactNames = [];
      materials.forEach(function(m, idx) {
        var rowKey = m.id || m.material_id || ('row_' + idx);
        var inp = document.getElementById('fact_mat_' + rowKey);
        var suppInp = document.getElementById('supp_mat_' + rowKey);
        var priceInp = document.getElementById('price_mat_' + rowKey);
        var rawQty = inp ? inp.value.trim() : (m.fact_qty !== null && m.fact_qty !== undefined && m.fact_qty !== '' ? String(m.fact_qty) : '');
        var qty = rawQty === '' ? null : Number(rawQty);
        if (qty === null || !Number.isFinite(qty) || qty < 0) missingFactNames.push(m.name || m.item_name || ('Позиция ' + (idx + 1)));
        var supp = suppInp ? suppInp.value : (m.supplier || null);
        var price = priceInp ? parseFloat(priceInp.value) : (m.price != null ? parseFloat(m.price) : (parseFloat(m.price_default) || 0));
        var total = (qty !== null && Number.isFinite(qty) && !isNaN(price)) ? Math.round(qty * price) : null;

        items.push({
          id: m.id,
          material_id: m.material_id,
          quantity: qty,
          fact_qty: qty,
          supplier: supp,
          price: price,
          total_price: total
        });
      });
      if (missingFactNames.length) {
        alert('Перед списанием укажите фактический расход (0 допускается) для позиций:\n' + missingFactNames.join('\n'));
        return;
      }

      if (!await confirmAction('Подтвердить фактический расход и списать материалы на объект?\n\nБудут автоматически сформированы:\n1. Акт списания материалов (ТМЦ)\n2. Ведомость остатков ТМЦ к возврату на склад')) return;

      fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/write-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token },
        body: JSON.stringify({ items: items, comment: 'Списание по заявке ' + taskId })
      })
      .then(function(r){ return r.json(); })
      .then(function(res) {
        if (res.success) {
          var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
          if (t && res.total_tmc !== undefined) {
            t.tmc = res.total_tmc;
          }
          var msg = '✅ Материалы успешно списаны с подотчета объекта!';
          if (res.total_tmc) {
            msg += '\nСебестоимость ТМЦ зафиксирована: ' + Math.round(res.total_tmc).toLocaleString('ru-RU') + ' ₽';
          }
          msg += '\nВ реестре документов сформированы Акт списания и Ведомость остатков.';
          if (typeof showToast === 'function') showToast(msg, 'success');
          else alert(msg);
          loadCardMaterials(taskId);
          if (typeof loadCardDocuments === 'function') loadCardDocuments(taskId);
          if (window.renderCardSmrCalculator) window.renderCardSmrCalculator(taskId);
          if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
        } else {
          alert('Ошибка списания: ' + (res.error || 'неизвестная ошибка'));
        }
      })
      .catch(function(err) {
        alert('Ошибка списания материалов: ' + (err.message || err));
      });
    });
}
window.writeOffTaskMaterials = writeOffTaskMaterials;

async function acceptTmcCustody(taskId) {
  if (!await confirmAction('Подтвердить принятие ТМЦ по спецификации в подотчет монтажнику под личную материальную ответственность согласно Договору подряда (без необходимости оформления бумажной накладной М-15)?')) {
    return;
  }
  fetch('/api/tasks/' + encodeURIComponent(taskId) + '/materials/accept-custody', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + S.token }
  })
  .then(function(r) { return r.json(); })
  .then(function(res) {
    if (res.success) {
      var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
      if (t) {
        if (!t.rawData) t.rawData = {};
        if (!t.raw_data) t.raw_data = {};
        t.rawData.tmcAccepted = true;
        t.rawData.tmcAcceptedAt = res.tmcAcceptedAt;
        t.rawData.tmcAcceptedBy = res.tmcAcceptedBy;
        t.raw_data.tmcAccepted = true;
        t.raw_data.tmcAcceptedAt = res.tmcAcceptedAt;
        t.raw_data.tmcAcceptedBy = res.tmcAcceptedBy;
        t.tmcAccepted = true;
      }
      if (typeof showToast === 'function') {
        showToast('✅ ТМЦ приняты в подотчет! Материальная ответственность зафиксирована.');
      } else {
        alert('✅ ТМЦ приняты в подотчет! Материальная ответственность зафиксирована в системе.');
      }
      loadCardMaterials(taskId);
      if (window.renderSmrChecklist) window.renderSmrChecklist(taskId);
    } else {
      alert('Ошибка акцепта подотчета: ' + (res.error || 'неизвестная ошибка'));
    }
  })
  .catch(function(err) {
    alert('Ошибка сети при принятии ТМЦ: ' + (err.message || err));
  });
}
window.acceptTmcCustody = acceptTmcCustody;

function updateField(taskId, fieldName, value) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); });
  var payload = {};
  payload[fieldName] = value;

  if (t) {
    t[fieldName] = value;
    if (fieldName === 'dataVyhoda') {
      t.dataVyhoda = value;
      t.data_vyhoda = value;
      if (!t.rawData) t.rawData = {};
      t.rawData.dataVyhoda = value;
      if (value && (!t.macroStatus || t.macroStatus === 'new' || t.macroStatus === 'assigned')) {
        t.macroStatus = 'install';
        t.status = 'progress';
        payload.macroStatus = 'install';
        payload.status = 'progress';
        payload.stageNum = 1;
      }
    }
    if (fieldName === 'smrActualEndDate') {
      t.smrActualEndDate = value;
      t.smr_actual_end_date = value;
      if (value && (!t.statusSmr || t.statusSmr === 'in_progress')) {
        t.statusSmr = 'done';
        payload.statusSmr = 'done';
      }
    }
    if (fieldName === 'fact') {
      t.fact = value !== '' ? Number(value) : null;
    }
    if (fieldName === 'statusSmr') {
      t.statusSmr = value;
      t.status_smr = value;
    }
  }

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  })
  .then(function(res) {
    if (res && res.error) {
      alert('Ошибка сохранения: ' + res.error);
    } else {
      if (res && res.task) {
        var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(taskId); });
        if (idx !== -1) S.tasks[idx] = res.task;
        if (t) Object.assign(t, res.task);
      }
      if (typeof showToast === 'function') {
        showToast('✓ Сохранено');
      }
      if (window.renderSmrChecklist) {
        window.renderSmrChecklist(taskId);
      }
      if (S.cardTab === 'history' && window.refreshCardHistory) {
        window.refreshCardHistory(taskId);
      }
    }
  })
  .catch(function(err) {
    console.error('updateField error:', err);
    alert('Ошибка сохранения поля: ' + (err.message || err));
  });
}
window.updateField = updateField;

function renderSmrChecklist(taskId) {
  var el = document.getElementById('smrChecklistContainer');
  if (!el) return;
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};

  var hasMountedCount = Boolean(window._curTaskMountedPorts && window._curTaskMountedPorts[taskId] !== undefined);
  var factVal = hasMountedCount
    ? Number(window._curTaskMountedPorts[taskId])
    : ((t.fact != null && t.fact !== '') ? Number(t.fact) : null);
  var inOrderVal = Number(t.inOrder || t.ports || 0);
  var checkPorts = (factVal !== null && factVal > 0);

  var rawEndDate = t.smrActualEndDate || t.smr_actual_end_date || (t.rawData && t.rawData.smrActualEndDate) || '';
  var isFactNonZero = (factVal !== null && !isNaN(factVal) && factVal > 0);
  var checkDate = Boolean(rawEndDate) && isFactNonZero;
  var deadlineVal = t.deadline || (t.rawData && t.rawData.deadline);
  var dateDesc = '';
  if (rawEndDate) {
    var dOut = new Date(rawEndDate);
    var dOutStr = String(rawEndDate).slice(0, 10).split('-').reverse().join('.');
    if (!isFactNonZero) {
      dateDesc = 'Дата указана: ' + dOutStr + (factVal === null ? ' (⚠️ факт монтажа не указан)' : ' (⚠️ факт: 0 портов — работы не завершены!)');
    } else if (deadlineVal) {
      var dDl = new Date(deadlineVal);
      var diffDays = Math.round((dOut - dDl) / (1000 * 60 * 60 * 24));
      if (diffDays > 0) {
        dateDesc = 'Завершено: ' + dOutStr + ' (⚠️ сдача позже дедлайна на ' + diffDays + ' дн.)';
      } else if (diffDays < 0) {
        dateDesc = 'Завершено: ' + dOutStr + ' (✓ с опережением дедлайна на ' + Math.abs(diffDays) + ' дн.)';
      } else {
        dateDesc = 'Завершено: ' + dOutStr + ' (✓ в день дедлайна)';
      }
    } else {
      dateDesc = 'Завершено: ' + dOutStr;
    }
  } else {
    dateDesc = 'Фактическая дата завершения СМР не зафиксирована';
  }

  var portsCount = (window._curTaskPorts && window._curTaskPorts[taskId] !== undefined) ? window._curTaskPorts[taskId] : 0;
  var factValNum = (factVal !== null && factVal !== undefined && factVal !== '') ? Number(factVal) : null;
  var isFactSet = (factValNum !== null && !isNaN(factValNum) && factValNum > 0);

  // Отмеченные строки «Монт.✓» определяют факт, остальные строки КЖ остаются планом.
  // Для выполнения пункта также должна быть внесена ненулевая длина кабеля.
  var totalCableLen = (window._curTaskTotalCableLen && window._curTaskTotalCableLen[taskId] !== undefined)
    ? Number(window._curTaskTotalCableLen[taskId]) || 0
    : 0;
  var multiSubs = Array.isArray(window._curCardSubcontracts) ? window._curCardSubcontracts : [];
  var multiSubsPortsSum = multiSubs.reduce(function(acc, s){ return acc + (Number(s.ports_count) || 0); }, 0);
  var isMultiSubMatched = (multiSubs.length > 1 && multiSubsPortsSum > 0 && (multiSubsPortsSum === portsCount || (inOrderVal > 0 && multiSubsPortsSum === inOrderVal)));
  var hasVolumeSync = (isFactSet && portsCount >= factValNum) || isMultiSubMatched;
  var checkKj = Boolean(hasVolumeSync && totalCableLen > 0);

  var kjDesc = '';
  if (isMultiSubMatched) {
    kjDesc = portsCount + ' линий в КЖ (Распределено по субподрядчикам: ' + multiSubs.map(function(s){ return (s.ports_count || 0); }).join(' + ') + ' = ' + multiSubsPortsSum + ' портов)';
  } else if (!portsCount) {
    kjDesc = 'КЖ не заполнен монтажником (0 линий)';
  } else if (!isFactSet) {
    kjDesc = portsCount + ' линий в КЖ (⚠️ Отметьте смонтированные порты в колонке «Монт.✓»)';
  } else if (portsCount < factValNum) {
    kjDesc = portsCount + ' из ' + factValNum + ' линий в КЖ (⚠️ не все смонтированные линии внесены)';
  } else if (totalCableLen === 0) {
    kjDesc = factValNum + ' смонтировано из ' + portsCount + ' линий в КЖ (⚠️ Длина кабеля 0 м — замеры трасс не внесены)';
  } else {
    kjDesc = factValNum + ' смонтировано из ' + portsCount + ' линий КЖ, ' + totalCableLen.toFixed(1) + ' м кабеля';
  }

  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  var photosCount = (window._curTaskPhotos && window._curTaskPhotos[taskId] !== undefined) ? window._curTaskPhotos[taskId] : (window._curPhotoReportsCount || 0);
  var photoAttachments = (window._curTaskPhotoAttachments && window._curTaskPhotoAttachments[taskId]) || [];
  var photoReportAccepted = Boolean(window._curPhotoReportAccepted || (t.rawData && t.rawData.photoReportAccepted) || (t.priemka && t.priemka.includes('Принято')));
  var checkPhotos = (photosCount > 0);

  var tmcAccepted = Boolean((t.rawData && t.rawData.tmcAccepted) || (t.raw_data && t.raw_data.tmcAccepted) || t.tmcAccepted);
  var tmcWrittenOff = Boolean(window._curMaterialsWrittenOff);
  var checkTmc = (tmcAccepted || tmcWrittenOff);
  var formattedEndDate = rawEndDate ? String(rawEndDate).slice(0, 10) : '';

  var PHOTO_CHECKLIST_ITEMS = (typeof window.getPhotoChecklistForTask === 'function')
    ? window.getPhotoChecklistForTask(t).items
    : [
        { key: 'before',  label: '1. Общий вид зоны работ ДО монтажа' },
        { key: 'cabinet', label: '2. Телекоммуникационный шкаф / патч-панель' },
        { key: 'routes',  label: '3. Проложенные трассы / кабель-канал' },
        { key: 'outlets', label: '4. Розетки и маркировка портов крупным планом' },
        { key: 'after',   label: '5. Общий вид ПОСЛЕ монтажа (итог)' }
      ];

  var foRows = PHOTO_CHECKLIST_ITEMS.map(function(fo) {
    var tag = '[ФО:' + fo.key + ']';
    var matched = photoAttachments.filter(function(a) {
      return a && a.comment && String(a.comment).indexOf(tag) !== -1;
    });
    var linksHtml = matched.map(function(a) {
      var cleanName = (typeof fixMojibake === 'function' ? fixMojibake(a.original_name) : a.original_name) || 'фото';
      var thumbUrl = (typeof window.withAuthToken === 'function') ? window.withAuthToken('/api/attachments/' + Number(a.id) + '/file') : ('/api/attachments/' + Number(a.id) + '/file');
      return '<button type="button" class="btn btn-xs btn-ghost js-fo-open-att fo-att-pill" data-att-id="' + Number(a.id) + '" data-att-name="' + escHtml(cleanName) + '">' +
        '<img src="' + escHtml(thumbUrl) + '" class="fo-thumb-mini" alt="" onerror="this.style.display=\'none\'">' +
        '<span>' + escHtml(cleanName) + '</span>' +
      '</button>';
    }).join(' ');
    return '<div class="fo-check-row" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:5px 8px;border:1px solid #e2e8f0;border-radius:4px;background:#f8fafc">' +
      '<div class="fo-check-row-info" style="flex:1;min-width:0">' +
        '<div style="font-size:.76rem;font-weight:600;color:var(--text)">' + (matched.length ? (uiIcon('checkCircle', 'se-ic-xs') + ' ') : '<span style="display:inline-block;width:11px;height:11px;border:1.6px solid #94A3B8;border-radius:3px;vertical-align:-1.5px;margin-right:4px"></span>') + escHtml(fo.label) + (matched.length ? (' <span class="badge b-green">' + matched.length + ' шт.</span>') : '') + '</div>' +
        (linksHtml ? ('<div style="margin-top:4px;display:flex;gap:4px;flex-wrap:wrap">' + linksHtml + '</div>') : '') +
      '</div>' +
      '<div class="fo-check-btns" style="display:flex;gap:4px;align-items:center">' +
        '<label class="btn btn-xs btn-ghost" title="Выбрать фото из галереи или с диска" style="cursor:pointer;margin:0">' + uiIcon('folder', 'se-ic-xs') + '<span class="mob-hide-on-mobile"> Загрузить</span><input type="file" multiple accept="image/*" class="js-fo-upload-input" data-fo-key="' + escHtml(fo.key) + '" data-fo-label="' + escHtml(fo.label) + '" style="display:none"></label>' +
        '<label class="btn btn-xs btn-outline" title="Сделать снимок с камеры телефона" style="cursor:pointer;margin:0">' + uiIcon('camera', 'se-ic-xs') + ' Снять<input type="file" accept="image/*" capture="environment" class="js-fo-upload-input" data-fo-key="' + escHtml(fo.key) + '" data-fo-label="' + escHtml(fo.label) + '" style="display:none"></label>' +
      '</div>' +
    '</div>';
  }).join('');
  var workerPhotoChecklistHtml = '<div id="workerPhotoChecklistBox" class="' + (isWorker ? 'fo-checklist-box' : 'fo-checklist-box mob-office-fo-checklist') + '" style="margin-top:6px;padding-top:6px;border-top:1px dashed #e2e8f0;width:100%;flex-direction:column;gap:4px">' +
    '<div style="font-size:.73rem;font-weight:700;color:var(--text-2)">Чек-лист ФО (выберите файл или снимите с камеры телефона):</div>' +
    foRows +
  '</div>';

  var items = [
    {
      id: 'ports',
      title: '1. Смонтированный объем портов',
      desc: (factVal !== null && factVal > 0)
        ? ('Смонтировано: ' + factVal + (inOrderVal > 0 ? ' из ' + inOrderVal + ' шт. (' + Math.round((factVal / inOrderVal) * 100) + '%)' : ' шт.') +
           (portsCount > 0 ? ' · в КЖ: ' + portsCount + ' шт.' + (totalCableLen > 0 ? ' (' + totalCableLen.toFixed(1) + ' м)' : '') : ''))
        : (factVal === 0
          ? 'Факт: 0 шт. (работы не завершены)' + (inOrderVal > 0 ? ' · План: ' + inOrderVal + ' шт.' : '')
          : (inOrderVal > 0 ? 'План: ' + inOrderVal + ' шт. (факт не указан)' : 'Факт монтажа не указан')),
      passed: checkPorts,
      inlineControl: isWorker ? (
        '<label style="font-size:.73rem;color:var(--text-2);display:inline-flex;align-items:center;gap:5px" title="Заполняется автоматически по отметкам «Монт.✓» в кабельном журнале">' +
          'Смонтировано:' +
          '<input type="number" class="inp" min="0" name="fact" data-key="fact" id="cardSmrFact" value="' + (factVal !== null ? factVal : '') + '" readonly style="width:64px;padding:2px 6px;font-size:.8rem;font-weight:700">' +
        '</label>'
      ) : '',
      action: '<button type="button" class="btn btn-xs btn-ghost" onclick="var inp=document.querySelector(\'#portsTableBody .port-mounted-checkbox:not(:checked)\')||document.querySelector(\'#portsTableBody .port-mounted-checkbox\');if(inp)inp.focus();" title="Перейти к отметкам «Монт.✓» в таблице КЖ ниже" style="font-size:.7rem;padding:2px 6px">Отметить в КЖ</button>'
    },
    {
      id: 'date',
      title: '2. Фактическая дата завершения СМР',
      desc: dateDesc,
      passed: checkDate,
      inlineControl: isWorker ? (
        '<input type="date" class="inp" name="smrActualEndDate" data-key="smrActualEndDate" id="cardSmrActualEndDate" value="' + escHtml(formattedEndDate) + '" title="Укажите фактическую дату завершения монтажа — сохраняется автоматически" style="padding:2px 6px;font-size:.8rem">'
      ) : '',
      action: isWorker ? '' : '<button type="button" class="btn btn-xs btn-ghost" onclick="var inp=document.getElementById(\'cardSmrActualEndDate\');if(inp){inp.focus();}else{inp=document.getElementById(\'cardDataVyhoda\');if(inp)inp.focus();}" style="font-size:.7rem;padding:2px 6px">Указать дату</button>'
    },
    {
      id: 'kj',
      title: '3. Кабельный журнал (КЖ) / Схема портов',
      desc: kjDesc,
      passed: checkKj,
      action: '<button type="button" class="btn btn-xs btn-ghost" onclick="addPortRow(\'' + encodeURIComponent(taskId) + '\')" title="Добавить строку порта в таблицу КЖ ниже" style="font-size:.7rem;padding:2px 6px">+ Добавить порт</button>'
    },
    {
      id: 'photos',
      title: '4. Фотоотчет с объекта (до/после монтажа)',
      desc: photosCount > 0 ? (photosCount + ' фото загружено' + (photoReportAccepted ? ' (✓ фотоотчет принят куратором)' : ' (ожидает приемки)')) : 'Фотоотчет монтажника не прикреплен',
      passed: checkPhotos,
      extraBlock: workerPhotoChecklistHtml,
      action: '<label class="btn btn-xs btn-ghost" style="cursor:pointer;font-size:.7rem;padding:2px 6px;margin:0" title="Загрузить фотографии объекта">' + uiIcon('camera', 'se-ic-xs') + ' Загрузить фото<input type="file" multiple accept="image/*" style="display:none" onchange="handleAttachmentUpload(\'' + taskId + '\',\'photo_report\',this.files)"></label>'
    },
    {
      id: 'tmc',
      title: isWorker ? '5. Отчёт по использованию ТМЦ' : '5. Отчет ТМЦ и электронный акцепт подотчета',
      desc: isWorker
        ? ((tmcAccepted || tmcWrittenOff) ? 'Отчёт по использованию ТМЦ подан' : 'Отчёт по использованию ТМЦ ещё не подан')
        : (tmcAccepted ? 'ТМЦ приняты в подотчет монтажником' : (tmcWrittenOff ? 'ТМЦ списаны со склада' : 'Подотчет ТМЦ не акцептован')),
      passed: checkTmc,
      action: isWorker
        ? '<button type="button" class="btn btn-xs btn-ghost" id="btnChecklistGoSupply" title="Перейти на вкладку «Закрытие и учет ТМЦ» для заполнения фактического расхода" style="font-size:.7rem;padding:2px 6px">Подать отчёт<span class="mob-hide-on-mobile"> по использованию</span> →</button>'
        : '<button type="button" class="btn btn-xs btn-ghost" onclick="setCardTab(\'supply\')" style="font-size:.7rem;padding:2px 6px">Перейти к ТМЦ →</button>'
    }
  ];

  var passedCount = items.filter(function(x){ return x.passed; }).length;
  var allPassed = (passedCount === items.length);
  var smrSt = t.statusSmr || t.status_smr || 'in_progress';

  var bannerBg = allPassed ? '#f0fdf4' : '#fffbeb';
  var bannerBorder = allPassed ? '#86efac' : '#fde68a';
  var bannerColor = allPassed ? '#166534' : '#92400e';
  var bannerTitle = allPassed
    ? (uiIcon('checkCircle', 'se-ic-sm') + ' Чек-лист готовности монтажника успешно пройден (' + passedCount + ' из ' + items.length + ')')
    : (uiIcon('clipboard', 'se-ic-sm') + ' Чек-лист готовности монтажника к закрытию СМР (' + passedCount + ' из ' + items.length + ' выполнено)');
  var bannerSubtitle = allPassed
    ? 'Все обязательные данные СМР зафиксированы: объем портов, дата выхода, кабельный журнал, фотоотчет и отчет ТМЦ. Объект готов к сдаче на приёмку.'
    : 'Для сдачи объекта заполните пункты чек-листа ниже:';

  var itemsHtml = items.map(function(item) {
    var icon = item.passed ? uiIcon('checkCircle', 'se-ic-sm') : uiIcon('hourglass', 'se-ic-sm');
    var badgeClass = item.passed ? 'badge b-green' : 'badge b-orange';
    var badgeText = item.passed ? '✓ Выполнено' : 'Требуется';
    var hasCtrls = Boolean(item.inlineControl || (!item.passed && item.action));
    return '<div class="smr-chk-row" style="display:flex;flex-direction:column;padding:6px 8px;border-bottom:1px solid #f1f5f9;gap:4px;background:#ffffff;border-radius:4px;margin-bottom:3px">' +
      '<div class="smr-chk-row-top" style="display:flex;justify-content:space-between;align-items:center;gap:8px;width:100%">' +
        '<div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">' +
          '<span class="smr-chk-ic" style="display:inline-flex;align-items:center;line-height:1;flex-shrink:0">' + icon + '</span>' +
          '<div class="smr-chk-row-title" style="font-size:.8rem;font-weight:700;color:var(--text);min-width:0">' + item.title + '</div>' +
        '</div>' +
        '<span class="' + badgeClass + ' smr-chk-badge" style="font-size:.7rem;padding:2px 6px;flex-shrink:0;white-space:nowrap">' + badgeText + '</span>' +
      '</div>' +
      '<div class="smr-chk-row-bottom" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<div class="smr-chk-row-desc" style="font-size:.73rem;color:var(--text-3);min-width:0;flex:1">' + item.desc + '</div>' +
        (hasCtrls ? ('<div class="smr-chk-row-ctrl" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0">' + (item.inlineControl || '') + (!item.passed ? item.action : '') + '</div>') : '') +
      '</div>' +
      (item.extraBlock || '') +
    '</div>';
  }).join('');

  var checklistHeaderRightHtml = '';
  if (isWorker) {
    if (smrSt === 'done') {
      checklistHeaderRightHtml = '<span class="badge b-green" style="font-weight:700;font-size:.75rem;padding:3px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('checkCircle', 'se-ic-xs') + ' СМР приняты куратором</span>';
    } else if (smrSt === 'review') {
      checklistHeaderRightHtml = '<span class="badge b-blue" style="font-weight:700;font-size:.75rem;padding:3px 8px;display:inline-flex;align-items:center;gap:4px">' + uiIcon('hourglass', 'se-ic-xs') + ' Заявлено на приёмку</span>';
    } else {
      checklistHeaderRightHtml = '<button type="button" class="btn btn-sm btn-primary" id="btnWorkerSubmitSmr" title="Заявить выполненные СМР, КЖ, фотоотчёт и отчёт по ТМЦ на проверку куратору">' + uiIcon('upload', 'se-ic-sm') + ' Заявить на приёмку</button>';
    }
  } else {
    checklistHeaderRightHtml = allPassed
      ? '<span class="badge b-green" style="font-weight:700;font-size:.75rem;padding:3px 8px">Готов к сдаче в ИД</span>'
      : '<span class="badge b-orange" style="font-weight:700;font-size:.75rem;padding:3px 8px">Осталось: ' + (items.length - passedCount) + '</span>';
  }

  window._smrChecklistCollapsed = window._smrChecklistCollapsed || {};
  var isChecklistCollapsed = Boolean(window._smrChecklistCollapsed[taskId]);

  el.innerHTML = '<div class="smr-chk-card' + (isChecklistCollapsed ? ' is-collapsed' : '') + '" style="background:' + bannerBg + ';border:1.5px solid ' + bannerBorder + ';border-radius:8px;padding:10px 12px">' +
    '<div class="smr-chk-head" role="button" tabindex="0" aria-expanded="' + (!isChecklistCollapsed ? 'true' : 'false') + '" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:6px;cursor:pointer">' +
      '<div class="smr-chk-head-l" style="min-width:0;flex:1">' +
        '<div class="smr-chk-title" style="font-weight:700;font-size:.86rem;color:' + bannerColor + '">' + bannerTitle + '</div>' +
        '<div class="smr-chk-sub" style="font-size:.74rem;color:' + bannerColor + ';opacity:.9">' + bannerSubtitle + '</div>' +
      '</div>' +
      '<div class="smr-chk-head-r" style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
        checklistHeaderRightHtml +
        '<button type="button" class="smr-chk-toggle-btn" aria-label="Свернуть или развернуть чек-лист" aria-expanded="' + (!isChecklistCollapsed ? 'true' : 'false') + '">' + (isChecklistCollapsed ? '▸' : '▾') + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="smr-chk-list" style="display:' + (isChecklistCollapsed ? 'none' : 'flex') + ';flex-direction:column;gap:3px;margin-top:8px">' +
      itemsHtml +
    '</div>' +
  '</div>';

  (function wireSmrChecklistCollapse() {
    var cardEl = el.querySelector('.smr-chk-card');
    var headEl = el.querySelector('.smr-chk-head');
    var listEl = el.querySelector('.smr-chk-list');
    var toggleBtn = el.querySelector('.smr-chk-toggle-btn');
    if (!cardEl || !headEl || !listEl) return;

    function applyCollapsedState(collapsed) {
      window._smrChecklistCollapsed[taskId] = Boolean(collapsed);
      cardEl.classList.toggle('is-collapsed', Boolean(collapsed));
      headEl.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      if (toggleBtn) {
        toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
        toggleBtn.textContent = collapsed ? '▸' : '▾';
      }
      listEl.style.display = collapsed ? 'none' : 'flex';
    }

    headEl.addEventListener('click', function(e) {
      var target = e.target;
      if (target && target.closest('input, select, label, a')) return;
      var btn = target ? target.closest('button') : null;
      if (btn && !btn.classList.contains('smr-chk-toggle-btn')) return;
      applyCollapsedState(!window._smrChecklistCollapsed[taskId]);
    });

    headEl.addEventListener('keydown', function(e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (e.target !== headEl && (!e.target || !e.target.classList.contains('smr-chk-toggle-btn'))) return;
      e.preventDefault();
      applyCollapsedState(!window._smrChecklistCollapsed[taskId]);
    });
  })();

  var btnWorkerSubmitSmr = el.querySelector('#btnWorkerSubmitSmr');
  if (btnWorkerSubmitSmr) {
    btnWorkerSubmitSmr.addEventListener('click', function() {
      window.submitSmr(taskId);
    });
  }
  var btnGoSupply = el.querySelector('#btnChecklistGoSupply');
  if (btnGoSupply) {
    btnGoSupply.addEventListener('click', function() {
      setCardTab('supply');
    });
  }
  el.querySelectorAll('.js-fo-upload-input').forEach(function(inp) {
    inp.addEventListener('change', function() {
      var files = this.files;
      if (!files || !files.length) return;
      var foKey = this.getAttribute('data-fo-key') || '';
      var foLabel = this.getAttribute('data-fo-label') || '';
      var commentStr = foKey ? ('[ФО:' + foKey + '] ' + foLabel) : foLabel;
      uploadAttachments(taskId, 'photo_report', files, commentStr).then(function() {
        showToast('✓ Фото по пункту ФО загружено', 'success');
        refreshAttachmentsList(taskId);
      }).catch(function(err) {
        showToast('Ошибка загрузки фото: ' + ((err && err.message) || err), 'error');
      });
    });
  });
  el.querySelectorAll('.js-fo-open-att').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var attId = Number(this.getAttribute('data-att-id'));
      var attName = this.getAttribute('data-att-name') || 'Фото';
      if (typeof openAttachment === 'function') openAttachment(attId, false, null, attName);
    });
  });
}
window.renderSmrChecklist = renderSmrChecklist;


// changeTaskMacroStatus определена глобально в public/js/helpers.js

function loadCardSubcontracts(taskId) {
  var cont = document.getElementById('cardSubcontractsContainer');
  return api('/tasks/' + encodeURIComponent(taskId) + '/subcontracts')
    .then(function(subs) {
      window._curCardSubcontracts = Array.isArray(subs) ? subs : [];
      if (typeof window.updateMobileHubCache === 'function') {
        window.updateMobileHubCache(taskId, { subcontracts: window._curCardSubcontracts });
      }
      if (typeof window.renderMobileWorkerSmrCard === 'function') {
        window.renderMobileWorkerSmrCard(taskId);
      }
      var activeIdx = (window._activeSubcontractIdx && window._activeSubcontractIdx[taskId]) || 0;
      if (activeIdx >= window._curCardSubcontracts.length) activeIdx = 0;
      var curSub = window._curCardSubcontracts[activeIdx] || (window._curCardSubcontracts || [])[0] || null;

      // Загружаем сохраненную спецификацию только если нет несохраненного черновика
      if (!S.cardDraft || !S.cardDraft._smrDirty) {
        if (curSub && curSub.calculation_details && Array.isArray(curSub.calculation_details.lines) && curSub.calculation_details.lines.length) {
          window._taskSmrSpec = window._taskSmrSpec || {};
          window._taskSmrSpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.lines));
          if (Array.isArray(curSub.calculation_details.third_party_lines)) {
            window._taskThirdPartySpec = window._taskThirdPartySpec || {};
            window._taskThirdPartySpec[taskId] = JSON.parse(JSON.stringify(curSub.calculation_details.third_party_lines));
          }
          if (curSub.calculation_details.tax_details) {
            window._taskSmrTaxConfig = window._taskSmrTaxConfig || {};
            window._taskSmrTaxConfig[taskId] = {
              mode: curSub.calculation_details.tax_details.mode,
              included: curSub.calculation_details.tax_details.taxIncluded
            };
          }
        }
      }

      if (window.renderCardSmrCalculator) window.renderCardSmrCalculator(taskId);
      if (!cont) return;

      if (!window._curCardSubcontracts.length) {
        var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
        var taskContr = (t.contractor || '').trim();
        var contrObj = taskContr ? (S.contractors || []).find(function(c){ return c.name_short === taskContr; }) : null;

        if (taskContr) {
          cont.innerHTML = '<div style="background:#fff;border:1.5px solid var(--border);border-radius:8px;padding:14px;box-shadow:0 1px 3px rgba(0,0,0,0.04)">' +
            '<div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:10px;margin-bottom:10px">' +
              '<div>' +
                '<div style="font-size:.74rem;color:var(--text-3);text-transform:uppercase;font-weight:700">Исполнитель СМР на объекте (Подрядчик)</div>' +
                '<div style="font-weight:700;font-size:1.05rem;color:var(--text);margin-top:2px">🏢 ' + escHtml(taskContr) + '</div>' +
                '<div style="font-size:.78rem;color:var(--text-2);margin-top:2px">' +
                  (contrObj && contrObj.inn ? ('ИНН: ' + escHtml(contrObj.inn)) : '') +
                  (contrObj && contrObj.phone ? (' • Тел: ' + escHtml(contrObj.phone)) : '') +
                '</div>' +
              '</div>' +
              '<span class="badge b-blue" style="font-size:.8rem;padding:4px 10px;font-weight:600">Назначен в заявке</span>' +
            '</div>' +
            '<div style="background:var(--bg);padding:10px 12px;border-radius:6px;font-size:.82rem;margin-bottom:12px;color:var(--text-2)">' +
              'Подрядчик выбран в карточке заявки. Нажмите «Оформить через Мастер», чтобы рассчитать стоимость по прайс-листу (КС / К10), согласовать смету и сформировать официальные документы.' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
              '<button class="btn btn-sm btn-primary" onclick="openSubcontractWizardModal(\'' + escHtml(taskId) + '\')">🪄 Оформить через Мастер поручения</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="openContractorPicker(\'' + escHtml(taskId) + '\')">🔍 Сменить подрядчика</button>' +
              '<button class="btn btn-sm btn-ghost" style="color:var(--red);border-color:#fca5a5" onclick="removeContractorFromTask(\'' + escHtml(taskId) + '\')">❌ Убрать подрядчика</button>' +
            '</div>' +
          '</div>';
          return;
        }

        cont.innerHTML = '<div style="background:var(--bg);padding:14px;border-radius:8px;text-align:center;color:var(--text-3);font-size:.85rem">' +
          '<span>Подрядчик на объект еще не назначен.</span> ' +
          '<button class="btn btn-sm btn-link" onclick="openSubcontractWizardModal(\'' + escHtml(taskId) + '\')">+ Назначить исполнителя через Мастер</button>' +
        '</div>';
        return;
      }

      var activeSubsList = subs.filter(function(s) {
        return s && !['replaced', 'cancelled'].includes(String(s.status || '').toLowerCase());
      });
      var totalAssignedPorts = activeSubsList.reduce(function(acc, s){ return acc + (Number(s.ports_count) || 0); }, 0);
      var curTask = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
      var totalTaskPorts = Number(curTask.inOrder || curTask.ports || curTask.fact || 0);

      var multiSubBanner = '';
      if (activeSubsList.length > 1) {
        var portsSplitStr = activeSubsList.map(function(s){ return Number(s.ports_count) || 0; }).join(' + ');
        multiSubBanner = '<div style="background:#eff6ff;border:1.5px solid #93c5fd;border-radius:8px;padding:8px 12px;margin-bottom:10px;font-size:.82rem;color:#1e40af;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px">' +
          '<span>👥 <b>Распределено по субподрядчикам:</b> ' + portsSplitStr + ' = <b>' + totalAssignedPorts + '</b>' + (totalTaskPorts > 0 ? ' из <b>' + totalTaskPorts + '</b> портов' : ' портов') + '</span>' +
          (totalTaskPorts > 0 && totalAssignedPorts === totalTaskPorts ? '<span class="badge b-green" style="font-size:.72rem">✓ 100% распределено</span>' : '') +
        '</div>';
      }

      var html = multiSubBanner + '<div style="display:flex;flex-direction:column;gap:10px">';
      subs.forEach(function(sub) {
        var statusMap = {
          assigned: { label: 'Назначен', cls: 'b-pink' },
          in_progress: { label: 'В монтаже', cls: 'b-install' },
          smr_done: { label: 'СМР выполнено', cls: 'b-green' },
          correction: { label: 'На исправлении', cls: 'b-red' },
          accepted: { label: 'Принято', cls: 'b-acceptance' },
          paid: { label: 'Оплачено', cls: 'b-payment' },
          replaced: { label: 'Заменён', cls: 'b-gray' },
          cancelled: { label: 'Отменён', cls: 'b-red' }
        };
        var st = statusMap[sub.status] || { label: sub.status, cls: 'b-gray' };
        var isArchivedSub = ['replaced', 'cancelled'].includes(String(sub.status || '').toLowerCase());
        var priceStr = Number(sub.price_agreed || 0) > 0 ? fmtMoney(sub.price_agreed) : '—';
        var deadlineStr = sub.deadline ? sub.deadline.slice(0, 10).split('-').reverse().join('.') : '—';

        html += '<div style="border:1.5px solid var(--border);border-radius:8px;padding:12px;background:' + (isArchivedSub ? '#f8fafc;opacity:.75' : '#fff') + '">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px;margin-bottom:8px">' +
            '<div>' +
              '<div style="font-weight:700;font-size:.95rem;color:var(--text)">' + escHtml(sub.contractor_name || 'Подрядчик не выбран') + '</div>' +
              '<div style="font-size:.78rem;color:var(--text-3)">ИНН: ' + escHtml(sub.contractor_inn || '—') + (sub.contractor_phone ? ' • Тел: ' + escHtml(sub.contractor_phone) : '') + '</div>' +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:8px">' +
              '<span class="badge ' + st.cls + '" style="font-size:.78rem;padding:3px 8px;font-weight:600">' + st.label + '</span>' +
              '<select class="btn btn-sm btn-ghost" onchange="changeSubcontractStatus(\'' + escHtml(taskId) + '\', ' + sub.id + ', this.value)" style="padding:2px 6px;font-size:.75rem">' +
                '<option value="assigned"' + (sub.status === 'assigned' ? ' selected' : '') + '>Назначен</option>' +
                '<option value="in_progress"' + (sub.status === 'in_progress' ? ' selected' : '') + '>В монтаже</option>' +
                '<option value="smr_done"' + (sub.status === 'smr_done' ? ' selected' : '') + '>СМР выполнено</option>' +
                '<option value="correction"' + (sub.status === 'correction' ? ' selected' : '') + '>На исправлении</option>' +
                '<option value="accepted"' + (sub.status === 'accepted' ? ' selected' : '') + '>Принято</option>' +
                '<option value="paid"' + (sub.status === 'paid' ? ' selected' : '') + '>Оплачено</option>' +
              '</select>' +
            '</div>' +
          '</div>' +

          '<div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:8px;background:var(--bg);padding:8px 10px;border-radius:6px;font-size:.8rem;margin-bottom:10px">' +
            '<div>Вид работ: <b>' + escHtml(sub.work_type) + '</b></div>' +
            '<div>Объем портов: <b style="color:var(--text)">' + (sub.ports_count != null ? (sub.ports_count + ' шт.') : '—') + '</b></div>' +
            '<div>Сумма субподряда: <b style="color:var(--blue)">' + priceStr + '</b></div>' +
            (sub.distance_km ? '<div>Удалённость: <b>' + escHtml(sub.distance_km) + ' км</b></div>' : '') +
            (sub.own_company_name ? '<div>Генподрядчик: <b style="color:var(--primary)">' + escHtml(sub.own_company_name) + '</b></div>' : '') +
            (sub.contract_number ? '<div>Договор: <b>' + escHtml(sub.contract_number) + (sub.contract_date ? (' от ' + escHtml(sub.contract_date.slice(0,10).split('-').reverse().join('.'))) : '') + '</b></div>' : '') +
            '<div>Срок (дедлайн): <b>' + deadlineStr + '</b></div>' +
            '<div>Монтажник: <b>' + escHtml(sub.installer_fio || 'Не назначен') + '</b></div>' +
            (sub.installer_phone ? '<div>Телефон: ' + escHtml(sub.installer_phone) + '</div>' : '') +
            (sub.auto_number ? '<div>Авто: ' + escHtml(sub.auto_number) + '</div>' : '') +
          '</div>' +

          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'subcontract_agreement\')" title="Открыть Договор субподряда в редакторе Stockeasy">🤝 Договор</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'order_subcontract\')" title="Открыть Приложение № 2 (Заявку на работы) в редакторе Stockeasy">📄 Приложение № 2 / Заявка (Заказ)</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'completion_act\')" title="Открыть Акт сдачи-приемки («Сдал/Принял») в редакторе Stockeasy">🤝 Акт «Сдал/Принял»</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'invoice\')" title="Открыть Счет от подрядчика в редакторе Stockeasy">💰 Счет</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'tmc_act\')" title="Открыть Акт расхода ТМЦ в редакторе Stockeasy">📦 Акт ТМЦ</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'permit_letter\')" title="Открыть письмо на допуск в редакторе Stockeasy">🪪 Допуск</button>' +
              '<button class="btn btn-sm btn-ghost" onclick="generateSubcontractDoc(\'' + escHtml(taskId) + '\', ' + sub.id + ', \'power_attorney\')" title="Открыть доверенность М-2 в редакторе Stockeasy">📦 Доверенность</button>' +
            '</div>' +
            '<div style="display:flex;gap:6px">' +
              '<button class="btn btn-sm btn-ghost" onclick="openSubcontractWizardModal(\'' + escHtml(taskId) + '\', ' + sub.id + ')" title="Редактировать в Мастере">✏️ Редактировать</button>' +
              '<button class="btn btn-sm btn-ghost" style="color:var(--red)" onclick="deleteSubcontract(\'' + escHtml(taskId) + '\', ' + sub.id + ')" title="Удалить">🗑️</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      });
      html += '</div>';
      cont.innerHTML = html;
    })
    .catch(function(err) {
      cont.innerHTML = '<div style="color:var(--red)">Ошибка загрузки субподрядов: ' + escHtml(err.message) + '</div>';
    });
}
window.loadCardSubcontracts = loadCardSubcontracts;

function openSubcontractModal(taskId, editId) {
  var old = document.getElementById('_subcontract_modal');
  if (old) old.remove();

  var specPromise = (Array.isArray(S.specialists) && S.specialists.length)
    ? Promise.resolve(S.specialists)
    : api('/specialists').then(function(specs){ S.specialists = specs || []; return S.specialists; }).catch(function(){ return []; });

  specPromise.then(function() {
    _renderSubcontractModal(taskId, editId);
  });
}

function _renderSubcontractModal(taskId, editId) {
  var old = document.getElementById('_subcontract_modal');
  if (old) old.remove();

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || {};
  var editSub = editId ? ((window._curCardSubcontracts || []).find(function(s){ return String(s.id) === String(editId); }) || null) : null;

  function getRealSubcontractors() {
    return (S.contractors || []).filter(function(c) {
      if (!c || !c.name_short) return false;
      if (c.type === 'customer') return false;
      if (String(c.inn || '').startsWith('CUST-')) return false;
      return true;
    }).sort(function(a, b) {
      return (a.name_short || '').localeCompare(b.name_short || '', 'ru');
    });
  }

  var subsList = getRealSubcontractors();

  var selectedCId = '';
  var selectedCName = '';
  var selectedCInn = '';

  var taskContr = (t.contractor || '').trim();

  if (editSub) {
    if (editSub.contractor_id) {
      selectedCId = String(editSub.contractor_id);
      var foundSub = subsList.find(function(c){ return String(c.id) === String(editSub.contractor_id); });
      if (foundSub) {
        selectedCName = foundSub.name_short;
        selectedCInn = foundSub.inn || '';
      } else {
        selectedCName = editSub.contractor_name || ('Подрядчик #' + editSub.contractor_id);
        selectedCInn = editSub.contractor_inn || '';
      }
    } else if (editSub.contractor_name) {
      selectedCName = editSub.contractor_name;
      var foundByName = subsList.find(function(c){
        return c.name_short.trim().toLowerCase() === editSub.contractor_name.trim().toLowerCase() ||
               (c.name_full && c.name_full.trim().toLowerCase() === editSub.contractor_name.trim().toLowerCase());
      });
      if (foundByName) {
        selectedCId = String(foundByName.id);
        selectedCInn = foundByName.inn || '';
      }
    }
  } else if (taskContr) {
    // Многоступенчатый поиск назначенного подрядчика
    var matchByTask = subsList.find(function(c){ return c.name_short.trim().toLowerCase() === taskContr.toLowerCase(); });
    if (!matchByTask) {
      matchByTask = subsList.find(function(c){ return (c.name_full || '').trim().toLowerCase() === taskContr.toLowerCase(); });
    }
    var normTaskContr = taskContr.replace(/^(?:ИП|ООО|СЗ|АО|ЗАО)s+/i, '').trim().toLowerCase();
    if (!matchByTask && normTaskContr.length >= 3) {
      matchByTask = subsList.find(function(c){
        var normC = (c.name_short || '').replace(/^(?:ИП|ООО|СЗ|АО|ЗАО)s+/i, '').trim().toLowerCase();
        return normC === normTaskContr;
      });
    }
    if (!matchByTask && normTaskContr.length >= 3) {
      matchByTask = subsList.find(function(c){
        var normC = (c.name_short || '').toLowerCase();
        return normC.indexOf(normTaskContr) !== -1 || normTaskContr.indexOf(normC) !== -1;
      });
    }

    if (matchByTask) {
      selectedCId = String(matchByTask.id);
      selectedCName = matchByTask.name_short;
      selectedCInn = matchByTask.inn || '';
    } else {
      selectedCId = '';
      selectedCName = taskContr;
      selectedCInn = 'из заявки';
    }
  }

  window._submSelectContractor = function(id, name, inn) {
    var inpHid = document.getElementById('subm_contractor');
    if (inpHid) inpHid.value = id;
    var inpNameHid = document.getElementById('subm_contractor_name_input');
    if (inpNameHid) inpNameHid.value = name;
    var nameEl = document.getElementById('subm_selected_c_name');
    if (nameEl) nameEl.textContent = name;
    var innEl = document.getElementById('subm_selected_c_inn');
    if (innEl) innEl.textContent = inn ? inn : 'не указан';

    var selBox = document.getElementById('subm_contractor_selected_box');
    if (selBox) selBox.style.display = 'flex';
    var pickBox = document.getElementById('subm_contractor_picker_box');
    if (pickBox) pickBox.style.display = 'none';
    window._submToggleNewForm(false);
  };

  window._submClearContractor = function() {
    var inpHid = document.getElementById('subm_contractor');
    if (inpHid) inpHid.value = '';
    var inpNameHid = document.getElementById('subm_contractor_name_input');
    if (inpNameHid) inpNameHid.value = '';
    var selBox = document.getElementById('subm_contractor_selected_box');
    if (selBox) selBox.style.display = 'none';
    var pickBox = document.getElementById('subm_contractor_picker_box');
    if (pickBox) pickBox.style.display = 'block';

    var searchInput = document.getElementById('subm_contractor_search');
    if (searchInput) {
      searchInput.value = '';
      window._submFilterList('');
      searchInput.focus();
    }
  };

  window._submFilterList = function(q) {
    var query = (q || '').trim().toLowerCase();
    var listEl = document.getElementById('subm_contractors_list');
    var countEl = document.getElementById('subm_c_count');
    if (!listEl) return;

    var currentList = getRealSubcontractors();
    var filtered = currentList.filter(function(c) {
      if (!query) return true;
      return (c.name_short || '').toLowerCase().indexOf(query) !== -1 ||
             (c.name_full || '').toLowerCase().indexOf(query) !== -1 ||
             (c.inn || '').toLowerCase().indexOf(query) !== -1;
    });

    if (countEl) countEl.textContent = 'Подрядчиков в базе: ' + filtered.length;

    if (!filtered.length) {
      listEl.innerHTML = '<div style="padding:12px;text-align:center;color:var(--text-3);font-size:.82rem">' +
        'Подрядчик не найден среди действующих.<br>' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submToggleNewForm(true)" style="color:var(--orange-dark);font-weight:600;margin-top:6px">' +
          '➕ Ввести нового подрядчика' +
        '</button>' +
      '</div>';
      return;
    }

    listEl.innerHTML = filtered.map(function(c) {
      var safeName = escHtml(c.name_short);
      var safeInn = escHtml(c.inn || '—');
      return '<div class="subm-c-row" style="cursor:pointer;padding:7px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;transition:background .1s" ' +
        'onmouseover="this.style.background=\'var(--bg)\'" onmouseout="this.style.background=\'\'" ' +
        'onclick="window._submSelectContractor(\'' + c.id + '\', \'' + safeName.replace(/'/g, "\\'") + '\', \'' + safeInn.replace(/'/g, "\\'") + '\')">' +
          '<div style="font-weight:600;font-size:.82rem;color:var(--text)">🏢 ' + safeName + '</div>' +
          '<div class="t3" style="font-size:.75rem">ИНН ' + safeInn + '</div>' +
      '</div>';
    }).join('');
  };

  window._submToggleNewForm = function(show) {
    var box = document.getElementById('subm_new_contractor_box');
    if (!box) return;
    var isShown = (show !== undefined) ? show : (box.style.display === 'none');
    box.style.display = isShown ? 'block' : 'none';
    if (isShown) {
      var innInp = document.getElementById('qsub_inn');
      if (innInp) innInp.focus();
    }
  };

  window._submFetchDadata = function() {
    var innInp = document.getElementById('qsub_inn');
    var btn = document.getElementById('qsub_dadata_btn');
    var inn = innInp ? innInp.value.trim() : '';
    if (!inn) return alert('Введите ИНН организации или ИП');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Поиск...'; }

    api('/dadata/party?inn=' + encodeURIComponent(inn))
      .then(function(res) {
        if (res.error) throw new Error(res.error);
        var nameInp = document.getElementById('qsub_name');
        var phoneInp = document.getElementById('qsub_phone');
        if (nameInp && (res.name_short || res.name_full || res.name)) {
          nameInp.value = res.name_short || res.name_full || res.name;
        }
        if (phoneInp && res.phones && res.phones.length && !phoneInp.value) {
          phoneInp.value = res.phones[0];
        }
      })
      .catch(function(err) {
        alert('Не удалось получить данные по ИНН: ' + err.message);
      })
      .finally(function() {
        if (btn) { btn.disabled = false; btn.textContent = '🔍 По ИНН'; }
      });
  };

  window._submSaveNewContractor = function() {
    var inn = (document.getElementById('qsub_inn').value || '').trim();
    var name = (document.getElementById('qsub_name').value || '').trim();
    var phone = (document.getElementById('qsub_phone').value || '').trim();

    if (!name) return alert('Укажите краткое наименование подрядчика!');

    var saveBtn = document.getElementById('qsub_save_btn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Сохранение...'; }

    var data = {
      type: 'subcontractor',
      name_short: name,
      name_full: name,
      inn: inn || null,
      phone: phone || null
    };

    api('/contractors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
    .then(function(newContractor) {
      if (newContractor.error) throw new Error(newContractor.error);
      if (!S.contractors) S.contractors = [];
      S.contractors.push(newContractor);
      window._submSelectContractor(newContractor.id, newContractor.name_short, newContractor.inn || '');
      window._submToggleNewForm(false);
    })
    .catch(function(err) {
      alert('Ошибка добавления подрядчика: ' + err.message);
    })
    .finally(function() {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '✓ Сохранить и выбрать'; }
    });
  };

  // --- Данные монтажников и справочника специалистов ---
  var curSpecId = editSub ? editSub.specialist_id : null;
  var curFio = editSub ? (editSub.installer_fio || '') : '';
  var curPhone = editSub ? (editSub.installer_phone || '') : '';
  var curPass = editSub ? (editSub.installer_passport || '') : '';
  var curAuto = editSub ? (editSub.auto_number || '') : '';

  if (curSpecId) {
    var spById = (S.specialists || []).find(function(s){ return String(s.id) === String(curSpecId); });
    if (spById) {
      if (!curFio) curFio = spById.full_name || '';
      if (!curPhone) curPhone = spById.phone || '';
      if (!curPass) curPass = spById.passport_raw || spById.passport_series_number || '';
      if (!curAuto) curAuto = spById.auto_number || '';
    }
  }

  if (!curSpecId && curFio) {
    var spMatch = (S.specialists || []).find(function(s){
      return (s.full_name || '').trim().toLowerCase() === curFio.trim().toLowerCase();
    });
    if (spMatch) {
      curSpecId = spMatch.id;
      if (!curPhone) curPhone = spMatch.phone || '';
      if (!curPass) curPass = spMatch.passport_raw || spMatch.passport_series_number || '';
      if (!curAuto) curAuto = spMatch.auto_number || '';
    }
  }

  if (!curSpecId && !curFio && selectedCName) {
    var cleanContr = selectedCName.replace(/^(?:ИП|ООО|СЗ|АО|ЗАО)\s+/i, '').trim().toLowerCase();
    var spMatchContr = (S.specialists || []).find(function(s){
      return (s.full_name || '').trim().toLowerCase() === cleanContr;
    });
    if (spMatchContr) {
      curSpecId = spMatchContr.id;
      curFio = spMatchContr.full_name;
      curPhone = spMatchContr.phone || '';
      curPass = spMatchContr.passport_raw || spMatchContr.passport_series_number || '';
      curAuto = spMatchContr.auto_number || '';
    }
  }

  function buildSpecsOptions(selectedId) {
    var specs = (S.specialists || []).slice().sort(function(a, b){
      return (a.full_name || '').localeCompare(b.full_name || '', 'ru');
    });

    var html = '<option value="">-- Выберите монтажника из справочника --</option>' +
      '<option value="__new__">➕ Добавить нового монтажника в справочник...</option>' +
      '<option value="__manual__">✏️ Ввести ФИО вручную (без справочника)...</option>';

    if (specs.length) {
      html += '<optgroup label="Специалисты / Монтажники (' + specs.length + ')">';
      specs.forEach(function(sp) {
        var isSel = selectedId && String(sp.id) === String(selectedId);
        var label = sp.full_name;
        if (sp.position) label += ' — ' + sp.position;
        else if (sp.organization) label += ' (' + sp.organization + ')';
        html += '<option value="' + sp.id + '"' + (isSel ? ' selected' : '') + '>' + escHtml(label) + '</option>';
      });
      html += '</optgroup>';
    }
    return html;
  }

  window._submOnSpecialistChange = function(val) {
    var fioInp = document.getElementById('subm_installer_fio');
    var hidSpecId = document.getElementById('subm_specialist_id');
    var phoneInp = document.getElementById('subm_installer_phone');
    var passInp = document.getElementById('subm_installer_pass');
    var autoInp = document.getElementById('subm_auto');

    if (val === '__new__') {
      window._submToggleNewSpecialistForm(true);
      return;
    }

    window._submToggleNewSpecialistForm(false);

    if (val === '__manual__') {
      if (hidSpecId) hidSpecId.value = '';
      if (fioInp) {
        fioInp.style.display = 'block';
        fioInp.focus();
      }
      return;
    }

    if (!val) {
      if (hidSpecId) hidSpecId.value = '';
      if (fioInp) {
        fioInp.value = '';
        fioInp.style.display = 'none';
      }
      return;
    }

    var sp = (S.specialists || []).find(function(s){ return String(s.id) === String(val); });
    if (sp) {
      if (hidSpecId) hidSpecId.value = sp.id;
      if (fioInp) {
        fioInp.value = sp.full_name || '';
        fioInp.style.display = 'block';
      }
      if (phoneInp) phoneInp.value = sp.phone || '';
      if (passInp) passInp.value = sp.passport_raw || sp.passport_series_number || '';
      if (autoInp) autoInp.value = sp.auto_number || '';
    }
  };

  window._submToggleNewSpecialistForm = function(show) {
    var box = document.getElementById('subm_new_spec_box');
    if (!box) return;
    var isShown = (show !== undefined) ? show : (box.style.display === 'none');
    box.style.display = isShown ? 'block' : 'none';
    if (isShown) {
      var nameInp = document.getElementById('qspec_name');
      if (nameInp) nameInp.focus();
    }
  };

  window._submSaveNewSpecialist = function() {
    var name = (document.getElementById('qspec_name').value || '').trim();
    var phone = (document.getElementById('qspec_phone').value || '').trim();
    var pass = (document.getElementById('qspec_pass').value || '').trim();
    var auto = (document.getElementById('qspec_auto').value || '').trim();
    var org = (document.getElementById('qspec_org').value || '').trim();
    var pos = (document.getElementById('qspec_pos').value || '').trim() || 'Монтажник СКС';

    if (!name) return alert('Укажите ФИО монтажника!');

    var saveBtn = document.getElementById('qspec_save_btn');
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Сохранение...'; }

    var foundContr = (S.contractors || []).find(function(c){
      return (selectedCName && (c.name_short === selectedCName || c.name_full === selectedCName)) ||
             (org && (c.name_short === org || c.name_full === org));
    });
    var data = {
      full_name: name,
      phone: phone || null,
      passport_raw: pass || null,
      passport_series_number: pass || null,
      auto_number: auto || null,
      organization: org || selectedCName || (foundContr ? foundContr.name_short : ''),
      position: pos,
      contractor_id: (editSub && editSub.contractor_id) || (foundContr ? foundContr.id : null)
    };

    api('/specialists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    })
    .then(function(newSpec) {
      if (newSpec.error) throw new Error(newSpec.error);
      if (!S.specialists) S.specialists = [];
      S.specialists.push(newSpec);

      var sel = document.getElementById('subm_specialist_select');
      if (sel) {
        sel.innerHTML = buildSpecsOptions(newSpec.id);
        sel.value = String(newSpec.id);
      }
      window._submOnSpecialistChange(newSpec.id);
      window._submToggleNewSpecialistForm(false);
    })
    .catch(function(err) {
      alert('Ошибка добавления монтажника: ' + err.message);
    })
    .finally(function() {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = '✓ Сохранить и выбрать'; }
    });
  };

  var curWorkType = editSub ? editSub.work_type : (t.work_type || 'Монтаж СКС');
  var curPrice = editSub ? (editSub.price_agreed != null ? editSub.price_agreed : '') : '';
  var curDeadline = (editSub && editSub.deadline) ? editSub.deadline.slice(0, 10) : ((t.deadline) ? String(t.deadline).slice(0, 10) : '');
  var curComment = editSub ? (editSub.comment || '') : '';

  var isAlreadyAssigned = !!(selectedCName || t.contractor);
  var modalTitle = isAlreadyAssigned ? '✏️ Условия субподряда и состав монтажников' : '🤝 Назначить субподрядчика';
  var submitBtnLabel = isAlreadyAssigned ? 'Сохранить изменения' : 'Назначить подрядчика';

  var modal = document.createElement('div');
  modal.id = '_subcontract_modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = '<div class="modal-box" style="max-width:580px;width:95%">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">' +
      '<h3 style="margin:0">' + modalTitle + '</h3>' +
      '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_subcontract_modal\').remove()">✕</button>' +
    '</div>' +

    '<div style="display:flex;flex-direction:column;gap:10px">' +
      '<div>' +
        '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Организация / Подрядчик СМР *</label>' +
        '<input type="hidden" id="subm_contractor" value="' + escHtml(selectedCId) + '">' +
        '<input type="hidden" id="subm_contractor_name_input" value="' + escHtml(selectedCName) + '">' +

        '<div id="subm_contractor_selected_box" style="display:' + (selectedCName ? 'flex' : 'none') + ';align-items:center;justify-content:space-between;padding:8px 12px;background:#f0fdf4;border:1.5px solid #86efac;border-radius:8px">' +
          '<div>' +
            '<div style="font-weight:700;color:#166534;font-size:.88rem">🏢 <span id="subm_selected_c_name">' + escHtml(selectedCName) + '</span></div>' +
            '<div style="font-size:.75rem;color:#15803d">ИНН: <span id="subm_selected_c_inn">' + escHtml(selectedCInn || 'не указан') + '</span></div>' +
          '</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submClearContractor()" style="font-size:.78rem;color:#166534;padding:3px 8px">Сменить ✕</button>' +
        '</div>' +

        '<div id="subm_contractor_picker_box" style="display:' + (selectedCName ? 'none' : 'block') + '">' +
          '<input type="text" id="subm_contractor_search" placeholder="🔍 Поиск по названию или ИНН..." style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;margin-bottom:6px" oninput="window._submFilterList(this.value)">' +
          '<div id="subm_contractors_list" style="max-height:140px;overflow-y:auto;border:1px solid var(--border);border-radius:6px;background:var(--bg)"></div>' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px">' +
            '<span id="subm_c_count" style="font-size:.74rem;color:var(--text-3)">Подрядчиков в базе: ' + subsList.length + '</span>' +
            '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submToggleNewForm()" style="color:var(--orange-dark);font-weight:600;font-size:.78rem;padding:2px 8px">' +
              '➕ Ввести нового подрядчика' +
            '</button>' +
          '</div>' +
        '</div>' +

        '<div id="subm_new_contractor_box" style="display:none;background:#fafaf9;border:1.5px solid var(--orange);border-radius:8px;padding:10px;margin-top:8px">' +
          '<div style="font-weight:700;font-size:.82rem;margin-bottom:8px;color:var(--text)">Ввод нового подрядчика (СМР)</div>' +
          '<div style="display:flex;gap:8px;margin-bottom:8px">' +
            '<input type="text" id="qsub_inn" placeholder="ИНН организации или ИП" style="flex:1;padding:6px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '<button type="button" class="btn btn-sm btn-ghost" id="qsub_dadata_btn" onclick="window._submFetchDadata()" style="white-space:nowrap;font-size:.78rem;border:1px solid var(--border)">🔍 По ИНН</button>' +
          '</div>' +
          '<div style="margin-bottom:8px">' +
            '<input type="text" id="qsub_name" placeholder="Краткое наименование *" style="width:100%;padding:6px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div style="margin-bottom:8px">' +
            '<input type="text" id="qsub_phone" placeholder="Телефон (+7...)" style="width:100%;padding:6px 8px;border:1.5px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
            '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submToggleNewForm(false)">Отмена</button>' +
            '<button type="button" class="btn btn-sm btn-primary" id="qsub_save_btn" onclick="window._submSaveNewContractor()">✓ Сохранить и выбрать</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
        '<div>' +
          '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Вид работ *</label>' +
          '<select id="subm_work_type" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
            ['Монтаж СКС', 'Сварка и монтаж ВОЛС', 'Пусконаладочные работы (ПНР)', 'Обследование объекта', 'Электромонтажные работы'].map(function(wt){
              return '<option value="' + wt + '"' + (curWorkType === wt ? ' selected' : '') + '>' + wt + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div>' +
          '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Согласованная цена (₽)</label>' +
          '<input type="number" id="subm_price" value="' + escHtml(curPrice) + '" placeholder="0" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
        '</div>' +
      '</div>' +

      '<div>' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
          '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin:0">Срок сдачи субподрядчиком (дедлайн монтажа)</label>' +
          (t.deadline ? ('<span style="font-size:.72rem;color:var(--text-3)">Дедлайн Заказчика: <b style="color:var(--red)">' + (String(t.deadline).slice(0, 10).split('-').reverse().join('.')) + '</b></span>') : '') +
        '</div>' +
        '<input type="date" id="subm_deadline" value="' + escHtml(curDeadline) + '" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
        '<div style="font-size:.71rem;color:var(--text-3);margin-top:2px">Срок сдачи работ субподрядчиком нашему ПМ (рекомендуется за 2-3 дня до дедлайна Заказчика).</div>' +
      '</div>' +

      '<div style="border-top:1px solid var(--border);padding-top:10px;margin-top:6px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">' +
          '<div style="font-weight:700;font-size:.82rem;color:var(--text)">Данные монтажника (для Заказ-наряда и Допуска):</div>' +
          '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submToggleNewSpecialistForm()" style="color:var(--orange-dark);font-size:.74rem;font-weight:600;padding:1px 6px">' +
            '➕ Добавить в справочник' +
          '</button>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:8px">' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;color:var(--text-3);margin-bottom:3px">ФИО монтажника *</label>' +
            '<select id="subm_specialist_select" onchange="window._submOnSpecialistChange(this.value)" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
              buildSpecsOptions(curSpecId) +
            '</select>' +
            '<input type="hidden" id="subm_specialist_id" value="' + escHtml(curSpecId || '') + '">' +
            '<input type="text" id="subm_installer_fio" value="' + escHtml(curFio) + '" placeholder="Иванов Иван Иванович" style="width:100%;margin-top:4px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem;display:block">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;color:var(--text-3);margin-bottom:3px">Телефон</label>' +
            '<input type="text" id="subm_installer_phone" value="' + escHtml(curPhone) + '" placeholder="+7 (900) 000-00-00" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;color:var(--text-3);margin-bottom:3px">Паспортные данные</label>' +
            '<input type="text" id="subm_installer_pass" value="' + escHtml(curPass) + '" placeholder="Серия, номер, кем выдан" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;color:var(--text-3);margin-bottom:3px">Автомобиль (госномер)</label>' +
            '<input type="text" id="subm_auto" value="' + escHtml(curAuto) + '" placeholder="х777хх 178" style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
        '</div>' +

        '<div id="subm_new_spec_box" style="display:none;background:#fafaf9;border:1.5px solid var(--orange);border-radius:8px;padding:10px;margin-top:8px">' +
          '<div style="font-weight:700;font-size:.82rem;margin-bottom:8px;color:var(--text)">➕ Добавление нового монтажника в справочник</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">' +
            '<input type="text" id="qspec_name" placeholder="ФИО полностью *" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '<input type="text" id="qspec_phone" placeholder="Телефон (+7...)" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">' +
            '<input type="text" id="qspec_pass" placeholder="Паспортные данные (серия, номер, кем выдан)" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '<input type="text" id="qspec_auto" placeholder="Автомобиль (госномер)" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px">' +
            '<input type="text" id="qspec_org" placeholder="Организация" value="' + escHtml(selectedCName || 'ООО "Ультима"') + '" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
            '<input type="text" id="qspec_pos" placeholder="Должность" value="Монтажник СКС" style="padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem">' +
          '</div>' +
          '<div style="display:flex;gap:8px;justify-content:flex-end">' +
            '<button type="button" class="btn btn-sm btn-ghost" onclick="window._submToggleNewSpecialistForm(false)">Отмена</button>' +
            '<button type="button" class="btn btn-sm btn-primary" id="qspec_save_btn" onclick="window._submSaveNewSpecialist()">✓ Сохранить и выбрать</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div>' +
        '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Примечание</label>' +
        '<textarea id="subm_comment" rows="2" placeholder="Особые условия, график работ..." style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:.82rem;resize:vertical">' + escHtml(curComment) + '</textarea>' +
      '</div>' +
    '</div>' +

    '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:1.25rem;border-top:1px solid var(--border);padding-top:10px">' +
      (isAlreadyAssigned ? '<button type="button" class="btn btn-sm btn-ghost" style="color:var(--red);border:1px solid #fca5a5;padding:4px 10px" onclick="document.getElementById(\'_subcontract_modal\').remove();removeContractorFromTask(\'' + escHtml(taskId) + '\')">❌ Убрать подрядчика</button>' : '<div></div>') +
      '<div style="display:flex;gap:8px">' +
        '<button class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_subcontract_modal\').remove()">Отмена</button>' +
        '<button class="btn btn-sm btn-primary" onclick="saveSubcontract(\'' + escHtml(taskId) + '\'' + (editId ? (', ' + editId) : '') + ')">' + submitBtnLabel + '</button>' +
      '</div>' +
    '</div>' +
  '</div>';

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });

  if (!selectedCName) {
    window._submFilterList('');
  }
}

function saveSubcontract(taskId, editId) {
  var contractorId = document.getElementById('subm_contractor').value;
  var contractorName = (document.getElementById('subm_contractor_name_input') ? document.getElementById('subm_contractor_name_input').value : '').trim();
  if (!contractorName) {
    var nameEl = document.getElementById('subm_selected_c_name');
    if (nameEl) contractorName = nameEl.textContent.trim();
  }

  var workType = document.getElementById('subm_work_type').value;
  var price = parseFloat(document.getElementById('subm_price').value) || 0;
  var deadline = document.getElementById('subm_deadline').value || null;

  var specId = document.getElementById('subm_specialist_id') ? document.getElementById('subm_specialist_id').value : '';
  var fio = (document.getElementById('subm_installer_fio') ? document.getElementById('subm_installer_fio').value : '').trim();

  if (specId && fio) {
    var chosenSp = (S.specialists || []).find(function(s){ return String(s.id) === String(specId); });
    if (chosenSp && chosenSp.full_name && chosenSp.full_name.trim().toLowerCase() !== fio.toLowerCase()) {
      specId = ''; // ФИО изменено пользователем вручную — сбрасываем старый id для создания/поиска нового
    }
  }

  if (!fio && specId) {
    var chosenSp = (S.specialists || []).find(function(s){ return String(s.id) === String(specId); });
    if (chosenSp) fio = chosenSp.full_name;
  }

  var phone = document.getElementById('subm_installer_phone').value.trim();
  var pass = document.getElementById('subm_installer_pass').value.trim();
  var auto = document.getElementById('subm_auto').value.trim();
  var comment = document.getElementById('subm_comment').value.trim();

  if (!contractorId && !contractorName) return alert('Выберите подрядчика из списка или введите нового!');
  if (!workType) return alert('Укажите вид работ!');

  var body = {
    contractor_id: (contractorId && !isNaN(parseInt(contractorId))) ? parseInt(contractorId) : null,
    contractor_name: contractorName || null,
    work_type: workType,
    price_agreed: price,
    deadline: deadline,
    specialist_id: (specId && !isNaN(parseInt(specId))) ? parseInt(specId) : null,
    installer_fio: fio || null,
    installer_phone: phone || null,
    installer_passport: pass || null,
    auto_number: auto || null,
    comment: comment
  };

  var url = editId ? ('/subcontracts/' + editId) : ('/tasks/' + encodeURIComponent(taskId) + '/subcontracts');
  var method = editId ? 'PUT' : 'POST';

  api(url, {
    method: method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    var modal = document.getElementById('_subcontract_modal');
    if (modal) modal.remove();
    var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
    var targetContr = contractorName;
    if (t && targetContr) {
      t.contractor = targetContr;
      t.status = 'progress';
      if (t.macroStatus === 'new' || !t.macroStatus) {
        t.macroStatus = 'assigned';
        t.stageNum = 1;
      }
      api('/tasks/' + encodeURIComponent(taskId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contractor: targetContr, status: 'progress', macroStatus: t.macroStatus, stageNum: t.stageNum })
      });
    }
    loadCardSubcontracts(taskId);
    loadCardDocuments(taskId);
    if (typeof showToast === 'function') showToast('✅ Условия субподряда и состав монтажников сохранены', 'success');
    if (typeof renderApp === 'function') renderApp();
  })
  .catch(function(err) {
    if (typeof showToast === 'function') showToast('Ошибка сохранения: ' + err.message, 'error');
    else alert('Ошибка сохранения субподряда: ' + err.message);
  });
}

function changeSubcontractStatus(taskId, subId, newStatus) {
  api('/subcontracts/' + subId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: newStatus })
  })
  .then(function() {
    loadCardSubcontracts(taskId);
  })
  .catch(function(err) {
    alert('Ошибка смены статуса: ' + err.message);
  });
}

async function deleteSubcontract(taskId, subId) {
  if (!await confirmAction('Удалить данный субподряд?')) return;
  api('/subcontracts/' + subId, { method: 'DELETE' })
    .then(function() {
      loadCardSubcontracts(taskId);
      loadCardDocuments(taskId);
    })
    .catch(function(err) {
      alert('Ошибка удаления: ' + err.message);
    });
}

window.generateTaskDoc = function(taskId, docType, optSubcontractId, optOpts) {
  var opts = optOpts || {};
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  var workerWritableTypes = ['completion_act', 'invoice', 'tmc_act', 'equipment_acceptance_act'];
  var readOnlyMode = Boolean(opts.readOnly || (isWorker && !workerWritableTypes.includes(docType)) || (!isWorker && !cardMobCan('docs_edit')));

  // Проверяем, есть ли уже созданный черновик этого документа в реестре задачи
  var existingDoc = null;
  if (Array.isArray(window._cardDocsCache)) {
    existingDoc = window._cardDocsCache.find(function(d) {
      if (String(d.task_id) !== String(taskId)) return false;
      if (d.doc_type !== docType) return false;
      if (optSubcontractId && d.subcontract_id && String(d.subcontract_id) !== String(optSubcontractId)) return false;
      return true;
    });
  }

  // Если доступен визуальный редактор — открываем документ сразу в окне без скачивания!
  if (typeof window.openDocumentEditor === 'function') {
    window.openDocumentEditor({
      existingDocId: existingDoc ? existingDoc.id : null,
      templateCode: docType,
      taskId: taskId,
      subcontractId: optSubcontractId,
      readOnly: readOnlyMode,
      onSaved: function() {
        if (typeof window.loadCardDocuments === 'function') {
          window.loadCardDocuments(taskId);
        }
      }
    });
    return;
  }

  var docTitles = {
    order_subcontract: 'Приложение № 2 / Заявка (Заказ)',
    completion_act: 'Акт вып. работ [к заказу]',
    invoice: 'Счет на оплату',
    permit_letter: 'Письмо на допуск на объект',
    access_order: 'Заказ-наряд на работы',
    work_permit: 'Наряд-допуск на работы повышенной опасности',
    tmc_act: 'Отчет монтажника (ТМЦ)',
    id_registry: 'Альбом ИД (СКС)',
    contract: 'Договор подряда',
    power_attorney: 'Доверенность на получение ТМЦ'
  };
  var label = docTitles[docType] || 'Документ';
  var body = { doc_type: docType };
  if (optSubcontractId) body.subcontract_id = optSubcontractId;

  api('/tasks/' + encodeURIComponent(taskId) + '/documents/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  .then(function(res) {
    if (res.error) throw new Error(res.error);
    if (res.file_url) {
      var link = document.createElement('a');
      link.href = res.file_url;
      link.download = (res.title || docType) + '.docx';
      document.body.appendChild(link);
      link.click();
      link.remove();
    }
    if (typeof showToast === 'function') showToast('✅ ' + label + ' сформирован!');
    else alert('✅ ' + label + ' успешно сформирован и сохранен в реестре документов!');
    loadCardDocuments(taskId);
  })
  .catch(function(err) {
    alert('Ошибка формирования (' + label + '): ' + err.message);
  });
};

function generateSubcontractDoc(taskId, subcontractId, docType) {
  return window.generateTaskDoc(taskId, docType, subcontractId);
}

function generateTaskRegistryDoc(taskId) {
  return window.generateTaskDoc(taskId, 'id_registry');
}

function loadCardDocuments(taskId) {
  var cont = document.getElementById('cardDocumentsContainer');
  if (!cont) return;
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  api('/tasks/' + encodeURIComponent(taskId) + '/documents')
    .then(function(docs) {
      window._cardDocsCache = Array.isArray(docs) ? docs : [];
      if (typeof window.updateMobileHubCache === 'function') {
        window.updateMobileHubCache(taskId, { documents: window._cardDocsCache });
      }
      if (!Array.isArray(docs) || !docs.length) {
        cont.innerHTML = '<div style="color:var(--text-3);font-size:.82rem;padding:8px 0">' +
          (isWorker
            ? 'Документы по заявке пока не сформированы. Вы можете создать «Акт вып. работ», «Счёт», «Отчет монтажника (ТМЦ)» или нарисовать схему СКС.'
            : 'Официальные документы пока не сформированы и не учтены. Нажмите «📄 Заказ-наряд (Прил. №1)», «🪪 Допуск на объект ▾» или учтите входящий счет/акт контрагента через кнопку «📎 Учесть Счет / Акт контрагента».') +
        '</div>';
        return;
      }

      var html = '<div style="overflow-x:auto"><table class="table docs-registry-table" style="font-size:.82rem;margin-top:.4rem;width:100%">' +
        '<thead><tr style="text-align:left;border-bottom:1.5px solid var(--border)">' +
          '<th style="padding:6px 8px">Документ</th>' +
          '<th style="padding:6px 8px">Тип</th>' +
          '<th style="padding:6px 8px">№ и Дата</th>' +
          '<th style="padding:6px 8px">Сумма</th>' +
          '<th style="padding:6px 8px">Статус</th>' +
          '<th style="padding:6px 8px">Автор / Учёт</th>' +
          '<th style="padding:6px 8px;text-align:right">Действия</th>' +
        '</tr></thead><tbody>';

      var workerWritableTypes = ['completion_act', 'invoice', 'tmc_act', 'equipment_acceptance_act'];
      var canEditDocMeta = !isWorker && cardMobCan('docs_edit');
      docs.forEach(function(d) {
        var rawDate = d.doc_date || d.created_at;
        var dateStr = rawDate ? rawDate.slice(0, 10).split('-').reverse().join('.') : '—';
        var meta = typeof d.meta === 'string' ? (function(){ try { return JSON.parse(d.meta); } catch(e){ return {}; } })() : (d.meta || {});
        var isIncoming = Boolean(meta.is_incoming || d.is_incoming);
        var amountVal = (meta.amount !== undefined && meta.amount !== null && meta.amount !== '') ? parseFloat(meta.amount) : (d.amount ? parseFloat(d.amount) : null);
        var curStatus = meta.status || d.status || 'generated';
        var docReadOnly = Boolean((isWorker && !workerWritableTypes.includes(d.doc_type)) || (!isWorker && !cardMobCan('docs_edit')));

        // Badges for doc_type
        var typeBadge = '<span class="badge b-gray" style="font-size:.68rem">' + escHtml(d.doc_type || 'Документ') + '</span>';
        if (d.doc_type === 'subcontract_agreement') typeBadge = '<span class="badge b-blue" style="font-size:.68rem">🤝 Договор субподряда</span>';
        else if (d.doc_type === 'order_subcontract') typeBadge = '<span class="badge b-blue" style="font-size:.68rem">📄 Приложение № 2 / Заявка</span>';
        else if (d.doc_type === 'tmc_spec' || d.doc_type === 'material_spec') typeBadge = '<span class="badge b-orange" style="font-size:.68rem">📦 Спецификация ТМЦ [Прил. №2]</span>';
        else if (d.doc_type === 'completion_act') typeBadge = '<span class="badge b-green" style="font-size:.68rem">Акт вып. работ</span>';
        else if (d.doc_type === 'invoice') typeBadge = '<span class="badge b-yellow" style="font-size:.68rem">Счет на оплату</span>';
        else if (d.doc_type === 'tmc_act') typeBadge = '<span class="badge b-gray" style="font-size:.68rem">📦 Акт списания ТМЦ</span>';
        else if (d.doc_type === 'tmc_remainder_act') typeBadge = '<span class="badge b-yellow" style="font-size:.68rem">📦 Ведомость остатков ТМЦ</span>';
        else if (d.doc_type === 'equipment_acceptance_act') typeBadge = '<span class="badge b-blue" style="font-size:.68rem">📋 Акт смонт. оборудования</span>';
        else if (d.doc_type === 'id_registry') typeBadge = '<span class="badge b-purple" style="font-size:.68rem">Альбом ИД (СКС)</span>';
        else if (d.doc_type === 'permit_letter') typeBadge = '<span class="badge" style="font-size:.68rem;background:#eff6ff;color:#1d4ed8;border:1px solid #bfdbfe">✉️ Письмо на допуск</span>';
        else if (d.doc_type === 'access_order') typeBadge = '<span class="badge" style="font-size:.68rem;background:#fff7ed;color:#c2410c;border:1px solid #fed7aa">📋 Заказ-наряд</span>';
        else if (d.doc_type === 'work_permit') typeBadge = '<span class="badge" style="font-size:.68rem;background:#fef2f2;color:#dc2626;border:1px solid #fecaca">🛡️ Наряд-допуск</span>';
        else if (d.doc_type === 'contract') typeBadge = '<span class="badge b-blue" style="font-size:.68rem">Договор</span>';
        else if (d.doc_type === 'power_attorney') typeBadge = '<span class="badge b-gray" style="font-size:.68rem">Доверенность</span>';
        else if (d.doc_type === 'ks2_ks3') typeBadge = '<span class="badge b-green" style="font-size:.68rem">📊 КС-2 / КС-3</span>';
        else if (d.doc_type === 'upd') typeBadge = '<span class="badge b-purple" style="font-size:.68rem">УПД</span>';

        // Badges for status
        var statusClickAttr = canEditDocMeta ? (' onclick="openEditTaskDocModal(\'' + escHtml(taskId) + '\', ' + d.id + ')" title="Кликните для редактирования статуса"') : '';
        var statusCursor = canEditDocMeta ? 'pointer' : 'default';
        var statusBadge = '';
        if (curStatus === 'paid') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#dcfce7;color:#15803d;border:1px solid #86efac;cursor:' + statusCursor + '"' + statusClickAttr + '>✅ Оплачен</span>';
        } else if (curStatus === 'signed') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#dcfce7;color:#15803d;border:1px solid #86efac;cursor:' + statusCursor + '"' + statusClickAttr + '>🟢 Подписан</span>';
        } else if (curStatus === 'sent') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#f3e8ff;color:#7e22ce;border:1px solid #d8b4fe;cursor:' + statusCursor + '"' + statusClickAttr + '>🟣 Передан на подпись</span>';
        } else if (curStatus === 'agreed') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#eff6ff;color:#1d4ed8;border:1px solid #93c5fd;cursor:' + statusCursor + '"' + statusClickAttr + '>🔵 Согласован</span>';
        } else if (curStatus === 'issued') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#fef3c7;color:#b45309;border:1px solid #fde68a;cursor:' + statusCursor + '"' + statusClickAttr + '>⏳ Выставлен</span>';
        } else if (curStatus === 'draft') {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#fef9c3;color:#854d0e;border:1px solid #fef08a;cursor:' + statusCursor + '"' + statusClickAttr + '>🟡 Черновик</span>';
        } else {
          statusBadge = '<span class="badge" style="font-size:.68rem;background:#f1f5f9;color:#475569;border:1px solid #cbd5e1;cursor:' + statusCursor + '"' + statusClickAttr + '>⚡ Сформирован</span>';
        }

        // Title and file link
        var titleHtml = '';
        var isDocx = (d.file_url || '').toLowerCase().indexOf('.docx') !== -1;
        var isPdf = (d.file_url || '').toLowerCase().indexOf('.pdf') !== -1;
        var isXlsx = (d.file_url || '').toLowerCase().indexOf('.xlsx') !== -1;
        var fileFormatBadge = isDocx
          ? '<span class="badge b-blue" style="font-size:.65rem;padding:1px 5px;font-weight:700" title="Документ Microsoft Word (.docx)">DOCX</span>'
          : (isPdf ? '<span class="badge b-red" style="font-size:.65rem;padding:1px 5px;font-weight:700" title="Документ Adobe PDF (.pdf)">PDF</span>'
            : (isXlsx ? '<span class="badge b-green" style="font-size:.65rem;padding:1px 5px;font-weight:700" title="Таблица Microsoft Excel (.xlsx)">XLSX</span>' : ''));

        var editorOptsStr = '{ existingDocId: ' + d.id + ', taskId: \'' + escHtml(taskId) + '\'' + (docReadOnly ? ', readOnly: true' : '') + ' }';
        if (isXlsx && d.file_url) {
          titleHtml = '<a href="javascript:void(0)" class="js-doc-xlsx-dl" data-file-url="' + escHtml(d.file_url) + '" data-file-title="' + escHtml((d.title || 'document') + '.xlsx') + '" style="font-weight:600;display:inline-flex;align-items:center;gap:6px;color:var(--blue)" title="Скачать Excel (.xlsx)">' +
            '📊 ' + escHtml(d.title || 'Документ') +
            (fileFormatBadge ? ' ' + fileFormatBadge : '') +
          '</a>';
        } else {
          titleHtml = '<a href="javascript:void(0)" onclick="window.openDocumentEditor(' + editorOptsStr + ')" style="font-weight:600;display:inline-flex;align-items:center;gap:6px;color:var(--blue)" title="' + (docReadOnly ? 'Открыть для просмотра' : 'Открыть в редакторе Stockeasy') + '">' +
            (isIncoming ? '📎' : '📄') + ' ' + escHtml(d.title || 'Документ') +
            (fileFormatBadge ? ' ' + fileFormatBadge : '') +
          '</a>';
        }

        if (isIncoming) {
          titleHtml += ' <span class="badge" style="font-size:.6rem;background:#f3e8ff;color:#7e22ce;vertical-align:middle">Контрагент</span>';
        }
        if (!isWorker && d.contractor_label && (String(d.source_task_id || '') !== String(taskId) || docs.some(function(x) { return String(x.source_task_id || '') !== String(taskId); }))) {
          titleHtml += ' <span class="kj-contr-badge" title="Заявка ' + escHtml(d.source_task_id || '') + '">' + escHtml(d.contractor_label) + (d.source_task_id ? (' · ' + escHtml(d.source_task_id)) : '') + '</span>';
        }

        if (meta.comment) {
          titleHtml += '<div style="font-size:.73rem;color:var(--text-3);margin-top:2px;max-width:280px;white-space:normal">' + escHtml(meta.comment) + '</div>';
        }

        // Amount string
        var amountStr = (amountVal !== null && !isNaN(amountVal))
          ? '<b style="color:var(--text)">' + amountVal.toLocaleString('ru-RU') + ' ₽</b>'
          : '<span style="color:var(--text-3)">—</span>';

        // Author
        var authorStr = escHtml(meta.uploader_name || d.created_by_name || 'Система');

        // Кнопка загрузки или просмотра скана (по замечаниям Алексея: быстрая загрузка прямо в списке)
        var scanActionHtml = '';
        if (curStatus === 'signed' && d.file_url) {
          scanActionHtml = '<a href="' + escHtml(d.file_url) + '" target="_blank" class="badge b-green" style="font-size:.68rem;text-decoration:none;padding:2px 6px;margin-right:2px" title="Открыть скан подписанного документа">📎 Скан</a> ';
        } else if (canEditDocMeta) {
          scanActionHtml = '<button type="button" class="btn btn-xs btn-ghost" style="padding:2px 6px;font-size:.72rem;color:#475569;border:1px dashed #cbd5e1;border-radius:4px;background:#fff;margin-right:2px" onclick="window.quickUploadTaskDocScan(\'' + escHtml(taskId) + '\', ' + d.id + ')" title="Прикрепить скан подписанного документа">📎 + Скан</button> ';
        }

        // Удаление доступно только для черновиков / сформированных документов (не для монтажника)
        var canDelete = !isWorker && cardMobCan('docs_delete') && (curStatus === 'draft' || curStatus === 'generated' || (typeof S !== 'undefined' && S.user && S.user.role === 'admin'));
        var deleteBtnHtml = canDelete
          ? '<button type="button" class="btn btn-sm btn-ghost" style="color:var(--red);padding:2px 6px;font-size:.75rem" onclick="deleteCardDocument(\'' + escHtml(taskId) + '\', ' + d.id + ')" title="Удалить из реестра">🗑️</button>'
          : '';
        var editBtnHtml = canEditDocMeta
          ? '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 6px;font-size:.75rem" onclick="openEditTaskDocModal(\'' + escHtml(taskId) + '\', ' + d.id + ')" title="Редактировать статус / сумму / реквизиты">✏️</button> '
          : '';

        html += '<tr style="border-bottom:1px solid var(--border)">' +
          '<td class="docs-reg-title-cell" data-label="Документ" style="padding:6px 8px">' + titleHtml + '</td>' +
          '<td data-label="Тип" style="padding:6px 8px;white-space:nowrap">' + typeBadge + '</td>' +
          '<td data-label="№ и Дата" style="padding:6px 8px;white-space:nowrap">' + escHtml(d.doc_number || 'б/н') + ' <span style="color:var(--text-3)">от</span> ' + dateStr + '</td>' +
          '<td data-label="Сумма" style="padding:6px 8px;white-space:nowrap">' + amountStr + '</td>' +
          '<td data-label="Статус" style="padding:6px 8px;white-space:nowrap">' + statusBadge + '</td>' +
          '<td data-label="Автор" style="padding:6px 8px;white-space:nowrap;color:var(--text-2);font-size:.76rem">' + authorStr + '</td>' +
          '<td class="docs-reg-actions-cell" style="padding:6px 8px;white-space:nowrap;text-align:right">' +
            '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 6px;font-size:.75rem" onclick="window.openDocumentEditor(' + editorOptsStr + ')" title="' + (docReadOnly ? 'Просмотреть документ' : 'Открыть в редакторе Stockeasy') + '">👁️</button> ' +
            scanActionHtml +
            (d.file_url ? '<button type="button" class="btn btn-sm btn-ghost" style="padding:2px 6px;font-size:.75rem" onclick="window.downloadAuthFile(\'' + escHtml(d.file_url) + '\', \'' + escHtml(d.title || 'document') + '\')" title="Скачать файл">📥</button> ' : '') +
            editBtnHtml +
            deleteBtnHtml +
          '</td>' +
        '</tr>';
      });

      html += '</tbody></table></div>';
      cont.innerHTML = html;
      cont.querySelectorAll('.js-doc-xlsx-dl').forEach(function(link) {
        if (link._bound) return;
        link._bound = true;
        link.addEventListener('click', function() {
          var fUrl = link.getAttribute('data-file-url');
          var fTitle = link.getAttribute('data-file-title') || 'document.xlsx';
          if (fUrl && typeof window.downloadAuthFile === 'function') {
            window.downloadAuthFile(fUrl, fTitle);
          }
        });
      });
    })
    .catch(function(err) {
      cont.innerHTML = '<div style="color:var(--red);padding:8px 0">Ошибка реестра документов: ' + escHtml(err.message) + '</div>';
    });
}

window.viewTaskAccessDocs = function(taskId) {
  var accessTypes = ['permit_letter', 'access_order', 'work_permit'];
  var docsPromise = Array.isArray(window._cardDocsCache)
    ? Promise.resolve(window._cardDocsCache)
    : api('/tasks/' + encodeURIComponent(taskId) + '/documents').then(function(list) {
        window._cardDocsCache = Array.isArray(list) ? list : [];
        return window._cardDocsCache;
      });

  docsPromise.then(function(allDocs) {
    var accessDocs = (allDocs || []).filter(function(d) {
      return accessTypes.indexOf(d.doc_type) !== -1;
    });
    if (!accessDocs.length) {
      if (typeof showToast === 'function') {
        showToast('Допуск на объект ещё не оформлен менеджером', 'info');
      } else {
        alert('Допуск на объект ещё не оформлен менеджером');
      }
      return;
    }
    if (accessDocs.length === 1) {
      if (typeof window.openDocumentEditor === 'function') {
        window.openDocumentEditor({ existingDocId: accessDocs[0].id, taskId: taskId, readOnly: true });
      }
      return;
    }

    var old = document.getElementById('_access_docs_view_modal');
    if (old) old.remove();
    var modal = document.createElement('div');
    modal.id = '_access_docs_view_modal';
    modal.className = 'modal-overlay';
    var rows = accessDocs.map(function(d) {
      var dStr = (d.doc_date || d.created_at || '').slice(0, 10).split('-').reverse().join('.');
      return '<div class="field-row">' +
        '<div><b>' + escHtml(d.title || d.doc_type) + '</b><div class="t3">№ ' + escHtml(d.doc_number || 'б/н') + (dStr ? ' от ' + dStr : '') + '</div></div>' +
        '<div><button type="button" class="btn btn-sm js-view-access-doc-btn" data-doc-id="' + Number(d.id) + '">👁️ Просмотреть</button></div>' +
      '</div>';
    }).join('');
    modal.innerHTML =
      '<div class="modal-box">' +
        '<h3>🪪 Допуск на объект (только просмотр)</h3>' +
        '<div>' + rows + '</div>' +
        '<div style="display:flex;justify-content:flex-end;margin-top:1rem">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="btnCloseAccessDocsView">Закрыть</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', function(e) { if (e.target === modal) modal.remove(); });
    var closeBtn = modal.querySelector('#btnCloseAccessDocsView');
    if (closeBtn) closeBtn.addEventListener('click', function() { modal.remove(); });
    modal.querySelectorAll('.js-view-access-doc-btn').forEach(function(btn) {
      btn.addEventListener('click', function() {
        var docId = Number(btn.getAttribute('data-doc-id'));
        modal.remove();
        if (typeof window.openDocumentEditor === 'function') {
          window.openDocumentEditor({ existingDocId: docId, taskId: taskId, readOnly: true });
        }
      });
    });
  }).catch(function(err) {
    alert('Ошибка загрузки допусков: ' + (err.message || err));
  });
};

window.loadCardChecklistForDocs = function(taskId) {
  var cont = document.getElementById('cardChecklistDocsBlock');
  if (!cont) return;
  var isWorker = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());

  api('/tasks/' + encodeURIComponent(taskId) + '/checklist')
    .then(function(checklist) {
      var uploadBtnHtml = !isWorker
        ? '<label class="btn btn-sm btn-ghost" style="cursor:pointer" title="Загрузить чек-лист / ведомость Заказчика в формате PDF">' +
            '📄 Загрузить чек-лист (PDF)' +
            '<input type="file" accept=".pdf" id="inpDocsChecklistPdf" style="display:none">' +
          '</label>'
        : '';

      if (!checklist) {
        if (isWorker) {
          cont.innerHTML = '';
          return;
        }
        cont.innerHTML = '<div class="card p" style="border:1px solid var(--border)">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
            '<strong>📋 Чек-лист обследования (СБС)</strong>' +
            uploadBtnHtml +
          '</div>' +
          '<div class="t3" style="font-size:.8rem;margin-top:4px">Чек-лист обследования ещё не загружен.</div>' +
        '</div>';
      } else {
        cont.innerHTML = '<div class="card p" style="border:1px solid var(--border)">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap">' +
            '<div style="display:flex;align-items:center;gap:8px">' +
              '<strong>📋 Чек-лист обследования (СБС)</strong>' +
              '<span class="badge b-blue">' + escHtml(checklist.zno_number || taskId) + '</span>' +
            '</div>' +
            uploadBtnHtml +
          '</div>' +
          '<div style="color:var(--text-2);line-height:1.45;font-size:.82rem">' +
            '<div>🔹 Портов: <strong>' + escHtml(String(checklist.ports_install || checklist.ports_install_qty || 1)) + '</strong> | Потолок: <strong>' + escHtml(checklist.surface_type || '—') + '</strong> (H=' + escHtml(String(checklist.ceiling_height || '2')) + 'м)</div>' +
            '<div>🔹 Розетка: <strong>' + escHtml(checklist.socket_surface || '—') + '</strong> | Маркировка: <strong>' + escHtml(checklist.port_marking || 'ССМ 1') + '</strong></div>' +
            (checklist.sbs_contact ? '<div>🔹 Контакт СБС: ' + escHtml(checklist.sbs_contact) + '</div>' : '') +
          '</div>' +
        '</div>';
      }

      var pdfInp = cont.querySelector('#inpDocsChecklistPdf');
      if (pdfInp && !pdfInp._bound) {
        pdfInp._bound = true;
        pdfInp.addEventListener('change', function() {
          if (pdfInp.files && pdfInp.files[0]) {
            uploadChecklistPdf(pdfInp.files[0], taskId);
          }
        });
      }
    })
    .catch(function() {
      cont.innerHTML = '';
    });
};

window.bindCardRoleToolbarActions = function(taskId) {
  var bindBtn = function(id, fn) {
    var el = document.getElementById(id);
    if (el && !el._bound) {
      el._bound = true;
      el.addEventListener('click', fn);
    }
  };
  bindBtn('btnDocWorkerViewOrder', function() {
    window.generateTaskDoc(taskId, 'order_subcontract', null, { readOnly: true });
  });
  bindBtn('btnDocWorkerViewSpec', function() {
    window.downloadAuthFile('/api/tasks/' + encodeURIComponent(taskId) + '/materials/export-excel', taskId + '_Приложение_2_Спецификация_ТМЦ.xlsx');
  });
  bindBtn('btnDocWorkerCompletionAct', function() {
    window.generateTaskDoc(taskId, 'completion_act');
  });
  bindBtn('btnDocWorkerInvoice', function() {
    window.generateTaskDoc(taskId, 'invoice');
  });
  bindBtn('btnDocWorkerTmcAct', function() {
    window.generateTaskDoc(taskId, 'tmc_act');
  });
  bindBtn('btnDocWorkerScheme', function() {
    if (typeof window.openSchemeEditor === 'function') window.openSchemeEditor(taskId);
  });
  bindBtn('btnDocWorkerViewAccess', function() {
    if (typeof window.viewTaskAccessDocs === 'function') window.viewTaskAccessDocs(taskId);
  });
  bindBtn('btnWorkerDownloadSpec', function() {
    window.downloadAuthFile('/api/tasks/' + encodeURIComponent(taskId) + '/materials/export-excel', taskId + '_Приложение_2_Спецификация_ТМЦ.xlsx');
  });
  bindBtn('btnWorkerEquipmentAct', function() {
    window.generateTaskDoc(taskId, 'equipment_acceptance_act');
  });
  bindBtn('btnOfficeEquipmentAct', function() {
    window.generateTaskDoc(taskId, 'equipment_acceptance_act');
  });
  bindBtn('btnSplitGroupAdd', function() {
    if (typeof window.openSplitTaskModal === 'function') window.openSplitTaskModal(taskId);
  });
  bindBtn('btnOfficeKs2Ks3', function() {
    if (typeof window.openKs2Ks3Modal === 'function') window.openKs2Ks3Modal(taskId);
  });
  bindBtn('btnEconKs2Ks3', function() {
    if (typeof window.openKs2Ks3Modal === 'function') window.openKs2Ks3Modal(taskId, { defaultDirection: 'us_to_customer' });
  });
  bindBtn('btnOpenRootIdTask', function() {
    var rid = this.getAttribute('data-task-id');
    if (rid && typeof window.openCard === 'function') window.openCard(rid);
  });
  bindBtn('btnOpenRootEconTask', function() {
    var rid = this.getAttribute('data-task-id');
    if (rid && typeof window.openCard === 'function') {
      S.cardTab = 'finance';
      window.openCard(rid);
    }
  });
  document.querySelectorAll('.js-split-group-open').forEach(function(btn) {
    if (btn._bound) return;
    btn._bound = true;
    btn.addEventListener('click', function() {
      var targetTid = btn.getAttribute('data-task-id');
      if (targetTid && String(targetTid) !== String(taskId) && typeof window.openCard === 'function') {
        window.openCard(targetTid);
      }
    });
  });

  function setSectionCollapsedState(blockId, btnId, storageKey, collapsed) {
    var blockEl = document.getElementById(blockId);
    var toggleBtn = document.getElementById(btnId);
    if (!blockEl || !toggleBtn) return;
    blockEl.classList.toggle('card-section-collapsed', collapsed);
    toggleBtn.setAttribute('aria-expanded', String(!collapsed));
    toggleBtn.textContent = collapsed ? '▾ Развернуть' : '▴ Свернуть';
    try { localStorage.setItem(storageKey, collapsed ? '1' : '0'); } catch (e) {}
  }

  function bindCollapseSection(btnId, blockId, storageKey) {
    var toggleBtn = document.getElementById(btnId);
    if (!toggleBtn || toggleBtn._collapseBound) return;
    toggleBtn._collapseBound = true;
    toggleBtn.addEventListener('click', function() {
      var blockEl = document.getElementById(blockId);
      if (!blockEl) return;
      var willCollapse = !blockEl.classList.contains('card-section-collapsed');
      setSectionCollapsedState(blockId, btnId, storageKey, willCollapse);
    });
  }

  bindCollapseSection('btnToggleItemsBlock', 'itemsBlock', 'se_collapse_itemsBlock');
  bindCollapseSection('btnToggleShipmentsBlock', 'shipmentsBlock', 'se_collapse_shipmentsBlock');

  var itemsToolbar = document.getElementById('itemsBlockToolbar');
  if (itemsToolbar && !itemsToolbar._expandBound) {
    itemsToolbar._expandBound = true;
    itemsToolbar.addEventListener('click', function(ev) {
      var actEl = ev.target && ev.target.closest ? ev.target.closest('button, label') : null;
      if (!actEl) return;
      var txt = (actEl.textContent || '').toLowerCase();
      if (txt.indexOf('экспорт') !== -1) return;
      var blockEl = document.getElementById('itemsBlock');
      if (blockEl && blockEl.classList.contains('card-section-collapsed')) {
        setSectionCollapsedState('itemsBlock', 'btnToggleItemsBlock', 'se_collapse_itemsBlock', false);
      }
    });
  }

  var newShipBtn = document.getElementById('btnNewShipmentFromBlock');
  if (newShipBtn && !newShipBtn._expandBound) {
    newShipBtn._expandBound = true;
    newShipBtn.addEventListener('click', function() {
      var blockEl = document.getElementById('shipmentsBlock');
      if (blockEl && blockEl.classList.contains('card-section-collapsed')) {
        setSectionCollapsedState('shipmentsBlock', 'btnToggleShipmentsBlock', 'se_collapse_shipmentsBlock', false);
      }
    });
  }
};

window.openKs2Ks3Modal = function(taskId, opts) {
  opts = opts || {};
  var old = document.getElementById('_ks2_ks3_modal');
  if (old) old.remove();

  var todayIso = new Date().toISOString().slice(0, 10);
  var defaultDir = opts.defaultDirection || 'us_to_customer';

  var modal = document.createElement('div');
  modal.id = '_ks2_ks3_modal';
  modal.className = 'split-modal-overlay';

  modal.innerHTML =
    '<div class="ks2-modal-box">' +
      '<div class="ks2-modal-head">' +
        '<h3 class="ks2-modal-title">📊 Сформировать КС-2 и КС-3 (.xlsx)</h3>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="ks2ModalCloseBtn">&times;</button>' +
      '</div>' +
      '<div class="ks2-modal-grid">' +
        '<div class="ks2-modal-field ks2-modal-field-full">' +
          '<label class="ks2-modal-label" for="ks2DirectionSelect">Направление акта (Заказчик / Подрядчик)</label>' +
          '<select class="select" id="ks2DirectionSelect">' +
            '<option value="us_to_customer"' + (defaultDir === 'us_to_customer' ? ' selected' : '') + '>Мы → Заказчику (схлопнуть разделённые части)</option>' +
            '<option value="subcontractor_to_us"' + (defaultDir === 'subcontractor_to_us' ? ' selected' : '') + '>Подрядчик → Нам (текущая заявка)</option>' +
          '</select>' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2DocNumber">Номер документа</label>' +
          '<input type="text" class="input" id="ks2DocNumber" value="' + escHtml(String(taskId || '')) + '" placeholder="Номер акта" />' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2DocDate">Дата составления</label>' +
          '<input type="date" class="input" id="ks2DocDate" value="' + todayIso + '" />' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2PeriodStart">Отчетный период (с)</label>' +
          '<input type="date" class="input" id="ks2PeriodStart" value="' + todayIso + '" />' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2PeriodEnd">Отчетный период (по)</label>' +
          '<input type="date" class="input" id="ks2PeriodEnd" value="' + todayIso + '" />' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2VatSelect">Ставка НДС</label>' +
          '<select class="select" id="ks2VatSelect">' +
            '<option value="">Авто (по компании / подрядчику)</option>' +
            '<option value="22">НДС 22% (в т.ч.)</option>' +
            '<option value="20">НДС 20% (в т.ч.)</option>' +
            '<option value="7">НДС 7% (в т.ч.)</option>' +
            '<option value="5">НДС 5% (в т.ч.)</option>' +
            '<option value="0">Без НДС (0%)</option>' +
          '</select>' +
        '</div>' +
        '<div class="ks2-modal-field">' +
          '<label class="ks2-modal-label" for="ks2MaterialSourceSelect">Источник материалов (Раздел 1)</label>' +
          '<select class="select" id="ks2MaterialSourceSelect">' +
            '<option value="auto">Авто (факт, если есть, иначе план)</option>' +
            '<option value="fact">Факт списания (fact_qty)</option>' +
            '<option value="plan">План спецификации (plan_qty)</option>' +
            '<option value="contractor">Только ТМЦ подрядчика</option>' +
          '</select>' +
        '</div>' +
      '</div>' +
      '<div class="ks2-modal-note">Файл формируется в Excel с 2 листами (<b>КС-2</b> и <b>КС-3</b>), 2 разделами (Материалы + Работы), живыми формулами и автоматически сохраняется в реестр документов заявки.</div>' +
      '<div class="ks2-modal-actions">' +
        '<button type="button" class="btn btn-ghost" id="ks2ModalCancelBtn">Отмена</button>' +
        '<button type="button" class="btn btn-primary" id="ks2GenerateBtn">📊 Скачать КС-2 / КС-3 (.xlsx)</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(modal);

  var closeModal = function() {
    if (modal && modal.parentNode) modal.remove();
  };
  modal.addEventListener('click', function(ev) {
    if (ev.target === modal) closeModal();
  });
  var closeBtn = document.getElementById('ks2ModalCloseBtn');
  var cancelBtn = document.getElementById('ks2ModalCancelBtn');
  if (closeBtn) closeBtn.addEventListener('click', closeModal);
  if (cancelBtn) cancelBtn.addEventListener('click', closeModal);

  var genBtn = document.getElementById('ks2GenerateBtn');
  if (genBtn) {
    genBtn.addEventListener('click', function() {
      var direction = (document.getElementById('ks2DirectionSelect') || {}).value || 'us_to_customer';
      var docNumber = (document.getElementById('ks2DocNumber') || {}).value || String(taskId);
      var docDate = (document.getElementById('ks2DocDate') || {}).value || todayIso;
      var periodStart = (document.getElementById('ks2PeriodStart') || {}).value || '';
      var periodEnd = (document.getElementById('ks2PeriodEnd') || {}).value || '';
      var vatVal = (document.getElementById('ks2VatSelect') || {}).value;
      var materialSource = (document.getElementById('ks2MaterialSourceSelect') || {}).value || 'auto';

      genBtn.disabled = true;
      genBtn.textContent = 'Формирование...';

      var headers = { 'Content-Type': 'application/json' };
      if (typeof S !== 'undefined' && S.token) headers.Authorization = 'Bearer ' + S.token;

      fetch('/api/tasks/' + encodeURIComponent(taskId) + '/ks2-ks3.xlsx', {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({
          direction: direction,
          docNumber: docNumber,
          docDate: docDate,
          periodStart: periodStart,
          periodEnd: periodEnd,
          vatRate: vatVal === '' ? null : Number(vatVal),
          materialSource: materialSource
        })
      }).then(function(resp) {
        if (!resp.ok) {
          return resp.json().catch(function() { return {}; }).then(function(err) {
            throw new Error(err.error || ('HTTP ' + resp.status));
          });
        }
        return resp.blob().then(function(blob) {
          var fname = 'КС-2_КС-3_' + taskId + '.xlsx';
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = fname;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          closeModal();
          if (typeof window.toast === 'function') window.toast('КС-2 / КС-3 сформированы и добавлены в реестр', 'ok');
          if (typeof window.loadCardDocuments === 'function') window.loadCardDocuments(taskId);
        });
      }).catch(function(err) {
        genBtn.disabled = false;
        genBtn.textContent = '📊 Скачать КС-2 / КС-3 (.xlsx)';
        if (typeof window.toast === 'function') window.toast('Ошибка: ' + err.message, 'err');
        else alert('Ошибка генерации КС-2 / КС-3: ' + err.message);
      });
    });
  }
};

window.loadSplitEconomicsSummary = function(taskId) {
  var cont = document.getElementById('splitEconomicsContainer');
  if (!cont || !taskId) return;
  var isWorkerRole = typeof S !== 'undefined' && S.user && ['worker', 'installer', 'contractor', 'subcontractor', 'foreman', 'master', 'contractor_admin'].includes(String(S.user.role || '').toLowerCase());
  if (isWorkerRole) return;

  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var rootId = t.parentTaskId || t.parent_task_id || taskId;
  var groupCount = (S.tasks || []).filter(function(x) {
    return String(x.parentTaskId || x.parent_task_id || x.id) === String(rootId);
  }).length;
  if (groupCount <= 1 || (t.parentTaskId || t.parent_task_id)) {
    return;
  }

  api('/tasks/' + encodeURIComponent(taskId) + '/split-summary')
    .then(function(sum) {
      if (!sum || !sum.isSplitGroup) {
        cont.innerHTML = '';
        return;
      }
      var marginPos = sum.netMargin >= 0;
      var partsHtml = (sum.parts || []).map(function(p) {
        return '<div class="econ-split-part-card">' +
          '<div class="econ-split-part-head">' +
            '<div>' +
              '<div style="font-weight:700;font-size:.82rem">' + (p.isRoot ? '1. Осн. заявка' : (p.splitPart + '. Дочерняя')) + ' · ' + escHtml(p.taskId) + '</div>' +
              '<div style="font-size:.75rem;color:var(--blue);font-weight:600">👷 ' + escHtml(p.contractor || 'Подрядчик не назначен') + '</div>' +
            '</div>' +
            '<button type="button" class="btn btn-xs btn-ghost js-split-open-part" data-task-id="' + escHtml(p.taskId) + '">Открыть →</button>' +
          '</div>' +
          '<div class="econ-split-row"><span>СМР (заказ-наряд):</span><b>' + fmtMoney(p.smrTotal) + '</b></div>' +
          '<div class="econ-split-row"><span>ТМЦ (отдельно по части):</span><b>' + fmtMoney(p.tmcTotal) + '</b></div>' +
          '<div class="econ-split-row"><span>Доставка / прямые допы:</span><b>' + fmtMoney(p.deliveryCost + p.extrasDirect) + '</b></div>' +
          '<div class="econ-split-row"><span>Выплачено подрядчику:</span><b style="color:var(--green)">' + fmtMoney(p.paidTotal) + '</b></div>' +
          '<div class="econ-split-row"><span>Остаток к оплате:</span><b style="color:var(--orange-dark)">' + fmtMoney(p.remainingToPay) + '</b></div>' +
          '<div style="display:flex;justify-content:flex-end;margin-top:4px">' +
            '<button type="button" class="btn btn-xs btn-outline js-split-add-pay" data-task-id="' + escHtml(p.taskId) + '">+ Выплата (' + escHtml(p.taskId) + ')</button>' +
          '</div>' +
        '</div>';
      }).join('');

      cont.innerHTML =
        '<div class="card p econ-split-wrap">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">' +
            '<div>' +
              '<div class="sec-title" style="margin:0">🔀 Сводная экономика разделённого объекта (' + escHtml(sum.rootId) + ')</div>' +
              '<div style="font-size:.75rem;color:var(--text-3)">Выручка от Заказчика учтена 1 раз; СМР, ТМЦ и выплаты считаются раздельно по каждому исполнителю</div>' +
            '</div>' +
            '<span class="badge ' + (marginPos ? 'b-green' : 'b-red') + '">Маржа объекта: ' + (marginPos ? '+' : '') + fmtMoney(sum.netMargin) + ' (' + sum.netMarginPct + '%)</span>' +
          '</div>' +
          '<div class="econ-split-kpi-grid">' +
            '<div class="econ-split-kpi"><div class="t3" style="font-size:.7rem">📥 Вход (Заказчик)</div><div style="font-weight:800;font-size:1rem;color:var(--blue)">' + fmtMoney(sum.customerRevenue) + '</div></div>' +
            '<div class="econ-split-kpi"><div class="t3" style="font-size:.7rem">👷 СМР (все части)</div><div style="font-weight:800;font-size:1rem">' + fmtMoney(sum.totalSmr) + '</div></div>' +
            '<div class="econ-split-kpi"><div class="t3" style="font-size:.7rem">📦 ТМЦ (сумма частей)</div><div style="font-weight:800;font-size:1rem">' + fmtMoney(sum.totalTmc) + '</div></div>' +
            '<div class="econ-split-kpi"><div class="t3" style="font-size:.7rem">💸 Выплачено / Остаток</div><div style="font-weight:700;font-size:.9rem">' + fmtMoney(sum.totalPaid) + ' / ' + fmtMoney(sum.totalRemaining) + '</div></div>' +
          '</div>' +
          '<div class="econ-split-parts-grid">' + partsHtml + '</div>' +
        '</div>';

      cont.querySelectorAll('.js-split-open-part').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var pid = btn.getAttribute('data-task-id');
          if (pid && typeof window.openCard === 'function') window.openCard(pid);
        });
      });
      cont.querySelectorAll('.js-split-add-pay').forEach(function(btn) {
        btn.addEventListener('click', function() {
          var pid = btn.getAttribute('data-task-id');
          if (pid && typeof window._openAddSubPayment === 'function') window._openAddSubPayment(pid);
        });
      });
    })
    .catch(function() {});
};

function openUploadTaskDocModal(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); }) || { id: taskId };
  var existing = document.getElementById('_upload_doc_modal');
  if (existing) existing.remove();

  var todayStr = new Date().toISOString().slice(0, 10);

  api('/tasks/' + encodeURIComponent(taskId) + '/subcontracts')
    .then(function(subs) {
      renderUploadModal(subs || []);
    })
    .catch(function() {
      renderUploadModal([]);
    });

  function renderUploadModal(subcontracts) {
    var modal = document.createElement('div');
    modal.id = '_upload_doc_modal';
    modal.className = 'mob-modal-overlay';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

    var subOptions = '<option value="">(Без привязки к конкретному субподряду)</option>';
    (subcontracts || []).forEach(function(s) {
      var sLabel = (s.contractor_name || 'Подрядчик') + ' — ' + (s.work_type || 'Работы') + (s.price_agreed ? (' (' + parseFloat(s.price_agreed).toLocaleString('ru-RU') + ' ₽)') : '');
      subOptions += '<option value="' + s.id + '">' + escHtml(sLabel) + '</option>';
    });

    modal.innerHTML = `
      <div class="mob-modal-card" style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:560px;box-shadow:0 12px 48px rgba(0,0,0,.25);max-height:92vh;display:flex;flex-direction:column">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">
          <div>
            <div style="font-weight:700;font-size:1.1rem">📎 Учет документа / Счета / Акта контрагента</div>
            <div style="font-size:.8rem;color:var(--text-3);margin-top:2px">Объект: <b>${escHtml(t.id)}</b> (${escHtml(t.customer || 'Заказчик')})</div>
          </div>
          <button onclick="document.getElementById('_upload_doc_modal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
        </div>

        <div style="overflow-y:auto;flex:1;padding-right:4px">
          <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Вид документа *</label>
              <select id="upt_doc_type" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:#fff">
                <option value="invoice">💰 Счет на оплату</option>
                <option value="completion_act">🤝 Акт выполненных работ</option>
                <option value="access_order">📋 Заказ-наряд на работы</option>
                <option value="work_permit">🛡️ Наряд-допуск</option>
                <option value="upd">📑 УПД</option>
                <option value="contract">📄 Договор / Доп. соглашение</option>
                <option value="other">📎 Прочий скан / документ</option>
              </select>
            </div>
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Статус</label>
              <select id="upt_status" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:#fff">
                <option value="issued">⏳ Выставлен / Ожидает</option>
                <option value="paid">✅ Оплачен</option>
                <option value="signed">✍️ Подписан</option>
                <option value="draft">📝 Черновик</option>
              </select>
            </div>
          </div>

          <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Номер документа</label>
              <input type="text" id="upt_doc_number" placeholder="Напр. 15/А или б/н" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
            </div>
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Дата документа</label>
              <input type="date" id="upt_doc_date" value="${todayStr}" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
            </div>
          </div>

          <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Сумма (₽)</label>
              <input type="number" step="0.01" id="upt_amount" placeholder="0.00" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
            </div>
            <div>
              <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Субподряд</label>
              <select id="upt_subcontract_id" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:#fff">
                ${subOptions}
              </select>
            </div>
          </div>

          <div style="margin-bottom:10px">
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Наименование (не обязательно)</label>
            <input type="text" id="upt_title" placeholder="Автоматически сформируется из номера и типа, если оставить пустым" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">
          </div>

          <div style="margin-bottom:10px">
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Комментарий / примечание</label>
            <textarea id="upt_comment" rows="2" placeholder="Напр.: Счет от монтажника за доп. работы" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;resize:vertical"></textarea>
          </div>

          <div style="margin-bottom:12px;background:#f8fafc;padding:10px 12px;border-radius:8px;border:1.5px dashed var(--border)">
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text);margin-bottom:4px">📎 Прикрепить скан / файлы (PDF, DOCX, XLS, JPG, PNG, FLW — можно несколько)</label>
            <input type="file" id="upt_file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.flw,.zip,.rar,.7z" style="font-size:.82rem">
            <div style="font-size:.72rem;color:var(--text-3);margin-top:4px">Можно учесть документ и без файла (например, когда счет отправлен по ЭДО или в мессенджере).</div>
          </div>
        </div>

        <div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:1.25rem;border-top:1px solid var(--border);padding-top:12px">
          <button onclick="document.getElementById('_upload_doc_modal').remove()" class="btn btn-ghost btn-sm">Отмена</button>
          <button id="upt_save_btn" class="btn btn-sm btn-primary" onclick="saveUploadTaskDoc('${escHtml(taskId)}')">💾 Сохранить документ</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });
  }
}

function saveUploadTaskDoc(taskId) {
  var docType = document.getElementById('upt_doc_type').value;
  var docNum = document.getElementById('upt_doc_number').value.trim();
  var docDate = document.getElementById('upt_doc_date').value;
  var amount = document.getElementById('upt_amount').value.trim();
  var status = document.getElementById('upt_status').value;
  var title = document.getElementById('upt_title').value.trim();
  var comment = document.getElementById('upt_comment').value.trim();
  var subId = document.getElementById('upt_subcontract_id') ? document.getElementById('upt_subcontract_id').value : '';
  var fileInput = document.getElementById('upt_file');

  var fd = new FormData();
  fd.append('doc_type', docType);
  if (docNum) fd.append('doc_number', docNum);
  if (docDate) fd.append('doc_date', docDate);
  if (amount) fd.append('amount', amount);
  if (status) fd.append('status', status);
  if (title) fd.append('title', title);
  if (comment) fd.append('comment', comment);
  if (subId) fd.append('subcontract_id', subId);
  if (fileInput && fileInput.files && fileInput.files.length) {
    for (var fi = 0; fi < fileInput.files.length; fi++) {
      fd.append('files', fileInput.files[fi]);
    }
  }

  var btn = document.getElementById('upt_save_btn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Сохранение...'; }

  api('/tasks/' + encodeURIComponent(taskId) + '/documents/upload', {
    method: 'POST',
    body: fd
  })
  .then(function(res) {
    if (res && res.error) throw new Error(res.error);
    var modal = document.getElementById('_upload_doc_modal');
    if (modal) modal.remove();
    var savedCount = (res && Array.isArray(res.documents)) ? res.documents.length : 1;
    if (typeof showToast === 'function') {
      showToast(savedCount > 1 ? ('✅ Сохранено документов: ' + savedCount) : '✅ Документ сохранен в реестре!', 'success');
    }
    loadCardDocuments(taskId);
  })
  .catch(function(err) {
    alert('Ошибка учета документа: ' + err.message);
    if (btn) { btn.disabled = false; btn.textContent = '💾 Сохранить документ'; }
  });
}

function openEditTaskDocModal(taskId, docId) {
  var doc = (window._cardDocsCache || []).find(function(d){ return String(d.id) === String(docId); });
  if (!doc) {
    loadCardDocuments(taskId);
    return;
  }

  var existing = document.getElementById('_edit_doc_modal');
  if (existing) existing.remove();

  var meta = typeof doc.meta === 'string' ? (function(){ try { return JSON.parse(doc.meta); } catch(e){ return {}; } })() : (doc.meta || {});
  var curStatus = meta.status || doc.status || 'generated';
  var curAmount = (meta.amount !== undefined && meta.amount !== null) ? meta.amount : (doc.amount || '');
  var curDate = doc.doc_date ? doc.doc_date.slice(0, 10) : (doc.created_at ? doc.created_at.slice(0, 10) : '');
  var curNum = doc.doc_number || '';
  var curTitle = doc.title || '';
  var curComment = meta.comment || '';

  var isLocked = ['agreed', 'sent', 'signed', 'terminated', 'cancelled'].includes(curStatus);
  var isAdmin = typeof S !== 'undefined' && S.user && S.user.role === 'admin';
  var fieldsDisabled = isLocked && !isAdmin;

  var modal = document.createElement('div');
  modal.id = '_edit_doc_modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

  modal.innerHTML = `
    <div class="mob-modal-card" style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:500px;box-shadow:0 12px 48px rgba(0,0,0,.25);max-height:92vh;display:flex;flex-direction:column">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">
        <div>
          <div style="font-weight:700;font-size:1.1rem">✏️ Редактирование документа</div>
          <div style="font-size:.8rem;color:var(--text-3);margin-top:2px">${escHtml(doc.title || 'Документ')}</div>
        </div>
        <button onclick="document.getElementById('_edit_doc_modal').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>
      </div>

      <div style="overflow-y:auto;flex:1;padding-right:4px">
        ${fieldsDisabled ? `
          <div style="background:#fef2f2;border:1px solid #fecaca;color:#991b1b;padding:8px 12px;border-radius:8px;font-size:.78rem;margin-bottom:12px;display:flex;align-items:center;gap:6px">
            <span>🔒</span>
            <span>Документ передан на подпись или подписан. Редактирование реквизитов заблокировано (разрешена только смена статуса).</span>
          </div>
        ` : ''}

        <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Статус документа</label>
            <select id="edt_status" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:#fff;font-weight:600">
              <option value="draft" ${curStatus === 'draft' ? 'selected' : ''}>🟡 Черновик / Создан</option>
              <option value="generated" ${curStatus === 'generated' ? 'selected' : ''}>⚡ Сформирован</option>
              <option value="agreed" ${curStatus === 'agreed' ? 'selected' : ''}>🔵 Согласован</option>
              <option value="sent" ${curStatus === 'sent' ? 'selected' : ''}>🟣 Передан на подпись</option>
              <option value="signed" ${curStatus === 'signed' ? 'selected' : ''}>🟢 Подписан</option>
              <option value="issued" ${curStatus === 'issued' ? 'selected' : ''}>⏳ Выставлен</option>
              <option value="paid" ${curStatus === 'paid' ? 'selected' : ''}>✅ Оплачен</option>
            </select>
          </div>
          <div>
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Сумма (₽)</label>
            <input type="number" step="0.01" id="edt_amount" value="${escHtml(curAmount)}" placeholder="0.00" ${fieldsDisabled ? 'disabled' : ''} style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:${fieldsDisabled ? '#f8fafc' : '#fff'}">
          </div>
        </div>

        <div class="mob-modal-grid-2" style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px">
          <div>
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Номер документа</label>
            <input type="text" id="edt_doc_number" value="${escHtml(curNum)}" placeholder="Номер" ${fieldsDisabled ? 'disabled' : ''} style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:${fieldsDisabled ? '#f8fafc' : '#fff'}">
          </div>
          <div>
            <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Дата документа</label>
            <input type="date" id="edt_doc_date" value="${escHtml(curDate)}" ${fieldsDisabled ? 'disabled' : ''} style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:${fieldsDisabled ? '#f8fafc' : '#fff'}">
          </div>
        </div>

        <div style="margin-bottom:10px">
          <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Наименование</label>
          <input type="text" id="edt_title" value="${escHtml(curTitle)}" ${fieldsDisabled ? 'disabled' : ''} style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;background:${fieldsDisabled ? '#f8fafc' : '#fff'}">
        </div>

        <div style="margin-bottom:10px">
          <label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Комментарий / примечание</label>
          <textarea id="edt_comment" rows="2" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;resize:vertical">${escHtml(curComment)}</textarea>
        </div>
      </div>

      <div class="mob-modal-footer" style="display:flex;justify-content:flex-end;gap:8px;margin-top:1.25rem;border-top:1px solid var(--border);padding-top:12px">
        <button onclick="document.getElementById('_edit_doc_modal').remove()" class="btn btn-ghost btn-sm">Отмена</button>
        <button id="edt_save_btn" class="btn btn-sm btn-primary" onclick="saveEditTaskDoc('${escHtml(taskId)}', ${doc.id})">💾 Сохранить изменения</button>
      </div>
    </div>
  `;

  document.body.appendChild(modal);
  modal.addEventListener('click', function(e){ if (e.target === modal) modal.remove(); });
}

function saveEditTaskDoc(taskId, docId) {
  var status = document.getElementById('edt_status').value;
  var amount = document.getElementById('edt_amount').value.trim();
  var docNum = document.getElementById('edt_doc_number').value.trim();
  var docDate = document.getElementById('edt_doc_date').value;
  var title = document.getElementById('edt_title').value.trim();
  var comment = document.getElementById('edt_comment').value.trim();

  var body = {
    status: status,
    amount: amount ? parseFloat(amount) : null,
    doc_number: docNum || null,
    doc_date: docDate || null,
    title: title || null,
    comment: comment
  };

  var btn = document.getElementById('edt_save_btn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Сохранение...'; }

  api('/documents/' + docId, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  })
  .then(function(res) {
    if (res && res.error) throw new Error(res.error);
    var modal = document.getElementById('_edit_doc_modal');
    if (modal) modal.remove();
    if (typeof showToast === 'function') showToast('✅ Документ обновлен!', 'success');
    loadCardDocuments(taskId);
  })
  .catch(function(err) {
    alert('Ошибка обновления документа: ' + err.message);
    if (btn) { btn.disabled = false; btn.textContent = '💾 Сохранить изменения'; }
  });
}

async function deleteCardDocument(taskId, docId) {
  if (!await confirmAction('Удалить документ из реестра?')) return;
  api('/documents/' + docId, { method: 'DELETE' })
    .then(function() {
      loadCardDocuments(taskId);
    })
    .catch(function(err) {
      alert('Ошибка удаления: ' + err.message);
    });
}

window.quickUploadTaskDocScan = function(taskId, docId) {
  var doc = (window._cardDocsCache || []).find(function(d){ return String(d.id) === String(docId); });
  var title = doc ? (doc.title || ('Документ № ' + (doc.doc_number || docId))) : ('ID ' + docId);

  var old = document.getElementById('_quick_doc_scan_modal_backdrop');
  if (old) old.remove();

  var modalHtml = '<div class="modal-overlay modal-backdrop" id="_quick_doc_scan_modal_backdrop" style="position:fixed;inset:0;background:rgba(0,0,0,0.5);backdrop-filter:blur(2px);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px">' +
    '<div class="modal-box card" style="background:#fff;border-radius:14px;max-width:480px;width:100%;box-shadow:0 16px 40px rgba(0,0,0,0.22);overflow:hidden">' +
      '<div class="modal-header" style="display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1.5px solid var(--border);background:#fafafa">' +
        '<h3 class="modal-title" style="margin:0;font-size:1rem;font-weight:700;display:flex;align-items:center;gap:6px">' +
          '<span>📎</span> <span>Прикрепить скан: ' + escHtml(title) + '</span>' +
        '</h3>' +
        '<button type="button" class="btn-close btn btn-sm btn-ghost" onclick="var b=document.getElementById(\'_quick_doc_scan_modal_backdrop\'); if(b) b.remove();">✕</button>' +
      '</div>' +
      '<div class="modal-body" style="padding:20px 22px">' +
        '<p style="font-size:.84rem;color:var(--text-2);margin:0 0 14px 0">' +
          'Прикрепите скан подписанного сторонами документа (.pdf, .jpg, .png, .docx). После успешной загрузки статус документа автоматически изменится на <b>«🟢 Подписан»</b>.' +
        '</p>' +
        '<div style="border:1.5px dashed #cbd5e1;background:#f8fafc;padding:16px;border-radius:10px;text-align:center">' +
          '<input type="file" id="_quick_doc_scan_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.webp,.zip,.rar" style="font-size:.84rem;width:100%">' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px">' +
          '<button type="button" class="btn btn-sm btn-ghost" style="border:1.5px solid var(--border);padding:8px 14px;border-radius:8px" onclick="var b=document.getElementById(\'_quick_doc_scan_modal_backdrop\'); if(b) b.remove();">Отмена</button>' +
          '<button type="button" class="btn btn-sm btn-primary" id="_quick_doc_scan_submit_btn" style="padding:8px 18px;font-weight:700;border-radius:8px" onclick="window._submitQuickUploadDocScan(\'' + escHtml(taskId) + '\', ' + docId + ')">Загрузить скан</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
  '</div>';

  document.body.insertAdjacentHTML('beforeend', modalHtml);
};

window._submitQuickUploadDocScan = function(taskId, docId) {
  var fileInput = document.getElementById('_quick_doc_scan_file');
  var file = fileInput && fileInput.files && fileInput.files[0];
  if (!file) {
    alert('Пожалуйста, выберите файл скана на компьютере');
    return;
  }

  var btn = document.getElementById('_quick_doc_scan_submit_btn');
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Загрузка...'; }

  var formData = new FormData();
  formData.append('file', file);

  fetch('/documents/' + docId + '/upload-scan', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + (localStorage.getItem('token') || '') },
    body: formData
  })
  .then(function(res) {
    if (!res.ok) return res.json().then(function(j){ throw new Error(j.error || 'Ошибка загрузки скана'); });
    return res.json();
  })
  .then(function() {
    var b = document.getElementById('_quick_doc_scan_modal_backdrop');
    if (b) b.remove();
    if (typeof showToast === 'function') {
      showToast('✅ Скан успешно прикреплен! Документ переведен в статус «Подписан».', 'success');
    } else {
      alert('✅ Скан успешно прикреплен! Документ переведен в статус «Подписан».');
    }
    loadCardDocuments(taskId);
  })
  .catch(function(err) {
    alert('Ошибка загрузки скана: ' + err.message);
    if (btn) { btn.disabled = false; btn.textContent = 'Загрузить скан'; }
  });
};

window.loadCardDocuments = loadCardDocuments;
window.openUploadTaskDocModal = openUploadTaskDocModal;
window.saveUploadTaskDoc = saveUploadTaskDoc;
window.openEditTaskDocModal = openEditTaskDocModal;
window.saveEditTaskDoc = saveEditTaskDoc;
window.deleteCardDocument = deleteCardDocument;

// ─── PAGE: МАРШИ ─────────────────────────────────────────────────────────────

// --- NEW WORKFLOW ACTIONS ---
window.submitSmr = async function(taskId) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var portsCount = (window._curTaskPorts && window._curTaskPorts[taskId] !== undefined) ? window._curTaskPorts[taskId] : (window._curPortsCount || 0);
  var photosCount = (window._curTaskPhotos && window._curTaskPhotos[taskId] !== undefined) ? window._curTaskPhotos[taskId] : (window._curPhotoReportsCount || 0);
  var tmcAccepted = Boolean((t.rawData && t.rawData.tmcAccepted) || (t.raw_data && t.raw_data.tmcAccepted) || t.tmcAccepted);

  var hasEndDate = Boolean(t.smrActualEndDate || t.smr_actual_end_date || (t.rawData && t.rawData.smrActualEndDate) || t.dataVyhoda || t.data_vyhoda || (t.rawData && t.rawData.dataVyhoda));
  var warnings = [];
  if (!hasEndDate) warnings.push('• Не указана фактическая дата завершения СМР');
  if (portsCount === 0) warnings.push('• Не заполнен Кабельный журнал (КЖ)');
  if (photosCount === 0) warnings.push('• Не загружен фотоотчет с объекта');
  if (!tmcAccepted && !window._curMaterialsWrittenOff) warnings.push('• Не подан отчёт по использованию ТМЦ');

  var confirmMsg = 'Вы подтверждаете, что строительно-монтажные работы по объекту выполнены и готовы к сдаче куратору?';
  if (warnings.length > 0) {
    confirmMsg += '\n\n⚠️ Внимание! По чек-листу готовности СМР есть замечания:\n' + warnings.join('\n') + '\n\nВсе равно передать СМР на проверку?';
  }
  if (!await confirmAction(confirmMsg)) return;

  api('/tasks/' + encodeURIComponent(taskId) + '/smr/submit', { method: 'POST' })
    .then(function(res) {
      if (res && res.error) { alert(res.error); return; }
      t.statusSmr = 'review';
      t.status_smr = 'review';
      if (typeof showToast === 'function') showToast('✅ Заявлено на приёмку куратору', 'success');
      renderApp();
    })
    .catch(function(err) { alert(err.message || err); });
};

window.acceptSmr = async function(taskId) {
  var t = (S.tasks || []).find(function(x) { return String(x.id) === String(taskId); }) || {};
  var portsCount = (window._curTaskPorts && window._curTaskPorts[taskId] !== undefined) ? window._curTaskPorts[taskId] : (window._curPortsCount || 0);
  var photosCount = (window._curTaskPhotos && window._curTaskPhotos[taskId] !== undefined) ? window._curTaskPhotos[taskId] : (window._curPhotoReportsCount || 0);
  var tmcAccepted = Boolean((t.rawData && t.rawData.tmcAccepted) || (t.raw_data && t.raw_data.tmcAccepted) || t.tmcAccepted);

  var warnings = [];
  if (!t.dataVyhoda && !t.data_vyhoda && !(t.rawData && t.rawData.dataVyhoda)) warnings.push('• Не указана фактическая дата выхода СМР');
  if (portsCount === 0) warnings.push('• Не заполнен Кабельный журнал (КЖ)');
  if (photosCount === 0) warnings.push('• Не прикреплен фотоотчет с объекта');
  if (!tmcAccepted && !window._curMaterialsWrittenOff) warnings.push('• Не акцептован подотчет ТМЦ');

  var confirmMsg = 'Принять строительно-монтажные работы по объекту?\n\nЭто действие:\n1. Зафиксирует внутреннюю приёмку СМР куратором\n2. Разрешит оплату субподрядчику / бригаде\n3. Подготовит заявку к сдаче Заказчику';
  if (warnings.length > 0) {
    confirmMsg += '\n\n⚠️ Обратите внимание: по чек-листу монтажника не все пункты закрыты:\n' + warnings.join('\n') + '\n\nПродолжить приёмку?';
  }
  if (!await confirmAction(confirmMsg)) return;

  api('/tasks/' + encodeURIComponent(taskId) + '/smr/accept', { method: 'POST' })
    .then(function(res) {
      if (res && res.error) alert(res.error);
      renderApp();
    })
    .catch(function(err) { alert(err.message || err); });
};

window.rejectSmr = function(taskId) {
  var reason = prompt('Укажите причину возврата на доработку (что исправить монтажнику):');
  if (reason === null) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/smr/reject', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: reason })
  })
    .then(function(res) {
      if (res && res.error) alert(res.error);
      renderApp();
    })
    .catch(function(err) { alert(err.message || err); });
};

window.completeSmr = window.acceptSmr;
window.submitIdReview = async function(taskId) {
  if (!await confirmAction('Отправить исполнительную документацию на проверку Заказчику?')) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/id/review', { method: 'POST' })
    .then(res => { if (res.error) alert(res.error); renderApp(); })
    .catch(err => alert(err));
};
window.markPaid = async function(taskId) {
  if (!await confirmAction('Отметить заявку как полностью оплаченную?')) return;
  api('/tasks/' + encodeURIComponent(taskId) + '/finance/paid', { method: 'POST' })
    .then(res => { if (res.error) alert(res.error); renderApp(); })
    .catch(err => alert(err));
};

window._recalcSubFinance = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var rate = parseFloat(document.getElementById('sub_rate_input').value) || 0;
  var dist = parseFloat(document.getElementById('sub_distance_input').value) || 0;
  var ext = parseFloat(document.getElementById('sub_extras_input').value) || 0;
  var isDraft = function(k) { return Object.prototype.hasOwnProperty.call(S.cardDraft, k); };
  var rawFact = isDraft('fact') ? S.cardDraft.fact : t.fact;
  var parsedFact = parseFloat(rawFact);
  var isFactKnown = rawFact !== null && rawFact !== undefined && rawFact !== '' && Number.isFinite(parsedFact);
  var fact = isFactKnown ? parsedFact : null;
  var inOrder = isDraft('inOrder') ? (parseFloat(S.cardDraft.inOrder) || 0) : (parseFloat(t.inOrder) || 0);
  var ports = isFactKnown ? fact : inOrder;
  if (!t.rawData) t.rawData = {};
  t.rawData.subRate = rate;
  t.rawData.subDist = dist;
  t.rawData.subExtras = ext;
  t.rawData.subTotal = (rate * ports) + dist + ext;

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawData: t.rawData })
  }).catch(function(e){ console.error('Error auto-saving sub finance:', e); });

  renderApp();
};

window._openAddSubPayment = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;
  var amt = prompt('Введите сумму выплаты субподрядчику (₽):');
  if (!amt || isNaN(parseFloat(amt))) return;
  var note = prompt('Назначение / основание платежа:', 'Аванс по заказ-наряду');
  if (!t._payments) t._payments = (t.rawData && t.rawData.subPayments) ? t.rawData.subPayments.slice() : [];
  t._payments.push({
    amount: parseFloat(amt),
    date: new Date().toLocaleDateString('ru-RU'),
    note: note || ''
  });
  if (!t.rawData) t.rawData = {};
  t.rawData.subPayments = t._payments;

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawData: t.rawData })
  }).then(function(){
    if (typeof showToast === 'function') showToast('✅ Выплата зафиксирована', 'success');
    if (typeof window.loadSplitEconomicsSummary === 'function' && S.cardId) {
      window.loadSplitEconomicsSummary(S.cardId);
    }
  }).catch(function(e){
    console.error('Error saving sub payment:', e);
    if (typeof showToast === 'function') showToast('⚠️ Ошибка сохранения выплаты: ' + e.message, 'error');
  });

  renderApp();
};

window.removeSubPayment = async function(taskId, idx) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t || !t._payments) return;
  if (!await confirmAction('Удалить эту запись о выплате?')) return;
  t._payments.splice(idx, 1);
  if (!t.rawData) t.rawData = {};
  t.rawData.subPayments = t._payments;

  renderApp();
};

// ─── ВЗАИМОРАСЧЁТЫ С ПОДРЯДЧИКОМ (СЧЕТА И ОПЛАТЫ - EXT-2) ────────────────────
window.openAddContractorSettlementModal = function(taskId) {
  var old = document.getElementById('_add_settlement_modal');
  if (old) old.remove();

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;

  var m = document.createElement('div');
  m.id = '_add_settlement_modal';
  m.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.6);z-index:1000;display:flex;align-items:center;justify-content:center;padding:1rem';

  var todayIso = new Date().toISOString().slice(0, 10);
  m.innerHTML =
    '<div class="card" style="width:100%;max-width:480px;background:#fff;border-radius:12px;box-shadow:0 20px 40px rgba(0,0,0,0.25);overflow:hidden;animation:fadeIn 0.15s ease">' +
      '<div style="background:#f8fafc;padding:12px 16px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center">' +
        '<div style="font-weight:700;font-size:1rem;color:var(--text)">+ Взаиморасчёт с подрядчиком: ' + escHtml(t.id) + '</div>' +
        '<button type="button" class="btn btn-sm btn-ghost" id="_settle_btn_close">✕</button>' +
      '</div>' +
      '<div style="padding:14px 16px;display:flex;flex-direction:column;gap:10px">' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
          '<div>' +
            '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">№ счёта подрядчика:</label>' +
            '<input type="text" id="_settle_inv_num" placeholder="№ 123" style="width:100%;padding:5px 8px;font-size:.84rem">' +
          '</div>' +
          '<div>' +
            '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Дата счёта:</label>' +
            '<input type="date" id="_settle_inv_date" value="' + todayIso + '" style="width:100%;padding:4px 8px;font-size:.84rem">' +
          '</div>' +
        '</div>' +
        '<div>' +
          '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Сумма счёта (₽):</label>' +
          '<input type="number" id="_settle_inv_amt" placeholder="0" style="width:100%;padding:5px 8px;font-size:.9rem;font-weight:700">' +
        '</div>' +
        '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
          '<div>' +
            '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Дата оплаты (если была):</label>' +
            '<input type="date" id="_settle_pay_date" style="width:100%;padding:4px 8px;font-size:.84rem">' +
          '</div>' +
          '<div>' +
            '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Тип оплаты:</label>' +
            '<select class="select" id="_settle_pay_type" style="width:100%">' +
              '<option value="advance">Аванс</option>' +
              '<option value="final" selected>Окончательный расчёт</option>' +
              '<option value="partial">Частичная оплата</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div>' +
          '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Сумма оплаты (₽):</label>' +
          '<input type="number" id="_settle_pay_amt" placeholder="0" style="width:100%;padding:5px 8px;font-size:.9rem;font-weight:700;color:var(--green)">' +
        '</div>' +
        '<div>' +
          '<label class="t3" style="display:block;font-size:.72rem;font-weight:700;margin-bottom:2px">Примечание / основание:</label>' +
          '<input type="text" id="_settle_notes" placeholder="Акт №... / СМР по объекту" style="width:100%;padding:5px 8px;font-size:.82rem">' +
        '</div>' +
        '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:6px">' +
          '<button type="button" class="btn btn-sm btn-ghost" id="_settle_btn_cancel">Отмена</button>' +
          '<button type="button" class="btn btn-sm btn-primary" id="_settle_btn_save">✓ Сохранить</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  document.body.appendChild(m);

  var closeBtn = m.querySelector('#_settle_btn_close');
  if (closeBtn) closeBtn.addEventListener('click', function(){ m.remove(); });
  var cancelBtn = m.querySelector('#_settle_btn_cancel');
  if (cancelBtn) cancelBtn.addEventListener('click', function(){ m.remove(); });
  var saveBtn = m.querySelector('#_settle_btn_save');
  if (saveBtn) saveBtn.addEventListener('click', function(){ window.saveContractorSettlement(taskId); });
};

if (!window._contractorSettlementsListenerAttached) {
  window._contractorSettlementsListenerAttached = true;
  document.addEventListener('click', function(e) {
    var addBtn = e.target.closest('#btnOpenAddSettlementModal');
    if (addBtn && addBtn.dataset.taskId) {
      window.openAddContractorSettlementModal(addBtn.dataset.taskId);
      return;
    }
    var remBtn = e.target.closest('.btn-remove-contractor-settlement');
    if (remBtn && remBtn.dataset.taskId && remBtn.dataset.settlementIdx !== undefined) {
      window.removeContractorSettlement(remBtn.dataset.taskId, parseInt(remBtn.dataset.settlementIdx, 10));
      return;
    }
  });
}

window.saveContractorSettlement = function(taskId) {
  var invNum = (document.getElementById('_settle_inv_num').value || '').trim();
  var invDate = document.getElementById('_settle_inv_date').value || '';
  var invAmt = parseFloat(document.getElementById('_settle_inv_amt').value) || 0;
  var payDate = document.getElementById('_settle_pay_date').value || '';
  var payType = document.getElementById('_settle_pay_type').value || 'final';
  var payAmt = parseFloat(document.getElementById('_settle_pay_amt').value) || 0;
  var notes = (document.getElementById('_settle_notes').value || '').trim();

  if (invAmt <= 0 && payAmt <= 0) {
    alert('Укажите сумму счёта или сумму оплаты');
    return;
  }

  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;

  t.rawData = (t.rawData && typeof t.rawData === 'object') ? t.rawData : {};
  if (!Array.isArray(t.rawData.contractorSettlements)) {
    t.rawData.contractorSettlements = [];
  }

  var item = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    invoice_number: invNum,
    invoice_date: invDate,
    invoice_amount: invAmt,
    payment_date: payDate,
    payment_amount: payAmt,
    payment_type: payType,
    notes: notes,
    created_at: new Date().toISOString()
  };

  t.rawData.contractorSettlements.push(item);

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawData: t.rawData })
  }).then(function() {
    var m = document.getElementById('_add_settlement_modal');
    if (m) m.remove();
    renderApp();
    if (typeof showToast === 'function') showToast('✓ Запись взаиморасчёта с подрядчиком сохранена', 'success');
  }).catch(function(err) {
    alert('Ошибка сохранения: ' + err.message);
  });
};

window.removeContractorSettlement = async function(taskId, idx) {
  if (!await confirmAction('Удалить эту запись взаиморасчёта?')) return;
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t || !t.rawData || !Array.isArray(t.rawData.contractorSettlements)) return;

  t.rawData.contractorSettlements.splice(idx, 1);

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rawData: t.rawData })
  }).then(function() {
    renderApp();
    if (typeof showToast === 'function') showToast('Запись взаиморасчёта удалена', 'info');
  }).catch(function(err) {
    alert('Ошибка удаления: ' + err.message);
  });
};

// ─── СОПУТСТВУЮЩИЕ ЗАТРАТЫ (ДОПЫ + ТК): МОДАЛКА И ОБРАБОТЧИКИ ────────────────

window._openAddExtraExpense = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;

  var existing = document.getElementById('_extra_expense_modal');
  if (existing) existing.remove();

  var modal = document.createElement('div');
  modal.id = '_extra_expense_modal';
  modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9999;display:flex;align-items:center;justify-content:center;padding:1rem;backdrop-filter:blur(2px)';

  modal.innerHTML = '' +
    '<div style="background:#fff;border-radius:14px;padding:1.5rem;width:100%;max-width:580px;box-shadow:0 12px 48px rgba(0,0,0,.25);max-height:90vh;display:flex;flex-direction:column">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:1rem">' +
        '<div>' +
          '<div style="font-weight:700;font-size:1.1rem">➕ Добавить сопутствующий расход (ДОПы / ТК)</div>' +
          '<div style="font-size:.8rem;color:var(--text-3);margin-top:2px">Объект № <b>' + escHtml(t.id) + '</b> (' + escHtml(t.address || '') + ')</div>' +
        '</div>' +
        '<button onclick="document.getElementById(\'_extra_expense_modal\').remove()" style="background:none;border:none;font-size:1.4rem;cursor:pointer;color:var(--text-3);line-height:1">×</button>' +
      '</div>' +

      '<div style="overflow-y:auto;flex:1;padding-right:4px">' +
        // 1. Категория
        '<div style="margin-bottom:12px">' +
          '<label style="display:block;font-size:.78rem;font-weight:700;color:var(--text);margin-bottom:6px">1. Категория затрат</label>' +
          '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">' +
            '<label id="cat_dop_label" style="display:flex;align-items:center;gap:6px;background:#ffedd5;padding:8px 12px;border-radius:8px;border:1.5px solid #ea580c;cursor:pointer;font-size:.82rem;font-weight:600;color:#9a3412">' +
              '<input type="radio" name="exp_category" value="dop" checked onchange="window._onExpCatChange(this.value)">' +
              '<span>🛠️ Статья 4: ДОПы (спецработы)</span>' +
            '</label>' +
            '<label id="cat_transport_label" style="display:flex;align-items:center;gap:6px;background:#f0f9ff;padding:8px 12px;border-radius:8px;border:1.5px solid #0284c7;cursor:pointer;font-size:.82rem;font-weight:600;color:#0369a1">' +
              '<input type="radio" name="exp_category" value="transport" onchange="window._onExpCatChange(this.value)">' +
              '<span>🚚 Статья 5: ТК / Транспорт</span>' +
            '</label>' +
          '</div>' +
        '</div>' +

        // Быстрые шаблоны
        '<div style="margin-bottom:12px">' +
          '<label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-3);margin-bottom:4px">Частые шаблоны расходов (клик для автозаполнения):</label>' +
          '<div style="display:flex;flex-wrap:wrap;gap:6px">' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Алмазное бурение перекрытий\', 22000, \'dop\', \'through_contractor\')">💎 Алмазное бурение (22 000 ₽)</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Аренда автовышки 18м\', 15000, \'dop\', \'direct_third_party\')">🚜 Автовышка (15 000 ₽)</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Проживание бригады в гостинице\', 6000, \'dop\', \'through_contractor\')">🏨 Проживание бригады</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Доставка ТК Деловые Линии\', 4500, \'transport\', \'direct_third_party\')">📦 ТК Деловые Линии</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Доставка ТК ПЭК\', 3800, \'transport\', \'direct_third_party\')">📦 ТК ПЭК</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Выезд бригады / Километраж (ГСМ)\', 3000, \'transport\', \'through_contractor\')">⛽ Выезд бригады / ГСМ</button>' +
            '<button type="button" class="btn btn-sm btn-ghost" style="font-size:.73rem;padding:3px 8px;border:1px solid var(--border)" onclick="window._fillExpPreset(\'Спецтехника / Манипулятор\', 12000, \'dop\', \'direct_third_party\')">🏗️ Манипулятор</button>' +
          '</div>' +
        '</div>' +

        // Поля формы
        '<div style="display:grid;grid-template-columns:1.3fr 0.9fr;gap:10px;margin-bottom:10px">' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Наименование расхода *</label>' +
            '<input type="text" id="exp_title_input" placeholder="например, Алмазное бурение перекрытий" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
          '</div>' +
          '<div>' +
            '<label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Сумма затрат (₽) *</label>' +
            '<input type="number" id="exp_amount_input" placeholder="0" min="0" step="100" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem;font-weight:700">' +
          '</div>' +
        '</div>' +

        // Разделение получателя / плательщика
        '<div style="margin-bottom:10px">' +
          '<label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Способ оплаты и получатель *</label>' +
          '<select id="exp_payer_mode_select" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.84rem;font-weight:600">' +
            '<option value="through_contractor">👷 В смету подрядчику (компенсация в Заказ-наряде и к выплате монтажнику)</option>' +
            '<option value="direct_third_party">🏢 Напрямую 3-му лицу / ТК (прямой расход Генподрядчика, монтажнику не идет)</option>' +
          '</select>' +
          '<div style="font-size:.72rem;color:var(--text-3);margin-top:3px" id="exp_payer_hint">' +
            '💡 «В смету подрядчику» увеличит Заказ-наряд монтажника и сумму к выплате. «Напрямую 3-му лицу» учитывается в затратах объекта, но не начисляется монтажнику.' +
          '</div>' +
        '</div>' +

        '<div>' +
          '<label style="display:block;font-size:.75rem;font-weight:700;color:var(--text-2);margin-bottom:4px">Примечание / № накладной / трек-номер ТК</label>' +
          '<input type="text" id="exp_comment_input" placeholder="например, Накладная ТК № СПБ-08912 от 12.10" style="width:100%;padding:7px 10px;border:1.5px solid var(--border);border-radius:6px;font-size:.85rem">' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:1rem;border-top:1px solid var(--border);padding-top:12px">' +
        '<button type="button" class="btn btn-sm btn-ghost" onclick="document.getElementById(\'_extra_expense_modal\').remove()">Отмена</button>' +
        '<button type="button" class="btn btn-sm btn-primary" onclick="window._saveExtraExpense(\'' + taskId + '\')">💾 Добавить в смету объекта</button>' +
      '</div>' +
    '</div>';

  document.body.appendChild(modal);
  var inp = document.getElementById('exp_title_input');
  if (inp) inp.focus();
};

window._onExpCatChange = function(cat) {
  var dopLbl = document.getElementById('cat_dop_label');
  var transLbl = document.getElementById('cat_transport_label');
  if (cat === 'dop') {
    if (dopLbl) dopLbl.style.borderColor = '#ea580c';
    if (transLbl) transLbl.style.borderColor = 'transparent';
  } else {
    if (dopLbl) dopLbl.style.borderColor = 'transparent';
    if (transLbl) transLbl.style.borderColor = '#0284c7';
  }
};

window._fillExpPreset = function(title, amount, cat, payerMode) {
  var titleInp = document.getElementById('exp_title_input');
  var amtInp = document.getElementById('exp_amount_input');
  var payerSel = document.getElementById('exp_payer_mode_select');
  if (titleInp) titleInp.value = title;
  if (amtInp && amount > 0) amtInp.value = amount;
  if (payerSel && payerMode) payerSel.value = payerMode;
  var radios = document.getElementsByName('exp_category');
  for (var i = 0; i < radios.length; i++) {
    if (radios[i].value === cat) radios[i].checked = true;
  }
  window._onExpCatChange(cat);
};

window._saveExtraExpense = function(taskId) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t) return;

  var title = (document.getElementById('exp_title_input').value || '').trim();
  var amt = parseFloat(document.getElementById('exp_amount_input').value) || 0;
  if (!title) { alert('Укажите наименование расхода'); return; }
  if (amt <= 0) { alert('Укажите корректную сумму расхода'); return; }

  var radios = document.getElementsByName('exp_category');
  var cat = 'dop';
  for (var i = 0; i < radios.length; i++) {
    if (radios[i].checked) { cat = radios[i].value; break; }
  }

  var payerMode = document.getElementById('exp_payer_mode_select').value || 'through_contractor';
  var comment = (document.getElementById('exp_comment_input').value || '').trim();

  if (!t.rawData) t.rawData = {};
  if (!Array.isArray(t.rawData.extraExpensesList)) t.rawData.extraExpensesList = [];

  var newExp = {
    id: 'exp_' + Date.now() + '_' + Math.random().toString(36).substr(2, 4),
    category: cat,
    title: title,
    amount: amt,
    payer_mode: payerMode,
    date: new Date().toLocaleDateString('ru-RU'),
    comment: comment
  };

  t.rawData.extraExpensesList.push(newExp);

  // Пересчет субподрядных допрасходов и транспорта
  var subExp = t.rawData.extraExpensesList.filter(function(x){ return x.payer_mode === 'through_contractor'; });
  var subDops = subExp.filter(function(x){ return x.category === 'dop'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);
  var subTransport = subExp.filter(function(x){ return x.category === 'transport'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);

  t.rawData.subExtras = subDops;
  t.rawData.subDist = subTransport;

  // Общие суммы по категориям
  var totalDops = t.rawData.extraExpensesList.filter(function(x){ return x.category === 'dop'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);
  var totalTransport = t.rawData.extraExpensesList.filter(function(x){ return x.category === 'transport'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);

  t.extras = totalDops;
  t.distanceKm = totalTransport;

  var modal = document.getElementById('_extra_expense_modal');
  if (modal) modal.remove();

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rawData: t.rawData,
      extras: t.extras,
      distanceKm: t.distanceKm
    })
  }).then(function(){
    if (typeof showToast === 'function') showToast('✅ Сопутствующий расход зафиксирован', 'success');
  }).catch(function(e){
    console.error('Error saving extra expense:', e);
    if (typeof showToast === 'function') showToast('⚠️ Ошибка сохранения: ' + e.message, 'error');
  });

  renderApp();
};

window._removeExtraExpense = async function(taskId, idx) {
  var t = (S.tasks || []).find(function(x){ return String(x.id) === String(taskId); });
  if (!t || !t.rawData || !Array.isArray(t.rawData.extraExpensesList)) return;

  var exp = t.rawData.extraExpensesList[idx];
  var name = exp ? exp.title : 'расход';
  if (!await confirmAction('Удалить запись «' + name + '»?')) return;

  t.rawData.extraExpensesList.splice(idx, 1);

  // Пересчет
  var subExp = t.rawData.extraExpensesList.filter(function(x){ return x.payer_mode === 'through_contractor'; });
  var subDops = subExp.filter(function(x){ return x.category === 'dop'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);
  var subTransport = subExp.filter(function(x){ return x.category === 'transport'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);

  t.rawData.subExtras = subDops;
  t.rawData.subDist = subTransport;

  var totalDops = t.rawData.extraExpensesList.filter(function(x){ return x.category === 'dop'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);
  var totalTransport = t.rawData.extraExpensesList.filter(function(x){ return x.category === 'transport'; }).reduce(function(a, b){ return a + Number(b.amount); }, 0);

  t.extras = totalDops;
  t.distanceKm = totalTransport;

  api('/tasks/' + encodeURIComponent(taskId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      rawData: t.rawData,
      extras: t.extras,
      distanceKm: t.distanceKm
    })
  }).then(function(){
    if (typeof showToast === 'function') showToast('🗑️ Расход удален', 'info');
  }).catch(function(e){
    console.error('Error removing extra expense:', e);
    if (typeof showToast === 'function') showToast('⚠️ Ошибка удаления: ' + e.message, 'error');
  });

  renderApp();
};

// ─── ВСТРОЕННЫЙ ЧАТ ЗАЯВКИ (ТАБ + ВЫДВИЖНАЯ ШТОРКА) ──────────────────────────

window._syncMobCardCarouselDots = function(carouselEl) {
  var dotsBox = document.getElementById('mobCardCarouselDots');
  if (!carouselEl || !dotsBox) return;
  var slides = carouselEl.querySelectorAll('.mob-card-slide');
  var dots = dotsBox.querySelectorAll('.mob-card-dot');
  if (!slides.length || !dots.length) return;
  var bestIdx = 0;
  var bestDist = Infinity;
  var baseLeft = carouselEl.scrollLeft;
  for (var i = 0; i < slides.length; i++) {
    var d = Math.abs((slides[i].offsetLeft - carouselEl.offsetLeft) - baseLeft);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  for (var j = 0; j < dots.length; j++) {
    dots[j].classList.toggle('active', j === bestIdx);
  }
  var tabsBar = document.getElementById('mobMainCarouselTabs');
  if (tabsBar) {
    var tabBtns = tabsBar.querySelectorAll('.mob-sec-tab');
    for (var k = 0; k < tabBtns.length; k++) {
      var isAct = k === bestIdx;
      tabBtns[k].classList.toggle('active', isAct);
      if (isAct) {
        try { tabBtns[k].scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
      }
    }
  }
};

window._scrollMobCardCarousel = function(idx) {
  var carousel = document.querySelector('.mob-card-carousel');
  if (!carousel) return;
  var slides = carousel.querySelectorAll('.mob-card-slide');
  var slide = slides[idx];
  if (!slide) return;
  carousel.scrollTo({ left: Math.max(0, slide.offsetLeft - carousel.offsetLeft), behavior: 'smooth' });
  window._syncMobCardCarouselDots(carousel);
};

function applyMobSlideMotion(els, direction) {
  if (!document.body.classList.contains('mobile-layout-active') || !direction) return;
  var animCls = direction === 'prev' ? 'mob-slide-enter-left' : 'mob-slide-enter-right';
  els.forEach(function(el) {
    if (!el || getComputedStyle(el).display === 'none') return;
    el.classList.remove('mob-slide-enter-left', 'mob-slide-enter-right');
    void el.offsetWidth;
    el.classList.add(animCls);
    setTimeout(function() { el.classList.remove(animCls); }, 240);
  });
}

window.setMobileSmrSlide = function(slideKey, opts) {
  var pane = document.getElementById('cardTabPane-items');
  var bar = document.getElementById('mobSmrSecTabs');
  if (!pane || !bar) return false;
  var btns = Array.prototype.slice.call(bar.querySelectorAll('.mob-sec-tab[data-smr-tab]'));
  var targetBtn = btns.find(function(b) { return b.getAttribute('data-smr-tab') === slideKey; });
  if (!targetBtn) return false;

  S._mobSmrSlide = slideKey;
  pane.setAttribute('data-active-smr-slide', slideKey);
  btns.forEach(function(b) {
    var active = b === targetBtn;
    b.classList.toggle('active', active);
    if (active) {
      try { b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
    }
  });

  if (document.body.classList.contains('mobile-layout-active')) {
    if (slideKey === 'items') {
      var ib = document.getElementById('itemsBlock');
      if (ib) ib.classList.remove('card-section-collapsed');
    } else if (slideKey === 'shipments') {
      var sb = document.getElementById('shipmentsBlock');
      if (sb) sb.classList.remove('card-section-collapsed');
    }
  }

  var dir = opts && opts.direction ? opts.direction : null;
  if (dir) {
    var animTargets = [];
    if (slideKey === 'spec' || slideKey === 'order' || slideKey === 'tp') {
      animTargets = Array.prototype.slice.call(pane.querySelectorAll('[data-smr-part="' + slideKey + '"]'));
    } else {
      var slideEl = pane.querySelector('[data-smr-slide="' + slideKey + '"]');
      if (slideEl) animTargets = [slideEl];
    }
    applyMobSlideMotion(animTargets, dir);
  }

  if (opts && opts.fromSwipe && document.body.classList.contains('mobile-layout-active')) {
    var mainEl = document.querySelector('main.main');
    if (mainEl && bar.getBoundingClientRect) {
      var barTopRel = bar.getBoundingClientRect().top;
      if (barTopRel < 52) {
        mainEl.scrollTo({ top: Math.max(0, mainEl.scrollTop + barTopRel - 60), behavior: 'smooth' });
      }
    }
  }
  return true;
};

window.syncMobileSmrSlideUI = function() {
  var pane = document.getElementById('cardTabPane-items');
  var bar = document.getElementById('mobSmrSecTabs');
  if (!pane || !bar) return;
  var curKey = S._mobSmrSlide || pane.getAttribute('data-active-smr-slide') || '';
  var btns = Array.prototype.slice.call(bar.querySelectorAll('.mob-sec-tab[data-smr-tab]'));
  if (!btns.length) return;
  if (!btns.some(function(b) { return b.getAttribute('data-smr-tab') === curKey; })) {
    curKey = btns[0].getAttribute('data-smr-tab');
    S._mobSmrSlide = curKey;
  }
  pane.setAttribute('data-active-smr-slide', curKey);
  btns.forEach(function(b) {
    b.classList.toggle('active', b.getAttribute('data-smr-tab') === curKey);
  });
  if (document.body.classList.contains('mobile-layout-active')) {
    if (curKey === 'items') {
      var ib = document.getElementById('itemsBlock');
      if (ib) ib.classList.remove('card-section-collapsed');
    } else if (curKey === 'shipments') {
      var sb = document.getElementById('shipmentsBlock');
      if (sb) sb.classList.remove('card-section-collapsed');
    }
  }
};

window.setMobileFinanceSlide = function(slideKey, opts) {
  var pane = document.getElementById('cardTabPane-finance');
  var bar = document.getElementById('mobFinSecTabs');
  if (!pane || !bar) return false;
  var btns = Array.prototype.slice.call(bar.querySelectorAll('.mob-sec-tab[data-fin-tab]'));
  var targetBtn = btns.find(function(b) { return b.getAttribute('data-fin-tab') === slideKey; });
  if (!targetBtn) return false;

  S._mobFinSlide = slideKey;
  pane.setAttribute('data-active-fin-slide', slideKey);
  btns.forEach(function(b) {
    var active = b === targetBtn;
    b.classList.toggle('active', active);
    if (active) {
      try { b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); } catch (e) {}
    }
  });

  var dir = opts && opts.direction ? opts.direction : null;
  if (dir) {
    var slideEl = pane.querySelector('[data-fin-slide="' + slideKey + '"]');
    if (slideEl) applyMobSlideMotion([slideEl], dir);
  }

  if (opts && opts.fromSwipe && document.body.classList.contains('mobile-layout-active')) {
    var mainEl = document.querySelector('main.main');
    if (mainEl && bar.getBoundingClientRect) {
      var barTopRel = bar.getBoundingClientRect().top;
      if (barTopRel < 52) {
        mainEl.scrollTo({ top: Math.max(0, mainEl.scrollTop + barTopRel - 60), behavior: 'smooth' });
      }
    }
  }
  return true;
};

window.renderOkdeskChatAttachments = function(attachments) {
  if (!Array.isArray(attachments) || !attachments.length) return '';
  var imgs = [];
  var files = [];
  attachments.forEach(function(att) {
    if (!att) return;
    var isImg = att.type && String(att.type).indexOf('image/') === 0;
    if (!isImg && att.url) {
      var low = String(att.url).toLowerCase();
      if (low.match(/\.(png|jpe?g|gif|webp|bmp|svg)(\?|#|$)/)) isImg = true;
    }
    if (isImg) imgs.push(att);
    else files.push(att);
  });

  var out = '<div class="chat-att-wrap">';
  if (imgs.length >= 2) {
    out += '<div class="chat-photo-grid">' +
      imgs.map(function(img) {
        return '<a href="' + escHtml(img.url) + '" target="_blank" rel="noopener" class="chat-photo-cell">' +
          '<img src="' + escHtml(img.url) + '" alt="' + escHtml(img.name || 'Фото') + '">' +
        '</a>';
      }).join('') +
    '</div>';
  } else if (imgs.length === 1) {
    out += '<a href="' + escHtml(imgs[0].url) + '" target="_blank" rel="noopener" class="chat-single-photo">' +
      '<img src="' + escHtml(imgs[0].url) + '" alt="' + escHtml(imgs[0].name || 'Изображение') + '">' +
    '</a>';
  }

  if (files.length) {
    out += '<div class="chat-file-list">' +
      files.map(function(att) {
        var name = String(att.name || 'Вложение');
        var extMatch = name.match(/\.([a-z0-9]{1,6})$/i);
        var ext = extMatch ? extMatch[1].toUpperCase() : 'ФАЙЛ';
        var tone = 'is-slate';
        if (ext === 'PDF') tone = 'is-red';
        else if (['XLSX', 'XLS', 'CSV'].includes(ext)) tone = 'is-green';
        else if (['DOC', 'DOCX'].includes(ext)) tone = 'is-blue';
        else if (['ZIP', 'RAR', '7Z'].includes(ext)) tone = 'is-orange';
        var metaText = ext + (att.size ? (' · ' + (att.size > 1048576 ? (att.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(att.size / 1024)) + ' KB')) : ' · Файл');
        return '<a href="' + escHtml(att.url) + '" target="_blank" download="' + escHtml(name) + '" class="chat-file-card">' +
          '<span class="chat-file-ic ' + tone + '">' + ICONS.fileText + '</span>' +
          '<span class="chat-file-info">' +
            '<span class="chat-file-name">' + escHtml(name) + '</span>' +
            '<span class="chat-file-meta">' + escHtml(metaText) + '</span>' +
          '</span>' +
          '<span class="chat-file-dl">' + ICONS.download + '</span>' +
        '</a>';
      }).join('') +
    '</div>';
  }
  out += '</div>';
  return out;
};

window.toggleTaskChatFilesFilter = function(taskId) {
  S._taskChatOnlyFiles = !S._taskChatOnlyFiles;
  document.querySelectorAll('[data-task-chat-files-btn]').forEach(function(btn) {
    btn.classList.toggle('is-active', !!S._taskChatOnlyFiles);
  });
  renderTaskChatMessages(taskId || S.cardId);
};

function renderTaskChatComponent(taskId, isDrawer) {
  var id = escHtml(String(taskId));
  var source = isDrawer ? 'drawer' : 'tab';
  var title = isDrawer ? ('Чат заявки #' + id) : ('Комментарии и чат #' + id);

  var topBar = isDrawer
    ? '<div class="task-chat-header">' +
        '<div style="display:flex;align-items:center;gap:8px;min-width:0">' +
          '<span style="font-size:1.15rem">💬</span>' +
          '<div style="min-width:0">' +
            '<div style="font-weight:700;font-size:.88rem;color:var(--text)">' + title + '</div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Онлайн чат участников</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px">' +
          '<button type="button" class="btn btn-xs btn-ghost mob-chat-call-btn" onclick="if(window.openTaskCallSheet)window.openTaskCallSheet(\'' + id + '\')" title="Позвонить участнику или контакту заявки">📞</button>' +
          '<button type="button" class="btn btn-xs btn-ghost chat-members-btn" onclick="openChatMembersModal(null, \'' + id + '\')" title="Управление участниками" style="font-size:.74rem">👥 Участники</button>' +
          '<button type="button" class="btn btn-xs btn-ghost" onclick="setCardTab(\'chat\');toggleTaskChatDrawer(null,false)" title="Развернуть во всю вкладку" style="font-size:.74rem">Вкладка ↗</button>' +
          '<button type="button" class="btn btn-xs btn-ghost" onclick="toggleTaskChatDrawer(null,false)" title="Закрыть шторку" style="font-size:1rem;line-height:1;padding:2px 7px">✕</button>' +
        '</div>' +
      '</div>'
    : '<div class="task-chat-header">' +
        '<div style="display:flex;align-items:center;gap:8px;min-width:0">' +
          '<span class="mob-hide-on-mobile" style="font-size:1.15rem">💬</span>' +
          '<div style="min-width:0">' +
            '<div style="font-weight:700;font-size:.92rem;color:var(--text)">' + title + '</div>' +
            '<div style="font-size:.72rem;color:var(--text-3)">Обсуждение и файлы по объекту</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:6px;flex-shrink:0">' +
          '<button type="button" class="btn btn-xs btn-ghost mob-chat-call-btn" onclick="if(window.openTaskCallSheet)window.openTaskCallSheet(\'' + id + '\')" title="Позвонить участнику или контакту заявки">📞</button>' +
          '<button type="button" class="btn btn-xs btn-ghost mob-chat-files-btn' + (S._taskChatOnlyFiles ? ' is-active' : '') + '" data-task-chat-files-btn="1" onclick="window.toggleTaskChatFilesFilter(\'' + id + '\')" title="Показать только вложения">Файлы</button>' +
          '<button type="button" class="btn btn-xs btn-ghost chat-members-btn" onclick="openChatMembersModal(null, \'' + id + '\')" title="Управление участниками" style="font-size:.74rem">👥</button>' +
          '<button type="button" class="btn btn-xs btn-ghost mob-hide-on-mobile" onclick="toggleTaskChatDrawer(\'' + id + '\',true)" title="Открыть в боковой шторке" style="font-size:.76rem">Открыть сбоку ◨</button>' +
        '</div>' +
      '</div>';

  return '<div class="task-chat-container">' +
    topBar +
    '<div id="taskChatMessages_' + source + '" class="task-chat-messages">' +
      '<div style="text-align:center;color:var(--text-3);margin:auto;padding:2rem 1rem">' +
        '<div style="font-size:1.8rem;margin-bottom:6px">💬</div>' +
        '<div>Загрузка сообщений...</div>' +
      '</div>' +
    '</div>' +
    '<div id="taskChatPendingAttachments_' + source + '" class="task-chat-pending-bar" style="display:none"></div>' +
    '<div class="task-chat-input-bar">' +
      '<button type="button" class="btn btn-sm btn-ghost mob-chat-attach-btn" onclick="triggerTaskChatUpload(\'' + source + '\')" title="Прикрепить файл или фото">+</button>' +
      '<input type="file" id="taskChatFileInput_' + source + '" multiple style="display:none" onchange="handleTaskChatFileUpload(event, \'' + id + '\', \'' + source + '\')">' +
      '<input type="text" id="taskChatInput_' + source + '" class="input mob-chat-input" placeholder="Комментарий..." onkeydown="if(event.key===\'Enter\') sendTaskChatMessage(\'' + id + '\', \'' + source + '\')">' +
      '<button type="button" class="btn btn-sm btn-primary mob-chat-send-btn" onclick="sendTaskChatMessage(\'' + id + '\', \'' + source + '\')" title="Отправить">' + ICONS.chat + '<span class="mob-chat-send-label">Отправить</span></button>' +
    '</div>' +
  '</div>';
}
window.renderTaskChatComponent = renderTaskChatComponent;

function renderTaskChatMessages(taskId) {
  var allMsgs = S.taskChatMessages || [];
  var parseAtts = function(m) {
    if (!m || !m.attachments) return [];
    if (Array.isArray(m.attachments)) return m.attachments;
    if (typeof m.attachments === 'string') {
      try { var p = JSON.parse(m.attachments); return Array.isArray(p) ? p : []; } catch(e){ return []; }
    }
    return [];
  };
  var msgs = S._taskChatOnlyFiles ? allMsgs.filter(function(m) { return parseAtts(m).length > 0; }) : allMsgs;
  var currentUserId = S.user ? S.user.id : null;
  var currentUsername = S.user ? S.user.username : null;

  var html = '';
  if (!msgs.length) {
    html = S._taskChatOnlyFiles
      ? '<div style="text-align:center;color:var(--text-3);margin:auto;padding:2rem 1rem"><div style="font-size:1.8rem;margin-bottom:6px">📎</div><div style="font-weight:600;color:var(--text-2);margin-bottom:4px">Файлов в этом чате пока нет</div></div>'
      : '<div style="text-align:center;color:var(--text-3);margin:auto;padding:2rem 1rem">' +
          '<div style="font-size:2rem;margin-bottom:8px">💬</div>' +
          '<div style="font-weight:600;color:var(--text-2);margin-bottom:4px">В этой заявке пока нет сообщений</div>' +
          '<div style="font-size:.78rem">Задайте вопрос коллегам, согласуйте материалы или прикрепите фото с объекта!</div>' +
        '</div>';
  } else {
    html = msgs.map(function(m) {
      var isMe = (m.sender_id === currentUserId) || (currentUsername && m.username === currentUsername);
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

      var avatarHtml = '';
      if (m.avatar_url) {
        avatarHtml = '<img src="' + escHtml(m.avatar_url) + '" style="width:28px;height:28px;border-radius:50%;object-fit:cover;border:1px solid var(--border);flex-shrink:0" alt="' + senderName + '">';
      } else {
        var initial = (m.full_name ? m.full_name.charAt(0) : (m.username ? m.username.charAt(0) : '?')).toUpperCase();
        var bgCol = isMe ? 'var(--orange)' : 'var(--blue)';
        avatarHtml = '<div style="width:28px;height:28px;border-radius:50%;background:' + bgCol + ';color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:.75rem;flex-shrink:0">' + escHtml(initial) + '</div>';
      }

      var attachments = parseAtts(m);
      var attHtml = window.renderOkdeskChatAttachments ? window.renderOkdeskChatAttachments(attachments) : '';
      var textHtml = m.message_text ? ('<div style="white-space:pre-wrap">' + escHtml(m.message_text) + '</div>') : '';

      return '<div class="task-chat-msg-row ' + (isMe ? 'mine' : 'theirs') + '">' +
        avatarHtml +
        '<div class="task-chat-bubble ' + (isMe ? 'mine' : 'theirs') + '">' +
          '<div style="display:flex;align-items:center;gap:6px;margin-bottom:3px;flex-wrap:wrap">' +
            '<span style="font-weight:700;font-size:.74rem;color:' + (isMe ? 'var(--orange-dark)' : 'var(--blue)') + '">' + (isMe ? 'Вы' : senderName) + '</span>' +
            roleBadge +
          '</div>' +
          textHtml +
          attHtml +
          '<div style="font-size:.64rem;color:var(--text-3);text-align:right;margin-top:4px">' + time + '</div>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  var elTab = document.getElementById('taskChatMessages_tab');
  if (elTab) elTab.innerHTML = html;
  var elDrawer = document.getElementById('taskChatMessages_drawer');
  if (elDrawer) elDrawer.innerHTML = html;
}
window.renderTaskChatMessages = renderTaskChatMessages;

function renderTaskChatPendingAttachments(target) {
  var sources = target ? [target] : ['tab', 'drawer'];
  var pending = S.taskChatPendingAttachments || [];

  sources.forEach(function(src) {
    var bar = document.getElementById('taskChatPendingAttachments_' + src);
    if (!bar) return;
    if (!pending.length) {
      bar.innerHTML = '';
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'flex';
    bar.innerHTML = pending.map(function(att, idx) {
      return '<div class="task-chat-pending-item">' +
        '<span>📎 ' + escHtml(att.name || 'Файл') + '</span>' +
        '<button type="button" onclick="removeTaskChatPendingAttachment(' + idx + ')" style="background:none;border:none;cursor:pointer;color:var(--red);font-weight:bold;padding:0 3px">✕</button>' +
      '</div>';
    }).join('');
  });
}
window.renderTaskChatPendingAttachments = renderTaskChatPendingAttachments;

function loadTaskChat(taskId) {
  if (!taskId) return;
  if (S.taskChatRoom && String(S.taskChatRoom.task_id) === String(taskId)) {
    renderTaskChatMessages(taskId);
    scrollTaskChatToBottom();
  }
  S.taskChatLoading = true;
  api('/chats/task/' + encodeURIComponent(taskId))
    .then(function(res) {
      S.taskChatLoading = false;
      if (!res || !res.room) return;
      var incomingMsgs = Array.isArray(res.messages) ? res.messages.slice() : [];
      if ((!S.isOnline || S.outboxCount > 0) && Array.isArray(S.taskChatMessages)) {
        S.taskChatMessages.forEach(function(pm) {
          if (pm && pm._offlinePending && String(pm.room_id) === String(res.room.id)) {
            if (!incomingMsgs.some(function(im) { return im.id === pm.id; })) {
              incomingMsgs.push(pm);
            }
          }
        });
      }
      S.taskChatRoom = res.room;
      S.taskChatMessages = incomingMsgs;
      S.taskChatMembers = res.members || [];

      if (S.socket && res.room.id) {
        S.socket.emit('join-room', res.room.id);
      }

      var count = (res.members || []).length;
      var btns = document.querySelectorAll('.chat-members-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].innerHTML = '👥 Участники (' + count + ')';
      }

      renderTaskChatMessages(taskId);
      scrollTaskChatToBottom();
    })
    .catch(function(err) {
      S.taskChatLoading = false;
      console.error('Ошибка загрузки чата заявки:', err);
    });
}
window.loadTaskChat = loadTaskChat;

function toggleTaskChatDrawer(taskId, forceState) {
  var id = taskId || S.cardId;
  if (forceState !== undefined) {
    S.taskChatDrawerOpen = !!forceState;
  } else {
    S.taskChatDrawerOpen = !S.taskChatDrawerOpen;
  }

  var drawer = document.getElementById('taskChatDrawer');
  if (drawer) {
    if (S.taskChatDrawerOpen) {
      drawer.classList.add('open');
      if (id) loadTaskChat(id);
    } else {
      drawer.classList.remove('open');
    }
  } else if (S.taskChatDrawerOpen && id) {
    renderApp();
    loadTaskChat(id);
  }
}
window.toggleTaskChatDrawer = toggleTaskChatDrawer;

function sendTaskChatMessage(taskId, source) {
  var id = taskId || S.cardId;
  var inputId = 'taskChatInput_' + (source || 'tab');
  var input = document.getElementById(inputId);
  var otherInputId = 'taskChatInput_' + (source === 'tab' ? 'drawer' : 'tab');
  var otherInput = document.getElementById(otherInputId);

  var text = (input ? input.value : '').trim();
  var pendingAttachments = (S.taskChatPendingAttachments || []).slice();

  if (!text && !pendingAttachments.length) return;
  if (!S.taskChatRoom || !S.taskChatRoom.id) {
    loadTaskChat(id);
    return;
  }

  var currentUserId = S.user ? (S.user.id || S.user.username) : null;
  var payload = {
    roomId: S.taskChatRoom.id,
    senderId: currentUserId,
    text: text,
    attachments: pendingAttachments
  };

  if (input) input.value = '';
  if (otherInput) otherInput.value = '';
  S.taskChatPendingAttachments = [];
  renderTaskChatPendingAttachments('tab');
  renderTaskChatPendingAttachments('drawer');

  if (S.isOnline !== false && S.socket && S.socket.connected) {
    S.socket.emit('send-message', payload);
  } else {
    api('/chats/' + encodeURIComponent(S.taskChatRoom.id) + '/messages', {
      method: 'POST',
      body: JSON.stringify({ text: text, attachments: pendingAttachments })
    }).then(function(msg) {
      if (msg && !msg.offline && msg.id) {
        S.taskChatMessages = S.taskChatMessages || [];
        if (!S.taskChatMessages.some(function(m){ return m.id === msg.id; })) {
          S.taskChatMessages.push(msg);
          renderTaskChatMessages(id);
          scrollTaskChatToBottom();
        }
      }
    }).catch(function(e) {
      alert('Ошибка отправки: ' + e.message);
    });
  }
}
window.sendTaskChatMessage = sendTaskChatMessage;

function triggerTaskChatUpload(source) {
  var fi = document.getElementById('taskChatFileInput_' + source);
  if (fi) fi.click();
}
window.triggerTaskChatUpload = triggerTaskChatUpload;

function handleTaskChatFileUpload(event, taskId, source) {
  var rawFiles = event.target.files ? Array.prototype.slice.call(event.target.files) : [];
  if (!rawFiles.length) return;
  if (!S.taskChatRoom || !S.taskChatRoom.id) {
    alert('Чат еще загружается, попробуйте через секунду');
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
    return fetch('/api/chats/' + encodeURIComponent(S.taskChatRoom.id) + '/upload', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + (S.token || '')
      },
      body: formData
    }).then(function(r) {
      if (!r.ok) {
        return r.json().catch(function() { return { error: 'Ошибка сервера при загрузке: ' + r.status }; }).then(function(err) {
          throw new Error((err && err.error) ? err.error : ('Ошибка сервера при загрузке: ' + r.status));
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

    S.taskChatPendingAttachments = S.taskChatPendingAttachments || [];
    var items = (res && Array.isArray(res.files) && res.files.length) ? res.files : [res];
    items.forEach(function(item, idx) {
      if (!item || !item.url) return;
      var fallbackFile = files[idx] || files[0];
      S.taskChatPendingAttachments.push({
        url: item.url,
        name: item.name || (fallbackFile ? fallbackFile.name : 'Файл'),
        size: item.size || (fallbackFile ? fallbackFile.size : 0),
        type: item.type || (fallbackFile ? fallbackFile.type : '')
      });
    });

    renderTaskChatPendingAttachments('tab');
    renderTaskChatPendingAttachments('drawer');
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
window.handleTaskChatFileUpload = handleTaskChatFileUpload;

function removeTaskChatPendingAttachment(idx) {
  if (!S.taskChatPendingAttachments) return;
  S.taskChatPendingAttachments.splice(idx, 1);
  renderTaskChatPendingAttachments('tab');
  renderTaskChatPendingAttachments('drawer');
}
window.removeTaskChatPendingAttachment = removeTaskChatPendingAttachment;

function scrollTaskChatToBottom() {
  setTimeout(function() {
    var bTab = document.getElementById('taskChatMessages_tab');
    if (bTab) bTab.scrollTop = bTab.scrollHeight;
    var bDrawer = document.getElementById('taskChatMessages_drawer');
    if (bDrawer) bDrawer.scrollTop = bDrawer.scrollHeight;
  }, 40);
}
window.scrollTaskChatToBottom = scrollTaskChatToBottom;

function refreshCardHistory(taskId) {
  if (!taskId) taskId = S.cardId;
  if (!taskId) return;
  var cont = document.getElementById('cardHistoryContainer');
  if (cont && !cont.querySelector('.hist-item')) {
    cont.innerHTML = '<div class="t3" style="padding:.5rem 0">Загрузка актуальной истории...</div>';
  }

  api('/tasks/' + encodeURIComponent(taskId)).then(function(freshTask) {
    if (freshTask && !freshTask.error) {
      if (!Array.isArray(S.tasks)) S.tasks = [];
      var idx = S.tasks.findIndex(function(x) { return String(x.id) === String(taskId); });
      if (idx !== -1) {
        S.tasks[idx] = freshTask;
      } else {
        S.tasks.push(freshTask);
      }
      var t = freshTask;
      var hist = (t.history || t._history || []).slice().reverse();
      var html = hist.length ? hist.map(function(h){
        var authorHtml = h.author ? ' <span class="badge b-gray" style="font-size:10px;padding:1px 5px;margin-left:5px">' + h.author + '</span>' : '';
        return '<div class="hist-item" style="padding:6px 0;border-bottom:1px solid var(--border)">' + (h.date || '—') + authorHtml + '<br><span class="t3">' + (h.field || 'Поле') + ':</span> <span style="text-decoration:line-through;color:var(--red);opacity:0.8">' + (h.old || '—') + '</span> &rarr; <b style="color:var(--text)">' + (h.new || '—') + '</b></div>';
      }).join('') : '<div class="t3" style="font-size:.78rem;padding:.5rem 0">Изменений не было</div>';

      var c = document.getElementById('cardHistoryContainer');
      if (c) c.innerHTML = html;
    }
  }).catch(function(err) {
    console.error('Error refreshing history:', err);
  });
}
window.refreshCardHistory = refreshCardHistory;

// Фоновая синхронизация карточки для совместной работы (Collaborative live-sync)
if (window._cardSyncInterval) clearInterval(window._cardSyncInterval);
window._cardSyncInterval = setInterval(function() {
  if (S.page !== 'card' || !S.cardId) return;
  // Если пользователь прямо сейчас редактирует форму, открыта модалка или инпут в фокусе — не сбивать состояние
  if (S.cardDraft && Object.keys(S.cardDraft).length > 0) return;
  if (document.querySelector('.modal-overlay, .modal-backdrop, [id*="modal"], .swal2-container, #excel_import_modal')) return;
  if (window._isImportingExcel || window._isUploadingFile) return;
  var activeTag = (document.activeElement && document.activeElement.tagName) ? document.activeElement.tagName.toLowerCase() : '';
  if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') return;

  var curTask = (S.tasks || []).find(function(x) { return String(x.id) === String(S.cardId); });
  var curVersion = curTask ? (curTask.version || 0) : 0;

  api('/tasks/' + encodeURIComponent(S.cardId)).then(function(fresh) {
    if (fresh && !fresh.error && curTask) {
      var histOld = JSON.stringify(curTask.history || curTask._history || []);
      var histNew = JSON.stringify(fresh.history || fresh._history || []);
      if ((fresh.version || 0) > curVersion || histOld !== histNew) {
        var idx = S.tasks.findIndex(function(x) { return String(x.id) === String(S.cardId); });
        if (idx !== -1) S.tasks[idx] = fresh;
        var actTag = (document.activeElement && document.activeElement.tagName) ? document.activeElement.tagName.toLowerCase() : '';
        var isFocusingInput = (actTag === 'input' || actTag === 'textarea' || actTag === 'select');
        var hasModal = document.querySelector('.modal-overlay, .modal-backdrop, [id*="modal"], .swal2-container, #excel_import_modal');
        if (S.page === 'card' && String(S.cardId) === String(fresh.id) && !isFocusingInput && !hasModal && (!S.cardDraft || !Object.keys(S.cardDraft).length)) {
          renderApp();
          if (window.renderCardSmrCalculator) window.renderCardSmrCalculator(fresh.id);
          if (window.renderSmrChecklist) window.renderSmrChecklist(fresh.id);
        }
      }
    }
  }).catch(function() {});
}, 15000);

// Синхронизация при возврате вкладки браузера в активное состояние (Alt+Tab защита от сброса)
if (!window._cardFocusListenerAdded) {
  window._cardFocusListenerAdded = true;
  window.addEventListener('focus', function() {
    if (S.page === 'card' && S.cardId) {
      // Обновляем данные в памяти тихо, без вызова renderApp(), чтобы не стирать открытые модалки и ввод пользователя
      api('/tasks/' + encodeURIComponent(S.cardId)).then(function(fresh) {
        if (fresh && !fresh.error) {
          var idx = (S.tasks || []).findIndex(function(x) { return String(x.id) === String(S.cardId); });
          if (idx !== -1) S.tasks[idx] = fresh;
        }
      }).catch(function() {});
    }
  });
}



// ─── ИНТЕГРАЦИЯ КАРТОЧКИ ЗАЯВКИ С ИИ СТОКИ (ФОТОКОНТРОЛЬ) ───────────────────
window.runAiPhotoQcSingle = function(taskId, attachmentId) {
  var url = '/api/attachments/' + encodeURIComponent(attachmentId) + '/file';
  fetch(url, { headers: { 'Authorization': 'Bearer ' + S.token } })
    .then(function(r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.blob();
    })
    .then(function(blob) {
      var reader = new FileReader();
      reader.onload = function(e) {
        S.aiPendingImage = e.target.result;
        S.aiPendingImageName = 'Фото к заявке #' + taskId;
        S.aiCurrentScenario = 'qc';
        S.aiSelectedTaskId = taskId;
        go('aichat');
        setTimeout(function() {
          var input = document.getElementById('ai_text_input');
          if (input) input.value = 'Проверь качество монтажа по этому фото заявки #' + taskId + ' (маркировка, гофра, затяжка стяжек, отсутствие провисаний)';
          if (typeof renderAiImagePreview === 'function') renderAiImagePreview();
          if (typeof updateAiToolChipsUI === 'function') updateAiToolChipsUI();
        }, 120);
      };
      reader.readAsDataURL(blob);
    })
    .catch(function(err) {
      alert('Не удалось загрузить фото для ИИ: ' + err.message);
    });
};

window.runAiPhotoQcForTask = function(taskId) {
  S.aiSelectedTaskId = taskId;
  S.aiCurrentScenario = 'qc';
  go('aichat');
  setTimeout(function() {
    var input = document.getElementById('ai_text_input');
    if (input) input.value = 'Проверь фотоотчет монтажа по заявке #' + taskId;
    if (typeof updateAiToolChipsUI === 'function') updateAiToolChipsUI();
  }, 120);
};
