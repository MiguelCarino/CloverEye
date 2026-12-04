// The Alerts pane: what Notify filters found (alert-model.js), newest first.
// A click opens the post in its thread. What is watched, and how, is said at
// the top; the filters themselves live in Settings → Filters.

import { h, icon } from './dom.js';
import * as AL from './alert-model.js';
import { fieldLabel, wordsOf } from './filter-model.js';
import { ago } from './browse-model.js';

/**
 * @param {object} o
 * @param {object} o.alerts            settings.alerts
 * @param {object[]} o.filters         settings.filters
 * @param {string} o.keyPrefix
 * @param {(code: string) => Element} o.tag   a board's tag
 * @param {(a: object) => void} o.onOpen       opens an alert's post
 * @param {() => void} o.onReadAll
 * @param {() => void} o.onClear
 * @param {() => void} o.onFilters             Settings → Filters
 * @param {number} [o.now]
 */
/** The filter an alert came from: its field and mode translated, what it
 *  looks for as written. */
function filterParts(f) {
  if (!f) return 'A filter since removed';
  const mine = (text) => h('span', { translate: 'no', text });
  if (f.regex) return [h('span', { text: fieldLabel(f.field) }), ': ', mine(`/${f.pattern}/`)];
  if (f.words === 'any' || f.words === 'all') return [h('span', { text: fieldLabel(f.field) }), ': ', h('span', { text: f.words === 'all' ? 'all of' : 'any of' }), ' ', mine(wordsOf(f.pattern).join(', '))];
  return [h('span', { text: fieldLabel(f.field) }), ': ', mine(f.pattern)];
}

export function alertsView(o) {
  const { alerts, filters, keyPrefix: k } = o;
  const list = alerts?.list || [];
  const notify = AL.notifyFilters(filters);
  const targets = AL.alertTargets(filters);
  const byId = new Map((filters || []).map((f) => [f.id, f]));
  const unread = AL.unreadAlerts(alerts);
  const now = o.now ?? Date.now();

  const watching = () => {
    if (!notify.length) {
      return h(
        'div',
        { class: 'callout' },
        icon('bell'),
        h(
          'div',
          {},
          h('strong', { text: 'No Notify filters yet' }),
          h('p', {
            text: 'A filter whose action is Notify tells you when a new thread or post matches it on its boards, or in one thread. Add one in Settings → Filters, or with Notify me… on a board or a thread.',
          }),
        ),
      );
    }
    const lines = [];
    if (targets.boards.length) lines.push(`Watching the catalogs of ${targets.boards.map((b) => `/${b}/`).join(' ')} about every minute: new threads, and the last replies each shows.`);
    if (targets.threads.length === 1) lines.push(`Watching thread /${targets.threads[0].board}/ No. ${targets.threads[0].no}.`);
    else if (targets.threads.length) lines.push(`Watching ${targets.threads.length} threads.`);
    lines.push('Every thread and catalog you open is read too. Posts already there when a filter first looks don’t count.');
    return h(
      'div',
      { class: 'alerts__watching' },
      lines.map((text) => h('p', { class: 'field__hint', text })),
      targets.dropped.length
        ? h('p', { class: 'field__error', text: `Only ${targets.boards.length} boards are watched in all; not ${targets.dropped.map((b) => `/${b}/`).join(' ')}.` })
        : null,
      alerts?.system === false ? h('p', { class: 'field__hint', text: 'Desktop notifications are off (Settings → Filters).' }) : null,
    );
  };

  const item = (a) => {
    const f = byId.get(a.filter);
    return h(
      'li',
      { class: `alerts__item${a.read ? '' : ' alerts__item--unread'}` },
      h(
        'button',
        {
          type: 'button',
          class: 'alerts__open',
          'data-key': `${k}alert-${a.id}`,
          title: `Open /${a.board}/ No. ${a.no}`,
          onclick: () => o.onOpen(a),
        },
        h(
          'span',
          { class: 'alerts__head' },
          a.read ? null : h('span', { class: 'alerts__dot', 'aria-label': 'New' }),
          o.tag(a.board),
          h('span', { class: 'alerts__no', text: a.no === a.thread ? `New thread No. ${a.no}` : `No. ${a.no} in thread ${a.thread}` }),
          h('span', { class: 'alerts__when', text: a.at ? ago(a.at / 1000, now) : '' }),
        ),
        h('span', { class: 'alerts__text', translate: 'no', text: a.text || '(no text)' }),
        h('span', { class: 'alerts__filter' }, filterParts(f)),
      ),
    );
  };

  return h(
    'div',
    { class: 'alerts' },
    h(
      'div',
      { class: 'browse__tools' },
      h('button', { type: 'button', class: 'btn', 'data-key': `${k}alerts-read`, disabled: !unread, onclick: () => o.onReadAll() }, icon('check'), 'Mark all read'),
      h('button', { type: 'button', class: 'btn', 'data-key': `${k}alerts-clear`, disabled: !list.length, onclick: () => o.onClear() }, icon('x'), 'Clear'),
      h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': `${k}alerts-filters`, onclick: () => o.onFilters() }, icon('settings'), 'Filters'),
    ),
    watching(),
    list.length
      ? h('ol', { class: 'alerts__list', 'aria-label': 'Alerts, newest first' }, list.map(item))
      : notify.length
        ? h('p', { class: 'rail__empty', text: 'Nothing yet. New matches show here, and as a desktop notification.' })
        : null,
  );
}
