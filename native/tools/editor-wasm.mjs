/**
 * Puts the drawing of the engine into the editor: builds `native/web/editor.cpp` as WebAssembly and
 * copies it to `packages/renderer-native/src/generated/`. Run it after every change of the C++ code
 * that draws; a test fails until then.
 *
 *   node native/tools/editor-wasm.mjs            builds the module and copies it
 *   node native/tools/editor-wasm.mjs --check    only says whether the copy is current
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(native, '../packages/renderer-native/src/generated');

/**
 * Everything the module is made from, as one hash: the C++ code of the engine and its build files.
 * `packages/renderer-native/src/generated.test.ts` calculates the same. Line ends do not count.
 */
export function sourceHash() {
  const files = ['cmake/drawing.cmake', 'cmake/third-party.cmake', 'CMakeLists.txt'];
  const walk = (dir) => {
    for (const name of readdirSync(join(native, dir))) {
      const path = join(dir, name);
      if (statSync(join(native, path)).isDirectory()) walk(path);
      else files.push(path.split('\\').join('/'));
    }
  };
  for (const dir of ['core', 'text', 'render', 'host', 'web']) walk(dir);
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    hash.update(`${file}\n`);
    hash.update(readFileSync(join(native, file), 'utf8').replaceAll('\r\n', '\n'));
    hash.update('\n');
  }
  const deps = JSON.parse(readFileSync(join(native, 'third_party/deps.json'), 'utf8'));
  for (const name of Object.keys(deps).sort()) hash.update(`${name} ${deps[name].sha256}\n`);
  return hash.digest('hex').slice(0, 16);
}

function main(args) {
  const hash = sourceHash();
  const stamp = join(output, 'artz_editor.json');
  if (args.includes('--check')) {
    let current;
    try {
      current = JSON.parse(readFileSync(stamp, 'utf8')).sources;
    } catch {
      current = '';
    }
    console.log(current === hash ? 'current' : `outdated: run node native/tools/editor-wasm.mjs`);
    process.exit(current === hash ? 0 : 1);
  }
  const build = spawnSync(
    process.execPath,
    [join(native, 'tools/build.mjs'), 'web', '--target', 'artz_editor'],
    { stdio: 'inherit' },
  );
  if (build.status !== 0) process.exit(build.status ?? 1);
  const from = join(native, 'build/web-release');
  copyFileSync(join(from, 'artz_editor.wasm'), join(output, 'artz_editor.wasm'));
  // The module always comes from the host (`instantiateWasm`). Without this default URL, bundlers
  // do not copy the file next to the inlined Play page, which could not fetch it anyway.
  const loader = readFileSync(join(from, 'artz_editor.mjs'), 'utf8');
  const url = 'new URL("artz_editor.wasm",import.meta.url).href';
  if (!loader.includes(url)) throw new Error(`artz_editor.mjs: ${url} not found`);
  writeFileSync(join(output, 'artz_editor.mjs'), loader.replace(url, '""'));
  const size = statSync(join(output, 'artz_editor.wasm')).size;
  writeFileSync(stamp, `${JSON.stringify({ sources: hash, wasmBytes: size }, null, 2)}\n`);
  console.log(`${relative(process.cwd(), output)}: artz_editor.wasm ${size} bytes`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
