/**
 * SVG gradients as paints of a node box (02 § 2.6.2). A linear gradient keeps its direction and
 * its exact color positions; a radial one is exact when the box has the proportions of its
 * ellipse, so `radialBox` gives a box that does.
 */
import { hexOf, hrefOf, lengthOf, readColor, type Rgba } from './css';
import { mul, parseTransform, type Mat } from './shapes';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GradientStop {
  at: number;
  color: Rgba;
}

/** A gradient in the coordinates of the drawing. */
export type SvgGradient =
  | {
      kind: 'linear';
      /** Where the color is `at` 0, and 1 px further per unit of `dir`. */
      from: readonly [number, number];
      /** Unit vector across the color bands. */
      dir: readonly [number, number];
      length: number;
      stops: readonly GradientStop[];
    }
  | {
      kind: 'radial';
      center: readonly [number, number];
      rx: number;
      ry: number;
      stops: readonly GradientStop[];
    };

const apply = (m: Mat, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

/** Attributes of a gradient, with the ones it takes over from others (`href`). */
function chain(
  doc: Document,
  el: Element,
): { attr(name: string): string | null; stops: Element[] } {
  const list: Element[] = [];
  let at: Element | null = el;
  while (at && !list.includes(at) && list.length < 8) {
    list.push(at);
    const href: string = hrefOf(at);
    at = href.startsWith('#') ? doc.getElementById(href.slice(1)) : null;
  }
  return {
    attr: (name) => list.find((e) => e.hasAttribute(name))?.getAttribute(name) ?? null,
    stops:
      list
        .map((e) => [...e.children].filter((c) => c.localName === 'stop'))
        .find((s) => s.length > 0) ?? [],
  };
}

export interface GradientContext {
  doc: Document;
  /** A style property of an element: attribute, style sheet or `style`. */
  style(el: Element, name: string): string | undefined;
  /** `currentColor` where the gradient is used. */
  currentColor: string;
  alpha: number;
  warn(text: string): void;
}

/**
 * Reads a `linearGradient` or `radialGradient` for a shape: `box` is the shape's box and `ctm`
 * its transform into the drawing, both from its own coordinates. One color, when it has only one
 * or no extent; null when it has none.
 */
export function readGradient(
  el: Element,
  box: Box,
  ctm: Mat,
  ctx: GradientContext,
): SvgGradient | string | null {
  const { attr, stops: els } = chain(ctx.doc, el);
  const stops: GradientStop[] = [];
  for (const s of els) {
    const offset = s.getAttribute('offset') ?? '0';
    const at = Math.min(
      1,
      Math.max(0, parseFloat(offset) / (offset.trim().endsWith('%') ? 100 : 1)),
    );
    let color = ctx.style(s, 'stop-color') ?? 'black';
    if (color.toLowerCase() === 'currentcolor') color = ctx.currentColor;
    const opacity = lengthOf(ctx.style(s, 'stop-opacity'), 1) ?? 1;
    const c = readColor(color) ?? [0, 0, 0, color === 'transparent' ? 0 : 1];
    stops.push({
      at: Math.max(Number.isFinite(at) ? at : 0, stops[stops.length - 1]?.at ?? 0),
      color: [c[0], c[1], c[2], Math.min(1, c[3] * opacity * ctx.alpha)],
    });
  }
  const last = stops[stops.length - 1];
  if (last === undefined) return null;
  if (stops.length === 1) return hexOf(last.color);
  const units = attr('gradientUnits') === 'userSpaceOnUse';
  const spread = attr('spreadMethod');
  if (spread === 'repeat' || spread === 'reflect')
    ctx.warn('Repeating gradients are imported without the repetition');
  const base: Mat = units ? ctm : mul(ctm, [box.width, 0, 0, box.height, box.x, box.y]);
  const m = mul(base, parseTransform(attr('gradientTransform')));
  const at = (name: string, fallback: number): number => {
    const v = attr(name);
    const whole = units ? (name.includes('y') ? box.height : box.width) : 1;
    return lengthOf(v, whole) ?? fallback;
  };
  if (el.localName === 'linearGradient') {
    const [x1, y1] = [at('x1', 0), at('y1', 0)];
    const [x2, y2] = [at('x2', units ? box.width : 1), at('y2', 0)];
    if (x1 === x2 && y1 === y2) return hexOf(last.color);
    const from = apply(m, x1, y1);
    const to = apply(m, x2, y2);
    // The bands run across the gradient line in the gradient's own space, and stay bands.
    const [bx, by] = [-(y2 - y1), x2 - x1];
    const band = [m[0] * bx + m[2] * by, m[1] * bx + m[3] * by] as const;
    const size = Math.hypot(band[0], band[1]);
    if (!(size > 0)) return hexOf(last.color);
    let dir: [number, number] = [band[1] / size, -band[0] / size];
    let length = (to[0] - from[0]) * dir[0] + (to[1] - from[1]) * dir[1];
    if (length < 0) {
      dir = [-dir[0], -dir[1]];
      length = -length;
    }
    return length > 0 ? { kind: 'linear', from, dir, length, stops } : hexOf(last.color);
  }
  const r = at('r', units ? Math.hypot(box.width, box.height) / Math.SQRT2 / 2 : 0.5);
  if (!(r > 0)) return hexOf(last.color);
  const [cx, cy] = [at('cx', units ? box.width / 2 : 0.5), at('cy', units ? box.height / 2 : 0.5)];
  const [fx, fy] = [at('fx', cx), at('fy', cy)];
  if (Math.hypot(fx - cx, fy - cy) > r * 0.01)
    ctx.warn('Radial gradients are imported without their own focal point');
  const turned = Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-6 * Math.abs(m[0] * m[3] - m[1] * m[2]);
  const swapped = Math.abs(m[0]) < 1e-9 && Math.abs(m[3]) < 1e-9;
  let rx = r * Math.hypot(m[0], m[2]);
  let ry = r * Math.hypot(m[1], m[3]);
  const slanted = !swapped && (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9);
  if (slanted && (turned || Math.abs(Math.hypot(m[0], m[1]) - Math.hypot(m[2], m[3])) > 1e-6)) {
    rx = ry = r * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    ctx.warn('Slanted oval gradients are imported as round ones');
  }
  return { kind: 'radial', center: apply(m, cx, cy), rx, ry, stops };
}

/** The smallest box around `box` with the proportions of a radial gradient. */
export function radialBox(box: Box, g: { rx: number; ry: number }): Box {
  const k = Math.max(box.width / g.rx, box.height / g.ry);
  const [width, height] = [k * g.rx, k * g.ry];
  return {
    x: box.x - (width - box.width) / 2,
    y: box.y - (height - box.height) / 2,
    width,
    height,
  };
}

const round = (v: number, n: number): number => Math.round(v * 10 ** n) / 10 ** n + 0;

function mix(a: GradientStop, b: GradientStop, at: number): Rgba {
  const k = b.at > a.at ? (at - a.at) / (b.at - a.at) : 1;
  return [0, 1, 2, 3].map((i) => {
    const [p, q] = [a.color[i] as number, b.color[i] as number];
    return p + (q - p) * k;
  }) as unknown as Rgba;
}

/** Stops moved by `at → offset + at · scale` and cut to 0…1. */
function fitStops(
  stops: readonly GradientStop[],
  offset: number,
  scale: number,
): { at: number; color: string }[] {
  const moved = stops.map((s) => ({ at: offset + s.at * scale, color: s.color }));
  const colorAt = (t: number): Rgba => {
    const i = moved.findIndex((s) => s.at > t);
    if (i === 0) return (moved[0] as GradientStop).color;
    if (i < 0) return (moved[moved.length - 1] as GradientStop).color;
    return mix(moved[i - 1] as GradientStop, moved[i] as GradientStop, t);
  };
  const inside = moved.filter((s) => s.at > 1e-4 && s.at < 1 - 1e-4);
  const ends = [
    { at: 0, color: colorAt(0) },
    { at: 1, color: colorAt(1) },
  ];
  return [ends[0]!, ...inside, ends[1]!].map((s) => ({
    at: round(s.at, 4),
    color: hexOf(s.color),
  }));
}

/** A gradient as a paint of the node box `box` (both in the same coordinates). */
export function paintFor(g: SvgGradient, box: Box): Record<string, unknown> {
  const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
  if (g.kind === 'linear') {
    const [dx, dy] = g.dir;
    const half = (Math.abs(box.width * dx) + Math.abs(box.height * dy)) / 2 || 0.5;
    // Position of the gradient's own start on the line of the box, which ends at its corners.
    const start = ((g.from[0] - cx) * dx + (g.from[1] - cy) * dy + half) / (2 * half);
    return {
      type: 'linear',
      angle: round((Math.atan2(dy, dx) * 180) / Math.PI, 2),
      stops: fitStops(g.stops, start, g.length / (2 * half)),
    };
  }
  return {
    type: 'radial',
    center: [
      round((g.center[0] - box.x) / box.width, 4),
      round((g.center[1] - box.y) / box.height, 4),
    ],
    radius: round((g.rx / box.width + g.ry / box.height) / 2, 4),
    stops: fitStops(g.stops, 0, 1),
  };
}
