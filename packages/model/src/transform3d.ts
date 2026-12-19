/**
 * 3D node transforms (02 § 2.14.2): `position`, `rotation` (Euler degrees, XYZ order, as three.js
 * `Euler` 'XYZ': R = Rx·Ry·Rz) and `scale`. Used to keep a node where it is when its parent
 * changes (moving a node to another parent, ungrouping a `group3d`).
 *
 * **Reparenting rule.** A node keeps its world transform when its parent space changes: its
 * local transform becomes `delta · local`, where `delta` maps the old parent space to the new
 * one, and a camera's literal `target` (a point in the parent space) moves with it. Only literal
 * transforms can be composed: when a transform prop of the node (`position`, `rotation`,
 * `scale`, or a camera's `target`) or of a parent whose space changes is a binding or a token,
 * the node keeps its props as they are, i.e. it keeps its local transform and moves with its new
 * parent. State overrides and animation keys of the transform props are not rewritten. With a
 * non-uniform parent scale and a rotated child the result needs shear, which a TRS transform
 * cannot hold; it is approximated as three.js `Object3D.attach` does (scale = column lengths).
 */
import { isJsonObject } from './json';
import { roundNumber } from './serialize';
import type { JsonObject, JsonValue } from './types';

export type Vec3 = [number, number, number];

export interface Transform3d {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export const IDENTITY_TRANSFORM: Readonly<Transform3d> = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
};

const DEG = Math.PI / 180;

function vec3(v: JsonValue | undefined, fallback: Vec3): Vec3 {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number')
    ? (v as Vec3)
    : fallback;
}

/** True if a transform prop holds a literal vec3 (not a token or binding). */
export function isLiteralVec3(v: JsonValue | undefined): boolean {
  return Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number');
}

/** The literal transform of a node's props; tokens, bindings and absent props give defaults. */
export function literalTransform(props: JsonValue | undefined): Transform3d {
  const p: JsonObject = isJsonObject(props) ? props : {};
  return {
    position: vec3(p['position'], [0, 0, 0]),
    rotation: vec3(p['rotation'], [0, 0, 0]),
    scale: vec3(p['scale'], [1, 1, 1]),
  };
}

/** Row-major 3×3 rotation matrix of Euler XYZ degrees (three.js `makeRotationFromEuler`). */
export function eulerToMatrix(rotation: Vec3): number[] {
  const [x, y, z] = rotation.map((d) => d * DEG) as Vec3;
  const a = Math.cos(x);
  const b = Math.sin(x);
  const c = Math.cos(y);
  const d = Math.sin(y);
  const e = Math.cos(z);
  const f = Math.sin(z);
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  return [c * e, -c * f, d, af + be * d, ae - bf * d, -b * c, bf - ae * d, be + af * d, a * c];
}

/** Euler XYZ degrees of a row-major rotation matrix (three.js `Euler.setFromRotationMatrix`). */
export function matrixToEuler(m: readonly number[]): Vec3 {
  const [m11 = 1, m12 = 0, m13 = 0, , m22 = 1, m23 = 0, , m32 = 0, m33 = 1] = m;
  const y = Math.asin(Math.min(1, Math.max(-1, m13)));
  let x: number;
  let z: number;
  if (Math.abs(m13) < 0.9999999) {
    x = Math.atan2(-m23, m33);
    z = Math.atan2(-m12, m11);
  } else {
    x = Math.atan2(m32, m22);
    z = 0;
  }
  return [x / DEG, y / DEG, z / DEG];
}

function multiply3(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let k = 0; k < 3; k++) s += (a[r * 3 + k] ?? 0) * (b[k * 3 + c] ?? 0);
      out.push(s);
    }
  return out;
}

const tidy = (v: number, decimals: number): number => roundNumber(v, decimals) + 0;

/**
 * The transform of `child` relative to the parent of `parent`, so the child stays where it is
 * when it moves out of `parent`. Exact unless `parent` has a non-uniform scale and the child is
 * rotated (the result would need shear; scales are then multiplied per axis).
 */
export function composeTransforms(parent: Transform3d, child: Transform3d): Transform3d {
  const rp = eulerToMatrix(parent.rotation);
  const scaled = child.position.map((v, i) => v * (parent.scale[i] ?? 1));
  const position = [0, 1, 2].map(
    (r) =>
      (parent.position[r] ?? 0) +
      (rp[r * 3] ?? 0) * (scaled[0] ?? 0) +
      (rp[r * 3 + 1] ?? 0) * (scaled[1] ?? 0) +
      (rp[r * 3 + 2] ?? 0) * (scaled[2] ?? 0),
  );
  const rotation = matrixToEuler(multiply3(rp, eulerToMatrix(child.rotation)));
  const scale = child.scale.map((v, i) => v * (parent.scale[i] ?? 1));
  return {
    position: position.map((v) => tidy(v, 4)) as Vec3,
    rotation: rotation.map((v) => tidy(v, 4)) as Vec3,
    scale: scale.map((v) => tidy(v, 4)) as Vec3,
  };
}

// ---- matrices ----------------------------------------------------------------------------------

/** A 4×4 affine matrix, row-major; the last row is `0 0 0 1`. */
export type Mat4 = number[];

export const IDENTITY_MATRIX: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** The matrix T·R·S of a transform (three.js `Matrix4.compose`). */
export function transformMatrix(t: Transform3d): Mat4 {
  const r = eulerToMatrix(t.rotation);
  const [sx, sy, sz] = t.scale;
  const [px, py, pz] = t.position;
  const at = (i: number): number => r[i] ?? 0;
  return [
    at(0) * sx,
    at(1) * sy,
    at(2) * sz,
    px,
    at(3) * sx,
    at(4) * sy,
    at(5) * sz,
    py,
    at(6) * sx,
    at(7) * sy,
    at(8) * sz,
    pz,
    0,
    0,
    0,
    1,
  ];
}

