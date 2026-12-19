/**
 * Dev harness (http://localhost:5176/harness.html): a stand-in editor that plays the golden demo
 * through the real protocol. Mode `?mode=iframe` (default) runs `play.html` in
 * `<iframe sandbox="allow-scripts">` over a MessageChannel, exactly like the editor will;
 * `?mode=inline` runs the player in this page over an in-memory channel.
 *
 * `window.__harness` exposes the endpoint and the store for debugging.
 */
import type { ProjectStore } from '@hmicraft/model';
import {
  EditorEndpoint,
  createMemoryPair,
  messagePortPort,
  type InitPayload,
  type PlayOptions,
  type PortLike,
} from '@hmicraft/protocol';
import type { DeviceProfile } from '@hmicraft/schema';

import { NATIVE_LOGIC_FILES } from '@hmicraft/logic-native/files';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';

import { startPlayer } from '../dom-shell';
import { createPlayFrame } from '../frame';
import { demoAssetBytes, demoBundle, loadDemoStore } from './demo';

type Mode = 'iframe' | 'inline';

const params = new URLSearchParams(location.search);
const mode: Mode = params.get('mode') === 'inline' ? 'inline' : 'iframe';

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  style: Partial<CSSStyleDeclaration> = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  Object.assign(e.style, style);
  e.append(...children);
  return e;
}

// ---- layout
Object.assign(document.body.style, {
  margin: '0',
  height: '100vh',
  display: 'grid',
  gridTemplateRows: 'auto 1fr',
  gridTemplateColumns: '1fr 380px',
  background: '#1B1E24',
  color: '#E6E8EB',
  font: '12px system-ui, sans-serif',
});
const toolbar = h(
  'div',
  {},
  {
    gridColumn: '1 / 3',
    display: 'flex',
    flexWrap: 'wrap',
    gap: '6px',
    alignItems: 'center',
    padding: '6px 8px',
    borderBottom: '1px solid #333',
  },
);
const stage = h('div', {}, { position: 'relative', minHeight: '0', minWidth: '0' });
const logBox = h(
  'div',
  {},
  {
    overflow: 'auto',
    borderLeft: '1px solid #333',
    font: '11px/1.4 ui-monospace, Consolas, monospace',
    padding: '4px 6px',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-all',
  },
);
document.body.append(toolbar, stage, logBox);

const statusEl = h('span', { textContent: 'starting…' }, { minWidth: '90px', fontWeight: '600' });

function log(kind: string, text: string, color = '#AEB4BE'): void {
  const line = h('div', { textContent: `${kind.padEnd(8)} ${text}` }, { color });
  logBox.append(line);
  while (logBox.childElementCount > 400) logBox.firstElementChild?.remove();
  logBox.scrollTop = logBox.scrollHeight;
}

// ---- session
let endpoint: EditorEndpoint | null = null;
let disposePlayer: (() => void) | null = null;
const store: ProjectStore = loadDemoStore();
const project = store.listDocs('project')[0]?.data ?? {};
const devices = (project['deviceProfiles'] as unknown as DeviceProfile[] | undefined) ?? [];
const screens = store.listDocs('screen').map((d) => d.id);
const options: PlayOptions = {
  showTouches: true,
  layoutBounds: false,
  inspect: false,
  perfHud: true,
  perf: false,
  redrawFlashes: false,
};

async function connect(): Promise<PortLike> {
  if (mode === 'inline') {
    const [editorSide, playerSide] = createMemoryPair();
    const shell = startPlayer({
      port: playerSide,
      root: stage,
      engine: { ...NATIVE_ENGINE_FILES, logic: NATIVE_LOGIC_FILES.wasm },
    });
    disposePlayer = () => shell.dispose();
    return editorSide;
  }
  const frame = createPlayFrame(stage, '/play.html');
  disposePlayer = () => frame.dispose();
  return messagePortPort(await frame.port);
}

