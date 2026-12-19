/** Pictures of a package: preparing them, reading them, and refusing damaged ones. */
#include "artz/picture.h"

#include <doctest.h>

#include <cstdio>
#include <cstring>
#include <string>

#include "artz/hash.h"
#include "artz/prepare/decode.h"
#include "artz/prepare/etc2.h"
#include "artz/prepare/exact.h"
#include "artz/prepare/harm.h"
#include "artz/prepare/picture.h"
#include "artz/prepare/resize.h"

using namespace artz;
using namespace artz::prepare;

namespace {

/** The numbers of `packages/deploy/src/prepare.test.ts`, which makes the same pictures. */
struct Random {
  uint32_t state;
  uint32_t next(uint32_t below) {
    state = state * 1664525u + 1013904223u;
    return (state >> 16) % below;
  }
};

/** Ramps with noise, sharp bars and, with `alpha`, a round edge that gets transparent. */
Pixels testPicture(uint32_t width, uint32_t height, bool alpha) {
  Random random = {width * 65536 + height};
  Pixels p;
  p.width = width;
  p.height = height;
  for (uint32_t y = 0; y < height; y++) {
    for (uint32_t x = 0; x < width; x++) {
      const uint32_t noise = x * 3 > width * 2 ? random.next(24) : 0;
      const bool bar = y * 4 > height * 3 && x % 7 < 2;
      const uint32_t dx = 2 * x > width ? 2 * x - width : width - 2 * x;
      const uint32_t dy = 2 * y > height ? 2 * y - height : height - 2 * y;
      const uint32_t distance = dx * dx * 256 / (width * width) + dy * dy * 256 / (height * height);
      p.data.push_back(static_cast<uint8_t>(bar ? 250 : x * 200 / width + noise));
      p.data.push_back(static_cast<uint8_t>(bar ? 240 : y * 160 / height + noise));
      p.data.push_back(static_cast<uint8_t>(bar ? 20 : (x + y) * 90 / (width + height) + noise));
      p.data.push_back(static_cast<uint8_t>(
          !alpha || distance < 200 ? 255 : (distance < 264 ? (264 - distance) * 4 - 4 : 0)));
    }
  }
  return p;
}

Picture read(const Bytes& section) {
  Picture picture;
  REQUIRE(readPicture(section.data(), section.size(), picture) == PictureLoad::kOk);
  return picture;
}

Pixels decode(const Picture& picture, uint32_t level) {
  Pixels p;
  p.width = picture.levels[level].width;
  p.height = picture.levels[level].height;
  p.data.resize(size_t{p.width} * p.height * 4);
  REQUIRE(decodeLevel(picture, level, p.data.data()) == PictureLoad::kOk);
  return p;
}

/** A picture whose pixels all come from `color`. */
template <class Color>
Pixels paint(uint32_t width, uint32_t height, const Color& color) {
  Pixels p;
  p.width = width;
  p.height = height;
  for (uint32_t y = 0; y < height; y++) {
    for (uint32_t x = 0; x < width; x++) {
      const uint32_t c = color(x, y);
      for (int shift = 24; shift >= 0; shift -= 8)
        p.data.push_back(static_cast<uint8_t>(c >> shift));
    }
  }
  return p;
}

uint32_t pixelAt(const Pixels& p, uint32_t x, uint32_t y) {
  const uint8_t* q = &p.data[(size_t{y} * p.width + x) * 4];
  return uint32_t{q[0]} << 24 | uint32_t{q[1]} << 16 | uint32_t{q[2]} << 8 | q[3];
}

std::string hashText(const Bytes& bytes) {
  char text[17];
  std::snprintf(text, sizeof text, "%016llx",
                static_cast<unsigned long long>(hash64(bytes.data(), bytes.size())));
  return text;
}

/** A block from its fields: a value and the place of its lowest bit. */
struct Field {
  uint64_t value;
  int lowest;
};
Bytes block(std::initializer_list<Field> fields) {
  uint64_t bits = 0;
  for (const Field& f : fields) bits |= f.value << f.lowest;
  Bytes out;
  for (int i = 56; i >= 0; i -= 8) out.push_back(static_cast<uint8_t>(bits >> i));
  return out;
}

}  // namespace

