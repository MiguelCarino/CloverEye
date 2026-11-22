// The embed player's native view, without the DOM (embeds.js draws it).
//
// In the app the player's picture is a small web view of its own, laid over
// the player's box by the Rust core (embed.rs): YouTube plays only for a page
// that names itself in the Referer header, and the app's page cannot. A
// native view draws above every element of the page, so the page keeps it
// placed over the box. Something of the page's own over the player (a
// dialog, a menu, a preview, the reply form) hides the view, or, when it
// only reaches an edge of it (the folded reply form, the saved-replies pill,
// a preview's side), the view shrinks to the part left clear.

/** What can be drawn over the player: modal dialogs, and the floating
 *  layers above the player's z-index (app.css: menus, the pastas panel, the
 *  gallery, quote and hover previews, the reply form and its tray, the
 *  splash). The toast sits under the player, as it always did. An element
 *  in full screen covers it too (embeds.js adds document.fullscreenElement:
 *  a :fullscreen in this list would break the whole query where the
 *  engine does not know it). */
export const COVER_SELECTOR = [
  'dialog[open]',
  '[role="dialog"]',
  '[role="menu"]',
  '.splash',
  '.menu',
  '.pastas',
  '.gallery',
  '.hover-preview',
  '.quote-preview',
  '.composer',
  '.reply-tray',
].join(', ');

/** A box as the core wants it: whole CSS pixels, the page's width (for its
 *  zoom) and its pixel ratio (a window moved to a screen of another scale
 *  keeps its CSS box, and Windows must place the view again). */
export function rectFor(box, viewWidth, ratio = 1) {
  const r = (n) => Math.round(Number(n) || 0);
  const k = Number(ratio);
  return { x: r(box.left ?? box.x), y: r(box.top ?? box.y), width: r(box.width), height: r(box.height), viewWidth: r(viewWidth), ratio: Number.isFinite(k) && k > 0 ? Math.round(k * 1000) / 1000 : 1 };
}

/** Whether two rects (rectFor) are the same place. */
export const sameRect = (a, b) =>
  Boolean(a && b) && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && a.viewWidth === b.viewWidth && a.ratio === b.ratio;

/** Whether a rect has a size worth placing a view at. */
export const usableRect = (r) => Boolean(r) && r.width >= 2 && r.height >= 2;

const edges = (b) => {
  const left = b.left ?? b.x;
  const top = b.top ?? b.y;
  return { left, top, right: b.right ?? left + b.width, bottom: b.bottom ?? top + b.height };
};

/** Whether two boxes ({left, top, right, bottom} or {x, y, width, height})
 *  share more than a hairline. */
export function overlaps(a, b) {
  const p = edges(a);
  const q = edges(b);
  return Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1;
}

/** How much of the player must stay clear for the view to show, shrunk to
 *  that part (less: hidden). */
export const MIN_CLEAR = 0.75;

const area = (e) => Math.max(0, e.right - e.left) * Math.max(0, e.bottom - e.top);

/**
 * Whether the view may show, why not, and the part of the player it shows
 * in when something reaches only an edge of it (`clip`, null for all of it).
 * Each cover takes the biggest part of what is left beside it: above,
 * below, left or right of it.
 * @param {object} o
 * @param {object} o.player   the player's box
 * @param {{ box: object, modal?: boolean }[]} [o.covers]  what is drawn over the page
 * @param {boolean} [o.pageHidden]  the window is minimised or hidden
 * @returns {{ show: boolean, reason: null | 'window' | 'modal' | 'covered', clip: null | { left: number, top: number, right: number, bottom: number, width: number, height: number } }}
 */
export function viewState({ player, covers = [], pageHidden = false }) {
  if (pageHidden) return { show: false, reason: 'window', clip: null };
  if (covers.some((c) => c.modal)) return { show: false, reason: 'modal', clip: null };
  if (!player) return { show: true, reason: null, clip: null };
  const whole = edges(player);
  let r = whole;
  for (const c of covers) {
    if (!c.box || !overlaps(c.box, r)) continue;
    const q = edges(c.box);
    const parts = [
      { ...r, bottom: Math.min(r.bottom, q.top) },
      { ...r, top: Math.max(r.top, q.bottom) },
      { ...r, right: Math.min(r.right, q.left) },
      { ...r, left: Math.max(r.left, q.right) },
    ];
    r = parts.reduce((a, b) => (area(b) > area(a) ? b : a));
  }
  if (r === whole) return { show: true, reason: null, clip: null };
  if (area(r) < MIN_CLEAR * area(whole) || r.right - r.left < 2 || r.bottom - r.top < 2) return { show: false, reason: 'covered', clip: null };
  return { show: true, reason: null, clip: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.right - r.left, height: r.bottom - r.top } };
}

/** One queue of calls to the core: each runs after the one before has
 *  answered (or failed). Returns run(fn, onError) → the promise of fn. */
export function createLane() {
  let tail = Promise.resolve();
  return (fn, onError = () => {}) => (tail = tail.then(fn).catch(onError));
}

/**
 * The calls to the core for one player, in order, one at a time: the place
 * and the visibility asked for last are sent once the call before has
 * answered, and only when they differ from what the view has. After close()
 * nothing more is sent. Players that follow one another in a window share
 * a lane (createLane), so a new player's open never overtakes the old one's
 * last call.
 * @param {{ open(src, rect): Promise, place(rect): Promise, show(visible): Promise, close(): Promise }} native
 * @param {{ onError?: (e: any, op: string) => void, lane?: ReturnType<typeof createLane> }} [o]
 */
export function createNativeSync(native, { onError = () => {}, lane = createLane() } = {}) {
  let sent = { rect: null, show: true };
  let want = { rect: null, show: true };
  let opened = false;
  let closed = false;
  let queued = false;
  let chain = Promise.resolve();
  const run = (op, fn) => (chain = lane(fn, (e) => onError(e, op)));
  const flush = () => {
    queued = false;
    if (!opened || closed) return null;
    const jobs = [];
    if (usableRect(want.rect) && !sameRect(want.rect, sent.rect)) {
      const r = want.rect;
      sent.rect = r;
      jobs.push(native.place(r));
    }
    if (want.show !== sent.show) {
      sent.show = want.show;
      jobs.push(native.show(want.show));
    }
    return jobs.length ? Promise.all(jobs) : null;
  };
  return {
    /** Opens the view (the core starts it shown, at `rect`). */
    open(src, rect) {
      want.rect = rect;
      return run('open', async () => {
        if (closed) return;
        await native.open(src, rect);
        sent = { rect, show: true };
        opened = true;
        await flush();
      });
    },
    /** What the page wants now ({ rect?, show? }); sent in turn. */
    want(next) {
      if (closed) return chain;
      if (next.rect) want.rect = next.rect;
      if (typeof next.show === 'boolean') want.show = next.show;
      if (queued) return chain;
      queued = true;
      return run('sync', flush);
    },
    close() {
      if (closed) return chain;
      closed = true;
      return run('close', () => native.close());
    },
    /** Stops without closing the view: the next player's open replaces it
     *  (the core closes the old view itself). */
    abandon() {
      closed = true;
    },
    isOpen: () => opened && !closed,
    sent: () => ({ ...sent }),
  };
}
