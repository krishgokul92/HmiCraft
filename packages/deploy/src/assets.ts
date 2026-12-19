/**
 * Prepares one asset for the native engine (12 § 12.7 to 12.11): pictures, fonts, models and
 * environments. The packer puts the sections into a package; the editor gives them to its drawing
 * directly, so both start from the same data (Docs/plans/native-engine.md § 4.2).
 */
import { unpackFont, type Decompress } from './fonts';
import { prepareModel, type ModelDecoders, type ModelPicture } from './model';
import type { SectionKind } from './package';
import type { Panorama, PictureOptions, Pixels, Prepare } from './prepare';

/** What preparing assets needs from the program it runs in (a part of `DeployHost`). */
export interface AssetHost {
  decompress: Decompress;
  prepare: Prepare;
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

export interface AssetOptions {
  /** `exact` keeps every pixel, `auto` lets pictures be compressed for the graphics chip. */
  pictures: 'exact' | 'auto';
  /** How much larger than its natural size a vector picture is drawn. */
  vectorScale(naturalWidth: number, naturalHeight: number): number;
}

export interface PreparedSection {
  kind: SectionKind;
  data: Uint8Array;
}

export type PreparedAsset =
  | {
      ok: true;
      /** In the order the engine wants them: a model before its pictures. */
      sections: PreparedSection[];
      /** Settings found while preparing: the natural size of a vector picture. */
      settings: Record<string, number>;
      warnings: { code: string; message: string }[];
      /** Fonts: the unpacked file. */
      font?: Uint8Array;
    }
  | { ok: false; error: string };

/** The settings of an asset document that preparing uses. */
export interface AssetMeta {
  maxSize?: unknown;
  mipmaps?: unknown;
  premultiplied?: unknown;
  scale?: unknown;
}

class Refused extends Error {}

class Preparer {
  readonly sections: PreparedSection[] = [];
  readonly settings: Record<string, number> = {};
  readonly warnings: { code: string; message: string }[] = [];

  constructor(
    private readonly host: AssetHost,
    private readonly options: AssetOptions,
  ) {}

  picture(pixels: Pixels, options: PictureOptions): void {
    const made = this.host.prepare.picture(pixels, options);
    for (const w of made.warnings) this.warnings.push({ code: 'picture.note', message: w });
    this.sections.push({ kind: 'PICT', data: made.section });
  }

  async decode(bytes: Uint8Array): Promise<Pixels | string> {
    const r = this.host.prepare.decodePicture(bytes);
    if (r.ok) {
      for (const w of r.warnings) this.warnings.push({ code: 'picture.note', message: w });
      return r.pixels;
    }
    return (await this.host.decodePicture?.(bytes)) ?? r.error;
  }

  async image(bytes: Uint8Array, file: string, meta: AssetMeta): Promise<void> {
    const options: PictureOptions = {
      color: true,
      mipmaps: meta.mipmaps === true,
      maxSize: typeof meta.maxSize === 'number' ? meta.maxSize : null,
      compression: this.options.pictures,
      premultiply: meta.premultiplied !== false,
      multiplied: meta.premultiplied === false,
    };
    if (file.toLowerCase().endsWith('.svg')) {
      const drawn = await this.host.rasterizeSvg?.(bytes, (w, h) => this.options.vectorScale(w, h));
      if (drawn === undefined)
        throw new Refused('vector pictures can only be prepared in the editor');
      if (drawn === null) throw new Refused('the picture cannot be drawn');
      this.settings['naturalWidth'] = drawn.naturalWidth;
      this.settings['naturalHeight'] = drawn.naturalHeight;
      this.picture(drawn.pixels, { ...options, maxSize: null });
      return;
    }
    const pixels = await this.decode(bytes);
    if (typeof pixels === 'string') throw new Refused(pixels);
    this.picture(pixels, options);
  }

  async model(bytes: Uint8Array, meta: AssetMeta): Promise<void> {
    const r = await prepareModel(bytes, {
      scale: typeof meta.scale === 'number' ? meta.scale : 1,
      ...(this.host.modelDecoders === undefined ? {} : { decoders: this.host.modelDecoders }),
    });
    if (!r.ok) throw new Refused(r.error);
    for (const w of r.model.warnings) this.warnings.push({ code: 'model.note', message: w });
    this.sections.push({ kind: 'MODL', data: r.model.section });
    for (const p of r.model.pictures) await this.modelPicture(p);
  }

  private async modelPicture(p: ModelPicture): Promise<void> {
    let pixels = p.kind === 'pixels' ? p : await this.decode(p.bytes);
    if (typeof pixels === 'string') {
      this.warnings.push({ code: 'model.texture', message: `A texture cannot be read: ${pixels}` });
      // What changes nothing: white, or for a normal map "straight up".
      const none = p.normal ? [128, 128, 255, 255] : [255, 255, 255, 255];
      pixels = { width: 1, height: 1, data: new Uint8Array(none) };
    }
    this.picture(pixels, {
      color: p.color,
      normals: p.normal,
      mipmaps: true,
      maxSize: null,
      compression: this.options.pictures,
      premultiply: false,
    });
  }

  async environment(bytes: Uint8Array, file: string): Promise<void> {
    let panorama: Panorama;
    if (file.toLowerCase().endsWith('.hdr')) {
      const r = this.host.prepare.decodeHdr(bytes);
      if (!r.ok) throw new Refused(r.error);
      panorama = r.panorama;
    } else {
      const r = await this.host.decodePanorama?.(bytes, file);
      if (r === undefined || r === null) {
        throw new Refused('this kind of environment cannot be prepared here');
      }
      panorama = r;
    }
    this.sections.push({
      kind: 'LITE',
      data: this.host.prepare.environment(panorama, { background: true }),
    });
  }
}

/**
 * Prepares the file of an image, font, model or environment asset (`kind` as in the asset
 * document). Never throws for what is wrong with the file: see `error`.
 */
export async function prepareAsset(
  kind: string,
  bytes: Uint8Array,
  file: string,
  meta: AssetMeta,
  host: AssetHost,
  options: AssetOptions,
): Promise<PreparedAsset> {
  const p = new Preparer(host, options);
  try {
    switch (kind) {
      case 'image':
        await p.image(bytes, file, meta);
        break;
      case 'font': {
        const r = await unpackFont(bytes, host.decompress);
        if (!r.ok) return { ok: false, error: r.error };
        return {
          ok: true,
          sections: [{ kind: 'FONT', data: r.font }],
          settings: {},
          warnings: [],
          font: r.font,
        };
      }
      case 'model':
        await p.model(bytes, meta);
        break;
      case 'environment':
        await p.environment(bytes, file);
        break;
      default:
        return { ok: false, error: 'an unknown kind of asset' };
    }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, error: e.message };
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  return { ok: true, sections: p.sections, settings: p.settings, warnings: p.warnings };
}
