// The embed player (embeds.js, embed-model.js) with the mock bridge. With
// ?mock-embed=native the mock stands in for the app's own view (embed.rs):
// nothing loads, every call is recorded, and the checks are the page's
// side of it: the box where the frame was, the view opened over that box,
// moved when the window changes, hidden (with a note) while a dialog or the
// reply form is over the player and shown again after, closed by Close,
// Esc and the Embed button (a toggle), the focus back on the button. What
// reaches only an edge of the player (a saved reply's pill at 360/390 px,
// the folded reply form at 800 px) shrinks the view instead of hiding it;
// hover previews keep clear of it; a post's video in full screen hides it;
// its bottom corners are square. Then
// a refused open (the note says so), the browser's own frame (?mock-links
// alone: the frame asks only an embed host, which the e2e refuses), and the
// player at 360, 390 and 1280 px in both themes (no page scroll sideways,
// no console errors, nothing from outside).
// usage: SHOTS_DIR=dir node tests/e2e/embeds.mjs
// Playwright is not a dependency of this repo: point PLAYWRIGHT at its index.mjs.
const pw = await import(process.env.PLAYWRIGHT || 'playwright');
import { BASE, serveUi } from './serve.mjs';
import { mkdirSync } from 'node:fs';

const OUT = process.env.SHOTS_DIR || '';
if (OUT) mkdirSync(OUT, { recursive: true });

const results = [];
let failures = 0;
function check(name, cond, extra = '') {
  results.push(`${cond ? 'PASS' : 'FAIL'} ${name}${extra !== '' ? ` (${extra})` : ''}`);
  if (!cond) failures++;
}

const SETTINGS = { schema: 1, setupVersion: 3, completedAt: '2026-11-11T00:00:00.000Z', favourites: ['g'], theme: 'dark', watch: { intervalSec: 60 } };
const SAVED = [{ id: 'r1', board: 'g', thread: 500010, com: 'a reply kept for later', at: 1763800000000 }];
const seed = ([s, saved]) => {
  try {
    localStorage.setItem('clovereye.settings', JSON.stringify(s));
    if (saved) localStorage.setItem('clovereye-saved-replies', JSON.stringify(saved));
  } catch {}
};

const browser = await pw.chromium.launch();

async function open({ viewport = { width: 1280, height: 800 }, settings = SETTINGS, query = 'mock-delay=0&mock-links&mock-embed=native', saved = null } = {}) {
  const ctx = await browser.newContext({ viewport });
  const outside = await serveUi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(seed, [settings, saved]);
  const hash = `#panes=${encodeURIComponent(JSON.stringify([{ kind: 'thread', board: 'g', no: 500010 }]))}`;
  await page.goto(`${BASE}index.html?${query}${hash}`);
  await page.waitForSelector('[data-pane="0"] button[data-embed-src]');
  await settle(page, 200);
  return { ctx, page, outside, errors };
}

const settle = (page, ms = 150) => page.waitForTimeout(ms);
const calls = (page) => page.evaluate(() => JSON.parse(JSON.stringify(globalThis.__ceEmbedCalls || [])));
const boxRect = (page) =>
  page.evaluate(() => {
    const b = document.querySelector('.embed-player__view')?.getBoundingClientRect();
    return b ? { x: Math.round(b.left), y: Math.round(b.top), width: Math.round(b.width), height: Math.round(b.height), viewWidth: Math.round(innerWidth), ratio: Math.round(devicePixelRatio * 1000) / 1000 } : null;
  });
const rectOf = (page, sel) =>
  page.evaluate((s) => {
    const e = document.querySelector(s);
    const r = e?.getBoundingClientRect();
    return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
  }, sel);
const apart = (a, b) => Boolean(a && b) && (a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);
const asEdges = (r) => r && { left: r.x, top: r.y, right: r.x + r.width, bottom: r.y + r.height };
const lastPlace = (list) => [...list].reverse().find((c) => c[0] === 'place' || c[0] === 'open');
const placed = (c) => (c?.[0] === 'open' ? c[1].rect : c?.[1]);
const lastShow = (list) => {
  const s = [...list].reverse().find((c) => c[0] === 'show');
  return s ? s[1] : true; // the view starts shown
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);
const note = (page) => page.evaluate(() => {
  const n = document.querySelector('.embed-player__note');
  return n && !n.hidden ? n.textContent : '';
});
const active = (page) => page.evaluate(() => document.activeElement?.dataset?.key || document.activeElement?.className || document.activeElement?.tagName || '');