TEST_CASE("exact pictures come back unchanged") {
  for (const uint32_t width : {1u, 2u, 3u, 5u, 16u, 33u, 130u}) {
    for (const uint32_t height : {1u, 2u, 7u, 64u}) {
      for (const bool alpha : {false, true}) {
        const Pixels p = testPicture(width, height, alpha);
        PictureOptions options;
        options.mipmaps = true;
        const PreparedPicture made = preparePicture(p, options);
        const Picture picture = read(made.section);
        CHECK(picture.format == PictureFormat::kExact);
        CHECK(picture.width == width);
        CHECK(picture.height == height);
        CHECK(picture.opaque == isOpaque(p));
        CHECK(picture.color);
        CHECK_FALSE(picture.premultiplied);
        CHECK(decode(picture, 0).data == p.data);
        ResizeOptions resize;
        resize.mipmaps = true;
        const auto levels = makeLevels(p, resize);
        REQUIRE(picture.levelCount == levels.size());
        CHECK(levels.back().width == 1);
        CHECK(levels.back().height == 1);
        for (uint32_t i = 0; i < picture.levelCount; i++) {
          CHECK(decode(picture, i).data == levels[i].data);
        }
      }
    }
  }
}

TEST_CASE("exact pictures of noise, one color and every byte value") {
  Random random = {7};
  const auto same = [](const Pixels& p) {
    return decode(read(preparePicture(p, {}).section), 0).data == p.data;
  };
  CHECK(same(paint(
      97, 61, [&](uint32_t, uint32_t) { return random.next(65536) << 16 | random.next(65536); })));
  CHECK(same(paint(300, 200, [](uint32_t, uint32_t) { return 0x10203040u; })));
  CHECK(same(paint(256, 4, [](uint32_t x, uint32_t y) { return x << (y * 8); })));
  // Long runs that end at every place of a row.
  CHECK(same(
      paint(513, 513, [](uint32_t x, uint32_t y) { return x < y ? 0x000000ffu : 0xffffffffu; })));
  // A large picture of one color takes next to nothing.
  const Pixels flat = paint(1024, 1024, [](uint32_t, uint32_t) { return 0x336699ffu; });
  CHECK(encodeExact(flat, true).size() < 1024);
}

TEST_CASE("the same picture gives the same bytes in every build") {
  // The WebAssembly module must give the same numbers (packages/deploy/src/prepare.test.ts).
  PictureOptions options;
  options.mipmaps = true;
  const auto hashOf = [&](const Pixels& p) { return hashText(preparePicture(p, options).section); };
  const Pixels opaque = testPicture(150, 99, false), soft = testPicture(150, 99, true);
  CHECK(hashOf(opaque) == "ca3519f2cbbf08e8");
  options.premultiply = true;
  CHECK(hashOf(soft) == "11af7354de1dbc92");
  options.compression = Compression::kEtc2;
  CHECK(hashOf(opaque) == "d6a60a82c72bdaf2");
  CHECK(hashOf(soft) == "ff24a5331964d745");
  options.maxSize = 64;
  CHECK(hashOf(soft) == "26bcfc33be433d96");
  options.color = false;
  options.normals = true;
  options.premultiply = false;
  CHECK(hashOf(opaque) == "21b55e24e6be38b4");
}

// ------------------------------------------------------------------ sizes

TEST_CASE("colors are averaged as light") {
  ResizeOptions options;
  options.mipmaps = true;
  const Pixels board =
      paint(2, 2, [](uint32_t x, uint32_t y) { return (x ^ y) != 0 ? 0xffffffffu : 0x000000ffu; });
  // Half the light of white is the sRGB number 188, not 128.
  CHECK(pixelAt(makeLevels(board, options)[1], 0, 0) == 0xbcbcbcffu);
  options.color = false;
  CHECK(pixelAt(makeLevels(board, options)[1], 0, 0) == 0x808080ffu);
}

