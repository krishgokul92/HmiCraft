/**
 * Easing functions (03 § 3.5 "Easing"): `linear`; `easeIn`/`easeOut`/`easeInOut` combined with
 * `Sine`, `Quad`, `Cubic`, `Quart`, `Expo`, `Back`, `Elastic` or `Bounce`; `stepStart`,
 * `stepEnd`; `{ "cubicBezier": [x1, y1, x2, y2] }`. The formulas are the usual Penner curves (as
 * on easings.net).
 *
 * P1 `{ "spring": { stiffness, damping, mass } }` is a damped harmonic oscillator released at rest
 * from the start value: m·x″ + c·x′ + k·(x − 1) = 0, x(0) = 0, x′(0) = 0, time in seconds
 * (stiffness k, damping c, mass m; missing or invalid fields default to 170, 26, 1). It is solved
 * in closed form (under-, critically or over-damped), so it is exact and deterministic in virtual
 * time. "Duration comes from the spring": the spring's duration is its settle time, the first
 * whole millisecond after which |1 − x| stays below 0.001 (0.1 % of the travel), at most 10 s (an
 * undamped spring is cut there); at the end the value lands exactly on the target.
 *
 * - State, `setProperty`/`resetProperty` and page/overlay transitions with a spring easing last
 *   the spring's duration; an authored `durationMs` is ignored (`delayMs` still applies).
 * - A keyframe segment (and a track's lead segment) keeps the length its keys give it; the
 *   spring's curve is stretched or compressed in time to fit it.
 */
import { isPlainObject } from './values';

/** An easing curve: progress p ∈ [0, 1] → eased progress (may overshoot for Back/Elastic). */
export type EasingFn = (p: number) => number;

const C1 = 1.70158;
const C2 = C1 * 1.525;
const C3 = C1 + 1;
const C4 = (2 * Math.PI) / 3;
const C5 = (2 * Math.PI) / 4.5;

function bounceOut(x: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) {
    const y = x - 1.5 / d1;
    return n1 * y * y + 0.75;
  }
  if (x < 2.5 / d1) {
    const y = x - 2.25 / d1;
    return n1 * y * y + 0.9375;
  }
  const y = x - 2.625 / d1;
  return n1 * y * y + 0.984375;
}

/** Named easings. */
export const EASINGS: Readonly<Record<string, EasingFn>> = {
  linear: (x) => x,
  easeInSine: (x) => 1 - Math.cos((x * Math.PI) / 2),
  easeOutSine: (x) => Math.sin((x * Math.PI) / 2),
  easeInOutSine: (x) => -(Math.cos(Math.PI * x) - 1) / 2,
  easeInQuad: (x) => x * x,
  easeOutQuad: (x) => 1 - (1 - x) * (1 - x),
  easeInOutQuad: (x) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
  easeInCubic: (x) => x * x * x,
  easeOutCubic: (x) => 1 - (1 - x) ** 3,
  easeInOutCubic: (x) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2),
  easeInQuart: (x) => x ** 4,
  easeOutQuart: (x) => 1 - (1 - x) ** 4,
  easeInOutQuart: (x) => (x < 0.5 ? 8 * x ** 4 : 1 - (-2 * x + 2) ** 4 / 2),
  easeInExpo: (x) => (x === 0 ? 0 : 2 ** (10 * x - 10)),
  easeOutExpo: (x) => (x === 1 ? 1 : 1 - 2 ** (-10 * x)),
  easeInOutExpo: (x) =>
    x === 0 ? 0 : x === 1 ? 1 : x < 0.5 ? 2 ** (20 * x - 10) / 2 : (2 - 2 ** (-20 * x + 10)) / 2,
  easeInBack: (x) => C3 * x * x * x - C1 * x * x,
  easeOutBack: (x) => 1 + C3 * (x - 1) ** 3 + C1 * (x - 1) ** 2,
  easeInOutBack: (x) =>
    x < 0.5
      ? ((2 * x) ** 2 * ((C2 + 1) * 2 * x - C2)) / 2
      : ((2 * x - 2) ** 2 * ((C2 + 1) * (x * 2 - 2) + C2) + 2) / 2,
  easeInElastic: (x) =>
    x === 0 ? 0 : x === 1 ? 1 : -(2 ** (10 * x - 10)) * Math.sin((x * 10 - 10.75) * C4),
  easeOutElastic: (x) =>
    x === 0 ? 0 : x === 1 ? 1 : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * C4) + 1,
  easeInOutElastic: (x) =>
    x === 0
      ? 0
      : x === 1
        ? 1
        : x < 0.5
          ? -(2 ** (20 * x - 10) * Math.sin((20 * x - 11.125) * C5)) / 2
          : (2 ** (-20 * x + 10) * Math.sin((20 * x - 11.125) * C5)) / 2 + 1,
  easeInBounce: (x) => 1 - bounceOut(1 - x),
  easeOutBounce: bounceOut,
  easeInOutBounce: (x) =>
    x < 0.5 ? (1 - bounceOut(1 - 2 * x)) / 2 : (1 + bounceOut(2 * x - 1)) / 2,
  stepStart: (x) => (x > 0 ? 1 : 0),
  stepEnd: (x) => (x >= 1 ? 1 : 0),
};

