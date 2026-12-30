/**
 * The WebAssembly module of the engine's drawing (`native/web/editor.cpp`), one instance per canvas.
 * The module is compiled once and shared; each instance has its own memory and WebGL 2 context.
 */
import createModule from './generated/artz_editor.mjs';

/** What `editor.cpp` exports, and the parts of Emscripten's runtime it asks for. */
interface Exports {
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
  HEAPF64: Float64Array;
  specialHTMLTargets: Record<string, unknown>;
  UTF8ToString(pointer: number): string;
  _malloc(size: number): number;
  _free(pointer: number): void;
  _artz_start(selector: number, alpha: number): number;
  _artz_apply(bytes: number, size: number): number;
  _artz_node_count(): number;
  _artz_add_font(
    family: number,
    familySize: number,
    italic: number,
    bytes: number,
    size: number,
  ): number;
  _artz_default_family(family: number, size: number): void;
  _artz_expect(id: number, size: number): void;
  _artz_fail(id: number, size: number): void;
  _artz_missing_images(checkerboard: number): void;
  _artz_add_picture(
    id: number,
    idSize: number,
    section: number,
    size: number,
    naturalWidth: number,
    naturalHeight: number,
  ): number;
  _artz_add_model(id: number, idSize: number, bytes: number, sizes: number, count: number): number;
  _artz_add_environment(id: number, idSize: number, section: number, size: number): number;
  _artz_add_light(id: number, idSize: number, width: number, height: number, rgba: number): number;
  _artz_remove_light(id: number, idSize: number): void;
  _artz_mix_light(
    id: number,
    idSize: number,
    width: number,
    height: number,
    lights: number,
    lightsSize: number,
    colors: number,
  ): number;
  _artz_measure(
    family: number,
    familySize: number,
    fontSize: number,
    weight: number,
    italic: number,
    letterSpacing: number,
    tabular: number,
    fallback: number,
    fallbackSize: number,
    text: number,
    textSize: number,
    lineHeight: number,
    maxWidth: number,
  ): number;
  _artz_view(scale: number, x: number, y: number): void;
  _artz_pasteboard(
    color: number,
    colorSize: number,
    frame: number,
    width: number,
    height: number,
    frameColor: number,
    frameColorSize: number,
  ): void;
  _artz_draw(
    width: number,
    height: number,
    resolution: number,
    redraw: number,
    count: number,
  ): number;
  _artz_raycast(
    viewport: number,
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
  ): number;
  _artz_bounds(node: number, part: number, partSize: number, hasPart: number): number;
  _artz_lose(): void;
  _artz_restore(): number;
  _artz_stop(): void;
  _artz_unbrotli(bytes: number, size: number): number;
  _artz_unpacked(): number;
}

export interface TextStyleIn {
  family: string;
  size: number;
  weight: number;
  italic: boolean;
  letterSpacing: number;
  tabular: boolean;
  fallback: readonly string[];
  lineHeight: number;
}

export interface DrawResult {
  nodes: number;
  drawCalls: number;
  triangles: number;
  viewports3d: number;
  effects: number;
  textureMB: number;
}

export interface ModelHit {
  node: number;
  part: string | null;
  distance: number;
}

/** A layer of stored light (`addLight`) and its color, linear; it may be above 1. */
export interface LightLayer {
  light: string;
  color: readonly [number, number, number];
}

const encoder = new TextEncoder();
const compiled = new Map<string, Promise<WebAssembly.Module>>();

/** The compiled module, made once per page and URL. */
function compile(url: string): Promise<WebAssembly.Module> {
  let made = compiled.get(url);
  if (made === undefined) {
    made = (async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`The engine cannot be loaded (${response.status})`);
      return WebAssembly.compile(await response.arrayBuffer());
    })();
    compiled.set(url, made);
    made.catch(() => compiled.delete(url));
  }
  return made;
}

let canvases = 0;

