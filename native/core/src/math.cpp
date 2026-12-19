/*
 * The functions from `reduce` to `cbrt` come from fdlibm and its FreeBSD versions (msun):
 *
 * ====================================================
 * Copyright (C) 1993 by Sun Microsystems, Inc. All rights reserved.
 *
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 *
 * ====================================================
 * Copyright (C) 2004 by Sun Microsystems, Inc. All rights reserved.
 *
 * Permission to use, copy, modify, and distribute this
 * software is freely granted, provided that this notice
 * is preserved.
 * ====================================================
 *
 * The argument reduction and cbrt were optimized by Bruce D. Evans.
 *
 * Changes: C++, one file, no floating-point exceptions, the special cases of JavaScript in pow.
 * The order of the operations is part of the result: do not simplify it.
 */
#include "artz/math.h"

#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>

namespace artz {
namespace math {
namespace {

constexpr double kNaN = std::numeric_limits<double>::quiet_NaN();
constexpr double kInfinity = std::numeric_limits<double>::infinity();
constexpr double kPi = 3.14159265358979311600e+00;
constexpr double kHalfPi = 1.57079632679489655800e+00;
constexpr double kQuarterPi = 7.85398163397448278999e-01;

uint64_t bitsOf(double x) {
  uint64_t bits;
  std::memcpy(&bits, &x, sizeof bits);
  return bits;
}

double fromBits(uint64_t bits) {
  double x;
  std::memcpy(&x, &bits, sizeof x);
  return x;
}

/** Sign, exponent and the first 20 bits of the fraction. */
int32_t highWord(double x) { return static_cast<int32_t>(bitsOf(x) >> 32); }
uint32_t lowWord(double x) { return static_cast<uint32_t>(bitsOf(x)); }

double fromWords(int32_t high, uint32_t low) {
  return fromBits((static_cast<uint64_t>(static_cast<uint32_t>(high)) << 32) | low);
}

double withHighWord(double x, int32_t high) { return fromWords(high, lowWord(x)); }
double withoutLowWord(double x) { return fromBits(bitsOf(x) & 0xffffffff00000000ull); }

/** 2^n for a normal result. */
double powerOfTwo(int n) { return fromBits(static_cast<uint64_t>(1023 + n) << 52); }

/** x × 2^n, rounded once. */
double scale(double x, int n) {
  if (n > 1023) {
    x *= powerOfTwo(1023);
    n -= 1023;
    if (n > 1023) {
      x *= powerOfTwo(1023);
      n -= 1023;
      if (n > 1023) n = 1023;
    }
  } else if (n < -1022) {
    // Keeps 53 bits until the last step, so that only that one rounds.
    x *= powerOfTwo(-1022 + 53);
    n += 1022 - 53;
    if (n < -1022) {
      x *= powerOfTwo(-1022 + 53);
      n += 1022 - 53;
      if (n < -1022) n = -1022;
    }
  }
  return x * powerOfTwo(n);
}

// ------------------------------------------------------------------ sine and cosine

/** The bits of 2/π after the point, 24 in each number. */
constexpr int32_t kTwoOverPi[] = {
    0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62, 0x95993C, 0x439041, 0xFE5163,
    0xABDEBB, 0xC561B7, 0x246E3A, 0x424DD2, 0xE00649, 0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129,
    0xA73EE8, 0x8235F5, 0x2EBB44, 0x84E99C, 0x7026B4, 0x5F7E41, 0x3991D6, 0x398353, 0x39F49C,
    0x845F8B, 0xBDF928, 0x3B1FF8, 0x97FFDE, 0x05980F, 0xEF2F11, 0x8B5A0A, 0x6D1F6D, 0x367ECF,
    0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5, 0xF17B3D, 0x0739F7, 0x8A5292,
    0xEA6BFB, 0x5FB11F, 0x8D5D08, 0x560330, 0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3,
    0x91615E, 0xE61B08, 0x659985, 0x5F14A0, 0x68408D, 0xFFD880, 0x4D7327, 0x310606, 0x1556CA,
    0x73A8C9, 0x60E27B, 0xC08C6B};

/** π/2 in pieces of 24 bits. */
constexpr double kHalfPiPieces[] = {
    1.57079625129699707031e+00, 7.54978941586159635335e-08, 5.39030252995776476554e-15,
    3.28200341580791294123e-22, 1.27065575308067607349e-29, 1.22933308981111328932e-36,
    2.73370053816464559624e-44, 2.16741683877804819444e-51};

/**
 * Large angles: finds y = x - n·π/2 with |y| < π/4 as the sum y[0] + y[1] and returns the last
 * three bits of n. `x` holds `nx` pieces of 24 bits, of which the first counts 2^e0.
 */
int reduceLarge(const double* x, double* y, int e0, int nx) {
  constexpr int jk = 4;
  const int jx = nx - 1;
  int jv = (e0 - 3) / 24;
  if (jv < 0) jv = 0;
  int q0 = e0 - 24 * (jv + 1);

  double f[20];
  double q[20];
  double fq[20];
  int32_t iq[20];
  for (int i = 0, j = jv - jx; i <= jx + jk; i++, j++) {
    f[i] = j < 0 ? 0.0 : static_cast<double>(kTwoOverPi[j]);
  }
  const auto multiply = [&](int i) {
    double sum = 0.0;
    for (int j = 0; j <= jx; j++) sum += x[j] * f[jx + i - j];
    q[i] = sum;
  };
  for (int i = 0; i <= jk; i++) multiply(i);

  int jz = jk;
  int n;
  int ih;
  double z;
  for (;;) {
    // q[] in pieces of 24 bits, the last first.
    z = q[jz];
    for (int i = 0, j = jz; j > 0; i++, j--) {
      const double carry = static_cast<double>(static_cast<int32_t>(0x1p-24 * z));
      iq[i] = static_cast<int32_t>(z - 0x1p24 * carry);
      z = q[j - 1] + carry;
    }
    z = scale(z, q0);
    z -= 8.0 * std::floor(z * 0.125);
    n = static_cast<int32_t>(z);
    z -= static_cast<double>(n);
    ih = 0;
    if (q0 > 0) {
      const int32_t i = iq[jz - 1] >> (24 - q0);
      n += i;
      iq[jz - 1] -= i << (24 - q0);
      ih = iq[jz - 1] >> (23 - q0);
    } else if (q0 == 0) {
      ih = iq[jz - 1] >> 23;
    } else if (z >= 0.5) {
      ih = 2;
    }
    if (ih > 0) {  // More than half: take 1 - q.
      n += 1;
      bool carry = false;
      for (int i = 0; i < jz; i++) {
        const int32_t j = iq[i];
        if (carry) {
          iq[i] = 0xffffff - j;
        } else if (j != 0) {
          carry = true;
          iq[i] = 0x1000000 - j;
        }
      }
      if (q0 == 1) iq[jz - 1] &= 0x7fffff;
      if (q0 == 2) iq[jz - 1] &= 0x3fffff;
      if (ih == 2) {
        z = 1.0 - z;
        if (carry) z -= scale(1.0, q0);
      }
    }
    if (z != 0.0) break;
    int32_t any = 0;
    for (int i = jz - 1; i >= jk; i--) any |= iq[i];
    if (any != 0) break;
    // Everything so far cancelled: more digits of 2/π are needed.
    int k = 1;
    while (iq[jk - k] == 0) k++;
    for (int i = jz + 1; i <= jz + k; i++) {
      f[jx + i] = static_cast<double>(kTwoOverPi[jv + i]);
      multiply(i);
    }
    jz += k;
  }

  if (z == 0.0) {
    jz -= 1;
    q0 -= 24;
    while (iq[jz] == 0) {
      jz--;
      q0 -= 24;
    }
  } else {
    z = scale(z, -q0);
    if (z >= 0x1p24) {
      const double carry = static_cast<double>(static_cast<int32_t>(0x1p-24 * z));
      iq[jz] = static_cast<int32_t>(z - 0x1p24 * carry);
      jz += 1;
      q0 += 24;
      iq[jz] = static_cast<int32_t>(carry);
    } else {
      iq[jz] = static_cast<int32_t>(z);
    }
  }

  double unit = scale(1.0, q0);
  for (int i = jz; i >= 0; i--) {
    q[i] = unit * static_cast<double>(iq[i]);
    unit *= 0x1p-24;
  }
  for (int i = jz; i >= 0; i--) {
    double sum = 0.0;
    for (int k = 0; k <= jk && k <= jz - i; k++) sum += kHalfPiPieces[k] * q[i + k];
    fq[jz - i] = sum;
  }
  double sum = 0.0;
  for (int i = jz; i >= 0; i--) sum += fq[i];
  y[0] = ih == 0 ? sum : -sum;
  sum = fq[0] - sum;
  for (int i = 1; i <= jz; i++) sum += fq[i];
  y[1] = ih == 0 ? sum : -sum;
  return n & 7;
}

/** Finds y = x - n·π/2 with |y| < ~π/4 as the sum y[0] + y[1] and returns n (or its last bits). */
int reduce(double x, double* y) {
  constexpr double kRound = 1.5 / std::numeric_limits<double>::epsilon();
  constexpr double kInverse = 6.36619772367581382433e-01;
  constexpr double kPart1 = 1.57079632673412561417e+00;
  constexpr double kRest1 = 6.07710050650619224932e-11;
  constexpr double kPart2 = 6.07710050630396597660e-11;
  constexpr double kRest2 = 2.02226624879595063154e-21;
  constexpr double kPart3 = 2.02226624871116645580e-21;
  constexpr double kRest3 = 8.47842766036889956997e-32;

  const int32_t ix = highWord(x) & 0x7fffffff;
  if (ix < 0x413921fb) {  // |x| < 2^20·π/2
    const double fn = x * kInverse + kRound - kRound;
    const int n = static_cast<int32_t>(fn);
    double r = x - fn * kPart1;
    double w = fn * kRest1;
    y[0] = r - w;
    const int ex = ix >> 20;
    const auto lostBits = [&] { return ex - ((highWord(y[0]) >> 20) & 0x7ff); };
    if (lostBits() > 16) {
      double t = r;
      w = fn * kPart2;
      r = t - w;
      w = fn * kRest2 - ((t - r) - w);
      y[0] = r - w;
      if (lostBits() > 49) {
        t = r;
        w = fn * kPart3;
        r = t - w;
        w = fn * kRest3 - ((t - r) - w);
        y[0] = r - w;
      }
    }
    y[1] = (r - y[0]) - w;
    return n;
  }
  double pieces[3];
  double z = fromBits((bitsOf(x) & (~uint64_t{0} >> 12)) | (uint64_t{0x3ff + 23} << 52));
  for (int i = 0; i < 2; i++) {
    pieces[i] = static_cast<double>(static_cast<int32_t>(z));
    z = (z - pieces[i]) * 0x1p24;
  }
  pieces[2] = z;
  int count = 3;
  while (pieces[count - 1] == 0.0) count--;
  const int n = reduceLarge(pieces, y, (ix >> 20) - (0x3ff + 23), count);
  if (x >= 0) return n;
  y[0] = -y[0];
  y[1] = -y[1];
  return -n;
}

/** Sine of x + tail for |x| < ~π/4. */
double sinKernel(double x, double tail) {
  constexpr double S1 = -1.66666666666666324348e-01;
  constexpr double S2 = 8.33333333332248946124e-03;
  constexpr double S3 = -1.98412698298579493134e-04;
  constexpr double S4 = 2.75573137070700676789e-06;
  constexpr double S5 = -2.50507602534068634195e-08;
  constexpr double S6 = 1.58969099521155010221e-10;
  const double z = x * x;
  const double w = z * z;
  const double r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6);
  const double v = z * x;
  if (tail == 0) return x + v * (S1 + z * r);
  return x - ((z * (0.5 * tail - v * r) - tail) - v * S1);
}

/** Cosine of x + tail for |x| < ~π/4. */
double cosKernel(double x, double tail) {
  constexpr double C1 = 4.16666666666666019037e-02;
  constexpr double C2 = -1.38888888888741095749e-03;
  constexpr double C3 = 2.48015872894767294178e-05;
  constexpr double C4 = -2.75573143513906633035e-07;
  constexpr double C5 = 2.08757232129817482790e-09;
  constexpr double C6 = -1.13596475577881948265e-11;
  const double z = x * x;
  double w = z * z;
  const double r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6));
  const double half = 0.5 * z;
  w = 1.0 - half;
  return w + (((1.0 - w) - half) + (z * r - x * tail));
}

