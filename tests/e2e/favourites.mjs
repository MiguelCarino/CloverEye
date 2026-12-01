// The merged board, All favourites (shell.js favouritesBody, browse.js
// catalogView with `boards`), with the mock bridge (one synthetic catalog
// for every board, so the same thread numbers on each: a thread is
// board/No.): the sidebar entry with two favourites or more, every
// favourite's threads in one grid with its board on each card, no
// stickies, the search across boards, a card opening its own board's
// thread, hiding one board's card leaving the same No. on another, the
// window address, F5. Then 360, 390, 800 and 1280 px in both themes (no
// page scroll sideways, no console errors, nothing asked of other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/favourites.mjs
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

const FAVS = ['g', 'v', 'a'];
const SETTINGS = { schema: 1, setupVersion: 3, completedAt: '2026-11-11T00:00:00.000Z', favourites: FAVS, theme: 'dark', watch: { intervalSec: 10 } };

function seed(settings) {
  try {
    localStorage.setItem('clovereye.settings', JSON.stringify(settings));
  } catch {}
}

const browser = await pw.chromium.launch();

async function open(hash = '', { viewport = { width: 1280, height: 800 }, settings = SETTINGS } = {}) {
  const ctx = await browser.newContext({ viewport });
  const outside = await serveUi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(seed, settings);
  await page.goto(`${BASE}index.html?mock-delay=0${hash}`);
  return { ctx, page, outside, errors };
}

const panesHash = (list) => `#panes=${encodeURIComponent(JSON.stringify(list))}`;
const settle = (page, ms = 200) => page.waitForTimeout(ms);
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);
/** The merged grid's cards: [board, No.] from their keys, and their tags. */
const cards = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-pane="0"] .catalog .catalog__item')].map((li) => {
      const key = li.querySelector('.catalog-card')?.dataset.key || '';
      const m = /thread-([a-z0-9]+)-(\d+)$/.exec(key);
      return { key, board: m?.[1] || '', no: Number(m?.[2] || 0), tag: li.querySelector('.catalog-card__board')?.textContent || '', sticky: /Sticky/.test(li.textContent) };
    }),
  );
/** Waits until every favourite's catalog is in the grid. */
const allLoaded = (page) =>
  page.waitForFunction((n) => new Set([...document.querySelectorAll('[data-pane="0"] .catalog .catalog-card__board')].map((e) => e.textContent)).size >= n, FAVS.length, { timeout: 15000 });

