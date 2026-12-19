/**
 * 3D math of the player (`packages/runtime-core/src/math3d.ts`): column-major 4×4 matrices, the
 * transforms of 3D nodes (02 § 2.14.2), cameras, rays and boxes for picking (05 § 5.7.1). The
 * results equal the TypeScript ones bit for bit (the same operations in the same order, with the
 * JavaScript-equal `artz::math` functions).
 */
#pragma once
#include <array>
#include <vector>

namespace artz::logic {

using Vec3 = std::array<double, 3>;
/** Column-major, like WebGL: element (row, col) at `col * 4 + row`. */
using Mat4 = std::array<double, 16>;

extern const Mat4 kIdentity4;

/** A local transform: position (m), rotation (degrees, X then Y then Z), scale. */
struct Transform3D {
  Vec3 position = {0, 0, 0};
  Vec3 rotation = {0, 0, 0};
  Vec3 scale = {1, 1, 1};
};

struct Ray3D {
  Vec3 origin = {0, 0, 0};
  /** Unit length. */
  Vec3 direction = {0, 0, 1};
};

struct Bounds3D {
  Vec3 min = {0, 0, 0};
  Vec3 max = {0, 0, 0};
};

Mat4 composeTransform(const Transform3D& t);
/** `a × b`. */
Mat4 multiply4(const Mat4& a, const Mat4& b);
/** False if `m` cannot be inverted. */
bool invert4(const Mat4& m, Mat4* out);
/** A point through `m`, with the perspective divide. */
Vec3 applyPoint(const Mat4& m, const Vec3& p);
Vec3 positionOf(const Mat4& m);
/** A rotation (3×3, column-major) whose −Z looks from `eye` at `target`. */
std::array<double, 9> lookAtRotation(const Vec3& eye, const Vec3& target, const Vec3& up = {0, 1, 0});
/** World matrix of a node at `t` in `parentWorld` looking at `target` (parent space). */
Mat4 lookAtWorld(const Mat4& parentWorld, const Transform3D& t, const Vec3& target);
Mat4 editorCameraWorld(const Vec3& position, const Vec3& target);
/** Projections as three.js makes them (`PerspectiveCamera`, `OrthographicCamera`). */
Mat4 perspective(double fovDeg, double aspect, double near, double far);
Mat4 orthographic(double height, double aspect, double near, double far);
/** The ray through a point in normalized device coordinates; false for a degenerate view. */
bool rayFromNdc(const Mat4& view, const Mat4& projection, double ndcX, double ndcY, Ray3D* out);
/** The axis-aligned box of a box's 8 corners through `m`. */
Bounds3D transformBox(const Mat4& m, const Vec3& min, const Vec3& max);
/** False for no boxes. */
bool unionBoxes(const std::vector<Bounds3D>& boxes, Bounds3D* out);
/** Distance along the ray to the box (0 inside), or false if it misses. */
bool rayBox(const Ray3D& ray, const Bounds3D& box, double* distance);
/** `Math.hypot` as V8 computes it (scaled, with Kahan summation). */
double jsHypot(const double* values, int count);
inline double jsHypot(double a, double b) {
  const double v[2] = {a, b};
  return jsHypot(v, 2);
}
inline double jsHypot(double a, double b, double c) {
  const double v[3] = {a, b, c};
  return jsHypot(v, 3);
}
/** `Math.round`: the nearest integer, halves up. */
double jsRound(double x);

}  // namespace artz::logic