/** Sine (quarter = 0) or cosine (quarter = 1) of radians. */
double sinQuarter(double x, int quarter) {
  if (!std::isfinite(x)) return kNaN;
  if (std::fabs(x) <= kQuarterPi) {
    if (std::fabs(x) < 0x1p-27) return quarter == 0 ? x : 1.0;
    return quarter == 0 ? sinKernel(x, 0) : cosKernel(x, 0);
  }
  double y[2];
  const int n = reduce(x, y) + quarter;
  const double value = (n & 1) == 0 ? sinKernel(y[0], y[1]) : cosKernel(y[0], y[1]);
  return (n & 2) == 0 ? value : -value;
}

/** Sine or cosine of degrees. The angle is reduced exactly to [0°, 90°). */
double sinDegreesQuarter(double degrees, int quarter) {
  constexpr double kRadians = kPi / 180;
  constexpr double kSqrtHalf = 0.70710678118654752440;
  if (!std::isfinite(degrees)) return kNaN;
  double rest = std::fmod(degrees, 360.0);
  if (rest < 0) rest += 360;
  if (rest >= 360) rest -= 360;
  const int turn = rest < 90 ? 0 : rest < 180 ? 1 : rest < 270 ? 2 : 3;
  const double x = rest - 90 * turn;
  const int n = turn + quarter;
  double value;
  if (x == 45) value = kSqrtHalf;
  else if ((n & 1) == 0) value = x == 0 ? 0 : x == 30 ? 0.5 : sin(x * kRadians);
  else value = x == 0 ? 1 : x == 60 ? 0.5 : cos(x * kRadians);
  // Adding zero turns -0 into 0.
  return ((n & 2) == 0 ? value : -value) + 0.0;
}

}  // namespace

