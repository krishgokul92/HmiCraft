import { describe, expect, it } from 'vitest';
import type { ExprNode } from './ast';
import {
  MAX_EXPRESSION_LENGTH,
  MAX_NESTING_DEPTH,
  parse,
  print,
  tokenize,
  type ExprError,
} from './index';

function ast(source: string): ExprNode {
  const r = parse(source);
  if (!r.ok) expect.fail(`parse(${source}) failed: ${r.error.message}`);
  return r.ast;
}

function parseError(source: string): ExprError {
  const r = parse(source);
  if (r.ok) expect.fail(`expected parse(${source}) to fail`);
  return r.error;
}

/** Structure of a node without ranges, for comparisons. */
function shape(node: ExprNode): unknown {
  switch (node.type) {
    case 'NumberLiteral':
      return ['num', node.raw];
    case 'StringLiteral':
      return ['str', node.value];
    case 'BooleanLiteral':
      return ['bool', node.value];
    case 'NullLiteral':
      return ['null'];
    case 'Identifier':
      return ['id', node.name];
    case 'Member':
      return ['.', shape(node.object), node.property];
    case 'Index':
      return ['[]', shape(node.object), shape(node.index)];
    case 'Call':
      return ['call', node.callee, ...node.args.map(shape)];
    case 'Unary':
      return [node.operator, shape(node.operand)];
    case 'Binary':
      return [node.operator, shape(node.left), shape(node.right)];
    case 'Conditional':
      return ['?:', shape(node.test), shape(node.consequent), shape(node.alternate)];
    case 'List':
      return ['list', ...node.items.map(shape)];
    case 'Object':
      return ['obj', ...node.entries.map((e) => [e.key, shape(e.value)])];
  }
}

describe('06.1 lexer', () => {
  it('06.1 tokenizes every token kind with ranges', () => {
    const tokens = tokenize("a.b[0] ?? 'x' != null && -1.5");
    expect(tokens.map((t) => [t.kind, t.value, t.start, t.end])).toEqual([
      ['identifier', 'a', 0, 1],
      ['punctuation', '.', 1, 2],
      ['identifier', 'b', 2, 3],
      ['punctuation', '[', 3, 4],
      ['number', 0, 4, 5],
      ['punctuation', ']', 5, 6],
      ['operator', '??', 7, 9],
      ['string', 'x', 10, 13],
      ['operator', '!=', 14, 16],
      ['keyword', 'null', 17, 21],
      ['operator', '&&', 22, 24],
      ['operator', '-', 25, 26],
      ['number', 1.5, 26, 29],
      ['eof', '', 29, 29],
    ]);
  });

  it('06.1 keeps lexing after an error so the editor can highlight', () => {
    const tokens = tokenize("a = 'open");
    expect(tokens.map((t) => t.kind)).toEqual(['identifier', 'invalid', 'string', 'eof']);
    expect(tokens[1]?.error?.code).toBe('expr.syntax');
    expect(tokens[2]?.error?.message).toBe('Unterminated string');
  });

  it('06.1 decodes every escape', () => {
    expect(ast(String.raw`'a\'b\"c\\d\ne\tfé€'`)).toMatchObject({
      type: 'StringLiteral',
      value: 'a\'b"c\\d\ne\tfé€',
    });
    expect(ast(`"it's"`)).toMatchObject({ value: "it's" });
  });

  it('06.1 rejects invalid escapes with the range of the escape', () => {
    const source = String.raw`'ab\qc'`;
    const e = parseError(source);
    expect(e.code).toBe('expr.syntax');
    expect(source.slice(e.start, e.end)).toBe('\\q');
    const u = parseError(String.raw`'\u12G4'`);
    expect(u.message).toContain('4 hex digits');
  });

  it('06.1 numbers are digits with an optional fraction', () => {
    expect(ast('007.50')).toMatchObject({ type: 'NumberLiteral', value: 7.5, raw: '007.50' });
    expect(parseError('.5').code).toBe('expr.syntax');
    const e = parseError('5.');
    expect([e.start, e.end]).toEqual([1, 2]);
    expect(parseError('1e5').message).toContain("name 'e5'");
  });

  it('06.1 hints at JavaScript operators that do not exist', () => {
    expect(parseError('a === b').message).toContain("use '=='");
    expect(parseError('a !== b').message).toContain("use '!='");
    expect(parseError('a = b').message).toContain("'=='");
    expect(parseError('a & b').message).toContain("'&&'");
    expect(parseError('a | b').message).toContain("'||'");
    expect(parseError('a?.b').message).toContain('already gives null');
    expect(parseError('x => x').message).toContain('Lambdas');
    expect(parseError('+1').message).toContain("Unary '+'");
  });
});

