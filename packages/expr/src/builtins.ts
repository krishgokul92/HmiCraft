/**
 * Built-in functions (06 § 6.5). Each entry has a runtime implementation and a signature used by
 * the static checker and by editor autocomplete. Implementations receive their arguments in a
 * buffer owned by the call site (no allocation per call) and must read them before calling back
 * into the host.
 */
import type { EvalEnv, ExprType, Value } from './api';
import {
  formatColor,
  mixColors,
  parseColor,
  shiftLightness,
  withAlpha as colorWithAlpha,
  type Rgba,
} from './color';
import { civilFromMs, formatCivil, formatDurationMs } from './datetime';
import { fixedParts, groupDigits, roundNumber } from './decimal';
import { EXPR_ERROR_CODES, Failure, type ExprErrorCode } from './errors';
import { resolveLocale } from './locales';
import { evalState } from './state';
import {
  ANY,
  BOOLEAN,
  COLOR,
  NUMBER,
  NUMBER_LIST,
  STRING,
  joinTypes,
  stringOf,
  typeToString,
} from './types';
import {
  describeValue,
  isComposite,
  isList,
  isObject,
  numberToString,
  ownValue,
  typeOf,
  valueToString,
  type List,
  type Obj,
} from './values';

// ------------------------------------------------------------------ signatures

/** Parameter types of built-in signatures (checked statically and at runtime). */
export type ParamType =
  | 'any'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'string'
  | 'color'
  | 'list'
  | 'numberList'
  | 'object'
  | 'numberOrList'
  | 'stringOrList'
  /** An object, a list or null (`get`, `has`). */
  | 'container';

export interface ParamSpec {
  readonly name: string;
  readonly type: ParamType;
  readonly optional: boolean;
  /** Variadic: the parameter repeats (`min(a, …values)`). */
  readonly rest: boolean;
  /** Additive: inclusive bounds of an `integer` parameter (`fixed`'s digits are 0–20). */
  readonly min?: number;
  readonly max?: number;
}

/** A built-in function's signature, for autocomplete and documentation. */
export interface FunctionSignature {
  readonly name: string;
  readonly params: readonly ParamSpec[];
  readonly minArgs: number;
  /** `Infinity` for variadic functions. */
  readonly maxArgs: number;
  /** Display form of the result type. */
  readonly returns: string;
  /** e.g. `round(x: number, digits?: integer): number`. */
  readonly label: string;
  readonly doc: string;
}

type Impl = (args: readonly Value[], site: CallSite, env: EvalEnv) => Value;

export interface BuiltinDef extends FunctionSignature {
  readonly impl: Impl;
  /** Static result type from the argument types. */
  readonly result: (args: readonly ExprType[]) => ExprType;
  /** Reads the active locale (reports a `locale` dependency; never constant). */
  readonly usesLocale: boolean;
  /** Calls `random()`. */
  readonly usesRandom: boolean;
  /** Evaluates its arguments lazily (compiled specially). */
  readonly lazy: boolean;
}

// ------------------------------------------------------------------ call sites

/** Where a call is in the source: used for error ranges. */
export class CallSite {
  constructor(
    readonly name: string,
    readonly start: number,
    readonly end: number,
    private readonly argStarts: readonly number[],
    private readonly argEnds: readonly number[],
  ) {}

  /** Throws an error located at argument `arg` (or at the whole call). */
  fail(code: ExprErrorCode, message: string, arg = -1): never {
    const start = this.argStarts[arg] ?? this.start;
    const end = this.argEnds[arg] ?? this.end;
    throw new Failure(code, `${this.name}(): ${message}`, start, end);
  }

  /** Throws a type error for argument `arg`. */
  typeError(arg: number, expected: string, got: Value | undefined): never {
    return this.fail(
      EXPR_ERROR_CODES.type,
      `argument ${arg + 1} must be ${expected}, got ${describeValue(got)}`,
      arg,
    );
  }
}

// ------------------------------------------------------------------ argument readers

