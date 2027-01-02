/** 07 § 7.25: use cases that a project suggests, from its state rules and its gear and speed. */
import type { ClientDemoCase } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import { demoProblem, demoTarget, suggestClientDemo } from './client-demo';
import { loadProject, type Store } from './store';

const doc = (kind: string, rest: object): string =>
  JSON.stringify({ format: `hmicraft.${kind}`, formatVersion: 1, ...rest });

function project(
  fields: Record<string, unknown>,
  groups: Readonly<Record<string, readonly (readonly [state: string, when: string])[]>>,
  props: Record<string, unknown> = {},
): Store {
  return loadProject([
    {
      path: 'project.hmc.json',
      text: doc('project', {
        id: 'prj_demo1',
        name: 'Demo',
        startScreen: 'scr_main',
        locales: ['en-US'],
        defaultLocale: 'en-US',
        themes: ['night'],
        defaultTheme: 'night',
        deviceProfiles: [{ id: 'dev_a', name: 'A', width: 1920, height: 720, class: 'embedded' }],
      }),
    },
    {
      path: 'screens/main.screen.json',
      text: doc('screen', {
        id: 'scr_main',
        name: 'Main',
        designSize: [1920, 720],
        stateGroups: Object.entries(groups).map(([name, rules], i) => ({
          id: `sg_${i}`,
          name,
          states: ['rest', ...rules.map(([state]) => state)].map((s) => ({ name: s })),
          initial: 'rest',
          auto: rules.map(([state, when]) => ({ state, when })),
        })),
        root: { id: 'n_root', type: 'frame', name: 'root', props, children: [] },
      }),
    },
    { path: 'data/car.data.json', text: doc('data', { id: 'ds_car1', name: 'car', fields }) },
  ]).store;
}

const value = (type: string, v: unknown): object => ({ kind: 'value', type, value: v });
const wave = (min: number, max: number): object => ({ kind: 'signal', wave: 'sine', min, max });

const cases = (store: Store): ClientDemoCase[] =>
  (suggestClientDemo(store, 'scr_main').find((g) => g.name === 'Use cases')?.suggestions ?? [])
    .map((s) => s.control)
    .filter((c) => c.kind === 'case');
/** Name → the values it sets. */
const sets = (store: Store): Record<string, Record<string, unknown>> =>
  Object.fromEntries(
    cases(store).map((c) => [
      c.name,
      Object.fromEntries(c.steps.flatMap((s) => (s.do === 'set' ? [[s.path, s.value]] : []))),
    ]),
  );

describe('07.25 use cases from the states of the design', () => {
  it('a number beyond the limit of its rule, and past the rules before it', () => {
    const store = project(
      { soc: value('number', 78) },
      {
        batteryLevel: [
          ['critical', 'data.car.soc <= 10'],
          ['low', 'data.car.soc <= 20'],
        ],
      },
    );
    expect(sets(store)).toEqual({
      'Battery level: critical': { 'data.car.soc': 5 },
      // 20 less a little; 10 and less would be critical.
      'Battery level: low': { 'data.car.soc': 15 },
    });
  });

  it('a limit that is a value itself, on either side', () => {
    const fields = { speed: wave(0, 240), limit: value('number', 120) };
    const over = { 'Speed: over': { 'data.car.speed': 135 } };
    expect(
      sets(project(fields, { over: [['yes', 'data.car.speed > data.car.limit + 3']] })),
    ).toEqual(over);
    expect(
      sets(project(fields, { over: [['yes', 'data.car.limit + 3 < data.car.speed']] })),
    ).toEqual(over);
  });

  it('several values at once; not what one switch or choice does by itself', () => {
    const store = project(
      { speed: wave(0, 200), belt: value('boolean', true), mode: value('string', 'eco') },
      {
        chime: [['loud', '!data.car.belt && data.car.speed > 20']],
        belt: [['open', '!data.car.belt']],
        mode: [['sport', "data.car.mode == 'sport'"]],
      },
    );
    expect(sets(store)).toEqual({
      'Chime: loud': { 'data.car.belt': false, 'data.car.speed': expect.any(Number) as number },
    });
  });

  it('a rule that only asks for a number: 0 is a no', () => {
    const fields = { online: wave(1, 1), warn: value('integer', 0) };
    const rules = {
      line: [['silent', '!data.car.online']],
      lamp: [['lit', 'data.car.warn']],
    } as const;
    const store = project(fields, rules, { opacity: { $bind: 'data.car.warn > 2 ? 1 : 0' } });
    expect(sets(store)).toEqual({
      'Line: silent': { 'data.car.online': 0 },
      'Lamp: lit': { 'data.car.warn': 3 },
    });
    for (const c of cases(store)) expect(demoProblem(store, c)).toBeNull();
  });

  it('not one that goes out by itself, as another value runs', () => {
    const fields = { speed: wave(0, 240), limit: wave(80, 130), power: wave(0, 100) };
    const over = { limit: [['over', 'data.car.speed > data.car.limit']] } as const;
    expect(sets(project(fields, over))).toEqual({});
    // Nor one that an earlier rule takes over now and then.
    const two = {
      flow: [
        ['boost', 'data.car.power > 90'],
        ['fast', 'data.car.speed > 200'],
      ],
    } as const;
    expect(Object.keys(sets(project(fields, two)))).toEqual(['Flow: boost']);
  });

  it('nothing for a rule that is true from the start, that no value reaches or that is not data', () => {
    const store = project(
      { fuel: value('number', 5), level: value('number', 50) },
      {
        fuel: [['low', 'data.car.fuel < 12']],
        level: [['over', 'data.car.level > 100']],
        page: [['night', "theme == 'night' && data.car.level < 20"]],
      },
    );
    expect(cases(store)).toEqual([]);
  });
});

