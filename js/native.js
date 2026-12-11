import { NATIVE, store } from './config.js';
import { $, el, icon, setIcon, toast, plural, cleanDeviceName, headphonesLabel } from './utils.js';
import { app, settings, ui, local, hp, sony, headset, buds, upd, getMe } from './state.js';
import { switchRow, chipGroup } from './ui-kit.js';

/* ---------- Наушники (только в Android-приложении) ---------- */
export function updateDeviceChip() {
  const d = ui.pb?.device;
  // Наушники показываем, только когда музыка играет на этом телефоне
  const h = hp.cur && (!d || d.type === 'Smartphone' || d.id === local.deviceId) ? hp.cur : null;
  setIcon($('#deviceIcon'), h ? (/buds|pods|wf-|ear/i.test(h.name) ? 'earbuds' : 'headphones') : 'speaker');
  $('#deviceName').textContent = h ? headphonesLabel(h) : d && d.id === local.deviceId ? 'Aura' : d?.name ? cleanDeviceName(d.name) : 'Устройство';
  $('#btnDevices').classList.toggle('low', !!h && h.battery != null && h.battery <= 15);
}

/* ---------- Шумоподавление Sony (только в приложении) ---------- */
const SONY_MODES = [['nc', 'Шумодав'], ['ambient', 'Звуковой фон'], ['off', 'Выкл']];

// Кнопку подсвечиваем сразу, не дожидаясь наушников; при ошибке вернём как было
export function sonyAsk(mode = '', level = 0, voice = '') {
  sony.busy = true;
  sony.before = sony.state;
  if (mode) sony.state = { ...sony.state, mode, ...(level ? { level } : {}), ...(voice ? { voice: voice === '1' } : {}) };
  sony.render?.();
  NATIVE.sony(mode, level, voice);
}

export function sonyCard() {
  const card = el('div', { class: 'settings-card sony-card' });
  sony.render = () => {
    const st = sony.state;
    const modes = el('div', { class: 'tabs' });
    for (const [v, label] of SONY_MODES) {
      modes.append(el('button', {
        class: 'tab' + (st?.mode === v ? ' active' : ''), type: 'button', disabled: sony.busy,
        onclick: () => sonyAsk(v, st?.level || 0, ''),
      }, label));
    }
    const parts = [
      el('h3', {}, cleanDeviceName(hp.cur?.name) + (sony.busy ? ' · …' : '')),
      el('p', {}, sony.busy ? 'Связываюсь с наушниками…' : 'Режим шума'),
      modes,
    ];
    if (st?.mode === 'ambient') {
      const range = el('input', { type: 'range', class: 'range', min: 1, max: 20, value: st.level || 10 });
      range.addEventListener('change', () => sonyAsk('ambient', Number(range.value), ''));
      parts.push(el('p', { style: 'margin-top:12px' }, 'Сколько слышно вокруг'), range,
        switchRow('Фокус на голосе', !!st.voice, (on) => sonyAsk('ambient', st.level || 10, on ? '1' : '0')));
    }
    parts.push(...sonyExtraParts());
    card.replaceChildren(...parts);
  };
  // Сами не подключаемся: каждое подключение отбирает наушники у Sony Sound Connect.
  // Показываем последний известный режим, а к наушникам идём только по нажатию.
  if (!sony.state) sony.state = store.get('sony');
  if (!headset.extra) headset.extra = store.get('sonyExtra');
  sony.render();
  return card;
}

/* ---------- Эквалайзер и настройки Sony, Galaxy Buds (только в приложении) ---------- */
const SONY_EQ = [[0x00, 'Выкл'], [0x16, 'Басы'], [0x10, 'Яркий'], [0x11, 'Бодрый'], [0x12, 'Мягкий'], [0x13, 'Спокойный'],
  [0x14, 'Вокал'], [0x15, 'Высокие'], [0x17, 'Речь'], [0xa0, 'Вручную']];
const SONY_BANDS = ['Clear Bass', '400 Гц', '1 кГц', '2.5 кГц', '6.3 кГц', '16 кГц'];

export function headsetCmd(cmd) {
  headset.busy = true;
  sony.render?.();
  buds.render?.();
  NATIVE.headset(JSON.stringify(cmd));
}

