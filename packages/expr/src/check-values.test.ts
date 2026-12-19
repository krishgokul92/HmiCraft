import { describe, expect, it } from 'vitest';
import {
  BUILTIN_EVENTS,
  FIXED_ROOT_TYPES,
  check,
  eventPayloadType,
  exprTypeOfProp,
  type CheckEnv,
  type Diagnostic,
  type ExprType,
} from './index';

const num: ExprType = { kind: 'number' };
const str: ExprType = { kind: 'string' };
const color: ExprType = { kind: 'color' };
const obj = (fields: Record<string, ExprType>): ExprType => ({ kind: 'object', fields });
const oneOf = (...values: string[]): ExprType => ({ kind: 'string', values });

const ROOTS: CheckEnv['roots'] = {
  ...FIXED_ROOT_TYPES,
  data: obj({ vehicle: obj({ speed: num, gear: str }), ev: obj({ soc: num }) }),
  param: obj({ label: str, variant: oneOf('primary', 'secondary') }),
  state: obj({ speedMode: oneOf('normal', 'warning'), tab: oneOf('home', 'media') }),
  theme: oneOf('day', 'night'),
};
const STRINGS = { 'media.trackCount': '{n} tracks', 'home.title': 'Home' };
const ENUM = oneOf('primary', 'secondary', 'ghost');

function diags(source: string, expected?: ExprType, extra: Partial<CheckEnv> = {}): Diagnostic[] {
  const env: CheckEnv = { roots: ROOTS, ...extra };
  return check(source, expected === undefined ? env : { ...env, expected });
}

function codes(source: string, expected?: ExprType, extra: Partial<CheckEnv> = {}): string[] {
  return diags(source, expected, extra).map((d) => d.code);
}

function only(source: string, expected?: ExprType, extra: Partial<CheckEnv> = {}): Diagnostic {
  const d = diags(source, expected, extra);
  expect(d, source).toHaveLength(1);
  return d[0] as Diagnostic;
}

function text(source: string, d: Diagnostic): string {
  return source.slice(d.start, d.end);
}

describe('06.8 known string values (state groups, themes, enums, typeOf)', () => {
  it('06.8 warns when a state is compared with a name the group does not have', () => {
    const source = "state.speedMode == 'nromal'";
    const d = only(source);
    expect(d).toMatchObject({ code: 'expr.unknownValue', severity: 'warning' });
    expect(text(source, d)).toBe("'nromal'");
    expect(d.message).toBe("Unknown value 'nromal': expected one of 'normal', 'warning'");
    expect(text("'nromal' != state.speedMode", only("'nromal' != state.speedMode"))).toBe(
      "'nromal'",
    );
    expect(codes("theme == 'dusk'")).toEqual(['expr.unknownValue']);
    expect(codes("device.class == 'phone'")).toEqual(['expr.unknownValue']);
    expect(codes("typeOf(data.vehicle.speed) == 'array'")).toEqual(['expr.unknownValue']);
    expect(codes("typeOf(1) == 'number'")).toEqual([]);
    expect(codes("state.speedMode == 'warning' || state.tab != 'media'")).toEqual([]);
    expect(codes('state.speedMode == data.vehicle.gear')).toEqual([]);
    expect(codes("data.vehicle.gear == 'X'")).toEqual([]);
  });

  it('06.6 an enum prop takes only its own strings', () => {
    const d = only("'danger'", ENUM);
    expect(d).toMatchObject({ code: 'expr.assign', severity: 'error', start: 0, end: 8 });
    expect(d.message).toBe(
      "The result ('danger') can't be assigned to this prop: expected one of 'primary', 'secondary', 'ghost'",
    );
    expect(codes("'ghost'", ENUM)).toEqual([]);
    expect(codes('param.variant', ENUM)).toEqual([]);
    expect(codes('param.label', ENUM)).toEqual([]);
    expect(codes('1', ENUM)).toEqual(['expr.assign']);
    expect(codes('null', ENUM)).toEqual(['expr.assign']);
    expect(codes('state.speedMode', ENUM)).toEqual(['expr.assign']);
    expect(codes("upper('ghost')", ENUM)).toEqual(['expr.assign']);
    expect(codes("lower('GHOST')", ENUM)).toEqual([]);
  });

  it('06.6 a literal branch that can never be assigned is reported at the branch', () => {
    const source = "state.tab == 'home' ? 'primary' : 'danger'";
    const d = only(source, ENUM);
    expect(d.code).toBe('expr.assign');
    expect(text(source, d)).toBe("'danger'");
    const red = "data.ev.soc < 20 ? 'red' : '#000'";
    expect(text(red, only(red, color))).toBe("'red'");
    expect(codes("param.label ?? 'blue'", color)).toEqual(['expr.assign']);
    expect(codes("coalesce(param.label, '#FF0000', 'nope')", color)).toEqual(['expr.assign']);
    expect(codes("data.ev.soc < 20 ? '#F00' : '#0F0'", color)).toEqual([]);
  });

  it('06.6 exprTypeOfProp keeps the values of an enum', () => {
    expect(exprTypeOfProp({ type: 'enum', values: ['a', 'b'] })).toEqual(oneOf('a', 'b'));
    expect(exprTypeOfProp('enum')).toEqual(str);
    expect(exprTypeOfProp({ type: 'enum', values: ['a'], nullable: true })).toEqual({
      kind: 'any',
    });
  });
});

