#include "layout.h"

#include <cmath>
#include <cstdlib>
#include <functional>
#include <limits>
#include <optional>
#include <unordered_map>

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

const Value kNoValue;
const double kNaN = std::numeric_limits<double>::quiet_NaN();

using Num = std::optional<double>;

enum class Constraint : uint8_t { kStart, kEnd, kStretch, kCenter, kScale };
enum class Kind : uint8_t { kAbsolute, kStack, kGrid, kVirtual, kHost, kLeaf };

struct AxisSpec {
  double pos = 0;
  AxisSize size;
  Constraint constraint = Constraint::kStart;
  double min = 0;
  Num max;
};

double clampSize(double size, double min, const Num& max) {
  double s = size;
  if (max && s > *max) s = *max;
  if (s < min) s = min;
  return s;
}

/** Places one axis of a child (05 § 5.4.1): `[x′, w′]`. */
std::pair<double, double> placeAxis(const AxisSpec& spec, const AxisFrame& frame,
                                    const std::function<double()>& content) {
  double pos;
  double size;
  if (spec.size.kind == AxisSize::kFill) {
    pos = 0;
    size = frame.actual;
  } else {
    const double w = spec.size.kind == AxisSize::kHug ? content() : spec.size.value;
    if (!frame.hasRef) {
      pos = spec.pos;
      size = w;
    } else {
      const double ref = frame.ref;
      const double wa = frame.actual;
      const double delta = wa - ref;
      switch (spec.constraint) {
        case Constraint::kStart:
          pos = spec.pos;
          size = w;
          break;
        case Constraint::kEnd:
          pos = spec.pos + delta;
          size = w;
          break;
        case Constraint::kStretch:
          pos = spec.pos;
          size = w + delta;
          break;
        case Constraint::kCenter:
          pos = spec.pos + delta / 2;
          size = w;
          break;
        case Constraint::kScale:
        default:
          if (ref == 0) {
            pos = spec.pos;
            size = w;
          } else {
            pos = (spec.pos * wa) / ref;
            size = (w * wa) / ref;
          }
          break;
      }
    }
  }
  return {pos, clampSize(size, spec.min, spec.max)};
}

Kind layoutKind(const NodeInst* n) {
  if (isContainerType(n)) {
    if (isVirtual(n)) return Kind::kVirtual;
    return isStack(n) ? Kind::kStack : isGrid(n) ? Kind::kGrid : Kind::kAbsolute;
  }
  if (isLiveHost(n) && !n->children.empty()) return Kind::kHost;
  return Kind::kLeaf;
}

AxisSize effectiveSize(LayoutEnv& env, const NodeInst* n, bool h) {
  const AxisSize s = sizeProp(n, h);
  if (s.kind != AxisSize::kHug || !isLiveHost(n) || n->children.empty()) return s;
  const NodeInst* c = n->children[0];
  if (n->type == "instance") return sizeProp(c, h);
  double w = 0;
  double hh = 0;
  env.designSize(c->doc, &w, &hh);
  return {AxisSize::kNumber, h ? w : hh};
}

AxisSpec axisSpec(LayoutEnv& env, const NodeInst* n, bool h) {
  AxisSpec spec;
  spec.pos = numProp(n, h ? "x" : "y", 0);
  spec.size = effectiveSize(env, n, h);
  const Value& c = propValue(n, h ? "constraintH" : "constraintV");
  const std::string cs = c.isString() ? utf8(c) : std::string();
  if (cs == (h ? "left" : "top")) spec.constraint = Constraint::kStart;
  else if (cs == (h ? "right" : "bottom")) spec.constraint = Constraint::kEnd;
  else if (cs == (h ? "leftRight" : "topBottom")) spec.constraint = Constraint::kStretch;
  else if (cs == "center") spec.constraint = Constraint::kCenter;
  else if (cs == "scale") spec.constraint = Constraint::kScale;
  spec.min = numProp(n, h ? "minWidth" : "minHeight", 0);
  const Value& max = propValue(n, h ? "maxWidth" : "maxHeight");
  if (max.isNumber()) spec.max = max.asNumber();
  return spec;
}

void clearLayout(LayoutEnv& env, NodeInst* n) {
  n->layoutPass = env.pass;
  n->layoutQueued = false;
  n->bodyDirty = false;
  n->childFrame = nullptr;
  env.setBox(n, nullptr);
  for (NodeInst* c : n->children) clearLayout(env, c);
}

void visit(LayoutEnv& env, NodeInst* n) {
  n->layoutPass = env.pass;
  n->layoutQueued = false;
  env.counted(n);
}

const ForcedAxis* forcedOf(const NodeInst* n, bool h) {
  if (!n->rootSpec) return nullptr;
  const ForcedAxis& f = h ? n->rootSpec->h : n->rootSpec->v;
  return f.set ? &f : nullptr;
}

Num sizeAtReference(LayoutEnv& env, NodeInst* n, bool h);

Num childRef(LayoutEnv& env, NodeInst* n, bool h) {
  if (const ForcedAxis* f = forcedOf(n, h)) return f->hasRef ? Num(f->ref) : Num();
  const AxisSize s = sizeProp(n, h);
  if (s.kind == AxisSize::kNumber) return s.value;
  return s.kind == AxisSize::kFill ? sizeAtReference(env, n, h) : Num();
}

