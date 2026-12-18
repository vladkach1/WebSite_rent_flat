const dialog = document.createElement('dialog');
dialog.className = 'surface contact-dialog';
dialog.setAttribute('aria-labelledby', 'contact-title');
dialog.innerHTML = `
  <div class="contact-panel">
    <div class="contact-heading">
      <h2 id="contact-title">Связаться с владельцем</h2>
      <button type="button" class="contact-close" aria-label="Закрыть">×</button>
    </div>
    <a class="contact-option" href="https://max.ru/u/f9LHodD0cOIvoSHazfxsOThUctEr0We9afsKjg6Q_576GYKLmIl36GZqSH8" target="_blank" rel="noopener">
      <img src="max.svg" alt="" width="36" height="36">
      MAX
    </a>
    <a class="contact-option" href="https://t.me/ani777777" target="_blank" rel="noopener">
      <img src="telegram.svg" alt="" width="36" height="36">
      Telegram
    </a>
    <a class="contact-option" href="https://wa.me/79061868978" target="_blank" rel="noopener">
      <img src="whatsapp.svg" alt="" width="36" height="36">
      WhatsApp
    </a>
    <a class="contact-option" href="tel:+79061868978">
      <img src="phone.svg" alt="" width="36" height="36">
      <span>Позвонить<small>+7 (906) 186-89-78</small></span>
    </a>
  </div>
`;
document.body.append(dialog);

// Панель навигации и кнопки в карточках появляются после загрузки страницы.
document.addEventListener('click', event => {
  if (event.target.closest?.('[data-contact]')) dialog.showModal();
});

dialog.querySelector('.contact-close').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

// Быстрое действие с иконки приложения открывает только выбор способа связи.
const url = new URL(location.href);
if (url.searchParams.get('contact') === '1') {
  url.searchParams.delete('contact');
  history.replaceState(history.state, '', url);
  dialog.showModal();
}
