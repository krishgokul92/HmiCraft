/**
 * What the Assets panel (07 § 7.11) shows about an asset meta (02 § 2.12): kinds and their file
 * types, labels, a one-line summary, and the size readout (file size and estimated GPU memory,
 * by the texture budget rules of 07 § 7.9).
 */
import type { Doc } from '@hmicraft/model';

import { textureBytes } from '../shell/model-commands';

export type AssetKind = 'image' | 'font' | 'model' | 'environment' | 'data';

export interface AssetKindInfo {
  kind: AssetKind;
  /** Plural label for the filter. */
  label: string;
  /** Where imported files of this kind go (04 § 4.2). */
  folder: string;
  extensions: readonly string[];
  /** Thumbnail glyph for kinds without a picture. */
  glyph: string;
}

export const ASSET_KINDS: readonly AssetKindInfo[] = [
  {
    kind: 'image',
    label: 'Images',
    folder: 'assets/images',
    extensions: ['png', 'jpg', 'jpeg', 'webp', 'svg'],
    glyph: '🖼',
  },
  {
    kind: 'font',
    label: 'Fonts',
    folder: 'assets/fonts',
    extensions: ['ttf', 'otf', 'woff2'],
    glyph: 'Aa',
  },
  {
    kind: 'model',
    label: 'Models',
    folder: 'assets/models',
    extensions: ['glb', 'gltf'],
    glyph: '⬢',
  },
  {
    kind: 'environment',
    label: 'Environments',
    folder: 'assets/environments',
    extensions: ['hdr', 'ktx2', 'exr'],
    glyph: '◐',
  },
  { kind: 'data', label: 'Data', folder: 'assets/data', extensions: ['csv'], glyph: '▦' },
];

export function kindInfo(kind: string): AssetKindInfo | undefined {
  return ASSET_KINDS.find((k) => k.kind === kind);
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

/** The asset kind of a file by its extension, or null if it cannot be imported. */
export function assetKindOfFile(name: string): AssetKind | null {
  const ext = extensionOf(name);
  return ASSET_KINDS.find((k) => k.extensions.includes(ext))?.kind ?? null;
}

/** Every importable extension, for file dialogs. */
export const IMPORT_EXTENSIONS = ASSET_KINDS.flatMap((k) => k.extensions);

/** Project-relative path of an asset's file (its meta path without `.meta.json`). */
export function assetFile(doc: Doc): string {
  return doc.path.replace(/\.meta\.json$/, '');
}

/** The asset's file name, e.g. `car.glb`. */
export function assetFileName(doc: Doc): string {
  const file = assetFile(doc);
  return file.slice(file.lastIndexOf('/') + 1);
}

/** The label lists use: the path under `assets/`. */
export function assetLabel(doc: Doc): string {
  return assetFile(doc).replace(/^assets\//, '');
}

export function assetKind(doc: Doc): AssetKind | null {
  const k = doc.data.kind;
  return typeof k === 'string' && kindInfo(k) ? (k as AssetKind) : null;
}

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [];

function statsOf(doc: Doc): Record<string, unknown> {
  const s = doc.data.stats;
  return typeof s === 'object' && s !== null && !Array.isArray(s)
    ? (s as Record<string, unknown>)
    : {};
}

/** A short description: pixel size, triangles, font family, rows and columns. */
export function assetSummary(doc: Doc): string {
  const stats = statsOf(doc);
  switch (doc.data.kind) {
    case 'image': {
      const w = num(stats.width);
      const h = num(stats.height);
      return w !== undefined && h !== undefined ? `${w} × ${h}` : 'size unknown';
    }
    case 'font': {
      const family = typeof doc.data.family === 'string' ? doc.data.family : '?';
      const w = doc.data.weight;
      const weight = Array.isArray(w) ? `${String(w[0])}–${String(w[1])}` : String(w ?? 400);
      return `${family} ${weight}${doc.data.style === 'italic' ? ' italic' : ''}`;
    }
    case 'model': {
      const t = num(stats.triangles);
      return t === undefined ? 'no stats' : `${t.toLocaleString('en-US')} triangles`;
    }
    case 'environment': {
      const w = num(stats.width);
      const h = num(stats.height);
      const faces = num(stats.faces) === 6 ? ' cube' : '';
      return w !== undefined && h !== undefined ? `${w} × ${h}${faces}` : 'size unknown';
    }
    case 'data': {
      const rows = num(stats.rows);
      const cols = strings(doc.data.columns).length;
      return `${cols} column${cols === 1 ? '' : 's'}${rows === undefined ? '' : ` · ${rows} rows`}`;
    }
    default:
      return '';
  }
}

/** Estimated GPU memory in bytes (07 § 7.9 counting: RGBA8, mipmaps, faces). */
export function gpuBytes(doc: Doc): number {
  return textureBytes(doc.data);
}

/** `1.5 MB`, `640 KB`, `12 B` (binary units, like the texture budget). */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  if (n < 1024 * 1024 * 1024)
    return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 2 : 1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** Assets of a kind (or all) whose file path or summary contains `search`, sorted by label. */
export function filterAssets(docs: readonly Doc[], kind: AssetKind | 'all', search: string): Doc[] {
  const q = search.trim().toLowerCase();
  return docs
    .filter((d) => d.kind === 'asset')
    .filter((d) => kind === 'all' || d.data.kind === kind)
    .filter(
      (d) =>
        q === '' ||
        assetLabel(d).toLowerCase().includes(q) ||
        assetSummary(d).toLowerCase().includes(q) ||
        String(d.data.family ?? '')
          .toLowerCase()
          .includes(q),
    )
    .sort((a, b) => (assetLabel(a) < assetLabel(b) ? -1 : 1));
}

/** Totals for the panel footer: file bytes (where known) and GPU bytes. */
export function totals(
  docs: readonly Doc[],
  fileSizes: Readonly<Record<string, number>>,
): { files: number; gpu: number } {
  let files = 0;
  let gpu = 0;
  for (const d of docs) {
    files += fileSizes[d.id] ?? 0;
    gpu += gpuBytes(d);
  }
  return { files, gpu };
}

/** The model's names from its meta stats (02 § 2.12), for the asset inspector. */
export function modelStats(doc: Doc): {
  triangles: number | undefined;
  materials: string[];
  nodes: string[];
  clips: string[];
  textureMB: number | undefined;
  maxTextureSize: number | undefined;
  bounds: { min: number[]; max: number[] } | undefined;
} {
  const s = statsOf(doc);
  const b = s.bounds as { min?: unknown; max?: unknown } | undefined;
  const vec = (v: unknown) =>
    Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number')
      ? (v as number[])
      : undefined;
  const min = vec(b?.min);
  const max = vec(b?.max);
  return {
    triangles: num(s.triangles),
    materials: strings(s.materials),
    nodes: strings(s.nodes),
    clips: strings(s.clips),
    textureMB: num(s.textureMB),
    maxTextureSize: num(s.maxTextureSize),
    bounds: min && max ? { min, max } : undefined,
  };
}
