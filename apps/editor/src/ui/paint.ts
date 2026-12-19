/**
 * Paint values for the paint editor (02 § 2.6.2): a color string, or a linear, radial or conic
 * (P1) gradient whose stop colors may be tokens. Pure helpers: switching between solid and the
 * gradient types, stop list edits, and CSS for the editor's previews, which follow the
 * renderer's mapping onto the node box (renderer-web `paint.ts`):
 *
 * - linear `angle` 0 = left→right, 90 = top→bottom (CSS angle = angle + 90°), 90 when omitted;
 * - radial `center`/`radius` normalized to the box (an ellipse in a non-square box);
 * - conic `startAngle` 0 = 12 o'clock, clockwise (the CSS `from` angle).
 */
import { normalizeColor } from './fields';

export type GradientType = 'linear' | 'radial' | 'conic';
export type PaintMode = 'solid' | GradientType;

/** A stop color: `#RRGGBBAA` or a color token reference. */
export type StopColor = string | { $token: string };

export interface PaintStop {
  at: number;
  color: StopColor;
}

export interface GradientValue {
  type: GradientType;
  angle?: number;
  center?: [number, number];
  radius?: number;
  startAngle?: number;
  stops: PaintStop[];
}

/** Renderer defaults for omitted geometry (renderer-web `parsePaint`). */
export const PAINT_DEFAULTS = {
  angle: 90,
  center: [0.5, 0.5] as const,
  radius: 0.5,
  startAngle: 0,
};

export const GRADIENT_TYPES: readonly GradientType[] = ['linear', 'radial', 'conic'];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function isTokenRef(v: unknown): v is { $token: string } {
  return isRecord(v) && typeof v['$token'] === 'string';
}

/** A literal gradient (not a `$token`/`$bind` value). */
export function isGradient(v: unknown): v is GradientValue {
  return (
    isRecord(v) &&
    (v['type'] === 'linear' || v['type'] === 'radial' || v['type'] === 'conic') &&
    Array.isArray(v['stops'])
  );
}

