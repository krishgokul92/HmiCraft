/**
 * Writes exact pictures (artz/picture.h). Two passes: the first one counts which numbers come up in
 * which case, then codes are made for them, and the second one writes.
 *
 * All decisions are made with whole numbers, so every computer makes the same bytes.
 */
#include "artz/prepare/exact.h"

#include <algorithm>
#include <array>

#include "artz/math.h"
#include "picture_codec.h"

namespace artz {
namespace prepare {
namespace {

using namespace picture_codec;

// ------------------------------------------------------------------ bits

class BitWriter {
 public:
  void put(uint32_t value, int bits) {
    bits_ |= uint64_t{value} << count_;
    count_ += bits;
    while (count_ >= 8) {
      out_.push_back(static_cast<uint8_t>(bits_));
      bits_ >>= 8;
      count_ -= 8;
    }
  }
  Bytes finish() {
    if (count_ > 0) out_.push_back(static_cast<uint8_t>(bits_));
    return std::move(out_);
  }

 private:
  Bytes out_;
  uint64_t bits_ = 0;
  int count_ = 0;
};

// ------------------------------------------------------------------ sizes

/** log2 in steps of 1/4096. */
class Log2 {
 public:
  Log2() {
    const double log2 = math::log(2.0);
    for (uint32_t i = 0; i < kSteps; i++) {
      table_[i] = static_cast<uint32_t>(math::log(1.0 + i / double{kSteps}) / log2 * 4096.0 + 0.5);
    }
  }
  uint64_t operator()(uint32_t x) const {
    uint32_t whole = 0;
    while (x >> whole >= 2) whole++;
    const uint32_t mantissa = whole <= 11 ? x << (11 - whole) : x >> (whole - 11);
    return uint64_t{whole} * 4096 + table_[mantissa - kSteps];
  }

 private:
  static constexpr uint32_t kSteps = 2048;
  std::array<uint32_t, kSteps> table_;
};

const Log2& log2Table() {
  static const Log2 table;
  return table;
}

/** How often each symbol comes up. */
struct Counts {
  std::array<uint32_t, kGreenSymbols> of{};
  uint32_t total = 0;

  void add(uint32_t symbol) {
    of[symbol]++;
    total++;
  }
  void add(const Counts& other) {
    for (size_t i = 0; i < of.size(); i++) of[i] += other.of[i];
    total += other.total;
  }

