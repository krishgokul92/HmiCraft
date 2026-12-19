#include "guide.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <limits>

#include "geometry.h"
#include "artz/math.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr double kPi = 3.141592653589793;
constexpr size_t kMaxPathDataLength = 1000000;
constexpr size_t kMaxPathCommands = 200000;
constexpr double kTolerance = 0.01;
constexpr int kMaxPieces = 256;
const double kInfinity = std::numeric_limits<double>::infinity();

int argCount(char upper) {
  switch (upper) {
    case 'M':
    case 'L':
    case 'T':
      return 2;
    case 'H':
    case 'V':
      return 1;
    case 'C':
      return 6;
    case 'S':
    case 'Q':
      return 4;
    case 'A':
      return 7;
    case 'Z':
      return 0;
    default:
      return -1;
  }
}

bool isWsp(char c) { return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f'; }
bool isDigit(char c) { return c >= '0' && c <= '9'; }

class Reader {
 public:
  explicit Reader(const std::string& s) : s_(s) {}
  size_t pos = 0;
  char at(size_t i) const { return i < s_.size() ? s_[i] : '\0'; }
  void skipWsp() {
    while (pos < s_.size() && isWsp(s_[pos])) pos++;
  }
  void skipCommaWsp() {
    skipWsp();
    if (at(pos) == ',') {
      pos++;
      skipWsp();
    }
  }
  bool atEnd() const { return pos >= s_.size(); }
  bool numberAhead() const {
    const char c = at(pos);
    return isDigit(c) || c == '+' || c == '-' || c == '.';
  }
  bool number(double* out) {
    const size_t start = pos;
    size_t i = start;
    char c = at(i);
    if (c == '+' || c == '-') c = at(++i);
    int digits = 0;
    while (isDigit(c)) {
      digits++;
      c = at(++i);
    }
    if (c == '.') {
      c = at(++i);
      while (isDigit(c)) {
        digits++;
        c = at(++i);
      }
    }
    if (digits == 0) return false;
    if (c == 'e' || c == 'E') {
      // An exponent only if digits follow (`1e` alone ends the number before the `e`).
      size_t j = i + 1;
      char e = at(j);
      if (e == '+' || e == '-') e = at(++j);
      if (isDigit(e)) {
        while (isDigit(at(j))) j++;
        i = j;
      }
    }
    const std::string part = s_.substr(start, i - start);
    const double value = std::strtod(part.c_str(), nullptr);
    if (!std::isfinite(value)) return false;
    pos = i;
    *out = value;
    return true;
  }
  bool flag(double* out) {
    const char c = at(pos);
    if (c == '0' || c == '1') {
      pos++;
      *out = c - '0';
      return true;
    }
    return false;
  }

 private:
  const std::string& s_;
};

std::vector<PathCommand> arcToCubics(double x0, double y0, double rxIn, double ryIn,
                                     double angleDeg, bool largeArc, bool sweep, double x,
                                     double y) {
  std::vector<PathCommand> out;
  if (x0 == x && y0 == y) return out;
  double rx = std::fabs(rxIn);
  double ry = std::fabs(ryIn);
  if (rx == 0 || ry == 0) {
    PathCommand l;
    l.op = 'L';
    l.x = x;
    l.y = y;
    out.push_back(l);
    return out;
  }
  const double phi = (std::fmod(angleDeg, 360) * kPi) / 180;
  const double cos = artz::math::cos(phi);
  const double sin = artz::math::sin(phi);
  const double dx = (x0 - x) / 2;
  const double dy = (y0 - y) / 2;
  const double x1p = cos * dx + sin * dy;
  const double y1p = -sin * dx + cos * dy;
  const double lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const double s = std::sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const double rx2 = rx * rx;
  const double ry2 = ry * ry;
  const double num = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const double den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  double coef = den == 0 ? 0 : std::sqrt(std::max(0.0, num / den));
  if (largeArc == sweep) coef = -coef;
  const double cxp = (coef * rx * y1p) / ry;
  const double cyp = (-coef * ry * x1p) / rx;
  const double ccx = cos * cxp - sin * cyp + (x0 + x) / 2;
  const double ccy = sin * cxp + cos * cyp + (y0 + y) / 2;
  const double ux = (x1p - cxp) / rx;
  const double uy = (y1p - cyp) / ry;
  const double vx = (-x1p - cxp) / rx;
  const double vy = (-y1p - cyp) / ry;
  const double theta1 = artz::math::atan2(uy, ux);
  double dtheta = artz::math::atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  if (!sweep && dtheta > 0) dtheta -= 2 * kPi;
  else if (sweep && dtheta < 0) dtheta += 2 * kPi;
  const int segments =
      std::max(1, static_cast<int>(std::ceil(std::fabs(dtheta) / (kPi / 2) - 1e-9)));
  const double delta = dtheta / segments;
  const double k = (4.0 / 3) * artz::math::tan(delta / 4);
  const auto point = [&](double t, double* px, double* py, double* tx, double* ty) {
    const double ct = artz::math::cos(t);
    const double st = artz::math::sin(t);
    const double ex = rx * ct;
    const double ey = ry * st;
    const double dx2 = -rx * st;
    const double dy2 = ry * ct;
    *px = ccx + cos * ex - sin * ey;
    *py = ccy + sin * ex + cos * ey;
    *tx = cos * dx2 - sin * dy2;
    *ty = sin * dx2 + cos * dy2;
  };
  double ignoreX = 0;
  double ignoreY = 0;
  double tx = 0;
  double ty = 0;
  point(theta1, &ignoreX, &ignoreY, &tx, &ty);
  double px = x0;
  double py = y0;
  for (int i = 1; i <= segments; i++) {
    const double t = theta1 + delta * i;
    double qx0 = 0, qy0 = 0, ux1 = 0, uy1 = 0;
    point(t, &qx0, &qy0, &ux1, &uy1);
    const bool last = i == segments;
    const double qx = last ? x : qx0;
    const double qy = last ? y : qy0;
    PathCommand c;
    c.op = 'C';
    c.x1 = px + k * tx;
    c.y1 = py + k * ty;
    c.x2 = qx - k * ux1;
    c.y2 = qy - k * uy1;
    c.x = qx;
    c.y = qy;
    out.push_back(c);
    px = qx;
    py = qy;
    tx = ux1;
    ty = uy1;
  }
  return out;
}

void unitRoots(double a, double b, double c, std::vector<double>& out) {
  out.clear();
  const auto add = [&](double t) {
    if (t > 0 && t < 1) out.push_back(t);
  };
  if (std::fabs(a) < 1e-12) {
    if (std::fabs(b) > 1e-12) add(-c / b);
    return;
  }
  const double disc = b * b - 4 * a * c;
  if (disc < 0) return;
  const double sq = std::sqrt(disc);
  add((-b + sq) / (2 * a));
  add((-b - sq) / (2 * a));
}

double cubicAt(double p0, double p1, double p2, double p3, double t) {
  const double mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

double quadAt(double p0, double p1, double p2, double t) {
  const double mt = 1 - t;
  return mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
}

// Guides -------------------------------------------------------------------------------------

class Builder {
 public:
  void move(double x, double y) {
    if (open_) allClosed_ = false;
    x_ = startX_ = x;
    y_ = startY_ = y;
    drawing_ = false;
    open_ = false;
  }
  void to(double x, double y, const double* a0 = nullptr, const double* a1 = nullptr) {
    const double dx = x - x_;
    const double dy = y - y_;
    const double length = std::hypot(dx, dy);
    if (length > 1e-9) {
      if (!drawing_) lines_++;
      drawing_ = true;
      open_ = true;
      const double straight = artz::math::atan2(dy, dx);
      const double from = a0 != nullptr ? *a0 : straight;
      double toA = a1 != nullptr ? *a1 : straight;
      while (toA - from > kPi) toA -= 2 * kPi;
      while (toA - from < -kPi) toA += 2 * kPi;
      pieces_.push_back({x_, y_, x, y, length, total_, from, toA});
      total_ += length;
    }
    x_ = x;
    y_ = y;
  }
  void close() {
    to(startX_, startY_);
    open_ = false;
    drawing_ = false;
  }
  void curve(int n, const std::function<void(double, double*, double*)>& point,
             const std::function<void(double, double*, double*)>& slope) {
    const auto angle = [&](double t, double* out) {
      // At a control point on the end itself the derivative is 0: look a little further in.
      for (const double at : {t, t < 0.5 ? t + 1e-4 : t - 1e-4}) {
        double dx = 0;
        double dy = 0;
        slope(at, &dx, &dy);
        if (std::hypot(dx, dy) > 1e-9) {
          *out = artz::math::atan2(dy, dx);
          return true;
        }
      }
      return false;
    };
    double a0 = 0;
    bool has0 = angle(0, &a0);
    for (int i = 1; i <= n; i++) {
      const double t = static_cast<double>(i) / n;
      double x = 0;
      double y = 0;
      point(t, &x, &y);
      double a1 = 0;
      const bool has1 = angle(t, &a1);
      to(x, y, has0 ? &a0 : nullptr, has1 ? &a1 : nullptr);
      a0 = a1;
      has0 = has1;
    }
  }
  bool done(GuideLine* out) {
    if (pieces_.empty()) return false;
    out->pieces = pieces_;
    out->length = total_;
    out->closed = lines_ == 1 && allClosed_ && !open_;
    return true;
  }

 private:
  std::vector<GuidePiece> pieces_;
  double total_ = 0;
  double x_ = 0, y_ = 0, startX_ = 0, startY_ = 0;
  int lines_ = 0;
  bool open_ = false;
  bool allClosed_ = true;
  bool drawing_ = false;
};

int piecesFor(double bend) {
  return static_cast<int>(
      std::min<double>(kMaxPieces, std::max(1.0, std::ceil(std::sqrt(bend / kTolerance)))));
}

bool pathLine(const std::string& d, const Value& viewBox, double width, double height,
              GuideLine* line) {
  const std::vector<PathCommand> cmds = parsePathData(d);
  double b[4];
  if (!viewBoxOf(viewBox, b) && !pathBounds(cmds, b)) return false;
  // The same map the renderer uses (02 § 2.6.7): stretched; an axis without extent is centered.
  const double sx = b[2] > 0 ? width / b[2] : 1;
  const double sy = b[3] > 0 ? height / b[3] : 1;
  const double tx = b[2] > 0 ? -b[0] * sx : width / 2 - b[0];
  const double ty = b[3] > 0 ? -b[1] * sy : height / 2 - b[1];
  const auto X = [&](double x) { return x * sx + tx; };
  const auto Y = [&](double y) { return y * sy + ty; };
  Builder out;
  double cx = 0, cy = 0, mx = 0, my = 0;
  for (const PathCommand& c : cmds) {
    if (c.op == 'Z') {
      out.close();
      cx = mx;
      cy = my;
      continue;
    }
    const double x = X(c.x);
    const double y = Y(c.y);
    if (c.op == 'M') {
      out.move(x, y);
      mx = x;
      my = y;
    } else if (c.op == 'L') {
      out.to(x, y);
    } else if (c.op == 'Q') {
      const double x0 = cx, y0 = cy, x1 = X(c.x1), y1 = Y(c.y1);
      const double bend = std::hypot(x0 - 2 * x1 + x, y0 - 2 * y1 + y) / 4;
      out.curve(
          piecesFor(bend),
          [&](double t, double* px, double* py) {
            const double u = 1 - t;
            *px = u * u * x0 + 2 * u * t * x1 + t * t * x;
            *py = u * u * y0 + 2 * u * t * y1 + t * t * y;
          },
          [&](double t, double* px, double* py) {
            *px = (1 - t) * (x1 - x0) + t * (x - x1);
            *py = (1 - t) * (y1 - y0) + t * (y - y1);
          });
    } else {
      const double x0 = cx, y0 = cy, x1 = X(c.x1), y1 = Y(c.y1), x2 = X(c.x2), y2 = Y(c.y2);
      const double bend = 0.75 * std::max(std::hypot(x0 - 2 * x1 + x2, y0 - 2 * y1 + y2),
                                           std::hypot(x1 - 2 * x2 + x, y1 - 2 * y2 + y));
      const auto at = [](double p0, double p1, double p2, double p3, double t) {
        const double u = 1 - t;
        return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
      };
      const auto slope = [](double p0, double p1, double p2, double p3, double t) {
        const double u = 1 - t;
        return u * u * (p1 - p0) + 2 * u * t * (p2 - p1) + t * t * (p3 - p2);
      };
      out.curve(
          piecesFor(bend),
          [&](double t, double* px, double* py) {
            *px = at(x0, x1, x2, x, t);
            *py = at(y0, y1, y2, y, t);
          },
          [&](double t, double* px, double* py) {
            *px = slope(x0, x1, x2, x, t);
            *py = slope(y0, y1, y2, y, t);
          });
    }
    cx = x;
    cy = y;
  }
  return out.done(line);
}

void ellipseLine(Builder& out, double cx, double cy, double rx, double ry, double from,
                 double to) {
  const double sweep = to - from;
  const auto point = [&](double t, double* px, double* py) {
    double c = 0;
    double s = 0;
    cosSinDeg(from + sweep * t, &c, &s);
    *px = cx + rx * s;
    *py = cy - ry * c;
  };
  const double dir = sweep > 0 ? 1 : sweep < 0 ? -1 : 0;
  const auto slope = [&](double t, double* px, double* py) {
    double c = 0;
    double s = 0;
    cosSinDeg(from + sweep * t, &c, &s);
    *px = dir * rx * c;
    *py = dir * ry * s;
  };
  const double rad = (std::fabs(sweep) * kPi) / 180;
  const double r = std::max(rx, ry);
  const double n = std::min<double>(
      kMaxPieces * 4,
      std::max(8.0, std::ceil(rad / (2 * artz::math::acos(std::max(
                                              0.0, 1 - kTolerance / std::max(r, 1.0)))))));
  out.curve(static_cast<int>(n), point, slope);
}

void cornersOf(const Value& value, double w, double h, double out[4]) {
  const double max = std::min(w, h) / 2;
  const auto one = [&](const Value& v) {
    return v.isNumber() && std::isfinite(v.asNumber()) ? std::min(max, std::max(0.0, v.asNumber()))
                                                       : 0.0;
  };
  if (value.isList()) {
    for (uint32_t i = 0; i < 4; i++) out[i] = i < value.size() ? one(value.item(i)) : 0;
  } else {
    out[0] = out[1] = out[2] = out[3] = one(value);
  }
}

}  // namespace

std::vector<PathCommand> parsePathData(const std::string& dIn) {
  std::vector<PathCommand> out;
  const std::string text = dIn.size() > kMaxPathDataLength ? dIn.substr(0, kMaxPathDataLength) : dIn;
  Reader r(text);
  double cx = 0, cy = 0, sx = 0, sy = 0;
  bool hasLastC = false, hasLastQ = false;
  double lastC[2] = {0, 0};
  double lastQ[2] = {0, 0};
  bool open = false;
  char cmd = '\0';
  bool failed = false;
  const auto push = [&](const PathCommand& c) {
    if (out.size() >= kMaxPathCommands) {
      failed = true;
      return false;
    }
    out.push_back(c);
    return true;
  };
  const auto ensureOpen = [&]() {
    if (open) return true;
    open = true;
    PathCommand m;
    m.op = 'M';
    m.x = sx;
    m.y = sy;
    return push(m);
  };
  r.skipWsp();
  while (!r.atEnd() && !failed) {
    const char ch = r.at(r.pos);
    const char upper = static_cast<char>(std::toupper(static_cast<unsigned char>(ch)));
    bool isExplicit = false;
    if (argCount(upper) >= 0 && !(isDigit(ch) || ch == '+' || ch == '-' || ch == '.')) {
      cmd = ch;
      isExplicit = true;
      r.pos++;
      r.skipWsp();
    } else if (cmd == '\0' || !r.numberAhead()) {
      break;
    } else if (cmd == 'Z' || cmd == 'z') {
      break;
    }
    if (out.empty() && cmd != 'M' && cmd != 'm') break;
    const char U = static_cast<char>(std::toupper(static_cast<unsigned char>(cmd)));
    const bool rel = cmd != U;
    if (U == 'Z') {
      if (open) {
        PathCommand z;
        z.op = 'Z';
        if (!push(z)) break;
      }
      open = false;
      cx = sx;
      cy = sy;
      hasLastC = hasLastQ = false;
      r.skipWsp();
      continue;
    }
    const int n = argCount(U);
    double args[7] = {0, 0, 0, 0, 0, 0, 0};
    const size_t segStart = r.pos;
    for (int i = 0; i < n; i++) {
      if (i > 0) r.skipCommaWsp();
      const bool ok = U == 'A' && (i == 3 || i == 4) ? r.flag(&args[i]) : r.number(&args[i]);
      if (!ok) {
        if (i == 0 && !isExplicit) r.pos = segStart;
        failed = true;
        break;
      }
    }
    if (failed) break;
    r.skipCommaWsp();
    const double ox = rel ? cx : 0;
    const double oy = rel ? cy : 0;
    if (U == 'M') {
      cx = ox + args[0];
      cy = oy + args[1];
      sx = cx;
      sy = cy;
      open = true;
      PathCommand m;
      m.op = 'M';
      m.x = cx;
      m.y = cy;
      if (!push(m)) break;
      cmd = rel ? 'l' : 'L';
      hasLastC = hasLastQ = false;
    } else if (U == 'L' || U == 'H' || U == 'V') {
      if (!ensureOpen()) break;
      if (U == 'L') {
        cx = ox + args[0];
        cy = oy + args[1];
      } else if (U == 'H') {
        cx = ox + args[0];
      } else {
        cy = oy + args[0];
      }
      PathCommand l;
      l.op = 'L';
      l.x = cx;
      l.y = cy;
      push(l);
      hasLastC = hasLastQ = false;
    } else if (U == 'C' || U == 'S') {
      if (!ensureOpen()) break;
      double x1, y1;
      int k = 0;
      if (U == 'C') {
        x1 = ox + args[0];
        y1 = oy + args[1];
        k = 2;
      } else if (hasLastC) {
        x1 = 2 * cx - lastC[0];
        y1 = 2 * cy - lastC[1];
      } else {
        x1 = cx;
        y1 = cy;
      }
      PathCommand c;
      c.op = 'C';
      c.x1 = x1;
      c.y1 = y1;
      c.x2 = ox + args[k];
      c.y2 = oy + args[k + 1];
      c.x = ox + args[k + 2];
      c.y = oy + args[k + 3];
      push(c);
      cx = c.x;
      cy = c.y;
      hasLastC = true;
      lastC[0] = c.x2;
      lastC[1] = c.y2;
      hasLastQ = false;
    } else if (U == 'Q' || U == 'T') {
      if (!ensureOpen()) break;
      double x1, y1;
      int k = 0;
      if (U == 'Q') {
        x1 = ox + args[0];
        y1 = oy + args[1];
        k = 2;
      } else if (hasLastQ) {
        x1 = 2 * cx - lastQ[0];
        y1 = 2 * cy - lastQ[1];
      } else {
        x1 = cx;
        y1 = cy;
      }
      PathCommand q;
      q.op = 'Q';
      q.x1 = x1;
      q.y1 = y1;
      q.x = ox + args[k];
      q.y = oy + args[k + 1];
      push(q);
      cx = q.x;
      cy = q.y;
      hasLastQ = true;
      lastQ[0] = x1;
      lastQ[1] = y1;
      hasLastC = false;
    } else if (U == 'A') {
      if (!ensureOpen()) break;
      const double x = ox + args[5];
      const double y = oy + args[6];
      for (const PathCommand& c :
           arcToCubics(cx, cy, args[0], args[1], args[2], args[3] == 1, args[4] == 1, x, y)) {
        if (!push(c)) break;
      }
      cx = x;
      cy = y;
      hasLastC = hasLastQ = false;
    }
  }
  return out;
}

bool pathBounds(const std::vector<PathCommand>& commands, double out[4]) {
  double minX = kInfinity, minY = kInfinity, maxX = -kInfinity, maxY = -kInfinity;
  const auto add = [&](double x, double y) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  double cx = 0, cy = 0, sx = 0, sy = 0;
  std::vector<double> roots;
  for (const PathCommand& c : commands) {
    switch (c.op) {
      case 'M':
        cx = sx = c.x;
        cy = sy = c.y;
        add(cx, cy);
        break;
      case 'L':
        add(c.x, c.y);
        cx = c.x;
        cy = c.y;
        break;
      case 'C': {
        add(c.x, c.y);
        unitRoots(3 * (-cx + 3 * c.x1 - 3 * c.x2 + c.x), 6 * (cx - 2 * c.x1 + c.x2),
                  3 * (c.x1 - cx), roots);
        for (const double t : roots) add(cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t));
        unitRoots(3 * (-cy + 3 * c.y1 - 3 * c.y2 + c.y), 6 * (cy - 2 * c.y1 + c.y2),
                  3 * (c.y1 - cy), roots);
        for (const double t : roots) add(cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t));
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Q': {
        add(c.x, c.y);
        unitRoots(0, 2 * (cx - 2 * c.x1 + c.x), 2 * (c.x1 - cx), roots);
        for (const double t : roots) add(quadAt(cx, c.x1, c.x, t), quadAt(cy, c.y1, c.y, t));
        unitRoots(0, 2 * (cy - 2 * c.y1 + c.y), 2 * (c.y1 - cy), roots);
        for (const double t : roots) add(quadAt(cx, c.x1, c.x, t), quadAt(cy, c.y1, c.y, t));
        cx = c.x;
        cy = c.y;
        break;
      }
      default:
        cx = sx;
        cy = sy;
        break;
    }
  }
  if (minX == kInfinity) return false;
  out[0] = minX;
  out[1] = minY;
  out[2] = maxX - minX;
  out[3] = maxY - minY;
  return true;
}

