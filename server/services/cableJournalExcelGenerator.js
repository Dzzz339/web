import xlsxPkg from 'xlsx';
import { pool } from '../config/db.js';
import { getTaskGroupInfo } from './helpers.js';

const XLSX = xlsxPkg.default || xlsxPkg;

/**
 * Сервис генерации эталонного Кабельного Журнала (КЖ) и Протокола измерений Fluke в Excel
 * Реализует структуру KZh.xlsx Алексея и разделение документов.
 */

// 1. Генерация Кабельного журнала по эталону KZh.xlsx
export async function generateCableJournalExcel(taskId, customPool = null) {
  const activePool = customPool || pool;
  const grp = await getTaskGroupInfo(activePool, taskId);
  const rootId = grp ? grp.rootId : taskId;
  const groupIds = grp ? grp.groupIds : [taskId];
  const task = (grp && grp.groupTasks.find(t => t.id === rootId)) || (grp && grp.task) || { id: rootId };

  const { rows: ports } = await activePool.query(`
    SELECT p.*, COALESCE(NULLIF(TRIM(p.contractor_name), ''), t.contractor, '') AS resolved_contractor_name
    FROM task_ports p
    LEFT JOIN tasks t ON t.id = COALESCE(p.source_task_id, p.task_id)
    WHERE p.task_id = ANY($1::text[])
    ORDER BY p.id ASC
  `, [groupIds]);

  const wsData = [];

  // Заголовок листа
  wsData.push([
    '№ п/п',
    'Исполнитель',
    'Шкаф (начало линии)',
    'Юнит',
    'Этаж шкафа',
    'ПП №',
    'ПП порт',
    'Маркировка линии',
    'Марка кабеля',
    'Длина линии, м',
    'Корпус / этаж',
    'Окончание линии (РМ)',
    'Маркировка розетки РМ',
    'Подтверждено монтажником',
    'Статус теста',
    'Примечание'
  ]);

  ports.forEach((p, idx) => {
    const cableLength = p.cable_length === null || p.cable_length === undefined || p.cable_length === '' ? '' : Number(p.cable_length);
    wsData.push([
      idx + 1,
      p.resolved_contractor_name ?? '',
      p.cabinet ?? '',
      p.unit ?? '',
      p.floor ?? '',
      p.patch_panel ?? '',
      p.port_number ?? '',
      p.marking ?? '',
      p.cable_mark ?? '',
      Number.isFinite(cableLength) ? cableLength : '',
      p.building ?? '',
      p.room ?? '',
      p.outlet_marking ?? '',
      '',
      p.testing_status ?? '',
      p.notes ?? ''
    ]);
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  ws['!cols'] = [
    { wch: 6 },   // №
    { wch: 24 },  // Исполнитель
    { wch: 28 },  // Шкаф
    { wch: 8 },   // Юнит
    { wch: 10 },  // Этаж шкафа
    { wch: 8 },   // ПП №
    { wch: 9 },   // Порт ПП
    { wch: 14 },  // Маркировка линии
    { wch: 25 },  // Марка кабеля
    { wch: 14 },  // Длина
    { wch: 14 },  // Корпус / этаж
    { wch: 24 },  // Окончание линии
    { wch: 18 },  // Маркировка РМ
    { wch: 16 },  // Подтверждено
    { wch: 12 },  // Тест
    { wch: 20 }   // Примечание
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Кабельный журнал');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

// 2. Генерация официального Протокола испытаний Fluke MS2-100
export async function generateFlukeProtocolExcel(taskId, customPool = null) {
  const activePool = customPool || pool;
  const grp = await getTaskGroupInfo(activePool, taskId);
  const rootId = grp ? grp.rootId : taskId;
  const groupIds = grp ? grp.groupIds : [taskId];
  const task = (grp && grp.groupTasks.find(t => t.id === rootId)) || (grp && grp.task) || { id: rootId };

  const { rows: ports } = await activePool.query(`
    SELECT * FROM task_ports
    WHERE task_id = ANY($1::text[])
    ORDER BY id ASC
  `, [groupIds]);

  const wsData = [];

  // Шапка протокола
  wsData.push(['ПРОТОКОЛ ИЗМЕРЕНИЙ ПАРАМЕТРОВ КАБЕЛЬНЫХ ЛИНИЙ СКС']);
  wsData.push([`Объект: ${task.title || task.address || ''}`]);
  wsData.push([`Заказчик: ${task.customer || ''} | Договор / Заказ-наряд №: ${task.id}`]);
  wsData.push([]);

  // Заголовки таблицы
  wsData.push([
    '№ п/п',
    'Маркировка линии',
    'Шкаф (кросс)',
    'Патч-панель',
    'Порт ПП',
    'Розетка РМ',
    'Тип линии',
    'Длина (м)',
    'Схема разводки (Wiremap)',
    'Результат теста',
    'Статус линии',
    'Оператор'
  ]);

  ports.forEach((p, idx) => {
    const cableLength = p.cable_length === null || p.cable_length === undefined || p.cable_length === '' ? '' : Number(p.cable_length);
    wsData.push([
      idx + 1,
      p.marking ?? '',
      p.cabinet ?? '',
      p.patch_panel ?? '',
      p.port_number ?? '',
      p.outlet_marking ?? '',
      p.line_type ?? '',
      Number.isFinite(cableLength) ? cableLength : '',
      p.wiremap ?? p.wire_map ?? p.crimping ?? '',
      p.testing_status ?? '',
      p.line_status ?? '',
      p.operator ?? ''
    ]);
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(wsData);

  ws['!cols'] = [
    { wch: 6 },   // №
    { wch: 16 },  // Маркировка
    { wch: 14 },  // Шкаф
    { wch: 12 },  // ПП
    { wch: 9 },   // Порт
    { wch: 16 },  // Розетка
    { wch: 18 },  // Тип
    { wch: 12 },  // Длина
    { wch: 34 },  // Wiremap
    { wch: 14 },  // Результат
    { wch: 22 },  // Статус
    { wch: 22 }   // Оператор
  ];

  XLSX.utils.book_append_sheet(wb, ws, 'Протокол измерений');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

export const generateMeasurementProtocolExcel = generateFlukeProtocolExcel;