function num(args: readonly Value[], i: number, site: CallSite): number {
  const v = args[i];
  return typeof v === 'number' ? v : site.typeError(i, 'a number', v);
}

function int(
  args: readonly Value[],
  i: number,
  site: CallSite,
  min: number,
  max: number,
  code: ExprErrorCode = EXPR_ERROR_CODES.argument,
): number {
  const v = num(args, i, site);
  if (!Number.isInteger(v))
    return site.fail(code, `argument ${i + 1} must be an integer, got ${numberToString(v)}`, i);
  if (v < min || v > max) {
    return site.fail(
      EXPR_ERROR_CODES.argument,
      `argument ${i + 1} must be between ${min} and ${max}, got ${numberToString(v)}`,
      i,
    );
  }
  return v;
}

function str(args: readonly Value[], i: number, site: CallSite): string {
  const v = args[i];
  return typeof v === 'string' ? v : site.typeError(i, 'a string', v);
}

function bool(args: readonly Value[], i: number, site: CallSite): boolean {
  const v = args[i];
  return typeof v === 'boolean' ? v : site.typeError(i, 'a boolean', v);
}

function list(args: readonly Value[], i: number, site: CallSite): List {
  const v = args[i] ?? null;
  return isList(v) ? v : site.typeError(i, 'a list', args[i]);
}

function obj(args: readonly Value[], i: number, site: CallSite): Obj {
  const v = args[i] ?? null;
  return isObject(v) ? v : site.typeError(i, 'an object', args[i]);
}

function color(args: readonly Value[], i: number, site: CallSite): Rgba {
  const v = str(args, i, site);
  const c = parseColor(v);
  if (c === null) {
    return site.fail(
      EXPR_ERROR_CODES.argument,
      `argument ${i + 1} is not a color (#RGB, #RRGGBB or #RRGGBBAA): '${v}'`,
      i,
    );
  }
  return c;
}

function numberList(args: readonly Value[], i: number, site: CallSite): List {
  const l = list(args, i, site);
  for (let k = 0; k < l.length; k++) {
    const e = l[k];
    if (typeof e !== 'number') {
      site.fail(
        EXPR_ERROR_CODES.type,
        `element ${k} of argument ${i + 1} must be a number, got ${describeValue(e ?? null)}`,
        i,
      );
    }
  }
  return l;
}

function element(l: List, i: number): Value {
  const v = l[i];
  return v === undefined ? null : v;
}

// ------------------------------------------------------------------ math helpers

const DEG = Math.PI / 180;

function sinFirstQuadrant(x: number): number {
  if (x === 0) return 0;
  if (x === 30) return 0.5;
  if (x === 45) return Math.SQRT1_2;
  return Math.sin(x * DEG);
}

function cosFirstQuadrant(x: number): number {
  if (x === 0) return 1;
  if (x === 60) return 0.5;
  if (x === 45) return Math.SQRT1_2;
  return Math.cos(x * DEG);
}

/**
 * sin (quarter = 0) or cos (quarter = 1) of an angle in degrees. The angle is reduced exactly
 * to [0°, 90°), so multiples of 90° give exact 0, ±1 and 30°/45°/60° give exact table values.
 */
function trigDeg(deg: number, quarter: number): number {
  if (!Number.isFinite(deg)) return NaN;
  let r = deg % 360;
  if (r < 0) r += 360;
  if (r >= 360) r -= 360;
  let q: number;
  let x: number;
  if (r < 90) {
    q = 0;
    x = r;
  } else if (r < 180) {
    q = 1;
    x = r - 90;
  } else if (r < 270) {
    q = 2;
    x = r - 180;
  } else {
    q = 3;
    x = r - 270;
  }
  const k = (q + quarter) % 4;
  const v =
    k === 0
      ? sinFirstQuadrant(x)
      : k === 1
        ? cosFirstQuadrant(x)
        : k === 2
          ? -sinFirstQuadrant(x)
          : -cosFirstQuadrant(x);
  return v + 0;
}

