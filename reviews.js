import { flatNames } from './stay.js';
import { followReviews, ratingText, requestReviews, reviewCard } from './review-ui.js';

const byId = id => document.getElementById(id);
const form = byId('review-form');
const fields = byId('review-fields');
const formStatus = byId('review-form-status');
const list = byId('reviews-container');
const listStatus = byId('reviews-status');
const more = byId('more-reviews');
const rating = byId('rating-summary');
const filter = byId('flat-filter');
const verified = byId('verified-filter');
const apartment = byId('apartment');
const invitation = byId('invitation-status');
const repeat = form.querySelector('.repeat-stay');
const dialog = byId('report-dialog');
const reported = new Set();
const params = new URLSearchParams(location.search);
const initialFlat = params.get('apartment');
let token = new URLSearchParams(location.hash.slice(1)).get('stay');
let pendingSubmission;
let before;
let sequence = 0;
let stats;
const entries = new Set();

for (const [id, title] of Object.entries(flatNames)) {
  filter.add(new Option(title, id));
  apartment.add(new Option(title, id));
}
if (Object.hasOwn(flatNames, initialFlat)) filter.value = apartment.value = initialFlat;
verified.checked = params.get('verified') === '1';

function status(element, message, error = false) {
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle('text-danger', error);
}

function showRating() {
  rating.hidden = !stats?.count;
  rating.textContent = stats?.count ? ratingText(stats) : '';
  if (stats?.verified) {
    const mark = document.createElement('span');
    mark.textContent = 'С подтверждением проживания — ' + stats.verified + ' из ' + stats.count;
    rating.append(mark);
  }
}

function add(review, first = false) {
  if (entries.has(review.id)) return;
  entries.add(review.id);
  const card = reviewCard(review);
  if (reported.has(review.id)) card.querySelector('[data-report]').remove();
  if (first) list.prepend(card);
  else list.append(card);
}

function addNew(review) {
  if (!stats || entries.has(review.id) || (filter.value && filter.value !== review.apartmentId) ||
      (verified.checked && !review.verified)) return;
  add(review, true);
  stats.average = (stats.count * stats.average + review.rating) / (stats.count + 1);
  stats.count++;
  stats.verified += Number(review.verified);
  showRating();
  status(listStatus, '');
}

async function load(page, append = false) {
  const request = ++sequence;
  more.disabled = true;
  if (!append) {
    stats = undefined;
    entries.clear();
    list.replaceChildren();
    more.hidden = true;
    rating.hidden = true;
    status(listStatus, 'Загружаем отзывы…');
  }
  try {
    const query = new URLSearchParams();
    if (filter.value) query.set('apartment', filter.value);
    if (verified.checked) query.set('verified', '1');
    if (append) query.set('before', before);
    if (!page || query.size) page = await requestReviews('?' + query);
    if (request !== sequence) return;
    for (const review of page.reviews) add(review);
    stats = page.summary;
    before = page.hasMore ? page.reviews.at(-1).id : undefined;
    more.hidden = !before;
    showRating();
    const empty = filter.value || verified.checked ? 'По этим условиям отзывов пока нет. Попробуйте изменить фильтры.' :
      'Здесь появятся первые впечатления гостей. Уже останавливались у нас? Оставьте отзыв.';
    status(listStatus, entries.size ? '' : empty);
  } catch {
    if (sequence === request) status(listStatus, 'Не удалось загрузить отзывы. Попробуйте позже.', true);
  } finally {
    if (sequence === request) more.disabled = false;
  }
}

function applyFilters() {
  const url = new URL(location.href);
  url.search = '';
  if (filter.value) url.searchParams.set('apartment', filter.value);
  if (verified.checked) url.searchParams.set('verified', '1');
  history.replaceState(null, '', url);
  load();
}
filter.addEventListener('change', () => {
  if (!token && !form.querySelector('textarea').value) apartment.value = filter.value;
  applyFilters();
});
verified.addEventListener('change', applyFilters);
more.addEventListener('click', () => load(null, true));

