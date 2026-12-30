/**
 * Assets for the engine's drawing: each file is prepared as the deploy tool prepares it for a
 * package (12 § 12.7 to 12.11), so the editor and the target start from the same data
 * (Docs/plans/native-engine.md § 4.2).
 */
import {
  loadPrepare,
  prepareAsset,
  type AssetHost,
  type Decompress,
  type Prepare,
  type PreparedAsset,
} from '@hmicraft/deploy';
import { browserPictures } from '@hmicraft/deploy/browser';
import { gltfAnimationNames, gltfJson, gltfMaterials, gltfNodes } from './gltf-info';
import type { AssetInfo, BundleAsset } from '@hmicraft/runtime-core';

import type { Engine } from './engine';

let prepared: Promise<Prepare> | null = null;

/** The picture and light preparation of the deploy tool, loaded once per page. */
function prepare(): Promise<Prepare> {
  prepared ??= loadPrepare();
  prepared.catch(() => {
    prepared = null;
  });
  return prepared;
}

/** Undoes the compression of WOFF (deflate, by the browser) and WOFF2 (brotli, by the engine). */
function decompressor(engine: Engine): Decompress {
  return async (format, data) => {
    if (format === 'brotli') {
      const out = engine.unbrotli(data);
      if (out === null) throw new Error('the compressed tables are damaged');
      return out;
    }
    const stream = new Blob([data.slice()])
      .stream()
      .pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  };
}

const decoder = new TextDecoder();

/**
 * A file name with the extension the bytes have: the preparation decides by it, and asset URLs
 * (object URLs) often have none.
 */
