import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database.js';

const start = '2026-03-10T10:00:00.000Z';
const end = '2026-03-10T11:00:00.000Z';
const session = { client: 1, computer: 1, tariff: 1, start_time: start, end_time: end };
const samples = {
  clients: { name: 'Ирина', phone: '+7 (900) 123-45-67' },
  computers: { number: 7, status: 'free' },
  tariffs: { name: 'Базовый', price_per_hour: 125.5 },
  sessions: session,
};
const patches = {
  clients: { name: 'Анна' },
  computers: { status: 'занят' },
  tariffs: { price_per_hour: 160 },
  sessions: { end_time: '2026-03-10T12:00:00.000Z' },
};
const invalid = {
  clients: [{ name: '  ' }, { name: 7 }, { name: 'А\0Б' }, { phone: 123 }, { phone: 'телефон' }],
  computers: [{ number: '1' }, { number: 0 }, { number: 1.5 }, { status: 'unknown' }],
  tariffs: [{ name: null }, { name: '\0' }, { price_per_hour: -1 }, { price_per_hour: '50' }],
  sessions: [
    { client: '1' }, { computer: -1 }, { tariff: null }, { start_time: 10 },
    { start_time: '2026-02-30T10:00:00Z' }, { end_time: start }, { start_time: end },
  ],
};

async function setup(t, withReferences = false) {
  const db = openDatabase(':memory:');
  const server = createApp(db).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    db.close();
  });
  const origin = 'http://127.0.0.1:' + server.address().port;

  async function request(method, path, status, body) {
    const response = await fetch(origin + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, status, `${method} ${path} → ${response.status} ${text}`);
    if (status === 204) return assert.equal(text, '');
    assert.match(response.headers.get('content-type'), /application\/json/);
    const result = JSON.parse(text);
    if (status >= 400) assert.ok(result.error);
    if (status === 201) assert.equal(response.headers.get('location'), path + '/' + result.id);
    return result;
  }

  if (withReferences) {
    for (const resource of ['clients', 'computers', 'tariffs']) {
      await request('POST', '/api/' + resource, 201, samples[resource]);
    }
  }
  return { request, db };
}

for (const [resource, fields] of Object.entries(samples)) {
  const path = '/api/' + resource;
  const item = path + '/1';

  test(resource + ' — создание, обе выборки, частичное обновление и мягкое удаление', async t => {
    const { request, db } = await setup(t, resource === 'sessions');
    assert.deepEqual(await request('GET', path, 200), []);
    const created = await request('POST', path, 201, fields);
    assert.deepEqual(created, { id: 1, ...fields });
    assert.deepEqual(await request('GET', item, 200), created);
    assert.deepEqual(await request('GET', path, 200), [created]);

    const changed = await request('PATCH', item, 200, patches[resource]);
    assert.deepEqual(changed, { ...created, ...patches[resource] });
    assert.deepEqual(await request('GET', item, 200), changed);

    await request('DELETE', item, 204);
    assert.deepEqual(await request('GET', path, 200), []);
    await request('GET', item, 404);
    await request('PATCH', item, 404, patches[resource]);
    await request('DELETE', item, 404);
    const row = db.prepare(`SELECT deleted_at FROM ${resource} WHERE id = 1`).get();
    assert.ok(row.deleted_at);
  });

  test(resource + ' — ошибки POST и PATCH не меняют данные', async t => {
    const { request } = await setup(t, resource === 'sessions');
    const created = await request('POST', path, 201, fields);
    for (const body of [undefined, {}, [], null]) {
      await request('POST', path, 400, body);
      await request('PATCH', item, 400, body);
    }
    for (const patch of [...invalid[resource], { id: 10 }, { deleted_at: null }, { extra: 1 }]) {
      await request('POST', path, 400, { ...fields, ...patch });
      await request('PATCH', item, 400, patch);
    }
    assert.deepEqual(await request('GET', path, 200), [created]);
  });
}

test('Список маршрутов, неизвестный путь, некорректный JSON и идентификатор', async t => {
  const { request } = await setup(t);
  const resources = Object.keys(samples).map(key => '/api/' + key);
  assert.deepEqual(await request('GET', '/', 200), { resources });
  assert.deepEqual(await request('GET', '/api', 200), { resources });
  await request('GET', '/api/unknown', 404);
  await request('POST', '/api/clients', 400, '{"name":');
  for (const id of ['0', '-1', '1.2', '1abc', '9007199254740992']) {
    await request('GET', '/api/clients/' + id, 400);
    await request('PATCH', '/api/clients/' + id, 400, patches.clients);
    await request('DELETE', '/api/clients/' + id, 400);
  }
});

