#include "artz/number.h"

#include <cerrno>
#include <charconv>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <string>

#include "artz/memory.h"

namespace artz {
namespace {

/** Powers of ten that a double holds exactly. */
constexpr double kPowersOfTen[] = {1e0,  1e1,  1e2,  1e3,  1e4,  1e5,  1e6,  1e7,
                                   1e8,  1e9,  1e10, 1e11, 1e12, 1e13, 1e14, 1e15,
                                   1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22};
constexpr int kMaxExactPower = 22;

uint32_t writeInteger(int value, char* out) {
  return static_cast<uint32_t>(std::to_chars(out, out + 12, value).ptr - out);
}

/**
 * `std::from_chars` for text that is known to be a number. It leaves the value alone when the
 * number is too large or too small, so `exponent` (a decimal one, only its sign matters) says
 * which of the two it is.
 */
double fromChars(const char* text, size_t length, int exponent) {
  double value = 0;
  if (!parseDouble(text, text + length, value)) {
    return exponent > 0 ? std::numeric_limits<double>::infinity() : 0.0;
  }
  return value;
}

}  // namespace

bool parseDouble(const char* first, const char* last, double& value) {
  // libc++ has a floating-point from_chars from LLVM 20 on, without saying so in
  // __cpp_lib_to_chars; MSVC's and GCC's library have long had it.
#if !defined(_LIBCPP_VERSION) || _LIBCPP_VERSION >= 200000
  return std::from_chars(first, last, value).ec != std::errc::result_out_of_range;
#else
  return parseDoubleWithStrtod(first, last, value);
#endif
}

bool parseDoubleWithStrtod(const char* first, const char* last, double& value) {
  // strtod is correctly rounded too, and reads '.' in the "C" locale every program starts in.
  // Numbers too small for a normal double still count, as with from_chars.
  const std::string text(first, last);
  char* end = nullptr;
  errno = 0;
  const double v = std::strtod(text.c_str(), &end);
  if (errno == ERANGE && (v == 0 || std::isinf(v))) return false;
  value = v;
  return true;
}

namespace {

/** The nearest number to a decimal. */
double numberOf(const Decimal& decimal) {
  if (decimal.count == 0) return 0;
  const int exponent = decimal.point - decimal.count;
  if (decimal.count <= 15 && exponent >= -kMaxExactPower && exponent <= kMaxExactPower) {
    // Both numbers are exact, so one multiplication or division rounds correctly.
    double digits = 0;
    for (int i = 0; i < decimal.count; i++) digits = digits * 10 + (decimal.digits[i] - '0');
    return exponent < 0 ? digits / kPowersOfTen[-exponent] : digits * kPowersOfTen[exponent];
  }
  char text[40];
  std::memcpy(text, decimal.digits, static_cast<size_t>(decimal.count));
  uint32_t length = static_cast<uint32_t>(decimal.count);
  text[length++] = 'e';
  length += writeInteger(exponent, text + length);
  return fromChars(text, length, decimal.point);
}

}  // namespace

Decimal decimalOf(double x) {
  Decimal result;
  result.count = 0;
  result.point = 0;
  if (x == 0) return result;
  // "d.ddde-ddd" or "de+ddd".
  char text[32];
  const char* end =
      std::to_chars(text, text + sizeof text, std::fabs(x), std::chars_format::scientific).ptr;
  const char* at = text;
  for (; at < end && *at != 'e'; at++) {
    if (*at != '.' && result.count < 17) result.digits[result.count++] = *at;
  }
  while (result.count > 1 && result.digits[result.count - 1] == '0') result.count--;
  at++;
  const bool negative = at < end && *at == '-';
  int exponent = 0;
  for (at++; at < end; at++) exponent = exponent * 10 + (*at - '0');
  result.point = (negative ? -exponent : exponent) + 1;
  return result;
}

void roundDecimal(Decimal& decimal, int places) {
  const int keep = decimal.point + places;
  if (keep >= decimal.count) return;
  const bool up = keep >= 0 && decimal.digits[keep] >= '5';
  decimal.count = keep > 0 ? keep : 0;
  if (up) {
    int i = keep - 1;
    while (i >= 0 && decimal.digits[i] == '9') i--;
    if (i < 0) {
      decimal.digits[0] = '1';
      decimal.count = 1;
      decimal.point++;
    } else {
      decimal.digits[i]++;
      decimal.count = i + 1;
    }
  }
  while (decimal.count > 0 && decimal.digits[decimal.count - 1] == '0') decimal.count--;
  if (decimal.count == 0) decimal.point = 0;
}

double roundNumber(double x, int places) {
  if (!std::isfinite(x)) return x;
  double result;
  if (places == 0) {
    const double size = std::fabs(x);
    const double down = std::floor(size);
    result = size - down >= 0.5 ? down + 1 : down;
  } else {
    Decimal decimal = decimalOf(x);
    roundDecimal(decimal, places);
    result = numberOf(decimal);
  }
  return x < 0 && result != 0 ? -result : result;
}

uint32_t writeNumber(double x, char* out) {
  const auto copy = [out](const char* text) {
    const size_t length = std::strlen(text);
    std::memcpy(out, text, length);
    return static_cast<uint32_t>(length);
  };
  if (std::isnan(x)) return copy("NaN");
  if (std::isinf(x)) return copy(x < 0 ? "-Infinity" : "Infinity");
  if (x == 0) return copy("0");
  char* at = out;
  if (x < 0) *at++ = '-';
  const double size = std::fabs(x);
  if (size < 1e9 && size == std::floor(size)) {
    // Whole numbers are common and have no other form.
    at += writeInteger(static_cast<int>(size), at);
    return static_cast<uint32_t>(at - out);
  }
  const Decimal decimal = decimalOf(x);
  const auto digits = [&](int from, int to) {
    std::memcpy(at, decimal.digits + from, static_cast<size_t>(to - from));
    at += to - from;
  };
  const auto zeros = [&](int count) {
    std::memset(at, '0', static_cast<size_t>(count));
    at += count;
  };
  if (decimal.point > 21) {
    digits(0, 1);
    if (decimal.count > 1) {
      *at++ = '.';
      digits(1, decimal.count);
    }
    *at++ = 'e';
    *at++ = '+';
    at += writeInteger(decimal.point - 1, at);
  } else if (decimal.point >= decimal.count) {
    digits(0, decimal.count);
    zeros(decimal.point - decimal.count);
  } else if (decimal.point > 0) {
    digits(0, decimal.point);
    *at++ = '.';
    digits(decimal.point, decimal.count);
  } else {
    *at++ = '0';
    *at++ = '.';
    zeros(-decimal.point);
    digits(0, decimal.count);
  }
  return static_cast<uint32_t>(at - out);
}

void splitFixed(double x, int places, FixedNumber* out) {
  Decimal decimal = decimalOf(x);
  roundDecimal(decimal, places);
  out->negative = x < 0 && decimal.count > 0;
  // Digit `i` after (or, when negative, before) the point.
  const auto digit = [&decimal](int i) {
    const int at = decimal.point + i;
    return at >= 0 && at < decimal.count ? decimal.digits[at] : '0';
  };
  const int whole = decimal.point > 0 ? decimal.point : 1;
  for (int i = 0; i < whole; i++) out->whole[i] = digit(i - whole);
  out->wholeLength = static_cast<uint32_t>(whole);
  for (int i = 0; i < places; i++) out->fraction[i] = digit(i);
}

double parseNumber(Text text) {
  char small[64];
  Buffer<char> large;
  char* bytes = small;
  if (text.length() > sizeof small) {
    bytes = large.extend(text.length());
    if (bytes == nullptr) return std::numeric_limits<double>::quiet_NaN();
  }
  // Where the first digit that is not zero stands before (or, when negative, after) the point.
  int point = 0;
  int exponent = 0;
  bool exponentNegative = false;
  bool seenDigit = false;
  bool seenPoint = false;
  bool seenExponent = false;
  for (uint32_t i = 0; i < text.length(); i++) {
    const char c = static_cast<char>(text[i]);
    bytes[i] = c;
    if (c == 'e' || c == 'E') {
      seenExponent = true;
    } else if (c == '.') {
      seenPoint = true;
    } else if (c == '-' && seenExponent) {
      exponentNegative = true;
    } else if (c >= '0' && c <= '9') {
      if (seenExponent) {
        if (exponent < 100000000) exponent = exponent * 10 + (c - '0');
      } else {
        seenDigit = seenDigit || c != '0';
        if (seenDigit && !seenPoint) point++;
        if (!seenDigit && seenPoint) point--;
      }
    }
  }
  const bool negative = text.length() > 0 && bytes[0] == '-';
  const double size = fromChars(bytes + (negative ? 1 : 0), text.length() - (negative ? 1u : 0u),
                                point + (exponentNegative ? -exponent : exponent));
  return negative ? -size : size;
}

}  // namespace artz
