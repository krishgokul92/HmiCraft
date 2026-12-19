/**
 * Static checking for the editor (06 § 6.8). Infers a type for every node from the root types,
 * the built-in signatures and the operators' rules, and reports what is certain to fail:
 * unknown names and functions, wrong arity, impossible operand/argument types, arguments outside
 * a function's domain, and a result that cannot be assigned to the expected type. Anything typed
 * `any` is accepted (checked at runtime).
 *
 * Literals are tracked as known values: calls and arithmetic whose operands are all known are
 * folded (built-ins run on the literal values exactly as at runtime), so `avg([])`,
 * `range(20000)` or `1 / (2 - 2)` are reported where they are written.
 */
import type { CheckEnv, Diagnostic, EvalEnv, ExprType, Value } from './api';
import type { ExprNode, StringLiteral } from './ast';
import { BUILTINS, CallSite, FUTURE_FUNCTIONS, type BuiltinDef, type ParamType } from './builtins';
import { parseColor } from './color';
import { EXPR_ERROR_CODES, Failure, type ExprErrorCode } from './errors';
import { parse } from './parser';
import {
  ANY,
  BOOLEAN,
  COLOR,
  NULL,
  NUMBER,
  STRING,
  compatible,
  isStringLike,
  joinTypes,
  listOf,
  stringValues,
  typeToString,
} from './types';
import { isList, valueToString } from './values';

/** An inferred type, plus the value when the node is a literal (or folds to one). */
interface Inferred {
  readonly type: ExprType;
  readonly known: boolean;
  readonly value: Value;
}

const unknown = (type: ExprType): Inferred => ({ type, known: false, value: null });
const literal = (type: ExprType, value: Value): Inferred => ({ type, known: true, value });

/** Environment for folding built-in calls: only pure functions are folded, so it is never read. */
const FOLD_ENV: EvalEnv = {
  root: () => undefined,
  translate: () => '',
  locale: 'en-US',
  random: () => 0,
};

