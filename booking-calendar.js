import { formatDay, nightCount, shift, today, widgetData } from './stay.js';

// RealtyCalendar создаёт календарь вне контейнера виджета и перерисовывает
// его при каждом выборе. Даты в data-calendar-day имеют формат ГГГГ-ММ-ДД.
const calendarSelector = '.vanilla-calendar_to-input';
const daySelector = 'button[data-calendar-day]';
const disabledClass = 'vanilla-calendar-day__btn_disabled';
const clearSelector = '.vanilla-calendar-info__clear';
const availability = new WeakMap();
const periods = new WeakMap();
const visibleRules = new WeakMap();
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function selection(calendar) {
  const first = calendar.querySelector('.vanilla-calendar-day_selected-first [data-calendar-day]')
    ?? calendar.querySelector('.vanilla-calendar-day:not([class*="selected-"]) .vanilla-calendar-day__btn_selected');
  const last = calendar.querySelector('.vanilla-calendar-day_selected-last [data-calendar-day]');
  // При смене месяца одна или обе границы периода могут оказаться вне сетки.
  const label = calendar.querySelector('.vanilla-calendar-footer__title')?.textContent;
  const previous = periods.get(calendar);
  const samePeriod = label && label === previous?.label;
  const params = new URLSearchParams(location.hash.split('?')[1]);
  const begin = params.get('begin_date');
  // Виджет обновляет адрес чуть позже подсветки дат. Если виден только
  // выезд, сохраняем заезд из предыдущего месяца до обновления адреса.
  const start = first?.dataset.calendarDay ?? (samePeriod ? previous.start : null)
    ?? begin ?? (last ? previous?.start : null);
  const end = last?.dataset.calendarDay ?? (samePeriod ? previous.end : null)
    ?? (begin === start ? params.get('end_date') : null);
  const period = { label, start: isoDate.test(start) ? start : null, end: isoDate.test(end) ? end : null };
  periods.set(calendar, period);
  return period;
}

// По одному только disabled нельзя узнать, занята ли ночь. Виджет
// блокирует также прошедшие дни и все даты до выбранного заезда.
function rulesForGrid(calendar, days, earliest, period) {
  const context = apartmentContext();
  if (!context || !days.length) return;
  const first = days[0].dataset.calendarDay;
  const last = days[days.length - 1].dataset.calendarDay;
  const begin = period.start < first && period.start >= earliest ? period.start : first;
  const start = begin < earliest ? earliest : begin;
  const end = period.end > last ? period.end : last;
  if (end < start || end > shift(start, 366)) return;
  const key = JSON.stringify([context, start, end]);
  const current = visibleRules.get(calendar);
  if (current?.key === key) return current.days;

  // При выборе дат виджет перестраивает сетку. Не запрашиваем тот же
  // месяц повторно и не переносим ответ на другую квартиру или месяц.
  const grid = { key };
  visibleRules.set(calendar, grid);
  grid.ready = loadCalendar(context, start, end).then(rows => {
    if (!rows || !calendar.isConnected || visibleRules.get(calendar) !== grid) return;
    grid.days = new Map(rows.map(row => [row.date, row]));
    grid.blocked = rows.filter(row => row.available === false).map(row => row.date).sort();
    refreshCalendar(calendar);
  });
}

function markDay(day, status) {
  if (day.dataset.stayStatus === status) return;
  if (!status) {
    delete day.dataset.stayStatus;
    day.removeAttribute('aria-label');
    return;
  }
  day.dataset.stayStatus = status;
  day.setAttribute('aria-label', `${formatDay(day.dataset.calendarDay)}, ${status.toLowerCase()}`);
}

