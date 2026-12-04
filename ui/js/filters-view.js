// Settings → Filters: the list of filters (switch on or off, edit, remove),
// the form to add or change one (patterns are checked as they are typed and
// never throw), export as JSON to copy, import by pasting JSON, and the posts
// hidden by hand. The rules live in filter-model.js.

import * as F from './filter-model.js';
import { h, icon, toast, copyText } from './dom.js';
import { postFlag } from './bridge.js';
import { currentLang } from './i18n.js';

// What is being edited survives the redraws Settings goes through (a
// thread in another pane updating redraws the whole window).
const ui = {
  editing: null, // null | 'new' | a filter id
  draft: null, // { field, pattern, regex, matchCase, boardsText, action }
  panel: null, // null | 'export' | 'import'
  importText: '',
  importMsg: '',
  importError: false,
  flagQuery: '', // the flag picker's search
};

const blankDraft = () => ({ field: 'com', pattern: '', regex: false, matchCase: false, boardsText: '', action: 'hide', words: 'one', thread: 0 });
const draftOf = (f) => ({ field: f.field, pattern: f.pattern, regex: f.regex, matchCase: f.matchCase, boardsText: f.boards.join(' '), action: f.action, words: f.words || 'one', thread: f.thread || 0 });

/** Starts a new filter with some of it filled in (Notify me… on a board or
 *  a thread); Settings → Filters shows its form when drawn next. */
export function startFilterDraft({ action = 'hide', boardsText = '', thread = 0 } = {}) {
  ui.editing = 'new';
  ui.draft = { ...blankDraft(), action, boardsText, thread: Number(thread) || 0 };
  ui.panel = null;
}

/** What is wrong with the draft, or ''. */
function draftProblem(d) {
  const { boards, bad } = F.parseBoards(d.boardsText);
  if (bad.length) return `Not a board code: ${bad.join(' ')}`;
  return F.filterProblem({ ...d, boards });
}

const ACTION_LABEL = new Map(F.FILTER_ACTIONS.map((a) => [a.value, a.label]));
const ACTION_PILL = { highlight: ' pill--hl', discard: ' pill--dead', notify: ' pill--notify' };

/** The app's language, for country names. */
function langOf() {
  try {
    const l = currentLang?.();
    return l && l !== 'system' ? l : navigator.language || 'en';
  } catch {
    return 'en';
  }
}

function boardsLabel(f) {
  if (f.thread && f.boards.length === 1) return `/${f.boards[0]}/, thread No. ${f.thread} only`;
  return f.boards.length ? f.boards.map((b) => `/${b}/`).join(' ') : 'Every board';
}

/** A filter's pattern as the list shows it. */
function patternLabel(f) {
  if (f.regex) return `/${f.pattern}/${f.matchCase ? '' : 'i'}`;
  if (f.words === 'any' || f.words === 'all') return `${f.words === 'all' ? 'all of' : 'any of'}: ${F.wordsOf(f.pattern).join(' · ')}`;
  return f.pattern;
}

/**
 * @param {object} o
 * @param {object} o.settings
 * @param {(next: object, how?: {redraw?: boolean, focus?: string}) => void} o.onChange
 */
