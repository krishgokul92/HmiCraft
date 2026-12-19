/**
 * Writes ETC2 blocks. For every block all modes are tried and the one with the smallest error
 * wins:
 *
 * - individual and differential: two halves, each with one color and a table of four gray steps;
 * - planar: three corner colors, for smooth ramps;
 * - T and H: two colors that are far apart, for edges. Only where the others are not good enough.
 *
 * In each mode a first guess comes from averages, then neighbors in the coarse grid of colors are
 * tried as long as that helps. Whole numbers only, so every computer makes the same blocks.
 */
#include <algorithm>
#include <cstdint>

#include "etc2.h"
#include "etc2_tables.h"
#include "artz/prepare/etc2.h"

namespace artz {
namespace prepare {

using namespace etc2;
namespace {

constexpr uint32_t kNone = UINT32_MAX;

/** Weights of the squared errors of red, green and blue. */
struct Metric {
  int r, g, b;
};

/** 8 or 16 pixels, channel by channel. */
template <int N>
struct Group {
  int r[N], g[N], b[N];

  Rgb sum() const {
    Rgb s = {0, 0, 0};
    for (int i = 0; i < N; i++) {
      s.r += r[i];
      s.g += g[i];
      s.b += b[i];
    }
    return s;
  }
};

/** The error when every pixel takes the nearest of four colors. */
template <int N>
uint32_t errorOf(const Group<N>& p, const Rgb* colors, const Metric& metric) {
  int best[N];
  for (int i = 0; i < N; i++) best[i] = INT32_MAX;
  for (int c = 0; c < 4; c++) {
    const Rgb color = colors[c];
    for (int i = 0; i < N; i++) {
      const int r = p.r[i] - color.r, g = p.g[i] - color.g, b = p.b[i] - color.b;
      const int e = r * r * metric.r + g * g * metric.g + b * b * metric.b;
      best[i] = e < best[i] ? e : best[i];
    }
  }
  uint32_t sum = 0;
  for (int i = 0; i < N; i++) sum += static_cast<uint32_t>(best[i]);
  return sum;
}

/** The numbers of the nearest colors. */
template <int N>
void nearest(const Group<N>& p, const Rgb* colors, const Metric& metric, int* out) {
  for (int i = 0; i < N; i++) {
    int best = INT32_MAX;
    for (int c = 0; c < 4; c++) {
      const int r = p.r[i] - colors[c].r, g = p.g[i] - colors[c].g, b = p.b[i] - colors[c].b;
      const int e = r * r * metric.r + g * g * metric.g + b * b * metric.b;
      if (e < best) {
        best = e;
        out[i] = c;
      }
    }
  }
}

/** sum / count (of 8-bit numbers) as the nearest number of `levels` + 1 steps. */
int quantize(int sum, int count, int levels) {
  const int scale = count * 255;
  const int x = std::max(0, sum) * levels + scale / 2;
  return std::min(x / scale, levels);
}

// ------------------------------------------------------------------ halves

/** One color and table for half a block, and their error. */
struct Half {
  Rgb color = {0, 0, 0};
  int table = 0;
  uint32_t error = kNone;
};

/** Finds colors for one half of a block in 4 or 5 bits per channel. */
class HalfSearch {
 public:
  HalfSearch(const Group<8>& pixels, int bits, const Metric& metric)
      : p_(pixels), metric_(metric), bits_(bits), levels_((1 << bits) - 1) {
    const Rgb sum = p_.sum();
    const Rgb start = {quantize(sum.r, 8, levels_), quantize(sum.g, 8, levels_),
                       quantize(sum.b, 8, levels_)};
    for (int t = 0; t < 8; t++) tryColor(start, t);
    // Once the steps of the pixels are known, the best color is the average without them.
    for (int round = 0; round < 2 && best().error > 0; round++) {
      const Half from = best();
      for (int t = std::max(0, from.table - 1); t <= std::min(7, from.table + 1); t++) {
        tryColor(refit(sum, from.color, t), t);
      }
    }
    // Neighbors in the grid of colors, as long as one is better.
    for (int round = 0; round < 4 && best().error > 0; round++) {
      const Half from = best();
      for (const Rgb& d : kNeighbors) {
        const Rgb c = {from.color.r + d.r, from.color.g + d.g, from.color.b + d.b};
        if (!inRange(c)) continue;
        for (int t = std::max(0, from.table - 1); t <= std::min(7, from.table + 1); t++) {
          tryColor(c, t);
        }
      }
      if (best().error == from.error) break;
    }
  }

