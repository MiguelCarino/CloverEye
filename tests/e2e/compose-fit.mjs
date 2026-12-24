// The reply form: a pasted (or attached) file shows as a small preview,
// so the person sees the right one went in; the form's left edge changes
// its width only (drag, ←/→, double-click back); the site's captcha fits
// without scrolling on the usual window sizes, and on the smallest app
// window (800 × 560) the form scrolls itself to show all of it once the
// person reaches it; a redraw (each captcha step) keeps the form's scroll.
// Then 360, 390 and 1280 px in the dark and light themes (the comment box
// never under the file row, no page scroll sideways, no console errors,
// nothing asked of other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/compose-fit.mjs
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
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await page.waitForTimeout(250);
  return { ctx, page, outside, errors };
}

const settle = (page, ms = 200) => page.waitForTimeout(ms);
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);

/** The reply form, with its captcha in. */
async function replyForm(page) {
  await page.locator('[data-key="thread-reply"]').first().click();
  await page.waitForSelector('.composer .captcha__stage', { timeout: 5000 });
  await settle(page, 300);
}

/** The form's body: how far it scrolls, and where the captcha is in it. */
const fit = (page) =>
  page.evaluate(() => {
    const b = document.querySelector('.composer__body');
    const c = document.querySelector('.composer__captcha');
    const br = b.getBoundingClientRect();
    const cr = c.getBoundingClientRect();
    return { scroll: b.scrollHeight - b.clientHeight, top: b.scrollTop, whole: cr.top >= br.top - 1 && cr.bottom <= br.bottom + 1 };
  });

/** Pastes a 120 × 80 PNG (drawn here) into the comment, as a clipboard does. */
const pasteImage = (page, name = 'clip.png') =>
  page.evaluate(async (n) => {
    const cv = document.createElement('canvas');
    cv.width = 120;
    cv.height = 80;
    const g = cv.getContext('2d');
    g.fillStyle = '#2a8';
    g.fillRect(0, 0, 120, 80);
    g.fillStyle = '#fff';
    g.fillRect(30, 20, 60, 40);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], n, { type: 'image/png' }));
    const ta = document.querySelector('[data-key="compose-com"]');
    ta.focus();
    ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, name);

