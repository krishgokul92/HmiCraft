/**
 * 2D transforms (02 § 2.4), as `packages/runtime-core/src/geometry.ts`: affine matrices
 * `[a, b, c, d, e, f]` mapping (x, y) to (a·x + c·y + e, b·x + d·y + f). Results that are -0
 * become 0, so they compare and print like today's.
 */
#pragma once
#include <array>

#include "artz/math.h"

namespace artz::logic {

using Matrix2D = std::array<double, 6>;

constexpr Matrix2D kIdentity = {1, 0, 0, 1, 0, 0};

inline double nz(double v) { return v == 0 ? 0 : v; }

/** cos and sin of an angle in degrees; exact for multiples of 90°. */
inline void cosSinDeg(double deg, double* c, double* s) {
  const double q = deg / 90;
  if (q == static_cast<double>(static_cast<long long>(q)) && q > -1e15 && q < 1e15) {
    const long long k = ((static_cast<long long>(q) % 4) + 4) % 4;
    *c = k == 0 ? 1 : k == 2 ? -1 : 0;
    *s = k == 1 ? 1 : k == 3 ? -1 : 0;
    return;
  }
  const double rad = (deg * 3.141592653589793) / 180;
  *c = artz::math::cos(rad);
  *s = artz::math::sin(rad);
}

/** Local transform of a node from its box and transform props. */
inline Matrix2D localMatrix(const double box[4], double rotation, double scaleX, double scaleY,
                            double pivotX, double pivotY) {
  double cos = 0;
  double sin = 0;
  cosSinDeg(rotation, &cos, &sin);
  const double a = cos * scaleX;
  const double b = sin * scaleX;
  const double c = -sin * scaleY;
  const double d = cos * scaleY;
  const double px = pivotX * box[2];
  const double py = pivotY * box[3];
  return {nz(a), nz(b), nz(c), nz(d), nz(box[0] + px - (a * px + c * py)),
          nz(box[1] + py - (b * px + d * py))};
}

inline Matrix2D multiply(const Matrix2D& m, const Matrix2D& n) {
  return {nz(m[0] * n[0] + m[2] * n[1]),        nz(m[1] * n[0] + m[3] * n[1]),
          nz(m[0] * n[2] + m[2] * n[3]),        nz(m[1] * n[2] + m[3] * n[3]),
          nz(m[0] * n[4] + m[2] * n[5] + m[4]), nz(m[1] * n[4] + m[3] * n[5] + m[5])};
}

inline bool invert(const Matrix2D& m, Matrix2D* out) {
  const double det = m[0] * m[3] - m[1] * m[2];
  if (det == 0 || !(det - det == 0)) return false;
  const double a = m[3] / det;
  const double b = -m[1] / det;
  const double c = -m[2] / det;
  const double d = m[0] / det;
  *out = {a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])};
  return true;
}

inline void apply(const Matrix2D& m, double x, double y, double* ox, double* oy) {
  *ox = nz(m[0] * x + m[2] * y + m[4]);
  *oy = nz(m[1] * x + m[3] * y + m[5]);
}

inline bool boxContains(const Matrix2D& inverse, double width, double height, double x, double y) {
  double lx = 0;
  double ly = 0;
  apply(inverse, x, y, &lx, &ly);
  return lx >= 0 && ly >= 0 && lx <= width && ly <= height;
}

}  // namespace artz::logic
