/* =====================================================================
   Aura Player — свой интерфейс для Spotify.
   Музыку играет официальное приложение Spotify (на телефоне, ПК, колонке),
   Aura показывает, что играет, и управляет им через Web API.
   ===================================================================== */

import { CONFIG, REDIRECT_URI, NATIVE, DEFAULT_THEME, WIDE_MQ, store } from './config.js';
import { $, el, fmtTime, setIcon, toast } from './utils.js';
import { Auth } from './auth.js';
import { SpotifyApi } from './api.js';
import { DemoApi } from './demo.js';
import { app, settings, ui, lyr, sheet, viz, hooks, hubMode, lyricsVisible } from './state.js';
import { applyTheme, clearBackground, updateWakeLock } from './theme.js';
import { updateViz } from './viz.js';
import { loadLocalPlayer, stopLocalPlayer, retryWake, wakeAndPlay, initLocalBridge } from './local-player.js';
import { checkUpdate, updateBanner, initNativeBridge } from './native.js';
import { loadLyrics, syncLyrics, toggleLyrics } from './lyrics.js';
import { catchTogether, runTogether } from './share.js';
import {
  poll, progressLoop, bindTilt, updateMarquee, setOverlay,
  command, togglePlay, skip, toggleShuffle, cycleRepeat, toggleLike,
} from './player.js';
import {
  openSheet, popView, closeSheet, bindSheetDrag,
  enterHub, leaveHub, collapsePlayer, updateMini, bindHub, initNavigation,
} from './navigation.js';
import { bindArtGestures, bindPlayerSwipes } from './gestures.js';
import { initVoiceBridge } from './voice.js';
import { homeView } from './views/home.js';
import {
  libraryView, searchView, queueView, openDevices,
  artistView, addToPlaylistView, trackMenuView, openContext,
} from './views/browse.js';
import { settingsView, promptInstall, initInstallPrompt } from './views/settings.js';

/* =====================================================================
   Запуск
   ===================================================================== */
export function startApp(a) {
  app.api = a;
  ui.pb = null;
  ui.trackUri = null;
  ui.coverUrl = null;
  ui.contextNames.clear();
  app.meCache = null;
  lyr.cache.clear();
  $('#login').hidden = true;
  $('#player').hidden = false;
  enterHub();
  updateMini();
  cancelAnimationFrame(ui.raf);
  progressLoop();
  poll();
  updateViz();
  updateWakeLock();
  if (settings.playInAura && !a.isDemo) loadLocalPlayer();
  setTimeout(runTogether, 1500);
  if (NATIVE) {
    try { window.auraHeadphones(JSON.parse(NATIVE.headphones())); } catch {}
    // Проверяем обновления не чаще раза в 6 часов
    if (!a.isDemo && Date.now() - store.get('updAt', 0) > 6 * 3600e3) {
      store.set('updAt', Date.now());
      setTimeout(() => checkUpdate(false), 4000);
    } else updateBanner();
  }
}

export function showLogin(message) {
  app.api = null;
  stopLocalPlayer();
  updateBanner();
  clearTimeout(ui.timer);
  cancelAnimationFrame(ui.raf);
  closeSheet();
  leaveHub();
  $('#player').hidden = true;
  $('#login').hidden = false;
  $('#clientIdBox').hidden = !!CONFIG.clientId;
  $('#clientIdInput').value = store.get('clientId', '');
  ui.coverUrl = null;
  clearBackground();
  applyTheme(DEFAULT_THEME);
  document.title = 'Aura Player';
  updateViz();
  updateWakeLock();
  if (message) toast(message);
}

export function logout() {
  Auth.logout();
  store.del('demo');
  showLogin();
}