/**
 * CSS-style cubic Bézier through (0,0), (x1,y1), (x2,y2), (1,1): solves x(s) = p for s with
 * Newton's method, falling back to bisection, then returns y(s).
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EasingFn {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (s: number): number => ((ax * s + bx) * s + cx) * s;
  const sampleY = (s: number): number => ((ay * s + by) * s + cy) * s;
  const slopeX = (s: number): number => (3 * ax * s + 2 * bx) * s + cx;
  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let s = p;
    for (let i = 0; i < 8; i++) {
      const err = sampleX(s) - p;
      if (Math.abs(err) < 1e-12) return sampleY(s);
      const d = slopeX(s);
      if (Math.abs(d) < 1e-9) break;
      s -= err / d;
    }
    let lo = 0;
    let hi = 1;
    s = p;
    for (let i = 0; i < 60; i++) {
      const x = sampleX(s);
      if (Math.abs(x - p) < 1e-12) break;
      if (x < p) lo = s;
      else hi = s;
      s = (lo + hi) / 2;
    }
    return sampleY(s);
  };
}

/** The easing used when an easing value is missing or unknown. */
export const DEFAULT_EASING = 'easeInOutCubic';

/** Parameters of a spring easing (03 § 3.5, P1). */
export interface SpringParams {
  stiffness: number;
  damping: number;
  mass: number;
}

/** Defaults of a spring's missing (or invalid) fields: the 03 § 3.5 example. */
export const SPRING_DEFAULTS: Readonly<SpringParams> = Object.freeze({
  stiffness: 170,
  damping: 26,
  mass: 1,
});

/** A spring has settled once its distance to the target stays below this share of the travel. */
export const SPRING_REST_DELTA = 0.001;

/** Longest spring duration, ms: a spring that settles later (or never) is cut here. */
export const SPRING_MAX_MS = 10_000;

/**
 * The spring parameters of an easing value `{ spring: {…} }`, with defaults for missing or invalid
 * fields; null if the value is not a spring easing.
 */
export function springParams(value: unknown): SpringParams | null {
  if (!isPlainObject(value)) return null;
  const s = value['spring'];
  if (!isPlainObject(s)) return null;
  const pick = (key: keyof SpringParams, ok: (n: number) => boolean): number => {
    const v = s[key];
    return typeof v === 'number' && Number.isFinite(v) && ok(v) ? v : SPRING_DEFAULTS[key];
  };
  return {
    stiffness: pick('stiffness', (n) => n > 0),
    damping: pick('damping', (n) => n >= 0),
    mass: pick('mass', (n) => n > 0),
  };
}

/**
 * Distance to the target, 1 − x(t), of a spring released at rest at x = 0 towards x = 1, at `t`
 * seconds (closed form of m·y″ + c·y′ + k·y = 0, y(0) = 1, y′(0) = 0).
 */
export function springRemaining(s: SpringParams, t: number): number {
  const w0 = Math.sqrt(s.stiffness / s.mass);
  const zeta = s.damping / (2 * Math.sqrt(s.stiffness * s.mass));
  if (zeta < 1 - 1e-6) {
    // Under-damped: a decaying oscillation.
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  if (zeta <= 1 + 1e-6) return Math.exp(-w0 * t) * (1 + w0 * t); // critically damped
  // Over-damped: two real roots; the slow one written without cancellation.
  const root = Math.sqrt(zeta * zeta - 1);
  const slow = -w0 / (zeta + root);
  const fast = -w0 * (zeta + root);
  return (fast * Math.exp(slow * t) - slow * Math.exp(fast * t)) / (fast - slow);
}

const springDurations = new Map<string, number>();

/**
 * The duration of a spring, ms (its settle time): one more than the last whole millisecond at
 * which |1 − x| ≥ `SPRING_REST_DELTA`, between 1 and `SPRING_MAX_MS`.
 */
export function springDurationMs(s: SpringParams): number {
  const key = `${s.stiffness},${s.damping},${s.mass}`;
  const known = springDurations.get(key);
  if (known !== undefined) return known;
  let ms = SPRING_MAX_MS;
  if (Math.abs(springRemaining(s, SPRING_MAX_MS / 1000)) < SPRING_REST_DELTA) {
    let t = SPRING_MAX_MS;
    while (t > 0 && Math.abs(springRemaining(s, t / 1000)) < SPRING_REST_DELTA) t--;
    ms = Math.max(1, t + 1);
  }
  if (springDurations.size >= 256) springDurations.clear();
  springDurations.set(key, ms);
  return ms;
}

/**
 * The spring as an easing of progress p ∈ [0, 1] over its own duration: x(p · duration), landing
 * exactly on 1 at p = 1 (it may overshoot 1 before that when under-damped).
 */
export function springEasing(s: SpringParams): EasingFn {
  const seconds = springDurationMs(s) / 1000;
  return (p) => (p <= 0 ? 0 : p >= 1 ? 1 : 1 - springRemaining(s, p * seconds));
}

/**
 * The duration an easing value imposes, ms: a spring's duration (03 § 3.5 "duration comes from
 * the spring"), else null (the authored duration applies).
 */
export function easingDurationMs(value: unknown): number | null {
  const s = springParams(value);
  return s === null ? null : springDurationMs(s);
}

/**
 * The easing function of an authored easing value (a name, `{ cubicBezier }` or P1
 * `{ spring }`), or null if it is not a valid easing. A spring is returned over its own duration
 * (`springEasing`); callers that time a transition use `easingDurationMs` for that duration.
 */
export function easingOf(value: unknown): EasingFn | null {
  if (typeof value === 'string')
    return Object.hasOwn(EASINGS, value) ? (EASINGS[value] ?? null) : null;
  if (isPlainObject(value)) {
    const cb = value['cubicBezier'];
    if (
      Array.isArray(cb) &&
      cb.length === 4 &&
      cb.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      const [x1, y1, x2, y2] = cb as [number, number, number, number];
      return cubicBezier(x1, y1, x2, y2);
    }
    const spring = springParams(value);
    if (spring !== null) return springEasing(spring);
  }
  return null;
}
