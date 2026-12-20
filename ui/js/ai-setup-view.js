// The assistant's controls, in setup (its own step) and Settings →
// Assistant: what was found on this computer, whether it is recommended,
// the switch, the model, and in Settings how much a question reads and a
// server on another port. Nothing is installed: when no server runs,
// CloverEye offers to start llama.cpp's server itself with a small model
// fit for this computer (ai_server.rs), or says how to install it.

import { h, icon, toast, copyText } from './dom.js';
import * as A from './ai-model.js';
import { t } from './i18n.js';
import { log } from './log.js';
import { errorKind } from './log-model.js';

function command(text, key) {
  return h(
    'div',
    { class: 'command' },
    h('code', { translate: 'no', text }),
    h('button', { type: 'button', class: 'btn btn--sm', 'data-key': key, onclick: async () => toast((await copyText(text)) ? 'Command copied' : 'Copy failed: select the text instead') }, icon('copy'), 'Copy'),
  );
}

/** Servers that can say what they hold in memory, and unload it. */
const ASKABLE = new Set(['llamacpp', 'ollama']);

/** The detection state both places keep: { status, servers, specs, error,
 *  memory }; memory is what the chosen server holds now ({ status,
 *  supported, models }). */
export const idleDetect = () => ({
  status: 'idle',
  servers: [],
  specs: null,
  error: '',
  memory: { status: 'idle', supported: false, models: [] },
  // llama.cpp's server CloverEye starts (ai_server_status), and the model
  // picked to start it with
  server: { state: 'none', path: null },
  pick: '',
  following: false,
});

/** The server CloverEye started is on its way: downloading, loading. */
const BUSY = new Set(['starting', 'downloading', 'loading']);
export const serverBusy = (detect) => BUSY.has(detect?.server?.state);

/** Follows the server CloverEye started until it answers or stops, once a
 *  second: `after` redraws, `onReady(status)` when it answers. */
export function followServer(bridge, detect, after, onReady) {
  if (detect.following || !bridge?.aiServerStatus) return;
  detect.following = true;
  const tick = async () => {
    let s = null;
    try {
      s = await bridge.aiServerStatus();
    } catch (e) {
      log.warn('ai', 'ai.server.status.failed', { kind: errorKind(e) });
    }
    if (s) detect.server = s;
    if (s && BUSY.has(s.state)) {
      after();
      setTimeout(tick, 1000);
      return;
    }
    detect.following = false;
    if (s?.state === 'ready') {
      log.info('ai', 'ai.server.ready', { model: String(s.model || ''), port: Number(s.port) || 0, seconds: Number(s.seconds) || 0 });
      await onReady?.(s);
    } else if (s?.state === 'exited') {
      log.warn('ai', 'ai.server.exited', { model: String(s.model || ''), code: Number(s.code ?? -1), seconds: Number(s.seconds) || 0 });
    }
    after();
  };
  setTimeout(tick, 600);
}

/**
 * Start and Stop for llama.cpp's server, for setup and Settings: `getAi`
 * reads the settings' ai now, `setAi` stores a new one, `after` redraws.
 * Once the server answers, the assistant is on with its model.
 */
