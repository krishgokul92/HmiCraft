/**
 * The proof of the integration kits (Docs/plans/deployment-and-can.md § 3.7): makes a kit of a
 * project as Deploy does, builds it from its own folder with CMake and the Windows version of
 * the template, and runs its check.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/kit-check.mts
 *     [--target qnx|android|other] [--project <folder>] [--pictures exact|auto] [--keep-build]
 *
 * It checks that:
 * - the kit is complete: the files of `kitFiles`, the engine in source, the template app;
 * - every file, folder and function the README and the brief name is in the kit;
 * - the kit builds by itself (the contract header compiles as C++ and as C on the way);
 * - `--check` passes: the reference frames come from HmiCraft Player, which runs on the faster
 *   graphics chip of a laptop with two, while the kit's app runs on the other one;
 * - `--check` fails, with a difference picture, when a reference frame is wrong, and when only
 *   something as small as a warning lamp is missing;
 * - the template without its four places stops with the brief's message;
 * - the app plays the project for 60 frames.
 *
 * Needs: native/tools/build.mjs windows (HmiCraft Player), Visual Studio 2022 and CMake.
 * Output (git-ignored): native/out/kit-check/<kit>/ and summary.json.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/kit-check');
const PLAYER = join(REPO, 'native/build/windows-release/HmiCraftPlayer.exe');

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(name);
  return at > 0 ? process.argv[at + 1]! : fallback;
};
const target = arg('--target', 'qnx') as 'qnx' | 'android' | 'other';
const project = resolve(arg('--project', join(REPO, 'samples/drive-demo')));
const keepBuild = process.argv.includes('--keep-build');
/** `auto`: pictures compressed for the graphics chip (ETC2), as the dialog's second choice. */
const pictures = arg('--pictures', 'exact') as 'exact' | 'auto';

const url = (path: string): string => `file:///${path.replaceAll('\\', '/')}`;
const load = async <T,>(path: string): Promise<T> => (await import(url(path))) as T;
const model = await load<typeof import('../../packages/model/src/index')>(
  join(REPO, 'packages/model/src/index.ts'),
);
const deploy = await load<typeof import('../../packages/deploy/src/index')>(
  join(REPO, 'packages/deploy/src/index.ts'),
);
const { nodeHost, readProjectFiles } = await load<typeof import('../../packages/deploy/node/host')>(
  join(REPO, 'packages/deploy/node/host.ts'),
);

