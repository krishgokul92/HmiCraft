/**
 * Numbers from the driver's seat (in-vehicle view, 07 § 7.15): how large a text appears, what of a
 * display is covered, how far one looks down. All of it follows from the places in the cabin; the
 * values are a design aid, no proof for an approval.
 */
import type { ShownText } from '@hmicraft/protocol';

import type { Plane, Vec3 } from './geometry';

/** Height of a capital letter as an angle, arcminutes. */
export const READABLE = {
  /** Smaller is too small to read while driving. */
  smallest: 12,
  acceptable: 16,
  good: 20,
} as const;
/** The middle of a display should not lie further below the horizon, degrees. */
export const MOST_DOWN = 30;
/** Capital letters of the built-in font (Inter), as a part of the font size. */
export const INTER_CAPS = 0.727;
/** Those of a font that is not known. */
export const OTHER_CAPS = 0.7;

export type Reading = 'good' | 'acceptable' | 'small' | 'tooSmall';

export const readingOf = (arcmin: number): Reading =>
  arcmin >= READABLE.good
    ? 'good'
    : arcmin >= READABLE.acceptable
      ? 'acceptable'
      : arcmin >= READABLE.smallest
        ? 'small'
        : 'tooSmall';

type Point = readonly [number, number];
type Size = { width: number; height: number };

/** A display: where it is, its visible size in meters, and the px it is designed for. */
export interface SeenDisplay {
  plane: Plane;
  meters: readonly [number, number];
  design: Size;
}

/** Where a design px is in the cabin. */
function placeOf({ plane, meters, design }: SeenDisplay, [x, y]: Point): Vec3 {
  const right = (x / design.width - 0.5) * meters[0];
  const up = (0.5 - y / design.height) * meters[1];
  const at = (i: 0 | 1 | 2): number => plane.center[i] + plane.right[i] * right + plane.up[i] * up;
  return [at(0), at(1), at(2)];
}

/** The angle between two places as the eyes see them, arcminutes. */
function angleBetween(eye: Vec3, a: Vec3, b: Vec3): number {
  const p: Vec3 = [a[0] - eye[0], a[1] - eye[1], a[2] - eye[2]];
  const q: Vec3 = [b[0] - eye[0], b[1] - eye[1], b[2] - eye[2]];
  const cross = Math.hypot(
    p[1] * q[2] - p[2] * q[1],
    p[2] * q[0] - p[0] * q[2],
    p[0] * q[1] - p[1] * q[0],
  );
  return (Math.atan2(cross, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) * 180 * 60) / Math.PI;
}

/** How high the capital letters of a text appear, arcminutes. `caps`: their part of the font size. */
export function letterAngle(
  eye: Vec3,
  display: SeenDisplay,
  text: Pick<ShownText, 'size' | 'quad'>,
  caps: number = INTER_CAPS,
): number {
  const [tl, tr, br, bl] = text.quad;
  if (!tl || !tr || !br || !bl) return 0;
  const middle: Point = [(tl[0] + br[0]) / 2, (tl[1] + br[1]) / 2];
  const down: Point = [bl[0] - tl[0], bl[1] - tl[1]];
  const long = Math.hypot(down[0], down[1]) || 1;
  const half = (text.size * caps) / 2 / long;
  const at = (k: number): Vec3 =>
    placeOf(display, [middle[0] + down[0] * k, middle[1] + down[1] * k]);
  return angleBetween(eye, at(-half), at(half));
}

/** The font size that appears `arcmin` high in the middle of a display, design px. */
export function fontSizeFor(
  arcmin: number,
  eye: Vec3,
  display: SeenDisplay,
  caps: number = INTER_CAPS,
): number {
  const { width, height } = display.design;
  const size = height / 20;
  const quad: Point[] = [
    [width / 2, height / 2 - 1],
    [width / 2, height / 2 - 1],
    [width / 2, height / 2 + 1],
    [width / 2, height / 2 + 1],
  ];
  // Small angles grow with the size.
  return (size * arcmin) / letterAngle(eye, display, { size, quad }, caps);
}

// ------------------------------------------------------------------------------ what is covered

/** How much of each cell of a display is covered, 0 to 1, by rows from the top left. */
export interface Cover {
  cols: number;
  rows: number;
  cells: readonly number[];
}

/** Sides of the cells, mm. */
const CELL = 2;

/**
 * What of a display is covered in a picture of the cabin with open glass: `matrix` brings a place on
 * the display (0 to 1 across and down) to px of the picture, `alpha` says where something is drawn.
 */
