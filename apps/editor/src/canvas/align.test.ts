import { describe, expect, it } from 'vitest';

import { alignDeltas, distributeDeltas, equalSpacingHints, matchSizes } from './align';

const boxes = [
  { id: 'a', x: 0, y: 0, width: 10, height: 10 },
  { id: 'b', x: 30, y: 20, width: 20, height: 10 },
  { id: 'c', x: 100, y: 5, width: 10, height: 30 },
];

describe('07.3 alignment bar', () => {
  it('aligns to the selection bounds', () => {
    expect([...alignDeltas(boxes, 'left')]).toEqual([
      ['b', [-30, 0]],
      ['c', [-100, 0]],
    ]);
    expect(alignDeltas(boxes, 'right').get('a')).toEqual([100, 0]);
    expect(alignDeltas(boxes, 'center').get('b')).toEqual([15, 0]);
    expect(alignDeltas(boxes, 'bottom').get('a')).toEqual([0, 25]);
    expect(alignDeltas(boxes, 'middle').get('c')).toEqual([0, 0 + 17.5 - 20]);
    expect(alignDeltas([boxes[0]!], 'left').size).toBe(0);
  });

  it('distributes with equal gaps, keeping the outermost boxes', () => {
    const d = distributeDeltas(boxes, 'x');
    // Span 0..110, sizes 40, so each of the two gaps is 35: b moves to x = 45.
    expect(d.get('b')).toEqual([15, 0]);
    expect(d.has('a')).toBe(false);
    expect(d.has('c')).toBe(false);
    expect(distributeDeltas(boxes.slice(0, 2), 'x').size).toBe(0);
  });

  it('matches the first box size', () => {
    expect([...matchSizes(boxes, 'width')]).toEqual([['b', 10]]);
    expect([...matchSizes(boxes, 'height')]).toEqual([['c', 10]]);
  });

  it('finds equal spacing between siblings in a row', () => {
    const row = [
      { x: 0, y: 0, width: 10, height: 10 },
      { x: 30, y: 0, width: 10, height: 10 },
    ];
    const hints = equalSpacingHints({ x: 60, y: 0, width: 10, height: 10 }, row, 0.5);
    expect(hints).toHaveLength(1);
    expect(hints[0]).toMatchObject({ axis: 'x', gap: 20 });
    expect(equalSpacingHints({ x: 65, y: 0, width: 10, height: 10 }, row, 0.5)).toHaveLength(0);
  });
});
