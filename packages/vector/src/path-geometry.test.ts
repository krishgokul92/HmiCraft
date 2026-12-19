import { describe, expect, it } from 'vitest';
import {
  fillRegions,
  flatten,
  pathCommands,
  pathGeometry,
  polylineLength,
  signedArea2,
  trimPolylines,
  viewBoxMap,
  type Polyline,
} from './path-geometry';

const square = (x: number, y: number, s: number, cw = true): Polyline => ({
  points: cw ? [x, y, x + s, y, x + s, y + s, x, y + s] : [x, y, x, y + s, x + s, y + s, x + s, y],
  closed: true,
});

describe('02.6.7 path geometry', () => {
  it('stretches the viewBox, or the bounds of d, onto the box', () => {
    const cmds = pathCommands('M10 10 L30 10 L30 20');
    expect(viewBoxMap(cmds, null, 100, 50)).toEqual({ sx: 5, sy: 5, tx: -50, ty: -50 });
    expect(viewBoxMap(cmds, [0, 0, 40, 40], 80, 20)).toEqual({ sx: 2, sy: 0.5, tx: -0, ty: -0 });
    // A horizontal line has no height: it is centered vertically, unscaled.
    const line = pathCommands('M0 5 L10 5');
    expect(viewBoxMap(line, null, 100, 40)).toEqual({ sx: 10, sy: 1, tx: -0, ty: 15 });
    // An invalid viewBox is ignored.
    expect(viewBoxMap(cmds, [0, 0, 0, 10], 20, 10)).toEqual(viewBoxMap(cmds, null, 20, 10));
  });

  it('flattens curves within the tolerance and closes subpaths', () => {
    const lines = flatten(pathCommands('M0 0 Q50 100 100 0 Z'), 0.25);
    expect(lines).toHaveLength(1);
    const l = lines[0]!;
    expect(l.closed).toBe(true);
    // Wang's formula: |p0 − 2p1 + p2| = 200 → ceil(sqrt(0.25·200/0.25)) = 15 segments.
    expect(l.points.length / 2).toBe(16);
    // The apex of the quadratic is at y = 50.
    const ys = l.points.filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys)).toBeCloseTo(50, 0);
    // A closing segment to the start point is implied, not repeated.
    const tri = flatten(pathCommands('M0 0 L10 0 L0 10 L0 0 Z'), 1)[0]!;
    expect(tri.points).toEqual([0, 0, 10, 0, 0, 10]);
  });

  it('trims over the total length of all subpaths', () => {
    const lines = flatten(pathCommands('M0 0 L100 0 M0 10 L100 10'), 1);
    expect(trimPolylines(lines, 0, 1)).toEqual(lines);
    expect(trimPolylines(lines, 0.25, 0.75)).toEqual([
      { points: [50, 0, 100, 0], closed: false },
      { points: [0, 10, 50, 10], closed: false },
    ]);
    // start > end draws the range between them; equal ends draw nothing.
    expect(trimPolylines(lines, 0.75, 0.25)).toEqual(trimPolylines(lines, 0.25, 0.75));
    expect(trimPolylines(lines, 0.5, 0.5)).toEqual([]);
    // A cut closed subpath becomes open and includes its closing segment.
    const sq = [square(0, 0, 10)];
    expect(polylineLength(sq[0]!)).toBe(40);
    expect(trimPolylines(sq, 0.5, 1)).toEqual([{ points: [10, 10, 0, 10, 0, 0], closed: false }]);
  });

  it('fills nested contours with the nonzero rule', () => {
    // Opposite windings: the inner square is a hole.
    const hole = fillRegions([square(0, 0, 100), square(25, 25, 50, false)]);
    expect(hole).toHaveLength(1);
    expect(hole[0]!.holes).toHaveLength(1);
    // Same winding: winding number 2 inside, still filled; no hole.
    const same = fillRegions([square(0, 0, 100), square(25, 25, 50)]);
    expect(same).toHaveLength(1);
    expect(same[0]!.holes).toHaveLength(0);
    // An island inside a hole is filled again.
    const island = fillRegions([square(0, 0, 100), square(20, 20, 60, false), square(40, 40, 20)]);
    expect(island).toHaveLength(2);
    expect(island.map((r) => r.holes.length)).toEqual([1, 0]);
    // Separate contours are separate regions; degenerate ones are skipped.
    expect(
      fillRegions([square(0, 0, 10), square(20, 0, 10), { points: [0, 0, 5, 5], closed: true }]),
    ).toHaveLength(2);
    expect(signedArea2(square(0, 0, 10).points)).toBe(200);
  });

  it('builds the geometry of a node', () => {
    const g = pathGeometry({
      d: 'M0 0 H10 V10 H0 Z M2 2 V8 H8 V2 Z',
      viewBox: null,
      width: 100,
      height: 100,
      trimStart: 0,
      trimEnd: 1,
      tolerance: 0.25,
    })!;
    expect(g.strokes).toHaveLength(2);
    expect(g.fills).toHaveLength(1);
    expect(g.fills[0]!.outer).toEqual([0, 0, 100, 0, 100, 100, 0, 100]);
    expect(g.fills[0]!.holes).toEqual([[20, 20, 20, 80, 80, 80, 80, 20]]);
    expect(
      pathGeometry({
        d: '',
        viewBox: null,
        width: 10,
        height: 10,
        trimStart: 0,
        trimEnd: 1,
        tolerance: 1,
      }),
    ).toBeNull();
    // Invalid data draws what precedes the error.
    const partial = pathGeometry({
      d: 'M0 0 L10 0 L10 10 Z L5',
      viewBox: [0, 0, 10, 10],
      width: 10,
      height: 10,
      trimStart: 0,
      trimEnd: 1,
      tolerance: 1,
    })!;
    expect(partial.fills).toHaveLength(1);
  });
});