export function serverActions({ bridge, detect, getAi, setAi, after }) {
  if (!bridge?.aiServerStart) return null;
  const ready = async (s) => {
    await runDetect(bridge, detect, s.port, after);
    setAi(A.normalizeAi({ ...getAi(), enabled: true, kind: 'llamacpp', port: s.port, model: s.alias, server: s.model }));
  };
  return {
    async start(id) {
      const m = A.serverModel(id);
      if (!m) return;
      const ai = getAi();
      const port = A.serverPort(detect.servers);
      const gpu = A.serverModels(detect.specs).gpu;
      detect.server = { state: 'starting', path: detect.server?.path || null, model: id, alias: m.alias, port, seconds: 0, tail: [] };
      after();
      log.info('ai', 'ai.server.start', { model: id, port, gpu });
      try {
        detect.server = await bridge.aiServerStart(id, port, A.AI_CTX[ai.reach] || A.AI_CTX.normal, gpu);
      } catch (e) {
        detect.server = { state: 'failed', path: detect.server?.path || null, model: id, error: String(e?.message || e) };
        log.warn('ai', 'ai.server.start.failed', { model: id, kind: errorKind(e) });
        after();
        return;
      }
      after();
      followServer(bridge, detect, after, ready);
    },
    async stop() {
      log.info('ai', 'ai.server.stop', { model: String(detect.server?.model || '') });
      try {
        detect.server = await bridge.aiServerStop();
      } catch (e) {
        log.warn('ai', 'ai.server.stop.failed', { kind: errorKind(e) });
      }
      // stopped on purpose: the assistant is off, and it is not started
      // again at the next launch
      const ai = getAi();
      if (ai.server) setAi(A.normalizeAi({ ...ai, enabled: false, server: '' }));
      after();
      runDetect(bridge, detect, 0, after);
    },
    /** A start under way (Settings opened meanwhile): followed again. */
    follow() {
      if (BUSY.has(detect.server?.state)) followServer(bridge, detect, after, ready);
    },
  };
}

/** Starts the server the settings name at launch, when the assistant is on
 *  and CloverEye started it before (nothing to follow: Ask waits for it). */
export async function startAtLaunch(bridge, ai, specs = null) {
  if (!bridge?.aiServerStart || !ai?.enabled || !ai.server || !A.serverModel(ai.server)) return;
  try {
    const now = await bridge.aiServerStatus();
    if (now?.state && now.state !== 'none' && now.state !== 'exited') return;
    const r = await bridge.aiServerStart(ai.server, ai.port || 8080, A.AI_CTX[ai.reach] || A.AI_CTX.normal, specs ? A.serverModels(specs).gpu : true);
    log.info('ai', 'ai.server.launch', { model: ai.server, port: ai.port || 8080, state: String(r?.state || '') });
  } catch (e) {
    log.warn('ai', 'ai.server.launch.failed', { model: ai.server, kind: errorKind(e) });
  }
}

/** Asks the chosen server what it holds in memory (llama.cpp's router mode
 *  and Ollama can say). */
export async function runMemory(bridge, detect, ai, after) {
  if (!bridge?.aiLoaded || !ai?.kind || !ai.port) return;
  detect.memory = { ...detect.memory, status: 'checking' };
  const end = log.time('ai', 'ai.memory');
  try {
    const r = await bridge.aiLoaded(ai.kind, ai.port);
    detect.memory = { status: 'done', supported: Boolean(r?.supported), models: Array.isArray(r?.models) ? r.models : [] };
    end({ server: String(ai.kind), supported: detect.memory.supported, loaded: detect.memory.models.length });
  } catch (e) {
    detect.memory = { status: 'error', supported: false, models: [] };
    log.warn('ai', 'ai.memory.failed', { server: String(ai.kind), kind: errorKind(e) });
  }
  after();
}

/** The same model? Ollama's "llama3.1" is "llama3.1:latest". */
const sameModel = (kind, a, b) => (kind === 'ollama' ? (a.includes(':') ? a : `${a}:latest`) === (b.includes(':') ? b : `${b}:latest`) : a === b);

/** Frees the memory the chosen model holds. llama.cpp's router mode and
 *  Ollama can be asked; the others are unloaded in their own app. { result: 'unloaded' | 'absent' |
 *  'unsupported' | 'error' | 'none', text } */
