/**
 * Compiles an AST into a tree of closures (06 § 6.7) and evaluates it. Evaluation never throws:
 * failures are internal `Failure`s converted at the boundary. Number-only expressions allocate
 * nothing per evaluation: closures take the environment as their only argument, call sites reuse
 * argument buffers, and dependency paths of static member chains are precomputed strings.
 */
import type { CompiledExpr, EvalEnv, EvalResult, ExprError, Value } from './api';
import type { BinaryExpression, ExprNode } from './ast';
import { BUILTINS, CallSite, FUTURE_FUNCTIONS, type BuiltinDef } from './builtins';
import { EXPR_ERROR_CODES, Failure, toExprError } from './errors';
import { evalState } from './state';
import {
  describeValue,
  isComposite,
  isList,
  isObject,
  isPrototypeKey,
  isTruthy,
  numberToString,
  ownValue,
  setOwn,
  typeOf,
  valueToString,
  type Obj,
} from './values';

type Fn = (env: EvalEnv) => Value;

interface Compiled {
  readonly fn: Fn;
  /** Reads a root name or the locale: the result can change between evaluations. */
  readonly readsEnv: boolean;
  /** Calls `random()`. */
  readonly random: boolean;
  /** A literal or a folded constant. */
  readonly literal: boolean;
}

/** A compiled expression. Opaque outside this package. */
export class CompiledExpression implements CompiledExpr {
  constructor(
    readonly source: string,
    readonly constant: boolean,
    /** @internal */
    readonly fn: Fn,
    /** @internal */
    readonly ast: ExprNode,
  ) {}
}

/** A valid path segment for dependency reporting (02 § 2.13 data paths). */
const SEGMENT_RE = /^[A-Za-z0-9_]+$/;

const PATH_STOP = '';

/** The environment used to fold constants: never consulted, because folded nodes read nothing. */
const FOLD_ENV: EvalEnv = {
  root: () => undefined,
  translate: () => '',
  locale: 'en-US',
  random: () => 0,
};

/** Throws when a function is unknown or called with the wrong number of arguments. */
export function checkCall(node: Extract<ExprNode, { type: 'Call' }>): BuiltinDef {
  const def = BUILTINS.get(node.callee);
  if (def === undefined) {
    const hint = FUTURE_FUNCTIONS.has(node.callee) ? ' (planned for a later version)' : '';
    throw new Failure(
      EXPR_ERROR_CODES.unknownFunction,
      `Unknown function '${node.callee}'${hint}`,
      node.start,
      node.calleeEnd,
    );
  }
  const n = node.args.length;
  if (n < def.minArgs || n > def.maxArgs) {
    const expected =
      def.maxArgs === Infinity
        ? `at least ${def.minArgs}`
        : def.minArgs === def.maxArgs
          ? String(def.minArgs)
          : `${def.minArgs} to ${def.maxArgs}`;
    throw new Failure(
      EXPR_ERROR_CODES.arity,
      `${def.name}() takes ${expected} argument${def.maxArgs === 1 || (def.maxArgs === Infinity && def.minArgs === 1) ? '' : 's'}, got ${n}`,
      node.start,
      node.end,
    );
  }
  return def;
}

/** Compiles a parsed expression. Throws `Failure` for unknown functions and wrong arity. */
export function compileAst(source: string, ast: ExprNode): CompiledExpression {
  const c = compileNode(ast);
  return new CompiledExpression(source, !c.readsEnv, c.fn, ast);
}

function constant(value: Value): Compiled {
  return { fn: () => value, readsEnv: false, random: false, literal: true };
}

/** Folds a node that reads nothing into a constant, unless evaluating it fails. */
function finish(fn: Fn, readsEnv: boolean, random: boolean): Compiled {
  if (!readsEnv && !random) {
    try {
      return constant(fn(FOLD_ENV));
    } catch {
      // Keep the closure: the error is reported at evaluation time.
    }
  }
  return { fn, readsEnv, random, literal: false };
}

function compileNode(node: ExprNode): Compiled {
  switch (node.type) {
    case 'NumberLiteral':
    case 'StringLiteral':
    case 'BooleanLiteral':
      return constant(node.value);
    case 'NullLiteral':
      return constant(null);
    case 'List':
      return compileList(node);
    case 'Object':
      return compileObject(node);
    case 'Identifier':
    case 'Member':
    case 'Index':
      return compileAccess(node);
    case 'Call':
      return compileCall(node);
    case 'Unary':
      return compileUnary(node);
    case 'Binary':
      return compileBinary(node);
    case 'Conditional': {
      const t = compileNode(node.test);
      const c = compileNode(node.consequent);
      const a = compileNode(node.alternate);
      const tf = t.fn;
      const cf = c.fn;
      const af = a.fn;
      return finish(
        (env) => (isTruthy(tf(env)) ? cf(env) : af(env)),
        t.readsEnv || c.readsEnv || a.readsEnv,
        t.random || c.random || a.random,
      );
    }
  }
}

