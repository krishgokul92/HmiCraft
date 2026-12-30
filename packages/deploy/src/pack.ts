/**
 * Packs a project for the native engine (12): documents, expressions and texts, and every asset in
 * the form the engine uses it. Runs in the editor and in Node; what differs between the two comes
 * from a `DeployHost`. The same project and options always give the same bytes.
 */
import { deliveredData, deliveredProject, type Doc, type ProjectSnapshot } from '@hmicraft/model';

import { prepareAsset } from './assets';
import { writeData } from './data';
import { DOCUMENT_KINDS, TooDeepError, ValueWriter, type Json } from './documents';
import { fontCharacters, unpackFont, type Decompress } from './fonts';
import { writeMessages, type Language } from './messages';
import type { ModelDecoders } from './model';
import { buildPackage, type Section, type SectionKind } from './package';
import type { Panorama, Pixels, Prepare } from './prepare';
import { ExpressionTable, TextTable } from './tables';
import { Writer } from './writer';

/** What the packer needs from the program it runs in. */
export interface DeployHost {
  /** The bytes of a file of the project, or null if there is none. */
  read(path: string): Promise<Uint8Array | null>;
  decompress: Decompress;
  /** Pictures, light and hashes (`loadPrepare`). */
  prepare: Prepare;
  /** The font for texts and characters that the project's fonts do not cover. */
  defaultFont(): Promise<Uint8Array>;
  /** Draws a vector picture `scale` times as large as its natural size. Only where a browser is. */
  rasterizeSvg?(
    svg: Uint8Array,
    scale: (naturalWidth: number, naturalHeight: number) => number,
  ): Promise<{ pixels: Pixels; naturalWidth: number; naturalHeight: number } | null>;
  /** Reads a picture format that `prepare` does not know (WebP). */
  decodePicture?(bytes: Uint8Array): Promise<Pixels | null>;
  /** Reads an environment that is not a `.hdr` file (OpenEXR, KTX2). */
  decodePanorama?(bytes: Uint8Array, path: string): Promise<Panorama | null>;
  modelDecoders?: ModelDecoders;
}

export interface PackOptions {
  /** `exact` keeps every pixel, `auto` lets pictures be compressed for the graphics chip. */
  pictures?: 'exact' | 'auto';
  /**
   * Whose external feeds (08 § 8.5) the program may connect, by their data document. Without it
   * none: the package then holds no feed's address.
   */
  feeds?: boolean | ((dataDocId: string) => boolean);
}

export interface PackProblem {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  /** The file it is about. */
  file?: string;
}

/** What became of an asset. */
export interface PackedAsset {
  id: string;
  kind: string;
  file: string;
  /** Bytes of the file and of its sections. */
  before: number;
  after: number;
}

export interface PackReport {
  problems: PackProblem[];
  sections: { kind: SectionKind; count: number; bytes: number }[];
  assets: PackedAsset[];
  /** The source of each compiled expression, for messages. */
  expressions: string[];
}

export type PackResult =
  { ok: true; bytes: Uint8Array; report: PackReport } | { ok: false; problems: PackProblem[] };

/** Asset kinds by their number in the file. */
const ASSET_KINDS = ['image', 'font', 'model', 'environment', 'data'] as const;
const DEFAULT_FONT_ID = 'default-font';
/** The family of texts that name none (02 § 2.6.9). */
const DEFAULT_FONT_FAMILY = 'Inter';
/** Largest side of a drawn vector picture, px. */
const MAX_VECTOR_SIDE = 4096;

/** Part of every browser and of Node, but not of the language's own library. */
declare const TextDecoder: new () => { decode(bytes: Uint8Array): string };
const text = new TextDecoder();

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const isObject = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Calls `visit` for every node of a document. */
function eachNode(doc: Doc, visit: (node: Readonly<Record<string, unknown>>) => void): void {
  const walk = (node: unknown): void => {
    if (!isObject(node)) return;
    visit(node);
    const children = node['children'];
    if (Array.isArray(children)) children.forEach(walk);
  };
  walk(doc.data['root']);
}

class Packer {
  private readonly texts = new TextTable();
  private readonly expressions = new ExpressionTable(this.texts);
  private readonly values = new ValueWriter(this.texts, this.expressions);
  private readonly sections: Section[] = [];
  private readonly counts = new Map<SectionKind, number>();
  private readonly problems: PackProblem[] = [];
  private readonly assets: PackedAsset[] = [];
  /** Characters of the project's fonts, for `checkCharacters`. */
  private readonly characters = new Set<number>();

  constructor(
    private readonly project: ProjectSnapshot,
    private readonly host: DeployHost,
    private readonly options: PackOptions,
  ) {}

  private problem(
    severity: PackProblem['severity'],
    code: string,
    text: string,
    file?: string,
  ): void {
    this.problems.push({ severity, code, message: text, ...(file === undefined ? {} : { file }) });
  }

