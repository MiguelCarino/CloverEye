// The thread gallery (G): every file of a thread, one at a time, as large
// as the window allows. Arrow keys, J/K, Home/End and the mouse wheel move;
// D saves; Esc or G closes. The slideshow (paused whenever the gallery
// opens): Space or P plays and pauses it, − and + change the seconds per
// file, X (or a thumbnail's corner toggle) leaves a file out or puts it
// back. Lives outside the shell's redraws.

import { step, saveName, pictureShown, currentView, preloadable, slideSeconds, stepSeconds, slideMs, nextSlide, slideCount } from './gallery-model.js';
import { preloadIndices } from './display-model.js';
import { autoplay, h, icon, toast } from './dom.js';
import { formatBytes } from './render.js';
import { log } from './log.js';
import { onVideoFail, videoFailBox } from './media.js';
import { errorKind } from './log-model.js';

const WHEEL_GAP_MS = 180;

/**
 * @param {object} o
 * @param {Array} o.items          galleryItems(...)
 * @param {number} [o.start]       index to open on
 * @param {string} o.title         thread title, for the bar
 * @param {(item) => Promise<string>} o.onSave   saves one file; returns where
 * @param {boolean} [o.preload]   load the next and previous images ahead (Settings → Posts)
 * @param {(no: number) => void} [o.onClose]     the post shown last
 * @param {(url: string) => void} [o.onOpenLink] opens a file in the browser (a video that can't play here)
 * @param {number} [o.seconds]    seconds per file in the slideshow (Settings' display.gallerySeconds)
 * @param {(seconds: number) => void} [o.onSeconds] keeps a new seconds-per-file
 */