  const Half& best() const { return tried_[best_]; }

  /** The best of the tried colors, or a new one, that `other` can reach in differential mode. */
  Half nearTo(Rgb other, bool otherIsFirst) {
    Half found;
    for (int i = 0; i < count_; i++) {
      if (tried_[i].error < found.error && reaches(other, tried_[i].color, otherIsFirst)) {
        found = tried_[i];
      }
    }
    // The nearest color within reach.
    const Rgb want = best().color;
    const auto within = [&](int x, int o) {
      const int low = otherIsFirst ? o - 4 : o - 3;
      const int high = otherIsFirst ? o + 3 : o + 4;
      return std::min(std::max(x, std::max(low, 0)), std::min(high, levels_));
    };
    const Rgb c = {within(want.r, other.r), within(want.g, other.g), within(want.b, other.b)};
    for (int t = 0; t < 8; t++) {
      const uint32_t e = evaluate(c, t);
      if (e < found.error) found = {c, t, e};
    }
    return found;
  }

  static bool reaches(Rgb other, Rgb color, bool otherIsFirst) {
    const auto ok = [&](int o, int c) {
      const int d = otherIsFirst ? c - o : o - c;
      return d >= -4 && d <= 3;
    };
    return ok(other.r, color.r) && ok(other.g, color.g) && ok(other.b, color.b);
  }

  Rgb expand(Rgb c) const {
    return bits_ == 4 ? Rgb{from4(c.r), from4(c.g), from4(c.b)}
                      : Rgb{from5(c.r), from5(c.g), from5(c.b)};
  }

 private:
  static constexpr Rgb kNeighbors[] = {
      {1, 0, 0},    {-1, 0, 0}, {0, 1, 0},   {0, -1, 0}, {0, 0, 1},   {0, 0, -1}, {1, 1, 1},
      {-1, -1, -1}, {1, 0, 1},  {-1, 0, -1}, {1, 1, 0},  {-1, -1, 0}, {0, 1, 1},  {0, -1, -1}};
  static constexpr int kMostTried = 64;

  bool inRange(Rgb c) const {
    return c.r >= 0 && c.g >= 0 && c.b >= 0 && c.r <= levels_ && c.g <= levels_ && c.b <= levels_;
  }

  uint32_t evaluate(Rgb color, int table) const {
    const Rgb base = expand(color);
    Rgb colors[4];
    for (int i = 0; i < 4; i++) colors[i] = shifted(base, kEtcModifiers[table][i]);
    return errorOf(p_, colors, metric_);
  }

  void tryColor(Rgb color, int table) {
    int slot = count_;
    for (int i = 0; i < count_; i++) {
      const Half& h = tried_[i];
      if (h.color.r == color.r && h.color.g == color.g && h.color.b == color.b) {
        if (h.table == table) return;
        slot = i;
        break;
      }
    }
    const uint32_t error = evaluate(color, table);
    if (slot == count_) {
      if (count_ == kMostTried) return;
      tried_[count_++] = {color, table, error};
    } else if (error < tried_[slot].error) {
      tried_[slot] = {color, table, error};
    }
    if (error < tried_[best_].error) best_ = slot;
  }

