/** 07 § 7.25: playing a use case step by step. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CaseRunner,
  caseTimes,
  isInstantCase,
  type CaseProgress,
  type DemoCase,
  type DemoStep,
} from './demo-cases';

const set = (path: string, value: string | number | boolean | null, rest: object = {}): DemoStep =>
  ({ do: 'set', path: `data.${path}`, value, ...rest }) as DemoStep;
const wait = (ms: number): DemoStep => ({ do: 'wait', ms });
const made = (steps: DemoStep[], rest: object = {}): DemoCase => ({
  kind: 'case',
  id: 'c',
  name: 'C',
  steps,
  ...rest,
});

let done: [string, unknown, number][];
let values: Record<string, unknown>;
let runner: CaseRunner;
let clock: number;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
  done = [];
  values = { 'data.speed': 0 };
  const note = (what: string, v: unknown = null) => done.push([what, v, clock]);
  runner = new CaseRunner(
    {
      set: (step, v) => {
        values[step.path] = v;
        note(step.path.slice(5), v);
      },
      show: () => note('show'),
      press: (key) => note('press', key),
      restart: () => note('restart'),
      value: (path) => values[path],
    },
    () => clock,
  );
});
afterEach(() => {
  runner.stop();
  vi.useRealTimers();
});
/** Lets time pass in small steps, as the page does. */
const pass = (ms: number): void => {
  for (const end = clock + ms; clock < end;) {
    clock = Math.min(end, clock + 10);
    vi.advanceTimersByTime(10);
  }
};
const names = () => done.map(([what]) => what);

describe('07.25 times of a use case', () => {
  it('a wait and a number on its way hold up the next step, unless it goes along', () => {
    const speed = set('speed', 100, { overMs: 4000 });
    expect(caseTimes([set('a', 1), wait(500), speed, set('b', 1)])).toEqual({
      starts: [0, 0, 500, 4500],
      total: 4500,
    });
    expect(caseTimes([{ ...speed, along: true } as DemoStep, set('b', 1), wait(1000)])).toEqual({
      starts: [0, 0, 0],
      total: 4000,
    });
  });

  it('only values, at once: a switch', () => {
    expect(isInstantCase(made([set('a', 1), set('b', true)]))).toBe(true);
    for (const other of [
      made([set('a', 1)], { fresh: true }),
      made([set('a', 1), wait(1)]),
      made([set('a', 1, { overMs: 10 })]),
      made([set('a', null)]),
      made([{ do: 'press', key: 'x' }]),
      made([]),
    ])
      expect(isInstantCase(other)).toBe(false);
  });
});

describe('07.25 playing', () => {
  it('the steps in their order, and the end is told', () => {
    const told: CaseProgress[] = [];
    runner.play(
      made([
        set('gear', 'P', { label: 'Gear P' }),
        wait(1000),
        { do: 'press', key: 'ArrowRight' },
        { do: 'show' },
      ]),
      (p) => told.push(p),
    );
    expect(names()).toEqual(['gear']);
    pass(900);
    expect(names()).toEqual(['gear']);
    expect(told.at(-1)).toMatchObject({ label: 'Gear P' });
    expect(told.at(-1)?.share).toBeCloseTo(0.9, 1);
    pass(200);
    expect(names()).toEqual(['gear', 'press', 'show']);
    expect(told.at(-1)).toBeNull();
    expect(runner.running).toBeNull();
  });

  it('a number moves evenly from where it is, and ends on its value', () => {
    values['data.speed'] = 20;
    runner.play(made([set('speed', 100, { overMs: 1000 })]));
    pass(500);
    expect(values['data.speed']).toBeGreaterThan(50);
    expect(values['data.speed']).toBeLessThan(70);
    pass(600);
    expect(values['data.speed']).toBe(100);
    expect(runner.running).toBeNull();
    const moved = done.map(([, v]) => v as number);
    expect(moved).toEqual([...moved].sort((a, b) => a - b));
  });

  it('whole numbers stay whole', () => {
    runner.play(made([set('speed', 7, { overMs: 1000, whole: true })]));
    pass(1100);
    expect(done.every(([, v]) => Number.isInteger(v))).toBe(true);
  });

  it('a later step takes a number over where it is', () => {
    runner.play(
      made([
        set('speed', 100, { overMs: 2000, along: true }),
        wait(1000),
        set('speed', 0, { overMs: 1000 }),
      ]),
    );
    pass(1100);
    expect(values['data.speed']).toBeLessThan(60);
    pass(1200);
    expect(values['data.speed']).toBe(0);
  });

  it('starts over first, and waits until the prototype is there', () => {
    runner.play(made([set('gear', 'P')], { fresh: true }));
    expect(names()).toEqual(['restart']);
    pass(400);
    expect(names()).toEqual(['restart', 'gear']);
  });

  it('a page that slept in the background catches up in order', () => {
    runner.play(made([set('a', 1), wait(1000), set('b', 1), wait(1000), set('a', 2)]));
    clock = 60_000;
    vi.advanceTimersByTime(40);
    expect(names()).toEqual(['a', 'b', 'a']);
    expect(runner.running).toBeNull();
  });

  it('a key comes after the values before it are there, and holds up what follows', () => {
    runner.play(made([set('page', 2), { do: 'press', key: 'ArrowRight' }, set('gear', 'D')]));
    expect(names()).toEqual(['page']);
    pass(200);
    expect(names()).toEqual(['page', 'press', 'gear']);
    const [page, press] = done;
    expect(press![2] - page![2]).toBeGreaterThanOrEqual(80);
    expect(runner.running).toBeNull();
  });

  it('stopped, it lets go what it would have let go in the end', () => {
    const drive = made([
      set('speed', 100, { overMs: 1000, hold: true }),
      wait(1000),
      set('speed', null, { hold: true }),
    ]);
    runner.play(drive);
    pass(500);
    runner.stop();
    expect(done.at(-1)?.slice(0, 2)).toEqual(['speed', null]);
    // Played to its end, that happens once.
    done = [];
    runner.play(drive);
    pass(3000);
    expect(done.filter(([, v]) => v === null)).toHaveLength(1);
  });

  it('another one ends it; so does the client who takes a value over', () => {
    const first = made([wait(1000), set('a', 1)]);
    const told = vi.fn();
    runner.play(first, told);
    const second = made([set('speed', 100, { overMs: 1000 }), set('gear', 'D')]);
    runner.play(second);
    expect(told).toHaveBeenLastCalledWith(null);
    pass(100);
    runner.touched('data.other');
    expect(runner.running).toBe(second);
    runner.touched('data.speed');
    expect(runner.running).toBeNull();
    const before = done.length;
    pass(2000);
    expect(done).toHaveLength(before);
  });
});
