import { store } from '../config.js';
import { $, el, pickImage, itemImages, itemArtists, plural, toast } from '../utils.js';
import { app } from '../state.js';
import { loader } from '../ui-kit.js';
import { playOn, playContext, handleError } from '../player.js';
import { shareWrapped } from '../share.js';

/* ---------- Aura Wrapped: итоги года историями ---------- */
export async function wrappedData() {
  const year = new Date().getFullYear();
  const [tr, ar] = await Promise.all([
    app.api.topItems('tracks', 'long_term').catch(() => null),
    app.api.topItems('artists', 'long_term').catch(() => null),
  ]);
  const tracks = (tr?.items || []).filter(Boolean), artists = (ar?.items || []).filter(Boolean);
  const hist = store.get('history', []);
  const since = new Date(year, 0, 1).getTime();
  const yearPlays = hist.filter((x) => x.t >= since);
  // Минуты: из своей истории Aura (в среднем 3,4 мин на трек), а если её мало — оценка по топу
  const minutes = yearPlays.length >= 20 ? Math.round(yearPlays.length * 3.4) : 0;
  const genres = new Map();
  for (const [i, a] of artists.entries()) for (const g of a.genres || []) genres.set(g, (genres.get(g) || 0) + (50 - i));
  const topGenre = [...genres.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const bpmCache = store.get('bpm', {});
  const bpms = tracks.map((t) => bpmCache[t.uri]).filter((b) => b > 0);
  const bpm = bpms.length >= 5 ? Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length) : 0;
  // Самый «активный» час по своей истории
  const hours = new Array(24).fill(0);
  for (const x of yearPlays) hours[new Date(x.t).getHours()]++;
  const peak = yearPlays.length >= 20 ? hours.indexOf(Math.max(...hours)) : -1;
  return { year, tracks, artists, minutes, plays: yearPlays.length, topGenre, bpm, peak };
}

export function wrappedSlides(d) {
  const img = (x, size = 640) => pickImage(x?.images || itemImages(x), size);
  const list = (items, sub) => el('ol', { class: 'wr-list' }, ...items.slice(0, 5).map((x, i) => el('li', {},
    el('b', {}, i + 1), img(x, 120) ? el('img', { src: img(x, 120), alt: '' }) : el('span', { class: 'wr-ph' }),
    el('div', {}, el('div', { class: 'wr-name' }, x.name), sub ? el('div', { class: 'wr-sub' }, sub(x)) : null))));
  const slides = [];
  slides.push({ bg: ['#5b2cff', '#ff2d87'], node: el('div', { class: 'wr-center' },
    el('div', { class: 'wr-kicker' }, 'AURA WRAPPED'), el('h1', { class: 'wr-huge' }, String(d.year)),
    el('p', {}, 'Каким был твой год в музыке. Нажимай справа — дальше, слева — назад.')) });
  if (d.minutes) {
    slides.push({ bg: ['#0f9b8e', '#123a6b'], node: el('div', { class: 'wr-center' },
      el('div', { class: 'wr-kicker' }, 'В этом году ты слушал'), el('h1', { class: 'wr-huge wr-count', dataset: { to: d.minutes } }, '0'),
      el('p', {}, `минут · ${d.plays} ${plural(d.plays, 'трек', 'трека', 'треков')} в Aura`)) });
  }
  const a0 = d.artists[0];
  if (a0) {
    slides.push({ bg: ['#ff7a18', '#af002d'], node: el('div', { class: 'wr-center' },
      el('div', { class: 'wr-kicker' }, 'Твой артист №1'),
      img(a0) ? el('img', { class: 'wr-cover round', src: img(a0), alt: '' }) : null,
      el('h2', { class: 'wr-title' }, a0.name),
      el('button', { class: 'wr-play', type: 'button', onclick: (e) => { e.stopPropagation(); playContext(a0.uri, true); } }, '▶ Микс артиста')) });
    slides.push({ bg: ['#3a1c71', '#d76d77'], node: el('div', {}, el('div', { class: 'wr-kicker' }, 'Топ-5 артистов'), list(d.artists, (a) => (a.genres || []).slice(0, 2).join(', '))) });
  }
  const t0 = d.tracks[0];
  if (t0) {
    slides.push({ bg: ['#1db954', '#0b3d2e'], node: el('div', { class: 'wr-center' },
      el('div', { class: 'wr-kicker' }, 'Песня твоего года'),
      img(t0) ? el('img', { class: 'wr-cover', src: img(t0), alt: '' }) : null,
      el('h2', { class: 'wr-title' }, t0.name), el('p', {}, itemArtists(t0)),
      el('button', { class: 'wr-play', type: 'button', onclick: (e) => { e.stopPropagation(); playOn({ uris: d.tracks.slice(0, 50).map((t) => t.uri) }); } }, '▶ Включить')) });
    slides.push({ bg: ['#f7971e', '#6a3093'], node: el('div', {}, el('div', { class: 'wr-kicker' }, 'Топ-5 треков'), list(d.tracks, itemArtists)) });
  }
  if (d.topGenre || d.bpm || d.peak >= 0) {
    const bits = [];
    if (d.topGenre) bits.push(el('div', { class: 'wr-fact' }, el('span', {}, 'Главный жанр'), el('b', {}, d.topGenre)));
    if (d.bpm) bits.push(el('div', { class: 'wr-fact' }, el('span', {}, 'Средний темп'), el('b', {}, d.bpm + ' BPM · ' + (d.bpm < 95 ? 'спокойный' : d.bpm < 120 ? 'ровный' : 'энергичный'))));
    if (d.peak >= 0) bits.push(el('div', { class: 'wr-fact' }, el('span', {}, 'Любимое время'), el('b', {}, `${d.peak}:00 — ${(d.peak + 1) % 24}:00 · ${d.peak < 6 ? 'ночная сова 🦉' : d.peak < 12 ? 'утренний 🌅' : d.peak < 18 ? 'дневной ☀️' : 'вечерний 🌙'}`)));
    slides.push({ bg: ['#00c6ff', '#0b1d51'], node: el('div', {}, el('div', { class: 'wr-kicker' }, 'Твой звук'), ...bits) });
  }
  slides.push({ bg: ['#ff2d87', '#5b2cff'], final: true, node: el('div', { class: 'wr-center' },
    el('div', { class: 'wr-kicker' }, 'Это был твой ' + d.year),
    el('p', {}, 'Поделись итогами или сохрани главные песни года.'),
    el('button', { class: 'wr-play', type: 'button', onclick: (e) => { e.stopPropagation(); shareWrapped(d); } }, '📤 Поделиться картинкой'),
    d.tracks.length ? el('button', { class: 'wr-play ghost', type: 'button', onclick: (e) => { e.stopPropagation(); saveWrapped(d); } }, '💾 Плейлист «Топ-50 года»') : null) });
  return slides;
}

