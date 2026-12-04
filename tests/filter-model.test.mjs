import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as F from '../ui/js/filter-model.js';

const post = (o) => ({ no: 1, resto: 0, name: 'Anonymous', com: '', ...o });

test('parseBoards: codes with or without slashes, commas or spaces; bad ones reported', () => {
  assert.deepEqual(F.parseBoards('g, /v/ diy  G'), { boards: ['g', 'v', 'diy'], bad: [] });
  assert.deepEqual(F.parseBoards(''), { boards: [], bad: [] });
  assert.deepEqual(F.parseBoards('g wayTooLongBoardCode b-d'), { boards: ['g'], bad: ['wayTooLongBoardCode', 'b-d'] });
});

test('normalizeFilter keeps valid fields, defaults the rest, drops what is not a filter', () => {
  const f = F.normalizeFilter({ field: 'com', pattern: 'spam', boards: ['g', 'BAD', 'g'], action: 'weird', junk: 1, id: 'abc' });
  assert.deepEqual(f, { id: 'abc', field: 'com', pattern: 'spam', regex: false, matchCase: false, boards: ['g'], action: 'hide', enabled: true });
  assert.equal(F.normalizeFilter({ field: 'nope', pattern: 'x' }), null);
  assert.equal(F.normalizeFilter({ field: 'com', pattern: '   ' }), null);
  assert.equal(F.normalizeFilter(null), null);
  assert.equal(F.normalizeFilter([]), null);
  assert.equal(F.normalizeFilter({ field: 'sub', pattern: 'x', boards: 'g v' }).boards.join(), 'g,v');
  assert.equal(F.normalizeFilter({ field: 'sub', pattern: 'x'.repeat(900) }).pattern.length, F.MAX_PATTERN);
  assert.match(F.normalizeFilter({ field: 'sub', pattern: 'x', id: 'has spaces!' }).id, /^[a-z0-9]{1,24}$/);
  // a bad regex is kept so it can be fixed, and an off filter stays off
  const bad = F.normalizeFilter({ field: 'com', pattern: '(', regex: true, enabled: false, action: 'highlight' });
  assert.equal(bad.regex, true);
  assert.equal(bad.enabled, false);
  assert.equal(bad.action, 'highlight');
});

test('normalizeFilters: valid entries, unique ids, capped', () => {
  const list = F.normalizeFilters([{ field: 'com', pattern: 'a', id: 'x' }, { field: 'com', pattern: 'b', id: 'x' }, 'junk', { field: 'id', pattern: 'c' }]);
  assert.equal(list.length, 3);
  assert.equal(new Set(list.map((f) => f.id)).size, 3);
  assert.deepEqual(F.normalizeFilters('nope'), []);
  const many = Array.from({ length: F.MAX_FILTERS + 20 }, (_, i) => ({ field: 'com', pattern: `p${i}` }));
  assert.equal(F.normalizeFilters(many).length, F.MAX_FILTERS);
});

test('filterProblem validates without throwing', () => {
  assert.equal(F.filterProblem({ pattern: 'ok' }), '');
  assert.equal(F.filterProblem({ pattern: '(', regex: false }), '', 'plain text may contain anything');
  assert.match(F.filterProblem({ pattern: '' }), /Write the text/);
  assert.match(F.filterProblem({ pattern: '(', regex: true }), /^Not a valid regular expression: /);
  assert.match(F.filterProblem({ pattern: '[a-', regex: true }), /^Not a valid regular expression/);
  assert.match(F.filterProblem({ pattern: 'a*', regex: true }), /every post/);
  assert.match(F.filterProblem({ pattern: 'x|', regex: true }), /every post/);
  assert.equal(F.filterProblem({ pattern: '^buy\\s+now', regex: true }), '');
  assert.match(F.filterProblem({ pattern: 'x'.repeat(F.MAX_PATTERN + 1) }), /At most/);
  assert.equal(F.compileRegex('(').re, undefined);
  assert.ok(F.compileRegex('(').error);
});

