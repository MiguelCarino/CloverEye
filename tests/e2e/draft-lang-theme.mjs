// The reply form's Draft (opt-in: ai.drafts, switched on in Settings →
// Assistant or setup's Assistant step): the assistant writes a reply to the
// post quoted last (or the opening post) into the comment, what else was
// written going as notes; Stop, a failure, Ctrl+Z bringing the notes back.
// Nothing is posted. The Update / Refresh buttons in the theme's accent,
// the Green theme, Settings' Language section and setup's language choice.
// Then 360, 390 and 1280 px in the dark, light and green themes (no page
// scroll sideways, no console errors, nothing asked of other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/draft-lang-theme.mjs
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

const AI = { enabled: true, kind: 'llamacpp', port: 8080, model: 'gemma-3-4b-it' };
const SETTINGS = { schema: 1, setupVersion: 3, completedAt: '2026-11-11T00:00:00.000Z', favourites: ['g', 'v'], theme: 'dark', ai: AI };
const DRAFTING = { ...SETTINGS, ai: { ...AI, drafts: true } };
const THREAD = 500010;

function seed(settings) {
  try {
    if (!sessionStorage.getItem('seeded')) {
      if (settings) localStorage.setItem('clovereye.settings', JSON.stringify(settings));
      sessionStorage.setItem('seeded', '1');
    }
  } catch {}
}

const browser = await pw.chromium.launch();

async function open(query = '', hash = '', { viewport = { width: 1280, height: 800 }, settings = SETTINGS, delay = 0 } = {}) {
  const ctx = await browser.newContext({ viewport });
  const outside = await serveUi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(seed, settings);
  await page.goto(`${BASE}index.html?mock-delay=${delay}${query}${hash}`);
  return { ctx, page, outside, errors };
}

const panesHash = (list) => `#panes=${encodeURIComponent(JSON.stringify(list))}`;
const threadHash = panesHash([{ kind: 'thread', board: 'g', no: THREAD }]);
const settle = (page, ms = 200) => page.waitForTimeout(ms);
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('clovereye.settings') || '{}'));
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);
const com = (page) => page.evaluate(() => document.querySelector('[data-key="compose-com"]')?.value ?? null);
const focusPane = (page) => page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
const DRAFT = 'Fair point, but the numbers posted earlier say otherwise. Got a source for that?';

/** The thread, and its reply form opened with R. */
async function replyForm(page) {
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await settle(page, 300);
  await focusPane(page);
  await page.keyboard.press('r');
  await page.waitForSelector('.composer [data-key="compose-com"]');
  await settle(page);
}

/** A post of the thread that is not its opening post. */
const replyNo = (page) =>
  page.evaluate((op) => {
    for (const el of document.querySelectorAll('[data-pane="0"] .thread .post')) {
      const no = Number(/(\d+)$/.exec(el.id || el.dataset.no || '')?.[1]);
      if (no && no !== op) return no;
    }
    return 0;
  }, THREAD);

/** Settings, from the sidebar (a panes link does not restore it). */
async function settings(page) {
  await page.waitForSelector('nav.rail [data-key="settings"]', { state: 'attached' });
  if (!(await page.locator('nav.rail [data-key="settings"]').isVisible())) await page.locator('[data-key="rail-toggle"]').click();
  await page.locator('nav.rail [data-key="settings"]').click();
  await page.waitForSelector('#set-language');
  await settle(page);
}

