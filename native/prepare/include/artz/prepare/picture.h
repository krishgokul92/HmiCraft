/** Makes the `PICT` sections of a package (artz/picture.h). */
#pragma once

#include "artz/picture.h"
#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

enum class Compression : uint8_t {
  kExact,
  kEtc2,
  /** ETC2 if nobody sees the difference (artz/prepare/harm.h), else exact. */
  kAuto
};

struct PictureOptions {
  /** The numbers are sRGB colors. Otherwise they are normals, roughness and the like. */
  bool color = true;
  /** Plain numbers that are directions: smaller levels get the length 1 again. */
  bool normals = false;
  bool mipmaps = false;
  /** Longest side, 0 for any. */
  uint32_t maxSize = 0;
  Compression compression = Compression::kExact;
  /** Multiply the colors by alpha. */
  bool premultiply = false;
  /**
   * The colors are multiplied by alpha already, as the file says (`premultiplied: false` in its
   * settings, 02 § 2.12): they stay as they are, and may be brighter than alpha allows (light that
   * is added). Smaller levels average the numbers, as a graphics chip does. Wins over `premultiply`.
   */
  bool multiplied = false;
};

struct PreparedPicture {
  Bytes section;
  uint32_t width = 0;
  uint32_t height = 0;
  uint32_t levels = 0;
  PictureFormat format = PictureFormat::kExact;
  bool opaque = false;
};

/** `pixels`: both sides from 1 to `kMaxPictureSide`. */
PreparedPicture preparePicture(const Pixels& pixels, const PictureOptions& options);

}  // namespace prepare
}  // namespace artz
