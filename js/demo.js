import { sleep, itemArtists } from './utils.js';

/* =====================================================================
   Демо-режим: те же методы, но без Spotify (чтобы посмотреть дизайн)
   ===================================================================== */
export function demoCover(title, artist, [c1, c2], style) {
  if (typeof document === 'undefined') return '';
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

export class DemoApi {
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
