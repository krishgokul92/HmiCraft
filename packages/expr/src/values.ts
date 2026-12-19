/** Value helpers shared by the evaluator, the built-ins and coercion (06 § 6.2). */
import type { Value } from './api';

export type List = readonly Value[];
export type Obj = { readonly [key: string]: Value };
export type TypeName = 'number' | 'string' | 'boolean' | 'null' | 'list' | 'object';

/** True for lists. */
export function isList(value: Value): value is List {
  return Array.isArray(value);
}

/** True for objects (not lists, not null). */
export function isObject(value: Value): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `typeOf(x)` (06 § 6.5). */
export function typeOf(value: Value): TypeName {
  switch (typeof value) {
    case 'number':
      return 'number';
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    default:
      if (value === null || value === undefined) return 'null';
      return Array.isArray(value) ? 'list' : 'object';
  }
}

/** Truthiness (06 § 6.2): `false`, `null`, `0`, `NaN` and `""` are falsy. */
export function isTruthy(value: Value): boolean {
  switch (typeof value) {
    case 'boolean':
      return value;
    case 'number':
      return value !== 0 && value === value;
    case 'string':
      return value !== '';
    default:
      return value !== null && value !== undefined;
  }
}

/**
 * Number to text (06 § 6.5 `str`): the shortest round-trip form, without exponent for
 * |x| < 1e21. `-0` gives `"0"`; `NaN` and `±Infinity` give `"NaN"` and `"Infinity"`.
 */
export function numberToString(x: number): string {
  const s = String(x);
  if (s.indexOf('e') < 0 || Math.abs(x) >= 1e21) return s;
  // |x| < 1e-6: JS writes e.g. "1.5e-7". Expand the exponent.
  const negative = s.charCodeAt(0) === 45;
  const body = negative ? s.slice(1) : s;
  const e = body.indexOf('e');
  const exponent = Number(body.slice(e + 1));
  const digits = body.slice(0, e).replace('.', '');
  const zeros = -exponent - 1;
  return `${negative ? '-' : ''}0.${'0'.repeat(zeros)}${digits}`;
}

/** `str(x)` (06 § 6.5): numbers as above, `true`/`false`, `null` → `""`, lists/objects → JSON. */
export function valueToString(value: Value): string {
  switch (typeof value) {
    case 'string':
      return value;
    case 'number':
      return numberToString(value);
    case 'boolean':
      return value ? 'true' : 'false';
    default:
      if (value === null || value === undefined) return '';
      return toJson(value);
  }
}

/**
 * Deterministic JSON text of a value. Numbers use `numberToString`; non-finite numbers become
 * `null` (as in JSON.stringify). Object keys keep the object's own key order.
 */
export function toJson(value: Value): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      return Number.isFinite(value) ? numberToString(value) : 'null';
    case 'boolean':
      return value ? 'true' : 'false';
    default:
      break;
  }
  if (value === null || value === undefined) return 'null';
  if (isList(value)) {
    let out = '[';
    for (let i = 0; i < value.length; i++) {
      if (i > 0) out += ',';
      out += toJson(value[i] ?? null);
    }
    return `${out}]`;
  }
  let out = '{';
  let first = true;
  for (const key of Object.keys(value)) {
    if (!first) out += ',';
    first = false;
    out += `${JSON.stringify(key)}:${toJson(value[key] ?? null)}`;
  }
  return `${out}}`;
}

/** True for keys that a plain `obj[key]` would resolve through `Object.prototype`. */
export function isPrototypeKey(key: string): boolean {
  return key in Object.prototype;
}

/** Own property of an object, or null when missing. Safe for `__proto__`, `constructor`… */
export function ownValue(obj: Obj, key: string): Value {
  if (!Object.hasOwn(obj, key)) return null;
  const v = obj[key];
  return v === undefined ? null : v;
}

/** Sets an own enumerable property, even for `__proto__`. */
export function setOwn(obj: Record<string, Value>, key: string, value: Value): void {
  if (key === '__proto__') {
    Object.defineProperty(obj, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  } else {
    obj[key] = value;
  }
}

/** True for lists and objects, which `==`, `indexOf` and `contains` refuse to compare (06 § 6.3). */
export function isComposite(value: Value): boolean {
  return typeof value === 'object' && value !== null;
}

/** A short description of a value's type for error messages. */
export function describeValue(value: Value | undefined): string {
  if (value === undefined) return 'nothing';
  const t = typeOf(value);
  switch (t) {
    case 'string':
      return 'a string';
    case 'number':
      return 'a number';
    case 'boolean':
      return 'a boolean';
    case 'null':
      return 'null';
    case 'list':
      return 'a list';
    case 'object':
      return 'an object';
  }
}
