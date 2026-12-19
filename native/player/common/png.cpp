// PNG pictures for the check of a kit (png.h), after RFC 1950, RFC 1951 and the PNG specification.
#include "png.h"

#include <algorithm>
#include <array>
#include <climits>
#include <cstring>

namespace artz::player {

namespace {

constexpr uint8_t kSignature[8] = {137, 80, 78, 71, 13, 10, 26, 10};
constexpr int kLengthBase[29] = {3,  4,  5,  6,  7,  8,  9,  10, 11,  13,  15,  17,  19,  23, 27,
                                 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258};
constexpr int kLengthExtra[29] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2,
                                  2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
constexpr int kDistanceBase[30] = {1,    2,    3,    4,    5,    7,     9,     13,    17,  25,
                                   33,   49,   65,   97,   129,  193,   257,   385,   513, 769,
                                   1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577};
constexpr int kDistanceExtra[30] = {0, 0, 0, 0, 1, 1, 2, 2,  3,  3,  4,  4,  5,  5,  6,
                                    6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
/** The largest picture read: a check frame is the size of a screen. */
constexpr uint32_t kMaxSide = 16384;

uint32_t crc32(const uint8_t* p, size_t n) {
  static const std::array<uint32_t, 256> table = [] {
    std::array<uint32_t, 256> t{};
    for (uint32_t i = 0; i < 256; i++) {
      uint32_t c = i;
      for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320u ^ (c >> 1) : c >> 1;
      t[i] = c;
    }
    return t;
  }();
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < n; i++) crc = table[(crc ^ p[i]) & 0xFF] ^ (crc >> 8);
  return ~crc;
}

uint32_t adler32(const uint8_t* p, size_t n) {
  uint32_t a = 1, b = 0;
  while (n > 0) {
    const size_t chunk = std::min<size_t>(n, 5552);
    for (size_t i = 0; i < chunk; i++) {
      a += p[i];
      b += a;
    }
    a %= 65521;
    b %= 65521;
    p += chunk;
    n -= chunk;
  }
  return (b << 16) | a;
}

uint32_t be32(const uint8_t* p) {
  return (static_cast<uint32_t>(p[0]) << 24) | (static_cast<uint32_t>(p[1]) << 16) |
         (static_cast<uint32_t>(p[2]) << 8) | p[3];
}

void putBe32(std::vector<uint8_t>& out, uint32_t v) {
  for (int shift = 24; shift >= 0; shift -= 8) out.push_back(static_cast<uint8_t>(v >> shift));
}

// ---- Reading ----

/** Bits of a deflate stream, the lowest first. */
class BitReader {
 public:
  BitReader(const uint8_t* data, size_t size) : data_(data), size_(size) {}

  bool bits(int count, uint32_t& value) {
    while (have_ < count) {
      if (pos_ >= size_) return false;
      buffer_ |= static_cast<uint64_t>(data_[pos_++]) << have_;
      have_ += 8;
    }
    value = static_cast<uint32_t>(buffer_ & ((uint64_t{1} << count) - 1));
    buffer_ >>= count;
    have_ -= count;
    return true;
  }

  /** On to the next whole byte. */
  void align() {
    const int drop = have_ % 8;
    buffer_ >>= drop;
    have_ -= drop;
  }

 private:
  const uint8_t* data_;
  size_t size_;
  size_t pos_ = 0;
  uint64_t buffer_ = 0;
  int have_ = 0;
};

/** A canonical Huffman code: how many codes each length has, and the symbols in code order. */
struct Huffman {
  std::array<uint16_t, 16> count{};
  std::vector<uint16_t> symbol;

  /** False when the lengths give more codes than there is room for. */
  bool build(const uint8_t* lengths, int n) {
    count.fill(0);
    for (int i = 0; i < n; i++) count[lengths[i]]++;
    int left = 1;
    for (int len = 1; len <= 15; len++) {
      left <<= 1;
      left -= count[len];
      if (left < 0) return false;
    }
    std::array<uint16_t, 16> offset{};
    for (int len = 1; len < 15; len++) {
      offset[len + 1] = static_cast<uint16_t>(offset[len] + count[len]);
    }
    symbol.assign(static_cast<size_t>(n), 0);
    for (int s = 0; s < n; s++) {
      if (lengths[s] != 0) symbol[offset[lengths[s]]++] = static_cast<uint16_t>(s);
    }
    return true;
  }

