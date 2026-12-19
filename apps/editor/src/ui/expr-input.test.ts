import { describe, expect, it } from 'vitest';

import { applyCompletion } from './ExprInput';

describe('06.8 expression completion', () => {
  it('replaces the completed range and places the caret after it', () => {
    expect(
      applyCompletion('data.veh + 1', { from: 5, to: 8 }, { label: 'vehicle', kind: 'field' }),
    ).toEqual({
      source: 'data.vehicle + 1',
      caret: 12,
    });
    expect(
      applyCompletion(
        'form',
        { from: 0, to: 4 },
        { label: 'formatNumber', kind: 'function', insertText: 'formatNumber(' },
      ),
    ).toEqual({ source: 'formatNumber(', caret: 13 });
  });
});
