/**
 * Documents of a loaded bundle (04 § 4.8), addressable by document id. Ids follow
 * `@hmicraft/model`'s `DocId`: a document's own `id`, `tokens` for `themes/tokens.json` and
 * `strings:<locale>` for a strings document.
 */
import type { BundleDocument } from '@hmicraft/schema';

import type { BundleAsset as BackendAsset } from './backend';
import type { TokenTable } from './values';
import { isPlainObject } from './values';

/** Document id of the tokens document. */
export const TOKENS_DOC_ID = 'tokens';

/** Document id of a locale's strings document. */
export function stringsDocId(locale: string): string {
  return `strings:${locale}`;
}

/** Document id of a document by its `format`, or null if it has none. */
export function docIdOf(doc: unknown): string | null {
  if (!isPlainObject(doc)) return null;
  switch (doc['format']) {
    case 'hmicraft.tokens':
      return TOKENS_DOC_ID;
    case 'hmicraft.strings':
      return typeof doc['locale'] === 'string' ? stringsDocId(doc['locale']) : null;
    case 'hmicraft.project':
    case 'hmicraft.screen':
    case 'hmicraft.component':
    case 'hmicraft.scene3d':
    case 'hmicraft.data':
      return typeof doc['id'] === 'string' ? doc['id'] : null;
    default:
      return null;
  }
}

/** A document as stored by the player: plain immutable JSON. */
export type DocData = Readonly<Record<string, unknown>>;

/** The documents and assets of a bundle, updated by hot reload (08 § 8.3). */
export class BundleIndex {
  project: DocData;
  private assetList: readonly BackendAsset[];
  private readonly docs = new Map<string, DocData>();

  /** Indexes a bundle. Documents without a usable id are skipped. */
  constructor(bundle: BundleDocument) {
    const b: unknown = bundle;
    if (!isPlainObject(b) || !isPlainObject(b['project'])) {
      throw new Error('Bundle has no project document');
    }
    this.project = b['project'];
    const docs = Array.isArray(b['documents']) ? (b['documents'] as unknown[]) : [];
    for (const doc of docs) {
      const id = docIdOf(doc);
      // 04 § 4.1: with duplicate ids the first document wins.
      if (id !== null && isPlainObject(doc) && !this.docs.has(id)) this.docs.set(id, doc);
    }
    const assets = Array.isArray(b['assets']) ? (b['assets'] as unknown[]) : [];
    this.assetList = assets.flatMap((a): BackendAsset[] => {
      if (!isPlainObject(a) || typeof a['id'] !== 'string' || typeof a['url'] !== 'string') {
        return [];
      }
      const kind = a['kind'];
      if (
        kind !== 'image' &&
        kind !== 'font' &&
        kind !== 'model' &&
        kind !== 'environment' &&
        kind !== 'data'
      ) {
        return [];
      }
      const meta = isPlainObject(a['meta']) ? a['meta'] : {};
      return [{ id: a['id'], kind, url: a['url'], meta }];
    });
  }

  /** The assets of the bundle (04 § 4.8), with the newest version of each reloaded one. */
  get assets(): readonly BackendAsset[] {
    return this.assetList;
  }

  /** Replaces the asset with the same id (hot reload, 08 § 8.3), or adds it at the end. */
  setAsset(asset: BackendAsset): void {
    const i = this.assetList.findIndex((a) => a.id === asset.id);
    this.assetList =
      i < 0 ? [...this.assetList, asset] : this.assetList.map((a, j) => (j === i ? asset : a));
  }

  /** The project's id. */
  get projectId(): string {
    const id = this.project['id'];
    return typeof id === 'string' ? id : '';
  }

  /** A document by id (not the project), or undefined. */
  get(id: string): DocData | undefined {
    return this.docs.get(id);
  }

  /** Documents of one `format`, sorted by id (a stable order, 05 § 5.15). */
  ofFormat(format: string): DocData[] {
    const out: DocData[] = [];
    for (const [id, doc] of this.docs) if (doc['format'] === format && id !== '') out.push(doc);
    return out.sort((a, b) => (String(a['id']) < String(b['id']) ? -1 : 1));
  }

  /** Adds or replaces a document. */
  set(id: string, doc: DocData): void {
    this.docs.set(id, doc);
  }

  /** Removes a document. */
  delete(id: string): void {
    this.docs.delete(id);
  }

  /** Token definitions of the tokens document, or an empty table. */
  tokens(): TokenTable {
    const doc = this.docs.get(TOKENS_DOC_ID);
    const tokens = doc?.['tokens'];
    return isPlainObject(tokens) ? tokens : {};
  }

  /** Strings of a locale, or an empty table. Non-string entries are ignored. */
  strings(locale: string): Readonly<Record<string, string>> {
    const doc = this.docs.get(stringsDocId(locale));
    const strings = doc?.['strings'];
    if (!isPlainObject(strings)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(strings)) if (typeof v === 'string') out[k] = v;
    return out;
  }

  /** A string field of the project, or undefined. */
  projectString(key: string): string | undefined {
    const v = this.project[key];
    return typeof v === 'string' ? v : undefined;
  }

  /** A string-list field of the project. */
  projectList(key: string): readonly string[] {
    const v = this.project[key];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }
}
