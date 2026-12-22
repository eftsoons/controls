import { z } from 'zod';

export const name = z.string().trim().min(1)
  .refine(value => !value.includes('\0'), 'Текст содержит нулевой символ');

export const phone = z.string().trim().refine(
  value => /^\+?\d{3,15}$/.test(value.replace(/[ ()-]/g, '')),
  'Укажите телефон из 3–15 цифр. Допустимы + в начале, пробелы, скобки и дефисы',
);

// Единый формат UTC позволяет сравнивать время в SQLite как текст.
export const timestamp = z.string().trim()
  .transform(value => value.replace(' ', 'T').replace(/(T\d\d:\d\d)(?=Z|[+-]|$)/, '$1:00'))
  .pipe(z.iso.datetime({ offset: true, local: true }))
  .transform(value => {
    const hasZone = /(?:Z|[+-]\d\d:\d\d)$/.test(value);
    return new Date(hasZone ? value : value + 'Z').toISOString();
  });
