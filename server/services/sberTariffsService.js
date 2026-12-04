// server/services/sberTariffsService.js
// Сервис парсинга Excel-шахматки тарифов Заказчика (Сбербанк 2026),
// нормализации наименований работ, присвоения канонических work_code,
// привязки по номеру приложения («№ приложения от даты») и построчного аудита смет.

import fs from 'fs';
import XLSX from 'xlsx';
import { pool } from '../config/db.js';
import { isWorkTaskItem, dedupeWorkTaskItems } from './helpers.js';

export async function initCustomerTariffsTable(dbPool = pool) {
  await dbPool.query(`
    CREATE TABLE IF NOT EXISTS customer_tariffs (
      id SERIAL PRIMARY KEY,
      customer_tag TEXT DEFAULT 'ПАО Сбербанк',
      contract_agreement_number TEXT,
      agreement_id_norm TEXT,
      contract_title TEXT DEFAULT 'Контракт Сбербанк 2026 (3 категория)',
      region TEXT NOT NULL,
      work_category TEXT NOT NULL,
      work_code TEXT,
      work_name TEXT NOT NULL,
      work_name_norm TEXT,
      tier_range TEXT,
      unit TEXT DEFAULT 'порт',
      price NUMERIC NOT NULL,
      min_qty NUMERIC DEFAULT 0,
      max_qty NUMERIC DEFAULT 999999,
      location_name TEXT,
      is_remote_location BOOLEAN DEFAULT false,
      recommended_subcontract_price NUMERIC,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE customer_tariffs ADD COLUMN IF NOT EXISTS agreement_id_norm TEXT;
    ALTER TABLE customer_tariffs ADD COLUMN IF NOT EXISTS work_code TEXT;
    ALTER TABLE customer_tariffs ADD COLUMN IF NOT EXISTS work_name_norm TEXT;
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_region ON customer_tariffs(region);
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_category ON customer_tariffs(work_category);
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_work_name ON customer_tariffs(work_name);
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_remote ON customer_tariffs(is_remote_location);
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_agreement_id ON customer_tariffs(agreement_id_norm);
    CREATE INDEX IF NOT EXISTS idx_customer_tariffs_work_code ON customer_tariffs(work_code);
  `);
}

