#include "artz/render/renderer2d.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstring>
#include <unordered_map>
#include <vector>

#include "canvas2d.h"
#include "artz/text/layout.h"
#include "pictures.h"
#include "raster.h"
#include "shaders2d.h"

namespace artz::render {

namespace {

/** Letters keep a quarter of a pixel of their place, so the gaps between them stay even. */
constexpr int kGlyphSteps = 4;
/** Sizes of layers are multiples of this, so that their textures fit again when they change. */
constexpr int kLayerStep = 64;
/** Largest side of the picture of an effect, texels. */
constexpr double kMostTexels = 2048;
/** The checkerboard of a missing picture: two squares of 8 px (05 § 5.14). */
constexpr double kCheckerSize = 16;
const Color kPlaceholderColor{224 / 255.0f, 64 / 255.0f, 251 / 255.0f, 1};
const Color kWhite{1, 1, 1, 1};

struct GlyphKey {
  uint32_t face, glyph;
  int32_t a, b, c, d;
  int32_t dx, dy;
  bool operator==(const GlyphKey& o) const { return std::memcmp(this, &o, sizeof o) == 0; }
};
struct GlyphHash {
  size_t operator()(const GlyphKey& k) const {
    uint64_t h = 1469598103934665603ull;
    const auto* bytes = reinterpret_cast<const unsigned char*>(&k);
    for (size_t i = 0; i < sizeof k; i++) h = (h ^ bytes[i]) * 1099511628211ull;
    return static_cast<size_t>(h);
  }
};

bool sameMatrix(const Matrix& a, const Matrix& b) {
  return a.a == b.a && a.b == b.b && a.c == b.c && a.d == b.d && a.tx == b.tx && a.ty == b.ty;
}

double aligned(Align a, double room, double content) {
  return a == Align::kMiddle ? (room - content) / 2 : a == Align::kEnd ? room - content : 0;
}

/** Corners of a box, none larger than half of its shorter side. */
Corners roundedCorners(const Node& n) {
  Corners r = n.corners;
  const double most = std::max(0.0, std::min(n.width, n.height) / 2);
  for (double& v : r) v = std::clamp(v, 0.0, most);
  return r;
}

/** Where the stroke of a box lies. An inside stroke is at most as wide as the box. */
Outline outline(const Node& n) {
  const double width = std::max(0.0, n.strokeWidth);
  switch (n.strokeAlign) {
    case StrokeAlign::kInside:
      return {0, std::min(width, std::min(n.width, n.height))};
    case StrokeAlign::kOutside:
      return {width, 0};
    case StrokeAlign::kCenter:
      break;
  }
  return {width / 2, width / 2};
}

Color premultiplied(Color c) { return {c.r * c.a, c.g * c.a, c.b * c.a, c.a}; }

}  // namespace

// -------------------------------------------------------------------- scene

Matrix Matrix::inverse() const {
  const double det = determinant();
  if (det == 0) return {0, 0, 0, 0, 0, 0};
  const double k = 1 / det;
  return {d * k, -b * k, -c * k, a * k, (c * ty - d * tx) * k, (b * tx - a * ty) * k};
}

Paint Paint::solid(Color c) {
  Paint p;
  p.kind = Kind::kSolid;
  p.color = c;
  return p;
}

bool Paint::opaque() const {
  if (kind == Kind::kNone) return false;
  if (kind == Kind::kSolid) return color.a >= 1;
  return std::all_of(stops.begin(), stops.end(), [](const Stop& s) { return s.color.a >= 1; });
}

Node& Node::add(std::unique_ptr<Node> child) {
  child->parent = this;
  children.push_back(std::move(child));
  touchEffects();
  return *children.back();
}

void Node::touchDrawing() {
  drawingChanged = true;
  touchEffects();
}

void Node::touchEffects() {
  pictureChanged = true;
  touchPlace();
}

void Node::touchPlace() {
  for (Node* n = parent; n != nullptr; n = n->parent) n->pictureChanged = true;
}

/** What the renderer keeps of a node between frames. */
struct Node::Cache {
  explicit Cache(const Canvas2D& canvas) : abandoned(canvas.abandoned) {}
  ~Cache() {
    for (const Picture* p : {&glow, &blur, &layer, &inner}) {
      if (p->surface.texture != 0) abandoned->push_back(p->surface);
    }
  }
  Cache(const Cache&) = delete;
  Cache& operator=(const Cache&) = delete;

