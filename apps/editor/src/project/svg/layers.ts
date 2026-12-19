/**
 * SVG layers (01 § 1.6, 02 § 2.6, 07 § 7.11): reads an SVG file into a tree of nodes that looks
 * like the drawing and keeps its groups, names, gradients, texts and pictures, so every part can
 * be moved, colored, bound and animated.
 *
 * The file is untrusted input (09 § 9.7): it is parsed with `DOMParser` (an inert document: no
 * scripts run, nothing loads) and only geometry and presentation is read. Limits:
 * `SVG_MAX_BYTES`, `SVG_MAX_ELEMENTS` elements (also those `use` repeats), `SVG_MAX_DEPTH`
 * nesting levels and `MAX_PATH_COMMANDS` path commands in all.
 *
 * - `g`, `a`, `svg`, `switch`, `use` and `symbol` → `group`, boxed around what is in it.
 *   Transforms go into the geometry, so every node stands straight at its place.
 * - `rect` and `ellipse`/`circle` → `rect` and `ellipse` where those can draw them, all other
 *   shapes → `path`. `fill-rule: evenodd` subpaths are turned for the nonzero rule.
 * - `text` → `text` nodes, one per line; `image` (embedded PNG, JPEG, WebP) → `image`.
 * - Clip paths and masks that are one rectangle, rounded or not, or a circle → a group that
 *   clips. Blur, shadows without an offset (as glow) and the shadows of rectangles are kept.
 * - What cannot be kept is listed in `warnings`.
 */
import {
  MAX_PATH_COMMANDS,
  formatPathData,
  parsePathData,
  pathBounds,
  transformPath,
  type PathCommand,
} from '@hmicraft/schema';
import { SVG_MAX_BYTES, svgIntrinsicSize, svgViewBox } from '@hmicraft/vector';

import {
  StyleSheet,
  declarationsOf,
  hexOf,
  hrefOf,
  lengthOf,
  readColor,
  resolveVar,
  type Rgba,
} from './css';
import { paintFor, radialBox, readGradient, type Box, type SvgGradient } from './paint';
import {
  area,
  dashed,
  ellipseCommands,
  evenOddToNonzero,
  mul,
  numbers,
  parseTransform,
  pointsCommands,
  rectCommands,
  rectOf,
  reverseSubpath,
  roundedRectOf,
  subpaths,
  type Mat,
} from './shapes';

/** Most elements read from one file. */
export const SVG_MAX_ELEMENTS = 10_000;
/** Deepest element nesting read. */
export const SVG_MAX_DEPTH = 64;
/** More nodes than this are slow to work with. */
const MANY_NODES = 1500;

export interface SvgLayer {
  type: 'group' | 'path' | 'rect' | 'ellipse' | 'text' | 'image';
  /** An identifier, not yet unique in the document it goes to. */
  name: string;
  /** Named in the file (`id` or a layer name), not after its shape. */
  named: boolean;
  props: Record<string, unknown>;
  children?: SvgLayer[];
  /** `image`: its place in `images`; the importer sets `source`. */
  image?: number;
}

export interface SvgImage {
  name: string;
  bytes: Uint8Array;
}

export interface SvgLayers {
  /** Size of the drawing. */
  width: number;
  height: number;
  layers: SvgLayer[];
  images: SvgImage[];
  /** Font families the texts ask for. */
  fonts: string[];
  /** Nodes in all. */
  count: number;
  warnings: string[];
}

/** Inherited properties (SVG's initial values at the root). */
const INHERITED: Readonly<Record<string, string>> = {
  fill: 'black',
  'fill-opacity': '1',
  'fill-rule': 'nonzero',
  stroke: 'none',
  'stroke-opacity': '1',
  'stroke-width': '1',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-dasharray': 'none',
  'stroke-dashoffset': '0',
  color: 'black',
  visibility: 'visible',
  'font-family': '',
  'font-size': '16',
  'font-weight': '400',
  'font-style': 'normal',
  'letter-spacing': '0',
  'text-anchor': 'start',
};
const PRESENTATION = [
  ...Object.keys(INHERITED),
  'opacity',
  'display',
  'mix-blend-mode',
  'clip-path',
  'mask',
  'filter',
  'stop-color',
  'stop-opacity',
  'flood-color',
  'flood-opacity',
  'marker-start',
  'marker-mid',
  'marker-end',
];

type Style = Readonly<Record<string, string>>;

/** A layer with its box in the coordinates of the drawing. */
interface Placed {
  layer: SvgLayer;
  box: Box;
  /** Its mask was cut into its outline. */
  holes?: boolean;
}

/** What a clip path or mask shows: a box with round corners. */
interface Clip {
  box: Box;
  /** One radius, or one per corner from the top left, clockwise. */
  radius: number | readonly [number, number, number, number];
}

interface Named {
  name: string;
  named: boolean;
}

/** How a shape is painted, gradients in the coordinates of the drawing. */
interface Look {
  fill: string | SvgGradient | null;
  stroke: string | SvgGradient | null;
  strokeWidth: number;
  cap: string;
  join: string;
}

const SKIP_SILENTLY = new Set([
  'defs',
  'title',
  'desc',
  'metadata',
  'linearGradient',
  'radialGradient',
  'pattern',
  'symbol',
  'marker',
  'clipPath',
  'mask',
  'filter',
  'style',
  'namedview',
]);

/** First baseline of a text block below its top, in font sizes, at line height 1.2 (05 § 5.4.4). */
const BASELINE = 0.964;

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

const point = (m: Mat, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
];

const shift = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];

