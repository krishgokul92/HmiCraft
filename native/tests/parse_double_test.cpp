// artz::parseDouble's fallback for standard libraries without a floating-point from_chars (libc++
// before LLVM 20, as in the Android NDK r27 and r28) gives the same numbers as from_chars.
#include <doctest.h>

#include <charconv>
#include <cstdint>
#include <cstring>
#include <limits>
#include <random>
#include <string>

#include "artz/number.h"

namespace {

uint64_t bits(double d) {
  uint64_t b = 0;
  std::memcpy(&b, &d, sizeof b);
  return b;
}

}  // namespace

TEST_CASE("parseDouble: the strtod fallback agrees with from_chars") {
  std::mt19937_64 random(20261219);
  int compared = 0;
  const auto both = [&](const std::string& text) {
    double a = -1, b = -1;
    const bool okA = std::from_chars(text.data(), text.data() + text.size(), a).ec !=
                     std::errc::result_out_of_range;
    const bool okB = artz::parseDoubleWithStrtod(text.data(), text.data() + text.size(), b);
    CHECK_MESSAGE(okA == okB, text);
    if (okA && okB) CHECK_MESSAGE(bits(a) == bits(b), text);
    compared++;
  };
  for (const char* text : {"0", "0.1", "1", "-2.5", "3.141592653589793", "1e21", "1e-7",
                           "123456789012345678901234567890", "2.2250738585072014e-308",
                           "4.9e-324", "1.7976931348623157e308", "0.30000000000000004"}) {
    both(text);
  }
  // Random doubles in their shortest form, and with 17 digits.
  char buffer[64];
  for (int i = 0; i < 20000; i++) {
    double d = 0;
    const uint64_t b = random();
    std::memcpy(&d, &b, sizeof d);
    if (!(d == d) || d == std::numeric_limits<double>::infinity() ||
        d == -std::numeric_limits<double>::infinity()) {
      continue;
    }
    both(std::string(buffer, std::to_chars(buffer, buffer + sizeof buffer, d).ptr));
    both(std::string(
        buffer, std::to_chars(buffer, buffer + sizeof buffer, d, std::chars_format::scientific, 16).ptr));
  }
  CHECK(compared > 30000);
  // Too large and too small: no value, as from_chars.
  double v = 7;
  CHECK_FALSE(artz::parseDoubleWithStrtod("1e400", std::strchr("1e400", 0), v));
  CHECK_FALSE(artz::parseDoubleWithStrtod("1e-400", std::strchr("1e-400", 0), v));
  CHECK(v == 7);
}