describe('06.8 string keys of t()', () => {
  it('06.8 warns about a literal key the string tables lack (when they are given)', () => {
    const source = "t('media.trackCont', { n: 1 })";
    const d = only(source, undefined, { strings: STRINGS });
    expect(d).toMatchObject({ code: 'expr.unknownKey', severity: 'warning' });
    expect(text(source, d)).toBe("'media.trackCont'");
    expect(d.message).toBe(
      "Unknown string key 'media.trackCont' (did you mean 'media.trackCount'?)",
    );
    expect(codes("t('home.title')", undefined, { strings: STRINGS })).toEqual([]);
    expect(codes('t(param.label)', undefined, { strings: STRINGS })).toEqual([]);
    expect(codes("t('anything')")).toEqual([]);
  });
});

describe('06.8 arguments outside the domain, and constant folding', () => {
  it('06.5 integer arguments outside their range are reported at the argument', () => {
    const source = 'fixed(data.vehicle.speed, 25)';
    const d = only(source);
    expect(d).toMatchObject({ code: 'expr.argument', severity: 'error' });
    expect(text(source, d)).toBe('25');
    expect(d.message).toBe("fixed(): 'digits' must be between 0 and 20");
    expect(codes('round(data.ev.soc, -21)')).toEqual(['expr.argument']);
    expect(codes('round(data.ev.soc, -2)')).toEqual([]);
    expect(codes('formatNumber(data.ev.soc, 21)')).toEqual(['expr.argument']);
    expect(codes('range(10001)')).toEqual(['expr.argument']);
    expect(codes('pad(data.ev.soc, 10001)')).toEqual(['expr.argument']);
  });

  it('06.5 calls on constant arguments are run, so their runtime errors show statically', () => {
    const avg = 'avg([]) + 1';
    const d = only(avg);
    expect(d).toMatchObject({ code: 'expr.argument', message: 'avg(): the list is empty' });
    expect(text(avg, d)).toBe('[]');
    expect(codes('lerp([1], [1, 2], 0.5)')).toEqual(['expr.argument']);
    expect(codes("pad(1, 3, '')")).toEqual(['expr.argument']);
    expect(codes("mix('#000', '#GGG', 0.5)")).toEqual(['expr.type']);
    expect(codes('mapRange(1, 5, 5, 0, 1)')).toEqual(['expr.argument']);
    expect(codes('sum([1, 2]) / (3 - 3)')).toEqual(['expr.divideByZero']);
    expect(codes('1 % (2 * 0)')).toEqual(['expr.divideByZero']);
    expect(codes("at(['a'], 0) - 1")).toEqual(['expr.type']);
  });

  it('06.6 folded results are checked against the prop', () => {
    expect(codes("'#FF' + '0000'", color)).toEqual([]);
    expect(codes('rgba(255, 0, 0)', color)).toEqual([]);
    expect(codes('fixed(1, 2)', color)).toEqual(['expr.assign']);
    expect(codes("str(1) + 'px'", num)).toEqual(['expr.assign']);
  });

  it('06.8 random(), t(), formatNumber() and formatTime() are never folded', () => {
    expect(codes('random() / 0')).toEqual(['expr.divideByZero']);
    expect(codes("t('k') == ''")).toEqual([]);
    expect(codes('formatNumber(1) + 1')).toEqual([]);
  });
});

