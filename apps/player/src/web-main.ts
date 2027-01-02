/**
 * Entry of the player web page (`index.html`): on-device preview (08 § 8.4) or a web export
 * (08 § 8.6), chosen by the page config (`web-config.ts`). Both run the same shell and session
 * as the in-editor Play page; only the transport differs (a WebSocket to the editor, or an
 * in-page stand-in that loads `bundle.json`).
 */
import { NATIVE_LOGIC_FILES } from '@hmicraft/logic-native/files';
import { createMemoryPair, jsonCodec } from '@hmicraft/protocol';
import { NATIVE_ENGINE_FILES } from '@hmicraft/renderer-native/files';

import { watchBackButton } from './back-button';
import { DemoShell } from './demo-shell';
import { DeviceConnection, type BrowserSocket } from './device-connection';
import { showMessagePage, startPlayer, type PlayerShell } from './dom-shell';
import { embeddedInit, FILE_ATTRIBUTE, NOTICES_FILE, readEmbedded } from './embedded-files';
import { isScaleMode, type ScaleMode } from './scale';
import { startStaticHost, type StaticFiles } from './static-host';
import {
  CONFIG_ELEMENT_ID,
  engineFiles,
  parseConfig,
  socketUrl,
  tokenFrom,
  type StaticConfig,
} from './web-config';
import { WebUi } from './web-ui';

const SCALE_KEY = 'hmicraft.player.scale';

/** The engine's files, served next to this page (`player/…`). */
const ENGINE = {
  wasm: NATIVE_ENGINE_FILES.wasm,
  font: NATIVE_ENGINE_FILES.font,
  logic: NATIVE_LOGIC_FILES.wasm,
};

