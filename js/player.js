import { CONFIG, NATIVE, WIDE_MQ } from './config.js';
import { $, sleep, fmtTime, pickImage, itemImages, itemArtists, setIcon, toast } from './utils.js';
import { Auth } from './auth.js';
import {
  app, settings, ui, smart, waker, party, hooks,
  currentPos, snapPos, smartActive, hubMode, isDesk,
} from './state.js';
import { loadCover, pushWidget } from './theme.js';
import { wakeAndPlay } from './local-player.js';
import { updateDeviceChip } from './native.js';
import { lyricsTrackChanged, syncLyrics, karaokeTick } from './lyrics.js';
import { rememberPlay, startSmartFromPlayer } from './smart.js';
import { closeSheet, updateMini, updateDeskBar, renderRPanel } from './navigation.js';
import { openDevices } from './views/browse.js';
import { updateParty } from './views/party.js';

/* =====================================================================
   Плеер: состояние, опрос и отрисовка
   ===================================================================== */
export async function poll() {
  clearTimeout(ui.timer);
  if (!app.api || document.hidden) return;
  const seq = ui.seq;
  try {
    const s = await app.api.playerState();
    if (app.api && seq === ui.seq) render(s, true);
  } catch (e) {
    handleError(e, true);
  } finally {
    if (app.api) schedulePoll();
  }
}

export function schedulePoll(ms) {
  clearTimeout(ui.timer);
  if (!app.api) return;
  let delay = ms ?? CONFIG.pollMs;
  const pb = ui.pb;
  if (ms == null && pb?.is_playing && pb.item) {
    const left = pb.item.duration_ms - currentPos();
    if (left < delay) delay = Math.max(400, left + 350);
  }
  if (app.api.backoffUntil > Date.now()) delay = Math.max(delay, app.api.backoffUntil - Date.now());
  ui.timer = setTimeout(poll, delay);
}

