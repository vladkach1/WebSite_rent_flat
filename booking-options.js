import { alternatives, apartments, checkInHours, count, currentTrip, depositLabel, flatName,
  guestCount, nightCount, nights, range, rubles, searchUrl, total, tripQuery } from './stay.js';
import { ratingText, requestReviews, reviewCard, watchReviews } from './review-ui.js';

function link(parent, text, href) {
  const anchor = document.createElement('a');
  anchor.textContent = text;
  anchor.href = href;
  parent.append(anchor);
  return anchor;
}

function available(rows) {
  return rows?.filter(row => total(row)) ?? [];
}

function summary(rows, trip) {
  const price = Math.min(...rows.map(total));
  return `${range(trip)} · ${count(rows.length, 'квартира', 'квартиры', 'квартир')} от ${rubles(price)} за ${nightCount(nights(trip))}`;
}

async function offerDates(box, trip, rows, id) {
  const hash = location.hash;
  const current = () => box.isConnected && hash === location.hash;
  const matching = available(rows).filter(row => String(row.id) !== id);
  if (id && matching.length) {
    link(box, 'Другие квартиры на эти даты · ' + matching.length, searchUrl(trip));
  }
  const flats = id ? rows.filter(row => String(row.id) === id) : rows;
  for (const option of alternatives(trip, flats)) {
    if (!current()) return;
    const found = available(await apartments(option));
    if (!current()) return;
    if (id) {
      const flat = found.find(row => String(row.id) === id);
      if (!flat) continue;
      link(box, `${range(option)} · ${rubles(total(flat))} за ${nightCount(nights(option))} · ${depositLabel(flat)}`,
        'apartments.html#/detail/' + id + tripQuery(option));
    } else {
      if (!found.length) continue;
      link(box, summary(found, option), searchUrl(option));
    }
    return;
  }
}

function helpLink(box, trip, flat) {
  const message = `Здравствуйте! Подскажите, пожалуйста, варианты на ${range(trip)}, ${guestCount(trip)}.` +
    (flat ? ' Интересует ' + flat.title + '.' : '');
  const ask = link(box, 'Уточнить в WhatsApp', 'https://wa.me/79061868978?text=' + encodeURIComponent(message));
  ask.target = '_blank';
  ask.rel = 'noopener';
}

function notice(parent, text) {
  const box = document.createElement('div');
  box.className = 'stay-options';
  box.setAttribute('role', 'status');
  const heading = document.createElement('strong');
  heading.textContent = text;
  box.append(heading);
  parent.before(box);
  return box;
}

async function inspectResults(list, trip, state) {
  if (!trip) return;
  const rows = await apartments(trip);
  if (!rows || !list.isConnected || previous !== state || state.hash !== location.hash || available(rows).length) return;
  const restricted = rows.length && rows.every(row => row.availability === 'less_than_min_stay' && row.min_stay > 0);
  const minimum = restricted && Math.min(...rows.map(row => row.min_stay));
  const box = notice(list, minimum ? 'На эти даты минимум ' + nightCount(minimum) :
    'На весь выбранный срок свободных квартир нет');
  helpLink(box, trip);
  await offerDates(box, trip, rows);
}

function dateError(root) {
  return [...root.querySelectorAll('.form-input__error-text')].some(error =>
    error.closest('.form-input')?.querySelector('input[placeholder="Выберите дату"]') && error.textContent.trim());
}

function detailsPanel(flat, trip, basket) {
  const panel = document.createElement('section');
  panel.className = 'stay-details';
  panel.setAttribute('aria-label', 'Условия проживания');
  function line(text, tag = 'p') {
    if (!text) return;
    const item = document.createElement(tag);
    item.textContent = text;
    panel.append(item);
  }
  // В форме точный итог с допуслугами и тарифами выводит сам виджет.
  const amount = trip && total(flat);
  if (amount && !basket) {
    line(`${rubles(amount)} за ${nightCount(nights(trip))} · ${guestCount(trip)}`, 'strong');
    const now = flat.price.details?.pay_now;
    const later = flat.price.details?.pay_later;
    if ((now?.with_discount ?? now?.without_discount) === 0 &&
        (later?.with_discount ?? later?.without_discount) === amount) line('Оплата проживания при заезде');
  }
  line(flat === null ? 'Проверяем залог…' : depositLabel(flat), 'b');
  line(checkInHours(flat));
  line('Ключи в сейфе у двери. Залог возвращается после выезда и проверки квартиры горничной.');
  const actions = document.createElement('div');
  const host = link(actions, 'Как заселиться', 'index.html#host');
  host.target = '_blank';
  host.rel = 'noopener';
  const rules = link(actions, 'Правила и отмена', 'booking.html#/rules/booking');
  rules.target = '_blank';
  rules.rel = 'noopener';
  const ask = document.createElement('button');
  ask.type = 'button';
  ask.setAttribute('aria-haspopup', 'dialog');
  ask.dataset.contact = '';
  ask.textContent = 'Связаться с владельцем';
  actions.append(ask);
  panel.append(actions);
  return panel;
}