TEST_CASE("transparent pixels do not bleed into their neighbors") {
  ResizeOptions options;
  options.mipmaps = true;
  const Pixels edge =
      paint(2, 1, [](uint32_t x, uint32_t) { return x == 0 ? 0xff0000ffu : 0x00ff0000u; });
  CHECK(pixelAt(makeLevels(edge, options)[1], 0, 0) == 0xff000080u);
  options.premultiply = true;
  const auto levels = makeLevels(edge, options);
  CHECK(pixelAt(levels[0], 0, 0) == 0xff0000ffu);
  CHECK(pixelAt(levels[0], 1, 0) == 0x00000000u);
  CHECK(pixelAt(levels[1], 0, 0) == 0x80000080u);
  // Between transparent pixels the color stays: drawing filters it in.
  options.premultiply = false;
  const Pixels hidden = paint(2, 2, [](uint32_t, uint32_t) { return 0x40a0e000u; });
  CHECK(pixelAt(makeLevels(hidden, options)[1], 0, 0) == 0x40a0e000u);
}

TEST_CASE("pictures that are multiplied by alpha already stay as they are") {
  // Brighter than alpha allows: light that is added to what lies below.
  const Pixels light =
      paint(2, 2, [](uint32_t x, uint32_t) { return x == 0 ? 0x80402010u : 0x00000000u; });
  PictureOptions options;
  options.mipmaps = true;
  options.multiplied = true;
  const PreparedPicture made = preparePicture(light, options);
  Picture read;
  REQUIRE(readPicture(made.section.data(), made.section.size(), read) == PictureLoad::kOk);
  CHECK(read.premultiplied);
  CHECK(read.color);
  std::vector<uint8_t> pixels(16);
  REQUIRE(decodeLevel(read, 0, pixels.data()) == PictureLoad::kOk);
  CHECK(pixels == light.data);
  REQUIRE(decodeLevel(read, 1, pixels.data()) == PictureLoad::kOk);
  CHECK(std::vector<uint8_t>(pixels.begin(), pixels.begin() + 4) ==
        std::vector<uint8_t>{0x40, 0x20, 0x10, 0x08});
}

TEST_CASE("levels of odd sizes keep the average") {
  ResizeOptions options;
  options.mipmaps = true;
  options.color = false;
  const Pixels ramp =
      paint(7, 5, [](uint32_t x, uint32_t y) { return (x * 30 + y * 10) << 24 | 255u; });
  const auto levels = makeLevels(ramp, options);
  REQUIRE(levels.size() == 3);
  CHECK(levels[1].width == 3);
  CHECK(levels[1].height == 2);
  // The first of three covers 7/3 pixels: 0, 30 and a third of 60, below the rows 0, 1 and half 2.
  CHECK(levels[1].data[0] == 29);  // (0 + 30 + 20) / (7/3) + (0 + 10 + 10) / 2.5 = 21.4 + 8 = 29.4
  CHECK(levels[2].data[0] == 110);
}

TEST_CASE("maxSize keeps the shape, one color and the original size") {
  PictureOptions options;
  options.maxSize = 100;
  const Pixels flat = paint(301, 150, [](uint32_t, uint32_t) { return 0x6496c8ffu; });
  const PreparedPicture made = preparePicture(flat, options);
  CHECK(made.width == 100);
  CHECK(made.height == 50);
  const Picture picture = read(made.section);
  CHECK(picture.originalWidth == 301);
  CHECK(picture.originalHeight == 150);
  const Pixels small = decode(picture, 0);
  bool same = true;
  for (uint32_t i = 0; i < 100 * 50; i++) same &= pixelAt(small, i % 100, i / 100) == 0x6496c8ffu;
  CHECK(same);
  options.maxSize = 301;
  CHECK(preparePicture(flat, options).width == 301);
}