Num sizeAtReference(LayoutEnv& env, NodeInst* n, bool h) {
  if (const ForcedAxis* f = forcedOf(n, h)) return f->hasRef ? Num(f->ref) : Num();
  const AxisSpec spec = axisSpec(env, n, h);
  NodeInst* p = n->parent;
  if (p != nullptr && isStack(p) && inFlowOf(n)) {
    const Value& dir = propValue(p, "direction");
    const bool row = dir.isString() && utf8(dir) == "row";
    const bool main = row == h;
    if (spec.size.kind == AxisSize::kNumber) {
      if (main && (numProp(n, "grow", 0) != 0 || numProp(n, "shrink", 0) != 0)) return Num();
      return clampSize(spec.size.value, spec.min, spec.max);
    }
    const Value& wrap = propValue(p, "wrap");
    if (spec.size.kind != AxisSize::kFill || main || (wrap.isBoolean() && wrap.asBoolean())) {
      return Num();
    }
    const Num ref = childRef(env, p, h);
    if (!ref) return Num();
    double pad[4];
    insetsOf(propValue(p, "padding"), pad);
    const double inner = h ? *ref - pad[3] - pad[1] : *ref - pad[0] - pad[2];
    return clampSize(std::max(0.0, inner), spec.min, spec.max);
  }
  if (p != nullptr && isGrid(p) && inFlowOf(n)) {
    return spec.size.kind == AxisSize::kNumber ? Num(clampSize(spec.size.value, spec.min, spec.max))
                                               : Num();
  }
  if (spec.size.kind == AxisSize::kNumber) return clampSize(spec.size.value, spec.min, spec.max);
  if (spec.size.kind != AxisSize::kFill) return Num();
  if (!n->parentFrame) return Num();
  const AxisFrame& f = h ? n->parentFrame->h : n->parentFrame->v;
  return f.hasRef ? Num(clampSize(f.ref, spec.min, spec.max)) : Num();
}

Num hostedRef(LayoutEnv& env, NodeInst* host, NodeInst* root, bool h) {
  const AxisSize s = sizeProp(root, h);
  if (s.kind == AxisSize::kNumber) return s.value;
  return s.kind == AxisSize::kFill ? sizeAtReference(env, host, h) : Num();
}

double hugExtent(LayoutEnv& env, const std::vector<NodeInst*>& children, bool h) {
  double extent = 0;
  for (const NodeInst* c : children) {
    if (!c->hasBox || effectiveSize(env, c, h).kind == AxisSize::kFill) continue;
    const double edge = h ? c->box[0] + c->box[2] : c->box[1] + c->box[3];
    if (edge > extent) extent = edge;
  }
  return extent;
}

AxisFrame axisFrame(const Num& actual, const Num& ref) {
  AxisFrame f;
  f.actual = actual ? *actual : kNaN;
  f.hasRef = static_cast<bool>(ref);
  f.ref = ref ? *ref : 0;
  return f;
}

std::pair<double, double> layoutAbsoluteChildren(LayoutEnv& env, NodeInst* g, const Num& w,
                                                 const Num& h,
                                                 const std::function<double(double)>& placeW,
                                                 const std::function<double(double)>& placeH) {
  const bool hugW = !w;
  const bool hugH = !h;
  auto cf = std::make_shared<Frame>();
  cf->h = axisFrame(w, childRef(env, g, true));
  cf->v = axisFrame(h, childRef(env, g, false));
  g->childFrame = cf;
  g->bodyDirty = false;
  for (NodeInst* c : g->children) {
    if (hugW && effectiveSize(env, c, true).kind == AxisSize::kFill) continue;
    layoutNode(env, c, cf, nullptr);
  }
  double fw = w ? *w : 0;
  if (hugW) {
    fw = placeW(hugExtent(env, g->children, true));
    cf->h.actual = fw;
    for (NodeInst* c : g->children) {
      if (effectiveSize(env, c, true).kind == AxisSize::kFill) layoutNode(env, c, cf, nullptr);
    }
  }
  double fh = h ? *h : 0;
  if (hugH) {
    fh = placeH(hugExtent(env, g->children, false));
    cf->v.actual = fh;
    for (NodeInst* c : g->children) {
      if (effectiveSize(env, c, false).kind == AxisSize::kFill) layoutNode(env, c, cf, nullptr);
    }
  }
  return {fw, fh};
}

std::shared_ptr<RootSpec> hostedSpec(LayoutEnv& env, NodeInst* host, NodeInst* root, const Num& w,
                                     const Num& h) {
  auto spec = std::make_shared<RootSpec>();
  if (host->type == "navigator") {
    double dw = 0;
    double dh = 0;
    env.designSize(root->doc, &dw, &dh);
    spec->h = {true, w ? *w : dw, true, dw};
    spec->v = {true, h ? *h : dh, true, dh};
    return spec;
  }
  if (w) {
    const Num ref = hostedRef(env, host, root, true);
    spec->h = {true, *w, static_cast<bool>(ref), ref ? *ref : 0};
  }
  if (h) {
    const Num ref = hostedRef(env, host, root, false);
    spec->v = {true, *h, static_cast<bool>(ref), ref ? *ref : 0};
  }
  return spec;
}

std::pair<double, double> layoutHosted(LayoutEnv& env, NodeInst* host, const Num& w, const Num& h) {
  if (host->children.empty()) return {w ? *w : 0, h ? *h : 0};
  NodeInst* root = host->children[0];
  auto frame = std::make_shared<Frame>();
  frame->h = axisFrame(w, Num());
  frame->v = axisFrame(h, Num());
  host->childFrame = frame;
  host->bodyDirty = false;
  layoutNode(env, root, frame, hostedSpec(env, host, root, w, h));
  for (size_t i = 1; i < host->children.size(); i++) {
    NodeInst* other = host->children[i];
    layoutNode(env, other, frame, hostedSpec(env, host, other, w, h));
  }
  return {root->hasBox ? root->box[2] : 0, root->hasBox ? root->box[3] : 0};
}

std::pair<double, double> measureContent(LayoutEnv& env, NodeInst* n, Kind kind, const Num& w,
                                         const Num& h, const Num& maxWidth);
void layoutBody(LayoutEnv& env, NodeInst* n, Kind kind, double w, double h);

/**
 * True if the reference sizes a node gives its content differ from those its content was last
 * laid out with (a stack checks this for its `fill` children).
 */
