import { el, icon, sleep, fmtLong, fmtTime, pickImage, itemImages, itemArtists, plural, toast } from '../utils.js';
import { app, ui, smart, scrollRootOf } from '../state.js';
import { buildTheme, extractPalette } from '../theme.js';
import { eqBars, loader, note, row } from '../ui-kit.js';
import { playOn, handleError } from '../player.js';
import { smartShuffle } from '../smart.js';
import { shareLink } from '../share.js';
import { openSheet, closeSheet } from '../navigation.js';
import { trackActionsView } from './browse.js';

/* ---------- Плейлист как в Spotify ----------
   Шапка в цвете обложки, «N треков · 3 ч 12 мин», круглая ▶, ✦ умное перемешивание,
   поиск и сортировка, закреплённая мини-шапка при прокрутке, свайп вправо — в очередь. */
export function tracklistView(src) {
  // src: { title, sub, img, contextUri, fetch(offset) → page, pick(item) → { t, added }, smart(), shareUrl, icon }
  return {
    title: src.title,
    render(body) {
      const tracks = [];
      let sort = 'default', query = '', done = false;

      const play = async (t, shuffle = null) => {
        const ctx = src.contextUri || (src.context ? await src.context().catch(() => null) : null);
        let ok = ctx && await playOn({ context_uri: ctx, ...(t ? { offset: { uri: t.uri } } : {}) }, shuffle);
        // Нет контекста или Spotify его не принял — играем списком загруженных треков
        if (!ok && tracks.length) {
          const from = t ? Math.max(0, tracks.findIndex((x) => x.t.uri === t.uri)) : 0;
          ok = await playOn({ uris: tracks.slice(from, from + 100).map((x) => x.t.uri) }, shuffle);
        }
        if (ok) closeSheet();
      };

      const meta = el('div', { class: 'pl-meta' }, 'Загружаю треки…');
      const smartBtn = el('button', { class: 'pl-icon smart', type: 'button', 'aria-label': 'Умное перемешивание', html: icon('sparkle'),
        onclick: async () => { const base = src.smart ? await src.smart(tracks) : tracks.map((x) => x.t); if (await smartShuffle(base)) closeSheet(); } });
      const shuffleBtn = el('button', { class: 'pl-icon', type: 'button', 'aria-label': 'Вперемешку', html: icon('shuffle'),
        onclick: () => play(tracks.length ? tracks[Math.floor(Math.random() * tracks.length)].t : null, true) });
      const moreBtn = el('button', { class: 'pl-icon', type: 'button', 'aria-label': 'Ещё', html: icon('more'),
        onclick: () => openSheet(listMenuView(src, tracks)) });
      const playBtn = el('button', { class: 'pl-play', type: 'button', 'aria-label': 'Слушать', html: icon('play'),
        onclick: () => play(null, false) });

      const head = el('header', { class: 'pl-head' },
        src.img ? el('img', { class: 'pl-cover', src: src.img, alt: '' })
          : el('div', { class: 'pl-cover pl-cover-ph', html: icon(src.icon || 'music') }),
        el('h2', { class: 'pl-title' }, src.title),
        src.sub ? el('div', { class: 'pl-sub' }, src.sub) : null,
        meta,
        el('div', { class: 'pl-actions' }, smartBtn, shuffleBtn, moreBtn, el('div', { style: 'flex:1' }), playBtn));

      const search = el('input', { class: 'pl-search', type: 'search', placeholder: 'Найти в списке' });
      const sorter = el('select', { class: 'pl-sort', 'aria-label': 'Сортировка' },
        el('option', { value: 'default' }, 'По порядку'), el('option', { value: 'added' }, 'Недавно добавленные'),
        el('option', { value: 'title' }, 'По названию'), el('option', { value: 'artist' }, 'По артисту'));
      const tools = el('div', { class: 'pl-tools' }, search, sorter);
      const list = el('div', { class: 'list pl-list' });
      const spin = loader();

      // Закреплённая мини-шапка: появляется, когда большая уехала вверх
      const sticky = el('div', { class: 'pl-sticky' },
        el('button', { class: 'pl-play small', type: 'button', 'aria-label': 'Слушать', html: icon('play'), onclick: () => play(null, false) }));
      body.append(sticky, head, tools, list, spin);
      requestAnimationFrame(() => {
        const io = new IntersectionObserver(([e]) => sticky.classList.toggle('show', !e.isIntersecting), { root: scrollRootOf(body), threshold: 0 });
        io.observe(playBtn);
      });

      // Цвет шапки — из обложки
      if (src.img) {
        const im = new Image();
        im.crossOrigin = 'anonymous';
        im.onload = () => { const th = buildTheme(extractPalette(im)); head.style.setProperty('--pl-color', th.bg1); sticky.style.setProperty('--pl-color', th.bg1); };
        im.src = src.img;
      }

      const draw = () => {
        let view = tracks;
        if (query) {
          const q = query.toLowerCase();
          view = view.filter(({ t }) => t.name.toLowerCase().includes(q) || itemArtists(t).toLowerCase().includes(q));
        }
        if (sort === 'title') view = [...view].sort((a, b) => a.t.name.localeCompare(b.t.name));
        else if (sort === 'artist') view = [...view].sort((a, b) => itemArtists(a.t).localeCompare(itemArtists(b.t)));
        else if (sort === 'added') view = [...view].sort((a, b) => (b.added || '').localeCompare(a.added || ''));
        list.replaceChildren(...view.map((x) => plRow(x.t, x.n, () => play(x.t))));
        if (done && !view.length) list.append(note(query ? 'Ничего не нашлось' : 'Здесь пока пусто'));
      };
      const updateMeta = () => {
        const dur = tracks.reduce((s, x) => s + (x.t.duration_ms || 0), 0);
        meta.textContent = `${tracks.length} ${plural(tracks.length, 'трек', 'трека', 'треков')}` + (done && dur ? ' · ' + fmtLong(dur) : '');
      };
      search.addEventListener('input', () => { query = search.value.trim(); draw(); });
      sorter.addEventListener('change', () => { sort = sorter.value; draw(); });

      // Грузим всё (до 2000 треков), показывая по мере загрузки
      (async () => {
        try {
          for (let offset = 0; offset < 2000 && list.isConnected !== false; offset += 50) {
            const page = await src.fetch(offset);
            for (const it of page?.items || []) {
              const x = src.pick(it);
              if (!x?.t?.uri || x.t.type === 'episode') continue;
              x.n = tracks.length + 1;
              tracks.push(x);
              if (sort === 'default' && !query) list.append(plRow(x.t, x.n, () => play(x.t)));
            }
            updateMeta();
            if (!page?.next || !(page.items || []).length) break;
            if (!body.isConnected) return;
            await sleep(250); // длинный список грузим не торопясь, чтобы не упереться в лимит Spotify
          }
        } catch (e) {
          list.append(note(e.status === 403 || e.status === 404
            ? 'Spotify не показывает треки чужих плейлистов, но кнопка ▶ всё равно включит его.'
            : 'Не удалось загрузить список. Проверь интернет.'));
        }
        done = true;
        spin.hidden = true;
        updateMeta();
        if (sort !== 'default' || query || !tracks.length) draw();
      })();
    },
  };
}

