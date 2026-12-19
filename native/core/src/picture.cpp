/** Reads the pictures of a package; the format is described in artz/picture.h. */
#include "artz/picture.h"

#include "artz/memory.h"
#include "etc2.h"
#include "picture_codec.h"

namespace artz {
namespace {

using namespace picture_codec;

constexpr uint8_t kMagic[4] = {'H', 'C', 'P', 'I'};
constexpr uint8_t kVersion = 1;
constexpr size_t kHeaderSize = 32;
constexpr size_t kLevelEntrySize = 8;

uint32_t read32(const uint8_t* p) {
  return uint32_t{p[0]} | uint32_t{p[1]} << 8 | uint32_t{p[2]} << 16 | uint32_t{p[3]} << 24;
}

uint32_t atLevel(uint32_t side, uint32_t level) {
  const uint32_t s = side >> level;
  return s == 0 ? 1 : s;
}

/** Levels down to 1 × 1. */
uint32_t allLevels(uint32_t width, uint32_t height) {
  uint32_t n = 1;
  while ((width | height) >> n != 0) n++;
  return n;
}

// ------------------------------------------------------------------ exact pictures

constexpr uint32_t kTableSize = 1u << kMaxCodeBits;

/** Reads bits, the lowest of each byte first. Behind the end there are zeros. */
class BitReader {
 public:
  BitReader(const uint8_t* bytes, size_t size) : at_(bytes), end_(bytes + size) {}

  /** Makes at least 56 bits ready. */
  void refill() {
    if (end_ - at_ >= 8) {
      const uint64_t next = uint64_t{read32(at_)} | uint64_t{read32(at_ + 4)} << 32;
      bits_ |= next << count_;
      const int bytes = (63 - count_) >> 3;
      at_ += bytes;
      count_ += bytes * 8;
      return;
    }
    while (count_ <= 56) {
      if (at_ < end_) {
        bits_ |= uint64_t{*at_++} << count_;
      } else {
        beyond_ += 8;
      }
      count_ += 8;
    }
  }
  uint32_t peek(int n) const { return static_cast<uint32_t>(bits_) & ((1u << n) - 1); }
  void skip(int n) {
    bits_ >>= n;
    count_ -= n;
  }
  /** At most 16 bits, which `refill` made ready. */
  uint32_t take(int n) {
    const uint32_t v = peek(n);
    skip(n);
    return v;
  }
  uint32_t read(int n) {
    refill();
    return take(n);
  }

  /** True once more bits were used than there are. */
  bool exhausted() const { return beyond_ > static_cast<size_t>(count_); }
  /** Every byte was used, and the bits left over in the last one are 0. */
  bool atEnd() {
    refill();
    const size_t left = static_cast<size_t>(end_ - at_) * 8 + static_cast<size_t>(count_);
    return left >= beyond_ && left - beyond_ < 8 && peek(8) == 0;
  }

 private:
  const uint8_t* at_;
  const uint8_t* end_;
  uint64_t bits_ = 0;
  int count_ = 0;
  /** Bits in `bits_` (and before) that do not exist. */
  size_t beyond_ = 0;
};

/** An entry of a decoding table: the symbol and, in the upper 4 bits, the length of its code. */
using Entry = uint16_t;

/** The tables of one kind of number, and which one each case uses. */
struct Codes {
  uint32_t first;
  uint8_t ofCase[32];
};

class ExactDecoder {
 public:
  ExactDecoder(const PictureLevel& level, bool opaque, uint8_t* pixels)
      : in_(level.data, level.size),
        width_(level.width),
        height_(level.height),
        opaque_(opaque),
        pixels_(pixels) {}

