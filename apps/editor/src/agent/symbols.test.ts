/** 11 § 11.10: every symbol of the guide is valid path data on its grid of 24. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { parsePathData, pathBounds } from '@hmicraft/schema';
import { describe, expect, it } from 'vitest';

const page = readFileSync(resolve(import.meta.dirname, 'guide/symbols.md'), 'utf8');
const symbols = [...page.matchAll(/^- (\w+):(.+)$/gm)].map((m) => ({
  name: m[1]!,
  paths: [...m[2]!.matchAll(/(line|solid) `([^`]+)`/g)].map((p) => p[2]!),
}));

describe('11.10 symbols', () => {
  it('lists each once', () => {
    expect(symbols.length).toBe(71);
    expect(new Set(symbols.map((s) => s.name)).size).toBe(symbols.length);
  });

  it.each(symbols)('$name', ({ paths }) => {
    expect(paths.length).toBeGreaterThan(0);
    for (const d of paths) {
      const r = parsePathData(d);
      expect(r.error ?? null).toBeNull();
      const b = pathBounds(r.commands)!;
      expect(b.x).toBeGreaterThanOrEqual(1);
      expect(b.y).toBeGreaterThanOrEqual(1);
      expect(b.x + b.width).toBeLessThanOrEqual(23.5);
      expect(b.y + b.height).toBeLessThanOrEqual(23.5);
    }
  });
});
