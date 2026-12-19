import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PACKAGE_ROOT, generateAll } from './codegen-lib';

const files = await generateAll();
let changed = 0;
for (const [rel, content] of files) {
  const path = join(PACKAGE_ROOT, rel);
  let previous: string | undefined;
  try {
    previous = readFileSync(path, 'utf8');
  } catch {
    previous = undefined;
  }
  if (previous === content) continue;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, 'utf8');
  changed += 1;
  console.log(`wrote ${rel}`);
}
console.log(changed === 0 ? 'codegen: up to date' : `codegen: ${changed} file(s) written`);
