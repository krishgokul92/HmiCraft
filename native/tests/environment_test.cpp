/** Environment light of a package: calculating it, reading it, and refusing damaged sections. */
#include "artz/environment.h"

#include <doctest.h>

#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

#include "artz/hash.h"
#include "artz/prepare/environment.h"

using namespace artz;
using namespace artz::prepare;

namespace {

struct Light {
  float r, g, b;
};

Light unpack(uint32_t v) {
  const float step = std::ldexp(1.0f, static_cast<int>(v >> 27) - 24);
  return {static_cast<float>(v & 511) * step, static_cast<float>(v >> 9 & 511) * step,
          static_cast<float>(v >> 18 & 511) * step};
}

Light texel(const uint8_t* level, uint32_t side, uint32_t face, uint32_t x, uint32_t y) {
  uint32_t v;
  std::memcpy(&v, level + ((size_t{face} * side + y) * side + x) * 4, sizeof v);
  return unpack(v);
}

Environment read(const Bytes& section) {
  Environment e{};
  REQUIRE(readEnvironment(section.data(), section.size(), e) == EnvironmentLoad::kOk);
  return e;
}

/** The numbers of `packages/deploy/src/prepare.test.ts`, which makes the same panorama. */
Panorama testPanorama(uint32_t width) {
  Panorama p;
  p.width = width;
  p.height = width / 2;
  for (uint32_t y = 0; y < p.height; y++) {
    for (uint32_t x = 0; x < width; x++) {
      const bool lamp = y * 4 < p.height && x * 5 / width == 2;
      p.data.push_back(static_cast<float>(x * 8 / width + (lamp ? 64 : 0)) / 8);
      p.data.push_back(static_cast<float>(y * 16 / p.height + (lamp ? 64 : 0)) / 16);
      p.data.push_back(static_cast<float>((x + y) % 5 + (lamp ? 32 : 1)) / 32);
    }
  }
  return p;
}

template <class Color>
Panorama paint(uint32_t width, const Color& color) {
  Panorama p;
  p.width = width;
  p.height = width / 2;
  for (uint32_t y = 0; y < p.height; y++) {
    for (uint32_t x = 0; x < width; x++) {
      const Light c = color(x, y);
      p.data.insert(p.data.end(), {c.r, c.g, c.b});
    }
  }
  return p;
}

Bytes bytesOf(const std::string& header, const Bytes& pixels) {
  Bytes out(header.begin(), header.end());
  out.insert(out.end(), pixels.begin(), pixels.end());
  return out;
}

}  // namespace

TEST_CASE("RGB9_E5 takes the nearest numbers") {
  CHECK(packRgb9e5(0, 0, 0) == 0);
  CHECK(packRgb9e5(1, 1, 1) == 0x84020100u);
  CHECK(packRgb9e5(-1, std::nanf(""), 0) == 0);
  // The largest number, also for everything above it.
  CHECK(unpack(packRgb9e5(1e9f, 65408, 0)).r == 65408);
  CHECK(unpack(packRgb9e5(1e9f, 65408, 0)).g == 65408);
  for (float x = 1e-4f; x < 60000; x *= 1.37f) {
    const Light c = unpack(packRgb9e5(x, x * 0.3f, x * 0.01f));
    const float most = x / 511;  // Half a step of 1/256 to 1/511 of the largest channel.
    CHECK(std::fabs(c.r - x) <= most);
    CHECK(std::fabs(c.g - x * 0.3f) <= most);
    CHECK(std::fabs(c.b - x * 0.01f) <= most);
  }
  // A number that rounds up to 512 needs the next exponent.
  CHECK(unpack(packRgb9e5(1.9999f, 0, 0)).r == 2);
}

TEST_CASE("even light stays even on every level") {
  const Bytes section = prepareEnvironment(paint(64,
                                                 [](uint32_t, uint32_t) {
                                                   return Light{0.5f, 1, 2};
                                                 }),
                                           true);
  const Environment e = read(section);
  CHECK(e.side == 256);
  CHECK(e.levelCount == 6);
  CHECK(e.backgroundSide == 32);
  bool even = true;
  for (uint32_t l = 0; l < e.levelCount; l++) {
    const uint32_t side = e.side >> l;
    for (uint32_t i = 0; i < 6 * side * side; i++) {
      const Light c = texel(e.levels[l], side, 0, i % side, i / side);
      even &= std::fabs(c.r - 0.5f) < 0.005f && std::fabs(c.g - 1) < 0.005f &&
              std::fabs(c.b - 2) < 0.005f;
    }
  }
  CHECK(even);
}

