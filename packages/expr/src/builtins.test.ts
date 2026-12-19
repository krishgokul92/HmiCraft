import { describe, expect, it } from 'vitest';
import { FUNCTION_SIGNATURES } from './index';
import { errorText, makeEnv, run, runError } from './test-utils';

describe('06.5 math', () => {
  it('06.5 abs sign floor ceil trunc sqrt exp log', () => {
    expect(run('[abs(-2.5), sign(-3), sign(0), sign(4)]')).toEqual([2.5, -1, 0, 1]);
    expect(run('[floor(-1.5), ceil(-1.5), trunc(-1.5), trunc(1.5)]')).toEqual([-2, -1, -1, 1]);
    expect(run('[sqrt(16), exp(0), log(1)]')).toEqual([4, 1, 0]);
    expect(run('exp(1)')).toBeCloseTo(Math.E, 12);
    expect(run('log(100) / log(10)')).toBeCloseTo(2, 12);
  });

  it('06.5 round rounds half away from zero, with optional digits', () => {
    expect(run('[round(2.5), round(-2.5), round(0.5), round(-0.5), round(1.4999)]')).toEqual([
      3, -3, 1, -1, 1,
    ]);
    expect(run('round(-0.4)')).toBe(0);
    expect(Object.is(run('round(-0.4)'), -0)).toBe(false);
    expect(run('round(1.005, 2)')).toBe(1.01);
    expect(run('round(-1.005, 2)')).toBe(-1.01);
    expect(run('round(2.345, 2)')).toBe(2.35);
    expect(run('round(1234.5678, -2)')).toBe(1200);
    expect(run('round(1250, -2)')).toBe(1300);
    expect(run('round(0.0000001234, 9)')).toBe(0.000000123);
    expect(run('round(9.995, 2)')).toBe(10);
    expect(run('round(0.49999999999999994)')).toBe(0);
    expect(runError('round(1, 1.5)').code).toBe('expr.argument');
    expect(runError('round(1, 21)').code).toBe('expr.argument');
  });

  it('06.5 min and max take at least one number', () => {
    expect(run('[min(3), min(3, 1, 2), max(3, 1, 2), max(-1, -5)]')).toEqual([3, 1, 3, -1]);
    const source = "max(1, '2', 3)";
    const e = runError(source);
    expect(e.code).toBe('expr.type');
    expect(errorText(source, e)).toBe("'2'");
    expect(e.message).toBe('max(): argument 2 must be a number, got a string');
  });

  it('06.5 clamp and pow', () => {
    expect(run('[clamp(5, 0, 3), clamp(-1, 0, 3), clamp(2, 0, 3)]')).toEqual([3, 0, 2]);
    expect(run('[pow(2, 10), pow(4, 0.5)]')).toEqual([1024, 2]);
  });

  it('06.5 sin cos tan take degrees and are exact at special angles', () => {
    expect(run('[sin(0), sin(30), sin(90), sin(180), sin(270), sin(360), sin(-90)]')).toEqual([
      0, 0.5, 1, 0, -1, 0, -1,
    ]);
    expect(run('[cos(0), cos(60), cos(90), cos(180), cos(270), cos(720)]')).toEqual([
      1, 0.5, 0, -1, 0, 1,
    ]);
    expect(run('[sin(45), cos(45), tan(45), tan(0), tan(180)]')).toEqual([
      Math.SQRT1_2,
      Math.SQRT1_2,
      1,
      0,
      0,
    ]);
    expect(run('tan(90)')).toBe(Infinity);
    expect(run('sin(10)')).toBeCloseTo(Math.sin((10 * Math.PI) / 180), 15);
    expect(run('cos(-123.4)')).toBeCloseTo(Math.cos((-123.4 * Math.PI) / 180), 15);
    expect(Object.is(run('sin(-180)'), -0)).toBe(false);
  });

  it('06.5 atan2 returns degrees', () => {
    expect(run('[atan2(0, 1), atan2(1, 0), atan2(0, -1), atan2(-1, 0)]')).toEqual([
      0, 90, 180, -90,
    ]);
    expect(run('atan2(1, 1)')).toBeCloseTo(45, 12);
  });

  it('06.5 lerp works on numbers and on equal-length number lists', () => {
    expect(run('lerp(10, 20, 0.25)')).toBe(12.5);
    expect(run('lerp([0, 10, 100], [10, 20, 0], 0.5)')).toEqual([5, 15, 50]);
    expect(run('lerp(1, 1, 0.3)')).toBe(1);
    expect(runError('lerp([1], [1, 2], 0.5)').code).toBe('expr.argument');
    expect(runError("lerp([1, 'a'], [1, 2], 0.5)").code).toBe('expr.type');
    expect(runError('lerp(1, [1], 0.5)').code).toBe('expr.type');
    expect(runError("lerp('a', 1, 0.5)").code).toBe('expr.type');
  });

  it('06.5 mapRange maps linearly, clamps on request, and rejects inMin == inMax', () => {
    expect(run('mapRange(120, 0, 240, -135, 135)')).toBe(0);
    expect(run('mapRange(300, 0, 240, -135, 135)')).toBe(202.5);
    expect(run('mapRange(300, 0, 240, -135, 135, true)')).toBe(135);
    expect(run('mapRange(-10, 0, 240, -135, 135, true)')).toBe(-135);
    expect(run('mapRange(5, 0, 10, 100, 0, true)')).toBe(50);
    expect(run('mapRange(20, 0, 10, 100, 0, true)')).toBe(0);
    expect(run('mapRange(5, 10, 0, 0, 1)')).toBe(0.5);
    const e = runError('mapRange(1, 5, 5, 0, 1)');
    expect(e.code).toBe('expr.argument');
    expect(runError('mapRange(1, 0, 5, 0, 1, 1)').code).toBe('expr.type');
  });

  it('06.5 smoothstep', () => {
    expect(run('[smoothstep(0, 1, -1), smoothstep(0, 1, 0.5), smoothstep(0, 1, 2)]')).toEqual([
      0, 0.5, 1,
    ]);
    expect(run('smoothstep(0, 10, 2.5)')).toBeCloseTo(0.15625, 15);
    expect(run('[smoothstep(1, 1, 0), smoothstep(1, 1, 1)]')).toEqual([0, 1]);
  });

  it('06.5 random() asks the host for one draw per call', () => {
    const env = makeEnv({}, { random: (i) => [0.5, 0.75][i] ?? 0 });
    expect(run('random() + random()', env)).toBe(1.25);
    expect(env.randomCalls).toEqual([0, 1]);
  });
});

