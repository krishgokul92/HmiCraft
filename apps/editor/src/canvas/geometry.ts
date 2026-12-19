/** 2D geometry for the design canvas: points, rectangles, affine matrices and quads. */

export type Vec2 = readonly [number, number];

/** Affine matrix `[a, b, c, d, tx, ty]`: x' = a·x + c·y + tx, y' = b·x + d·y + ty (as in runtime-core). */
export type Mat = readonly [number, number, number, number, number, number];

/** Corners in order: top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Vec2, Vec2, Vec2, Vec2];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export function add(a: Vec2, b: Vec2): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}

export function sub(a: Vec2, b: Vec2): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}

export function scale(a: Vec2, s: number): Vec2 {
  return [a[0] * s, a[1] * s];
}

export function length(a: Vec2): number {
  return Math.hypot(a[0], a[1]);
}

/** m1 · m2 (apply m2 first, then m1). */
export function multiply(m1: Mat, m2: Mat): Mat {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function invert(m: Mat): Mat | null {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export function apply(m: Mat, p: Vec2): Vec2 {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/** Applies only the linear part (for vectors, e.g. drag deltas). */
export function applyLinear(m: Mat, v: Vec2): Vec2 {
  return [m[0] * v[0] + m[2] * v[1], m[1] * v[0] + m[3] * v[1]];
}

export function translation(x: number, y: number): Mat {
  return [1, 0, 0, 1, x, y];
}

/** Rotation by `deg` degrees (clockwise on screen, since y points down). */
export function rotation(deg: number): Mat {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return [cos, sin, -sin, cos, 0, 0];
}

export function scaling(sx: number, sy: number): Mat {
  return [sx, 0, 0, sy, 0, 0];
}

/**
 * Reconstructs the affine matrix that maps a node's box space (0..width, 0..height) to the
 * space of `quad` (e.g. root design px).
 */
export function matrixFromQuad(quad: Quad, width: number, height: number): Mat {
  const [tl, tr, , bl] = quad;
  const w = width === 0 ? 1 : width;
  const h = height === 0 ? 1 : height;
  return [
    (tr[0] - tl[0]) / w,
    (tr[1] - tl[1]) / w,
    (bl[0] - tl[0]) / h,
    (bl[1] - tl[1]) / h,
    tl[0],
    tl[1],
  ];
}

export function quadOfRect(m: Mat, r: Rect): Quad {
  return [
    apply(m, [r.x, r.y]),
    apply(m, [r.x + r.width, r.y]),
    apply(m, [r.x + r.width, r.y + r.height]),
    apply(m, [r.x, r.y + r.height]),
  ];
}

/** Axis-aligned bounds of points. */
export function bounds(points: readonly Vec2[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  if (minX === Infinity) return { x: 0, y: 0, width: 0, height: 0 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionRects(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  return bounds(
    rects.flatMap((r) => [[r.x, r.y] as Vec2, [r.x + r.width, r.y + r.height] as Vec2]),
  );
}

export function rectsIntersect(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  );
}

/** Normalizes a rectangle given by two corners. */
export function rectFromPoints(p: Vec2, q: Vec2): Rect {
  return {
    x: Math.min(p[0], q[0]),
    y: Math.min(p[1], q[1]),
    width: Math.abs(q[0] - p[0]),
    height: Math.abs(q[1] - p[1]),
  };
}

/** Angle of a vector in degrees, 0 = +x, clockwise positive (y down). */
export function angleDeg(v: Vec2): number {
  return (Math.atan2(v[1], v[0]) * 180) / Math.PI;
}

/** Wraps degrees to (-180, 180]. */
export function wrapDeg(deg: number): number {
  let d = deg % 360;
  if (d <= -180) d += 360;
  if (d > 180) d -= 360;
  return d;
}

/** Rounds to `digits` decimals, avoiding -0. */
export function round(x: number, digits = 2): number {
  const f = 10 ** digits;
  const r = Math.round(x * f) / f;
  return r === 0 ? 0 : r;
}