bool sameRef(bool has, double ref, const Num& want) {
  return has == static_cast<bool>(want) && (!has || ref == *want);
}

bool refsChanged(LayoutEnv& env, NodeInst* n) {
  if (isContainerType(n)) {
    const std::shared_ptr<Frame>& cf = n->childFrame;
    return !cf || !sameRef(cf->h.hasRef, cf->h.ref, childRef(env, n, true)) ||
           !sameRef(cf->v.hasRef, cf->v.ref, childRef(env, n, false));
  }
  if (!(n->type == "instance" && isLiveHost(n)) || n->children.empty()) return false;
  NodeInst* root = n->children[0];
  const RootSpec* spec = root->rootSpec.get();
  const bool hh = spec != nullptr && spec->h.set && spec->h.hasRef;
  const bool hv = spec != nullptr && spec->v.set && spec->v.hasRef;
  return !sameRef(hh, hh ? spec->h.ref : 0, hostedRef(env, n, root, true)) ||
         !sameRef(hv, hv ? spec->v.ref : 0, hostedRef(env, n, root, false));
}

/** The hooks the Yoga engine calls back into during a pass. */
class EnvHooks final : public StackHooks {
 public:
  explicit EnvHooks(LayoutEnv& env) : env_(env) {}
  void effectiveSize(NodeInst* n, bool h, int* kind, double* value) override {
    const AxisSize s = logic::effectiveSize(env_, n, h);
    *kind = s.kind;
    *value = s.value;
  }
  void measureLeaf(NodeInst* n, std::optional<double> w, std::optional<double> h,
                   std::optional<double> availW, double* outW, double* outH) override {
    const auto size = measureContent(env_, n, layoutKind(n), w, h, availW);
    *outW = size.first;
    *outH = size.second;
  }
  void layoutLeafBody(NodeInst* n, double width, double height) override {
    layoutBody(env_, n, layoutKind(n), width, height);
  }
  void layoutOutOfFlow(NodeInst* n, const std::shared_ptr<Frame>& frame) override {
    layoutNode(env_, n, frame, nullptr);
  }
  void clear(NodeInst* n) override { clearLayout(env_, n); }
  void visit(NodeInst* n, const std::shared_ptr<Frame>& frame) override {
    n->parentFrame = frame;
    n->rootSpec = nullptr;
    logic::visit(env_, n);
  }
  void setBox(NodeInst* n, const double* box) override { env_.setBox(n, box); }
  std::optional<double> childRef(NodeInst* n, bool h) override {
    return logic::childRef(env_, n, h);
  }
  bool refsChanged(NodeInst* n) override { return logic::refsChanged(env_, n); }
  int pass() override { return env_.pass; }

 private:
  LayoutEnv& env_;
};


// -------------------------------------------------------------------------------------------------
// Grid layout (05 § 5.4.3, `grid.ts`)
// -------------------------------------------------------------------------------------------------

struct GridTrack {
  /** 0: px, 1: fr, 2: auto. */
  int kind = 2;
  double value = 0;
};

void parseTracks(const Value& value, std::vector<GridTrack>& tracks,
                 std::vector<std::string>& invalid) {
  if (!value.isList()) return;
  for (uint32_t i = 0; i < value.size(); i++) {
    const Value& raw = value.item(i);
    const std::string s = raw.isString() ? utf8(raw) : std::string();
    if (raw.isString() && s == "auto") {
      tracks.push_back({});
      continue;
    }
    // ^([0-9]+(?:\.[0-9]+)?)(fr)?$
    size_t at = 0;
    while (at < s.size() && s[at] >= '0' && s[at] <= '9') at++;
    bool ok = raw.isString() && at > 0;
    if (ok && at < s.size() && s[at] == '.') {
      const size_t dot = ++at;
      while (at < s.size() && s[at] >= '0' && s[at] <= '9') at++;
      ok = at > dot;
    }
    const std::string number = s.substr(0, at);
    const std::string rest = ok ? s.substr(at) : std::string();
    ok = ok && (rest.empty() || rest == "fr");
    if (!ok) {
      tracks.push_back({});
      invalid.push_back(raw.isString() ? s : toJson(raw));
      continue;
    }
    tracks.push_back({rest == "fr" ? 1 : 0, std::strtod(number.c_str(), nullptr)});
  }
}

int lineOf(const Value& v) {
  return v.isNumber() && std::isfinite(v.asNumber()) && v.asNumber() >= 1
             ? static_cast<int>(std::floor(v.asNumber()))
             : 0;
}

int spanOf(const Value& v) {
  return v.isNumber() && std::isfinite(v.asNumber()) && v.asNumber() >= 1
             ? static_cast<int>(std::floor(v.asNumber()))
             : 1;
}

struct GridArea {
  int column = 0;
  int row = 0;
  int columnSpan = 1;
  int rowSpan = 1;
};