describe('06.5 text', () => {
  it('06.5 str uses the shortest round-trip form without exponent', () => {
    expect(run('[str(1), str(-0), str(0.1), str(1 / 3), str(123456789012345680000)]')).toEqual([
      '1',
      '0',
      '0.1',
      '0.3333333333333333',
      '123456789012345680000',
    ]);
    const env = makeEnv({
      tiny: 1.5e-7,
      small: -1e-7,
      huge: 1e21,
      nan: Number.NaN,
      inf: -Infinity,
    });
    expect(run('[str(tiny), str(small), str(huge), str(nan), str(inf)]', env)).toEqual([
      '0.00000015',
      '-0.0000001',
      '1e+21',
      'NaN',
      '-Infinity',
    ]);
  });

  it('06.5 str of booleans, null, lists and objects', () => {
    expect(run("[str(true), str(false), str(null), str('s')]")).toEqual(['true', 'false', '', 's']);
    expect(run("str([1, 'a', null, [true], { k: 0.5 }])")).toBe('[1,"a",null,[true],{"k":0.5}]');
    const env = makeEnv({ odd: [Number.NaN, 1e-7] });
    expect(run('str(odd)', env)).toBe('[null,0.0000001]');
  });

  it('06.5 fixed gives exactly `digits` decimals, half away from zero, with "."', () => {
    expect(
      run('[fixed(88.4, 0), fixed(88.5, 0), fixed(-88.5, 0), fixed(1.005, 2), fixed(2, 3)]'),
    ).toEqual(['88', '89', '-89', '1.01', '2.000']);
    expect(
      run('[fixed(-0.004, 2), fixed(0.0005, 3), fixed(999.996, 2), fixed(1234567.891, 1)]'),
    ).toEqual(['0.00', '0.001', '1000.00', '1234567.9']);
    const env = makeEnv({ big: 1e21, tiny: 1.5e-7 });
    expect(run('[fixed(big, 1), fixed(tiny, 7)]', env)).toEqual([
      '1000000000000000000000.0',
      '0.0000002',
    ]);
    expect(runError('fixed(1, -1)').code).toBe('expr.argument');
    expect(runError("fixed('1', 1)").code).toBe('expr.type');
  });

  it('06.5 formatNumber uses the locale separators', () => {
    const en = makeEnv({}, { locale: 'en-US' });
    const de = makeEnv({}, { locale: 'de-DE' });
    const fr = makeEnv({}, { locale: 'fr-FR' });
    expect(run('formatNumber(1234567.891, 2)', en)).toBe('1,234,567.89');
    expect(run('formatNumber(1234567.891, 2)', de)).toBe('1.234.567,89');
    expect(run('formatNumber(1234567.891, 2)', fr)).toBe('1 234 567,89');
    expect(run('formatNumber(12345.6)', en)).toBe('12,346');
    expect(run('formatNumber(-1234.5, 1, false)', de)).toBe('-1234,5');
    expect(run('formatNumber(999)', en)).toBe('999');
    expect(run('formatNumber(-0.2)', en)).toBe('0');
  });

  it('06.5 pad left-pads str(x)', () => {
    expect(
      run("[pad(7, 3), pad(1234, 3), pad('a', 4, '.'), pad(5, 0), pad(true, 6, ' ')]"),
    ).toEqual(['007', '1234', '...a', '5', '  true']);
    expect(runError("pad(1, 3, '')").code).toBe('expr.argument');
    expect(runError('pad(1, 100000)').code).toBe('expr.argument');
  });

  it('06.5 format replaces {0}, {1}… with str()', () => {
    expect(run("format('{0} km', 12.5)")).toBe('12.5 km');
    expect(run("format('{1}/{0}/{1}', 'a', null)")).toBe('/a/');
    expect(run("format('{0}{2}{10}', 1)")).toBe('1{2}{10}');
    expect(run("format('no args')")).toBe('no args');
    expect(run("format('{0}', [1, 2])")).toBe('[1,2]');
  });

  it('06.5 upper lower len substr', () => {
    expect(run("[upper('straße'), lower('ÀBC'), len('héllo'), len([1, 2]), len('😀')]")).toEqual([
      'STRASSE',
      'àbc',
      5,
      2,
      2,
    ]);
    expect(
      run(
        "[substr('abcdef', 2), substr('abcdef', 2, 2), substr('abcdef', -2), substr('abc', 5), substr('abc', 1, -1)]",
      ),
    ).toEqual(['cdef', 'cd', 'ef', '', '']);
    expect(runError('len(5)').code).toBe('expr.type');
    expect(runError("substr('a', 0.5)").code).toBe('expr.argument');
  });

  it('06.5 contains tests substrings and list membership', () => {
    expect(
      run(
        "[contains('hello', 'ell'), contains('hello', 'x'), contains([1, 'a', null], 'a'), contains([1], '1'), contains([null], null)]",
      ),
    ).toEqual([true, false, true, false, true]);
    expect(runError("contains('a', 1)").code).toBe('expr.type');
    expect(runError('contains([[1]], [1])').code).toBe('expr.type');
    expect(runError('contains(5, 1)').code).toBe('expr.type');
  });

  it('06.5 join joins str() of the elements', () => {
    expect(run("join([1, 'a', null, true], ', ')")).toBe('1, a, , true');
    expect(run("join([], '-')")).toBe('');
    expect(runError("join('abc', '-')").code).toBe('expr.type');
  });

  it('06.5 t() goes through env.translate with its args', () => {
    const env = makeEnv({}, { strings: { 'media.trackCount': '{n} tracks' } });
    expect(run("t('media.trackCount', { n: count(data.media.tracks) })", env)).toBe('3 tracks');
    expect(env.translations).toEqual([{ key: 'media.trackCount', args: { n: 3 } }]);
    expect(run("t('missing')", env)).toBe('⟦missing⟧');
    expect(env.translations[1]?.args).toEqual({});
    expect(runError('t(1)').code).toBe('expr.type');
    expect(runError("t('k', [1])").code).toBe('expr.type');
  });

  it('06.5 formatDuration', () => {
    expect(run('[formatDuration(125000), formatDuration(3725000), formatDuration(59999)]')).toEqual(
      ['2:05', '62:05', '0:59'],
    );
    expect(
      run(
        "[formatDuration(3725000, 'h:mm:ss'), formatDuration(3725000, 'hh:mm'), formatDuration(-65000), formatDuration(-500)]",
      ),
    ).toEqual(['1:02:05', '01:02', '-1:05', '0:00']);
    expect(run("formatDuration(3725000, 's s')")).toBe('3725 3725');
    expect(run("formatDuration(90061000, 'h [h] m [m]')")).toBe('25 [25] 1 [1]');
  });
});