  Rgb refit(Rgb sum, Rgb color, int table) const {
    const Rgb base = expand(color);
    Rgb colors[4];
    for (int i = 0; i < 4; i++) colors[i] = shifted(base, kEtcModifiers[table][i]);
    int index[8];
    nearest(p_, colors, metric_, index);
    int steps = 0;
    for (const int i : index) steps += kEtcModifiers[table][i];
    return {quantize(sum.r - steps, 8, levels_), quantize(sum.g - steps, 8, levels_),
            quantize(sum.b - steps, 8, levels_)};
  }

  const Group<8>& p_;
  const Metric& metric_;
  int bits_;
  int levels_;
  Half tried_[kMostTried];
  int count_ = 0;
  int best_ = 0;
};

constexpr Rgb HalfSearch::kNeighbors[];

// ------------------------------------------------------------------ blocks

/** A block in the order of its bytes: the highest bits first. */
uint64_t at(int value, int lowest) { return static_cast<uint64_t>(value) << lowest; }

/**
 * Three bits in front of `ab` and one in front of `cd` make the sum of both numbers, one of 5 and
 * one of 3 bits with a sign, leave 0…31. That is how a block says that it is T, H or planar.
 */
uint64_t overflowBits(int ab, int cd, int lowestOfFirst, int lowestOfSecond) {
  return ab + cd >= 4 ? at(7, lowestOfFirst) : at(1, lowestOfSecond);
}

class BlockEncoder {
 public:
  BlockEncoder(const Group<16>& pixels, const Metric& metric) : p_(pixels), metric_(metric) {}

  uint64_t encode() {
    halves(false);
    if (error_ > 0) halves(true);
    if (error_ > 0) planarMode();
    // About 1.5 steps per channel: less than anybody can see. Further search is for edges.
    if (error_ > static_cast<uint32_t>(16 * 2 * (metric_.r + metric_.g + metric_.b))) twoColors();
    return block_;
  }

 private:
  bool better(uint32_t error) {
    if (error >= error_) return false;
    error_ = error;
    return true;
  }

  static uint64_t indexBits(const int* index) {
    uint64_t bits = 0;
    for (int i = 0; i < 16; i++) bits |= at(index[i] >> 1, 16 + i) | at(index[i] & 1, i);
    return bits;
  }

  // -------------------------------------------------------------- individual and differential

  void halves(bool flipped) {
    Group<8> part[2];
    int place[2][8];
    int count[2] = {0, 0};
    for (int i = 0; i < 16; i++) {
      const int h = (flipped ? i % 4 : i / 4) / 2;
      const int k = count[h]++;
      part[h].r[k] = p_.r[i];
      part[h].g[k] = p_.g[i];
      part[h].b[k] = p_.b[i];
      place[h][k] = i;
    }
    const auto use = [&](const Half& a, const Half& b, bool differential, Rgb baseA, Rgb baseB) {
      if (!better(a.error + b.error)) return;
      uint64_t bits = at(a.table, 37) | at(b.table, 34) | at(flipped ? 1 : 0, 32);
      if (differential) {
        const auto difference = [](int x, int y) { return (y - x) & 7; };
        bits |= at(1, 33) | at(a.color.r, 59) | at(difference(a.color.r, b.color.r), 56) |
                at(a.color.g, 51) | at(difference(a.color.g, b.color.g), 48) | at(a.color.b, 43) |
                at(difference(a.color.b, b.color.b), 40);
      } else {
        bits |= at(a.color.r, 60) | at(b.color.r, 56) | at(a.color.g, 52) | at(b.color.g, 48) |
                at(a.color.b, 44) | at(b.color.b, 40);
      }
      int index[16];
      for (int h = 0; h < 2; h++) {
        Rgb colors[4];
        const int table = h == 0 ? a.table : b.table;
        for (int i = 0; i < 4; i++) {
          colors[i] = shifted(h == 0 ? baseA : baseB, kEtcModifiers[table][i]);
        }
        int found[8];
        nearest(part[h], colors, metric_, found);
        for (int k = 0; k < 8; k++) index[place[h][k]] = found[k];
      }
      block_ = bits | indexBits(index);
    };

    HalfSearch first5(part[0], 5, metric_), second5(part[1], 5, metric_);
    const auto differential = [&](const Half& a, const Half& b) {
      use(a, b, true, first5.expand(a.color), second5.expand(b.color));
    };
    if (HalfSearch::reaches(first5.best().color, second5.best().color, true)) {
      differential(first5.best(), second5.best());
    } else {
      // The colors are too far apart: one of them has to come nearer.
      differential(first5.best(), second5.nearTo(first5.best().color, true));
      differential(first5.nearTo(second5.best().color, false), second5.best());
      if (error_ > 0) {
        const HalfSearch first4(part[0], 4, metric_), second4(part[1], 4, metric_);
        use(first4.best(), second4.best(), false, first4.expand(first4.best().color),
            second4.expand(second4.best().color));
      }
    }
  }

