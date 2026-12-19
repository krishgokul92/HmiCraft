#pragma once
/** Reading ETC2 without a graphics chip: for systems whose graphics do not know the format. */
#include <cstddef>
#include <cstdint>

namespace artz::etc2 {

/** Bytes of the blocks of a picture. */
size_t sizeOf(uint32_t width, uint32_t height, bool alpha);

/** Fills width × height × 4 bytes, RGBA. `blocks` has `sizeOf` bytes. */
void decode(const uint8_t* blocks, uint32_t width, uint32_t height, bool alpha, uint8_t* pixels);

}  // namespace artz::etc2
