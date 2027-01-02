/**
 * Web export (08 § 8.6): **File → Export prototype…** writes a folder that any static web
 * server can serve:
 *
 * ```
 * export/
 * ├─ index.html                 the player page with the exported options
 * ├─ player/                    the player (its shell, and the engine's WebAssembly and font)
 * ├─ bundle.json                the prototype's documents (04 § 4.8)
 * ├─ assets/<assetId>.<ext>     only the assets the prototype uses
 * ├─ THIRD_PARTY_NOTICES.txt
 * └─ README.txt                 how to serve and open it
 * ```
 *
 * The output is deterministic: the same project and options give byte-identical files (no
 * dates, sorted lists, content-hashed player file names). Editor metadata (`editor` fields:
 * guides, locked/hidden flags, colors) and unused assets are left out; with "Data feeds" off the
 * data documents lose their `feed` (02 § 2.13), so the prototype never connects to one. The notes of
 * a CAN catalog (its file's name, the comments in it) stay behind too.
 */
import { buildBundle, deliveredData, type Doc, type ProjectStore } from '@hmicraft/model';
import { PLAYER_DIR, withConfig, type DemoList, type StaticConfig } from '@hmicraft/player';
import type { DeviceProfile } from '@hmicraft/schema';

import type { PlayerWebFile } from '../preview/player-web';
import { sha256Bytes } from './sha256';

export interface ExportOptions {
  /** Screen the prototype starts at; null = the project's start screen. */
  startScreen: string | null;
  /** Device profile id. */
  deviceProfile: string;
  theme: string;
  locale: string;
  /** Keep the data documents' external feeds (08 § 8.5). Off by default. */
  dataFeeds: boolean;
  /** Show the "Prototype" badge. On by default. */
  badge: boolean;
}

export type ExportFile =
  | { path: string; kind: 'text'; text: string }
  | { path: string; kind: 'bytes'; bytes: Uint8Array }
  /** A project file copied as is (`from`: absolute path). */
  | { path: string; kind: 'copy'; from: string; size: number };

export interface ExportInput {
  store: ProjectStore;
  /** Absolute project folder (forward slashes). */
  projectRoot: string;
  options: ExportOptions;
  /** The player web page (`player-web/`). */
  playerWeb: readonly PlayerWebFile[];
  /** Reads a project file (absolute path), to hash used assets. */
  readFile(path: string): Promise<Uint8Array>;
  /** The panel of a client demo (07 § 7.25). */
  demo?: DemoList;
}

const HOST_FORMATS = new Set(['hmicraft.screen', 'hmicraft.component', 'hmicraft.scene3d']);
/** Keys of `EditorNodeMeta` and `EditorDocMeta` (common.schema.json). */
const EDITOR_KEYS = new Set(['locked', 'hidden', 'color', 'guides']);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isEditorMeta(v: unknown): boolean {
  return isRecord(v) && Object.keys(v).every((k) => EDITOR_KEYS.has(k));
}

/** A copy of a screen, component or scene document without its editor-only `editor` fields. */
export function stripEditorMeta(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripEditorMeta);
  if (!isRecord(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'editor' && isEditorMeta(v)) continue;
    out[k] = stripEditorMeta(v);
  }
  return out;
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (isRecord(value)) {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      collectStrings(v, out);
    }
  }
}

/**
 * The assets the prototype uses: those whose id appears in any string of the bundled documents
 * or the project document (properties, bindings, expressions, scene and data references), and
 * fonts whose family name does. Conservative: a mention anywhere keeps the asset.
 */
export function usedAssets(store: ProjectStore): Doc[] {
  const strings: string[] = [];
  for (const d of store.listDocs()) {
    if (d.kind !== 'asset') collectStrings(d.data, strings);
  }
  const text = strings.join('\n');
  return store.listDocs('asset').filter((a) => {
    if (text.includes(a.id)) return true;
    const family = a.data['family'];
    return (
      a.data['kind'] === 'font' &&
      typeof family === 'string' &&
      family !== '' &&
      text.includes(family)
    );
  });
}

