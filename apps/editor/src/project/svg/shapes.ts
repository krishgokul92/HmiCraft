/**
 * Shapes of an SVG file as path commands (02 § 2.6.7): transforms, the basic shapes, the even-odd
 * fill rule and dashed lines. Pure.
 */
import { arcToCubics, pathBounds, type PathCommand, type PathMatrix } from '@hmicraft/schema';

export type Mat = PathMatrix;
export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

/** `a · b`: applies `b` first. */
export function mul(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

const NUM_RE = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;

export function numbers(s: string): number[] {
  return (s.match(NUM_RE) ?? []).map(Number).filter((n) => Number.isFinite(n));
}

/** Parses an SVG `transform` attribute into one matrix (unknown functions are ignored). */
export function parseTransform(value: string | null): Mat {
  if (!value) return IDENTITY;
  let m = IDENTITY;
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
  for (let r = re.exec(value); r !== null; r = re.exec(value)) {
    const a = numbers(r[2] ?? '');
    let t: Mat = IDENTITY;
    switch (r[1]) {
      case 'matrix':
        if (a.length === 6) t = a as unknown as Mat;
        break;
      case 'translate':
        t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0];
        break;
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0];
        break;
      case 'rotate': {
        const rad = ((a[0] ?? 0) * Math.PI) / 180;
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const rot: Mat = [c, s, -s, c, 0, 0];
        const cx = a[1] ?? 0;
        const cy = a[2] ?? 0;
        t =
          cx === 0 && cy === 0 ? rot : mul(mul([1, 0, 0, 1, cx, cy], rot), [1, 0, 0, 1, -cx, -cy]);
        break;
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewY':
        t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
    }
    m = mul(m, t);
  }
  return m;
}

/** A rounded rectangle (SVG `rect` rules for `rx`/`ry`) as path commands. */
export function rectCommands(
  x: number,
  y: number,
  w: number,
  h: number,
  rxIn: number | null,
  ryIn: number | null,
): PathCommand[] {
  if (!(w > 0 && h > 0)) return [];
  let rx = rxIn ?? ryIn ?? 0;
  let ry = ryIn ?? rxIn ?? 0;
  rx = Math.min(Math.max(0, rx), w / 2);
  ry = Math.min(Math.max(0, ry), h / 2);
  if (rx === 0 || ry === 0) {
    return [
      { op: 'M', x, y },
      { op: 'L', x: x + w, y },
      { op: 'L', x: x + w, y: y + h },
      { op: 'L', x, y: y + h },
      { op: 'Z' },
    ];
  }
  const arc = (x0: number, y0: number, x1: number, y1: number): PathCommand[] =>
    arcToCubics(x0, y0, rx, ry, 0, false, true, x1, y1);
  return [
    { op: 'M', x: x + rx, y },
    { op: 'L', x: x + w - rx, y },
    ...arc(x + w - rx, y, x + w, y + ry),
    { op: 'L', x: x + w, y: y + h - ry },
    ...arc(x + w, y + h - ry, x + w - rx, y + h),
    { op: 'L', x: x + rx, y: y + h },
    ...arc(x + rx, y + h, x, y + h - ry),
    { op: 'L', x, y: y + ry },
    ...arc(x, y + ry, x + rx, y),
    { op: 'Z' },
  ];
}

export function ellipseCommands(cx: number, cy: number, rx: number, ry: number): PathCommand[] {
  if (!(rx > 0 && ry > 0)) return [];
  return [
    { op: 'M', x: cx + rx, y: cy },
    ...arcToCubics(cx + rx, cy, rx, ry, 0, false, true, cx - rx, cy),
    ...arcToCubics(cx - rx, cy, rx, ry, 0, false, true, cx + rx, cy),
    { op: 'Z' },
  ];
}

