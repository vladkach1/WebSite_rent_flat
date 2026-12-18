import './apartment-history.js';
import './booking-calendar.js';
import './booking-options.js';
import { bookingToken, rememberedTrip, tripQuery } from './stay.js';

const mount = document.querySelector('[data-booking-widget]');
const panel = mount.closest('.widget-panel');
const status = panel.querySelector('.widget-status');
const search = mount.dataset.bookingWidget === 'search';

// Виджет меняет даты через pushState. При смене фрагмента вручную
// или через «Назад» он может повторно использовать прежнюю форму.
window.addEventListener('hashchange', event => {
  const previous = new URL(event.oldURL).hash;
  const next = new URL(event.newURL).hash;
  const page = hash => hash.split('?')[0].replace(/^#\/detail\/\d+$/, '#/detail');
  if (next === location.hash && page(previous) === page(next) &&
      /^#\/(?:detail\/\d+|search)?(?:\?|$)/.test(next)) location.reload();
});

const mobileCards = matchMedia('(max-width: 1023px)');
let photoPress;

function cardGallery(event) {
  if (!mobileCards.matches || !(event.target instanceof Element)) return;
  const slide = event.target.closest('.hotel-card__slide');
  return slide?.closest(':is(#hr-widget, #hr-modal) .hotel-card > .swiper')?.swiper;
}

// Виджет выбирает фото по положению мыши. На мобильных оставляем свайпы
// самому Swiper, а направление одиночного нажатия определяем здесь.
document.addEventListener('mousemove', (event) => {
  if (cardGallery(event)) event.stopPropagation();
}, true);

// На сенсорном экране виджет может сменить кадр до события click.
document.addEventListener('pointerdown', (event) => {
  const gallery = cardGallery(event);
  photoPress = gallery && { gallery, index: gallery.realIndex, x: event.clientX, y: event.clientY };
}, true);

document.addEventListener('click', (event) => {
  const gallery = cardGallery(event);
  const press = photoPress;
  photoPress = undefined;
  if (!gallery || gallery.destroyed || gallery.slides.length < 2) return;

  event.preventDefault();
  event.stopPropagation();
  if (gallery.allowClick === false || press?.gallery !== gallery ||
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) return;

  const { left, width } = gallery.el.getBoundingClientRect();
  const step = press.x < left + width / 2 ? -1 : 1;
  const count = gallery.slides.length;
  const target = (press.index + step + count) % count;
  if (target === gallery.realIndex) return;
  if (gallery.params.loop) gallery.slideToLoop(target);
  else gallery.slideTo(target);
}, true);

function jumpToDates() {
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start' });
}

if (search) {
  // Внешний виджет забирает фрагмент URL себе. По ссылке из формы
  // сразу показываем памятку над поиском, не меняя выбранную поездку.
  const host = document.getElementById('host');
  if (host && location.hash === '#host') {
    host.parentElement.prepend(host);
    history.replaceState(history.state, '', location.pathname + location.search);
  }
  for (const link of document.querySelectorAll('[data-date-jump]')) {
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      jumpToDates();
    });
  }
  if (location.hash === '#date-search') {
    history.replaceState(history.state, '', location.pathname + location.search);
    requestAnimationFrame(jumpToDates);
  }
}

// Параметры явной ссылки на поиск или квартиру всегда важнее истории.
if (search && (!location.hash || location.hash === '#/')) {
  const trip = rememberedTrip();
  if (trip) history.replaceState(history.state, '', '#/' + tripQuery(trip));
}

function showStatus(message) {
  status.textContent = message;
  status.hidden = !message;
}

function showFallback() {
  showStatus(search
    ? 'Поиск по датам пока недоступен. Уточните свободные даты по телефону.'
    : 'Каталог пока недоступен. Обновите страницу или свяжитесь с нами.');
}

async function loadWidget() {
  const timeout = setTimeout(showFallback, 8_000);
  const observer = new MutationObserver(() => {
    if (!mount.firstElementChild) return;
    clearTimeout(timeout);
    observer.disconnect();
    showStatus('');
  });

  showStatus(search ? 'Загружаем поиск по датам…' : 'Загружаем каталог…');
  observer.observe(mount, { childList: true });

  try {
    await import('https://homereserve.ru/widget.js');
    const method = search ? 'initWidgetSearch' : 'initWidgetList';
    await window.homereserve[method]({ token: bookingToken, navigation: true });
  } catch {
    clearTimeout(timeout);
    observer.disconnect();
    showFallback();
  }
}

if (!document.documentElement.hasAttribute('data-offline')) await loadWidget();
