#include "input.h"

#include <algorithm>
#include <cmath>
#include <limits>

#include "data.h"
#include "artz/logic/math3d.h"
#include "layout.h"
#include "motion.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr double kSwipeSpeed = 0.5;
constexpr double kSlopPx = 8;
constexpr double kInertiaTau = 325;
constexpr double kMinSpeed = 0.02;
constexpr double kVelocityWindow = 50;
constexpr double kSpringMs = 400;
constexpr double kSnapTau = 325;
constexpr double kSnapMinSpeed = 0.02;
constexpr double kWheelSnapIdleMs = 150;
const double kInfinity = std::numeric_limits<double>::infinity();

double expJs(double x) { return artz::math::exp(x); }
double logJs(double x) { return artz::math::log(x); }

double easeOutCubic(double p) {
  Easing e;
  e.name = "easeOutCubic";
  return e(p);
}

bool axisMatches(const std::string& axis, char dir) {
  return axis == "both" || (axis.size() == 1 && axis[0] == dir);
}

double numCfg(const Value& cfg, const char* key, double fallback) {
  const Value* v = field(cfg, key);
  return v != nullptr && v->isNumber() && std::isfinite(v->asNumber()) ? v->asNumber() : fallback;
}

/** Damped overscroll displacement (05 § 5.7.3): d′ = (1 − 1/(d·0.55/L + 1)) · L. */
double damp(double d, double length) {
  if (length <= 0) return 0;
  return (1 - 1 / ((d * 0.55) / length + 1)) * length;
}

double dampSlope(double d, double length) {
  if (length <= 0) return 0;
  const double w = (d * 0.55) / length + 1;
  return 0.55 / (w * w);
}

double inertiaReach(double tau) { return kInertiaTau * (1 - expJs(-tau / kInertiaTau)); }

double bounced(double raw, double max, double length) {
  if (raw < 0) return -damp(-raw, length);
  if (raw > max) return max + damp(raw - max, length);
  return raw;
}

double overscrolled(double raw, double max, double length, bool clamp) {
  if (raw < 0) return clamp ? 0 : -damp(-raw, length);
  if (raw > max) return clamp ? max : max + damp(raw - max, length);
  return raw;
}

bool toLocal(const NodeInst* n, double x, double y, double* lx, double* ly) {
  Matrix2D m;
  Matrix2D inv;
  if (!worldMatrix(n, &m) || !invert(m, &inv)) return false;
  apply(inv, x, y, lx, ly);
  return true;
}

/** A root-space movement in the local space of `n` (linear part of the inverse transform). */
void deltaIn(const NodeInst* n, double dx, double dy, double* ox, double* oy) {
  Matrix2D m = kIdentity;
  Matrix2D inv;
  if ((n != nullptr && !worldMatrix(n, &m)) || !invert(m, &inv)) {
    *ox = dx;
    *oy = dy;
    return;
  }
  *ox = inv[0] * dx + inv[2] * dy;
  *oy = inv[1] * dx + inv[3] * dy;
}

Value xy(double x, double y) {
  return ObjectMaker().set("x", Value::number(x)).set("y", Value::number(y)).finish();
}

Value scrollPayload(double sx, double sy) {
  return ObjectMaker().set("scrollX", Value::number(sx)).set("scrollY", Value::number(sy)).finish();
}

double sign(double v) { return v > 0 ? 1 : v < 0 ? -1 : v; }

// Snapping (P1, `snap.ts`) --------------------------------------------------------------------

bool snapPointsOf(const Value& snap, NodeInst* n, bool horizontal, double max, SnapPoints* out) {
  if (snap.isObject()) {
    const Value* interval = field(snap, "interval");
    if (interval == nullptr || !interval->isNumber() || !std::isfinite(interval->asNumber()) ||
        interval->asNumber() <= 0) {
      return false;
    }
    out->interval = true;
    out->step = interval->asNumber();
    out->max = std::max(0.0, max);
    return true;
  }
  if (!snap.isString() || utf8(snap) != "children") return false;
  const bool padded = isStack(n) || isGrid(n);
  double pad[4] = {0, 0, 0, 0};
  if (padded) insetsOf(propValue(n, "padding"), pad);
  std::vector<double> points;
  for (NodeInst* c : n->children) {
    const Value& ignore = propValue(c, "ignoreLayout");
    if (!c->hasBox || (ignore.isBoolean() && ignore.asBoolean())) continue;
    const double at = horizontal ? c->box[0] - pad[3] : c->box[1] - pad[0];
    points.push_back(std::min(std::max(0.0, max), std::max(0.0, at)));
  }
  if (points.empty()) return false;
  std::sort(points.begin(), points.end());
  out->interval = false;
  out->points.clear();
  for (size_t i = 0; i < points.size(); i++) {
    if (i == 0 || points[i] != points[i - 1]) out->points.push_back(points[i]);
  }
  return true;
}

double nearestSnap(const SnapPoints& s, double v) {
  if (s.interval) {
    const double lo = std::min(s.max, std::floor(v / s.step) * s.step);
    const double hi = std::min(s.max, lo + s.step);
    const double a = std::max(0.0, lo);
    return v - a <= hi - v ? a : hi;
  }
  double best = s.points[0];
  for (const double p : s.points) {
    if (std::fabs(p - v) < std::fabs(best - v)) best = p;
  }
  return best;
}

double nextSnap(const SnapPoints& s, double v, int dir) {
  if (s.interval) {
    if (dir > 0) {
      if (v >= s.max) return s.max;
      return std::min(s.max, std::ceil(v / s.step) * s.step);
    }
    if (v >= s.max && std::fmod(s.max, s.step) != 0) return s.max;
    return std::max(0.0, std::floor(v / s.step) * s.step);
  }
  const std::vector<double>& pts = s.points;
  if (dir > 0) {
    for (const double p : pts) {
      if (p >= v) return p;
    }
    return pts.back();
  }
  for (size_t i = pts.size(); i-- > 0;) {
    if (pts[i] <= v) return pts[i];
  }
  return pts[0];
}

double inertiaRest(double o, double v, double speed) {
  if (speed < kSnapMinSpeed || v == 0) return o;
  return o + v * kSnapTau * (1 - kSnapMinSpeed / speed);
}

void glideFor(double d, double* v, double* tEnd, bool* active) {
  *active = d != 0;
  if (d == 0) return;
  *v = d / kSnapTau + kSnapMinSpeed * sign(d);
  *tEnd = kSnapTau * logJs(std::fabs(*v) / kSnapMinSpeed);
}

}  // namespace

bool worldMatrix(const NodeInst* n, Matrix2D* out) {
  if (!n->hasMatrix) return false;
  Matrix2D m = {n->matrix[0], n->matrix[1], n->matrix[2], n->matrix[3], n->matrix[4], n->matrix[5]};
  for (const NodeInst* p = n->parent; p != nullptr; p = p->parent) {
    if (!p->hasMatrix) return false;
    const Matrix2D pm = {p->matrix[0], p->matrix[1], p->matrix[2],
                         p->matrix[3], p->matrix[4], p->matrix[5]};
    m = multiply(pm, m);
  }
  *out = m;
  return true;
}

void InputSystem::reset() {
  hasGesture_ = false;
  anims_.clear();
  hoverNode_ = nullptr;
}

