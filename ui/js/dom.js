// Tiny DOM helpers. Text always goes in through textContent.
import { log } from './log.js';
import { errorKind } from './log-model.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** h('button', { class: 'btn', onclick }, 'Label', childNode) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, String(val));
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Starts a video that should play by itself. WebKit lets a video with
 *  sound start on its own only right after a click: without one (a thread
 *  that expands its files by itself) the video starts muted rather than not
 *  at all, and its controls unmute it. Call before `src` is set. */
export function autoplay(v) {
  const act = globalThis.navigator?.userActivation;
  if (act && !act.isActive) v.muted = true;
  // where userActivation is missing: try with sound, then muted
  v.addEventListener(
    'loadeddata',
    () => {
      if (!v.paused || !v.isConnected) return;
      Promise.resolve(v.play()).catch((e) => {
        if (e?.name !== 'NotAllowedError') return;
        v.muted = true;
        Promise.resolve(v.play()).catch(() => {});
      });
    },
    { once: true },
  );
  return v;
}

export function clear(el) {
  while (el.firstChild) el.firstChild.remove();
  return el;
}

// A redrawn pane is put back where it was scrolled to. That fires a scroll
// event a frame later, which is not the person scrolling: a menu or a
// preview that closes on scroll asks isRestoreScroll() first.
const restored = new WeakMap(); // element → the scrollTop it was put back to

/** Puts an element back at a scroll position, as a redraw does. */
export function restoreScroll(el, top) {
  el.scrollTop = top;
  restored.set(el, el.scrollTop);
}

/** Whether a scroll event is only restoreScroll() taking effect: the
 *  element is still where it was put back. Once it is scrolled anywhere
 *  else, its scroll events count as the person's again. */
export function isRestoreScroll(e) {
  const el = e?.target;
  if (!el || !restored.has(el)) return false;
  if (el.scrollTop === restored.get(el)) return true;
  restored.delete(el);
  return false;
}

