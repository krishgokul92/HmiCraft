/**
 * The rules of exact pictures (artz/picture.h) that writing and reading share: how a pixel is
 * predicted and which table of codes a number uses. The writer is in `native/prepare`.
 */
#pragma once

#include <cstdint>

namespace artz {
namespace picture_codec {

constexpr int kMaxCodeBits = 11;
/** The differences of one channel, modulo 256. */
constexpr uint32_t kResiduals = 256;
/** 256 + k stands for 2^k + (k more bits) pixels without a difference, the last one for all. */
constexpr uint32_t kRestOfRow = 16;
constexpr uint32_t kGreenSymbols = kResiduals + kRestOfRow + 1;
constexpr int kPredictors = 7;
/** Cases that have tables of their own. */
constexpr uint32_t kGreenCases = 8;
constexpr uint32_t kRedBlueCases = 32;
constexpr uint32_t kAlphaCases = 4;

struct Pixel {
  int r, g, b, a;
};

inline Pixel load(const uint8_t* p) { return {p[0], p[1], p[2], p[3]}; }

inline int distance(int a, int b) { return a < b ? b - a : a - b; }
inline int limit(int x) { return x < 0 ? 0 : (x > 255 ? 255 : x); }

/** How busy a place is, in 8 steps. `corner` is the pixel above the left one. */
inline uint32_t busyness(const Pixel& left, const Pixel& above, const Pixel& corner) {
  const int d = distance(left.g, corner.g) + distance(above.g, corner.g);
  if (d < 3) return d == 0 ? 0 : 1;
  if (d < 11) return d < 6 ? 2 : 3;
  if (d < 36) return d < 20 ? 4 : 5;
  return d < 70 ? 6 : 7;
}

/** Bits that the size of a difference (modulo 256) needs, at most 7. */
inline uint32_t sizeOf(uint32_t difference) {
  const uint32_t size = difference < 128 ? difference : 256 - difference;
  if (size < 4) return size < 2 ? size : 2;
  if (size < 16) return size < 8 ? 3 : 4;
  return size < 32 ? 5 : (size < 64 ? 6 : 7);
}

inline uint32_t redCase(uint32_t busy, uint32_t green) { return sizeOf(green) * 4 + busy / 2; }

inline uint32_t blueCase(uint32_t busy, uint32_t green, uint32_t red) {
  const uint32_t g = sizeOf(green);
  const uint32_t r = sizeOf(red);
  return (r > g ? r : g) * 4 + busy / 2;
}

inline uint32_t alphaCase(const Pixel& left, const Pixel& above, const Pixel& corner) {
  if (left.a != above.a || above.a != corner.a) return 3;
  return left.a == 0 ? 0 : (left.a == 255 ? 1 : 2);
}

template <int kPredictor>
int predict(int left, int above, int corner, int aboveRight) {
  switch (kPredictor) {
    case 0:
      return left;
    case 1:
      return above;
    case 2:
      return (left + above) >> 1;
    case 3: {
      const int low = left < above ? left : above;
      const int high = left < above ? above : left;
      const int p = left + above - corner;
      return p < low ? low : (p > high ? high : p);
    }
    case 4:
      return limit((3 * (left + above) - 2 * corner + 2) >> 2);
    case 5:
      return (left + ((above + aboveRight) >> 1)) >> 1;
    default:
      return limit(left + above - corner);
  }
}

/** The residual whose code length stands at a place of the list: small differences first. */
inline uint32_t symbolAt(uint32_t place) {
  if (place >= kResiduals) return place;
  return (place & 1) != 0 ? (place + 1) / 2 : (kResiduals - place / 2) % kResiduals;
}

}  // namespace picture_codec
}  // namespace artz