function refreshCalendar(calendar) {
  if (calendar.classList.contains('vanilla-calendar_hidden')) {
    visibleRules.delete(calendar);
    return;
  }
  const period = selection(calendar);
  const { start } = period;
  if (!calendar.querySelector(clearSelector)) return;
  const choosingStart = !start && !calendar.querySelector('.vanilla-calendar-day__btn_selected');
  const days = calendar.querySelectorAll(daySelector);
  const dates = availability.get(calendar) ?? new Map();
  availability.set(calendar, dates);
  const earliest = today();
  const priced = calendar.querySelector('.vanilla-calendar-day__popup');
  const rules = rulesForGrid(calendar, days, earliest, period);
  const firstBusyNight = start && visibleRules.get(calendar)?.blocked?.find(date => date >= start);
  const prev = calendar.querySelector('[data-calendar-arrow="prev"]');
  prev?.toggleAttribute('data-earlier-month', !!start &&
    days[0]?.dataset.calendarDay.slice(0, 7) > earliest.slice(0, 7));

  for (const day of days) {
    const date = day.dataset.calendarDay;
    const disabled = day.classList.contains(disabledClass);
    const price = day.parentElement.querySelector('.vanilla-calendar-text');
    const rule = rules?.get(date);
    const busy = rule?.available === false || (!rule && date >= earliest && priced && disabled && !price);
    // В день следующего заселения утренний выезд может быть разрешён.
    const checkout = date === firstBusyNight && date > start && rule?.closed_on_departure === false;
    const departureOnly = checkout || (rule?.available && rule.closed_on_arrival && !rule.closed_on_departure);
    markDay(day, departureOnly ? 'Только выезд' : busy ? 'Занято' : undefined);
    day.toggleAttribute('data-checkout', !!checkout);
    if (choosingStart && !price?.classList.contains('vanilla-calendar-text_loading')) {
      dates.set(date, !disabled);
    }
    const available = !disabled || (dates.get(date) ?? (!priced || /\d/.test(price?.textContent ?? '')));
    const earlier = start && date >= earliest && date < start && available && !day.disabled &&
      !busy && !rule?.closed_on_arrival;
    day.toggleAttribute('data-earlier-arrival', !!earlier);
    if (disabled) day.tabIndex = earlier || checkout ? 0 : -1;
  }
}

// Используем обычные кнопки виджета, чтобы проверка свободных ночей,
// минимального срока и расчёт цены остались у RealtyCalendar.
function chooseDay(calendar, date) {
  const day = calendar.querySelector(`button[data-calendar-day="${date}"]`);
  if (!day || day.disabled || (day.classList.contains(disabledClass) && !day.hasAttribute('data-checkout'))) return false;
  day.click();
  return true;
}

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));

async function calendarReady(calendar) {
  const deadline = performance.now() + 3000;
  do {
    await nextFrame();
    if (!calendar.isConnected || calendar.classList.contains('vanilla-calendar_hidden')) return false;
    if (!calendar.querySelector('.vanilla-calendar-text_loading')) return true;
  } while (performance.now() < deadline);
  return false;
}

// На телефоне виден только один месяц. При изменении выезда заезд
// может быть на предыдущей странице календаря.
async function selectDate(calendar, date) {
  if (!date) return false;
  let previousFirst;
  while (await calendarReady(calendar)) {
    const days = calendar.querySelectorAll(daySelector);
    const first = days[0]?.dataset.calendarDay;
    const last = days[days.length - 1]?.dataset.calendarDay;
    if (!first || first === previousFirst) return false;
    if (first <= date && date <= last) return chooseDay(calendar, date);
    const direction = date < first ? 'prev' : 'next';
    const arrow = calendar.querySelector(`[data-calendar-arrow="${direction}"]`);
    if (!arrow || arrow.disabled || getComputedStyle(arrow).visibility === 'hidden') return false;
    previousFirst = first;
    arrow.click();
  }
  return false;
}

function showConflict(calendar, message, newStart) {
  const footer = calendar.querySelector('.vanilla-calendar-footer');
  if (!footer) return;
  footer.querySelector('.stay-conflict')?.remove();
  const notice = document.createElement('div');
  notice.className = 'stay-conflict';
  notice.setAttribute('role', 'alert');
  notice.textContent = message;
  if (newStart) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Заехать ' + formatDay(newStart);
    button.addEventListener('click', async () => {
      calendar.querySelector(clearSelector)?.click();
      await selectDate(calendar, newStart);
    });
    notice.append(' ', button);
  }
  footer.append(notice);
}