double sin(double radians) { return sinQuarter(radians, 0); }
double cos(double radians) { return sinQuarter(radians, 1); }
double sinDegrees(double degrees) { return sinDegreesQuarter(degrees, 0); }
double cosDegrees(double degrees) { return sinDegreesQuarter(degrees, 1); }

// ------------------------------------------------------------------ tangent

namespace {

/** Tangent of x + tail for |x| < ~π/4; `odd` gives -1/tan (fdlibm `__kernel_tan`). */
double tanKernel(double x, double tail, bool odd) {
  static constexpr double T[] = {
      3.33333333333334091986e-01,  1.33333333333201242699e-01,  5.39682539762260521377e-02,
      2.18694882948595424599e-02,  8.86323982359930005737e-03,  3.59207910759131235356e-03,
      1.45620945432529025516e-03,  5.88041240820264096874e-04,  2.46463134818469906812e-04,
      7.81794442939557092300e-05,  7.14072491382608190305e-05,  -1.85586374855275456654e-05,
      2.59073051863633712884e-05};
  constexpr double kPio4 = 7.85398163397448278999e-01;
  constexpr double kPio4Lo = 3.06161699786838301793e-17;
  const int iy = odd ? -1 : 1;
  const int32_t hx = highWord(x);
  const int32_t ix = hx & 0x7fffffff;
  double y = tail;
  if (ix < 0x3e300000 && static_cast<int>(x) == 0) {
    if (((static_cast<uint32_t>(ix) | lowWord(x)) | static_cast<uint32_t>(iy + 1)) == 0) {
      return 1.0 / std::fabs(x);
    }
    if (iy == 1) return x;
    const double w = x + y;
    const double z = withoutLowWord(w);
    const double v = y - (z - x);
    const double a = -1.0 / w;
    const double t = withoutLowWord(a);
    const double s = 1.0 + t * z;
    return t + a * (s + t * v);
  }
  const bool big = ix >= 0x3FE59428;
  if (big) {
    if (hx < 0) {
      x = -x;
      y = -y;
    }
    const double z = kPio4 - x;
    const double w = kPio4Lo - y;
    x = z + w;
    y = 0.0;
  }
  const double z = x * x;
  double w = z * z;
  double r = T[1] + w * (T[3] + w * (T[5] + w * (T[7] + w * (T[9] + w * T[11]))));
  double v = z * (T[2] + w * (T[4] + w * (T[6] + w * (T[8] + w * (T[10] + w * T[12])))));
  const double s = z * x;
  r = y + z * (s * (r + v) + y);
  r += T[0] * s;
  w = x + r;
  if (big) {
    v = static_cast<double>(iy);
    return static_cast<double>(1 - ((hx >> 30) & 2)) * (v - 2.0 * (x - (w * w / (w + v) - r)));
  }
  if (iy == 1) return w;
  const double zz = withoutLowWord(w);
  v = r - (zz - x);
  const double a = -1.0 / w;
  const double t = withoutLowWord(a);
  const double ss = 1.0 + t * zz;
  return t + a * (ss + t * v);
}

}  // namespace