  // text
  bool laidOut = false;
  text::Block block;
  text::FontHeight height;
  // path
  struct PathMask {
    MaskParts parts;
    bool valid = false;
    /** The state of the mask sheet it belongs to. */
    uint32_t epoch = 0;
    /** What it was made for. Whole px of the place do not matter. */
    Matrix matrix;
    /** Only what could be seen through `visible` was made. */
    bool cut = false;
    Box visible;
  };
  PathMask fill, stroke;
  bool bounded = false;
  Box pathBox;
  /** A picture of the node and its children. */
  struct Picture {
    Surface surface;
    bool valid = false;
    /** The space it shows: effects in px of the node, layers in px of the target. */
    Box box;
    /** Layers: what it was made for. */
    Matrix matrix;
    Box visible;
  };
  Picture glow, blur, layer, inner;
  /** Where their surfaces go with the node. */
  std::shared_ptr<std::vector<Surface>> abandoned;
};

// -------------------------------------------------------------------- renderer

struct Renderer2D::Impl {
  const Gl& gl;
  FrameStats stats;
  Canvas2D canvas;
  PictureStore pictures;
  text::Typesetter typesetter;
  Rasterizer rasterizer;

  GLuint blurProgram = 0, halveProgram = 0, glowProgram = 0;
  /** The largest texture the chip can have, at least 2048. */
  int mostTexture = 2048;
  struct {
    GLint step;
  } blurAt{};
  struct {
    GLint sizes, strength, ownColor, dither;
  } glowAt{};
  GLuint checker = 0;

  std::unordered_map<GlyphKey, MaskParts, GlyphHash> glyphs;
  /** The state of the mask sheet that `glyphs` belong to. */
  uint32_t glyphEpoch = 0;
  /** Px of the screen per px of the window. */
  double density = 1;

  Impl(const Gl& g, text::FontLibrary& fonts)
      : gl(g), canvas(g, stats), pictures(g), typesetter(fonts) {}

  bool init(std::string& error) {
    if (!canvas.init(error)) return false;
    GLint most = 0;
    gl.GetIntegerv(GL_MAX_TEXTURE_SIZE, &most);
    mostTexture = std::max(mostTexture, static_cast<int>(most));
    char log[2048] = "";
    const auto link = [&](const char* fragment) {
      const GLuint p = linkProgram(gl, shaders::kPassVertex, fragment, log, sizeof log);
      if (p == 0) error += log;
      return p;
    };
    blurProgram = link(shaders::kBlurFragment);
    halveProgram = link(shaders::kHalveFragment);
    glowProgram = link(shaders::kGlowFragment);
    if (blurProgram == 0 || halveProgram == 0 || glowProgram == 0) return false;
    const auto uniform = [&](GLuint p, const char* name) { return gl.GetUniformLocation(p, name); };
    blurAt.step = uniform(blurProgram, "uStep");
    glowAt.sizes = uniform(glowProgram, "uSizes");
    glowAt.strength = uniform(glowProgram, "uStrength");
    glowAt.ownColor = uniform(glowProgram, "uOwnColor");
    glowAt.dither = uniform(glowProgram, "uDither");
    gl.UseProgram(glowProgram);
    gl.Uniform1i(uniform(glowProgram, "uTexture"), 0);
    gl.Uniform1i(uniform(glowProgram, "uWide"), 1);
    gl.Uniform1i(uniform(glowProgram, "uWidest"), 2);
    return true;
  }

  ~Impl() {
    for (const GLuint p : {blurProgram, halveProgram, glowProgram}) {
      if (p != 0) gl.DeleteProgram(p);
    }
    if (checker != 0) gl.DeleteTextures(1, &checker);
  }

  /**
   * Whether what must be sharp moves to a whole pixel: nothing is turned and the scale is a whole
   * number (05 § 5.4.5).
   */
  bool snaps(const Matrix& m) const {
    constexpr double eps = 1e-4;
    const double sx = m.a / density;
    const double sy = m.d / density;
    return std::fabs(m.b) <= eps && std::fabs(m.c) <= eps && sx > 0.5 && sy > 0.5 &&
           std::fabs(sx - std::round(sx)) <= eps && std::fabs(sy - std::round(sy)) <= eps;
  }

  // ------------------------------------------------------------------ boxes

  void boxFill(const Node& n, const Matrix& m, double opacity) {
    if (!(n.width > 0 && n.height > 0)) return;
    const Corners corners = roundedCorners(n);
    if (n.type == NodeType::kRect && n.shadow.color.a > 0) {
      const bool hides = n.opacity >= 1 && n.fill.opaque();
      canvas.shadow(m, n.width, n.height, corners, n.shadow, !hides, opacity);
    }
    // Below an inside stroke that hides it, the fill ends under the stroke: its color must not
    // shine through the soft outer edge.
    const Outline line = outline(n);
    const bool covered = n.strokeAlign == StrokeAlign::kInside && line.in >= 1 &&
                         n.stroke.opaque() && opacity >= 1 && canvas.blend() == Blend::kNormal;
    canvas.fill(m, n.width, n.height, corners, n.type == NodeType::kEllipse,
                covered ? line.in / 2 : 0, n.fill, opacity);
  }