document.addEventListener('click', async (event) => {
  const calendar = event.target.closest?.(calendarSelector);
  if (!calendar) return;
  // Пока загружаются тарифы, пропускаем только клики самого виджета.
  if (calendar.getAttribute('aria-busy') === 'true') {
    if (event.isTrusted) {
      event.preventDefault();
      event.stopPropagation();
    }
    return;
  }
  const day = event.target.closest?.(daySelector);
  if (!day || day.disabled) return;
  const clear = calendar.querySelector(clearSelector);
  const { start, end } = selection(calendar);
  const date = day.dataset.calendarDay;
  if (!clear) return;
  const grid = visibleRules.get(calendar);
  const rule = grid?.days?.get(date);
  const isCheckout = day.hasAttribute('data-checkout');
  const arrival = !start || date < start;
  const begin = arrival ? date : start;
  const finish = arrival ? end : date;
  const blocked = grid?.blocked?.find(d => d >= begin && d < finish);
  const stop = message => {
    event.preventDefault();
    event.stopPropagation();
    showConflict(calendar, message, rule?.available && !rule.closed_on_arrival ? date : null);
  };
  if (arrival && rule?.closed_on_arrival) {
    stop(`${formatDay(date)} заезд невозможен. Выберите другой день.`);
    return;
  }
  if (blocked) {
    stop(`Ночь с ${formatDay(blocked)} на ${formatDay(shift(blocked, 1))} занята. Измените даты.`);
    return;
  }
  if (start && date > start && rule?.closed_on_departure) {
    stop(`${formatDay(date)} выезд невозможен. Выберите другой день.`);
    return;
  }
  if (!start) return;

  const changeArrival = date < start && day.hasAttribute('data-earlier-arrival');
  const changeDeparture = end && date > start && (!day.classList.contains(disabledClass) || isCheckout);
  if (!changeArrival && !changeDeparture) return;

  event.preventDefault();
  event.stopPropagation();
  if (date === end) return;

  calendar.setAttribute('aria-busy', 'true');
  try {
    if (changeArrival) {
      if (!await calendarReady(calendar) || !clear.isConnected) return;
      clear.click();
      if (!await selectDate(calendar, date) && !await selectDate(calendar, start)) return;
      await selectDate(calendar, end);
    } else {
      // Повторный выбор заезда переводит виджет в режим выбора выезда.
      if (!await selectDate(calendar, start)) return;
      if (!await selectDate(calendar, date)) await selectDate(calendar, end);
    }
  } finally {
    calendar.removeAttribute('aria-busy');
  }
}, true);

const dayMs = 86400000;

function dateReason(calendar, start, end) {
  const days = new Map(calendar.map(day => [day.date, day]));
  const arrival = days.get(start);
  const reasons = [];
  // Ночь в день выезда не входит в бронь. Запрет заезда не мешает
  // гостю, который заселился раньше, остаться на эту ночь.
  const busy = [];
  for (let time = Date.parse(start); time < Date.parse(end); time += dayMs) {
    const date = new Date(time).toISOString().slice(0, 10);
    if (days.get(date)?.available !== false) continue;
    const previous = busy.at(-1);
    if (previous?.to === time) previous.to += dayMs;
    else busy.push({ from: time, to: time + dayMs });
  }
  if (busy.length) {
    const ranges = busy.map(({ from, to }) => `с ${formatDay(from)} по ${formatDay(to)}`);
    reasons.push(`Квартира занята ${ranges.join(', ')}. Измените даты или выберите другую квартиру.`);
  }
  if (arrival?.closed_on_arrival && arrival.available) reasons.push(`${formatDay(start)} заехать нельзя. Выберите другой день заезда.`);
  if (days.get(end)?.closed_on_departure) reasons.push(`${formatDay(end)} выехать нельзя. Выберите другой день выезда.`);
  const min = Number(arrival?.min_stay);
  if (arrival?.available && !arrival.closed_on_arrival && Number.isSafeInteger(min) &&
      min > (Date.parse(end) - Date.parse(start)) / dayMs) {
    reasons.push(`При заезде ${formatDay(start)} минимум ${nightCount(min)}.`);
  }
  return reasons.join(' ');
}