TEST_CASE("the panorama lies around the cube like in today's player") {
  // Top: red. Bottom: blue. On the horizon, from the left: green, 1; 2; 3; 4 in each quarter.
  const Bytes section =
      prepareEnvironment(paint(256,
                               [](uint32_t x, uint32_t y) {
                                 if (y < 20) return Light{1, 0, 0};
                                 if (y >= 108) return Light{0, 0, 1};
                                 return Light{0, 1.0f + static_cast<float>(x / 64), 0};
                               }),
                         true);
  const Environment e = read(section);
  CHECK(e.backgroundSide == 128);
  for (const bool background : {false, true}) {
    const uint32_t side = background ? 128 : 256;
    const uint8_t* level = background ? e.background : e.levels[0];
    const uint32_t middle = side / 2;
    // The middle of the panorama is +X, its left and right edge -X. A quarter to the right is +Z.
    CHECK(texel(level, side, 0, middle + 8, middle).g == doctest::Approx(2));
    CHECK(texel(level, side, 0, middle - 8, middle).g == doctest::Approx(3));
    CHECK(texel(level, side, 1, middle + 8, middle).g == doctest::Approx(4));
    CHECK(texel(level, side, 1, middle - 8, middle).g == doctest::Approx(1));
    CHECK(texel(level, side, 4, middle - 8, middle).g == doctest::Approx(4));
    CHECK(texel(level, side, 4, middle + 8, middle).g == doctest::Approx(3));
    CHECK(texel(level, side, 5, middle - 8, middle).g == doctest::Approx(2));
    CHECK(texel(level, side, 5, middle + 8, middle).g == doctest::Approx(1));
    CHECK(texel(level, side, 2, middle, middle).r == doctest::Approx(1));
    CHECK(texel(level, side, 3, middle, middle).b == doctest::Approx(1));
  }
}

TEST_CASE("rough levels keep the light and spread it") {
  const Panorama lamp = paint(64, [](uint32_t x, uint32_t y) {
    return x >= 30 && x < 34 && y >= 14 && y < 18 ? Light{100, 100, 100} : Light{0.1f, 0.1f, 0.1f};
  });
  const Bytes section = prepareEnvironment(lamp, false);
  const Environment e = read(section);
  CHECK(e.background == nullptr);
  float before = 1e9f;
  for (uint32_t l = 1; l < e.levelCount; l++) {
    const uint32_t side = e.side >> l;
    const float facing = texel(e.levels[l], side, 0, side / 2, side / 2).g;
    const float away = texel(e.levels[l], side, 1, side / 2, side / 2).g;
    CHECK(facing < before);
    CHECK(facing > 2 * away);
    CHECK(away == doctest::Approx(0.1).epsilon(0.01));
    before = facing;
  }
}

TEST_CASE("the same panorama gives the same bytes in every build") {
  // The WebAssembly module must give the same numbers (packages/deploy/src/prepare.test.ts).
  const Bytes section = prepareEnvironment(testPanorama(128), true);
  char text[17];
  std::snprintf(text, sizeof text, "%016llx",
                static_cast<unsigned long long>(hash64(section.data(), section.size())));
  CHECK(std::string(text) == "3bfeeca93626bac3");
}

TEST_CASE("cube map files are seen from outside") {
  CubePicture cube;
  cube.side = 64;
  for (uint32_t face = 0; face < 6; face++) {
    for (uint32_t i = 0; i < 64 * 64; i++) {
      cube.data.insert(cube.data.end(),
                       {static_cast<float>(face + 1), static_cast<float>(i % 64), 0.5f});
    }
  }
  const Bytes section = prepareEnvironment(cube, true);
  const Environment e = read(section);
  CHECK(e.side == 256);
  CHECK(e.backgroundSide == 64);
  // +X and -X change places, every face is mirrored.
  const float faces[6] = {2, 1, 3, 4, 5, 6};
  for (uint32_t face = 0; face < 6; face++) {
    const Light left = texel(e.background, 64, face, 2, 30);
    CHECK(left.r == faces[face]);
    CHECK(left.g == doctest::Approx(61).epsilon(0.002));
    CHECK(texel(e.levels[0], 256, face, 128, 128).r == faces[face]);
  }
}