export async function unloadModel(bridge, ai) {
  const label = A.AI_KIND_LABELS[ai?.kind] || 'The model server';
  if (!bridge?.aiUnload || !ai?.kind || !ai.port || !ai.model) return { result: 'none', text: '' };
  const end = log.time('ai', 'ai.unloaded', 'info');
  try {
    const r = await bridge.aiUnload(ai.kind, ai.port, ai.model);
    end({ server: String(ai.kind), model: String(ai.model), result: !r?.supported ? 'unsupported' : r.unloaded ? 'unloaded' : 'absent' });
    if (!r?.supported) return { result: 'unsupported', text: ai.kind === 'llamacpp' ? t('llama.cpp’s server keeps its model until it stops. Started with --models-dir, it can unload models when asked.') : t('{0} keeps its models itself: unload it there.', label) };
    return r.unloaded
      ? { result: 'unloaded', text: t('Unloaded {0}: its memory is free again.', r.name || ai.model) }
      : { result: 'absent', text: t('{0} was not in memory.', ai.model) };
  } catch (e) {
    end({ server: String(ai.kind), model: String(ai.model), result: 'error', kind: errorKind(e) }, 'warn');
    return { result: 'error', text: A.aiErrorText(e?.message ?? e, ai) };
  }
}

function memoryEl(ai, detect, onUnload) {
  if (!ai.kind || !ai.model) return null;
  const label = A.AI_KIND_LABELS[ai.kind] || ai.kind;
  const m = detect.memory || {};
  // llama.cpp started with one model (not router mode) can't be asked
  const single = ai.kind === 'llamacpp' && m.status === 'done' && !m.supported;
  if (!ASKABLE.has(ai.kind) || single) {
    return h('p', {
      class: 'field__hint',
      'data-key': 'ai-memory',
      text: single
        ? 'llama.cpp’s server keeps its model in memory until the server is stopped. Started with --models-dir (router mode), it loads models when asked and can unload them here.'
        : `${label} keeps the model in memory. To free it, unload the model in ${label}.`,
    });
  }
  const here = (m.models || []).find((x) => sameModel(ai.kind, x.name, ai.model));
  const line =
    m.status === 'checking' || m.status === 'idle'
      ? `Checking what ${label} holds in memory…`
      : m.status === 'error'
        ? `Couldn’t ask ${label} what it holds in memory.`
        : here
          ? here.vramGb
            ? `${here.name} is in memory: ${here.gb} GB, ${here.vramGb} GB of it on the graphics card.`
            : here.gb
              ? `${here.name} is in memory: ${here.gb} GB.`
              : `${here.name} is in memory.`
          : ai.kind === 'ollama'
            ? 'The model is not in memory. Ollama loads it when you ask, and frees it by itself after 5 minutes unused.'
            : 'The model is not in memory. llama.cpp loads it when you ask.';
  return h(
    'div',
    { class: 'field' },
    h('div', { class: 'field__label', text: 'Memory' }),
    h('p', { class: 'field__hint', 'data-key': 'ai-memory', role: 'status', text: line }),
    h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', 'data-key': 'ai-unload', disabled: !here, onclick: () => onUnload(ai) }, icon('x'), 'Unload the model')),
  );
}

/** Runs ai_detect into `detect` (changed in place); `after` redraws. */
export async function runDetect(bridge, detect, port, after) {
  if (!bridge?.aiDetect || detect.status === 'checking') return;
  detect.status = 'checking';
  after();
  const end = log.time('ai', 'ai.detected', 'info');
  if (bridge.aiServerStatus) {
    bridge
      .aiServerStatus()
      .then((s) => {
        // a start the page is following keeps its own state
        if (s && !detect.following && detect.server?.state !== 'starting') detect.server = s;
      })
      .catch(() => {});
  }
  try {
    const r = await bridge.aiDetect(port || 0);
    detect.servers = Array.isArray(r?.servers) ? r.servers : [];
    detect.specs = r?.specs || null;
    detect.status = 'done';
    detect.error = '';
    // what was found: the servers' kinds and ports, how many models, the
    // computer's memory (the app logs the details itself)
    end({
      port: Number(port) || 0,
      servers: detect.servers.length,
      kinds: detect.servers.map((x) => `${x.kind}:${x.port}`).join(','),
      models: detect.servers.reduce((n, x) => n + (Array.isArray(x.models) ? x.models.length : 0), 0),
      ramGb: Number(detect.specs?.ramGb) || 0,
      vramGb: Number(detect.specs?.vramGb) || 0,
      unified: Boolean(detect.specs?.unified),
    });
  } catch (e) {
    detect.status = 'error';
    detect.error = String(e?.message || e);
    end({ port: Number(port) || 0, kind: errorKind(e) }, 'warn');
  }
  after();
}

