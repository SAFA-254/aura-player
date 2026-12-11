import { NATIVE, APK_URL, REDIRECT_URI } from '../config.js';
import { $, el, icon, toast, headphonesLabel } from '../utils.js';
import { app, settings, saveSettings, hp, hooks } from '../state.js';
import { Auth } from '../auth.js';
import { applyLook, updateWakeLock, toggleFullscreen } from '../theme.js';
import { updateViz } from '../viz.js';
import { chipGroup, switchRow } from '../ui-kit.js';
import { localCard } from '../local-player.js';
import {
  sonyCard, budsCard, nowBarCard, nowBarApiCard, carCard, wallCard, alarmCard, updateCard,
} from '../native.js';
import { closeSheet } from '../navigation.js';
import { openParty } from './party.js';

/* =====================================================================
   Установка как приложение (PWA)
   ===================================================================== */
let deferredPrompt = null;

export function initInstallPrompt() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $('#btnInstallLogin').hidden = false;
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    $('#btnInstallLogin').hidden = true;
    toast('Aura установлена — ищи её среди приложений');
  });
}

export async function promptInstall() {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice.catch(() => {});
  deferredPrompt = null;
  $('#btnInstallLogin').hidden = true;
}

export function isStandalone() { return matchMedia('(display-mode: standalone)').matches; }

