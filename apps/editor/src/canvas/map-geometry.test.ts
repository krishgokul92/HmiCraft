/** 07 § 7.3: the geometry of the minimap of an infinite canvas. */
import { describe, expect, it } from 'vitest';

import {
  centerAt,
  inView,
  mapFrame,
  mapPoint,
  mapWheel,
  MAP_HEIGHT,
  MAP_WIDTH,
  viewCenter,
  visibleRect,
} from './map-geometry';

const SIZE = { width: 900, height: 520 };
/** A 1920 × 1080 screen with layers parked to its left and below it. */
const CONTENT = { x: -700, y: 0, width: 2620, height: 1400 };

const contains = (
  outer: { x: number; y: number; width: number; height: number },
  inner: typeof outer,
) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height;

describe('07.3 minimap of the infinite canvas', () => {
  it('shows everything there is and the view, with room around them', () => {
    const view = { scale: 1, x: -500, y: -100 };
    const map = mapFrame(CONTENT, view, SIZE);
    expect(contains(map.world, CONTENT)).toBe(true);
    expect(contains(map.world, visibleRect(view, SIZE))).toBe(true);
    expect(map.world.x).toBeLessThan(CONTENT.x);
    // In the world's proportions, as large as the corner allows.
    expect(map.width === MAP_WIDTH || map.height === MAP_HEIGHT).toBe(true);
    expect(map.width / map.height).toBeCloseTo(map.world.width / map.world.height, 1);
  });

  it('takes in a view far away from everything', () => {
    const view = centerAt({ scale: 1, x: 0, y: 0 }, SIZE, [9000, 5000]);
    const map = mapFrame(CONTENT, view, SIZE);
    expect(contains(map.world, CONTENT)).toBe(true);
    expect(contains(map.world, visibleRect(view, SIZE))).toBe(true);
  });

  it('gives a very tall or very wide canvas a usable map', () => {
    const view = { scale: 1, x: 0, y: 0 };
    const tall = mapFrame({ x: 0, y: 0, width: 400, height: 8000 }, view, SIZE);
    expect(tall.height).toBe(MAP_HEIGHT);
    expect(tall.width / tall.height).toBeCloseTo(0.75, 1);
    const wide = mapFrame({ x: 0, y: 0, width: 40000, height: 300 }, view, SIZE);
    expect(wide.width).toBe(MAP_WIDTH);
    expect(wide.width / wide.height).toBeCloseTo(3, 1);
  });

  it('finds the canvas point under the pointer and holds it to the map', () => {
    const map = mapFrame(CONTENT, { scale: 1, x: 0, y: 0 }, SIZE);
    expect(mapPoint(map, 0.5, 0.5)).toEqual([
      map.world.x + map.world.width / 2,
      map.world.y + map.world.height / 2,
    ]);
    expect(mapPoint(map, -1, 2)).toEqual([map.world.x, map.world.y + map.world.height]);
  });

  it('moves the view at the same zoom so a point is in its middle', () => {
    const view = { scale: 2, x: 0, y: 0 };
    const next = centerAt(view, SIZE, [1440, 360]);
    expect(next.scale).toBe(2);
    const c = viewCenter(next, SIZE);
    expect(c[0]).toBeCloseTo(1440);
    expect(c[1]).toBeCloseTo(360);
    expect(inView(next, SIZE, [1440, 360])).toBe(true);
    expect(inView(next, SIZE, [0, 0])).toBe(false);
  });

  it('zooms with the wheel around the middle of the view', () => {
    const view = { scale: 0.5, x: 10, y: 20 };
    const closer = mapWheel(view, SIZE, -100);
    expect(closer.scale).toBeGreaterThan(0.5);
    const before = viewCenter(view, SIZE);
    const after = viewCenter(closer, SIZE);
    expect(after[0]).toBeCloseTo(before[0]);
    expect(after[1]).toBeCloseTo(before[1]);
  });
});