function compileList(node: Extract<ExprNode, { type: 'List' }>): Compiled {
  const items = node.items.map(compileNode);
  const fns = items.map((c) => c.fn);
  const n = fns.length;
  return finish(
    (env) => {
      const out: Value[] = new Array<Value>(n);
      for (let i = 0; i < n; i++) out[i] = (fns[i] as Fn)(env);
      return out;
    },
    items.some((c) => c.readsEnv),
    items.some((c) => c.random),
  );
}

function compileObject(node: Extract<ExprNode, { type: 'Object' }>): Compiled {
  const values = node.entries.map((e) => compileNode(e.value));
  const keys = node.entries.map((e) => e.key);
  const fns = values.map((c) => c.fn);
  const n = fns.length;
  return finish(
    (env) => {
      const out: Record<string, Value> = {};
      for (let i = 0; i < n; i++) setOwn(out, keys[i] as string, (fns[i] as Fn)(env));
      return out;
    },
    values.some((c) => c.readsEnv),
    values.some((c) => c.random),
  );
}

// ------------------------------------------------------------------ member access

function memberError(v: Value, key: string, start: number, end: number): Failure {
  return new Failure(
    EXPR_ERROR_CODES.type,
    `Cannot read '${key}' of ${describeValue(v)}`,
    start,
    end,
  );
}

/** `v.key` (06 § 6.3): own key of an object, null on null; anything else is an error. */
function readMember(v: Value, key: string, safeKey: boolean, start: number, end: number): Value {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object' || isList(v)) throw memberError(v, key, start, end);
  if (safeKey) {
    const r = (v as Obj)[key];
    return r === undefined ? null : r;
  }
  return ownValue(v as Obj, key);
}

/** `v[k]` (06 § 6.3): list + integer, object + string; null on null. */
function readIndex(
  v: Value,
  k: Value,
  start: number,
  end: number,
  kStart: number,
  kEnd: number,
): Value {
  if (v === null || v === undefined) return null;
  if (isList(v)) {
    if (typeof k !== 'number') {
      throw new Failure(
        EXPR_ERROR_CODES.type,
        `A list index must be a number, got ${describeValue(k)}`,
        kStart,
        kEnd,
      );
    }
    if (!Number.isInteger(k)) {
      throw new Failure(
        EXPR_ERROR_CODES.index,
        `A list index must be an integer, got ${numberToString(k)}`,
        kStart,
        kEnd,
      );
    }
    const r = v[k];
    return r === undefined ? null : r;
  }
  if (isObject(v)) {
    if (typeof k !== 'string') {
      throw new Failure(
        EXPR_ERROR_CODES.type,
        `An object key must be a string, got ${describeValue(k)}`,
        kStart,
        kEnd,
      );
    }
    return ownValue(v, k);
  }
  throw new Failure(EXPR_ERROR_CODES.type, `Cannot index ${describeValue(v)}`, start, end);
}

/** Path segment of a runtime index, or PATH_STOP when it cannot appear in a path. */
function segmentOf(k: Value): string {
  if (typeof k === 'number') return Number.isSafeInteger(k) && k >= 0 ? String(k) : PATH_STOP;
  if (typeof k === 'string') return SEGMENT_RE.test(k) ? k : PATH_STOP;
  return PATH_STOP;
}

interface Segment {
  readonly node: Extract<ExprNode, { type: 'Member' | 'Index' }>;
  /** Static key (a `.name`, or a literal index); undefined for computed indices. */
  readonly key: Value | undefined;
  readonly index: Compiled | null;
}

/**
 * Identifiers, member and index chains. A chain that starts at a root name reports one
 * dependency: the root plus the longest run of path segments read (06 § 6.7).
 */