double tan(double radians) {
  const int32_t ix = highWord(radians) & 0x7fffffff;
  if (ix <= 0x3fe921fb) return tanKernel(radians, 0.0, false);
  if (ix >= 0x7ff00000) return kNaN;
  double y[2];
  const int n = reduce(radians, y);
  return tanKernel(y[0], y[1], (n & 1) != 0);
}

// ------------------------------------------------------------------ arc cosine

double acos(double x) {
  constexpr double kPi1 = 3.14159265358979311600e+00;
  constexpr double kPio2Hi = 1.57079632679489655800e+00;
  constexpr double kPio2Lo = 6.12323399573676603587e-17;
  constexpr double pS0 = 1.66666666666666657415e-01;
  constexpr double pS1 = -3.25565818622400915405e-01;
  constexpr double pS2 = 2.01212532134862925881e-01;
  constexpr double pS3 = -4.00555345006794114027e-02;
  constexpr double pS4 = 7.91534994289814532176e-04;
  constexpr double pS5 = 3.47933107596021167570e-05;
  constexpr double qS1 = -2.40339491173441421878e+00;
  constexpr double qS2 = 2.02094576023350569471e+00;
  constexpr double qS3 = -6.88283971605453293030e-01;
  constexpr double qS4 = 7.70381505559019352791e-02;
  const int32_t hx = highWord(x);
  const int32_t ix = hx & 0x7fffffff;
  if (ix >= 0x3ff00000) {
    if (((static_cast<uint32_t>(ix - 0x3ff00000)) | lowWord(x)) == 0) {
      return hx > 0 ? 0.0 : kPi1 + 2.0 * kPio2Lo;
    }
    return kNaN;
  }
  const auto pq = [&](double z) {
    const double p = z * (pS0 + z * (pS1 + z * (pS2 + z * (pS3 + z * (pS4 + z * pS5)))));
    const double q = 1.0 + z * (qS1 + z * (qS2 + z * (qS3 + z * qS4)));
    return p / q;
  };
  if (ix < 0x3fe00000) {
    if (ix <= 0x3c600000) return kPio2Hi + kPio2Lo;
    const double r = pq(x * x);
    return kPio2Hi - (x - (kPio2Lo - x * r));
  }
  if (hx < 0) {
    const double z = (1.0 + x) * 0.5;
    const double s = std::sqrt(z);
    const double w = pq(z) * s - kPio2Lo;
    return kPi1 - 2.0 * (s + w);
  }
  const double z = (1.0 - x) * 0.5;
  const double s = std::sqrt(z);
  const double df = withoutLowWord(s);
  const double c = (z - df * df) / (s + df);
  const double w = pq(z) * s + c;
  return 2.0 * (df + w);
}

