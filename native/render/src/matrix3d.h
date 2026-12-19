#pragma once
/** The little math of the 3D renderer. Double precision until the numbers go to the chip. */
#include <algorithm>
#include <array>
#include <cmath>

#include "artz/math.h"
#include "artz/render/scene3d.h"

namespace artz::render {

/** x, y, z, w; length 1. */
using Quaternion = std::array<double, 4>;
/** Columns first. */
using Matrix3 = std::array<double, 9>;

inline Matrix4 identity4() { return {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}; }

inline Matrix4 multiply(const Matrix4& a, const Matrix4& b) {
  Matrix4 out{};
  for (size_t c = 0; c < 4; c++) {
    for (size_t r = 0; r < 4; r++) {
      for (size_t k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
    }
  }
  return out;
}

inline Matrix3 linear(const Matrix4& m) {
  return {m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]};
}

inline Matrix3 multiply(const Matrix3& a, const Matrix3& b) {
  Matrix3 out{};
  for (size_t c = 0; c < 3; c++) {
    for (size_t r = 0; r < 3; r++) {
      for (size_t k = 0; k < 3; k++) out[c * 3 + r] += a[k * 3 + r] * b[c * 3 + k];
    }
  }
  return out;
}

inline double determinant(const Matrix3& m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) + m[3] * (m[7] * m[2] - m[1] * m[8]) +
         m[6] * (m[1] * m[5] - m[4] * m[2]);
}

inline Matrix3 inverse(const Matrix3& m) {
  const double A = m[4] * m[8] - m[5] * m[7];
  const double B = m[5] * m[6] - m[3] * m[8];
  const double C = m[3] * m[7] - m[4] * m[6];
  const double det = m[0] * A + m[1] * B + m[2] * C;
  const double k = det != 0 ? 1 / det : 0;
  return {A * k,
          (m[2] * m[7] - m[1] * m[8]) * k,
          (m[1] * m[5] - m[2] * m[4]) * k,
          B * k,
          (m[0] * m[8] - m[2] * m[6]) * k,
          (m[2] * m[3] - m[0] * m[5]) * k,
          C * k,
          (m[1] * m[6] - m[0] * m[7]) * k,
          (m[0] * m[4] - m[1] * m[3]) * k};
}

/** The inverse of a matrix that turns, scales and moves. */
inline Matrix4 inverse(const Matrix4& m) {
  const Matrix3 r = inverse(linear(m));
  const auto move = [&](size_t row) {
    return -(r[row] * m[12] + r[3 + row] * m[13] + r[6 + row] * m[14]);
  };
  return {r[0], r[1], r[2], 0,       r[3],    r[4],    r[5], 0,
          r[6], r[7], r[8], 0, move(0), move(1), move(2), 1};
}

inline Vector3 minus(const Vector3& a, const Vector3& b) {
  return {a[0] - b[0], a[1] - b[1], a[2] - b[2]};
}
inline Vector3 cross(const Vector3& a, const Vector3& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}
inline double dot(const Vector3& a, const Vector3& b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
inline double length(const Vector3& v) { return std::sqrt(dot(v, v)); }
inline Vector3 normalized(const Vector3& v) {
  const double l = length(v);
  const double k = l > 0 ? 1 / l : 1;
  return {v[0] * k, v[1] * k, v[2] * k};
}

/** Where a point comes to lie. */
inline Vector3 place(const Matrix4& m, const Vector3& p) {
  Vector3 out{};
  for (size_t r = 0; r < 3; r++) {
    out[r] = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
  }
  return out;
}
/** Where a direction goes, without its length. */
inline Vector3 direction(const Matrix4& m, const Vector3& d) {
  Vector3 out{};
  for (size_t r = 0; r < 3; r++) out[r] = m[r] * d[0] + m[4 + r] * d[1] + m[8 + r] * d[2];
  return normalized(out);
}
inline Vector3 origin(const Matrix4& m) { return {m[12], m[13], m[14]}; }

/** Degrees around x, y and z, in this order. */
inline Quaternion turn(const Vector3& degrees) {
  const double cx = math::cosDegrees(degrees[0] / 2), sx = math::sinDegrees(degrees[0] / 2);
  const double cy = math::cosDegrees(degrees[1] / 2), sy = math::sinDegrees(degrees[1] / 2);
  const double cz = math::cosDegrees(degrees[2] / 2), sz = math::sinDegrees(degrees[2] / 2);
  return {sx * cy * cz + cx * sy * sz, cx * sy * cz - sx * cy * sz, cx * cy * sz + sx * sy * cz,
          cx * cy * cz - sx * sy * sz};
}

/** First `b`, then `a`. */
inline Quaternion multiply(const Quaternion& a, const Quaternion& b) {
  return {a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
          a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
          a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
          a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]};
}

