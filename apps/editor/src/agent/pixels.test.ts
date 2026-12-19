import { describe, expect, it } from 'vitest';

import {
  borderColor,
  colorAt,
  colorDistance,
  contentBox,
  cutOut,
  difference,
  differenceMap,
  hex,
  palette,
  scanLine,
  shift,
  type Pixels,
  type Rgb,
} from './pixels';

const BACK: Rgb = [16, 20, 28];
const BLUE: Rgb = [61, 139, 255];

/** A picture from a function of the position. */
function picture(width: number, height: number, f: (x: number, y: number) => Rgb): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++)
    data.set([...f(i % width, Math.floor(i / width)), 255], i * 4);
  return { width, height, data };
}

/** A blue box from 20/10 to 60/30 on a dark background, its left edge half covered at 20. */
const box = picture(100, 50, (x, y) =>
  x >= 20 && x < 60 && y >= 10 && y < 30
    ? x === 20
      ? (BACK.map((v, k) => (v + BLUE[k]!) / 2) as unknown as Rgb)
      : BLUE
    : BACK,
);

describe('11.8 measuring', () => {
  it('reads colors', () => {
    expect(hex(colorAt(box, 40, 20))).toBe('#3D8BFF');
    expect(hex(colorAt(box, 0, 0))).toBe('#10141C');
    expect(colorDistance([0, 0, 0], [255, 255, 255])).toBeCloseTo(1, 1);
    expect(colorDistance(BLUE, BLUE)).toBe(0);
    expect(colorDistance(BLUE, [62, 140, 255])).toBeLessThan(0.02);
  });

  it('finds where colors start and end along a line, soft edges included', () => {
    const runs = scanLine(box, [0, 20], [100, 20]);
    expect(runs.map((r) => [r.from, r.to, hex(r.start)])).toEqual([
      [0, 20.5, '#10141C'],
      [20.5, 60, '#3D8BFF'],
      [60, 100, '#10141C'],
    ]);
    expect(scanLine(box, [40, 0], [40, 50]).map((r) => [r.from, r.to])).toEqual([
      [0, 10],
      [10, 30],
      [30, 50],
    ]);
  });

  it('finds the faint edges of dark panels, also on a gradient', () => {
    const panel = picture(300, 6, (x) => {
      const g = 14 + x / 60;
      if (x < 100 || x >= 220) return [g, g + 5, g + 12];
      const soft = x === 100 ? 0.4 : 1;
      return [g + 4 * soft, g + 5 + 5 * soft, g + 12 + 7 * soft];
    });
    const runs = scanLine(panel, [0, 3], [300, 3]);
    expect(runs).toHaveLength(3);
    expect(Math.abs(runs[0]!.to - 100.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(runs[1]!.to - 220)).toBeLessThanOrEqual(1);
  });

  it('sees a gradient as one run with two colors', () => {
    const p = picture(200, 4, (x) => [x, x, 255 - x]);
    const runs = scanLine(p, [0, 2], [200, 2]);
    expect(runs).toHaveLength(1);
    expect(hex(runs[0]!.start)).toBe('#0000FF');
    expect(hex(runs[0]!.end)).toBe('#C7C738');
  });

  it('names the main colors, the background and the box of the content', () => {
    const all = { x: 0, y: 0, width: 100, height: 50 };
    const [first, second] = palette(box, all);
    expect([hex(first!.color), hex(second!.color)]).toEqual(['#10141C', '#3D8BFF']);
    expect(second!.share).toBeCloseTo(0.156, 2);
    expect(hex(borderColor(box, all))).toBe('#10141C');
    expect(contentBox(box, all)).toEqual({ x: 20, y: 10, width: 40, height: 20 });
    expect(contentBox(box, { x: 70, y: 0, width: 20, height: 20 })).toBeNull();
  });

  it('scores a difference and says where it is', () => {
    const moved = picture(100, 50, (x, y) =>
      x >= 30 && x < 70 && y >= 10 && y < 30 ? BLUE : BACK,
    );
    expect(difference(box, box, 10)).toEqual({ score: 100, changed: 0, spots: [] });
    const d = difference(box, moved, 10);
    expect(d.changed).toBeCloseTo(0.08, 2);
    expect(d.score).toBeLessThan(99);
    // Both ends of the box changed; seen apart, neither shows where the whole box went.
    expect(d.spots.map((w) => w.box.x).sort()).toEqual([20, 60]);
    const small = (x0: number) =>
      picture(100, 50, (x, y) => (x >= x0 && x < x0 + 12 && y >= 20 && y < 28 ? BLUE : BACK));
    const [spot] = difference(small(40), small(43), 10).spots;
    expect(spot).toMatchObject({
      reference: { x: 40, y: 20, width: 12, height: 8 },
      actual: { x: 43, y: 20, width: 12, height: 8 },
      edgesOnly: false,
    });
    expect(shift(spot!.reference!, spot!.actual!)).toEqual([-3, 0, 0, 0]);
    // Half covered edges in one picture, full ones in the other: nothing to correct.
    const soft = (k: number) =>
      picture(60, 60, (x, y) => {
        const inside = x >= 20 && x <= 40 && y >= 20 && y <= 40;
        const edge = x === 20 || x === 40;
        const part = inside ? (edge ? k : 1) : 0;
        return BACK.map((v, i) => v + (BLUE[i]! - v) * part) as unknown as Rgb;
      });
    expect(difference(soft(0.3), soft(0.8), 10).spots.every((w) => w.edgesOnly)).toBe(true);
    const map = differenceMap(box, moved);
    expect(map.data[(20 * 100 + 65) * 4]).toBeGreaterThan(200);
    expect(map.data[0]).toBeLessThan(40);
  });

  it('cuts an object out of its background but keeps holes', () => {
    const ring = picture(40, 40, (x, y) => {
      const r = Math.hypot(x - 19.5, y - 19.5);
      return r < 15 && r > 6 ? BLUE : BACK;
    });
    const alpha = (p: Pixels, x: number, y: number) => p.data[(y * 40 + x) * 4 + 3];
    const out = cutOut(ring);
    expect(alpha(out, 0, 0)).toBe(0);
    expect(alpha(out, 8, 20)).toBe(255);
    expect(alpha(out, 19, 19)).toBe(255);
    expect(alpha(ring, 0, 0)).toBe(255);
  });
});