TEST_CASE("normals get the length 1 again") {
  // Two directions, 90° apart: their average is shorter until it is stretched.
  const Pixels p =
      paint(2, 1, [](uint32_t x, uint32_t) { return x == 0 ? 0xff8080ffu : 0x8080ffffu; });
  ResizeOptions options;
  options.color = false;
  options.mipmaps = true;
  CHECK(pixelAt(makeLevels(p, options)[1], 0, 0) == 0xc080c0ffu);
  options.normals = true;
  CHECK(pixelAt(makeLevels(p, options)[1], 0, 0) == 0xda80daffu);
}

// ------------------------------------------------------------------ ETC2

TEST_CASE("ETC2 blocks are read as the specification says") {
  SUBCASE("individual: two colors of 4 bits, side by side") {
    // Indices 0 (a), 1 (b), 2 (-a), 3 (-b) down the first column of each half.
    const Bytes b = block({{8, 60},
                           {2, 56},
                           {4, 52},
                           {15, 48},
                           {2, 44},
                           {0, 40},
                           {0, 37},
                           {7, 34},
                           {0, 33},
                           {0, 32},
                           {0xa0a, 0},
                           {0xc0c, 16}});
    const Pixels p = decodeEtc2(b, 4, 4, false);
    CHECK(pixelAt(p, 0, 0) == 0x8a4624ffu);  // 136, 68, 34 + 2
    CHECK(pixelAt(p, 0, 1) == 0x904c2affu);  // + 8
    CHECK(pixelAt(p, 0, 2) == 0x864220ffu);  // - 2
    CHECK(pixelAt(p, 0, 3) == 0x803c1affu);  // - 8
    CHECK(pixelAt(p, 2, 0) == 0x51ff2fffu);  // 34, 255, 0 + 47
    CHECK(pixelAt(p, 2, 1) == 0xd9ffb7ffu);  // + 183
    CHECK(pixelAt(p, 2, 2) == 0x00d000ffu);  // - 47
    CHECK(pixelAt(p, 2, 3) == 0x004800ffu);  // - 183
  }
  SUBCASE("differential: 5 bits and a small difference, one above the other") {
    const Bytes b = block({{16, 59},
                           {7, 56},
                           {31, 51},
                           {4, 48},
                           {0, 43},
                           {3, 40},
                           {1, 37},
                           {0, 34},
                           {1, 33},
                           {1, 32}});
    const Pixels p = decodeEtc2(b, 4, 4, false);
    CHECK(pixelAt(p, 3, 1) == 0x89ff05ffu);  // 132, 255, 0 + 5
    CHECK(pixelAt(p, 0, 2) == 0x7de01affu);  // 123, 222, 24 + 2
  }
  SUBCASE("T: one color alone and three around the other") {
    // Red 2 + 3 and a difference of 3 overflow: 28 + 2 + 3 = 33. Distance 3 is 16.
    const Bytes b = block({{7, 61},
                           {2, 59},
                           {3, 56},
                           {5, 52},
                           {6, 48},
                           {8, 44},
                           {9, 40},
                           {10, 36},
                           {1, 34},
                           {1, 33},
                           {1, 32},
                           {0xa, 0},
                           {0xc, 16}});
    const Pixels p = decodeEtc2(b, 4, 4, false);
    CHECK(pixelAt(p, 0, 0) == 0xbb5566ffu);  // 11, 5, 6 of 15
    CHECK(pixelAt(p, 0, 1) == 0x98a9baffu);  // 136, 153, 170 + 16
    CHECK(pixelAt(p, 0, 2) == 0x8899aaffu);
    CHECK(pixelAt(p, 0, 3) == 0x78899affu);
  }
  SUBCASE("H: two colors, each with a brighter and a darker one") {
    // First 3, 5, 9, second 12, 4, 2 of 15. Green 5 = 2 (58…56) and 1 (52); blue 9 = 1 and 1.
    // Green overflows with 0 + 1·2 + 1 + (0 - 4) = -1. Distance: 1, 1 and first < second: 41.
    const Bytes b = block({{3, 59},
                           {2, 56},
                           {1, 52},
                           {1, 51},
                           {1, 50},
                           {1, 47},
                           {12, 43},
                           {4, 39},
                           {2, 35},
                           {1, 34},
                           {1, 33},
                           {1, 32},
                           {0xa, 0},
                           {0xc, 16}});
    const Pixels p = decodeEtc2(b, 4, 4, false);
    CHECK(pixelAt(p, 0, 0) == 0x5c7ec2ffu);  // 51, 85, 153 + 41
    CHECK(pixelAt(p, 0, 1) == 0x0a2c70ffu);
    CHECK(pixelAt(p, 0, 2) == 0xf56d4bffu);  // 204, 68, 34 + 41
    CHECK(pixelAt(p, 0, 3) == 0xa31b00ffu);
  }
  SUBCASE("alpha: a base, a factor and steps") {
    Bytes b = block({{100, 56}, {3, 52}, {0, 48}, {0, 45}, {3, 42}, {4, 39}, {7, 36}});
    const Bytes color = block({});
    b.insert(b.end(), color.begin(), color.end());
    const Pixels p = decodeEtc2(b, 4, 4, true);
    CHECK((pixelAt(p, 0, 0) & 255) == 91);   // 100 - 3 · 3
    CHECK((pixelAt(p, 0, 1) & 255) == 55);   // 100 - 15 · 3
    CHECK((pixelAt(p, 0, 2) & 255) == 106);  // 100 + 2 · 3
    CHECK((pixelAt(p, 0, 3) & 255) == 142);  // 100 + 14 · 3
  }
  SUBCASE("random blocks, which use all modes, as two graphics drivers decode them") {
    // `proof_prepare_gpu` compares these blocks with the drivers.
    Bytes random(512 * 512);
    uint64_t state = 1;
    for (uint8_t& b : random) {
      state = state * 6364136223846793005u + 1442695040888963407u;
      b = static_cast<uint8_t>(state >> 56);
    }
    const Pixels colors = decodeEtc2(random, 1024, 512, false);
    const Pixels both = decodeEtc2(random, 512, 512, true);
    CHECK(hashText(colors.data) == "a8dc47f9eab91eda");
    CHECK(hashText(both.data) == "535bf86cbd297ad4");
  }
}