/** A new instance of the module, which has its own memory. */
async function instance(url: string): Promise<Exports> {
  const module = await compile(url);
  return (await createModule({
    instantiateWasm(
      imports: WebAssembly.Imports,
      receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
    ) {
      void WebAssembly.instantiate(module, imports).then((made) => receive(made, module));
      return {};
    },
  })) as Exports;
}

/**
 * Brotli of the engine's module, without a canvas: the deploy tool in the editor needs it for
 * WOFF2 fonts. Returns null for damaged data.
 */
export async function createUnbrotli(
  url: string,
): Promise<(data: Uint8Array) => Uint8Array | null> {
  const m = await instance(url);
  return (data) => {
    const at = m._malloc(Math.max(1, data.length));
    m.HEAPU8.set(data, at);
    const size = m._artz_unbrotli(at, data.length);
    m._free(at);
    if (size < 0) return null;
    const out = m._artz_unpacked();
    return m.HEAPU8.slice(out, out + size);
  };
}

/** Texts for one call, side by side in one block of the module's memory. */
class Scratch {
  private at = 0;
  private size = 0;

  constructor(private readonly m: Exports) {}

  /** Copies the texts and bytes; returns where each is and how long. */
  put(parts: readonly (string | Uint8Array)[]): [number, number][] {
    const bytes = parts.map((p) => (typeof p === 'string' ? encoder.encode(p) : p));
    const total = bytes.reduce((n, b) => n + b.length + 8, 16);
    if (total > this.size) {
      if (this.at !== 0) this.m._free(this.at);
      this.size = Math.max(total, this.size * 2, 4096);
      this.at = this.m._malloc(this.size);
    }
    let at = this.at;
    return bytes.map((b) => {
      this.m.HEAPU8.set(b, at);
      const out: [number, number] = [at, b.length];
      at += (b.length + 8) & ~7;
      return out;
    });
  }

  free(): void {
    if (this.at !== 0) this.m._free(this.at);
    this.at = this.size = 0;
  }
}

export class Engine {
  private readonly scratch: Scratch;
  private stopped = false;

  private constructor(private readonly m: Exports) {
    this.scratch = new Scratch(m);
  }

  /** Starts an instance that draws into `canvas`. `url`: where the module is (`files.ts`). */
  static async create(canvas: HTMLCanvasElement, alpha: boolean, url: string): Promise<Engine> {
    const m = await instance(url);
    const engine = new Engine(m);
    const selector = `#hc-canvas-${++canvases}`;
    m.specialHTMLTargets[selector] = canvas;
    const [[at]] = engine.scratch.put([`${selector}\0`]) as [[number, number]];
    const problem = m._artz_start(at, alpha ? 1 : 0);
    if (problem !== 0) throw new Error(m.UTF8ToString(problem));
    return engine;
  }

  /** The tree changes (`ChangeWriter.take`). */
  apply(bytes: Uint8Array): boolean {
    if (bytes.length === 0 || this.stopped) return true;
    const at = this.m._malloc(bytes.length);
    this.m.HEAPU8.set(bytes, at);
    const ok = this.m._artz_apply(at, bytes.length) === 1;
    this.m._free(at);
    return ok;
  }

  nodeCount(): number {
    return this.stopped ? 0 : this.m._artz_node_count();
  }

  addFont(family: string, italic: boolean, bytes: Uint8Array): boolean {
    const [[f, fs], [b, bs]] = this.scratch.put([family, bytes]) as [number, number][] as [
      [number, number],
      [number, number],
    ];
    return this.m._artz_add_font(f, fs, italic ? 1 : 0, b, bs) === 1;
  }

  defaultFamily(family: string): void {
    const [[f, fs]] = this.scratch.put([family]) as [[number, number]];
    this.m._artz_default_family(f, fs);
  }

  expect(id: string): void {
    const [[i, is]] = this.scratch.put([id]) as [[number, number]];
    this.m._artz_expect(i, is);
  }

