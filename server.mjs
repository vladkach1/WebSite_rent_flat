import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { digest, knownApartment, openReviews, reasons } from './review-store.mjs';
import { fileURLToPath } from 'node:url';
import { owner } from './owner.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const db = openReviews();
const pageSize = 20;
const fields = `id, author, rating, content, created_at AS createdAt, apartment_id AS apartmentId,
  invite_hash IS NOT NULL AS verified, reply`;
const byRequestKey = db.prepare(`SELECT ${fields}, hidden, invite_hash FROM reviews WHERE request_key = ?`);
const publicById = db.prepare(`SELECT ${fields} FROM reviews WHERE id = ? AND hidden = 0`);
const insertReview = db.prepare(`
  INSERT INTO reviews (request_key, author, rating, content, created_at, apartment_id, invite_hash, fingerprint)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  RETURNING ${fields}
`);
const invitation = db.prepare(`SELECT apartment_id AS apartmentId FROM review_invites
  WHERE token_hash = ? AND expires_at > ? AND NOT EXISTS (SELECT 1 FROM reviews WHERE invite_hash = token_hash)`);
const duplicate = db.prepare('SELECT id FROM reviews WHERE fingerprint = ? AND created_at >= ?');
const report = db.prepare('INSERT OR IGNORE INTO review_reports (review_id, reason, reported_at) VALUES (?, ?, ?)');
const ratings = db.prepare(`SELECT apartment_id AS apartmentId, COUNT(*) AS count, AVG(rating) AS average
  FROM reviews WHERE hidden = 0 AND apartment_id IS NOT NULL GROUP BY apartment_id`);
const filters = 'hidden = 0 AND (? IS NULL OR apartment_id = ?) AND (? = 0 OR invite_hash IS NOT NULL)';
const getPage = db.prepare(`SELECT ${fields} FROM reviews WHERE ${filters} AND id < ? ORDER BY id DESC LIMIT ?`);
const summary = db.prepare(`SELECT COUNT(*) AS count, AVG(rating) AS average, COUNT(invite_hash) AS verified
  FROM reviews WHERE ${filters}`);

const clients = new Set();
const publicScripts = new Set(['apartment-history.js', 'booking.js', 'booking-calendar.js', 'stay.js', 'booking-options.js', 'contact.js', 'review-ui.js', 'reviews.js', 'review-preview.js', 'pwa.js', 'sw.js']);
const mimeTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  jpeg: 'image/jpeg',
  svg: 'image/svg+xml',
  png: 'image/png',
  webmanifest: 'application/manifest+json; charset=utf-8',
};
publicScripts.add('owner.js');

function json(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
}

function reviewPage(before = Number.MAX_SAFE_INTEGER, apartment = null, verified = 0) {
  const args = [apartment, apartment, verified];
  const rows = getPage.all(...args, before, pageSize + 1);
  return { reviews: rows.slice(0, pageSize), hasMore: rows.length > pageSize, summary: summary.get(...args) };
}

