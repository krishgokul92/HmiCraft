/**
 * Prepares files and prints what came out, for tools/prepare-proof.mts, which does the same with
 * the WebAssembly module and compares.
 *
 *   proof_prepare <file.png | .jpg | .hdr>...
 *
 * Per file and way: number of the file, way, hash of the section, its size, milliseconds, format,
 * and the two numbers of artz/prepare/harm.h in thousandths.
 */
#include <chrono>
#include <cmath>
#include <cstdio>
#include <string>

#include "common/recording.h"
#include "artz/environment.h"
#include "artz/hash.h"
#include "artz/picture.h"
#include "artz/prepare/decode.h"
#include "artz/prepare/environment.h"
#include "artz/prepare/etc2.h"
#include "artz/prepare/harm.h"
#include "artz/prepare/picture.h"
#include "artz/prepare/resize.h"

namespace {

using namespace artz::prepare;

struct Clock {
  std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();
  double milliseconds() const {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start)
        .count();
  }
};

void print(int file, const char* way, const Bytes& section, double ms, const char* format) {
  std::printf("%d %s %016llx %zu %.1f %s\n", file, way,
              static_cast<unsigned long long>(artz::hash64(section.data(), section.size())),
              section.size(), ms, format);
}

/** Reads every level back; the time of the first one. */
double readBack(const Bytes& section) {
  artz::Picture picture;
  if (artz::readPicture(section.data(), section.size(), picture) != artz::PictureLoad::kOk) return -1;
  double first = 0;
  for (uint32_t i = 0; i < picture.levelCount; i++) {
    const artz::PictureLevel& level = picture.levels[i];
    if (picture.format != artz::PictureFormat::kExact) continue;
    Bytes pixels(size_t{level.width} * level.height * 4);
    const Clock clock;
    if (artz::decodeLevel(picture, i, pixels.data()) != artz::PictureLoad::kOk) return -1;
    if (i == 0) first = clock.milliseconds();
  }
  return first;
}

bool picture(int file, const std::vector<uint8_t>& bytes) {
  const DecodedPicture decoded = decodePicture(bytes.data(), bytes.size());
  if (!decoded.error.empty()) {
    std::printf("%d error %s\n", file, decoded.error.c_str());
    return true;
  }
  static constexpr const char* kFormats[] = {"exact", "etc2", "etc2-alpha"};
  static constexpr const char* kWays[] = {"exact", "etc2", "auto"};
  Bytes compressed;
  for (int way = 0; way < 3; way++) {
    PictureOptions options;
    options.premultiply = true;
    options.mipmaps = way == 1;
    options.compression = static_cast<Compression>(way);
    const Clock clock;
    const PreparedPicture made = preparePicture(decoded.pixels, options);
    print(file, kWays[way], made.section, clock.milliseconds(),
          kFormats[static_cast<int>(made.format)]);
    const double read = readBack(made.section);
    if (read < 0) return false;
    if (way == 0) std::printf("%d read %.2f\n", file, read);
    if (way == 1) compressed = made.section;
  }
  ResizeOptions resize;
  resize.premultiply = true;
  const Pixels p = makeLevels(decoded.pixels, resize)[0];
  artz::Picture level;
  if (artz::readPicture(compressed.data(), compressed.size(), level) != artz::PictureLoad::kOk) {
    return false;
  }
  const Bytes blocks(level.levels[0].data, level.levels[0].data + level.levels[0].size);
  const Pixels back =
      decodeEtc2(blocks, p.width, p.height, level.format == artz::PictureFormat::kEtc2Alpha);
  const Harm harm = measureHarm(p, back, true, true);
  double squares = 0;
  for (size_t i = 0; i < p.data.size(); i++) {
    if (i % 4 == 3) continue;
    const double d = p.data[i] - back.data[i];
    squares += d * d;
  }
  squares = std::max(squares / static_cast<double>(p.data.size() / 4 * 3), 1e-9);
  std::printf("%d harm %.2f %.2f %.1f\n", file, harm.edges * 1000, harm.steps * 1000,
              10 * std::log10(255 * 255 / squares));
  return true;
}

bool light(int file, const std::vector<uint8_t>& bytes) {
  const DecodedPanorama decoded = decodeRadiance(bytes.data(), bytes.size());
  if (!decoded.error.empty()) {
    std::printf("%d error %s\n", file, decoded.error.c_str());
    return true;
  }
  const Clock clock;
  const Bytes section = prepareEnvironment(decoded.panorama, true);
  print(file, "light", section, clock.milliseconds(), "rgb9e5");
  artz::Environment e{};
  return artz::readEnvironment(section.data(), section.size(), e) == artz::EnvironmentLoad::kOk;
}

}  // namespace

int main(int argc, char** argv) {
  for (int i = 1; i < argc; i++) {
    const std::string path = argv[i];
    const auto bytes = proof::readFile(argv[i]);
    const bool hdr = path.size() > 4 && path.compare(path.size() - 4, 4, ".hdr") == 0;
    if (!(hdr ? light(i, bytes) : picture(i, bytes))) {
      std::fprintf(stderr, "%s: the section cannot be read back\n", argv[i]);
      return 1;
    }
  }
  return 0;
}
