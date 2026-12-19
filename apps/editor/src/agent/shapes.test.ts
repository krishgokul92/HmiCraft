/** 11 § 11.4: path data from a description. */
import { pathGeometry } from '@hmicraft/vector';
import { parsePathData, pathBounds } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { expandPaths, pathFrom } from './shapes';
import { setupTools } from './test-host';

/** The edges of a path, which must be valid. */
const box = (d: string) => {
  const r = parsePathData(d);
  expect(r.error ?? null).toBeNull();
  const { x, y, width, height } = pathBounds(r.commands)!;
  return { minX: x, minY: y, maxX: x + width, maxY: y + height };
};

describe('$path', () => {
  it('draws ticks from the first to the last, without the skipped ones', () => {
    const d = pathFrom({
      shape: 'marks',
      count: 5,
      center: [100, 100],
      radius: [80, 100],
      from: -90,
      to: 90,
    });
    expect(d).toBe(
      'M20 100 L0 100 M43.43 43.43 L29.29 29.29 M100 20 L100 0 M156.57 43.43 L170.71 29.29 M180 100 L200 100',
    );
    const minor = pathFrom({
      shape: 'marks',
      count: 5,
      center: [100, 100],
      radius: [80, 100],
      from: -90,
      to: 90,
      skip: 2,
    });
    expect(minor.match(/M/g)).toHaveLength(2);
  });

  it('draws closed blades that fill, on a circle and on a line', () => {
    const blades = pathFrom({
      shape: 'marks',
      count: 12,
      center: [500, 500],
      radius: [300, 400],
      width: [20, 30],
      twist: 6,
    });
    expect(blades.match(/Z/g)).toHaveLength(12);
    const geometry = pathGeometry({
      d: blades,
      viewBox: [0, 0, 1000, 1000],
      width: 1000,
      height: 1000,
      trimStart: 0,
      trimEnd: 1,
      tolerance: 0.5,
    });
    expect(geometry!.fills).toHaveLength(12);
    const b = box(blades);
    expect(b.minX).toBeGreaterThan(98);
    expect(b.maxX).toBeLessThan(902);
    // Up from a line to the right, leaning forward.
    expect(
      pathFrom({ shape: 'marks', count: 2, start: [0, 50], end: [100, 50], height: 40, lean: 10 }),
    ).toBe('M0 50 L10 10 M100 50 L110 10');
  });

  it('draws rings with a hole, crescents, arcs and dots', () => {
    const ring = pathFrom({
      shape: 'ring',
      center: [530, 239],
      radius: [520, 229],
      width: [7, 2.6],
    });
    expect(ring).toBe(
      'M10 239 A520 229 0 1 1 1050 239 A520 229 0 1 1 10 239 Z M17 239 A513 226.4 0 1 0 1043 239 A513 226.4 0 1 0 17 239 Z',
    );
    const arc = box(
      pathFrom({ shape: 'arc', center: [100, 100], radius: [90, 50], from: -90, to: 90 }),
    );
    expect(arc.minX).toBeCloseTo(10);
    expect(arc.minY).toBeCloseTo(50);
    expect(arc.maxY).toBeCloseTo(100);
    const dots = pathFrom({ shape: 'dots', count: 3, start: [10, 10], end: [90, 10], size: 8 });
    expect(dots.match(/Z/g)).toHaveLength(3);
    expect(box(dots).minX).toBeCloseTo(6);
  });

  it('draws charts that stay within their values, areas and round corners', () => {
    const points = [
      [0, 150],
      [110, 60],
      [220, 60],
      [330, 120],
    ];
    const chart = box(pathFrom({ shape: 'line', points, smooth: true }));
    expect(chart.minY).toBeGreaterThanOrEqual(59.9);
    expect(chart.maxY).toBeLessThanOrEqual(150.1);
    expect(pathFrom({ shape: 'line', points, base: 200 })).toMatch(/L330 200 L0 200 Z$/);
    expect(
      pathFrom({
        shape: 'line',
        points: [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        round: 20,
      }),
    ).toBe('M0 0 L80 0 Q100 0 100 20 L100 100');
  });

  it('says what is wrong', () => {
    expect(() => pathFrom({ shape: 'star' })).toThrow('"shape" is one of marks, dots');
    expect(() => pathFrom({ shape: 'ring', center: [1, 1], radius: 5, widht: 2 })).toThrow(
      'ring does not take "widht"',
    );
    expect(() => pathFrom({ shape: 'arc', center: [1, 1], radius: 5, from: 0 })).toThrow(
      '"to" is a number and is missing',
    );
    expect(() => pathFrom({ shape: 'marks', count: 9999, center: [0, 0], radius: [1, 2] })).toThrow(
      'from 1 to 500',
    );
  });

  it('works anywhere in an edit, and long path data is cut when it is read', async () => {
    expect(
      expandPaths({
        a: [
          {
            $path: {
              shape: 'line',
              points: [
                [0, 0],
                [1, 1],
              ],
            },
          },
        ],
        b: 2,
      }),
    ).toEqual({ a: ['M0 0 L1 1'], b: 2 });
    const { call } = setupTools();
    const made = await call('edit_project', {
      label: 'Scale',
      operations: [
        {
          op: 'create_document',
          kind: 'screen',
          name: 'Scale',
          data: {
            root: {
              children: [
                {
                  type: 'path',
                  name: 'scale',
                  props: {
                    d: { $path: { shape: 'marks', count: 60, center: 200, radius: [180, 200] } },
                  },
                },
              ],
            },
          },
        },
      ],
    });
    expect(made.ok, made.text).toBe(true);
    const read = await call('read_document', { doc: 'Scale', node: 'scale' });
    expect(read.text).toMatch(/"d":"M200 20 L200 0[^"]*… \[cut, \d+ characters\]"/);
    expect(
      (await call('read_document', { doc: 'Scale', node: 'scale', full: true })).text,
    ).not.toContain('[cut');
    const bad = await call('edit_project', {
      label: 'Bad',
      operations: [
        {
          op: 'set_props',
          doc: 'Scale',
          node: 'scale',
          props: { d: { $path: { shape: 'blob' } } },
        },
      ],
    });
    expect(bad.text).toContain('operations[0] (set_props): $path: "shape" is one of');
  });
});
