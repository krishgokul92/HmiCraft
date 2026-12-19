/** Measures what people would see of the damage by compression. */
#include "artz/prepare/harm.h"

#include <algorithm>
#include <array>
#include <cmath>

#include "srgb.h"

namespace artz {
namespace prepare {
namespace {

/** Side of the areas that are judged on their own. */
constexpr int kArea = 64;
/** Light that a display reflects, as a share of white. */
constexpr double kReflection = 0.005;

class HarmMeter {
 public:
  HarmMeter(const Pixels& exact, const Pixels& compressed, bool color, bool premultiplied)
      : a_(exact.data.data()),
        b_(compressed.data.data()),
        width_(static_cast<int>(exact.width)),
        height_(static_cast<int>(exact.height)),
        color_(color),
        premultiplied_(premultiplied) {
    for (size_t i = 0; i < light_.size(); i++)
      light_[i] = srgbToLinear(static_cast<double>(i) / 255);
  }

  Harm measure() {
    findCalm();
    return {edges(), steps()};
  }

 private:
  size_t index(int x, int y) const {
    return static_cast<size_t>(y) * static_cast<size_t>(width_) + static_cast<size_t>(x);
  }
  int value(int x, int y, size_t c) const { return a_[index(x, y) * 4 + c]; }

  /**
   * How calm the surroundings of each pixel are: the largest difference in an area of 3 × 3
   * pixels with the pixel in one corner, for the calmest of the four corners. Next to an edge one
   * of them lies on the flat side.
   */
  void findCalm() {
    const int w = width_, h = height_;
    // spread[x, y]: the largest difference in the 3 × 3 pixels from (x - 2, y - 2) to (x, y).
    const size_t stride = static_cast<size_t>(w) + 2;
    std::vector<uint8_t> spread(stride * (static_cast<size_t>(h) + 2));
    for (int y = 0; y < h + 2; y++) {
      for (int x = 0; x < w + 2; x++) {
        int low[4] = {255, 255, 255, 255}, high[4] = {};
        for (int j = std::max(y - 2, 0); j <= std::min(y, h - 1); j++) {
          for (int i = std::max(x - 2, 0); i <= std::min(x, w - 1); i++) {
            const uint8_t* p = a_ + index(i, j) * 4;
            for (size_t c = 0; c < 4; c++) {
              low[c] = std::min<int>(low[c], p[c]);
              high[c] = std::max<int>(high[c], p[c]);
            }
          }
        }
        int most = 0;
        for (size_t c = 0; c < 4; c++) most = std::max(most, high[c] - low[c]);
        spread[static_cast<size_t>(y) * stride + static_cast<size_t>(x)] =
            static_cast<uint8_t>(most);
      }
    }
    calm_.resize(static_cast<size_t>(w) * static_cast<size_t>(h));
    for (int y = 0; y < h; y++) {
      const uint8_t* above = &spread[static_cast<size_t>(y) * stride];
      const uint8_t* below = above + 2 * stride;
      for (int x = 0; x < w; x++) {
        calm_[index(x, y)] = std::min({above[x], above[x + 2], below[x], below[x + 2]});
      }
    }
  }

  /** The error of a pixel in steps of 255. Wrong brightness counts more than a wrong hue. */
  double errorAt(size_t i) const {
    const uint8_t* p = a_ + i * 4;
    const uint8_t* q = b_ + i * 4;
    const int r = q[0] - p[0], g = q[1] - p[1], b = q[2] - p[2];
    const int most = std::max({std::abs(r), std::abs(g), std::abs(b)});
    double error = color_ ? std::max(std::fabs(0.3 * r + 0.59 * g + 0.11 * b), most / 3.0) : most;
    if (!premultiplied_) error *= p[3] / 255.0;
    return std::max(error, static_cast<double>(std::abs(q[3] - p[3])));
  }

  double edges() const {
    double worst = 0;
    // The last areas of a row or column end at the border and overlap with the ones before.
    const auto start = [](int i, int side) { return std::max(std::min(i, side - kArea), 0); };
    for (int top = 0; top < height_; top += kArea) {
      for (int left = 0; left < width_; left += kArea) {
        const int x0 = start(left, width_), y0 = start(top, height_);
        const int x1 = std::min(x0 + kArea, width_), y1 = std::min(y0 + kArea, height_);
        int visible = 0;
        for (int y = y0; y < y1; y++) {
          for (int x = x0; x < x1; x++) {
            const size_t i = index(x, y);
            if (errorAt(i) > 3 + 0.5 * calm_[i]) visible++;
          }
        }
        worst = std::max(worst, visible / static_cast<double>((x1 - x0) * (y1 - y0)));
      }
    }
    return worst;
  }

  /** A block of 4 × 4 pixels: is it smooth, and how far off are its averages? */
  struct Block {
    bool smooth;
    /** The error in light, as a share of the light of the block. */
    double light;
    double channels[4];
  };

  Block blockAt(int bx, int by) const {
    static constexpr double kWeights[3] = {0.2126, 0.7152, 0.0722};
    Block block = {};
    double light = 0, error = 0;
    int calm = 0;
    for (int y = by * 4; y < by * 4 + 4; y++) {
      for (int x = bx * 4; x < bx * 4 + 4; x++) {
        const size_t i = index(x, y);
        calm += calm_[i];
        for (size_t c = 0; c < 4; c++) {
          const uint8_t p = a_[i * 4 + c], q = b_[i * 4 + c];
          block.channels[c] += (q - p) / 16.0;
          if (c < 3) {
            light += light_[p] * kWeights[c];
            error += (light_[q] - light_[p]) * kWeights[c];
          }
        }
      }
    }
    block.smooth = calm <= 3 * 16;
    block.light = error / (light + kReflection * 16);
    return block;
  }

  bool visibleStep(const Block& a, const Block& b) const {
    if (std::fabs(a.channels[3] - b.channels[3]) > 2) return true;
    if (color_) return std::fabs(a.light - b.light) > 0.02;
    for (size_t c = 0; c < 3; c++) {
      if (std::fabs(a.channels[c] - b.channels[c]) > 1) return true;
    }
    return false;
  }

  double steps() const {
    const int columns = width_ / 4, rows = height_ / 4;
    if (columns < 2 || rows < 2) return 0;
    std::vector<Block> above(static_cast<size_t>(columns)), row(static_cast<size_t>(columns));
    size_t visible = 0;
    for (int y = 0; y < rows; y++) {
      for (int x = 0; x < columns; x++) row[static_cast<size_t>(x)] = blockAt(x, y);
      for (size_t x = 1; y > 0 && x < row.size(); x++) {
        // The block before this one in the row above, and its neighbors to the right and below.
        const Block &a = above[x - 1], &right = above[x], &below = row[x - 1];
        if (a.smooth && right.smooth && below.smooth &&
            (visibleStep(a, right) || visibleStep(a, below))) {
          visible++;
        }
      }
      std::swap(above, row);
    }
    return static_cast<double>(visible) / ((columns - 1.0) * (rows - 1.0));
  }

  const uint8_t* a_;
  const uint8_t* b_;
  int width_;
  int height_;
  bool color_;
  bool premultiplied_;
  std::array<double, 256> light_;
  std::vector<uint8_t> calm_;
};

}  // namespace

Harm measureHarm(const Pixels& exact, const Pixels& compressed, bool color, bool premultiplied) {
  return HarmMeter(exact, compressed, color, premultiplied).measure();
}

}  // namespace prepare
}  // namespace artz
