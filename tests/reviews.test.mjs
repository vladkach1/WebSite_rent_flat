import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const key = () => randomUUID().replaceAll('-', '');
const review = () => ({
  author: 'Тест', content: 'Проверка ' + key().replaceAll(/\d/g, 'x'), rating: 4, apartmentId: '293175', requestKey: key()
});

async function start(t, legacy = false, password = '') {
  const temp = mkdtempSync(join(tmpdir(), 'doma-reviews-'));
  const path = join(temp, 'db.sqlite');
  const env = { ...process.env, HOST: '127.0.0.1', PORT: '0', REVIEW_DB_PATH: path, PUBLIC_SITE_URL: 'https://example.test/' };
  env.OWNER_PASSWORD = password;
  if (legacy) {
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE reviews (id INTEGER PRIMARY KEY, request_key TEXT NOT NULL UNIQUE,
      author TEXT NOT NULL, rating INTEGER NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL) STRICT`);
    const insert = db.prepare('INSERT INTO reviews (request_key, author, rating, content, created_at) VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < 21; i++) insert.run(key(), 'Гость', 5, 'Отзыв ' + i, '2026-01-01');
    db.close();
  }
  const server = spawn(process.execPath, ['server.mjs'], { cwd, env, windowsHide: true });
  t.after(async () => {
    if (server.exitCode === null && server.signalCode === null) {
      const closed = once(server, 'close');
      server.kill();
      await closed;
    }
    unlinkSync(path);
    rmdirSync(temp);
  });
  const [message] = await once(server.stdout, 'data');
  const base = 'http://' + message.toString().match(/127\.0\.0\.1:\d+/)[0] + '/api/reviews';
  const admin = (...args) => spawnSync(process.execPath, ['review-admin.mjs', ...args], { cwd, env, encoding: 'utf8', windowsHide: true });
  const api = async (suffix = '', body, expected = 200) => {
    const response = await fetch(base + suffix, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json();
    assert.equal(response.status, expected, JSON.stringify(data));
    return data;
  };
  return { api, admin, base };
}

test('Панель закрыта без настроенного пароля', async t => {
  const { base } = await start(t);
  const res = await fetch(new URL('/api/owner', base), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 503);
});

test('Панель владельца проверяет доступ, модерирует и создаёт одноразовое приглашение', async t => {
  const password = key();
  const { api, base } = await start(t, false, password);
  const url = new URL('/api/owner', base);
  let cookie = '';
  async function send(action, data = {}, status = 200, origin = url.origin) {
    const response = await fetch(url, { method: 'POST',
      headers: { origin, cookie, 'X-Owner-Panel': '1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...data }) });
    assert.equal(response.status, status);
    if (action === 'login' && response.ok) {
      const field = response.headers.get('set-cookie');
      assert.match(field, /HttpOnly; SameSite=Strict/);
      cookie = field.split(';')[0];
    }
    return response.json();
  }
  for (const action of ['list','reply','hide','restore','resolve','invite']) await send(action, {}, 401);
  await send('login', { password: 'wrong' }, 401);
  await send('login', { password });
  await send('list', {}, 403, 'https://other.test');
  const { id } = await api('', review(), 201);
  await api('/' + id + '/reports', { reason: 'spam' });
  assert.equal((await send('list', { filter: 'reports' })).rows[0].id, id);
  await send('resolve', { id });
  assert.equal((await send('list')).counts.reports, 0);
  await send('reply', { id, text: 'Спасибо!' });
  assert.equal((await api()).reviews[0].reply, 'Спасибо!');
  await send('hide', { id });
  assert.equal((await api()).summary.count, 0);
  assert.equal((await send('list', { filter: 'hidden' })).rows[0].id, id);
  await send('restore', { id });
  assert.equal((await api()).summary.count, 1);
  const input = { apartment: '293175', departure: '2025-01-15', reference: 'RC-16' };
  const { link } = await send('invite', input);
  const token = new URL(link).hash.slice(6);
  assert.equal((await api('', { ...review(), token }, 201)).verified, 1);
  await send('invite', input, 409);
  await send('logout');
  await send('list', {}, 401);
  for (const name of ['owner.html', 'owner.css', 'owner.js']) assert.equal((await fetch(new URL('/'+name, base))).status, 200);
  assert.equal((await fetch(new URL('/owner.mjs', base))).status, 404);
});

test('Обновление с версии 1.3 сохраняет данные и пагинацию', async t => {
  const { api } = await start(t, true);
  const page = await api();
  assert.equal(page.summary.count, 21);
  assert.equal(page.reviews.length, 20);
  assert.ok(page.hasMore);
  assert.equal(page.reviews[0].apartmentId, null);
  assert.equal(page.reviews[0].verified, 0);
  assert.equal((await api('?before=2')).reviews[0].content, 'Отзыв 0');
  assert.equal((await api('?apartment=293175')).summary.count, 0);
});

test('Одно приглашение на бронь и один отзыв на приглашение', async t => {
  const { api, admin } = await start(t);
  const args = ['invite', '293175', '2025-01-10', 'test-1'];
  assert.notEqual(admin('invite', '293175', '2099-12-31', 'future').status, 0);
  const result = admin(...args);
  assert.equal(result.status, 0, result.stderr);
  const token = new URL(result.stdout.trim()).hash.slice(6);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.notEqual(admin(...args).status, 0);
  assert.deepEqual(await api('/invitation', { token }), { apartmentId: '293175' });
  await api('', { ...review(), token, apartmentId: '293174' }, 409);
  const first = { ...review(), token };
  const saved = await api('', first, 201);
  assert.equal(saved.verified, 1);
  assert.deepEqual(await api('', first), saved);
  await api('', { ...review(), token }, 409);
  await api('/invitation', { token }, 409);
  const regular = await api('', { ...review(), rating: 2, verified: true, reply: 'Ответ', hidden: true }, 201);
  assert.equal(regular.verified, 0);
  assert.equal(regular.reply, null);
  assert.deepEqual((await api()).summary, { count: 2, average: 3, verified: 1 });
  assert.deepEqual((await api('?verified=1&apartment=293175')).reviews, [saved]);
  assert.ok(!JSON.stringify(await api()).includes(token));
  assert.equal(saved.requestKey, undefined);
});

test('Жалобы приватны. Отвечать, скрывать и возвращать отзывы может владелец с доступом к серверу', async t => {
  const { api, admin, base } = await start(t);
  const { id } = await api('', review(), 201);
  await api('/' + id + '/reports', { reason: 'wrong' }, 400);
  await api('/' + id + '/reports', { reason: 'spam' });
  assert.match(admin('reports').stdout, /Спам/);
  assert.equal((await api()).reviews[0].reason, undefined);
  assert.equal(admin('reply', id, 'Спасибо').status, 0);
  assert.equal((await api()).reviews[0].reply, 'Спасибо');
  assert.equal(admin('hide', id).status, 0);
  assert.deepEqual(await api('/ratings'), []);
  assert.equal((await api()).summary.count, 0);
  assert.equal(admin('restore', id).status, 0);
  assert.equal((await api('/ratings'))[0].count, 1);
  for (const name of ['review-admin.mjs', 'review-store.mjs', '.data/reviews.sqlite']) {
    assert.equal((await fetch(new URL('/' + name, base))).status, 404);
  }
});

test('Спам, дубликаты и лимит публикаций не мешают повтору успешного запроса', async t => {
  const { api } = await start(t);
  const first = review();
  await api('', { ...first, apartmentId: 'unknown' }, 400);
  await api('', { ...first, website: 'bot' }, 400);
  await api('', { ...first, content: 'https://example.test' }, 400);
  const saved = await api('', first, 201);
  await api('', { ...first, requestKey: key() }, 409);
  await api('', review(), 201);
  await api('', review(), 429);
  assert.deepEqual(await api('', first), saved);
});