describe('06.1 parser', () => {
  it('06.1 follows the precedence levels of the grammar', () => {
    expect(shape(ast('a ?? b || c && d == e < f + g * h'))).toEqual([
      '??',
      ['id', 'a'],
      [
        '||',
        ['id', 'b'],
        [
          '&&',
          ['id', 'c'],
          [
            '==',
            ['id', 'd'],
            ['<', ['id', 'e'], ['+', ['id', 'f'], ['*', ['id', 'g'], ['id', 'h']]]],
          ],
        ],
      ],
    ]);
  });

  it('06.1 binary operators are left-associative', () => {
    expect(shape(ast('a - b - c'))).toEqual(['-', ['-', ['id', 'a'], ['id', 'b']], ['id', 'c']]);
    expect(shape(ast('a ?? b ?? c'))).toEqual([
      '??',
      ['??', ['id', 'a'], ['id', 'b']],
      ['id', 'c'],
    ]);
  });

  it('06.1 the conditional is right-associative and its test is a Nullish', () => {
    expect(shape(ast('a ? b : c ? d : e'))).toEqual([
      '?:',
      ['id', 'a'],
      ['id', 'b'],
      ['?:', ['id', 'c'], ['id', 'd'], ['id', 'e']],
    ]);
    expect(shape(ast('a ?? b ? c : d'))).toEqual([
      '?:',
      ['??', ['id', 'a'], ['id', 'b']],
      ['id', 'c'],
      ['id', 'd'],
    ]);
  });

  it('06.1 unary binds tighter than binary, postfix tighter than unary', () => {
    expect(shape(ast('-a.b * !c'))).toEqual([
      '*',
      ['-', ['.', ['id', 'a'], 'b']],
      ['!', ['id', 'c']],
    ]);
    expect(shape(ast('--x'))).toEqual(['-', ['-', ['id', 'x']]]);
  });

  it('06.1 parses calls, lists, objects, members and indices', () => {
    expect(shape(ast("f(1, 'a', [true, null], { k: x[0].y, if: 2 })"))).toEqual([
      'call',
      'f',
      ['num', '1'],
      ['str', 'a'],
      ['list', ['bool', true], ['null']],
      ['obj', ['k', ['.', ['[]', ['id', 'x'], ['num', '0']], 'y']], ['if', ['num', '2']]],
    ]);
    expect(shape(ast('f()'))).toEqual(['call', 'f']);
    expect(shape(ast('[]'))).toEqual(['list']);
    expect(shape(ast('{}'))).toEqual(['obj']);
    expect(shape(ast('a.null.true'))).toEqual(['.', ['.', ['id', 'a'], 'null'], 'true']);
  });

  it('06.1 whitespace is insignificant', () => {
    expect(shape(ast(' \n\ta\r\n+\tb '))).toEqual(shape(ast('a+b')));
  });

  it('06.1 only built-in functions can be called, by bare name', () => {
    const e = parseError('data.foo(1)');
    expect(e.code).toBe('expr.syntax');
    expect([e.start, e.end]).toEqual([0, 9]);
    expect(parseError('f(1)(2)').message).toContain('bare name');
    expect(parseError('(f)(2)').message).toContain('bare name');
  });

  it('06.1 rejects trailing commas, duplicate keys and string keys', () => {
    expect(parseError('f(1,)').code).toBe('expr.syntax');
    expect(parseError('[1,]').code).toBe('expr.syntax');
    const dup = parseError('{ a: 1, a: 2 }');
    expect(dup.message).toBe("Duplicate key 'a'");
    expect([dup.start, dup.end]).toEqual([8, 9]);
    expect(parseError("{ 'a': 1 }").message).toContain('key name');
  });

  it('06.1 reports precise ranges for syntax errors', () => {
    const cases: [string, string, number, number][] = [
      ['', 'Expected an expression, found end of expression', 0, 0],
      ['1 +', 'Expected an expression, found end of expression', 3, 3],
      ['(1 + 2', "Expected ')' to close '(', found end of expression", 6, 6],
      ['1 2', 'Expected an operator or the end of the expression, found number 2', 2, 3],
      [
        'a ? b',
        "Expected ':' after the '?' branch of a conditional, found end of expression",
        5,
        5,
      ],
      ['1 + )', "Expected an expression, found ')'", 4, 5],
      ['1)', "Unmatched ')'", 1, 2],
      ['a.1', "Expected a property name after '.', found number 1", 2, 3],
      ['a $ b', "Unexpected character '$'", 2, 3],
      ["'abc", 'Unterminated string', 0, 4],
    ];
    for (const [source, message, start, end] of cases) {
      const e = parseError(source);
      expect({ source, code: e.code, message: e.message, start: e.start, end: e.end }).toEqual({
        source,
        code: 'expr.syntax',
        message,
        start,
        end,
      });
    }
  });

  it('06.1 every node carries its source range, parents include parentheses', () => {
    const source = "(a + b) * f(c, 'd')[0].e";
    const root = ast(source);
    expect(root).toMatchObject({
      type: 'Binary',
      operator: '*',
      start: 0,
      end: source.length,
      operatorStart: 8,
    });
    if (root.type !== 'Binary') throw new Error('unreachable');
    expect(source.slice(root.left.start, root.left.end)).toBe('a + b');
    expect(source.slice(root.right.start, root.right.end)).toBe("f(c, 'd')[0].e");
    if (root.right.type !== 'Member') throw new Error('unreachable');
    expect(source.slice(root.right.propertyStart, root.right.end)).toBe('e');
    const callSource = "f(c, 'd')";
    const call = ast(callSource);
    if (call.type !== 'Call') throw new Error('unreachable');
    expect(callSource.slice(call.start, call.calleeEnd)).toBe('f');
    expect(call.args.map((a) => callSource.slice(a.start, a.end))).toEqual(['c', "'d'"]);
  });

  it('06.1 maximum expression length is 4,096 characters', () => {
    const ok = `1${' '.repeat(MAX_EXPRESSION_LENGTH - 1)}`;
    expect(parse(ok).ok).toBe(true);
    const e = parseError(`${ok} `);
    expect(e).toMatchObject({ code: 'expr.tooLong', start: 4096, end: 4097 });
  });

  it('06.1 maximum nesting depth is 64', () => {
    const nested = (n: number): string => `${'('.repeat(n)}1${')'.repeat(n)}`;
    expect(parse(nested(MAX_NESTING_DEPTH)).ok).toBe(true);
    const e = parseError(nested(MAX_NESTING_DEPTH + 1));
    expect(e).toMatchObject({ code: 'expr.tooDeep', start: 64, end: 65 });
    expect(parse(`${'-'.repeat(64)}1`).ok).toBe(true);
    expect(parseError(`${'!'.repeat(65)}1`).code).toBe('expr.tooDeep');
    expect(parseError(`${'['.repeat(65)}${']'.repeat(65)}`).code).toBe('expr.tooDeep');
    expect(parseError(`${'f('.repeat(65)}${')'.repeat(65)}`).code).toBe('expr.tooDeep');
  });

  it('06.1 long flat operator chains are not nesting', () => {
    const chain = Array.from({ length: 1000 }, () => '1').join('+');
    expect(parse(chain).ok).toBe(true);
  });
});

