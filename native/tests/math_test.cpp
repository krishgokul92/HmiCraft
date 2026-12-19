// The engine's own math functions give the last digit JavaScript gives (V8 uses fdlibm too).
#include <doctest.h>

#include <cstdint>
#include <cstring>

#include "artz/math.h"

namespace {

uint64_t bits(double x) {
  uint64_t b;
  std::memcpy(&b, &x, sizeof b);
  return b;
}

}  // namespace

TEST_CASE("tan and acos give JavaScript's last digit") {
  // Math.tan and Math.acos of Node 24, as bit patterns.
  CHECK(bits(artz::math::tan(0.5)) == 0x3fe17b4f5bf3474aull);
  CHECK(bits(artz::math::tan(0.39269908169872414)) == 0x3fda827999fcef32ull);
  CHECK(bits(artz::math::tan(-1.2)) == 0xc00493c43acb164dull);
  CHECK(bits(artz::math::tan(1e10)) == 0xbfe1de000f443f50ull);
  CHECK(bits(artz::math::tan(0.7)) == 0x3feaf406c2fc78aeull);
  CHECK(bits(artz::math::tan(3.0)) == 0xbfc23ef71254b86full);
  CHECK(bits(artz::math::tan(1e-30)) == 0x39b4484bfeebc2a0ull);
  CHECK(bits(artz::math::acos(0.3)) == 0x3ff441f5ecbeef59ull);
  CHECK(bits(artz::math::acos(-0.7)) == 0x4002c501446cd5f2ull);
  CHECK(bits(artz::math::acos(0.9)) == 0x3fdcdd9f8f922e98ull);
  CHECK(bits(artz::math::acos(1.0)) == 0ull);
  CHECK(bits(artz::math::acos(-1.0)) == 0x400921fb54442d18ull);
  CHECK(bits(artz::math::acos(0.0)) == 0x3ff921fb54442d18ull);
}
