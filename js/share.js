import { REDIRECT_URI, NATIVE, DEFAULT_THEME, store } from './config.js';
import { $, el, fmtTime, pickImage, itemImages, itemArtists, toast, loadImg, wrapText } from './utils.js';
import { app, ui, lyr, currentPos } from './state.js';
import { playOn } from './player.js';

export async function shareLink(url, title) {
  try {
    if (navigator.share) { await navigator.share({ url, title }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); } catch { toast(url); }
}

/* =====================================================================
   Карточка «Сейчас слушаю» для сторис
   ===================================================================== */
export async function shareCard() {
  const item = ui.pb?.item;
  if (!item) { toast('Сейчас ничего не играет'); return; }
  toast('Готовлю картинку…');
  const W = 1080, H = 1920;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const bg1 = css.getPropertyValue('--bg1').trim() || DEFAULT_THEME.bg1;
  const bg2 = css.getPropertyValue('--bg2').trim() || DEFAULT_THEME.bg2;
  const accent = css.getPropertyValue('--accent').trim() || DEFAULT_THEME.accent;

  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, bg1);
  g.addColorStop(1, bg2);
  x.fillStyle = g;
  x.fillRect(0, 0, W, H);

  const img = await loadImg(pickImage(itemImages(item), 600)).catch(() => null);
  const S = 820, cx = (W - S) / 2, cy = 300;
  if (img) {
    x.save();
    x.filter = 'blur(90px) saturate(1.5)';
    x.globalAlpha = 0.6;
    x.drawImage(img, -300, -250, W + 600, W + 600);
    x.restore();
    const fade = x.createLinearGradient(0, H * 0.35, 0, H);
    fade.addColorStop(0, 'rgba(0,0,0,0)');
    fade.addColorStop(1, bg2);
    x.fillStyle = fade;
    x.fillRect(0, 0, W, H);
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.55)';
    x.shadowBlur = 90;
    x.shadowOffsetY = 40;
    x.beginPath(); x.roundRect(cx, cy, S, S, 44); x.fillStyle = '#000'; x.fill();
    x.restore();
    x.save();
    x.beginPath(); x.roundRect(cx, cy, S, S, 44); x.clip();
    x.drawImage(img, cx, cy, S, S);
    x.restore();
  }

  const left = cx;
  x.fillStyle = 'rgba(255,255,255,0.6)';
  x.font = '800 32px Manrope, system-ui, sans-serif';
  x.letterSpacing = '6px';
  x.fillText('СЕЙЧАС СЛУШАЮ', left, 1250);
  x.letterSpacing = '0px';
  x.fillStyle = '#fff';
  x.font = '800 78px Manrope, system-ui, sans-serif';
  let y = wrapText(x, item.name, left, 1350, S, 90, 2);
  x.fillStyle = 'rgba(255,255,255,0.75)';
  x.font = '600 44px Manrope, system-ui, sans-serif';
  y = wrapText(x, itemArtists(item), left, y + 72, S, 54, 1);

  // полоска прогресса
  const pos = currentPos(), dur = item.duration_ms || 1;
  const barY = Math.max(y + 90, 1600);
  x.fillStyle = 'rgba(255,255,255,0.22)';
  x.beginPath(); x.roundRect(left, barY, S, 10, 5); x.fill();
  x.fillStyle = accent;
  x.beginPath(); x.roundRect(left, barY, Math.max(10, S * (pos / dur)), 10, 5); x.fill();
  x.fillStyle = 'rgba(255,255,255,0.55)';
  x.font = '700 30px Manrope, system-ui, sans-serif';
  x.fillText(fmtTime(pos), left, barY + 56);
  x.textAlign = 'right';
  x.fillText(fmtTime(dur), left + S, barY + 56);

  // подпись внизу
  x.textAlign = 'center';
  x.fillStyle = 'rgba(255,255,255,0.5)';
  x.font = '800 30px Manrope, system-ui, sans-serif';
  x.letterSpacing = '4px';
  x.fillText('AURA PLAYER', W / 2, H - 90);

  let blob;
  try {
    blob = await new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
  } catch {
    toast('Не получилось сделать картинку');
    return;
  }
  if (NATIVE && NATIVE.shareImage(c.toDataURL('image/png'), `${item.name} — ${itemArtists(item)}`)) return;
  const file = new File([blob], 'aura-now-playing.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: item.name, text: `${item.name} — ${itemArtists(item)}` });
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: 'aura-now-playing.png' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Картинка сохранена');
}

