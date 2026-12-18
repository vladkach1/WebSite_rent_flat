import { apartments, count, currentTrip, nightCount, nights, range, rememberedTrip,
  rememberTrip, rubles, searchUrl, total, tripQuery } from './stay.js';

const storageKey = 'rent-flat.apartments.v1';
const validId = /^[1-9]\d{0,14}$/;
const emptyHistory = () => ({ saved: [], recent: [] });
let persistent = true;

function photoUrl(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    return url.origin === 'https://img.realtycalendar.ru' ? url.href : '';
  } catch {
    return '';
  }
}

function readHistory() {
  if (!persistent) return;
  let value;
  try {
    value = localStorage.getItem(storageKey);
  } catch {
    persistent = false;
    return;
  }

  function readList(list) {
    if (!Array.isArray(list)) return [];
    const entries = new Map();
    for (const entry of list) {
      if (typeof entry?.id === 'string' && validId.test(entry.id)
          && typeof entry.title === 'string' && entry.title.trim() && !entries.has(entry.id)) {
        entries.set(entry.id, { id: entry.id, title: entry.title.trim().slice(0, 180), photo: photoUrl(entry.photo) });
      }
    }
    return [...entries.values()];
  }

  try {
    const record = JSON.parse(value);
    return { saved: readList(record?.saved), recent: readList(record?.recent).slice(0, 6) };
  } catch {
    return emptyHistory();
  }
}

function apartmentUrl(id, trip, calendar = false) {
  const url = new URL('apartments.html', document.baseURI);
  if (calendar) url.searchParams.set('calendar', '1');
  url.hash = `/detail/${id}` + tripQuery(trip);
  return url.href;
}

export function getOpenApartmentId() {
  return location.hash.match(/^#\/detail\/([1-9]\d{0,14})\/?(?:\?|$)/)?.[1];
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function makeCard(entry, saved, trip) {
  const card = element('article', 'surface history-card');
  const url = apartmentUrl(entry.id, trip);
  if (entry.photo) {
    const cover = element('a', 'history-cover');
    cover.href = url;
    cover.setAttribute('aria-label', entry.title);
    const photo = element('img', 'history-card-photo');
    photo.src = entry.photo;
    photo.alt = '';
    photo.loading = 'lazy';
    photo.referrerPolicy = 'no-referrer';
    cover.append(photo);
    card.append(cover);
  }

  const body = element('div', 'history-card-body');
  const title = element('h3');
  const titleLink = element('a', 'history-card-title', entry.title);
  titleLink.href = url;
  title.append(titleLink);
  const actions = element('div', 'history-card-actions');
  const link = element('a', 'text-link', 'Проверить даты');
  link.href = apartmentUrl(entry.id, trip, true);
  link.setAttribute('aria-label', `Проверить даты: ${entry.title}`);
  actions.append(link);
  if (saved) {
    const remove = element('button', 'history-remove', 'Убрать');
    remove.type = 'button';
    remove.dataset.removeApartment = entry.id;
    remove.setAttribute('aria-label', `Убрать из сохранённых: ${entry.title}`);
    actions.append(remove);
  }
  const rate = element('p', 'history-rate');
  apartments(trip).then(rows => {
    const flat = rows?.find(row => String(row.id) === entry.id);
    if (!flat || !rate.isConnected) return;
    const amount = total(flat);
    if (amount) {
      rate.textContent = trip ? `${rubles(amount)} за ${nightCount(nights(trip))} · ${range(trip)}` : `от ${rubles(amount)} за ночь`;
    } else if (trip && flat.min_stay) rate.textContent = 'Минимум ' + nightCount(flat.min_stay);
    else if (trip && flat.availability === 'unavailable') rate.textContent = 'Занято · ' + range(trip);
  });
  body.append(title, rate, actions);
  card.append(body);
  return card;
}

function setupHistoryTabs(shelf) {
  const tabs = [...shelf.querySelectorAll('[role="tab"]')];
  const recent = document.getElementById('recent-panel');
  const saved = document.getElementById('saved-panel');

  function selectTab(selected) {
    for (const tab of tabs) {
      const current = tab === selected;
      tab.tabIndex = current ? 0 : -1;
      tab.setAttribute('aria-selected', String(current));
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !current;
    }
  }

  for (const tab of tabs) {
    tab.addEventListener('click', () => selectTab(tab));
    tab.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(tab);
      const destinations = {
        ArrowLeft: tabs[(index + tabs.length - 1) % tabs.length],
        ArrowRight: tabs[(index + 1) % tabs.length],
        Home: tabs[0],
        End: tabs.at(-1),
      };
      const next = destinations[event.key];
      if (!next) return;
      event.preventDefault();
      selectTab(next);
      next.focus();
    });
  }

  function renderPanel(panel, entries, trip) {
    const cards = entries.map((entry) => makeCard(entry, panel === saved, trip));
    panel.querySelector('.history-grid').replaceChildren(...cards);
    panel.querySelector('.history-empty').hidden = cards.length > 0;
  }

  return (state, trip) => {
    if (shelf.hidden) selectTab(document.getElementById(state.saved.length ? 'saved-tab' : 'recent-tab'));
    shelf.hidden = !state.saved.length && !state.recent.length;
    shelf.querySelector('[data-saved-count]').textContent = state.saved.length || '';
    renderPanel(recent, state.recent, trip);
    renderPanel(saved, state.saved, trip);
  };
}