  // -------------------------------------------------------------- planar

  /** The best corner numbers of one channel, with `bits` each, and their error. */
  static uint32_t planarChannel(const int* values, int bits, int* ohv) {
    const int levels = (1 << bits) - 1;
    const auto expand = [bits](int x) { return bits == 6 ? from6(x) : from7(x); };
    const auto errorAt = [&](int o, int h, int v) {
      const int eo = expand(o), eh = expand(h), ev = expand(v);
      uint32_t sum = 0;
      for (int i = 0; i < 16; i++) {
        const int d = values[i] - planar(eo, eh, ev, i / 4, i % 4);
        sum += static_cast<uint32_t>(d * d);
      }
      return sum;
    };
    // The plane of least squares through the 16 values; the corners are at (0, 0), (4, 0), (0, 4).
    int sum = 0, alongX = 0, alongY = 0;
    for (int i = 0; i < 16; i++) {
      sum += values[i];
      alongX += values[i] * (2 * (i / 4) - 3);
      alongY += values[i] * (2 * (i % 4) - 3);
    }
    // value = sum / 16 + (2x - 3) alongX / 80 + (2y - 3) alongY / 80, everything here × 80
    const int middle = sum * 5;
    ohv[0] = quantize(middle - 3 * alongX - 3 * alongY, 80, levels);
    ohv[1] = quantize(middle + 5 * alongX - 3 * alongY, 80, levels);
    ohv[2] = quantize(middle - 3 * alongX + 5 * alongY, 80, levels);
    uint32_t best = errorAt(ohv[0], ohv[1], ohv[2]);
    for (int round = 0; round < 3 && best > 0; round++) {
      const int from[3] = {ohv[0], ohv[1], ohv[2]};
      const uint32_t before = best;
      for (int k = 0; k < 27; k++) {
        const int o = from[0] + k % 3 - 1, h = from[1] + k / 3 % 3 - 1, v = from[2] + k / 9 - 1;
        if (std::min({o, h, v}) < 0 || std::max({o, h, v}) > levels) continue;
        const uint32_t e = errorAt(o, h, v);
        if (e < best) {
          best = e;
          ohv[0] = o;
          ohv[1] = h;
          ohv[2] = v;
        }
      }
      if (best == before) break;
    }
    return best;
  }

  void planarMode() {
    int r[3], g[3], b[3];
    uint32_t error = planarChannel(p_.r, 6, r) * static_cast<uint32_t>(metric_.r);
    if (error >= error_) return;
    error += planarChannel(p_.g, 7, g) * static_cast<uint32_t>(metric_.g);
    if (error >= error_) return;
    error += planarChannel(p_.b, 6, b) * static_cast<uint32_t>(metric_.b);
    if (!better(error)) return;
    uint64_t bits = at(1, 33);
    // Red and green must stay inside 0…31, so that the block is not read as T or H.
    bits |= at(r[0], 57) | at(r[0] >> 1 & 1, 63);
    bits |= at(g[0] >> 6, 56) | at(g[0] & 63, 49) | at(g[0] >> 1 & 1, 55);
    bits |= at(b[0] >> 5, 48) | at(b[0] >> 3 & 3, 43) | at(b[0] & 7, 39);
    bits |= overflowBits(b[0] >> 3 & 3, b[0] >> 1 & 3, 45, 42);
    bits |= at(r[1] >> 1, 34) | at(r[1] & 1, 32) | at(g[1], 25) | at(b[1], 19);
    bits |= at(r[2], 13) | at(g[2], 6) | at(b[2], 0);
    block_ = bits;
  }

