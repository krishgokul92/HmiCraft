/**
 * Assigning results to props (06 § 6.6). `coerce` turns an expression result into a value of a
 * property type (02 § 2.2), or reports a binding error (`expr.assign`), after which the prop
 * shows its `fallback` or default (05 § 5.2).
 */
import type { PropertyType } from '@hmicraft/schema';
import type { ExprError, ExprType, Value } from './api';
import { normalizeColor } from './color';
import { roundNumber } from './decimal';
import { EXPR_ERROR_CODES } from './errors';
import {
  ANY,
  ANY_LIST,
  ANY_OBJECT,
  BOOLEAN,
  COLOR,
  NUMBER,
  NUMBER_LIST,
  STRING,
  stringOf,
} from './types';
import {
  describeValue,
  isList,
  isObject,
  isTruthy,
  ownValue,
  valueToString,
  type Obj,
} from './values';

/**
 * The target of an assignment. A `PropDef` from `@hmicraft/schema` (or a `ResolvedPropDef`)
 * fits as is. A bare `PropertyType` is the same as `{ type }`.
 */
export interface PropTypeSpec {
  readonly type: PropertyType;
  /** Allowed values of an `enum` prop. Without them, any string is accepted. */
  readonly values?: readonly string[];
  /** For `docRef`: the kind of document the id must refer to. */
  readonly docKind?: 'screen' | 'component' | 'scene3d';
  /** `null` is a valid value. */
  readonly nullable?: boolean;
}

export type CoerceResult = { ok: true; value: Value } | { ok: false; error: ExprError };

const DOC_PREFIX = { screen: 'scr', component: 'cmp', scene3d: 's3d' } as const;
const ASSET_ID = /^ast_[A-Za-z0-9]{1,32}$/;
const DOC_ID = /^(scr|cmp|s3d)_[A-Za-z0-9]{1,32}$/;
const GRADIENT_KEYS: Record<string, readonly string[]> = {
  linear: ['type', 'angle', 'stops'],
  radial: ['type', 'center', 'radius', 'stops'],
  conic: ['type', 'center', 'startAngle', 'stops'],
};

function ok(value: Value): CoerceResult {
  return { ok: true, value };
}

function fail(type: string, value: Value, why = ''): CoerceResult {
  return {
    ok: false,
    error: {
      code: EXPR_ERROR_CODES.assign,
      message: `Cannot assign ${describeValue(value)} to a ${type} prop${why === '' ? '' : `: ${why}`}`,
      // Coercion has no source position; callers widen this to the binding's range.
      start: 0,
      end: 0,
    },
  };
}

function finiteNumber(v: Value): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function numberList(v: Value, length: number): boolean {
  return isList(v) && v.length === length && v.every((e) => finiteNumber(e));
}

/** Validates a gradient object (02 § 2.6.2) and normalizes its stop colors. */
function coerceGradient(v: Obj): Value | string {
  const type = ownValue(v, 'type');
  const allowed = typeof type === 'string' ? GRADIENT_KEYS[type] : undefined;
  if (allowed === undefined) return "a gradient's type must be linear, radial or conic";
  for (const key of Object.keys(v)) {
    if (!allowed.includes(key)) return `unknown gradient key '${key}'`;
  }
  const angle = ownValue(v, 'angle');
  if (Object.hasOwn(v, 'angle') && !finiteNumber(angle)) return 'angle must be a number';
  const startAngle = ownValue(v, 'startAngle');
  if (Object.hasOwn(v, 'startAngle') && !finiteNumber(startAngle))
    return 'startAngle must be a number';
  if (Object.hasOwn(v, 'center') && !numberList(ownValue(v, 'center'), 2))
    return 'center must be [x, y]';
  const radius = ownValue(v, 'radius');
  if (Object.hasOwn(v, 'radius') && !(finiteNumber(radius) && radius >= 0))
    return 'radius must be a number ≥ 0';
  const stops = ownValue(v, 'stops');
  if (!isList(stops) || stops.length < 2) return 'a gradient needs at least 2 stops';
  const outStops: Value[] = [];
  for (const stop of stops) {
    if (!isObject(stop)) return 'each stop must be { at, color }';
    const keys = Object.keys(stop);
    if (keys.length !== 2 || !Object.hasOwn(stop, 'at') || !Object.hasOwn(stop, 'color')) {
      return 'each stop must be { at, color }';
    }
    const at = ownValue(stop, 'at');
    if (!finiteNumber(at) || at < 0 || at > 1) return "a stop's at must be a number in 0–1";
    const color = ownValue(stop, 'color');
    const normalized = typeof color === 'string' ? normalizeColor(color) : null;
    if (normalized === null)
      return `invalid stop color ${typeof color === 'string' ? `'${color}'` : describeValue(color)}`;
    outStops.push({ at, color: normalized });
  }
  const out: Record<string, Value> = {};
  for (const key of allowed) {
    if (key === 'stops') out[key] = outStops;
    else if (Object.hasOwn(v, key)) out[key] = ownValue(v, key);
  }
  return out;
}

