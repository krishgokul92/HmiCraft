/**
 * The golden demo (samples/drive-demo) for the dev harness: documents bundled as text, asset
 * files as URLs served by Vite, loaded into a model store.
 */
import { buildBundle, loadProject, type Doc, type ProjectStore } from '@hmicraft/model';
import type { AssetBytes } from '@hmicraft/protocol';
import type { BundleDocument } from '@hmicraft/schema';

const SAMPLE = 'samples/drive-demo/';

const texts = import.meta.glob('../../../../samples/drive-demo/**/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const files = import.meta.glob(
  '../../../../samples/drive-demo/assets/**/*.{png,jpg,jpeg,webp,svg,ttf,otf,woff,woff2,glb,hdr}',
  { query: '?url', import: 'default', eager: true },
) as Record<string, string>;

const rel = (path: string): string => path.slice(path.indexOf(SAMPLE) + SAMPLE.length);

const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  woff: 'font/woff',
  woff2: 'font/woff2',
  // 3D (05 § 5.12): glTF binary and Radiance HDR environments.
  glb: 'model/gltf-binary',
  hdr: 'image/vnd.radiance',
};

/** Project-relative path of an asset document's file (`x.png.meta.json` → `x.png`). */
export function assetFilePath(assetDoc: Doc): string {
  return assetDoc.path.replace(/\.meta\.json$/, '');
}

export function loadDemoStore(): ProjectStore {
  return loadProject(Object.entries(texts).map(([path, text]) => ({ path: rel(path), text })))
    .store;
}

/** URL the Vite dev server serves an asset file at (not readable from the sandboxed iframe). */
export function demoAssetUrl(assetDoc: Doc): string {
  const want = assetFilePath(assetDoc);
  for (const [path, url] of Object.entries(files)) if (rel(path) === want) return url;
  return '';
}

export function demoBundle(store: ProjectStore): BundleDocument {
  return buildBundle(store, { assetUrl: demoAssetUrl });
}

/** Bytes of every asset file, for `init.assets` (the protocol extension). */
export async function demoAssetBytes(store: ProjectStore): Promise<Record<string, AssetBytes>> {
  const out: Record<string, AssetBytes> = {};
  for (const doc of store.listDocs('asset')) {
    const url = demoAssetUrl(doc);
    if (url === '') continue;
    const response = await fetch(url);
    if (!response.ok) continue;
    const ext = assetFilePath(doc).split('.').pop()?.toLowerCase() ?? '';
    const mime = MIME[ext];
    out[doc.id] = {
      bytes: await response.arrayBuffer(),
      ...(mime !== undefined ? { mime } : {}),
    };
  }
  return out;
}
