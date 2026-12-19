/**
 * Pictures made by rule (11 § 11.12): what a concept needs and shapes cannot draw well, such as a
 * map, a cover or a material. Drawn with canvas 2D, without any library, network or licence. The
 * same options give the same picture.
 */
import { colorAt, type Rgb } from './colors';
import { noiseFrom, randomFrom } from './random';
import { routeFrom, townMap, type MapOptions, type Point } from './street-map';

export const PICTURE_KINDS = [
  'map',
  'landscape',
  'skyline',
  'aurora',
  'rays',
  'dust',
  'brushed',
  'carbon',
] as const;
export type PictureKind = (typeof PICTURE_KINDS)[number];

/** Colors each kind uses if none are given, first to last. */
export const DEFAULT_COLORS: Readonly<Record<PictureKind, readonly string[]>> = {
  map: ['#060B12', '#2A3B4F', '#0B1C2E'],
  landscape: ['#1B1633', '#C2553C', '#FFB36B', '#120D16'],
  skyline: ['#0A1420', '#FFC98A'],
  aurora: ['#030814', '#0B5FA8', '#46E0FF'],
  rays: ['#6A4DFF', '#49C6FF'],
  dust: ['#9FE8FF'],
  brushed: ['#2B2420', '#C98F5E'],
  carbon: ['#0B0C0D', '#1B1D20'],
};

export interface PictureOptions {
  kind: PictureKind;
  width: number;
  height: number;
  seed: number;
  colors: readonly string[];
  /** 0–1: how much of it there is (streets, stars, rays, lit windows). */
  amount: number;
  /** Where it starts from: the car on a map, the sun, the middle of rays. Shares of the size. */
  center: Point;
  tilt: number;
  turn: number;
  scale: number;
  /** Maps: houses as blocks. */
  buildings: boolean;
  /** Maps: the route's corners, px. */
  through?: readonly Point[] | undefined;
}

type Canvas = CanvasRenderingContext2D;

const css = ([r, g, b]: Rgb, a = 1): string =>
  `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${Math.round(a * 1000) / 1000})`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

function trace(g: Canvas, points: readonly (Point | null)[], close = false): void {
  g.beginPath();
  let open = false;
  for (const p of points) {
    if (p === null) {
      open = false;
      continue;
    }
    if (open) g.lineTo(p[0], p[1]);
    else g.moveTo(p[0], p[1]);
    open = true;
  }
  if (close) g.closePath();
}

function radial(g: Canvas, x: number, y: number, r: number, color: Rgb, alpha: number): void {
  const f = g.createRadialGradient(x, y, 0, x, y, r);
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    f.addColorStop(t, css(color, alpha * (1 - t) ** 2 * (1 + 2 * t)));
  }
  g.fillStyle = f;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}