  /** About the bits of all symbols and of their table, in steps of 1/4096. */
  uint64_t size() const {
    if (total == 0) return 0;
    const Log2& log2 = log2Table();
    uint64_t bits = total * log2(total);
    uint64_t used = 0;
    for (const uint32_t n : of) {
      if (n == 0) continue;
      bits -= n * log2(n);
      used++;
    }
    return bits + (16 + used * 4) * 4096;
  }
};

// ------------------------------------------------------------------ codes

/** One table of codes, at most `kMaxCodeBits` long. */
struct Code {
  std::array<uint8_t, kGreenSymbols> length{};
  /** The lowest bit comes first. */
  std::array<uint16_t, kGreenSymbols> bits{};
  bool single = false;
};

/**
 * The best lengths up to the limit, by the package-merge method (Larmore and Hirschberg): a coin
 * of every used symbol lies in each of the 11 rows; pairs of coins of one row are coins of the
 * next. The 2n - 2 lightest coins of the last row say how long the codes are.
 */
Code makeCode(const Counts& counts, uint32_t symbols) {
  Code code;
  struct Coin {
    uint64_t weight;
    /** A symbol, or -1 - index of the first of two coins in the row before. */
    int32_t source;
  };
  std::vector<Coin> leaves;
  for (uint32_t s = 0; s < symbols; s++) {
    if (counts.of[s] > 0) leaves.push_back({counts.of[s], static_cast<int32_t>(s)});
  }
  if (leaves.empty()) leaves.push_back({1, 0});
  if (leaves.size() == 1) {
    code.length[static_cast<size_t>(leaves[0].source)] = 1;
    code.single = true;
    return code;
  }
  // By weight, then by symbol: the order must not depend on the sorting function.
  std::sort(leaves.begin(), leaves.end(), [](const Coin& a, const Coin& b) {
    return a.weight != b.weight ? a.weight < b.weight : a.source < b.source;
  });
  std::vector<std::vector<Coin>> rows(kMaxCodeBits);
  rows[0] = leaves;
  for (size_t r = 1; r < rows.size(); r++) {
    const std::vector<Coin>& before = rows[r - 1];
    size_t leaf = 0;
    size_t pair = 0;
    while (leaf < leaves.size() || pair + 1 < before.size()) {
      const bool hasPair = pair + 1 < before.size();
      const uint64_t weight = hasPair ? before[pair].weight + before[pair + 1].weight : 0;
      if (!hasPair || (leaf < leaves.size() && leaves[leaf].weight <= weight)) {
        rows[r].push_back(leaves[leaf++]);
      } else {
        rows[r].push_back({weight, -1 - static_cast<int32_t>(pair)});
        pair += 2;
      }
    }
  }
  // Coins are taken from the front of each row, so a count per row is enough.
  size_t taken = 2 * leaves.size() - 2;
  for (size_t r = rows.size(); r-- > 0;) {
    size_t pairs = 0;
    for (size_t i = 0; i < taken; i++) {
      const int32_t source = rows[r][i].source;
      if (source >= 0) {
        code.length[static_cast<size_t>(source)]++;
      } else {
        pairs++;
      }
    }
    taken = pairs * 2;
  }

  uint32_t ofLength[kMaxCodeBits + 1] = {};
  for (uint32_t s = 0; s < symbols; s++) ofLength[code.length[s]]++;
  ofLength[0] = 0;
  uint32_t next[kMaxCodeBits + 1] = {};
  for (int n = 1; n <= kMaxCodeBits; n++) next[n] = (next[n - 1] + ofLength[n - 1]) << 1;
  for (uint32_t s = 0; s < symbols; s++) {
    const int n = code.length[s];
    uint32_t c = n > 0 ? next[n]++ : 0;
    uint32_t reversed = 0;
    for (int i = 0; i < n; i++, c >>= 1) reversed = (reversed << 1) | (c & 1);
    code.bits[s] = static_cast<uint16_t>(reversed);
  }
  return code;
}

void writeCode(const Code& code, uint32_t symbols, BitWriter& out) {
  uint32_t last = 0;
  uint32_t place = 0;
  while (place < symbols) {
    const uint32_t length = code.length[symbolAt(place)];
    uint32_t run = 1;
    while (place + run < symbols && code.length[symbolAt(place + run)] == length) run++;
    if (length == 0) {
      if (place + run == symbols) {
        out.put(15, 4);
      } else if (run >= 11) {
        run = std::min(run, 138u);
        out.put(14, 4);
        out.put(run - 11, 7);
      } else if (run >= 3) {
        out.put(13, 4);
        out.put(run - 3, 3);
      } else {
        run = 1;
        out.put(0, 4);
        last = 0;
      }
    } else if (length == last && run >= 3) {
      run = std::min(run, 6u);
      out.put(12, 4);
      out.put(run - 3, 2);
    } else {
      run = 1;
      out.put(length, 4);
      last = length;
    }
    place += run;
  }
}

/** The numbers of one kind: counted per case, then coded with one table for similar cases. */
class Kind {
 public:
  Kind(uint32_t cases, uint32_t symbols) : counts_(cases), symbols_(symbols) {}

  void count(uint32_t c, uint32_t symbol) { counts_[c].add(symbol); }

  /** Joins cases as long as that makes the whole smaller, then makes the codes. */
  void makeCodes() {
    struct Group {
      Counts counts;
      uint64_t size;
      std::vector<uint32_t> cases;
    };
    std::vector<Group> groups;
    for (uint32_t c = 0; c < counts_.size(); c++) {
      if (counts_[c].total > 0) groups.push_back({counts_[c], counts_[c].size(), {c}});
    }
    if (groups.empty()) groups.push_back({Counts{}, 0, {}});
    const auto together = [](const Group& a, const Group& b) {
      Counts sum = a.counts;
      sum.add(b.counts);
      return sum.size();
    };
    // joined[a][b] for a < b: the size of both as one.
    std::vector<std::vector<uint64_t>> joined(groups.size());
    for (size_t a = 0; a < groups.size(); a++) {
      joined[a].resize(groups.size());
      for (size_t b = a + 1; b < groups.size(); b++) joined[a][b] = together(groups[a], groups[b]);
    }
    for (;;) {
      size_t bestA = 0, bestB = 0;
      uint64_t best = 0;
      for (size_t a = 0; a < groups.size(); a++) {
        for (size_t b = a + 1; b < groups.size(); b++) {
          const uint64_t apart = groups[a].size + groups[b].size;
          if (joined[a][b] < apart && apart - joined[a][b] > best) {
            best = apart - joined[a][b];
            bestA = a;
            bestB = b;
          }
        }
      }
      if (best == 0) break;
      Group& into = groups[bestA];
      const Group& from = groups[bestB];
      into.counts.add(from.counts);
      into.size = joined[bestA][bestB];
      into.cases.insert(into.cases.end(), from.cases.begin(), from.cases.end());
      const auto gone = static_cast<std::ptrdiff_t>(bestB);
      groups.erase(groups.begin() + gone);
      joined.erase(joined.begin() + gone);
      for (auto& row : joined) row.erase(row.begin() + gone);
      for (size_t i = 0; i < groups.size(); i++) {
        if (i == bestA) continue;
        joined[std::min(i, bestA)][std::max(i, bestA)] = together(groups[i], groups[bestA]);
      }
    }
    tableOf_.assign(counts_.size(), 0);
    for (size_t g = 0; g < groups.size(); g++) {
      codes_.push_back(makeCode(groups[g].counts, symbols_));
      for (const uint32_t c : groups[g].cases) tableOf_[c] = static_cast<uint8_t>(g);
    }
  }

