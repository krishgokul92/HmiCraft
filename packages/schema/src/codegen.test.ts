import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACKAGE_ROOT, generateAll } from '../scripts/codegen-lib';

describe('codegen', () => {
  it('04.7 generated files are up to date (run `pnpm codegen` if this fails)', async () => {
    const files = await generateAll();
    for (const [rel, content] of files) {
      const onDisk = readFileSync(join(PACKAGE_ROOT, rel), 'utf8');
      expect(onDisk === content, `${rel} is stale`).toBe(true);
    }
  }, 60_000);
});