InputSystem::Anim* InputSystem::animOf(NodeInst* n) {
  for (auto& e : anims_) {
    if (e.first == n) return &e.second;
  }
  return nullptr;
}

void InputSystem::setAnim(NodeInst* n, const Anim& a) {
  for (auto& e : anims_) {
    if (e.first == n) {
      e.second = a;
      return;
    }
  }
  anims_.emplace_back(n, a);
}

void InputSystem::eraseAnim(NodeInst* n) {
  anims_.erase(std::remove_if(anims_.begin(), anims_.end(),
                              [n](const std::pair<NodeInst*, Anim>& e) { return e.first == n; }),
               anims_.end());
}

// Hit testing (05 § 5.7.1) ---------------------------------------------------------------------

NodeInst* InputSystem::hit(double x, double y, bool* onBackdrop, HitLayer* backdrop) {
  *onBackdrop = false;
  for (const HitLayer& layer : host_.layers()) {
    NodeInst* n = layer.root == nullptr ? nullptr : hitIn(layer.root, kIdentity, x, y);
    if (n != nullptr) {
      if (n->renderType == "viewport3d") {
        NodeInst* m = host_.pickModel(n, x, y);
        return m != nullptr ? m : n;
      }
      return n;
    }
    if (layer.blocking) {
      *onBackdrop = true;
      *backdrop = layer;
      return nullptr;
    }
  }
  return nullptr;
}

NodeInst* InputSystem::hitTest(double x, double y) {
  bool onBackdrop = false;
  HitLayer layer;
  return hit(x, y, &onBackdrop, &layer);
}

NodeInst* InputSystem::hitIn(NodeInst* n, const Matrix2D& parentWorld, double x, double y) {
  if (!n->hasBox || !n->hasMatrix || !isVisibleProp(n)) return nullptr;
  const Matrix2D own = {n->matrix[0], n->matrix[1], n->matrix[2],
                        n->matrix[3], n->matrix[4], n->matrix[5]};
  const Matrix2D world = multiply(parentWorld, own);
  Matrix2D inverse;
  const bool inside = invert(world, &inverse) && boxContains(inverse, n->box[2], n->box[3], x, y);
  if (inside || !host_.clips(n)) {
    for (size_t i = n->children.size(); i-- > 0;) {
      NodeInst* h = hitIn(n->children[i], world, x, y);
      if (h != nullptr) return h;
    }
  }
  return inside && host_.hittable(n) ? n : nullptr;
}

// Phase 2 ----------------------------------------------------------------------------------------

void InputSystem::checkLongPress() {
  if (!hasGesture_) return;
  Gesture& g = gesture_;
  if (g.pressable == nullptr || !g.pressed || g.slopPassed || g.longFired) return;
  if (host_.now() < g.longDue) return;
  g.longFired = true;
  fireAt(g.pressable, "longPress", g.x, g.y);
}

void InputSystem::handle(const Value& ev) {
  const std::string type = stringField(ev, "type");
  const auto num = [&](const char* key, double fallback) {
    const Value* v = field(ev, key);
    return v != nullptr && v->isNumber() ? v->asNumber() : fallback;
  };
  const double x = num("x", 0);
  const double y = num("y", 0);
  if (type == "wheel") {
    wheel(x, y, num("dx", 0), num("dy", 0));
    return;
  }
  if (has(ev, "key")) return;
  if (type == "pointerLeave") {
    // P1: the mouse left the screen; a gesture still ends with its own up or cancel.
    if (!hasGesture_) setHover(nullptr);
    return;
  }
  const double id = num("pointerId", 1);
  const std::string pointerType = stringField(ev, "pointerType");
  // P1 hover (mouse and pen): updated before a down or a move, after an up, never mid-gesture.
  const bool hovers = pointerType == "mouse" || pointerType == "pen";
  if (hovers && !hasGesture_ && type != "pointerUp" && type != "pointerCancel") hoverAt(x, y);
  if (!hasGesture_) {
    if (type == "pointerDown") {
      const auto flag = [&](const char* key) {
        const Value* v = field(ev, key);
        return v != nullptr && v->isBoolean() && v->asBoolean();
      };
      const bool modifier = flag("shiftKey") || flag("ctrlKey") || flag("metaKey");
      down(id, x, y, num("t", 0), num("button", 0), modifier);
    }
    return;
  }
  Gesture& g = gesture_;
  // Only the first active pointer is used (05 § 5.7.2), except for a pinch on an orbit.
  if (id != g.pointerId) {
    secondPointer(g, type, id, x, y);
    return;
  }
  if (type == "pointerMove") {
    move(g, x, y, num("t", 0));
  } else if (type == "pointerUp") {
    move(g, x, y, num("t", 0));
    Gesture done = g;
    up(done, num("t", 0), false);
    if (hovers) hoverAt(x, y);
  } else if (type == "pointerCancel") {
    Gesture done = g;
    up(done, num("t", 0), true);
  }
}

void InputSystem::hoverAt(double x, double y) {
  NodeInst* h = hitTest(x, y);
  NodeInst* target = nullptr;
  if (h != nullptr && host_.enabled(h) && !host_.inputBlocked(h)) {
    for (NodeInst* n = h; n != nullptr && target == nullptr; n = n->parent) {
      double ms = 0;
      bool swipe = false;
      if (host_.enabled(n) && host_.pressable(n, &ms, &swipe)) target = n;
    }
  }
  setHover(target);
}

void InputSystem::setHover(NodeInst* target) {
  NodeInst* prev = hoverNode_;
  if (prev == target) return;
  hoverNode_ = target;
  if (prev != nullptr && !prev->destroyed) {
    host_.setFlag(prev, Flag::kHovered, false);
    host_.fire(prev, "hoverLeave", ObjectMaker().finish());
  }
  // hoverLeave's triggers may have changed the tree or the hover.
  if (target == nullptr || hoverNode_ != target || target->destroyed) return;
  host_.setFlag(target, Flag::kHovered, true);
  host_.fire(target, "hoverEnter", ObjectMaker().finish());
}

void InputSystem::dropDead() {
  if (hoverNode_ != nullptr && hoverNode_->destroyed) hoverNode_ = nullptr;
  if (hasGesture_) {
    Gesture& g = gesture_;
    if (g.pressable != nullptr && g.pressable->destroyed) {
      g.pressable = nullptr;
      g.pressed = false;
    }
    if (g.owner.kind != 0 &&
        (g.owner.node->destroyed || (g.owner.kind == 3 && g.owner.camera->destroyed))) {
      g.owner = Owner();
      g.hasPinch = false;
    }
    if (g.orbitVp != nullptr && g.orbitVp->destroyed) g.orbitVp = nullptr;
    g.candidates.erase(std::remove_if(g.candidates.begin(), g.candidates.end(),
                                      [](NodeInst* c) { return c->destroyed; }),
                       g.candidates.end());
  }
  anims_.erase(std::remove_if(anims_.begin(), anims_.end(),
                              [](const std::pair<NodeInst*, Anim>& e) { return e.first->destroyed; }),
               anims_.end());
}