test('fieldValue reads each field as text', () => {
  const p = post({ com: 'Hello<br><span class="quote">&gt;green</span>', sub: 'A &amp; B', name: 'Mo&#039;', trip: '!!abc', id: 'Ab12Cd34', filename: 'cat&amp;dog', ext: '.png', md5: 'Q2xvdmVyRXllCg==' });
  assert.equal(F.fieldValue(p, 'com'), 'Hello\n>green');
  assert.equal(F.fieldValue(p, 'sub'), 'A & B');
  assert.equal(F.fieldValue(p, 'name'), "Mo'");
  assert.equal(F.fieldValue(p, 'trip'), '!!abc');
  assert.equal(F.fieldValue(p, 'id'), 'Ab12Cd34');
  assert.equal(F.fieldValue(p, 'filename'), 'cat&dog.png');
  assert.equal(F.fieldValue(p, 'md5'), 'Q2xvdmVyRXllCg==');
  assert.equal(F.fieldValue(post({}), 'filename'), '');
  assert.equal(F.fieldValue(null, 'com'), '');
  assert.equal(F.fieldValue(p, 'nope'), '');
});

test('plain text: anywhere in comments, the whole value of names and IDs; case ignored unless asked', () => {
  const c = (f) => F.compileFilters([{ id: 'a', enabled: true, boards: [], regex: false, matchCase: false, action: 'hide', ...f }], 'g');
  const p = post({ com: 'Buy CHEAP watches', name: 'Bob', id: 'XyZ', md5: 'AbC==' });
  assert.equal(F.classifyPost(c({ field: 'com', pattern: 'cheap' }), p), 'hide');
  assert.equal(F.classifyPost(c({ field: 'com', pattern: 'cheap', matchCase: true }), p), null);
  assert.equal(F.classifyPost(c({ field: 'name', pattern: 'bob' }), p), 'hide');
  assert.equal(F.classifyPost(c({ field: 'name', pattern: 'bo' }), p), null, 'names match whole');
  assert.equal(F.classifyPost(c({ field: 'id', pattern: ' xyz ' }), p), 'hide');
  assert.equal(F.classifyPost(c({ field: 'md5', pattern: 'abc==' }), p), null, 'MD5 case always matters');
  assert.equal(F.classifyPost(c({ field: 'md5', pattern: 'AbC==' }), p), 'hide');
  assert.equal(F.classifyPost(c({ field: 'sub', pattern: 'x' }), p), null, 'no subject, no match');
});

test('regex filters, board scope, switched off, bad patterns skipped', () => {
  const filters = [
    { id: '1', field: 'com', pattern: '^buy\\b', regex: true, matchCase: false, boards: [], action: 'hide', enabled: true },
    { id: '2', field: 'sub', pattern: 'general', regex: true, matchCase: false, boards: ['v'], action: 'highlight', enabled: true },
    { id: '3', field: 'com', pattern: '(', regex: true, matchCase: false, boards: [], action: 'hide', enabled: true },
    { id: '4', field: 'com', pattern: 'anything', regex: false, matchCase: false, boards: [], action: 'hide', enabled: false },
    { id: '5', field: 'com', pattern: '.*', regex: true, matchCase: false, boards: [], action: 'hide', enabled: true },
  ];
  assert.deepEqual(F.compileFilters(filters, 'g').map((c) => c.id), ['1']);
  assert.deepEqual(F.compileFilters(filters, 'v').map((c) => c.id), ['1', '2']);
  const v = F.compileFilters(filters, 'v');
  assert.equal(F.classifyPost(v, post({ com: 'BUY now' })), 'hide');
  assert.equal(F.classifyPost(v, post({ com: 'buyer' })), null);
  assert.equal(F.classifyPost(v, post({ sub: '/xyz/ General' })), 'highlight');
  assert.equal(F.classifyPost(v, post({ sub: 'general', com: 'buy it' })), 'hide', 'hide wins');
  assert.deepEqual(F.compileFilters(null, 'g'), []);
});