// ------------------------------------------------------------------ arc tangent

double atan(double x) {
  // atan of 0.5, 1, 1.5 and infinity: the number and the part it is too small by.
  constexpr double kHigh[] = {4.63647609000806093515e-01, 7.85398163397448278999e-01,
                              9.82793723247329054082e-01, 1.57079632679489655800e+00};
  constexpr double kLow[] = {2.26987774529616870924e-17, 3.06161699786838301793e-17,
                             1.39033110312309984516e-17, 6.12323399573676603587e-17};
  constexpr double A[] = {3.33333333333329318027e-01,  -1.99999999998764832476e-01,
                          1.42857142725034663711e-01,  -1.11111104054623557880e-01,
                          9.09088713343650656196e-02,  -7.69187620504482999495e-02,
                          6.66107313738753120669e-02,  -5.83357013379057348645e-02,
                          4.97687799461593236017e-02,  -3.65315727442169155270e-02,
                          1.62858201153657823623e-02};
  if (std::isnan(x)) return x;
  const bool negative = highWord(x) < 0;
  const int32_t ix = highWord(x) & 0x7fffffff;
  if (ix >= 0x44100000) return negative ? -kHalfPi : kHalfPi;
  int id = -1;
  if (ix < 0x3fdc0000) {
    if (ix < 0x3e400000) return x;
  } else {
    x = std::fabs(x);
    if (ix < 0x3fe60000) {
      id = 0;
      x = (2.0 * x - 1.0) / (2.0 + x);
    } else if (ix < 0x3ff30000) {
      id = 1;
      x = (x - 1.0) / (x + 1.0);
    } else if (ix < 0x40038000) {
      id = 2;
      x = (x - 1.5) / (1.0 + 1.5 * x);
    } else {
      id = 3;
      x = -1.0 / x;
    }
  }
  const double z = x * x;
  const double w = z * z;
  const double s1 =
      z * (A[0] + w * (A[2] + w * (A[4] + w * (A[6] + w * (A[8] + w * A[10])))));
  const double s2 = w * (A[1] + w * (A[3] + w * (A[5] + w * (A[7] + w * A[9]))));
  if (id < 0) return x - x * (s1 + s2);
  const double value = kHigh[id] - ((x * (s1 + s2) - kLow[id]) - x);
  return negative ? -value : value;
}

double atan2(double y, double x) {
  constexpr double kPiLow = 1.2246467991473531772e-16;
  if (std::isnan(x) || std::isnan(y)) return kNaN;
  if (x == 1.0) return atan(y);
  const bool yNegative = highWord(y) < 0;
  const bool xNegative = highWord(x) < 0;
  const auto signedLikeY = [yNegative](double value) { return yNegative ? -value : value; };
  if (y == 0) return xNegative ? signedLikeY(kPi) : y;
  if (x == 0) return signedLikeY(kHalfPi);
  if (std::isinf(x)) {
    if (std::isinf(y)) return signedLikeY(xNegative ? 3.0 * kQuarterPi : kQuarterPi);
    return signedLikeY(xNegative ? kPi : 0.0);
  }
  if (std::isinf(y)) return signedLikeY(kHalfPi);
  const int k = ((highWord(y) & 0x7fffffff) - (highWord(x) & 0x7fffffff)) >> 20;
  // Beyond 2^±60 the quotient could overflow or underflow, and the result is known.
  if (k > 60) return signedLikeY(kHalfPi);
  const double z = xNegative && k < -60 ? 0.0 : atan(std::fabs(y / x));
  if (!xNegative) return signedLikeY(z);
  return yNegative ? (z - kPiLow) - kPi : kPi - (z - kPiLow);
}

// ------------------------------------------------------------------ exponent and logarithm

