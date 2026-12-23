/** 05 § 5.2, 07 § 7.9: what a design shows while no value comes in. */
import { describe, expect, it } from 'vitest';
import { NO_VALUE_CODE, canLackValue, suggestFallback } from './no-value';
import { quickFixes } from './quick-fixes';
import { loadProject, type Store } from './store';
import { applyWithUndoCheck, baseProjectFiles, screenFile } from './test-utils';
import type { JsonObject, JsonValue } from './types';

const signal = (min: number, max: number, designValue: number): JsonObject => ({
  kind: 'signal',
  wave: 'sine',
  min,
  max,
  periodMs: 4000,
  designValue,
});
const plain = (type: string, value: JsonValue, message?: string): JsonObject => ({
  kind: 'value',
  type,
  value,
  ...(message === undefined ? {} : { can: { message, signal: 'S' } }),
});

const CAR = {
  format: 'hmicraft.data',
  formatVersion: 1,
  id: 'ds_car',
  name: 'car',
  fields: {
    speed: signal(0, 240, 88),
    power: signal(-40, 130, 42),
    oil: signal(50, 130, 98),
    danger: { kind: 'sequence', type: 'number', source: 'ast_x', column: 'd', designValue: 2 },
    // Fed by a message with a time limit, and by one without.
    lamp: plain('boolean', true, 'Limited'),
    gear: plain('string', 'D', 'Limited'),
    title: plain('string', 'Night Drive', 'Limited'),
    range: plain('number', 412, 'Unlimited'),
    units: plain('string', 'kmh'),
  },
  can: {
    messages: [
      { name: 'Limited', id: 1, length: 8, timeoutMs: 500, signals: [] },
      { name: 'Unlimited', id: 2, length: 8, signals: [] },
    ],
  },
};

const node = (
  type: string,
  name: string,
  props: JsonObject,
  extra: JsonObject = {},
): JsonObject => ({
  id: `n_${name}`,
  type,
  name,
  ...extra,
  props,
});
const bind = (source: string, fallback?: JsonValue): JsonObject =>
  fallback === undefined ? { $bind: source } : { $bind: source, fallback };

function project(
  children: JsonObject[],
  components: JsonObject[] = [],
  data: JsonObject = CAR,
): Store {
  const { store } = loadProject(
    baseProjectFiles([
      screenFile({
        format: 'hmicraft.screen',
        formatVersion: 1,
        id: 'scr_home',
        name: 'Home',
        root: { id: 'n_root', type: 'group', name: 'root', children },
      }),
      { path: 'data/car.data.json', text: JSON.stringify(data) },
      ...components.map((c) => ({
        path: `components/${String(c['id']).slice(4)}.component.json`,
        text: JSON.stringify({ format: 'hmicraft.component', formatVersion: 1, ...c }),
      })),
    ]),
  );
  return store;
}

const gaps = (store: Store) => store.validate().filter((p) => p.code === NO_VALUE_CODE);