test('markPosts: hidden by hand first, then filters; unmarked posts left out', () => {
  const posts = [post({ no: 1, com: 'op' }), post({ no: 2, com: 'spam here' }), post({ no: 3, com: 'nice', name: 'Star' }), post({ no: 4, com: 'spam too' })];
  const compiled = F.compileFilters(
    [
      { id: 'a', field: 'com', pattern: 'spam', boards: [], action: 'hide', enabled: true },
      { id: 'b', field: 'name', pattern: 'star', boards: [], action: 'highlight', enabled: true },
    ],
    'g',
  );
  const marks = F.markPosts(posts, compiled, new Set([4]));
  assert.deepEqual([...marks], [
    [2, 'hide'],
    [3, 'highlight'],
    [4, 'hidden'],
  ]);
  assert.ok(F.isHiddenMark('hide') && F.isHiddenMark('hidden') && !F.isHiddenMark('highlight') && !F.isHiddenMark(undefined));
  assert.equal(F.markPosts(null, compiled).size, 0);
});

test('addFilter, updateFilter, removeFilter', () => {
  let s = { filters: [] };
  s = F.addFilter(s, { field: 'com', pattern: 'x' });
  assert.equal(s.filters.length, 1);
  const same = F.addFilter(s, { field: 'com', pattern: 'x' });
  assert.equal(same, s, 'duplicates are refused');
  assert.equal(F.addFilter(s, { field: 'com', pattern: '' }), s, 'invalid is refused');
  const id = s.filters[0].id;
  const u = F.updateFilter(s, id, { enabled: false, pattern: 'y' });
  assert.equal(u.filters[0].enabled, false);
  assert.equal(u.filters[0].pattern, 'y');
  assert.equal(u.filters[0].id, id);
  assert.equal(F.updateFilter(s, id, { pattern: '' }), s, 'an edit that empties it is refused');
  assert.equal(F.updateFilter(s, 'nope', { enabled: false }), s);
  assert.equal(F.removeFilter(s, id).filters.length, 0);
  assert.equal(F.removeFilter(s, 'nope'), s);
  assert.equal(F.addFilter({}, { field: 'id', pattern: 'a' }).filters.length, 1, 'no list yet');
  const full = { filters: F.normalizeFilters(Array.from({ length: F.MAX_FILTERS }, (_, i) => ({ field: 'com', pattern: `p${i}` }))) };
  assert.equal(F.addFilter(full, { field: 'com', pattern: 'one more' }), full);
});

test('export and import round-trip; bad JSON and junk reported, duplicates skipped', () => {
  const filters = F.normalizeFilters([
    { field: 'com', pattern: 'spam', regex: true, boards: ['g'] },
    { field: 'md5', pattern: 'AbC==', matchCase: true, action: 'highlight', enabled: false },
  ]);
  const text = F.exportFilters(filters);
  const doc = JSON.parse(text);
  assert.equal(doc.clovereye, 'filters');
  assert.equal(doc.version, 1);
  assert.ok(doc.filters.every((f) => !('id' in f)));
  const back = F.parseFilterImport(text);
  assert.equal(back.error, '');
  assert.equal(back.skipped, 0);
  assert.deepEqual(back.filters.map(({ id, ...r }) => (void id, r)), doc.filters);
  // a bare list works, junk entries are counted
  const bare = F.parseFilterImport(JSON.stringify([{ field: 'name', pattern: 'Bob' }, { field: 'x' }, 5]));
  assert.equal(bare.filters.length, 1);
  assert.equal(bare.skipped, 2);
  assert.match(F.parseFilterImport('{nope').error, /not valid JSON/);
  assert.match(F.parseFilterImport('{"a":1}').error, /No list of filters/);
  assert.match(F.parseFilterImport('').error, /not valid JSON/);
  // merging leaves out what is already there
  const s = { filters };
  const { settings, added } = F.mergeFilters(s, [...back.filters, ...bare.filters]);
  assert.equal(added, 1);
  assert.equal(settings.filters.length, 3);
  assert.equal(F.mergeFilters(s, []).settings, s);
});