// Эквалайзер и переключатели для карточки Sony
export function sonyExtraParts() {
  const x = headset.extra;
  if (!x) {
    return [el('button', { class: 'btn-ghost', type: 'button', disabled: headset.busy, onclick: () => headsetCmd({ op: 'read' }) },
      headset.busy ? 'Читаю настройки…' : 'Эквалайзер и настройки')];
  }
  const parts = [];
  if (x.eq) {
    const eq = el('div', { class: 'tabs' });
    for (const [code, label] of SONY_EQ) {
      eq.append(el('button', {
        class: 'tab' + (x.eq.preset === code ? ' active' : ''), type: 'button', disabled: headset.busy,
        onclick: () => {
          x.eq.preset = code;
          headsetCmd(code === 0xa0 ? { op: 'eq', bands: x.eq.bands } : { op: 'eq', preset: code });
        },
      }, label));
    }
    parts.push(el('p', { style: 'margin-top:14px' }, 'Эквалайзер'), eq);
    if (x.eq.preset === 0xa0 && x.eq.bands?.length) {
      const names = x.eq.bands.length === SONY_BANDS.length ? SONY_BANDS : x.eq.bands.map((_, i) => `Полоса ${i + 1}`);
      x.eq.bands.forEach((v, i) => {
        const val = el('span', { class: 'band-val' }, (v > 0 ? '+' : '') + v);
        const range = el('input', { type: 'range', class: 'range', min: -10, max: 10, step: 1, value: v });
        range.addEventListener('input', () => { val.textContent = (range.value > 0 ? '+' : '') + range.value; });
        range.addEventListener('change', () => {
          x.eq.bands[i] = Number(range.value);
          headsetCmd({ op: 'eq', bands: x.eq.bands });
        });
        parts.push(el('div', { class: 'band' }, el('span', {}, names[i]), val), range);
      });
    }
  }
  const flag = (key, label) => {
    if (key in x) parts.push(switchRow(label, !!x[key], (on) => { x[key] = on; headsetCmd({ op: key, on }); }));
  };
  flag('pause', 'Пауза, когда снимаешь наушники');
  flag('stc', 'Speak-to-Chat: пауза, когда начинаешь говорить');
  flag('apo', 'Выключаться, когда наушники сняты');
  parts.push(el('button', { class: 'btn-ghost', type: 'button', disabled: headset.busy, onclick: () => headsetCmd({ op: 'read' }) },
    headset.busy ? 'Связываюсь…' : 'Обновить из наушников'));
  return parts;
}

/* Galaxy Buds: шумоподавление и эквалайзер. Наушники не сообщают текущий режим,
   поэтому показываем последний выбранный в Aura. */
const BUDS_MODES = [['nc', 'Шумодав'], ['ambient', 'Звуковой фон'], ['off', 'Выкл']];
const BUDS_EQ = [[-1, 'Выкл'], [0, 'Басы'], [1, 'Мягкий'], [2, 'Динамичный'], [3, 'Чистый'], [4, 'Высокие']];

export function budsCard() {
  const card = el('div', { class: 'settings-card' });
  const st = store.get('buds') || {};
  buds.render = () => {
    const chips = (list, key, op) => {
      const wrap = el('div', { class: 'tabs' });
      for (const [v, label] of list) {
        wrap.append(el('button', {
          class: 'tab' + (st[key] === v ? ' active' : ''), type: 'button', disabled: headset.busy,
          onclick: () => {
            st[key] = v;
            store.set('buds', st);
            headsetCmd(op === 'anc' ? { op, mode: v } : { op, preset: v });
          },
        }, label));
      }
      return wrap;
    };
    card.replaceChildren(
      el('h3', {}, cleanDeviceName(hp.cur?.name) + (headset.busy ? ' · …' : '')),
      el('p', {}, headset.busy ? 'Связываюсь с наушниками…' : 'Режим шума'),
      chips(BUDS_MODES, 'mode', 'anc'),
      el('p', { style: 'margin-top:14px' }, 'Эквалайзер'),
      chips(BUDS_EQ, 'eq', 'eq'));
  };
  buds.render();
  return card;
}

/* ---------- Обновления внутри Aura (только в приложении) ---------- */
export function checkUpdate(manual) {
  upd.manual = manual;
  NATIVE.checkUpdate();
}

export function startUpdate() {
  if (!upd.info?.url || upd.pct != null) return;
  if (!NATIVE.canInstall()) {
    toast('Разреши Aura устанавливать приложения и нажми «Обновить» ещё раз');
    NATIVE.openInstallSettings();
    return;
  }
  upd.pct = 0;
  updateBanner();
  upd.render?.();
  NATIVE.installUpdate(upd.info.url);
}

