/** Reads the environment light of a package; the format is described in artz/environment.h. */
#include "artz/environment.h"

#include <cstring>

namespace artz {
namespace {

constexpr uint8_t kMagic[4] = {'H', 'C', 'L', 'I'};
constexpr uint8_t kVersion = 1;
constexpr size_t kHeaderSize = 32;

uint32_t read32(const uint8_t* p) {
  return uint32_t{p[0]} | uint32_t{p[1]} << 8 | uint32_t{p[2]} << 16 | uint32_t{p[3]} << 24;
}

size_t facesSize(uint32_t side) { return size_t{6} * side * side * 4; }

}  // namespace

EnvironmentLoad readEnvironment(const uint8_t* bytes, size_t size, Environment& out) {
  if (size < kHeaderSize || std::memcmp(bytes, kMagic, sizeof kMagic) != 0) {
    return EnvironmentLoad::kDamaged;
  }
  if (bytes[4] != kVersion) return EnvironmentLoad::kWrongVersion;
  if (bytes[5] != 0 || bytes[7] != 0) return EnvironmentLoad::kDamaged;
  for (size_t i = 16; i < kHeaderSize; i++) {
    if (bytes[i] != 0) return EnvironmentLoad::kDamaged;
  }
  out.levelCount = bytes[6];
  out.side = read32(bytes + 8);
  out.backgroundSide = read32(bytes + 12);
  // The level count is checked first, so that the side below cannot be too large.
  if (out.levelCount < 1 || out.levelCount > kMaxCubeLevels ||
      out.side != 8u << (out.levelCount - 1) || out.backgroundSide > kMaxCubeSide) {
    return EnvironmentLoad::kDamaged;
  }
  // Faces of 8 × 8 and more have a multiple of 16 bytes: there are no gaps between the levels.
  size_t at = kHeaderSize;
  for (uint32_t i = 0; i < out.levelCount; i++) {
    const size_t length = facesSize(out.side >> i);
    if (length > size - at) return EnvironmentLoad::kDamaged;
    out.levels[i] = bytes + at;
    at += length;
  }
  out.background = nullptr;
  if (out.backgroundSide > 0) {
    if (facesSize(out.backgroundSide) > size - at) return EnvironmentLoad::kDamaged;
    out.background = bytes + at;
    at += facesSize(out.backgroundSide);
  }
  return at == size ? EnvironmentLoad::kOk : EnvironmentLoad::kDamaged;
}

}  // namespace artz
