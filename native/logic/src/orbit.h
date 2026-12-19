/**
 * The orbit camera (02 § 2.14.3, P1) as `packages/runtime-core/src/orbit.ts` computes it: a
 * camera on a sphere around its target, moved by drags (angles), pinches and the wheel (zoom),
 * pans, inertia and auto-rotation, within the configured limits.
 */
#pragma once
#include "artz/logic/math3d.h"
#include "artz/value.h"

namespace artz::logic {

constexpr double kOrbitInertiaTau = 325;
constexpr double kOrbitMinSpeed = 0.02;
constexpr double kWheelBase = 0.95;

struct OrbitConfig {
  bool hasMinDistance = false, hasMaxDistance = false;
  double minDistance = 0, maxDistance = 0;
  double minPolar = 0, maxPolar = 180;
  bool hasMinAzimuth = false, hasMaxAzimuth = false;
  double minAzimuth = 0, maxAzimuth = 0;
  bool enablePan = false;
  double autoRotateSpeed = 0;
  bool inertia = true;
};

OrbitConfig orbitConfig(const Value& raw);

struct Spherical {
  double radius = 0;
  /** Degrees from +Y. */
  double polar = 90;
  /** Degrees around +Y, 0 at +Z. */
  double azimuth = 0;
};

struct OrbitPose {
  Vec3 position = {0, 0, 0};
  Vec3 target = {0, 0, 0};
  /** Orthographic cameras: their height; else none. */
  bool hasOrthoHeight = false;
  double orthoHeight = 0;
};

struct CameraView : OrbitPose {
  double fov = 45;
};

Spherical toSpherical(const Vec3& position, const Vec3& pivot);
Vec3 fromSpherical(const Spherical& s, const Vec3& pivot);
double clampAzimuth(double azimuth, const OrbitConfig& cfg, double ref);
Spherical clampSpherical(const Spherical& s, const OrbitConfig& cfg, double ref);
/** Degrees of azimuth and polar angle for a drag of (dx, dy) px in a view `h` px high. */
void dragAngles(double dx, double dy, double h, double* da, double* dp);
double orbitReach(double tau);
/** Local time the inertia of a release at `speed` px/ms stops at, or false (too slow). */
bool inertiaEnd(double speed, double* end);
double wheelFactor(double dy);
Vec3 orbitBy(const Spherical& start, const Vec3& pivot, double dAzimuth, double dPolar, const OrbitConfig& cfg);
OrbitPose zoomBy(const OrbitPose& start, double factor, const OrbitConfig& cfg);
OrbitPose panBy(const CameraView& start, double dx, double dy, double h);

}  // namespace artz::logic
