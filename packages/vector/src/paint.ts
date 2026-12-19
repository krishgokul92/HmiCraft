/**
 * Paints (02 § 2.6.2): a color or a linear, radial or conic gradient, and the mapping of gradient
 * geometry onto a node box. Pure: no DOM, no Pixi.
 */
import { parseColor, type Rgba } from './color';

export interface GradientStop {
  /** Position along the gradient, 0–1. */
  readonly at: number;
  readonly color: Rgba;
}

export type Paint =
  | { readonly kind: 'solid'; readonly color: Rgba }
  | { readonly kind: 'linear'; readonly angle: number; readonly stops: readonly GradientStop[] }
  | {
      readonly kind: 'radial';
      readonly center: readonly [number, number];
      readonly radius: number;
      readonly stops: readonly GradientStop[];
    }
  | {
      readonly kind: 'conic';
      readonly center: readonly [number, number];
      readonly startAngle: number;
      readonly stops: readonly GradientStop[];
    };

export type GradientPaint = Exclude<Paint, { kind: 'solid' }>;

/**
 * Default linear angle when a gradient omits `angle`: 90 (top→bottom), the CSS default direction.
 * The spec gives no default (02 § 2.6.2).
 */
export const DEFAULT_LINEAR_ANGLE = 90;

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function vec2(v: unknown, fallback: readonly [number, number]): readonly [number, number] {
  if (Array.isArray(v) && v.length >= 2) {
    return [finite(v[0], fallback[0]), finite(v[1], fallback[1])];
  }
  return fallback;
}

/** Valid stops, clamped to 0–1 and sorted by position (stable for equal positions). */
export function parseStops(value: unknown): GradientStop[] {
  if (!Array.isArray(value)) return [];
  const stops: { stop: GradientStop; index: number }[] = [];
  value.forEach((s: unknown, index) => {
    if (!isRecord(s)) return;
    const color = parseColor(s.color);
    if (!color) return;
    const at = Math.min(1, Math.max(0, finite(s.at, 0)));
    stops.push({ stop: { at, color }, index });
  });
  stops.sort((a, b) => a.stop.at - b.stop.at || a.index - b.index);
  return stops.map((s) => s.stop);
}

/**
 * Parses a `paint` prop value. Returns null for `null`, unknown shapes and gradients without any
 * valid stop. A gradient with a single valid stop becomes that solid color.
 */
export function parsePaint(value: unknown): Paint | null {
  const color = parseColor(value);
  if (color) return { kind: 'solid', color };
  if (!isRecord(value)) return null;
  const stops = parseStops(value.stops);
  if (stops.length === 0) return null;
  if (stops.length === 1) return { kind: 'solid', color: stops[0]!.color };
  switch (value.type) {
    case 'linear':
      return { kind: 'linear', angle: finite(value.angle, DEFAULT_LINEAR_ANGLE), stops };
    case 'radial':
      return {
        kind: 'radial',
        center: vec2(value.center, [0.5, 0.5]),
        radius: Math.max(0, finite(value.radius, 0.5)),
        stops,
      };
    case 'conic':
      return {
        kind: 'conic',
        center: vec2(value.center, [0.5, 0.5]),
        startAngle: finite(value.startAngle, 0),
        stops,
      };
    default:
      return null;
  }
}

/** A representative solid color for a paint: the color itself, or a gradient's first stop. */
export function paintFallbackColor(paint: Paint): Rgba {
  return paint.kind === 'solid' ? paint.color : paint.stops[0]!.color;
}

/** A stable string identifying a paint's geometry and colors (for change detection). */
export function paintKey(paint: Paint | null): string {
  return paint === null ? 'none' : JSON.stringify(paint);
}

/** Start and end of a linear gradient line, in box px. */
export interface GradientLine {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Maps a linear gradient angle onto a `w`×`h` box the way CSS does: the line passes through the
 * box center in the direction of `angleDeg` (0 = left→right, 90 = top→bottom), and is just long
 * enough for the box corners to sit at positions 0 and 1.
 */
export function linearGradientLine(angleDeg: number, w: number, h: number): GradientLine {
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const half = (Math.abs(w * dx) + Math.abs(h * dy)) / 2;
  const cx = w / 2;
  const cy = h / 2;
  return { x0: cx - dx * half, y0: cy - dy * half, x1: cx + dx * half, y1: cy + dy * half };
}

/** Center and radii of a radial gradient in box px. */
export interface GradientEllipse {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/**
 * Maps a radial gradient onto the box: `center` and `radius` are normalized to the box, so a
 * non-square box gets an elliptical gradient (`rx = radius·w`, `ry = radius·h`).
 */
export function radialGradientEllipse(
  center: readonly [number, number],
  radius: number,
  w: number,
  h: number,
): GradientEllipse {
  return { cx: center[0] * w, cy: center[1] * h, rx: radius * w, ry: radius * h };
}

/**
 * Converts a conic gradient's `startAngle` (degrees, 0 = 12 o'clock, clockwise; the same
 * convention as `arc`) to canvas radians (0 = 3 o'clock, clockwise).
 */
export function conicStartRadians(startAngleDeg: number): number {
  return ((startAngleDeg - 90) * Math.PI) / 180;
}
