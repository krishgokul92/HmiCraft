// Writes THIRD_PARTY_NOTICES.md from the production dependency tree (09 § 9.8, 10 § 10.3):
// the npm packages the editor and player ship (`pnpm -r licenses list --prod`), the Rust crates
// linked into the desktop app (`cargo metadata`, normal dependencies of src-tauri), and the
// bundled content that is not a package (fonts, glTF decoders, sample assets).
//
//   pnpm notices           rewrite THIRD_PARTY_NOTICES.md
//   pnpm notices:check     fail if it is out of date (run after a dependency change)
//
// Run through pnpm so the pnpm binary is known. Needs `cargo` (offline when the crates are
// already downloaded, else it reads the registry index).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'THIRD_PARTY_NOTICES.md');
const CARGO_MANIFEST = join(ROOT, 'apps/editor/src-tauri/Cargo.toml');
const check = process.argv.includes('--check');

const pnpm = process.env.npm_execpath;
if (!pnpm) throw new Error('Run this through pnpm: `pnpm notices`.');

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...opts,
  });
}

/** Copyright lines of a package's license file(s), at most 3, without duplicates. */
function copyrights(dir) {
  if (!dir || !existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f));
  const out = [];
  for (const f of files.sort()) {
    let text;
    try {
      text = readFileSync(join(dir, f), 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split(/\r?\n/)) {
      const l = line.trim().replace(/\s+/g, ' ');
      if (!/^(©|copyright\b)/i.test(l) && !/^\(c\) [0-9A-Z]/.test(l)) continue;
      // Apache-2.0 clause (c) ("You must retain…"), not a copyright line.
      if (/^\(c\)\s+you\b/i.test(l)) continue;
      if (
        /copyright (notice|holder|owner|license)|copyright \[yyyy\]|\[name of copyright owner\]/i.test(
          l,
        )
      )
        continue;
      if (!out.includes(l)) out.push(l);
      if (out.length >= 3) return out;
    }
  }
  return out;
}

const cell = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');

// ---------------------------------------------------------------- npm (production)

// The M0 spikes (`spikes/`) are experiments that never ship.
const npmArgs = ['-r', '--filter', '!@hmicraft/spikes', 'licenses', 'list', '--json', '--prod'];
const npmJson = /\.[cm]?js$/.test(pnpm)
  ? run(process.execPath, [pnpm, ...npmArgs])
  : run(pnpm, npmArgs, { shell: process.platform === 'win32' });
const npm = [];
for (const [license, pkgs] of Object.entries(JSON.parse(npmJson))) {
  for (const p of pkgs) {
    npm.push({
      name: p.name,
      version: p.versions.join(', '),
      license,
      source: p.homepage ?? '',
      copyright: copyrights(p.paths?.[0]),
    });
  }
}
npm.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

// ---------------------------------------------------------------- Rust (desktop app)

function cargoMetadata() {
  const args = ['metadata', '--format-version', '1', '--locked', '--manifest-path', CARGO_MANIFEST];
  try {
    return run('cargo', [...args, '--offline']);
  } catch {
    return run('cargo', args);
  }
}

const meta = JSON.parse(cargoMetadata());
const byId = new Map(meta.packages.map((p) => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
// Crates linked into the app: normal (not dev or build) dependencies, transitively, on any target.
const linked = new Set();
const queue = [meta.resolve.root];
while (queue.length > 0) {
  const id = queue.pop();
  for (const dep of nodes.get(id)?.deps ?? []) {
    if (!dep.dep_kinds.some((k) => k.kind === null)) continue;
    if (linked.has(dep.pkg)) continue;
    linked.add(dep.pkg);
    queue.push(dep.pkg);
  }
}
const crates = [...linked]
  .map((id) => byId.get(id))
  .filter((p) => p !== undefined && p.source !== null)
  .map((p) => ({
    name: p.name,
    version: p.version,
    license: p.license ?? (p.license_file ? `see ${p.license_file}` : 'unknown'),
    source: p.repository ?? `https://crates.io/crates/${p.name}`,
    copyright: copyrights(dirname(p.manifest_path)),
  }))
  .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));

// ---------------------------------------------------------------- bundled content

