/**
 * Packages of documents only, for the native logic in the editor (Docs/plans/native-engine.md,
 * stage 7): the editor's bundle as the engine reads it, at once and without preparing pictures,
 * fonts and models, which the editor's drawing loads itself. Data assets (CSV) come along when
 * their text is at hand.
 *
 * One packer belongs to one running logic: texts and expressions keep their numbers from one
 * package to the next, so the values the logic made of an earlier package stay valid when a
 * changed project arrives as a new package.
 */
import { writeData } from './data';
import { DOCUMENT_KINDS, ValueWriter, type Json } from './documents';
import { writeMessages, type Language } from './messages';
import { buildPackage, type Section } from './package';
import { ExpressionTable, TextTable } from './tables';
import { Writer } from './writer';

type JsonObject = Readonly<Record<string, Json>>;

/** What the packer reads of a bundle (`BundleDocument` of `@hmicraft/schema`). */
export interface DocumentBundle {
  project: Readonly<Record<string, unknown>>;
  documents: readonly Readonly<Record<string, unknown>>[];
  assets: readonly { id: string; kind: string; meta?: Readonly<Record<string, unknown>> }[];
}

/** Asset kinds by their number in the file (as `pack.ts`). */
const ASSET_KINDS = ['image', 'font', 'model', 'environment', 'data'] as const;
/** Fields of an asset's meta that are no settings (as `pack.ts`). */
const NOT_SETTINGS = new Set(['id', 'kind', 'stats', 'format', 'formatVersion', 'editor']);

const isObject = (v: unknown): v is JsonObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The kind number of a document by its `format`, or -1 for one the engine does not read. */
function kindOf(doc: Readonly<Record<string, unknown>>): number {
  const format = doc['format'];
  if (typeof format !== 'string' || !format.startsWith('hmicraft.')) return -1;
  return (DOCUMENT_KINDS as readonly string[]).indexOf(format.slice('hmicraft.'.length));
}

export class DocumentPacker {
  private readonly texts = new TextTable();
  private readonly expressions = new ExpressionTable(this.texts);
  private readonly values = new ValueWriter(this.texts, this.expressions);
  /**
   * What earlier packs made, kept while its sources stay the same objects: a document's bytes, the
   * tables while nothing was added to them, the messages and assets, and the hashes. Texts and
   * expressions keep their numbers, so these bytes stay right.
   */
  private readonly bodies = new WeakMap<object, Uint8Array>();
  private readonly hashes = new WeakMap<Uint8Array, bigint>();
  private textSection: { count: number; bytes: Uint8Array } | null = null;
  private codeSection: { count: number; bytes: Uint8Array } | null = null;
  private messageSection: { docs: readonly object[]; bytes: Uint8Array } | null = null;
  private assetSection: {
    assets: DocumentBundle['assets'];
    csv: readonly (string | null)[];
    bytes: Uint8Array;
    data: readonly Section[];
    errors: ReadonlyMap<string, string>;
  } | null = null;

  /** Why the CSV of a data asset is not in the last package (it could not be read), if so. */
  dataError(id: string): string | undefined {
    return this.assetSection?.errors.get(id);
  }

  /** `hash`: the 64-bit hash of a section, as the engine checks it. */
  constructor(private readonly hash: (bytes: Uint8Array) => bigint) {}

  private hashOf(bytes: Uint8Array): bigint {
    let h = this.hashes.get(bytes);
    if (h === undefined) {
      h = this.hash(bytes);
      this.hashes.set(bytes, h);
    }
    return h;
  }

  /**
   * The bundle as a package. `csv` gives the text of a data asset, or null where it is not at hand
   * (the asset then has no table). Throws `TooDeepError` for values nested too deep.
   */
  pack(bundle: DocumentBundle, csv: (id: string) => string | null = () => null): Uint8Array {
    const docs = new Writer();
    const all = [bundle.project, ...bundle.documents].filter((d) => kindOf(d) >= 0);
    docs.v(all.length);
    for (const doc of all) {
      let body = this.bodies.get(doc);
      if (body === undefined) {
        const w = new Writer();
        this.values.document(w, doc as JsonObject);
        body = w.finish();
        this.bodies.set(doc, body);
      }
      docs.u8(kindOf(doc));
      docs.v(body.length);
      docs.bytes(body);
    }

    const strings = bundle.documents.filter((d) => d['format'] === 'hmicraft.strings');
    const known = this.messageSection;
    if (
      known === null ||
      known.docs.length !== strings.length ||
      known.docs.some((d, i) => d !== strings[i])
    ) {
      const languages: Language[] = strings.map((d) => ({
        locale: String(d['locale']),
        strings: Object.fromEntries(
          Object.entries(isObject(d['strings']) ? d['strings'] : {}).filter(
            (e): e is [string, string] => typeof e[1] === 'string',
          ),
        ),
      }));
      const messages = new Writer();
      writeMessages(messages, languages, this.texts);
      this.messageSection = { docs: strings, bytes: messages.finish() };
    }

    const texts = bundle.assets.map((a) => (a.kind === 'data' ? csv(a.id) : null));
    const assetsKnown = this.assetSection;
    if (
      assetsKnown === null ||
      assetsKnown.assets !== bundle.assets ||
      assetsKnown.csv.some((t, i) => t !== texts[i])
    ) {
      const data: Section[] = [];
      const errors = new Map<string, string>();
      const assets = new Writer();
      assets.v(bundle.assets.length);
      bundle.assets.forEach((asset, i) => {
        const kind = ASSET_KINDS.indexOf(asset.kind as (typeof ASSET_KINDS)[number]);
        const settings = Object.fromEntries(
          Object.entries(asset.meta ?? {}).filter(([k]) => !NOT_SETTINGS.has(k)),
        ) as Record<string, Json>;
        const sections: number[] = [];
        const text = texts[i] ?? null;
        if (asset.kind === 'data' && text !== null) {
          const r = writeData(text, this.texts);
          if (r.ok) {
            sections.push(data.length);
            data.push({ kind: 'DATA', number: data.length, data: r.section });
          } else {
            errors.set(asset.id, r.error);
          }
        }
        assets.v(this.texts.add(asset.id));
        assets.u8(kind < 0 ? ASSET_KINDS.indexOf('image') : kind);
        assets.v(sections.length);
        for (const s of sections) assets.v(s);
        this.values.plain(assets, settings);
      });
      this.assetSection = {
        assets: bundle.assets,
        csv: texts,
        bytes: assets.finish(),
        data,
        errors,
      };
    }

    // The tables come last into being and first in the file; built again only when they grew.
    if (this.textSection === null || this.textSection.count !== this.texts.size) {
      this.textSection = { count: this.texts.size, bytes: this.texts.build() };
    }
    const programs = this.expressions.sources.length;
    if (this.codeSection === null || this.codeSection.count !== programs) {
      this.codeSection = { count: programs, bytes: this.expressions.build() };
    }
    const head: Section[] = [
      { kind: 'TEXT', number: 0, data: this.textSection.bytes },
      { kind: 'CODE', number: 0, data: this.codeSection.bytes },
      { kind: 'DOCS', number: 0, data: docs.finish() },
      { kind: 'MSGS', number: 0, data: this.messageSection!.bytes },
      { kind: 'ASET', number: 0, data: this.assetSection!.bytes },
    ];
    return buildPackage([...head, ...this.assetSection!.data], (b) => this.hashOf(b));
  }
}
