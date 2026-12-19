/**
 * Move, resize and rotate math for canvas handles (07 § 7.3 "Transform").
 *
 * A node's local matrix follows runtime-core: translate to the layout position, then rotate and
 * scale about the pivot (normalized 0–1 within the box):
 *   M = T(x, y) · T(px·w, py·h) · R(rotation) · S(scaleX, scaleY) · T(−px·w, −py·h)
 */
import {
  apply,
  invert,
  multiply,
  rotation,
  scaling,
  translation,
  type Mat,
  type Vec2,
} from './geometry';

export interface BoxParams {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
  pivotX: number;
  pivotY: number;
}

export type Handle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Direction of a handle: -1 = left/top edge, 1 = right/bottom edge, 0 = not on that axis. */
export function handleDir(h: Handle): Vec2 {
  const x = h.includes('w') ? -1 : h.includes('e') ? 1 : 0;
  const y = h.includes('n') ? -1 : h.includes('s') ? 1 : 0;
  return [x, y];
}

/** Position of a handle in the node's box space. */
export function handlePoint(h: Handle, width: number, height: number): Vec2 {
  const [dx, dy] = handleDir(h);
  return [((dx + 1) / 2) * width, ((dy + 1) / 2) * height];
}

/** The part of the local matrix that does not depend on x/y. */
function shape(
  b: Pick<BoxParams, 'width' | 'height' | 'rotation' | 'scaleX' | 'scaleY' | 'pivotX' | 'pivotY'>,
): Mat {
  const px = b.pivotX * b.width;
  const py = b.pivotY * b.height;
  return multiply(
    translation(px, py),
    multiply(rotation(b.rotation), multiply(scaling(b.scaleX, b.scaleY), translation(-px, -py))),
  );
}

/** Local matrix: node box space → parent box space. */
export function nodeMatrix(b: BoxParams): Mat {
  return multiply(translation(b.x, b.y), shape(b));
}

export interface ResizeOptions {
  /** Shift: keep the aspect ratio. */
  keepAspect: boolean;
  /** Alt: resize symmetrically around the center. */
  fromCenter: boolean;
  /** Smallest allowed width and height. */
  minSize?: number;
}

/**
 * New box after dragging `handle` to `pointer` (in parent space). Rotation, scale and pivot are
 * kept; x/y are adjusted so the opposite edge (or the center) stays where it was on screen.
 */
export function resizeBox(
  start: BoxParams,
  handle: Handle,
  pointer: Vec2,
  opts: ResizeOptions,
): BoxParams {
  const min = opts.minSize ?? 1;
  const inv = invert(nodeMatrix(start));
  if (inv === null) return start;
  const p = apply(inv, pointer);
  const [hx, hy] = handleDir(handle);
  const w = start.width;
  const h = start.height;

  // Extent along each axis that the handle moves.
  const extent = (dir: number, pos: number, size: number): number => {
    if (dir === 0) return size;
    if (opts.fromCenter) return Math.max(min, 2 * Math.abs(pos - size / 2));
    return Math.max(min, dir > 0 ? pos : size - pos);
  };
  let nw = extent(hx, p[0], w);
  let nh = extent(hy, p[1], h);

  if (opts.keepAspect && w > 0 && h > 0) {
    const ratio = w / h;
    if (hx !== 0 && hy !== 0) {
      // Corner: follow the axis that moved proportionally more.
      if (nw / w >= nh / h) nh = Math.max(min, nw / ratio);
      else nw = Math.max(min, nh * ratio);
    } else if (hx !== 0) {
      nh = Math.max(min, nw / ratio);
    } else {
      nw = Math.max(min, nh * ratio);
    }
  }

  // New box's top-left corner, in the old box space.
  const left = (dir: number, size: number, newSize: number): number => {
    if (opts.fromCenter || dir === 0) return (size - newSize) / 2;
    return dir > 0 ? 0 : size - newSize;
  };
  // An edge handle with keepAspect also grows the other axis around its center.
  const lx = hx === 0 && !opts.keepAspect ? 0 : left(hx, w, nw);
  const ly = hy === 0 && !opts.keepAspect ? 0 : left(hy, h, nh);

  const target = apply(nodeMatrix(start), [lx, ly]);
  const next = { ...start, width: nw, height: nh };
  const origin = apply(shape(next), [0, 0]);
  return { ...next, x: target[0] - origin[0], y: target[1] - origin[1] };
}

/** Pivot position in parent space. */
export function pivotPoint(b: BoxParams): Vec2 {
  return apply(nodeMatrix(b), [b.pivotX * b.width, b.pivotY * b.height]);
}

/**
 * Rotation after dragging the rotation handle from `from` to `to` (parent space), around the
 * pivot. With `snap`, the result snaps to 15° steps.
 */
export function rotateBox(start: BoxParams, from: Vec2, to: Vec2, snap: boolean): number {
  const c = pivotPoint(start);
  const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const a1 = Math.atan2(to[1] - c[1], to[0] - c[0]);
  let deg = start.rotation + ((a1 - a0) * 180) / Math.PI;
  if (snap) deg = Math.round(deg / 15) * 15;
  deg = ((deg % 360) + 360) % 360;
  if (deg > 180) deg -= 360;
  return Math.round(deg * 100) / 100;
}

/**
 * Converts a change of the layout position or size (x′, w′) into a change of the authored value
 * for a given constraint (05 § 5.4.1). `scale` divides by Wa/Wr; every other mode is 1:1.
 */
export function authoredDelta(
  delta: number,
  constraint: string,
  actualSize: number,
  referenceSize: number,
): number {
  if (constraint === 'scale' && actualSize > 0 && referenceSize > 0)
    return (delta * referenceSize) / actualSize;
  return delta;
}

/**
 * Moves the pivot without moving the node on screen (07 § 7.3 "pivot drag"): returns the x/y
 * that keep the local matrix unchanged when the pivot becomes (pivotX, pivotY).
 */
export function repivot(b: BoxParams, pivotX: number, pivotY: number): { x: number; y: number } {
  const before = nodeMatrix(b);
  const after = nodeMatrix({ ...b, pivotX, pivotY, x: 0, y: 0 });
  return { x: before[4] - after[4], y: before[5] - after[5] };
}
