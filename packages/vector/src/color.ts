/**
 * Color parsing (02 § 2.2). Authored colors are `#RRGGBBAA`; `#RRGGBB` is accepted on input.
 * Pure: no DOM, no Pixi.
 */

/** A parsed color: `rgb` as a 24-bit integer (`0xRRGGBB`), `alpha` in 0–1. */
export interface Rgba {
  readonly rgb: number;
  readonly alpha: number;
}

const HEX_COLOR = /^#([0-9a-fA-F]{6})([0-9a-fA-F]{2})?$/;

/** Fully transparent black, used where a color is required but none is valid. */
export const TRANSPARENT: Rgba = { rgb: 0, alpha: 0 };

/**
 * Parses `#RRGGBB` or `#RRGGBBAA` (case-insensitive). Anything else (including unresolved token
 * or binding objects) returns null.
 */
export function parseColor(value: unknown): Rgba | null {
  if (typeof value !== 'string') return null;
  const m = HEX_COLOR.exec(value.trim());
  if (!m || m[1] === undefined) return null;
  const rgb = parseInt(m[1], 16);
  const alpha = m[2] === undefined ? 1 : parseInt(m[2], 16) / 255;
  return { rgb, alpha };
}

/** Splits a color into 0–255 channels and a 0–1 alpha. */
export function rgbaChannels(c: Rgba): { r: number; g: number; b: number; a: number } {
  return { r: (c.rgb >> 16) & 0xff, g: (c.rgb >> 8) & 0xff, b: c.rgb & 0xff, a: c.alpha };
}

/** CSS `rgba()` string, for canvas 2D drawing. */
export function colorToCss(c: Rgba): string {
  const { r, g, b, a } = rgbaChannels(c);
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(4))})`;
}

/** `#RRGGBBAA` uppercase, the editor's canonical form. */
export function colorToHex8(c: Rgba): string {
  const a = Math.round(Math.min(1, Math.max(0, c.alpha)) * 255);
  return `#${c.rgb.toString(16).padStart(6, '0')}${a.toString(16).padStart(2, '0')}`.toUpperCase();
}
