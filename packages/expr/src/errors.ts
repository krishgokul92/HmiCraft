import type { ExprError } from './api';

/** Stable error codes. Messages may change; codes do not. */
export const EXPR_ERROR_CODES = {
  /** Lexical or grammatical error (06 § 6.1). */
  syntax: 'expr.syntax',
  /** Source longer than 4,096 characters (06 § 6.1). */
  tooLong: 'expr.tooLong',
  /** Nesting deeper than 64 (06 § 6.1). */
  tooDeep: 'expr.tooDeep',
  /** A root name that is not available in this context (06 § 6.4). */
  unknownName: 'expr.unknownName',
  /** A call to a function that is not built in (06 § 6.5). */
  unknownFunction: 'expr.unknownFunction',
  /** Static check only (warning): a field that the declared type does not have. */
  unknownField: 'expr.unknownField',
  /**
   * Static check only (warning): a string literal compared with a value whose possible strings
   * are known and do not include it (`state.mode == 'nromal'`).
   */
  unknownValue: 'expr.unknownValue',
  /** Static check only (warning): `t()` with a literal key that the string tables lack. */
  unknownKey: 'expr.unknownKey',
  /** Wrong number of arguments (06 § 6.5). */
  arity: 'expr.arity',
  /** Operand or argument of the wrong type (06 § 6.3, § 6.5). */
  type: 'expr.type',
  /** A list index that is not an integer (06 § 6.3). */
  index: 'expr.index',
  /** `/` or `%` by zero (06 § 6.3). */
  divideByZero: 'expr.divideByZero',
  /** An argument of the right type but outside the function's domain (06 § 6.5). */
  argument: 'expr.argument',
  /** A result that cannot be assigned to the prop's type (06 § 6.6). */
  assign: 'expr.assign',
  /** An exception thrown by a host callback, or an internal failure. */
  internal: 'expr.internal',
} as const;

export type ExprErrorCode = (typeof EXPR_ERROR_CODES)[keyof typeof EXPR_ERROR_CODES];

/**
 * Internal exception carrying an `ExprError`. Thrown inside the parser and the evaluator, and
 * always caught at the public API boundary. Not an `Error`: no stack trace is captured.
 */
export class Failure {
  constructor(
    readonly code: ExprErrorCode,
    readonly message: string,
    readonly start: number,
    readonly end: number,
  ) {}

  toError(): ExprError {
    return { code: this.code, message: this.message, start: this.start, end: this.end };
  }
}

/** Converts anything caught at the API boundary into an `ExprError`. */
export function toExprError(caught: unknown, source: string): ExprError {
  if (caught instanceof Failure) return caught.toError();
  if (caught instanceof RangeError) {
    return {
      code: EXPR_ERROR_CODES.tooDeep,
      message: `Expression is too complex: ${caught.message}`,
      start: 0,
      end: source.length,
    };
  }
  const detail = caught instanceof Error ? caught.message : String(caught);
  return {
    code: EXPR_ERROR_CODES.internal,
    message: `Evaluation failed: ${detail}`,
    start: 0,
    end: source.length,
  };
}
