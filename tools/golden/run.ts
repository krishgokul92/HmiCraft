/**
 * Golden-image runner (09 § 9.5): renders every fixture in `conformance/golden/` with the real
 * runtime and renderer in a headless Chromium-family browser on software GL (SwiftShader), and
 * compares the result with `expected.png` using pixelmatch (threshold 0.1, at most 0.1 % of the
 * pixels may differ).
 *
 * Each fixture is rendered twice, in fresh tabs; the two captures must be byte-identical, or the
 * fixture fails as unstable (and `--update` refuses to write its reference).
 *
 *   node tools/golden/run.ts [--update] [--strict] [--filter <text>] [--no-build] [--runs <n>]
 *                            [--pending]
 *
 * - `--update`   write `expected.png` for fixtures that are stable and render without errors
 *                (new and changed references alike)
 * - `--strict`   fail when the browser is not the reference browser (see below) instead of
 *                skipping the comparisons
 * - `--filter`   only fixtures whose name contains the text (repeatable)
 * - `--no-build` reuse the page built by the previous run
 * - `--runs`     captures per fixture (default 2; all must be identical)
 * - `--pending`  also run fixtures whose `fixture.json` has `pending` (a reason they cannot pass
 *                yet); otherwise they are listed and skipped
 *
 * Reference browser. The references belong to one browser build on one OS, recorded in
 * `conformance/golden/reference-browser.json` (`Browser.getVersion` → `product`, and
 * `<platform>-<arch>`). With another browser every fixture still runs and its captures must still
 * be identical and error-free, but its comparison is reported as skipped and the run passes;
 * `--strict` fails it instead. An `--update` with another browser (or with no reference file)
 * switches the whole set to the running browser: it must cover every fixture (no `--filter`),
 * and it writes nothing unless every fixture succeeds; then it writes the references and
 * `reference-browser.json` together.
 *
 * Environment: `GOLDEN_BROWSER` (browser executable; default: the pinned reference build under
 *   `~/.cache/hmicraft-browsers` if installed, else Edge, then Chrome),
 * `GOLDEN_PROFILE_ROOT` (where scratch profiles go; default: the OS temp folder).
 * Output (git-ignored, like every `dist/`): `tools/golden/dist/`: the built page, `report.json`
 * and `results/<fixture>/` with `actual.png`, `diff.png` (`run2.png` for unstable fixtures) and
 * `console.txt`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { launchBrowser, Page, type Browser } from './lib/browser.ts';
import { compareImages, decodePng, encodePng, exactDifferences, type Rgba } from './lib/images.ts';
import { readFixtureJson, startServer, type GoldenServer } from './lib/server.ts';

/** Spec values (09 § 9.5). A fixture may tighten them, never loosen them past these. */
const THRESHOLD = 0.1;
const MAX_DIFF_RATIO = 0.001;

const REPO = resolve(import.meta.dirname, '../..');
const FIXTURES = join(REPO, 'conformance/golden');
const OUT = join(REPO, 'tools/golden/dist');
const PAGE = join(OUT, 'page');
const RESULTS = join(OUT, 'results');
const SPEC = join(REPO, 'Docs/spec');
const REFERENCE_BROWSER = join(FIXTURES, 'reference-browser.json');

interface Args {
  update: boolean;
  strict: boolean;
  filters: string[];
  build: boolean;
  runs: number;
  pending: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const args: Args = {
    update: false,
    strict: false,
    filters: [],
    build: true,
    runs: 2,
    pending: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--update' || a === '-u') args.update = true;
    else if (a === '--strict') args.strict = true;
    else if (a === '--no-build') args.build = false;
    else if (a === '--filter' || a === '-f') args.filters.push(argv[++i] ?? '');
    else if (a === '--runs') args.runs = Math.max(1, Number(argv[++i] ?? 2) || 2);
    else if (a === '--pending') args.pending = true;
    else throw new Error(`Unknown argument ${a}`);
  }
  return args;
}

