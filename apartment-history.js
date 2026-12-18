import { apartmentEntry, apartments, currentTrip, depositLabel, flatName, guestCount, nightCount, nights, range, rememberedTrip,
  rememberTrip, rubles, searchUrl, total, tripQuery } from './stay.js';
import { ratingText, requestReviews, watchReviews } from './review-ui.js';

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
        const title = flatName(entry.id, entry.title.trim().slice(0, 180));
        const address = typeof entry.address === 'string' ? entry.address.trim().slice(0, 180) : '';
        entries.set(entry.id, entry.sourceId === entry.id
          ? { id: entry.id, title, address, photo: photoUrl(entry.photo), sourceId: entry.id }
          : { id: entry.id, title });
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
  if (entry.photo && !document.documentElement.hasAttribute('data-offline')) {
    const cover = element('a', 'history-cover');
    cover.href = url;
    cover.setAttribute('aria-label', entry.title);
    const photo = element('img', 'history-card-photo');
    photo.src = entry.photo;
    photo.alt = '';
    photo.loading = 'lazy';
    photo.referrerPolicy = 'no-referrer';
    photo.addEventListener('error', () => cover.remove(), { once: true });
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
  const address = element('p', 'history-address', entry.address);
  const rate = element('p', 'history-rate');
  apartments(trip).then(rows => {
    const flat = rows?.find(row => String(row.id) === entry.id);
    if (!flat || !rate.isConnected) return;
    const amount = total(flat);
    if (amount) {
      rate.textContent = trip ? `${rubles(amount)} за ${nightCount(nights(trip))} · ${range(trip)}` : `от ${rubles(amount)} за ночь`;
      rate.append(element('span', 'card-deposit', depositLabel(flat)));
    } else if (trip && flat.availability === 'less_than_min_stay' && flat.min_stay) rate.textContent = 'Минимум ' + nightCount(flat.min_stay);
    else if (trip && flat.availability === 'unavailable') rate.textContent = 'Занято · ' + range(trip);
  });
  const phone = element('a', 'text-link offline-call', 'Позвонить владельцу');
  phone.href = 'tel:+79061868978';
  actions.prepend(phone);
  body.append(title, address, rate, actions);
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
    // После удаления последней квартиры оставляем видимой подсказку пустой вкладки.
    if (state.saved.length || state.recent.length) shelf.hidden = false;
    shelf.querySelector('[data-saved-count]').textContent = state.saved.length || '';
    renderPanel(recent, state.recent, trip);
    renderPanel(saved, state.saved, trip);
  };
}

const heart = '<svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 21 3.8 13C-2 7.2 5.7-.5 12 6 18.3-.5 26 7.2 20.2 13Z"/></svg>';