/** a · b of two affine matrices. */
export function multiplyMatrices(a: readonly number[], b: readonly number[]): Mat4 {
  const out: Mat4 = [];
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += (a[r * 4 + k] ?? 0) * (b[k * 4 + c] ?? 0);
      out.push(s);
    }
  return out;
}

/** The inverse of an affine matrix; null when it is singular (a scale of 0 on some axis). */
export function invertAffine(m: readonly number[]): Mat4 | null {
  const [a = 0, b = 0, c = 0, tx = 0, d = 0, e = 0, f = 0, ty = 0, g = 0, h = 0, i = 0, tz = 0] = m;
  const c0 = e * i - f * h;
  const c1 = f * g - d * i;
  const c2 = d * h - e * g;
  const det = a * c0 + b * c1 + c * c2;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = [
    c0 / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    c1 / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    c2 / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
  const row = (r: number): number[] => [inv[r * 3] ?? 0, inv[r * 3 + 1] ?? 0, inv[r * 3 + 2] ?? 0];
  const out: Mat4 = [];
  for (let r = 0; r < 3; r++) {
    const [x = 0, y = 0, z = 0] = row(r);
    out.push(x, y, z, -(x * tx + y * ty + z * tz));
  }
  out.push(0, 0, 0, 1);
  return out;
}

/** True if the matrix is the identity, up to rounding noise. */
export function isIdentityMatrix(m: readonly number[]): boolean {
  return m.every((v, i) => Math.abs(v - (IDENTITY_MATRIX[i] ?? 0)) < 1e-12);
}

/** A point transformed by an affine matrix. */
export function transformPoint(m: readonly number[], p: Vec3): Vec3 {
  const at = (i: number): number => m[i] ?? 0;
  return [0, 1, 2].map(
    (r) => at(r * 4) * p[0] + at(r * 4 + 1) * p[1] + at(r * 4 + 2) * p[2] + at(r * 4 + 3),
  ) as Vec3;
}

/**
 * Position, Euler rotation and scale of an affine matrix (three.js `Matrix4.decompose`: scales
 * are the column lengths, the first one negative when the matrix mirrors), to 4 decimals. Null
 * when a scale is 0.
 */
export function decomposeMatrix(m: readonly number[]): Transform3d | null {
  const at = (i: number): number => m[i] ?? 0;
  const det =
    at(0) * (at(5) * at(10) - at(6) * at(9)) -
    at(1) * (at(4) * at(10) - at(6) * at(8)) +
    at(2) * (at(4) * at(9) - at(5) * at(8));
  const sx = Math.hypot(at(0), at(4), at(8)) * (det < 0 ? -1 : 1);
  const sy = Math.hypot(at(1), at(5), at(9));
  const sz = Math.hypot(at(2), at(6), at(10));
  if ([sx, sy, sz].some((v) => Math.abs(v) < 1e-12)) return null;
  const rotation = matrixToEuler([
    at(0) / sx,
    at(1) / sy,
    at(2) / sz,
    at(4) / sx,
    at(5) / sy,
    at(6) / sz,
    at(8) / sx,
    at(9) / sy,
    at(10) / sz,
  ]);
  return {
    position: [at(3), at(7), at(11)].map((v) => tidy(v, 4)) as Vec3,
    rotation: rotation.map((v) => tidy(v, 4)) as Vec3,
    scale: [sx, sy, sz].map((v) => tidy(v, 4)) as Vec3,
  };
}

const TRANSFORM_KEYS = ['position', 'rotation', 'scale'] as const;

/** The matrix of a node's literal transform; null when a transform prop is bound or a token. */
export function literalMatrix(props: JsonValue | undefined): Mat4 | null {
  const own: JsonObject = isJsonObject(props) ? props : {};
  if (TRANSFORM_KEYS.some((k) => Object.hasOwn(own, k) && !isLiteralVec3(own[k]))) return null;
  return transformMatrix(literalTransform(own));
}

/**
 * Props of a 3D node whose parent space changes by `delta` (old parent space → new parent
 * space), following the reparenting rule in the module comment: the transform becomes
 * `delta · local` and a literal camera `target` moves with it; props equal to their defaults are
 * dropped. Returns `props` itself when nothing changes: `delta` is the identity, a transform prop
 * or the `target` is bound or a token, or the node's scale is 0 on an axis.
 */
export function reparentProps(
  props: JsonValue | undefined,
  delta: readonly number[],
): JsonObject | undefined {
  const unchanged = isJsonObject(props) ? props : undefined;
  if (isIdentityMatrix(delta)) return unchanged;
  const own: JsonObject = isJsonObject(props) ? { ...props } : {};
  const target = own['target'];
  const literalTarget = isLiteralVec3(target);
  if (target !== undefined && target !== null && !literalTarget) return unchanged;
  const local = literalMatrix(own);
  if (local === null) return unchanged;
  const moved = decomposeMatrix(multiplyMatrices(delta, local));
  if (moved === null) return unchanged;
  for (const k of TRANSFORM_KEYS) {
    const v = moved[k];
    if (v.every((x, i) => x === IDENTITY_TRANSFORM[k][i])) delete own[k];
    else own[k] = v;
  }
  if (literalTarget)
    own['target'] = transformPoint(delta, target as Vec3).map((v) => tidy(v, 4)) as Vec3;
  return Object.keys(own).length > 0 ? own : undefined;
}
