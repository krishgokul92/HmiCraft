/** Reads ETC2 blocks as a graphics chip does (OpenGL ES 3.0, appendix C). */
#include "etc2.h"

#include "etc2_tables.h"

namespace artz::etc2 {
namespace {

uint64_t big64(const uint8_t* p) {
  uint64_t v = 0;
  for (int i = 0; i < 8; i++) v = v << 8 | p[i];
  return v;
}

int field(uint64_t block, int highest, int bits) {
  return static_cast<int>(block >> (highest - bits + 1) & ((1u << bits) - 1));
}

/** Pixels come column by column: number i is at x = i / 4, y = i % 4. */
void decodeColor(uint64_t block, Rgb* out) {
  const auto index = [&](int i) {
    return static_cast<int>((block >> (16 + i) & 1) << 1 | (block >> i & 1));
  };
  const bool differential = (block >> 33 & 1) != 0;
  const bool flipped = (block >> 32 & 1) != 0;
  Rgb base[2];
  if (!differential) {
    base[0] = {from4(field(block, 63, 4)), from4(field(block, 55, 4)), from4(field(block, 47, 4))};
    base[1] = {from4(field(block, 59, 4)), from4(field(block, 51, 4)), from4(field(block, 43, 4))};
  } else {
    const auto difference = [&](int highest) {
      const int d = field(block, highest, 3);
      return d >= 4 ? d - 8 : d;
    };
    const Rgb a = {field(block, 63, 5), field(block, 55, 5), field(block, 47, 5)};
    const Rgb b = {a.r + difference(58), a.g + difference(50), a.b + difference(42)};
    const auto overflows = [](int x) { return x < 0 || x > 31; };
    Rgb colors[4];
    if (overflows(b.r)) {  // T
      const Rgb alone = {from4(field(block, 60, 2) << 2 | field(block, 57, 2)),
                         from4(field(block, 55, 4)), from4(field(block, 51, 4))};
      const Rgb middle = {from4(field(block, 47, 4)), from4(field(block, 43, 4)),
                          from4(field(block, 39, 4))};
      tColors(alone, middle, kEtcDistances[field(block, 35, 2) << 1 | field(block, 32, 1)], colors);
      for (int i = 0; i < 16; i++) out[i] = colors[index(i)];
      return;
    }
    if (overflows(b.g)) {  // H
      const Rgb first = {field(block, 62, 4), field(block, 58, 3) << 1 | field(block, 52, 1),
                         field(block, 51, 1) << 3 | field(block, 49, 3)};
      const Rgb second = {field(block, 46, 4), field(block, 42, 4), field(block, 38, 4)};
      const auto number = [](Rgb c) { return c.r << 8 | c.g << 4 | c.b; };
      const int d = field(block, 34, 1) << 2 | field(block, 32, 1) << 1 |
                    (number(first) >= number(second) ? 1 : 0);
      hColors({from4(first.r), from4(first.g), from4(first.b)},
              {from4(second.r), from4(second.g), from4(second.b)}, kEtcDistances[d], colors);
      for (int i = 0; i < 16; i++) out[i] = colors[index(i)];
      return;
    }
    if (overflows(b.b)) {  // Planar
      const Rgb o = {
          from6(field(block, 62, 6)), from7(field(block, 56, 1) << 6 | field(block, 54, 6)),
          from6(field(block, 48, 1) << 5 | field(block, 44, 2) << 3 | field(block, 41, 3))};
      const Rgb h = {from6(field(block, 38, 5) << 1 | field(block, 32, 1)),
                     from7(field(block, 31, 7)), from6(field(block, 24, 6))};
      const Rgb v = {from6(field(block, 18, 6)), from7(field(block, 12, 7)),
                     from6(field(block, 5, 6))};
      for (int i = 0; i < 16; i++) {
        const int x = i / 4, y = i % 4;
        out[i] = {planar(o.r, h.r, v.r, x, y), planar(o.g, h.g, v.g, x, y),
                  planar(o.b, h.b, v.b, x, y)};
      }
      return;
    }
    base[0] = {from5(a.r), from5(a.g), from5(a.b)};
    base[1] = {from5(b.r), from5(b.g), from5(b.b)};
  }
  const int tables[2] = {field(block, 39, 3), field(block, 36, 3)};
  for (int i = 0; i < 16; i++) {
    const int half = (flipped ? i % 4 : i / 4) / 2;
    out[i] = shifted(base[half], kEtcModifiers[tables[half]][index(i)]);
  }
}

void decodeAlpha(uint64_t block, int* out) {
  const int base = field(block, 63, 8);
  const int multiplier = field(block, 55, 4);
  const int* modifiers = kEacModifiers[field(block, 51, 4)];
  for (int i = 0; i < 16; i++) {
    out[i] = clamp255(base + modifiers[field(block, 47 - i * 3, 3)] * multiplier);
  }
}

}  // namespace

size_t sizeOf(uint32_t width, uint32_t height, bool alpha) {
  return size_t{(width + 3) / 4} * ((height + 3) / 4) * (alpha ? 16 : 8);
}

void decode(const uint8_t* blocks, uint32_t width, uint32_t height, bool alpha, uint8_t* pixels) {
  const size_t blockSize = alpha ? 16 : 8;
  for (uint32_t by = 0; by < height; by += 4) {
    for (uint32_t bx = 0; bx < width; bx += 4, blocks += blockSize) {
      Rgb colors[16];
      int alphas[16];
      decodeColor(big64(blocks + blockSize - 8), colors);
      if (alpha) decodeAlpha(big64(blocks), alphas);
      for (uint32_t i = 0; i < 16; i++) {
        const uint32_t x = bx + i / 4, y = by + i % 4;
        if (x >= width || y >= height) continue;
        uint8_t* p = pixels + (size_t{y} * width + x) * 4;
        p[0] = static_cast<uint8_t>(colors[i].r);
        p[1] = static_cast<uint8_t>(colors[i].g);
        p[2] = static_cast<uint8_t>(colors[i].b);
        p[3] = alpha ? static_cast<uint8_t>(alphas[i]) : 255;
      }
    }
  }
}

}  // namespace artz::etc2
