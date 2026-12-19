/**
 * Data sources seen from the rest of the editor (02 § 2.13): the list fields a repeater can show
 * (02 § 2.6.11), the type of a repeater's `item` for checking and autocomplete in `itemParams`
 * (06 § 6.4), the documents that read a source (for the delete confirmation, 07 § 7.12) and a
 * free name for a new source.
 */
import type { ExprType } from '@hmicraft/expr';
import type { ProjectStore } from '@hmicraft/model';

import { findNode, rootNode } from '../project/nodes';
import { typeOfField, typeOfValue } from './expr-scope';

const ANY: ExprType = { kind: 'any' };

interface FieldLike {
  kind?: string;
  type?: string;
  value?: unknown;
  designValue?: unknown;
  fields?: Record<string, FieldLike>;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A data field that holds a list. */
export interface ListDataPath {
  /** e.g. `data.media.tracks`. */
  path: string;
  /** Items in its design value. */
  count: number;
}

/** Every `value` field of type `list`, nested object fields included, sorted by path. */
export function listDataPaths(store: ProjectStore): ListDataPath[] {
  const out: ListDataPath[] = [];
  const walk = (prefix: string, fields: unknown) => {
    if (!isObj(fields)) return;
    for (const [name, def] of Object.entries(fields)) {
      if (!isObj(def)) continue;
      const path = `${prefix}.${name}`;
      if (def['kind'] === 'object') walk(path, def['fields']);
      else if (def['kind'] === 'value' && def['type'] === 'list') {
        const v = def['designValue'] ?? def['value'];
        out.push({ path, count: Array.isArray(v) ? v.length : 0 });
      }
    }
  };
  for (const d of store.listDocs('data'))
    if (typeof d.data.name === 'string') walk(`data.${d.data.name}`, d.data.fields);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The definition of the data field at `data.<source>.<field>…`, or undefined. */
export function dataFieldAt(store: ProjectStore, path: string): FieldLike | undefined {
  const segs = path.split('.');
  if (segs[0] !== 'data' || segs.length < 3) return undefined;
  const doc = store.listDocs('data').find((d) => d.data.name === segs[1]);
  let fields: unknown = doc?.data.fields;
  let def: FieldLike | undefined;
  for (const seg of segs.slice(2)) {
    if (!isObj(fields) || !isObj(fields[seg])) return undefined;
    def = fields[seg] as FieldLike;
    fields = def.fields;
  }
  return def;
}

/** A plain data path in a binding: `data.media.tracks` (identifiers and dots only). */
const DATA_PATH = /^\s*(data(?:\.[A-Za-z_][A-Za-z0-9_]*)+)\s*$/;

/**
 * The type of `item` in a repeater's `itemParams` and `itemKey` (02 § 2.6.11): the element type
 * of its `items`, when they are a literal list or bound to a plain data path; `any` otherwise.
 */
export function repeaterItemType(store: ProjectStore, docId: string, nodeId: string): ExprType {
  const node = findNode(rootNode(store.getDoc(docId)), nodeId)?.node;
  const items = node?.props?.['items'];
  let list: ExprType | undefined;
  if (Array.isArray(items)) list = typeOfValue(items);
  else if (isObj(items) && typeof items['$bind'] === 'string') {
    const m = DATA_PATH.exec(items['$bind']);
    const def = m?.[1] !== undefined ? dataFieldAt(store, m[1]) : undefined;
    if (def !== undefined) list = typeOfField(def);
  }
  return list?.kind === 'list' ? list.of : ANY;
}

/** Names of the documents whose expressions or paths mention `data.<name>` (or `data['name']`). */
export function dataSourceUsers(store: ProjectStore, name: string): string[] {
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\bdata(\\.${esc}\\b|\\[\\\\?['"]${esc}\\\\?['"]\\])`);
  return store
    .listDocs()
    .filter((d) => d.kind !== 'data' && re.test(JSON.stringify(d.data)))
    .map((d) => (typeof d.data.name === 'string' ? d.data.name : d.path));
}

/** A data source name not used yet: `base`, `base2`, `base3`… */
export function freeDataSourceName(store: ProjectStore, base = 'data'): string {
  const taken = new Set(store.listDocs('data').map((d) => d.data.name));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}
