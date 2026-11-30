'use strict';

/* =====================================================================
   Aura Player — свой интерфейс для Spotify.
   Музыку играет официальное приложение Spotify (на телефоне, ПК, колонке),
   Aura показывает, что играет, и управляет воспроизведением через Web API.
   ===================================================================== */

/* ---------- Настройки ---------- */
const CONFIG = {
  // Можно вписать сюда Client ID из Spotify Dashboard, тогда поле на экране входа не появится.
  clientId: '78df86d806e945d48c9c151febadaa98',
  scopes: [
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
    'playlist-read-private',
    'playlist-read-collaborative',
    'user-library-read',
    'user-library-modify',
    'user-top-read',
    'user-read-recently-played',
    'playlist-modify-public',
    'playlist-modify-private',
    // Для плеера внутри Aura (Web Playback SDK)
    'streaming',
    'user-read-email',
    'user-read-private',
  ].join(' '),
  // Увеличивай, когда меняется список scopes — Aura попросит войти заново.
  scopesVersion: 2,
  pollMs: 4000,
};
const REDIRECT_URI = location.origin + location.pathname.replace(/index\.html$/, '');
const API = 'https://api.spotify.com/v1';
// Мост к Android-приложению Aura (есть только внутри него)
const NATIVE = window.AuraNative || null;
const APK_URL = 'https://github.com/SAFA-254/aura-player/releases/latest/download/Aura.apk';
const DEFAULT_THEME = { bg1: '#2a1f3d', bg2: '#120e18', accent: '#c9a7ff', onAccent: '#120e18', meta: '#16121c' };

/* ---------- Утилиты ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
// fetch с тайм-аутом: на мобильной сети запрос может «повиснуть» навсегда, и плеер перестаёт обновляться
function fetchT(url, opts = {}, ms = 10000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  return fetch(url, { ...opts, signal: ctl.signal }).finally(() => clearTimeout(timer));
}

const store = {
  get(key, fallback = null) {
    // В Android-приложении вход хранится в самом приложении — им пользуются виджет и будильник
    if (NATIVE && key === 'token') {
      try { const v = NATIVE.getToken(); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
    }
    try {
      const v = localStorage.getItem('aura.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    if (NATIVE && key === 'token') return NATIVE.saveToken(JSON.stringify(value));
    try { localStorage.setItem('aura.' + key, JSON.stringify(value)); } catch {}
  },
  del(key) {
    if (NATIVE && key === 'token') return NATIVE.saveToken('');
    try { localStorage.removeItem('aura.' + key); } catch {}
  },
};

function el(tag, attrs = {}, ...children) {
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

function fmtTime(ms) {
  const s = Math.floor(Math.max(0, ms || 0) / 1000);
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function pickImage(images, min = 300) {
  if (!images || !images.length) return '';
  const sorted = [...images].sort((a, b) => (a.width || 640) - (b.width || 640));
  return (sorted.find((i) => (i.width || 640) >= min) || sorted[sorted.length - 1]).url;
}

function itemImages(item) { return item?.album?.images || item?.images || item?.show?.images || []; }
function itemArtists(item) { return item?.artists?.map((a) => a.name).join(', ') || item?.show?.name || ''; }
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ---------- Иконки ---------- */
const NEXT_PATH = '<path d="M5 6.3v11.4a1.1 1.1 0 0 0 1.7.92l8.3-5.7a1.1 1.1 0 0 0 0-1.84L6.7 5.38A1.1 1.1 0 0 0 5 6.3z"/><rect x="16.4" y="5" width="2.6" height="14" rx="1.3"/>';
const REPEAT_PATH = '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>';
const HEART_PATH = '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>';
const ICONS = {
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

function icon(name) {
  const [kind, body] = ICONS[name];
  const attrs = kind === 'f'
    ? 'fill="currentColor"'
    : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
  return `<svg viewBox="0 0 24 24" ${attrs} aria-hidden="true">${body}</svg>`;
}
function setIcon(node, name) {
  if (node.dataset.cur === name) return;
  node.dataset.cur = name;
  node.innerHTML = icon(name);
}

/* =====================================================================
   Вход через Spotify (Authorization Code + PKCE, без сервера)
   ===================================================================== */
function randomString(len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return base64url(bytes).slice(0, len);
}
function base64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function tokenRequest(params) {
  const res = await fetchT('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  }, 15000);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error_description || data.error || 'Ошибка авторизации');
    err.code = data.error;
    throw err;
  }
  return data;
}

// v — версия набора разрешений, с которыми входили (при обновлении токена она не меняется)
function saveToken(d, v, prevScope) {
  // scope — какие разрешения дал вход (нужно знать, есть ли «streaming» для плеера Aura)
  const t = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + d.expires_in * 1000, v, scope: d.scope || prevScope };
  store.set('token', t);
  return t;
}

const Auth = {
  _refreshing: null,

  clientId() { return CONFIG.clientId || store.get('clientId', ''); },

  async login() {
    const verifier = randomString(64);
    const challenge = base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    // Из приложения входим через обычный браузер (там уже есть вход в Spotify и Google),
    // а страница в браузере по метке app- вернёт код обратно в приложение.
    const state = (NATIVE ? 'app-' : '') + randomString(16);
    store.set('pkce', { verifier, state });
    const params = new URLSearchParams({
      client_id: this.clientId(),
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: CONFIG.scopes,
      state,
    });
    const url = 'https://accounts.spotify.com/authorize?' + params;
    if (NATIVE) NATIVE.openExternal(url);
    else location.assign(url);
  },

  // Возвращает true, если мы только что вернулись со страницы входа Spotify.
  async handleRedirect() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return false;
    history.replaceState(null, '', REDIRECT_URI);
    if (q.get('error')) throw new Error(q.get('error') === 'access_denied' ? 'Вход отменён' : 'Ошибка входа: ' + q.get('error'));
    const pkce = store.get('pkce');
    store.del('pkce');
    if (!pkce || pkce.state !== q.get('state')) throw new Error('Не получилось войти, попробуй ещё раз');
    const data = await tokenRequest({
      grant_type: 'authorization_code',
      code: q.get('code'),
      redirect_uri: REDIRECT_URI,
      code_verifier: pkce.verifier,
      client_id: this.clientId(),
    });
    saveToken(data, CONFIG.scopesVersion);
    return true;
  },

  async accessToken() {
    const t = store.get('token');
    if (!t) return null;
    if (Date.now() < t.expires_at - 60_000) return t.access_token;
    const fresh = await this.refresh();
    return fresh ? fresh.access_token : null;
  },

  refresh() {
    if (!this._refreshing) {
      const t = store.get('token');
      if (!t || !t.refresh_token) return Promise.resolve(null);
      this._refreshing = tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: this.clientId() })
        .then((d) => {
          if (!d.refresh_token) d.refresh_token = t.refresh_token;
          return saveToken(d, t.v, t.scope);
        })
        .catch((e) => {
          if (e.code === 'invalid_grant') store.del('token');
          throw e;
        })
        .finally(() => { this._refreshing = null; });
    }
    return this._refreshing;
  },

  logout() { store.del('token'); },
};

/* =====================================================================
   Spotify Web API
   ===================================================================== */
class ApiError extends Error {
  constructor(status, message, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

class SpotifyApi {
  constructor() { this.backoffUntil = 0; this.isDemo = false; this.active = 0; this.waiting = []; this.lastAt = 0; }

  // Spotify строго ограничивает частоту запросов (особенно в режиме разработки):
  // не больше 4 одновременно и не чаще раза в 60 мс, а на «подождите» (429) — ждём и повторяем
  async _slot() {
    // Spotify просит подождать дольше пары секунд — не зависаем, а сразу отвечаем «подожди»
    const left = this.backoffUntil - Date.now();
    if (left > 4000) throw new ApiError(429, `Spotify просит подождать ${Math.ceil(left / 1000)} с`);
    if (this.active >= 4) await new Promise((r) => this.waiting.push(r));
    this.active++;
    const wait = Math.max(this.backoffUntil - Date.now(), this.lastAt + 60 - Date.now(), 0);
    this.lastAt = Date.now() + wait;
    if (wait) await sleep(wait);
  }

  _free() {
    this.active--;
    this.waiting.shift()?.();
  }

  async req(method, path, opts = {}) {
    for (let attempt = 0; ; attempt++) {
      await this._slot();
      try {
        return await this._req(method, path, opts);
      } catch (e) {
        // Короткое «подожди» (до 4 с) — ждём и повторяем сами, длинное — сразу сообщаем
        if (e.status !== 429 || attempt >= 2 || this.backoffUntil - Date.now() > 4000) throw e;
      } finally {
        this._free();
      }
    }
  }

  async _req(method, path, { query, body, retry = true } = {}) {
    const token = await Auth.accessToken();
    if (!token) throw new ApiError(401, 'Нужно войти');
    const url = new URL(API + path);
    if (query) for (const [k, v] of Object.entries(query)) if (v != null) url.searchParams.set(k, v);
    const headers = { Authorization: 'Bearer ' + token };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetchT(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });

    if (res.status === 401 && retry) {
      await Auth.refresh();
      return this._req(method, path, { query, body, retry: false });
    }
    if (res.status === 204 || res.status === 202) return null;
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      if (res.status === 429) {
        const sec = Math.min(Number(res.headers.get('Retry-After')) || 5, 120);
        this.backoffUntil = Date.now() + sec * 1000;
        localLog(`Spotify: слишком много запросов, жду ${sec} с (${path.split('?')[0]})`);
      }
      throw new ApiError(res.status, data?.error?.message || 'Ошибка ' + res.status, data?.error?.reason);
    }
    return data;
  }

  me() { return this.req('GET', '/me'); }
  playerState() { return this.req('GET', '/me/player', { query: { additional_types: 'episode' } }); }
  devices() { return this.req('GET', '/me/player/devices').then((d) => d?.devices || []); }
  play(opts = {}, deviceId) {
    return this.req('PUT', '/me/player/play', {
      query: deviceId ? { device_id: deviceId } : undefined,
      body: Object.keys(opts).length ? opts : undefined,
    });
  }
  pause() { return this.req('PUT', '/me/player/pause'); }
  next() { return this.req('POST', '/me/player/next'); }
  prev() { return this.req('POST', '/me/player/previous'); }
  seek(ms) { return this.req('PUT', '/me/player/seek', { query: { position_ms: Math.round(ms) } }); }
  shuffle(on) { return this.req('PUT', '/me/player/shuffle', { query: { state: on } }); }
  repeat(mode) { return this.req('PUT', '/me/player/repeat', { query: { state: mode } }); }
  volume(pct) { return this.req('PUT', '/me/player/volume', { query: { volume_percent: pct } }); }
  transfer(deviceId, play = true) { return this.req('PUT', '/me/player', { body: { device_ids: [deviceId], play } }); }
  queue() { return this.req('GET', '/me/player/queue'); }
  addToQueue(uri) { return this.req('POST', '/me/player/queue', { query: { uri } }); }
  playlists(offset = 0) { return this.req('GET', '/me/playlists', { query: { limit: 50, offset } }); }
  playlist(id) { return this.req('GET', '/playlists/' + id, { query: { fields: 'name,images,uri,id,owner(display_name)' } }); }
  // С февраля 2026 Spotify отдаёт треки только твоих (или совместных) плейлистов.
  playlistItems(id, offset = 0) { return this.req('GET', `/playlists/${id}/items`, { query: { limit: 50, offset, additional_types: 'track,episode' } }); }
  likedTracks(offset = 0) { return this.req('GET', '/me/tracks', { query: { limit: 50, offset } }); }
  search(q) { return this.req('GET', '/search', { query: { q, type: 'track,album,playlist', limit: 10 } }); }
  searchTracks(q, offset = 0) { return this.req('GET', '/search', { query: { q, type: 'track', limit: 10, offset } }); }
  artistTopTracks(id) { return this.req('GET', `/artists/${id}/top-tracks`, { query: { market: 'from_token' } }); }
  isSaved(uri) { return this.req('GET', '/me/library/contains', { query: { uris: uri } }); }
  save(uri) { return this.req('PUT', '/me/library', { query: { uris: uri } }); }
  unsave(uri) { return this.req('DELETE', '/me/library', { query: { uris: uri } }); }
  topItems(type, range, offset = 0) { return this.req('GET', '/me/top/' + type, { query: { time_range: range, limit: 50, offset } }); }
  recentlyPlayed() { return this.req('GET', '/me/player/recently-played', { query: { limit: 50 } }); }
  artist(id) { return this.req('GET', '/artists/' + id); }
  // С 2026 года Spotify отдаёт максимум 10 альбомов за запрос, остальные подгружаются при прокрутке
  artistAlbums(id, offset = 0) { return this.req('GET', `/artists/${id}/albums`, { query: { include_groups: 'album,single', limit: 10, offset } }); }
  album(id) { return this.req('GET', '/albums/' + id); }
  albumTracks(id, offset = 0) { return this.req('GET', `/albums/${id}/tracks`, { query: { limit: 50, offset } }); }
  createPlaylist(name) { return this.req('POST', '/me/playlists', { body: { name, public: false, description: 'Создан в Aura' } }); }
  addToPlaylist(id, uris) { return this.req('POST', `/playlists/${id}/items`, { body: { uris } }); }
}

/* =====================================================================
   Демо-режим: те же методы, но без Spotify (чтобы посмотреть дизайн)
   ===================================================================== */
function demoCover(title, artist, [c1, c2], style) {
  const c = document.createElement('canvas');
  c.width = c.height = 480;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 480, 480);
  g.addColorStop(0, c1);
  g.addColorStop(1, c2);
  x.fillStyle = g;
  x.fillRect(0, 0, 480, 480);
  x.save();
  switch (style % 4) {
    case 0: // кольца
      for (let i = 0; i < 6; i++) {
        x.beginPath();
        x.arc(240, 290, 200 - i * 34, 0, Math.PI * 2);
        x.strokeStyle = `rgba(255,255,255,${0.08 + i * 0.07})`;
        x.lineWidth = 12;
        x.stroke();
      }
      break;
    case 1: { // закатное солнце
      const sg = x.createLinearGradient(0, 160, 0, 400);
      sg.addColorStop(0, 'rgba(255,255,255,0.95)');
      sg.addColorStop(1, c1);
      x.fillStyle = sg;
      x.beginPath();
      x.arc(240, 300, 140, 0, Math.PI * 2);
      x.fill();
      x.fillStyle = c2;
      for (let i = 0; i < 6; i++) x.fillRect(0, 310 + i * 26, 480, 6 + i * 2);
      break;
    }
    case 2: // волны
      x.lineWidth = 8;
      for (let k = 0; k < 7; k++) {
        x.beginPath();
        for (let px = 0; px <= 480; px += 8) {
          const py = 200 + k * 34 + Math.sin(px / 46 + k) * 22;
          px ? x.lineTo(px, py) : x.moveTo(px, py);
        }
        x.strokeStyle = `rgba(255,255,255,${0.12 + k * 0.08})`;
        x.stroke();
      }
      break;
    default: // сетка точек
      for (let i = 0; i < 9; i++) {
        for (let j = 0; j < 7; j++) {
          x.beginPath();
          x.arc(48 + i * 48, 170 + j * 44, 6 + ((i + j) % 4) * 4, 0, Math.PI * 2);
          x.fillStyle = `rgba(255,255,255,${0.15 + ((i * j) % 5) * 0.12})`;
          x.fill();
        }
      }
  }
  x.restore();
  x.fillStyle = 'rgba(255,255,255,0.95)';
  x.font = '800 34px Manrope, system-ui, sans-serif';
  x.fillText(title.toUpperCase(), 34, 76, 412);
  x.fillStyle = 'rgba(255,255,255,0.7)';
  x.font = '600 22px Manrope, system-ui, sans-serif';
  x.fillText(artist, 34, 110, 412);
  return c.toDataURL('image/jpeg', 0.86);
}

class DemoApi {
  constructor() {
    this.isDemo = true;
    this.backoffUntil = 0;
    const raw = [
      ['Неоновый дождь', 'Полночный город', 'Огни после полуночи', ['#ff3d7f', '#3a0ca3'], 214000],
      ['Golden Hour Drive', 'Saltwater Kids', 'Coastline', ['#ffb347', '#d6336c'], 187000],
      ['Северный ветер', 'Тайга', 'Хвоя', ['#43cea2', '#185a9d'], 241000],
      ['Velvet Static', 'Mira Lane', 'Afterglow', ['#9b5de5', '#2b0a5c'], 198000],
      ['Лимонад', 'Солнечные зайцы', 'Лето во дворе', ['#f9f871', '#2f9e44'], 176000],
      ['Deep Blue Hours', 'Harbor Lights', 'Low Tide', ['#00c6ff', '#0b1f4b'], 263000],
      ['Кофе на балконе', 'Трио «Лёгкий джаз»', 'Утро', ['#d4a373', '#3e2723'], 229000],
      ['Petal Theory', 'Juniper Fields', 'Bloom', ['#ff9a9e', '#7b5cd6'], 205000],
    ];
    this.tracks = raw.map(([name, artist, album, colors, dur], i) => ({
      type: 'track',
      id: 'demo' + i,
      uri: 'spotify:track:demo' + i,
      name,
      duration_ms: dur,
      artists: [{ name: artist, id: 'art' + i, uri: 'spotify:artist:art' + i }],
      album: {
        id: 'alb' + i, uri: 'spotify:album:alb' + i, name: album, album_type: i % 3 ? 'album' : 'single', release_date: String(2019 + i),
        artists: [{ name: artist, id: 'art' + i }],
        images: [{ url: demoCover(album, artist, colors, i), width: 480, height: 480 }],
      },
    }));
    const t = this.tracks;
    const pl = (id, name, list, owner = 'Spotify') => ({
      id, uri: 'spotify:playlist:' + id, name, owner: { display_name: owner, id: owner === 'Ты' ? 'demo' : 'spotify' },
      images: t[list[0]].album.images, items: { total: list.length }, _tracks: list.map((i) => t[i]),
    });
    this.lists = [
      pl('road', 'Для дороги', [1, 5, 0, 7, 3]),
      pl('home', 'Вечер дома', [6, 2, 3, 5]),
      pl('morning', 'Утренний заряд', [4, 1, 7, 0, 2]),
      pl('mine', 'Мой микс', [0, 1, 2, 3, 4, 5, 6, 7], 'Ты'),
    ];
    this.devs = [
      { id: 'phone', name: 'Galaxy (этот телефон)', type: 'Smartphone', is_active: true, volume_percent: 70, supports_volume: true },
      { id: 'pc', name: 'Компьютер', type: 'Computer', is_active: false, volume_percent: 50, supports_volume: true },
      { id: 'tv', name: 'Телевизор в зале', type: 'TV', is_active: false, volume_percent: 30, supports_volume: true },
    ];
    this.saved = new Set(['spotify:track:demo1', 'spotify:track:demo5']);
    this.list = this.lists[0]._tracks;
    this.ctx = { type: 'playlist', uri: this.lists[0].uri };
    this.idx = 0;
    this.playing = true;
    this.posBase = 48000;
    this.t0 = Date.now();
    this.shuf = false;
    this.rep = 'off';
  }

  async _lag() { await sleep(90 + Math.random() * 120); }
  _cur() { return this.list[this.idx]; }
  _pos() {
    let p = this.posBase + (this.playing ? Date.now() - this.t0 : 0);
    while (p >= this._cur().duration_ms) {
      p -= this._cur().duration_ms;
      if (this.rep !== 'track') this.idx = (this.idx + 1) % this.list.length;
      this.posBase = p;
      this.t0 = Date.now();
    }
    return p;
  }
  _jump(i) { this.idx = (i + this.list.length) % this.list.length; this.posBase = 0; this.t0 = Date.now(); }

  async me() { return { id: 'demo', display_name: 'Демо-пользователь' }; }
  async playerState() {
    await this._lag();
    const p = this._pos();
    return {
      device: this.devs.find((d) => d.is_active),
      is_playing: this.playing,
      progress_ms: p,
      item: this._cur(),
      shuffle_state: this.shuf,
      repeat_state: this.rep,
      context: this.ctx,
      actions: { disallows: {} },
    };
  }
  async devices() { await this._lag(); return this.devs; }
  async play(opts = {}) {
    await this._lag();
    if (opts.context_uri) {
      const [, type, id] = opts.context_uri.split(':');
      const found = this.lists.find((l) => l.uri === opts.context_uri);
      if (type === 'album') this.list = this.tracks.filter((x) => x.album.id === id);
      else if (type === 'artist') this.list = this.tracks.filter((x) => x.artists[0].id === id);
      else this.list = found ? found._tracks : this.tracks;
      if (!this.list.length) this.list = this.tracks;
      this.ctx = { type, uri: opts.context_uri };
      const byUri = opts.offset?.uri ? this.list.findIndex((t) => t.uri === opts.offset.uri) : -1;
      this._jump(byUri >= 0 ? byUri : opts.offset?.position || 0);
    } else if (opts.uris) {
      this.list = opts.uris.map((u) => this.tracks.find((t) => t.uri === u)).filter(Boolean);
      this.ctx = null;
      this._jump(opts.offset?.position || 0);
    } else {
      this.posBase = this._pos();
      this.t0 = Date.now();
    }
    this.playing = true;
  }
  async pause() { await this._lag(); this.posBase = this._pos(); this.playing = false; }
  async next() { await this._lag(); this._jump(this.idx + 1); }
  async prev() { await this._lag(); this._pos() > 3000 ? this._jump(this.idx) : this._jump(this.idx - 1); }
  async seek(ms) { await this._lag(); this.posBase = ms; this.t0 = Date.now(); }
  async shuffle(on) { await this._lag(); this.shuf = on; }
  async repeat(mode) { await this._lag(); this.rep = mode; }
  async volume(v) { await this._lag(); const d = this.devs.find((x) => x.is_active); if (d) d.volume_percent = v; }
  async transfer(id) { await this._lag(); this.devs.forEach((d) => { d.is_active = d.id === id; }); this.playing = true; this.t0 = Date.now(); }
  async queue() {
    await this._lag();
    const q = [];
    for (let i = 1; i <= Math.min(10, this.list.length * 2); i++) q.push(this.list[(this.idx + i) % this.list.length]);
    return { currently_playing: this._cur(), queue: q };
  }
  async addToQueue() { await this._lag(); }
  async playlists() { await this._lag(); return { items: this.lists, next: null }; }
  async playlist(id) { return this.lists.find((l) => l.id === id); }
  async playlistItems(id) {
    await this._lag();
    const l = this.lists.find((x) => x.id === id);
    return { items: l._tracks.map((t) => ({ item: t })), next: null };
  }
  async likedTracks() {
    await this._lag();
    return { items: this.tracks.filter((t) => this.saved.has(t.uri)).map((t) => ({ track: t })), next: null };
  }
  async search(q) {
    await this._lag();
    const s = q.toLowerCase();
    const match = (str) => str.toLowerCase().includes(s);
    return {
      tracks: { items: this.tracks.filter((t) => match(t.name) || match(itemArtists(t))) },
      albums: { items: [] },
      playlists: { items: this.lists.filter((l) => match(l.name)) },
    };
  }
  async isSaved(uris) { return uris.split(',').map((u) => this.saved.has(u)); }
  async artistTopTracks(id) { await this._lag(); return { tracks: this.tracks.filter((x) => x.artists[0].id === id) }; }
  async searchTracks() { return { tracks: { items: [] } }; }
  async save(uri) { await this._lag(); this.saved.add(uri); }
  async unsave(uri) { await this._lag(); this.saved.delete(uri); }

