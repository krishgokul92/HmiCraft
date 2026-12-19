/**
 * Geometry of `path` nodes (02 § 2.6.7, P1): SVG path data mapped into the node box, flattened
 * into polylines, trimmed (`trimStart`/`trimEnd`) and split into fill regions with holes for the
 * nonzero fill rule. Pure: no DOM, no Pixi. See the README "Path" section for the rules.
 */
import { parsePathData, pathBounds, viewBoxOf, type PathCommand } from '@hmicraft/runtime-core';

/** A flattened subpath in box coordinates: `[x0, y0, x1, y1, …]`. */
export interface Polyline {
  points: number[];
  closed: boolean;
}

/** A filled region: its outer boundary and the holes cut out of it (all closed). */
export interface FillRegion {
  outer: number[];
  holes: number[][];
}

/** What a path node draws. */
export interface PathGeometry {
  /** Subpaths to stroke (after trimming), in order. */
  strokes: Polyline[];
  /** Regions to fill (nonzero rule), each an outer boundary with its holes. */
  fills: FillRegion[];
}

export interface PathGeometryInput {
  d: string;
  /** `viewBox` prop (`[x, y, w, h]` or null: the bounds of `d`). */
  viewBox: unknown;
  width: number;
  height: number;
  trimStart: number;
  trimEnd: number;
  /** Maximum distance between a curve and its polyline, in box px. */
  tolerance: number;
}

/** Most segments a single curve is flattened into. */
const MAX_CURVE_SEGMENTS = 256;

const parsed = new Map<string, readonly PathCommand[]>();
const PARSE_CACHE_MAX = 256;

/** The normalized commands of `d` (cached; an error keeps the commands before it). */
export function pathCommands(d: string): readonly PathCommand[] {
  const hit = parsed.get(d);
  if (hit !== undefined) return hit;
  const cmds = parsePathData(d).commands;
  if (parsed.size >= PARSE_CACHE_MAX) parsed.clear();
  parsed.set(d, cmds);
  return cmds;
}

/**
 * The map from path coordinates to the node box: the `viewBox` (or the bounds of `d`) is
 * stretched onto `width` × `height`. An axis on which the source has no extent (a horizontal or
 * vertical line with `viewBox: null`) is centered in the box, unscaled.
 */
export function viewBoxMap(
  cmds: readonly PathCommand[],
  viewBox: unknown,
  width: number,
  height: number,
): { sx: number; sy: number; tx: number; ty: number } | null {
  const vb = viewBoxOf(viewBox);
  let x: number;
  let y: number;
  let w: number;
  let h: number;
  if (vb !== null) {
    [x, y, w, h] = vb;
  } else {
    const b = pathBounds(cmds);
    if (b === null) return null;
    ({ x, y, width: w, height: h } = b);
  }
  const sx = w > 0 ? width / w : 1;
  const sy = h > 0 ? height / h : 1;
  const tx = w > 0 ? -x * sx : width / 2 - x;
  const ty = h > 0 ? -y * sy : height / 2 - y;
  return { sx, sy, tx, ty };
}

/** Segment count for a curve whose second differences have length `dd` (Wang's formula). */
function segmentsFor(dd: number, degreeFactor: number, tolerance: number): number {
  if (!(dd > 0)) return 1;
  const n = Math.ceil(Math.sqrt((degreeFactor * dd) / tolerance));
  return Math.max(1, Math.min(MAX_CURVE_SEGMENTS, n));
}

/** Flattens normalized commands (already in box space) into polylines. */
export function flatten(cmds: readonly PathCommand[], tolerance: number): Polyline[] {
  const tol = tolerance > 0 ? tolerance : 0.25;
  const out: Polyline[] = [];
  let cur: Polyline | null = null;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const lineTo = (x: number, y: number): void => {
    if (cur === null) {
      cur = { points: [cx, cy], closed: false };
      out.push(cur);
    }
    const p = cur.points;
    if (p[p.length - 2] !== x || p[p.length - 1] !== y) p.push(x, y);
    cx = x;
    cy = y;
  };
  for (const c of cmds) {
    switch (c.op) {
      case 'M':
        cur = { points: [c.x, c.y], closed: false };
        out.push(cur);
        cx = sx = c.x;
        cy = sy = c.y;
        break;
      case 'L':
        lineTo(c.x, c.y);
        break;
      case 'C': {
        const x0 = cx;
        const y0 = cy;
        const ddx = Math.max(
          Math.hypot(x0 - 2 * c.x1 + c.x2, y0 - 2 * c.y1 + c.y2),
          Math.hypot(c.x1 - 2 * c.x2 + c.x, c.y1 - 2 * c.y2 + c.y),
        );
        const n = segmentsFor(ddx, 0.75, tol);
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const mt = 1 - t;
          const a = mt * mt * mt;
          const b = 3 * mt * mt * t;
          const d = 3 * mt * t * t;
          const e = t * t * t;
          if (i === n) lineTo(c.x, c.y);
          else
            lineTo(a * x0 + b * c.x1 + d * c.x2 + e * c.x, a * y0 + b * c.y1 + d * c.y2 + e * c.y);
        }
        break;
      }
      case 'Q': {
        const x0 = cx;
        const y0 = cy;
        const dd = Math.hypot(x0 - 2 * c.x1 + c.x, y0 - 2 * c.y1 + c.y);
        const n = segmentsFor(dd, 0.25, tol);
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const mt = 1 - t;
          if (i === n) lineTo(c.x, c.y);
          else
            lineTo(
              mt * mt * x0 + 2 * mt * t * c.x1 + t * t * c.x,
              mt * mt * y0 + 2 * mt * t * c.y1 + t * t * c.y,
            );
        }
        break;
      }
      case 'Z':
        if (cur !== null) {
          const p = cur.points;
          // The closing segment is implied; drop a duplicate of the start point.
          if (p.length > 2 && p[p.length - 2] === sx && p[p.length - 1] === sy) p.length -= 2;
          cur.closed = true;
        }
        cur = null;
        cx = sx;
        cy = sy;
        break;
    }
  }
  return out;
}