// Строка трека: номер (или эквалайзер у играющего), обложка, название, артист, длительность
export function plRow(t, n, onPlay) {
  const current = t.uri === ui.trackUri;
  const isNew = smart.recs.has(t.uri);
  const node = el('div', { class: 'row pl-row' + (current ? ' current' : ''), role: 'button', tabindex: '0' },
    el('div', { class: 'pl-num' }, current ? eqBars() : String(n)),
    el('img', { class: 'thumb', src: pickImage(itemImages(t), 64), alt: '', loading: 'lazy' }),
    el('div', { class: 'row-text' },
      el('div', { class: 'row-title' }, t.name),
      el('div', { class: 'row-sub' }, isNew ? el('b', { class: 'new-tag' }, '✦ ') : null, t.explicit ? el('span', { class: 'explicit' }, 'E') : null, itemArtists(t))),
    el('div', { class: 'pl-dur' }, t.duration_ms ? fmtTime(t.duration_ms) : ''));
  bindTrackGestures(node, t, onPlay);
  return node;
}

// Нажатие — играть, долгое нажатие — меню трека, свайп вправо — в очередь
export function bindTrackGestures(node, t, onPlay) {
  let x0 = null, y0 = 0, dx = 0, timer = 0, longed = false, swiping = false;
  node.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; y0 = e.clientY; dx = 0; longed = false; swiping = false;
    clearTimeout(timer);
    timer = setTimeout(() => { longed = true; navigator.vibrate?.(15); openSheet(trackActionsView(t)); }, 520);
  });
  node.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0;
    const dy = e.clientY - y0;
    if (Math.hypot(dx, dy) > 10) clearTimeout(timer);
    if (!swiping && dx > 14 && Math.abs(dx) > Math.abs(dy) * 1.6) swiping = true;
    if (swiping) node.style.transform = `translateX(${Math.min(dx, 120)}px)`;
    node.classList.toggle('swipe-ready', swiping && dx > 90);
  });
  const end = async () => {
    clearTimeout(timer);
    if (x0 == null) return;
    x0 = null;
    node.style.transform = '';
    node.classList.remove('swipe-ready');
    if (swiping) {
      if (dx > 90) { try { await app.api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (e) { handleError(e, false); } }
      return;
    }
    if (!longed && Math.abs(dx) < 10) onPlay?.();
  };
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', () => { clearTimeout(timer); x0 = null; node.style.transform = ''; });
  node.addEventListener('contextmenu', (e) => e.preventDefault());
  node.addEventListener('keydown', (e) => { if (e.key === 'Enter') onPlay?.(); });
}

// ⋯ у плейлиста
export function listMenuView(src, tracks) {
  return {
    title: src.title,
    render(body) {
      const act = (iconName, title, onClick) => row({ iconName, title, onClick });
      body.append(el('div', { class: 'list' },
        act('addQueue', 'Добавить первые 20 треков в очередь', async () => {
          closeSheet();
          let n = 0;
          for (const x of tracks.slice(0, 20)) { try { await app.api.addToQueue(x.t.uri); n++; } catch {} await sleep(120); }
          toast(`В очереди +${n}`);
        }),
        src.shareUrl ? act('share', 'Поделиться ссылкой', () => { closeSheet(); shareLink(src.shareUrl, src.title); }) : null));
    },
  };
}