  _artists() {
    return this.tracks.map((x) => ({ ...x.artists[0], images: x.album.images, genres: ['инди', 'поп'], type: 'artist' }));
  }
  async topItems(type, range) {
    await this._lag();
    const shift = { short_term: 0, medium_term: 3, long_term: 5 }[range] || 0;
    const rot = (arr) => arr.slice(shift).concat(arr.slice(0, shift));
    return { items: type === 'artists' ? rot(this._artists()) : rot(this.tracks), next: null };
  }
  async recentlyPlayed() {
    await this._lag();
    const now = Date.now();
    return { items: this.tracks.map((x, i) => ({ track: x, played_at: new Date(now - (i * 37 + 3) * 60000).toISOString() })) };
  }
  async artist(id) { await this._lag(); return this._artists().find((a) => a.id === id); }
  async artistAlbums(id) { await this._lag(); return { items: this.tracks.filter((x) => x.artists[0].id === id).map((x) => x.album), next: null }; }
  async album(id) {
    await this._lag();
    const tr = this.tracks.filter((x) => x.album.id === id);
    return { ...tr[0].album, tracks: { items: tr, next: null } };
  }
  async albumTracks(id) { return (await this.album(id)).tracks; }
  async createPlaylist(name) {
    await this._lag();
    const p = { id: 'new' + Date.now(), name, owner: { display_name: 'Ты', id: 'demo' }, images: [], items: { total: 0 }, _tracks: [] };
    p.uri = 'spotify:playlist:' + p.id;
    this.lists.push(p);
    return p;
  }
  async addToPlaylist(id, uris) {
    await this._lag();
    const p = this.lists.find((l) => l.id === id);
    uris.forEach((u) => { const x = this.tracks.find((tr) => tr.uri === u); if (x) p._tracks.push(x); });
    p.items.total = p._tracks.length;
    if (!p.images.length && p._tracks[0]) p.images = p._tracks[0].album.images;
  }
  // В демо тексты придуманы, чтобы было видно, как работает синхронизация
  async demoLyrics(item) {
    await this._lag();
    const pool = [
      'Город спит, а мы ещё нет', 'Фары режут темноту', 'Я ловлю твой тихий свет', 'И снова слышу ту мечту',
      'Ветер шепчет нам вперёд', 'Каждый шаг звучит как бит', 'Пусть весь мир нас подождёт', 'Это небо не молчит',
      '', 'Лови волну, лови момент', 'Мы громче, чем вчера', 'Ещё один эксперимент', 'И музыка до утра',
    ];
    const n = Math.floor(item.duration_ms / 4200);
    const lines = [];
    for (let i = 0; i < n; i++) lines.push(`[${String(Math.floor((i * 4.2 + 2) / 60)).padStart(2, '0')}:${((i * 4.2 + 2) % 60).toFixed(2).padStart(5, '0')}] ${pool[i % pool.length]}`);
    return { syncedLyrics: lines.join('\n') };
  }
}

/* =====================================================================
   Цвета из обложки
   ===================================================================== */
function rgbToHsl(r, g, b) {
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
function hslToHex(h, s, l) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, '0');
  };
  return '#' + f(0) + f(8) + f(4);
}