void InputSystem::fireAt(NodeInst* n, const std::string& name, double x, double y) {
  // 3D models and viewports: viewport px and the 3D hit.
  const Value p3 = host_.pointer3d(n, x, y);
  if (!p3.isNone()) {
    host_.fire(n, name, p3);
    return;
  }
  double lx = 0;
  double ly = 0;
  if (!toLocal(n, x, y, &lx, &ly)) lx = ly = 0;
  host_.fire(n, name, xy(lx, ly));
}

void InputSystem::down(double pointerId, double x, double y, double t, double button,
                       bool modifier) {
  bool onBackdrop = false;
  HitLayer layer;
  NodeInst* h = hit(x, y, &onBackdrop, &layer);
  if (button != 0) {
    secondaryDown(pointerId, x, y, t, h);
    return;
  }
  Gesture g;
  g.pointerId = pointerId;
  g.x0 = g.x = x;
  g.y0 = g.y = y;
  g.samples.push_back({x, y, t});
  g.longDue = kInfinity;
  g.pan = modifier;
  g.inert = h == nullptr || !host_.enabled(h) || host_.inputBlocked(h);
  g.hasBackdrop = onBackdrop;
  g.backdrop = layer;
  gesture_ = g;
  hasGesture_ = true;
  Gesture& cur = gesture_;
  if (cur.inert || h == nullptr) return;
  for (NodeInst* n = h; n != nullptr; n = n->parent) {
    if (!host_.enabled(n)) continue;
    if (cur.pressable == nullptr) {
      double ms = 0;
      bool swipe = false;
      if (host_.pressable(n, &ms, &swipe)) {
        cur.pressable = n;
        cur.longDue = host_.now() + ms;
      }
    }
    // 02 § 2.14.3: a viewport whose camera orbits is a candidate of any direction.
    const bool orbits = cur.orbitVp == nullptr && host_.orbitCamera(n) != nullptr;
    if (orbits) cur.orbitVp = n;
    if (orbits || !host_.behavior(n, "draggable").isNone() || !host_.behavior(n, "scrollable").isNone()) {
      cur.candidates.push_back(n);
    }
  }
  if (cur.pressable != nullptr) {
    cur.pressed = true;
    host_.setFlag(cur.pressable, Flag::kPressed, true);
    fireAt(cur.pressable, "press", x, y);
  }
}

void InputSystem::move(Gesture& g, double x, double y, double t) {
  const bool moved = x != g.x || y != g.y;
  g.x = x;
  g.y = y;
  g.samples.push_back({x, y, t});
  if (g.samples.size() > 64) g.samples.erase(g.samples.begin(), g.samples.end() - 64);
  if (g.inert || !moved) return;
  const double dx = x - g.x0;
  const double dy = y - g.y0;
  if (g.owner.kind == 0 && !g.slopPassed && jsHypot(dx, dy) > kSlopPx) {
    g.slopPassed = true;
    const char dir = std::fabs(dx) >= std::fabs(dy) ? 'x' : 'y';
    const std::vector<NodeInst*> candidates = g.candidates;
    for (NodeInst* c : candidates) {
      if (claim(g, c, dir)) break;
    }
    return;
  }
  if (g.owner.kind == 0) return;
  if (g.owner.kind == 1) {
    applyDrag(g, g.owner);
    double lx = 0;
    double ly = 0;
    if (!toLocal(g.owner.node, x, y, &lx, &ly)) lx = ly = 0;
    host_.fire(g.owner.node, "drag",
               ObjectMaker()
                   .set("x", Value::number(lx))
                   .set("y", Value::number(ly))
                   .set("dx", Value::number(dx))
                   .set("dy", Value::number(dy))
                   .finish());
  } else if (g.owner.kind == 3) {
    if (g.hasPinch) applyPinch(g, g.owner, g.pinch);
    else applyOrbit(g, g.owner);
  } else {
    applyScroll(g, g.owner);
  }
}

void InputSystem::cancelPress(Gesture& g) {
  if (g.pressable != nullptr && g.pressed) {
    g.pressed = false;
    host_.setFlag(g.pressable, Flag::kPressed, false);
    fireAt(g.pressable, "cancel", g.x, g.y);
  }
}

bool InputSystem::claim(Gesture& g, NodeInst* c, char dir) {
  const Value drag = host_.behavior(c, "draggable");
  const Value scroll = drag.isNone() ? host_.behavior(c, "scrollable") : Value();
  const Value& cfg = !drag.isNone() ? drag : scroll;
  if (cfg.isNone()) {
    // An orbiting viewport takes any direction, anchored at the down point (1:1).
    NodeInst* camera = c == g.orbitVp ? host_.orbitCamera(c) : nullptr;
    if (camera == nullptr) return false;
    cancelPress(g);
    if (c->destroyed) return true;
    const bool pan = g.pan && host_.orbitConfig(camera).enablePan;
    g.owner = beginOrbit(c, camera, g.x0, g.y0, pan);
    applyOrbit(g, g.owner);
    return true;
  }
  const bool isDrag = !drag.isNone();
  const std::string axis = isString(field(cfg, "axis")) ? stringField(cfg, "axis") : isDrag ? "x" : "y";
  const bool moveMode = isDrag && stringField(cfg, "mode") == "move";
  // `axis: both` is only valid for move mode (02 § 2.8.2); value mode treats it as x.
  const std::string effAxis = isDrag && !moveMode && axis == "both" ? "x" : axis;
  if (!axisMatches(effAxis, dir)) return false;
  // The pressable is cancelled (05 § 5.7.2).
  cancelPress(g);
  const double dx = g.x - g.x0;
  const double dy = g.y - g.y0;
  if (isDrag) {
    Owner o;
    o.kind = 1;
    o.node = c;
    o.move = moveMode;
    o.axis = effAxis;
    o.min = numCfg(cfg, "min", 0);
    o.max = numCfg(cfg, "max", 1);
    o.step = numCfg(cfg, "step", 0);
    o.bounds = stringField(cfg, "bounds") != "none";
    o.startX = numProp(c, "x", 0);
    o.startY = numProp(c, "y", 0);
    g.owner = o;
    host_.setFlag(c, Flag::kDragging, true);
    double lx = 0;
    double ly = 0;
    if (!toLocal(c, g.x, g.y, &lx, &ly)) lx = ly = 0;
    host_.fire(c, "dragStart",
               ObjectMaker()
                   .set("x", Value::number(lx))
                   .set("y", Value::number(ly))
                   .set("dx", Value::number(dx))
                   .set("dy", Value::number(dy))
                   .finish());
    if (hasGesture_ && gesture_.owner.kind == 1 && gesture_.owner.node == c && !c->destroyed) {
      applyDrag(g, g.owner);
    }
    return true;
  }
  eraseAnim(c);
  Owner o;
  o.kind = 2;
  o.node = c;
  o.axis = effAxis;
  o.clampOverscroll = stringField(cfg, "overscroll") == "clamp";
  const Value* inertiaCfg = field(cfg, "inertia");
  o.inertia = !(inertiaCfg != nullptr && inertiaCfg->isBoolean() && !inertiaCfg->asBoolean());
  const Value* snap = field(cfg, "snap");
  o.snap = snap == nullptr ? Value::null() : *snap;
  o.startX = numProp(c, "scrollX", 0);
  o.startY = numProp(c, "scrollY", 0);
  g.owner = o;
  applyScroll(g, g.owner);
  return true;
}

