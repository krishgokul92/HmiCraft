/**
 * Packs a project folder into one file for the native engine.
 *
 *   corepack pnpm --filter @hmicraft/schema exec tsx <this file> <folder> <out.hcpkg>
 *     [--compact] [--feeds]
 *
 * `--compact` lets pictures be compressed for the graphics chip where that cannot be seen.
 * `--feeds` keeps the project's data feeds, with their addresses, for a program that connects them.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadProject } from '@hmicraft/model';

import { packProject } from '../src/pack';
import { loadPrepare } from '../src/prepare';
import { nodeHost, readProjectFiles } from './host';

const args = process.argv.slice(2);
const [folder, out] = args.filter((a) => !a.startsWith('--'));
if (folder === undefined || out === undefined) {
  console.error('Usage: pack.mts <folder> <out.hcpkg> [--compact] [--feeds]');
  process.exit(2);
}
const { store } = loadProject(readProjectFiles(resolve(folder)));
const result = await packProject(store, nodeHost(resolve(folder), await loadPrepare()), {
  pictures: args.includes('--compact') ? 'auto' : 'exact',
  feeds: args.includes('--feeds'),
});
const problems = result.ok ? result.report.problems : result.problems;
for (const p of problems) {
  console.log(
    `${p.severity}: ${p.file === undefined ? '' : `${p.file}: `}${p.message} (${p.code})`,
  );
}
if (!result.ok) process.exit(1);
writeFileSync(out, result.bytes);
const size = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;
for (const s of result.report.sections) {
  console.log(`${s.kind} ${String(s.count).padStart(4)}  ${size(s.bytes).padStart(9)}`);
}
for (const a of result.report.assets) {
  console.log(`  ${a.file}: ${size(a.before)} → ${size(a.after)}`);
}
console.log(`${out}: ${size(result.bytes.length)}`);
