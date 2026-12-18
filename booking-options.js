import { apartments, count, currentTrip, deposit, nightCount, nights, range,
  rubles, searchUrl, shift, today, total, tripQuery } from './stay.js';

function link(parent, text, href) {
  const anchor = document.createElement('a');
  anchor.textContent = text;
  anchor.href = href;
  parent.append(anchor);
}

function available(rows) {
  return rows?.filter(row => total(row)) ?? [];
}

function summary(rows, trip) {
  const price = Math.min(...rows.map(total));
  return `${range(trip)} · ${count(rows.length, 'квартира', 'квартиры', 'квартир')} от ${rubles(price)} за ${nightCount(nights(trip))}`;
}

// Сначала проверяем продление до минимума, затем соседние даты.
// Ничего не меняем в выбранной поездке до явного нажатия гостя.
export function alternatives(trip, rows) {
  const length = nights(trip);
  const min = Math.min(...rows.filter(row => row.availability === 'less_than_min_stay')
    .map(row => row.min_stay).filter(n => Number.isInteger(n) && n > length && n <= 366));
  const options = [];
  if (Number.isFinite(min)) options.push({ ...trip, end: shift(trip.start, min) });
  for (const offset of [1, -1, 2]) {
    const start = shift(trip.start, offset);
    if (start >= today()) options.push({ ...trip, start, end: shift(trip.end, offset) });
  }
  return options.slice(0, 3);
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
      link(box, `${range(option)} · ${rubles(total(flat))} за ${nightCount(nights(option))}`,
        'apartments.html#/detail/' + id + tripQuery(option));
    } else {
      if (!found.length) continue;
      link(box, summary(found, option), searchUrl(option));
    }
    return;
  }
}

function helpLink(box, trip, flat) {
  const guests = count(trip.adults + trip.children.length, 'гость', 'гостя', 'гостей');
  const message = `Здравствуйте! Подскажите, пожалуйста, варианты на ${range(trip)}, ${guests}.` +
    (flat ? ' Интересует ' + flat.title + '.' : '');
  link(box, 'Уточнить в WhatsApp', 'https://wa.me/79061868978?text=' + encodeURIComponent(message));
  box.lastElementChild.target = '_blank';
  box.lastElementChild.rel = 'noopener';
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

async function inspectResults(list, trip, hash) {
  if (!trip) return;
  const rows = await apartments(trip);
  if (!rows || !list.isConnected || hash !== location.hash || available(rows).length) return;
  const restricted = rows.length && rows.every(row => row.availability === 'less_than_min_stay');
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

async function inspectApartment(root, trip, hash, id, invalid) {
  const rows = await apartments(trip);
  if (!rows || !root.isConnected || hash !== location.hash || invalid !== dateError(root)) return;
  const flat = rows.find(row => String(row.id) === id);
  const hold = deposit(flat);
  const price = root.querySelector('.form__price-block, .inputs');
  if (hold && price && !invalid) {
    const line = document.createElement('p');
    line.className = 'stay-deposit';
    line.textContent = hold + ' · по условиям квартиры';
    price.after(line);
  }
  if (trip && invalid && price) {
    const box = notice(price, 'Попробуйте другие даты или квартиру');
    helpLink(box, trip, flat);
    await offerDates(box, trip, rows, id);
  }
}

let previous;
function inspect() {
  const hash = location.hash;
  const id = hash.match(/^#\/(?:detail|basket)\/(\d+)/)?.[1];
  const root = id ? document.querySelector('#hr-modal :is(.hotel-detail, .basket-page)') :
    document.querySelector('#hr-modal .tabs-content .hotels');
  const invalid = !!id && !!root && dateError(root);
  const target = id ? root?.querySelector('.form__price-block, .inputs') : root;
  if (previous?.target === target && previous?.hash === hash && previous?.invalid === invalid) return;
  document.querySelectorAll('#hr-modal .stay-options, #hr-modal .stay-deposit').forEach(el => el.remove());
  previous = { hash, target, invalid };
  if (!target) return;
  root.toggleAttribute('data-date-error', invalid);
  const trip = currentTrip();
  if (id) inspectApartment(root, trip, hash, id, invalid);
  else inspectResults(root, trip, hash);
}

let scheduled;
function schedule() {
  scheduled ??= requestAnimationFrame(() => {
    scheduled = undefined;
    inspect();
  });
}

window.addEventListener('hashchange', schedule);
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
