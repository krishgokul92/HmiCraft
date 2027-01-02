/** 07 § 7.25: the client's panel, with a host that has the values at once. */
import { DemoPanel, type DemoCase, type DemoHost, type DemoState } from '@hmicraft/player';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() =>
  vi.useFakeTimers({
    toFake: ['performance', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  }),
);
afterEach(() => vi.useRealTimers());

const set = (path: string, value: string | number | boolean, hold?: boolean) =>
  ({ do: 'set', path: `data.car.${path}`, value, ...(hold ? { hold } : {}) }) as const;
const useCase = (id: string, steps: DemoCase['steps'], fresh = false): DemoCase => ({
  kind: 'case',
  id,
  name: id,
  steps,
  ...(fresh ? { fresh: true as const } : {}),
});

function setup(...cases: DemoCase[]) {
  const start: DemoState = {
    theme: 'night',
    data: { 'data.car.fuel': 72, 'data.car.belt': true, 'data.car.speed': 50 },
  };
  let state = start;
  const asked: string[] = [];
  const put = (path: string, value: unknown): void => {
    state = { ...state, data: { ...state.data, [path]: value ?? start.data[path] } };
    panel.update(state);
  };
  const host: DemoHost = {
    write: (path, value) => {
      asked.push(`write ${path.slice(9)} ${String(value)}`);
      put(path, value);
    },
    hold: (path, value) => {
      asked.push(`hold ${path.slice(9)} ${String(value)}`);
      put(path, value);
    },
    look: (look) => {
      asked.push(`look ${String(look.theme)}`);
      state = { ...state, ...look };
      panel.update(state);
    },
    show: () => asked.push('show'),
    key: (key) => asked.push(`key ${key}`),
    restart: () => {
      asked.push('restart');
      state = start;
      panel.update(state);
    },
  };
  const panel = new DemoPanel(
    {
      title: 'x',
      groups: [
        {
          name: 'All',
          controls: [
            ...cases,
            { kind: 'number', name: 'Fuel', path: 'data.car.fuel', min: 0, max: 100 },
          ],
        },
      ],
    },
    host,
  );
  panel.update(state);
  const button = (name: string): HTMLElement =>
    [...panel.element.shadowRoot!.querySelectorAll<HTMLElement>('button, input')].find(
      (b) => (b.getAttribute('aria-label') ?? b.textContent) === name,
    )!;
  /** Presses, and lets the prototype answer. */
  const press = (name: string): void => {
    button(name).click();
    vi.advanceTimersByTime(500);
    panel.update(state);
  };
  const isOn = (name: string) => button(name).getAttribute('aria-checked') === 'true';
  return { asked, press, isOn, button, panel, put, data: () => state.data };
}

