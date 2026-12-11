import { DEFAULT_THEME, NATIVE } from './config.js';
import { $, clamp, pickImage, itemImages, itemArtists, toast } from './utils.js';
import { app, settings, ui, wake, currentPos } from './state.js';
import { updateViz } from './viz.js';

/* =====================================================================
   Цвета из обложки
   ===================================================================== */
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

export function hslToHex(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

export function extractPalette(img) {
  const n = 40;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, n, n);
  let data;
  try { data = ctx.getImageData(0, 0, n, n).data; } catch { return null; }

  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 200) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    let bk = buckets.get(key);
    if (!bk) buckets.set(key, (bk = { n: 0, r: 0, g: 0, b: 0 }));
    bk.n++; bk.r += r; bk.g += g; bk.b += b;
  }
  const cols = [...buckets.values()].map((bk) => {
    const [h, s, l] = rgbToHsl(bk.r / bk.n, bk.g / bk.n, bk.b / bk.n);
    return { h, s, l, n: bk.n };
  });
  if (!cols.length) return null;
  const total = cols.reduce((a, c) => a + c.n, 0);
  const score = (c) => Math.sqrt(c.n / total) * Math.pow(c.s, 1.2) * Math.max(0, 1 - Math.abs(c.l - 0.55) * 1.5);
  const hueDist = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 1 - d); };
  const dominant = cols.reduce((a, c) => (c.n > a.n ? c : a));
  const vibrant = cols.reduce((a, c) => (score(c) > score(a) ? c : a));
  const second = cols
    .filter((c) => hueDist(c.h, vibrant.h) > 0.08 && c.n / total > 0.02 && c.s > 0.15)
    .sort((a, b) => score(b) - score(a))[0] || dominant;
  return { dominant, vibrant, second };
}

export function buildTheme(p) {
  if (!p) return DEFAULT_THEME;
  const base = p.vibrant.s > 0.14 ? p.vibrant : p.dominant;
  if (base.s < 0.14) {
    // Чёрно-белая обложка — спокойная графитовая тема
    const h = base.h;
    return { bg1: hslToHex(h, 0.06, 0.26), bg2: hslToHex(h, 0.05, 0.07), accent: '#f2f2f2', onAccent: '#111111', meta: hslToHex(h, 0.05, 0.1) };
  }
  const s2 = p.second;
  const bg1 = hslToHex(base.h, clamp(base.s, 0.35, 0.8), 0.3);
  const bg2 = hslToHex(s2.s > 0.15 ? s2.h : base.h, clamp(s2.s, 0.3, 0.65), 0.1);
  const accent = hslToHex(base.h, clamp(base.s, 0.55, 0.95), clamp(base.l, 0.64, 0.74));
  const onAccent = hslToHex(base.h, 0.6, 0.12);
  return { bg1, bg2, accent, onAccent, meta: hslToHex(base.h, clamp(base.s, 0.35, 0.8), 0.2) };
}

// Состояние для виджета на главном экране (только в приложении)
let widgetAccent = DEFAULT_THEME.accent, widgetLast = '';

export function applyTheme(t) {
  const root = document.documentElement.style;
  root.setProperty('--bg1', t.bg1);
  root.setProperty('--bg2', t.bg2);
  root.setProperty('--accent', t.accent);
  root.setProperty('--on-accent', t.onAccent);
  $('#themeColor').setAttribute('content', t.meta);
  NATIVE?.setBarColor(t.meta, t.bg2);
  widgetAccent = t.accent;
  pushWidget();
}

export function pushWidget() {
  if (!NATIVE || !app.api || app.api.isDemo) return;
  const s = ui.pb, item = s?.item;
  const w = item
    ? { title: item.name, artist: itemArtists(item), cover: pickImage(itemImages(item), 300), playing: !!s.is_playing, accent: widgetAccent,
        end: s.is_playing ? Date.now() + item.duration_ms - currentPos() : 0 }
    : { title: 'Ничего не играет', artist: 'Нажми ▶, чтобы продолжить', cover: '', playing: false, accent: widgetAccent };
  // end меняется каждую секунду — сравниваем без него
  const key = JSON.stringify({ ...w, end: 0 });
  if (key === widgetLast) return;
  widgetLast = key;
  NATIVE.nowPlaying(JSON.stringify(w));
}

let bgFront = null;
// Размываем обложку один раз на маленьком холсте: CSS-blur(70px) на слое размером в два экрана
// телефон пересчитывал на каждом кадре анимации фона — отсюда подтормаживания.
export function blurredCover(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const x = c.getContext('2d');
    x.filter = 'blur(10px) saturate(1.5)';
    x.drawImage(img, -16, -16, 128, 128);
    return c.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}

export function setBackground(url, img) {
  const a = $('#bgA'), b = $('#bgB');
  const next = bgFront === a ? b : a;
  const pre = img && blurredCover(img);
  next.classList.toggle('raw', !pre);
  next.style.backgroundImage = `url("${pre || url}")`;
  requestAnimationFrame(() => {
    next.classList.add('on');
    if (bgFront) bgFront.classList.remove('on');
    bgFront = next;
  });
}

export function clearBackground() {
  $('#bgA').classList.remove('on');
  $('#bgB').classList.remove('on');
  bgFront = null;
}

export function loadCover(url) {
  if (url === ui.coverUrl) return;
  ui.coverUrl = url;
  const cover = $('#cover');
  if (!url) {
    cover.removeAttribute('src');
    clearBackground();
    applyTheme(DEFAULT_THEME);
    return;
  }
  cover.classList.add('loading');
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (ui.coverUrl !== url) return;
    cover.crossOrigin = 'anonymous';
    cover.src = url;
    cover.classList.remove('loading');
    setBackground(url, img);
    applyTheme(buildTheme(extractPalette(img)));
  };
  img.onerror = () => {
    // Картинка без CORS — показываем, но цвета берём стандартные
    if (ui.coverUrl !== url) return;
    cover.removeAttribute('crossorigin');
    cover.src = url;
    cover.classList.remove('loading');
    setBackground(url);
    applyTheme(DEFAULT_THEME);
  };
  img.src = url;
}

/* =====================================================================
   Внешний вид, экран
   ===================================================================== */
export function applyLook() {
  document.body.classList.toggle('canvas', !!settings.canvas);
  document.body.dataset.theme = settings.theme;
  document.body.dataset.glass = settings.glass;
  updateViz();
}

export async function updateWakeLock() {
  const want = settings.wakeLock && !!app.api && !document.hidden;
  if (NATIVE) { NATIVE.keepScreenOn(want); return; }
  if (want && !wake.sentinel && 'wakeLock' in navigator) {
    try {
      wake.sentinel = await navigator.wakeLock.request('screen');
      wake.sentinel.addEventListener('release', () => { wake.sentinel = null; });
    } catch {}
  } else if (!want && wake.sentinel) {
    wake.sentinel.release().catch(() => {});
    wake.sentinel = null;
  }
}

export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => toast('Полный экран тут недоступен'));
}