  void boxStroke(const Node& n, const Matrix& m, double opacity) {
    if (!(n.width > 0 && n.height > 0)) return;
    canvas.stroke(m, n.width, n.height, roundedCorners(n), n.type == NodeType::kEllipse, outline(n),
                  n.stroke, opacity);
  }

  // ------------------------------------------------------------------ paths

  void path(Node& n, const Matrix& m, double opacity) {
    // Moved by whole px, a mask stays the same.
    const double wholeX = std::floor(m.tx);
    const double wholeY = std::floor(m.ty);
    Matrix at = m;
    at.tx -= wholeX;
    at.ty -= wholeY;
    const Box& seen = canvas.visible();
    const Box visible{seen.x0 - wholeX, seen.y0 - wholeY, seen.x1 - wholeX, seen.y1 - wholeY};
    const auto draw = [&](Node::Cache::PathMask& e, const Paint& with, bool line) {
      if (with.kind == Paint::Kind::kNone) return;
      const uint32_t epoch = canvas.masks.epoch();
      if (!e.valid || e.epoch != epoch || !sameMatrix(e.matrix, at) ||
          (e.cut && !e.visible.holds(visible))) {
        if (e.epoch == epoch) canvas.masks.release(e.parts);
        e.parts.clear();
        const Path inBox = pathInBox(n, 0.1 / std::max(1.0, scaleOf(m)));
        const MaskLimits limits{static_cast<int>(std::floor(visible.x0)),
                                static_cast<int>(std::floor(visible.y0)),
                                static_cast<int>(std::ceil(visible.x1)),
                                static_cast<int>(std::ceil(visible.y1))};
        Mask made;
        if (line ? rasterizer.stroke(inBox, {n.strokeWidth, n.cap, n.join}, at, limits, made)
                 : rasterizer.fill(inBox, at, limits, made)) {
          canvas.masks.add(made, e.parts);
          stats.masks++;
        }
        e.valid = true;
        e.epoch = epoch;
        e.matrix = at;
        e.cut = made.cut;
        e.visible = visible;
      }
      canvas.mask(e.parts, static_cast<int>(wholeX), static_cast<int>(wholeY), m, n.width, n.height,
                  with, opacity);
    };
    draw(n.cache->fill, n.fill, false);
    if (n.strokeWidth > 0) draw(n.cache->stroke, n.stroke, true);
  }

  Box pathBounds(const Node& n) {
    Node::Cache& c = *n.cache;
    if (c.bounded) return c.pathBox;
    Box b;
    for (const PathCommand& p : pathInBox(n, 0.1)) {
      if (p.op == PathCommand::kClose) continue;
      b.add(p.x, p.y);
      if (p.op == PathCommand::kQuad || p.op == PathCommand::kCubic) b.add(p.x1, p.y1);
      if (p.op == PathCommand::kCubic) b.add(p.x2, p.y2);
    }
    if (n.strokeWidth > 0 && n.stroke.kind != Paint::Kind::kNone && b.x1 >= b.x0) {
      const double by = n.strokeWidth / 2 * (n.join == Join::kMiter ? kMiterLimit : 1.5);
      b = {b.x0 - by, b.y0 - by, b.x1 + by, b.y1 + by};
    }
    c.bounded = true;
    c.pathBox = b;
    return b;
  }

  // ------------------------------------------------------------------ text

  void layOut(const Node& n) {
    Node::Cache& c = *n.cache;
    if (c.laidOut) return;
    c.laidOut = true;
    text::BlockInput in = n.text;
    in.text = n.content;
    in.width = n.width;
    in.height = n.height;
    if (n.type == NodeType::kPlaceholder) {
      in.font = {};
      in.font.size = 12;
      in.font.weight = 500;
      in.width = std::max(0.0, n.width - 8);
      in.height = std::max(0.0, n.height - 4);
      in.overflow = text::Overflow::kEllipsis;
    }
    c.block = typesetter.block(in);
    text::FontSpec font = in.font;
    font.size = c.block.fontSize;
    c.height = typesetter.fontHeight(font);
  }

  static double widest(const text::Block& b) {
    double width = 0;
    for (const text::Line& l : b.lines) width = std::max(width, l.width);
    return width;
  }