test('quickFilters offers what a post has; quickFilter scopes to the board', () => {
  assert.deepEqual(F.quickFilters(post({ name: 'Anonymous' })), []);
  const all = F.quickFilters(post({ name: 'Bob', trip: '!x', id: 'Id12', md5: 'm==' }));
  assert.deepEqual(all.map((q) => q.field), ['name', 'trip', 'id', 'md5']);
  assert.deepEqual(all.map((q) => q.label), ['Filter this name', 'Filter this tripcode', 'Filter this ID', 'Filter this file (MD5)']);
  assert.deepEqual(F.quickFilters(post({ md5: 'm==', filedeleted: 1 })), []);
  const f = F.quickFilter('g', all[3]);
  assert.deepEqual(f, { field: 'md5', pattern: 'm==', regex: false, matchCase: true, boards: ['g'], action: 'hide', enabled: true });
  assert.deepEqual(F.quickFilter('NOT A BOARD', all[2]).boards, []);
  // a quick filter matches the post it came from
  const s = F.addFilter({ filters: [] }, F.quickFilter('g', all[2]));
  assert.equal(F.classifyPost(F.compileFilters(s.filters, 'g'), post({ id: 'Id12' })), 'hide');
  assert.equal(F.classifyPost(F.compileFilters(s.filters, 'v'), post({ id: 'Id12' })), null);
});

test('posts hidden by hand: toggle, per board, capped, normalised', () => {
  let s = { hiddenPosts: [] };
  s = F.toggleHidden(s, 'g', 5);
  assert.ok(F.isHidden(s, 'g', 5));
  assert.ok(!F.isHidden(s, 'v', 5));
  assert.deepEqual([...F.hiddenSet(s.hiddenPosts, 'g')], [5]);
  assert.equal(F.hiddenSet(s.hiddenPosts, 'v').size, 0);
  s = F.toggleHidden(s, 'g', 5);
  assert.ok(!F.isHidden(s, 'g', 5));
  assert.equal(F.toggleHidden(s, 'BAD', 1), s);
  assert.equal(F.toggleHidden(s, 'g', -1), s);
  let big = { hiddenPosts: [] };
  for (let i = 1; i <= F.MAX_HIDDEN_POSTS + 3; i++) big = F.toggleHidden(big, 'g', i);
  assert.equal(big.hiddenPosts.length, F.MAX_HIDDEN_POSTS);
  assert.equal(big.hiddenPosts[0].no, 4, 'the oldest go first');
  assert.deepEqual(F.normalizeHiddenPosts([{ board: 'g', no: 1 }, { board: 'g', no: 1 }, { board: 'X', no: 2 }, { board: 'v', no: 0 }, 'x', { board: 'v', no: 3, junk: 1 }]), [
    { board: 'g', no: 1 },
    { board: 'v', no: 3 },
  ]);
  assert.deepEqual(F.normalizeHiddenPosts(null), []);
});

test('repliesToYou: posts quoting yours, not your own; youSet per board', () => {
  const yous = [{ board: 'g', no: 2 }, { board: 'v', no: 3 }];
  const you = F.youSet(yous, 'g');
  assert.deepEqual([...you], [2]);
  const q = (n) => `<a href="#p${n}" class="quotelink">&gt;&gt;${n}</a>`;
  const posts = [post({ no: 1 }), post({ no: 2, com: q(1) }), post({ no: 3, com: `${q(2)}<br>yes` }), post({ no: 4, com: q(1) }), post({ no: 5, com: `${q(4)} ${q(2)}` }), post({ no: 6, com: '&gt;&gt;2 not a link' })];
  assert.deepEqual([...F.repliesToYou(posts, you)], [3, 5]);
  assert.equal(F.repliesToYou(posts, new Set()).size, 0);
  assert.equal(F.repliesToYou(null, you).size, 0);
  assert.equal(F.youSet(null, 'g').size, 0);
});

test('fieldLabel names each field', () => {
  assert.equal(F.fieldLabel('md5'), 'File MD5');
  assert.equal(F.fieldLabel('nope'), 'nope');
  assert.deepEqual(F.FILTER_ACTIONS.map((a) => a.value), ['hide', 'discard', 'highlight', 'notify']);
});