double exp(double x) {
  constexpr double kLn2High = 6.93147180369123816490e-01;
  constexpr double kLn2Low = 1.90821492927058770002e-10;
  constexpr double kInverseLn2 = 1.44269504088896338700e+00;
  constexpr double P1 = 1.66666666666666019037e-01;
  constexpr double P2 = -2.77777777770155933842e-03;
  constexpr double P3 = 6.61375632143793436117e-05;
  constexpr double P4 = -1.65339022054652515390e-06;
  constexpr double P5 = 4.13813679705723846039e-08;
  if (std::isnan(x)) return x;
  if (x > 7.09782712893383973096e+02) return kInfinity;
  if (x < -7.45133219101941108420e+02) return 0.0;
  if (x == 1.0) return 2.718281828459045235360;
  const bool negative = highWord(x) < 0;
  const int32_t hx = highWord(x) & 0x7fffffff;
  double high = 0.0;
  double low = 0.0;
  int k = 0;
  if (hx > 0x3fd62e42) {    // |x| > 0.5 ln 2
    if (hx < 0x3ff0a2b2) {  // |x| < 1.5 ln 2
      k = negative ? -1 : 1;
      high = negative ? x + kLn2High : x - kLn2High;
      low = negative ? -kLn2Low : kLn2Low;
    } else {
      k = static_cast<int>(kInverseLn2 * x + (negative ? -0.5 : 0.5));
      high = x - k * kLn2High;
      low = k * kLn2Low;
    }
    x = high - low;
  } else if (hx < 0x3e300000) {  // |x| < 2^-28
    return 1.0 + x;
  }
  const double t = x * x;
  const double c = x - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  if (k == 0) return 1.0 - ((x * c) / (c - 2.0) - x);
  const double y = 1.0 - ((low - (x * c) / (2.0 - c)) - high);
  if (k == 1024) return y * 2.0 * 0x1p1023;
  if (k >= -1021) return y * powerOfTwo(k);
  return y * powerOfTwo(k + 1000) * powerOfTwo(-1000);
}

double log(double x) {
  constexpr double kLn2High = 6.93147180369123816490e-01;
  constexpr double kLn2Low = 1.90821492927058770002e-10;
  constexpr double L1 = 6.666666666666735130e-01;
  constexpr double L2 = 3.999999999940941908e-01;
  constexpr double L3 = 2.857142874366239149e-01;
  constexpr double L4 = 2.222219843214978396e-01;
  constexpr double L5 = 1.818357216161805012e-01;
  constexpr double L6 = 1.531383769920937332e-01;
  constexpr double L7 = 1.479819860511658591e-01;
  if (x == 0) return -kInfinity;
  if (x < 0) return kNaN;
  if (!std::isfinite(x)) return x;
  int k = 0;
  if (highWord(x) < 0x00100000) {
    k = -54;
    x *= 0x1p54;
  }
  int32_t hx = highWord(x);
  k += (hx >> 20) - 1023;
  hx &= 0x000fffff;
  int32_t i = (hx + 0x95f64) & 0x100000;
  // x or x/2, so that it is between sqrt(2)/2 and sqrt(2).
  x = withHighWord(x, hx | (i ^ 0x3ff00000));
  k += i >> 20;
  const double f = x - 1.0;
  const double dk = k;
  if ((0x000fffff & (2 + hx)) < 3) {  // |f| < 2^-20
    if (f == 0.0) return k == 0 ? 0.0 : dk * kLn2High + dk * kLn2Low;
    const double r = f * f * (0.5 - 0.33333333333333333 * f);
    if (k == 0) return f - r;
    return dk * kLn2High - ((r - dk * kLn2Low) - f);
  }
  const double s = f / (2.0 + f);
  const double z = s * s;
  const double w = z * z;
  i = hx - 0x6147a;
  const int32_t j = 0x6b851 - hx;
  const double t1 = w * (L2 + w * (L4 + w * L6));
  const double t2 = z * (L1 + w * (L3 + w * (L5 + w * L7)));
  const double r = t2 + t1;
  if ((i | j) > 0) {
    const double half = 0.5 * f * f;
    if (k == 0) return f - (half - s * (half + r));
    return dk * kLn2High - ((half - (s * (half + r) + dk * kLn2Low)) - f);
  }
  if (k == 0) return f - s * (f - r);
  return dk * kLn2High - ((s * (f - r) - dk * kLn2Low) - f);
}

// ------------------------------------------------------------------ power