export function render(s, fresh) {
  if (fresh) { ui.pb = s; ui.at = Date.now(); }
  // Устройство есть, а трека нет дольше 5 секунд — скорее всего, Spotify уснул
  const stalled = !!s && !s.item && s.currently_playing_type !== 'ad';
  if (!stalled) ui.stalledSince = 0;
  else if (!ui.stalledSince) ui.stalledSince = Date.now();
  // В приложении не ждём 5 секунд: Spotify уснул — сразу будим (один раз за запуск)
  if (stalled && NATIVE && settings.autoWake && !ui.autoWoke && !waker.busy && !app.api.isDemo) wakeAndPlay();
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

export function setOverlay(kind, s) {
  $('#noDevice').hidden = !kind;
  if (!kind) return;
  // В приложении сами поднимаем Spotify, если нигде ничего не играет (один раз за запуск)
  if (NATIVE && settings.autoWake && !ui.autoWoke && !waker.busy && !app.api?.isDemo) {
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

/* ---------- Большой экран: волна, 3D-обложка, огромное название ---------- */
// Рисунок волны свой у каждого трека (из его адреса), чтобы выглядело живо, но не случайно
export function buildWave(uri) {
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

export function bindTilt() {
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

export function onTrackChange(item) {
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
    app.api.isSaved(uri).then((r) => { if (ui.trackUri === uri) setLiked(!!(r && r[0]), false); }).catch(() => {});
  }
  loadCover(pickImage(itemImages(item), 600));
  lyricsTrackChanged(item);
}

export function updateMarquee() {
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

export function updateContext(s) {
  const ctx = s.context, item = s.item;
  let type = 'Сейчас играет', name = item?.album?.name || item?.show?.name || '';
  if (ctx?.type === 'playlist') {
    type = 'Плейлист';
    const id = ctx.uri.split(':').pop();
    if (!ui.contextNames.has(ctx.uri)) {
      ui.contextNames.set(ctx.uri, '');
      app.api.playlist(id)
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

export function setLiked(v, animate) {
  ui.liked = v;
  updateDeskBar();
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

export function updateProgress(force) {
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

let clockMin = -1;
export function updateClock() {
  if (!WIDE_MQ.matches) return;
  const d = new Date();
  if (d.getMinutes() === clockMin) return;
  clockMin = d.getMinutes();
  $('#clock').textContent = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

export function progressLoop() {
  updateProgress(false);
  syncLyrics();
  karaokeTick();
  if (party.on) updateParty();
  updateClock();
  ui.raf = requestAnimationFrame(progressLoop);
}

/* ---------- Команды ---------- */
export async function command(fn, optimistic) {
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
export async function ensureStarted(opts, deviceId) {
  const seq = ui.seq;
  await sleep(2000);
  if (!app.api || seq !== ui.seq) return;
  const s = await app.api.playerState().catch(() => null);
  if (!app.api || seq !== ui.seq || (s?.item && s.is_playing)) return;
  const id = deviceId || s?.device?.id;
  try { await app.api.play(opts, id); } catch {}
  schedulePoll(800);
}

export async function setShuffleQuiet(on) {
  if (!ui.pb || ui.pb.shuffle_state === on) return;
  try { await app.api.shuffle(on); ui.pb.shuffle_state = on; } catch {}
}

// Включить что-то: если активного устройства нет — выбираем телефон или первое доступное.
// shuffle: true/false — включить/выключить перемешивание (как кнопки «Вперемешку»/«Слушать»).
// Ставим его до старта (тогда Spotify сам начнёт со случайного трека) и подтверждаем после:
// если до старта активного устройства не было, первая попытка не сработает.
export async function playOn(opts = {}, shuffle = null) {
  smart.on = false; // включили что-то другое — умный режим выключается (кнопка микса включит его снова)
  if (shuffle != null) await setShuffleQuiet(shuffle);
  const ok = await startPlayback(opts);
  if (ok && shuffle != null) {
    try { await app.api.shuffle(shuffle); if (ui.pb) ui.pb.shuffle_state = shuffle; } catch {}
  }
  return ok;
}

export async function startPlayback(opts) {
  ui.seq++;
  try {
    let deviceId = null;
    try {
      await app.api.play(opts);
    } catch (e) {
      if (e.status !== 404) throw e;
      const devs = await app.api.devices();
      const target = devs.find((d) => d.is_active) || devs.find((d) => d.type === 'Smartphone') || devs[0];
      if (!target && (NATIVE || settings.playInAura)) return await wakeAndPlay(opts);
      if (!target) {
        openDevices('Spotify сейчас нигде не открыт. Запусти приложение Spotify на телефоне и попробуй снова.');
        return false;
      }
      deviceId = target.id;
      await app.api.play(opts, deviceId);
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

export function handleError(e, fromPoll) {
  console.warn(e);
  if (!app.api) return;
  if (!app.api.isDemo && (e.status === 401 || e.code === 'invalid_grant')) {
    Auth.logout();
    hooks.showLogin('Сессия закончилась, войди ещё раз');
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

export function togglePlay() {
  const pb = ui.pb;
  if (!pb) { playOn({}); return; }
  // Устройство есть, а трека нет — Spotify уснул, команды до него не доходят: будим
  if ((NATIVE || settings.playInAura) && !pb.item && pb.currently_playing_type !== 'ad') { wakeAndPlay(); return; }
  const playing = pb.is_playing;
  command(() => (playing ? app.api.pause() : app.api.play()), (s) => { s.is_playing = !playing; });
}

export function skip(dir) {
  const art = $('#art');
  art.classList.remove('swipe-l', 'swipe-r');
  void art.offsetWidth;
  art.classList.add(dir > 0 ? 'swipe-l' : 'swipe-r');
  command(() => (dir > 0 ? app.api.next() : app.api.prev()));
}

export function toggleShuffle() {
  const s = ui.pb;
  // Умное → выкл: дальше микс доигрывает по порядку, пометки «✦» убираем
  if (smartActive()) {
    smart.on = false;
    smart.all = new Set();
    smart.recs = new Map();
    command(() => app.api.shuffle(false), (st) => { st.shuffle_state = false; });
    toast('Перемешивание выключено');
    return;
  }
  // Перемешивание → умное
  if (s?.shuffle_state) { startSmartFromPlayer(); return; }
  command(() => app.api.shuffle(true), (st) => { st.shuffle_state = true; });
  toast('Перемешивание включено · нажми ещё раз для умного ✦');
}

export function cycleRepeat() {
  const order = ['off', 'context', 'track'];
  const next = order[(order.indexOf(ui.pb?.repeat_state || 'off') + 1) % 3];
  command(() => app.api.repeat(next), (s) => { s.repeat_state = next; });
  toast({ off: 'Повтор выключен', context: 'Повтор всего', track: 'Повтор трека' }[next]);
}

export async function toggleLike(forceOn) {
  const uri = ui.trackUri;
  if (!uri) return;
  const want = forceOn ? true : !ui.liked;
  if (want === ui.liked) { setLiked(want, true); return; }
  setLiked(want, true);
  try {
    await (want ? app.api.save(uri) : app.api.unsave(uri));
    toast(want ? 'Добавлено в любимые' : 'Убрано из любимых');
  } catch (e) {
    if (ui.trackUri === uri) setLiked(!want, false);
    handleError(e, false);
  }
}

export async function playContext(uri, shuffle) {
  if (await playOn({ context_uri: uri }, shuffle)) closeSheet();
}