function apartmentContext() {
  const match = location.hash.match(/^#\/(?:basket|detail)\/(\d+)\/?(?:\?(.*))?$/);
  if (!match) return;
  const params = new URLSearchParams(match[2]);
  const children = params.get('children');
  return {
    apartment_id: Number(match[1]),
    guests: {
      adults: Number(params.get('adults') || 1),
      children: children ? children.split(',').map(age => ({ age: Number(age) })) : []
    }
  };
}

async function loadCalendar({ apartment_id, guests }, start, end) {
  try {
    const { calendar } = await widgetData('calendar', { apartment_id, begin_date: start, end_date: end, guests });
    if (Array.isArray(calendar)) return calendar;
  } catch {
    // При сбое остаются данные и проверка самого виджета.
  }
}

// В форме виджет показывает лишь первую ошибку, даже если API вернул несколько причин.
async function clarifyDates(node, fallback) {
  const hash = location.hash;
  const context = apartmentContext();
  if (!context) return;
  const params = new URLSearchParams(hash.split('?')[1]);
  const start = params.get('begin_date');
  const end = params.get('end_date');
  if (!isoDate.test(start) || !isoDate.test(end) || start >= end ||
      !(Date.parse(end) - Date.parse(start) <= 366 * dayMs)) return;
  const calendar = await loadCalendar(context, start, end);
  if (!calendar || hash !== location.hash || !node.isConnected || node.data !== fallback) return;
  const reason = dateReason(calendar, start, end);
  if (reason) node.data = reason;
}

const unavailableDates = /^(?:(?:эти|выбранные|указанные)\s+)?даты\s+не\s*доступны(?:\s+для\s+бронирования)?[.!]?$/i;
const minimumStay = /^Длительность брони меньше минимальной[.!]?$/i;

function explainDateError(node) {
  if (!node.isConnected || !/даты|объект распродан|длительность брони|бронирование (минимум|доступно)/i.test(node.textContent)) return;
  if (node.nodeType === Node.ELEMENT_NODE) {
    const texts = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) explainDateError(texts.currentNode);
    return;
  }
  if (node.nodeType !== Node.TEXT_NODE ||
      !node.parentElement?.closest('#hr-modal, #hr-widget, .vanilla-calendar_to-input')) return;
  const message = node.data.trim();
  const minimum = message.match(/^Бронирование (?:минимум на|доступно от) (\d+) (?:дня|дней|день|суток)\.*$/i);
  if (minimum) {
    node.data = 'Минимум ' + nightCount(Number(minimum[1]));
  } else if (unavailableDates.test(message) || minimumStay.test(message)) {
    node.data = minimumStay.test(message)
      ? 'Срок проживания меньше минимального. Выберите более позднюю дату выезда.'
      : 'Квартиру нельзя забронировать на весь выбранный период. Попробуйте изменить дату заезда или выезда.';
    clarifyDates(node, node.data);
  } else if (message.endsWith(' объект распродан.')) {
    node.data = message.replace(' объект распродан.', ' квартира уже занята.');
  }
}

new MutationObserver((changes) => {
  for (const change of changes) {
    if (change.type === 'characterData') explainDateError(change.target);
    else change.addedNodes.forEach(explainDateError);
  }
  if (!changes.some(({ target, addedNodes }) =>
    target.closest?.(calendarSelector) || [...addedNodes].some(node => node.matches?.(calendarSelector)))) return;
  document.querySelectorAll(calendarSelector).forEach(refreshCalendar);
}).observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class'] });