export function openGallery({ items, start = 0, title = '', onSave, preload = true, onClose = () => {}, onOpenLink = null, seconds: startSeconds = 5, onSeconds = () => {} }) {
  if (!items.length) {
    toast('This thread has no files.');
    return null;
  }
  /** A video, or why it can't play (with its thumbnail and Open in browser). */
  const galleryVideo = (it) => {
    const v = Object.assign(autoplay(h('video', { class: 'gallery__media', controls: true, autoplay: true, loop: true, playsinline: true })), it.thumb ? { poster: it.thumb } : {});
    onVideoFail(v, { ext: it.ext, where: 'gallery' }, (problem) => {
      if (v.isConnected) v.replaceWith(videoFailBox(problem, { poster: it.thumb || '', url: it.full, onOpen: onOpenLink, cls: 'gallery__media video-fail--gallery', key: 'gallery-video-open' }));
    });
    v.src = it.full;
    return v;
  };
  let index = Math.max(0, Math.min(items.length - 1, start));
  let lastWheel = 0;
  let preloaded = []; // kept so the loads are not dropped early
  const opener = document.activeElement;
  const strip = h('div', { class: 'gallery__strip', role: 'listbox', 'aria-label': 'Files in this thread' });
  const stage = h('div', { class: 'gallery__stage' });
  const counter = h('span', { class: 'gallery__count' });
  const name = h('span', { class: 'gallery__name', translate: 'no' });
  const saveLabel = h('span', { class: 'gallery__save-label', text: 'Save (D)' });
  const saveBtn = h(
    'button',
    { type: 'button', class: 'btn btn--sm gallery__save', 'data-key': 'gallery-save', onclick: () => save() },
    h('span', { class: 'gallery__save-icon', 'aria-hidden': 'true' }, icon('download'), icon('check')),
    saveLabel,
    h('span', { class: 'gallery__save-bar', 'aria-hidden': 'true' }),
  );
  let saving = false;
  let saveReset = 0;

  // The slideshow: paused on opening; every file is in it until its
  // corner toggle (or X) leaves it out.
  let playing = false;
  let seconds = slideSeconds(startSeconds);
  let slideTimer = 0;
  let progressAnim = null;
  const skipped = new Set();
  const playIcon = h('span', { class: 'gallery__play-icon', 'aria-hidden': 'true' }, icon('play'), icon('pause'));
  const playBtn = h('button', { type: 'button', class: 'icon-btn gallery__play', 'data-key': 'gallery-play', 'aria-pressed': 'false', 'aria-label': 'Play the slideshow (Space)', onclick: () => setPlaying(!playing) }, playIcon);
  const secsValue = h('span', { class: 'gallery__secs-value', 'aria-live': 'polite', translate: 'no' });
  const secsGroup = h(
    'div',
    { class: 'gallery__secs', role: 'group', 'aria-label': 'Seconds per file', title: 'Seconds per file (− and +)' },
    h('button', { type: 'button', class: 'icon-btn', 'data-key': 'gallery-slower', 'aria-label': 'Fewer seconds per file (−)', onclick: () => changeSeconds(-1) }, icon('minus')),
    secsValue,
    h('button', { type: 'button', class: 'icon-btn', 'data-key': 'gallery-faster', 'aria-label': 'More seconds per file (+)', onclick: () => changeSeconds(1) }, icon('plus')),
  );
  const progress = h('span', { class: 'gallery__progress', 'aria-hidden': 'true' });
  const root = h(
    'div',
    { class: 'gallery', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Gallery: ${title}`, 'data-key': 'gallery', tabindex: '-1' },
    h(
      'div',
      { class: 'gallery__bar' },
      counter,
      name,
      h('span', { class: 'gallery__spacer' }),
      h(
        'div',
        { class: 'gallery__controls' },
        playBtn,
        secsGroup,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Previous file (←)', 'data-key': 'gallery-prev', onclick: () => go(-1) }, icon('arrowLeft')),
        h('button', { type: 'button', class: 'icon-btn gallery__next', 'aria-label': 'Next file (→)', 'data-key': 'gallery-next', onclick: () => go(1) }, icon('arrowLeft')),
        saveBtn,
      ),
      h('button', { type: 'button', class: 'icon-btn gallery__close', 'aria-label': 'Close the gallery (Esc)', 'data-key': 'gallery-close', onclick: () => close() }, icon('x')),
      progress,
    ),
    stage,
    strip,
  );

  // Spoilers and work mode (Settings → Posts) as in the thread: a spoiler
  // that is not revealed is a blank box in the strip and a "show" button on
  // the stage; in work mode the strip has no pictures, and a file shows
  // once it is moved to (opening the gallery asks for the files), except a
  // spoiler, which still waits for Show this file. Revealed or shown ones
  // keep their picture while the gallery is open.
  const revealed = new Set(); // revealed with Show this file
  const opened = new Set(); // work-mode files moved to
  const face = (it, i) =>
    pictureShown(it, i, revealed, opened) && it.thumb
      ? h('img', { src: it.thumb, alt: '', loading: 'lazy', decoding: 'async' })
      : h('span', { class: 'gallery__face', text: currentView(it, i, revealed, opened) === 'spoiler' ? 'Spoiler' : it.ext });
  // each thumbnail with its slideshow toggle in the corner (a sibling: a
  // button can't hold another)
  items.forEach((it, i) =>
    strip.append(
      h(
        'div',
        { class: 'gallery__cell', role: 'none' },
        h(
          'button',
          { type: 'button', class: 'gallery__thumb', role: 'option', 'aria-label': it.name, 'data-index': String(i), onclick: () => show(i) },
          face(it, i),
          it.video ? h('span', { class: 'gallery__badge', 'aria-hidden': 'true', text: '▶' }) : null,
        ),
        h(
          'button',
          { type: 'button', class: 'gallery__pick', 'data-key': 'gallery-pick', 'data-pick': String(i), 'aria-pressed': 'true', 'aria-label': 'In the slideshow (X)', title: 'In the slideshow (X)', onclick: () => togglePick(i) },
          icon('check'),
        ),
      ),
    ),
  );

  /** The strip's picture for item `i`, after it was revealed. */
  function refreshFace(i) {
    strip.querySelector(`[data-index="${i}"]`)?.firstElementChild?.replaceWith(face(items[i], i));
  }

  function reveal(i) {
    revealed.add(i);
    refreshFace(i);
    if (index === i) show(i);
    root.focus({ preventScroll: true });
  }

  function show(i) {
    index = i;
    const it = items[index];
    for (const v of stage.querySelectorAll('video')) v.pause();
    // work mode: moving to a file is asking for it
    if (it.view === 'line' && !opened.has(index)) {
      opened.add(index);
      refreshFace(index);
    }
    const hidden = !pictureShown(it, index, revealed, opened);
    stage.replaceChildren(
      hidden
        ? h(
            'button',
            {
              type: 'button',
              class: 'btn gallery__reveal',
              'aria-label': it.video ? `Play the spoiler ${it.name}` : `Expand the spoiler ${it.name}`,
              'data-key': 'gallery-reveal',
              // centred on the stage, like the file itself
              style: { position: 'absolute', inset: '0', margin: 'auto', width: 'fit-content', height: 'fit-content' },
              onclick: () => reveal(index),
            },
            icon('eye'),
            h('span', { text: 'Show this file' }),
          )
        : it.video
          ? galleryVideo(it)
          : h('img', { class: 'gallery__media', src: it.full, alt: it.name, decoding: 'async' }),
    );
    counter.textContent = `${index + 1} / ${items.length}`;
    // Stats → You counts files viewed (stats.js; nothing while that is off)
    if (!hidden) document.dispatchEvent(new CustomEvent('clovereye:file-view', { detail: { how: 'gallery' } }));
    name.textContent = `${it.name}${it.w && it.h ? ` · ${it.w}×${it.h}` : ''}${it.size ? ` · ${formatBytes(it.size)}` : ''}`;
    for (const t of strip.querySelectorAll('.gallery__thumb')) {
      const on = Number(t.dataset.index) === index;
      t.setAttribute('aria-selected', String(on));
      if (on) t.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    // the next and previous images start loading now, so moving either way
    // is instant (from the image host, as the gallery itself loads them)
    // (never a spoiler that is not revealed: it would be fetched for nothing)
    preloaded = preloadIndices(items, index, preload)
      .filter((i) => preloadable(items[i], i, revealed))
      .map((i) => {
        const pre = new Image();
        pre.decoding = 'async';
        pre.src = items[i].full;
        return pre;
      });
    schedule();
  }

  function go(delta) {
    show(step(index, delta, items.length));
  }

  // ------------------------------------------------------------ slideshow

  /** A file the slideshow may move to: left on, and one that shows once
   *  moved to (a spoiler not revealed waits for Show this file). */
  const playable = (i) => preloadable(items[i], i, revealed);
  const inShow = (i) => !skipped.has(i) && playable(i);

  /** The timer for the file shown now (a video stays until it has played
   *  through once, when it is longer), and the bar filling under the bar. */
  function schedule() {
    clearTimeout(slideTimer);
    progressAnim?.cancel();
    progressAnim = null;
    if (!playing) return;
    const v = stage.querySelector('video');
    if (v && !Number.isFinite(v.duration)) {
      // its length is not known yet: start again once it is
      v.addEventListener('loadedmetadata', () => v.isConnected && playing && schedule(), { once: true });
    }
    const ms = slideMs(seconds, v && Number.isFinite(v.duration) ? v.duration : 0);
    slideTimer = setTimeout(advance, ms);
    if (progress.animate) progressAnim = progress.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: ms, easing: 'linear', fill: 'forwards' });
  }

  function advance() {
    const n = nextSlide(index, items.length, skipped, playable);
    if (n === -1) {
      // only the file shown (or none) is left on
      if (!inShow(index)) setPlaying(false, 'Every file is off: the slideshow stopped.');
      else schedule();
      return;
    }
    show(n);
  }

  function setPlaying(on, why = '') {
    if (on && !slideCount(items.length, skipped, playable)) {
      toast('Every file is off: turn one on in the strip to play the slideshow.');
      return;
    }
    playing = on;
    root.dataset.playing = String(on);
    playBtn.setAttribute('aria-pressed', String(on));
    playBtn.setAttribute('aria-label', on ? 'Pause the slideshow (Space)' : 'Play the slideshow (Space)');
    log.info('gallery', on ? 'gallery.slideshow.played' : 'gallery.slideshow.paused', { files: slideCount(items.length, skipped, playable), of: items.length, seconds });
    if (why) toast(why);
    // playing from a file that is off starts on the next one that is on
    if (on && !inShow(index)) show(nextSlide(index, items.length, skipped, playable));
    else schedule();
  }

  function changeSeconds(delta) {
    const next = stepSeconds(seconds, delta);
    if (next === seconds) return;
    seconds = next;
    secsValue.textContent = `${seconds} s`;
    onSeconds(seconds);
    schedule(); // the file shown now starts its new time
  }

  function togglePick(i) {
    if (skipped.has(i)) skipped.delete(i);
    else skipped.add(i);
    const off = skipped.has(i);
    strip.querySelector(`[data-pick="${i}"]`)?.setAttribute('aria-pressed', String(!off));
    const t = strip.querySelector(`.gallery__thumb[data-index="${i}"]`);
    if (t) t.dataset.skipped = String(off);
    if (playing && !slideCount(items.length, skipped, playable)) setPlaying(false, 'Every file is off: the slideshow stopped.');
  }

  // The save button shows the download: an arrow dropping into the tray and
  // a sweeping bar while it runs, the file flying down to the button and a
  // check when it lands, a shake when it fails. Saved files get a mark in
  // the strip.
  function saveState(state, label) {
    clearTimeout(saveReset);
    saveBtn.dataset.state = state;
    saveLabel.textContent = label;
    saveBtn.setAttribute('aria-busy', String(state === 'saving'));
    if (state === 'saved' || state === 'failed') {
      saveReset = setTimeout(() => saveState('idle', 'Save (D)'), 1800);
    }
  }

  function flyToSave() {
    const media = stage.querySelector('.gallery__media');
    if (!media || !media.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const from = media.getBoundingClientRect();
    const to = saveBtn.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const it = items[index];
    const size = Math.min(from.width, from.height, 160);
    const ghost = h('img', { class: 'gallery__fly', src: it.thumb || it.full, alt: '', 'aria-hidden': 'true' });
    ghost.style.left = `${from.left + from.width / 2 - size / 2}px`;
    ghost.style.top = `${from.top + from.height / 2 - size / 2}px`;
    ghost.style.width = `${size}px`;
    ghost.style.height = `${size}px`;
    root.append(ghost);
    const dx = to.left + to.width / 2 - (from.left + from.width / 2);
    const dy = to.top + to.height / 2 - (from.top + from.height / 2);
    const anim = ghost.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 0.95 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) scale(0.55)`, opacity: 0.9, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0.15 },
      ],
      { duration: 650, easing: 'cubic-bezier(.45,0,.7,.45)' },
    );
    anim.onfinish = anim.oncancel = () => ghost.remove();
  }

  function markSaved(i) {
    const t = strip.querySelector(`[data-index="${i}"]`);
    if (t && !t.querySelector('.gallery__saved')) {
      t.append(h('span', { class: 'gallery__saved', 'aria-hidden': 'true' }, icon('check')));
      t.setAttribute('aria-label', `${items[i].name} (saved)`);
    }
  }

  async function save() {
    if (saving) return;
    const at = index;
    const it = items[at];
    saving = true;
    saveState('saving', 'Saving…');
    flyToSave();
    const t0 = performance.now();
    try {
      const where = await onSave({ ...it, name: saveName(it) });
      saveState('saved', 'Saved');
      markSaved(at);
      log.info('gallery', 'gallery.saved', { no: Number(it.no) || 0, video: Boolean(it.video), ms: Math.round(performance.now() - t0) });
      toast(`Saved: ${where}`);
    } catch (e) {
      log.warn('gallery', 'gallery.save.failed', { no: Number(it.no) || 0, kind: errorKind(e), ms: Math.round(performance.now() - t0) });
      saveState('failed', 'Not saved');
      toast(`Couldn’t save: ${e?.message || e}`);
    } finally {
      saving = false;
    }
  }

  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key;
    if (k === 'Escape' || k === 'g' || k === 'G') close();
    else if (k === 'ArrowRight' || k === 'ArrowDown' || k === 'j' || k === 'J' || k === 'PageDown') go(1);
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'k' || k === 'K' || k === 'PageUp') go(-1);
    else if (k === 'Home') show(0);
    else if (k === 'End') show(items.length - 1);
    else if (k === 'd' || k === 'D') save();
    else if (k === ' ' || k === 'p' || k === 'P') setPlaying(!playing);
    else if (k === 'x' || k === 'X') togglePick(index);
    else if (k === '-' || k === '_') changeSeconds(-1);
    else if (k === '+' || k === '=') changeSeconds(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  function onWheel(e) {
    if (strip.contains(e.target)) return; // the strip scrolls itself
    e.preventDefault();
    const now = performance.now();
    if (now - lastWheel < WHEEL_GAP_MS || Math.abs(e.deltaY) < 4) return;
    lastWheel = now;
    go(e.deltaY > 0 ? 1 : -1);
  }

  function close() {
    clearTimeout(saveReset);
    clearTimeout(slideTimer);
    progressAnim?.cancel();
    if (playing) log.info('gallery', 'gallery.slideshow.paused', { files: slideCount(items.length, skipped, playable), of: items.length, seconds });
    playing = false;
    for (const img of preloaded) img.removeAttribute('src');
    preloaded = [];
    document.removeEventListener('keydown', onKey, true);
    for (const v of root.querySelectorAll('video')) v.pause();
    root.remove();
    for (const el of behind) el.inert = false;
    onClose(items[index]?.no);
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', onKey, true);
  root.addEventListener('wheel', onWheel, { passive: false });
  // The page under the gallery is out of reach while it is open.
  const behind = [...document.body.children].filter((el) => !el.inert && el.id !== 'toast');
  for (const el of behind) el.inert = true;
  document.body.append(root);
  saveState('idle', 'Save (D)');
  secsValue.textContent = `${seconds} s`;
  root.dataset.playing = 'false';
  show(index);
  root.focus();
  return { close, show, index: () => index };
}