void InputSystem::applyDrag(Gesture& g, Owner& o) {
  NodeInst* n = o.node;
  if (n->destroyed) return;
  if (!o.move) {
    double lx = 0;
    double ly = 0;
    if (!toLocal(n, g.x, g.y, &lx, &ly) || !n->hasBox) return;
    const double len = o.axis == "y" ? n->box[3] : n->box[2];
    const double pos = o.axis == "y" ? ly : lx;
    const double f = len > 0 ? std::min(1.0, std::max(0.0, pos / len)) : 0;
    double v = o.min + (o.max - o.min) * f;
    if (o.step > 0) {
      v = o.min + roundHalfAway((v - o.min) / o.step) * o.step;
      v = o.max >= o.min ? std::min(o.max, std::max(o.min, v)) : v;
    }
    const double prev = numProp(n, "value", std::numeric_limits<double>::quiet_NaN());
    if (prev == v) return;
    host_.setRuntime(n, "value", v);
    host_.queue(n, "valueChanged", ObjectMaker().set("value", Value::number(v)).finish());
    return;
  }
  // Move mode: offset x/y in the parent's space (02 § 2.8.2).
  double ldx = 0;
  double ldy = 0;
  deltaIn(n->parent, g.x - g.x0, g.y - g.y0, &ldx, &ldy);
  double x = o.startX + (o.axis == "y" ? 0 : ldx);
  double y = o.startY + (o.axis == "x" ? 0 : ldy);
  NodeInst* p = n->parent;
  if (o.bounds && p != nullptr && p->hasBox && n->hasBox) {
    const double maxX = p->box[2] - n->box[2];
    const double maxY = p->box[3] - n->box[3];
    x = std::min(std::max(0.0, maxX), std::max(std::min(0.0, maxX), x));
    y = std::min(std::max(0.0, maxY), std::max(std::min(0.0, maxY), y));
  }
  const double nan = std::numeric_limits<double>::quiet_NaN();
  if (o.axis != "y" && numProp(n, "x", nan) != x) host_.setRuntime(n, "x", x);
  if (o.axis != "x" && numProp(n, "y", nan) != y) host_.setRuntime(n, "y", y);
}

void InputSystem::applyScroll(Gesture& g, Owner& o) {
  NodeInst* n = o.node;
  if (n->destroyed) return;
  double ldx = 0;
  double ldy = 0;
  deltaIn(n, g.x - g.x0, g.y - g.y0, &ldx, &ldy);
  double maxX = 0;
  double maxY = 0;
  host_.scrollMax(n, &maxX, &maxY);
  const double w = n->hasBox ? n->box[2] : 0;
  const double h = n->hasBox ? n->box[3] : 0;
  const double sx =
      o.axis == "y" ? o.startX : overscrolled(o.startX - ldx, maxX, w, o.clampOverscroll);
  const double sy =
      o.axis == "x" ? o.startY : overscrolled(o.startY - ldy, maxY, h, o.clampOverscroll);
  setScroll(n, sx, sy);
}

void InputSystem::setScroll(NodeInst* n, double sx, double sy) {
  if (numProp(n, "scrollX", 0) == sx && numProp(n, "scrollY", 0) == sy) return;
  host_.setScroll(n, sx, sy);
}

void InputSystem::velocity(const Gesture& g, double tUp, double* vx, double* vy) {
  *vx = *vy = 0;
  const std::vector<Sample>& s = g.samples;
  if (s.empty()) return;
  const Sample& first = s.front();
  const Sample& last = s.back();
  const double t0 = std::min(tUp, last.t) - kVelocityWindow;
  if (first.t >= t0) {
    const double dt = last.t - first.t;
    if (dt > 0) {
      *vx = (last.x - first.x) / dt;
      *vy = (last.y - first.y) / dt;
    }
    return;
  }
  size_t i = s.size() - 1;
  while (i > 0 && s[i].t > t0) i--;
  const Sample& a = s[i];
  const Sample& b = i + 1 < s.size() ? s[i + 1] : a;
  const double k = b.t > a.t ? (t0 - a.t) / (b.t - a.t) : 0;
  const double x0 = a.x + (b.x - a.x) * k;
  const double y0 = a.y + (b.y - a.y) * k;
  const double dt = last.t - t0;
  *vx = (last.x - x0) / dt;
  *vy = (last.y - y0) / dt;
}

void InputSystem::up(Gesture& g, double t, bool cancelled) {
  hasGesture_ = false;
  if (g.hasBackdrop) {
    // 03 § 3.7 dismissOnBackdrop: a tap on a modal overlay's backdrop.
    if (!cancelled && jsHypot(g.x - g.x0, g.y - g.y0) <= kSlopPx && g.backdrop.onBackdropTap) {
      g.backdrop.onBackdropTap();
    }
    return;
  }
  if (g.inert) return;
  Owner& owner = g.owner;
  if (owner.kind != 0) {
    if (owner.node->destroyed) return;
    if (owner.kind == 3) {
      releaseOrbit(g, owner, t, cancelled);
      return;
    }
    if (owner.kind == 1) {
      NodeInst* n = owner.node;
      host_.setFlag(n, Flag::kDragging, false);
      // 05 § 5.2: a bound `value` returns to its binding after the drag.
      if (!owner.move && host_.isBound(n, "value")) host_.clearRuntime(n, "value");
      double lx = 0;
      double ly = 0;
      if (!toLocal(n, g.x, g.y, &lx, &ly)) lx = ly = 0;
      host_.fire(n, "dragEnd",
                 ObjectMaker()
                     .set("x", Value::number(lx))
                     .set("y", Value::number(ly))
                     .set("dx", Value::number(g.x - g.x0))
                     .set("dy", Value::number(g.y - g.y0))
                     .finish());
      return;
    }
    double vx = 0;
    double vy = 0;
    if (!cancelled) velocity(g, t, &vx, &vy);
    double lvx = 0;
    double lvy = 0;
    deltaIn(owner.node, -vx, -vy, &lvx, &lvy);
    releaseScroll(owner, lvx, lvy);
    return;
  }
  NodeInst* p = g.pressable;
  if (p == nullptr || !g.pressed || p->destroyed) return;
  g.pressed = false;
  host_.setFlag(p, Flag::kPressed, false);
  if (cancelled) {
    fireAt(p, "cancel", g.x, g.y);
    return;
  }
  fireAt(p, "release", g.x, g.y);
  if (g.longFired || p->destroyed) return;
  // P1 swipe (05 § 5.7.2): a fast unclaimed flick past the slop raises `swipe` instead of click.
  double ms = 0;
  bool swipe = false;
  if (g.slopPassed && host_.pressable(p, &ms, &swipe) && swipe) {
    double vx = 0;
    double vy = 0;
    velocity(g, t, &vx, &vy);
    const bool horizontal = std::fabs(g.x - g.x0) >= std::fabs(g.y - g.y0);
    const double v = horizontal ? vx : vy;
    if (std::fabs(v) > kSwipeSpeed) {
      const char* direction = horizontal ? (v < 0 ? "left" : "right") : v < 0 ? "up" : "down";
      host_.fire(p, "swipe",
                 ObjectMaker()
                     .set("direction", text(direction))
                     .set("velocity", Value::number(std::fabs(v)))
                     .finish());
      return;
    }
  }
  // A pickable model: `click` if the pointer is still over that model.
  if (p->is3d) {
    if (host_.modelUnder(p, g.x, g.y)) fireAt(p, "click", g.x, g.y);
    return;
  }
  double lx = 0;
  double ly = 0;
  if (toLocal(p, g.x, g.y, &lx, &ly) && p->hasBox && lx >= 0 && ly >= 0 && lx <= p->box[2] &&
      ly <= p->box[3]) {
    fireAt(p, "click", g.x, g.y);
  }
}

