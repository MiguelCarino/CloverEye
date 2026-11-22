import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { COVER_SELECTOR, rectFor, sameRect, usableRect, overlaps, viewState, createLane, createNativeSync } from '../ui/js/embed-model.js';
import { EMBED_HOSTS, embedFor } from '../ui/js/link-model.js';
import { createBridge, mockOptionsFromSearch } from '../ui/js/bridge.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('the Rust player opens exactly the hosts link-model.js builds embeds for', () => {
  const rs = readFileSync(new URL('../src-tauri/src/embed.rs', import.meta.url), 'utf8');
  const m = rs.match(/pub const EMBED_HOSTS: \[&str; (\d+)\] = \[([^\]]*)\];/);
  assert.ok(m, 'embed.rs declares EMBED_HOSTS');
  const rust = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  assert.equal(Number(m[1]), rust.length);
  assert.deepEqual(rust, EMBED_HOSTS.map((o) => new URL(o).host));
  assert.ok(EMBED_HOSTS.every((o) => o.startsWith('https://') && new URL(o).origin === o), 'origins, https');
  // every embed link-model.js makes passes the Rust check's host rule
  for (const u of ['https://youtu.be/dQw4w9WgXcQ', 'https://vimeo.com/76979871', 'https://streamable.com/moo2x', 'https://soundcloud.com/a/b']) {
    const src = new URL(embedFor(u).src);
    assert.equal(src.protocol, 'https:');
    assert.ok(rust.includes(src.host), src.host);
    assert.equal(src.port, '');
    assert.ok(src.pathname.length > 1);
  }
  // the Referer is the app's identifier as an https address
  const conf = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  assert.ok(rs.includes(`pub const REFERER: &str = "https://${conf.identifier}/";`));
  // the commands are declared, allowed and handled
  const build = readFileSync(new URL('../src-tauri/build.rs', import.meta.url), 'utf8');
  const caps = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  const main = readFileSync(new URL('../src-tauri/src/main.rs', import.meta.url), 'utf8');
  for (const c of ['embed_open', 'embed_place', 'embed_show', 'embed_close']) {
    assert.ok(build.includes(`"${c}"`), c);
    assert.ok(caps.permissions.includes(`allow-${c.replace('_', '-')}`), c);
    assert.ok(main.includes(`embed::${c}`), c);
  }
  // no capability reaches a remote page: the player's pages get no IPC
  for (const f of ['default.json', 'post-agent.json']) {
    const cap = JSON.parse(readFileSync(new URL(`../src-tauri/capabilities/${f}`, import.meta.url), 'utf8'));
    for (const u of cap.remote?.urls || []) assert.ok(!EMBED_HOSTS.some((o) => u.includes(new URL(o).host)), u);
  }
});

test('rects: whole CSS pixels with the page width and pixel ratio; same, usable', () => {
  const r = rectFor({ left: 16.4, top: 500.6, width: 479.5, height: 269.7 }, 1280);
  assert.deepEqual(r, { x: 16, y: 501, width: 480, height: 270, viewWidth: 1280, ratio: 1 });
  assert.deepEqual(rectFor({ x: 1, y: 2, width: 3, height: 4 }, 800.2, 1.25), { x: 1, y: 2, width: 3, height: 4, viewWidth: 800, ratio: 1.25 });
  assert.equal(rectFor(r, 1280, NaN).ratio, 1);
  assert.ok(sameRect(r, { ...r }));
  assert.ok(!sameRect(r, { ...r, viewWidth: 1024 }), 'a zoom is a change');
  // the window moved to a screen of another scale: the same CSS box, a new
  // ratio, and the view must be placed again (Windows)
  assert.ok(!sameRect(r, rectFor({ left: 16.4, top: 500.6, width: 479.5, height: 269.7 }, 1280, 1.5)), 'a new scale is a change');
  assert.ok(!sameRect(r, { ...r, y: 500 }));
  assert.ok(!sameRect(r, null) && !sameRect(null, null));
  assert.ok(usableRect(r) && !usableRect({ ...r, width: 0 }) && !usableRect(null));
});

