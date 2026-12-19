import { describe, expect, it } from 'vitest';
import { check, type CheckEnv, type Diagnostic, type ExprType } from './index';

const num: ExprType = { kind: 'number' };
const str: ExprType = { kind: 'string' };
const bool: ExprType = { kind: 'boolean' };
const color: ExprType = { kind: 'color' };
const obj = (fields: Record<string, ExprType> | null): ExprType => ({ kind: 'object', fields });
const list = (of: ExprType): ExprType => ({ kind: 'list', of });

const ROOTS: CheckEnv['roots'] = {
  data: obj({
    vehicle: obj({ speed: num, gear: str }),
    ev: obj({ soc: num }),
    media: obj({
      currentIndex: num,
      current: obj({ title: str }),
      tracks: list(obj({ title: str, favorite: bool })),
    }),
    loose: { kind: 'any' },
    blob: obj(null),
  }),
  index: num,
  locale: str,
  time: obj({ now: num, ms: num }),
  nodes: obj({ track: obj({ value: num, layoutWidth: num }) }),
  self: obj({ layoutWidth: num }),
};

function diags(source: string, expected?: ExprType): Diagnostic[] {
  return check(source, expected === undefined ? { roots: ROOTS } : { roots: ROOTS, expected });
}

function codes(source: string, expected?: ExprType): string[] {
  return diags(source, expected).map((d) => d.code);
}

function only(source: string, expected?: ExprType): Diagnostic {
  const d = diags(source, expected);
  expect(d, source).toHaveLength(1);
  return d[0] as Diagnostic;
}