/** Length of a polyline (with its closing segment when closed). */
export function polylineLength(p: Polyline): number {
  const pts = p.points;
  let len = 0;
  for (let i = 2; i < pts.length; i += 2) {
    len += Math.hypot(
      (pts[i] as number) - (pts[i - 2] as number),
      (pts[i + 1] as number) - (pts[i - 1] as number),
    );
  }
  if (p.closed && pts.length >= 4) {
    len += Math.hypot(
      (pts[0] as number) - (pts[pts.length - 2] as number),
      (pts[1] as number) - (pts[pts.length - 1] as number),
    );
  }
  return len;
}

/** The part of an open run of points between arc lengths `from` and `to` (from ≤ to). */
function slice(pts: readonly number[], from: number, to: number): number[] {
  const out: number[] = [];
  let acc = 0;
  for (let i = 2; i < pts.length; i += 2) {
    const x0 = pts[i - 2] as number;
    const y0 = pts[i - 1] as number;
    const x1 = pts[i] as number;
    const y1 = pts[i + 1] as number;
    const seg = Math.hypot(x1 - x0, y1 - y0);
    const a = acc;
    const b = acc + seg;
    acc = b;
    if (b <= from || seg === 0) continue;
    if (a > to) break;
    const at = (s: number): [number, number] => {
      const t = seg === 0 ? 0 : (s - a) / seg;
      return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
    };
    if (out.length === 0) out.push(...(from > a ? at(from) : [x0, y0]));
    out.push(...(to < b ? at(to) : [x1, y1]));
    if (to <= b) break;
  }
  return out;
}

/**
 * Trims the subpaths to the fraction range [min(start, end), max(start, end)] of their total
 * length, measured over all subpaths in order (02 § 2.6.7 `trimStart`/`trimEnd`). A closed
 * subpath that is cut becomes open. Untrimmed input is returned as is.
 */
export function trimPolylines(lines: readonly Polyline[], start: number, end: number): Polyline[] {
  const clamp = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
  const s = Math.min(clamp(start), clamp(end));
  const e = Math.max(clamp(start), clamp(end));
  if (s <= 0 && e >= 1) return [...lines];
  if (e <= s) return [];
  const lengths = lines.map(polylineLength);
  const total = lengths.reduce((a, b) => a + b, 0);
  if (!(total > 0)) return [];
  const from = s * total;
  const to = e * total;
  const out: Polyline[] = [];
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as Polyline;
    const len = lengths[i] as number;
    const a = acc;
    const b = acc + len;
    acc = b;
    if (len === 0 || b <= from || a >= to) continue;
    if (from <= a && to >= b) {
      out.push(line);
      continue;
    }
    const pts = line.closed
      ? [...line.points, line.points[0] as number, line.points[1] as number]
      : line.points;
    const part = slice(pts, Math.max(0, from - a), Math.min(len, to - a));
    if (part.length >= 4) out.push({ points: part, closed: false });
  }
  return out;
}

/** Twice the signed area of a closed polygon (positive = clockwise on screen, y down). */
export function signedArea2(pts: readonly number[]): number {
  let s = 0;
  const n = pts.length;
  for (let i = 0; i < n; i += 2) {
    const x0 = pts[i] as number;
    const y0 = pts[i + 1] as number;
    const x1 = pts[(i + 2) % n] as number;
    const y1 = pts[(i + 3) % n] as number;
    s += x0 * y1 - x1 * y0;
  }
  return s;
}

