/**
 * Contract of the expression language (06-expressions.md). `runtime-core` evaluates `$bind`
 * values through `compile` + `evaluate`; the editor uses `check` for static diagnostics.
 * Headless and pure: no DOM, no eval, deterministic.
 */

/** Values of the language (06 § 6.2): JSON-like. Colors are `#RRGGBBAA` strings. */
export type Value =
  null | boolean | number | string | readonly Value[] | { readonly [key: string]: Value };

export interface ExprError {
  /** Stable code, e.g. `expr.syntax`, `expr.unknownName`, `expr.type`, `expr.divideByZero`. */
  code: string;
  message: string;
  /** Character range in the source. */
  start: number;
  end: number;
}

/** A parsed and compiled expression, reusable for any number of evaluations (06 § 6.7). */
export interface CompiledExpr {
  readonly source: string;
  /** True if the expression reads nothing that can change (a constant: evaluate once). */
  readonly constant: boolean;
}

/**
 * What the host provides for one evaluation (06 § 6.4). The evaluator asks for root names lazily
 * and reports every dependency it reads, so the runtime can re-evaluate only when one changes.
 */
export interface EvalEnv {
  /**
   * Value of a root name: `data`, `param`, `item`, `index`, `self`, `parent`, `nodes`, `state`,
   * `theme`, `locale`, `screen`, `device`, `time`, `event`. `undefined` means the name is not
   * available in this context, which is an `expr.unknownName` error. (`PI` is built in.)
   */
  root(name: string): Value | undefined;
  /**
   * Called for each dependency read, as a dot path: the root name plus the longest chain of
   * static member accesses read from it, e.g. `data.vehicle.speed`, `param.label`,
   * `state.speedMode`, `theme`, `item.title`, `nodes.gauge.opacity`. Numeric list indices appear
   * as path segments (`data.media.tracks.3.title`).
   */
  onDependency?(path: string): void;
  /** `t(key, args)` (02 § 2.11): the localized string with `{name}` placeholders filled. */
  translate(key: string, args: Readonly<Record<string, Value>>): string;
  /** BCP 47 locale for `formatNumber` and `formatTime` (06 § 6.5), e.g. `de-DE`. */
  locale: string;
  /**
   * One draw for `random()` (06 § 6.5 "random() determinism"): the host derives it from the
   * session seed and the call site. `callIndex` counts calls within this evaluation.
   */
  random(callIndex: number): number;
  /**
   * Additive (optional): offset of the host's local time zone from UTC at `epochMs`, in minutes,
   * positive east of Greenwich (CET is `60`, CEST `120`, New York in winter `-300`). Used by
   * `formatTime`. When absent, the offset of the JS engine's local time zone is used; inject it
   * when results must not depend on the machine (tests, conformance, 05 § 5.15).
   */
  utcOffsetMinutes?(epochMs: number): number;
}

export type CompileResult = { ok: true; expr: CompiledExpr } | { ok: false; error: ExprError };
export type EvalResult = { ok: true; value: Value } | { ok: false; error: ExprError };

/** Static types for editor checking (06 § 6.2, § 6.8). */
export type ExprType =
  | { kind: 'any' }
  | { kind: 'null' }
  | { kind: 'boolean' }
  | { kind: 'number' }
  | { kind: 'string'; values?: readonly string[] }
  | { kind: 'color' }
  | { kind: 'list'; of: ExprType }
  | { kind: 'object'; fields: Readonly<Record<string, ExprType>> | null };

/*
 * `values` (additive) lists the strings a `string` can hold, when they are known: the states of
 * a group (`state.<group>`), the project's themes and locales, an enum prop's values, `typeOf()`.
 * The checker warns when such a value is compared with a literal outside the list, an enum prop
 * rejects literals outside it, and autocomplete offers the values.
 */

export interface CheckEnv {
  /** Type of each root name available in this context (absent = unknown name). */
  roots: Readonly<Record<string, ExprType>>;
  /** Type the result is assigned to (06 § 6.6), if known. */
  expected?: ExprType;
  /**
   * Additive: the project's string keys (02 § 2.11), each with its text in the editing locale.
   * When given, `t()` with a literal key that is not listed is a warning, and autocomplete
   * offers the keys inside `t('…')` and the text's `{name}` placeholders in its args object.
   */
  strings?: Readonly<Record<string, string>>;
}

export interface Diagnostic extends ExprError {
  severity: 'error' | 'warning';
}

// ------------------------------------------------------------------ editor services

/**
 * What autocomplete knows about the expression's site: the same scope as checking (06 § 6.4).
 * `roots` holds the data tree, `param.*`, `state.*` (string types whose `values` are the
 * states), `nodes.*`, `event.*` (see `eventPayloadType`), `item`/`index` and so on; `expected`
 * (an enum's values) is offered in result position; `strings` inside `t('…')`.
 */
export type CompletionEnv = CheckEnv;

/** What a completion item stands for (drives the icon). */
export type CompletionKind =
  | 'root'
  | 'field'
  | 'function'
  | 'keyword'
  | 'constant'
  | 'param'
  | 'state'
  | 'event'
  | 'item'
  | 'node'
  | 'string';

export interface CompletionItem {
  /** Text shown in the list (a quoted literal for string values outside a string). */
  label: string;
  kind: CompletionKind;
  /** Short type or signature, e.g. `number`, `'normal' | 'warning'`, `round(x: number…)`. */
  detail?: string;
  /** Text that replaces `[from, to)` when it differs from `label` (e.g. `round(`). */
  insertText?: string;
  documentation?: string;
  /** Sorts the items in the order given (best first): `0000`, `0001`, … */
  sortText: string;
}

/**
 * Completions at a cursor. Accepting an item replaces `[from, to)` with its `insertText` (or
 * `label`). Items are already filtered and ranked by `source.slice(from, offset)` (prefix
 * matches first, then word-start, substring and fuzzy matches); `to` extends to the end of the
 * word or string content under the cursor.
 */
export interface CompletionResult {
  from: number;
  to: number;
  items: CompletionItem[];
}

/** One parameter of `SignatureHelp.signature`: its text spans `[start, end)` of the signature. */
export interface SignatureParameter {
  label: string;
  start: number;
  end: number;
}

/** The built-in function call around the cursor. */
export interface SignatureHelp {
  name: string;
  /** e.g. `round(x: number, digits?: integer): number`. */
  signature: string;
  parameters: readonly SignatureParameter[];
  /**
   * Index into `parameters` of the argument the cursor is in. Arguments past a variadic
   * parameter map to it; for too many arguments it is ≥ `parameters.length`.
   */
  activeParam: number;
  documentation: string;
}
