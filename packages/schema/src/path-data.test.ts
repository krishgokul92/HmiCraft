import { describe, expect, it } from 'vitest';
import {
  MAX_PATH_DATA_LENGTH,
  arcToCubics,
  formatPathData,
  parsePathData,
  pathBounds,
  transformPath,
  type PathCommand,
} from './path-data';

const fmt = (d: string): string => formatPathData(parsePathData(d).commands);

describe('02.6.7 path data', () => {
  it('normalizes absolute and relative lines, H and V', () => {
    expect(fmt('M10 20 L30 40 h5 v-5 H0 V0 z')).toBe('M10 20L30 40L35 40L35 35L0 35L0 0Z');
    expect(fmt('m10 20 l10 0 10 10')).toBe('M10 20L20 20L30 30');
    // Pairs after M are implicit lineto; after m, relative.
    expect(fmt('M0 0 10 0 10 10')).toBe('M0 0L10 0L10 10');
  });

  it('reads compact number syntax', () => {
    expect(fmt('M.5.5L-1-2l1e1 1E-1')).toBe('M0.5 0.5L-1 -2L9 -1.9');
    expect(fmt('M0,0,L10,10')).toBe('M0 0L10 10');
  });

  it('reflects control points for S and T', () => {
    expect(fmt('M0 0 C0 10 10 10 10 0 S20 -10 20 0')).toBe(
      'M0 0C0 10 10 10 10 0C10 -10 20 -10 20 0',
    );
    // S without a preceding curve uses the current point.
    expect(fmt('M0 0 S10 10 20 0')).toBe('M0 0C0 0 10 10 20 0');
    expect(fmt('M0 0 Q10 10 20 0 T40 0')).toBe('M0 0Q10 10 20 0Q30 -10 40 0');
    expect(fmt('M0 0 L5 5 T10 0')).toBe('M0 0L5 5Q5 5 10 0');
  });

  it('starts a new subpath at the start point after Z', () => {
    expect(fmt('M10 10 L20 10 Z L20 20')).toBe('M10 10L20 10ZM10 10L20 20');
    expect(fmt('M10 10 L20 10 z m5 5 l1 0')).toBe('M10 10L20 10ZM15 15L16 15');
  });

  it('converts arcs to cubics through the endpoint', () => {
    const r = parsePathData('M0 0 A10 10 0 0 1 20 0');
    expect(r.error).toBeNull();
    // A half circle: two quarter segments.
    expect(r.commands.map((c) => c.op)).toEqual(['M', 'C', 'C']);
    const last = r.commands[2] as Extract<PathCommand, { op: 'C' }>;
    expect([last.x, last.y]).toEqual([20, 0]);
    const b = pathBounds(r.commands)!;
    // sweep 1 from (0,0) to (20,0): the arc bulges to negative y (clockwise on screen).
    expect(b.x).toBeCloseTo(0, 9);
    expect(b.width).toBeCloseTo(20, 9);
    expect(b.y).toBeCloseTo(-10, 3);
    expect(b.height).toBeCloseTo(10, 3);
    // Packed flags: "a10 10 0 0120 0" = flags 0, 1 then 20 0.
    expect(fmt('M0 0a10 10 0 0120 0')).toBe(fmt('M0 0 A10 10 0 0 1 20 0'));
    // Zero radius: a line. Radii too small are scaled up.
    expect(arcToCubics(0, 0, 0, 5, 0, false, true, 10, 0)).toEqual([{ op: 'L', x: 10, y: 0 }]);
    const small = arcToCubics(0, 0, 1, 1, 0, false, true, 10, 0);
    const end = small[small.length - 1] as Extract<PathCommand, { op: 'C' }>;
    expect([end.x, end.y]).toEqual([10, 0]);
    expect(arcToCubics(5, 5, 3, 3, 0, false, true, 5, 5)).toEqual([]);
  });

  it('keeps what precedes an error (SVG 2 error handling)', () => {
    const r = parsePathData('M0 0 L10 10 L20');
    expect(r.commands).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 10, y: 10 },
    ]);
    expect(r.error?.message).toMatch(/L needs 2 numbers/);
    expect(parsePathData('L10 10').error?.message).toMatch(/start with M/);
    expect(parsePathData('M0 0 # 1').error?.message).toMatch(/unexpected/);
    expect(parsePathData('M0 0 Z 5').error?.message).toMatch(/after Z/);
    expect(parsePathData('').commands).toEqual([]);
    expect(parsePathData('').error).toBeNull();
    expect(parsePathData('   ').error).toBeNull();
  });

  it('limits untrusted input', () => {
    const long = 'M0 0' + ' L1 1'.repeat(MAX_PATH_DATA_LENGTH / 5);
    const r = parsePathData(long);
    expect(r.error).not.toBeNull();
  });

  it('computes exact curve bounds', () => {
    // Control points at y = 100 but the curve peaks at 75.
    const b = pathBounds(parsePathData('M0 0 C0 100 100 100 100 0').commands)!;
    expect(b).toEqual({ x: 0, y: 0, width: 100, height: 75 });
    const q = pathBounds(parsePathData('M0 0 Q50 100 100 0').commands)!;
    expect(q).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(pathBounds([])).toBeNull();
  });

  it('transforms and formats', () => {
    const cmds = parsePathData('M0 0 L10 0 Q10 10 0 10 Z').commands;
    expect(formatPathData(transformPath(cmds, [2, 0, 0, 2, 5, 5]))).toBe('M5 5L25 5Q25 25 5 25Z');
    expect(formatPathData([{ op: 'M', x: -0.0001, y: 1 / 3 }])).toBe('M0 0.333');
  });
});