describe('07.6 what a binding shows without a value', () => {
  const store = project([
    node('text', 'label', { text: '88' }),
    node('rect', 'bar', { width: 240 }),
    node('ellipse', 'needle', {}),
    node('arc', 'dial', { startAngle: -135, endAngle: 40 }),
    node('path', 'line', {}),
  ]);
  const show = (name: string, prop: string, source: string) =>
    suggestFallback(store, { docId: 'scr_home', nodeId: `n_${name}`, prop }, source);

  it.each<[string, string]>([
    ['fixed(data.car.speed, 0)', '--'],
    ["fixed(data.car.power, 0) + ' kW'", '-- kW'],
    ["formatNumber(data.car.speed * 1000) + ' km'", '-- km'],
    ["formatDuration(data.car.speed * 60000, 'mm:ss')", '--:--'],
    ["'Zone 2: ' + fixed(data.car.oil, 1) + ' °C'", 'Zone 2: -- °C'],
    ["'Zone 2 ' + fixed(data.car.speed + 40, 0) + ' km/h'", 'Zone 2 -- km/h'],
    ["'Gear ' + upper(data.car.gear)", 'Gear -'],
    ['data.car.title', '--'],
    ['data.car.gear', '-'],
    ["data.car.speed < 1 ? 'N' : data.car.speed < 40 ? '1' : '2'", '-'],
    ["data.car.speed > 120 ? 'Too fast' : 'Fine'", '--'],
  ])('a text: %s', (source, text) => {
    expect(show('label', 'text', source)).toBe(text);
  });

  it.each<[string, string, string, JsonValue]>([
    // A lamp is off, also one that blinks.
    ['bar', 'visible', 'data.car.danger > 1', false],
    ['bar', 'opacity', 'data.car.danger > 1 ? 1 : 0.15', 0.15],
    ['bar', 'opacity', 'data.car.danger > 1 && time.ms % 600 < 300 ? 1 : 0', 0],
    ['bar', 'opacity', 'data.car.danger > 1 ? 1 : data.car.speed > 50 ? 0.5 : 0.2', 0.2],
    ['bar', 'fill', "data.car.danger > 1 ? '#FF0000' : '#22AA44'", '#22AA44FF'],
    // The brightness of something stays as it was drawn.
    ['bar', 'opacity', 'data.car.speed / 100', 0.88],
    // A bar is empty, wherever its scale begins.
    ['bar', 'width', '340 * data.car.speed / 240', 0],
    ['bar', 'width', '340 * (data.car.oil - 50) / 80', 0],
    ['bar', 'x', '100 + data.car.speed', 100],
    // A needle is at the start, or at 0 where the scale goes below it.
    ['needle', 'rotation', 'mapRange(data.car.speed, 0, 240, -135, 135, true)', -135],
    ['needle', 'rotation', 'mapRange(data.car.oil, 50, 130, -60, 60)', -60],
    ['needle', 'rotation', '-60 + (data.car.oil - 50) * 1.5', -135],
    ['needle', 'rotation', '-60 + (data.car.oil - 50) * 8', -60],
    ['needle', 'rotation', 'mapRange(data.car.power, -40, 130, -120, 135)', -60],
    // An arc and a line end where they start.
    ['dial', 'endAngle', 'mapRange(data.car.power, -40, 130, -120, 135)', -135],
    ['line', 'trimEnd', 'data.car.speed / 240', 0],
    // The side a setting picks is not what is missing.
    ['bar', 'width', "data.car.units == 'mph' ? 10 + data.car.speed : 20 + data.car.speed", 20],
  ])('%s %s: %s', (name, prop, source, value) => {
    expect(show(name, prop, source)).toEqual(value);
  });

  it.each([
    ['a constant', '12 * 2'],
    ['a plain value', 'data.car.units'],
    ['a message without a time limit', 'data.car.range'],
    ['a default of its own', "data.car.title ?? 'No music'"],
    ['a check for it', "data.car.speed == null ? 'Off' : 'On'"],
    ['a text that goes on without it', "'Gear ' + data.car.gear"],
    ['an expression that is not finished', 'fixed(data.car.speed'],
    ['a name that is not there', 'data.car.sped'],
  ])('nothing for %s', (_, source) => {
    expect(show('label', 'text', source)).toBeUndefined();
  });

  it('nothing in a project where no value comes from outside', () => {
    const still = project([node('text', 'label', { text: '88' })], [], {
      ...CAR,
      fields: { speed: plain('number', 88) },
    });
    const at = { docId: 'scr_home', nodeId: 'n_label', prop: 'text' };
    expect(suggestFallback(still, at, 'fixed(data.car.speed, 0)')).toBeUndefined();
  });
});

