/**
 * Deterministic document text (04 § 4.4). Saving an unchanged document produces byte-identical
 * output, and `serialize(parse(serialize(x))) === serialize(x)`.
 *
 * Key order: top-level `format`, `formatVersion`, `id`, `name`, then the kind's JSON Schema
 * `properties` order; nodes `id`, `type`, `name`, type fields, `props`, `behaviors`, `triggers`,
 * `children`, `editor`; props in props.json canonical order, then keyed overrides sorted, then
 * unknown props sorted. Every other object with schema `properties` uses that order, unknown keys
 * last and sorted (rule 6). Maps (token names, string keys, params, data fields) and free-form
 * literals keep their order: it is the user's.
 */
import { DOCUMENT_SCHEMAS } from '@hmicraft/schema';
import { compareStrings, isJsonObject } from './json';
import { isPixelProp, propDef, typeInfo } from './props-info';
import {
  allowsColor,
  applicable,
  childSchemas,
  def,
  deref,
  hasProperties,
  itemSchemas,
  propertyOrder,
  type Schema,
} from './schema-walk';
import type { DocKind, JsonObject } from './types';

/** Printing tree: values with their final key order and number text. */
type Out =
  | { t: 'p'; text: string; num: boolean; v: null | boolean | number | string }
  | { t: 'a'; items: Out[] }
  | { t: 'o'; entries: [string, Out][] };

const MAX_INLINE = 100;
const TOP_PREFIX = ['format', 'formatVersion', 'id', 'name'];
const NODE_HEAD = ['id', 'type', 'name'];
const NODE_TAIL = ['props', 'behaviors', 'triggers', 'children', 'editor'];
/** Type fields for unknown node types, in the order 04 § 4.4 rule 2 lists them. */
const ALL_NODE_FIELDS = ['component', 'params', 'scene', 'template', 'itemParams', 'itemKey'];
const nodeKeyOrderCache = new Map<string, readonly string[]>();

/** Node key order: id, type, name, the type's fields (props.json order), props… editor. */
function nodeKeyOrder(type: string | undefined): readonly string[] {
  const key = type ?? '';
  let order = nodeKeyOrderCache.get(key);
  if (order === undefined) {
    const info = type === undefined ? undefined : typeInfo(type);
    const fields = info?.known === true ? [...info.fields.keys()] : ALL_NODE_FIELDS;
    order = [...NODE_HEAD, ...fields, ...NODE_TAIL];
    nodeKeyOrderCache.set(key, order);
  }
  return order;
}
/** Node keys omitted when empty (rule 3; `itemParams` and `editor` by analogy). */
const EMPTY_NODE_KEYS = new Set([
  'props',
  'behaviors',
  'triggers',
  'children',
  'params',
  'itemParams',
  'editor',
]);
/** Document keys omitted when empty (rule 3; lists of logic objects by analogy). */
const EMPTY_DOC_KEYS = new Set([
  'params',
  'triggers',
  'stateGroups',
  'animations',
  'animationLayers',
  'events',
  'editor',
]);

/** Schemas of the node types: objects matching them get node key order and prop handling. */
const NODE_SCHEMAS = new Set<Schema>(
  [
    'GroupNode',
    'RectNode',
    'EllipseNode',
    'ArcNode',
    'PathNode',
    'ImageNode',
    'TextNode',
    'InstanceNode',
    'RepeaterNode',
    'NavigatorNode',
    'Viewport3dNode',
    'SceneNode',
    'Group3dNode',
    'ModelNode',
    'CameraNode',
    'LightNode',
  ].map((name) => def('node', name)),
);

const STATE_OVERRIDE = def('logic', 'StateOverride');
const SET_PROPERTY = def('logic', 'SetPropertyAction');
const ANIMATION_TRACK = def('logic', 'AnimationTrack');

/** Keys whose numbers are pixels, by the schema of the object holding them. */
const PIXEL_KEYS = new Map<Schema, ReadonlySet<string>>([
  [DOCUMENT_SCHEMAS.screen, new Set(['designSize'])],
]);
{
  const guides = (deref(def('common', 'EditorDocMeta'))['properties'] as Record<string, Schema>)[
    'guides'
  ];
  if (guides !== undefined) PIXEL_KEYS.set(guides, new Set(['x', 'y']));
  const position = def('logic', 'OverlayPosition')['anyOf'];
  if (Array.isArray(position) && isJsonObject(position[1]))
    PIXEL_KEYS.set(position[1] as Schema, new Set(['x', 'y']));
}

const COLOR_RE = /^#([0-9A-Fa-f]{6}|[0-9A-Fa-f]{8})$/;

/** Rounds to `decimals`, half away from zero; -0 becomes 0. */
export function roundNumber(n: number, decimals: number): number {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e15) return n;
  const f = 10 ** decimals;
  const r = Math.round(Math.abs(n) * f) / f;
  return n < 0 && r !== 0 ? -r : r;
}