  fail(id: string): void {
    if (this.stopped) return;
    const [[i, is]] = this.scratch.put([id]) as [[number, number]];
    this.m._artz_fail(i, is);
  }

  missingImages(checkerboard: boolean): void {
    this.m._artz_missing_images(checkerboard ? 1 : 0);
  }

  /** Its size in the project, or null if the section is damaged. */
  addPicture(
    id: string,
    section: Uint8Array,
    naturalWidth: number,
    naturalHeight: number,
  ): { width: number; height: number } | null {
    const [[i, is], [s, ss]] = this.scratch.put([id, section]) as [
      [number, number],
      [number, number],
    ];
    const at = this.m._artz_add_picture(i, is, s, ss, naturalWidth, naturalHeight) >> 3;
    if (at === 0) return null;
    return { width: this.m.HEAPF64[at] ?? 0, height: this.m.HEAPF64[at + 1] ?? 0 };
  }

  /** Unpacks brotli data (WOFF2 tables), or null if it is damaged. */
  unbrotli(data: Uint8Array): Uint8Array | null {
    const at = this.m._malloc(Math.max(1, data.length));
    this.m.HEAPU8.set(data, at);
    const size = this.m._artz_unbrotli(at, data.length);
    this.m._free(at);
    if (size < 0) return null;
    const out = this.m._artz_unpacked();
    return this.m.HEAPU8.slice(out, out + size);
  }

  /** The number of triangles and the length of each clip (s), or null if it is damaged. */
  addModel(
    id: string,
    sections: readonly Uint8Array[],
  ): { triangles: number; clips: number[] } | null {
    const total = sections.reduce((n, s) => n + s.length, 0);
    const bytes = this.m._malloc(Math.max(1, total));
    const sizes = this.m._malloc(Math.max(4, sections.length * 4));
    let at = bytes;
    sections.forEach((s, k) => {
      this.m.HEAPU8.set(s, at);
      this.m.HEAP32[(sizes >> 2) + k] = s.length;
      at += s.length;
    });
    const [[i, is]] = this.scratch.put([id]) as [[number, number]];
    const answer = this.m._artz_add_model(i, is, bytes, sizes, sections.length);
    this.m._free(bytes);
    this.m._free(sizes);
    if (answer === 0) return null;
    return JSON.parse(this.m.UTF8ToString(answer)) as { triangles: number; clips: number[] };
  }

  addEnvironment(id: string, section: Uint8Array): boolean {
    const [[i, is], [s, ss]] = this.scratch.put([id, section]) as [
      [number, number],
      [number, number],
    ];
    return this.m._artz_add_environment(i, is, s, ss) === 1;
  }

  /** Light calculated ahead: `width` × `height` px of 4 bytes, sRGB. */
  addLight(
    id: string,
    width: number,
    height: number,
    rgba: Uint8Array | Uint8ClampedArray,
  ): boolean {
    if (this.stopped || rgba.length < width * height * 4) return false;
    const at = this.m._malloc(rgba.length);
    this.m.HEAPU8.set(rgba, at);
    const [[i, is]] = this.scratch.put([id]) as [[number, number]];
    const ok = this.m._artz_add_light(i, is, width, height, at) === 1;
    this.m._free(at);
    return ok;
  }

  removeLight(id: string): void {
    if (this.stopped) return;
    const [[i, is]] = this.scratch.put([id]) as [[number, number]];
    this.m._artz_remove_light(i, is);
  }

  /** Adds layers up to the light map `id`; the colors may be above 1. */
  mixLight(id: string, width: number, height: number, layers: readonly LightLayer[]): boolean {
    if (this.stopped) return false;
    const colors = this.m._malloc(Math.max(8, layers.length * 24));
    this.m.HEAPF64.set(
      layers.flatMap((l) => [...l.color]),
      colors >> 3,
    );
    const [[i, is], [l, ls]] = this.scratch.put([id, layers.map((x) => x.light).join('\n')]) as [
      [number, number],
      [number, number],
    ];
    const ok = this.m._artz_mix_light(i, is, width, height, l, ls, colors) === 1;
    this.m._free(colors);
    return ok;
  }