TEST_CASE("ETC2 keeps what its modes can hold") {
  const auto largestError = [](const Pixels& p, bool alpha) {
    const Pixels q = decodeEtc2(encodeEtc2(p, {alpha, true, true}), p.width, p.height, alpha);
    int most = 0;
    for (size_t i = 0; i < p.data.size(); i++)
      most = std::max(most, std::abs(p.data[i] - q.data[i]));
    return most;
  };
  // Two colors of 4 bits in one block, in any pattern.
  CHECK(largestError(paint(16, 16,
                           [](uint32_t x, uint32_t y) {
                             return (x * x + y) % 3 == 0 ? 0xff0000ffu : 0x0000ffffu;
                           }),
                     false) <= 8);
  // A smooth ramp.
  CHECK(largestError(paint(64, 64,
                           [](uint32_t x, uint32_t y) {
                             return (40 + x) << 24 | (90 + y) << 16 | (200 - x) << 8 | 255u;
                           }),
                     false) <= 3);
  // Black, white and transparent stay what they are, also next to each other.
  CHECK(largestError(paint(32, 32,
                           [](uint32_t x, uint32_t y) {
                             return x < 13 ? 0x000000ffu : (y < 13 ? 0xffffffffu : 0u);
                           }),
                     true) == 0);
  // Sizes that are not a multiple of 4.
  CHECK(largestError(paint(5, 3, [](uint32_t, uint32_t) { return 0x202020ffu; }), false) <= 1);
}