export function updateLabel() {
  if (upd.pct == null) return `Обновить до ${upd.info.version}`;
  return upd.pct >= 100 ? 'Устанавливаю…' : `Скачиваю ${upd.pct}%`;
}

export function updateBanner() {
  let b = $('#updBanner');
  const show = !!upd.info?.available && !upd.hidden && !!app.api;
  if (!show) { b?.remove(); return; }
  if (!b) {
    b = el('div', { id: 'updBanner', class: 'upd-banner' },
      el('button', { class: 'upd-main', type: 'button', onclick: startUpdate }),
      el('button', { class: 'upd-close', type: 'button', 'aria-label': 'Скрыть', html: icon('close'), onclick: () => { upd.hidden = true; updateBanner(); } }));
    document.body.append(b);
  }
  b.querySelector('.upd-main').textContent = upd.pct == null ? `Вышла Aura ${upd.info.version} — обновить` : updateLabel();
}

export function updateCard() {
  const card = el('div', { class: 'settings-card' });
  upd.render = () => {
    if (!card.isConnected && upd.info) { upd.render = null; return; }
    const i = upd.info;
    card.replaceChildren(
      el('h3', {}, 'Обновления'),
      el('p', {}, i?.current ? `Установлена Aura ${i.current}.` : 'Проверяю версию…'),
      i?.available
        ? el('button', { class: 'btn-primary', type: 'button', onclick: startUpdate, html: icon('download') + updateLabel() })
        : el('button', { class: 'btn-ghost', type: 'button', onclick: () => checkUpdate(true) }, 'Проверить обновления'));
  };
  upd.render();
  if (!upd.info) checkUpdate(false);
  return card;
}

// Карточка в Now Bar через интернет — без доступа к уведомлениям
export function nowBarApiCard() {
  return el('div', { class: 'settings-card' },
    el('h3', {}, 'Aura в Now Bar и шторке'),
    el('p', {}, 'Своя карточка с треком и кнопками: нажатие открывает Aura, а не Spotify. Пока играет музыка, Aura раз в 10 секунд спрашивает у Spotify, что играет, — поэтому смена трека появляется с небольшой задержкой, а батарея тратится чуть больше.'),
    switchRow('Показывать карточку Aura', NATIVE.getNowBar(), (on) => NATIVE.setNowBar(on)),
    el('p', { style: 'margin-top:12px' }, 'Чтобы карточек не было две, выключи у Spotify уведомления о воспроизведении. Музыка продолжит играть.'),
    el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openSpotifyNotifications() }, 'Уведомления Spotify'));
}

/* ---------- Карточка Aura в Now Bar (только в приложении) ---------- */
export function nowBarCard() {
  const card = el('div', { class: 'settings-card' });
  const draw = () => {
    const access = NATIVE.mediaAccess();
    const parts = [
      el('h3', {}, 'Aura в Now Bar и шторке'),
      el('p', {}, 'Карточка с треком и кнопками от имени Aura: нажатие открывает Aura, а не Spotify. Виджет тоже начнёт обновляться мгновенно.'),
    ];
    if (!access) {
      parts.push(
        el('ol', {},
          el('li', {}, 'Нажми «Дать доступ» и включи Aura в списке «Доступ к уведомлениям».'),
          el('li', {}, 'Если переключатель серый и пишет «Ограниченная настройка»: «Сведения о приложении» → ⋮ сверху → «Разрешить ограниченные настройки», потом снова «Дать доступ».')),
        el('button', { class: 'btn-primary', type: 'button', onclick: () => NATIVE.openMediaAccess() }, 'Дать доступ'),
        el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openAppInfo() }, 'Сведения о приложении'));
    } else {
      parts.push(
        switchRow('Показывать карточку Aura', NATIVE.getMirror(), (on) => NATIVE.setMirror(on)),
        el('p', { style: 'margin-top:12px' }, 'Чтобы карточек не было две, скрой карточку Spotify: в настройках уведомлений Spotify выключи уведомления о воспроизведении. Музыка продолжит играть.'),
        el('button', { class: 'btn-ghost', type: 'button', onclick: () => NATIVE.openSpotifyNotifications() }, 'Уведомления Spotify'));
    }
    card.replaceChildren(...parts);
  };
  draw();
  // Вернулись из настроек Android — показываем актуальное состояние
  const onVisible = () => {
    if (!card.isConnected) { document.removeEventListener('visibilitychange', onVisible); return; }
    if (!document.hidden) draw();
  };
  document.addEventListener('visibilitychange', onVisible);
  return card;
}

