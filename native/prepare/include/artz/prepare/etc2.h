/**
 * The compressed texture formats that every graphics chip with OpenGL ES 3.0 reads: ETC2 RGB8
 * (8 bytes for 4 × 4 pixels) and ETC2 RGBA8 with EAC alpha (16 bytes).
 *
 * Written from the descriptions in the OpenGL ES 3.0 specification (appendix C) and the Khronos
 * Data Format specification (chapters on ETC1, ETC2 and EAC); no code of other encoders.
 */
#pragma once

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

struct Etc2Options {
  bool alpha = false;
  /** Errors count as the eye sees them. Otherwise all channels count the same. */
  bool color = true;
  /** Colors are multiplied by alpha, so they also count where alpha is 0. */
  bool premultiplied = false;
};

/** Rows and columns that are missing in the last blocks repeat the edge. */
Bytes encodeEtc2(const Pixels& pixels, const Etc2Options& options);

/** What a graphics chip makes of it, for tests and for measuring the error. */
Pixels decodeEtc2(const Bytes& blocks, uint32_t width, uint32_t height, bool alpha);

}  // namespace prepare
}  // namespace artz