void InputSystem::releaseScroll(Owner& o, double vxIn, double vyIn) {
  NodeInst* n = o.node;
  double maxX = 0;
  double maxY = 0;
  host_.scrollMax(n, &maxX, &maxY);
  const double sx = numProp(n, "scrollX", 0);
  const double sy = numProp(n, "scrollY", 0);
  const double cx = std::min(maxX, std::max(0.0, sx));
  const double cy = std::min(maxY, std::max(0.0, sy));
  SnapPoints snapX;
  SnapPoints snapY;
  bool hasX = false;
  bool hasY = false;
  snapsOf(n, o.snap, o.axis, &snapX, &hasX, &snapY, &hasY);
  if (cx != sx || cy != sy) {
    // Past an edge: spring back (05 § 5.7.3), onto the nearest snap point when snapping.
    Anim a;
    a.kind = Anim::kSpring;
    a.t0 = host_.now();
    a.from[0] = sx;
    a.from[1] = sy;
    a.to[0] = hasX ? nearestSnap(snapX, cx) : cx;
    a.to[1] = hasY ? nearestSnap(snapY, cy) : cy;
    setAnim(n, a);
    return;
  }
  const double vx = o.axis == "y" ? 0 : vxIn;
  const double vy = o.axis == "x" ? 0 : vyIn;
  const double speed = jsHypot(vx, vy);
  if (hasX || hasY) {
    // P1: rest on the snap point nearest to where inertia would have stopped.
    const auto rest = [&](double o0, double vi, double max) {
      return std::min(max, std::max(0.0, o.inertia ? inertiaRest(o0, vi, speed) : o0));
    };
    const double from[2] = {sx, sy};
    const double to[2] = {hasX ? nearestSnap(snapX, rest(sx, vx, maxX)) : sx,
                          hasY ? nearestSnap(snapY, rest(sy, vy, maxY)) : sy};
    glideTo(n, from, to, 0);
    return;
  }
  if (o.inertia && speed >= kMinSpeed) {
    // In range, |v| = |v₀|·e^(−τ/325) falls below 0.02 px/ms at τ = 325·ln(|v₀|/0.02).
    double tEnd = kInertiaTau * logJs(speed / kMinSpeed);
    const bool bounce = !o.clampOverscroll;
    if (bounce) {
      const double oo[2] = {sx, sy};
      const double vv[2] = {vx, vy};
      const double mm[2] = {maxX, maxY};
      tEnd = bounceStop(oo, vv, mm, n, tEnd);
    }
    Anim a;
    a.kind = Anim::kInertia;
    a.t0 = host_.now();
    a.o[0] = sx;
    a.o[1] = sy;
    a.v[0] = vx;
    a.v[1] = vy;
    a.tEnd = tEnd;
    a.bounce = bounce;
    setAnim(n, a);
    return;
  }
  host_.queue(n, "scrollEnd", scrollPayload(sx, sy));
}

void InputSystem::wheel(double x, double y, double dx, double dy) {
  const char dir = std::fabs(dy) >= std::fabs(dx) ? 'y' : 'x';
  if (dx == 0 && dy == 0) return;
  NodeInst* start = hitTest(x, y);
  if (start != nullptr && host_.inputBlocked(start)) return;
  for (NodeInst* n = start; n != nullptr; n = n->parent) {
    // 02 § 2.14.3: the wheel over an orbiting viewport zooms (vertical wheel movement).
    NodeInst* camera = dy != 0 && host_.enabled(n) ? host_.orbitCamera(n) : nullptr;
    if (camera != nullptr) {
      eraseAnim(camera);
      host_.holdOrbit(camera, zoomBy(host_.cameraView(camera), wheelFactor(dy), host_.orbitConfig(camera)));
      // A drag of that camera goes on from the zoomed pose.
      if (hasGesture_ && gesture_.owner.kind == 3 && gesture_.owner.camera == camera) {
        if (gesture_.hasPinch) restartPinch(gesture_, gesture_.owner, gesture_.pinch);
        else reanchor(gesture_, gesture_.owner);
      }
      return;
    }
    const Value cfg = host_.behavior(n, "scrollable");
    if (cfg.isNone() || !host_.enabled(n)) continue;
    const std::string axis = isString(field(cfg, "axis")) ? stringField(cfg, "axis") : "y";
    if (!axisMatches(axis, dir)) continue;
    const bool pending = animOf(n) != nullptr;
    eraseAnim(n);
    double maxX = 0;
    double maxY = 0;
    host_.scrollMax(n, &maxX, &maxY);
    double ldx = 0;
    double ldy = 0;
    deltaIn(n, dx, dy, &ldx, &ldy);
    const double sx0 = numProp(n, "scrollX", 0);
    const double sy0 = numProp(n, "scrollY", 0);
    const double sx = axis == "y" ? sx0 : std::min(maxX, std::max(0.0, sx0 + ldx));
    const double sy = axis == "x" ? sy0 : std::min(maxY, std::max(0.0, sy0 + ldy));
    SnapPoints snapX;
    SnapPoints snapY;
    bool hasX = false;
    bool hasY = false;
    const Value* snap = field(cfg, "snap");
    snapsOf(n, snap == nullptr ? Value::null() : *snap, axis, &snapX, &hasX, &snapY, &hasY);
    if (hasX || hasY) {
      // P1: settle on the next snap point in the wheel's direction once the wheel rests.
      if (sx == sx0 && sy == sy0 && !pending) return;
      setScroll(n, sx, sy);
      Anim a;
      a.kind = Anim::kWheelIdle;
      a.due = host_.now() + kWheelSnapIdleMs;
      a.dir[0] = sign(ldx);
      a.dir[1] = sign(ldy);
      setAnim(n, a);
      return;
    }
    if (sx == sx0 && sy == sy0) return;
    setScroll(n, sx, sy);
    host_.queue(n, "scrollEnd", scrollPayload(sx, sy));
    return;
  }
}

double InputSystem::bounceStop(const double o[2], const double v[2], const double max[2],
                               NodeInst* n, double tEnd) {
  const double lengths[2] = {n->hasBox ? n->box[2] : 0, n->hasBox ? n->box[3] : 0};
  const double reach = inertiaReach(tEnd);
  bool out = false;
  for (int i = 0; i < 2; i++) {
    const double raw = o[i] + v[i] * reach;
    out = out || raw < 0 || raw > max[i];
  }
  if (!out) return tEnd;
  const auto speed = [&](double tau) {
    const double s = expJs(-tau / kInertiaTau);
    const double f = kInertiaTau * (1 - s);
    double sum = 0;
    for (int i = 0; i < 2; i++) {
      const double vi = v[i];
      if (vi == 0) continue;
      const double raw = o[i] + vi * f;
      const double m = max[i];
      const double L = lengths[i];
      const double g = raw < 0 ? dampSlope(-raw, L) : raw > m ? dampSlope(raw - m, L) : 1;
      const double u = g * vi * s;
      sum += u * u;
    }
    return std::sqrt(sum);
  };
  double lo = 0;
  double hi = tEnd;
  for (int k = 0; k < 200 && hi - lo > 1e-9; k++) {
    const double mid = (lo + hi) / 2;
    if (speed(mid) < kMinSpeed) hi = mid;
    else lo = mid;
  }
  return hi;
}

