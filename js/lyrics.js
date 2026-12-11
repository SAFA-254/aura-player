import { $, el, fetchT, cleanTitle } from './utils.js';
import { app, ui, lyr, party, currentPos, lyricsVisible } from './state.js';
import { loader } from './ui-kit.js';
import { command } from './player.js';

/* =====================================================================
   Текст песни (LRCLIB — открытая бесплатная база текстов)
   ===================================================================== */
export function lyricsTrackChanged(item) {
  lyr.uri = item.uri;
  lyr.data = null;
  lyr.lines = null;
  lyr.idx = -1;
  if (lyricsVisible()) loadLyrics();
  else $('#lyricsInner').replaceChildren();
}

export function toggleLyrics(force) {
  const p = $('#player');
  const on = force ?? !p.classList.contains('lyrics-mode');
  p.classList.toggle('lyrics-mode', on);
  $('#btnLyrics').classList.toggle('on', on);
  if (lyricsVisible()) {
    lyr.userScrollAt = 0;
    loadLyrics();
    requestAnimationFrame(() => syncLyrics(true));
  }
}

export async function fetchLyrics(item) {
  if (app.api.isDemo) return app.api.demoLyrics(item);
  const artist = item.artists?.[0]?.name || '';
  const duration = Math.round(item.duration_ms / 1000);
  const exact = await fetchT('https://lrclib.net/api/get?' + new URLSearchParams({
    track_name: item.name, artist_name: artist, album_name: item.album?.name || '', duration,
  })).catch(() => null);
  if (exact?.ok) {
    const d = await exact.json();
    if (d.syncedLyrics || d.plainLyrics || d.instrumental) return d;
  }
  // Точного совпадения нет (или сервис ответил ошибкой) — ищем по упрощённому названию
  const res = await fetchT('https://lrclib.net/api/search?' + new URLSearchParams({ track_name: cleanTitle(item.name), artist_name: artist }));
  if (!res.ok) throw new Error('lrclib ' + res.status);
  const list = (await res.json()) || [];
  const close = list.filter((x) => Math.abs((x.duration || 0) - duration) <= 4);
  return close.find((x) => x.syncedLyrics) || close.find((x) => x.plainLyrics) || list.find((x) => x.syncedLyrics) || null;
}

export async function loadLyrics() {
  const item = ui.pb?.item;
  const box = $('#lyricsInner');
  if (!item) { box.replaceChildren(el('div', { class: 'ly-note' }, 'Сейчас ничего не играет')); return; }
  const uri = item.uri;
  if ((lyr.data && lyr.uri === uri) || lyr.loading === uri) return;
  if (item.type === 'episode') { showLyrics(uri, { note: 'У подкастов нет текста' }); return; }
  let data = lyr.cache.get(uri);
  if (!data) {
    lyr.loading = uri;
    box.replaceChildren(loader());
    try {
      data = (await fetchLyrics(item)) || { none: true };
      lyr.cache.set(uri, data);
    } catch {
      data = { error: true };
    } finally {
      if (lyr.loading === uri) lyr.loading = null;
    }
  }
  if (ui.trackUri === uri) showLyrics(uri, data);
}

export function parseLRC(text) {
  const out = [];
  for (const raw of text.split('\n')) {
    const tags = [...raw.matchAll(/\[(\d+):(\d+(?:[.:]\d+)?)\]/g)];
    if (!tags.length) continue;
    const body = raw.replace(/\[[^\]]*\]/g, '');
    // Разметка по словам (<мм:сс.xx>слово) — для караоке
    const wordTags = [...body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)];
    const words = body.replace(/<[^>]*>/g, '').trim();
    let wl = null;
    if (wordTags.length > 1) {
      let from = 0;
      wl = wordTags.map((w) => {
        const txt = w[3];
        const item = { t: (Number(w[1]) * 60 + Number(w[2])) * 1000, from, len: txt.length };
        from += txt.length;
        return item;
      });
    }
    for (const t of tags) out.push({ t: (Number(t[1]) * 60 + Number(t[2].replace(':', '.'))) * 1000, text: words, words: wl });
  }
  return out.sort((a, b) => a.t - b.t);
}

