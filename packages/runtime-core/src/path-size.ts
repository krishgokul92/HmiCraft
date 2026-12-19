/**
 * Natural size of a `path` node (02 § 2.6.7), used when its width or height is `hug`: the
 * `viewBox` size, else the bounds of `d` (the geometry drawn, curve extrema included).
 */
import { parsePathData, pathBounds } from '@hmicraft/schema';

const cache = new Map<string, readonly [number, number]>();
const CACHE_MAX = 512;

/** A valid `viewBox` `[x, y, w, h]` with finite numbers and a positive size, else null. */
export function viewBoxOf(value: unknown): readonly [number, number, number, number] | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  if (!value.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const [x, y, w, h] = value as [number, number, number, number];
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

/** Natural `[width, height]` of a path: its `viewBox` size, else the bounds of `d`, else 0 × 0. */
export function pathNaturalSize(d: unknown, viewBox: unknown): readonly [number, number] {
  const vb = viewBoxOf(viewBox);
  if (vb !== null) return [vb[2], vb[3]];
  if (typeof d !== 'string' || d === '') return [0, 0];
  const hit = cache.get(d);
  if (hit !== undefined) return hit;
  const b = pathBounds(parsePathData(d).commands);
  const size: readonly [number, number] = b === null ? [0, 0] : [b.width, b.height];
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(d, size);
  return size;
}