/** Places the children in cells (05 § 5.4.3); a line of 0 is automatic. */
std::vector<GridArea> placeGrid(const std::vector<GridArea>& requests, int declaredColumns,
                                int* outColumns, int* outRows) {
  int columns = std::max(1, declaredColumns);
  for (const GridArea& r : requests) {
    if (r.column != 0) columns = std::max(columns, r.column - 1 + r.columnSpan);
  }
  std::vector<std::vector<bool>> occupied;
  const auto free = [&](int row, int col, int rs, int cs) {
    if (col + cs > columns) return false;
    for (int y = row; y < row + rs; y++) {
      if (y >= static_cast<int>(occupied.size())) continue;
      const std::vector<bool>& line = occupied[static_cast<size_t>(y)];
      for (int x = col; x < col + cs; x++) {
        if (x < static_cast<int>(line.size()) && line[static_cast<size_t>(x)]) return false;
      }
    }
    return true;
  };
  const auto take = [&](const GridArea& a) {
    for (int y = a.row; y < a.row + a.rowSpan; y++) {
      if (y >= static_cast<int>(occupied.size())) occupied.resize(static_cast<size_t>(y) + 1);
      std::vector<bool>& line = occupied[static_cast<size_t>(y)];
      for (int x = a.column; x < a.column + a.columnSpan; x++) {
        if (x >= static_cast<int>(line.size())) line.resize(static_cast<size_t>(x) + 1, false);
        line[static_cast<size_t>(x)] = true;
      }
    }
  };
  std::vector<GridArea> areas(requests.size());
  std::vector<bool> placed(requests.size(), false);
  // 1. Both lines given.
  for (size_t i = 0; i < requests.size(); i++) {
    const GridArea& r = requests[i];
    if (r.column == 0 || r.row == 0) continue;
    areas[i] = {r.column - 1, r.row - 1, r.columnSpan, r.rowSpan};
    placed[i] = true;
    take(areas[i]);
  }
  // 2. One line given: the first free position along the other axis.
  for (size_t i = 0; i < requests.size(); i++) {
    const GridArea& r = requests[i];
    if ((r.column == 0) == (r.row == 0)) continue;
    const int cs = std::min(r.columnSpan, columns);
    GridArea a;
    bool found = false;
    if (r.column != 0) {
      const int col = r.column - 1;
      for (int row = 0; !found; row++) {
        if (free(row, col, r.rowSpan, r.columnSpan)) {
          a = {col, row, r.columnSpan, r.rowSpan};
          found = true;
        }
      }
    } else {
      const int row = r.row - 1;
      for (int col = 0; col + cs <= columns && !found; col++) {
        if (free(row, col, r.rowSpan, cs)) {
          a = {col, row, cs, r.rowSpan};
          found = true;
        }
      }
      // The row is full: overlap at its first column.
      if (!found) a = {0, row, cs, r.rowSpan};
    }
    areas[i] = a;
    placed[i] = true;
    take(a);
  }
  // 3. Automatic: the first free cell, row by row.
  for (size_t i = 0; i < requests.size(); i++) {
    const GridArea& r = requests[i];
    if (r.column != 0 || r.row != 0) continue;
    const int cs = std::min(r.columnSpan, columns);
    GridArea a;
    bool found = false;
    for (int row = 0; !found; row++) {
      for (int col = 0; col + cs <= columns && !found; col++) {
        if (free(row, col, r.rowSpan, cs)) {
          a = {col, row, cs, r.rowSpan};
          found = true;
        }
      }
    }
    areas[i] = a;
    placed[i] = true;
    take(a);
  }
  int rows = 0;
  for (size_t i = 0; i < areas.size(); i++) {
    if (placed[i]) rows = std::max(rows, areas[i].row + areas[i].rowSpan);
  }
  *outColumns = columns;
  *outRows = rows;
  return areas;
}

std::vector<double> sizeTracks(const std::vector<GridTrack>& declared, int count,
                               const std::vector<double>& content, const Num& available,
                               double gap) {
  std::vector<GridTrack> tracks;
  for (int i = 0; i < count; i++) {
    tracks.push_back(static_cast<size_t>(i) < declared.size() ? declared[static_cast<size_t>(i)]
                                                              : GridTrack());
  }
  const auto contentAt = [&](size_t i) { return i < content.size() ? content[i] : 0.0; };
  std::vector<double> sizes;
  for (size_t i = 0; i < tracks.size(); i++) {
    sizes.push_back(tracks[i].kind == 0 ? tracks[i].value : tracks[i].kind == 2 ? contentAt(i) : 0);
  }
  double frSum = 0;
  for (const GridTrack& t : tracks) {
    if (t.kind == 1) frSum += t.value;
  }
  if (frSum <= 0) return sizes;
  if (!available) {
    // Hugging: one fr fits the largest content per fr factor.
    double unit = 0;
    for (size_t i = 0; i < tracks.size(); i++) {
      if (tracks[i].kind == 1 && tracks[i].value > 0) {
        unit = std::max(unit, contentAt(i) / tracks[i].value);
      }
    }
    for (size_t i = 0; i < tracks.size(); i++) {
      if (tracks[i].kind == 1) sizes[i] = tracks[i].value * unit;
    }
    return sizes;
  }
  double used = std::max(0, count - 1) * gap;
  for (size_t i = 0; i < tracks.size(); i++) {
    if (tracks[i].kind != 1) used += sizes[i];
  }
  const double remaining = std::max(0.0, *available - used);
  for (size_t i = 0; i < tracks.size(); i++) {
    if (tracks[i].kind == 1) sizes[i] = (remaining * tracks[i].value) / frSum;
  }
  return sizes;
}

std::vector<double> trackStarts(const std::vector<double>& sizes, double gap) {
  std::vector<double> out;
  double at = 0;
  for (const double s : sizes) {
    out.push_back(at);
    at += s + gap;
  }
  return out;
}

double tracksLength(const std::vector<double>& sizes, double gap) {
  double sum = 0;
  for (const double s : sizes) sum += s;
  return sum + std::max(0.0, static_cast<double>(sizes.size()) - 1) * gap;
}

/** `alignSelf` of a grid child: `auto` stretches. 0 start, 1 center, 2 end, 3 stretch. */
int cellAlign(const NodeInst* n) {
  const Value& a = propValue(n, "alignSelf");
  const std::string s = a.isString() ? utf8(a) : std::string();
  return s == "start" ? 0 : s == "center" ? 1 : s == "end" ? 2 : 3;
}

std::pair<double, double> placeInCell(LayoutEnv& env, NodeInst* n, bool h, double cell,
                                      const std::function<double()>& content) {
  const AxisSpec spec = axisSpec(env, n, h);
  const int align = cellAlign(n);
  const double raw = spec.size.kind == AxisSize::kFill ||
                             (spec.size.kind == AxisSize::kHug && align == 3)
                         ? cell
                     : spec.size.kind == AxisSize::kNumber ? spec.size.value
                                                           : content();
  const double size = clampSize(raw, spec.min, spec.max);
  const double offset = align == 1 ? (cell - size) / 2 : align == 2 ? cell - size : 0;
  return {offset, size};
}