// Phase 7: scroll physics -------------------------------------------------------------------

void InputSystem::animate() {
  const std::vector<std::pair<NodeInst*, Anim>> list = anims_;
  for (const auto& e : list) {
    NodeInst* n = e.first;
    if (n->destroyed) {
      eraseAnim(n);
      continue;
    }
    Anim* a = animOf(n);
    if (a == nullptr) continue;
    Anim copy = *a;
    switch (copy.kind) {
      case Anim::kSpring:
        spring(n, copy);
        break;
      case Anim::kGlide:
        glide(n, copy);
        break;
      case Anim::kWheelIdle:
        wheelSettle(n, copy);
        break;
      case Anim::kInertia:
        inertia(n, copy);
        break;
      case Anim::kOrbit:
        orbitInertia(n, copy);
        break;
    }
  }
}

// Orbit (02 § 2.14.3) ---------------------------------------------------------------------------

void InputSystem::forEachHeld(const std::function<void(NodeInst*)>& fn) const {
  if (hasGesture_) {
    const Gesture& g = gesture_;
    fn(g.backdrop.root);
    fn(g.pressable);
    for (NodeInst* c : g.candidates) fn(c);
    fn(g.owner.node);
    fn(g.owner.camera);
    fn(g.orbitVp);
  }
  for (const auto& a : anims_) fn(a.first);
  fn(hoverNode_);
}

bool InputSystem::orbitBusy(NodeInst* camera) {
  return (hasGesture_ && gesture_.owner.kind == 3 && gesture_.owner.camera == camera) ||
         animOf(camera) != nullptr;
}

void InputSystem::secondaryDown(double pointerId, double x, double y, double t, NodeInst* hit) {
  // A secondary or middle button (P1): no press and no scrolling; the only candidate is the
  // nearest orbiting viewport whose camera has `enablePan`, which pans once the slop is passed.
  NodeInst* vp = nullptr;
  if (hit != nullptr && host_.enabled(hit) && !host_.inputBlocked(hit)) {
    for (NodeInst* n = hit; n != nullptr; n = n->parent) {
      NodeInst* camera = host_.enabled(n) ? host_.orbitCamera(n) : nullptr;
      if (camera == nullptr) continue;
      if (host_.orbitConfig(camera).enablePan) vp = n;
      break;
    }
  }
  Gesture g;
  g.pointerId = pointerId;
  g.x0 = g.x = x;
  g.y0 = g.y = y;
  g.samples.push_back({x, y, t});
  g.inert = vp == nullptr;
  if (vp != nullptr) g.candidates.push_back(vp);
  g.longDue = kInfinity;
  g.orbitVp = vp;
  g.pan = true;
  gesture_ = g;
  hasGesture_ = true;
}

InputSystem::Owner InputSystem::beginOrbit(NodeInst* vp, NodeInst* camera, double ax, double ay, bool pan) {
  eraseAnim(camera);
  const CameraView start = host_.cameraView(camera);
  host_.holdOrbit(camera, start);
  Owner o;
  o.kind = 3;
  o.node = vp;
  o.camera = camera;
  o.ax = ax;
  o.ay = ay;
  o.start = start;
  o.gen = host_.orbitGen(camera);
  o.pan = pan;
  return o;
}

void InputSystem::reanchor(Gesture& g, Owner& o) {
  o.ax = g.x;
  o.ay = g.y;
  o.start = host_.cameraView(o.camera);
  host_.holdOrbit(o.camera, o.start);
  o.gen = host_.orbitGen(o.camera);
}

void InputSystem::applyOrbit(Gesture& g, Owner& o) {
  if (o.node->destroyed || o.camera->destroyed) return;
  // The hold was released (a state change, setProperty…): orbit on from where the camera is.
  if (host_.orbitGen(o.camera) != o.gen) {
    reanchor(g, o);
    return;
  }
  double ldx = 0;
  double ldy = 0;
  deltaIn(o.node, g.x - o.ax, g.y - o.ay, &ldx, &ldy);
  if (o.pan) {
    // P1 mouse pan: camera and target follow the pointer in the view plane.
    host_.holdOrbit(o.camera, panBy(o.start, ldx, ldy, viewHeight(o.node)));
    return;
  }
  double da = 0;
  double dp = 0;
  dragAngles(ldx, ldy, viewHeight(o.node), &da, &dp);
  const CameraView& s = o.start;
  OrbitPose pose;
  pose.position = orbitBy(toSpherical(s.position, s.target), s.target, da, dp, host_.orbitConfig(o.camera));
  pose.target = s.target;
  pose.hasOrthoHeight = s.hasOrthoHeight;
  pose.orthoHeight = s.orthoHeight;
  host_.holdOrbit(o.camera, pose);
}

void InputSystem::applyPinch(Gesture& g, Owner& o, Pinch& p) {
  if (o.node->destroyed || o.camera->destroyed) return;
  if (host_.orbitGen(o.camera) != p.gen) {
    restartPinch(g, o, p);
    return;
  }
  const OrbitConfig cfg = host_.orbitConfig(o.camera);
  const double spread0 = jsHypot(p.x2 - p.x1, p.y2 - p.y1);
  const double spread = jsHypot(p.x - g.x, p.y - g.y);
  const double factor = spread0 > 0 && spread > 0 ? spread0 / spread : 1;
  OrbitPose pose = zoomBy(p.start, factor, cfg);
  if (cfg.enablePan) {
    double ldx = 0;
    double ldy = 0;
    deltaIn(o.node, (g.x + p.x - p.x1 - p.x2) / 2, (g.y + p.y - p.y1 - p.y2) / 2, &ldx, &ldy);
    CameraView view;
    static_cast<OrbitPose&>(view) = pose;
    view.fov = p.start.fov;
    pose = panBy(view, ldx, ldy, viewHeight(o.node));
  }
  host_.holdOrbit(o.camera, pose);
}

void InputSystem::restartPinch(Gesture& g, Owner& o, Pinch& p) {
  p.x1 = g.x;
  p.y1 = g.y;
  p.x2 = p.x;
  p.y2 = p.y;
  p.start = host_.cameraView(o.camera);
  host_.holdOrbit(o.camera, p.start);
  p.gen = host_.orbitGen(o.camera);
}

