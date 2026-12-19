// Board tabs in the board's colour, a pane that never holds the same view
// twice (the tab it has is shown or pointed at: shell.js openTab, goto,
// newTabHere, reopenTab, flashTab), watching a thread from its catalog
// card (browse.js watchCardButton), and the thread filter (Ctrl+F:
// browse.js openFind), with the mock bridge. Then 360, 390 and 1280 px in
// both themes with the filter open (no page scroll sideways, the filter in
// sight, the card's foot on one line, no console errors, nothing asked of
// other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/tabs-find.mjs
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

const SETTINGS = { schema: 1, setupVersion: 3, completedAt: '2026-11-11T00:00:00.000Z', favourites: ['g', 'v'], theme: 'dark' };
const THREAD = 500010;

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
const tabs = async (page) => (await page.evaluate(() => window.__ceDebug.tabs())).panes[0];
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);
/** Each tab of pane 0's strip: its view's board colour and marks. */
const strip = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-pane="0"] > .pane-tabs .pane-tab')].map((el) => ({
      board: el.classList.contains('pane-tab--board'),
      hue: el.style.getPropertyValue('--hue'),
      on: el.classList.contains('pane-tab--on'),
      flash: el.classList.contains('tab-flash'),
      bg: getComputedStyle(el).backgroundColor,
    })),
  );
/** The posts the filter leaves in sight, and how many there are in all. */
const shownPosts = (page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll('[data-pane="0"] .thread > .post[data-no]')];
    const shown = all.filter((el) => el.getClientRects().length > 0);
    return { all: all.length, shown: shown.length, texts: shown.map((el) => el.textContent.toLowerCase()) };
  });

