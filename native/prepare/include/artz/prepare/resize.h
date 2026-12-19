/**
 * Smaller versions of a picture: one size for `maxSize`, and the levels for drawing it small.
 *
 * Colors are averaged as light, not as the sRGB numbers of the file, and weighted by alpha, so
 * thin bright lines keep their brightness and transparent pixels do not bleed into the edges.
 */
#pragma once

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

struct ResizeOptions {
  /** The numbers are sRGB colors. Otherwise every channel is averaged as it is. */
  bool color = true;
  /** Plain numbers that are directions: they get the length 1 again. */
  bool normals = false;
  /** Longest side, 0 for any. */
  uint32_t maxSize = 0;
  bool mipmaps = false;
  /** Multiply the colors by alpha (in sRGB numbers, as 2D drawing expects them). */
  bool premultiply = false;
};

/** The picture and, with `mipmaps`, its smaller levels down to 1 × 1. */
std::vector<Pixels> makeLevels(const Pixels& picture, const ResizeOptions& options);

}  // namespace prepare
}  // namespace artz
