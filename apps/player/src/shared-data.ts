/**
 * What two projects on the displays of one vehicle have in common (in-vehicle view, 07 § 7.15): data
 * fields with the same path and type. As behind one bus, both show the same values.
 */
import type { BundleDocument } from '@hmicraft/schema';

type Json = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Values that are copied from display to display; lists and objects go over when they are written. */
const SCALARS = new Set(['number', 'integer', 'boolean', 'string', 'color']);

const typeOf = (field: Json): string =>
  typeof field['type'] === 'string' ? field['type'] : 'number';

/** The fields of a bundle that hold values, by path (`data.vehicle.speed`), with their types. */
export function fieldTypes(bundle: BundleDocument): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (fields: unknown, path: string): void => {
    if (!isRecord(fields)) return;
    for (const [name, field] of Object.entries(fields)) {
      if (!isRecord(field)) continue;
      if (field['kind'] === 'object') walk(field['fields'], `${path}.${name}`);
      else out.set(`${path}.${name}`, typeOf(field));
    }
  };
  for (const doc of bundle.documents as unknown as readonly unknown[]) {
    if (isRecord(doc) && doc['format'] === 'hmicraft.data' && typeof doc['name'] === 'string')
      walk(doc['fields'], `data.${doc['name']}`);
  }
  return out;
}

export interface SharedFields {
  /** Copied in every frame. */
  values: string[];
  /** Every shared field: what one project writes, the other gets. */
  all: ReadonlySet<string>;
}

export function sharedFields(first: BundleDocument, other: BundleDocument): SharedFields {
  const [a, b] = [fieldTypes(first), fieldTypes(other)];
  const numeric = (t: string): string => (t === 'integer' ? 'number' : t);
  const all = [...b].flatMap(([path, type]) => {
    const own = a.get(path);
    return own !== undefined && numeric(own) === numeric(type) ? [path] : [];
  });
  return { values: all.filter((p) => SCALARS.has(b.get(p) ?? '')), all: new Set(all) };
}

/** Whether a written path belongs to a shared field, or lies in one. */
export function isShared(shared: SharedFields, path: string): boolean {
  if (shared.all.has(path)) return true;
  for (let i = path.lastIndexOf('.'); i > 0; i = path.lastIndexOf('.', i - 1))
    if (shared.all.has(path.slice(0, i))) return true;
  return false;
}

/** A bundle that takes these fields from outside: it has no waves and recordings of its own for them. */
export function following(bundle: BundleDocument, paths: readonly string[]): BundleDocument {
  const taken = new Set(paths);
  const walk = (fields: unknown, path: string): unknown => {
    if (!isRecord(fields)) return fields;
    return Object.fromEntries(
      Object.entries(fields).map(([name, field]) => {
        const at = `${path}.${name}`;
        if (!isRecord(field)) return [name, field];
        if (field['kind'] === 'object')
          return [name, { ...field, fields: walk(field['fields'], at) }];
        if (!taken.has(at) || (field['kind'] === 'value' && field['can'] === undefined))
          return [name, field];
        const type = typeOf(field);
        const none = type === 'boolean' ? false : type === 'string' ? '' : 0;
        const value = field['value'] ?? field['designValue'] ?? field['min'] ?? none;
        return [name, { kind: 'value', type, value }];
      }),
    );
  };
  const documents = (bundle.documents as unknown as readonly unknown[]).map((doc) =>
    isRecord(doc) && doc['format'] === 'hmicraft.data' && typeof doc['name'] === 'string'
      ? { ...doc, fields: walk(doc['fields'], `data.${doc['name']}`) }
      : doc,
  );
  return { ...bundle, documents: documents as unknown as BundleDocument['documents'] };
}
