/**
 * The sine, cosine and power functions of the native engine (`native/core/src/math.cpp`) once
 * more in TypeScript. JavaScript engines calculate these three with functions of their own,
 * whose last digit sometimes is another one. With `withPortableMath`, the TypeScript engine
 * uses the functions below instead, so that everything around them can be compared bit by bit.
 *
 * From fdlibm, with the changes that `math.cpp` describes:
 *
 * ====================================================
 * Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 */

const view = new DataView(new ArrayBuffer(8));

function highWord(x: number): number {
  view.setFloat64(0, x);
  return view.getInt32(0);
}

function lowWord(x: number): number {
  view.setFloat64(0, x);
  return view.getUint32(4);
}

function fromWords(high: number, low: number): number {
  view.setInt32(0, high);
  view.setUint32(4, low);
  return view.getFloat64(0);
}

const withoutLowWord = (x: number): number => fromWords(highWord(x), 0);

// ------------------------------------------------------------------ sine and cosine

/** Sine of x + tail for |x| up to about π/4. */
function sinKernel(x: number, tail: number): number {
  const z = x * x;
  const w = z * z;
  const r =
    8.33333333332248946124e-3 +
    z * (-1.98412698298579493134e-4 + z * 2.75573137070700676789e-6) +
    z * w * (-2.50507602534068634195e-8 + z * 1.58969099521155010221e-10);
  const v = z * x;
  const s1 = -1.66666666666666324348e-1;
  if (tail === 0) return x + v * (s1 + z * r);
  return x - (z * (0.5 * tail - v * r) - tail - v * s1);
}

/** Cosine of x + tail for |x| up to about π/4. */
function cosKernel(x: number, tail: number): number {
  const z = x * x;
  const w2 = z * z;
  const low = -1.38888888888741095749e-3 + z * 2.48015872894767294178e-5;
  const high = 2.0875723212981748279e-9 + z * -1.13596475577881948265e-11;
  const r =
    z * (4.16666666666666019037e-2 + z * low) + w2 * w2 * (-2.75573143513906633035e-7 + z * high);
  const half = 0.5 * z;
  const w = 1 - half;
  return w + (1 - w - half + (z * r - x * tail));
}

/** The angles that `sin()`, `cos()` and `tan()` need: 0 to 90 degrees, in radians. */
function sinOrCos(x: number, cosine: boolean): number {
  if (!(x >= 0 && x < Math.PI / 2)) throw new Error(`No portable sine or cosine of ${x}`);
  if (x < 2 ** -27) return cosine ? 1 : x;
  if (x <= Math.PI / 4) return cosine ? cosKernel(x, 0) : sinKernel(x, 0);
  // The other function of x - π/2, which is split in two parts.
  const rest = 6.07710050650619224932e-11;
  const z = x - 1.57079632673412561417;
  const y = z - rest;
  return cosine ? -sinKernel(y, z - y - rest) : cosKernel(y, z - y - rest);
}

// ------------------------------------------------------------------ power

/** Multiplies by 2^n and rounds once. */
function scale(x: number, n: number): number {
  let result = x;
  let left = n;
  while (left < -1000) {
    // Keeps all digits until the last step, so that only that one rounds.
    result *= 2 ** (-1022 + 53);
    left += 1022 - 53;
  }
  return result * 2 ** left;
}

