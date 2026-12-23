/**
 * The behavior tests with the engine's logic (stage 5 of Docs/plans/native-engine.md): packs each
 * conformance fixture, lets `artz_conformance` play its script and compares the answers with
 * `expected.json` by the rules of today's runner (`packages/runtime-core/src/conformance-rules.ts`).
 * Prints the counter per step.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/conformance.ts
 *     [--step 5a] [--only <text>] [--show <n>]
 *
 * Without `--step`, the steps built so far; `--all` runs every test of stage 5. Needs the build target `artz_conformance`.
 * Output: native/out/conformance/.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { nodeHost, readProjectFiles } from '../../packages/deploy/node/host.ts';
import { packProject } from '../../packages/deploy/src/pack.ts';
import { loadPrepare } from '../../packages/deploy/src/prepare.ts';
import * as model from '../../packages/model/src/index.ts';
import * as rules from '../../packages/runtime-core/src/conformance-rules.ts';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/conformance');
// ARTZ_CONFORMANCE_PROGRAM: another build, e.g. one with the address checker (`--sanitize`).
const PROGRAM =
  process.env['ARTZ_CONFORMANCE_PROGRAM'] ??
  join(REPO, 'native/build/windows-release/artz_conformance.exe');

type Obj = Record<string, unknown>;

/**
 * Tests of stage 7 (Docs/plans/native-engine.md), not of stage 5: those that change documents
 * while they run, and those of the editor's own functions (its camera, pinned states, scrubbing,
 * device sizes, reloading assets).
 */
const EDITOR_CALLS = new Set([
  'setEditorCamera',
  'setEditorAids',
  'setEditorLook',
  'pinState',
  'previewClip',
  'setDeviceProfile',
  'reloadAsset',
  'scrubAnimation',
]);
const ofStage7 = (name: string): boolean => {
  const script = JSON.parse(
    readFileSync(join(REPO, 'conformance', name, 'script.json'), 'utf8'),
  ) as Obj;
  const changes = Array.isArray(script['changes']) && script['changes'].length > 0;
  const calls = Array.isArray(script['calls']) ? (script['calls'] as Obj[]) : [];
  return changes || calls.some((c) => EDITOR_CALLS.has(String(c['call'])));
};

/** The steps of stage 5 and the tests of each (by name). */
const STEPS: { step: string; title: string; names: RegExp }[] = [
  {
    step: '5a',
    title: 'Expressions, number and text formats, languages',
    names: /^(expr|t|locale)-/,
  },
  {
    step: '5b',
    title: 'Nodes, properties, components, lists, layout',
    names:
      /^(stack|constraint|text|fill|instance|grid|hug|repeater|props|token|component|paths?|layout|min|nested|render|rotation|visible|editor|determinism|device|hot|design-size|bind-(?!smooth))/,
  },
  {
    step: '5c',
    title: 'States, triggers, actions, timers, themes',
    names: /^(state|action|timer|theme|trigger|event|emit|wait|bubble|play|design-state)-/,
  },
  {
    step: '5d',
    title: 'Data, signals, recordings, live feed, CAN',
    names: /^(data|signal|sequence|feed|setdata|can)-/,
  },
  {
    step: '5e',
    title: 'Touch, drag, scroll, focus',
    names: /^(gesture|scroll|drag|focus|hit|hover|pick)-/,
  },
  { step: '5f', title: 'Animations, layers, guides', names: /^(anim|guide|bind-smooth)-/ },
  {
    step: '5g',
    title: 'Pages, overlays, transitions',
    names: /^(nav|overlay|navigator|transition|await)-/,
  },
  { step: '5h', title: '3D scene logic, model clips, picking', names: /^3d-/ },
];

/** The steps built so far; `--all` runs every test, `--step` one step. */
const BUILT = ['5a', '5b', '5c', '5d', '5e', '5f', '5g', '5h'];

