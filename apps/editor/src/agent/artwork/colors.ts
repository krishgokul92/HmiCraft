/** Colors of generated pictures, channels 0–255. */
export type Rgb = readonly [number, number, number];

/** `#RRGGBB` or `#RRGGBBAA` (the opacity is ignored). */
export function colorAt(hex: string): Rgb {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
