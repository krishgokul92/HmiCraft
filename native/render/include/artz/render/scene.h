#pragma once
/**
 * What the 2D renderer draws: a tree of nodes with resolved values (02 § 2.6). One plain struct
 * for all node types. Whoever changes a node says so with one of its `touch` functions.
 */
#include <array>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "artz/text/layout.h"

namespace artz::render {

/** x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
struct Matrix {
  double a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0;

  /** This matrix after `m` (first m, then this). */
  Matrix operator*(const Matrix& m) const {
    return {a * m.a + c * m.b,        b * m.a + d * m.b,        a * m.c + c * m.d,
            b * m.c + d * m.d,        a * m.tx + c * m.ty + tx, b * m.tx + d * m.ty + ty};
  }
  double determinant() const { return a * d - b * c; }
  Matrix inverse() const;
  double x(double px, double py) const { return a * px + c * py + tx; }
  double y(double px, double py) const { return b * px + d * py + ty; }
};

/** sRGB, 0–1, not premultiplied. */
struct Color {
  float r = 0, g = 0, b = 0, a = 0;
  bool operator==(const Color& o) const { return r == o.r && g == o.g && b == o.b && a == o.a; }
};

struct Stop {
  float at = 0;
  Color color;
  bool operator==(const Stop& o) const { return at == o.at && color == o.color; }
};

/** 02 § 2.6.2. Gradient geometry is relative to the node's box. */
struct Paint {
  enum class Kind : uint8_t { kNone, kSolid, kLinear, kRadial, kConic };
  Kind kind = Kind::kNone;
  Color color;
  /** Degrees: 0 left to right, 90 top to bottom. Conic: 0 at 12 o'clock, clockwise. */
  double angle = 90;
  double centerX = 0.5, centerY = 0.5, radius = 0.5;
  std::vector<Stop> stops;

  static Paint solid(Color c);
  bool opaque() const;
};

enum class NodeType : uint8_t {
  kGroup,
  kRect,
  kEllipse,
  kArc,
  kPath,
  kText,
  kImage,
  kViewport,
  /** Stands for a component that does not exist: a dashed box with `content` in it. */
  kPlaceholder
};
enum class StrokeAlign : uint8_t { kInside, kCenter, kOutside };
enum class Cap : uint8_t { kButt, kRound, kSquare };
enum class Join : uint8_t { kMiter, kRound, kBevel };
enum class Align : uint8_t { kStart, kMiddle, kEnd };
enum class Fit : uint8_t { kStretch, kContain, kCover, kNone };
/** `kNormal` takes the mode of the group above, unless the node is isolated. */
enum class Blend : uint8_t { kNormal, kAdd, kMultiply, kScreen };

/** Like `box-shadow` of CSS: the standard deviation of the blur is `blur` / 2. */
struct Shadow {
  Color color;
  double x = 0, y = 0, blur = 0, spread = 0;
};

/** One command of a path, absolute. The deploy tool reads the SVG path data. */
struct PathCommand {
  enum Op : uint8_t { kMove, kLine, kQuad, kCubic, kClose } op = kMove;
  double x1 = 0, y1 = 0, x2 = 0, y2 = 0, x = 0, y = 0;
};
using Path = std::vector<PathCommand>;

struct Node {
  NodeType type = NodeType::kGroup;
  Matrix transform;
  double width = 0, height = 0;
  bool visible = true;
  double opacity = 1;
  Blend blend = Blend::kNormal;
  /** Drawn as one picture first; `opacity` and `blend` then apply to it as a whole. */
  bool isolate = false;

  Paint fill;
  Paint stroke;
  double strokeWidth = 0;
  StrokeAlign strokeAlign = StrokeAlign::kInside;
  std::array<double, 4> corners{};
  /** Group: children are cut off at the box. */
  bool clip = false;
  /** Rect: there is none while its color is transparent. */
  Shadow shadow;

  // arc: painted with `fill`
  double startAngle = -135, endAngle = 135, thickness = 12;
  Cap cap = Cap::kButt;

  // path
  Path path;
  /** What is stretched onto the box: x, y, width, height. */
  std::array<double, 4> viewBox{};
  double trimStart = 0, trimEnd = 1;
  Join join = Join::kMiter;

  // text: painted with `fill`
  text::BlockInput text;
  std::string content;
  Align alignH = Align::kStart, alignV = Align::kStart;

  // image
  /** From `Renderer2D::addPicture`; 0: nothing to show. */
  uint32_t picture = 0;
  /** There is no such picture: a checkerboard shows where it would be. */
  bool missing = false;
  /** Size of the picture in the project, px. */
  double naturalWidth = 0, naturalHeight = 0;
  Fit fit = Fit::kStretch;
  Color tint{1, 1, 1, 1};
  bool smooth = true;
  /** The edges keep their size, the middle is stretched: top, right, bottom, left. */
  bool nineSlice = false;
  std::array<double, 4> slices{};

  // light effects
  double glow = 0, glowStrength = 1, blur = 0;
  bool hasGlowColor = false;
  Color glowColor;

  /** viewport: the texture its scene was drawn into (premultiplied, first row at the bottom). */
  uint32_t texture = 0;

  Node* parent = nullptr;
  std::vector<std::unique_ptr<Node>> children;
  Node& add(std::unique_ptr<Node> child);

  /** The node draws something else than before. */
  void touchDrawing();
  /** Its light effects changed (but not the color of the glow), or its list of children. */
  void touchEffects();
  /** Its place, visibility, opacity, blending or the color of its glow. */
  void touchPlace();

  /** Kept by the renderer between frames. */
  struct Cache;
  std::shared_ptr<Cache> cache;
  bool drawingChanged = true;
  /** What `isolate`, `glow` and `blur` have drawn of this node and its children is out of date. */
  bool pictureChanged = true;
};

}  // namespace artz::render