function extractPalette(img) {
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

function buildTheme(p) {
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

function applyTheme(t) {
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

// Состояние для виджета на главном экране (только в приложении)
let widgetAccent = DEFAULT_THEME.accent, widgetLast = '';
function pushWidget() {
  if (!NATIVE || !api || api.isDemo) return;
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
function blurredCover(img) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 96;
    const x = c.getContext('2d');
    x.filter = 'blur(10px) saturate(1.5)';
    x.drawImage(img, -16, -16, 128, 128);
    return c.toDataURL('image/jpeg', 0.85);
  } catch { return null; }
}
function setBackground(url, img) {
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
function clearBackground() {
  $('#bgA').classList.remove('on');
  $('#bgB').classList.remove('on');
  bgFront = null;
}

/* =====================================================================
   Плеер: состояние, опрос и отрисовка
   ===================================================================== */
let api = null;
const ui = {
  pb: null,          // последнее состояние плеера
  at: 0,             // когда оно получено (для плавного прогресса)
  trackUri: null,
  coverUrl: null,
  liked: false,
  seeking: false,
  seq: 0,            // растёт при каждой команде — устаревшие ответы опроса отбрасываем
  timer: null,
  raf: 0,
  lastSec: -1,
  lastV: -1,
  lastErrorAt: 0,
  contextNames: new Map(),
};

function currentPos() {
  const pb = ui.pb;
  if (!pb || !pb.item) return 0;
  const p = pb.progress_ms + (pb.is_playing ? Date.now() - ui.at : 0);
  return clamp(p, 0, pb.item.duration_ms);
}
function snapPos() {
  if (!ui.pb) return;
  ui.pb.progress_ms = currentPos();
  ui.at = Date.now();
}

async function poll() {
  clearTimeout(ui.timer);
  if (!api || document.hidden) return;
  const seq = ui.seq;
  try {
    const s = await api.playerState();
    if (api && seq === ui.seq) render(s, true);
  } catch (e) {
    handleError(e, true);
  } finally {
    if (api) schedulePoll();
  }
}

function schedulePoll(ms) {
  clearTimeout(ui.timer);
  if (!api) return;
  let delay = ms ?? CONFIG.pollMs;
  const pb = ui.pb;
  if (ms == null && pb?.is_playing && pb.item) {
    const left = pb.item.duration_ms - currentPos();
    if (left < delay) delay = Math.max(400, left + 350);
  }
  if (api.backoffUntil > Date.now()) delay = Math.max(delay, api.backoffUntil - Date.now());
  ui.timer = setTimeout(poll, delay);
}

function render(s, fresh) {
  if (fresh) { ui.pb = s; ui.at = Date.now(); }
  // Устройство есть, а трека нет дольше 5 секунд — скорее всего, Spotify уснул
  const stalled = !!s && !s.item && s.currently_playing_type !== 'ad';
  if (!stalled) ui.stalledSince = 0;
  else if (!ui.stalledSince) ui.stalledSince = Date.now();
  // В приложении не ждём 5 секунд: Spotify уснул — сразу будим (один раз за запуск)
  if (stalled && NATIVE && settings.autoWake && !ui.autoWoke && !waker.busy && !api.isDemo) wakeAndPlay();
  setOverlay(!s ? 'none' : stalled && Date.now() - ui.stalledSince > 5000 ? 'asleep' : null, s);
  if (!s) {
    $('#art').classList.add('paused');
    return;
  }
  const item = s.item;
  if (item && item.uri !== ui.trackUri) onTrackChange(item);
  if (!item) {
    $('#trackName').textContent = s.currently_playing_type === 'ad' ? 'Реклама' : 'Загрузка…';
    $('#artistName').textContent = s.device?.name || '';
  }

  setIcon($('#btnPlay'), s.is_playing ? 'pause' : 'play');
  $('#btnPlay').setAttribute('aria-label', s.is_playing ? 'Пауза' : 'Играть');
  $('#art').classList.toggle('paused', !s.is_playing);

  // Три режима, как в Spotify: выкл → перемешивание → умное перемешивание (✦)
  const smartOn = smartActive();
  setIcon($('#btnShuffle'), smartOn ? 'sparkle' : 'shuffle');
  $('#btnShuffle').classList.toggle('on', !!s.shuffle_state || smartOn);
  $('#btnShuffle').classList.toggle('smart', smartOn);
  $('#btnShuffle').setAttribute('aria-label', smartOn ? 'Умное перемешивание' : 'Перемешать');
  const rep = s.repeat_state || 'off';
  setIcon($('#btnRepeat'), rep === 'track' ? 'repeat1' : 'repeat');
  $('#btnRepeat').classList.toggle('on', rep !== 'off');

  const dis = s.actions?.disallows || {};
  $('#btnPrev').disabled = !!dis.skipping_prev;
  $('#btnNext').disabled = !!dis.skipping_next;
  $('#btnShuffle').disabled = !!dis.toggling_shuffle;
  $('#seek').disabled = !!dis.seeking || !item;

  updateDeviceChip();
  updateContext(s);
  pushWidget();
  updateMini();
  updateDeskBar();
  updateProgress(true);
}

function setOverlay(kind, s) {
  $('#noDevice').hidden = !kind;
  if (!kind) return;
  // В приложении сами поднимаем Spotify, если нигде ничего не играет (один раз за запуск)
  if (NATIVE && settings.autoWake && !ui.autoWoke && !waker.busy && !api?.isDemo) {
    ui.autoWoke = true;
    wakeAndPlay();
  }
  $('#btnWake').hidden = !NATIVE;
  $('#openSpotify').hidden = !!NATIVE;
  const asleep = kind === 'asleep';
  $('#ndTitle').textContent = asleep ? (NATIVE ? 'Spotify уснул' : 'Spotify не отвечает') : 'Ничего не играет';
  $('#ndText').textContent = NATIVE
    ? (waker.busy ? 'Бужу Spotify на телефоне… Если не выйдет, Aura на секунду откроет его.'
      : asleep ? 'Телефон усыпил Spotify в фоне. Aura разбудит его — нажми «Включить музыку».'
      : settings.playInAura ? 'Aura может включить музыку прямо у себя.'
      : 'Spotify на телефоне не запущен. Aura может включить его сама.')
    : asleep
    ? `Похоже, телефон усыпил Spotify в фоне («${s?.device?.name || 'устройство'}»). Открой Spotify — музыка пойдёт, и Aura сразу подхватит. Чтобы такого не было: Настройки → Приложения → Spotify → Батарея → «Без ограничений».`
    : 'Открой Spotify на телефоне или компьютере и включи любой трек — Aura сразу подхватит.';
  $('#btnRetry').hidden = !asleep || !!NATIVE;
  $('#btnOpenLibrary').hidden = asleep;
}

/* ---------- Плеер внутри Aura (официальный Spotify Web Playback SDK) ----------
   Aura становится отдельным устройством Spotify «Aura» и играет звук сама —
   приложение Spotify для этого не нужно. Официально Spotify поддерживает SDK только
   на компьютерах, поэтому на телефоне это эксперимент. */
const local = { player: null, deviceId: null, status: 'off', error: '', playing: false, waiters: [], render: null };
// В Android-приложении плеер живёт в фоновой службе (играет, даже если окно закрыть),
// окно только управляет им. В браузере — прямо на странице.
const ENGINE = !!NATIVE?.engineStart;

// События плеера из фоновой службы
window.auraEngine = (e) => {
  local.deviceId = e.deviceId || null;
  if (e.type === 'playback_error') { toast('Плеер Aura: ошибка воспроизведения'); return; }
  const was = local.playing;
  local.playing = !!e.playing;
  if (e.status !== local.status || e.error !== local.error) setLocalStatus(e.status, e.error);
  else if (was !== local.playing) local.render?.();
  if (api && (e.type === 'state' || e.type === 'ready')) schedulePoll(400);
};

// Короткий журнал плеера: когда свернули/развернули, когда встало воспроизведение
function localLog(text) {
  const log = store.get('playerLog', []);
  log.push(new Date().toLocaleTimeString('ru-RU') + '  ' + text);
  store.set('playerLog', log.slice(-40));
  local.render?.();
}
document.addEventListener('visibilitychange', () => { if (settings.playInAura) localLog(document.hidden ? 'Aura свёрнута' : 'Aura открыта'); });
window.addEventListener('offline', () => { if (settings.playInAura) localLog('пропал интернет'); });
window.addEventListener('online', () => { if (settings.playInAura) localLog('интернет вернулся'); });


function hasStreamingScope() {
  const t = store.get('token');
  return !t?.scope || t.scope.split(' ').includes('streaming');
}

function localStatusText() {
  switch (local.status) {
    case 'loading': return 'Запускаю плеер…';
    case 'ready': return local.playing ? 'Музыка играет прямо в Aura.' : 'Плеер готов: в списке устройств Spotify есть «Aura».';
    case 'error': return 'Не запустился: ' + local.error;
    case 'offline': return 'Плеер отключился, переподключаюсь…';
    default: return 'Выключено.';
  }
}

function setLocalStatus(status, error = '') {
  local.status = status;
  local.error = error;
  if (status === 'ready' || status === 'error') local.waiters.splice(0).forEach((f) => f(status === 'ready' ? local.deviceId : null));
  local.render?.();
}

function loadLocalPlayer() {
  if (!api || api.isDemo) return;
  if (ENGINE) {
    if (!hasStreamingScope()) { setLocalStatus('error', 'нужно войти заново, чтобы разрешить воспроизведение'); return; }
    window.auraEngine({ type: 'status', ...JSON.parse(NATIVE.engineStatus()) });
    if (local.status === 'off' || local.status === 'error') { local.status = 'loading'; local.render?.(); }
    NATIVE.engineStart();
    return;
  }
  if (local.player || local.status === 'loading') return;
  localLog('страница загружена, запускаю плеер');
  if (!hasStreamingScope()) { setLocalStatus('error', 'нужно войти заново, чтобы разрешить воспроизведение'); return; }
  setLocalStatus('loading');
  window.onSpotifyWebPlaybackSDKReady = initLocalPlayer;
  if (window.Spotify?.Player) { initLocalPlayer(); return; }
  const sc = document.createElement('script');
  sc.src = 'https://sdk.scdn.co/spotify-player.js';
  sc.onerror = () => setLocalStatus('error', 'не удалось загрузить плеер Spotify');
  document.head.append(sc);
}

function initLocalPlayer() {
  if (local.player) return;
  const p = new window.Spotify.Player({
    name: 'Aura',
    getOAuthToken: (cb) => { Auth.accessToken().then((t) => t && cb(t)); },
    volume: 1,
  });
  p.addListener('ready', ({ device_id }) => { local.deviceId = device_id; setLocalStatus('ready'); localLog('плеер готов'); });
  p.addListener('not_ready', () => { local.deviceId = null; setLocalStatus('offline'); localLog('плеер отключился'); });
  p.addListener('autoplay_failed', () => localLog('браузер не дал начать звук без нажатия'));
  const errors = {
    initialization_error: 'этот браузер не поддерживает плеер Spotify',
    authentication_error: 'нужно войти заново',
    account_error: 'нужен Spotify Premium',
    playback_error: 'ошибка воспроизведения',
  };
  for (const [ev, text] of Object.entries(errors)) {
    p.addListener(ev, ({ message }) => {
      console.warn(ev, message);
      localLog(`${ev}: ${message}`);
      if (ev === 'playback_error' && local.status === 'ready') { toast('Плеер Aura: ' + text); return; }
      setLocalStatus('error', `${text} (${message})`);
    });
  }
  p.addListener('player_state_changed', (st) => {
    const playing = !!st && !st.paused;
    if (playing !== local.playing) {
      local.playing = playing;
      const pos = st ? ` · ${st.track_window?.current_track?.name || '?'} ${fmtTime(st.position || 0)}` : ' · плеер пуст';
      localLog((playing ? 'играет' : 'пауза' + (document.hidden ? ' (Aura свёрнута)' : '')) + pos);
      NATIVE?.localPlayback?.(playing);
      local.render?.();
    }
    if (api) schedulePoll(400);
  });
  local.player = p;
  crossfadePage(p);
  p.connect().then((ok) => { if (!ok) setLocalStatus('error', 'плеер не смог подключиться к Spotify'); });
}

// Плавные переходы для плеера на странице (в браузере) — так же, как в фоновом плеере приложения
function crossfadePage(p) {
  let base = null, lastUri = '', timer = 0;
  const rampIn = (target, ms) => {
    clearInterval(timer);
    let v = 0.04;
    const step = (target - v) / Math.max(1, ms / 100);
    p.setVolume(v);
    timer = setInterval(() => { v = Math.min(target, v + step); p.setVolume(v); if (v >= target) { clearInterval(timer); base = null; } }, 100);
  };
  setInterval(async () => {
    const sec = settings.crossfade || 0;
    if (!sec || local.player !== p) return;
    const st = await p.getCurrentState().catch(() => null);
    if (!st || st.paused) return;
    const uri = st.track_window?.current_track?.uri || '';
    if (uri !== lastUri) { lastUri = uri; if (base != null) rampIn(base, sec * 500); return; }
    const left = st.duration - st.position, ms = sec * 1000;
    if (left < ms && left > 250) {
      if (base == null) base = (await p.getVolume().catch(() => 1)) || 1;
      p.setVolume(Math.max(0.04, base * left / ms));
    }
  }, 250);
}

function stopLocalPlayer() {
  if (ENGINE) {
    NATIVE.engineStop();
    local.deviceId = null;
    local.playing = false;
    setLocalStatus('off');
    return;
  }
  local.player?.disconnect();
  local.player = null;
  local.deviceId = null;
  if (local.playing) NATIVE?.localPlayback?.(false);
  local.playing = false;
  setLocalStatus('off');
}

// device_id плеера Aura, когда он готов (или null через timeout)
function localReady(ms = 10000) {
  if (local.status === 'ready' && local.deviceId) return Promise.resolve(local.deviceId);
  if (local.status === 'error') return Promise.resolve(null);
  loadLocalPlayer();
  return new Promise((resolve) => {
    local.waiters.push(resolve);
    setTimeout(() => { const i = local.waiters.indexOf(resolve); if (i >= 0) { local.waiters.splice(i, 1); resolve(null); } }, ms);
  });
}

// Включить музыку прямо в Aura: перенести воспроизведение на устройство «Aura»
async function playHere(opts = {}) {
  if (!api) return false;
  local.player?.activateElement?.(); // браузеры на компьютере пускают звук только после нажатия
  ui.seq++;
  const id = await localReady();
  if (!api) return false;
  if (!id) {
    toast('Плеер Aura не запустился' + (local.error ? ': ' + local.error : ''));
    return false;
  }
  try {
    if (Object.keys(opts).length) await api.play(opts, id);
    else await api.transfer(id, true);
  } catch (e) {
    handleError(e, false);
    return false;
  } finally {
    schedulePoll(800);
  }
  return true;
}

function localCard() {
  const card = el('div', { class: 'settings-card' });
  local.render = () => {
    const parts = [
      el('h3', {}, 'Играть музыку в Aura'),
      el('p', {}, ENGINE
        ? 'Aura сама играет звук как отдельное устройство Spotify — приложение Spotify не нужно. Плеер работает в фоне: музыка играет, даже если Aura закрыть или смахнуть.'
        : 'Aura сама играет звук как отдельное устройство Spotify — приложение Spotify не нужно.'),
      switchRow('Играть в Aura', settings.playInAura, (on) => {
        settings.playInAura = on;
        saveSettings();
        if (on) loadLocalPlayer(); else stopLocalPlayer();
      }),
    ];
    if (settings.playInAura) {
      parts.push(el('p', { style: 'margin-top:14px' }, 'Плавные переходы между треками (затухание)'),
        chipGroup([[0, 'Выкл'], [3, '3 с'], [6, '6 с'], [9, '9 с'], [12, '12 с']], settings.crossfade || 0, (v) => {
          settings.crossfade = v;
          saveSettings();
          NATIVE?.setCrossfade?.(v);
        }));
      parts.push(el('p', { style: 'margin-top:10px' }, localStatusText()));
      if (!hasStreamingScope() || /войти заново/.test(local.error)) {
        parts.push(el('button', { class: 'btn-primary', type: 'button', onclick: () => { Auth.logout(); Auth.login(); } }, 'Войти заново'));
      } else if (local.status === 'ready' && !local.playing) {
        parts.push(el('button', { class: 'btn-primary', type: 'button', onclick: () => playHere() }, 'Переключить музыку в Aura'));
      } else if (local.status === 'error') {
        parts.push(el('button', { class: 'btn-ghost', type: 'button', onclick: () => { stopLocalPlayer(); loadLocalPlayer(); } }, 'Попробовать снова'));
      }
    }
    if (settings.playInAura) {
      // Свой журнал страницы + журнал Android-приложения, по времени
      const native = (NATIVE?.getLog?.() || '').split('\n').filter(Boolean);
      const log = [...store.get('playerLog', []), ...native].sort();
      if (log.length) {
        parts.push(el('details', { class: 'player-log' },
          el('summary', {}, 'Журнал плеера'),
          el('pre', {}, log.reverse().join('\n')),
          el('button', { class: 'btn-ghost', type: 'button', onclick: () => { store.set('playerLog', []); NATIVE?.clearLog?.(); local.render(); } }, 'Очистить')));
      }
    }
    card.replaceChildren(...parts);
  };
  local.render();
  return card;
}

/* ---------- Запуск Spotify из Aura (только в приложении) ---------- */
const waker = { busy: false, waiters: [] };

window.auraWoke = (id) => {
  waker.busy = false;
  waker.waiters.splice(0).forEach((f) => f(id || null));
};

// Поднимает Spotify на телефоне и возвращает его device_id (или null)
function wakePhone() {
  return new Promise((resolve) => {
    waker.waiters.push(resolve);
    if (waker.busy) return;
    waker.busy = true;
    NATIVE.wakeSpotify();
  });
}

async function wakeAndPlay(opts = {}) {
  if (settings.playInAura && api && !api.isDemo) return playHere(opts);
  if (!NATIVE || !api) return false;
  ui.seq++;
  ui.autoWoke = true;
  toast('Запускаю Spotify…');
  if (!$('#noDevice').hidden) setOverlay(ui.pb ? 'asleep' : 'none', ui.pb);
  const id = await wakePhone();
  if (!api) return false;
  if (!id) {
    toast('Spotify не запустился. Открой его вручную — Aura подхватит');
    schedulePoll(500);
    return false;
  }
  try {
    if (Object.keys(opts).length) await api.play(opts, id);
    else await api.transfer(id, true);
  } catch {}
  schedulePoll(900);
  return true;
}

async function retryWake() {
  if (NATIVE) { setOverlay(null); wakeAndPlay(); return; }
  const id = ui.pb?.device?.id;
  ui.stalledSince = Date.now();
  setOverlay(null);
  ui.seq++;
  try {
    if (id) await api.transfer(id, true);
    else await api.play();
  } catch (e) {
    handleError(e, false);
  } finally {
    schedulePoll(1200);
  }
}

/* ---------- Караоке: строка «закрашивается» по мере того, как её поют ----------
   Если в тексте есть разметка по словам (<мм:сс.xx> перед словами) — по словам, иначе по времени строки. */
let karaokeAt = 0;
function karaokeTick() {
  if (!lyr.lines || lyr.idx < 0 || (!lyricsVisible() && !party.on)) return;
  const now = performance.now();
  if (now - karaokeAt < 40) return;
  karaokeAt = now;
  const line = lyr.lines[lyr.idx], next = lyr.lines[lyr.idx + 1];
  const pos = currentPos() + 300;
  let k;
  if (line.words?.length) {
    let w = 0;
    while (w + 1 < line.words.length && line.words[w + 1].t <= pos) w++;
    const wEnd = line.words[w + 1]?.t ?? next?.t ?? line.words[w].t + 600;
    const inWord = Math.min(1, Math.max(0, (pos - line.words[w].t) / Math.max(1, wEnd - line.words[w].t)));
    k = (line.words[w].from + (line.words[w].len * inWord)) / Math.max(1, line.text.length);
  } else {
    // Без разметки: строку поют примерно 300 мс на слог, но не дольше, чем до следующей строки
    const span = Math.min((next?.t ?? line.t + 5000) - line.t, Math.max(1500, line.text.length * 95));
    k = (pos - line.t) / Math.max(1, span);
  }
  const pct = Math.round(Math.min(1, Math.max(0, k)) * 1000) / 10 + '%';
  $('#lyricsInner').children[lyr.idx]?.style.setProperty('--k', pct);
  if (party.on) $('#partyLine').style.setProperty('--k', pct);
}

/* ---------- Режим «Вечеринка»: на весь экран, под ритм ---------- */
const party = { on: false, idx: -2 };

function openParty() {
  party.on = true;
  party.idx = -2;
  const item = ui.pb?.item;
  const img = item ? pickImage(itemImages(item), 640) : '';
  let p = $('#party');
  if (!p) {
    p = el('div', { id: 'party', class: 'party', role: 'dialog', 'aria-label': 'Вечеринка' },
      el('div', { class: 'party-bg' }),
      el('div', { class: 'party-disc' }, el('img', { id: 'partyCover', alt: '' })),
      el('div', { class: 'party-title', id: 'partyTitle' }),
      el('div', { class: 'party-artist', id: 'partyArtist' }),
      el('div', { class: 'party-line', id: 'partyLine' }),
      el('div', { class: 'party-hint' }, 'Нажми, чтобы выйти · включи визуализатор «Микрофон», и всё запульсирует в такт'));
    p.addEventListener('click', closeParty);
    document.body.append(p);
  }
  updateParty();
  p.hidden = false;
  requestAnimationFrame(() => p.classList.add('show'));
  document.documentElement.requestFullscreen?.().catch(() => {});
  loadLyrics();
  history.pushState({ party: true }, '');
}

function closeParty(fromPop) {
  if (!party.on) return;
  party.on = false;
  const p = $('#party');
  p.classList.remove('show');
  setTimeout(() => { if (!party.on) p.hidden = true; }, 350);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (fromPop !== true && history.state?.party) quietBack();
}

function updateParty() {
  if (!party.on) return;
  const item = ui.pb?.item;
  const img = item ? pickImage(itemImages(item), 640) : '';
  const c = $('#partyCover');
  if (img && c.getAttribute('src') !== img) c.src = img;
  $('#partyTitle').textContent = item?.name || 'Ничего не играет';
  $('#partyArtist').textContent = item ? itemArtists(item) : '';
  $('#party').classList.toggle('paused', !ui.pb?.is_playing);
  if (party.idx !== lyr.idx || lyr.uri !== ui.trackUri) {
    party.idx = lyr.idx;
    const line = lyr.uri === ui.trackUri && lyr.lines && lyr.idx >= 0 ? lyr.lines[lyr.idx].text : '';
    const pl = $('#partyLine');
    pl.textContent = line || '♪';
    pl.style.setProperty('--k', '0%');
    pl.classList.remove('pop');
    void pl.offsetWidth;
    pl.classList.add('pop');
  }
}

/* ---------- Большой экран: волна, 3D-обложка, огромное название ---------- */
// Рисунок волны свой у каждого трека (из его адреса), чтобы выглядело живо, но не случайно
function buildWave(uri) {
  let h = 2166136261;
  for (const c of uri || 'aura') { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return ((h >>> 0) % 1000) / 1000; };
  const n = 120, bars = [];
  for (let i = 0; i < n; i++) {
    const env = 0.35 + 0.65 * Math.sin(Math.PI * (i + 0.5) / n) ** 0.6; // тише в начале и в конце
    bars.push(Math.round((0.18 + 0.82 * (rnd() * 0.7 + 0.3) * env) * 100));
  }
  const html = bars.map((v) => `<i style="height:${v}%"></i>`).join('');
  document.querySelectorAll('#wave .wave-bars').forEach((w) => { w.innerHTML = html; });
}

function bindTilt() {
  const area = $('.art-area'), art = $('#art');
  area.addEventListener('pointermove', (e) => {
    if (!WIDE_MQ.matches || e.pointerType !== 'mouse' || art.classList.contains('dragging')) return;
    const r = art.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
    art.style.setProperty('--ry', (x * 14).toFixed(2) + 'deg');
    art.style.setProperty('--rx', (-y * 14).toFixed(2) + 'deg');
    art.style.setProperty('--gx', ((x + 0.5) * 100).toFixed(1) + '%');
    art.style.setProperty('--gy', ((y + 0.5) * 100).toFixed(1) + '%');
  });
  area.addEventListener('pointerleave', () => { art.style.setProperty('--rx', '0deg'); art.style.setProperty('--ry', '0deg'); });
}

function onTrackChange(item) {
  rememberPlay(item);
  buildWave(item.uri);
  // Винил: пластинка «опускается» на проигрыватель
  if (settings.theme === 'vinyl') {
    const art = $('#art');
    art.classList.remove('drop');
    void art.offsetWidth;
    art.classList.add('drop');
  }
  $('#npGiant').textContent = item.name || '';
  setTimeout(renderRPanel, 600);
  ui.trackUri = item.uri;
  const title = item.name || '—';
  const artist = itemArtists(item);
  $('#trackName').textContent = title;
  $('#artistName').textContent = artist;
  document.title = `${title} — ${artist}`;
  updateMarquee();
  setLiked(false, false);
  const uri = item.uri;
  if (uri && !uri.startsWith('spotify:local:')) {
    api.isSaved(uri).then((r) => { if (ui.trackUri === uri) setLiked(!!(r && r[0]), false); }).catch(() => {});
  }
  loadCover(pickImage(itemImages(item), 600));
  lyricsTrackChanged(item);
}

function loadCover(url) {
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

function updateMarquee() {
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

function updateContext(s) {
  const ctx = s.context, item = s.item;
  let type = 'Сейчас играет', name = item?.album?.name || item?.show?.name || '';
  if (ctx?.type === 'playlist') {
    type = 'Плейлист';
    const id = ctx.uri.split(':').pop();
    if (!ui.contextNames.has(ctx.uri)) {
      ui.contextNames.set(ctx.uri, '');
      api.playlist(id)
        .then((p) => {
          ui.contextNames.set(ctx.uri, p?.name || 'Плейлист');
          if (ui.pb?.context?.uri === ctx.uri) $('#contextName').textContent = p?.name || 'Плейлист';
        })
        .catch(() => ui.contextNames.set(ctx.uri, 'Плейлист'));
    }
    name = ui.contextNames.get(ctx.uri) || '…';
  } else if (ctx?.type === 'album') {
    type = 'Альбом';
  } else if (ctx?.type === 'artist') {
    type = 'Артист';
    name = item?.artists?.[0]?.name || name;
  } else if (ctx?.type === 'collection') {
    type = 'Медиатека';
    name = 'Любимые треки';
  } else if (ctx?.type === 'show') {
    type = 'Подкаст';
  }
  // Играет микс «Умного перемешивания»: подсвечиваем подобранные треки
  const isNew = item && smart.recs.has(item.uri);
  if (item && smart.on && smart.all.has(item.uri)) {
    type = isNew ? '✦ ' + smart.recs.get(item.uri) : 'Умное перемешивание';
    name = isNew ? 'Новое для тебя · понравится — жми ♥' : name;
  }
  $('#contextType').classList.toggle('smart', !!isNew);
  $('#contextType').textContent = type;
  $('#contextName').textContent = name || '—';
}

function setLiked(v, animate) {
  ui.liked = v;
  if (typeof updateDeskBar === 'function') updateDeskBar();
  const b = $('#btnLike');
  setIcon(b, v ? 'heartFill' : 'heart');
  b.classList.toggle('on', v);
  b.setAttribute('aria-label', v ? 'Убрать из любимых' : 'Нравится');
  if (animate) {
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
  }
}

function updateProgress(force) {
  const pb = ui.pb;
  const dur = pb?.item?.duration_ms || 0;
  const seek = $('#seek');
  if (!ui.seeking) {
    const pos = currentPos();
    const v = dur ? Math.round((pos / dur) * 1000) : 0;
    if (force || v !== ui.lastV) {
      ui.lastV = v;
      seek.value = v;
      seek.style.setProperty('--p', v / 10 + '%');
      if (WIDE_MQ.matches) $('#wave').style.setProperty('--p', v / 10 + '%');
      if (hubMode()) $('#miniBar').style.width = v / 10 + '%';
      if (isDesk() && !ui.deskSeeking) { $('#dSeek').value = v; $('#dSeek').style.setProperty('--p', v / 10 + '%'); }
    }
    const sec = Math.floor(pos / 1000);
    if (force || sec !== ui.lastSec) {
      ui.lastSec = sec;
      $('#tCur').textContent = fmtTime(pos);
      if (isDesk() && !ui.deskSeeking) $('#dCur').textContent = fmtTime(pos);
      $('#tDur').textContent = fmtTime(dur);
    }
  }
}

function progressLoop() {
  updateProgress(false);
  syncLyrics();
  karaokeTick();
  if (party.on) updateParty();
  updateClock();
  ui.raf = requestAnimationFrame(progressLoop);
}

/* ---------- Команды ---------- */
/* ---------- Наушники (только в Android-приложении) ---------- */
const hp = { cur: null, lowWarned: false };

// «Buds3 FE пользователя Бекар…» → «Buds3 FE», «WH-1000XM6 (Bekarys)» → «WH-1000XM6»
function cleanDeviceName(n) {
  return (n || '').replace(/\s+пользователя(\s.*)?$/i, '').replace(/^.+?['’]s\s+/, '').replace(/\s*\([^)]*\)\s*$/, '').trim() || 'Наушники';
}
function headphonesLabel(h) {
  return cleanDeviceName(h.name) + (h.battery != null ? ` · ${h.battery}%` : '');
}

function updateDeviceChip() {
  const d = ui.pb?.device;
  // Наушники показываем, только когда музыка играет на этом телефоне
  const h = hp.cur && (!d || d.type === 'Smartphone' || d.id === local.deviceId) ? hp.cur : null;
  setIcon($('#deviceIcon'), h ? (/buds|pods|wf-|ear/i.test(h.name) ? 'earbuds' : 'headphones') : 'speaker');
  $('#deviceName').textContent = h ? headphonesLabel(h) : d && d.id === local.deviceId ? 'Aura' : d?.name ? cleanDeviceName(d.name) : 'Устройство';
  $('#btnDevices').classList.toggle('low', !!h && h.battery != null && h.battery <= 15);
}

// Приложение вызывает это при подключении/отключении наушников и смене заряда
window.auraHeadphones = (h) => {
  const prev = hp.cur;
  hp.cur = h?.connected ? h : null;
  const cur = hp.cur;
  if (cur && prev?.address !== cur.address) {
    hp.lowWarned = false;
    if (api) toast('Подключены ' + headphonesLabel(cur));
  }
  if (cur?.battery != null) {
    if (cur.battery <= 15 && !hp.lowWarned) {
      hp.lowWarned = true;
      toast(`У ${cleanDeviceName(cur.name)} осталось ${cur.battery}% — пора зарядить`);
    } else if (cur.battery > 20) hp.lowWarned = false;
  }
  updateDeviceChip();
};

/* ---------- Шумоподавление Sony (только в приложении) ---------- */
const SONY_MODES = [['nc', 'Шумодав'], ['ambient', 'Звуковой фон'], ['off', 'Выкл']];
const sony = { state: null, busy: false, render: null };

window.auraSony = (r) => {
  sony.busy = false;
  if (r.ok) {
    sony.state = r;
    store.set('sony', r);
  } else {
    sony.state = sony.before;
    toast(r.error || 'Наушники не ответили');
  }
  sony.render?.();
};

// Кнопку подсвечиваем сразу, не дожидаясь наушников; при ошибке вернём как было
function sonyAsk(mode = '', level = 0, voice = '') {
  sony.busy = true;
  sony.before = sony.state;
  if (mode) sony.state = { ...sony.state, mode, ...(level ? { level } : {}), ...(voice ? { voice: voice === '1' } : {}) };
  sony.render?.();
  NATIVE.sony(mode, level, voice);
}

function sonyCard() {
  const card = el('div', { class: 'settings-card sony-card' });
  sony.render = () => {
    const st = sony.state;
    const modes = el('div', { class: 'tabs' });
    for (const [v, label] of SONY_MODES) {
      modes.append(el('button', {
        class: 'tab' + (st?.mode === v ? ' active' : ''), type: 'button', disabled: sony.busy,
        onclick: () => sonyAsk(v, st?.level || 0, ''),
      }, label));
    }
    const parts = [
      el('h3', {}, cleanDeviceName(hp.cur?.name) + (sony.busy ? ' · …' : '')),
      el('p', {}, sony.busy ? 'Связываюсь с наушниками…' : 'Режим шума'),
      modes,
    ];
    if (st?.mode === 'ambient') {
      const range = el('input', { type: 'range', class: 'range', min: 1, max: 20, value: st.level || 10 });
      range.addEventListener('change', () => sonyAsk('ambient', Number(range.value), ''));
      parts.push(el('p', { style: 'margin-top:12px' }, 'Сколько слышно вокруг'), range,
        switchRow('Фокус на голосе', !!st.voice, (on) => sonyAsk('ambient', st.level || 10, on ? '1' : '0')));
    }
    parts.push(...sonyExtraParts());
    card.replaceChildren(...parts);
  };
  // Сами не подключаемся: каждое подключение отбирает наушники у Sony Sound Connect.
  // Показываем последний известный режим, а к наушникам идём только по нажатию.
  if (!sony.state) sony.state = store.get('sony');
  if (!headset.extra) headset.extra = store.get('sonyExtra');
  sony.render();
  return card;
}

/* ---------- Эквалайзер и настройки Sony, Galaxy Buds (только в приложении) ---------- */
const SONY_EQ = [[0x00, 'Выкл'], [0x16, 'Басы'], [0x10, 'Яркий'], [0x11, 'Бодрый'], [0x12, 'Мягкий'], [0x13, 'Спокойный'],
  [0x14, 'Вокал'], [0x15, 'Высокие'], [0x17, 'Речь'], [0xa0, 'Вручную']];
const SONY_BANDS = ['Clear Bass', '400 Гц', '1 кГц', '2.5 кГц', '6.3 кГц', '16 кГц'];
const headset = { extra: null, busy: false };

// Ответы на headset(): read / eq / pause / stc / apo (Sony), anc / eq (Buds)
window.auraHeadset = (r) => {
  headset.busy = false;
  if (!r.ok) {
    toast(r.error || 'Наушники не ответили');
  } else if (hp.cur?.buds) {
    // Buds не присылают ответ — значит, применилось как просили
  } else {
    if (r.anc) { sony.state = { ...sony.state, ...r.anc, ok: true }; store.set('sony', sony.state); }
    headset.extra = { ...headset.extra };
    for (const k of ['eq', 'pause', 'stc', 'apo']) if (k in r) headset.extra[k] = r[k];
    store.set('sonyExtra', headset.extra);
  }
  sony.render?.();
  buds.render?.();
};

function headsetCmd(cmd) {
  headset.busy = true;
  sony.render?.();
  buds.render?.();
  NATIVE.headset(JSON.stringify(cmd));
}

// Эквалайзер и переключатели для карточки Sony
function sonyExtraParts() {
  const x = headset.extra;
  if (!x) {
    return [el('button', { class: 'btn-ghost', type: 'button', disabled: headset.busy, onclick: () => headsetCmd({ op: 'read' }) },
      headset.busy ? 'Читаю настройки…' : 'Эквалайзер и настройки')];
  }
  const parts = [];
  if (x.eq) {
    const eq = el('div', { class: 'tabs' });
    for (const [code, label] of SONY_EQ) {
      eq.append(el('button', {
        class: 'tab' + (x.eq.preset === code ? ' active' : ''), type: 'button', disabled: headset.busy,
        onclick: () => {
          x.eq.preset = code;
          headsetCmd(code === 0xa0 ? { op: 'eq', bands: x.eq.bands } : { op: 'eq', preset: code });
        },
      }, label));
    }
    parts.push(el('p', { style: 'margin-top:14px' }, 'Эквалайзер'), eq);
    if (x.eq.preset === 0xa0 && x.eq.bands?.length) {
      const names = x.eq.bands.length === SONY_BANDS.length ? SONY_BANDS : x.eq.bands.map((_, i) => `Полоса ${i + 1}`);
      x.eq.bands.forEach((v, i) => {
        const val = el('span', { class: 'band-val' }, (v > 0 ? '+' : '') + v);
        const range = el('input', { type: 'range', class: 'range', min: -10, max: 10, step: 1, value: v });
        range.addEventListener('input', () => { val.textContent = (range.value > 0 ? '+' : '') + range.value; });
        range.addEventListener('change', () => {
          x.eq.bands[i] = Number(range.value);
          headsetCmd({ op: 'eq', bands: x.eq.bands });
        });
        parts.push(el('div', { class: 'band' }, el('span', {}, names[i]), val), range);
      });
    }
  }
  const flag = (key, label) => {
    if (key in x) parts.push(switchRow(label, !!x[key], (on) => { x[key] = on; headsetCmd({ op: key, on }); }));
  };
  flag('pause', 'Пауза, когда снимаешь наушники');
  flag('stc', 'Speak-to-Chat: пауза, когда начинаешь говорить');
  flag('apo', 'Выключаться, когда наушники сняты');
  parts.push(el('button', { class: 'btn-ghost', type: 'button', disabled: headset.busy, onclick: () => headsetCmd({ op: 'read' }) },
    headset.busy ? 'Связываюсь…' : 'Обновить из наушников'));
  return parts;
}

/* Galaxy Buds: шумоподавление и эквалайзер. Наушники не сообщают текущий режим,
   поэтому показываем последний выбранный в Aura. */
const BUDS_MODES = [['nc', 'Шумодав'], ['ambient', 'Звуковой фон'], ['off', 'Выкл']];
const BUDS_EQ = [[-1, 'Выкл'], [0, 'Басы'], [1, 'Мягкий'], [2, 'Динамичный'], [3, 'Чистый'], [4, 'Высокие']];
const buds = { render: null };

function budsCard() {
  const card = el('div', { class: 'settings-card' });
  const st = store.get('buds') || {};
  buds.render = () => {
    const chips = (list, key, op) => {
      const wrap = el('div', { class: 'tabs' });
      for (const [v, label] of list) {
        wrap.append(el('button', {
          class: 'tab' + (st[key] === v ? ' active' : ''), type: 'button', disabled: headset.busy,
          onclick: () => {
            st[key] = v;
            store.set('buds', st);
            headsetCmd(op === 'anc' ? { op, mode: v } : { op, preset: v });
          },
        }, label));
      }
      return wrap;
    };
    card.replaceChildren(
      el('h3', {}, cleanDeviceName(hp.cur?.name) + (headset.busy ? ' · …' : '')),
      el('p', {}, headset.busy ? 'Связываюсь с наушниками…' : 'Режим шума'),
      chips(BUDS_MODES, 'mode', 'anc'),
      el('p', { style: 'margin-top:14px' }, 'Эквалайзер'),
      chips(BUDS_EQ, 'eq', 'eq'));
  };
  buds.render();
  return card;
}

/* ---------- Обновления внутри Aura (только в приложении) ---------- */
const upd = { info: null, pct: null, manual: false, hidden: false, render: null };

window.auraUpdate = (r) => {
  upd.info = r;
  if (upd.manual) {
    if (r.error) toast(r.error);
    else if (!r.available) toast('У тебя последняя версия Aura');
  }
  upd.manual = false;
  updateBanner();
  upd.render?.();
};

window.auraUpdateProgress = (p) => {
  upd.pct = p < 0 ? null : p;
  if (p < 0) toast('Не удалось скачать обновление, попробуй ещё раз');
  updateBanner();
  upd.render?.();
};

function checkUpdate(manual) {
  upd.manual = manual;
  NATIVE.checkUpdate();
}

function startUpdate() {
  if (!upd.info?.url || upd.pct != null) return;
  if (!NATIVE.canInstall()) {
    toast('Разреши Aura устанавливать приложения и нажми «Обновить» ещё раз');
    NATIVE.openInstallSettings();
    return;
  }
  upd.pct = 0;
  updateBanner();
  upd.render?.();
  NATIVE.installUpdate(upd.info.url);
}

function updateLabel() {
  if (upd.pct == null) return `Обновить до ${upd.info.version}`;
  return upd.pct >= 100 ? 'Устанавливаю…' : `Скачиваю ${upd.pct}%`;
}

function updateBanner() {
  let b = $('#updBanner');
  const show = !!upd.info?.available && !upd.hidden && !!api;
  if (!show) { b?.remove(); return; }
  if (!b) {
    b = el('div', { id: 'updBanner', class: 'upd-banner' },
      el('button', { class: 'upd-main', type: 'button', onclick: startUpdate }),
      el('button', { class: 'upd-close', type: 'button', 'aria-label': 'Скрыть', html: icon('close'), onclick: () => { upd.hidden = true; updateBanner(); } }));
    document.body.append(b);
  }
  b.querySelector('.upd-main').textContent = upd.pct == null ? `Вышла Aura ${upd.info.version} — обновить` : updateLabel();
}

function updateCard() {
  const card = el('div', { class: 'settings-card' });
  upd.render = () => {
    if (!card.isConnected && upd.info) { upd.render = null; return; }
    const i = upd.info;
    card.replaceChildren(
      el('h3', {}, 'Обновления'),
      el('p', {}, i?.current ? `Установлена Aura ${i.current}.` : 'Проверяю версию…'),
      i?.available
        ? el('button', { class: 'btn-primary', type: 'button', onclick: startUpdate, html: icon('download') + updateLabel() })
        : el('button', { class: 'btn-ghost', type: 'button', onclick: () => checkUpdate(true) }, 'Проверить обновления'));
  };
  upd.render();
  if (!upd.info) checkUpdate(false);
  return card;
}

// Карточка в Now Bar через интернет — без доступа к уведомлениям
function nowBarApiCard() {
  return el('div', { class: 'settings-card' },
    el('h3', {}, 'Aura в Now Bar и шторке'),
    el('p', {}, 'Своя карточка с треком и кнопками: нажатие открывает Aura, а не Spotify. Пока играет музыка, Aura раз в 10 секунд спрашивает у Spotify, что играет, — поэтому смена трека появляется с небольшой задержкой, а батарея тратится чуть больше.'),
    switchRow('Показывать карточку Aura', NATIVE.getNowBar(), (on) => NATIVE.setNowBar(on)),
    el('p', { style: 'margin-top:12px' }, 'Чтобы карточек не было две, выключи у Spotify уведомления о воспроизведении. Музыка продолжит играть.'),
    el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openSpotifyNotifications() }, 'Уведомления Spotify'));
}

/* ---------- Карточка Aura в Now Bar (только в приложении) ---------- */
function nowBarCard() {
  const card = el('div', { class: 'settings-card' });
  const draw = () => {
    const access = NATIVE.mediaAccess();
    const parts = [
      el('h3', {}, 'Aura в Now Bar и шторке'),
      el('p', {}, 'Карточка с треком и кнопками от имени Aura: нажатие открывает Aura, а не Spotify. Виджет тоже начнёт обновляться мгновенно.'),
    ];
    if (!access) {
      parts.push(
        el('ol', {},
          el('li', {}, 'Нажми «Дать доступ» и включи Aura в списке «Доступ к уведомлениям».'),
          el('li', {}, 'Если переключатель серый и пишет «Ограниченная настройка»: «Сведения о приложении» → ⋮ сверху → «Разрешить ограниченные настройки», потом снова «Дать доступ».')),
        el('button', { class: 'btn-primary', type: 'button', onclick: () => NATIVE.openMediaAccess() }, 'Дать доступ'),
        el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openAppInfo() }, 'Сведения о приложении'));
    } else {
      parts.push(
        switchRow('Показывать карточку Aura', NATIVE.getMirror(), (on) => NATIVE.setMirror(on)),
        el('p', { style: 'margin-top:12px' }, 'Чтобы карточек не было две, скрой карточку Spotify: в настройках уведомлений Spotify выключи уведомления о воспроизведении. Музыка продолжит играть.'),
        el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openSpotifyNotifications() }, 'Уведомления Spotify'));
    }
    card.replaceChildren(...parts);
  };
  draw();
  // Вернулись из настроек Android — показываем актуальное состояние
  const onVisible = () => {
    if (!card.isConnected) { document.removeEventListener('visibilitychange', onVisible); return; }
    if (!document.hidden) draw();
  };
  document.addEventListener('visibilitychange', onVisible);
  return card;
}

/* ---------- Будильник (только в приложении) ---------- */
const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function untilText(ms) {
  const min = Math.max(1, Math.round((ms - Date.now()) / 60000));
  const h = Math.floor(min / 60), m = min % 60;
  return 'Прозвенит через ' + (h ? `${h} ${plural(h, 'час', 'часа', 'часов')} ` : '') + `${m} мин`;
}

function alarmCard() {
  const a = JSON.parse(NATIVE.getAlarm());
  const info = el('p', { style: 'margin-top:10px' });
  const save = () => {
    const next = Number(NATIVE.setAlarm(JSON.stringify(a)));
    info.textContent = a.enabled ? (next ? untilText(next) : 'Выбери хотя бы один день') : 'Выключен';
  };
  const pad = (n) => String(n).padStart(2, '0');

  const time = el('input', { type: 'time', class: 'time-input', value: `${pad(a.hour)}:${pad(a.minute)}` });
  time.addEventListener('change', () => {
    const [h, m] = time.value.split(':').map(Number);
    if (Number.isNaN(h)) return;
    a.hour = h; a.minute = m;
    save();
  });

  const days = el('div', { class: 'tabs' });
  DAYS.forEach((d, i) => {
    const n = i + 1;
    const b = el('button', { class: 'tab' + (a.days.includes(n) ? ' active' : ''), type: 'button' }, d);
    b.addEventListener('click', () => {
      a.days = a.days.includes(n) ? a.days.filter((x) => x !== n) : [...a.days, n].sort();
      b.classList.toggle('active', a.days.includes(n));
      save();
    });
    days.append(b);
  });

  const pick = el('select', { class: 'select' }, el('option', { value: '' }, 'Что играло последним'));
  const addOpt = (uri, name) => pick.append(el('option', { value: uri, selected: uri === a.uri }, name));
  if (a.uri) addOpt(a.uri, a.name || 'Выбранный плейлист');
  (async () => {
    try {
      const me = await getMe();
      const liked = `spotify:user:${me.id}:collection`;
      if (liked !== a.uri) addOpt(liked, 'Любимые треки');
      const page = await api.playlists(0);
      for (const p of page.items || []) if (p && p.uri !== a.uri) addOpt(p.uri, p.name);
    } catch {}
  })();
  pick.addEventListener('change', () => {
    a.uri = pick.value;
    a.name = pick.value ? pick.selectedOptions[0].textContent : '';
    save();
  });

  const vol = el('input', { type: 'range', class: 'range', min: 10, max: 100, step: 5, value: a.volume });
  vol.addEventListener('change', () => { a.volume = Number(vol.value); save(); });

  const card = el('div', { class: 'settings-card' },
    el('h3', {}, 'Будильник с музыкой'),
    el('p', {}, (settings.playInAura ? 'Включит музыку прямо в Aura' : 'Включит музыку в Spotify на этом телефоне') +
      ' и плавно прибавит громкость за минуту. Если музыка не заиграет — зазвенит обычный будильник.'),
    switchRow('Включён', a.enabled, (on) => { a.enabled = on; save(); }),
    time, days,
    el('p', { style: 'margin-top:12px' }, 'Что играть'), pick,
    switchRow('Перемешать', a.shuffle, (on) => { a.shuffle = on; save(); }),
    el('p', { style: 'margin-top:12px' }, 'Громкость'), vol,
    info);
  info.textContent = a.enabled ? 'Включён' : 'Выключен';
  if (a.enabled) save();
  return card;
}

async function command(fn, optimistic) {
  ui.seq++;
  if (optimistic && ui.pb) {
    snapPos();
    optimistic(ui.pb);
    render(ui.pb, false);
  }
  try {
    await fn();
  } catch (e) {
    handleError(e, false);
  } finally {
    schedulePoll(450);
  }
}

// Android мог усыпить Spotify в фоне: команду он принял, но музыка не пошла.
// Через 2 секунды проверяем и один раз повторяем, указав устройство явно — это часто его будит.
async function ensureStarted(opts, deviceId) {
  const seq = ui.seq;
  await sleep(2000);
  if (!api || seq !== ui.seq) return;
  const s = await api.playerState().catch(() => null);
  if (!api || seq !== ui.seq || (s?.item && s.is_playing)) return;
  const id = deviceId || s?.device?.id;
  try { await api.play(opts, id); } catch {}
  schedulePoll(800);
}

// Включить что-то: если активного устройства нет — выбираем телефон или первое доступное.
// shuffle: true/false — включить/выключить перемешивание (как кнопки «Вперемешку»/«Слушать»).
// Ставим его до старта (тогда Spotify сам начнёт со случайного трека) и подтверждаем после:
// если до старта активного устройства не было, первая попытка не сработает.
async function playOn(opts = {}, shuffle = null) {
  smart.on = false; // включили что-то другое — умный режим выключается (кнопка микса включит его снова)
  if (shuffle != null) await setShuffleQuiet(shuffle);
  const ok = await startPlayback(opts);
  if (ok && shuffle != null) {
    try { await api.shuffle(shuffle); if (ui.pb) ui.pb.shuffle_state = shuffle; } catch {}
  }
  return ok;
}

async function startPlayback(opts) {
  ui.seq++;
  try {
    let deviceId = null;
    try {
      await api.play(opts);
    } catch (e) {
      if (e.status !== 404) throw e;
      const devs = await api.devices();
      const target = devs.find((d) => d.is_active) || devs.find((d) => d.type === 'Smartphone') || devs[0];
      if (!target && (NATIVE || settings.playInAura)) return await wakeAndPlay(opts);
      if (!target) {
        openDevices('Spotify сейчас нигде не открыт. Запусти приложение Spotify на телефоне и попробуй снова.');
        return false;
      }
      deviceId = target.id;
      await api.play(opts, deviceId);
    }
    ensureStarted(opts, deviceId);
    return true;
  } catch (e) {
    handleError(e, false);
    return false;
  } finally {
    schedulePoll(600);
  }
}

function handleError(e, fromPoll) {
  console.warn(e);
  if (!api) return;
  if (!api.isDemo && (e.status === 401 || e.code === 'invalid_grant')) {
    Auth.logout();
    showLogin('Сессия закончилась, войди ещё раз');
    return;
  }
  if (e.status === 404) {
    if (!fromPoll && (NATIVE || settings.playInAura)) wakeAndPlay();
    else if (!fromPoll) openDevices('Выбери, где играть музыку');
    return;
  }
  if (e.status === 403) {
    if (fromPoll) return;
    if (e.reason === 'PREMIUM_REQUIRED') toast('Для управления нужен Spotify Premium');
    else if (/not registered|developer dashboard/i.test(e.message)) toast('Этот аккаунт не добавлен в Users Management приложения в Spotify Dashboard');
    else if (/scope/i.test(e.message)) toast('Нужно войти заново, чтобы разрешить это действие (Настройки → Выйти)');
    else toast('Сейчас это действие недоступно');
    return;
  }
  if (e.status === 429) {
    if (!fromPoll) toast(/подождать \d/.test(e.message) ? e.message : 'Spotify просит подождать пару секунд');
    return;
  }
  if (fromPoll) {
    if (Date.now() - ui.lastErrorAt > 20000) toast('Нет связи со Spotify');
    ui.lastErrorAt = Date.now();
    return;
  }
  toast(e.message || 'Что-то пошло не так');
}

function togglePlay() {
  const pb = ui.pb;
  if (!pb) { playOn({}); return; }
  // Устройство есть, а трека нет — Spotify уснул, команды до него не доходят: будим
  if ((NATIVE || settings.playInAura) && !pb.item && pb.currently_playing_type !== 'ad') { wakeAndPlay(); return; }
  const playing = pb.is_playing;
  command(() => (playing ? api.pause() : api.play()), (s) => { s.is_playing = !playing; });
}
function skip(dir) {
  const art = $('#art');
  art.classList.remove('swipe-l', 'swipe-r');
  void art.offsetWidth;
  art.classList.add(dir > 0 ? 'swipe-l' : 'swipe-r');
  command(() => (dir > 0 ? api.next() : api.prev()));
}
function toggleShuffle() {
  const s = ui.pb;
  // Умное → выкл: дальше микс доигрывает по порядку, пометки «✦» убираем
  if (smartActive()) {
    smart.on = false;
    smart.all = new Set();
    smart.recs = new Map();
    command(() => api.shuffle(false), (st) => { st.shuffle_state = false; });
    toast('Перемешивание выключено');
    return;
  }
  // Перемешивание → умное
  if (s?.shuffle_state) { startSmartFromPlayer(); return; }
  command(() => api.shuffle(true), (st) => { st.shuffle_state = true; });
  toast('Перемешивание включено · нажми ещё раз для умного ✦');
}

function smartActive() { return smart.on; }

// Умное перемешивание из того, что играет сейчас: любимые, плейлист, альбом или артист
async function startSmartFromPlayer() {
  const ctx = ui.pb?.context;
  let base = [];
  toast('✦ Подбираю новые и похожие треки…');
  try {
    if (ctx?.type === 'playlist') {
      const id = ctx.uri.split(':').pop();
      for (let o = 0; o < 300; o += 50) {
        const r = await api.playlistItems(id, o).catch(() => null);
        base.push(...(r?.items || []).map((it) => it?.item || it?.track));
        if (!r?.next) break;
      }
    } else if (ctx?.type === 'album') {
      const al = ui.pb.item?.album;
      base = ((await api.albumTracks(ctx.uri.split(':').pop(), 0))?.items || []).map((t) => ({ ...t, album: t.album || al }));
    } else if (ctx?.type === 'artist') {
      base = (await api.artistTopTracks(ctx.uri.split(':').pop()))?.tracks || [];
    }
  } catch {}
  base = base.filter((t) => t?.uri && t.type !== 'episode' && !t.uri.startsWith('spotify:local:'));
  // Чужой плейлист (Spotify не отдаёт его треки), «Любимые» или пусто — берём любимые треки
  if (base.length < 5) base = await likedPool();
  if (!base.length) { toast('Сначала нужны любимые треки'); return; }
  // Текущую песню не трогаем: микс просто встаёт в очередь «Далее»
  const list = await buildSmartMix(base, 30);
  smart.on = true;
  render(ui.pb, false);
  try { await api.shuffle(true); if (ui.pb) ui.pb.shuffle_state = true; } catch {}
  let added = 0;
  for (const t of list) {
    try { await api.addToQueue(t.uri); added++; } catch (e) { if (e.status === 429) await sleep(1500); }
    await sleep(120);
  }
  const n = [...smart.recs.keys()].filter((u) => list.some((t) => t.uri === u)).length;
  toast(added ? `✦ Умное перемешивание: в очереди ${added} ${plural(added, 'трек', 'трека', 'треков')}, из них ${n} ${plural(n, 'новый', 'новых', 'новых')}` : 'Не удалось добавить треки в очередь');
}
function cycleRepeat() {
  const order = ['off', 'context', 'track'];
  const next = order[(order.indexOf(ui.pb?.repeat_state || 'off') + 1) % 3];
  command(() => api.repeat(next), (s) => { s.repeat_state = next; });
  toast({ off: 'Повтор выключен', context: 'Повтор всего', track: 'Повтор трека' }[next]);
}
async function toggleLike(forceOn) {
  const uri = ui.trackUri;
  if (!uri) return;
  const want = forceOn ? true : !ui.liked;
  if (want === ui.liked) { setLiked(want, true); return; }
  setLiked(want, true);
  try {
    await (want ? api.save(uri) : api.unsave(uri));
    toast(want ? 'Добавлено в любимые' : 'Убрано из любимых');
  } catch (e) {
    if (ui.trackUri === uri) setLiked(!want, false);
    handleError(e, false);
  }
}

/* =====================================================================
   Нижняя шторка (медиатека, поиск, очередь, устройства, настройки)
   ===================================================================== */
const sheet = { stack: [], open: false, hideTimer: 0 };

function openSheet(view) {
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
function pushView(view) {
  // На главном экране страницы открываются прямо на нём, в шторке — в шторке
  if (!sheet.open && hubMode()) { hubPush(view); return; }
  sheet.stack.push(view);
  renderView();
}
function popView() { if (sheet.stack.length > 1) { sheet.stack.pop(); renderView(); } }
function renderView() {
  const v = sheet.stack[sheet.stack.length - 1];
  $('#sheetTitle').textContent = v.title;
  $('#sheetBack').hidden = sheet.stack.length < 2;
  const body = $('#sheetBody');
  body.replaceChildren();
  body.scrollTop = 0;
  v.render(body);
}
function closeSheet(fromPop) {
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

/* ---------- Строительные блоки списков ---------- */
function eqBars() { return el('div', { class: 'eq', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')); }

function row({ img, iconName, iconClass, round, title, sub, current, onClick, action }) {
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

function trackRow(t, onClick, withQueue = true, sub) {
  if (!t) return null;
  const action = withQueue && t.uri && !t.uri.startsWith('spotify:local:')
    ? el('button', {
        class: 'row-action', type: 'button', 'aria-label': 'Добавить в очередь', html: icon('addQueue'),
        onclick: async (e) => {
          e.stopPropagation();
          try { await api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (err) { handleError(err, false); }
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

function loader() { return el('div', { class: 'loader' }); }
function note(text) { return el('div', { class: 'empty-note' }, text); }

// Список с подгрузкой страниц при прокрутке
function pagedList(parent, fetchPage, renderItem, emptyText) {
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

/* ---------- Медиатека ---------- */
/* ---------- Умное перемешивание ----------
   Своё подобие Smart Shuffle: Spotify не даёт сторонним приложениям рекомендации,
   поэтому «новое» берём у артистов, которых ты слушаешь, — их популярные треки и свежие
   релизы, которых нет в твоих любимых. Смешиваем: три твоих трека, потом один новый. */
const smart = { recs: new Map(), all: new Set(), on: false }; // recs: uri → откуда взялся трек

function shuffled(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// Выполняет задачи параллельно, но не больше n одновременно (чтобы Spotify не ругался на частые запросы)
async function inBatches(items, n, fn) {
  const out = [];
  for (let i = 0; i < items.length; i += n) out.push(...await Promise.all(items.slice(i, i + n).map((x) => fn(x).catch(() => null))));
  return out;
}

const sameName = (a, b) => (a || '').toLowerCase().trim() === (b || '').toLowerCase().trim();

// Популярные треки и свежий релиз артиста
async function artistNewTracks(a) {
  let top = [];
  try { top = (await api.artistTopTracks(a.id))?.tracks || []; } catch {}
  if (!top.length && a.name) {
    try { top = ((await api.searchTracks(`artist:"${a.name}"`))?.tracks?.items || []).filter((t) => t.artists?.some((x) => sameName(x.name, a.name))); } catch {}
  }
  let fresh = [];
  try {
    const albums = ((await api.artistAlbums(a.id, 0))?.items || []).filter(Boolean)
      .sort((x, y) => (y.release_date || '').localeCompare(x.release_date || ''));
    if (albums[0]) {
      const tr = (await api.albumTracks(albums[0].id, 0))?.items || [];
      fresh = tr.slice(0, 3).map((t) => ({ ...t, album: t.album || albums[0] }));
    }
  } catch {}
  return [...shuffled(top).slice(0, 4), ...fresh].map((t) => ({ t, why: 'Новое от ' + a.name }));
}

// Открытый API Deezer (JSONP — работает без ключа и без CORS): «похожие артисты»
function jsonp(url, ms = 8000) {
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

async function similarArtistNames(name) {
  const s = await jsonp('https://api.deezer.com/search/artist?limit=1&q=' + encodeURIComponent(name));
  const id = s?.data?.[0]?.id;
  if (!id) return [];
  const r = await jsonp(`https://api.deezer.com/artist/${id}/related?limit=15`);
  return (r?.data || []).map((x) => x.name).filter(Boolean);
}

// Треки похожих артистов, которых у тебя ещё нет
async function similarTracks(seed, known) {
  const names = shuffled((await similarArtistNames(seed.name)).filter((n) => !known.has(n.toLowerCase()))).slice(0, 3);
  const out = [];
  for (const n of names) {
    try {
      const items = ((await api.searchTracks(`artist:"${n}"`))?.tracks?.items || []).filter((t) => t.artists?.some((x) => sameName(x.name, n)));
      shuffled(items.slice(0, 6)).slice(0, 2).forEach((t) => out.push({ t, why: 'Похоже на ' + seed.name }));
    } catch {}
  }
  return out;
}

// Треки тех же жанров у других исполнителей (если Spotify отдаёт жанры)
async function genreTracks(genre, known) {
  const r = await api.searchTracks(`genre:"${genre}"`, Math.floor(Math.random() * 40));
  return (r?.tracks?.items || [])
    .filter((t) => !t.artists?.some((x) => known.has((x.name || '').toLowerCase())))
    .slice(0, 5).map((t) => ({ t, why: 'В стиле: ' + genre }));
}

async function notSaved(list) {
  const out = [];
  for (let i = 0; i < list.length; i += 20) {
    const part = list.slice(i, i + 20);
    try {
      const r = await api.isSaved(part.map((x) => x.t.uri).join(','));
      part.forEach((x, k) => { if (!r?.[k]) out.push(x); });
    } catch { out.push(...part); }
  }
  return out;
}

/** Собирает микс: два твоих трека — один новый. Возвращает список треков (до size). */
async function buildSmartMix(base, size) {
  toast('✦ Подбираю новые и похожие треки…');
  const own = new Set(base.map((t) => t.uri));
  // Артисты: кого больше всего в твоих треках + твой топ за месяц
  const count = new Map();
  for (const t of base) {
    for (const a of t.artists || []) if (a?.id) count.set(a.id, { a, n: (count.get(a.id)?.n || 0) + 1 });
  }
  const fromBase = [...count.values()].sort((x, y) => y.n - x.n).slice(0, 8).map((x) => x.a);
  let top = [];
  try { top = (await api.topItems('artists', 'short_term'))?.items || []; } catch {}
  const artists = [...new Map([...fromBase, ...top.slice(0, 4)].map((a) => [a.id, a])).values()].slice(0, 8);
  const known = new Set([...count.values()].map((x) => (x.a.name || '').toLowerCase()));

  // Жанры: из твоего топа артистов (с 2026 года Spotify может их не отдавать — тогда пропускаем)
  const genres = new Map();
  for (const a of top) for (const g of a.genres || []) genres.set(g, (genres.get(g) || 0) + 1);
  const topGenres = [...genres.entries()].sort((x, y) => y[1] - x[1]).slice(0, 4).map(([g]) => g);

  const [fromArtists, fromSimilar, fromGenres] = await Promise.all([
    inBatches(artists, 2, artistNewTracks),
    inBatches(shuffled(artists).slice(0, 4), 2, (a) => similarTracks(a, known)),
    inBatches(topGenres, 2, (g) => genreTracks(g, known)),
  ]);
  // Чередуем источники, чтобы новое было разным: от своих артистов, похожие, по жанру
  const pools = [fromArtists, fromSimilar, fromGenres].map((p) => shuffled(p.flat().filter((x) => x?.t?.uri && !own.has(x.t.uri))));
  const mixed = [];
  while (pools.some((p) => p.length)) for (const p of pools) if (p.length) mixed.push(p.pop());
  const unique = [...new Map(mixed.map((x) => [x.t.uri, x])).values()];
  const recs = (await notSaved(unique)).reverse();

  // Два своих — один новый
  const curUri = ui.pb?.item?.uri;
  const mine = shuffled(base.filter((t) => t.uri !== curUri));
  const list = [];
  smart.recs = new Map();
  while (list.length < size && (mine.length || recs.length)) {
    for (let k = 0; k < 2 && mine.length && list.length < size; k++) list.push(mine.pop());
    if (recs.length && list.length < size) { const r = recs.pop(); smart.recs.set(r.t.uri, r.why); list.push(r.t); }
  }
  smart.all = new Set(list.map((t) => t.uri));
  smart.list = list;
  return list;
}

/** Кнопка в «Любимых» и плейлистах: сразу включает микс до 100 треков. */
async function smartShuffle(base) {
  if (!base.length) { toast('Сначала нужны любимые треки'); return false; }
  const list = await buildSmartMix(base, 100);
  const n = smart.recs.size;
  if (!n) toast('Новых треков не нашлось — играю твои вперемешку');
  const ok = await playOn({ uris: list.map((t) => t.uri) }, false);
  smart.on = ok;
  if (ok && n) toast(`✦ Умное перемешивание: ${n} ${plural(n, 'новый трек', 'новых трека', 'новых треков')}`);
  return ok;
}

// Загрузить побольше любимых треков (до 300) для умного перемешивания
async function likedPool(limit = 300) {
  const out = [];
  for (let offset = 0; offset < limit; offset += 50) {
    const r = await api.likedTracks(offset);
    out.push(...(r?.items || []).map((it) => it?.track).filter((t) => t?.uri && !t.uri.startsWith('spotify:local:')));
    if (!r?.next) break;
  }
  return out;
}

/* ---------- Компьютер: раскладка как в Spotify для ПК ----------
   Слева медиатека, в центре главная и плейлисты, справа «Сейчас играет»,
   внизу плеер на всю ширину с перемоткой и громкостью. Включается на экранах от 1100px. */
const DESK_MQ = matchMedia('(min-width: 1100px)');
const desk = { queueAt: 0, queueFor: null, volTimer: 0 };

function isDesk() { return DESK_MQ.matches && hubMode(); }

// Открыть страницу в центре (из боковой панели)
function openInHub(view) {
  if (playerOpen()) collapsePlayer();
  if (nav.stack.length > 1 && history.state?.hub) quietBack();
  nav.stack = [TAB_VIEWS[nav.tab]()];
  hubPush(view);
}

async function renderSidebar() {
  const sb = $('#sidebar');
  if (!sb || !api) return;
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
      const r = await api.playlists(o);
      for (const p of (r?.items || []).filter(Boolean)) {
        list.append(row({ img: pickImage(p.images, 64), iconName: 'music', title: p.name, sub: 'Плейлист · ' + (p.owner?.display_name || ''),
          current: ui.pb?.context?.uri === p.uri, onClick: () => openInHub(playlistView(p)) }));
      }
      if (!r?.next) break;
    }
  } catch {}
}

async function renderRPanel() {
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
  try { desk.queue = ((await api.queue())?.queue || []).filter(Boolean).slice(0, 6); } catch { desk.queue = []; }
  fillUp(up, desk.queue);
}

function fillUp(up, items) {
  up.replaceChildren(...(items.length ? items.map((t) => {
    const why = smart.recs.get(t.uri);
    return trackRow(t, null, false, why ? '✦ ' + why : undefined);
  }) : [note('Очередь пуста')]));
}

// Нижний плеер на компьютере: кнопки, перемотка, громкость
function updateDeskBar() {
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

function bindDesk() {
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
    command(() => api.seek(ms), (s) => { s.progress_ms = ms; });
  });
  const vol = $('#dVol');
  vol.addEventListener('click', (e) => e.stopPropagation());
  vol.addEventListener('input', () => {
    vol.style.setProperty('--p', vol.value + '%');
    clearTimeout(desk.volTimer);
    desk.volTimer = setTimeout(() => api.volume(Number(vol.value)).catch((e) => handleError(e, false)), 250);
  });
  DESK_MQ.addEventListener('change', () => { if (isDesk()) { renderSidebar(); renderRPanel(); updateDeskBar(); } });
}

/* ---------- Главный экран и мини-плеер (как в Spotify) ----------
   Главная, поиск и медиатека открываются на самом экране; плеер свёрнут в полоску внизу
   и выезжает по нажатию. Настройки, устройства и очередь — по-прежнему шторками. */
const nav = { stack: [], tab: 'home', ignorePop: false };
const TAB_VIEWS = { home: () => homeView(), search: () => searchView(), library: () => libraryView() };

function hubMode() { return !$('#hub').hidden; }
function playerOpen() { return $('#player').classList.contains('open'); }

// Программный history.back(): само состояние уже поменяли, popstate игнорируем
function quietBack() { nav.ignorePop = true; history.back(); }

function hubRender() {
  const v = nav.stack[nav.stack.length - 1];
  if (!v) return;
  $('#hubTitle').textContent = v.title;
  $('#hubBack').hidden = nav.stack.length < 2;
  const body = $('#hubBody');
  body.replaceChildren();
  body.scrollTop = 0;
  v.render(body);
}

function hubPush(view) {
  nav.stack.push(view);
  if (nav.stack.length === 2) history.pushState({ hub: true }, '');
  hubRender();
}

function hubBack() {
  if (nav.stack.length < 2) return;
  nav.stack.pop();
  hubRender();
  if (nav.stack.length === 1 && history.state?.hub) quietBack();
}

function setTab(tab) {
  nav.tab = tab;
  document.querySelectorAll('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  if (nav.stack.length > 1 && history.state?.hub) quietBack();
  nav.stack = [TAB_VIEWS[tab]()];
  hubRender();
  if (playerOpen()) collapsePlayer();
  document.querySelectorAll('.sb-nav').forEach((b) => b.classList.toggle('active', b.textContent === { home: 'Главная', search: 'Поиск', library: 'Медиатека' }[tab]));
}

function refreshView() { if (sheet.open || !hubMode()) renderView(); else hubRender(); }

function expandPlayer() {
  if (!hubMode() || playerOpen()) return;
  $('#player').classList.add('open');
  history.pushState({ player: true }, '');
  updateMarquee();
  if (lyricsVisible()) requestAnimationFrame(() => syncLyrics(true));
}

function collapsePlayer(fromPop) {
  if (!hubMode() || !playerOpen()) return;
  $('#player').classList.remove('open');
  if (!fromPop && history.state?.player) quietBack();
}

function enterHub() {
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

function leaveHub() {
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

function updateMini() {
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

function bindHub() {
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
function bindMiniSwipes() {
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
      command(() => (dir > 0 ? api.next() : api.prev()));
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

/* ---------- Главная: как в Spotify, из твоей истории ----------
   Свои «радио» и автоматические миксы Spotify сторонним приложениям не отдаёт,
   поэтому всё собираем из недавно прослушанного, топа артистов и твоих плейлистов. */
const home = { data: null, at: 0 };

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
}

// Что слушали недавно: плейлисты, альбомы, артисты — без повторов, с названием и обложкой
async function recentContexts() {
  const r = await api.recentlyPlayed().catch(() => null);
  const seen = new Set(), out = [];
  for (const it of r?.items || []) {
    const t = it.track;
    if (!t) continue;
    const ctx = it.context;
    let key, kind;
    if (ctx?.type === 'playlist' || ctx?.type === 'artist') { key = ctx.uri; kind = ctx.type; }
    else if (ctx?.type === 'collection') { key = 'liked'; kind = 'liked'; }
    else if (t.album?.uri || t.album?.id) { key = t.album.uri || 'spotify:album:' + t.album.id; kind = 'album'; }
    else continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, kind, track: t });
    if (out.length >= 20) break;
  }
  // Названия и картинки плейлистов и артистов догружаем; чужие «радио» Spotify не отдаёт — их пропускаем
  const full = await Promise.all(out.map(async (c) => {
    try {
      if (c.kind === 'album') {
        const al = c.track.album;
        return { ...c, title: al.name, sub: 'Альбом · ' + itemArtists(al.artists ? al : c.track), img: pickImage(al.images, 300), open: () => pushView(albumView(al)) };
      }
      if (c.kind === 'playlist') {
        const id = c.key.split(':').pop();
        const p = await api.playlist(id);
        if (!p?.name) return null;
        const pl = { ...p, id, uri: c.key };
        return { ...c, title: p.name, sub: 'Плейлист' + (p.owner?.display_name ? ' · ' + p.owner.display_name : ''), img: pickImage(p.images, 300), open: () => pushView(playlistView(pl)) };
      }
      if (c.kind === 'artist') {
        const a = await api.artist(c.key.split(':').pop());
        if (!a?.name) return null;
        return { ...c, title: a.name, sub: 'Артист', img: pickImage(a.images, 300), round: true, open: () => pushView(artistView(a)) };
      }
      return null; // «Любимые треки» и так первая плитка
    } catch { return null; }
  }));
  return full.filter(Boolean);
}

async function loadHome(force) {
  if (!force && home.data && Date.now() - home.at < 5 * 60e3) return home.data;
  const [recent, artists, lists, classics] = await Promise.all([
    recentContexts(),
    api.topItems('artists', 'short_term').then((r) => r?.items || []).catch(() => []),
    api.playlists(0).then((r) => (r?.items || []).filter(Boolean)).catch(() => []),
    api.topItems('tracks', 'long_term').then((r) => (r?.items || []).slice(0, 15)).catch(() => []),
  ]);
  home.data = { recent, artists, lists, classics };
  home.at = Date.now();
  return home.data;
}

// Карточка в горизонтальной ленте
function card({ img, title, sub, round, onClick, iconName = 'music' }) {
  return el('button', { class: 'card' + (round ? ' round' : ''), type: 'button', onclick: onClick },
    img ? el('img', { src: img, alt: '', loading: 'lazy' }) : el('div', { class: 'card-ph', html: icon(iconName) }),
    el('div', { class: 'card-title' }, title),
    sub ? el('div', { class: 'card-sub' }, sub) : null);
}

function shelf(title, cards) {
  if (!cards.length) return null;
  return el('section', { class: 'shelf' }, el('h2', { class: 'shelf-title' }, title), el('div', { class: 'hrow' }, ...cards));
}

async function playContext(uri, shuffle) {
  if (await playOn({ context_uri: uri }, shuffle)) closeSheet();
}

function homeView() {
  return {
    title: greeting(),
    render(body) {
      body.append(el('div', { class: 'chips' },
        el('button', { class: 'chip-btn', type: 'button', onclick: () => pushView(libraryView()), html: icon('library') + 'Медиатека' }),
        el('button', { class: 'chip-btn', type: 'button', onclick: () => pushView(searchView()), html: icon('search') + 'Поиск' }),
        el('button', { class: 'chip-btn', type: 'button', onclick: () => pushView(statsView()), html: icon('stats') + 'Статистика' })));
      const box = el('div', {}, loader());
      body.append(box);
      loadHome(false).then((d) => {
        if (!box.isConnected) return;
        const liked = el('button', { class: 'quick', type: 'button', onclick: () => pushView(likedView()) },
          el('div', { class: 'quick-img liked', html: icon('heartFill') }), el('span', {}, 'Любимые треки'));
        const tiles = [liked];
        // Плитки: недавнее, а если его мало — твои плейлисты
        const pool = [...d.recent, ...d.lists.map((p) => ({ key: p.uri, title: p.name, img: pickImage(p.images, 120), open: () => pushView(playlistView(p)) }))];
        const used = new Set();
        for (const c of pool) {
          if (tiles.length >= 8) break;
          if (used.has(c.key)) continue;
          used.add(c.key);
          tiles.push(el('button', { class: 'quick', type: 'button', onclick: c.open },
            c.img ? el('img', { class: 'quick-img' + (c.round ? ' round' : ''), src: c.img, alt: '' }) : el('div', { class: 'quick-img', html: icon('music') }),
            el('span', {}, c.title)));
        }
        const more = d.recent.filter((c) => !used.has(c.key));
        box.replaceChildren(
          el('div', { class: 'quick-grid' }, ...tiles),
          shelf('Сделано для тебя', [
            el('button', { class: 'card mix-card', type: 'button', onclick: () => openWrapped() },
              el('div', { class: 'card-ph mix-art wrapped-art', html: `<b>Aura<br>Wrapped</b><span>${new Date().getFullYear()}</span>` }),
              el('div', { class: 'card-title' }, '🎁 Твой год'), el('div', { class: 'card-sub' }, 'Итоги года в историях')),
            el('button', { class: 'card mix-card', type: 'button', onclick: () => playDaily() },
              el('div', { class: 'card-ph mix-art daily', html: icon('sparkle') + '<b>Aura<br>дня</b>' }),
              el('div', { class: 'card-title' }, '✦ Aura дня'), el('div', { class: 'card-sub' }, 'Новый микс каждый день: любимое + новое')),
            ...MOODS.map((m) => el('button', { class: 'card mix-card', type: 'button', onclick: () => playMood(m) },
              el('div', { class: 'card-ph mix-art', style: `background:linear-gradient(135deg, ${m.colors[0]}, ${m.colors[1]})`, html: `<span class="mix-emoji">${m.emoji}</span><b>${m.name}</b>` }),
              el('div', { class: 'card-title' }, m.name), el('div', { class: 'card-sub' }, m.sub))),
          ]),
          shelf('Слушаем дальше?', (more.length ? more : d.recent).map((c) => card({ ...c, onClick: c.open }))),
          (() => {
            const tm = timeMachine();
            if (tm) {
              return shelf('⏳ ' + tm.title, tm.items.map((x, i) => card({ img: x.i, title: x.n, sub: x.a,
                onClick: () => playMix('⏳ ' + tm.title, tm.items.slice(i).map((y) => ({ uri: y.u }))) })));
            }
            return d.classics?.length ? shelf('⏳ Твоя классика', d.classics.map((t, i) => card({ img: pickImage(itemImages(t), 300), title: t.name, sub: itemArtists(t),
              onClick: () => playMix('⏳ Твоя классика', d.classics.slice(i)) }))) : null;
          })(),
          shelf('Твои артисты', d.artists.slice(0, 12).map((a) => card({
            img: pickImage(a.images, 300), title: a.name, sub: 'Артист', round: true, iconName: 'user',
            onClick: () => pushView(artistView(a)),
          }))),
          shelf('Миксы артистов', d.artists.slice(0, 10).map((a) => card({
            img: pickImage(a.images, 300), title: 'Микс: ' + a.name, sub: 'Лучшие треки вперемешку', iconName: 'user',
            onClick: () => playContext(a.uri || 'spotify:artist:' + a.id, true),
          }))),
          shelf('Твои плейлисты', d.lists.slice(0, 15).map((p) => card({
            img: pickImage(p.images, 300), title: p.name, sub: p.owner?.display_name || 'Плейлист',
            onClick: () => pushView(playlistView(p)),
          }))),
          el('button', { class: 'btn-ghost', type: 'button', style: 'margin:8px', html: icon('refresh') + 'Обновить',
            onclick: () => { home.data = null; refreshView(); } }));
      }).catch((e) => { box.replaceChildren(note('Не удалось загрузить главную')); handleError(e, false); });
    },
  };
}

/* ---------- Плейлист как в Spotify ----------
   Шапка в цвете обложки, «N треков · 3 ч 12 мин», круглая ▶, ✦ умное перемешивание,
   поиск и сортировка, закреплённая мини-шапка при прокрутке, свайп вправо — в очередь. */
function scrollRootOf(node) { return node.closest('.hub-body, .sheet-body'); }

function fmtLong(ms) {
  const min = Math.round(ms / 60000);
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} ч ${m} мин` : `${m} мин`;
}

function tracklistView(src) {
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
function plRow(t, n, onPlay) {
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
function bindTrackGestures(node, t, onPlay) {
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
      if (dx > 90) { try { await api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (e) { handleError(e, false); } }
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
function listMenuView(src, tracks) {
  return {
    title: src.title,
    render(body) {
      const act = (iconName, title, onClick) => row({ iconName, title, onClick });
      body.append(el('div', { class: 'list' },
        act('addQueue', 'Добавить первые 20 треков в очередь', async () => {
          closeSheet();
          let n = 0;
          for (const x of tracks.slice(0, 20)) { try { await api.addToQueue(x.t.uri); n++; } catch {} await sleep(120); }
          toast(`В очереди +${n}`);
        }),
        src.shareUrl ? act('share', 'Поделиться ссылкой', () => { closeSheet(); shareLink(src.shareUrl, src.title); }) : null));
    },
  };
}

async function shareLink(url, title) {
  try {
    if (navigator.share) { await navigator.share({ url, title }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch { toast(url); }
}

// Меню любого трека (долгое нажатие)
function trackActionsView(t, current = false) {
  return {
    title: 'Трек',
    render(body) {
      const img = pickImage(itemImages(t), 300);
      body.append(el('div', { class: 'hero' }, img ? el('img', { src: img, alt: '' }) : null, heroTitle(t.name, itemArtists(t))));
      const act = (iconName, title, onClick) => row({ iconName, title, onClick });
      const likeRow = act('heart', 'Добавить в любимые', async () => {
        closeSheet();
        try {
          const [saved] = (await api.isSaved(t.uri)) || [];
          await (saved ? api.unsave(t.uri) : api.save(t.uri));
          toast(saved ? 'Убрано из любимых' : 'Добавлено в любимые');
          if (t.uri === ui.trackUri) setLiked(!saved, true);
        } catch (e) { handleError(e, false); }
      });
      api.isSaved(t.uri).then((r) => {
        if (r?.[0] && likeRow.isConnected) { likeRow.querySelector('.row-title').textContent = 'Убрать из любимых'; setIcon(likeRow.querySelector('.thumb-icon'), 'heartFill'); }
      }).catch(() => {});
      const id = t.uri?.split(':').pop();
      body.append(el('div', { class: 'list' },
        current ? act('lyrics', 'Текст песни', () => { closeSheet(); toggleLyrics(true); }) : null,
        act('sparkle', '✦ Похожие — умный микс от этого трека', () => { closeSheet(); smartFromTrack(t); }),
        !current ? act('addQueue', 'Добавить в очередь', async () => { closeSheet(); try { await api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (e) { handleError(e, false); } }) : null,
        act('plus', 'Добавить в плейлист', () => pushView(addToPlaylistView(t))),
        likeRow,
        (t.artists || []).filter((a) => a.id).map((a) => act('user', 'Артист: ' + a.name, () => { closeSheet(); pushView(artistView(a)); })),
        t.album?.id ? act('disc', 'Альбом: ' + t.album.name, () => { closeSheet(); pushView(albumView(t.album)); }) : null,
        id ? act('share', 'Поделиться ссылкой', () => { closeSheet(); shareLink('https://open.spotify.com/track/' + id, t.name); }) : null,
        current ? act('share', 'Поделиться карточкой', () => { closeSheet(); shareCard(); }) : null,
        current ? act('expand', '🎉 Режим «Вечеринка» на весь экран', () => { closeSheet(); openParty(); }) : null,
        current ? act('share', '🎬 Видео для сторис (8 секунд)', () => { closeSheet(); shareVideo(); }) : null,
        current ? act('user', '🎧 Слушать вместе — ссылка другу', () => { closeSheet(); shareTogether(); }) : null,
      ));
    },
  };
}

// «Похожие»: трек + его артист + похожие артисты — сразу играть, начиная с этого трека
async function smartFromTrack(t) {
  toast('✦ Собираю похожие треки…');
  let base = [t];
  const a = t.artists?.[0];
  if (a?.id) { try { base.push(...((await api.artistTopTracks(a.id))?.tracks || [])); } catch {} }
  base = [...new Map(base.filter((x) => x?.uri).map((x) => [x.uri, x])).values()];
  const list = (await buildSmartMix(base, 60)).filter((x) => x.uri !== t.uri);
  list.unshift(t);
  smart.all.add(t.uri);
  smart.list = list;
  const ok = await playOn({ uris: list.map((x) => x.uri) }, false);
  smart.on = ok;
  if (ok) toast(`✦ Похожие на «${t.name}»: ${smart.recs.size} новых`);
}

// Сохранить последний умный микс в Spotify плейлистом
async function saveSmartMix() {
  const list = smart.list || [];
  if (!list.length) { toast('Сначала включи умное перемешивание'); return; }
  try {
    const d = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const p = await api.createPlaylist(smart.mixName || '✦ Умный микс · ' + d);
    const uris = list.map((t) => t.uri);
    for (let i = 0; i < uris.length; i += 100) await api.addToPlaylist(p.id, uris.slice(i, i + 100));
    toast(`Сохранено: «${p.name}», ${uris.length} ${plural(uris.length, 'трек', 'трека', 'треков')}`);
  } catch (e) { handleError(e, false); }
}

/* ---------- Микс, который можно сохранить (умный, «Aura дня», настроение) ---------- */
function setMix(name, list) { smart.mixName = name; smart.list = list; }

async function playMix(name, list) {
  if (!list.length) return false;
  const ok = await playOn({ uris: list.map((t) => t.uri) }, false);
  if (ok) { setMix(name, list); closeSheet(); }
  return ok;
}

/* ---------- «Aura дня»: каждый день новый микс, половина любимого, половина нового ---------- */
function todayKey() { return new Date().toISOString().slice(0, 10); }

async function playDaily() {
  const name = '✦ Aura дня · ' + new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const cached = store.get('daily');
  if (cached?.date === todayKey() && cached.list?.length) {
    smart.recs = new Map(cached.recs || []);
    return playMix(name, cached.list);
  }
  toast('✦ Собираю «Aura дня»…');
  const list = await buildSmartMix(await likedPool(), 30);
  // Компактно, чтобы влезло в память браузера
  const slim = list.map((t) => ({ uri: t.uri, name: t.name, artists: (t.artists || []).map((a) => ({ name: a.name, id: a.id })), album: { images: (t.album?.images || []).slice(-1) } }));
  store.set('daily', { date: todayKey(), list: slim, recs: [...smart.recs.entries()] });
  return playMix(name, slim);
}

/* ---------- Миксы по настроению: по темпу (BPM) из открытого API Deezer ---------- */
const MOODS = [
  { id: 'evening', name: 'Вечер', emoji: '🌙', sub: 'Спокойное, до 95 BPM', min: 40, max: 95, colors: ['#3a2a6b', '#0f1a3d'] },
  { id: 'focus', name: 'Фокус', emoji: '🎧', sub: 'Ровный темп, 95–112', min: 95, max: 112, colors: ['#11524a', '#0b2530'] },
  { id: 'road', name: 'Для дороги', emoji: '🚗', sub: 'Драйв, 112–128', min: 112, max: 128, colors: ['#a24a17', '#3d1508'] },
  { id: 'gym', name: 'Спортзал', emoji: '🔥', sub: 'Энергия, от 128', min: 128, max: 220, colors: ['#9b1236', '#2b0614'] },
];

async function trackBpm(t, cache) {
  if (t.uri in cache) return cache[t.uri];
  const isrc = t.external_ids?.isrc;
  let bpm = 0;
  if (isrc) {
    try { bpm = Math.round((await jsonp('https://api.deezer.com/track/isrc:' + encodeURIComponent(isrc), 6000))?.bpm || 0); } catch {}
  }
  cache[t.uri] = bpm;
  return bpm;
}

async function playMood(mood) {
  toast(`${mood.emoji} Подбираю «${mood.name}»…`);
  const pool = shuffled(await likedPool(400)).slice(0, 200);
  const cache = store.get('bpm', {});
  let done = 0;
  for (let i = 0; i < pool.length; i += 6) {
    await Promise.all(pool.slice(i, i + 6).map((t) => trackBpm(t, cache)));
    done = Math.min(pool.length, i + 6);
    if (done % 36 === 0) toast(`${mood.emoji} Слушаю темп треков: ${done} из ${pool.length}`);
  }
  store.set('bpm', cache);
  // Половинный/двойной темп тоже считаем (85 BPM в «двойном» счёте = 170)
  const fits = (b) => b && ((b >= mood.min && b < mood.max) || (b * 2 >= mood.min && b * 2 < mood.max && mood.id === 'gym'));
  const list = pool.filter((t) => fits(cache[t.uri])).slice(0, 50);
  if (list.length < 6) { toast('Мало треков с известным темпом для этого настроения — попробуй другое'); return false; }
  smart.recs = new Map();
  const ok = await playMix(`${mood.emoji} ${mood.name} · Aura`, list);
  if (ok) toast(`${mood.emoji} «${mood.name}»: ${list.length} ${plural(list.length, 'трек', 'трека', 'треков')}`);
  return ok;
}

/* ---------- Машина времени: Aura сама запоминает, что ты слушаешь ---------- */
function rememberPlay(item) {
  if (!item?.uri || api?.isDemo) return;
  const h = store.get('history', []);
  if (h.length && h[h.length - 1].u === item.uri) return;
  h.push({ u: item.uri, n: item.name, a: itemArtists(item), i: pickImage(itemImages(item), 300), t: Date.now() });
  store.set('history', h.slice(-3000));
}

function timeMachine() {
  const h = store.get('history', []);
  const day = 864e5;
  const periods = [[365, 'Год назад ты слушал'], [30, 'Месяц назад ты слушал'], [7, 'Неделю назад ты слушал']];
  for (const [d, title] of periods) {
    const center = Date.now() - d * day, spread = d >= 30 ? 3 * day : day;
    const items = h.filter((x) => Math.abs(x.t - center) < spread);
    const uniq = [...new Map(items.map((x) => [x.u, x])).values()];
    if (uniq.length >= 3) return { title, items: uniq.slice(0, 20) };
  }
  return null;
}

/* ---------- Aura Wrapped: итоги года историями ---------- */
async function wrappedData() {
  const year = new Date().getFullYear();
  const [tr, ar] = await Promise.all([
    api.topItems('tracks', 'long_term').catch(() => null),
    api.topItems('artists', 'long_term').catch(() => null),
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

function wrappedSlides(d) {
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

async function openWrapped() {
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

function closeWrapped(fromPop) {
  const ov = $('#wrapped');
  if (!ov) return false;
  ov._stop?.();
  ov.classList.add('out');
  setTimeout(() => ov.remove(), 250);
  if (!fromPop && history.state?.wrapped) history.back();
  return true;
}

async function saveWrapped(d) {
  try {
    const p = await api.createPlaylist(`🎁 Топ года ${d.year} · Aura`);
    await api.addToPlaylist(p.id, d.tracks.slice(0, 50).map((t) => t.uri));
    toast('Плейлист сохранён в медиатеку');
  } catch (e) { handleError(e); }
}

async function shareWrapped(d) {
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#5b2cff'); g.addColorStop(1, '#ff2d87');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const load = (src) => new Promise((res) => { if (!src) return res(null); const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  const cover = await load(pickImage(d.artists[0]?.images || itemImages(d.tracks[0]), 640));
  if (cover) {
    x.save(); x.beginPath(); x.roundRect(240, 200, 600, 600, 40); x.clip(); x.drawImage(cover, 240, 200, 600, 600); x.restore();
  }
  x.fillStyle = '#fff'; x.textAlign = 'center';
  x.font = '800 40px Manrope, system-ui, sans-serif'; x.letterSpacing = '6px';
  x.fillText('AURA WRAPPED ' + d.year, W / 2, 900);
  x.letterSpacing = '0px';
  const col = (title, items, left) => {
    x.textAlign = 'left';
    x.font = '700 36px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.7)';
    x.fillText(title, left, 1020);
    x.fillStyle = '#fff'; x.font = '700 40px Manrope, system-ui, sans-serif';
    items.slice(0, 5).forEach((it, k) => {
      let name = `${k + 1}  ${it.name}`;
      while (x.measureText(name).width > 440 && name.length > 4) name = name.slice(0, -2);
      if (name !== `${k + 1}  ${it.name}`) name += '…';
      x.fillText(name, left, 1100 + k * 72);
    });
  };
  col('Топ артисты', d.artists, 80);
  col('Топ треки', d.tracks, 560);
  x.textAlign = 'center';
  let y = 1560;
  x.font = '800 56px Manrope, system-ui, sans-serif';
  if (d.minutes) { x.fillText(d.minutes.toLocaleString('ru-RU') + ' минут', W / 2, y); y += 80; }
  x.font = '600 40px Manrope, system-ui, sans-serif';
  if (d.topGenre) { x.fillText('Жанр: ' + d.topGenre, W / 2, y); y += 64; }
  x.fillStyle = 'rgba(255,255,255,0.6)'; x.font = '800 30px Manrope, system-ui, sans-serif';
  x.fillText('AURA PLAYER', W / 2, H - 80);
  let data;
  try { data = c.toDataURL('image/png'); } catch { toast('Не получилось сделать картинку'); return; }
  const text = `Мой ${d.year} в музыке — Aura Wrapped`;
  if (NATIVE && NATIVE.shareImage(data, text)) return;
  const blob = await (await fetch(data)).blob();
  const file = new File([blob], `aura-wrapped-${d.year}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Aura Wrapped', text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Картинка сохранена');
}

/* ---------- Слушать вместе: ссылка, по которой у друга играет то же, с той же секунды ---------- */
function shareTogether() {
  const item = ui.pb?.item;
  if (!item) { toast('Сначала включи музыку'); return; }
  const q = new URLSearchParams({ together: item.uri, pos: String(Math.round(currentPos())), at: String(Date.now()), t: item.name, a: itemArtists(item) });
  shareLink(REDIRECT_URI + '?' + q, `Слушай со мной: ${item.name} — ${itemArtists(item)}`);
}

// Пришли по ссылке «Слушать вместе» — запоминаем и включаем, как только Aura готова
function catchTogether() {
  const q = new URLSearchParams(location.search);
  if (!q.get('together')) return;
  store.set('together', { uri: q.get('together'), pos: Number(q.get('pos')) || 0, at: Number(q.get('at')) || Date.now(), t: q.get('t'), a: q.get('a') });
  history.replaceState(null, '', REDIRECT_URI);
}

async function runTogether() {
  const j = store.get('together');
  if (!j || !api || api.isDemo) return;
  store.del('together');
  const pos = j.pos + (Date.now() - j.at);
  if (Date.now() - j.at > 6 * 3600e3) { toast('Ссылка «Слушать вместе» устарела'); return; }
  const ok = await playOn({ uris: [j.uri], position_ms: Math.max(0, pos) }, null);
  if (ok) toast(`🎧 Слушаете вместе: «${j.t || 'трек'}» — с той же секунды`);
}

/* ---------- Видео для сторис: 8 секунд анимации с обложкой, волной и строчкой текста ---------- */
async function shareVideo() {
  const item = ui.pb?.item;
  if (!item) { toast('Сначала включи музыку'); return; }
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('Этот браузер не умеет записывать видео'); return; }
  toast('🎬 Делаю видео… 8 секунд');
  const W = 720, H = 1280, FPS = 30, SEC = 8;
  const img = await new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = pickImage(itemImages(item), 640); });
  const c = el('canvas', { width: W, height: H });
  const x = c.getContext('2d');
  // Размытый фон рисуем один раз
  const bg = el('canvas', { width: W, height: H });
  const bx = bg.getContext('2d');
  bx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg2').trim() || '#120e18';
  bx.fillRect(0, 0, W, H);
  if (img) { bx.filter = 'blur(60px) saturate(1.5) brightness(0.7)'; bx.drawImage(img, -300, -100, H + 200, H + 200); bx.filter = 'none'; }
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fff';
  const line = lyr.uri === item.uri && lyr.lines && lyr.idx >= 0 ? lyr.lines[lyr.idx].text : '';
  const bars = Array.from({ length: 48 }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));
  const wrap = (text, maxW, font) => {
    x.font = font;
    const words = text.split(' '), out = [];
    let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (x.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur);
    return out.slice(0, 3);
  };
  const draw = (t) => {
    const k = t / SEC;
    x.drawImage(bg, 0, 0);
    // Обложка: медленно приближается и покачивается
    const size = 520 * (1 + 0.06 * k), cx = W / 2, cy = 470 + Math.sin(t * 1.4) * 8;
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = 60; x.shadowOffsetY = 30;
    x.beginPath(); x.roundRect(cx - size / 2, cy - size / 2, size, size, 34); x.closePath();
    x.fillStyle = '#222'; x.fill();
    x.shadowColor = 'transparent';
    x.clip();
    if (img) x.drawImage(img, cx - size / 2, cy - size / 2, size, size);
    x.restore();
    // Волна
    const bw = 8, gap = 5, total = bars.length * (bw + gap), x0 = (W - total) / 2, by = 860;
    bars.forEach((b, i) => {
      const hgt = 14 + 70 * b * (0.55 + 0.45 * Math.abs(Math.sin(t * 3.2 + i * 0.5)));
      x.fillStyle = i / bars.length < k ? accent : 'rgba(255,255,255,0.35)';
      x.beginPath(); x.roundRect(x0 + i * (bw + gap), by - hgt / 2, bw, hgt, 4); x.fill();
    });
    // Текст
    x.textAlign = 'center'; x.fillStyle = '#fff';
    let y = 980;
    for (const l of wrap(item.name, W - 120, '800 52px Manrope, system-ui, sans-serif')) { x.fillText(l, W / 2, y); y += 60; }
    x.font = '600 32px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.75)';
    x.fillText(itemArtists(item), W / 2, y + 4);
    if (line) {
      x.globalAlpha = Math.min(1, t * 1.5);
      x.font = 'italic 600 30px Manrope, system-ui, sans-serif'; x.fillStyle = '#fff';
      let ly = 150;
      for (const l of wrap('«' + line + '»', W - 140, 'italic 600 30px Manrope, system-ui, sans-serif')) { x.fillText(l, W / 2, ly); ly += 40; }
      x.globalAlpha = 1;
    }
    x.font = '800 26px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.5)';
    x.fillText('A U R A', W / 2, H - 70);
  };
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: mime, videoBitsPerSecond: 6e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start(250);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const frame = () => {
      const t = (performance.now() - t0) / 1000;
      draw(Math.min(t, SEC));
      if (t < SEC) requestAnimationFrame(frame); else resolve();
    };
    frame();
  });
  rec.stop();
  await done;
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  const name = `aura-${Date.now()}.${ext}`;
  if (NATIVE?.shareFile) {
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    if (NATIVE.shareFile(data, blob.type, name, `${item.name} — ${itemArtists(item)}`)) return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: item.name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Видео сохранено' + (ext === 'webm' ? ' (webm — Instagram может попросить mp4)' : ''));
}

/* ---------- Голосом: «включи Kazybek», «следующий», «пауза», «громче» ---------- */
function startVoice() {
  if (NATIVE?.voice) { NATIVE.voice(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Этот браузер не понимает голос — попробуй Chrome или приложение Aura'); return; }
  const r = new SR();
  r.lang = 'ru-RU';
  r.interimResults = false;
  r.onresult = (e) => handleVoice(e.results[0][0].transcript);
  r.onerror = () => toast('Не расслышал, попробуй ещё раз');
  r.start();
  toast('🎙 Слушаю…');
}

window.auraVoice = (text) => { if (text) handleVoice(text); };

async function handleVoice(raw) {
  const t = raw.toLowerCase().trim();
  toast('🎙 «' + raw + '»');
  const vol = (d) => { const v = Math.max(0, Math.min(100, (ui.pb?.device?.volume_percent ?? 50) + d)); api.volume(v).catch((e) => handleError(e, false)); };
  if (/^(следующ|дальше|next|скип|пропусти)/.test(t)) return skip(1);
  if (/^(назад|предыдущ|previous)/.test(t)) return skip(-1);
  if (/^(пауза|стоп|останови|pause)/.test(t)) return ui.pb?.is_playing && togglePlay();
  if (/^(громче)/.test(t)) return vol(15);
  if (/^(тише)/.test(t)) return vol(-15);
  if (/(нравится|лайк)/.test(t)) return toggleLike(true);
  if (/умн.*перемеш/.test(t)) return startSmartFromPlayer();
  if (/(вечеринк)/.test(t)) return openParty();
  if (/(aura дня|аура дня)/.test(t)) return playDaily();
  for (const m of MOODS) if (t.includes(m.name.toLowerCase()) || (m.id === 'gym' && /спорт|трениров/.test(t))) return playMood(m);
  const m = t.match(/^(?:включи|поставь|играй|сыграй|play)\s*(.*)$/);
  if (!m || !m[1]) { if (/^(играй|продолжи|включи|play)/.test(t)) return !ui.pb?.is_playing && togglePlay(); toast('Не понял команду: «' + raw + '»'); return; }
  const q = m[1].trim();
  if (/любим/.test(q)) return playOn({ context_uri: `spotify:user:${(await getMe()).id}:collection` }, true);
  try {
    const r = await api.searchTracks(q);
    const tracks = r?.tracks?.items || [];
    if (!tracks.length) { toast('Ничего не нашёл по «' + q + '»'); return; }
    // Назвали артиста — включаем его вперемешку, иначе — найденный трек
    const art = tracks.map((x) => x.artists?.[0]).find((a) => a && q.includes(a.name.toLowerCase()) || (a && a.name.toLowerCase().includes(q)));
    if (art?.id) { await playOn({ context_uri: 'spotify:artist:' + art.id }, true); toast('▶ ' + art.name); }
    else { await playOn({ uris: [tracks[0].uri] }, null); toast('▶ ' + tracks[0].name + ' — ' + itemArtists(tracks[0])); }
  } catch (e) { handleError(e, false); }
}

/* ---------- Обои под музыку (Android) ---------- */
function wallCard() {
  const w = JSON.parse(NATIVE.getWall());
  const save = () => NATIVE.setWall(JSON.stringify(w));
  return el('div', { class: 'settings-card' },
    el('h3', {}, '🖼 Обои под музыку'),
    el('p', {}, 'Обложка играющего трека на экране телефона — меняется вместе с песней.'),
    switchRow('Менять обои', !!w.on, (on) => { w.on = on; save(); if (on) toast('Обои поменяются на следующем треке или прямо сейчас'); }),
    chipGroup([['lock', 'Экран блокировки'], ['home', 'Рабочий стол'], ['both', 'Оба']], w.target || 'lock', (v) => { w.target = v; save(); }));
}

/* ---------- В машине: свой плейлист, когда подключился Bluetooth машины (Android) ---------- */
function carCard() {
  const auto = JSON.parse(NATIVE.getAuto());
  const car = auto.car || {};
  const save = () => { auto.car = car; NATIVE.setAuto(JSON.stringify(auto)); };
  let devices = [];
  try { devices = JSON.parse(NATIVE.bondedAudio?.() || '[]'); } catch {}
  const devSel = el('select', { class: 'select' }, el('option', { value: '' }, 'Выбери Bluetooth машины'),
    ...devices.map((d) => el('option', { value: d.address, selected: d.address === car.address }, cleanDeviceName(d.name))));
  devSel.addEventListener('change', () => { car.address = devSel.value; car.name = devSel.selectedOptions[0].textContent; save(); });
  const pick = el('select', { class: 'select' }, el('option', { value: '' }, 'Продолжить, что играло'));
  if (car.uri) pick.append(el('option', { value: car.uri, selected: true }, car.uriName || 'Выбранный плейлист'));
  (async () => {
    try {
      const me = await getMe();
      const liked = `spotify:user:${me.id}:collection`;
      if (liked !== car.uri) pick.append(el('option', { value: liked }, 'Любимые треки'));
      for (const p of ((await api.playlists(0))?.items || []).filter(Boolean)) if (p.uri !== car.uri) pick.append(el('option', { value: p.uri }, p.name));
    } catch {}
  })();
  pick.addEventListener('change', () => { car.uri = pick.value; car.uriName = pick.value ? pick.selectedOptions[0].textContent : ''; save(); });
  return el('div', { class: 'settings-card' },
    el('h3', {}, '🚗 В машине'),
    el('p', {}, 'Сел в машину — телефон подключился к её Bluetooth, и сразу играет выбранный плейлист вперемешку.'),
    switchRow('Включать музыку в машине', !!car.on, (on) => { car.on = on; save(); }),
    devSel, el('p', { style: 'margin-top:12px' }, 'Что играть'), pick);
}

function libraryView() {
  return {
    title: 'Медиатека',
    render(body) {
      const liked = row({
        iconName: 'heartFill', iconClass: 'liked', title: 'Любимые треки', sub: 'Всё, что ты лайкнул',
        onClick: () => pushView(likedView()),
      });
      const stats = row({
        iconName: 'stats', title: 'Моя статистика', sub: 'Топ треков и артистов, история',
        onClick: () => pushView(statsView()),
      });
      body.append(el('div', { class: 'list' }, liked, stats), el('div', { class: 'section-label' }, 'Плейлисты'));
      pagedList(body, (o) => api.playlists(o), (p) => {
        if (!p) return null;
        const total = (p.items || p.tracks)?.total;
        return row({
          img: pickImage(p.images, 64),
          iconName: 'music',
          title: p.name,
          sub: [p.owner?.display_name, total != null ? `${total} ${plural(total, 'трек', 'трека', 'треков')}` : null].filter(Boolean).join(' · '),
          current: ui.pb?.context?.uri === p.uri,
          onClick: () => pushView(playlistView(p)),
        });
      }, 'Плейлистов пока нет');
    },
  };
}

function playlistView(p) {
  const id = p.id || p.uri?.split(':').pop();
  return tracklistView({
    title: p.name, sub: p.owner?.display_name || '', img: pickImage(p.images, 300),
    contextUri: p.uri || 'spotify:playlist:' + id,
    fetch: (o) => api.playlistItems(id, o),
    pick: (it) => ({ t: it?.item || it?.track, added: it?.added_at }),
    shareUrl: 'https://open.spotify.com/playlist/' + id,
  });
}

async function setShuffleQuiet(on) {
  if (!ui.pb || ui.pb.shuffle_state === on) return;
  try { await api.shuffle(on); ui.pb.shuffle_state = on; } catch {}
}

function likedView() {
  // Любимые играем как коллекцию целиком (как в Spotify): нажатый трек играет именно он
  return tracklistView({
    title: 'Любимые треки', sub: 'Твоя медиатека', icon: 'heartFill',
    context: async () => (api.isDemo ? 'spotify:collection' : `spotify:user:${(await getMe()).id}:collection`),
    fetch: (o) => api.likedTracks(o),
    pick: (it) => ({ t: it?.track, added: it?.added_at }),
    smart: () => likedPool(),
  });
}

function searchView() {
  return {
    title: 'Поиск',
    render(body) {
      const input = el('input', { class: 'search-input', type: 'search', placeholder: 'Трек, артист, альбом, плейлист', enterkeyhint: 'search', autocomplete: 'off' });
      const results = el('div');
      body.append(el('div', { class: 'search-bar' }, input), results);
      results.append(note('Начни вводить — результаты появятся сразу'));
      let timer, reqId = 0;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => run(input.value.trim()), 350);
      });
      setTimeout(() => input.focus(), 350);

      async function run(q) {
        const my = ++reqId;
        if (!q) { results.replaceChildren(note('Начни вводить — результаты появятся сразу')); return; }
        results.replaceChildren(loader());
        try {
          const r = await api.search(q);
          if (my !== reqId) return;
          results.replaceChildren();
          const tracks = (r.tracks?.items || []).filter(Boolean);
          const albums = (r.albums?.items || []).filter(Boolean);
          const lists = (r.playlists?.items || []).filter(Boolean);
          if (!tracks.length && !albums.length && !lists.length) { results.append(note('Ничего не нашлось')); return; }
          if (tracks.length) {
            results.append(el('div', { class: 'section-label' }, 'Треки'),
              el('div', { class: 'list' }, tracks.map((t) => trackRow(t, async () => { if (await playOn({ uris: [t.uri] })) closeSheet(); }))));
          }
          if (albums.length) {
            results.append(el('div', { class: 'section-label' }, 'Альбомы'),
              el('div', { class: 'list' }, albums.map((a) => row({
                img: pickImage(a.images, 64), title: a.name, sub: 'Альбом · ' + itemArtists(a),
                onClick: async () => { if (await playOn({ context_uri: a.uri })) closeSheet(); },
              }))));
          }
          if (lists.length) {
            results.append(el('div', { class: 'section-label' }, 'Плейлисты'),
              el('div', { class: 'list' }, lists.map((p) => row({
                img: pickImage(p.images, 64), title: p.name, sub: 'Плейлист · ' + (p.owner?.display_name || ''),
                onClick: () => pushView(playlistView(p)),
              }))));
          }
        } catch (e) {
          if (my === reqId) results.replaceChildren(note('Не получилось найти. Проверь интернет.'));
        }
      }
    },
  };
}

/* ---------- Очередь ---------- */
function queueView() {
  return {
    title: 'Очередь',
    render(body) {
      body.append(loader());
      api.queue().then((q) => {
        body.replaceChildren();
        if (q?.currently_playing) {
          body.append(el('div', { class: 'section-label' }, 'Сейчас играет'),
            el('div', { class: 'list' }, trackRow(q.currently_playing, null, false)));
        }
        if (smart.list?.length && smart.list.some((t) => t.uri === ui.trackUri)) {
          body.append(el('button', { class: 'btn-smart', type: 'button', html: icon('sparkle') + 'Сохранить этот микс как плейлист', onclick: saveSmartMix }));
        }
        const items = (q?.queue || []).filter(Boolean);
        body.append(el('div', { class: 'section-label' }, 'Далее'));
        // Подобранные умным перемешиванием помечены ✦ и причиной
        body.append(items.length
          ? el('div', { class: 'list' }, items.slice(0, 40).map((t) => {
            const why = smart.recs.get(t.uri);
            const r = trackRow(t, null, false, why ? '✦ ' + why + ' · ' + itemArtists(t) : undefined);
            if (why) r.classList.add('is-new');
            bindTrackGestures(r, t, null);
            return r;
          }))
          : note('Очередь пуста'));
      }).catch((e) => {
        body.replaceChildren(note(e.status === 404 ? 'Сейчас ничего не играет' : 'Не удалось загрузить очередь'));
      });
    },
  };
}

/* ---------- Устройства ---------- */
const DEVICE_TYPES = { Smartphone: ['phone', 'Телефон'], Computer: ['computer', 'Компьютер'], Tablet: ['phone', 'Планшет'], Speaker: ['speaker', 'Колонка'], TV: ['computer', 'Телевизор'], CastVideo: ['computer', 'Chromecast'], CastAudio: ['speaker', 'Колонка'], AVR: ['speaker', 'Ресивер'], Automobile: ['speaker', 'Машина'] };

function devicesView(message) {
  return {
    title: 'Где играть',
    render(body) {
      if (message) body.append(note(message));
      if (NATIVE && hp.cur?.sony) body.append(sonyCard());
      else if (NATIVE && hp.cur?.buds) body.append(budsCard());
      const list = el('div', { class: 'list' });
      const extra = el('div');
      body.append(list, extra);

      const load = async () => {
        list.replaceChildren(loader());
        extra.replaceChildren();
        try {
          const devs = await api.devices();
          list.replaceChildren();
          if (!devs.length) list.append(note('Устройств не найдено. Открой Spotify на телефоне или компьютере — он появится здесь.'));
          devs.forEach((d) => {
            const here = d.id === local.deviceId;
            // Плеер внутри Aura Spotify показывает как «компьютер» — подписываем по-человечески
            const [ic, label] = here ? ['music', 'Звук прямо из Aura'] : DEVICE_TYPES[d.type] || ['speaker', d.type];
            const title = here ? (NATIVE ? 'Aura на этом телефоне' : 'Aura в этом браузере') : cleanDeviceName(d.name);
            list.append(row({
              iconName: ic, title, sub: d.is_active ? 'Играет сейчас' : label, current: d.is_active,
              onClick: async () => {
                if (d.is_active) { closeSheet(); return; }
                ui.seq++;
                try { await api.transfer(d.id, true); toast('Играет на «' + d.name + '»'); closeSheet(); }
                catch (e) { handleError(e, false); }
                finally { schedulePoll(800); }
              },
            }));
          });
          const active = devs.find((d) => d.is_active && d.supports_volume);
          if (active) {
            const range = el('input', { type: 'range', min: '0', max: '100', value: String(active.volume_percent ?? 50), 'aria-label': 'Громкость' });
            range.addEventListener('change', () => api.volume(Number(range.value)).catch((e) => handleError(e, false)));
            extra.append(el('div', { class: 'section-label' }, 'Громкость · ' + active.name),
              el('div', { class: 'volume', html: icon('volume') }, range));
          }
        } catch (e) {
          list.replaceChildren(note('Не удалось получить список устройств'));
        }
        extra.append(settings.playInAura
          ? el('div', { class: 'settings-card' },
            el('p', {}, 'Музыка играет прямо в Aura — приложение Spotify для этого не нужно. Другие устройства (компьютер, колонка) появляются здесь, когда на них открыт Spotify.'),
            el('button', { class: 'btn-ghost', type: 'button', html: icon('refresh') + 'Обновить список', onclick: load }))
          : el('div', { class: 'settings-card' },
            el('p', {}, 'Телефон появляется в списке, когда приложение Spotify на нём открыто. Если его нет — открой Spotify и вернись сюда.'),
            el('a', { class: 'btn-primary', href: 'spotify:', html: icon('spotify') + 'Открыть Spotify' }),
            el('button', { class: 'btn-ghost', type: 'button', html: icon('refresh') + 'Обновить список', onclick: load })));
      };
      load();
    },
  };
}
function openDevices(message) {
  if (sheet.open) pushView(devicesView(message));
  else openSheet(devicesView(message));
}

/* ---------- Настройки ---------- */
function settingsView() {
  return {
    title: 'Настройки',
    render(body) {
      const user = el('p', {}, '…');
      api.me().then((m) => { user.textContent = m?.display_name || m?.id || 'Spotify'; }).catch(() => { user.textContent = 'Spotify'; });
      body.append(el('div', { class: 'settings-card' }, el('h3', {}, api.isDemo ? 'Демо-режим' : 'Аккаунт'), user));

      const glassBox = el('div', { hidden: settings.theme !== 'glass' },
        el('p', { style: 'margin-top:14px' }, 'Какое стекло'),
        chipGroup([['clear', 'Прозрачное'], ['frost', 'Матовое'], ['dark', 'Тёмное'], ['tint', 'Цветное']], settings.glass, (v) => {
          settings.glass = v;
          saveSettings();
          applyLook();
        }));
      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Тема'),
        el('p', {}, 'Цвета всё равно подстраиваются под обложку.'),
        chipGroup([['aura', 'Аура'], ['glass', 'Стекло'], ['vinyl', 'Винил'], ['neon', 'Неон'], ['minimal', 'Минимализм']], settings.theme, (v) => {
          settings.theme = v;
          saveSettings();
          applyLook();
          glassBox.hidden = v !== 'glass';
        }),
        glassBox,
        switchRow('Живая обложка — медленно «дышит» и плывёт, как Canvas в Spotify', !!settings.canvas, (on) => {
          settings.canvas = on;
          saveSettings();
          applyLook();
        })));

      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Визуализатор'),
        el('p', {}, '«Декор» — анимация в такт без доступа к звуку. «Микрофон» — настоящая реакция на музыку из динамика (нужно разрешение).'),
        chipGroup([['auto', 'Авто'], ['off', 'Выкл'], ['decor', 'Декор'], ['mic', 'Микрофон']], settings.viz, (v) => {
          settings.viz = v;
          saveSettings();
          updateViz();
        })));

      if (!api.isDemo) body.append(localCard());
      if (NATIVE) {
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'При открытии'),
          el('p', {}, settings.playInAura
            ? 'Если нигде ничего не играет, Aura сразу продолжит музыку у себя.'
            : 'Aura сама запускает Spotify на телефоне — открывать его заранее не нужно.'),
          switchRow('Сразу включать музыку, если ничего не играет', settings.autoWake, (on) => { settings.autoWake = on; saveSettings(); })));
        const auto = JSON.parse(NATIVE.getAuto());
        const saveAuto = () => NATIVE.setAuto(JSON.stringify(auto));
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'Наушники'),
          el('p', {}, hp.cur
            ? 'Сейчас подключены: ' + headphonesLabel(hp.cur) + '. Модель и заряд видны на кнопке устройства внизу.'
            : 'Подключи Bluetooth-наушники — модель и заряд появятся на кнопке устройства внизу. Если не появляются, разреши Aura «Устройства поблизости» в настройках Android.'),
          switchRow('Продолжать музыку, когда наушники подключились', auto.resume, (on) => { auto.resume = on; saveAuto(); }),
          switchRow('Открывать Aura, когда наушники подключились', auto.open, (on) => {
            auto.open = on;
            saveAuto();
            if (on && !NATIVE.overlayAllowed()) {
              toast('Разреши Aura «Поверх других приложений» — иначе придёт уведомление вместо открытия');
              NATIVE.openOverlaySettings();
            }
          })));
        body.append(NATIVE.mediaSupported?.() ? nowBarCard() : nowBarApiCard());
        if (hp.cur?.sony) body.append(sonyCard());
        else if (hp.cur?.buds) body.append(budsCard());
        if (NATIVE.bondedAudio) body.append(carCard());
        if (NATIVE.getWall) body.append(wallCard());
        body.append(alarmCard());
        body.append(updateCard());
      }

      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Экран'),
        switchRow('Не гасить экран, пока Aura открыта', settings.wakeLock, (on) => {
          settings.wakeLock = on;
          saveSettings();
          updateWakeLock();
        }),
        el('button', { class: 'btn-ghost', type: 'button', html: icon('expand') + 'Полный экран', onclick: toggleFullscreen }),
        el('button', { class: 'btn-ghost', type: 'button', html: icon('music') + '🎉 Режим «Вечеринка»', onclick: () => { closeSheet(); openParty(); } }),
        el('p', { style: 'margin-top:10px;font-size:13px' }, 'Поверни планшет или открой Aura на компьютере — включится режим большого экрана с часами и текстом песни.')));

      const install = el('div', { class: 'settings-card' },
        el('h3', {}, 'Установить на телефон'),
        NATIVE
          ? el('p', {}, 'Ты в приложении Aura для Android. Новые версии — по ссылке ', el('a', { href: APK_URL }, 'Aura.apk'), '.')
          : /Android/i.test(navigator.userAgent)
          ? el('div', {},
              el('p', {}, 'Приложение Aura для Android показывает модель и заряд наушников. Скачай и открой файл, затем разреши установку.'),
              el('a', { class: 'btn-primary', href: APK_URL, html: icon('download') + 'Скачать Aura.apk' }))
          : isStandalone()
          ? el('p', {}, 'Aura уже установлена как приложение.')
          : el('div', {},
              el('p', {}, 'Aura ставится на главный экран как обычное приложение и открывается без браузера.'),
              el('ol', {},
                el('li', {}, 'Chrome: ⋮ → «Добавить на главный экран» → «Установить»'),
                el('li', {}, 'Samsung Internet: ≡ → «Добавить страницу на» → «Главный экран»')),
              deferredPrompt ? el('button', { class: 'btn-primary', type: 'button', html: icon('download') + 'Установить', onclick: promptInstall }) : null));
      body.append(install);

      if (!api.isDemo) {
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'Spotify Dashboard'),
          el('p', {}, 'Client ID: ', el('code', {}, Auth.clientId() || '—')),
          el('p', { style: 'margin-top:6px' }, 'Redirect URI: ', el('code', {}, REDIRECT_URI))));
      }

      body.append(el('div', { class: 'settings-card' },
        el('button', { class: 'btn-ghost', type: 'button', html: icon('logout') + (api.isDemo ? 'Выйти из демо' : 'Выйти из аккаунта'), onclick: logout })));
    },
  };
}

