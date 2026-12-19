import common from '@hmicraft/schema/schemas/common.schema.json';
import { cubicBezier, easingOf } from '@hmicraft/runtime-core';
import { describe, expect, it } from 'vitest';

import {
  BEZIER_APPROX,
  BEZIER_Y_MAX,
  BEZIER_Y_MIN,
  EASING_DIRECTIONS,
  EASING_FAMILIES,
  EASING_PRESETS,
  bezierOf,
  clampBezier,
  curvePath,
  curveRange,
  curveSamples,
  easingLabel,
  SPRING_PRESET,
  isBezierEasing,
  presetName,
  sameEasing,
  springOf,
  springSettleMs,
} from './easing-presets';

describe('03.5 easing presets', () => {
  it('lists every named easing of the schema, each one known to the runtime', () => {
    const names = (common as { $defs: { EasingName: { enum: string[] } } }).$defs.EasingName.enum;
    expect([...EASING_PRESETS].sort()).toEqual([...names].sort());
    expect(EASING_PRESETS).toHaveLength(1 + EASING_FAMILIES.length * EASING_DIRECTIONS.length + 2);
    for (const name of EASING_PRESETS) expect(easingOf(name), name).not.toBeNull();
    expect(presetName('InOut', 'Back')).toBe('easeInOutBack');
  });

  it('approximates the named curves with cubic béziers', () => {
    for (const [name, b] of Object.entries(BEZIER_APPROX)) {
      const exact = easingOf(name)!;
      const approx = cubicBezier(...b);
      let worst = 0;
      for (let i = 0; i <= 50; i++)
        worst = Math.max(worst, Math.abs(exact(i / 50) - approx(i / 50)));
      expect(worst, name).toBeLessThan(0.1);
    }
    expect(BEZIER_APPROX['easeOutElastic']).toBeUndefined();
  });

  it('gives the control points of an easing', () => {
    expect(bezierOf({ cubicBezier: [0.1, 0.2, 0.3, 0.4] })).toEqual([0.1, 0.2, 0.3, 0.4]);
    expect(bezierOf('easeOutBack')).toEqual([0.34, 1.56, 0.64, 1]);
    expect(bezierOf('easeOutBounce')).toBeNull();
    expect(bezierOf(null)).toBeNull();
    expect(isBezierEasing({ cubicBezier: [0, 0, 1] })).toBe(false);
  });

  it('keeps x in [0, 1] and lets y overshoot within the editor range', () => {
    expect(clampBezier([-0.2, -3, 1.4, 1.234])).toEqual([0, BEZIER_Y_MIN, 1, 1.23]);
    expect(clampBezier([0.5, 1.4, 0.5, -0.3])).toEqual([0.5, 1.4, 0.5, -0.3]);
    expect(clampBezier([0.5, 9, 0.5, 0])[1]).toBe(BEZIER_Y_MAX);
  });

  it('compares and labels easings', () => {
    expect(sameEasing(undefined, null)).toBe(true);
    expect(sameEasing('linear', null)).toBe(false);
    expect(sameEasing({ cubicBezier: [0, 0, 1, 1] }, { cubicBezier: [0, 0, 1, 1] })).toBe(true);
    expect(easingLabel(null, 'Default (linear)')).toBe('Default (linear)');
    expect(easingLabel('easeOutCubic')).toBe('easeOutCubic');
    expect(easingLabel({ cubicBezier: [0.123, 0, 0.58, 1] })).toBe('cubicBezier(0.12, 0, 0.58, 1)');
    expect(easingLabel({ spring: { stiffness: 300 } })).toBe('spring(300, 26, 1)');
  });

  it('samples curves and draws them as SVG paths', () => {
    const s = curveSamples('linear', 'linear', 4)!;
    expect(s).toEqual([
      [0, 0],
      [0.25, 0.25],
      [0.5, 0.5],
      [0.75, 0.75],
      [1, 1],
    ]);
    expect(curveSamples(null, 'easeInQuad', 2)).toEqual([
      [0, 0],
      [0.5, 0.25],
      [1, 1],
    ]);
    expect(curveSamples('nope')).toBeNull();
    expect(curvePath(s, 100, 100)).toBe('M0 100 L25 75 L50 50 L75 25 L100 0');
    const back = curveRange(curveSamples('easeOutBack')!);
    expect(back.max).toBeGreaterThan(1);
    expect(back.min).toBe(0);
  });

  it('draws the real P1 spring (the runtime curve over its settle time)', () => {
    expect(springOf(SPRING_PRESET)).toEqual({ stiffness: 170, damping: 26, mass: 1 });
    expect(springOf('linear')).toBeNull();
    expect(springSettleMs(SPRING_PRESET)).toBe(702);
    expect(springSettleMs('easeOutCubic')).toBeNull();
    const bouncy = { spring: { stiffness: 400, damping: 10, mass: 1 } };
    const samples = curveSamples(bouncy, 'linear', 200)!;
    expect(samples[0]).toEqual([0, 0]);
    expect(samples[200]).toEqual([1, 1]);
    expect(curveRange(samples).max).toBeGreaterThan(1.4);
    // Not the old stand-in (easeOutCubic).
    expect(curveSamples(SPRING_PRESET, 'linear', 4)![1]![1]).not.toBeCloseTo(1 - 0.75 ** 3, 2);
  });
});
