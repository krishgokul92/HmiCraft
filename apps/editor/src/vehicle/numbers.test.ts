/** 07 § 7.15 numbers from the driver's seat: angles of letters, covered parts and their outlines. */
import { describe, expect, it } from 'vitest';

import { CARS, isCycle, VEHICLES } from './cars';
import { planeOf, seatLook } from './cabin';
import type { Plane } from './geometry';
import {
  coveredPart,
  coveredShare,
  coverOutlines,
  fontSizeFor,
  letterAngle,
  mirroredCover,
  readingOf,
  type Cover,
  type SeenDisplay,
} from './numbers';

const AHEAD: Plane = { center: [0, 1, -1], right: [1, 0, 0], up: [0, 1, 0] };
const DISPLAY: SeenDisplay = {
  plane: AHEAD,
  meters: [0.4, 0.2],
  design: { width: 2000, height: 1000 },
};
/** A text of this size around a place, design px. */
const textAt = (x: number, y: number, size: number) => ({
  size,
  quad: [
    [x - 50, y - size / 2],
    [x + 50, y - size / 2],
    [x + 50, y + size / 2],
    [x - 50, y + size / 2],
  ] as const,
});
const cover = (...rows: string[]): Cover => ({
  cols: rows[0]!.length,
  rows: rows.length,
  cells: rows.flatMap((r) => [...r].map((c) => (c === '#' ? 1 : 0))),
});

describe('07.15 how large letters appear', () => {
  it('the angle of a capital letter in the middle of a display', () => {
    // 50 px are 10 mm at a distance of 1 m; the capitals take 0.8 of it.
    const angle = letterAngle([0, 1, 0], DISPLAY, textAt(1000, 500, 50), 0.8);
    expect(angle).toBeCloseTo((2 * Math.atan(0.004 / 1) * 180 * 60) / Math.PI, 9);
    expect(readingOf(angle)).toBe('good');
    expect([19.9, 15.9, 11.9].map(readingOf)).toEqual(['acceptable', 'small', 'tooSmall']);
  });

  it('a display seen at a slant, and a text far from its middle, appear smaller', () => {
    const eye = [0, 1, 0] as const;
    const straight = letterAngle(eye, DISPLAY, textAt(1000, 500, 50));
    const tilted: Plane = { ...AHEAD, up: [0, Math.cos(1), Math.sin(1)] };
    expect(letterAngle(eye, { ...DISPLAY, plane: tilted }, textAt(1000, 500, 50))).toBeCloseTo(
      straight * Math.cos(1),
      2,
    );
    expect(letterAngle(eye, DISPLAY, textAt(1950, 500, 50))).toBeLessThan(straight);
  });

  it('the font size for an angle gives that angle again', () => {
    for (const vehicle of VEHICLES.filter((v) => !isCycle(v))) {
      const place = { vehicle, steering: 'left' } as const;
      const { eye } = seatLook(place, 'driver', 'average');
      const display: SeenDisplay = {
        plane: planeOf(place, 'cluster'),
        meters: [0.29203, 0.10951],
        design: { width: 1920, height: 720 },
      };
      const size = fontSizeFor(12, eye, display);
      // The plan's table: 24 px for the sedan.
      expect(size).toBeGreaterThan(22);
      expect(size).toBeLessThan(25);
      expect(letterAngle(eye, display, textAt(960, 360, size))).toBeCloseTo(12, 3);
      expect(CARS[vehicle].info.fits.cluster.width[1]).toBeGreaterThan(292);
    }
  });
});

describe('07.15 what is covered', () => {
  const C = cover('##....', '#.....', '......', '......');

  it('the part of the display, and of a text', () => {
    expect(coveredShare(C)).toBeCloseTo(3 / 24, 12);
    const design = { width: 600, height: 400 };
    const box = (x0: number, y0: number, x1: number, y1: number) =>
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ] as const;
    expect(coveredPart(C, box(0, 0, 200, 100), design)).toBe(1);
    expect(coveredPart(C, box(100, 0, 300, 200), design)).toBeCloseTo(0.25, 12);
    expect(coveredPart(C, box(-300, 0, 100, 100), design)).toBe(1);
    expect(coveredPart(C, box(300, 200, 500, 300), design)).toBe(0);
    expect(coveredPart(C, box(900, 900, 950, 950), design)).toBe(0);
  });

  it('in the mirrored car it is on the other side', () => {
    expect(mirroredCover(C)).toEqual(cover('....##', '.....#', '......', '......'));
    expect(mirroredCover(mirroredCover(C))).toEqual(C);
  });

  it('has closed outlines that reach the edges of the display', () => {
    const [line, ...more] = coverOutlines(C);
    expect(more).toEqual([]);
    const xs = line!.map((p) => p[0]);
    const ys = line!.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...xs)).toBeCloseTo(2 / 6, 12);
    expect(Math.max(...ys)).toBeCloseTo(2 / 4, 12);
    // A hole has a line of its own; nothing covered has none, all covered goes around.
    expect(coverOutlines(cover('####', '#..#', '####'))).toHaveLength(2);
    expect(coverOutlines(cover('....', '....'))).toEqual([]);
    const all = coverOutlines(cover('##', '##'));
    expect(all).toHaveLength(1);
    expect(coverOutlines(cover('#.', '.#'))).toHaveLength(2);
  });
});