export async function openWrapped() {
  let ov = $('#wrapped');
  ov?.remove();
  ov = el('div', { id: 'wrapped', class: 'wrapped' }, el('div', { class: 'wr-stage' }, loader()));
  document.body.append(ov);
  history.pushState({ wrapped: 1 }, '');
  let d;
  try { d = await wrappedData(); } catch (e) { handleError(e); ov.remove(); return; }
  if (!ov.isConnected) return;
  if (!d.tracks.length && !d.artists.length) { toast('Spotify пока не собрал твою статистику — послушай побольше'); closeWrapped(); return; }
  const slides = wrappedSlides(d);
  const bars = el('div', { class: 'wr-bars' }, ...slides.map(() => el('i', {}, el('span'))));
  const stage = el('div', { class: 'wr-stage' });
  const close = el('button', { class: 'wr-close', type: 'button', 'aria-label': 'Закрыть', onclick: (e) => { e.stopPropagation(); closeWrapped(); } }, '✕');
  ov.replaceChildren(bars, close, stage);
  const DUR = 6500;
  let i = 0, t0 = 0, raf = 0, held = false, heldAt = 0;
  const show = (n) => {
    i = Math.max(0, Math.min(slides.length - 1, n));
    const s = slides[i];
    ov.style.setProperty('--wa', s.bg[0]);
    ov.style.setProperty('--wb', s.bg[1]);
    stage.replaceChildren(el('div', { class: 'wr-slide' }, s.node));
    [...bars.children].forEach((b, k) => b.firstChild.style.width = k < i ? '100%' : '0%');
    t0 = performance.now();
    const c = stage.querySelector('.wr-count');
    if (c) {
      const to = +c.dataset.to, st = performance.now();
      const run = (now) => { const k = Math.min(1, (now - st) / 1600); c.textContent = Math.round(to * (1 - (1 - k) ** 3)).toLocaleString('ru-RU'); if (k < 1 && c.isConnected) requestAnimationFrame(run); };
      requestAnimationFrame(run);
    }
  };
  const tick = (now) => {
    if (!ov.isConnected) return;
    if (!held) {
      const k = Math.min(1, (now - t0) / DUR);
      bars.children[i].firstChild.style.width = k * 100 + '%';
      if (k >= 1 && !slides[i].final) show(i + 1);
    }
    raf = requestAnimationFrame(tick);
  };
  ov.addEventListener('pointerdown', () => { held = true; heldAt = performance.now(); });
  ov.addEventListener('pointerup', (e) => {
    held = false;
    const long = performance.now() - heldAt > 350;
    t0 += performance.now() - heldAt;
    if (long || e.target.closest('button')) return;
    show(e.clientX < innerWidth / 3 ? i - 1 : i + 1);
  });
  ov.addEventListener('pointercancel', () => { held = false; });
  show(0);
  raf = requestAnimationFrame(tick);
  ov._stop = () => cancelAnimationFrame(raf);
}

export function closeWrapped(fromPop) {
  const ov = $('#wrapped');
  if (!ov) return false;
  ov._stop?.();
  ov.classList.add('out');
  setTimeout(() => ov.remove(), 250);
  if (!fromPop && history.state?.wrapped) history.back();
  return true;
}

export async function saveWrapped(d) {
  try {
    const p = await app.api.createPlaylist(`🎁 Топ года ${d.year} · Aura`);
    await app.api.addToPlaylist(p.id, d.tracks.slice(0, 50).map((t) => t.uri));
    toast('Плейлист сохранён в медиатеку');
  } catch (e) { handleError(e); }
}