double gridContribution(LayoutEnv& env, NodeInst* n, bool h, const Num& width) {
  const AxisSpec spec = axisSpec(env, n, h);
  if (spec.size.kind == AxisSize::kNumber) return clampSize(spec.size.value, spec.min, spec.max);
  const Kind kind = layoutKind(n);
  if (h) {
    const AxisSpec vs = axisSpec(env, n, false);
    const Num hh = vs.size.kind == AxisSize::kNumber ? Num(clampSize(vs.size.value, vs.min, vs.max))
                                                     : Num();
    return clampSize(measureContent(env, n, kind, Num(), hh, Num()).first, spec.min, spec.max);
  }
  return clampSize(measureContent(env, n, kind, width, Num(), width).second, spec.min, spec.max);
}

std::pair<double, double> layoutGrid(LayoutEnv& env, NodeInst* g, const Num& w, const Num& h,
                                     bool final) {
  double pad[4];
  insetsOf(propValue(g, "padding"), pad);
  const double pt = pad[0], pr = pad[1], pb = pad[2], pl = pad[3];
  const double gapProp = numProp(g, "gap", 0);
  const double gap = std::isfinite(gapProp) ? gapProp : 0;
  std::vector<GridTrack> cols;
  std::vector<GridTrack> rows;
  std::vector<std::string> invalid;
  parseTracks(propValue(g, "gridColumns"), cols, invalid);
  parseTracks(propValue(g, "gridRows"), rows, invalid);
  if (!invalid.empty()) {
    std::string list;
    for (const std::string& i : invalid) list += (list.empty() ? "" : ", ") + i;
    env.warn(g, "layout.invalidTrack",
             "Grid tracks must be \"<px>\", \"<n>fr\" or \"auto\"; " + list + " used as auto");
  }
  auto cf = std::make_shared<Frame>();
  cf->h = axisFrame(w, childRef(env, g, true));
  cf->v = axisFrame(h, childRef(env, g, false));
  if (final) {
    g->childFrame = cf;
    g->bodyDirty = false;
  }
  std::vector<NodeInst*> flow;
  for (NodeInst* c : g->children) {
    if (!isVisibleProp(c)) {
      if (final) clearLayout(env, c);
    } else if (inFlowOf(c)) {
      flow.push_back(c);
    }
  }
  std::vector<GridArea> requests;
  for (NodeInst* c : flow) {
    requests.push_back({lineOf(propValue(c, "gridColumn")), lineOf(propValue(c, "gridRow")),
                        spanOf(propValue(c, "gridColumnSpan")), spanOf(propValue(c, "gridRowSpan"))});
  }
  int nCols = 0;
  int placedRows = 0;
  const std::vector<GridArea> areas =
      placeGrid(requests, static_cast<int>(cols.size()), &nCols, &placedRows);
  const int nRows = std::max(placedRows, static_cast<int>(rows.size()));
  const Num availW = w ? Num(std::max(0.0, *w - pl - pr)) : Num();
  const Num availH = h ? Num(std::max(0.0, *h - pt - pb)) : Num();
  const auto measures = [](const std::vector<GridTrack>& tracks, int i, bool hug) {
    const int kind = static_cast<size_t>(i) < tracks.size() ? tracks[static_cast<size_t>(i)].kind : 2;
    return kind == 2 || (kind == 1 && hug);
  };
  // Columns.
  std::unordered_map<NodeInst*, double> widthOf;
  const auto contentW = [&](NodeInst* c) {
    const auto it = widthOf.find(c);
    if (it != widthOf.end()) return it->second;
    const double v = gridContribution(env, c, true, Num());
    widthOf[c] = v;
    return v;
  };
  std::vector<double> colContent(static_cast<size_t>(nCols), 0);
  for (size_t i = 0; i < flow.size(); i++) {
    const GridArea& a = areas[i];
    if (a.columnSpan != 1 || !measures(cols, a.column, !availW)) continue;
    colContent[static_cast<size_t>(a.column)] =
        std::max(colContent[static_cast<size_t>(a.column)], contentW(flow[i]));
  }
  const std::vector<double> colSizes = sizeTracks(cols, nCols, colContent, availW, gap);
  const std::vector<double> colStarts = trackStarts(colSizes, gap);
  const auto span = [](const std::vector<double>& starts, const std::vector<double>& sizes, int at,
                       int n) {
    const double first = static_cast<size_t>(at) < starts.size() ? starts[static_cast<size_t>(at)] : 0;
    const size_t last = static_cast<size_t>(at + n - 1);
    const double lastStart = last < starts.size() ? starts[last] : first;
    const double lastSize = last < sizes.size() ? sizes[last] : 0;
    return std::pair<double, double>(first, lastStart + lastSize - first);
  };
  std::vector<std::pair<double, double>> xs;
  for (size_t i = 0; i < flow.size(); i++) {
    const GridArea& a = areas[i];
    const auto cell = span(colStarts, colSizes, a.column, a.columnSpan);
    NodeInst* c = flow[i];
    const auto place = placeInCell(env, c, true, cell.second, [&] { return contentW(c); });
    xs.push_back({pl + cell.first + place.first, place.second});
  }
  // Rows, at the children's final widths.
  std::vector<double> rowContent(static_cast<size_t>(nRows), 0);
  std::unordered_map<NodeInst*, double> heightOf;
  const auto contentH = [&](NodeInst* c, double width) {
    const auto it = heightOf.find(c);
    if (it != heightOf.end()) return it->second;
    const double v = gridContribution(env, c, false, Num(width));
    heightOf[c] = v;
    return v;
  };
  for (size_t i = 0; i < flow.size(); i++) {
    const GridArea& a = areas[i];
    if (a.rowSpan != 1 || !measures(rows, a.row, !availH)) continue;
    rowContent[static_cast<size_t>(a.row)] =
        std::max(rowContent[static_cast<size_t>(a.row)], contentH(flow[i], xs[i].second));
  }
  const std::vector<double> rowSizes = sizeTracks(rows, nRows, rowContent, availH, gap);
  const std::vector<double> rowStarts = trackStarts(rowSizes, gap);
  const double fw = w ? *w : pl + pr + tracksLength(colSizes, gap);
  const double fh = h ? *h : pt + pb + tracksLength(rowSizes, gap);
  if (!final) return {fw, fh};
  cf->h.actual = fw;
  cf->v.actual = fh;
  for (size_t i = 0; i < flow.size(); i++) {
    const GridArea& a = areas[i];
    NodeInst* c = flow[i];
    const double x = xs[i].first;
    const double width = xs[i].second;
    const auto cell = span(rowStarts, rowSizes, a.row, a.rowSpan);
    const auto place = placeInCell(env, c, false, cell.second, [&] { return contentH(c, width); });
    c->parentFrame = cf;
    c->rootSpec = nullptr;
    visit(env, c);
    layoutBody(env, c, layoutKind(c), width, place.second);
    const double box[4] = {x, pt + cell.first + place.first, width, place.second};
    env.setBox(c, box);
  }
  // `ignoreLayout` children: absolutely, by x/y inside the grid's box (02 § 2.6.1).
  for (NodeInst* c : g->children) {
    if (isVisibleProp(c) && !inFlowOf(c)) layoutNode(env, c, cf, nullptr);
  }
  // The tracks, for the editor's grid lines (`getGridTracks`).
  g->gridColumns.clear();
  g->gridRows.clear();
  for (size_t i = 0; i < colSizes.size(); i++) g->gridColumns.push_back({pl + colStarts[i], colSizes[i]});
  for (size_t i = 0; i < rowSizes.size(); i++) g->gridRows.push_back({pt + rowStarts[i], rowSizes[i]});
  g->hasGridTracks = true;
  return {fw, fh};
}


