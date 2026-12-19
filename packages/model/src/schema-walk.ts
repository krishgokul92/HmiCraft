/**
 * Schema navigation for the serializer: which subschemas apply to a value, the known key order of
 * an object, the schema of a child. Branches of anyOf/oneOf are chosen by a shallow structural
 * match (type, const, enum, required, discriminators), which is enough to pick e.g. the gradient,
 * action or value-kind variant without running a full validation.
 */
import { ALL_SCHEMAS, SHARED_SCHEMAS } from '@hmicraft/schema';
import { deepEqual, isJsonObject, unescapePointerSegment } from './json';

/** A (sub)schema object. */
export type Schema = Readonly<Record<string, unknown>>;

const byId = new Map<string, Schema>();
const baseOf = new WeakMap<object, string>();

function indexSchemaDoc(doc: Schema): void {
  const id = doc['$id'];
  if (typeof id !== 'string') return;
  byId.set(id, doc);
  const visit = (v: unknown): void => {
    if (typeof v !== 'object' || v === null) return;
    if (baseOf.has(v)) return;
    baseOf.set(v, id);
    if (Array.isArray(v)) v.forEach(visit);
    else Object.values(v).forEach(visit);
  };
  visit(doc);
}
for (const s of ALL_SCHEMAS) indexSchemaDoc(s);

function asSchema(v: unknown): Schema | undefined {
  return isJsonObject(v) ? (v as Schema) : undefined;
}

/** A definition of a shared schema, e.g. `def('common', 'Color')`. */
export function def(doc: 'common' | 'logic' | 'node', name: string): Schema {
  const defs = asSchema(SHARED_SCHEMAS[doc]['$defs']);
  const s = asSchema(defs?.[name]);
  if (s === undefined) throw new Error(`Schema definition ${doc}#${name} not found`);
  return s;
}

const COLOR = def('common', 'Color');

const refCache = new WeakMap<object, Schema | null>();

function resolveRef(s: Schema): Schema | undefined {
  const cached = refCache.get(s);
  if (cached !== undefined) return cached ?? undefined;
  const ref = s['$ref'];
  let target: Schema | undefined;
  if (typeof ref === 'string') {
    const hash = ref.indexOf('#');
    const docPart = hash < 0 ? ref : ref.slice(0, hash);
    const frag = hash < 0 ? '' : ref.slice(hash + 1);
    const docId = docPart === '' ? baseOf.get(s) : docPart;
    let cur: unknown = docId === undefined ? undefined : byId.get(docId);
    if (frag !== '') {
      for (const seg of frag.slice(1).split('/').map(unescapePointerSegment)) {
        cur = isJsonObject(cur) ? cur[seg] : undefined;
      }
    }
    target = asSchema(cur);
  }
  refCache.set(s, target ?? null);
  return target;
}

/** Follows `$ref` chains. */
export function deref(s: Schema): Schema {
  let cur = s;
  for (let guard = 0; guard < 32 && typeof cur['$ref'] === 'string'; guard++) {
    const next = resolveRef(cur);
    if (next === undefined) break;
    cur = next;
  }
  return cur;
}

