/**
 * The functions that `packages/deploy/src/prepare.ts` calls in the WebAssembly module. Every call
 * leaves one result, which the next call replaces: bytes, a few numbers and a text.
 */
#include <cstring>
#include <string>

#include "artz/hash.h"
#include "artz/prepare/decode.h"
#include "artz/prepare/environment.h"
#include "artz/prepare/picture.h"

#define ARTZ_EXPORT(name) extern "C" __attribute__((export_name(#name)))

namespace {

using namespace artz::prepare;

/** What the caller wrote for the next call. */
Bytes input;
std::vector<float> inputFloats;

Bytes result;
std::vector<float> resultFloats;
uint32_t numbers[6];
std::string text;

void clearResult() {
  result = Bytes();
  resultFloats = std::vector<float>();
  std::memset(numbers, 0, sizeof numbers);
  text.clear();
}

}  // namespace

/** Makes room for `size` bytes of input. */
ARTZ_EXPORT(inputBytes) uint8_t* inputBytes(size_t size) {
  clearResult();
  input.resize(size);
  return input.data();
}
ARTZ_EXPORT(inputNumbers) float* inputNumbers(size_t count) {
  clearResult();
  inputFloats.resize(count);
  return inputFloats.data();
}

ARTZ_EXPORT(resultBytes) const uint8_t* resultBytes() { return result.data(); }
ARTZ_EXPORT(resultSize) size_t resultSize() { return result.size(); }
ARTZ_EXPORT(resultNumbers) const float* resultNumbers() { return resultFloats.data(); }
ARTZ_EXPORT(resultCount) size_t resultCount() { return resultFloats.size(); }
ARTZ_EXPORT(resultNumber) uint32_t resultNumber(size_t i) { return numbers[i]; }
ARTZ_EXPORT(resultText) const char* resultText() { return text.data(); }
ARTZ_EXPORT(resultTextSize) size_t resultTextSize() { return text.size(); }
/** Gives the memory of input and result back to the module. */
ARTZ_EXPORT(clear) void clear() {
  clearResult();
  input = Bytes();
  inputFloats = std::vector<float>();
}

ARTZ_EXPORT(hash) uint64_t hash() { return artz::hash64(input.data(), input.size()); }

/** Bytes: RGBA. Numbers: width, height, 1 if the colors are not sRGB. Text: an error. */
ARTZ_EXPORT(decodePicture) void decodePictureFile() {
  DecodedPicture made = decodePicture(input.data(), input.size());
  input = Bytes();
  text = std::move(made.error);
  result = std::move(made.pixels.data);
  numbers[0] = made.pixels.width;
  numbers[1] = made.pixels.height;
  numbers[2] = made.otherColors ? 1 : 0;
}

/**
 * `flags`: 1 colors, 2 normals, 4 smaller levels, 8 premultiply, 16 multiplied. `compression`: see
 * `Compression`. Bytes: the section. Numbers: width, height, levels, format, 1 if opaque.
 */
ARTZ_EXPORT(picture)
void picture(uint32_t width, uint32_t height, uint32_t flags, uint32_t maxSize,
             uint32_t compression) {
  Pixels pixels;
  pixels.width = width;
  pixels.height = height;
  pixels.data = std::move(input);
  PictureOptions options;
  options.color = (flags & 1) != 0;
  options.normals = (flags & 2) != 0;
  options.mipmaps = (flags & 4) != 0;
  options.premultiply = (flags & 8) != 0;
  options.multiplied = (flags & 16) != 0;
  options.maxSize = maxSize;
  options.compression = static_cast<Compression>(compression);
  PreparedPicture made = preparePicture(pixels, options);
  result = std::move(made.section);
  numbers[0] = made.width;
  numbers[1] = made.height;
  numbers[2] = made.levels;
  numbers[3] = static_cast<uint32_t>(made.format);
  numbers[4] = made.opaque ? 1 : 0;
}

/** Floats: light. Numbers: width, height, channels. Text: an error. */
ARTZ_EXPORT(decodeHdr) void decodeHdr() {
  DecodedPanorama made = decodeRadiance(input.data(), input.size());
  input = Bytes();
  text = std::move(made.error);
  resultFloats = std::move(made.panorama.data);
  numbers[0] = made.panorama.width;
  numbers[1] = made.panorama.height;
  numbers[2] = made.panorama.channels;
}

/** Floats of a panorama, or of a cube when `height` is 0. Bytes: the section. */
ARTZ_EXPORT(environment)
void environment(uint32_t width, uint32_t height, uint32_t channels, uint32_t background) {
  if (height == 0) {
    CubePicture cube;
    cube.side = width;
    cube.channels = channels;
    cube.data = std::move(inputFloats);
    result = prepareEnvironment(cube, background != 0);
  } else {
    Panorama panorama;
    panorama.width = width;
    panorama.height = height;
    panorama.channels = channels;
    panorama.data = std::move(inputFloats);
    result = prepareEnvironment(panorama, background != 0);
  }
}