/* ---------- Будильник (только в приложении) ---------- */
const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export function untilText(ms) {
  const min = Math.max(1, Math.round((ms - Date.now()) / 60000));
  const h = Math.floor(min / 60), m = min % 60;
  return 'Прозвенит через ' + (h ? `${h} ${plural(h, 'час', 'часа', 'часов')} ` : '') + `${m} мин`;
}

export function alarmCard() {
  const a = JSON.parse(NATIVE.getAlarm());
  const info = el('p', { style: 'margin-top:10px' });
  const save = () => {
    const next = Number(NATIVE.setAlarm(JSON.stringify(a)));
    info.textContent = a.enabled ? (next ? untilText(next) : 'Выбери хотя бы один день') : 'Выключен';
  };
  const pad = (n) => String(n).padStart(2, '0');

  const time = el('input', { type: 'time', class: 'time-input', value: `${pad(a.hour)}:${pad(a.minute)}` });
  time.addEventListener('change', () => {
    const [h, m] = time.value.split(':').map(Number);
    if (Number.isNaN(h)) return;
    a.hour = h; a.minute = m;
    save();
  });

  const days = el('div', { class: 'tabs' });
  DAYS.forEach((d, i) => {
    const n = i + 1;
    const b = el('button', { class: 'tab' + (a.days.includes(n) ? ' active' : ''), type: 'button' }, d);
    b.addEventListener('click', () => {
      a.days = a.days.includes(n) ? a.days.filter((x) => x !== n) : [...a.days, n].sort();
      b.classList.toggle('active', a.days.includes(n));
      save();
    });
    days.append(b);
  });

  const pick = el('select', { class: 'select' }, el('option', { value: '' }, 'Что играло последним'));
  const addOpt = (uri, name) => pick.append(el('option', { value: uri, selected: uri === a.uri }, name));
  if (a.uri) addOpt(a.uri, a.name || 'Выбранный плейлист');
  (async () => {
    try {
      const me = await getMe();
      const liked = `spotify:user:${me.id}:collection`;
      if (liked !== a.uri) addOpt(liked, 'Любимые треки');
      const page = await app.api.playlists(0);
      for (const p of page.items || []) if (p && p.uri !== a.uri) addOpt(p.uri, p.name);
    } catch {}
  })();
  pick.addEventListener('change', () => {
    a.uri = pick.value;
    a.name = pick.value ? pick.selectedOptions[0].textContent : '';
    save();
  });

  const vol = el('input', { type: 'range', class: 'range', min: 10, max: 100, step: 5, value: a.volume });
  vol.addEventListener('change', () => { a.volume = Number(vol.value); save(); });

  const card = el('div', { class: 'settings-card' },
    el('h3', {}, 'Будильник с музыкой'),
    el('p', {}, (settings.playInAura ? 'Включит музыку прямо в Aura' : 'Включит музыку в Spotify на этом телефоне') +
      ' и плавно прибавит громкость за минуту. Если музыка не заиграет — зазвенит обычный будильник.'),
    switchRow('Включён', a.enabled, (on) => { a.enabled = on; save(); }),
    time, days,
    el('p', { style: 'margin-top:12px' }, 'Что играть'), pick,
    switchRow('Перемешать', a.shuffle, (on) => { a.shuffle = on; save(); }),
    el('p', { style: 'margin-top:12px' }, 'Громкость'), vol,
    info);
  info.textContent = a.enabled ? 'Включён' : 'Выключен';
  if (a.enabled) save();
  return card;
}

/* ---------- Обои под музыку (Android) ---------- */
export function wallCard() {
  const w = JSON.parse(NATIVE.getWall());
  const save = () => NATIVE.setWall(JSON.stringify(w));
  return el('div', { class: 'settings-card' },
    el('h3', {}, '🖼 Обои под музыку'),
    el('p', {}, 'Обложка играющего трека на экране телефона — меняется вместе с песней.'),
    switchRow('Менять обои', !!w.on, (on) => { w.on = on; save(); if (on) toast('Обои поменяются на следующем треке или прямо сейчас'); }),
    chipGroup([['lock', 'Экран блокировки'], ['home', 'Рабочий стол'], ['both', 'Оба']], w.target || 'lock', (v) => { w.target = v; save(); }));
}

