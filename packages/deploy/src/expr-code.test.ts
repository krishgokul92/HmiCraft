import { FUNCTION_SIGNATURES, compile } from '@hmicraft/expr';
import { describe, expect, it } from 'vitest';
import { EXPR_FUNCTIONS, ExprCodeBuilder, compileToCode, type ExprCodeOptions } from './index';

// ------------------------------------------------------------------ reading the code back

/** Instructions by number: name, operands (n = name, c = constant, u, z = signed) and ranges. */
const OPS: readonly (readonly [string, string, number])[] = [
  ['end', '', 0],
  ['null', '', 0],
  ['true', '', 0],
  ['false', '', 0],
  ['integer', 'z', 0],
  ['constant', 'c', 0],
  ['root', 'nn', 1],
  ['member', 'n', 1],
  ['index', '', 2],
  ['pathBegin', 'n', 1],
  ['pathMember', 'n', 1],
  ['pathIndex', '', 2],
  ['pathEnd', '', 0],
  ['jump', 'u', 0],
  ['jumpIfFalse', 'u', 0],
  ['jumpIfNull', 'u', 0],
  ['and', 'u', 0],
  ['or', 'u', 0],
  ['coalesce', 'u', 0],
  ['toBoolean', '', 0],
  ['not', '', 0],
  ['negate', '', 1],
  ['equal', '', 1],
  ['notEqual', '', 1],
  ['less', '', 1],
  ['lessOrEqual', '', 1],
  ['greater', '', 1],
  ['greaterOrEqual', '', 1],
  ['add', '', 1],
  ['subtract', '', 1],
  ['multiply', '', 1],
  ['divide', '', 2],
  ['remainder', '', 2],
  ['list', 'u', 0],
  ['object', 'u', 0],
];
const CALL = 35;

interface Listing {
  readonly names: string[];
  readonly constants: unknown[];
  readonly programs: { constant: boolean; code: string[]; ranges: [number, number][] }[];
}

/** Reads a module as the engine does. */
function list(code: Uint8Array): Listing {
  const view = new DataView(code.buffer, code.byteOffset, code.length);
  let at = 0;
  const u = (): number => {
    let value = 0;
    for (let shift = 0; ; shift += 7) {
      const b = view.getUint8(at++);
      value += (b & 0x7f) * 2 ** shift;
      if (b < 0x80) return value;
    }
  };
  const z = (): number => {
    const n = u();
    return n % 2 === 0 ? n / 2 : -(n + 1) / 2;
  };
  const many = <T>(read: () => T): T[] => Array.from({ length: u() }, read);
  const ascii = (): string => {
    const n = u();
    at += n;
    return String.fromCharCode(...code.subarray(at - n, at));
  };
  const constants: unknown[] = [];
  const constant = (): unknown => {
    const tag = view.getUint8(at++);
    switch (tag) {
      case 3:
        return z();
      case 4:
        at += 8;
        return view.getFloat64(at - 8, true);
      case 5:
        return ascii();
      case 6:
        return String.fromCharCode(
          ...many(() => {
            at += 2;
            return view.getUint16(at - 2, true);
          }),
        );
      case 7:
        return many(() => constants[u()]);
      case 8:
        return Object.fromEntries(many(() => [constants[u()], constants[u()]]));
      default:
        return [null, false, true][tag];
    }
  };
  expect(String.fromCharCode(...code.subarray(0, 4))).toBe('HCEX');
  at = 4;
  expect(u()).toBe(1);
  const names = many(ascii);
  for (let n = u(); n > 0; n--) constants.push(constant());
  const programs = many(() => {
    const isConstant = u() === 1;
    u();
    let rangeCount = 0;
    const text = many(() => {
      const op = view.getUint8(at++);
      if (op === CALL) {
        const name = EXPR_FUNCTIONS[u()];
        const count = u();
        rangeCount += 1 + count;
        return `call ${name} ${count}`;
      }
      const [name, operands, ranges] = OPS[op] ?? ['?', '', 0];
      rangeCount += ranges;
      const read: Record<string, () => unknown> = {
        n: () => names[u()],
        c: () => JSON.stringify(constants[u()]),
        u,
        z,
      };
      return [name, ...[...operands].map((o) => read[o]?.())].join(' ');
    });
    let start = 0;
    const ranges = Array.from({ length: rangeCount }, (): [number, number] => {
      start += z();
      return [start, start + u()];
    });
    return { constant: isConstant, code: text, ranges };
  });
  expect(at).toBe(code.length);
  return { names, constants, programs };
}

