/** Packs projects inside a browser window, for native/tools/browser-pack.ts. */
import { browserPictures } from '../../../packages/deploy/browser/host';
import { packProject } from '../../../packages/deploy/src/pack';
import { loadPrepare } from '../../../packages/deploy/src/prepare';
import { loadProject } from '../../../packages/model/src/index';

declare global {
  interface Window {
    /** Packs a project that the tool serves and sends the package back. */
    pack?: (name: string) => Promise<{ size: number; problems: string[]; ms: number }>;
  }
}

const bytes = async (r: Response): Promise<Uint8Array> => new Uint8Array(await r.arrayBuffer());

window.pack = async (name) => {
  const files = (await (await fetch(`/project/${name}`)).json()) as {
    path: string;
    text: string;
  }[];
  const { store } = loadProject(files);
  const start = performance.now();
  const result = await packProject(store, {
    ...browserPictures,
    prepare: await loadPrepare(),
    async read(path) {
      const r = await fetch(`/file/${name}/${path}`);
      return r.ok ? bytes(r) : null;
    },
    async decompress(format, data) {
      // Browsers know zlib but not Brotli; the desktop app has it in its own code.
      if (format === 'brotli') {
        return bytes(await fetch('/brotli', { method: 'POST', body: data.slice() }));
      }
      const unpacked = new Blob([data.slice()])
        .stream()
        .pipeThrough(new DecompressionStream('deflate'));
      return bytes(new Response(unpacked));
    },
    defaultFont: async () => bytes(await fetch('/default-font')),
  });
  const ms = performance.now() - start;
  if (!result.ok) return { size: 0, problems: result.problems.map((p) => p.message), ms };
  await fetch(`/result/${name}`, { method: 'POST', body: result.bytes.slice() });
  return {
    size: result.bytes.length,
    problems: result.report.problems.map((p) => `${p.file ?? ''} ${p.message}`),
    ms,
  };
};