/* =====================================================================
   Жесты
   ===================================================================== */
// Обложка: свайп — переключить трек, двойной тап — лайк, долгое нажатие — меню трека
function bindArtGestures() {
  const art = $('#art');
  let x0 = null, y0 = 0, lastTap = 0, pressTimer = 0, longPressed = false;
  art.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; y0 = e.clientY; longPressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      navigator.vibrate?.(15);
      openSheet(trackMenuView());
    }, 520);
  });
  art.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    if (Math.hypot(dx, dy) > 10) clearTimeout(pressTimer);
    // Обложка едет за пальцем, как карточка
    if (!longPressed && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      art.classList.add('dragging');
      art.style.transform = `translateX(${dx}px) rotate(${dx / 28}deg)`;
      art.style.opacity = String(Math.max(0.4, 1 - Math.abs(dx) / 420));
    }
  });
  art.addEventListener('pointerup', (e) => {
    clearTimeout(pressTimer);
    const dragged = art.classList.contains('dragging');
    art.classList.remove('dragging');
    if (x0 == null || longPressed) { x0 = null; art.style.transform = ''; art.style.opacity = ''; return; }
    const dx = e.clientX - x0, dy = e.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      // Улетает в сторону и возвращается уже с новым треком
      art.style.transform = `translateX(${dx < 0 ? -110 : 110}vw) rotate(${dx < 0 ? -12 : 12}deg)`;
      art.style.opacity = '0';
      setTimeout(() => {
        art.classList.add('dragging');
        art.style.transform = `translateX(${dx < 0 ? 60 : -60}px)`;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          art.classList.remove('dragging');
          art.style.transform = ''; art.style.opacity = '';
        }));
      }, 240);
      command(() => (dx < 0 ? api.next() : api.prev()));
      return;
    }
    art.style.transform = ''; art.style.opacity = '';
    if (dragged) return;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const now = Date.now();
      if (now - lastTap < 320) { toggleLike(true); lastTap = 0; } // двойной тап — лайк
      else lastTap = now;
    }
  });
  art.addEventListener('pointercancel', () => { x0 = null; clearTimeout(pressTimer); art.classList.remove('dragging'); art.style.transform = ''; art.style.opacity = ''; });
  art.addEventListener('contextmenu', (e) => e.preventDefault());
}

