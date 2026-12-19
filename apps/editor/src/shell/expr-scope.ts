/**
 * The expression scope of an editing site (06 § 6.4) as `@hmicraft/expr` types, for checking
 * and autocomplete (06 § 6.8): the data tree with field types, the document's params, its state
 * groups (with their state names), node names, themes and locales, `event.*` for a trigger's
 * event, and the string table for `t('…')`.
 */
import {
  FIXED_ROOT_TYPES,
  check,
  complete,
  eventPayloadType,
  exprTypeOfProp,
  type CheckEnv,
  type ExprType,
} from '@hmicraft/expr';
import type { ProjectStore } from '@hmicraft/model';
import type { PropertyType } from '@hmicraft/schema';

import { rootNode, walk } from '../project/nodes';
import type { ExprServices } from '../ui/ExprInput';

const ANY: ExprType = { kind: 'any' };

/** Type of a JSON value, inferring list element and object field types from the data itself. */
export function typeOfValue(v: unknown): ExprType {
  if (v === null || v === undefined) return ANY;
  if (typeof v === 'number') return { kind: 'number' };
  if (typeof v === 'string') return { kind: 'string' };
  if (typeof v === 'boolean') return { kind: 'boolean' };
  if (Array.isArray(v)) return { kind: 'list', of: v.length > 0 ? typeOfValue(v[0]) : ANY };
  if (typeof v === 'object') {
    const fields: Record<string, ExprType> = {};
    for (const [k, x] of Object.entries(v)) fields[k] = typeOfValue(x);
    return { kind: 'object', fields };
  }
  return ANY;
}

interface FieldDef {
  type?: string;
  value?: unknown;
  designValue?: unknown;
  fields?: Record<string, FieldDef>;
}

/** Type of a data field definition (02 § 2.13). */
export function typeOfField(def: FieldDef): ExprType {
  if (def.fields) {
    const fields: Record<string, ExprType> = {};
    for (const [k, f] of Object.entries(def.fields)) fields[k] = typeOfField(f);
    return { kind: 'object', fields };
  }
  switch (def.type) {
    case 'number':
    case 'integer':
      return { kind: 'number' };
    case 'string':
      return { kind: 'string' };
    case 'boolean':
      return { kind: 'boolean' };
    case 'color':
      return { kind: 'color' };
    default: {
      const sample = def.value ?? def.designValue;
      if (def.type === 'list')
        return sample === undefined ? { kind: 'list', of: ANY } : typeOfValue(sample);
      if (def.type === 'object')
        return sample === undefined ? { kind: 'object', fields: null } : typeOfValue(sample);
      return sample === undefined ? ANY : typeOfValue(sample);
    }
  }
}

export interface ScopeSite {
  docId: string;
  /** A trigger's event: `event.*` gets its payload (03 § 3.1). */
  event?: string;
  /** Custom event args (component `events[].args`) when the event is a custom one. */
  eventArgs?: Readonly<Record<string, ExprType>>;
  /** Inside a repeater template's `itemParams`/`itemKey`: `item` and `index` exist. */
  item?: ExprType;
  /** Prop type the result is assigned to (06 § 6.6). */
  expectedPropType?: string;
}

function stringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/** Builds the check/complete environment of a site. */
export function scopeEnv(store: ProjectStore, site: ScopeSite): CheckEnv {
  const doc = store.getDoc(site.docId);
  const project = store.listDocs('project')[0]?.data ?? {};

  const data: Record<string, ExprType> = {};
  for (const d of store.listDocs('data')) {
    const name = typeof d.data.name === 'string' ? d.data.name : d.id;
    data[name] = typeOfField({ fields: (d.data.fields ?? {}) as Record<string, FieldDef> });
  }

  const params: Record<string, ExprType> = {};
  const declared = doc?.data.params;
  if (declared && typeof declared === 'object' && !Array.isArray(declared)) {
    for (const [k, p] of Object.entries(
      declared as Record<string, { type?: string; values?: string[] }>,
    )) {
      params[k] = p.type
        ? exprTypeOfProp({
            type: p.type as PropertyType,
            ...(p.values ? { values: p.values } : {}),
          })
        : ANY;
    }
  }

  const state: Record<string, ExprType> = {};
  if (Array.isArray(doc?.data.stateGroups)) {
    for (const g of doc.data.stateGroups as { name: string; states: { name: string }[] }[])
      state[g.name] = { kind: 'string', values: g.states.map((s) => s.name) };
  }

  const nodes: Record<string, ExprType> = {};
  const root = rootNode(doc);
  if (root) for (const h of walk(root)) nodes[h.node.name] = { kind: 'object', fields: null };

  const themes = stringList(project.themes);
  const locales = stringList(project.locales);
  const roots: Record<string, ExprType> = {
    ...FIXED_ROOT_TYPES,
    data: { kind: 'object', fields: data },
    param: { kind: 'object', fields: params },
    state: { kind: 'object', fields: state },
    nodes: { kind: 'object', fields: nodes },
    self: { kind: 'object', fields: null },
    parent: { kind: 'object', fields: null },
    theme: themes.length > 0 ? { kind: 'string', values: themes } : { kind: 'string' },
    locale: locales.length > 0 ? { kind: 'string', values: locales } : { kind: 'string' },
  };
  if (site.item) {
    roots.item = site.item;
    roots.index = { kind: 'number' };
  }
  if (site.event !== undefined) {
    roots.event = eventPayloadType(site.event, site.eventArgs ? { args: site.eventArgs } : {});
  }

  const env: CheckEnv = { roots };
  if (site.expectedPropType)
    env.expected = exprTypeOfProp({ type: site.expectedPropType as PropertyType });
  const defaultLocale =
    typeof project.defaultLocale === 'string' ? project.defaultLocale : locales[0];
  const strings = defaultLocale
    ? store.getDoc(`strings:${defaultLocale}`)?.data.strings
    : undefined;
  if (strings && typeof strings === 'object') env.strings = strings as Record<string, string>;
  return env;
}

/** Completion and diagnostics for an `ExprInput` at a site. */
export function exprServices(store: ProjectStore, site: ScopeSite): ExprServices {
  let cached: CheckEnv | null = null;
  const env = () => (cached ??= scopeEnv(store, site));
  return {
    complete: (source, offset) => complete(source, offset, env()),
    diagnostics: (source) =>
      source.trim() === ''
        ? []
        : check(source, env()).map((d) => ({
            from: d.start,
            to: d.end,
            message: d.message,
          })),
  };
}
