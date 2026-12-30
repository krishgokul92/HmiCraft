/**
 * The displays of the in-vehicle view (07 § 7.15): the editor draws a cabin over the page, with an
 * opening where the glass of each display is, and says where that is (`vehicle`). A display's picture
 * is bent there by CSS, so its colors stay as designed and the browser draws nothing twice.
 */
import type { DisplayLightPayload, VehicleDisplay } from '@hmicraft/protocol';

/** Three rows of three numbers. */
export type Matrix9 = readonly number[];

/** Null for a matrix that maps to a line. */
export function invert3(m: Matrix9): number[] | null {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [
    A / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    B / det,
    (a * i - c * g) / det,
    (c * d - a * f) / det,
    C / det,
    (b * g - a * h) / det,
    (a * e - b * d) / det,
  ];
}

/** Where a matrix puts a point; null behind the eyes. */
export function mapPoint(m: Matrix9, x: number, y: number): [number, number] | null {
  const w = (m[6] ?? 0) * x + (m[7] ?? 0) * y + (m[8] ?? 0);
  if (!(w > 1e-9)) return null;
  return [
    ((m[0] ?? 0) * x + (m[1] ?? 0) * y + (m[2] ?? 0)) / w,
    ((m[3] ?? 0) * x + (m[4] ?? 0) * y + (m[5] ?? 0)) / w,
  ];
}

/** The CSS transform (origin `0 0`) of a box that is `width` × `height` CSS px. */
export function cssMatrix(d: VehicleDisplay): string {
  const m = d.matrix;
  const k = m[8] !== undefined && m[8] !== 0 ? m[8] : 1;
  const n = (i: number, size = 1): string => ((m[i] ?? 0) / k / size).toPrecision(12);
  const { width: w, height: h } = d;
  return `matrix3d(${n(0, w)}, ${n(3, w)}, 0, ${n(6, w)}, ${n(1, h)}, ${n(4, h)}, 0, ${n(7, h)}, 0, 0, 1, 0, ${n(2)}, ${n(5)}, 0, 1)`;
}

/** A display that the editor described and that can be seen. */
export function usableDisplay(d: unknown): VehicleDisplay | null {
  if (typeof d !== 'object' || d === null) return null;
  const { matrix, width, height } = d as Partial<VehicleDisplay>;
  if (!Array.isArray(matrix) || matrix.length !== 9 || !matrix.every((v) => Number.isFinite(v))) {
    return null;
  }
  if (!(Number(width) >= 1) || !(Number(height) >= 1)) return null;
  return { matrix: matrix as number[], width: Number(width), height: Number(height) };
}

/**
 * Which display a point of the page is on, and where on it (0 to 1); the last one is on top.
 * `beyond`: also outside its edges, for a pointer that went down on it.
 */
export function displayAt(
  displays: readonly (VehicleDisplay | null)[],
  x: number,
  y: number,
  beyond = false,
): { display: number; u: number; v: number } | null {
  for (let i = displays.length - 1; i >= 0; i--) {
    const d = displays[i];
    const back = d ? invert3(d.matrix) : null;
    const at = back === null ? null : mapPoint(positive(back, x, y), x, y);
    if (at !== null && (beyond || (at[0] >= 0 && at[0] < 1 && at[1] >= 0 && at[1] < 1))) {
      return { display: i, u: at[0], v: at[1] };
    }
  }
  return null;
}

/** An inverse may come with the other sign: the same map, but its `w` would look like behind. */
function positive(m: readonly number[], x: number, y: number): readonly number[] {
  const w = (m[6] ?? 0) * x + (m[7] ?? 0) * y + (m[8] ?? 0);
  return w < 0 ? m.map((v) => -v) : m;
}

const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const s = i / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
});

/** The mean color of pixels (4 bytes each), linear. */
export function meanLight(pixels: Uint8ClampedArray | Uint8Array): [number, number, number] {
  const sum = [0, 0, 0];
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    for (let c = 0; c < 3; c++) sum[c] = (sum[c] ?? 0) + (toLinear[pixels[i + c] ?? 0] ?? 0);
  }
  const n = Math.max(1, Math.floor(pixels.length / 4));
  return [(sum[0] ?? 0) / n, (sum[1] ?? 0) / n, (sum[2] ?? 0) / n];
}

/** Whether light changed enough to be seen on what is around the displays. */
export function lightChanged(
  a: DisplayLightPayload['colors'],
  b: DisplayLightPayload['colors'],
): boolean {
  if (a.length !== b.length) return true;
  return a.some((color, i) =>
    color.some((v, c) => {
      const w = b[i]?.[c as 0 | 1 | 2] ?? 0;
      return Math.abs(v - w) > 0.0015 + 0.04 * Math.max(v, w);
    }),
  );
}