describe('06.5 color', () => {
  it('06.5 rgba builds #RRGGBBAA, clamping and rounding', () => {
    expect(run('rgba(255, 59, 48)')).toBe('#FF3B30FF');
    expect(run('rgba(0, 128, 255, 0.5)')).toBe('#0080FF80');
    expect(run('rgba(300, -5, 127.5, 2)')).toBe('#FF0080FF');
    expect(run('rgba(1, 2, 3, 0)')).toBe('#01020300');
  });

  it('06.5 mix interpolates in OKLab with linear alpha', () => {
    expect(run("mix('#000000FF', '#FFFFFFFF', 0.5)")).toBe('#636363FF');
    expect(run("mix('#F5C400FF', '#34C759FF', 0)")).toBe('#F5C400FF');
    expect(run("mix('#F5C400FF', '#34C759FF', 1)")).toBe('#34C759FF');
    expect(run("mix('#f5c400', '#34C759FF', -3)")).toBe('#F5C400FF');
    expect(run("mix('#FF000000', '#FF0000FF', 0.5)")).toBe('#FF000080');
    expect(run("mix('#abc', '#abc', 0.37)")).toBe('#AABBCCFF');
  });

  it('06.5 withAlpha lighten darken', () => {
    expect(run("withAlpha('#FF3B30', 0.5)")).toBe('#FF3B3080');
    expect(run("withAlpha('#FF3B30FF', 7)")).toBe('#FF3B30FF');
    expect(run("lighten('#000000FF', 0.5)")).toBe('#636363FF');
    expect(run("darken('#FFFFFFFF', 0.5)")).toBe('#636363FF');
    expect(run("lighten('#123456', 0)")).toBe('#123456FF');
    expect(run("lighten('#FFFFFF80', 0.3)")).toBe('#FFFFFF80');
    expect(run("darken('#000000FF', 0.3)")).toBe('#000000FF');
  });

  it('06.5 color arguments must be #RGB, #RRGGBB or #RRGGBBAA', () => {
    const source = "mix('red', '#000', 0.5)";
    const e = runError(source);
    expect(e.code).toBe('expr.argument');
    expect(errorText(source, e)).toBe("'red'");
    expect(runError("lighten('#12345', 0.1)").code).toBe('expr.argument');
    expect(runError('withAlpha(255, 1)').code).toBe('expr.type');
  });
});