function savedScale(fallback: ScaleMode): ScaleMode {
  try {
    const v = window.localStorage.getItem(SCALE_KEY);
    return isScaleMode(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

function saveScale(mode: ScaleMode): void {
  try {
    window.localStorage.setItem(SCALE_KEY, mode);
  } catch {
    // Storage may be unavailable (private mode); the choice then lasts for this page only.
  }
}

/** Keeps the browser's own gestures (pinch zoom, pull to refresh) off the prototype. */
function blockPageGestures(on: Document | HTMLElement = document): void {
  const stop = (e: Event): void => {
    if (e.cancelable) e.preventDefault();
  };
  on.addEventListener('touchmove', stop, { passive: false });
  on.addEventListener('gesturestart', stop);
  on.addEventListener('dblclick', stop);
}

function startDevice(root: HTMLElement): void {
  const token = tokenFrom(location.search);
  const scale = savedScale('fit');
  let shell: PlayerShell | null = null;
  let ui: WebUi | null = null;
  let waiting: HTMLElement | null = showMessagePage(
    root,
    'Connecting to HmiCraft…',
    'Waiting for the editor’s preview server.',
  );
  const connection = new DeviceConnection({
    url: socketUrl(location, token),
    createSocket: (url) => new WebSocket(url) as unknown as BrowserSocket,
    onState: (state) => {
      ui?.setConnection(state);
      if (waiting && state.status === 'disconnected') {
        waiting.lastElementChild!.textContent =
          'Cannot reach the editor. Is “Preview on device” still sharing, and is this link current?';
      }
    },
    onConnect: (port, first) => {
      if (first || shell === null) {
        waiting?.remove();
        waiting = null;
        shell = startPlayer({
          port,
          root,
          codec: jsonCodec,
          keepAlive: true,
          scaleMode: scale,
          engine: engineFiles(location.href, token, ENGINE),
        });
        const s = shell;
        ui = new WebUi({
          root,
          mode: 'device',
          scaleMode: scale,
          onScale: (mode) => {
            saveScale(mode);
            s.setScaleMode(mode);
          },
          onReconnect: () => connection.reconnectNow(),
        });
        ui.setConnection({ status: 'connected' });
        ui.showSleepHint();
        // 03 § 3.6 (P1): the Android back button reaches the prototype as the key GoBack.
        watchBackButton(window, () => {
          const t = window.performance.now();
          s.session?.input({ type: 'keyDown', key: 'GoBack', t });
          s.session?.input({ type: 'keyUp', key: 'GoBack', t });
        });
      } else {
        shell.reconnect(port);
      }
    },
  });
  connection.start();
}

const toConsole = (level: 'info' | 'warn' | 'error', message: string): void => {
  if (level === 'error') console.error(message);
  else if (level === 'warn') console.warn(message);
  else console.info(message);
};

/** A client demo (07 § 7.25): the prototype with the panel of its buttons. */
function startDemo(
  root: HTMLElement,
  config: StaticConfig & { demo: NonNullable<StaticConfig['demo']> },
  files: ReadonlyMap<string, ArrayBuffer> | null,
): void {
  const inside: StaticFiles | undefined = files === null ? undefined : embeddedInit(files, ENGINE);
  const font = inside?.engine?.font;
  if (font !== undefined) {
    // The font of the engine, for the panel. A copy: the player takes the bytes over.
    const face = new FontFace('HmiCraft Demo', font.slice(0), { weight: '100 900' });
    face.load().then(
      () => document.fonts.add(face),
      () => undefined,
    );
  }
  const notices = files?.get(NOTICES_FILE);
  const demo = new DemoShell({
    root,
    list: config.demo,
    device: config.deviceProfile,
    theme: config.theme,
    locale: config.locale,
    startScreen: config.startScreen ?? '',
    notices: notices === undefined ? null : new TextDecoder().decode(notices),
  });
  blockPageGestures(demo.stage);
  const [hostPort, playerPort] = createMemoryPair();
  const shell = startPlayer({
    port: playerPort,
    root: demo.stage,
    ...(inside === undefined ? { engine: engineFiles(location.href, null, ENGINE) } : {}),
  });
  const host = startStaticHost(hostPort, config, {
    log: toConsole,
    ...(inside === undefined ? {} : { files: inside }),
  });
  void host.ready.then(
    () =>
      demo.connect(host.endpoint, (key) => {
        const t = performance.now();
        shell.session?.input({ type: 'keyDown', key, t });
        shell.session?.input({ type: 'keyUp', key, t });
      }),
    () => undefined,
  );
}

function startStatic(root: HTMLElement, config: StaticConfig): void {
  const scale = savedScale(config.scale ?? 'fit');
  const [hostPort, playerPort] = createMemoryPair();
  const shell = startPlayer({
    port: playerPort,
    root,
    scaleMode: scale,
    engine: engineFiles(location.href, null, ENGINE),
  });
  new WebUi({
    root,
    mode: 'static',
    scaleMode: scale,
    badge: config.badge,
    onScale: (mode) => {
      saveScale(mode);
      shell.setScaleMode(mode);
    },
  });
  startStaticHost(hostPort, config, { log: toConsole });
}

async function start(): Promise<void> {
  const config = parseConfig(document.getElementById(CONFIG_ELEMENT_ID)?.textContent);
  const files = await readEmbedded(document);
  const { demo } = config.mode === 'static' ? config : {};
  if (config.mode === 'static' && demo !== undefined) {
    startDemo(document.body, { ...config, demo }, files);
    return;
  }
  blockPageGestures();
  if (config.mode === 'static') startStatic(document.body, config);
  else startDevice(document.body);
}

const holdsFiles = document.querySelector(`script[${FILE_ATTRIBUTE}]`) !== null;
if (!holdsFiles && location.protocol === 'file:') {
  // 08 § 8.6: browsers block fetch() from file:// pages.
  showMessagePage(
    document.body,
    'Serve this prototype over HTTP',
    'Browsers do not let pages opened from a file load their data. Serve this folder with any web server (see README.txt), then open its address.',
  );
} else {
  start().catch((e: unknown) => {
    showMessagePage(
      document.body,
      'This demo cannot start here',
      e instanceof Error ? e.message : String(e),
    );
  });
}
