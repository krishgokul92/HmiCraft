/** Static type helpers (06 § 6.2, § 6.8) shared by the built-in signatures and the checker. */
import type { ExprType } from './api';

export const ANY: ExprType = { kind: 'any' };
export const NULL: ExprType = { kind: 'null' };
export const BOOLEAN: ExprType = { kind: 'boolean' };
export const NUMBER: ExprType = { kind: 'number' };
export const STRING: ExprType = { kind: 'string' };
export const COLOR: ExprType = { kind: 'color' };
export const NUMBER_LIST: ExprType = { kind: 'list', of: NUMBER };
export const ANY_LIST: ExprType = { kind: 'list', of: ANY };
export const ANY_OBJECT: ExprType = { kind: 'object', fields: null };

/** `list<of>`. */
export function listOf(of: ExprType): ExprType {
  return { kind: 'list', of };
}

/** True for `string` and `color` (colors are strings, 06 § 6.2). */
export function isStringLike(t: ExprType): boolean {
  return t.kind === 'string' || t.kind === 'color';
}

/** `string` limited to `values` (see `ExprType`). */
export function stringOf(values: readonly string[]): ExprType {
  return { kind: 'string', values };
}

/** The known values of a string type, or null when any string is possible. */
export function stringValues(t: ExprType): readonly string[] | null {
  return t.kind === 'string' && t.values !== undefined ? t.values : null;
}

/**
 * A short display form for editor details: like `typeToString`, but strings with a few known
 * values list them (`'normal' | 'warning'`).
 */
export function typeDetail(t: ExprType): string {
  const values = stringValues(t);
  if (values === null || values.length === 0 || values.length > 6) return typeToString(t);
  return values.map((v) => `'${v}'`).join(' | ');
}

/**
 * The narrowest type that covers both, given that the type system has no unions: equal kinds
 * stay, `color` and `string` give `string`, anything else gives `any`. Two strings with known
 * values give the union of the values.
 */
export function joinTypes(a: ExprType, b: ExprType): ExprType {
  if (a.kind === 'any' || b.kind === 'any') return ANY;
  if (a.kind === 'string' && b.kind === 'string') {
    if (a.values === undefined || b.values === undefined) return STRING;
    const values = [...a.values];
    for (const v of b.values) if (!values.includes(v)) values.push(v);
    return stringOf(values);
  }
  if (a.kind === 'list' && b.kind === 'list') return listOf(joinTypes(a.of, b.of));
  if (a.kind === 'object' && b.kind === 'object') {
    if (a.fields === null || b.fields === null) return ANY_OBJECT;
    const fields: Record<string, ExprType> = {};
    for (const key of Object.keys(a.fields)) {
      const fa = a.fields[key];
      const fb = b.fields[key];
      if (fa !== undefined && fb !== undefined) fields[key] = joinTypes(fa, fb);
    }
    return { kind: 'object', fields };
  }
  if (a.kind === b.kind) return a;
  if (isStringLike(a) && isStringLike(b)) return STRING;
  return ANY;
}

/** Human-readable type, e.g. `list<number>`, `object`. */
export function typeToString(t: ExprType): string {
  switch (t.kind) {
    case 'list':
      return t.of.kind === 'any' ? 'list' : `list<${typeToString(t.of)}>`;
    default:
      return t.kind;
  }
}

/** True if values of type `t` may be the same kind as `expected` (for list elements). */
export function compatible(t: ExprType, expected: ExprType): boolean {
  if (t.kind === 'any' || expected.kind === 'any') return true;
  if (expected.kind === 'list') return t.kind === 'list' && compatible(t.of, expected.of);
  if (expected.kind === 'string' || expected.kind === 'color') return isStringLike(t);
  return t.kind === expected.kind;
}
