// В кэш попадают только файлы из этого списка, без параметров посетителя.
const scope = self.registration.scope;
const prefix = 'doma-on-don:' + scope + ':';
const version = prefix + '1.7.0';
const pages = ['index.html', 'apartments.html', 'booking.html', 'comment.html'];
const media = ['main.jpeg', 'doma.svg', 'doma-180.png', 'doma-192.png', 'doma-512.png',
  'doma-maskable.png', 'phone.svg', 'max.svg', 'telegram.svg', 'whatsapp.svg'];
const shell = [...pages, ...media, 'app.webmanifest', 'style.css', 'pwa.js', 'apartment-history.js',
  'booking.js', 'booking-calendar.js', 'booking-options.js', 'contact.js', 'stay.js',
  'reviews.js', 'review-preview.js', 'review-ui.js'];
const publicUrl = name => new URL(name, scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache =>
    cache.addAll(shell.map(name => new Request(publicUrl(name), { cache: 'reload' })))));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function serve(request, name) {
  const match = () => caches.match(publicUrl(name), { cacheName: version });
  if (media.includes(name)) return (await match()) || fetch(request);
  // При доступном сервере всегда отдаём свежие HTML и код. Запросы к API,
  // формы, календарь и внешние изображения этот обработчик не перехватывает.
  let response;
  try {
    response = await fetch(request);
    if (response.status < 500) return response;
  } catch {
    // Сеть может пропасть и при navigator.onLine === true.
  }
  const cached = await match();
  if (!cached) return response || Response.error();
  if (!pages.includes(name)) return cached;
  const html = (await cached.text()).replace('<html lang="ru">', '<html lang="ru" data-offline>');
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  const path = request.url.slice(scope.length).split(/[?#]/)[0];
  const name = path || 'index.html';
  if (!shell.includes(name) || (pages.includes(name) && request.mode !== 'navigate')) return;
  event.respondWith(serve(request, name));
});