// ------------------------------------------------------------------ files

TEST_CASE("Radiance files") {
  const std::string start = "#?RADIANCE\n# made by hand\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=2\n\n";
  const auto same = [](const Panorama& a, const Panorama& b) {
    return a.width == b.width && a.height == b.height && a.data == b.data;
  };
  // 3 × 2 pixels without runs. 2^(129 - 128) / 255 is the step of the exponent 129.
  Bytes pixels;
  for (int i = 0; i < 6; i++) {
    for (const int v : {i * 10 + 5, 255, 0, 129}) pixels.push_back(static_cast<uint8_t>(v));
  }
  Bytes file = bytesOf(start + "-Y 2 +X 3\n", pixels);
  const DecodedPanorama flat = decodeRadiance(file.data(), file.size());
  REQUIRE(flat.error == "");
  CHECK(flat.panorama.width == 3);
  CHECK(flat.panorama.height == 2);
  CHECK(flat.panorama.data[0] == doctest::Approx(5 * 2 / 255.0));
  CHECK(flat.panorama.data[1] == 2);
  CHECK(flat.panorama.data[2] == 0);

  SUBCASE("other directions") {
    const auto turned = [&](const char* size) {
      const Bytes f = bytesOf(start + size, pixels);
      const DecodedPanorama d = decodeRadiance(f.data(), f.size());
      REQUIRE(d.error == "");
      return d.panorama;
    };
    const auto red = [](const Panorama& p, uint32_t x, uint32_t y) {
      return std::lround(p.data[(y * p.width + x) * 3] * 255 / 2);
    };
    CHECK(red(turned("-Y 2 -X 3\n"), 0, 0) == 25);
    CHECK(red(turned("+Y 2 +X 3\n"), 0, 0) == 35);
    CHECK(red(turned("+Y 2 -X 3\n"), 0, 0) == 55);
    const Panorama columns = turned("+X 2 -Y 3\n");  // Two columns from left to right.
    CHECK(columns.width == 2);
    CHECK(columns.height == 3);
    CHECK(red(columns, 0, 1) == 15);
    CHECK(red(columns, 1, 0) == 35);
  }
  SUBCASE("runs, the new and the old way") {
    // One line of 10 pixels: 4 of one color, then 6 of another.
    const Bytes one = {10, 20, 30, 128}, two = {40, 50, 60, 130};
    Bytes plain, oldRuns;
    for (int i = 0; i < 10; i++) {
      const Bytes& c = i < 4 ? one : two;
      plain.insert(plain.end(), c.begin(), c.end());
    }
    oldRuns.insert(oldRuns.end(), one.begin(), one.end());
    oldRuns.insert(oldRuns.end(), {1, 1, 1, 3});
    oldRuns.insert(oldRuns.end(), two.begin(), two.end());
    oldRuns.insert(oldRuns.end(), {1, 1, 1, 5});
    Bytes newRuns = {2, 2, 0, 10};
    for (size_t c = 0; c < 4; c++) {
      newRuns.insert(newRuns.end(), {128 + 4, one[c], 3, two[c], two[c], two[c], 128 + 3, two[c]});
    }
    const auto decode = [&](const Bytes& data) {
      const Bytes f = bytesOf(start + "-Y 1 +X 10\n", data);
      const DecodedPanorama d = decodeRadiance(f.data(), f.size());
      CHECK(d.error == "");
      return d.panorama;
    };
    const Panorama expected = decode(plain);
    CHECK(same(decode(oldRuns), expected));
    CHECK(same(decode(newRuns), expected));
    // Ends too early, or has too much in a line.
    for (size_t length = 0; length < newRuns.size(); length++) {
      const Bytes f =
          bytesOf(start + "-Y 1 +X 10\n",
                  Bytes(newRuns.begin(), newRuns.begin() + static_cast<std::ptrdiff_t>(length)));
      CHECK(decodeRadiance(f.data(), f.size()).error != "");
    }
    newRuns[4] = 128 + 11;
    const Bytes f = bytesOf(start + "-Y 1 +X 10\n", newRuns);
    CHECK(decodeRadiance(f.data(), f.size()).error != "");
  }
  SUBCASE("what is not accepted") {
    const auto errorOf = [&](const std::string& header) {
      const Bytes f = bytesOf(header, pixels);
      return decodeRadiance(f.data(), f.size()).error;
    };
    CHECK(errorOf("RADIANCE\n\n-Y 2 +X 3\n") == "not a Radiance .hdr file");
    CHECK(errorOf("#?RADIANCE\nFORMAT=32-bit_rle_xyze\n\n-Y 2 +X 3\n") ==
          "the file has XYZE colors; save it with RGBE colors");
    for (const char* size : {"-Y 2 +Y 3\n", "-Y 0 +X 3\n", "Y 2 X 3\n", "-Y 2 +X 3 4\n",
                             "-Y 99999999999 +X 3\n", "-Y -2 +X 3\n", "-Y 3 +X 3\n", ""}) {
      CHECK(errorOf(start + size) != "");
    }
  }
}

