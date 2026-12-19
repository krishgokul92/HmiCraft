/**
 * Damages glTF files and prepares them. Each one must give a model or an error, soon; and every
 * section that is made must be accepted by the engine.
 *
 *   node native/tools/build.mjs windows --suffix -model --target proof_model
 *   corepack pnpm --filter @hmicraft/schema exec tsx D:/HmiCraft/native/tools/model-damage.mts
 *     [--build <folder in native/build>] [count]
 */
import { spawnSync } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { prepareModel } from '../../packages/deploy/src/model.ts';
import { damage, SAMPLES, seededRandom } from '../../packages/deploy/src/model-samples.ts';
import { nodeDecoders } from '../../packages/deploy/node/decoders.ts';
import { packedSamples } from './model-packed.mts';

const REPO = resolve(import.meta.dirname, '../..');
const OUT = join(REPO, 'native/out/model');
const args = process.argv.slice(2);
const option = args.indexOf('--build');
const folder = option < 0 ? 'windows-release-model' : args.splice(option, 2)[1]!;
const count = Number(args[0] ?? 20_000);

const models = join(REPO, 'packages/std-library/assets/models');
const files = new Map<string, Uint8Array>([
  ...Object.entries(SAMPLES)
    .filter(([name]) => name !== 'large')
    .map(([name, make]) => [name, make()] as const),
  ...Object.entries(await packedSamples()),
  ...globSync('{marks,road,pedestrian,cyclist}.glb', { cwd: models }).map(
    (f) => [f, new Uint8Array(readFileSync(join(models, f)))] as const,
  ),
]);
const decoders = await nodeDecoders();
const random = seededRandom(99);
const names = [...files.keys()];
const program = join(REPO, 'native/build', folder, 'proof_model.exe');
const path = join(OUT, 'damaged.bundle');
mkdirSync(OUT, { recursive: true });

/** Gives sections to the engine in one file: the size, then the bytes, at multiples of 16. */
let waiting: { section: Uint8Array; file: Uint8Array }[] = [];
let opened = 0;
function open(): void {
  const places = waiting.map(({ section }) => 16 + Math.ceil(section.length / 16) * 16);
  const bundle = new Uint8Array(places.reduce((a, b) => a + b, 0));
  const view = new DataView(bundle.buffer);
  let at = 0;
  waiting.forEach(({ section }, i) => {
    view.setUint32(at, section.length, true);
    bundle.set(section, at + 16);
    at += places[i]!;
  });
  writeFileSync(path, bundle);
  const run = spawnSync(program, ['bundle', path], { encoding: 'utf8' });
  if (run.status !== 0) {
    const number = Number(/section (\d+)/.exec(run.stdout)?.[1]);
    const { section, file } = waiting[number] ?? { section: bundle, file: bundle };
    writeFileSync(join(OUT, 'refused.modl'), section);
    writeFileSync(join(OUT, 'refused.glb'), file);
    throw new Error(`the engine refuses ${join(OUT, 'refused.modl')}: ${run.stdout}${run.stderr}`);
  }
  opened += waiting.length;
  waiting = [];
}

const unexpected = new Map<string, number>();
let refused = 0;
let slowest = { name: '', ms: 0 };
for (let i = 0; i < count; i++) {
  const name = names[i % names.length]!;
  const file = damage(files.get(name)!, random);
  const start = performance.now();
  const r = await prepareModel(file, { scale: 1, decoders });
  const ms = performance.now() - start;
  if (ms > slowest.ms) slowest = { name, ms };
  if (r.ok) waiting.push({ section: r.model.section, file });
  else refused++;
  if (waiting.length === 5000) open();
  // Something that the preparation itself did not expect: not wrong, but worth a look.
  if (!r.ok && r.error.startsWith('it cannot be read')) {
    unexpected.set(r.error, (unexpected.get(r.error) ?? 0) + 1);
  }
}
open();
console.log(
  `${count} damaged files: ${refused} refused, ${opened} prepared and accepted by the engine; ` +
    `slowest ${slowest.ms.toFixed(0)} ms (${slowest.name})`,
);
for (const [error, n] of unexpected) console.log(`  ${n} × ${error}`);