/** A browser build on an OS: what `reference-browser.json` records for the references. */
interface BrowserId {
  /** `Browser.getVersion` → `product`, e.g. `Edg/158.0.4370.61`. */
  product: string;
  /** `<platform>-<arch>` of the OS: font rasterization differs between operating systems. */
  platform: string;
}

function readReferenceBrowser(): BrowserId | null {
  if (!existsSync(REFERENCE_BROWSER)) return null;
  const json = JSON.parse(readFileSync(REFERENCE_BROWSER, 'utf8')) as Partial<BrowserId>;
  if (typeof json.product !== 'string' || typeof json.platform !== 'string') {
    throw new Error(`${REFERENCE_BROWSER}: expected { "product": string, "platform": string }`);
  }
  return { product: json.product, platform: json.platform };
}

const describeBrowser = (b: BrowserId): string => `${b.product} (${b.platform})`;

interface Fixture {
  name: string;
  dir: string;
  settings: Record<string, unknown>;
  width: number;
  height: number;
}

/** Device size of a fixture: `fixture.json` → `deviceProfile` (id or inline), else the first. */
function fixtureSize(dir: string, settings: Record<string, unknown>): [number, number] {
  const project = JSON.parse(readFileSync(join(dir, 'project.hmc.json'), 'utf8')) as {
    deviceProfiles?: { id: string; width: number; height: number }[];
  };
  const wanted = settings['deviceProfile'];
  const profile =
    typeof wanted === 'object' && wanted !== null
      ? (wanted as { width: number; height: number })
      : (project.deviceProfiles?.find((p) => p.id === wanted) ?? project.deviceProfiles?.[0]);
  if (!profile) throw new Error(`${dir}: no device profile`);
  return [profile.width, profile.height];
}

function listFixtures(filters: readonly string[]): Fixture[] {
  if (!existsSync(FIXTURES)) return [];
  return readdirSync(FIXTURES, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(FIXTURES, d.name, 'project.hmc.json')))
    .map((d) => d.name)
    .filter((name) => filters.length === 0 || filters.some((f) => name.includes(f)))
    .sort()
    .map((name) => {
      const dir = join(FIXTURES, name);
      const settings = readFixtureJson(dir);
      const [width, height] = fixtureSize(dir, settings);
      return { name, dir, settings, width, height };
    });
}

/** `05.11`-style ids of every numbered heading in the spec. */
function specSections(): Set<string> {
  const out = new Set<string>();
  if (!existsSync(SPEC)) return out;
  for (const file of readdirSync(SPEC)) {
    const chapter = /^(\d\d)-/.exec(file)?.[1];
    if (chapter === undefined) continue;
    for (const line of readFileSync(join(SPEC, file), 'utf8').split('\n')) {
      const m = /^#{2,4} (\d+(?:\.\d+)+)\s/.exec(line);
      if (m) out.add(`${chapter}.${m[1]!.split('.').slice(1).join('.')}`);
    }
  }
  return out;
}

function buildPage(): void {
  const vite = join(REPO, 'apps/editor/node_modules/vite/bin/vite.js');
  if (!existsSync(vite)) throw new Error(`Vite not found at ${vite}; run pnpm install`);
  const r = spawnSync(
    process.execPath,
    [vite, 'build', '--config', join(REPO, 'tools/golden/vite.config.ts')],
    { cwd: REPO, encoding: 'utf8' },
  );
  if (r.status !== 0) {
    process.stderr.write(r.stdout + r.stderr);
    throw new Error('Building the golden page failed');
  }
}

interface PageResult {
  ok: boolean;
  width: number;
  height: number;
  errors: string[];
  logs: string[];
  timings: { load: number; assets: number; total: number };
}

interface Capture {
  image: Rgba;
  result: PageResult;
  console: string[];
  ms: number;
}

/**
 * The page's result. The new tab's own about:blank load can race the navigation, so first wait
 * until the fixture page is the one loaded (a destroyed context just means "not yet").
 */