// -------------------------------------------------------------------------------------------------
// Virtualized repeaters (02 § 2.6.11, `virtual.ts`)
// -------------------------------------------------------------------------------------------------

int itemIndexOf(const NodeInst* c) { return c->doc->hasItem ? c->doc->item.index : -1; }

/** 0 start, 1 center, 2 end, 3 stretch; -1 none. */
int alignCode(const Value& v) {
  if (!v.isString()) return -1;
  const std::string s = utf8(v);
  return s == "start" ? 0 : s == "center" ? 1 : s == "end" ? 2 : s == "stretch" ? 3 : -1;
}

std::pair<double, double> layoutVirtual(LayoutEnv& env, NodeInst* n, const Num& w, const Num& h,
                                        bool body) {
  const bool row = propValue(n, "direction").isString() && utf8(propValue(n, "direction")) == "row";
  double pad[4];
  insetsOf(propValue(n, "padding"), pad);
  const double pt = pad[0], pr = pad[1], pb = pad[2], pl = pad[3];
  const double gap = numProp(n, "gap", 0);
  int align = alignCode(propValue(n, "alignItems"));
  if (align < 0) align = 0;
  const double mainStart = row ? pl : pt;
  const double mainEnd = row ? pr : pb;
  const double crossStart = row ? pt : pl;
  const double crossEnd = row ? pb : pr;
  const Num crossOuter = row ? h : w;
  Num inner = crossOuter ? Num(std::max(0.0, *crossOuter - crossStart - crossEnd)) : Num();
  const bool crossH = !row;
  const std::vector<NodeInst*> kids = n->children;
  NodeInst* first = nullptr;
  for (NodeInst* c : kids) {
    if (itemIndexOf(c) == 0) {
      first = c;
      break;
    }
  }
  if (first == nullptr && !kids.empty()) first = kids[0];
  struct Result {
    double main = 0;
    double cross = 0;
    int align = 0;
  };
  const auto layoutItem = [&](NodeInst* c, const Num& innerCross) {
    const int self = alignCode(propValue(c, "alignSelf"));
    const int eff = self >= 0 ? self : align;
    const AxisSize size = sizeProp(c, crossH);
    const bool stretch = static_cast<bool>(innerCross) &&
                         (size.kind == AxisSize::kFill || (eff == 3 && size.kind == AxisSize::kHug));
    // The main axis offers no free space (`fill` → 0); the cross axis offers the inner size.
    const double crossActual = innerCross ? *innerCross : 0;
    auto frame = std::make_shared<Frame>();
    if (row) {
      frame->h.actual = 0;
      frame->v.actual = crossActual;
    } else {
      frame->h.actual = crossActual;
      frame->v.actual = 0;
    }
    std::shared_ptr<RootSpec> spec;
    if (stretch) {
      const AxisSize own = sizeProp(c, crossH);
      spec = std::make_shared<RootSpec>();
      ForcedAxis forced{true, *innerCross, own.kind == AxisSize::kNumber, own.value};
      if (row) spec->v = forced;
      else spec->h = forced;
    }
    layoutNode(env, c, frame, spec);
    Result r;
    r.main = !c->hasBox ? 0 : row ? c->box[2] : c->box[3];
    r.cross = !c->hasBox ? 0 : row ? c->box[3] : c->box[2];
    r.align = stretch ? 3 : eff;
    return r;
  };
  double pitchMain = 0;
  bool hasFirst = false;
  Result firstResult;
  if (first != nullptr) {
    firstResult = layoutItem(first, inner);
    hasFirst = true;
    pitchMain = firstResult.main;
    // A hug cross axis takes the first item's cross size (uniform items).
    if (!inner) inner = firstResult.cross;
  }
  const int count = n->virtualCount >= 0 ? n->virtualCount : static_cast<int>(kids.size());
  if (body) {
    const double pitch = pitchMain + gap;
    for (NodeInst* c : kids) {
      const Result r = c == first && hasFirst ? firstResult : layoutItem(c, inner);
      const double free = (inner ? *inner : 0) - r.cross;
      const double crossPos = crossStart + (r.align == 1 ? free / 2 : r.align == 2 ? free : 0);
      const int index = std::max(0, itemIndexOf(c));
      const double mainPos = mainStart + index * pitch;
      if (c->hasBox) {
        const double box[4] = {row ? mainPos : crossPos, row ? crossPos : mainPos, c->box[2],
                               c->box[3]};
        env.setBox(c, box);
      }
    }
  }
  const double mainSize = count > 0 ? mainStart + count * pitchMain + (count - 1) * gap + mainEnd
                                    : mainStart + mainEnd;
  const double crossSize = (inner ? *inner : 0) + crossStart + crossEnd;
  return row ? std::pair<double, double>(w ? *w : mainSize, h ? *h : crossSize)
             : std::pair<double, double>(w ? *w : crossSize, h ? *h : mainSize);
}