export function pointsCommands(value: string | null, close: boolean): PathCommand[] {
  const n = numbers(value ?? '');
  if (n.length < 4) return [];
  const out: PathCommand[] = [{ op: 'M', x: n[0] as number, y: n[1] as number }];
  for (let i = 2; i + 1 < n.length; i += 2)
    out.push({ op: 'L', x: n[i] as number, y: n[i + 1] as number });
  if (close) out.push({ op: 'Z' });
  return out;
}

/** The subpaths of normalized commands, each starting with its `M`. */
export function subpaths(cmds: readonly PathCommand[]): PathCommand[][] {
  const out: PathCommand[][] = [];
  for (const c of cmds) {
    if (c.op === 'M' || out.length === 0) out.push([]);
    (out[out.length - 1] as PathCommand[]).push(c);
  }
  return out;
}

/** Sample points of a subpath (segment ends and curve midpoints), for orientation and nesting. */
function samples(sub: readonly PathCommand[]): number[] {
  const pts: number[] = [];
  let cx = 0;
  let cy = 0;
  for (const c of sub) {
    if (c.op === 'C') {
      // The curve at t = 1/2.
      pts.push(
        0.125 * cx + 0.375 * c.x1 + 0.375 * c.x2 + 0.125 * c.x,
        0.125 * cy + 0.375 * c.y1 + 0.375 * c.y2 + 0.125 * c.y,
      );
    } else if (c.op === 'Q') {
      pts.push(0.25 * cx + 0.5 * c.x1 + 0.25 * c.x, 0.25 * cy + 0.5 * c.y1 + 0.25 * c.y);
    }
    if (c.op !== 'Z') {
      pts.push(c.x, c.y);
      cx = c.x;
      cy = c.y;
    }
  }
  return pts;
}

function area2(p: readonly number[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    s += (p[i] as number) * (p[j + 1] as number) - (p[j] as number) * (p[i + 1] as number);
  }
  return s;
}

function inside(x: number, y: number, p: readonly number[]): boolean {
  let r = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
    const xi = p[i] as number;
    const yi = p[i + 1] as number;
    const xj = p[j] as number;
    const yj = p[j + 1] as number;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) r = !r;
  }
  return r;
}

/** Reverses the direction of a subpath (closed subpaths stay closed at the same start). */
export function reverseSubpath(sub: readonly PathCommand[]): PathCommand[] {
  const first = sub[0];
  if (first === undefined || first.op !== 'M') return [...sub];
  const closed = sub[sub.length - 1]?.op === 'Z';
  const segs = sub
    .slice(1)
    .filter(
      (c): c is Exclude<PathCommand, { op: 'Z' } | { op: 'M' }> => c.op !== 'Z' && c.op !== 'M',
    );
  const pts: [number, number][] = [[first.x, first.y]];
  for (const s of segs) pts.push([s.x, s.y]);
  const out: PathCommand[] = [];
  const last = pts[pts.length - 1] as [number, number];
  if (closed) {
    out.push({ op: 'M', x: first.x, y: first.y });
    if (last[0] !== first.x || last[1] !== first.y) out.push({ op: 'L', x: last[0], y: last[1] });
  } else {
    out.push({ op: 'M', x: last[0], y: last[1] });
  }
  for (let i = segs.length - 1; i >= 0; i--) {
    const s = segs[i] as (typeof segs)[number];
    const [x, y] = pts[i] as [number, number];
    if (s.op === 'C') out.push({ op: 'C', x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1, x, y });
    else if (s.op === 'Q') out.push({ op: 'Q', x1: s.x1, y1: s.y1, x, y });
    else out.push({ op: 'L', x, y });
  }
  if (closed) out.push({ op: 'Z' });
  return out;
}

/**
 * Re-orients subpaths so the nonzero rule fills what the even-odd rule would: subpaths alternate
 * direction with their nesting depth (exact for nested contours that do not cross).
 */