/** Statically checks `source` (06 § 6.8). Diagnostics are sorted by position. */
export function checkSource(source: string, env: CheckEnv): Diagnostic[] {
  const parsed = parse(source);
  if (!parsed.ok) return [{ ...parsed.error, severity: 'error' }];
  const checker = new Checker(env);
  const result = checker.infer(parsed.ast);
  if (env.expected !== undefined) checker.checkResult(result, env.expected, parsed.ast);
  return checker.diagnostics.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The static type of a parsed expression in `env`, without diagnostics (for autocomplete). */
export function inferType(ast: ExprNode, env: CheckEnv): ExprType {
  return new Checker(env).infer(ast).type;
}

function isColorLiteral(i: Inferred): boolean {
  return i.known && typeof i.value === 'string' && parseColor(i.value) !== null;
}

/** The static type of a known value. */
function typeOfValue(v: Value): ExprType {
  if (v === null) return NULL;
  switch (typeof v) {
    case 'number':
      return NUMBER;
    case 'boolean':
      return BOOLEAN;
    case 'string':
      return parseColor(v) !== null ? COLOR : STRING;
    default:
      break;
  }
  if (isList(v)) {
    let of: ExprType | null = null;
    for (const e of v) of = of === null ? typeOfValue(e) : joinTypes(of, typeOfValue(e));
    return listOf(of ?? ANY);
  }
  const fields: Record<string, ExprType> = {};
  for (const key of Object.keys(v)) setField(fields, key, typeOfValue(v[key] ?? null));
  return { kind: 'object', fields };
}

/** Sets an own property, even `__proto__`. */
function setField<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** `'a', 'b', 'c'` (at most 8, then `…`). */
function listValues(values: readonly string[]): string {
  const shown = values.slice(0, 8).map((v) => `'${v}'`);
  if (values.length > 8) shown.push('…');
  return shown.join(', ');
}

/** Can an argument of type `t` be passed where `param` is expected? */
function accepts(param: ParamType, arg: Inferred): boolean {
  const t = arg.type;
  if (param === 'any' || t.kind === 'any') return true;
  switch (param) {
    case 'number':
    case 'integer':
      return t.kind === 'number';
    case 'boolean':
      return t.kind === 'boolean';
    case 'string':
      return isStringLike(t);
    case 'color':
      return t.kind === 'color' || (t.kind === 'string' && (!arg.known || isColorLiteral(arg)));
    case 'list':
      return t.kind === 'list';
    case 'numberList':
      return t.kind === 'list' && compatible(t.of, NUMBER);
    case 'object':
      return t.kind === 'object';
    case 'numberOrList':
      return t.kind === 'number' || (t.kind === 'list' && compatible(t.of, NUMBER));
    case 'stringOrList':
      return isStringLike(t) || t.kind === 'list';
    case 'container':
      return t.kind === 'object' || t.kind === 'list' || t.kind === 'null';
  }
}

const PARAM_NAMES: Record<ParamType, string> = {
  any: 'any value',
  number: 'a number',
  integer: 'an integer',
  boolean: 'a boolean',
  string: 'a string',
  color: 'a color',
  list: 'a list',
  numberList: 'a list of numbers',
  object: 'an object',
  numberOrList: 'a number or a list of numbers',
  stringOrList: 'a string or a list',
  container: 'an object, a list or null',
};

/**
 * String literals that can become the result: the expression itself, the branches of `?:`, the
 * operands of `??` and the arguments of `coalesce()`, recursively.
 */
function resultLiterals(node: ExprNode, out: StringLiteral[]): StringLiteral[] {
  switch (node.type) {
    case 'StringLiteral':
      out.push(node);
      break;
    case 'Conditional':
      resultLiterals(node.consequent, out);
      resultLiterals(node.alternate, out);
      break;
    case 'Binary':
      if (node.operator === '??') {
        resultLiterals(node.left, out);
        resultLiterals(node.right, out);
      }
      break;
    case 'Call':
      if (node.callee === 'coalesce') for (const arg of node.args) resultLiterals(arg, out);
      break;
    default:
      break;
  }
  return out;
}

class Checker {
  readonly diagnostics: Diagnostic[] = [];

  constructor(private readonly env: CheckEnv) {}

  private report(
    code: ExprErrorCode,
    message: string,
    start: number,
    end: number,
    severity: 'error' | 'warning' = 'error',
  ): void {
    this.diagnostics.push({ code, message, start, end, severity });
  }

  checkResult(result: Inferred, expected: ExprType, node: ExprNode): void {
    const values = stringValues(expected);
    if (!assignable(result, expected)) {
      const what =
        result.known && (expected.kind === 'color' || values !== null)
          ? `'${valueToString(result.value)}'`
          : typeToString(result.type);
      this.report(
        EXPR_ERROR_CODES.assign,
        values !== null
          ? `The result (${what}) can't be assigned to this prop: expected one of ${listValues(values)}`
          : `The result (${what}) can't be assigned to a ${typeToString(expected)} prop`,
        node.start,
        node.end,
      );
      return;
    }
    // A string literal in a branch that can never be assigned (06 § 6.6): a color prop given
    // 'red', or an enum prop given a value it does not have.
    if (expected.kind !== 'color' && values === null) return;
    for (const lit of resultLiterals(node, [])) {
      if (lit === node) continue;
      if (expected.kind === 'color' && parseColor(lit.value) === null) {
        this.report(
          EXPR_ERROR_CODES.assign,
          `This result ('${lit.value}') can't be assigned to a color prop`,
          lit.start,
          lit.end,
        );
      } else if (values !== null && !values.includes(lit.value)) {
        this.report(
          EXPR_ERROR_CODES.assign,
          `This result ('${lit.value}') can't be assigned to this prop: expected one of ${listValues(values)}`,
          lit.start,
          lit.end,
        );
      }
    }
  }

  infer(node: ExprNode): Inferred {
    switch (node.type) {
      case 'NumberLiteral':
        return literal(NUMBER, node.value);
      case 'StringLiteral':
        return literal(parseColor(node.value) !== null ? COLOR : STRING, node.value);
      case 'BooleanLiteral':
        return literal(BOOLEAN, node.value);
      case 'NullLiteral':
        return literal(NULL, null);
      case 'Identifier':
        return this.identifier(node.name, node.start, node.end);
      case 'Member':
        return unknown(
          this.member(this.infer(node.object).type, node.property, node.propertyStart, node.end),
        );
      case 'Index':
        return this.index(node);
      case 'Call':
        return this.call(node);
      case 'Unary': {
        const operand = this.infer(node.operand);
        if (node.operator === '!') return unknown(BOOLEAN);
        if (operand.type.kind !== 'number' && operand.type.kind !== 'any') {
          this.report(
            EXPR_ERROR_CODES.type,
            `Cannot negate ${typeToString(operand.type)}`,
            node.start,
            node.end,
          );
        }
        if (operand.known && typeof operand.value === 'number')
          return literal(NUMBER, -operand.value);
        return unknown(NUMBER);
      }
      case 'Binary':
        return this.binary(node);
      case 'Conditional': {
        this.infer(node.test);
        const c = this.infer(node.consequent);
        const a = this.infer(node.alternate);
        return unknown(joinTypes(c.type, a.type));
      }
      case 'List': {
        let of: ExprType | null = null;
        let known = true;
        const values: Value[] = [];
        for (const item of node.items) {
          const i = this.infer(item);
          of = of === null ? i.type : joinTypes(of, i.type);
          known &&= i.known;
          values.push(i.value);
        }
        const type = listOf(of ?? ANY);
        return known ? literal(type, values) : unknown(type);
      }
      case 'Object': {
        const fields: Record<string, ExprType> = {};
        const values: Record<string, Value> = {};
        let known = true;
        for (const entry of node.entries) {
          const i = this.infer(entry.value);
          known &&= i.known;
          // A literal `__proto__` key stays data (as at runtime, values.ts setOwn).
          setField(fields, entry.key, i.type);
          setField(values, entry.key, i.value);
        }
        const type: ExprType = { kind: 'object', fields };
        return known ? literal(type, values) : unknown(type);
      }
    }
  }

  private identifier(name: string, start: number, end: number): Inferred {
    if (name === 'PI') return literal(NUMBER, Math.PI);
    if (Object.hasOwn(this.env.roots, name)) return unknown(this.env.roots[name] ?? ANY);
    const hint = BUILTINS.has(name)
      ? ` (did you mean ${name}(…)?)`
      : suggestion(name, Object.keys(this.env.roots));
    this.report(EXPR_ERROR_CODES.unknownName, `Unknown name '${name}'${hint}`, start, end);
    return unknown(ANY);
  }

  private member(object: ExprType, key: string, start: number, end: number): ExprType {
    switch (object.kind) {
      case 'any':
        return ANY;
      case 'null':
        return NULL;
      case 'object': {
        if (object.fields === null) return ANY;
        if (Object.hasOwn(object.fields, key)) return object.fields[key] ?? ANY;
        this.report(
          EXPR_ERROR_CODES.unknownField,
          `Unknown field '${key}' (reads null)${suggestion(key, Object.keys(object.fields))}`,
          start,
          end,
          'warning',
        );
        return ANY;
      }
      default:
        this.report(
          EXPR_ERROR_CODES.type,
          `Cannot read '${key}' of ${typeToString(object)}`,
          start,
          end,
        );
        return ANY;
    }
  }

  private index(node: Extract<ExprNode, { type: 'Index' }>): Inferred {
    const object = this.infer(node.object).type;
    const index = this.infer(node.index);
    const { start, end } = node.index;
    switch (object.kind) {
      case 'any':
        return unknown(ANY);
      case 'null':
        return unknown(NULL);
      case 'list':
        if (index.type.kind !== 'number' && index.type.kind !== 'any') {
          this.report(
            EXPR_ERROR_CODES.type,
            `A list index must be a number, got ${typeToString(index.type)}`,
            start,
            end,
          );
        } else if (
          index.known &&
          typeof index.value === 'number' &&
          !Number.isInteger(index.value)
        ) {
          this.report(EXPR_ERROR_CODES.index, 'A list index must be an integer', start, end);
        }
        return unknown(object.of);
      case 'object':
        if (!isStringLike(index.type) && index.type.kind !== 'any') {
          this.report(
            EXPR_ERROR_CODES.type,
            `An object key must be a string, got ${typeToString(index.type)}`,
            start,
            end,
          );
          return unknown(ANY);
        }
        if (index.known && typeof index.value === 'string') {
          return unknown(this.member(object, index.value, start, end));
        }
        return unknown(ANY);
      default:
        this.report(
          EXPR_ERROR_CODES.type,
          `Cannot index ${typeToString(object)}`,
          node.start,
          node.end,
        );
        return unknown(ANY);
    }
  }

  private call(node: Extract<ExprNode, { type: 'Call' }>): Inferred {
    const args = node.args.map((a) => this.infer(a));
    const def = BUILTINS.get(node.callee);
    if (def === undefined) {
      const hint = FUTURE_FUNCTIONS.has(node.callee)
        ? ' (planned for a later version)'
        : suggestion(node.callee, [...BUILTINS.keys()], '(…)');
      this.report(
        EXPR_ERROR_CODES.unknownFunction,
        `Unknown function '${node.callee}'${hint}`,
        node.start,
        node.calleeEnd,
      );
      return unknown(ANY);
    }
    if (args.length < def.minArgs || args.length > def.maxArgs) {
      this.report(
        EXPR_ERROR_CODES.arity,
        `Wrong number of arguments: ${def.label}`,
        node.start,
        node.end,
      );
      return unknown(def.result(args.map((a) => a.type)));
    }
    const before = this.diagnostics.length;
    const rest = def.params.find((p) => p.rest);
    args.forEach((arg, i) => {
      const param = def.params[i] ?? rest;
      if (param === undefined) return;
      const argNode = node.args[i];
      const start = argNode?.start ?? node.start;
      const end = argNode?.end ?? node.end;
      if (!accepts(param.type, arg)) {
        const got =
          arg.known && param.type === 'color' ? `'${String(arg.value)}'` : typeToString(arg.type);
        this.report(
          EXPR_ERROR_CODES.type,
          `${def.name}(): '${param.name}' must be ${PARAM_NAMES[param.type]}, got ${got}`,
          start,
          end,
        );
      } else if (param.type === 'integer' && arg.known && typeof arg.value === 'number') {
        if (!Number.isInteger(arg.value)) {
          this.report(
            EXPR_ERROR_CODES.argument,
            `${def.name}(): '${param.name}' must be an integer`,
            start,
            end,
          );
        } else if (
          param.min !== undefined &&
          param.max !== undefined &&
          (arg.value < param.min || arg.value > param.max)
        ) {
          this.report(
            EXPR_ERROR_CODES.argument,
            `${def.name}(): '${param.name}' must be between ${param.min} and ${param.max}`,
            start,
            end,
          );
        }
      }
    });
    if (def.name === 'mapRange') {
      const inMin = args[1];
      const inMax = args[2];
      if (inMin?.known === true && inMax?.known === true && inMin.value === inMax.value) {
        this.report(
          EXPR_ERROR_CODES.argument,
          'mapRange(): inMin and inMax are equal',
          node.start,
          node.end,
        );
      }
    }
    if (def.name === 't') this.translationKey(node.args[0], args[0]);
    const result = def.result(args.map((a) => a.type));
    if (
      this.diagnostics.length === before &&
      !def.lazy &&
      !def.usesLocale &&
      !def.usesRandom &&
      args.every((a) => a.known)
    ) {
      return this.fold(def, node, args, result);
    }
    return unknown(result);
  }

  /** Runs a pure built-in on known arguments: its result, or its error where it would occur. */
  private fold(
    def: BuiltinDef,
    node: Extract<ExprNode, { type: 'Call' }>,
    args: readonly Inferred[],
    result: ExprType,
  ): Inferred {
    const site = new CallSite(
      def.name,
      node.start,
      node.end,
      node.args.map((a) => a.start),
      node.args.map((a) => a.end),
    );
    try {
      const value = def.impl(
        args.map((a) => a.value),
        site,
        FOLD_ENV,
      );
      const type = typeOfValue(value);
      // Keep the declared values of a string result (typeOf()).
      return literal(type.kind === 'string' && result.kind === 'string' ? result : type, value);
    } catch (caught) {
      if (caught instanceof Failure) {
        this.report(caught.code, caught.message, caught.start, caught.end);
      }
      return unknown(result);
    }
  }

  /** `t('key')` with a key the string tables lack (when the env lists them). */
  private translationKey(node: ExprNode | undefined, arg: Inferred | undefined): void {
    const strings = this.env.strings;
    if (strings === undefined || node === undefined || arg === undefined) return;
    if (!arg.known || typeof arg.value !== 'string' || Object.hasOwn(strings, arg.value)) return;
    this.report(
      EXPR_ERROR_CODES.unknownKey,
      `Unknown string key '${arg.value}'${suggestion(arg.value, Object.keys(strings))}`,
      node.start,
      node.end,
      'warning',
    );
  }

  /** Warns when `typed` has known values and `other` is a string literal outside them. */
  private comparedValue(typed: Inferred, other: Inferred, otherNode: ExprNode): void {
    const values = stringValues(typed.type);
    if (values === null || !other.known || typeof other.value !== 'string') return;
    if (values.includes(other.value)) return;
    this.report(
      EXPR_ERROR_CODES.unknownValue,
      `Unknown value '${other.value}': expected one of ${listValues(values)}`,
      otherNode.start,
      otherNode.end,
      'warning',
    );
  }

  private binary(node: Extract<ExprNode, { type: 'Binary' }>): Inferred {
    const left = this.infer(node.left);
    const right = this.infer(node.right);
    const a = left.type;
    const b = right.type;
    const op = node.operator;
    const fail = (): void => {
      const message =
        a.kind === 'null' || b.kind === 'null'
          ? `Cannot apply '${op}' to null (use ?? or coalesce() for a default)`
          : `Cannot apply '${op}' to ${typeToString(a)} and ${typeToString(b)}`;
      this.report(EXPR_ERROR_CODES.type, message, node.start, node.end);
    };
    const anyOf = a.kind === 'any' || b.kind === 'any';
    switch (op) {
      case '??':
        return unknown(a.kind === 'null' ? b : joinTypes(a, b));
      case '||':
      case '&&':
        return unknown(BOOLEAN);
      case '==':
      case '!=':
        if (a.kind === 'list' || a.kind === 'object' || b.kind === 'list' || b.kind === 'object') {
          this.report(
            EXPR_ERROR_CODES.type,
            `Cannot compare ${typeToString(a)} with ${typeToString(b)} using '${op}' (only primitives)`,
            node.start,
            node.end,
          );
        } else {
          this.comparedValue(left, right, node.right);
          this.comparedValue(right, left, node.left);
        }
        return unknown(BOOLEAN);
      case '<':
      case '<=':
      case '>':
      case '>=': {
        const ok =
          (a.kind === 'any' && (b.kind === 'number' || isStringLike(b) || b.kind === 'any')) ||
          (b.kind === 'any' && (a.kind === 'number' || isStringLike(a))) ||
          (a.kind === 'number' && b.kind === 'number') ||
          (isStringLike(a) && isStringLike(b));
        if (!ok) fail();
        return unknown(BOOLEAN);
      }
      case '+':
        if (isStringLike(a) || isStringLike(b)) {
          if (left.known && right.known) {
            const text = valueToString(left.value) + valueToString(right.value);
            return literal(parseColor(text) !== null ? COLOR : STRING, text);
          }
          return unknown(STRING);
        }
        if (a.kind === 'number' && b.kind === 'number') {
          if (typeof left.value === 'number' && typeof right.value === 'number') {
            if (left.known && right.known) return literal(NUMBER, left.value + right.value);
          }
          return unknown(NUMBER);
        }
        if (anyOf) {
          const other = a.kind === 'any' ? b : a;
          if (other.kind === 'any' || other.kind === 'number') return unknown(ANY);
          // any + list/boolean/null is only valid if the `any` side is a string.
          return unknown(STRING);
        }
        fail();
        return unknown(ANY);
      default: {
        const numeric = (t: ExprType): boolean => t.kind === 'number' || t.kind === 'any';
        const ok = numeric(a) && numeric(b);
        if (!ok) fail();
        if ((op === '/' || op === '%') && right.known && right.value === 0) {
          this.report(
            EXPR_ERROR_CODES.divideByZero,
            op === '/' ? 'Division by zero' : 'Remainder by zero',
            node.right.start,
            node.right.end,
          );
          return unknown(NUMBER);
        }
        if (
          ok &&
          left.known &&
          right.known &&
          typeof left.value === 'number' &&
          typeof right.value === 'number'
        ) {
          const x = left.value;
          const y = right.value;
          const v = op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x % y;
          return literal(NUMBER, v);
        }
        return unknown(NUMBER);
      }
    }
  }
}

/** Can a result of this type be assigned to a prop of type `expected` (06 § 6.6)? */
function assignable(result: Inferred, expected: ExprType): boolean {
  const t = result.type;
  if (expected.kind === 'any' || t.kind === 'any') return true;
  switch (expected.kind) {
    case 'boolean':
      return true;
    case 'string': {
      // string/text take anything through str(); an enum (values) needs one of its strings.
      if (expected.values === undefined) return true;
      if (!isStringLike(t)) return false;
      if (result.known && typeof result.value === 'string') {
        return expected.values.includes(result.value);
      }
      const possible = stringValues(t);
      return possible === null || possible.some((v) => expected.values?.includes(v) === true);
    }
    case 'color':
      if (t.kind === 'color') return true;
      return t.kind === 'string' && (!result.known || isColorLiteral(result));
    case 'list':
      return t.kind === 'list' && compatible(t.of, expected.of);
    case 'object':
      return t.kind === 'object';
    default:
      return t.kind === expected.kind;
  }
}

// ------------------------------------------------------------------ suggestions

/** Edit distance with adjacent transpositions (optimal string alignment), case-insensitive. */
function distance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const rows: number[][] = [];
  for (let i = 0; i <= s.length; i++) {
    const row: number[] = [i];
    for (let j = 1; j <= t.length; j++) {
      if (i === 0) {
        row.push(j);
        continue;
      }
      const prev = rows[i - 1] as number[];
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let d = Math.min((prev[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        d = Math.min(d, (rows[i - 2]?.[j - 2] ?? 0) + 1);
      }
      row.push(d);
    }
    rows.push(row);
  }
  return rows[s.length]?.[t.length] ?? Math.max(s.length, t.length);
}

/** ` (did you mean 'speed'?)` for the closest candidate within a small edit distance, else ''. */
export function suggestion(name: string, candidates: readonly string[], suffix = ''): string {
  const limit = Math.max(1, Math.floor(name.length / 3));
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const c of candidates) {
    if (c === name || Math.abs(c.length - name.length) > limit) continue;
    const d = distance(name, c);
    if (d <= limit && d < bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  if (best === null) return '';
  return suffix === '' ? ` (did you mean '${best}'?)` : ` (did you mean ${best}${suffix}?)`;
}
