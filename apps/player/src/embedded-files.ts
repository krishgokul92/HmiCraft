/**
 * Files inside the page itself (07 § 7.25): a client demo is one HTML file that opens from a disk,
 * where a page may not read other files. Each file is a `<script type="text/plain">` with its
 * path, its type and its bytes, packed with gzip and written in base64. The player gets them as
 * bytes with `init`, as the Play page in the editor does, and asks the network for nothing.
 */
import type { AssetBytes, InitPayload } from '@hmicraft/protocol';
import type { BundleDocument } from '@hmicraft/schema';

/** Marks the scripts that hold a file. */
export const FILE_ATTRIBUTE = 'data-hmicraft-file';
export const NOTICES_FILE = 'THIRD_PARTY_NOTICES.txt';

const MIME: Readonly<Record<string, string>> = {
  json: 'application/json',
  txt: 'text/plain',
  wasm: 'application/wasm',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  glb: 'model/gltf-binary',
  hdr: 'image/vnd.radiance',
  csv: 'text/csv',
};

/** Bytes of a base64 text. */
export function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64.trim());
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

async function unpack(base64: string): Promise<ArrayBuffer> {
  const packed = new Blob([bytesOf(base64)]).stream();
  return new Response(packed.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** The files of the page by path, or null for a page without files. They leave the page. */
export async function readEmbedded(doc: Document): Promise<Map<string, ArrayBuffer> | null> {
  const scripts = [...doc.querySelectorAll<HTMLScriptElement>(`script[${FILE_ATTRIBUTE}]`)];
  if (scripts.length === 0) return null;
  const files = await Promise.all(
    scripts.map(async (s): Promise<[string, ArrayBuffer]> => {
      const text = s.textContent ?? '';
      s.remove();
      return [s.getAttribute(FILE_ATTRIBUTE) ?? '', await unpack(text)];
    }),
  );
  return new Map(files);
}

/** What `init` gets instead of addresses. */
export function embeddedInit(
  files: ReadonlyMap<string, ArrayBuffer>,
  engine: { wasm: string; font: string; logic: string },
): { bundle: BundleDocument } & Pick<InitPayload, 'assets' | 'engine'> {
  const need = (path: string): ArrayBuffer => {
    const name = path.slice(path.lastIndexOf('/') + 1);
    for (const [p, bytes] of files) if (p === path || p.endsWith(`/${name}`)) return bytes;
    throw new Error(`The demo is not complete: ${name} is missing`);
  };
  const assets: Record<string, AssetBytes> = {};
  for (const [path, bytes] of files) {
    const at = /^assets\/(ast_[A-Za-z0-9]+)\.(\w+)$/.exec(path);
    if (at === null) continue;
    const mime = MIME[at[2]!.toLowerCase()];
    assets[at[1]!] = mime === undefined ? { bytes } : { bytes, mime };
  }
  return {
    bundle: JSON.parse(new TextDecoder().decode(need('bundle.json'))) as BundleDocument,
    assets,
    engine: { wasm: need(engine.wasm), font: need(engine.font), logic: need(engine.logic) },
  };
}
