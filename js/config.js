const hasWin = typeof window !== 'undefined';
const hasLoc = typeof location !== 'undefined';

/* ---------- Настройки ---------- */
export const CONFIG = {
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

export const REDIRECT_URI = hasLoc ? location.origin + location.pathname.replace(/index\.html$/, '') : '';
export const API = 'https://api.spotify.com/v1';
// Мост к Android-приложению Aura (есть только внутри него)
export const NATIVE = hasWin ? (window.AuraNative || null) : null;
export const ENGINE = !!NATIVE?.engineStart;
export const APK_URL = 'https://github.com/SAFA-254/aura-player/releases/latest/download/Aura.apk';
export const DEFAULT_THEME = { bg1: '#2a1f3d', bg2: '#120e18', accent: '#c9a7ff', onAccent: '#120e18', meta: '#16121c' };

export const WIDE_MQ = typeof matchMedia === 'function'
  ? matchMedia('(min-width: 900px) and (orientation: landscape)')
  : { matches: false, addEventListener() {} };
export const DESK_MQ = typeof matchMedia === 'function'
  ? matchMedia('(min-width: 1100px)')
  : { matches: false, addEventListener() {} };

export const store = {
  get(key, fallback = null) {
    // В Android-приложении вход хранится в самом приложении — им пользуются виджет и будильник
    if (NATIVE && key === 'token') {
      try { const v = NATIVE.getToken(); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
    }
    if (typeof localStorage === 'undefined') return fallback;
    try {
      const v = localStorage.getItem('aura.' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    if (NATIVE && key === 'token') return NATIVE.saveToken(JSON.stringify(value));
    if (typeof localStorage === 'undefined') return;
    try { localStorage.setItem('aura.' + key, JSON.stringify(value)); } catch {}
  },
  del(key) {
    if (NATIVE && key === 'token') return NATIVE.saveToken('');
    if (typeof localStorage === 'undefined') return;
    try { localStorage.removeItem('aura.' + key); } catch {}
  },
};
