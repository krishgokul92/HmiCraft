#pragma once
/** Uses everything in a package, as the engine would. */
#include <string>
#include <vector>

#include "artz/package.h"

namespace proof {

/** Arguments that a message is filled with, the same ones as in package-proof.mts. */
std::vector<artz::Value> sampleArguments(const artz::Package& package, artz::PackedCursor message);

/**
 * Runs every expression and reads every font, picture, model, light and table. Returns what is
 * wrong with the first one that cannot be used, or nothing.
 */
std::string useEverything(const artz::Package& package);

}  // namespace proof
