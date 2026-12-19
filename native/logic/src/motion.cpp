#include "motion.h"

#include <cmath>
#include <unordered_map>

#include "artz/color.h"
#include "artz/math.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr double kPi = 3.141592653589793;
constexpr double C1 = 1.70158;
constexpr double C2 = C1 * 1.525;
constexpr double C3 = C1 + 1;
const double C4 = (2 * kPi) / 3;
const double C5 = (2 * kPi) / 4.5;

double powJs(double x, double y) { return artz::math::pow(x, y); }
double cosJs(double x) { return artz::math::cos(x); }
double sinJs(double x) { return artz::math::sin(x); }
double expJs(double x) { return artz::math::exp(x); }

double bounceOut(double x) {
  const double n1 = 7.5625;
  const double d1 = 2.75;
  if (x < 1 / d1) return n1 * x * x;
  if (x < 2 / d1) {
    const double y = x - 1.5 / d1;
    return n1 * y * y + 0.75;
  }
  if (x < 2.5 / d1) {
    const double y = x - 2.25 / d1;
    return n1 * y * y + 0.9375;
  }
  const double y = x - 2.625 / d1;
  return n1 * y * y + 0.984375;
}

using EasingFn = double (*)(double);

const std::unordered_map<std::string, EasingFn>& named() {
  static const std::unordered_map<std::string, EasingFn> table = {
      {"linear", [](double x) { return x; }},
      {"easeInSine", [](double x) { return 1 - cosJs((x * kPi) / 2); }},
      {"easeOutSine", [](double x) { return sinJs((x * kPi) / 2); }},
      {"easeInOutSine", [](double x) { return -(cosJs(kPi * x) - 1) / 2; }},
      {"easeInQuad", [](double x) { return x * x; }},
      {"easeOutQuad", [](double x) { return 1 - (1 - x) * (1 - x); }},
      {"easeInOutQuad",
       [](double x) { return x < 0.5 ? 2 * x * x : 1 - powJs(-2 * x + 2, 2) / 2; }},
      {"easeInCubic", [](double x) { return x * x * x; }},
      {"easeOutCubic", [](double x) { return 1 - powJs(1 - x, 3); }},
      {"easeInOutCubic",
       [](double x) { return x < 0.5 ? 4 * x * x * x : 1 - powJs(-2 * x + 2, 3) / 2; }},
      {"easeInQuart", [](double x) { return powJs(x, 4); }},
      {"easeOutQuart", [](double x) { return 1 - powJs(1 - x, 4); }},
      {"easeInOutQuart",
       [](double x) { return x < 0.5 ? 8 * powJs(x, 4) : 1 - powJs(-2 * x + 2, 4) / 2; }},
      {"easeInExpo", [](double x) { return x == 0 ? 0 : powJs(2, 10 * x - 10); }},
      {"easeOutExpo", [](double x) { return x == 1 ? 1 : 1 - powJs(2, -10 * x); }},
      {"easeInOutExpo",
       [](double x) {
         return x == 0   ? 0
                : x == 1 ? 1
                : x < 0.5 ? powJs(2, 20 * x - 10) / 2
                          : (2 - powJs(2, -20 * x + 10)) / 2;
       }},
      {"easeInBack", [](double x) { return C3 * x * x * x - C1 * x * x; }},
      {"easeOutBack",
       [](double x) { return 1 + C3 * powJs(x - 1, 3) + C1 * powJs(x - 1, 2); }},
      {"easeInOutBack",
       [](double x) {
         return x < 0.5 ? (powJs(2 * x, 2) * ((C2 + 1) * 2 * x - C2)) / 2
                        : (powJs(2 * x - 2, 2) * ((C2 + 1) * (x * 2 - 2) + C2) + 2) / 2;
       }},
      {"easeInElastic",
       [](double x) {
         return x == 0   ? 0
                : x == 1 ? 1
                         : -powJs(2, 10 * x - 10) * sinJs((x * 10 - 10.75) * C4);
       }},
      {"easeOutElastic",
       [](double x) {
         return x == 0   ? 0
                : x == 1 ? 1
                         : powJs(2, -10 * x) * sinJs((x * 10 - 0.75) * C4) + 1;
       }},
      {"easeInOutElastic",
       [](double x) {
         return x == 0    ? 0
                : x == 1  ? 1
                : x < 0.5 ? -(powJs(2, 20 * x - 10) * sinJs((20 * x - 11.125) * C5)) / 2
                          : (powJs(2, -20 * x + 10) * sinJs((20 * x - 11.125) * C5)) / 2 + 1;
       }},
      {"easeInBounce", [](double x) { return 1 - bounceOut(1 - x); }},
      {"easeOutBounce", [](double x) { return bounceOut(x); }},
      {"easeInOutBounce",
       [](double x) {
         return x < 0.5 ? (1 - bounceOut(1 - 2 * x)) / 2 : (1 + bounceOut(2 * x - 1)) / 2;
       }},
      {"stepStart", [](double x) { return x > 0 ? 1.0 : 0.0; }},
      {"stepEnd", [](double x) { return x >= 1 ? 1.0 : 0.0; }},
  };
  return table;
}

