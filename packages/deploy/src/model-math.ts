/**
 * Arithmetic for models (12.10). Only `+ - * /` and square roots, which every computer calculates
 * to the same last digit; `Math.sin` and `Math.pow` would not give the same file everywhere.
 */

/** Columns first, as glTF and OpenGL want it. */
export type Matrix = readonly number[];

export interface Transform {
  /** x, y, z. */
  readonly position: readonly number[];
  /** A quaternion: x, y, z, w. */
  readonly rotation: readonly number[];
  readonly scale: readonly number[];
}

export const IDENTITY: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A number of a list whose length is known. */
const at = (list: ArrayLike<number>, i: number): number => list[i] as number;

export function multiply(a: Matrix, b: Matrix): Matrix {
  const out: number[] = [];
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += at(a, k * 4 + r) * at(b, c * 4 + k);
      out.push(sum);
    }
  }
  return out;
}

/** Scales, turns, then moves. */
export function compose({ position, rotation, scale }: Transform): Matrix {
  const [x, y, z, w] = rotation as [number, number, number, number];
  const [sx, sy, sz] = scale as [number, number, number];
  const [x2, y2, z2] = [x + x, y + y, z + z];
  const [xx, xy, xz] = [x * x2, x * y2, x * z2];
  const [yy, yz, zz] = [y * y2, y * z2, z * z2];
  const [wx, wy, wz] = [w * x2, w * y2, w * z2];
  return [
    (1 - (yy + zz)) * sx,
    (xy + wz) * sx,
    (xz - wy) * sx,
    0,
    (xy - wz) * sy,
    (1 - (xx + zz)) * sy,
    (yz + wx) * sy,
    0,
    (xz + wy) * sz,
    (yz - wx) * sz,
    (1 - (xx + yy)) * sz,
    0,
    at(position, 0),
    at(position, 1),
    at(position, 2),
    1,
  ];
}

/** The quaternion of a matrix that only turns, given as its rows. */
function rotationOf(rows: readonly (readonly number[])[]): number[] {
  const [a, b, c] = rows as [number[], number[], number[]];
  const [m11, m12, m13] = a as [number, number, number];
  const [m21, m22, m23] = b as [number, number, number];
  const [m31, m32, m33] = c as [number, number, number];
  // Divides by the largest of the four numbers, which keeps the others exact.
  const trace = m11 + m22 + m33;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  }
  if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    return [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  }
  if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    return [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  }
  const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
  return [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
}

/**
 * The parts of a matrix, so that overrides and clips can change them one by one. A mirrored one
 * gets a negative x scale; a matrix that flattens everything, or has numbers too large to calculate
 * with, keeps only its position.
 */
export function decompose(m: Matrix): Transform {
  const position = [at(m, 12), at(m, 13), at(m, 14)];
  const column = (c: number): number[] => [at(m, c * 4), at(m, c * 4 + 1), at(m, c * 4 + 2)];
  const [x, y, z] = [column(0), column(1), column(2)];
  const cross = (a: number[], b: number[], i: number): number => {
    const [j, k] = [(i + 1) % 3, (i + 2) % 3];
    return at(a, j) * at(b, k) - at(a, k) * at(b, j);
  };
  const determinant =
    at(x, 0) * cross(y, z, 0) + at(x, 1) * cross(y, z, 1) + at(x, 2) * cross(y, z, 2);
  const length = (v: number[]): number =>
    Math.sqrt(at(v, 0) * at(v, 0) + at(v, 1) * at(v, 1) + at(v, 2) * at(v, 2));
  const scale = [determinant < 0 ? -length(x) : length(x), length(y), length(z)];
  if (determinant === 0 || ![determinant, ...scale].every(Number.isFinite)) {
    return { position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
  }
  const row = (r: number): number[] => [x, y, z].map((v, c) => at(v, r) / at(scale, c));
  return { position, rotation: rotationOf([row(0), row(1), row(2)]), scale };
}

const HALF_PI_HIGH = 1.5707963267341256;
/** What `HALF_PI_HIGH` lacks to a quarter turn. */
const HALF_PI_LOW = 6.077100506506192e-11;

/** Sine and cosine, right to about 15 digits. */
export function sinCos(radians: number): [sin: number, cos: number] {
  const quarter = Math.round(radians / (Math.PI / 2));
  const x = radians - quarter * HALF_PI_HIGH - quarter * HALF_PI_LOW;
  const square = x * x;
  // The series from its smallest term to its largest.
  let sin = 0;
  let cos = 0;
  for (let k = 18; k >= 2; k -= 2) {
    cos = 1 - (cos * square) / (k * (k - 1));
    sin = 1 - (sin * square) / (k * (k + 1));
  }
  sin *= x;
  switch (((quarter % 4) + 4) % 4) {
    case 0:
      return [sin, cos];
    case 1:
      return [cos, -sin];
    case 2:
      return [-sin, -cos];
    default:
      return [-cos, sin];
  }
}

/** `c` to the power of 5/12, for 0.001 to 1. */
function fiveTwelfths(c: number): number {
  const fourth = Math.sqrt(Math.sqrt(c * c * c * c * c));
  // The third root by Newton's method. It starts above the root and comes down to it.
  let root = 1;
  for (let i = 0; i < 24; i++) root = (2 * root + fourth / (root * root)) / 3;
  return root;
}

/** One linear color channel as an sRGB byte. */
export function srgbByte(linear: number): number {
  const c = Math.min(1, Math.max(0, Number.isFinite(linear) ? linear : 0));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * fiveTwelfths(c) - 0.055;
  return Math.round(s * 255);
}
