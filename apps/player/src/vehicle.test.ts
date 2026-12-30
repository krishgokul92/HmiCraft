/** 07 § 7.15 the in-vehicle view: where the displays are on the page, and their light. */
import { describe, expect, it } from 'vitest';

import {
  cssMatrix,
  displayAt,
  invert3,
  lightChanged,
  mapPoint,
  meanLight,
  usableDisplay,
} from './vehicle';

/** A display seen at a slant: its right edge is farther away. */
const SLANT = [300, 0, 100, 40, 200, 50, 0.4, 0, 1];
const slanted = { matrix: SLANT, width: 960, height: 360 };
const flat = { matrix: [200, 0, 500, 0, 100, 60, 0, 0, 1], width: 200, height: 100 };

const rounded = (at: ReturnType<typeof displayAt>) =>
  at && { display: at.display, u: +at.u.toFixed(9), v: +at.v.toFixed(9) };

describe('07.15 displays in the vehicle', () => {
  it('a matrix and its inverse lead back to the same place', () => {
    const back = invert3(SLANT)!;
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [0.3, 0.8],
      [1, 1],
    ] as const) {
      const p = mapPoint(SLANT, u, v)!;
      const w = back[6]! * p[0] + back[7]! * p[1] + back[8]!;
      expect((back[0]! * p[0] + back[1]! * p[1] + back[2]!) / w).toBeCloseTo(u, 9);
      expect((back[3]! * p[0] + back[4]! * p[1] + back[5]!) / w).toBeCloseTo(v, 9);
    }
    expect(invert3([1, 2, 3, 2, 4, 6, 0, 0, 1])).toBeNull();
  });

  it('the CSS transform puts the corners of the box where the matrix puts those of the picture', () => {
    const n = /matrix3d\(([^)]*)\)/.exec(cssMatrix(slanted))![1]!.split(',').map(Number);
    expect(n).toHaveLength(16);
    for (const [u, v] of [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ] as const) {
      const [x, y] = [u * slanted.width, v * slanted.height];
      // Columns, as CSS writes them.
      const w = n[3]! * x + n[7]! * y + n[15]!;
      const [wantedX, wantedY] = mapPoint(SLANT, u, v)!;
      expect((n[0]! * x + n[4]! * y + n[12]!) / w).toBeCloseTo(wantedX, 6);
      expect((n[1]! * x + n[5]! * y + n[13]!) / w).toBeCloseTo(wantedY, 6);
    }
  });

  it('a point of the page is on the display that is seen there', () => {
    const displays = [slanted, flat];
    const [x, y] = mapPoint(SLANT, 0.25, 0.5)!;
    const at = displayAt(displays, x, y)!;
    expect(at.display).toBe(0);
    expect(at.u).toBeCloseTo(0.25, 9);
    expect(at.v).toBeCloseTo(0.5, 9);
    expect(rounded(displayAt(displays, 600, 110))).toEqual({ display: 1, u: 0.5, v: 0.5 });
    expect(displayAt(displays, 5, 5)).toBeNull();
    expect(displayAt([null, null], 600, 110)).toBeNull();
    // A pointer that went down on it keeps it beyond the edge.
    expect(rounded(displayAt([null, flat], 720, 110, true))).toEqual({
      display: 1,
      u: 1.1,
      v: 0.5,
    });
  });

  it('takes only displays that can be shown', () => {
    expect(usableDisplay(flat)).toEqual(flat);
    expect(usableDisplay(null)).toBeNull();
    expect(usableDisplay({ ...flat, matrix: [1, 2, 3] })).toBeNull();
    expect(usableDisplay({ ...flat, matrix: [...SLANT.slice(0, 8), NaN] })).toBeNull();
    expect(usableDisplay({ ...flat, width: 0 })).toBeNull();
  });

  it('the light of a picture is the mean of its colors as light, not as numbers', () => {
    const half = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]);
    expect(meanLight(half)).toEqual([0.5, 0.5, 0.5]);
    expect(meanLight(new Uint8ClampedArray([188, 0, 0, 255]))[0]).toBeCloseTo(0.503, 2);
    expect(meanLight(new Uint8ClampedArray())).toEqual([0, 0, 0]);
  });

  it('light that changed too little to be seen is not sent', () => {
    expect(lightChanged([], [[0, 0, 0]])).toBe(true);
    expect(lightChanged([[0.2, 0.1, 0]], [[0.203, 0.1, 0.001]])).toBe(false);
    expect(lightChanged([[0.2, 0.1, 0]], [[0.25, 0.1, 0]])).toBe(true);
  });
});