  private add(kind: SectionKind, data: Uint8Array): number {
    const number = this.counts.get(kind) ?? 0;
    this.counts.set(kind, number + 1);
    this.sections.push({ kind, number, data });
    return number;
  }

  async pack(): Promise<PackResult> {
    if (this.project.listDocs('project').length === 0) {
      this.problem('error', 'pack.noProject', 'The folder has no project.hmc.json');
      return { ok: false, problems: this.problems };
    }
    let documents: Uint8Array;
    try {
      documents = this.documents();
    } catch (e) {
      if (!(e instanceof TooDeepError)) throw e;
      this.problem('error', 'pack.tooDeep', e.message);
      return { ok: false, problems: this.problems };
    }
    const messages = this.messages();
    const assets = await this.assetList();
    for (const { source, error } of this.expressions.broken) {
      this.problem('warning', error.code, `"${source}" does not work: ${error.message}`);
    }
    // The tables come last into being and first in the file.
    const head: Section[] = [
      { kind: 'TEXT', number: 0, data: this.texts.build() },
      { kind: 'CODE', number: 0, data: this.expressions.build() },
      { kind: 'DOCS', number: 0, data: documents },
      { kind: 'MSGS', number: 0, data: messages },
      { kind: 'ASET', number: 0, data: assets },
    ];
    const all = [...head, ...this.sections];
    const kinds = [...new Set(all.map((s) => s.kind))];
    return {
      ok: true,
      bytes: buildPackage(all, (b) => this.host.prepare.hash64(b)),
      report: {
        problems: this.problems,
        sections: kinds.map((kind) => {
          const of = all.filter((s) => s.kind === kind);
          return { kind, count: of.length, bytes: of.reduce((n, s) => n + s.data.length, 0) };
        }),
        assets: this.assets,
        expressions: this.expressions.sources,
      },
    };
  }

  // ---------------------------------------------------------------- documents and texts

  private documents(): Uint8Array {
    const docs = DOCUMENT_KINDS.flatMap((kind, number) =>
      this.project.listDocs(kind).map((doc) => ({ doc, number })),
    );
    // The project first, the others in the order of their paths.
    const [project, ...others] = docs;
    const sorted = others.sort((a, b) =>
      a.doc.path < b.doc.path ? -1 : a.doc.path > b.doc.path ? 1 : 0,
    );
    const all = project === undefined ? sorted : [project, ...sorted];
    const out = new Writer();
    out.v(all.length);
    for (const { doc, number } of all) {
      const body = new Writer();
      this.values.document(body, this.delivered(doc) as Readonly<Record<string, Json>>);
      out.u8(number);
      out.v(body.size);
      out.bytes(body.finish());
    }
    return out.finish();
  }

  /** The document as the program gets it: project and data documents leave some of the editor's behind. */
  private delivered(doc: Doc): Doc['data'] {
    if (doc.kind === 'project') return deliveredProject(doc.data);
    if (doc.kind !== 'data') return doc.data;
    const { feeds = false } = this.options;
    return deliveredData(doc.data, { feed: typeof feeds === 'function' ? feeds(doc.id) : feeds });
  }

  private languages(): Language[] {
    return this.project.listDocs('strings').map((doc) => {
      const strings = isObject(doc.data['strings']) ? doc.data['strings'] : {};
      return {
        locale: String(doc.data['locale']),
        strings: Object.fromEntries(
          Object.entries(strings).filter((e): e is [string, string] => typeof e[1] === 'string'),
        ),
      };
    });
  }

  private messages(): Uint8Array {
    const out = new Writer();
    for (const p of writeMessages(out, this.languages(), this.texts)) {
      this.problem('warning', 'string.plural', `String "${p.key}" (${p.locale}): ${p.message}`);
    }
    return out.finish();
  }

  // ---------------------------------------------------------------- assets

  private async assetList(): Promise<Uint8Array> {
    const docs = this.project.listDocs('asset');
    const out = new Writer();
    out.v(docs.length + 1);
    let sharedFont: number | null = null;
    for (const doc of docs) {
      const kind = ASSET_KINDS.indexOf(doc.data['kind'] as (typeof ASSET_KINDS)[number]);
      const file = doc.path.replace(/\.meta\.json$/, '');
      const first = this.sections.length;
      const settings: Record<string, Json> = Object.fromEntries(
        Object.entries(doc.data as Record<string, Json>).filter(
          ([k]) => !['id', 'kind', 'stats', 'format', 'formatVersion', 'editor'].includes(k),
        ),
      );
      let numbers: number[] = [];
      const bytes = await this.host.read(file);
      if (bytes === null) {
        this.problem('warning', 'asset.missing', 'The file is missing', file);
      } else {
        try {
          numbers = await this.asset(kind, bytes, file, doc, settings);
        } catch (e) {
          this.problem('error', 'asset.unreadable', message(e), file);
        }
      }
      if (
        ASSET_KINDS[kind] === 'font' &&
        numbers.length > 0 &&
        settings['family'] === DEFAULT_FONT_FAMILY
      ) {
        sharedFont ??= numbers[0] as number;
      }
      this.entry(out, doc.id, kind, numbers, settings);
      this.assets.push({
        id: doc.id,
        kind: String(doc.data['kind']),
        file,
        before: bytes?.length ?? 0,
        after: this.sections.slice(first).reduce((n, s) => n + s.data.length, 0),
      });
    }
    const own = sharedFont ?? (await this.defaultFont());
    this.entry(out, DEFAULT_FONT_ID, ASSET_KINDS.indexOf('font'), own === null ? [] : [own], {
      family: DEFAULT_FONT_FAMILY,
    });
    this.checkCharacters();
    return out.finish();
  }

