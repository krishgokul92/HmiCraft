/** Reads the picture files an author imports. */
#pragma once

#include <string>

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

struct DecodedPicture {
  /** Why the file cannot be read; empty when it was. */
  std::string error;
  /**
   * The file says that its colors are not sRGB (ICC profile, cICP, or cHRM and gAMA). They are
   * taken as sRGB all the same.
   */
  bool otherColors = false;
  Pixels pixels;
};

/**
 * PNG and JPEG, upright as the EXIF data of a JPEG says. Alpha is not multiplied into the colors.
 * 16-bit channels are rounded to 8.
 */
DecodedPicture decodePicture(const uint8_t* bytes, size_t size);

/** True if colors of an ICC profile are so close to sRGB that nobody sees the difference. */
bool isSrgbProfile(const uint8_t* bytes, size_t size);

}  // namespace prepare
}  // namespace artz