// Весь экран плеера: свайп вверх — очередь, вниз — медиатека
function bindPlayerSwipes() {
  const p = $('#player');
  let s = null;
  p.addEventListener('pointerdown', (e) => {
    s = sheet.open || e.target.closest('input, .lyrics, .no-device') ? null : { x: e.clientX, y: e.clientY, t: Date.now() };
  });
  p.addEventListener('pointerup', (e) => {
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, quick = Date.now() - s.t < 700;
    s = null;
    if (!quick || Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx) * 1.4) return;
    if (dy < 0) openSheet(queueView());
    else if (hubMode()) collapsePlayer();
    else openSheet(libraryView());
  });
  p.addEventListener('pointercancel', () => { s = null; });
}

/* =====================================================================
   Текст песни (LRCLIB — открытая бесплатная база текстов)
   ===================================================================== */
const WIDE_MQ = matchMedia('(min-width: 900px) and (orientation: landscape)');
const lyr = { uri: null, data: null, lines: null, idx: -1, loading: null, userScrollAt: 0, cache: new Map() };

function lyricsVisible() { return !!api && ($('#player').classList.contains('lyrics-mode') || WIDE_MQ.matches || party.on); }

function lyricsTrackChanged(item) {
  lyr.uri = item.uri;
  lyr.data = null;
  lyr.lines = null;
  lyr.idx = -1;
  if (lyricsVisible()) loadLyrics();
  else $('#lyricsInner').replaceChildren();
}

