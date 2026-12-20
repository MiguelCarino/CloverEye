// A thread opened with Ctrl/⌘ held is watched, and a bell flies to its row
// under Watched threads (shell.js openTab → watchOpened → flyToWatched);
// a middle click only opens the tab. Alt+1…9 pick a tab (tabs-model.js
// tabKeyAction). Settings → Assistant starts llama.cpp's server with a
// small model picked for the computer (ai-setup-view.js serverEl, the mock
// bridge's aiServerStart: it "downloads", "loads", then answers), stops
// it, says why a start failed, and how to install llama.cpp when it is not
// there. Then 360, 390 and 1280 px in both themes (no page scroll
// sideways, no console errors, nothing asked of other hosts).
// usage: SHOTS_DIR=dir node tests/e2e/watch-keys-ai.mjs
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

function seed(settings) {
  try {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('clovereye.settings', JSON.stringify(settings));
      sessionStorage.setItem('seeded', '1');
    }
  } catch {}
}

const browser = await pw.chromium.launch();

async function open(query = '', hash = '', { viewport = { width: 1280, height: 800 }, settings = SETTINGS } = {}) {
  const ctx = await browser.newContext({ viewport });
  const outside = await serveUi(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(seed, settings);
  await page.goto(`${BASE}index.html?mock-delay=0${query}${hash}`);
  return { ctx, page, outside, errors };
}

const panesHash = (list) => `#panes=${encodeURIComponent(JSON.stringify(list))}`;
const settle = (page, ms = 200) => page.waitForTimeout(ms);
const tabs = async (page) => (await page.evaluate(() => window.__ceDebug.tabs())).panes[0];
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('clovereye.settings') || '{}'));
const hScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1 || document.body.scrollWidth > document.body.clientWidth + 1);

