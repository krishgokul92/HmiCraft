/**
 * Easing presets for the easing popover (03 § 3.5 "Easing", 07 § 7.8): the named curves, their
 * CSS cubic-bezier approximations (so a preset can become an editable Bézier), labels and SVG
 * paths. The curves themselves come from runtime-core (`easingOf`), never from a copy.
 */
import { easingDurationMs, easingOf, springParams } from '@hmicraft/runtime-core';

/** An authored easing value (common.schema.json `Easing`). */
export type Easing =
  | string
  | { cubicBezier: [number, number, number, number] }
  | { spring: { stiffness?: number; damping?: number; mass?: number } };

export type Bezier = [number, number, number, number];

export const EASING_FAMILIES = [
  'Sine',
  'Quad',
  'Cubic',
  'Quart',
  'Expo',
  'Back',
  'Elastic',
  'Bounce',
] as const;
export const EASING_DIRECTIONS = ['In', 'Out', 'InOut'] as const;
export type EasingFamily = (typeof EASING_FAMILIES)[number];
export type EasingDirection = (typeof EASING_DIRECTIONS)[number];

/** `easeOutCubic` from (`Out`, `Cubic`). */
export function presetName(direction: EasingDirection, family: EasingFamily): string {
  return `ease${direction}${family}`;
}

/** Every named easing, in menu order. */
export const EASING_PRESETS: readonly string[] = [
  'linear',
  ...EASING_FAMILIES.flatMap((f) => EASING_DIRECTIONS.map((d) => presetName(d, f))),
  'stepStart',
  'stepEnd',
];

/**
 * Cubic-bezier approximations of the named curves (the usual CSS values, as on easings.net).
 * Elastic, Bounce and the steps have none.
 */
export const BEZIER_APPROX: Readonly<Record<string, Bezier>> = {
  linear: [0.25, 0.25, 0.75, 0.75],
  easeInSine: [0.12, 0, 0.39, 0],
  easeOutSine: [0.61, 1, 0.88, 1],
  easeInOutSine: [0.37, 0, 0.63, 1],
  easeInQuad: [0.11, 0, 0.5, 0],
  easeOutQuad: [0.5, 1, 0.89, 1],
  easeInOutQuad: [0.45, 0, 0.55, 1],
  easeInCubic: [0.32, 0, 0.67, 0],
  easeOutCubic: [0.33, 1, 0.68, 1],
  easeInOutCubic: [0.65, 0, 0.35, 1],
  easeInQuart: [0.5, 0, 0.75, 0],
  easeOutQuart: [0.25, 1, 0.5, 1],
  easeInOutQuart: [0.76, 0, 0.24, 1],
  easeInExpo: [0.7, 0, 0.84, 0],
  easeOutExpo: [0.16, 1, 0.3, 1],
  easeInOutExpo: [0.87, 0, 0.13, 1],
  easeInBack: [0.36, 0, 0.66, -0.56],
  easeOutBack: [0.34, 1.56, 0.64, 1],
  easeInOutBack: [0.68, -0.6, 0.32, 1.6],
};

/** Control points shown for a curve that has no Bézier form (a straight line). */
export const NEUTRAL_BEZIER: Bezier = [0.25, 0.25, 0.75, 0.75];

/** The y range the curve editor can show and drag control points to. */
export const BEZIER_Y_MIN = -0.5;
export const BEZIER_Y_MAX = 1.5;

export function isBezierEasing(e: unknown): e is { cubicBezier: Bezier } {
  if (typeof e !== 'object' || e === null || !('cubicBezier' in e)) return false;
  const cb = (e as { cubicBezier: unknown }).cubicBezier;
  return (
    Array.isArray(cb) &&
    cb.length === 4 &&
    cb.every((v) => typeof v === 'number' && Number.isFinite(v))
  );
}

export function isSpringEasing(e: unknown): e is { spring: Record<string, number> } {
  return typeof e === 'object' && e !== null && 'spring' in e;
}

/** The P1 spring the "Spring" preset starts from: the 03 § 3.5 example (settles in 702 ms). */
export const SPRING_PRESET = { spring: { stiffness: 170, damping: 26, mass: 1 } } as const;