function toggleLyrics(force) {
  const p = $('#player');
  const on = force ?? !p.classList.contains('lyrics-mode');
  p.classList.toggle('lyrics-mode', on);
  $('#btnLyrics').classList.toggle('on', on);
  if (lyricsVisible()) {
    lyr.userScrollAt = 0;
    loadLyrics();
    requestAnimationFrame(() => syncLyrics(true));
  }
}

function cleanTitle(name) {
  return name
    .replace(/\s*[-–]\s*(\d{4}\s*)?(remaster(ed)?|live|mono|stereo|radio edit|edit|version|single version|bonus).*$/i, '')
    .replace(/\s*[([](feat|ft|with)\.?\s[^)\]]*[)\]]/i, '')
    .trim();
}

async function fetchLyrics(item) {
  if (api.isDemo) return api.demoLyrics(item);
  const artist = item.artists?.[0]?.name || '';
  const duration = Math.round(item.duration_ms / 1000);
  const exact = await fetchT('https://lrclib.net/api/get?' + new URLSearchParams({
    track_name: item.name, artist_name: artist, album_name: item.album?.name || '', duration,
  })).catch(() => null);
  if (exact?.ok) {
    const d = await exact.json();
    if (d.syncedLyrics || d.plainLyrics || d.instrumental) return d;
  }
  // Точного совпадения нет (или сервис ответил ошибкой) — ищем по упрощённому названию
  const res = await fetchT('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: cleanTitle(item.name), artist_name: artist }));
  if (!res.ok) throw new Error('lrclib ' + res.status);
  const list = (await res.json()) || [];
  const close = list.filter((x) => Math.abs((x.duration || 0) - duration) <= 4);
  return close.find((x) => x.syncedLyrics) || close.find((x) => x.plainLyrics) || list.find((x) => x.syncedLyrics) || null;
}

async function loadLyrics() {
  const item = ui.pb?.item;
  const box = $('#lyricsInner');
  if (!item) { box.replaceChildren(el('div', { class: 'ly-note' }, 'Сейчас ничего не играет')); return; }
  const uri = item.uri;
  if ((lyr.data && lyr.uri === uri) || lyr.loading === uri) return;
  if (item.type === 'episode') { showLyrics(uri, { note: 'У подкастов нет текста' }); return; }
  let data = lyr.cache.get(uri);
  if (!data) {
    lyr.loading = uri;
    box.replaceChildren(loader());
    try {
      data = (await fetchLyrics(item)) || { none: true };
      lyr.cache.set(uri, data);
    } catch {
      data = { error: true };
    } finally {
      if (lyr.loading === uri) lyr.loading = null;
    }
  }
  if (ui.trackUri === uri) showLyrics(uri, data);
}

function parseLRC(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!tags.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, '');
    // Разметка по словам (<мм:сс.xx>слово) — для караоке
    const wordTags = [...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)];
    const words = body.replace(/<[^>]*>/g, '').trim();
    let wl = null;
    if (wordTags.length > 1) {
      let from = 0;
      wl = wordTags.map((w) => {
        const txt = w[3];
        const item = { t: (Number(w[1]) * 60 + Number(w[2])) * 1000, from, len: txt.length };
        from += txt.length;
        return item;
      });
    }
    for (const t of tags) out.push({ t: (Number(t[1]) * 60 + Number(t[2].replace(':', '.'))) * 1000, text: words, words: wl });
  }
  return out.sort((a, b) => a.t - b.t);
}

