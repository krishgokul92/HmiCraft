#include "artz/color.h"

#include <cmath>

#include "artz/math.h"

namespace artz {
namespace {

int hexDigit(char16_t c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

/** Rounds to 0 to 255, half up. NaN is 0. */
int toByte(double v) {
  if (!(v > 0)) return 0;
  if (v >= 255) return 255;
  const double down = std::floor(v);
  return static_cast<int>(v - down >= 0.5 ? down + 1 : down);
}

// OKLab with the matrices of Björn Ottosson. The order of the operations is part of the result.

struct Lab {
  double L;
  double a;
  double b;
};

double toLinear(double byte) {
  const double c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : math::pow((c + 0.055) / 1.055, 2.4);
}

double fromLinear(double c) {
  const double v = c <= 0.0031308 ? 12.92 * c : 1.055 * math::pow(c, 1 / 2.4) - 0.055;
  return v * 255;
}

Lab toLab(const Rgba& c) {
  const double r = toLinear(c.r);
  const double g = toLinear(c.g);
  const double b = toLinear(c.b);
  const double l = math::cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const double m = math::cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const double s = math::cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
          1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
          0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s};
}

double cube(double v) { return v * v * v; }

Value fromLab(const Lab& lab, double alpha) {
  const double l = cube(lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b);
  const double m = cube(lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b);
  const double s = cube(lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b);
  return formatColor(
      {fromLinear(clamp01(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s)),
       fromLinear(clamp01(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s)),
       fromLinear(clamp01(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)), alpha});
}

}  // namespace

bool parseColor(Text text, Rgba* color) {
  const uint32_t length = text.length();
  if ((length != 4 && length != 7 && length != 9) || text[0] != '#') return false;
  int channels[4] = {0, 0, 0, 255};
  // With one digit per channel, "#F80" means "#FF8800".
  const uint32_t digits = length == 4 ? 1 : 2;
  for (uint32_t i = 0; i < (length - 1) / digits; i++) {
    const int high = hexDigit(text[1 + i * digits]);
    const int low = hexDigit(text[digits + i * digits]);
    if (high < 0 || low < 0) return false;
    channels[i] = high * 16 + low;
  }
  *color = {static_cast<double>(channels[0]), static_cast<double>(channels[1]),
            static_cast<double>(channels[2]), static_cast<double>(channels[3])};
  return true;
}

Value formatColor(const Rgba& color) {
  static constexpr char kHex[] = "0123456789ABCDEF";
  char text[9] = {'#'};
  const double channels[4] = {color.r, color.g, color.b, color.a};
  for (int i = 0; i < 4; i++) {
    const int byte = toByte(channels[i]);
    text[1 + i * 2] = kHex[byte >> 4];
    text[2 + i * 2] = kHex[byte & 15];
  }
  return Value::string(Text(text, 9));
}

Value mixColors(const Rgba& c1, const Rgba& c2, double t) {
  const double k = clamp01(t);
  if (k == 0) return formatColor(c1);
  if (k == 1) return formatColor(c2);
  const Lab p = toLab(c1);
  const Lab q = toLab(c2);
  const Lab lab = {p.L + (q.L - p.L) * k, p.a + (q.a - p.a) * k, p.b + (q.b - p.b) * k};
  return fromLab(lab, c1.a + (c2.a - c1.a) * k);
}

Value shiftLightness(const Rgba& color, double delta) {
  if (delta == 0) return formatColor(color);
  Lab lab = toLab(color);
  lab.L = clamp01(lab.L + delta);
  return fromLab(lab, color.a);
}

Value colorWithAlpha(const Rgba& color, double alpha) {
  return formatColor({color.r, color.g, color.b, clamp01(alpha) * 255});
}

}  // namespace artz
