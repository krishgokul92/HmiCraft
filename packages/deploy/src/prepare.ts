/**
 * Prepares pictures and environment light for the native engine (12 § 12.9 and 12.11), and
 * calculates the hashes of a package.
 *
 * The work is done by C++ code (`native/prepare`) that is compiled to WebAssembly, so every
 * computer gets the same bytes. The module is part of the source code as text
 * (`generated/prepare-wasm.ts`): Node and the browser load it in the same way, and nothing has to
 * be fetched. It is used without any JavaScript of Emscripten, so a page needs no more than
 * `wasm-unsafe-eval` in its content security policy (09 § 9.7).
 */
import { PREPARE_WASM } from './generated/prepare-wasm';

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, not premultiplied, top row first */
  data: Uint8Array;
}

export interface PictureOptions {
  /** Colors (sRGB) or plain numbers (normals, roughness). */
  color: boolean;
  /** Plain numbers that are directions: smaller levels get the length 1 again (default false). */
  normals?: boolean;
  mipmaps: boolean;
  /** Longest side, or null. */
  maxSize: number | null;
  /** `auto` compresses if nobody sees the difference (`native/prepare/…/harm.h`). */
  compression: 'exact' | 'etc2' | 'auto';
  premultiply: boolean;
  /** The colors are multiplied by alpha already; they stay as they are (default false). */
  multiplied?: boolean;
}

export interface PreparedPicture {
  section: Uint8Array;
  width: number;
  height: number;
  levels: number;
  format: 'exact' | 'etc2' | 'etc2-alpha';
  opaque: boolean;
  warnings: string[];
}

export interface Panorama {
  width: number;
  height: number;
  /** Linear light, RGB or RGBA, top row first */
  data: Float32Array;
  channels: 3 | 4;
}

/** Surroundings as six pictures, as cube map files (KTX2) hold them. */
export interface CubePicture {
  /** Width and height of a face. */
  side: number;
  /** Linear light, RGB or RGBA: +X, −X, +Y, −Y, +Z, −Z, each with the top row first. */
  data: Float32Array;
  channels: 3 | 4;
}

export interface Prepare {
  /** XXH64 with seed 0. */
  hash64(bytes: Uint8Array): bigint;
  /** Reads a PNG or JPEG file. */
  decodePicture(
    bytes: Uint8Array,
  ): { ok: true; pixels: Pixels; warnings: string[] } | { ok: false; error: string };
  /** Makes a `PICT` section. Both sides of the picture must be 1 to `MAX_PICTURE_SIDE`. */
  picture(pixels: Pixels, options: PictureOptions): PreparedPicture;
  /** Reads a Radiance `.hdr` file. */
  decodeHdr(bytes: Uint8Array): { ok: true; panorama: Panorama } | { ok: false; error: string };
  /** Makes a `LITE` section. */
  environment(panorama: Panorama, options: { background: boolean }): Uint8Array;
  /** Makes a `LITE` section from a cube map. */
  cubeEnvironment(cube: CubePicture, options: { background: boolean }): Uint8Array;
}

/** Largest width or height of a picture. */
export const MAX_PICTURE_SIDE = 16384;

const OTHER_COLORS =
  'the file has a color profile that is not sRGB; its colors are used as if it had none';

/** After this much memory was needed, the next call starts with a new instance. */
const MEMORY_TO_KEEP = 128 * 1024 * 1024;

// ------------------------------------------------------------------ the module

/** What this file uses of WebAssembly: the packages are checked without browser or Node types. */
interface WebAssemblyApi {
  readonly Module: object;
  readonly Instance: new (module: object, imports: object) => { readonly exports: unknown };
  compile(bytes: Uint8Array): Promise<object>;
}
declare const WebAssembly: WebAssemblyApi;

/** The functions of `native/prepare/src/wasm.cpp`. Addresses are signed: use `>>> 0`. */
interface Exports {
  readonly memory: { readonly buffer: ArrayBuffer };
  _initialize(): void;
  inputBytes(size: number): number;
  inputNumbers(count: number): number;
  resultBytes(): number;
  resultSize(): number;
  resultNumbers(): number;
  resultCount(): number;
  resultNumber(index: number): number;
  resultText(): number;
  resultTextSize(): number;
  clear(): void;
  hash(): bigint;
  decodePicture(): void;
  picture(width: number, height: number, flags: number, maxSize: number, compression: number): void;
  decodeHdr(): void;
  environment(width: number, height: number, channels: number, background: number): void;
}

function fromBase64(text: string): Uint8Array {
  const digits = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const values = new Uint8Array(128);
  for (let i = 0; i < digits.length; i++) values[digits.charCodeAt(i)] = i;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - padding);
  let at = 0;
  for (let i = 0; i < text.length; i += 4) {
    let bits = 0;
    for (let k = 0; k < 4; k++) bits = (bits << 6) | (values[text.charCodeAt(i + k)] ?? 0);
    out[at++] = bits >> 16;
    if (at < out.length) out[at++] = bits >> 8;
    if (at < out.length) out[at++] = bits;
  }
  return out;
}

/** UTF-8 of the module's messages (characters up to U+FFFF). */
function fromUtf8(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const b = bytes[i++]!;
    const next = (): number => (bytes[i++] ?? 0) & 0x3f;
    if (b < 0x80) out += String.fromCharCode(b);
    else if (b < 0xe0) out += String.fromCharCode(((b & 0x1f) << 6) | next());
    else out += String.fromCharCode(((b & 0x0f) << 12) | (next() << 6) | next());
  }
  return out;
}

class PrepareModule implements Prepare {
  private instance: Exports | null = null;

  constructor(private readonly module: object) {}