const args = process.argv.slice(2);
const option = (name: string): string | undefined =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const wantStep = option('--step');
const all = args.includes('--all');
const only = option('--only');
const show = Number(option('--show') ?? 3);

const fixtures = readdirSync(join(REPO, 'conformance'))
  .filter((n) => existsSync(join(REPO, 'conformance', n, 'fixture.json')))
  .sort();
const stage7 = new Set(fixtures.filter(ofStage7));
const stepOf = (name: string): string | null =>
  stage7.has(name) ? null : (STEPS.find((s) => s.names.test(name))?.step ?? null);
const TOTAL = fixtures.filter((n) => stepOf(n) !== null).length;
const chosen = fixtures.filter((n) => {
  const step = stepOf(n);
  if (step === null) return false;
  if (wantStep !== undefined ? step !== wantStep : !all && !BUILT.includes(step)) return false;
  return only === undefined || n.includes(only);
});

if (!existsSync(PROGRAM)) {
  console.error(
    `${PROGRAM} is missing: node native/tools/build.mjs windows --target artz_conformance`,
  );
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const readJson = (path: string): Obj => JSON.parse(readFileSync(path, 'utf8')) as Obj;
const prepare = await loadPrepare();

// 1. Pack each fixture and write its task.
const problems = new Map<string, string[]>();
const lines: string[] = [];
for (const name of chosen) {
  const folder = join(REPO, 'conformance', name);
  const meta = readJson(join(folder, 'fixture.json'));
  const script = readJson(join(folder, 'script.json'));
  const expected = readJson(join(folder, 'expected.json'));
  const project = readJson(join(folder, 'project.hmc.json'));
  const links = (meta['links'] ?? {}) as Record<string, string>;
  const full = Object.fromEntries(Object.entries(links).map(([k, v]) => [k, join(REPO, v)]));
  const { store } = model.loadProject(readProjectFiles(folder));
  const packed = await packProject(store, nodeHost(folder, prepare, full), { feeds: true });
  if (!packed.ok) {
    problems.set(name, [`does not pack: ${JSON.stringify(packed.problems).slice(0, 300)}`]);
    continue;
  }
  const profiles = (project['deviceProfiles'] ?? []) as Obj[];
  const device =
    typeof meta['deviceProfile'] === 'string'
      ? profiles.find((d) => d['id'] === meta['deviceProfile'])
      : meta['deviceProfile'];
  const pkg = join(OUT, `${name}.hcpkg`);
  writeFileSync(pkg, packed.bytes);
  // 3D: asset metas (stats) and URLs by id, for the test backend.
  const assets: Obj = {};
  const assetDir = join(folder, 'assets');
  const walk = (dir: string, rel: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const relPath = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(path, relPath);
      else if (entry.name.endsWith('.meta.json')) {
        const assetMeta = readJson(path);
        const id = assetMeta['id'];
        if (typeof id === 'string') {
          assets[id] = { url: `assets/${relPath.replace(/\.meta\.json$/, '')}`, meta: assetMeta };
        }
      }
    }
  };
  walk(assetDir, '');
  const task = {
    package: pkg,
    mode: meta['mode'],
    deviceProfile: device ?? null,
    locale: meta['locale'] ?? project['defaultLocale'] ?? '',
    theme: meta['theme'] ?? project['defaultTheme'] ?? '',
    seed: meta['seed'] ?? 0,
    rootDocId: meta['rootDocId'] ?? '',
    steps: script['steps'] ?? [],
    inputs: script['inputs'] ?? [],
    changes: script['changes'] ?? [],
    calls: script['calls'] ?? [],
    checkpoints: expected['checkpoints'] ?? [],
    backend: meta['backend'] ?? {},
    assets,
  };
  const taskPath = join(OUT, `${name}.task.json`);
  writeFileSync(taskPath, JSON.stringify(task));
  lines.push(`${taskPath}\t${join(OUT, `${name}.result.json`)}`);
}

