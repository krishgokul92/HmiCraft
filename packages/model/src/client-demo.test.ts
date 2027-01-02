/** 07 § 7.25: the buttons that a project could give a client, read from the project. */
import type { ClientDemoControl } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

import {
  demoField,
  demoProblem,
  likelyClientDemo,
  suggestClientDemo,
  type DemoSuggestionGroup,
} from './client-demo';
import { unitOf, wordsOf } from './client-demo-names';
import { loadProject, type Store } from './store';
import { driveDemoFiles } from './test-utils';

const text = (v: unknown): string => JSON.stringify(v);

/** A project with one screen, a component and a data document. */
function project(options: {
  fields: Record<string, unknown>;
  props?: Record<string, unknown>;
  screen?: Record<string, unknown>;
  children?: unknown[];
  component?: Record<string, unknown>;
  source?: string;
  can?: unknown;
  themes?: string[];
  locales?: string[];
  tokens?: Record<string, unknown>;
}): Store {
  const { source = 'car', themes = ['night'], locales = ['en-US'] } = options;
  const doc = (kind: string, rest: object) => ({
    format: `hmicraft.${kind}`,
    formatVersion: 1,
    ...rest,
  });
  const files = [
    {
      path: 'project.hmc.json',
      text: text(
        doc('project', {
          id: 'prj_demo1',
          name: 'Demo',
          startScreen: 'scr_main',
          locales,
          defaultLocale: locales[0],
          themes,
          defaultTheme: themes[0],
          deviceProfiles: [{ id: 'dev_a', name: 'A', width: 1920, height: 720, class: 'embedded' }],
        }),
      ),
    },
    {
      path: 'screens/main.screen.json',
      text: text(
        doc('screen', {
          id: 'scr_main',
          name: 'Main',
          designSize: [1920, 720],
          ...options.screen,
          root: {
            id: 'n_root',
            type: 'frame',
            name: 'root',
            props: options.props ?? {},
            children: options.children ?? [],
          },
        }),
      ),
    },
    {
      path: `data/${source}.data.json`,
      text: text(
        doc('data', {
          id: 'ds_car1',
          name: source,
          fields: options.fields,
          ...(options.can === undefined ? {} : { can: options.can }),
        }),
      ),
    },
    ...(options.component === undefined
      ? []
      : [
          {
            path: 'components/part.component.json',
            text: text(doc('component', { id: 'cmp_part', name: 'Part', ...options.component })),
          },
        ]),
    ...(options.tokens === undefined
      ? []
      : [{ path: 'themes/tokens.json', text: text(doc('tokens', { tokens: options.tokens })) }]),
  ];
  return loadProject(files).store;
}

const bind = (expr: string): object => ({ $bind: expr });
const value = (type: string, v: unknown, rest: object = {}): object => ({
  kind: 'value',
  type,
  value: v,
  ...rest,
});
const all = (groups: readonly DemoSuggestionGroup[]) => groups.flatMap((g) => g.suggestions);
const at = (store: Store, path: string) =>
  all(suggestClientDemo(store, 'scr_main')).find(
    (s) => 'path' in s.control && s.control.path === path,
  );

describe('07.25 names', () => {
  it('writes field names as words, and takes the unit out of them', () => {
    expect(wordsOf('lowBeam')).toBe('Low beam');
    expect(wordsOf('battery12v')).toBe('Battery 12v');
    expect(wordsOf('HUD_on')).toBe('HUD on');
    expect(unitOf('batteryPct')).toBe('%');
    expect(unitOf('cruiseKmh')).toBe('km/h');
    expect(unitOf('speed')).toBeUndefined();
  });
});