function compileAccess(
  node: Extract<ExprNode, { type: 'Identifier' | 'Member' | 'Index' }>,
): Compiled {
  const segments: Segment[] = [];
  let base: ExprNode = node;
  while (base.type === 'Member' || base.type === 'Index') {
    if (base.type === 'Member') {
      segments.push({ node: base, key: base.property, index: null });
    } else {
      const index = compileNode(base.index);
      segments.push({
        node: base,
        key: index.literal && !index.random ? index.fn(FOLD_ENV) : undefined,
        index: index.literal ? null : index,
      });
    }
    base = base.object;
  }
  segments.reverse();
  if (base.type === 'Identifier' && base.name !== 'PI') {
    return compileRootChain(base.name, base.start, base.end, segments);
  }
  const baseC = base.type === 'Identifier' ? constant(Math.PI) : compileNode(base);
  let current = baseC;
  for (const seg of segments) current = applySegment(current, seg);
  return current;
}

/** One member/index step on a non-root base (no dependency reporting). */
function applySegment(object: Compiled, seg: Segment): Compiled {
  const of = object.fn;
  const { start, end } = seg.node;
  if (seg.node.type === 'Member') {
    const key = seg.node.property;
    const safe = !isPrototypeKey(key);
    const pStart = seg.node.propertyStart;
    return finish(
      (env) => readMember(of(env), key, safe, pStart, end),
      object.readsEnv,
      object.random,
    );
  }
  const { start: kStart, end: kEnd } = seg.node.index;
  if (seg.index === null) {
    const key = seg.key ?? null;
    return finish(
      (env) => readIndex(of(env), key, start, end, kStart, kEnd),
      object.readsEnv,
      object.random,
    );
  }
  const kf = seg.index.fn;
  return finish(
    (env) => {
      const v = of(env);
      if (v === null) return null;
      return readIndex(v, kf(env), start, end, kStart, kEnd);
    },
    object.readsEnv || seg.index.readsEnv,
    object.random || seg.index.random,
  );
}

function unknownName(name: string, start: number, end: number): Failure {
  return new Failure(
    EXPR_ERROR_CODES.unknownName,
    `Unknown name '${name}' (not available here)`,
    start,
    end,
  );
}

function compileRootChain(
  name: string,
  start: number,
  end: number,
  segments: readonly Segment[],
): Compiled {
  const dynamic = segments.some((s) => s.index !== null);
  const random = segments.some((s) => s.index?.random === true);
  if (!dynamic) {
    // Fully static chain: the dependency path is known now.
    let path = name;
    let open = true;
    for (const seg of segments) {
      const segment = segmentOf(seg.key ?? null);
      if (segment === PATH_STOP) open = false;
      if (open) path += `.${segment}`;
    }
    const n = segments.length;
    if (n === 0) {
      return {
        fn: (env) => {
          const v = env.root(name);
          if (v === undefined) throw unknownName(name, start, end);
          env.onDependency?.(path);
          return v;
        },
        readsEnv: true,
        random: false,
        literal: false,
      };
    }
    const steps = segments.map(staticStep);
    if (n === 1) {
      const s0 = steps[0] as Step;
      return {
        fn: (env) => {
          const v = env.root(name);
          if (v === undefined) throw unknownName(name, start, end);
          env.onDependency?.(path);
          return s0(v);
        },
        readsEnv: true,
        random: false,
        literal: false,
      };
    }
    if (n === 2) {
      const s0 = steps[0] as Step;
      const s1 = steps[1] as Step;
      return {
        fn: (env) => {
          const v = env.root(name);
          if (v === undefined) throw unknownName(name, start, end);
          env.onDependency?.(path);
          return s1(s0(v));
        },
        readsEnv: true,
        random: false,
        literal: false,
      };
    }
    return {
      fn: (env) => {
        let v = env.root(name);
        if (v === undefined) throw unknownName(name, start, end);
        env.onDependency?.(path);
        for (let i = 0; i < n; i++) {
          if (v === null) return null;
          v = (steps[i] as Step)(v);
        }
        return v;
      },
      readsEnv: true,
      random: false,
      literal: false,
    };
  }
  // Chain with computed indices: build the path while walking.
  return {
    fn: (env) => {
      let v = env.root(name);
      if (v === undefined) throw unknownName(name, start, end);
      let path = name;
      let open = true;
      try {
        for (const seg of segments) {
          if (v === null) break;
          const key = seg.index === null ? (seg.key ?? null) : seg.index.fn(env);
          if (open) {
            const segment = segmentOf(key);
            if (segment === PATH_STOP) open = false;
            else path += `.${segment}`;
          }
          v =
            seg.node.type === 'Member'
              ? readMember(v, seg.node.property, false, seg.node.propertyStart, seg.node.end)
              : readIndex(
                  v,
                  key,
                  seg.node.start,
                  seg.node.end,
                  seg.node.index.start,
                  seg.node.index.end,
                );
        }
      } finally {
        env.onDependency?.(path);
      }
      return v;
    },
    readsEnv: true,
    random,
    literal: false,
  };
}