export function showLyrics(uri, data) {
  lyr.uri = uri;
  lyr.data = data.error ? null : data; // при ошибке сети попробуем ещё раз позже
  lyr.lines = null;
  lyr.idx = -1;
  const box = $('#lyricsInner');
  box.replaceChildren();
  const noteEl = (t) => el('div', { class: 'ly-note' }, t);
  if (data.error) { box.append(noteEl('Не удалось загрузить текст. Проверь интернет.')); return; }
  if (data.instrumental) { box.append(noteEl('Инструментал — просто слушай ♪')); return; }
  if (data.syncedLyrics) {
    lyr.lines = parseLRC(data.syncedLyrics);
    lyr.lines.forEach((l) => box.append(el('button', {
      class: 'ly-line' + (l.text ? '' : ' gap'), type: 'button',
      onclick: () => { lyr.userScrollAt = 0; command(() => app.api.seek(l.t), (s) => { s.progress_ms = l.t; }); },
    }, l.text || '♪ ♪ ♪')));
  } else if (data.plainLyrics) {
    box.append(noteEl('Текст без синхронизации'), el('div', { class: 'ly-plain' }, data.plainLyrics));
  } else {
    box.append(noteEl(data.note || 'Текста для этой песни не нашлось'));
    return;
  }
  box.append(el('div', { class: 'ly-source' }, app.api.isDemo ? 'Демо-текст' : 'Текст: LRCLIB'));
  $('#lyrics').scrollTop = 0;
  syncLyrics(true);
}

export function syncLyrics(force) {
  if (!lyr.lines || lyr.uri !== ui.trackUri || !lyricsVisible()) return;
  const pos = currentPos() + 300;
  let i = lyr.idx;
  if (i >= 0 && lyr.lines[i].t > pos) i = -1; // перемотали назад
  while (i + 1 < lyr.lines.length && lyr.lines[i + 1].t <= pos) i++;
  if (i === lyr.idx && !force) return;
  const prev = lyr.idx;
  lyr.idx = i;
  const nodes = $('#lyricsInner').children;
  // Обычно сдвиг на одну строку — трогаем только изменившиеся, а не весь текст
  const from = force ? 0 : Math.max(0, Math.min(prev, i)), to = force ? lyr.lines.length - 1 : Math.max(prev, i);
  for (let k = from; k <= to; k++) {
    nodes[k].classList.toggle('active', k === i);
    nodes[k].classList.toggle('past', k < i);
  }
  // Если человек сам листает текст — не мешаем 4 секунды
  if (Date.now() - lyr.userScrollAt > 4000) {
    const c = $('#lyrics'), target = nodes[Math.max(i, 0)];
    c.scrollTo({ top: target.offsetTop - c.clientHeight * 0.38, behavior: force ? 'auto' : 'smooth' });
  }
}

/* ---------- Караоке: строка «закрашивается» по мере того, как её поют ----------
   Если в тексте есть разметка по словам (<мм:сс.xx> перед словами) — по словам, иначе по времени строки. */
let karaokeAt = 0;
export function karaokeTick() {
  if (!lyr.lines || lyr.idx < 0 || (!lyricsVisible() && !party.on)) return;
  const now = performance.now();
  if (now - karaokeAt < 40) return;
  karaokeAt = now;
  const line = lyr.lines[lyr.idx], next = lyr.lines[lyr.idx + 1];
  const pos = currentPos() + 300;
  let k;
  if (line.words?.length) {
    let w = 0;
    while (w + 1 < line.words.length && line.words[w + 1].t <= pos) w++;
    const wEnd = line.words[w + 1]?.t ?? next?.t ?? line.words[w].t + 600;
    const inWord = Math.min(1, Math.max(0, (pos - line.words[w].t) / Math.max(1, wEnd - line.words[w].t)));
    k = (line.words[w].from + (line.words[w].len * inWord)) / Math.max(1, line.text.length);
  } else {
    // Без разметки: строку поют примерно 300 мс на слог, но не дольше, чем до следующей строки
    const span = Math.min((next?.t ?? line.t + 5000) - line.t, Math.max(1500, line.text.length * 95));
    k = (pos - line.t) / Math.max(1, span);
  }
  const pct = Math.round(Math.min(1, Math.max(0, k)) * 1000) / 10 + '%';
  $('#lyricsInner').children[lyr.idx]?.style.setProperty('--k', pct);
  if (party.on) $('#partyLine').style.setProperty('--k', pct);
}
