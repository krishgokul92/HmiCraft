/**
 * Reads Radiance `.hdr` files: a text header, then pixels of 8 bits each for red, green, blue and
 * a common exponent. Written from the description in "Real Pixels" (Greg Ward, Graphics Gems II)
 * and the file format pages of Radiance.
 *
 * Like today's player, the reader takes 255 (not 256) as the largest number and leaves the
 * EXPOSURE line alone.
 */
#include <cctype>
#include <cstdlib>
#include <cstring>
#include <string>

#include "artz/picture.h"
#include "artz/prepare/environment.h"

namespace artz {
namespace prepare {
namespace {

constexpr size_t kLongestHeader = 64 * 1024;

class RadianceReader {
 public:
  RadianceReader(const uint8_t* bytes, size_t size) : at_(bytes), end_(bytes + size) {}

  DecodedPanorama read() {
    DecodedPanorama out;
    out.error = header();
    if (!out.error.empty()) return out;
    // The file has `lines_` rows of `length_` pixels each; which way they run comes later.
    std::vector<uint8_t> rgbe(size_t{lines_} * length_ * 4);
    for (uint32_t i = 0; i < lines_; i++) {
      if (!line(&rgbe[size_t{i} * length_ * 4],
                i == 0 ? nullptr : &rgbe[size_t{i - 1} * length_ * 4])) {
        out.error = "the pixels end or are damaged at line " + std::to_string(i + 1) + " of " +
                    std::to_string(lines_);
        return out;
      }
    }
    Panorama& p = out.panorama;
    p.width = byRows_ ? length_ : lines_;
    p.height = byRows_ ? lines_ : length_;
    p.channels = 3;
    p.data.resize(size_t{p.width} * p.height * 3);
    for (uint32_t y = 0; y < p.height; y++) {
      for (uint32_t x = 0; x < p.width; x++) {
        const uint32_t column = mirrored_ ? p.width - 1 - x : x;
        const uint32_t row = upsideDown_ ? p.height - 1 - y : y;
        const size_t i = byRows_ ? size_t{row} * length_ + column : size_t{column} * length_ + row;
        toLight(&rgbe[i * 4], &p.data[(size_t{y} * p.width + x) * 3]);
      }
    }
    return out;
  }

 private:
  // -------------------------------------------------------------- header

  bool textLine(std::string& out) {
    out.clear();
    const uint8_t* start = at_;
    while (at_ < end_ && *at_ != '\n') {
      if (static_cast<size_t>(at_ - start) > kLongestHeader) return false;
      out.push_back(static_cast<char>(*at_++));
    }
    if (at_ == end_) return false;
    at_++;
    if (!out.empty() && out.back() == '\r') out.pop_back();
    return true;
  }

  std::string header() {
    std::string text;
    if (!textLine(text) || text.compare(0, 2, "#?") != 0) return "not a Radiance .hdr file";
    std::string format;
    for (;;) {
      if (!textLine(text)) return "the file ends inside its header";
      size_t from = text.find_first_not_of(" \t");
      if (from == std::string::npos) break;  // The empty line that ends the header.
      if (text.compare(from, 7, "FORMAT=") == 0) {
        from = text.find_first_not_of(" \t", from + 7);
        const size_t to = text.find_last_not_of(" \t");
        if (from != std::string::npos) format = text.substr(from, to - from + 1);
      }
    }
    if (format == "32-bit_rle_xyze") return "the file has XYZE colors; save it with RGBE colors";
    if (!format.empty() && format != "32-bit_rle_rgbe") return "unknown format " + format;
    if (!textLine(text)) return "the file ends inside its header";
    return resolution(text);
  }