  void writeCodes(BitWriter& out) const {
    out.put(static_cast<uint32_t>(codes_.size() - 1), 5);
    if (codes_.size() > 1) {
      for (const uint8_t t : tableOf_) out.put(t, 5);
    }
    for (const Code& code : codes_) writeCode(code, symbols_, out);
  }

  void write(uint32_t c, uint32_t symbol, BitWriter& out) const {
    const Code& code = codes_[tableOf_[c]];
    if (!code.single) out.put(code.bits[symbol], code.length[symbol]);
  }

 private:
  std::vector<Counts> counts_;
  uint32_t symbols_;
  std::vector<uint8_t> tableOf_;
  std::vector<Code> codes_;
};

// ------------------------------------------------------------------ pixels

/** The pixels around one, as the reader sees them. */
struct Around {
  Pixel left, above, corner, aboveRight;
};

class ExactEncoder {
 public:
  ExactEncoder(const Pixels& pixels, bool opaque) : p_(pixels), opaque_(opaque) {
    const Log2& log2 = log2Table();
    for (uint32_t i = 0; i < 256; i++) {
      cost_[i] = static_cast<uint16_t>(log2(1 + (i < 128 ? i : 256 - i)) / 16);
    }
  }

  Bytes encode() {
    choosePredictors();
    Kind green(kGreenCases, kGreenSymbols), red(kRedBlueCases, kResiduals),
        blue(kRedBlueCases, kResiduals), alpha(kAlphaCases, kResiduals);
    eachToken([&](const Token& t) {
      green.count(t.busy, t.green);
      if (t.green >= kResiduals) return;
      if (!opaque_) alpha.count(t.alphaCase, t.alpha);
      red.count(redCase(t.busy, t.green), t.red);
      blue.count(blueCase(t.busy, t.green, t.red), t.blue);
    });
    green.makeCodes();
    red.makeCodes();
    blue.makeCodes();
    if (!opaque_) alpha.makeCodes();

    BitWriter out;
    out.put((fromGreen_ ? 1 : 0) | (alphaFromGreen_ ? 2 : 0), 8);
    green.writeCodes(out);
    red.writeCodes(out);
    blue.writeCodes(out);
    if (!opaque_) alpha.writeCodes(out);
    eachToken([&](const Token& t) {
      if (t.rowStart) out.put(t.predictor, 3);
      green.write(t.busy, t.green, out);
      if (t.green >= kResiduals) {
        if (t.green < kResiduals + kRestOfRow) {
          out.put(t.more, static_cast<int>(t.green - kResiduals));
        }
        return;
      }
      if (!opaque_) alpha.write(t.alphaCase, t.alpha, out);
      red.write(redCase(t.busy, t.green), t.red, out);
      blue.write(blueCase(t.busy, t.green, t.red), t.blue, out);
    });
    return out.finish();
  }

 private:
  struct Token {
    bool rowStart;
    uint8_t predictor;
    uint32_t busy;
    uint32_t alphaCase;
    uint32_t green, red, blue, alpha;
    /** The lower bits of the length of a run. */
    uint32_t more;
  };

  const uint8_t* pixel(uint32_t x, uint32_t y) const {
    return p_.data.data() + (size_t{y} * p_.width + x) * 4;
  }

  Around around(uint32_t x, uint32_t y) const {
    Around n;
    if (y == 0) {
      n.left = x > 0 ? load(pixel(x - 1, 0)) : Pixel{0, 0, 0, 255};
      n.above = n.corner = n.aboveRight = n.left;
      return n;
    }
    n.above = load(pixel(x, y - 1));
    n.left = x > 0 ? load(pixel(x - 1, y)) : n.above;
    n.corner = x > 0 ? load(pixel(x - 1, y - 1)) : n.above;
    n.aboveRight = x + 1 < p_.width ? load(pixel(x + 1, y - 1)) : n.above;
    return n;
  }

  struct Differences {
    uint32_t r, g, b, a;
  };

