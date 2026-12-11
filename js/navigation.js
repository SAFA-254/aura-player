import { DESK_MQ, WIDE_MQ } from './config.js';
import { $, el, icon, setIcon, fmtTime, pickImage, itemImages, itemArtists, cleanDeviceName } from './utils.js';
import {
  app, ui, smart, local, nav, sheet, party, desk,
  hubMode, playerOpen, isDesk, lyricsVisible,
} from './state.js';
import { row, trackRow, loader, note } from './ui-kit.js';
import { togglePlay, skip, toggleShuffle, cycleRepeat, toggleLike, command, handleError } from './player.js';
import { syncLyrics, toggleLyrics } from './lyrics.js';
import { startVoice } from './voice.js';
import { closeParty } from './views/party.js';
import { closeWrapped } from './views/wrapped.js';
import { homeView } from './views/home.js';
import {
  libraryView, playlistView, likedView, searchView, queueView,
  openDevices, artistView, statsView,
} from './views/browse.js';
import { settingsView } from './views/settings.js';

/* =====================================================================
   Нижняя шторка (медиатека, поиск, очередь, устройства, настройки)
   ===================================================================== */
export function openSheet(view) {
  sheet.stack = [view];
  renderView();
  if (!sheet.open) {
    sheet.open = true;
    clearTimeout(sheet.hideTimer);
    const s = $('#sheet'), b = $('#sheetBackdrop');
    s.hidden = false;
    b.hidden = false;
    s.style.transform = '';
    void s.offsetHeight;
    s.classList.add('open');
    b.classList.add('open');
    history.pushState({ sheet: true }, '');
  }
}

export function pushView(view) {
  // На главном экране страницы открываются прямо на нём, в шторке — в шторке
  if (!sheet.open && hubMode()) { hubPush(view); return; }
  sheet.stack.push(view);
  renderView();
}

export function popView() { if (sheet.stack.length > 1) { sheet.stack.pop(); renderView(); } }

export function renderView() {
  const v = sheet.stack[sheet.stack.length - 1];
  $('#sheetTitle').textContent = v.title;
  $('#sheetBack').hidden = sheet.stack.length < 2;
  const body = $('#sheetBody');
  body.replaceChildren();
  body.scrollTop = 0;
  v.render(body);
}

export function closeSheet(fromPop) {
  if (!sheet.open) return;
  sheet.open = false;
  const s = $('#sheet'), b = $('#sheetBackdrop');
  s.classList.remove('open');
  b.classList.remove('open');
  s.style.transform = '';
  sheet.hideTimer = setTimeout(() => {
    if (!sheet.open) { s.hidden = true; b.hidden = true; $('#sheetBody').replaceChildren(); }
  }, 400);
  if (!fromPop && history.state?.sheet) quietBack();
}

export function bindSheetDrag() {
  const s = $('#sheet');
  let y0 = null, dy = 0;
  const start = (e) => {
    if (e.target.closest('button')) return;
    y0 = e.clientY; dy = 0;
    s.classList.add('dragging');
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    if (y0 == null) return;
    dy = Math.max(0, e.clientY - y0);
    s.style.transform = `translateY(${dy}px)`;
  };
  const end = () => {
    if (y0 == null) return;
    y0 = null;
    s.classList.remove('dragging');
    if (dy > 110) closeSheet(); else s.style.transform = '';
  };
  for (const h of [$('#sheetHandle'), $('.sheet-head')]) {
    h.addEventListener('pointerdown', start);
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
  }
}

/* ---------- Главный экран и мини-плеер (как в Spotify) ----------
   Главная, поиск и медиатека открываются на самом экране; плеер свёрнут в полоску внизу
   и выезжает по нажатию. Настройки, устройства и очередь — по-прежнему шторками. */
const TAB_VIEWS = { home: () => homeView(), search: () => searchView(), library: () => libraryView() };

// Программный history.back(): само состояние уже поменяли, popstate игнорируем
export function quietBack() { nav.ignorePop = true; history.back(); }