function showLyrics(uri, data) {
  lyr.uri = uri;
  lyr.data = data.error ? null : data; // при ошибке сети попробуем ещё раз позже
  lyr.lines = null;
  lyr.idx = -1;
  const box = $('#lyricsInner');
  box.replaceChildren();
  const noteEl = (t) => el('div', { class: 'ly-note' }, t);
  if (data.error) { box.append(noteEl('Не удалось загрузить текст. Проверь интернет.')); return; }
  if (data.instrumental) { box.append(noteEl('Инструментал — просто слушай ♪')); return; }
  if (data.syncedLyrics) {
    lyr.lines = parseLRC(data.syncedLyrics);
    lyr.lines.forEach((l) => box.append(el('button', {
      class: 'ly-line' + (l.text ? '' : ' gap'), type: 'button',
      onclick: () => { lyr.userScrollAt = 0; command(() => api.seek(l.t), (s) => { s.progress_ms = l.t; }); },
    }, l.text || '♪ ♪ ♪')));
  } else if (data.plainLyrics) {
    box.append(noteEl('Текст без синхронизации'), el('div', { class: 'ly-plain' }, data.plainLyrics));
  } else {
    box.append(noteEl(data.note || 'Текста для этой песни не нашлось'));
    return;
  }
  box.append(el('div', { class: 'ly-source' }, api.isDemo ? 'Демо-текст' : 'Текст: LRCLIB'));
  $('#lyrics').scrollTop = 0;
  syncLyrics(true);
}

function syncLyrics(force) {
  if (!lyr.lines || lyr.uri !== ui.trackUri || !lyricsVisible()) return;
  const pos = currentPos() + 300;
  let i = lyr.idx;
  if (i >= 0 && lyr.lines[i].t > pos) i = -1; // перемотали назад
  while (i + 1 < lyr.lines.length && lyr.lines[i + 1].t <= pos) i++;
  if (i === lyr.idx && !force) return;
  const prev = lyr.idx;
  lyr.idx = i;
  const nodes = $('#lyricsInner').children;
  // Обычно сдвиг на одну строку — трогаем только изменившиеся, а не весь текст
  const from = force ? 0 : Math.max(0, Math.min(prev, i)), to = force ? lyr.lines.length - 1 : Math.max(prev, i);
  for (let k = from; k <= to; k++) {
    nodes[k].classList.toggle('active', k === i);
    nodes[k].classList.toggle('past', k < i);
  }
  // Если человек сам листает текст — не мешаем 4 секунды
  if (Date.now() - lyr.userScrollAt > 4000) {
    const c = $('#lyrics'), target = nodes[Math.max(i, 0)];
    c.scrollTo({ top: target.offsetTop - c.clientHeight * 0.38, behavior: force ? 'auto' : 'smooth' });
  }
}

let clockMin = -1;
function updateClock() {
  if (!WIDE_MQ.matches) return;
  const d = new Date();
  if (d.getMinutes() === clockMin) return;
  clockMin = d.getMinutes();
  $('#clock').textContent = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

/* =====================================================================
   Статистика
   ===================================================================== */
function chipGroup(options, value, onPick) {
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

function switchRow(label, checked, onChange) {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch-row' }, el('span', {}, label), el('span', { class: 'switch' }, input, el('i')));
}

function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'только что';
  if (m < 60) return `${m} мин назад`;
  if (m < 24 * 60) return `${Math.round(m / 60)} ч назад`;
  return new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function needRelogin(e) {
  if (e.status === 401 || e.status === 403) {
    return el('div', {},
      note('Нужно разрешить Aura доступ к этим данным. Войди ещё раз — это займёт пару секунд.'),
      el('button', { class: 'btn-primary more-btn', type: 'button', onclick: () => Auth.login() }, 'Войти заново'));
  }
  return note('Не удалось загрузить. Проверь интернет.');
}

function statsView() {
  let tab = 'tracks', range = 'short_term', seq = 0;
  return {
    title: 'Моя статистика',
    render(body) {
      const out = el('div');
      const rangeBox = chipGroup([['short_term', '4 недели'], ['medium_term', '6 месяцев'], ['long_term', 'Всё время']], range, (v) => { range = v; load(); });
      const tabs = chipGroup([['tracks', 'Треки'], ['artists', 'Артисты'], ['recent', 'Недавние']], tab, (v) => {
        tab = v;
        rangeBox.hidden = v === 'recent';
        load();
      });
      body.append(el('button', { class: 'btn primary', type: 'button', style: 'margin:4px 0 12px', onclick: () => openWrapped() }, '🎁 Aura Wrapped — мой год'), tabs, rangeBox, out);
      const ranked = (i, node) => { node.prepend(el('span', { class: 'rank' }, i + 1)); return node; };

      async function load() {
        const my = ++seq;
        out.replaceChildren(loader());
        try {
          let rows;
          if (tab === 'recent') {
            const r = await api.recentlyPlayed();
            rows = (r?.items || []).filter((x) => x?.track).map((x) => trackRow(x.track,
              async () => { if (await playOn({ uris: [x.track.uri] })) closeSheet(); },
              true, `${itemArtists(x.track)} · ${timeAgo(x.played_at)}`));
          } else if (tab === 'tracks') {
            const items = ((await api.topItems('tracks', range))?.items || []).filter(Boolean);
            const uris = items.map((t) => t.uri);
            rows = items.map((t, i) => ranked(i, trackRow(t, async () => { if (await playOn({ uris: uris.slice(i, i + 50) })) closeSheet(); })));
          } else {
            const items = ((await api.topItems('artists', range))?.items || []).filter(Boolean);
            rows = items.map((a, i) => ranked(i, row({
              img: pickImage(a.images, 64), iconName: 'user', round: true, title: a.name,
              sub: (a.genres || []).slice(0, 2).join(', ') || 'Артист',
              onClick: () => pushView(artistView(a)),
            })));
          }
          if (my !== seq) return;
          out.replaceChildren(rows.length ? el('div', { class: 'list' }, rows) : note('Пока мало данных — послушай побольше музыки'));
        } catch (e) {
          if (my === seq) out.replaceChildren(needRelogin(e));
        }
      }
      load();
    },
  };
}

/* =====================================================================
   Карточка «Сейчас слушаю» для сторис
   ===================================================================== */
function loadImg(url) {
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
function wrapText(x, text, left, top, maxW, lineH, maxLines) {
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

async function shareCard() {
  const item = ui.pb?.item;
  if (!item) { toast('Сейчас ничего не играет'); return; }
  toast('Готовлю картинку…');
  const W = 1080, H = 1920;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const bg1 = css.getPropertyValue('--bg1').trim() || DEFAULT_THEME.bg1;
  const bg2 = css.getPropertyValue('--bg2').trim() || DEFAULT_THEME.bg2;
  const accent = css.getPropertyValue('--accent').trim() || DEFAULT_THEME.accent;

  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, bg1);
  g.addColorStop(1, bg2);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);

  const img = await loadImg(pickImage(itemImages(item), 600)).catch(() => null);
  const S = 820, cx = (W - S) / 2, cy = 300;
  if (img) {
    x.save();
    x.filter = 'blur(90px) saturate(1.5)';
    x.globalAlpha = 0.6;
    x.drawImage(img, -300, -250, W + 600, W + 600);
    x.restore();
    const fade = x.createLinearGradient(0, H * 0.35, 0, H);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, bg2);
    x.fillStyle = fade;
    x.fillRect(0, 0, W, H);
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.55)';
    x.shadowBlur = 90;
    x.shadowOffsetY = 40;
    x.beginPath(); x.roundRect(cx, cy, S, S, 44); x.fillStyle = '#000'; x.fill();
    x.restore();
    x.save();
    x.beginPath(); x.roundRect(cx, cy, S, S, 44); x.clip();
    x.drawImage(img, cx, cy, S, S);
    x.restore();
  }

  const left = cx;
  x.fillStyle = 'rgba(255,255,255,0.6)';
  x.font = '800 32px Manrope, system-ui, sans-serif';
  x.letterSpacing = '6px';
  x.fillText('СЕЙЧАС СЛУШАЮ', left, 1250);
  x.letterSpacing = '0px';
  x.fillStyle = '#fff';
  x.font = '800 78px Manrope, system-ui, sans-serif';
  let y = wrapText(x, item.name, left, 1350, S, 90, 2);
  x.fillStyle = 'rgba(255,255,255,0.75)';
  x.font = '600 44px Manrope, system-ui, sans-serif';
  y = wrapText(x, itemArtists(item), left, y + 72, S, 54, 1);

  // полоска прогресса
  const pos = currentPos(), dur = item.duration_ms || 1;
  const barY = Math.max(y + 90, 1600);
  x.fillStyle = 'rgba(255,255,255,0.22)';
  x.beginPath(); x.roundRect(left, barY, S, 10, 5); x.fill();
  x.fillStyle = accent;
  x.beginPath(); x.roundRect(left, barY, Math.max(10, S * (pos / dur)), 10, 5); x.fill();
  x.fillStyle = 'rgba(255,255,255,0.55)';
  x.font = '700 30px Manrope, system-ui, sans-serif';
  x.fillText(fmtTime(pos), left, barY + 56);
  x.textAlign = 'right';
  x.fillText(fmtTime(dur), left + S, barY + 56);

  // подпись внизу
  x.textAlign = 'center';
  x.fillStyle = 'rgba(255,255,255,0.5)';
  x.font = '800 30px Manrope, system-ui, sans-serif';
  x.letterSpacing = '4px';
  x.fillText('AURA PLAYER', W / 2, H - 90);

  let blob;
  try {
    blob = await new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
  } catch {
    toast('Не получилось сделать картинку');
    return;
  }
  if (NATIVE && NATIVE.shareImage(c.toDataURL('image/png'), `${item.name} — ${itemArtists(item)}`)) return;
  const file = new File([blob], 'aura-now-playing.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: item.name, text: `${item.name} — ${itemArtists(item)}` });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: 'aura-now-playing.png' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Картинка сохранена');
}