const ICONS = {
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  x: ['M6 6l12 12', 'M18 6L6 18'],
  minus: ['M5 12h14'],
  square: ['M6 6h12v12H6z'],
  info: ['M12 8h.01', 'M11 12h1v5h1', 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z'],
  shield: ['M12 3l7 3v6c0 4.5-3 7.5-7 9c-4-1.5-7-4.5-7-9V6z'],
  wifiOff: ['M3 3l18 18', 'M8.5 16.5a5 5 0 0 1 7 0', 'M5 12.5a10 10 0 0 1 4.2-2.4', 'M12 20h.01', 'M2 8.8a15 15 0 0 1 4.3-2.6', 'M14.8 10.2A10 10 0 0 1 19 12.5', 'M10.7 5.1A15 15 0 0 1 22 8.8'],
  eye: ['M2 12s3.6-7 10-7s10 7 10 7s-3.6 7-10 7s-10-7-10-7z', 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z'],
  film: ['M4 4h16v16H4z', 'M8 4v16', 'M16 4v16', 'M4 8h4', 'M4 16h4', 'M16 8h4', 'M16 16h4'],
  bell: ['M6 16V11a6 6 0 1 1 12 0v5l2 2H4z', 'M10 20a2 2 0 0 0 4 0'],
  folder: ['M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  // the copy sheets with a plus on the front one: keep as a pasta
  'copy-plus': ['M9 9h11v11H9z', 'M5 15H4V4h11v1', 'M14.5 12v5', 'M12 14.5h5'],
  trash: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-12', 'M9 7V4h6v3'],
  download: ['M12 4v11', 'M7 10l5 5l5-5', 'M5 20h14'],
  upload: ['M12 20V9', 'M7 14l5-5l5 5', 'M5 4h14'],
  images: ['M4 6h16v12H4z', 'M4 15l4-4l4 4l3-3l5 5', 'M15 9.5h.01'],
  tag: ['M3 12V4h8l9 9l-8 8z', 'M7.5 7.5h.01'],
  layers: ['M12 4l8 4l-8 4l-8-4z', 'M4 12l8 4l8-4', 'M4 16l8 4l8-4'],
  refresh: ['M20 11a8 8 0 1 0-2.3 5.7', 'M20 4v7h-7'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
  play: ['M8 5.5v13l10.5-6.5z'],
  pause: ['M8.5 5.5v13', 'M15.5 5.5v13'],
  search: ['M10.5 17a6.5 6.5 0 1 0 0-13a6.5 6.5 0 0 0 0 13z', 'M15.2 15.2L20 20'],
  chart: ['M4 20h16', 'M7 16v-5', 'M12 16V6', 'M17 16v-8'],
  grid: ['M4 4h7v7H4z', 'M13 4h7v7h-7z', 'M4 13h7v7H4z', 'M13 13h7v7h-7z'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  panel: ['M4 4h16v16H4z', 'M15 4v16'],
  settings: ['M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z', 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3a1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8a1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5a1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'],
  arrowLeft: ['M19 12H5', 'M11 6l-6 6l6 6'],
  arrowDown: ['M12 5v14', 'M6 13l6 6l6-6'],
  sparkle: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z'],
  maximize: ['M6 6h12v12H6z'],
  expand: ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
  collapse: ['M9 4v5H4', 'M15 4v5h5', 'M9 20v-5H4', 'M15 20v-5h5'],
  bookmark: ['M6 4h12v16l-6-4l-6 4z'],
  star: ['M12 3.5l2.6 5.3l5.9.9l-4.3 4.1l1 5.8L12 16.9l-5.2 2.7l1-5.8l-4.3-4.1l5.9-.9z'],
  sidebar: ['M4 4h16v16H4z', 'M9 4v16'],
  swap: ['M7 7h12', 'M15 3l4 4l-4 4', 'M17 17H5', 'M9 13l-4 4l4 4'],
  reply: ['M10 8L5 12l5 4', 'M5 12h9a5 5 0 0 1 5 5v1'],
  plus: ['M12 5v14', 'M5 12h14'],
  splitOpen: ['M4 4h16v16H4z', 'M12 4v16', 'M15 10l2 2l-2 2'],
  more: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  eyeOff: ['M3 3l18 18', 'M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4', 'M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
  // Four heart-shaped leaves (tips at the centre, clockwise from the top)
  // and a curved stem. A part given as [d, class] carries that class, so
  // CSS can move it: .clover-anim and .clover-done in app.css.
  clover: [
    ['M14.5 14.5c2.2 1.3 3.8 3.3 4.8 6.3', 'clover__stem'],
    ['M12 10.7C10.67 9.45 8.2 7.95 8.2 5.7A1.9 1.9 0 0 1 12 5.7A1.9 1.9 0 0 1 15.8 5.7C15.8 7.95 13.33 9.45 12 10.7z', 'clover__leaf clover__leaf--1'],
    ['M13.3 12C14.55 10.67 16.05 8.2 18.3 8.2A1.9 1.9 0 0 1 18.3 12A1.9 1.9 0 0 1 18.3 15.8C16.05 15.8 14.55 13.33 13.3 12z', 'clover__leaf clover__leaf--2'],
    ['M12 13.3C13.33 14.55 15.8 16.05 15.8 18.3A1.9 1.9 0 0 1 12 18.3A1.9 1.9 0 0 1 8.2 18.3C8.2 16.05 10.67 14.55 12 13.3z', 'clover__leaf clover__leaf--3'],
    ['M10.7 12C9.45 13.33 7.95 15.8 5.7 15.8A1.9 1.9 0 0 1 5.7 12A1.9 1.9 0 0 1 5.7 8.2C7.95 8.2 9.45 10.67 10.7 12z', 'clover__leaf clover__leaf--4'],
  ],
};

/** An icon: an inline SVG, aria-hidden, drawn in currentColor. An icon
 *  with classed parts also carries icon--<name>: icon('clover') is
 *  svg.icon.icon--clover holding path.clover__stem and four
 *  path.clover__leaf (clover__leaf--1 to --4, clockwise from the top). */

export function icon(name, extraClass = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const parts = ICONS[name] || [];
  const own = parts.some(Array.isArray) ? `icon--${name}` : '';
  svg.setAttribute('class', ['icon', own, extraClass].filter(Boolean).join(' '));
  svg.setAttribute('aria-hidden', 'true');
  for (const part of parts) {
    const [d, cls] = Array.isArray(part) ? part : [part];
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    if (cls) p.setAttribute('class', cls);
    svg.append(p);
  }
  return svg;
}

// The clover's update animation: .clover-anim on a button (or on the svg)
// while the work runs, then .clover-done for a short pop (app.css). The
// state is kept per run key: the button's data-clover (what it updates: a
// pane's thread or catalog), else its data-key. So a button drawn anew
// meanwhile for the same work takes it back (cloverBusy() finds it by that
// key, and a renderer may ask cloverClass(key) when it draws the button),
// and one drawn for other work (another tab of the pane) does not.
export const CLOVER_MIN_MS = 600;
export const CLOVER_DONE_MS = 420;
const cloverRuns = new Map(); // run key → { n, since, state, timer, el }

/** The class a button with this run key (data-clover, else data-key)
 *  should carry right now: 'clover-anim', 'clover-done' or ''. */
export function cloverClass(key) {
  return (key && cloverRuns.get(key)?.state) || '';
}

/**
 * Plays the clover's update animation on a button while `work` (a promise,
 * or a function returning one) runs: .clover-anim (and aria-busy) for at
 * least CLOVER_MIN_MS, then .clover-done for CLOVER_DONE_MS. Returns a
 * promise that settles as the work does (its value, or its error); the
 * animation's tail does not delay it. When the button is replaced in the
 * DOM meanwhile, the state moves to the element with the same data-key in
 * the document (a button without a data-key cannot be followed). Calls for
 * the same data-key while one runs join it: one spin until the last ends.
 */
export function cloverBusy(button, work) {
  const attr = button?.dataset?.clover ? 'data-clover' : 'data-key';
  const key = button?.dataset?.clover || button?.dataset?.key || '';
  const run = (key && cloverRuns.get(key)) || { n: 0, since: 0, state: '', timer: 0, el: button };
  if (key) cloverRuns.set(key, run);
  if (button?.isConnected || !run.el) run.el = button;
  const target = () => {
    if (!key || run.el?.isConnected) return run.el;
    const found = document.querySelector(`[${attr}="${globalThis.CSS?.escape ? CSS.escape(key) : key}"]`);
    if (found) run.el = found;
    return found;
  };
  const show = (state) => {
    run.state = state;
    const el = target();
    if (!el) return;
    el.classList.toggle('clover-anim', state === 'clover-anim');
    el.classList.toggle('clover-done', state === 'clover-done');
    if (state === 'clover-anim') el.setAttribute('aria-busy', 'true');
    else el.removeAttribute('aria-busy');
  };
  clearTimeout(run.timer);
  run.n++;
  if (run.state !== 'clover-anim') {
    run.since = performance.now();
    show('clover-anim');
  }
  const settle = () => {
    if (--run.n > 0) return;
    const left = Math.max(0, CLOVER_MIN_MS - (performance.now() - run.since));
    run.timer = setTimeout(() => {
      show('clover-done');
      run.timer = setTimeout(() => {
        show('');
        if (cloverRuns.get(key) === run) cloverRuns.delete(key);
      }, CLOVER_DONE_MS);
    }, left);
  };
  let p;
  try {
    p = Promise.resolve(typeof work === 'function' ? work() : work);
  } catch (e) {
    p = Promise.reject(e);
  }
  p.then(settle, settle);
  return p;
}

let toastTimer = 0;
export function toast(message) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = message;
  el.dataset.show = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => delete el.dataset.show, 1800);
}

// `text` may be a promise (text still coming from the app): the copy then
// starts inside the click and the text follows. WebKitGTK 2.50 (the
// AppImage's) refuses a copy made after a wait (NotAllowedError).
export async function copyText(text) {
  if (typeof text !== 'string' && typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
    try {
      const blob = Promise.resolve(text).then((s) => new Blob([s], { type: 'text/plain' }));
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    } catch (e) {
      // the ways below
      log.debug('ui', 'copy.fallback', { step: 'item', kind: errorKind(e) });
    }
  }
  text = await text;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    // Fallback for webviews without the async clipboard.
    log.debug('ui', 'copy.fallback', { step: 'text', kind: errorKind(e) });
    const ta = h('textarea', { 'aria-hidden': 'true', readonly: true });
    ta.value = text;
    ta.style.setProperty('position', 'fixed');
    ta.style.setProperty('opacity', '0');
    document.body.append(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
      log.warn('ui', 'copy.failed', { kind: errorKind(e) });
    }
    ta.remove();
    return ok;
  }
}