// ------------------------------------------------- the app's view, placed
{
  const { ctx, page, outside, errors } = await open();
  const yt = page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first();
  await yt.click();
  await page.waitForSelector('.embed-player');
  await settle(page, 250);
  check('a box takes the frame’s place, no frame', (await page.locator('.embed-player__view').count()) === 1 && (await page.locator('.embed-player iframe').count()) === 0);
  let list = await calls(page);
  const r0 = await boxRect(page);
  check('the view opens with the player’s address', list[0]?.[0] === 'open' && /^https:\/\/www\.youtube-nocookie\.com\/embed\//.test(list[0][1].src), JSON.stringify(list[0]));
  check('…over the box, in CSS pixels with the page width', same(placed(lastPlace(list)), r0), `${JSON.stringify(placed(lastPlace(list)))} vs ${JSON.stringify(r0)}`);
  check('the box is 16:9 under the bar, in the lower left', r0 && Math.abs(r0.width / r0.height - 16 / 9) < 0.02 && r0.x >= 16 && r0.y + r0.height <= 800 - 16 + 1, JSON.stringify(r0));
  check('the Embed button says it is playing', (await yt.getAttribute('aria-pressed')) === 'true');
  check('the box has a name for screen readers', /Embedded player from YouTube/.test((await page.getAttribute('.embed-player__view', 'aria-label')) || ''));
  check('no hide while nothing covers it', lastShow(list) === true && (await note(page)) === '');
  const opens = list.filter((c) => c[0] === 'open').length;

  // the window changes: the view follows its box
  await page.setViewportSize({ width: 1000, height: 650 });
  await settle(page, 300);
  list = await calls(page);
  const r1 = await boxRect(page);
  check('a smaller window: the view moves with the box', same(placed(lastPlace(list)), r1) && !same(r0, r1), `${JSON.stringify(placed(lastPlace(list)))} vs ${JSON.stringify(r1)}`);
  const n = list.length;
  await settle(page, 1300);
  check('nothing is sent while nothing changes', (await calls(page)).length === n, `${(await calls(page)).length} vs ${n}`);

  // a modal dialog anywhere: hidden, the box says why; shown after
  await page.evaluate(() => {
    const d = document.createElement('dialog');
    d.id = 'e2e-dialog';
    d.textContent = 'A dialog';
    document.body.append(d);
    d.showModal();
  });
  await settle(page, 250);
  list = await calls(page);
  check('a dialog open: the view hides', lastShow(list) === false);
  check('…and the box says why', (await note(page)) === 'Player hidden while this is open', await note(page));
  await page.evaluate(() => document.getElementById('e2e-dialog').close());
  await settle(page, 250);
  list = await calls(page);
  check('the dialog closed: the view shows again, the note goes', lastShow(list) === true && (await note(page)) === '');

  // a menu that does not reach the player leaves it shown
  await page.evaluate(() => {
    const m = document.createElement('div');
    m.className = 'menu';
    m.id = 'e2e-menu';
    m.style.cssText = 'position:fixed;right:10px;top:60px;width:200px;height:120px';
    document.body.append(m);
  });
  await settle(page, 250);
  check('a menu away from the player: still shown', lastShow(await calls(page)) === true);
  await page.evaluate(() => (document.getElementById('e2e-menu').style.cssText = 'position:fixed;left:40px;bottom:40px;width:200px;height:120px'));
  await settle(page, 250);
  check('the menu over the player: hidden', lastShow(await calls(page)) === false);
  await page.evaluate(() => document.getElementById('e2e-menu').remove());
  await settle(page, 250);
  check('the menu gone: shown', lastShow(await calls(page)) === true);

  // the thread updates (its pane is drawn anew): the player and its view stay
  const before = (await calls(page)).filter((c) => c[0] === 'open' || c[0] === 'close').length;
  await page.locator('[data-pane="0"] [data-key$="refresh"]').first().click();
  await settle(page, 600);
  check('a thread update keeps the player and its view', (await page.locator('.embed-player').count()) === 1 && (await calls(page)).filter((c) => c[0] === 'open' || c[0] === 'close').length === before);

  // Esc in the player's bar closes; the focus goes back to its button
  await page.focus('.embed-player [data-key="embed-open"]');
  await page.keyboard.press('Escape');
  await settle(page, 200);
  list = await calls(page);
  check('Esc in the bar closes the player and its view', (await page.locator('.embed-player').count()) === 0 && list.at(-1)?.[0] === 'close');
  check('the focus is back on the Embed button', (await page.evaluate(() => document.activeElement?.matches('button[data-embed-src]'))) === true, await active(page));
  check('the Embed button says it stopped', (await yt.getAttribute('aria-pressed')) === 'false');
  check('nothing is sent after the close', (await calls(page)).length === list.length);

  // the Embed button toggles; the Close button closes; one view at a time
  await yt.click();
  await settle(page, 200);
  check('Embed again: a new view', (await calls(page)).filter((c) => c[0] === 'open').length === opens + 1);
  const other = page.locator('[data-pane="0"] button[data-embed-src^="https://player.vimeo.com/"]').first();
  const was = (await calls(page)).length;
  await other.click();
  await settle(page, 200);
  list = await calls(page);
  const since = list.slice(was).map((c) => c[0]);
  // the core replaces the view (embed.rs): no close in between
  check('another Embed: the new view replaces the first, one player', since[0] === 'open' && !since.includes('close') && list.filter((c) => c[0] === 'open').at(-1)?.[1].src.startsWith('https://player.vimeo.com/') && (await page.locator('.embed-player').count()) === 1, JSON.stringify(since));
  await other.click();
  await settle(page, 150);
  check('the same Embed again closes it (a toggle)', (await page.locator('.embed-player').count()) === 0 && (await calls(page)).at(-1)?.[0] === 'close');
  await other.click();
  await settle(page, 150);
  await page.click('.embed-player [data-key="embed-close"]');
  await settle(page, 150);
  check('Close closes it', (await page.locator('.embed-player').count()) === 0 && (await calls(page)).at(-1)?.[0] === 'close');
  // Open in browser: the mock opens a tab (window.open), never loads here
  await other.click();
  await settle(page, 150);
  const popup = page.waitForEvent('popup', { timeout: 2000 }).catch(() => null);
  await page.click('.embed-player [data-key="embed-open"]');
  const p = await popup;
  // the mock opens a tab; the e2e refuses the page itself (counted as outside)
  check('Open in browser opens the post’s link', Boolean(p) && outside.some((u) => /^https:\/\/vimeo\.com\/76979871/.test(u)), outside.join(' '));
  await p?.close();
  // Esc from the page (not typing) closes it too
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Escape');
  await settle(page, 150);
  check('Esc on the page closes the player', (await page.locator('.embed-player').count()) === 0 && (await calls(page)).at(-1)?.[0] === 'close');
  check('no console errors (native)', errors.length === 0, errors.join(' | '));
  check('no outside requests (native)', outside.filter((u) => !/vimeo\.com\/76979871/.test(u)).length === 0, outside.join(' '));
  await ctx.close();
}

// ------------------------------------- the reply form over the player
{
  const { ctx, page, outside, errors } = await open({ viewport: { width: 360, height: 740 } });
  await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
  await page.waitForSelector('.embed-player');
  await settle(page, 250);
  check('360 px: shown with nothing over it', lastShow(await calls(page)) === true);
  await page.locator('[data-pane="0"] .thread .post').first().click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('r');
  await page.waitForSelector('.composer');
  await settle(page, 400);
  check('360 px: the reply form over the player hides the view', lastShow(await calls(page)) === false && (await note(page)) === 'Player hidden while this is open');
  if (OUT) await page.screenshot({ path: `${OUT}/embeds-360-reply.png` });
  await page.click('.composer [data-key="compose-close"]').catch(() => page.keyboard.press('Escape'));
  await settle(page, 400);
  const gone = (await page.locator('.composer').count()) === 0;
  check('the reply form closed: the view shows again', !gone || lastShow(await calls(page)) === true, gone ? '' : 'form still open');
  check('no console errors (reply)', errors.length === 0, errors.join(' | '));
  check('no outside requests (reply)', outside.length === 0, outside.join(' '));
  await ctx.close();
}

// ------------- what reaches an edge of the player shrinks the view instead
for (const width of [360, 390]) {
  // a reply saved for later: its small pill sits in the player's corner
  const { ctx, page, outside, errors } = await open({ viewport: { width, height: 760 }, saved: SAVED });
  await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
  await page.waitForSelector('.embed-player');
  await settle(page, 400);
  const list = await calls(page);
  const tray = await rectOf(page, '.reply-tray');
  const view = asEdges(placed(lastPlace(list)));
  const box = asEdges(await boxRect(page));
  check(`${width} px, a saved reply: the player stays shown, no note`, lastShow(list) === true && (await note(page)) === '', JSON.stringify({ show: lastShow(list), note: await note(page) }));
  check(`${width} px, a saved reply: the view stops short of its pill`, Boolean(tray) && apart(view, tray) && view.top === box.top && view.bottom < box.bottom, JSON.stringify({ view, tray, box }));
  if (OUT && width === 390) await page.screenshot({ path: `${OUT}/embeds-390-saved-reply.png` });
  check(`${width} px, a saved reply: no console errors`, errors.length === 0, errors.join(' | '));
  check(`${width} px, a saved reply: no outside requests`, outside.length === 0, outside.join(' '));
  await ctx.close();
}
{
  // the reply form folded at 800 px: its bar meets the player's corner
  const { ctx, page, errors } = await open({ viewport: { width: 800, height: 760 } });
  await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
  await page.waitForSelector('.embed-player');
  await settle(page, 250);
  await page.locator('[data-pane="0"] .thread .post').first().click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('r');
  await page.waitForSelector('.composer');
  await settle(page, 300);
  await page.locator('.composer [data-key="compose-min"]').click();
  await settle(page, 500);
  const list = await calls(page);
  const bar = await rectOf(page, '.composer');
  const view = asEdges(placed(lastPlace(list)));
  check('800 px, the reply form folded: the player stays shown', (await page.evaluate(() => document.querySelector('.composer')?.classList.contains('composer--min'))) && lastShow(list) === true && (await note(page)) === '', JSON.stringify({ show: lastShow(list), note: await note(page) }));
  check('800 px, the reply form folded: the view keeps clear of its bar', apart(view, bar), JSON.stringify({ view, bar }));
  if (OUT) await page.screenshot({ path: `${OUT}/embeds-800-folded.png` });
  check('folded: no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{
  // hover previews at 1280 px: placed clear of the view, which never hides
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: 800 } });
  await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
  await page.waitForSelector('.embed-player');
  await settle(page, 300);
  const before = (await calls(page)).length;
  const box = asEdges(await boxRect(page));
  const thumbs = page.locator('[data-pane="0"] .thread img[data-preview], [data-pane="0"] .thread [data-preview] img');
  const n = Math.min(await thumbs.count(), 6);
  const seen = [];
  for (let i = 0; i < n; i++) {
    const t = thumbs.nth(i);
    await t.scrollIntoViewIfNeeded();
    await t.hover();
    await settle(page, 400);
    seen.push(await rectOf(page, '.hover-preview:not([hidden])'));
    await page.mouse.move(1275, 300);
    await settle(page, 200);
  }
  const shows = (await calls(page)).slice(before).filter((c) => c[0] === 'show');
  const previews = seen.filter(Boolean);
  check('hover previews appeared', previews.length >= 2, `${previews.length} of ${n}`);
  check('hover previews keep clear of the view', previews.every((p) => apart(p, box)), JSON.stringify({ box, previews }));
  check('hovering thumbnails never hides the view', shows.length === 0, JSON.stringify(shows));
  // an element of the page in full screen (a post's video): the view hides
  const fs = await page.evaluate(async () => {
    const v = document.createElement('video');
    v.controls = true;
    v.id = 'e2e-fs';
    v.style.cssText = 'width:320px;height:180px;background:#333';
    document.querySelector('[data-pane="0"] .thread .post').append(v);
    try {
      await v.requestFullscreen();
    } catch (e) {
      return String(e);
    }
    return document.fullscreenElement === v;
  });
  await settle(page, 400);
  check('a post’s video in full screen hides the view', fs === true && lastShow(await calls(page)) === false, JSON.stringify({ fs, show: lastShow(await calls(page)) }));
  await page.evaluate(() => document.exitFullscreen());
  await settle(page, 400);
  check('…and it shows again when full screen ends', lastShow(await calls(page)) === true);
  await page.evaluate(() => document.getElementById('e2e-fs').remove());
  check('hover and full screen: no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ------------------------------------------------- a view that will not open
{
  const { ctx, page, errors } = await open({ query: 'mock-delay=0&mock-links&mock-embed=native-fail' });
  await page.locator('[data-pane="0"] button[data-embed-src]').first().click();
  await settle(page, 250);
  check('a refused view: the box says so', /^The player could not open here: /.test(await note(page)), await note(page));
  check('…and keeps Open in browser and Close', (await page.locator('.embed-player [data-key="embed-open"]').count()) === 1 && (await page.locator('.embed-player [data-key="embed-close"]').count()) === 1);
  check('no console errors (refused)', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// ------------------------------------------------- the browser's own frame
{
  const { ctx, page, outside, errors } = await open({ query: 'mock-delay=0&mock-links' });
  await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
  await page.waitForSelector('.embed-player iframe');
  await settle(page, 300);
  const f = await page.evaluate(() => {
    const i = document.querySelector('.embed-player iframe');
    return { src: i.src, sandbox: i.getAttribute('sandbox'), box: document.querySelectorAll('.embed-player__view').length };
  });
  check('in a browser the player is a frame, as before', /^https:\/\/www\.youtube-nocookie\.com\/embed\//.test(f.src) && f.sandbox === 'allow-scripts allow-same-origin allow-presentation' && f.box === 0, JSON.stringify(f));
  check('the frame asks only its embed host (refused here)', outside.length >= 1 && outside.every((u) => u.startsWith('https://www.youtube-nocookie.com/')), outside.join(' '));
  check('no native calls in a browser', (await calls(page)).length === 0);
  await page.keyboard.press('Escape');
  await settle(page, 150);
  check('Esc closes the frame', (await page.locator('.embed-player').count()) === 0);
  check('no console errors (frame)', errors.filter((e) => !/youtube-nocookie|ERR_FAILED|net::/.test(e)).length === 0, errors.join(' | '));
  await ctx.close();
}

// ------------------------------- 360, 390 and 1280 px, dark and light
for (const theme of ['dark', 'light']) {
  for (const width of [360, 390, 1280]) {
    const height = width < 800 ? 780 : 800;
    const { ctx, page, outside, errors } = await open({ viewport: { width, height }, settings: { ...SETTINGS, theme } });
    const tag = `${width} ${theme}`;
    await page.locator('[data-pane="0"] button[data-embed-src^="https://www.youtube-nocookie.com/"]').first().click();
    await page.waitForSelector('.embed-player');
    await settle(page, 300);
    const fit = await page.evaluate(() => {
      const r = document.querySelector('.embed-player').getBoundingClientRect();
      const b = document.querySelector('.embed-player__view').getBoundingClientRect();
      const W = document.documentElement.clientWidth;
      return { inside: r.left >= 0 && r.right <= W + 0.5 && r.bottom <= innerHeight + 0.5, box: b.width > 100 && b.height > 50 };
    });
    check(`${tag}: the player fits the window`, fit.inside && fit.box, JSON.stringify(fit));
    check(`${tag}: the view is over the box`, same(placed(lastPlace(await calls(page))), await boxRect(page)));
    const corners = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('.embed-player'));
      return [s.borderBottomLeftRadius, s.borderBottomRightRadius];
    });
    check(`${tag}: square bottom corners under the native view`, corners.every((c) => c === '0px'), corners.join(' '));
    check(`${tag}: no page scroll sideways`, !(await hScroll(page)));
    // focus rings on the bar's buttons
    await page.focus('.embed-player [data-key="embed-close"]');
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const ring = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement);
      return document.activeElement?.dataset?.key === 'embed-close' && (s.outlineStyle !== 'none' || s.boxShadow !== 'none');
    });
    check(`${tag}: the bar's buttons show the focus`, ring);
    await page.evaluate(() => {
      const d = document.createElement('dialog');
      d.textContent = 'A dialog';
      document.body.append(d);
      d.showModal();
      d.id = 'e2e-d';
    });
    await settle(page, 250);
    const shown = await page.evaluate(() => {
      const n = document.querySelector('.embed-player__note');
      return { hidden: n?.hidden, text: n?.textContent, color: n && getComputedStyle(n).color, bg: n && getComputedStyle(n.parentElement).backgroundColor };
    });
    check(`${tag}: the hidden note shows`, shown.hidden === false && shown.text === 'Player hidden while this is open' && shown.color !== shown.bg, JSON.stringify(shown));
    if (OUT) await page.screenshot({ path: `${OUT}/embeds-${width}-${theme}-hidden.png` });
    await page.evaluate(() => document.getElementById('e2e-d').close());
    await settle(page, 250);
    if (OUT) await page.screenshot({ path: `${OUT}/embeds-${width}-${theme}.png` });
    check(`${tag}: no page scroll sideways (after)`, !(await hScroll(page)));
    check(`${tag}: no console errors`, errors.length === 0, errors.join(' | '));
    check(`${tag}: no outside requests`, outside.length === 0, outside.join(' '));
    await ctx.close();
  }
}

await browser.close();
for (const r of results) console.log(r);
console.log(`${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
