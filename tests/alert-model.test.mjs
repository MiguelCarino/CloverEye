import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as AL from '../ui/js/alert-model.js';
import { normalizeFilter } from '../ui/js/filter-model.js';
import { normalizeSettings } from '../ui/js/setup-model.js';

const notify = (o) => normalizeFilter({ id: 'n1', field: 'com', pattern: 'linux', boards: ['g'], action: 'notify', ...o });
const op = (no, com, last = []) => ({ no, resto: 0, com, last_replies: last });
const reply = (no, resto, com) => ({ no, resto, com });

test('settings keep alerts: defaults, bad entries dropped, capped', () => {
  assert.deepEqual(normalizeSettings({}).alerts, { system: true, list: [], seen: {} });
  const raw = {
    system: false,
    list: [{ id: 'g-5-n1', filter: 'n1', board: 'g', thread: 1, no: 5, at: 9, text: 'hi', read: true }, { id: 'bad id!', board: 'g', thread: 1, no: 5 }, { id: 'x', board: 'G', thread: 1, no: 2 }],
    seen: { 'n1|g|c': 10, 'n1|g|123': 20, junk: 1, 'n1|g|c2': 3, 'n2|v|c': -1 },
  };
  const a = AL.normalizeAlerts(raw);
  assert.equal(a.system, false);
  assert.deepEqual(a.list.map((x) => x.id), ['g-5-n1']);
  assert.deepEqual(a.seen, { 'n1|g|c': 10, 'n1|g|123': 20 });
  const many = AL.normalizeAlerts({ list: Array.from({ length: 80 }, (_, i) => ({ id: `a${i}`, board: 'g', thread: 1, no: i + 1 })) });
  assert.equal(many.list.length, AL.MAX_ALERTS);
});

