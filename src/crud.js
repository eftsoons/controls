import { Router } from "express";
import { transaction } from "./database.js";
import { ApiError } from "./errors.js";

export function restrictSessionReference(db, field) {
  const linked = db.prepare(`
    SELECT 1 FROM sessions WHERE ${field} = ? AND deleted_at IS NULL LIMIT 1
  `);
  return ({ id }) => {
    if (linked.get(id)) {
      throw new ApiError(409, "Запись используется в сеансе");
    }
  };
}

export function createCrudController(
  db,
  { table, schema, beforeSave, beforeDelete },
) {
  const router = Router();

  // Имена таблиц и полей задают контроллеры. Данные запроса передаются параметрами.
  const fields = Object.keys(schema.shape);
  const columns = fields.join(", ");
  const params = fields.map((field) => ":" + field).join(", ");
  const assignments = fields.map((field) => `${field} = :${field}`).join(", ");
  const select = `SELECT id, ${columns} FROM ${table} WHERE deleted_at IS NULL`;
  const list = db.prepare(`${select} ORDER BY id`);
  const find = db.prepare(`${select} AND id = ?`);
  const insert = db.prepare(`
    INSERT INTO ${table} (${columns}) VALUES (${params}) RETURNING id, ${columns}
  `);
  const update = db.prepare(`
    UPDATE ${table} SET ${assignments}
    WHERE id = :id AND deleted_at IS NULL RETURNING id, ${columns}
  `);
  const remove = db.prepare(`
    UPDATE ${table} SET deleted_at = CURRENT_TIMESTAMP WHERE id = ? AND deleted_at IS NULL
  `);

  function getById(value) {
    const id = Number(value);
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) {
      throw new ApiError(400, "ID должен быть положительным целым числом");
    }
    const record = find.get(id);
    if (!record) throw new ApiError(404, "Запись не найдена");
    return record;
  }

  router.get("/", (req, res) => res.json(list.all()));
  router.get("/:id", (req, res) => res.json(getById(req.params.id)));

  router.post("/", (req, res) => {
    const data = schema.parse(req.body);
    const record = transaction(db, () => {
      beforeSave?.(data);
      return insert.get(data);
    });
    res.location(`${req.baseUrl}/${record.id}`).status(201).json(record);
  });

  router.patch("/:id", (req, res) => {
    const patch = req.body;
    if (
      !patch ||
      typeof patch !== "object" ||
      Array.isArray(patch) ||
      !Object.keys(patch).length
    ) {
      throw new ApiError(
        400,
        "Передайте непустой объект с полями для изменения",
      );
    }
    const record = transaction(db, () => {
      const current = getById(req.params.id);
      const { id, ...fields } = current;
      // Проверяем всю запись, даже если изменилось только одно из двух полей времени.
      const data = schema.parse({ ...fields, ...patch });
      beforeSave?.(data, current);
      return update.get({ id, ...data });
    });
    res.json(record);
  });

  router.delete("/:id", (req, res) => {
    transaction(db, () => {
      const record = getById(req.params.id);
      beforeDelete?.(record);
      remove.run(record.id);
    });
    res.status(204).end();
  });

  return router;
}