/** Even-odd point-in-polygon test. */
export function pointInPolygon(x: number, y: number, pts: readonly number[]): boolean {
  let inside = false;
  const n = pts.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = pts[i] as number;
    const yi = pts[i + 1] as number;
    const xj = pts[j] as number;
    const yj = pts[j + 1] as number;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A point strictly inside a polygon, near its first vertex (for containment tests). */
function probePoint(pts: readonly number[]): [number, number] {
  // The centroid of the first ear-ish triangle is usually inside; fall back to vertex 0.
  const n = pts.length / 2;
  for (let k = 0; k + 2 < n; k++) {
    const ax = pts[2 * k] as number;
    const ay = pts[2 * k + 1] as number;
    const bx = pts[2 * k + 2] as number;
    const by = pts[2 * k + 3] as number;
    const cx = pts[2 * k + 4] as number;
    const cy = pts[2 * k + 5] as number;
    const x = (ax + bx + cx) / 3;
    const y = (ay + by + cy) / 3;
    if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) !== 0 && pointInPolygon(x, y, pts))
      return [x, y];
  }
  return [pts[0] as number, pts[1] as number];
}

/**
 * Splits closed subpaths (every subpath is closed for filling) into fill regions under the
 * nonzero rule, for nested contours: a contour is a boundary where the winding number changes
 * between zero and non-zero across it. Contours that overlap without nesting are each filled.
 */
export function fillRegions(lines: readonly Polyline[]): FillRegion[] {
  interface Contour {
    pts: number[];
    area: number;
    sign: number;
    parent: number;
    role: 'outer' | 'hole' | 'none';
    region: FillRegion | null;
  }
  const contours: Contour[] = [];
  for (const l of lines) {
    if (l.points.length < 6) continue;
    const a = signedArea2(l.points);
    if (a === 0 || !Number.isFinite(a)) continue;
    contours.push({
      pts: l.points,
      area: Math.abs(a),
      sign: Math.sign(a),
      parent: -1,
      role: 'none',
      region: null,
    });
  }
  // Containers of each contour: larger contours containing its probe point; parent = smallest.
  const containers: number[][] = contours.map(() => []);
  for (let i = 0; i < contours.length; i++) {
    const ci = contours[i] as Contour;
    const [px, py] = probePoint(ci.pts);
    for (let j = 0; j < contours.length; j++) {
      if (i === j) continue;
      const cj = contours[j] as Contour;
      if (cj.area <= ci.area) continue;
      if (pointInPolygon(px, py, cj.pts)) (containers[i] as number[]).push(j);
    }
    let parent = -1;
    for (const j of containers[i] as number[]) {
      if (parent < 0 || (contours[j] as Contour).area < (contours[parent] as Contour).area)
        parent = j;
    }
    ci.parent = parent;
  }
  // Process outer contours before the ones they contain.
  const order = contours
    .map((_, i) => i)
    .sort((a, b) => (contours[b] as Contour).area - (contours[a] as Contour).area || a - b);
  const out: FillRegion[] = [];
  for (const i of order) {
    const c = contours[i] as Contour;
    let wOut = 0;
    for (const j of containers[i] as number[]) wOut += (contours[j] as Contour).sign;
    const wIn = wOut + c.sign;
    const fillIn = wIn !== 0;
    const fillOut = wOut !== 0;
    if (fillIn && !fillOut) {
      c.role = 'outer';
      c.region = { outer: c.pts, holes: [] };
      out.push(c.region);
    } else if (!fillIn && fillOut) {
      c.role = 'hole';
      // The nearest enclosing outer boundary owns the hole.
      let p = c.parent;
      while (p >= 0 && (contours[p] as Contour).role !== 'outer')
        p = (contours[p] as Contour).parent;
      if (p >= 0) (contours[p] as Contour).region?.holes.push(c.pts);
    }
  }
  return out;
}

/** Everything a `path` node draws, in box coordinates (null: nothing to draw). */
export function pathGeometry(input: PathGeometryInput): PathGeometry | null {
  const { width, height } = input;
  if (!(width >= 0) || !(height >= 0) || input.d === '') return null;
  const cmds = pathCommands(input.d);
  if (cmds.length === 0) return null;
  const map = viewBoxMap(cmds, input.viewBox, width, height);
  if (map === null) return null;
  const boxed = cmds.map((c): PathCommand => {
    const X = (x: number): number => x * map.sx + map.tx;
    const Y = (y: number): number => y * map.sy + map.ty;
    switch (c.op) {
      case 'M':
      case 'L':
        return { op: c.op, x: X(c.x), y: Y(c.y) };
      case 'C':
        return {
          op: 'C',
          x1: X(c.x1),
          y1: Y(c.y1),
          x2: X(c.x2),
          y2: Y(c.y2),
          x: X(c.x),
          y: Y(c.y),
        };
      case 'Q':
        return { op: 'Q', x1: X(c.x1), y1: Y(c.y1), x: X(c.x), y: Y(c.y) };
      case 'Z':
        return c;
    }
  });
  const lines = trimPolylines(flatten(boxed, input.tolerance), input.trimStart, input.trimEnd);
  return { strokes: lines, fills: fillRegions(lines) };
}