/** A spring easing's parameters with runtime-core's defaults filled in; null if not a spring. */
export function springOf(e: unknown): { stiffness: number; damping: number; mass: number } | null {
  return springParams(e);
}

/**
 * How long a spring takes to settle, ms (runtime-core's rule: |1 − x| < 0.001 from then on, at
 * most 10 s); null if `e` is not a spring. Transitions last this long; a keyframe segment keeps
 * its own length and the curve is scaled to it.
 */
export function springSettleMs(e: unknown): number | null {
  return easingDurationMs(e);
}

/** Control points of an easing: its own for `cubicBezier`, else the approximation, else null. */
export function bezierOf(e: Easing | null | undefined): Bezier | null {
  if (isBezierEasing(e)) return [...e.cubicBezier];
  if (typeof e === 'string') {
    const a = BEZIER_APPROX[e];
    return a ? [...a] : null;
  }
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** x in [0, 1] (a function of time), y in the editor's range; rounded to 0.01. */
export function clampBezier(b: readonly number[]): Bezier {
  const x = (n: number | undefined) => round2(Math.min(1, Math.max(0, n ?? 0)));
  const y = (n: number | undefined) =>
    round2(Math.min(BEZIER_Y_MAX, Math.max(BEZIER_Y_MIN, n ?? 0)));
  return [x(b[0]), y(b[1]), x(b[2]), y(b[3])];
}

/** Structural equality of two easing values (null/undefined = the default). */
export function sameEasing(a: Easing | null | undefined, b: Easing | null | undefined): boolean {
  if (a === undefined || a === null || b === undefined || b === null)
    return (a ?? null) === (b ?? null);
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A short readable label: `easeOutCubic`, `cubicBezier(0.4, 0, 0.2, 1)`, `spring(170, 26, 1)`
 * (stiffness, damping, mass, defaults filled in), `Default`.
 */
export function easingLabel(e: Easing | null | undefined, defaultLabel = 'Default'): string {
  if (e === undefined || e === null) return defaultLabel;
  if (typeof e === 'string') return e;
  if (isBezierEasing(e)) return `cubicBezier(${e.cubicBezier.map((n) => round2(n)).join(', ')})`;
  const spring = springOf(e);
  if (spring !== null) return `spring(${spring.stiffness}, ${spring.damping}, ${spring.mass})`;
  if (isSpringEasing(e)) return 'spring';
  return JSON.stringify(e);
}

/** Samples of an easing curve as [p, eased] pairs, or null if the value is not an easing. */
export function curveSamples(
  e: Easing | null | undefined,
  fallback: Easing = 'linear',
  count = 64,
): [number, number][] | null {
  const fn = easingOf(e ?? fallback);
  if (!fn) return null;
  const out: [number, number][] = [];
  for (let i = 0; i <= count; i++) {
    const p = i / count;
    out.push([p, fn(p)]);
  }
  return out;
}

/** Lowest and highest eased value of a curve (Back and Elastic overshoot [0, 1]). */
export function curveRange(samples: readonly (readonly [number, number])[]): {
  min: number;
  max: number;
} {
  let min = 0;
  let max = 1;
  for (const [, y] of samples) {
    if (y < min) min = y;
    if (y > max) max = y;
  }
  return { min, max };
}

/**
 * SVG path `d` of samples in a box of `width` × `height` px, mapping y ∈ [yMin, yMax] to the
 * full height (y up).
 */
export function curvePath(
  samples: readonly (readonly [number, number])[],
  width: number,
  height: number,
  yMin = 0,
  yMax = 1,
  inset = 0,
): string {
  const span = yMax - yMin || 1;
  const w = width - 2 * inset;
  const h = height - 2 * inset;
  return samples
    .map(([p, y], i) => {
      const x = inset + p * w;
      const py = inset + (1 - (y - yMin) / span) * h;
      return `${i === 0 ? 'M' : 'L'}${round2(x)} ${round2(py)}`;
    })
    .join(' ');
}