double cubicBezier(double x1, double y1, double x2, double y2, double p) {
  const double cx = 3 * x1;
  const double bx = 3 * (x2 - x1) - cx;
  const double ax = 1 - cx - bx;
  const double cy = 3 * y1;
  const double by = 3 * (y2 - y1) - cy;
  const double ay = 1 - cy - by;
  const auto sampleX = [&](double s) { return ((ax * s + bx) * s + cx) * s; };
  const auto sampleY = [&](double s) { return ((ay * s + by) * s + cy) * s; };
  const auto slopeX = [&](double s) { return (3 * ax * s + 2 * bx) * s + cx; };
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  double s = p;
  for (int i = 0; i < 8; i++) {
    const double err = sampleX(s) - p;
    if (std::fabs(err) < 1e-12) return sampleY(s);
    const double d = slopeX(s);
    if (std::fabs(d) < 1e-9) break;
    s -= err / d;
  }
  double lo = 0;
  double hi = 1;
  s = p;
  for (int i = 0; i < 60; i++) {
    const double x = sampleX(s);
    if (std::fabs(x - p) < 1e-12) break;
    if (x < p) lo = s;
    else hi = s;
    s = (lo + hi) / 2;
  }
  return sampleY(s);
}

double springRemaining(const SpringParams& s, double t) {
  const double w0 = std::sqrt(s.stiffness / s.mass);
  const double zeta = s.damping / (2 * std::sqrt(s.stiffness * s.mass));
  if (zeta < 1 - 1e-6) {
    // Under-damped: a decaying oscillation.
    const double wd = w0 * std::sqrt(1 - zeta * zeta);
    return expJs(-zeta * w0 * t) * (cosJs(wd * t) + ((zeta * w0) / wd) * sinJs(wd * t));
  }
  if (zeta <= 1 + 1e-6) return expJs(-w0 * t) * (1 + w0 * t);
  // Over-damped: two real roots; the slow one written without cancellation.
  const double root = std::sqrt(zeta * zeta - 1);
  const double slow = -w0 / (zeta + root);
  const double fast = -w0 * (zeta + root);
  return (fast * expJs(slow * t) - slow * expJs(fast * t)) / (fast - slow);
}

double num(const Value* v, double fallback) {
  return v != nullptr && v->isNumber() && std::isfinite(v->asNumber()) && v->asNumber() >= 0
             ? v->asNumber()
             : fallback;
}

bool isNum(const Value& v) { return v.isNumber() && std::isfinite(v.asNumber()); }
double lerp(double a, double b, double k) { return a + (b - a) * k; }

Value mixColor(const Value& a, const Value& b, double k) {
  if (!a.isString() || !b.isString()) return Value();
  Rgba ca;
  Rgba cb;
  if (!parseColor(a.asText(), &ca) || !parseColor(b.asText(), &cb)) return Value();
  return mixColors(ca, cb, k);
}

bool four(const Value& v, double out[4]) {
  if (isNum(v)) {
    out[0] = out[1] = out[2] = out[3] = v.asNumber();
    return true;
  }
  if (!v.isList() || v.size() != 4) return false;
  for (uint32_t i = 0; i < 4; i++) {
    if (!isNum(v.item(i))) return false;
    out[i] = v.item(i).asNumber();
  }
  return true;
}

Value perComponent(const Value& a, const Value& b, double k, bool corners) {
  if (corners) {
    if (isNum(a) && isNum(b)) return Value::number(lerp(a.asNumber(), b.asNumber(), k));
    double fa[4];
    double fb[4];
    if (!four(a, fa) || !four(b, fb)) return Value();
    ListBuilder out(4);
    for (int i = 0; i < 4; i++) out.add(Value::number(lerp(fa[i], fb[i], k)));
    return out.finish();
  }
  if (!a.isList() || !b.isList() || a.size() != b.size()) return Value();
  for (uint32_t i = 0; i < a.size(); i++) {
    if (!isNum(a.item(i)) || !isNum(b.item(i))) return Value();
  }
  ListBuilder out(a.size());
  for (uint32_t i = 0; i < a.size(); i++) {
    out.add(Value::number(lerp(a.item(i).asNumber(), b.item(i).asNumber(), k)));
  }
  return out.finish();
}

