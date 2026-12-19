/**
 * Value kinds (02 § 2.3) and their resolution helpers: `$token` against the tokens document and
 * the active theme (02 § 2.10), `$t` against the strings documents (02 § 2.11). `$bind`
 * expressions are evaluated through `@hmicraft/expr` (see `resolve.ts` and `scope.ts`).
 */
import type { Binding, TokenRef, Translated } from '@hmicraft/schema';

/** A plain JSON object (not null, not an array). */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** True for `{"$token": "name"}`. */
export function isTokenRef(v: unknown): v is TokenRef {
  return isPlainObject(v) && typeof v['$token'] === 'string';
}

/** True for `{"$t": "key", "args"?: {…}}`. */
export function isTranslated(v: unknown): v is Translated {
  return isPlainObject(v) && typeof v['$t'] === 'string';
}

/** True for `{"$bind": "expr", "fallback"?: …}`. */
export function isBinding(v: unknown): v is Binding {
  return isPlainObject(v) && typeof v['$bind'] === 'string';
}

/** Token definitions by name, as in `themes/tokens.json`. */
export type TokenTable = Readonly<Record<string, unknown>>;

/** Why a token could not be resolved. */
export type TokenFailure = 'missing' | 'cycle' | 'noValue';

export type TokenResult = { ok: true; value: unknown } | { ok: false; reason: TokenFailure };

/**
 * Resolves a token for a theme (02 § 2.10): `values[theme]`, then `value`. A value that is itself
 * a `$token` is an alias and is followed; a cycle fails with `cycle` instead of looping.
 */
export function resolveToken(tokens: TokenTable, name: string, theme: string): TokenResult {
  const seen: string[] = [];
  let current = name;
  for (;;) {
    if (seen.includes(current)) return { ok: false, reason: 'cycle' };
    seen.push(current);
    const def = Object.hasOwn(tokens, current) ? tokens[current] : undefined;
    if (!isPlainObject(def)) return { ok: false, reason: 'missing' };
    const values = def['values'];
    let value: unknown;
    if (isPlainObject(values) && Object.hasOwn(values, theme)) value = values[theme];
    else if (Object.hasOwn(def, 'value')) value = def['value'];
    else return { ok: false, reason: 'noValue' };
    if (!isTokenRef(value)) return { ok: true, value };
    current = value.$token;
  }
}

/**
 * `str(x)` of the expression language (06, "Text and formatting"): numbers in the shortest
 * round-trip form without exponent (for |x| < 1e21), `true`/`false`, `null` → `""`, lists and
 * objects → JSON.
 */
export function str(x: unknown): string {
  if (x === null || x === undefined) return '';
  if (typeof x === 'string') return x;
  if (typeof x === 'boolean') return x ? 'true' : 'false';
  if (typeof x === 'number') return numberToString(x);
  return JSON.stringify(x) ?? '';
}

function numberToString(x: number): string {
  const s = String(x);
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return s;
  const e = s.indexOf('e');
  if (e < 0) return s;
  // Only |x| < 1e-6 reaches here: expand "d.ddde-N" into a plain decimal.
  const negative = s.startsWith('-');
  const mantissa = s.slice(negative ? 1 : 0, e);
  const exponent = Number(s.slice(e + 1));
  const digits = mantissa.replace('.', '');
  const pointAt = (mantissa.indexOf('.') < 0 ? mantissa.length : mantissa.indexOf('.')) + exponent;
  const plain =
    pointAt <= 0
      ? `0.${'0'.repeat(-pointAt)}${digits}`
      : `${digits.slice(0, pointAt)}${pointAt < digits.length ? `.${digits.slice(pointAt)}` : ''}`;
  return negative ? `-${plain}` : plain;
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

/**
 * Fills `{name}` placeholders (02 § 2.11). `lookup` returns the replacement, or undefined to keep
 * the placeholder as written.
 */
export function fillPlaceholders(
  template: string,
  lookup: (name: string) => string | undefined,
): string {
  return template.replace(PLACEHOLDER, (whole, name: string) => lookup(name) ?? whole);
}

/** Text shown for a translation key that no locale has (02 § 2.11). */
export function missingTranslation(key: string): string {
  return `⟦${key}⟧`;
}

/** Structural equality of JSON-like values. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!jsonEqual(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra);
  if (ka.length !== Object.keys(rb).length) return false;
  for (const k of ka) if (!Object.hasOwn(rb, k) || !jsonEqual(ra[k], rb[k])) return false;
  return true;
}