function sendEvent(response, event, data, id) {
  if (response.writableLength > 128 * 1024) {
    response.destroy();
    return;
  }
  response.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function subscribe(request, response) {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  response.flushHeaders();
  clients.add(response);
  response.on('close', () => clients.delete(response));

  // При переподключении учитываем также ответы и скрытия во время разрыва связи.
  const page = reviewPage();
  sendEvent(response, 'snapshot', page, page.reviews[0]?.id ?? 0);
}

// Обновляем открытые страницы и после действий владельца из локальной консоли.
const version = db.prepare('PRAGMA data_version');
let lastVersion = version.get().data_version;
const changes = setInterval(() => {
  if (!clients.size) return;
  const current = version.get().data_version;
  if (current === lastVersion) return;
  lastVersion = current;
  const page = reviewPage();
  for (const client of clients) sendEvent(client, 'snapshot', page, page.reviews[0]?.id ?? 0);
}, 2000);
changes.unref();

const heartbeat = setInterval(() => {
  for (const client of clients) client.write(': heartbeat\n\n');
}, 20_000);
heartbeat.unref();

const limits = new Map();
const windowMs = 10 * 60_000;
setInterval(() => {
  for (const [key, bucket] of limits) if (bucket.until <= Date.now()) limits.delete(key);
}, windowMs).unref();

function allowed(request, action, max) {
  // При работе за прокси заголовок разрешается только явной настройкой сервера.
  const ip = (process.env.TRUST_REAL_IP === '1' && request.headers['x-real-ip']) || request.socket.remoteAddress;
  const key = action + ':' + ip;
  const now = Date.now();
  let bucket = limits.get(key);
  if (!bucket || bucket.until <= now) {
    bucket = { until: now + windowMs, used: 0 };
    limits.set(key, bucket);
  }
  return ++bucket.used <= max;
}

async function submitReview(request, response, action, id) {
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

  if (action === 'owner') {
    return owner({ request, response, db, payload, json, allowed, refresh() {
      const page = reviewPage();
      for (const client of clients) sendEvent(client, 'snapshot', page, page.reviews[0]?.id ?? 0);
    } });
  }
  const reject = (status, error) => json(response, status, { error });
  const slowDown = () => reject(429, 'Слишком много запросов. Попробуйте через 10 минут.');
  if (action === 'report') {
    if (!allowed(request, action, 15)) return slowDown();
    if (typeof payload?.reason !== 'string' || !Object.hasOwn(reasons, payload.reason)) {
      return reject(400, 'Выберите причину жалобы.');
    }
    if (!Number.isSafeInteger(id) || !publicById.get(id)) return reject(404, 'Этот отзыв уже недоступен.');
    report.run(id, payload.reason, new Date().toISOString());
    return json(response, 200, { ok: true });
  }
  const { rating, requestKey, apartmentId = null, token = null } = payload ?? {};
  const tokenHash = typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? digest(token) : null;
  const invalidInvite = () => reject(409, 'Ссылка недействительна, уже использована или срок её действия истёк.');
  if (action === 'invite') {
    if (!allowed(request, action, 30)) return slowDown();
    const found = tokenHash && invitation.get(tokenHash, Date.now());
    if (!found) return invalidInvite();
    return json(response, 200, found);
  }
  const author = typeof payload?.author === 'string' ? payload.author.trim() : '';
  const content = typeof payload?.content === 'string' ? payload.content.trim() : '';
  if (!author || author.length > 60 || !content || content.length > 2000 ||
      !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof requestKey !== 'string' || !/^[a-f0-9]{32}$/.test(requestKey)) {
    return reject(400, 'Укажите имя до 60 символов, оценку от 1 до 5 и отзыв до 2000 символов.');
  }
  if (apartmentId !== null && !knownApartment(apartmentId)) return reject(400, 'Выберите квартиру из списка.');
  if (token !== null && !tokenHash) return invalidInvite();
  const saved = byRequestKey.get(requestKey);
  if (saved) {
    if (saved.hidden || saved.author !== author || saved.rating !== rating || saved.content !== content ||
        saved.apartmentId !== apartmentId || saved.invite_hash !== tokenHash) {
      return reject(409, 'Не удалось повторить публикацию с изменёнными данными.');
    }
    return json(response, 200, publicById.get(saved.id));
  }
  if (tokenHash && invitation.get(tokenHash, Date.now())?.apartmentId !== apartmentId) return invalidInvite();
  if (!tokenHash && !allowed(request, 'review', 5)) return slowDown();
  if (payload.website || /https?:|www\.|t\.me\/|(?:\+?\d[ ()-]*){10,}|\S+@\S+\.\S+/iu.test(author + ' ' + content)) {
    return reject(400, 'Уберите ссылки и контактные данные из имени и текста отзыва.');
  }
  const normalize = value => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
  const fingerprint = digest(JSON.stringify([apartmentId, content.length < 25 ? normalize(author) : '', normalize(content)]));
  if (!tokenHash && duplicate.get(fingerprint, new Date(Date.now() - 86400000).toISOString())) {
    return reject(409, 'Такой отзыв уже опубликован. Повторно отправлять его не нужно.');
  }
  const review = insertReview.get(requestKey, author, rating, content, new Date().toISOString(),
    apartmentId, tokenHash, fingerprint);
  for (const client of clients) sendEvent(client, 'review', review, review.id);
  json(response, 201, review);
}

async function servePage(request, response, pathname) {
  const name = pathname === '/' ? 'index.html' : pathname.slice(1);
  const extension = name.split('.').at(-1);
  const publicFile = /^[a-z\d_-]+\.(?:html|css|jpeg|svg)$/i.test(name)
    || /^doma-(?:180|192|512|maskable)\.png$/.test(name) || name === 'app.webmanifest'
    || publicScripts.has(name);
  if (!publicFile) {
    response.writeHead(404).end();
    return;
  }

  const contents = await readFile(resolve(root, name));
  if (name === 'owner.html') {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    response.setHeader('X-Robots-Tag', 'noindex');
  }
  if (name === 'sw.js' || name === 'app.webmanifest') response.setHeader('Cache-Control', 'no-cache');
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
    if (pathname === '/api/owner' && request.method === 'POST') {
      await submitReview(request, response, 'owner');
      return;
    }
    const reportPath = pathname.match(/^\/api\/reviews\/(\d+)\/reports$/);
    if (pathname === '/api/reviews/ratings' && request.method === 'GET') {
      json(response, 200, ratings.all());
    } else if (reportPath && request.method === 'POST') {
      await submitReview(request, response, 'report', Number(reportPath[1]));
    } else if (pathname === '/api/reviews/invitation' && request.method === 'POST') {
      await submitReview(request, response, 'invite');
    } else if (pathname === '/api/reviews/events' && request.method === 'GET') {
      subscribe(request, response);
    } else if (pathname === '/api/reviews' && request.method === 'GET') {
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined;
      if (before !== undefined && (!Number.isSafeInteger(before) || before <= 0)) {
        json(response, 400, { error: 'Не удалось определить страницу отзывов.' });
        return;
      }
      const apartment = url.searchParams.get('apartment');
      if (apartment !== null && !knownApartment(apartment)) {
        return json(response, 400, { error: 'Квартира не найдена.' });
      }
      json(response, 200, reviewPage(before, apartment, Number(url.searchParams.get('verified') === '1')));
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