  template <int kPredictor>
  static Differences differencesOf(const Pixel& p, const Around& n) {
    const auto d = [](int value, int l, int u, int ul, int ur) {
      return static_cast<uint32_t>(value - predict<kPredictor>(l, u, ul, ur)) & 0xffu;
    };
    return {d(p.r, n.left.r, n.above.r, n.corner.r, n.aboveRight.r),
            d(p.g, n.left.g, n.above.g, n.corner.g, n.aboveRight.g),
            d(p.b, n.left.b, n.above.b, n.corner.b, n.aboveRight.b),
            d(p.a, n.left.a, n.above.a, n.corner.a, n.aboveRight.a)};
  }

  static Differences differences(int predictor, const Pixel& p, const Around& n) {
    switch (predictor) {
      case 0:
        return differencesOf<0>(p, n);
      case 1:
        return differencesOf<1>(p, n);
      case 2:
        return differencesOf<2>(p, n);
      case 3:
        return differencesOf<3>(p, n);
      case 4:
        return differencesOf<4>(p, n);
      case 5:
        return differencesOf<5>(p, n);
      default:
        return differencesOf<6>(p, n);
    }
  }

  /** About how many bits the differences of a row take, in three ways to store them. */
  struct RowCost {
    uint64_t green = 0;
    uint64_t redBlue = 0, redBlueFromGreen = 0;
    uint64_t alpha = 0, alphaFromGreen = 0;

    uint64_t best() const {
      return green + std::min(redBlue, redBlueFromGreen) + std::min(alpha, alphaFromGreen);
    }
  };

  void choosePredictors() {
    predictors_.assign(p_.height, 0);
    RowCost all;
    std::vector<Around> row(p_.width);
    for (uint32_t y = 0; y < p_.height; y++) {
      for (uint32_t x = 0; x < p_.width; x++) row[x] = around(x, y);
      RowCost best;
      for (int k = 0; k < (y == 0 ? 1 : kPredictors); k++) {
        RowCost cost;
        for (uint32_t x = 0; x < p_.width; x++) {
          const Differences d = differences(k, load(pixel(x, y)), row[x]);
          cost.green += cost_[d.g];
          cost.redBlue += cost_[d.r] + cost_[d.b];
          cost.redBlueFromGreen += cost_[(d.r - d.g) & 0xff] + cost_[(d.b - d.g) & 0xff];
          cost.alpha += cost_[d.a];
          cost.alphaFromGreen += cost_[(d.a - d.g) & 0xff];
        }
        if (k == 0 || cost.best() < best.best()) {
          best = cost;
          predictors_[y] = static_cast<uint8_t>(k);
        }
      }
      all.redBlue += best.redBlue;
      all.redBlueFromGreen += best.redBlueFromGreen;
      all.alpha += best.alpha;
      all.alphaFromGreen += best.alphaFromGreen;
    }
    fromGreen_ = all.redBlueFromGreen < all.redBlue;
    alphaFromGreen_ = !opaque_ && all.alphaFromGreen < all.alpha;
  }

  template <class Use>
  void eachToken(const Use& use) const {
    for (uint32_t y = 0; y < p_.height; y++) {
      const int predictor = predictors_[y];
      Token run{};
      uint32_t length = 0;
      bool start = true;
      const auto finishRun = [&](bool atEnd) {
        if (length == 0) return;
        uint32_t k = 0;
        while (length >> k >= 2) k++;
        run.green = kResiduals + (atEnd ? kRestOfRow : k);
        run.more = atEnd ? 0 : length - (1u << k);
        use(run);
        length = 0;
      };
      for (uint32_t x = 0; x < p_.width; x++) {
        const Around n = around(x, y);
        const Differences d = differences(predictor, load(pixel(x, y)), n);
        Token t{};
        t.busy = busyness(n.left, n.above, n.corner);
        t.predictor = static_cast<uint8_t>(predictor);
        t.rowStart = start;
        if ((d.r | d.g | d.b | d.a) == 0) {
          if (length++ == 0) {
            run = t;
            start = false;
          }
          continue;
        }
        finishRun(false);
        start = false;
        t.alphaCase = alphaCase(n.left, n.above, n.corner);
        t.green = d.g;
        t.red = (d.r - (fromGreen_ ? d.g : 0)) & 0xff;
        t.blue = (d.b - (fromGreen_ ? d.g : 0)) & 0xff;
        t.alpha = (d.a - (alphaFromGreen_ ? d.g : 0)) & 0xff;
        use(t);
      }
      finishRun(true);
    }
  }

  const Pixels& p_;
  bool opaque_;
  bool fromGreen_ = false;
  bool alphaFromGreen_ = false;
  std::array<uint16_t, 256> cost_{};
  std::vector<uint8_t> predictors_;
};

}  // namespace

Bytes encodeExact(const Pixels& pixels, bool opaque) {
  return ExactEncoder(pixels, opaque).encode();
}

}  // namespace prepare
}  // namespace artz
