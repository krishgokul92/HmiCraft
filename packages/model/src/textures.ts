/**
 * Texture size estimates of asset metas (02 § 2.12, 07 § 7.9), for the texture budget rules and
 * the editor's size readouts: images decoded to RGBA8 after `maxSize`, ×4/3 with mipmaps; models
 * by their `stats.textureMB`; environment maps by their `stats` (RGBA8 per face, ×4/3 when the
 * file stores mip levels). Fonts, data and metas without stats count 0.
 */
import { getObjectDefaults } from '@hmicraft/schema';
import { isJsonObject } from './json';
import type { JsonObject } from './types';

export const MIB = 1024 * 1024;

/**
 * Bytes per texel of a shadow map (P1, 05 § 5.12): a 32-bit depth texel plus the RGBA8 color
 * texel a WebGL render target carries (renderer-web allocates both).
 */
export const SHADOW_MAP_TEXEL_BYTES = 8;

/**
 * The side of a light's shadow map from its `shadowMapSize` prop (props.json: 256–4096, default
 * 2048), rounded down to a power of two like the renderer; non-literal values count as the default.
 */
export function shadowMapSide(value: unknown): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : 2048;
  const v = Math.min(4096, Math.max(256, raw));
  return Math.pow(2, Math.floor(Math.log2(v)));
}

const IMAGE_DEFAULTS = getObjectDefaults('imageAsset') ?? {};

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function statsOf(meta: JsonObject): JsonObject | undefined {
  const stats = meta['stats'];
  return isJsonObject(stats) ? stats : undefined;
}

/** Decoded size of an image asset after `maxSize`, or undefined without stats. */
export function imageDimensions(meta: JsonObject): { width: number; height: number } | undefined {
  const stats = statsOf(meta);
  const w = num(stats?.['width']);
  const h = num(stats?.['height']);
  if (w === undefined || h === undefined) return undefined;
  const maxSize = num(meta['maxSize'] ?? IMAGE_DEFAULTS['maxSize']);
  const longest = Math.max(w, h);
  if (maxSize === undefined || longest <= maxSize) return { width: w, height: h };
  const scale = maxSize / longest;
  return { width: Math.round(w * scale), height: Math.round(h * scale) };
}

/** Size of an environment map (02 § 2.12). */
export interface EnvironmentDimensions {
  /** Per face for cubemaps, in px. */
  width: number;
  height: number;
  /** 1, or 6 for a cubemap. */
  faces: number;
  /** Mip levels the file stores (1 = none). */
  levels: number;
}

/** The `stats` of an environment asset meta (absent `faces`/`levels` = 1), or undefined. */
export function environmentDimensions(meta: JsonObject): EnvironmentDimensions | undefined {
  if (meta['kind'] !== 'environment') return undefined;
  const stats = statsOf(meta);
  const width = num(stats?.['width']);
  const height = num(stats?.['height']);
  if (width === undefined || height === undefined) return undefined;
  return {
    width,
    height,
    faces: num(stats?.['faces']) ?? 1,
    levels: num(stats?.['levels']) ?? 1,
  };
}

/**
 * The largest texture side of an asset in px, as the texture-size rule checks it: an image after
 * `maxSize`, a model's `stats.maxTextureSize`, an environment map's width or height (per face).
 * Undefined without stats and for other kinds.
 */
export function largestTextureSide(meta: JsonObject): number | undefined {
  switch (meta['kind']) {
    case 'image': {
      const dims = imageDimensions(meta);
      return dims === undefined ? undefined : Math.max(dims.width, dims.height);
    }
    case 'model':
      return num(statsOf(meta)?.['maxTextureSize']);
    case 'environment': {
      const dims = environmentDimensions(meta);
      return dims === undefined ? undefined : Math.max(dims.width, dims.height);
    }
    default:
      return undefined;
  }
}

/**
 * Estimated GPU bytes of an asset: decoded RGBA8 images (×4/3 with mipmaps), model textures,
 * environment maps (every face, ×4/3 when the file stores mip levels).
 */
export function textureBytes(meta: JsonObject): number {
  if (meta['kind'] === 'image') {
    const dims = imageDimensions(meta);
    if (dims === undefined) return 0;
    const mipmaps = (meta['mipmaps'] ?? IMAGE_DEFAULTS['mipmaps']) === true;
    return dims.width * dims.height * 4 * (mipmaps ? 4 / 3 : 1);
  }
  if (meta['kind'] === 'model') {
    const mb = num(statsOf(meta)?.['textureMB']);
    return mb === undefined ? 0 : mb * MIB;
  }
  if (meta['kind'] === 'environment') {
    const dims = environmentDimensions(meta);
    if (dims === undefined) return 0;
    return dims.width * dims.height * 4 * dims.faces * (dims.levels > 1 ? 4 / 3 : 1);
  }
  return 0;
}