  /** Line widths and the widest, as text nodes are drawn. `maxWidth` null: no wrapping. */
  measure(
    style: TextStyleIn,
    text: string,
    maxWidth: number | null,
  ): { lines: number[]; width: number } {
    if (this.stopped) return { lines: [0], width: 0 };
    const [[f, fs], [b, bs], [t, ts]] = this.scratch.put([
      style.family,
      style.fallback.join('\n'),
      text,
    ]) as [number, number][] as [[number, number], [number, number], [number, number]];
    const at =
      this.m._artz_measure(
        f,
        fs,
        style.size,
        style.weight,
        style.italic ? 1 : 0,
        style.letterSpacing,
        style.tabular ? 1 : 0,
        b,
        bs,
        t,
        ts,
        style.lineHeight,
        maxWidth ?? -1,
      ) >> 3;
    const heap = this.m.HEAPF64;
    const count = heap[at] as number;
    const lines: number[] = [];
    for (let k = 0; k < count; k++) lines.push(heap[at + 2 + k] as number);
    return { lines, width: heap[at + 1] as number };
  }

  view(scale: number, x: number, y: number): void {
    this.m._artz_view(scale, x, y);
  }

  pasteboard(color: string, frame: { width: number; height: number; color: string } | null): void {
    const [[c, cs], [fc, fcs]] = this.scratch.put([color, frame?.color ?? '']) as [
      [number, number],
      [number, number],
    ];
    this.m._artz_pasteboard(
      c,
      cs,
      frame === null ? 0 : 1,
      frame?.width ?? 0,
      frame?.height ?? 0,
      fc,
      fcs,
    );
  }

  draw(width: number, height: number, resolution: number, redraw: readonly number[]): DrawResult {
    const ids = this.m._malloc(Math.max(8, redraw.length * 8));
    this.m.HEAPF64.set(redraw, ids >> 3);
    const at = this.m._artz_draw(width, height, resolution, ids, redraw.length) >> 3;
    this.m._free(ids);
    const s = this.m.HEAPF64.subarray(at, at + 6);
    return {
      nodes: s[0] ?? 0,
      drawCalls: s[1] ?? 0,
      triangles: s[2] ?? 0,
      viewports3d: s[3] ?? 0,
      effects: s[4] ?? 0,
      textureMB: s[5] ?? 0,
    };
  }

  raycast(
    viewport: number,
    origin: readonly [number, number, number],
    direction: readonly [number, number, number],
  ): ModelHit[] {
    const at = this.m._artz_raycast(viewport, ...origin, ...direction);
    return JSON.parse(this.m.UTF8ToString(at)) as ModelHit[];
  }

  bounds(
    node: number,
    part: string | null,
  ): { min: [number, number, number]; max: [number, number, number] } | null {
    const [[p, ps]] = this.scratch.put([part ?? '']) as [[number, number]];
    const at = this.m._artz_bounds(node, p, ps, part === null ? 0 : 1);
    if (at === 0) return null;
    const b = Array.from(this.m.HEAPF64.subarray(at >> 3, (at >> 3) + 6));
    return {
      min: [b[0] ?? 0, b[1] ?? 0, b[2] ?? 0],
      max: [b[3] ?? 0, b[4] ?? 0, b[5] ?? 0],
    };
  }

  lose(): void {
    this.m._artz_lose();
  }

  /** Null, or what is wrong. */
  restore(): string | null {
    const problem = this.m._artz_restore();
    return problem === 0 ? null : this.m.UTF8ToString(problem);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.m._artz_stop();
    this.scratch.free();
  }
}
