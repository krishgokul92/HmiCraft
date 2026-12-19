import { describe, expect, it } from 'vitest';

import { project } from './gizmo-math';
import {
  boxScreenRect,
  marqueeSelection,
  pointScreenRect,
  rectFromPoints,
  rectsIntersect,
} from './marquee';
import { viewFromCamera } from './orbit';

const VIEW = viewFromCamera(
  { position: [0, 0, 10], target: [0, 0, 0], fov: 45 },
  { x: 0, y: 0, width: 800, height: 600 },
);

describe('07.14 marquee selection', () => {
  it('spans rectangles from two points in any order and tests overlap', () => {
    expect(rectFromPoints([50, 80], [10, 20])).toEqual({ x: 10, y: 20, width: 40, height: 60 });
    const r = { x: 0, y: 0, width: 10, height: 10 };
    expect(rectsIntersect(r, { x: 5, y: 5, width: 10, height: 10 })).toBe(true);
    expect(rectsIntersect(r, { x: 10, y: 10, width: 0, height: 0 })).toBe(true);
    expect(rectsIntersect(r, { x: 11, y: 0, width: 5, height: 5 })).toBe(false);
    expect(rectsIntersect(r, { x: 3, y: 4, width: 0, height: 0 })).toBe(true);
  });

  it('projects a box to the screen rectangle of its corners', () => {
    const b = { min: [-1, -1, -1] as const, max: [1, 1, 1] as const };
    const r = boxScreenRect(VIEW, { min: [...b.min], max: [...b.max] })!;
    // The near face (z = 1) is the largest on screen.
    const corner = project(VIEW, [1, 1, 1])!;
    expect(r.x + r.width).toBeCloseTo(corner.x, 6);
    expect(r.y).toBeCloseTo(corner.y, 6);
    expect(r.x + r.width / 2).toBeCloseTo(400, 6);
    expect(r.y + r.height / 2).toBeCloseTo(300, 6);
  });

  it('clips boxes at the near plane and drops those behind the camera', () => {
    // From in front of the camera to behind it: the visible part reaches past the screen.
    const across = boxScreenRect(VIEW, { min: [0.5, -0.5, 5], max: [1.5, 0.5, 15] })!;
    expect(across).not.toBeNull();
    expect(across.x + across.width).toBeGreaterThan(800);
    expect(across.x).toBeGreaterThan(400);
    expect(boxScreenRect(VIEW, { min: [-1, -1, 12], max: [1, 1, 14] })).toBeNull();
  });

  it('projects points as zero-size rectangles', () => {
    const r = pointScreenRect(VIEW, [1, 0, 0])!;
    const p = project(VIEW, [1, 0, 0])!;
    expect(r.width).toBe(0);
    expect(r.height).toBe(0);
    expect(r.x).toBeCloseTo(p.x, 6);
    expect(pointScreenRect(VIEW, [0, 0, 20])).toBeNull();
  });

  it('selects the hits, or with Shift toggles them in the starting selection', () => {
    expect(marqueeSelection([], ['a', 'b'])).toEqual(['a', 'b']);
    expect(marqueeSelection(['a', 'c'], ['a', 'b'])).toEqual(['c', 'b']);
    expect(marqueeSelection(['a'], [])).toEqual(['a']);
  });
});