// ------------------------------------------------------------ the preview
{
  const { ctx, page, errors } = await open();
  await replyForm(page);
  check('no file: no preview', (await page.locator('[data-key="compose-preview"]').count()) === 0);
  await pasteImage(page);
  await page.waitForSelector('[data-key="compose-preview"] img', { timeout: 3000 }).catch(() => {});
  await settle(page, 300);
  const img = await page.evaluate(() => {
    const i = document.querySelector('[data-key="compose-preview"] img');
    return i ? { w: i.naturalWidth, h: i.naturalHeight, blob: i.src.startsWith('blob:'), box: Math.round(i.getBoundingClientRect().width) } : null;
  });
  check('a pasted image shows as a preview', Boolean(img && img.w === 120 && img.h === 80), JSON.stringify(img));
  check('the preview is the file itself, kept in this window', Boolean(img?.blob));
  check('the preview is small', Boolean(img && img.box <= 80), img?.box);
  check('just pasted: the preview is marked new', (await page.locator('.composer__preview--new').count()) === 1);
  check('the preview names the file', (await page.locator('[data-key="compose-preview"]').getAttribute('title')) === 'clip.png');
  check('the file is listed beside it', (await page.locator('.composer__filename').textContent()).includes('clip.png'));
  // typing redraws nothing that re-flashes it; a redraw keeps the same picture
  await page.locator('[data-key="compose-random"]').click();
  await settle(page);
  check('a redraw: the preview is no longer marked new', (await page.locator('.composer__preview--new').count()) === 0 && (await page.locator('[data-key="compose-preview"] img').count()) === 1);
  const src1 = await page.locator('[data-key="compose-preview"] img').getAttribute('src');
  await page.locator('[data-key="compose-random"]').click();
  await settle(page);
  check('a redraw keeps one object URL for the same file', (await page.locator('[data-key="compose-preview"] img').getAttribute('src')) === src1);
  // another file: the old URL goes, a new picture
  await pasteImage(page, 'second.png');
  await settle(page, 300);
  const src2 = await page.locator('[data-key="compose-preview"] img').getAttribute('src');
  check('a second paste: its own preview', src2 && src2 !== src1 && (await page.locator('.composer__filename').textContent()).includes('second.png'));
  // (loaded as a picture: the page's CSP allows blob: pictures, not fetching
  // them; the failed load's own console line is this test's, not the app's)
  const errorsBefore = errors.length;
  const oldGone = await page.evaluate(
    (u) =>
      new Promise((r) => {
        const i = new Image();
        i.onload = () => r(false);
        i.onerror = () => r(true);
        i.src = u;
      }),
    src1,
  );
  check('the first file’s object URL is let go', oldGone);
  await settle(page, 100);
  for (let i = errors.length - 1; i >= errorsBefore; i--) if (/ERR_FILE_NOT_FOUND/.test(errors[i])) errors.splice(i, 1);
  // a video and a PDF
  await page.locator('[data-key="compose-file"]').setInputFiles({ name: 'clip.webm', mimeType: 'video/webm', buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]) });
  await settle(page, 300);
  check('a video: a video preview', (await page.locator('[data-key="compose-preview"] video').count()) === 1);
  await page.locator('[data-key="compose-file"]').setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  await settle(page, 300);
  check('a PDF: its kind in the box', (await page.locator('.composer__preview-ext').textContent()) === 'PDF');
  if (OUT) await page.locator('.composer').screenshot({ path: `${OUT}/pdf-preview.png` });
  await page.locator('[data-key="compose-file-remove"]').click();
  await settle(page);
  check('Remove: the preview goes', (await page.locator('[data-key="compose-preview"]').count()) === 0);
  await pasteImage(page);
  await settle(page, 300);
  if (OUT) await page.locator('.composer').screenshot({ path: `${OUT}/image-preview.png` });
  check('no console errors (preview)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------ the width
{
  const { ctx, page, errors } = await open();
  await replyForm(page);
  const box = () => page.locator('.composer').boundingBox();
  const b0 = await box();
  const edge = page.locator('[data-key="compose-edge"]');
  check('the left edge is there, for the width', (await edge.count()) === 1 && (await edge.getAttribute('role')) === 'separator');
  const e = await edge.boundingBox();
  check('it runs along the form’s left side', Boolean(e && Math.abs(e.x + e.width / 2 - b0.x) <= 4 && e.height > b0.height * 0.8), JSON.stringify(e));
  await page.mouse.move(e.x + e.width / 2, e.y + e.height / 2);
  await page.mouse.down();
  await page.mouse.move(e.x + e.width / 2 - 120, e.y + e.height / 2, { steps: 6 });
  await page.mouse.up();
  await settle(page);
  const b1 = await box();
  check('dragging it left widens the form', Math.abs(b1.width - (b0.width + 120)) <= 2, `${b0.width} → ${b1.width}`);
  // the height stays the form's own (lines that no longer wrap make it shorter)
  check('the edge sets no height', (await page.evaluate(() => document.querySelector('.composer').style.height)) === '', `${b0.height} → ${b1.height}`);
  check('the right side stays put', Math.abs(b1.x + b1.width - (b0.x + b0.width)) <= 2);
  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('clovereye-composer-size') || 'null'));
  check('the width is kept, with no height of its own', Boolean(kept && Math.abs(kept.w - b1.width) <= 2 && kept.h === null), JSON.stringify(kept));
  await edge.focus();
  await page.keyboard.press('ArrowLeft');
  await settle(page, 100);
  const b2 = await box();
  check('← on the edge: 20 px wider', Math.abs(b2.width - (b1.width + 20)) <= 2, `${b1.width} → ${b2.width}`);
  await page.keyboard.press('Shift+ArrowRight');
  await settle(page, 100);
  check('Shift+→: 60 px narrower', Math.abs((await box()).width - (b2.width - 60)) <= 2);
  // never narrower than the form's minimum, never wider than the window
  for (let i = 0; i < 20; i++) await page.keyboard.press('Shift+ArrowRight');
  check('never under 300 px', Math.round((await box()).width) === 300, (await box()).width);
  for (let i = 0; i < 40; i++) await page.keyboard.press('Shift+ArrowLeft');
  check('never wider than the window allows', Math.round((await box()).width) <= 1280 - 32);
  // the title bar still moves the form; the edge does not start a move
  const before = await box();
  await page.mouse.move(e.x + 4, before.y + 200);
  check('the edge’s cursor says width', (await page.evaluate(() => getComputedStyle(document.querySelector('[data-key="compose-edge"]')).cursor)) === 'ew-resize');
  await edge.dblclick();
  await settle(page);
  const b3 = await box();
  check('double-click: the default width again', Math.abs(b3.width - b0.width) <= 2, `${b3.width} vs ${b0.width}`);
  check('and nothing kept', (await page.evaluate(() => localStorage.getItem('clovereye-composer-size'))) === null);
  // the corner grip still sets both
  const g = await page.locator('[data-key="compose-grip"]').boundingBox();
  await page.mouse.move(g.x + 5, g.y + 5);
  await page.mouse.down();
  await page.mouse.move(g.x - 40, g.y - 30, { steps: 4 });
  await page.mouse.up();
  await settle(page);
  const kg = await page.evaluate(() => JSON.parse(localStorage.getItem('clovereye-composer-size') || 'null'));
  check('the corner grip still sets width and height', Boolean(kg && Number.isFinite(kg.w) && Number.isFinite(kg.h)), JSON.stringify(kg));
  // then the edge keeps that height
  const e2 = await edge.boundingBox();
  const hb = (await box()).height;
  await page.mouse.move(e2.x + 4, e2.y + 40);
  await page.mouse.down();
  await page.mouse.move(e2.x - 50, e2.y + 40, { steps: 4 });
  await page.mouse.up();
  await settle(page);
  check('after the grip, the edge keeps the grip’s height', Math.abs((await box()).height - hb) <= 2);
  // full window and pane modes: no edge
  await page.locator('[data-key="compose-full"]').click();
  await settle(page, 400);
  check('Fill the window: no edge', (await edge.count()) === 0);
  await page.locator('[data-key="compose-full"]').click();
  await settle(page, 400);
  check('no console errors (width)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------ the captcha fits
for (const [w, hh] of [[1280, 800], [1366, 768], [1920, 1080]]) {
  const { ctx, page, errors } = await open({ viewport: { width: w, height: hh } });
  await replyForm(page);
  const f = await fit(page);
  check(`${w}×${hh}: the form does not scroll`, f.scroll <= 0, f.scroll);
  check(`${w}×${hh}: all of the captcha shows`, f.whole);
  const ta = await page.locator('[data-key="compose-com"]').boundingBox();
  check(`${w}×${hh}: the comment box keeps at least 64 px`, ta.height >= 63, ta.height);
  check(`${w}×${hh}: the steps and the question share a line`, await page.evaluate(() => {
    const s = document.querySelector('.captcha__steps').getBoundingClientRect();
    const p = document.querySelector('.captcha__prompt').getBoundingClientRect();
    return Math.abs(s.top + s.height / 2 - (p.top + p.height / 2)) < 8;
  }));
  check(`${w}×${hh}: the time left beside the buttons`, /^Expires in \d+ s$/.test((await page.locator('[data-captcha-left]').textContent()).trim()));
  check(`${w}×${hh}: the foot is one line (the site's page is an icon there)`, await page.evaluate(() => {
    const items = [...document.querySelectorAll('.composer__foot button')].map((b) => b.getBoundingClientRect()).filter((r) => r.width);
    return items.length > 2 && Math.max(...items.map((r) => r.top)) - Math.min(...items.map((r) => r.top)) < 12;
  }));
  check(`${w}×${hh}: the site's page button says what it does`, (await page.locator('[data-key="compose-site"]').getAttribute('aria-label')) === 'Post on the site’s page instead');
  // the thread's own buttons stay a click away while writing
  check(`${w}×${hh}: Update is not under the form`, await page.evaluate(() => {
    const u = document.querySelector('[data-pane="0"] [data-key="thread-refresh"]')?.getBoundingClientRect();
    const f = document.querySelector('.composer').getBoundingClientRect();
    return Boolean(u) && (u.bottom <= f.top || u.right <= f.left);
  }));
  check(`${w}×${hh}: how to answer, still said (slider, tooltip)`, /Slide, drag or scroll/.test((await page.locator('[data-key="compose-slider"]').getAttribute('aria-description')) || '') && /Slide/.test((await page.locator('[data-captcha-left]').getAttribute('title')) || ''));
  if (OUT) await page.screenshot({ path: `${OUT}/fit-${w}x${hh}.png` });
  check(`${w}×${hh}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// shorter windows (the smallest app window is 800 × 560): the form scrolls
// itself when the captcha is reached, and keeps it whole step to step
for (const [w, hh] of [[1280, 720], [1024, 640], [800, 560]]) {
  const t = `${w}×${hh}`;
  const { ctx, page, errors } = await open({ viewport: { width: w, height: hh } });
  await replyForm(page);
  const f0 = await fit(page);
  check(`${t}: too short for all of it: the form scrolls`, f0.scroll > 0, f0.scroll);
  check(`${t}: while typing, it stays where the comment is`, f0.top === 0);
  await page.locator('[data-key="compose-slider"]').focus();
  await settle(page, 150);
  const f1 = await fit(page);
  check(`${t}: reaching the captcha shows all of it`, f1.whole && f1.top > 0, JSON.stringify(f1));
  // a step answered: the form is drawn again and stays scrolled
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await settle(page, 300);
  const f2 = await fit(page);
  check(`${t}: the next step: still all of the captcha in view`, f2.whole && f2.top > 0, JSON.stringify(f2));
  if (OUT) await page.screenshot({ path: `${OUT}/fit-${w}x${hh}.png` });
  check(`${t}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// a catalog with its new-thread form open: Refresh and New thread stay a
// click away (the form keeps clear of the panes' header buttons)
for (const hh of [720, 800, 1080]) {
  const { ctx, page, errors } = await open({ viewport: { width: 1280, height: hh } });
  // (another query, so it loads anew: a change after # alone does not)
  await page.goto(`${BASE}index.html?mock-delay=1#panes=${encodeURIComponent(JSON.stringify([{ kind: 'board', board: 'g' }]))}`);
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await page.locator('[data-key="new-thread"]').click();
  await page.waitForSelector('.composer .captcha__stage');
  await settle(page, 300);
  const free = await page.evaluate(() =>
    ['new-thread', 'catalog-refresh'].map((k) => {
      const r = document.querySelector(`[data-pane="0"] [data-key="${k}"]`).getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit?.closest(`[data-key="${k}"]`)); // a click there reaches it
    }),
  );
  check(`1280×${hh} catalog: New thread and Refresh take a click with the form open`, free.every(Boolean), JSON.stringify(free));
  await page.locator('[data-key="new-thread"]').click({ button: 'right', timeout: 3000 }).catch(() => {});
  await page.waitForSelector('.pastas', { timeout: 2000 }).catch(() => {});
  check(`1280×${hh} catalog: right-click on New thread still works with the form open`, (await page.locator('.pastas').count()) > 0);
  check(`1280×${hh} catalog: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------------------------ widths × themes
for (const theme of ['dark', 'light']) {
  for (const width of [360, 390, 1280]) {
    const tag = `${width} ${theme}`;
    const { ctx, page, outside, errors } = await open({ viewport: { width, height: width < 1000 ? 760 : 800 }, settings: { ...SETTINGS, theme } });
    await replyForm(page);
    await pasteImage(page);
    await settle(page, 400);
    check(`${tag}: no page scroll sideways`, !(await hScroll(page)));
    const clear = await page.evaluate(() => {
      const ta = document.querySelector('[data-key="compose-com"]').getBoundingClientRect();
      const file = document.querySelector('.composer__file').getBoundingClientRect();
      return ta.bottom <= file.top + 1 && ta.height >= 63;
    });
    check(`${tag}: the comment box is whole, above the file row`, clear);
    check(`${tag}: the preview shows`, (await page.locator('[data-key="compose-preview"] img').count()) === 1);
    check(`${tag}: the width edge only where the form floats free`, (await page.locator('[data-key="compose-edge"]').isVisible()) === width > 720);
    if (OUT) await page.screenshot({ path: `${OUT}/${width}-${theme}.png` });
    check(`${tag}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${tag}: nothing asked of other hosts`, outside.length === 0, outside.slice(0, 3).join(' '));
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`\n${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
