/** Makes pictures smaller. */
#include "artz/prepare/resize.h"

#include <algorithm>
#include <array>
#include <cmath>

#include "srgb.h"

namespace artz {
namespace prepare {
namespace {

// ------------------------------------------------------------------ sRGB

/** sRGB numbers of 8 bits to light and back, with exact rounding. */
class Srgb {
 public:
  Srgb() {
    for (size_t i = 0; i < 256; i++) light_[i] = static_cast<float>(srgbToLinear(i / 255.0));
    for (size_t i = 0; i < 255; i++) {
      limit_[i] = static_cast<float>(srgbToLinear((i + 0.5) / 255.0));
    }
    uint8_t n = 0;
    for (size_t i = 0; i < kGuesses; i++) {
      while (n < 255 && limit_[n] < static_cast<float>(i) / (kGuesses - 1)) n++;
      guess_[i] = n > 0 ? static_cast<uint8_t>(n - 1) : 0;
    }
  }
  float light(uint8_t v) const { return light_[v]; }
  /** `x` from 0 to 1. */
  uint8_t round(float x) const {
    uint8_t n = guess_[static_cast<size_t>(x * (kGuesses - 1))];
    while (n < 255 && limit_[n] <= x) n++;
    return n;
  }

 private:
  static constexpr size_t kGuesses = 4096;
  std::array<float, 256> light_;
  /** Light halfway between a number and the next. */
  std::array<float, 255> limit_;
  std::array<uint8_t, kGuesses> guess_;
};

const Srgb& srgb() {
  static const Srgb table;
  return table;
}

// ------------------------------------------------------------------ numbers to average

/**
 * Where colors have alpha 0, they still count a tiny bit, so that a pixel between transparent
 * ones keeps its color: a texture that is not premultiplied is filtered with it.
 */
constexpr float kLeastWeight = 1.0f / 65536;

float clamp01(float x) { return x > 0 ? (x < 1 ? x : 1) : 0; }
uint8_t round8(float x) { return static_cast<uint8_t>(clamp01(x) * 255 + 0.5f); }

/** RGBA floats that can be averaged: light times weight, or plain numbers. */
struct Floats {
  uint32_t width = 0;
  uint32_t height = 0;
  std::vector<float> data;

  Floats(uint32_t w, uint32_t h) : width(w), height(h), data(size_t{w} * h * 4) {}
  float* row(uint32_t y) { return data.data() + size_t{y} * width * 4; }
  const float* row(uint32_t y) const { return data.data() + size_t{y} * width * 4; }
};

void loadRow(const Pixels& p, uint32_t y, bool color, float* out) {
  const uint8_t* in = p.data.data() + size_t{y} * p.width * 4;
  const Srgb& table = srgb();
  for (uint32_t x = 0; x < p.width; x++, in += 4, out += 4) {
    const float a = in[3] / 255.0f;
    if (color) {
      const float weight = a * (1 - kLeastWeight) + kLeastWeight;
      for (size_t c = 0; c < 3; c++) out[c] = table.light(in[c]) * weight;
    } else {
      for (size_t c = 0; c < 3; c++) out[c] = in[c] / 255.0f;
    }
    out[3] = a;
  }
}

Pixels toPixels(const Floats& f, const ResizeOptions& options) {
  Pixels out;
  out.width = f.width;
  out.height = f.height;
  out.data.resize(f.data.size());
  const Srgb& table = srgb();
  for (size_t i = 0; i < f.data.size(); i += 4) {
    const float* in = &f.data[i];
    uint8_t* p = &out.data[i];
    const float a = clamp01(in[3]);
    p[3] = round8(a);
    if (options.color) {
      const float weight = a * (1 - kLeastWeight) + kLeastWeight;
      for (size_t c = 0; c < 3; c++) {
        const float light = clamp01(in[c] / weight);
        if (!options.premultiply || p[3] == 255) {
          p[c] = table.round(light);
        } else {
          // Times the alpha that is stored, so that dividing by it gives the color back.
          p[c] = round8(static_cast<float>(linearToSrgb(light)) * (p[3] / 255.0f));
        }
      }
      continue;
    }
    float v[3] = {in[0], in[1], in[2]};
    if (options.normals) {
      float length = 0;
      for (float& c : v) {
        c = c * 2 - 1;
        length += c * c;
      }
      length = std::sqrt(length);
      for (float& c : v) c = (length > 1e-6f ? c / length : 0) * 0.5f + 0.5f;
    }
    for (size_t c = 0; c < 3; c++) p[c] = round8(options.premultiply ? v[c] * a : v[c]);
  }
  return out;
}

// ------------------------------------------------------------------ resizing

/** For each place of a row (or column) the first one it comes from and the weights. */
struct Weights {
  struct Span {
    uint32_t first;
    uint32_t count;
    size_t weights;
  };
  std::vector<Span> spans;
  std::vector<float> values;
  uint32_t most = 0;