  void textNode(const Node& n, const Matrix& m, double opacity, Align alignH, Align alignV,
                const Paint& with) {
    layOut(n);
    const text::Block& b = n.cache->block;
    const text::FontHeight font = n.cache->height;
    const double lh = b.lineHeightPx;
    const double width = widest(b);
    // As in CSS: what the line box has more (or less) than the font's ascent and descent is
    // shared above and below; the upper share counts in whole pixels, as browsers do.
    const double halfLeading = std::floor((lh - (font.ascent + font.descent)) / 2);
    // The block starts on a whole pixel; each baseline is on one too, so letters stay sharp.
    const double x = aligned(alignH, n.width, width);
    const double y = aligned(alignV, n.height, static_cast<double>(b.lines.size()) * lh);
    const bool upright = m.b == 0 && m.c == 0;
    double originX = m.x(x, y);
    double originY = m.y(x, y);
    if (snaps(m)) {
      originX = std::round(originX);
      originY = std::round(originY);
    }
    const bool clipped = n.text.overflow == text::Overflow::kClip &&
                         canvas.pushClip(m, n.width, n.height, Corners{});
    const Matrix linear{m.a, m.b, m.c, m.d, 0, 0};
    for (size_t i = 0; i < b.lines.size(); i++) {
      const text::Line& l = b.lines[i];
      const double lx = aligned(alignH, width, l.width);
      const double ly = halfLeading + font.ascent + static_cast<double>(i) * lh;
      for (const text::PlacedGlyph& g : l.glyphs) {
        const double gx = originX + linear.x(lx + g.x, ly + g.y);
        const double gy = originY + linear.y(lx + g.x, ly + g.y);
        glyph(g, b.fontSize, linear, gx, upright ? std::round(gy) : gy, m, n, with, opacity);
      }
    }
    if (clipped) canvas.popClip();
  }

  void glyph(const text::PlacedGlyph& g, double size, const Matrix& linear, double x, double y,
             const Matrix& m, const Node& n, const Paint& with, double opacity) {
    const double qx = std::floor(x * kGlyphSteps + 0.5) / kGlyphSteps;
    const double qy = std::floor(y * kGlyphSteps + 0.5) / kGlyphSteps;
    const double px = std::floor(qx);
    const double py = std::floor(qy);
    const auto fixed = [&](double v) { return static_cast<int32_t>(std::lround(v * size * 256)); };
    const GlyphKey key{g.face->id(),     g.glyph,          fixed(linear.a),
                       fixed(linear.b),  fixed(linear.c),  fixed(linear.d),
                       static_cast<int32_t>((qx - px) * kGlyphSteps),
                       static_cast<int32_t>((qy - py) * kGlyphSteps)};
    if (glyphEpoch != canvas.masks.epoch()) {
      glyphs.clear();
      glyphEpoch = canvas.masks.epoch();
    }
    auto found = glyphs.find(key);
    if (found == glyphs.end()) {
      Mask made;
      MaskParts parts;
      if (rasterizer.glyph(*g.face, g.glyph, size, linear, qx - px, qy - py, made)) {
        canvas.masks.add(made, parts);
        stats.masks++;
      }
      found = glyphs.emplace(key, std::move(parts)).first;
    }
    canvas.mask(found->second, static_cast<int>(px), static_cast<int>(py), m, n.width, n.height,
                with, opacity);
  }

  // ------------------------------------------------------------------ pictures

  /** `m`, moved so that (x, y) lies on a whole pixel where that keeps pictures sharp. */
  Matrix snapped(const Matrix& m, double x, double y) const {
    if (!snaps(m)) return m;
    Matrix out = m;
    out.tx += std::round(m.x(x, y)) - m.x(x, y);
    out.ty += std::round(m.y(x, y)) - m.y(x, y);
    return out;
  }

  void image(const Node& n, const Matrix& m, double opacity) {
    const double w = n.width;
    const double h = n.height;
    if (!(w > 0 && h > 0)) return;
    const Box box{0, 0, w, h};
    if (n.missing) {
      canvas.picture(checkerTexture(), Sampling::kTiled, m, box,
                     {0, 0, w / kCheckerSize, h / kCheckerSize}, box, kWhite, opacity);
      return;
    }
    const GLuint texture = pictures.texture(n.picture);
    const double nw = n.naturalWidth;
    const double nh = n.naturalHeight;
    if (texture == 0 || !(nw > 0 && nh > 0)) return;
    const Sampling sampling = n.smooth ? Sampling::kSmooth : Sampling::kSharp;
    if (n.nineSlice) {
      nineSlice(n, texture, sampling, snapped(m, 0, 0), opacity);
      return;
    }
    Box at = box;
    // Without smoothing, the middle of a px may lie exactly between two px of the picture. The next
    // one is taken then, however the graphics chip rounds.
    const double nudge = n.smooth ? 0 : 1.0 / 512;
    std::array<double, 4> uv{0, 0, 1, 1};
    if (n.fit != Fit::kStretch) {
      double scale = 1;
      if (n.fit == Fit::kContain) scale = std::min(w / nw, h / nh);
      if (n.fit == Fit::kCover) scale = std::max(w / nw, h / nh);
      const double dw = nw * scale;
      const double dh = nh * scale;
      const double x = (w - dw) / 2;
      const double y = (h - dh) / 2;
      // What sticks out of the box is not taken from the picture.
      at = {std::max(0.0, x), std::max(0.0, y), std::min(w, x + dw), std::min(h, y + dh)};
      uv = {(at.x0 - x) / dw, (at.y0 - y) / dh, (at.x1 - x) / dw, (at.y1 - y) / dh};
    }
    uv = {uv[0] + nudge / nw, uv[1] + nudge / nh, uv[2] + nudge / nw, uv[3] + nudge / nh};
    canvas.picture(texture, sampling, snapped(m, at.x0, at.y0), at, uv, at, n.tint, opacity);
  }

