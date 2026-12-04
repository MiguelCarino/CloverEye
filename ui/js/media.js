// Videos that can't play (a format this computer has no decoder for, or a
// file that is gone): the hover preview, the player in a post and the
// gallery show why, with the thumbnail and a way to open the file in the
// browser, instead of an empty box. Each failure is a line in the log.

import { h, icon } from './dom.js';
import { log } from './log.js';
import { videoProblem } from './display-model.js';

// WebKitGTK says it is Safari on a Mac in its user agent, but its
// navigator.platform is the real one (app.js reads it the same way)
const linux = () => {
  const nav = globalThis.navigator;
  const p = String(nav?.platform || '');
  if (p) return /Linux/i.test(p) && !/Android/i.test(String(nav?.userAgent || ''));
  return /X11|Linux/.test(String(nav?.userAgent || ''));
};

/** Calls `onFail(problem)` once when `video` can't play (not when it is
 *  stopped on purpose), after logging it. */
export function onVideoFail(video, { ext = '', where = '' }, onFail) {
  video.addEventListener('error', () => {
    const code = video.error?.code || 0;
    const problem = videoProblem(code, ext, { linux: linux() });
    if (!problem) return;
    log.warn('files', 'video.failed', { where, ext: String(ext || '').replace(/^\./, '').slice(0, 8), code });
    onFail(problem);
  });
}

/** What shows instead of a video that can't play: the thumbnail (when there
 *  is one), why, and Open in browser (only for the site's own addresses). */
export function videoFailBox(problem, { poster = '', url = '', onOpen = null, cls = '', key = '' } = {}) {
  const canOpen = Boolean(onOpen) && /^https?:\/\//i.test(String(url));
  return h(
    'div',
    { class: `video-fail${cls ? ` ${cls}` : ''}`, role: 'status' },
    poster ? h('img', { class: 'video-fail__poster', src: poster, alt: '' }) : null,
    h(
      'div',
      { class: 'video-fail__text' },
      h('p', { class: 'video-fail__why' }, icon('info'), h('span', { text: problem.text })),
      problem.hint ? h('p', { class: 'video-fail__hint', text: problem.hint }) : null,
      canOpen
        ? h('button', { type: 'button', class: 'btn btn--sm', 'data-key': key || null, onclick: () => onOpen(url) }, icon('external'), 'Open in browser')
        : null,
    ),
  );
}