/* ---------- В машине: свой плейлист, когда подключился Bluetooth машины (Android) ---------- */
export function carCard() {
  const auto = JSON.parse(NATIVE.getAuto());
  const car = auto.car || {};
  const save = () => { auto.car = car; NATIVE.setAuto(JSON.stringify(auto)); };
  let devices = [];
  try { devices = JSON.parse(NATIVE.bondedAudio?.() || '[]'); } catch {}
  const devSel = el('select', { class: 'select' }, el('option', { value: '' }, 'Выбери Bluetooth машины'),
    ...devices.map((d) => el('option', { value: d.address, selected: d.address === car.address }, cleanDeviceName(d.name))));
  devSel.addEventListener('change', () => { car.address = devSel.value; car.name = devSel.selectedOptions[0].textContent; save(); });
  const pick = el('select', { class: 'select' }, el('option', { value: '' }, 'Продолжить, что играло'));
  if (car.uri) pick.append(el('option', { value: car.uri, selected: true }, car.uriName || 'Выбранный плейлист'));
  (async () => {
    try {
      const me = await getMe();
      const liked = `spotify:user:${me.id}:collection`;
      if (liked !== car.uri) pick.append(el('option', { value: liked }, 'Любимые треки'));
      for (const p of ((await app.api.playlists(0))?.items || []).filter(Boolean)) if (p.uri !== car.uri) pick.append(el('option', { value: p.uri }, p.name));
    } catch {}
  })();
  pick.addEventListener('change', () => { car.uri = pick.value; car.uriName = pick.value ? pick.selectedOptions[0].textContent : ''; save(); });
  return el('div', { class: 'settings-card' },
    el('h3', {}, '🚗 В машине'),
    el('p', {}, 'Сел в машину — телефон подключился к её Bluetooth, и сразу играет выбранный плейлист вперемешку.'),
    switchRow('Включать музыку в машине', !!car.on, (on) => { car.on = on; save(); }),
    devSel, el('p', { style: 'margin-top:12px' }, 'Что играть'), pick);
}

export function initNativeBridge() {
  // Приложение вызывает это при подключении/отключении наушников и смене заряда
  window.auraHeadphones = (h) => {
    const prev = hp.cur;
    hp.cur = h?.connected ? h : null;
    const cur = hp.cur;
    if (cur && prev?.address !== cur.address) {
      hp.lowWarned = false;
      if (app.api) toast('Подключены ' + headphonesLabel(cur));
    }
    if (cur?.battery != null) {
      if (cur.battery <= 15 && !hp.lowWarned) {
        hp.lowWarned = true;
        toast(`У ${cleanDeviceName(cur.name)} осталось ${cur.battery}% — пора зарядить`);
      } else if (cur.battery > 20) hp.lowWarned = false;
    }
    updateDeviceChip();
  };

  window.auraSony = (r) => {
    sony.busy = false;
    if (r.ok) {
      sony.state = r;
      store.set('sony', r);
    } else {
      sony.state = sony.before;
      toast(r.error || 'Наушники не ответили');
    }
    sony.render?.();
  };

  // Ответы на headset(): read / eq / pause / stc / apo (Sony), anc / eq (Buds)
  window.auraHeadset = (r) => {
    headset.busy = false;
    if (!r.ok) {
      toast(r.error || 'Наушники не ответили');
    } else if (hp.cur?.buds) {
      // Buds не присылают ответ — значит, применилось как просили
    } else {
      if (r.anc) { sony.state = { ...sony.state, ...r.anc, ok: true }; store.set('sony', sony.state); }
      headset.extra = { ...headset.extra };
      for (const k of ['eq', 'pause', 'stc', 'apo']) if (k in r) headset.extra[k] = r[k];
      store.set('sonyExtra', headset.extra);
    }
    sony.render?.();
    buds.render?.();
  };

  window.auraUpdate = (r) => {
    upd.info = r;
    if (upd.manual) {
      if (r.error) toast(r.error);
      else if (!r.available) toast('У тебя последняя версия Aura');
    }
    upd.manual = false;
    updateBanner();
    upd.render?.();
  };

  window.auraUpdateProgress = (p) => {
    upd.pct = p < 0 ? null : p;
    if (p < 0) toast('Не удалось скачать обновление, попробуй ещё раз');
    updateBanner();
    upd.render?.();
  };
}