// ------------------------------------------- Ctrl+click watches, Alt+digit
{
  const { ctx, page, outside, errors } = await open('', panesHash([{ kind: 'board', board: 'g' }]));
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await settle(page, 300);
  const cards = page.locator('[data-pane="0"] .catalog .catalog-card');
  const no = async (i) => Number(/(\d+)$/.exec((await cards.nth(i).getAttribute('data-key')) || '')?.[1]);
  const first = await no(0);
  check('nothing watched yet', (await page.locator('nav.rail [data-key^="watched-"]').count()) === 0);

  await cards.nth(0).click({ modifiers: ['Control'] });
  await settle(page, 60);
  const flying = await page.evaluate(() => ({ bell: document.querySelectorAll('.watch-fly').length, ghost: document.querySelectorAll('.watch-ghost').length }));
  check('Ctrl+click: a bell flies off the card', flying.bell === 1 && flying.ghost <= 1, JSON.stringify(flying));
  check('Ctrl+click: the thread is a background tab', (await tabs(page)).views.length === 2 && (await tabs(page)).active === 0);
  const row = page.locator(`nav.rail [data-key="watched-g-${first}"]`);
  check('Ctrl+click: the thread is watched (its row in the sidebar)', (await row.count()) === 1);
  await page.waitForFunction(() => !document.querySelector('.watch-fly'), null, { timeout: 2000 }).catch(() => {});
  check('the bell lands: its row lights up', await row.evaluate((el) => el.classList.contains('watch-landed')));
  check('the flight leaves nothing behind', (await page.locator('.watch-fly, .watch-ghost').count()) === 0);
  check('watched in the settings stored', (await stored(page)).watched?.some((w) => w.board === 'g' && w.no === first));
  check('the card’s bell says it is watched', (await page.locator(`[data-pane="0"] .catalog-card__watch--on`).count()) === 1);

  // Ctrl+click again: still watched (never unwatched), no second tab
  await cards.nth(0).click({ modifiers: ['Control'] });
  await settle(page, 300);
  check('Ctrl+click on a watched thread keeps it watched, no flight', (await row.count()) === 1 && (await page.locator('.watch-fly').count()) === 0);
  check('and opens no copy', (await tabs(page)).views.length === 2);

  // a middle click opens a tab only
  const second = await no(1);
  await cards.nth(1).click({ button: 'middle' });
  await settle(page, 300);
  check('a middle click opens a tab and does not watch', (await tabs(page)).views.length === 3 && (await page.locator(`nav.rail [data-key="watched-g-${second}"]`).count()) === 0);

  // Ctrl+Shift+click: a tab in front, watched too
  const third = await no(2);
  await cards.nth(2).click({ modifiers: ['Control', 'Shift'] });
  await page.waitForSelector('[data-pane="0"] .thread .post');
  await settle(page, 900);
  const t = await tabs(page);
  check('Ctrl+Shift+click: in front, and watched', t.views.length === 4 && t.active === 3 && (await page.locator(`nav.rail [data-key="watched-g-${third}"]`).count()) === 1, JSON.stringify(t));

  // Alt+1…9: the tabs (focus out of any box)
  await page.locator('[data-pane="0"] .pane__head').click({ position: { x: 4, y: 4 } });
  await page.keyboard.press('Alt+1');
  await settle(page);
  check('Alt+1: the first tab', (await tabs(page)).active === 0);
  await page.keyboard.press('Alt+2');
  await settle(page);
  check('Alt+2: the second', (await tabs(page)).active === 1);
  await page.keyboard.press('Alt+9');
  await settle(page);
  check('Alt+9: the last', (await tabs(page)).active === 3);
  await page.keyboard.press('Meta+1');
  await settle(page);
  check('⌘1 (a Mac): the first', (await tabs(page)).active === 0);

  // a narrow window: the sidebar is hidden, the bell lands on its button
  await page.setViewportSize({ width: 390, height: 800 });
  await settle(page, 300);
  await page.keyboard.press('Alt+1');
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await settle(page, 300);
  await cards.nth(4).click({ modifiers: ['Control'] });
  await page.waitForFunction(() => !document.querySelector('.watch-fly'), null, { timeout: 2000 }).catch(() => {});
  check('narrow: the bell lands on the sidebar’s button', await page.locator('[data-key="rail-toggle"]').evaluate((el) => el.classList.contains('watch-landed')));
  check('narrow: no page scroll sideways', !(await hScroll(page)));

  check('no console errors (watch, keys)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (watch, keys)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// reduced motion: nothing flies, the row lights up
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
  await serveUi(ctx);
  const page = await ctx.newPage();
  await page.addInitScript(seed, SETTINGS);
  await page.goto(`${BASE}index.html?mock-delay=0${panesHash([{ kind: 'board', board: 'g' }])}`);
  await page.waitForSelector('[data-pane="0"] .catalog .catalog-card');
  await settle(page, 300);
  await page.locator('[data-pane="0"] .catalog .catalog-card').first().click({ modifiers: ['Control'] });
  await settle(page, 50);
  check('reduced motion: no flight', (await page.locator('.watch-fly').count()) === 0);
  check('reduced motion: the row lights up at once', (await page.locator('nav.rail .watch-landed').count()) === 1);
  await ctx.close();
}

// ------------------------------------------- the model server
const assistant = async (page) => {
  // Settings from the sidebar (a panes link does not restore it)
  await page.waitForSelector('nav.rail [data-key="settings"]', { state: 'attached' });
  if ((await page.locator('#set-ai-section').count()) === 0) {
    // a narrow window: the sidebar opens from its button first
    if (!(await page.locator('nav.rail [data-key="settings"]').isVisible())) await page.locator('[data-key="rail-toggle"]').click();
    await page.locator('nav.rail [data-key="settings"]').click();
  }
  await page.waitForSelector('#set-ai-section [data-key="ai-detect"]');
  await page.waitForFunction(() => !document.querySelector('#set-ai-section [data-key="ai-detect"]')?.disabled);
  await page.locator('#set-ai-section').scrollIntoViewIfNeeded();
  await settle(page, 200);
};
const aiSettings = async (page) => (await stored(page)).ai || {};

{
  const { ctx, page, outside, errors } = await open('&mock-ai=none', panesHash([{ kind: 'board', board: 'g' }]));
  await assistant(page);
  const models = await page.locator('#set-ai-section .ai-model').evaluateAll((els) =>
    els.map((el) => ({ alias: el.querySelector('input').value, on: el.querySelector('input').checked, off: el.querySelector('input').disabled, rec: Boolean(el.querySelector('.pill--ok')) })),
  );
  check('a 12 GB card: the small models, and the bigger ones since they fit', models.map((m) => m.alias).join(',') === 'gemma-3-1b-it,llama-3.2-3b-instruct,qwen3-4b-instruct,gemma-3-4b-it,llama-3.1-8b-instruct,gemma-3-12b-it' && models.every((m) => !m.off), JSON.stringify(models.map((m) => m.alias)));
  check('Gemma 3 4B recommended, and picked', models.find((m) => m.rec)?.alias === 'gemma-3-4b-it' && models.find((m) => m.on)?.alias === 'gemma-3-4b-it', JSON.stringify(models));
  check('the command to run it by hand names the model picked', (await page.locator('#set-ai-section [data-key="ai-copy-run"]').count()) === 1 && (await page.locator('#set-ai-section .ai-start .command code').last().textContent()).includes('gemma-3-4b-it-GGUF'));

  // pick the smallest, then Start
  await page.locator('#set-ai-section [data-key="ai-server-gemma-3-1b-it"]').check();
  await page.locator('#set-ai-section [data-key="ai-server-start"]').click();
  await page.waitForSelector('#set-ai-section .ai-server[data-state="downloading"]', { timeout: 3000 }).catch(() => {});
  const down = await page.locator('#set-ai-section .ai-server').getAttribute('data-state').catch(() => '');
  check('Start: it downloads first', down === 'downloading', down);
  check('downloading: says which model and how big', ((await page.locator('#set-ai-section .ai-server__line').textContent()) || '').includes('Gemma 3 1B (0.8 GB'));
  check('downloading: the server’s last line, and Stop', (await page.locator('#set-ai-section .ai-server__out').count()) === 1 && (await page.locator('#set-ai-section [data-key="ai-server-stop"]').count()) === 1);
  if (OUT) await page.locator('#set-ai-section').screenshot({ path: `${OUT}/ai-downloading.png` });
  await page.waitForSelector('#set-ai-section .ai-server[data-state="loading"]', { timeout: 3000 }).catch(() => {});
  check('then it loads', (await page.locator('#set-ai-section .ai-server[data-state="loading"]').count()) === 1);
  await page.waitForSelector('#set-ai-section .ai-server[data-state="ready"]', { timeout: 5000 }).catch(() => {});
  check('then it runs', (await page.locator('#set-ai-section .ai-server[data-state="ready"]').count()) === 1);
  await settle(page, 300);
  let ai = await aiSettings(page);
  check('ready: the assistant is on with its model', ai.enabled === true && ai.kind === 'llamacpp' && ai.port === 8080 && ai.model === 'gemma-3-1b-it' && ai.server === 'ggml-org/gemma-3-1b-it-GGUF:Q4_K_M', JSON.stringify(ai));
  check('ready: Ask is in the sidebar', (await page.locator('nav.rail [data-key="ask"]').count()) === 1);
  check('ready: the model list shows it', ((await page.locator('#set-ai-section [data-key="ai-model"]').textContent()) || '').includes('gemma-3-1b-it'));
  if (OUT) await page.locator('#set-ai-section').screenshot({ path: `${OUT}/ai-ready.png` });

  // Stop: the server goes, the assistant is off, the models are offered again
  await page.locator('#set-ai-section [data-key="ai-server-stop"]').click();
  await page.waitForSelector('#set-ai-section .ai-start', { timeout: 3000 }).catch(() => {});
  await settle(page, 300);
  ai = await aiSettings(page);
  check('Stop: the assistant is off and not started again at launch', ai.enabled === false && ai.server === '', JSON.stringify(ai));
  check('Stop: the models are offered again', (await page.locator('#set-ai-section [data-key="ai-server-start"]').count()) === 1);

  check('no console errors (server)', errors.length === 0, errors.slice(0, 3).join(' | '));
  check('nothing asked of other hosts (server)', outside.length === 0, outside.slice(0, 3).join(' '));
  await ctx.close();
}

// launch: the server it started before starts again while the assistant is on
{
  const on = { ...SETTINGS, ai: { enabled: true, kind: 'llamacpp', port: 8080, model: 'gemma-3-1b-it', reach: 'normal', server: 'ggml-org/gemma-3-1b-it-GGUF:Q4_K_M' } };
  const { ctx, page, errors } = await open('&mock-ai=none', panesHash([{ kind: 'board', board: 'g' }]), { settings: on });
  await assistant(page);
  const st = await page.locator('#set-ai-section [data-key="ai-server"]').getAttribute('data-state');
  check('at launch: the server starts by itself', ['starting', 'downloading', 'loading', 'ready'].includes(st), st);
  await page.waitForSelector('#set-ai-section .ai-server[data-state="ready"]', { timeout: 5000 }).catch(() => {});
  check('at launch: and runs', (await page.locator('#set-ai-section .ai-server[data-state="ready"]').count()) === 1);
  check('no console errors (launch)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// a start that fails: why, and what the server said
{
  const { ctx, page, errors } = await open('&mock-ai=startfail', panesHash([{ kind: 'board', board: 'g' }]));
  await assistant(page);
  await page.locator('#set-ai-section [data-key="ai-server-start"]').click();
  await page.waitForSelector('#set-ai-section [data-key="ai-server-failed"]', { timeout: 4000 }).catch(() => {});
  check('a failed start: says so, with the server’s last lines', (await page.locator('#set-ai-section [data-key="ai-server-failed"] pre').count()) === 1 && ((await page.locator('#set-ai-section [data-key="ai-server-failed"] pre').textContent()) || '').includes('out of memory'));
  check('a failed start: the models are offered again', (await page.locator('#set-ai-section [data-key="ai-server-start"]').count()) === 1);
  check('a failed start: the assistant stays off', (await aiSettings(page)).enabled !== true);
  if (OUT) await page.locator('#set-ai-section').screenshot({ path: `${OUT}/ai-failed.png` });
  check('no console errors (failed start)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// no llama-server: how to install it, no Start
{
  const { ctx, page, errors } = await open('&mock-ai=nollama', panesHash([{ kind: 'board', board: 'g' }]));
  await assistant(page);
  check('no llama.cpp: the install command, no Start', (await page.locator('#set-ai-section [data-key="ai-copy-install"]').count()) === 1 && (await page.locator('#set-ai-section [data-key="ai-server-start"]').count()) === 0);
  check('no console errors (no llama.cpp)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// setup's Assistant step offers it too
{
  const { ctx, page, errors } = await open('&mock-ai=none', '', { settings: null });
  await page.waitForSelector('#setup:not([hidden]) .step__title');
  for (let k = 0; k < 7; k++) {
    await page.locator('#nextBtn').click();
    await settle(page, 250);
    if ((await page.locator('#setup [data-key="ai-detect"]').count()) > 0) break;
  }
  await page.waitForSelector('#setup [data-key="ai-server-start"]', { timeout: 3000 }).catch(() => {});
  check('setup: the Assistant step offers to start the server', (await page.locator('#setup [data-key="ai-server-start"]').count()) === 1);
  if ((await page.locator('#setup [data-key="ai-server-start"]').count()) === 1) {
    await page.locator('#setup [data-key="ai-server-start"]').click();
    await page.waitForSelector('#setup .ai-server[data-state="ready"]', { timeout: 5000 }).catch(() => {});
    check('setup: it runs, and the switch is on', (await page.locator('#setup .ai-server[data-state="ready"]').count()) === 1 && (await page.locator('#setup [data-key="switch-ai"]').getAttribute('aria-checked')) === 'true');
  }
  check('no console errors (setup)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// a 4 GB card: the bigger ones are not listed, the 4B Gemma is too big
{
  const { ctx, page, errors } = await open('&mock-ai=none&mock-vram=4', panesHash([{ kind: 'board', board: 'g' }]));
  await assistant(page);
  const models = await page.locator('#set-ai-section .ai-model').evaluateAll((els) => els.map((el) => ({ alias: el.querySelector('input').value, off: el.querySelector('input').disabled, rec: Boolean(el.querySelector('.pill--ok')) })));
  check('a 4 GB card: no bigger models listed', !models.some((m) => /8b|12b/.test(m.alias)), JSON.stringify(models.map((m) => m.alias)));
  check('a 4 GB card: Llama 3.2 3B recommended, Gemma 3 4B too big', models.find((m) => m.rec)?.alias === 'llama-3.2-3b-instruct' && models.find((m) => m.alias === 'gemma-3-4b-it')?.off === true, JSON.stringify(models));
  check('no console errors (4 GB)', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();
}

// widths and themes: the model list and a running start
for (const width of [360, 390, 1280]) {
  for (const theme of ['dark', 'light']) {
    const { ctx, page, outside, errors } = await open('&mock-ai=none', panesHash([{ kind: 'board', board: 'g' }]), { viewport: { width, height: 800 }, settings: { ...SETTINGS, theme } });
    await assistant(page);
    check(`${width} ${theme}: no page scroll sideways (models)`, !(await hScroll(page)));
    const fits = await page.locator('#set-ai-section .ai-model').evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1));
    check(`${width} ${theme}: each model fits its row`, fits);
    if (OUT) await page.locator('#set-ai-section .ai-start').screenshot({ path: `${OUT}/ai-models-${width}-${theme}.png` });
    await page.locator('#set-ai-section [data-key="ai-server-start"]').click();
    await page.waitForSelector('#set-ai-section .ai-server[data-state="downloading"]', { timeout: 3000 }).catch(() => {});
    check(`${width} ${theme}: no page scroll sideways (downloading)`, !(await hScroll(page)));
    if (OUT) await page.locator('#set-ai-section .ai-server').screenshot({ path: `${OUT}/ai-progress-${width}-${theme}.png` });
    check(`${width} ${theme}: no console errors`, errors.length === 0, errors.slice(0, 3).join(' | '));
    check(`${width} ${theme}: nothing asked of other hosts`, outside.length === 0, outside.slice(0, 3).join(' '));
    await ctx.close();
  }
}

await browser.close();
console.log(results.join('\n'));
console.log(`${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
