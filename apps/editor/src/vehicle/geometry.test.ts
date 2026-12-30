/** 07 § 7.15 the in-vehicle view: what the eyes see, and where. */
import { describe, expect, it } from 'vitest';

import {
  closeLook,
  corners,
  displayMatrix,
  drawnSize,
  fovFor,
  mirroredLook,
  mirroredPlane,
  pitchOf,
  placeSeen,
  turned,
  wholeLook,
  type Look,
  type Plane,
} from './geometry';

/** Straight ahead (−z), one meter in front of the eyes. */
const LOOK: Look = { eye: [0, 1, 0], target: [0, 1, -1], fov: 90 };
const PLANE: Plane = { center: [0, 1, -1], right: [1, 0, 0], up: [0, 1, 0] };
const round = (list: readonly (readonly number[])[]): number[][] =>
  list.map((p) => p.map((v) => Math.round(v * 1000) / 1000 + 0));

describe('07.15 seen from a seat', () => {
  it('a display straight ahead is where its size and distance say', () => {
    // 90° from top to bottom: 2 m high at a distance of 1 m, so 400 px are 1 m.
    const m = displayMatrix(LOOK, 1600, 800, PLANE, [1, 0.5])!;
    expect(round(corners(m))).toEqual([
      [600, 300],
      [1000, 300],
      [1000, 500],
      [600, 500],
    ]);
  });

  it('a display to the side is seen at a slant: its far edge is shorter', () => {
    const angle = Math.PI / 4;
    const right = [Math.cos(angle), 0, Math.sin(angle)] as const;
    const at = corners(
      displayMatrix(LOOK, 1600, 800, { ...PLANE, center: [0.5, 1, -1], right }, [0.6, 0.4])!,
    );
    const near = at[2]![1] - at[1]![1];
    const far = at[3]![1] - at[0]![1];
    expect(near).toBeGreaterThan(far * 1.2);
  });

  it('is nothing from behind, at its edge, or behind the eyes', () => {
    const from = (p: Partial<Plane>, look = LOOK) =>
      displayMatrix(look, 1600, 800, { ...PLANE, ...p }, [1, 0.5]);
    expect(from({ right: [-1, 0, 0] })).toBeNull();
    expect(from({ right: [0, 0, 1] })).toBeNull();
    expect(from({ center: [0, 1, 1] })).toBeNull();
    expect(from({}, { ...LOOK, target: [0, 1, 1] })).toBeNull();
  });

  it('a narrow stage shows as much from left to right as 16:9, a wide one more', () => {
    expect(fovFor(52, 1920, 1080)).toBe(52);
    expect(fovFor(52, 2400, 1000)).toBe(52);
    const across = (fov: number, aspect: number): number =>
      Math.tan((fov * Math.PI) / 360) * aspect;
    expect(across(fovFor(52, 1000, 1000), 1)).toBeCloseTo(across(52, 16 / 9), 9);
  });

  it('turning the head keeps the eyes where they are, and stops before straight up', () => {
    const right = turned(LOOK, 90, 0);
    expect(right.eye).toEqual(LOOK.eye);
    expect(round([right.target])).toEqual([[1, 1, 0]]);
    expect(round([turned(LOOK, 0, 30).target])).toEqual([[0, 1.5, -0.866]]);
    expect(turned(LOOK, 0, 300).target[1]).toBeCloseTo(1 + Math.sin((80 * Math.PI) / 180), 9);
  });

  it('a closer look fills the stage with the display, whatever its shape', () => {
    for (const [size, aspect] of [
      [[0.3, 0.1], 16 / 9],
      [[0.1, 0.3], 16 / 9],
      [[0.3, 0.2], 0.8],
    ] as const) {
      const look = closeLook(LOOK.eye, PLANE, size, aspect);
      const at = corners(displayMatrix(look, 1000 * aspect, 1000, PLANE, size)!);
      const wide = (at[1]![0] - at[0]![0]) / (1000 * aspect);
      const high = (at[2]![1] - at[1]![1]) / 1000;
      expect(Math.max(wide, high)).toBeCloseTo(1 / 1.12, 6);
    }
  });

  it('draws a display a little larger than it is seen, in steps, with the shape of its design', () => {
    const design = { width: 1920, height: 720 };
    const size = (k: number) =>
      drawnSize(displayMatrix(LOOK, 1600, 800, PLANE, [k, k * 0.375])!, design);
    const { width, height } = size(0.95);
    expect(width).toBeGreaterThanOrEqual(380 * 1.2);
    expect(width).toBeLessThan(380 * 1.2 * 1.2);
    expect(width / height).toBeCloseTo(1920 / 720, 1);
    // A small turn of the head does not change it.
    expect(size(0.96)).toEqual({ width, height });
    expect(size(40).width).toBe(2400);
  });

  it('gives the distance and the angle below the horizon', () => {
    const p = placeSeen([0, 1, 0], { ...PLANE, center: [0, 0.6, -0.4] });
    expect(p.distance).toBeCloseTo(Math.hypot(0.4, 0.4), 9);
    expect(p.down).toBeCloseTo(45, 9);
  });

  it('a car in a mirror: every display is on the other side, its left edge still on the left', () => {
    const a = Math.PI / 9;
    const plane: Plane = {
      center: [0.4, 0.8, -0.9],
      right: [Math.cos(a), 0, Math.sin(a)],
      up: [Math.sin(a) * 0.17, 0.985, -Math.cos(a) * 0.17],
    };
    const look: Look = { eye: [-0.36, 1, 0.1], target: [-0.2, 0.9, -0.6], fov: 55 };
    const own = corners(displayMatrix(look, 1600, 900, plane, [0.3, 0.2])!);
    const other = corners(
      displayMatrix(mirroredLook(look), 1600, 900, mirroredPlane(plane), [0.3, 0.2])!,
    );
    const [tl, tr, br, bl] = own.map(([x, y]) => [1600 - x, y]) as [number, number][];
    const wanted = [tr, tl, bl, br];
    other.forEach((p, i) => {
      expect(p[0]).toBeCloseTo(wanted[i]![0], 6);
      expect(p[1]).toBeCloseTo(wanted[i]![1], 6);
    });
    expect(other[0]![0]).toBeLessThan(other[1]![0]);
  });

  it('knows how far up a look goes', () => {
    const at = (y: number): Look => ({ eye: [0, 1, 0], target: [0, 1 + y, -1], fov: 50 });
    expect(pitchOf(at(0))).toBeCloseTo(0, 9);
    expect(pitchOf(at(-1))).toBeCloseTo(-45, 9);
    expect(pitchOf(turned(at(-1), 30, 20))).toBeCloseTo(-25, 6);
  });

  it('a look at the whole of a display keeps every corner in the picture', () => {
    const a = Math.PI / 3.2;
    const plane: Plane = {
      center: [0.3, 0.9, -0.3],
      right: [Math.cos(a), 0, Math.sin(a)],
      up: [0, 1, 0],
    };
    const inside = (look: Look): boolean =>
      corners(displayMatrix(look, 1000, 600, plane, [0.4, 0.2])!).every(
        ([x, y]) => x > 0 && x < 1000 && y > 0 && y < 600,
      );
    expect(inside(closeLook([0, 1, 0], plane, [0.4, 0.2], 1000 / 600))).toBe(false);
    expect(inside(wholeLook([0, 1, 0], plane, [0.4, 0.2], 1000, 600))).toBe(true);
  });
});