describe('07.9 bindings that look real without a value', () => {
  const lamp = (name: string, more: JsonObject = {}) =>
    node('ellipse', name, { opacity: bind('data.car.danger > 1 ? 1 : 0'), ...more });

  it('one warning per document; the fix gives all of them a fallback', () => {
    const store = project([
      lamp('brake'),
      node('text', 'speed', { text: bind('fixed(data.car.speed, 0)', '88') }),
      node('arc', 'ring', {
        startAngle: -135,
        endAngle: bind('mapRange(data.car.speed, 0, 240, -135, 135)', -36),
      }),
      node('rect', 'bar', { width: { $bind: 'data.car.speed * 2', smoothMs: 200 } }),
    ]);
    const found = gaps(store);
    expect(found.map((p) => [p.severity, p.docId, p.nodeId, p.path])).toEqual([
      ['warning', 'scr_home', 'n_brake', '/root/children/0/props/opacity'],
    ]);
    expect(found[0]!.message).toBe(
      'While no value comes in, these look as if they had one: brake (opacity 1), speed (text "88"), ring (endAngle -36) and 1 more',
    );
    const fixes = quickFixes(store, found[0]!);
    expect(fixes.map((f) => f.title)).toEqual(['Set what 4 bindings show without a value']);
    applyWithUndoCheck(store, fixes[0]!.command!);
    const children = (store.getDoc('scr_home')!.data['root'] as JsonObject)[
      'children'
    ] as JsonObject[];
    expect(children.map((c) => c['props'])).toEqual([
      { opacity: bind('data.car.danger > 1 ? 1 : 0', 0) },
      { text: bind('fixed(data.car.speed, 0)', '--') },
      {
        startAngle: -135,
        endAngle: bind('mapRange(data.car.speed, 0, 240, -135, 135)', -135),
      },
      { width: { $bind: 'data.car.speed * 2', fallback: 0, smoothMs: 200 } },
    ]);
    expect(gaps(store)).toEqual([]);
  });

  it('nothing to say about', () => {
    const store = project([
      // An empty text, a hidden part, a place.
      node('text', 'a', { text: bind('fixed(data.car.speed, 0)'), x: bind('data.car.speed') }),
      node('rect', 'b', { visible: bind('data.car.danger > 1') }),
      // A fallback somebody chose, and one the expression has itself.
      node('rect', 'c', { opacity: bind('data.car.danger > 1 ? 1 : 0.2', 0.4) }),
      node('rect', 'd', { width: bind('(data.car.speed ?? 0) * 2') }),
      node('text', 'e', { text: bind('fixed(data.car.speed, 0)', 'No signal') }),
      node('rect', 'h', { opacity: bind('data.car.danger > 1 ? 0.3 : 1', 0) }),
      // The default says the same.
      node('rect', 'f', { opacity: bind('data.car.danger > 1 ? 0.3 : 1') }),
      // Values that are always there.
      node('rect', 'g', { width: bind('data.car.range / 2', 206) }),
    ]);
    expect(gaps(store)).toEqual([]);
  });

  it('a lamp whose fallback is on, whatever the canvas shows', () => {
    const store = project([
      node('rect', 'lamp', { visible: bind('data.car.speed > 200', true) }),
      node('text', 'n', { text: bind('fixed(data.car.speed, 0)', '120') }),
    ]);
    expect(gaps(store).map((p) => p.message)).toEqual([
      'While no value comes in, these look as if they had one: lamp (visible true), n (text "120")',
    ]);
  });

  it('the drawn value, also when it was rounded', () => {
    const store = project([node('rect', 'bar', { width: bind('data.car.speed * 1.015', 89) })]);
    expect(gaps(store).map((p) => p.message)).toEqual([
      'While no value comes in, bar (width 89) looks as if it had one',
    ]);
  });

  it('inside a component, when some place gives its param no value', () => {
    const inner = {
      id: 'cmp_inner',
      name: 'Inner',
      params: { value: { type: 'number', default: 80 } },
      root: node(
        'group',
        'innerRoot',
        {},
        {
          children: [
            node('text', 'number', { text: bind('fixed(param.value, 0)', '80') }),
            node('rect', 'bar', { width: bind('param.value * 2', 0) }),
          ],
        },
      ),
    };
    const outer = {
      id: 'cmp_outer',
      name: 'Outer',
      params: { speed: { type: 'number', default: 20 } },
      root: node(
        'group',
        'outerRoot',
        {},
        {
          children: [
            {
              ...node('instance', 'in', {}),
              component: 'cmp_inner',
              params: { value: bind('param.speed') },
            },
          ],
        },
      ),
    };
    const place = (value: JsonValue): JsonObject => ({
      ...node('instance', 'out', {}),
      component: 'cmp_outer',
      params: { speed: value },
    });
    const fixed = project([place(120)], [inner, outer]);
    expect(gaps(fixed)).toEqual([]);
    const live = project([place(bind('data.car.speed'))], [inner, outer]);
    expect(gaps(live).map((p) => [p.docId, p.message])).toEqual([
      ['cmp_inner', 'While no value comes in, number (text "80") looks as if it had one'],
    ]);
    const known = project([place(bind('data.car.speed * 1', 0))], [inner, outer]);
    expect(gaps(known)).toEqual([]);
  });

  it('a param and the arg of a text that are given what was drawn: they get no fallback', () => {
    const gauge = {
      id: 'cmp_gauge',
      name: 'Gauge',
      params: {
        value: { type: 'number', default: 0 },
        title: { type: 'text', default: '' },
        color: { type: 'color', default: '#FFFFFFFF' },
      },
      root: node('group', 'gaugeRoot', {}),
    };
    const calm = bind("data.car.danger > 1 ? '#FF0000' : '#22AA44'", '#22AA44FF');
    const store = project(
      [
        {
          ...node('instance', 'speed', {}),
          component: 'cmp_gauge',
          params: { value: bind('data.car.speed', 88), title: bind('data.car.title'), color: calm },
        },
        node('text', 'range', {
          text: {
            $t: 'home.range',
            args: { km: bind('data.car.oil', 412), at: bind('data.car.gear') },
          },
        }),
      ],
      [gauge],
    );
    const found = gaps(store);
    expect(found.map((p) => [p.path, p.message])).toEqual([
      [
        '/root/children/0/params/value',
        'While no value comes in, these look as if they had one: speed (value 88), range (km 412)',
      ],
    ]);
    applyWithUndoCheck(store, quickFixes(store, found[0]!)[0]!.command!);
    const [speed, range] = (store.getDoc('scr_home')!.data['root'] as JsonObject)[
      'children'
    ] as JsonObject[];
    expect(speed!['params']).toEqual({
      value: bind('data.car.speed'),
      title: bind('data.car.title'),
      color: calm,
    });
    expect(range!['props']).toEqual({
      text: { $t: 'home.range', args: { km: bind('data.car.oil'), at: bind('data.car.gear') } },
    });
    expect(gaps(store)).toEqual([]);

    const at = { docId: 'scr_home', nodeId: 'n_speed' };
    expect(canLackValue(store, at, 'data.car.speed * 2')).toBe(true);
    expect(canLackValue(store, at, 'data.car.speed ?? 0')).toBe(false);
    expect(canLackValue(store, at, 'data.car.range')).toBe(false);
    expect(canLackValue(store, at, 'data.car.')).toBe(false);
  });
});
