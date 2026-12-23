/** Document file patterns (02 § 2.1), ignored folders (04 § 4.1) and document ids. */
import { isJsonObject } from './json';
import type { DocId, DocKind, JsonObject } from './types';

/** Folders that never hold documents (04 § 4.1): editor-local state, VCS and packages. */
const IGNORED_SEGMENTS = new Set(['.hmicraft', '.git', 'node_modules']);

/** Normalizes a relative path: forward slashes, no leading `./` or `/`. */
export function normalizeRelPath(relPath: string): string {
  let p = relPath.replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  while (p.startsWith('/')) p = p.slice(1);
  return p;
}

/** True if the path lies in `.hmicraft/`, `.git/` or `node_modules/` (at any depth). */
export function isIgnoredPath(relPath: string): boolean {
  return normalizeRelPath(relPath)
    .split('/')
    .some((segment) => IGNORED_SEGMENTS.has(segment));
}

/** `<folder>/**\/<name><suffix>` with a non-empty name. */
function inFolderWithSuffix(path: string, folder: string, suffix: string): boolean {
  if (!path.startsWith(`${folder}/`) || !path.endsWith(suffix)) return false;
  const base = path.slice(path.lastIndexOf('/') + 1);
  return base.length > suffix.length;
}

/**
 * Kind of the document stored at a project-relative path (02 § 2.1), or null if the path holds
 * no document (other files are ignored, 04 § 4.1).
 */
export function classifyDocument(relPath: string): DocKind | null {
  const p = normalizeRelPath(relPath);
  if (isIgnoredPath(p)) return null;
  if (p === 'project.hmc.json') return 'project';
  if (p === 'themes/tokens.json') return 'tokens';
  if (inFolderWithSuffix(p, 'screens', '.screen.json')) return 'screen';
  if (inFolderWithSuffix(p, 'components', '.component.json')) return 'component';
  if (inFolderWithSuffix(p, 'scenes', '.scene3d.json')) return 'scene3d';
  if (inFolderWithSuffix(p, 'data', '.data.json')) return 'data';
  if (inFolderWithSuffix(p, 'assets', '.meta.json')) return 'asset';
  if (localeOfStringsPath(p) !== undefined) return 'strings';
  return null;
}

/** Locale of `locales/<locale>.strings.json`, or undefined. */
export function localeOfStringsPath(relPath: string): string | undefined {
  const m = /^locales\/([^/]+)\.strings\.json$/.exec(normalizeRelPath(relPath));
  return m?.[1];
}

/** Path of the asset file described by an asset meta document (`<file>.meta.json`). */
export function assetFilePath(metaPath: string): string {
  return metaPath.endsWith('.meta.json') ? metaPath.slice(0, -'.meta.json'.length) : metaPath;
}

/**
 * Project-unique id of a document: its `id` field; `tokens` for the tokens document;
 * `strings:<locale>` for strings documents (locale from the `locale` field, else from the file
 * name). Undefined if the document has no usable id.
 */
export function docIdOf(kind: DocKind, data: JsonObject, relPath?: string): DocId | undefined {
  if (kind === 'tokens') return 'tokens';
  if (kind === 'strings') {
    const locale = data['locale'];
    if (typeof locale === 'string' && locale !== '') return `strings:${locale}`;
    const fromPath = relPath === undefined ? undefined : localeOfStringsPath(relPath);
    return fromPath === undefined ? undefined : `strings:${fromPath}`;
  }
  const id = isJsonObject(data) ? data['id'] : undefined;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

/** File suffix of a document kind's pattern, e.g. `.screen.json`. */
export const KIND_SUFFIX: Readonly<Record<DocKind, string>> = {
  project: '.hmc.json',
  screen: '.screen.json',
  component: '.component.json',
  scene3d: '.scene3d.json',
  tokens: '.json',
  strings: '.strings.json',
  data: '.data.json',
  asset: '.meta.json',
};

/** Top folder of a document kind (empty for the project file). */
export const KIND_FOLDER: Readonly<Record<DocKind, string>> = {
  project: '',
  screen: 'screens',
  component: 'components',
  scene3d: 'scenes',
  tokens: 'themes',
  strings: 'locales',
  data: 'data',
  asset: 'assets',
};

/**
 * Whether Windows takes a file of this name for a device, whatever comes after the first dot:
 * up to Windows 10 no file can be called `aux.screen.json`.
 */
export function isDeviceName(stem: string): boolean {
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem);
}

/** kebab-case file name stem for a document name (04 § 4.1: file names come from names). */
export function kebabCase(name: string): string {
  const out = name
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  if (out === '') return 'untitled';
  return isDeviceName(out) ? `${out}-1` : out;
}