// ------------------------------------------- board colours, no copies
{
  const { ctx, page, outside, errors } = await open(panesHash([{ kind: 'board', board: 'g' }]));
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await settle(page, 300);
  const cards = page.locator('[data-pane="0"] .catalog .catalog-card');
  const first = cards.first();
  const firstKey = await first.getAttribute('data-key');
  await first.click({ modifiers: ['Control'] });
  await page.waitForSelector('[data-pane="0"] > .pane-tabs');
  await settle(page);
  let s = await strip(page);
  check('a board and its thread: two tabs, both in the board’s colour', s.length === 2 && s.every((x) => x.board && x.hue !== '') && s[0].hue === s[1].hue, JSON.stringify(s));
  check('the board’s tab is tinted', s.every((x) => x.bg !== 'rgba(0, 0, 0, 0)'), s.map((x) => x.bg).join(' '));
  await page.locator('[data-key="fav-v"]').click({ button: 'middle' });
  await settle(page);
  s = await strip(page);
  check('another board’s tab has its own colour', s.length === 3 && s[2].board && s[2].hue !== s[0].hue, JSON.stringify(s.map((x) => x.hue)));

  // the same thread Ctrl+clicked again: no copy, its tab pointed at
  await first.click({ modifiers: ['Control'] });
  await settle(page, 100);
  let t = await tabs(page);
  s = await strip(page);
  check('the same thread again in the background: no second tab', t.views.length === 3 && t.active === 0, JSON.stringify(t));
  check('its tab flashes instead', s[1]?.flash === true && s.filter((x) => x.flash).length === 1, JSON.stringify(s.map((x) => x.flash)));
  await settle(page, 1600);
  check('and stops flashing', !(await strip(page)).some((x) => x.flash));
  // in front (Ctrl+Shift+click): that tab is shown
  await first.click({ modifiers: ['Control', 'Shift'] });
  await page.waitForSelector('[data-pane="0"] .thread .post');
  t = await tabs(page);
  check('the same thread in front: its tab is shown, no copy', t.views.length === 3 && t.active === 1, JSON.stringify(t));
  // a plain click in the sidebar on a board a tab shows: that tab
  await page.locator('[data-key="fav-g"]').click();
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  t = await tabs(page);
  s = await strip(page);
  check('a sidebar click on a board a tab shows: that tab, pointed at', t.views.length === 3 && t.active === 0 && t.views[1].kind === 'thread' && s[0].flash, JSON.stringify(t));

  // Ctrl+T on a board: its catalog is a tab already, so the next view not open
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+t');
  await settle(page, 300);
  t = await tabs(page);
  check('Ctrl+T on a board shown: All favourites (the catalog is a tab)', t.views.length === 4 && t.views[t.active].kind === 'favourites', JSON.stringify(t.views.map((v) => v.kind)));
  for (let k = 0; k < 3; k++) await page.keyboard.press('Control+t');
  await settle(page, 300);
  t = await tabs(page);
  const keys = t.views.map((v) => JSON.stringify({ kind: v.kind, board: v.board, no: v.no }));
  check('Ctrl+T never makes a copy', new Set(keys).size === keys.length, keys.join(' '));

  // Ctrl+Shift+T bringing back a view opened again since: that tab
  await page.keyboard.press('Control+2');
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await page.keyboard.press('Control+w');
  await settle(page);
  await page.keyboard.press('Control+1');
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await page.locator(`[data-pane="0"] [data-key="${firstKey}"]`).click({ modifiers: ['Control'] });
  await settle(page);
  const before = (await tabs(page)).views.length;
  await page.keyboard.press('Control+Shift+t');
  await settle(page, 300);
  t = await tabs(page);
  check('Ctrl+Shift+T of a thread open again since: its tab, no copy', t.views.length === before && t.views[t.active].kind === 'thread', JSON.stringify(t.views.map((v) => v.kind)));

  check('no console errors (tabs)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (tabs)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// ------------------------------------------- watch from the catalog
{
  const { ctx, page, errors } = await open(panesHash([{ kind: 'board', board: 'g' }]));
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await settle(page, 300);
  const key = await page.locator('[data-pane="0"] .catalog .catalog-card').nth(2).getAttribute('data-key');
  const no = Number(/(\d+)$/.exec(key)[1]);
  const bell = () => page.locator(`[data-pane="0"] [data-key="watch-${no}"]`);
  check('each card has a bell', (await page.locator('[data-pane="0"] .catalog-card__watch').count()) === (await page.locator('[data-pane="0"] .catalog-card').count()));
  check('it says what it does', (await bell().getAttribute('title')) === 'Watch this thread');
  await bell().click();
  await page.waitForSelector(`[data-key="watched-g-${no}"]`);
  check('the bell watches the thread: it is in the sidebar', (await page.locator(`[data-key="watched-g-${no}"]`).count()) === 1);
  check('with its title, not just its No.', !/^\s*No\. \d+\s*$/.test(await page.locator(`[data-key="watched-g-${no}"]`).textContent()));
  check('the bell is on', (await bell().getAttribute('class')).includes('catalog-card__watch--on') && (await bell().getAttribute('title')) === 'Stop watching this thread');
  const watched = await page.evaluate(() => JSON.parse(localStorage.getItem('clovereye.settings')).watched);
  check('what the catalog shows of it counts as read', watched?.length === 1 && watched[0].seen >= no, JSON.stringify(watched));
  await bell().click();
  await settle(page, 300);
  check('again: no longer watched', (await page.locator(`[data-key="watched-g-${no}"]`).count()) === 0 && !(await bell().getAttribute('class')).includes('--on'));

  // the merged board has the bell too, for each board's thread
  await page.locator('[data-key="fav-all"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-pane="0"] .catalog-card__board').length > 0 && [...document.querySelectorAll('[data-pane="0"] .catalog-card__board')].some((e) => e.textContent === '/v/'));
  const vKey = await page.locator('[data-pane="0"] .catalog__item:has(.catalog-card__board:text("/v/")) .catalog-card').first().getAttribute('data-key');
  const vNo = Number(/(\d+)$/.exec(vKey)[1]);
  await page.locator(`[data-pane="0"] [data-key="watch-v-${vNo}"]`).click();
  await page.waitForSelector(`[data-key="watched-v-${vNo}"]`);
  check('All favourites: the bell watches that board’s thread', (await page.locator(`[data-key="watched-v-${vNo}"]`).count()) === 1 && (await page.locator(`[data-key="watched-g-${vNo}"]`).count()) === 0);
  check('no console errors (watch)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------- Ctrl+F: the thread filter
{
  const { ctx, page, outside, errors } = await open(panesHash([{ kind: 'thread', board: 'g', no: THREAD }]));
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await settle(page, 400);
  await page.locator('[data-pane="0"] .thread .post').first().click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+f');
  await settle(page);
  check('Ctrl+F: the filter box, focused', await page.evaluate(() => document.activeElement?.dataset.key === 'thread-find'));
  // a word some posts have and others not
  const word = await page.evaluate(() => {
    const texts = [...document.querySelectorAll('[data-pane="0"] .thread > .post[data-no]')].map((e) => e.querySelector('.post__com')?.textContent.toLowerCase() || '');
    const words = new Map();
    for (const t of texts) for (const w of new Set(t.match(/\p{L}{5,}/gu) || [])) words.set(w, (words.get(w) || 0) + 1);
    return [...words].filter(([, n]) => n > 0 && n < texts.length).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  });
  await page.keyboard.type(word.toUpperCase());
  await settle(page);
  let p = await shownPosts(page);
  check('the filter leaves only the posts with the word (any case)', word !== '' && p.shown > 0 && p.shown < p.all && p.texts.every((x) => x.includes(word)), `${word}: ${p.shown} of ${p.all}`);
  const count = (await page.locator('[data-pane="0"] [data-find-count]').textContent()).trim();
  check('and says how many', count === `${p.shown} of ${p.all} posts`, count);
  await page.keyboard.press('Enter');
  await settle(page, 300);
  check('Enter: to the first post it shows', (await page.locator('[data-pane="0"] .thread > .find-at').count()) === 1);
  // a redraw (F5 updates the thread) keeps it
  await page.keyboard.press('F5');
  await settle(page, 800);
  p = await shownPosts(page);
  check('an update keeps the filter, its words and its focus', (await page.inputValue('[data-pane="0"] [data-key="thread-find"]')) === word.toUpperCase() && p.shown < p.all && (await page.evaluate(() => document.activeElement?.dataset.key === 'thread-find')), `${p.shown} of ${p.all}`);
  await page.fill('[data-pane="0"] [data-key="thread-find"]', 'zzqqxxnothing');
  await settle(page);
  check('no post matches: it says so', (await page.locator('[data-pane="0"] [data-find-count]').textContent()) === 'No post matches.' && (await shownPosts(page)).shown === 0);
  await page.keyboard.press('Escape');
  await settle(page, 300);
  p = await shownPosts(page);
  const t = await tabs(page);
  check('Esc: the filter closes and every post is back', (await page.locator('[data-pane="0"] [data-thread-find]').count()) === 0 && p.shown === p.all, `${p.shown} of ${p.all}`);
  check('Esc in the box stays in the thread (not back to the catalog)', t.views[t.active].kind === 'thread');
  check('the focus does not fall to the page', await page.evaluate(() => document.activeElement && document.activeElement !== document.body));
  // the close button, and Ctrl+F again
  await page.keyboard.press('Control+f');
  await page.keyboard.type(word);
  await page.click('[data-pane="0"] [data-key="thread-find-close"]');
  await settle(page);
  check('the close button closes it too', (await page.locator('[data-pane="0"] [data-thread-find]').count()) === 0 && (await shownPosts(page)).shown === (await shownPosts(page)).all);
  // on a catalog: its search box
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await page.fill('[data-pane="0"] [data-key="catalog-search"]', 'old words');
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Control+f');
  check('Ctrl+F on a catalog: its search box, its text selected', await page.evaluate(() => {
    const a = document.activeElement;
    return a?.dataset.key === 'catalog-search' && a.selectionStart === 0 && a.selectionEnd === a.value.length && a.value.length > 0;
  }));
  check('no console errors (filter)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (filter)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// ------------------------------------------- widths and themes
for (const theme of ['dark', 'light']) {
  for (const width of [360, 390, 1280]) {
    const tag = `${width} ${theme}`;
    const { ctx, page, outside, errors } = await open(panesHash([{ kind: 'board', board: 'g' }]), { viewport: { width, height: width < 800 ? 780 : 800 }, settings: { ...SETTINGS, theme } });
    await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
    await settle(page, 400);
    // the bell sits on the picture's corner; the foot (counts, hide, Open
    // beside) keeps one line (a thread with no Sticky or Closed pill)
    const card = await page.evaluate(() => {
      const li = [...document.querySelectorAll('[data-pane="0"] .catalog .catalog__item')].find((x) => !x.querySelector('.catalog-card__counts .pill'));
      const thumb = li.querySelector('.catalog-card__thumb').getBoundingClientRect();
      const bell = li.querySelector('.catalog-card__watch').getBoundingClientRect();
      const f = li.querySelector('.catalog-card__foot').getBoundingClientRect();
      const kids = [...li.querySelectorAll('.catalog-card__foot > *, .catalog-card__counts > span')].map((e) => e.getBoundingClientRect());
      return {
        onPicture: bell.left >= thumb.left && bell.right <= thumb.right && bell.top >= thumb.top && bell.bottom <= thumb.bottom && bell.left > thumb.left + thumb.width / 2,
        oneLine: new Set(kids.map((r) => Math.round(r.top + r.height / 2) >> 3)).size === 1,
        inside: kids.every((r) => r.left >= f.left - 1 && r.right <= f.right + 1),
      };
    });
    check(`${tag}: the bell sits on the picture’s right corner`, card.onPicture, JSON.stringify(card));
    check(`${tag}: the card’s foot keeps one line, inside the card`, card.oneLine && card.inside, JSON.stringify(card));
    if (OUT) await page.screenshot({ path: `${OUT}/catalog-${width}-${theme}.png` });
    await page.locator('[data-pane="0"] .catalog .catalog-card').first().click({ modifiers: ['Control', 'Shift'] });
    await page.waitForSelector('[data-pane="0"] .thread .post');
    await settle(page, 400);
    await page.keyboard.press('Control+f');
    await page.keyboard.type('a');
    await settle(page, 300);
    check(`${tag}: no page scroll sideways`, !(await hScroll(page)));
    const inSight = await page.evaluate(() => {
      const bar = document.querySelector('[data-pane="0"] [data-thread-find]')?.getBoundingClientRect();
      const body = document.querySelector('[data-pane="0"] .centre__body')?.getBoundingClientRect();
      return Boolean(bar && body && bar.top >= body.top && bar.bottom <= body.bottom + 1 && bar.left >= body.left - 1 && bar.right <= body.right + 1);
    });
    check(`${tag}: the filter is in sight, inside the pane`, inSight);
    const tabsOk = await page.evaluate(() => [...document.querySelectorAll('[data-pane="0"] > .pane-tabs .pane-tab')].every((el) => el.classList.contains('pane-tab--board')));
    check(`${tag}: the board’s tabs carry its colour`, tabsOk);
    check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${tag}: nothing asked of other hosts`, outside.length === 0);
    if (OUT) await page.screenshot({ path: `${OUT}/thread-find-${width}-${theme}.png` });
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`\n${results.length - failures} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