std::pair<double, double> layoutVirtualBody(LayoutEnv& env, NodeInst* n, const Num& w,
                                            const Num& h, bool body) {
  const auto size = layoutVirtual(env, n, w, h, body);
  if (body) {
    auto cf = std::make_shared<Frame>();
    cf->h = axisFrame(Num(size.first), childRef(env, n, true));
    cf->v = axisFrame(Num(size.second), childRef(env, n, false));
    n->childFrame = cf;
    n->bodyDirty = false;
  }
  return size;
}

std::pair<double, double> measureContent(LayoutEnv& env, NodeInst* n, Kind kind, const Num& w,
                                         const Num& h, const Num& maxWidth) {
  switch (kind) {
    case Kind::kStack: {
      EnvHooks hooks(env);
      double mw = 0;
      double mh = 0;
      env.stack().measure(n, w, h, hooks, &mw, &mh);
      return {mw, mh};
    }
    case Kind::kGrid: {
      const auto size = layoutGrid(env, n, w, h, false);
      const AxisSpec hs = axisSpec(env, n, true);
      const AxisSpec vs = axisSpec(env, n, false);
      return {w ? *w : clampSize(size.first, hs.min, hs.max),
              h ? *h : clampSize(size.second, vs.min, vs.max)};
    }
    case Kind::kVirtual:
      return layoutVirtualBody(env, n, w, h, false);
    case Kind::kAbsolute: {
      const AxisSpec hs = axisSpec(env, n, true);
      const AxisSpec vs = axisSpec(env, n, false);
      return layoutAbsoluteChildren(
          env, n, w, h, [&](double e) { return clampSize(e, hs.min, hs.max); },
          [&](double e) { return clampSize(e, vs.min, vs.max); });
    }
    case Kind::kHost:
      return layoutHosted(env, n, w, h);
    case Kind::kLeaf:
    default: {
      const double cw = w ? *w : env.contentWidth(n, static_cast<bool>(maxWidth), maxWidth ? *maxWidth : 0);
      return {cw, h ? *h : env.contentHeight(n, cw)};
    }
  }
}

void layoutBody(LayoutEnv& env, NodeInst* n, Kind kind, double w, double h) {
  switch (kind) {
    case Kind::kStack: {
      EnvHooks hooks(env);
      env.stack().body(n, w, h, hooks);
      n->bodyDirty = false;
      return;
    }
    case Kind::kGrid:
      layoutGrid(env, n, w, h, true);
      return;
    case Kind::kVirtual:
      layoutVirtualBody(env, n, w, h, true);
      return;
    case Kind::kAbsolute:
      layoutAbsoluteChildren(
          env, n, w, h, [](double e) { return e; }, [](double e) { return e; });
      return;
    case Kind::kHost:
      layoutHosted(env, n, w, h);
      return;
    case Kind::kLeaf:
    default:
      n->childFrame = nullptr;
      n->bodyDirty = false;
      return;
  }
}

}  // namespace

const Value& propValue(const NodeInst* n, const char* prop) {
  const int i = n->info->indexOf(prop);
  if (i < 0 || static_cast<size_t>(i) >= n->values.size()) return kNoValue;
  return n->values[static_cast<size_t>(i)].value;
}

double numProp(const NodeInst* n, const char* prop, double fallback) {
  const Value& v = propValue(n, prop);
  return v.isNumber() ? v.asNumber() : fallback;
}

bool isVisibleProp(const NodeInst* n) {
  const Value& v = propValue(n, "visible");
  return !(v.isBoolean() && !v.asBoolean());
}

bool isContainerType(const NodeInst* n) { return n->type == "group" || n->type == "repeater"; }

static bool propIs(const NodeInst* n, const char* prop, const char* value) {
  const Value& v = propValue(n, prop);
  return v.isString() && utf8(v) == value;
}

bool isVirtual(const NodeInst* n) {
  const Value& virt = propValue(n, "virtualize");
  const Value& wrap = propValue(n, "wrap");
  return n->type == "repeater" && virt.isBoolean() && virt.asBoolean() &&
         propIs(n, "layout", "stack") && !(wrap.isBoolean() && wrap.asBoolean());
}

bool isStack(const NodeInst* n) {
  return isContainerType(n) && propIs(n, "layout", "stack") && !isVirtual(n);
}

bool isGrid(const NodeInst* n) { return isContainerType(n) && propIs(n, "layout", "grid"); }

bool isLiveHost(const NodeInst* n) {
  return (n->type == "instance" || n->type == "navigator") && n->renderType != "placeholder";
}

bool inFlowOf(const NodeInst* n) {
  const Value& ignore = propValue(n, "ignoreLayout");
  return isVisibleProp(n) && !(ignore.isBoolean() && ignore.asBoolean());
}