/**
 * A number as rule 4 saves it. Pixels have 2 decimals. Every other number keeps its value, be it
 * a CAN factor of 1e-7 or a latitude: 15 significant digits hold any decimal number that a user or
 * a file gives, and drop what adding up leaves behind (0.1 + 0.2).
 */
function savedNumber(n: number, pixels: boolean): number {
  if (pixels) return roundNumber(n, 2);
  return Number.isInteger(n) ? n + 0 : Number(n.toPrecision(15));
}

/**
 * The text of a number is JavaScript's shortest form: integers without a decimal point, and no
 * exponent between 1e-4 and 1e12.
 */
function prim(v: null | boolean | number | string, pixels = false): Out {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return { t: 'p', text: 'null', num: false, v: null };
    const r = savedNumber(v, pixels);
    return { t: 'p', text: String(r), num: true, v: r };
  }
  return { t: 'p', text: JSON.stringify(v), num: false, v };
}

function isEmpty(o: Out): boolean {
  return (o.t === 'a' && o.items.length === 0) || (o.t === 'o' && o.entries.length === 0);
}

/** True if a printed value equals a JSON value (object key order ignored). */
function outEquals(o: Out, json: unknown): boolean {
  if (o.t === 'p') return o.v === json;
  if (o.t === 'a') {
    return (
      Array.isArray(json) &&
      json.length === o.items.length &&
      o.items.every((it, i) => outEquals(it, json[i]))
    );
  }
  if (!isJsonObject(json) || Object.keys(json).length !== o.entries.length) return false;
  return o.entries.every(([k, v]) => Object.hasOwn(json, k) && outEquals(v, json[k]));
}

/** `pixels`: numbers in the value are pixels; `pixelKey`: those of this key of each item are. */
function canonValue(
  v: unknown,
  schemas: readonly Schema[],
  pixels: boolean,
  pixelKey?: string,
): Out {
  if (v === null || v === undefined) return prim(null);
  if (typeof v === 'boolean' || typeof v === 'number') return prim(v, pixels);
  if (typeof v === 'string') {
    if (COLOR_RE.test(v) && allowsColor(schemas, v)) {
      const hex = v.slice(1).toUpperCase();
      return prim(`#${hex.length === 6 ? `${hex}FF` : hex}`);
    }
    return prim(v);
  }
  if (Array.isArray(v)) {
    const items = schemas.length > 0 ? itemSchemas(applicable(schemas, v)) : [];
    return {
      t: 'a',
      items: v.map((item: unknown) => canonValue(item, items, pixels, pixelKey)),
    };
  }
  if (isJsonObject(v)) return canonObject(v, schemas, pixels, pixelKey);
  return prim(null);
}

function canonObject(
  obj: JsonObject,
  schemas: readonly Schema[],
  pixels: boolean,
  pixelKey?: string,
): Out {
  const list = schemas.length > 0 ? applicable(schemas, obj) : [];
  if (list.some((s) => NODE_SCHEMAS.has(s))) return canonNode(obj, list);
  const pixelKeys = new Set<string>();
  for (const s of list) for (const k of PIXEL_KEYS.get(s) ?? []) pixelKeys.add(k);
  if (pixelKey !== undefined) pixelKeys.add(pixelKey);
  const prop = obj['prop'];
  const pixelProp = typeof prop === 'string' && isPixelProp(undefined, prop);
  if (pixelProp && (list.includes(STATE_OVERRIDE) || list.includes(SET_PROPERTY)))
    pixelKeys.add('value');
  const pixelTrack = pixelProp && list.includes(ANIMATION_TRACK);

  const entries: [string, Out][] = [];
  for (const k of orderedKeys(obj, list, undefined)) {
    const v = obj[k];
    if (v === undefined) continue;
    entries.push([
      k,
      canonValue(
        v,
        childSchemas(list, k),
        pixels || pixelKeys.has(k),
        k === 'keys' && pixelTrack ? 'v' : undefined,
      ),
    ]);
  }
  return { t: 'o', entries };
}

/** Known keys in schema order (with an optional fixed prefix), then unknown keys sorted. */
function orderedKeys(
  obj: JsonObject,
  list: readonly Schema[],
  prefix: readonly string[] | undefined,
): string[] {
  const keys = Object.keys(obj);
  if (!hasProperties(list) && prefix === undefined) return keys;
  const schemaOrder = propertyOrder(list);
  const known =
    prefix === undefined
      ? schemaOrder
      : [...prefix, ...schemaOrder.filter((k) => !prefix.includes(k))];
  const knownSet = new Set(known);
  const out = known.filter((k) => Object.hasOwn(obj, k));
  const unknown = keys.filter((k) => !knownSet.has(k)).sort(compareStrings);
  return out.concat(unknown);
}

