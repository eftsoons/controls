import { z } from 'zod';

z.config(z.locales.ru());

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function handleError(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof ApiError) {
    return res.status(error.status).json({ error: error.message });
  }
  if (error instanceof z.ZodError) {
    const details = error.issues.map(({ path, message }) => ({
      field: path.join('.') || 'body',
      message,
    }));
    return res.status(400).json({ error: 'Некорректные данные', details });
  }
  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Некорректный JSON' });
  }
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: 'Некорректный запрос' });
  }
  console.error(error);
  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
}
