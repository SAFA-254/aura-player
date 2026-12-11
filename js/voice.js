import { NATIVE } from './config.js';
import { toast, itemArtists } from './utils.js';
import { app, ui, getMe } from './state.js';
import { playOn, togglePlay, skip, toggleLike, handleError } from './player.js';
import { MOODS, startSmartFromPlayer, playDaily, playMood } from './smart.js';
import { openParty } from './views/party.js';

/* ---------- Голосом: «включи Kazybek», «следующий», «пауза», «громче» ---------- */
export function startVoice() {
  if (NATIVE?.voice) { NATIVE.voice(); return; }
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Этот браузер не понимает голос — попробуй Chrome или приложение Aura'); return; }
  const r = new SR();
  r.lang = 'ru-RU';
  r.interimResults = false;
  r.onresult = (e) => handleVoice(e.results[0][0].transcript);
  r.onerror = () => toast('Не расслышал, попробуй ещё раз');
  r.start();
  toast('🎙 Слушаю…');
}

export async function handleVoice(raw) {
  const t = raw.toLowerCase().trim();
  toast('🎙 «' + raw + '»');
  const vol = (d) => { const v = Math.max(0, Math.min(100, (ui.pb?.device?.volume_percent ?? 50) + d)); app.api.volume(v).catch((e) => handleError(e, false)); };
  if (/^(следующ|дальше|next|скип|пропусти)/.test(t)) return skip(1);
  if (/^(назад|предыдущ|previous)/.test(t)) return skip(-1);
  if (/^(пауза|стоп|останови|pause)/.test(t)) return ui.pb?.is_playing && togglePlay();
  if (/^(громче)/.test(t)) return vol(15);
  if (/^(тише)/.test(t)) return vol(-15);
  if (/(нравится|лайк)/.test(t)) return toggleLike(true);
  if (/умн.*перемеш/.test(t)) return startSmartFromPlayer();
  if (/(вечеринк)/.test(t)) return openParty();
  if (/(aura дня|аура дня)/.test(t)) return playDaily();
  for (const m of MOODS) if (t.includes(m.name.toLowerCase()) || (m.id === 'gym' && /спорт|трениров/.test(t))) return playMood(m);
  const m = t.match(/^(?:включи|поставь|играй|сыграй|play)\s*(.*)$/);
  if (!m || !m[1]) { if (/^(играй|продолжи|включи|play)/.test(t)) return !ui.pb?.is_playing && togglePlay(); toast('Не понял команду: «' + raw + '»'); return; }
  const q = m[1].trim();
  if (/любим/.test(q)) return playOn({ context_uri: `spotify:user:${(await getMe()).id}:collection` }, true);
  try {
    const r = await app.api.searchTracks(q);
    const tracks = r?.tracks?.items || [];
    if (!tracks.length) { toast('Ничего не нашёл по «' + q + '»'); return; }
    // Назвали артиста — включаем его вперемешку, иначе — найденный трек
    const art = tracks.map((x) => x.artists?.[0]).find((a) => a && q.includes(a.name.toLowerCase()) || (a && a.name.toLowerCase().includes(q)));
    if (art?.id) { await playOn({ context_uri: 'spotify:artist:' + art.id }, true); toast('▶ ' + art.name); }
    else { await playOn({ uris: [tracks[0].uri] }, null); toast('▶ ' + tracks[0].name + ' — ' + itemArtists(tracks[0])); }
  } catch (e) { handleError(e, false); }
}

export function initVoiceBridge() {
  window.auraVoice = (text) => { if (text) handleVoice(text); };
}