/* =====================================================================
   Визуализатор
   ===================================================================== */
const viz = { mode: 'off', raf: 0, analyser: null, stream: null, actx: null, data: null, level: 0, accent: '#fff', accentAt: 0, starting: false };

function vizMode() {
  if (settings.viz === 'auto') return settings.theme === 'neon' ? 'decor' : 'off';
  return settings.viz;
}

function updateViz() {
  const mode = api ? vizMode() : 'off';
  $('#viz').hidden = mode === 'off';
  if (mode !== 'mic' || document.hidden) stopMic();
  viz.mode = mode;
  cancelAnimationFrame(viz.raf);
  if (mode === 'off') return;
  if (mode === 'mic' && !viz.analyser && !document.hidden) startMic();
  drawViz();
}

async function startMic() {
  if (viz.starting) return;
  viz.starting = true;
  try {
    viz.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    viz.actx = new AudioContext();
    const an = viz.actx.createAnalyser();
    an.fftSize = 512;
    an.smoothingTimeConstant = 0.78;
    viz.actx.createMediaStreamSource(viz.stream).connect(an);
    viz.analyser = an;
    viz.data = new Uint8Array(an.frequencyBinCount);
    // Браузер запускает звук только после касания экрана
    if (viz.actx.state === 'suspended') document.addEventListener('pointerdown', () => viz.actx?.resume(), { once: true });
  } catch {
    stopMic();
    toast('Нет доступа к микрофону — включаю декоративный режим');
    settings.viz = 'decor';
    saveSettings();
    updateViz();
  } finally {
    viz.starting = false;
  }
}

function stopMic() {
  viz.stream?.getTracks().forEach((t) => t.stop());
  viz.actx?.close().catch(() => {});
  viz.stream = viz.actx = viz.analyser = null;
}

function drawViz(now) {
  viz.raf = requestAnimationFrame(drawViz);
  if (now && now - (viz.lastFrame || 0) < 30) return; // ~30 кадров/с хватает глазу и бережёт батарею
  viz.lastFrame = now || 0;
  const c = $('#viz');
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return; // скрыт (например, открыт текст песни)
  const dpr = devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const x = c.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, w, h);
  if (Date.now() - viz.accentAt > 500) {
    viz.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fff';
    viz.accentAt = Date.now();
  }
  const n = clamp(Math.floor(w / 9), 16, 72);
  const gap = 3, bw = (w - gap * (n - 1)) / n;
  viz.level += ((ui.pb?.is_playing ? 1 : 0.05) - viz.level) * 0.05;
  const t = performance.now() / 1000;
  const mic = viz.mode === 'mic' && viz.analyser;
  if (mic) {
    viz.analyser.getByteFrequencyData(viz.data);
    // Басы → переменная --beat: свечение обложки и «Вечеринка» пульсируют в такт
    let bass = 0;
    for (let k = 1; k < 7; k++) bass += viz.data[k];
    bass /= 6 * 255;
    viz.beat = Math.max(bass ** 2.2, (viz.beat || 0) * 0.86);
    document.documentElement.style.setProperty('--beat', viz.beat.toFixed(3));
  }
  x.fillStyle = viz.accent;
  for (let i = 0; i < n; i++) {
    let v;
    if (mic) {
      // квадратичная шкала: больше полос отдаём басам и середине
      const len = viz.data.length * 0.7;
      const lo = Math.floor((i / n) ** 2 * len), hi = Math.max(lo + 1, Math.floor(((i + 1) / n) ** 2 * len));
      let s = 0;
      for (let k = lo; k < hi; k++) s += viz.data[k];
      v = s / (hi - lo) / 255;
    } else {
      const center = 1 - (Math.abs(i - n / 2) / (n / 2)) * 0.55;
      v = (Math.sin(t * 2.1 + i * 0.55) + Math.sin(t * 3.3 + i * 1.31) + Math.sin(t * 1.3 + i * 2.7) + 3) / 6;
      v = v ** 1.6 * center * viz.level;
    }
    const bh = Math.max(3, v * h);
    x.globalAlpha = 0.35 + v * 0.65;
    x.beginPath();
    x.roundRect(i * (bw + gap), (h - bh) / 2, bw, bh, Math.min(bw / 2, 3));
    x.fill();
  }
  x.globalAlpha = 1;
}

/* =====================================================================
   Внешний вид, экран
   ===================================================================== */
const settings = Object.assign({ crossfade: 0, canvas: false, glass: 'clear', theme: 'aura', viz: 'auto', wakeLock: false, autoWake: true, playInAura: !!window.AuraNative?.engineStart }, store.get('settings', {}));
function saveSettings() { store.set('settings', settings); }
function applyLook() {
  document.body.classList.toggle('canvas', !!settings.canvas);
  document.body.dataset.theme = settings.theme;
  document.body.dataset.glass = settings.glass;
  updateViz();
}

const wake = { sentinel: null };
async function updateWakeLock() {
  const want = settings.wakeLock && !!api && !document.hidden;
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

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.().catch(() => toast('Полный экран тут недоступен'));
}

/* =====================================================================
   Артисты, альбомы, плейлисты, меню трека
   ===================================================================== */
function playButtons(uri) {
  return el('div', { class: 'hero-actions' },
    el('button', { class: 'btn-primary', type: 'button', html: icon('play') + 'Слушать',
      onclick: async () => { if (await playOn({ context_uri: uri }, false)) closeSheet(); } }),
    el('button', { class: 'btn-ghost', type: 'button', html: icon('shuffle') + 'Вперемешку',
      onclick: async () => { if (await playOn({ context_uri: uri }, true)) closeSheet(); } }));
}

function heroTitle(title, sub, onSubClick) {
  return el('div', {},
    el('div', { class: 'row-title', style: 'font-size:21px;white-space:normal' }, title),
    sub ? el(onSubClick ? 'button' : 'div', { class: 'row-sub', type: onSubClick ? 'button' : null, onclick: onSubClick, style: 'white-space:normal' }, sub) : null);
}

function artistView(a) {
  return {
    title: a.name || 'Артист',
    render(body) {
      const hero = el('div', { class: 'hero' });
      body.append(hero);
      const fill = (full) => {
        const img = pickImage(full.images, 300);
        hero.replaceChildren(
          img ? el('img', { src: img, alt: '', style: 'border-radius:50%' })
            : el('div', { class: 'thumb-icon', html: icon('user'), style: 'width:180px;height:180px;border-radius:50%' }),
          heroTitle(full.name, (full.genres || []).slice(0, 3).join(', ')),
          playButtons(full.uri || 'spotify:artist:' + full.id));
      };
      fill(a);
      api.artist(a.id).then((full) => { if (full && hero.isConnected) fill(full); }).catch(() => {});
      body.append(el('div', { class: 'section-label' }, 'Альбомы и синглы'));
      pagedList(body, (o) => api.artistAlbums(a.id, o), (al) => al && row({
        img: pickImage(al.images, 64), iconName: 'disc', title: al.name,
        sub: [{ album: 'Альбом', single: 'Сингл', compilation: 'Сборник' }[al.album_type] || 'Альбом', (al.release_date || '').slice(0, 4)].filter(Boolean).join(' · '),
        onClick: () => pushView(albumView(al)),
      }), 'Альбомов не нашлось');
    },
  };
}

function albumView(al) {
  return {
    title: al.name,
    render(body) {
      const img = pickImage(al.images, 300);
      const sub = [itemArtists(al), (al.release_date || '').slice(0, 4)].filter(Boolean).join(' · ');
      body.append(el('div', { class: 'hero' },
        img ? el('img', { src: img, alt: '' }) : el('div', { class: 'thumb-icon', html: icon('disc'), style: 'width:180px;height:180px;border-radius:18px' }),
        heroTitle(al.name, sub, al.artists?.[0]?.id ? () => pushView(artistView(al.artists[0])) : null),
        playButtons(al.uri || 'spotify:album:' + al.id)));
      pagedList(body, (o) => api.albumTracks(al.id, o), (t, i) => {
        if (!t) return null;
        if (!t.album) t.album = al;
        return trackRow(t, async () => { if (await playOn({ context_uri: al.uri || 'spotify:album:' + al.id, offset: { position: i } })) closeSheet(); });
      }, 'Треков нет');
    },
  };
}

let meCache = null;
async function getMe() {
  if (!meCache) meCache = await api.me();
  return meCache;
}

function addToPlaylistView(track) {
  return {
    title: 'Добавить в плейлист',
    render(body) {
      if (!track) { body.append(note('Сейчас ничего не играет')); return; }
      body.append(el('div', { class: 'list' }, trackRow(track, null, false)));
      const input = el('input', { class: 'search-input', type: 'text', placeholder: 'Название плейлиста', maxlength: '100', enterkeyhint: 'done' });
      const create = el('button', { class: 'btn-primary', type: 'button' }, 'Создать');
      const form = el('div', { class: 'inline-form', hidden: true }, input, create);
      const newRow = row({
        iconName: 'plus', title: 'Новый плейлист', sub: 'Создать и сразу добавить трек',
        onClick: () => { newRow.hidden = true; form.hidden = false; input.focus(); },
      });
      body.append(el('div', { class: 'list' }, newRow), form, el('div', { class: 'section-label' }, 'Мои плейлисты'));

      const add = async (p) => {
        try {
          await api.addToPlaylist(p.id, [track.uri]);
          toast(`Добавлено в «${p.name}»`);
          closeSheet();
        } catch (e) { handleError(e, false); }
      };
      create.addEventListener('click', async () => {
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        create.disabled = true;
        try { await add(await api.createPlaylist(name)); }
        catch (e) { handleError(e, false); }
        finally { create.disabled = false; }
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') create.click(); });

      // Добавлять можно только в свои и совместные плейлисты
      getMe().catch(() => null).then((me) => {
        if (!body.isConnected) return;
        pagedList(body, (o) => api.playlists(o), (p) => {
          if (!p || !(p.collaborative || !me || p.owner?.id === me.id)) return null;
          const total = (p.items || p.tracks)?.total;
          return row({
            img: pickImage(p.images, 64), iconName: 'music', title: p.name,
            sub: total != null ? `${total} ${plural(total, 'трек', 'трека', 'треков')}` : null,
            onClick: () => add(p),
          });
        }, 'Своих плейлистов пока нет');
      });
    },
  };
}

function trackMenuView() {
  const item = ui.pb?.item;
  if (!item) return { title: 'Трек', render(body) { body.append(note('Сейчас ничего не играет')); } };
  return trackActionsView(item, true);
}

async function openContext() {
  const s = ui.pb, item = s?.item;
  if (!item) return;
  const ctx = s.context;
  if (ctx?.type === 'playlist') {
    try {
      const p = await api.playlist(ctx.uri.split(':').pop());
      openSheet(playlistView({ ...p, id: ctx.uri.split(':').pop(), uri: ctx.uri }));
    } catch (e) { handleError(e, false); }
  } else if (ctx?.type === 'artist' && item.artists?.[0]) {
    openSheet(artistView(item.artists[0]));
  } else if (ctx?.type === 'collection') {
    openSheet(likedView());
  } else if (item.album?.id) {
    openSheet(albumView(item.album));
  }
}

function bindSheetDrag() {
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

/* =====================================================================
   Установка как приложение (PWA)
   ===================================================================== */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $('#btnInstallLogin').hidden = false;
});
window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  $('#btnInstallLogin').hidden = true;
  toast('Aura установлена — ищи её среди приложений');
});
async function promptInstall() {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice.catch(() => {});
  deferredPrompt = null;
  $('#btnInstallLogin').hidden = true;
}
function isStandalone() { return matchMedia('(display-mode: standalone)').matches; }

/* =====================================================================
   Запуск
   ===================================================================== */
function startApp(a) {
  api = a;
  ui.pb = null;
  ui.trackUri = null;
  ui.coverUrl = null;
  ui.contextNames.clear();
  meCache = null;
  lyr.cache.clear();
  $('#login').hidden = true;
  $('#player').hidden = false;
  enterHub();
  updateMini();
  cancelAnimationFrame(ui.raf);
  progressLoop();
  poll();
  updateViz();
  updateWakeLock();
  if (settings.playInAura && !a.isDemo) loadLocalPlayer();
  setTimeout(runTogether, 1500);
  if (NATIVE) {
    try { window.auraHeadphones(JSON.parse(NATIVE.headphones())); } catch {}
    // Проверяем обновления не чаще раза в 6 часов
    if (!a.isDemo && Date.now() - store.get('updAt', 0) > 6 * 3600e3) {
      store.set('updAt', Date.now());
      setTimeout(() => checkUpdate(false), 4000);
    } else updateBanner();
  }
}

function showLogin(message) {
  api = null;
  stopLocalPlayer();
  updateBanner();
  clearTimeout(ui.timer);
  cancelAnimationFrame(ui.raf);
  closeSheet();
  leaveHub();
  $('#player').hidden = true;
  $('#login').hidden = false;
  $('#clientIdBox').hidden = !!CONFIG.clientId;
  $('#clientIdInput').value = store.get('clientId', '');
  ui.coverUrl = null;
  clearBackground();
  applyTheme(DEFAULT_THEME);
  document.title = 'Aura Player';
  updateViz();
  updateWakeLock();
  if (message) toast(message);
}

function logout() {
  Auth.logout();
  store.del('demo');
  showLogin();
}

function bindUI() {
  document.querySelectorAll('[data-icon]').forEach((n) => setIcon(n, n.dataset.icon));
  $('#redirectUri').textContent = REDIRECT_URI;

  $('#redirectCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(REDIRECT_URI); toast('Скопировано'); } catch { toast(REDIRECT_URI); }
  });
  $('#btnLogin').addEventListener('click', () => {
    if (!window.isSecureContext || !crypto.subtle) { toast('Открой Aura по адресу https:// (или http://127.0.0.1 на компьютере)'); return; }
    if (!CONFIG.clientId) {
      const id = $('#clientIdInput').value.trim();
      if (!/^[0-9a-f]{32}$/i.test(id)) { toast('Вставь Client ID — 32 символа из Spotify Dashboard'); $('#clientIdInput').focus(); return; }
      store.set('clientId', id);
    }
    store.del('demo');
    Auth.login();
  });
  $('#btnDemo').addEventListener('click', () => { store.set('demo', true); startApp(new DemoApi()); });
  $('#btnInstallLogin').addEventListener('click', promptInstall);

  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnNext').addEventListener('click', () => skip(1));
  $('#btnPrev').addEventListener('click', () => skip(-1));
  $('#btnShuffle').addEventListener('click', toggleShuffle);
  $('#btnRepeat').addEventListener('click', cycleRepeat);
  $('#btnLike').addEventListener('click', () => toggleLike(false));

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    ui.seeking = true;
    const dur = ui.pb?.item?.duration_ms || 0;
    seek.style.setProperty('--p', seek.value / 10 + '%');
    $('#tCur').textContent = fmtTime((seek.value / 1000) * dur);
  });
  seek.addEventListener('change', () => {
    const dur = ui.pb?.item?.duration_ms || 0;
    const ms = (seek.value / 1000) * dur;
    ui.seeking = false;
    command(() => api.seek(ms), (s) => { s.progress_ms = ms; });
  });

  $('#btnLibrary').addEventListener('click', () => (hubMode() ? collapsePlayer() : openSheet(homeView())));
  bindHub();
  $('#btnOpenLibrary').addEventListener('click', () => openSheet(libraryView()));
  $('#btnRetry').addEventListener('click', retryWake);
  $('#btnWake').addEventListener('click', () => { setOverlay(null); wakeAndPlay(); });
  $('#btnSearch').addEventListener('click', () => openSheet(searchView()));
  $('#btnQueue').addEventListener('click', () => openSheet(queueView()));
  $('#btnDevices').addEventListener('click', () => openDevices());
  $('#btnPickDevice').addEventListener('click', () => openDevices());
  $('#btnMenu').addEventListener('click', () => openSheet(settingsView()));

  $('#sheetClose').addEventListener('click', () => closeSheet());
  $('#sheetBack').addEventListener('click', popView);
  $('#sheetBackdrop').addEventListener('click', () => closeSheet());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheet.open) closeSheet();
    if (e.code === 'Space' && api && !sheet.open && e.target === document.body) { e.preventDefault(); togglePlay(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && api) poll();
    updateWakeLock();
    if (viz.mode === 'mic') updateViz(); // в фоне микрофон выключаем, при возврате — снова включаем
  });
  window.addEventListener('resize', updateMarquee);

  $('#btnLyrics').addEventListener('click', () => toggleLyrics());
  $('#btnAdd').addEventListener('click', () => openSheet(addToPlaylistView(ui.pb?.item)));
  $('#trackNameWrap').addEventListener('click', () => openSheet(trackMenuView()));
  $('#trackNameWrap').addEventListener('keydown', (e) => { if (e.key === 'Enter') openSheet(trackMenuView()); });
  $('#artistName').addEventListener('click', () => {
    const a = ui.pb?.item?.artists?.find((x) => x.id);
    if (a) openSheet(artistView(a));
  });
  $('#contextName').addEventListener('click', openContext);
  for (const ev of ['touchstart', 'wheel']) {
    $('#lyrics').addEventListener(ev, () => { lyr.userScrollAt = Date.now(); }, { passive: true });
  }
  WIDE_MQ.addEventListener('change', () => {
    updateMarquee();
    if (lyricsVisible()) { loadLyrics(); requestAnimationFrame(() => syncLyrics(true)); }
  });

  bindArtGestures();
  bindTilt();
  $('#seek').addEventListener('input', () => $('#wave').style.setProperty('--p', $('#seek').value / 10 + '%'));
  bindPlayerSwipes();
  bindSheetDrag();
}

// Вход начат в приложении, а Spotify вернул нас в обычный браузер — отдаём код приложению
function handOffToApp() {
  const link = 'aura://auth' + location.search;
  document.body.append(el('div', { class: 'handoff' },
    el('div', { class: 'login-inner' },
      el('h2', {}, 'Почти готово'),
      el('p', { class: 'lead' }, 'Возвращаемся в приложение Aura…'),
      el('a', { class: 'btn-primary', href: link }, 'Открыть Aura'))));
  location.href = link;
}

async function boot() {
  bindUI();
  document.body.dataset.theme = settings.theme;
  document.body.dataset.glass = settings.glass;
  document.body.classList.toggle('canvas', !!settings.canvas);
  if (!NATIVE && new URLSearchParams(location.search).get('state')?.startsWith('app-')) { handOffToApp(); return; }
  catchTogether();
  if (NATIVE) {
    NATIVE.setClientId(Auth.clientId());
    // Первая версия приложения хранила вход в странице — переносим
    try {
      const old = localStorage.getItem('aura.token');
      if (old && !NATIVE.getToken()) NATIVE.saveToken(old);
      localStorage.removeItem('aura.token');
    } catch {}
  }
  try {
    if (await Auth.handleRedirect()) { startApp(new SpotifyApi()); return; }
  } catch (e) {
    showLogin(e.message);
    return;
  }
  const token = store.get('token');
  if (store.get('demo')) startApp(new DemoApi());
  else if (token && token.v !== CONFIG.scopesVersion) showLogin('Aura обновилась! Войди ещё раз, чтобы включить статистику и плейлисты');
  else if (token) startApp(new SpotifyApi());
  else showLogin();
}

if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

boot();

// Сообщаем фоновому плееру приложения выбранные «плавные переходы»
try { if (typeof NATIVE !== 'undefined' && NATIVE?.setCrossfade) NATIVE.setCrossfade(settings.crossfade || 0); } catch {}
