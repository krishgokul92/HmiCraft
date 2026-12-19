/**
 * Reading what a glTF 2.0 model contains (02 § 2.12, 02 § 2.14.2) from its JSON: the material
 * values that `material.<name>.*` overrides start from, the node names that `part.<name>.*`
 * overrides address, and the extensions the model requires. Pure: no DOM, no three.js.
 */
import type { AlphaMode, GltfMaterialInfo } from '@hmicraft/runtime-core';

type Json = Record<string, unknown>;

function isRecord(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a; // 'JSON'

/** The glTF JSON of a `.glb` (or of a `.gltf` file), or null if the bytes are neither. */
export function gltfJson(bytes: ArrayBuffer): Json | null {
  try {
    const view = new DataView(bytes);
    if (bytes.byteLength >= 20 && view.getUint32(0, true) === GLB_MAGIC) {
      const length = view.getUint32(12, true);
      if (view.getUint32(16, true) !== CHUNK_JSON || 20 + length > bytes.byteLength) return null;
      const parsed: unknown = JSON.parse(
        new TextDecoder().decode(new Uint8Array(bytes, 20, length)),
      );
      return isRecord(parsed) ? parsed : null;
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function list(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function names(v: unknown): string[] {
  return list(v).filter((x): x is string => typeof x === 'string');
}

/** Extensions the model requires (`extensionsRequired`), in file order. */
export function requiredExtensions(json: Json): string[] {
  return names(json['extensionsRequired']);
}

/** One linear channel (0–1) → sRGB byte. */
function srgbByte(linear: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(linear) ? linear : 0));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

/** Linear RGB factors → `#RRGGBBFF` in sRGB (02 § 2.2 colors are sRGB). */
export function linearToHex(rgb: readonly number[]): string {
  const hex = (i: number): string =>
    srgbByte(rgb[i] ?? 0)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(0)}${hex(1)}${hex(2)}FF`.toUpperCase();
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function numbers(v: unknown, fallback: readonly number[]): number[] {
  const a = list(v);
  return fallback.map((d, i) => num(a[i], d));
}

/** Name of glTF item `i`: its own, else `fallback<i>` as the import lists it (02 § 2.12). */
function nameOf(item: unknown, i: number, fallback: string): string {
  return isRecord(item) && typeof item['name'] === 'string' && item['name'] !== ''
    ? item['name']
    : `${fallback}${i}`;
}

/** The materials of a glTF with their own values (glTF defaults where a factor is absent). */
export function gltfMaterials(json: Json): GltfMaterialInfo[] {
  return list(json['materials']).map((m, i) => {
    const mat = isRecord(m) ? m : {};
    const pbr = isRecord(mat['pbrMetallicRoughness']) ? mat['pbrMetallicRoughness'] : {};
    const base = numbers(pbr['baseColorFactor'], [1, 1, 1, 1]);
    const ext = isRecord(mat['extensions']) ? mat['extensions'] : {};
    const strength = isRecord(ext['KHR_materials_emissive_strength'])
      ? num(ext['KHR_materials_emissive_strength']['emissiveStrength'], 1)
      : 1;
    const mode = mat['alphaMode'];
    const alphaMode: AlphaMode = mode === 'BLEND' ? 'blend' : mode === 'MASK' ? 'mask' : 'opaque';
    return {
      name: nameOf(m, i, 'material_'),
      baseColor: linearToHex(base),
      metallic: num(pbr['metallicFactor'], 1),
      roughness: num(pbr['roughnessFactor'], 1),
      emissive: linearToHex(numbers(mat['emissiveFactor'], [0, 0, 0])),
      emissiveIntensity: strength,
      opacity: base[3] ?? 1,
      alphaMode,
    };
  });
}

/** The nodes of a glTF with their parents' names, in file order. */
export function gltfNodes(json: Json): { name: string; parent: string | null }[] {
  const nodes = list(json['nodes']);
  const parent = new Map<number, number>();
  nodes.forEach((n, i) => {
    if (!isRecord(n)) return;
    for (const c of list(n['children'])) if (typeof c === 'number') parent.set(c, i);
  });
  return nodes.map((n, i) => {
    const p = parent.get(i);
    return {
      name: nameOf(n, i, 'node_'),
      parent: p === undefined ? null : nameOf(nodes[p], p, 'node_'),
    };
  });
}

/** glTF animation names (three.js names unnamed ones `animation_<i>`). */
export function gltfAnimationNames(json: Json): string[] {
  return list(json['animations']).map((a, i) => nameOf(a, i, 'animation_'));
}
