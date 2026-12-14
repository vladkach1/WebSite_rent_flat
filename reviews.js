const form = document.getElementById('review-form');
const fields = document.getElementById('review-fields');
const formStatus = document.getElementById('review-form-status');
const list = document.getElementById('reviews-container');
const listStatus = document.getElementById('reviews-status');
const more = document.getElementById('more-reviews');
const template = document.getElementById('review-template');
const dates = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'Europe/Moscow' });
const entries = new Map();
let before;
let loaded = false;
let pendingSubmission;

function showStatus(element, message, isError = false) {
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('text-danger', isError);
}

function addReview(review) {
  if (entries.has(review.id)) return;

  const article = template.content.firstElementChild.cloneNode(true);
  article.querySelector('.review-author').textContent = review.author;
  const rating = article.querySelector('.review-rating');
  rating.textContent = '★'.repeat(review.rating) + '☆'.repeat(5 - review.rating);
  rating.setAttribute('aria-label', `Оценка: ${review.rating} из 5`);
  const date = article.querySelector('time');
  date.dateTime = review.createdAt;
  date.textContent = dates.format(new Date(review.createdAt));
  article.querySelector('.review-content').textContent = review.content;

  const nextId = [...entries.keys()].reduce((closest, id) => (
    id < review.id && id > closest ? id : closest
  ), 0);
  list.insertBefore(article, entries.get(nextId) ?? null);
  entries.set(review.id, article);
}

function addPage(page, isFirstPage = false) {
  page.reviews.forEach(addReview);
  if (!isFirstPage || !loaded) {
    before = page.hasMore ? page.reviews.at(-1).id : undefined;
    more.hidden = before === undefined;
  }
  loaded = true;
  showStatus(listStatus, entries.size ? '' : 'Отзывов пока нет. Оставьте первый.');
}

async function requestReviews(url, options = {}) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000), ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

async function loadFirstPage() {
  try {
    const page = await requestReviews('api/reviews');
    if (!loaded) addPage(page, true);
  } catch {
    if (!loaded) showStatus(listStatus, 'Не удалось загрузить отзывы. Обновите страницу через минуту.', true);
  }
}

const events = new EventSource('api/reviews/events');
events.addEventListener('snapshot', ({ data }) => addPage(JSON.parse(data), true));
events.addEventListener('review', ({ data }) => {
  addReview(JSON.parse(data));
  showStatus(listStatus, '');
});
events.onerror = () => {
  if (!loaded) loadFirstPage();
};

more.addEventListener('click', async () => {
  more.disabled = true;
  try {
    addPage(await requestReviews(`api/reviews?before=${before}`));
  } catch {
    showStatus(listStatus, 'Не удалось загрузить предыдущие отзывы. Попробуйте ещё раз.', true);
  } finally {
    more.disabled = false;
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (fields.disabled) return;

  const values = new FormData(form);
  const author = values.get('author').trim();
  const content = values.get('content').trim();
  const rating = Number(values.get('rating'));
  if (!author || !content) {
    showStatus(formStatus, 'Укажите имя и напишите отзыв.', true);
    return;
  }

  const draft = JSON.stringify({ author, rating, content });
  if (pendingSubmission?.draft !== draft) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const requestKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    pendingSubmission = { draft, body: JSON.stringify({ author, rating, content, requestKey }) };
  }

  fields.disabled = true;
  showStatus(formStatus, 'Публикуем отзыв…');
  try {
    const review = await requestReviews('api/reviews', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: pendingSubmission.body,
    });
    addReview(review);
    showStatus(listStatus, '');
    form.reset();
    pendingSubmission = undefined;
    showStatus(formStatus, 'Спасибо! Ваш отзыв опубликован.');
  } catch {
    showStatus(formStatus, 'Не удалось подтвердить публикацию. Попробуйте отправить отзыв ещё раз.', true);
  } finally {
    fields.disabled = false;
  }
});

fields.disabled = false;
