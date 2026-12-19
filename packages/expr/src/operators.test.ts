import { describe, expect, it } from 'vitest';
import { compile, evaluate } from './index';
import { errorText, makeEnv, run, runError } from './test-utils';

describe('06.2 types and truthiness', () => {
  it('06.2 false, null, 0, NaN and "" are falsy; everything else is truthy', () => {
    const env = makeEnv({ nan: Number.NaN, zero: -0, emptyList: [], emptyObj: {} });
    for (const falsy of ['false', 'null', '0', 'nan', 'zero', "''"]) {
      expect(run(`!${falsy}`, env), falsy).toBe(true);
    }
    for (const truthy of ['true', '1', '-1', "'0'", "' '", 'emptyList', 'emptyObj', '[]', '{}']) {
      expect(run(`!${truthy}`, env), truthy).toBe(false);
    }
  });

  it('06.2 && and || short-circuit and always return a boolean', () => {
    expect(run("1 && 'x'")).toBe(true);
    expect(run("0 || ''")).toBe(false);
    expect(run('null || 5')).toBe(true);
    expect(run('0 && 1 / 0')).toBe(false);
    expect(run('1 || 1 / 0')).toBe(true);
  });

  it('06.2 literals evaluate to JSON-like values', () => {
    expect(run("[1, 'a', true, null, [2], { k: 3 }]")).toEqual([1, 'a', true, null, [2], { k: 3 }]);
    expect(run('{ a: 1, b: { c: [] } }')).toEqual({ a: 1, b: { c: [] } });
  });

  it('06.2 object literals keep a __proto__ key as data', () => {
    const v = run('{ __proto__: 1, constructor: 2 }');
    expect(Object.getPrototypeOf(v)).toBe(Object.prototype);
    expect(Object.keys(v as object)).toEqual(['__proto__', 'constructor']);
    expect(run('{ __proto__: 1 }.__proto__')).toBe(1);
  });
});

describe('06.3 arithmetic', () => {
  it('06.3 + adds numbers', () => {
    expect(run('1 + 2')).toBe(3);
    expect(run('0.1 + 0.2')).toBe(0.1 + 0.2);
  });

  it('06.3 + concatenates when either side is a string, converting with str()', () => {
    expect(run("'a' + 1.5")).toBe('a1.5');
    expect(run("1 + 'a'")).toBe('1a');
    expect(run("'x' + true")).toBe('xtrue');
    expect(run("'x' + null")).toBe('x');
    expect(run("'x' + [1, 'a']")).toBe('x[1,"a"]');
    expect(run("'x' + { a: 1 }")).toBe('x{"a":1}');
    expect(run("'n=' + 0.0000001")).toBe('n=0.0000001');
  });

  it('06.3 - * / % need numbers', () => {
    expect(run('7 - 10')).toBe(-3);
    expect(run('6 * 7')).toBe(42);
    expect(run('1 / 4')).toBe(0.25);
    for (const source of ["'a' - 1", '1 * true', '[1] / 1', "1 % '2'", 'true + 1', '[1] + [2]']) {
      expect(runError(source).code, source).toBe('expr.type');
    }
  });

  it('06.3 % keeps the sign of the dividend', () => {
    expect(run('7 % 3')).toBe(1);
    expect(run('-7 % 3')).toBe(-1);
    expect(run('7 % -3')).toBe(1);
    expect(run('5.5 % 2')).toBe(1.5);
  });

  it('06.3 a zero divisor is an error located at the divisor', () => {
    for (const source of ['1 / 0', '1 / (2 - 2)', '1 % 0', '0 / -0']) {
      const e = runError(source);
      expect(e.code, source).toBe('expr.divideByZero');
    }
    const source = '10 / (data.ev.soc - 42)';
    expect(errorText(source, runError(source))).toBe('data.ev.soc - 42');
  });

  it('06.3 unary - negates numbers only', () => {
    expect(run('-(2 + 3)')).toBe(-5);
    expect(run('--4')).toBe(4);
    const e = runError("-'a'");
    expect(e).toMatchObject({ code: 'expr.type', start: 0, end: 4 });
  });

  it('06.3 arithmetic and comparison on null are errors', () => {
    for (const source of ['null + 1', '1 - null', 'null * 2', 'null < 1', "null >= 'a'", '-null']) {
      expect(runError(source).code, source).toBe('expr.type');
    }
    expect(runError('data.missing + 1').message).toContain('?? or coalesce()');
  });

  it('06.3 type errors cover the whole operation', () => {
    const source = "1 + (true * 'x')";
    expect(errorText(source, runError(source))).toBe("true * 'x'");
  });
});

