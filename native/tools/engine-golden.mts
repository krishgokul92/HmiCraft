/**
 * Stage 6a: plays the golden fixtures with the whole engine as on a target (logic and drawing in
 * C++, `proof_engine`) and compares the pictures with the editor's (`expected.png`: the same
 * engine in WebAssembly, in a browser).
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/engine-golden.mts [<text>...]
 *
 * Only fixtures whose name contains one of the texts, if any are given. The limits of stage 0: in
 * 2D no pixel more than 4 of 255 steps apart, in 3D at most 0.2 % of the pixels more than 16.
 * The expected pictures come from a browser's software graphics; where a recording was drawn on
 * this computer's graphics chip (`proof_scene`, native/out/pictures, from stage 4), the pictures
 * are also compared with it, which must give the same pixels where the recording is current. A
 * fixture passes within the limits, or when it has the same pixels.
 * Fixtures with vector pictures are packed in a browser (browser-pack.ts). Output (git-ignored):
 * native/out/engine/<fixture>.hcpkg, .task.json, .rgba, .rgba.json and engine.html.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/engine');
const PROOF = join(REPO, 'native/build/windows-release/proof_engine.exe');
const GOLDEN = join(REPO, 'conformance/golden');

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
const images = await load<typeof import('../../tools/golden/lib/images')>(
  join(REPO, 'tools/golden/lib/images.ts'),
);

/** `time.now` of every golden fixture: 2026-01-15 09:41:00 UTC (`tools/golden/page/main.ts`). */
const FIXED_EPOCH = Date.UTC(2026, 0, 15, 9, 41, 0);
const LIMIT_2D = 4;
const LIMIT_3D = 16;
const SHARE_3D = 0.002;

type Obj = Record<string, unknown>;
const filters = process.argv.slice(2);
const names = readdirSync(GOLDEN)
  .filter((n) => existsSync(join(GOLDEN, n, 'project.hmc.json')))
  .filter((n) => filters.length === 0 || filters.some((f) => n.includes(f)));
mkdirSync(OUT, { recursive: true });
if (!existsSync(PROOF)) {
  console.error(
    `Build proof_engine first: node native/tools/build.mjs windows --target proof_engine`,
  );
  process.exit(2);
}

// ---- pack every fixture
const prepare = await loadPrepare();
const tasks: string[] = [];
const browser: string[] = [];
for (const name of names) {
  const folder = join(GOLDEN, name);
  const fixture = JSON.parse(readFileSync(join(folder, 'fixture.json'), 'utf8')) as Obj;
  const links = Object.fromEntries(
    Object.entries((fixture['links'] as Record<string, string> | undefined) ?? {}).map(([k, v]) => [
      k,
      join(REPO, v),
    ]),
  );
  const { store } = model.loadProject(readProjectFiles(folder));
  const result = await packProject(store, nodeHost(folder, prepare, links));
  const pkg = join(OUT, `${name}.hcpkg`);
  const problems = result.ok ? result.report.problems : result.problems;
  const needsBrowser = problems.some((p) =>
    /vector picture|\.svg$/i.test(`${p.message} ${p.file ?? ''}`),
  );
  if (needsBrowser) browser.push(`${name}=${folder}`);
  else if (!result.ok) {
    console.log(`${name}: cannot be packed: ${JSON.stringify(result.problems)}`);
    continue;
  } else writeFileSync(pkg, result.bytes);
  const task = {
    package: pkg,
    out: join(OUT, `${name}.rgba`),
    mode: fixture['mode'] ?? 'design',
    deviceProfile: typeof fixture['deviceProfile'] === 'string' ? fixture['deviceProfile'] : '',
    locale: fixture['locale'] ?? '',
    theme: fixture['theme'] ?? '',
    seed: fixture['seed'] ?? 0,
    rootDocId: fixture['rootDocId'] ?? '',
    steps: fixture['steps'] ?? [],
    calls: fixture['calls'] ?? [],
    inputs: fixture['inputs'] ?? [],
    background: fixture['background'] ?? '#000000',
    resolution: fixture['resolution'] ?? 1,
    missingImage: 'checkerboard',
    clock: FIXED_EPOCH,
  };
  const taskPath = join(OUT, `${name}.task.json`);
  writeFileSync(taskPath, JSON.stringify(task, null, 1));
  tasks.push(taskPath);
}
// Vector pictures are drawn by a browser, as the editor's deploy does.
if (browser.length > 0) {
  const r = spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'native/tools/browser-pack.ts'), ...browser],
    {
      stdio: 'inherit',
    },
  );
  if (r.status !== 0) console.log('browser-pack.ts failed');
  for (const b of browser) {
    const name = b.slice(0, b.indexOf('='));
    const made = join(REPO, 'native/out/browser-packages', `${name}.hcpkg`);
    if (existsSync(made)) writeFileSync(join(OUT, `${name}.hcpkg`), readFileSync(made));
    else console.log(`${name}: the browser made no package`);
  }
}

// ---- play them
const run = spawnSync(PROOF, tasks, { encoding: 'utf8' });
if (run.stdout.trim() !== '') console.log(run.stdout.trim());
if (run.stderr.trim() !== '') console.log(run.stderr.trim());

