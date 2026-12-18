import { randomBytes, timingSafeEqual } from 'node:crypto';
import { digest, issueInvite, reasons } from './review-store.mjs';

const sessions = new Map();
const duration = 8 * 3600;
const password = "admin1234567890"; // process.env.OWNER_PASSWORD;
const secret = password?.trim().length >= 12 ? Buffer.from(digest(password)) : null;

export function owner({ request, response, db, payload, json, allowed, refresh }) {
  const fail = (status, error) => json(response, status, { error });
  const ok = data => json(response, 200, data || { ok: true });
  const { action, id } = payload ?? {};
  const { origin, host, cookie = '' } = request.headers;
  const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);
  if (!secret) return fail(503, 'Вход выключен. Настройте OWNER_PASSWORD на сервере (от 12 символов).');
  if (request.headers['x-owner-panel'] !== '1' ||
      (origin !== 'https://' + host && !(local && origin === 'http://' + host))) {
    return fail(403, 'Откройте панель на сайте через HTTPS.');
  }
  const sid = cookie.match(/(?:^|; *)doma_owner=([a-f0-9]{64})(?:;|$)/)?.[1];
  const setCookie = value => response.setHeader('Set-Cookie',
    'doma_owner=' + value + '; Path=/api/owner; HttpOnly; SameSite=Strict; Max-Age=' +
    (value ? duration : 0) + (local ? '' : '; Secure'));
  for (const [key, until] of sessions) if (until <= Date.now()) sessions.delete(key);
  if (action === 'login') {
    if (!allowed(request, 'owner', 10)) return fail(429, 'Слишком много попыток. Повторите через 10 минут.');
    if (typeof payload.password !== 'string' || !timingSafeEqual(secret, Buffer.from(digest(payload.password)))) {
      return fail(401, 'Неверный пароль.');
    }
    sessions.delete(sid);
    const key = randomBytes(32).toString('hex');
    sessions.set(key, Date.now() + duration * 1000);
    setCookie(key);
    return ok();
  }
  if (action === 'logout') {
    sessions.delete(sid);
    setCookie('');
    return ok();
  }
  if (!sessions.has(sid)) return fail(401, 'Войдите в панель владельца.');
  if (action === 'list') {
    const where = { all: '1', reports: 'p.review_id IS NOT NULL', hidden: 'r.hidden=1' };
    const filter = payload.filter ?? 'all';
    if (typeof filter !== 'string' || !Object.hasOwn(where, filter)) return fail(400, 'Неизвестный фильтр.');
    const before = Number.isSafeInteger(payload.before) ? payload.before : Number.MAX_SAFE_INTEGER;
    const rows = db.prepare(`SELECT r.id, r.author, r.content, r.rating, r.created_at AS createdAt,
      r.apartment_id AS apartmentId, r.hidden, r.reply, r.invite_hash IS NOT NULL AS verified,
      group_concat(p.reason) AS reports FROM reviews r LEFT JOIN review_reports p ON p.review_id=r.id
      WHERE r.id < ? AND ${where[filter]} GROUP BY r.id ORDER BY r.id DESC LIMIT 21`).all(before);
    for (const row of rows) row.reports = row.reports?.split(',').map(key => reasons[key]) ?? [];
    const counts = db.prepare(`SELECT count(*) AS total, count(*) FILTER(WHERE hidden=1) AS hidden,
      (SELECT count(DISTINCT review_id) FROM review_reports) AS reports FROM reviews`).get();
    return ok({ rows: rows.slice(0,20), more: rows.length > 20, counts });
  }
  if (action === 'invite') {
    const { apartment, departure, reference } = payload;
    if (typeof reference !== 'string' || reference.length > 100 || typeof departure !== 'string') return fail(400, 'Проверьте данные брони.');
    try {
      const token = issueInvite(db, apartment, departure, reference);
      return ok({ link: origin + '/comment.html#stay=' + token });
    } catch (error) {
      if (error.code) throw error;
      return fail(409, error.message);
    }
  }
  if (!Number.isSafeInteger(id) || !db.prepare('SELECT id FROM reviews WHERE id=?').get(id)) return fail(404, 'Отзыв не найден.');
  if (action === 'reply') {
    const text = typeof payload.text === 'string' && payload.text.trim();
    if (!text || text.length > 2000) return fail(400, 'Введите ответ до 2000 символов.');
    db.prepare('UPDATE reviews SET reply=? WHERE id=?').run(text, id);
  } else if (['hide','restore','resolve'].includes(action)) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (action !== 'resolve') db.prepare('UPDATE reviews SET hidden=? WHERE id=?').run(Number(action === 'hide'), id);
      if (action !== 'restore') db.prepare('DELETE FROM review_reports WHERE review_id=?').run(id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  } else return fail(400, 'Неизвестное действие.');
  refresh();
  return ok();
}