describe('06.3 comparison', () => {
  it('06.3 < <= > >= compare two numbers', () => {
    expect(run('1 < 2')).toBe(true);
    expect(run('2 <= 2')).toBe(true);
    expect(run('3 > 4')).toBe(false);
    expect(run('4 >= 5')).toBe(false);
    expect(run('0 / 1 < -0 + 1')).toBe(true);
  });

  it('06.3 strings compare by UTF-16 code units', () => {
    expect(run("'a' < 'b'")).toBe(true);
    expect(run("'B' < 'a'")).toBe(true);
    expect(run("'abc' < 'abd'")).toBe(true);
    expect(run("'ab' < 'abc'")).toBe(true);
    expect(run("'é' > 'z'")).toBe(true);
    expect(run("'\\uFF5E' > '\\uD83D\\uDE00'")).toBe(true);
  });

  it('06.3 mixed types are an error', () => {
    for (const source of ["1 < '2'", 'true > false', '[1] < [2]', "'a' >= null"]) {
      expect(runError(source).code, source).toBe('expr.type');
    }
  });

  it('06.3 == and != are strict, with no coercion', () => {
    expect(run('1 == 1')).toBe(true);
    expect(run("1 == '1'")).toBe(false);
    expect(run('0 == false')).toBe(false);
    expect(run("'' == null")).toBe(false);
    expect(run('null == null')).toBe(true);
    expect(run('null != 0')).toBe(true);
    expect(run("'R' != 'R'")).toBe(false);
    expect(run('0 == -0')).toBe(true);
    expect(run('true == true')).toBe(true);
  });

  it('06.3 NaN is not equal to itself', () => {
    const env = makeEnv({ nan: Number.NaN });
    expect(run('nan == nan', env)).toBe(false);
    expect(run('nan != nan', env)).toBe(true);
  });

  it('06.3 comparing lists or objects with == is an error', () => {
    for (const source of ['[1] == [1]', '{} != {}', '[1] == 1', 'null == {}']) {
      expect(runError(source).code, source).toBe('expr.type');
    }
  });
});

describe('06.3 ?? ! and ?:', () => {
  it('06.3 ?? returns the right side only for null', () => {
    expect(run('null ?? 5')).toBe(5);
    expect(run('0 ?? 5')).toBe(0);
    expect(run("'' ?? 5")).toBe('');
    expect(run('false ?? 5')).toBe(false);
    expect(run('data.media.current ?? 7')).toBe(7);
    expect(run('data.vehicle.speed ?? 1 / 0')).toBe(88.4);
  });

  it('06.3 ! negates truthiness', () => {
    expect(run('!0')).toBe(true);
    expect(run("!'x'")).toBe(false);
    expect(run('!!null')).toBe(false);
  });

  it('06.3 ?: picks a branch by truthiness and evaluates only that branch', () => {
    expect(run("1 ? 'a' : 'b'")).toBe('a');
    expect(run("'' ? 'a' : 'b'")).toBe('b');
    expect(run('true ? 1 : 1 / 0')).toBe(1);
    expect(run('false ? 1 / 0 : 2')).toBe(2);
  });
});

describe('06.3 member and index access', () => {
  it('06.3 a.b looks up a key; a missing key gives null', () => {
    expect(run('data.vehicle.gear')).toBe('D');
    expect(run('data.vehicle.missing')).toBe(null);
  });

  it('06.3 a.b on null gives null (optional chaining by default)', () => {
    expect(run('data.media.current.title')).toBe(null);
    expect(run('data.media.current.title.length.x')).toBe(null);
    expect(run('null.a')).toBe(null);
    expect(run('null[1 / 0]')).toBe(null);
  });

  it('06.3 a.b on anything but an object or null is an error at the property', () => {
    const source = 'data.vehicle.speed.value';
    const e = runError(source);
    expect(e.code).toBe('expr.type');
    expect(errorText(source, e)).toBe('value');
    expect(runError('data.list.length').code).toBe('expr.type');
    expect(runError("'abc'.length").code).toBe('expr.type');
  });

  it('06.3 inherited properties are never visible', () => {
    expect(run('data.constructor')).toBe(null);
    expect(run('data.toString')).toBe(null);
    expect(run('data.__proto__')).toBe(null);
    expect(run("data['hasOwnProperty']")).toBe(null);
    expect(run('{}.valueOf')).toBe(null);
  });

  it('06.3 a[i] reads a list element; out of range gives null', () => {
    expect(run('data.list[0]')).toBe(10);
    expect(run('data.list[2]')).toBe(30);
    expect(run('data.list[3]')).toBe(null);
    expect(run('data.list[-1]')).toBe(null);
    expect(run('[1, 2][1]')).toBe(2);
  });

  it('06.3 a non-integer list index is an error at the index', () => {
    const source = 'data.list[1.5]';
    const e = runError(source);
    expect(e.code).toBe('expr.index');
    expect(errorText(source, e)).toBe('1.5');
    expect(runError("data.list['0']").code).toBe('expr.type');
  });

  it('06.3 a[k] looks up an object key by string', () => {
    expect(run("data['vehicle']['gear']")).toBe('D');
    expect(run("data['weird key']")).toBe(1);
    expect(run("data.vehicle['nope']")).toBe(null);
    expect(runError('data[0]').code).toBe('expr.type');
    expect(runError("'abc'[0]").code).toBe('expr.type');
  });
});

describe('06.3 evaluation never throws', () => {
  it('06.3 host callback exceptions become expr.internal errors', () => {
    const compiled = compile('data.x + t("k")');
    if (!compiled.ok) throw new Error('compile failed');
    const env = {
      ...makeEnv(),
      root: (): never => {
        throw new Error('boom');
      },
    };
    const r = evaluate(compiled.expr, env);
    expect(r).toEqual({
      ok: false,
      error: { code: 'expr.internal', message: 'Evaluation failed: boom', start: 0, end: 15 },
    });
  });

  it('06.3 a forged compiled expression is rejected, not run', () => {
    const r = evaluate({ source: '1', constant: true }, makeEnv());
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('expr.internal');
  });
});