  // -------------------------------------------------------------- T and H

  /** Two colors of 4 bits per channel and a distance. */
  struct Pair {
    Rgb a, b;
    int distance;
    uint32_t error;
  };

  static Rgb expand4(Rgb c) { return {from4(c.r), from4(c.g), from4(c.b)}; }

  template <class Colors>
  Pair searchPair(Rgb a, Rgb b, const Colors& colorsOf) const {
    const auto errorAt = [&](const Pair& t) {
      Rgb colors[4];
      colorsOf(expand4(t.a), expand4(t.b), kEtcDistances[t.distance], colors);
      return errorOf(p_, colors, metric_);
    };
    Pair best = {a, b, 0, kNone};
    for (int d = 0; d < 8; d++) {
      Pair t = {a, b, d, 0};
      t.error = errorAt(t);
      if (t.error < best.error) best = t;
    }
    for (int round = 0; round < 4 && best.error > 0; round++) {
      const Pair from = best;
      for (int k = 0; k < 16; k++) {
        Pair t = from;
        Rgb& c = k < 8 ? t.a : t.b;
        const int step = (k & 1) != 0 ? 1 : -1;
        const int channel = k % 8 / 2;
        if (channel == 0 || channel == 3) c.r += step;
        if (channel == 1 || channel == 3) c.g += step;
        if (channel == 2 || channel == 3) c.b += step;
        if (std::min({c.r, c.g, c.b}) < 0 || std::max({c.r, c.g, c.b}) > 15) continue;
        for (int d = std::max(0, from.distance - 1); d <= std::min(7, from.distance + 1); d++) {
          t.distance = d;
          t.error = errorAt(t);
          if (t.error < best.error) best = t;
        }
      }
      if (best.error == from.error) break;
    }
    return best;
  }

  void twoColors() {
    // The two pixels that differ most, then the averages of those nearer to one or the other.
    const auto between = [&](int i, Rgb c) {
      const int r = p_.r[i] - c.r, g = p_.g[i] - c.g, b = p_.b[i] - c.b;
      return r * r * metric_.r + g * g * metric_.g + b * b * metric_.b;
    };
    const auto pixel = [&](int i) { return Rgb{p_.r[i], p_.g[i], p_.b[i]}; };
    Rgb center[2] = {pixel(0), pixel(0)};
    int most = -1;
    for (int i = 0; i < 16; i++) {
      for (int k = i + 1; k < 16; k++) {
        const int d = between(i, pixel(k));
        if (d > most) {
          most = d;
          center[0] = pixel(i);
          center[1] = pixel(k);
        }
      }
    }
    Rgb sum[2];
    int count[2];
    for (int round = 0; round < 3; round++) {
      sum[0] = sum[1] = {0, 0, 0};
      count[0] = count[1] = 0;
      for (int i = 0; i < 16; i++) {
        const int c = between(i, center[1]) < between(i, center[0]) ? 1 : 0;
        sum[c].r += p_.r[i];
        sum[c].g += p_.g[i];
        sum[c].b += p_.b[i];
        count[c]++;
      }
      if (count[0] == 0 || count[1] == 0) return;
      for (int c = 0; c < 2; c++) {
        center[c] = {sum[c].r / count[c], sum[c].g / count[c], sum[c].b / count[c]};
      }
    }
    Rgb start[2];
    for (int c = 0; c < 2; c++) {
      start[c] = {quantize(sum[c].r, count[c], 15), quantize(sum[c].g, count[c], 15),
                  quantize(sum[c].b, count[c], 15)};
    }
    useT(searchPair(start[0], start[1], tColors));
    useT(searchPair(start[1], start[0], tColors));
    useH(searchPair(start[0], start[1], hColors));
  }

