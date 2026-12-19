/**
 * Motion over time: easing curves (`packages/runtime-core/src/easing.ts`), prop transitions
 * (`transitions.ts`) and how values blend (`interpolate.ts`, 02 § 2.2).
 */
#pragma once
#include <memory>
#include <string>

#include "artz/value.h"

namespace artz::logic {

struct SpringParams {
  double stiffness = 170;
  double damping = 26;
  double mass = 1;
};

/** An easing curve: a named one, a cubic Bézier, or a spring. */
struct Easing {
  enum Kind : uint8_t { kNamed, kCubic, kSpring } kind = kNamed;
  /** For kNamed: the name, e.g. "easeInOutCubic". */
  std::string name = "linear";
  double x1 = 0, y1 = 0, x2 = 1, y2 = 1;
  SpringParams spring;
  double springSeconds = 0;
  double operator()(double p) const;
};

constexpr const char* kDefaultEasing = "easeInOutCubic";

/** An easing value (a name, `{cubicBezier}`, `{spring}`); false for anything else. */
bool easingOf(const Value& value, Easing* out);
/** The spring of an easing value, or false. */
bool springParams(const Value& value, SpringParams* out);
double springDurationMs(const SpringParams& s);

/** How a transition runs (03 § 3.4). */
struct TransitionSpec {
  double durationMs = 0;
  double delayMs = 0;
  Easing easing;
};

/** `transitionSpec`: a transition object, with the default easing when it names none. */
TransitionSpec transitionSpec(const Value& t, const Value& defaultEasing = Value());

/** A running prop transition (05 § 5.2). */
struct PropTransition {
  Value from;
  Value to;
  double start = 0;
  double duration = 0;
  Easing easing;
  std::string kind;
  bool switchAtEnd = false;
  /** While delayed: the transition it replaced, which still shows. */
  std::shared_ptr<PropTransition> prev;
};

std::shared_ptr<PropTransition> createTransition(const std::string& prop, const std::string& kind,
                                                 const Value& displayed,
                                                 const std::shared_ptr<PropTransition>& running,
                                                 const Value& to, double t,
                                                 const TransitionSpec& spec);
Value transitionValue(PropTransition& tr, double t);
inline bool transitionDone(const PropTransition& tr, double t) {
  return t >= tr.start + tr.duration;
}

/** The value between `from` and `to` at `k` for an interpolation kind; none if they don't mix. */
Value interpolate(const std::string& kind, const Value& from, const Value& to, double k);
bool interpolates(const std::string& kind, const Value& from, const Value& to);

}  // namespace artz::logic