TEST_CASE("compression is refused where people would see it") {
  const auto formatOf = [](const Pixels& p) {
    PictureOptions options;
    options.compression = Compression::kAuto;
    return preparePicture(p, options).format;
  };
  Random random = {5};
  // Letters and lines: thin dark red strokes with smooth edges on a light blue ground.
  CHECK(formatOf(paint(128, 128, [](uint32_t x, uint32_t y) {
          const uint32_t place = (x * 5 + y * 3 + x * y / 16) % 100;
          const uint32_t ink = place < 10 ? place : (place < 20 ? 20 - place : 0);
          return (200 - ink * 6) << 24 | (220 - ink * 20) << 16 | (240 - ink * 22) << 8 | 255u;
        })) == PictureFormat::kExact);
  // A smooth dark ramp.
  CHECK(formatOf(paint(256, 256, [](uint32_t x, uint32_t y) {
          return (4 + x / 12) << 24 | (6 + y / 14) << 16 | (14 + (x + y) / 16) << 8 | 255u;
        })) == PictureFormat::kExact);
  // Something like a photo: bright and busy.
  CHECK(formatOf(paint(128, 128, [&](uint32_t x, uint32_t y) {
          const uint32_t n = random.next(40);
          return (90 + x / 2 + n) << 24 | (100 + y / 2 + n) << 16 | (80 + n) << 8 | 255u;
        })) == PictureFormat::kEtc2);
  // Small pictures are not worth it.
  CHECK(formatOf(paint(63, 64, [](uint32_t, uint32_t) { return 0xffffffffu; })) ==
        PictureFormat::kExact);
}

// ------------------------------------------------------------------ files

TEST_CASE("picture files") {
  // 2 × 1 pixels, 16 bits per channel: 0x00ff 0x0100 0xff7f and 0x8000 0x7fff 0xffff.
  const uint8_t deep[] = {
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,   0,    0,    13,   'I',  'H',
      'D',  'R',  0,    0,    0,    2,    0,    0,    0,   1,    16,   2,    0,    0,
      0,    0,    0,    0,    0,    0,    0,    0,    4,   'g',  'A',  'M',  'A',  0,
      1,    0x86, 0xa0, 0,    0,    0,    0,    0,    0,   0,    24,   'I',  'D',  'A',
      'T',  0x78, 0x01, 0x01, 13,   0,    0xf2, 0xff, 0,   0x00, 0xff, 0x01, 0x00, 0xff,
      0x7f, 0x80, 0x00, 0x7f, 0xff, 0xff, 0xff, 0,    0,   0,    0,    0,    0,    0,
      0,    0,    0,    0,    0,    'I',  'E',  'N',  'D', 0,    0,    0,    0};
  const DecodedPicture made = decodePicture(deep, sizeof deep);
  CHECK(made.error == "");
  REQUIRE(made.pixels.data.size() == 8);
  // Rounded to the nearest, not cut off: 0x00ff is 0.99 of a step, 0xff7f is 254.5.
  CHECK(pixelAt(made.pixels, 0, 0) == 0x0101ffffu);
  CHECK(pixelAt(made.pixels, 1, 0) == 0x807fffffu);
  CHECK(made.otherColors);  // gAMA 1.0

  CHECK(decodePicture(deep, 40).error != "");
  CHECK(decodePicture(nullptr, 0).error == "not a PNG or JPEG file");
  // Damaged files give an error or some pixels, and never more than that.
  Random random = {3};
  for (int i = 0; i < 2000; i++) {
    Bytes bytes(deep, deep + sizeof deep);
    for (uint32_t k = random.next(4) + 1; k > 0; k--) {
      const size_t at = 24 + random.next(static_cast<uint32_t>(bytes.size()) - 24);
      bytes[at] = static_cast<uint8_t>(random.next(256));
    }
    const DecodedPicture p = decodePicture(bytes.data(), bytes.size());
    CHECK(p.error.empty() == !p.pixels.data.empty());
  }
}

// ------------------------------------------------------------------ damage

