#include "stack.h"

#include <yoga/Yoga.h>

#include <algorithm>
#include <cmath>

#include "layout.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

enum StyleKey {
  kDisplay,
  kWidth,
  kHeight,
  kMinWidth,
  kMinHeight,
  kMaxWidth,
  kMaxHeight,
  kGrow,
  kBasis,
  kShrink,
  kAlignSelf,
  kDirection,
  kGap,
  kPadTop,
  kPadRight,
  kPadBottom,
  kPadLeft,
  kAlignItems,
  kJustify,
  kWrap
};

YGNodeRef yg(const NodeInst* n) { return static_cast<YGNodeRef>(n->yoga); }

bool propIs(const NodeInst* n, const char* prop, const char* value) {
  const Value& v = propValue(n, prop);
  return v.isString() && utf8(v) == value;
}

bool propTrue(const NodeInst* n, const char* prop) {
  const Value& v = propValue(n, prop);
  return v.isBoolean() && v.asBoolean();
}

bool inStack(const NodeInst* n) { return n->parent != nullptr && isStack(n->parent); }
bool needsYoga(const NodeInst* n) { return isStack(n) || inStack(n); }

double finiteOr(double v, double fallback) { return std::isfinite(v) ? v : fallback; }

YGAlign alignOf(const std::string& s, YGAlign fallback) {
  if (s == "start") return YGAlignFlexStart;
  if (s == "center") return YGAlignCenter;
  if (s == "end") return YGAlignFlexEnd;
  if (s == "stretch") return YGAlignStretch;
  return fallback;
}

/** The engine whose pass is running: measure functions call back into it. */
StackEngine* g_current = nullptr;

YGSize measureFunc(YGNodeConstRef node, float width, YGMeasureMode widthMode, float height,
                   YGMeasureMode heightMode) {
  float outW = 0;
  float outH = 0;
  StackEngine::measureLeafCallback(YGNodeGetContext(node), width, static_cast<int>(widthMode),
                                   height, static_cast<int>(heightMode), &outW, &outH);
  return YGSize{outW, outH};
}

}  // namespace

/** Sets the hooks of a pass and restores the previous ones after it. */
struct StackScope {
  StackScope(StackEngine& e, StackHooks& hooks) : engine(e), previous(e.hooks_), outer(g_current) {
    e.hooks_ = &hooks;
    g_current = &e;
  }
  ~StackScope() {
    engine.hooks_ = previous;
    g_current = outer;
  }
  StackEngine& engine;
  StackHooks* previous;
  StackEngine* outer;
};

StackEngine::StackEngine() {
  YGConfigRef config = YGConfigNew();
  // 05 § 5.4.5: layout values are unrounded.
  YGConfigSetPointScaleFactor(config, 0);
  config_ = config;
}

StackEngine::~StackEngine() {
  reset();
  YGConfigFree(static_cast<YGConfigRef>(config_));
}

void StackEngine::reset() {
  for (NodeInst* n : live_) {
    if (n->yoga != nullptr) {
      YGNodeFree(yg(n));
      n->yoga = nullptr;
    }
  }
  live_.clear();
  measured_.clear();
  styles_.clear();
  lastMeasured_ = nullptr;
}

void StackEngine::measureLeafCallback(void* node, float width, int widthMode, float height,
                                      int heightMode, float* outWidth, float* outHeight) {
  g_current->measureLeaf(static_cast<NodeInst*>(node), width, widthMode, height, heightMode,
                         outWidth, outHeight);
}

void StackEngine::measure(NodeInst* n, std::optional<double> w, std::optional<double> h,
                          StackHooks& hooks, double* outW, double* outH) {
  StackScope scope(*this, hooks);
  ensureCreated(n);
  setRootSize(n, w, h);
  YGNodeCalculateLayout(yg(n), YGUndefined, YGUndefined, YGDirectionLTR);
  lastMeasured_ = n;
  *outW = finiteOr(YGNodeLayoutGetWidth(yg(n)), 0);
  *outH = finiteOr(YGNodeLayoutGetHeight(yg(n)), 0);
}

void StackEngine::body(NodeInst* n, double w, double h, StackHooks& hooks) {
  StackScope scope(*this, hooks);
  ensureCreated(n);
  YGNodeRef y = yg(n);
  // A hug root was just measured at this size: that layout is final (no second pass).
  const bool reuse = lastMeasured_ == n && static_cast<double>(YGNodeLayoutGetWidth(y)) == w &&
                     static_cast<double>(YGNodeLayoutGetHeight(y)) == h;
  lastMeasured_ = nullptr;
  if (!reuse) {
    setRootSize(n, w, h);
    YGNodeCalculateLayout(y, YGUndefined, YGUndefined, YGDirectionLTR);
  }
  YGNodeSetHasNewLayout(y, false);
  readKids(n, w, h);
}

