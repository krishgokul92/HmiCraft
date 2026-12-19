/**
 * Environment light of a package (12 § 12.11): a cube map whose levels are blurred ahead for
 * rougher and rougher surfaces, and the same surroundings sharp for drawing them behind a scene.
 * The deploy tool calculates them (`native/prepare`); the engine checks a section here and gives
 * the data to the graphics chip where it lies in the file.
 *
 * ```text
 * offset  type    header, 32 bytes
 *      0  4 bytes "HCLI"
 *      4  u8      version of this layout, now 1
 *      5  u8      0 (format of the numbers: RGB9_E5)
 *      6  u8      number of levels: log2(side) - 2
 *      7  u8      0
 *      8  u32     side of a face of level 0, a power of two from 8 to 2,048
 *     12  u32     side of a face of the background, 1 to 2,048, or 0 without one
 *     16 16 bytes 0
 *     32          the levels, the largest first, down to 8 × 8; then, at the next multiple of 16,
 *                 the background
 * ```
 *
 * A level is its six faces in the order +X, -X, +Y, -Y, +Z, -Z, each side × side × u32, row by
 * row as `glTexImage2D` takes them. Level n of N is filtered for the roughness
 * 1 - √(1 - n / (N - 1)). A number is GL_UNSIGNED_INT_5_9_9_9_REV: linear light, 9 bits each for
 * red, green and blue and 5 for their common exponent.
 */
#pragma once

#include <cstddef>
#include <cstdint>

namespace artz {

enum class EnvironmentLoad : uint8_t { kOk, kDamaged, kWrongVersion };

/** OpenGL ES 3.0 allows every chip to stop at cube maps of this size. */
constexpr uint32_t kMaxCubeSide = 2048;
constexpr uint32_t kMaxCubeLevels = 9;

/** A checked section. The pointers point into it. */
struct Environment {
  uint32_t side;
  uint32_t levelCount;
  /** Each 6 × (side >> level)² × 4 bytes. */
  const uint8_t* levels[kMaxCubeLevels];
  /** 0 without a background. */
  uint32_t backgroundSide;
  /** 6 × backgroundSide² × 4 bytes, or null. */
  const uint8_t* background;
};

/** Checks a section. `bytes` must stay where they are as long as `out` is used. */
EnvironmentLoad readEnvironment(const uint8_t* bytes, size_t size, Environment& out);

}  // namespace artz