function tidyDescription(root) {
  const description = root.querySelector('.hotel-detail-info__description');
  if (!description) return;
  // Сохраняем условия владельца и разметку виджета, меняем только текст.
  const texts = document.createTreeWalker(description, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode;
    const cleaned = node.data.replace(/Читайте описание!+/gi, '')
      .replace(/[✅‼🔰❗💥️]/gu, '').replace(/!{2,}/g, '!').replace(/СДАЕТСЯ/g, 'Сдаётся');
    if (cleaned !== node.data) node.data = cleaned;
  }
}

function highlights(flat) {
  const facts = [];
  const description = flat.desc?.replace(/<[^>]*>|&nbsp;/gi, ' ') ?? '';
  if (flat.sleeps && /^[\d+]+$/.test(flat.sleeps)) facts.push('Спальные места ' + flat.sleeps);
  if (/территори\S*,\s*(охрана,\s*)?парковк/iu.test(description)) facts.push('Парковка');
  if (/рядом с трассой [мm]-?4/i.test(description)) facts.push('Рядом с М-4');
  if (/предоставляю отч[её]тные документы/i.test(description)) facts.push('Отчётные документы');
  return facts.join(' · ');
}

// В закреплённой кнопке оформления дублируем только сумму выбранного
// тарифа. При изменении цены или скидки источником остаётся сама форма.
function syncCheckoutTotal(root) {
  const bar = root.querySelector('.basket-page__fixed-container');
  if (!bar) return;
  const tariff = root.querySelector('.tariff-card--selected');
  const amounts = tariff?.querySelectorAll('.tariff-card__right');
  let value = tariff?.querySelector('.tariff-card__right--total');
  // У простого тарифа без доплат две равные строки — проживание и оплата
  // при заезде. При разбивке на несколько платежей нужен явный итог.
  if (!value && amounts?.length === 2 && amounts[1].matches('.tariff-card__right--pay-later') &&
      amounts[0].textContent === amounts[1].textContent) value = amounts[0];
  const amount = value?.lastChild?.textContent.trim();
  const trip = currentTrip();
  let summary = bar.querySelector('.checkout-total');
  if (!trip || !amount || !amount.includes('₽') || dateError(root)) {
    summary?.remove();
    return;
  }
  if (!summary) {
    summary = document.createElement('span');
    summary.className = 'checkout-total';
    bar.prepend(summary);
  }
  const hold = root.querySelector('.stay-details b')?.textContent;
  const text = `${amount} за ${nightCount(nights(trip))}` + (hold ? ' · ' + hold : '');
  if (summary.textContent !== text) summary.textContent = text;
}

async function showApartmentReviews(root, id) {
  const anchor = root.querySelector('.hotel-detail-info__description');
  if (!anchor || root.querySelector('.flat-reviews')) return;
  const block = document.createElement('section');
  block.className = 'flat-reviews';
  block.dataset.apartment = id;
  block.hidden = true;
  anchor.after(block);
  const query = '?apartment=' + id;
  try {
    const page = await requestReviews(query);
    if (!block.isConnected) return;
    const heading = document.createElement('h3');
    heading.textContent = 'Отзывы об этой квартире';
    block.append(heading);
    if (page.summary.count) {
      const score = document.createElement('p');
      score.className = 'rating-summary';
      score.textContent = ratingText(page.summary);
      block.append(score);
      for (const review of page.reviews.slice(0, 2)) block.append(reviewCard(review, 'detail'));
      link(block, 'Все отзывы о квартире', 'comment.html' + query).target = '_blank';
    }
    link(block, 'Оставить отзыв', 'comment.html' + query + '#review-form').target = '_blank';
    block.hidden = false;
  } catch {
    // Сбой сервиса отзывов не мешает просмотреть квартиру и забронировать её.
  }
}

