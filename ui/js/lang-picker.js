// The language choice: Settings' Language section and setup's Welcome step.
// Each language is shown in its own name, never translated.

import { h } from './dom.js';
import { LANGS } from './i18n.js';

/** A labelled select of "Same as the system" and every language.
 *  `onChange(code)` gets 'system' or a code (setup-model.js LANG_SETTINGS). */
export function langPicker({ value, onChange, id = 'set-lang', key = 'set-lang', hint = true }) {
  const hid = `${id}-hint`;
  return h(
    'div',
    { class: 'field' },
    h('label', { class: 'field__label', for: id, text: 'Language' }),
    h(
      'select',
      {
        id,
        class: 'input input--short',
        'data-key': key,
        'aria-describedby': hint ? hid : null,
        onchange: (e) => onChange(e.target.value),
      },
      h('option', { value: 'system', selected: value === 'system', text: 'Same as the system' }),
      LANGS.map((l) => h('option', { value: l.code, selected: value === l.code, translate: 'no', lang: l.code, text: l.name })),
    ),
    hint
      ? h('p', {
          class: 'field__hint',
          id: hid,
          text: 'Menus, buttons and messages, dates and times, and the assistant’s answers. Posts, names and titles from the site stay as they were written.',
        })
      : null,
  );
}
