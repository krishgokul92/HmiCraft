/**
 * @hmicraft/expr: the expression language (06-expressions.md).
 *
 * `compile` parses once into a closure tree; `evaluate` runs it against an `EvalEnv` and never
 * throws; `check` gives the editor static diagnostics; `coerce` assigns a result to a prop type.
 * Headless, pure and deterministic: no DOM, no `eval`, no `Intl`.
 */
import type {
  CheckEnv,
  CompileResult,
  CompiledExpr,
  CompletionEnv,
  CompletionResult,
  Diagnostic,
  EvalEnv,
  EvalResult,
  SignatureHelp,
} from './api';
import { checkSource } from './checker';
import { complete as completeAt, signatureHelp as signatureAt } from './complete';
import { compileAst, run, runToResult, type EvalOutput } from './compiler';
import { toExprError } from './errors';
import { parse } from './parser';

export type * from './api';
export type * from './ast';
export type { Token, TokenKind } from './lexer';
export type { ParseResult } from './parser';
export type { EvalOutput } from './compiler';
export type { FunctionSignature, ParamSpec, ParamType } from './builtins';
export type { CoerceResult, PropTypeSpec } from './coerce';
export type { Rgba } from './color';
export type { ExprErrorCode } from './errors';

export { parse, MAX_EXPRESSION_LENGTH, MAX_NESTING_DEPTH } from './parser';
export { tokenize, KEYWORDS } from './lexer';
export { print } from './printer';
export { coerce, exprTypeOfProp } from './coerce';
export { FUNCTION_SIGNATURES } from './builtins';
export { EXPR_ERROR_CODES } from './errors';
export { isTruthy, typeOf, valueToString } from './values';
export { formatColor, mixColors, normalizeColor, parseColor } from './color';
export { fnv1a32, mulberry32, randomDraw } from './random';
export {
  BUILTIN_EVENTS,
  DEVICE_CLASSES,
  FIXED_ROOT_TYPES,
  eventPayloadType,
  type EventPayloadOptions,
} from './events';
export { LOCALES as FORMAT_LOCALES, resolveLocale, type LocaleData } from './locales';
export {
  PLURAL_CATEGORIES,
  PLURAL_LANGUAGES,
  hasPluralRules,
  pluralCategories,
  pluralCategory,
  type PluralCategory,
} from './plural';
export {
  formatMessage,
  hasPluralForms,
  parseMessage,
  type MessagePart,
  type MessageParse,
} from './message';

/** Scope roots of 06 § 6.4 (besides the built-in constant `PI`), for autocomplete. */
export const ROOT_NAMES: readonly string[] = [
  'data',
  'param',
  'item',
  'index',
  'self',
  'parent',
  'nodes',
  'state',
  'theme',
  'locale',
  'screen',
  'device',
  'time',
  'event',
];

/**
 * Parses and compiles an expression (06 § 6.1, § 6.7). Fails with `expr.syntax`, `expr.tooLong`,
 * `expr.tooDeep`, `expr.unknownFunction` or `expr.arity`; everything else is found when
 * evaluating. The result can be evaluated any number of times. `constant` is true when the
 * expression reads no root name and no locale (it may call `random()`, which 06 § 6.5 says is
 * evaluated once).
 */
export function compile(source: string): CompileResult {
  const parsed = parse(source);
  if (!parsed.ok) return parsed;
  try {
    return { ok: true, expr: compileAst(source, parsed.ast) };
  } catch (caught) {
    return { ok: false, error: toExprError(caught, source) };
  }
}

/**
 * Evaluates a compiled expression (06 § 6.3–6.5). Never throws: failures (including exceptions
 * from host callbacks) come back as `{ ok: false }` with a stable code and a source range.
 * Reports each dependency read through `env.onDependency` (06 § 6.7); the same path may be
 * reported more than once.
 */
export function evaluate(expr: CompiledExpr, env: EvalEnv): EvalResult {
  return runToResult(expr, env);
}

/**
 * Like `evaluate`, but writes into a caller-owned `out` object and returns `out.ok`. Reusing
 * `out` makes number-only expressions allocation-free end to end (06 § 6.7).
 */
export function evaluateInto(expr: CompiledExpr, env: EvalEnv, out: EvalOutput): boolean {
  return run(expr, env, out);
}

/**
 * Static checking for the editor (06 § 6.8): syntax, unknown names and functions, arity,
 * impossible operand and argument types, and the result against `env.expected`. Expressions
 * whose types can't be inferred are accepted. Diagnostics are sorted by position.
 */
export function check(source: string, env: CheckEnv): Diagnostic[] {
  return checkSource(source, env);
}

/**
 * Autocomplete for expression fields (06 § 6.8) at `offset` (a UTF-16 index into `source`).
 * Tolerates incomplete and invalid source. Accepting an item replaces `[from, to)` with its
 * `insertText ?? label`; items come filtered and ranked (prefix matches first).
 */
export function complete(source: string, offset: number, env: CompletionEnv): CompletionResult {
  return completeAt(source, offset, env);
}

/**
 * The signature of the built-in function call around `offset`, with the active parameter, or
 * null outside a call.
 */
export function signatureHelp(source: string, offset: number): SignatureHelp | null {
  return signatureAt(source, offset);
}
