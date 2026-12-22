import { z } from 'zod';
import { createCrudController, restrictSessionReference } from '../crud.js';
import { name, phone } from '../fields.js';

export function clientsController(db) {
  return createCrudController(db, {
    table: 'clients',
    schema: z.strictObject({ name, phone }),
    beforeDelete: restrictSessionReference(db, 'client'),
  });
}