TEST_CASE("damaged pictures are refused or harmless") {
  struct Sample {
    Bytes section;
    const char* name;
  };
  std::vector<Sample> samples;
  for (const bool alpha : {false, true}) {
    for (const Compression compression : {Compression::kExact, Compression::kEtc2}) {
      PictureOptions options;
      options.mipmaps = true;
      options.compression = compression;
      samples.push_back({preparePicture(testPicture(45, 33, alpha), options).section, ""});
    }
  }
  Random random = {11};
  size_t refused = 0;
  size_t tried = 0;
  for (const Sample& sample : samples) {
    for (int i = 0; i < 4000; i++) {
      Bytes bytes = sample.section;
      const uint32_t size = static_cast<uint32_t>(bytes.size());
      const uint32_t kind = random.next(8);
      if (kind == 0) {
        bytes.resize(random.next(size));
      } else if (kind == 1) {
        bytes.push_back(0);
      } else {
        // Half of the changes hit the header and the tables of codes.
        for (uint32_t k = random.next(5) + 1; k > 0; k--) {
          const uint32_t at = random.next(2) == 0 ? random.next(200) : random.next(size);
          bytes[at] = random.next(2) == 0 ? static_cast<uint8_t>(random.next(256))
                                          : static_cast<uint8_t>(bytes[at] ^ 1 << random.next(8));
        }
      }
      tried++;
      // A copy of exactly this size, so that a tool that watches memory sees a read behind it.
      const Bytes exact(bytes.begin(), bytes.end());
      Picture picture;
      if (readPicture(exact.data(), exact.size(), picture) != PictureLoad::kOk) {
        refused++;
        continue;
      }
      REQUIRE(picture.levelCount <= kMaxPictureLevels);
      for (uint32_t l = 0; l < picture.levelCount; l++) {
        const PictureLevel& level = picture.levels[l];
        REQUIRE(level.data >= exact.data());
        REQUIRE(level.data + level.size <= exact.data() + exact.size());
        if (picture.format != PictureFormat::kExact) continue;
        // Levels can also be declared much larger than they were.
        if (size_t{level.width} * level.height > 1u << 20) continue;
        constexpr size_t kGuard = 64;
        const size_t length = size_t{level.width} * level.height * 4;
        Bytes pixels(length + kGuard, 0xa5);
        const PictureLoad result = decodeLevel(picture, l, pixels.data());
        if (result != PictureLoad::kOk) refused++;
        bool untouched = true;
        for (size_t k = length; k < pixels.size(); k++) untouched &= pixels[k] == 0xa5;
        REQUIRE(untouched);
      }
    }
  }
  // The changes did hit something.
  CHECK(refused > tried / 2);
}

TEST_CASE("sections of the future and wrong numbers are refused") {
  const Bytes good = preparePicture(testPicture(20, 10, false), {}).section;
  Picture picture;
  const auto load = [&](size_t at, uint8_t value) {
    Bytes bytes = good;
    bytes[at] = value;
    return readPicture(bytes.data(), bytes.size(), picture);
  };
  CHECK(load(0, 'h') == PictureLoad::kDamaged);
  CHECK(load(4, 2) == PictureLoad::kWrongVersion);
  CHECK(load(5, 3) == PictureLoad::kDamaged);
  CHECK(load(5, 2) == PictureLoad::kDamaged);  // alpha blocks for an opaque picture
  CHECK(load(6, 8) == PictureLoad::kDamaged);
  CHECK(load(7, 0) == PictureLoad::kDamaged);
  CHECK(load(7, 6) == PictureLoad::kDamaged);  // 20 px have 5 levels
  CHECK(load(8, 0) == PictureLoad::kDamaged);
  CHECK(load(9, 255) == PictureLoad::kDamaged);
  CHECK(load(24, 1) == PictureLoad::kDamaged);
  CHECK(load(32, 49) == PictureLoad::kDamaged);
  CHECK(readPicture(nullptr, 0, picture) == PictureLoad::kDamaged);
  REQUIRE(readPicture(good.data(), good.size(), picture) == PictureLoad::kOk);
  uint8_t pixels[800];
  CHECK(decodeLevel(picture, 1, pixels) == PictureLoad::kDamaged);
}