  /** The edges keep their size; they shrink together when the box is smaller than they are. */
  void nineSlice(const Node& n, GLuint texture, Sampling sampling, const Matrix& m,
                 double opacity) {
    const auto pair = [](double a, double b, double size) -> std::array<double, 2> {
      a = std::max(0.0, a);
      b = std::max(0.0, b);
      const double k = a + b > size ? size / (a + b) : 1;
      return {a * k, b * k};
    };
    const auto [left, right] = pair(n.slices[3], n.slices[1], n.naturalWidth);
    const auto [top, bottom] = pair(n.slices[0], n.slices[2], n.naturalHeight);
    const double k = std::min({1.0, left + right > 0 ? n.width / (left + right) : 1.0,
                               top + bottom > 0 ? n.height / (top + bottom) : 1.0});
    const std::array<double, 4> xs{0, left * k, n.width - right * k, n.width};
    const std::array<double, 4> ys{0, top * k, n.height - bottom * k, n.height};
    const double nudge = n.smooth ? 0 : 1.0 / 512;
    std::array<double, 4> us{0, left, n.naturalWidth - right, n.naturalWidth};
    std::array<double, 4> vs{0, top, n.naturalHeight - bottom, n.naturalHeight};
    for (double& u : us) u = (u + nudge) / n.naturalWidth;
    for (double& v : vs) v = (v + nudge) / n.naturalHeight;
    const Box edge{0, 0, n.width, n.height};
    for (size_t row = 0; row < 3; row++) {
      for (size_t column = 0; column < 3; column++) {
        canvas.picture(texture, sampling, m, {xs[column], ys[row], xs[column + 1], ys[row + 1]},
                       {us[column], vs[row], us[column + 1], vs[row + 1]}, edge, n.tint, opacity);
      }
    }
  }