// ---- compare with the editor's new drawing
interface Row {
  name: string;
  status: 'pass' | 'fail' | 'missing';
  is3d: boolean;
  worst: number;
  over4: number;
  over16: number;
  pixels: number;
  log: string[];
  /** Largest difference to the recording drawn on this chip, or -1 without such a picture. */
  chip: number;
}
const rows: Row[] = [];
const PICTURES = join(REPO, 'native/out/pictures');
function chipDifference(name: string, a: { width: number; height: number; data: Buffer }): number {
  const path = join(PICTURES, `${name}.windows.rgba`);
  if (!existsSync(path)) return -1;
  const raw = readFileSync(path);
  if (raw.readInt32LE(0) !== a.width || raw.readInt32LE(4) !== a.height) return 255;
  let worst = 0;
  for (let i = 0; i < a.width * a.height * 4; i++) {
    if (i % 4 !== 3) worst = Math.max(worst, Math.abs(a.data[i]! - raw[8 + i]!));
  }
  return worst;
}
for (const name of names) {
  const raw = join(OUT, `${name}.rgba`);
  const expected = join(GOLDEN, name, 'expected.png');
  const is3d = name.startsWith('3d-');
  if (!existsSync(raw) || !existsSync(expected)) {
    rows.push({
      name,
      status: 'missing',
      is3d,
      worst: 0,
      over4: 0,
      over16: 0,
      pixels: 0,
      log: [],
      chip: -1,
    });
    continue;
  }
  const bytes = readFileSync(raw);
  const a = { width: bytes.readInt32LE(0), height: bytes.readInt32LE(4), data: bytes.subarray(8) };
  const b = images.decodePng(readFileSync(expected));
  const report = existsSync(`${raw}.json`)
    ? (JSON.parse(readFileSync(`${raw}.json`, 'utf8')) as { log: string[] })
    : { log: [] };
  if (a.width !== b.width || a.height !== b.height) {
    console.log(`${name}: ${a.width} × ${a.height} against ${b.width} × ${b.height}`);
    rows.push({
      name,
      status: 'fail',
      is3d,
      worst: 255,
      over4: 1,
      over16: 1,
      pixels: 1,
      log: report.log,
      chip: -1,
    });
    continue;
  }
  let worst = 0;
  let over4 = 0;
  let over16 = 0;
  const diff = Buffer.alloc(a.width * a.height * 4);
  for (let i = 0; i < a.width * a.height; i++) {
    let most = 0;
    for (let c = 0; c < 4; c++)
      most = Math.max(most, Math.abs(a.data[i * 4 + c]! - b.data[i * 4 + c]!));
    worst = Math.max(worst, most);
    if (most > LIMIT_2D) over4++;
    if (most > LIMIT_3D) over16++;
    const v = Math.min(255, most * 8);
    diff[i * 4] = v;
    diff[i * 4 + 1] = v;
    diff[i * 4 + 2] = v;
    diff[i * 4 + 3] = 255;
  }
  const pixels = a.width * a.height;
  const chip = chipDifference(name, a);
  const ok = (is3d ? over16 / pixels <= SHARE_3D : over4 === 0) || chip === 0;
  writeFileSync(join(OUT, `${name}.engine.png`), images.encodePng(a));
  writeFileSync(
    join(OUT, `${name}.diff.png`),
    images.encodePng({ width: a.width, height: a.height, data: diff }),
  );
  rows.push({
    name,
    status: ok ? 'pass' : 'fail',
    is3d,
    worst,
    over4,
    over16,
    pixels,
    log: report.log,
    chip,
  });
}

for (const r of rows) {
  const share = (n: number): string => `${((100 * n) / Math.max(1, r.pixels)).toFixed(3)} %`;
  console.log(
    `${r.status.padEnd(7)} ${r.name.padEnd(28)} worst ${String(r.worst).padStart(3)}` +
      (r.pixels > 0 ? `, > 4: ${share(r.over4)}, > 16: ${share(r.over16)}` : '') +
      (r.chip < 0
        ? ''
        : r.chip === 0
          ? ', same pixels as the recording on this chip'
          : `, ${r.chip} from the recording on this chip`),
  );
  for (const l of r.log.filter((x) => x.startsWith('error'))) console.log(`        ${l}`);
}
const passed = rows.filter((r) => r.status === 'pass').length;
const same = rows.filter((r) => r.chip === 0).length;
console.log(
  `${passed} of ${rows.length} fixtures pass; ${same} have the same pixels as their recording on this chip`,
);

// A sheet: the engine, the editor's new drawing, the difference 8 times as strong.
const cell = (r: Row): string =>
  `<tr><td>${r.name}<br>${r.status}, worst ${r.worst}</td>` +
  `<td><img src="${r.name}.engine.png"></td>` +
  `<td><img src="${url(join(GOLDEN, r.name, 'expected.png'))}"></td>` +
  `<td><img src="${r.name}.diff.png"></td></tr>`;
writeFileSync(
  join(OUT, 'engine.html'),
  `<!doctype html><meta charset="utf-8"><title>Stage 6a</title><style>img{max-width:420px}td{vertical-align:top;font:13px sans-serif}</style>` +
    `<table><tr><th></th><th>Engine (C++ logic)</th><th>Editor</th><th>Difference ×8</th></tr>${rows.map(cell).join('')}</table>`,
);
process.exit(passed === rows.length ? 0 : 1);