test('overlap: more than a hairline, in either box form', () => {
  const player = { left: 16, top: 500, right: 496, bottom: 800 };
  assert.ok(overlaps(player, { x: 400, y: 700, width: 300, height: 300 }));
  assert.ok(!overlaps(player, { x: 497, y: 500, width: 300, height: 300 }), 'side by side');
  assert.ok(!overlaps(player, { left: 0, top: 0, right: 1280, bottom: 500 }), 'touching the top edge');
  assert.ok(!overlaps(player, { left: 495.5, top: 500, right: 600, bottom: 800 }), 'a hairline');
  assert.ok(overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 }));
});

test('the view shows unless the window is hidden, a modal is open or something covers it', () => {
  const player = { left: 16, top: 500, right: 496, bottom: 800 };
  assert.deepEqual(viewState({ player }), { show: true, reason: null, clip: null });
  assert.deepEqual(viewState({ player, covers: [{ box: { left: 800, top: 100, right: 1200, bottom: 700 } }] }), { show: true, reason: null, clip: null }, 'the reply form on the right');
  assert.deepEqual(viewState({ player, covers: [{ box: { left: 8, top: 300, right: 1272, bottom: 790 } }] }), { show: false, reason: 'covered', clip: null }, 'the reply form at phone width');
  assert.deepEqual(viewState({ player, covers: [{ box: { left: 500, top: 10, right: 900, bottom: 300 }, modal: true }] }), { show: false, reason: 'modal', clip: null }, 'a modal dialog anywhere');
  assert.deepEqual(viewState({ player, pageHidden: true, covers: [{ box: player, modal: true }] }), { show: false, reason: 'window', clip: null });
});

test('what reaches only an edge of the player shrinks the view to the part left clear', () => {
  const player = { left: 16, top: 500, right: 496, bottom: 800 };
  // the saved-replies pill at 360 px (probe: tray [228,714,116,30], player [17,560,326,183])
  const phone = { x: 17, y: 560, width: 326, height: 183 };
  const tray = viewState({ player: phone, covers: [{ box: { x: 228, y: 714, width: 116, height: 30 } }] });
  assert.equal(tray.show, true, 'a saved reply does not hide the player');
  assert.deepEqual(tray.clip, { left: 17, top: 560, right: 343, bottom: 714, width: 326, height: 154 });
  // the folded reply form at 800 px (composer--min [444,710,340,34], player [17,474,478,269])
  const folded = viewState({ player: { x: 17, y: 474, width: 478, height: 269 }, covers: [{ box: { x: 444, y: 710, width: 340, height: 34 } }] });
  assert.equal(folded.show, true, 'a folded draft does not hide the player');
  assert.deepEqual([folded.clip.top, folded.clip.bottom, folded.clip.left, folded.clip.right], [474, 743, 17, 444]);
  // a hover preview over the player's right side at 1280 px: the left part stays
  const side = viewState({ player: { x: 17, y: 474, width: 478, height: 269 }, covers: [{ box: { x: 448, y: 239, width: 820, height: 461 } }] });
  assert.equal(side.show, true);
  assert.deepEqual([side.clip.left, side.clip.right, side.clip.top, side.clip.bottom], [17, 448, 474, 743]);
  // two edges at once; then too little left: hidden
  const two = viewState({ player, covers: [{ box: { left: 440, top: 0, right: 1280, bottom: 900 } }, { box: { left: 0, top: 770, right: 1280, bottom: 900 } }] });
  assert.deepEqual([two.show, two.clip.right, two.clip.bottom], [true, 440, 770]);
  // a menu over a good part of it (half left clear): hidden, not squeezed
  assert.equal(viewState({ player, covers: [{ box: { left: 40, top: 560, right: 240, bottom: 680 } }] }).show, false);
  assert.deepEqual(viewState({ player, covers: [{ box: { left: 100, top: 400, right: 1280, bottom: 900 } }] }), { show: false, reason: 'covered', clip: null }, 'over most of it');
  assert.deepEqual(viewState({ player, covers: [{ box: { left: 100, top: 550, right: 400, bottom: 750 } }] }), { show: false, reason: 'covered', clip: null }, 'in its middle');
});