describe('06.8 static checking', () => {
  it('06.8 accepts well-typed expressions', () => {
    for (const source of [
      'data.vehicle.speed > 120 && data.vehicle.gear != "R"',
      'fixed(data.vehicle.speed, 0)',
      "t('media.trackCount', { n: count(data.media.tracks) })",
      'data.media.tracks[index].title',
      'data.loose.anything + 1',
      'data.blob.x.y',
      'PI * 2',
      "'km: ' + data.vehicle.speed",
      'data.media.current.title ?? "none"',
    ]) {
      expect(diags(source), source).toEqual([]);
    }
  });

  it('06.8 reports syntax errors as one diagnostic', () => {
    expect(diags('1 +')).toEqual([
      {
        code: 'expr.syntax',
        message: 'Expected an expression, found end of expression',
        start: 3,
        end: 3,
        severity: 'error',
      },
    ]);
  });

  it('06.8 reports unknown names with their range', () => {
    expect(only('item.title + 1')).toMatchObject({
      code: 'expr.unknownName',
      start: 0,
      end: 4,
      severity: 'error',
    });
    expect(only('round + 1').message).toContain('did you mean round(…)?');
  });

  it('06.8 warns about fields the declared type does not have', () => {
    const d = only('data.vehicle.sped');
    expect(d).toMatchObject({ code: 'expr.unknownField', severity: 'warning', start: 13, end: 17 });
    expect(only("data.vehicle['sped']")).toMatchObject({
      code: 'expr.unknownField',
      start: 13,
      end: 19,
    });
  });

  it('06.8 reports unknown functions and wrong arity', () => {
    expect(only('foo(1)')).toMatchObject({ code: 'expr.unknownFunction', start: 0, end: 3 });
    expect(only('filter(data.media.tracks)').message).toContain('later version');
    const d = only('clamp(1, 2)');
    expect(d).toMatchObject({ code: 'expr.arity', start: 0, end: 11 });
    expect(d.message).toBe(
      'Wrong number of arguments: clamp(x: number, lo: number, hi: number): number',
    );
    expect(codes('min()')).toEqual(['expr.arity']);
  });

  it('06.8 reports impossible argument types at the argument', () => {
    const d = only("round('a')");
    expect(d).toMatchObject({ code: 'expr.type', start: 6, end: 9 });
    expect(d.message).toBe("round(): 'x' must be a number, got string");
    expect(codes('upper(data.vehicle.speed)')).toEqual(['expr.type']);
    expect(codes('count(data.vehicle)')).toEqual(['expr.type']);
    expect(codes("sum(['a'])")).toEqual(['expr.type']);
    expect(codes('sum(data.media.tracks)')).toEqual(['expr.type']);
    expect(codes("mix('red', '#000', 0.5)")).toEqual(['expr.type']);
    expect(codes("mix(data.vehicle.gear, '#000', 0.5)")).toEqual([]);
    expect(codes('fixed(1, 1.5)')).toEqual(['expr.argument']);
    expect(codes('max(1, 2, "3")')).toEqual(['expr.type']);
    expect(codes('mapRange(1, 5, 5, 0, 1)')).toEqual(['expr.argument']);
    expect(codes('get(5, "a")')).toEqual(['expr.type']);
  });

  it('06.8 reports impossible operand types', () => {
    expect(only('data.vehicle.gear - 1')).toMatchObject({ code: 'expr.type', start: 0, end: 21 });
    expect(codes('null + 1')).toEqual(['expr.type']);
    expect(codes('data.vehicle.speed < "a"')).toEqual(['expr.type']);
    expect(codes('[1] == [1]')).toEqual(['expr.type']);
    expect(codes('data.media.tracks == null')).toEqual(['expr.type']);
    expect(codes('-data.vehicle.gear')).toEqual(['expr.type']);
    expect(codes('true + 1')).toEqual(['expr.type']);
    expect(codes('data.loose + [1]')).toEqual([]);
    expect(codes('data.vehicle.speed.x')).toEqual(['expr.type']);
    expect(codes("data.media.tracks['a']")).toEqual(['expr.type']);
    expect(codes('data.media.tracks[1.5]')).toEqual(['expr.index']);
    expect(codes('data.vehicle[1]')).toEqual(['expr.type']);
    expect(codes('x / 0'.replace('x', 'data.ev.soc'))).toEqual(['expr.divideByZero']);
  });

  it('06.8 checks the result against the expected type', () => {
    expect(codes('data.vehicle.speed', num)).toEqual([]);
    expect(codes('data.vehicle.gear', str)).toEqual([]);
    expect(codes('data.media.tracks', bool)).toEqual([]);
    expect(codes('data.vehicle.speed', str)).toEqual([]);
    const d = only('data.vehicle.gear', num);
    expect(d).toMatchObject({ code: 'expr.assign', start: 0, end: 17, severity: 'error' });
    expect(d.message).toBe("The result (string) can't be assigned to a number prop");
    expect(codes("'#FF3B30FF'", color)).toEqual([]);
    expect(codes('data.vehicle.gear', color)).toEqual([]);
    expect(only("'red'", color).message).toBe(
      "The result ('red') can't be assigned to a color prop",
    );
    expect(codes('[1, 2]', list(num))).toEqual([]);
    expect(codes("['a', 'b']", list(num))).toEqual(['expr.assign']);
    expect(codes("[1, 'a']", list(num))).toEqual([]);
    expect(codes('data.media.tracks', obj(null))).toEqual(['expr.assign']);
    expect(codes('null', num)).toEqual(['expr.assign']);
    expect(codes('data.loose', num)).toEqual([]);
  });

  it('06.8 infers result types through operators and functions', () => {
    expect(
      codes(
        "data.ev.soc < 20 ? '#FF3B30FF' : mix('#F5C400FF', '#34C759FF', data.ev.soc / 100)",
        color,
      ),
    ).toEqual([]);
    expect(codes('data.media.current.title ?? 0', num)).toEqual([]);
    expect(codes('null ?? 1', num)).toEqual([]);
    expect(codes('first(data.media.tracks).title', str)).toEqual([]);
    expect(codes('first(data.media.tracks).title', num)).toEqual(['expr.assign']);
    expect(codes("coalesce(null, 'a')", num)).toEqual(['expr.assign']);
    expect(codes('range(3)', list(num))).toEqual([]);
    expect(codes('lerp([0, 0], [1, 1], 0.5)', list(num))).toEqual([]);
    expect(codes('true ? 1 : "a"', num)).toEqual([]);
    expect(codes('random() > 0.5', num)).toEqual(['expr.assign']);
  });

  it('06.8 diagnostics are sorted by position and collected across the tree', () => {
    const d = diags("foo(1) + bar + round('x')");
    expect(d.map((x) => [x.code, x.start])).toEqual([
      ['expr.unknownFunction', 0],
      ['expr.unknownName', 9],
      ['expr.type', 21],
    ]);
  });
});
