import { $, clamp, toast } from './utils.js';
import { app, settings, saveSettings, ui, viz } from './state.js';

/* =====================================================================
   Визуализатор
   ===================================================================== */
export function vizMode() {
  if (settings.viz === 'auto') return settings.theme === 'neon' ? 'decor' : 'off';
  return settings.viz;
}

export function updateViz() {
  const mode = app.api ? vizMode() : 'off';
  $('#viz').hidden = mode === 'off';
  if (mode !== 'mic' || document.hidden) stopMic();
  viz.mode = mode;
  cancelAnimationFrame(viz.raf);
  if (mode === 'off') return;
  if (mode === 'mic' && !viz.analyser && !document.hidden) startMic();
  drawViz();
}

export async function startMic() {
  if (viz.starting) return;
  viz.starting = true;
  try {
    viz.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    viz.actx = new AudioContext();
    const an = viz.actx.createAnalyser();
    an.fftSize = 512;
    an.smoothingTimeConstant = 0.78;
    viz.actx.createMediaStreamSource(viz.stream).connect(an);
    viz.analyser = an;
    viz.data = new Uint8Array(an.frequencyBinCount);
    // Браузер запускает звук только после касания экрана
    if (viz.actx.state === 'suspended') document.addEventListener('pointerdown', () => viz.actx?.resume(), { once: true });
  } catch {
    stopMic();
    toast('Нет доступа к микрофону — включаю декоративный режим');
    settings.viz = 'decor';
    saveSettings();
    updateViz();
  } finally {
    viz.starting = false;
  }
}

export function stopMic() {
  viz.stream?.getTracks().forEach((t) => t.stop());
  viz.actx?.close().catch(() => {});
  viz.stream = viz.actx = viz.analyser = null;
}

export function drawViz(now) {
  viz.raf = requestAnimationFrame(drawViz);
  if (now && now - (viz.lastFrame || 0) < 30) return; // ~30 кадров/с хватает глазу и бережёт батарею
  viz.lastFrame = now || 0;
  const c = $('#viz');
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return; // скрыт (например, открыт текст песни)
  const dpr = devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const x = c.getContext('2d');
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  x.clearRect(0, 0, w, h);
  if (Date.now() - viz.accentAt > 500) {
    viz.accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#fff';
    viz.accentAt = Date.now();
  }
  const n = clamp(Math.floor(w / 9), 16, 72);
  const gap = 3, bw = (w - gap * (n - 1)) / n;
  viz.level += ((ui.pb?.is_playing ? 1 : 0.05) - viz.level) * 0.05;
  const t = performance.now() / 1000;
  const mic = viz.mode === 'mic' && viz.analyser;
  if (mic) {
    viz.analyser.getByteFrequencyData(viz.data);
    // Басы → переменная --beat: свечение обложки и «Вечеринка» пульсируют в такт
    let bass = 0;
    for (let k = 1; k < 7; k++) bass += viz.data[k];
    bass /= 6 * 255;
    viz.beat = Math.max(bass ** 2.2, (viz.beat || 0) * 0.86);
    document.documentElement.style.setProperty('--beat', viz.beat.toFixed(3));
  }
  x.fillStyle = viz.accent;
  for (let i = 0; i < n; i++) {
    let v;
    if (mic) {
      // квадратичная шкала: больше полос отдаём басам и середине
      const len = viz.data.length * 0.7;
      const lo = Math.floor((i / n) ** 2 * len), hi = Math.max(lo + 1, Math.floor(((i + 1) / n) ** 2 * len));
      let s = 0;
      for (let k = lo; k < hi; k++) s += viz.data[k];
      v = s / (hi - lo) / 255;
    } else {
      const center = 1 - (Math.abs(i - n / 2) / (n / 2)) * 0.55;
      v = (Math.sin(t * 2.1 + i * 0.55) + Math.sin(t * 3.3 + i * 1.31) + Math.sin(t * 1.3 + i * 2.7) + 3) / 6;
      v = v ** 1.6 * center * viz.level;
    }
    const bh = Math.max(3, v * h);
    x.globalAlpha = 0.35 + v * 0.65;
    x.beginPath();
    x.roundRect(i * (bw + gap), (h - bh) / 2, bw, bh, Math.min(bw / 2, 3));
    x.fill();
  }
  x.globalAlpha = 1;
}