const results: { check: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail?: string): void {
  results.push({ check: name, ok, ...(detail !== undefined ? { detail } : {}) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== undefined ? `: ${detail}` : ''}`);
}

function run(
  command: string,
  args: string[],
  cwd: string,
  timeout = 1_200_000,
): { status: number | null; out: string } {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', timeout, maxBuffer: 1 << 26 });
  return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

if (!existsSync(PLAYER)) {
  console.error('Build HmiCraft Player first: node native/tools/build.mjs windows');
  process.exit(2);
}

// 1. What Deploy makes in the editor: the package, the contract, the frames and the texts.
const { store } = model.loadProject(readProjectFiles(project));
const projectDoc = store.listDocs('project')[0]!.data as Record<string, unknown>;
const name = String(projectDoc['name'] ?? basename(project));
const packed = await deploy.packProject(store, nodeHost(project, await deploy.loadPrepare()), {
  pictures,
});
if (!packed.ok) {
  console.error(packed.problems.map((p) => p.message).join('\n'));
  process.exit(2);
}
const devices = (projectDoc['deviceProfiles'] ?? []) as {
  id: string;
  width: number;
  height: number;
}[];
const active = String(projectDoc['activeDeviceProfile'] ?? '');
// As the editor does (deviceProfile in web-export.ts): the active one, the first, or 1920 × 1080.
const device = devices.find((d) => d.id === active) ??
  devices[0] ?? { id: '', width: 1920, height: 1080 };
const contract = deploy.dataContract(name, store.listDocs());
const frames = deploy.kitFrames(store.listDocs(), device);
const files = await deploy.kitFiles({
  target,
  platformName: target === 'other' ? 'R-Car H3 with INTEGRITY' : '',
  projectName: name,
  package: packed.bytes,
  contract,
  frames,
  device: device.id,
  theme: String(projectDoc['defaultTheme'] ?? ''),
  locale: String(projectDoc['defaultLocale'] ?? ''),
  startScreen: null,
  size: { width: device.width, height: device.height },
  feeds: false,
});

// 2. What the desktop app adds: the engine in source and the template (native.rs, write_kit).
const folder = deploy.kitFolderName(
  name,
  target,
  target === 'other' ? 'R-Car H3 with INTEGRITY' : '',
);
const kit = join(OUT, folder);
const source = join(OUT, 'source');
if (!keepBuild) rmSync(kit, { recursive: true, force: true });
for (const owned of ['data', 'include', 'engine', 'app'])
  rmSync(join(kit, owned), { recursive: true, force: true });
const gathered = run(
  process.execPath,
  [join(REPO, 'native/tools/kit-source.mjs'), '--out', source],
  REPO,
);
check('the kit source is gathered', gathered.status === 0, gathered.out.trim());
mkdirSync(kit, { recursive: true });
for (const part of ['engine', 'include', 'app'])
  cpSync(join(source, part), join(kit, part), { recursive: true });
for (const f of files) {
  mkdirSync(dirname(join(kit, f.path)), { recursive: true });
  writeFileSync(join(kit, f.path), f.bytes);
}
const pkg = files.find((f) => /^data\/[^/]+\.hcpkg$/.test(f.path))!.path;

// 3. The reference frames, drawn by HmiCraft Player.
const recorded = run(PLAYER, [join(kit, pkg), '--record-check', '--quiet'], kit, 300_000);
const recordedFrames = recorded.out.split('\n').filter((l) => l.startsWith('recorded ')).length;
check(
  'HmiCraft Player draws the reference frames',
  recorded.status === 0 && recordedFrames === frames.length,
  `${recordedFrames} of ${frames.length}`,
);

// 4. The kit is complete, and its texts name only what is in it.
for (const path of [
  'CMakeLists.txt',
  'README.md',
  'AGENTS.md',
  'CLAUDE.md',
  'include/artz_engine.h',
  'include/hmi_project.h',
  'engine/CMakeLists.txt',
  'engine/licenses/freetype.txt',
  'app/platform.h',
  'app/platform_template.cpp',
  'app/windows/platform_windows.cpp',
  'app/common/check.cpp',
  'data/app.cfg',
  'data/check/frames.txt',
]) {
  check(`the kit has ${path}`, existsSync(join(kit, path)));
}
const texts = ['README.md', 'AGENTS.md'].map((f) => readFileSync(join(kit, f), 'utf8')).join('\n');
const named = new Set<string>();
for (const m of texts.matchAll(/`((?:app|engine|include|data)\/[^`\s]*)`/g)) named.add(m[1]!);
// Files the team or the agent makes, and patterns.
const made = (p: string): boolean =>
  /platform_(qnx|android|system|<system>)|platform_x\.cpp|<|check-result/.test(p);
const missing = [...named].filter((p) => !made(p) && !existsSync(join(kit, p.replace(/\/$/, ''))));
check(
  'every path the README and the brief name is in the kit',
  missing.length === 0,
  missing.join(', ') || `${named.size} paths`,
);
const sources = [
  readFileSync(join(kit, 'include/artz_engine.h'), 'utf8'),
  ...['app/app.cpp', 'app/platform.h', 'app/signals.h', 'app/app.h'].map((f) =>
    readFileSync(join(kit, f), 'utf8'),
  ),
].join('\n');
const functions = new Set<string>();
for (const m of texts.matchAll(/`((?:artz|platform|signals|app)_[a-z_]+)`/g)) functions.add(m[1]!);
const unknown = [...functions].filter((f) => !sources.includes(`${f}(`));
check(
  'every function they name exists',
  unknown.length === 0,
  unknown.join(', ') || [...functions].join(', '),
);

const demoLine = /before `artz_load`: `([^`]+)`/.exec(texts)?.[1];
check(
  'the line that they give for an app of HmiCraft 1.0.0 is in the app',
  demoLine !== undefined && sources.includes(demoLine),
  demoLine,
);

// 5. The kit builds from its own folder.
const app = files
  .map((f) => new TextDecoder().decode(f.bytes))
  .join('\n')
  .match(/set\(HMI_APP ([a-z0-9-]+)\)/)![1]!;
const configure = run(
  'cmake',
  ['-S', '.', '-B', 'build', '-G', 'Visual Studio 17 2022', '-A', 'x64', '-DHMI_PLATFORM=windows'],
  kit,
);
check(
  'CMake configures the kit',
  configure.status === 0,
  configure.status === 0 ? undefined : configure.out.slice(-2000),
);
const started = Date.now();
const built = run('cmake', ['--build', 'build', '--config', 'Release', '--', '-m'], kit);
const ourWarnings = built.out
  .split('\n')
  .filter((l) => /warning C\d+/.test(l) && !/third_party/.test(l));
check(
  'the kit builds by itself (the contract compiles as C++ and C)',
  built.status === 0,
  built.status === 0 ? `${Math.round((Date.now() - started) / 1000)} s` : built.out.slice(-3000),
);
check(
  'no warnings in our code',
  ourWarnings.length === 0,
  ourWarnings.slice(0, 5).join(' | ') || undefined,
);
const exe = join(kit, 'build/app/Release', `${app}.exe`);

// 6. The check passes on this computer's other graphics chip.
rmSync(join(kit, 'check-result'), { recursive: true, force: true });
const pass = run(exe, ['--check'], kit, 300_000);
check('--check passes', pass.status === 0, pass.out.trim().split('\n').slice(-2).join(' | '));
const report = existsSync(join(kit, 'check-result/report.txt'))
  ? readFileSync(join(kit, 'check-result/report.txt'), 'utf8')
  : '';
check(
  'the report has every frame and the speed',
  frames.every((_, i) => report.includes(`PASS ${deploy.frameNames(frames)[i]}:`)) &&
    report.includes('Speed here'),
);

// 7. A wrong reference frame fails, with a difference picture.
const names = deploy.frameNames(frames);
const checkDir = join(kit, 'data/check');
const victim = join(checkDir, `${names[0]}.png`);
const original = readFileSync(victim);
const other = names.find(
  (n, i) => i > 0 && readFileSync(join(checkDir, `${n}.png`)).length !== original.length,
);
if (other !== undefined) {
  copyFileSync(join(checkDir, `${other}.png`), victim);
  const fail = run(exe, ['--check', '--check-out', 'check-wrong'], kit, 300_000);
  writeFileSync(victim, original);
  check(
    '--check fails when a reference frame is wrong',
    fail.status === 1 && existsSync(join(kit, `check-wrong/${names[0]}.difference.png`)),
    fail.out.split('\n').find((l) => l.startsWith(`FAIL ${names[0]}`)),
  );
} else {
  check('--check fails when a reference frame is wrong', false, 'no second frame to swap in');
}

// A lamp of 20 x 20 px in the reference that the app does not draw: nothing for a whole screen.
const images = await load<typeof import('../../tools/golden/lib/images')>(
  join(REPO, 'tools/golden/lib/images.ts'),
);
const lamp = images.decodePng(original);
for (let y = 40; y < 60; y++) {
  for (let x = 60; x < 80; x++) {
    const at = (y * lamp.width + x) * 4;
    for (let k = 0; k < 3; k++) lamp.data[at + k] = lamp.data[at + k]! < 128 ? 255 : 0;
  }
}
writeFileSync(victim, images.encodePng(lamp));
const small = run(exe, ['--check', '--check-out', 'check-lamp'], kit, 300_000);
writeFileSync(victim, original);
const smallLine = small.out.split('\n').find((l) => l.startsWith(`FAIL ${names[0]}`));
check(
  '--check fails when a lamp is missing, and says where',
  small.status === 1 &&
    /in one square of 16 px, 256 pixels .*, at x \d+, y \d+/.test(smallLine ?? ''),
  smallLine,
);

// 8. The template stops with the brief's message until its four places are filled in.
const reconfigure = run('cmake', ['-S', '.', '-B', 'build', '-DHMI_PLATFORM=template'], kit);
const template = run('cmake', ['--build', 'build', '--config', 'Release', '--target', app], kit);
check(
  "the empty template stops with the brief's message",
  reconfigure.status === 0 &&
    template.status !== 0 &&
    template.out.includes('Fill in the four places'),
);
run('cmake', ['-S', '.', '-B', 'build', '-DHMI_PLATFORM=windows'], kit);
const rebuilt = run('cmake', ['--build', 'build', '--config', 'Release', '--target', app], kit);
check('the Windows version builds again', rebuilt.status === 0);

// 9. The app plays the project.
const play = run(exe, ['--frames', '60'], kit, 120_000);
check('the app plays the project for 60 frames', play.status === 0, play.out.trim().split('\n')[0]);

const failed = results.filter((r) => !r.ok);
writeFileSync(
  join(OUT, 'summary.json'),
  `${JSON.stringify({ target, project: name, kit, results }, null, 2)}\n`,
);
console.log(
  failed.length === 0
    ? `All ${results.length} checks pass. Kit: ${kit}`
    : `${failed.length} of ${results.length} checks fail.`,
);
console.log(`Kit files: ${readdirSync(kit).join(', ')}`);
process.exit(failed.length === 0 ? 0 : 1);