describe('06.8 suggestions for misspelled names', () => {
  it('06.8 unknown names, fields and functions suggest the closest match', () => {
    expect(only('dat.vehicle').message).toBe("Unknown name 'dat' (did you mean 'data'?)");
    expect(only('data.vehicle.sped').message).toBe(
      "Unknown field 'sped' (reads null) (did you mean 'speed'?)",
    );
    expect(only('formatnumber(1)').message).toBe(
      "Unknown function 'formatnumber' (did you mean formatNumber(…)?)",
    );
    expect(only('state.speedMod').message).toContain("did you mean 'speedMode'");
    expect(only('xyz').message).toBe("Unknown name 'xyz'");
  });
});

describe('03.1 event payloads (event.*)', () => {
  it('03.1 every built-in event has its payload fields', () => {
    expect(BUILTIN_EVENTS).toHaveLength(30);
    // 3D pointer fields (P1): node, part, point, distance.
    const p3 = { node: str, part: str, point: { kind: 'list' as const, of: num }, distance: num };
    expect(eventPayloadType('click')).toEqual(obj({ x: num, y: num, ...p3 }));
    expect(eventPayloadType('drag')).toEqual(obj({ x: num, y: num, dx: num, dy: num }));
    expect(eventPayloadType('swipe')).toEqual(
      obj({ direction: oneOf('left', 'right', 'up', 'down'), velocity: num }),
    );
    expect(eventPayloadType('valueChanged')).toEqual(obj({ value: num }));
    expect(eventPayloadType('keyDown')).toEqual(obj({ key: str, repeat: { kind: 'boolean' } }));
    expect(eventPayloadType('dataChanged')).toEqual(
      obj({ path: str, value: { kind: 'any' }, previous: { kind: 'any' } }),
    );
    expect(eventPayloadType('created')).toEqual(obj({}));
  });

  it('02.9 custom events have their declared args; undeclared ones are open', () => {
    expect(eventPayloadType('activated', { args: { index: num } })).toEqual(obj({ index: num }));
    expect(eventPayloadType('activated')).toEqual({ kind: 'object', fields: null });
  });

  it('03.2 events bubbling out of a repeater item add event.item and event.index', () => {
    const track = obj({ title: str });
    expect(eventPayloadType('click', { item: track })).toEqual(
      obj({
        x: num,
        y: num,
        node: str,
        part: str,
        point: { kind: 'list', of: num },
        distance: num,
        item: track,
        index: num,
      }),
    );
  });

  it('03.1 trigger conditions are checked against the payload', () => {
    const roots = { ...ROOTS, event: eventPayloadType('valueChanged') };
    expect(check('event.value > 50', { roots })).toEqual([]);
    expect(check('event.vlaue > 50', { roots })[0]?.message).toContain("did you mean 'value'");
    const swipe = { ...ROOTS, event: eventPayloadType('swipe') };
    expect(check("event.direction == 'sideways'", { roots: swipe })[0]?.code).toBe(
      'expr.unknownValue',
    );
  });
});
