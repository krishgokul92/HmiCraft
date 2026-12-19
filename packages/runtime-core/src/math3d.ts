/**
 * 3D math for scene views (02 § 2.4, 02 § 2.14.2, 07 § 7.14): node transforms, cameras, rays and
 * boxes. Matrices are 4×4, column-major (`m[col * 4 + row]`), with the same formulas as three.js
 * (`Matrix4.compose`/`makeRotationFromEuler` 'XYZ', `Object3D.lookAt` for cameras,
 * `PerspectiveCamera`/`OrthographicCamera` projections in WebGL clip space), so what
 * `runtime-core` computes for editor overlays matches what `renderer-web` draws.
 */
import type { Bounds3D, Ray3D, Transform3D, Vec3 } from './backend';

/** A 4×4 matrix, column-major. */
export type Mat4 = readonly number[];

export const IDENTITY4: Mat4 = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

const DEG = Math.PI / 180;

/** Rotation matrix (3×3, column-major, 9 values) of Euler XYZ angles in degrees. */
function rotationXYZ(deg: Vec3): number[] {
  const a = Math.cos(deg[0] * DEG);
  const b = Math.sin(deg[0] * DEG);
  const c = Math.cos(deg[1] * DEG);
  const d = Math.sin(deg[1] * DEG);
  const e = Math.cos(deg[2] * DEG);
  const f = Math.sin(deg[2] * DEG);
  const ae = a * e;
  const af = a * f;
  const be = b * e;
  const bf = b * f;
  // three.js Matrix4.makeRotationFromEuler, order 'XYZ'.
  return [c * e, af + be * d, bf - ae * d, -c * f, ae - bf * d, be + af * d, d, -b * c, a * c];
}

/** Composes T · R · S from a 3×3 rotation, a position and a scale. */
function composeRS(r: readonly number[], p: Vec3, s: Vec3): number[] {
  return [
    r[0]! * s[0],
    r[1]! * s[0],
    r[2]! * s[0],
    0,
    r[3]! * s[1],
    r[4]! * s[1],
    r[5]! * s[1],
    0,
    r[6]! * s[2],
    r[7]! * s[2],
    r[8]! * s[2],
    0,
    p[0],
    p[1],
    p[2],
    1,
  ];
}

/** The local matrix of a 3D node transform (02 § 2.14.2): T · R(Euler XYZ, degrees) · S. */
export function composeTransform(t: Transform3D): Mat4 {
  return composeRS(rotationXYZ(t.rotation), t.position, t.scale);
}