export function bindUI() {
  document.querySelectorAll('[data-icon]').forEach((n) => setIcon(n, n.dataset.icon));
  $('#redirectUri').textContent = REDIRECT_URI;

  $('#redirectCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(REDIRECT_URI); toast('Скопировано'); } catch { toast(REDIRECT_URI); }
  });
  $('#btnLogin').addEventListener('click', () => {
    if (!window.isSecureContext || !crypto.subtle) { toast('Открой Aura по адресу https:// (или http://127.0.0.1 на компьютере)'); return; }
    if (!CONFIG.clientId) {
      const id = $('#clientIdInput').value.trim();
      if (!/^[0-9a-f]{32}$/i.test(id)) { toast('Вставь Client ID — 32 символа из Spotify Dashboard'); $('#clientIdInput').focus(); return; }
      store.set('clientId', id);
    }
    store.del('demo');
    Auth.login();
  });
  $('#btnDemo').addEventListener('click', () => { store.set('demo', true); startApp(new DemoApi()); });
  $('#btnInstallLogin').addEventListener('click', promptInstall);

  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnNext').addEventListener('click', () => skip(1));
  $('#btnPrev').addEventListener('click', () => skip(-1));
  $('#btnShuffle').addEventListener('click', toggleShuffle);
  $('#btnRepeat').addEventListener('click', cycleRepeat);
  $('#btnLike').addEventListener('click', () => toggleLike(false));

  const seek = $('#seek');
  seek.addEventListener('input', () => {
    ui.seeking = true;
    const dur = ui.pb?.item?.duration_ms || 0;
    seek.style.setProperty('--p', seek.value / 10 + '%');
    $('#tCur').textContent = fmtTime((seek.value / 1000) * dur);
  });
  seek.addEventListener('change', () => {
    const dur = ui.pb?.item?.duration_ms || 0;
    const ms = (seek.value / 1000) * dur;
    ui.seeking = false;
    command(() => app.api.seek(ms), (s) => { s.progress_ms = ms; });
  });

  $('#btnLibrary').addEventListener('click', () => (hubMode() ? collapsePlayer() : openSheet(homeView())));
  bindHub();
  $('#btnOpenLibrary').addEventListener('click', () => openSheet(libraryView()));
  $('#btnRetry').addEventListener('click', retryWake);
  $('#btnWake').addEventListener('click', () => { setOverlay(null); wakeAndPlay(); });
  $('#btnSearch').addEventListener('click', () => openSheet(searchView()));
  $('#btnQueue').addEventListener('click', () => openSheet(queueView()));
  $('#btnDevices').addEventListener('click', () => openDevices());
  $('#btnPickDevice').addEventListener('click', () => openDevices());
  $('#btnMenu').addEventListener('click', () => openSheet(settingsView()));

  $('#sheetClose').addEventListener('click', () => closeSheet());
  $('#sheetBack').addEventListener('click', popView);
  $('#sheetBackdrop').addEventListener('click', () => closeSheet());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheet.open) closeSheet();
    if (e.code === 'Space' && app.api && !sheet.open && e.target === document.body) { e.preventDefault(); togglePlay(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && app.api) poll();
    updateWakeLock();
    if (viz.mode === 'mic') updateViz(); // в фоне микрофон выключаем, при возврате — снова включаем
  });
  window.addEventListener('resize', updateMarquee);

  $('#btnLyrics').addEventListener('click', () => toggleLyrics());
  $('#btnAdd').addEventListener('click', () => openSheet(addToPlaylistView(ui.pb?.item)));
  $('#trackNameWrap').addEventListener('click', () => openSheet(trackMenuView()));
  $('#trackNameWrap').addEventListener('keydown', (e) => { if (e.key === 'Enter') openSheet(trackMenuView()); });
  $('#artistName').addEventListener('click', () => {
    const a = ui.pb?.item?.artists?.find((x) => x.id);
    if (a) openSheet(artistView(a));
  });
  $('#contextName').addEventListener('click', openContext);
  for (const ev of ['touchstart', 'wheel']) {
    $('#lyrics').addEventListener(ev, () => { lyr.userScrollAt = Date.now(); }, { passive: true });
  }
  WIDE_MQ.addEventListener('change', () => {
    updateMarquee();
    if (lyricsVisible()) { loadLyrics(); requestAnimationFrame(() => syncLyrics(true)); }
  });

  bindArtGestures();
  bindTilt();
  $('#seek').addEventListener('input', () => $('#wave').style.setProperty('--p', $('#seek').value / 10 + '%'));
  bindPlayerSwipes();
  bindSheetDrag();
}

// Вход начат в приложении, а Spotify вернул нас в обычный браузер — отдаём код приложению
export function handOffToApp() {
  const link = 'aura://auth' + location.search;
  document.body.append(el('div', { class: 'handoff' },
    el('div', { class: 'login-inner' },
      el('h2', {}, 'Почти готово'),
      el('p', { class: 'lead' }, 'Возвращаемся в приложение Aura…'),
      el('a', { class: 'btn-primary', href: link }, 'Открыть Aura'))));
  location.href = link;
}

export async function boot() {
  bindUI();
  document.body.dataset.theme = settings.theme;
  document.body.dataset.glass = settings.glass;
  document.body.classList.toggle('canvas', !!settings.canvas);
  if (!NATIVE && new URLSearchParams(location.search).get('state')?.startsWith('app-')) { handOffToApp(); return; }
  catchTogether();
  if (NATIVE) {
    NATIVE.setClientId(Auth.clientId());
    // Первая версия приложения хранила вход в странице — переносим
    try {
      const old = localStorage.getItem('aura.token');
      if (old && !NATIVE.getToken()) NATIVE.saveToken(old);
      localStorage.removeItem('aura.token');
    } catch {}
  }
  try {
    if (await Auth.handleRedirect()) { startApp(new SpotifyApi()); return; }
  } catch (e) {
    showLogin(e.message);
    return;
  }
  const token = store.get('token');
  if (store.get('demo')) startApp(new DemoApi());
  else if (token && token.v !== CONFIG.scopesVersion) showLogin('Aura обновилась! Войди ещё раз, чтобы включить статистику и плейлисты');
  else if (token) startApp(new SpotifyApi());
  else showLogin();
}

hooks.showLogin = showLogin;
hooks.logout = logout;
hooks.startApp = startApp;

if (typeof document !== 'undefined') {
  initLocalBridge();
  initNativeBridge();
  initVoiceBridge();
  initNavigation();
  initInstallPrompt();

  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  boot();

  // Сообщаем фоновому плееру приложения выбранные «плавные переходы»
  try { if (NATIVE?.setCrossfade) NATIVE.setCrossfade(settings.crossfade || 0); } catch {}
}
