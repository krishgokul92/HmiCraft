/**
 * Packs projects, opens them in C++ and compares what the engine reads with the project
 * (stage 1 of Docs/plans/native-engine.md).
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx <this file> [--only <text>] [--projects <dir>]
 *
 * Projects: every conformance fixture and golden fixture, the drive demo, and the folders in
 * `--projects`. Each one is packed twice; the bytes must be equal. Output: native/out/packages/.
 * Needs the build target `artz_package_proof`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const REPO = resolve(import.meta.dirname, '../..');
const SRC = process.env['DEPLOY_SRC'] ?? join(REPO, 'packages/deploy/src');
const OUT = join(REPO, 'native/out/packages');
const PROOF = join(REPO, 'native/build/windows-release/artz_package_proof.exe');

const url = (path: string): string => `file:///${path.replaceAll('\\', '/')}`;
const load = async <T,>(path: string): Promise<T> => (await import(url(path))) as T;
const model = await load<typeof import('../../packages/model/src/index')>(
  join(REPO, 'packages/model/src/index.ts'),
);
const { collectExpressionSites } = await load<
  typeof import('../../packages/model/src/expressions')
>(join(REPO, 'packages/model/src/expressions.ts'));
const { buildContext } = await load<typeof import('../../packages/model/src/context')>(
  join(REPO, 'packages/model/src/context.ts'),
);
const { buildIndex } = await load<typeof import('../../packages/model/src/references')>(
  join(REPO, 'packages/model/src/references.ts'),
);
const expr = await load<typeof import('../../packages/expr/src/index')>(
  join(REPO, 'packages/expr/src/index.ts'),
);
const csv = await load<typeof import('../../packages/runtime-core/src/csv')>(
  join(REPO, 'packages/runtime-core/src/csv.ts'),
);
const { packProject } = await load<typeof import('../../packages/deploy/src/pack')>(
  join(SRC, 'pack.ts'),
);
const { loadPrepare } = await load<typeof import('../../packages/deploy/src/prepare')>(
  join(SRC, 'prepare.ts'),
);
const { nodeHost, readProjectFiles } = await load<typeof import('../../packages/deploy/node/host')>(
  join(REPO, 'packages/deploy/node/host.ts'),
);

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };
type Doc = ReturnType<ReturnType<typeof model.loadProject>['store']['listDocs']>[number];

const args = process.argv.slice(2);
const option = (name: string): string | undefined =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const only = option('--only');

const folders = [
  ...readdirSync(join(REPO, 'conformance')).map((n) => join(REPO, 'conformance', n)),
  ...readdirSync(join(REPO, 'conformance/golden')).map((n) => join(REPO, 'conformance/golden', n)),
  join(REPO, 'samples/drive-demo'),
  ...(option('--projects') === undefined
    ? []
    : readdirSync(option('--projects')!).map((n) => join(option('--projects')!, n))),
]
  .filter((f) => existsSync(join(f, 'project.hmc.json')))
  .filter((f) => only === undefined || f.includes(only));

const isObject = (v: Json | undefined): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** What the C++ side has to say about a document: the document with its expressions replaced. */
function expected(doc: Doc, ctx: unknown, sources: readonly string[]): Json {
  const sites =
    doc.kind === 'screen' || doc.kind === 'component' || doc.kind === 'scene3d'
      ? collectExpressionSites(doc, ctx as never)
      : [];
  const places = new Map(sites.map((s) => [JSON.stringify(s.at), s.source]));
  const reference = (source: string): Json => {
    const compiled = expr.compile(source);
    if (!compiled.ok) {
      const { code, message, start, end } = compiled.error;
      return [code, message, start, end];
    }
    return sources.indexOf(source);
  };
  const walk = (v: Json, at: (string | number)[]): Json => {
    if (Array.isArray(v)) return v.map((x, i) => walk(x, [...at, i]));
    if (!isObject(v)) return Object.is(v, -0) ? -0 : v;
    const out: Obj = {};
    for (const [k, x] of Object.entries(v)) {
      const source = places.get(JSON.stringify([...at, k]));
      if (source === undefined) out[k] = walk(x, [...at, k]);
      else out[k] = k === '$bind' ? reference(source) : { $expression: reference(source) };
    }
    if (typeof v['$t'] === 'string') out['args'] ??= {};
    return out;
  };
  const data = doc.kind === 'data' ? model.deliveredData(doc.data, { feed: true }) : doc.data;
  const kept = Object.entries(data as Obj).filter(
    ([k]) => !['format', 'formatVersion', 'editor', '$schema'].includes(k),
  );
  return walk(Object.fromEntries(kept), []);
}

const SAMPLES: Json[] = [0, 1, 2, 5, 11, 21, 1.5, -3, '4', 'x', null, true];

function expectedMessages(locale: string, strings: Readonly<Record<string, string>>): Json {
  return Object.entries(strings).map(([key, template]) => {
    const parsed = expr.parseMessage(template);
    const fill = (arg: (name: string) => { value: unknown } | undefined): string =>
      expr.formatMessage(template, locale, arg, (v) => expr.valueToString(v as never));
    return {
      key,
      found: true,
      problem: parsed.ok ? null : parsed.message,
      filled: [fill(() => undefined), ...SAMPLES.map((value) => fill(() => ({ value })))],
    };
  });
}