  PictureLoad decode() {
    const uint32_t flags = in_.read(8);
    if (flags > 3 || (opaque_ && flags > 1)) return PictureLoad::kDamaged;
    fromGreen_ = (flags & 1) != 0 ? 0xff : 0;
    alphaFromGreen_ = (flags & 2) != 0 ? 0xff : 0;
    if (!readCodes(green_, kGreenCases, kGreenSymbols) ||
        !readCodes(red_, kRedBlueCases, kResiduals) ||
        !readCodes(blue_, kRedBlueCases, kResiduals) ||
        (!opaque_ && !readCodes(alpha_, kAlphaCases, kResiduals))) {
      return noMemory_ ? PictureLoad::kNoMemory : PictureLoad::kDamaged;
    }
    for (uint32_t i = 0; i < kGreenCases; i++) greenOf_[i] = tableOf(green_, i);
    for (uint32_t i = 0; i < kRedBlueCases; i++) redOf_[i] = tableOf(red_, i);
    for (uint32_t i = 0; i < kRedBlueCases; i++) blueOf_[i] = tableOf(blue_, i);
    for (uint32_t i = 0; i < kAlphaCases; i++) {
      alphaOf_[i] = opaque_ ? nullptr : tableOf(alpha_, i);
    }
    for (uint32_t y = 0; y < height_; y++) {
      if (!row(y) || in_.exhausted()) return PictureLoad::kDamaged;
    }
    return in_.atEnd() ? PictureLoad::kOk : PictureLoad::kDamaged;
  }

 private:
  const Entry* tableOf(const Codes& codes, uint32_t c) const {
    return tables_.data() + size_t{codes.first + codes.ofCase[c]} * kTableSize;
  }

  // -------------------------------------------------------------- tables

  bool readCodes(Codes& codes, uint32_t cases, uint32_t symbols) {
    const uint32_t count = in_.read(5) + 1;
    if (count > cases) return false;
    for (uint32_t i = 0; i < cases; i++) {
      codes.ofCase[i] = count > 1 ? static_cast<uint8_t>(in_.read(5)) : 0;
      if (codes.ofCase[i] >= count) return false;
    }
    codes.first = static_cast<uint32_t>(tables_.size() / kTableSize);
    for (uint32_t i = 0; i < count; i++) {
      if (!readCode(symbols)) return false;
    }
    return true;
  }

  bool readCode(uint32_t symbols) {
    uint8_t lengths[kGreenSymbols] = {};
    uint32_t place = 0;
    uint8_t last = 0;
    while (place < symbols) {
      const uint32_t token = in_.read(4);
      uint32_t repeat = 1;
      uint8_t length = 0;
      if (token <= kMaxCodeBits) {
        length = last = static_cast<uint8_t>(token);
      } else if (token == 12) {
        repeat = 3 + in_.read(2);
        length = last;
      } else if (token == 13) {
        repeat = 3 + in_.read(3);
      } else if (token == 14) {
        repeat = 11 + in_.read(7);
      } else {
        repeat = symbols - place;
      }
      if (repeat > symbols - place || in_.exhausted()) return false;
      for (; repeat > 0; repeat--) lengths[symbolAt(place++)] = length;
    }
    return buildTable(lengths, symbols);
  }

  bool buildTable(const uint8_t* lengths, uint32_t symbols) {
    uint32_t counts[kMaxCodeBits + 1] = {};
    uint32_t used = 0;
    uint32_t only = 0;
    for (uint32_t s = 0; s < symbols; s++) {
      counts[lengths[s]]++;
      if (lengths[s] != 0) {
        used++;
        only = s;
      }
    }
    Entry* table = tables_.extend(kTableSize);
    if (table == nullptr) {
      noMemory_ = true;
      return false;
    }
    if (used == 1 && lengths[only] == 1) {
      // One symbol: nothing to tell apart, so no bits.
      for (uint32_t i = 0; i < kTableSize; i++) table[i] = static_cast<Entry>(only);
      return true;
    }
    // Codes must fill the table exactly, so that every pattern of bits means something.
    uint32_t next[kMaxCodeBits + 1] = {};
    uint32_t code = 0;
    for (int n = 1; n <= kMaxCodeBits; n++) {
      next[n] = code;
      code = (code + counts[n]) << 1;
      if (code > 1u << (n + 1)) return false;
    }
    if (code != 1u << (kMaxCodeBits + 1)) return false;
    for (uint32_t s = 0; s < symbols; s++) {
      const uint32_t n = lengths[s];
      if (n == 0) continue;
      uint32_t c = next[n]++;
      // The first bit of a code is the lowest one in the stream.
      uint32_t reversed = 0;
      for (uint32_t i = 0; i < n; i++, c >>= 1) reversed = (reversed << 1) | (c & 1);
      for (uint32_t i = reversed; i < kTableSize; i += 1u << n) {
        table[i] = static_cast<Entry>(s | n << 12);
      }
    }
    return true;
  }

