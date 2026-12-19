/**
 * Compiles expressions (06) into the code that the native engine runs. The engine has no parser:
 * everything that can be found out on the author's computer is done here (syntax, unknown
 * functions, argument counts, constant parts). `native/core/src/expr_module.cpp` reads the format
 * and checks every byte of it before anything runs.
 *
 * ## Format
 *
 * `v` is an unsigned LEB128 number of at most 32 bits, `z` a zigzag-coded signed one.
 *
 * ```text
 * module    = "HCEX" version:v  names  constants  programs
 * names     = count:v { length:v ASCII-bytes }
 * constants = count:v { tag:u8 payload }
 *               0 null   1 false   2 true   3 integer z   4 number f64 (little endian)
 *               5 text  length:v ASCII-bytes
 *               6 text  length:v UTF-16 units (little endian), when a unit is not ASCII
 *               7 list  count:v { constant:v }
 *               8 object count:v { key:v value:v }     (the key is a text constant)
 *             A constant refers only to constants before it.
 * programs  = count:v { flags:v sourceLength:v count:v { instruction } { range } }
 *               flags: bit 0 = constant (06 § 6.7: reads nothing that can change)
 * ```
 *
 * A program is for a stack machine. Jumps count instructions and only go forward, so every
 * program ends. The source ranges of everything that can fail follow the instructions, in their
 * order: for each instruction the range of the operation, then those of the parts that can be
 * at fault. A range is `start:z length:v`, where `start` counts from the start of the range
 * before it.
 */
import {
  compile,
  evaluate,
  parse,
  type EvalEnv,
  type ExprError,
  type ExprNode,
  type SourceRange,
  type Value,
} from '@hmicraft/expr';

/** Version of the format. The engine refuses any other one. */
export const EXPR_CODE_VERSION = 1;

/**
 * Built-in functions (06 § 6.5) by their number in the code. The engine has the same list
 * (`native/core/src/expr_functions.cpp`). New functions go to the end.
 */
export const EXPR_FUNCTIONS = [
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
  'typeOf',
] as const;

/** `coalesce` evaluates its arguments only as far as needed: it becomes jumps, not a call. */
const LAZY_FUNCTION = 'coalesce';

/** Functions that read the active locale. Their result is never constant. */
const LOCALE_FUNCTIONS: ReadonlySet<string> = new Set(['formatNumber', 't', 'formatTime']);

/**
 * Functions whose last digit depends on the JavaScript engine. They are left to the native
 * engine even when their arguments are constant, so the same project always gives the same file.
 */
const INEXACT_FUNCTIONS: ReadonlySet<string> = new Set([
  'exp',
  'log',
  'pow',
  'sin',
  'cos',
  'tan',
  'atan2',
]);

/** A constant part is stored as its result only up to this size (text units, 8 per number). */
const MAX_FOLDED_SIZE = 1024;

const FUNCTION_NUMBERS: ReadonlyMap<string, number> = new Map(
  EXPR_FUNCTIONS.map((name, i) => [name, i]),
);

/** Instructions. Operands are written `name:type` as in the format above. */
const OP = {
  null: 1,
  true: 2,
  false: 3,
  /** `value:z`. */
  integer: 4,
  /** `constant:v`. */
  constant: 5,
  /** `name:v path:v`: a root name; reports the dependency `path` (06 § 6.7). */
  root: 6,
  /** `name:v`: `object.name`. */
  member: 7,
  /** `object[key]`. */
  index: 8,
  /** `name:v`: like `root`, for a chain with computed keys: starts to collect the path. */
  pathBegin: 9,
  /** `name:v`: like `member`, and extends the path. */
  pathMember: 10,
  /** Like `index`, and extends the path. */
  pathIndex: 11,
  /** Reports the collected path. */
  pathEnd: 12,
  /** `distance:v`, like every jump: how many of the next instructions to skip. */
  jump: 13,
  /** Takes the condition off the stack. */
  jumpIfFalse: 14,
  /** Leaves the null on the stack. */
  jumpIfNull: 15,
  /** `&&`: takes a value; if it is falsy, leaves `false` and jumps. */
  and: 16,
  /** `||`: takes a value; if it is truthy, leaves `true` and jumps. */
  or: 17,
  /** `??`: takes a null; leaves any other value and jumps. */
  coalesce: 18,
  toBoolean: 19,
  not: 20,
  negate: 21,
  equal: 22,
  notEqual: 23,
  less: 24,
  lessOrEqual: 25,
  greater: 26,
  greaterOrEqual: 27,
  add: 28,
  subtract: 29,
  multiply: 30,
  divide: 31,
  remainder: 32,
  /** `count:v`. */
  list: 33,
  /** `count:v`: takes that many keys and values. */
  object: 34,
  /** `function:v count:v`. */
  call: 35,
} as const;