async function waitForResult(page: Page, url: string, consoleLines: string[]): Promise<PageResult> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const href = await page.evaluate<string>('location.href', 5_000);
      if (href === url) {
        const result = await page.evaluate<PageResult | undefined>(
          `new Promise((resolve) => {
            const check = () => (window.__goldenDone ? resolve(window.__goldenDone) : setTimeout(check, 20));
            check();
          })`,
          Math.max(1_000, deadline - Date.now()),
        );
        if (typeof result === 'object' && result !== null) return result;
      }
    } catch (e) {
      if (!/context|navigat|Cannot find/i.test(e instanceof Error ? e.message : String(e))) throw e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`The page did not finish:\n${consoleLines.join('\n')}`);
}

async function capture(browser: Browser, server: GoldenServer, fx: Fixture): Promise<Capture> {
  const started = Date.now();
  const page = await Page.open(browser.cdp, fx.width, fx.height);
  const consoleLines: string[] = [];
  const off = page.onConsole((line) => consoleLines.push(line));
  try {
    const url = `${server.url}/index.html?fixture=${encodeURIComponent(fx.name)}`;
    await page.navigate(url);
    const result = await waitForResult(page, url, consoleLines);
    const png = await page.screenshot(fx.width, fx.height);
    return { image: decodePng(png), result, console: consoleLines, ms: Date.now() - started };
  } finally {
    off();
    await page.close();
  }
}

type Status =
  | 'pass'
  | 'fail'
  | 'unstable'
  | 'error'
  | 'missing'
  | 'updated'
  | 'created'
  | 'pending'
  | 'skipped';

/** Statuses that don't fail the run. `skipped`: compared, but not with the reference browser. */
const OK_STATUSES: readonly Status[] = ['pass', 'updated', 'created', 'pending', 'skipped'];

interface FixtureReport {
  name: string;
  status: Status;
  size: string;
  diffPixels?: number;
  ratio?: number;
  ms: number[];
  pageMs?: PageResult['timings'];
  errors: string[];
  sections: string[];
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const fixtures = listFixtures(args.filters);
  if (fixtures.length === 0) {
    console.log('No golden fixtures matched.');
    return 1;
  }
  const sections = specSections();
  const t0 = Date.now();
  if (args.build) {
    process.stdout.write('Building the golden page… ');
    const tb = Date.now();
    buildPage();
    console.log(`${((Date.now() - tb) / 1000).toFixed(1)} s`);
  } else if (!existsSync(join(PAGE, 'index.html'))) {
    throw new Error('No built page: run without --no-build');
  }
  rmSync(RESULTS, { recursive: true, force: true });
  mkdirSync(RESULTS, { recursive: true });