/** The id in `url(#id)`. */
const urlOf = (value: string | undefined): string | undefined =>
  /^url\(\s*['"]?#([^)'"]+)/i.exec((value ?? '').trim())?.[1];

const isRadial = (p: string | SvgGradient | null): p is Extract<SvgGradient, { kind: 'radial' }> =>
  typeof p === 'object' && p?.kind === 'radial';

const asPaint = (p: string | SvgGradient | null, box: Box): unknown =>
  p === null || typeof p === 'string' ? p : paintFor(p, box);

function union(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

/** Writes a layer's place and size, relative to its parent, in front of its other props. */
function setBox(layer: SvgLayer, box: Box, parent: { x: number; y: number }): void {
  const place: Record<string, unknown> = { x: r3(box.x - parent.x), y: r3(box.y - parent.y) };
  if (layer.type === 'text') {
    place['width'] = layer.props['width'];
    place['height'] = 'hug';
  } else {
    place['width'] = r3(Math.max(box.width, 0.001));
    place['height'] = r3(Math.max(box.height, 0.001));
  }
  const rest = Object.entries(layer.props).filter(([k]) => !(k in place));
  layer.props = { ...place, ...Object.fromEntries(rest) };
}

/** Puts layers into a group around them, or around what a clip shows of them. */
function wrap(layer: SvgLayer, inside: readonly Placed[], clip: Clip | null): Placed {
  const box = clip?.box ?? union(inside.map((p) => p.box));
  if (clip !== null) {
    layer.props['clip'] = true;
    const { radius } = clip;
    if (typeof radius !== 'number') layer.props['cornerRadius'] = radius.map(r3);
    else if (radius > 0) layer.props['cornerRadius'] = r3(radius);
  }
  for (const p of inside) setBox(p.layer, p.box, box);
  layer.children = inside.map((p) => p.layer);
  return { layer, box };
}

/** `xMidYMid meet`: a view box fitted into a size and centered. */
function fitViewBox(vb: readonly [number, number, number, number], w: number, h: number): Mat {
  const s = Math.min(w / vb[2], h / vb[3]);
  return [s, 0, 0, s, (w - vb[2] * s) / 2 - vb[0] * s, (h - vb[3] * s) / 2 - vb[1] * s];
}

/** A layer name as an identifier: "Left needle 2" → `leftNeedle2`. Empty when nothing is left. */
export function layerName(text: string): string {
  // Illustrator writes other characters as _x20_; a copy gets a number like _00000123_.
  const plain = text
    .replace(/_x([0-9a-f]{2,4})_/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/_0{3,}\d+_$/, '');
  const name = plain
    .replace(/[^A-Za-z0-9]+(.)?/g, (_m, c: string | undefined) => (c ? c.toUpperCase() : ''))
    .replace(/^./, (c) => c.toLowerCase());
  if (name === '') return '';
  return /^[0-9]/.test(name) ? `layer${name}` : name;
}

/** The clip a path makes when it is a rectangle, with round corners or not. */
function cornersOf(geo: readonly PathCommand[], box: Box): Clip | null {
  if (rectOf(geo) !== null) return { box, radius: 0 };
  const radii = roundedRectOf(geo)?.radii;
  if (radii === undefined) return null;
  const even = Math.max(...radii) - Math.min(...radii) < 0.01 * Math.max(box.width, box.height);
  return { box, radius: even ? radii.reduce((a, b) => a + b, 0) / 4 : radii };
}

class Reader {
  readonly warnings = new Set<string>();
  readonly images: SvgImage[] = [];
  readonly fonts = new Set<string>();
  private readonly sheet = new StyleSheet();
  private readonly vars = new Map<string, string>();
  private readonly imageAt = new Map<string, number | null>();
  private elements = 0;
  private commands = 0;
  /** Elements being repeated by `use`, so one cannot repeat itself. */
  private readonly using: Element[] = [];

  /**
   * `size`: the drawing as it comes out; `view`: the same in the units of the file, which
   * percentages refer to.
   */
  constructor(
    private readonly doc: Document,
    private readonly size: { width: number; height: number },
    private readonly view: { width: number; height: number },
  ) {
    for (const s of Array.from(doc.getElementsByTagName('style'))) {
      const css = s.textContent ?? '';
      this.sheet.add(css);
      for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g))
        this.vars.set((m[1] as string).toLowerCase(), (m[2] as string).trim());
    }
    const skipped = this.sheet.skipped[0];
    if (skipped !== undefined)
      this.warn(`Some style rules are too complex and were left out (${skipped})`);
  }

  warn(text: string): void {
    if (this.warnings.size < 20) this.warnings.add(text);
  }

  read(root: Element, base: Mat): Placed[] {
    return this.children(root, base, this.styled(this.declared(root), INHERITED), 0);
  }

  // ---- style -----------------------------------------------------------------------------------

  /** What an element says about its looks: attributes, then style sheets, then `style`. */
  private declared(el: Element): Map<string, string> {
    const out = new Map<string, string>();
    for (const name of PRESENTATION) {
      const v = el.getAttribute(name);
      if (v !== null) out.set(name, v.trim());
    }
    for (const decl of this.sheet.match(el)) for (const [k, v] of decl) out.set(k, v);
    const style = el.getAttribute('style');
    if (style) for (const [k, v] of declarationsOf(style)) out.set(k, v);
    for (const [k, v] of out) if (v.startsWith('var(')) out.set(k, resolveVar(v, this.vars));
    return out;
  }

  private styled(own: ReadonlyMap<string, string>, parent: Style): Style {
    const out: Record<string, string> = { ...parent };
    for (const k of Object.keys(INHERITED)) {
      const v = own.get(k);
      if (v === undefined || v === 'inherit') continue;
      if (k === 'font-size') {
        const size = lengthOf(v, Number(parent[k]), Number(parent[k]));
        if (size !== null) out[k] = String(size);
      } else out[k] = v;
    }
    return out;
  }

  /** A fill or stroke: a color, a gradient in the drawing's coordinates, or null for none. */
  private paint(
    value: string,
    alpha: number,
    style: Style,
    box: Box,
    ctm: Mat,
  ): string | SvgGradient | null {
    const v = value.trim();
    if (v.toLowerCase() === 'currentcolor')
      return this.paint(style['color'] ?? 'black', alpha, { ...style, color: 'black' }, box, ctm);
    const id = urlOf(v);
    if (id !== undefined) {
      const el = this.doc.getElementById(id);
      if (el?.localName === 'linearGradient' || el?.localName === 'radialGradient')
        return readGradient(el, box, ctm, {
          doc: this.doc,
          style: (e, name) => this.declared(e).get(name),
          currentColor: style['color'] ?? 'black',
          alpha,
          warn: (t) => this.warn(t),
        });
      if (el) this.warn('Pattern fills are only imported when they are one picture');
      const fallback = v.slice(v.indexOf(')') + 1).trim();
      return fallback === '' ? null : this.paint(fallback, alpha, style, box, ctm);
    }
    const c = readColor(v);
    if (c === null) return null;
    if (c === undefined) {
      this.warn(`Unknown color "${v}" imported as black`);
      return hexOf([0, 0, 0, 1], alpha);
    }
    return hexOf(c, alpha);
  }

  // ---- elements --------------------------------------------------------------------------------

  private nameOf(el: Element, fallback: string): Named {
    for (const attr of ['inkscape:label', 'data-name', 'id']) {
      const text = el.getAttribute(attr) ?? '';
      // Numbers that programs give to every element say nothing: path123, g12.
      if (attr === 'id' && /^(path|g|rect|circle|ellipse|use|tspan|text|svg|image)\d+$/i.test(text))
        continue;
      const name = layerName(text);
      if (name !== '') return { name, named: true };
    }
    return { name: fallback, named: false };
  }

  private children(el: Element, ctm: Mat, style: Style, depth: number): Placed[] {
    const kids = Array.from(el.children);
    // `switch` shows its first child that fits; without languages that is the first one.
    return (el.localName === 'switch' ? kids.slice(0, 1) : kids).flatMap((c) =>
      this.element(c, ctm, style, depth + 1),
    );
  }

  private element(el: Element, ctm: Mat, inherited: Style, depth: number): Placed[] {
    const tag = el.localName;
    if (SKIP_SILENTLY.has(tag)) return [];
    if (++this.elements > SVG_MAX_ELEMENTS) {
      this.warn(`Stopped after ${SVG_MAX_ELEMENTS} elements`);
      return [];
    }
    if (depth > SVG_MAX_DEPTH) {
      this.warn('Elements nested too deeply were skipped');
      return [];
    }
    const own = this.declared(el);
    const style = this.styled(own, inherited);
    const m = mul(
      ctm,
      parseTransform(el.getAttribute('transform') ?? own.get('transform') ?? null),
    );
    let inside: Placed[] | null;
    let single = true;
    switch (tag) {
      case 'g':
      case 'a':
      case 'switch':
        inside = this.children(el, m, style, depth);
        single = false;
        break;
      case 'svg':
        inside = this.children(el, this.viewport(el, m), style, depth);
        single = false;
        break;
      case 'use':
        inside = this.use(el, m, style, depth);
        single = false;
        break;
      case 'text':
        inside = this.text(el, m, style);
        break;
      case 'image':
        inside = this.image(el, m);
        break;
      default:
        inside = this.shape(el, m, style);
    }
    if (inside === null) {
      this.warn(`<${tag}> elements are not imported`);
      return [];
    }
    const placed = this.group(el, inside, own, m, single);
    // Hidden layers stay, hidden: often they are the other states of the drawing.
    if (own.get('display') === 'none') for (const p of placed) p.layer.props['visible'] = false;
    return placed;
  }

  /** Nested `svg` or `symbol`: its `viewBox` fitted into its size, centered. */
  private viewport(el: Element, m: Mat, width?: string | null, height?: string | null): Mat {
    const length = (name: string, whole: number): number =>
      lengthOf(el.getAttribute(name), whole) ?? 0;
    const at =
      el.localName === 'svg'
        ? mul(m, shift(length('x', this.view.width), length('y', this.view.height)))
        : m;
    const vb = svgViewBox(el.getAttribute('viewBox') ?? undefined);
    if (vb === null) return at;
    const w = lengthOf(width ?? el.getAttribute('width') ?? '100%', this.view.width) ?? vb[2];
    const h = lengthOf(height ?? el.getAttribute('height') ?? '100%', this.view.height) ?? vb[3];
    return mul(at, fitViewBox(vb, w, h));
  }

  private use(el: Element, m: Mat, style: Style, depth: number): Placed[] {
    const href = hrefOf(el);
    const target = href.startsWith('#') ? this.doc.getElementById(href.slice(1)) : null;
    if (!target) {
      this.warn('A <use> element without its source was left out');
      return [];
    }
    if (this.using.includes(target) || this.using.length > 16) return [];
    const x = lengthOf(el.getAttribute('x'), this.view.width) ?? 0;
    const y = lengthOf(el.getAttribute('y'), this.view.height) ?? 0;
    const at = mul(m, shift(x, y));
    this.using.push(target);
    try {
      if (target.localName !== 'symbol') return this.element(target, at, style, depth + 1);
      const inner = this.viewport(target, at, el.getAttribute('width'), el.getAttribute('height'));
      return this.children(target, inner, this.styled(this.declared(target), style), depth + 1);
    } finally {
      this.using.pop();
    }
  }

  /**
   * The group of an element around what is in it. `single`: the element is one shape, which
   * needs no group unless it is cut or has several parts. A group around one layer, where one of
   * the two has no name, is that layer.
   */
  private group(
    el: Element,
    inside: Placed[],
    own: ReadonlyMap<string, string>,
    m: Mat,
    single: boolean,
  ): Placed[] {
    const first = inside[0];
    if (first === undefined) return [];
    const props = this.effects(own, m, inside);
    const clip =
      this.clip(own.get('clip-path'), m) ??
      (first.holes === true ? null : this.clip(own.get('mask'), m));
    const name = this.nameOf(el, 'group');
    if (clip === null && inside.length === 1 && (single || !name.named || !first.layer.named)) {
      const p = first.layer.props;
      // It takes the effects itself, unless it has the same ones already.
      if (Object.keys(props).every((k) => k === 'opacity' || !Object.hasOwn(p, k))) {
        for (const [k, v] of Object.entries(props))
          p[k] = k === 'opacity' && typeof p[k] === 'number' ? r3(p[k] * (v as number)) : v;
        if (name.named && !first.layer.named) Object.assign(first.layer, name);
        return inside;
      }
    }
    const plain = clip === null && !name.named && Object.keys(props).length === 0;
    if (plain && (single || el.localName !== 'g')) return inside;
    return [wrap({ type: 'group', ...name, props, children: [] }, inside, clip)];
  }

  // ---- effects and clips -----------------------------------------------------------------------

  /** `opacity`, blend mode and filter of an element. */
  private effects(
    own: ReadonlyMap<string, string>,
    m: Mat,
    inside: readonly Placed[],
  ): Record<string, unknown> {
    const props: Record<string, unknown> = {};
    const opacity = Math.min(1, Math.max(0, lengthOf(own.get('opacity'), 1) ?? 1));
    if (opacity < 1) {
      props['opacity'] = r3(opacity);
      // SVG fades a group as one picture.
      if (inside.length > 1) props['isolate'] = true;
    }
    const blend = own.get('mix-blend-mode');
    if (blend !== undefined && blend !== 'normal') {
      const known = { multiply: 'multiply', screen: 'screen', 'plus-lighter': 'add' }[blend];
      if (known !== undefined) props['blendMode'] = known;
      else this.warn(`The blend mode "${blend}" is imported as normal`);
    }
    const id = urlOf(own.get('filter'));
    const filter = id === undefined ? null : this.doc.getElementById(id);
    if (filter) this.filter(filter, m, inside, props);
    return props;
  }

  private filter(
    el: Element,
    m: Mat,
    inside: readonly Placed[],
    props: Record<string, unknown>,
  ): void {
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const parts = Array.from(el.children).filter((c) => c.localName.startsWith('fe'));
    const one = (name: string): Element | undefined => parts.find((p) => p.localName === name);
    const attr = (e: Element | undefined, name: string, fallback: number): number =>
      numbers(e?.getAttribute(name) ?? '')[0] ?? fallback;
    const drop = one('feDropShadow');
    const offset = one('feOffset');
    const blur = one('feGaussianBlur');
    const matrices = parts.filter((p) => p.localName === 'feColorMatrix');
    if (!drop && !offset && blur && matrices.length === 0) {
      const sigma = attr(blur, 'stdDeviation', 0) * scale;
      if (sigma > 0) props['blur'] = r3(2 * sigma);
      return;
    }
    let color: Rgba | null = null;
    if (drop) {
      const own = this.declared(drop);
      const c = readColor(own.get('flood-color') ?? 'black') ?? [0, 0, 0, 1];
      color = [c[0], c[1], c[2], c[3] * (lengthOf(own.get('flood-opacity'), 1) ?? 1)];
    } else if (blur) {
      // The chain drawing programs write: the alpha, moved, blurred, colored by a matrix.
      const v = numbers(matrices[matrices.length - 1]?.getAttribute('values') ?? '');
      if (v.length === 20) color = [v[4]! * 255, v[9]! * 255, v[14]! * 255, v[18]!];
    }
    if (color === null) {
      this.warn('Some filter effects are not imported');
      return;
    }
    const from = drop ?? offset;
    const still = drop ? 2 : 0;
    const dx = attr(from, 'dx', still) * scale;
    const dy = attr(from, 'dy', still) * scale;
    const sigma = attr(drop ?? blur, 'stdDeviation', still) * scale;
    const only = inside.length === 1 ? inside[0]?.layer : undefined;
    if (only?.type === 'rect')
      only.props['shadow'] = {
        color: hexOf(color),
        offsetX: r3(dx),
        offsetY: r3(dy),
        blur: r3(2 * sigma),
      };
    else if (sigma > 0 && Math.hypot(dx, dy) <= sigma / 2) {
      // Light all around: a glow.
      props['glow'] = r3(2 * sigma);
      props['glowColor'] = hexOf([color[0], color[1], color[2], 1]);
      if (color[3] < 1) props['glowStrength'] = r3(color[3]);
    } else this.warn('Shadows are only imported on rectangles');
  }

  /** The rectangle (with corners) a `clip-path` or simple `mask` cuts to, in the drawing. */
  private clip(value: string | undefined, m: Mat): Clip | null {
    const id = urlOf(value);
    const el = id === undefined ? null : this.doc.getElementById(id);
    if (!el || (el.localName !== 'clipPath' && el.localName !== 'mask')) return null;
    const shapes = Array.from(el.children).filter((c) => !SKIP_SILENTLY.has(c.localName));
    const shape = shapes[0];
    const units = el.getAttribute('clipPathUnits') ?? el.getAttribute('maskContentUnits');
    const found =
      shapes.length === 1 && shape && units !== 'objectBoundingBox'
        ? this.clipRect(shape, mul(m, parseTransform(el.getAttribute('transform'))))
        : null;
    if (found === null) {
      const what = el.localName === 'mask' ? 'masks' : 'clip paths';
      this.warn(`Only ${what} that are one rectangle or circle are imported`);
      return null;
    }
    // Cutting to the whole drawing does nothing that the edge of the drawing does not do.
    const { box: b, radius } = found;
    const whole =
      radius === 0 &&
      b.x <= 0.01 &&
      b.y <= 0.01 &&
      b.x + b.width >= this.size.width - 0.01 &&
      b.y + b.height >= this.size.height - 0.01;
    return whole ? null : found;
  }

  /**
   * The black shapes of a mask that is white everywhere else, when they lie inside `outline`:
   * holes. Null for any other mask.
   */
  private holes(
    value: string | undefined,
    m: Mat,
    outline: readonly PathCommand[],
  ): PathCommand[][] | null {
    const id = urlOf(value);
    const el = id === undefined ? null : this.doc.getElementById(id);
    const [white, ...black] = Array.from(el?.children ?? []).filter(
      (c) => !SKIP_SILENTLY.has(c.localName),
    );
    const outer = pathBounds(outline);
    if (el?.localName !== 'mask' || !white || black.length === 0 || outer === null) return null;
    const colorOf = (e: Element): string | null => {
      const c = readColor(this.declared(e).get('fill') ?? el.getAttribute('fill') ?? 'black');
      return c ? hexOf(c) : null;
    };
    const geoOf = (e: Element): PathCommand[] => {
      const at = mul(m, parseTransform(e.getAttribute('transform')));
      return transformPath(this.outline(e) ?? [], at);
    };
    const inside = (a: Box, b: Box): boolean =>
      a.x >= b.x - 0.01 &&
      a.y >= b.y - 0.01 &&
      a.x + a.width <= b.x + b.width + 0.01 &&
      a.y + a.height <= b.y + b.height + 0.01;
    const all = pathBounds(geoOf(white));
    if (colorOf(white) !== '#FFFFFFFF' || all === null || !inside(outer, all)) return null;
    const cut = black.map(geoOf);
    return black.every((e) => colorOf(e) === '#000000FF') &&
      cut.every((g) => {
        const b = pathBounds(g);
        return b !== null && subpaths(g).length === 1 && inside(b, outer);
      })
      ? cut
      : null;
  }

  private clipRect(shape: Element, m: Mat): Clip | null {
    const at = mul(m, parseTransform(shape.getAttribute('transform')));
    const own = this.outline(shape);
    if (own === null || Math.abs(at[1]) > 1e-9 || Math.abs(at[2]) > 1e-9) return null;
    const geo = transformPath(own, at);
    const box = pathBounds(geo);
    if (box === null) return null;
    switch (shape.localName) {
      case 'circle':
      case 'ellipse':
        return Math.abs(box.width - box.height) < 0.01 ? { box, radius: box.width / 2 } : null;
      case 'rect': {
        const r = lengthOf(shape.getAttribute('rx') ?? shape.getAttribute('ry'), 0) ?? 0;
        return { box, radius: r * Math.abs(at[0]) };
      }
      default:
        return cornersOf(geo, box);
    }
  }

  // ---- shapes ----------------------------------------------------------------------------------

  /** The outline of a basic shape in its own coordinates, or null for another element. */
  private outline(el: Element): PathCommand[] | null {
    const x = (name: string): number => lengthOf(el.getAttribute(name), this.view.width) ?? 0;
    const y = (name: string): number => lengthOf(el.getAttribute(name), this.view.height) ?? 0;
    switch (el.localName) {
      case 'path': {
        const r = parsePathData(el.getAttribute('d') ?? '');
        if (r.error !== null) this.warn('A path with invalid data was imported up to the error');
        return [...r.commands];
      }
      case 'rect': {
        const given = (name: string): boolean => /\d/.test(el.getAttribute(name) ?? '');
        return rectCommands(
          x('x'),
          y('y'),
          x('width'),
          y('height'),
          given('rx') ? x('rx') : null,
          given('ry') ? y('ry') : null,
        );
      }
      case 'circle':
        return ellipseCommands(x('cx'), y('cy'), x('r'), x('r'));
      case 'ellipse':
        return ellipseCommands(x('cx'), y('cy'), x('rx'), y('ry'));
      case 'line':
        return [
          { op: 'M', x: x('x1'), y: y('y1') },
          { op: 'L', x: x('x2'), y: y('y2') },
        ];
      case 'polyline':
        return pointsCommands(el.getAttribute('points'), false);
      case 'polygon':
        return pointsCommands(el.getAttribute('points'), true);
      default:
        return null;
    }
  }

  /** The node (or nodes) of a shape; null for an element that is none. */
  private shape(el: Element, m: Mat, style: Style): Placed[] | null {
    const own = this.outline(el);
    if (own === null) return null;
    const ownBox = pathBounds(own);
    if (ownBox === null || style['visibility'] !== 'visible') return [];
    this.commands += own.length;
    if (this.commands > MAX_PATH_COMMANDS) {
      this.warn(`Stopped after ${MAX_PATH_COMMANDS} path commands`);
      return [];
    }
    const number = (k: string, fallback: number): number => lengthOf(style[k], 1) ?? fallback;
    const line = el.localName === 'line';
    const picture = line ? null : this.pictureFill(style['fill'] ?? '', own, m, el);
    if (picture !== null) return picture;
    const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const sw = number('stroke-width', 1) * scale;
    const paint = (which: 'fill' | 'stroke', initial: string): string | SvgGradient | null =>
      this.paint(style[which] ?? initial, number(`${which}-opacity`, 1), style, ownBox, m);
    const look: Look = {
      fill: line ? null : paint('fill', 'black'),
      stroke: sw > 0 ? paint('stroke', 'none') : null,
      strokeWidth: r3(sw),
      cap: style['stroke-linecap'] ?? 'butt',
      join: style['stroke-linejoin'] ?? 'miter',
    };
    if (look.fill === null && look.stroke === null) return [];
    const own2 = this.declared(el);
    if (
      ['marker-start', 'marker-mid', 'marker-end'].some((k) => (own2.get(k) ?? 'none') !== 'none')
    )
      this.warn('Markers (arrow heads) are not imported');
    const name = this.nameOf(el, el.localName === 'polyline' ? 'line' : el.localName);
    let geo = transformPath(own, m);
    const holes = this.holes(own2.get('mask'), m, geo);
    if (holes !== null && look.stroke === null) {
      // The holes run against the outline, so the nonzero rule leaves them open.
      const turn = area(geo) > 0;
      geo = [...geo, ...holes.flatMap((h) => (area(h) > 0 === turn ? reverseSubpath(h) : h))];
      return [{ ...this.path(geo, look, name), holes: true }];
    }
    const dashes = style['stroke-dasharray'] ?? 'none';
    if (look.stroke !== null && dashes !== 'none') {
      const diagonal = Math.hypot(this.view.width, this.view.height) / Math.SQRT2;
      const list = (dashes.match(/[^\s,]+/g) ?? []).map(
        (d) => (lengthOf(d, diagonal) ?? 0) * scale,
      );
      const cut = dashed(geo, list, number('stroke-dashoffset', 0) * scale);
      if (cut === null) {
        if (list.some((d) => d > 0))
          this.warn('A dashed line with too many dashes is imported as a solid one');
      } else if (cut.length > 0) {
        if (look.fill === null) return [this.path(cut, look, name)];
        const dashLine = this.path(cut, { ...look, fill: null }, { name: 'line', named: false });
        const body = this.simple(
          el,
          m,
          geo,
          { ...look, stroke: null },
          { name: 'area', named: false },
        );
        return [wrap({ type: 'group', ...name, props: {}, children: [] }, [body, dashLine], null)];
      }
    }
    const turned = look.fill !== null && style['fill-rule'] === 'evenodd';
    return [this.simple(el, m, turned ? evenOddToNonzero(geo) : geo, look, name)];
  }

  /** A `rect` or `ellipse` node where one can draw the shape, else a `path`. */
  private simple(
    el: Element,
    m: Mat,
    geo: readonly PathCommand[],
    look: Look,
    name: Named,
  ): Placed {
    const path = (): Placed => this.path(geo, look, name);
    const b = pathBounds(geo);
    if (b === null || !(b.width > 0 && b.height > 0)) return path();
    if (Math.abs(m[1]) > 1e-9 || Math.abs(m[2]) > 1e-9) return path();
    // A round gradient fits a box only when the box has its proportions.
    const fits = (g: string | SvgGradient | null): boolean =>
      !isRadial(g) || Math.abs(g.rx / g.ry - b.width / b.height) < 0.001;
    if (!fits(look.fill) || !fits(look.stroke)) return path();
    let box: Box = b;
    const props: Record<string, unknown> = {};
    let type: 'rect' | 'ellipse';
    if (el.localName === 'rect') {
      type = 'rect';
      const r = (k: string): number | null => lengthOf(el.getAttribute(k), 0);
      const rx = (r('rx') ?? r('ry') ?? 0) * Math.abs(m[0]);
      const ry = (r('ry') ?? r('rx') ?? 0) * Math.abs(m[3]);
      if (Math.abs(rx - ry) > 0.01 || rx > Math.min(b.width, b.height) / 2 + 0.01) return path();
      if (rx > 0) props['cornerRadius'] = r3(rx);
      if (look.stroke !== null) {
        if (look.join !== 'miter' && rx === 0) return path();
        props['strokeAlign'] = 'center';
      }
    } else if (el.localName === 'circle' || el.localName === 'ellipse') {
      type = 'ellipse';
      if (look.stroke !== null) {
        // An ellipse draws its stroke inside: a solid one hides the wider fill below it.
        if (typeof look.stroke !== 'string' || !look.stroke.endsWith('FF')) return path();
        const w = look.strokeWidth / 2;
        box = { x: b.x - w, y: b.y - w, width: b.width + 2 * w, height: b.height + 2 * w };
      }
    } else return path();
    props['fill'] = asPaint(look.fill, box);
    if (look.stroke !== null) {
      props['stroke'] = asPaint(look.stroke, box);
      props['strokeWidth'] = look.strokeWidth;
    }
    return { layer: { type, ...name, props }, box };
  }

  private path(geo: readonly PathCommand[], look: Look, name: Named): Placed {
    const b = pathBounds(geo) ?? { x: 0, y: 0, width: 0, height: 0 };
    let box: Box = { x: b.x, y: b.y, width: b.width, height: b.height };
    // A line along an axis has no extent across it: its node is 1 px thick around the line.
    if (box.width === 0) box = { ...box, x: box.x - 0.5, width: 1 };
    if (box.height === 0) box = { ...box, y: box.y - 0.5, height: 1 };
    const round = [look.fill, look.stroke].find(isRadial);
    if (round !== undefined) box = radialBox(box, round);
    const props: Record<string, unknown> = {
      d: formatPathData(transformPath(geo, shift(-box.x, -box.y)), 3),
      viewBox: [0, 0, r3(box.width), r3(box.height)],
      fill: asPaint(look.fill, box),
    };
    if (look.stroke !== null) {
      props['stroke'] = asPaint(look.stroke, box);
      props['strokeWidth'] = look.strokeWidth;
      if (look.cap === 'round' || look.cap === 'square') props['lineCap'] = look.cap;
      if (look.join === 'round' || look.join === 'bevel') props['lineJoin'] = look.join;
    }
    return { layer: { type: 'path', ...name, props }, box };
  }

  // ---- pictures --------------------------------------------------------------------------------

  /** A shape filled with a pattern that is one picture, as drawing programs write image fills. */
  private pictureFill(
    fill: string,
    own: readonly PathCommand[],
    m: Mat,
    el: Element,
  ): Placed[] | null {
    const id = urlOf(fill);
    const pattern = id === undefined ? null : this.doc.getElementById(id);
    if (pattern?.localName !== 'pattern' || pattern.children.length !== 1) return null;
    let inner: Element | null = pattern.children[0] ?? null;
    if (inner?.localName === 'use') inner = this.doc.getElementById(hrefOf(inner).slice(1));
    const box = pathBounds(transformPath(own, m));
    if (inner?.localName !== 'image' || box === null) return null;
    const image = this.pictureOf(inner);
    if (image === null) return [];
    const name = this.nameOf(el, 'image');
    const round = el.localName === 'circle' || el.localName === 'ellipse';
    const radius = round
      ? Math.min(box.width, box.height) / 2
      : (lengthOf(el.getAttribute('rx'), 0) ?? 0) * Math.abs(m[0]);
    if (el.localName === 'path' && rectOf(own) === null)
      this.warn('Pictures in a free shape are imported as rectangles');
    const picture = (n: Named): Placed => ({
      layer: { type: 'image', ...n, props: { fit: 'cover' }, image },
      box,
    });
    if (!(radius > 0)) return [picture(name)];
    const frame: SvgLayer = { type: 'group', ...name, props: {}, children: [] };
    return [wrap(frame, [picture({ name: 'picture', named: false })], { box, radius })];
  }

  private image(el: Element, m: Mat): Placed[] {
    const image = this.pictureOf(el);
    if (image === null) return [];
    const { width, height } = this.view;
    const w = lengthOf(el.getAttribute('width'), width);
    const h = lengthOf(el.getAttribute('height'), height);
    if (w === null || h === null || !(w > 0 && h > 0)) {
      this.warn('A picture without a size was left out');
      return [];
    }
    if (Math.abs(m[1]) > 1e-6 || Math.abs(m[2]) > 1e-6)
      this.warn('Turned pictures are imported upright');
    const x = lengthOf(el.getAttribute('x'), width) ?? 0;
    const y = lengthOf(el.getAttribute('y'), height) ?? 0;
    const a = point(m, x, y);
    const b = point(m, x + w, y + h);
    const stretch = el.getAttribute('preserveAspectRatio')?.startsWith('none') === true;
    return [
      {
        layer: {
          type: 'image',
          ...this.nameOf(el, 'image'),
          props: { fit: stretch ? 'stretch' : 'contain' },
          image,
        },
        box: {
          x: Math.min(a[0], b[0]),
          y: Math.min(a[1], b[1]),
          width: Math.abs(b[0] - a[0]),
          height: Math.abs(b[1] - a[1]),
        },
      },
    ];
  }

  /** The place of an embedded picture in `images`; null when there is none to use. */
  private pictureOf(el: Element): number | null {
    const href = hrefOf(el);
    const known = this.imageAt.get(href);
    if (known !== undefined) return known;
    const m = /^data:image\/(png|jpe?g|webp);base64,/i.exec(href);
    let found: number | null = null;
    if (!m) this.warn('Pictures that are not inside the file are left out');
    else {
      try {
        const text = atob(href.slice(m[0].length).replace(/\s+/g, ''));
        const ext = (m[1] as string).toLowerCase().replace('jpeg', 'jpg');
        this.images.push({
          name: `${this.nameOf(el, `picture${this.images.length + 1}`).name}.${ext}`,
          bytes: Uint8Array.from(text, (c) => c.charCodeAt(0)),
        });
        found = this.images.length - 1;
      } catch {
        this.warn('A damaged picture was left out');
      }
    }
    this.imageAt.set(href, found);
    return found;
  }

  // ---- text ------------------------------------------------------------------------------------

  /** The lines of a `text`: every `tspan` with a place of its own starts one. */
  private lines(el: Element, style: Style): TextLine[] {
    const { width, height } = this.view;
    const lines: TextLine[] = [];
    const keep = /pre/.test(
      `${el.getAttribute('xml:space') ?? ''}${this.declared(el).get('white-space') ?? ''}`,
    );
    let mixed = false;
    const visit = (e: Element, st: Style): void => {
      const at = (name: string, whole: number): number | null =>
        lengthOf((e.getAttribute(name) ?? '').trim().split(/[\s,]+/)[0], whole);
      const [x, y] = [at('x', width), at('y', height)];
      const [dx, dy] = [at('dx', width) ?? 0, at('dy', height) ?? 0];
      const last = lines[lines.length - 1];
      let line =
        last === undefined || x !== null || y !== null || dy !== 0
          ? { x: (x ?? last?.x ?? 0) + dx, y: (y ?? last?.y ?? 0) + dy, text: '', style: st }
          : last;
      if (line !== last) lines.push(line);
      if (line.text === '') line.style = st;
      for (const n of Array.from(e.childNodes)) {
        line = lines[lines.length - 1] as TextLine;
        if (n.nodeType === 3) {
          const raw = n.nodeValue ?? '';
          const text = keep ? raw.replace(/[\r\n\t]/g, ' ') : raw.replace(/\s+/g, ' ');
          if (text.trim() === '' && line.text === '') continue;
          if (line.text !== '' && line.style !== st) mixed = true;
          line.text += line.text === '' && !keep ? text.trimStart() : text;
        } else if (n.nodeType === 1) {
          const child = n as Element;
          if (child.localName === 'textPath') this.warn('Text along a path is imported straight');
          else if (child.localName !== 'tspan' && child.localName !== 'a') continue;
          if (++this.elements > SVG_MAX_ELEMENTS) return;
          visit(child, this.styled(this.declared(child), st));
        }
      }
    };
    visit(el, style);
    if (mixed) this.warn('A line of text with several styles gets its first one');
    return lines.filter((l) => l.text.trim() !== '' && l.style['visibility'] === 'visible');
  }

  private text(el: Element, m: Mat, style: Style): Placed[] {
    const scale = Math.hypot(m[2], m[3]) || 1;
    const angle = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
    const named = this.nameOf(el, 'text');
    const lines = this.lines(el, style);
    return lines.map((l, i) => {
      const own = Number(l.style['font-size'] ?? 16);
      const size = own * scale;
      const text = l.text.trimEnd();
      const paintBox = { x: l.x, y: l.y - own, width: own, height: own };
      const color = this.paint(
        l.style['fill'] ?? 'black',
        lengthOf(l.style['fill-opacity'], 1) ?? 1,
        l.style,
        paintBox,
        m,
      );
      const props: Record<string, unknown> = {
        text,
        fontSize: r3(size),
        // A gradient spans the text box, whose size only the renderer knows: its first color.
        color:
          color === null
            ? '#00000000'
            : typeof color === 'string'
              ? color
              : hexOf(color.stops[0]!.color),
        wrap: 'none',
      };
      if (color !== null && typeof color !== 'string')
        this.warn('Gradients on text are imported as their first color');
      const weight = l.style['font-weight'] ?? '400';
      const w =
        { normal: 400, bold: 700, bolder: 700, lighter: 300 }[weight] ?? Math.round(Number(weight));
      if (w >= 100 && w <= 900 && w !== 400) props['fontWeight'] = w;
      const family = (l.style['font-family'] ?? '').split(',')[0]!.replace(/["']/g, '').trim();
      if (family !== '' && !/^(sans-serif|serif|monospace|system-ui)$/.test(family)) {
        this.fonts.add(family);
        props['fontFamily'] = family;
      }
      if (/^(italic|oblique)/.test(l.style['font-style'] ?? '')) props['fontStyle'] = 'italic';
      const spacing = lengthOf(l.style['letter-spacing'], 0, own) ?? 0;
      if (spacing !== 0) props['letterSpacing'] = r3(spacing * scale);
      // Only the renderer knows the width of a text: a centered or right-aligned one gets a box
      // that is surely wide enough, with that side at its place.
      const anchor = l.style['text-anchor'];
      const side = anchor === 'middle' ? 0.5 : anchor === 'end' ? 1 : 0;
      const wide = Math.ceil(text.length * size * 0.8 + size);
      props['width'] = side === 0 ? 'hug' : wide;
      if (side > 0) props['alignH'] = side === 1 ? 'right' : 'center';
      if (Math.abs(angle) > 0.01) {
        // Turned around its place on the baseline.
        props['rotation'] = r3(angle);
        props['pivotX'] = side;
        props['pivotY'] = r3(BASELINE / 1.2);
      }
      const [x, y] = point(m, l.x, l.y);
      return {
        layer: {
          type: 'text',
          ...(lines.length > 1 ? { name: `line${i + 1}`, named: false } : named),
          props,
        },
        box: {
          x: x - side * wide,
          y: y - BASELINE * size,
          width: side === 0 ? text.length * size * 0.55 : wide,
          height: size * 1.2,
        },
      };
    });
  }
}

interface TextLine {
  x: number;
  y: number;
  text: string;
  style: Style;
}

/** Every node of some layers, depth first. */
export function* walkLayers(layers: readonly SvgLayer[]): Generator<SvgLayer> {
  for (const l of layers) {
    yield l;
    if (l.children) yield* walkLayers(l.children);
  }
}

/**
 * Reads an SVG document as layers, in paint order, `scale` times its own size. Throws if the text
 * is no usable SVG document or is over the size limit.
 */
export function readSvgLayers(text: string, scale = 1): SvgLayers {
  if (text.length > SVG_MAX_BYTES)
    throw new Error(`the file is larger than ${SVG_MAX_BYTES} bytes`);
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length > 0)
    throw new Error('not a well-formed SVG document');
  const own = svgIntrinsicSize(text) ?? { width: 300, height: 150 };
  const size = { width: own.width * scale, height: own.height * scale };
  const vb = svgViewBox(root.getAttribute('viewBox') ?? undefined);
  const view = vb === null ? own : { width: vb[2], height: vb[3] };
  const reader = new Reader(doc, size, view);
  const base: Mat =
    vb === null ? [scale, 0, 0, scale, 0, 0] : fitViewBox(vb, size.width, size.height);
  let placed = reader.read(root, base);
  // One nameless group around everything is the drawing itself.
  const only = placed[0];
  if (
    placed.length === 1 &&
    only?.layer.type === 'group' &&
    !only.layer.named &&
    Object.keys(only.layer.props).length === 0
  ) {
    placed = (only.layer.children ?? []).map((layer) => ({
      layer,
      box: {
        x: only.box.x + Number(layer.props['x']),
        y: only.box.y + Number(layer.props['y']),
        width: Number(layer.props['width']),
        height: Number(layer.props['height']),
      },
    }));
  }
  for (const p of placed) setBox(p.layer, p.box, { x: 0, y: 0 });
  const layers = placed.map((p) => p.layer);
  const count = [...walkLayers(layers)].length;
  if (count > MANY_NODES)
    reader.warn(
      `The drawing has ${count} parts, which is slow to edit and draw. Import it as an image if its parts need not move`,
    );
  return {
    width: r3(size.width),
    height: r3(size.height),
    layers,
    images: reader.images,
    fonts: [...reader.fonts],
    count,
    warnings: [...reader.warnings],
  };
}
