/**
 * Exact decimal rounding for `round`, `fixed` and `formatNumber` (06 § 6.5). Works on the
 * shortest round-trip digits of the number (which ECMAScript specifies exactly), so
 * `fixed(1.005, 2)` is `"1.01"` as written, not `"1.00"` as `toFixed` gives. Rounds half away
 * from zero. Identical on every engine.
 */

/** |x| = 0.d₁d₂d₃… × 10^point, with no leading or trailing zeros in `digits` (zero: `""`). */
export interface Decimal {
  readonly digits: string;
  readonly point: number;
}

const ZERO: Decimal = { digits: '', point: 0 };

/** Decimal digits of |x|. `x` must be finite. */
export function decimalOf(x: number): Decimal {
  if (x === 0) return ZERO;
  const s = String(Math.abs(x));
  let mantissa = s;
  let exponent = 0;
  const e = s.indexOf('e');
  if (e >= 0) {
    mantissa = s.slice(0, e);
    exponent = Number(s.slice(e + 1));
  }
  const dot = mantissa.indexOf('.');
  const intPart = dot >= 0 ? mantissa.slice(0, dot) : mantissa;
  const digits = dot >= 0 ? intPart + mantissa.slice(dot + 1) : intPart;
  return normalize(digits, intPart.length + exponent);
}

function normalize(digits: string, point: number): Decimal {
  let lead = 0;
  while (lead < digits.length && digits.charCodeAt(lead) === 48) lead++;
  let end = digits.length;
  while (end > lead && digits.charCodeAt(end - 1) === 48) end--;
  if (lead === end) return ZERO;
  return { digits: digits.slice(lead, end), point: point - lead };
}

/** Rounds to `places` decimals (negative: tens, hundreds…), half away from zero. */
export function roundDecimal(dec: Decimal, places: number): Decimal {
  const keep = dec.point + places;
  if (keep >= dec.digits.length) return dec;
  if (keep < 0) return ZERO;
  const roundUp = dec.digits.charCodeAt(keep) >= 53;
  if (!roundUp) return normalize(dec.digits.slice(0, keep), dec.point);
  const chars = dec.digits.slice(0, keep).split('');
  let i = chars.length - 1;
  while (i >= 0 && chars[i] === '9') {
    chars[i] = '0';
    i--;
  }
  let point = dec.point;
  if (i < 0) {
    chars.unshift('1');
    point += 1;
  } else {
    chars[i] = String.fromCharCode((chars[i] ?? '0').charCodeAt(0) + 1);
  }
  return normalize(chars.join(''), point);
}

/** Integer part and exactly `places` fraction digits (places ≥ 0) of a decimal. */
export function splitDecimal(dec: Decimal, places: number): { int: string; frac: string } {
  const { digits, point } = dec;
  let int: string;
  if (point <= 0) int = '0';
  else if (digits.length >= point) int = digits.slice(0, point);
  else int = digits + '0'.repeat(point - digits.length);
  let frac = '';
  if (places > 0) {
    const fracDigits = point >= 0 ? digits.slice(point) : '0'.repeat(-point) + digits;
    frac =
      fracDigits.length >= places
        ? fracDigits.slice(0, places)
        : fracDigits + '0'.repeat(places - fracDigits.length);
  }
  return { int, frac };
}

/** `round(x, places)`: half away from zero, by the decimal digits. Never returns `-0`. */
export function roundNumber(x: number, places: number): number {
  if (!Number.isFinite(x)) return x;
  if (places === 0) {
    const r = Math.round(Math.abs(x));
    return x < 0 && r !== 0 ? -r : r;
  }
  const dec = roundDecimal(decimalOf(x), places);
  if (dec.digits === '') return 0;
  const { int, frac } = splitDecimal(dec, Math.max(places, 0));
  const text = frac === '' ? int : `${int}.${frac}`;
  const value = Number(text);
  return x < 0 ? -value : value;
}

/**
 * Integer and fraction digits of `x` rounded to `places` decimals (places ≥ 0), and whether a
 * minus sign is needed (never for a result that rounds to zero).
 */
export function fixedParts(
  x: number,
  places: number,
): { negative: boolean; int: string; frac: string } {
  const dec = roundDecimal(decimalOf(x), places);
  const { int, frac } = splitDecimal(dec, places);
  return { negative: x < 0 && dec.digits !== '', int, frac };
}

/** Inserts `separator` every three digits from the right, when there are ≥ `minDigits` digits. */
export function groupDigits(int: string, separator: string, minDigits: number): string {
  if (int.length < minDigits || int.length <= 3) return int;
  const first = int.length % 3 || 3;
  let out = int.slice(0, first);
  for (let i = first; i < int.length; i += 3) out += separator + int.slice(i, i + 3);
  return out;
}