const BINARY_OPS: Readonly<Record<string, number>> = {
  '==': OP.equal,
  '!=': OP.notEqual,
  '<': OP.less,
  '<=': OP.lessOrEqual,
  '>': OP.greater,
  '>=': OP.greaterOrEqual,
  '+': OP.add,
  '-': OP.subtract,
  '*': OP.multiply,
  '/': OP.divide,
  '%': OP.remainder,
};

export interface ExprCodeOptions {
  /**
   * Store the results of constant parts instead of the parts (default true). Off, the engine
   * calculates everything itself, which tests use.
   */
  readonly fold?: boolean;
}

export type AddResult =
  | { readonly ok: true; readonly program: number }
  | { readonly ok: false; readonly error: ExprError };

// ------------------------------------------------------------------ bytes

/** A growing list of bytes. */
class Bytes {
  private data = new Uint8Array(64);
  length = 0;

  private reserve(more: number): void {
    if (this.length + more <= this.data.length) return;
    const larger = new Uint8Array(Math.max(this.data.length * 2, this.length + more));
    larger.set(this.data.subarray(0, this.length));
    this.data = larger;
  }

  byte(value: number): void {
    this.reserve(1);
    this.data[this.length++] = value;
  }

  bytes(values: Uint8Array): void {
    this.reserve(values.length);
    this.data.set(values, this.length);
    this.length += values.length;
  }

  unsigned(value: number): void {
    let rest = value >>> 0;
    while (rest >= 0x80) {
      this.byte((rest & 0x7f) | 0x80);
      rest >>>= 7;
    }
    this.byte(rest);
  }

  signed(value: number): void {
    this.unsigned(((value << 1) ^ (value >> 31)) >>> 0);
  }

  number(value: number): void {
    this.reserve(8);
    new DataView(this.data.buffer).setFloat64(this.length, value, true);
    this.length += 8;
  }

  /** Text that holds only ASCII characters. */
  ascii(text: string): void {
    this.reserve(text.length);
    for (let i = 0; i < text.length; i++) this.data[this.length++] = text.charCodeAt(i);
  }

  units(text: string): void {
    this.reserve(text.length * 2);
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      this.data[this.length++] = unit & 0xff;
      this.data[this.length++] = unit >> 8;
    }
  }

  take(): Uint8Array {
    return this.data.slice(0, this.length);
  }
}

/** A numbered list of encoded entries without repeats. */
class Table {
  private readonly numbers = new Map<string, number>();
  private readonly bytes = new Bytes();

  /** The number of the entry `key`, which `write` encodes when it is new. */
  add(key: string, write: (out: Bytes) => void): number {
    const known = this.numbers.get(key);
    if (known !== undefined) return known;
    const number = this.numbers.size;
    this.numbers.set(key, number);
    write(this.bytes);
    return number;
  }

  writeTo(out: Bytes): void {
    out.unsigned(this.numbers.size);
    out.bytes(this.bytes.take());
  }
}

function isAscii(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) > 127) return false;
  return true;
}

/** A number that fits the signed 32-bit form. `-0` does not. */
function isSmallInteger(x: number): boolean {
  return (x | 0) === x && !Object.is(x, -0);
}

// ------------------------------------------------------------------ what a node reads

interface Reads {
  /** Reads a root name or the locale. */
  readonly env: boolean;
  /** Calls `random()`. */
  readonly random: boolean;
  /** Calls one of `INEXACT_FUNCTIONS`. */
  readonly inexact: boolean;
}

const NOTHING: Reads = { env: false, random: false, inexact: false };
const ENV: Reads = { ...NOTHING, env: true };

function union(parts: readonly Reads[]): Reads {
  return {
    env: parts.some((p) => p.env),
    random: parts.some((p) => p.random),
    inexact: parts.some((p) => p.inexact),
  };
}

function childrenOf(node: ExprNode): readonly ExprNode[] {
  switch (node.type) {
    case 'Member':
      return [node.object];
    case 'Index':
      return [node.object, node.index];
    case 'Call':
      return node.args;
    case 'Unary':
      return [node.operand];
    case 'Binary':
      return [node.left, node.right];
    case 'Conditional':
      return [node.test, node.consequent, node.alternate];
    case 'List':
      return node.items;
    case 'Object':
      return node.entries.map((e) => e.value);
    default:
      return [];
  }
}

