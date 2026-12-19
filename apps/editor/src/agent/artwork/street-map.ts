/**
 * An invented town for navigation pictures (11 § 11.12): blocks that get smaller step by step, the
 * streets between them, and a camera that looks down at any angle. Pure geometry, in px of the
 * picture.
 */
import { noiseFrom, randomFrom } from './random';

export type Point = readonly [number, number];

export interface MapOptions {
  width: number;
  height: number;
  seed: number;
  /** Degrees the camera leans back: 0 looks straight down. */
  tilt: number;
  /** Degrees the street grid is turned. */
  turn: number;
  /** Size of the blocks; 1 = about 70 px wide. */
  scale: number;
  /** Where the car is, px of the picture. */
  center: Point;
}

export interface Street {
  /** 0 = main road, 1 = connecting road, 2 = side street. */
  level: 0 | 1 | 2;
  /** On the ground, before the camera. */
  points: Point[];
}

export interface TownMap {
  streets: Street[];
  /** Outlines of the blocks on the ground, before the camera. */
  blocks: Point[][];
  /** From the ground (and a height above it) into the picture; null behind the camera. */
  project: (u: number, v: number, z?: number) => Point | null;
  /** From the picture onto the ground. */
  ground: (x: number, y: number) => Point;
  /** How large a length on the ground shows `v` px ahead of the car. */
  sizeAt: (v: number) => number;
}

function areaOf(poly: readonly Point[]): number {
  let sum = 0;
  poly.forEach(([x, y], i) => {
    const [a, b] = poly[(i + 1) % poly.length]!;
    sum += x * b - a * y;
  });
  return Math.abs(sum) / 2;
}

/** Cuts a convex shape along the line through `p` with normal `n`: both parts, and the cut. */
function cut(poly: readonly Point[], p: Point, n: Point): [Point[], Point[], Point[]] {
  const a: Point[] = [];
  const b: Point[] = [];
  const edge: Point[] = [];
  const side = (q: Point): number => (q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1];
  poly.forEach((q, i) => {
    const r = poly[(i + 1) % poly.length]!;
    const s = side(q);
    const t = side(r);
    (s >= 0 ? a : b).push(q);
    if (s >= 0 !== t >= 0) {
      const f = s / (s - t);
      const c: Point = [q[0] + (r[0] - q[0]) * f, q[1] + (r[1] - q[1]) * f];
      a.push(c);
      b.push(c);
      edge.push(c);
    }
  });
  return [a, b, edge];
}

export function townMap(o: MapOptions): TownMap {
  const random = randomFrom(o.seed);
  const bend = noiseFrom(o.seed + 1, 2);
  const lean = (Math.min(65, Math.max(0, o.tilt)) * Math.PI) / 180;
  const cos = Math.cos(lean);
  const sin = Math.sin(lean);
  const distance = 1.3 * o.height;
  const [cx, cy] = o.center;

  const project = (u: number, v: number, z = 0): Point | null => {
    const depth = distance + v * sin - z * cos;
    if (depth < distance * 0.08) return null;
    const k = distance / depth;
    return [cx + u * k, cy - (v * cos + z * sin) * k];
  };
  const ground = (x: number, y: number): Point => {
    const up = cy - y;
    const v = (up * distance) / Math.max(distance * cos - up * sin, distance * 0.02);
    return [((x - cx) * (distance + v * sin)) / distance, v];
  };
  const sizeAt = (v: number): number => distance / Math.max(1, distance + v * sin);

  // The part of the ground the picture shows, with a margin.
  const corners = [
    ground(0, 0),
    ground(o.width, 0),
    ground(o.width, o.height),
    ground(0, o.height),
  ];
  const far = Math.min(Math.max(...corners.map((c) => Math.hypot(c[0], c[1]))), 6 * o.width) * 1.15;
  const turn = (o.turn * Math.PI) / 180;
  const start: Point[] = [45, 135, 225, 315].map((deg) => {
    const t = (deg * Math.PI) / 180 + turn;
    return [Math.cos(t) * far * 1.45, Math.sin(t) * far * 1.45];
  });

  const smallest = 4200 * o.scale * o.scale;
  const streets: Street[] = [];
  const blocks: Point[][] = [];
  const amp = 46 * o.scale;
  const freq = 1 / (420 * o.scale);
  const warp = ([x, y]: Point): Point => [
    x + bend(x * freq, y * freq) * amp,
    y + bend(x * freq + 40, y * freq - 70) * amp,
  ];
  const line = (a: Point, b: Point): Point[] => {
    const n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (40 * o.scale)));
    return Array.from({ length: n + 1 }, (_, i): Point => {
      const f = i / n;
      return warp([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
    });
  };

  const visible = (poly: readonly Point[]): boolean => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const [u, v] of poly) {
      const p = project(u, v);
      if (p === null) return true;
      x0 = Math.min(x0, p[0]);
      x1 = Math.max(x1, p[0]);
      y0 = Math.min(y0, p[1]);
      y1 = Math.max(y1, p[1]);
    }
    const m = 80;
    return x1 > -m && y1 > -m && x0 < o.width + m && y0 < o.height + m;
  };

  const split = (poly: Point[], depth: number): void => {
    if (!visible(poly)) return;
    const size = areaOf(poly);
    // Far away, blocks stay larger: as small as near the car they would be a gray mush.
    const v = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    const limit = (smallest * (0.6 + 1.3 * random())) / Math.max(0.2, Math.min(1, sizeAt(v)));
    if (size < limit || depth > 16) {
      blocks.push(poly.flatMap((p, i) => line(p, poly[(i + 1) % poly.length]!).slice(0, -1)));
      return;
    }
    let best = 0;
    let length = 0;
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length]!;
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (l > length) {
        length = l;
        best = i;
      }
    });
    const p = poly[best]!;
    const q = poly[(best + 1) % poly.length]!;
    const f = 0.36 + 0.28 * random();
    // Mostly at right angles; now and then a street that runs across.
    const tip = (random() - 0.5) * (random() < 0.12 ? 1.1 : 0.16);
    const dx = (q[0] - p[0]) / length;
    const dy = (q[1] - p[1]) / length;
    const normal: Point = [
      dx * Math.cos(tip) - dy * Math.sin(tip),
      dx * Math.sin(tip) + dy * Math.cos(tip),
    ];
    const [a, b, edge] = cut(poly, [p[0] + dx * length * f, p[1] + dy * length * f], normal);
    if (edge.length === 2)
      streets.push({
        level: size > smallest * 150 ? 0 : size > smallest * 22 ? 1 : 2,
        points: line(edge[0]!, edge[1]!),
      });
    if (a.length > 2) split(a, depth + 1);
    if (b.length > 2) split(b, depth + 1);
  };
  split(start, 0);
  return { streets, blocks, project, ground, sizeAt };
}

