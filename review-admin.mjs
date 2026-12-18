import { flatNames } from './stay.js';
import { issueInvite, openReviews, reasons } from './review-store.mjs';

const [action, id, ...args] = process.argv.slice(2);
const db = openReviews();
try {
  if (action === 'invite') {
    const url = new URL('comment.html', process.env.PUBLIC_SITE_URL || `http://127.0.0.1:${process.env.PORT || 3000}/`);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Проверьте PUBLIC_SITE_URL.');
    url.hash = 'stay=' + issueInvite(db, id, ...args);
    console.log(url.href);
  } else if (action === 'apartments') {
    console.table(flatNames);
  } else if (action === 'reports' || action === 'list') {
    const rows = db.prepare(`SELECT r.id, r.apartment_id, r.created_at, r.author, r.content, r.rating,
      r.hidden, r.reply, group_concat(p.reason) AS reasons
      FROM reviews r LEFT JOIN review_reports p ON p.review_id = r.id
      WHERE (? = 'list' OR p.reason IS NOT NULL) AND (? IS NULL OR r.id = ?)
      GROUP BY r.id ORDER BY r.id DESC`).all(action, id ?? null, id ?? null);
    if (!rows.length) console.log('Записей нет.');
    for (const row of rows) {
      console.log({
        id: row.id, дата: row.created_at, квартира: flatNames[row.apartment_id], имя: row.author,
        оценка: row.rating, текст: row.content, ответ: row.reply, скрыт: !!row.hidden,
        жалобы: row.reasons?.split(',').map(key => reasons[key])
      });
    }
  } else if (['reply', 'hide', 'restore', 'resolve'].includes(action) && /^[1-9]\d*$/.test(id)) {
    const text = args.join(' ').trim();
    if (action === 'reply' && (!text || text.length > 2000)) throw new Error('Длина ответа от 1 до 2000 символов.');
    db.exec('BEGIN IMMEDIATE');
    if (!db.prepare('SELECT id FROM reviews WHERE id = ?').get(id)) throw new Error('Отзыв не найден.');
    if (action === 'reply') db.prepare('UPDATE reviews SET reply = ? WHERE id = ?').run(text, id);
    if (action === 'hide' || action === 'restore') {
      db.prepare('UPDATE reviews SET hidden = ? WHERE id = ?').run(Number(action === 'hide'), id);
    }
    if (action === 'resolve' || action === 'hide') db.prepare('DELETE FROM review_reports WHERE review_id = ?').run(id);
    db.exec('COMMIT');
    console.log('Готово.');
  } else {
    throw new Error('Команды описаны в README.md. Доступны apartments, invite, list, reports, reply, hide, restore и resolve.');
  }
} catch (error) {
  if (db.isTransaction) db.exec('ROLLBACK');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}