void StackEngine::sync(NodeInst* n, StackHooks& hooks) {
  if (!needsYoga(n)) {
    if (n->yoga != nullptr) release(n);
    return;
  }
  StackScope scope(*this, hooks);
  if (!ensureCreated(n)) applyStyle(n);
  if (inStack(n) && n->parent != nullptr) syncKids(n->parent);
}

void StackEngine::contentChanged(NodeInst* n) {
  if (n->yoga != nullptr && measured_.count(n) > 0) YGNodeMarkDirty(yg(n));
}

void StackEngine::release(NodeInst* n) {
  YGNodeRef y = yg(n);
  if (y == nullptr) return;
  NodeInst* p = n->yogaParent;
  if (p != nullptr && p->yoga != nullptr) {
    YGNodeRemoveChild(yg(p), y);
    if (p->hasYogaKids) p->yogaKids.erase(std::remove(p->yogaKids.begin(), p->yogaKids.end(), n), p->yogaKids.end());
  }
  n->yogaParent = nullptr;
  const std::vector<NodeInst*> kids = n->yogaKids;
  for (NodeInst* k : kids) {
    if (k->yoga != nullptr) YGNodeRemoveChild(y, yg(k));
    k->yogaParent = nullptr;
    // A child that is a stack container keeps its node as the root of its own island.
    if (!isStack(k)) release(k);
  }
  n->yogaKids.clear();
  n->hasYogaKids = false;
  n->yogaRow = -1;
  measured_.erase(n);
  styles_.erase(n);
  YGNodeFree(y);
  n->yoga = nullptr;
  live_.erase(std::remove(live_.begin(), live_.end(), n), live_.end());
}

void StackEngine::forget(const std::function<bool(NodeInst*)>& gone) {
  if (lastMeasured_ != nullptr && gone(lastMeasured_)) lastMeasured_ = nullptr;
  for (auto it = measured_.begin(); it != measured_.end();) {
    it = gone(it->first) ? measured_.erase(it) : std::next(it);
  }
  for (auto it = styles_.begin(); it != styles_.end();) {
    it = gone(it->first) ? styles_.erase(it) : std::next(it);
  }
  live_.erase(std::remove_if(live_.begin(), live_.end(), gone), live_.end());
}

bool StackEngine::ensureCreated(NodeInst* n) {
  if (n->yoga != nullptr) return false;
  YGNodeRef y = YGNodeNewWithConfig(static_cast<YGConfigRef>(config_));
  YGNodeSetContext(y, n);
  live_.push_back(n);
  styles_[n] = Styles();
  n->yoga = y;
  n->yogaKids.clear();
  n->hasYogaKids = false;
  n->yogaRow = -1;
  applyStyle(n);
  return true;
}

void StackEngine::applyStyle(NodeInst* n) {
  YGNodeRef y = yg(n);
  const bool stack = isStack(n);
  if (stack) {
    if (measured_.count(n) > 0) {
      YGNodeSetMeasureFunc(y, nullptr);
      measured_.erase(n);
    }
    applyContainerStyle(n);
  } else {
    if (n->hasYogaKids) {
      // Was a stack container: its children leave Yoga (Yoga leaves have no children).
      const std::vector<NodeInst*> kids = n->yogaKids;
      for (NodeInst* k : kids) {
        if (k->yoga != nullptr) YGNodeRemoveChild(y, yg(k));
        k->yogaParent = nullptr;
        if (!isStack(k)) release(k);
      }
      n->yogaKids.clear();
      n->hasYogaKids = false;
    }
    if (measured_.count(n) == 0) {
      YGNodeSetMeasureFunc(y, &measureFunc);
      measured_[n] = true;
    }
  }
  if (inStack(n)) {
    applyMemberStyle(n, propIs(n->parent, "direction", "row"));
  } else {
    // An island root: its size is set by `setRootSize`.
    n->inFlow = true;
    n->yogaRow = -1;
  }
  if (stack) syncKids(n);
}

