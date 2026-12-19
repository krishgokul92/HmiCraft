// The player's 3D math gives the last digit today's TypeScript player gives (`math3d.ts`).
#include <doctest.h>

#include <cstdint>
#include <cstring>

#include "artz/logic/math3d.h"

namespace {

uint64_t bits(double x) {
  uint64_t b;
  std::memcpy(&b, &x, sizeof b);
  return b;
}

}  // namespace

TEST_CASE("Math.hypot and Math.round as V8 computes them") {
  // Node 24, as bit patterns.
  CHECK(bits(artz::logic::jsHypot(0.1, 0.2, 0.3)) == 0x3fd7f254dab9cc3bull);
  CHECK(bits(artz::logic::jsHypot(1e-3, 7.25)) == 0x401d000004a0d18cull);
  CHECK(artz::logic::jsHypot(3, 4) == 5);
  CHECK(artz::logic::jsRound(2.5) == 3);
  CHECK(artz::logic::jsRound(-2.5) == -2);
  CHECK(artz::logic::jsRound(0.49999999999999994) == 0);
}

TEST_CASE("Camera matrices and rays") {
  // three.js perspective: fov 45, aspect 2, near 0.1, far 1000.
  const artz::logic::Mat4 p = artz::logic::perspective(45, 2, 0.1, 1000);
  CHECK(bits(p[0]) == 0x3ff3504f333f9de7ull);
  CHECK(p[11] == -1);
  // A camera at (0, 0, 5) looking at the origin; the ray through the center hits a unit cube at 4.5.
  const artz::logic::Mat4 world = artz::logic::editorCameraWorld({0, 0, 5}, {0, 0, 0});
  artz::logic::Mat4 view;
  REQUIRE(artz::logic::invert4(world, &view));
  artz::logic::Ray3D ray;
  REQUIRE(artz::logic::rayFromNdc(view, p, 0, 0, &ray));
  artz::logic::Bounds3D box;
  box.min = {-0.5, -0.5, -0.5};
  box.max = {0.5, 0.5, 0.5};
  double d = 0;
  REQUIRE(artz::logic::rayBox(ray, box, &d));
  CHECK(d == doctest::Approx(4.4).epsilon(1e-9));
  artz::logic::Transform3D t;
  t.rotation = {0, 90, 0};
  const artz::logic::Bounds3D turned =
      artz::logic::transformBox(artz::logic::composeTransform(t), {0, 0, 0}, {1, 1, 2});
  CHECK(turned.max[0] == doctest::Approx(2));
}
