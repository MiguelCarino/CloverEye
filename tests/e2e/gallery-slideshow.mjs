// The gallery's slideshow: paused whenever the gallery opens; Play/Pause
// (the button, Space or P) moves on by itself after the seconds per file,
// which − and + change (kept in Settings' display.gallerySeconds); every
// file is in it until its corner toggle (or X) leaves it out, and the
// slideshow then skips it; with every file off it stops, or will not start.
// Then 360, 390 and 1280 px in the dark and light themes (the controls in
// the window, no page scroll sideways, no console errors, nothing asked of
// other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/gallery-slideshow.mjs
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
const THREAD = 500256; // a sample /g/ thread with 4 files

function seed(settings) {
  try {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('clovereye.settings', JSON.stringify(settings));
      sessionStorage.setItem('seeded', '1');
    }
  } catch {}
}

const browser = await pw.chromium.launch();

async function open({ viewport = { width: 1280, height: 800 }, settings = SETTINGS } = {}) {
  const ctx = await browser.newContext({ viewport });
  const outside = await serveUi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(seed, settings);
  const hash = `#panes=${encodeURIComponent(JSON.stringify([{ kind: 'thread', board: 'g', no: THREAD }]))}`;
  await page.goto(`${BASE}index.html?mock-delay=0${hash}`);
  await page.waitForSelector('[data-pane="0"] .thread .post__file');
  await page.waitForTimeout(300);
  return { ctx, page, outside, errors };
}

const settle = (page, ms = 150) => page.waitForTimeout(ms);
const count = (page) => page.locator('.gallery__count').textContent();
const at = async (page) => Number((await count(page)).split('/')[0].trim()) - 1;
const playing = (page) => page.locator('.gallery').getAttribute('data-playing');
const secs = (page) => page.locator('.gallery__secs-value').textContent();
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('clovereye.settings') || '{}'));
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);
const lineShown = (page) => page.evaluate(() => getComputedStyle(document.querySelector('.gallery__progress')).visibility === 'visible');
const toastText = (page) => page.evaluate(() => document.getElementById('toast')?.textContent || '');

async function openGallery(page) {
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('g');
  await page.waitForSelector('.gallery .gallery__media, .gallery .gallery__reveal', { timeout: 3000 });
  await settle(page);
}