export function paintMode(v: unknown): PaintMode {
  return isGradient(v) ? v.type : 'solid';
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
const finite = (v: unknown, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : d;

/** The color of a stop for display: a token's resolved color, else the literal. */
export type TokenResolver = (name: string) => string | undefined;

export function stopHex(color: StopColor, resolve?: TokenResolver): string | null {
  if (isTokenRef(color)) {
    const r = resolve?.(color.$token);
    return r === undefined ? null : normalizeColor(r);
  }
  return normalizeColor(color);
}

/** `#RRGGBBAA` → CSS `rgba()` (CSS has 8-digit hex too, but rgba reads better in tests). */
export function hexToCss(hex: string): string {
  const n = normalizeColor(hex);
  if (!n) return 'transparent';
  const [r, g, b, a] = [1, 3, 5, 7].map((i) => parseInt(n.slice(i, i + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${+(a! / 255).toFixed(3)})`;
}

/** Stops sorted by position (stable), as the renderer draws them. */
export function sortedStops(stops: readonly PaintStop[]): { stop: PaintStop; index: number }[] {
  return stops
    .map((stop, index) => ({ stop, index }))
    .sort((a, b) => finite(a.stop.at, 0) - finite(b.stop.at, 0) || a.index - b.index);
}

function cssStops(stops: readonly PaintStop[], resolve?: TokenResolver): string {
  return sortedStops(stops)
    .map(
      ({ stop }) =>
        `${hexToCss(stopHex(stop.color, resolve) ?? '#808080FF')} ${+(clamp01(finite(stop.at, 0)) * 100).toFixed(2)}%`,
    )
    .join(', ');
}

/** CSS `background` of a paint filling a box (the editor's live preview). */
export function paintCss(value: unknown, resolve?: TokenResolver): string {
  if (typeof value === 'string') return hexToCss(value);
  if (isTokenRef(value)) return hexToCss(resolve?.(value.$token) ?? '#00000000');
  if (!isGradient(value) || value.stops.length === 0) return 'transparent';
  if (value.stops.length === 1)
    return hexToCss(stopHex(value.stops[0]!.color, resolve) ?? '#808080FF');
  const stops = cssStops(value.stops, resolve);
  const [cx, cy] = Array.isArray(value.center) ? value.center : PAINT_DEFAULTS.center;
  const pct = (n: number) => `${+(n * 100).toFixed(2)}%`;
  switch (value.type) {
    case 'linear':
      return `linear-gradient(${finite(value.angle, PAINT_DEFAULTS.angle) + 90}deg, ${stops})`;
    case 'radial': {
      const r = Math.max(0, finite(value.radius, PAINT_DEFAULTS.radius));
      return `radial-gradient(${pct(r)} ${pct(r)} at ${pct(cx)} ${pct(cy)}, ${stops})`;
    }
    case 'conic':
      return `conic-gradient(from ${finite(value.startAngle, PAINT_DEFAULTS.startAngle)}deg at ${pct(cx)} ${pct(cy)}, ${stops})`;
  }
}

/** The stop ramp: the stops left→right, whatever the gradient's geometry. */
export function rampCss(stops: readonly PaintStop[], resolve?: TokenResolver): string {
  return stops.length < 2
    ? paintCss(stops[0]?.color ?? 'transparent', resolve)
    : `linear-gradient(90deg, ${cssStops(stops, resolve)})`;
}

/** Short description, e.g. `linear 90° · 2 stops`. */
export function describePaint(value: unknown): string {
  if (!isGradient(value)) return typeof value === 'string' ? value : '';
  const n = `${value.stops.length} stop${value.stops.length === 1 ? '' : 's'}`;
  if (value.type === 'linear') return `linear ${finite(value.angle, PAINT_DEFAULTS.angle)}° · ${n}`;
  return `${value.type} · ${n}`;
}

function withAlpha(hex: string, alpha: number): string {
  const n = normalizeColor(hex) ?? '#808080FF';
  return `${n.slice(0, 7)}${Math.round(clamp01(alpha) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase()}`;
}

/** The geometry fields of a gradient type, with defaults, keeping what fits from `from`. */
function geometry(type: GradientType, from?: GradientValue): Omit<GradientValue, 'stops'> {
  const center: [number, number] =
    from && Array.isArray(from.center) ? [from.center[0], from.center[1]] : [0.5, 0.5];
  switch (type) {
    case 'linear':
      return { type, angle: finite(from?.angle, PAINT_DEFAULTS.angle) };
    case 'radial':
      return { type, center, radius: finite(from?.radius, PAINT_DEFAULTS.radius) };
    case 'conic':
      return { type, center, startAngle: finite(from?.startAngle, PAINT_DEFAULTS.startAngle) };
  }
}

/**
 * The paint after switching its mode. Solid → gradient fades the color out (color at 0, the same
 * color transparent at 1); gradient → gradient keeps the stops (and the center where both types
 * have one); gradient → solid keeps the first stop's color (a token stays a token).
 */
export function switchMode(value: unknown, mode: PaintMode, fallback = '#808080FF'): unknown {
  if (mode === 'solid') {
    if (!isGradient(value)) return value;
    const first = sortedStops(value.stops)[0]?.stop.color;
    return first ?? fallback;
  }
  if (isGradient(value)) {
    if (value.type === mode) return value;
    return { ...geometry(mode, value), stops: value.stops.map((s) => ({ ...s })) };
  }
  const base = typeof value === 'string' ? (normalizeColor(value) ?? fallback) : fallback;
  const color: StopColor = isTokenRef(value) ? { $token: value.$token } : base;
  return {
    ...geometry(mode),
    stops: [
      { at: 0, color },
      { at: 1, color: isTokenRef(color) ? color : withAlpha(base, 0) },
    ],
  };
}

function mix(a: string, b: string, t: number): string {
  const pa = normalizeColor(a);
  const pb = normalizeColor(b);
  if (!pa || !pb) return pa ?? pb ?? '#808080FF';
  let out = '#';
  for (const i of [1, 3, 5, 7]) {
    const x = parseInt(pa.slice(i, i + 2), 16);
    const y = parseInt(pb.slice(i, i + 2), 16);
    out += Math.round(x + (y - x) * t)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  }
  return out;
}

/** The color a gradient shows at `at` (0–1), interpolated between literal stop colors. */
export function colorAt(stops: readonly PaintStop[], at: number, resolve?: TokenResolver): string {
  const sorted = sortedStops(stops).map((s) => s.stop);
  const hex = (s: PaintStop) => stopHex(s.color, resolve) ?? '#808080FF';
  if (sorted.length === 0) return '#808080FF';
  if (at <= sorted[0]!.at) return hex(sorted[0]!);
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1]!;
    const b = sorted[i]!;
    if (at <= b.at) return mix(hex(a), hex(b), b.at === a.at ? 0 : (at - a.at) / (b.at - a.at));
  }
  return hex(sorted[sorted.length - 1]!);
}

/**
 * Adds a stop: at `at`, or in the middle of the widest gap between stops. Its color is the
 * gradient's color there, so adding a stop does not change the look. Returns the new gradient
 * and the new stop's index.
 */
export function addStop(
  g: GradientValue,
  at?: number,
  resolve?: TokenResolver,
): { gradient: GradientValue; index: number } {
  let pos = at;
  if (pos === undefined) {
    const sorted = sortedStops(g.stops).map((s) => clamp01(finite(s.stop.at, 0)));
    const edges = [0, ...sorted, 1];
    let best = 0.5;
    let width = -1;
    for (let i = 1; i < edges.length; i++) {
      if (edges[i]! - edges[i - 1]! > width) {
        width = edges[i]! - edges[i - 1]!;
        best = (edges[i]! + edges[i - 1]!) / 2;
      }
    }
    pos = best;
  }
  pos = Math.round(clamp01(pos) * 1000) / 1000;
  const stop: PaintStop = { at: pos, color: colorAt(g.stops, pos, resolve) };
  return { gradient: { ...g, stops: [...g.stops, stop] }, index: g.stops.length };
}

/** Removes a stop; a gradient keeps at least two (02 § 2.6.2 schema: `minItems: 2`). */
export function removeStop(g: GradientValue, index: number): GradientValue {
  if (g.stops.length <= 2) return g;
  return { ...g, stops: g.stops.filter((_, i) => i !== index) };
}

export function setStop(g: GradientValue, index: number, patch: Partial<PaintStop>): GradientValue {
  return {
    ...g,
    stops: g.stops.map((s, i) =>
      i === index
        ? {
            ...s,
            ...patch,
            ...(patch.at !== undefined ? { at: Math.round(clamp01(patch.at) * 1000) / 1000 } : {}),
          }
        : s,
    ),
  };
}

/**
 * A gradient whose geometry follows a point dragged on the preview (normalized box
 * coordinates): the center for radial and conic, the direction from the center for linear
 * (with true angles in a non-square box, rounded to whole degrees).
 */
export function dragGeometry(
  g: GradientValue,
  x: number,
  y: number,
  box: { width: number; height: number },
): GradientValue {
  if (g.type === 'linear') {
    const dx = (x - 0.5) * box.width;
    const dy = (y - 0.5) * box.height;
    if (dx === 0 && dy === 0) return g;
    const deg = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
    return { ...g, angle: deg < 0 ? deg + 360 : deg };
  }
  const r = (n: number) => Math.round(clamp01(n) * 100) / 100;
  return { ...g, center: [r(x), r(y)] };
}
