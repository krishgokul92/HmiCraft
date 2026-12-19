/** Calculates environment light ahead (12 § 12.11). */
#pragma once

#include <string>

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

/** Linear light all around, 360° × 180°, the top row first. */
struct Panorama {
  uint32_t width = 0;
  uint32_t height = 0;
  /** 3 (RGB) or 4; a fourth channel is not used. */
  uint32_t channels = 3;
  std::vector<float> data;
};

/**
 * Six square pictures of linear light in the order and orientation of cube map files (KTX2):
 * +X, -X, +Y, -Y, +Z, -Z, the top row first.
 */
struct CubePicture {
  uint32_t side = 0;
  uint32_t channels = 3;
  std::vector<float> data;
};

struct DecodedPanorama {
  /** Why the file cannot be read; empty when it was. */
  std::string error;
  Panorama panorama;
};

/** Reads a Radiance `.hdr` file with RGBE colors: run-length coded in the old or the new way, or
 * not at all, in all eight orientations. */
DecodedPanorama decodeRadiance(const uint8_t* bytes, size_t size);

/** A complete `LITE` section (artz/environment.h). */
Bytes prepareEnvironment(const Panorama& panorama, bool background);
Bytes prepareEnvironment(const CubePicture& cube, bool background);

/** Three numbers as RGB9_E5, rounded to the nearest one. */
uint32_t packRgb9e5(float r, float g, float b);

}  // namespace prepare
}  // namespace artz
