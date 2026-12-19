import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { sourceHash } from '../../../native/tools/editor-wasm.mjs';

describe('the engine module', () => {
  it('is made from the current C++ code (node native/tools/editor-wasm.mjs)', () => {
    const stamp = JSON.parse(
      readFileSync(new URL('./generated/artz_editor.json', import.meta.url), 'utf8'),
    ) as { sources: string; wasmBytes: number };
    const wasm = readFileSync(new URL('./generated/artz_editor.wasm', import.meta.url));
    expect(stamp.wasmBytes).toBe(wasm.length);
    expect(stamp.sources).toBe(sourceHash());
  });

  it('names no file of its own: the host gives it the module (the inlined Play page)', () => {
    const loader = readFileSync(new URL('./generated/artz_editor.mjs', import.meta.url), 'utf8');
    expect(loader).not.toMatch(/new URL\([^)]*import\.meta\.url/);
    expect(loader).not.toMatch(/\beval\(|new Function\(/);
  });
});