void InputSystem::secondPointer(Gesture& g, const std::string& type, double id, double x, double y) {
  if (type == "pointerDown") {
    NodeInst* vp = g.orbitVp;
    if (g.hasPinch || g.inert || vp == nullptr || vp->destroyed) return;
    if (g.owner.kind != 0 && g.owner.kind != 3) return;
    NodeInst* camera = host_.orbitCamera(vp);
    double lx = 0;
    double ly = 0;
    const bool local = toLocal(vp, x, y, &lx, &ly);
    if (camera == nullptr || !local || !vp->hasBox || lx < 0 || ly < 0 || lx > vp->box[2] ||
        ly > vp->box[3]) {
      return;
    }
    if (g.owner.kind == 0) {
      // The pinch claims the gesture for the orbit (05 § 5.7.2: the pressable is cancelled).
      g.slopPassed = true;
      cancelPress(g);
      if (vp->destroyed || camera->destroyed) return;
      g.owner = beginOrbit(vp, camera, g.x, g.y, false);
    }
    if (g.owner.kind != 3) return;
    Pinch p;
    p.id = id;
    p.x = x;
    p.y = y;
    p.x1 = g.x;
    p.y1 = g.y;
    p.x2 = x;
    p.y2 = y;
    p.start = g.owner.start;
    p.gen = g.owner.gen;
    restartPinch(g, g.owner, p);
    g.pinch = p;
    g.hasPinch = true;
    return;
  }
  if (!g.hasPinch || g.pinch.id != id || g.owner.kind != 3) return;
  if (type == "pointerMove" || type == "pointerUp") {
    g.pinch.x = x;
    g.pinch.y = y;
    applyPinch(g, g.owner, g.pinch);
  }
  if (type == "pointerMove") return;
  // The second pointer lifted: one-finger orbiting goes on from here.
  g.hasPinch = false;
  reanchor(g, g.owner);
}

void InputSystem::orbitInertia(NodeInst* camera, Anim& a) {
  if (host_.orbitGen(camera) != a.gen) {
    eraseAnim(camera);
    return;
  }
  const double tau = std::min(host_.now() - a.t0, a.tEnd);
  const double reach = orbitReach(tau);
  double da = 0;
  double dp = 0;
  dragAngles(a.v[0] * reach, a.v[1] * reach, a.h, &da, &dp);
  const CameraView& s = a.start;
  OrbitPose pose;
  pose.position = orbitBy(toSpherical(s.position, s.target), s.target, da, dp, host_.orbitConfig(camera));
  pose.target = s.target;
  pose.hasOrthoHeight = s.hasOrthoHeight;
  pose.orthoHeight = s.orthoHeight;
  host_.holdOrbit(camera, pose);
  if (tau >= a.tEnd) eraseAnim(camera);
}

void InputSystem::releaseOrbit(Gesture& g, Owner& o, double t, bool cancelled) {
  // Inertia from the release velocity, unless pinching, panning or cancelled.
  if (cancelled || o.pan || g.hasPinch || o.camera->destroyed) return;
  if (host_.orbitGen(o.camera) != o.gen) return;
  const OrbitConfig cfg = host_.orbitConfig(o.camera);
  if (!cfg.inertia) return;
  double rvx = 0;
  double rvy = 0;
  velocity(g, t, &rvx, &rvy);
  double vx = 0;
  double vy = 0;
  deltaIn(o.node, rvx, rvy, &vx, &vy);
  double tEnd = 0;
  if (!inertiaEnd(jsHypot(vx, vy), &tEnd)) return;
  Anim a;
  a.kind = Anim::kOrbit;
  a.t0 = host_.now();
  a.v[0] = vx;
  a.v[1] = vy;
  a.tEnd = tEnd;
  a.start = host_.cameraView(o.camera);
  a.h = viewHeight(o.node);
  a.gen = o.gen;
  setAnim(o.camera, a);
}

void InputSystem::snapsOf(NodeInst* n, const Value& snap, const std::string& axis, SnapPoints* x,
                          bool* hasX, SnapPoints* y, bool* hasY) {
  *hasX = *hasY = false;
  if (snap.isNone() || snap.isNull()) return;
  double maxX = 0;
  double maxY = 0;
  host_.scrollMax(n, &maxX, &maxY);
  if (axis != "y") *hasX = snapPointsOf(snap, n, true, maxX, x);
  if (axis != "x") *hasY = snapPointsOf(snap, n, false, maxY, y);
}

/** `end`: 0 queue `scrollEnd` (phase 6), 1 complete (phase 3 of the next step), 2 none. */
void InputSystem::glideTo(NodeInst* n, const double from[2], const double to[2], int end) {
  Anim a;
  a.kind = Anim::kGlide;
  glideFor(to[0] - from[0], &a.g[0].v, &a.g[0].tEnd, &a.g[0].active);
  glideFor(to[1] - from[1], &a.g[1].v, &a.g[1].tEnd, &a.g[1].active);
  if (!a.g[0].active && !a.g[1].active) {
    eraseAnim(n);
    if (end == 0) host_.queue(n, "scrollEnd", scrollPayload(to[0], to[1]));
    else if (end == 1) host_.complete(n, "scrollEnd", scrollPayload(to[0], to[1]));
    return;
  }
  a.t0 = host_.now();
  a.from[0] = from[0];
  a.from[1] = from[1];
  a.to[0] = to[0];
  a.to[1] = to[1];
  setAnim(n, a);
}

void InputSystem::glide(NodeInst* n, Anim& a) {
  const double tau = host_.now() - a.t0;
  const auto at = [&](int i) {
    const Glide& g = a.g[i];
    if (!g.active || tau >= g.tEnd) return a.to[i];
    return a.from[i] + g.v * kSnapTau * (1 - expJs(-std::max(0.0, tau) / kSnapTau));
  };
  setScroll(n, at(0), at(1));
  if ((!a.g[0].active || tau >= a.g[0].tEnd) && (!a.g[1].active || tau >= a.g[1].tEnd)) {
    eraseAnim(n);
    host_.complete(n, "scrollEnd", scrollPayload(a.to[0], a.to[1]));
  }
}

void InputSystem::wheelSettle(NodeInst* n, Anim& a) {
  if (host_.now() < a.due) return;
  const Value cfg = host_.behavior(n, "scrollable");
  const std::string axis = isString(field(cfg, "axis")) ? stringField(cfg, "axis") : "y";
  SnapPoints snapX;
  SnapPoints snapY;
  bool hasX = false;
  bool hasY = false;
  const Value* snap = field(cfg, "snap");
  snapsOf(n, snap == nullptr ? Value::null() : *snap, axis, &snapX, &hasX, &snapY, &hasY);
  const double sx = numProp(n, "scrollX", 0);
  const double sy = numProp(n, "scrollY", 0);
  const auto target = [](bool has, const SnapPoints& s, double v, double dir) {
    if (!has) return v;
    return dir == 0 ? nearestSnap(s, v) : nextSnap(s, v, dir > 0 ? 1 : -1);
  };
  const double from[2] = {sx, sy};
  const double to[2] = {target(hasX, snapX, sx, a.dir[0]), target(hasY, snapY, sy, a.dir[1])};
  glideTo(n, from, to, 1);
}