  /** The next symbol, or -1. */
  int decode(BitReader& in) const {
    int code = 0, first = 0, index = 0;
    for (int len = 1; len <= 15; len++) {
      uint32_t bit = 0;
      if (!in.bits(1, bit)) return -1;
      code |= static_cast<int>(bit);
      const int n = count[len];
      if (code - n < first) return symbol[static_cast<size_t>(index + (code - first))];
      index += n;
      first += n;
      first <<= 1;
      code <<= 1;
    }
    return -1;
  }
};

bool fail(std::string& problem, const char* why) {
  problem = why;
  return false;
}

bool readDynamic(BitReader& in, Huffman& literals, Huffman& distances, std::string& problem) {
  uint32_t hlit = 0, hdist = 0, hclen = 0;
  if (!in.bits(5, hlit) || !in.bits(5, hdist) || !in.bits(4, hclen)) {
    return fail(problem, "the compressed data ends too early");
  }
  const int nlit = static_cast<int>(hlit) + 257, ndist = static_cast<int>(hdist) + 1;
  if (nlit > 286 || ndist > 30) return fail(problem, "the compressed data is damaged");
  static const uint8_t order[19] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
  uint8_t lengths[320] = {};
  for (uint32_t i = 0; i < hclen + 4; i++) {
    uint32_t v = 0;
    if (!in.bits(3, v)) return fail(problem, "the compressed data ends too early");
    lengths[order[i]] = static_cast<uint8_t>(v);
  }
  Huffman lengthCode;
  if (!lengthCode.build(lengths, 19)) return fail(problem, "the compressed data is damaged");
  std::fill(std::begin(lengths), std::end(lengths), uint8_t{0});
  int index = 0;
  while (index < nlit + ndist) {
    const int sym = lengthCode.decode(in);
    if (sym < 0) return fail(problem, "the compressed data is damaged");
    if (sym < 16) {
      lengths[index++] = static_cast<uint8_t>(sym);
      continue;
    }
    uint8_t len = 0;
    uint32_t v = 0;
    int repeat = 0;
    if (sym == 16) {
      if (index == 0 || !in.bits(2, v)) return fail(problem, "the compressed data is damaged");
      len = lengths[index - 1];
      repeat = 3 + static_cast<int>(v);
    } else if (sym == 17) {
      if (!in.bits(3, v)) return fail(problem, "the compressed data ends too early");
      repeat = 3 + static_cast<int>(v);
    } else {
      if (!in.bits(7, v)) return fail(problem, "the compressed data ends too early");
      repeat = 11 + static_cast<int>(v);
    }
    if (index + repeat > nlit + ndist) return fail(problem, "the compressed data is damaged");
    while (repeat-- > 0) lengths[index++] = len;
  }
  if (lengths[256] == 0) return fail(problem, "the compressed data is damaged");
  if (!literals.build(lengths, nlit) || !distances.build(lengths + nlit, ndist)) {
    return fail(problem, "the compressed data is damaged");
  }
  return true;
}

bool inflateRaw(BitReader& in, std::vector<uint8_t>& out, size_t limit, std::string& problem) {
  static const Huffman fixedLiterals = [] {
    uint8_t lengths[288];
    for (int i = 0; i < 288; i++) lengths[i] = i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8;
    Huffman h;
    h.build(lengths, 288);
    return h;
  }();
  static const Huffman fixedDistances = [] {
    uint8_t lengths[30];
    std::fill(std::begin(lengths), std::end(lengths), uint8_t{5});
    Huffman h;
    h.build(lengths, 30);
    return h;
  }();
  uint32_t last = 0;
  do {
    uint32_t type = 0;
    if (!in.bits(1, last) || !in.bits(2, type)) {
      return fail(problem, "the compressed data ends too early");
    }
    if (type == 0) {
      in.align();
      uint32_t len = 0, nlen = 0;
      if (!in.bits(16, len) || !in.bits(16, nlen) || (len ^ 0xFFFFu) != nlen) {
        return fail(problem, "the compressed data is damaged");
      }
      for (uint32_t i = 0; i < len; i++) {
        uint32_t b = 0;
        if (!in.bits(8, b)) return fail(problem, "the compressed data ends too early");
        out.push_back(static_cast<uint8_t>(b));
      }
    } else if (type == 1 || type == 2) {
      Huffman dynamicLiterals, dynamicDistances;
      if (type == 2 && !readDynamic(in, dynamicLiterals, dynamicDistances, problem)) return false;
      const Huffman& literals = type == 1 ? fixedLiterals : dynamicLiterals;
      const Huffman& distances = type == 1 ? fixedDistances : dynamicDistances;
      for (;;) {
        int sym = literals.decode(in);
        if (sym < 0) return fail(problem, "the compressed data is damaged");
        if (sym < 256) {
          out.push_back(static_cast<uint8_t>(sym));
        } else if (sym == 256) {
          break;
        } else {
          sym -= 257;
          if (sym >= 29) return fail(problem, "the compressed data is damaged");
          uint32_t extra = 0;
          if (!in.bits(kLengthExtra[sym], extra)) {
            return fail(problem, "the compressed data ends too early");
          }
          const size_t len = static_cast<size_t>(kLengthBase[sym]) + extra;
          const int d = distances.decode(in);
          if (d < 0 || d >= 30 || !in.bits(kDistanceExtra[d], extra)) {
            return fail(problem, "the compressed data is damaged");
          }
          const size_t distance = static_cast<size_t>(kDistanceBase[d]) + extra;
          if (distance > out.size()) return fail(problem, "the compressed data is damaged");
          const size_t from = out.size() - distance;
          for (size_t k = 0; k < len; k++) {
            const uint8_t b = out[from + k];
            out.push_back(b);
          }
        }
        if (out.size() > limit) return fail(problem, "the picture holds more data than it says");
      }
    } else {
      return fail(problem, "the compressed data is damaged");
    }
    if (out.size() > limit) return fail(problem, "the picture holds more data than it says");
  } while (last == 0);
  return true;
}

bool inflateLimited(const uint8_t* data, size_t size, std::vector<uint8_t>& out, size_t limit,
                    std::string& problem) {
  if (size < 6) return fail(problem, "the compressed data ends too early");
  const uint32_t header = (static_cast<uint32_t>(data[0]) << 8) | data[1];
  if ((data[0] & 0x0F) != 8 || header % 31 != 0 || (data[1] & 0x20) != 0) {
    return fail(problem, "the compressed data is not a zlib stream");
  }
  BitReader in(data + 2, size - 2);
  out.clear();
  if (!inflateRaw(in, out, limit, problem)) return false;
  in.align();
  uint32_t sum = 0;
  for (int i = 0; i < 4; i++) {
    uint32_t b = 0;
    if (!in.bits(8, b)) return fail(problem, "the compressed data ends too early");
    sum = (sum << 8) | b;
  }
  if (sum != adler32(out.data(), out.size())) {
    return fail(problem, "the compressed data is damaged (checksum)");
  }
  return true;
}

// ---- Writing ----

/** Bits of a deflate stream, the lowest first; Huffman codes go highest bit first. */
class BitWriter {
 public:
  explicit BitWriter(std::vector<uint8_t>& out) : out_(out) {}

