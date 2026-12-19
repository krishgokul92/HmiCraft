/**
 * Tells whether an ICC profile means sRGB, from the parts that ICC.1 calls a matrix/TRC profile:
 * the colors of the three primaries and their curves.
 */
#include <cmath>
#include <cstring>

#include "artz/math.h"
#include "artz/prepare/decode.h"
#include "srgb.h"

namespace artz {
namespace prepare {
namespace {

/** Big-endian numbers with checked positions. Everything outside the profile is 0. */
struct Profile {
  const uint8_t* bytes;
  size_t size;

  uint32_t u16(size_t at) const {
    return at + 2 <= size ? uint32_t{bytes[at]} << 8 | bytes[at + 1] : 0;
  }
  uint32_t u32(size_t at) const { return u16(at) << 16 | u16(at + 2); }
  double fixed(size_t at) const { return static_cast<int32_t>(u32(at)) / 65536.0; }
  bool has(size_t at, const char* text) const {
    return at + 4 <= size && std::memcmp(bytes + at, text, 4) == 0;
  }

  /** Where the data of a tag starts, or 0. */
  size_t find(const char* tag) const {
    const uint32_t count = u32(128);
    for (uint32_t i = 0; i < count && i < 200; i++) {
      const size_t entry = 132 + size_t{i} * 12;
      if (has(entry, tag)) {
        const size_t at = u32(entry + 4);
        return at < size ? at : 0;
      }
    }
    return 0;
  }

  /** The value of a tone curve at x (0…1), or -1 if there is none that can be read. */
  double curve(size_t at, double x) const {
    if (has(at, "curv")) {
      const uint32_t count = u32(at + 8);
      if (count == 0) return x;
      if (count == 1) return math::pow(x, u16(at + 12) / 256.0);
      const double place = x * (count - 1);
      const uint32_t i = static_cast<uint32_t>(place);
      const double a = u16(at + 12 + size_t{i} * 2) / 65535.0;
      if (i + 1 >= count) return a;
      const double b = u16(at + 12 + size_t{i} * 2 + 2) / 65535.0;
      return a + (b - a) * (place - i);
    }
    if (has(at, "para")) {
      const uint32_t type = u16(at + 8);
      static constexpr int kCounts[] = {1, 3, 4, 5, 7};
      if (type > 4) return -1;
      double p[7] = {};  // g a b c d e f
      for (int i = 0; i < kCounts[type]; i++) p[i] = fixed(at + 12 + static_cast<size_t>(i) * 4);
      const double g = p[0], a = p[1], b = p[2], c = p[3], d = p[4];
      const auto power = [&](double v) { return v <= 0 ? 0 : math::pow(v, g); };
      switch (type) {
        case 0:
          return power(x);
        case 1:
          return a * x + b >= 0 ? power(a * x + b) : 0;
        case 2:
          return a * x + b >= 0 ? power(a * x + b) + c : c;
        case 3:
          return x >= d ? power(a * x + b) : c * x;
        default:
          return x >= d ? power(a * x + b) + p[5] : c * x + p[6];
      }
    }
    return -1;
  }
};

bool isSrgbCurve(const Profile& p, size_t at) {
  if (at == 0) return false;
  for (int i = 0; i <= 16; i++) {
    const double x = i / 16.0;
    // Half a percent of the range: also the plain 2.2 curve that many files use is close enough.
    if (std::fabs(p.curve(at, x) - srgbToLinear(x)) > 0.006) return false;
  }
  return true;
}

}  // namespace

bool isSrgbProfile(const uint8_t* bytes, size_t size) {
  const Profile p = {bytes, size};
  if (size < 132 || !p.has(36, "acsp")) return false;
  if (p.has(16, "GRAY")) return isSrgbCurve(p, p.find("kTRC"));
  if (!p.has(16, "RGB ")) return false;
  // The primaries of sRGB for the D50 white of ICC profiles.
  static constexpr struct {
    const char* color;
    const char* curve;
    double xyz[3];
  } kPrimaries[] = {
      {"rXYZ", "rTRC", {0.43607, 0.22249, 0.01392}},
      {"gXYZ", "gTRC", {0.38515, 0.71687, 0.09708}},
      {"bXYZ", "bTRC", {0.14307, 0.06061, 0.71410}},
  };
  for (const auto& primary : kPrimaries) {
    const size_t at = p.find(primary.color);
    if (at == 0) return false;
    for (size_t i = 0; i < 3; i++) {
      if (std::fabs(p.fixed(at + 8 + i * 4) - primary.xyz[i]) > 0.003) return false;
    }
    if (!isSrgbCurve(p, p.find(primary.curve))) return false;
  }
  return true;
}

}  // namespace prepare
}  // namespace artz
