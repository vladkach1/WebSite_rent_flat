const html = document.documentElement;
const cachedPage = html.hasAttribute('data-offline') || !navigator.onLine;
const panel = document.querySelector('.install-panel');
const buttons = document.querySelectorAll('[data-install]');
const display = matchMedia('(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)');
const dismissKey = 'rent-flat.install-hidden-until';
let installed = false;
let installPrompt;
let hiddenUntil = 0;
try {
  hiddenUntil = Number(localStorage.getItem(dismissKey)) || 0;
} catch {
  // Установка доступна и с отключённым локальным хранилищем.
}

function renderInstall() {
  const hide = installed || display.matches || navigator.standalone || html.hasAttribute('data-offline');
  for (const button of buttons) {
    button.hidden = !!hide;
    button.textContent = installPrompt ? 'Установить приложение' : 'Как установить приложение';
  }
  if (panel) panel.hidden = !!hide || hiddenUntil > Date.now();
}

panel?.querySelector('.dismiss-install').addEventListener('click', () => {
  hiddenUntil = Date.now() + 30 * 86400000;
  try { localStorage.setItem(dismissKey, String(hiddenUntil)); } catch {}
  renderInstall();
});

function instructions() {
  const dialog = document.createElement('dialog');
  dialog.className = 'surface contact-dialog install-dialog';
  dialog.setAttribute('aria-labelledby', 'install-heading');
  dialog.innerHTML = `
    <div class="contact-panel">
      <div class="contact-heading">
        <h2 id="install-heading">Установить приложение</h2>
        <button type="button" class="contact-close" aria-label="Закрыть">×</button>
      </div>
      <div class="install-brand">
        <img src="doma-192.png" alt="" width="50" height="50">
        <div><strong>Дома на Дону</strong><small>Ростов-на-Дону · Без регистрации</small></div>
      </div>
      <details name="platform" data-platform="android">
        <summary>Android · Chrome</summary>
        <ol>
          <li>Откройте сайт в Chrome и нажмите ⋮ возле адресной строки.</li>
          <li>Выберите «Установить и создать ярлык» или «Добавить на главный экран».</li>
          <li>Подтвердите установку.</li>
        </ol>
      </details>
      <details name="platform" data-platform="apple">
        <summary>iPhone и iPad · Safari</summary>
        <ol>
          <li>Откройте сайт в Safari и нажмите «Поделиться».</li>
          <li>Выберите «На экран “Домой”».</li>
          <li>Если есть переключатель «Открыть как веб-приложение», включите его. Нажмите «Добавить».</li>
        </ol>
      </details>
      <details name="platform" data-platform="desktop">
        <summary>Компьютер · Chrome</summary>
        <ol>
          <li>Найдите значок установки справа от адреса сайта.</li>
          <li>Или откройте меню ⋮, затем «Транслировать, сохранить, поделиться» и «Установить страницу как приложение».</li>
        </ol>
      </details>
      <p>Если пункт установки недоступен, сохраните сайт в закладках. Для проверки дат и цены понадобится интернет.</p>
    </div>`;
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const platform = apple ? 'apple' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';
  const selected = dialog.querySelector('[data-platform="' + platform + '"]');
  dialog.querySelector('.install-brand').after(selected);
  selected.open = true;
  dialog.querySelector('.contact-close').onclick = () => dialog.close();
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  renderInstall();
});
window.addEventListener('appinstalled', () => {
  installed = true;
  installPrompt = null;
  renderInstall();
});
display.addEventListener('change', renderInstall);

async function install() {
  const prompt = installPrompt;
  if (!prompt) return instructions();
  installPrompt = null;
  try {
    await prompt.prompt();
    if ((await prompt.userChoice).outcome === 'accepted') installed = true;
  } catch {
    instructions();
  }
  renderInstall();
}
for (const button of buttons) button.addEventListener('click', install);

const notice = document.createElement('aside');
notice.className = 'connection-panel surface';
notice.setAttribute('role', 'status');
notice.innerHTML = `
    <div>
      <h2>Нет подключения к сайту</h2>
      <p>Для цен, свободных дат и отзывов нужен интернет. Можно открыть избранное или позвонить владельцу.</p>
    </div>
    <div class="connection-actions">
      <a class="button button-primary" href="tel:+79061868978">+7 (906) 186-89-78</a>
      <a class="button button-outline" href="index.html?saved=1">Избранное</a>
      <button type="button" class="text-link">Обновить</button>
    </div>`;
notice.querySelector('button').onclick = () => location.reload();
document.querySelector('.site-main').prepend(notice);

function connection(offline) {
  html.toggleAttribute('data-offline', offline);
  notice.hidden = !offline;
  renderInstall();
}
if (cachedPage) html.setAttribute('data-offline-load', '');
connection(cachedPage);
window.addEventListener('offline', () => connection(true));
window.addEventListener('online', () => {
  // При потере связи посреди оформления сохраняем введённые данные формы.
  if (cachedPage) location.reload();
  else connection(false);
});

if ('serviceWorker' in navigator && window.isSecureContext && !cachedPage) {
  navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
    // Без поддержки кэша остаются доступны обычный сайт и добавление ярлыка.
    if (panel) panel.querySelector('p').textContent = 'Возвращайтесь к поиску квартир прямо с главного экрана.';
  });
}
