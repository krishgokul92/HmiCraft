/**
 * The CAN signal catalogs of a project (02 § 2.13.1), as the CAN tab and the import picker read
 * them: each data source's messages, and which field each signal feeds.
 */
import { canLinksOf, type CanMessageDef } from '@hmicraft/model';

/** The part of the project store these helpers read. */
export interface CatalogStore {
  listDocs(kind: 'data'): readonly { id: string; data: Readonly<Record<string, unknown>> }[];
}

export interface CatalogMessage {
  /** The data source's id and name (`data.<source>`). */
  docId: string;
  source: string;
  def: CanMessageDef;
  /** Signal name → the data path of the field it feeds (`data.vehicle.speed`). */
  fields: ReadonlyMap<string, string>;
}

export interface ProjectCatalog {
  messages: readonly CatalogMessage[];
  /** The message a frame belongs to, by `messageKey`. */
  byKey: ReadonlyMap<string, CatalogMessage>;
}

/** A frame's id as a key: `s291` (standard) or `x419369524` (extended). */
export const messageKey = (id: number, extended: boolean | undefined): string =>
  `${extended === true ? 'x' : 's'}${id}`;

/** An id as the tab shows it: `0x123`, `0x18FFFEFE`. */
export const idText = (id: number): string => `0x${id.toString(16).toUpperCase()}`;

function messagesOf(data: Readonly<Record<string, unknown>>): CanMessageDef[] {
  const can = data['can'];
  if (typeof can !== 'object' || can === null) return [];
  const list = (can as { messages?: unknown }).messages;
  return Array.isArray(list) ? (list as CanMessageDef[]).filter((m) => typeof m === 'object') : [];
}

/** True when any data source has a CAN catalog. */
export function hasCanCatalog(store: CatalogStore): boolean {
  return store.listDocs('data').some((d) => messagesOf(d.data).length > 0);
}

export function projectCatalog(store: CatalogStore): ProjectCatalog {
  const messages: CatalogMessage[] = [];
  const byKey = new Map<string, CatalogMessage>();
  for (const doc of store.listDocs('data')) {
    const source = typeof doc.data['name'] === 'string' ? doc.data['name'] : doc.id;
    const links = canLinksOf(doc.data as Parameters<typeof canLinksOf>[0]);
    for (const def of messagesOf(doc.data)) {
      const fields = new Map<string, string>();
      for (const [path, link] of links)
        if (link.message === def.name && !fields.has(link.signal))
          fields.set(link.signal, `data.${source}.${path}`);
      const m: CatalogMessage = { docId: doc.id, source, def, fields };
      messages.push(m);
      const key = messageKey(def.id, def.extended);
      if (!byKey.has(key)) byKey.set(key, m);
    }
  }
  return { messages, byKey };
}
