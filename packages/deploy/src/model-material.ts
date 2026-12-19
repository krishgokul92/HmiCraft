/** The materials of a glTF file and the pictures they use, in the form of the package (12.10). */
import type { AlphaMode } from '@hmicraft/runtime-core';

import { ModelError } from './model-error';
import { array, extension, finite, numbers, object, type Gltf, type Json } from './model-gltf';
import { sinCos, srgbByte } from './model-math';

export type ModelPicture = { color: boolean; normal: boolean } & (
  | { kind: 'file'; bytes: Uint8Array; mimeType: string }
  | { kind: 'pixels'; width: number; height: number; data: Uint8Array }
);

/** Reads a KTX2 picture with Basis Universal data as RGBA. */
export type BasisDecoder = (
  ktx2: Uint8Array,
) => Promise<{ width: number; height: number; data: Uint8Array }>;

/** The textures of a material, in the order of the package. */
export const TEXTURE_USES = [
  'baseColor',
  'metallicRoughness',
  'normal',
  'occlusion',
  'emissive',
  'clearcoat',
  'clearcoatRoughness',
  'clearcoatNormal',
  'specular',
  'specularColor',
] as const;
export type TextureUse = (typeof TEXTURE_USES)[number];

const COLOR_USES: readonly TextureUse[] = ['baseColor', 'emissive', 'specularColor'];
const NORMAL_USES: readonly TextureUse[] = ['normal', 'clearcoatNormal'];

/** A picture as a material uses it. */
export interface TextureReference {
  picture: number;
  /** Which texture coordinates: 0 or 1. */
  coordinates: number;
  /** 0 repeat, 1 stop at the edge, 2 repeat mirrored. */
  wrapS: number;
  wrapT: number;
  /** 0 nearest, 1 linear. */
  magnify: number;
  /** 0 nearest, 1 linear; with smaller versions 2 nearest of nearest, 3 linear of nearest,
   *  4 nearest of linear, 5 linear of linear. */
  minify: number;
  /** Texture coordinates to the picture: two rows of three. */
  transform: readonly number[];
}

export interface Material {
  name: string | null;
  alphaMode: AlphaMode;
  doubleSided: boolean;
  unlit: boolean;
  /** Linear, with alpha. */
  baseColor: number[];
  metallic: number;
  roughness: number;
  emissive: number[];
  emissiveStrength: number;
  normalScale: number;
  occlusionStrength: number;
  alphaCutoff: number;
  clearcoat: number;
  clearcoatRoughness: number;
  clearcoatNormalScale: number;
  ior: number;
  specular: number;
  specularColor: number[];
  textures: Partial<Record<TextureUse, TextureReference>>;
}

/** The values of a material that has none, as glTF defines them. */
const DEFAULTS: Omit<Material, 'textures'> = {
  name: null,
  alphaMode: 'opaque',
  doubleSided: false,
  unlit: false,
  baseColor: [1, 1, 1, 1],
  metallic: 1,
  roughness: 1,
  emissive: [0, 0, 0],
  emissiveStrength: 1,
  normalScale: 1,
  occlusionStrength: 1,
  alphaCutoff: 0.5,
  clearcoat: 0,
  clearcoatRoughness: 0,
  clearcoatNormalScale: 1,
  ior: 1.5,
  specular: 1,
  specularColor: [1, 1, 1],
};

export const DEFAULT_MATERIAL: Material = { ...DEFAULTS, textures: {} };

/** Extensions whose content `readMaterial` carries over, or that change nothing to look at. */
const KNOWN_EXTENSIONS: ReadonlySet<string> = new Set([
  'KHR_materials_unlit',
  'KHR_materials_emissive_strength',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_xmp_json_ld',
]);

/**
 * The name of item `i` of the file. Items without one are called by their number, as in today's
 * engine (`gltf-info.ts` of renderer-web).
 */
export function nameOf(item: unknown, i: number, fallback: string): string {
  const name = object(item)['name'];
  return typeof name === 'string' && name !== '' ? name : `${fallback}${i}`;
}

