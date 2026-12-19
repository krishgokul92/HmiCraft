import type { PropDef } from './generated/types';

/** A JSON Schema object (draft 2020-12), as plain JSON. */
export type SchemaObject = { [keyword: string]: unknown };

/** `$id` of the shared definitions schema. */
export const COMMON_ID = 'urn:hmicraft:schema:common:1';
/** `$id` of the triggers/actions/states/animations schema. */
export const LOGIC_ID = 'urn:hmicraft:schema:logic:1';
/** `$id` of the generated node schema (node types, props, behavior configs). */
export const NODE_ID = 'urn:hmicraft:schema:node:1';

/** `$ref` to a definition in the shared common schema. */
export function commonRef(name: string): SchemaObject {
  return { $ref: `${COMMON_ID}#/$defs/${name}` };
}

const DOC_KIND_ID_DEFS: Record<string, string> = {
  screen: 'ScreenId',
  component: 'ComponentId',
  scene3d: 'Scene3dId',
};

function cloneSchema(schema: SchemaObject): SchemaObject {
  return JSON.parse(JSON.stringify(schema)) as SchemaObject;
}

/**
 * JSON Schema of the literal (non-null) form of a prop, field or behavior config field,
 * derived from its props.json definition. `def.schema` replaces the type-derived schema.
 */
export function literalBaseSchema(def: PropDef): SchemaObject {
  if (def.schema !== undefined) return cloneSchema(def.schema);
  const range: SchemaObject = {};
  if (def.min !== undefined) range['minimum'] = def.min;
  if (def.max !== undefined) range['maximum'] = def.max;
  switch (def.type) {
    case 'number':
      return { type: 'number', ...range };
    case 'integer':
      return { type: 'integer', ...range };
    case 'boolean':
      return { type: 'boolean' };
    case 'string':
    case 'text':
      return { type: 'string' };
    case 'color':
      return commonRef('Color');
    case 'paint':
      return commonRef('Paint');
    case 'vec2':
      return commonRef('Vec2');
    case 'vec3':
      return commonRef('Vec3');
    case 'corners':
      return commonRef('Corners');
    case 'insets':
      return commonRef('Insets');
    case 'size':
      return commonRef('Size');
    case 'enum':
      return { enum: [...(def.values ?? [])] };
    case 'assetRef':
      return commonRef('AssetId');
    case 'docRef':
      return commonRef(
        def.docKind !== undefined ? (DOC_KIND_ID_DEFS[def.docKind] ?? 'DocRef') : 'DocRef',
      );
    case 'list':
      return { type: 'array' };
    case 'object':
      return commonRef('PlainObject');
  }
}

/** Literal schema including `null` when the definition is nullable. Used for static fields. */
export function literalSchema(def: PropDef): SchemaObject {
  const base = literalBaseSchema(def);
  return def.nullable === true ? { anyOf: [base, { type: 'null' }] } : base;
}

/** Human-readable one-line summary of a definition, used as the schema `description`. */
export function describeDef(def: PropDef): string {
  const parts = [
    `${def.type}${def.type === 'enum' && def.values ? ` (${def.values.join(' | ')})` : ''}${def.nullable === true ? ' | null' : ''}`,
  ];
  if (def.required === true) parts.push('required');
  else parts.push(`default ${JSON.stringify(def.default)}`);
  if (def.priority !== undefined && def.priority !== 'P0') parts.push(def.priority);
  if (def.nodeTypes !== undefined) parts.push(`id of a ${def.nodeTypes.join(', ')} node`);
  if (def.notes !== undefined) parts.push(def.notes);
  return parts.join(' · ');
}

/**
 * Schema of a bindable prop value: the literal form, `$token`, `$bind`, and `$t` for
 * `text`/`string` props (02 § 2.3).
 */
export function valueSchema(def: PropDef): SchemaObject {
  const literal = literalSchema(def);
  const members: SchemaObject[] = Array.isArray(literal['anyOf'])
    ? (literal['anyOf'] as SchemaObject[])
    : [literal];
  const valueKinds = [commonRef('TokenRef'), commonRef('Binding')];
  // A node reference is an id, never a text to translate.
  if ((def.type === 'text' || def.type === 'string') && def.nodeTypes === undefined)
    valueKinds.push(commonRef('Translated'));
  return { description: describeDef(def), anyOf: [...members, ...valueKinds] };
}

/** Schema of a static (not bindable) field: node-level fields and behavior configs. */
export function fieldSchema(def: PropDef): SchemaObject {
  return { description: describeDef(def), ...literalSchema(def) };
}
