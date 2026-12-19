import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Root of the @hmicraft/schema package. */
export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** Docs/spec folder of the repository. */
export const SPEC_DIR = resolve(PACKAGE_ROOT, '../../Docs/spec');

/** Reads and parses a JSON file. */
export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

/** JSON files of a fixtures subfolder, excluding expected.json. */
export function fixtureFiles(sub: 'valid' | 'invalid'): string[] {
  const dir = join(PACKAGE_ROOT, 'fixtures', sub);
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') && f !== 'expected.json')
    .sort();
}
