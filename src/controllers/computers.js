import { z } from 'zod';
import { createCrudController, restrictSessionReference } from '../crud.js';
import { ApiError } from '../errors.js';

const schema = z.strictObject({
  number: z.int().positive(),
  status: z.enum(['free', 'занят']).default('free'),
});

export function computersController(db) {
  const duplicate = db.prepare(`
    SELECT 1 FROM computers WHERE number = ? AND id != ? AND deleted_at IS NULL
  `);
  const activeSession = db.prepare(`
    SELECT 1 FROM sessions WHERE computer = ? AND end_time IS NULL AND deleted_at IS NULL
  `);

  return createCrudController(db, {
    table: 'computers',
    schema,
    beforeSave(data, current) {
      if (duplicate.get(data.number, current?.id ?? 0)) {
        throw new ApiError(409, 'Компьютер с таким номером уже существует');
      }
      if (current && data.status === 'free' && activeSession.get(current.id)) {
        throw new ApiError(409, 'Сначала завершите сеанс на этом компьютере');
      }
    },
    beforeDelete: restrictSessionReference(db, 'computer'),
  });
}