  const maxW = Math.max(...fixtures.map((f) => f.width));
  const maxH = Math.max(...fixtures.map((f) => f.height));
  const server = await startServer({
    repoRoot: REPO,
    pageDir: PAGE,
    fixturesDir: FIXTURES,
    allowedRepoDirs: [],
  });
  const reference = readReferenceBrowser();
  let current: BrowserId;
  /** `browser <x> ≠ reference <y>` when the running browser is not the reference browser. */
  let mismatch: string | null = null;
  /** An `--update` that (re)records the reference browser: every fixture, all or nothing. */
  let recording: boolean;
  /** References to write once every fixture has run (`--update`). */
  const writes: { report: FixtureReport; path: string; image: Rgba }[] = [];
  let browser: Browser | null = null;
  const reports: FixtureReport[] = [];
  try {
    browser = await launchBrowser(maxW, maxH, reference?.product);
    current = { product: browser.version, platform: `${process.platform}-${process.arch}` };
    if (reference !== null && describeBrowser(reference) !== describeBrowser(current)) {
      mismatch = `browser ${describeBrowser(current)} ≠ reference ${describeBrowser(reference)}`;
    }
    recording = args.update && (reference === null || mismatch !== null);
    console.log(`${describeBrowser(current)}, ${browser.executable}, ${fixtures.length} fixtures`);
    if (recording) {
      if (args.filters.length > 0) {
        throw new Error(
          `--update would record ${describeBrowser(current)} as the reference browser ` +
            `(now ${reference ? describeBrowser(reference) : 'none'}), which replaces every ` +
            'reference: run it without --filter',
        );
      }
      console.log(
        `Recording the references with ${describeBrowser(current)}: nothing is written unless ` +
          'every fixture succeeds',
      );
    } else if (!args.update && reference === null) {
      console.log(
        `No ${REFERENCE_BROWSER}: comparing anyway` +
          (args.strict ? '; --strict fails the run' : '; --update records this browser'),
      );
    } else if (!args.update && mismatch !== null) {
      console.log(
        args.strict
          ? `Failing (--strict): ${mismatch}`
          : `Comparisons skipped: ${mismatch} (--strict fails instead)`,
      );
    }
    console.log('');
    for (const fx of fixtures) {
      const fxSections = (fx.settings['sections'] as string[] | undefined) ?? [];
      const report: FixtureReport = {
        name: fx.name,
        status: 'pass',
        size: `${fx.width}×${fx.height}`,
        ms: [],
        errors: [],
        sections: fxSections,
      };
      reports.push(report);
      const pending = fx.settings['pending'];
      if (typeof pending === 'string' && !args.pending) {
        report.status = 'pending';
        console.log(
          `${'pending'.padEnd(8)} ${fx.name.padEnd(36)} ${report.size.padEnd(9)} ${pending}`,
        );
        continue;
      }
      const outDir = join(RESULTS, fx.name);
      for (const s of fxSections) {
        if (!sections.has(s)) report.errors.push(`fixture.json: "${s}" is not a spec section`);
      }
      const captures: Capture[] = [];
      try {
        for (let r = 0; r < args.runs; r++) captures.push(await capture(browser, server, fx));
      } catch (e) {
        report.status = 'error';
        report.errors.push(e instanceof Error ? e.message : String(e));
      }
      const first = captures[0];
      if (first) {
        report.ms = captures.map((c) => c.ms);
        report.pageMs = first.result.timings;
        if (!first.result.ok) {
          report.status = 'error';
          report.errors.push(...first.result.errors);
        }
        if (first.result.width !== fx.width || first.result.height !== fx.height) {
          report.status = 'error';
          report.errors.push(`page size ${first.result.width}×${first.result.height}`);
        }
        const unstable = captures.slice(1).some((c) => exactDifferences(c.image, first.image) > 0);
        if (unstable) {
          report.status = 'unstable';
          const n = Math.max(
            ...captures.slice(1).map((c) => exactDifferences(c.image, first.image)),
          );
          report.errors.push(`runs differ in ${n} pixels`);
          mkdirSync(outDir, { recursive: true });
          writeFileSync(join(outDir, 'actual.png'), encodePng(first.image));
          captures
            .slice(1)
            .forEach((c, i) => writeFileSync(join(outDir, `run${i + 2}.png`), encodePng(c.image)));
        }
        if (report.errors.length > 0 && report.status === 'pass') report.status = 'error';
        const expectedPath = join(fx.dir, 'expected.png');
        if (report.status === 'pass') {
          const threshold = Math.min(THRESHOLD, Number(fx.settings['threshold'] ?? THRESHOLD));
          const maxRatio = Math.min(
            MAX_DIFF_RATIO,
            Number(fx.settings['maxDiffRatio'] ?? MAX_DIFF_RATIO),
          );
          if (existsSync(expectedPath)) {
            const expected = decodePng(readFileSync(expectedPath));
            const cmp = compareImages(first.image, expected, threshold);
            report.diffPixels = cmp.diffPixels;
            report.ratio = cmp.ratio;
            const differs = cmp.sizeMismatch || cmp.ratio > maxRatio;
            if (differs) {
              if (cmp.sizeMismatch) {
                report.errors.push(`size ${expected.width}×${expected.height} expected`);
              }
              mkdirSync(outDir, { recursive: true });
              writeFileSync(join(outDir, 'actual.png'), encodePng(first.image));
              if (cmp.diff) writeFileSync(join(outDir, 'diff.png'), encodePng(cmp.diff));
            }
            if (args.update) {
              if (exactDifferences(first.image, expected) > 0) {
                writes.push({ report, path: expectedPath, image: first.image });
                report.status = 'updated';
              }
            } else if (mismatch !== null && !args.strict) {
              // Another browser's rendering: diffs are written for review, but never fail.
              report.status = 'skipped';
            } else if (differs) {
              report.status = 'fail';
            }
          } else if (args.update) {
            writes.push({ report, path: expectedPath, image: first.image });
            report.status = 'created';
          } else {
            report.status = 'missing';
            mkdirSync(outDir, { recursive: true });
            writeFileSync(join(outDir, 'actual.png'), encodePng(first.image));
          }
        }
        const logs = [...first.result.logs, ...first.console];
        const reported =
          report.status !== 'pass' && (report.status !== 'skipped' || existsSync(outDir));
        if (logs.length > 0 && reported) {
          mkdirSync(outDir, { recursive: true });
          writeFileSync(join(outDir, 'console.txt'), `${logs.join('\n')}\n`);
        }
      }
      const ratio = report.ratio !== undefined ? `${(report.ratio * 100).toFixed(3)} %` : '';
      console.log(
        `${report.status.padEnd(8)} ${fx.name.padEnd(36)} ${report.size.padEnd(9)} ${report.ms
          .map((m) => `${m} ms`)
          .join(' / ')
          .padEnd(18)} ${ratio}`,
      );
      for (const e of report.errors) console.log(`         ${e}`);
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      // Always: an open server would keep the process alive after an error.
      await server.close();
    }
  }
  const failed = reports.some((r) => !OK_STATUSES.includes(r.status));
  // Recording a reference browser is all or nothing: a partial set would mix two browsers.
  const discard = recording && failed;
  if (discard) {
    for (const w of writes) {
      w.report.status = 'skipped';
      w.report.errors.push('not written: another fixture failed');
    }
  } else {
    for (const w of writes) writeFileSync(w.path, encodePng(w.image));
    if (recording) {
      writeFileSync(REFERENCE_BROWSER, `${JSON.stringify(current, null, 2)}\n`);
    }
  }
  /** `--strict`: the references must be known to belong to the running browser. */
  const strictFailure = args.strict && !args.update && (reference === null || mismatch !== null);

