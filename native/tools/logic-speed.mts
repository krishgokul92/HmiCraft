/**
 * Section 9 of Docs/plans/native-engine.md: how long the engine's logic takes for one frame. Each
 * project plays its start screen in Play mode on the stand-in drawing of the behavior tests (in
 * `artz_conformance`), so only the logic is measured: frames of 16.67 ms after 60 frames of warm-up.
 * The numbers of the TypeScript logic of version 1 are in the plan (stage 6e).
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/logic-speed.mts [<project folder>...]
 *
 * Default projects: the folders of D:/HmiProjects and the Drive Demo. Nothing is written into them.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/speed');
const PROOF = join(REPO, 'native/build/windows-release/artz_conformance.exe');
const FRAMES = 600;

const url = (path: string): string => `file:///${path.replaceAll('\\', '/')}`;
const load = async <T,>(path: string): Promise<T> => (await import(url(path))) as T;
const model = await load<typeof import('../../packages/model/src/index')>(
  join(REPO, 'packages/model/src/index.ts'),
);
const { packProject } = await load<typeof import('../../packages/deploy/src/pack')>(
  join(REPO, 'packages/deploy/src/pack.ts'),
);
const { loadPrepare } = await load<typeof import('../../packages/deploy/src/prepare')>(
  join(REPO, 'packages/deploy/src/prepare.ts'),
);
const { nodeHost, readProjectFiles } = await load<typeof import('../../packages/deploy/node/host')>(
  join(REPO, 'packages/deploy/node/host.ts'),
);

type Obj = Record<string, unknown>;
const args = process.argv.slice(2);
const folders =
  args.length > 0
    ? args.map((a) => resolve(a))
    : [
        ...readdirSync('D:/HmiProjects')
          .map((n) => join('D:/HmiProjects', n))
          .filter((f) => existsSync(join(f, 'project.hmc.json'))),
        join(REPO, 'samples/drive-demo'),
      ];
mkdirSync(OUT, { recursive: true });

function stats(ms: number[]): { typical: number; slow: number; most: number } {
  const s = [...ms].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
  return { typical: at(0.5), slow: at(0.95), most: s[s.length - 1]! };
}

const prepare = await loadPrepare();
const rows: string[] = [];
const report: Obj[] = [];
for (const folder of folders) {
  const name = basename(folder);
  const { store } = model.loadProject(readProjectFiles(folder));
  const project = (store.listDocs('project')[0]?.data ?? {}) as Obj;
  const profiles = (project['deviceProfiles'] as Obj[] | undefined) ?? [];
  const device =
    profiles.find((p) => p['id'] === project['activeDeviceProfile']) ?? profiles[0] ?? {};
  const locale = String(project['defaultLocale'] ?? 'en-US');
  const theme = String(project['defaultTheme'] ?? 'day');

  // ---- the engine's logic
  const packed = await packProject(store, nodeHost(folder, prepare));
  if (!packed.ok) {
    console.log(`${name}: cannot be packed`);
    continue;
  }
  const pkg = join(OUT, `${name}.hcpkg`);
  writeFileSync(pkg, packed.bytes);
  const taskPath = join(OUT, `${name}.speed.json`);
  writeFileSync(
    taskPath,
    JSON.stringify({ package: pkg, deviceProfile: device, locale, theme, frames: FRAMES }),
  );
  const run = spawnSync(PROOF, ['--speed', taskPath], { encoding: 'utf8', maxBuffer: 1 << 24 });
  if (run.status !== 0) {
    console.log(`${name}: artz_conformance --speed failed ${run.stderr}`);
    continue;
  }
  const cpp = JSON.parse(run.stdout) as number[];

  const b = stats(cpp);
  const f = (x: number): string => `${x.toFixed(2)} ms`;
  rows.push(`| ${name} | ${f(b.typical)} | ${f(b.slow)} | ${f(b.most)} |`);
  report.push({ name, cpp: b });
  console.log(rows[rows.length - 1]);
}
console.log('\n| Project | Typical | Slow frames (95 %) | Slowest |\n|---|---|---|---|');
for (const r of rows) console.log(r);
writeFileSync(join(OUT, 'speed.json'), JSON.stringify(report, null, 1));
