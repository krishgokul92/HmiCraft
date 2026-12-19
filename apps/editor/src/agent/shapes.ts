/**
 * Path data from a short description (11 § 11.4 `$path`): dials, scales, rings and curves are
 * hundreds of numbers, which a model would have to write one by one. In an edit, `{"$path": …}`
 * stands for the SVG path data it describes; the project gets the plain text.
 *
 * Angles are degrees clockwise from 12 o'clock, like `arc`.
 */
import { isJsonObject, type JsonObject, type JsonValue } from '@hmicraft/model';

type Vec = readonly [number, number];

/** Arguments of every shape: name → allowed? Others are refused, so a typo is found. */
const ARGS: Readonly<Record<string, readonly string[]>> = {
  marks: [
    'count',
    'center',
    'radius',
    'from',
    'to',
    'squash',
    'twist',
    'bend',
    'start',
    'end',
    'height',
    'lean',
    'width',
    'skip',
  ],
  dots: ['count', 'center', 'radius', 'from', 'to', 'squash', 'start', 'end', 'size', 'skip'],
  ring: ['center', 'radius', 'width', 'offset'],
  arc: ['center', 'radius', 'from', 'to'],
  line: ['points', 'smooth', 'round', 'base'],
};

const MAX_COUNT = 500;

class Reader {
  constructor(private readonly o: JsonObject) {}

  number(key: string, fallback?: number): number {
    const v = this.o[key];
    if (v === undefined && fallback !== undefined) return fallback;
    if (typeof v !== 'number' || !Number.isFinite(v))
      throw new Error(`$path: "${key}" is a number${v === undefined ? ' and is missing' : ''}`);
    return v;
  }

  has(key: string): boolean {
    return this.o[key] !== undefined;
  }

  /** `[x, y]`, or one number for both. */
  pair(key: string, fallback?: Vec): Vec {
    const v = this.o[key];
    if (v === undefined && fallback !== undefined) return fallback;
    if (typeof v === 'number') return [v, v];
    if (Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number'))
      return v as unknown as Vec;
    throw new Error(
      `$path: "${key}" is [number, number]${v === undefined ? ' and is missing' : ''}`,
    );
  }

  count(): number {
    const n = this.number('count');
    if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT)
      throw new Error(`$path: "count" is a whole number from 1 to ${MAX_COUNT}`);
    return n;
  }
}

/** Writes numbers as short as the size of the drawing allows. */
type Write = (x: number, y: number) => string;

const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Places `i` of `count` along an arc or a line: position at a share of the mark's length. */
function track(r: Reader, count: number): (i: number, length: number, side: number) => Vec {
  const f = (i: number): number => (count === 1 ? 0.5 : i / (count - 1));
  if (r.has('start') || r.has('end')) {
    const a = r.pair('start');
    const b = r.pair('end');
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const along: Vec = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const height = r.number('height', 0);
    const lean = r.number('lean', 0);
    // Marks stand on the line: to its left side, which is up for a line to the right.
    return (i, length, side) => {
      const t = f(i);
      const move = lean * length + side;
      return [
        a[0] + (b[0] - a[0]) * t + along[0] * move + along[1] * height * length,
        a[1] + (b[1] - a[1]) * t + along[1] * move - along[0] * height * length,
      ];
    };
  }
  const c = r.pair('center');
  const [r0, r1] = r.pair('radius');
  const from = r.number('from', 0);
  const to = r.number('to', count > 1 ? 360 - 360 / count : 0);
  const squash = r.number('squash', 1);
  const twist = r.number('twist', 0);
  const bend = r.number('bend', 0);
  return (i, length, side) => {
    const radius = r0 + (r1 - r0) * length;
    // `side` is a distance across the mark; along the circle it is an angle.
    const angle =
      rad(from + (to - from) * f(i) + twist * length + bend * 4 * length * (1 - length)) +
      (radius > 0 ? side / radius : 0);
    return [c[0] + radius * Math.sin(angle), c[1] - radius * squash * Math.cos(angle)];
  };
}

function marks(r: Reader, p: Write): string {
  const count = r.count();
  const at = track(r, count);
  const skip = r.number('skip', 0);
  const curved = r.number('bend', 0) !== 0 || (r.number('twist', 0) !== 0 && r.has('width'));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    if (skip > 0 && i % skip === 0) continue;
    // The point that makes a quadratic curve pass through the middle of the mark.
    const through = (side0: number, side1: number): string => {
      const a = at(i, 0, side0);
      const m = at(i, 0.5, (side0 + side1) / 2);
      const b = at(i, 1, side1);
      return p(2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2);
    };
    const to = (length: number, side: number, control: string): string =>
      curved ? `Q${control} ${p(...at(i, length, side))}` : `L${p(...at(i, length, side))}`;
    if (!r.has('width')) {
      out.push(`M${p(...at(i, 0, 0))} ${to(1, 0, through(0, 0))}`);
      continue;
    }
    const [w0, w1] = r.pair('width');
    out.push(
      `M${p(...at(i, 0, -w0 / 2))} ${to(1, -w1 / 2, through(-w0 / 2, -w1 / 2))} L${p(...at(i, 1, w1 / 2))} ${to(0, w0 / 2, through(w0 / 2, w1 / 2))} Z`,
    );
  }
  return out.join(' ');
}

const ellipse = (c: Vec, rx: number, ry: number, sweep: 0 | 1, p: Write): string =>
  `M${p(c[0] - rx, c[1])} A${p(rx, ry)} 0 1 ${sweep} ${p(c[0] + rx, c[1])} A${p(rx, ry)} 0 1 ${sweep} ${p(c[0] - rx, c[1])} Z`;