export function hubRender() {
  const v = nav.stack[nav.stack.length - 1];
  if (!v) return;
  $('#hubTitle').textContent = v.title;
  $('#hubBack').hidden = nav.stack.length < 2;
  const body = $('#hubBody');
  body.replaceChildren();
  body.scrollTop = 0;
  v.render(body);
}

export function hubPush(view) {
  nav.stack.push(view);
  if (nav.stack.length === 2) history.pushState({ hub: true }, '');
  hubRender();
}

export function hubBack() {
  if (nav.stack.length < 2) return;
  nav.stack.pop();
  hubRender();
  if (nav.stack.length === 1 && history.state?.hub) quietBack();
}

export function setTab(tab) {
  nav.tab = tab;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (nav.stack.length > 1 && history.state?.hub) quietBack();
  nav.stack = [TAB_VIEWS[tab]()];
  hubRender();
  if (playerOpen()) collapsePlayer();
  document.querySelectorAll('.sb-nav').forEach((b) => b.classList.toggle('active', b.textContent === { home: 'Главная', search: 'Поиск', library: 'Медиатека' }[tab]));
}

export function refreshView() { if (sheet.open || !hubMode()) renderView(); else hubRender(); }

export function expandPlayer() {
  if (!hubMode() || playerOpen()) return;
  $('#player').classList.add('open');
  history.pushState({ player: true }, '');
  updateMarqueeSafe();
  if (lyricsVisible()) requestAnimationFrame(() => syncLyrics(true));
}

function updateMarqueeSafe() {
  const wrap = $('#trackNameWrap'), h1 = $('#trackName');
  wrap.classList.remove('scrolling');
  requestAnimationFrame(() => {
    const over = h1.scrollWidth - wrap.clientWidth;
    if (over > 4) {
      wrap.style.setProperty('--marquee-dist', `-${over + 12}px`);
      wrap.style.setProperty('--marquee-time', `${(over + 12) / 28 + 3}s`);
      wrap.classList.add('scrolling');
    }
  });
}

export function collapsePlayer(fromPop) {
  if (!hubMode() || !playerOpen()) return;
  $('#player').classList.remove('open');
  if (!fromPop && history.state?.player) quietBack();
}

export function enterHub() {
  if (hubMode()) return;
  document.body.classList.add('hub-mode');
  $('#hub').hidden = false;
  $('#dock').hidden = false;
  const p = $('#player');
  p.prepend($('#bg')); // фон из обложки теперь у выезжающего плеера
  p.classList.add('overlay');
  // На большом экране (планшет, компьютер) сразу показываем плеер
  if (WIDE_MQ.matches && !DESK_MQ.matches) p.classList.add('open');
  $('#sidebar').hidden = false;
  $('#rpanel').hidden = false;
  renderSidebar();
  nav.stack = [TAB_VIEWS[nav.tab]()];
  hubRender();
}

export function leaveHub() {
  document.body.classList.remove('hub-mode');
  $('#sidebar').hidden = true;
  $('#rpanel').hidden = true;
  $('#hub').hidden = true;
  $('#dock').hidden = true;
  const p = $('#player');
  p.classList.remove('overlay', 'open');
  document.body.prepend($('#bg'));
  nav.stack = [];
}

export function updateMini() {
  if (!hubMode()) return;
  const s = ui.pb, item = s?.item;
  $('#miniTitle').textContent = item?.name || (s ? 'Загрузка…' : 'Ничего не играет');
  const d = s?.device;
  const where = d ? (d.id === local.deviceId ? 'Aura' : cleanDeviceName(d.name)) : '';
  const sub = $('#miniSub');
  sub.replaceChildren();
  if (item) sub.append(itemArtists(item));
  if (where && where !== 'Aura') sub.append(item ? ' · ' : '', el('b', {}, where));
  else if (!item) sub.append(s ? where : 'Нажми ▶, чтобы включить');
  const img = item ? pickImage(itemImages(item), 64) : '';
  const cover = $('#miniCover');
  if (img) { if (cover.getAttribute('src') !== img) cover.src = img; } else cover.removeAttribute('src');
  setIcon($('#miniPlay'), s?.is_playing ? 'pause' : 'play');
  $('#miniPlay').setAttribute('aria-label', s?.is_playing ? 'Пауза' : 'Играть');
}

