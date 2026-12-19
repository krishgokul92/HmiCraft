/**
 * The built-in functions (06 § 6.5). The order in which a function looks at its arguments decides
 * which mistake it reports, so it is the same as in `packages/expr/src/builtins.ts`.
 */
#include <cmath>
#include <limits>

#include "expr_internal.h"
#include "artz/color.h"
#include "artz/datetime.h"
#include "artz/math.h"
#include "artz/number.h"
#include "artz/text_case.h"

namespace artz {
namespace {

constexpr double kInfinity = std::numeric_limits<double>::infinity();
constexpr double kMaxDigits = 20;
constexpr double kMaxPad = 10000;
constexpr double kMaxRange = 10000;
/** The range of JavaScript's dates. */
constexpr double kMaxEpochMs = 8.64e15;

// ------------------------------------------------------------------ reading arguments

bool wrongType(ExprCall& c, uint32_t i) { return c.fail(ExprErrorCode::kType, i); }

bool number(ExprCall& c, uint32_t i, double* x) {
  if (!c.args[i].isNumber()) return wrongType(c, i);
  *x = c.args[i].asNumber();
  return true;
}

bool isInteger(double x) { return std::isfinite(x) && x == std::floor(x); }

/** `notInteger` is the error for a fraction, NaN or an infinity. */
bool integer(ExprCall& c, uint32_t i, double min, double max, double* x,
             ExprErrorCode notInteger = ExprErrorCode::kArgument) {
  if (!number(c, i, x)) return false;
  if (!isInteger(*x)) return c.fail(notInteger, i);
  if (*x < min || *x > max) return c.fail(ExprErrorCode::kArgument, i);
  return true;
}

bool text(ExprCall& c, uint32_t i, Text* out) {
  if (!c.args[i].isString()) return wrongType(c, i);
  *out = c.args[i].asText();
  return true;
}

bool boolean(ExprCall& c, uint32_t i, bool* out) {
  if (!c.args[i].isBoolean()) return wrongType(c, i);
  *out = c.args[i].asBoolean();
  return true;
}

bool list(ExprCall& c, uint32_t i) { return c.args[i].isList() || wrongType(c, i); }

bool numberList(ExprCall& c, uint32_t i) {
  if (!list(c, i)) return false;
  for (uint32_t k = 0; k < c.args[i].size(); k++) {
    if (!c.args[i].item(k).isNumber()) return wrongType(c, i);
  }
  return true;
}

bool color(ExprCall& c, uint32_t i, Rgba* out) {
  Text t;
  if (!text(c, i, &t)) return false;
  return parseColor(t, out) || c.fail(ExprErrorCode::kArgument, i);
}

// ------------------------------------------------------------------ giving results

bool give(ExprCall& c, double x) {
  c.result = Value::number(x);
  return true;
}

bool giveBoolean(ExprCall& c, bool b) {
  c.result = Value::boolean(b);
  return true;
}

/** None, for a result that was too large, goes on to the evaluator. */
bool giveValue(ExprCall& c, Value value) {
  c.result = std::move(value);
  return true;
}

/** Element `i` of a list, or null when there is none. */
bool giveItem(ExprCall& c, const Value& from, double i) {
  if (i >= 0 && i < from.size()) return giveValue(c, from.item(static_cast<uint32_t>(i)));
  return giveValue(c, Value::null());
}

/** A position from 0 to `size` in something that long; a negative one counts from the end. */
uint32_t position(double i, uint32_t size) {
  if (i < 0) return i + size > 0 ? static_cast<uint32_t>(i + size) : 0;
  return i < size ? static_cast<uint32_t>(i) : size;
}

// ------------------------------------------------------------------ math

template <double (*F)(double)>
bool math1(ExprCall& c) {
  double x;
  return number(c, 0, &x) && give(c, F(x));
}

double absolute(double x) { return std::fabs(x); }
double sign(double x) { return x > 0 ? 1 : x < 0 ? -1 : x; }
double floorOf(double x) { return std::floor(x); }
double ceilOf(double x) { return std::ceil(x); }
double truncOf(double x) { return std::trunc(x); }
double squareRoot(double x) { return std::sqrt(x); }
double tangent(double degrees) {
  return math::sinDegrees(degrees) / math::cosDegrees(degrees) + 0.0;
}

double clamp(double x, double low, double high) { return math::min(math::max(x, low), high); }

bool round(ExprCall& c) {
  double x;
  double digits = 0;
  if (!number(c, 0, &x)) return false;
  if (c.count > 1 && !integer(c, 1, -kMaxDigits, kMaxDigits, &digits)) return false;
  return give(c, roundNumber(x, static_cast<int>(digits)));
}

template <double (*F)(double, double)>
bool mathAll(ExprCall& c) {
  double result;
  if (!number(c, 0, &result)) return false;
  for (uint32_t i = 1; i < c.count; i++) {
    double x;
    if (!number(c, i, &x)) return false;
    result = F(result, x);
  }
  return give(c, result);
}

bool clampCall(ExprCall& c) {
  double x, low, high;
  return number(c, 0, &x) && number(c, 1, &low) && number(c, 2, &high) &&
         give(c, clamp(x, low, high));
}

bool pow(ExprCall& c) {
  double x, y;
  return number(c, 0, &x) && number(c, 1, &y) && give(c, math::pow(x, y));
}

bool atan2(ExprCall& c) {
  constexpr double kPi = 3.14159265358979311600e+00;
  double y, x;
  return number(c, 0, &y) && number(c, 1, &x) && give(c, (math::atan2(y, x) * 180) / kPi);
}

bool lerp(ExprCall& c) {
  const Value& a = c.args[0];
  const Value& b = c.args[1];
  double t;
  if (!number(c, 2, &t)) return false;
  if (a.isNumber() && b.isNumber()) {
    return give(c, a.asNumber() + (b.asNumber() - a.asNumber()) * t);
  }
  if (a.isList() && b.isList()) {
    if (!numberList(c, 0) || !numberList(c, 1)) return false;
    if (a.size() != b.size()) return c.fail(ExprErrorCode::kArgument);
    ListBuilder out(a.size());
    for (uint32_t i = 0; i < a.size(); i++) {
      const double p = a.item(i).asNumber();
      const double q = b.item(i).asNumber();
      out.add(Value::number(p + (q - p) * t));
    }
    return giveValue(c, out.finish());
  }
  return wrongType(c, a.isNumber() || a.isList() ? 1 : 0);
}

bool mapRange(ExprCall& c) {
  double v, inMin, inMax, outMin, outMax;
  bool limited = false;
  if (!number(c, 0, &v) || !number(c, 1, &inMin) || !number(c, 2, &inMax) ||
      !number(c, 3, &outMin) || !number(c, 4, &outMax)) {
    return false;
  }
  if (c.count > 5 && !boolean(c, 5, &limited)) return false;
  if (inMin == inMax) return c.fail(ExprErrorCode::kArgument);
  const double out = outMin + (outMax - outMin) * ((v - inMin) / (inMax - inMin));
  if (!limited) return give(c, out);
  return give(c, outMin <= outMax ? clamp(out, outMin, outMax) : clamp(out, outMax, outMin));
}

bool smoothstep(ExprCall& c) {
  double e0, e1, x;
  if (!number(c, 0, &e0) || !number(c, 1, &e1) || !number(c, 2, &x)) return false;
  if (e0 == e1) return give(c, x < e0 ? 0 : 1);
  const double t = clamp((x - e0) / (e1 - e0), 0, 1);
  return give(c, t * t * (3 - 2 * t));
}

bool random(ExprCall& c) { return give(c, c.host.random(c.randomIndex++)); }

// ------------------------------------------------------------------ text

bool str(ExprCall& c) { return giveValue(c, toText(c.args[0])); }

bool fixed(ExprCall& c) {
  double x, digits;
  if (!number(c, 0, &x) || !integer(c, 1, 0, kMaxDigits, &digits)) return false;
  if (!std::isfinite(x)) return giveValue(c, toText(c.args[0]));
  FixedNumber parts;
  splitFixed(x, static_cast<int>(digits), &parts);
  TextBuilder out;
  if (parts.negative) out.append(u'-');
  out.append(Text(parts.whole, parts.wholeLength));
  if (digits > 0) {
    out.append(u'.');
    out.append(Text(parts.fraction, static_cast<uint32_t>(digits)));
  }
  return giveValue(c, out.finish());
}

bool formatNumber(ExprCall& c) {
  double x;
  double digits = 0;
  bool grouped = true;
  if (!number(c, 0, &x)) return false;
  if (c.count > 1 && !integer(c, 1, 0, kMaxDigits, &digits)) return false;
  if (c.count > 2 && !boolean(c, 2, &grouped)) return false;
  c.host.onDependency({"locale", ExprDependency::kComputed});
  if (!std::isfinite(x)) return giveValue(c, toText(c.args[0]));
  const LocaleData& locale = c.host.locale();
  FixedNumber parts;
  splitFixed(x, static_cast<int>(digits), &parts);
  const Text whole(parts.whole, parts.wholeLength);
  grouped = grouped && whole.length() >= locale.groupFrom && whole.length() > 3;
  TextBuilder out;
  if (parts.negative) out.append(u'-');
  if (grouped) {
    uint32_t end = whole.length() % 3 == 0 ? 3 : whole.length() % 3;
    out.append(whole.slice(0, end));
    for (; end < whole.length(); end += 3) {
      out.append(locale.group);
      out.append(whole.slice(end, end + 3));
    }
  } else {
    out.append(whole);
  }
  if (digits > 0) {
    out.append(locale.decimal);
    out.append(Text(parts.fraction, static_cast<uint32_t>(digits)));
  }
  return giveValue(c, out.finish());
}

bool pad(ExprCall& c) {
  double width;
  Text fill = "0";
  if (!integer(c, 1, 0, kMaxPad, &width)) return false;
  if (c.count > 2 && !text(c, 2, &fill)) return false;
  if (fill.empty()) return c.fail(ExprErrorCode::kArgument, 2);
  const Value value = toText(c.args[0]);
  if (value.isNone()) return giveValue(c, Value());
  const Text right = value.asText();
  if (right.length() >= width) return giveValue(c, value);
  uint32_t missing = static_cast<uint32_t>(width) - right.length();
  TextBuilder out;
  while (missing > 0) {
    const uint32_t piece = missing < fill.length() ? missing : fill.length();
    out.append(fill.slice(0, piece));
    missing -= piece;
  }
  out.append(right);
  return giveValue(c, out.finish());
}

bool format(ExprCall& c) {
  Text pattern;
  if (!text(c, 0, &pattern)) return false;
  TextBuilder out;
  uint32_t written = 0;
  for (uint32_t i = 0; i < pattern.length() && !out.failed(); i++) {
    if (pattern[i] != '{') continue;
    uint32_t end = i + 1;
    // Stops growing once no argument can have the number.
    uint32_t n = 0;
    for (; end < pattern.length() && pattern[end] >= '0' && pattern[end] <= '9'; end++) {
      if (n < c.count) n = n * 10 + (pattern[end] - u'0');
    }
    if (end == i + 1 || end >= pattern.length() || pattern[end] != '}') continue;
    if (n + 1 < c.count) {
      out.append(pattern.slice(written, i));
      appendValue(out, c.args[n + 1]);
      written = end + 1;
    }
    i = end;
  }
  out.append(pattern.slice(written, pattern.length()));
  return giveValue(c, out.finish());
}

bool upper(ExprCall& c) {
  Text t;
  return text(c, 0, &t) && giveValue(c, upperCase(c.args[0]));
}

bool lower(ExprCall& c) {
  Text t;
  return text(c, 0, &t) && giveValue(c, lowerCase(c.args[0]));
}

bool len(ExprCall& c) {
  const Value& v = c.args[0];
  if (v.isString()) return give(c, v.asText().length());
  return list(c, 0) && give(c, v.size());
}

bool substr(ExprCall& c) {
  Text t;
  double start;
  if (!text(c, 0, &t) || !integer(c, 1, -kInfinity, kInfinity, &start)) return false;
  if (start < 0) start = start + t.length() > 0 ? start + t.length() : 0;
  double end = t.length();
  if (c.count > 2) {
    double length;
    if (!integer(c, 2, -kInfinity, kInfinity, &length)) return false;
    end = start + (length > 0 ? length : 0);
  }
  const uint32_t from = position(start, t.length());
  const uint32_t to = position(end, t.length());
  return giveValue(c, Value::string(t.slice(from, to > from ? to : from)));
}

bool contains(ExprCall& c) {
  const Value& hay = c.args[0];
  const Value& needle = c.args[1];
  if (hay.isString()) {
    if (!needle.isString()) return wrongType(c, 1);
    return giveBoolean(c, hay.asText().find(needle.asText()) != Text::kNotFound);
  }
  if (!list(c, 0)) return false;
  if (needle.isComposite()) return wrongType(c, 1);
  for (uint32_t i = 0; i < hay.size(); i++) {
    if (hay.item(i).sameAs(needle)) return giveBoolean(c, true);
  }
  return giveBoolean(c, false);
}

bool join(ExprCall& c) {
  Text separator;
  if (!list(c, 0) || !text(c, 1, &separator)) return false;
  TextBuilder out;
  for (uint32_t i = 0; i < c.args[0].size() && !out.failed(); i++) {
    if (i > 0) out.append(separator);
    appendValue(out, c.args[0].item(i));
  }
  return giveValue(c, out.finish());
}

bool translate(ExprCall& c) {
  Text key;
  if (!text(c, 0, &key)) return false;
  Value args;
  if (c.count > 1) {
    if (!c.args[1].isObject()) return wrongType(c, 1);
    args = c.args[1];
  } else {
    args = ObjectBuilder().finish();
    if (args.isNone()) return giveValue(c, Value());
  }
  c.host.onDependency({"locale", ExprDependency::kComputed});
  Value result = c.host.translate(c.args[0], args);
  if (!result.isString()) return c.fail(ExprErrorCode::kInternal, ExprCall::kWholeSource);
  return giveValue(c, std::move(result));
}

bool formatTimeCall(ExprCall& c) {
  double ms;
  Text pattern;
  if (!number(c, 0, &ms) || !text(c, 1, &pattern)) return false;
  // Also true for NaN.
  if (!(std::fabs(ms) <= kMaxEpochMs)) return c.fail(ExprErrorCode::kArgument, 0);
  c.host.onDependency({"locale", ExprDependency::kComputed});
  const double offset = c.host.utcOffsetMinutes(ms);
  if (!(std::fabs(offset) <= 24 * 60)) {
    return c.fail(ExprErrorCode::kInternal, ExprCall::kWholeSource);
  }
  return giveValue(c, formatTime(ms + offset * 60000, pattern, c.host.locale()));
}

bool formatDurationCall(ExprCall& c) {
  double ms;
  Text pattern = "m:ss";
  if (!number(c, 0, &ms)) return false;
  if (c.count > 1 && !text(c, 1, &pattern)) return false;
  if (!std::isfinite(ms)) return c.fail(ExprErrorCode::kArgument, 0);
  return giveValue(c, formatDuration(ms, pattern));
}

// ------------------------------------------------------------------ color

bool rgba(ExprCall& c) {
  double r, g, b;
  double a = 1;
  if (c.count > 3 && !number(c, 3, &a)) return false;
  if (!number(c, 0, &r) || !number(c, 1, &g) || !number(c, 2, &b)) return false;
  return giveValue(c, formatColor({r, g, b, clamp(a, 0, 1) * 255}));
}

bool mix(ExprCall& c) {
  Rgba c1, c2;
  double t;
  return color(c, 0, &c1) && color(c, 1, &c2) && number(c, 2, &t) &&
         giveValue(c, mixColors(c1, c2, t));
}

bool withAlpha(ExprCall& c) {
  Rgba rgb;
  double a;
  return color(c, 0, &rgb) && number(c, 1, &a) && giveValue(c, colorWithAlpha(rgb, a));
}

template <int Direction>
bool lighten(ExprCall& c) {
  Rgba rgb;
  double amount;
  return color(c, 0, &rgb) && number(c, 1, &amount) &&
         giveValue(c, shiftLightness(rgb, Direction * amount));
}

// ------------------------------------------------------------------ lists and objects

bool count(ExprCall& c) { return list(c, 0) && give(c, c.args[0].size()); }

bool at(ExprCall& c) {
  double i;
  if (!list(c, 0)) return false;
  if (!integer(c, 1, -kInfinity, kInfinity, &i, ExprErrorCode::kIndex)) return false;
  return giveItem(c, c.args[0], i < 0 ? c.args[0].size() + i : i);
}

bool first(ExprCall& c) { return list(c, 0) && giveItem(c, c.args[0], 0); }

bool last(ExprCall& c) {
  return list(c, 0) && giveItem(c, c.args[0], static_cast<double>(c.args[0].size()) - 1);
}

bool slice(ExprCall& c) {
  double start;
  if (!list(c, 0)) return false;
  if (!integer(c, 1, -kInfinity, kInfinity, &start, ExprErrorCode::kIndex)) return false;
  const uint32_t size = c.args[0].size();
  double end = size;
  if (c.count > 2 && !integer(c, 2, -kInfinity, kInfinity, &end, ExprErrorCode::kIndex)) {
    return false;
  }
  const uint32_t from = position(start, size);
  const uint32_t to = position(end, size);
  if (from == 0 && to == size) return giveValue(c, c.args[0]);
  ListBuilder out(to > from ? to - from : 0);
  for (uint32_t i = from; i < to; i++) out.add(c.args[0].item(i));
  return giveValue(c, out.finish());
}

bool indexOf(ExprCall& c) {
  if (!list(c, 0)) return false;
  if (c.args[1].isComposite()) return wrongType(c, 1);
  for (uint32_t i = 0; i < c.args[0].size(); i++) {
    if (c.args[0].item(i).sameAs(c.args[1])) return give(c, i);
  }
  return give(c, -1);
}

double total(const Value& numbers) {
  double sum = 0;
  for (uint32_t i = 0; i < numbers.size(); i++) sum += numbers.item(i).asNumber();
  return sum;
}

bool sum(ExprCall& c) { return numberList(c, 0) && give(c, total(c.args[0])); }

bool avg(ExprCall& c) {
  if (!numberList(c, 0)) return false;
  if (c.args[0].size() == 0) return c.fail(ExprErrorCode::kArgument, 0);
  return give(c, total(c.args[0]) / c.args[0].size());
}

bool get(ExprCall& c) {
  const Value& container = c.args[0];
  const Value& key = c.args[1];
  const Value* found = nullptr;
  if (container.isObject()) {
    if (!key.isString()) return wrongType(c, 1);
    found = container.find(key);
  } else if (container.isList()) {
    if (!key.isNumber()) return wrongType(c, 1);
    const double i = key.asNumber();
    if (!isInteger(i)) return c.fail(ExprErrorCode::kIndex, 1);
    if (i >= 0 && i < container.size()) found = &container.item(static_cast<uint32_t>(i));
  } else if (!container.isNull()) {
    return wrongType(c, 0);
  }
  if (found != nullptr && !found->isNull()) return giveValue(c, *found);
  return giveValue(c, c.count > 2 ? c.args[2] : Value::null());
}

bool has(ExprCall& c) {
  const Value& container = c.args[0];
  const Value& key = c.args[1];
  if (container.isNull()) return giveBoolean(c, false);
  if (container.isObject()) {
    if (!key.isString()) return wrongType(c, 1);
    return giveBoolean(c, container.find(key) != nullptr);
  }
  if (!list(c, 0)) return false;
  if (!key.isNumber()) return wrongType(c, 1);
  const double i = key.asNumber();
  return giveBoolean(c, isInteger(i) && i >= 0 && i < container.size());
}

bool range(ExprCall& c) {
  double n;
  if (!integer(c, 0, 0, kMaxRange, &n)) return false;
  const uint32_t size = static_cast<uint32_t>(n);
  ListBuilder out(size);
  for (uint32_t i = 0; i < size; i++) out.add(Value::number(i));
  return giveValue(c, out.finish());
}

bool typeOf(ExprCall& c) { return giveValue(c, Value::string(typeName(c.args[0].type()))); }

constexpr uint16_t kAny = UINT16_MAX;

}  // namespace

// The order is that of `EXPR_FUNCTIONS` in `packages/deploy/src/expr-code.ts`: it is part of the
// format.
const ExprFunction kExprFunctions[] = {
    {"abs", 1, 1, math1<absolute>},
    {"sign", 1, 1, math1<sign>},
    {"floor", 1, 1, math1<floorOf>},
    {"ceil", 1, 1, math1<ceilOf>},
    {"trunc", 1, 1, math1<truncOf>},
    {"sqrt", 1, 1, math1<squareRoot>},
    {"exp", 1, 1, math1<math::exp>},
    {"log", 1, 1, math1<math::log>},
    {"round", 1, 2, round},
    {"min", 1, kAny, mathAll<math::min>},
    {"max", 1, kAny, mathAll<math::max>},
    {"clamp", 3, 3, clampCall},
    {"pow", 2, 2, pow},
    {"sin", 1, 1, math1<math::sinDegrees>},
    {"cos", 1, 1, math1<math::cosDegrees>},
    {"tan", 1, 1, math1<tangent>},
    {"atan2", 2, 2, atan2},
    {"lerp", 3, 3, lerp},
    {"mapRange", 5, 6, mapRange},
    {"smoothstep", 3, 3, smoothstep},
    {"random", 0, 0, random},
    {"str", 1, 1, str},
    {"fixed", 2, 2, fixed},
    {"formatNumber", 1, 3, formatNumber},
    {"pad", 2, 3, pad},
    {"format", 1, kAny, format},
    {"upper", 1, 1, upper},
    {"lower", 1, 1, lower},
    {"len", 1, 1, len},
    {"substr", 2, 3, substr},
    {"contains", 2, 2, contains},
    {"join", 2, 2, join},
    {"t", 1, 2, translate},
    {"formatTime", 2, 2, formatTimeCall},
    {"formatDuration", 1, 2, formatDurationCall},
    {"rgba", 3, 4, rgba},
    {"mix", 3, 3, mix},
    {"withAlpha", 2, 2, withAlpha},
    {"lighten", 2, 2, lighten<1>},
    {"darken", 2, 2, lighten<-1>},
    {"count", 1, 1, count},
    {"at", 2, 2, at},
    {"first", 1, 1, first},
    {"last", 1, 1, last},
    {"slice", 2, 3, slice},
    {"indexOf", 2, 2, indexOf},
    {"sum", 1, 1, sum},
    {"avg", 1, 1, avg},
    {"get", 2, 3, get},
    {"has", 2, 2, has},
    {"range", 1, 1, range},
    {"typeOf", 1, 1, typeOf},
};
const uint32_t kExprFunctionCount = sizeof kExprFunctions / sizeof *kExprFunctions;

}  // namespace artz