/** Streets of an invented town; returns the route as SVG path data. Colors: land, streets, water. */
function map(g: Canvas, o: PictureOptions, c: readonly Rgb[]): string {
  const [land, road, water] = c as [Rgb, Rgb, Rgb];
  const options: MapOptions = {
    width: o.width,
    height: o.height,
    seed: o.seed,
    tilt: o.tilt,
    turn: o.turn,
    scale: o.scale,
    center: [o.center[0] * o.width, o.center[1] * o.height],
  };
  const town = townMap(options);
  const route = routeFrom(town, options, o.through);
  const random = randomFrom(o.seed + 3);
  const light = land[0] + land[1] + land[2] > 380;
  const on = (points: readonly Point[], z = 0): (Point | null)[] =>
    points.map(([u, v]) => town.project(u, v, z));

  g.fillStyle = css(land);
  g.fillRect(0, 0, o.width, o.height);

  // A river across the far part of the town.
  const bend = noiseFrom(o.seed + 5, 2);
  const top = town.ground(options.center[0], 0)[1];
  const middle = (u: number): number =>
    Math.min(top, 3 * o.height) * 0.72 + bend(u / 700, 3) * 260 * o.scale + u * 0.18;
  const half = (u: number): number => (70 + 40 * bend(u / 300, 9)) * o.scale;
  const river = (edge: number): (Point | null)[] =>
    Array.from({ length: 61 }, (_, i) => {
      const u = ((i - 30) / 30) * o.width * 2.4;
      return town.project(u, middle(u) + edge * half(u));
    });

  const layer = (level: 0 | 1 | 2, width: number, strength: number): void => {
    for (const s of town.streets) {
      if (s.level !== level) continue;
      const mid = s.points[Math.floor(s.points.length / 2)]!;
      const k = Math.min(1.6, town.sizeAt(mid[1]));
      if (k < 0.1) continue;
      trace(g, on(s.points));
      g.lineWidth = Math.max(0.6, width * k * Math.sqrt(o.scale));
      g.strokeStyle = css(mix(land, road, Math.min(1, strength * (0.45 + 0.55 * Math.min(1, k)))));
      g.stroke();
    }
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const much = 0.5 + 0.5 * o.amount;
  if (o.amount > 0.05) layer(2, light ? 4 : 1.5, 0.5 * much);
  layer(1, light ? 7 : 2.4, 0.78 * much);
  trace(g, [...river(-1), ...river(1).reverse()], true);
  g.fillStyle = css(water);
  g.fill();
  layer(0, light ? 11 : 4, much);
  if (o.buildings) {
    const far = [...town.blocks].sort(
      (a, b) => Math.max(...b.map((p) => p[1])) - Math.max(...a.map((p) => p[1])),
    );
    for (const block of far) {
      const n = block.length;
      const m = block.reduce<[number, number]>(
        (s, p) => [s[0] + p[0] / n, s[1] + p[1] / n],
        [0, 0],
      );
      if (town.sizeAt(m[1]) < 0.3) continue;
      if (block.some(([u, v]) => Math.abs(v - middle(u)) < half(u))) continue;
      const tall = (8 + 46 * random() ** 4) * o.scale;
      const inner = block.map(([x, y]): Point => [
        m[0] + (x - m[0]) * 0.7,
        m[1] + (y - m[1]) * 0.7,
      ]);
      const fade = Math.min(1, town.sizeAt(m[1]));
      const wall = light ? mix(land, BLACK, 0.14) : mix(land, road, 0.16);
      const roof = light ? mix(land, WHITE, 0.5) : mix(land, road, 0.34);
      const base = on(inner);
      const high = on(inner, tall);
      for (let i = 0; i < n; i++) {
        const a = base[i]!;
        const b = base[(i + 1) % n]!;
        const p = high[i]!;
        const q = high[(i + 1) % n]!;
        if (a === null || b === null || p === null || q === null) continue;
        trace(g, [a, b, q, p], true);
        g.fillStyle = css(mix(land, wall, fade * (0.6 + 0.4 * (i / n))));
        g.fill();
      }
      trace(g, high, true);
      g.fillStyle = css(mix(land, roof, fade));
      g.fill();
    }
  }

  // The street under the route.
  const under = new Path2D(route);
  g.lineWidth = (light ? 12 : 5) * Math.sqrt(o.scale);
  g.strokeStyle = css(road);
  g.stroke(under);
  return route;
}

/** Sky, sun and ridges one behind the other. Colors: high sky, low sky, sun, ground. */
function landscape(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const [high, low, sun, dark] = c as [Rgb, Rgb, Rgb, Rgb];
  const { width: w, height: h } = o;
  const horizon = h * 0.62;
  const sky = g.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, css(high));
  sky.addColorStop(0.6, css(mix(high, low, 0.6)));
  sky.addColorStop(1, css(mix(low, sun, 0.45)));
  g.fillStyle = sky;
  g.fillRect(0, 0, w, h);
  const x = o.center[0] * w;
  const y = Math.min(o.center[1] * h, horizon);
  radial(g, x, y, w * 0.6, sun, 0.55);
  radial(g, x, y, w * 0.16, mix(sun, WHITE, 0.5), 0.9);
  g.fillStyle = css(mix(sun, WHITE, 0.7));
  g.beginPath();
  g.arc(x, y, Math.min(w, h) * 0.045, 0, 7);
  g.fill();
  const noise = noiseFrom(o.seed, 4);
  const ridges = 4 + Math.round(3 * o.amount);
  for (let i = 0; i < ridges; i++) {
    const t = i / (ridges - 1);
    const base = horizon - h * 0.07 + (h * 1.02 - horizon) * t ** 1.3;
    const tall = h * (0.16 - 0.04 * t);
    const color = mix(mix(low, sun, 0.25), dark, 0.35 + 0.65 * t);
    g.beginPath();
    g.moveTo(0, h);
    for (let px = 0; px <= w; px += 2)
      g.lineTo(px, base - tall * noise((px / w) * (3 + t) + i * 13, i * 7.7));
    g.lineTo(w, h);
    g.closePath();
    const f = g.createLinearGradient(0, base - tall, 0, base + h * 0.25);
    f.addColorStop(0, css(mix(color, sun, 0.28 * (1 - t))));
    f.addColorStop(1, css(mix(color, dark, 0.7)));
    g.fillStyle = f;
    g.fill();
  }
}