void insetsOf(const Value& v, double out[4]) {
  out[0] = out[1] = out[2] = out[3] = 0;
  if (v.isNumber() && std::isfinite(v.asNumber())) {
    out[0] = out[1] = out[2] = out[3] = v.asNumber();
    return;
  }
  if (v.isList() && v.size() == 4) {
    for (uint32_t i = 0; i < 4; i++) {
      if (!v.item(i).isNumber()) return;
    }
    for (uint32_t i = 0; i < 4; i++) out[i] = v.item(i).asNumber();
  }
}

AxisSize sizeProp(const NodeInst* n, bool horizontal) {
  const Value& v = propValue(n, horizontal ? "width" : "height");
  if (v.isNumber()) return {AxisSize::kNumber, v.asNumber()};
  if (v.isString()) {
    const std::string s = utf8(v);
    if (s == "hug") return {AxisSize::kHug, 0};
    if (s == "fill") return {AxisSize::kFill, 0};
  }
  return {AxisSize::kNumber, 0};
}

void syncStack(LayoutEnv& env, NodeInst* n) {
  EnvHooks hooks(env);
  env.stack().sync(n, hooks);
}

/**
 * True if what `n` holds decides its size on an axis that it fills: when its stack or grid is
 * itself as large as its content there, `n` is measured like a node that hugs (05 § 5.4.2).
 */
static bool fillsByContent(const NodeInst* n, bool h) {
  const NodeInst* p = n->parent;
  if (p == nullptr || !inFlowOf(n)) return false;
  if (n->docRoot && p->type == "instance") {
    return sizeProp(p, h).kind != AxisSize::kNumber && fillsByContent(p, h);
  }
  if (isGrid(p)) return true;
  if (!isStack(p)) return false;
  const Value& wrap = propValue(p, "wrap");
  const bool across = propIs(p, "direction", "row") != h;
  if (across && wrap.isBoolean() && wrap.asBoolean()) return true;
  return sizedByContent(p, h);
}

bool sizedByContent(const NodeInst* n, bool h) {
  if (n->screenRoot) return false;
  // A component is as large as its instance says, unless that takes the root's size (02 § 2.6.10).
  // What size the root got the last time does not count.
  if (n->docRoot && n->parent != nullptr && n->parent->type == "instance") {
    const AxisSize outer = sizeProp(n->parent, h);
    if (outer.kind == AxisSize::kNumber) return false;
    if (outer.kind == AxisSize::kFill) return fillsByContent(n->parent, h);
  }
  const AxisSize own = sizeProp(n, h);
  return own.kind == AxisSize::kHug || (own.kind == AxisSize::kFill && fillsByContent(n, h));
}

bool sizedByChildren(LayoutEnv& env, NodeInst* p) {
  static_cast<void>(env);
  if (isContainerType(p)) return isGrid(p) || sizedByContent(p, true) || sizedByContent(p, false);
  if (p->type == "instance" && isLiveHost(p)) {
    return sizeProp(p, true).kind == AxisSize::kHug || sizeProp(p, false).kind == AxisSize::kHug;
  }
  return false;
}

void layoutNode(LayoutEnv& env, NodeInst* n, const std::shared_ptr<Frame>& frame,
                const std::shared_ptr<RootSpec>& root) {
  n->parentFrame = frame;
  n->rootSpec = root;
  if (!isVisibleProp(n)) {
    clearLayout(env, n);
    return;
  }
  visit(env, n);
  const Kind kind = layoutKind(n);
  const AxisSpec hs = axisSpec(env, n, true);
  const AxisSpec vs = axisSpec(env, n, false);
  double x = 0;
  double y = 0;
  Num w;
  Num h;
  if (root && root->h.set) {
    w = root->h.size;
  } else if (hs.size.kind != AxisSize::kHug) {
    const auto p = placeAxis(hs, frame->h, [] { return 0.0; });
    x = p.first;
    w = p.second;
  }
  if (root && root->v.set) {
    h = root->v.size;
  } else if (vs.size.kind != AxisSize::kHug) {
    const auto p = placeAxis(vs, frame->v, [] { return 0.0; });
    y = p.first;
    h = p.second;
  }
  if (kind == Kind::kAbsolute) {
    // Children determine hug axes; placeAxis applies the constraint and min/max to the extent.
    const auto size = layoutAbsoluteChildren(
        env, n, w, h,
        [&](double e) {
          const auto p = placeAxis(hs, frame->h, [e] { return e; });
          x = p.first;
          return p.second;
        },
        [&](double e) {
          const auto p = placeAxis(vs, frame->v, [e] { return e; });
          y = p.first;
          return p.second;
        });
    w = size.first;
    h = size.second;
  } else {
    if (!w || !h) {
      if (kind == Kind::kLeaf) {
        if (!w) {
          const auto p = placeAxis(hs, frame->h, [&] { return env.contentWidth(n, false, 0); });
          x = p.first;
          w = p.second;
        }
        const double width = *w;
        if (!h) {
          const auto p = placeAxis(vs, frame->v, [&] { return env.contentHeight(n, width); });
          y = p.first;
          h = p.second;
        }
      } else {
        const auto c = measureContent(env, n, kind, w, h, Num());
        if (!w) {
          const auto p = placeAxis(hs, frame->h, [&] { return c.first; });
          x = p.first;
          w = p.second;
        }
        if (!h) {
          const auto p = placeAxis(vs, frame->v, [&] { return c.second; });
          y = p.first;
          h = p.second;
        }
      }
    }
    layoutBody(env, n, kind, *w, *h);
  }
  // Authored x/y of a document root are ignored: the root sits at its host's origin.
  if (n->docRoot) {
    x = 0;
    y = 0;
  }
  const double box[4] = {x, y, *w, *h};
  env.setBox(n, box);
}

}  // namespace artz::logic
