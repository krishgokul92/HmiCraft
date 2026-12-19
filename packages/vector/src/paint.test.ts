import { describe, expect, it } from 'vitest';

import {
  conicStartRadians,
  DEFAULT_LINEAR_ANGLE,
  linearGradientLine,
  paintFallbackColor,
  parsePaint,
  parseStops,
  radialGradientEllipse,
} from './paint';

const stops = [
  { at: 0, color: '#1E2A3AFF' },
  { at: 1, color: '#0B0F16FF' },
];

describe('parsePaint', () => {
  it('parses solid colors', () => {
    expect(parsePaint('#FF000080')).toEqual({
      kind: 'solid',
      color: { rgb: 0xff0000, alpha: 128 / 255 },
    });
  });

  it('returns null for null, unknown shapes and unresolved values', () => {
    expect(parsePaint(null)).toBeNull();
    expect(parsePaint({ $token: 'color.surface' })).toBeNull();
    expect(parsePaint({ type: 'diamond', stops })).toBeNull();
    expect(parsePaint({ type: 'linear', stops: [] })).toBeNull();
  });

  it('parses the three gradient kinds with defaults', () => {
    expect(parsePaint({ type: 'linear', stops })).toMatchObject({
      kind: 'linear',
      angle: DEFAULT_LINEAR_ANGLE,
    });
    expect(parsePaint({ type: 'linear', angle: 0, stops })).toMatchObject({
      kind: 'linear',
      angle: 0,
    });
    expect(parsePaint({ type: 'radial', stops })).toMatchObject({
      kind: 'radial',
      center: [0.5, 0.5],
      radius: 0.5,
    });
    expect(
      parsePaint({ type: 'conic', center: [0.25, 0.75], startAngle: 30, stops }),
    ).toMatchObject({
      kind: 'conic',
      center: [0.25, 0.75],
      startAngle: 30,
    });
  });

  it('turns a gradient with one valid stop into a solid color', () => {
    const p = parsePaint({
      type: 'linear',
      stops: [
        { at: 0, color: '#112233FF' },
        { at: 1, color: { $token: 'x' } },
      ],
    });
    expect(p).toEqual({ kind: 'solid', color: { rgb: 0x112233, alpha: 1 } });
  });
});

describe('parseStops', () => {
  it('clamps positions and sorts stably', () => {
    const s = parseStops([
      { at: 1.5, color: '#000000FF' },
      { at: 0.5, color: '#111111FF' },
      { at: -1, color: '#222222FF' },
      { at: 0.5, color: '#333333FF' },
    ]);
    expect(s.map((x) => x.at)).toEqual([0, 0.5, 0.5, 1]);
    expect(s.map((x) => x.color.rgb)).toEqual([0x222222, 0x111111, 0x333333, 0x000000]);
  });
});

describe('gradient mapping onto the box', () => {
  it('0° runs left→right across the box', () => {
    const l = linearGradientLine(0, 200, 100);
    expect(l.x0).toBeCloseTo(0);
    expect(l.x1).toBeCloseTo(200);
    expect(l.y0).toBeCloseTo(50);
    expect(l.y1).toBeCloseTo(50);
  });

  it('90° runs top→bottom', () => {
    const l = linearGradientLine(90, 200, 100);
    expect(l.x0).toBeCloseTo(100);
    expect(l.y0).toBeCloseTo(0);
    expect(l.y1).toBeCloseTo(100);
  });

  it('diagonals reach the corners (CSS-style line length)', () => {
    const w = 200;
    const h = 100;
    const l = linearGradientLine(45, w, h);
    const dx = l.x1 - l.x0;
    const dy = l.y1 - l.y0;
    const len2 = dx * dx + dy * dy;
    // Projection of the top-left corner is 0 and of the bottom-right corner is 1.
    expect(((0 - l.x0) * dx + (0 - l.y0) * dy) / len2).toBeCloseTo(0);
    expect(((w - l.x0) * dx + (h - l.y0) * dy) / len2).toBeCloseTo(1);
  });

  it('radial center and radius are normalized to the box', () => {
    expect(radialGradientEllipse([0.5, 0.25], 0.5, 200, 100)).toEqual({
      cx: 100,
      cy: 25,
      rx: 100,
      ry: 50,
    });
  });

  it('conic start angle follows the arc convention (0 = 12 o’clock)', () => {
    expect(conicStartRadians(0)).toBeCloseTo(-Math.PI / 2);
    expect(conicStartRadians(90)).toBeCloseTo(0);
  });

  it('falls back to the first stop color', () => {
    const p = parsePaint({ type: 'radial', stops })!;
    expect(paintFallbackColor(p).rgb).toBe(0x1e2a3a);
  });
});