// 2. Play them.
const list = join(OUT, 'list.txt');
writeFileSync(list, lines.join('\n') + '\n');
const run = spawnSync(PROGRAM, [list], { encoding: 'utf8', maxBuffer: 1 << 28 });
if (run.stdout !== '' || run.stderr !== '') process.stdout.write(run.stdout + run.stderr);

// 3. Compare.
const UNDEFINED = (v: unknown): boolean =>
  typeof v === 'object' &&
  v !== null &&
  !Array.isArray(v) &&
  (v as Obj)['$undefined'] === true &&
  Object.keys(v).length === 1;

for (const name of chosen) {
  if (problems.has(name)) continue;
  const out: string[] = [];
  const resultPath = join(OUT, `${name}.result.json`);
  if (!existsSync(resultPath)) {
    problems.set(name, ['no result']);
    continue;
  }
  const actual = JSON.parse(readFileSync(resultPath, 'utf8'), (_k, v: unknown) =>
    UNDEFINED(v) ? undefined : v,
  ) as Obj;
  if (typeof actual['error'] === 'string') {
    problems.set(name, [`engine: ${actual['error']}`]);
    continue;
  }
  const unsupported = [...new Set(actual['unsupported'] as string[])];
  if (unsupported.length > 0) out.push(`not built yet: ${unsupported.join(', ')}`);
  out.push(...(actual['problems'] as string[]));
  const expected = readJson(join(REPO, 'conformance', name, 'expected.json'));
  const answers = actual['checkpoints'] as Obj[];
  const used = new Set<number>();
  for (const cp of (expected['checkpoints'] ?? []) as Obj[]) {
    const at = `afterStep ${String(cp['afterStep'])}`;
    const i = answers.findIndex((a, k) => !used.has(k) && a['afterStep'] === cp['afterStep']);
    if (i < 0) {
      out.push(`${at}: no answers`);
      continue;
    }
    used.add(i);
    const a = answers[i] as Obj;
    if (cp['rootInstancePath'] !== undefined) {
      rules.compare(a['rootInstancePath'], cp['rootInstancePath'], `${at} rootInstancePath`, out);
    }
    for (const [path, box] of Object.entries((cp['layout'] ?? {}) as Obj)) {
      rules.compare((a['layout'] as Obj)[path], box, `${at} layout ${path}`, out);
    }
    for (const [path, props] of Object.entries((cp['values'] ?? {}) as Obj)) {
      for (const [prop, value] of Object.entries(props as Obj)) {
        const got = ((a['values'] as Obj)[path] as Obj | undefined)?.[prop];
        rules.compare(got, value, `${at} value ${path} ${prop}`, out);
      }
    }
    for (const [path, quad] of Object.entries((cp['worldBoxes'] ?? {}) as Obj)) {
      rules.compare((a['worldBoxes'] as Obj)[path], quad, `${at} worldBox ${path}`, out);
    }
    ((cp['pick'] ?? []) as { at: number[]; paths: string[] }[]).forEach((p, k) => {
      rules.compare((a['pick'] as unknown[])[k], p.paths, `${at} pick ${p.at.join(',')}`, out);
    });
    if (cp['backend'] !== undefined) {
      const mirror = (a['backend'] ?? {}) as Record<string, rules.MirrorNode[]>;
      rules.checkBackendNodes(
        (type) => mirror[type] ?? [],
        cp['backend'] as Record<string, Record<string, unknown>[]>,
        at,
        out,
      );
    }
    if (cp['feeds'] !== undefined) rules.compare(a['feeds'], cp['feeds'], `${at} feeds`, out);
    // P1 CAN (05 § 5.9.1): the bus log and the messages' flags.
    if (cp['can'] !== undefined) {
      const want = cp['can'] as Obj;
      const got = (a['can'] ?? {}) as Obj;
      if (want['frames'] !== undefined)
        rules.compare(got['frames'], want['frames'], `${at} can frames`, out);
      for (const flag of ['simulated', 'silent'])
        if (want[flag] !== undefined)
          rules.compare(got[flag], want[flag], `${at} can ${flag}`, out);
    }
    if (cp['redraw3d'] !== undefined) {
      rules.compare(a['redraw3d'], cp['redraw3d'], `${at} redraw3d`, out);
    }
    if (cp['clips'] !== undefined) {
      const clips = (a['clips'] ?? {}) as Obj;
      for (const [path, list] of Object.entries(cp['clips'] as Obj)) {
        rules.compare(clips[path] ?? null, list, `${at} clips ${path}`, out);
      }
    }
    for (const [path, box] of Object.entries((cp['bounds3d'] ?? {}) as Obj)) {
      rules.compare((a['bounds3d'] as Obj)[path], box, `${at} bounds3d ${path}`, out);
    }
    ((cp['pick3d'] ?? []) as { at: number[]; paths: string[] }[]).forEach((p, k) => {
      rules.compare((a['pick3d'] as unknown[])[k], p.paths, `${at} pick3d ${p.at.join(',')}`, out);
    });
    for (const [path, view] of Object.entries((cp['view3d'] ?? {}) as Obj)) {
      rules.compare((a['view3d'] as Obj)[path], view, `${at} view3d ${path}`, out);
    }
    for (const [path, info] of Object.entries((cp['modelInfo'] ?? {}) as Obj)) {
      rules.compare((a['modelInfo'] as Obj)[path], info, `${at} modelInfo ${path}`, out);
    }
    if (cp['navigators'] !== undefined) {
      rules.compare(a['navigators'], cp['navigators'], `${at} navigators`, out);
    }
    if (cp['overlays'] !== undefined) {
      rules.compare(a['overlays'], cp['overlays'], `${at} overlays`, out);
    }
    for (const [url, messages] of Object.entries((cp['feedWrites'] ?? {}) as Obj)) {
      rules.compare((a['feedWrites'] as Obj)[url], messages, `${at} feedWrites ${url}`, out);
    }
    for (const [path, value] of Object.entries((cp['data'] ?? {}) as Obj)) {
      rules.compare((a['data'] as Obj)[path], value, `${at} data ${path}`, out);
    }
    if (cp['states'] !== undefined) {
      for (const [path, groups] of Object.entries(cp['states'] as Obj)) {
        rules.compare((a['states'] as Obj)[path], groups, `${at} states ${path}`, out);
      }
    }
  }
  type Trace = Parameters<typeof rules.projectTrace>[0];
  type Log = Parameters<typeof rules.projectLog>[0];
  const kinds = expected['traceKinds'] as string[] | undefined;
  const trace = (actual['trace'] as Trace[]).filter(
    (e) => kinds === undefined || kinds.includes(e.kind),
  );
  rules.compare(trace.map(rules.projectTrace), expected['trace'] ?? [], 'trace', out);
  if (expected['logs'] !== undefined) {
    const want = expected['logs'] as Obj[];
    rules.compare(
      (actual['logs'] as Log[]).map((l, i) => rules.projectLog(l, want[i])),
      want,
      'logs',
      out,
    );
  }
  if (out.length > 0) problems.set(name, out);
}

// 4. The counter.
let passedAll = 0;
for (const s of STEPS) {
  const names = fixtures.filter((n) => stepOf(n) === s.step);
  const ran = names.filter((n) => chosen.includes(n));
  const passed = ran.filter((n) => !problems.has(n));
  passedAll += passed.length;
  if (ran.length === 0) continue;
  console.log(`${s.step} ${s.title}: ${passed.length} of ${names.length} pass`);
  for (const n of ran.filter((x) => problems.has(x))) {
    const p = problems.get(n) as string[];
    console.log(
      `  ✗ ${n}: ${p.slice(0, show).join(' | ')}${p.length > show ? ` (+${p.length - show})` : ''}`,
    );
  }
}
console.log(`Counter: ${passedAll} of ${TOTAL}`);
process.exitCode = problems.size === 0 ? 0 : 1;