// ------------------------------------------------------------ behaviour
{
  const { ctx, page, outside, errors } = await open();
  await openGallery(page);
  const total = await page.locator('.gallery__thumb').count();
  check('the thread has at least 4 files for this test', total >= 4, String(total));

  check('opens paused', (await playing(page)) === 'false' && (await page.locator('[data-key="gallery-play"]').getAttribute('aria-pressed')) === 'false');
  const c0 = await count(page);
  await page.waitForTimeout(1300);
  check('paused: it stays on its file', (await count(page)) === c0);
  check('every file is in the slideshow at first', (await page.locator('.gallery__pick[aria-pressed="true"]').count()) === total);
  check('each toggle sits in its thumbnail’s top right corner', await page.evaluate(() => {
    const t = document.querySelector('.gallery__thumb').getBoundingClientRect();
    const p = document.querySelector('.gallery__pick').getBoundingClientRect();
    return p.right <= t.right && p.right > t.right - 8 && p.top >= t.top && p.top < t.top + 8;
  }));
  check('5 seconds per file by default', (await secs(page)) === '5 s', await secs(page));

  // − four times: 5 → 4 → 3 → 2 → 1; once more stays at 1
  for (let i = 0; i < 5; i++) await page.keyboard.press('-');
  check('− lowers the seconds, to 1 at least', (await secs(page)) === '1 s', await secs(page));
  await page.locator('[data-key="gallery-faster"]').click();
  check('the + button raises them', (await secs(page)) === '2 s', await secs(page));
  await page.keyboard.press('Shift+Equal'); // +
  check('+ raises them', (await secs(page)) === '3 s', await secs(page));
  await page.keyboard.press('-');
  await page.keyboard.press('-');
  await page.waitForTimeout(1100);
  check('the seconds are kept in Settings', (await stored(page)).display?.gallerySeconds === 1, JSON.stringify((await stored(page)).display || {}));

  // Space plays: moves on after a second
  await page.keyboard.press('Home');
  await page.keyboard.press(' ');
  check('Space plays', (await playing(page)) === 'true' && (await page.locator('[data-key="gallery-play"]').getAttribute('aria-pressed')) === 'true');
  check('the button then says Pause', (await page.locator('[data-key="gallery-play"]').getAttribute('aria-label')) === 'Pause the slideshow (Space)');
  check('the progress line shows while playing', await lineShown(page));
  await page.waitForTimeout(1350);
  check('playing: it moves to the next file by itself', (await at(page)) === 1, await count(page));

  // P pauses
  await page.keyboard.press('p');
  const cp = await count(page);
  await page.waitForTimeout(1400);
  check('P pauses, and it stays', (await playing(page)) === 'false' && (await count(page)) === cp);
  check('the progress line hides when paused', !(await lineShown(page)));

  // a file left out is skipped: turn the 2nd file (index 1) off from its
  // toggle, X on the 3rd (index 2), then play from the first
  await page.locator('.gallery__pick[data-pick="1"]').click();
  check('the toggle turns a file off', (await page.locator('.gallery__pick[data-pick="1"]').getAttribute('aria-pressed')) === 'false');
  check('a file that is off is faded in the strip', (await page.locator('.gallery__thumb[data-index="1"]').getAttribute('data-skipped')) === 'true');
  await page.locator('.gallery__thumb[data-index="2"]').click();
  await page.locator('.gallery').focus();
  await page.keyboard.press('x');
  check('X turns the file shown off', (await page.locator('.gallery__pick[data-pick="2"]').getAttribute('aria-pressed')) === 'false');
  await page.keyboard.press('Home');
  await page.keyboard.press(' ');
  await page.waitForTimeout(1350);
  check('the slideshow skips the files that are off', (await at(page)) === 3, await count(page));
  await page.keyboard.press('x'); // file 3 off too
  await page.keyboard.press('x'); // and back on
  check('X turns it back on', (await page.locator('.gallery__pick[data-pick="3"]').getAttribute('aria-pressed')) === 'true');
  check('← and → still move while playing', await (async () => {
    await page.keyboard.press('ArrowLeft');
    return (await at(page)) === 2;
  })());
  await page.keyboard.press('p');

  // playing from a file that is off starts on the next one that is on
  await page.locator('.gallery__thumb[data-index="1"]').click();
  await page.locator('.gallery').focus();
  await page.keyboard.press(' ');
  check('Play on a file that is off moves on to one that is on', (await at(page)) === 3, await count(page));
  await page.keyboard.press(' ');

  // every file off: Play says why and does not start; turning the last
  // one off while playing stops it
  for (let i = 0; i < total; i++) {
    if ((await page.locator(`.gallery__pick[data-pick="${i}"]`).getAttribute('aria-pressed')) === 'true' && i !== 0) await page.locator(`.gallery__pick[data-pick="${i}"]`).click();
  }
  await page.locator('.gallery').focus();
  await page.keyboard.press(' ');
  check('playing with one file on: it stays', (await playing(page)) === 'true');
  await page.locator('.gallery__pick[data-pick="0"]').click();
  await settle(page);
  check('the last file turned off stops the slideshow', (await playing(page)) === 'false');
  check('and says so', /Every file is off/.test(await toastText(page)), await toastText(page));
  await page.locator('.gallery').focus();
  await page.keyboard.press(' ');
  check('with every file off, Play does not start', (await playing(page)) === 'false');

  // the button too
  await page.locator('.gallery__pick[data-pick="0"]').click();
  await page.locator('.gallery__pick[data-pick="1"]').click();
  await page.locator('[data-key="gallery-play"]').click();
  check('the Play button plays', (await playing(page)) === 'true');
  await page.locator('[data-key="gallery-play"]').click();
  check('and pauses', (await playing(page)) === 'false');

  // closed while playing; opened again: paused, the seconds remembered,
  // every file on again
  await page.keyboard.press(' ');
  await page.keyboard.press('Escape');
  await settle(page);
  check('Esc closes it while playing', (await page.locator('.gallery').count()) === 0);
  await page.waitForTimeout(1200);
  await openGallery(page);
  check('opened again: paused', (await playing(page)) === 'false');
  check('opened again: the seconds are remembered', (await secs(page)) === '1 s', await secs(page));
  check('opened again: every file is on', (await page.locator('.gallery__pick[aria-pressed="true"]').count()) === total);
  await page.keyboard.press('Escape');

  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// ------------------------------------------------------------ widths × themes
for (const theme of ['dark', 'light']) {
  for (const width of [360, 390, 1280]) {
    const tag = `${width} ${theme}`;
    const { ctx, page, outside, errors } = await open({ viewport: { width, height: width < 1000 ? 760 : 800 }, settings: { ...SETTINGS, theme } });
    await openGallery(page);
    await page.keyboard.press(' ');
    await settle(page, 300);
    check(`${tag}: no page scroll sideways`, !(await hScroll(page)));
    const inside = await page.evaluate(() => {
      const keys = ['gallery-play', 'gallery-slower', 'gallery-faster', 'gallery-prev', 'gallery-next', 'gallery-save', 'gallery-close'];
      const w = document.documentElement.clientWidth;
      return keys.filter((k) => {
        const r = document.querySelector(`[data-key="${k}"]`)?.getBoundingClientRect();
        return !r || r.width === 0 || r.left < 0 || r.right > w;
      });
    });
    check(`${tag}: every control is in the window`, inside.length === 0, inside.join(', '));
    const overlap = await page.evaluate(() => {
      const els = [...document.querySelectorAll('.gallery__bar button, .gallery__count, .gallery__secs-value')].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
      for (let i = 0; i < els.length; i++)
        for (let j = i + 1; j < els.length; j++) {
          const a = els[i];
          const b = els[j];
          if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) return true;
        }
      return false;
    });
    check(`${tag}: nothing in the bar overlaps`, !overlap);
    if (OUT) await page.screenshot({ path: `${OUT}/${width}-${theme}.png` });
    await page.keyboard.press(' ');
    check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${tag}: nothing asked of other hosts`, outside.length === 0, outside.slice(0, 3).join(' '));
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`\n${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