type Step = (v: Value) => Value;

function staticStep(seg: Segment): Step {
  const node = seg.node;
  if (node.type === 'Member') {
    const key = node.property;
    const safe = !isPrototypeKey(key);
    const { propertyStart, end } = node;
    return (v) => readMember(v, key, safe, propertyStart, end);
  }
  const key = seg.key ?? null;
  const { start, end } = node;
  const { start: kStart, end: kEnd } = node.index;
  return (v) => readIndex(v, key, start, end, kStart, kEnd);
}

// ------------------------------------------------------------------ calls

function compileCall(node: Extract<ExprNode, { type: 'Call' }>): Compiled {
  const def = checkCall(node);
  const args = node.args.map(compileNode);
  const fns = args.map((c) => c.fn);
  const readsEnv = def.usesLocale || args.some((c) => c.readsEnv);
  const random = def.usesRandom || args.some((c) => c.random);
  const argc = fns.length;
  if (def.lazy) {
    return finish(
      (env) => {
        for (let i = 0; i < argc; i++) {
          const v = (fns[i] as Fn)(env);
          if (v !== null) return v;
        }
        return null;
      },
      readsEnv,
      random,
    );
  }
  const site = new CallSite(
    def.name,
    node.start,
    node.end,
    node.args.map((a) => a.start),
    node.args.map((a) => a.end),
  );
  const impl = def.impl;
  const buffer: Value[] = new Array<Value>(argc).fill(null);
  let fn: Fn;
  switch (argc) {
    case 0: {
      fn = (env) => impl(buffer, site, env);
      break;
    }
    case 1: {
      const f0 = fns[0] as Fn;
      fn = (env) => {
        const a0 = f0(env);
        if (evalState.depth > 1) return impl([a0], site, env);
        buffer[0] = a0;
        return impl(buffer, site, env);
      };
      break;
    }
    case 2: {
      const f0 = fns[0] as Fn;
      const f1 = fns[1] as Fn;
      fn = (env) => {
        const a0 = f0(env);
        const a1 = f1(env);
        if (evalState.depth > 1) return impl([a0, a1], site, env);
        buffer[0] = a0;
        buffer[1] = a1;
        return impl(buffer, site, env);
      };
      break;
    }
    case 3: {
      const f0 = fns[0] as Fn;
      const f1 = fns[1] as Fn;
      const f2 = fns[2] as Fn;
      fn = (env) => {
        const a0 = f0(env);
        const a1 = f1(env);
        const a2 = f2(env);
        if (evalState.depth > 1) return impl([a0, a1, a2], site, env);
        buffer[0] = a0;
        buffer[1] = a1;
        buffer[2] = a2;
        return impl(buffer, site, env);
      };
      break;
    }
    default: {
      fn = (env) => {
        const out = evalState.depth > 1 ? new Array<Value>(argc) : buffer;
        for (let i = 0; i < argc; i++) out[i] = (fns[i] as Fn)(env);
        return impl(out, site, env);
      };
    }
  }
  return finish(fn, readsEnv, random);
}

// ------------------------------------------------------------------ operators

function compileUnary(node: Extract<ExprNode, { type: 'Unary' }>): Compiled {
  const operand = compileNode(node.operand);
  const f = operand.fn;
  const { start, end } = node;
  const fn: Fn =
    node.operator === '!'
      ? (env) => !isTruthy(f(env))
      : (env) => {
          const v = f(env);
          if (typeof v !== 'number') {
            throw new Failure(
              EXPR_ERROR_CODES.type,
              `Cannot negate ${describeValue(v)}`,
              start,
              end,
            );
          }
          return -v;
        };
  return finish(fn, operand.readsEnv, operand.random);
}

function operandError(node: BinaryExpression, a: Value, b: Value): Failure {
  const what =
    a === null || b === null
      ? `Cannot apply '${node.operator}' to null (use ?? or coalesce() for a default)`
      : `Cannot apply '${node.operator}' to ${describeValue(a)} and ${describeValue(b)}`;
  return new Failure(EXPR_ERROR_CODES.type, what, node.start, node.end);
}

