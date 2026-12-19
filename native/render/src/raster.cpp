#include "raster.h"

#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_OUTLINE_H
#include FT_STROKER_H

#include <algorithm>
#include <array>
#include <cmath>

namespace artz::render {

namespace {

/** FreeType counts in 1/64 px. */
constexpr double kUnits = 64;
/** Strokes are built this much larger than they are drawn, so that rounding never shows. */
constexpr double kStrokeScale = 8;
/** Letters are made whole; larger ones than this are not drawn. */
constexpr int kMostGlyphPx = 8192;
/** The numbers of points in FreeType's outlines have 16 bits. */
constexpr size_t kMostPoints = 65535;

/**
 * Screens show half of a value with much less than half of the light, so the soft edges of letters
 * look too thin. Browsers correct that with the screen's curve, and HmiCraft's texts have always
 * looked that way; our masks get the same curve, on every system.
 */
constexpr double kLetterGamma = 2.2;

const std::array<uint8_t, 256>& letterCurve() {
  static const std::array<uint8_t, 256> curve = [] {
    std::array<uint8_t, 256> c{};
    for (size_t i = 0; i < c.size(); i++) {
      c[i] = static_cast<uint8_t>(
          std::lround(255 * std::pow(static_cast<double>(i) / 255, 1 / kLetterGamma)));
    }
    return c;
  }();
  return curve;
}

FT_Pos fixed(double v) { return static_cast<FT_Pos>(std::lround(v)); }

/** Collects an outline for FreeType; x to the right and y up, in its units. */
struct OutlineBuilder {
  std::vector<FT_Vector> points;
  std::vector<unsigned char> tags;
  std::vector<unsigned short> ends;

