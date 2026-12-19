/**
 * P1 accessibility lint (07 § 7.9): text contrast and touch-target size.
 *
 * **Text contrast** (`lint.lowTextContrast`, warning). For each text node of a screen or
 * component and each theme, the WCAG 2 contrast ratio between the text color and the color
 * behind it must be at least 4.5:1.
 *
 * - Colors are sRGB (05 § 5.11). Relative luminance is WCAG's: each channel linearized
 *   (`c ≤ 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4`), then `0.2126 R + 0.7152 G + 0.0722 B`; the
 *   ratio is `(L1 + 0.05) / (L2 + 0.05)`. Translucent colors are blended in sRGB (05 § 5.11).
 * - The background is found by walking from the text node up its ancestors. At each level, the
 *   earlier siblings (painted below) are looked at from the nearest one down, then the parent
 *   group's own `fill`. A `rect`, `ellipse` or `group` counts as a layer when its box covers the
 *   node on the way: it is sized `fill` × `fill` at the origin (positioned: absolute layout, or
 *   `ignoreLayout` in a stack or grid), or both boxes are literal numbers and the layer's box
 *   contains the other's. A node of unknown size (a `hug` text or group) counts as over a layer
 *   whose box holds its origin. Flow items of one stack or grid never overlap. A covering group
 *   is searched too: its children (nearest first) paint above its own fill. The walk stops at
 *   the first opaque layer, the *nearest opaque background*; translucent layers on the way are
 *   blended over it in paint order, and the text color over the result.
 * - Alpha is the color's alpha times the literal `opacity` of the layer, of the groups between
 *   it and the level of the background, and for the text, of the text node and its ancestors
 *   that do not also contain the background (opacity multiplies down the tree, 02 § 2.6.1).
 * - Tokens are resolved per theme (aliases followed); a project without themes uses `value`.
 *   One problem per text node lists every theme below the limit.
 * - Only authored values are checked, not state overrides or animations. Nothing is reported
 *   when something can't be known statically: a bound (`$bind`) or gradient color, a
 *   non-literal `opacity` or `visible`, a paint layer that may or may not be under the text, an
 *   image or a placed document (instance, repeater, navigator node, viewport) that may be under it, a
 *   blend mode other than `normal`, or no opaque background inside the document (a component's
 *   text without a background of its own shows over whatever places it). Text hidden by a
 *   literal `visible: false` (its own or an ancestor's) is not checked.
 *
 * **Touch targets** (`lint.smallTouchTarget`, warning) on `android` and `web` profiles: a node
 * with a `pressable` behavior must be at least 48 × 48 dp. Design px are density-independent:
 * the player renders design px × `dpr` device pixels (05 § 5.11), as Android renders dp (and
 * browsers CSS px) at the display's density, so 48 dp is 48 design px on every profile,
 * whatever its `dpr`. Sizes are the literal `width`/`height` (or the type's default); `hug`,
 * `fill` and bound sizes are not checked. A pressable inside a component is checked in the
 * component, at its authored size; instances that resize it are not (the check would need the
 * component's data in the placing document's results, which are cached without it).
 */
import type { ProjectContext } from './context';
import type { ProblemDraft } from './expressions';
import { isJsonObject, type JsonPath } from './json';
import { propDef } from './props-info';
import { walkNodes, type NodeLocation } from './tree';
import type { Doc, JsonObject } from './types';

/** The minimum contrast ratio of text (WCAG 2 AA, 07 § 7.9). */
export const MIN_TEXT_CONTRAST = 4.5;
/** The minimum size of a pressable on touch profiles, in dp (= design px). */
export const MIN_TOUCH_TARGET_DP = 48;

export const ACCESS_LINT_CODES = {
  /** P1: text contrast below 4.5:1 against the nearest opaque background, per theme (warning). */
  lowTextContrast: 'lint.lowTextContrast',
  /** P1: a pressable smaller than 48 × 48 dp on an `android` or `web` profile (warning). */
  smallTouchTarget: 'lint.smallTouchTarget',
} as const;

