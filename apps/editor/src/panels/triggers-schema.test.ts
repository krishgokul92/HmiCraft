import { describe, expect, it } from 'vitest';

import { UNFINISHED } from '../ui/typed-text';
import { parseAs } from './trigger-fields';
import {
  ACTION_DEFS,
  docEvents,
  filtersFor,
  newAction,
  nodeEvents,
  summarizeAction,
} from './triggers-schema';

describe('07.7 Triggers panel schema', () => {
  it('offers pointer events everywhere, behavior events by behavior, and custom events', () => {
    const plain = { id: 'n_a', type: 'rect', name: 'a' };
    expect(nodeEvents(plain, [])).toEqual([
      'click',
      'press',
      'release',
      'longPress',
      'cancel',
      'hoverEnter',
      'hoverLeave',
    ]);
    // P1: swipe with `pressable.swipe`, focus events with `focusable`.
    const swiper = { ...plain, behaviors: { pressable: { swipe: true }, focusable: {} } };
    expect(nodeEvents(swiper, [])).toEqual(
      expect.arrayContaining(['swipe', 'focusIn', 'focusOut']),
    );
    expect(nodeEvents(plain, [])).not.toContain('swipe');
    const scroller = { ...plain, behaviors: { scrollable: { axis: 'y' } } };
    expect(nodeEvents(scroller, [])).toContain('scrollEnd');
    expect(nodeEvents(scroller, [])).not.toContain('dragStart');
    const slider = { ...plain, behaviors: { draggable: { mode: 'value' } } };
    expect(nodeEvents(slider, ['changed'])).toEqual(
      expect.arrayContaining(['valueChanged', 'dragEnd', 'changed']),
    );
    expect(docEvents('screen').slice(0, 4)).toEqual([
      'created',
      'pageEnter',
      'pageShown',
      'pageExit',
    ]);
    expect(docEvents('component')).not.toContain('pageEnter');
  });

  it('has filter fields per event (03.2)', () => {
    expect(filtersFor('dataChanged')).toEqual(['path']);
    expect(filtersFor('keyDown')).toEqual(['key']);
    expect(filtersFor('stateEntered')).toEqual(['group', 'state']);
    expect(filtersFor('click')).toEqual([]);
  });

  it('covers every P0 action of 03.3 with required arguments', () => {
    const names = ACTION_DEFS.map((a) => a.name);
    for (const n of [
      'setState',
      'cycleState',
      'setProperty',
      'resetProperty',
      'setData',
      'navigate',
      'back',
      'openOverlay',
      'closeOverlay',
      'playAnimation',
      'stopAnimation',
      'pauseAnimation',
      'resumeAnimation',
      'playClip',
      'stopClip',
      'setTheme',
      'setLocale',
      'startTimer',
      'stopTimer',
      'wait',
      'if',
      'emit',
      'log',
    ])
      expect(names).toContain(n);
    expect(newAction('if')).toEqual({ action: 'if', when: 'true', then: [] });
    expect(newAction('wait')).toEqual({ action: 'wait', ms: 500 });
    expect(newAction('navigate')).toEqual({ action: 'navigate', to: '' });
  });

  it('summarizes actions and parses literals', () => {
    expect(
      summarizeAction({ action: 'setData', path: 'data.a', value: { $bind: 'event.value' } }),
    ).toBe('data.a set ƒ(event.value)');
    expect(summarizeAction({ action: 'navigate', to: 'scr_a', host: 'n_host' })).toBe(
      '→ scr_a on n_host',
    );
    expect(parseAs('any', '42')).toBe(42);
    expect(parseAs('any', '-1.5')).toBe(-1.5);
    expect(parseAs('any', 'true')).toBe(true);
    expect(parseAs('any', 'kmh')).toBe('kmh');
    expect(parseAs('any', ' ')).toBe('');
    expect(parseAs('vec3', '[3.1, 1.45, 5]')).toEqual([3.1, 1.45, 5]);
    expect(parseAs('text', '42')).toBe('42');
    expect(parseAs('color', '#FF0000FF')).toBe('#FF0000FF');
    expect(parseAs('paint', '{"type":"linear"}')).toEqual({ type: 'linear' });
    // A number in the middle of being typed is not a text.
    for (const begun of ['-', '.', '-.']) expect(parseAs('number', begun)).toBe(UNFINISHED);
    expect(['1.', '.5', '-0.0'].map((t) => parseAs('number', t))).toEqual([1, 0.5, 0]);
  });
});