  void add(double x, double y, unsigned char tag) {
    points.push_back({fixed(x), fixed(y)});
    tags.push_back(tag);
  }
  void finish() {
    const size_t start = ends.empty() ? 0 : static_cast<size_t>(ends.back()) + 1;
    if (points.size() > start) ends.push_back(static_cast<unsigned short>(points.size() - 1));
  }
  /** `unit`: FreeType units per px. */
  void build(const Path& path, const Matrix& m, double unit) {
    const auto put = [&](double x, double y, unsigned char tag) {
      add(m.x(x, y) * unit, -m.y(x, y) * unit, tag);
    };
    for (const PathCommand& c : path) {
      switch (c.op) {
        case PathCommand::kMove:
          finish();
          put(c.x, c.y, FT_CURVE_TAG_ON);
          break;
        case PathCommand::kLine:
          put(c.x, c.y, FT_CURVE_TAG_ON);
          break;
        case PathCommand::kQuad:
          put(c.x1, c.y1, FT_CURVE_TAG_CONIC);
          put(c.x, c.y, FT_CURVE_TAG_ON);
          break;
        case PathCommand::kCubic:
          put(c.x1, c.y1, FT_CURVE_TAG_CUBIC);
          put(c.x2, c.y2, FT_CURVE_TAG_CUBIC);
          put(c.x, c.y, FT_CURVE_TAG_ON);
          break;
        case PathCommand::kClose:
          break;
      }
    }
    finish();
  }
  FT_Outline outline() {
    FT_Outline o{};
    o.n_points = static_cast<decltype(o.n_points)>(points.size());
    o.n_contours = static_cast<decltype(o.n_contours)>(ends.size());
    o.points = points.data();
    o.tags = tags.data();
    o.contours = ends.data();
    return o;
  }
};

/** A box in px, from the points it was given. */
struct PxBox {
  double x0 = 1e300, y0 = 1e300, x1 = -1e300, y1 = -1e300;
  void add(const Matrix& m, double x, double y) {
    const double px = m.x(x, y), py = m.y(x, y);
    x0 = std::min(x0, px);
    y0 = std::min(y0, py);
    x1 = std::max(x1, px);
    y1 = std::max(y1, py);
  }
  bool meets(const MaskLimits& l, double margin) const {
    return x1 + margin >= l.x0 && x0 - margin <= l.x1 && y1 + margin >= l.y0 &&
           y0 - margin <= l.y1;
  }
};

/**
 * What of `path` can show inside `limits` once drawn with `m`: for a fill whole sub-paths, for a
 * line runs of pieces, kept when their bounds widened by `margin` px meet the limits. What is left
 * out changes no px inside: a closed outline adds nothing to the points outside its bounds, and
 * the ends of a cut run lie as far outside as the joins they take the place of. False when nothing
 * was left out (then use `path` itself).
 */
bool visiblePart(const Path& path, const Matrix& m, const MaskLimits& limits, double margin,
                 bool line, Path& out) {
  if (path.empty() || path[0].op != PathCommand::kMove) return false;
  // The pieces of each sub-path: where they start, and whether they are kept.
  struct Piece {
    PathCommand command;
    double fromX, fromY;
    bool kept;
  };
  bool left = false;
  std::vector<Piece> pieces;
  size_t at = 0;
  while (at < path.size()) {
    const PathCommand& move = path[at];
    size_t end = at + 1;
    while (end < path.size() && path[end].op != PathCommand::kMove) end++;
    if (!line) {
      PxBox box;
      box.add(m, move.x, move.y);
      for (size_t k = at + 1; k < end; k++) {
        const PathCommand& c = path[k];
        if (c.op == PathCommand::kClose) continue;
        if (c.op != PathCommand::kLine) box.add(m, c.x1, c.y1);
        if (c.op == PathCommand::kCubic) box.add(m, c.x2, c.y2);
        box.add(m, c.x, c.y);
      }
      if (box.meets(limits, margin)) {
        out.insert(out.end(), path.begin() + static_cast<std::ptrdiff_t>(at),
                   path.begin() + static_cast<std::ptrdiff_t>(end));
      } else {
        left = true;
      }
      at = end;
      continue;
    }
    pieces.clear();
    double cx = move.x, cy = move.y;
    bool closed = false;
    bool all = true;
    for (size_t k = at + 1; k < end; k++) {
      PathCommand c = path[k];
      if (c.op == PathCommand::kClose) {
        // The closing piece, as a line back to the start.
        closed = true;
        c.op = PathCommand::kLine;
        c.x = move.x;
        c.y = move.y;
      }
      PxBox box;
      box.add(m, cx, cy);
      if (c.op == PathCommand::kQuad || c.op == PathCommand::kCubic) box.add(m, c.x1, c.y1);
      if (c.op == PathCommand::kCubic) box.add(m, c.x2, c.y2);
      box.add(m, c.x, c.y);
      const bool kept = box.meets(limits, margin);
      all = all && kept;
      pieces.push_back({c, cx, cy, kept});
      cx = c.x;
      cy = c.y;
      if (closed) break;
    }
    if (all) {
      out.insert(out.end(), path.begin() + static_cast<std::ptrdiff_t>(at),
                 path.begin() + static_cast<std::ptrdiff_t>(end));
      at = end;
      continue;
    }
    left = true;
    // Runs of kept pieces; a closed sub-path is read from after a piece left out, so that no run
    // goes around its start.
    size_t first = 0;
    if (closed) {
      while (pieces[first].kept) first++;
      first = (first + 1) % pieces.size();
    }
    bool inRun = false;
    for (size_t n = 0; n < pieces.size(); n++) {
      const Piece& p = pieces[(first + n) % pieces.size()];
      if (!p.kept) {
        inRun = false;
        continue;
      }
      if (!inRun) {
        PathCommand start;
        start.op = PathCommand::kMove;
        start.x = p.fromX;
        start.y = p.fromY;
        out.push_back(start);
        inRun = true;
      }
      out.push_back(p.command);
    }
    at = end;
  }
  return left;
}

}  // namespace

struct Rasterizer::Impl {
  FT_Library library = nullptr;
  FT_Stroker stroker = nullptr;

