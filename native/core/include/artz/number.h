/**
 * Numbers as decimal text, the way JavaScript writes and rounds them (06 § 6.5). Everything works
 * on the shortest digits that give the number back, so `fixed(1.005, 2)` is "1.01", as written,
 * and all platforms agree.
 */
#pragma once

#include <cstdint>

#include "artz/text.h"

namespace artz {

/** |x| = 0.d1 d2 d3… × 10^point, without zeros at the start or end. Zero has no digits. */
struct Decimal {
  char digits[17];
  int count;
  int point;
};

/** The shortest digits of |x|, which must be finite. */
Decimal decimalOf(double x);

/** Rounds to `places` decimals (negative: tens, hundreds…), half away from zero. */
void roundDecimal(Decimal& decimal, int places);

/** `round(x, places)`: half away from zero, by the decimal digits. Never gives -0. */
double roundNumber(double x, int places);

/**
 * `std::from_chars` for a double, also where the standard library lacks it (libc++ before LLVM
 * 20, as in the Android NDK r27 and r28). The text must be a plain decimal number. Leaves `value`
 * alone and returns false when the number is too large or too small for a double.
 */
bool parseDouble(const char* first, const char* last, double& value);
/** What `parseDouble` does where `std::from_chars` lacks doubles (strtod); here for its test. */
bool parseDoubleWithStrtod(const char* first, const char* last, double& value);

/** Enough for `writeNumber` of any number. */
constexpr uint32_t kMaxNumberText = 352;

/**
 * Writes `x` as `str(x)` does: the shortest form, with an exponent only from 1e21 on. Returns the
 * length; there is no zero at the end.
 */
uint32_t writeNumber(double x, char* out);

/** A number rounded to a fixed number of decimals, in parts. */
struct FixedNumber {
  /** Never for a number that rounds to zero. */
  bool negative;
  uint32_t wholeLength;
  char whole[310];
  char fraction[20];
};

/** `x` must be finite, and `places` 0 to 20, which is also the length of `fraction`. */
void splitFixed(double x, int places, FixedNumber* out);

/**
 * The number that `text` spells as `[-]digits[.digits][e[+-]digits]`, where one side of the point
 * may be missing: the nearest one, as `Number(text)` gives. NaN when there is no memory.
 */
double parseNumber(Text text);

}  // namespace artz