export function bindHub() {
  $('#hubBack').addEventListener('click', hubBack);
  $('#hubMenu').addEventListener('click', () => openSheet(settingsView()));
  $('#hubVoice').addEventListener('click', startVoice);
  document.querySelectorAll('.tabbar button').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('#mini').addEventListener('click', (e) => {
    if (e.target.closest('button, input') || $('#mini').dataset.swiped) return;
    if (isDesk() && !e.target.closest('.mini-left')) return;
    expandPlayer();
  });
  bindDesk();
  $('#mini').addEventListener('keydown', (e) => { if (e.key === 'Enter') expandPlayer(); });
  $('#miniPlay').addEventListener('click', (e) => { e.stopPropagation(); togglePlay(); });
  $('#miniDevice').addEventListener('click', (e) => { e.stopPropagation(); openDevices(); });
  bindMiniSwipes();
}

// Мини-плеер как в Spotify: влево — следующий трек, вправо — предыдущий, вверх — развернуть.
// Срабатывает и длинный свайп (дальше четверти ширины), и короткий быстрый смах.
// На событиях касания (touch*), а не pointer*: во встроенном браузере Android так надёжнее.
export function bindMiniSwipes() {
  const mini = $('#mini'), left = mini.querySelector('.mini-left');
  let x0 = null, y0 = 0, t0 = 0, dx = 0, horizontal = false;
  const reset = () => {
    left.classList.remove('dragging');
    left.style.transform = '';
    left.style.opacity = '';
  };
  const start = (x, y) => { x0 = x; y0 = y; t0 = performance.now(); dx = 0; horizontal = false; };
  const move = (x, y, e) => {
    if (x0 == null) return;
    dx = x - x0;
    const dy = y - y0;
    if (!horizontal && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
      horizontal = true;
      left.classList.add('dragging');
    }
    if (horizontal) {
      if (e?.cancelable) e.preventDefault();
      left.style.transform = `translateX(${dx}px)`;
      left.style.opacity = String(Math.max(0.25, 1 - Math.abs(dx) / (mini.clientWidth * 0.8)));
    }
  };
  const end = (y) => {
    if (x0 == null) return false;
    const dy = y - y0, dt = Math.max(1, performance.now() - t0);
    x0 = null;
    left.classList.remove('dragging');
    if (!horizontal) {
      if (-dy > 40) { expandPlayer(); return true; }
      return false;
    }
    // Клик после свайпа не должен открыть плеер или нажать кнопку
    mini.dataset.swiped = '1';
    setTimeout(() => { delete mini.dataset.swiped; }, 400);
    const fast = Math.abs(dx) > 40 && Math.abs(dx) / dt > 0.3;
    if (Math.abs(dx) > mini.clientWidth / 4 || fast) {
      const dir = dx < 0 ? 1 : -1;
      navigator.vibrate?.(10);
      left.style.transform = `translateX(${dx < 0 ? -110 : 110}%)`;
      left.style.opacity = '0';
      command(() => (dir > 0 ? app.api.next() : app.api.prev()));
      // Новый трек «въезжает» с другой стороны
      setTimeout(() => {
        left.classList.add('dragging');
        left.style.transform = `translateX(${dx < 0 ? 40 : -40}%)`;
        requestAnimationFrame(() => requestAnimationFrame(reset));
      }, 220);
    } else {
      reset();
    }
    return true;
  };

  mini.addEventListener('touchstart', (e) => {
    if (isDesk() || e.touches.length !== 1) return;
    start(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });
  mini.addEventListener('touchmove', (e) => move(e.touches[0].clientX, e.touches[0].clientY, e), { passive: false });
  mini.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; if (end(t.clientY) && horizontal === false && mini.dataset.swiped) e.preventDefault(); }, { passive: false });
  mini.addEventListener('touchcancel', () => { x0 = null; reset(); });

  // Мышь (компьютер в узком окне)
  mini.addEventListener('mousedown', (e) => { if (!isDesk() && !e.target.closest('input')) start(e.clientX, e.clientY); });
  window.addEventListener('mousemove', (e) => { if (x0 != null && e.buttons) move(e.clientX, e.clientY); });
  window.addEventListener('mouseup', (e) => { if (x0 != null) end(e.clientY); });

  // После свайпа клик не должен нажать кнопку, на которой он начался
  mini.addEventListener('click', (e) => { if (mini.dataset.swiped) { e.stopPropagation(); e.preventDefault(); } }, true);
}