test('what can cover the player: dialogs, menus and the layers above it in app.css', () => {
  const css = readFileSync(new URL('../ui/css/app.css', import.meta.url), 'utf8');
  const z = (sel) => Number(css.match(new RegExp(`\\n\\${sel} \\{[^}]*?z-index: (\\d+)`))?.[1]);
  const player = z('.embed-player');
  assert.equal(player, 700);
  for (const sel of ['.splash', '.menu', '.pastas', '.gallery', '.hover-preview', '.quote-preview', '.composer', '.reply-tray']) {
    assert.ok(COVER_SELECTOR.split(', ').includes(sel), sel);
    assert.ok(z(sel) > player, `${sel} is above the player`);
  }
  for (const sel of ['dialog[open]', '[role="dialog"]', '[role="menu"]']) assert.ok(COVER_SELECTOR.includes(sel), sel);
  assert.ok(z('.toast') < player && !COVER_SELECTOR.includes('.toast'), 'the toast sits under the player');
});

/** A fake core: every call recorded; each answers after `ms`. */
function fakeNative({ ms = 0, failOpen = false } = {}) {
  const calls = [];
  const wait = () => new Promise((r) => setTimeout(r, ms));
  return {
    calls,
    open: async (src, rect) => {
      calls.push(['open', src, rect]);
      await wait();
      if (failOpen) throw new Error('refused');
    },
    place: async (rect) => {
      calls.push(['place', rect]);
      await wait();
    },
    show: async (v) => {
      calls.push(['show', v]);
      await wait();
    },
    close: async () => {
      calls.push(['close']);
      await wait();
    },
  };
}

const R = (y, w = 480, vw = 1280) => ({ x: 16, y, width: w, height: 270, viewWidth: vw });

test('native sync: open first, then only changes, the last asked for, one call at a time', async () => {
  const n = fakeNative({ ms: 5 });
  const s = createNativeSync(n);
  s.open('https://www.youtube-nocookie.com/embed/x', R(500));
  // asked for while the open is under way: only the last place goes out
  s.want({ rect: R(500), show: true });
  s.want({ rect: R(490) });
  s.want({ rect: R(480) });
  await s.want({ rect: R(470) });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(n.calls[0], ['open', 'https://www.youtube-nocookie.com/embed/x', R(500)]);
  assert.deepEqual(n.calls.slice(1), [['place', R(470)]]);
  assert.ok(s.isOpen());
  // the same place again: nothing; a hide and a show: in order
  await s.want({ rect: R(470), show: true });
  await s.want({ show: false });
  await s.want({ show: false });
  await s.want({ show: true });
  assert.deepEqual(n.calls.slice(2), [['show', false], ['show', true]]);
  // a zoom changes the rect
  await s.want({ rect: R(470, 480, 1024) });
  assert.deepEqual(n.calls.at(-1), ['place', R(470, 480, 1024)]);
  // closed: one close, nothing after
  await s.close();
  await s.close();
  await s.want({ rect: R(100), show: false });
  assert.deepEqual(n.calls.at(-1), ['close']);
  assert.equal(n.calls.filter((c) => c[0] === 'close').length, 1);
  assert.ok(!s.isOpen());
});

