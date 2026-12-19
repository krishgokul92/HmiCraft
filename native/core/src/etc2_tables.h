/** The numbers of ETC2 and EAC that writing and reading share (OpenGL ES 3.0, appendix C). */
#pragma once

#include <cstdint>

namespace artz::etc2 {

/** The gray steps of a half block, in the order of the two index bits (upper, lower): 00, 01,
 * 10, 11. */
constexpr int kEtcModifiers[8][4] = {{2, 8, -2, -8},       {5, 17, -5, -17},    {9, 29, -9, -29},
                                     {13, 42, -13, -42},   {18, 60, -18, -60},  {24, 80, -24, -80},
                                     {33, 106, -33, -106}, {47, 183, -47, -183}};

/** Distances of the T and H modes. */
constexpr int kEtcDistances[8] = {3, 6, 11, 16, 23, 32, 41, 64};

/** The steps of EAC alpha. */
constexpr int kEacModifiers[16][8] = {
    {-3, -6, -9, -15, 2, 5, 8, 14}, {-3, -7, -10, -13, 2, 6, 9, 12}, {-2, -5, -8, -13, 1, 4, 7, 12},
    {-2, -4, -6, -13, 1, 3, 5, 12}, {-3, -6, -8, -12, 2, 5, 7, 11},  {-3, -7, -9, -11, 2, 6, 8, 10},
    {-4, -7, -8, -11, 3, 6, 7, 10}, {-3, -5, -8, -11, 2, 4, 7, 10},  {-2, -6, -8, -10, 1, 5, 7, 9},
    {-2, -5, -8, -10, 1, 4, 7, 9},  {-2, -4, -8, -10, 1, 3, 7, 9},   {-2, -5, -7, -10, 1, 4, 6, 9},
    {-3, -4, -7, -10, 2, 3, 6, 9},  {-1, -2, -3, -10, 0, 1, 2, 9},   {-4, -6, -8, -9, 3, 5, 7, 8},
    {-3, -5, -7, -9, 2, 4, 6, 8}};

constexpr int clamp255(int x) { return x < 0 ? 0 : (x > 255 ? 255 : x); }

/** Numbers of 4 to 7 bits as 8: the upper bits fill the lower ones. */
constexpr int from4(int x) { return x << 4 | x; }
constexpr int from5(int x) { return x << 3 | x >> 2; }
constexpr int from6(int x) { return x << 2 | x >> 4; }
constexpr int from7(int x) { return x << 1 | x >> 6; }

struct Rgb {
  int r, g, b;
};

constexpr Rgb shifted(Rgb c, int by) {
  return {clamp255(c.r + by), clamp255(c.g + by), clamp255(c.b + by)};
}

/** The four colors of a T block: one alone, and three on the gray line through the other. */
inline void tColors(Rgb alone, Rgb middle, int distance, Rgb* out) {
  out[0] = alone;
  out[1] = shifted(middle, distance);
  out[2] = middle;
  out[3] = shifted(middle, -distance);
}

/** The four colors of an H block: two on the gray line through each. */
inline void hColors(Rgb first, Rgb second, int distance, Rgb* out) {
  out[0] = shifted(first, distance);
  out[1] = shifted(first, -distance);
  out[2] = shifted(second, distance);
  out[3] = shifted(second, -distance);
}

/** One channel of a planar block at (x, y), from the corner colors O, H and V as 8 bits. */
constexpr int planar(int o, int h, int v, int x, int y) {
  return clamp255((x * (h - o) + y * (v - o) + 4 * o + 2) >> 2);
}

}  // namespace artz::etc2
