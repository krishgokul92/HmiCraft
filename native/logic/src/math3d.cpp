#include "artz/logic/math3d.h"

#include <cmath>
#include <limits>

#include "artz/math.h"

namespace artz::logic {

namespace {

constexpr double kPi = 3.141592653589793;
const double kDeg = kPi / 180;
constexpr double kInf = std::numeric_limits<double>::infinity();

using Mat3 = std::array<double, 9>;

Mat3 rotationXYZ(const Vec3& deg) {
  const double a = math::cos(deg[0] * kDeg);
  const double b = math::sin(deg[0] * kDeg);
  const double c = math::cos(deg[1] * kDeg);
  const double d = math::sin(deg[1] * kDeg);
  const double e = math::cos(deg[2] * kDeg);
  const double f = math::sin(deg[2] * kDeg);
  const double ae = a * e;
  const double af = a * f;
  const double be = b * e;
  const double bf = b * f;
  return {c * e, af + be * d, bf - ae * d, -c * f, ae - bf * d, be + af * d, d, -b * c, a * c};
}

Mat4 composeRS(const Mat3& r, const Vec3& p, const Vec3& s) {
  return {r[0] * s[0], r[1] * s[0], r[2] * s[0], 0, r[3] * s[1], r[4] * s[1], r[5] * s[1], 0,
          r[6] * s[2], r[7] * s[2], r[8] * s[2], 0, p[0],        p[1],        p[2],        1};
}

Vec3 sub(const Vec3& a, const Vec3& b) { return {a[0] - b[0], a[1] - b[1], a[2] - b[2]}; }

Vec3 cross(const Vec3& a, const Vec3& b) {
  return {a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]};
}

double length(const Vec3& a) { return std::sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }

Vec3 normalize(const Vec3& a) {
  const double l = length(a);
  return l == 0 ? Vec3{0, 0, 0} : Vec3{a[0] / l, a[1] / l, a[2] / l};
}

Mat3 rotationOf(const Mat4& m) {
  Mat3 out{};
  for (int c = 0; c < 3; c++) {
    const Vec3 col = {m[c * 4], m[c * 4 + 1], m[c * 4 + 2]};
    const double l = length(col);
    const double s = l == 0 ? 0 : 1 / l;
    out[c * 3] = col[0] * s;
    out[c * 3 + 1] = col[1] * s;
    out[c * 3 + 2] = col[2] * s;
  }
  return out;
}

Mat3 mul3(const Mat3& a, const Mat3& b) {
  Mat3 out{};
  for (int col = 0; col < 3; col++) {
    for (int row = 0; row < 3; row++) {
      double sum = 0;
      for (int k = 0; k < 3; k++) sum += a[k * 3 + row] * b[col * 3 + k];
      out[col * 3 + row] = sum;
    }
  }
  return out;
}

Mat3 transpose3(const Mat3& r) { return {r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]}; }

}  // namespace

const Mat4 kIdentity4 = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};

Mat4 composeTransform(const Transform3D& t) {
  return composeRS(rotationXYZ(t.rotation), t.position, t.scale);
}