function compileBinary(node: BinaryExpression): Compiled {
  const left = compileNode(node.left);
  const right = compileNode(node.right);
  const l = left.fn;
  const r = right.fn;
  const rs = node.right.start;
  const re = node.right.end;
  let fn: Fn;
  switch (node.operator) {
    case '??':
      fn = (env) => {
        const a = l(env);
        return a !== null ? a : r(env);
      };
      break;
    case '||':
      fn = (env) => isTruthy(l(env)) || isTruthy(r(env));
      break;
    case '&&':
      fn = (env) => isTruthy(l(env)) && isTruthy(r(env));
      break;
    case '==':
    case '!=': {
      const negate = node.operator === '!=';
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (isComposite(a) || isComposite(b)) {
          throw new Failure(
            EXPR_ERROR_CODES.type,
            `Cannot compare ${typeOf(a)} with ${typeOf(b)} using '${node.operator}' (only primitives)`,
            node.start,
            node.end,
          );
        }
        return (a === b) !== negate;
      };
      break;
    }
    case '<':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a < b;
        if (typeof a === 'string' && typeof b === 'string') return a < b;
        throw operandError(node, a, b);
      };
      break;
    case '<=':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a <= b;
        if (typeof a === 'string' && typeof b === 'string') return a <= b;
        throw operandError(node, a, b);
      };
      break;
    case '>':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a > b;
        if (typeof a === 'string' && typeof b === 'string') return a > b;
        throw operandError(node, a, b);
      };
      break;
    case '>=':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a >= b;
        if (typeof a === 'string' && typeof b === 'string') return a >= b;
        throw operandError(node, a, b);
      };
      break;
    case '+':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a + b;
        if (typeof a === 'string' || typeof b === 'string')
          return valueToString(a) + valueToString(b);
        throw operandError(node, a, b);
      };
      break;
    case '-':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a - b;
        throw operandError(node, a, b);
      };
      break;
    case '*':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') return a * b;
        throw operandError(node, a, b);
      };
      break;
    case '/':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') {
          if (b === 0) throw new Failure(EXPR_ERROR_CODES.divideByZero, 'Division by zero', rs, re);
          return a / b;
        }
        throw operandError(node, a, b);
      };
      break;
    case '%':
      fn = (env) => {
        const a = l(env);
        const b = r(env);
        if (typeof a === 'number' && typeof b === 'number') {
          if (b === 0)
            throw new Failure(EXPR_ERROR_CODES.divideByZero, 'Remainder by zero', rs, re);
          return a % b;
        }
        throw operandError(node, a, b);
      };
      break;
  }
  return finish(fn, left.readsEnv || right.readsEnv, left.random || right.random);
}

// ------------------------------------------------------------------ evaluation

function notCompiled(expr: CompiledExpr): ExprError {
  return {
    code: EXPR_ERROR_CODES.internal,
    message: 'Not a compiled expression: use compile() from @hmicraft/expr',
    start: 0,
    end: typeof expr.source === 'string' ? expr.source.length : 0,
  };
}

/** Mutable result for `evaluateInto`: reuse one per call site to evaluate without allocating. */
export interface EvalOutput {
  ok: boolean;
  /** The value when `ok`; null otherwise. */
  value: Value;
  /** The error when not `ok`; null otherwise. */
  error: ExprError | null;
}

/** Runs a compiled expression. Never throws. */
export function run(expr: CompiledExpr, env: EvalEnv, out: EvalOutput): boolean {
  if (!(expr instanceof CompiledExpression)) {
    out.ok = false;
    out.value = null;
    out.error = notCompiled(expr);
    return false;
  }
  const savedIndex = evalState.randomIndex;
  evalState.randomIndex = 0;
  evalState.depth++;
  try {
    out.value = expr.fn(env);
    out.ok = true;
    out.error = null;
    return true;
  } catch (caught) {
    out.ok = false;
    out.value = null;
    out.error = toExprError(caught, expr.source);
    return false;
  } finally {
    evalState.depth--;
    evalState.randomIndex = savedIndex;
  }
}

/** Runs a compiled expression and returns a fresh result object. Never throws. */
export function runToResult(expr: CompiledExpr, env: EvalEnv): EvalResult {
  if (!(expr instanceof CompiledExpression)) return { ok: false, error: notCompiled(expr) };
  const savedIndex = evalState.randomIndex;
  evalState.randomIndex = 0;
  evalState.depth++;
  try {
    return { ok: true, value: expr.fn(env) };
  } catch (caught) {
    return { ok: false, error: toExprError(caught, expr.source) };
  } finally {
    evalState.depth--;
    evalState.randomIndex = savedIndex;
  }
}
