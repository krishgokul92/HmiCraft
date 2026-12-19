import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { fnv1a32, mulberry32, randomDraw } from './index';

/** Reference FNV-1a over Node's UTF-8 encoder. */
function referenceFnv(text: string): number {
  let h = 0x811c9dc5;
  for (const byte of Buffer.from(text, 'utf8')) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  return h;
}

/** The canonical mulberry32 generator, first draw. */
function referenceMulberry(seed: number): number {
  let a = seed;
  const next = (): number => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return next();
}

describe('06.5 random() determinism', () => {
  it('06.5 FNV-1a 32-bit matches the published test vectors', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });

  it('06.5 FNV-1a hashes UTF-8 bytes', () => {
    for (const text of ['é', '€', '😀', 'root/scr_shell@0/n_host|opacity|0|0', 'a\uD800b']) {
      expect(fnv1a32(text), text).toBe(referenceFnv(text));
    }
  });

  it('06.5 mulberry32 gives the canonical first draw in [0, 1)', () => {
    for (const seed of [0, 1, 42, 0x7fffffff, 0xffffffff, 123456789]) {
      const v = mulberry32(seed);
      expect(v).toBe(referenceMulberry(seed));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('06.5 randomDraw seeds from seed|path|site|callIndex|evaluationCount', () => {
    const v = randomDraw(7, 'root/scr_a@0/n_b', 'opacity', 0, 3);
    expect(v).toBe(mulberry32(fnv1a32('7|root/scr_a@0/n_b|opacity|0|3')));
    expect(randomDraw('7', 'root/scr_a@0/n_b', 'opacity', 0, 3)).toBe(v);
    expect(randomDraw(7, 'root/scr_a@0/n_b', 'opacity', 1, 3)).not.toBe(v);
    expect(randomDraw(7, 'root/scr_a@0/n_b', 'opacity', 0, 4)).not.toBe(v);
  });
});
