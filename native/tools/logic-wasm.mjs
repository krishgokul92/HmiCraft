/**
 * Puts the logic of the engine into the editor: builds `native/web/logic.cpp` as WebAssembly and
 * copies it to `packages/logic-native/src/generated/`. Run it after every change of the C++ code of
 * the logic; a test fails until then.
 *
 *   node native/tools/logic-wasm.mjs            builds the module and copies it
 *   node native/tools/logic-wasm.mjs --check    only says whether the copy is current
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(native, '../packages/logic-native/src/generated');

/**
 * Everything the module is made from, as one hash: the C++ code of the logic and its build files.
 * `packages/logic-native/src/generated.test.ts` calculates the same. Line ends do not count.
 */
export function sourceHash() {
  const files = [
    'cmake/logic.cmake',
    'cmake/yoga.cmake',
    'cmake/third-party.cmake',
    'CMakeLists.txt',
    'web/logic.cpp',
  ];
  const walk = (dir) => {
    for (const name of readdirSync(join(native, dir))) {
      const path = join(dir, name);
      if (statSync(join(native, path)).isDirectory()) walk(path);
      else files.push(path.split('\\').join('/'));
    }
  };
  for (const dir of ['core', 'logic']) walk(dir);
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
  const stamp = join(output, 'artz_logic.json');
  if (args.includes('--check')) {
    let current;
    try {
      current = JSON.parse(readFileSync(stamp, 'utf8')).sources;
    } catch {
      current = '';
    }
    console.log(current === hash ? 'current' : `outdated: run node native/tools/logic-wasm.mjs`);
    process.exit(current === hash ? 0 : 1);
  }
  const build = spawnSync(
    process.execPath,
    [join(native, 'tools/build.mjs'), 'web', '--target', 'artz_logic_web'],
    { stdio: 'inherit' },
  );
  if (build.status !== 0) process.exit(build.status ?? 1);
  const from = join(native, 'build/web-release');
  copyFileSync(join(from, 'artz_logic.wasm'), join(output, 'artz_logic.wasm'));
  // The module always comes from the host (`instantiateWasm`), as for the drawing.
  const loader = readFileSync(join(from, 'artz_logic.mjs'), 'utf8');
  const url = 'new URL("artz_logic.wasm",import.meta.url).href';
  if (!loader.includes(url)) throw new Error(`artz_logic.mjs: ${url} not found`);
  writeFileSync(join(output, 'artz_logic.mjs'), loader.replace(url, '""'));
  const size = statSync(join(output, 'artz_logic.wasm')).size;
  writeFileSync(stamp, `${JSON.stringify({ sources: hash, wasmBytes: size }, null, 2)}\n`);
  console.log(`${relative(process.cwd(), output)}: artz_logic.wasm ${size} bytes`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