export function coverFrom(
  alpha: ArrayLike<number>,
  width: number,
  height: number,
  matrix: readonly number[],
  display: Size,
): Cover {
  const cols = Math.max(8, Math.round(display.width / CELL));
  const rows = Math.max(8, Math.round(display.height / CELL));
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0, i = 0] = matrix;
  const per = 3;
  const cells: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let covered = 0;
      for (let k = 0; k < per * per; k++) {
        const u = (col + ((k % per) + 0.5) / per) / cols;
        const v = (row + (Math.floor(k / per) + 0.5) / per) / rows;
        const w = g * u + h * v + i;
        const x = Math.floor((a * u + b * v + c) / w);
        const y = Math.floor((d * u + e * v + f) / w);
        if (x < 0 || y < 0 || x >= width || y >= height || (alpha[y * width + x] ?? 0) > 127) {
          covered++;
        }
      }
      cells.push(Math.round((covered / (per * per)) * 1000) / 1000);
    }
  }
  return { cols, rows, cells };
}

/** The covered part of a display, 0 to 1. */
export const coveredShare = ({ cells }: Cover): number =>
  cells.length === 0 ? 0 : cells.reduce((a, b) => a + b, 0) / cells.length;

/** The covered part of the box around a text, 0 to 1; the part beyond the display does not count. */
export function coveredPart(cover: Cover, quad: ShownText['quad'], design: Size): number {
  const { cols, rows, cells } = cover;
  const xs = quad.map((p) => (p[0] / design.width) * cols);
  const ys = quad.map((p) => (p[1] / design.height) * rows);
  const [x0, x1] = [Math.max(0, Math.min(...xs)), Math.min(cols, Math.max(...xs))];
  const [y0, y1] = [Math.max(0, Math.min(...ys)), Math.min(rows, Math.max(...ys))];
  let sum = 0;
  let area = 0;
  for (let y = Math.floor(y0); y < y1; y++) {
    const high = Math.min(y1, y + 1) - Math.max(y0, y);
    for (let x = Math.floor(x0); x < x1; x++) {
      const part = high * (Math.min(x1, x + 1) - Math.max(x0, x));
      sum += part * (cells[y * cols + x] ?? 0);
      area += part;
    }
  }
  return area > 0 ? sum / area : 0;
}

/** The same display in a car with the driver on the other side. */
export const mirroredCover = ({ cols, rows, cells }: Cover): Cover => ({
  cols,
  rows,
  cells: cells.map((_, i) => cells[i - (i % cols) + (cols - 1 - (i % cols))] ?? 0),
});

/**
 * Lines around the covered parts, closed, in parts of the display's width and height (marching
 * squares through the middles of the cells).
 */
export function coverOutlines({ cols, rows, cells }: Cover): Point[][] {
  const level = 0.5;
  // A free frame around the cells closes the lines along the edges.
  const at = (x: number, y: number): number =>
    x < 0 || y < 0 || x >= cols || y >= rows ? 0 : (cells[y * cols + x] ?? 0);
  const next = new Map<string, { to: string; point: Point }>();
  const edge = (x0: number, y0: number, x1: number, y1: number): [string, Point] => {
    const a = at(x0, y0);
    const b = at(x1, y1);
    // Beyond the edge of the display the line runs along it.
    const outside = x0 < 0 || y0 < 0 || x0 >= cols || y0 >= rows;
    const beyond = x1 < 0 || y1 < 0 || x1 >= cols || y1 >= rows;
    const k = outside || beyond ? 0.5 : (level - a) / (b - a);
    const px = x0 + 0.5 + (x1 - x0) * k;
    const py = y0 + 0.5 + (y1 - y0) * k;
    return [
      `${Math.min(x0, x1)},${Math.min(y0, y1)},${x0 === x1 ? 'v' : 'h'}`,
      [px / cols, py / rows],
    ];
  };
  for (let y = -1; y < rows; y++) {
    for (let x = -1; x < cols; x++) {
      const inside = [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)].map((v) => v > level);
      const sides = [
        () => edge(x, y, x + 1, y),
        () => edge(x + 1, y, x + 1, y + 1),
        () => edge(x, y + 1, x + 1, y + 1),
        () => edge(x, y, x, y + 1),
      ];
      // With the covered part on the right hand: from where a side goes in to where one goes out.
      const enters: number[] = [];
      const leaves: number[] = [];
      for (let i = 0; i < 4; i++) {
        if (inside[i] === inside[(i + 1) % 4]) continue;
        (inside[i] === true ? leaves : enters).push(i);
      }
      for (const from of leaves) {
        const to = enters.length === 1 ? enters[0] : enters.find((e) => e === (from + 3) % 4);
        if (to === undefined) continue;
        const [a, point] = sides[from]!();
        const [b] = sides[to]!();
        next.set(a, { to: b, point });
      }
    }
  }
  const out: Point[][] = [];
  for (const start of [...next.keys()]) {
    const line: Point[] = [];
    let key = start;
    for (;;) {
      const step = next.get(key);
      if (step === undefined) break;
      next.delete(key);
      line.push(step.point);
      key = step.to;
    }
    if (line.length > 2) out.push(line);
  }
  return out;
}
