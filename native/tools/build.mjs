/**
 * Configures and builds the native engine.
 *
 *   node native/tools/build.mjs windows [--debug] [--target <name>] [--test]
 *   node native/tools/build.mjs web     [--debug] [--target <name>]
 *
 * `--suffix <text>` builds in a folder of its own, so two builds can run at the same time.
 * `--sanitize` (Windows) stops a program at the first wrong use of memory; use it with a suffix.
 * `--symbols` keeps the names of functions in an optimized build, for profiles.
 * Output: native/build/<platform>-<release|debug><suffix>/. Windows needs Visual Studio 2022 with C++;
 * the web build uses the Emscripten in native/.deps (tools/fetch-deps.mjs). Both use Ninja.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const platform = args[0];
if (platform !== 'windows' && platform !== 'web') {
  console.error('Usage: build.mjs windows|web [--debug] [--target <name>] [--test]');
  process.exit(2);
}
const debug = args.includes('--debug');
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const target = option('--target');
const suffix = option('--suffix') ?? '';
const out = join(root, 'build', `${platform}-${debug ? 'debug' : 'release'}${suffix}`);

function run(command, list, env) {
  const r = spawnSync(command, list, { stdio: 'inherit', env, cwd: root });
  if (r.error) throw r.error;
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function visualStudio() {
  const vswhere = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Microsoft Visual Studio/Installer/vswhere.exe',
  );
  const find = (...more) =>
    spawnSync(vswhere, ['-latest', '-products', '*', ...more, '-property', 'installationPath'], {
      encoding: 'utf8',
    }).stdout.trim();
  // An edition with both the compiler and CMake's Ninja.
  return find(
    '-requires',
    'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-requires',
    'Microsoft.VisualStudio.Component.VC.CMake.Project',
  );
}

/** The environment `vcvars64.bat` sets up. */
function visualStudioEnv(vs) {
  const bat = join(vs, 'VC/Auxiliary/Build/vcvars64.bat');
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `""${bat}" >nul && set"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (r.status !== 0) throw new Error(`vcvars64.bat failed: ${r.stderr}`);
  const env = {};
  for (const line of r.stdout.split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) env[line.slice(0, i)] = line.slice(i + 1);
  }
  return env;
}

const vs = visualStudio();
const ninjaDir = join(vs, 'Common7/IDE/CommonExtensions/Microsoft/CMake/Ninja');
const ninja = join(ninjaDir, 'ninja.exe');
if (!existsSync(ninja)) throw new Error(`Ninja not found at ${ninja}`);
const configure = [
  '-S',
  root,
  '-B',
  out,
  '-G',
  'Ninja',
  `-DCMAKE_MAKE_PROGRAM=${ninja.replaceAll('\\', '/')}`,
  `-DCMAKE_BUILD_TYPE=${debug ? 'Debug' : 'Release'}`,
  ...(args.includes('--sanitize') ? ['-DARTZ_SANITIZE=ON'] : []),
  ...(args.includes('--symbols') ? ['-DARTZ_SYMBOLS=ON'] : []),
];

let env;
if (platform === 'windows') {
  env = visualStudioEnv(vs);
} else {
  const em = join(root, '.deps', 'emscripten');
  const config = join(root, 'build', 'emscripten.config');
  const unix = (p) => p.replaceAll('\\', '/');
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(
    config,
    `LLVM_ROOT = '${unix(join(em, 'bin'))}'\nBINARYEN_ROOT = '${unix(em)}'\nNODE_JS = '${unix(process.execPath)}'\nCACHE = '${unix(join(root, 'build', 'emscripten-cache'))}'\n`,
  );
  env = { ...process.env, EM_CONFIG: config };
  env.PATH = [join(em, 'emscripten'), env.PATH ?? env.Path ?? ''].join(delimiter);
  configure.push(
    `-DCMAKE_TOOLCHAIN_FILE=${unix(join(em, 'emscripten/cmake/Modules/Platform/Emscripten.cmake'))}`,
  );
}

if (!existsSync(join(out, 'build.ninja'))) run('cmake', configure, env);
run('cmake', ['--build', out, ...(target ? ['--target', target] : [])], env);
if (args.includes('--test')) run(join(out, 'artz_tests.exe'), [], env);
