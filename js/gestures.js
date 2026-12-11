import { $ } from './utils.js';
import { app, sheet, hubMode } from './state.js';
import { command, toggleLike } from './player.js';
import { openSheet, collapsePlayer } from './navigation.js';
import { trackMenuView, queueView, libraryView } from './views/browse.js';

/* =====================================================================
   Жесты
   ===================================================================== */
// Обложка: свайп — переключить трек, двойной тап — лайк, долгое нажатие — меню трека
export function bindArtGestures() {
  const art = $('#art');
  let x0 = null, y0 = 0, lastTap = 0, pressTimer = 0, longPressed = false;
  art.addEventListener('pointerdown', (e) => {
    x0 = e.clientX; y0 = e.clientY; longPressed = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      longPressed = true;
      navigator.vibrate?.(15);
      openSheet(trackMenuView());
    }, 520);
  });
  art.addEventListener('pointermove', (e) => {
    if (x0 == null) return;
    const dx = e.clientX - x0, dy = e.clientY - y0;
    if (Math.hypot(dx, dy) > 10) clearTimeout(pressTimer);
    // Обложка едет за пальцем, как карточка
    if (!longPressed && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      art.classList.add('dragging');
      art.style.transform = `translateX(${dx}px) rotate(${dx / 28}deg)`;
      art.style.opacity = String(Math.max(0.4, 1 - Math.abs(dx) / 420));
    }
  });
  art.addEventListener('pointerup', (e) => {
    clearTimeout(pressTimer);
    const dragged = art.classList.contains('dragging');
    art.classList.remove('dragging');
    if (x0 == null || longPressed) { x0 = null; art.style.transform = ''; art.style.opacity = ''; return; }
    const dx = e.clientX - x0, dy = e.clientY - y0;
    x0 = null;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      // Улетает в сторону и возвращается уже с новым треком
      art.style.transform = `translateX(${dx < 0 ? -110 : 110}vw) rotate(${dx < 0 ? -12 : 12}deg)`;
      art.style.opacity = '0';
      setTimeout(() => {
        art.classList.add('dragging');
        art.style.transform = `translateX(${dx < 0 ? 60 : -60}px)`;
        requestAnimationFrame(() => requestAnimationFrame(() => {
          art.classList.remove('dragging');
          art.style.transform = ''; art.style.opacity = '';
        }));
      }, 240);
      command(() => (dx < 0 ? app.api.next() : app.api.prev()));
      return;
    }
    art.style.transform = ''; art.style.opacity = '';
    if (dragged) return;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      const now = Date.now();
      if (now - lastTap < 320) { toggleLike(true); lastTap = 0; } // двойной тап — лайк
      else lastTap = now;
    }
  });
  art.addEventListener('pointercancel', () => { x0 = null; clearTimeout(pressTimer); art.classList.remove('dragging'); art.style.transform = ''; art.style.opacity = ''; });
  art.addEventListener('contextmenu', (e) => e.preventDefault());
}

// Весь экран плеера: свайп вверх — очередь, вниз — медиатека
export function bindPlayerSwipes() {
  const p = $('#player');
  let s = null;
  p.addEventListener('pointerdown', (e) => {
    s = sheet.open || e.target.closest('input, .lyrics, .no-device') ? null : { x: e.clientX, y: e.clientY, t: Date.now() };
  });
  p.addEventListener('pointerup', (e) => {
    if (!s) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y, quick = Date.now() - s.t < 700;
    s = null;
    if (!quick || Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx) * 1.4) return;
    if (dy < 0) openSheet(queueView());
    else if (hubMode()) collapsePlayer();
    else openSheet(libraryView());
  });
  p.addEventListener('pointercancel', () => { s = null; });
}