/** An sRGB color with channels and alpha in 0–1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX = /^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

/** Parses `#RGB`, `#RRGGBB` or `#RRGGBBAA` (case-insensitive); undefined for anything else. */
export function parseColor(value: string): Rgba | undefined {
  const m = HEX.exec(value);
  const hex = m?.[1];
  if (hex === undefined) return undefined;
  const full =
    hex.length === 3
      ? `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}FF`
      : hex.length === 6
        ? `${hex}FF`
        : hex;
  const ch = (i: number): number => parseInt(full.slice(i, i + 2), 16) / 255;
  return { r: ch(0), g: ch(2), b: ch(4), a: ch(6) };
}

function linear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2 relative luminance of an sRGB color (alpha ignored). */
export function relativeLuminance(c: Rgba): number {
  return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b);
}

/** WCAG 2 contrast ratio of two opaque colors, 1–21. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `top` (alpha `top.a`) blended over the opaque `bottom` in sRGB; the result is opaque. */
export function blendOver(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a;
  return {
    r: top.r * a + bottom.r * (1 - a),
    g: top.g * a + bottom.g * (1 - a),
    b: top.b * a + bottom.b * (1 - a),
    a: 1,
  };
}

/** Rounds a ratio for messages, never up past the limit: 4.499 shows as 4.49, not 4.5. */
function formatRatio(r: number): string {
  return (Math.floor(r * 100) / 100).toFixed(2).replace(/\.?0+$/, '');
}

// ---- value resolution --------------------------------------------------------------------------

/** "Can't tell statically". */
const UNKNOWN = Symbol('unknown');
type Known<T> = T | typeof UNKNOWN;

function propsOf(node: JsonObject): JsonObject {
  return isJsonObject(node['props']) ? node['props'] : {};
}

/** A prop's authored value, else its props.json default. */
function propValue(node: JsonObject, prop: string): unknown {
  const props = propsOf(node);
  if (Object.hasOwn(props, prop)) return props[prop];
  return propDef(String(node['type']), prop)?.default;
}

/** Literal or token value of a prop in a theme; UNKNOWN for bindings and other kinds. */
function resolved(ctx: ProjectContext, value: unknown, theme: string | undefined): unknown {
  if (isJsonObject(value)) {
    const token = value['$token'];
    if (typeof token === 'string') {
      const r = ctx.resolveToken(token, theme);
      return r === undefined ? UNKNOWN : r.value;
    }
    return UNKNOWN;
  }
  return value;
}

/** A paint as a solid color: null for no paint, UNKNOWN for gradients and bindings. */
function solidPaint(
  ctx: ProjectContext,
  value: unknown,
  theme: string | undefined,
): Known<Rgba | null> {
  const v = resolved(ctx, value, theme);
  if (v === UNKNOWN) return UNKNOWN;
  if (v === null || v === undefined) return null;
  if (typeof v !== 'string') return UNKNOWN;
  return parseColor(v) ?? UNKNOWN;
}

function opacityOf(
  ctx: ProjectContext,
  node: JsonObject,
  theme: string | undefined,
): Known<number> {
  const v = resolved(ctx, propValue(node, 'opacity'), theme);
  if (v === undefined) return 1;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : UNKNOWN;
}

function visibleOf(
  ctx: ProjectContext,
  node: JsonObject,
  theme: string | undefined,
): Known<boolean> {
  const v = resolved(ctx, propValue(node, 'visible'), theme);
  if (v === undefined) return true;
  return typeof v === 'boolean' ? v : UNKNOWN;
}