test('Номер компьютера уникален среди неудалённых записей', async t => {
  const { request } = await setup(t);
  const first = await request('POST', '/api/computers', 201, { number: 1 });
  assert.equal(first.status, 'free');
  await request('POST', '/api/computers', 409, { number: 1 });
  const second = await request('POST', '/api/computers', 201, { number: 2 });
  await request('PATCH', '/api/computers/2', 409, { number: 1 });
  await request('DELETE', '/api/computers/1', 204);
  const third = await request('POST', '/api/computers', 201, { number: 1 });
  assert.deepEqual(await request('GET', '/api/computers', 200), [second, third]);
});

test('Ссылки сеанса защищены и при мягком удалении, и на уровне SQLite', async t => {
  const { request, db } = await setup(t, true);
  const saved = await request('POST', '/api/sessions', 201, session);
  const parents = ['clients', 'computers', 'tariffs'];
  for (const table of parents) {
    await request('DELETE', '/api/' + table + '/1', 409);
    assert.throws(() => db.exec(`DELETE FROM ${table} WHERE id = 1`), /FOREIGN KEY/);
    await request('GET', '/api/' + table + '/1', 200);
  }
  assert.deepEqual(await request('GET', '/api/sessions/1', 200), saved);
  await request('DELETE', '/api/sessions/1', 204);
  for (const table of parents) {
    await request('DELETE', '/api/' + table + '/1', 204);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Нельзя создать или изменить сеанс со ссылкой на отсутствующую или удалённую запись', async t => {
  const { request } = await setup(t, true);
  const saved = await request('POST', '/api/sessions', 201, session);
  const other = { client: samples.clients, computer: { number: 8 }, tariff: samples.tariffs };
  for (const [field, data] of Object.entries(other)) {
    const path = '/api/' + field + 's';
    const created = await request('POST', path, 201, data);
    await request('DELETE', path + '/' + created.id, 204);
    for (const id of [created.id, 999]) {
      await request('POST', '/api/sessions', 400, { ...session, [field]: id });
      await request('PATCH', '/api/sessions/1', 400, { [field]: id });
    }
  }
  assert.deepEqual(await request('GET', '/api/sessions', 200), [saved]);
});

test('Открытие, перенос, завершение и удаление сеанса меняют занятость атомарно', async t => {
  const { request } = await setup(t, true);
  const status = async id => (await request('GET', '/api/computers/' + id, 200)).status;
  await request('POST', '/api/computers', 201, { number: 8, status: 'занят' });
  const opened = await request('POST', '/api/sessions', 201, {
    client: 1, computer: 1, tariff: 1, start_time: '2026-03-10T12:00:00+02:00',
  });
  assert.equal(opened.start_time, start);
  assert.equal(opened.end_time, null);
  assert.equal(await status(1), 'занят');
  await request('PATCH', '/api/computers/1', 409, { status: 'free' });

  // Неудачный перенос на занятое место должен откатить освобождение первого места.
  await request('PATCH', '/api/sessions/1', 409, { computer: 2 });
  assert.equal(await status(1), 'занят');
  assert.equal(await status(2), 'занят');
  assert.deepEqual(await request('GET', '/api/sessions/1', 200), opened);

  await request('PATCH', '/api/computers/2', 200, { status: 'free' });
  await request('PATCH', '/api/sessions/1', 200, { computer: 2 });
  assert.equal(await status(1), 'free');
  assert.equal(await status(2), 'занят');
  await request('PATCH', '/api/sessions/1', 200, { end_time: end });
  assert.equal(await status(2), 'free');
  await request('PATCH', '/api/sessions/1', 200, { end_time: null });
  assert.equal(await status(2), 'занят');
  await request('DELETE', '/api/sessions/1', 204);
  assert.equal(await status(2), 'free');
});

test('На одном компьютере разрешены соседние сеансы, пересечения запрещены', async t => {
  const { request } = await setup(t, true);
  await request('POST', '/api/sessions', 201, session);
  await request('POST', '/api/sessions', 409, { ...session, end_time: null });
  const next = { ...session, start_time: end, end_time: null };
  await request('POST', '/api/sessions', 201, next);
  await request('PATCH', '/api/sessions/1', 409, { end_time: '2026-03-10T11:01:00Z' });
  await request('DELETE', '/api/sessions/1', 204);
  assert.equal((await request('GET', '/api/computers/1', 200)).status, 'занят');
  await request('POST', '/api/sessions', 201, session);
});
