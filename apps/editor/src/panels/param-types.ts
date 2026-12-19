/**
 * Param and event-arg types (02 § 2.2 property types, 02 § 2.9 params and events): the full list
 * the schema allows, a neutral default for a new param of each type, the starting values of a
 * new enum, and helpers of the default editors (vectors, document kinds).
 */

/** Every property type a param or event arg can have (common.schema.json `PropertyType`). */
export const PARAM_TYPES = [
  'text',
  'string',
  'number',
  'integer',
  'boolean',
  'color',
  'paint',
  'enum',
  'vec2',
  'vec3',
  'corners',
  'insets',
  'size',
  'assetRef',
  'docRef',
  'list',
  'object',
] as const;

export type ParamType = (typeof PARAM_TYPES)[number];

/** The values a new enum param or arg starts with (the schema needs at least one). */
export const NEW_ENUM_VALUES: readonly string[] = ['option1', 'option2'];

/** A default that type-checks for a new param of `type` (`values[0]` for an enum). */
export function defaultForType(type: string, values?: readonly string[]): unknown {
  switch (type) {
    case 'number':
    case 'integer':
    case 'corners':
    case 'insets':
      return 0;
    case 'boolean':
      return false;
    case 'color':
    case 'paint':
      return '#FFFFFFFF';
    case 'vec2':
      return [0, 0];
    case 'vec3':
      return [0, 0, 0];
    case 'size':
      return 100;
    case 'enum':
      return values?.[0] ?? NEW_ENUM_VALUES[0];
    case 'assetRef':
    case 'docRef':
      return null;
    case 'list':
      return [];
    case 'object':
      return {};
    default:
      return '';
  }
}

/** Parses a comma-separated list of enum values: trimmed, non-empty, without repeats. */
export function parseEnumValues(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(',')) {
    const v = part.trim();
    if (v !== '' && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Axis labels of the `vec2`/`vec3` fields. */
export const VEC_AXES = ['X', 'Y', 'Z'] as const;

/** The `n` numbers of a vector value; missing or non-number parts are 0. */
export function vecParts(v: unknown, n: 2 | 3): number[] {
  const list = Array.isArray(v) ? (v as readonly unknown[]) : [];
  return Array.from({ length: n }, (_, i) => {
    const x = list[i];
    return typeof x === 'number' && Number.isFinite(x) ? x : 0;
  });
}

/** The document kinds a `docRef` can name (02 § 2.2), with their group labels. */
export const DOC_REF_KINDS = [
  { kind: 'screen', label: 'Screens' },
  { kind: 'component', label: 'Components' },
  { kind: 'scene3d', label: '3D scenes' },
] as const;

/** Structural equality of JSON values (a re-committed value is not a new edit). */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return (
    ka.length === kb.length &&
    ka.every(
      (k) =>
        Object.hasOwn(b, k) &&
        sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]),
    )
  );
}
