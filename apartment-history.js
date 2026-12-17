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

function apartmentUrl(id) {
  const url = new URL('apartments.html', document.baseURI);
  url.hash = `/detail/${id}`;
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

function makeCard(entry, saved) {
  const card = element('article', 'surface history-card');
  if (entry.photo) {
    const photo = element('img', 'history-card-photo');
    photo.src = entry.photo;
    photo.alt = '';
    photo.loading = 'lazy';
    photo.referrerPolicy = 'no-referrer';
    card.append(photo);
  }

  const body = element('div', 'history-card-body');
  const url = apartmentUrl(entry.id);
  const title = element('h3');
  const titleLink = element('a', 'history-card-title', entry.title);
  titleLink.href = url;
  title.append(titleLink);
  const actions = element('div', 'history-card-actions');
  const link = element('a', 'text-link', 'Проверить даты');
  link.href = url;
  link.setAttribute('aria-label', `Проверить даты: ${entry.title}`);
  actions.append(link);
  if (saved) {
    const remove = element('button', 'history-remove', 'Убрать');
    remove.type = 'button';
    remove.dataset.removeApartment = entry.id;
    remove.setAttribute('aria-label', `Убрать из сохранённых: ${entry.title}`);
    actions.append(remove);
  }
  body.append(title, actions);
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

  function renderPanel(panel, entries) {
    const cards = entries.map((entry) => makeCard(entry, panel === saved));
    panel.querySelector('.history-grid').replaceChildren(...cards);
    panel.querySelector('.history-empty').hidden = cards.length > 0;
  }

  return (state) => {
    if (shelf.hidden) selectTab(document.getElementById(state.saved.length ? 'saved-tab' : 'recent-tab'));
    shelf.hidden = !state.saved.length && !state.recent.length;
    renderPanel(recent, state.recent.slice(0, 2));
    renderPanel(saved, state.saved);
  };
}

export function initializeApartmentHistory() {
  const shelf = document.getElementById('apartment-history');
  const renderHistory = shelf && setupHistoryTabs(shelf);
  let state = readHistory() ?? emptyHistory();
  let active;
  let lastDetail;
  let frame;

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
    renderHistory?.(state);
    refreshSaveButton();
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
    manualLink.value = apartmentUrl(entry.id);

    save.addEventListener('click', () => {
      let saved;
      updateHistory((current) => {
        saved = !current.saved.some(({ id }) => id === entry.id);
        current.saved = saved ? [entry, ...current.saved] : current.saved.filter(({ id }) => id !== entry.id);
        return current;
      });
      status.textContent = saved
        ? persistent ? 'Квартира сохранена в этом браузере.' : 'Квартира сохранена до закрытия страницы.'
        : 'Квартира убрана из сохранённых.';
    });

    copy.addEventListener('click', async () => {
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
    const id = getOpenApartmentId();
    const modal = document.getElementById('hr-modal');
    const card = id && modal?.querySelector('.hotel-detail');
    const heading = card && card.querySelector('.hotel-detail__content-title');
    const title = heading?.textContent.trim();
    if (!title) {
      active = undefined;
      return;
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
    renderHistory?.(state);
    refreshSaveButton();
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

  renderHistory?.(state);
  window.addEventListener('hashchange', scheduleInspection);
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) restoreHistory();
  });
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) restoreHistory();
  });
  new MutationObserver(scheduleInspection).observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
  scheduleInspection();
}
