/**
 * Decides whether a picture may be compressed: measures what people would see of the damage.
 *
 * Damage hides in busy places and shows in calm ones, so every error is compared with what is
 * around it. Two kinds matter in user interfaces:
 *
 * - **Edges.** Small errors on the flat side of a sharp edge: dirt around letters and lines. A
 *   pixel counts when its error is larger than 3 steps of 255 plus half the calmest difference
 *   around it. The number that decides is that of the worst area of 64 × 64 pixels, so one small
 *   label in a large picture is enough.
 * - **Steps.** Blocks of 4 × 4 pixels that are a little too bright or too dark, in places that are
 *   smooth: color ramps get a grid. A place counts when the step between two blocks is larger
 *   than 2 % of the light there (with the reflections of a display in a car, 0.5 % of white).
 *   Dark ramps suffer most, because one step of sRGB is already 2 to 4 % there.
 *
 * The limits come from 25 photos and about 30 pictures of user interfaces: photos have up to 0.8 %
 * in the worst area, pictures with text and lines from 1.1 % to 8.8 %.
 */
#pragma once

#include "artz/prepare/pixels.h"

namespace artz {
namespace prepare {

struct Harm {
  /** Share of pixels with a visible error in the worst area, 0 to 1. */
  double edges = 0;
  /** Share of places with a visible step, 0 to 1. */
  double steps = 0;

  bool visible() const { return edges > 0.01 || steps > 0.02; }
};

/**
 * `color`: the numbers are sRGB colors. Otherwise (normals, roughness) every channel counts the
 * same, and a step of 1 of 255 in a smooth place counts as visible.
 */
Harm measureHarm(const Pixels& exact, const Pixels& compressed, bool color, bool premultiplied);

}  // namespace prepare
}  // namespace artz