/** The first difference between two values, or null. */
function difference(a: Json | undefined, b: Json | undefined, at = ''): string | null {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${at}: ${a.length} and ${b.length} items`;
    for (let i = 0; i < a.length; i++) {
      const d = difference(a[i], b[i], `${at}/${i}`);
      if (d !== null) return d;
    }
    return null;
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.join('\n') !== kb.join('\n')) return `${at}: keys ${ka.join()} and ${kb.join()}`;
    for (const k of ka) {
      const d = difference(a[k], b[k], `${at}/${k}`);
      if (d !== null) return d;
    }
    return null;
  }
  return Object.is(a, b) ? null : `${at}: ${JSON.stringify(a)} and ${JSON.stringify(b)}`;
}

mkdirSync(OUT, { recursive: true });
const prepare = await loadPrepare();
interface Case {
  name: string;
  file: string;
  dump: string;
  expect: Obj;
  bytes: number;
  ms: number;
}
const cases: Case[] = [];
let failed = 0;
const problems = new Map<string, number>();
for (const folder of folders) {
  const parent = basename(resolve(folder, '..'));
  const name = parent === 'conformance' ? basename(folder) : `${parent}-${basename(folder)}`;
  const fixture = join(folder, 'fixture.json');
  const links = existsSync(fixture)
    ? ((JSON.parse(readFileSync(fixture, 'utf8')) as Obj)['links'] as Record<string, string>)
    : undefined;
  const full = Object.fromEntries(Object.entries(links ?? {}).map(([k, v]) => [k, join(REPO, v)]));
  const files = readProjectFiles(folder);
  const pack = async (): ReturnType<typeof packProject> => {
    const { store } = model.loadProject(files);
    return packProject(store, nodeHost(folder, prepare, full), { feeds: true });
  };
  const start = performance.now();
  const result = await pack();
  const ms = performance.now() - start;
  const again = await pack();
  if (!result.ok || !again.ok) {
    console.log(`${name}: ${result.ok ? '' : JSON.stringify(result.problems)}`);
    failed++;
    continue;
  }
  if (Buffer.compare(result.bytes, again.bytes) !== 0) {
    console.log(`${name}: packing twice gave different bytes`);
    failed++;
  }
  for (const p of result.report.problems) {
    const key = `${p.severity} ${p.code}`;
    problems.set(key, (problems.get(key) ?? 0) + 1);
    if (!folder.includes('conformance') || p.severity === 'error') {
      console.log(`  ${name}: ${p.severity} ${p.code} ${p.file ?? ''}: ${p.message}`);
    }
  }
  const { store } = model.loadProject(files);
  const all = store.listDocs();
  const ctx = buildContext(all, buildIndex(all));
  const kinds = ['project', 'screen', 'component', 'scene3d', 'tokens', 'data'];
  const docs = store
    .listDocs()
    .filter((d) => kinds.includes(d.kind))
    .sort((a, b) =>
      a.kind === 'project' ? -1 : b.kind === 'project' ? 1 : a.path < b.path ? -1 : 1,
    );
  const strings = [...store.listDocs('strings')].sort((a, b) =>
    String(a.data['locale']) < String(b.data['locale']) ? -1 : 1,
  );
  const tables = store
    .listDocs('asset')
    .filter((d) => d.data['kind'] === 'data')
    .flatMap((d) => {
      const path = d.path.replace(/\.meta\.json$/, '');
      const real = full[path] ?? join(folder, path);
      if (!existsSync(real)) return [];
      const r = csv.parseCsv(readFileSync(real, 'utf8'));
      if (!r.ok) return [];
      return [
        r.table.columns.map((column, c) => ({
          name: column,
          values: r.table.rows.map((row): Json => {
            if (row === null) return 'gap 2';
            const n = csv.csvNumber(row[c]);
            return n === null ? 'gap 1' : Number.isNaN(n) ? 'gap 0' : n;
          }),
        })),
      ];
    });
  cases.push({
    name,
    file: join(OUT, `${name}.hcpkg`),
    dump: join(OUT, `${name}.json`),
    expect: {
      documents: docs.map((d) => ({
        kind: kinds.indexOf(d.kind),
        value: expected(d, ctx, result.report.expressions),
      })),
      languages: strings.map((d) => ({
        code: String(d.data['locale']),
        messages: expectedMessages(
          String(d.data['locale']),
          (d.data['strings'] ?? {}) as Record<string, string>,
        ),
      })),
      data: tables as Json,
    },
    bytes: result.bytes.length,
    ms,
  });
  writeFileSync(join(OUT, `${name}.hcpkg`), result.bytes);
}

const list = join(OUT, 'list.txt');
writeFileSync(list, cases.map((c) => `${c.file}\t${c.dump}`).join('\n') + '\n');
const run = spawnSync(PROOF, ['dump', list], { encoding: 'utf8', maxBuffer: 1 << 28 });
process.stdout.write(run.stdout + run.stderr);
if (run.status !== 0) failed++;

let documents = 0;
let messages = 0;
for (const c of cases) {
  const read = JSON.parse(readFileSync(c.dump, 'utf8')) as Obj;
  for (const part of ['documents', 'languages', 'data']) {
    const d = difference(c.expect[part], read[part], part);
    if (d === null) continue;
    console.log(`${c.name}: ${d}`);
    failed++;
    break;
  }
  documents += (c.expect['documents'] as Json[]).length;
  for (const l of c.expect['languages'] as Obj[]) messages += (l['messages'] as Json[]).length;
}
console.log(
  `${cases.length} projects, ${documents} documents, ${messages} texts compared; ${failed} failures`,
);
console.log('problems reported:', Object.fromEntries(problems));
for (const c of cases.filter((x) => x.bytes > 2e6)) {
  console.log(`  ${c.name}: ${(c.bytes / 1e6).toFixed(1)} MB in ${c.ms.toFixed(0)} ms`);
}
process.exitCode = failed === 0 ? 0 : 1;