Value mixGradient(const Value& a, const Value& b, double k) {
  if (!a.isObject() || !b.isObject()) return Value();
  const Value* ta = field(a, "type");
  const Value* tb = field(b, "type");
  if ((ta == nullptr) != (tb == nullptr) || (ta != nullptr && !jsonEqual(*ta, *tb))) return Value();
  const Value* sa = field(a, "stops");
  const Value* sb = field(b, "stops");
  if (sa == nullptr || sb == nullptr || !sa->isList() || !sb->isList() || sa->size() != sb->size()) {
    return Value();
  }
  ListBuilder stops(sa->size());
  for (uint32_t i = 0; i < sa->size(); i++) {
    const Value& x = sa->item(i);
    const Value& y = sb->item(i);
    if (!x.isObject() || !y.isObject()) return Value();
    const Value* xc = field(x, "color");
    const Value* yc = field(y, "color");
    const Value color = xc != nullptr && yc != nullptr ? mixColor(*xc, *yc, k) : Value();
    const Value* xa = field(x, "at");
    const Value* ya = field(y, "at");
    if (color.isNone() || xa == nullptr || ya == nullptr || !isNum(*xa) || !isNum(*ya)) {
      return Value();
    }
    stops.add(withField(withField(y, "at", Value::number(lerp(xa->asNumber(), ya->asNumber(), k))),
                        "color", color));
  }
  Value out = withField(b, "stops", stops.finish());
  for (const char* key : {"angle", "radius", "startAngle"}) {
    const Value* va = field(a, key);
    const Value* vb = field(b, key);
    if (va != nullptr && vb != nullptr && isNum(*va) && isNum(*vb)) {
      out = withField(out, key, Value::number(lerp(va->asNumber(), vb->asNumber(), k)));
    }
  }
  const Value* ca = field(a, "center");
  const Value* cb = field(b, "center");
  const Value center =
      ca != nullptr && cb != nullptr ? perComponent(*ca, *cb, k, false) : Value();
  if (!center.isNone()) out = withField(out, "center", center);
  return out;
}

void settleKind(PropTransition& tr) {
  if (tr.kind != "switch" && !interpolates(tr.kind, tr.from, tr.to)) tr.kind = "switch";
}

}  // namespace

double Easing::operator()(double p) const {
  switch (kind) {
    case kCubic:
      return cubicBezier(x1, y1, x2, y2, p);
    case kSpring:
      return p <= 0 ? 0 : p >= 1 ? 1 : 1 - springRemaining(spring, p * springSeconds);
    case kNamed:
    default: {
      const auto it = named().find(name);
      return it == named().end() ? p : it->second(p);
    }
  }
}

bool springParams(const Value& value, SpringParams* out) {
  const Value* s = field(value, "spring");
  if (s == nullptr || !s->isObject()) return false;
  const auto pick = [&](const char* key, double fallback, bool positive) {
    const Value* v = field(*s, key);
    if (v == nullptr || !v->isNumber() || !std::isfinite(v->asNumber())) return fallback;
    const double x = v->asNumber();
    return (positive ? x > 0 : x >= 0) ? x : fallback;
  };
  out->stiffness = pick("stiffness", 170, true);
  out->damping = pick("damping", 26, false);
  out->mass = pick("mass", 1, true);
  return true;
}

double springDurationMs(const SpringParams& s) {
  static std::unordered_map<std::string, double> known;
  const std::string key =
      numberText(s.stiffness) + "," + numberText(s.damping) + "," + numberText(s.mass);
  const auto it = known.find(key);
  if (it != known.end()) return it->second;
  double ms = 10000;
  if (std::fabs(springRemaining(s, 10000 / 1000.0)) < 0.001) {
    double t = 10000;
    while (t > 0 && std::fabs(springRemaining(s, t / 1000)) < 0.001) t--;
    ms = std::max(1.0, t + 1);
  }
  if (known.size() >= 256) known.clear();
  known[key] = ms;
  return ms;
}

