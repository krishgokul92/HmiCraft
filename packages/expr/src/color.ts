/**
 * Colors (06 § 6.5, 02 § 2.2): `#RRGGBBAA` strings, mixed and lightened in OKLab
 * (B. Ottosson's matrices). Alpha is linear. Results are rounded to 8 bits per channel, half away
 * from zero, and written as uppercase `#RRGGBBAA`.
 */

/** Channels 0–255 (integers). */
export interface Rgba {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a: number;
}

function hex(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

function byteAt(s: string, i: number): number {
  const hi = hex(s.charCodeAt(i));
  const lo = hex(s.charCodeAt(i + 1));
  return hi < 0 || lo < 0 ? -1 : hi * 16 + lo;
}

/** Parses `#RGB`, `#RRGGBB` or `#RRGGBBAA` (case-insensitive). Null if malformed. */
export function parseColor(text: string): Rgba | null {
  if (text.charCodeAt(0) !== 35) return null;
  if (text.length === 4) {
    const r = hex(text.charCodeAt(1));
    const g = hex(text.charCodeAt(2));
    const b = hex(text.charCodeAt(3));
    if (r < 0 || g < 0 || b < 0) return null;
    return { r: r * 17, g: g * 17, b: b * 17, a: 255 };
  }
  if (text.length !== 7 && text.length !== 9) return null;
  const r = byteAt(text, 1);
  const g = byteAt(text, 3);
  const b = byteAt(text, 5);
  const a = text.length === 9 ? byteAt(text, 7) : 255;
  if (r < 0 || g < 0 || b < 0 || a < 0) return null;
  return { r, g, b, a };
}

const HEX = '0123456789ABCDEF';

function byteHex(v: number): string {
  return (HEX[v >> 4] ?? '0') + (HEX[v & 15] ?? '0');
}

/** Rounds to an integer 0–255, half away from zero (the input is never negative after clamping). */
export function toByte(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/** `#RRGGBBAA`, uppercase. Channels are clamped and rounded to 0–255. */
export function formatColor(c: Rgba): string {
  return `#${byteHex(toByte(c.r))}${byteHex(toByte(c.g))}${byteHex(toByte(c.b))}${byteHex(toByte(c.a))}`;
}

/** Normalizes any accepted color string to `#RRGGBBAA`; null if malformed. */
export function normalizeColor(text: string): string | null {
  const c = parseColor(text);
  return c === null ? null : formatColor(c);
}

interface Lab {
  L: number;
  a: number;
  b: number;
}

function toLinear(byte: number): number {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function fromLinear(c: number): number {
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return v * 255;
}

/** sRGB (8-bit) to OKLab. */
export function rgbToOklab(c: Rgba): Lab {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab to sRGB channels (0–255, unrounded, clamped into gamut by the caller). */
export function oklabToRgb(lab: Lab, alpha: number): Rgba {
  const l = cube(lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b);
  const m = cube(lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b);
  const s = cube(lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b);
  return {
    r: fromLinear(clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
    g: fromLinear(clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
    b: fromLinear(clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)),
    a: alpha,
  };
}

function cube(v: number): number {
  return v * v * v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `mix(c1, c2, t)`: OKLab interpolation, alpha linear, `t` clamped to [0, 1]. */
export function mixColors(c1: Rgba, c2: Rgba, t: number): string {
  const k = clamp01(t);
  if (k === 0) return formatColor(c1);
  if (k === 1) return formatColor(c2);
  const p = rgbToOklab(c1);
  const q = rgbToOklab(c2);
  const lab = { L: p.L + (q.L - p.L) * k, a: p.a + (q.a - p.a) * k, b: p.b + (q.b - p.b) * k };
  return formatColor(oklabToRgb(lab, c1.a + (c2.a - c1.a) * k));
}

/** `lighten`/`darken`: adds `delta` to OKLab lightness (clamped to [0, 1]). */
export function shiftLightness(c: Rgba, delta: number): string {
  if (delta === 0) return formatColor(c);
  const lab = rgbToOklab(c);
  lab.L = clamp01(lab.L + delta);
  return formatColor(oklabToRgb(lab, c.a));
}

/** `withAlpha(c, a)`: `a` in 0–1, clamped. */
export function withAlpha(c: Rgba, alpha: number): string {
  return formatColor({ r: c.r, g: c.g, b: c.b, a: clamp01(alpha) * 255 });
}