  GLuint checkerTexture() {
    if (checker != 0) return checker;
    std::array<uint8_t, 16 * 16 * 4> pixels{};
    for (size_t i = 0; i < 256; i++) {
      const bool bright = (i % 16 / 8 + i / 128) % 2 == 0;
      pixels[i * 4] = pixels[i * 4 + 2] = bright ? 255 : 0;
      pixels[i * 4 + 3] = 255;
    }
    gl.GenTextures(1, &checker);
    canvas.bind(0, checker);
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, 16, 16);
    gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 16, 16, GL_RGBA, GL_UNSIGNED_BYTE, pixels.data());
    return checker;
  }

  /** A dashed box with the name of what is missing. */
  void placeholder(const Node& n, const Matrix& m, double opacity) {
    if (!(n.width > 0 && n.height > 0)) return;
    const auto rect = [&](double x0, double y0, double x1, double y1, float alpha) {
      Color c = kPlaceholderColor;
      c.a = alpha;
      canvas.fill(m * Matrix{1, 0, 0, 1, x0, y0}, x1 - x0, y1 - y0, Corners{}, false, 0,
                  Paint::solid(c), opacity);
    };
    rect(0, 0, n.width, n.height, 0.08f);
    // Once around, 1 px wide, clockwise; the dashes go on around the corners.
    constexpr double kDash = 6;
    constexpr double kPeriod = 10;
    constexpr float kAlpha = 0.9f;
    const double w = std::max(0.0, n.width - 1);
    const double h = std::max(0.0, n.height - 1);
    const double around = 2 * (w + h);
    for (double at = 0; at < around; at += kPeriod) {
      double start = 0;
      for (int side = 0; side < 4; side++) {
        const double length = side % 2 == 0 ? w : h;
        const double a = std::max(0.0, at - start);
        const double b = std::min(length, at + kDash - start);
        start += length;
        if (b <= a) continue;
        if (side == 0) rect(a + 0.5, 0, b + 0.5, 1, kAlpha);
        if (side == 1) rect(w, a + 0.5, w + 1, b + 0.5, kAlpha);
        if (side == 2) rect(w - b + 0.5, h, w - a + 0.5, h + 1, kAlpha);
        if (side == 3) rect(0, h - b + 0.5, 1, h - a + 0.5, kAlpha);
      }
    }
    textNode(n, m, opacity, Align::kMiddle, Align::kMiddle, Paint::solid(kPlaceholderColor));
  }

  // ------------------------------------------------------------------ tree

  Node::Cache& cacheOf(Node& n) {
    if (!n.cache) n.cache = std::make_shared<Node::Cache>(canvas);
    return *n.cache;
  }

  /** The node does not show this picture any more. */
  void drop(Node::Cache::Picture& p) {
    if (p.surface.texture == 0) return;
    canvas.giveLater(p.surface);
    p = {};
  }

  /** Draws a node and its children. `above`: the matrix, opacity and blending of its parent. */
  void node(Node& n, const Matrix& above, double opacity, Blend blend) {
    if (!n.visible) return;
    opacity *= n.opacity;
    if (!(opacity > 0)) return;
    Node::Cache& c = cacheOf(n);
    if (n.drawingChanged) {
      c.laidOut = c.bounded = false;
      c.fill.valid = c.stroke.valid = false;
      n.drawingChanged = false;
    }
    if (n.pictureChanged) {
      c.glow.valid = c.blur.valid = c.layer.valid = false;
      n.pictureChanged = false;
    }
    const Matrix m = above * n.transform;
    // What is isolated has left the group above, also its blending.
    if (n.blend != Blend::kNormal || n.isolate) blend = n.blend;
    const Blend before = canvas.blend();
    canvas.setBlend(blend);
    if (n.isolate) {
      layer(n, c.layer, m, opacity, [&] { withEffects(n, m, 1); });
    } else {
      drop(c.layer);
      withEffects(n, m, opacity);
    }
    canvas.setBlend(before);
  }

  /** The light below the node, and the node or its blurred picture. */
  void withEffects(Node& n, const Matrix& m, double opacity) {
    Node::Cache& c = *n.cache;
    if (n.glow > 0) {
      effect(n, c.glow, true);
      canvas.surface(c.glow.surface.texture, m, c.glow.box, 1, 1,
                     n.hasGlowColor ? n.glowColor : kWhite, opacity);
    } else {
      drop(c.glow);
    }
    if (n.blur > 0) {
      effect(n, c.blur, false);
      canvas.surface(c.blur.surface.texture, m, c.blur.box, 1, 1, kWhite, opacity);
      return;
    }
    drop(c.blur);
    content(n, m, opacity);
  }

  /** The node's own drawing and its children. */
  void content(Node& n, const Matrix& m, double opacity) {
    switch (n.type) {
      case NodeType::kGroup:
        boxFill(n, m, opacity);
        break;
      case NodeType::kRect:
      case NodeType::kEllipse:
        boxFill(n, m, opacity);
        boxStroke(n, m, opacity);
        break;
      case NodeType::kArc:
        canvas.arc(m, n.width, n.height, n.startAngle, n.endAngle, n.thickness,
                   n.cap == Cap::kRound, n.fill, opacity);
        break;
      case NodeType::kPath:
        path(n, m, opacity);
        break;
      case NodeType::kText:
        textNode(n, m, opacity, n.alignH, n.alignV, n.fill);
        break;
      case NodeType::kImage:
        image(n, m, opacity);
        break;
      case NodeType::kPlaceholder:
        placeholder(n, m, opacity);
        break;
      case NodeType::kViewport: {
        // Its first row is the lowest one.
        const Box box{0, 0, n.width, n.height};
        canvas.picture(n.texture, Sampling::kSmooth, m, box, {0, 1, 1, 0}, box, kWhite, opacity);
        break;
      }
    }
    if (!n.children.empty()) {
      if (n.type != NodeType::kGroup || !n.clip || !(n.width > 0 && n.height > 0)) {
        drawChildren(n, m, opacity);
      } else if (canvas.pushClip(m, n.width, n.height, roundedCorners(n))) {
        drawChildren(n, m, opacity);
        canvas.popClip();
      } else {
        // The shader cuts at four boxes that are round or turned. With more of them, what is
        // inside becomes a picture of its own, which the outer ones then cut.
        n.cache->inner.valid = false;
        layer(n, n.cache->inner, m, 1, [&] {
          const bool clipped = canvas.pushClip(m, n.width, n.height, roundedCorners(n));
          drawChildren(n, m, opacity);
          if (clipped) canvas.popClip();
        });
      }
    }
    if (n.type == NodeType::kGroup) boxStroke(n, m, opacity);
  }

  void drawChildren(Node& n, const Matrix& m, double opacity) {
    for (const auto& child : n.children) node(*child, m, opacity, canvas.blend());
  }

  /** The space a node and its children cover, in the node's own px, without its effects. */
  Box bounds(Node& n) {
    Box b;
    Node::Cache& c = cacheOf(n);
    if (n.drawingChanged) c.laidOut = c.bounded = false;
    const Outline line = outline(n);
    const bool stroked = line.out + line.in > 0 && n.stroke.kind != Paint::Kind::kNone;
    if (n.type == NodeType::kPath) {
      b = pathBounds(n);
    } else if (n.type == NodeType::kText) {
      layOut(n);
      b = {0, 0, n.width, n.height};
      const text::Block& block = n.cache->block;
      if (n.text.overflow != text::Overflow::kClip) {
        const double width = widest(block);
        const double height = static_cast<double>(block.lines.size()) * block.lineHeightPx;
        const double x = aligned(n.alignH, n.width, width);
        const double y = aligned(n.alignV, n.height, height);
        b.add(x, y);
        b.add(x + width, y + height);
      }
      // Letters reach beyond their lines.
      b.grow(block.fontSize * 0.25 + 2);
    } else if (n.type != NodeType::kGroup || n.fill.kind != Paint::Kind::kNone || stroked) {
      b = {0, 0, n.width, n.height};
      if (stroked) b.grow(line.out);
      const Shadow& s = n.shadow;
      if (n.type == NodeType::kRect && s.color.a > 0) {
        Box dark{s.x - s.spread, s.y - s.spread, n.width + s.x + s.spread,
                 n.height + s.y + s.spread};
        dark.grow(1.75 * s.blur);
        b.add(dark, Matrix{});
      }
    }
    Box inner;
    for (const auto& child : n.children) {
      if (child->visible && child->opacity > 0) inner.add(withReach(*child), child->transform);
    }
    if (n.type == NodeType::kGroup && n.clip) inner.cut({0, 0, n.width, n.height});
    b.add(inner, Matrix{});
    return b;
  }

  /** `bounds` with the light around it. */
  Box withReach(Node& n) {
    Box b = bounds(n);
    b.grow(1.5 * std::max({n.glow, n.blur, 0.0}));
    return b;
  }

  // ------------------------------------------------------------------ layers

  /**
   * Draws something of a node as a picture with the px of the target, then shows that once with the
   * opacity and the current blending. The picture is kept as long as nothing in it changes.
   */
  template <typename Draw>
  void layer(Node& n, Node::Cache::Picture& p, const Matrix& m, double opacity, Draw draw) {
    const Box visible = canvas.visible();
    if (!p.valid || !sameMatrix(p.matrix, m) || !(p.visible == visible)) {
      p.valid = true;
      p.matrix = m;
      p.visible = visible;
      Box box;
      box.add(withReach(n), m);
      box.grow(1);
      box.cut(visible);
      canvas.giveLater(p.surface);
      p.surface = {};
      if (box.empty()) return;
      p.box = {std::floor(box.x0), std::floor(box.y0), std::ceil(box.x1), std::ceil(box.y1)};
      const auto size = [](double v) {
        return (static_cast<int>(v) + kLayerStep - 1) / kLayerStep * kLayerStep;
      };
      p.surface = canvas.take(size(p.box.width()), size(p.box.height()), false);
      Canvas2D::Target target;
      target.framebuffer = p.surface.framebuffer;
      target.width = p.surface.width;
      target.height = p.surface.height;
      target.x = p.box.x0;
      target.y = p.box.y0;
      canvas.enter(target);
      draw();
      canvas.leave();
      stats.effects++;
    }
    if (p.surface.texture == 0) return;
    canvas.surface(p.surface.texture, Matrix{}, p.box, p.box.width() / p.surface.width,
                   p.box.height() / p.surface.height, kWhite, opacity);
  }

  // ------------------------------------------------------------------ light effects

  void blurPass(const Surface& in, const Surface& out, bool alongX, double sigma) {
    canvas.bind(0, in.texture);
    gl.UseProgram(blurProgram);
    gl.Uniform4f(blurAt.step, alongX ? 1.0f / static_cast<float>(in.width) : 0,
                 alongX ? 0 : 1.0f / static_cast<float>(in.height),
                 static_cast<float>(std::max(0.05, sigma)), 0);
    canvas.pass(blurProgram, out);
  }

  /**
   * Draws the light (glow) or the blurred picture of a node into a texture. Its size follows the
   * softness, in design px: a wide glow has no detail and needs few texels.
   */
  void effect(Node& n, Node::Cache::Picture& e, bool glow) {
    if (e.valid) return;
    e.valid = true;
    const double narrow = glow ? n.glow / 8 : n.blur / 2;
    const double wide = glow ? n.glow / 2 : n.blur / 2;
    const Box inside = bounds(n);
    if (inside.empty() || !std::isfinite(inside.width() + inside.height())) {
      canvas.giveLater(e.surface);
      e.surface = {};
      return;
    }
    const double margin = 3 * wide;
    const double w = inside.width() + 2 * margin;
    const double h = inside.height() + 2 * margin;
    const double texels = std::min({2.0, 2.5 / narrow, kMostTexels / std::max(w, h)});
    // Thin lines need a finer picture, which is then made smaller.
    int halvings = 0;
    while (texels * (1 << halvings) < 0.5 &&
           texels * (2 << halvings) * std::max(w, h) <= 2 * kMostTexels) {
      halvings++;
    }
    const auto whole = [&](double v) {
      return std::clamp(static_cast<int>(std::ceil(v * texels / 8)) * 8, 8, mostTexture);
    };
    int tw = whole(w);
    int th = whole(h);
    // A shape that grows and shrinks in an animation keeps its texture while it is large enough
    // and not four times too large.
    const Surface now = e.surface;
    if (now.width >= tw && now.height >= th &&
        static_cast<int64_t>(now.width) * now.height <= static_cast<int64_t>(tw) * th * 4) {
      tw = now.width;
      th = now.height;
    } else {
      canvas.giveLater(now);
      e.surface = canvas.take(tw, th, true);
    }
    e.box = {inside.x0 - margin, inside.y0 - margin, inside.x0 - margin + tw / texels,
             inside.y0 - margin + th / texels};

    // The chip may not have textures as large as the finer picture.
    while (halvings > 0 && std::max(tw, th) > mostTexture >> halvings) halvings--;
    const int k = 1 << halvings;
    const double d = texels * k;
    Surface pic = canvas.take(tw * k, th * k, false);
    Canvas2D::Target target;
    target.framebuffer = pic.framebuffer;
    target.width = pic.width;
    target.height = pic.height;
    canvas.enter(target);
    content(n, Matrix{d, 0, 0, d, -e.box.x0 * d, -e.box.y0 * d}, 1);
    canvas.leave();
    for (int i = 0; i < halvings; i++) {
      const Surface half = canvas.take(pic.width / 2, pic.height / 2, true);
      canvas.bind(0, pic.texture);
      canvas.pass(halveProgram, half);
      canvas.give(pic);
      pic = half;
    }
    if (glow) {
      light(n, pic, e.surface, texels);
    } else {
      const Surface mid = canvas.take(tw, th, true);
      blurPass(pic, mid, true, narrow * texels);
      blurPass(mid, e.surface, false, narrow * texels);
      canvas.give(mid);
      canvas.give(pic);
    }
    stats.effects++;
  }

  /** The sum of three blurs: a bright one close to the shape and two wider, fainter ones. */
  void light(const Node& n, Surface input, const Surface& output, double texels) {
    std::array<Surface, 3> levels;
    double before = 0;
    for (int i = 0; i < 3; i++) {
      // Each blur starts from the one before, at half its size; variances add up.
      const double sigma = n.glow * (1 << i) / 8;
      const double step = std::sqrt(std::max(0.0, sigma * sigma - before * before));
      before = sigma;
      const double s = step * texels / (i == 0 ? 1 : (1 << i) / 2);
      const int lw = output.width >> i;
      const int lh = output.height >> i;
      const Surface mid = canvas.take(lw, input.height, true);
      blurPass(input, mid, true, s);
      const Surface out = canvas.take(lw, lh, true);
      blurPass(mid, out, false, s);
      canvas.give(mid);
      if (i == 0) canvas.give(input);
      levels[static_cast<size_t>(i)] = out;
      input = out;
    }
    for (int i = 0; i < 3; i++) canvas.bind(i, levels[static_cast<size_t>(i)].texture);
    gl.UseProgram(glowProgram);
    gl.Uniform4f(glowAt.sizes, static_cast<float>(levels[1].width),
                 static_cast<float>(levels[1].height), static_cast<float>(levels[2].width),
                 static_cast<float>(levels[2].height));
    gl.Uniform1f(glowAt.strength, static_cast<float>(n.glowStrength));
    gl.Uniform1f(glowAt.ownColor, n.hasGlowColor ? 0.0f : 1.0f);
    gl.Uniform1f(glowAt.dither, canvas.floatTargets() ? 0.0f : 1.0f);
    canvas.pass(glowProgram, output);
    for (const Surface& s : levels) canvas.give(s);
  }
};

