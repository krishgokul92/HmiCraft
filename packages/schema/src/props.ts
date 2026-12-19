import type {
  BehaviorDef,
  Interpolation,
  NodeTypeDef,
  ObjectDefaultsDef,
  PropDef,
  PropsFile,
} from './generated/types';

/** Where a resolved prop comes from. */
export type PropSource = 'group' | 'own' | 'behavior' | 'keyed';

/** A prop definition resolved for one node type (type-specific default overrides applied). */
export type ResolvedPropDef = PropDef & {
  /** Prop key as stored in `props`. */
  readonly name: string;
  readonly source: PropSource;
  /** Prop group, behavior or keyed family the prop comes from. */
  readonly origin?: string;
};

/** Node type definition, or undefined for an unknown type. */
export function nodeTypeDefIn(file: PropsFile, nodeType: string): NodeTypeDef | undefined {
  return Object.hasOwn(file.nodeTypes, nodeType) ? file.nodeTypes[nodeType] : undefined;
}

/** Behaviors that may be put on a node type, in props.json order. */
export function behaviorsForIn(file: PropsFile, nodeType: string): [string, BehaviorDef][] {
  const typeDef = nodeTypeDefIn(file, nodeType);
  if (typeDef === undefined) return [];
  return Object.entries(file.behaviors).filter(
    ([, b]) =>
      b.dimension === typeDef.dimension &&
      (b.nodeTypes === undefined || b.nodeTypes.includes(nodeType)),
  );
}

/**
 * All named props of a node type in canonical order (04 § 4.4): shared groups, then the type's
 * own props, then behavior-owned props. Keyed override props are not listed.
 */
export function listNodePropsIn(file: PropsFile, nodeType: string): ResolvedPropDef[] {
  const typeDef = nodeTypeDefIn(file, nodeType);
  if (typeDef === undefined) return [];
  const overrides = (typeDef.defaults ?? {}) as Record<string, unknown>;
  const out: ResolvedPropDef[] = [];
  const add = (name: string, def: PropDef, source: PropSource, origin?: string): void => {
    const withDefault = Object.hasOwn(overrides, name) ? { ...def, default: overrides[name] } : def;
    out.push(
      origin === undefined
        ? { ...withDefault, name, source }
        : { ...withDefault, name, source, origin },
    );
  };
  for (const group of typeDef.propGroups ?? []) {
    const groupDef = file.propGroups[group];
    if (groupDef === undefined) continue;
    for (const [name, def] of Object.entries(groupDef.props)) add(name, def, 'group', group);
  }
  for (const [name, def] of Object.entries(typeDef.props)) add(name, def, 'own');
  for (const [behavior, b] of behaviorsForIn(file, nodeType)) {
    for (const [name, def] of Object.entries(b.props ?? {})) add(name, def, 'behavior', behavior);
  }
  return out;
}

/** Resolves a prop key (named or keyed, e.g. `material.Paint.baseColor`) for a node type. */
export function getPropDefIn(
  file: PropsFile,
  nodeType: string,
  prop: string,
): ResolvedPropDef | undefined {
  const named = listNodePropsIn(file, nodeType).find((p) => p.name === prop);
  if (named !== undefined) return named;
  const typeDef = nodeTypeDefIn(file, nodeType);
  for (const family of typeDef?.keyedProps ?? []) {
    const familyDef = file.keyedProps[family];
    if (familyDef === undefined || !prop.startsWith(`${familyDef.prefix}.`)) continue;
    const lastDot = prop.lastIndexOf('.');
    if (lastDot <= familyDef.prefix.length + 1) continue;
    const param = prop.slice(lastDot + 1);
    const def = Object.hasOwn(familyDef.params, param) ? familyDef.params[param] : undefined;
    if (def !== undefined) return { ...def, name: prop, source: 'keyed', origin: family };
  }
  return undefined;
}

/** Interpolation of a prop: its own override, else its property type's rule (02 § 2.2). */
export function interpolationOfIn(file: PropsFile, def: PropDef): Interpolation {
  return def.interpolation ?? file.propertyTypes[def.type]?.interpolation ?? 'switch';
}

/** Default values of an object kind from props.json `objectDefaults`. */
export function objectDefaultsIn(
  file: PropsFile,
  name: string,
): Record<string, unknown> | undefined {
  const def: ObjectDefaultsDef | undefined = Object.hasOwn(file.objectDefaults, name)
    ? file.objectDefaults[name]
    : undefined;
  if (def === undefined) return undefined;
  return Object.fromEntries(Object.entries(def.fields).map(([k, v]) => [k, v.default]));
}

/** Default values of a behavior's configuration fields. */
export function behaviorDefaultsIn(
  file: PropsFile,
  name: string,
): Record<string, unknown> | undefined {
  const def = Object.hasOwn(file.behaviors, name) ? file.behaviors[name] : undefined;
  if (def === undefined) return undefined;
  return Object.fromEntries(Object.entries(def.fields).map(([k, v]) => [k, v.default]));
}
