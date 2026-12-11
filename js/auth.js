import { CONFIG, REDIRECT_URI, NATIVE, store } from './config.js';
import { fetchT } from './utils.js';

/* =====================================================================
   Вход через Spotify (Authorization Code + PKCE, без сервера)
   ===================================================================== */
export function randomString(len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return base64url(bytes).slice(0, len);
}

export function base64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function tokenRequest(params) {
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
export function saveToken(d, v, prevScope) {
  // scope — какие разрешения дал вход (нужно знать, есть ли «streaming» для плеера Aura)
  const t = { access_token: d.access_token, refresh_token: d.refresh_token, expires_at: Date.now() + d.expires_in * 1000, v, scope: d.scope || prevScope };
  store.set('token', t);
  return t;
}

export const Auth = {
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