async function setupInvitation() {
  if (token) {
    history.replaceState(null, '', location.pathname + location.search + '#review-form');
    status(invitation, 'Проверяем приглашение…');
    try {
      const result = await requestReviews('/invitation', { token });
      apartment.value = result.apartmentId;
      apartment.disabled = true;
      status(invitation, '✓ Проживание подтверждено владельцем. После публикации эта отметка появится рядом с отзывом.');
      repeat.href = 'apartments.html?calendar=1#/detail/' + result.apartmentId;
      repeat.hidden = false;
    } catch (error) {
      token = null;
      status(invitation, error.status === 409 ? error.message + ' Можно оставить обычный отзыв.' :
        'Проверка ссылки не удалась. Откройте её ещё раз для подтверждения или оставьте обычный отзыв.', true);
    }
    form.scrollIntoView({ block: 'start' });
  }
  fields.disabled = false;
}
// При открытии сохранённой страницы оставляем приглашение в ссылке до проверки сервером.
if (!document.documentElement.hasAttribute('data-offline')) setupInvitation();
followReviews(page => load(page), review => stats ? addNew(review) : load(), () => {
  if (!stats) status(listStatus, 'Не удалось загрузить отзывы. Проверьте подключение и обновите страницу.', true);
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (document.documentElement.hasAttribute('data-offline')) {
    status(formStatus, 'Нет связи. Текст остался в форме, отправьте отзыв после подключения.', true);
    return;
  }
  if (fields.disabled) return;
  const values = new FormData(form);
  const payload = {
    author: values.get('author').trim(), content: values.get('content').trim(),
    rating: Number(values.get('rating')), apartmentId: apartment.value,
    website: values.get('website'), token
  };
  if (!payload.author || !payload.content || !payload.apartmentId) {
    status(formStatus, 'Выберите квартиру, укажите имя и напишите отзыв.', true);
    return;
  }
  const draft = JSON.stringify(payload);
  if (pendingSubmission?.draft !== draft) {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const requestKey = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    pendingSubmission = { draft, requestKey };
  }
  fields.disabled = true;
  status(formStatus, 'Публикуем отзыв…');
  try {
    const review = await requestReviews('', { ...payload, requestKey: pendingSubmission.requestKey });
    if (token) {
      token = null;
      apartment.disabled = false;
      status(invitation, '');
    }
    form.reset();
    pendingSubmission = undefined;
    status(formStatus, 'Спасибо! Ваш отзыв опубликован.');
    if ((filter.value && filter.value !== review.apartmentId) || (verified.checked && !review.verified)) {
      filter.value = review.apartmentId;
      verified.checked = false;
      applyFilters();
    } else if (stats) addNew(review);
    else load();
  } catch (error) {
    status(formStatus, error.status ? error.message : 'Не удалось подтвердить публикацию. Попробуйте отправить отзыв ещё раз.', true);
  } finally {
    fields.disabled = false;
  }
});

const reportStatus = dialog.querySelector('[role="status"]');
const send = dialog.querySelector('[type="submit"]');
let trigger;
list.addEventListener('click', event => {
  const button = event.target.closest('[data-report]');
  if (!button || send.disabled) return;
  trigger = button;
  dialog.querySelector('form').reset();
  status(reportStatus, '');
  dialog.showModal();
});
dialog.querySelector('.contact-close').onclick = () => dialog.close();
dialog.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  if (send.disabled) return;
  send.disabled = true;
  const id = Number(trigger.dataset.report);
  try {
    await requestReviews('/' + id + '/reports', { reason: byId('report-reason').value });
    reported.add(id);
    trigger.disabled = true;
    trigger.textContent = 'Жалоба отправлена владельцу';
    dialog.close();
  } catch (error) {
    status(reportStatus, error.status ? error.message : 'Не удалось отправить жалобу. Попробуйте ещё раз.', true);
  } finally {
    send.disabled = false;
  }
});