test('discard: wins over hide and highlight, and is a hidden mark that is gone', () => {
  const posts = [{ no: 1, com: 'spam here' }, { no: 2, com: 'nice spam' }, { no: 3, com: 'fine' }];
  const c = F.compileFilters(
    [
      { id: 'a', field: 'com', pattern: 'nice', regex: false, matchCase: false, boards: [], action: 'highlight', enabled: true },
      { id: 'b', field: 'com', pattern: 'spam', regex: false, matchCase: false, boards: [], action: 'hide', enabled: true },
      { id: 'c', field: 'com', pattern: 'nice spam', regex: false, matchCase: false, boards: [], action: 'discard', enabled: true },
    ],
    'g',
  );
  const marks = F.markPosts(posts, c);
  assert.deepEqual([...marks], [[1, 'hide'], [2, 'discard']]);
  assert.equal(F.isHiddenMark('discard'), true);
  assert.equal(F.isGoneMark('discard'), true);
  assert.equal(F.isGoneMark('hide'), false);
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'x', action: 'discard' }).action, 'discard');
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'x', action: 'nuke' }).action, 'hide');
});

test('flags, capcodes and file types can be filtered', () => {
  const nz = { no: 1, country: 'NZ', country_name: 'New Zealand', com: 'a' };
  const templar = { no: 2, board_flag: 'TM', flag_name: 'Templar', com: 'b' };
  const mod = { no: 3, capcode: 'mod', com: 'c' };
  const webm = { no: 4, ext: '.webm', com: 'd' };
  const run = (field, pattern) => [...F.markPosts([nz, templar, mod, webm], F.compileFilters([{ id: 'x', field, pattern, regex: false, matchCase: false, boards: [], action: 'discard', enabled: true }], 'int')).keys()];
  assert.deepEqual(run('flag', 'nz'), [1], 'by code, any case');
  assert.deepEqual(run('flag', 'new zealand'), [1], 'or by name');
  assert.deepEqual(run('flag', 'zealand'), [], 'whole, not a part');
  assert.deepEqual(run('flag', 'Templar'), [2], 'board flags too');
  assert.deepEqual(run('capcode', 'mod'), [3]);
  assert.deepEqual(run('ext', '.WEBM'), [4], 'with or without the dot');
  assert.deepEqual(run('ext', 'webm'), [4]);
  assert.ok(F.quickFilters(nz).some((q) => q.field === 'flag' && q.value === 'NZ'));
  assert.ok(F.quickFilters(templar).some((q) => q.field === 'flag' && q.value === 'Templar'), 'a board flag by its name');
});

test('a country code never matches a board flag that reuses it, and the reverse', () => {
  const nazi = { no: 1, board_flag: 'NZ', flag_name: 'Nazi', com: 'a' };
  const kiwi = { no: 2, country: 'NZ', country_name: 'New Zealand', com: 'b' };
  const tree = { no: 3, board_flag: 'TR', flag_name: 'Tree Hugger', com: 'c' };
  const turk = { no: 4, country: 'TR', country_name: 'Turkey', com: 'd' };
  const autumn = { no: 5, board_flag: 'AU', flag_name: 'Autumn Blaze', com: 'e' };
  const all = [nazi, kiwi, tree, turk, autumn];
  const run = (f) => [...F.markPosts(all, F.compileFilters([{ id: 'x', regex: false, matchCase: false, boards: [], action: 'discard', enabled: true, ...f }], 'pol')).keys()];
  assert.deepEqual(run({ field: 'flag', pattern: 'NZ' }), [2], 'the picker’s New Zealand leaves the Nazi flag alone');
  assert.deepEqual(run({ field: 'flag', pattern: 'AU' }), [], 'Australia is not Autumn Blaze');
  assert.deepEqual(run({ field: 'flag', pattern: 'Nazi' }), [1]);
  const quick = F.quickFilters(tree).find((q) => q.field === 'flag');
  assert.equal(quick.value, 'Tree Hugger');
  assert.deepEqual(run(F.quickFilter('pol', quick)), [3], '“Filter this flag” on a Tree Hugger post leaves Turkey alone');
  assert.deepEqual(run(F.quickFilter('pol', F.quickFilters(turk).find((q) => q.field === 'flag'))), [4]);
});