test('targets: Notify filters that work, boards capped in all, threads apart', () => {
  const filters = [
    notify({ id: 'a', boards: ['g', 'v'] }),
    notify({ id: 'b', boards: ['g'], thread: 42 }),
    notify({ id: 'c', boards: ['x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9'] }),
    notify({ id: 'd', enabled: false, boards: ['tv'] }),
    normalizeFilter({ id: 'e', field: 'com', pattern: 'y', boards: ['co'], action: 'hide' }),
    notify({ id: 'f', boards: [] }), // every board: Notify can't, so left out
  ];
  const t = AL.alertTargets(filters);
  assert.deepEqual(t.boards, ['g', 'v', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8']);
  assert.deepEqual(t.dropped, ['x9']);
  assert.deepEqual(t.threads, [{ board: 'g', no: 42 }]);
});

test('catalogPosts: each OP and the last replies under it, with their thread', () => {
  const posts = AL.catalogPosts([op(1, 'a', [{ no: 3, com: 'b' }]), op(2, 'c'), null, { no: 'x' }]);
  assert.deepEqual(posts.map((p) => [p.no, p.resto]), [[1, 0], [3, 1], [2, 0]]);
});

test('checkPosts: the first look only notes where things stand; then new matches are alerts', () => {
  const filters = [notify()];
  let state = AL.normalizeAlerts({});
  // first look at /g/'s catalog: nothing reported, even if it matches
  let r = AL.checkPosts(state, filters, { board: 'g', posts: AL.catalogPosts([op(100, 'linux thread', [reply(105, 100, 'linux reply')])]), now: 1000 });
  assert.deepEqual(r.found, []);
  assert.equal(r.alerts.seen['n1|g|c'], 105);
  state = r.alerts;
  // the same catalog again: nothing changes (same object back)
  r = AL.checkPosts(state, filters, { board: 'g', posts: AL.catalogPosts([op(100, 'linux thread', [reply(105, 100, 'linux reply')])]) });
  assert.equal(r.alerts, state);
  // a new thread and a new reply: both match, the old ones don't count again
  r = AL.checkPosts(state, filters, {
    board: 'g',
    posts: AL.catalogPosts([op(110, 'Linux &amp; BSD', [reply(111, 110, 'nope')]), op(100, 'linux thread', [reply(105, 100, 'linux reply'), reply(112, 100, 'more <b>Linux</b>')])]),
    now: 2000,
  });
  assert.deepEqual(r.found.map((a) => [a.no, a.thread]), [[112, 100], [110, 110]]);
  assert.equal(r.found[1].text, 'Linux & BSD');
  assert.equal(r.found[0].read, false);
  assert.equal(r.alerts.list.length, 2);
  assert.equal(AL.unreadAlerts(r.alerts), 2);
  state = r.alerts;
  // the same post seen again from its open thread: no second alert (a
  // thread's first look is a baseline; then 112 is already listed)
  r = AL.checkPosts(state, filters, { board: 'g', thread: 100, posts: [op(100, 'linux thread'), reply(105, 100, 'x'), reply(112, 100, 'more Linux')] });
  assert.deepEqual(r.found, []);
  r = AL.checkPosts(r.alerts, filters, { board: 'g', thread: 100, posts: [op(100, 'linux thread'), reply(112, 100, 'more Linux'), reply(113, 100, 'linux again')] });
  assert.deepEqual(r.found.map((a) => a.no), [113]);
});

test('checkPosts: other boards, switched-off filters and a thread filter elsewhere are left alone', () => {
  const filters = [notify({ id: 't', thread: 100 })];
  let { alerts } = AL.checkPosts(AL.normalizeAlerts({}), filters, { board: 'g', thread: 100, posts: [op(100, 'x')] });
  // another thread on the board: not this filter's
  const other = AL.checkPosts(alerts, filters, { board: 'g', thread: 200, posts: [op(200, 'linux'), reply(201, 200, 'linux')] });
  assert.deepEqual(other.found, []);
  assert.equal(other.alerts, alerts, 'nothing noted for a thread the filter is not about');
  // its thread's new post
  const r = AL.checkPosts(alerts, filters, { board: 'g', thread: 100, posts: [op(100, 'x'), reply(101, 100, 'linux')] });
  assert.deepEqual(r.found.map((a) => a.no), [101]);
  // the catalog of /g/: its replies under thread 100 only
  alerts = AL.checkPosts(r.alerts, filters, { board: 'g', posts: AL.catalogPosts([op(100, 'x', [reply(101, 100, 'linux')])]) }).alerts;
  const cat = AL.checkPosts(alerts, filters, { board: 'g', posts: AL.catalogPosts([op(300, 'linux'), op(100, 'x', [reply(301, 100, 'linux')])]) });
  assert.deepEqual(cat.found.map((a) => a.no), [301]);
  assert.deepEqual(AL.checkPosts(alerts, filters, { board: 'v', posts: [op(999, 'linux')] }).found, []);
  assert.deepEqual(AL.checkPosts(alerts, [notify({ enabled: false })], { board: 'g', posts: [op(999, 'linux')] }).found, []);
});

test('marking read, clearing, forgetting removed filters, the notification', () => {
  const filters = [notify({ pattern: 'linux\nbsd', words: 'any' })];
  let { alerts } = AL.checkPosts(AL.normalizeAlerts({}), filters, { board: 'g', posts: [op(1, 'x')] });
  ({ alerts } = AL.checkPosts(alerts, filters, { board: 'g', posts: [op(2, 'linux'), op(3, 'BSD')] }));
  const one = AL.markAlertsRead(alerts, alerts.list[0].id);
  assert.equal(AL.unreadAlerts(one), 1);
  const all = AL.markAlertsRead(one);
  assert.equal(AL.unreadAlerts(all), 0);
  assert.equal(AL.markAlertsRead(all), all, 'nothing more to mark: same object');
  assert.equal(AL.clearAlerts(alerts).list.length, 0);
  assert.deepEqual(AL.pruneSeen(alerts, []).seen, {});
  assert.equal(AL.pruneSeen(alerts, filters), alerts);
  assert.equal(AL.filterLabel(filters[0]), 'Comment: any of linux, bsd');
  assert.equal(AL.filterLabel(null), 'A filter since removed');
  const n1 = AL.notificationFor(alerts.list.slice(0, 1), filters);
  assert.equal(n1.title, '/g/ · Comment: any of linux, bsd');
  assert.equal(n1.body, 'BSD');
  const n2 = AL.notificationFor(alerts.list, filters);
  assert.match(n2.title, /^2 new posts/);
  assert.equal(AL.notificationFor([], filters), null);
});

test('excerptOf: subject and comment as text, cut short', () => {
  assert.equal(AL.excerptOf({ sub: 'Hi &amp; bye', com: 'line<br>two' }), 'Hi & bye — line two');
  assert.equal(AL.excerptOf({ filename: 'cat', ext: '.png' }), 'cat.png');
  assert.ok(AL.excerptOf({ com: 'x'.repeat(500) }).length <= AL.EXCERPT + 1);
});
