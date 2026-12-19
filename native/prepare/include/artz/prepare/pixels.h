/** Pixels on the author's computer. This code is not part of the engine (12 § 12.1). */
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace artz {
namespace prepare {

using Bytes = std::vector<uint8_t>;

/** RGBA, 8 bits each, the top row first. */
struct Pixels {
  uint32_t width = 0;
  uint32_t height = 0;
  Bytes data;
};

inline bool isOpaque(const Pixels& p) {
  for (size_t i = 3; i < p.data.size(); i += 4) {
    if (p.data[i] != 255) return false;
  }
  return true;
}

}  // namespace prepare
}  // namespace artz
