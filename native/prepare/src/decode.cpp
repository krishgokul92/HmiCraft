/**
 * Reads PNG and JPEG files with stb_image by Sean Barrett (MIT or public domain, license in
 * native/third_party/licenses/stb_image.txt). What that library leaves out is done here: the
 * color profile, 16-bit rounding and the orientation of photos.
 */
#include "artz/prepare/decode.h"

#include <cstdlib>
#include <cstring>

#include "artz/picture.h"

#ifdef _MSC_VER
#pragma warning(disable : 4505)  // Functions of stb_image that are not used.
#endif
#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_STATIC
#define STBI_ONLY_PNG
#define STBI_ONLY_JPEG
#define STBI_NO_STDIO
#define STBI_NO_LINEAR
#define STBI_NO_HDR
#define STBI_NO_SIMD  // One path on every computer, so the same file always gives the same pixels.
#include <stb_image.h>

namespace artz {
namespace prepare {
namespace {

constexpr uint8_t kPng[8] = {0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};

uint32_t big16(const uint8_t* p) { return uint32_t{p[0]} << 8 | p[1]; }
uint32_t big32(const uint8_t* p) { return big16(p) << 16 | big16(p + 2); }

// ------------------------------------------------------------------ PNG

/** A profile in an iCCP chunk: a name, the method 0 and zlib data. */
bool isSrgbChunk(const uint8_t* data, size_t size) {
  size_t name = 0;
  while (name < size && data[name] != 0) name++;
  if (name + 2 >= size) return false;
  int length = 0;
  char* profile = stbi_zlib_decode_malloc(reinterpret_cast<const char*>(data + name + 2),
                                          static_cast<int>(size - name - 2), &length);
  if (profile == nullptr) return false;
  const bool srgb =
      isSrgbProfile(reinterpret_cast<const uint8_t*>(profile), static_cast<size_t>(length));
  std::free(profile);
  return srgb;
}

/** What the chunks before the pixels say about color, the strongest word first. */
bool pngHasOtherColors(const uint8_t* bytes, size_t size) {
  const uint8_t* icc = nullptr;
  uint32_t iccSize = 0;
  bool srgb = false;
  int cicp = -1;
  bool otherGamma = false;
  bool otherPrimaries = false;
  size_t at = sizeof kPng;
  while (at + 12 <= size) {
    const uint32_t length = big32(bytes + at);
    const uint8_t* type = bytes + at + 4;
    const uint8_t* data = bytes + at + 8;
    if (length > size - at - 12) break;
    const auto is = [&](const char* name) { return std::memcmp(type, name, 4) == 0; };
    if (is("IDAT") || is("IEND")) break;
    if (is("iCCP")) {
      icc = data;
      iccSize = length;
    } else if (is("sRGB")) {
      srgb = true;
    } else if (is("cICP") && length == 4) {
      // Primaries 1 (BT.709) with the transfer function 13 (sRGB), as full-range RGB.
      cicp = data[0] == 1 && data[1] == 13 ? 1 : 0;
    } else if (is("gAMA") && length == 4) {
      const uint32_t gamma = big32(data);
      otherGamma = gamma < 45000 || gamma > 46000;  // 45455 stands for 1 / 2.2
    } else if (is("cHRM") && length == 32) {
      static constexpr int kSrgb[8] = {31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000};
      for (size_t i = 0; i < 8; i++) {
        const int d = static_cast<int>(big32(data + i * 4)) - kSrgb[i];
        if (d > 500 || d < -500) otherPrimaries = true;
      }
    }
    at += size_t{length} + 12;
  }
  if (cicp >= 0) return cicp == 0;
  if (icc != nullptr) return !isSrgbChunk(icc, iccSize);
  return !srgb && (otherGamma || otherPrimaries);
}

// ------------------------------------------------------------------ JPEG

/** What the segments before the pixels say. */
struct JpegNotes {
  Bytes profile;
  /** 1 to 8, as in EXIF. */
  uint32_t orientation = 1;
};

/** The orientation tag of an EXIF segment, or 1. */
uint32_t orientationOf(const uint8_t* tiff, size_t size) {
  if (size < 8) return 1;
  const bool little = tiff[0] == 'I';
  const auto u16 = [&](size_t at) {
    return little ? uint32_t{tiff[at]} | uint32_t{tiff[at + 1]} << 8 : big16(tiff + at);
  };
  const auto u32 = [&](size_t at) {
    return little ? u16(at) | u16(at + 2) << 16 : u16(at) << 16 | u16(at + 2);
  };
  const size_t list = u32(4);
  if (list > size || size - list < 2) return 1;
  const uint32_t count = u16(list);
  for (uint32_t i = 0; i < count; i++) {
    const size_t entry = list + 2 + size_t{i} * 12;
    if (entry + 12 > size) break;
    if (u16(entry) == 0x0112) {
      const uint32_t value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

JpegNotes readJpegNotes(const uint8_t* bytes, size_t size) {
  JpegNotes notes;
  size_t at = 2;
  while (at + 4 <= size && bytes[at] == 0xff) {
    const uint8_t marker = bytes[at + 1];
    if (marker == 0xff) {  // Padding.
      at++;
      continue;
    }
    if (marker == 0xda || marker == 0xd9) break;  // The pixels, or the end.
    const size_t length = big16(bytes + at + 2);
    if (length < 2 || length > size - at - 2) break;
    const uint8_t* data = bytes + at + 4;
    const size_t left = length - 2;
    if (marker == 0xe1 && left > 6 && std::memcmp(data, "Exif\0", 6) == 0) {
      notes.orientation = orientationOf(data + 6, left - 6);
    } else if (marker == 0xe2 && left > 14 && std::memcmp(data, "ICC_PROFILE", 12) == 0) {
      // Large profiles come in pieces; files keep them in order.
      notes.profile.insert(notes.profile.end(), data + 14, data + left);
    }
    at += length + 2;
  }
  return notes;
}

/** Turns and mirrors a photo as its EXIF orientation says. */
Pixels upright(const Pixels& in, uint32_t orientation) {
  const bool turned = orientation >= 5;
  Pixels out;
  out.width = turned ? in.height : in.width;
  out.height = turned ? in.width : in.height;
  out.data.resize(in.data.size());
  for (uint32_t y = 0; y < out.height; y++) {
    for (uint32_t x = 0; x < out.width; x++) {
      uint32_t fromX = turned ? y : x;
      uint32_t fromY = turned ? x : y;
      // 2: mirrored  3: half turn  4: upside down  5: along the diagonal  6, 7, 8: quarter turns
      if (orientation == 2 || orientation == 3 || orientation == 7 || orientation == 8) {
        fromX = in.width - 1 - fromX;
      }
      if (orientation == 3 || orientation == 4 || orientation == 6 || orientation == 7) {
        fromY = in.height - 1 - fromY;
      }
      std::memcpy(&out.data[(size_t{y} * out.width + x) * 4],
                  &in.data[(size_t{fromY} * in.width + fromX) * 4], 4);
    }
  }
  return out;
}

}  // namespace

DecodedPicture decodePicture(const uint8_t* bytes, size_t size) {
  DecodedPicture out;
  const bool png = size > sizeof kPng && std::memcmp(bytes, kPng, sizeof kPng) == 0;
  const bool jpeg = size > 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff;
  if (!png && !jpeg) {
    out.error = "not a PNG or JPEG file";
    return out;
  }
  if (size > 0x7fffffff) {
    out.error = "the file is too large";
    return out;
  }
  const int length = static_cast<int>(size);
  int width = 0, height = 0, channels = 0;
  if (stbi_info_from_memory(bytes, length, &width, &height, &channels) == 0) {
    out.error = std::string("the file is damaged (") + stbi_failure_reason() + ")";
    return out;
  }
  constexpr int kMax = static_cast<int>(kMaxPictureSide);
  if (width > kMax || height > kMax) {
    out.error = "the picture is " + std::to_string(width) + " × " + std::to_string(height) +
                " px; the largest side that can be used is " + std::to_string(kMax);
    return out;
  }
  Pixels& p = out.pixels;
  p.width = static_cast<uint32_t>(width);
  p.height = static_cast<uint32_t>(height);
  const size_t count = size_t{p.width} * p.height * 4;
  bool ok = false;
  if (png && stbi_is_16_bit_from_memory(bytes, length) != 0) {
    stbi_us* data = stbi_load_16_from_memory(bytes, length, &width, &height, &channels, 4);
    if (data != nullptr) {
      p.data.resize(count);
      for (size_t i = 0; i < count; i++) {
        p.data[i] = static_cast<uint8_t>((uint32_t{data[i]} * 255 + 32767) / 65535);
      }
      ok = true;
    }
    std::free(data);
  } else {
    stbi_uc* data = stbi_load_from_memory(bytes, length, &width, &height, &channels, 4);
    if (data != nullptr) {
      p.data.assign(data, data + count);
      ok = true;
    }
    std::free(data);
  }
  if (!ok) {
    out.error = std::string("the file is damaged (") + stbi_failure_reason() + ")";
    p = Pixels{};
    return out;
  }
  if (png) {
    out.otherColors = pngHasOtherColors(bytes, size);
  } else {
    const JpegNotes notes = readJpegNotes(bytes, size);
    out.otherColors =
        !notes.profile.empty() && !isSrgbProfile(notes.profile.data(), notes.profile.size());
    if (notes.orientation > 1) p = upright(p, notes.orientation);
  }
  return out;
}

}  // namespace prepare
}  // namespace artz