double pow(double x, double y) {
  constexpr double kBase[] = {1.0, 1.5};
  constexpr double kLogHigh[] = {0.0, 5.84962487220764160156e-01};
  constexpr double kLogLow[] = {0.0, 1.35003920212974897128e-08};
  constexpr double L1 = 5.99999999999994648725e-01;
  constexpr double L2 = 4.28571428578550184252e-01;
  constexpr double L3 = 3.33333329818377432918e-01;
  constexpr double L4 = 2.72728123808534006489e-01;
  constexpr double L5 = 2.30660745775561754067e-01;
  constexpr double L6 = 2.06975017800338417784e-01;
  constexpr double P1 = 1.66666666666666019037e-01;
  constexpr double P2 = -2.77777777770155933842e-03;
  constexpr double P3 = 6.61375632143793436117e-05;
  constexpr double P4 = -1.65339022054652515390e-06;
  constexpr double P5 = 4.13813679705723846039e-08;
  constexpr double kLn2 = 6.93147180559945286227e-01;
  constexpr double kLn2High = 6.93147182464599609375e-01;
  constexpr double kLn2Low = -1.90465429995776804525e-09;
  constexpr double kOverflow = 8.0085662595372944372e-17;
  constexpr double kC = 9.61796693925975554329e-01;  // 2 / (3 ln 2)
  constexpr double kCHigh = 9.61796700954437255859e-01;
  constexpr double kCLow = -7.02846165095275826516e-09;
  constexpr double kInverseLn2 = 1.44269504088896338700e+00;
  constexpr double kInverseLn2High = 1.44269502162933349609e+00;
  constexpr double kInverseLn2Low = 1.92596299112661746887e-08;

  if (y == 0) return 1.0;
  if (std::isnan(x) || std::isnan(y)) return kNaN;

  const int32_t hx = highWord(x);
  const uint32_t lx = lowWord(x);
  const int32_t hy = highWord(y);
  const uint32_t ly = lowWord(y);
  int32_t ix = hx & 0x7fffffff;
  const int32_t iy = hy & 0x7fffffff;

  // For x < 0: 0 = y is not an integer, 1 = odd, 2 = even.
  int yInteger = 0;
  if (hx < 0) {
    if (iy >= 0x43400000) {
      yInteger = 2;
    } else if (iy >= 0x3ff00000) {
      const int k = (iy >> 20) - 0x3ff;
      if (k > 20) {
        const uint32_t j = ly >> (52 - k);
        if ((j << (52 - k)) == ly) yInteger = 2 - static_cast<int>(j & 1);
      } else if (ly == 0) {
        const int32_t j = iy >> (20 - k);
        if ((j << (20 - k)) == iy) yInteger = 2 - (j & 1);
      }
    }
  }

  if (ly == 0) {
    if (iy == 0x7ff00000) {
      if (ix == 0x3ff00000 && lx == 0) return kNaN;
      if (ix >= 0x3ff00000) return hy >= 0 ? kInfinity : 0.0;
      return hy < 0 ? kInfinity : 0.0;
    }
    if (iy == 0x3ff00000) return hy < 0 ? 1.0 / x : x;
    if (hy == 0x40000000) return x * x;
    if (hy == 0x3fe00000 && hx >= 0) return std::sqrt(x);
  }

  double ax = std::fabs(x);
  if (lx == 0 && (ix == 0x7ff00000 || ix == 0 || ix == 0x3ff00000)) {
    double z = hy < 0 ? 1.0 / ax : ax;
    if (hx < 0) {
      if (ix == 0x3ff00000 && yInteger == 0) return kNaN;
      if (yInteger == 1) z = -z;
    }
    return z;
  }

  if (hx < 0 && yInteger == 0) return kNaN;
  const double sign = hx < 0 && yInteger == 1 ? -1.0 : 1.0;

  // t1 + t2 = log2(ax) in more than 53 bits.
  double t1;
  double t2;
  if (iy > 0x41e00000) {  // |y| > 2^31
    if (iy > 0x43f00000) {  // |y| > 2^64: overflow or underflow.
      if (ix <= 0x3fefffff) return hy < 0 ? kInfinity : 0.0;
      if (ix >= 0x3ff00000) return hy > 0 ? kInfinity : 0.0;
    }
    if (ix < 0x3fefffff) return hy < 0 ? sign * kInfinity : sign * 0.0;
    if (ix > 0x3ff00000) return hy > 0 ? sign * kInfinity : sign * 0.0;
    // |1 - x| is at most 2^-20 here.
    const double t = ax - 1.0;
    const double w = (t * t) * (0.5 - t * (0.3333333333333333333333 - t * 0.25));
    const double u = kInverseLn2High * t;
    const double v = t * kInverseLn2Low - w * kInverseLn2;
    t1 = withoutLowWord(u + v);
    t2 = v - (t1 - u);
  } else {
    int n = 0;
    if (ix < 0x00100000) {
      ax *= 0x1p53;
      n -= 53;
      ix = highWord(ax);
    }
    n += (ix >> 20) - 0x3ff;
    const int32_t j = ix & 0x000fffff;
    ix = j | 0x3ff00000;
    int k = 0;
    if (j > 0x3988e) {     // |x| > sqrt(3/2)
      if (j < 0xbb67a) {   // |x| < sqrt(3)
        k = 1;
      } else {
        n += 1;
        ix -= 0x00100000;
      }
    }
    ax = withHighWord(ax, ix);
    // s = (x - 1) / (x + 1) or (x - 1.5) / (x + 1.5), in two parts.
    double u = ax - kBase[k];
    double v = 1.0 / (ax + kBase[k]);
    const double ss = u * v;
    const double sHigh = withoutLowWord(ss);
    double tHigh = fromWords(((ix >> 1) | 0x20000000) + 0x00080000 + (k << 18), 0);
    double tLow = ax - (tHigh - kBase[k]);
    const double sLow = v * ((u - sHigh * tHigh) - sHigh * tLow);
    double s2 = ss * ss;
    double r = s2 * s2 * (L1 + s2 * (L2 + s2 * (L3 + s2 * (L4 + s2 * (L5 + s2 * L6)))));
    r += sLow * (sHigh + ss);
    s2 = sHigh * sHigh;
    tHigh = withoutLowWord(3.0 + s2 + r);
    tLow = r - ((tHigh - 3.0) - s2);
    u = sHigh * tHigh;
    v = sLow * tHigh + tLow * ss;
    const double pHigh = withoutLowWord(u + v);
    const double pLow = v - (pHigh - u);
    const double zHigh = kCHigh * pHigh;
    const double zLow = kCLow * pHigh + pLow * kC + kLogLow[k];
    const double t = n;
    t1 = withoutLowWord(((zHigh + zLow) + kLogHigh[k]) + t);
    t2 = zLow - (((t1 - t) - kLogHigh[k]) - zHigh);
  }

  // y · log2(x) in two parts, then 2 to that power.
  const double y1 = withoutLowWord(y);
  const double pLow = (y - y1) * t1 + y * t2;
  double pHigh = y1 * t1;
  double z = pLow + pHigh;
  int32_t j = highWord(z);
  const int32_t low = static_cast<int32_t>(lowWord(z));
  if (j >= 0x40900000) {  // z >= 1024
    if (((j - 0x40900000) | low) != 0) return sign * kInfinity;
    if (pLow + kOverflow > z - pHigh) return sign * kInfinity;
  } else if ((j & 0x7fffffff) >= 0x4090cc00) {  // z <= -1075
    if (((j - static_cast<int32_t>(0xc090cc00u)) | low) != 0) return sign * 0.0;
    if (pLow <= z - pHigh) return sign * 0.0;
  }
  const int32_t i = j & 0x7fffffff;
  int k = (i >> 20) - 0x3ff;
  int n = 0;
  if (i > 0x3fe00000) {  // |z| > 0.5: n = the nearest integer
    n = j + (0x00100000 >> (k + 1));
    k = ((n & 0x7fffffff) >> 20) - 0x3ff;
    const double t = fromWords(n & ~(0x000fffff >> k), 0);
    n = ((n & 0x000fffff) | 0x00100000) >> (20 - k);
    if (j < 0) n = -n;
    pHigh -= t;
  }
  double t = withoutLowWord(pLow + pHigh);
  const double u = t * kLn2High;
  const double v = (pLow - (t - pHigh)) * kLn2 + t * kLn2Low;
  z = u + v;
  const double w = v - (z - u);
  t = z * z;
  t1 = z - t * (P1 + t * (P2 + t * (P3 + t * (P4 + t * P5))));
  const double r = (z * t1) / (t1 - 2.0) - (w + z * w);
  z = 1.0 - (r - z);
  j = highWord(z) + n * (1 << 20);
  if ((j >> 20) <= 0) z = scale(z, n);
  else z = withHighWord(z, j);
  return sign * z;
}