test('older flag filters keep what they meant: a board flag’s code becomes its name, or the code and the name where a country can have it too', () => {
  const boards = [
    { board: 'mlp', board_flags: { AU: 'Autumn Blaze', TS: 'Twilight &amp; co' } },
    { board: 'pol', country_flags: 1, board_flags: { TR: 'Tree Hugger', NZ: 'Nazi' } },
    { board: 'int', country_flags: 1 },
  ];
  const list = [
    { id: 'a', field: 'flag', pattern: 'AU', regex: false, boards: ['mlp'] },
    { id: 'b', field: 'flag', pattern: 'TS', regex: false, boards: ['mlp'] },
    { id: 'c', field: 'flag', pattern: 'TR', regex: false, boards: ['pol'] },
    { id: 'd', field: 'flag', pattern: 'AU', regex: false, boards: [] },
    { id: 'e', field: 'com', pattern: 'AU', regex: false, boards: ['mlp'] },
    { id: 'f', field: 'flag', pattern: 'FR', regex: false, boards: ['int'] },
    { id: 'g', field: 'flag', pattern: 'AU', regex: false, boards: ['gone'] },
    { id: 'h', field: 'flag', pattern: 'NZ', regex: false, boards: ['pol'], byName: true },
  ];
  const out = F.fixBoardFlagFilters(list, boards);
  assert.deepEqual(
    out.map((f) => [f.id, f.pattern, f.regex, f.byName === true]),
    [
      ['a', 'Autumn Blaze', false, true],
      ['b', 'Twilight & co', false, true],
      ['c', '(?:^|\\n)(?:TR|Tree Hugger)(?:\\n|$)', true, true],
      ['d', 'AU', false, true],
      ['e', 'AU', false, false],
      ['f', 'FR', false, true],
      ['g', 'AU', false, false],
      ['h', 'NZ', false, true],
    ],
  );
  assert.equal(out[6], list[6], 'a board not in the list yet: waits');
  assert.equal(out[7], list[7], 'a filter made since is left alone');
  assert.equal(F.fixBoardFlagFilters(out, boards), out, 'once is enough');
  // /pol/'s old "TR" still hides Turkey and the Tree Hugger, as it did
  const posts = [
    { no: 1, board_flag: 'TR', flag_name: 'Tree Hugger' },
    { no: 2, country: 'TR', country_name: 'Turkey' },
    { no: 3, board_flag: 'NZ', flag_name: 'Nazi' },
    { no: 4, country: 'TRX', country_name: 'Not TR' },
  ];
  assert.deepEqual([...F.markPosts(posts, F.compileFilters(F.normalizeFilters([out[2]]), 'pol')).keys()], [1, 2]);
  assert.equal(F.normalizeFilters(out)[2].byName, true, 'kept when the settings are read again');
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'x', byName: true }).byName, undefined, 'flag filters only');
  assert.equal(F.quickFilter('pol', { field: 'flag', value: 'Tree Hugger' }).byName, true, '“Filter this flag” makes them by name');
});

test('the filter list stays inside its share of the settings file', () => {
  const huge = (i) => ({ field: 'com', pattern: `${i}`.padEnd(F.MAX_PATTERN, 'é'), boards: Array.from({ length: F.MAX_FILTER_BOARDS }, (_, j) => `b${j}`) });
  const list = F.normalizeFilters(Array.from({ length: F.MAX_FILTERS }, (_, i) => huge(i)));
  assert.ok(list.length > 10 && list.length < F.MAX_FILTERS);
  assert.ok(F.filtersBytes(list) <= F.MAX_FILTERS_BYTES);
  const s = { filters: list };
  assert.equal(F.addProblem(s, huge('more')), 'size');
  assert.equal(F.addFilter(s, huge('more')), s);
  assert.equal(F.addProblemText('size'), 'The filter list is full. Remove some filters first.');
  // a small one may still fit; an edit that grows past the share is refused
  const small = { filters: list.slice(0, -1) };
  assert.equal(F.addProblem(small, { field: 'id', pattern: 'abc' }), '');
  assert.notEqual(F.updateFilter(s, list[0].id, { pattern: list[0].pattern }), s, 'same size is fine');
  const shortened = F.updateFilter(s, list[0].id, { pattern: 'x', boards: [] });
  assert.equal(shortened.filters[0].pattern, 'x');
  // small filters fill the room the shortened one left; then it cannot
  // grow back
  let filled = shortened;
  for (let k = 0; !F.addProblem(filled, { field: 'id', pattern: `f${k}` }); k++) filled = F.addFilter(filled, { field: 'id', pattern: `f${k}` });
  assert.ok(filled.filters.length > shortened.filters.length);
  assert.ok(F.filtersBytes(filled.filters) <= F.MAX_FILTERS_BYTES);
  assert.equal(F.updateFilter(filled, list[0].id, { pattern: huge(0).pattern, boards: huge(0).boards }), filled);
});