  // -------------------------------------------------------------- pixels

  uint32_t symbol(const Entry* table) {
    const Entry e = table[in_.peek(kMaxCodeBits)];
    in_.skip(e >> 12);
    return e & 0xfffu;
  }

  bool row(uint32_t y) {
    uint8_t* out = pixels_ + size_t{y} * width_ * 4;
    switch (in_.read(3)) {
      case 0:
        return y == 0 ? pixels<0, true>(out) : pixels<0, false>(out);
      case 1:
        return y > 0 && pixels<1, false>(out);
      case 2:
        return y > 0 && pixels<2, false>(out);
      case 3:
        return y > 0 && pixels<3, false>(out);
      case 4:
        return y > 0 && pixels<4, false>(out);
      case 5:
        return y > 0 && pixels<5, false>(out);
      case 6:
        return y > 0 && pixels<6, false>(out);
      default:
        return false;
    }
  }

  template <int kPredictor, bool kFirstRow>
  bool pixels(uint8_t* out) {
    const uint8_t* aboveRow = kFirstRow ? out : out - size_t{width_} * 4;
    Pixel left = kFirstRow ? Pixel{0, 0, 0, 255} : load(aboveRow);
    Pixel corner = left;
    Pixel above = left;
    // Without a row above, everything comes from the left.
    Pixel aboveRight = left;
    uint32_t run = 0;
    for (uint32_t x = 0; x < width_; x++, out += 4) {
      if (kFirstRow) {
        corner = above = left;
      } else {
        above = aboveRight;
        if (x + 1 < width_) aboveRight = load(aboveRow + size_t{x + 1} * 4);
      }
      uint32_t dr = 0, dg = 0, db = 0, da = 0;
      if (run > 0) {
        run--;
      } else {
        in_.refill();
        const uint32_t busy = busyness(left, above, corner);
        const uint32_t first = symbol(greenOf_[busy]);
        if (first >= kResiduals) {
          const uint32_t k = first - kResiduals;
          const uint32_t left32 = width_ - x;
          run = k == kRestOfRow ? left32 : (1u << k) + in_.take(static_cast<int>(k));
          if (run > left32) return false;
          run--;
        } else {
          dg = first;
          if (!opaque_) {
            da = symbol(alphaOf_[alphaCase(left, above, corner)]) + (dg & alphaFromGreen_);
          }
          dr = symbol(redOf_[redCase(busy, dg)]);
          db = symbol(blueOf_[blueCase(busy, dg, dr)]);
          dr += dg & fromGreen_;
          db += dg & fromGreen_;
        }
      }
      const auto next = [](int l, int u, int ul, int ur, uint32_t d) {
        return static_cast<int>((static_cast<uint32_t>(predict<kPredictor>(l, u, ul, ur)) + d) &
                                0xff);
      };
      const Pixel p = {next(left.r, above.r, corner.r, aboveRight.r, dr),
                       next(left.g, above.g, corner.g, aboveRight.g, dg),
                       next(left.b, above.b, corner.b, aboveRight.b, db),
                       opaque_ ? 255 : next(left.a, above.a, corner.a, aboveRight.a, da)};
      out[0] = static_cast<uint8_t>(p.r);
      out[1] = static_cast<uint8_t>(p.g);
      out[2] = static_cast<uint8_t>(p.b);
      out[3] = static_cast<uint8_t>(p.a);
      corner = above;
      left = p;
    }
    return true;
  }

