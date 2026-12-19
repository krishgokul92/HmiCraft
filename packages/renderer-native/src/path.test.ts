import { describe, expect, it } from 'vitest';

import { pathProps } from './path';

describe('02.6.7 path props for the native drawing', () => {
  it('turns path data into numbers, as the deploy tool does', () => {
    const p = pathProps('M 10 20 L 30 20 Q 40 30 30 40 C 20 50 10 40 10 30 Z', [0, 0, 50, 50]);
    expect(p.commands).toEqual([
      0, 10, 20, 1, 30, 20, 2, 40, 30, 30, 40, 3, 20, 50, 10, 40, 10, 30, 4,
    ]);
    expect(p.viewBox).toEqual([0, 0, 50, 50]);
  });

  it('without a view box takes the bounds of the path', () => {
    expect(pathProps('M 10 20 L 30 60', undefined).viewBox).toEqual([10, 20, 20, 40]);
    expect(pathProps('', null)).toEqual({ commands: [], viewBox: [0, 0, 1, 1] });
  });
});