/** sin of degrees. */
export function sinDeg(deg: number): number {
  return trigDeg(deg, 0);
}

/** cos of degrees. */
export function cosDeg(deg: number): number {
  return trigDeg(deg, 1);
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

/** Largest accepted `|epochMs|` (the range of ECMAScript dates). */
const MAX_EPOCH_MS = 8.64e15;
const MAX_RANGE = 10_000;
const MAX_PAD = 10_000;
const MAX_DIGITS = 20;

// ------------------------------------------------------------------ the table

const EMPTY_OBJECT: Obj = Object.freeze({});

/** Result type of `typeOf()`: the six type names of 06 § 6.2. */
const TYPE_NAMES = stringOf(['number', 'string', 'boolean', 'null', 'list', 'object']);

/** `[...]name[?]: type[min..max]`, e.g. `digits?: integer[0..20]`. */
const PARAM_RE =
  /^(\.\.\.)?([A-Za-z_][A-Za-z0-9_]*)(\?)?:\s*([A-Za-z]+)(?:\[(-?\d+)\.\.(-?\d+)\])?$/;

function parseParams(spec: string): ParamSpec[] {
  if (spec.trim() === '') return [];
  return spec.split(',').map((part) => {
    const m = PARAM_RE.exec(part.trim());
    if (m === null) throw new Error(`Bad parameter spec '${part}'`);
    const param: ParamSpec = {
      name: m[2] ?? '',
      type: (m[4] ?? 'any') as ParamType,
      optional: m[3] === '?',
      rest: m[1] === '...',
    };
    return m[5] === undefined || m[6] === undefined
      ? param
      : { ...param, min: Number(m[5]), max: Number(m[6]) };
  });
}

/** Display form of one parameter, e.g. `digits?: integer`, `...values?: number`. */
export function paramLabel(p: ParamSpec): string {
  return `${p.rest ? '...' : ''}${p.name}${p.optional ? '?' : ''}: ${PARAM_TYPE_LABELS[p.type]}`;
}

const PARAM_TYPE_LABELS: Record<ParamType, string> = {
  any: 'any',
  number: 'number',
  integer: 'integer',
  boolean: 'boolean',
  string: 'string',
  color: 'color',
  list: 'list',
  numberList: 'list<number>',
  object: 'object',
  numberOrList: 'number | list<number>',
  stringOrList: 'string | list',
  container: 'object | list | null',
};

interface DefOptions {
  readonly usesLocale?: boolean;
  readonly usesRandom?: boolean;
  readonly lazy?: boolean;
}

function def(
  name: string,
  paramSpec: string,
  result: ExprType | ((args: readonly ExprType[]) => ExprType),
  doc: string,
  impl: Impl,
  options: DefOptions = {},
): BuiltinDef {
  const params = parseParams(paramSpec);
  const minArgs =
    params.filter((p) => !p.optional && !p.rest).length +
    (params.some((p) => p.rest && !p.optional) ? 1 : 0);
  const maxArgs = params.some((p) => p.rest) ? Infinity : params.length;
  const resultFn = typeof result === 'function' ? result : (): ExprType => result;
  const returns = typeof result === 'function' ? 'any' : typeToString(result);
  const label = `${name}(${params.map(paramLabel).join(', ')}): ${returns}`;
  return {
    name,
    params,
    minArgs,
    maxArgs,
    returns,
    label,
    doc,
    impl,
    result: resultFn,
    usesLocale: options.usesLocale ?? false,
    usesRandom: options.usesRandom ?? false,
    lazy: options.lazy ?? false,
  };
}

const elementType = (args: readonly ExprType[]): ExprType => {
  const t = args[0];
  return t !== undefined && t.kind === 'list' ? t.of : ANY;
};

const sameAsFirst = (args: readonly ExprType[]): ExprType => args[0] ?? ANY;

const math1 = (name: string, fn: (x: number) => number, doc: string): BuiltinDef =>
  def(name, 'x: number', NUMBER, doc, (a, s) => fn(num(a, 0, s)));

const BUILTIN_LIST: readonly BuiltinDef[] = [
  // ---------------------------------------------------------------- math
  math1('abs', Math.abs, 'Absolute value.'),
  math1('sign', Math.sign, '-1, 0 or 1.'),
  math1('floor', Math.floor, 'Largest integer ≤ x.'),
  math1('ceil', Math.ceil, 'Smallest integer ≥ x.'),
  math1('trunc', Math.trunc, 'Integer part (rounds toward zero).'),
  math1('sqrt', Math.sqrt, 'Square root.'),
  math1('exp', Math.exp, 'e to the power x.'),
  math1('log', Math.log, 'Natural logarithm.'),
  def(
    'round',
    `x: number, digits?: integer[-${MAX_DIGITS}..${MAX_DIGITS}]`,
    NUMBER,
    'Rounds half away from zero to `digits` decimals (negative: tens, hundreds…).',
    (a, s) => roundNumber(num(a, 0, s), a.length > 1 ? int(a, 1, s, -MAX_DIGITS, MAX_DIGITS) : 0),
  ),
  def('min', 'a: number, ...values?: number', NUMBER, 'Smallest argument.', (a, s) => {
    let r = num(a, 0, s);
    for (let i = 1; i < a.length; i++) r = Math.min(r, num(a, i, s));
    return r;
  }),
  def('max', 'a: number, ...values?: number', NUMBER, 'Largest argument.', (a, s) => {
    let r = num(a, 0, s);
    for (let i = 1; i < a.length; i++) r = Math.max(r, num(a, i, s));
    return r;
  }),
  def('clamp', 'x: number, lo: number, hi: number', NUMBER, 'Limits x to [lo, hi].', (a, s) =>
    clamp(num(a, 0, s), num(a, 1, s), num(a, 2, s)),
  ),
  def('pow', 'x: number, y: number', NUMBER, 'x to the power y.', (a, s) =>
    Math.pow(num(a, 0, s), num(a, 1, s)),
  ),
  def('sin', 'deg: number', NUMBER, 'Sine of an angle in degrees.', (a, s) => sinDeg(num(a, 0, s))),
  def('cos', 'deg: number', NUMBER, 'Cosine of an angle in degrees.', (a, s) =>
    cosDeg(num(a, 0, s)),
  ),
  def('tan', 'deg: number', NUMBER, 'Tangent of an angle in degrees.', (a, s) => {
    const d = num(a, 0, s);
    return sinDeg(d) / cosDeg(d) + 0;
  }),
  def(
    'atan2',
    'y: number, x: number',
    NUMBER,
    'Angle of the vector (x, y) in degrees, -180 to 180.',
    (a, s) => (Math.atan2(num(a, 0, s), num(a, 1, s)) * 180) / Math.PI,
  ),
  def(
    'lerp',
    'a: numberOrList, b: numberOrList, t: number',
    sameAsFirst,
    'a + (b - a) · t, for numbers or equal-length number lists.',
    (a, s) => {
      const x = a[0] ?? null;
      const y = a[1] ?? null;
      const t = num(a, 2, s);
      if (typeof x === 'number' && typeof y === 'number') return x + (y - x) * t;
      if (isList(x) && isList(y)) {
        numberList(a, 0, s);
        numberList(a, 1, s);
        if (x.length !== y.length) {
          return s.fail(
            EXPR_ERROR_CODES.argument,
            `lists have different lengths (${x.length} and ${y.length})`,
          );
        }
        const out: number[] = new Array<number>(x.length);
        for (let i = 0; i < x.length; i++) {
          const p = x[i] as number;
          const q = y[i] as number;
          out[i] = p + (q - p) * t;
        }
        return out;
      }
      if (typeof x === 'number' || isList(x))
        return s.typeError(1, typeof x === 'number' ? 'a number' : 'a list', y);
      return s.typeError(0, 'a number or a list of numbers', x);
    },
  ),
  def(
    'mapRange',
    'v: number, inMin: number, inMax: number, outMin: number, outMax: number, clampOut?: boolean',
    NUMBER,
    'Maps v linearly from [inMin, inMax] to [outMin, outMax], optionally clamped.',
    (a, s) => {
      const v = num(a, 0, s);
      const inMin = num(a, 1, s);
      const inMax = num(a, 2, s);
      const outMin = num(a, 3, s);
      const outMax = num(a, 4, s);
      const clampOut = a.length > 5 ? bool(a, 5, s) : false;
      if (inMin === inMax) return s.fail(EXPR_ERROR_CODES.argument, 'inMin and inMax are equal');
      const out = outMin + (outMax - outMin) * ((v - inMin) / (inMax - inMin));
      if (!clampOut) return out;
      return outMin <= outMax ? clamp(out, outMin, outMax) : clamp(out, outMax, outMin);
    },
  ),
  def(
    'smoothstep',
    'e0: number, e1: number, x: number',
    NUMBER,
    'Hermite interpolation 0 → 1 between e0 and e1.',
    (a, s) => {
      const e0 = num(a, 0, s);
      const e1 = num(a, 1, s);
      const x = num(a, 2, s);
      if (e0 === e1) return x < e0 ? 0 : 1;
      const t = clamp((x - e0) / (e1 - e0), 0, 1);
      return t * t * (3 - 2 * t);
    },
  ),
  def(
    'random',
    '',
    NUMBER,
    'Deterministic uniform value in [0, 1) (seeded per session and call site).',
    (_a, _s, env) => env.random(evalState.randomIndex++),
    { usesRandom: true },
  ),

  // ---------------------------------------------------------------- text
  def(
    'str',
    'x: any',
    STRING,
    'Text form: shortest numbers, true/false, null → "", lists/objects → JSON.',
    (a) => valueToString(a[0] ?? null),
  ),
  def(
    'fixed',
    `x: number, digits: integer[0..${MAX_DIGITS}]`,
    STRING,
    'Exactly `digits` decimals, rounded half away from zero, "." separator.',
    (a, s) => {
      const x = num(a, 0, s);
      const digits = int(a, 1, s, 0, MAX_DIGITS);
      if (!Number.isFinite(x)) return numberToString(x);
      const p = fixedParts(x, digits);
      return `${p.negative ? '-' : ''}${p.int}${digits > 0 ? `.${p.frac}` : ''}`;
    },
  ),
  def(
    'formatNumber',
    `x: number, digits?: integer[0..${MAX_DIGITS}], grouping?: boolean`,
    STRING,
    "Number with the active locale's decimal and group separators.",
    (a, s, env) => {
      const x = num(a, 0, s);
      const digits = a.length > 1 ? int(a, 1, s, 0, MAX_DIGITS) : 0;
      const grouping = a.length > 2 ? bool(a, 2, s) : true;
      env.onDependency?.('locale');
      if (!Number.isFinite(x)) return numberToString(x);
      const locale = resolveLocale(env.locale);
      const p = fixedParts(x, digits);
      const whole = grouping ? groupDigits(p.int, locale.group, locale.groupFrom) : p.int;
      return `${p.negative ? '-' : ''}${whole}${digits > 0 ? locale.decimal + p.frac : ''}`;
    },
    { usesLocale: true },
  ),
  def(
    'pad',
    `x: any, width: integer[0..${MAX_PAD}], char?: string`,
    STRING,
    'Left-pads str(x) to `width` with `char` (default "0").',
    (a, s) => {
      const text = valueToString(a[0] ?? null);
      const width = int(a, 1, s, 0, MAX_PAD);
      const fill = a.length > 2 ? str(a, 2, s) : '0';
      if (fill === '')
        return s.fail(EXPR_ERROR_CODES.argument, 'the padding character is empty', 2);
      return text.padStart(width, fill);
    },
  ),
  def(
    'format',
    'pattern: string, ...args?: any',
    STRING,
    'Replaces {0}, {1}… with str() of the arguments.',
    (a, s) => {
      const pattern = str(a, 0, s);
      return pattern.replace(/\{(\d+)\}/g, (match: string, n: string) => {
        const i = Number(n) + 1;
        return i < a.length ? valueToString(a[i] ?? null) : match;
      });
    },
  ),
  def('upper', 's: string', STRING, 'Upper case (locale-independent).', (a, s) =>
    str(a, 0, s).toUpperCase(),
  ),
  def('lower', 's: string', STRING, 'Lower case (locale-independent).', (a, s) =>
    str(a, 0, s).toLowerCase(),
  ),
  def(
    'len',
    's: stringOrList',
    NUMBER,
    'Length of a string (UTF-16 code units) or a list.',
    (a, s) => {
      const v = a[0] ?? null;
      if (typeof v === 'string') return v.length;
      if (isList(v)) return v.length;
      return s.typeError(0, 'a string or a list', v);
    },
  ),
  def(
    'substr',
    's: string, start: integer, length?: integer',
    STRING,
    'Part of a string; a negative start counts from the end.',
    (a, s) => {
      const text = str(a, 0, s);
      let start = int(a, 1, s, -Infinity, Infinity);
      if (start < 0) start = Math.max(text.length + start, 0);
      if (a.length < 3) return text.slice(start);
      const length = Math.max(int(a, 2, s, -Infinity, Infinity), 0);
      return text.slice(start, start + length);
    },
  ),
  def(
    'contains',
    'hay: stringOrList, needle: any',
    BOOLEAN,
    'Substring test, or list membership (primitives).',
    (a, s) => {
      const hay = a[0] ?? null;
      const needle = a[1] ?? null;
      if (typeof hay === 'string') {
        if (typeof needle !== 'string') return s.typeError(1, 'a string', needle);
        return hay.includes(needle);
      }
      if (isList(hay)) {
        if (isComposite(needle)) return s.typeError(1, 'a number, string, boolean or null', needle);
        for (let i = 0; i < hay.length; i++) if (element(hay, i) === needle) return true;
        return false;
      }
      return s.typeError(0, 'a string or a list', hay);
    },
  ),
  def(
    'join',
    'list: list, sep: string',
    STRING,
    'Joins str() of the elements with `sep`.',
    (a, s) => {
      const l = list(a, 0, s);
      const sep = str(a, 1, s);
      let out = '';
      for (let i = 0; i < l.length; i++) out += (i > 0 ? sep : '') + valueToString(element(l, i));
      return out;
    },
  ),
  def(
    't',
    'key: string, args?: object',
    STRING,
    'Localized string with {name} placeholders and plural forms filled (02 § 2.11).',
    (a, s, env) => {
      const key = str(a, 0, s);
      const args = a.length > 1 ? obj(a, 1, s) : EMPTY_OBJECT;
      env.onDependency?.('locale');
      return env.translate(key, args);
    },
    { usesLocale: true },
  ),
  def(
    'formatTime',
    'epochMs: number, pattern: string',
    STRING,
    'Local date/time. Tokens: HH H hh h mm ss A D DD ddd dddd M MM MMM MMMM YYYY.',
    (a, s, env) => {
      const ms = num(a, 0, s);
      const pattern = str(a, 1, s);
      if (!Number.isFinite(ms) || Math.abs(ms) > MAX_EPOCH_MS) {
        return s.fail(
          EXPR_ERROR_CODES.argument,
          `epochMs is out of range: ${numberToString(ms)}`,
          0,
        );
      }
      env.onDependency?.('locale');
      const offset = env.utcOffsetMinutes
        ? env.utcOffsetMinutes(ms)
        : -new Date(ms).getTimezoneOffset();
      const locale = resolveLocale(env.locale);
      return formatCivil(civilFromMs(ms + offset * 60_000), pattern, locale);
    },
    { usesLocale: true },
  ),
  def(
    'formatDuration',
    'ms: number, pattern?: string',
    STRING,
    'Duration. Tokens: h hh m mm s ss (default "m:ss").',
    (a, s) => {
      const ms = num(a, 0, s);
      const pattern = a.length > 1 ? str(a, 1, s) : 'm:ss';
      if (!Number.isFinite(ms))
        return s.fail(EXPR_ERROR_CODES.argument, `ms must be finite, got ${numberToString(ms)}`, 0);
      return formatDurationMs(ms, pattern);
    },
  ),

  // ---------------------------------------------------------------- color
  def(
    'rgba',
    'r: number, g: number, b: number, a?: number',
    COLOR,
    'Color from r/g/b 0–255 and a 0–1 (clamped, rounded).',
    (a, s) => {
      const alpha = a.length > 3 ? num(a, 3, s) : 1;
      return formatColor({
        r: num(a, 0, s),
        g: num(a, 1, s),
        b: num(a, 2, s),
        a: Math.min(Math.max(alpha, 0), 1) * 255,
      });
    },
  ),
  def(
    'mix',
    'c1: color, c2: color, t: number',
    COLOR,
    'Mixes two colors in OKLab (t clamped to 0–1; alpha linear).',
    (a, s) => mixColors(color(a, 0, s), color(a, 1, s), num(a, 2, s)),
  ),
  def('withAlpha', 'c: color, a: number', COLOR, 'The color with alpha a (0–1).', (a, s) =>
    colorWithAlpha(color(a, 0, s), num(a, 1, s)),
  ),
  def(
    'lighten',
    'c: color, amount: number',
    COLOR,
    'Adds `amount` (0–1) to OKLab lightness.',
    (a, s) => shiftLightness(color(a, 0, s), num(a, 1, s)),
  ),
  def(
    'darken',
    'c: color, amount: number',
    COLOR,
    'Subtracts `amount` (0–1) from OKLab lightness.',
    (a, s) => shiftLightness(color(a, 0, s), -num(a, 1, s)),
  ),

  // ---------------------------------------------------------------- lists and objects
  def('count', 'list: list', NUMBER, 'Number of elements.', (a, s) => list(a, 0, s).length),
  def(
    'at',
    'list: list, i: integer',
    elementType,
    'Element i; negative i counts from the end; null when out of range.',
    (a, s) => {
      const l = list(a, 0, s);
      const i = int(a, 1, s, -Infinity, Infinity, EXPR_ERROR_CODES.index);
      return element(l, i < 0 ? l.length + i : i);
    },
  ),
  def('first', 'list: list', elementType, 'First element, or null.', (a, s) =>
    element(list(a, 0, s), 0),
  ),
  def('last', 'list: list', elementType, 'Last element, or null.', (a, s) => {
    const l = list(a, 0, s);
    return element(l, l.length - 1);
  }),
  def(
    'slice',
    'list: list, start: integer, end?: integer',
    sameAsFirst,
    'Elements from start up to end (exclusive); negative indices count from the end.',
    (a, s) => {
      const l = list(a, 0, s);
      const start = int(a, 1, s, -Infinity, Infinity, EXPR_ERROR_CODES.index);
      const end =
        a.length > 2 ? int(a, 2, s, -Infinity, Infinity, EXPR_ERROR_CODES.index) : l.length;
      return l.slice(start, end);
    },
  ),
  def(
    'indexOf',
    'list: list, value: any',
    NUMBER,
    'Index of the first equal element, or -1 (primitives only).',
    (a, s) => {
      const l = list(a, 0, s);
      const v = a[1] ?? null;
      if (isComposite(v)) return s.typeError(1, 'a number, string, boolean or null', v);
      for (let i = 0; i < l.length; i++) if (element(l, i) === v) return i;
      return -1;
    },
  ),
  def('sum', 'list: numberList', NUMBER, 'Sum of the numbers (0 for an empty list).', (a, s) => {
    const l = numberList(a, 0, s);
    let total = 0;
    for (let i = 0; i < l.length; i++) total += l[i] as number;
    return total;
  }),
  def(
    'avg',
    'list: numberList',
    NUMBER,
    'Mean of the numbers; an empty list is an error.',
    (a, s) => {
      const l = numberList(a, 0, s);
      if (l.length === 0) return s.fail(EXPR_ERROR_CODES.argument, 'the list is empty', 0);
      let total = 0;
      for (let i = 0; i < l.length; i++) total += l[i] as number;
      return total / l.length;
    },
  ),
  def(
    'get',
    'obj: container, key: any, default?: any',
    ANY,
    'obj[key], or `default` when it is missing or null.',
    (a, s) => {
      const container = a[0] ?? null;
      const key = a[1] ?? null;
      const fallback = a.length > 2 ? (a[2] ?? null) : null;
      let v: Value = null;
      if (isObject(container)) {
        if (typeof key !== 'string') return s.typeError(1, 'a string', key);
        v = ownValue(container, key);
      } else if (isList(container)) {
        if (typeof key !== 'number') return s.typeError(1, 'a number', key);
        if (!Number.isInteger(key))
          return s.fail(
            EXPR_ERROR_CODES.index,
            `index must be an integer, got ${numberToString(key)}`,
            1,
          );
        v = element(container, key);
      } else if (container !== null) {
        return s.typeError(0, 'an object, a list or null', container);
      }
      return v === null ? fallback : v;
    },
  ),
  def(
    'has',
    'obj: container, key: any',
    BOOLEAN,
    'True if the object has the key (or the list has the index).',
    (a, s) => {
      const container = a[0] ?? null;
      const key = a[1] ?? null;
      if (container === null) return false;
      if (isObject(container)) {
        if (typeof key !== 'string') return s.typeError(1, 'a string', key);
        return Object.hasOwn(container, key);
      }
      if (isList(container)) {
        if (typeof key !== 'number') return s.typeError(1, 'a number', key);
        return Number.isInteger(key) && key >= 0 && key < container.length;
      }
      return s.typeError(0, 'an object, a list or null', container);
    },
  ),
  def(
    'range',
    `n: integer[0..${MAX_RANGE}]`,
    NUMBER_LIST,
    `[0, 1, …, n−1]; n ≤ ${MAX_RANGE}.`,
    (a, s) => {
      const n = int(a, 0, s, 0, MAX_RANGE);
      const out: number[] = new Array<number>(n);
      for (let i = 0; i < n; i++) out[i] = i;
      return out;
    },
  ),

  // ---------------------------------------------------------------- misc
  def(
    'coalesce',
    'a: any, ...values?: any',
    (args) => {
      let t: ExprType | null = null;
      for (const arg of args) {
        if (arg.kind === 'null') continue;
        t = t === null ? arg : joinTypes(t, arg);
      }
      return t ?? { kind: 'null' };
    },
    'First non-null argument (later arguments are not evaluated).',
    (a) => {
      for (let i = 0; i < a.length; i++) {
        const v = a[i] ?? null;
        if (v !== null) return v;
      }
      return null;
    },
    { lazy: true },
  ),
  def(
    'typeOf',
    'x: any',
    TYPE_NAMES,
    '"number", "string", "boolean", "null", "list" or "object".',
    (a) => typeOf(a[0] ?? null),
  ),
];

/** Built-in functions by name. */
export const BUILTINS: ReadonlyMap<string, BuiltinDef> = new Map(
  BUILTIN_LIST.map((d) => [d.name, d]),
);

/** Signatures of every built-in function (06 § 6.5), sorted by name, for autocomplete. */
export const FUNCTION_SIGNATURES: readonly FunctionSignature[] = BUILTIN_LIST.map((d) => ({
  name: d.name,
  params: d.params,
  minArgs: d.minArgs,
  maxArgs: d.maxArgs,
  returns: d.returns,
  label: d.label,
  doc: d.doc,
})).sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

/** Functions specified as P2 (06 § 6.5), reported with a clearer message. */
export const FUTURE_FUNCTIONS: ReadonlySet<string> = new Set(['map', 'filter', 'sortBy']);
