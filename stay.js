// В адресе и памяти поездки остаются только даты и состав гостей.
export const bookingToken = 'l8UdTAWoJO';
// Привязка к ID сохраняет название при смене порядка выдачи и цен.
export const flatNames = Object.freeze({
  293174: 'Янтарная на Комарова',
  293175: 'Светлая спальня на Комарова',
  293193: 'Для четверых на Комарова',
  293179: 'Две комнаты на первом этаже',
  293166: 'Уютная квартира для троих',
  293120: 'Квартира на 22-м этаже',
  293139: 'Две комнаты на Венеры'
});
export const flatName = (id, fallback) => Object.hasOwn(flatNames, id) ? flatNames[id] : fallback;
const tripKey = 'rent-flat.search.v1';
const moscow = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const displayDate = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const plurals = new Intl.PluralRules('ru');
const dayMs = 86400000;
export const today = () => moscow.format(new Date());
export const formatDay = date => displayDate.format(new Date(date));
export const nights = ({ start, end }) => (Date.parse(end) - Date.parse(start)) / dayMs;
export const shift = (date, offset) => new Date(Date.parse(date) + offset * dayMs).toISOString().slice(0, 10);
export const rubles = value => value.toLocaleString('ru-RU') + ' ₽';
export const count = (n, one, few, many) => `${n} ${({ one, few, many })[plurals.select(n)]}`;
export const nightCount = n => count(n, 'ночь', 'ночи', 'ночей');
export const range = ({ start, end }) => displayDate.formatRange(new Date(start), new Date(end));
export const guestCount = trip => count(trip.adults + trip.children.length, 'гость', 'гостя', 'гостей');

function validDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && shift(date, 0) === date;
}

export function parseTrip(query, earliest = today()) {
  const params = new URLSearchParams(query);
  const start = params.get('begin_date');
  const end = params.get('end_date');
  const adults = Number(params.get('adults') || 1);
  const ages = params.get('children');
  if (ages && !/^\d{1,2}(,\d{1,2})*$/.test(ages)) return;
  const children = ages ? ages.split(',').map(Number) : [];
  if (!validDate(start) || !validDate(end) || start < earliest || start >= end ||
      nights({ start, end }) > 366 || !Number.isInteger(adults) || adults < 1 || adults > 100 ||
      children.length > 30 || children.some(age => !Number.isInteger(age) || age < 0 || age > 17)) return;
  return { start, end, adults, children };
}

export function tripQuery(trip) {
  if (!trip) return '';
  const params = new URLSearchParams({ begin_date: trip.start, end_date: trip.end, adults: trip.adults });
  if (trip.children.length) params.set('children', trip.children.join(','));
  return '?' + params;
}

export function currentTrip() {
  return parseTrip(location.hash.split('?')[1]);
}

export function rememberedTrip() {
  try {
    const stored = localStorage.getItem(tripKey);
    const trip = parseTrip(stored);
    if (stored && !trip) localStorage.removeItem(tripKey);
    return trip;
  } catch {
    return undefined;
  }
}

export function rememberTrip(trip) {
  try {
    if (trip) localStorage.setItem(tripKey, tripQuery(trip));
    else localStorage.removeItem(tripKey);
  } catch {
    // В приватном режиме поиск работает и без записи на диск.
  }
}

export function searchUrl(trip) {
  // При смене только hash виджет может оставить старые результаты.
  const page = location.pathname.endsWith('/booking.html') ? 'index.html' : 'booking.html';
  return page + '#/search' + tripQuery(trip);
}

export async function widgetData(method, data) {
  const response = await fetch(`https://realtycalendar.ru/v2/widget/${bookingToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(6000)
  });
  if (!response.ok) throw new Error('Не удалось получить данные о поездке');
  return response.json();
}

// Сохранённые квартиры и подсказки используют один ответ для одних дат.
const searches = new Map();
export function apartments(trip) {
  if (globalThis.document?.documentElement.hasAttribute('data-offline')) return Promise.resolve();
  const key = tripQuery(trip);
  const now = Date.now();
  for (const [id, entry] of searches) {
    if (now - entry.time > 60000) searches.delete(id);
  }
  if (!searches.has(key)) {
    const request = widgetData('apartments', {
      page: 1, apartment_ids: [],
      begin_date: trip?.start ?? null, end_date: trip?.end ?? null,
      guests: { adults: trip?.adults ?? 1, children: (trip?.children ?? []).map(age => ({ age })) }
    }).then(data => Array.isArray(data.apartments) ? data.apartments : undefined).catch(() => {
      searches.delete(key);
      return undefined;
    });
    searches.set(key, { time: now, request });
  }
  return searches.get(key).request;
}

export function total(flat) {
  if (flat?.availability !== 'available') return;
  const price = flat.price?.common;
  const amount = price?.with_discount ?? price?.without_discount;
  if (Number.isFinite(amount) && amount > 0) return amount;
}

// Берём только явно указанную в описании сумму. Не обещаем условия возврата.
export function deposit(flat) {
  const text = flat?.desc?.replace(/<[^>]*>|&nbsp;/gi, ' ');
  const match = text?.match(/(?:залог(?:а\)?)?|страховой депозит)\s*(?:в размере\s*|[:—-]\s*)?(от\s+)?(\d{1,3}(?:\s?\d{3})?)\s*(?:р\.|руб|₽)/i);
  if (!match) return;
  return 'Залог ' + (match[1] ? 'от ' : '') + rubles(Number(match[2].replace(/\s/g, ''))) + ' отдельно';
}

export function depositLabel(flat) {
  return deposit(flat) ?? 'Залог уточните у владельца';
}

// Метаданные берём из одной записи каталога. DOM при смене маршрута
// может ещё содержать фотографию и адрес предыдущей квартиры.
export function apartmentEntry(id, fallback, rows) {
  const flat = rows?.find(row => String(row.id) === id);
  const title = flatName(id, flat?.title || fallback);
  if (!flat) return { id, title };
  const address = [typeof flat.city === 'string' && flat.city, flat.address].filter(Boolean).join(', ');
  const photo = flat.photos?.[0]?.url;
  return { id, title, address, photo: typeof photo === 'string' && photo.startsWith('https://img.realtycalendar.ru/') ? photo : '', sourceId: id };
}

export function checkInHours(flat) {
  const arrival = flat?.check_in_rules?.arrival_time;
  const departure = flat?.check_in_rules?.departure_time;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const parts = [];
  if (time.test(arrival?.from)) {
    parts.push('Заезд с ' + arrival.from + (time.test(arrival.to) ? ' до ' + arrival.to : ''));
  }
  if (time.test(departure?.to)) parts.push('Выезд до ' + departure.to);
  return parts.join(' · ');
}

// Сначала проверяем продление до минимума, затем соседние даты.
export function alternatives(trip, rows, earliest = today()) {
  const length = nights(trip);
  const min = Math.min(...rows.filter(row => row.availability === 'less_than_min_stay')
    .map(row => row.min_stay).filter(n => Number.isInteger(n) && n > length && n <= 366));
  const options = [];
  if (Number.isFinite(min)) options.push({ ...trip, end: shift(trip.start, min) });
  for (const offset of [1, -1, 2]) {
    const start = shift(trip.start, offset);
    if (start >= earliest) options.push({ ...trip, start, end: shift(trip.end, offset) });
  }
  return options.slice(0, 3);
}