/* ---------- Компьютер: раскладка как в Spotify для ПК ----------
   Слева медиатека, в центре главная и плейлисты, справа «Сейчас играет»,
   внизу плеер на всю ширину с перемоткой и громкостью. Включается на экранах от 1100px. */
// Открыть страницу в центре (из боковой панели)
export function openInHub(view) {
  if (playerOpen()) collapsePlayer();
  if (nav.stack.length > 1 && history.state?.hub) quietBack();
  nav.stack = [TAB_VIEWS[nav.tab]()];
  hubPush(view);
}

export async function renderSidebar() {
  const sb = $('#sidebar');
  if (!sb || !app.api) return;
  const navBtn = (tab, iconName, label) => el('button', { class: 'sb-nav' + (nav.tab === tab ? ' active' : ''), type: 'button', html: icon(iconName) + label, onclick: () => { setTab(tab); renderSidebar(); } });
  const list = el('div', { class: 'sb-list' },
    row({ iconName: 'heartFill', iconClass: 'liked', title: 'Любимые треки', sub: 'Плейлист', onClick: () => openInHub(likedView()) }));
  sb.replaceChildren(
    el('div', { class: 'sb-card' }, navBtn('home', 'home', 'Главная'), navBtn('search', 'search', 'Поиск')),
    el('div', { class: 'sb-card sb-lib' },
      el('div', { class: 'sb-head' }, el('span', { html: icon('library') + 'Твоя медиатека' }),
        el('button', { class: 'icon-btn small', type: 'button', 'aria-label': 'Статистика', html: icon('stats'), onclick: () => openInHub(statsView()) })),
      list));
  try {
    for (let o = 0; o < 200; o += 50) {
      const r = await app.api.playlists(o);
      for (const p of (r?.items || []).filter(Boolean)) {
        list.append(row({ img: pickImage(p.images, 64), iconName: 'music', title: p.name, sub: 'Плейлист · ' + (p.owner?.display_name || ''),
          current: ui.pb?.context?.uri === p.uri, onClick: () => openInHub(playlistView(p)) }));
      }
      if (!r?.next) break;
    }
  } catch {}
}

export async function renderRPanel() {
  const rp = $('#rpanel');
  if (!rp || !isDesk()) return;
  const item = ui.pb?.item;
  if (!item) { rp.replaceChildren(el('div', { class: 'rp-empty' }, 'Ничего не играет')); return; }
  const img = pickImage(itemImages(item), 640);
  const a = item.artists?.find((x) => x.id);
  const up = el('div', { class: 'list' }, loader());
  rp.replaceChildren(
    el('div', { class: 'rp-head' }, ui.contextNames.get(ui.pb?.context?.uri) || $('#contextName').textContent || 'Сейчас играет'),
    img ? el('img', { class: 'rp-cover', src: img, alt: '', onclick: expandPlayer }) : null,
    el('div', { class: 'rp-title' }, item.name),
    el('button', { class: 'rp-artist', type: 'button', onclick: () => a && openInHub(artistView(a)) }, itemArtists(item)),
    el('div', { class: 'rp-card' }, el('div', { class: 'rp-card-head' }, el('span', {}, 'Далее в очереди'),
      el('button', { class: 'rp-link', type: 'button', onclick: () => openSheet(queueView()) }, 'Открыть очередь')), up));
  // Очередь спрашиваем не чаще раза в 20 секунд и только при смене трека
  if (desk.queueFor === item.uri && Date.now() - desk.queueAt < 20000 && desk.queue) { fillUp(up, desk.queue); return; }
  desk.queueFor = item.uri;
  desk.queueAt = Date.now();
  try { desk.queue = ((await app.api.queue())?.queue || []).filter(Boolean).slice(0, 6); } catch { desk.queue = []; }
  fillUp(up, desk.queue);
}