function dots(r: Reader, p: Write): string {
  const count = r.count();
  const at = track(r, count);
  const size = r.number('size') / 2;
  const skip = r.number('skip', 0);
  const out: string[] = [];
  for (let i = 0; i < count; i++)
    if (!(skip > 0 && i % skip === 0)) out.push(ellipse(at(i, 0, 0), size, size, 1, p));
  return out.join(' ');
}

function line(r: Reader, o: JsonObject, p: Write): string {
  const raw = o['points'];
  if (
    !Array.isArray(raw) ||
    raw.length < 2 ||
    !raw.every((q) => Array.isArray(q) && q.length === 2 && q.every((n) => typeof n === 'number'))
  )
    throw new Error('$path: "points" is a list of at least two [x, y]');
  const points = raw as unknown as Vec[];
  let d = `M${p(...points[0]!)}`;
  if (o['smooth'] === true) {
    // Monotone in x, so a chart never swings past its values.
    const slope = (i: number): number => {
      const a = points[i - 1];
      const b = points[i]!;
      const c = points[i + 1];
      if (a === undefined || c === undefined) return 0;
      const s0 = (b[1] - a[1]) / (b[0] - a[0] || 1);
      const s1 = (c[1] - b[1]) / (c[0] - b[0] || 1);
      return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1);
    };
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!;
      const b = points[i]!;
      const h = (b[0] - a[0]) / 3;
      d += ` C${p(a[0] + h, a[1] + h * slope(i - 1))} ${p(b[0] - h, b[1] - h * slope(i))} ${p(...b)}`;
    }
  } else {
    const round = r.number('round', 0);
    for (let i = 1; i < points.length; i++) {
      const b = points[i]!;
      const a = points[i - 1]!;
      const c = points[i + 1];
      const l0 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const l1 = c === undefined ? 0 : Math.hypot(c[0] - b[0], c[1] - b[1]);
      const k = Math.min(round, l0 / 2, l1 / 2);
      if (c === undefined || k <= 0) {
        d += ` L${p(...b)}`;
        continue;
      }
      d += ` L${p(b[0] + ((a[0] - b[0]) / l0) * k, b[1] + ((a[1] - b[1]) / l0) * k)} Q${p(...b)} ${p(b[0] + ((c[0] - b[0]) / l1) * k, b[1] + ((c[1] - b[1]) / l1) * k)}`;
    }
  }
  if (r.has('base')) {
    const base = r.number('base');
    d += ` L${p(points[points.length - 1]![0], base)} L${p(points[0]![0], base)} Z`;
  }
  return d;
}

function shape(v: JsonValue, p: Write): string {
  if (!isJsonObject(v)) throw new Error('$path: expected an object with "shape"');
  const kind = v['shape'];
  const allowed = typeof kind === 'string' && Object.hasOwn(ARGS, kind) ? ARGS[kind] : undefined;
  if (allowed === undefined)
    throw new Error(`$path: "shape" is one of ${Object.keys(ARGS).join(', ')}`);
  for (const key of Object.keys(v))
    if (key !== 'shape' && !allowed.includes(key))
      throw new Error(
        `$path: ${String(kind)} does not take "${key}" (it takes ${allowed.join(', ')})`,
      );
  const r = new Reader(v);
  switch (kind) {
    case 'marks':
      return marks(r, p);
    case 'dots':
      return dots(r, p);
    case 'ring': {
      const c = r.pair('center');
      const [rx, ry] = r.pair('radius');
      const [side, top] = r.pair('width');
      const [dx, dy] = r.pair('offset', [0, 0]);
      const inner: Vec = [c[0] + dx, c[1] + dy];
      return `${ellipse(c, rx, ry, 1, p)} ${ellipse(inner, rx - side, ry - top, 0, p)}`;
    }
    case 'arc': {
      const c = r.pair('center');
      const [rx, ry] = r.pair('radius');
      const from = r.number('from');
      const to = r.number('to');
      const at = (deg: number): string =>
        p(c[0] + rx * Math.sin(rad(deg)), c[1] - ry * Math.cos(rad(deg)));
      const sweep = to >= from ? 1 : 0;
      const span = Math.min(359.99, Math.abs(to - from));
      // Two pieces, so that no piece is longer than half a turn.
      const middle = from + (span / 2) * (sweep === 1 ? 1 : -1);
      const end = from + span * (sweep === 1 ? 1 : -1);
      return `M${at(from)} A${p(rx, ry)} 0 0 ${sweep} ${at(middle)} A${p(rx, ry)} 0 0 ${sweep} ${at(end)}`;
    }
    default:
      return line(r, v, p);
  }
}

/** The path data of one shape or a list of shapes. Throws with a message for the agent. */
export function pathFrom(v: JsonValue): string {
  const list = Array.isArray(v) ? v : [v];
  // Small drawings, such as symbols on a grid of 24, need another decimal.
  const largest = Math.max(
    0,
    ...[...JSON.stringify(v).matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Math.abs(Number(m[0]))),
  );
  const k = largest > 200 ? 10 : 100;
  const n = (x: number): string => {
    const t = Math.round(x * k) / k;
    return String(Object.is(t, -0) ? 0 : t);
  };
  return list.map((s) => shape(s, (x, y) => `${n(x)} ${n(y)}`)).join(' ');
}

/** A copy of a value in which every `{"$path": …}` is the path data it describes. */
export function expandPaths<T>(value: T): T {
  if (Array.isArray(value)) return value.map(expandPaths) as T;
  if (typeof value !== 'object' || value === null) return value;
  const o = value as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length === 1 && keys[0] === '$path') return pathFrom(o['$path'] as JsonValue) as T;
  return Object.fromEntries(keys.map((key) => [key, expandPaths(o[key])])) as T;
}