async function inspectApartment(root, trip, state, id) {
  const { target: price, hash, invalid } = state;
  const basket = root.classList.contains('basket-page');
  const panel = !invalid && detailsPanel(null, trip, basket);
  if (panel) price.after(panel);
  const rows = await apartments(trip);
  if (previous !== state || !price.isConnected || hash !== location.hash || invalid !== dateError(root)) return;
  const flat = rows?.find(row => String(row.id) === id);
  if (panel) panel.replaceWith(detailsPanel(flat, trip, basket));
  if (!rows) return;
  const description = root.querySelector('.hotel-detail-info__description');
  const facts = flat && highlights(flat);
  if (description && facts) {
    const line = document.createElement('p');
    line.className = 'stay-facts';
    line.textContent = facts;
    description.before(line);
  }
  if (trip && invalid && price) {
    const box = notice(price, 'Попробуйте другие даты или квартиру');
    helpLink(box, trip, flat);
    await offerDates(box, trip, rows, id);
  }
}

let previous;
function inspect() {
  for (const label of document.querySelectorAll(':is(#hr-modal, #hr-widget) :is(.price-info__day, .hotel-detail__day)')) {
    const match = label.textContent.trim().match(/^за (\d+) (?:сутки|суток|сутка)$/i);
    if (match) label.textContent = 'за ' + nightCount(Number(match[1]));
  }
  const hash = location.hash;
  const id = hash.match(/^#\/(?:detail|basket)\/(\d+)/)?.[1];
  const root = id ? document.querySelector(hash.startsWith('#/basket/') ?
    '#hr-modal .basket-page' : '#hr-modal .hotel-detail') :
    document.querySelector('#hr-modal .tabs-content .hotels');
  if (root && id) {
    const label = root.querySelector('.hotel-detail__content-title span');
    const title = flatName(id, label?.textContent);
    if (label && label.textContent !== title) label.textContent = title;
    if (root.classList.contains('basket-page')) syncCheckoutTotal(root);
    else {
      tidyDescription(root);
      const block = root.querySelector('.flat-reviews');
      if (block && block.dataset.apartment !== id) block.remove();
      if (!root.querySelector('.flat-reviews')) showApartmentReviews(root, id);
    }
  }
  const invalid = !!id && !!root && dateError(root);
  const target = id ? root?.querySelector('.form__price-block, .inputs') : root;
  if (previous?.target === target && previous?.hash === hash && previous?.invalid === invalid &&
      (!id || !target || invalid || root.querySelector('.stay-details'))) return;
  document.querySelectorAll('#hr-modal :is(.stay-options, .stay-details, .stay-facts)').forEach(el => el.remove());
  previous = { hash, target, invalid };
  if (!target) return;
  root.toggleAttribute('data-date-error', invalid);
  const trip = currentTrip();
  if (id) inspectApartment(root, trip, previous, id);
  else inspectResults(root, trip, previous);
}

let scheduled;
function schedule() {
  scheduled ??= requestAnimationFrame(() => {
    scheduled = undefined;
    inspect();
  });
}

window.addEventListener('hashchange', schedule);
watchReviews((type, data) => {
  const block = document.querySelector('#hr-modal .flat-reviews');
  if (block && (type === 'snapshot' || data.apartmentId === block.dataset.apartment)) {
    // Наблюдатель заново запросит отзывы только для открытой квартиры.
    block.remove();
  }
});
new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });

// Не даём пройти к оформлению, пока виджет показывает ошибку периода.
document.addEventListener('click', event => {
  const button = event.target.closest?.('.hotel-detail__price-button, .basket-page__price-button, .js-form-submit-button');
  const root = button?.closest('.hotel-detail, .basket-page');
  if (!root || !dateError(root)) return;
  event.preventDefault();
  event.stopPropagation();
  root.querySelector('.form-input__error-text')?.scrollIntoView({ block: 'center' });
}, true);