export function cleanCellText(val) {
  return String(val ?? '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractAgreementId(text) {
  const s = cleanCellText(text);
  if (!s) return null;
  const sberMatch = s.match(/\b(5000\d{7})\b/);
  if (sberMatch) return sberMatch[1];
  const dateMatch = s.match(/\b(\d{8,13})\s+от\s+\d{2}\.\d{2}\.\d{4}/i);
  if (dateMatch) return dateMatch[1];
  return null;
}

export function extractAgreementFull(text) {
  const s = cleanCellText(text);
  if (!s) return null;
  const fullMatch = s.match(/\b(\d{8,13}\s+от\s+\d{2}\.\d{2}\.\d{4})\b/i);
  if (fullMatch) return fullMatch[1];
  return extractAgreementId(s);
}

export function normalizeWorkName(text) {
  let s = cleanCellText(text).toLowerCase();
  if (!s) return '';
  s = s.replace(/ё/g, 'е');
  // Нормализация размерностей с кириллической 'х' между цифрами/единицами (800х1000, 1uх48, шх24)
  s = s.replace(/([0-9uш])\s*[хx×*]\s*([0-9])/gi, '$1x$2');
  // Убираем префиксы прайса
  s = s.replace(/^базовая\s+стоимость\s+(?:работ\s+за\s+1\s*\(один\)\s+|работ\s+за\s+)?/i, '');
  // Убираем хвостовое количество (из заявок: ": 2 шт.", "в кол-ве: 1 шт.", ": 4 шт", "(2 шт)")
  s = s.replace(/(?:\s*в\s+кол-ве\s*:?\s*|\s*[:\-]\s*)\d+(?:[.,]\d+)?\s*(?:шт\.?|порт(?:ов|а)?|компл\.?|усл\.?|выезд(?:а|ов)?|волокон)?\.?\s*$/i, '');
  s = s.replace(/\s*\(\s*\d+\s*шт\.?\s*\)\s*$/i, '');
  // Сводим падежные формы
  s = s.replace(/поставки\s+и\s+монтажа/g, 'поставка и монтаж');
  s = s.replace(/поставки\s+и\s+прокладки/g, 'поставка и прокладка');
  s = s.replace(/\bмонтажа\b/g, 'монтаж');
  s = s.replace(/\bдемонтажа\b/g, 'демонтаж');
  s = s.replace(/\bпрокладки\b/g, 'прокладка');
  s = s.replace(/\bпанели\b/g, 'панель');
  s = s.replace(/\bорганизатора\b/g, 'организатор');
  s = s.replace(/\bшкафа\b/g, 'шкаф');
  s = s.replace(/\bпровода\b/g, 'провод');
  // Сглаживаем частые OCR-опечатки из сводных заявок Сбера
  s = s.replace(/\bшx(\d+)/g, '1ux$1');
  s = s.replace(/крышко\b/g, 'крышкой');
  s = s.replace(/последующем\b/g, 'последующим');
  // Убираем лишние символы пунктуации по краям и внутри
  s = s.replace(/[.,;:()«»"']/g, ' ').replace(/\s+/g, ' ').trim();
  return s;
}

export function detectTierInfo(text, totalPortsHint = 0) {
  const s = cleanCellText(text).toLowerCase();
  if (/до\s*48\s*порт/i.test(s)) {
    return { tierCode: 'LE48', tierRange: 'до 48', minQty: 0, maxQty: 48 };
  }
  if (/(?:от\s*)?49\s*(?:до|-)\s*96\s*порт/i.test(s)) {
    return { tierCode: '49_96', tierRange: '49-96', minQty: 49, maxQty: 96 };
  }
  if (/(?:от\s*)?97\s*(?:до|-)\s*144\s*порт/i.test(s)) {
    return { tierCode: '97_144', tierRange: '97-144', minQty: 97, maxQty: 144 };
  }
  if (/(?:более|свыше|от)\s*14[45]\s*порт/i.test(s) || /145\+/i.test(s)) {
    return { tierCode: '145P', tierRange: '145+', minQty: 145, maxQty: 999999 };
  }
  const ports = Number(totalPortsHint || 0);
  if (ports >= 145) return { tierCode: '145P', tierRange: '145+', minQty: 145, maxQty: 999999 };
  if (ports >= 97) return { tierCode: '97_144', tierRange: '97-144', minQty: 97, maxQty: 144 };
  if (ports >= 49) return { tierCode: '49_96', tierRange: '49-96', minQty: 49, maxQty: 96 };
  return { tierCode: 'LE48', tierRange: 'до 48', minQty: 0, maxQty: 48 };
}

export function calculateRecommendedSubPrice(category, price) {
  const p = Number(price || 0);
  if (p <= 0) return 0;
  if (category === 'СКС') return Math.round((p * 0.35) / 50) * 50;
  if (category === 'Оптика') return Math.round((p * 0.38) / 100) * 100;
  if (category === 'Шкафы') return Math.round((p * 0.35) / 100) * 100;
  if (category && category.includes('Логистика')) return Math.round((p * 0.55) / 100) * 100;
  return Math.round((p * 0.40) / 50) * 50;
}

export function classifyWorkItem(rawName, { totalPortsHint = 0, isRemote = false } = {}) {
  const clean = cleanCellText(rawName);
  const s = normalizeWorkName(clean);
  const rawLower = clean.toLowerCase().replace(/ё/g, 'е');

  if (isRemote) {
    return {
      work_code: 'REMOTE_LOC',
      work_category: 'Логистика (удаленные НП)',
      work_name_norm: normalizeWorkName(clean.replace(/^удаленный нп:\s*/i, '')),
      tier_range: 'удаленный НП',
      unit: 'выезд',
      min_qty: 1,
      max_qty: 999999,
      is_port_work: false
    };
  }

  // 1. Логистика по расстоянию
  if (rawLower.includes('логистическ') || (rawLower.includes('выезд') && (rawLower.includes('км') || rawLower.includes('административном центре')))) {
    if (rawLower.includes('административном центре')) {
      return { work_code: 'ROAD_ADMIN_CENTER', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '0 км', unit: 'выезд', min_qty: 0, max_qty: 0, is_port_work: false };
    }
    if (/до\s*50\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_0_50', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '0-50 км', unit: 'выезд', min_qty: 1, max_qty: 50, is_port_work: false };
    }
    if (/50\s*[-–до]+\s*100\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_50_100', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '50-100 км', unit: 'выезд', min_qty: 50.01, max_qty: 100, is_port_work: false };
    }
    if (/10[01]\s*[-–до]+\s*200\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_101_200', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '101-200 км', unit: 'выезд', min_qty: 100.01, max_qty: 200, is_port_work: false };
    }
    if (/20[01]\s*[-–до]+\s*300\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_201_300', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '201-300 км', unit: 'выезд', min_qty: 200.01, max_qty: 300, is_port_work: false };
    }
    if (/30[01]\s*[-–до]+\s*500\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_301_500', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '301-500 км', unit: 'выезд', min_qty: 300.01, max_qty: 500, is_port_work: false };
    }
    if (/50[01]\s*[-–до]+\s*700\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_501_700', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: '501-700 км', unit: 'выезд', min_qty: 500.01, max_qty: 700, is_port_work: false };
    }
    if (/(?:свыше|более)\s*700\s*км/.test(rawLower)) {
      return { work_code: 'ROAD_KM_700P', work_category: 'Логистика (расстояние)', work_name_norm: s, tier_range: 'свыше 700 км', unit: 'выезд', min_qty: 700.01, max_qty: 999999, is_port_work: false };
    }
  }

  // 2. Аварийно-восстановительные работы (до общих портов/оптики!)
  if (s.includes('аварийно-восстановительн') || s.includes('авр')) {
    if (s.includes('оптоволок') || s.includes('оптич') || s.includes('os2') || s.includes('om3')) {
      return { work_code: 'AVR_OPTIC', work_category: 'Оптика', work_name_norm: s, tier_range: 'фиксированный', unit: 'волокно', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    return { work_code: 'AVR_COPPER', work_category: 'СКС', work_name_norm: s, tier_range: 'фиксированный', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }

  // 3. Заземление и вентиляторные панели (до шкафов, т.к. содержат ТКШ/шкаф!)
  if (s.includes('заземляющ') || s.includes('шине заземлен')) {
    return { work_code: 'GROUNDING_WIRE', work_category: 'Шкафы', work_name_norm: s, tier_range: 'фиксированный', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }
  if (s.includes('вентиляторн')) {
    if (s.includes('крыш')) {
      return { work_code: 'FAN_ROOF', work_category: 'Шкафы', work_name_norm: s, tier_range: 'в крышу ТКШ', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    return { work_code: 'FAN_19_1U', work_category: 'Шкафы', work_name_norm: s, tier_range: '19" 1U', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }

  // 4. Кабельные организаторы (до шкафов, т.к. в названии есть «для шкафов»!)
  if (s.includes('организатор') || s.includes('органайзер')) {
    if (s.includes('вертикальн')) {
      if (s.includes('750') || s.includes('800')) {
        return { work_code: 'ORG_VERT_750_800', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '750/800 мм', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      if (s.includes('кольц')) {
        return { work_code: 'ORG_VERT_600_RING', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '600 мм кольцо', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      return { work_code: 'ORG_VERT_600_FINGERS', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '600 мм с пальцами', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('горизонтальн')) {
      if (s.includes('2u')) {
        return { work_code: 'ORG_HORIZ_2U_FINGERS', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '2U с пальцами', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      if (s.includes('кольц')) {
        return { work_code: 'ORG_HORIZ_1U_RINGS', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '1U с кольцами', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      return { work_code: 'ORG_HORIZ_1U_FINGERS', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '1U с пальцами', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
  }

  // 5. Патч-панели и расключение кабеля в установленную патч-панель (до портов СКС!)
  if (s.includes('в установленную патч-панель') || (s.includes('кабеля существующего порта') && s.includes('патч-панел'))) {
    return { work_code: 'PP_CABLE_TERMINATE', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: 'фиксированный', unit: 'порт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }
  if (s.includes('патч-панел') || s.includes('патч панел')) {
    if (s.includes('48')) {
      return { work_code: 'PP_5E_48', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '1Ux48', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    return { work_code: 'PP_5E_24', work_category: 'Патч-панели и аксессуары', work_name_norm: s, tier_range: '1Ux24', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }

  // 6. Работы по замене/демонтажу/монтажу шкафов (до общих портовых работ!)
  if (s.includes('при замене шкафа') || (s.includes('замене шкаф') && s.includes('порт'))) {
    return { work_code: 'TKSH_REPLACE_PORT', work_category: 'Шкафы', work_name_norm: s, tier_range: 'при замене шкафа', unit: 'порт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }
  if (s.includes('в старом телекоммуникационном шкафу') || s.includes('в новый телекоммуникационный шкаф')) {
    return { work_code: 'TKSH_REPLACE_EQUIP', work_category: 'Шкафы', work_name_norm: s, tier_range: 'перенос в новый ТКШ', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }
  if (s.includes('демонтаж') && (s.includes('шкаф') || s.includes('ткш'))) {
    return { work_code: 'TKSH_DISMANTLE', work_category: 'Демонтаж и реконструкция', work_name_norm: s, tier_range: 'шкаф', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
  }
  if (s.includes('шкаф') || s.includes('ткш')) {
    if (s.includes('предоставленного заказчиком') || s.includes('материалов заказчика') || s.includes('давальческ')) {
      if (s.includes('42u') || s.includes('42 u')) {
        return { work_code: 'TKSH_DAVAL_42U', work_category: 'Монтаж из давальческих ТМЦ', work_name_norm: s, tier_range: '42U давал.', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      if (s.includes('24u') || s.includes('40u')) {
        return { work_code: 'TKSH_DAVAL_24_40U', work_category: 'Монтаж из давальческих ТМЦ', work_name_norm: s, tier_range: '24U-40U давал.', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
      }
      return { work_code: 'TKSH_DAVAL_LE22U', work_category: 'Монтаж из давальческих ТМЦ', work_name_norm: s, tier_range: 'до 22U давал.', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('42u') && s.includes('800x1000')) {
      return { work_code: 'TKSH_42U_800x1000', work_category: 'Шкафы', work_name_norm: s, tier_range: '42U 800x1000', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('42u') && s.includes('800x800')) {
      return { work_code: 'TKSH_42U_800x800', work_category: 'Шкафы', work_name_norm: s, tier_range: '42U 800x800', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('32u') && s.includes('800x800')) {
      return { work_code: 'TKSH_32U_800x800', work_category: 'Шкафы', work_name_norm: s, tier_range: '32U 800x800', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('32u') && s.includes('600x800')) {
      return { work_code: 'TKSH_32U_600x800', work_category: 'Шкафы', work_name_norm: s, tier_range: '32U 600x800', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('32u')) {
      return { work_code: 'TKSH_32U_600x600', work_category: 'Шкафы', work_name_norm: s, tier_range: '32U 600x600', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('22u')) {
      return { work_code: 'TKSH_22U_600x600', work_category: 'Шкафы', work_name_norm: s, tier_range: '22U 600x600', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('20u')) {
      return { work_code: 'TKSH_20U_600x600', work_category: 'Шкафы', work_name_norm: s, tier_range: '20U 600x600', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('18u')) {
      return { work_code: 'TKSH_18U_600x600', work_category: 'Шкафы', work_name_norm: s, tier_range: '18U 600x600', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
    if (s.includes('12u')) {
      return { work_code: 'TKSH_12U_600x600', work_category: 'Шкафы', work_name_norm: s, tier_range: '12U 600x600', unit: 'шт', min_qty: 0, max_qty: 999999, is_port_work: false };
    }
  }

  // 7. Портовые работы (с объёмными диапазонами до 48 / 49-96 / 97-144 / 145+)
  const tier = detectTierInfo(rawLower, totalPortsHint);
  const isOptic = s.includes('оптич') || s.includes('волокн') || s.includes('os2') || s.includes('om3');

  if (s.includes('материалов заказчика') || s.includes('давальческ')) {
    return {
      work_code: `${isOptic ? 'OPT_DAVAL' : 'SKS_DAVAL'}_${tier.tierCode}`,
      work_category: 'Монтаж из давальческих ТМЦ',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  if (s.includes('перемещен') || s.includes('восстановлен')) {
    return {
      work_code: `SKS_MOVE_RESTORE_${tier.tierCode}`,
      work_category: 'Демонтаж и реконструкция',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  if (s.includes('демонтаж') && (s.includes('последующим') || s.includes('последующем'))) {
    return {
      work_code: `SKS_REINSTALL_${tier.tierCode}`,
      work_category: 'Демонтаж и реконструкция',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  if (s.includes('демонтаж')) {
    return {
      work_code: `SKS_DISMANTLE_${tier.tierCode}`,
      work_category: 'Демонтаж и реконструкция',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  if (isOptic) {
    const opticType = (s.includes('om3') && !s.includes('os2')) ? 'OPT_OM3' : 'OPT_OS2';
    return {
      work_code: `${opticType}_${tier.tierCode}`,
      work_category: 'Оптика',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  if (s.includes('скс') || s.includes('5е') || s.includes('5e') || s.includes('порт')) {
    return {
      work_code: `SKS_5E_${tier.tierCode}`,
      work_category: 'СКС',
      work_name_norm: s,
      tier_range: tier.tierRange,
      unit: 'порт',
      min_qty: tier.minQty,
      max_qty: tier.maxQty,
      is_port_work: true
    };
  }

  return {
    work_code: null,
    work_category: 'СМР',
    work_name_norm: s,
    tier_range: 'фиксированный',
    unit: 'шт',
    min_qty: 0,
    max_qty: 999999,
    is_port_work: false
  };
}

// Соответствие заголовков подсекций удалённых НП в листе Сбера именам регионов из 1-й строки
const REMOTE_HEADING_ALIASES = {
  'чита': 'Чита',
  'улан-удэ': 'Улан-Удэ',
  'томск': 'Томск',
  'вологда': 'Вологда',
  'анадырь': 'Анадырь',
  'алтай (барнаул)': 'Барнаул',
  'арахнгельск': 'Архангельск', // опечатка в исходном Excel Сбера
  'архангельск': 'Архангельск',
  'хмао': 'Ханты-Мансийск Сургут',
  'янао (н уренгой, салехард)': 'Н Уренгой Салехард',
  'горно-алтайск': 'Горно-Алтайск',
  'кемерово': 'Кемерово',
  'красноярск': 'Красноярск',
  'мурманск': 'Мурманск',
  'тыва': 'Кызыл',
  'сыктывкар': 'Сыктывкар',
  'петрозаводск': 'Петрозаводск',
  'псков': 'Псков',
  'великий новгород': 'Великий Новгород'
};

function resolveHeadingToRegion(headingText, regionColumns) {
  const clean = cleanCellText(headingText);
  const lower = clean.toLowerCase();
  const mapped = REMOTE_HEADING_ALIASES[lower];
  if (mapped) {
    const foundMapped = regionColumns.find(rc => rc.region.toLowerCase() === mapped.toLowerCase());
    if (foundMapped) return foundMapped;
  }
  const exact = regionColumns.find(rc => rc.region.toLowerCase() === lower);
  if (exact) return exact;
  return regionColumns.find(rc => rc.region.toLowerCase().includes(lower) || lower.includes(rc.region.toLowerCase())) || null;
}

function parseNumericCell(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = cleanCellText(val).replace(/\s+/g, '').replace(',', '.');
  if (!s || s === '-' || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseSberTariffsXlsx(bufferOrPath, options = {}) {
  const customerTag = options.customerTag || 'ПАО Сбербанк';
  const contractTitle = options.contractTitle || 'Контракт Сбербанк 2026 (3 категория)';

  const wb = Buffer.isBuffer(bufferOrPath)
    ? XLSX.read(bufferOrPath, { type: 'buffer' })
    : XLSX.readFile(bufferOrPath);

  const sheetName = wb.SheetNames[0];
  if (!sheetName) {
    throw new Error('В Excel-файле отсутствуют листы');
  }

  const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '' });
  if (!matrix || matrix.length < 4) {
    throw new Error('Файл тарифов не содержит данных (менее 4 строк)');
  }

  const headerRow = matrix[0] || [];
  const contractRow = matrix[1] || [];

  const regionColumns = [];
  for (let colIdx = 1; colIdx < headerRow.length; colIdx++) {
    const regName = cleanCellText(headerRow[colIdx]);
    if (!regName) continue;
    const rawContract = cleanCellText(contractRow[colIdx]) || 'ГК-СБЕР-2026';
    regionColumns.push({
      colIdx,
      region: regName,
      contract_agreement_number: rawContract,
      agreement_id_norm: extractAgreementId(rawContract)
    });
  }

  if (!regionColumns.length) {
    throw new Error('В 1-й строке листа не найдены колонки регионов');
  }

  const flatRows = [];
  let inRemoteSection = false;
  let currentRemoteRegion = null;
  let workItemsCount = 0;
  let distanceCount = 0;
  let remoteCount = 0;

  for (let rIdx = 2; rIdx < matrix.length; rIdx++) {
    const row = matrix[rIdx] || [];
    const col0 = cleanCellText(row[0]);
    if (!col0) continue;

    if (col0.toUpperCase().includes('ЛОГИСТИЧЕСКАЯ СОСТАВЛЯЮЩАЯ')) {
      inRemoteSection = true;
      currentRemoteRegion = null;
      continue;
    }

    if (!inRemoteSection) {
      // Пропускаем информационные примечания (например строку 74 "50000,00 по всем лотам"),
      // где в 1-й регионной колонке нет числа
      const firstPrice = parseNumericCell(row[regionColumns[0].colIdx]);
      if (firstPrice === null) continue;

      const meta = classifyWorkItem(col0, { isRemote: false });
      const isDistance = meta.work_category === 'Логистика (расстояние)';
      if (isDistance) distanceCount++;
      else workItemsCount++;

      for (const rc of regionColumns) {
        const priceVal = parseNumericCell(row[rc.colIdx]);
        if (priceVal === null) continue;
        if (priceVal <= 0 && meta.work_code !== 'ROAD_ADMIN_CENTER') continue;

        flatRows.push({
          customer_tag: customerTag,
          contract_agreement_number: rc.contract_agreement_number,
          agreement_id_norm: rc.agreement_id_norm,
          contract_title: contractTitle,
          region: rc.region,
          work_category: meta.work_category,
          work_code: meta.work_code,
          work_name: col0,
          work_name_norm: meta.work_name_norm,
          tier_range: meta.tier_range,
          unit: meta.unit,
          price: Math.round(priceVal * 100) / 100,
          min_qty: meta.min_qty,
          max_qty: meta.max_qty,
          location_name: null,
          is_remote_location: false,
          recommended_subcontract_price: calculateRecommendedSubPrice(meta.work_category, priceVal)
        });
      }
    } else {
      // Секция удалённых НП: цена хранится во 2-й колонке (индекс 1)
      const priceVal = parseNumericCell(row[1]);
      if (priceVal === null) {
        const resolved = resolveHeadingToRegion(col0, regionColumns);
        if (resolved) {
          currentRemoteRegion = resolved;
        }
        continue;
      }

      if (priceVal <= 0) continue;

      const targetRc = currentRemoteRegion || resolveHeadingToRegion(col0, regionColumns) || regionColumns[0];
      const meta = classifyWorkItem(col0, { isRemote: true });
      remoteCount++;

      flatRows.push({
        customer_tag: customerTag,
        contract_agreement_number: targetRc.contract_agreement_number,
        agreement_id_norm: targetRc.agreement_id_norm,
        contract_title: contractTitle,
        region: targetRc.region,
        work_category: meta.work_category,
        work_code: meta.work_code,
        work_name: `Удаленный НП: ${col0}`,
        work_name_norm: meta.work_name_norm,
        tier_range: meta.tier_range,
        unit: meta.unit,
        price: Math.round(priceVal * 100) / 100,
        min_qty: meta.min_qty,
        max_qty: meta.max_qty,
        location_name: col0,
        is_remote_location: true,
        recommended_subcontract_price: calculateRecommendedSubPrice(meta.work_category, priceVal)
      });
    }
  }

  return {
    regions: regionColumns,
    rows: flatRows,
    stats: {
      regionsCount: regionColumns.length,
      workItemsCount,
      distanceCount,
      remoteCount,
      totalRows: flatRows.length
    }
  };
}

export async function importSberTariffsFromXlsx(dbPool, bufferOrPath, options = {}) {
  await initCustomerTariffsTable(dbPool);
  const parsed = parseSberTariffsXlsx(bufferOrPath, options);
  const { rows, stats } = parsed;
  if (!rows.length) {
    throw new Error('После парсинга Excel-файла не получено ни одной тарифной строки');
  }

  const customerTag = options.customerTag || 'ПАО Сбербанк';
  const client = await dbPool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM customer_tariffs WHERE customer_tag = $1', [customerTag]);

    const BATCH_SIZE = 200;
    const COLS_PER_ROW = 17;
    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batch = rows.slice(i, i + BATCH_SIZE);
      const values = [];
      const placeholders = batch.map((r, idx) => {
        const base = idx * COLS_PER_ROW;
        values.push(
          r.customer_tag,
          r.contract_agreement_number,
          r.agreement_id_norm,
          r.contract_title,
          r.region,
          r.work_category,
          r.work_code,
          r.work_name,
          r.work_name_norm,
          r.tier_range,
          r.unit,
          r.price,
          r.min_qty,
          r.max_qty,
          r.location_name,
          r.is_remote_location,
          r.recommended_subcontract_price
        );
        const ph = [];
        for (let k = 1; k <= COLS_PER_ROW; k++) ph.push(`$${base + k}`);
        return `(${ph.join(', ')})`;
      });

      await client.query(`
        INSERT INTO customer_tariffs (
          customer_tag, contract_agreement_number, agreement_id_norm, contract_title, region,
          work_category, work_code, work_name, work_name_norm, tier_range, unit, price,
          min_qty, max_qty, location_name, is_remote_location, recommended_subcontract_price
        )
        VALUES ${placeholders.join(', ')}
      `, values);
    }

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  return {
    success: true,
    customerTag,
    regionsCount: stats.regionsCount,
    workItemsCount: stats.workItemsCount,
    distanceCount: stats.distanceCount,
    remoteCount: stats.remoteCount,
    totalInserted: rows.length
  };
}

function extractQtyFromTitle(title, fallbackQty = 1) {
  const s = cleanCellText(title);
  if (!s) return Number(fallbackQty) || 1;
  const patterns = [
    /(?:в\s+кол-ве\s*:?\s*|[:\-]\s*)(\d+(?:[.,]\d+)?)\s*(?:шт\.?|порт(?:ов|а)?|компл\.?|усл\.?|волок(?:но|на|он))?\.?\s*$/i,
    /\(\s*(\d+(?:[.,]\d+)?)\s*шт\.?\s*\)\s*$/i
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const q = Number(String(m[1]).replace(',', '.'));
      if (Number.isFinite(q) && q > 0) return q;
    }
  }
  return Number(fallbackQty) || 1;
}

export function parseWorkLinesFromTask(task, taskItems = [], explicitLines = null) {
  if (Array.isArray(explicitLines) && explicitLines.length > 0) {
    return explicitLines
      .map(item => {
        if (typeof item === 'string') {
          return { title: cleanCellText(item), qty: extractQtyFromTitle(item, 1) };
        }
        const title = cleanCellText(item.title || item.work_name || item.raw_title || '');
        const qty = Number(item.qty || 0) > 0 ? Number(item.qty) : extractQtyFromTitle(title, 1);
        return { title, qty };
      })
      .filter(x => x.title);
  }

  const workItems = dedupeWorkTaskItems(
    (Array.isArray(taskItems) ? taskItems : []).filter(
      it => it && (it.work_type || it.title) && isWorkTaskItem(it)
    )
  );
  if (workItems.length > 0) {
    return workItems.map(it => {
      const text = cleanCellText(it.work_type || it.title || '');
      const rawQty = Number(it.quantity ?? it.qty ?? 0);
      return {
        title: text,
        qty: rawQty > 0 ? rawQty : extractQtyFromTitle(text, Number(task?.in_order) || 1)
      };
    });
  }

  const wt = cleanCellText(task?.work_type || '');
  if (!wt) return [];

  const parts = wt.split(/\s*[;\n]+\s*/).map(p => cleanCellText(p)).filter(Boolean);
  const singleFallbackQty = parts.length === 1 ? (Number(task?.in_order) > 0 ? Number(task.in_order) : 1) : 1;
  return parts.map(p => ({
    title: p,
    qty: extractQtyFromTitle(p, singleFallbackQty)
  }));
}

function tokenSimilarity(normA, normB) {
  const toSet = (str) => new Set(
    String(str || '')
      .split(/\s+/)
      .filter(w => w.length >= 2 && !['для', 'или', 'при', 'под', 'без', 'над', 'за'].includes(w))
  );
  const a = toSet(normA);
  const b = toSet(normB);
  if (!a.size || !b.size) return 0;
  let hits = 0;
  for (const w of a) {
    if (b.has(w)) hits++;
  }
  const denom = Math.max(a.size, b.size);
  return hits / denom;
}

export function matchWorkLinesAgainstTariffs(lines, regionTariffs, { totalPortsHint = 0 } = {}) {
  const nonRemoteTariffs = (Array.isArray(regionTariffs) ? regionTariffs : []).filter(t => !t.is_remote_location);
  const byCode = new Map();
  for (const t of nonRemoteTariffs) {
    if (t.work_code && !byCode.has(t.work_code)) {
      byCode.set(t.work_code, t);
    }
  }

  // Вычисляем суммарное число портов по всем портовым строкам (для корректного выбора ценового тира до 48 / 49-96 / 97-144 / 145+)
  let portQtySum = 0;
  for (const ln of lines) {
    const pre = classifyWorkItem(ln.title, { totalPortsHint: 1 });
    if (pre.is_port_work) portQtySum += Number(ln.qty || 0);
  }
  const effectivePortsHint = Math.max(portQtySum, Number(totalPortsHint || 0));

  const matchedLines = [];
  const unmatchedLines = [];
  let smrTotal = 0;

  for (const ln of lines) {
    const qty = Number(ln.qty || 1) > 0 ? Number(ln.qty) : 1;
    const cls = classifyWorkItem(ln.title, { totalPortsHint: effectivePortsHint });
    let tariff = null;
    let matchMethod = 'unmatched';

    if (cls.work_code && byCode.has(cls.work_code)) {
      tariff = byCode.get(cls.work_code);
      matchMethod = 'work_code';
    } else if (cls.work_name_norm) {
      let bestScore = 0;
      let bestTariff = null;
      for (const candidate of nonRemoteTariffs) {
        if (candidate.work_category && candidate.work_category.includes('Логистика')) continue;
        const candNorm = candidate.work_name_norm || normalizeWorkName(candidate.work_name);
        const score = tokenSimilarity(cls.work_name_norm, candNorm);
        if (score > bestScore) {
          bestScore = score;
          bestTariff = candidate;
        }
      }
      if (bestTariff && bestScore >= 0.55) {
        tariff = bestTariff;
        matchMethod = 'normalized_tokens';
      }
    }

    const unitPrice = tariff ? Number(tariff.price || 0) : 0;
    const lineTotal = Math.round(qty * unitPrice * 100) / 100;
    if (tariff) smrTotal += lineTotal;
    else unmatchedLines.push(ln.title);

    matchedLines.push({
      raw_title: ln.title,
      work_name_norm: cls.work_name_norm,
      qty,
      matched: Boolean(tariff),
      match_method: matchMethod,
      work_code: tariff ? tariff.work_code : cls.work_code,
      work_category: tariff ? tariff.work_category : cls.work_category,
      tariff_work_name: tariff ? tariff.work_name : null,
      unit: tariff ? (tariff.unit || cls.unit) : cls.unit,
      unit_price: unitPrice,
      line_total: lineTotal
    });
  }

  return {
    line_items: matchedLines,
    unmatched_lines: unmatchedLines,
    smr_total: Math.round(smrTotal * 100) / 100,
    effective_ports: effectivePortsHint
  };
}
