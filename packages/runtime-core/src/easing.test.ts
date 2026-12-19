/**
 * Easing (03 § 3.5 "Easing"): the P1 spring (closed form checked against a numerical integration
 * of the oscillator, its settle-time duration, defaults and limits) and how transitions take their
 * duration from it. The named curves and `cubicBezier` are covered by the `state-easing-*` and
 * `anim-easing-*` conformance fixtures.
 */
import { describe, expect, it } from 'vitest';

import {
  SPRING_DEFAULTS,
  SPRING_MAX_MS,
  SPRING_REST_DELTA,
  easingDurationMs,
  easingOf,
  springDurationMs,
  springParams,
  springRemaining,
  type SpringParams,
} from './easing';

/** x(t) of m·x″ + c·x′ + k·(x − 1) = 0 from rest at 0, by RK4 with a 0.01 ms step. */
function integrate(s: SpringParams, tSec: number): number {
  const h = 1e-5;
  let x = 0;
  let v = 0;
  const acc = (px: number, pv: number) => (-s.stiffness * (px - 1) - s.damping * pv) / s.mass;
  for (let t = 0; t < tSec - h / 2; t += h) {
    const k1x = v;
    const k1v = acc(x, v);
    const k2x = v + (h / 2) * k1v;
    const k2v = acc(x + (h / 2) * k1x, v + (h / 2) * k1v);
    const k3x = v + (h / 2) * k2v;
    const k3v = acc(x + (h / 2) * k2x, v + (h / 2) * k2v);
    const k4x = v + h * k3v;
    const k4v = acc(x + h * k3x, v + h * k3v);
    x += (h / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    v += (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  }
  return x;
}

const UNDER: SpringParams = { stiffness: 400, damping: 10, mass: 1 }; // ζ = 0.25
const CRITICAL: SpringParams = { stiffness: 100, damping: 20, mass: 1 }; // ζ = 1
const OVER: SpringParams = { stiffness: 100, damping: 40, mass: 1 }; // ζ = 2

describe('03.5 spring easing (P1)', () => {
  it('03.5 the closed form matches the integrated oscillator (under-, critically, over-damped)', () => {
    for (const s of [
      UNDER,
      CRITICAL,
      OVER,
      SPRING_DEFAULTS,
      { stiffness: 50, damping: 5, mass: 3 },
    ])
      for (const t of [0.02, 0.1, 0.25, 0.6]) {
        expect(1 - springRemaining(s, t), `${JSON.stringify(s)} t=${t}`).toBeCloseTo(
          integrate(s, t),
          8,
        );
      }
  });

  it('03.5 duration is the settle time: |1 − x| < 0.001 from then on, not one ms before', () => {
    for (const s of [UNDER, CRITICAL, OVER, SPRING_DEFAULTS]) {
      const d = springDurationMs(s);
      expect(Math.abs(springRemaining(s, (d - 1) / 1000))).toBeGreaterThanOrEqual(
        SPRING_REST_DELTA,
      );
      for (let t = d; t <= d + 2000; t += 1)
        expect(Math.abs(springRemaining(s, t / 1000))).toBeLessThan(SPRING_REST_DELTA);
    }
    // The 03 § 3.5 example (170, 26, 1) settles in 702 ms; stiffer springs settle sooner.
    expect(springDurationMs(SPRING_DEFAULTS)).toBe(702);
    expect(springDurationMs({ stiffness: 340, damping: 26, mass: 1 })).toBeLessThan(702);
  });

  it('03.5 an undamped (or very slow) spring is cut at 10 s', () => {
    expect(springDurationMs({ stiffness: 170, damping: 0, mass: 1 })).toBe(SPRING_MAX_MS);
    expect(springDurationMs({ stiffness: 1, damping: 1e6, mass: 1 })).toBe(SPRING_MAX_MS);
    expect(springDurationMs({ stiffness: 1e9, damping: 1e5, mass: 1 })).toBeGreaterThanOrEqual(1);
  });

  it('03.5 missing or invalid fields take the defaults (170, 26, 1)', () => {
    expect(springParams({ spring: {} })).toEqual(SPRING_DEFAULTS);
    expect(springParams({ spring: { stiffness: -1, damping: Number.NaN, mass: 0 } })).toEqual(
      SPRING_DEFAULTS,
    );
    expect(springParams({ spring: { damping: 0 } })).toEqual({ ...SPRING_DEFAULTS, damping: 0 });
    expect(springParams('easeOutCubic')).toBeNull();
    expect(springParams({ spring: 3 })).toBeNull();
    expect(easingDurationMs({ spring: {} })).toBe(702);
    expect(easingDurationMs('linear')).toBeNull();
    expect(easingDurationMs({ cubicBezier: [0, 0, 1, 1] })).toBeNull();
  });

  it('03.5 as an easing it runs over its own duration, may overshoot and lands on 1', () => {
    const f = easingOf({ spring: UNDER });
    expect(f).not.toBeNull();
    const ease = f as (p: number) => number;
    const d = springDurationMs(UNDER) / 1000;
    expect(ease(0)).toBe(0);
    expect(ease(1)).toBe(1);
    expect(ease(0.5)).toBeCloseTo(1 - springRemaining(UNDER, 0.5 * d), 12);
    let max = 0;
    for (let p = 0; p <= 1; p += 0.001) max = Math.max(max, ease(p));
    expect(max).toBeGreaterThan(1.4); // ζ = 0.25 overshoots by ~44 %
    const over = easingOf({ spring: OVER }) as (p: number) => number;
    for (let p = 0; p < 1; p += 0.01) expect(over(p + 0.01)).toBeGreaterThanOrEqual(over(p));
  });
});
