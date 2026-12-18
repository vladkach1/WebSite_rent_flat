import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const databasePath = resolve(process.env.REVIEW_DB_PATH || resolve(root, '.data', 'reviews.sqlite'));
mkdirSync(dirname(databasePath), { recursive: true });

const db = new DatabaseSync(databasePath);
db.exec(`
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS reviews (
    id INTEGER PRIMARY KEY,
    request_key TEXT NOT NULL UNIQUE,
    author TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
`);

const pageSize = 20;
const fields = 'id, author, rating, content, created_at AS createdAt';
const latestReviews = db.prepare(`SELECT ${fields} FROM reviews ORDER BY id DESC LIMIT ?`);
const olderReviews = db.prepare(`SELECT ${fields} FROM reviews WHERE id < ? ORDER BY id DESC LIMIT ?`);
const newerReviews = db.prepare(`SELECT ${fields} FROM reviews WHERE id > ? ORDER BY id`);
const byRequestKey = db.prepare(`SELECT ${fields} FROM reviews WHERE request_key = ?`);
const insertReview = db.prepare(`
  INSERT INTO reviews (request_key, author, rating, content, created_at)
  VALUES (?, ?, ?, ?, ?)
  ON CONFLICT (request_key) DO NOTHING
  RETURNING ${fields}
`);

const clients = new Set();
const publicScripts = new Set(['apartment-history.js', 'booking.js', 'booking-calendar.js', 'stay.js', 'booking-options.js', 'contact.js', 'reviews.js', 'review-preview.js']);
const mimeTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
};

function json(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
}

function reviewPage(before) {
  const rows = before === undefined
    ? latestReviews.all(pageSize + 1)
    : olderReviews.all(before, pageSize + 1);
  return { reviews: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

function sendEvent(response, event, data, id) {
  if (response.writableLength > 128 * 1024) {
    response.destroy();
    return;
  }
  response.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function subscribe(request, response) {
  const lastId = Number(request.headers['last-event-id']);
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  clients.add(response);
  response.on('close', () => clients.delete(response));

  if (Number.isSafeInteger(lastId) && lastId >= 0) {
    for (const review of newerReviews.iterate(lastId)) {
      sendEvent(response, 'review', review, review.id);
      if (response.destroyed) break;
    }
    return;
  }

  const page = reviewPage();
  sendEvent(response, 'snapshot', page, page.reviews[0]?.id ?? 0);
}

const heartbeat = setInterval(() => {
  for (const client of clients) client.write(': heartbeat\n\n');
}, 20_000);
heartbeat.unref();

async function submitReview(request, response) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    json(response, 415, { error: 'Отправьте отзыв через форму на сайте.' });
    return;
  }

  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 16_384) {
      request.resume();
      json(response, 413, { error: 'Отзыв слишком длинный.' });
      return;
    }
    chunks.push(chunk);
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    json(response, 400, { error: 'Проверьте данные отзыва и попробуйте ещё раз.' });
    return;
  }

  const author = typeof payload?.author === 'string' ? payload.author.trim() : '';
  const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
  const { rating, requestKey } = payload ?? {};
  if (!author || author.length > 60 || !content || content.length > 2000 ||
      !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof requestKey !== 'string' || !/^[a-f0-9]{32}$/.test(requestKey)) {
    json(response, 400, { error: 'Укажите имя до 60 символов, оценку от 1 до 5 и отзыв до 2000 символов.' });
    return;
  }

  const review = insertReview.get(requestKey, author, rating, content, new Date().toISOString());
  if (!review) {
    const saved = byRequestKey.get(requestKey);
    if (saved.author !== author || saved.rating !== rating || saved.content !== content) {
      json(response, 409, { error: 'Данные отзыва изменились. Попробуйте отправить его ещё раз.' });
      return;
    }
    json(response, 200, saved);
    return;
  }

  for (const client of clients) sendEvent(client, 'review', review, review.id);
  json(response, 201, review);
}

async function servePage(request, response, pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  const extension = name.split('.').at(-1);
  const publicFile = /^[a-z\d_-]+\.(?:html|css|jpeg|svg)$/i.test(name)
    || publicScripts.has(name);
  if (!publicFile) {
    response.writeHead(404).end();
    return;
  }

  const contents = await readFile(resolve(root, name));
  response.writeHead(200, {
    'Content-Type': mimeTypes[extension.toLowerCase()],
    'Content-Length': contents.length,
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : contents);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://localhost');
    const { pathname } = url;
    if (pathname === '/api/reviews/events' && request.method === 'GET') {
      subscribe(request, response);
    } else if (pathname === '/api/reviews' && request.method === 'GET') {
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined;
      if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) {
        json(response, 400, { error: 'Не удалось определить страницу отзывов.' });
        return;
      }
      json(response, 200, reviewPage(before));
    } else if (pathname === '/api/reviews' && request.method === 'POST') {
      await submitReview(request, response);
    } else if (pathname === '/api/reviews' || pathname === '/api/reviews/events') {
      response.setHeader('Allow', pathname.endsWith('/events') ? 'GET' : 'GET, POST');
      json(response, 405, { error: 'Этот способ запроса не поддерживается.' });
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      await servePage(request, response, pathname);
    } else {
      response.writeHead(404).end();
    }
  } catch (error) {
    if (response.destroyed) return;
    if (response.headersSent) {
      response.destroy();
    } else if (error.code === 'ENOENT') {
      response.writeHead(404).end();
    } else {
      console.error(error);
      json(response, 500, { error: 'Сервис отзывов временно недоступен. Попробуйте позже.' });
    }
  }
});

server.listen(Number(process.env.PORT ?? 3000), process.env.HOST ?? '127.0.0.1', () => {
  const { address, port } = server.address();
  console.log(`Listening on ${address}:${port}`);
});