/** Linear colors as `#RRGGBBFF` in sRGB. */
export function linearToHex(rgb: readonly number[]): string {
  const hex = (i: number): string =>
    srgbByte(rgb[i] ?? 0)
      .toString(16)
      .padStart(2, '0');
  return `#${hex(0)}${hex(1)}${hex(2)}FF`.toUpperCase();
}

const WRAPS: Readonly<Record<number, number>> = { 10497: 0, 33071: 1, 33648: 2 };
const MAGNIFY: Readonly<Record<number, number>> = { 9728: 0, 9729: 1 };
const MINIFY: Readonly<Record<number, number>> = {
  9728: 0,
  9729: 1,
  9984: 2,
  9985: 3,
  9986: 4,
  9987: 5,
};

/** What `KHR_texture_transform` does: scale, then turn, then move. */
function transformOf(transform: Json): number[] {
  const [x, y] = numbers(transform['offset'], [0, 0]) as [number, number];
  const [sx, sy] = numbers(transform['scale'], [1, 1]) as [number, number];
  const [sin, cos] = sinCos(finite(transform['rotation'], 0));
  return [sx * cos, sy * sin, x, 0 - sx * sin, sy * cos, y];
}

/** Reads materials and collects the pictures they use. */
export class MaterialReader {
  readonly pictures: ModelPicture[] = [];
  /** The number of a picture by image and use, or null if it cannot be used. */
  private readonly known = new Map<string, number | null>();

  constructor(
    private readonly gltf: Gltf,
    private readonly basis: BasisDecoder | undefined,
    /** Takes note of something that is not carried over. */
    private readonly note: (feature: string, where: string) => void,
  ) {}

  /** `used`: something in the model has this material, so its pictures are needed. */
  async material(index: number, used: boolean): Promise<Material> {
    const json = object(this.gltf.items('materials')[index]);
    const name = nameOf(json, index, 'material_');
    const pbr = object(json['pbrMetallicRoughness']);
    const unlit = extension(json, 'KHR_materials_unlit') !== null;
    const coat = extension(json, 'KHR_materials_clearcoat');
    const specular = extension(json, 'KHR_materials_specular');
    const ior = extension(json, 'KHR_materials_ior');
    const strength = extension(json, 'KHR_materials_emissive_strength');
    const mode = json['alphaMode'];
    const scaleOf = (texture: unknown): number => finite(object(texture)['scale'], 1);

    const material: Material = {
      name,
      alphaMode: mode === 'BLEND' ? 'blend' : mode === 'MASK' ? 'mask' : 'opaque',
      doubleSided: json['doubleSided'] === true,
      unlit,
      baseColor: numbers(pbr['baseColorFactor'], DEFAULTS.baseColor),
      metallic: finite(pbr['metallicFactor'], DEFAULTS.metallic),
      roughness: finite(pbr['roughnessFactor'], DEFAULTS.roughness),
      emissive: numbers(json['emissiveFactor'], DEFAULTS.emissive),
      emissiveStrength: finite(strength?.['emissiveStrength'], DEFAULTS.emissiveStrength),
      normalScale: scaleOf(json['normalTexture']),
      occlusionStrength: finite(object(json['occlusionTexture'])['strength'], 1),
      alphaCutoff: finite(json['alphaCutoff'], DEFAULTS.alphaCutoff),
      clearcoat: finite(coat?.['clearcoatFactor'], DEFAULTS.clearcoat),
      clearcoatRoughness: finite(coat?.['clearcoatRoughnessFactor'], DEFAULTS.clearcoatRoughness),
      clearcoatNormalScale: scaleOf(coat?.['clearcoatNormalTexture']),
      // 0 stands for a surface that mirrors everything; as a very large number it needs no case of
      // its own.
      ior: finite(ior?.['ior'], DEFAULTS.ior) || 1000,
      specular: finite(specular?.['specularFactor'], DEFAULTS.specular),
      specularColor: numbers(specular?.['specularColorFactor'], DEFAULTS.specularColor),
      textures: {},
    };
    if (!used) return material;

    const where = `material "${name}"`;
    const sources: Record<TextureUse, unknown> = {
      baseColor: pbr['baseColorTexture'],
      metallicRoughness: pbr['metallicRoughnessTexture'],
      normal: json['normalTexture'],
      occlusion: json['occlusionTexture'],
      emissive: json['emissiveTexture'],
      clearcoat: coat?.['clearcoatTexture'],
      clearcoatRoughness: coat?.['clearcoatRoughnessTexture'],
      clearcoatNormal: coat?.['clearcoatNormalTexture'],
      specular: specular?.['specularTexture'],
      specularColor: specular?.['specularColorTexture'],
    };
    for (const use of TEXTURE_USES) {
      // Light changes nothing on an unlit surface, so only its color counts.
      if (sources[use] === undefined || (unlit && use !== 'baseColor')) continue;
      const texture = await this.texture(object(sources[use]), use, where);
      if (texture !== null) material.textures[use] = texture;
    }
    if (!unlit) {
      for (const e of Object.keys(object(json['extensions']))) {
        if (!KNOWN_EXTENSIONS.has(e)) this.note(e, where);
      }
    }
    return material;
  }

