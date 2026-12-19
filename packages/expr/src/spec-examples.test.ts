import { describe, expect, it } from 'vitest';
import {
  FIXED_ROOT_TYPES,
  check,
  compile,
  eventPayloadType,
  exprTypeOfProp,
  type CheckEnv,
  type ExprType,
  type Value,
} from './index';
import { makeEnv, run, runError } from './test-utils';

/**
 * Expressions quoted in the spec outside 06 § 6.9 (which `examples.test.ts` covers): the
 * trigger, action and state examples of 03, the value kinds of 02, the project example of 04 and
 * the prose of 06 § 6.1–6.7. Each is evaluated, its dependencies checked, and it is statically
 * checked against a typed scope.
 */
const DATA: Value = {
  vehicle: { speed: 130, gear: 'P' },
  media: {
    currentIndex: 1,
    tracks: [
      { title: 'One', favorite: false },
      { title: 'Two', favorite: true },
      { title: 'Three', favorite: false },
      { title: 'Four', favorite: false },
    ],
  },
  settings: { volume: 40 },
};

const num: ExprType = { kind: 'number' };
const str: ExprType = { kind: 'string' };
const bool: ExprType = { kind: 'boolean' };
const obj = (fields: Record<string, ExprType>): ExprType => ({ kind: 'object', fields });

const TYPES: CheckEnv['roots'] = {
  ...FIXED_ROOT_TYPES,
  data: obj({
    vehicle: obj({ speed: num, gear: str }),
    media: obj({
      currentIndex: num,
      tracks: { kind: 'list', of: obj({ title: str, favorite: bool }) },
    }),
    settings: obj({ volume: num }),
  }),
  theme: { kind: 'string', values: ['day', 'night'] },
  param: obj({ paint: { kind: 'color' } }),
  item: obj({ title: str, favorite: bool }),
  index: num,
  self: obj({ opacity: num, pressed: bool, layoutWidth: num }),
  nodes: obj({ slider: obj({ value: num }) }),
};

interface Example {
  readonly where: string;
  readonly source: string;
  readonly roots?: Readonly<Record<string, Value>>;
  readonly value: Value;
  readonly deps: readonly string[];
  /** `event` type for the static check. */
  readonly event?: ExprType;
  readonly expected?: ExprType;
}