function canonNode(node: JsonObject, list: readonly Schema[]): Out {
  const type = typeof node['type'] === 'string' ? node['type'] : undefined;
  const info = type === undefined ? undefined : typeInfo(type);
  const entries: [string, Out][] = [];
  for (const k of orderedKeys(node, list, nodeKeyOrder(type))) {
    const v = node[k];
    if (v === undefined) continue;
    const out =
      k === 'props' && isJsonObject(v)
        ? canonProps(type, v, childSchemas(list, k))
        : canonValue(v, childSchemas(list, k), false);
    if (EMPTY_NODE_KEYS.has(k) && isEmpty(out)) continue;
    const field = info?.fields.get(k);
    if (field !== undefined && !field.required && outEquals(out, field.default)) continue;
    entries.push([k, out]);
  }
  return { t: 'o', entries };
}

function canonProps(type: string | undefined, props: JsonObject, schemas: readonly Schema[]): Out {
  const info = type === undefined ? undefined : typeInfo(type);
  const list = applicable(schemas, props);
  const named: string[] = [];
  const keyed: string[] = [];
  const unknown: string[] = [];
  for (const k of Object.keys(props)) {
    if (info?.order.has(k) === true) named.push(k);
    else if (type !== undefined && propDef(type, k)?.source === 'keyed') keyed.push(k);
    else unknown.push(k);
  }
  named.sort((a, b) => (info?.order.get(a) ?? 0) - (info?.order.get(b) ?? 0));
  keyed.sort(compareStrings);
  unknown.sort(compareStrings);
  const entries: [string, Out][] = [];
  for (const k of [...named, ...keyed, ...unknown]) {
    const v = props[k];
    if (v === undefined) continue;
    const out = canonValue(v, childSchemas(list, k), isPixelProp(type, k));
    const d = type === undefined ? undefined : propDef(type, k);
    if (d !== undefined && outEquals(out, d.default)) continue;
    entries.push([k, out]);
  }
  return { t: 'o', entries };
}

function oneLine(o: Out): string {
  if (o.t === 'p') return o.text;
  if (o.t === 'a') return `[${o.items.map(oneLine).join(', ')}]`;
  if (o.entries.length === 0) return '{}';
  return `{ ${o.entries.map(([k, v]) => `${JSON.stringify(k)}: ${oneLine(v)}`).join(', ')} }`;
}

/**
 * Rule 5: one line if the value holds no nested object or array (numeric arrays of up to 4 items
 * excepted, the empty array included) and its one-line form is at most 100 characters.
 */
function inlineForm(o: Out): string | undefined {
  const children = o.t === 'a' ? o.items : o.t === 'o' ? o.entries.map((e) => e[1]) : [];
  for (const c of children) {
    if (c.t === 'p') continue;
    if (c.t === 'a' && c.items.length <= 4 && c.items.every((i) => i.t === 'p' && i.num)) continue;
    return undefined;
  }
  const text = oneLine(o);
  return text.length <= MAX_INLINE ? text : undefined;
}

function print(o: Out, indent: string, expand: boolean): string {
  if (o.t === 'p') return o.text;
  if (!expand) {
    const one = inlineForm(o);
    if (one !== undefined) return one;
  }
  const inner = `${indent}  `;
  if (o.t === 'a') {
    if (o.items.length === 0) return '[]';
    return `[\n${o.items.map((it) => inner + print(it, inner, false)).join(',\n')}\n${indent}]`;
  }
  if (o.entries.length === 0) return '{}';
  const lines = o.entries.map(
    ([k, v]) => `${inner}${JSON.stringify(k)}: ${print(v, inner, false)}`,
  );
  return `{\n${lines.join(',\n')}\n${indent}}`;
}

/**
 * Deterministic file text of a document (04 § 4.4): LF line endings, 2-space indent, trailing
 * newline, canonical key order, defaults and empty containers omitted, pixels rounded, short
 * values inlined, unknown keys kept. The document root is always expanded.
 */
export function serializeDocument(kind: DocKind, data: JsonObject): string {
  const schema = DOCUMENT_SCHEMAS[kind];
  const list = applicable([schema], data);
  const entries: [string, Out][] = [];
  const pixelKeys = new Set<string>();
  for (const s of list) for (const k of PIXEL_KEYS.get(s) ?? []) pixelKeys.add(k);
  for (const k of orderedKeys(data, list, TOP_PREFIX)) {
    const v = data[k];
    if (v === undefined) continue;
    const out = canonValue(v, childSchemas(list, k), pixelKeys.has(k));
    if (EMPTY_DOC_KEYS.has(k) && isEmpty(out)) continue;
    entries.push([k, out]);
  }
  return `${print({ t: 'o', entries }, '', true)}\n`;
}