Renderer2D::Renderer2D(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Renderer2D::~Renderer2D() = default;

std::unique_ptr<Renderer2D> Renderer2D::create(const Gl& gl, text::FontLibrary& fonts,
                                               std::string& error) {
  auto impl = std::make_unique<Impl>(gl, fonts);
  if (!impl->init(error)) return nullptr;
  return std::unique_ptr<Renderer2D>(new Renderer2D(std::move(impl)));
}

uint32_t Renderer2D::addPicture(const uint8_t* section, size_t size) {
  return impl_->pictures.add(section, size);
}

void Renderer2D::removePicture(uint32_t picture) { impl_->pictures.remove(picture); }

FrameStats Renderer2D::draw(Node& root, const Matrix& view, int width, int height,
                            Color background, GLuint framebuffer, double density) {
  Impl& r = *impl_;
  r.stats = {};
  r.density = density > 0 ? density : 1;
  r.gl.Disable(GL_DEPTH_TEST);
  r.gl.Disable(GL_CULL_FACE);
  r.gl.Disable(GL_SCISSOR_TEST);
  r.canvas.beginFrame();
  Canvas2D::Target target;
  target.framebuffer = framebuffer;
  target.width = width;
  target.height = height;
  target.screen = true;
  target.background = premultiplied(background);
  r.canvas.enter(target);
  r.node(root, view, 1, Blend::kNormal);
  r.canvas.leave();
  return r.stats;
}

}  // namespace artz::render
