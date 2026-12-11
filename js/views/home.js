import { el, icon, pickImage, itemImages, itemArtists, greeting } from '../utils.js';
import { app, home } from '../state.js';
import { loader, note, card, shelf } from '../ui-kit.js';
import { playContext, handleError } from '../player.js';
import { MOODS, playDaily, playMood, playMix, timeMachine } from '../smart.js';
import { openWrapped } from './wrapped.js';
import { pushView, refreshView } from '../navigation.js';
import { libraryView, playlistView, likedView, searchView, statsView, artistView, albumView } from './browse.js';

/* ---------- Главная: как в Spotify, из твоей истории ----------
   Свои «радио» и автоматические миксы Spotify сторонним приложениям не отдаёт,
   поэтому всё собираем из недавно прослушанного, топа артистов и твоих плейлистов. */

// Что слушали недавно: плейлисты, альбомы, артисты — без повторов, с названием и обложкой
export async function recentContexts() {
  const r = await app.api.recentlyPlayed().catch(() => null);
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
        const p = await app.api.playlist(id);
        if (!p?.name) return null;
        const pl = { ...p, id, uri: c.key };
        return { ...c, title: p.name, sub: 'Плейлист' + (p.owner?.display_name ? ' · ' + p.owner.display_name : ''), img: pickImage(p.images, 300), open: () => pushView(playlistView(pl)) };
      }
      if (c.kind === 'artist') {
        const a = await app.api.artist(c.key.split(':').pop());
        if (!a?.name) return null;
        return { ...c, title: a.name, sub: 'Артист', img: pickImage(a.images, 300), round: true, open: () => pushView(artistView(a)) };
      }
      return null; // «Любимые треки» и так первая плитка
    } catch { return null; }
  }));
  return full.filter(Boolean);
}

export async function loadHome(force) {
  if (!force && home.data && Date.now() - home.at < 5 * 60e3) return home.data;
  const [recent, artists, lists, classics] = await Promise.all([
    recentContexts(),
    app.api.topItems('artists', 'short_term').then((r) => r?.items || []).catch(() => []),
    app.api.playlists(0).then((r) => (r?.items || []).filter(Boolean)).catch(() => []),
    app.api.topItems('tracks', 'long_term').then((r) => (r?.items || []).slice(0, 15)).catch(() => []),
  ]);
  home.data = { recent, artists, lists, classics };
  home.at = Date.now();
  return home.data;
}

export function homeView() {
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