/** The environment of constant parts: nothing in it is ever read. */
const EMPTY_ENV: EvalEnv = {
  root: () => undefined,
  translate: () => '',
  locale: 'en-US',
  random: () => 0,
};

function isList(value: Value): value is readonly Value[] {
  return Array.isArray(value);
}

/** Rough size of a value in the constants table. */
function sizeOf(value: Value): number {
  if (typeof value === 'string') return value.length;
  if (typeof value !== 'object' || value === null) return 8;
  if (isList(value)) return value.reduce<number>((n, v) => n + 2 + sizeOf(v), 0);
  return Object.entries(value).reduce((n, [key, v]) => n + 2 + key.length + sizeOf(v), 0);
}

/** A path segment in a reported dependency (02 § 2.13), or null when the key cannot be one. */
function segmentOf(key: Value): string | null {
  if (typeof key === 'number') return Number.isSafeInteger(key) && key >= 0 ? String(key) : null;
  if (typeof key === 'string') return /^[A-Za-z0-9_]+$/.test(key) ? key : null;
  return null;
}

// ------------------------------------------------------------------ the builder

/** The tables that all programs of a module share. Equal names and constants are stored once. */
class Tables {
  private readonly names = new Table();
  private readonly constants = new Table();

  /** Number of a name. Names are identifiers and dependency paths, always ASCII. */
  name(text: string): number {
    return this.names.add(text, (out) => {
      out.unsigned(text.length);
      out.ascii(text);
    });
  }

  /** Number of a constant. The parts of lists and objects come first. */
  constant(value: Value): number {
    if (value === null) return this.constants.add('null', (out) => out.byte(0));
    switch (typeof value) {
      case 'boolean':
        return this.constants.add(String(value), (out) => out.byte(value ? 2 : 1));
      case 'number':
        return this.constants.add(`n${Object.is(value, -0) ? '-0' : String(value)}`, (out) => {
          if (isSmallInteger(value)) {
            out.byte(3);
            out.signed(value);
          } else {
            out.byte(4);
            out.number(value);
          }
        });
      case 'string':
        return this.constants.add(`s${value}`, (out) => {
          const ascii = isAscii(value);
          out.byte(ascii ? 5 : 6);
          out.unsigned(value.length);
          if (ascii) out.ascii(value);
          else out.units(value);
        });
      default:
        return this.composite(value);
    }
  }

  private composite(value: readonly Value[] | { readonly [key: string]: Value }): number {
    const list = isList(value);
    const parts = list
      ? value.map((v) => this.constant(v))
      : Object.entries(value).flatMap(([key, v]) => [this.constant(key), this.constant(v)]);
    return this.constants.add(`${list ? 'l' : 'o'}${parts.join()}`, (out) => {
      out.byte(list ? 7 : 8);
      out.unsigned(list ? parts.length : parts.length / 2);
      for (const part of parts) out.unsigned(part);
    });
  }

  writeTo(out: Bytes): void {
    this.names.writeTo(out);
    this.constants.writeTo(out);
  }
}

/** Collects expressions into one module. */
export class ExprCodeBuilder {
  private readonly tables = new Tables();
  private readonly programs = new Bytes();
  private count = 0;

  constructor(private readonly options: ExprCodeOptions = {}) {}

  /**
   * Adds an expression and returns the number of its program, or the error that `compile` of
   * `@hmicraft/expr` gives (`expr.syntax`, `expr.tooLong`, `expr.tooDeep`,
   * `expr.unknownFunction`, `expr.arity`).
   */
  add(source: string): AddResult {
    const parsed = parse(source);
    if (!parsed.ok) return parsed;
    const compiled = compile(source);
    if (!compiled.ok) return compiled;
    const program = new Program(source, this.options.fold !== false, this.tables);
    program.node(parsed.ast);
    program.writeTo(this.programs, compiled.expr.constant);
    return { ok: true, program: this.count++ };
  }

  /** The encoded module. */
  build(): Uint8Array {
    const out = new Bytes();
    out.ascii('HCEX');
    out.unsigned(EXPR_CODE_VERSION);
    this.tables.writeTo(out);
    out.unsigned(this.count);
    out.bytes(this.programs.take());
    return out.take();
  }
}

/** A chain `a.b[c]…` from its base outward. */
type Access = Extract<ExprNode, { type: 'Member' | 'Index' }>;

/** One expression on its way to code. */
class Program {
  private readonly code = new Bytes();
  private readonly ranges: SourceRange[] = [];
  private instructions = 0;
  private readonly reads = new Map<ExprNode, Reads>();
  /** Jumps whose distance is written once it is known: the code is joined from pieces. */
  private readonly pieces: (Uint8Array | { from: number; to: number })[] = [];