describe('07.25 use cases that set values', () => {
  it('on, and off again with what was there before', () => {
    const t = setup(useCase('low', [set('fuel', 7), set('belt', false)]));
    t.press('low');
    expect(t.isOn('low')).toBe(true);
    expect(t.data()).toMatchObject({ 'data.car.fuel': 7, 'data.car.belt': false });
    t.press('low');
    expect(t.isOn('low')).toBe(false);
    expect(t.data()).toMatchObject({ 'data.car.fuel': 72, 'data.car.belt': true });
  });

  it('a simulated value runs by itself again', () => {
    const t = setup(useCase('fast', [set('speed', 135, true)]));
    t.press('fast');
    t.press('fast');
    expect(t.asked).toEqual(['hold speed 135', 'hold speed null']);
  });

  it('two for one value: one at a time, and the last one off brings the first value back', () => {
    const t = setup(useCase('low', [set('fuel', 15)]), useCase('critical', [set('fuel', 5)]));
    t.press('low');
    t.press('critical');
    expect([t.isOn('low'), t.isOn('critical')]).toEqual([false, true]);
    t.press('critical');
    expect([t.isOn('low'), t.isOn('critical')]).toEqual([false, false]);
    expect(t.data()['data.car.fuel']).toBe(72);
  });

  it('another one for one of its values puts back its other ones, too', () => {
    const a = useCase('a', [set('speed', 135, true), set('belt', false)]);
    const t = setup(a, useCase('b', [set('speed', 60, true)]));
    t.press('a');
    t.press('b');
    expect([t.isOn('a'), t.isOn('b')]).toEqual([false, true]);
    expect(t.data()).toMatchObject({ 'data.car.speed': 60, 'data.car.belt': true });
    t.press('b');
    expect(t.asked.at(-1)).toBe('hold speed null');
    // Nothing is left of the earlier ones.
    t.put('data.car.belt', false);
    t.press('a');
    t.press('a');
    expect(t.data()['data.car.belt']).toBe(false);
  });

  it('the client moves one of its values: it is over, and what it set stays', () => {
    const t = setup(useCase('low', [set('fuel', 7), set('belt', false)]));
    t.press('low');
    const slider = t.button('Fuel') as HTMLInputElement;
    slider.value = '30';
    slider.dispatchEvent(new Event('input'));
    expect(t.data()).toMatchObject({ 'data.car.fuel': 30, 'data.car.belt': false });
    t.press('low');
    t.press('low');
    expect(t.data()).toMatchObject({ 'data.car.fuel': 30, 'data.car.belt': false });
  });

  it('a value that changes otherwise switches it off; pressed again, it sets it anew', () => {
    const t = setup(useCase('low', [set('fuel', 7)]));
    t.press('low');
    t.put('data.car.fuel', 40);
    expect(t.isOn('low')).toBe(false);
    t.press('low');
    expect(t.data()['data.car.fuel']).toBe(7);
    t.press('low');
    expect(t.data()['data.car.fuel']).toBe(40);
  });
});

describe('07.25 use cases that are played', () => {
  const drive = useCase(
    'drive',
    [set('belt', false), { do: 'wait', ms: 2000 }, set('fuel', 9)],
    true,
  );

  it('the button plays, shows that it does, and stops', () => {
    const t = setup(drive);
    t.press('Play drive');
    expect(t.asked.slice(0, 3)).toEqual(['restart', 'look night', 'write belt false']);
    expect(t.button('Stop drive').className).toContain('playing');
    t.press('Stop drive');
    vi.advanceTimersByTime(5000);
    expect(t.data()['data.car.fuel']).toBe(72);
    expect(t.button('Play drive').textContent).toContain('2\u00a0s');
  });

  it('a switch for the speed while a drive runs: off again, the speed runs by itself', () => {
    const t = setup(
      useCase('go', [
        { ...set('speed', 100, true), overMs: 2000 },
        { do: 'wait', ms: 1000 },
        { do: 'set', path: 'data.car.speed', value: null, hold: true },
      ]),
      useCase('fast', [set('speed', 135, true)]),
    );
    t.press('Play go');
    t.press('fast');
    expect(t.data()['data.car.speed']).toBe(135);
    expect(t.button('Play go')).toBeTruthy();
    t.press('fast');
    expect(t.asked.at(-1)).toBe('hold speed null');
  });

  it('the prototype starts over, but day stays day', () => {
    const day = useCase('day', [{ do: 'set', path: 'theme', value: 'day' }]);
    const t = setup(drive, day);
    t.press('day');
    t.press('Play drive');
    expect(t.asked.slice(0, 4)).toEqual(['look day', 'restart', 'look day', 'write belt false']);
  });

  it('moves to another window: what it has set stays, what it plays ends', () => {
    const low = useCase('low', [set('fuel', 7)]);
    const t = setup(drive, low);
    t.press('low');
    t.panel.moveTo(document.implementation.createHTMLDocument());
    expect(t.isOn('low')).toBe(true);
    t.press('low');
    expect(t.data()['data.car.fuel']).toBe(72);
    t.press('Play drive');
    t.panel.moveTo(document);
    expect(t.button('Play drive')).toBeTruthy();
  });

  it('the client takes a value over: it ends', () => {
    const t = setup(drive);
    t.press('Play drive');
    const slider = t.button('Fuel') as HTMLInputElement;
    slider.value = '30';
    slider.dispatchEvent(new Event('input'));
    vi.advanceTimersByTime(5000);
    expect(t.data()['data.car.fuel']).toBe(30);
    expect(t.button('Play drive')).toBeTruthy();
  });
});
