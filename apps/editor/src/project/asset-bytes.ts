/** The files of assets as the Play page and the vehicle view get them. */
import type { Doc } from '@hmicraft/model';
import type { AssetBytes } from '@hmicraft/protocol';

export const ASSET_MIME: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  hdr: 'image/vnd.radiance',
  exr: 'image/x-exr',
  ktx2: 'image/ktx2',
  json: 'application/json',
};

/** Reads an asset document's file through `read` and labels it with its MIME type. */
export async function assetBytesOf(
  assetDoc: Doc,
  read: (relPath: string) => Promise<Uint8Array>,
): Promise<AssetBytes | null> {
  const rel = assetDoc.path.replace(/\.meta\.json$/, '');
  if (rel === assetDoc.path) return null;
  const data = await read(rel);
  // Copy into an ArrayBuffer of its own so it can be transferred.
  const bytes = data.slice().buffer;
  const mime = ASSET_MIME[rel.split('.').pop()?.toLowerCase() ?? ''];
  return mime ? { bytes, mime } : { bytes };
}