  void add(uint32_t first, const std::vector<double>& weights) {
    double sum = 0;
    for (const double w : weights) sum += w;
    spans.push_back({first, static_cast<uint32_t>(weights.size()), values.size()});
    for (const double w : weights) values.push_back(static_cast<float>(w / sum));
    most = std::max(most, spans.back().count);
  }
};

/**
 * Half the size, rounded down: each pixel is the average of the area it covers. That is the
 * average of 2 for an even size, and 3 with weights that change along the row for an odd one.
 */
Weights halfWeights(uint32_t from) {
  Weights w;
  const uint32_t to = std::max(1u, from / 2);
  for (uint32_t i = 0; i < to; i++) {
    if (from == 1) {
      w.add(0, {1});
    } else if (from % 2 == 0) {
      w.add(i * 2, {1, 1});
    } else {
      w.add(i * 2, {double(to - i), double(to), double(i + 1)});
    }
  }
  return w;
}

/** The filter of Mitchell and Netravali (B = C = 1/3): hardly any blur and hardly any rings. */
double mitchell(double x) {
  x = std::fabs(x);
  if (x < 1) return ((7 * x - 12) * x * x + 16.0 / 3) / 6;
  if (x < 2) return (((-7.0 / 3 * x + 12) * x - 20) * x + 32.0 / 3) / 6;
  return 0;
}

Weights smoothWeights(uint32_t from, uint32_t to) {
  Weights w;
  const double ratio = double(from) / to;
  for (uint32_t i = 0; i < to; i++) {
    const double center = (i + 0.5) * ratio - 0.5;
    const int64_t first = static_cast<int64_t>(std::ceil(center - 2 * ratio));
    const int64_t last = static_cast<int64_t>(std::floor(center + 2 * ratio));
    const int64_t low = std::max<int64_t>(first, 0);
    const int64_t high = std::min<int64_t>(last, int64_t{from} - 1);
    // The pixels at the edge also stand for those outside.
    std::vector<double> weights(static_cast<size_t>(high - low + 1));
    for (int64_t k = first; k <= last; k++) {
      const int64_t inside = std::min(std::max(k, low), high);
      weights[static_cast<size_t>(inside - low)] +=
          mitchell((static_cast<double>(k) - center) / ratio);
    }
    w.add(static_cast<uint32_t>(low), weights);
  }
  return w;
}

/** `load(y, row)` writes a row of the source. Keeps only the rows that are needed. */
template <class Load>
Floats resample(uint32_t width, const Weights& columns, const Weights& rows, const Load& load) {
  const uint32_t to = static_cast<uint32_t>(columns.spans.size());
  Floats out(to, static_cast<uint32_t>(rows.spans.size()));
  std::vector<float> source(size_t{width} * 4);
  // Rows that are already resized to the new width, in a ring.
  Floats ring(to, rows.most);
  uint32_t loaded = 0;
  for (uint32_t y = 0; y < out.height; y++) {
    const Weights::Span& span = rows.spans[y];
    for (; loaded < span.first + span.count; loaded++) {
      load(loaded, source.data());
      float* row = ring.row(loaded % rows.most);
      for (uint32_t x = 0; x < to; x++, row += 4) {
        const Weights::Span& s = columns.spans[x];
        const float* in = source.data() + size_t{s.first} * 4;
        const float* weights = columns.values.data() + s.weights;
        float sum[4] = {};
        for (uint32_t k = 0; k < s.count; k++, in += 4) {
          for (size_t c = 0; c < 4; c++) sum[c] += in[c] * weights[k];
        }
        for (size_t c = 0; c < 4; c++) row[c] = sum[c];
      }
    }
    float* target = out.row(y);
    for (uint32_t k = 0; k < span.count; k++) {
      const float weight = rows.values[span.weights + k];
      const float* row = ring.row((span.first + k) % rows.most);
      for (size_t i = 0; i < size_t{to} * 4; i++) target[i] += row[i] * weight;
    }
  }
  return out;
}

Pixels premultiplied(const Pixels& in) {
  Pixels out = in;
  for (size_t i = 0; i < out.data.size(); i += 4) {
    uint8_t* p = &out.data[i];
    if (p[3] == 255) continue;
    for (size_t c = 0; c < 3; c++) p[c] = static_cast<uint8_t>((p[c] * p[3] + 127) / 255);
  }
  return out;
}

}  // namespace

std::vector<Pixels> makeLevels(const Pixels& picture, const ResizeOptions& options) {
  std::vector<Pixels> levels;
  Floats current(0, 0);
  const uint32_t longest = std::max(picture.width, picture.height);
  const auto loadPicture = [&](uint32_t y, float* row) { loadRow(picture, y, options.color, row); };
  if (options.maxSize > 0 && longest > options.maxSize) {
    const auto smaller = [&](uint32_t side) {
      const uint64_t s = (uint64_t{side} * options.maxSize + longest / 2) / longest;
      return static_cast<uint32_t>(std::max<uint64_t>(s, 1));
    };
    current = resample(picture.width, smoothWeights(picture.width, smaller(picture.width)),
                       smoothWeights(picture.height, smaller(picture.height)), loadPicture);
    levels.push_back(toPixels(current, options));
  } else {
    levels.push_back(options.premultiply ? premultiplied(picture) : picture);
  }
  if (!options.mipmaps) return levels;
  while (levels.back().width > 1 || levels.back().height > 1) {
    const uint32_t width = levels.back().width;
    const Weights columns = halfWeights(width);
    const Weights rows = halfWeights(levels.back().height);
    if (current.data.empty()) {
      current = resample(width, columns, rows, loadPicture);
    } else {
      current = resample(width, columns, rows, [&](uint32_t y, float* row) {
        std::copy(current.row(y), current.row(y) + size_t{width} * 4, row);
      });
    }
    levels.push_back(toPixels(current, options));
  }
  return levels;
}

}  // namespace prepare
}  // namespace artz