test('addProblem names why a filter is refused', () => {
  const s = F.addFilter({ filters: [] }, { field: 'com', pattern: 'x' });
  assert.equal(F.addProblem(s, { field: 'com', pattern: '' }), 'invalid');
  assert.equal(F.addProblem(s, { field: 'com', pattern: 'x' }), 'duplicate');
  assert.equal(F.addProblem(s, { field: 'com', pattern: 'y' }), '');
  const full = { filters: F.normalizeFilters(Array.from({ length: F.MAX_FILTERS }, (_, i) => ({ field: 'com', pattern: `p${i}` }))) };
  assert.equal(full.filters.length, F.MAX_FILTERS, '500 short filters fit');
  assert.equal(F.addProblem(full, { field: 'com', pattern: 'more' }), 'count');
  assert.equal(F.addProblemText('count'), `At most ${F.MAX_FILTERS} filters.`);
  assert.equal(F.addProblemText('duplicate'), 'That filter is already there.');
  assert.equal(F.addProblemText(''), '');
});

test('marks say which filter decided, to name it and delete it from a post', () => {
  const c = F.compileFilters(
    [
      { id: 'hl', field: 'com', pattern: 'nice', regex: false, matchCase: false, boards: [], action: 'highlight', enabled: true },
      { id: 'sp', field: 'com', pattern: 'spam', regex: false, matchCase: false, boards: [], action: 'hide', enabled: true },
    ],
    'g',
  );
  const by = new Map();
  F.markPosts([{ no: 1, com: 'nice spam' }, { no: 2, com: 'nice' }, { no: 3, com: 'x' }], c, new Set([3]), by);
  assert.deepEqual([...by], [[1, 'sp'], [2, 'hl']]);
  assert.deepEqual(F.classifyPostBy(c, { com: 'spam' }), { action: 'hide', id: 'sp' });
  assert.deepEqual(F.classifyPostBy(c, { com: 'ok' }), { action: null, id: '' });
});

test('board extras: 4chan Pass year, /f/ categories, and the flags to pick from', () => {
  const post = { no: 1, since4pass: 2016, tag: 'Loop' };
  const run = (field, pattern) => F.classifyPost(F.compileFilters([{ id: 'x', field, pattern, regex: false, matchCase: false, boards: [], action: 'hide', enabled: true }], 'f'), post);
  assert.equal(run('pass', '2016'), 'hide');
  assert.equal(run('pass', '2017'), null);
  assert.equal(run('ftag', 'loop'), 'hide');
  assert.ok(F.quickFilters(post).some((q) => q.field === 'ftag' && q.value === 'Loop'));
  const countries = F.countryFlags('en');
  assert.ok(countries.length > 200);
  assert.ok(countries.some((c) => c.code === 'NZ' && c.name === 'New Zealand'));
  assert.ok(countries.some((c) => c.code === 'XX'), '4chan’s own unknown flag');
  const boards = [
    { board: 'pol', country_flags: 1, board_flags: { AC: 'Anarcho-Capitalist' }, user_ids: 1 },
    { board: 'mlp', board_flags: { '4CC': 'Pony &amp; co' } },
    { board: 'g' },
  ];
  const onMlp = F.flagChoices(boards, ['mlp']);
  assert.deepEqual(onMlp, [{ kind: 'board', board: 'mlp', code: '4CC', name: 'Pony & co' }], 'no country flags on /mlp/');
  assert.ok(F.flagChoices(boards, []).some((c) => c.kind === 'country'));
  assert.deepEqual(F.boardFeatures(boards).map((f) => f.board), ['pol', 'mlp']);
});

