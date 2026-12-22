import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

const startTime = '2026-03-10T10:00:00.000Z';
const endTime = '2026-03-10T11:00:00.000Z';
const sessionData = { client: 1, computer: 1, tariff: 1, start_time: startTime, end_time: endTime };
const validPayloads = {
  clients: { name: 'Ирина', phone: '+7 (900) 123-45-67' },
  computers: { number: 7, status: 'free' },
  tariffs: { name: 'Базовый', price_per_hour: 125.5 },
  sessions: sessionData,
};
const partialUpdates = {
  clients: { name: 'Анна' },
  computers: { status: 'занят' },
  tariffs: { price_per_hour: 160 },
  sessions: { end_time: '2026-03-10T12:00:00.000Z' },
};
const invalidPayloads = {
  clients: [{ name: '  ' }, { name: 7 }, { name: 'А\0Б' }, { phone: 123 }, { phone: 'телефон' }],
  computers: [{ number: '1' }, { number: 0 }, { number: 1.5 }, { status: 'unknown' }],
  tariffs: [{ name: null }, { name: '\0' }, { price_per_hour: -1 }, { price_per_hour: '50' }],
  sessions: [
    { client: '1' }, { computer: -1 }, { tariff: null }, { start_time: 10 },
    { start_time: '2026-02-30T10:00:00Z' }, { end_time: startTime }, { start_time: endTime },
  ],
};

async function launchServer(t, seedReferences = false) {
  const db = openDatabase(':memory:');
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;

  async function callApi(method, path, expectedStatus, body) {
    const response = await fetch(origin + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, expectedStatus, `${method} ${path} → ${response.status} ${text}`);
    if (expectedStatus === 204) return assert.equal(text, '');
    assert.match(response.headers.get('content-type'), /application\/json/);
    const result = JSON.parse(text);
    if (expectedStatus >= 400) assert.ok(result.error);
    if (expectedStatus === 201) assert.equal(response.headers.get('location'), path + '/' + result.id);
    return result;
  }

  if (seedReferences) {
    for (const resource of ['clients', 'computers', 'tariffs']) {
      await callApi('POST', '/' + resource, 201, validPayloads[resource]);
    }
  }
  return { request: callApi, db };
}

for (const [resource, fields] of Object.entries(validPayloads)) {
  const path = '/' + resource;
  const item = path + '/1';

  test(resource + ' — добавление записи, чтение списка и объекта, точечное изменение и мягкое удаление', async t => {
    const { request, db } = await launchServer(t, resource === 'sessions');
    assert.deepEqual(await request('GET', path, 200), []);
    const created = await request('POST', path, 201, fields);
    assert.deepEqual(created, { id: 1, ...fields });
    assert.deepEqual(await request('GET', item, 200), created);
    assert.deepEqual(await request('GET', path, 200), [created]);

    const changed = await request('PATCH', item, 200, partialUpdates[resource]);
    assert.deepEqual(changed, { ...created, ...partialUpdates[resource] });
    assert.deepEqual(await request('GET', item, 200), changed);

    await request('DELETE', item, 204);
    assert.deepEqual(await request('GET', path, 200), []);
    await request('GET', item, 404);
    await request('PATCH', item, 404, partialUpdates[resource]);
    await request('DELETE', item, 404);
    const row = db.prepare(`SELECT deleted_at FROM ${resource} WHERE id = 1`).get();
    assert.ok(row.deleted_at);
  });

  test(resource + ' — неудачные POST и PATCH оставляют данные без изменений', async t => {
    const { request } = await launchServer(t, resource === 'sessions');
    const created = await request('POST', path, 201, fields);
    for (const body of [undefined, {}, [], null]) {
      await request('POST', path, 400, body);
      await request('PATCH', item, 400, body);
    }
    for (const patch of [...invalidPayloads[resource], { id: 10 }, { deleted_at: null }, { extra: 1 }]) {
      await request('POST', path, 400, { ...fields, ...patch });
      await request('PATCH', item, 400, patch);
    }
    assert.deepEqual(await request('GET', path, 200), [created]);
  });
}

test('Корневой маршрут, несуществующий путь, битый JSON и недопустимые идентификаторы', async t => {
  const { request } = await launchServer(t);
  const resources = Object.keys(validPayloads).map(key => '/' + key);
  assert.deepEqual(await request('GET', '/', 200), { resources });
  await request('GET', '/api', 404);
  await request('GET', '/unknown', 404);
  await request('POST', '/clients', 400, '{"name":');
  for (const id of ['0', '-1', '1.2', '1abc', '9007199254740992']) {
    await request('GET', '/clients/' + id, 400);
    await request('PATCH', '/clients/' + id, 400, partialUpdates.clients);
    await request('DELETE', '/clients/' + id, 400);
  }
});