  constructor(
    private readonly source: string,
    private readonly fold: boolean,
    private readonly tables: Tables,
  ) {}

  writeTo(out: Bytes, constant: boolean): void {
    this.flush();
    out.unsigned(constant ? 1 : 0);
    out.unsigned(this.source.length);
    out.unsigned(this.instructions);
    for (const piece of this.pieces) {
      if (piece instanceof Uint8Array) out.bytes(piece);
      else out.unsigned(piece.to - piece.from);
    }
    let previous = 0;
    for (const { start, end } of this.ranges) {
      out.signed(start - previous);
      out.unsigned(end - start);
      previous = start;
    }
  }

  // ---------------------------------------------------------------- instructions

  private flush(): void {
    if (this.code.length === 0) return;
    this.pieces.push(this.code.take());
    this.code.length = 0;
  }

  /** Adds an instruction with the source ranges it can fail at. */
  private emit(
    op: number,
    operands: readonly number[] = [],
    ranges: readonly SourceRange[] = [],
  ): void {
    this.code.byte(op);
    for (const operand of operands) this.code.unsigned(operand);
    this.ranges.push(...ranges);
    this.instructions++;
  }

  /** Adds a jump and returns a function that makes it end at the next instruction added. */
  private jump(op: number): () => void {
    this.code.byte(op);
    this.flush();
    this.instructions++;
    const piece = { from: this.instructions, to: this.instructions };
    this.pieces.push(piece);
    return () => {
      piece.to = this.instructions;
    };
  }

  private value(value: Value): void {
    if (value === null) this.emit(OP.null);
    else if (typeof value === 'boolean') this.emit(value ? OP.true : OP.false);
    else if (typeof value === 'number' && isSmallInteger(value)) {
      this.code.byte(OP.integer);
      this.code.signed(value);
      this.instructions++;
    } else this.emit(OP.constant, [this.tables.constant(value)]);
  }

  // ---------------------------------------------------------------- constant parts

  private readsOf(node: ExprNode): Reads {
    const known = this.reads.get(node);
    if (known !== undefined) return known;
    let result: Reads;
    if (node.type === 'Identifier') result = node.name === 'PI' ? NOTHING : ENV;
    else {
      result = union(childrenOf(node).map((child) => this.readsOf(child)));
      if (node.type === 'Call') {
        result = {
          env: result.env || LOCALE_FUNCTIONS.has(node.callee),
          random: result.random || node.callee === 'random',
          inexact: result.inexact || INEXACT_FUNCTIONS.has(node.callee),
        };
      }
    }
    this.reads.set(node, result);
    return result;
  }

  /**
   * The value of a part that reads nothing, or undefined when the part reads something or fails
   * (then the error belongs to the evaluation). The same parts count as constant in
   * `@hmicraft/expr`, which decides the reported dependencies of `data.list[1 + 1]`.
   */
  private constantValue(node: ExprNode): Value | undefined {
    const { env, random } = this.readsOf(node);
    if (env || random) return undefined;
    if (node.type === 'NumberLiteral' || node.type === 'StringLiteral') return node.value;
    // The range of a node is an expression of its own.
    const compiled = compile(this.source.slice(node.start, node.end));
    if (!compiled.ok) return undefined;
    const result = evaluate(compiled.expr, EMPTY_ENV);
    return result.ok ? result.value : undefined;
  }

  // ---------------------------------------------------------------- nodes

  /** Adds the code that leaves the value of `node` on the stack. */
  node(node: ExprNode): void {
    if (this.fold && !this.readsOf(node).inexact) {
      const value = this.constantValue(node);
      if (value !== undefined && sizeOf(value) <= MAX_FOLDED_SIZE) {
        this.value(value);
        return;
      }
    }
    switch (node.type) {
      case 'NumberLiteral':
      case 'StringLiteral':
      case 'BooleanLiteral':
        this.value(node.value);
        break;
      case 'NullLiteral':
        this.value(null);
        break;
      case 'Identifier':
      case 'Member':
      case 'Index':
        this.access(node);
        break;
      case 'Unary':
        this.node(node.operand);
        if (node.operator === '!') this.emit(OP.not);
        else this.emit(OP.negate, [], [node]);
        break;
      case 'Binary':
        this.binary(node);
        break;
      case 'Conditional': {
        this.node(node.test);
        const toAlternate = this.jump(OP.jumpIfFalse);
        this.node(node.consequent);
        const toEnd = this.jump(OP.jump);
        toAlternate();
        this.node(node.alternate);
        toEnd();
        break;
      }
      case 'List':
        for (const item of node.items) this.node(item);
        this.emit(OP.list, [node.items.length]);
        break;
      case 'Object':
        for (const entry of node.entries) {
          this.value(entry.key);
          this.node(entry.value);
        }
        this.emit(OP.object, [node.entries.length]);
        break;
      case 'Call':
        this.call(node);
        break;
    }
  }