test('Any / All lines: one text per line, plain text only', () => {
  const c = (f) => F.compileFilters([F.normalizeFilter({ id: 'a', field: 'com', boards: [], action: 'hide', ...f })], 'g');
  const p = post({ com: 'Linux on a ThinkPad' });
  assert.equal(F.classifyPost(c({ pattern: 'bsd\nthinkpad', words: 'any' }), p), 'hide');
  assert.equal(F.classifyPost(c({ pattern: 'bsd\nthinkpad', words: 'all' }), p), null);
  assert.equal(F.classifyPost(c({ pattern: 'linux\n  thinkpad \n\n', words: 'all' }), p), 'hide');
  assert.equal(F.classifyPost(c({ pattern: 'bsd\nthinkpad' }), p), null, 'one text: the newline is part of it');
  // stored tidy: trimmed lines, no empty ones; regex ignores it
  assert.equal(F.normalizeFilter({ field: 'com', pattern: ' a \n\n b ', words: 'any' }).pattern, 'a\nb');
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'a|b', regex: true, words: 'any' }).words, undefined);
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'a', words: 'nope' }).words, undefined);
  // exact fields: any line, whole
  const n = F.compileFilters([F.normalizeFilter({ id: 'n', field: 'name', pattern: 'bob\nalice', words: 'any', boards: [] })], 'g');
  assert.equal(F.classifyPost(n, post({ name: 'Alice' })), 'hide');
  assert.equal(F.classifyPost(n, post({ name: 'Alicia' })), null);
  assert.deepEqual(F.wordsOf(' a \n\nb\n'), ['a', 'b']);
  assert.match(F.filterProblem({ pattern: Array.from({ length: F.MAX_WORDS + 1 }, (_, i) => `w${i}`).join('\n'), words: 'any' }), /At most/);
});

test('one thread: a filter of a thread matches only its posts, and needs its one board', () => {
  const f = F.normalizeFilter({ id: 't', field: 'com', pattern: 'x', boards: ['g'], thread: 100, action: 'highlight' });
  assert.equal(f.thread, 100);
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'x', boards: ['g', 'v'], thread: 100 }).thread, undefined, 'two boards: no thread');
  assert.equal(F.normalizeFilter({ field: 'com', pattern: 'x', boards: [], thread: 100 }).thread, undefined);
  const c = F.compileFilters([f], 'g');
  assert.equal(F.classifyPost(c, { no: 101, resto: 100, com: 'x' }), 'highlight');
  assert.equal(F.classifyPost(c, { no: 100, resto: 0, com: 'x' }), 'highlight', 'its OP');
  assert.equal(F.classifyPost(c, { no: 201, resto: 200, com: 'x' }), null, 'another thread');
  assert.equal(F.classifyPost(c, { no: 200, resto: 0, com: 'x' }), null, 'another catalog thread');
  // the same text on another thread is another filter
  const s = F.addFilter({ filters: [f] }, { ...f, id: undefined, thread: 200 });
  assert.equal(s.filters.length, 2);
});

test('Notify: drawn as a highlight; needs some boards, at most MAX_NOTIFY_BOARDS', () => {
  const f = F.normalizeFilter({ id: 'n', field: 'com', pattern: 'linux', boards: ['g'], action: 'notify' });
  assert.equal(f.action, 'notify');
  assert.equal(F.classifyPost(F.compileFilters([f], 'g'), post({ com: 'Linux' })), 'highlight');
  assert.match(F.filterProblem({ pattern: 'x', action: 'notify', boards: [] }), /Notify needs a board/);
  assert.match(F.filterProblem({ pattern: 'x', action: 'notify', boards: Array.from({ length: F.MAX_NOTIFY_BOARDS + 1 }, (_, i) => `b${i}`) }), /at most/);
  assert.equal(F.filterProblem({ pattern: 'x', action: 'notify', boards: ['g'] }), '');
  assert.equal(F.filterProblem({ pattern: 'x', action: 'hide', boards: [] }), '', 'other actions: every board is fine');
});
