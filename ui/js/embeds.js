// The embed player: one video or track at a time, docked in the window's
// lower-left corner. A frame that leaves the page is torn down, and the
// panes are redrawn on every thread update, so the player lives outside
// them: a playing video keeps playing while the thread updates, scrolls or
// changes. Nothing loads from the embed site before the person clicks Embed
// (link-model.js builds the player's address; only those hosts).
//
// In the app (`native`, bridge.js embed) the picture is a small web view of
// the app's own, laid over the player's box by the Rust core (embed.rs):
// YouTube plays only for a page that names itself in the Referer header,
// which the app's page cannot do for a frame. The box stays in the page and
// the view follows it (embed-model.js); since a native view draws above
// the page, it hides while a dialog, menu, preview, the reply form or an
// element in full screen is over the player, and the box says so; what only
// reaches an edge of it shrinks the view to the part left clear. The view is not part of the page:
// Tab never goes into it (a click does; Esc in the player's bar or the page
// closes it). In a browser (the mock, the preview) the picture is a frame,
// as before.

import { h, icon } from './dom.js';
import { tr } from './i18n.js';
import { COVER_SELECTOR, createLane, createNativeSync, rectFor, viewState } from './embed-model.js';

/** The Embed button's tooltip. The button sits inside a post, which the
 *  page translator skips, so it is translated here. */
export const embedTitle = (playing, label) => (playing ? tr('Close the player') : tr(`Play it here. Nothing loads from ${label} until you click.`));

/** What is drawn over the page now (COVER_SELECTOR), outside `own`. */
function coversNow(own) {
  const out = [];
  for (const el of document.querySelectorAll(COVER_SELECTOR)) {
    if (own.contains(el) || el.closest('[hidden]')) continue;
    const cs = getComputedStyle(el);
    // not opacity: a dialog fading in starts at 0 and covers the player a
    // moment later, with no change to the page to look again at
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    let modal = false;
    try {
      modal = el.matches(':modal');
    } catch {
      modal = el.matches('dialog[open]') && el.getAttribute('aria-modal') !== 'false';
    }
    out.push({ box, modal });
  }
  // an element of the page in full screen (a post's video): over everything
  const full = document.fullscreenElement || document.webkitFullscreenElement;
  if (full && !own.contains(full)) out.push({ box: full.getBoundingClientRect(), modal: true });
  return out;
}

/**
 * Keeps the native view over `box` and shows it only when nothing of the
 * page is over the player. Returns stop().
 */
