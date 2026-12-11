import { API } from './config.js';
import { fetchT, sleep } from './utils.js';
import { Auth } from './auth.js';
import { localLog } from './state.js';

/* =====================================================================
   Spotify Web API
   ===================================================================== */
export class ApiError extends Error {
  constructor(status, message, reason) {
    super(message);
    this.status = status;
    this.reason = reason;
  }
}

export class SpotifyApi {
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
