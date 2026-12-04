import xlsxPkg from 'xlsx';
import { pool as defaultPool } from '../config/db.js';
import { getTaskGroupInfo, isWorkTaskItem } from './helpers.js';

const XLSX = xlsxPkg.default || xlsxPkg;

function round2(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function fmtDateRu(d) {
  if (!d) return '';
  if (typeof d === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(d.trim())) return d.trim();
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return String(d).slice(0, 10);
  const dd = String(dt.getDate()).padStart(2, '0');
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const yy = dt.getFullYear();
  return `${dd}.${mm}.${yy}`;
}

function fmtMoneyComma(n) {
  const v = round2(n);
  return v.toFixed(2).replace('.', ',');
}

function morph(n, forms) {
  const nAbs = Math.abs(Math.floor(n)) % 100;
  const n1 = nAbs % 10;
  if (nAbs > 10 && nAbs < 20) return forms[2];
  if (n1 > 1 && n1 < 5) return forms[1];
  if (n1 === 1) return forms[0];
  return forms[2];
}

function triadToWords(num, female) {
  const onesM = ['', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  const onesF = ['', 'одна', 'две', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
  const teens = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
  const tens = ['', '', 'двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
  const hundreds = ['', 'сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];

  const h = Math.floor(num / 100);
  const t = Math.floor((num % 100) / 10);
  const o = num % 10;
  const parts = [];
  if (h) parts.push(hundreds[h]);
  if (t === 1) {
    parts.push(teens[o]);
  } else {
    if (t > 1) parts.push(tens[t]);
    if (o > 0) parts.push((female ? onesF : onesM)[o]);
  }
  return parts.join(' ');
}

export function amountToWordsRu(amount) {
  const totalKopecks = Math.max(0, Math.round((Number(amount) || 0) * 100));
  const rub = Math.floor(totalKopecks / 100);
  const kop = totalKopecks % 100;
  const kopStr = String(kop).padStart(2, '0');
  const kopWord = morph(kop, ['копейка', 'копейки', 'копеек']);

  if (rub === 0) {
    return `Ноль рублей ${kopStr} ${kopWord}`;
  }

  const scales = [
    { div: 1e9, female: false, forms: ['миллиард', 'миллиарда', 'миллиардов'] },
    { div: 1e6, female: false, forms: ['миллион', 'миллиона', 'миллионов'] },
    { div: 1e3, female: true, forms: ['тысяча', 'тысячи', 'тысяч'] },
    { div: 1, female: false, forms: null }
  ];

  let rem = rub;
  const words = [];
  for (const sc of scales) {
    const chunk = Math.floor(rem / sc.div);
    rem %= sc.div;
    if (chunk > 0) {
      words.push(triadToWords(chunk, sc.female));
      if (sc.forms) words.push(morph(chunk, sc.forms));
    }
  }
  const rubWord = morph(rub % 100, ['рублём', 'рублями', 'рублями']); // fallback check replaced below
  void rubWord;
  const rubExactWord = morph(rub, ['рубль', 'рубля', 'рублей']);
  const joined = `${words.join(' ')} ${rubExactWord} ${kopStr} ${kopWord}`.replace(/\s+/g, ' ').trim();
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function formatCompanyDetails(comp) {
  if (!comp) return '';
  const name = comp.name_full || comp.name_short || '';
  const parts = [];
  if (name) parts.push(name);
  if (comp.address_legal) parts.push(comp.address_legal);
  if (comp.inn) parts.push(`ИНН: ${comp.inn}${comp.kpp ? ` КПП: ${comp.kpp}` : ''}`);
  else if (comp.kpp) parts.push(`КПП: ${comp.kpp}`);
  if (comp.phone) parts.push(`Тел.: ${comp.phone}`);
  if (comp.email) parts.push(`E-mail: ${comp.email}`);
  return parts.join(', ');
}

function formatSignerDetails(comp) {
  if (!comp) return '';
  const title = comp.director_title || comp.signer_position || '';
  const name = comp.name_short || comp.name_full || '';
  const person = comp.signer_name || comp.director || '';
  return [title, name, person].filter(Boolean).join(' ').trim();
}

function detectDefaultVat(ourCompany, contractor, direction) {
  if (direction === 'subcontractor_to_us') {
    const tax = String(contractor?.tax_system || '').toLowerCase();
    const m = tax.match(/(\d+)\s*%/);
    if (m) return Number(m[1]) || 0;
    return 0;
  }
  if (ourCompany && ourCompany.vat_rate !== null && ourCompany.vat_rate !== undefined && ourCompany.vat_rate !== '') {
    const vr = Number(ourCompany.vat_rate);
    if (Number.isFinite(vr) && vr >= 0) return vr;
  }
  const vm = String(ourCompany?.vat_mode || ourCompany?.tax_system || '').toLowerCase();
  const m = vm.match(/(\d+)\s*%/);
  if (m) return Number(m[1]) || 0;
  return 0;
}

function parseCalculationWorks(calcDetails) {
  if (!calcDetails) return [];
  let obj = calcDetails;
  if (typeof obj === 'string') {
    try { obj = JSON.parse(obj); } catch (_) { return []; }
  }
  if (!obj || typeof obj !== 'object') return [];
  const rawList = Array.isArray(obj.works) ? obj.works
    : Array.isArray(obj.items) ? obj.items
    : Array.isArray(obj.positions) ? obj.positions
    : Array.isArray(obj.rows) ? obj.rows
    : [];
  const out = [];
  for (const w of rawList) {
    if (!w || typeof w !== 'object') continue;
    const name = String(w.name || w.work_type || w.title || '').trim();
    const qty = Number(w.qty ?? w.quantity ?? 1);
    const price = Number(w.price ?? w.rate ?? 0);
    const total = Number(w.total ?? w.amount ?? (qty * price));
    if (!name && total <= 0) continue;
    const safeQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
    const safePrice = Number.isFinite(price) && price > 0 ? round2(price) : round2(total / safeQty);
    out.push({
      article: String(w.article || '').trim(),
      name: name || 'Работы по смете',
      unit: String(w.unit || 'усл.').trim() || 'усл.',
      qty: safeQty,
      price: safePrice
    });
  }
  if (Array.isArray(obj.extras)) {
    for (const ex of obj.extras) {
      if (!ex || typeof ex !== 'object') continue;
      const sum = Number(ex.amount ?? ex.sum ?? ex.price ?? 0);
      const payer = String(ex.payer || '').toLowerCase();
      if (sum > 0 && (!payer || payer === 'contractor' || payer === 'subcontractor')) {
        out.push({
          article: '',
          name: String(ex.name || ex.title || 'Дополнительные работы/расходы').trim(),
          unit: String(ex.unit || 'усл.').trim() || 'усл.',
          qty: Number(ex.qty || 1) > 0 ? Number(ex.qty || 1) : 1,
          price: round2(sum / (Number(ex.qty || 1) > 0 ? Number(ex.qty || 1) : 1))
        });
      }
    }
  }
  return out;
}

function buildRowsSheet(aoa, merges, colWidths, formulas) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (Array.isArray(formulas)) {
    for (const item of formulas) {
      ws[item.ref] = { t: 'n', f: item.f, v: round2(item.v), z: '#,##0.00' };
    }
  }
  // Форматирование числовых ячеек в колонках E (кол-во), F (цена), G (стоимость)
  const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
  for (let R = range.s.r; R <= range.e.r; R++) {
    for (const C of [4, 5, 6]) {
      const ref = XLSX.utils.encode_cell({ r: R, c: C });
      const cell = ws[ref];
      if (cell && cell.t === 'n' && !cell.f) {
        if (C === 4) {
          cell.z = Number.isInteger(cell.v) ? '#,##0' : '#,##0.###';
        } else {
          cell.z = '#,##0.00';
        }
      }
    }
  }
  ws['!merges'] = merges;
  ws['!cols'] = colWidths.map((wch) => ({ wch }));
  return ws;
}

export async function generateKs2Ks3Excel(options = {}) {
  const {
    taskId,
    direction = 'us_to_customer',
    docNumber = '',
    docDate = '',
    periodStart = '',
    periodEnd = '',
    materialSource = 'auto',
    vatRate: explicitVatRate = null,
    subcontractId = null,
    customPool = null
  } = options;

  if (!taskId) throw new Error('Не указан taskId');
  const db = customPool || defaultPool;
  const grp = await getTaskGroupInfo(db, taskId);
  if (!grp || !grp.task) {
    throw new Error(`Заявка ${taskId} не найдена`);
  }

  const task = grp.task;
  const isToCustomer = direction === 'us_to_customer';
  const scopeIds = isToCustomer ? grp.groupIds : [task.id];

  // Загружаем договор, наши компании, заказчика, субподряды
  let contract = null;
  if (task.contract_id) {
    const cRes = await db.query('SELECT * FROM contracts WHERE id = $1', [task.contract_id]);
    contract = cRes.rows[0] || null;
  }

  const ownId = task.own_company_id || contract?.own_company_id || null;
  let ourCompany = null;
  if (ownId) {
    const oRes = await db.query('SELECT * FROM own_companies WHERE id = $1', [ownId]);
    ourCompany = oRes.rows[0] || null;
  }
  if (!ourCompany) {
    const oDef = await db.query('SELECT * FROM own_companies ORDER BY is_default DESC, id ASC LIMIT 1');
    ourCompany = oDef.rows[0] || null;
  }

  let customerCompany = null;
  const custId = task.customer_id || contract?.customer_id || null;
  if (custId) {
    const custRes = await db.query('SELECT * FROM contractors WHERE id = $1', [custId]);
    customerCompany = custRes.rows[0] || null;
  }
  if (!customerCompany && (contract?.customer_name || task.customer)) {
    customerCompany = { name_full: contract?.customer_name || task.customer || '' };
  }

  const subRes = await db.query(
    `SELECT ts.*, cc.contract_number AS cc_number, cc.contract_date AS cc_date
     FROM task_subcontracts ts
     LEFT JOIN contractor_contracts cc ON cc.id = ts.contractor_contract_id
     WHERE ts.task_id = ANY($1::text[])
     ORDER BY ts.id ASC`,
    [scopeIds]
  );
  const subcontracts = subRes.rows;
  let activeSub = null;
  if (subcontractId) {
    activeSub = subcontracts.find((s) => String(s.id) === String(subcontractId)) || null;
  }
  if (!activeSub && subcontracts.length) {
    activeSub = subcontracts.find((s) => !['cancelled', 'rejected'].includes(String(s.status || ''))) || subcontracts[0];
  }

  let contractorCompany = null;
  const ctrId = activeSub?.contractor_id || task.contractor_id || null;
  if (ctrId) {
    const ctrRes = await db.query('SELECT * FROM contractors WHERE id = $1', [ctrId]);
    contractorCompany = ctrRes.rows[0] || null;
  }
  if (!contractorCompany && (activeSub?.contractor_name || task.contractor)) {
    contractorCompany = {
      name_short: activeSub?.contractor_name || task.contractor || '',
      inn: activeSub?.contractor_inn || ''
    };
  }

  const vatRate = (explicitVatRate !== null && explicitVatRate !== undefined && explicitVatRate !== '')
    ? Math.max(0, Number(explicitVatRate) || 0)
    : detectDefaultVat(ourCompany, contractorCompany, direction);

  // Шапка по направлению
  const headerCustomer = isToCustomer ? customerCompany : ourCompany;
  const headerContractor = isToCustomer ? ourCompany : contractorCompany;
  const contractNumber = isToCustomer
    ? (contract?.contract_number || contract?.internal_number || '')
    : (activeSub?.cc_number || contractorCompany?.contract_number || '');
  const contractDate = isToCustomer
    ? fmtDateRu(contract?.contract_date)
    : fmtDateRu(activeSub?.cc_date || contractorCompany?.contract_date);

  const actNumber = String(docNumber || task.id).trim();
  const actDate = fmtDateRu(docDate || new Date());
  const pStart = fmtDateRu(periodStart || activeSub?.date_start || task.date_zayavki || new Date());
  const pEnd = fmtDateRu(periodEnd || activeSub?.date_finish || task.smr_actual_end_date || docDate || new Date());
  const constructionTitle = String(task.work_type || contract?.subject || '').trim();
  const objectAddress = String(task.clean_address || task.address || '').trim();

  // 1. Загрузка материалов и сметных позиций
  const [matRes, itemsRes] = await Promise.all([
    db.query('SELECT * FROM task_materials WHERE task_id = ANY($1::text[]) ORDER BY id ASC', [scopeIds]),
    db.query('SELECT * FROM task_items WHERE task_id = ANY($1::text[]) ORDER BY sort_order ASC NULLS LAST, id ASC', [scopeIds])
  ]);
  const taskMaterials = matRes.rows;
  const taskItems = itemsRes.rows;

  const itemById = new Map();
  for (const ti of taskItems) itemById.set(ti.id, ti);

  // Раздел 1: Материалы и оборудование
  const hasAnyFactQty = taskMaterials.some((m) => Number(m.fact_qty) > 0);
  const useFactQty = materialSource === 'fact' || (materialSource === 'auto' && hasAnyFactQty);
  const materialRows = [];
  const matDedupMap = new Map();

  const pushMatRow = (row) => {
    if (!(row.qty > 0)) return;
    if (isToCustomer && scopeIds.length > 1) {
      const key = `${row.article}||${row.name}||${row.unit}||${row.price}`;
      const prev = matDedupMap.get(key);
      if (prev) {
        prev.qty = round2(prev.qty + row.qty);
        return;
      }
      matDedupMap.set(key, row);
    }
    materialRows.push(row);
  };

  if (taskMaterials.length > 0) {
    for (const tm of taskMaterials) {
      if (!isToCustomer && materialSource === 'contractor' && tm.source && !['contractor', 'installer'].includes(String(tm.source))) {
        continue;
      }
      const qty = useFactQty ? Number(tm.fact_qty || 0) : Number(tm.plan_qty || tm.fact_qty || 0);
      if (!(qty > 0)) continue;
      const linkedTi = tm.task_item_id ? itemById.get(tm.task_item_id) : null;
      let price = 0;
      if (isToCustomer) {
        price = Number(linkedTi?.price_customer || 0) > 0 ? Number(linkedTi.price_customer) : Number(tm.price || 0);
      } else {
        price = Number(tm.price || 0) > 0 ? Number(tm.price) : Number(linkedTi?.price_contractor || linkedTi?.price_customer || 0);
      }
      const name = String(tm.item_name || tm.model || linkedTi?.work_type || '').trim();
      if (!name) continue;
      pushMatRow({
        article: String(tm.article || linkedTi?.article_plan || linkedTi?.article || '').trim(),
        name,
        unit: String(tm.unit || linkedTi?.unit || 'шт').trim() || 'шт',
        qty: round2(qty),
        price: round2(price)
      });
    }
  } else {
    for (const ti of taskItems) {
      if (isWorkTaskItem(ti)) continue;
      const qty = Number(ti.quantity || 0);
      if (!(qty > 0)) continue;
      const price = isToCustomer
        ? (Number(ti.price_customer || 0) || (qty > 0 ? Number(ti.amount_customer || 0) / qty : 0))
        : (Number(ti.price_contractor || 0) || Number(ti.price_customer || 0));
      pushMatRow({
        article: String(ti.article_plan || ti.article || '').trim(),
        name: String(ti.work_type || '').trim() || 'Материал',
        unit: String(ti.unit || 'шт').trim() || 'шт',
        qty: round2(qty),
        price: round2(price)
      });
    }
  }

  // Раздел 2: Работы и прочие расходы
  const workRows = [];
  const workDedupMap = new Map();
  const pushWorkRow = (row) => {
    if (!(row.qty > 0)) return;
    if (isToCustomer && scopeIds.length > 1) {
      const key = `${row.article}||${row.name}||${row.unit}||${row.price}`;
      const prev = workDedupMap.get(key);
      if (prev) {
        prev.qty = round2(prev.qty + row.qty);
        return;
      }
      workDedupMap.set(key, row);
    }
    workRows.push(row);
  };

  if (isToCustomer) {
    for (const ti of taskItems) {
      if (!isWorkTaskItem(ti)) continue;
      const qty = Number(ti.quantity || 1);
      const safeQty = qty > 0 ? round2(qty) : 1;
      const price = Number(ti.price_customer || 0) > 0
        ? round2(ti.price_customer)
        : round2(Number(ti.amount_customer || 0) / safeQty);
      pushWorkRow({
        article: String(ti.article_plan || ti.article || '').trim(),
        name: String(ti.work_type || '').trim() || 'Строительно-монтажные работы',
        unit: String(ti.unit || 'усл.').trim() || 'усл.',
        qty: safeQty,
        price
      });
    }
    if (workRows.length === 0) {
      const customerTaskTotal = grp.groupTasks.reduce((s, gt) => s + (Number(gt.amount) || 0), 0);
      const matsSum = materialRows.reduce((s, m) => s + round2(m.qty * m.price), 0);
      const worksSum = Math.max(0, round2(customerTaskTotal - matsSum));
      if (worksSum > 0 || materialRows.length === 0) {
        pushWorkRow({
          article: '',
          name: constructionTitle || 'Монтаж и пусконаладочные работы',
          unit: 'компл.',
          qty: 1,
          price: worksSum
        });
      }
    }
  } else {
    const parsedWorks = activeSub ? parseCalculationWorks(activeSub.calculation_details) : [];
    if (parsedWorks.length > 0) {
      for (const pw of parsedWorks) pushWorkRow(pw);
    } else {
      for (const ti of taskItems) {
        if (!isWorkTaskItem(ti)) continue;
        const qty = Number(ti.quantity || 1);
        const safeQty = qty > 0 ? round2(qty) : 1;
        const price = Number(ti.price_contractor || 0) > 0
          ? round2(ti.price_contractor)
          : round2(Number(ti.amount_contractor || 0) / safeQty);
        if (price > 0) {
          pushWorkRow({
            article: String(ti.article_plan || ti.article || '').trim(),
            name: String(ti.work_type || '').trim() || 'Монтажные работы',
            unit: String(ti.unit || 'усл.').trim() || 'усл.',
            qty: safeQty,
            price
          });
        }
      }
      if (workRows.length === 0 && activeSub) {
        pushWorkRow({
          article: '',
          name: String(activeSub.work_type || task.work_type || 'Строительно-монтажные работы').trim(),
          unit: 'компл.',
          qty: 1,
          price: round2(activeSub.price_agreed || 0)
        });
      }
    }
  }

  const sec1Total = round2(materialRows.reduce((s, m) => s + round2(m.qty * m.price), 0));
  const sec2Total = round2(workRows.reduce((s, w) => s + round2(w.qty * w.price), 0));
  const grandTotal = round2(sec1Total + sec2Total);
  const vatAmount = vatRate > 0 ? round2(grandTotal * vatRate / (100 + vatRate)) : 0;

  const vatNarrative = vatRate > 0
    ? `в т.ч. НДС ${vatRate}% – ${fmtMoneyComma(vatAmount)} (${amountToWordsRu(vatAmount)})`
    : 'Без НДС';
  const costNarrative = `Сметная (договорная) стоимость в соответствии с договором подряда (субподряда) ${fmtMoneyComma(grandTotal)} (${amountToWordsRu(grandTotal)}) ${vatNarrative}`;

  const customerLine = formatCompanyDetails(headerCustomer);
  const contractorLine = formatCompanyDetails(headerContractor);
  const supplierSigner = formatSignerDetails(headerContractor);
  const acceptorSigner = formatSignerDetails(headerCustomer);

  // ================= ЛИСТ 1: КС-2 =================
  const ks2Aoa = [];
  const ks2Merges = [];
  const ks2Formulas = [];

  ks2Aoa.push(['', '', '', '', '', 'Унифицированная форма № КС-2', '']); // 1
  ks2Aoa.push(['', '', '', '', '', 'Утверждена постановлением Госкомстата России', '']); // 2
  ks2Aoa.push(['', '', '', '', '', 'от 11.11.99 № 100', '']); // 3
  ks2Aoa.push(['', '', '', '', '', '', 'Код']); // 4
  ks2Aoa.push(['', '', '', '', '', 'Форма по ОКУД', '0322005']); // 5
  ks2Aoa.push(['Инвестор', '-', '', '', '', 'по ОКПО', '']); // 6
  ks2Aoa.push(['Заказчик', customerLine, '', '', '', 'по ОКПО', '']); // 7
  ks2Aoa.push(['Подрядчик', contractorLine, '', '', '', 'по ОКПО', '']); // 8
  ks2Aoa.push(['Стройка', constructionTitle, '', '', '', '', '']); // 9
  ks2Aoa.push(['Объект', objectAddress, '', '', '', '', '']); // 10
  ks2Aoa.push(['', '', '', '', '', 'Вид деятельности по ОКДП', '']); // 11
  ks2Aoa.push(['', '', '', '', 'Договор подряда (контракт)', 'номер', contractNumber]); // 12
  ks2Aoa.push(['', '', '', '', '', 'дата', contractDate]); // 13
  ks2Aoa.push(['', '', '', '', '', '', '']); // 14
  ks2Aoa.push(['', '', 'АКТ', 'номер документа', 'дата составления', 'отчетный период', '']); // 15
  ks2Aoa.push(['', '', 'О ПРИЕМКЕ ВЫПОЛНЕННЫХ РАБОТ', '', '', 'с', 'по']); // 16
  ks2Aoa.push(['', '', '', actNumber, actDate, pStart, pEnd]); // 17
  ks2Aoa.push([costNarrative, '', '', '', '', '', '']); // 18

  const priceHeader = vatRate > 0 ? 'Цена в руб. с НДС' : 'Цена в руб. (Без НДС)';
  const sumHeader = vatRate > 0 ? 'Стоимость в руб. с НДС' : 'Стоимость в руб. (Без НДС)';
  ks2Aoa.push(['№ п/п', 'Артикул', 'Наименование', 'Е.И.', 'Кол-во', priceHeader, sumHeader]); // 19
  ks2Aoa.push([1, 2, 3, 4, 5, 6, 7]); // 20

  ks2Merges.push(
    { s: { r: 0, c: 5 }, e: { r: 0, c: 6 } },
    { s: { r: 1, c: 5 }, e: { r: 1, c: 6 } },
    { s: { r: 2, c: 5 }, e: { r: 2, c: 6 } },
    { s: { r: 6, c: 1 }, e: { r: 6, c: 4 } },
    { s: { r: 7, c: 1 }, e: { r: 7, c: 4 } },
    { s: { r: 8, c: 1 }, e: { r: 8, c: 6 } },
    { s: { r: 9, c: 1 }, e: { r: 9, c: 6 } },
    { s: { r: 14, c: 5 }, e: { r: 14, c: 6 } },
    { s: { r: 14, c: 3 }, e: { r: 15, c: 3 } },
    { s: { r: 14, c: 4 }, e: { r: 15, c: 4 } },
    { s: { r: 17, c: 0 }, e: { r: 17, c: 6 } }
  );

  // Раздел 1
  const sec1HeadIdx = ks2Aoa.length;
  ks2Aoa.push(['1. Материалы и оборудование', '', '', '', '', '', '']);
  ks2Merges.push({ s: { r: sec1HeadIdx, c: 0 }, e: { r: sec1HeadIdx, c: 6 } });

  const sec1FirstRow1 = ks2Aoa.length + 1;
  materialRows.forEach((m, idx) => {
    const row1 = ks2Aoa.length + 1;
    const lineTotal = round2(m.qty * m.price);
    ks2Aoa.push([`1.${idx + 1}`, m.article, m.name, m.unit, m.qty, m.price, lineTotal]);
    ks2Formulas.push({ ref: `G${row1}`, f: `ROUND(E${row1}*F${row1},2)`, v: lineTotal });
  });
  const sec1LastRow1 = ks2Aoa.length;
  const sub1RowIdx = ks2Aoa.length;
  const sub1Row1 = sub1RowIdx + 1;
  ks2Aoa.push(['Промежуточный итог', '', '', '', '', '', sec1Total]);
  ks2Merges.push({ s: { r: sub1RowIdx, c: 0 }, e: { r: sub1RowIdx, c: 5 } });
  if (materialRows.length > 0) {
    ks2Formulas.push({ ref: `G${sub1Row1}`, f: `SUM(G${sec1FirstRow1}:G${sec1LastRow1})`, v: sec1Total });
  }

  // Раздел 2
  const sec2HeadIdx = ks2Aoa.length;
  ks2Aoa.push(['2. Работы и прочие расходы', '', '', '', '', '', '']);
  ks2Merges.push({ s: { r: sec2HeadIdx, c: 0 }, e: { r: sec2HeadIdx, c: 6 } });

  const sec2FirstRow1 = ks2Aoa.length + 1;
  workRows.forEach((w, idx) => {
    const row1 = ks2Aoa.length + 1;
    const lineTotal = round2(w.qty * w.price);
    ks2Aoa.push([`2.${idx + 1}`, w.article, w.name, w.unit, w.qty, w.price, lineTotal]);
    ks2Formulas.push({ ref: `G${row1}`, f: `ROUND(E${row1}*F${row1},2)`, v: lineTotal });
  });
  const sec2LastRow1 = ks2Aoa.length;
  const sub2RowIdx = ks2Aoa.length;
  const sub2Row1 = sub2RowIdx + 1;
  ks2Aoa.push(['Промежуточный итог', '', '', '', '', '', sec2Total]);
  ks2Merges.push({ s: { r: sub2RowIdx, c: 0 }, e: { r: sub2RowIdx, c: 5 } });
  if (workRows.length > 0) {
    ks2Formulas.push({ ref: `G${sub2Row1}`, f: `SUM(G${sec2FirstRow1}:G${sec2LastRow1})`, v: sec2Total });
  }

  ks2Aoa.push(['', '', '', '', '', '', '']);
  const ks2TotalRowIdx = ks2Aoa.length;
  const ks2TotalRow1 = ks2TotalRowIdx + 1;
  ks2Aoa.push([
    '', '', '', '', '',
    vatRate > 0 ? 'Всего по смете в рублях с НДС:' : 'Всего по смете в рублях (Без НДС):',
    grandTotal
  ]);
  ks2Formulas.push({ ref: `G${ks2TotalRow1}`, f: `G${sub1Row1}+G${sub2Row1}`, v: grandTotal });

  const ks2VatRowIdx = ks2Aoa.length;
  const ks2VatRow1 = ks2VatRowIdx + 1;
  ks2Aoa.push([
    '', '', '', '', '',
    vatRate > 0 ? `в т.ч. НДС ${vatRate}%` : 'Без НДС',
    vatAmount
  ]);
  if (vatRate > 0) {
    ks2Formulas.push({
      ref: `G${ks2VatRow1}`,
      f: `ROUND(G${ks2TotalRow1}*${vatRate}/(100+${vatRate}),2)`,
      v: vatAmount
    });
  }

  ks2Aoa.push(['', '', '', '', '', '', '']);
  const s1Idx = ks2Aoa.length;
  ks2Aoa.push(['Сдал', '', supplierSigner, '', '', '', '']);
  ks2Merges.push({ s: { r: s1Idx, c: 2 }, e: { r: s1Idx, c: 6 } });
  ks2Aoa.push(['', '(подпись)', '(ФИО, должность)', '', '', '', '']);
  const s2Idx = ks2Aoa.length;
  ks2Aoa.push(['Принял', '', acceptorSigner, '', '', '', '']);
  ks2Merges.push({ s: { r: s2Idx, c: 2 }, e: { r: s2Idx, c: 6 } });
  ks2Aoa.push(['', '(подпись)', '(ФИО, должность)', '', '', '', '']);

  const wsKs2 = buildRowsSheet(ks2Aoa, ks2Merges, [10, 22, 54, 8, 11, 18, 18], ks2Formulas);

  // ================= ЛИСТ 2: КС-3 =================
  const ks3Aoa = [];
  const ks3Merges = [];
  const ks3Formulas = [];

  ks3Aoa.push(['', '', '', '', '', 'Унифицированная форма № КС-3', '']);
  ks3Aoa.push(['', '', '', '', '', 'Утверждена постановлением Госкомстата России', '']);
  ks3Aoa.push(['', '', '', '', '', 'от 11.11.99 № 100', '']);
  ks3Aoa.push(['', '', '', '', '', '', 'Код']);
  ks3Aoa.push(['', '', '', '', '', 'Форма по ОКУД', '0322001']);
  ks3Aoa.push(['Инвестор', '-', '', '', '', 'по ОКПО', '']);
  ks3Aoa.push(['Заказчик', customerLine, '', '', '', 'по ОКПО', '']);
  ks3Aoa.push(['Подрядчик', contractorLine, '', '', '', 'по ОКПО', '']);
  ks3Aoa.push(['Стройка', constructionTitle, '', '', '', '', '']);
  ks3Aoa.push(['Объект', objectAddress, '', '', '', '', '']);
  ks3Aoa.push(['', '', '', '', '', 'Вид деятельности по ОКДП', '']);
  ks3Aoa.push(['', '', '', '', 'Договор подряда (контракт)', 'номер', contractNumber]);
  ks3Aoa.push(['', '', '', '', '', 'дата', contractDate]);
  ks3Aoa.push(['', '', '', '', '', '', '']);
  ks3Aoa.push(['', '', 'СПРАВКА', 'номер документа', 'дата составления', 'отчетный период', '']);
  ks3Aoa.push(['', '', 'О СТОИМОСТИ ВЫПОЛНЕННЫХ РАБОТ И ЗАТРАТ', '', '', 'с', 'по']);
  ks3Aoa.push(['', '', '', actNumber, actDate, pStart, pEnd]);
  ks3Aoa.push([costNarrative, '', '', '', '', '', '']);

  ks3Aoa.push(['Номер п/п', 'Наименование пусковых комплексов, этапов, объектов, видов выполненных работ, оборудования, затрат', '', 'Код', 'Стоимость выполненных работ и затрат, руб.', '', '']);
  ks3Aoa.push(['', '', '', '', 'с начала проведения работ', 'с начала года', 'в том числе за отчетный период']);
  ks3Aoa.push(['', 'Всего работ и затрат, включаемых в стоимость работ в том числе:', '', '', '', '', '']);
  const ks3ItemRowIdx = ks3Aoa.length;
  const ks3ItemRow1 = ks3ItemRowIdx + 1;
  const stageDesc = [constructionTitle, objectAddress ? `по адресу: ${objectAddress}` : ''].filter(Boolean).join(' ');
  ks3Aoa.push([1, stageDesc || 'Работы и материалы по договору', '', '', grandTotal, grandTotal, grandTotal]);

  const ks3TotalRowIdx = ks3Aoa.length;
  const ks3TotalRow1 = ks3TotalRowIdx + 1;
  ks3Aoa.push(['', '', '', '', '', vatRate > 0 ? 'Всего по смете в рублях с НДС:' : 'Всего по смете в рублях (Без НДС):', grandTotal]);

  const ks3VatRowIdx = ks3Aoa.length;
  const ks3VatRow1 = ks3VatRowIdx + 1;
  ks3Aoa.push(['', '', '', '', '', vatRate > 0 ? `в т.ч. НДС ${vatRate}%` : 'Без НДС', vatAmount]);

  ks3Aoa.push(['', '', '', '', '', '', '']);
  const k3S1 = ks3Aoa.length;
  ks3Aoa.push(['Сдал', '', supplierSigner, '', '', '', '']);
  ks3Aoa.push(['', '(подпись)', '(ФИО, должность)', '', '', '', '']);
  const k3S2 = ks3Aoa.length;
  ks3Aoa.push(['Принял', '', acceptorSigner, '', '', '', '']);
  ks3Aoa.push(['', '(подпись)', '(ФИО, должность)', '', '', '', '']);

  ks3Formulas.push(
    { ref: `E${ks3ItemRow1}`, f: `'КС-2'!G${ks2TotalRow1}`, v: grandTotal },
    { ref: `F${ks3ItemRow1}`, f: `'КС-2'!G${ks2TotalRow1}`, v: grandTotal },
    { ref: `G${ks3ItemRow1}`, f: `'КС-2'!G${ks2TotalRow1}`, v: grandTotal },
    { ref: `G${ks3TotalRow1}`, f: `'КС-2'!G${ks2TotalRow1}`, v: grandTotal }
  );
  if (vatRate > 0) {
    ks3Formulas.push({ ref: `G${ks3VatRow1}`, f: `'КС-2'!G${ks2VatRow1}`, v: vatAmount });
  }

  ks3Merges.push(
    { s: { r: 0, c: 5 }, e: { r: 0, c: 6 } },
    { s: { r: 1, c: 5 }, e: { r: 1, c: 6 } },
    { s: { r: 2, c: 5 }, e: { r: 2, c: 6 } },
    { s: { r: 6, c: 1 }, e: { r: 6, c: 4 } },
    { s: { r: 7, c: 1 }, e: { r: 7, c: 4 } },
    { s: { r: 8, c: 1 }, e: { r: 8, c: 6 } },
    { s: { r: 9, c: 1 }, e: { r: 9, c: 6 } },
    { s: { r: 14, c: 5 }, e: { r: 14, c: 6 } },
    { s: { r: 14, c: 3 }, e: { r: 15, c: 3 } },
    { s: { r: 14, c: 4 }, e: { r: 15, c: 4 } },
    { s: { r: 17, c: 0 }, e: { r: 17, c: 6 } },
    { s: { r: 18, c: 0 }, e: { r: 19, c: 0 } },
    { s: { r: 18, c: 1 }, e: { r: 19, c: 2 } },
    { s: { r: 18, c: 3 }, e: { r: 19, c: 3 } },
    { s: { r: 18, c: 4 }, e: { r: 18, c: 6 } },
    { s: { r: ks3ItemRowIdx, c: 1 }, e: { r: ks3ItemRowIdx, c: 2 } },
    { s: { r: k3S1, c: 2 }, e: { r: k3S1, c: 6 } },
    { s: { r: k3S2, c: 2 }, e: { r: k3S2, c: 6 } }
  );

  const wsKs3 = buildRowsSheet(ks3Aoa, ks3Merges, [12, 34, 24, 10, 18, 18, 22], ks3Formulas);

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsKs2, 'КС-2');
  XLSX.utils.book_append_sheet(wb, wsKs3, 'КС-3');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  return {
    buffer,
    meta: {
      taskId: task.id,
      scopeIds,
      direction,
      docNumber: actNumber,
      docDate: actDate,
      periodStart: pStart,
      periodEnd: pEnd,
      vatRate,
      vatAmount,
      sec1Count: materialRows.length,
      sec2Count: workRows.length,
      sec1Total,
      sec2Total,
      grandTotal,
      customerName: headerCustomer?.name_short || headerCustomer?.name_full || '',
      contractorName: headerContractor?.name_short || headerContractor?.name_full || ''
    }
  };
}