  private binary(node: Extract<ExprNode, { type: 'Binary' }>): void {
    this.node(node.left);
    switch (node.operator) {
      case '??': {
        const toEnd = this.jump(OP.coalesce);
        this.node(node.right);
        toEnd();
        return;
      }
      case '&&':
      case '||': {
        const toEnd = this.jump(node.operator === '&&' ? OP.and : OP.or);
        this.node(node.right);
        this.emit(OP.toBoolean);
        toEnd();
        return;
      }
      default:
    }
    this.node(node.right);
    // Division by zero is reported at the divisor, everything else at the whole operation.
    const ranges = node.operator === '/' || node.operator === '%' ? [node, node.right] : [node];
    this.emit(BINARY_OPS[node.operator] as number, [], ranges);
  }

  private call(node: Extract<ExprNode, { type: 'Call' }>): void {
    if (node.callee === LAZY_FUNCTION) {
      const toEnd: (() => void)[] = [];
      node.args.forEach((arg, i) => {
        if (i > 0) toEnd.push(this.jump(OP.coalesce));
        this.node(arg);
      });
      for (const land of toEnd) land();
      return;
    }
    const number = FUNCTION_NUMBERS.get(node.callee);
    // `compile` accepted the call, so a missing number means that the list above is incomplete.
    if (number === undefined) throw new Error(`No code for the function ${node.callee}()`);
    for (const arg of node.args) this.node(arg);
    this.emit(OP.call, [number, node.args.length], [node, ...node.args]);
  }

  /**
   * Names and chains of `.name` and `[key]`. A chain that starts at a root name reports one
   * dependency: the root and the longest run of path segments read (06 § 6.7). With constant
   * keys that path is known here; with computed keys the engine collects it while it walks.
   */
  private access(node: Extract<ExprNode, { type: 'Identifier' | 'Member' | 'Index' }>): void {
    const steps: Access[] = [];
    let base: ExprNode = node;
    while (base.type === 'Member' || base.type === 'Index') {
      steps.push(base);
      base = base.object;
    }
    steps.reverse();
    const keys = steps.map((s) => (s.type === 'Member' ? s.property : this.constantValue(s.index)));
    if (base.type !== 'Identifier' || base.name === 'PI') {
      if (base.type === 'Identifier') this.value(Math.PI);
      else this.node(base);
      steps.forEach((step, i) => this.step(step, keys[i], OP.member, OP.index)());
      return;
    }
    if (keys.every((key) => key !== undefined)) {
      let path = base.name;
      for (const key of keys) {
        const segment = segmentOf(key as Value);
        if (segment === null) break;
        path += `.${segment}`;
      }
      this.emit(OP.root, [this.tables.name(base.name), this.tables.name(path)], [base]);
      steps.forEach((step, i) => this.step(step, keys[i], OP.member, OP.index)());
      return;
    }
    this.emit(OP.pathBegin, [this.tables.name(base.name)], [base]);
    const toEnd = steps.map((step, i) => this.step(step, keys[i], OP.pathMember, OP.pathIndex));
    for (const land of toEnd) land();
    this.emit(OP.pathEnd);
  }

  /**
   * One step of a chain. A computed key is not evaluated when the value before it is null: the
   * returned function sets where the jump over it ends.
   */
  private step(step: Access, key: Value | undefined, member: number, index: number): () => void {
    if (step.type === 'Member') {
      const range = { start: step.propertyStart, end: step.end };
      this.emit(member, [this.tables.name(step.property)], [range]);
      return () => undefined;
    }
    let land = (): void => undefined;
    if (key === undefined) {
      land = this.jump(OP.jumpIfNull);
      this.node(step.index);
    } else {
      // A list or an object is never a valid key; only its type matters, for the error.
      this.value(typeof key === 'object' && key !== null ? (isList(key) ? [] : {}) : key);
    }
    this.emit(index, [], [step, step.index]);
    return land;
  }
}

/** Compiles one expression into a module of its own. */
export function compileToCode(
  source: string,
  options: ExprCodeOptions = {},
):
  | { readonly ok: true; readonly code: Uint8Array }
  | { readonly ok: false; readonly error: ExprError } {
  const builder = new ExprCodeBuilder(options);
  const added = builder.add(source);
  return added.ok ? { ok: true, code: builder.build() } : added;
}