  bool draw(FT_Outline& outline, const MaskLimits& limits, Mask& out) {
    out = Mask{};
    if (outline.n_points == 0) return false;
    FT_BBox box;
    FT_Outline_Get_CBox(&outline, &box);
    const int left = static_cast<int>(std::floor(static_cast<double>(box.xMin) / kUnits));
    const int bottom = static_cast<int>(std::floor(static_cast<double>(box.yMin) / kUnits));
    const int right = static_cast<int>(std::ceil(static_cast<double>(box.xMax) / kUnits));
    const int top = static_cast<int>(std::ceil(static_cast<double>(box.yMax) / kUnits));
    // FreeType counts y up.
    const int x0 = std::max(left, limits.x0);
    const int x1 = std::min(right, limits.x1);
    const int y0 = std::max(bottom, -limits.y1);
    const int y1 = std::min(top, -limits.y0);
    out.cut = x0 != left || x1 != right || y0 != bottom || y1 != top;
    if (x1 <= x0 || y1 <= y0) return false;
    out.left = x0;
    out.top = -y1;
    out.width = x1 - x0;
    out.height = y1 - y0;
    out.pixels.assign(static_cast<size_t>(out.width) * static_cast<size_t>(out.height), 0);
    FT_Outline_Translate(&outline, -x0 * 64, -y0 * 64);
    FT_Bitmap bitmap{};
    bitmap.rows = static_cast<unsigned>(out.height);
    bitmap.width = static_cast<unsigned>(out.width);
    bitmap.pitch = out.width;
    bitmap.buffer = out.pixels.data();
    bitmap.num_grays = 256;
    bitmap.pixel_mode = FT_PIXEL_MODE_GRAY;
    return FT_Outline_Get_Bitmap(library, &outline, &bitmap) == 0;
  }
};

Rasterizer::Rasterizer() : impl_(new Impl) {
  if (FT_Init_FreeType(&impl_->library) == 0) FT_Stroker_New(impl_->library, &impl_->stroker);
}

Rasterizer::~Rasterizer() {
  if (impl_->stroker != nullptr) FT_Stroker_Done(impl_->stroker);
  if (impl_->library != nullptr) FT_Done_FreeType(impl_->library);
  delete impl_;
}

bool Rasterizer::glyph(const text::Face& face, uint32_t glyph, double size, const Matrix& m,
                       double x, double y, Mask& out) {
  FT_Face ft = face.outlines();
  if (FT_Load_Glyph(ft, glyph, FT_LOAD_NO_SCALE | FT_LOAD_NO_HINTING) != 0 ||
      ft->glyph->format != FT_GLYPH_FORMAT_OUTLINE) {
    out = Mask{};
    return false;
  }
  // Font units, y up -> px, y down -> FreeType's 1/64 px, y up.
  const double k = size / face.unitsPerEm();
  const double slant = face.slanted() ? text::kSlant : 0;
  FT_Outline& outline = ft->glyph->outline;
  for (int i = 0; i < outline.n_points; i++) {
    FT_Vector& p = outline.points[i];
    const double px = (static_cast<double>(p.x) + slant * static_cast<double>(p.y)) * k;
    const double py = -static_cast<double>(p.y) * k;
    p.x = fixed((m.a * px + m.c * py + x) * kUnits);
    p.y = fixed(-(m.b * px + m.d * py + y) * kUnits);
  }
  constexpr int kMost = kMostGlyphPx / 2;
  if (!impl_->draw(outline, {-kMost, -kMost, kMost, kMost}, out)) return false;
  const auto& curve = letterCurve();
  for (uint8_t& v : out.pixels) v = curve[v];
  return true;
}

bool Rasterizer::fill(const Path& path, const Matrix& m, const MaskLimits& limits, Mask& out) {
  // Only the sub-paths that can show (`visiblePart`); then the mask goes on beyond the limits.
  Path seen;
  const bool cut = visiblePart(path, m, limits, 1, false, seen);
  OutlineBuilder b;
  b.build(cut ? seen : path, m, kUnits);
  if (b.points.size() > kMostPoints) {
    out = Mask{};
    return false;
  }
  FT_Outline outline = b.outline();
  const bool made = impl_->draw(outline, limits, out);
  if (cut) out.cut = true;
  return made;
}

bool Rasterizer::stroke(const Path& path, const PathStyle& style, const Matrix& m,
                        const MaskLimits& limits, Mask& out) {
  out = Mask{};
  if (!(style.strokeWidth > 0) || impl_->stroker == nullptr) return false;
  // The stroke is built in the space of the path, so a stretched node stretches its line too.
  const double scale = std::sqrt(std::fabs(m.determinant()));
  if (!(scale > 0)) return false;
  // Only the pieces that can show (`visiblePart`): a line reaches at most half its width, times
  // the miter limit at a pointed corner, from its path; the matrix stretches it at most by its norm.
  const double stretch = std::sqrt(m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d);
  const double reach = style.strokeWidth / 2 * stretch * std::max(kMiterLimit, std::sqrt(2.0)) + 2;
  Path seen;
  const bool cut = visiblePart(path, m, limits, reach, true, seen);
  if (cut) {
    if (seen.empty()) {
      out.cut = true;
      return false;
    }
    const bool made = stroke(seen, style, m, limits, out);
    out.cut = true;
    return made;
  }
  const double unit = kUnits * kStrokeScale * scale;
  FT_Stroker stroker = impl_->stroker;
  const FT_Stroker_LineCap cap = style.cap == Cap::kRound    ? FT_STROKER_LINECAP_ROUND
                                 : style.cap == Cap::kSquare ? FT_STROKER_LINECAP_SQUARE
                                                             : FT_STROKER_LINECAP_BUTT;
  const FT_Stroker_LineJoin join = style.join == Join::kRound   ? FT_STROKER_LINEJOIN_ROUND
                                   : style.join == Join::kBevel ? FT_STROKER_LINEJOIN_BEVEL
                                                                : FT_STROKER_LINEJOIN_MITER_FIXED;
  FT_Stroker_Set(stroker, fixed(style.strokeWidth / 2 * unit), cap, join,
                 static_cast<FT_Fixed>(kMiterLimit * 65536));

  std::vector<FT_Vector> points;
  std::vector<unsigned char> tags;
  std::vector<unsigned short> ends;
  const auto flush = [&](bool open) {
    if (open) FT_Stroker_EndSubPath(stroker);
    FT_UInt np = 0;
    FT_UInt nc = 0;
    if (FT_Stroker_GetCounts(stroker, &np, &nc) != 0 || np == 0) return;
    const size_t p0 = points.size();
    const size_t c0 = ends.size();
    points.resize(p0 + np);
    tags.resize(p0 + np);
    ends.resize(c0 + nc);
    FT_Outline part{};
    part.points = points.data() + p0;
    part.tags = tags.data() + p0;
    part.contours = ends.data() + c0;
    FT_Stroker_Export(stroker, &part);
    for (size_t i = c0; i < ends.size(); i++) {
      ends[i] = static_cast<unsigned short>(ends[i] + p0);
    }
    FT_Stroker_Rewind(stroker);
  };

  FT_Stroker_Rewind(stroker);
  const auto at = [&](double x, double y) { return FT_Vector{fixed(x * unit), fixed(-y * unit)}; };
  bool open = false;
  // FreeType reads before its buffer when a sub-path ends that has no piece of any length (a lone
  // move, or lines of length 0): such a sub-path is left out.
  bool drawn = false;
  FT_Vector current{0, 0};
  const auto moves = [&](const FT_Vector& to, bool exact) {
    const FT_Pos dx = to.x - current.x, dy = to.y - current.y;
    return exact ? dx != 0 || dy != 0 : dx <= -2 || dx >= 2 || dy <= -2 || dy >= 2;
  };
  const auto end = [&]() {
    if (!open) return;
    if (drawn) flush(true);
    else FT_Stroker_Rewind(stroker);
    open = false;
  };
  for (size_t i = 0; i < path.size(); i++) {
    const PathCommand& c = path[i];
    FT_Vector p = at(c.x, c.y);
    FT_Vector p1 = at(c.x1, c.y1);
    FT_Vector p2 = at(c.x2, c.y2);
    switch (c.op) {
      case PathCommand::kMove: {
        end();
        bool closed = false;
        for (size_t j = i + 1; j < path.size() && path[j].op != PathCommand::kMove; j++) {
          closed = closed || path[j].op == PathCommand::kClose;
        }
        FT_Stroker_BeginSubPath(stroker, &p, closed ? 0 : 1);
        open = true;
        drawn = false;
        current = p;
        break;
      }
      case PathCommand::kLine:
        drawn = drawn || moves(p, true);
        FT_Stroker_LineTo(stroker, &p);
        current = p;
        break;
      case PathCommand::kQuad:
        drawn = drawn || moves(p1, false) || moves(p, false);
        FT_Stroker_ConicTo(stroker, &p1, &p);
        current = p;
        break;
      case PathCommand::kCubic:
        drawn = drawn || moves(p1, false) || moves(p2, false) || moves(p, false);
        FT_Stroker_CubicTo(stroker, &p1, &p2, &p);
        current = p;
        break;
      case PathCommand::kClose:
        end();
        break;
    }
  }
  end();
  if (points.empty() || points.size() > kMostPoints) return false;

  for (FT_Vector& v : points) {
    const double x = static_cast<double>(v.x) / unit;
    const double y = -static_cast<double>(v.y) / unit;
    v = {fixed(m.x(x, y) * kUnits), fixed(-m.y(x, y) * kUnits)};
  }
  FT_Outline outline{};
  outline.n_points = static_cast<decltype(outline.n_points)>(points.size());
  outline.n_contours = static_cast<decltype(outline.n_contours)>(ends.size());
  outline.points = points.data();
  outline.tags = tags.data();
  outline.contours = ends.data();
  return impl_->draw(outline, limits, out);
}

namespace {

struct Polyline {
  std::vector<std::array<double, 2>> points;
  bool closed = false;

