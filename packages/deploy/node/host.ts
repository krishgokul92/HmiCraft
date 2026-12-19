/**
 * The packer's host in Node: files from a folder, decompression from zlib. For tests, the command
 * line and build servers; the editor brings a host of its own. Not part of the package's entry, so
 * that the browser never sees Node's modules.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliDecompress, inflate } from 'node:zlib';

import type { ModelDecoders } from '../src/model';
import type { DeployHost } from '../src/pack';
import type { Prepare } from '../src/prepare';
import { decodePanorama } from '../shared/exr';
import { nodeDecoders } from './decoders';

const BUILT_IN_FONT = new URL(
  '../../std-library/assets/fonts/InterVariable.woff2',
  import.meta.url,
);

/** Files that are not where the project says, by their path in the project (test fixtures). */
export type Links = Readonly<Record<string, string>>;

/** The documents of a project folder, for `loadProject` of `@hmicraft/model`. */
export function readProjectFiles(folder: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      if (name.startsWith('.') || name === 'node_modules') continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.json')) {
        out.push({
          path: relative(folder, path).split(sep).join('/'),
          text: readFileSync(path, 'utf8'),
        });
      }
    }
  };
  walk(folder);
  return out;
}

let loaded: Promise<Required<ModelDecoders>> | null = null;

/** Runs a mesh or texture decoder. They are large, so they are loaded when first needed. */
async function decode<T>(use: (decoders: Required<ModelDecoders>) => Promise<T>): Promise<T> {
  loaded ??= nodeDecoders();
  try {
    return await use(await loaded);
  } catch (e) {
    // After a badly damaged file the module may not work any more: the next file gets a new one.
    loaded = null;
    throw e;
  }
}

export function nodeHost(folder: string, prepare: Prepare, links: Links = {}): DeployHost {
  return {
    prepare,
    read(path) {
      const file = links[path] ?? join(folder, path);
      return Promise.resolve(existsSync(file) ? new Uint8Array(readFileSync(file)) : null);
    },
    async decompress(format, data) {
      const run = promisify(format === 'brotli' ? brotliDecompress : inflate);
      return new Uint8Array(await run(data));
    },
    decodePanorama,
    modelDecoders: {
      draco: (bytes, attributes) => decode((d) => d.draco(bytes, attributes)),
      basis: (ktx2) => decode((d) => d.basis(ktx2)),
    },
    defaultFont: () => Promise.resolve(new Uint8Array(readFileSync(BUILT_IN_FONT))),
  };
}
