// Alerts: what Notify filters (filter-model.js, action 'notify') found. A
// Notify filter names its boards (or one thread); CloverEye reads those
// boards' catalogs (each thread's opening post and its last replies) and
// that thread, through the one queue, and every thread or catalog it loads
// anyway. A post is new to a filter when its number is past the last one
// that filter saw in that place (a board's catalog, or one thread): the
// first look only notes where things stand, so turning a filter on, or
// opening an old thread, never brings a flood. No DOM: runs under node --test.

import * as F from './filter-model.js';
import { commentText, decodeEntities } from './render.js';

/** Alerts kept (the newest first). */
export const MAX_ALERTS = 50;
/** Places remembered per filter (a board's catalog, threads). */
export const MAX_SEEN = 300;
/** An alert's text: about this many characters of the post. */
export const EXCERPT = 140;
/** Catalogs Notify filters watch are asked for no more often than this. */
export const CATALOG_ALERT_MS = 60_000;

const BOARD_RE = /^[a-z0-9]{1,10}$/;
const SEEN_RE = /^[a-z0-9]{1,24}\|[a-z0-9]{1,10}\|(?:c|\d{1,16})$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNo = (n) => Number.isSafeInteger(n) && n > 0;

export function alertDefaults() {
  return { system: true, list: [], seen: {} };
}

/** One stored alert, or null. */
function normalizeAlert(a) {
  if (!isObj(a) || typeof a.id !== 'string' || !/^[a-z0-9-]{1,64}$/.test(a.id)) return null;
  if (!BOARD_RE.test(String(a.board)) || !isNo(a.thread) || !isNo(a.no)) return null;
  return {
    id: a.id,
    filter: typeof a.filter === 'string' ? a.filter.slice(0, 24) : '',
    board: a.board,
    thread: a.thread,
    no: a.no,
    at: Number.isFinite(a.at) ? a.at : 0,
    text: typeof a.text === 'string' ? a.text.slice(0, EXCERPT + 1) : '',
    read: a.read === true,
  };
}

/** settings.alerts as stored: { system, list, seen }. */
export function normalizeAlerts(raw) {
  const d = alertDefaults();
  if (!isObj(raw)) return d;
  const list = [];
  const ids = new Set();
  for (const item of Array.isArray(raw.list) ? raw.list : []) {
    const a = normalizeAlert(item);
    if (!a || ids.has(a.id)) continue;
    ids.add(a.id);
    list.push(a);
    if (list.length >= MAX_ALERTS) break;
  }
  const seen = {};
  if (isObj(raw.seen)) {
    const entries = Object.entries(raw.seen).filter(([k, v]) => SEEN_RE.test(k) && isNo(v));
    for (const [k, v] of entries.slice(-MAX_SEEN)) seen[k] = v;
  }
  return { system: raw.system !== false, list, seen };
}

/** The Notify filters that can work: on, with a usable pattern, on some boards. */
export function notifyFilters(filters) {
  return (Array.isArray(filters) ? filters : []).filter(
    (f) => f && f.action === 'notify' && f.enabled !== false && Array.isArray(f.boards) && f.boards.length > 0 && f.boards.length <= F.MAX_NOTIFY_BOARDS && F.filterMatcher(f),
  );
}

/**
 * What to keep asking for so Notify filters see new posts: the boards whose
 * catalogs they watch (at most MAX_NOTIFY_BOARDS in all, the first ones) and
 * the threads they watch. `dropped`: boards past that limit.
 */
export function alertTargets(filters) {
  const boards = [];
  const dropped = [];
  const threads = [];
  const tkeys = new Set();
  for (const f of notifyFilters(filters)) {
    if (f.thread) {
      const k = `${f.boards[0]}/${f.thread}`;
      if (!tkeys.has(k)) {
        tkeys.add(k);
        threads.push({ board: f.boards[0], no: f.thread });
      }
      continue;
    }
    for (const b of f.boards) {
      if (boards.includes(b) || dropped.includes(b)) continue;
      if (boards.length < F.MAX_NOTIFY_BOARDS) boards.push(b);
      else dropped.push(b);
    }
  }
  return { boards, threads, dropped };
}

/** A catalog's posts as Notify filters read them: each thread's opening
 *  post and the last replies the catalog shows under it. */
export function catalogPosts(threads) {
  const out = [];
  for (const t of Array.isArray(threads) ? threads : []) {
    if (!t || !isNo(t.no)) continue;
    out.push(t);
    for (const r of Array.isArray(t.last_replies) ? t.last_replies : []) if (r && isNo(r.no)) out.push({ ...r, resto: t.no });
  }
  return out;
}