  double length() const {
    double sum = 0;
    for (size_t i = 1; i < points.size(); i++) sum += distance(i - 1, i);
    if (closed && points.size() > 1) sum += distance(points.size() - 1, 0);
    return sum;
  }
  double distance(size_t i, size_t j) const {
    const double dx = points[j][0] - points[i][0];
    const double dy = points[j][1] - points[i][1];
    return std::sqrt(dx * dx + dy * dy);
  }
};

/** How many lines a curve needs to stay within the tolerance (Wang's formula). */
int segments(double secondDifference, double factor, double tolerance) {
  if (!(secondDifference > 0)) return 1;
  return std::clamp(static_cast<int>(std::ceil(std::sqrt(factor * secondDifference / tolerance))), 1,
                    256);
}

double hypot2(double x, double y) { return std::sqrt(x * x + y * y); }

std::vector<Polyline> flatten(const Path& path, double tolerance) {
  std::vector<Polyline> out;
  double x = 0;
  double y = 0;
  const auto line = [&](double px, double py) {
    out.back().points.push_back({px, py});
    x = px;
    y = py;
  };
  for (const PathCommand& c : path) {
    switch (c.op) {
      case PathCommand::kMove:
        out.emplace_back();
        line(c.x, c.y);
        break;
      case PathCommand::kLine:
        line(c.x, c.y);
        break;
      case PathCommand::kQuad: {
        const double x0 = x;
        const double y0 = y;
        const int n = segments(hypot2(x0 - 2 * c.x1 + c.x, y0 - 2 * c.y1 + c.y), 0.25, tolerance);
        for (int i = 1; i <= n; i++) {
          const double t = static_cast<double>(i) / n;
          const double s = 1 - t;
          line(s * s * x0 + 2 * s * t * c.x1 + t * t * c.x,
               s * s * y0 + 2 * s * t * c.y1 + t * t * c.y);
        }
        break;
      }
      case PathCommand::kCubic: {
        const double x0 = x;
        const double y0 = y;
        const double dd = std::max(hypot2(x0 - 2 * c.x1 + c.x2, y0 - 2 * c.y1 + c.y2),
                                   hypot2(c.x1 - 2 * c.x2 + c.x, c.y1 - 2 * c.y2 + c.y));
        const int n = segments(dd, 0.75, tolerance);
        for (int i = 1; i <= n; i++) {
          const double t = static_cast<double>(i) / n;
          const double s = 1 - t;
          const double k0 = s * s * s;
          const double k1 = 3 * s * s * t;
          const double k2 = 3 * s * t * t;
          const double k3 = t * t * t;
          line(k0 * x0 + k1 * c.x1 + k2 * c.x2 + k3 * c.x, k0 * y0 + k1 * c.y1 + k2 * c.y2 + k3 * c.y);
        }
        break;
      }
      case PathCommand::kClose:
        if (!out.empty()) out.back().closed = true;
        break;
    }
  }
  return out;
}

/** The part of an open line between two lengths. */
Polyline slice(const Polyline& l, double from, double to) {
  Polyline out;
  double at = 0;
  for (size_t i = 1; i < l.points.size(); i++) {
    const double len = l.distance(i - 1, i);
    const double start = at;
    const double end = at + len;
    at = end;
    if (end <= from || len == 0) continue;
    if (start > to) break;
    const auto point = [&](double s) -> std::array<double, 2> {
      const double t = (s - start) / len;
      const auto& a = l.points[i - 1];
      const auto& b = l.points[i];
      return {a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t};
    };
    if (out.points.empty()) out.points.push_back(from > start ? point(from) : l.points[i - 1]);
    out.points.push_back(to < end ? point(to) : l.points[i]);
    if (to <= end) break;
  }
  return out;
}

}  // namespace

Path pathInBox(const Node& node, double tolerance) {
  const auto [vx, vy, vw, vh] = node.viewBox;
  const double sx = vw > 0 ? node.width / vw : 1;
  const double sy = vh > 0 ? node.height / vh : 1;
  const double tx = vw > 0 ? -vx * sx : node.width / 2 - vx;
  const double ty = vh > 0 ? -vy * sy : node.height / 2 - vy;
  Path path = node.path;
  for (PathCommand& c : path) {
    c.x = c.x * sx + tx;
    c.y = c.y * sy + ty;
    c.x1 = c.x1 * sx + tx;
    c.y1 = c.y1 * sy + ty;
    c.x2 = c.x2 * sx + tx;
    c.y2 = c.y2 * sy + ty;
  }
  const auto share = [](double v) { return std::isfinite(v) ? std::clamp(v, 0.0, 1.0) : 0.0; };
  const double start = std::min(share(node.trimStart), share(node.trimEnd));
  const double end = std::max(share(node.trimStart), share(node.trimEnd));
  if (start <= 0 && end >= 1) return path;
  if (end <= start) return {};

  const std::vector<Polyline> lines = flatten(path, tolerance);
  double total = 0;
  for (const Polyline& l : lines) total += l.length();
  const double from = start * total;
  const double to = end * total;
  Path out;
  double at = 0;
  for (const Polyline& l : lines) {
    const double len = l.length();
    const double a = at;
    const double b = at + len;
    at = b;
    if (len == 0 || b <= from || a >= to) continue;
    Polyline part = l;
    if (from > a || to < b) {
      if (l.closed) part.points.push_back(l.points.front());
      part = slice(part, std::max(0.0, from - a), std::min(len, to - a));
      part.closed = false;
    }
    if (part.points.size() < 2) continue;
    for (size_t i = 0; i < part.points.size(); i++) {
      PathCommand c;
      c.op = i == 0 ? PathCommand::kMove : PathCommand::kLine;
      c.x = part.points[i][0];
      c.y = part.points[i][1];
      out.push_back(c);
    }
    if (part.closed) {
      PathCommand c;
      c.op = PathCommand::kClose;
      out.push_back(c);
    }
  }
  return out;
}

}  // namespace artz::render