/**
 * Converts an expression result for a prop of the given type (06 § 6.6):
 * number → finite number; integer → number rounded half away from zero; boolean → truthiness;
 * string/text → `str()`; color → `#RGB`/`#RRGGBB`/`#RRGGBBAA`, normalized to uppercase
 * `#RRGGBBAA`; paint → color or gradient object; vec2/vec3 → list of 2/3 numbers;
 * corners/insets → number or list of 4; size → number, `"hug"` or `"fill"`; enum → member string;
 * assetRef/docRef → id string of the right kind; list/object → list/object. `null` is accepted
 * for any nullable prop. NaN and ±Infinity are never accepted as numbers.
 */
export function coerce(value: Value, prop: PropertyType | PropTypeSpec): CoerceResult {
  const spec: PropTypeSpec = typeof prop === 'string' ? { type: prop } : prop;
  const v: Value = value === undefined ? null : value;
  if (v === null && spec.nullable === true) return ok(null);
  switch (spec.type) {
    case 'number':
      return finiteNumber(v)
        ? ok(v + 0)
        : fail('number', v, typeof v === 'number' ? 'not finite' : '');
    case 'integer':
      return finiteNumber(v)
        ? ok(roundNumber(v, 0))
        : fail('integer', v, typeof v === 'number' ? 'not finite' : '');
    case 'boolean':
      return ok(isTruthy(v));
    case 'string':
    case 'text':
      return ok(valueToString(v));
    case 'color': {
      const c = typeof v === 'string' ? normalizeColor(v) : null;
      return c !== null
        ? ok(c)
        : fail('color', v, typeof v === 'string' ? `'${v}' is not #RGB, #RRGGBB or #RRGGBBAA` : '');
    }
    case 'paint': {
      if (typeof v === 'string') {
        const c = normalizeColor(v);
        return c !== null ? ok(c) : fail('paint', v, `'${v}' is not a color`);
      }
      if (!isObject(v)) return fail('paint', v);
      const g = coerceGradient(v);
      return typeof g === 'string' ? fail('paint', v, g) : ok(g);
    }
    case 'vec2':
      return numberList(v, 2) ? ok(v) : fail('vec2', v, 'expected a list of 2 numbers');
    case 'vec3':
      return numberList(v, 3) ? ok(v) : fail('vec3', v, 'expected a list of 3 numbers');
    case 'corners':
    case 'insets':
      return finiteNumber(v) || numberList(v, 4)
        ? ok(v)
        : fail(spec.type, v, 'expected a number or a list of 4 numbers');
    case 'size':
      return finiteNumber(v) || v === 'hug' || v === 'fill'
        ? ok(v)
        : fail('size', v, 'expected a number, "hug" or "fill"');
    case 'enum':
      if (typeof v !== 'string') return fail('enum', v);
      if (spec.values !== undefined && !spec.values.includes(v)) {
        return fail('enum', v, `'${v}' is not one of ${spec.values.join(', ')}`);
      }
      return ok(v);
    case 'assetRef':
      return typeof v === 'string' && ASSET_ID.test(v)
        ? ok(v)
        : fail('assetRef', v, 'expected an asset id (ast_…)');
    case 'docRef': {
      if (typeof v !== 'string' || !DOC_ID.test(v))
        return fail('docRef', v, 'expected a document id');
      if (spec.docKind !== undefined && !v.startsWith(`${DOC_PREFIX[spec.docKind]}_`)) {
        return fail('docRef', v, `expected a ${spec.docKind} id (${DOC_PREFIX[spec.docKind]}_…)`);
      }
      return ok(v);
    }
    case 'list':
      return isList(v) ? ok(v) : fail('list', v);
    case 'object':
      return isObject(v) ? ok(v) : fail('object', v);
  }
}

/**
 * The static type the checker should expect for a prop of this type (for `CheckEnv.expected`).
 * Types that the checker cannot express exactly (`paint`, `corners`, `insets`, `size`) map to
 * `any`, so only runtime coercion checks them. So do nullable props (no union types). An `enum`
 * with `values` gives a string limited to them (the checker then rejects other literals and
 * non-string results, and autocomplete offers the values).
 */
export function exprTypeOfProp(prop: PropertyType | PropTypeSpec): ExprType {
  const type = typeof prop === 'string' ? prop : prop.type;
  if (typeof prop !== 'string' && prop.nullable === true) return ANY;
  switch (type) {
    case 'number':
    case 'integer':
      return NUMBER;
    case 'boolean':
      return BOOLEAN;
    case 'enum':
      return typeof prop !== 'string' && prop.values !== undefined ? stringOf(prop.values) : STRING;
    case 'string':
    case 'text':
    case 'assetRef':
    case 'docRef':
      return STRING;
    case 'color':
      return COLOR;
    case 'vec2':
    case 'vec3':
      return NUMBER_LIST;
    case 'list':
      return ANY_LIST;
    case 'object':
      return ANY_OBJECT;
    case 'paint':
    case 'corners':
    case 'insets':
    case 'size':
      return ANY;
  }
}