/* ---------- Видео для сторис: 8 секунд анимации с обложкой, волной и строчкой текста ---------- */
export async function shareVideo() {
  const item = ui.pb?.item;
  if (!item) { toast('Сначала включи музыку'); return; }
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) { toast('Этот браузер не умеет записывать видео'); return; }
  toast('🎬 Делаю видео… 8 секунд');
  const W = 720, H = 1280, FPS = 30, SEC = 8;
  const img = await new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = pickImage(itemImages(item), 640); });
  const c = el('canvas', { width: W, height: H });
  const x = c.getContext('2d');
  // Размытый фон рисуем один раз
  const bg = el('canvas', { width: W, height: H });
  const bx = bg.getContext('2d');
  bx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--bg2').trim() || '#120e18';
  bx.fillRect(0, 0, W, H);
  if (img) { bx.filter = 'blur(60px) saturate(1.5) brightness(0.7)'; bx.drawImage(img, -300, -100, H + 200, H + 200); bx.filter = 'none'; }
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fff';
  const line = lyr.uri === item.uri && lyr.lines && lyr.idx >= 0 ? lyr.lines[lyr.idx].text : '';
  const bars = Array.from({ length: 48 }, (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6)));
  const wrap = (text, maxW, font) => {
    x.font = font;
    const words = text.split(' '), out = [];
    let cur = '';
    for (const w of words) { const t = cur ? cur + ' ' + w : w; if (x.measureText(t).width > maxW && cur) { out.push(cur); cur = w; } else cur = t; }
    if (cur) out.push(cur);
    return out.slice(0, 3);
  };
  const draw = (t) => {
    const k = t / SEC;
    x.drawImage(bg, 0, 0);
    // Обложка: медленно приближается и покачивается
    const size = 520 * (1 + 0.06 * k), cx = W / 2, cy = 470 + Math.sin(t * 1.4) * 8;
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = 60; x.shadowOffsetY = 30;
    x.beginPath(); x.roundRect(cx - size / 2, cy - size / 2, size, size, 34); x.closePath();
    x.fillStyle = '#222'; x.fill();
    x.shadowColor = 'transparent';
    x.clip();
    if (img) x.drawImage(img, cx - size / 2, cy - size / 2, size, size);
    x.restore();
    // Волна
    const bw = 8, gap = 5, total = bars.length * (bw + gap), x0 = (W - total) / 2, by = 860;
    bars.forEach((b, i) => {
      const hgt = 14 + 70 * b * (0.55 + 0.45 * Math.abs(Math.sin(t * 3.2 + i * 0.5)));
      x.fillStyle = i / bars.length < k ? accent : 'rgba(255,255,255,0.35)';
      x.beginPath(); x.roundRect(x0 + i * (bw + gap), by - hgt / 2, bw, hgt, 4); x.fill();
    });
    // Текст
    x.textAlign = 'center'; x.fillStyle = '#fff';
    let y = 980;
    for (const l of wrap(item.name, W - 120, '800 52px Manrope, system-ui, sans-serif')) { x.fillText(l, W / 2, y); y += 60; }
    x.font = '600 32px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.75)';
    x.fillText(itemArtists(item), W / 2, y + 4);
    if (line) {
      x.globalAlpha = Math.min(1, t * 1.5);
      x.font = 'italic 600 30px Manrope, system-ui, sans-serif'; x.fillStyle = '#fff';
      let ly = 150;
      for (const l of wrap('«' + line + '»', W - 140, 'italic 600 30px Manrope, system-ui, sans-serif')) { x.fillText(l, W / 2, ly); ly += 40; }
      x.globalAlpha = 1;
    }
    x.font = '800 26px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.5)';
    x.fillText('A U R A', W / 2, H - 70);
  };
  const types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = types.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
  const rec = new MediaRecorder(c.captureStream(FPS), { mimeType: mime, videoBitsPerSecond: 6e6 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((r) => { rec.onstop = r; });
  rec.start(250);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const frame = () => {
      const t = (performance.now() - t0) / 1000;
      draw(Math.min(t, SEC));
      if (t < SEC) requestAnimationFrame(frame); else resolve();
    };
    frame();
  });
  rec.stop();
  await done;
  const ext = mime.includes('mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  const name = `aura-${Date.now()}.${ext}`;
  if (NATIVE?.shareFile) {
    const data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
    if (NATIVE.shareFile(data, blob.type, name, `${item.name} — ${itemArtists(item)}`)) return;
  }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: item.name }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Видео сохранено' + (ext === 'webm' ? ' (webm — Instagram может попросить mp4)' : ''));
}