describe('07.25 suggestions', () => {
  it('a switch for a yes/no field, but only if something shows it', () => {
    const store = project({
      fields: { lowBeam: value('boolean', true), unused: value('boolean', false) },
      props: { opacity: bind('data.car.lowBeam ? 1 : 0') },
    });
    expect(at(store, 'data.car.lowBeam')).toEqual({
      control: { kind: 'switch', name: 'Low beam', path: 'data.car.lowBeam' },
      likely: true,
    });
    expect(at(store, 'data.car.unused')).toBeUndefined();
  });

  it('a choice for a text that is compared with words, in the order of the state group', () => {
    const store = project({
      fields: { gear: value('string', 'D'), song: value('string', 'Coastline') },
      props: {
        opacity: bind("data.car.gear == 'R' ? 1 : 0"),
        visible: bind("data.car.song != ''"),
      },
      screen: {
        stateGroups: [
          {
            id: 'sg_gear',
            name: 'gear',
            states: ['P', 'R', 'N', 'D'].map((name) => ({ name, overrides: [] })),
            initial: 'P',
            auto: ['P', 'R', 'N', 'D'].map((s) => ({ when: `data.car.gear == '${s}'`, state: s })),
          },
        ],
      },
    });
    expect(at(store, 'data.car.gear')?.control).toMatchObject({
      kind: 'choice',
      options: ['P', 'R', 'N', 'D'].map((v) => ({ name: v, value: v })),
    });
    // Free text is not a choice.
    expect(at(store, 'data.car.song')).toBeUndefined();
  });

  it('finds the words through the params of a component', () => {
    const store = project({
      fields: { mode: value('string', 'eco') },
      children: [
        {
          id: 'n_part',
          type: 'instance',
          name: 'part',
          component: 'cmp_part',
          params: { mode: bind('data.car.mode') },
        },
      ],
      component: {
        params: { mode: { type: 'string', default: '' } },
        root: {
          id: 'n_in',
          type: 'frame',
          name: 'in',
          props: { opacity: bind("param.mode == 'sport' ? 1 : 0") },
          children: [],
        },
      },
    });
    const control = at(store, 'data.car.mode')?.control;
    expect(control?.kind === 'choice' && control.options.map((o) => o.value)).toEqual([
      'sport',
      'eco',
    ]);
  });

  it('a slider: as far as the buttons of the design go, in their steps', () => {
    const store = project({
      source: 'climate',
      fields: { left: value('number', 21.5), fan: value('integer', 3) },
      props: { opacity: bind('data.climate.left / 30'), visible: bind('data.climate.fan > 4') },
      screen: {
        triggers: [
          {
            on: 'keyDown',
            key: 'u',
            do: [
              {
                action: 'setData',
                path: 'data.climate.left',
                value: bind('min(28, data.climate.left + 0.5)'),
              },
            ],
          },
          {
            on: 'keyDown',
            key: 'd',
            do: [
              {
                action: 'setData',
                path: 'data.climate.left',
                value: bind('max(16, data.climate.left - 0.5)'),
              },
            ],
          },
        ],
      },
    });
    expect(at(store, 'data.climate.left')).toMatchObject({
      control: { min: 16, max: 28, step: 0.5, unit: '°C' },
      likely: true,
    });
    // `fan > 4` tells a level 5 apart.
    expect(at(store, 'data.climate.fan')?.control).toMatchObject({ min: 0, max: 5, step: 1 });
    // Keys that only change a value are no buttons of their own.
    expect(all(suggestClientDemo(store, 'scr_main')).some((s) => s.control.kind === 'key')).toBe(
      false,
    );
  });

  it('a simulated speed: to the end of the dial that shows it', () => {
    const store = project({
      fields: { speed: { kind: 'signal', wave: 'sine', min: 0, max: 130 } },
      props: { rotation: bind('mapRange(data.car.speed, 0, 240, -135, 135)') },
    });
    expect(at(store, 'data.car.speed')?.control).toMatchObject({ min: 0, max: 240, step: 1 });
  });

  it('the temperature outside is not one that someone sets', () => {
    const store = project({
      source: 'climate',
      fields: { outside: value('number', 20), right: value('number', 20) },
      props: { opacity: bind('data.climate.outside'), rotation: bind('data.climate.right') },
    });
    expect(at(store, 'data.climate.outside')?.control).toMatchObject({ min: -20, max: 50 });
    expect(at(store, 'data.climate.right')?.control).toMatchObject({ min: 16, max: 30 });
  });

  it('a wave that does not move gets a guess around its value, with a step', () => {
    const store = project({
      fields: { stops: { kind: 'signal', wave: 'constant', min: 11, max: 11 } },
      props: { opacity: bind('data.car.stops') },
    });
    expect(at(store, 'data.car.stops')).toMatchObject({
      control: { min: 0, max: 20 },
      likely: false,
    });
    const control = at(store, 'data.car.stops')?.control;
    expect(control?.kind === 'number' && control.step).toBeGreaterThan(0);
  });

  it('a number without a known range gets a guess, which is not ticked', () => {
    const store = project({
      fields: { rangeKm: value('number', 420) },
      props: { opacity: bind('data.car.rangeKm') },
    });
    expect(at(store, 'data.car.rangeKm')).toMatchObject({
      control: { name: 'Range', min: 0, max: 1000, unit: 'km' },
      likely: false,
    });
  });

  it('takes the range of the CAN signal that feeds a field', () => {
    const store = project({
      fields: { rpm: value('number', 800, { can: { message: 'Engine', signal: 'Rpm' } }) },
      props: { opacity: bind('data.car.rpm') },
      can: {
        messages: [
          { name: 'Engine', id: 1, signals: [{ name: 'Rpm', start: 0, length: 16, max: 8000 }] },
        ],
      },
    });
    expect(at(store, 'data.car.rpm')?.control).toMatchObject({ min: 0, max: 8000, unit: 'rpm' });
    expect(demoField(store, 'data.car.rpm')?.writable).toBe(false);
  });

  it('the welcome, day and night, languages and the keys that turn pages come first', () => {
    const store = project({
      themes: ['day', 'night'],
      locales: ['en-US', 'de-DE'],
      tokens: { paper: { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } } },
      props: { fill: { $token: 'paper' } },
      fields: { on: value('boolean', true) },
      screen: {
        stateGroups: [
          { id: 'sg_page', name: 'page', initial: 'a', states: [{ name: 'a' }, { name: 'b' }] },
        ],
        triggers: [
          { on: 'keyDown', key: 'ArrowRight', do: [{ action: 'cycleState', group: 'page' }] },
          {
            on: 'keyDown',
            key: 'ArrowLeft',
            do: [{ action: 'cycleState', group: 'page', reverse: true }],
          },
        ],
        animations: [{ name: 'welcome', durationMs: 800, autoplay: true, tracks: [] }],
      },
    });
    const general = suggestClientDemo(store, 'scr_main')[0]!;
    expect(general.name).toBe('General');
    expect(general.suggestions.map((s) => [s.control.kind, s.control.name, s.likely])).toEqual([
      ['start', 'Welcome animation', true],
      ['choice', 'Day and night', true],
      ['choice', 'Language', true],
      ['key', 'Previous page', true],
      ['key', 'Next page', true],
    ]);
  });

  it('day and night are ticked only when something on the screens changes with them', () => {
    const color = (day: string, night: string) => ({ type: 'color', values: { day, night } });
    const tokens = {
      ink: color('#111111FF', '#EEEEEEFF'),
      brand: color('#FF0000FF', '#FF0000FF'),
      edge: { type: 'color', value: { $token: 'ink' } },
      loop: { type: 'color', value: { $token: 'loop' } },
    };
    const ticked = (rest: Partial<Parameters<typeof project>[0]>) =>
      at(
        project({
          themes: ['day', 'night'],
          tokens,
          fields: { on: value('boolean', true) },
          ...rest,
        }),
        'theme',
      )?.likely;
    // The tokens every new project has are there, but these screens have colors of their own.
    expect(ticked({ props: { fill: '#123456FF' } })).toBe(false);
    expect(ticked({ props: { fill: { $token: 'brand' } } })).toBe(false);
    expect(ticked({ props: { fill: { $token: 'loop' } } })).toBe(false);
    expect(ticked({ props: { fill: { $token: 'ink' } } })).toBe(true);
    expect(ticked({ props: { fill: { $token: 'edge' } } })).toBe(true);
    expect(ticked({ props: { opacity: bind("theme == 'day' ? 1 : 0.6") } })).toBe(true);
    expect(ticked({ screen: { triggers: [{ on: 'themeChanged', do: [] }] } })).toBe(true);
    // A component that no screen shows does not count.
    const root = { id: 'n_part', type: 'frame', name: 'part', props: { fill: { $token: 'ink' } } };
    expect(ticked({ component: { root } })).toBe(false);
    const placed = { id: 'n_one', type: 'component', name: 'one', component: 'cmp_part' };
    expect(ticked({ component: { root }, children: [placed] })).toBe(true);
  });

  it('the sample project: a list that the project format accepts', () => {
    const files = driveDemoFiles();
    const store = loadProject(files).store;
    const demo = likelyClientDemo(suggestClientDemo(store, 'scr_shell'));
    expect(demo.groups.map((g) => g.name)).toEqual(['General', 'Use cases', 'Settings', 'Vehicle']);
    const withDemo = files.map((f) => {
      if (f.path !== 'project.hmc.json') return f;
      const p = JSON.parse(f.text) as { settings?: object };
      return { ...f, text: text({ ...p, settings: { ...p.settings, clientDemo: demo } }) };
    });
    const loaded = loadProject(withDemo).store;
    expect(loaded.validate().filter((p) => p.path.startsWith('/settings'))).toEqual([]);
  });
});