bool easingOf(const Value& value, Easing* out) {
  if (value.isString()) {
    const std::string name = utf8(value);
    if (named().count(name) == 0) return false;
    *out = Easing();
    out->name = name;
    return true;
  }
  if (value.isObject()) {
    const Value* cb = field(value, "cubicBezier");
    if (cb != nullptr && cb->isList() && cb->size() == 4) {
      bool ok = true;
      for (uint32_t i = 0; i < 4; i++) ok = ok && isNum(cb->item(i));
      if (ok) {
        *out = Easing();
        out->kind = Easing::kCubic;
        out->x1 = cb->item(0).asNumber();
        out->y1 = cb->item(1).asNumber();
        out->x2 = cb->item(2).asNumber();
        out->y2 = cb->item(3).asNumber();
        return true;
      }
    }
    SpringParams s;
    if (springParams(value, &s)) {
      *out = Easing();
      out->kind = Easing::kSpring;
      out->spring = s;
      out->springSeconds = springDurationMs(s) / 1000;
      return true;
    }
  }
  return false;
}

TransitionSpec transitionSpec(const Value& t, const Value& defaultEasing) {
  const Value def = defaultEasing.isNone() ? text(kDefaultEasing) : defaultEasing;
  const Value* easingField = t.isObject() ? field(t, "easing") : nullptr;
  TransitionSpec spec;
  Easing own;
  const bool hasOwn = easingField != nullptr && easingOf(*easingField, &own);
  if (hasOwn) {
    spec.easing = own;
  } else if (!easingOf(def, &spec.easing)) {
    spec.easing = Easing();
  }
  SpringParams s;
  const bool spring = springParams(hasOwn ? *easingField : def, &s);
  spec.durationMs = spring ? springDurationMs(s) : num(t.isObject() ? field(t, "durationMs") : nullptr, 0);
  spec.delayMs = num(t.isObject() ? field(t, "delayMs") : nullptr, 0);
  return spec;
}

std::shared_ptr<PropTransition> createTransition(const std::string& prop, const std::string& kind,
                                                 const Value& displayed,
                                                 const std::shared_ptr<PropTransition>& running,
                                                 const Value& to, double t,
                                                 const TransitionSpec& spec) {
  const double delay = std::max(0.0, spec.delayMs);
  auto tr = std::make_shared<PropTransition>();
  tr->from = displayed;
  tr->to = to;
  tr->start = t + delay;
  tr->duration = std::max(0.0, spec.durationMs);
  tr->easing = spec.easing;
  tr->kind = kind;
  tr->switchAtEnd = prop == "visible" && displayed.isBoolean() && displayed.asBoolean() &&
                    to.isBoolean() && !to.asBoolean();
  tr->prev = delay > 0 ? running : nullptr;
  if (!tr->prev) settleKind(*tr);
  return tr;
}

Value transitionValue(PropTransition& tr, double t) {
  if (t < tr.start) return !tr.prev ? tr.from : transitionValue(*tr.prev, t);
  if (tr.prev) {
    tr.from = transitionValue(*tr.prev, tr.start);
    tr.prev = nullptr;
    settleKind(tr);
  }
  if (tr.kind == "switch") {
    if (!tr.switchAtEnd) return tr.to;
    return t >= tr.start + tr.duration ? tr.to : tr.from;
  }
  if (tr.duration <= 0 || t >= tr.start + tr.duration) return tr.to;
  const double k = tr.easing((t - tr.start) / tr.duration);
  const Value v = interpolate(tr.kind, tr.from, tr.to, k);
  return v.isNone() ? tr.to : v;
}

Value interpolate(const std::string& kind, const Value& from, const Value& to, double k) {
  if (kind == "linear" || kind == "size") {
    return isNum(from) && isNum(to) ? Value::number(lerp(from.asNumber(), to.asNumber(), k))
                                    : Value();
  }
  if (kind == "linearRound") {
    if (!isNum(from) || !isNum(to)) return Value();
    const double x = lerp(from.asNumber(), to.asNumber(), k);
    const auto jsRound = [](double y) {
      const double f = std::floor(y);
      return y - f >= 0.5 ? f + 1 : f;
    };
    return Value::number(x < 0 ? -jsRound(-x) : jsRound(x));
  }
  if (kind == "oklab") return mixColor(from, to, k);
  if (kind == "paint") {
    if (from.isString() && to.isString()) return mixColor(from, to, k);
    return mixGradient(from, to, k);
  }
  if (kind == "perComponent") return perComponent(from, to, k, !from.isList() || !to.isList());
  return Value();
}

bool interpolates(const std::string& kind, const Value& from, const Value& to) {
  return kind != "switch" && !interpolate(kind, from, to, 0.5).isNone();
}

}  // namespace artz::logic