Mat4 multiply4(const Mat4& a, const Mat4& b) {
  Mat4 out{};
  for (int col = 0; col < 4; col++) {
    for (int row = 0; row < 4; row++) {
      double sum = 0;
      for (int k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

bool invert4(const Mat4& m, Mat4* out) {
  const double n11 = m[0], n21 = m[1], n31 = m[2], n41 = m[3];
  const double n12 = m[4], n22 = m[5], n32 = m[6], n42 = m[7];
  const double n13 = m[8], n23 = m[9], n33 = m[10], n43 = m[11];
  const double n14 = m[12], n24 = m[13], n34 = m[14], n44 = m[15];
  const double t11 =
      n23 * n34 * n42 - n24 * n33 * n42 + n24 * n32 * n43 - n22 * n34 * n43 - n23 * n32 * n44 + n22 * n33 * n44;
  const double t12 =
      n14 * n33 * n42 - n13 * n34 * n42 - n14 * n32 * n43 + n12 * n34 * n43 + n13 * n32 * n44 - n12 * n33 * n44;
  const double t13 =
      n13 * n24 * n42 - n14 * n23 * n42 + n14 * n22 * n43 - n12 * n24 * n43 - n13 * n22 * n44 + n12 * n23 * n44;
  const double t14 =
      n14 * n23 * n32 - n13 * n24 * n32 - n14 * n22 * n33 + n12 * n24 * n33 + n13 * n22 * n34 - n12 * n23 * n34;
  const double det = n11 * t11 + n21 * t12 + n31 * t13 + n41 * t14;
  if (det == 0 || !std::isfinite(det)) return false;
  const double d = 1 / det;
  *out = {
      t11 * d,
      (n24 * n33 * n41 - n23 * n34 * n41 - n24 * n31 * n43 + n21 * n34 * n43 + n23 * n31 * n44 - n21 * n33 * n44) * d,
      (n22 * n34 * n41 - n24 * n32 * n41 + n24 * n31 * n42 - n21 * n34 * n42 - n22 * n31 * n44 + n21 * n32 * n44) * d,
      (n23 * n32 * n41 - n22 * n33 * n41 - n23 * n31 * n42 + n21 * n33 * n42 + n22 * n31 * n43 - n21 * n32 * n43) * d,
      t12 * d,
      (n13 * n34 * n41 - n14 * n33 * n41 + n14 * n31 * n43 - n11 * n34 * n43 - n13 * n31 * n44 + n11 * n33 * n44) * d,
      (n14 * n32 * n41 - n12 * n34 * n41 - n14 * n31 * n42 + n11 * n34 * n42 + n12 * n31 * n44 - n11 * n32 * n44) * d,
      (n12 * n33 * n41 - n13 * n32 * n41 + n13 * n31 * n42 - n11 * n33 * n42 - n12 * n31 * n43 + n11 * n32 * n43) * d,
      t13 * d,
      (n14 * n23 * n41 - n13 * n24 * n41 - n14 * n21 * n43 + n11 * n24 * n43 + n13 * n21 * n44 - n11 * n23 * n44) * d,
      (n12 * n24 * n41 - n14 * n22 * n41 + n14 * n21 * n42 - n11 * n24 * n42 - n12 * n21 * n44 + n11 * n22 * n44) * d,
      (n13 * n22 * n41 - n12 * n23 * n41 - n13 * n21 * n42 + n11 * n23 * n42 + n12 * n21 * n43 - n11 * n22 * n43) * d,
      t14 * d,
      (n13 * n24 * n31 - n14 * n23 * n31 + n14 * n21 * n33 - n11 * n24 * n33 - n13 * n21 * n34 + n11 * n23 * n34) * d,
      (n14 * n22 * n31 - n12 * n24 * n31 - n14 * n21 * n32 + n11 * n24 * n32 + n12 * n21 * n34 - n11 * n22 * n34) * d,
      (n12 * n23 * n31 - n13 * n22 * n31 + n13 * n21 * n32 - n11 * n23 * n32 - n12 * n21 * n33 + n11 * n22 * n33) * d,
  };
  return true;
}

Vec3 applyPoint(const Mat4& m, const Vec3& p) {
  const double x = p[0];
  const double y = p[1];
  const double z = p[2];
  const double w = m[3] * x + m[7] * y + m[11] * z + m[15];
  const double iw = w == 0 ? 1 : 1 / w;
  return {(m[0] * x + m[4] * y + m[8] * z + m[12]) * iw, (m[1] * x + m[5] * y + m[9] * z + m[13]) * iw,
          (m[2] * x + m[6] * y + m[10] * z + m[14]) * iw};
}

Vec3 positionOf(const Mat4& m) { return {m[12], m[13], m[14]}; }

std::array<double, 9> lookAtRotation(const Vec3& eye, const Vec3& target, const Vec3& up) {
  Vec3 z = sub(eye, target);
  if (length(z) == 0) z = {0, 0, 1};
  z = normalize(z);
  Vec3 x = cross(up, z);
  if (length(x) == 0) {
    if (std::fabs(up[2]) == 1) z = normalize({z[0] + 0.0001, z[1], z[2]});
    else z = normalize({z[0], z[1], z[2] + 0.0001});
    x = cross(up, z);
  }
  x = normalize(x);
  const Vec3 y = cross(z, x);
  return {x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]};
}

Mat4 lookAtWorld(const Mat4& parentWorld, const Transform3D& t, const Vec3& target) {
  const Vec3 eye = applyPoint(parentWorld, t.position);
  const Vec3 at = applyPoint(parentWorld, target);
  const Mat3 world = lookAtRotation(eye, at);
  const Mat3 local = mul3(transpose3(rotationOf(parentWorld)), world);
  return multiply4(parentWorld, composeRS(local, t.position, t.scale));
}

Mat4 editorCameraWorld(const Vec3& position, const Vec3& target) {
  return composeRS(lookAtRotation(position, target), position, {1, 1, 1});
}

Mat4 perspective(double fovDeg, double aspect, double near, double far) {
  const double top = near * math::tan(kDeg * 0.5 * fovDeg);
  const double height = 2 * top;
  const double width = aspect * height;
  const double left = -0.5 * width;
  const double right = left + width;
  const double bottom = top - height;
  const double x = (2 * near) / (right - left);
  const double y = (2 * near) / (top - bottom);
  const double a = (right + left) / (right - left);
  const double b = (top + bottom) / (top - bottom);
  const double c = -(far + near) / (far - near);
  const double d = (-2 * far * near) / (far - near);
  return {x, 0, 0, 0, 0, y, 0, 0, a, b, c, -1, 0, 0, d, 0};
}

Mat4 orthographic(double height, double aspect, double near, double far) {
  const double top = height / 2;
  const double bottom = -top;
  const double right = top * aspect;
  const double left = -right;
  const double w = 1 / (right - left);
  const double h = 1 / (top - bottom);
  const double p = 1 / (far - near);
  const double x = (right + left) * w;
  const double y = (top + bottom) * h;
  const double z = (far + near) * p;
  return {2 * w, 0, 0, 0, 0, 2 * h, 0, 0, 0, 0, -2 * p, 0, -x, -y, -z, 1};
}

bool rayFromNdc(const Mat4& view, const Mat4& projection, double ndcX, double ndcY, Ray3D* out) {
  Mat4 inv;
  if (!invert4(multiply4(projection, view), &inv)) return false;
  const Vec3 near = applyPoint(inv, {ndcX, ndcY, -1});
  const Vec3 far = applyPoint(inv, {ndcX, ndcY, 1});
  const Vec3 dir = normalize(sub(far, near));
  if (length(dir) == 0) return false;
  out->origin = near;
  out->direction = dir;
  return true;
}

Bounds3D transformBox(const Mat4& m, const Vec3& min, const Vec3& max) {
  Bounds3D out;
  out.min = {kInf, kInf, kInf};
  out.max = {-kInf, -kInf, -kInf};
  for (int i = 0; i < 8; i++) {
    const Vec3 p = applyPoint(m, {(i & 1) != 0 ? max[0] : min[0], (i & 2) != 0 ? max[1] : min[1],
                                  (i & 4) != 0 ? max[2] : min[2]});
    for (int k = 0; k < 3; k++) {
      out.min[k] = math::min(out.min[k], p[k]);
      out.max[k] = math::max(out.max[k], p[k]);
    }
  }
  return out;
}

bool unionBoxes(const std::vector<Bounds3D>& boxes, Bounds3D* out) {
  if (boxes.empty()) return false;
  out->min = {kInf, kInf, kInf};
  out->max = {-kInf, -kInf, -kInf};
  for (const Bounds3D& b : boxes) {
    for (int k = 0; k < 3; k++) {
      out->min[k] = math::min(out->min[k], b.min[k]);
      out->max[k] = math::max(out->max[k], b.max[k]);
    }
  }
  return true;
}

bool rayBox(const Ray3D& ray, const Bounds3D& box, double* distance) {
  double tMin = -kInf;
  double tMax = kInf;
  for (int k = 0; k < 3; k++) {
    const double o = ray.origin[k];
    const double d = ray.direction[k];
    const double lo = box.min[k];
    const double hi = box.max[k];
    if (d == 0) {
      if (o < lo || o > hi) return false;
      continue;
    }
    double t1 = (lo - o) / d;
    double t2 = (hi - o) / d;
    if (t1 > t2) std::swap(t1, t2);
    tMin = math::max(tMin, t1);
    tMax = math::min(tMax, t2);
    if (tMin > tMax) return false;
  }
  if (tMax < 0) return false;
  *distance = math::max(0, tMin);
  return true;
}

double jsHypot(const double* values, int count) {
  double max = 0;
  bool nan = false;
  for (int i = 0; i < count; i++) {
    const double v = std::fabs(values[i]);
    if (std::isnan(v)) nan = true;
    else if (v > max) max = v;
  }
  if (max == kInf) return kInf;
  if (nan) return std::numeric_limits<double>::quiet_NaN();
  if (max == 0) return 0;
  double sum = 0;
  double compensation = 0;
  for (int i = 0; i < count; i++) {
    const double n = std::fabs(values[i]) / max;
    const double summand = n * n - compensation;
    const double preliminary = sum + summand;
    compensation = (preliminary - sum) - summand;
    sum = preliminary;
  }
  return std::sqrt(sum) * max;
}

double jsRound(double x) {
  if (!std::isfinite(x)) return x;
  const double r = std::floor(x);
  return x - r >= 0.5 ? r + 1 : r;
}

}  // namespace artz::logic