  /**
   * Runs one job and copies its result. A job that fails for lack of memory stops the instance
   * for good, and memory never gets smaller, so in both cases the next job gets a new one.
   */
  private run<T>(job: (m: Exports) => T): T {
    if (this.instance === null) {
      const made = new WebAssembly.Instance(this.module, {
        env: { emscripten_notify_memory_growth: () => undefined },
      });
      this.instance = made.exports as Exports;
      this.instance._initialize();
    }
    const m = this.instance;
    this.instance = null;
    let result: T;
    try {
      result = job(m);
      m.clear();
    } catch (e) {
      // The module's own code throws nothing: it stops when it gets no memory.
      throw new Error('not enough memory to prepare this file', { cause: e });
    }
    if (m.memory.buffer.byteLength <= MEMORY_TO_KEEP) this.instance = m;
    return result;
  }

  private static give(m: Exports, bytes: Uint8Array): void {
    const at = m.inputBytes(bytes.length) >>> 0;
    new Uint8Array(m.memory.buffer, at, bytes.length).set(bytes);
  }

  private static giveNumbers(m: Exports, numbers: Float32Array): void {
    const at = m.inputNumbers(numbers.length) >>> 0;
    new Float32Array(m.memory.buffer, at, numbers.length).set(numbers);
  }

  private static takeBytes(m: Exports): Uint8Array {
    return new Uint8Array(m.memory.buffer, m.resultBytes() >>> 0, m.resultSize() >>> 0).slice();
  }

  private static takeText(m: Exports): string {
    return fromUtf8(new Uint8Array(m.memory.buffer, m.resultText() >>> 0, m.resultTextSize()));
  }

  hash64(bytes: Uint8Array): bigint {
    return this.run((m) => {
      PrepareModule.give(m, bytes);
      return BigInt.asUintN(64, m.hash());
    });
  }

  decodePicture(bytes: Uint8Array): ReturnType<Prepare['decodePicture']> {
    return this.run((m) => {
      PrepareModule.give(m, bytes);
      m.decodePicture();
      const error = PrepareModule.takeText(m);
      if (error !== '') return { ok: false, error };
      return {
        ok: true,
        pixels: {
          width: m.resultNumber(0),
          height: m.resultNumber(1),
          data: PrepareModule.takeBytes(m),
        },
        warnings: m.resultNumber(2) === 1 ? [OTHER_COLORS] : [],
      };
    });
  }

  picture(pixels: Pixels, options: PictureOptions): PreparedPicture {
    const { width, height, data } = pixels;
    const side = (n: number): boolean => Number.isInteger(n) && n >= 1 && n <= MAX_PICTURE_SIDE;
    if (!side(width) || !side(height) || data.length !== width * height * 4) {
      throw new RangeError(`${width} × ${height} px with ${data.length} bytes is not a picture`);
    }
    return this.run((m) => {
      PrepareModule.give(m, data);
      const flags =
        (options.color ? 1 : 0) |
        (options.normals === true && !options.color ? 2 : 0) |
        (options.mipmaps ? 4 : 0) |
        (options.premultiply ? 8 : 0) |
        (options.multiplied === true ? 16 : 0);
      const maxSize =
        options.maxSize === null
          ? 0
          : Math.min(Math.max(1, Math.floor(options.maxSize)), 0x7fffffff);
      const compression = { exact: 0, etc2: 1, auto: 2 }[options.compression];
      m.picture(width, height, flags, maxSize, compression);
      return {
        section: PrepareModule.takeBytes(m),
        width: m.resultNumber(0),
        height: m.resultNumber(1),
        levels: m.resultNumber(2),
        format: (['exact', 'etc2', 'etc2-alpha'] as const)[m.resultNumber(3)] ?? 'exact',
        opaque: m.resultNumber(4) === 1,
        warnings: [],
      };
    });
  }

  decodeHdr(bytes: Uint8Array): ReturnType<Prepare['decodeHdr']> {
    return this.run((m) => {
      PrepareModule.give(m, bytes);
      m.decodeHdr();
      const error = PrepareModule.takeText(m);
      if (error !== '') return { ok: false, error };
      return {
        ok: true,
        panorama: {
          width: m.resultNumber(0),
          height: m.resultNumber(1),
          data: new Float32Array(
            m.memory.buffer,
            m.resultNumbers() >>> 0,
            m.resultCount() >>> 0,
          ).slice(),
          channels: 3,
        },
      };
    });
  }

  environment(panorama: Panorama, options: { background: boolean }): Uint8Array {
    const { width, height, channels, data } = panorama;
    const whole = Number.isInteger(width) && Number.isInteger(height) && width >= 1 && height >= 1;
    if (!whole || data.length !== width * height * channels) {
      throw new RangeError(`${width} × ${height} px with ${data.length} numbers is not a panorama`);
    }
    return this.light(width, height, channels, data, options.background);
  }

  cubeEnvironment(cube: CubePicture, options: { background: boolean }): Uint8Array {
    const { side, channels, data } = cube;
    if (!Number.isInteger(side) || side < 1 || data.length !== 6 * side * side * channels) {
      throw new RangeError(`six faces of ${side} px with ${data.length} numbers are not a cube`);
    }
    return this.light(side, 0, channels, data, options.background);
  }

  private light(
    width: number,
    height: number,
    channels: number,
    data: Float32Array,
    background: boolean,
  ): Uint8Array {
    return this.run((m) => {
      PrepareModule.giveNumbers(m, data);
      m.environment(width, height, channels, background ? 1 : 0);
      return PrepareModule.takeBytes(m);
    });
  }
}

let loading: Promise<Prepare> | null = null;

/** Loads the module, once for all callers. */
export function loadPrepare(): Promise<Prepare> {
  loading ??= WebAssembly.compile(fromBase64(PREPARE_WASM)).then((m) => new PrepareModule(m));
  return loading;
}