function nameOf(kind: string, bytes: Uint8Array): string {
  const head = decoder.decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (
    kind === 'image' &&
    (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')))
  ) {
    return 'picture.svg';
  }
  if (kind === 'environment') {
    if (head.startsWith('#?radiance') || head.startsWith('#?rgbe')) return 'environment.hdr';
    if (bytes[0] === 0x76 && bytes[1] === 0x2f && bytes[2] === 0x31 && bytes[3] === 0x01) {
      return 'environment.exr';
    }
    if (head.startsWith('«ktx 20»') || (bytes[0] === 0xab && bytes[1] === 0x4b))
      return 'environment.ktx2';
  }
  return `asset.${kind}`;
}

const MAX_VECTOR_SIDE = 4096;

/**
 * How large a vector picture is drawn: as large as the largest image that shows it needs
 * (`needed`, px per px of the picture), in powers of two as the deploy tool does (02 § 2.12).
 */
export function vectorScale(needed: number, width: number, height: number): number {
  let scale = 1;
  while (scale < needed) scale *= 2;
  return Math.min(scale, MAX_VECTOR_SIDE / Math.max(1, width, height));
}

/** What is kept of a vector picture to draw it again larger. */
interface Vector {
  asset: BundleAsset;
  bytes: Uint8Array;
  scale: number;
  busy: boolean;
}

/**
 * Prepared assets of this page by kind, URL and settings: the canvas, the scene views and the
 * pictures for Claude each have a backend, and an environment takes a second or two to prepare.
 * The oldest go when they hold more than `SHARED_BYTES`.
 */
const preparedAssets = new Map<string, { result: Promise<PreparedAsset>; bytes: number }>();
const SHARED_BYTES = 256 * 1024 * 1024;

function shared(key: string, make: () => Promise<PreparedAsset>): Promise<PreparedAsset> {
  const known = preparedAssets.get(key);
  if (known !== undefined) {
    // The newest use goes to the end, so the oldest are the first to go.
    preparedAssets.delete(key);
    preparedAssets.set(key, known);
    return known.result;
  }
  const entry = { result: make(), bytes: 0 };
  preparedAssets.set(key, entry);
  void entry.result.then(
    (r) => {
      if (!r.ok) {
        preparedAssets.delete(key);
        return;
      }
      entry.bytes = r.sections.reduce((n, section) => n + section.data.length, 0);
      let total = 0;
      for (const e of preparedAssets.values()) total += e.bytes;
      for (const [k, e] of preparedAssets) {
        if (total <= SHARED_BYTES || k === key) break;
        preparedAssets.delete(k);
        total -= e.bytes;
      }
    },
    () => preparedAssets.delete(key),
  );
  return entry.result;
}

/** Lets the page do what waits: messages, input, a frame. Not a timer: those are slow in hidden tabs. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

let turn: Promise<unknown> = Promise.resolve();

/**
 * Preparing an asset takes the page up to a second. One after the other with a breath in between, a
 * project with many of them still answers the watchdog of Play (08 § 8.1) and shows its first frames.
 */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = turn.then(breathe).then(work);
  turn = result.catch(() => undefined);
  return result;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Loads the assets of one backend. The newest load of an id wins. */
export class AssetLoader {
  private readonly loads = new Map<string, number>();
  private readonly vectors = new Map<string, Vector>();
  private generation = 0;
  private disposed = false;

  /**
   * `needed`: px per px of the picture that the largest image showing it needs now, with the
   * resolution and the zoom of the editor.
   */
  constructor(
    private readonly engine: Engine,
    private readonly warn: (message: string) => void,
    private readonly needed: (id: string, width: number, height: number) => number,
  ) {}

  /**
   * Draws vector pictures again where they are shown larger than they were drawn (after a zoom or
   * a resize). Returns the work that was started.
   */
  refreshVectors(): Promise<unknown>[] {
    const started: Promise<unknown>[] = [];
    for (const [id, v] of this.vectors) {
      if (v.busy || this.disposed) continue;
      const w = Number(v.asset.meta['naturalWidth'] ?? 0);
      const h = Number(v.asset.meta['naturalHeight'] ?? 0);
      if (!(w > 0 && h > 0) || vectorScale(this.needed(id, w, h), w, h) <= v.scale) continue;
      v.busy = true;
      started.push(
        this.load(v.asset, v.bytes).finally(() => {
          v.busy = false;
        }),
      );
    }
    return started;
  }

  dispose(): void {
    this.disposed = true;
  }

  /** `bytes`: the file, if it is known already (a vector picture drawn again). */
  async load(asset: BundleAsset, bytes?: Uint8Array): Promise<AssetInfo> {
    if (asset.kind === 'data') return { id: asset.id, ok: true };
    const generation = ++this.generation;
    this.loads.set(asset.id, generation);
    if (bytes === undefined) {
      this.vectors.delete(asset.id);
      this.engine.expect(asset.id);
    }
    const current = (): boolean => !this.disposed && this.loads.get(asset.id) === generation;
    try {
      const info = await this.prepareAndAdd(asset, current, bytes);
      if (!info.ok && current()) {
        this.engine.fail(asset.id);
        this.warn(`${asset.kind} asset '${asset.id}' failed to load: ${info.error ?? 'unknown'}`);
      }
      return info;
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      if (current()) {
        this.engine.fail(asset.id);
        this.warn(`${asset.kind} asset '${asset.id}' failed to load: ${error}`);
      }
      return { id: asset.id, ok: false, error };
    }
  }

  private async prepareAndAdd(
    asset: BundleAsset,
    current: () => boolean,
    known?: Uint8Array,
  ): Promise<AssetInfo> {
    const { id, kind, meta } = asset;
    const bytes = known ?? (await fetchBytes(asset.url));
    const host: AssetHost = {
      decompress: decompressor(this.engine),
      prepare: await prepare(),
      ...browserPictures,
    };
    let scale = 1;
    const name = nameOf(kind, bytes);
    const prepareIt = () =>
      inTurn(() =>
        prepareAsset(kind, bytes, name, meta, host, {
          pictures: 'exact',
          vectorScale: (w, h) => (scale = vectorScale(this.needed(id, w, h), w, h)),
        }),
      );
    // Vector pictures are drawn at the size their images need, so each backend draws its own.
    const r = name.endsWith('.svg')
      ? await prepareIt()
      : await shared(`${kind}\n${asset.url}\n${JSON.stringify(meta)}`, prepareIt);
    if (!current()) return { id, ok: false, error: 'superseded' };
    if (!r.ok) return { id, ok: false, error: r.error };
    for (const w of r.warnings) this.warn(`${kind} asset '${id}': ${w.message}`);
    const first = r.sections[0]?.data;
    if (first === undefined) return { id, ok: false, error: 'nothing to show' };
    switch (kind) {
      case 'font': {
        const family =
          typeof meta['family'] === 'string' && meta['family'] !== '' ? meta['family'] : id;
        if (!this.engine.addFont(family, meta['style'] === 'italic', r.font ?? first)) {
          return { id, ok: false, error: 'the font cannot be read' };
        }
        return { id, ok: true, family };
      }
      case 'image': {
        const width = r.settings['naturalWidth'] ?? 0;
        const height = r.settings['naturalHeight'] ?? 0;
        const size = this.engine.addPicture(id, first, width, height);
        if (size === null) return { id, ok: false, error: 'the picture is damaged' };
        if (width > 0 && height > 0) {
          this.vectors.set(id, {
            asset: { ...asset, meta: { ...meta, naturalWidth: width, naturalHeight: height } },
            bytes,
            scale,
            busy: false,
          });
        }
        return { id, ok: true, width: size.width, height: size.height };
      }
      case 'model': {
        const made = this.engine.addModel(
          id,
          r.sections.map((s) => s.data),
        );
        if (made === null) return { id, ok: false, error: 'the model is damaged' };
        const json = gltfJson(bytes.slice().buffer);
        const names = json === null ? [] : gltfAnimationNames(json);
        return {
          id,
          ok: true,
          model: {
            materials: json === null ? [] : gltfMaterials(json),
            nodes: json === null ? [] : gltfNodes(json),
            clips: made.clips.map((seconds, i) => ({
              name: names[i] ?? `animation_${i}`,
              durationMs: seconds * 1000,
            })),
            triangles: made.triangles,
          },
        };
      }
      case 'environment':
        if (!this.engine.addEnvironment(id, first)) {
          return { id, ok: false, error: 'the environment is damaged' };
        }
        return { id, ok: true };
      default:
        return { id, ok: false, error: `unknown asset kind ${kind}` };
    }
  }

  /** The built-in font (05 § 5.14), for texts whose family is missing. */
  async defaultFont(url: string, family: string): Promise<void> {
    const r = await prepareAsset(
      'font',
      await fetchBytes(url),
      'font.woff2',
      {},
      { decompress: decompressor(this.engine), prepare: await prepare() },
      { pictures: 'exact', vectorScale: () => 1 },
    );
    if (!r.ok || r.font === undefined || !this.engine.addFont(family, false, r.font)) {
      throw new Error(`The built-in font cannot be read${r.ok ? '' : `: ${r.error}`}`);
    }
    this.engine.defaultFamily(family);
  }
}