  void useT(const Pair& t) {
    if (!better(t.error)) return;
    Rgb colors[4];
    int index[16];
    tColors(expand4(t.a), expand4(t.b), kEtcDistances[t.distance], colors);
    nearest(p_, colors, metric_, index);
    block_ = at(1, 33) | overflowBits(t.a.r >> 2, t.a.r & 3, 61, 58) | at(t.a.r >> 2, 59) |
             at(t.a.r & 3, 56) | at(t.a.g, 52) | at(t.a.b, 48) | at(t.b.r, 44) | at(t.b.g, 40) |
             at(t.b.b, 36) | at(t.distance >> 1, 34) | at(t.distance & 1, 32) | indexBits(index);
  }

  void useH(Pair t) {
    if (t.error >= error_) return;
    // The order of the two colors is the lowest bit of the distance.
    const auto number = [](Rgb c) { return c.r << 8 | c.g << 4 | c.b; };
    const bool wantFirstLarger = (t.distance & 1) != 0;
    if (number(t.a) == number(t.b)) {
      if (!wantFirstLarger) return;
    } else if ((number(t.a) > number(t.b)) != wantFirstLarger) {
      std::swap(t.a, t.b);
    }
    better(t.error);
    Rgb colors[4];
    int index[16];
    hColors(expand4(t.a), expand4(t.b), kEtcDistances[t.distance], colors);
    nearest(p_, colors, metric_, index);
    // Red must stay inside 0…31, so that the block is not read as T.
    const int green = t.a.g, blue = t.a.b;
    block_ = at(1, 33) | at(green >> 3, 63) | at(t.a.r, 59) | at(green >> 1, 56) |
             at(green & 1, 52) | at(blue >> 3, 51) | at(blue & 7, 47) |
             overflowBits((green & 1) << 1 | blue >> 3, blue >> 1 & 3, 53, 50) | at(t.b.r, 43) |
             at(t.b.g, 39) | at(t.b.b, 35) | at(t.distance >> 2, 34) | at(t.distance >> 1 & 1, 32) |
             indexBits(index);
  }