void InputSystem::reveal(NodeInst* n) {
  Matrix2D world;
  if (!worldMatrix(n, &world) || !n->hasBox) return;
  double corners[4][2];
  apply(world, 0, 0, &corners[0][0], &corners[0][1]);
  apply(world, n->box[2], 0, &corners[1][0], &corners[1][1]);
  apply(world, n->box[2], n->box[3], &corners[2][0], &corners[2][1]);
  apply(world, 0, n->box[3], &corners[3][0], &corners[3][1]);
  for (NodeInst* a = n->parent; a != nullptr; a = a->parent) {
    const Value cfg = host_.behavior(a, "scrollable");
    if (cfg.isNone() || !host_.enabled(a) || !a->hasBox) continue;
    if (hasGesture_ && gesture_.owner.kind != 0 && gesture_.owner.node == a) continue;
    Matrix2D m;
    Matrix2D inv;
    if (!worldMatrix(a, &m) || !invert(m, &inv)) continue;
    const double sx = numProp(a, "scrollX", 0);
    const double sy = numProp(a, "scrollY", 0);
    double pts[4][2];
    for (int i = 0; i < 4; i++) apply(inv, corners[i][0], corners[i][1], &pts[i][0], &pts[i][1]);
    const auto lo = [&](int i, double s) {
      double v = pts[0][i];
      for (int k = 1; k < 4; k++) v = std::min(v, pts[k][i]);
      return v + s;
    };
    const auto hi = [&](int i, double s) {
      double v = pts[0][i];
      for (int k = 1; k < 4; k++) v = std::max(v, pts[k][i]);
      return v + s;
    };
    double maxX = 0;
    double maxY = 0;
    host_.scrollMax(a, &maxX, &maxY);
    const std::string axis = isString(field(cfg, "axis")) ? stringField(cfg, "axis") : "y";
    SnapPoints snapX;
    SnapPoints snapY;
    bool hasX = false;
    bool hasY = false;
    const Value* snap = field(cfg, "snap");
    snapsOf(a, snap == nullptr ? Value::null() : *snap, axis, &snapX, &hasX, &snapY, &hasY);
    const auto fit = [](double s, double l, double h, double len, double max, bool has,
                        const SnapPoints& sp) {
      double t = s;
      if (l < s || h - l > len) t = l;
      else if (h > s + len) t = h - len;
      t = std::min(max, std::max(0.0, t));
      if (has && t != s) t = nextSnap(sp, t, t > s ? 1 : -1);
      return t;
    };
    const double tx = axis == "y" ? sx : fit(sx, lo(0, sx), hi(0, sx), a->box[2], maxX, hasX, snapX);
    const double ty = axis == "x" ? sy : fit(sy, lo(1, sy), hi(1, sy), a->box[3], maxY, hasY, snapY);
    if (tx != sx || ty != sy) {
      const double from[2] = {sx, sy};
      const double to[2] = {tx, ty};
      glideTo(a, from, to, 2);
    }
  }
}

void InputSystem::spring(NodeInst* n, Anim& a) {
  const double p = std::min(1.0, std::max(0.0, (host_.now() - a.t0) / kSpringMs));
  const double k = easeOutCubic(p);
  const double sx = a.from[0] + (a.to[0] - a.from[0]) * k;
  const double sy = a.from[1] + (a.to[1] - a.from[1]) * k;
  setScroll(n, p >= 1 ? a.to[0] : sx, p >= 1 ? a.to[1] : sy);
  if (p >= 1) {
    eraseAnim(n);
    host_.complete(n, "scrollEnd", scrollPayload(a.to[0], a.to[1]));
  }
}

void InputSystem::inertia(NodeInst* n, Anim& a) {
  const double elapsed = host_.now() - a.t0;
  const double tau = std::min(elapsed, a.tEnd);
  const double f = inertiaReach(tau);
  double maxX = 0;
  double maxY = 0;
  host_.scrollMax(n, &maxX, &maxY);
  double sx = a.o[0] + a.v[0] * f;
  double sy = a.o[1] + a.v[1] * f;
  if (a.bounce) {
    sx = bounced(sx, maxX, n->hasBox ? n->box[2] : 0);
    sy = bounced(sy, maxY, n->hasBox ? n->box[3] : 0);
    if (tau < a.tEnd) {
      setScroll(n, sx, sy);
      return;
    }
    // Stopped: spring back from the overscroll, timed from the moment it stopped.
    const double cx = std::min(maxX, std::max(0.0, sx));
    const double cy = std::min(maxY, std::max(0.0, sy));
    if (std::fabs(cx - sx) > 1e-6 || std::fabs(cy - sy) > 1e-6) {
      Anim s;
      s.kind = Anim::kSpring;
      s.t0 = a.t0 + a.tEnd;
      s.from[0] = sx;
      s.from[1] = sy;
      s.to[0] = cx;
      s.to[1] = cy;
      setAnim(n, s);
      spring(n, s);
      return;
    }
    setScroll(n, cx, cy);
    eraseAnim(n);
    host_.complete(n, "scrollEnd", scrollPayload(cx, cy));
    return;
  }
  bool edge = false;
  if (sx < 0 || sx > maxX) {
    sx = std::min(maxX, std::max(0.0, sx));
    edge = true;
  }
  if (sy < 0 || sy > maxY) {
    sy = std::min(maxY, std::max(0.0, sy));
    edge = true;
  }
  setScroll(n, sx, sy);
  if (edge || tau >= a.tEnd) {
    eraseAnim(n);
    host_.complete(n, "scrollEnd", scrollPayload(sx, sy));
  }
}

// Focus (P1, 05 § 5.7.5) -----------------------------------------------------------------------

std::string focusKey(const std::string& key, bool shift) {
  if (key == "Tab") return shift ? "prev" : "next";
  if (key == "ArrowDown" || key == "ArrowRight") return "next";
  if (key == "ArrowUp" || key == "ArrowLeft") return "prev";
  if (key == "Enter") return "activate";
  return std::string();
}

NodeInst* FocusManager::focused() {
  if (node_ != nullptr && node_->destroyed) node_ = nullptr;
  return node_;
}

void FocusManager::move(bool next) {
  const std::vector<NodeInst*> list = host_.candidates();
  if (list.empty()) return;
  NodeInst* cur = focused();
  const auto it = std::find(list.begin(), list.end(), cur);
  size_t i;
  if (cur == nullptr || it == list.end()) {
    i = next ? 0 : list.size() - 1;
  } else {
    const size_t at = static_cast<size_t>(it - list.begin());
    i = (at + (next ? 1 : list.size() - 1)) % list.size();
  }
  set(list[i], false);
}

void FocusManager::set(NodeInst* n, bool queued) {
  NodeInst* prev = focused();
  if (prev == n) return;
  node_ = n;
  const Value empty = ObjectMaker().finish();
  if (prev != nullptr) {
    host_.setFocused(prev, false);
    if (queued) host_.queue(prev, "focusOut", empty);
    else host_.fire(prev, "focusOut", empty);
  }
  // focusOut's triggers may have moved focus again.
  if (n == nullptr || node_ != n || n->destroyed) return;
  host_.setFocused(n, true);
  if (queued) host_.queue(n, "focusIn", empty);
  else host_.fire(n, "focusIn", empty);
}

void FocusManager::activate() {
  NodeInst* n = focused();
  if (n == nullptr) return;
  const std::vector<NodeInst*> list = host_.candidates();
  if (std::find(list.begin(), list.end(), n) == list.end()) return;
  const Value at = ObjectMaker()
                       .set("x", Value::number((n->hasBox ? n->box[2] : 0) / 2))
                       .set("y", Value::number((n->hasBox ? n->box[3] : 0) / 2))
                       .finish();
  for (const char* name : {"press", "release", "click"}) {
    if (n->destroyed) return;
    host_.fire(n, name, at);
  }
}

}  // namespace artz::logic