const EXAMPLES: readonly Example[] = [
  {
    where: '03.2 trigger when',
    source: "data.vehicle.gear == 'P'",
    value: true,
    deps: ['data.vehicle.gear'],
    event: eventPayloadType('click'),
  },
  {
    where: '03.2 dataChanged log message',
    source: "'gear → ' + event.value",
    roots: { event: { path: 'data.vehicle.gear', value: 'R', previous: 'P' } },
    value: 'gear → R',
    deps: ['event.value'],
    event: eventPayloadType('dataChanged'),
    expected: str,
  },
  {
    where: '03.3 setData value from a custom event',
    source: 'event.index',
    roots: { event: { index: 2 } },
    value: 2,
    deps: ['event.index'],
    event: eventPayloadType('selected', { args: { index: num } }),
  },
  {
    where: '03.4 state auto rule',
    source: 'data.vehicle.speed > 120',
    value: true,
    deps: ['data.vehicle.speed'],
  },
  {
    where: '04 setTheme toggle',
    source: "theme == 'day' ? 'night' : 'day'",
    roots: { theme: 'day' },
    value: 'night',
    deps: ['theme'],
    expected: { kind: 'string', values: ['day', 'night'] },
  },
  {
    where: '06.7 computed setData path',
    source: "'data.media.tracks.' + event.index + '.favorite'",
    roots: { event: { index: 3 } },
    value: 'data.media.tracks.3.favorite',
    deps: ['event.index'],
    event: eventPayloadType('click', { item: obj({ title: str }) }),
  },
  {
    where: '02.3 binding value kind',
    source: 'round(data.vehicle.speed)',
    value: 130,
    deps: ['data.vehicle.speed'],
    expected: num,
  },
  {
    where: '02.3 translated args',
    source: 'count(data.media.tracks)',
    value: 4,
    deps: ['data.media.tracks'],
  },
  {
    where: '02.6.11 repeater items',
    source: 'data.media.tracks',
    value: (DATA as { media: { tracks: Value } }).media.tracks,
    deps: ['data.media.tracks'],
    expected: { kind: 'list', of: { kind: 'any' } },
  },
  {
    where: '02.6.11 itemParams title',
    source: 'item.title',
    roots: { item: { title: 'Two', favorite: true }, index: 1 },
    value: 'Two',
    deps: ['item.title'],
  },
  {
    where: '02.6.11 itemParams selected',
    source: 'index == data.media.currentIndex',
    roots: { index: 1 },
    value: true,
    deps: ['index', 'data.media.currentIndex'],
    expected: bool,
  },
  {
    where: '02.8.2 two-way slider',
    source: 'data.settings.volume',
    value: 40,
    deps: ['data.settings.volume'],
    expected: num,
  },
  {
    where: '02.14 scene param',
    source: 'param.paint',
    roots: { param: { paint: '#C0392BFF' } },
    value: '#C0392BFF',
    deps: ['param.paint'],
    expected: { kind: 'color' },
  },
  {
    where: '02.7 runtime props (self.pressed)',
    source: 'self.pressed',
    roots: { self: { pressed: true } },
    value: true,
    deps: ['self.pressed'],
  },
  {
    where: '02.7 runtime props (nodes.slider.value)',
    source: 'nodes.slider.value',
    roots: { nodes: { slider: { value: 0.25 } } },
    value: 0.25,
    deps: ['nodes.slider.value'],
  },
  {
    where: '06.4 self.opacity in the opacity binding reads the previous value',
    source: 'self.opacity',
    roots: { self: { opacity: 0.5 } },
    value: 0.5,
    deps: ['self.opacity'],
    expected: exprTypeOfProp('number'),
  },
  {
    where: '06.2 vectors are lists',
    source: '[0, 1, 0]',
    value: [0, 1, 0],
    deps: [],
    expected: exprTypeOfProp('vec3'),
  },
  {
    where: '06.2 colors are #RRGGBBAA strings',
    source: "'#FF3B30FF'",
    value: '#FF3B30FF',
    deps: [],
    expected: exprTypeOfProp('color'),
  },
  {
    where: '06.3 ?? supplies a default for null',
    source: 'data.missing ?? 0',
    value: 0,
    deps: ['data.missing'],
  },
];

describe('spec examples outside 06.9', () => {
  for (const ex of EXAMPLES) {
    it(`${ex.where}: ${ex.source}`, () => {
      const env = makeEnv({ data: DATA, ...ex.roots });
      expect(run(ex.source, env)).toEqual(ex.value);
      expect(env.deps).toEqual(ex.deps);
      const roots = ex.event === undefined ? TYPES : { ...TYPES, event: ex.event };
      const checkEnv: CheckEnv =
        ex.expected === undefined ? { roots } : { roots, expected: ex.expected };
      const diagnostics = check(ex.source, checkEnv).filter((d) => d.code !== 'expr.unknownField');
      expect(diagnostics).toEqual([]);
    });
  }

  it('06.1 a.b() is a parse error', () => {
    const c = compile('data.vehicle.round(1)');
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.error.code).toBe('expr.syntax');
  });

  it('06.3 arithmetic on null is an error; ?? or coalesce() supply defaults', () => {
    expect(runError('data.missing + 1', makeEnv({ data: DATA })).code).toBe('expr.type');
    expect(run('coalesce(data.missing, 1) + 1', makeEnv({ data: DATA }))).toBe(2);
  });

  it('06.5 map/filter/sortBy are P2: an unknown function with a hint', () => {
    for (const name of ['map', 'filter', 'sortBy']) {
      const c = compile(`${name}(data.media.tracks)`);
      expect(c.ok).toBe(false);
      if (!c.ok) expect(c.error.message).toContain('later version');
    }
  });

  it('06.7 a binding whose only dependency is random() is constant (evaluated once)', () => {
    const c = compile('random() * 100');
    expect(c.ok && c.expr.constant).toBe(true);
  });
});