/* ---------- Слушать вместе: ссылка, по которой у друга играет то же, с той же секунды ---------- */
export function shareTogether() {
  const item = ui.pb?.item;
  if (!item) { toast('Сначала включи музыку'); return; }
  const q = new URLSearchParams({ together: item.uri, pos: String(Math.round(currentPos())), at: String(Date.now()), t: item.name, a: itemArtists(item) });
  shareLink(REDIRECT_URI + '?' + q, `Слушай со мной: ${item.name} — ${itemArtists(item)}`);
}

// Пришли по ссылке «Слушать вместе» — запоминаем и включаем, как только Aura готова
export function catchTogether() {
  const q = new URLSearchParams(location.search);
  if (!q.get('together')) return;
  store.set('together', { uri: q.get('together'), pos: Number(q.get('pos')) || 0, at: Number(q.get('at')) || Date.now(), t: q.get('t'), a: q.get('a') });
  history.replaceState(null, '', REDIRECT_URI);
}

export async function runTogether() {
  const j = store.get('together');
  if (!j || !app.api || app.api.isDemo) return;
  store.del('together');
  const pos = j.pos + (Date.now() - j.at);
  if (Date.now() - j.at > 6 * 3600e3) { toast('Ссылка «Слушать вместе» устарела'); return; }
  const ok = await playOn({ uris: [j.uri], position_ms: Math.max(0, pos) }, null);
  if (ok) toast(`🎧 Слушаете вместе: «${j.t || 'трек'}» — с той же секунды`);
}

export async function shareWrapped(d) {
  const W = 1080, H = 1920, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#5b2cff'); g.addColorStop(1, '#ff2d87');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const load = (src) => new Promise((res) => { if (!src) return res(null); const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  const cover = await load(pickImage(d.artists[0]?.images || itemImages(d.tracks[0]), 640));
  if (cover) {
    x.save(); x.beginPath(); x.roundRect(240, 200, 600, 600, 40); x.clip(); x.drawImage(cover, 240, 200, 600, 600); x.restore();
  }
  x.fillStyle = '#fff'; x.textAlign = 'center';
  x.font = '800 40px Manrope, system-ui, sans-serif'; x.letterSpacing = '6px';
  x.fillText('AURA WRAPPED ' + d.year, W / 2, 900);
  x.letterSpacing = '0px';
  const col = (title, items, left) => {
    x.textAlign = 'left';
    x.font = '700 36px Manrope, system-ui, sans-serif'; x.fillStyle = 'rgba(255,255,255,0.7)';
    x.fillText(title, left, 1020);
    x.fillStyle = '#fff'; x.font = '700 40px Manrope, system-ui, sans-serif';
    items.slice(0, 5).forEach((it, k) => {
      let name = `${k + 1}  ${it.name}`;
      while (x.measureText(name).width > 440 && name.length > 4) name = name.slice(0, -2);
      if (name !== `${k + 1}  ${it.name}`) name += '…';
      x.fillText(name, left, 1100 + k * 72);
    });
  };
  col('Топ артисты', d.artists, 80);
  col('Топ треки', d.tracks, 560);
  x.textAlign = 'center';
  let y = 1560;
  x.font = '800 56px Manrope, system-ui, sans-serif';
  if (d.minutes) { x.fillText(d.minutes.toLocaleString('ru-RU') + ' минут', W / 2, y); y += 80; }
  x.font = '600 40px Manrope, system-ui, sans-serif';
  if (d.topGenre) { x.fillText('Жанр: ' + d.topGenre, W / 2, y); y += 64; }
  x.fillStyle = 'rgba(255,255,255,0.6)'; x.font = '800 30px Manrope, system-ui, sans-serif';
  x.fillText('AURA PLAYER', W / 2, H - 80);
  let data;
  try { data = c.toDataURL('image/png'); } catch { toast('Не получилось сделать картинку'); return; }
  const text = `Мой ${d.year} в музыке — Aura Wrapped`;
  if (NATIVE && NATIVE.shareImage(data, text)) return;
  const blob = await (await fetch(data)).blob();
  const file = new File([blob], `aura-wrapped-${d.year}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Aura Wrapped', text }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = el('a', { href: URL.createObjectURL(blob), download: file.name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Картинка сохранена');
}