void StackEngine::put(NodeInst* n, int key, StyleValue v) {
  Styles& st = styles_[n];
  static const StyleValue defaults[kStyleKeys] = {
      {0, YGDisplayFlex}, {1, 0}, {1, 0}, {2, 0}, {2, 0}, {2, 0}, {2, 0},
      {0, 0},             {1, 0}, {0, 0}, {0, YGAlignAuto}, {0, YGFlexDirectionColumn},
      {2, 0},             {2, 0}, {2, 0}, {2, 0}, {2, 0}, {0, YGAlignStretch},
      {0, YGJustifyFlexStart}, {0, YGWrapNoWrap}};
  const StyleValue current = st.set[key] ? st.value[key] : defaults[key];
  if (current == v) return;
  st.set[key] = true;
  st.value[key] = v;
  YGNodeRef y = yg(n);
  const float f = v.kind == 0 ? static_cast<float>(v.v) : YGUndefined;
  switch (key) {
    case kDisplay:
      YGNodeStyleSetDisplay(y, static_cast<YGDisplay>(static_cast<int>(v.v)));
      return;
    case kWidth:
      if (v.kind == 1) YGNodeStyleSetWidthAuto(y);
      else YGNodeStyleSetWidth(y, f);
      return;
    case kHeight:
      if (v.kind == 1) YGNodeStyleSetHeightAuto(y);
      else YGNodeStyleSetHeight(y, f);
      return;
    case kMinWidth:
      YGNodeStyleSetMinWidth(y, f);
      return;
    case kMinHeight:
      YGNodeStyleSetMinHeight(y, f);
      return;
    case kMaxWidth:
      YGNodeStyleSetMaxWidth(y, f);
      return;
    case kMaxHeight:
      YGNodeStyleSetMaxHeight(y, f);
      return;
    case kGrow:
      YGNodeStyleSetFlexGrow(y, f);
      return;
    case kBasis:
      if (v.kind == 1) YGNodeStyleSetFlexBasisAuto(y);
      else YGNodeStyleSetFlexBasis(y, f);
      return;
    case kShrink:
      YGNodeStyleSetFlexShrink(y, f);
      return;
    case kAlignSelf:
      YGNodeStyleSetAlignSelf(y, static_cast<YGAlign>(static_cast<int>(v.v)));
      return;
    case kDirection:
      YGNodeStyleSetFlexDirection(y, static_cast<YGFlexDirection>(static_cast<int>(v.v)));
      return;
    case kGap:
      YGNodeStyleSetGap(y, YGGutterAll, f);
      return;
    case kPadTop:
      YGNodeStyleSetPadding(y, YGEdgeTop, f);
      return;
    case kPadRight:
      YGNodeStyleSetPadding(y, YGEdgeRight, f);
      return;
    case kPadBottom:
      YGNodeStyleSetPadding(y, YGEdgeBottom, f);
      return;
    case kPadLeft:
      YGNodeStyleSetPadding(y, YGEdgeLeft, f);
      return;
    case kAlignItems:
      YGNodeStyleSetAlignItems(y, static_cast<YGAlign>(static_cast<int>(v.v)));
      return;
    case kJustify:
      YGNodeStyleSetJustifyContent(y, static_cast<YGJustify>(static_cast<int>(v.v)));
      return;
    case kWrap:
    default:
      YGNodeStyleSetFlexWrap(y, static_cast<YGWrap>(static_cast<int>(v.v)));
      return;
  }
}

namespace {
/** A length where 0 means nothing (min sizes, gap, padding): 0 stays unset. */
int zeroKind(double v) { return v == 0 ? 2 : 0; }
}  // namespace

void StackEngine::applyContainerStyle(NodeInst* n) {
  put(n, kDirection, {0, propIs(n, "direction", "row") ? double(YGFlexDirectionRow)
                                                       : double(YGFlexDirectionColumn)});
  const double gap = numProp(n, "gap", 0);
  put(n, kGap, {zeroKind(gap), gap});
  double pad[4];
  insetsOf(propValue(n, "padding"), pad);
  put(n, kPadTop, {zeroKind(pad[0]), pad[0]});
  put(n, kPadRight, {zeroKind(pad[1]), pad[1]});
  put(n, kPadBottom, {zeroKind(pad[2]), pad[2]});
  put(n, kPadLeft, {zeroKind(pad[3]), pad[3]});
  const Value& align = propValue(n, "alignItems");
  put(n, kAlignItems,
      {0, double(align.isString() ? alignOf(utf8(align), YGAlignFlexStart) : YGAlignFlexStart)});
  const Value& justify = propValue(n, "justifyContent");
  YGJustify j = YGJustifyFlexStart;
  if (justify.isString()) {
    const std::string s = utf8(justify);
    if (s == "center") j = YGJustifyCenter;
    else if (s == "end") j = YGJustifyFlexEnd;
    else if (s == "spaceBetween") j = YGJustifySpaceBetween;
    else if (s == "spaceAround") j = YGJustifySpaceAround;
    else if (s == "spaceEvenly") j = YGJustifySpaceEvenly;
  }
  put(n, kJustify, {0, double(j)});
  put(n, kWrap, {0, double(propTrue(n, "wrap") ? YGWrapWrap : YGWrapNoWrap)});
}