async function start(): Promise<void> {
  endpoint?.close();
  disposePlayer?.();
  stage.replaceChildren();
  statusEl.textContent = 'connecting';
  let port: PortLike;
  try {
    port = await connect();
  } catch (e) {
    statusEl.textContent = 'failed';
    log('error', e instanceof Error ? e.message : String(e), '#FF6B6B');
    return;
  }
  const ep = new EditorEndpoint(port, {
    getDoc: (id) => store.getDoc(id)?.data,
    includeDoc: (id) => store.getDoc(id)?.kind !== 'asset',
  });
  endpoint = ep;
  ep.onStatus((s) => {
    statusEl.textContent = s;
    log('status', s, s === 'unresponsive' || s === 'failed' ? '#FF6B6B' : '#7FD1FF');
  });
  ep.onError((e) => log('error', `${e.code}: ${e.message}`, '#FF6B6B'));
  ep.on('hello', (p) => log('hello', JSON.stringify(p)));
  ep.on('log', (p) =>
    log(
      `log.${p.level}`,
      `t=${p.t} ${p.message}`,
      p.level === 'error' ? '#FF6B6B' : p.level === 'warn' ? '#FFC857' : '#AEB4BE',
    ),
  );
  ep.on('trace', (p) =>
    log(
      'trace',
      `t=${p.t} ${p.kind} ${p.path ?? ''} ${p.count ?? JSON.stringify(p.detail ?? '')}`,
      '#8D96A3',
    ),
  );
  ep.on('perf', (p) => log('perf', JSON.stringify(p), '#9BE3A0'));
  ep.on('picked', (p) => {
    log('picked', `${p.nodePath ?? '(nothing)'}  [${(p.paths ?? []).join(', ')}]`, '#FFB020');
    if (p.nodePath !== null) ep.highlight(p.nodePath);
  });
  ep.on('resync', (p) => log('resync', p.docId, '#FFC857'));
  const device = devices[0];
  if (!device) {
    log('error', 'The demo has no device profile', '#FF6B6B');
    return;
  }
  const assets = await demoAssetBytes(store);
  const init: InitPayload = {
    bundle: demoBundle(store),
    deviceProfile: device,
    startScreen: null,
    locale: typeof project['defaultLocale'] === 'string' ? project['defaultLocale'] : 'en-US',
    theme: typeof project['defaultTheme'] === 'string' ? project['defaultTheme'] : 'day',
    seed: 1,
    options,
    assets,
  };
  try {
    const ready = await ep.init(init);
    log('ready', `loadMs=${ready.loadMs}`, '#7FD1FF');
  } catch (e) {
    log('error', e instanceof Error ? e.message : String(e), '#FF6B6B');
  }
}

// ---- toolbar
function button(label: string, fn: () => void): HTMLButtonElement {
  return h('button', { textContent: label, onclick: fn });
}

function select(
  values: readonly string[],
  fn: (v: string) => void,
  initial?: string,
): HTMLSelectElement {
  const s = h(
    'select',
    {},
    {},
    values.map((v) => h('option', { value: v, textContent: v })),
  );
  if (initial !== undefined) s.value = initial;
  s.onchange = () => fn(s.value);
  return s;
}

function toggle(key: keyof PlayOptions): HTMLLabelElement {
  const box = h('input', { type: 'checkbox', checked: options[key] });
  box.onchange = () => {
    options[key] = box.checked;
    endpoint?.setOptions({ [key]: box.checked });
  };
  return h('label', {}, { display: 'inline-flex', gap: '3px', alignItems: 'center' }, [box, key]);
}

const themes = (project['themes'] as string[] | undefined) ?? ['day'];
const locales = (project['locales'] as string[] | undefined) ?? ['en-US'];
toolbar.append(
  h('b', { textContent: `Player harness (${mode})` }),
  statusEl,
  button('Restart player', () => void start()),
  button('Pause', () => endpoint?.control('pause')),
  button('Resume', () => endpoint?.control('resume')),
  button('Step', () => endpoint?.control('step')),
  button('Restart', () => endpoint?.control('restart')),
  select(['0.1', '0.25', '0.5', '1', '2'], (v) => endpoint?.control('timeScale', Number(v)), '1'),
  select(screens, (v) => endpoint?.navigate(v)),
  select(themes, (v) => endpoint?.setOptions({ theme: v }), String(project['defaultTheme'] ?? '')),
  select(
    locales,
    (v) => endpoint?.setOptions({ locale: v }),
    String(project['defaultLocale'] ?? ''),
  ),
  toggle('showTouches'),
  toggle('layoutBounds'),
  toggle('inspect'),
  toggle('perfHud'),
  toggle('redrawFlashes'),
  button('Snapshot', () => {
    endpoint
      ?.getSnapshot({ includeData: ['data.vehicle.speed', 'data.vehicle.gear'] })
      .then((s) => log('snapshot', JSON.stringify(s), '#C9A7FF'))
      .catch((e: unknown) => log('error', String(e), '#FF6B6B'));
  }),
  button('Patch: rename shell', () => {
    endpoint?.queuePatch('scr_shell', [
      { op: 'replace', path: '/name', value: `Shell ${Date.now()}` },
    ]);
  }),
  button('Highlight off', () => endpoint?.highlight(null)),
);

(window as unknown as { __harness: unknown }).__harness = {
  get endpoint() {
    return endpoint;
  },
  store,
  restart: start,
};

void start();
