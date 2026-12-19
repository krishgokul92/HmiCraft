// Fails if any dependency has a license outside the allowlist (01 § 1.8, 09 § 9.7).
// Run through pnpm (`pnpm licenses:check`) so the pnpm binary is known.
// `--rust` checks the Rust crates linked into the desktop app instead (`pnpm licenses:check:rust`,
// needs `cargo`; offline when the crates are already fetched).
//
// Every workspace package is checked (`-r`): without it pnpm lists only the root package's
// dependencies, which leaves out everything the editor and player ship (three, pixi.js, react…).
// Build-time tools may use the exceptions below; production dependencies may not.
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ALLOWED = new Set([
  'MIT',
  'MIT-0',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  'Zlib',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  'OFL-1.1',
]);

// Build-time tools that never ship in the editor or player bundles.
const TOOLING_EXCEPTIONS = new Map([
  ['lightningcss', 'MPL-2.0; CSS minifier used by Vite at build time'],
  ['caniuse-lite', 'CC-BY-4.0; browser support data used by build tooling'],
  [
    'argparse',
    'Python-2.0 / PSF-2.0; argument parser of js-yaml, used by json-schema-to-typescript (schema codegen)',
  ],
]);

// Rust crates may also use these permissive licenses (Unicode-3.0: the ICU data crates).
const RUST_ALLOWED = new Set([...ALLOWED, 'Unicode-3.0', 'Unicode-DFS-2016', 'BSL-1.0']);

// MPL-2.0 crates that Tauri requires, linked unmodified (01 § 1.8; decided 2026-12-11). MPL-2.0 is
// file-level copyleft: it only obliges sharing changes to these crates' own files.
const RUST_EXCEPTIONS = new Map(
  ['cssparser', 'cssparser-macros', 'dtoa-short', 'option-ext', 'selectors'].map((name) => [
    name,
    'MPL-2.0',
  ]),
);

/**
 * Whether an SPDX expression is satisfied by `ok` licenses: `OR` (also the legacy `/`) needs one
 * side, `AND` both, `WITH <exception>` is judged by its license (exceptions only add permissions).
 */
export function spdxAllowed(expression, ok) {
  const tokens = expression.replace(/\//g, ' OR ').match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const primary = () => {
    const t = tokens[i++];
    if (t === '(') {
      const v = anyOf();
      if (tokens[i++] !== ')') throw new Error(`Bad license expression: ${expression}`);
      return v;
    }
    if (t === undefined || t === ')') throw new Error(`Bad license expression: ${expression}`);
    if (tokens[i] === 'WITH') i += 2;
    return ok(t);
  };
  const allOf = () => {
    let v = primary();
    while (tokens[i] === 'AND') {
      i++;
      v = primary() && v;
    }
    return v;
  };
  const anyOf = () => {
    let v = allOf();
    while (tokens[i] === 'OR') {
      i++;
      v = allOf() || v;
    }
    return v;
  };
  const result = tokens.length > 0 && anyOf();
  if (i !== tokens.length) throw new Error(`Bad license expression: ${expression}`);
  return result;
}

if (process.argv.includes('--rust')) {
  checkRust();
  process.exit(0);
}

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run this through pnpm: `pnpm licenses:check`.');

/** `pnpm -r licenses list --json [extra]`: packages by license. */
function list(extra) {
  const args = ['-r', 'licenses', 'list', '--json', ...extra];
  const out = /\.[cm]?js$/.test(pnpm)
    ? execFileSync(process.execPath, [pnpm, ...args], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
    : execFileSync(pnpm, args, {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        shell: process.platform === 'win32',
      });
  /** @type {Record<string, { name: string; versions: string[] }[]>} */
  return JSON.parse(out);
}

const allowed = (license) => license.split(/\s+OR\s+|[()]/).some((l) => ALLOWED.has(l.trim()));
const baseName = (name) => name.replace(/-(win32|darwin|linux|android|freebsd)-.*$/, '');

const problems = [];
let count = 0;
for (const [license, pkgs] of Object.entries(list([]))) {
  for (const pkg of pkgs) {
    count++;
    if (!allowed(license) && !TOOLING_EXCEPTIONS.has(baseName(pkg.name)))
      problems.push(`${pkg.name}@${pkg.versions.join(',')}: ${license}`);
  }
}
let prodCount = 0;
for (const [license, pkgs] of Object.entries(list(['--prod']))) {
  for (const pkg of pkgs) {
    prodCount++;
    if (!allowed(license))
      problems.push(`${pkg.name}@${pkg.versions.join(',')}: ${license} (a production dependency)`);
  }
}
if (problems.length > 0) {
  console.error(`Disallowed licenses:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(
  `Licenses OK: ${count} packages checked, ${prodCount} of them production dependencies.`,
);

/** Crates linked into the desktop app: normal (not dev or build) dependencies of src-tauri. */
function checkRust() {
  const manifest = join(
    dirname(fileURLToPath(import.meta.url)),
    '../apps/editor/src-tauri/Cargo.toml',
  );
  const args = ['metadata', '--format-version', '1', '--locked', '--manifest-path', manifest];
  const cargo = (extra) =>
    execFileSync('cargo', [...args, ...extra], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  let out;
  try {
    out = cargo(['--offline']);
  } catch {
    out = cargo([]);
  }
  const meta = JSON.parse(out);
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const linked = new Set();
  const queue = [meta.resolve.root];
  while (queue.length > 0) {
    const id = queue.pop();
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (!dep.dep_kinds.some((k) => k.kind === null) || linked.has(dep.pkg)) continue;
      linked.add(dep.pkg);
      queue.push(dep.pkg);
    }
  }
  const bad = [];
  let crates = 0;
  for (const id of linked) {
    const p = byId.get(id);
    if (p === undefined || p.source === null) continue;
    crates++;
    const license = p.license ?? '';
    const ok =
      license !== '' &&
      (spdxAllowed(license, (l) => RUST_ALLOWED.has(l)) || RUST_EXCEPTIONS.get(p.name) === license);
    if (!ok) bad.push(`${p.name}@${p.version}: ${license || 'no license field'}`);
  }
  if (bad.length > 0) {
    console.error(`Disallowed crate licenses:\n  ${bad.sort().join('\n  ')}`);
    process.exit(1);
  }
  console.log(
    `Crate licenses OK: ${crates} crates, ${RUST_EXCEPTIONS.size} MPL-2.0 exceptions (01 § 1.8).`,
  );
}