  const Group<16>& p_;
  const Metric& metric_;
  uint32_t error_ = kNone;
  uint64_t block_ = 0;
};

// ------------------------------------------------------------------ alpha

uint64_t encodeAlpha(const int* a) {
  int low = 255, high = 0;
  for (int i = 0; i < 16; i++) {
    low = std::min(low, a[i]);
    high = std::max(high, a[i]);
  }
  // Table 13 has a step of 0: one value is always exact.
  if (low == high) {
    uint64_t bits = at(low, 56) | at(1, 52) | at(13, 48);
    for (int i = 0; i < 16; i++) bits |= at(4, 45 - i * 3);
    return bits;
  }
  struct {
    int base, multiplier, table;
    uint32_t error;
  } best = {0, 1, 0, kNone};
  const auto evaluate = [&](int base, int multiplier, int table) {
    int nearestError[16];
    for (int& e : nearestError) e = INT32_MAX;
    for (int m = 0; m < 8; m++) {
      const int value = clamp255(base + kEacModifiers[table][m] * multiplier);
      for (int i = 0; i < 16; i++) {
        const int d = a[i] - value;
        nearestError[i] = d * d < nearestError[i] ? d * d : nearestError[i];
      }
    }
    uint32_t error = 0;
    for (const int e : nearestError) error += static_cast<uint32_t>(e);
    if (error < best.error) best = {base, multiplier, table, error};
  };
  for (int t = 0; t < 16 && best.error > 0; t++) {
    const int lowest = kEacModifiers[t][3], highest = kEacModifiers[t][7];
    const int span = highest - lowest;
    const int fitting = (high - low + span / 2) / span;
    for (int m = std::max(1, fitting - 1); m <= std::min(15, fitting + 1); m++) {
      // The ends of the table on the ends of the values.
      const int base = (low + high - (lowest + highest) * m) / 2;
      const int step = m < 4 ? 1 : m / 3;
      for (int d = -2; d <= 2; d++) evaluate(clamp255(base + d * step), m, t);
    }
  }
  for (int round = 0; round < 8 && best.error > 0; round++) {
    const auto from = best;
    for (const int d : {-1, 1}) {
      evaluate(clamp255(from.base + d), from.multiplier, from.table);
      if (from.multiplier + d >= 1 && from.multiplier + d <= 15) {
        evaluate(from.base, from.multiplier + d, from.table);
      }
    }
    if (best.error == from.error) break;
  }
  uint64_t bits = at(best.base, 56) | at(best.multiplier, 52) | at(best.table, 48);
  for (int i = 0; i < 16; i++) {
    int index = 0;
    int error = INT32_MAX;
    for (int m = 0; m < 8; m++) {
      const int d = a[i] - clamp255(best.base + kEacModifiers[best.table][m] * best.multiplier);
      if (d * d < error) {
        error = d * d;
        index = m;
      }
    }
    bits |= at(index, 45 - i * 3);
  }
  return bits;
}

/**
 * Nobody sees the color of a transparent pixel, so it may be whatever makes the others better: the
 * average of those that can be seen.
 */
void replaceHidden(Group<16>& p, const int* alpha) {
  Rgb sum = {0, 0, 0};
  int visible = 0;
  for (int i = 0; i < 16; i++) {
    if (alpha[i] == 0) continue;
    sum.r += p.r[i];
    sum.g += p.g[i];
    sum.b += p.b[i];
    visible++;
  }
  if (visible == 0 || visible == 16) return;
  for (int i = 0; i < 16; i++) {
    if (alpha[i] != 0) continue;
    p.r[i] = sum.r / visible;
    p.g[i] = sum.g / visible;
    p.b[i] = sum.b / visible;
  }
}

void writeBig64(uint64_t v, uint8_t* out) {
  for (int i = 7; i >= 0; i--, v >>= 8) out[i] = static_cast<uint8_t>(v);
}

}  // namespace

Bytes encodeEtc2(const Pixels& pixels, const Etc2Options& options) {
  const uint32_t columns = (pixels.width + 3) / 4;
  const uint32_t rows = (pixels.height + 3) / 4;
  const size_t blockSize = options.alpha ? 16 : 8;
  // Colors: the eye sees errors in green best, in blue least.
  const Metric metric = options.color ? Metric{3, 5, 2} : Metric{1, 1, 1};
  Bytes out(size_t{columns} * rows * blockSize);
  uint8_t* target = out.data();
  for (uint32_t by = 0; by < rows; by++) {
    for (uint32_t bx = 0; bx < columns; bx++, target += blockSize) {
      Group<16> block;
      int alpha[16];
      for (uint32_t i = 0; i < 16; i++) {
        const uint32_t x = std::min(bx * 4 + i / 4, pixels.width - 1);
        const uint32_t y = std::min(by * 4 + i % 4, pixels.height - 1);
        const uint8_t* p = &pixels.data[(size_t{y} * pixels.width + x) * 4];
        block.r[i] = p[0];
        block.g[i] = p[1];
        block.b[i] = p[2];
        alpha[i] = p[3];
      }
      if (options.alpha) {
        writeBig64(encodeAlpha(alpha), target);
        if (!options.premultiplied) replaceHidden(block, alpha);
      }
      writeBig64(BlockEncoder(block, metric).encode(), target + blockSize - 8);
    }
  }
  return out;
}

Pixels decodeEtc2(const Bytes& blocks, uint32_t width, uint32_t height, bool alpha) {
  Pixels out;
  out.width = width;
  out.height = height;
  out.data.assign(size_t{width} * height * 4, 255);
  if (blocks.size() >= sizeOf(width, height, alpha)) {
    decode(blocks.data(), width, height, alpha, out.data.data());
  }
  return out;
}

}  // namespace prepare
}  // namespace artz