export function filtersSection({ settings, onChange, boards: boardList = null }) {
  const filters = settings.filters || [];
  const hiddenCount = (settings.hiddenPosts || []).length;
  const redraw = (focus) => onChange(settings, { focus });

  const form = () => {
    const d = ui.draft;
    const isNew = ui.editing === 'new';
    const err = h('p', { class: 'field__error', id: 'filter-error', role: 'status', 'aria-live': 'polite', text: d.pattern ? draftProblem(d) : '' });
    const lines = !d.regex && d.words !== 'one';
    const pattern = h(lines ? 'textarea' : 'input', {
      id: 'filter-pattern',
      class: 'input filter-form__pattern',
      ...(lines ? { rows: '4', placeholder: 'One text per line' } : {}),
      value: d.pattern,
      maxlength: String(F.MAX_PATTERN),
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-describedby': 'filter-error filter-pattern-hint',
      'aria-invalid': d.pattern && draftProblem(d) ? 'true' : null,
      'data-key': 'filter-pattern',
      oninput: (e) => {
        d.pattern = e.target.value;
        check();
      },
    });
    const boards = h('input', {
      id: 'filter-boards',
      class: 'input',
      value: d.boardsText,
      placeholder: 'g v diy',
      spellcheck: 'false',
      autocomplete: 'off',
      'aria-describedby': 'filter-boards-hint',
      'data-key': 'filter-boards',
      oninput: (e) => {
        d.boardsText = e.target.value;
        check();
      },
    });
    function check() {
      const p = draftProblem(d);
      err.textContent = d.pattern || d.boardsText ? p : '';
      if (d.pattern && p) pattern.setAttribute('aria-invalid', 'true');
      else pattern.removeAttribute('aria-invalid');
    }
    const save = () => {
      const p = draftProblem(d);
      if (p) {
        err.textContent = p;
        pattern.focus();
        return;
      }
      // byName: a flag picked here is a country by its code, a board's own flag by its name
      const boardList = F.parseBoards(d.boardsText).boards;
      const raw = {
        field: d.field,
        pattern: d.pattern,
        regex: d.regex,
        matchCase: d.matchCase,
        boards: boardList,
        action: d.action,
        enabled: true,
        byName: d.field === 'flag',
        words: d.regex || d.words === 'one' ? '' : d.words,
        thread: d.thread && boardList.length === 1 ? d.thread : 0,
      };
      let next;
      if (isNew) {
        next = F.addFilter(settings, raw);
        if (next === settings) {
          err.textContent = F.addProblemText(F.addProblem(settings, raw)) || 'That filter is already there.';
          return;
        }
      } else {
        const old = filters.find((f) => f.id === ui.editing);
        next = F.updateFilter(settings, ui.editing, { ...raw, enabled: old ? old.enabled : true });
        // Checked above, so a refusal here means the edit did not fit.
        if (next === settings) {
          err.textContent = F.addProblemText('size');
          return;
        }
      }
      const focus = isNew ? 'filter-add' : `filter-edit-${ui.editing}`;
      ui.editing = null;
      ui.draft = null;
      onChange(next, { focus });
      toast(isNew ? 'Filter added' : 'Filter saved');
    };
    const cancel = () => {
      const focus = isNew ? 'filter-add' : `filter-edit-${ui.editing}`;
      ui.editing = null;
      ui.draft = null;
      redraw(focus);
    };
    return h(
      'div',
      {
        class: 'filter-form',
        role: 'group',
        'aria-label': isNew ? 'New filter' : 'Change filter',
        onkeydown: (e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancel();
          } else if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.type !== 'checkbox' && e.target.type !== 'radio') {
            e.preventDefault();
            save();
          }
        },
      },
      h(
        'div',
        { class: 'filter-form__row' },
        h(
          'div',
          { class: 'field' },
          h('label', { class: 'field__label', for: 'filter-field', text: 'Match on' }),
          h(
            'select',
            { id: 'filter-field', class: 'input', 'data-key': 'filter-field', onchange: (e) => ((d.field = e.target.value), redraw('filter-field')) },
            F.FILTER_FIELDS.map((f) => h('option', { value: f.value, selected: f.value === d.field, text: f.label })),
          ),
        ),
        h(
          'div',
          { class: 'field filter-form__grow' },
          h('label', { class: 'field__label', for: 'filter-pattern', text: 'Text or pattern' }),
          pattern,
        ),
      ),
      d.regex
        ? null
        : h(
            'div',
            { class: 'field' },
            h('div', { class: 'field__label', id: 'filter-words-l', text: 'Look for' }),
            h(
              'div',
              { class: 'segmented', role: 'radiogroup', 'aria-labelledby': 'filter-words-l' },
              F.FILTER_WORDS.map((w) =>
                h(
                  'label',
                  {},
                  h('input', {
                    type: 'radio',
                    name: 'filter-words',
                    value: w.value,
                    checked: w.value === d.words,
                    'data-key': `filter-words-${w.value}`,
                    onchange: () => {
                      d.words = w.value;
                      redraw(`filter-words-${w.value}`);
                    },
                  }),
                  h('span', { text: w.label }),
                ),
              ),
            ),
          ),
      h(
        'p',
        { class: 'field__hint', id: 'filter-pattern-hint' },
        lines
          ? d.words === 'all'
            ? `One text per line, at most ${F.MAX_WORDS}: every one of them must be there. Each matches as plain text does: anywhere in comments, subjects and file names, the whole value of names, tripcodes, IDs and MD5s.`
            : `One text per line, at most ${F.MAX_WORDS}: any one of them is enough. Each matches as plain text does: anywhere in comments, subjects and file names, the whole value of names, tripcodes, IDs and MD5s.`
          : 'Plain text matches anywhere in comments, subjects and file names, and the whole value of names, tripcodes, IDs and MD5s. Case is ignored unless Match case is on.',
      ),
      d.field === 'flag' ? flagPicker(d, () => redraw('filter-pattern')) : null,
      d.field === 'flag' || d.field === 'id' ? featuresLine() : null,
      h(
        'div',
        { class: 'filter-form__checks' },
        h('label', { class: 'checkline' }, h('input', { type: 'checkbox', checked: d.regex, 'data-key': 'filter-regex', onchange: (e) => ((d.regex = e.target.checked), redraw('filter-regex')) }), h('span', { text: 'Regular expression' })),
        h('label', { class: 'checkline' }, h('input', { type: 'checkbox', checked: d.matchCase, 'data-key': 'filter-case', onchange: (e) => ((d.matchCase = e.target.checked), check()) }), h('span', { text: 'Match case' })),
      ),
      h(
        'div',
        { class: 'field' },
        h('label', { class: 'field__label', for: 'filter-boards', text: 'Boards' }),
        boards,
        h('p', { class: 'field__hint', id: 'filter-boards-hint', text: d.action === 'notify' ? `Board codes separated by spaces, at most ${F.MAX_NOTIFY_BOARDS}: Notify reads their catalogs.` : 'Board codes separated by spaces. Empty means every board.' }),
        d.thread
          ? h(
              'p',
              { class: 'field__hint filter-form__thread' },
              h('span', { text: `Only in thread No. ${d.thread} (its board above).` }),
              ' ',
              h('button', { type: 'button', class: 'link-btn', 'data-key': 'filter-thread-clear', onclick: () => ((d.thread = 0), redraw('filter-boards')), text: 'The whole board instead' }),
            )
          : null,
      ),
      h(
        'div',
        { class: 'field' },
        h('div', { class: 'field__label', id: 'filter-action-l', text: 'Then' }),
        h(
          'div',
          { class: 'segmented', role: 'radiogroup', 'aria-labelledby': 'filter-action-l' },
          F.FILTER_ACTIONS.map((a) =>
            h(
              'label',
              {},
              h('input', { type: 'radio', name: 'filter-action', value: a.value, checked: a.value === d.action, 'data-key': `filter-action-${a.value}`, onchange: () => ((d.action = a.value), redraw(`filter-action-${a.value}`)) }),
              h('span', { text: a.label }),
            ),
          ),
        ),
      ),
      err,
      h(
        'div',
        { class: 'inline' },
        h('button', { type: 'button', class: 'btn btn--primary', 'data-key': 'filter-save', onclick: save }, icon('check'), isNew ? 'Add filter' : 'Save filter'),
        h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': 'filter-cancel', onclick: cancel, text: 'Cancel' }),
      ),
    );
  };

  /** Every flag to pick from (country flags, and the chosen boards' own),
   *  with its picture; a press puts it in the pattern. */
  const flagPicker = (d, done) => {
    const chosen = F.parseBoards(d.boardsText).boards;
    const all = F.flagChoices(boardList, chosen, langOf());
    const q = ui.flagQuery.trim().toLowerCase();
    const list = q ? all.filter((c) => c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q || (c.board && `/${c.board}/`.includes(q))) : all;
    const grid = h(
      'ul',
      { class: 'flag-pick__list', 'aria-label': 'Flags' },
      list.slice(0, 400).map((c) => {
        const flag = postFlag(c.board || 'int', c.kind === 'country' ? { country: c.code, country_name: c.name } : { board_flag: c.code, flag_name: c.name }, true);
        // a country by its code; a board's flag by its name (codes repeat across boards)
        const value = c.kind === 'country' ? c.code : c.name;
        return h(
          'li',
          null,
          h(
            'button',
            {
              type: 'button',
              class: `flag-pick__item${d.pattern === value ? ' flag-pick__item--on' : ''}`,
              title: c.board ? `/${c.board}/ · ${c.name}` : `${c.name} (${c.code})`,
              'data-key': `filter-flag-${c.board || 'cc'}-${c.code}`,
              onclick: () => {
                d.pattern = value;
                d.regex = false;
                if (c.board && !d.boardsText.trim()) d.boardsText = c.board;
                done();
              },
            },
            flag?.src ? h('img', { src: flag.src, alt: '', width: 16, height: 11, loading: 'lazy', onerror: (e) => e.currentTarget.remove() }) : null,
            h('span', { class: 'flag-pick__name', text: c.name }),
            h('span', { class: 'flag-pick__code', translate: 'no', text: c.board ? `/${c.board}/` : c.code }),
          ),
        );
      }),
    );
    return h(
      'div',
      { class: 'flag-pick' },
      h('input', {
        type: 'search',
        class: 'input',
        placeholder: 'Find a flag: country, code or /board/',
        'aria-label': 'Find a flag',
        value: ui.flagQuery,
        'data-key': 'filter-flag-search',
        oninput: (e) => {
          ui.flagQuery = e.target.value;
          redraw('filter-flag-search');
        },
      }),
      list.length ? grid : h('p', { class: 'field__hint', text: 'No flag matches.' }),
      h('p', { class: 'field__hint', text: chosen.length ? 'Flags of the boards chosen below.' : 'Every country flag and every board’s own flags; choose boards below to narrow the list.' }),
    );
  };

  /** Which boards send flags or poster IDs (from the board list). */
  const featuresLine = () => {
    const fs = F.boardFeatures(boardList);
    if (!fs.length) return null;
    const names = (pred) => fs.filter(pred).map((f) => `/${f.board}/`).join(' ');
    const parts = [];
    if (fs.some((f) => f.countryFlags)) parts.push(`Country flags: ${names((f) => f.countryFlags)}`);
    if (fs.some((f) => f.boardFlags)) parts.push(`Board flags: ${names((f) => f.boardFlags)}`);
    if (fs.some((f) => f.ids)) parts.push(`Poster IDs: ${names((f) => f.ids)}`);
    return h('p', { class: 'field__hint filter-form__features', text: parts.join(' · ') });
  };

  const row = (f) => {
    if (ui.editing === f.id && ui.draft) return h('li', { class: 'filter-list__item filter-list__item--editing' }, form());
    const problem = F.filterProblem(f);
    const sumId = `filter-sum-${f.id}`;
    return h(
      'li',
      { class: `filter-list__item${f.enabled ? '' : ' filter-list__item--off'}` },
      h('button', {
        type: 'button',
        class: 'switch switch--sm',
        role: 'switch',
        'aria-checked': String(f.enabled),
        'aria-labelledby': sumId,
        title: f.enabled ? 'On: click to turn this filter off' : 'Off: click to turn this filter on',
        'data-key': `filter-on-${f.id}`,
        onclick: () => onChange(F.updateFilter(settings, f.id, { enabled: !f.enabled }), { focus: `filter-on-${f.id}` }),
      }),
      h(
        'div',
        { class: 'filter-list__text', id: sumId },
        h(
          'div',
          { class: 'filter-list__head' },
          h('span', { class: `pill${ACTION_PILL[f.action] || ''}`, text: ACTION_LABEL.get(f.action) || 'Hide' }),
          h('span', { class: 'filter-list__field', text: F.fieldLabel(f.field) }),
          h('code', { class: 'filter-list__pattern', translate: 'no', text: patternLabel(f) }),
        ),
        h('div', { class: 'field__hint', text: boardsLabel(f) }),
        problem ? h('div', { class: 'field__error', text: problem }) : null,
      ),
      h(
        'div',
        { class: 'filter-list__actions' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn--sm btn--ghost',
            'data-key': `filter-edit-${f.id}`,
            disabled: ui.editing !== null,
            onclick: () => {
              ui.editing = f.id;
              ui.draft = draftOf(f);
              redraw('filter-pattern');
            },
          },
          'Edit',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn icon-btn--sm',
            'aria-label': 'Remove this filter',
            title: 'Remove this filter',
            'data-key': `filter-remove-${f.id}`,
            onclick: () => {
              onChange(F.removeFilter(settings, f.id), { focus: 'filter-add' });
              toast('Filter removed');
            },
          },
          icon('x'),
        ),
      ),
    );
  };

  const panel = () => {
    if (ui.panel === 'export') {
      const text = F.exportFilters(filters);
      return h(
        'div',
        { class: 'filter-panel' },
        h('label', { class: 'field__label', for: 'filter-export', text: 'Your filters as JSON' }),
        h('textarea', { id: 'filter-export', class: 'input filter-panel__text', rows: '8', readonly: true, spellcheck: 'false', 'data-key': 'filter-export-text', translate: 'no' }, text),
        h(
          'div',
          { class: 'inline' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn',
              'data-key': 'filter-copy',
              onclick: async () => toast((await copyText(text)) ? 'Filters copied' : 'Couldn’t copy. Select the text and copy it yourself.'),
            },
            icon('copy'),
            'Copy',
          ),
          h('button', { type: 'button', class: 'btn btn--ghost', 'data-key': 'filter-panel-close', onclick: () => ((ui.panel = null), redraw('filter-export')), text: 'Close' }),
        ),
      );
    }
    if (ui.panel === 'import') {
      const doImport = () => {
        const res = F.parseFilterImport(ui.importText);
        if (res.error) {
          ui.importMsg = res.error;
          ui.importError = true;
          redraw('filter-import-text');
          return;
        }
        const { settings: next, added } = F.mergeFilters(settings, res.filters);
        const already = res.filters.length - added;
        const parts = [added === 1 ? '1 filter added.' : `${added} filters added.`];
        if (already) parts.push(already === 1 ? '1 was already there or did not fit.' : `${already} were already there or did not fit.`);
        if (res.skipped) parts.push(res.skipped === 1 ? '1 entry was not a filter.' : `${res.skipped} entries were not filters.`);
        ui.importMsg = parts.join(' ');
        ui.importError = false;
        if (added) ui.importText = '';
        onChange(next, { focus: 'filter-import-text' });
      };
      return h(
        'div',
        { class: 'filter-panel' },
        h('label', { class: 'field__label', for: 'filter-import', text: 'Paste filters as JSON' }),
        h('textarea', {
          id: 'filter-import',
          class: 'input filter-panel__text',
          rows: '8',
          spellcheck: 'false',
          'aria-describedby': 'filter-import-msg',
          'data-key': 'filter-import-text',
          oninput: (e) => (ui.importText = e.target.value),
        }, ui.importText),
        h('p', { class: ui.importError ? 'field__error' : 'field__hint', id: 'filter-import-msg', role: 'status', 'aria-live': 'polite', text: ui.importMsg }),
        h(
          'div',
          { class: 'inline' },
          h('button', { type: 'button', class: 'btn', 'data-key': 'filter-import-go', onclick: doImport }, icon('download'), 'Import'),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn--ghost',
              'data-key': 'filter-panel-close',
              onclick: () => {
                ui.panel = null;
                ui.importMsg = '';
                redraw('filter-import');
              },
              text: 'Close',
            },
          ),
        ),
      );
    }
    return null;
  };

  return h(
    'section',
    { class: 'settings__section', 'aria-labelledby': 'set-filters' },
    h('h2', { class: 'settings__heading', id: 'set-filters', text: 'Filters' }),
    h(
      'p',
      { class: 'field__hint', text: 'Hide or highlight threads and posts by their comment, subject, name, tripcode, poster ID, file name or file MD5, or be notified when a new one matches (Notify). A post’s … menu adds one too.' },
    ),
    filters.length
      ? h('ul', { class: 'filter-list', 'aria-label': 'Filters' }, filters.map(row))
      : h('p', { class: 'rail__empty', text: 'No filters yet.' }),
    ui.editing === 'new' && ui.draft ? form() : null,
    h(
      'div',
      { class: 'inline' },
      h(
        'button',
        {
          type: 'button',
          class: 'btn',
          'data-key': 'filter-add',
          disabled: ui.editing !== null || filters.length >= F.MAX_FILTERS,
          onclick: () => {
            ui.editing = 'new';
            ui.draft = blankDraft();
            redraw('filter-pattern');
          },
        },
        icon('plus'),
        'Add a filter',
      ),
      h(
        'button',
        {
          type: 'button',
          class: `btn btn--ghost${ui.panel === 'export' ? ' btn--on' : ''}`,
          'aria-pressed': String(ui.panel === 'export'),
          'data-key': 'filter-export',
          disabled: !filters.length,
          onclick: () => ((ui.panel = ui.panel === 'export' ? null : 'export'), redraw('filter-export')),
        },
        icon('copy'),
        'Export',
      ),
      h(
        'button',
        {
          type: 'button',
          class: `btn btn--ghost${ui.panel === 'import' ? ' btn--on' : ''}`,
          'aria-pressed': String(ui.panel === 'import'),
          'data-key': 'filter-import',
          onclick: () => {
            ui.panel = ui.panel === 'import' ? null : 'import';
            ui.importMsg = '';
            redraw(ui.panel ? 'filter-import-text' : 'filter-import');
          },
        },
        icon('download'),
        'Import',
      ),
    ),
    panel(),
    filters.some((f) => f.action === 'notify')
      ? h(
          'div',
          { class: 'switch-row' },
          h(
            'div',
            { class: 'switch-row__text' },
            h('div', { class: 'switch-row__title', id: 'sw-alerts-system-t', text: 'Desktop notifications for Notify filters' }),
            h('div', {
              class: 'switch-row__desc',
              id: 'sw-alerts-system-d',
              text: 'Off: new matches only show in Alerts, in the sidebar. CloverEye looks while it is open.',
            }),
          ),
          h('button', {
            type: 'button',
            class: 'switch',
            role: 'switch',
            'aria-checked': String(settings.alerts?.system !== false),
            'aria-labelledby': 'sw-alerts-system-t',
            'aria-describedby': 'sw-alerts-system-d',
            'data-key': 'switch-alerts-system',
            onclick: () => onChange({ ...settings, alerts: { ...settings.alerts, system: settings.alerts?.system === false } }, { focus: 'switch-alerts-system' }),
          }),
        )
      : null,
    h(
      'div',
      { class: 'switch-row' },
      h(
        'div',
        { class: 'switch-row__text' },
        h('div', { class: 'switch-row__title', id: 'sw-hide-replies-t', text: 'Also hide replies to hidden posts' }),
        h('div', {
          class: 'switch-row__desc',
          id: 'sw-hide-replies-d',
          text: 'A reply whose quotes are all hidden posts is hidden too, and so on down the chain. Your own posts always stay, and quotes of the opening post do not count.',
        }),
      ),
      h('button', {
        type: 'button',
        class: 'switch',
        role: 'switch',
        'aria-checked': String(settings.hide?.replies !== false),
        'aria-labelledby': 'sw-hide-replies-t',
        'aria-describedby': 'sw-hide-replies-d',
        'data-key': 'switch-hide-replies',
        onclick: () => onChange({ ...settings, hide: { ...settings.hide, replies: settings.hide?.replies === false } }, { focus: 'switch-hide-replies' }),
      }),
    ),
    h(
      'div',
      { class: 'state-line' },
      h('span', { text: hiddenCount === 1 ? '1 post or thread hidden by hand.' : `${hiddenCount} posts and threads hidden by hand.` }),
      hiddenCount
        ? h('button', {
            type: 'button',
            class: 'link-btn',
            'data-key': 'filter-unhide-all',
            onclick: () => {
              onChange({ ...settings, hiddenPosts: [] }, { focus: 'filter-add' });
              toast('Everything hidden by hand is shown again');
            },
            text: 'Unhide all',
          })
        : null,
    ),
  );
}
