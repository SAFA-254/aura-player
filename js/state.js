import { NATIVE, store, WIDE_MQ, DESK_MQ } from './config.js';
import { $, clamp } from './utils.js';

export const app = {
  api: null,
  meCache: null,
};

export const hooks = {};

export const settings = Object.assign(
  {
    crossfade: 0,
    canvas: false,
    glass: 'clear',
    theme: 'aura',
    viz: 'auto',
    wakeLock: false,
    autoWake: true,
    playInAura: !!NATIVE?.engineStart,
  },
  store.get('settings', {}),
);

export function saveSettings() {
  store.set('settings', settings);
}

export const ui = {
  pb: null,          // последнее состояние плеера
  at: 0,             // когда оно получено (для плавного прогресса)
  trackUri: null,
  coverUrl: null,
  liked: false,
  seeking: false,
  deskSeeking: false,
  seq: 0,            // растёт при каждой команде — устаревшие ответы опроса отбрасываем
  timer: null,
  raf: 0,
  lastSec: -1,
  lastV: -1,
  lastErrorAt: 0,
  stalledSince: 0,
  autoWoke: false,
  contextNames: new Map(),
};

export const smart = { recs: new Map(), all: new Set(), on: false, list: null, mixName: '' }; // recs: uri → откуда взялся трек
export const lyr = { uri: null, data: null, lines: null, idx: -1, loading: null, userScrollAt: 0, cache: new Map() };
export const local = { player: null, deviceId: null, status: 'off', error: '', playing: false, waiters: [], render: null };
export const waker = { busy: false, waiters: [] };
export const nav = { stack: [], tab: 'home', ignorePop: false };
export const sheet = { stack: [], open: false, hideTimer: 0 };
export const hp = { cur: null, lowWarned: false };
export const sony = { state: null, before: null, busy: false, render: null };
export const headset = { extra: null, busy: false };
export const buds = { render: null };
export const upd = { info: null, pct: null, manual: false, hidden: false, render: null };
export const party = { on: false, idx: -2 };
export const home = { data: null, at: 0 };
export const desk = { queueAt: 0, queueFor: null, queue: null, volTimer: 0 };
export const viz = { mode: 'off', raf: 0, analyser: null, stream: null, actx: null, data: null, level: 0, accent: '#fff', accentAt: 0, starting: false, lastFrame: 0, beat: 0 };
export const wake = { sentinel: null };

export function currentPos() {
  const pb = ui.pb;
  if (!pb || !pb.item) return 0;
  const p = pb.progress_ms + (pb.is_playing ? Date.now() - ui.at : 0);
  return clamp(p, 0, pb.item.duration_ms);
}

export function snapPos() {
  if (!ui.pb) return;
  ui.pb.progress_ms = currentPos();
  ui.at = Date.now();
}

export async function getMe() {
  if (!app.meCache) app.meCache = await app.api.me();
  return app.meCache;
}

export function smartActive() { return smart.on; }
export function hubMode() { return !$('#hub').hidden; }
export function playerOpen() { return $('#player').classList.contains('open'); }
export function isDesk() { return DESK_MQ.matches && hubMode(); }
export function lyricsVisible() { return !!app.api && ($('#player').classList.contains('lyrics-mode') || WIDE_MQ.matches || party.on); }
export function scrollRootOf(node) { return node.closest('.hub-body, .sheet-body'); }

// Короткий журнал плеера: когда свернули/развернули, когда встало воспроизведение
export function localLog(text) {
  const log = store.get('playerLog', []);
  log.push(new Date().toLocaleTimeString('ru-RU') + '  ' + text);
  store.set('playerLog', log.slice(-40));
  local.render?.();
}
