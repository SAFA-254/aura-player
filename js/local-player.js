import { NATIVE, ENGINE, store } from './config.js';
import { $, el, fmtTime, toast } from './utils.js';
import { Auth } from './auth.js';
import { app, settings, saveSettings, ui, local, waker, localLog } from './state.js';
import { switchRow, chipGroup } from './ui-kit.js';
import { schedulePoll, handleError, setOverlay } from './player.js';

/* ---------- Плеер внутри Aura (официальный Spotify Web Playback SDK) ----------
   Aura становится отдельным устройством Spotify «Aura» и играет звук сама —
   приложение Spotify для этого не нужно. Официально Spotify поддерживает SDK только
   на компьютерах, поэтому на телефоне это эксперимент. */

export function hasStreamingScope() {
  const t = store.get('token');
  return !t?.scope || t.scope.split(' ').includes('streaming');
}

export function localStatusText() {
  switch (local.status) {
    case 'loading': return 'Запускаю плеер…';
    case 'ready': return local.playing ? 'Музыка играет прямо в Aura.' : 'Плеер готов: в списке устройств Spotify есть «Aura».';
    case 'error': return 'Не запустился: ' + local.error;
    case 'offline': return 'Плеер отключился, переподключаюсь…';
    default: return 'Выключено.';
  }
}

export function setLocalStatus(status, error = '') {
  local.status = status;
  local.error = error;
  if (status === 'ready' || status === 'error') local.waiters.splice(0).forEach((f) => f(status === 'ready' ? local.deviceId : null));
  local.render?.();
}

export function loadLocalPlayer() {
  if (!app.api || app.api.isDemo) return;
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

export function initLocalPlayer() {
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
    if (app.api) schedulePoll(400);
  });
  local.player = p;
  crossfadePage(p);
  p.connect().then((ok) => { if (!ok) setLocalStatus('error', 'плеер не смог подключиться к Spotify'); });
}

// Плавные переходы для плеера на странице (в браузере) — так же, как в фоновом плеере приложения
export function crossfadePage(p) {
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

export function stopLocalPlayer() {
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
export function localReady(ms = 10000) {
  if (local.status === 'ready' && local.deviceId) return Promise.resolve(local.deviceId);
  if (local.status === 'error') return Promise.resolve(null);
  loadLocalPlayer();
  return new Promise((resolve) => {
    local.waiters.push(resolve);
    setTimeout(() => { const i = local.waiters.indexOf(resolve); if (i >= 0) { local.waiters.splice(i, 1); resolve(null); } }, ms);
  });
}

// Включить музыку прямо в Aura: перенести воспроизведение на устройство «Aura»
export async function playHere(opts = {}) {
  if (!app.api) return false;
  local.player?.activateElement?.(); // браузеры на компьютере пускают звук только после нажатия
  ui.seq++;
  const id = await localReady();
  if (!app.api) return false;
  if (!id) {
    toast('Плеер Aura не запустился' + (local.error ? ': ' + local.error : ''));
    return false;
  }
  try {
    if (Object.keys(opts).length) await app.api.play(opts, id);
    else await app.api.transfer(id, true);
  } catch (e) {
    handleError(e, false);
    return false;
  } finally {
    schedulePoll(800);
  }
  return true;
}

export function localCard() {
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
// Поднимает Spotify на телефоне и возвращает его device_id (или null)
export function wakePhone() {
  return new Promise((resolve) => {
    waker.waiters.push(resolve);
    if (waker.busy) return;
    waker.busy = true;
    NATIVE.wakeSpotify();
  });
}

export async function wakeAndPlay(opts = {}) {
  if (settings.playInAura && app.api && !app.api.isDemo) return playHere(opts);
  if (!NATIVE || !app.api) return false;
  ui.seq++;
  ui.autoWoke = true;
  toast('Запускаю Spotify…');
  if (!$('#noDevice').hidden) setOverlay(ui.pb ? 'asleep' : 'none', ui.pb);
  const id = await wakePhone();
  if (!app.api) return false;
  if (!id) {
    toast('Spotify не запустился. Открой его вручную — Aura подхватит');
    schedulePoll(500);
    return false;
  }
  try {
    if (Object.keys(opts).length) await app.api.play(opts, id);
    else await app.api.transfer(id, true);
  } catch {}
  schedulePoll(900);
  return true;
}

export async function retryWake() {
  if (NATIVE) { setOverlay(null); wakeAndPlay(); return; }
  const id = ui.pb?.device?.id;
  ui.stalledSince = Date.now();
  setOverlay(null);
  ui.seq++;
  try {
    if (id) await app.api.transfer(id, true);
    else await app.api.play();
  } catch (e) {
    handleError(e, false);
  } finally {
    schedulePoll(1200);
  }
}

export function initLocalBridge() {
  // События плеера из фоновой службы
  window.auraEngine = (e) => {
    local.deviceId = e.deviceId || null;
    if (e.type === 'playback_error') { toast('Плеер Aura: ошибка воспроизведения'); return; }
    const was = local.playing;
    local.playing = !!e.playing;
    if (e.status !== local.status || e.error !== local.error) setLocalStatus(e.status, e.error);
    else if (was !== local.playing) local.render?.();
    if (app.api && (e.type === 'state' || e.type === 'ready')) schedulePoll(400);
  };

  window.auraWoke = (id) => {
    waker.busy = false;
    waker.waiters.splice(0).forEach((f) => f(id || null));
  };

  document.addEventListener('visibilitychange', () => { if (settings.playInAura) localLog(document.hidden ? 'Aura свёрнута' : 'Aura открыта'); });
  window.addEventListener('offline', () => { if (settings.playInAura) localLog('пропал интернет'); });
  window.addEventListener('online', () => { if (settings.playInAura) localLog('интернет вернулся'); });
}