// ------------------------------------------------------------------ round trip

/** Small deterministic PRNG for the generator (xorshift32). */
function prng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

const NAMES = ['data', 'item', 'x', '_y', 'a1', 'PI', 'nodes'];
const KEYS = ['a', 'b', 'speed', 'null', 'true', 'if', '_k'];
const CALLEES = ['round', 'f', 'mix', 'g_2'];
const OPERATORS = [
  '??',
  '||',
  '&&',
  '==',
  '!=',
  '<',
  '<=',
  '>',
  '>=',
  '+',
  '-',
  '*',
  '/',
  '%',
] as const;
const CHARS = ['a', 'Z', ' ', "'", '"', '\\', '\n', '\t', 'é', '€', '\u0001', '{', '0'];

function generate(rand: () => number, depth: number): ExprNode {
  const r0 = { start: 0, end: 0 };
  const pick = <T>(items: readonly T[]): T => items[Math.floor(rand() * items.length)] as T;
  const leaf = depth <= 0 || rand() < 0.3;
  if (leaf) {
    switch (Math.floor(rand() * 5)) {
      case 0: {
        const raw = `${Math.floor(rand() * 1000)}${rand() < 0.5 ? `.${Math.floor(rand() * 100)}` : ''}`;
        return { type: 'NumberLiteral', value: Number(raw), raw, ...r0 };
      }
      case 1: {
        let value = '';
        const n = Math.floor(rand() * 5);
        for (let i = 0; i < n; i++) value += pick(CHARS);
        return { type: 'StringLiteral', value, ...r0 };
      }
      case 2:
        return { type: 'BooleanLiteral', value: rand() < 0.5, ...r0 };
      case 3:
        return { type: 'NullLiteral', ...r0 };
      default:
        return { type: 'Identifier', name: pick(NAMES), ...r0 };
    }
  }
  const sub = (): ExprNode => generate(rand, depth - 1);
  switch (Math.floor(rand() * 8)) {
    case 0:
      return { type: 'Member', object: sub(), property: pick(KEYS), propertyStart: 0, ...r0 };
    case 1:
      return { type: 'Index', object: sub(), index: sub(), ...r0 };
    case 2:
      return {
        type: 'Call',
        callee: pick(CALLEES),
        calleeEnd: 0,
        args: Array.from({ length: Math.floor(rand() * 3) }, sub),
        ...r0,
      };
    case 3:
      return { type: 'Unary', operator: rand() < 0.5 ? '!' : '-', operand: sub(), ...r0 };
    case 4:
      return { type: 'Conditional', test: sub(), consequent: sub(), alternate: sub(), ...r0 };
    case 5:
      return { type: 'List', items: Array.from({ length: Math.floor(rand() * 3) }, sub), ...r0 };
    case 6: {
      const keys = KEYS.filter(() => rand() < 0.3);
      return {
        type: 'Object',
        entries: keys.map((key) => ({ key, keyEnd: 0, value: sub(), ...r0 })),
        ...r0,
      };
    }
    default:
      return {
        type: 'Binary',
        operator: pick(OPERATORS),
        left: sub(),
        right: sub(),
        operatorStart: 0,
        ...r0,
      };
  }
}

describe('06.1 round trip', () => {
  it('06.1 parse(print(ast)) gives the same tree for 2,000 random trees', () => {
    const rand = prng(0x5eed);
    for (let i = 0; i < 2000; i++) {
      const tree = generate(rand, 5);
      const source = print(tree);
      const parsed = parse(source);
      if (!parsed.ok)
        expect.fail(`print gave unparsable ${JSON.stringify(source)}: ${parsed.error.message}`);
      expect(shape(parsed.ast), source).toEqual(shape(tree));
      expect(print(parsed.ast)).toBe(source);
    }
  });

  it('06.1 print adds only the parentheses that are needed', () => {
    expect(print(ast('(a + b) * c'))).toBe('(a + b) * c');
    expect(print(ast('a + (b * c)'))).toBe('a + b * c');
    expect(print(ast('a - (b - c)'))).toBe('a - (b - c)');
    expect(print(ast('(a ? b : c) ? d : e'))).toBe('(a ? b : c) ? d : e');
    expect(print(ast('-(a.b)'))).toBe('-a.b');
    expect(print(ast('(-a).b'))).toBe('(-a).b');
    expect(print(ast("{a: 'x\\ny', b: [1]}"))).toBe("{ a: 'x\\ny', b: [1] }");
  });
});