/** a · b. */
export function multiply4(a: Mat4, b: Mat4): Mat4 {
  const out = new Array<number>(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

/** The inverse of a matrix, or null if it is singular (three.js `Matrix4.invert`). */
export function invert4(m: Mat4): Mat4 | null {
  const [n11, n21, n31, n41, n12, n22, n32, n42, n13, n23, n33, n43, n14, n24, n34, n44] = m as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const t11 =
    n23 * n34 * n42 -
    n24 * n33 * n42 +
    n24 * n32 * n43 -
    n22 * n34 * n43 -
    n23 * n32 * n44 +
    n22 * n33 * n44;
  const t12 =
    n14 * n33 * n42 -
    n13 * n34 * n42 -
    n14 * n32 * n43 +
    n12 * n34 * n43 +
    n13 * n32 * n44 -
    n12 * n33 * n44;
  const t13 =
    n13 * n24 * n42 -
    n14 * n23 * n42 +
    n14 * n22 * n43 -
    n12 * n24 * n43 -
    n13 * n22 * n44 +
    n12 * n23 * n44;
  const t14 =
    n14 * n23 * n32 -
    n13 * n24 * n32 -
    n14 * n22 * n33 +
    n12 * n24 * n33 +
    n13 * n22 * n34 -
    n12 * n23 * n34;
  const det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (det === 0 || !Number.isFinite(det)) return null;
  const d = 1 / det;
  return [
    t11 * d,
    (n24 * n33 * n41 -
      n23 * n34 * n41 -
      n24 * n31 * n43 +
      n21 * n34 * n43 +
      n23 * n31 * n44 -
      n21 * n33 * n44) *
      d,
    (n22 * n34 * n41 -
      n24 * n32 * n41 +
      n24 * n31 * n42 -
      n21 * n34 * n42 -
      n22 * n31 * n44 +
      n21 * n32 * n44) *
      d,
    (n23 * n32 * n41 -
      n22 * n33 * n41 -
      n23 * n31 * n42 +
      n21 * n33 * n42 +
      n22 * n31 * n43 -
      n21 * n32 * n43) *
      d,
    t12 * d,
    (n13 * n34 * n41 -
      n14 * n33 * n41 +
      n14 * n31 * n43 -
      n11 * n34 * n43 -
      n13 * n31 * n44 +
      n11 * n33 * n44) *
      d,
    (n14 * n32 * n41 -
      n12 * n34 * n41 -
      n14 * n31 * n42 +
      n11 * n34 * n42 +
      n12 * n31 * n44 -
      n11 * n32 * n44) *
      d,
    (n12 * n33 * n41 -
      n13 * n32 * n41 +
      n13 * n31 * n42 -
      n11 * n33 * n42 -
      n12 * n31 * n43 +
      n11 * n32 * n43) *
      d,
    t13 * d,
    (n14 * n23 * n41 -
      n13 * n24 * n41 -
      n14 * n21 * n43 +
      n11 * n24 * n43 +
      n13 * n21 * n44 -
      n11 * n23 * n44) *
      d,
    (n12 * n24 * n41 -
      n14 * n22 * n41 +
      n14 * n21 * n42 -
      n11 * n24 * n42 -
      n12 * n21 * n44 +
      n11 * n22 * n44) *
      d,
    (n13 * n22 * n41 -
      n12 * n23 * n41 -
      n13 * n21 * n42 +
      n11 * n23 * n42 +
      n12 * n21 * n43 -
      n11 * n22 * n43) *
      d,
    t14 * d,
    (n13 * n24 * n31 -
      n14 * n23 * n31 +
      n14 * n21 * n33 -
      n11 * n24 * n33 -
      n13 * n21 * n34 +
      n11 * n23 * n34) *
      d,
    (n14 * n22 * n31 -
      n12 * n24 * n31 -
      n14 * n21 * n32 +
      n11 * n24 * n32 +
      n12 * n21 * n34 -
      n11 * n22 * n34) *
      d,
    (n12 * n23 * n31 -
      n13 * n22 * n31 +
      n13 * n21 * n32 -
      n11 * n23 * n32 -
      n12 * n21 * n33 +
      n11 * n22 * n33) *
      d,
  ];
}

/** Transforms a point (w = 1, with perspective divide). */
export function applyPoint(m: Mat4, p: Vec3): Vec3 {
  const [x, y, z] = p;
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  const iw = w === 0 ? 1 : 1 / w;
  return [
    (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) * iw,
    (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) * iw,
    (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) * iw,
  ];
}

/** The translation of a matrix. */
export function positionOf(m: Mat4): Vec3 {
  return [m[12]!, m[13]!, m[14]!];
}

function sub(a: Vec3, b: Vec3): [number, number, number] {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function cross(a: Vec3, b: Vec3): [number, number, number] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function length(a: Vec3): number {
  return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
}

function normalize(a: Vec3): [number, number, number] {
  const l = length(a);
  return l === 0 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Rotation (3×3, column-major) that makes an eye at `eye` look at `target` with +Y up, the way
 * three.js orients cameras and lights (`Matrix4.lookAt(eye, target, up)`: the local −Z axis
 * points at the target).
 */
export function lookAtRotation(eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): number[] {
  let z = sub(eye, target);
  if (length(z) === 0) z = [0, 0, 1];
  z = normalize(z);
  let x = cross(up, z);
  if (length(x) === 0) {
    // up and z are parallel: nudge z (three.js does the same).
    if (Math.abs(up[2]) === 1) z = normalize([z[0] + 0.0001, z[1], z[2]]);
    else z = normalize([z[0], z[1], z[2] + 0.0001]);
    x = cross(up, z);
  }
  x = normalize(x);
  const y = cross(z, x);
  return [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]];
}

/** The pure rotation of a matrix (columns normalized; three.js `extractRotation`), 3×3. */
function rotationOf(m: Mat4): number[] {
  const out: number[] = [];
  for (let c = 0; c < 3; c++) {
    const col: Vec3 = [m[c * 4]!, m[c * 4 + 1]!, m[c * 4 + 2]!];
    const l = length(col);
    const s = l === 0 ? 0 : 1 / l;
    out.push(col[0] * s, col[1] * s, col[2] * s);
  }
  return out;
}

/** 3×3 (column-major) product a · b. */
function mul3(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9);
  for (let col = 0; col < 3; col++) {
    for (let row = 0; row < 3; row++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += a[k * 3 + row]! * b[col * 3 + k]!;
      out[col * 3 + row] = sum;
    }
  }
  return out;
}

/** Transpose of a 3×3 (the inverse of a rotation). */
function transpose3(r: readonly number[]): number[] {
  return [r[0]!, r[3]!, r[6]!, r[1]!, r[4]!, r[7]!, r[2]!, r[5]!, r[8]!];
}

/**
 * World matrix of a camera whose `target` is set (02 § 2.14.2: it looks at the target and its
 * `rotation` is ignored). `target` is in the camera's parent space, like its `position`. As in
 * three.js `Object3D.lookAt`, the look-at rotation is computed in world space and expressed
 * relative to the parent's world rotation.
 */
export function lookAtWorld(parentWorld: Mat4, t: Transform3D, target: Vec3): Mat4 {
  const eye = applyPoint(parentWorld, t.position);
  const at = applyPoint(parentWorld, target);
  const world = lookAtRotation(eye, at);
  const local = mul3(transpose3(rotationOf(parentWorld)), world);
  return multiply4(parentWorld, composeRS(local, t.position, t.scale));
}

/** World matrix of an editor camera (position and target in world space). */
export function editorCameraWorld(position: Vec3, target: Vec3): Mat4 {
  return composeRS(lookAtRotation(position, target), position, [1, 1, 1]);
}

/** three.js `PerspectiveCamera` projection (zoom 1, no film offset), WebGL clip space. */
export function perspective(fovDeg: number, aspect: number, near: number, far: number): Mat4 {
  const top = near * Math.tan(DEG * 0.5 * fovDeg);
  const height = 2 * top;
  const width = aspect * height;
  const left = -0.5 * width;
  const right = left + width;
  const bottom = top - height;
  const x = (2 * near) / (right - left);
  const y = (2 * near) / (top - bottom);
  const a = (right + left) / (right - left);
  const b = (top + bottom) / (top - bottom);
  const c = -(far + near) / (far - near);
  const d = (-2 * far * near) / (far - near);
  return [x, 0, 0, 0, 0, y, 0, 0, a, b, c, -1, 0, 0, d, 0];
}

/**
 * Orthographic projection for a camera whose view is `height` world units tall (02 § 2.14.2
 * `orthoHeight`), centered: three.js `OrthographicCamera(-w/2, w/2, h/2, -h/2, near, far)`.
 */
export function orthographic(height: number, aspect: number, near: number, far: number): Mat4 {
  const top = height / 2;
  const bottom = -top;
  const right = top * aspect;
  const left = -right;
  const w = 1 / (right - left);
  const h = 1 / (top - bottom);
  const p = 1 / (far - near);
  const x = (right + left) * w;
  const y = (top + bottom) * h;
  const z = (far + near) * p;
  return [2 * w, 0, 0, 0, 0, 2 * h, 0, 0, 0, 0, -2 * p, 0, -x, -y, -z, 1];
}

/**
 * The world-space ray through a point of a view, given in normalized device coordinates
 * (x, y in [−1, 1], +y up): from the near plane through the far plane.
 */
export function rayFromNdc(view: Mat4, projection: Mat4, ndcX: number, ndcY: number): Ray3D | null {
  const inv = invert4(multiply4(projection, view));
  if (inv === null) return null;
  const near = applyPoint(inv, [ndcX, ndcY, -1]);
  const far = applyPoint(inv, [ndcX, ndcY, 1]);
  const dir = normalize(sub(far, near));
  if (length(dir) === 0) return null;
  return { origin: near, direction: dir };
}

/** World AABB of a local box [min, max] under a matrix (its 8 corners transformed). */
export function transformBox(m: Mat4, min: Vec3, max: Vec3): Bounds3D {
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = applyPoint(m, [
      i & 1 ? max[0] : min[0],
      i & 2 ? max[1] : min[1],
      i & 4 ? max[2] : min[2],
    ]);
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, p[k]!);
      hi[k] = Math.max(hi[k]!, p[k]!);
    }
  }
  return { min: lo, max: hi };
}

/** The union of boxes, or null for none. */
export function unionBoxes(boxes: readonly Bounds3D[]): Bounds3D | null {
  if (boxes.length === 0) return null;
  const lo: [number, number, number] = [Infinity, Infinity, Infinity];
  const hi: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, b.min[k]!);
      hi[k] = Math.max(hi[k]!, b.max[k]!);
    }
  }
  return { min: lo, max: hi };
}

/** Distance along a ray to where it enters a box (0 if it starts inside), or null (slab test). */
export function rayBox(ray: Ray3D, box: Bounds3D): number | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (let k = 0; k < 3; k++) {
    const o = ray.origin[k]!;
    const d = ray.direction[k]!;
    const lo = box.min[k]!;
    const hi = box.max[k]!;
    if (d === 0) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  return Math.max(0, tMin);
}
