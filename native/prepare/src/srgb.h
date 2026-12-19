/** sRGB numbers and light, both from 0 to 1 (IEC 61966-2-1). */
#pragma once

#include "artz/math.h"

namespace artz {
namespace prepare {

inline double srgbToLinear(double x) {
  return x <= 0.04045 ? x / 12.92 : math::pow((x + 0.055) / 1.055, 2.4);
}
inline double linearToSrgb(double x) {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * math::pow(x, 1 / 2.4) - 0.055;
}

}  // namespace prepare
}  // namespace artz