export function evenOddToNonzero(cmds: readonly PathCommand[]): PathCommand[] {
  const subs = subpaths(cmds);
  if (subs.length < 2) return [...cmds];
  const polys = subs.map(samples);
  const areas = polys.map(area2);
  return subs.flatMap((sub, i) => {
    const p = polys[i] as number[];
    if (p.length < 6) return sub;
    let depth = 0;
    for (let j = 0; j < subs.length; j++) {
      const q = polys[j] as number[];
      if (j === i || q.length < 6 || Math.abs(areas[j] as number) <= Math.abs(areas[i] as number))
        continue;
      if (inside(p[0] as number, p[1] as number, q)) depth++;
    }
    const want = depth % 2 === 0 ? 1 : -1;
    return Math.sign(areas[i] as number) === want || areas[i] === 0 ? sub : reverseSubpath(sub);
  });
}

/** Straight pieces of a subpath, close enough to its curves for a dashed line. */
function pieces(sub: readonly PathCommand[]): number[] {
  const pts: number[] = [];
  let cx = 0;
  let cy = 0;
  let mx = 0;
  let my = 0;
  for (const c of sub) {
    if (c.op === 'Z') {
      if (cx !== mx || cy !== my) pts.push(mx, my);
      continue;
    }
    if (c.op === 'M') [mx, my] = [c.x, c.y];
    if (c.op === 'C' || c.op === 'Q') {
      const x1 = c.x1;
      const y1 = c.y1;
      const [x2, y2] = c.op === 'C' ? [c.x2, c.y2] : [c.x1, c.y1];
      const long =
        Math.hypot(x1 - cx, y1 - cy) +
        Math.hypot(x2 - x1, y2 - y1) +
        Math.hypot(c.x - x2, c.y - y2);
      const n = Math.min(64, Math.max(4, Math.ceil(long / 4)));
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const u = 1 - t;
        if (c.op === 'C')
          pts.push(
            u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * c.x,
            u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * c.y,
          );
        else
          pts.push(
            u * u * cx + 2 * u * t * x1 + t * t * c.x,
            u * u * cy + 2 * u * t * y1 + t * t * c.y,
          );
      }
    } else pts.push(c.x, c.y);
    cx = c.x;
    cy = c.y;
  }
  return pts;
}

/** Most dashes one shape is cut into. */
export const MAX_DASHES = 2000;

/**
 * A dashed line as separate lines (`stroke-dasharray`, `stroke-dashoffset`): the scale of a dial
 * is often drawn this way. Null when it has no dashes, or too many.
 */
export function dashed(
  cmds: readonly PathCommand[],
  dashes: readonly number[],
  offset: number,
): PathCommand[] | null {
  const list = dashes.length % 2 === 0 ? dashes : [...dashes, ...dashes];
  const total = list.reduce((a, b) => a + b, 0);
  if (!(total > 0) || list.some((d) => !(d >= 0))) return null;
  const out: PathCommand[] = [];
  let count = 0;
  for (const sub of subpaths(cmds)) {
    const p = pieces(sub);
    let i = 0;
    let left = ((offset % total) + total) % total;
    while (left >= (list[i] as number) && left > 0) {
      left -= list[i] as number;
      i = (i + 1) % list.length;
    }
    let rest = (list[i] as number) - left;
    let on = i % 2 === 0;
    if (on && p.length >= 2) out.push({ op: 'M', x: p[0] as number, y: p[1] as number });
    for (let k = 2; k < p.length; k += 2) {
      let [x, y] = [p[k - 2] as number, p[k - 1] as number];
      const [tx, ty] = [p[k] as number, p[k + 1] as number];
      let d = Math.hypot(tx - x, ty - y);
      while (d > rest) {
        const f = rest / d;
        x += (tx - x) * f;
        y += (ty - y) * f;
        d -= rest;
        if (on) out.push({ op: 'L', x, y });
        i = (i + 1) % list.length;
        rest = list[i] as number;
        on = !on;
        if (on) out.push({ op: 'M', x, y });
        if (++count > MAX_DASHES * 2) return null;
      }
      rest -= d;
      if (on) out.push({ op: 'L', x: tx, y: ty });
    }
  }
  return out;
}