/* ---------- Настройки ---------- */
export function settingsView() {
  return {
    title: 'Настройки',
    render(body) {
      const user = el('p', {}, '…');
      app.api.me().then((m) => { user.textContent = m?.display_name || m?.id || 'Spotify'; }).catch(() => { user.textContent = 'Spotify'; });
      body.append(el('div', { class: 'settings-card' }, el('h3', {}, app.api.isDemo ? 'Демо-режим' : 'Аккаунт'), user));

      const glassBox = el('div', { hidden: settings.theme !== 'glass' },
        el('p', { style: 'margin-top:14px' }, 'Какое стекло'),
        chipGroup([['clear', 'Прозрачное'], ['frost', 'Матовое'], ['dark', 'Тёмное'], ['tint', 'Цветное']], settings.glass, (v) => {
          settings.glass = v;
          saveSettings();
          applyLook();
        }));
      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Тема'),
        el('p', {}, 'Цвета всё равно подстраиваются под обложку.'),
        chipGroup([['aura', 'Аура'], ['glass', 'Стекло'], ['vinyl', 'Винил'], ['neon', 'Неон'], ['minimal', 'Минимализм']], settings.theme, (v) => {
          settings.theme = v;
          saveSettings();
          applyLook();
          glassBox.hidden = v !== 'glass';
        }),
        glassBox,
        switchRow('Живая обложка — медленно «дышит» и плывёт, как Canvas в Spotify', !!settings.canvas, (on) => {
          settings.canvas = on;
          saveSettings();
          applyLook();
        })));

      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Визуализатор'),
        el('p', {}, '«Декор» — анимация в такт без доступа к звуку. «Микрофон» — настоящая реакция на музыку из динамика (нужно разрешение).'),
        chipGroup([['auto', 'Авто'], ['off', 'Выкл'], ['decor', 'Декор'], ['mic', 'Микрофон']], settings.viz, (v) => {
          settings.viz = v;
          saveSettings();
          updateViz();
        })));

      if (!app.api.isDemo) body.append(localCard());
      if (NATIVE) {
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'При открытии'),
          el('p', {}, settings.playInAura
            ? 'Если нигде ничего не играет, Aura сразу продолжит музыку у себя.'
            : 'Aura сама запускает Spotify на телефоне — открывать его заранее не нужно.'),
          switchRow('Сразу включать музыку, если ничего не играет', settings.autoWake, (on) => { settings.autoWake = on; saveSettings(); })));
        const auto = JSON.parse(NATIVE.getAuto());
        const saveAuto = () => NATIVE.setAuto(JSON.stringify(auto));
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'Наушники'),
          el('p', {}, hp.cur
            ? 'Сейчас подключены: ' + headphonesLabel(hp.cur) + '. Модель и заряд видны на кнопке устройства внизу.'
            : 'Подключи Bluetooth-наушники — модель и заряд появятся на кнопке устройства внизу. Если не появляются, разреши Aura «Устройства поблизости» в настройках Android.'),
          switchRow('Продолжать музыку, когда наушники подключились', auto.resume, (on) => { auto.resume = on; saveAuto(); }),
          switchRow('Открывать Aura, когда наушники подключились', auto.open, (on) => {
            auto.open = on;
            saveAuto();
            if (on && !NATIVE.overlayAllowed()) {
              toast('Разреши Aura «Поверх других приложений» — иначе придёт уведомление вместо открытия');
              NATIVE.openOverlaySettings();
            }
          })));
        body.append(NATIVE.mediaSupported?.() ? nowBarCard() : nowBarApiCard());
        if (hp.cur?.sony) body.append(sonyCard());
        else if (hp.cur?.buds) body.append(budsCard());
        if (NATIVE.bondedAudio) body.append(carCard());
        if (NATIVE.getWall) body.append(wallCard());
        body.append(alarmCard());
        body.append(updateCard());
      }

      body.append(el('div', { class: 'settings-card' },
        el('h3', {}, 'Экран'),
        switchRow('Не гасить экран, пока Aura открыта', settings.wakeLock, (on) => {
          settings.wakeLock = on;
          saveSettings();
          updateWakeLock();
        }),
        el('button', { class: 'btn-ghost', type: 'button', html: icon('expand') + 'Полный экран', onclick: toggleFullscreen }),
        el('button', { class: 'btn-ghost', type: 'button', html: icon('music') + '🎉 Режим «Вечеринка»', onclick: () => { closeSheet(); openParty(); } }),
        el('p', { style: 'margin-top:10px;font-size:13px' }, 'Поверни планшет или открой Aura на компьютере — включится режим большого экрана с часами и текстом песни.')));

      const install = el('div', { class: 'settings-card' },
        el('h3', {}, 'Установить на телефон'),
        NATIVE
          ? el('p', {}, 'Ты в приложении Aura для Android. Новые версии — по ссылке ', el('a', { href: APK_URL }, 'Aura.apk'), '.')
          : /Android/i.test(navigator.userAgent)
          ? el('div', {},
              el('p', {}, 'Приложение Aura для Android показывает модель и заряд наушников. Скачай и открой файл, затем разреши установку.'),
              el('a', { class: 'btn-primary', href: APK_URL, html: icon('download') + 'Скачать Aura.apk' }))
          : isStandalone()
          ? el('p', {}, 'Aura уже установлена как приложение.')
          : el('div', {},
              el('p', {}, 'Aura ставится на главный экран как обычное приложение и открывается без браузера.'),
              el('ol', {},
                el('li', {}, 'Chrome: ⋮ → «Добавить на главный экран» → «Установить»'),
                el('li', {}, 'Samsung Internet: ≡ → «Добавить страницу на» → «Главный экран»')),
              deferredPrompt ? el('button', { class: 'btn-primary', type: 'button', html: icon('download') + 'Установить', onclick: promptInstall }) : null));
      body.append(install);

      if (!app.api.isDemo) {
        body.append(el('div', { class: 'settings-card' },
          el('h3', {}, 'Spotify Dashboard'),
          el('p', {}, 'Client ID: ', el('code', {}, Auth.clientId() || '—')),
          el('p', { style: 'margin-top:6px' }, 'Redirect URI: ', el('code', {}, REDIRECT_URI))));
      }

      body.append(el('div', { class: 'settings-card' },
        el('button', { class: 'btn-ghost', type: 'button', html: icon('logout') + (app.api.isDemo ? 'Выйти из демо' : 'Выйти из аккаунта'), onclick: hooks.logout })));
    },
  };
}
