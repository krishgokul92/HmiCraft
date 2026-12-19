/** Writes exact pictures; artz/picture.h describes the format and reads them. */
#pragma once

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

/** One level. `opaque`: alpha is 255 everywhere and is not stored. */
Bytes encodeExact(const Pixels& pixels, bool opaque);

}  // namespace prepare
}  // namespace artz
