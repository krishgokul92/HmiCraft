/**
 * Performance runner for 09 § 9.6 (and the CI benchmarks of 09 § 9.5). See README.md.
 *
 *   corepack pnpm perf [options]
 *   node --experimental-strip-types tools/perf/run.ts [options]
 *
 * Writes `tools/perf/dist/perf.json` and `Docs/acceptance/perf-report.md`; in CI mode
 * (`--ci`) compares against `tools/perf/baseline.json` instead.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
  appendFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { browserSuite, type EnvInfo, type SuiteOptions } from './lib/browser-suite.ts';
import {
  compare,
  comparisonMarkdown,
  ratios,
  readBaseline,
  writeBaseline,
  type MicroBench,
} from './lib/ci.ts';
import { demoInfo, type DemoInfo } from './lib/demo.ts';
import { desktopSuite } from './lib/desktop-suite.ts';
import { renderReport, type PerfRun } from './lib/report.ts';
import { Results, type Measurement } from './lib/results.ts';
import { findDesktopExe, sizeMeasurements } from './lib/sizes.ts';
import { serveDirectory } from './lib/static-server.ts';
import { machineInfo, sampleLoad, type LoadSample } from './lib/system.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const DIST = join(HERE, 'dist');
const EDITOR_DIST = join(ROOT, 'apps', 'editor', 'dist');
const SRC_TAURI = join(ROOT, 'apps', 'editor', 'src-tauri');
const DEMO_DIR = join(ROOT, 'samples', 'drive-demo');
const REPORT = join(ROOT, 'Docs', 'acceptance', 'perf-report.md');
const BASELINE = join(HERE, 'baseline.json');

const ALL_PARTS = ['startup', 'play', 'memory', 'hotreload', 'save', 'undo', 'editing'] as const;

const HELP = `Usage: node --experimental-strip-types tools/perf/run.ts [options]

What to measure (default: everything that can run here):
  --gpu <both|hardware|swiftshader|none>  browser-build GL paths (default both)
  --desktop <path|auto|none>   desktop executable (default auto: target/release, else target/debug;
                               CARGO_TARGET_DIR is searched too); Windows only
  --only <list>                comma list of: micro, sizes, browser, desktop
  --parts <list>               editor scenarios: ${ALL_PARTS.join(', ')}
  --no-scaling                 skip the synthetic large projects (desktop)
  --launches <n>               desktop launches for cold start (default 3)

Editor under test:
  --build                      build the editor first (pnpm --filter @hmicraft/editor run build)
  --url <url>                  measure an editor that is already served (e.g. the dev server)

Run:
  --quick                      shorter samples (validation runs)
  --dry-run                    mark the report as a dry run (busy machine / tooling check)
  --report <path|none>         report path (default Docs/acceptance/perf-report.md)
  --from <perf.json>           only render the report from an earlier run's perf.json
  --merge <perf.json>          keep an earlier run's numbers for the environments (browser-gpu,
                               browser-swiftshader, desktop, node, files) this run does not measure

CI (09 § 9.5):
  --ci                         micro benchmarks + SwiftShader Play CPU times, compared with
                               tools/perf/baseline.json (relative thresholds); no report
  --update-baseline            write tools/perf/baseline.json from this run
  --baseline-source <name>     what to record as the baseline's source (default: ci in CI, else local)

Environment: GOLDEN_BROWSER (browser executable), GOLDEN_PROFILE_ROOT (where scratch browser
profiles go, deleted afterwards), PERF_WORK_DIR (scratch folder for the desktop run, deleted).`;

interface Args {
  gpu: ('hardware' | 'swiftshader')[];
  desktop: string;
  only: Set<string>;
  parts: Set<string>;
  scaling: boolean;
  launches: number;
  build: boolean;
  url: string | null;
  quick: boolean;
  dryRun: boolean;
  report: string | null;
  ci: boolean;
  /** Re-render the report from an earlier perf.json, measuring nothing. */
  from: string | null;
  /** Keep an earlier perf.json's numbers for the environments this run does not measure. */
  merge: string | null;
  updateBaseline: boolean;
  baselineSource: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    gpu: ['hardware', 'swiftshader'],
    desktop: 'auto',
    only: new Set(['micro', 'sizes', 'browser', 'desktop']),
    parts: new Set(ALL_PARTS),
    scaling: true,
    launches: 3,
    build: false,
    url: null,
    quick: false,
    dryRun: false,
    report: REPORT,
    ci: false,
    from: null,
    merge: null,
    updateBaseline: false,
    baselineSource: process.env['CI'] ? 'ci' : 'local',
  };
  const value = (i: number): string => {
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`${argv[i]} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case '--help':
      case '-h':
        console.log(HELP);
        process.exit(0);
        break;
      case '--gpu': {
        const v = value(i++);
        a.gpu =
          v === 'both'
            ? ['hardware', 'swiftshader']
            : v === 'none'
              ? []
              : [v as 'hardware' | 'swiftshader'];
        break;
      }
      case '--desktop':
        a.desktop = value(i++);
        break;
      case '--only':
        a.only = new Set(value(i++).split(','));
        break;
      case '--parts':
        a.parts = new Set(value(i++).split(','));
        break;
      case '--no-scaling':
        a.scaling = false;
        break;
      case '--launches':
        a.launches = Math.max(1, Number(value(i++)));
        break;
      case '--build':
        a.build = true;
        break;
      case '--url':
        a.url = value(i++);
        break;
      case '--quick':
        a.quick = true;
        break;
      case '--dry-run':
        a.dryRun = true;
        break;
      case '--report': {
        const v = value(i++);
        a.report = v === 'none' ? null : resolve(v);
        break;
      }
      case '--from':
        a.from = resolve(value(i++));
        break;
      case '--merge':
        a.merge = resolve(value(i++));
        break;
      case '--ci':
        a.ci = true;
        break;
      case '--update-baseline':
        a.updateBaseline = true;
        break;
      case '--baseline-source':
        a.baselineSource = value(i++);
        break;
      default:
        throw new Error(`Unknown option ${arg} (--help lists them)`);
    }
  }
  if (a.ci) {
    a.gpu = ['swiftshader'];
    a.desktop = 'none';
    a.only = new Set(['micro', 'browser']);
    a.parts = new Set(['play']);
    a.quick = true;
    a.report = null;
  }
  return a;
}

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

/** pnpm as installed: `pnpm` on PATH, else through corepack. */
function pnpm(args: string[]): void {
  const tryRun = (cmd: string, cmdArgs: string[]): boolean => {
    const r = spawnSync(cmd, cmdArgs, {
      cwd: ROOT,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    return r.status === 0;
  };
  if (tryRun('pnpm', args)) return;
  if (!tryRun('corepack', ['pnpm', ...args])) throw new Error(`pnpm ${args.join(' ')} failed`);
}

function newest(dir: string): string | null {
  if (!existsSync(dir)) return null;
  let t = 0;
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const f = join(d, n);
      const s = statSync(f);
      if (s.isDirectory()) walk(f);
      else t = Math.max(t, s.mtimeMs);
    }
  };
  walk(dir);
  return t > 0 ? new Date(t).toISOString() : null;
}

/** Runs the micro benchmarks (one Vitest process, one worker) and returns their results. */
function runMicro(out: string): MicroBench[] {
  const vitest = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
  const r = spawnSync(
    process.execPath,
    [vitest, 'run', '--config', join(HERE, 'vitest.config.ts')],
    {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, HMICRAFT_MICRO_OUT: out },
    },
  );
  if (r.status !== 0) throw new Error('The micro benchmarks failed');
  return (JSON.parse(readFileSync(out, 'utf8')) as { results: MicroBench[] }).results;
}

function microMeasurements(micro: readonly MicroBench[]): Measurement[] {
  const out: Measurement[] = [];
  const method =
    'Node (V8, like the editor), Vitest, one worker: best of many timed rounds after warm-up (the median is in the details).';
  for (const b of micro) {
    if (b.id.startsWith('calibration.')) continue;
    const expr = b.id === 'expr.bindings5000';
    out.push({
      row: expr ? 'Expressions' : 'Extra',
      id: `micro.${b.id}`,
      label: b.label,
      env: 'node',
      value: b.min,
      unit: 'ms',
      ...(expr ? { target: { op: '<=' as const, value: 2 } } : {}),
      pass: expr ? b.min <= 2 : null,
      method: expr
        ? `${method} 10 typical bindings (06 § 6.9 style: mapRange, comparisons, formatting, colors), 500 evaluations each.`
        : method,
      details: { min: b.min, median: b.median, rounds: b.rounds },
    });
  }
  return out;
}

const NOT_MEASURED: PerfRun['notMeasured'] = [
  {
    row: 'Device preview (P1)',
    item: 'edit → device over a real LAN',
    why: 'Needs a phone, tablet or Raspberry Pi on the network with the device page open (the preview server, its token and QR code are interactive). The hot-reload number above is the same patch path without the network; add the LAN round trip (typically a few ms) on a real device.',
  },
  {
    row: 'Device preview (P1)',
    item: 'golden demo on a Raspberry Pi 5 ≥ 30 fps at 1920×1080',
    why: 'Needs the device: open the device page on the Pi with the Perf HUD on (08 § 8.4) and read fps / p95 for each page.',
  },
  {
    row: 'Reliability',
    item: '≤ 30 s of work lost on a crash; a corrupt document never prevents opening',
    why: 'Functional requirements, not timings: covered by the robustness and recovery tests (apps/editor/src/project/robustness.test.ts, session tests) and the manual kill test in Docs/acceptance/v1-status.md.',
  },
  {
    row: 'Install size',
    item: 'installer size per platform',
    why: "Installers are not built by this tool: the NSIS/WiX toolchain download needs the user's approval, and macOS/Linux packages need those systems. Run `npx tauri build` per platform and re-run `pnpm perf --only sizes`; installers under target/release/bundle are measured automatically.",
  },
  {
    row: 'Platforms',
    item: 'macOS and Linux runs',
    why: "This runner measures the machine it runs on; run `pnpm perf` on macOS 13+ and Ubuntu 22.04+ (the browser and micro parts run there; the desktop part is Windows-only for now: it relies on WebView2's DevTools port).",
  },
  {
    row: 'Startup',
    item: 'cold start after a reboot',
    why: 'A true cold start needs an empty OS file cache (reboot, then run with `--only desktop --launches 1`); runs here start with the cache warm from earlier launches or builds.',
  },
];

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.from !== null) {
    const earlier = JSON.parse(readFileSync(args.from, 'utf8')) as PerfRun;
    const target = args.report ?? REPORT;
    writeFileSync(target, renderReport({ ...earlier, dryRun: earlier.dryRun || args.dryRun }));
    console.log(`Wrote ${target} from ${args.from}`);
    return 0;
  }
  const startedAt = new Date().toISOString();
  mkdirSync(DIST, { recursive: true });
  const results = new Results();
  const envs: EnvInfo[] = [];

  console.log('Machine…');
  const machine = machineInfo();
  console.log(
    `  ${machine.cpu}; ${machine.cores ?? '?'}C/${machine.threads}T; ${machine.ramGB} GB; ${machine.gpus.map((g) => g.name).join(', ')}`,
  );
  const before: LoadSample | null = await sampleLoad(3000).catch(() => null);
  if (before) console.log(`  load before: CPU ${before.cpuPercent} %`);
  if (before && before.cpuPercent > 20 && !args.dryRun && !args.ci)
    console.warn(
      '  The machine is busy: numbers will be worse than on a quiet machine (consider --dry-run).',
    );

  let demo: DemoInfo | null = null;
  try {
    demo = demoInfo(DEMO_DIR);
  } catch (e) {
    console.warn(`  ${e instanceof Error ? e.message : String(e)}`);
  }

  // ------------------------------------------------------------------ micro
  let micro: MicroBench[] = [];
  if (args.only.has('micro')) {
    console.log('\n== micro benchmarks (Vitest)');
    micro = runMicro(join(DIST, 'micro.json'));
    for (const m of microMeasurements(micro)) results.add(m);
  }

  // ------------------------------------------------------------------ editor build
  if (args.build && args.url === null) {
    console.log('\n== building the editor');
    pnpm(['--filter', '@hmicraft/editor', 'run', 'build']);
  }
  const needsEditor = args.only.has('browser') && args.gpu.length > 0;
  if (needsEditor && args.url === null && !existsSync(join(EDITOR_DIST, 'index.html')))
    throw new Error('apps/editor/dist is missing: run with --build (or pass --url)');

  // ------------------------------------------------------------------ sizes
  const desktopExe =
    args.desktop === 'none'
      ? null
      : args.desktop === 'auto'
        ? (findDesktopExe(SRC_TAURI, process.env['CARGO_TARGET_DIR'])?.path ?? null)
        : resolve(args.desktop);
  if (args.only.has('sizes')) {
    console.log('\n== sizes');
    for (const m of sizeMeasurements({
      dist: EDITOR_DIST,
      srcTauri: SRC_TAURI,
      ...(process.env['CARGO_TARGET_DIR'] ? { targetDir: process.env['CARGO_TARGET_DIR'] } : {}),
      desktopExe,
    }))
      results.add(m);
  }

  // ------------------------------------------------------------------ browser
  const suite = (parts: Set<string>): SuiteOptions => ({
    results,
    demo: demo as DemoInfo,
    quick: args.quick,
    parts,
    artifactsDir: join(DIST, 'screenshots'),
    // CI compares the player's CPU time per frame: the 1920×1080 canvas only slows SwiftShader.
    fitPlay: !args.ci,
  });
  if (needsEditor) {
    if (!demo) throw new Error('The golden demo is missing (samples/drive-demo)');
    const server = args.url === null ? await serveDirectory(EDITOR_DIST) : null;
    const url = args.url ?? server!.url;
    try {
      for (const gl of args.gpu) {
        // Undo depth is a model property: measure it once, on the GPU path.
        const parts = new Set(args.parts);
        if (gl === 'swiftshader' && args.gpu.includes('hardware')) parts.delete('undo');
        try {
          envs.push(await browserSuite(gl, url, suite(parts)));
        } catch (e) {
          console.error(`  ${gl}: ${e instanceof Error ? e.message : String(e)}`);
          envs.push({
            env: `browser-${gl === 'hardware' ? 'gpu' : gl}`,
            kind: 'browser',
            gl,
            browser: '?',
            renderer: '?',
            refreshHz: null,
            notes: [`failed: ${e instanceof Error ? e.message : String(e)}`],
          });
        }
      }
    } finally {
      await server?.close();
    }
  }

  // ------------------------------------------------------------------ desktop
  if (args.only.has('desktop') && desktopExe !== null) {
    if (process.platform !== 'win32') console.log('\n(desktop measurements run on Windows only)');
    else if (!demo) console.log('\n(no golden demo: desktop skipped)');
    else {
      const root = process.env['PERF_WORK_DIR'] || process.env['GOLDEN_PROFILE_ROOT'] || tmpdir();
      const workDir = join(root, `hmicraft-perf-desktop-${Date.now()}`);
      const parts = new Set(args.parts);
      parts.delete('undo');
      try {
        envs.push(
          await desktopSuite({
            ...suite(parts),
            exe: desktopExe,
            workDir,
            launches: args.launches,
            scaling: args.scaling,
          }),
        );
        const exeInfo = statSync(desktopExe);
        envs[envs.length - 1]!.notes.unshift(
          `${basename(desktopExe)}, ${/[\\/]release[\\/]/.test(desktopExe) ? 'release' : 'debug'} build of ${exeInfo.mtime.toISOString()}`,
        );
      } catch (e) {
        console.error(`  desktop: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
        envs.push({
          env: 'desktop',
          kind: 'desktop',
          gl: 'hardware',
          browser: 'WebView2',
          renderer: '?',
          refreshHz: null,
          notes: [`failed: ${e instanceof Error ? e.message : String(e)}`],
        });
      }
    }
  } else if (args.only.has('desktop') && args.desktop !== 'none') {
    console.log(
      '\n(no desktop executable found: build one with `npx tauri build --debug --no-bundle` or pass --desktop)',
    );
  }

  const after: LoadSample | null = args.ci ? null : await sampleLoad(3000).catch(() => null);
  const commit = git(['rev-parse', '--short', 'HEAD']);
  const status = git(['status', '--porcelain']);
  const run: PerfRun = {
    tool: 'tools/perf/run.ts',
    startedAt,
    finishedAt: new Date().toISOString(),
    dryRun: args.dryRun,
    quick: args.quick,
    commit,
    dirty: status === null ? null : status !== '',
    editor: {
      url: args.url ?? 'apps/editor/dist (served on 127.0.0.1)',
      dist: args.url === null ? EDITOR_DIST : null,
      built: args.url === null ? newest(EDITOR_DIST) : null,
    },
    machine,
    load: { before, after },
    envs,
    demo: demo
      ? { documents: demo.documents, nodes: demo.nodes, screens: demo.screens.map((s) => s.name) }
      : null,
    measurements: results.list,
    notMeasured: NOT_MEASURED,
  };
  if (args.merge !== null) {
    const earlier = JSON.parse(readFileSync(args.merge, 'utf8')) as PerfRun;
    const now = new Set([...results.list.map((m) => m.env), ...envs.map((e) => e.env)]);
    const kept = earlier.measurements.filter((m) => !now.has(m.env));
    run.measurements = [...kept, ...results.list];
    run.envs = [...earlier.envs.filter((e) => !now.has(e.env)), ...envs];
    run.merged = { envs: [...new Set(kept.map((m) => m.env))], startedAt: earlier.startedAt };
  }
  writeFileSync(join(DIST, 'perf.json'), `${JSON.stringify(run, null, 2)}\n`);
  console.log(`\nWrote ${join(DIST, 'perf.json')}`);
  if (args.report !== null) {
    mkdirSync(dirname(args.report), { recursive: true });
    writeFileSync(args.report, renderReport(run));
    console.log(`Wrote ${args.report}`);
  }

  // ------------------------------------------------------------------ CI comparison
  if (args.ci || args.updateBaseline) {
    if (micro.length === 0) throw new Error('The comparison needs the micro benchmarks');
    // Browser numbers in the comparison: the player's CPU time per frame (median p50).
    const browserCpu: Record<string, number> = {};
    for (const m of results.list)
      if (m.id.startsWith('play.') && m.env === 'browser-swiftshader') {
        const v = (m.details?.['cpuFrameP50'] as number | null | undefined) ?? null;
        if (v !== null && v > 0) browserCpu[`browser.${m.id}.cpuP50`] = v;
      }
    let current = ratios(micro, browserCpu);
    const baseline = readBaseline(BASELINE);
    let rows = compare(current.ratios, current.labels, baseline);
    // A regressed micro benchmark is measured again (up to two more runs); its best counts.
    for (
      let attempt = 2;
      attempt <= 3 && rows.some((r) => r.regressed && !r.id.startsWith('browser.'));
      attempt++
    ) {
      console.log(
        `\n== micro benchmarks again (attempt ${attempt}): ${rows
          .filter((r) => r.regressed)
          .map((r) => r.id)
          .join(', ')}`,
      );
      const again = ratios(runMicro(join(DIST, `micro-${attempt}.json`)));
      const best: Record<string, number> = { ...current.ratios };
      for (const [id, v] of Object.entries(again.ratios)) best[id] = Math.min(best[id] ?? v, v);
      current = { ...current, ratios: best };
      rows = compare(current.ratios, current.labels, baseline);
    }
    const md = comparisonMarkdown(rows, baseline);
    writeFileSync(
      join(DIST, 'ci-compare.json'),
      `${JSON.stringify({ calibration: current.calibration, rows }, null, 2)}\n`,
    );
    writeFileSync(join(DIST, 'ci-summary.md'), md);
    console.log(`\n${md}`);
    if (process.env['GITHUB_STEP_SUMMARY']) appendFileSync(process.env['GITHUB_STEP_SUMMARY'], md);
    for (const r of rows)
      if (r.regressed && !r.gate)
        console.log(
          `::warning::${r.id} is ${((r.change ?? 0) * 100).toFixed(1)} % slower than the baseline (not gated)`,
        );
    const runner = `${machine.cpu} (${machine.platform})`;
    // What `--update-baseline` would write: CI uploads it, so a refresh is "commit the artifact".
    writeBaseline(
      join(DIST, 'baseline.candidate.json'),
      current.ratios,
      current.labels,
      baseline,
      args.baselineSource,
      runner,
    );
    if (args.updateBaseline) {
      writeBaseline(
        BASELINE,
        current.ratios,
        current.labels,
        baseline,
        args.baselineSource,
        runner,
      );
      console.log(`Wrote ${BASELINE} (source: ${args.baselineSource})`);
    }
    const failed = rows.filter((r) => r.regressed && r.gate);
    if (failed.length > 0 && !args.updateBaseline) {
      for (const r of failed)
        console.log(
          `::error::${r.id} regressed by ${((r.change ?? 0) * 100).toFixed(1)} % (tolerance ${(r.tolerance * 100).toFixed(0)} %)`,
        );
      return 1;
    }
  }
  return 0;
}

try {
  process.exitCode = await main();
} catch (e) {
  console.error(e instanceof Error ? (e.stack ?? e.message) : String(e));
  process.exitCode = 2;
}
