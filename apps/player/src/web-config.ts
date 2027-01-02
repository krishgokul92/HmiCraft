/**
 * Configuration of the player web page (`index.html`), which runs in two modes:
 *
 * - **device** (on-device preview, 08 § 8.4): served by the editor's preview server; connects to
 *   `/ws` and loads the bundle, assets and the engine's files over HTTP. Every request carries the access
 *   token from the page URL (`?t=…`).
 * - **static** (web export, 08 § 8.6): served by any static web server; loads `bundle.json`
 *   with the options chosen in the export dialog, without a connection to the editor.
 *
 * The page reads its mode from `<script id="hmicraft-config" type="application/json">`; the
 * export writes its options there. Without a valid config the page runs in device mode.
 */
import type { DeviceProfile } from '@hmicraft/schema';

import type { DemoList } from './demo-panel';
import { isScaleMode, type ScaleMode } from './scale';

export const CONFIG_ELEMENT_ID = 'hmicraft-config';

/** Where the page's own files live, relative to `index.html` (`player/…`). */
export const PLAYER_DIR = 'player/';
export interface DeviceConfig {
  mode: 'device';
}

export interface StaticConfig {
  mode: 'static';
  /** Bundle file, relative to the page. */
  bundleUrl: string;
  deviceProfile: DeviceProfile;
  /** Null: the project's start screen. */
  startScreen: string | null;
  theme: string;
  locale: string;
  seed: number;
  /** Show the "Prototype" badge (08 § 8.6, on by default). */
  badge: boolean;
  /** Whether the bundle's data feeds are kept (08 § 8.6, off by default). Informational. */
  dataFeeds: boolean;
  /** Initial scale mode of the page menu. Default `fit`. */
  scale?: ScaleMode;
  /** The panel of a client demo (07 § 7.25). It needs a `startScreen`. */
  demo?: DemoList;
}

export type WebConfig = DeviceConfig | StaticConfig;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isDevice(v: unknown): v is DeviceProfile {
  return (
    isRecord(v) &&
    typeof v['width'] === 'number' &&
    v['width'] > 0 &&
    typeof v['height'] === 'number' &&
    v['height'] > 0
  );
}

const isDemo = (v: unknown): v is DemoList =>
  isRecord(v) &&
  typeof v['title'] === 'string' &&
  Array.isArray(v['groups']) &&
  v['groups'].every(
    (g) =>
      isRecord(g) &&
      typeof g['name'] === 'string' &&
      Array.isArray(g['controls']) &&
      g['controls'].every((c) => isRecord(c) && typeof c['kind'] === 'string'),
  );

/** Parses the page config; anything invalid means device mode. */
export function parseConfig(text: string | null | undefined): WebConfig {
  if (!text) return { mode: 'device' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { mode: 'device' };
  }
  if (!isRecord(raw) || raw['mode'] !== 'static' || !isDevice(raw['deviceProfile'])) {
    return { mode: 'device' };
  }
  const str = (k: string, fallback: string): string =>
    typeof raw[k] === 'string' ? raw[k] : fallback;
  const config: StaticConfig = {
    mode: 'static',
    bundleUrl: str('bundleUrl', 'bundle.json'),
    deviceProfile: raw['deviceProfile'],
    startScreen: typeof raw['startScreen'] === 'string' ? raw['startScreen'] : null,
    theme: str('theme', 'day'),
    locale: str('locale', 'en-US'),
    seed: typeof raw['seed'] === 'number' && Number.isFinite(raw['seed']) ? raw['seed'] : 0,
    badge: raw['badge'] !== false,
    dataFeeds: raw['dataFeeds'] === true,
  };
  if (isScaleMode(raw['scale'])) config.scale = raw['scale'];
  if (isDemo(raw['demo'])) config.demo = raw['demo'];
  return config;
}

/** Serializes a config for `index.html`: deterministic, and safe inside a `<script>` element. */
export function serializeConfig(config: WebConfig): string {
  return JSON.stringify(config).replace(/</g, '\\u003c');
}

/**
 * Replaces the config in a page built from the player's `index.html` (and its `<title>`, when
 * given). Throws if the page has no config element.
 */
export function withConfig(html: string, config: WebConfig, title?: string): string {
  const re = new RegExp(
    `(<script id="${CONFIG_ELEMENT_ID}" type="application/json">)[\\s\\S]*?(</script>)`,
  );
  if (!re.test(html)) throw new Error('The player page has no config element');
  let out = html.replace(
    re,
    (_m, open: string, close: string) => open + serializeConfig(config) + close,
  );
  if (title !== undefined)
    out = out.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(title)}</title>`);
  return out;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The access token of a device page URL (`?t=…`), or null. */
export function tokenFrom(search: string): string | null {
  const t = new URLSearchParams(search).get('t');
  return t !== null && t !== '' ? t : null;
}

/** Adds the access token to a URL (relative or absolute) as `t=…`; unchanged without a token. */
export function withToken(url: string, token: string | null): string {
  if (token === null) return url;
  const hash = url.indexOf('#');
  const base = hash < 0 ? url : url.slice(0, hash);
  const frag = hash < 0 ? '' : url.slice(hash);
  return `${base}${base.includes('?') ? '&' : '?'}t=${encodeURIComponent(token)}${frag}`;
}

/** The preview server's WebSocket URL for a page at `location`. */
export function socketUrl(
  location: { protocol: string; host: string; pathname: string },
  token: string | null,
): string {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const dir = location.pathname.slice(0, location.pathname.lastIndexOf('/') + 1);
  return withToken(`${scheme}//${location.host}${dir}ws`, token);
}

/**
 * Absolute URLs of the engine's files that the page's build put next to it (`player/…`), with
 * the access token in device mode. `files` are their URLs relative to the page.
 */
export function engineFiles(
  pageUrl: string,
  token: string | null,
  files: { wasm: string; font: string; logic: string },
): { wasm: string; font: string; logic: string } {
  const at = (url: string): string => withToken(new URL(url, pageUrl).href, token);
  return { wasm: at(files.wasm), font: at(files.font), logic: at(files.logic) };
}
