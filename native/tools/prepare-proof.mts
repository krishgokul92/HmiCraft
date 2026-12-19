/**
 * Prepares real files with the WebAssembly module of the deploy tool and with the native build,
 * and checks that both give the same bytes. Prints sizes and times.
 *
 *   node native/tools/build.mjs windows --suffix -prepare --target proof_prepare
 *   corepack pnpm --filter @hmicraft/schema exec tsx <repo>/native/tools/prepare-proof.mts <file or folder>...
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { loadPrepare, type PictureOptions } from '../../packages/deploy/src/prepare';

const PROGRAM = resolve(import.meta.dirname, '../build/windows-release-prepare/proof_prepare.exe');
const WAYS: Record<string, PictureOptions> = {
  exact: { color: true, mipmaps: false, maxSize: null, compression: 'exact', premultiply: true },
  etc2: { color: true, mipmaps: true, maxSize: null, compression: 'etc2', premultiply: true },
  auto: { color: true, mipmaps: false, maxSize: null, compression: 'auto', premultiply: true },
};

function filesOf(path: string): string[] {
  if (statSync(path).isFile()) return [path];
  return readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(png|jpe?g|hdr)$/i.test(f))
    .map((f) => join(path, f));
}

const files = process.argv.slice(2).flatMap(filesOf);
const native = spawnSync(PROGRAM, files, { encoding: 'utf8', maxBuffer: 1 << 26 });
if (native.status !== 0) throw new Error(native.stderr || `${PROGRAM} stopped`);
const lines = native.stdout
  .trim()
  .split(/\r?\n/)
  .map((l) => l.split(' '));

const prepare = await loadPrepare();
let different = 0;
let sections = 0;
const kb = (n: number): string => `${(n / 1024).toFixed(0)} KB`;

files.forEach((path, i) => {
  const mine = lines.filter((l) => l[0] === String(i + 1));
  const of = (way: string): string[] | undefined => mine.find((l) => l[1] === way);
  const bytes = new Uint8Array(readFileSync(path));
  /** Runs one way here and compares with the native result. */
  const compare = (way: string, make: () => Uint8Array): { size: number; ms: string } => {
    const start = performance.now();
    const section = make();
    const ms = (performance.now() - start).toFixed(0);
    const hash = prepare.hash64(section).toString(16).padStart(16, '0');
    sections++;
    if (of(way)?.[2] !== hash) {
      different++;
      console.log(`  ${way}: DIFFERENT, here ${hash}, native ${of(way)?.[2]}`);
    }
    return { size: section.length, ms: `${ms} ms (native ${Number(of(way)?.[4]).toFixed(0)})` };
  };
  if (path.toLowerCase().endsWith('.hdr')) {
    const read = prepare.decodeHdr(bytes);
    if (!read.ok) return console.log(`${basename(path)}: ${read.error}`);
    const { width, height } = read.panorama;
    const light = compare('light', () => prepare.environment(read.panorama, { background: true }));
    console.log(`${basename(path)} ${width}×${height}: ${kb(light.size)}, ${light.ms}`);
    return;
  }
  const read = prepare.decodePicture(bytes);
  if (!read.ok) return console.log(`${basename(path)}: ${read.error}`);
  const { width, height } = read.pixels;
  const exact = compare('exact', () => prepare.picture(read.pixels, WAYS['exact']!).section);
  const etc2 = compare('etc2', () => prepare.picture(read.pixels, WAYS['etc2']!).section);
  let format = '';
  compare('auto', () => {
    const made = prepare.picture(read.pixels, WAYS['auto']!);
    format = made.format;
    return made.section;
  });
  const [, , edges, steps, quality] = of('harm') ?? [];
  console.log(
    `${basename(path)} ${width}×${height}: file ${kb(bytes.length)}, exact ${kb(exact.size)} ` +
      `in ${exact.ms}, read in ${of('read')?.[2]} ms; ETC2 with levels ${kb(etc2.size)} in ${etc2.ms}, ` +
      `${quality} dB; auto: ${format} (edges ${(Number(edges) / 10).toFixed(2)} %, steps ${(Number(steps) / 10).toFixed(2)} %)` +
      read.warnings.map((w) => `; ${w}`).join(''),
  );
});
console.log(`${sections} sections of ${files.length} files, ${different} different`);
process.exit(different === 0 ? 0 : 1);