  private entry(
    out: Writer,
    id: string,
    kind: number,
    sections: readonly number[],
    settings: Json,
  ): void {
    out.v(this.texts.add(id));
    out.u8(kind);
    out.v(sections.length);
    for (const s of sections) out.v(s);
    this.values.plain(out, settings);
  }

  /** Prepares one file and returns the numbers of its sections, none if it cannot be used. */
  private async asset(
    kind: number,
    bytes: Uint8Array,
    file: string,
    doc: Doc,
    settings: Record<string, Json>,
  ): Promise<number[]> {
    const name = ASSET_KINDS[kind];
    if (name === 'data') {
      if (!file.toLowerCase().endsWith('.csv')) {
        return this.refuse(file, 'only CSV files can be played back');
      }
      const r = writeData(text.decode(bytes), this.texts);
      if (!r.ok) return this.refuse(file, r.error);
      return [this.add('DATA', r.section)];
    }
    if (name === undefined) return this.refuse(file, 'an unknown kind of asset');
    const r = await prepareAsset(name, bytes, file, doc.data, this.host, {
      pictures: this.options.pictures ?? 'exact',
      vectorScale: (w, h) => this.vectorScale(doc.id, w, h),
    });
    if (!r.ok) return this.refuse(file, r.error);
    for (const w of r.warnings) this.problem('warning', w.code, w.message, file);
    Object.assign(settings, r.settings);
    if (r.font !== undefined) fontCharacters(r.font)?.forEach((c) => this.characters.add(c));
    return r.sections.map((section) => this.add(section.kind, section.data));
  }

  private refuse(file: string, why: string): number[] {
    this.problem('error', 'asset.unreadable', why, file);
    return [];
  }

  /**
   * How much larger than its natural size a vector picture is drawn: enough for the largest image
   * node that shows it, in powers of two as the editor does (02 § 2.12).
   */
  private vectorScale(id: string, width: number, height: number): number {
    let needed = 1;
    for (const doc of this.project.listDocs()) {
      eachNode(doc, (node) => {
        const props = node['props'];
        if (node['type'] !== 'image' || !isObject(props) || props['source'] !== id) return;
        const w = props['width'];
        const h = props['height'];
        if (typeof w === 'number') needed = Math.max(needed, w / width);
        if (typeof h === 'number') needed = Math.max(needed, h / height);
      });
    }
    let scale = 1;
    while (scale < needed) scale *= 2;
    return Math.min(scale, MAX_VECTOR_SIDE / Math.max(width, height));
  }

  private async defaultFont(): Promise<number | null> {
    const r = await unpackFont(await this.host.defaultFont(), this.host.decompress);
    if (!r.ok) {
      this.problem('error', 'pack.defaultFont', `The built-in font cannot be read: ${r.error}`);
      return null;
    }
    fontCharacters(r.font)?.forEach((c) => this.characters.add(c));
    return this.add('FONT', r.font);
  }

  /**
   * On a target there is no system that lends its fonts: characters that no font of the package has
   * would be empty boxes.
   */
  private checkCharacters(): void {
    const missing = new Set<string>();
    const check = (s: string): void => {
      for (const c of s) {
        // Spaces, controls, joiners and variation selectors draw nothing themselves.
        if (/[\s\p{C}\p{M}]/u.test(c)) continue;
        if (!this.characters.has(c.codePointAt(0) as number)) missing.add(c);
      }
    };
    for (const { strings } of this.languages()) Object.values(strings).forEach(check);
    for (const doc of this.project.listDocs()) {
      eachNode(doc, (node) => {
        const props = node['props'];
        if (node['type'] === 'text' && isObject(props) && typeof props['text'] === 'string') {
          check(props['text']);
        }
      });
    }
    if (missing.size === 0) return;
    const shown = [...missing].slice(0, 20).join(' ');
    this.problem(
      'warning',
      'font.characters',
      `No font of the project has these characters: ${shown}${missing.size > 20 ? ' …' : ''}`,
    );
  }
}

/** Packs a project. Never throws for what is wrong with a project: see the report. */
export function packProject(
  project: ProjectSnapshot,
  host: DeployHost,
  options: PackOptions = {},
): Promise<PackResult> {
  return new Packer(project, host, options).pack();
}
