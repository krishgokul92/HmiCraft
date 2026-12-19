/**
 * What a `model` node's glTF contains, for the Layers panel and the Inspector (07 § 7.14): the
 * loaded model's info from the player when it has it, else the names recorded in the asset's
 * import stats (02 § 2.12). Also the keys of material and part overrides (02 § 2.14.2).
 */
import type { GltfMaterialInfo, ModelInfo } from './player3d';

export interface GltfNodeRow {
  name: string;
  /** Depth below the model node (0 = a glTF root node). */
  depth: number;
}

/** glTF nodes in tree order with their depth; unknown parents and cycles are treated as roots. */
export function gltfRows(nodes: readonly { name: string; parent: string | null }[]): GltfNodeRow[] {
  const names = new Set(nodes.map((n) => n.name));
  const kids = new Map<string | null, string[]>();
  for (const n of nodes) {
    const parent =
      n.parent !== null && names.has(n.parent) && n.parent !== n.name ? n.parent : null;
    const list = kids.get(parent) ?? [];
    list.push(n.name);
    kids.set(parent, list);
  }
  const out: GltfNodeRow[] = [];
  const seen = new Set<string>();
  const visit = (name: string, depth: number) => {
    if (seen.has(name)) return;
    seen.add(name);
    out.push({ name, depth });
    for (const k of kids.get(name) ?? []) visit(k, depth + 1);
  };
  for (const r of kids.get(null) ?? []) visit(r, 0);
  // Nodes only reachable through a cycle.
  for (const n of nodes) visit(n.name, 0);
  return out;
}

/** The `stats` of a model asset's meta (02 § 2.12), tolerant of missing or malformed fields. */
export interface ModelStats {
  triangles: number | null;
  materials: string[];
  nodes: string[];
  clips: string[];
}

export function modelStatsOf(assetData: unknown): ModelStats | null {
  const stats = (assetData as { stats?: unknown } | null | undefined)?.stats;
  if (!stats || typeof stats !== 'object') return null;
  const s = stats as Record<string, unknown>;
  const names = (v: unknown) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  return {
    triangles: typeof s.triangles === 'number' ? s.triangles : null,
    materials: names(s.materials),
    nodes: names(s.nodes),
    clips: names(s.clips),
  };
}

export interface ModelContents {
  /** True when the values come from the loaded glTF (material values, hierarchy, durations). */
  loaded: boolean;
  materials: { name: string; gltf: GltfMaterialInfo | null }[];
  nodes: GltfNodeRow[];
  clips: { name: string; durationMs: number | null }[];
  triangles: number | null;
}

export function modelContents(
  info: ModelInfo | null,
  stats: ModelStats | null,
): ModelContents | null {
  if (info)
    return {
      loaded: true,
      materials: info.materials.map((m) => ({ name: m.name, gltf: m })),
      nodes: gltfRows(info.nodes),
      clips: info.clips.map((c) => ({ name: c.name, durationMs: c.durationMs })),
      triangles: info.triangles,
    };
  if (stats)
    return {
      loaded: false,
      materials: stats.materials.map((name) => ({ name, gltf: null })),
      nodes: stats.nodes.map((name) => ({ name, depth: 0 })),
      clips: stats.clips.map((name) => ({ name, durationMs: null })),
      triangles: stats.triangles,
    };
  return null;
}

export const MATERIAL_PARAMS = [
  'baseColor',
  'baseColorMap',
  'metallic',
  'roughness',
  'emissive',
  'emissiveIntensity',
  'opacity',
  'alphaMode',
] as const;
export type MaterialParam = (typeof MATERIAL_PARAMS)[number];

export function materialKey(material: string, param: MaterialParam): string {
  return `material.${material}.${param}`;
}

/** The P1 part transform overrides (02 § 2.14.2), relative to the glTF node's own transform. */
export const PART_TRANSFORMS = ['position', 'rotation', 'scale'] as const;

export function partKey(node: string, prop: 'visible' | 'position' | 'rotation' | 'scale'): string {
  return `part.${node}.${prop}`;
}

/**
 * The "no override" label of a material's `baseColorMap`: `(from glTF: <texture>)` when the
 * player's model info names the glTF's own base color texture (a `baseColorTexture` string; null
 * for none), else `(from glTF)`. The current `GltfMaterialInfo` does not report it.
 */
export function gltfTextureLabel(m: GltfMaterialInfo | null): string {
  const v = (m as unknown as Record<string, unknown> | null)?.baseColorTexture;
  if (typeof v === 'string' && v !== '') return `(from glTF: ${v})`;
  if (v === null) return '(from glTF: none)';
  return '(from glTF)';
}

/** The glTF value of a material param (the greyed value of an un-overridden field). */
export function gltfMaterialValue(m: GltfMaterialInfo | null, param: MaterialParam): unknown {
  if (!m) return undefined;
  switch (param) {
    case 'baseColorMap':
      return undefined;
    default:
      return m[param];
  }
}

/** Material and part names that overrides on a node refer to but the model lacks (02 § 2.14.2). */
export function danglingOverrides(
  props: Readonly<Record<string, unknown>> | undefined,
  contents: ModelContents,
): string[] {
  const materials = new Set(contents.materials.map((m) => m.name));
  const nodes = new Set(contents.nodes.map((n) => n.name));
  const out: string[] = [];
  for (const key of Object.keys(props ?? {})) {
    const dot = key.lastIndexOf('.');
    if (key.startsWith('material.') && dot > 9 && !materials.has(key.slice(9, dot))) out.push(key);
    if (key.startsWith('part.') && dot > 5 && !nodes.has(key.slice(5, dot))) out.push(key);
  }
  return out;
}