describe('06.5 lists and objects', () => {
  it('06.5 count at first last', () => {
    expect(run('[count(data.list), count([])]')).toEqual([3, 0]);
    expect(
      run('[at(data.list, 0), at(data.list, -1), at(data.list, 3), at(data.list, -4)]'),
    ).toEqual([10, 30, null, null]);
    expect(run('[first(data.list), last(data.list), first([]), last([])]')).toEqual([
      10,
      30,
      null,
      null,
    ]);
    expect(runError('at(data.list, 0.5)').code).toBe('expr.index');
    expect(runError("count('abc')").code).toBe('expr.type');
  });

  it('06.5 slice and indexOf', () => {
    expect(
      run(
        '[slice(data.list, 1), slice(data.list, 0, 2), slice(data.list, -2), slice(data.list, 2, 1)]',
      ),
    ).toEqual([[20, 30], [10, 20], [20, 30], []]);
    expect(
      run(
        "[indexOf(data.list, 20), indexOf(data.list, 99), indexOf([null, 'a'], 'a'), indexOf([1], '1')]",
      ),
    ).toEqual([1, -1, 1, -1]);
    expect(runError('indexOf([[1]], [1])').code).toBe('expr.type');
  });

  it('06.5 sum and avg take numbers only; avg([]) is an error', () => {
    expect(run('[sum(data.list), sum([]), avg(data.list), avg([1, 2])]')).toEqual([60, 0, 20, 1.5]);
    const e = runError("sum([1, 'a'])");
    expect(e).toMatchObject({ code: 'expr.type' });
    expect(e.message).toContain('element 1');
    expect(runError('avg([])').code).toBe('expr.argument');
  });

  it('06.5 get and has', () => {
    expect(
      run(
        "[get(data.vehicle, 'gear'), get(data.vehicle, 'x', 5), get(data.media, 'current', 'none'), get(null, 'a', 1)]",
      ),
    ).toEqual(['D', 5, 'none', 1]);
    expect(
      run("[get(data.list, 1), get(data.list, 9, -1), get(data.vehicle, 'toString')]"),
    ).toEqual([20, -1, null]);
    expect(
      run(
        "[has(data.vehicle, 'gear'), has(data.vehicle, 'x'), has(data.media, 'current'), has(null, 'a'), has(data.list, 2), has(data.list, 3)]",
      ),
    ).toEqual([true, false, true, false, true, false]);
    expect(runError("get('s', 'a')").code).toBe('expr.type');
    expect(runError('has(data.vehicle, 1)').code).toBe('expr.type');
  });

  it('06.5 range(n) for n ≤ 10,000', () => {
    expect(run('[range(0), range(3)]')).toEqual([[], [0, 1, 2]]);
    expect((run('range(10000)') as number[]).length).toBe(10000);
    expect(runError('range(10001)').code).toBe('expr.argument');
    expect(runError('range(-1)').code).toBe('expr.argument');
    expect(runError('range(1.5)').code).toBe('expr.argument');
  });
});

