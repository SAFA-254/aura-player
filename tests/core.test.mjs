import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  fmtTime, fmtLong, plural, cleanTitle, cleanDeviceName,
  headphonesLabel, sameName, pickImage, itemArtists, clamp,
} from '../js/utils.js';
import { rgbToHsl, hslToHex, buildTheme } from '../js/theme.js';
import { parseLRC } from '../js/lyrics.js';
import { DemoApi } from '../js/demo.js';
import { DEFAULT_THEME } from '../js/config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function walkJs(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) files.push(...(await walkJs(full)));
    else if (e.name.endsWith('.js')) files.push(full);
  }
  return files.sort();
}

describe('utils.js', () => {
  it('formats track durations and long durations', () => {
    assert.equal(fmtTime(0), '0:00');
    assert.equal(fmtTime(-500), '0:00');
    assert.equal(fmtTime(65_400), '1:05');
    assert.equal(fmtTime(3 * 60_000 + 9_000), '3:09');
    assert.equal(fmtLong(15 * 60_000), '15 мин');
    assert.equal(fmtLong(192 * 60_000), '3 ч 12 мин');
  });

  it('pluralizes Russian nouns accurately', () => {
    assert.equal(plural(1, 'трек', 'трека', 'треков'), 'трек');
    assert.equal(plural(2, 'трек', 'трека', 'треков'), 'трека');
    assert.equal(plural(5, 'трек', 'трека', 'треков'), 'треков');
    assert.equal(plural(11, 'трек', 'трека', 'треков'), 'треков');
    assert.equal(plural(14, 'трек', 'трека', 'треков'), 'треков');
    assert.equal(plural(21, 'трек', 'трека', 'треков'), 'трек');
    assert.equal(plural(103, 'трек', 'трека', 'треков'), 'трека');
  });

  it('cleans track titles and device names', () => {
    assert.equal(cleanTitle('Bohemian Rhapsody - Remastered 2011'), 'Bohemian Rhapsody');
    assert.equal(cleanTitle('Song Name (feat. Guest)'), 'Song Name');
    assert.equal(cleanTitle('Track – Live Version'), 'Track');
    assert.equal(cleanDeviceName('Buds3 FE пользователя Бекарыс'), 'Buds3 FE');
    assert.equal(cleanDeviceName("Bekarys's Galaxy Buds"), 'Galaxy Buds');
    assert.equal(cleanDeviceName('WH-1000XM6 (Bekarys)'), 'WH-1000XM6');
    assert.equal(cleanDeviceName(''), 'Наушники');
    assert.equal(headphonesLabel({ name: 'WH-1000XM6 (User)', battery: 84 }), 'WH-1000XM6 · 84%');
    assert.equal(headphonesLabel({ name: 'Buds3 FE', battery: null }), 'Buds3 FE');
  });

  it('handles clamp, sameName, pickImage, and itemArtists', () => {
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(-3, 0, 10), 0);
    assert.equal(clamp(42, 0, 10), 10);
    assert.equal(sameName('  Aura ', 'aura'), true);
    assert.equal(sameName('One', 'Two'), false);
    const imgs = [
      { url: 'https://img/640', width: 640 },
      { url: 'https://img/64', width: 64 },
      { url: 'https://img/300', width: 300 },
    ];
    assert.equal(pickImage(imgs, 300), 'https://img/300');
    assert.equal(pickImage(imgs, 1000), 'https://img/640');
    assert.equal(pickImage([], 300), '');
    assert.equal(itemArtists({ artists: [{ name: 'A' }, { name: 'B' }] }), 'A, B');
    assert.equal(itemArtists({ show: { name: 'Podcast' } }), 'Podcast');
  });
});

