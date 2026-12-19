/** The quiet tip of the canvas (07 § 7.3): one line that fits what you do. */
import { describe, expect, it } from 'vitest';

import { canvasTip, type TipState } from './CanvasHints';

const text = (s: Partial<TipState>) =>
  canvasTip({ drawing: false, selected: [], inGroup: false, wheelZooms: true, ...s })
    .map(([key, words]) => `${key} ${words}`)
    .join(' · ');

describe('07.3 the canvas tip', () => {
  it('fits what is selected, the group you are in and the tool', () => {
    expect(text({})).toBe('Right-click to choose any layer here · Wheel zooms');
    expect(text({ wheelZooms: false })).toMatch(/\+wheel zooms$/);
    expect(text({ inGroup: true })).toBe(
      'Esc goes back out of the group · Right-click to choose any layer here',
    );
    expect(text({ selected: ['group'] })).toBe(
      'Double-click to go inside · Alt+click selects what lies below',
    );
    expect(text({ selected: ['instance'] })).toMatch(/^Double-click opens its component/);
    expect(text({ selected: ['rect'] })).toBe(
      'Alt+click selects what lies below · Shift+2 zooms to it',
    );
    expect(text({ selected: ['group', 'rect'] })).toMatch(/^Alt\+click/);
    expect(text({ drawing: true, selected: ['rect'] })).toBe('Drag to draw · V to select again');
  });
});