  void put(uint32_t value, int count) {
    buffer_ |= static_cast<uint64_t>(value) << have_;
    have_ += count;
    while (have_ >= 8) {
      out_.push_back(static_cast<uint8_t>(buffer_));
      buffer_ >>= 8;
      have_ -= 8;
    }
  }

  void code(uint32_t code, int length) {
    uint32_t reversed = 0;
    for (int i = 0; i < length; i++) reversed = (reversed << 1) | ((code >> i) & 1);
    put(reversed, length);
  }

  void flush() {
    if (have_ > 0) out_.push_back(static_cast<uint8_t>(buffer_));
    buffer_ = 0;
    have_ = 0;
  }

 private:
  std::vector<uint8_t>& out_;
  uint64_t buffer_ = 0;
  int have_ = 0;
};

/** A literal, the end, or a length, with the fixed codes. */
void literal(BitWriter& w, int v) {
  if (v < 144) w.code(0x30u + static_cast<uint32_t>(v), 8);
  else if (v < 256) w.code(0x190u + static_cast<uint32_t>(v - 144), 9);
  else if (v < 280) w.code(static_cast<uint32_t>(v - 256), 7);
  else w.code(0xC0u + static_cast<uint32_t>(v - 280), 8);
}

void match(BitWriter& w, int length, int distance) {
  int l = 28;
  while (kLengthBase[l] > length) l--;
  literal(w, 257 + l);
  w.put(static_cast<uint32_t>(length - kLengthBase[l]), kLengthExtra[l]);
  int d = 29;
  while (kDistanceBase[d] > distance) d--;
  w.code(static_cast<uint32_t>(d), 5);
  w.put(static_cast<uint32_t>(distance - kDistanceBase[d]), kDistanceExtra[d]);
}

void chunk(std::vector<uint8_t>& out, const char* type, const std::vector<uint8_t>& data) {
  putBe32(out, static_cast<uint32_t>(data.size()));
  const size_t start = out.size();
  out.insert(out.end(), type, type + 4);
  out.insert(out.end(), data.begin(), data.end());
  putBe32(out, crc32(out.data() + start, out.size() - start));
}

int paeth(int a, int b, int c) {
  const int p = a + b - c;
  const int pa = p > a ? p - a : a - p, pb = p > b ? p - b : b - p, pc = p > c ? p - c : c - p;
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

}  // namespace

bool inflateZlib(const uint8_t* data, size_t size, std::vector<uint8_t>& out,
                 std::string& problem) {
  return inflateLimited(data, size, out, size_t{1} << 30, problem);
}

std::vector<uint8_t> deflateZlib(const uint8_t* data, size_t size) {
  std::vector<uint8_t> out = {0x78, 0x01};
  BitWriter w(out);
  w.put(1, 1);  // the last block
  w.put(1, 2);  // with the fixed codes
  constexpr int kHashBits = 15;
  constexpr size_t kWindow = 32768;
  constexpr int kChain = 24;
  constexpr size_t kGoodEnough = 128;
  std::vector<int32_t> head(size_t{1} << kHashBits, -1);
  std::vector<int32_t> previous(kWindow, -1);
  const auto hash = [&](size_t i) {
    const uint32_t v = (static_cast<uint32_t>(data[i]) << 16) |
                       (static_cast<uint32_t>(data[i + 1]) << 8) | data[i + 2];
    return (v * 2654435761u) >> (32 - kHashBits);
  };
  const auto insert = [&](size_t p) {
    if (p + 2 >= size) return;
    const uint32_t h = hash(p);
    previous[p & (kWindow - 1)] = head[h];
    head[h] = static_cast<int32_t>(p);
  };
  size_t i = 0;
  while (i < size) {
    size_t bestLength = 0, bestDistance = 0;
    if (i + 2 < size) {
      const size_t most = std::min<size_t>(258, size - i);
      int32_t candidate = head[hash(i)];
      for (int chain = kChain; candidate >= 0 && chain > 0; chain--) {
        const size_t c = static_cast<size_t>(candidate);
        const size_t distance = i - c;
        if (distance > kWindow) break;
        if (data[c + bestLength] == data[i + bestLength]) {
          size_t length = 0;
          while (length < most && data[c + length] == data[i + length]) length++;
          if (length > bestLength) {
            bestLength = length;
            bestDistance = distance;
            if (length >= kGoodEnough || length == most) break;
          }
        }
        const int32_t next = previous[c & (kWindow - 1)];
        if (next >= candidate) break;
        candidate = next;
      }
    }
    if (bestLength >= 3) {
      match(w, static_cast<int>(bestLength), static_cast<int>(bestDistance));
      for (size_t k = 0; k < bestLength; k++) insert(i + k);
      i += bestLength;
    } else {
      literal(w, data[i]);
      insert(i);
      i++;
    }
  }
  literal(w, 256);
  w.flush();
  putBe32(out, adler32(data, size));
  return out;
}

std::vector<uint8_t> encodePng(int width, int height, const uint8_t* rgba) {
  const size_t stride = static_cast<size_t>(width) * 4;
  std::vector<uint8_t> raw;
  raw.reserve((stride + 1) * static_cast<size_t>(height));
  std::vector<uint8_t> line(stride), best(stride);
  for (int y = 0; y < height; y++) {
    const uint8_t* row = rgba + static_cast<size_t>(y) * stride;
    const uint8_t* up = y > 0 ? row - stride : nullptr;
    int bestType = 0;
    long long bestScore = LLONG_MAX;
    // Each row with the filter that leaves the smallest differences.
    for (int type = 0; type < 5; type++) {
      long long score = 0;
      for (size_t x = 0; x < stride; x++) {
        const int a = x >= 4 ? row[x - 4] : 0;
        const int b = up != nullptr ? up[x] : 0;
        const int c = up != nullptr && x >= 4 ? up[x - 4] : 0;
        const int v = row[x];
        const int f = type == 0   ? v
                      : type == 1 ? v - a
                      : type == 2 ? v - b
                      : type == 3 ? v - ((a + b) >> 1)
                                  : v - paeth(a, b, c);
        const uint8_t byte = static_cast<uint8_t>(f & 0xFF);
        line[x] = byte;
        score += byte < 128 ? byte : 256 - byte;
      }
      if (score < bestScore) {
        bestScore = score;
        bestType = type;
        best = line;
      }
    }
    raw.push_back(static_cast<uint8_t>(bestType));
    raw.insert(raw.end(), best.begin(), best.end());
  }
  std::vector<uint8_t> out(std::begin(kSignature), std::end(kSignature));
  std::vector<uint8_t> header;
  putBe32(header, static_cast<uint32_t>(width));
  putBe32(header, static_cast<uint32_t>(height));
  header.insert(header.end(), {8, 6, 0, 0, 0});
  chunk(out, "IHDR", header);
  chunk(out, "IDAT", deflateZlib(raw.data(), raw.size()));
  chunk(out, "IEND", {});
  return out;
}

bool decodePng(const std::vector<uint8_t>& file, int& width, int& height,
               std::vector<uint8_t>& rgba, std::string& problem) {
  if (file.size() < 8 || std::memcmp(file.data(), kSignature, 8) != 0) {
    return fail(problem, "not a PNG picture");
  }
  size_t pos = 8;
  uint32_t w = 0, h = 0;
  int channels = 0;
  bool header = false, end = false;
  std::vector<uint8_t> compressed;
  while (pos + 12 <= file.size()) {
    const uint32_t length = be32(file.data() + pos);
    if (length > file.size() - pos - 12) return fail(problem, "the picture is damaged");
    const uint8_t* type = file.data() + pos + 4;
    const uint8_t* data = type + 4;
    if (crc32(type, length + 4) != be32(data + length)) {
      return fail(problem, "the picture is damaged (checksum)");
    }
    if (std::memcmp(type, "IHDR", 4) == 0) {
      if (length < 13) return fail(problem, "the picture is damaged");
      w = be32(data);
      h = be32(data + 4);
      const int depth = data[8], color = data[9];
      if (w == 0 || h == 0 || w > kMaxSide || h > kMaxSide) {
        return fail(problem, "the picture's size is not supported");
      }
      if (depth != 8) return fail(problem, "only pictures with 8 bits per channel are read");
      channels = color == 0 ? 1 : color == 2 ? 3 : color == 4 ? 2 : color == 6 ? 4 : 0;
      if (channels == 0) return fail(problem, "pictures with a palette are not read");
      if (data[10] != 0 || data[11] != 0) return fail(problem, "the picture is damaged");
      if (data[12] != 0) return fail(problem, "interlaced pictures are not read");
      header = true;
    } else if (std::memcmp(type, "IDAT", 4) == 0) {
      compressed.insert(compressed.end(), data, data + length);
    } else if (std::memcmp(type, "IEND", 4) == 0) {
      end = true;
      break;
    }
    pos += 12 + static_cast<size_t>(length);
  }
  if (!header || !end) return fail(problem, "the picture is damaged");
  const size_t stride = static_cast<size_t>(w) * static_cast<size_t>(channels);
  const size_t expected = (stride + 1) * h;
  std::vector<uint8_t> raw;
  if (!inflateLimited(compressed.data(), compressed.size(), raw, expected, problem)) return false;
  if (raw.size() != expected) return fail(problem, "the picture holds less data than it says");
  // Undo the filters in place: each row then follows its filter byte.
  const size_t bpp = static_cast<size_t>(channels);
  for (size_t y = 0; y < h; y++) {
    uint8_t* row = raw.data() + y * (stride + 1);
    const int type = row[0];
    uint8_t* cur = row + 1;
    const uint8_t* up = y > 0 ? cur - (stride + 1) : nullptr;
    for (size_t x = 0; x < stride; x++) {
      const int a = x >= bpp ? cur[x - bpp] : 0;
      const int b = up != nullptr ? up[x] : 0;
      const int c = up != nullptr && x >= bpp ? up[x - bpp] : 0;
      int add = 0;
      switch (type) {
        case 0: break;
        case 1: add = a; break;
        case 2: add = b; break;
        case 3: add = (a + b) >> 1; break;
        case 4: add = paeth(a, b, c); break;
        default: return fail(problem, "the picture is damaged");
      }
      cur[x] = static_cast<uint8_t>((cur[x] + add) & 0xFF);
    }
  }
  width = static_cast<int>(w);
  height = static_cast<int>(h);
  rgba.resize(static_cast<size_t>(w) * h * 4);
  for (size_t y = 0; y < h; y++) {
    const uint8_t* src = raw.data() + y * (stride + 1) + 1;
    uint8_t* dst = rgba.data() + y * static_cast<size_t>(w) * 4;
    for (size_t x = 0; x < w; x++, dst += 4, src += bpp) {
      switch (channels) {
        case 1: dst[0] = dst[1] = dst[2] = src[0]; dst[3] = 255; break;
        case 2: dst[0] = dst[1] = dst[2] = src[0]; dst[3] = src[1]; break;
        case 3: dst[0] = src[0]; dst[1] = src[1]; dst[2] = src[2]; dst[3] = 255; break;
        default: std::memcpy(dst, src, 4); break;
      }
    }
  }
  return true;
}

}  // namespace artz::player