// ----------------------------------------------------------- the grid
{
  const { ctx, page, outside, errors } = await open();
  await page.waitForSelector('[data-key="fav-all"]');
  check('the sidebar has All favourites with two favourites or more', (await page.locator('[data-key="fav-all"]').textContent()).includes('All favourites'));
  await page.click('[data-key="fav-all"]');
  await page.waitForSelector('[data-pane="0"] .catalog');
  await allLoaded(page);
  await settle(page, 400);
  check('the pane is titled All favourites', (await page.locator('[data-pane="0"] .centre__title-text').first().textContent()) === 'All favourites');
  check('the sidebar marks it as shown', (await page.getAttribute('[data-key="fav-all"]', 'aria-current')) === 'page');
  const list = await cards(page);
  const boards = new Set(list.map((c) => c.board));
  check('every favourite is in the grid', FAVS.every((b) => boards.has(b)), [...boards].join(' '));
  check('each card names its board', list.every((c) => c.tag === `/${c.board}/`));
  check('no stickies', !list.some((c) => c.sticky));
  // threads the mock serves on every board (it makes up a few per board)
  const shared = list.filter((c) => c.board === 'g' && FAVS.every((b) => list.some((x) => x.board === b && x.no === c.no)));
  check('the same No. on several boards: one card each', shared.length > 0 && new Set(list.map((c) => c.key)).size === list.length, `${shared.length} shared of ${list.length}`);
  const per = Object.fromEntries(FAVS.map((b) => [b, list.filter((c) => c.board === b).length]));
  check('as many threads from each board', new Set(Object.values(per)).size === 1, JSON.stringify(per));
  check('the search box speaks of several catalogs', (await page.getAttribute('[data-key="catalog-search"]', 'placeholder')) === 'Search these catalogs');
  check('no "still loading" line once all are in', (await page.locator('[data-merged-status]').count()) === 0);

  // the search goes across the boards
  const first = (await page.locator(`[data-key="thread-g-${shared[0].no}"] .catalog-card__title`).textContent()).trim();
  const word = first.split(/\s+/).find((w) => w.length > 4) || first.slice(0, 6);
  await page.fill('[data-key="catalog-search"]', word);
  await settle(page);
  const found = await cards(page);
  check('the search finds the thread on every board', found.length > 0 && found.length < list.length && FAVS.every((b) => found.some((c) => c.board === b)), `${word}: ${found.length}`);
  await page.fill('[data-key="catalog-search"]', '');
  await settle(page);

  // newest: by post time
  await page.selectOption('[data-key="catalog-sort"]', 'new');
  await settle(page);
  check('Newest sorts the merged grid', (await cards(page)).length === list.length);
  await page.selectOption('[data-key="catalog-sort"]', 'bump');
  await settle(page);

  // hiding /v/'s card leaves the same No. on /g/
  const target = list.find((c) => c.board === 'v' && c.no === shared[0].no);
  await page.click(`[data-key="hide-v-${target.no}"]`);
  await settle(page, 300);
  const after = await cards(page);
  check('hiding a /v/ card hides only that one', !after.some((c) => c.key === target.key) && after.some((c) => c.board === 'g' && c.no === target.no), `${after.length} of ${list.length}`);
  await page.click('[data-key="catalog-show-hidden"]');
  await settle(page);
  await page.click(`[data-key="hide-v-${target.no}"]`);
  await settle(page, 300);
  check('and unhiding it brings it back', (await cards(page)).length === list.length);
  const showHidden = page.locator('[data-key="catalog-show-hidden"]');
  if (await showHidden.count()) await showHidden.click();

  // F5: every favourite asked again
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('F5');
  await settle(page, 600);
  check('F5 keeps the merged grid', (await cards(page)).length === list.length);

  // a card opens its own board's thread
  const pick = list.find((c) => c.board === 'a');
  await page.click(`[data-key="thread-a-${pick.no}"]`);
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await settle(page, 300);
  const head = await page.locator('[data-pane="0"] .pane__head').textContent();
  check('a card opens the thread on its board', head.includes('/a/'), head.slice(0, 60));
  await page.click('[data-key="fav-all"]');
  await page.waitForSelector('[data-pane="0"] .catalog');
  check('back to the merged grid from the sidebar', (await cards(page)).length === list.length);

  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// ------------------------------------------ the window address, one favourite
{
  const { ctx, page, errors } = await open(panesHash([{ kind: 'favourites' }]));
  await page.waitForSelector('[data-pane="0"] .catalog');
  await allLoaded(page);
  check('the merged board opens from a window address', (await cards(page)).length > 0);
  check('no console errors (address)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}
{
  const { ctx, page } = await open('', { settings: { ...SETTINGS, favourites: ['g'] } });
  await page.waitForSelector('[data-key="fav-g"]');
  check('one favourite: no All favourites entry', (await page.locator('[data-key="fav-all"]').count()) === 0);
  await ctx.close();
}

// ------------------------------------------------- widths and themes
for (const theme of ['dark', 'light']) {
  for (const width of [360, 390, 800, 1280]) {
    const { ctx, page, outside, errors } = await open(panesHash([{ kind: 'favourites' }]), { viewport: { width, height: width < 800 ? 780 : 800 }, settings: { ...SETTINGS, theme } });
    await page.waitForSelector('[data-pane="0"] .catalog');
    await allLoaded(page);
    await settle(page, 500);
    const tag = `${width} ${theme}`;
    check(`${tag}: no page scroll sideways`, !(await hScroll(page)));
    // the board tag sits inside the picture; the counts keep one line
    const fit = await page.evaluate(() => {
      const li = document.querySelector('[data-pane="0"] .catalog .catalog__item');
      const thumb = li?.querySelector('.catalog-card__thumb')?.getBoundingClientRect();
      const b = li?.querySelector('.catalog-card__board')?.getBoundingClientRect();
      const counts = [...(li?.querySelectorAll('.catalog-card__counts > span') || [])].map((e) => e.getBoundingClientRect().top);
      return { inside: Boolean(thumb && b && b.left >= thumb.left && b.right <= thumb.right && b.top >= thumb.top && b.bottom <= thumb.bottom), oneLine: counts.length > 0 && new Set(counts.map(Math.round)).size === 1 };
    });
    check(`${tag}: the board tag sits on the picture`, fit.inside);
    check(`${tag}: the counts keep one line`, fit.oneLine);
    check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${tag}: nothing asked of other hosts`, outside.length === 0);
    if (OUT) await page.screenshot({ path: `${OUT}/favourites-${width}-${theme}.png` });
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`\n${results.length - failures} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
