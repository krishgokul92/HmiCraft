/** Colors (06 § 6.5): `#RRGGBBAA` strings, mixed and lightened in OKLab. */
#pragma once

#include "artz/value.h"

namespace artz {

/** Channels from 0 to 255. */
struct Rgba {
  double r;
  double g;
  double b;
  double a;
};

/** Reads `#RGB`, `#RRGGBB` or `#RRGGBBAA` in any case. False if it is none of them. */
bool parseColor(Text text, Rgba* color);

/** `#RRGGBBAA` in upper case; channels are limited and rounded to 0 to 255. */
Value formatColor(const Rgba& color);

/** `mix(c1, c2, t)`, with `t` limited to 0 to 1 and a linear alpha. */
Value mixColors(const Rgba& c1, const Rgba& c2, double t);

/** `lighten` and `darken`: adds `delta` to the lightness. */
Value shiftLightness(const Rgba& color, double delta);

/** `withAlpha(c, alpha)`, with `alpha` limited to 0 to 1. */
Value colorWithAlpha(const Rgba& color, double alpha);

}  // namespace artz