/** A post's words for an alert: its subject, then its comment, cut short. */
export function excerptOf(post) {
  const sub = post?.sub ? decodeEntities(post.sub).trim() : '';
  const com = post?.com ? commentText(post.com).replace(/\s+/g, ' ').trim() : '';
  const file = post?.filename ? `${decodeEntities(post.filename)}${post.ext || ''}` : '';
  const text = [sub, com].filter(Boolean).join(' — ') || file;
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT).trimEnd()}…` : text;
}

const seenKey = (id, board, thread) => `${id}|${board}|${thread ? thread : 'c'}`;

/**
 * New posts Notify filters match in one place: a board's catalog (`thread`
 * null; `posts` from catalogPosts) or one thread (its posts).
 * @returns {{ alerts: object, found: object[] }} the new settings.alerts
 *   (the same object when nothing changed) and the alerts just added
 */
export function checkPosts(alerts, filters, { board, thread = null, posts, now = Date.now() }) {
  const state = isObj(alerts) ? alerts : alertDefaults();
  if (!BOARD_RE.test(String(board)) || !Array.isArray(posts) || !posts.length) return { alerts: state, found: [] };
  let top = 0;
  for (const p of posts) if (isNo(p?.no) && p.no > top) top = p.no;
  if (!top) return { alerts: state, found: [] };
  const seen = { ...state.seen };
  let changed = false;
  const found = [];
  const have = new Set(state.list.map((a) => `${a.board}/${a.no}`));
  for (const f of notifyFilters(filters)) {
    if (!f.boards.includes(board)) continue;
    // a thread's filter reads that thread, and its replies in the catalog
    if (f.thread && thread && f.thread !== thread) continue;
    const key = seenKey(f.id, board, thread);
    const last = seen[key];
    if (last !== top) {
      // the newest place last: the oldest drop out first (MAX_SEEN)
      delete seen[key];
      seen[key] = Math.max(top, last || 0);
      changed = true;
    }
    // the first look: only where things stand
    if (!last) continue;
    const [compiled] = F.compileFilters([{ ...f, action: 'highlight' }], board);
    if (!compiled) continue;
    for (const p of posts) {
      if (!isNo(p?.no) || p.no <= last) continue;
      if (f.thread && F.threadOf(p) !== f.thread) continue;
      const k = `${board}/${p.no}`;
      if (have.has(k)) continue;
      if (F.classifyPost([compiled], p) !== 'highlight') continue;
      have.add(k);
      found.push({ id: `${board}-${p.no}-${f.id}`.slice(0, 64), filter: f.id, board, thread: F.threadOf(p), no: p.no, at: now, text: excerptOf(p), read: false });
    }
  }
  if (!changed && !found.length) return { alerts: state, found };
  const keys = Object.keys(seen);
  if (keys.length > MAX_SEEN) for (const k of keys.slice(0, keys.length - MAX_SEEN)) delete seen[k];
  found.sort((a, b) => b.no - a.no);
  return { alerts: { ...state, seen, list: [...found, ...state.list].slice(0, MAX_ALERTS) }, found };
}

/** Forgets what filters no longer there (or no longer Notify) saw. */
export function pruneSeen(alerts, filters) {
  if (!isObj(alerts) || !isObj(alerts.seen)) return alerts;
  const ids = new Set(notifyFilters(filters).map((f) => f.id));
  const keys = Object.keys(alerts.seen);
  const keep = keys.filter((k) => ids.has(k.split('|')[0]));
  if (keep.length === keys.length) return alerts;
  return { ...alerts, seen: Object.fromEntries(keep.map((k) => [k, alerts.seen[k]])) };
}

export const unreadAlerts = (alerts) => (Array.isArray(alerts?.list) ? alerts.list.filter((a) => !a.read).length : 0);

/** Marks one alert read (`id`), or all of them. */
export function markAlertsRead(alerts, id = null) {
  if (!isObj(alerts) || !Array.isArray(alerts.list) || !alerts.list.some((a) => !a.read && (id === null || a.id === id))) return alerts;
  return { ...alerts, list: alerts.list.map((a) => (id === null || a.id === id ? { ...a, read: true } : a)) };
}

export function clearAlerts(alerts) {
  return isObj(alerts) && alerts.list?.length ? { ...alerts, list: [] } : alerts;
}

/** What a filter is, in a few words: "Comment: any of linux, bsd". */
export function filterLabel(f) {
  if (!f) return 'A filter since removed';
  const field = F.fieldLabel(f.field);
  if (f.regex) return `${field}: /${f.pattern}/`;
  if (f.words === 'any' || f.words === 'all') return `${field}: ${f.words === 'all' ? 'all of' : 'any of'} ${F.wordsOf(f.pattern).join(', ')}`;
  return `${field}: ${f.pattern}`;
}

/** The system notification for alerts just found: one for a single post,
 *  one in all for several. */
export function notificationFor(found, filters) {
  if (!found?.length) return null;
  const byId = new Map((Array.isArray(filters) ? filters : []).map((f) => [f.id, f]));
  if (found.length === 1) {
    const a = found[0];
    return { title: `/${a.board}/ · ${filterLabel(byId.get(a.filter))}`.slice(0, 120), body: a.text || `No. ${a.no}` };
  }
  const boards = [...new Set(found.map((a) => `/${a.board}/`))].join(' ');
  return { title: `${found.length} new posts match your filters`, body: `${boards} — ${found[0].text || `No. ${found[0].no}`}`.slice(0, 200) };
}