/** `v` within a smallest and a largest size; the smallest wins, as in CSS. */
static double within(double v, double min, const Value& max) {
  if (max.isNumber()) v = std::min(v, max.asNumber());
  return std::max(v, min);
}

void StackEngine::applyMemberStyle(NodeInst* n, bool row) {
  const bool flow = inFlowOf(n);
  n->inFlow = flow;
  n->yogaRow = row ? 1 : 0;
  put(n, kDisplay, {0, double(flow ? YGDisplayFlex : YGDisplayNone)});
  if (!flow) return;
  int wk = 0;
  double wv = 0;
  int hk = 0;
  double hv = 0;
  hooks_->effectiveSize(n, true, &wk, &wv);
  hooks_->effectiveSize(n, false, &hk, &hv);
  const double minW = numProp(n, "minWidth", 0);
  const double minH = numProp(n, "minHeight", 0);
  const Value& maxW = propValue(n, "maxWidth");
  const Value& maxH = propValue(n, "maxHeight");
  // Number → fixed size; hug → auto (content-measured); fill → auto plus flex/stretch below.
  // A fixed size goes to Yoga within the node's limits: when Yoga 3.2.1 only measures a stack
  // whose other axis is known, it adds up its children's sizes without their limits, and a stack
  // that hugs came out too small or too large for them.
  put(n, kWidth, wk == AxisSize::kNumber ? StyleValue{0, within(wv, minW, maxW)} : StyleValue{1, 0});
  put(n, kHeight, hk == AxisSize::kNumber ? StyleValue{0, within(hv, minH, maxH)} : StyleValue{1, 0});
  put(n, kMinWidth, {zeroKind(minW), minW});
  put(n, kMinHeight, {zeroKind(minH), minH});
  put(n, kMaxWidth, maxW.isNumber() ? StyleValue{0, maxW.asNumber()} : StyleValue{2, 0});
  put(n, kMaxHeight, maxH.isNumber() ? StyleValue{0, maxH.asNumber()} : StyleValue{2, 0});
  const int main = row ? wk : hk;
  const int cross = row ? hk : wk;
  const double grow = numProp(n, "grow", 0);
  // Fill on the main axis: flexGrow = max(grow, 1), flexBasis = 0.
  put(n, kGrow, {0, main == AxisSize::kFill ? std::max(grow, 1.0) : grow});
  put(n, kBasis, main == AxisSize::kFill ? StyleValue{0, 0} : StyleValue{1, 0});
  put(n, kShrink, {0, numProp(n, "shrink", 0)});
  // Fill on the cross axis: alignSelf = stretch; otherwise the child's own alignSelf.
  const Value& self = propValue(n, "alignSelf");
  YGAlign a = YGAlignAuto;
  if (cross == AxisSize::kFill) {
    a = YGAlignStretch;
  } else if (self.isString()) {
    const std::string s = utf8(self);
    a = s == "auto" ? YGAlignAuto : alignOf(s, YGAlignAuto);
  }
  put(n, kAlignSelf, {0, double(a)});
}

void StackEngine::syncKids(NodeInst* c) {
  YGNodeRef y = yg(c);
  if (y == nullptr) return;
  const int row = propIs(c, "direction", "row") ? 1 : 0;
  const std::vector<NodeInst*>& kids = c->children;
  for (NodeInst* k : kids) {
    // The parent's direction changed: the fill mapping of the child changes with it.
    if (!ensureCreated(k) && k->yogaRow != row) applyStyle(k);
  }
  if (c->hasYogaKids && c->yogaKids == kids) return;
  for (NodeInst* k : c->yogaKids) {
    if (k->yoga != nullptr && k->yogaParent == c) YGNodeRemoveChild(y, yg(k));
    k->yogaParent = nullptr;
  }
  for (size_t i = 0; i < kids.size(); i++) {
    YGNodeInsertChild(y, yg(kids[i]), i);
    kids[i]->yogaParent = c;
  }
  c->yogaKids = kids;
  c->hasYogaKids = true;
}