describe('07.25 start and drive off', () => {
  const gear = value('string', 'D');
  const props = {
    opacity: { $bind: "data.car.gear == 'P' ? 1 : data.car.gear == 'R' ? 0.5 : 0" },
    rotation: { $bind: 'mapRange(data.car.speed, 0, 240, -135, 135)' },
  };

  it('from P to D and up to speed; a simulated speed then runs by itself again', () => {
    const [drive] = cases(project({ gear, speed: wave(0, 130) }, {}, props));
    expect(drive).toMatchObject({ id: 'driveOff', name: 'Start and drive off', fresh: true });
    expect(drive?.steps).toEqual([
      { do: 'set', path: 'data.car.gear', value: 'P' },
      { do: 'set', path: 'data.car.speed', value: 0 },
      { do: 'wait', ms: 3000 },
      { do: 'set', path: 'data.car.gear', value: 'D' },
      { do: 'wait', ms: 1000 },
      { do: 'set', path: 'data.car.speed', value: 100, overMs: 6000 },
      { do: 'wait', ms: 2000 },
      { do: 'set', path: 'data.car.speed', value: null },
    ]);
  });

  it('a speed that someone sets stays', () => {
    const [drive] = cases(project({ gear, speed: value('number', 30) }, {}, props));
    expect(drive?.steps.at(-1)).toMatchObject({ value: 100, overMs: 6000 });
  });

  it('two speeds, of which the design shows one at a time: both, together', () => {
    const rotation = { $bind: 'data.car.gear == 1 ? data.car.speed : data.car.roadSpeed' };
    const fields = { gear, speed: wave(0, 130), roadSpeed: value('number', 30) };
    const [drive] = cases(project(fields, {}, { ...props, rotation }));
    const numbers = drive?.steps.filter((s) => s.do === 'set' && typeof s.value === 'number');
    expect(numbers?.map((s) => s.do === 'set' && [s.path.slice(9), s.value, s.along])).toEqual([
      ['speed', 0, undefined],
      ['roadSpeed', 0, undefined],
      ['speed', 100, true],
      ['roadSpeed', 100, undefined],
    ]);
  });

  it('a fan is not a car', () => {
    const rotation = { $bind: 'data.car.speed + data.car.fanSpeed + data.car.animationSpeed' };
    const fields = {
      gear,
      speed: wave(0, 240),
      fanSpeed: value('integer', 3),
      animationSpeed: value('number', 100),
    };
    const [drive] = cases(project(fields, {}, { ...props, rotation }));
    const paths = new Set(drive?.steps.flatMap((s) => (s.do === 'set' ? [s.path] : [])));
    expect([...paths]).toEqual(['data.car.gear', 'data.car.speed']);
  });

  it('not without a speed', () => {
    expect(cases(project({ gear }, {}, { opacity: props.opacity }))).toEqual([]);
  });
});

describe('07.25 a use case in the list', () => {
  const store = project(
    { speed: wave(0, 200), belt: value('boolean', true) },
    { belt: [['open', '!data.car.belt && data.car.speed > 20']] },
  );
  const made = (steps: ClientDemoCase['steps']): ClientDemoCase => ({
    kind: 'case',
    id: 'case1',
    name: 'Mine',
    steps,
  });

  it('is known by its id, whatever its name', () => {
    expect(demoTarget(made([]))).toBe('case:case1');
  });

  it('names the step that does not work', () => {
    expect(demoProblem(store, made([]))).toBe('It has no steps yet.');
    const belt = { do: 'set', path: 'data.car.belt', value: false } as const;
    expect(demoProblem(store, made([belt, { do: 'wait', ms: 500 }]))).toBeNull();
    expect(
      demoProblem(store, made([belt, { do: 'set', path: 'data.car.roof', value: true }])),
    ).toBe('Step 2: This data field does not exist any more.');
    // Only a simulated value can be let go.
    expect(demoProblem(store, made([{ ...belt, value: null }]))).toMatch(/by itself/);
    expect(
      demoProblem(store, made([{ do: 'set', path: 'data.car.speed', value: null }])),
    ).toBeNull();
  });
});