test('native sync: closed before the open answers, the close still comes last', async () => {
  const n = fakeNative({ ms: 10 });
  const s = createNativeSync(n);
  s.open('https://player.vimeo.com/video/1', R(500));
  await new Promise((r) => setTimeout(r, 1)); // the open is under way
  s.want({ show: false });
  await s.close();
  assert.deepEqual(n.calls.map((c) => c[0]), ['open', 'close']);
  // closed in the same turn as it was asked for: it never opens
  const q = fakeNative();
  const t = createNativeSync(q);
  t.open('https://player.vimeo.com/video/1', R(500));
  await t.close();
  assert.deepEqual(q.calls.map((c) => c[0]), ['close']);
});

test('native sync: an open that fails is reported once; nothing is placed after it', async () => {
  const n = fakeNative({ failOpen: true });
  const errors = [];
  const s = createNativeSync(n, { onError: (e, op) => errors.push([op, e.message]) });
  await s.open('https://streamable.com/e/x', R(500));
  await s.want({ rect: R(400), show: false });
  assert.deepEqual(errors, [['open', 'refused']]);
  assert.deepEqual(n.calls.map((c) => c[0]), ['open']);
  assert.ok(!s.isOpen());
  await s.close();
  assert.deepEqual(n.calls.map((c) => c[0]), ['open', 'close']);
});

test('native sync: players share a lane; a replaced one is left for the next open', async () => {
  const n = fakeNative({ ms: 5 });
  const lane = createLane();
  const a = createNativeSync(n, { lane });
  a.open('https://www.youtube-nocookie.com/embed/a', R(500));
  a.want({ rect: R(400), show: false });
  await new Promise((r) => setTimeout(r, 1)); // its open is under way
  // another Embed: the first stops without a close (the core replaces its
  // view); what it had under way still goes before the new open
  a.abandon();
  const b = createNativeSync(n, { lane });
  await b.open('https://player.vimeo.com/video/1', R(500));
  await a.want({ rect: R(1) });
  assert.deepEqual(n.calls.map((c) => c[0] + (c[0] === 'open' ? ` ${c[1].split('/')[2]}` : '')), ['open www.youtube-nocookie.com', 'open player.vimeo.com']);
  assert.ok(!a.isOpen() && b.isOpen());
  // a failed call does not stop the lane
  const order = [];
  const run = createLane();
  run(async () => {
    order.push(1);
    throw new Error('x');
  }, () => order.push('err'));
  await run(async () => order.push(2));
  assert.deepEqual(order, [1, 'err', 2]);
});

test('bridge: the app calls the embed commands; the browser plays a frame unless asked to pretend', async () => {
  const calls = [];
  const b = createBridge({ tauri: { core: { invoke: async (cmd, args) => (calls.push([cmd, args]), null) } }, storage: memoryStorage() });
  await b.embed.open('https://www.youtube-nocookie.com/embed/x?autoplay=1', R(500));
  await b.embed.place(R(400));
  await b.embed.show(0);
  await b.embed.close();
  assert.deepEqual(calls, [
    ['embed_open', { src: 'https://www.youtube-nocookie.com/embed/x?autoplay=1', rect: R(500) }],
    ['embed_place', { rect: R(400) }],
    ['embed_show', { visible: false }],
    ['embed_close', undefined],
  ]);
  assert.equal(createBridge({ storage: memoryStorage() }).embed, null, 'the mock plays a frame');
  assert.deepEqual(mockOptionsFromSearch('?mock-embed=native'), { embed: 'native' });
  const m = createBridge({ storage: memoryStorage(), mock: { embed: 'native' } });
  await m.embed.open('https://streamable.com/e/x', R(1));
  await m.embed.show(false);
  await m.embed.close();
  assert.deepEqual(globalThis.__ceEmbedCalls, [['open', { src: 'https://streamable.com/e/x', rect: R(1) }], ['show', false], ['close']]);
  const f = createBridge({ storage: memoryStorage(), mock: { embed: 'native-fail' } });
  await assert.rejects(() => f.embed.open('https://streamable.com/e/x', R(1)));
});