// ---- geometry ----------------------------------------------------------------------------------

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function literalNumber(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** The node's position in its parent when x and y are literal numbers (default 0). */
function literalOrigin(node: JsonObject): { x: number; y: number } | undefined {
  const x = literalNumber(propValue(node, 'x') ?? 0);
  const y = literalNumber(propValue(node, 'y') ?? 0);
  return x === undefined || y === undefined ? undefined : { x, y };
}

/** The node's box in its parent when every field is a literal number. */
function literalBox(node: JsonObject): Box | undefined {
  const o = literalOrigin(node);
  const w = literalNumber(propValue(node, 'width'));
  const h = literalNumber(propValue(node, 'height'));
  return o === undefined || w === undefined || h === undefined
    ? undefined
    : { x: o.x, y: o.y, w, h };
}

/** Sized `fill` × `fill` at the parent's origin: covers the whole parent. */
function fullBleed(node: JsonObject): boolean {
  const o = literalOrigin(node);
  return (
    propValue(node, 'width') === 'fill' &&
    propValue(node, 'height') === 'fill' &&
    o?.x === 0 &&
    o.y === 0
  );
}

/** Placed by x/y in its parent (absolute layout, or `ignoreLayout` in a stack or grid). */
function positioned(node: JsonObject, parent: JsonObject): boolean {
  const layout = propValue(parent, 'layout') ?? 'absolute';
  return layout === 'absolute' || propValue(node, 'ignoreLayout') === true;
}

/** What has to be covered, in the coordinates of the layers' parent. */
interface Target {
  /** Placed by x/y in that parent (false: a flow item of its stack or grid). */
  placed: boolean;
  box: Box | undefined;
  /** Its origin, when only that is known (`hug` sizes). */
  origin: { x: number; y: number } | undefined;
}

function targetOf(node: JsonObject, parent: JsonObject): Target {
  if (!positioned(node, parent)) return { placed: false, box: undefined, origin: undefined };
  return { placed: true, box: literalBox(node), origin: literalOrigin(node) };
}

/** The same target inside a covering group `g` (its children's coordinates). */
function targetInside(t: Target, g: JsonObject): Target {
  const o = literalOrigin(g);
  if (o === undefined) return { placed: true, box: undefined, origin: undefined };
  return {
    placed: true,
    box: t.box && { ...t.box, x: t.box.x - o.x, y: t.box.y - o.y },
    origin: t.origin && { x: t.origin.x - o.x, y: t.origin.y - o.y },
  };
}

/**
 * Does `layer` lie under all of the target? Flow items of one stack never overlap. A target of
 * unknown size (a `hug` text) counts as over a layer whose box holds its origin.
 */
function covers(layer: JsonObject, parent: JsonObject, t: Target): Known<boolean> {
  const placed = positioned(layer, parent);
  if (!placed && !t.placed) return false;
  if (!placed) return UNKNOWN;
  if (fullBleed(layer)) return true;
  const a = literalBox(layer);
  if (a === undefined) return UNKNOWN;
  const b = t.box;
  if (b !== undefined) {
    if (b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h) return true;
    const apart = b.x >= a.x + a.w || b.x + b.w <= a.x || b.y >= a.y + a.h || b.y + b.h <= a.y;
    return apart ? false : UNKNOWN;
  }
  if (t.origin !== undefined) {
    const { x, y } = t.origin;
    return x >= a.x && y >= a.y && x < a.x + a.w && y < a.y + a.h;
  }
  return UNKNOWN;
}

// ---- contrast ----------------------------------------------------------------------------------

/** Node types whose colors are not known here: images and placed documents. */
const OPAQUE_TO_LINT = new Set(['image', 'instance', 'repeater', 'navigator', 'viewport3d']);

/** A layer under the text: its color (alpha × its own opacities) and where its chain starts. */
interface Layer {
  color: Rgba;
  /** Index into the chain of the first ancestor whose opacity also applies to this layer. */
  from: number;
}

/** What the walk down from the text has found so far. */
interface Found {
  layers: Layer[];
  base: Rgba | undefined;
  /** The chain level of the base: ancestors above it contain the base and the text alike. */
  level: number;
}

function hasChildren(node: JsonObject): boolean {
  return Array.isArray(node['children']) && node['children'].length > 0;
}

/**
 * Looks for layers under the target among `list[0 .. end)` (children of `parent`), nearest
 * first, descending into covering groups (their children paint above their fill). Returns true
 * once an opaque base is found, false if none was, UNKNOWN when it can't tell.
 */
function scanLayers(
  ctx: ProjectContext,
  theme: string | undefined,
  list: readonly unknown[],
  end: number,
  parent: JsonObject,
  t: Target,
  where: { from: number; level: number; factor: number },
  found: Found,
): Known<boolean> {
  for (let j = end - 1; j >= 0; j--) {
    const s = list[j];
    if (!isJsonObject(s)) continue;
    const type = String(s['type']);
    const cover = covers(s, parent, t);
    if (cover === false) continue;
    const visible = visibleOf(ctx, s, theme);
    if (visible === false) continue;
    if (visible === UNKNOWN) return UNKNOWN;
    if (OPAQUE_TO_LINT.has(type)) return UNKNOWN;
    if (type !== 'rect' && type !== 'ellipse' && type !== 'group') continue;
    const fill = propValue(s, 'fill');
    if (cover === UNKNOWN) {
      if (type === 'group' && (fill === null || fill === undefined) && !hasChildren(s)) continue;
      return UNKNOWN;
    }
    if ((propValue(s, 'blendMode') ?? 'normal') !== 'normal') return UNKNOWN;
    const op = opacityOf(ctx, s, theme);
    if (op === UNKNOWN) return UNKNOWN;
    const factor = where.factor * op;
    if (type === 'group' && hasChildren(s)) {
      const kids = s['children'] as unknown[];
      const inner = scanLayers(
        ctx,
        theme,
        kids,
        kids.length,
        s,
        targetInside(t, s),
        { ...where, factor },
        found,
      );
      if (inner !== false) return inner;
    }
    const paint = solidPaint(ctx, fill, theme);
    if (paint === UNKNOWN) return UNKNOWN;
    if (paint === null) continue;
    const color = { ...paint, a: paint.a * factor };
    if (color.a >= 0.999) {
      found.base = color;
      found.level = where.level;
      return true;
    }
    found.layers.push({ color, from: where.from });
  }
  return false;
}

/**
 * The contrast ratio of a text node in one theme; UNKNOWN when it can't be computed, null when
 * the text is not shown. `chain` is the node and its ancestors (node first), `indexes[i]` the
 * index of `chain[i]` in `chain[i + 1]`'s children.
 */
function textContrast(
  ctx: ProjectContext,
  chain: readonly JsonObject[],
  indexes: readonly number[],
  theme: string | undefined,
): Known<number> | null {
  const text = chain[0];
  if (text === undefined) return UNKNOWN;
  const ops: number[] = [];
  for (const n of chain) {
    const vis = visibleOf(ctx, n, theme);
    if (vis === false) return null;
    const op = opacityOf(ctx, n, theme);
    if (op === UNKNOWN) return UNKNOWN;
    ops.push(op);
  }
  const color = solidPaint(ctx, propValue(text, 'color'), theme);
  if (color === UNKNOWN || color === null) return UNKNOWN;
  const found: Found = { layers: [], base: undefined, level: 0 };
  for (let k = 0; k + 1 < chain.length; k++) {
    const node = chain[k]!;
    const parent = chain[k + 1]!;
    const siblings = Array.isArray(parent['children']) ? parent['children'] : [];
    const r = scanLayers(
      ctx,
      theme,
      siblings,
      indexes[k] ?? 0,
      parent,
      targetOf(node, parent),
      { from: k + 1, level: k, factor: 1 },
      found,
    );
    if (r === UNKNOWN) return UNKNOWN;
    if (r) break;
    // The parent group's own background (its opacity applies to it and the text alike).
    const paint = solidPaint(ctx, propValue(parent, 'fill'), theme);
    if (paint === UNKNOWN) return UNKNOWN;
    if (paint === null) continue;
    if (paint.a >= 0.999) {
      found.base = paint;
      found.level = k;
      break;
    }
    found.layers.push({ color: paint, from: k + 1 });
  }
  const base = found.base;
  if (base === undefined) return UNKNOWN;
  /** Product of the chain's opacities from `from` up to the base's level. */
  const opacity = (from: number): number => {
    let p = 1;
    for (let i = from; i <= found.level; i++) p *= ops[i] ?? 1;
    return p;
  };
  let bg = base;
  for (let i = found.layers.length - 1; i >= 0; i--) {
    const l = found.layers[i]!;
    bg = blendOver({ ...l.color, a: l.color.a * opacity(l.from) }, bg);
  }
  const fg = blendOver({ ...color, a: color.a * opacity(0) }, bg);
  return contrastRatio(fg, bg);
}

/** The node and its ancestors (node first), with each one's index in its parent. */
function ancestry(doc: JsonObject, loc: NodeLocation): { chain: JsonObject[]; indexes: number[] } {
  const nodes: { node: JsonObject; index: number }[] = [];
  const path = loc.path;
  let cur: unknown = doc;
  for (let i = 0; i < path.length; i++) {
    const seg = path[i];
    cur = isJsonObject(cur)
      ? cur[String(seg)]
      : Array.isArray(cur) && typeof seg === 'number'
        ? cur[seg]
        : undefined;
    if (isJsonObject(cur) && (seg === 'root' || path[i - 1] === 'children'))
      nodes.push({ node: cur, index: typeof seg === 'number' ? seg : -1 });
  }
  nodes.reverse();
  return { chain: nodes.map((n) => n.node), indexes: nodes.map((n) => n.index) };
}

/** `lint.lowTextContrast` for the text nodes of a screen or component (see the module comment). */
export function lintTextContrast(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const themes: (string | undefined)[] = ctx.themes.length > 0 ? [...ctx.themes] : [undefined];
  const out: ProblemDraft[] = [];
  walkNodes(doc.data, (node, loc) => {
    if (node['type'] !== 'text') return;
    const { chain, indexes } = ancestry(doc.data, loc);
    const failing: { theme: string | undefined; ratio: number }[] = [];
    for (const theme of themes) {
      const ratio = textContrast(ctx, chain, indexes, theme);
      if (typeof ratio === 'number' && ratio < MIN_TEXT_CONTRAST - 1e-9)
        failing.push({ theme, ratio });
    }
    if (failing.length === 0) return;
    // Themes with the same ratio share one part; failing alike in every theme needs no names.
    const byRatio = new Map<string, string[]>();
    for (const f of failing) {
      const key = formatRatio(f.ratio);
      const list = byRatio.get(key) ?? [];
      if (f.theme !== undefined) list.push(f.theme);
      byRatio.set(key, list);
    }
    const everywhere = failing.length === themes.length && byRatio.size === 1;
    const parts = [...byRatio].map(([ratio, names]) =>
      everywhere || names.length === 0 ? `${ratio}:1` : `${ratio}:1 in ${names.join(', ')}`,
    );
    const at: JsonPath = Object.hasOwn(propsOf(node), 'color')
      ? [...loc.path, 'props', 'color']
      : [...loc.path];
    out.push({
      severity: 'warning',
      code: ACCESS_LINT_CODES.lowTextContrast,
      message: `Text contrast ${parts.join(', ')} against its background is below ${MIN_TEXT_CONTRAST}:1`,
      at,
    });
  });
  return out;
}

// ---- touch targets -----------------------------------------------------------------------------

/** Touch-target rules apply to these device classes (07 § 7.9). */
const TOUCH_CLASSES = new Set(['android', 'web']);

function profileLabel(ctx: ProjectContext): string {
  const p = ctx.activeProfile;
  const name = p?.['name'] ?? p?.['id'];
  return typeof name === 'string' ? name : 'the device profile';
}

/** `lint.smallTouchTarget` for a screen or component on an `android`/`web` profile. */
export function lintTouchTargets(doc: Doc, ctx: ProjectContext): ProblemDraft[] {
  const cls = ctx.activeProfile?.['class'];
  if (typeof cls !== 'string' || !TOUCH_CLASSES.has(cls)) return [];
  const out: ProblemDraft[] = [];
  walkNodes(doc.data, (node, loc) => {
    const b = node['behaviors'];
    if (!isJsonObject(b) || !isJsonObject(b['pressable'])) return;
    const w = literalNumber(propValue(node, 'width'));
    const h = literalNumber(propValue(node, 'height'));
    const small =
      (w !== undefined && w < MIN_TOUCH_TARGET_DP) || (h !== undefined && h < MIN_TOUCH_TARGET_DP);
    if (!small) return;
    const size = `${w ?? '?'}×${h ?? '?'}`;
    const min = `${MIN_TOUCH_TARGET_DP}×${MIN_TOUCH_TARGET_DP} dp`;
    out.push({
      severity: 'warning',
      code: ACCESS_LINT_CODES.smallTouchTarget,
      message: `Pressable "${String(node['name'] ?? node['id'])}" is ${size}, smaller than the ${min} touch target ${cls} profiles need (${profileLabel(ctx)})`,
      at: [...loc.path, 'behaviors', 'pressable'],
    });
  });
  return out;
}
