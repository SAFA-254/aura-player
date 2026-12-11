import { NATIVE } from '../config.js';
import { el, icon, setIcon, pickImage, itemImages, itemArtists, plural, toast, timeAgo, cleanDeviceName } from '../utils.js';
import { app, settings, ui, smart, local, sheet, hp, getMe } from '../state.js';
import {
  row, trackRow, loader, note, pagedList, chipGroup, needRelogin, playButtons, heroTitle,
} from '../ui-kit.js';
import { playOn, handleError, schedulePoll, setLiked } from '../player.js';
import { toggleLyrics } from '../lyrics.js';
import { likedPool, smartFromTrack, saveSmartMix } from '../smart.js';
import { sonyCard, budsCard } from '../native.js';
import { shareLink, shareCard, shareVideo, shareTogether } from '../share.js';
import { openSheet, pushView, closeSheet } from '../navigation.js';
import { tracklistView, bindTrackGestures } from './tracklist.js';
import { openParty } from './party.js';
import { openWrapped } from './wrapped.js';

export function libraryView() {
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
      pagedList(body, (o) => app.api.playlists(o), (p) => {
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

export function playlistView(p) {
  const id = p.id || p.uri?.split(':').pop();
  return tracklistView({
    title: p.name, sub: p.owner?.display_name || '', img: pickImage(p.images, 300),
    contextUri: p.uri || 'spotify:playlist:' + id,
    fetch: (o) => app.api.playlistItems(id, o),
    pick: (it) => ({ t: it?.item || it?.track, added: it?.added_at }),
    shareUrl: 'https://open.spotify.com/playlist/' + id,
  });
}

export function likedView() {
  // Любимые играем как коллекцию целиком (как в Spotify): нажатый трек играет именно он
  return tracklistView({
    title: 'Любимые треки', sub: 'Твоя медиатека', icon: 'heartFill',
    context: async () => (app.api.isDemo ? 'spotify:collection' : `spotify:user:${(await getMe()).id}:collection`),
    fetch: (o) => app.api.likedTracks(o),
    pick: (it) => ({ t: it?.track, added: it?.added_at }),
    smart: () => likedPool(),
  });
}

export function searchView() {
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
          const r = await app.api.search(q);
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
export function queueView() {
  return {
    title: 'Очередь',
    render(body) {
      body.append(loader());
      app.api.queue().then((q) => {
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

export function devicesView(message) {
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
          const devs = await app.api.devices();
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
                try { await app.api.transfer(d.id, true); toast('Играет на «' + d.name + '»'); closeSheet(); }
                catch (e) { handleError(e, false); }
                finally { schedulePoll(800); }
              },
            }));
          });
          const active = devs.find((d) => d.is_active && d.supports_volume);
          if (active) {
            const range = el('input', { type: 'range', min: '0', max: '100', value: String(active.volume_percent ?? 50), 'aria-label': 'Громкость' });
            range.addEventListener('change', () => app.api.volume(Number(range.value)).catch((e) => handleError(e, false)));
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

export function openDevices(message) {
  if (sheet.open) pushView(devicesView(message));
  else openSheet(devicesView(message));
}

/* =====================================================================
   Статистика
   ===================================================================== */
export function statsView() {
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
            const r = await app.api.recentlyPlayed();
            rows = (r?.items || []).filter((x) => x?.track).map((x) => trackRow(x.track,
              async () => { if (await playOn({ uris: [x.track.uri] })) closeSheet(); },
              true, `${itemArtists(x.track)} · ${timeAgo(x.played_at)}`));
          } else if (tab === 'tracks') {
            const items = ((await app.api.topItems('tracks', range))?.items || []).filter(Boolean);
            const uris = items.map((t) => t.uri);
            rows = items.map((t, i) => ranked(i, trackRow(t, async () => { if (await playOn({ uris: uris.slice(i, i + 50) })) closeSheet(); })));
          } else {
            const items = ((await app.api.topItems('artists', range))?.items || []).filter(Boolean);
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
   Артисты, альбомы, плейлисты, меню трека
   ===================================================================== */
export function artistView(a) {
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
      app.api.artist(a.id).then((full) => { if (full && hero.isConnected) fill(full); }).catch(() => {});
      body.append(el('div', { class: 'section-label' }, 'Альбомы и синглы'));
      pagedList(body, (o) => app.api.artistAlbums(a.id, o), (al) => al && row({
        img: pickImage(al.images, 64), iconName: 'disc', title: al.name,
        sub: [{ album: 'Альбом', single: 'Сингл', compilation: 'Сборник' }[al.album_type] || 'Альбом', (al.release_date || '').slice(0, 4)].filter(Boolean).join(' · '),
        onClick: () => pushView(albumView(al)),
      }), 'Альбомов не нашлось');
    },
  };
}

export function albumView(al) {
  return {
    title: al.name,
    render(body) {
      const img = pickImage(al.images, 300);
      const sub = [itemArtists(al), (al.release_date || '').slice(0, 4)].filter(Boolean).join(' · ');
      body.append(el('div', { class: 'hero' },
        img ? el('img', { src: img, alt: '' }) : el('div', { class: 'thumb-icon', html: icon('disc'), style: 'width:180px;height:180px;border-radius:18px' }),
        heroTitle(al.name, sub, al.artists?.[0]?.id ? () => pushView(artistView(al.artists[0])) : null),
        playButtons(al.uri || 'spotify:album:' + al.id)));
      pagedList(body, (o) => app.api.albumTracks(al.id, o), (t, i) => {
        if (!t) return null;
        if (!t.album) t.album = al;
        return trackRow(t, async () => { if (await playOn({ context_uri: al.uri || 'spotify:album:' + al.id, offset: { position: i } })) closeSheet(); });
      }, 'Треков нет');
    },
  };
}

export function addToPlaylistView(track) {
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
          await app.api.addToPlaylist(p.id, [track.uri]);
          toast(`Добавлено в «${p.name}»`);
          closeSheet();
        } catch (e) { handleError(e, false); }
      };
      create.addEventListener('click', async () => {
        const name = input.value.trim();
        if (!name) { input.focus(); return; }
        create.disabled = true;
        try { await add(await app.api.createPlaylist(name)); }
        catch (e) { handleError(e, false); }
        finally { create.disabled = false; }
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') create.click(); });

      // Добавлять можно только в свои и совместные плейлисты
      getMe().catch(() => null).then((me) => {
        if (!body.isConnected) return;
        pagedList(body, (o) => app.api.playlists(o), (p) => {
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

// Меню любого трека (долгое нажатие)
export function trackActionsView(t, current = false) {
  return {
    title: 'Трек',
    render(body) {
      const img = pickImage(itemImages(t), 300);
      body.append(el('div', { class: 'hero' }, img ? el('img', { src: img, alt: '' }) : null, heroTitle(t.name, itemArtists(t))));
      const act = (iconName, title, onClick) => row({ iconName, title, onClick });
      const likeRow = act('heart', 'Добавить в любимые', async () => {
        closeSheet();
        try {
          const [saved] = (await app.api.isSaved(t.uri)) || [];
          await (saved ? app.api.unsave(t.uri) : app.api.save(t.uri));
          toast(saved ? 'Убрано из любимых' : 'Добавлено в любимые');
          if (t.uri === ui.trackUri) setLiked(!saved, true);
        } catch (e) { handleError(e, false); }
      });
      app.api.isSaved(t.uri).then((r) => {
        if (r?.[0] && likeRow.isConnected) { likeRow.querySelector('.row-title').textContent = 'Убрать из любимых'; setIcon(likeRow.querySelector('.thumb-icon'), 'heartFill'); }
      }).catch(() => {});
      const id = t.uri?.split(':').pop();
      body.append(el('div', { class: 'list' },
        current ? act('lyrics', 'Текст песни', () => { closeSheet(); toggleLyrics(true); }) : null,
        act('sparkle', '✦ Похожие — умный микс от этого трека', () => { closeSheet(); smartFromTrack(t); }),
        !current ? act('addQueue', 'Добавить в очередь', async () => { closeSheet(); try { await app.api.addToQueue(t.uri); toast('Добавлено в очередь'); } catch (e) { handleError(e, false); } }) : null,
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

export function trackMenuView() {
  const item = ui.pb?.item;
  if (!item) return { title: 'Трек', render(body) { body.append(note('Сейчас ничего не играет')); } };
  return trackActionsView(item, true);
}

export async function openContext() {
  const s = ui.pb, item = s?.item;
  if (!item) return;
  const ctx = s.context;
  if (ctx?.type === 'playlist') {
    try {
      const p = await app.api.playlist(ctx.uri.split(':').pop());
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
