/**
 * Reading asset files for import and re-link (07 § 7.11, 02 § 2.12): checks a file, converts it
 * where the format asks (a `.gltf` with external files is packed into one `.glb`) and computes
 * the meta stats. Sources are files picked in the file dialog (read through the platform) or
 * dropped from the OS (`File` objects), so the same code serves Import…, drops and re-link.
 */
import { joinPath } from '../platform/paths';
import type { PlatformFs } from '../platform/types';
import type { AssetMetaInit } from '../shell/model-commands';
import { importGltf } from '../project/gltf';
import { readEnvironment } from '../project/hdr';
import { csvMeta, readCsv } from '../project/csv';
import { imageSize } from '../project/image-size';
import { assetKindOfFile, kindInfo, type AssetKind } from './asset-info';

/** A file to import. */
export interface ImportSource {
  /** File name with extension, e.g. `car.gltf`. */
  name: string;
  read(): Promise<Uint8Array>;
  /** Reads a file next to this one by relative URI (a `.gltf`'s buffers and textures). */
  resolve?(relativePath: string): Promise<Uint8Array | null>;
}

/** A source read through the platform file system (files picked in the dialog). */
export function sourceFromPath(
  fs: { readBinary(path: string): Promise<Uint8Array> },
  path: string,
): ImportSource {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const dir = path.slice(0, cut);
  const name = path.slice(cut + 1);
  return {
    name,
    read: () => fs.readBinary(path),
    resolve: (rel) => fs.readBinary(`${dir}/${rel}`).catch(() => null),
  };
}

/** The bytes of a dropped `File`. */
async function fileBytes(file: Blob): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer());
  // jsdom's Blob predates arrayBuffer().
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error ?? new Error('Could not read the file'));
    r.readAsArrayBuffer(file);
  });
}

/**
 * Sources for files dropped from the OS. A dropped `.gltf` finds its buffers and textures among
 * the files dropped with it, by file name (folders are not part of a drop).
 */
export function sourcesFromFiles(files: readonly File[]): ImportSource[] {
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
  return files.map((f) => ({
    name: f.name,
    read: () => fileBytes(f),
    resolve: async (rel) => {
      const base = rel.slice(rel.lastIndexOf('/') + 1).toLowerCase();
      const other = byName.get(base);
      return other ? fileBytes(other) : null;
    },
  }));
}

/** What to write for one imported file. */
export interface PreparedAsset {
  kind: AssetKind;
  /** File name to store (a packed `.gltf` becomes `.glb`). */
  fileName: string;
  bytes: Uint8Array;
  /** Meta fields computed from the file: stats, and a font's family guess. */
  meta: AssetMetaInit;
  /** Non-fatal findings to show the user. */
  warnings: string[];
}

/** Files the dropped set only needs as parts of a `.gltf` (buffers), not as assets. */
export function isCompanionFile(name: string): boolean {
  return /\.bin$/i.test(name);
}

/** The font family guessed from a file name (`Inter-Variable.ttf` → `Inter`); editable later. */
export function guessFontFamily(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').split(/[-_ ]/)[0] || fileName;
}

/**
 * Reads and checks one file of a known kind. Throws (with a message for the user) when the file
 * cannot be used: an unreadable glTF or environment map, a CSV over 50 MB.
 */
export async function prepareAsset(kind: AssetKind, source: ImportSource): Promise<PreparedAsset> {
  const bytes = await source.read();
  switch (kind) {
    case 'image': {
      const size = imageSize(bytes);
      return {
        kind,
        fileName: source.name,
        bytes,
        meta: { kind: 'image', stats: size },
        warnings: size === null ? ['its pixel size could not be read'] : [],
      };
    }
    case 'font':
      return {
        kind,
        fileName: source.name,
        bytes,
        meta: { kind: 'font', family: guessFontFamily(source.name) },
        warnings: [],
      };
    case 'model': {
      const r = await importGltf(bytes, source.resolve ? { resolve: source.resolve } : {});
      return {
        kind,
        fileName: source.name.replace(/\.gltf$/i, '.glb'),
        bytes: r.glb,
        meta: { kind: 'model', stats: r.stats },
        warnings: r.warnings,
      };
    }
    case 'environment': {
      const env = readEnvironment(bytes);
      return {
        kind,
        fileName: source.name,
        bytes,
        meta: { kind: 'environment', ...env.meta },
        warnings: env.warnings,
      };
    }
    case 'data': {
      const csv = readCsv(bytes);
      if (!csv.ok) throw new Error(csv.error);
      return {
        kind,
        fileName: source.name,
        bytes,
        meta: csvMeta(csv.table, csv.stats),
        warnings: csv.warnings,
      };
    }
  }
}

/** The meta fields to refresh after a file changed or was re-linked: stats (04 § 4.3.3). */
export function refreshedFields(meta: AssetMetaInit): Record<string, unknown> {
  switch (meta.kind) {
    case 'image':
    case 'model':
    case 'environment':
      return { stats: meta.stats ?? undefined };
    case 'data':
      return { columns: meta.columns, stats: meta.stats ?? undefined };
    case 'font':
      return {};
  }
}

/** A free `<folder>/<name>` among taken file paths (`logo.png` → `logo-2.png`). */
export function freeAssetPath(
  folder: string,
  name: string,
  taken: (rel: string) => boolean,
): string {
  let rel = `${folder}/${name}`;
  for (let i = 2; taken(rel); i++) rel = `${folder}/${name.replace(/(\.[^.]+)?$/, `-${i}$1`)}`;
  return rel;
}

/**
 * `freeAssetPath` for a file with these bytes, which is written at once. So a file on disk counts
 * too: one that the user put there by hand, or that Undo needs, because its asset was deleted or
 * went to another file. Only a file with the very same bytes is used as it is.
 */
export async function freeAssetFile(
  fs: PlatformFs,
  root: string,
  folder: string,
  name: string,
  bytes: Uint8Array,
  taken: (rel: string) => boolean,
): Promise<string> {
  // No such folder yet: no files either.
  const entries = await fs.list(joinPath(root, folder), { recursive: false }).catch(() => []);
  const there = new Set(entries.map((e) => `${folder}/${e.name}`.toLowerCase()));
  const same = async (rel: string): Promise<boolean> => {
    try {
      const old = await fs.readBinary(joinPath(root, rel));
      return old.length === bytes.length && old.every((b, i) => b === bytes[i]);
    } catch {
      return false;
    }
  };
  const used = new Set<string>();
  for (;;) {
    const rel = freeAssetPath(folder, name, (r) => used.has(r) || taken(r));
    if (!there.has(rel.toLowerCase()) || (await same(rel))) return rel;
    used.add(rel);
  }
}

/** The folder imported files of a kind go to. */
export function folderOf(kind: AssetKind): string {
  return kindInfo(kind)!.folder;
}

export { assetKindOfFile };