// ------------------------------------------------------------------ cube root

double cbrt(double x) {
  constexpr uint32_t B1 = 715094163;
  constexpr uint32_t B2 = 696219795;
  constexpr double P0 = 1.87595182427177009643;
  constexpr double P1 = -1.88497979543377169875;
  constexpr double P2 = 1.621429720105354466140;
  constexpr double P3 = -0.758397934778766047437;
  constexpr double P4 = 0.145996192886612446982;
  if (x == 0 || !std::isfinite(x)) return x;
  uint32_t high = static_cast<uint32_t>(highWord(x)) & 0x7fffffffu;
  if (high < 0x00100000u) {
    high = static_cast<uint32_t>(highWord(x * 0x1p54)) & 0x7fffffffu;
    high = high / 3 + B2;
  } else {
    high = high / 3 + B1;
  }
  // Good to 5 bits, then to 23, then one Newton step.
  double t = fromBits((bitsOf(x) & (uint64_t{1} << 63)) | (uint64_t{high} << 32));
  double r = (t * t) * (t / x);
  t = t * ((P0 + r * (P1 + r * P2)) + ((r * r) * r) * (P3 + r * P4));
  t = fromBits((bitsOf(t) + 0x80000000ull) & 0xffffffffc0000000ull);
  const double s = t * t;
  r = x / s;
  const double w = t + t;
  r = (r - t) / (w + r);
  return t + t * r;
}

double min(double a, double b) {
  if (std::isnan(a) || std::isnan(b)) return kNaN;
  if (a == b) return std::signbit(a) ? a : b;
  return a < b ? a : b;
}

double max(double a, double b) {
  if (std::isnan(a) || std::isnan(b)) return kNaN;
  if (a == b) return std::signbit(a) ? b : a;
  return a > b ? a : b;
}

}  // namespace math
}  // namespace artz
