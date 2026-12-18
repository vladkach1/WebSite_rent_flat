import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { flatNames, today } from './stay.js';

const defaultPath = fileURLToPath(new URL('./.data/reviews.sqlite', import.meta.url));
export const knownApartment = id => typeof id === 'string' && Object.hasOwn(flatNames, id);
export const digest = value => createHash('sha256').update(value).digest('hex');
export const reasons = {
  spam: 'Спам или реклама', private: 'Личные данные',
  abuse: 'Оскорбления', unrelated: 'Не относится к проживанию'
};

export function openReviews() {
  const path = resolve(process.env.REVIEW_DB_PATH || defaultPath);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    BEGIN IMMEDIATE;
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY,
      request_key TEXT NOT NULL UNIQUE,
      author TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS review_invites (
      token_hash TEXT PRIMARY KEY,
      stay_hash TEXT NOT NULL UNIQUE,
      apartment_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS review_reports (
      review_id INTEGER NOT NULL REFERENCES reviews(id),
      reason TEXT NOT NULL,
      reported_at TEXT NOT NULL,
      PRIMARY KEY (review_id, reason)
    ) STRICT;
  `);
  // Дополняем базу 1.3 без перезаписи прежних отзывов и их ключей.
  const columns = db.prepare('PRAGMA table_info(reviews)').all().map(row => row.name);
  for (const [column, type] of Object.entries({
    apartment_id: 'TEXT', invite_hash: 'TEXT REFERENCES review_invites(token_hash)',
    reply: 'TEXT', hidden: 'INTEGER NOT NULL DEFAULT 0', fingerprint: 'TEXT'
  })) {
    if (!columns.includes(column)) db.exec(`ALTER TABLE reviews ADD COLUMN ${column} ${type}`);
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS one_review_per_invite ON reviews(invite_hash);
    CREATE INDEX IF NOT EXISTS reviews_by_flat ON reviews(apartment_id, hidden, id);
    CREATE INDEX IF NOT EXISTS reviews_by_text ON reviews(fingerprint, created_at);
    COMMIT;
  `);
  return db;
}

// Доступно только через локальную команду владельца после сверки факта выезда.
export function issueInvite(db, apartment, departure, reference) {
  if (!knownApartment(apartment) || !/^\d{4}-\d{2}-\d{2}$/.test(departure) ||
      !Number.isFinite(Date.parse(departure)) || new Date(departure).toISOString().slice(0, 10) !== departure ||
      departure > today() || !reference?.trim()) {
    throw new Error('Проверьте квартиру, дату состоявшегося выезда и номер брони.');
  }
  const token = randomBytes(32).toString('hex');
  const result = db.prepare(`INSERT INTO review_invites (token_hash, stay_hash, apartment_id, expires_at)
    VALUES (?, ?, ?, ?) ON CONFLICT (stay_hash) DO NOTHING`)
    .run(digest(token), digest(reference.trim().toUpperCase()), apartment, Date.now() + 30 * 86400000);
  if (!result.changes) throw new Error('Для этой брони уже выдавалась ссылка.');
  return token;
}
