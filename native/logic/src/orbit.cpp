#include "orbit.h"

#include <cmath>

#include "artz/math.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr double kPi = 3.141592653589793;
const double kDeg = 180 / kPi;
constexpr double kPoleEps = 1e-4;
constexpr double kMinRadius = 1e-6;

bool finiteField(const Value& raw, const char* key, double* out) {
  const Value* v = raw.isObject() ? field(raw, key) : nullptr;
  if (v == nullptr || !v->isNumber() || !std::isfinite(v->asNumber())) return false;
  *out = v->asNumber();
  return true;
}

}  // namespace

OrbitConfig orbitConfig(const Value& raw) {
  OrbitConfig c;
  c.hasMinDistance = finiteField(raw, "minDistance", &c.minDistance);
  c.hasMaxDistance = finiteField(raw, "maxDistance", &c.maxDistance);
  if (!finiteField(raw, "minPolar", &c.minPolar)) c.minPolar = 0;
  if (!finiteField(raw, "maxPolar", &c.maxPolar)) c.maxPolar = 180;
  c.hasMinAzimuth = finiteField(raw, "minAzimuth", &c.minAzimuth);
  c.hasMaxAzimuth = finiteField(raw, "maxAzimuth", &c.maxAzimuth);
  const Value* pan = raw.isObject() ? field(raw, "enablePan") : nullptr;
  c.enablePan = pan != nullptr && pan->isBoolean() && pan->asBoolean();
  if (!finiteField(raw, "autoRotateSpeed", &c.autoRotateSpeed)) c.autoRotateSpeed = 0;
  const Value* inertia = raw.isObject() ? field(raw, "inertia") : nullptr;
  c.inertia = !(inertia != nullptr && inertia->isBoolean() && !inertia->asBoolean());
  return c;
}

Spherical toSpherical(const Vec3& position, const Vec3& pivot) {
  const double x = position[0] - pivot[0];
  const double y = position[1] - pivot[1];
  const double z = position[2] - pivot[2];
  const double radius = std::sqrt(x * x + y * y + z * z);
  if (radius == 0) return {0, 90, 0};
  return {radius, math::acos(math::min(1, math::max(-1, y / radius))) * kDeg, math::atan2(x, z) * kDeg};
}

Vec3 fromSpherical(const Spherical& s, const Vec3& pivot) {
  const double p = s.polar / kDeg;
  const double a = s.azimuth / kDeg;
  const double sinP = math::sin(p);
  return {pivot[0] + s.radius * sinP * math::sin(a), pivot[1] + s.radius * math::cos(p),
          pivot[2] + s.radius * sinP * math::cos(a)};
}

double clampAzimuth(double azimuth, const OrbitConfig& cfg, double ref) {
  if (!cfg.hasMinAzimuth || !cfg.hasMaxAzimuth) return azimuth;
  const double lo = cfg.minAzimuth;
  double hi = cfg.maxAzimuth;
  if (hi < lo) hi += 360 * std::ceil((lo - hi) / 360);
  if (hi - lo >= 360) return azimuth;
  const double k = jsRound((ref - (lo + hi) / 2) / 360);
  return math::min(hi + 360 * k, math::max(lo + 360 * k, azimuth));
}

Spherical clampSpherical(const Spherical& s, const OrbitConfig& cfg, double ref) {
  const double azimuth = clampAzimuth(s.azimuth, cfg, ref);
  const double lo = math::max(kPoleEps, math::min(cfg.minPolar, cfg.maxPolar));
  const double hi = math::min(180 - kPoleEps, math::max(cfg.minPolar, cfg.maxPolar));
  const double polar = math::min(hi, math::max(lo, s.polar));
  double radius = s.radius;
  if (cfg.hasMinDistance) radius = math::max(cfg.minDistance, radius);
  if (cfg.hasMaxDistance) radius = math::min(cfg.maxDistance, radius);
  return {math::max(kMinRadius, radius), polar, azimuth};
}

void dragAngles(double dx, double dy, double h, double* da, double* dp) {
  if (!(h > 0)) {
    *da = 0;
    *dp = 0;
    return;
  }
  *da = (-360 * dx) / h;
  *dp = (-360 * dy) / h;
}

double orbitReach(double tau) { return kOrbitInertiaTau * (1 - math::exp(-tau / kOrbitInertiaTau)); }

bool inertiaEnd(double speed, double* end) {
  if (!(speed >= kOrbitMinSpeed)) return false;
  *end = kOrbitInertiaTau * math::log(speed / kOrbitMinSpeed);
  return true;
}

double wheelFactor(double dy) { return math::pow(kWheelBase, -dy / 100); }

Vec3 orbitBy(const Spherical& start, const Vec3& pivot, double dAzimuth, double dPolar, const OrbitConfig& cfg) {
  const Spherical s =
      clampSpherical({start.radius, start.polar + dPolar, start.azimuth + dAzimuth}, cfg, start.azimuth);
  return fromSpherical(s, pivot);
}

OrbitPose zoomBy(const OrbitPose& start, double factor, const OrbitConfig& cfg) {
  if (!(factor > 0) || !std::isfinite(factor)) return start;
  OrbitPose out = start;
  if (start.hasOrthoHeight) {
    out.orthoHeight = math::max(kMinRadius, start.orthoHeight * factor);
    return out;
  }
  const Spherical s = toSpherical(start.position, start.target);
  const Spherical z = clampSpherical({s.radius * factor, s.polar, s.azimuth}, cfg, s.azimuth);
  out.position = fromSpherical(z, start.target);
  return out;
}

OrbitPose panBy(const CameraView& start, double dx, double dy, double h) {
  if (!(h > 0)) return start;
  const Vec3 off = {start.position[0] - start.target[0], start.position[1] - start.target[1],
                    start.position[2] - start.target[2]};
  const double dist = jsHypot(off[0], off[1], off[2]);
  if (dist == 0) return start;
  const double perPx = start.hasOrthoHeight ? start.orthoHeight / h
                                            : (2 * dist * math::tan(start.fov / 2 / kDeg)) / h;
  const Vec3 fwd = {-off[0] / dist, -off[1] / dist, -off[2] / dist};
  Vec3 right = {-fwd[2], 0, fwd[0]};
  const double rl = jsHypot(right[0], right[2]);
  right = rl == 0 ? Vec3{1, 0, 0} : Vec3{right[0] / rl, 0, right[2] / rl};
  const Vec3 up = {right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2],
                   right[0] * fwd[1] - right[1] * fwd[0]};
  const double mx = -dx * perPx;
  const double my = dy * perPx;
  const Vec3 d = {right[0] * mx + up[0] * my, right[1] * mx + up[1] * my, right[2] * mx + up[2] * my};
  OrbitPose out;
  out.position = {start.position[0] + d[0], start.position[1] + d[1], start.position[2] + d[2]};
  out.target = {start.target[0] + d[0], start.target[1] + d[1], start.target[2] + d[2]};
  out.hasOrthoHeight = start.hasOrthoHeight;
  out.orthoHeight = start.orthoHeight;
  return out;
}

}  // namespace artz::logic
