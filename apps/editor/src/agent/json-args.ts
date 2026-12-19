/**
 * Checks tool arguments against the JSON Schema a tool publishes (11 § 11.3). Only the keywords
 * the tool schemas use are supported; no schema library, because the desktop CSP forbids the
 * generated code most of them need (09 § 9.7).
 */
export interface ArgSchema {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  description?: string;
  properties?: Readonly<Record<string, ArgSchema>>;
  required?: readonly string[];
  additionalProperties?: boolean | ArgSchema;
  items?: ArgSchema;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  default?: unknown;
}

function typeName(v: unknown): string {
  if (v === null) return 'null';
  return Array.isArray(v) ? 'array' : typeof v;
}

function hasType(v: unknown, type: NonNullable<ArgSchema['type']>): boolean {
  switch (type) {
    case 'object':
      return typeof v === 'object' && v !== null && !Array.isArray(v);
    case 'array':
      return Array.isArray(v);
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    default:
      return typeof v === type;
  }
}

/** The first mismatch as a message an agent can act on, or null if `value` fits the schema. */
export function checkArgs(schema: ArgSchema, value: unknown, at = ''): string | null {
  const where = at === '' ? 'arguments' : at;
  if (schema.type !== undefined && !hasType(value, schema.type))
    return `${where}: expected ${schema.type}, got ${typeName(value)}`;
  if (schema.enum !== undefined && !schema.enum.includes(value as string | number))
    return `${where}: expected one of ${schema.enum.join(', ')}`;
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum)
      return `${where}: must be at least ${schema.minimum}`;
    if (schema.maximum !== undefined && value > schema.maximum)
      return `${where}: must be at most ${schema.maximum}`;
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems)
      return `${where}: needs at least ${schema.minItems} item${schema.minItems === 1 ? '' : 's'}`;
    if (schema.maxItems !== undefined && value.length > schema.maxItems)
      return `${where}: takes at most ${schema.maxItems} items`;
    if (schema.items !== undefined) {
      for (let i = 0; i < value.length; i++) {
        const e = checkArgs(schema.items, value[i], `${at}[${i}]`);
        if (e !== null) return e;
      }
    }
    return null;
  }
  if (typeof value === 'object' && value !== null) {
    const o = value as Record<string, unknown>;
    const prefix = at === '' ? '' : `${at}.`;
    for (const name of schema.required ?? [])
      if (!Object.hasOwn(o, name)) return `${prefix}${name}: required`;
    for (const [name, v] of Object.entries(o)) {
      const own =
        schema.properties !== undefined && Object.hasOwn(schema.properties, name)
          ? schema.properties[name]
          : undefined;
      if (own !== undefined) {
        const e = checkArgs(own, v, `${prefix}${name}`);
        if (e !== null) return e;
      } else if (schema.additionalProperties === false) {
        const known = Object.keys(schema.properties ?? {}).join(', ');
        return `${prefix}${name}: unknown argument (known: ${known})`;
      } else if (typeof schema.additionalProperties === 'object') {
        const e = checkArgs(schema.additionalProperties, v, `${prefix}${name}`);
        if (e !== null) return e;
      }
    }
  }
  return null;
}
