/**
 * Alignment bar math (07 § 7.3 "Alignment bar"): align, distribute and match size for a
 * multi-selection. Works on axis-aligned bounds in one coordinate space and returns per-node
 * deltas; callers convert them to each node's parent space.
 */
import type { Rect } from './geometry';

export type AlignMode = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';

export interface Box extends Rect {
  id: string;
}

/** Position deltas that align every box to the selection's bounds. */
export function alignDeltas(boxes: readonly Box[], mode: AlignMode): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (boxes.length < 2) return out;
  const left = Math.min(...boxes.map((b) => b.x));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  for (const b of boxes) {
    let dx = 0;
    let dy = 0;
    if (mode === 'left') dx = left - b.x;
    if (mode === 'right') dx = right - (b.x + b.width);
    if (mode === 'center') dx = (left + right) / 2 - (b.x + b.width / 2);
    if (mode === 'top') dy = top - b.y;
    if (mode === 'bottom') dy = bottom - (b.y + b.height);
    if (mode === 'middle') dy = (top + bottom) / 2 - (b.y + b.height / 2);
    if (dx !== 0 || dy !== 0) out.set(b.id, [dx, dy]);
  }
  return out;
}

/**
 * Distributes boxes so the gaps between them are equal along an axis; the first and last box
 * (by position) stay. Needs at least three boxes.
 */
export function distributeDeltas(
  boxes: readonly Box[],
  axis: 'x' | 'y',
): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  if (boxes.length < 3) return out;
  const pos = (b: Box) => (axis === 'x' ? b.x : b.y);
  const size = (b: Box) => (axis === 'x' ? b.width : b.height);
  const sorted = [...boxes].sort((a, b) => pos(a) - pos(b) || a.id.localeCompare(b.id));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const total = pos(last) + size(last) - pos(first);
  const used = sorted.reduce((s, b) => s + size(b), 0);
  const gap = (total - used) / (sorted.length - 1);
  let cursor = pos(first);
  for (const b of sorted) {
    const d = cursor - pos(b);
    if (Math.abs(d) > 1e-9) out.set(b.id, axis === 'x' ? [d, 0] : [0, d]);
    cursor += size(b) + gap;
  }
  return out;
}

/** Sizes that give every box the first box's width or height (the key object, like design tools). */
export function matchSizes(boxes: readonly Box[], axis: 'width' | 'height'): Map<string, number> {
  const out = new Map<string, number>();
  const key = boxes[0];
  if (!key) return out;
  for (const b of boxes.slice(1)) if (b[axis] !== key[axis]) out.set(b.id, key[axis]);
  return out;
}

/** Equal-spacing hint (07 § 7.3): siblings whose gaps on one axis equal the moving box's gap. */
export function equalSpacingHints(
  moving: Rect,
  siblings: readonly Rect[],
  tolerance: number,
): { axis: 'x' | 'y'; gap: number; spans: [number, number][] }[] {
  const hints: { axis: 'x' | 'y'; gap: number; spans: [number, number][] }[] = [];
  for (const axis of ['x', 'y'] as const) {
    const lo = (r: Rect) => (axis === 'x' ? r.x : r.y);
    const hi = (r: Rect) => (axis === 'x' ? r.x + r.width : r.y + r.height);
    const crossOverlap = (r: Rect) =>
      axis === 'x'
        ? r.y < moving.y + moving.height && moving.y < r.y + r.height
        : r.x < moving.x + moving.width && moving.x < r.x + r.width;
    const row = [...siblings.filter(crossOverlap), moving].sort((a, b) => lo(a) - lo(b));
    if (row.length < 3) continue;
    const gaps: [number, number, number][] = [];
    for (let i = 0; i + 1 < row.length; i++)
      gaps.push([hi(row[i]!), lo(row[i + 1]!), lo(row[i + 1]!) - hi(row[i]!)]);
    const i = row.indexOf(moving);
    const mine = [gaps[i - 1], gaps[i]].filter(
      (g): g is [number, number, number] => g !== undefined && g[2] > 0,
    );
    for (const g of mine) {
      const equal = gaps.filter((o) => o[2] > 0 && Math.abs(o[2] - g[2]) <= tolerance);
      if (equal.length >= 2) {
        hints.push({ axis, gap: g[2], spans: equal.map((o) => [o[0], o[1]]) });
        break;
      }
    }
  }
  return hints;
}
