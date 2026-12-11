import { store } from './config.js';
import { sleep, toast, plural, shuffled, inBatches, sameName, jsonp, todayKey, pickImage, itemImages, itemArtists } from './utils.js';
import { app, ui, smart } from './state.js';
import { playOn, handleError, render } from './player.js';
import { closeSheet } from './navigation.js';

/* ---------- Умное перемешивание ----------
   Своё подобие Smart Shuffle: Spotify не даёт сторонним приложениям рекомендации,
   поэтому «новое» берём у артистов, которых ты слушаешь, — их популярные треки и свежие
   релизы, которых нет в твоих любимых. Смешиваем: три твоих трека, потом один новый. */

// Популярные треки и свежий релиз артиста
export async function artistNewTracks(a) {
  let top = [];
  try { top = (await app.api.artistTopTracks(a.id))?.tracks || []; } catch {}
  if (!top.length && a.name) {
    try { top = ((await app.api.searchTracks(`artist:"${a.name}"`))?.tracks?.items || []).filter((t) => t.artists?.some((x) => sameName(x.name, a.name))); } catch {}
  }
  let fresh = [];
  try {
    const albums = ((await app.api.artistAlbums(a.id, 0))?.items || []).filter(Boolean)
      .sort((x, y) => (y.release_date || '').localeCompare(x.release_date || ''));
    if (albums[0]) {
      const tr = (await app.api.albumTracks(albums[0].id, 0))?.items || [];
      fresh = tr.slice(0, 3).map((t) => ({ ...t, album: t.album || albums[0] }));
    }
  } catch {}
  return [...shuffled(top).slice(0, 4), ...fresh].map((t) => ({ t, why: 'Новое от ' + a.name }));
}

export async function similarArtistNames(name) {
  const s = await jsonp('https://api.deezer.com/search/artist?limit=1&q=' + encodeURIComponent(name));
  const id = s?.data?.[0]?.id;
  if (!id) return [];
  const r = await jsonp(`https://api.deezer.com/artist/${id}/related?limit=15`);
  return (r?.data || []).map((x) => x.name).filter(Boolean);
}

// Треки похожих артистов, которых у тебя ещё нет
export async function similarTracks(seed, known) {
  const names = shuffled((await similarArtistNames(seed.name)).filter((n) => !known.has(n.toLowerCase()))).slice(0, 3);
  const out = [];
  for (const n of names) {
    try {
      const items = ((await app.api.searchTracks(`artist:"${n}"`))?.tracks?.items || []).filter((t) => t.artists?.some((x) => sameName(x.name, n)));
      shuffled(items.slice(0, 6)).slice(0, 2).forEach((t) => out.push({ t, why: 'Похоже на ' + seed.name }));
    } catch {}
  }
  return out;
}

// Треки тех же жанров у других исполнителей (если Spotify отдаёт жанры)
export async function genreTracks(genre, known) {
  const r = await app.api.searchTracks(`genre:"${genre}"`, Math.floor(Math.random() * 40));
  return (r?.tracks?.items || [])
    .filter((t) => !t.artists?.some((x) => known.has((x.name || '').toLowerCase())))
    .slice(0, 5).map((t) => ({ t, why: 'В стиле: ' + genre }));
}

export async function notSaved(list) {
  const out = [];
  for (let i = 0; i < list.length; i += 20) {
    const part = list.slice(i, i + 20);
    try {
      const r = await app.api.isSaved(part.map((x) => x.t.uri).join(','));
      part.forEach((x, k) => { if (!r?.[k]) out.push(x); });
    } catch { out.push(...part); }
  }
  return out;
}