const content = [
  [
    'Inter 4.1 (variable, upright), © The Inter Project Authors',
    '`packages/std-library/assets/fonts/InterVariable.woff2`; copied into new projects and the Drive Demo',
    'OFL-1.1, see `packages/std-library/assets/fonts/Inter-OFL.txt`',
  ],
  [
    'FreeType 2.14.3, portions © The FreeType Project (www.freetype.org); all rights reserved',
    'Editor and player pages: `artz_editor.wasm`, the drawing of the engine (letter shapes)',
    'FreeType License (FTL), see `native/third_party/licenses/freetype.txt`',
  ],
  [
    'HarfBuzz 15.2.0, © the HarfBuzz authors',
    'Editor and player pages: `artz_editor.wasm`, the drawing of the engine (letter positions)',
    'MIT-Modern-Variant, see `native/third_party/licenses/harfbuzz.txt`',
  ],
  [
    'Brotli 1.1.0 decoder, © The Brotli Authors',
    'Editor and player pages: `artz_editor.wasm` (unpacks WOFF2 fonts)',
    'MIT, see `native/third_party/licenses/brotli.txt`',
  ],
  [
    'Yoga 3.2.1 (C++), © Facebook, Inc. and its affiliates',
    'Editor and player pages: `artz_logic.wasm`, the logic of the engine (stack and grid layout); the Windows player',
    'MIT, see `native/third_party/licenses/yoga.txt`',
  ],
  [
    'stb_image (Sean Barrett), parts of fdlibm (© Sun Microsystems), environment light filtering and shader code of three.js',
    'Editor and player pages: the engine (`artz_editor.wasm`, `artz_logic.wasm`) and its picture and light preparation (`packages/deploy`, WebAssembly)',
    'MIT or public domain, the fdlibm permission notice, MIT; see `native/third_party/licenses`',
  ],
  [
    'Drive Demo car model and studio environment',
    '`samples/drive-demo/assets/models/car.glb`, `samples/drive-demo/assets/environments/studio.hdr`',
    'Original: generated procedurally by `samples/tools/make-demo-assets.ts`; no third-party content',
  ],
  [
    '3D library: cars, road users, road, studio light and recorded drive',
    '`packages/std-library/assets/models`; copied into a project that uses them',
    'Original: generated procedurally by `tools/models`; no third-party content',
  ],
];

// ---------------------------------------------------------------- write

const licenseCounts = (list) => {
  const m = new Map();
  for (const p of list) m.set(p.license, (m.get(p.license) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
};

const lines = [];
const push = (...ls) => lines.push(...ls);
push(
  '# Third-party notices',
  '',
  'HmiCraft ships the third-party content and software listed here (09 § 9.8). This file is',
  'generated from the production dependency tree by `scripts/third-party-notices.mjs`',
  '(`pnpm notices`; `pnpm notices:check` fails when it is out of date). The license of each item',
  'applies to that item; the copyright lines are quoted from its license files.',
  '',
  '## Bundled content',
  '',
  '| Item | Where | License |',
  '| --- | --- | --- |',
  ...content.map((r) => `| ${r.map(cell).join(' | ')} |`),
  '',
  `## npm packages in the editor and player (${npm.length})`,
  '',
  `Licenses: ${licenseCounts(npm)
    .map(([l, n]) => `${l} (${n})`)
    .join(', ')}.`,
  '',
  '| Package | Version | License | Copyright | Source |',
  '| --- | --- | --- | --- | --- |',
  ...npm.map(
    (p) =>
      `| ${cell(p.name)} | ${cell(p.version)} | ${cell(p.license)} | ${cell(p.copyright.join('; '))} | ${cell(p.source)} |`,
  ),
  '',
  `## Rust crates in the desktop app (${crates.length})`,
  '',
  `Licenses: ${licenseCounts(crates)
    .map(([l, n]) => `${l} (${n})`)
    .join(', ')}.`,
  '',
  '| Crate | Version | License | Copyright | Source |',
  '| --- | --- | --- | --- | --- |',
  ...crates.map(
    (p) =>
      `| ${cell(p.name)} | ${cell(p.version)} | ${cell(p.license)} | ${cell(p.copyright.join('; '))} | ${cell(p.source)} |`,
  ),
  '',
);
const text = lines.join('\n');

if (check) {
  const current = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (current !== text) {
    console.error('THIRD_PARTY_NOTICES.md is out of date: run `pnpm notices`.');
    process.exit(1);
  }
  console.log(
    `THIRD_PARTY_NOTICES.md is up to date (${npm.length} npm packages, ${crates.length} crates).`,
  );
} else {
  writeFileSync(OUT, text);
  console.log(`Wrote THIRD_PARTY_NOTICES.md: ${npm.length} npm packages, ${crates.length} crates.`);
}
