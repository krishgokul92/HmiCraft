/** Cached per-type prop metadata from props.json (via @hmicraft/schema). */
import { getNodeProps, getNodeTypeDef, getPropDef, type ResolvedPropDef } from '@hmicraft/schema';

/** Prop metadata of one node type. */
export interface TypeInfo {
  readonly type: string;
  readonly known: boolean;
  readonly dimension: '2d' | '3d' | undefined;
  /** Named prop → position in canonical order (04 § 4.4 rule 2). */
  readonly order: ReadonlyMap<string, number>;
  readonly props: ReadonlyMap<string, ResolvedPropDef>;
  /** Node fields (`component`, `params`, …) with their defaults and required flags. */
  readonly fields: ReadonlyMap<string, { default: unknown; required: boolean; docKind?: string }>;
  readonly container: boolean;
}

const cache = new Map<string, TypeInfo>();

/** Metadata of a node type; `known: false` for unknown types. */
export function typeInfo(type: string): TypeInfo {
  let info = cache.get(type);
  if (info !== undefined) return info;
  const def = getNodeTypeDef(type);
  const props = new Map<string, ResolvedPropDef>();
  const order = new Map<string, number>();
  getNodeProps(type).forEach((p, i) => {
    props.set(p.name, p);
    order.set(p.name, i);
  });
  const fields = new Map<string, { default: unknown; required: boolean; docKind?: string }>();
  for (const [name, f] of Object.entries(def?.fields ?? {})) {
    const entry: { default: unknown; required: boolean; docKind?: string } = {
      default: f.default,
      required: f.required === true,
    };
    if (typeof f.docKind === 'string') entry.docKind = f.docKind;
    fields.set(name, entry);
  }
  info = {
    type,
    known: def !== undefined,
    dimension: def?.dimension,
    order,
    props,
    fields,
    container: def?.container === true,
  };
  cache.set(type, info);
  return info;
}

const keyedCache = new Map<string, ResolvedPropDef | null>();

/** Definition of a named or keyed prop (`material.Paint.baseColor`), or undefined. */
export function propDef(type: string, prop: string): ResolvedPropDef | undefined {
  const named = typeInfo(type).props.get(prop);
  if (named !== undefined) return named;
  const key = `${type}\u0000${prop}`;
  let keyed = keyedCache.get(key);
  if (keyed === undefined) {
    keyed = getPropDef(type, prop) ?? null;
    keyedCache.set(key, keyed);
  }
  return keyed ?? undefined;
}

const GEOMETRY_2D = new Set([
  'x',
  'y',
  'width',
  'height',
  'minWidth',
  'minHeight',
  'maxWidth',
  'maxHeight',
  'padding',
  'gap',
]);

/**
 * True for geometry props, rounded to 2 decimals (04 § 4.4 rule 4): x, y, width, height, min*,
 * max*, padding, gap in 2D; position (also part overrides' position) in 3D. With an unknown type,
 * the prop name alone decides.
 */
export function isGeometryProp(type: string | undefined, prop: string): boolean {
  const dim = type === undefined ? undefined : typeInfo(type).dimension;
  const is2d = GEOMETRY_2D.has(prop);
  const is3d = prop === 'position' || (prop.startsWith('part.') && prop.endsWith('.position'));
  if (dim === '2d') return is2d;
  if (dim === '3d') return is3d;
  return is2d || is3d;
}