/** The asset's file, relative to the project: `assets/models/car.glb`. */
export function assetFilePath(doc: Doc): string {
  return doc.path.replace(/\.meta\.json$/, '');
}

function extOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : 'bin';
}

/** Where an asset goes in the export: `assets/<assetId>.<ext>`. */
export function exportAssetPath(doc: Doc): string {
  return `assets/${doc.id}.${extOf(assetFilePath(doc))}`;
}

function projectDoc(store: ProjectStore): Doc | undefined {
  return store.listDocs('project')[0];
}

function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback;
}

/** The export dialog's defaults: start screen, active device, default theme and locale. */
export function defaultExportOptions(store: ProjectStore): ExportOptions {
  const p = projectDoc(store)?.data ?? {};
  const devices = Array.isArray(p['deviceProfiles'])
    ? (p['deviceProfiles'] as unknown as DeviceProfile[])
    : [];
  const active = str(p['activeDeviceProfile'], '');
  return {
    startScreen: null,
    deviceProfile: devices.some((d) => d.id === active) ? active : (devices[0]?.id ?? ''),
    theme: str(p['defaultTheme'], 'day'),
    locale: str(p['defaultLocale'], 'en-US'),
    dataFeeds: false,
    badge: true,
  };
}

/** The device profile `id` of the project, else its first, else a 1920 × 1080 one. */
export function deviceProfile(store: ProjectStore, id: string): DeviceProfile {
  const p = projectDoc(store)?.data ?? {};
  const devices = Array.isArray(p['deviceProfiles'])
    ? (p['deviceProfiles'] as unknown as DeviceProfile[])
    : [];
  return (
    devices.find((d) => d.id === id) ??
    devices[0] ?? {
      id: 'dev_default',
      name: 'Default 1920×1080',
      width: 1920,
      height: 1080,
      dpr: 1,
      class: 'desktop',
    }
  );
}

function docName(store: ProjectStore, id: string | null): string {
  if (id === null) return '';
  const name = store.getDoc(id)?.data['name'];
  return typeof name === 'string' ? `${name} (${id})` : id;
}

function readme(store: ProjectStore, options: ExportOptions, device: DeviceProfile): string {
  const project = projectDoc(store)?.data ?? {};
  const name = str(project['name'], 'Prototype');
  const start = options.startScreen ?? str(project['startScreen'], '');
  const title = `${name}: HmiCraft web export`;
  const lines = [
    title,
    '='.repeat(title.length),
    '',
    'This folder is a web export of an HmiCraft prototype. It is a prototype to look at and',
    'try out, not a production runtime.',
    '',
    'How to open it',
    '--------------',
    'Serve this folder over HTTP or HTTPS and open its address in a current browser with',
    'WebGL2 (Chrome or Edge 110+, Firefox 115+, Safari 17+). For example, in this folder run',
    '',
    '    npx serve .                     (needs Node.js)',
    '    python -m http.server 8080      (needs Python 3; then open http://localhost:8080/)',
    '',
    'or copy the folder to any static web host.',
    '',
    'Opening index.html straight from the disk (a file:// address) does not work: browsers',
    'block the requests the prototype makes to load bundle.json and its assets.',
    '',
    'In the prototype, the menu in the top-right corner switches to fullscreen and changes the',
    'scale (fit, fill, 1:1).',
    '',
    'Exported with',
    '-------------',
    `Start screen:     ${docName(store, start || null) || '(the project start screen)'}`,
    `Device profile:   ${device.name} (${device.width} x ${device.height})`,
    `Theme:            ${options.theme}`,
    `Locale:           ${options.locale}`,
    `Data feeds:       ${options.dataFeeds ? 'on' : 'off'}`,
    `Prototype badge:  ${options.badge ? 'on' : 'off'}`,
    '',
    'Contents',
    '--------',
    'index.html                the page',
    'player/                   the HmiCraft player (JavaScript and WebAssembly)',
    'bundle.json               the prototype: screens, components, scenes, tokens, strings, data',
    'assets/                   the fonts, images, models and environments it uses',
    'THIRD_PARTY_NOTICES.txt   licenses of the open-source software in player/',
    '',
  ];
  return lines.join('\n');
}

