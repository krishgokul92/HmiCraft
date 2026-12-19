#pragma once
/**
 * Coverage masks of letters and paths, calculated on the processor with whole numbers (FreeType's
 * gray rasterizer): the same mask on every system, whatever its graphics chip.
 */
#include <cstdint>
#include <vector>

#include "artz/render/scene.h"
#include "artz/text/font.h"

namespace artz::render {

/** 8-bit coverage; `left` and `top` are the place of its first pixel. */
struct Mask {
  int left = 0, top = 0, width = 0, height = 0;
  std::vector<uint8_t> pixels;
  /** It goes on beyond the limits. */
  bool cut = false;
};

/** The px that are needed: the rest of a mask is left out. */
struct MaskLimits {
  int x0, y0, x1, y1;
};

/** SVG's limit for pointed corners of lines: longer ones are cut off. */
constexpr double kMiterLimit = 4;

struct PathStyle {
  double strokeWidth = 1;
  Cap cap = Cap::kButt;
  Join join = Join::kMiter;
};

class Rasterizer {
 public:
  Rasterizer();
  ~Rasterizer();
  Rasterizer(const Rasterizer&) = delete;
  Rasterizer& operator=(const Rasterizer&) = delete;

  /** A letter of `size` px at (x, y), transformed by the linear part of `m`. */
  bool glyph(const text::Face& face, uint32_t glyph, double size, const Matrix& m, double x,
             double y, Mask& out);
  /** The inside of a path (nonzero rule). Open subpaths are closed. */
  bool fill(const Path& path, const Matrix& m, const MaskLimits& limits, Mask& out);
  bool stroke(const Path& path, const PathStyle& style, const Matrix& m, const MaskLimits& limits,
              Mask& out);

 private:
  struct Impl;
  Impl* impl_;
};

/**
 * The path of a node in its box: stretched from its view box onto the box and trimmed
 * (02 § 2.6.7). A trimmed path is made of lines no further than `tolerance` px from the curve.
 */
Path pathInBox(const Node& node, double tolerance);

}  // namespace artz::render