/** From `a` (0) to `b` (1) the shorter way round. */
inline Quaternion blend(const Quaternion& a, Quaternion b, double t) {
  if (t <= 0) return a;
  double d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) {
    for (double& v : b) v = -v;
    d = -d;
  }
  double ka = 1 - t;
  double kb = t;
  if (d < 0.9995) {
    const double angle = math::atan2(std::sqrt(1 - d * d), d);
    const double s = math::sin(angle);
    ka = math::sin(ka * angle) / s;
    kb = math::sin(kb * angle) / s;
  }
  Quaternion out{};
  double sum = 0;
  for (size_t i = 0; i < 4; i++) {
    out[i] = a[i] * ka + b[i] * kb;
    sum += out[i] * out[i];
  }
  const double k = sum > 0 ? 1 / std::sqrt(sum) : 1;
  for (double& v : out) v *= k;
  return out;
}

inline Matrix4 compose(const Vector3& p, const Quaternion& q, const Vector3& s) {
  const auto [x, y, z, w] = q;
  return {(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + w * z) * s[0],
          2 * (x * z - w * y) * s[0],       0,
          2 * (x * y - w * z) * s[1],       (1 - 2 * (x * x + z * z)) * s[1],
          2 * (y * z + w * x) * s[1],       0,
          2 * (x * z + w * y) * s[2],       2 * (y * z - w * x) * s[2],
          (1 - 2 * (x * x + y * y)) * s[2], 0,
          p[0],                             p[1],
          p[2],                             1};
}

/** The place of something at `eye` that looks at `target` along its -z axis, y upward. */
inline Matrix4 looking(const Vector3& eye, const Vector3& target) {
  const Vector3 up{0, 1, 0};
  Vector3 z = minus(eye, target);
  if (dot(z, z) == 0) z = {0, 0, 1};
  z = normalized(z);
  Vector3 x = cross(up, z);
  if (dot(x, x) == 0) {
    // Straight up or down: a little aside.
    z[2] += 0.0001;
    z = normalized(z);
    x = cross(up, z);
  }
  x = normalized(x);
  const Vector3 y = cross(z, x);
  return {x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, eye[0], eye[1], eye[2], 1};
}

inline Matrix4 perspective(double fovDegrees, double aspect, double near, double far) {
  const double top = near * math::sinDegrees(fovDegrees / 2) / math::cosDegrees(fovDegrees / 2);
  const double right = top * aspect;
  return {near / right, 0, 0, 0, 0, near / top, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0,
          -2 * far * near / (far - near), 0};
}

inline Matrix4 orthographic(double left, double right, double bottom, double top, double near,
                            double far) {
  const double w = 1 / (right - left);
  const double h = 1 / (top - bottom);
  const double d = 1 / (far - near);
  return {2 * w, 0, 0, 0, 0, 2 * h, 0, 0, 0, 0, -2 * d, 0,
          -(right + left) * w, -(top + bottom) * h, -(far + near) * d, 1};
}

inline std::array<float, 16> floats(const Matrix4& m) {
  std::array<float, 16> out{};
  std::transform(m.begin(), m.end(), out.begin(), [](double v) { return static_cast<float>(v); });
  return out;
}

/** A box along the axes. */
struct Box3 {
  Vector3 min{1e300, 1e300, 1e300};
  Vector3 max{-1e300, -1e300, -1e300};

  bool empty() const { return max[0] < min[0]; }
  void add(const Vector3& p) {
    for (size_t i = 0; i < 3; i++) {
      min[i] = std::min(min[i], p[i]);
      max[i] = std::max(max[i], p[i]);
    }
  }
  Vector3 corner(size_t i) const {
    return {(i & 1) != 0 ? max[0] : min[0], (i & 2) != 0 ? max[1] : min[1],
            (i & 4) != 0 ? max[2] : min[2]};
  }
  /** Around this box after `m`. */
  Box3 moved(const Matrix4& m) const {
    Box3 out;
    if (empty()) return out;
    for (size_t i = 0; i < 8; i++) out.add(place(m, corner(i)));
    return out;
  }
};

}  // namespace artz::render
