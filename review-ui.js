import { count, flatName, rememberedTrip, tripQuery } from './stay.js';

const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'Europe/Moscow' });
const score = new Intl.NumberFormat('ru', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const ratingText = summary => '★ ' + score.format(summary.average) + ' · ' +
  count(summary.count, 'отзыв', 'отзыва', 'отзывов');

function node(tag, className, text) {
  const item = document.createElement(tag);
  item.className = className;
  if (text) item.textContent = text;
  return item;
}

export function reviewCard(review, mode = 'full') {
  const article = node('article', 'surface review');
  const header = node('div', 'review-header');
  const stars = node('span', 'review-rating', '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating));
  stars.setAttribute('role', 'img');
  stars.setAttribute('aria-label', 'Оценка ' + review.rating + ' из 5');
  header.append(node('h3', 'review-author', review.author), stars);
  const meta = node('div', 'review-meta');
  const date = node('time', 'review-date', dates.format(new Date(review.createdAt)));
  date.dateTime = review.createdAt;
  meta.append(date);
  if (review.verified) meta.append(node('span', 'verified-stay', '✓ Проживание подтверждено'));
  article.append(header, meta);
  const name = flatName(review.apartmentId);
  if (name && mode !== 'detail') {
    const link = node('a', 'review-apartment', name);
    link.href = 'apartments.html#/detail/' + review.apartmentId + tripQuery(rememberedTrip());
    article.append(link);
  }
  article.append(node('p', 'review-content', review.content));
  if (mode === 'full') {
    if (review.reply) {
      const reply = node('div', 'owner-reply');
      reply.append(node('strong', '', 'Ответ владельца'), node('p', 'review-content', review.reply));
      article.append(reply);
    }
    const report = node('button', 'report-review', 'Пожаловаться');
    report.type = 'button';
    report.dataset.report = review.id;
    article.append(report);
  }
  return article;
}

export async function requestReviews(path, body) {
  const options = { signal: AbortSignal.timeout(10000) };
  if (body) Object.assign(options, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const response = await fetch('api/reviews' + path, options);
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error);
    error.status = response.status;
    throw error;
  }
  return data;
}

// Превью, каталог и открытая квартира используют одно соединение на страницу.
const listeners = new Set();
let events;
function connect() {
  if (events || !window.EventSource || document.documentElement.hasAttribute('data-offline')) return;
  events = new EventSource('api/reviews/events');
  for (const type of ['snapshot', 'review']) {
    events.addEventListener(type, event => {
      const data = JSON.parse(event.data);
      for (const callback of listeners) callback(type, data);
    });
  }
}
window.addEventListener('pagehide', () => {
  events?.close();
  events = undefined;
});
window.addEventListener('pageshow', event => {
  if (event.persisted && listeners.size) connect();
});
export function watchReviews(callback) {
  listeners.add(callback);
  connect();
}

// Начальный запрос работает также при отключённой потоковой передаче у хостера.
export function followReviews(onPage, onReview, onFailure) {
  if (document.documentElement.hasAttribute('data-offline')) return;
  let received = false;
  const snapshot = page => {
    received = true;
    onPage(page);
  };
  requestReviews('').then(page => {
    if (!received) snapshot(page);
  }).catch(() => { if (!received) onFailure?.(); });
  watchReviews((type, data) => {
    if (type === 'snapshot') snapshot(data);
    else onReview(data);
  });
}