export function fillUp(up, items) {
  up.replaceChildren(...(items.length ? items.map((t) => {
    const why = smart.recs.get(t.uri);
    return trackRow(t, null, false, why ? '✦ ' + why : undefined);
  }) : [note('Очередь пуста')]));
}

// Нижний плеер на компьютере: кнопки, перемотка, громкость
export function updateDeskBar() {
  if (!isDesk()) return;
  const s = ui.pb;
  $('#dShuffle').classList.toggle('on', !!s?.shuffle_state || smart.on);
  setIcon($('#dShuffle'), smart.on ? 'sparkle' : 'shuffle');
  const rep = s?.repeat_state || 'off';
  setIcon($('#dRepeat'), rep === 'track' ? 'repeat1' : 'repeat');
  $('#dRepeat').classList.toggle('on', rep !== 'off');
  setIcon($('#dLike'), ui.liked ? 'heartFill' : 'heart');
  $('#dLike').classList.toggle('on', ui.liked);
  $('#dDur').textContent = fmtTime(s?.item?.duration_ms || 0);
  if (s?.device?.volume_percent != null && document.activeElement !== $('#dVol')) $('#dVol').value = s.device.volume_percent;
}

export function bindDesk() {
  $('#dShuffle').addEventListener('click', (e) => { e.stopPropagation(); toggleShuffle(); });
  $('#dPrev').addEventListener('click', (e) => { e.stopPropagation(); skip(-1); });
  $('#dNext').addEventListener('click', (e) => { e.stopPropagation(); skip(1); });
  $('#dRepeat').addEventListener('click', (e) => { e.stopPropagation(); cycleRepeat(); });
  $('#dLike').addEventListener('click', (e) => { e.stopPropagation(); toggleLike(false); });
  $('#dQueue').addEventListener('click', (e) => { e.stopPropagation(); openSheet(queueView()); });
  $('#dExpand').addEventListener('click', (e) => { e.stopPropagation(); expandPlayer(); });
  $('#dLyrics').addEventListener('click', (e) => { e.stopPropagation(); expandPlayer(); toggleLyrics(true); });
  const seek = $('#dSeek');
  seek.addEventListener('click', (e) => e.stopPropagation());
  seek.addEventListener('pointerdown', (e) => { e.stopPropagation(); ui.deskSeeking = true; });
  seek.addEventListener('input', () => {
    const dur = ui.pb?.item?.duration_ms || 0;
    $('#dCur').textContent = fmtTime(dur * seek.value / 1000);
    seek.style.setProperty('--p', seek.value / 10 + '%');
  });
  seek.addEventListener('change', () => {
    ui.deskSeeking = false;
    const ms = (ui.pb?.item?.duration_ms || 0) * seek.value / 1000;
    command(() => app.api.seek(ms), (s) => { s.progress_ms = ms; });
  });
  const vol = $('#dVol');
  vol.addEventListener('click', (e) => e.stopPropagation());
  vol.addEventListener('input', () => {
    vol.style.setProperty('--p', vol.value + '%');
    clearTimeout(desk.volTimer);
    desk.volTimer = setTimeout(() => app.api.volume(Number(vol.value)).catch((e) => handleError(e, false)), 250);
  });
  DESK_MQ.addEventListener('change', () => { if (isDesk()) { renderSidebar(); renderRPanel(); updateDeskBar(); } });
}

export function initNavigation() {
  // Кнопка/жест «назад» на Android закрывает шторку, а не приложение
  window.addEventListener('popstate', () => {
    if (nav.ignorePop) { nav.ignorePop = false; return; }
    if (party.on) { closeParty(true); return; }
    if ($('#wrapped')) { closeWrapped(true); return; }
    if (sheet.open) {
      if (sheet.stack.length > 1) {
        popView();
        history.pushState({ sheet: true }, '');
      } else {
        closeSheet(true);
      }
      return;
    }
    if (playerOpen()) { collapsePlayer(true); return; }
    if (hubMode() && nav.stack.length > 1) {
      nav.stack.pop();
      hubRender();
      if (nav.stack.length > 1) history.pushState({ hub: true }, '');
    }
  });
}
