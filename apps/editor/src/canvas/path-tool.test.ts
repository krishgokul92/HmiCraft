import { describe, expect, it } from 'vitest';

import { inHandle, moveAnchor, pathAnchors, penCommands, penNodeProps } from './path-tool';

describe('07.3 Path tool (P1)', () => {
  it('builds lines and curves from anchors; handles mirror', () => {
    expect(inHandle({ at: [10, 10], out: [15, 5] })).toEqual([5, 15]);
    const cmds = penCommands(
      [
        { at: [0, 0], out: null },
        { at: [10, 0], out: null },
        { at: [20, 10], out: [25, 10] },
      ],
      false,
    );
    expect(cmds).toEqual([
      { op: 'M', x: 0, y: 0 },
      { op: 'L', x: 10, y: 0 },
      { op: 'C', x1: 10, y1: 0, x2: 15, y2: 10, x: 20, y: 10 },
    ]);
    // Closing with a curved anchor adds the closing curve, then Z.
    const closed = penCommands(
      [
        { at: [0, 0], out: [5, -5] },
        { at: [10, 0], out: null },
        { at: [10, 10], out: null },
      ],
      true,
    );
    expect(closed.map((c) => c.op)).toEqual(['M', 'C', 'L', 'C', 'Z']);
  });

  it('positions the node at the path bounds in parent space', () => {
    const props = penNodeProps(
      [
        { at: [110, 220], out: null },
        { at: [150, 240], out: null },
      ],
      false,
      [1, 0, 0, 1, -100, -200],
      Math.round,
    );
    expect(props).toEqual({
      x: 10,
      y: 20,
      width: 40,
      height: 20,
      d: 'M0 0L40 20',
      stroke: '#000000FF',
      strokeWidth: 2,
      viewBox: [0, 0, 40, 20],
      fill: null,
    });
    expect(
      penNodeProps([{ at: [0, 0], out: null }], false, [1, 0, 0, 1, 0, 0], Math.round),
    ).toBeNull();
    const tri = penNodeProps(
      [
        { at: [0, 0], out: null },
        { at: [10, 0], out: null },
        { at: [0, 10], out: null },
      ],
      true,
      [1, 0, 0, 1, 0, 0],
      Math.round,
    );
    expect(tri?.['d']).toBe('M0 0L10 0L0 10Z');
    expect(tri?.['fill']).toBe('#D9D9D9FF');
  });

  it('lists anchors in box space and moves one with its handles', () => {
    const d = 'M0 0 L10 0 C10 5 5 10 0 10 Z';
    // viewBox 10 × 10 onto a 100 × 50 box.
    expect(pathAnchors(d, [0, 0, 10, 10], 100, 50).map((a) => [a.index, ...a.at])).toEqual([
      [0, 0, 0],
      [1, 100, 0],
      [2, 0, 50],
    ]);
    // Moving anchor 1 by (10, 5) box px = (1, 1) viewBox units moves the next curve's first
    // control point too.
    expect(moveAnchor(d, [0, 0, 10, 10], 100, 50, 1, [10, 5])).toBe('M0 0L11 1C11 6 5 10 0 10Z');
    expect(moveAnchor(d, [0, 0, 10, 10], 100, 50, 2, [0, 0])).toBeNull();
    expect(moveAnchor(d, [0, 0, 10, 10], 100, 50, 9, [1, 1])).toBeNull();
  });
});