/** Twice the signed area of closed commands, curves included. */
export function area(cmds: readonly PathCommand[]): number {
  return subpaths(cmds).reduce((sum, sub) => sum + area2(pieces(sub)), 0);
}

/**
 * The rectangle with round corners that one closed subpath draws, as drawing programs write
 * frames: its box and the radius of each corner from the top left, clockwise. Null when it is
 * another shape.
 */
export function roundedRectOf(
  cmds: readonly PathCommand[],
): { radii: [number, number, number, number] } | null {
  const b = pathBounds(cmds);
  const subs = subpaths(cmds);
  if (b === null || subs.length !== 1 || !(b.width > 0 && b.height > 0)) return null;
  const tol = Math.max(b.width, b.height) / 1000;
  const anchors = cmds.filter((c): c is Exclude<PathCommand, { op: 'Z' }> => c.op !== 'Z');
  const [right, bottom] = [b.x + b.width, b.y + b.height];
  // Every anchor lies on an edge; the nearest ones to a corner are its radius away from it.
  if (
    !anchors.every(
      (a) =>
        Math.min(
          Math.abs(a.x - b.x),
          Math.abs(a.x - right),
          Math.abs(a.y - b.y),
          Math.abs(a.y - bottom),
        ) <= tol,
    )
  )
    return null;
  const radii = [
    [b.x, b.y],
    [right, b.y],
    [right, bottom],
    [b.x, bottom],
  ].map(([cx, cy]) => {
    const along = (edge: 'x' | 'y', at: number, from: number): number =>
      Math.min(
        ...anchors
          .filter((a) => Math.abs(a[edge] - at) <= tol)
          .map((a) => Math.abs((edge === 'x' ? a.y : a.x) - from)),
      );
    const [rx, ry] = [
      along('y', cy as number, cx as number),
      along('x', cx as number, cy as number),
    ];
    return Math.abs(rx - ry) <= tol * 2 + Math.max(rx, ry) * 0.02 ? (rx + ry) / 2 : Infinity;
  }) as [number, number, number, number];
  if (!radii.every(Number.isFinite)) return null;
  const want = b.width * b.height - (1 - Math.PI / 4) * radii.reduce((s, r) => s + r * r, 0);
  return Math.abs(Math.abs(area(cmds)) / 2 - want) <= 0.01 * b.width * b.height ? { radii } : null;
}

/** The rectangle closed commands draw, if they draw one along the axes: `[x, y, width, height]`. */
export function rectOf(cmds: readonly PathCommand[]): [number, number, number, number] | null {
  const pts: [number, number][] = [];
  for (const c of cmds) {
    if (c.op === 'Z') continue;
    if (c.op !== 'M' && c.op !== 'L') return null;
    if (c.op === 'M' && pts.length > 0) return null;
    const last = pts[pts.length - 1];
    if (last === undefined || last[0] !== c.x || last[1] !== c.y) pts.push([c.x, c.y]);
  }
  const first = pts[0];
  if (pts.length === 5 && first && pts[4]?.[0] === first[0] && pts[4][1] === first[1]) pts.pop();
  if (pts.length !== 4) return null;
  const xs = [...new Set(pts.map((p) => p[0]))];
  const ys = [...new Set(pts.map((p) => p[1]))];
  if (xs.length !== 2 || ys.length !== 2) return null;
  for (let i = 0; i < 4; i++) {
    const a = pts[i] as [number, number];
    const b = pts[(i + 1) % 4] as [number, number];
    if ((a[0] === b[0]) === (a[1] === b[1])) return null;
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return [x, y, Math.max(...xs) - x, Math.max(...ys) - y];
}
