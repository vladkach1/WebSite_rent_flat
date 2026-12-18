import { flatNames, today } from './stay.js';
import { reviewCard } from './review-ui.js';

const el = id => document.getElementById(id);
const dialog = document.querySelector('dialog');
const filters = document.querySelectorAll('[data-filter]');
let filter = 'all';
let before;
let sequence = 0;

function notify(message = '', error = false) {
  const box = el(dialog.open ? 'feedback' : 'status');
  box.hidden = !message;
  box.classList.toggle('error', error);
  box.textContent = message;
  if (message && (dialog.open || !el('login').hidden)) {
    box.scrollIntoView({ block: 'nearest' });
  }
}

function lock() {
  sequence++;
  dialog.close();
  el('panel').hidden = el('logout').hidden = true;
  el('login').hidden = false;
  el('list').replaceChildren();
  el('login').reset();
  resetInvite();
  notify();
}

async function api(action, data = {}) {
  const response = await fetch('api/owner', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Owner-Panel': '1' },
    body: JSON.stringify({ action, ...data }), signal: AbortSignal.timeout(12000)
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401) lock();
    throw new Error(result.error);
  }
  return result;
}

async function run(button, work) {
  if (button.disabled) return;
  button.disabled = true;
  notify();
  try { await work(); }
  catch (error) { notify(error.message || 'Проверьте соединение.', true); }
  finally { button.disabled = false; }
}

function card(row) {
  const article = reviewCard(row);
  article.querySelector('[data-report]').remove();
  if (row.hidden || row.reports.length) {
    const label = document.createElement('p');
    label.className = 'alert';
    label.textContent = row.hidden ? 'Скрыт от гостей' : 'Жалобы · ' + row.reports.join(', ');
    article.prepend(label);
  }
  const actions = document.createElement('div');
  actions.className = 'actions';
  function button(title, parent = actions) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'button button-outline';
    item.textContent = title;
    parent.append(item);
    return item;
  }
  function change(item, action, text) {
    run(item, async () => {
      await api(action, { id: row.id, text });
      if (action === 'reply') {
        article.replaceWith(card({ ...row, reply: text }));
        notify('Ответ сохранён.');
      } else {
        await load();
        notify({ hide: 'Отзыв скрыт.', restore: 'Отзыв снова виден гостям.', resolve: 'Жалобы закрыты.' }[action]);
      }
    });
  }
  const edit = button(row.reply ? 'Изменить ответ' : 'Ответить');
  edit.onclick = () => {
    const form = document.createElement('form');
    form.innerHTML = '<label class="form-field">Ответ владельца<textarea rows="4" required maxlength="2000"></textarea></label><div class="actions"><button class="button button-primary">Сохранить ответ</button></div>';
    const input = form.querySelector('textarea');
    input.value = row.reply ?? '';
    const cancel = button('Отмена', form.querySelector('.actions'));
    cancel.onclick = () => { form.remove(); actions.hidden = false; edit.focus(); };
    form.onsubmit = event => {
      event.preventDefault();
      change(form.querySelector('button'), 'reply', input.value.trim());
    };
    actions.hidden = true;
    article.append(form);
    input.focus();
  };
  if (row.reports.length) {
    const resolve = button('Закрыть жалобы');
    resolve.onclick = () => change(resolve, 'resolve');
  }
  const visibility = button(row.hidden ? 'Восстановить' : 'Скрыть');
  visibility.onclick = () => change(visibility, row.hidden ? 'restore' : 'hide');
  article.append(actions);
  return article;
}

async function load(append = false) {
  const current = ++sequence;
  const page = await api('list', { filter, before: append ? before : undefined });
  if (current !== sequence) return;
  el('login').hidden = true;
  el('panel').hidden = el('logout').hidden = false;
  filters.forEach((item, index) => {
    item.setAttribute('aria-pressed', String(item.dataset.filter === filter));
    item.querySelector('span').textContent = page.counts[['total','reports','hidden'][index]];
  });
  if (!append) el('list').replaceChildren();
  el('list').append(...page.rows.map(card));
  if (!el('list').children.length) el('list').textContent = {
    all: 'Отзывов пока нет.', reports: 'Открытых жалоб нет.', hidden: 'Скрытых отзывов нет.'
  }[filter];
  before = page.rows.at(-1)?.id;
  el('more').hidden = !page.more;
}

el('login').onsubmit = event => {
  event.preventDefault();
  run(el('login').querySelector('button'), async () => {
    await api('login', { password: el('password').value });
    el('login').reset();
    await load();
  });
};
el('logout').onclick = () => run(el('logout'), async () => { await api('logout'); lock(); });
for (const item of filters) item.onclick = () => run(item, () => {
  filter = item.dataset.filter;
  return load();
});
el('more').onclick = () => run(el('more'), () => load(true));
el('refresh').onclick = () => run(el('refresh'), () => load());

for (const [id, title] of Object.entries(flatNames)) el('apartment').add(new Option(title, id));
el('departure').max = today();

function resetInvite() {
  el('create').reset();
  el('create').hidden = false;
  el('result').hidden = true;
  el('message').value = el('link').value = '';
  el('feedback').textContent = '';
}
el('invite').onclick = () => {
  el('departure').max = today();
  dialog.showModal();
};
dialog.querySelector('.contact-close').onclick = () => dialog.close();
el('another').onclick = () => {
  resetInvite();
  dialog.scrollTop = 0;
  el('apartment').focus();
};
el('create').onsubmit = event => {
  event.preventDefault();
  run(el('create').querySelector('button'), async () => {
    const apartment = el('apartment').value;
    const { link } = await api('invite', {
      apartment, departure: el('departure').value, reference: el('reference').value.trim()
    });
    el('link').value = link;
    el('message').value = 'Здравствуйте! Спасибо, что выбрали «Дома на Дону». Поделитесь, пожалуйста, впечатлениями о квартире «' +
      flatNames[apartment] + '». Что понравилось и что нам стоит улучшить?\n\n' + link +
      '\n\nСсылка действует 30 дней. Регистрация не нужна.';
    el('create').hidden = true;
    el('result').hidden = false;
    dialog.scrollTop = 0;
  });
};
async function copy(id) {
  try {
    await navigator.clipboard.writeText(el(id).value);
    notify(id === 'link' ? 'Ссылка скопирована.' : 'Сообщение скопировано.');
  } catch {
    el(id).focus();
    el(id).select();
    notify('Скопируйте выделенный текст вручную.');
  }
}
el('copy').onclick = () => copy('message');
el('copy-link').onclick = () => copy('link');
window.addEventListener('pagehide', lock);
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
load().catch(error => {
  if (error.message !== 'Войдите в панель владельца.') notify(error.message, true);
});
