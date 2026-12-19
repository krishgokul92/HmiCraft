/**
 * Gathers what every integration kit carries (Docs/plans/deployment-and-can.md § 3.1): the
 * engine in source with its CMake build and the parts of its libraries it uses, and the template
 * app with its Windows version. Deploy copies this folder into each kit and adds the project's
 * own files (the package, the contract, the brief).
 *
 *   node native/tools/kit-source.mjs [--out <folder>]
 *
 * Default folder: apps/editor/src-tauri/native/kit, which the desktop app bundles (not in git).
 * Needs the libraries of native/tools/fetch-deps.mjs.
 */
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(native, '..');
const at = process.argv.indexOf('--out');
const out = at > 0 ? resolve(process.argv[at + 1]) : join(repo, 'apps/editor/src-tauri/native/kit');
const deps = join(native, '.deps');

if (!existsSync(join(deps, 'freetype')) || !existsSync(join(deps, 'harfbuzz'))) {
  console.error('The libraries are missing: run node native/tools/fetch-deps.mjs first.');
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

/** Copies a folder or file; `keep` decides on each file by its path below `from`. */
function copy(from, to, keep = () => true) {
  if (statSync(from).isFile()) {
    mkdirSync(dirname(to), { recursive: true });
    cpSync(from, to);
    return;
  }
  for (const name of readdirSync(from)) {
    const path = join(from, name);
    if (statSync(path).isDirectory()) copy(path, join(to, name), (p) => keep(join(name, p)));
    else if (keep(name)) {
      mkdirSync(to, { recursive: true });
      cpSync(path, join(to, name));
    }
  }
}

const source = (p) => /\.(h|hh|hpp|c|cc|cpp|inc)$/.test(p);

// The engine: our own parts, each with its include/ and src/.
const engine = join(out, 'engine');
cpSync(join(native, 'kit/engine/CMakeLists.txt'), join(engine, 'CMakeLists.txt'));
for (const part of ['core', 'text', 'render', 'host', 'logic', 'engine']) {
  copy(join(native, part), join(engine, part), source);
}

// The libraries, only the parts the engine builds.
const third = join(engine, 'third_party');
const ft = join(deps, 'freetype');
copy(join(ft, 'include'), join(third, 'freetype/include'), source);
for (const module of [
  'base',
  'truetype',
  'cff',
  'sfnt',
  'psaux',
  'psnames',
  'pshinter',
  'smooth',
]) {
  copy(join(ft, 'src', module), join(third, 'freetype/src', module), source);
}
copy(join(native, 'third_party/freetype'), join(third, 'freetype-config'), source);
copy(join(deps, 'harfbuzz/src'), join(third, 'harfbuzz/src'), source);
copy(join(deps, 'yoga/yoga'), join(third, 'yoga/yoga'), source);
copy(join(native, 'third_party/khronos'), join(third, 'khronos'), source);
const licenses = {
  'freetype.txt': 'native/third_party/licenses/freetype.txt',
  'harfbuzz.txt': 'native/third_party/licenses/harfbuzz.txt',
  'yoga.txt': 'native/third_party/licenses/yoga.txt',
  'fdlibm.txt': 'native/third_party/licenses/fdlibm.txt',
  'Inter-OFL.txt': 'packages/std-library/assets/fonts/Inter-OFL.txt',
};
for (const [name, from] of Object.entries(licenses)) {
  copy(join(repo, from), join(engine, 'licenses', name));
}

// The engine's C interface, where the car's code looks for it.
copy(join(native, 'engine/include/artz_engine.h'), join(out, 'include/artz_engine.h'));

// The app: the template, its Windows version, and the parts it shares with HmiCraft Player.
const app = join(out, 'app');
copy(join(native, 'kit/app'), app);
for (const file of ['settings', 'check', 'png']) {
  for (const ext of ['.h', '.cpp']) {
    cpSync(join(native, 'player/common', file + ext), join(app, 'common', file + ext));
  }
}

let files = 0;
let bytes = 0;
const count = (dir) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const s = statSync(path);
    if (s.isDirectory()) count(path);
    else {
      files++;
      bytes += s.size;
    }
  }
};
count(out);
writeFileSync(
  join(out, 'SOURCE.txt'),
  `What every integration kit carries, gathered by native/tools/kit-source.mjs.\n${files} files.\n`,
);
console.log(
  `Kit source: ${files} files, ${(bytes / 1e6).toFixed(1)} MB in ${relative(repo, out) || out}`,
);