/** Собирает микс: два твоих трека — один новый. Возвращает список треков (до size). */
export async function buildSmartMix(base, size) {
  toast('✦ Подбираю новые и похожие треки…');
  const own = new Set(base.map((t) => t.uri));
  // Артисты: кого больше всего в твоих треках + твой топ за месяц
  const count = new Map();
  for (const t of base) {
    for (const a of t.artists || []) if (a?.id) count.set(a.id, { a, n: (count.get(a.id)?.n || 0) + 1 });
  }
  const fromBase = [...count.values()].sort((x, y) => y.n - x.n).slice(0, 8).map((x) => x.a);
  let top = [];
  try { top = (await app.api.topItems('artists', 'short_term'))?.items || []; } catch {}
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
export async function smartShuffle(base) {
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
export async function likedPool(limit = 300) {
  const out = [];
  for (let offset = 0; offset < limit; offset += 50) {
    const r = await app.api.likedTracks(offset);
    out.push(...(r?.items || []).map((it) => it?.track).filter((t) => t?.uri && !t.uri.startsWith('spotify:local:')));
    if (!r?.next) break;
  }
  return out;
}

// Умное перемешивание из того, что играет сейчас: любимые, плейлист, альбом или артист
export async function startSmartFromPlayer() {
  const ctx = ui.pb?.context;
  let base = [];
  toast('✦ Подбираю новые и похожие треки…');
  try {
    if (ctx?.type === 'playlist') {
      const id = ctx.uri.split(':').pop();
      for (let o = 0; o < 300; o += 50) {
        const r = await app.api.playlistItems(id, o).catch(() => null);
        base.push(...(r?.items || []).map((it) => it?.item || it?.track));
        if (!r?.next) break;
      }
    } else if (ctx?.type === 'album') {
      const al = ui.pb.item?.album;
      base = ((await app.api.albumTracks(ctx.uri.split(':').pop(), 0))?.items || []).map((t) => ({ ...t, album: t.album || al }));
    } else if (ctx?.type === 'artist') {
      base = (await app.api.artistTopTracks(ctx.uri.split(':').pop()))?.tracks || [];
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
  try { await app.api.shuffle(true); if (ui.pb) ui.pb.shuffle_state = true; } catch {}
  let added = 0;
  for (const t of list) {
    try { await app.api.addToQueue(t.uri); added++; } catch (e) { if (e.status === 429) await sleep(1500); }
    await sleep(120);
  }
  const n = [...smart.recs.keys()].filter((u) => list.some((t) => t.uri === u)).length;
  toast(added ? `✦ Умное перемешивание: в очереди ${added} ${plural(added, 'трек', 'трека', 'треков')}, из них ${n} ${plural(n, 'новый', 'новых', 'новых')}` : 'Не удалось добавить треки в очередь');
}

// «Похожие»: трек + его артист + похожие артисты — сразу играть, начиная с этого трека
export async function smartFromTrack(t) {
  toast('✦ Собираю похожие треки…');
  let base = [t];
  const a = t.artists?.[0];
  if (a?.id) { try { base.push(...((await app.api.artistTopTracks(a.id))?.tracks || [])); } catch {} }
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
export async function saveSmartMix() {
  const list = smart.list || [];
  if (!list.length) { toast('Сначала включи умное перемешивание'); return; }
  try {
    const d = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    const p = await app.api.createPlaylist(smart.mixName || '✦ Умный микс · ' + d);
    const uris = list.map((t) => t.uri);
    for (let i = 0; i < uris.length; i += 100) await app.api.addToPlaylist(p.id, uris.slice(i, i + 100));
    toast(`Сохранено: «${p.name}», ${uris.length} ${plural(uris.length, 'трек', 'трека', 'треков')}`);
  } catch (e) { handleError(e, false); }
}

/* ---------- Микс, который можно сохранить (умный, «Aura дня», настроение) ---------- */
export function setMix(name, list) { smart.mixName = name; smart.list = list; }

export async function playMix(name, list) {
  if (!list.length) return false;
  const ok = await playOn({ uris: list.map((t) => t.uri) }, false);
  if (ok) { setMix(name, list); closeSheet(); }
  return ok;
}

/* ---------- «Aura дня»: каждый день новый микс, половина любимого, половина нового ---------- */
export async function playDaily() {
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
export const MOODS = [
  { id: 'evening', name: 'Вечер', emoji: '🌙', sub: 'Спокойное, до 95 BPM', min: 40, max: 95, colors: ['#3a2a6b', '#0f1a3d'] },
  { id: 'focus', name: 'Фокус', emoji: '🎧', sub: 'Ровный темп, 95–112', min: 95, max: 112, colors: ['#11524a', '#0b2530'] },
  { id: 'road', name: 'Для дороги', emoji: '🚗', sub: 'Драйв, 112–128', min: 112, max: 128, colors: ['#a24a17', '#3d1508'] },
  { id: 'gym', name: 'Спортзал', emoji: '🔥', sub: 'Энергия, от 128', min: 128, max: 220, colors: ['#9b1236', '#2b0614'] },
];

export async function trackBpm(t, cache) {
  if (t.uri in cache) return cache[t.uri];
  const isrc = t.external_ids?.isrc;
  let bpm = 0;
  if (isrc) {
    try { bpm = Math.round((await jsonp('https://api.deezer.com/track/isrc:' + encodeURIComponent(isrc), 6000))?.bpm || 0); } catch {}
  }
  cache[t.uri] = bpm;
  return bpm;
}

export async function playMood(mood) {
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
export function rememberPlay(item) {
  if (!item?.uri || app.api?.isDemo) return;
  const h = store.get('history', []);
  if (h.length && h[h.length - 1].u === item.uri) return;
  h.push({ u: item.uri, n: item.name, a: itemArtists(item), i: pickImage(itemImages(item), 300), t: Date.now() });
  store.set('history', h.slice(-3000));
}

export function timeMachine() {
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