function compiled(source: string, options?: ExprCodeOptions): Listing {
  const result = compileToCode(source, options);
  if (!result.ok) expect.fail(`${source}: ${result.error.message}`);
  return list(result.code);
}

/** The instructions of one expression. */
const code = (source: string, options?: ExprCodeOptions): string[] =>
  compiled(source, options).programs[0]?.code ?? [];

/** The parts of the source that its ranges cover. */
const ranges = (source: string): string[] =>
  compiled(source).programs[0]?.ranges.map(([a, b]) => source.slice(a, b)) ?? [];

// ------------------------------------------------------------------ tests

describe('06.7 compiled expressions', () => {
  it('06.5 every built-in function has a number, or is compiled to jumps', () => {
    const known = [...EXPR_FUNCTIONS, 'coalesce'].sort();
    expect(known).toEqual(FUNCTION_SIGNATURES.map((f) => f.name).sort());
    expect(new Set(known).size).toBe(known.length);
  });

  it('06.3 operators, literals and calls', () => {
    expect(code('data.a + 1.5 * -data.b')).toEqual([
      'root data data.a',
      'member a',
      'constant 1.5',
      'root data data.b',
      'member b',
      'negate',
      'multiply',
      'add',
    ]);
    expect(code("[index, {a: null, b: index}, round(index, 2), 'ä']")).toEqual([
      'root index index',
      'constant "a"',
      'null',
      'constant "b"',
      'root index index',
      'object 2',
      'root index index',
      'integer 2',
      'call round 2',
      'constant "ä"',
      'list 4',
    ]);
  });

  it('06.3 short-circuits and conditions skip instructions', () => {
    expect(code('index && theme')).toEqual([
      'root index index',
      'and 2',
      'root theme theme',
      'toBoolean',
    ]);
    expect(code('index || theme')[1]).toBe('or 2');
    expect(code('index ?? theme ?? 1')).toEqual([
      'root index index',
      'coalesce 1',
      'root theme theme',
      'coalesce 1',
      'integer 1',
    ]);
    expect(code('index ? theme : locale')).toEqual([
      'root index index',
      'jumpIfFalse 2',
      'root theme theme',
      'jump 1',
      'root locale locale',
    ]);
    expect(code('coalesce(index, theme, 0)')).toEqual([
      'root index index',
      'coalesce 3',
      'root theme theme',
      'coalesce 1',
      'integer 0',
    ]);
  });

  it('06.7 a chain with constant keys knows its dependency path', () => {
    expect(code("data.list[1 + 1]['title'].x")).toEqual([
      'root data data.list.2.title.x',
      'member list',
      'integer 2',
      'index',
      'constant "title"',
      'index',
      'member x',
    ]);
    // A key that cannot be part of a path ends it.
    expect(code("data['a b'].c")[0]).toBe('root data data');
    expect(code('data.list[-1].c')[0]).toBe('root data data.list');
    // A list is never a key: only its type is kept, for the error.
    expect(code('data[range(1000)]')).toEqual(['root data data', 'constant []', 'index']);
  });

  it('06.7 a chain with computed keys collects its path while it runs', () => {
    expect(code('data.list[index].title[0]')).toEqual([
      'pathBegin data',
      'pathMember list',
      'jumpIfNull 5',
      'root index index',
      'pathIndex',
      'pathMember title',
      'integer 0',
      'pathIndex',
      'pathEnd',
    ]);
    expect(code('[1, 2][index]')).toEqual([
      'constant [1,2]',
      'jumpIfNull 2',
      'root index index',
      'index',
    ]);
  });

  it('06.7 constant parts are calculated ahead, unless that fails', () => {
    expect(code("upper('ß') + (1 + 2)")).toEqual(['constant "SS3"']);
    expect(code('index + (2 * 3 - 10)')).toEqual(['root index index', 'integer -4', 'add']);
    expect(code('0 * -1')).toEqual(['constant 0']);
    expect(Object.is(compiled('0 * -1').constants[0], -0)).toBe(true);
    expect(code('1 / 0')).toEqual(['integer 1', 'integer 0', 'divide']);
    expect(code('true ? 1 : 1 / 0')).toEqual(['integer 1']);
    expect(code('{a: [1, null]}')).toEqual(['constant {"a":[1,null]}']);
    expect(code('1 + 2', { fold: false })).toEqual(['integer 1', 'integer 2', 'add']);
  });

  it('06.7 large results are calculated by the engine', () => {
    expect(code('range(10000)')).toEqual(['integer 10000', 'call range 1']);
    expect(code("pad('x', 5000)")).toEqual(['constant "x"', 'integer 5000', 'call pad 2']);
  });

  it('06.5 what depends on the locale, the seed or the math library is not calculated ahead', () => {
    expect(code('formatNumber(1000)')).toEqual(['integer 1000', 'call formatNumber 1']);
    expect(code("t('a')")).toEqual(['constant "a"', 'call t 1']);
    expect(code('random() * (1 + 1)')).toEqual(['call random 0', 'integer 2', 'multiply']);
    expect(code('sin(10 + 5)')).toEqual(['integer 15', 'call sin 1']);
    expect(code('1 + pow(2, 0.5)').at(-2)).toBe('call pow 2');
  });

  it('06.7 marks the same expressions as constant as the TypeScript engine', () => {
    for (const source of ['1 + 1', 'sin(5)', 'random()', 'index', 'formatNumber(1)', "t('a')"]) {
      const c = compile(source);
      expect(compiled(source).programs[0]?.constant).toBe(c.ok && c.expr.constant);
    }
    // No function but these three reads the locale.
    for (const f of FUNCTION_SIGNATURES) {
      const c = compile(`${f.name}(${Array.from({ length: f.minArgs }, () => '0').join()})`);
      expect(c.ok && !c.expr.constant).toBe(['t', 'formatNumber', 'formatTime'].includes(f.name));
    }
  });

  it('06.7 keeps the source ranges of everything that can fail', () => {
    expect(ranges('-(data.a) / (index - 1)')).toEqual([
      'data',
      'a',
      '-(data.a)',
      'index',
      'index - 1',
      '-(data.a) / (index - 1)',
      'index - 1',
    ]);
    expect(ranges('clamp(index, 0, data[index])')).toEqual([
      'index',
      'data',
      'index',
      'data[index]',
      'index',
      'clamp(index, 0, data[index])',
      'index',
      '0',
      'data[index]',
    ]);
  });

  it('refuses what the TypeScript engine refuses, with the same error', () => {
    for (const source of ['1 +', 'foo(1)', 'round()', "'", `${'('.repeat(65)}1${')'.repeat(65)}`]) {
      const result = new ExprCodeBuilder().add(source);
      expect(result).toEqual(compile(source));
      expect(result.ok).toBe(false);
    }
  });

  it('a module stores equal names and constants once, and numbers its programs', () => {
    const builder = new ExprCodeBuilder();
    expect(builder.add("data.a == 'x'")).toEqual({ ok: true, program: 0 });
    expect(builder.add('foo')).toEqual({ ok: true, program: 1 });
    expect(builder.add('1 +').ok).toBe(false);
    expect(builder.add("data.a != 'x'")).toEqual({ ok: true, program: 2 });
    const module = list(builder.build());
    expect(module.names).toEqual(['data', 'data.a', 'a', 'foo']);
    expect(module.constants).toEqual(['x']);
    expect(module.programs.map((p) => p.code.at(-1))).toEqual([
      'equal',
      'root foo foo',
      'notEqual',
    ]);
  });

  it('gives the same bytes every time', () => {
    const source = "format('{0}', fixed(data.vehicle.speed, 1)) + (index ?? '\\ud83d')";
    expect(compileToCode(source)).toEqual(compileToCode(source));
    expect(compiled(source).constants).toContain('\ud83d');
  });
});