function typeMatches(type: unknown, value: unknown): boolean {
  if (Array.isArray(type)) return type.some((t) => typeMatches(t, value));
  switch (type) {
    case 'object':
      return isJsonObject(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}

const discriminatorCache = new WeakMap<object, Map<unknown, Schema>>();

function discriminatorMap(s: Schema, alts: readonly unknown[], prop: string): Map<unknown, Schema> {
  let map = discriminatorCache.get(s);
  if (map !== undefined) return map;
  map = new Map();
  for (const alt of alts) {
    const branch = asSchema(alt);
    if (branch === undefined) continue;
    const props = asSchema(deref(branch)['properties']);
    const tag = asSchema(props?.[prop]);
    const c = tag === undefined ? undefined : deref(tag)['const'];
    if (c !== undefined && !map.has(c)) map.set(c, branch);
  }
  discriminatorCache.set(s, map);
  return map;
}

const regexCache = new Map<string, RegExp>();

function patternMatches(pattern: string, value: string): boolean {
  let re = regexCache.get(pattern);
  if (re === undefined) {
    re = new RegExp(pattern, 'u');
    regexCache.set(pattern, re);
  }
  return re.test(value);
}

function selectBranch(
  s: Schema,
  alts: readonly unknown[],
  value: unknown,
  depth: number,
): Schema | undefined {
  const disc = asSchema(s['discriminator']);
  const prop = disc?.['propertyName'];
  if (typeof prop === 'string') {
    if (!isJsonObject(value)) return undefined;
    return discriminatorMap(s, alts, prop).get(value[prop]);
  }
  for (const alt of alts) {
    const branch = asSchema(alt);
    if (branch !== undefined && shallowMatch(branch, value, depth + 1)) return branch;
  }
  return undefined;
}

/** A cheap, shallow approximation of "value is valid against s", used to pick branches. */
export function shallowMatch(s0: Schema, value: unknown, depth = 0): boolean {
  if (depth > 12) return true;
  const s = deref(s0);
  if (s['type'] !== undefined && !typeMatches(s['type'], value)) return false;
  if (Object.hasOwn(s, 'const') && !deepEqual(s['const'], value)) return false;
  const en = s['enum'];
  if (Array.isArray(en) && !en.some((e) => deepEqual(e, value))) return false;
  const pattern = s['pattern'];
  if (typeof pattern === 'string' && typeof value === 'string' && !patternMatches(pattern, value))
    return false;
  if (isJsonObject(value)) {
    const req = s['required'];
    if (Array.isArray(req) && !req.every((k) => typeof k === 'string' && Object.hasOwn(value, k)))
      return false;
    const props = asSchema(s['properties']);
    if (props !== undefined) {
      for (const [k, v] of Object.entries(value)) {
        const ps0 = asSchema(props[k]);
        if (ps0 === undefined) continue;
        const ps = deref(ps0);
        if (Object.hasOwn(ps, 'const') && !deepEqual(ps['const'], v)) return false;
        const pen = ps['enum'];
        if (Array.isArray(pen) && !pen.some((e) => deepEqual(e, v))) return false;
        if (ps['type'] !== undefined && !typeMatches(ps['type'], v)) return false;
      }
    }
  }
  const not = asSchema(s['not']);
  if (not !== undefined && shallowMatch(not, value, depth + 1)) return false;
  const allOf = s['allOf'];
  if (Array.isArray(allOf)) {
    for (const sub of allOf) {
      const ss = asSchema(sub);
      if (ss !== undefined && !shallowMatch(ss, value, depth + 1)) return false;
    }
  }
  for (const key of ['anyOf', 'oneOf'] as const) {
    const alts = s[key];
    if (Array.isArray(alts) && selectBranch(s, alts, value, depth) === undefined) return false;
  }
  return true;
}

function collect(s0: Schema, value: unknown, out: Schema[], depth: number): void {
  if (depth > 24) return;
  const s = deref(s0);
  out.push(s);
  const allOf = s['allOf'];
  if (Array.isArray(allOf)) {
    for (const sub of allOf) {
      const ss = asSchema(sub);
      if (ss !== undefined) collect(ss, value, out, depth + 1);
    }
  }
  const cond = asSchema(s['if']);
  if (cond !== undefined) {
    const branch = asSchema(shallowMatch(cond, value) ? s['then'] : s['else']);
    if (branch !== undefined) collect(branch, value, out, depth + 1);
  }
  for (const key of ['anyOf', 'oneOf'] as const) {
    const alts = s[key];
    if (!Array.isArray(alts)) continue;
    const pick = selectBranch(s, alts, value, depth);
    if (pick !== undefined) collect(pick, value, out, depth + 1);
  }
}

/** All subschemas that apply to `value` (through $ref, allOf, if/then/else and chosen branches). */
export function applicable(schemas: readonly Schema[], value: unknown): Schema[] {
  const out: Schema[] = [];
  for (const s of schemas) collect(s, value, out, 0);
  return out;
}

/** Known property names, in schema order (union over the applicable schemas). */
export function propertyOrder(list: readonly Schema[]): readonly string[] {
  const withProps = list.filter((s) => asSchema(s['properties']) !== undefined);
  const only = withProps.length === 1 ? withProps[0] : undefined;
  if (only !== undefined) {
    let keys = keysCache.get(only);
    if (keys === undefined) {
      keys = Object.keys(asSchema(only['properties']) ?? {});
      keysCache.set(only, keys);
    }
    return keys;
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of withProps) {
    for (const k of Object.keys(asSchema(s['properties']) ?? {})) {
      if (!seen.has(k)) {
        seen.add(k);
        out.push(k);
      }
    }
  }
  return out;
}

const keysCache = new WeakMap<object, readonly string[]>();

/** True if some applicable schema declares `properties` (a record, not a free-form map). */
export function hasProperties(list: readonly Schema[]): boolean {
  return list.some((s) => asSchema(s['properties']) !== undefined);
}

/** Schemas of the value under `key` of an object. */
export function childSchemas(list: readonly Schema[], key: string): Schema[] {
  const out: Schema[] = [];
  for (const s of list) {
    const props = asSchema(s['properties']);
    const named = asSchema(props?.[key]);
    if (named !== undefined) {
      out.push(named);
      continue;
    }
    const patterns = asSchema(s['patternProperties']);
    let matched = false;
    if (patterns !== undefined) {
      for (const [pattern, sub] of Object.entries(patterns)) {
        const ss = asSchema(sub);
        if (ss !== undefined && patternMatches(pattern, key)) {
          out.push(ss);
          matched = true;
        }
      }
    }
    if (matched) continue;
    const additional = asSchema(s['additionalProperties']);
    if (additional !== undefined) out.push(additional);
  }
  return out;
}

/** Schemas of the items of an array. */
export function itemSchemas(list: readonly Schema[]): Schema[] {
  const out: Schema[] = [];
  for (const s of list) {
    const items = asSchema(s['items']);
    if (items !== undefined) out.push(items);
  }
  return out;
}

/** True if a string at this position may be a color (`common#/$defs/Color` applies). */
export function allowsColor(schemas: readonly Schema[], value: string): boolean {
  return applicable(schemas, value).includes(COLOR);
}