  /** `-Y 512 +X 1024`: 512 lines from top to bottom, each from left to right. */
  std::string resolution(const std::string& text) {
    const std::string wrong = "the size line \"" + text.substr(0, 60) + "\" is not valid";
    const char* p = text.c_str();
    char axis[2];
    bool minus[2];
    uint32_t size[2];
    for (int i = 0; i < 2; i++) {
      while (*p == ' ') p++;
      if (*p != '+' && *p != '-') return wrong;
      minus[i] = *p++ == '-';
      if (*p != 'X' && *p != 'Y') return wrong;
      axis[i] = *p++;
      while (*p == ' ') p++;
      if (std::isdigit(static_cast<unsigned char>(*p)) == 0) return wrong;
      char* after = nullptr;
      const unsigned long n = std::strtoul(p, &after, 10);
      p = after;
      if (n < 1) return wrong;
      if (n > kMaxPictureSide) {
        return "the largest side that can be used is " + std::to_string(kMaxPictureSide) + " px";
      }
      size[i] = static_cast<uint32_t>(n);
    }
    while (*p == ' ') p++;
    if (*p != 0 || axis[0] == axis[1]) return wrong;
    byRows_ = axis[0] == 'Y';
    lines_ = size[0];
    length_ = size[1];
    // The usual order is Y from the top (falling) and X from the left (rising).
    upsideDown_ = !minus[byRows_ ? 0 : 1];
    mirrored_ = minus[byRows_ ? 1 : 0];
    return "";
  }

  // -------------------------------------------------------------- pixels

  size_t left() const { return static_cast<size_t>(end_ - at_); }

  bool line(uint8_t* out, const uint8_t* before) {
    if (length_ >= 8 && length_ <= 0x7fff && left() >= 4 && at_[0] == 2 && at_[1] == 2 &&
        at_[2] < 128) {
      return runsPerChannel(out);
    }
    return pixels(out, before);
  }

  /** The new coding: four channels, one after the other, each in runs. */
  bool runsPerChannel(uint8_t* out) {
    if ((uint32_t{at_[2]} << 8 | at_[3]) != length_) return false;
    at_ += 4;
    for (size_t c = 0; c < 4; c++) {
      uint32_t x = 0;
      while (x < length_) {
        if (left() < 2) return false;
        uint32_t count = *at_++;
        const bool run = count > 128;
        if (run) count -= 128;
        if (count == 0 || count > length_ - x || (!run && count > left())) return false;
        for (uint32_t i = 0; i < count; i++) out[size_t{x++} * 4 + c] = run ? *at_ : at_[i];
        at_ += run ? 1 : count;
      }
    }
    return true;
  }

  /** The old coding: pixels, where 1 1 1 n repeats the last one n times. */
  bool pixels(uint8_t* out, const uint8_t* before) {
    uint32_t x = 0;
    int shift = 0;
    while (x < length_) {
      if (left() < 4) return false;
      const uint8_t* p = at_;
      at_ += 4;
      if (p[0] == 1 && p[1] == 1 && p[2] == 1) {
        if (shift > 24) return false;
        const uint64_t count = uint64_t{p[3]} << shift;
        shift += 8;
        // At the start of a line the last pixel is the one that ended the line before.
        const uint8_t* last =
            x > 0 ? out + size_t{x - 1} * 4
                  : (before != nullptr ? before + size_t{length_ - 1} * 4 : nullptr);
        if (last == nullptr || count > length_ - x) return false;
        for (uint64_t i = 0; i < count; i++) std::memcpy(out + size_t{x++} * 4, last, 4);
      } else {
        std::memcpy(out + size_t{x++} * 4, p, 4);
        shift = 0;
      }
    }
    return true;
  }

  static void toLight(const uint8_t* rgbe, float* out) {
    // 2^(e - 128) / 255; the tiny numbers below 2^-120 are black.
    double scale = 0;
    if (rgbe[3] > 8) {
      const uint64_t bits = static_cast<uint64_t>(rgbe[3] - 128 + 1023) << 52;
      std::memcpy(&scale, &bits, sizeof scale);
      scale /= 255;
    }
    for (size_t c = 0; c < 3; c++) out[c] = static_cast<float>(rgbe[c] * scale);
  }

  const uint8_t* at_;
  const uint8_t* end_;
  uint32_t lines_ = 0;
  uint32_t length_ = 0;
  bool byRows_ = true;
  bool upsideDown_ = false;
  bool mirrored_ = false;
};

}  // namespace

DecodedPanorama decodeRadiance(const uint8_t* bytes, size_t size) {
  return RadianceReader(bytes, size).read();
}

}  // namespace prepare
}  // namespace artz