TEST_CASE("damaged panorama files give an error or a picture") {
  const std::string header = "#?RGBE\nFORMAT=32-bit_rle_rgbe\n\n-Y 4 +X 12\n";
  Bytes lines;
  for (int y = 0; y < 4; y++) {
    lines.insert(lines.end(), {2, 2, 0, 12});
    for (int c = 0; c < 4; c++) lines.insert(lines.end(), {128 + 8, 100, 4, 1, 2, 3, 4});
  }
  const Bytes good = bytesOf(header, lines);
  REQUIRE(decodeRadiance(good.data(), good.size()).error == "");
  uint32_t state = 1;
  const auto random = [&](size_t below) {
    state = state * 1664525u + 1013904223u;
    return static_cast<size_t>(state >> 16) % below;
  };
  for (int i = 0; i < 4000; i++) {
    Bytes bytes = good;
    for (size_t k = random(3) + 1; k > 0; k--) {
      // Not the digits of the size: a large one only takes time.
      const size_t at =
          random(2) == 0 ? random(header.size() - 12) : header.size() + random(lines.size());
      bytes[at] = static_cast<uint8_t>(random(256));
    }
    if (random(4) == 0) bytes.resize(random(bytes.size()));
    const Bytes exact(bytes.begin(), bytes.end());
    const DecodedPanorama d = decodeRadiance(exact.data(), exact.size());
    CHECK(d.error.empty() == (d.panorama.data.size() == 12 * 4 * 3));
  }
}

// ------------------------------------------------------------------ damage

TEST_CASE("damaged environments are refused") {
  // Two levels of 16 and 8 and a background of 5 texels, all black.
  Bytes good = {'H', 'C', 'L', 'I', 1, 0, 2, 0, 16, 0, 0, 0, 5, 0, 0, 0};
  good.resize(32 + (16 * 16 + 8 * 8 + 5 * 5) * 6 * 4);
  Environment e{};
  REQUIRE(readEnvironment(good.data(), good.size(), e) == EnvironmentLoad::kOk);
  CHECK(e.levels[0] == good.data() + 32);
  CHECK(e.levels[1] == e.levels[0] + 16 * 16 * 6 * 4);
  CHECK(e.background + 5 * 5 * 6 * 4 == good.data() + good.size());

  uint32_t state = 9;
  const auto random = [&](size_t below) {
    state = state * 1664525u + 1013904223u;
    return static_cast<size_t>(state >> 16) % below;
  };
  for (int i = 0; i < 20000; i++) {
    Bytes bytes = good;
    if (random(8) == 0) {
      bytes.resize(random(bytes.size()));
    } else {
      for (size_t k = random(3) + 1; k > 0; k--) {
        const size_t at = random(32);
        bytes[at] = random(2) == 0 ? static_cast<uint8_t>(random(256))
                                   : static_cast<uint8_t>(bytes[at] ^ 1u << random(8));
      }
      if (bytes == good) continue;
    }
    // Every change of the header contradicts the size or a fixed number.
    CHECK(readEnvironment(bytes.data(), bytes.size(), e) != EnvironmentLoad::kOk);
  }
  Bytes other = good;
  other[4] = 2;
  CHECK(readEnvironment(other.data(), other.size(), e) == EnvironmentLoad::kWrongVersion);
  other = good;
  other.push_back(0);
  CHECK(readEnvironment(other.data(), other.size(), e) == EnvironmentLoad::kDamaged);
  // A side that would overflow 32 bits.
  other = good;
  other[6] = 9;
  other[8] = 0;
  other[9] = 8;
  CHECK(readEnvironment(other.data(), other.size(), e) == EnvironmentLoad::kDamaged);
  CHECK(readEnvironment(nullptr, 0, e) == EnvironmentLoad::kDamaged);
}