bool viewBoxOf(const Value& value, double out[4]) {
  if (!value.isList() || value.size() != 4) return false;
  for (uint32_t i = 0; i < 4; i++) {
    if (!value.item(i).isNumber() || !std::isfinite(value.item(i).asNumber())) return false;
    out[i] = value.item(i).asNumber();
  }
  return out[2] > 0 && out[3] > 0;
}

void pathNaturalSize(const Value& d, const Value& viewBox, double* w, double* h) {
  double vb[4];
  if (viewBoxOf(viewBox, vb)) {
    *w = vb[2];
    *h = vb[3];
    return;
  }
  *w = *h = 0;
  if (!d.isString() || d.asText().empty()) return;
  double b[4];
  if (pathBounds(parsePathData(utf8(d)), b)) {
    *w = b[2];
    *h = b[3];
  }
}

bool isGuideType(const std::string& type) {
  return type == "path" || type == "arc" || type == "ellipse" || type == "rect";
}

bool guideLine(const std::string& type, double width, double height,
               const std::function<Value(const char*)>& prop, GuideLine* line) {
  const auto n = [&](const char* name, double fallback) {
    const Value v = prop(name);
    return v.isNumber() && std::isfinite(v.asNumber()) ? v.asNumber() : fallback;
  };
  if (type == "path") {
    const Value d = prop("d");
    return d.isString() && pathLine(utf8(d), prop("viewBox"), width, height, line);
  }
  Builder out;
  if (type == "ellipse") {
    if (!(width > 0 && height > 0)) return false;
    out.move(width / 2, 0);
    ellipseLine(out, width / 2, height / 2, width / 2, height / 2, 0, 360);
    out.close();
    return out.done(line);
  }
  if (type == "arc") {
    const double outer = std::min(width, height) / 2;
    const double ring = std::min(std::max(0.0, n("thickness", 0)), outer);
    const double r = outer - ring / 2;
    if (!(r > 0)) return false;
    const double from = n("startAngle", 0);
    const double turn = std::min(360.0, std::max(-360.0, n("endAngle", 0) - from));
    if (turn == 0) return false;
    double c = 0;
    double s = 0;
    cosSinDeg(from, &c, &s);
    out.move(width / 2 + r * s, height / 2 - r * c);
    ellipseLine(out, width / 2, height / 2, r, r, from, from + turn);
    if (std::fabs(turn) == 360) out.close();
    return out.done(line);
  }
  if (type == "rect") {
    double k[4];
    cornersOf(prop("cornerRadius"), width, height, k);
    const double tl = k[0], tr = k[1], br = k[2], bl = k[3];
    const double w = width, h = height;
    out.move(tl, 0);
    out.to(w - tr, 0);
    if (tr > 0) ellipseLine(out, w - tr, tr, tr, tr, 0, 90);
    out.to(w, h - br);
    if (br > 0) ellipseLine(out, w - br, h - br, br, br, 90, 180);
    out.to(bl, h);
    if (bl > 0) ellipseLine(out, bl, h - bl, bl, bl, 180, 270);
    out.to(0, tl);
    if (tl > 0) ellipseLine(out, tl, tl, tl, tl, 270, 360);
    out.close();
    return out.done(line);
  }
  return false;
}

GuidePoint guidePoint(const GuideLine& line, double progress) {
  double p = progress;
  if (!std::isfinite(p)) p = 0;
  else if (!line.closed) p = std::min(1.0, std::max(0.0, p));
  else if (!(p >= 0 && p <= 1)) p = p - std::floor(p);
  const double s = p * line.length;
  const std::vector<GuidePiece>& pieces = line.pieces;
  size_t lo = 0;
  size_t hi = pieces.size() - 1;
  while (lo < hi) {
    const size_t mid = (lo + hi + 1) >> 1;
    if (pieces[mid].at <= s) lo = mid;
    else hi = mid - 1;
  }
  const GuidePiece& piece = pieces[lo];
  const double k = std::min(1.0, std::max(0.0, (s - piece.at) / piece.length));
  return {piece.x0 + (piece.x1 - piece.x0) * k, piece.y0 + (piece.y1 - piece.y0) * k,
          piece.a0 + (piece.a1 - piece.a0) * k};
}

}  // namespace artz::logic