function follow(el, box, note, sync) {
  let frame = 0;
  let lastNote = '';
  const update = () => {
    frame = 0;
    if (!el.isConnected) return;
    const b = box.getBoundingClientRect();
    const st = viewState({ player: b, covers: coversNow(el), pageHidden: document.visibilityState === 'hidden' });
    sync.want({ rect: rectFor(st.clip || b, window.innerWidth, window.devicePixelRatio), show: st.show });
    const text = st.show || st.reason === 'window' ? '' : 'Player hidden while this is open';
    if (text !== lastNote) {
      lastNote = text;
      note.textContent = text ? tr(text) : '';
      note.hidden = !text;
      el.toggleAttribute('data-covered', Boolean(text));
    }
  };
  const soon = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(soon) : null;
  ro?.observe(box);
  const mo = new MutationObserver(soon);
  mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'hidden', 'class', 'style', 'data-show'] });
  // the page's zoom changes the pixel ratio
  let mq = null;
  const watchRatio = () => {
    mq?.removeEventListener?.('change', onRatio);
    mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`) || null;
    mq?.addEventListener?.('change', onRatio);
  };
  function onRatio() {
    watchRatio();
    soon();
  }
  watchRatio();
  window.addEventListener('resize', soon);
  window.addEventListener('scroll', soon, { capture: true, passive: true });
  document.addEventListener('visibilitychange', soon);
  document.addEventListener('fullscreenchange', soon);
  document.addEventListener('webkitfullscreenchange', soon);
  // a layer that slides in or out moves without a change to the page
  document.addEventListener('transitionend', soon, true);
  document.addEventListener('animationend', soon, true);
  // anything else that moves the page (fonts, the title bar): a slow check
  const tick = setInterval(soon, 1000);
  update();
  return () => {
    if (frame) cancelAnimationFrame(frame);
    ro?.disconnect();
    mo.disconnect();
    mq?.removeEventListener?.('change', onRatio);
    window.removeEventListener('resize', soon);
    window.removeEventListener('scroll', soon, { capture: true });
    document.removeEventListener('visibilitychange', soon);
    document.removeEventListener('fullscreenchange', soon);
    document.removeEventListener('webkitfullscreenchange', soon);
    document.removeEventListener('transitionend', soon, true);
    document.removeEventListener('animationend', soon, true);
    clearInterval(tick);
  };
}

/**
 * @param {object} o
 * @param {(href: string) => void} o.openLink   opens the page in the system browser
 * @param {HTMLElement} [o.host]                where the player goes (document.body)
 * @param {object|null} [o.native]              bridge.embed: the app's own view (null: a frame)
 */
export function createEmbedPlayer({ openLink, host = document.body, native = null }) {
  let cur = null; // { emb, href, el, stop }
  // the window's view takes its calls in order, player after player
  const lane = native ? createLane() : null;

  /** Every Embed button on the page shows whether its embed is playing. */
  function sync() {
    for (const b of document.querySelectorAll('button[data-embed-src]')) {
      const on = cur?.emb.src === b.dataset.embedSrc;
      b.setAttribute('aria-pressed', String(on));
      b.title = embedTitle(on, b.dataset.embedLabel || '');
    }
  }

  /** Takes the current player off the page, and its view off the window
   *  (or leaves the view for the next player's open to replace). */
  function drop(replacing = false) {
    if (!cur) return;
    cur.stop?.(replacing);
    cur.el.remove();
    cur = null;
  }

  function close() {
    if (!cur) return;
    const { el, emb } = cur;
    const hadFocus = el.contains(document.activeElement);
    drop();
    sync();
    if (hadFocus) document.querySelector(`button[data-embed-src="${CSS.escape(emb.src)}"]`)?.focus();
  }

  /** The picture: the app's view over a box, or a frame. */
  function picture(emb) {
    const size = emb.height ? { height: `${emb.height}px` } : { 'aspect-ratio': emb.ratio || '16 / 9' };
    if (native) {
      const note = h('p', { class: 'embed-player__note', hidden: true });
      const box = h('div', { class: 'embed-player__frame embed-player__view', role: 'group', 'aria-label': `Embedded player from ${emb.label}`, 'data-key': 'embed-view', style: size }, note);
      return { box, note };
    }
    const frame = h('iframe', {
      class: 'embed-player__frame',
      src: emb.src,
      title: `Embedded player from ${emb.label}`,
      allow: ['autoplay', 'encrypted-media', 'fullscreen', 'picture-in-picture'].join('; '),
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
      // no popups, no navigating the app window
      sandbox: 'allow-scripts allow-same-origin allow-presentation',
      style: size,
    });
    return { box: frame, note: null };
  }

  /** Plays an embed; the one already playing closes instead (a toggle). */
  function open(emb, href) {
    if (cur?.emb.src === emb.src) return close();
    drop(true);
    const { box, note } = picture(emb);
    const el = h(
      'section',
      {
        class: `embed-player${emb.ratio === '9 / 16' ? ' embed-player--tall' : ''}${emb.height ? ' embed-player--audio' : ''}${native ? ' embed-player--native' : ''}`,
        'aria-label': 'Embedded player',
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
        },
      },
      h(
        'div',
        { class: 'embed-player__bar' },
        icon('play'),
        h('span', { class: 'embed-player__label', translate: 'no', text: emb.label }),
        h('span', { class: 'embed-player__url', translate: 'no', title: href, text: href }),
        h(
          'button',
          { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': 'Open in browser', title: 'Open in browser', 'data-key': 'embed-open', onclick: () => openLink(href) },
          icon('external'),
        ),
        h('button', { type: 'button', class: 'icon-btn icon-btn--sm', 'aria-label': 'Close the player', title: 'Close the player (Esc)', 'data-key': 'embed-close', onclick: close }, icon('x')),
      ),
      box,
    );
    host.append(el);
    cur = { emb, href, el, stop: null };
    if (native) {
      const me = cur;
      const end = (replacing) => (replacing ? view.abandon() : view.close());
      const view = createNativeSync(native, {
        lane,
        onError: (e, op) => {
          if (op !== 'open' || cur !== me) return;
          // the box says it; Open in browser stays
          me.stop?.();
          me.stop = end;
          note.textContent = tr(`The player could not open here: ${e?.message || e}`);
          note.hidden = false;
          el.setAttribute('data-failed', '');
        },
      });
      const b = box.getBoundingClientRect();
      view.open(emb.src, rectFor(b, window.innerWidth, window.devicePixelRatio));
      const stopFollow = follow(el, box, note, view);
      me.stop = (replacing) => {
        stopFollow();
        end(replacing);
      };
    }
    sync();
  }

  return {
    open,
    close,
    sync,
    isPlaying: (src) => Boolean(cur) && cur.emb.src === src,
    isOpen: () => Boolean(cur),
  };
}