/** A town at night on a clear background, its feet at the bottom edge. Colors: houses, windows. */
function skyline(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const [house, lamp] = c as [Rgb, Rgb];
  const { width: w, height: h } = o;
  const random = randomFrom(o.seed);
  for (let row = 0; row < 3; row++) {
    const color = mix(mix(house, lamp, 0.16 - 0.07 * row), BLACK, row * 0.25);
    let x = -20;
    while (x < w) {
      const bw = h * (0.1 + 0.16 * random()) * o.scale;
      // Taller in the middle, like a center of town.
      const middle = Math.exp(-(((x / w - o.center[0]) / 0.28) ** 2));
      const bh = h * (0.16 + 0.22 * random() + 0.5 * middle * random() ** 1.5) * (1 - 0.2 * row);
      const f = g.createLinearGradient(0, h - bh, 0, h);
      f.addColorStop(0, css(color));
      f.addColorStop(1, css(mix(color, lamp, 0.1), 0.75));
      g.fillStyle = f;
      g.fillRect(x, h - bh, bw, bh);
      const step = Math.max(3, h * 0.022);
      for (let wy = h - bh + step; wy < h - step; wy += step * 1.6) {
        for (let wx = x + step * 0.7; wx < x + bw - step; wx += step * 1.3) {
          if (random() > 0.3 * o.amount) continue;
          g.fillStyle = css(lamp, 0.15 + 0.6 * random());
          g.fillRect(wx, wy, step * 0.5, step * 0.6);
        }
      }
      x += bw * (0.8 + 0.5 * random());
    }
  }
}

/** Veils of light. Colors: background, then the light from dark to bright. */
function aurora(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const { width: w, height: h } = o;
  const size = Math.max(w, h);
  const light = c.slice(1);
  g.fillStyle = css(c[0]!);
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'lighter';
  const random = randomFrom(o.seed);
  const noise = noiseFrom(o.seed, 3);
  for (let i = 0; i < 7; i++)
    radial(
      g,
      w * random(),
      h * (0.2 + 0.6 * random()),
      size * (0.25 + 0.3 * random()),
      light[0]!,
      0.2,
    );
  // Lines that follow the same currents lie close together: wide faint ones add up to veils, fine
  // ones on top give them a grain.
  const spin = random() * 6.3;
  const bands = 4;
  const band = Array.from({ length: bands }, (_, i) => ({
    y: (i + 0.5) / bands + 0.12 * (random() - 0.5),
    width: 0.03 + 0.1 * random(),
    strength: i === 1 || i === 2 ? 1 : 0.45,
  }));
  const strand = (width: number, alpha: number, count: number): void => {
    g.lineWidth = Math.max(0.6, width);
    for (let i = 0; i < count; i++) {
      const veil = i % bands;
      const b = band[veil]!;
      const t = random();
      const across = random() + random() - 1;
      let x = w * (-0.2 + 1.2 * t);
      let y = h * (b.y + 0.2 * noise(t * 1.6 + veil * 5, 5) + across * b.width);
      const points: Point[] = [[x, y]];
      for (let k = 0; k < 44; k++) {
        const a = spin * 0.06 + 1.5 * noise((x / size) * 1.6 + veil * 3, (y / size) * 1.6);
        x += Math.cos(a) * size * 0.013;
        y += Math.sin(a) * size * 0.013;
        points.push([x, y]);
      }
      trace(g, points);
      const middle = 1 - Math.abs(across);
      const tone = light[Math.min(light.length - 1, Math.floor(middle ** 2 * light.length))]!;
      g.strokeStyle = css(tone, alpha * b.strength * (0.25 + 0.75 * middle ** 2));
      g.stroke();
    }
  };
  strand(size * 0.045, 0.014, 260);
  strand(size * 0.012, 0.02, 420);
  strand(size / 800, 0.07, Math.round(600 + 2200 * o.amount));
  g.globalCompositeOperation = 'source-over';
}

