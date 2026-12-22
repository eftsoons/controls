import { z } from 'zod';
import { createCrudController, restrictSessionReference } from '../crud.js';
import { name } from '../fields.js';

const schema = z.strictObject({
  name,
  price_per_hour: z.number().positive(),
});

export function tariffsController(db) {
  return createCrudController(db, {
    table: 'tariffs',
    schema,
    beforeDelete: restrictSessionReference(db, 'tariff'),
  });
}
