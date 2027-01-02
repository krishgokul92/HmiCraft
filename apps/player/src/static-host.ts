/**
 * Web export (08 § 8.6): the player page without an editor. A small stand-in for the editor
 * runs in the page itself and talks to the player over an in-memory channel, so the exported
 * prototype goes through exactly the same session code (handshake, `init`, `ready`) as in-editor
 * Play and device preview; it only answers `hello` with `init` from the exported options and
 * sends nothing else.
 */
import {
  EditorEndpoint,
  type InitPayload,
  type PortLike,
  type ReadyPayload,
} from '@hmicraft/protocol';
import type { BundleDocument } from '@hmicraft/schema';

import type { StaticConfig } from './web-config';

/** The project and its files as bytes, for a page that holds them itself. */
export type StaticFiles = { bundle: BundleDocument } & Pick<InitPayload, 'assets' | 'engine'>;

export interface StaticHostOptions {
  /** Instead of `bundleUrl` and the files next to the page. */
  files?: StaticFiles;
  /** Receives the player's `log` entries (e.g. the browser console). */
  log?(level: 'info' | 'warn' | 'error', message: string): void;
}

export interface StaticHost {
  readonly endpoint: EditorEndpoint;
  /** Resolves when the prototype runs; rejects if it could not start. */
  readonly ready: Promise<ReadyPayload>;
  close(): void;
}

/** The `init` an exported page sends (08 § 8.3); the player loads `bundleUrl` itself. */
export function staticInit(config: StaticConfig, files?: StaticFiles): InitPayload {
  return {
    ...(files ?? { bundleUrl: config.bundleUrl }),
    deviceProfile: config.deviceProfile,
    startScreen: config.startScreen,
    locale: config.locale,
    theme: config.theme,
    seed: config.seed,
    options: {},
  };
}

/** Starts the stand-in editor on `port` (the other end goes to the player). */
export function startStaticHost(
  port: PortLike,
  config: StaticConfig,
  options: StaticHostOptions = {},
): StaticHost {
  const endpoint = new EditorEndpoint(port, {
    // There is no project here: the player never asks for documents (no patches are sent).
    getDoc: () => undefined,
    helloTimeoutMs: 0,
  });
  const log = options.log ?? (() => {});
  endpoint.on('log', (p) => log(p.level, p.message));
  endpoint.onError((e) => log('error', `${e.code}: ${e.message}`));
  const ready = endpoint.init(staticInit(config, options.files));
  // A failure shows on the page (the player's error page); avoid an unhandled rejection here.
  ready.catch(() => {});
  return { endpoint, ready, close: () => endpoint.close() };
}
