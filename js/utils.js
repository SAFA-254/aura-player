/* ---------- Утилиты ---------- */
export const $ = (sel, root = document) => root.querySelector(sel);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// fetch с тайм-аутом: на мобильной сети запрос может «повиснуть» навсегда, и плеер перестаёт обновляться
export function fetchT(url, opts = {}, ms = 10000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(timer));
}

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function fmtTime(ms) {
  const s = Math.floor(Math.max(0, ms || 0) / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

export function fmtLong(ms) {
  const min = Math.round(ms / 60000);
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} ч ${m} мин` : `${m} мин`;
}

export function pickImage(images, min = 300) {
  if (!images || !images.length) return '';
  const sorted = [...images].sort((a, b) => (a.width || 640) - (b.width || 640));
  return (sorted.find((i) => (i.width || 640) >= min) || sorted[sorted.length - 1]).url;
}

export function itemImages(item) { return item?.album?.images || item?.images || item?.show?.images || []; }
export function itemArtists(item) { return item?.artists?.map((a) => a.name).join(', ') || item?.show?.name || ''; }

export function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

export function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  if (m < 24 * 60) return `${Math.round(m / 60)} ч назад`;
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

export function todayKey() { return new Date().toISOString().slice(0, 10); }

export function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
}

export function cleanTitle(name) {
  return name
    .replace(/\s*[-–]\s*(\d{4}\s*)?(remaster(ed)?|live|mono|stereo|radio edit|edit|version|single version|bonus).*$/i, '')
    .replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/i, '')
    .trim();
}

// «Buds3 FE пользователя Бекар…» → «Buds3 FE», «WH-1000XM6 (Bekarys)» → «WH-1000XM6»
export function cleanDeviceName(n) {
  return (n || '').replace(/\s+пользователя(\s.*)?$/i, '').replace(/^.+?['’]s\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Наушники';
}

export function headphonesLabel(h) {
  return cleanDeviceName(h.name) + (h.battery != null ? ` · ${h.battery}%` : '');
}

export const sameName = (a, b) => (a || '').toLowerCase().trim() === (b || '').toLowerCase().trim();

export function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Выполняет задачи параллельно, но не больше n одновременно (чтобы Spotify не ругался на частые запросы)
export async function inBatches(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map((x) => fn(x).catch(() => null))));
  return out;
}

// Открытый API Deezer (JSONP — работает без ключа и без CORS): «похожие артисты»
export function jsonp(url, ms = 8000) {
  return new Promise((resolve, reject) => {
    const cb = '__dz' + Math.random().toString(36).slice(2);
    const sc = document.createElement('script');
    const timer = setTimeout(() => done(null, new Error('timeout')), ms);
    function done(v, e) { clearTimeout(timer); delete window[cb]; sc.remove(); if (e) reject(e); else resolve(v); }
    window[cb] = (d) => done(d);
    sc.onerror = () => done(null, new Error('load'));
    sc.src = url + (url.includes('?') ? '&' : '?') + 'output=jsonp&callback=' + cb;
    document.head.append(sc);
  });
}

export function loadImg(url) {
  return new Promise((resolve, reject) => {
    if (!url) { reject(new Error('no url')); return; }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

// Пишет текст в несколько строк, возвращает y после последней строки
export function wrapText(x, text, left, top, maxW, lineH, maxLines) {
  const words = text.split(/\s+/);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? cur + ' ' + w : w;
    if (x.measureText(test).width > maxW && cur) { lines.push(cur); cur = w; } else cur = test;
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (x.measureText(last + '…').width > maxW && last.length) last = last.slice(0, -1);
    lines[maxLines - 1] = last + '…';
  }
  lines.forEach((l, i) => x.fillText(l, left, top + i * lineH));
  return top + (lines.length - 1) * lineH;
}

/* ---------- Иконки ---------- */
const NEXT_PATH = '<path d="M5 6.3v11.4a1.1 1.1 0 0 0 1.7.92l8.3-5.7a1.1 1.1 0 0 0 0-1.84L6.7 5.38A1.1 1.1 0 0 0 5 6.3z"/><rect x="16.4" y="5" width="2.6" height="14" rx="1.3"/>';
const REPEAT_PATH = '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>';
const HEART_PATH = '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>';
export const ICONS = {
  play: ['f', '<path d="M8 5.6v12.8a1.1 1.1 0 0 0 1.68.94l10.2-6.4a1.1 1.1 0 0 0 0-1.88L9.68 4.66A1.1 1.1 0 0 0 8 5.6z"/>'],
  pause: ['f', '<rect x="6" y="4.5" width="4.2" height="15" rx="1.4"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.4"/>'],
  next: ['f', NEXT_PATH],
  prev: ['f', '<g transform="matrix(-1 0 0 1 24 0)">' + NEXT_PATH + '</g>'],
  shuffle: ['s', '<path d="M16 3h5v5"/><path d="M4 20 21 3"/><path d="M21 16v5h-5"/><path d="m15 15 6 6"/><path d="m4 4 5 5"/>'],
  repeat: ['s', REPEAT_PATH],
  repeat1: ['s', REPEAT_PATH + '<path d="M11 10.5 12.5 9.5v5" stroke-width="1.8"/>'],
  heart: ['s', HEART_PATH],
  heartFill: ['f', HEART_PATH],
  headphones: ['s', '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>'],
  earbuds: ['s', '<path d="M7 3.5A3.5 3.5 0 0 1 10.5 7v2.5a3 3 0 0 1-2 2.83V19a1.5 1.5 0 0 1-3 0v-6.9A3.5 3.5 0 0 1 3.5 8.6V7A3.5 3.5 0 0 1 7 3.5z"/><path d="M17 3.5A3.5 3.5 0 0 0 13.5 7v2.5a3 3 0 0 0 2 2.83V19a1.5 1.5 0 0 0 3 0v-6.9a3.5 3.5 0 0 0 2-3.5V7A3.5 3.5 0 0 0 17 3.5z"/>'],
  speaker: ['s', '<rect x="5" y="2.5" width="14" height="19" rx="2.5"/><circle cx="12" cy="14" r="3.5"/><path d="M12 6.5h.01"/>'],
  phone: ['s', '<rect x="6.5" y="2" width="11" height="20" rx="2.5"/><path d="M11 18h2"/>'],
  computer: ['s', '<rect x="2.5" y="4" width="19" height="12.5" rx="2"/><path d="M8 20.5h8M12 16.5v4"/>'],
  queue: ['s', '<path d="M4 6h11M4 11h11M4 16h7"/><path d="M19 5v10.5"/><circle cx="17" cy="16.5" r="2.5"/>'],
  addQueue: ['s', '<path d="M4 7h10M4 12h10M4 17h6"/><path d="M18 13v8M14 17h8"/>'],
  search: ['s', '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.5-4.5"/>'],
  library: ['s', '<path d="M4.5 4v16M9.5 4v16"/><path d="m14 4.6 5.5 15"/>'],
  home: ['s', '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9v11h5v-6h4v6h5V9"/>'],
  mic: ['s', '<rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3.5"/>'],
  chevronDown: ['s', '<path d="m6 9 6 6 6-6"/>'],
  sparkle: ['f', '<path d="M12 2.5c.4 3.9 1.8 6.6 4.2 8.1 1.3.8 2.9 1.2 4.8 1.4-3.9.4-6.6 1.8-8.1 4.2-.8 1.3-1.2 2.9-1.4 4.8-.4-3.9-1.8-6.6-4.2-8.1-1.3-.8-2.9-1.2-4.8-1.4 3.9-.4 6.6-1.8 8.1-4.2.8-1.3 1.2-2.9 1.4-4.8z"/>'],
  more: ['f', '<circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/>'],
  close: ['s', '<path d="M18 6 6 18M6 6l12 12"/>'],
  back: ['s', '<path d="m15 18-6-6 6-6"/>'],
  copy: ['s', '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'],
  volume: ['s', '<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9.5 9.5 0 0 1 0 13"/>'],
  download: ['s', '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'],
  music: ['s', '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>'],
  refresh: ['s', '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5"/>'],
  logout: ['s', '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>'],
  plus: ['s', '<path d="M12 5v14M5 12h14"/>'],
  lyrics: ['s', '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 8.5h8M8 12.5h5"/>'],
  share: ['s', '<path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/>'],
  user: ['s', '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'],
  disc: ['s', '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="2.5"/>'],
  stats: ['s', '<path d="M6 20V11M12 20V4M18 20v-6"/>'],
  expand: ['s', '<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>'],
  spotify: ['f', '<path fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.7.7 0 0 1-.96.24c-2.6-1.6-5.9-1.96-9.8-1.07a.7.7 0 1 1-.31-1.36c4.24-.97 7.9-.55 10.83 1.23.33.2.44.63.24.96zm1.2-2.7a.87.87 0 0 1-1.2.29c-3-1.84-7.55-2.37-11.08-1.3a.87.87 0 0 1-.5-1.67c4.04-1.22 9.06-.63 12.5 1.48.4.25.53.79.28 1.2zm.1-2.8C14.3 8.76 8.37 8.56 4.94 9.6a1.05 1.05 0 1 1-.6-2c3.94-1.2 10.5-.97 14.64 1.49a1.05 1.05 0 0 1-1.07 1.8z"/>'],
};

export function icon(name) {
  const [kind, body] = ICONS[name];
  const attrs = kind === 'f'
    ? 'fill="currentColor"'
    : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg viewBox="0 0 24 24" ${attrs} aria-hidden="true">${body}</svg>`;
}

export function setIcon(node, name) {
  if (node.dataset.cur === name) return;
  node.dataset.cur = name;
  node.innerHTML = icon(name);
}