  private async texture(
    info: Json,
    use: TextureUse,
    where: string,
  ): Promise<TextureReference | null> {
    const texture = this.gltf.item('textures', info['index'], where);
    const transform = extension(info, 'KHR_texture_transform') ?? {};
    const coordinates = finite(transform['texCoord'] ?? info['texCoord'], 0);
    if (coordinates !== 0 && coordinates !== 1) {
      this.note(`texture coordinates number ${coordinates}`, where);
      return null;
    }
    const picture = await this.picture(texture, use, where);
    if (picture === null) return null;
    const sampler = object(array(this.gltf.json['samplers'])[finite(texture['sampler'], -1)]);
    return {
      picture,
      coordinates,
      wrapS: WRAPS[finite(sampler['wrapS'], 0)] ?? 0,
      wrapT: WRAPS[finite(sampler['wrapT'], 0)] ?? 0,
      magnify: MAGNIFY[finite(sampler['magFilter'], 0)] ?? 1,
      minify: MINIFY[finite(sampler['minFilter'], 0)] ?? 5,
      transform: transformOf(transform),
    };
  }

  /** The number of the picture of a texture. The same image may be needed in several forms. */
  private async picture(texture: Json, use: TextureUse, where: string): Promise<number | null> {
    const packed = extension(texture, 'KHR_texture_basisu')?.['source'];
    const plain =
      extension(texture, 'EXT_texture_webp')?.['source'] ??
      extension(texture, 'EXT_texture_avif')?.['source'] ??
      texture['source'];
    if (packed !== undefined && this.basis === undefined && plain === undefined) {
      throw new ModelError('it needs KHR_texture_basisu, and no decoder for it is given');
    }
    const ktx2 = packed !== undefined && this.basis !== undefined;
    const source = ktx2 ? packed : plain;
    const color = COLOR_USES.includes(use);
    const normal = NORMAL_USES.includes(use);
    const key = `${String(source)}:${String(color)}:${String(normal)}`;
    const known = this.known.get(key);
    if (known !== undefined) return known;

    const image = source === undefined ? null : this.gltf.image(source);
    let number: number | null = null;
    if (image === null) {
      this.note('a picture that is not inside the file', where);
    } else if (image.bytes.length > 0) {
      number = this.pictures.length;
      if (ktx2 && this.basis !== undefined) {
        const { width, height, data } = await this.basis(image.bytes);
        this.pictures.push({ color, normal, kind: 'pixels', width, height, data });
      } else {
        this.pictures.push({ color, normal, kind: 'file', ...image });
      }
    }
    this.known.set(key, number);
    return number;
  }
}