// ---------------------------------------------------------- off by default
{
  const { ctx, page, outside, errors } = await open('', threadHash);
  await replyForm(page);
  check('Draft is off by default: no button on the reply form', (await page.locator('[data-key="compose-draft"]').count()) === 0);
  await page.keyboard.press('Escape');
  await settings(page);
  await page.waitForSelector('#set-ai-section [data-key="switch-ai-drafts"]');
  const sw = page.locator('#set-ai-section [data-key="switch-ai-drafts"]');
  check('Settings → Assistant has the Draft replies switch, off', (await sw.getAttribute('aria-checked')) === 'false');
  await sw.click();
  await settle(page);
  check('switched on: stored as ai.drafts', (await stored(page)).ai?.drafts === true);
  check('and the switch says so', (await page.locator('#set-ai-section [data-key="switch-ai-drafts"]').getAttribute('aria-checked')) === 'true');
  check('no console errors (switch)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (switch)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// the assistant off: no switch, no button, even with drafts stored on
{
  const { ctx, page } = await open('', threadHash, { settings: { ...DRAFTING, ai: { ...DRAFTING.ai, enabled: false } } });
  await replyForm(page);
  check('assistant off: no Draft button', (await page.locator('[data-key="compose-draft"]').count()) === 0);
  await ctx.close();
}

// ----------------------------------------------------------- a draft
{
  const { ctx, page, outside, errors } = await open('', threadHash, { settings: DRAFTING });
  // the Update button: the theme's accent
  const upd = page.locator('[data-pane="0"] [data-key="thread-refresh"]');
  await page.waitForSelector('[data-pane="0"] [data-key="thread-refresh"]');
  const colours = await upd.evaluate((el) => ({ bg: getComputedStyle(el).backgroundColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), cls: el.className }));
  const probe = await page.evaluate((c) => {
    const d = document.createElement('div');
    d.style.background = c;
    document.body.append(d);
    const v = getComputedStyle(d).backgroundColor;
    d.remove();
    return v;
  }, colours.accent);
  check('Update is in the theme’s accent', /btn--primary/.test(colours.cls) && colours.bg === probe, `${colours.bg} vs ${probe}`);

  await replyForm(page);
  const btn = page.locator('[data-key="compose-draft"]');
  check('drafting on: Draft is on the reply form', (await btn.count()) === 1);
  check('Draft says what it does', /assistant/.test((await btn.getAttribute('aria-label')) || ''));
  const no = await replyNo(page);
  check('a reply post to quote', no > 0, no);
  await page.locator('[data-key="compose-com"]').fill(`>>${no}\nsay it is wrong`);
  await btn.click();
  await page.waitForSelector('[data-key="compose-draft-box"]', { timeout: 2000 }).catch(() => {});
  await page.waitForFunction(() => !document.querySelector('[data-key="compose-draft-box"]'), null, { timeout: 4000 }).catch(() => {});
  check('the draft answers the post quoted, under its quote; the notes are gone', (await com(page)) === `>>${no}\n${DRAFT}`, JSON.stringify(await com(page)));
  check('nothing is posted: the form is still open, Post enabled', (await page.locator('.composer').count()) === 1 && (await page.locator('[data-key="compose-submit"]').isEnabled()));
  check('the comment has the focus, writable', await page.evaluate(() => document.activeElement?.dataset?.key === 'compose-com' && !document.activeElement.readOnly));
  await page.keyboard.press('Control+z');
  await settle(page);
  check('Ctrl+Z brings the notes back', (await com(page)) === `>>${no}\nsay it is wrong`, JSON.stringify(await com(page)));

  // nothing quoted: the opening post
  await page.locator('[data-key="compose-com"]').fill('');
  await btn.click();
  await page.waitForFunction(() => !document.querySelector('[data-key="compose-draft-box"]'), null, { timeout: 4000 }).catch(() => {});
  check('nothing quoted: a draft to the opening post', (await com(page)) === DRAFT, JSON.stringify(await com(page)));
  const logged = await page.evaluate(() => JSON.stringify(window.__ceDebug?.logs?.() || ''));
  check('the log never holds the draft', !logged.includes('Fair point'));
  check('no console errors (draft)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (draft)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// Stop, while the model writes
{
  const { ctx, page, errors } = await open('', threadHash, { settings: DRAFTING, delay: 400 });
  await page.waitForSelector('[data-pane="0"] .thread .post', { timeout: 8000 });
  await replyForm(page);
  await page.locator('[data-key="compose-com"]').fill('keep me');
  await page.locator('[data-key="compose-draft"]').click();
  await page.waitForSelector('[data-key="compose-draft-box"]');
  check('while drafting: the comment is read-only, Post off', await page.evaluate(() => document.querySelector('[data-key="compose-com"]').readOnly && document.querySelector('[data-key="compose-submit"]').disabled));
  check('while drafting: it says which post', /Drafting a reply to >>500010/.test(await page.locator('[data-key="compose-draft-box"]').innerText()));
  check('Stop has the focus', await page.evaluate(() => document.activeElement?.dataset?.key === 'compose-draft-stop'));
  await page.locator('[data-key="compose-draft-stop"]').click();
  await settle(page, 900);
  check('Stop: the comment stays as it was', (await com(page)) === 'keep me', JSON.stringify(await com(page)));
  check('Stop: the box goes, the comment is writable again', (await page.locator('[data-key="compose-draft-box"]').count()) === 0 && !(await page.evaluate(() => document.querySelector('[data-key="compose-com"]').readOnly)));
  check('no console errors (stop)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// minimised while the model writes: the draft is there when it opens again,
// and nothing went into another field
{
  const { ctx, page, errors } = await open('', threadHash, { settings: DRAFTING, delay: 400 });
  await page.waitForSelector('[data-pane="0"] .thread .post', { timeout: 8000 });
  await replyForm(page);
  await page.locator('[data-key="compose-draft"]').click();
  await page.waitForSelector('[data-key="compose-draft-box"]');
  await page.locator('[data-key="compose-min"]').click();
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await settle(page, 1500);
  check('minimised: the form stays folded', (await page.locator('.composer--min').count()) === 1);
  await page.locator('[data-key="compose-restore"]').click();
  await settle(page, 300);
  check('opened again: the draft is in the comment', (await com(page)) === DRAFT, JSON.stringify(await com(page)));
  const stray = await page.evaluate(() => [...document.querySelectorAll('input, textarea')].filter((f) => f.dataset.key !== 'compose-com' && f.value.includes('Fair point')).length);
  check('minimised: nothing went into another field', stray === 0);
  check('no console errors (minimised)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// a failure: why, and the comment untouched
{
  const { ctx, page, errors } = await open('&mock-ai=fail', threadHash, { settings: DRAFTING });
  await replyForm(page);
  await page.locator('[data-key="compose-com"]').fill('mine');
  await page.locator('[data-key="compose-draft"]').click();
  await page.waitForSelector('.composer__ai--error', { timeout: 3000 }).catch(() => {});
  check('a failed draft says why', (await page.locator('.composer__ai--error').count()) === 1, await page.locator('[data-key="compose-draft-box"]').innerText().catch(() => ''));
  check('a failed draft leaves the comment', (await com(page)) === 'mine');
  await page.locator('[data-key="compose-draft-stop"]').click();
  await settle(page);
  check('Close takes the message away', (await page.locator('[data-key="compose-draft-box"]').count()) === 0);
  check('no console errors (failure)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ------------------------------------------------- theme and language
{
  const { ctx, page, errors } = await open('', panesHash([{ kind: 'board', board: 'g' }]));
  await settings(page);
  const nav = await page.locator('.settings-nav').innerText();
  check('Settings lists Language first', /^\s*Language/.test(nav), nav.slice(0, 40));
  check('Language has its own section, with the choice', (await page.locator('section[aria-labelledby="set-language"] [data-key="set-lang"]').count()) === 1);
  check('and none left in Look', (await page.locator('section[aria-labelledby="set-look"] [data-key="set-lang"]').count()) === 0);
  await page.locator('[data-key="set-lang"]').selectOption('es');
  await settle(page, 600);
  check('Spanish: the page says so', (await page.evaluate(() => document.documentElement.lang)) === 'es');
  check('Spanish: the section heading translated', (await page.locator('#set-language').innerText()).trim() === 'Idioma', await page.locator('#set-language').innerText());
  check('stored', (await stored(page)).lang === 'es');
  await page.locator('[data-key="set-lang"]').selectOption('en');
  await settle(page, 400);
  // the Green theme
  const green = page.locator('section[aria-labelledby="set-look"] input[value="green"]');
  check('the theme picker has Green', (await green.count()) === 1);
  await green.check({ force: true });
  await settle(page, 300);
  check('Green: on the page, stored', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'green' && (await stored(page)).theme === 'green');
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  check('Green’s accent is the site’s green', accent === '#0e6a3a', accent);
  if (OUT) await page.screenshot({ path: `${OUT}/settings-green.png` });
  check('no console errors (look)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// setup's Welcome step: the language, at once
{
  const { ctx, page, errors } = await open('', '', { settings: null });
  await page.waitForSelector('[data-key="setup-lang"]');
  await page.locator('[data-key="setup-lang"]').selectOption('ja');
  await settle(page, 600);
  check('setup: the language picked applies at once', (await page.evaluate(() => document.documentElement.lang)) === 'ja');
  check('setup: its own text in it', /CloverEye/.test(await page.locator('.step').first().innerText()) && !/A desktop client for reading/.test(await page.locator('.step').first().innerText()));
  if (OUT) await page.screenshot({ path: `${OUT}/setup-ja.png` });
  await page.locator('[data-key="setup-lang"]').selectOption('en');
  await settle(page, 400);
  check('setup: back to English', (await page.evaluate(() => document.documentElement.lang)) === 'en');
  check('no console errors (setup)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// --------------------------------------------- widths and themes
for (const width of [360, 390, 1280]) {
  for (const theme of ['dark', 'light', 'green']) {
    const { ctx, page, outside, errors } = await open('', threadHash, { viewport: { width, height: 800 }, settings: { ...DRAFTING, theme }, delay: 300 });
    await page.waitForSelector('[data-pane="0"] .thread .post', { timeout: 8000 });
    await replyForm(page);
    await page.locator('[data-key="compose-draft"]').click();
    await page.waitForSelector('[data-ai-text]', { timeout: 3000 }).catch(() => {});
    check(`${width} ${theme}: no page scroll sideways (drafting)`, !(await hScroll(page)));
    const fits = await page.locator('.composer').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    check(`${width} ${theme}: the form fits its width`, fits);
    if (OUT) await page.locator('.composer').screenshot({ path: `${OUT}/draft-${width}-${theme}.png` });
    await page.waitForFunction(() => !document.querySelector('[data-key="compose-draft-box"]'), null, { timeout: 5000 }).catch(() => {});
    check(`${width} ${theme}: the draft lands`, (await com(page)) === DRAFT);
    if (OUT && width === 1280) await page.screenshot({ path: `${OUT}/thread-${theme}.png` });
    check(`${width} ${theme}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${width} ${theme}: nothing asked of other hosts`, outside.length === 0, outside.slice(0, 3).join(' '));
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