/** Streaks of light out of a middle, on a clear background. Colors: the streaks. */
function rays(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const { width: w, height: h } = o;
  const random = randomFrom(o.seed);
  const x = o.center[0] * w;
  const y = o.center[1] * h;
  const count = Math.round(60 + 340 * o.amount);
  for (let i = 0; i < count; i++) {
    const a = random() * Math.PI * 2;
    const squash = h / w + 0.35 * (1 - h / w);
    const from = w * (0.16 + 0.26 * random());
    const to = from + w * (0.04 + 0.4 * random() ** 2);
    const p: Point = [x + Math.cos(a) * from, y + Math.sin(a) * from * squash];
    const q: Point = [x + Math.cos(a) * to, y + Math.sin(a) * to * squash];
    const color = c[Math.floor(random() * c.length)]!;
    const alpha = 0.12 + 0.75 * random() ** 3;
    const f = g.createLinearGradient(p[0], p[1], q[0], q[1]);
    f.addColorStop(0, css(color, 0));
    f.addColorStop(0.25, css(color, alpha));
    f.addColorStop(1, css(color, 0));
    g.strokeStyle = f;
    g.lineWidth = Math.max(0.8, (w / 1920) * (0.8 + 2.2 * random() ** 3));
    trace(g, [p, q]);
    g.stroke();
  }
}

/** Sparks and dust in light, on a clear background. Colors: the sparks. */
function dust(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const { width: w, height: h } = o;
  const random = randomFrom(o.seed);
  const count = Math.round(40 + 500 * o.amount);
  for (let i = 0; i < count; i++) {
    const near = random() ** 4;
    const r = (w / 1920) * (0.6 + 5 * near);
    const color = c[Math.floor(random() * c.length)]!;
    radial(
      g,
      random() * w,
      random() * h,
      r * 2.2,
      color,
      (0.25 + 0.6 * random()) * (1 - 0.7 * near),
    );
  }
}

/** Brushed metal with a band of light. Colors: dark, bright. */
function brushed(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const [dark, bright] = c as [Rgb, Rgb];
  const { width: w, height: h } = o;
  const random = randomFrom(o.seed);
  const f = g.createLinearGradient(0, 0, w, 0);
  const at = o.center[0];
  f.addColorStop(0, css(dark));
  f.addColorStop(Math.max(0.01, at - 0.3), css(mix(dark, bright, 0.45)));
  f.addColorStop(at, css(mix(bright, WHITE, 0.25)));
  f.addColorStop(Math.min(0.99, at + 0.3), css(mix(dark, bright, 0.45)));
  f.addColorStop(1, css(dark));
  g.fillStyle = f;
  g.fillRect(0, 0, w, h);
  const lines = Math.round(h * 5);
  for (let i = 0; i < lines; i++) {
    const y = random() * h;
    const x = (random() * 1.4 - 0.4) * w;
    const length = w * (0.15 + 0.8 * random());
    g.fillStyle = css(random() < 0.5 ? BLACK : WHITE, 0.02 + 0.05 * random());
    g.fillRect(x, y, length, 0.5 + random());
  }
}

/** Woven carbon fiber. Colors: the two directions. */
function carbon(g: Canvas, o: PictureOptions, c: readonly Rgb[]): void {
  const [a, b] = c as [Rgb, Rgb];
  const cell = Math.max(3, 8 * o.scale);
  for (let y = 0, row = 0; y < o.height; y += cell, row++) {
    for (let x = 0, col = 0; x < o.width; x += cell, col++) {
      const across = (row + col) % 4 < 2;
      const f = across
        ? g.createLinearGradient(x, y, x, y + cell)
        : g.createLinearGradient(x, y, x + cell, y);
      f.addColorStop(0, css(mix(a, b, across ? 0.95 : 0.35)));
      f.addColorStop(0.5, css(mix(a, b, across ? 0.6 : 0.15)));
      f.addColorStop(1, css(a));
      g.fillStyle = f;
      g.fillRect(x, y, cell + 0.5, cell + 0.5);
    }
  }
}

export interface Picture {
  canvas: HTMLCanvasElement;
  /** Maps: the route as SVG path data in px of the picture. */
  route?: string;
}

export function drawPicture(o: PictureOptions): Picture {
  const canvas = document.createElement('canvas');
  canvas.width = o.width;
  canvas.height = o.height;
  const g = canvas.getContext('2d');
  if (g === null) throw new Error('This browser cannot draw a 2D canvas');
  const fallback = DEFAULT_COLORS[o.kind];
  const count = Math.max(fallback.length, o.colors.length);
  const colors = Array.from({ length: count }, (_, i) => colorAt(o.colors[i] ?? fallback[i]!));
  if (o.kind === 'map') return { canvas, route: map(g, o, colors) };
  const draw = { landscape, skyline, aurora, rays, dust, brushed, carbon }[o.kind];
  // `rays` and `dust` pick any of the colors: only the ones given.
  const own = o.colors.length > 0 && (o.kind === 'rays' || o.kind === 'dust');
  draw(g, o, own ? colors.slice(0, o.colors.length) : colors);
  return { canvas };
}