const num = (v: number): string => String(Math.round(v * 10) / 10);

/** A path of straight pieces with corners rounded by `radius` px. */
export function roundedPath(points: readonly Point[], radius: number): string {
  let d = `M${num(points[0]![0])} ${num(points[0]![1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const c = points[i + 1]!;
    const l0 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const l1 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (l0 < 1 || l1 < 1) continue;
    const r = Math.min(radius, l0 / 2, l1 / 2);
    const p0: Point = [b[0] + ((a[0] - b[0]) / l0) * r, b[1] + ((a[1] - b[1]) / l0) * r];
    const p1: Point = [b[0] + ((c[0] - b[0]) / l1) * r, b[1] + ((c[1] - b[1]) / l1) * r];
    d += ` L${num(p0[0])} ${num(p0[1])} Q${num(b[0])} ${num(b[1])} ${num(p1[0])} ${num(p1[1])}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L${num(last[0])} ${num(last[1])}`;
}

/** Which way a route of `roundedPath` bends first, seen from the car. Null if it never does. */
export function firstTurn(route: string): 'left' | 'right' | null {
  const n = [...route.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
  // M start, L to the bend, Q corner, end of the bend.
  const [x0, y0, , , cx, cy, x1, y1] = n;
  if (x1 === undefined || y1 === undefined || !route.includes('Q')) return null;
  const turn = (cx! - x0!) * (y1 - cy!) - (cy! - y0!) * (x1 - cx!);
  return turn > 0 ? 'right' : 'left';
}

/**
 * A route from the car through the town, as SVG path data in px of the picture: straight pieces
 * with round corners, as streets have. Through the given points, or an invented one that leaves
 * the picture at the top.
 */
export function routeFrom(map: TownMap, o: MapOptions, through?: readonly Point[]): string {
  let points: Point[];
  if (through !== undefined && through.length > 0) {
    points = [o.center, ...through];
  } else {
    const random = randomFrom(o.seed + 7);
    const top = Math.min(map.ground(o.center[0], 0)[1], 5 * o.height);
    const side = random() < 0.5 ? 1 : -1;
    const w = o.width * 0.16 * side;
    const turns: Point[] = [
      [0, 0],
      [0, 0.2],
      [-w * (0.8 + random() * 0.4), 0.36],
      [w * 0.2, 0.62],
      [w * (0.6 + random() * 0.8), 0.78],
      [w * 0.9, 1.06],
    ];
    points = turns.map(([u, f]) => map.project(u, f * top) ?? o.center);
  }
  return roundedPath(points, Math.min(o.width, o.height) * 0.07);
}