describe('theme.js', () => {
  it('converts RGB to HSL and HSL to hex consistently', () => {
    const [h, s, l] = rgbToHsl(255, 0, 0);
    assert.equal(h, 0);
    assert.equal(s, 1);
    assert.equal(l, 0.5);
    assert.equal(hslToHex(0, 1, 0.5), '#ff0000');
    assert.equal(hslToHex(0, 0, 0), '#000000');
  });

  it('builds themes for vivid, monochrome, and null palettes', () => {
    assert.deepEqual(buildTheme(null), DEFAULT_THEME);

    const mono = buildTheme({
      dominant: { h: 0.2, s: 0.05, l: 0.5 },
      vibrant: { h: 0.2, s: 0.08, l: 0.5 },
      second: { h: 0.2, s: 0.05, l: 0.3 },
    });
    assert.equal(mono.accent, '#f2f2f2');
    assert.equal(mono.onAccent, '#111111');

    const vivid = buildTheme({
      dominant: { h: 0.55, s: 0.7, l: 0.5 },
      vibrant: { h: 0.85, s: 0.8, l: 0.68 },
      second: { h: 0.6, s: 0.5, l: 0.35 },
    });
    assert.match(vivid.bg1, /^#[0-9a-f]{6}$/);
    assert.match(vivid.bg2, /^#[0-9a-f]{6}$/);
    assert.match(vivid.accent, /^#[0-9a-f]{6}$/);
    assert.match(vivid.onAccent, /^#[0-9a-f]{6}$/);
    assert.match(vivid.meta, /^#[0-9a-f]{6}$/);
  });
});

describe('lyrics.js', () => {
  it('parses standard, multi-timestamp, empty, and word-synced LRC lines', () => {
    const lrc = [
      '[ar:Artist]',
      '[00:12.50]Second line',
      '[00:05.00][00:25.25]Repeated chorus',
      '[00:15.00]',
      '[00:20.00]<00:20.00>Hello <00:20.50>world!',
    ].join('\n');

    const parsed = parseLRC(lrc);
    assert.equal(parsed.length, 5);
    assert.deepEqual(parsed.map((x) => x.t), [5000, 12500, 15000, 20000, 25250]);
    assert.equal(parsed[0].text, 'Repeated chorus');
    assert.equal(parsed[1].text, 'Second line');
    assert.equal(parsed[2].text, '');
    assert.equal(parsed[3].text, 'Hello world!');
    assert.equal(parsed[3].words.length, 2);
    assert.deepEqual(parsed[3].words[0], { t: 20000, from: 0, len: 6 });
    assert.deepEqual(parsed[3].words[1], { t: 20500, from: 6, len: 6 });
  });
});

describe('demo.js (DemoApi)', () => {
  it('supports playback, search, library saves, playlists, and lyrics', async () => {
    const api = new DemoApi();
    api._lag = async () => {};

    const me = await api.me();
    assert.equal(me.id, 'demo');

    const st0 = await api.playerState();
    assert.equal(st0.is_playing, true);
    const firstUri = st0.item.uri;

    await api.pause();
    assert.equal((await api.playerState()).is_playing, false);

    await api.play();
    assert.equal((await api.playerState()).is_playing, true);

    await api.next();
    const stNext = await api.playerState();
    assert.notEqual(stNext.item.uri, firstUri);

    await api.seek(5000);
    const stSeek = await api.playerState();
    assert.ok(stSeek.progress_ms >= 5000);

    await api.prev(); // >3s rewinds current track to 0
    assert.equal((await api.playerState()).item.uri, stNext.item.uri);
    await api.seek(100);
    await api.prev();
    assert.equal((await api.playerState()).item.uri, firstUri);

    await api.shuffle(true);
    await api.repeat('track');
    const stFlags = await api.playerState();
    assert.equal(stFlags.shuffle_state, true);
    assert.equal(stFlags.repeat_state, 'track');

    const q = await api.queue();
    assert.ok(q.queue.length > 0);

    const searchRes = await api.search('Неон');
    assert.ok(searchRes.tracks.items.length >= 1);

    await api.save('spotify:track:demo0');
    assert.deepEqual(await api.isSaved('spotify:track:demo0,spotify:track:demo1'), [true, true]);
    await api.unsave('spotify:track:demo0');
    assert.deepEqual(await api.isSaved('spotify:track:demo0'), [false]);

    const pl = await api.createPlaylist('Тестовый');
    await api.addToPlaylist(pl.id, ['spotify:track:demo0', 'spotify:track:demo1']);
    const items = await api.playlistItems(pl.id);
    assert.equal(items.items.length, 2);

    const lyr = await api.demoLyrics(st0.item);
    assert.ok(parseLRC(lyr.syncedLyrics).length > 5);
  });
});

describe('project integrity', () => {
  it('imports every ES module under js/ cleanly without TDZ or syntax errors', async () => {
    const files = await walkJs(path.join(ROOT, 'js'));
    assert.ok(files.length >= 20);
    for (const file of files) {
      await import(pathToFileURL(file).href);
    }
  });

  it('caches every js/ module and player.html in sw.js and drops legacy app.js', async () => {
    const files = await walkJs(path.join(ROOT, 'js'));
    const swSrc = await fs.readFile(path.join(ROOT, 'sw.js'), 'utf8');
    const htmlSrc = await fs.readFile(path.join(ROOT, 'index.html'), 'utf8');

    assert.equal(swSrc.includes('app.js'), false);
    assert.equal(swSrc.includes("'./player.html'"), true);

    for (const file of files) {
      const rel = './' + path.relative(ROOT, file).replace(/\\/g, '/');
      assert.ok(swSrc.includes(`'${rel}'`), `Missing ${rel} in sw.js SHELL`);
    }

    const swVer = swSrc.match(/const CACHE = 'aura-v(\d+)'/)?.[1];
    assert.ok(swVer, 'Missing aura-vNN cache version in sw.js');
    assert.ok(htmlSrc.includes(`style.css?v=${swVer}`), 'index.html style.css version mismatch');
    assert.ok(htmlSrc.includes(`<script type="module" src="js/main.js?v=${swVer}"></script>`), 'index.html module script mismatch');
  });

  it('exposes all Android WebView window.aura* callbacks', async () => {
    const combined = (await Promise.all([
      fs.readFile(path.join(ROOT, 'js/local-player.js'), 'utf8'),
      fs.readFile(path.join(ROOT, 'js/native.js'), 'utf8'),
      fs.readFile(path.join(ROOT, 'js/voice.js'), 'utf8'),
      fs.readFile(path.join(ROOT, 'js/main.js'), 'utf8'),
    ])).join('\n');

    for (const cb of [
      'window.auraHeadphones',
      'window.auraEngine',
      'window.auraVoice',
      'window.auraHeadset',
      'window.auraUpdate',
      'window.auraUpdateProgress',
      'window.auraWoke',
      'window.auraSony',
    ]) {
      assert.ok(combined.includes(cb), `Missing callback binding ${cb}`);
    }
  });
});
