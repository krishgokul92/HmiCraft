/**
 * Functions whose last digit differs between math libraries. These give the same result on every
 * platform, so the editor, Windows and the car calculate the same numbers. Use them instead of
 * the ones in <cmath>; `sqrt`, `floor`, `ceil`, `trunc`, `fabs` and `fmod` are exact everywhere.
 * Special cases (NaN, infinities, signed zeros) are those of JavaScript.
 */
#pragma once

namespace artz {
namespace math {

double sin(double radians);
double cos(double radians);
/** Sine and cosine of degrees; exact at multiples of 90°, and at 30°, 45° and 60° (06 § 6.5). */
double sinDegrees(double degrees);
double cosDegrees(double degrees);
double tan(double radians);
double atan(double x);
double acos(double x);
double atan2(double y, double x);
double exp(double x);
double log(double x);
/** Unlike C, `pow(1, NaN)` and `pow(±1, ±infinity)` are NaN. */
double pow(double x, double y);
double cbrt(double x);

/** Like `Math.min` and `Math.max`: NaN wins, and -0 is less than 0. */
double min(double a, double b);
double max(double a, double b);

}  // namespace math
}  // namespace artz
