/**
 * Rewrites every conformance fixture document with the model serializer (04 § 4.4), except the
 * fixtures in KEEP, which hold explicit default values on purpose (see ../README.md).
 *
 * Run from the repo root:
 *   corepack pnpm --filter @hmicraft/schema exec tsx ../../conformance/tools/canonicalize.ts
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { classifyDocument, serializeDocument } from '../../packages/model/src/index.ts';

const KEEP = new Set(['props-l1-authored', 'constraint-h-left', 'constraint-v-top']);
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) =>
    statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)],
  );

let changed = 0;
let total = 0;
for (const fixture of readdirSync(root)) {
  const dir = join(root, fixture);
  if (!statSync(dir).isDirectory() || fixture === 'tools' || KEEP.has(fixture)) continue;
  for (const file of walk(dir)) {
    const kind = classifyDocument(relative(dir, file).split(sep).join('/'));
    if (kind === null) continue;
    total++;
    const before = readFileSync(file, 'utf8');
    const after = serializeDocument(kind, JSON.parse(before));
    if (after !== before) {
      writeFileSync(file, after);
      changed++;
    }
  }
}
console.log(`${changed} of ${total} fixture documents rewritten`);