function mobileNavigation() {
  const nav = element('nav', 'mobile-nav');
  nav.setAttribute('aria-label', 'Быстрые действия');
  const icon = path => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="${path}"/></svg>`;
  nav.innerHTML = `
    <a href="index.html">${icon('M3 10 12 3l9 7v10H15v-7H9v7H3z')}Главная</a>
    <a href="booking.html#date-search">${icon('M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5')}Поиск</a>
    <a href="index.html?saved=1" data-favorites>${heart}<span hidden></span>Избранное</a>
    <button type="button" data-contact aria-haspopup="dialog">${icon('M3 11a9 8 0 1 1 5 7l-5 3 1.5-6A8 8 0 0 1 3 11ZM8 10h8m-8 3h5')}Связаться</button>`;
  const page = document.querySelector('.site-nav [aria-current]')?.getAttribute('href');
  const current = page === 'index.html' ? nav.children[0] : page === 'booking.html' ? nav.children[1] : null;
  current?.setAttribute('aria-current', 'page');
  document.body.append(nav);
  return nav;
}

// Все карточки одного списка используют общий запрос. При смене дат
// виджет может заново использовать элемент, пока прежний запрос в пути.
const displayed = new WeakMap();
let ratings;
function refreshRatings() {
  ratings = undefined;
  for (const card of document.querySelectorAll('.hotel-card')) {
    const view = displayed.get(card);
    if (view) showCardRating(card, view.id, view);
  }
}
if (document.querySelector('[data-booking-widget]')) watchReviews(refreshRatings);

async function showCardRating(card, id, view) {
  const request = ratings ??= requestReviews('/ratings').catch(() => []);
  const rows = await request;
  if (ratings !== request || !card.isConnected || displayed.get(card) !== view) return;
  const item = rows.find(row => row.apartmentId === id);
  card.querySelector('.flat-rating')?.remove();
  if (!item) return;
  const title = card.querySelector('.hotel-info__title');
  title?.append(element('small', 'flat-rating', ratingText(item)));
}

async function updateCardInfo(card, id) {
  const trip = card.closest('#hr-modal') ? currentTrip() : undefined;
  const key = id + tripQuery(trip);
  const price = card.querySelector('.price-info');
  const params = card.querySelector('.hotel-info__params');
  const old = displayed.get(card);
  if (!params) return;
  if (old?.key === key && old.price === price && old.params === params) {
    if (price && !price.contains(old.hold)) price.append(old.hold);
    return;
  }
  const view = { key, price, params, id };
  displayed.set(card, view);
  card.querySelectorAll('.card-deposit,.card-capacity,.flat-rating').forEach(el => el.remove());
  view.hold = element('span', 'card-deposit', 'Проверяем залог…');
  price?.append(view.hold);
  showCardRating(card, id, view);
  const rows = await apartments(trip);
  if (!card.isConnected || displayed.get(card) !== view) return;
  const flat = rows?.find(row => String(row.id) === id);
  view.hold.textContent = depositLabel(flat);
  if (!flat) return;
  if (Number.isInteger(flat.capacity) && flat.capacity > 0) {
    const capacity = flat.capacity === 1 ? '1 гость' : `До ${flat.capacity} гостей`;
    params.prepend(element('span', 'card-capacity', capacity));
    const beds = params.querySelector('.hotel-info__params-item:last-child span');
    if (beds && /^\d+(\+\d+)*$/.test(flat.sleeps)) beds.textContent = 'Спальные места ' + flat.sleeps;
  }
}

function initializeApartmentHistory() {
  const shelf = document.getElementById('apartment-history');
  const renderHistory = shelf && setupHistoryTabs(shelf);
  let state = readHistory() ?? emptyHistory();
  let trip = rememberedTrip();
  let lastHash;
  let openCalendar = new URLSearchParams(location.search).get('calendar') === '1';
  const welcome = document.querySelector('.return-panel');
  const localFlat = element('section', 'surface local-flat');
  localFlat.hidden = true;
  document.querySelector('.widget-panel')?.before(localFlat);

  function showLocalFlat() {
    const id = location.hash.match(/^#\/(?:detail|basket)\/(\d+)/)?.[1];
    const flat = id && [...state.saved, ...state.recent].find(item => item.id === id);
    const name = id && flatName(id, flat?.title);
    localFlat.hidden = !name;
    if (!name) return;
    localFlat.replaceChildren(element('h2', '', name));
    if (flat?.address) localFlat.append(element('p', '', flat.address));
    const dates = currentTrip();
    if (dates) localFlat.append(element('p', '', `Выбрано — ${range(dates)} · ${guestCount(dates)}`));
    localFlat.append(element('p', '', 'Чтобы проверить доступность этой квартиры, обновите страницу после подключения.'));
  }
  showLocalFlat();
  window.addEventListener('hashchange', showLocalFlat);
  const nav = mobileNavigation();
  const favorites = nav.querySelector('[data-favorites]');
  const badge = favorites.querySelector('span');
  const tools = element('div', 'header-tools');
  const phone = document.querySelector('.header-phone');
  const shortcut = element('a', 'saved-shortcut');
  shortcut.href = 'index.html?saved=1';
  shortcut.innerHTML = heart + '<span></span>';
  phone.before(tools);
  tools.append(shortcut, phone);
  let active;
  let frame;

  function jumpToHistory(saved) {
    shelf.hidden = false;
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
    badge.hidden = !size;
    badge.textContent = size;
    favorites.setAttribute('aria-label', `Избранное, ${size}`);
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
      info.textContent = `${range(trip)} · ${guestCount(trip)}`;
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
    const showSaved = event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return;
      event.preventDefault();
      jumpToHistory(true);
    };
    favorites.addEventListener('click', showSaved);
    shortcut.addEventListener('click', showSaved);
    const savedTab = document.getElementById('saved-tab');
    let visible = false;
    const updateNavigation = () => {
      const selected = visible && savedTab.getAttribute('aria-selected') === 'true';
      favorites.setAttribute('aria-current', selected ? 'location' : 'false');
      nav.children[0].setAttribute('aria-current', selected ? 'false' : 'page');
    };
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      updateNavigation();
    }, { rootMargin: '0px 0px -70px' }).observe(shelf);
    new MutationObserver(updateNavigation).observe(savedTab, { attributes: true, attributeFilter: ['aria-selected'] });
    welcome.querySelector('[data-history-jump]').onclick = () => jumpToHistory(!!state.saved.length);
    welcome.querySelector('.clear-trip').onclick = () => {
      rememberTrip(null);
      history.replaceState(null, '', 'index.html');
      location.reload();
    };
  }

  function refreshSaveButton() {
    if (!active) return;
    const saved = state.saved.some(({ id }) => id === active.entry.id);
    active.save.textContent = saved ? 'Сохранено' : 'Сохранить';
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
    for (const card of document.querySelectorAll(':is(#hr-widget, #hr-modal) .hotel-card:not(.map)')) {
      const id = card.querySelector('[data-swiper-id]')?.dataset.swiperId;
      const label = card.querySelector('.hotel-info__title span');
      if (!validId.test(id) || !label?.textContent.trim()) continue;
      const title = flatName(id, label.textContent.trim());
      if (label.textContent !== title) label.textContent = title;
      updateCardInfo(card, id);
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
        toggleSaved({ id, title });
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
    if (saved) refreshMetadata();
    return saved;
  }

  // Также восстанавливаем старые списки без потери избранного.
  async function refreshMetadata() {
    if (!state.recent.length && !state.saved.length) return;
    const rows = await apartments(currentTrip() ?? trip);
    if (!rows) return;
    const enrich = item => {
      const next = apartmentEntry(item.id, item.title, rows);
      return next.sourceId ? next : item;
    };
    const changed = item => {
      const next = enrich(item);
      return next.sourceId !== item.sourceId || next.address !== item.address ||
        next.photo !== item.photo || next.title !== item.title;
    };
    if (active) Object.assign(active.entry, enrich(active.entry));
    if (![...state.saved, ...state.recent].some(changed)) return;
    updateHistory(current => ({ saved: current.saved.map(enrich), recent: current.recent.map(enrich) }));
  }

  function addDetailActions(target, entry) {
    target.querySelector('[data-apartment-actions]')?.remove();
    const actions = element('div', 'apartment-actions');
    actions.dataset.apartmentActions = '';
    const save = element('button', 'button button-outline', 'Сохранить');
    save.type = 'button';
    save.setAttribute('aria-label', 'Сохранить квартиру');
    const share = navigator.share && matchMedia('(max-width: 767px)').matches;
    const copy = element('button', 'button button-outline', share ? 'Поделиться' : 'Скопировать ссылку');
    copy.type = 'button';
    copy.title = 'Скопировать ссылку на квартиру';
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
      if (share) {
        try {
          await navigator.share({ title: entry.title, url: manualLink.value });
          return;
        } catch (error) {
          if (error.name === 'AbortError') return;
        }
      }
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
    const title = heading && flatName(id, heading.textContent.trim());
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

    if (active?.entry.id === id && active.heading === heading
        && active.entry.title === title
        && active.save.isConnected) return;

    const known = state.saved.find((entry) => entry.id === id) ?? state.recent.find((entry) => entry.id === id);
    const entry = { ...known, id, title };
    const save = addDetailActions(heading.parentElement, entry);
    active = { heading, entry, save };
    updateHistory((current) => {
      current.recent = [entry, ...current.recent.filter((item) => item.id !== id)].slice(0, 6);
      current.saved = current.saved.map((item) => item.id === id ? entry : item);
      return current;
    });
    refreshMetadata();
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
  if (shelf) refreshMetadata();
  if (shelf && new URLSearchParams(location.search).has('saved')) {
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