const fmtGb = (n) => (Number(n) >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

function verdictEl(detect, servers) {
  if (detect.status === 'checking' || detect.status === 'idle') {
    return h('p', { class: 'state-line', role: 'status' }, icon('refresh'), 'Looking for a model server on this computer…');
  }
  if (detect.status === 'error') return h('div', { class: 'callout callout--warn' }, icon('info'), h('div', { text: `Couldn’t check this computer: ${detect.error}` }));
  const v = A.recommend(detect.specs, servers);
  const sp = detect.specs || {};
  if (v === 'ready') {
    const kinds = [...new Set(servers.filter((s) => A.chatModels(s.models).length).map((s) => A.AI_KIND_LABELS[s.kind] || s.kind))];
    const names = kinds.join(', ');
    const n = servers.reduce((c, s) => c + A.chatModels(s.models).length, 0);
    const line =
      kinds.length > 1
        ? `Model servers running: ${names}. ${n} models to choose from.`
        : n === 1
          ? `${names} is running with one model to choose from.`
          : `${names} is running with ${n} models to choose from.`;
    return h('div', { class: 'callout callout--ok', 'data-key': 'ai-verdict', 'data-verdict': v }, icon('check'), h('div', {}, h('strong', { text: 'Recommended for this computer' }), h('p', { text: line })));
  }
  const ram = fmtGb(sp.ramGb);
  const vram = fmtGb(sp.vramGb);
  const specText = sp.unified ? `${ram} GB of memory shared with the graphics` : sp.vramGb ? `${ram} GB of memory and ${vram} GB on the graphics card` : `${ram} GB of memory`;
  if (v === 'capable') {
    return h(
      'div',
      { class: 'callout', 'data-key': 'ai-verdict', 'data-verdict': v },
      icon('info'),
      h(
        'div',
        {},
        h('strong', { text: 'This computer can run a local model' }),
        h('p', { text: `It has ${specText}, but no model server is running.` }),
        h('p', { class: 'field__hint', text: 'Already have Ollama, LM Studio or Jan? CloverEye finds them too.' }),
      ),
    );
  }
  return h(
    'div',
    { class: 'callout callout--warn', 'data-key': 'ai-verdict', 'data-verdict': v },
    icon('info'),
    h('div', {}, h('strong', { text: 'Not recommended for this computer' }), h('p', { text: `A local model needs about ${A.MIN_RAM_GB} GB of memory or a graphics card with ${A.MIN_VRAM_GB} GB. This computer has ${specText}.` })),
  );
}

const clock = (sec) => {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

/** llama.cpp's server, started by CloverEye: the models for this computer
 *  and Start; its progress; that it runs (and Stop); why it stopped. */
function serverEl({ detect, os, server, verdict, full }) {
  if (!server || detect.status !== 'done') return null;
  const s = detect.server || { state: 'none' };
  const plan = A.serverModels(detect.specs);
  const own = BUSY.has(s.state) || s.state === 'ready';
  // offered when no server runs, in Settings, and while CloverEye's runs
  if (!own && verdict !== 'capable' && !(full && verdict === 'ready')) return null;
  if (!own && !plan.models.some((m) => m.fits)) return null;
  const model = A.serverModel(s.model);
  const name = model?.name || s.alias || s.model || '';
  const stopBtn = (label) => h('button', { type: 'button', class: 'btn', 'data-key': 'ai-server-stop', onclick: () => server.stop() }, icon('x'), label);
  if (BUSY.has(s.state)) {
    const line =
      s.state === 'downloading'
        ? `Downloading ${name} (${model?.gb} GB, only the first time)…`
        : s.state === 'loading'
          ? `Loading ${name} into memory…`
          : 'Starting llama.cpp’s server…';
    const last = s.tail?.length ? s.tail[s.tail.length - 1] : '';
    return h(
      'div',
      { class: 'callout ai-server', 'data-key': 'ai-server', 'data-state': s.state },
      icon('refresh'),
      h(
        'div',
        { class: 'ai-server__body' },
        h('strong', { text: 'Starting the model server' }),
        h('p', { role: 'status', class: 'ai-server__line' }, h('span', { text: line }), ' ', h('span', { class: 'ai-server__clock', translate: 'no', text: clock(s.seconds) })),
        h('div', { class: 'ai-server__bar', 'aria-hidden': 'true' }, h('span')),
        last ? h('p', { class: 'ai-server__out', translate: 'no', text: last }) : null,
        h('div', { class: 'inline' }, stopBtn('Stop')),
      ),
    );
  }
  if (s.state === 'ready') {
    return h(
      'div',
      { class: 'callout callout--ok ai-server', 'data-key': 'ai-server', 'data-state': 'ready' },
      icon('check'),
      h(
        'div',
        { class: 'ai-server__body' },
        h('strong', { text: `The model server is running (${name})` }),
        h('p', { text: `CloverEye started llama.cpp’s server with ${name} on port ${s.port}. It stops when CloverEye quits, and starts again with it while the assistant is on.` }),
        h('div', { class: 'inline' }, stopBtn('Stop the server')),
      ),
    );
  }
  // nothing started (or it stopped): the models, and Start
  const fitting = plan.models.filter((m) => m.fits);
  const pick = (fitting.find((m) => m.id === detect.pick) || plan.models.find((m) => m.recommended) || fitting[0])?.id || '';
  const why =
    s.state === 'exited'
      ? h(
          'div',
          { class: 'callout callout--warn', 'data-key': 'ai-server-failed' },
          icon('info'),
          h(
            'div',
            {},
            h('strong', { text: `llama.cpp’s server stopped (${name})` }),
            h('p', { text: 'It may have run out of memory, or the model could not be downloaded. A smaller model may work. What it said last:' }),
            h('pre', { class: 'ai-server__tail', translate: 'no', text: (s.tail || []).slice(-6).join('\n') }),
          ),
        )
      : s.state === 'failed'
        ? h('div', { class: 'callout callout--warn', 'data-key': 'ai-server-failed' }, icon('info'), h('div', { text: s.error || 'The model server did not start.' }))
        : null;
  return h(
    'div',
    { class: 'field ai-start', 'data-key': 'ai-server', 'data-state': s.state },
    h('div', { class: 'field__label', id: 'ai-start-t', text: verdict === 'ready' ? 'Or start a small model here' : 'Start a model server' }),
    h('p', {
      class: 'field__hint',
      text: 'CloverEye can start llama.cpp’s server itself, with a small model that sums up threads and answers simple questions about them. The model is downloaded once from Hugging Face; after that everything stays on this computer.',
    }),
    why,
    h(
      'div',
      { class: 'ai-models', role: 'radiogroup', 'aria-labelledby': 'ai-start-t' },
      plan.models.map((m) =>
        h(
          'label',
          { class: `ai-model${m.fits ? '' : ' ai-model--big'}` },
          h('input', {
            type: 'radio',
            name: 'ai-server-model',
            value: m.alias,
            checked: m.id === pick,
            disabled: !m.fits,
            'data-key': `ai-server-${m.alias}`,
            onchange: () => {
              detect.pick = m.id;
            },
          }),
          h(
            'span',
            { class: 'ai-model__text' },
            h('span', { class: 'ai-model__name' }, h('span', { translate: 'no', text: m.name }), m.recommended ? h('span', { class: 'pill pill--ok', text: 'Recommended' }) : null),
            h('span', { class: 'ai-model__note', text: m.note }),
            h('span', { class: 'ai-model__size', text: m.fits ? `${m.gb} GB download · about ${m.needGb} GB of memory` : `Too big for this computer: about ${m.needGb} GB of memory` }),
          ),
        ),
      ),
    ),
    s.path
      ? h(
          'div',
          { class: 'inline' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn--primary',
              'data-key': 'ai-server-start',
              disabled: !pick,
              onclick: () => server.start(fitting.find((m) => m.id === detect.pick)?.id || pick),
            },
            icon('play'),
            'Start the server',
          ),
        )
      : h(
          'div',
          { class: 'ai-install' },
          h('p', { text: 'llama.cpp is not installed. Install it, then press Look again:' }),
          command(A.LLAMA_INSTALL[os], 'ai-copy-install'),
          os === 'linux' ? h('p', { class: 'field__hint', text: 'That is for Fedora. Elsewhere: brew install llama.cpp, or a release from github.com/ggml-org/llama.cpp.' }) : null,
        ),
    pick ? h('p', { class: 'field__hint', text: 'Or start it yourself in a terminal:' }) : null,
    pick ? command(A.runCommand(pick), 'ai-copy-run') : null,
  );
}

/**
 * @param {object} o
 * @param {object} o.ai             settings.ai
 * @param {object} o.detect         idleDetect() state
 * @param {(next: object) => void} o.onChange  a new settings.ai
 * @param {(port?: number) => void} o.onDetect  look again
 * @param {(ai: object) => void} [o.onUnload]  frees the model's memory (also when switched off)
 * @param {boolean} [o.full]        Settings: how much a question reads, another port, memory
 * @param {object|null} [o.server]  serverActions(): start llama.cpp's server
 */
export function assistantControls({ ai, detect, onChange, onDetect, onUnload = null, server = null, full = false, os = A.osOf(globalThis.navigator?.platform, globalThis.navigator?.userAgent) }) {
  const servers = detect.status === 'done' ? detect.servers : [];
  const options = servers.flatMap((s) => A.chatModels(s.models).map((model) => ({ kind: s.kind, port: s.port, model })));
  const current = options.find((x) => x.kind === ai.kind && x.port === ai.port && x.model === ai.model);
  const canTurnOn = options.length > 0 || ai.enabled;
  const set = (patch) => onChange(A.normalizeAi({ ...ai, ...patch }));
  const tid = 'sw-ai-t';
  const did = 'sw-ai-d';
  const portBox = full
    ? h('input', {
        id: 'aiPort',
        class: 'input ai-port',
        type: 'number',
        min: 1,
        max: 65535,
        inputmode: 'numeric',
        placeholder: '8000',
        value: A.extraPort(ai) ? String(ai.port) : '',
        'data-key': 'ai-port',
      })
    : null;
  const lookAgain = () => {
    const raw = portBox ? portBox.value.trim() : '';
    const port = Number(raw);
    if (raw && !(Number.isInteger(port) && port >= 1 && port <= 65535)) {
      toast('Enter a port from 1 to 65535.');
      portBox.focus();
      return;
    }
    onDetect(raw ? port : 0);
  };

  const verdict = detect.status === 'done' ? A.recommend(detect.specs, servers) : '';
  return h(
    'div',
    { class: 'ai-controls' },
    verdictEl(detect, servers),
    serverEl({ detect, os, server, verdict, full }),
    h(
      'div',
      { class: 'switch-row' },
      h(
        'div',
        { class: 'switch-row__text' },
        h('div', { class: 'switch-row__title', id: tid, text: 'Use the assistant' }),
        h('div', { class: 'switch-row__desc', id: did, text: 'Adds Ask to the sidebar: questions about the catalogs and threads you have open, answered with links to the posts.' }),
      ),
      h('button', {
        type: 'button',
        class: 'switch',
        role: 'switch',
        'aria-checked': String(ai.enabled),
        'aria-labelledby': tid,
        'aria-describedby': did,
        'data-key': 'switch-ai',
        disabled: !canTurnOn,
        onclick: () => {
          if (ai.enabled) {
            // switched off: the model's memory is freed too (the server
            // CloverEye started stops)
            set({ enabled: false });
            if (ai.server && detect.server?.state === 'ready' && server) server.stop();
            else onUnload?.(ai);
            return;
          }
          const pick = current || A.pickModel(ai, servers);
          set(pick ? { enabled: true, kind: pick.kind, port: pick.port, model: pick.model } : { enabled: true });
        },
      }),
    ),
    options.length && ai.enabled
      ? h(
          'div',
          { class: 'field' },
          h('label', { class: 'field__label', for: 'aiModel', text: 'Model' }),
          h(
            'select',
            {
              id: 'aiModel',
              class: 'input',
              'data-key': 'ai-model',
              onchange: (e) => {
                const x = options[Number(e.target.value)];
                if (x) set({ kind: x.kind, port: x.port, model: x.model });
              },
            },
            current ? null : h('option', { value: '', text: ai.model ? `${ai.model} (not found now)` : 'Choose a model', selected: true, disabled: true }),
            options.map((x, i) =>
              h('option', { value: String(i), selected: x === current, translate: 'no', text: `${x.model} · ${A.AI_KIND_LABELS[x.kind] || x.kind}${A.extraPort(x) ? ` :${x.port}` : ''}` }),
            ),
          ),
          h('p', { class: 'field__hint', text: 'For summaries and simple questions a small model (1 to 4 billion parameters) is enough, and quick; bigger ones answer harder questions better.' }),
        )
      : null,
    // opt-in on its own: off until switched on here or in setup
    ai.enabled
      ? h(
          'div',
          { class: 'switch-row' },
          h(
            'div',
            { class: 'switch-row__text' },
            h('div', { class: 'switch-row__title', id: 'sw-ai-drafts-t', text: 'Draft replies' }),
            h('div', {
              class: 'switch-row__desc',
              id: 'sw-ai-drafts-d',
              text: 'Adds Draft to the reply form: the assistant writes a reply to the post you quote (or the opening post) into the comment box. Nothing is posted: you read it, change it and post it yourself.',
            }),
          ),
          h('button', {
            type: 'button',
            class: 'switch',
            role: 'switch',
            'aria-checked': String(ai.drafts === true),
            'aria-labelledby': 'sw-ai-drafts-t',
            'aria-describedby': 'sw-ai-drafts-d',
            'data-key': 'switch-ai-drafts',
            onclick: () => set({ drafts: !ai.drafts }),
          }),
        )
      : null,
    full
      ? h(
          'div',
          { class: 'field' },
          h('div', { class: 'field__label', id: 'seg-ai-reach', text: 'How much one question reads' }),
          h(
            'div',
            { class: 'segmented', role: 'radiogroup', 'aria-labelledby': 'seg-ai-reach' },
            [
              { v: 'short', label: 'Less' },
              { v: 'normal', label: 'Normal' },
              { v: 'long', label: 'More' },
            ].map((x) =>
              h(
                'label',
                {},
                h('input', { type: 'radio', name: 'ai-reach', value: x.v, checked: ai.reach === x.v, 'data-key': `ai-reach-${x.v}`, onchange: () => set({ reach: x.v }) }),
                h('span', { text: x.label }),
              ),
            ),
          ),
          h('p', { class: 'field__hint', text: 'More finds more, but each answer takes longer and needs a model with a long context.' }),
        )
      : null,
    full
      ? h(
          'div',
          { class: 'field' },
          h('label', { class: 'field__label', for: 'aiPort', text: 'Another server on this computer (port)' }),
          portBox,
          h('p', { class: 'field__hint', text: 'llama.cpp, Ollama, LM Studio and Jan are found on their usual ports. A server elsewhere on this computer that speaks the OpenAI API (llama.cpp’s server on another port, say): enter its port and press Look again.' }),
        )
      : null,
    full && ai.enabled && onUnload ? memoryEl(ai, detect, onUnload) : null,
    h('div', { class: 'inline' }, h('button', { type: 'button', class: 'btn', 'data-key': 'ai-detect', disabled: detect.status === 'checking', onclick: lookAgain }, icon('refresh'), 'Look again')),
    h(
      'div',
      { class: 'callout' },
      icon('shield'),
      h('div', { text: 'Local only: CloverEye talks to the model server on this computer and nowhere else. Questions and posts never leave it, and asking makes no request to the site.' }),
    ),
  );
}
