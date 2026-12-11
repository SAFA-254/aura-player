import { el, icon, pickImage, itemImages, itemArtists, toast } from './utils.js';
import { app, ui, scrollRootOf } from './state.js';
import { Auth } from './auth.js';
import { playOn, handleError } from './player.js';
import { closeSheet } from './navigation.js';

/* ---------- Строительные блоки списков ---------- */
export function eqBars() {
  return el('div', { class: 'eq', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'));
}

export function row({ img, iconName, iconClass, round, title, sub, current, onClick, action }) {
  const thumb = img
    ? el('img', { class: 'thumb' + (round ? ' round' : ''), src: img, alt: '', loading: 'lazy' })
    : el('div', { class: 'thumb-icon ' + (iconClass || ''), html: icon(iconName || 'music') });
  const node = el('div', { class: 'row' + (current ? ' current' : ''), role: onClick ? 'button' : null, tabindex: onClick ? '0' : null },
    thumb,
    el('div', { class: 'row-text' }, el('div', { class: 'row-title' }, title), sub ? el('div', { class: 'row-sub' }, sub) : null),
    current ? eqBars() : null,
    action || null,
  );
  if (onClick) {
    node.addEventListener('click', onClick);
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter') onClick(e); });
  }
  return node;
}

export function trackRow(t, onClick, withQueue = true, sub) {
  if (!t) return null;
  const action = withQueue && t.uri && !t.uri.startsWith('spotify:local:')
    ? el('button', {
        class: 'row-action', type: 'button', 'aria-label': 'Добавить в очередь', html: icon('addQueue'),
        onclick: async (e) => {
          e.stopPropagation();
          try { await app.api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (err) { handleError(err, false); }
        },
      })
    : null;
  return row({
    img: pickImage(itemImages(t), 64),
    title: t.name,
    sub: sub ?? itemArtists(t),
    current: t.uri === ui.trackUri,
    onClick,
    action,
  });
}

export function loader() { return el('div', { class: 'loader' }); }
export function note(text) { return el('div', { class: 'empty-note' }, text); }

// Список с подгрузкой страниц при прокрутке
export function pagedList(parent, fetchPage, renderItem, emptyText) {
  const list = el('div', { class: 'list' });
  const spin = loader();
  const sentinel = el('div', { style: 'height:1px' });
  parent.append(list, spin, sentinel);
  let offset = 0, done = false, loading = false;
  const io = new IntersectionObserver((entries) => { if (entries.some((x) => x.isIntersecting)) load(); }, { root: scrollRootOf(parent), rootMargin: '300px' });

  async function load() {
    if (loading || done || !list.isConnected && offset > 0) return;
    loading = true;
    spin.hidden = false;
    try {
      const page = await fetchPage(offset);
      const items = page?.items || [];
      items.forEach((it, i) => { const n = renderItem(it, offset + i); if (n) list.append(n); });
      offset += items.length;
      done = !page?.next || items.length === 0;
      if (offset === 0 && emptyText) list.append(note(emptyText));
    } catch (e) {
      done = true;
      list.append(note(e.status === 403 || e.status === 404
        ? 'Spotify не даёт показать этот список.'
        : e.status === 429 ? 'Spotify просит подождать — слишком много запросов. Попробуй через минуту.'
        : e.status ? `Spotify не отдал список (ошибка ${e.status}).` : 'Не удалось загрузить. Проверь интернет.'));
    } finally {
      loading = false;
      spin.hidden = true;
      if (done) io.disconnect();
    }
  }
  io.observe(sentinel);
  load();
  return list;
}

export function chipGroup(options, value, onPick) {
  const wrap = el('div', { class: 'tabs' });
  for (const [v, label] of options) {
    const b = el('button', { class: 'tab' + (v === value ? ' active' : ''), type: 'button' }, label);
    b.addEventListener('click', () => {
      wrap.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === b));
      onPick(v);
    });
    wrap.append(b);
  }
  return wrap;
}

export function switchRow(label, checked, onChange) {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch-row' }, el('span', {}, label), el('span', { class: 'switch' }, input, el('i')));
}

export function needRelogin(e) {
  if (e.status === 401 || e.status === 403) {
    return el('div', {},
      note('Нужно разрешить Aura доступ к этим данным. Войди ещё раз — это займёт пару секунд.'),
      el('button', { class: 'btn-primary more-btn', type: 'button', onclick: () => Auth.login() }, 'Войти заново'));
  }
  return note('Не удалось загрузить. Проверь интернет.');
}

export function playButtons(uri) {
  return el('div', { class: 'hero-actions' },
    el('button', { class: 'btn-primary', type: 'button', html: icon('play') + 'Слушать',
      onclick: async () => { if (await playOn({ context_uri: uri }, false)) closeSheet(); } }),
    el('button', { class: 'btn-ghost', type: 'button', html: icon('shuffle') + 'Вперемешку',
      onclick: async () => { if (await playOn({ context_uri: uri }, true)) closeSheet(); } }));
}

export function heroTitle(title, sub, onSubClick) {
  return el('div', {},
    el('div', { class: 'row-title', style: 'font-size:21px;white-space:normal' }, title),
    sub ? el(onSubClick ? 'button' : 'div', { class: 'row-sub', type: onSubClick ? 'button' : null, onclick: onSubClick, style: 'white-space:normal' }, sub) : null);
}

// Карточка в горизонтальной ленте
export function card({ img, title, sub, round, onClick, iconName = 'music' }) {
  return el('button', { class: 'card' + (round ? ' round' : ''), type: 'button', onclick: onClick },
    img ? el('img', { src: img, alt: '', loading: 'lazy' }) : el('div', { class: 'card-ph', html: icon(iconName) }),
    el('div', { class: 'card-title' }, title),
    sub ? el('div', { class: 'card-sub' }, sub) : null);
}

export function shelf(title, cards) {
  if (!cards.length) return null;
  return el('section', { class: 'shelf' }, el('h2', { class: 'shelf-title' }, title), el('div', { class: 'hrow' }, ...cards));
}