describe('07.25 what does not work any more', () => {
  const store = project({
    themes: ['day', 'night'],
    fields: { on: value('boolean', true), gear: value('string', 'P'), fan: value('integer', 1) },
  });
  const problem = (c: ClientDemoControl) => demoProblem(store, c);

  it('names it', () => {
    expect(problem({ kind: 'switch', name: 'On', path: 'data.car.on' })).toBeNull();
    expect(problem({ kind: 'switch', name: 'Off', path: 'data.car.off' })).toMatch(/not exist/);
    expect(problem({ kind: 'start', name: 'Again' })).toBeNull();
    // The field got another type: a switch cannot write it.
    expect(problem({ kind: 'switch', name: 'Gear', path: 'data.car.gear' })).toMatch(/type/);
    expect(problem({ kind: 'number', name: 'On', path: 'data.car.on', min: 0, max: 1 })).toMatch(
      /type/,
    );
    const levels = (value: string | number): ClientDemoControl => ({
      kind: 'choice',
      name: 'Fan',
      path: 'data.car.fan',
      options: [{ name: 'Low', value }],
    });
    expect(problem(levels(1))).toBeNull();
    expect(problem(levels('1'))).toMatch(/type/);
    expect(
      problem({
        kind: 'choice',
        name: 'Theme',
        path: 'theme',
        options: [
          { name: 'Day', value: 'day' },
          { name: 'Dusk', value: 'dusk' },
        ],
      }),
    ).toBe('“Dusk” is not in the project any more.');
  });
});
