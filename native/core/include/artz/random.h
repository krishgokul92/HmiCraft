/**
 * `random()` gives the same sequence in every session with the same seed (06 § 6.5). The
 * evaluator asks its host for each draw; a host makes it with `randomDraw`.
 */
#pragma once

#include <cstdint>

#include "artz/text.h"

namespace artz {

/** FNV-1a with 32 bits over the UTF-8 form of the text. */
uint32_t fnv1a32(Text text);

/** The first number in [0, 1) that mulberry32 gives for a seed. */
double mulberry32(uint32_t seed);

/**
 * One draw. `ownerPath` is the global path of the node or instance, `site` the property or place
 * of the expression, `callIndex` counts the calls within it, and `evaluationCount` how often it
 * was evaluated before.
 */
double randomDraw(Text sessionSeed, Text ownerPath, Text site, uint32_t callIndex,
                  uint32_t evaluationCount);

}  // namespace artz