function sortFiles(files: ExportFile[]): ExportFile[] {
  return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Every file of the export, sorted by path. */
export async function buildWebExport(input: ExportInput): Promise<ExportFile[]> {
  const { store, options } = input;
  const used = usedAssets(store);
  const usedIds = new Set(used.map((a) => a.id));
  const hashes = new Map<string, { hash: string; size: number }>();
  for (const doc of used) {
    const bytes = await input.readFile(`${input.projectRoot}/${assetFilePath(doc)}`);
    hashes.set(doc.id, { hash: `sha256:${sha256Bytes(bytes)}`, size: bytes.byteLength });
  }
  const raw = buildBundle(store, {
    assetUrl: (doc) => exportAssetPath(doc),
    assetHash: (doc) => hashes.get(doc.id)?.hash ?? `sha256:${'0'.repeat(64)}`,
  }) as unknown as { project: Json; documents: Json[]; assets: { id: string }[] } & Record<
    string,
    Json
  >;
  const documents = raw.documents.map((d) => {
    if (!isRecord(d)) return d;
    if (HOST_FORMATS.has(String(d['format']))) return stripEditorMeta(d) as Json;
    if (d['format'] === 'hmicraft.data')
      return deliveredData(d as { [k: string]: Json }, { feed: options.dataFeeds }) as Json;
    return d;
  });
  const bundle = {
    ...raw,
    documents,
    assets: raw.assets.filter((a) => usedIds.has(a.id) && hashes.has(a.id)),
  };

  const device = deviceProfile(store, options.deviceProfile);
  const project = projectDoc(store)?.data ?? {};
  const settings = isRecord(project['settings']) ? project['settings'] : {};
  const config: StaticConfig = {
    mode: 'static',
    bundleUrl: 'bundle.json',
    deviceProfile: device,
    startScreen: options.startScreen,
    theme: options.theme,
    locale: options.locale,
    seed: typeof settings['randomSeed'] === 'number' ? settings['randomSeed'] : 0,
    badge: options.badge,
    dataFeeds: options.dataFeeds,
    ...(input.demo === undefined ? {} : { demo: input.demo }),
  };

  const files: ExportFile[] = [];
  const decoder = new TextDecoder();
  let hasIndex = false;
  for (const f of input.playerWeb) {
    if (f.path === 'index.html') {
      hasIndex = true;
      const html = withConfig(
        decoder.decode(f.bytes),
        config,
        str(project['name'], 'HmiCraft prototype'),
      );
      files.push({ path: 'index.html', kind: 'text', text: html });
    } else if (f.path === 'THIRD_PARTY_NOTICES.txt') {
      files.push({ path: f.path, kind: 'text', text: decoder.decode(f.bytes) });
    } else if (f.path.startsWith(PLAYER_DIR)) {
      files.push({ path: f.path, kind: 'bytes', bytes: f.bytes });
    }
    // manifest.json and anything else stay behind.
  }
  if (!hasIndex) throw new Error('The player page is missing from this editor build');
  files.push({ path: 'bundle.json', kind: 'text', text: `${JSON.stringify(bundle)}\n` });
  files.push({ path: 'README.txt', kind: 'text', text: readme(store, options, device) });
  for (const doc of used) {
    files.push({
      path: exportAssetPath(doc),
      kind: 'copy',
      from: `${input.projectRoot}/${assetFilePath(doc)}`,
      size: hashes.get(doc.id)?.size ?? 0,
    });
  }
  return sortFiles(files);
}

/** Size of a file of the export, in bytes. */
export function fileSize(f: ExportFile): number {
  if (f.kind === 'text') return new TextEncoder().encode(f.text).byteLength;
  if (f.kind === 'bytes') return f.bytes.byteLength;
  return f.size;
}
