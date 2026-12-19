/** Repeatable randomness for generated pictures (11 § 11.12): the same seed, the same picture. */

/** Numbers from 0 up to 1 (mulberry32). */
export function randomFrom(seed: number): () => number {
  let a = Math.imul(Math.round(seed) + 1, 0x9e3779b9) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth noise over the plane, about -1 to 1, with detail in `octaves` steps. */
export function noiseFrom(seed: number, octaves = 1): (x: number, y: number) => number {
  const random = randomFrom(seed ^ 0x51ab);
  const values = Float32Array.from({ length: 65536 }, () => random() * 2 - 1);
  const at = (x: number, y: number): number => values[(y & 255) * 256 + (x & 255)]!;
  const one = (x: number, y: number): number => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const u = x - x0;
    const v = y - y0;
    const s = u * u * (3 - 2 * u);
    const t = v * v * (3 - 2 * v);
    const top = at(x0, y0) * (1 - s) + at(x0 + 1, y0) * s;
    const bottom = at(x0, y0 + 1) * (1 - s) + at(x0 + 1, y0 + 1) * s;
    return top * (1 - t) + bottom * t;
  };
  return (x, y) => {
    let sum = 0;
    let total = 0;
    let k = 1;
    for (let i = 0; i < octaves; i++) {
      sum += one(x * k + i * 17.3, y * k + i * 9.1) / k;
      total += 1 / k;
      k *= 2;
    }
    return sum / total;
  };
}