test('Уникальность номера компьютера среди активных записей', async t => {
  const { request } = await launchServer(t);
  const first = await request('POST', '/computers', 201, { number: 1 });
  assert.equal(first.status, 'free');
  await request('POST', '/computers', 409, { number: 1 });
  const second = await request('POST', '/computers', 201, { number: 2 });
  await request('PATCH', '/computers/2', 409, { number: 1 });
  await request('DELETE', '/computers/1', 204);
  const third = await request('POST', '/computers', 201, { number: 1 });
  assert.deepEqual(await request('GET', '/computers', 200), [second, third]);
});

test('Защита ссылок сеанса: мягкое удаление через API и ограничения SQLite', async t => {
  const { request, db } = await launchServer(t, true);
  const saved = await request('POST', '/sessions', 201, sessionData);
  const parents = ['clients', 'computers', 'tariffs'];
  for (const table of parents) {
    await request('DELETE', '/' + table + '/1', 409);
    assert.throws(() => db.exec(`DELETE FROM ${table} WHERE id = 1`), /FOREIGN KEY/);
    await request('GET', '/' + table + '/1', 200);
  }
  assert.deepEqual(await request('GET', '/sessions/1', 200), saved);
  await request('DELETE', '/sessions/1', 204);
  for (const table of parents) {
    await request('DELETE', '/' + table + '/1', 204);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Сеанс не допускает ссылки на несуществующие либо удалённые записи', async t => {
  const { request } = await launchServer(t, true);
  const saved = await request('POST', '/sessions', 201, sessionData);
  const other = { client: validPayloads.clients, computer: { number: 8 }, tariff: validPayloads.tariffs };
  for (const [field, data] of Object.entries(other)) {
    const resourcePath = '/' + field + 's';
    const created = await request('POST', resourcePath, 201, data);
    await request('DELETE', resourcePath + '/' + created.id, 204);
    for (const id of [created.id, 999]) {
      await request('POST', '/sessions', 400, { ...sessionData, [field]: id });
      await request('PATCH', '/sessions/1', 400, { [field]: id });
    }
  }
  assert.deepEqual(await request('GET', '/sessions', 200), [saved]);
});

test('Открытие, перемещение, закрытие и удаление сеанса атомарно обновляют занятость компьютеров', async t => {
  const { request } = await launchServer(t, true);
  const status = async id => (await request('GET', '/computers/' + id, 200)).status;
  await request('POST', '/computers', 201, { number: 8, status: 'занят' });
  const opened = await request('POST', '/sessions', 201, {
    client: 1, computer: 1, tariff: 1, start_time: '2026-03-10T12:00:00+02:00',
  });
  assert.equal(opened.start_time, startTime);
  assert.equal(opened.end_time, null);
  assert.equal(await status(1), 'занят');
  await request('PATCH', '/computers/1', 409, { status: 'free' });

  // При неудачном переносе на занятый компьютер освобождение исходного места откатывается.
  await request('PATCH', '/sessions/1', 409, { computer: 2 });
  assert.equal(await status(1), 'занят');
  assert.equal(await status(2), 'занят');
  assert.deepEqual(await request('GET', '/sessions/1', 200), opened);

  await request('PATCH', '/computers/2', 200, { status: 'free' });
  await request('PATCH', '/sessions/1', 200, { computer: 2 });
  assert.equal(await status(1), 'free');
  assert.equal(await status(2), 'занят');
  await request('PATCH', '/sessions/1', 200, { end_time: endTime });
  assert.equal(await status(2), 'free');
  await request('PATCH', '/sessions/1', 200, { end_time: null });
  assert.equal(await status(2), 'занят');
  await request('DELETE', '/sessions/1', 204);
  assert.equal(await status(2), 'free');
});

test('Соседние сеансы на одном компьютере допустимы, а пересекающиеся — нет', async t => {
  const { request } = await launchServer(t, true);
  await request('POST', '/sessions', 201, sessionData);
  await request('POST', '/sessions', 409, { ...sessionData, end_time: null });
  const next = { ...sessionData, start_time: endTime, end_time: null };
  await request('POST', '/sessions', 201, next);
  await request('PATCH', '/sessions/1', 409, { end_time: '2026-03-10T11:01:00Z' });
  await request('DELETE', '/sessions/1', 204);
  assert.equal((await request('GET', '/computers/1', 200)).status, 'занят');
  await request('POST', '/sessions', 201, sessionData);
});