describe('06.5 misc', () => {
  it('06.5 coalesce returns the first non-null argument, lazily', () => {
    expect(run('[coalesce(null, 0, 1), coalesce(null), coalesce(null, null, "x")]')).toEqual([
      0,
      null,
      'x',
    ]);
    expect(run('coalesce(1, 1 / 0)')).toBe(1);
    expect(runError('coalesce(null, 1 / 0)').code).toBe('expr.divideByZero');
  });

  it('06.5 typeOf', () => {
    expect(
      run("[typeOf(1), typeOf('a'), typeOf(true), typeOf(null), typeOf([]), typeOf({})]"),
    ).toEqual(['number', 'string', 'boolean', 'null', 'list', 'object']);
  });

  it('06.5 every function has a signature for autocomplete', () => {
    const names = FUNCTION_SIGNATURES.map((s) => s.name);
    expect(names).toEqual([...names].sort());
    for (const name of [
      'abs',
      'sign',
      'floor',
      'ceil',
      'trunc',
      'sqrt',
      'exp',
      'log',
      'round',
      'min',
      'max',
      'clamp',
      'pow',
      'sin',
      'cos',
      'tan',
      'atan2',
      'lerp',
      'mapRange',
      'smoothstep',
      'random',
      'str',
      'fixed',
      'formatNumber',
      'pad',
      'format',
      'upper',
      'lower',
      'len',
      'substr',
      'contains',
      'join',
      't',
      'formatTime',
      'formatDuration',
      'rgba',
      'mix',
      'withAlpha',
      'lighten',
      'darken',
      'count',
      'at',
      'first',
      'last',
      'slice',
      'indexOf',
      'sum',
      'avg',
      'get',
      'has',
      'range',
      'coalesce',
      'typeOf',
    ]) {
      expect(names, name).toContain(name);
    }
    expect(names).toHaveLength(53);
    expect(FUNCTION_SIGNATURES.find((s) => s.name === 'round')?.label).toBe(
      'round(x: number, digits?: integer): number',
    );
    expect(FUNCTION_SIGNATURES.find((s) => s.name === 'min')).toMatchObject({
      minArgs: 1,
      maxArgs: Infinity,
    });
  });
});