function pow(x: number, y: number): number {
  if (y === 0) return 1;
  if (Number.isNaN(x) || Number.isNaN(y)) return NaN;
  const hx = highWord(x);
  const lx = lowWord(x);
  const hy = highWord(y);
  const ly = lowWord(y);
  let ix = hx & 0x7fffffff;
  const iy = hy & 0x7fffffff;
  // For x < 0: 0 = y is not an integer, 1 = odd, 2 = even.
  const integer = Number.isInteger(y) ? (Math.abs(y % 2) === 1 ? 1 : 2) : 0;
  if (ly === 0) {
    if (iy === 0x7ff00000) {
      if (ix === 0x3ff00000 && lx === 0) return NaN;
      return ix >= 0x3ff00000 === hy >= 0 ? Infinity : 0;
    }
    if (iy === 0x3ff00000) return hy < 0 ? 1 / x : x;
    if (hy === 0x40000000) return x * x;
    if (hy === 0x3fe00000 && hx >= 0) return Math.sqrt(x);
  }
  let ax = Math.abs(x);
  if (lx === 0 && (ix === 0x7ff00000 || ix === 0 || ix === 0x3ff00000)) {
    const z = hy < 0 ? 1 / ax : ax;
    if (hx >= 0) return z;
    if (ix === 0x3ff00000 && integer === 0) return NaN;
    return integer === 1 ? -z : z;
  }
  if (hx < 0 && integer === 0) return NaN;
  const sign = hx < 0 && integer === 1 ? -1 : 1;

  let t1: number;
  let t2: number;
  if (iy > 0x41e00000) {
    if (iy > 0x43f00000) {
      if (ix <= 0x3fefffff) return hy < 0 ? Infinity : 0;
      return hy > 0 ? Infinity : 0;
    }
    if (ix < 0x3fefffff) return hy < 0 ? sign * Infinity : sign * 0;
    if (ix > 0x3ff00000) return hy > 0 ? sign * Infinity : sign * 0;
    const t = ax - 1;
    const w = t * t * (0.5 - t * (1 / 3 - t * 0.25));
    const u = 1.44269502162933349609 * t;
    const v = t * 1.92596299112661746887e-8 - w * 1.442695040888963387;
    t1 = withoutLowWord(u + v);
    t2 = v - (t1 - u);
  } else {
    let n = 0;
    if (ix < 0x00100000) {
      ax *= 2 ** 53;
      n -= 53;
      ix = highWord(ax);
    }
    n += (ix >> 20) - 0x3ff;
    const j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    let k = 0;
    if (j > 0x3988e) {
      if (j < 0xbb67a) k = 1;
      else {
        n += 1;
        ix -= 0x00100000;
      }
    }
    ax = fromWords(ix, lowWord(ax));
    const base = k === 0 ? 1 : 1.5;
    const logHigh = k === 0 ? 0 : 5.84962487220764160156e-1;
    const logLow = k === 0 ? 0 : 1.35003920212974897128e-8;
    let u = ax - base;
    let v = 1 / (ax + base);
    const ss = u * v;
    const sHigh = withoutLowWord(ss);
    let tHigh = fromWords(((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18), 0);
    let tLow = ax - (tHigh - base);
    const sLow = v * (u - sHigh * tHigh - sHigh * tLow);
    let s2 = ss * ss;
    let r =
      s2 *
      s2 *
      (5.99999999999994648725e-1 +
        s2 *
          (4.28571428578550184252e-1 +
            s2 *
              (3.33333329818377432918e-1 +
                s2 *
                  (2.72728123808534006489e-1 +
                    s2 * (2.30660745775561754067e-1 + s2 * 2.06975017800338417784e-1)))));
    r += sLow * (sHigh + ss);
    s2 = sHigh * sHigh;
    tHigh = withoutLowWord(3 + s2 + r);
    tLow = r - (tHigh - 3 - s2);
    u = sHigh * tHigh;
    v = sLow * tHigh + tLow * ss;
    const pHigh = withoutLowWord(u + v);
    const pLow = v - (pHigh - u);
    const zHigh = 9.61796700954437255859e-1 * pHigh;
    const zLow = -7.02846165095275826516e-9 * pHigh + pLow * 9.61796693925975554329e-1 + logLow;
    t1 = withoutLowWord(zHigh + zLow + logHigh + n);
    t2 = zLow - (t1 - n - logHigh - zHigh);
  }

  const y1 = withoutLowWord(y);
  const pLow = (y - y1) * t1 + y * t2;
  let pHigh = y1 * t1;
  let z = pLow + pHigh;
  const j = highWord(z);
  const low = lowWord(z);
  if (j >= 0x40900000) {
    if (j !== 0x40900000 || low !== 0) return sign * Infinity;
    if (pLow + 8.008566259537294e-17 > z - pHigh) return sign * Infinity;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {
    if (j >>> 0 !== 0xc090cc00 || low !== 0) return sign * 0;
    if (pLow <= z - pHigh) return sign * 0;
  }
  const i = j & 0x7fffffff;
  let k = (i >> 20) - 0x3ff;
  let n = 0;
  if (i > 0x3fe00000) {
    n = (j + (0x00100000 >> (k + 1))) | 0;
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    const t = fromWords(n & ~(0x000fffff >> k), 0);
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    pHigh -= t;
  }
  let t = withoutLowWord(pLow + pHigh);
  const u = t * 6.93147182464599609375e-1;
  const v = (pLow - (t - pHigh)) * 6.93147180559945286227e-1 + t * -1.90465429995776804525e-9;
  z = u + v;
  const w = v - (z - u);
  t = z * z;
  const c =
    z -
    t *
      (1.66666666666666019037e-1 +
        t *
          (-2.77777777770155933842e-3 +
            t *
              (6.61375632143793436117e-5 +
                t * (-1.6533902205465251539e-6 + t * 4.13813679705723846039e-8))));
  const r = (z * c) / (c - 2) - (w + z * w);
  z = 1 - (r - z);
  const high = highWord(z) + n * 0x100000;
  z = high >> 20 <= 0 ? scale(z, n) : fromWords(high, lowWord(z));
  return sign * z;
}

// ------------------------------------------------------------------ using them

/** The functions of the JavaScript engine. */
export const ENGINE_MATH = { sin: Math.sin, cos: Math.cos, pow: Math.pow } as const;

/** How often the functions were called with `withPortableMath`, and gave another last digit. */
export const portableCalls = { all: 0, different: 0 };

function counted(portable: number, engine: number): number {
  portableCalls.all++;
  if (!Object.is(portable, engine)) portableCalls.different++;
  return portable;
}

/** Runs `f` with the portable functions in `Math`. */
export function withPortableMath<T>(f: () => T): T {
  Math.sin = (x) => counted(sinOrCos(x, false), ENGINE_MATH.sin(x));
  Math.cos = (x) => counted(sinOrCos(x, true), ENGINE_MATH.cos(x));
  Math.pow = (x, y) => counted(pow(x, y), ENGINE_MATH.pow(x, y));
  try {
    return f();
  } finally {
    Object.assign(Math, ENGINE_MATH);
  }
}
