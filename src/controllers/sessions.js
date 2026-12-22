import { z } from 'zod';
import { createCrudController } from '../crud.js';
import { ApiError } from '../errors.js';
import { timestamp } from '../fields.js';

const schema = z.strictObject({
  client: z.int().positive(),
  computer: z.int().positive(),
  tariff: z.int().positive(),
  start_time: timestamp,
  end_time: timestamp.nullable().default(null),
}).refine(data => data.end_time === null || data.end_time > data.start_time, {
  path: ['end_time'],
  message: 'Время окончания должно быть позже начала сеанса',
});

function activeComputer(session) {
  return session?.end_time === null ? session.computer : null;
}

export function sessionsController(db) {
  const client = db.prepare('SELECT 1 FROM clients WHERE id = ? AND deleted_at IS NULL');
  const computer = db.prepare('SELECT 1 FROM computers WHERE id = ? AND deleted_at IS NULL');
  const tariff = db.prepare('SELECT 1 FROM tariffs WHERE id = ? AND deleted_at IS NULL');
  const overlap = db.prepare(`
    SELECT 1 FROM sessions
    WHERE computer = :computer AND id != :id AND deleted_at IS NULL
      AND (end_time IS NULL OR end_time > :start)
      AND (:end IS NULL OR start_time < :end)
    LIMIT 1
  `);
  const release = db.prepare("UPDATE computers SET status = 'free' WHERE id = ?");
  const occupy = db.prepare("UPDATE computers SET status = 'занят' WHERE id = ? AND status = 'free'");

  function syncStatus(previous, next) {
    const from = activeComputer(previous);
    const to = activeComputer(next);
    if (from === to) return;
    if (from) release.run(from);
    if (to && !occupy.run(to).changes) {
      throw new ApiError(409, 'Компьютер занят');
    }
  }

  return createCrudController(db, {
    table: 'sessions',
    schema,
    beforeSave(data, current) {
      if (!client.get(data.client)) throw new ApiError(400, 'Клиент не найден');
      if (!computer.get(data.computer)) throw new ApiError(400, 'Компьютер не найден');
      if (!tariff.get(data.tariff)) throw new ApiError(400, 'Тариф не найден');
      if (overlap.get({
        id: current?.id ?? 0,
        computer: data.computer,
        start: data.start_time,
        end: data.end_time,
      })) {
        throw new ApiError(409, 'На этом компьютере уже есть сеанс в указанное время');
      }
      syncStatus(current, data);
    },
    beforeDelete: current => syncStatus(current, null),
  });
}