  BitReader in_;
  uint32_t width_;
  uint32_t height_;
  bool opaque_;
  bool noMemory_ = false;
  uint8_t* pixels_;
  uint32_t fromGreen_ = 0;
  uint32_t alphaFromGreen_ = 0;
  Buffer<Entry> tables_;
  Codes green_{}, red_{}, blue_{}, alpha_{};
  const Entry* greenOf_[kGreenCases] = {};
  const Entry* redOf_[kRedBlueCases] = {};
  const Entry* blueOf_[kRedBlueCases] = {};
  const Entry* alphaOf_[kAlphaCases] = {};
};

}  // namespace

PictureLoad readPicture(const uint8_t* bytes, size_t size, Picture& out) {
  if (size < kHeaderSize || std::memcmp(bytes, kMagic, sizeof kMagic) != 0) {
    return PictureLoad::kDamaged;
  }
  if (bytes[4] != kVersion) return PictureLoad::kWrongVersion;
  const uint8_t format = bytes[5];
  const uint8_t flags = bytes[6];
  out.levelCount = bytes[7];
  out.width = read32(bytes + 8);
  out.height = read32(bytes + 12);
  out.originalWidth = read32(bytes + 16);
  out.originalHeight = read32(bytes + 20);
  if (format > 2 || flags > 7 || read32(bytes + 24) != 0 || read32(bytes + 28) != 0) {
    return PictureLoad::kDamaged;
  }
  const auto validSide = [](uint32_t side) { return side >= 1 && side <= kMaxPictureSide; };
  if (!validSide(out.width) || !validSide(out.height) || !validSide(out.originalWidth) ||
      !validSide(out.originalHeight) || out.levelCount < 1 ||
      out.levelCount > allLevels(out.width, out.height)) {
    return PictureLoad::kDamaged;
  }
  out.format = static_cast<PictureFormat>(format);
  out.color = (flags & 1) != 0;
  out.opaque = (flags & 2) != 0;
  out.premultiplied = (flags & 4) != 0;
  // The format without alpha is for opaque pictures, the one with alpha for all others.
  if (out.format != PictureFormat::kExact && out.opaque != (out.format == PictureFormat::kEtc2)) {
    return PictureLoad::kDamaged;
  }
  size_t at = kHeaderSize + out.levelCount * kLevelEntrySize;
  if (at > size) return PictureLoad::kDamaged;
  for (uint32_t i = 0; i < out.levelCount; i++) {
    const uint8_t* entry = bytes + kHeaderSize + i * kLevelEntrySize;
    const uint32_t offset = read32(entry);
    PictureLevel& level = out.levels[i];
    level.width = atLevel(out.width, i);
    level.height = atLevel(out.height, i);
    level.size = read32(entry + 4);
    at = (at + 15) / 16 * 16;
    if (offset != at || at > size || level.size > size - at || level.size == 0) {
      return PictureLoad::kDamaged;
    }
    level.data = bytes + offset;
    at += level.size;
    if (out.format != PictureFormat::kExact) {
      const bool alpha = out.format == PictureFormat::kEtc2Alpha;
      if (level.size != etc2::sizeOf(level.width, level.height, alpha)) {
        return PictureLoad::kDamaged;
      }
    }
  }
  return at == size ? PictureLoad::kOk : PictureLoad::kDamaged;
}

PictureLoad decodeLevel(const Picture& picture, uint32_t level, uint8_t* pixels) {
  if (level >= picture.levelCount) return PictureLoad::kDamaged;
  const PictureLevel& from = picture.levels[level];
  if (picture.format == PictureFormat::kExact) {
    return ExactDecoder(from, picture.opaque, pixels).decode();
  }
  etc2::decode(from.data, from.width, from.height, picture.format == PictureFormat::kEtc2Alpha,
               pixels);
  return PictureLoad::kOk;
}

}  // namespace artz
