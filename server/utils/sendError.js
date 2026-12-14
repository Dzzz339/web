export function sendError(res, err, fallbackStatus = 500) {
  console.error('[API Error]:', err);
  if (res.headersSent) return;

  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Размер запроса превышает допустимый лимит' });
  }
  if (err && err.status) {
    return res.status(err.status).json({ error: err.message || 'Ошибка запроса' });
  }

  const pgMap = {
    '23505': [409, 'Запись уже существует'],
    '23503': [409, 'Нарушена связь с другими данными'],
    '23502': [400, 'Не заполнено обязательное поле'],
    '22P02': [400, 'Некорректные данные'],
    '22003': [400, 'Число вне допустимого диапазона']
  };

  if (err && err.code && pgMap[err.code]) {
    const [code, msg] = pgMap[err.code];
    return res.status(code).json({ error: msg });
  }

  return res.status(fallbackStatus).json({ error: 'Внутренняя ошибка сервера' });
}
