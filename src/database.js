import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const schema = readFileSync(
  new URL("./databaseSchema.sql", import.meta.url),
  "utf8",
);
const defaultFile = fileURLToPath(
  new URL("../database.sqlite", import.meta.url),
);

export function openDatabase(filename = defaultFile) {
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(schema);
  return db;
}

// Проверка связей и изменение записей выполняются под одной блокировкой записи.
export function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