  const counts = new Map<Status, number>();
  for (const r of reports) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const summary = [...counts].map(([s, n]) => `${n} ${s}`).join(', ');
  const seconds = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n${summary} (${seconds} s)`);
  const currentName = describeBrowser(current);
  if (discard) {
    console.log(`Nothing written: recording ${currentName} needs every fixture to succeed`);
  } else if (recording) {
    console.log(`Reference browser recorded: ${currentName} (${REFERENCE_BROWSER})`);
  }
  if (!args.update && mismatch !== null) {
    console.log(`${args.strict ? 'Failed (--strict)' : 'Comparisons skipped'}: ${mismatch}`);
  } else if (strictFailure) {
    console.log(`Failed (--strict): no ${REFERENCE_BROWSER}`);
  }
  writeFileSync(
    join(OUT, 'report.json'),
    `${JSON.stringify(
      {
        browser: current,
        reference,
        comparisons:
          mismatch === null || args.update || args.strict ? 'compared' : `skipped: ${mismatch}`,
        strict: args.strict,
        seconds: Number(seconds),
        fixtures: reports,
      },
      null,
      2,
    )}\n`,
  );
  const bad = failed || strictFailure;
  if (bad || readdirSync(RESULTS).length > 0) {
    console.log(`${bad ? 'Failures' : 'Diffs'}: see ${RESULTS}`);
  }
  return bad ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    console.error(e instanceof Error ? (e.stack ?? e.message) : e);
    process.exitCode = 1;
  },
);
