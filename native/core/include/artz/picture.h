/**
 * Pictures of a package (12 § 12.9). The deploy tool prepares them (`native/prepare`); the engine
 * checks a section here and uses its data where it lies in the file.
 *
 * ## Section
 *
 * ```text
 * offset  type    header, 32 bytes
 *      0  4 bytes "HCPI"
 *      4  u8      version of this layout, now 1
 *      5  u8      format: 0 exact, 1 ETC2 RGB8, 2 ETC2 RGBA8 (EAC alpha)
 *      6  u8      flags: 1 colors are sRGB (else plain numbers), 2 opaque, 4 premultiplied alpha
 *      7  u8      number of levels, 1 to all (down to 1 × 1)
 *      8  u32     width, 1 to 16,384
 *     12  u32     height
 *     16  u32     width before the picture was made smaller (`maxSize`)
 *     20  u32     height before
 *     24  8 bytes 0
 *     32          per level an u32 offset from the start of the section and an u32 size in bytes
 * ```
 *
 * The levels follow, the largest first, each at the next multiple of 16. Level n is
 * max(1, width >> n) × max(1, height >> n) pixels, the top row first. ETC2 levels are what
 * `glCompressedTexImage2D` takes.
 *
 * ## Exact pictures
 *
 * A level is one stream of bits, the lowest bit of a byte first. Every pixel is predicted from
 * the ones before it, and only the difference is stored:
 *
 * ```text
 * level      = flags:1 byte  tables  rows
 *                flags: 1 red and blue are stored minus the difference of green, 2 so is alpha
 * row        = predictor:3 bits  { token }
 * token      = green[activity]  alpha[…]  red[…]  blue[…]          one pixel
 *            | 256 + k in the place of green, k bits n             2^k + n pixels without any
 *                                                                  difference; k = 16: the rest
 *                                                                  of the row
 * predictor  = 0 left  1 above  2 (left + above) / 2  3 left + above - above left, at most the
 *              larger and at least the smaller of left and above  4 (3 left + 3 above - 2 above
 *              left + 2) / 4  5 (left + (above + above right) / 2) / 2  6 left + above - above
 *              left; 4 and 6 are limited to 0…255. The first row only uses 0.
 * ```
 *
 * The four numbers of a pixel are Huffman codes. Which table is used depends on what is known
 * already: green on how busy the place is (|left - above left| + |above - above left|, in 8
 * steps), red on that and the size of green's difference, blue on that and the larger one of the
 * two, alpha on whether its neighbors are equal (and all 0 or all 255). Outside the picture,
 * `left` and `above left` of the first pixel in a row are the pixel above; the pixel before the
 * first one is 0, 0, 0, 255. Opaque pictures have no alpha codes.
 *
 * ```text
 * tables     = for green (8 cases), red (32), blue (32) and, unless opaque, alpha (4):
 *                count:5 bits (minus 1)  { table of the case:5 bits, if count > 1 }  { code }
 * code       = lengths of the codes of the symbols in the order 0, 1, 255, 2, 254, … 128,
 *              then for green 256 to 272, in tokens of 4 bits: 0…11 a length (0: not used);
 *              12 +2 bits: the last length 3…6 more times; 13 +3 bits: 3…10 zeros; 14 +7 bits:
 *              11…138 zeros; 15: zeros up to the end
 * ```
 *
 * Codes are canonical, at most 11 bits long, and complete: every pattern of bits is a code. A
 * table with one symbol has the length 1 for it and takes no bits.
 */
#pragma once

#include <cstddef>
#include <cstdint>

namespace artz {

enum class PictureLoad : uint8_t { kOk, kDamaged, kWrongVersion, kNoMemory };

enum class PictureFormat : uint8_t { kExact, kEtc2, kEtc2Alpha };

constexpr uint32_t kMaxPictureSide = 16384;
constexpr uint32_t kMaxPictureLevels = 15;

struct PictureLevel {
  uint32_t width;
  uint32_t height;
  const uint8_t* data;
  uint32_t size;
};

/** A checked section. The levels point into it. */
struct Picture {
  PictureFormat format;
  /** The numbers are sRGB colors. Otherwise they are normals, roughness and the like. */
  bool color;
  /** Alpha is 255 everywhere. */
  bool opaque;
  /** Colors are already multiplied by alpha. */
  bool premultiplied;
  uint32_t width;
  uint32_t height;
  /** The size that layout and nine-slice edges count in. */
  uint32_t originalWidth;
  uint32_t originalHeight;
  uint32_t levelCount;
  PictureLevel levels[kMaxPictureLevels];
};

/** Checks a section. `bytes` must stay where they are as long as `out` is used. */
PictureLoad readPicture(const uint8_t* bytes, size_t size, Picture& out);

/**
 * Decodes a level into width × height × 4 bytes, RGBA. After `kDamaged` some of the pixels may be
 * wrong, but none is outside. Compressed pictures need this only where the graphics chip does not
 * know ETC2 (desktop browsers).
 */
PictureLoad decodeLevel(const Picture& picture, uint32_t level, uint8_t* pixels);

}  // namespace artz
