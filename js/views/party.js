import { $, el, pickImage, itemImages, itemArtists } from '../utils.js';
import { ui, lyr, party } from '../state.js';
import { quietBack } from '../navigation.js';
import { loadLyrics } from '../lyrics.js';

/* ---------- Режим «Вечеринка»: на весь экран, под ритм ---------- */
export function openParty() {
  party.on = true;
  party.idx = -2;
  let p = $('#party');
  if (!p) {
    p = el('div', { id: 'party', class: 'party', role: 'dialog', 'aria-label': 'Вечеринка' },
      el('div', { class: 'party-bg' }),
      el('div', { class: 'party-disc' }, el('img', { id: 'partyCover', alt: '' })),
      el('div', { class: 'party-title', id: 'partyTitle' }),
      el('div', { class: 'party-artist', id: 'partyArtist' }),
      el('div', { class: 'party-line', id: 'partyLine' }),
      el('div', { class: 'party-hint' }, 'Нажми, чтобы выйти · включи визуализатор «Микрофон», и всё запульсирует в такт'));
    p.addEventListener('click', closeParty);
    document.body.append(p);
  }
  updateParty();
  p.hidden = false;
  requestAnimationFrame(() => p.classList.add('show'));
  document.documentElement.requestFullscreen?.().catch(() => {});
  loadLyrics();
  history.pushState({ party: true }, '');
}

export function closeParty(fromPop) {
  if (!party.on) return;
  party.on = false;
  const p = $('#party');
  p.classList.remove('show');
  setTimeout(() => { if (!party.on) p.hidden = true; }, 350);
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  if (fromPop !== true && history.state?.party) quietBack();
}

export function updateParty() {
  if (!party.on) return;
  const item = ui.pb?.item;
  const img = item ? pickImage(itemImages(item), 640) : '';
  const c = $('#partyCover');
  if (img && c.getAttribute('src') !== img) c.src = img;
  $('#partyTitle').textContent = item?.name || 'Ничего не играет';
  $('#partyArtist').textContent = item ? itemArtists(item) : '';
  $('#party').classList.toggle('paused', !ui.pb?.is_playing);
  if (party.idx !== lyr.idx || lyr.uri !== ui.trackUri) {
    party.idx = lyr.idx;
    const line = lyr.uri === ui.trackUri && lyr.lines && lyr.idx >= 0 ? lyr.lines[lyr.idx].text : '';
    const pl = $('#partyLine');
    pl.textContent = line || '♪';
    pl.style.setProperty('--k', '0%');
    pl.classList.remove('pop');
    void pl.offsetWidth;
    pl.classList.add('pop');
  }
}
