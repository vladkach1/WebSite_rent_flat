// В адресе и памяти поездки остаются только даты и состав гостей.
export const bookingToken = 'l8UdTAWoJO';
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

function validDate(date) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && shift(date, 0) === date;
}

export function parseTrip(query, earliest = today()) {
  const params = new URLSearchParams(query);
  const start = params.get('begin_date');
  const end = params.get('end_date');
  const adults = Number(params.get('adults') || 1);
  const children = params.get('children')?.split(',').map(Number) ?? [];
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
    }).then(data => data.apartments).catch(() => {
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
  const match = text?.match(/залог(?:а\)?)?\s*(?:[:—-]\s*)?(от\s+)?(\d{1,3}(?:\s?\d{3})?)\s*(?:р\.|руб|₽)/i);
  if (!match) return;
  return 'Залог ' + (match[1] ? 'от ' : '') + rubles(Number(match[2].replace(/\s/g, ''))) + ' отдельно';
}
