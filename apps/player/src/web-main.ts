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
import { DeviceConnection, type BrowserSocket } from './device-connection';
import { showMessagePage, startPlayer, type PlayerShell } from './dom-shell';
import { isScaleMode, type ScaleMode } from './scale';
import { startStaticHost } from './static-host';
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
function blockPageGestures(): void {
  const stop = (e: Event): void => {
    if (e.cancelable) e.preventDefault();
  };
  document.addEventListener('touchmove', stop, { passive: false });
  document.addEventListener('gesturestart', stop);
  document.addEventListener('dblclick', stop);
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
  startStaticHost(hostPort, config, {
    log: (level, message) => {
      if (level === 'error') console.error(message);
      else if (level === 'warn') console.warn(message);
      else console.info(message);
    },
  });
}

if (location.protocol === 'file:') {
  // 08 § 8.6: browsers block fetch() from file:// pages.
  showMessagePage(
    document.body,
    'Serve this prototype over HTTP',
    'Browsers do not let pages opened from a file load their data. Serve this folder with any web server (see README.txt), then open its address.',
  );
} else {
  const config = parseConfig(document.getElementById(CONFIG_ELEMENT_ID)?.textContent);
  blockPageGestures();
  if (config.mode === 'static') startStatic(document.body, config);
  else startDevice(document.body);
}
