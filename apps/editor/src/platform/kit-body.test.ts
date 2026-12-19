// @vitest-environment node
/** The body of `native_deploy_kit`, as `kit_entries` in src-tauri/src/native.rs reads it. */
import { describe, expect, it } from 'vitest';

import { kitBody } from './kit-body';

describe('kitBody', () => {
  it('lays out each file as path length, path, size and bytes, little endian', () => {
    const body = kitBody([
      { path: 'README.md', bytes: new Uint8Array([1, 2, 3]) },
      { path: 'data/ü.txt', bytes: new Uint8Array(0) },
    ]);
    const view = new DataView(body.buffer);
    expect(view.getUint32(0, true)).toBe(9);
    expect(new TextDecoder().decode(body.subarray(4, 13))).toBe('README.md');
    expect(view.getBigUint64(13, true)).toBe(3n);
    expect([...body.subarray(21, 24)]).toEqual([1, 2, 3]);
    // UTF-8: "ü" takes two bytes.
    expect(view.getUint32(24, true)).toBe(11);
    expect(new TextDecoder().decode(body.subarray(28, 39))).toBe('data/ü.txt');
    expect(view.getBigUint64(39, true)).toBe(0n);
    expect(body.length).toBe(47);
  });
});