const heart = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 21 3.8 13C-2 7.2 5.7-.5 12 6 18.3-.5 26 7.2 20.2 13Z"/></svg>';

function initializeApartmentHistory() {
  const shelf = document.getElementById('apartment-history');
  const renderHistory = shelf && setupHistoryTabs(shelf);
  let state = readHistory() ?? emptyHistory();
  let trip = rememberedTrip();
  let lastHash;
  let openCalendar = new URLSearchParams(location.search).get('calendar') === '1';
  const welcome = document.querySelector('.return-panel');
  const tools = element('div', 'header-tools');
  const phone = document.querySelector('.header-phone');
  const shortcut = element('a', 'saved-shortcut');
  shortcut.href = 'index.html?saved=1';
  shortcut.innerHTML = heart + '<span></span>';
  phone.before(tools);
  tools.append(shortcut, phone);
  let active;
  let lastDetail;
  let frame;

  function jumpToHistory(saved) {
    const tab = document.getElementById(saved ? 'saved-tab' : 'recent-tab');
    tab.click();
    tab.focus({ preventScroll: true });
    shelf.scrollIntoView({ block: 'start' });
  }

  function render() {
    const size = state.saved.length;
    shortcut.hidden = !size;
    shortcut.querySelector('span').textContent = size;
    shortcut.setAttribute('aria-label', `Сохранённые квартиры, ${size}`);
    renderHistory?.(state, trip);
    if (!welcome) return;
    const recent = state.recent[0];
    welcome.hidden = !trip && !size && !recent;
    if (welcome.hidden) return;
    const resume = welcome.querySelector('[data-continue]');
    const jump = welcome.querySelector('[data-history-jump]');
    const info = welcome.querySelector('[data-trip-description]');
    welcome.querySelector('.clear-trip').hidden = !trip;
    jump.hidden = !size && !recent;
    jump.textContent = size ? `Сохранённые · ${size}` : 'Вы смотрели';
    if (trip) {
      const guests = trip.adults + trip.children.length;
      info.textContent = `${range(trip)} · ${count(guests, 'гость', 'гостя', 'гостей')}`;
      resume.textContent = 'Продолжить поиск';
      resume.href = searchUrl(trip);
    } else {
      const flat = recent || state.saved[0];
      info.textContent = flat.title;
      resume.textContent = 'Проверить даты';
      resume.href = apartmentUrl(flat.id, null, true);
    }
  }

  if (shelf) {
    shortcut.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      jumpToHistory(true);
    });
    welcome.querySelector('[data-history-jump]').onclick = () => jumpToHistory(!!state.saved.length);
    welcome.querySelector('.clear-trip').onclick = () => {
      rememberTrip(null);
      location.replace('index.html');
    };
  }

  function refreshSaveButton() {
    if (!active) return;
    const saved = state.saved.some(({ id }) => id === active.entry.id);
    active.save.textContent = saved ? 'Сохранено' : 'Сохранить квартиру';
    active.save.setAttribute('aria-pressed', String(saved));
  }

  function updateHistory(change) {
    state = change(readHistory() ?? state);
    if (persistent) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(state));
      } catch {
        persistent = false;
      }
    }
    render();
    refreshSaveButton();
    refreshHearts();
  }

  function refreshHearts() {
    for (const card of document.querySelectorAll(':is(#hr-widget, #hr-modal) .hotel-card')) {
      const id = card.querySelector('[data-swiper-id]')?.dataset.swiperId;
      const title = card.querySelector('.hotel-info__title')?.textContent.trim();
      if (!validId.test(id) || !title) continue;
      let button = card.querySelector('.save-heart');
      if (!button) {
        button = element('button', 'save-heart');
        button.type = 'button';
        button.innerHTML = heart;
        card.append(button);
      }
      const saved = state.saved.some(entry => entry.id === id);
      button.setAttribute('aria-pressed', String(saved));
      button.setAttribute('aria-label', (saved ? 'Убрать из сохранённых: ' : 'Сохранить: ') + title);
      button.onclick = event => {
        event.preventDefault();
        event.stopPropagation();
        const photo = photoUrl(card.querySelector('img.hotel-card__image')?.getAttribute('src'));
        toggleSaved({ id, title, photo });
      };
    }
  }

  function toggleSaved(entry) {
    let saved;
    updateHistory(current => {
      saved = !current.saved.some(item => item.id === entry.id);
      current.saved = saved ? [entry, ...current.saved] : current.saved.filter(item => item.id !== entry.id);
      return current;
    });
    return saved;
  }

  function addDetailActions(target, entry) {
    target.querySelector('[data-apartment-actions]')?.remove();
    const actions = element('div', 'apartment-actions');
    actions.dataset.apartmentActions = '';
    const save = element('button', 'button button-outline', 'Сохранить квартиру');
    save.type = 'button';
    save.setAttribute('aria-label', 'Сохранить квартиру');
    const copy = element('button', 'button button-outline', 'Скопировать ссылку');
    copy.type = 'button';
    const status = element('p', 'apartment-action-status');
    status.setAttribute('role', 'status');
    const manualLink = element('input', 'apartment-copy-link');
    manualLink.type = 'url';
    manualLink.readOnly = true;
    manualLink.hidden = true;
    manualLink.setAttribute('aria-label', 'Ссылка на квартиру');

    save.addEventListener('click', () => {
      const saved = toggleSaved(entry);
      status.textContent = saved
        ? persistent ? 'Квартира сохранена в этом браузере.' : 'Квартира сохранена до закрытия страницы.'
        : 'Квартира убрана из сохранённых.';
    });

    copy.addEventListener('click', async () => {
      manualLink.value = apartmentUrl(entry.id, currentTrip());
      try {
        await navigator.clipboard.writeText(manualLink.value);
        manualLink.hidden = true;
        status.textContent = 'Ссылка скопирована.';
      } catch {
        manualLink.hidden = false;
        manualLink.focus();
        manualLink.select();
        status.textContent = 'Скопируйте выделенную ссылку.';
      }
    });

    actions.append(save, copy, manualLink, status);
    target.append(actions);
    return save;
  }

  function inspectOpenApartment() {
    frame = undefined;
    if (lastHash !== location.hash) {
      lastHash = location.hash;
      const selected = currentTrip();
      if (selected && tripQuery(selected) !== tripQuery(trip)) {
        trip = selected;
        rememberTrip(trip);
        render();
      }
    }
    refreshHearts();
    const id = getOpenApartmentId();
    const modal = document.getElementById('hr-modal');
    const card = id && modal?.querySelector('.hotel-detail');
    const heading = card && card.querySelector('.hotel-detail__content-title');
    const title = heading?.textContent.trim();
    if (!title) {
      active = undefined;
      return;
    }

    if (openCalendar) {
      const input = card.querySelector('.inputs input');
      if (input) {
        openCalendar = false;
        history.replaceState(history.state, '', location.pathname + location.hash);
        input.click();
      }
    }

    const photo = photoUrl(card.querySelector('img[alt="Большая фотография"]')?.getAttribute('src'));
    if (lastDetail && lastDetail.id !== id && lastDetail.heading === heading
        && lastDetail.title === title && lastDetail.photo === photo) return;

    if (active?.entry.id === id && active.heading === heading
        && active.entry.title === title && (!photo || active.entry.photo === photo)
        && active.save.isConnected) return;

    const sameDetail = active?.entry.id === id && active.heading === heading && active.save.isConnected;
    const known = state.saved.find((entry) => entry.id === id) ?? state.recent.find((entry) => entry.id === id);
    const entry = sameDetail ? active.entry : { id, title, photo: photo || known?.photo || '' };
    entry.title = title;
    if (photo) entry.photo = photo;
    const save = sameDetail ? active.save : addDetailActions(heading.parentElement, entry);
    active = { heading, entry, save };
    lastDetail = { id, heading, title, photo };
    updateHistory((current) => {
      current.recent = sameDetail
        ? current.recent.map((item) => item.id === id ? entry : item)
        : [entry, ...current.recent.filter((item) => item.id !== id)].slice(0, 6);
      current.saved = current.saved.map((item) => item.id === id ? entry : item);
      return current;
    });
  }

  function scheduleInspection() {
    frame ??= requestAnimationFrame(inspectOpenApartment);
  }

  function restoreHistory() {
    state = readHistory() ?? state;
    trip = rememberedTrip();
    render();
    refreshSaveButton();
    refreshHearts();
  }

  shelf?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-remove-apartment]');
    if (!button) return;
    const { removeApartment } = button.dataset;
    updateHistory((current) => {
      current.saved = current.saved.filter(({ id }) => id !== removeApartment);
      return current;
    });
    const focusTarget = shelf.hidden
      ? document.getElementById('date-search')
      : shelf.querySelector('[data-remove-apartment]') ?? document.getElementById('saved-tab');
    focusTarget.focus();
  });

  render();
  if (shelf && state.saved.length && new URLSearchParams(location.search).has('saved')) {
    requestAnimationFrame(() => jumpToHistory(true));
  }
  window.addEventListener('hashchange', scheduleInspection);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restoreHistory();
  });
  window.addEventListener('storage', (event) => {
    if (event.key?.startsWith('rent-flat.') || event.key === null) restoreHistory();
  });
  if (!document.querySelector('[data-booking-widget]')) return;
  new MutationObserver(scheduleInspection).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
  scheduleInspection();
}
initializeApartmentHistory();
