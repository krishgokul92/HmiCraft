import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { sourceHash } from '../../../native/tools/logic-wasm.mjs';

describe('the logic module', () => {
  it('is made from the current C++ code (node native/tools/logic-wasm.mjs)', () => {
    const stamp = JSON.parse(
      readFileSync(new URL('./generated/artz_logic.json', import.meta.url), 'utf8'),
    ) as { sources: string; wasmBytes: number };
    const wasm = readFileSync(new URL('./generated/artz_logic.wasm', import.meta.url));
    expect(stamp.wasmBytes).toBe(wasm.length);
    expect(stamp.sources).toBe(sourceHash());
  });

  it('names no file of its own and runs no code from strings', () => {
    const loader = readFileSync(new URL('./generated/artz_logic.mjs', import.meta.url), 'utf8');
    expect(loader).not.toMatch(/new URL\([^)]*import\.meta\.url/);
    expect(loader).not.toMatch(/\beval\(|new Function\(/);
  });
});