void StackEngine::setRootSize(NodeInst* n, std::optional<double> w, std::optional<double> h) {
  // An island root is not a stack member: it shows (its visibility is handled by layout).
  put(n, kDisplay, {0, double(YGDisplayFlex)});
  const Value& maxW = propValue(n, "maxWidth");
  const Value& maxH = propValue(n, "maxHeight");
  const double minW = numProp(n, "minWidth", 0);
  const double minH = numProp(n, "minHeight", 0);
  put(n, kWidth, w ? StyleValue{0, *w} : StyleValue{1, 0});
  put(n, kMinWidth, !w ? StyleValue{zeroKind(minW), minW} : StyleValue{2, 0});
  put(n, kMaxWidth, !w && maxW.isNumber() ? StyleValue{0, maxW.asNumber()} : StyleValue{2, 0});
  put(n, kHeight, h ? StyleValue{0, *h} : StyleValue{1, 0});
  put(n, kMinHeight, !h ? StyleValue{zeroKind(minH), minH} : StyleValue{2, 0});
  put(n, kMaxHeight, !h && maxH.isNumber() ? StyleValue{0, maxH.asNumber()} : StyleValue{2, 0});
}

void StackEngine::measureLeaf(NodeInst* n, float w, int wm, float h, int hm, float* outW,
                              float* outH) {
  const std::optional<double> kw =
      wm == YGMeasureModeExactly && std::isfinite(w) ? std::optional<double>(w) : std::nullopt;
  const std::optional<double> kh =
      hm == YGMeasureModeExactly && std::isfinite(h) ? std::optional<double>(h) : std::nullopt;
  const std::optional<double> avail =
      wm == YGMeasureModeAtMost && std::isfinite(w) ? std::optional<double>(w) : std::nullopt;
  double cw = 0;
  double ch = 0;
  hooks_->measureLeaf(n, kw, kh, avail, &cw, &ch);
  // Within the leaf's limits, for the same reason as fixed sizes (`applyMemberStyle`).
  if (inStack(n)) {
    cw = within(finiteOr(cw, 0), numProp(n, "minWidth", 0), propValue(n, "maxWidth"));
    ch = within(finiteOr(ch, 0), numProp(n, "minHeight", 0), propValue(n, "maxHeight"));
  }
  *outW = static_cast<float>(kw ? *kw : finiteOr(cw, 0));
  *outH = static_cast<float>(kh ? *kh : finiteOr(ch, 0));
}

void StackEngine::readKids(NodeInst* c, double w, double h) {
  auto frame = std::make_shared<Frame>();
  frame->h.actual = w;
  const std::optional<double> rh = hooks_->childRef(c, true);
  frame->h.hasRef = static_cast<bool>(rh);
  frame->h.ref = rh ? *rh : 0;
  frame->v.actual = h;
  const std::optional<double> rv = hooks_->childRef(c, false);
  frame->v.hasRef = static_cast<bool>(rv);
  frame->v.ref = rv ? *rv : 0;
  c->childFrame = frame;
  const bool crossH = !propIs(c, "direction", "row");
  const bool wraps = propTrue(c, "wrap");
  const std::vector<NodeInst*> kids = c->children;
  for (NodeInst* k : kids) {
    if (!isVisibleProp(k)) {
      k->parentFrame = frame;
      if (k->hasBox || k->layoutQueued) hooks_->clear(k);
      continue;
    }
    if (!k->inFlow) {
      // ignoreLayout: positioned absolutely by x/y inside the stack's box.
      hooks_->layoutOutOfFlow(k, frame);
      continue;
    }
    YGNodeRef y = yg(k);
    if (y == nullptr) continue;
    const bool fresh = YGNodeGetHasNewLayout(y);
    int crossKind = 0;
    double crossValue = 0;
    hooks_->effectiveSize(k, crossH, &crossKind, &crossValue);
    const bool refs = !wraps && k->hasBox && crossKind == AxisSize::kFill && hooks_->refsChanged(k);
    if (!fresh && !refs) continue;
    const bool hadBox = k->hasBox;
    const double old[4] = {k->box[0], k->box[1], k->box[2], k->box[3]};
    double box[4] = {old[0], old[1], old[2], old[3]};
    if (fresh) {
      YGNodeSetHasNewLayout(y, false);
      box[0] = YGNodeLayoutGetLeft(y);
      box[1] = YGNodeLayoutGetTop(y);
      box[2] = YGNodeLayoutGetWidth(y);
      box[3] = YGNodeLayoutGetHeight(y);
    } else if (!hadBox) {
      continue;
    }
    const bool resized = !hadBox || old[2] != box[2] || old[3] != box[3];
    hooks_->visit(k, frame);
    if (isStack(k)) {
      readKids(k, box[2], box[3]);
    } else if (resized || k->bodyDirty || refs) {
      hooks_->layoutLeafBody(k, box[2], box[3]);
    }
    hooks_->setBox(k, box);
  }
}

}  // namespace artz::logic
