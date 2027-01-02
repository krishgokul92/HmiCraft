// The player (05): the C++ form of `packages/runtime-core/src/create-player.ts`. Function names
// and the order of work follow it, so that both can be read side by side.
#include "artz/logic/player.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <deque>
#include <memory>
#include <set>
#include <string_view>
#include <unordered_set>

#include "can.h"
#include "data.h"
#include "feed.h"
#include "artz/expr.h"
#include "artz/locale.h"
#include "artz/math.h"
#include "artz/random.h"
#include "internal.h"
#include "anim.h"
#include "geometry.h"
#include "input.h"
#include "layout.h"
#include "orbit.h"
#include "artz/logic/values.h"

namespace artz::logic {

const char* layerName(Layer layer) {
  switch (layer) {
    case Layer::kDefault:
      return "default";
    case Layer::kAuthored:
      return "authored";
    case Layer::kRuntime:
      return "runtime";
    case Layer::kState:
      return "state";
    case Layer::kAnimation:
      return "animation";
  }
  return "default";
}

namespace {

/** The package entry of the built-in font (`packages/deploy/src/pack.ts`). */
constexpr const char* kBuiltInFontId = "default-font";

/** Largest `dt` of one step (05 § 5.3). */
constexpr double kMaxDtMs = 100;
/** Ghost items shown for an empty repeater in design mode (05 § 5.16). */
constexpr int kGhostItems = 3;
/** The phase-6 settle limit (05 § 5.3). */
constexpr int kSettleIterations = 8;
/** Runaway guard (05 § 5.13). */
constexpr int kMaxActionsPerStep = 1000;

const std::set<std::string> kRenderedTypes = {"group", "rect",    "ellipse", "arc",
                                              "path",  "image",   "text",    "scene",
                                              "group3d", "model", "camera",  "light"};
const std::set<std::string> kHostTypes = {"instance", "repeater", "navigator", "viewport3d"};
const std::set<std::string> kContainers3D = {"scene", "group3d"};
const std::set<std::string> kPressEvents = {"press", "release", "click", "longPress", "cancel"};

bool isNodeLike(const Value* v) {
  return v != nullptr && v->isObject() && isString(field(*v, "id")) && isString(field(*v, "type"));
}

bool isParamDep(const std::string& d) { return depUnder(d, "param"); }
bool isDataDep(const std::string& d) { return depUnder(d, "data"); }
bool isStateDep(const std::string& d) { return depUnder(d, "state"); }
bool isNodeDep(const std::string& d) {
  return depUnder(d, "self") || depUnder(d, "parent") || depUnder(d, "nodes");
}
bool isTimeMsDep(const std::string& d) { return d == "time" || depUnder(d, "time.ms"); }

bool hasTriggerFor(const Value& source, const std::set<std::string>& events) {
  const Value* triggers = field(source, "triggers");
  if (triggers == nullptr || !triggers->isList()) return false;
  for (uint32_t i = 0; i < triggers->size(); i++) {
    const Value* on = field(triggers->item(i), "on");
    if (on != nullptr && on->isString() && events.count(utf8(*on)) > 0) return true;
  }
  return false;
}

bool impliesPressable(const Value& source) { return hasTriggerFor(source, kPressEvents); }

bool pathFilterMatches(const std::string& filter, const std::string& written) {
  return written == filter ||
         (written.compare(0, filter.size(), filter) == 0 && written.size() > filter.size() &&
          written[filter.size()] == '.') ||
         (filter.compare(0, written.size(), written) == 0 && filter.size() > written.size() &&
          filter[written.size()] == '.');
}

bool filtersMatch(const Value& trigger, const std::string& name, const Value& payload) {
  if (stringField(trigger, "on") != name || !isString(field(trigger, "on"))) return false;
  const auto check = [&](const char* filterKey, const char* payloadKey) {
    const Value* f = field(trigger, filterKey);
    if (f == nullptr || !f->isString()) return true;
    const Value* p = field(payload, payloadKey);
    return p != nullptr && p->sameAs(*f);
  };
  if (const Value* path = field(trigger, "path"); path != nullptr && path->isString()) {
    const Value* written = field(payload, "path");
    if (written == nullptr || !written->isString() ||
        !pathFilterMatches(utf8(*path), utf8(*written))) {
      return false;
    }
  }
  return check("key", "key") && check("group", "group") && check("state", "state") &&
         check("timer", "name") && check("animation", "animation");
}

int derivedRank(const std::string& name) {
  static const std::unordered_map<std::string, int> ranks = {
      {"created", 0},     {"pageEnter", 0},     {"dataChanged", 1},
      {"stateExited", 2}, {"stateEntered", 3},  {"themeChanged", 4},
      {"localeChanged", 5}, {"valueChanged", 6}, {"scroll", 7}};
  const auto it = ranks.find(name);
  return it == ranks.end() ? 8 : it->second;
}

/** A derived event queued for phase 6 (05 § 5.3). */
struct Derived {
  int rank = 0;
  int seq = 0;
  std::string name;
  Value payload;
  NodeInst* node = nullptr;
  DocInst* doc = nullptr;
};

/** Document instances whose params or states changed during a refresh. */
/** The name a param dependency reads (`param.<name>…`); empty for all of `param`. */
std::string paramNameOf(const std::string& d) {
  if (d.size() <= 6) return std::string();
  const size_t end = d.find('.', 6);
  return d.substr(6, end == std::string::npos ? std::string::npos : end - 6);
}

struct Changes {
  /** Document instances whose params changed, with the names that did (`*`: all of them). */
  std::map<DocInst*, std::vector<std::string>> params;
  std::set<DocInst*> states;
  bool any() const { return !params.empty() || !states.empty(); }
  void paramsChanged(DocInst* doc, const std::vector<std::string>& names) {
    std::vector<std::string>& list = params[doc];
    for (const std::string& name : names) {
      if (std::find(list.begin(), list.end(), name) == list.end()) list.push_back(name);
    }
  }
};

bool cascades(const std::string& d, DocInst* doc, const Changes& ch) {
  if (isParamDep(d)) {
    const auto it = ch.params.find(doc);
    if (it == ch.params.end()) return false;
    const std::vector<std::string>& names = it->second;
    if (std::find(names.begin(), names.end(), "*") != names.end()) return true;
    const std::string name = paramNameOf(d);
    return name.empty() || std::find(names.begin(), names.end(), name) != names.end();
  }
  return isStateDep(d) && ch.states.count(doc) > 0;
}

/**
 * Which readers of `deps` read something `changed` says changed (06 § 6.7). False when none;
 * else `*all` when the whole (a reader of -1) did, or the readers' indexes in `only`, in order.
 */
template <typename Changed>
bool changedReaders(const std::vector<std::string>& deps, const std::vector<uint8_t>& kinds,
                    uint8_t mask, const std::vector<std::pair<uint32_t, int>>& readers,
                    const Changed& changed, bool* all, std::vector<int>* only) {
  *all = false;
  only->clear();
  bool any = false;
  const bool sorted = kinds.size() == deps.size();
  for (uint32_t k = 0; k < deps.size(); k++) {
    // Kinds that cannot have changed are not looked at.
    if (sorted && (kinds[k] & mask) == 0) continue;
    if (!changed(deps[k])) continue;
    any = true;
    bool read = false;
    for (const auto& r : readers) {
      if (r.first != k) continue;
      read = true;
      if (r.second < 0) {
        *all = true;
        return true;
      }
      if (std::find(only->begin(), only->end(), r.second) == only->end()) only->push_back(r.second);
    }
    if (!read) {
      *all = true;
      return true;
    }
  }
  if (any) std::sort(only->begin(), only->end());
  return any;
}

using DepPred = std::function<bool(const std::string&, DocInst*)>;

/** A failed action (05 § 5.13). */
struct ActionFail {
  bool failed = false;
  std::string code;
  std::string message;
};

ActionFail fail(std::string message, std::string code = "action.failed") {
  return {true, std::move(code), std::move(message)};
}

/** Why targets change (05 § 5.2): the transition a prop's new target starts, or none. */
using Cause = std::function<bool(const std::string& prop, TransitionSpec* out)>;

/**
 * What an action started that `await` can wait for (P1): a key, how it can end, and the node that
 * `over` looks at, if any.
 */
struct Awaited {
  const void* key = nullptr;
  std::function<bool()> over;
  NodeInst* host = nullptr;
};

/** The rest of an action list, held by `await` (03 § 3.3). */
struct Continuation {
  ActionContext ctx;
  std::vector<ActionFrame> frames;
};

/** Timers, waits and delayed calls in (due, order) (05 § 5.3 phase 3). */
class Scheduler {
 public:
  void clear() { items_.clear(); }
  size_t size() const { return items_.size(); }
  int seq() const { return nextSeq_; }
  int reserve() { return nextSeq_++; }
  std::shared_ptr<Scheduled> add(double due, DocInst* doc, std::shared_ptr<Scheduled> item,
                                 int seq = 0) {
    item->due = due;
    item->seq = seq != 0 ? seq : nextSeq_++;
    item->doc = doc;
    item->cancelled = false;
    size_t lo = 0;
    size_t hi = items_.size();
    while (lo < hi) {
      const size_t mid = (lo + hi) >> 1;
      if (before(*items_[mid], *item)) lo = mid + 1;
      else hi = mid;
    }
    items_.insert(items_.begin() + static_cast<std::ptrdiff_t>(lo), item);
    return item;
  }
  /** Takes out the items `pred` selects, with the time each had left (inactive screens). */
  std::vector<std::pair<std::shared_ptr<Scheduled>, double>> suspend(
      const std::function<bool(const Scheduled&)>& pred, double t) {
    std::vector<std::pair<std::shared_ptr<Scheduled>, double>> out;
    std::vector<std::shared_ptr<Scheduled>> keep;
    for (const auto& item : items_) {
      if (item->cancelled || !pred(*item)) {
        keep.push_back(item);
        continue;
      }
      out.push_back({item, std::max(0.0, item->due - t)});
    }
    items_ = keep;
    return out;
  }
  /** Puts suspended items back with the time they had left; returns the new items. */
  std::vector<std::shared_ptr<Scheduled>> resume(
      const std::vector<std::pair<std::shared_ptr<Scheduled>, double>>& items, double t) {
    std::vector<std::shared_ptr<Scheduled>> out;
    for (const auto& e : items) {
      const bool cancelled = e.first->cancelled;
      auto next = add(t + e.second, e.first->doc, std::make_shared<Scheduled>(*e.first));
      next->cancelled = cancelled;
      out.push_back(next);
    }
    return out;
  }
  /** Drops what `next` would drop unrun when it comes due: cancelled items, gone instances. */
  void dropDead() {
    items_.erase(std::remove_if(items_.begin(), items_.end(),
                                [](const std::shared_ptr<Scheduled>& item) {
                                  return item->cancelled ||
                                         (item->doc != nullptr && !item->doc->alive);
                                }),
                 items_.end());
  }
  const std::vector<std::shared_ptr<Scheduled>>& items() const { return items_; }
  /** The next due item queued before this pass, or null. */
  std::shared_ptr<Scheduled> next(double t, int passSeq) {
    for (size_t i = 0; i < items_.size(); i++) {
      const std::shared_ptr<Scheduled>& item = items_[i];
      if (item->due > t) return nullptr;
      if (item->cancelled || (item->doc != nullptr && !item->doc->alive)) {
        items_.erase(items_.begin() + static_cast<std::ptrdiff_t>(i));
        i--;
        continue;
      }
      if (item->seq >= passSeq) continue;
      std::shared_ptr<Scheduled> out = item;
      items_.erase(items_.begin() + static_cast<std::ptrdiff_t>(i));
      return out;
    }
    return nullptr;
  }

 private:
  static bool before(const Scheduled& a, const Scheduled& b) {
    return a.due < b.due || (a.due == b.due && a.seq < b.seq);
  }
  std::vector<std::shared_ptr<Scheduled>> items_;
  int nextSeq_ = 1;
};

class PlayerImpl;

/** What one evaluation sees (06 § 6.4). */
class ScopeHost final : public ExprHost {
 public:
  ScopeHost(PlayerImpl& player, const Scope& scope, const std::string& site, uint32_t count,
            DepRecorder* deps)
      : player_(player), scope_(scope), site_(site), count_(count), deps_(deps) {}
  const Value* root(ExprRoot root, Text name) override;
  bool rootMember(ExprRoot root, const Value& key, const Value** out) override;
  void onDependency(const ExprDependency& dependency) override;
  Value translate(const Value& key, const Value& args) override;
  const LocaleData& locale() override;
  double random(uint32_t callIndex) override;
  double utcOffsetMinutes(double epochMs) override;

 private:
  PlayerImpl& player_;
  const Scope& scope_;
  const std::string& site_;
  uint32_t count_;
  DepRecorder* deps_;
  Value slot_;
};

class PlayerImpl final : public Player, public LayoutEnv, public InputHost, public AnimatorHost {
 public:
  // ---------------------------------------------------------------------------------------------
  // Player API
  // ---------------------------------------------------------------------------------------------

  void load(const Package& package, const PlayerOptions& options) override {
    teardownTree();
    generation_++;
    assetInfo_.clear();
    assetTickets_.clear();
    options_ = options;
    backend_ = options.backend;
    design_ = !options.play;
    t_ = 0;
    depNames_.clear();
    now_ = sampleClock();
    ticked_ = false;
    warned_.clear();
    bindErrors_.clear();
    pinned_.clear();
    scrubs_.clear();
    tablesReady_.clear();
    fontsDirty_ = false;
    counts_.clear();
    derived_.clear();
    pendingData_.clear();
    pendingAt_.clear();
    writtenPaths_.clear();
    inputQueue_.clear();
    overrideQueue_.clear();
    canOwn_.clear();
    simulateChanged_ = false;
    hasModel_ = false;
    scheduler_.clear();
    transNodes_.clear();
    completions_.clear();
    input_.reset();
    focus_.reset();
    feedHub_.close();
    tables_.clear();
    timeScale_ = 1;
    paused_ = false;
    bundle_ = std::make_unique<Bundle>();
    std::string error;
    if (!bundle_->read(package, &error)) {
      emit("error", nullptr, ObjectMaker().set("code", text("player.exception"))
                                 .set("message", text("load: " + error)).finish());
    }
    applyProjectSettings();
    rebuildData();
    rootDocId_ = options.rootDocId.empty() ? bundle_->projectString("startScreen")
                                           : options.rootDocId;
    buildRoot();
    loadAssets();
  }

  FrameStats step(double dtMs) override {
    sweep();
    return design_ ? designStep(dtMs) : playStep(dtMs, false);
  }

  void dispatch(const Value& input) override {
    // Design mode ignores input (05 § 5.16); Play mode queues it for phase 2 (05 § 5.7).
    if (design_ || paused_ || bundle_ == nullptr) return;
    inputQueue_.push_back(input);
  }

  void setDataOverride(const std::string& path, const Value& value) override {
    // 05 § 5.9: applied in phase 4 of the next step; none clears. Play mode only.
    if (design_ || !hasModel_) return;
    overrideQueue_.push_back({path, value});
  }

  void writeData(const std::string& path, const Value& value) override {
    if (design_ || !hasModel_) return;
    writeQueue_.push_back({path, value});
  }

  void simulate(bool on) override {
    // As the overrides: in phase 4 of the next step.
    if (options_.simulate == on) return;
    options_.simulate = on;
    simulateChanged_ = !simulateChanged_;
  }

  // CAN signals (P1, 05 § 5.9.1) ------------------------------------------------------------------

  void canFrame(const Value& frame) override {
    if (design_ || !hasModel_) return;
    canQueue_.push_back(frame);
  }

  void canReplay(const Value& frames, double speed, bool loop) override {
    if (design_ || !hasModel_) return;
    can_.replay(frames, speed, loop, t_);
  }

  bool canSimulate(const std::string& source, const std::string& message, bool on) override {
    return !design_ && can_.simulate(source, message, on, &canOwn_);
  }

  Value canState(double since) override {
    return design_ || can_.empty() ? Value() : can_.state(since);
  }

  void onCanFrame(std::function<void(const Value& frame)> listener) override {
    canListeners_.push_back(std::move(listener));
  }

  void control(const Value& cmd) override {
    if (design_) return;
    const std::string type = stringField(cmd, "type");
    if (type == "pause") {
      paused_ = true;
      inputQueue_.clear();
    } else if (type == "resume") {
      paused_ = false;
    } else if (type == "restart") {
      restart();
    } else if (type == "step") {
      const Value* dt = field(cmd, "dtMs");
      playStep(dt != nullptr && dt->isNumber() ? dt->asNumber() : 0, true);
    } else if (type == "timeScale") {
      const Value* v = field(cmd, "value");
      if (v != nullptr && v->isNumber() && std::isfinite(v->asNumber())) {
        timeScale_ = std::min(2.0, std::max(0.0, v->asNumber()));
      }
    }
  }

  void setTheme(const std::string& theme) override { changeTheme(theme); }
  void setLocale(const std::string& locale) override { changeLocale(locale); }

  Value getDisplayedValue(const std::string& path, const std::string& prop) override {
    const auto it = byPath_.find(path);
    if (it == byPath_.end()) return Value();
    NodeInst* n = it->second;
    const int i = n->info->indexOf(prop);
    if (i < 0 && n->model && keyedPropDef(n->type, prop) != nullptr) {
      // An override key nothing sets shows the model's own value (02 § 2.14.2).
      const Value* info = modelInfoOf(n);
      return ObjectMaker()
          .set("value", info == nullptr ? Value::null() : keyedModelDefault(*info, prop))
          .set("layer", text("default"))
          .finish();
    }
    if (i < 0) return Value();
    const Resolved& r = n->values[static_cast<size_t>(i)];
    return ObjectMaker().set("value", r.value).set("layer", text(layerName(r.layer))).finish();
  }

  Value getLayoutBox(const std::string& path) override {
    ensureLayout();
    const auto it = byPath_.find(path);
    if (it == byPath_.end() || !it->second->hasBox) return Value::null();
    const double* b = it->second->box;
    return ObjectMaker()
        .set("x", Value::number(b[0]))
        .set("y", Value::number(b[1]))
        .set("width", Value::number(b[2]))
        .set("height", Value::number(b[3]))
        .finish();
  }

  Value getWorldBox(const std::string& path) override {
    ensureLayout();
    const auto it = byPath_.find(path);
    if (it == byPath_.end() || !it->second->hasBox || !it->second->hasMatrix) return Value::null();
    NodeInst* n = it->second;
    Matrix2D m = matrixOf(n);
    for (NodeInst* p = n->parent; p != nullptr; p = p->parent) {
      if (!p->hasBox || !p->hasMatrix) return Value::null();
      m = multiply(matrixOf(p), m);
    }
    const double w = n->box[2];
    const double h = n->box[3];
    const double corners[4][2] = {{0, 0}, {w, 0}, {w, h}, {0, h}};
    ListBuilder quad(4);
    for (const auto& c : corners) {
      double x = 0;
      double y = 0;
      apply(m, c[0], c[1], &x, &y);
      quad.add(listOf({Value::number(x), Value::number(y)}));
    }
    return quad.finish();
  }

  Value pick(double x, double y) override { return pickAt(x, y, false); }
  Value pickDrawn(double x, double y) override { return pickAt(x, y, true); }

  Value pickAt(double x, double y, bool drawn) {
    ensureLayout();
    std::vector<std::string> out;
    const std::vector<NodeInst*> roots = topRoots();
    for (size_t i = roots.size(); i-- > 0;) pickIn(roots[i], kIdentity, x, y, out, drawn);
    std::vector<Value> paths;
    for (const std::string& p : out) paths.push_back(text(p));
    return listOf(paths);
  }

  Value getData(const std::string& path) override {
    if (hasModel_) return model_.get(path);
    if (path == "data") return data_;
    if (path.compare(0, 5, "data.") != 0) return Value();
    std::vector<std::string> segs;
    if (!dataSegments(path, &segs)) return Value();
    return getIn(data_, segs);
  }

  Value rootInstancePath() override {
    return doc_ != nullptr && doc_->root != nullptr ? text(doc_->path) : Value::null();
  }

  Value feeds() override { return feedHub_.size() > 0 ? feedHub_.status() : Value(); }

  Value states() override {
    ObjectMaker out;
    for (DocInst* d : docOrder()) {
      if (d->states.isObject() && d->states.size() > 0) out.set(d->path, d->states);
    }
    return out.finish();
  }

  std::vector<std::string> missingFeatures() override {
    return std::vector<std::string>(notBuilt_.begin(), notBuilt_.end());
  }

  void onTrace(std::function<void(const TraceEntry&)> listener) override {
    listeners_.push_back(std::move(listener));
  }
  double time() override { return t_; }

  void dispose() override { teardownTree(); }

  void noteTable(const std::string& id, const PlayerOptions::TableNote* note) override {
    if (note == nullptr) {
      options_.tableNotes.erase(id);
    } else {
      options_.tableNotes[id] = *note;
    }
  }

  Value playState() override {
    return ObjectMaker()
        .set("paused", Value::boolean(paused_))
        .set("timeScale", Value::number(timeScale_))
        .set("simulated", Value::boolean(options_.simulate))
        .set("theme", text(theme_))
        .set("locale", text(locale_))
        .finish();
  }

  void onWrite(std::function<void(const std::string&, const Value&)> listener) override {
    writeListeners_.push_back(std::move(listener));
  }
  void onLog(std::function<void(const LogEntry&)> listener) override {
    logListeners_.push_back(std::move(listener));
  }

  // ---------------------------------------------------------------------------------------------
  // What expressions read (scope.ts)
  // ---------------------------------------------------------------------------------------------

  EvalOutcome evaluate(int ref, const Scope& scope, const std::string& site, DepRecorder* deps) {
    EvalOutcome out;
    if (ref < 0) {
      const BrokenExpression& b = bundle_->broken()[static_cast<size_t>(-ref - 1)];
      out.code = b.code;
      out.message = b.message;
      out.start = b.start;
      out.end = b.end;
      return out;
    }
    // Draws of `random()` depend on how often their place was evaluated (06 § 6.5); only
    // expressions that call it need the count.
    uint32_t c = 0;
    if (bundle_->package().expressions().usesRandom(static_cast<uint32_t>(ref))) {
      uint32_t& count = counts_[scope.owner + '\0' + site];
      c = count++;
    }
    ScopeHost host(*this, scope, site, c, deps);
    ExprError error;
    if (evaluator_.evaluate(bundle_->package().expressions(), static_cast<uint32_t>(ref), host,
                            &out.value, &error)) {
      out.ok = true;
      return out;
    }
    out.code = exprErrorName(error.code);
    out.message = std::string(exprErrorText(error.code)) + " (" + out.code + ")";
    out.start = error.start;
    out.end = error.end;
    return out;
  }

  /** What went wrong in an expression, for the Console: the package has no texts of its own. */
  static const char* exprErrorText(ExprErrorCode code) {
    switch (code) {
      case ExprErrorCode::kUnknownName:
        return "a name in the expression is not known";
      case ExprErrorCode::kType:
        return "a value in the expression is missing or has the wrong type";
      case ExprErrorCode::kIndex:
        return "an index in the expression is outside of the list";
      case ExprErrorCode::kDivideByZero:
        return "the expression divides by zero";
      case ExprErrorCode::kArgument:
        return "a function in the expression cannot use what it is given";
      case ExprErrorCode::kTooDeep:
        return "the expression is nested too deep";
      default:
        return "the expression cannot be worked out";
    }
  }

  /** The text of name `i` of the expression module, made once. */
  const std::string& depName(uint32_t i, Text path) {
    if (i >= depNames_.size()) depNames_.resize(static_cast<size_t>(i) + 1);
    std::string& s = depNames_[i];
    if (s.empty()) s = utf8(path);
    return s;
  }

  const Value* scopeRoot(ExprRoot root, const Scope& scope, Value& slot) {
    switch (root) {
      case ExprRoot::kData:
        return hasModel_ ? &model_.tree() : &data_;
      case ExprRoot::kParam:
        return &scope.doc->params;
      case ExprRoot::kItem:
        return scope.hasItem ? &scope.item : nullptr;
      case ExprRoot::kIndex:
        if (!scope.hasItem) return nullptr;
        slot = Value::number(scope.index);
        return &slot;
      case ExprRoot::kSelf:
        if (scope.node == nullptr) return nullptr;
        return &nodeProps(scope.node);
      case ExprRoot::kParent: {
        if (scope.node == nullptr) return nullptr;
        NodeInst* p = scope.node->parent;
        // Within the same document only (06 § 6.4); a document root has no parent.
        if (p == nullptr || p->doc != scope.node->doc) {
          slot = Value::null();
          return &slot;
        }
        return &nodeProps(p);
      }
      case ExprRoot::kNodes:
        return &nodesValue(scope.doc);
      case ExprRoot::kState:
        return &scope.doc->states;
      case ExprRoot::kTheme:
        slot = text(theme_);
        return &slot;
      case ExprRoot::kLocale:
        slot = text(locale_);
        return &slot;
      case ExprRoot::kScreen:
        return &screenValue_;
      case ExprRoot::kDevice:
        return &deviceValue_;
      case ExprRoot::kTime:
        // One object per value of the clocks, not one per binding that reads them.
        if (timeValue_.isNone() || timeValueT_ != t_ || timeValueNow_ != now_) {
          timeValue_ =
              ObjectMaker().set("now", Value::number(now_)).set("ms", Value::number(t_)).finish();
          timeValueT_ = t_;
          timeValueNow_ = now_;
        }
        return &timeValue_;
      case ExprRoot::kEvent:
        return scope.hasEvent ? &scope.event : nullptr;
      case ExprRoot::kOther:
        return nullptr;
    }
    return nullptr;
  }

  /** `t(key, args)` (02 § 2.11): active locale, then the default locale, else `⟦key⟧`. */
  Value translateCall(const Value& key, const Value& args) {
    translations_++;
    const std::string k = key.isString() ? utf8(key) : str(key);
    const Package& p = bundle_->package();
    const Value keyValue = text(k);
    for (const int l : ctx_.strings) {
      if (l < 0) continue;
      const Package::Message* m = p.findMessage(static_cast<uint32_t>(l), keyValue.asText());
      if (m == nullptr) continue;
      if (m->problem != 0 && evalOwner_ != nullptr) {
        warnOnce(*evalOwner_, "string.plural",
                 "String \"" + k + "\": " + utf8(p.text(m->problem - 1)));
      }
      ObjectBuilder empty;
      const Value out = formatPacked(p, m->parts, p.pluralRule(static_cast<uint32_t>(l)),
                                     args.isObject() ? args : empty.finish());
      return out.isNone() ? text("") : out;
    }
    if (evalOwner_ != nullptr) warnOnce(*evalOwner_, "string.missing", "Missing string \"" + k + "\"");
    return text(missingTranslation(k));
  }

  const LocaleData& localeData() { return *localeData_; }

  double randomFor(const Scope& scope, const std::string& site, uint32_t callIndex,
                   uint32_t count) {
    const Value seedText = toText(seedValue());
    const Value owner = text(scope.owner);
    const Value s = text(site);
    return randomDraw(seedText.asText(), owner.asText(), s.asText(), callIndex, count);
  }

  double utcOffset(double epochMs) {
    return options_.utcOffsetMinutes ? options_.utcOffsetMinutes(epochMs) : 0;
  }

 private:
  // ---------------------------------------------------------------------------------------------
  // Trace and Console (05 § 5.14)
  // ---------------------------------------------------------------------------------------------

  void emit(const std::string& kind, const std::string* path, const Value& detail,
            DocInst* whereDoc = nullptr, NodeInst* whereNode = nullptr, bool hasWhere = false) {
    TraceEntry entry;
    entry.t = t_;
    entry.kind = kind;
    if (path != nullptr) {
      entry.hasPath = true;
      entry.path = *path;
    }
    entry.detail = detail;
    for (auto& fn : listeners_) fn(entry);
    if ((kind == "error" || kind == "warning") && !logListeners_.empty()) {
      std::string message = stringField(detail, "message");
      if (!isString(field(detail, "message"))) {
        message = isString(field(detail, "code")) ? stringField(detail, "code") : kind;
      }
      log1(kind == "error" ? "error" : "warn", message, path, whereDoc, whereNode, hasWhere);
    }
  }

  void log1(const std::string& level, const std::string& message, const std::string* path,
            DocInst* whereDoc, NodeInst* whereNode, bool hasWhere) {
    LogEntry entry;
    entry.level = level;
    entry.message = message;
    entry.t = t_;
    if (hasWhere) {
      entry.hasDocId = true;
      entry.docId = whereDoc->docId;
      if (whereNode != nullptr) {
        entry.hasNodeId = true;
        entry.nodeId = whereNode->id;
      }
    } else if (path != nullptr) {
      const auto n = byPath_.find(*path);
      DocInst* doc = nullptr;
      if (n != byPath_.end()) {
        doc = n->second->doc;
      } else {
        const auto d = docsByPath_.find(*path);
        if (d != docsByPath_.end()) doc = d->second;
      }
      if (doc != nullptr) {
        entry.hasDocId = true;
        entry.docId = doc->docId;
      }
      if (n != byPath_.end()) {
        entry.hasNodeId = true;
        entry.nodeId = n->second->id;
      }
    }
    for (auto& fn : logListeners_) fn(entry);
  }

  void error(const std::string& code, const std::string& message, const std::string* path = nullptr) {
    emit("error", path, ObjectMaker().set("code", text(code)).set("message", text(message)).finish());
  }

  /**
   * Whether a message is new at its place. A message may name a value, and a value from the car is
   * another one in every frame: after `kMostMessages` a place has said enough. Lists with new items
   * make new places all the time, so there is a limit for them too.
   */
  bool firstTime(const std::string& place, const std::string& message) {
    constexpr size_t kMostMessages = 20;
    constexpr size_t kMostPlaces = 5000;
    if (warned_.size() >= kMostPlaces && warned_.count(place) == 0) warned_.clear();
    std::set<std::string>& said = warned_[place];
    return said.size() < kMostMessages && said.insert(message).second;
  }

  void warnOnce(const std::string& path, const std::string& code, const std::string& message,
                const std::string* prop = nullptr) {
    const std::string place = path + '\0' + code + '\0' + (prop == nullptr ? std::string() : *prop);
    if (!firstTime(place, message)) return;
    ObjectMaker d;
    d.set("code", text(code)).set("message", text(message));
    if (prop != nullptr) d.set("prop", text(*prop));
    emit("warning", &path, d.finish());
  }

  void errorOnce(const std::string& path, const std::string& code, const std::string& message) {
    if (!firstTime("error" + std::string(1, '\0') + path + '\0' + code, message)) return;
    emit("error", &path, ObjectMaker().set("code", text(code)).set("message", text(message)).finish());
  }

  void reportResolveWarnings(const std::string& path, const std::vector<ResolveWarning>& warnings) {
    for (const ResolveWarning& w : warnings) warnOnce(path, w.code, w.message, &w.prop);
  }

  /** Traces binding errors once per binding until its error changes (05 § 5.14). */
  void reportBindingErrors(const std::string& path, const std::vector<BindingError>& errors,
                           const std::vector<std::string>& bound) {
    std::set<std::string> failed;
    for (const BindingError& e : errors) {
      failed.insert(e.prop);
      const std::string key = path + '\0' + e.prop;
      const std::string id = e.code + '\0' + e.message;
      const auto it = bindErrors_.find(key);
      if (it != bindErrors_.end() && it->second == id) continue;
      bindErrors_[key] = id;
      emit("error", &path,
           ObjectMaker()
               .set("code", text(e.code))
               .set("message", text("\"" + e.prop + "\": " + e.message))
               .set("prop", text(e.prop))
               .set("start", Value::number(e.start))
               .set("end", Value::number(e.end))
               .finish());
    }
    // Bindings that work again forget their error; without errors there is nothing to forget.
    if (bindErrors_.empty()) return;
    for (const std::string& prop : bound) {
      if (failed.count(prop) == 0) bindErrors_.erase(path + '\0' + prop);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Project, theme, locale, data
  // ---------------------------------------------------------------------------------------------

  void applyProjectSettings() {
    const std::vector<std::string> themes = bundle_->projectList("themes");
    std::string defaultTheme = bundle_->projectString("defaultTheme");
    if (!isString(field(bundle_->project(), "defaultTheme"))) {
      defaultTheme = themes.empty() ? std::string() : themes[0];
    }
    if (std::find(themes.begin(), themes.end(), options_.theme) != themes.end()) {
      theme_ = options_.theme;
    } else {
      // 05 § 5.10: an unknown theme logs an error and changes nothing.
      theme_ = defaultTheme;
      error("theme.unknown",
            "Unknown theme \"" + options_.theme + "\"; using \"" + defaultTheme + "\"");
    }
    const std::vector<std::string> locales = bundle_->projectList("locales");
    defaultLocale_ = bundle_->projectString("defaultLocale");
    if (!isString(field(bundle_->project(), "defaultLocale"))) {
      defaultLocale_ = locales.empty() ? std::string() : locales[0];
    }
    if (std::find(locales.begin(), locales.end(), options_.locale) != locales.end()) {
      locale_ = options_.locale;
    } else {
      locale_ = defaultLocale_;
      error("locale.unknown",
            "Unknown locale \"" + options_.locale + "\"; using \"" + defaultLocale_ + "\"");
    }
    updateFontFallback();
    const Value& d = options_.deviceProfile;
    const Value* w = field(d, "width");
    const Value* h = field(d, "height");
    screenValue_ = ObjectMaker()
                       .set("width", w == nullptr ? Value::null() : *w)
                       .set("height", h == nullptr ? Value::null() : *h)
                       .finish();
    const Value* id = field(d, "id");
    const Value* cls = field(d, "class");
    deviceValue_ = ObjectMaker()
                       .set("id", id == nullptr ? Value::null() : *id)
                       .set("class", cls == nullptr ? Value::null() : *cls)
                       .finish();
    refreshContext();
  }

  void refreshContext() {
    ctx_.bundle = bundle_.get();
    ctx_.tokens = &bundle_->tokens();
    ctx_.theme = theme_;
    ctx_.strings.clear();
    ctx_.strings.push_back(bundle_->language(locale_));
    if (defaultLocale_ != locale_) ctx_.strings.push_back(bundle_->language(defaultLocale_));
    localeText_ = text(locale_);
    localeData_ = &resolveLocale(localeText_.asText());
  }

  /** The session seed (06 § 6.5): the project's `settings.randomSeed`, else the option. */
  Value seedValue() const {
    const Value* settings = field(bundle_->project(), "settings");
    const Value* seed = settings == nullptr ? nullptr : field(*settings, "randomSeed");
    if (seed != nullptr && seed->isNumber()) return *seed;
    return options_.seed.isNone() ? Value::number(0) : options_.seed;
  }

  /** Reads the CSV assets of sequence fields that were not read yet (05 § 5.9). */
  void loadDataAssets(const std::vector<Value>& docs) {
    for (const std::string& id : sequenceSources(docs)) {
      if (tables_.count(id) == 0) readTable(id);
    }
  }

  /** Reads the CSV asset `id` from the package into `tables_`, with its `asset` event. */
  void readTable(const std::string& id) {
    const Package& p = bundle_->package();
    // What the host said of a CSV it could not give (yet).
    const auto note = options_.tableNotes.find(id);
    if (note != options_.tableNotes.end()) {
      TableState& state = tables_[id];
      if (note->second.pending) {
        state.status = TableState::kPending;
        return;
      }
      state.status = TableState::kFailed;
      state.error = note->second.error;
      if (!note->second.silent) {
        emit("asset", nullptr,
             ObjectMaker()
                 .set("code", text("asset.failed"))
                 .set("id", text(id))
                 .set("assetKind", text("data"))
                 .set("error", text(state.error))
                 .finish());
      }
      return;
    }
    {
      const PackageAsset* asset = nullptr;
      for (uint32_t i = 0; i < p.assetCount() && asset == nullptr; i++) {
        if (utf8(p.text(p.asset(i).id)) == id) asset = &p.asset(i);
      }
      if (asset == nullptr) return;
      TableState& state = tables_[id];
      if (asset->kind != AssetKind::kData) {
        state.status = TableState::kFailed;
        state.error = "asset \"" + id + "\" is not a data asset";
        return;
      }
      PackageData data;
      PackedCursor sections = asset->sections;
      if (asset->sectionCount == 0 || p.data(sections.number(), &data) != PackageError::kNone) {
        state.status = TableState::kFailed;
        state.error = "the CSV file could not be read";
      } else {
        state.status = TableState::kReady;
        for (uint32_t c = 0; c < data.columns; c++) {
          state.table.columns.push_back(utf8(p.text(data.columnName(c))));
          state.table.values.push_back(data.column(c));
        }
        state.table.rows = data.rows;
      }
      ObjectMaker detail;
      detail.set("code", text(state.status == TableState::kReady ? "asset.loaded" : "asset.failed"))
          .set("id", text(id))
          .set("assetKind", text("data"));
      if (state.status == TableState::kFailed) detail.set("error", text(state.error));
      emit("asset", nullptr, detail.finish());
    }
  }

  TableLookup tableLookup() {
    return [this](const std::string& id) -> const TableState* {
      const auto it = tables_.find(id);
      return it == tables_.end() ? nullptr : &it->second;
    };
  }

  void rebuildData() {
    std::vector<DataWarning> warnings;
    loadDataAssets(bundle_->dataDocs());
    if (design_) {
      data_ = buildDesignData(bundle_->dataDocs(), tableLookup(), warnings);
      for (const DataWarning& w : warnings) warnOnce(w.path, w.code, w.message);
      return;
    }
    const auto kept = hasModel_ ? model_.overrideEntries()
                                : std::vector<std::pair<std::string, Value>>();
    const Value seed = seedValue();
    const double s = seed.isNumber() ? seed.asNumber() : 0;
    model_.build(bundle_->dataDocs(),
                 static_cast<uint32_t>(static_cast<int64_t>(std::trunc(std::isfinite(s) ? s : 0))),
                 tableLookup(), options_.simulate, warnings);
    if (t_ > 0) {
      model_.updateSignals(t_);
      model_.updateSequences(t_);
    }
    for (const auto& k : kept) model_.setOverride(k.first, k.second);
    hasModel_ = true;
    simulateChanged_ = false;
    canOwn_.clear();
    can_.build(bundle_->dataDocs(), options_.simulate, warnings);
    // Without the simulated bus, a message that the car must keep sending has no values yet.
    for (const CanLoss& l : can_.lost(t_)) model_.setCan(l.path, Value::null());
    for (const DataWarning& w : warnings) warnOnce(w.path, w.code, w.message);
    feedHub_.sync(bundle_->dataDocs(), options_.feeds);
  }

  void changeTheme(const std::string& theme) {
    const std::vector<std::string> themes = bundle_->projectList("themes");
    if (std::find(themes.begin(), themes.end(), theme) == themes.end()) {
      error("theme.unknown", "Unknown theme \"" + theme + "\"");
      return;
    }
    if (theme == theme_) return;
    theme_ = theme;
    refreshContext();
    // 05 § 5.10: in Play mode interpolable props transition over `themeTransitionMs`.
    Cause cause;
    const Value* settings = field(bundle_->project(), "settings");
    const Value* msField = settings == nullptr ? nullptr : field(*settings, "themeTransitionMs");
    const double ms = msField != nullptr && msField->isNumber() && std::isfinite(msField->asNumber()) &&
                              msField->asNumber() >= 0
                          ? msField->asNumber()
                          : 300;
    if (!design_ && ms > 0) {
      TransitionSpec spec;
      spec.durationMs = ms;
      spec.easing.name = "easeInOutCubic";
      cause = [spec](const std::string&, TransitionSpec* out) {
        *out = spec;
        return true;
      };
    }
    refreshAll([](const std::string& d, DocInst*) { return d == kTokensDep || d == "theme"; },
               cause);
    // `$token` keys of running animations follow the theme (at once).
    anim_.contextChanged();
    for (const auto& node : nodes_) {
      NodeInst* n = node.get();
      if (!n->destroyed && n->type == "instance" && n->renderType == "placeholder") queueLayout(n);
    }
    reapplyScrubs();
    if (!design_) queueDerived("themeChanged", ObjectMaker().set("theme", text(theme)).finish(), nullptr, nullptr);
  }

  /** `setLocale` (05 § 5.10): `$t` and `t()` switch immediately; `localeChanged` (Play). */
  void changeLocale(const std::string& locale) {
    const std::vector<std::string> locales = bundle_->projectList("locales");
    if (std::find(locales.begin(), locales.end(), locale) == locales.end()) {
      error("locale.unknown", "Unknown locale \"" + locale + "\"");
      return;
    }
    if (locale == locale_) return;
    locale_ = locale;
    updateFontFallback();
    refreshContext();
    refreshAll([](const std::string& d, DocInst*) { return d == kStringsDep || d == "locale"; });
    anim_.contextChanged();
    reapplyScrubs();
    if (!design_) {
      queueDerived("localeChanged", ObjectMaker().set("locale", text(locale)).finish(), nullptr,
                   nullptr);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Nodes as expressions see them (06 § 6.4)
  // ---------------------------------------------------------------------------------------------

  const Value& nodeProps(NodeInst* n) {
    if (!n->propsValue.isNone()) return n->propsValue;
    ObjectMaker out;
    const Value* behaviors = field(n->source, "behaviors");
    const auto hasBehavior = [&](const char* b) {
      return behaviors != nullptr && logic::has(*behaviors, b);
    };
    const std::vector<PropDef>& defs = n->info->defs;
    const std::vector<Resolved>& values = n->stale ? n->prevValues : n->values;
    const bool* flags = n->stale ? n->prevFlags : nullptr;
    const bool pressed = flags != nullptr ? flags[0] : n->pressed;
    const bool dragging = flags != nullptr ? flags[1] : n->dragging;
    const bool hovered = flags != nullptr ? flags[2] : n->hovered;
    const bool focused = flags != nullptr ? flags[3] : n->focused;
    for (size_t i = 0; i < defs.size(); i++) {
      const PropDef& def = defs[i];
      // Behavior-owned props (02 § 2.7) exist only on nodes with that behavior.
      if (def.source == PropSource::kBehavior &&
          !(behaviors != nullptr && behaviors->isObject() && !def.origin.empty() &&
            logic::has(*behaviors, def.origin))) {
        continue;
      }
      out.set(def.key.isNone() ? text(def.name) : def.key,
              values[i].value.isNone() ? Value::null() : values[i].value);
    }
    // Read-only runtime props (02 § 2.7): the layout of the previous frame.
    out.set("layoutWidth", Value::number(n->hasBox ? n->box[2] : 0));
    out.set("layoutHeight", Value::number(n->hasBox ? n->box[3] : 0));
    if (n->type == "navigator") {
      // 02 § 2.6.12: the top screen of the navigator and its stack depth.
      const size_t depth = n->nav == nullptr ? 0 : n->nav->stack.size();
      out.set("currentScreen", depth == 0 ? Value::null() : text(n->nav->stack.back()->doc->docId));
      out.set("depth", Value::number(static_cast<double>(depth)));
    }
    if (hasBehavior("pressable") || impliesPressable(n->source)) {
      out.set("pressed", Value::boolean(pressed));
      out.set("hovered", Value::boolean(hovered));
    }
    if (hasBehavior("draggable")) out.set("dragging", Value::boolean(dragging));
    if (hasBehavior("focusable")) out.set("focused", Value::boolean(focused));
    if (hasBehavior("scrollable")) {
      double maxX = 0;
      double maxY = 0;
      scrollMax(n, &maxX, &maxY);
      out.set("scrollMaxX", Value::number(maxX));
      out.set("scrollMaxY", Value::number(maxY));
    }
    n->propsValue = out.finish();
    return n->propsValue;
  }

  /**
   * Maximum scroll offsets of a scrollable node (02 § 2.8.3): its content size (the bounding box
   * of its children, plus the far padding of a stack) minus its own size, at least 0.
   */
  void scrollMax(NodeInst* n, double* maxX, double* maxY) override {
    *maxX = 0;
    *maxY = 0;
    if (!n->hasBox) return;
    double right = 0;
    double bottom = 0;
    for (NodeInst* c : n->children) {
      if (!c->hasBox) continue;
      right = std::max(right, c->box[0] + c->box[2]);
      bottom = std::max(bottom, c->box[1] + c->box[3]);
    }
    if (isStack(n) || isGrid(n)) {
      double pad[4];
      insetsOf(propValue(n, "padding"), pad);
      right += pad[1];
      bottom += pad[2];
    }
    *maxX = std::max(0.0, right - n->box[2]);
    *maxY = std::max(0.0, bottom - n->box[3]);
  }

  /**
   * `nodes.<name>` without making all of `nodes`: the `self` object of the node of that name in
   * the scope's document, or null (`*out` null) when there is none.
   */
  bool rootMember(ExprRoot root, const Scope& scope, const Value& key, const Value** out) {
    if (root != ExprRoot::kNodes || scope.doc == nullptr || !key.isString()) return false;
    const auto it = scope.doc->byName.find(utf8(key));
    *out = it == scope.doc->byName.end() || it->second == nullptr ? nullptr : &nodeProps(it->second);
    return true;
  }

  /**
   * `nodes` (06 § 6.4). It changes only when a node's `self` object is made anew or names come
   * and go: in Play mode once a step, as bindings read the previous step.
   */
  const Value& nodesValue(DocInst* doc) {
    if (doc->nodesGen == propsGen_ && !doc->nodesCache.isNone()) return doc->nodesCache;
    ObjectMaker out;
    for (const std::string& name : doc->names) out.set(name, nodeProps(doc->byName[name]));
    doc->nodesCache = out.finish();
    doc->nodesGen = propsGen_;
    return doc->nodesCache;
  }

  /** A node's `self` object is out of date. */
  void dropProps(NodeInst* n) {
    n->propsValue = Value();
    propsGen_++;
  }

  /** A resolve context whose bindings evaluate in `scope`, recording what they read in `rec`. */
  ResolveContext ctxFor(const Scope& scope, DepRecorder& rec) {
    ResolveContext c = ctx_;
    c.reader = &rec.reader;
    c.bind = [this, &scope, &rec](int ref, const std::string& site) {
      // Only needed to forget errors (`reportBindingErrors`), so only kept when there are some.
      if (!bindErrors_.empty()) rec.bound.push_back(site);
      const std::string* owner = evalOwner_;
      evalOwner_ = &scope.owner;
      const bool outer = rec.begin();
      EvalOutcome r = evaluate(ref, scope, site, &rec);
      rec.end(site, outer);
      evalOwner_ = owner;
      return r;
    };
    return c;
  }

  // ---------------------------------------------------------------------------------------------
  // Resolution of props, params and states (05 § 5.1, 05 § 5.2)
  // ---------------------------------------------------------------------------------------------

  NodeResolution resolveProps(NodeInst* n, const std::vector<int>* only,
                              std::map<int, Resolved>* l3) {
    // A model's override keys (02 § 2.14.2) get their slots before anything resolves them.
    if (n->model) ensureModelKeys(n);
    DepRecorder rec;
    // What the props not resolved again read stays read by them.
    const auto again = [only](int p) {
      return std::find(only->begin(), only->end(), p) != only->end();
    };
    if (only != nullptr) rec.seed(std::move(n->deps), std::move(n->depKinds), n->depReaders, again);
    const int before = translations_;
    Scope scope;
    scope.doc = n->doc;
    scope.node = n;
    scope.owner = n->path;
    const ResolveContext ctx = ctxFor(scope, rec);
    const Value* props = field(n->source, "props");
    if (props != nullptr && !props->isObject()) props = nullptr;
    NodeResolution res = resolveNodeProps(*n->info, props, ctx, only, &n->authored);
    bool usesTokens = res.usesTokens;
    bool usesStrings = res.usesStrings;
    // L3: overrides of the current states (later groups already won in `overridesFor`).
    l3->clear();
    std::vector<int> stateTime;
    if (const KeyedRefs* ov = n->doc->overrides.props.get(n->id)) {
      for (const auto& entry : ov->list) {
        const std::string& prop = entry.first;
        const OverrideRef& ref = entry.second;
        const int i = n->info->indexOf(prop);
        if (i < 0) {
          warnOnce(n->path, "state.unknownProp", "State override of unknown prop \"" + prop + "\"",
                   &prop);
          continue;
        }
        if (only != nullptr && std::find(only->begin(), only->end(), i) == only->end()) {
          const auto keep = n->stateVals.find(i);
          if (keep != n->stateVals.end()) (*l3)[i] = keep->second;
          continue;
        }
        const size_t mark = rec.timeSites.size();
        PropDef def = n->info->defs[static_cast<size_t>(i)];
        def.name = ref.site;
        rec.reader = i;
        ValueResolution r = resolveValue(def, ref.value, ctx);
        rec.reader = -1;
        if (rec.timeSites.size() > mark) stateTime.push_back(i);
        res.warnings.insert(res.warnings.end(), r.warnings.begin(), r.warnings.end());
        res.errors.insert(res.errors.end(), r.errors.begin(), r.errors.end());
        usesTokens = usesTokens || r.usesTokens;
        usesStrings = usesStrings || r.usesStrings;
        if (!r.value.isNone()) (*l3)[i] = {r.value, Layer::kState};
      }
    }
    usesStrings = usesStrings || translations_ != before;
    // P1 `smoothMs` (02 § 2.4): does an L1 value or a current override smooth its changes?
    if (!design_) n->smoothable = hasSmoothed(n, n->doc->overrides.props.get(n->id));
    std::vector<int> keep;
    if (only != nullptr) {
      usesTokens = usesTokens || n->usesTokens;
      usesStrings = usesStrings || n->usesStrings;
      rec.prune();
      for (const int i : n->timeProps) {
        if (std::find(only->begin(), only->end(), i) == only->end()) keep.push_back(i);
      }
    }
    if (usesTokens) rec.add(kTokensDep);
    if (usesStrings) rec.add(kStringsDep);
    n->deps = std::move(rec.deps);
    n->depKinds = std::move(rec.kinds);
    n->depReaders = std::move(rec.readers);
    // Props whose bindings read `time.now` (06 § 6.4).
    std::vector<int> timeProps = keep;
    for (const int i : stateTime) {
      if (std::find(timeProps.begin(), timeProps.end(), i) == timeProps.end()) timeProps.push_back(i);
    }
    for (const std::string& site : rec.timeSites) {
      const size_t dot = site.find('.');
      const int i = n->info->indexOf(dot == std::string::npos ? site : site.substr(0, dot));
      if (i >= 0 && std::find(timeProps.begin(), timeProps.end(), i) == timeProps.end()) {
        timeProps.push_back(i);
      }
    }
    std::sort(timeProps.begin(), timeProps.end());
    n->timeProps = timeProps;
    n->timeNow = now_;
    if (!n->timeProps.empty()) timeReaders_ = true;
    for (const std::string& d : n->deps) {
      if (isNodeDep(d)) nodeReaders_ = true;
      if (isTimeMsDep(d)) timeMsReaders_ = true;
    }
    reportResolveWarnings(n->path, res.warnings);
    reportBindingErrors(n->path, res.errors, rec.bound);
    res.usesTokens = usesTokens;
    res.usesStrings = usesStrings;
    return res;
  }

  /**
   * Resolves a document instance's params (02 § 2.9): supplied values in the parent's scope,
   * else the declared default, else null. Returns true if a value changed.
   */
  /**
   * Evaluates a document instance's params, or only the params `only` names. Returns true if one
   * changed; `changedNames` gets the names that did (`*` when the params were new).
   */
  bool computeParams(DocInst* doc, const std::vector<std::string>* only = nullptr,
                     std::vector<std::string>* changedNames = nullptr) {
    const Value* declsField = field(doc->source, "params");
    const Value decls = declsField != nullptr && declsField->isObject() ? *declsField : Value();
    NodeInst* host = doc->host;
    Value supplied;
    std::string site = "params";
    if (host != nullptr && (host->type == "instance" || host->type == "viewport3d")) {
      if (const Value* p = field(host->source, "params"); p != nullptr && p->isObject()) supplied = *p;
      // 05 § 5.5 step 4: param overrides of the host document's current states.
      if (const KeyedRefs* ov = host->doc->appliedParams.get(host->id)) {
        for (const auto& e : ov->list) supplied = withField(supplied, e.first, e.second.value);
      }
    } else if (host != nullptr && host->type == "repeater" && doc->hasItem && !doc->item.ghost) {
      site = "itemParams";
      if (const Value* p = field(host->source, "itemParams"); p != nullptr && p->isObject()) {
        supplied = *p;
      }
    } else if (!doc->navParams.isNone()) {
      supplied = doc->navParams;
    }
    const Value prev = doc->params;
    if (host == nullptr) doc->params = ObjectMaker().finish();
    Scope scope;
    if (host == nullptr) {
      scope.doc = doc;
      scope.owner = doc->path;
    } else {
      scope.doc = host->doc;
      scope.node = host;
      if (doc->hasItem && !doc->item.ghost) {
        scope.hasItem = true;
        scope.item = doc->item.item;
        scope.index = doc->item.index;
      }
      scope.owner = doc->hasItem ? doc->path : host->path;
    }
    DepRecorder rec;
    const int before = translations_;
    const ResolveContext ctx = ctxFor(scope, rec);
    std::vector<std::string> timeParams;
    std::vector<ResolveWarning> warnings;
    std::vector<BindingError> errors;
    bool usesTokens = false;
    bool usesStrings = false;
    ObjectMaker out;
    const auto tryValue = [&](const PropDef& def, const Value& authored) {
      ValueResolution r = resolveValue(def, authored, ctx);
      warnings.insert(warnings.end(), r.warnings.begin(), r.warnings.end());
      errors.insert(errors.end(), r.errors.begin(), r.errors.end());
      usesTokens = usesTokens || r.usesTokens;
      usesStrings = usesStrings || r.usesStrings;
      return r.value;
    };
    for (uint32_t k = 0; decls.isObject() && k < decls.size(); k++) {
      const std::string name = utf8(decls.entry(k).key);
      const Value& decl = decls.entry(k).value;
      if (!decl.isObject()) continue;
      if (only != nullptr && std::find(only->begin(), only->end(), name) == only->end()) {
        const Value* p = field(prev, name);
        out.set(name, p == nullptr ? Value::null() : *p);
        if (std::find(doc->timeParams.begin(), doc->timeParams.end(), name) !=
            doc->timeParams.end()) {
          timeParams.push_back(name);
        }
        continue;
      }
      const size_t mark = rec.timeSites.size();
      PropDef base;
      base.type = stringField(decl, "type", "object");
      base.nullable = true;
      base.def = Value::null();
      if (const Value* values = field(decl, "values"); values != nullptr && values->isList()) {
        base.values = *values;
      }
      base.target = targetOf(base.type, true, base.values, std::string(), &base.knownType);
      Value value;
      rec.reader = static_cast<int>(k);
      if (const Value* s = field(supplied, name)) {
        base.name = site + "." + name;
        value = tryValue(base, *s);
        // A binding in error gives no value. The default would look like one (02 § 2.9).
        if (value.isNone() && isBinding(*s)) value = Value::null();
      }
      if (value.isNone()) {
        if (const Value* d = field(decl, "default")) {
          base.name = "params." + name;
          value = tryValue(base, *d);
        }
      }
      rec.reader = -1;
      out.set(name, value.isNone() ? Value::null() : toValue(value));
      if (rec.timeSites.size() > mark) timeParams.push_back(name);
    }
    if (only != nullptr) {
      // What the params not evaluated again read stays read by them.
      for (const auto& [k, p] : doc->paramReaders) {
        if (p >= 0 && decls.isObject() && static_cast<uint32_t>(p) < decls.size() &&
            std::find(only->begin(), only->end(),
                      utf8(decls.entry(static_cast<uint32_t>(p)).key)) != only->end()) {
          continue;
        }
        rec.addFor(doc->paramDeps[k], p);
      }
    }
    if (usesTokens) rec.add(kTokensDep);
    if (usesStrings || translations_ != before) rec.add(kStringsDep);
    doc->paramDeps = rec.deps;
    doc->paramKinds = rec.kinds;
    doc->paramReaders = rec.readers;
    doc->timeParams = timeParams;
    doc->paramsTimeNow = now_;
    if (!timeParams.empty()) timeReaders_ = true;
    const std::string owner = !doc->hasItem ? (host != nullptr ? host->path : doc->path) : doc->path;
    reportResolveWarnings(owner, warnings);
    reportBindingErrors(owner, errors, rec.bound);
    for (const std::string& d : doc->paramDeps) {
      if (isNodeDep(d)) nodeReaders_ = true;
      if (isTimeMsDep(d)) timeMsReaders_ = true;
    }
    const Value next = out.finish();
    const bool changed = prev.isNone() || !jsonEqual(prev, next);
    doc->params = next;
    if (changed && changedNames != nullptr) {
      if (!prev.isObject() || !next.isObject()) {
        changedNames->push_back("*");
      } else {
        for (uint32_t k = 0; k < next.size(); k++) {
          const ObjectEntry& e = next.entry(k);
          const Value* was = prev.find(e.key);
          if (was == nullptr || !jsonEqual(*was, e.value)) changedNames->push_back(utf8(e.key));
        }
        for (uint32_t k = 0; k < prev.size(); k++) {
          if (next.find(prev.entry(k).key) == nullptr) changedNames->push_back(utf8(prev.entry(k).key));
        }
      }
    }
    return changed;
  }

  /**
   * Sets each state group's state (05 § 5.1 step 3): automatic groups evaluate their rules (first
   * truthy `when`, else `autoElse`, else `initial`), manual groups keep their state (Play mode)
   * or start at `initial`. Returns true if a state changed.
   */
  /**
   * Applies a change of a document instance's states (05 § 5.5): the overrides of the new states
   * become the targets of their props (L3), with the group's transition in Play mode; param
   * overrides pass into instances when the transition starts; `stateExited` then
   * `stateEntered` are queued for phase 6 (Play mode).
   */
  void statesChanged(DocInst* doc, const Value& prev, bool creating) {
    StateOverrides next = overridesFor(doc->source, doc->states);
    const StateOverrides old = doc->overrides;
    doc->overrides = next;
    if (doc->root == nullptr) {
      // Being built: nodes resolve with these overrides, instances get these params.
      doc->appliedParams = next.params;
      return;
    }
    const bool play = !design_ && !creating;
    // A design-mode preview (07 § 7.5) animates like Play, without events.
    const bool animate = play || (previewing_ && !creating);
    std::map<std::string, TransitionSpec> specs;
    std::map<std::string, double> paramDelays;
    for (const GroupDef& g : groupsOf(doc->source)) {
      const Value* fromV = field(prev, g.name);
      const Value* toV = field(doc->states, g.name);
      if (toV == nullptr || (fromV != nullptr && fromV->sameAs(*toV))) continue;
      const std::string from = fromV == nullptr ? std::string() : utf8(*fromV);
      const std::string to = utf8(*toV);
      if (play && fromV != nullptr) {
        emit("state", &doc->path,
             ObjectMaker()
                 .set("group", text(g.name))
                 .set("state", text(to))
                 .set("from", text(from))
                 .finish());
        queueDerived("stateExited",
                     ObjectMaker().set("group", text(g.name)).set("state", text(from)).finish(),
                     nullptr, doc);
        queueDerived("stateEntered",
                     ObjectMaker().set("group", text(g.name)).set("state", text(to)).finish(),
                     nullptr, doc);
      }
      if (!animate) continue;
      const TransitionSpec spec = pickTransition(g, from, to);
      for (const std::string& st : {from, to}) {
        for (const std::string& k : groupKeys(g, st, false)) specs[k] = spec;
        for (const std::string& k : groupKeys(g, st, true)) {
          paramDelays[k.substr(0, k.find('\0'))] = spec.delayMs;
        }
      }
    }
    std::vector<std::string> ids;
    for (const auto& e : old.props.list) ids.push_back(e.first);
    for (const auto& e : next.props.list) {
      if (std::find(ids.begin(), ids.end(), e.first) == ids.end()) ids.push_back(e.first);
    }
    for (const std::string& id : ids) {
      if (sameOverrides(old.props.get(id), next.props.get(id))) continue;
      const auto it = byPath_.find(doc->path + "/" + id);
      if (it == byPath_.end() || it->second->destroyed) continue;
      if (animate) {
        reresolve(it->second, nullptr, [&specs, id](const std::string& prop, TransitionSpec* out) {
          const auto s = specs.find(id + '\0' + prop);
          if (s == specs.end()) return false;
          *out = s->second;
          return true;
        });
      } else {
        reresolve(it->second);
      }
    }
    std::vector<std::string> pids;
    for (const auto& e : old.params.list) pids.push_back(e.first);
    for (const auto& e : next.params.list) {
      if (std::find(pids.begin(), pids.end(), e.first) == pids.end()) pids.push_back(e.first);
    }
    for (const std::string& id : pids) {
      if (sameOverrides(old.params.get(id), next.params.get(id))) continue;
      const auto d = paramDelays.find(id);
      const double delay = d == paramDelays.end() ? 0 : d->second;
      if (play && delay > 0) {
        auto item = std::make_shared<Scheduled>();
        item->kind = Scheduled::kCall;
        item->run = [this, doc, id]() { applyParamOverride(doc, id); };
        scheduler_.add(t_ + delay, doc, item);
      } else {
        applyParamOverride(doc, id);
      }
    }
  }

  /** Passes the current param overrides of node `id` into its instance (05 § 5.5 step 4). */
  void applyParamOverride(DocInst* doc, const std::string& id) {
    const KeyedRefs* current = doc->overrides.params.get(id);
    if (current == nullptr) doc->appliedParams.erase(id);
    else doc->appliedParams.at(id) = *current;
    const auto it = byPath_.find(doc->path + "/" + id);
    if (it == byPath_.end()) return;
    NodeInst* n = it->second;
    if (n->destroyed || (n->type != "instance" && n->type != "viewport3d") ||
        n->renderType == "placeholder" || n->children.empty()) {
      return;
    }
    if (computeParams(n->children[0]->doc)) refreshParams(n->children[0]->doc);
  }

  bool computeStates(DocInst* doc, const std::vector<std::string>* only = nullptr,
                     bool creating = false) {

    const Value* groups = field(doc->source, "stateGroups");
    ObjectMaker out;
    Value outValue;
    DepRecorder rec;
    std::vector<std::string> timeGroups;
    if (groups != nullptr && groups->isList()) {
      for (uint32_t gi = 0; gi < groups->size(); gi++) {
        const Value& g = groups->item(gi);
        if (!g.isObject() || !isString(field(g, "name"))) continue;
        const std::string name = stringField(g, "name");
        const std::string initial = stringField(g, "initial");
        const Value* current = field(doc->states, name);
        if (design_) {
          const auto pin = pinned_.find(doc->path + '\0' + name);
          if (pin != pinned_.end()) {
            out.set(name, text(pin->second));
            continue;
          }
        }
        if (only != nullptr && std::find(only->begin(), only->end(), name) == only->end()) {
          out.set(name, current != nullptr ? *current : text(initial));
          if (std::find(doc->timeGroups.begin(), doc->timeGroups.end(), name) !=
              doc->timeGroups.end()) {
            timeGroups.push_back(name);
          }
          continue;
        }
        const Value* rules = field(g, "auto");
        if (rules == nullptr || !rules->isList()) {
          // A manual group keeps the state an action set (Play), if it still exists.
          bool valid = false;
          if (!design_ && current != nullptr) {
            const Value* states = field(g, "states");
            for (uint32_t s = 0; states != nullptr && states->isList() && s < states->size(); s++) {
              const Value* sn = field(states->item(s), "name");
              valid = valid || (sn != nullptr && sn->sameAs(*current));
            }
          }
          out.set(name, valid ? *current : text(initial));
          continue;
        }
        if (doc->root == nullptr) {
          out.set(name, text(initial));
          continue;
        }
        Value chosen = text(stringField(g, "autoElse", initial));
        if (!isString(field(g, "autoElse"))) chosen = text(initial);
        const size_t mark = rec.timeSites.size();
        for (uint32_t i = 0; i < rules->size(); i++) {
          const Value& rule = rules->item(i);
          const Value* when = field(rule, "when");
          if (when == nullptr || !isExpression(*when) || !isString(field(rule, "state"))) continue;
          const std::string ruleSite =
              "stateGroups." + std::to_string(gi) + ".auto." + std::to_string(i);
          Scope scope;
          scope.doc = doc;
          scope.owner = doc->path;
          const bool outer = rec.begin();
          const EvalOutcome r = evaluate(expressionOf(*when), scope, ruleSite, &rec);
          rec.end(ruleSite, outer);
          if (!r.ok) {
            reportBindingErrors(doc->path, {{ruleSite, r.code, r.message, r.start, r.end}}, {});
            continue;
          }
          if (isTruthy(r.value)) {
            chosen = *field(rule, "state");
            break;
          }
        }
        out.set(name, chosen);
        if (rec.timeSites.size() > mark) timeGroups.push_back(name);
      }
    }
    if (only != nullptr) {
      for (const std::string& d : doc->stateDeps) rec.add(d);
    }
    doc->stateDeps = rec.deps;
    doc->timeGroups = timeGroups;
    doc->statesTimeNow = now_;
    if (!timeGroups.empty()) timeReaders_ = true;
    for (const std::string& d : doc->stateDeps) {
      if (isNodeDep(d)) nodeReaders_ = true;
      if (isTimeMsDep(d)) timeMsReaders_ = true;
    }
    outValue = out.finish();
    const bool changed = doc->states.isNone() || !jsonEqual(doc->states, outValue);
    if (changed) {
      const Value prev = doc->states;
      doc->states = outValue;
      statesChanged(doc, prev, creating);
    }
    return changed;
  }

  // ---------------------------------------------------------------------------------------------
  // Building the tree (05 § 5.1)
  // ---------------------------------------------------------------------------------------------

  DocInst* newDoc(const std::string& docId, const std::string& kind, const std::string& path,
                  NodeInst* host, const Value& source, const ItemInfo* item) {
    docs_.push_back(std::make_unique<DocInst>());
    DocInst* doc = docs_.back().get();
    doc->docId = docId;
    doc->kind = kind;
    doc->path = path;
    doc->host = host;
    doc->parentDoc = host == nullptr ? nullptr : host->doc;
    doc->source = source;
    if (item != nullptr) {
      doc->hasItem = true;
      doc->item = *item;
    }
    doc->params = ObjectMaker().finish();
    doc->states = ObjectMaker().finish();
    doc->paramsTimeNow = now_;
    doc->statesTimeNow = now_;
    docsByPath_[path] = doc;
    docOrderValid_ = false;
    return doc;
  }

  NodeInst* instantiate(DocInst* doc, const Value& rootSrc, NodeInst* parent) {
    // 05 § 5.1 step 5: `created` is dispatched in phase 6, parent before children.
    if (!design_) {
      doc->createdPending = true;
      queueDerived("created", ObjectMaker().finish(), nullptr, doc);
    }
    computeParams(doc);
    computeStates(doc);
    NodeInst* root = buildNode(rootSrc, parent, parent == nullptr ? 0 : parent->depth + 1, doc);
    doc->root = root;
    docOrderValid_ = false;
    if (computeStates(doc, nullptr, true)) refreshStates(doc);
    // 05 § 5.1 step 4 (design mode: off, 05 § 5.16).
    if (!design_) anim_.autoplay(doc);
    return root;
  }

  void buildRoot() {
    const std::string& id = rootDocId_;
    const Value* src = id.empty() ? nullptr : bundle_->get(id);
    if (id.empty() || src == nullptr) {
      error("doc.missing", "Root document \"" + id + "\" not found");
      if (backend_ != nullptr) backend_->setRoot(-1);
      return;
    }
    const DocKindOf kind = bundle_->kindOf(id);
    // 07 § 7.14: a scene is shown at the root in design mode only (the scene editor tab).
    if (kind == DocKindOf::kNone || (kind == DocKindOf::kScene && !design_)) {
      error("doc.unsupportedRoot", "Document \"" + id + "\" cannot be shown at the root");
      if (backend_ != nullptr) backend_->setRoot(-1);
      return;
    }
    if (!isNodeLike(field(*src, "root"))) {
      error("doc.invalid", "Document \"" + id + "\" has no root node");
      if (backend_ != nullptr) backend_->setRoot(-1);
      return;
    }
    if (!design_ && backend_ != nullptr) {
      // The stage holds the root navigator's screens and the overlays (Play mode).
      stageId_ = nextRenderId_++;
      backend_->createNode(stageId_, "group");
      double w = 0;
      double h = 0;
      deviceSize(&w, &h);
      backend_->updateNode(stageId_,
                           ObjectMaker()
                               .set("size", ObjectMaker()
                                                .set("width", Value::number(w))
                                                .set("height", Value::number(h))
                                                .finish())
                               .set("transform", listOf({Value::number(1), Value::number(0),
                                                         Value::number(0), Value::number(1),
                                                         Value::number(0), Value::number(0)}))
                               .set("visible", Value::boolean(true))
                               .finish());
      stageIds_.clear();
      stageRoots_.clear();
      backend_->setRoot(stageId_);
    }
    const std::string kindName =
        kind == DocKindOf::kScreen ? "screen" : kind == DocKindOf::kComponent ? "component" : "scene";
    // 03 § 3.6: the root navigator starts at the start screen (design mode: the shown document).
    navs_.push_back(std::make_unique<Navigator>());
    rootNav_ = navs_.back().get();
    rootNav_->key = "root";
    std::shared_ptr<NavEntry> entry = buildEntry(rootNav_, id, kindName, *src, 0, Value());
    rootNav_->stack = {entry};
    DocInst* doc = entry->doc;
    doc_ = doc;
    NodeInst* root = doc->root;
    if (kind == DocKindOf::kScene) {
      // 07 § 7.14: the scene fills the device frame through a synthetic viewport.
      rootView_ = RootView();
      rootView_.id = nextRenderId_++;
      rootView_.doc = doc;
      rootView_.dirty = true;
      if (backend_ != nullptr) {
        double w = 0;
        double h = 0;
        deviceSize(&w, &h);
        backend_->createNode(rootView_.id, "viewport3d");
        backend_->updateNode(rootView_.id,
                             ObjectMaker()
                                 .set("size", ObjectMaker()
                                                  .set("width", Value::number(w))
                                                  .set("height", Value::number(h))
                                                  .finish())
                                 .set("transform", listOf({Value::number(1), Value::number(0),
                                                           Value::number(0), Value::number(1),
                                                           Value::number(0), Value::number(0)}))
                                 .set("visible", Value::boolean(true))
                                 .finish());
        backend_->setChildren(rootView_.id, {root->renderId});
        backend_->setRoot(rootView_.id);
      }
      markRedraw(nullptr);
      return;
    }
    if (backend_ != nullptr) {
      if (design_) {
        backend_->setRoot(root->renderId);
      } else {
        attachNav(rootNav_);
      }
    }
    queueLayout(root);
    // Virtualized repeaters build their first window now, so its items are created with the
    // rest of the tree.
    if (!virtualReps_.empty()) settleVirtual();
  }


  struct HostTarget {
    std::string status;
    std::string id;
    const Value* doc = nullptr;
    std::string kind;
  };

  HostTarget hostTarget(NodeInst* n) {
    Value raw;
    if (n->type == "instance") {
      if (const Value* v = field(n->source, "component")) raw = *v;
    } else if (n->type == "repeater") {
      if (const Value* v = field(n->source, "template")) raw = *v;
    } else if (n->type == "viewport3d") {
      if (const Value* v = field(n->source, "scene")) raw = *v;
    } else {
      raw = propValue(n, "initialScreen");
    }
    HostTarget t;
    t.id = raw.isString() ? utf8(raw) : std::string();
    const DocKindOf want = n->type == "navigator"     ? DocKindOf::kScreen
                           : n->type == "viewport3d" ? DocKindOf::kScene
                                                     : DocKindOf::kComponent;
    t.kind = want == DocKindOf::kScreen ? "screen" : want == DocKindOf::kScene ? "scene" : "component";
    const Value* doc = t.id.empty() ? nullptr : bundle_->get(t.id);
    if (doc == nullptr || bundle_->kindOf(t.id) != want || !isNodeLike(field(*doc, "root"))) {
      t.status = "missing";
      return t;
    }
    // 02 § 2.9: recursion (direct or indirect) is an error; it becomes a placeholder.
    for (DocInst* d = n->doc; d != nullptr; d = d->parentDoc) {
      if (d->docId == t.id) {
        t.status = "recursive";
        return t;
      }
    }
    t.status = "ok";
    t.doc = doc;
    return t;
  }

  std::string labelOf(NodeInst* n, bool* has) {
    *has = n->renderType == "placeholder";
    if (!*has) return std::string();
    const auto ref = [&](const char* key) {
      const Value* v = field(n->source, key);
      return v != nullptr && v->isString() ? utf8(*v) : std::string("?");
    };
    const auto why = [&]() {
      return hostTarget(n).status == "recursive" ? std::string(" (recursive)") : std::string();
    };
    if (n->type == "instance") return "instance: " + ref("component") + why();
    if (n->type == "repeater") return "repeater: " + ref("template") + why();
    if (n->type == "navigator") {
      const Value v = propValue(n, "initialScreen");
      return "navigator: " + (v.isString() ? utf8(v) : std::string("?")) + why();
    }
    if (n->type == "viewport3d") return "viewport3d: " + ref("scene") + why();
    if (n->type == "path") return "path";
    return "unknown node type \"" + n->type + "\"";
  }

  std::vector<Resolved> targetsOf(NodeInst* n) {
    std::vector<Resolved> out = n->authored;
    for (const auto& r : n->runtime) out[static_cast<size_t>(r.first)] = {r.second, Layer::kRuntime};
    for (const auto& s : n->stateVals) out[static_cast<size_t>(s.first)] = s.second;
    return out;
  }

  NodeInst* buildNode(const Value& src, NodeInst* parent, int depth, DocInst* doc) {
    const bool isDocRoot = parent == nullptr || parent->doc != doc;
    const std::string id = stringField(src, "id");
    const std::string type = stringField(src, "type");
    // Screens and components hold 2D nodes; scenes 3D nodes, with a `scene` node at the root
    // only (02 § 2.14).
    const bool is3d = doc->kind == "scene";
    const bool known = dimensionOf(type) == (is3d ? "3d" : "2d") &&
                       (!is3d || (type == "scene") == isDocRoot);
    nodes_.push_back(std::make_unique<NodeInst>());
    NodeInst* n = nodes_.back().get();
    n->id = id;
    n->type = type;
    n->info = &typeInfo(known ? type : is3d ? "group3d" : "instance");
    if (known && type == "model") n->model = std::make_unique<ModelState>();
    n->is3d = is3d;
    n->renderType = "placeholder";
    n->renderId = nextRenderId_++;
    n->path = doc->path + "/" + id;
    n->depth = depth;
    n->parent = parent;
    n->doc = doc;
    n->docRoot = isDocRoot;
    n->screenRoot = isDocRoot && doc->kind == "screen";
    n->source = src;
    n->seq = nodeSeq_++;
    n->opacityFactor = isDocRoot && doc->hasItem && doc->item.ghost ? 0.5 : 1;
    n->timeNow = now_;
    const Value* editor = field(src, "editor");
    const Value* hidden = editor == nullptr ? nullptr : field(*editor, "hidden");
    n->editorHidden = hidden != nullptr && hidden->isBoolean() && hidden->asBoolean();
    byPath_[n->path] = n;
    const Value* name = field(src, "name");
    if (name != nullptr && name->isString()) {
      const std::string nm = utf8(*name);
      if (doc->byName.emplace(nm, n).second) {
        doc->names.push_back(nm);
        propsGen_++;
      } else if (doc->root != nullptr) {
        // Added to a document that is shown: it may come before the other one.
        namesChanged(doc);
      }
    }
    if (!known) {
      warnOnce(n->path, "node.unknownType",
               is3d ? "\"" + type + "\" is not a 3D node type here; shown as a 3D group"
                    : "Unknown 2D node type \"" + type + "\"");
    }
    // Before its first frame a node's displayed values are its defaults (`self` reads them).
    for (const PropDef& def : n->info->defs) n->values.push_back({def.def, Layer::kDefault});
    n->authored = n->values;
    std::map<int, Resolved> l3;
    NodeResolution res = resolveProps(n, nullptr, &l3);
    n->authored = std::move(res.values);
    n->stateVals = std::move(l3);
    n->usesTokens = res.usesTokens;
    n->usesStrings = res.usesStrings;
    n->values = targetsOf(n);
    if (n->smoothable && !design_) {
      for (size_t i = 0; i < n->values.size(); i++) {
        const Value from = smoothSource(n, static_cast<int>(i), n->values[i]);
        if (!from.isNone()) n->smooth[static_cast<int>(i)] = from;
      }
    }
    dropProps(n);

    HostTarget target;
    const bool isHost = kHostTypes.count(type) > 0;
    if (isHost) {
      target = hostTarget(n);
      if (target.status == "recursive") {
        errorOnce(n->path, "component.recursive",
                  "\"" + target.id +
                      "\" contains itself (directly or indirectly); shown as a placeholder");
      } else if (target.status == "missing" && !design_) {
        errorOnce(n->path, "component.missing", "Document \"" + target.id + "\" not found");
      }
    }
    if (isHost) {
      n->renderType = target.status == "ok" ? (type == "viewport3d" ? "viewport3d" : "group")
                                            : "placeholder";
    } else if (is3d) {
      n->renderType = isDocRoot ? "scene" : known ? type : "group3d";
    } else {
      n->renderType = known && kRenderedTypes.count(type) > 0 ? type : "placeholder";
    }
    if (backend_ != nullptr) backend_->createNode(n->renderId, n->renderType);
    byRenderId_[n->renderId] = n;
    n->label = labelOf(n, &n->hasLabel);
    queueRender(n, true, true);
    if (n->renderType == "viewport3d") viewports_.push_back(n);
    // A new camera may become a viewport's camera (02 § 2.6.13).
    if (type == "camera") touchViewport(doc);

    if (type == "group" || (is3d && (kContainers3D.count(type) > 0 || !known))) {
      const Value* kids = field(src, "children");
      if (kids != nullptr && kids->isList()) {
        for (uint32_t i = 0; i < kids->size(); i++) {
          if (isNodeLike(&kids->item(i))) {
            n->children.push_back(buildNode(kids->item(i), n, depth + 1, doc));
          }
        }
      }
    } else if (isHost && target.status == "ok") {
      if (type == "repeater") {
        n->children = buildItems(n, target);
      } else if (type == "navigator") {
        // 03 § 3.6: a navigator node owns a navigator that starts at its `initialScreen`.
        navs_.push_back(std::make_unique<Navigator>());
        Navigator* nav = navs_.back().get();
        nav->key = n->path;
        nav->host = n;
        n->nav = nav;
        std::shared_ptr<NavEntry> entry = buildEntry(nav, target.id, "screen", *target.doc, 0, Value());
        nav->stack = {entry};
        n->children.push_back(entry->doc->root);
      } else {
        DocInst* hosted = newDoc(target.id, target.kind, n->path, n, *target.doc, nullptr);
        n->children.push_back(instantiate(hosted, *field(*target.doc, "root"), n));
      }
    }
    // The model is loaded already (another instance): its override keys show its own values.
    if (n->model && modelInfoOf(n) != nullptr) refreshModel(n);
    if (!n->children.empty() && backend_ != nullptr) {
      std::vector<int> ids;
      for (NodeInst* c : n->children) ids.push_back(c->renderId);
      backend_->setChildren(n->renderId, ids);
    }
    return n;
  }

  /**
   * The items a repeater shows (02 § 2.6.11, 05 § 5.16): one per element of `items`, keyed by
   * `itemKey` (else the index). An empty list shows three ghost items in design mode.
   */
  std::vector<ItemInfo> repeaterItems(NodeInst* r) {
    const Value items = propValue(r, "items");
    std::vector<ItemInfo> out;
    const uint32_t count = items.isList() ? items.size() : 0;
    if (count == 0) {
      if (!design_) return out;
      for (int i = 0; i < kGhostItems; i++) out.push_back({Value::null(), i, std::to_string(i), true});
      return out;
    }
    const Value* keyExpr = field(r->source, "itemKey");
    std::set<std::string> used;
    DepRecorder deps;
    for (uint32_t index = 0; index < count; index++) {
      const Value item = toValue(items.item(index));
      std::string key = std::to_string(index);
      if (keyExpr != nullptr && isExpression(*keyExpr)) {
        Scope scope;
        scope.doc = r->doc;
        scope.node = r;
        scope.hasItem = true;
        scope.item = item;
        scope.index = static_cast<int>(index);
        scope.owner = r->path;
        const EvalOutcome res = evaluate(expressionOf(*keyExpr), scope, "itemKey", &deps);
        if (res.ok) {
          key = str(res.value);
          reportBindingErrors(r->path, {}, {"itemKey"});
        } else {
          reportBindingErrors(r->path, {{"itemKey", res.code, res.message, res.start, res.end}}, {});
        }
      }
      if (used.count(key) > 0) {
        warnOnce(r->path, "repeater.duplicateKey",
                 "Item key \"" + key + "\" is used twice; the item at index " +
                     std::to_string(index) + " uses its index");
        key = std::to_string(index);
        while (used.count(key) > 0) key += "#";
      }
      used.insert(key);
      out.push_back({item, static_cast<int>(index), key, false});
    }
    return out;
  }

  NodeInst* buildItem(NodeInst* r, const HostTarget& target, const ItemInfo& item) {
    DocInst* doc =
        newDoc(target.id, "component", r->path + "[" + item.key + "]", r, *target.doc, &item);
    return instantiate(doc, *field(*target.doc, "root"), r);
  }

  std::vector<NodeInst*> buildItems(NodeInst* r, const HostTarget& target) {
    std::vector<NodeInst*> out;
    for (const ItemInfo& item : isVirtual(r) ? windowItems(r) : repeaterItems(r)) {
      out.push_back(buildItem(r, target, item));
    }
    return out;
  }

  /**
   * The items a virtualized repeater keeps live (02 § 2.6.11, P1): the first one and those of
   * its window. Item keys are computed once per `items` list.
   */
  std::vector<ItemInfo> windowItems(NodeInst* r) {
    if (std::find(virtualReps_.begin(), virtualReps_.end(), r) == virtualReps_.end()) {
      virtualReps_.push_back(r);
    }
    const Value items = propValue(r, "items");
    const Value* keyExpr = field(r->source, "itemKey");
    const Value key = keyExpr == nullptr ? Value() : *keyExpr;
    auto it = virtualItems_.find(r);
    if (it == virtualItems_.end() || !it->second.items.identical(items) ||
        !jsonEqual(it->second.keyExpr, key)) {
      VirtualItems v;
      v.items = items;
      v.keyExpr = key;
      v.infos = repeaterItems(r);
      it = virtualItems_.insert_or_assign(r, std::move(v)).first;
    }
    const std::vector<ItemInfo>& infos = it->second.infos;
    r->virtualCount = static_cast<int>(infos.size());
    if (infos.empty() || infos[0].ghost) return infos;
    int first = 0;
    int last = 0;
    virtualRange(r, static_cast<int>(infos.size()), &first, &last);
    std::vector<ItemInfo> out;
    if (first > 0 || last < 0) out.push_back(infos[0]);
    for (int i = std::max(0, first); i <= last; i++) out.push_back(infos[static_cast<size_t>(i)]);
    return out;
  }

  static int itemIndex(const NodeInst* c) { return c->doc->hasItem ? c->doc->item.index : -1; }

  /**
   * The window of a virtualized repeater: the item indices whose slot meets its nearest
   * scrollable ancestor's visible part plus one viewport on each side, from the current layout.
   */
  void virtualRange(NodeInst* r, int count, int* outFirst, int* outLast) {
    *outFirst = 0;
    *outLast = -1;
    if (count == 0) return;
    NodeInst* s = r->parent;
    while (s != nullptr && !hasBehavior(s, "scrollable")) s = s->parent;
    *outLast = count - 1;
    if (s == nullptr) return;
    const bool row = propValue(r, "direction").isString() && utf8(propValue(r, "direction")) == "row";
    NodeInst* first = nullptr;
    for (NodeInst* c : r->children) {
      if (itemIndex(c) == 0) {
        first = c;
        break;
      }
    }
    *outLast = 0;
    if (first == nullptr || !first->hasBox || !r->hasBox || !s->hasBox) return;
    double pad[4];
    insetsOf(propValue(r, "padding"), pad);
    double offset = row ? pad[3] : pad[0];
    for (NodeInst* x = r; x != nullptr && x != s; x = x->parent) {
      if (!x->hasBox) return;
      offset += row ? x->box[0] : x->box[1];
    }
    const double pitch = (row ? first->box[2] : first->box[3]) + numProp(r, "gap", 0);
    if (!(pitch > 0) || !std::isfinite(pitch)) {
      *outFirst = 0;
      *outLast = count - 1;
      return;
    }
    const double scroll = numProp(s, row ? "scrollX" : "scrollY", 0);
    const double viewport = row ? s->box[2] : s->box[3];
    const double from = scroll - viewport - offset;
    const double to = scroll + 2 * viewport - offset;
    *outFirst = static_cast<int>(std::max(0.0, std::floor(from / pitch)));
    *outLast = static_cast<int>(std::min(static_cast<double>(count - 1), std::floor(to / pitch)));
  }

  /** Brings every virtualized repeater's live items in line with its window, until stable. */
  void settleVirtual() {
    for (int round = 0; round < 4; round++) {
      ensureLayout();
      bool changed = false;
      const std::vector<NodeInst*> reps = virtualReps_;
      for (NodeInst* r : reps) {
        if (r->destroyed || !isVirtual(r)) {
          virtualReps_.erase(std::remove(virtualReps_.begin(), virtualReps_.end(), r),
                             virtualReps_.end());
          continue;
        }
        if (virtualStale(r)) {
          reconcileItems(r);
          changed = true;
        }
      }
      if (!changed) return;
    }
    ensureLayout();
  }

  bool virtualStale(NodeInst* r) {
    const Value items = propValue(r, "items");
    if (!items.isList() || items.size() == 0) return false;
    int first = 0;
    int last = 0;
    virtualRange(r, static_cast<int>(items.size()), &first, &last);
    std::set<int> want{0};
    for (int i = std::max(0, first); i <= last; i++) want.insert(i);
    if (want.size() != r->children.size()) return true;
    for (NodeInst* c : r->children) {
      if (want.count(itemIndex(c)) == 0) return true;
    }
    return false;
  }

  /** Removes a subtree, innermost first (05 § 5.1), and its render nodes. */
  void destroyNode(NodeInst* n) {
    if (Navigator* nav = n->nav) {
      // Screens of the navigator node that are not shown (inactive or leaving) go too.
      nav->trans = nullptr;
      removeRunningNav(nav);
      std::vector<std::shared_ptr<NavEntry>> all = nav->stack;
      all.insert(all.end(), nav->pending.begin(), nav->pending.end());
      for (const auto& e : all) {
        NodeInst* r = e->doc->root;
        if (r != nullptr && !r->destroyed &&
            std::find(n->children.begin(), n->children.end(), r) == n->children.end()) {
          destroyNode(r);
        }
      }
    }
    for (NodeInst* c : n->children) destroyNode(c);
    if (n->yoga != nullptr) stack_.release(n);
    if (backend_ != nullptr) backend_->removeNode(n->renderId);
    const auto at = byPath_.find(n->path);
    if (at != byPath_.end() && at->second == n) byPath_.erase(at);
    const auto byId = byRenderId_.find(n->renderId);
    if (byId != byRenderId_.end() && byId->second == n) byRenderId_.erase(byId);
    viewports_.erase(std::remove(viewports_.begin(), viewports_.end(), n), viewports_.end());
    clipModels_.erase(std::remove(clipModels_.begin(), clipModels_.end(), n), clipModels_.end());
    redraw_.erase(n->renderId);
    if (n->is3d && !n->docRoot) {
      // The scene lost a node: its viewport draws again; it may have been the camera.
      markRedrawOf(n->doc);
      if (n->type == "camera") touchViewport(n->doc);
    }
    const Value* name = field(n->source, "name");
    if (name != nullptr && name->isString()) {
      const std::string nm = utf8(*name);
      const auto b = n->doc->byName.find(nm);
      if (b != n->doc->byName.end() && b->second == n) {
        // The node may be built again already, in its place or in a group: that one has the name.
        const auto again = byPath_.find(n->path);
        if (again != byPath_.end() && !again->second->destroyed &&
            sameField(again->second->source, n->source, "name")) {
          b->second = again->second;
        } else {
          n->doc->byName.erase(b);
          n->doc->names.erase(std::remove(n->doc->names.begin(), n->doc->names.end(), nm),
                              n->doc->names.end());
        }
        propsGen_++;
        namesChanged(n->doc);
      }
    }
    if (n->docRoot) {
      const auto d = docsByPath_.find(n->doc->path);
      if (d != docsByPath_.end() && d->second == n->doc) docsByPath_.erase(d);
    }
    if (n->docRoot && n->doc->root == n) {
      // 05 § 5.1: timers, waits and transitions of the instance end with it.
      n->doc->alive = false;
      for (auto& timer : n->doc->timers) timer.second->cancelled = true;
      n->doc->timers.clear();
      // Its animations end without events.
      anim_.cancelDoc(n->doc);
      docOrderValid_ = false;
    }
    if (!n->trans.empty()) removeTransNode(n);
    virtualReps_.erase(std::remove(virtualReps_.begin(), virtualReps_.end(), n), virtualReps_.end());
    guided_.erase(std::remove(guided_.begin(), guided_.end(), n), guided_.end());
    guidesDirty_ = true;
    virtualItems_.erase(n);
    n->destroyed = true;
    removedSince_++;
  }

  /**
   * Frees what closed screens and overlays (and other removals) left behind. A removed node is
   * only marked (`destroyed`), and a document instance that went is no longer `alive`; both stay
   * in `nodes_` and `docs_` until nothing points at them. Called at the start of a step once
   * enough were removed. Caches and queues forget them; whatever gives such a pointer a meaning (a
   * live node or document, a navigator, an overlay, an animation, a gesture, focus, a timer, a
   * delayed call, an `await` or a queued event) keeps it, with its parents and documents, for a
   * later sweep.
   */
  void sweep() {
    // ARTZ_SWEEP_ALWAYS (tests under the address checker): at every step, so that a pointer kept
    // after its node was freed shows at once.
    static const bool always = std::getenv("ARTZ_SWEEP_ALWAYS") != nullptr;
    if (removedSince_ == 0 || (!always && removedSince_ < kSweepAfter)) return;
    scheduler_.dropDead();
    std::unordered_set<const void*> held;
    const auto holdNode = [&](NodeInst* n) {
      if (n != nullptr && n->destroyed) held.insert(n);
    };
    const auto holdDoc = [&](DocInst* d) {
      if (d != nullptr && !d->alive) held.insert(d);
    };
    for (const auto& up : nodes_) {
      NodeInst* n = up.get();
      if (n->destroyed) continue;
      holdNode(n->parent);
      holdDoc(n->doc);
      holdNode(n->yogaParent);
      for (NodeInst* c : n->children) holdNode(c);
      for (NodeInst* c : n->yogaKids) holdNode(c);
    }
    for (const auto& up : docs_) {
      DocInst* d = up.get();
      if (!d->alive) continue;
      holdNode(d->host);
      holdDoc(d->parentDoc);
      holdNode(d->root);
      for (const auto& e : d->byName) holdNode(e.second);
    }
    holdDoc(doc_);
    holdDoc(rootView_.doc);
    for (const auto& ov : overlays_) {
      holdDoc(ov->doc);
      holdDoc(ov->opener);
    }
    const auto held3 = [&](const std::shared_ptr<AnimInst>& a) {
      if (!a) return;
      holdDoc(a->doc);
      for (const auto& tr : a->tracks) {
        if (tr) holdNode(tr->node);
      }
    };
    std::function<void(const Scheduled&)> waiting;
    const auto entry = [&](const std::shared_ptr<NavEntry>& e) {
      if (!e) return;
      holdDoc(e->doc);
      for (const auto& s : e->suspendedItems) {
        if (s.first) waiting(*s.first);
      }
    };
    const auto transition = [&](const std::shared_ptr<NavTransition>& tr) {
      if (!tr) return;
      entry(tr->inRole);
      entry(tr->outRole);
      entry(tr->incoming);
      entry(tr->outgoing);
      for (const auto& e : tr->removed) entry(e);
      for (const auto& a : tr->driven) held3(a);
    };
    waiting = [&](const Scheduled& item) {
      holdDoc(item.doc);
      holdDoc(item.ctx.doc);
      holdNode(item.ctx.node);
      if (item.nav != nullptr) holdNode(item.nav->host);
      transition(item.trans);
      if (item.overlay) {
        holdDoc(item.overlay->doc);
        holdDoc(item.overlay->opener);
      }
    };
    // A navigator whose host went goes with it; the others keep their screens.
    const auto goneNav = [&](const std::unique_ptr<Navigator>& nav) {
      return nav.get() != rootNav_ && nav->host != nullptr && nav->host->destroyed;
    };
    const auto screens = [&](const Navigator& nav) {
      for (const auto& e : nav.stack) entry(e);
      for (const auto& e : nav.pending) entry(e);
      transition(nav.trans);
    };
    for (const auto& nav : navs_) {
      if (!goneNav(nav)) screens(*nav);
    }
    anim_.forEachHeld([&](NodeInst* n, DocInst* d) {
      holdNode(n);
      holdDoc(d);
    });
    input_.forEachHeld(holdNode);
    holdNode(focus_.held());
    for (const auto& item : scheduler_.items()) waiting(*item);
    for (const auto& item : completions_) waiting(*item);
    for (const Waiting& w : awaits_) {
      holdNode(w.host);
      for (const Continuation& c : w.conts) {
        holdDoc(c.ctx.doc);
        holdNode(c.ctx.node);
      }
    }
    for (const Derived& d : derived_) {
      holdNode(d.node);
      holdDoc(d.doc);
    }
    // What is held keeps its parents, hosts, documents and screens: code that still reads it may
    // follow them.
    for (bool grew = true; grew;) {
      grew = false;
      const size_t before = held.size();
      for (const auto& up : nodes_) {
        NodeInst* n = up.get();
        if (!n->destroyed || held.count(n) == 0) continue;
        holdNode(n->parent);
        holdDoc(n->doc);
        holdNode(n->yogaParent);
      }
      for (const auto& up : docs_) {
        DocInst* d = up.get();
        if (d->alive || held.count(d) == 0) continue;
        holdNode(d->host);
        holdNode(d->root);
        holdDoc(d->parentDoc);
      }
      for (const auto& nav : navs_) {
        if (goneNav(nav) && held.count(nav->host) > 0) screens(*nav);
      }
      grew = held.size() != before;
    }
    const auto goneNode = [&](NodeInst* n) {
      return n != nullptr && n->destroyed && held.count(n) == 0;
    };
    const auto goneDoc = [&](DocInst* d) {
      return d != nullptr && !d->alive && held.count(d) == 0;
    };
    // Navigators that go: their host goes and no document that stays names them.
    std::unordered_set<const Navigator*> navsGone;
    for (const auto& nav : navs_) {
      if (goneNav(nav) && goneNode(nav->host)) navsGone.insert(nav.get());
    }
    for (const auto& up : docs_) {
      if (!goneDoc(up.get()) && up->nav != nullptr) navsGone.erase(up->nav);
    }
    // Caches and queues forget them.
    for (auto it = byPath_.begin(); it != byPath_.end();) {
      it = goneNode(it->second) ? byPath_.erase(it) : std::next(it);
    }
    for (auto it = docsByPath_.begin(); it != docsByPath_.end();) {
      it = goneDoc(it->second) ? docsByPath_.erase(it) : std::next(it);
    }
    for (auto it = bindErrors_.begin(); it != bindErrors_.end();) {
      const std::string path = it->first.substr(0, it->first.find('\0'));
      const bool known = byPath_.count(path) > 0 || docsByPath_.count(path) > 0;
      it = known ? std::next(it) : bindErrors_.erase(it);
    }
    for (auto it = byRenderId_.begin(); it != byRenderId_.end();) {
      it = goneNode(it->second) ? byRenderId_.erase(it) : std::next(it);
    }
    for (auto it = virtualItems_.begin(); it != virtualItems_.end();) {
      it = goneNode(it->first) ? virtualItems_.erase(it) : std::next(it);
    }
    for (std::vector<NodeInst*>* list :
         {&viewports_, &clipModels_, &guided_, &virtualReps_, &transNodes_, &stageRoots_,
          &layoutQueue_, &renderQueue_, &staleNodes_}) {
      list->erase(std::remove_if(list->begin(), list->end(), goneNode), list->end());
    }
    runningNavs_.erase(std::remove_if(runningNavs_.begin(), runningNavs_.end(),
                                      [&](Navigator* n) { return navsGone.count(n) > 0; }),
                       runningNavs_.end());
    stack_.forget(goneNode);
    for (auto& list : walkLists_) list->clear();
    docOrderCache_.clear();
    docOrderValid_ = false;
    // Freed.
    for (auto it = navs_.begin(); it != navs_.end();) {
      it = navsGone.count(it->get()) > 0 ? navs_.erase(it) : std::next(it);
    }
    nodes_.erase(std::remove_if(nodes_.begin(), nodes_.end(),
                                [&](const std::unique_ptr<NodeInst>& n) { return goneNode(n.get()); }),
                 nodes_.end());
    docs_.erase(std::remove_if(docs_.begin(), docs_.end(),
                               [&](const std::unique_ptr<DocInst>& d) { return goneDoc(d.get()); }),
                docs_.end());
    removedSince_ = 0;
  }

  void teardownTree() {
    // Every node goes: no animation is released, nothing is committed.
    anim_.clear();
    if (backend_ != nullptr) {
      // The drawing forgets them too (create-player.ts `teardownTree`).
      if (rootNav_ != nullptr || (doc_ != nullptr && doc_->root != nullptr)) backend_->setRoot(-1);
      for (const auto& ov : overlays_) {
        NodeInst* r = ov->doc->root;
        if (r != nullptr && !r->destroyed) destroyNode(r);
        if (ov->backdropId >= 0) backend_->removeNode(ov->backdropId);
      }
      if (rootNav_ != nullptr) {
        std::vector<std::shared_ptr<NavEntry>> all = rootNav_->stack;
        all.insert(all.end(), rootNav_->pending.begin(), rootNav_->pending.end());
        for (const auto& e : all) {
          NodeInst* r = e->doc->root;
          if (r != nullptr && !r->destroyed) destroyNode(r);
        }
      } else if (doc_ != nullptr && doc_->root != nullptr && !doc_->root->destroyed) {
        destroyNode(doc_->root);
      }
      if (ringId_ >= 0) backend_->removeNode(ringId_);
      if (stageId_ >= 0) backend_->removeNode(stageId_);
      if (rootView_.id >= 0) backend_->removeNode(rootView_.id);
    }
    rootView_ = RootView();
    stageId_ = -1;
    redraw_.clear();
    viewports_.clear();
    clipModels_.clear();
    byRenderId_.clear();
    overlays_.clear();
    awaits_.clear();
    runningNavs_.clear();
    guided_.clear();
    guidesDirty_ = false;
    ringId_ = -1;
    ringShown_ = false;
    ringSent_.clear();
    stageIds_.clear();
    stageRoots_.clear();
    renderQueue_.clear();
    stack_.reset();
    virtualReps_.clear();
    virtualItems_.clear();
    navs_.clear();
    rootNav_ = nullptr;
    layoutQueue_.clear();
    staleNodes_.clear();
    nodes_.clear();
    docs_.clear();
    removedSince_ = 0;
    byPath_.clear();
    docsByPath_.clear();
    doc_ = nullptr;
    docOrderValid_ = false;
    // Render numbers go on, as in today's logic: the drawing may still hold old ones.
    nodeSeq_ = 0;
  }

  // ---------------------------------------------------------------------------------------------
  // Re-evaluation (06 § 6.7)
  // ---------------------------------------------------------------------------------------------

  void reresolve(NodeInst* n, const std::vector<int>* only = nullptr, const Cause& cause = nullptr) {
    std::map<int, Resolved> l3;
    NodeResolution res = resolveProps(n, only, &l3);
    n->authored = std::move(res.values);
    n->stateVals = std::move(l3);
    n->usesTokens = res.usesTokens;
    n->usesStrings = res.usesStrings;
    recompose(n, cause, only);
  }

  /**
   * Recomputes the displayed values from the layers (05 § 5.2). A prop whose target changed
   * starts a transition if `cause` gives it one (Play mode only), else takes the target at once
   * (cancelling a running transition). Running transitions whose target did not change go on.
   * Under an animated prop (L4) this changes the base value only. With `only`, only those props
   * can have a new target (`reresolve`), so only they are looked at.
   */
  void recompose(NodeInst* n, const Cause& cause, const std::vector<int>* only = nullptr) {
    // The target of each prop, as `targetsOf` gives them, without a copy of all of them.
    const auto targetAt = [n](size_t i) -> Resolved {
      const auto s = n->stateVals.find(static_cast<int>(i));
      if (s != n->stateVals.end()) return s->second;
      const auto r = n->runtime.find(static_cast<int>(i));
      if (r != n->runtime.end()) return {r->second, Layer::kRuntime};
      return n->authored[i];
    };
    // Nothing below changes the values before `applyBase`; `next` is made at the first change.
    const std::vector<Resolved>& old = n->hasBase ? n->base : n->values;
    std::vector<Resolved> next;
    bool any = false;
    // 02 § 2.14.3 orbit: the pose is held until a held prop's target changes. The props let go
    // move back with the transition the cause gives any of them, from the orbit pose.
    OrbitHold* orbit = n->orbit.get();
    TransitionSpec releaseSpec;
    bool hasRelease = false;
    if (orbit != nullptr) {
      for (const auto& h : orbit->held) {
        if (!jsonEqual(h.second, targetAt(static_cast<size_t>(h.first)).value)) {
          releaseOrbit(n);
          break;
        }
      }
      if (!orbit->releasing.empty() && !design_ && cause) {
        for (const int i : orbit->releasing) {
          if (cause(n->info->defs[static_cast<size_t>(i)].name, &releaseSpec)) {
            hasRelease = true;
            break;
          }
        }
      }
    }
    // P1 `smoothMs` (02 § 2.4): the smoothed binding each target comes from (Play mode).
    const bool smoothing = !design_ && (n->smoothable || !n->smooth.empty());
    std::vector<std::pair<int, Value>> ownSmooth;
    if (smoothing) ownSmooth = smoothedProps(n);
    // An orbit pose may let go of other props: then all are looked at.
    const bool some = only != nullptr && orbit == nullptr;
    std::map<int, Value> smooth = some && smoothing ? n->smooth : std::map<int, Value>();
    const size_t count = some ? only->size() : n->authored.size();
    for (size_t k = 0; k < count; k++) {
      const size_t i = some ? static_cast<size_t>((*only)[k]) : k;
      if (orbit != nullptr && orbitHolds(n, static_cast<int>(i))) continue;
      const Resolved target = targetAt(i);
      const Resolved& cur = old[i];
      const auto trIt = n->trans.find(static_cast<int>(i));
      const std::shared_ptr<PropTransition> tr = trIt == n->trans.end() ? nullptr : trIt->second;
      const Value src =
          smoothing ? smoothSource(n, static_cast<int>(i), target, &ownSmooth) : Value();
      if (some) smooth.erase(static_cast<int>(i));
      if (!src.isNone()) smooth[static_cast<int>(i)] = src;
      Resolved shown;
      if (tr && jsonEqual(tr->to, target.value)) {
        shown = {cur.value, target.layer};
      } else if (!tr && jsonEqual(cur.value, target.value)) {
        shown = cur.layer == target.layer ? cur : target;
      } else {
        const PropDef& def = n->info->defs[i];
        TransitionSpec spec;
        bool hasSpec = (!design_ || previewing_) && cause && cause(def.name, &spec);
        if (!hasSpec && hasRelease &&
            std::find(orbit->releasing.begin(), orbit->releasing.end(), static_cast<int>(i)) !=
                orbit->releasing.end()) {
          spec = releaseSpec;
          hasSpec = true;
        }
        // 05 § 5.2: a new result of the same smoothed binding eases over its `smoothMs` when the
        // cause gives no transition of its own.
        const bool none = !hasSpec || (spec.durationMs <= 0 && spec.delayMs <= 0);
        if (none && !src.isNone()) {
          const auto prev = n->smooth.find(static_cast<int>(i));
          if (prev != n->smooth.end() && prev->second.identical(src)) {
            spec = smoothSpec(src);
            hasSpec = true;
          }
        }
        if (!hasSpec || (spec.durationMs <= 0 && spec.delayMs <= 0)) {
          if (tr) n->trans.erase(static_cast<int>(i));
          shown = target;
        } else {
          // 05 § 5.2: a new transition starts from the current displayed value.
          const Value now = !tr ? cur.value : transitionValue(*tr, t_);
          std::shared_ptr<PropTransition> created =
              createTransition(def.name, def.interpolation, now, tr, target.value, t_, spec);
          n->trans[static_cast<int>(i)] = created;
          addTransNode(n);
          shown = {transitionValue(*created, t_), target.layer};
        }
      }
      if (!shown.value.identical(cur.value) || shown.layer != cur.layer) {
        if (!any) next = old;
        next[i] = shown;
        any = true;
      }
    }
    if (orbit != nullptr) orbit->releasing.clear();
    if (smoothing) n->smooth = smooth;
    if (n->trans.empty()) removeTransNode(n);
    if (any) applyBase(n, std::move(next));
  }

  /** A `$bind` with `smoothMs` > 0, or none. */
  static Value smoothedBinding(const Value* v) {
    if (v == nullptr || !isBinding(*v)) return Value();
    const Value* ms = field(*v, "smoothMs");
    return ms != nullptr && ms->isNumber() && std::isfinite(ms->asNumber()) && ms->asNumber() > 0
               ? *v
               : Value();
  }

  static TransitionSpec smoothSpec(const Value& binding) {
    TransitionSpec spec;
    const Value* ms = field(binding, "smoothMs");
    spec.durationMs = ms != nullptr && ms->isNumber() && std::isfinite(ms->asNumber())
                          ? std::max(0.0, ms->asNumber())
                          : 0;
    spec.easing.name = "easeOutCubic";
    return spec;
  }

  /** P1 `smoothMs`: is an L1 value or a current state override a smoothed `$bind`? */
  bool hasSmoothed(NodeInst* n, const KeyedRefs* ov) {
    const Value* props = field(n->source, "props");
    if (props != nullptr && props->isObject()) {
      for (uint32_t i = 0; i < props->size(); i++) {
        if (!smoothedBinding(&props->entry(i).value).isNone()) return true;
      }
    }
    if (ov != nullptr) {
      for (const auto& e : ov->list) {
        if (!smoothedBinding(&e.second.value).isNone()) return true;
      }
    }
    return false;
  }

  /** The smoothed `$bind` a prop's target comes from: its L3 override or its L1 value. */
  /** The props the node sets with a smoothed binding (`smoothedBinding`), by index. */
  std::vector<std::pair<int, Value>> smoothedProps(NodeInst* n) {
    std::vector<std::pair<int, Value>> out;
    const Value* props = field(n->source, "props");
    if (props == nullptr || !props->isObject()) return out;
    for (uint32_t k = 0; k < props->size(); k++) {
      const ObjectEntry& e = props->entry(k);
      const Value b = smoothedBinding(&e.value);
      if (b.isNone()) continue;
      const int i = n->info->indexOf(utf8(e.key));
      if (i >= 0) out.push_back({i, b});
    }
    return out;
  }

  /** `own`: what `smoothedProps` gave for the node, so its props need not be looked up. */
  Value smoothSource(NodeInst* n, int i, const Resolved& target,
                     const std::vector<std::pair<int, Value>>* own = nullptr) {
    if (own != nullptr && (target.layer == Layer::kAuthored || target.layer == Layer::kDefault)) {
      for (const auto& p : *own) {
        if (p.first == i) return p.second;
      }
      return Value();
    }
    const std::string& name = n->info->defs[static_cast<size_t>(i)].name;
    if (target.layer == Layer::kState) {
      const KeyedRefs* ov = n->doc->overrides.props.get(n->id);
      const OverrideRef* ref = ov == nullptr ? nullptr : ov->get(name);
      return ref == nullptr ? Value() : smoothedBinding(&ref->value);
    }
    if (target.layer == Layer::kAuthored || target.layer == Layer::kDefault) {
      const Value* props = field(n->source, "props");
      return props == nullptr ? Value() : smoothedBinding(field(*props, name));
    }
    return Value();
  }

  /**
   * New L0–L3 displayed values (05 § 5.2). Props an animation drives (L4) keep showing it (or
   * what it blends to); the new values take effect when the animation releases them.
   */
  void applyBase(NodeInst* n, std::vector<Resolved> next) {
    if (n->l4.empty()) {
      applyValues(n, std::move(next));
      return;
    }
    const bool hadBase = n->hasBase;
    const std::vector<Resolved> base = n->base;
    n->base = next;
    n->hasBase = true;
    std::vector<Resolved> out = n->values;
    bool any = false;
    for (size_t i = 0; i < next.size(); i++) {
      const auto entry = n->l4.find(static_cast<int>(i));
      Resolved want = next[i];
      const Resolved& cur = n->values[i];
      if (entry != n->l4.end()) {
        if (hadBase && i < base.size() && base[i].layer == next[i].layer &&
            base[i].value.identical(next[i].value)) {
          continue;
        }
        entry->second->value = anim_.blend(n, static_cast<int>(i), *entry->second, want.value);
        if (jsonEqual(entry->second->value, cur.value)) continue;
        want = {entry->second->value, Layer::kAnimation};
      }
      if (want.layer == cur.layer && want.value.identical(cur.value)) continue;
      out[i] = want;
      any = true;
    }
    if (any) applyValues(n, std::move(out));
  }

  /** Shows the L4 changes of a node at prop indices (05 § 5.2). */
  void showL4(NodeInst* n, const std::vector<int>& indices) override {
    const std::vector<Resolved> base = n->hasBase ? n->base : n->values;
    std::vector<Resolved> next = n->values;
    bool any = false;
    for (const int i : indices) {
      if (static_cast<size_t>(i) >= n->values.size()) continue;
      const Resolved& cur = n->values[static_cast<size_t>(i)];
      const auto entry = n->l4.find(i);
      Resolved want;
      if (entry == n->l4.end()) {
        want = base[static_cast<size_t>(i)];
      } else if (cur.layer == Layer::kAnimation && jsonEqual(cur.value, entry->second->value)) {
        want = cur;
      } else {
        want = {entry->second->value, Layer::kAnimation};
      }
      if (want.layer == cur.layer && want.value.identical(cur.value)) continue;
      next[static_cast<size_t>(i)] = want;
      any = true;
    }
    n->hasBase = !n->l4.empty();
    n->base = n->hasBase ? base : std::vector<Resolved>();
    if (any) applyValues(n, std::move(next));
  }

  void addTransNode(NodeInst* n) {
    if (std::find(transNodes_.begin(), transNodes_.end(), n) == transNodes_.end()) {
      transNodes_.push_back(n);
    }
  }

  void removeTransNode(NodeInst* n) {
    transNodes_.erase(std::remove(transNodes_.begin(), transNodes_.end(), n), transNodes_.end());
  }

  /** Prop transitions (05 § 5.2): moves each running one to the current time. */
  void advanceTransitions() {
    const std::vector<NodeInst*> nodes = transNodes_;
    for (NodeInst* n : nodes) {
      if (n->destroyed || n->trans.empty()) {
        removeTransNode(n);
        continue;
      }
      // Under an animated prop (L4) the transition runs on in the base values (05 § 5.2).
      const std::vector<Resolved> base = n->hasBase ? n->base : n->values;
      std::vector<Resolved> next = base;
      bool any = false;
      for (auto it = n->trans.begin(); it != n->trans.end();) {
        const int i = it->first;
        PropTransition& tr = *it->second;
        const Value v = transitionValue(tr, t_);
        const bool done = transitionDone(tr, t_);
        const Resolved& cur = base[static_cast<size_t>(i)];
        if (!jsonEqual(cur.value, v)) {
          next[static_cast<size_t>(i)] = {v, cur.layer};
          any = true;
        }
        it = done ? n->trans.erase(it) : std::next(it);
      }
      if (n->trans.empty()) removeTransNode(n);
      if (any) applyBase(n, std::move(next));
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Animations (03 § 3.5, 05 § 5.6)
  // ---------------------------------------------------------------------------------------------

  double animNow() override { return t_; }

  NodeInst* nodeAt(const std::string& path) override {
    const auto it = byPath_.find(path);
    return it == byPath_.end() ? nullptr : it->second;
  }

  int propIndexOf(NodeInst* n, const std::string& prop) override { return propIndex(n, prop); }

  /** A key value (03 § 3.5): a literal or `$token` (or `$t`), or a `$bind` evaluated now. */
  bool keyValue(AnimInst& a, const TrackDef& track, const KeyDef& key, NodeInst* n, int i,
                Value* out) override {
    PropDef def = n->info->defs[static_cast<size_t>(i)];
    def.name = "animations." + std::to_string(a.def->index) + ".tracks." +
               std::to_string(track.index) + ".keys." + std::to_string(key.index) + ".v";
    Scope scope;
    scope.doc = a.doc;
    scope.node = n;
    scope.owner = n->path;
    ResolveContext c = ctx_;
    c.bind = [this, &scope](int ref, const std::string& s) {
      return evaluate(ref, scope, s, nullptr);
    };
    const ValueResolution r = resolveValue(def, key.v, c);
    for (const ResolveWarning& w : r.warnings) warnOnce(n->path, w.code, w.message, &w.prop);
    for (const BindingError& e : r.errors) {
      emit("error", &n->path,
           ObjectMaker()
               .set("code", text(e.code))
               .set("message", text("Animation \"" + a.name + "\": " + e.message))
               .set("prop", text(e.prop))
               .set("start", Value::number(e.start))
               .set("end", Value::number(e.end))
               .finish());
    }
    if (r.value.isNone()) return false;
    *out = r.value;
    return true;
  }

  /** Where an animation layer is now (05 § 5.6, P1); a `$bind` weight is evaluated here. */
  bool layerPlace(DocInst* doc, const std::string& name, LayerPlace* out) override {
    const std::vector<LayerDef> layers = layersOf(doc->source);
    const auto def = std::find_if(layers.begin(), layers.end(),
                                  [&](const LayerDef& l) { return l.name == name; });
    if (def == layers.end()) return false;
    out->rank = def->index + 1;
    out->add = def->add;
    const Value& bind = def->weight;
    if (!isBinding(bind)) {
      out->weight = weightOf(bind);
      return true;
    }
    const std::string site = "animationLayers." + std::to_string(def->index) + ".weight";
    Scope scope;
    scope.doc = doc;
    scope.owner = doc->path;
    EvalOutcome r = evaluate(expressionOf(bind), scope, site, nullptr);
    if (r.ok && !r.value.isNumber()) {
      PropTarget t;
      t.type = PropType::kNumber;
      Value c;
      if (coerce(r.value, t, &c)) {
        r.value = c;
      } else {
        r.ok = false;
        r.code = "expr.assign";
        r.message = "Cannot assign " + toJson(r.value) + " to a number";
        r.start = 0;
        r.end = 0;
      }
    }
    if (r.ok) reportBindingErrors(doc->path, {}, {site});
    else reportBindingErrors(doc->path, {{site, r.code, r.message, r.start, r.end}}, {site});
    const Value* fallback = field(bind, "fallback");
    const double target = weightOf(r.ok ? r.value : fallback == nullptr ? Value() : *fallback);
    auto it = doc->layerRuns.find(name);
    // Nothing played in the layer for a while: there is no old weight to ease from.
    if (it == doc->layerRuns.end() || t_ - it->second.seen > stepDt_ + 1e-6) {
      DocInst::LayerRun run;
      run.target = target;
      run.from = target;
      run.since = t_;
      run.ms = 0;
      run.seen = t_;
      it = doc->layerRuns.insert_or_assign(name, run).first;
    }
    DocInst::LayerRun& run = it->second;
    if (run.target != target) {
      const double ms = smoothedBinding(&bind).isNone() ? 0 : smoothSpec(bind).durationMs;
      run.from = layerWeight(run);
      run.target = target;
      run.since = t_;
      run.ms = ms;
    }
    run.seen = t_;
    out->weight = layerWeight(run);
    return true;
  }

  double layerWeight(const DocInst::LayerRun& run) {
    const double k = run.ms > 0 ? std::min(1.0, (t_ - run.since) / run.ms) : 1;
    Easing e;
    e.name = "easeOutCubic";
    return k >= 1 ? run.target : run.from + (run.target - run.from) * e(k);
  }

  Value lead(NodeInst* n, int i, bool withL4) override {
    const std::vector<Resolved>& v = withL4 || !n->hasBase ? n->values : n->base;
    return static_cast<size_t>(i) < v.size() ? v[static_cast<size_t>(i)].value : Value();
  }

  /** `fill: commit` (05 § 5.6): into L2, except for props whose L1 is a `$bind`. */
  void commit(NodeInst* n, int i, const Value& value) override {
    const Value* props = field(n->source, "props");
    const Value* authored =
        props == nullptr ? nullptr : field(*props, n->info->defs[static_cast<size_t>(i)].name);
    if (authored != nullptr && isBinding(*authored)) return;
    n->runtime[i] = value;
    recompose(n, nullptr);
  }

  /** `animationEnd {animation, stopped}` for phase 3 of the next step (05 § 5.6). */
  void ended(const std::shared_ptr<AnimInst>& a, bool stopped) override {
    if (design_) return;
    DocInst* doc = a->doc;
    const std::string name = a->name;
    queueCompletion(doc, [this, doc, name, stopped]() {
      docEvent(doc, "animationEnd",
               ObjectMaker().set("animation", text(name)).set("stopped", Value::boolean(stopped)).finish());
    });
    // An awaited `playAnimation` (P1) resumes right after this `animationEnd`.
    endAwait(a.get(), false);
  }

  void animWarn(const std::string& path, const std::string& code, const std::string& message) override {
    warnOnce(path, code, message);
  }

  /** True if a document instance lies in an inactive screen (05 § 5.1). */
  bool inactive(DocInst* doc) override {
    for (DocInst* d = doc; d != nullptr; d = d->parentDoc) {
      if (d->nav == nullptr) continue;
      for (const auto& e : d->nav->stack) {
        if (e->doc == d && e->suspended) return true;
      }
    }
    return false;
  }

  /** Queues a completion event for phase 3 of the next step, in queueing order (05 § 5.3). */
  void queueCompletion(DocInst* doc, std::function<void()> run, const ActionContext& ctx = {}) {
    auto item = std::make_shared<Scheduled>();
    item->kind = Scheduled::kCall;
    item->run = std::move(run);
    item->ctx = ctx;
    item->due = t_;
    item->seq = scheduler_.reserve();
    item->doc = doc;
    completions_.push_back(item);
  }

  void flushCompletions() {
    if (completions_.empty()) return;
    std::vector<std::shared_ptr<Scheduled>> list;
    list.swap(completions_);
    for (const auto& c : list) scheduler_.add(c->due, c->doc, c, c->seq);
  }

  /** The playAnimation family (03 § 3.3). */
  ActionFail animation(const ActionContext& ctx, const Value& a, const std::string& site,
                       Awaited* started) {
    const Value* nameField = field(a, "animation");
    if (nameField == nullptr || !nameField->isString() || nameField->asText().empty()) {
      return fail("Missing \"animation\"", "action.invalid");
    }
    const std::string name = utf8(*nameField);
    DocInst* doc = nullptr;
    ActionFail f = docAt(ctx, field(a, "target"), &doc);
    if (f.failed) return f;
    const std::shared_ptr<AnimationDef> def = findAnimation(doc->source, name);
    if (!def) return fail("Unknown animation \"" + name + "\" in " + doc->docId, "anim.unknown");
    const std::string action = stringField(a, "action");
    if (action == "playAnimation") {
      PlayOptions opts;
      if (const Value* speed = field(a, "speed")) {
        Value v;
        f = arg(ctx, *speed, site + ".speed", "number", &v);
        if (f.failed) return f;
        if (!v.isNumber() || !std::isfinite(v.asNumber()) || v.asNumber() < 0) {
          return fail("\"speed\" must be a number ≥ 0", "action.invalid");
        }
        opts.speed = v.asNumber();
      }
      if (const Value* from = field(a, "from")) {
        if (from->isString() && (utf8(*from) == "start" || utf8(*from) == "current")) {
          opts.from = utf8(*from);
        } else if (from->isNumber() && std::isfinite(from->asNumber()) && from->asNumber() >= 0) {
          opts.from = "ms";
          opts.fromMs = from->asNumber();
        } else {
          return fail("Invalid \"from\" " + toJson(*from), "action.invalid");
        }
      }
      if (const Value* dir = field(a, "direction")) {
        const std::string d = dir->isString() ? utf8(*dir) : std::string();
        if (d != "forward" && d != "reverse") {
          return fail("Invalid \"direction\" " + toJson(*dir), "action.invalid");
        }
        opts.reverse = d == "reverse";
      }
      if (const Value* loop = field(a, "loop")) {
        const std::string l = loop->isString() ? utf8(*loop) : std::string();
        if (l != "none" && l != "loop" && l != "pingpong") {
          return fail("Invalid \"loop\" " + toJson(*loop), "action.invalid");
        }
        opts.loop = l;
      }
      const std::shared_ptr<AnimInst> play = anim_.play(doc, def, opts);
      // `await` (P1): until its `animationEnd`; replayed, destroyed or removed ends it too.
      std::weak_ptr<AnimInst> weak = play;
      *started = {play.get(), [weak]() {
                    const auto p = weak.lock();
                    return !p || p->done;
                  }};
      return {};
    }
    if (action == "stopAnimation") {
      std::string fill;
      if (const Value* fl = field(a, "fill")) {
        fill = fl->isString() ? utf8(*fl) : std::string();
        if (fill != "commit" && fill != "release") {
          return fail("Invalid \"fill\" " + toJson(*fl), "action.invalid");
        }
      }
      anim_.stop(doc, name, fill);
      return {};
    }
    if (action == "pauseAnimation") anim_.pause(doc, name);
    else anim_.resume(doc, name);
    return {};
  }

  void applyValues(NodeInst* n, std::vector<Resolved> next) {
    bool changed = false;
    bool layout = false;
    bool transform = false;
    bool scroll = false;
    bool render = false;
    bool visible = false;
    bool viewport = false;
    for (size_t i = 0; i < next.size() && i < n->values.size(); i++) {
      if (jsonEqual(n->values[i].value, next[i].value)) continue;
      changed = true;
      // `viewport3d` props travel as viewport options (02 § 2.6.13).
      if (n->renderType == "viewport3d" && n->info->defs[i].source == PropSource::kOwn) viewport = true;
      if (n->info->affectsLayout[i]) layout = true;
      const PropRole role = n->info->roles[i];
      if (role == PropRole::kTransform) transform = true;
      else if (role == PropRole::kRender) render = true;
      else if (role == PropRole::kVisible) visible = true;
      else if (role == PropRole::kTransform3D) visible = true;
      const std::string& name = n->info->defs[i].name;
      if (name == "scrollX" || name == "scrollY") scroll = true;
    }
    const Value oldItems = propValue(n, "items");
    const bool wasVirtual = isVirtual(n);
    const Value oldScreen = propValue(n, "initialScreen");
    const Value oldAsset = n->model ? propValue(n, "asset") : Value();
    if (changed) {
      beforeNodeChange(n);
      guidesDirty_ = true;
    }
    n->values = std::move(next);
    if (layout) queueLayout(n);
    if (transform) updateMatrix(n);
    if (render || visible || viewport) queueRender(n, render || viewport, visible);
    // A model whose asset changed shows the new glTF's values and clips (02 § 2.14.2).
    if (n->model && !jsonEqual(oldAsset, propValue(n, "asset"))) refreshModel(n);
    if (scroll && hasBehavior(n, "scrollable")) {
      for (NodeInst* c : n->children) updateMatrix(c);
      // 05 § 5.7.3: every change of the offsets raises `scroll`, dispatched in phase 6.
      if (!design_) {
        queueDerived("scroll",
                     ObjectMaker()
                         .set("scrollX", Value::number(numProp(n, "scrollX", 0)))
                         .set("scrollY", Value::number(numProp(n, "scrollY", 0)))
                         .finish(),
                     n, nullptr);
      }
    }
    bool has = false;
    const std::string label = labelOf(n, &has);
    if (has != n->hasLabel || label != n->label) {
      n->hasLabel = has;
      n->label = label;
      queueRender(n, false, false);
    }
    if (n->type == "repeater" && wasVirtual != isVirtual(n)) {
      // `virtualize`, `layout` or `wrap` switched virtualization: build the items again.
      replaceNode(n);
    } else if (n->type == "repeater" && !jsonEqual(oldItems, propValue(n, "items"))) {
      reconcileItems(n);
    } else if (n->type == "navigator" && !jsonEqual(oldScreen, propValue(n, "initialScreen"))) {
      replaceNode(n);
    }
  }

  /**
   * Matches a repeater's items to its live item instances by key: kept instances get their new
   * item, index and params; new ones are built; missing ones are destroyed.
   */
  void reconcileItems(NodeInst* r) {
    if (r->destroyed) return;
    const HostTarget target = hostTarget(r);
    if (target.status != "ok" || r->renderType == "placeholder") {
      replaceNode(r);
      return;
    }
    const std::vector<NodeInst*> old = r->children;
    std::unordered_map<std::string, NodeInst*> byKey;
    for (NodeInst* c : old) {
      if (c->doc->hasItem) byKey[c->doc->item.key] = c;
    }
    std::vector<NodeInst*> next;
    std::set<NodeInst*> kept;
    for (const ItemInfo& item : isVirtual(r) ? windowItems(r) : repeaterItems(r)) {
      const auto it = byKey.find(item.key);
      NodeInst* c = it == byKey.end() ? nullptr : it->second;
      if (c != nullptr && kept.count(c) == 0 && c->doc->item.ghost == item.ghost) {
        kept.insert(c);
        const ItemInfo prev = c->doc->item;
        const bool hadItem = c->doc->hasItem;
        c->doc->item = item;
        c->doc->hasItem = true;
        if ((!hadItem || prev.index != item.index || !jsonEqual(prev.item, item.item)) &&
            computeParams(c->doc)) {
          refreshParams(c->doc);
        }
        next.push_back(c);
      } else {
        next.push_back(buildItem(r, target, item));
      }
    }
    if (next == old) return;
    r->children = next;
    if (backend_ != nullptr) {
      std::vector<int> ids;
      for (NodeInst* c : next) ids.push_back(c->renderId);
      backend_->setChildren(r->renderId, ids);
    }
    for (NodeInst* k : old) {
      if (kept.count(k) == 0) destroyNode(k);
    }
    for (NodeInst* k : next) {
      if (kept.count(k) == 0) queueLayout(k);
    }
    queueLayout(r);
  }

  /** Rebuilds a node in place (same path): a host whose document changed kind or appeared. */
  void replaceNode(NodeInst* old) {
    NodeInst* p = old->parent;
    if (p == nullptr) {
      teardownTree();
      buildRoot();
      return;
    }
    const auto it = std::find(p->children.begin(), p->children.end(), old);
    if (it == p->children.end()) return;
    NodeInst* created = buildNode(old->source, p, old->depth, old->doc);
    *it = created;
    if (backend_ != nullptr) {
      std::vector<int> ids;
      for (NodeInst* c : p->children) ids.push_back(c->renderId);
      backend_->setChildren(p->renderId, ids);
    }
    destroyNode(old);
    queueLayout(created);
    if (isStack(p) || sizedByChildren(*this, p)) queueLayout(p);
  }

  void refreshStates(DocInst* doc) {
    // Overrides of states (L3) come with step 5c; readers of `state.*` follow at once.
    Changes ch;
    ch.states.insert(doc);
    refreshChanged(doc, ch);
  }

  /** Re-evaluates what reads `param.*` of a document instance whose params changed. */
  void refreshParams(DocInst* doc) {
    Changes ch;
    ch.paramsChanged(doc, {"*"});
    refreshChanged(doc, ch);
  }

  /** Re-evaluates what reads the changed `state.*`/`param.*` of a document instance. */
  void refreshChanged(DocInst* doc, Changes& ch) {
    if (doc->root == nullptr) return;
    const DepPred none = [](const std::string&, DocInst*) { return false; };
    bool states = false;
    for (const std::string& d : doc->stateDeps) states = states || cascades(d, doc, ch);
    if (!doc->stateDeps.empty() && states && computeStates(doc)) ch.states.insert(doc);
    refresh(doc->root, none, ch);
  }

  void refreshDocInputs(DocInst* doc, const DepPred& pred, Changes& ch, uint8_t mask = kDepAll) {
    DocInst* scopeDoc = doc->parentDoc != nullptr ? doc->parentDoc : doc;
    if (ch.any()) mask |= kDepParam | kDepState;
    // Only the params whose expressions read what changed are evaluated again (06 § 6.7).
    bool all = false;
    std::vector<int> which;
    const auto changed = [&](const std::string& d) {
      return pred(d, scopeDoc) || cascades(d, scopeDoc, ch);
    };
    if (changedReaders(doc->paramDeps, doc->paramKinds, mask, doc->paramReaders, changed, &all,
                       &which)) {
      std::vector<std::string> names;
      std::vector<std::string> only;
      if (!all) {
        const Value* decls = field(doc->source, "params");
        for (const int p : which) {
          if (decls != nullptr && decls->isObject() && static_cast<uint32_t>(p) < decls->size()) {
            only.push_back(utf8(decls->entry(static_cast<uint32_t>(p)).key));
          }
        }
      }
      if (computeParams(doc, all ? nullptr : &only, &names)) ch.paramsChanged(doc, names);
    }
    bool states = false;
    for (const std::string& d : doc->stateDeps) states = states || pred(d, doc) || cascades(d, doc, ch);
    if (!doc->stateDeps.empty() && states && computeStates(doc)) ch.states.insert(doc);
  }

  /**
   * Re-resolves what reads what `pred` says changed, and what follows from params and states that
   * change on the way, in tree order. `mask`: the `DepKind`s `pred` can say yes to.
   */
  void refresh(NodeInst* start, const DepPred& pred, Changes& ch, const Cause& cause = nullptr,
               uint8_t mask = kDepAll) {
    // Levels below `base` belong to walks around this one.
    const size_t base = walkTop_;
    std::function<void(NodeInst*, size_t)> visit = [&](NodeInst* n, size_t level) {
      if (n->destroyed) return;
      if (n->docRoot && n != start) refreshDocInputs(n->doc, pred, ch, mask);
      // Only the props whose expressions read what changed are resolved again (06 § 6.7).
      bool all = false;
      std::vector<int> only;
      const auto changed = [&](const std::string& d) {
        return pred(d, n->doc) || cascades(d, n->doc, ch);
      };
      const uint8_t kinds = ch.any() ? mask | kDepParam | kDepState : mask;
      if (changedReaders(n->deps, n->depKinds, kinds, n->depReaders, changed, &all, &only)) {
        reresolve(n, all ? nullptr : &only, cause);
        if (n->destroyed) return;
      }
      if (n->children.empty()) return;
      // The children as they are now (a refresh may change them), in a list kept per level.
      const size_t saved = walkTop_;
      walkTop_ = level + 1;
      std::vector<NodeInst*>& kids = childrenAt(level);
      kids.assign(n->children.begin(), n->children.end());
      for (size_t k = 0; k < childrenAt(level).size(); k++) visit(childrenAt(level)[k], level + 1);
      walkTop_ = saved;
    };
    visit(start, base);
  }

  /** A list for the children of a node at `depth` of a walk, kept between walks. */
  std::vector<NodeInst*>& childrenAt(size_t depth) {
    while (walkLists_.size() <= depth) walkLists_.push_back(std::make_unique<std::vector<NodeInst*>>());
    return *walkLists_[depth];
  }

  /** Attached top-level roots in paint order: the root navigator's screens, then overlays. */
  std::vector<NodeInst*> topRoots() {
    std::vector<NodeInst*> out;
    if (design_ || rootNav_ == nullptr) {
      if (doc_ != nullptr && doc_->root != nullptr && !doc_->root->destroyed) out.push_back(doc_->root);
      return out;
    }
    out = navVisible(rootNav_);
    for (const auto& ov : overlays_) {
      NodeInst* r = ov->doc->root;
      if (r != nullptr && !r->destroyed) out.push_back(r);
    }
    return out;
  }

  void refreshAll(const DepPred& pred, const Cause& cause = nullptr, uint8_t mask = kDepAll) {
    for (NodeInst* root : topRoots()) {
      if (root->destroyed) continue;
      Changes ch;
      refreshDocInputs(root->doc, pred, ch, mask);
      refresh(root, pred, ch, cause, mask);
    }
  }

  /** `time.now` in whole seconds (06 § 6.4); 0 without a clock. */
  double sampleClock() const {
    if (!options_.clock) return 0;
    const double v = options_.clock();
    return std::isfinite(v) ? std::floor(v / 1000) * 1000 : 0;
  }

  /**
   * Phase 5 when `time.now` moved to a new second (06 § 6.4): re-evaluates exactly the props,
   * params and automatic state groups whose bindings read it, in tree order (params and states of
   * hosted instances first), then what reads the `param.*` or `state.*` they changed. What was
   * already evaluated with the current second is skipped.
   */
  void refreshTimeReaders() {
    const double now = now_;
    Changes ch;
    std::function<void(NodeInst*)> visit = [&](NodeInst* n) {
      if (n->destroyed) return;
      if (n->docRoot) refreshDocTime(n->doc, ch);
      bool cascade = false;
      if (ch.any()) {
        for (const std::string& d : n->deps) {
          if (cascades(d, n->doc, ch)) {
            cascade = true;
            break;
          }
        }
      }
      if (cascade) {
        reresolve(n);
      } else if (!n->timeProps.empty() && n->timeNow != now) {
        const std::vector<int> only = n->timeProps;
        reresolve(n, &only);
      }
      if (n->destroyed) return;
      const std::vector<NodeInst*> children = n->children;
      for (NodeInst* c : children) visit(c);
    };
    for (NodeInst* root : topRoots()) visit(root);
  }

  /** The `time.now` part of `refreshTimeReaders` for a document instance's params and states. */
  void refreshDocTime(DocInst* doc, Changes& ch) {
    const double now = now_;
    // Params are evaluated in the parent's scope (06 § 6.4), or in their own at the root.
    DocInst* scopeDoc = doc->parentDoc != nullptr ? doc->parentDoc : doc;
    const auto any = [&](const std::vector<std::string>& deps, DocInst* in) {
      if (!ch.any()) return false;
      for (const std::string& d : deps) {
        if (cascades(d, in, ch)) return true;
      }
      return false;
    };
    std::vector<std::string> names;
    if (any(doc->paramDeps, scopeDoc)) {
      if (computeParams(doc, nullptr, &names)) ch.paramsChanged(doc, names);
    } else if (!doc->timeParams.empty() && doc->paramsTimeNow != now) {
      const std::vector<std::string> only = doc->timeParams;
      if (computeParams(doc, &only, &names)) ch.paramsChanged(doc, names);
    }
    if (any(doc->stateDeps, doc)) {
      if (computeStates(doc)) ch.states.insert(doc);
    } else if (!doc->timeGroups.empty() && doc->statesTimeNow != now) {
      const std::vector<std::string> only = doc->timeGroups;
      if (computeStates(doc, &only)) ch.states.insert(doc);
    }
  }

  /** Phase 5: bindings that read node props follow the previous frame. */
  void refreshNodeReaders() {
    if (!nodeReaders_ || epoch_ == readersEpoch_) return;
    readersEpoch_ = epoch_;
    refreshAll([](const std::string& d, DocInst*) { return isNodeDep(d); }, nullptr, kDepNode);
  }

  void forEachNode(NodeInst* n, const std::function<void(NodeInst*)>& fn) {
    fn(n);
    for (NodeInst* c : n->children) forEachNode(c, fn);
  }

  std::vector<DocInst*> docOrder() {
    if (docOrderValid_) return docOrderCache_;
    std::vector<DocInst*> out;
    for (NodeInst* root : topRoots()) {
      forEachNode(root, [&](NodeInst* n) {
        if (n->docRoot && n->doc->root == n && n->doc->alive) out.push_back(n->doc);
      });
    }
    docOrderCache_ = out;
    docOrderValid_ = true;
    return out;
  }

  /** Key broadcast order (05 § 5.7.4): screens deepest first, then the other instances. */
  std::vector<DocInst*> keyOrder() {
    const auto collect = [&](NodeInst* r, std::vector<DocInst*>& out) {
      forEachNode(r, [&](NodeInst* n) {
        if (n->docRoot && n->doc->root == n && n->doc->alive) out.push_back(n->doc);
      });
    };
    std::vector<DocInst*> head;
    for (size_t i = overlays_.size(); i-- > 0;) {
      const auto& ov = overlays_[i];
      if (ov->state == "closing" || ov->doc->root == nullptr) continue;
      collect(ov->doc->root, head);
      if (ov->modal) return head;
    }
    std::vector<DocInst*> docs;
    const std::vector<NodeInst*> shown =
        design_ || rootNav_ == nullptr ? topRoots() : navVisible(rootNav_);
    for (NodeInst* r : shown) {
      forEachNode(r, [&](NodeInst* n) {
        if (n->docRoot && n->doc->root == n && n->doc->alive) docs.push_back(n->doc);
      });
    }
    std::vector<std::pair<DocInst*, size_t>> screens;
    for (size_t i = 0; i < docs.size(); i++) {
      if (docs[i]->kind == "screen") screens.push_back({docs[i], i});
    }
    const auto depth = [](DocInst* d) { return d->root == nullptr ? 0 : d->root->depth; };
    std::stable_sort(screens.begin(), screens.end(), [&](const auto& a, const auto& b) {
      if (depth(a.first) != depth(b.first)) return depth(a.first) > depth(b.first);
      return a.second < b.second;
    });
    std::vector<DocInst*> out = head;
    for (const auto& s : screens) out.push_back(s.first);
    for (DocInst* d : docs) {
      if (d->kind != "screen") out.push_back(d);
    }
    return out;
  }

  // ---------------------------------------------------------------------------------------------
  // Play mode: behaviors and input (05 § 5.7, 02 § 2.8)
  // ---------------------------------------------------------------------------------------------

  double now() override { return t_; }

  std::vector<HitLayer> layers() override {
    std::vector<HitLayer> out;
    for (size_t i = overlays_.size(); i-- > 0;) {
      const std::shared_ptr<OverlayInst> ov = overlays_[i];
      if (ov->state == "closing") continue;
      HitLayer layer;
      layer.root = ov->doc->root;
      layer.blocking = ov->modal;
      if (ov->modal && ov->dismissOnBackdrop) {
        layer.onBackdropTap = [this, ov]() { closeOverlay(ov, Value::null()); };
      }
      out.push_back(layer);
    }
    const std::vector<NodeInst*> roots =
        design_ || rootNav_ == nullptr ? topRoots() : navVisible(rootNav_);
    for (size_t i = roots.size(); i-- > 0;) out.push_back({roots[i], false, nullptr});
    return out;
  }

  /** Pointer input inside a navigator's area is ignored while its transition runs (05 § 5.8). */
  bool inputBlocked(NodeInst* n) override {
    for (DocInst* d = n->doc; d != nullptr; d = d->parentDoc) {
      if (d->nav != nullptr && d->nav->trans) return true;
    }
    return false;
  }

  /** Effective `hitTest` (05 § 5.7.1, 02 § 2.6.1). */
  bool hittable(NodeInst* n) override {
    const Value& ht = propValue(n, "hitTest");
    const std::string mode = ht.isString() ? utf8(ht) : std::string();
    if (mode == "never") return false;
    if (mode == "always") return true;
    for (const char* b : {"pressable", "draggable", "scrollable", "focusable"}) {
      if (hasBehavior(n, b)) return true;
    }
    // 05 § 5.7.1 (P1): a viewport whose camera orbits or whose scene has pickable models.
    if (n->renderType == "viewport3d" && (orbitCamera(n) != nullptr || pickables(n))) return true;
    static const std::set<std::string> pointerEvents = {
        "press", "release", "click", "longPress", "cancel", "swipe", "hoverEnter", "hoverLeave"};
    return hasTriggerFor(n->source, pointerEvents);
  }

  bool clips(NodeInst* n) override {
    const Value& clip = propValue(n, "clip");
    return (clip.isBoolean() && clip.asBoolean()) || hasBehavior(n, "scrollable");
  }

  bool enabled(NodeInst* n) override {
    for (NodeInst* x = n; x != nullptr; x = x->parent) {
      const Value& e = propValue(x, "enabled");
      if (e.isBoolean() && !e.asBoolean()) return false;
    }
    return true;
  }

  /** A behavior's configuration with its defaults, or none. */
  Value behavior(NodeInst* n, const char* name) override {
    const Value* b = field(n->source, "behaviors");
    const Value* cfg = b == nullptr ? nullptr : field(*b, name);
    if (cfg == nullptr || !cfg->isObject()) return Value();
    Value out = behaviorDefaults(name);
    if (out.isNone()) out = ObjectMaker().finish();
    for (uint32_t i = 0; i < cfg->size(); i++) {
      out = withField(out, utf8(cfg->entry(i).key), cfg->entry(i).value);
    }
    return out;
  }

  /** Pressable (explicit or implied by a press trigger, 02 § 2.8.1). */
  bool pressable(NodeInst* n, double* longPressMs, bool* swipe) override {
    if (n->is3d) {
      // 3D: only pickable models raise pointer events (02 § 2.14.3).
      if (!isPickable(n)) return false;
      const Value cfg = behavior(n, "pickable");
      const Value* ms = cfg.isNone() ? nullptr : field(cfg, "longPressMs");
      *longPressMs = ms != nullptr && ms->isNumber() && std::isfinite(ms->asNumber()) ? ms->asNumber() : 500;
      *swipe = false;
      return true;
    }
    const Value cfg = behavior(n, "pressable");
    if (cfg.isNone() && !impliesPressable(n->source)) return false;
    const Value* ms = cfg.isNone() ? nullptr : field(cfg, "longPressMs");
    *longPressMs = ms != nullptr && ms->isNumber() && std::isfinite(ms->asNumber()) ? ms->asNumber() : 500;
    const Value* sw = cfg.isNone() ? nullptr : field(cfg, "swipe");
    // P1 (02 § 2.8.1): only an explicit pressable can raise `swipe`.
    *swipe = sw != nullptr && sw->isBoolean() && sw->asBoolean();
    return true;
  }

  void fire(NodeInst* n, const std::string& name, const Value& payload) override {
    bubble(n, name, payload);
  }

  void queue(NodeInst* n, const std::string& name, const Value& payload) override {
    queueDerived(name, payload, n, nullptr);
  }

  void complete(NodeInst* n, const std::string& name, const Value& payload) override {
    auto item = std::make_shared<Scheduled>();
    item->kind = Scheduled::kCall;
    item->run = [this, n, name, payload]() { bubble(n, name, payload); };
    item->ctx.node = n;
    scheduler_.add(t_, n->doc, item);
  }


  void setFlag(NodeInst* n, Flag flag, bool value) override {
    bool* f = flag == Flag::kPressed    ? &n->pressed
              : flag == Flag::kDragging ? &n->dragging
              : flag == Flag::kHovered  ? &n->hovered
                                        : &n->focused;
    if (*f == value) return;
    beforeNodeChange(n);
    *f = value;
  }

  /** Writes a prop's runtime layer (L2) without transition (behaviors, 05 § 5.2). */
  void setRuntime(NodeInst* n, const char* prop, double value) override {
    const int i = n->info->indexOf(prop);
    if (i < 0) return;
    n->runtime[i] = Value::number(value);
    recompose(n, nullptr);
  }

  /** Writes both scroll offsets (L2) at once, so one `scroll` event is raised. */
  void setScroll(NodeInst* n, double sx, double sy) override {
    const int ix = n->info->indexOf("scrollX");
    const int iy = n->info->indexOf("scrollY");
    if (ix < 0 || iy < 0) return;
    n->runtime[ix] = Value::number(sx);
    n->runtime[iy] = Value::number(sy);
    recompose(n, nullptr);
  }

  void clearRuntime(NodeInst* n, const char* prop) override {
    const int i = n->info->indexOf(prop);
    if (i < 0 || n->runtime.count(i) == 0) return;
    n->runtime.erase(i);
    recompose(n, nullptr);
  }

  bool isBound(NodeInst* n, const char* prop) override {
    const Value* props = field(n->source, "props");
    const Value* v = props == nullptr ? nullptr : field(*props, prop);
    return v != nullptr && isBinding(*v);
  }

  /** Focusable nodes that can take focus (05 § 5.7.5), in focus order. */
  std::vector<NodeInst*> focusCandidates() {
    std::vector<NodeInst*> found;
    std::function<void(NodeInst*)> visit = [&](NodeInst* n) {
      if (n->destroyed || n->is3d || !n->hasBox || !isVisibleProp(n)) return;
      const Value& e = propValue(n, "enabled");
      if (e.isBoolean() && !e.asBoolean()) return;
      if (hasBehavior(n, "focusable")) found.push_back(n);
      for (NodeInst* c : n->children) visit(c);
    };
    if (!design_ && rootNav_ != nullptr) {
      // Like keys: the top-most modal overlay and those above it; else screens, then overlays.
      std::vector<std::shared_ptr<OverlayInst>> open;
      for (const auto& ov : overlays_) {
        if (ov->state != "closing" && ov->doc->root != nullptr) open.push_back(ov);
      }
      int modal = -1;
      for (int i = static_cast<int>(open.size()) - 1; i >= 0 && modal < 0; i--) {
        if (open[static_cast<size_t>(i)]->modal) modal = i;
      }
      std::vector<NodeInst*> roots;
      if (modal < 0) roots = navVisible(rootNav_);
      for (size_t i = static_cast<size_t>(std::max(0, modal)); i < open.size(); i++) {
        roots.push_back(open[i]->doc->root);
      }
      for (NodeInst* r : roots) visit(r);
    }
    std::vector<std::pair<NodeInst*, double>> ordered;
    for (NodeInst* n : found) {
      const Value cfg = behavior(n, "focusable");
      const Value* order = field(cfg, "order");
      ordered.push_back(
          {n, order != nullptr && order->isNumber() && std::isfinite(order->asNumber()) ? order->asNumber() : 0});
    }
    std::stable_sort(ordered.begin(), ordered.end(),
                     [](const auto& a, const auto& b) { return a.second < b.second; });
    std::vector<NodeInst*> out;
    for (const auto& o : ordered) out.push_back(o.first);
    return out;
  }

  /** The `focus` action (03 § 3.3, P1): `target` must be an enabled focusable node. */
  ActionFail focusNode(NodeInst* node) {
    if (design_) return {};
    if (!hasBehavior(node, "focusable")) {
      return fail("focus: \"" + node->id + "\" is not focusable", "action.target");
    }
    if (!enabled(node)) return fail("focus: \"" + node->id + "\" is disabled", "action.invalid");
    focus_.set(node, true);
    input_.reveal(node);
    return {};
  }

  /** Where the focused node is drawn, for its ring; false when it is not shown. */
  bool ringPlacement(NodeInst* n, Matrix2D* world) {
    if (n->destroyed || !n->hasBox) return false;
    NodeInst* top = n;
    for (NodeInst* p = n->parent; p != nullptr; p = p->parent) {
      if (std::find(p->children.begin(), p->children.end(), top) == p->children.end() || !p->hasBox) {
        return false;
      }
      top = p;
    }
    if (std::find(stageRoots_.begin(), stageRoots_.end(), top) == stageRoots_.end()) return false;
    if (!worldMatrix(n, world)) return false;
    double corners[4][2];
    apply(*world, 0, 0, &corners[0][0], &corners[0][1]);
    apply(*world, n->box[2], 0, &corners[1][0], &corners[1][1]);
    apply(*world, n->box[2], n->box[3], &corners[2][0], &corners[2][1]);
    apply(*world, 0, n->box[3], &corners[3][0], &corners[3][1]);
    const double eps = 1e-6;
    for (NodeInst* a = n->parent; a != nullptr; a = a->parent) {
      const Value& clip = propValue(a, "clip");
      if (!(clip.isBoolean() && clip.asBoolean()) && !hasBehavior(a, "scrollable")) continue;
      Matrix2D m;
      Matrix2D inv;
      if (!worldMatrix(a, &m) || !invert(m, &inv) || !a->hasBox) return false;
      for (const auto& c : corners) {
        double x = 0;
        double y = 0;
        apply(inv, c[0], c[1], &x, &y);
        if (x < -eps || y < -eps || x > a->box[2] + eps || y > a->box[3] + eps) return false;
      }
    }
    return true;
  }

  /** The focus ring (P1): a rect above everything, around the focused node. */
  void syncRing(NodeInst* n) {
    if (backend_ == nullptr) return;
    Matrix2D world;
    const bool placed = n != nullptr && ringPlacement(n, &world);
    const auto token = [&](const char* name) {
      Value v;
      return resolveToken(bundle_->tokens(), name, theme_, &v) == TokenFailure::kNone ? v : Value();
    };
    const auto isHex = [](const std::string& s, size_t digits) {
      if (s.size() != digits + 1 || s[0] != '#') return false;
      for (size_t i = 1; i < s.size(); i++) {
        if (!std::isxdigit(static_cast<unsigned char>(s[i]))) return false;
      }
      return true;
    };
    const Value rawColor = token("focus.ring");
    const std::string rc = rawColor.isString() ? utf8(rawColor) : std::string();
    const std::string color = rawColor.isString() && (isHex(rc, 8) || isHex(rc, 6)) ? rc : "#3D8BFFFF";
    const Value rawWidth = token("focus.ringWidth");
    const double width = rawWidth.isNumber() && rawWidth.asNumber() >= 0 ? rawWidth.asNumber() : 2;
    const Value rawOffset = token("focus.ringOffset");
    const double offset = rawOffset.isNumber() ? rawOffset.asNumber() : 2;
    const bool transparent = isHex(color, 8) && color.substr(7) == "00";
    const bool visible = placed && width > 0 && !transparent;
    if (visible) {
      const double out = offset + width;
      double radius[4] = {0, 0, 0, 0};
      const Value& cr = propValue(n, "cornerRadius");
      if (cr.isNumber() && std::isfinite(cr.asNumber())) {
        radius[0] = radius[1] = radius[2] = radius[3] = cr.asNumber();
      } else if (cr.isList() && cr.size() == 4) {
        bool ok = true;
        for (uint32_t i = 0; i < 4; i++) ok = ok && cr.item(i).isNumber();
        for (uint32_t i = 0; ok && i < 4; i++) radius[i] = cr.item(i).asNumber();
      }
      std::vector<Value> rv;
      for (const double r : radius) rv.push_back(Value::number(r > 0 ? r + out : 0));
      const Matrix2D m = multiply(world, {1, 0, 0, 1, -out, -out});
      std::vector<Value> mv;
      for (const double x : m) mv.push_back(Value::number(x));
      const Value update =
          ObjectMaker()
              .set("props", ObjectMaker()
                                .set("fill", Value::null())
                                .set("stroke", text(color))
                                .set("strokeWidth", Value::number(width))
                                .set("strokeAlign", text("inside"))
                                .set("cornerRadius", listOf(rv))
                                .finish())
              .set("size", ObjectMaker()
                               .set("width", Value::number(n->box[2] + 2 * out))
                               .set("height", Value::number(n->box[3] + 2 * out))
                               .finish())
              .set("transform", listOf(mv))
              .set("visible", Value::boolean(true))
              .finish();
      if (ringId_ < 0) {
        ringId_ = nextRenderId_++;
        backend_->createNode(ringId_, "rect");
        ringSent_.clear();
      }
      const std::string key = toJson(update);
      if (key != ringSent_) {
        ringSent_ = key;
        backend_->updateNode(ringId_, update);
      }
    }
    if (visible != ringShown_) {
      ringShown_ = visible;
      syncStage();
    }
  }

  /** Play mode: the stage shows the root navigator's screens and, above them, the ring. */
  void syncStage() {
    docOrderValid_ = false;
    if (stageId_ < 0 || backend_ == nullptr || rootNav_ == nullptr) return;
    const std::vector<NodeInst*> roots = navVisible(rootNav_);
    std::vector<int> ids;
    for (NodeInst* r : roots) ids.push_back(r->renderId);
    std::vector<NodeInst*> tops = roots;
    for (const auto& ov : overlays_) {
      if (ov->backdropId >= 0) ids.push_back(ov->backdropId);
      NodeInst* r = ov->doc->root;
      if (r != nullptr && !r->destroyed) {
        ids.push_back(r->renderId);
        tops.push_back(r);
      }
    }
    for (NodeInst* r : tops) {
      if (std::find(stageRoots_.begin(), stageRoots_.end(), r) == stageRoots_.end()) queueLayout(r);
    }
    stageRoots_ = tops;
    if (ringShown_ && ringId_ >= 0) ids.push_back(ringId_);
    if (ids == stageIds_) return;
    stageIds_ = ids;
    backend_->setChildren(stageId_, ids);
  }

  // ---------------------------------------------------------------------------------------------
  // Navigators, page transitions and overlays (03 § 3.6–3.7, 05 § 5.8)
  // ---------------------------------------------------------------------------------------------

  /** A page transition object completed from the defaults (`navigation.ts`, `pageTransition`). */
  static PageTransition pageTransitionOf(const Value& value, const Value& projectDefault,
                                         const Value* base) {
    const Value d = projectDefault.isObject() ? projectDefault : ObjectMaker().finish();
    const Value v = value.isObject() ? value : base != nullptr ? *base : ObjectMaker().finish();
    PageTransition out;
    const Value* vk = field(v, "kind");
    const Value* dk = field(d, "kind");
    out.kind = vk != nullptr && vk->isString() ? utf8(*vk) : dk != nullptr && dk->isString() ? utf8(*dk) : "fade";
    const Value* vd = field(v, "durationMs");
    const Value* dur = vd != nullptr ? vd : field(d, "durationMs");
    const double durationMs = dur != nullptr && dur->isNumber() && std::isfinite(dur->asNumber()) &&
                                      dur->asNumber() >= 0
                                  ? dur->asNumber()
                                  : 250;
    Easing own;
    const Value* ve = field(v, "easing");
    const bool hasOwn = ve != nullptr && easingOf(*ve, &own);
    Easing easing;
    const Value* de = field(d, "easing");
    if (hasOwn) easing = own;
    else if (de == nullptr || !easingOf(*de, &easing)) easingOf(text(kDefaultEasing), &easing);
    out.easing = easing;
    // P1 spring: the duration comes from the spring, except for `custom`.
    SpringParams spring;
    const Value* springFrom = hasOwn ? ve : de;
    const bool isSpring = out.kind != "custom" && springFrom != nullptr && springParams(*springFrom, &spring);
    out.durationMs = out.kind == "none" ? 0 : isSpring ? springDurationMs(spring) : durationMs;
    if (out.kind == "custom") {
      // The object that made the transition custom supplies its animations and duration.
      const Value& src = vk != nullptr && vk->isString() ? v : d;
      const Value* outA = field(v, "outAnimation") != nullptr ? field(v, "outAnimation") : field(src, "outAnimation");
      const Value* inA = field(v, "inAnimation") != nullptr ? field(v, "inAnimation") : field(src, "inAnimation");
      if (outA != nullptr && outA->isString()) out.outAnimation = utf8(*outA);
      if (inA != nullptr && inA->isString()) out.inAnimation = utf8(*inA);
      const Value* sd = field(src, "durationMs");
      out.explicitDuration = (vd != nullptr && vd->isNumber()) || (sd != nullptr && sd->isNumber());
    }
    return out;
  }

  static void pagePresentation(const std::string& kind, bool in, double k, double w, double h,
                               double out[4]) {
    const auto pres = [&](double dx, double dy, double scale, double opacity) {
      out[0] = dx;
      out[1] = dy;
      out[2] = scale;
      out[3] = opacity;
    };
    if (kind == "fade") pres(0, 0, 1, in ? k : 1 - k);
    else if (kind == "slideLeft") in ? pres(w * (1 - k), 0, 1, 1) : pres(-w * k, 0, 1, 1);
    else if (kind == "slideRight") in ? pres(-w * (1 - k), 0, 1, 1) : pres(w * k, 0, 1, 1);
    else if (kind == "slideUp") in ? pres(0, h * (1 - k), 1, 1) : pres(0, -h * k, 1, 1);
    else if (kind == "slideDown") in ? pres(0, -h * (1 - k), 1, 1) : pres(0, h * k, 1, 1);
    else if (kind == "push") in ? pres(w * (1 - k), 0, 1, 1) : pres(-0.3 * w * k, 0, 1, 1 - 0.15 * k);
    else if (kind == "cover") in ? pres(w * (1 - k), 0, 1, 1) : pres(0, 0, 1, 1);
    else if (kind == "reveal") in ? pres(0, 0, 1, 1) : pres(-w * k, 0, 1, 1);
    else if (kind == "scale") in ? pres(0, 0, 0.92 + 0.08 * k, k) : pres(0, 0, 1, 1 - k);
    else pres(0, 0, 1, 1);
  }

  std::shared_ptr<NavEntry> buildEntry(Navigator* nav, const std::string& id,
                                       const std::string& kind, const Value& src, int index,
                                       const Value& params) {
    DocInst* doc = newDoc(id, kind, nav->key + "/" + id + "@" + std::to_string(index), nav->host,
                          src, nullptr);
    doc->nav = nav;
    doc->navParams = params;
    instantiate(doc, *field(src, "root"), nav->host);
    auto entry = std::make_shared<NavEntry>();
    entry->doc = doc;
    return entry;
  }

  /** The screen roots a navigator shows, in paint order. */
  std::vector<NodeInst*> navVisible(Navigator* nav) {
    std::vector<NodeInst*> out;
    const auto add = [&](const std::shared_ptr<NavEntry>& e) {
      if (!e) return;
      NodeInst* r = e->doc->root;
      if (r != nullptr && !r->destroyed && std::find(out.begin(), out.end(), r) == out.end()) {
        out.push_back(r);
      }
    };
    const std::shared_ptr<NavTransition>& tr = nav->trans;
    if (!tr) {
      add(nav->stack.empty() ? nullptr : nav->stack.back());
    } else if (tr->spec.kind == "reveal") {
      add(tr->inRole);
      add(tr->outRole);
    } else {
      add(tr->outRole);
      add(tr->inRole);
    }
    return out;
  }

  /** Shows a navigator's visible screens: a navigator node's children, or the stage (root). */
  void attachNav(Navigator* nav) {
    if (nav == rootNav_ && !nav->stack.empty()) doc_ = nav->stack.back()->doc;
    NodeInst* host = nav->host;
    if (host == nullptr) {
      syncStage();
      return;
    }
    const std::vector<NodeInst*> roots = navVisible(nav);
    if (roots == host->children) return;
    for (NodeInst* r : roots) {
      if (std::find(host->children.begin(), host->children.end(), r) == host->children.end()) {
        queueLayout(r);
      }
    }
    host->children = roots;
    if (backend_ != nullptr) {
      std::vector<int> ids;
      for (NodeInst* r : roots) ids.push_back(r->renderId);
      backend_->setChildren(host->renderId, ids);
    }
    queueLayout(host);
    // `currentScreen` and `depth` (02 § 2.6.12) may have changed.
    beforeNodeChange(host);
    docOrderValid_ = false;
  }

  void navArea(Navigator* nav, double* w, double* h) {
    if (nav->host == nullptr) {
      deviceSize(w, h);
      return;
    }
    *w = nav->host->hasBox ? nav->host->box[2] : 0;
    *h = nav->host->hasBox ? nav->host->box[3] : 0;
  }

  /** Sets the render-only transition placement of a screen or overlay root. */
  void setPresent(NodeInst* n, const double* p) {
    if (n == nullptr || n->destroyed) return;
    const bool identity = p == nullptr || (p[0] == 0 && p[1] == 0 && p[2] == 1 && p[3] == 1);
    if (identity && !n->hasPresent) return;
    if (!identity && n->hasPresent && std::equal(p, p + 4, n->present)) return;
    n->hasPresent = !identity;
    if (!identity) std::copy(p, p + 4, n->present);
    const double opacity = identity ? 1 : p[3];
    if (opacity != n->opacityFactor) {
      n->opacityFactor = opacity;
      queueRender(n, true, false);
    }
    updateMatrix(n);
  }

  /** An overlay root's position and a screen or overlay root's transition placement. */
  Matrix2D placed(NodeInst* n, const Matrix2D& m) {
    if (!n->hasBox) return m;
    Matrix2D out = m;
    double ox = 0;
    double oy = 0;
    OverlayInst* ov = n->parent == nullptr && n->doc->root == n ? n->doc->overlay : nullptr;
    if (ov != nullptr) {
      double W = 0;
      double H = 0;
      deviceSize(&W, &H);
      const double w = n->box[2];
      const double h = n->box[3];
      if (ov->position == "xy") {
        ox = ov->px;
        oy = ov->py;
      } else {
        ox = (W - w) / 2;
        oy = ov->position == "top" ? 0 : ov->position == "bottom" ? H - h : (H - h) / 2;
      }
      out = {out[0], out[1], out[2], out[3], out[4] + ox, out[5] + oy};
    }
    if (!n->hasPresent) return out;
    const double cx = n->box[0] + ox + n->box[2] / 2;
    const double cy = n->box[1] + oy + n->box[3] / 2;
    const double s = n->present[2];
    return multiply({s, 0, 0, s, cx * (1 - s) + n->present[0], cy * (1 - s) + n->present[1]}, out);
  }

  /** A page transition from an action (03 § 3.6); unknown kinds are instant, with a warning. */
  PageTransition pageSpec(const Value& value, const std::string& owner, bool overlay) {
    const Value* settings = field(bundle_->project(), "settings");
    const Value* def = settings == nullptr ? nullptr : field(*settings, "defaultPageTransition");
    const Value overlayBase =
        ObjectMaker().set("kind", text("scale")).set("durationMs", Value::number(200)).finish();
    PageTransition spec = pageTransitionOf(value, def == nullptr ? Value() : *def,
                                           overlay ? &overlayBase : nullptr);
    static const std::set<std::string> kinds = {"none",     "fade",  "slideLeft", "slideRight",
                                                "slideUp",  "slideDown", "push",  "cover",
                                                "reveal",   "scale", "custom"};
    if ((overlay && spec.kind == "custom") || kinds.count(spec.kind) == 0) {
      emit("warning", &owner,
           ObjectMaker()
               .set("code", text("nav.transitionUnsupported"))
               .set("message", text(spec.kind == "custom"
                                        ? "Overlays do not support custom transitions; the change is instant"
                                        : "Unknown transition kind \"" + spec.kind +
                                              "\"; the change is instant"))
               .finish());
      PageTransition none;
      none.easing = spec.easing;
      return none;
    }
    return spec;
  }

  /** A `custom` transition (03 § 3.6): its animations must exist in the pages' documents. */
  PageTransition customSpec(const PageTransition& spec, DocInst* outDoc, DocInst* inDoc,
                            const std::string& owner, std::shared_ptr<AnimationDef>* outDef,
                            std::shared_ptr<AnimationDef>* inDef) {
    *outDef = nullptr;
    *inDef = nullptr;
    if (spec.kind != "custom") return spec;
    const bool hasOut = outDoc != nullptr && !spec.outAnimation.empty();
    const bool hasIn = !spec.inAnimation.empty();
    if (hasOut) *outDef = findAnimation(outDoc->source, spec.outAnimation);
    if (hasIn) *inDef = findAnimation(inDoc->source, spec.inAnimation);
    std::string problem;
    if (!hasOut && !hasIn) problem = "A custom transition needs outAnimation or inAnimation";
    else if (hasOut && !*outDef) problem = "No animation \"" + spec.outAnimation + "\" in " + outDoc->docId;
    else if (hasIn && !*inDef) problem = "No animation \"" + spec.inAnimation + "\" in " + inDoc->docId;
    if (!problem.empty()) {
      emit("warning", &owner,
           ObjectMaker()
               .set("code", text("nav.transitionUnsupported"))
               .set("message", text(problem + "; the change is instant"))
               .finish());
      *outDef = nullptr;
      *inDef = nullptr;
      PageTransition none;
      none.easing = spec.easing;
      return none;
    }
    PageTransition out = spec;
    if (!spec.explicitDuration) {
      out.durationMs = std::max(*outDef ? (*outDef)->durationMs : 0.0, *inDef ? (*inDef)->durationMs : 0.0);
    }
    return out;
  }

  /** The navigator an action addresses (03 § 3.3 Navigators). */
  ActionFail navigatorFor(const ActionContext& ctx, const Value* host, Navigator** out) {
    if (host == nullptr || host->isNull()) {
      // The navigator showing the nearest enclosing screen; overlays use the root navigator.
      for (DocInst* d = ctx.doc; d != nullptr; d = d->parentDoc) {
        if (d->nav != nullptr) {
          *out = d->nav;
          return {};
        }
        if (d->overlay != nullptr) break;
      }
    } else if (!(host->isString() && utf8(*host) == "root")) {
      NodeInst* n = nullptr;
      ActionFail f = nodeAt(ctx, host, &n);
      if (f.failed) return f;
      if (n->type != "navigator" || n->nav == nullptr) {
        return fail(toJson(*host) + " is not a navigator node", "nav.host");
      }
      *out = n->nav;
      return {};
    }
    if (rootNav_ == nullptr) return fail("No root navigator", "nav.host");
    *out = rootNav_;
    return {};
  }

  /** Evaluates an action's `params` object (navigate, openOverlay) once, with `event`. */
  ActionFail actionParams(const ActionContext& ctx, const Value* params, const std::string& site,
                          Value* out) {
    ObjectMaker m;
    if (params != nullptr && params->isObject()) {
      for (uint32_t i = 0; i < params->size(); i++) {
        const std::string name = utf8(params->entry(i).key);
        Value v;
        ActionFail f = arg(ctx, params->entry(i).value, site + ".params." + name, nullptr, &v);
        if (f.failed) return f;
        m.set(name, v);
      }
    }
    *out = m.finish();
    return {};
  }

  ActionFail navigateAction(const ActionContext& ctx, const Value& a, const std::string& site,
                            Awaited* started) {
    const Value* toField = field(a, "to");
    Value to;
    ActionFail f = arg(ctx, toField == nullptr ? Value() : *toField, site + ".to", "string", &to);
    if (f.failed) return f;
    if (!to.isString() || to.asText().empty()) return fail("navigate needs a screen id", "action.invalid");
    const Value* modeField = field(a, "mode");
    const std::string mode = modeField == nullptr ? "push" : modeField->isString() ? utf8(*modeField) : "?";
    if (mode != "push" && mode != "replace" && mode != "reset") {
      return fail("Unknown navigate mode " + toJson(*modeField), "action.invalid");
    }
    Navigator* nav = nullptr;
    f = navigatorFor(ctx, field(a, "host"), &nav);
    if (f.failed) return f;
    Value params;
    f = actionParams(ctx, field(a, "params"), site, &params);
    if (f.failed) return f;
    const Value* tr = field(a, "transition");
    f = navigate(nav, utf8(to), mode, params, pageSpec(tr == nullptr ? Value() : *tr, ctx.owner, false),
                 ctx.owner);
    if (f.failed) return f;
    // `await` (P1): until `pageShown`; a navigator node destroyed mid-transition ends it too.
    if (nav->trans) {
      NodeInst* host = nav->host;
      *started = {nav->trans.get(), [host]() { return host != nullptr && host->destroyed; }, host};
    }
    return {};
  }

  /** `navigate` (05 § 5.8): builds the incoming screen, queues `pageEnter`, starts the transition. */
  ActionFail navigate(Navigator* nav, const std::string& screenId, const std::string& mode,
                      const Value& params, const PageTransition& spec, const std::string& owner) {
    const Value* src = bundle_->get(screenId);
    if (src == nullptr || bundle_->kindOf(screenId) != DocKindOf::kScreen || !isNodeLike(field(*src, "root"))) {
      return fail("Screen \"" + screenId + "\" not found", "nav.unknownScreen");
    }
    for (DocInst* d = nav->host != nullptr ? nav->host->doc : nullptr; d != nullptr; d = d->parentDoc) {
      if (d->docId == screenId) return fail("\"" + screenId + "\" would contain itself", "nav.recursive");
    }
    finishTransition(nav, true);
    const std::vector<std::shared_ptr<NavEntry>> stack = nav->stack;
    const std::shared_ptr<NavEntry> top = stack.empty() ? nullptr : stack.back();
    const int index = mode == "push" ? static_cast<int>(stack.size())
                      : mode == "replace" ? std::max(0, static_cast<int>(stack.size()) - 1)
                                          : 0;
    std::shared_ptr<NavEntry> entry = buildEntry(nav, screenId, "screen", *src, index, params);
    entry->hasPushed = true;
    entry->pushed = spec;
    std::vector<std::shared_ptr<NavEntry>> removed;
    if (mode == "push") {
      nav->stack.push_back(entry);
    } else if (mode == "replace") {
      if (!nav->stack.empty()) nav->stack.pop_back();
      nav->stack.push_back(entry);
      if (top) removed.push_back(top);
    } else {
      nav->stack = {entry};
      removed.assign(stack.rbegin(), stack.rend());
    }
    nav->pending.insert(nav->pending.end(), removed.begin(), removed.end());
    queueDerived("pageEnter",
                 ObjectMaker()
                     .set("from", top ? text(top->doc->docId) : Value::null())
                     .set("params", params)
                     .finish(),
                 nullptr, entry->doc);
    std::shared_ptr<AnimationDef> outDef;
    std::shared_ptr<AnimationDef> inDef;
    auto trans = std::make_shared<NavTransition>();
    trans->spec = customSpec(spec, top ? top->doc : nullptr, entry->doc, owner, &outDef, &inDef);
    trans->start = t_;
    trans->inRole = entry;
    trans->outRole = top;
    trans->incoming = entry;
    trans->outgoing = top;
    trans->keepOutgoing = mode == "push";
    trans->removed = removed;
    nav->trans = trans;
    addRunningNav(nav);
    attachNav(nav);
    startDriven(*trans, outDef, inDef);
    presentNav(nav, false);
    nav->stamp = ++navSeq_;
    emit("nav", &nav->key,
         ObjectMaker()
             .set("name", text(mode))
             .set("value", text(screenId))
             .set("from", top ? text(top->doc->docId) : Value::null())
             .set("transition", text(trans->spec.kind))
             .finish());
    return {};
  }

  void startDriven(NavTransition& tr, const std::shared_ptr<AnimationDef>& outDef,
                   const std::shared_ptr<AnimationDef>& inDef) {
    if (outDef && tr.outRole) tr.driven.push_back(anim_.startDriven(tr.outRole->doc, outDef));
    if (inDef) tr.driven.push_back(anim_.startDriven(tr.inRole->doc, inDef));
  }

  void addRunningNav(Navigator* nav) {
    if (std::find(runningNavs_.begin(), runningNavs_.end(), nav) == runningNavs_.end()) {
      runningNavs_.push_back(nav);
    }
  }

  void removeRunningNav(Navigator* nav) {
    runningNavs_.erase(std::remove(runningNavs_.begin(), runningNavs_.end(), nav), runningNavs_.end());
  }

  ActionFail backAction(const ActionContext& ctx, const Value& a) {
    Navigator* nav = nullptr;
    ActionFail f = navigatorFor(ctx, field(a, "host"), &nav);
    if (f.failed) return f;
    const Value* tr = field(a, "transition");
    const bool own = tr != nullptr && tr->isObject();
    PageTransition spec;
    if (own) spec = pageSpec(*tr, ctx.owner, false);
    const Value* toRoot = field(a, "toRoot");
    back(nav, own ? &spec : nullptr, toRoot != nullptr && toRoot->isBoolean() && toRoot->asBoolean(),
         ctx.owner);
    return {};
  }

  /** `back` (05 § 5.8): without its own transition, the push transition plays in reverse. */
  void back(Navigator* nav, const PageTransition* spec, bool toRoot, const std::string& owner) {
    finishTransition(nav, true);
    const std::vector<std::shared_ptr<NavEntry>> stack = nav->stack;
    if (stack.size() <= 1) {
      emit("warning", &owner,
           ObjectMaker()
               .set("code", text("nav.backAtRoot"))
               .set("message", text("back: the navigator \"" + nav->key + "\" is at depth 1"))
               .finish());
      return;
    }
    const std::shared_ptr<NavEntry> top = stack.back();
    const size_t ri = toRoot ? 0 : stack.size() - 2;
    const std::shared_ptr<NavEntry> revealed = stack[ri];
    std::vector<std::shared_ptr<NavEntry>> removed(stack.begin() + static_cast<std::ptrdiff_t>(ri) + 1, stack.end());
    std::reverse(removed.begin(), removed.end());
    nav->stack.assign(stack.begin(), stack.begin() + static_cast<std::ptrdiff_t>(ri) + 1);
    nav->pending.insert(nav->pending.end(), removed.begin(), removed.end());
    reactivate(*revealed);
    queueDerived("pageEnter",
                 ObjectMaker()
                     .set("from", text(top->doc->docId))
                     .set("params", revealed->doc->navParams.isNone() ? ObjectMaker().finish()
                                                                       : revealed->doc->navParams)
                     .finish(),
                 nullptr, revealed->doc);
    const bool reverse = spec == nullptr && top->hasPushed;
    const PageTransition used = spec != nullptr ? *spec
                                : top->hasPushed ? top->pushed
                                                 : pageSpec(Value(), owner, false);
    const std::shared_ptr<NavEntry> inRole = reverse ? top : revealed;
    const std::shared_ptr<NavEntry> outRole = reverse ? revealed : top;
    std::shared_ptr<AnimationDef> outDef;
    std::shared_ptr<AnimationDef> inDef;
    auto trans = std::make_shared<NavTransition>();
    trans->spec = customSpec(used, outRole->doc, inRole->doc, owner, &outDef, &inDef);
    trans->start = t_;
    trans->inRole = inRole;
    trans->outRole = outRole;
    trans->reverse = reverse;
    trans->incoming = revealed;
    trans->outgoing = top;
    trans->removed = removed;
    nav->trans = trans;
    addRunningNav(nav);
    attachNav(nav);
    startDriven(*trans, outDef, inDef);
    presentNav(nav, false);
    nav->stamp = ++navSeq_;
    emit("nav", &nav->key,
         ObjectMaker()
             .set("name", text("back"))
             .set("value", text(revealed->doc->docId))
             .set("from", text(top->doc->docId))
             .set("transition", text(trans->spec.kind))
             .finish());
  }

  /** Phase 7: places the pages of a running transition; it finishes at its end. */
  void presentNav(Navigator* nav, bool canFinish) {
    const std::shared_ptr<NavTransition> tr = nav->trans;
    if (!tr) return;
    const double d = tr->spec.durationMs;
    const double raw = d > 0 ? std::min(1.0, std::max(0.0, (t_ - tr->start) / d)) : 1;
    if (raw >= 1 && canFinish) {
      finishTransition(nav, false);
      return;
    }
    if (!tr->driven.empty()) {
      // `custom`: the animations play in real time from the transition's start.
      const double e = std::min(std::max(0.0, t_ - tr->start), d);
      for (const auto& a : tr->driven) anim_.drive(a, tr->reverse ? d - e : e);
      return;
    }
    const double k = tr->reverse ? tr->spec.easing(1 - raw) : tr->spec.easing(raw);
    double w = 0;
    double h = 0;
    navArea(nav, &w, &h);
    double p[4];
    pagePresentation(tr->spec.kind, true, k, w, h, p);
    setPresent(tr->inRole->doc->root, p);
    if (tr->outRole) {
      pagePresentation(tr->spec.kind, false, k, w, h, p);
      setPresent(tr->outRole->doc->root, p);
    }
  }

  /** Ends a navigator's transition; completion events follow in phase 3 (or at once). */
  void finishTransition(Navigator* nav, bool instant) {
    const std::shared_ptr<NavTransition> tr = nav->trans;
    if (!tr) return;
    nav->trans = nullptr;
    removeRunningNav(nav);
    setPresent(tr->inRole->doc->root, nullptr);
    if (tr->outRole) setPresent(tr->outRole->doc->root, nullptr);
    // The animations of a `custom` transition are released (no `animationEnd`).
    for (const auto& a : tr->driven) anim_.release1(a);
    attachNav(nav);
    if (tr->keepOutgoing && tr->outgoing) deactivate(*tr->outgoing);
    if (instant) {
      completeNav(nav, tr, false);
    } else {
      auto item = std::make_shared<Scheduled>();
      item->kind = Scheduled::kCall;
      item->run = [this, nav, tr]() { completeNav(nav, tr, true); };
      item->nav = nav;
      item->trans = tr;
      scheduler_.add(t_, nullptr, item);
    }
  }

  /** `pageExit` for the screens that left, then `pageShown` for the incoming one (05 § 5.8). */
  void completeNav(Navigator* nav, const std::shared_ptr<NavTransition>& tr, bool inPhase3) {
    const std::string to = tr->incoming->doc->docId;
    const std::shared_ptr<NavEntry> out = tr->outgoing;
    for (const auto& e : tr->removed) destroyEntry(nav, e, &to);
    const bool outRemoved = out && std::find(tr->removed.begin(), tr->removed.end(), out) != tr->removed.end();
    if (out && !outRemoved && out->doc->alive) {
      docEvent(out->doc, "pageExit", ObjectMaker().set("to", text(to)).finish());
    }
    if (tr->incoming->doc->alive) {
      docEvent(tr->incoming->doc, "pageShown",
               ObjectMaker()
                   .set("from", out ? text(out->doc->docId) : Value::null())
                   .set("params", tr->incoming->doc->navParams.isNone() ? ObjectMaker().finish()
                                                                         : tr->incoming->doc->navParams)
                   .finish());
    }
    endAwait(tr.get(), inPhase3);
  }

  /** Destroys a screen that left its navigator, after `pageExit` (inner navigator nodes first). */
  void destroyEntry(Navigator* nav, const std::shared_ptr<NavEntry>& e, const std::string* to) {
    nav->pending.erase(std::remove(nav->pending.begin(), nav->pending.end(), e), nav->pending.end());
    NodeInst* root = e->doc->root;
    if (root == nullptr || root->destroyed) return;
    std::vector<Navigator*> hosts;
    forEachNode(root, [&](NodeInst* n) {
      if (n->nav != nullptr && n != root) hosts.push_back(n->nav);
    });
    for (auto h = hosts.rbegin(); h != hosts.rend(); ++h) {
      for (auto s = (*h)->stack.rbegin(); s != (*h)->stack.rend(); ++s) {
        if ((*s)->doc->alive) {
          docEvent((*s)->doc, "pageExit", ObjectMaker().set("to", Value::null()).finish());
        }
      }
    }
    if (to != nullptr && e->doc->alive) {
      docEvent(e->doc, "pageExit", ObjectMaker().set("to", text(*to)).finish());
    }
    if (root->destroyed) return;
    if (nav->host == nullptr) {
      if (std::find(stageRoots_.begin(), stageRoots_.end(), root) != stageRoots_.end()) {
        stageRoots_.erase(std::remove(stageRoots_.begin(), stageRoots_.end(), root), stageRoots_.end());
        stageIds_.erase(std::remove(stageIds_.begin(), stageIds_.end(), root->renderId), stageIds_.end());
        if (stageId_ >= 0 && backend_ != nullptr) backend_->setChildren(stageId_, stageIds_);
      }
    } else {
      auto& kids = nav->host->children;
      if (std::find(kids.begin(), kids.end(), root) != kids.end()) {
        kids.erase(std::remove(kids.begin(), kids.end(), root), kids.end());
        if (backend_ != nullptr) {
          std::vector<int> ids;
          for (NodeInst* c : kids) ids.push_back(c->renderId);
          backend_->setChildren(nav->host->renderId, ids);
        }
      }
    }
    destroyNode(root);
    docOrderValid_ = false;
  }

  static bool within(DocInst* doc, DocInst* screen) {
    for (DocInst* d = doc; d != nullptr; d = d->parentDoc) {
      if (d == screen) return true;
    }
    return false;
  }

  /** A screen below the top of its stack is inactive (05 § 5.1): timers, waits, animations pause. */
  void deactivate(NavEntry& e) {
    if (e.suspended) return;
    e.suspended = true;
    DocInst* screen = e.doc;
    e.suspendedItems = scheduler_.suspend(
        [screen](const Scheduled& item) { return item.doc != nullptr && within(item.doc, screen); }, t_);
    anim_.suspend([screen](DocInst* d) { return within(d, screen); }, true);
    // glTF clips stop where they are (05 § 5.1, 05 § 5.12).
    for (NodeInst* n : clipModels_) {
      if (n->model && within(n->doc, screen)) n->model->clips.advance(t_, durationOf(n));
    }
  }

  /** Reactivates a screen: timers resume with the time they had left; bindings re-evaluate. */
  void reactivate(NavEntry& e) {
    const bool was = e.suspended;
    std::vector<std::pair<std::shared_ptr<Scheduled>, double>> items;
    items.swap(e.suspendedItems);
    e.suspended = false;
    DocInst* screen = e.doc;
    if (was) anim_.suspend([screen](DocInst* d) { return within(d, screen); }, false);
    // glTF clips go on from now, with the time they had.
    for (NodeInst* n : clipModels_) {
      if (n->model && within(n->doc, screen)) n->model->clips.hold(t_);
    }
    if (!items.empty()) {
      const std::vector<std::shared_ptr<Scheduled>> resumed = scheduler_.resume(items, t_);
      for (size_t i = 0; i < items.size(); i++) {
        const std::shared_ptr<Scheduled>& item = items[i].first;
        if (item->kind == Scheduled::kTimer && item->doc != nullptr) {
          const auto it = item->doc->timers.find(item->name);
          if (it != item->doc->timers.end() && it->second == item) it->second = resumed[i];
        }
      }
    }
    NodeInst* root = e.doc->root;
    if (root == nullptr || root->destroyed) return;
    const DepPred all = [](const std::string&, DocInst*) { return true; };
    Changes ch;
    refreshDocInputs(root->doc, all, ch);
    refresh(root, all, ch);
  }

  // Overlays (03 § 3.7) ------------------------------------------------------------------------

  ActionFail openOverlayAction(const ActionContext& ctx, const Value& a, const std::string& site,
                               Awaited* started) {
    const Value* compField = field(a, "component");
    Value component;
    ActionFail f = arg(ctx, compField == nullptr ? Value() : *compField, site + ".component", "string",
                       &component);
    if (f.failed) return f;
    if (!component.isString()) return fail("openOverlay needs a component id", "action.invalid");
    const std::string compId = utf8(component);
    const Value* src = bundle_->get(compId);
    if (src == nullptr || bundle_->kindOf(compId) != DocKindOf::kComponent || !isNodeLike(field(*src, "root"))) {
      return fail("Component \"" + compId + "\" not found", "overlay.unknownComponent");
    }
    auto ov = std::make_shared<OverlayInst>();
    ov->component = compId;
    std::string id;
    if (const Value* idField = field(a, "id")) {
      Value v;
      f = arg(ctx, *idField, site + ".id", "string", &v);
      if (f.failed) return f;
      if (v.isString()) id = utf8(v);
    }
    ov->id = id.empty() ? "overlay" + std::to_string(++overlaySeq_) : id;
    const auto flag = [&](const char* key, bool fallback, bool* out) {
      const Value* v = field(a, key);
      if (v == nullptr) {
        *out = fallback;
        return ActionFail();
      }
      Value b;
      ActionFail r = arg(ctx, *v, site + "." + key, "boolean", &b);
      *out = b.isBoolean() && b.asBoolean();
      return r;
    };
    f = flag("modal", true, &ov->modal);
    if (f.failed) return f;
    ov->hasBackdrop = ov->modal;
    ov->backdrop = "#00000066";
    if (const Value* b = field(a, "backdrop")) {
      if (b->isNull()) {
        ov->hasBackdrop = false;
      } else {
        Value c;
        f = arg(ctx, *b, site + ".backdrop", "color", &c);
        if (f.failed) return f;
        ov->hasBackdrop = c.isString();
        if (c.isString()) ov->backdrop = utf8(c);
      }
    }
    bool hasAutoClose = false;
    double autoCloseMs = 0;
    if (const Value* ac = field(a, "autoCloseMs"); ac != nullptr && !ac->isNull()) {
      Value v;
      f = arg(ctx, *ac, site + ".autoCloseMs", "number", &v);
      if (f.failed) return f;
      if (v.isNumber()) {
        hasAutoClose = true;
        autoCloseMs = std::max(0.0, v.asNumber());
      }
    }
    f = flag("dismissOnBackdrop", true, &ov->dismissOnBackdrop);
    if (f.failed) return f;
    if (const Value* pos = field(a, "position")) {
      const std::string p = pos->isString() ? utf8(*pos) : std::string();
      if (p == "top" || p == "bottom" || p == "center") {
        ov->position = p;
      } else if (pos->isObject() && field(*pos, "x") != nullptr && field(*pos, "x")->isNumber() &&
                 field(*pos, "y") != nullptr && field(*pos, "y")->isNumber()) {
        ov->position = "xy";
        ov->px = field(*pos, "x")->asNumber();
        ov->py = field(*pos, "y")->asNumber();
      }
    }
    const Value* tr = field(a, "transition");
    ov->spec = pageSpec(tr == nullptr ? Value() : *tr, ctx.owner, true);
    Value params;
    f = actionParams(ctx, field(a, "params"), site, &params);
    if (f.failed) return f;
    openOverlay(ov, *src, ctx.doc, params, hasAutoClose, autoCloseMs);
    // `await` (P1): until the overlay closed (`overlayClosed`), or was replaced or removed.
    OverlayInst* raw = ov.get();
    *started = {raw, [this, raw]() {
                  return std::none_of(overlays_.begin(), overlays_.end(),
                                      [raw](const std::shared_ptr<OverlayInst>& o) { return o.get() == raw; });
                }};
    return {};
  }

  void openOverlay(const std::shared_ptr<OverlayInst>& ov, const Value& src, DocInst* opener,
                   const Value& params, bool hasAutoClose, double autoCloseMs) {
    for (const auto& existing : overlays_) {
      if (existing->id == ov->id) {
        removeOverlay(existing);
        break;
      }
    }
    DocInst* doc = newDoc(ov->component, "component", "overlay:" + ov->id, nullptr, src, nullptr);
    doc->navParams = params;
    ov->doc = doc;
    ov->opener = opener;
    ov->start = t_;
    doc->overlay = ov.get();
    instantiate(doc, *field(src, "root"), nullptr);
    if (ov->hasBackdrop && backend_ != nullptr) {
      const int rid = nextRenderId_++;
      double w = 0;
      double h = 0;
      deviceSize(&w, &h);
      backend_->createNode(rid, "rect");
      backend_->updateNode(
          rid, ObjectMaker()
                   .set("props", ObjectMaker()
                                     .set("fill", text(ov->backdrop))
                                     .set("opacity", Value::number(ov->spec.durationMs > 0 ? 0 : 1))
                                     .finish())
                   .set("size", ObjectMaker().set("width", Value::number(w)).set("height", Value::number(h)).finish())
                   .set("transform", listOf({Value::number(1), Value::number(0), Value::number(0),
                                             Value::number(1), Value::number(0), Value::number(0)}))
                   .set("visible", Value::boolean(true))
                   .finish());
      ov->backdropId = rid;
    }
    overlays_.push_back(ov);
    if (hasAutoClose) {
      auto item = std::make_shared<Scheduled>();
      item->kind = Scheduled::kCall;
      std::weak_ptr<OverlayInst> weak = ov;
      item->run = [this, weak]() {
        if (auto o = weak.lock()) closeOverlay(o, Value::null());
      };
      ov->autoClose = scheduler_.add(t_ + autoCloseMs, doc, item);
    }
    syncStage();
    presentOverlay(ov, false);
    emit("nav", &doc->path,
         ObjectMaker()
             .set("name", text("openOverlay"))
             .set("value", text(ov->id))
             .set("component", text(ov->component))
             .finish());
  }

  ActionFail closeOverlayAction(const ActionContext& ctx, const Value& a, const std::string& site) {
    bool hasId = false;
    std::string idv;
    if (const Value* idField = field(a, "id")) {
      Value v;
      ActionFail f = arg(ctx, *idField, site + ".id", "string", &v);
      if (f.failed) return f;
      if (v.isString()) {
        hasId = true;
        idv = utf8(v);
      }
    }
    std::shared_ptr<OverlayInst> ov;
    if (hasId && idv == "self") {
      for (DocInst* d = ctx.doc; d != nullptr && !ov; d = d->parentDoc) {
        if (d->overlay != nullptr) {
          for (const auto& o : overlays_) {
            if (o.get() == d->overlay) ov = o;
          }
          if (!ov) return fail("closeOverlay \"self\" outside an overlay", "overlay.notFound");
        }
      }
      if (!ov) return fail("closeOverlay \"self\" outside an overlay", "overlay.notFound");
    } else if (hasId && !idv.empty()) {
      for (const auto& o : overlays_) {
        if (o->id == idv && o->state != "closing") ov = o;
      }
    } else {
      for (const auto& o : overlays_) {
        if (o->state != "closing") ov = o;
      }
    }
    if (!ov || ov->state == "closing") {
      const std::string message = "closeOverlay: no open overlay " + (hasId ? "\"" + idv + "\"" : std::string());
      std::string trimmed = message;
      while (!trimmed.empty() && trimmed.back() == ' ') trimmed.pop_back();
      emit("warning", &ctx.owner,
           ObjectMaker().set("code", text("overlay.notOpen")).set("message", text(trimmed)).finish(),
           ctx.doc, ctx.node, true);
      return {};
    }
    Value result = Value::null();
    if (const Value* r = field(a, "result")) {
      ActionFail f = arg(ctx, *r, site + ".result", nullptr, &result);
      if (f.failed) return f;
    }
    closeOverlay(ov, result);
    return {};
  }

  /** Starts closing an overlay: its transition plays in reverse, then it is removed. */
  void closeOverlay(const std::shared_ptr<OverlayInst>& ov, const Value& result) {
    if (ov->state == "closing" || !ov->doc->alive) return;
    const double d = ov->spec.durationMs;
    // Closing while still opening reverses from where the opening got to.
    const double shown = ov->state == "opening" && d > 0 ? std::min(1.0, std::max(0.0, (t_ - ov->start) / d)) : 1;
    ov->state = "closing";
    ov->start = t_ - (1 - shown) * d;
    ov->result = result;
    if (ov->autoClose) {
      ov->autoClose->cancelled = true;
      ov->autoClose = nullptr;
    }
    emit("nav", &ov->doc->path,
         ObjectMaker()
             .set("name", text("closeOverlay"))
             .set("value", text(ov->id))
             .set("result", result)
             .finish());
    presentOverlay(ov, false);
  }

  /** Places an opening or closing overlay (phase 7); ends the transition in phase 7 only. */
  void presentOverlay(const std::shared_ptr<OverlayInst>& ov, bool canFinish) {
    if (ov->state == "open") return;
    const double d = ov->spec.durationMs;
    const double raw = d > 0 ? std::min(1.0, std::max(0.0, (t_ - ov->start) / d)) : 1;
    if (raw >= 1 && canFinish) {
      if (ov->state == "closing") {
        finishOverlay(ov);
        return;
      }
      ov->state = "open";
      setPresent(ov->doc->root, nullptr);
      setBackdropOpacity(*ov, 1);
      return;
    }
    const double k = ov->state == "opening" ? ov->spec.easing(raw) : ov->spec.easing(1 - raw);
    double w = 0;
    double h = 0;
    navArea(rootNav_, &w, &h);
    double p[4];
    pagePresentation(ov->spec.kind, true, k, w, h, p);
    setPresent(ov->doc->root, p);
    setBackdropOpacity(*ov, ov->spec.kind == "none" ? 1 : k);
  }

  void setBackdropOpacity(const OverlayInst& ov, double opacity) {
    if (ov.backdropId >= 0 && backend_ != nullptr) {
      backend_->updateNode(ov.backdropId,
                           ObjectMaker()
                               .set("props", ObjectMaker().set("opacity", Value::number(opacity)).finish())
                               .finish());
    }
  }

  /** Removes a closed overlay; its opener receives `overlayClosed` in phase 3 of the next step. */
  void finishOverlay(const std::shared_ptr<OverlayInst>& ov) {
    removeOverlay(ov);
    DocInst* opener = ov->opener;
    auto item = std::make_shared<Scheduled>();
    item->kind = Scheduled::kCall;
    item->run = [this, opener, ov]() {
      if (opener != nullptr && opener->alive) {
        docEvent(opener, "overlayClosed",
                 ObjectMaker().set("id", text(ov->id)).set("result", ov->result).finish());
      }
    };
    item->overlay = ov;
    scheduler_.add(t_, nullptr, item);
    // An awaited `openOverlay` (P1) resumes right after `overlayClosed`.
    endAwait(ov.get(), false);
  }

  /** Takes an overlay off the stack and destroys it, without events. */
  void removeOverlay(std::shared_ptr<OverlayInst> ov) {
    overlays_.erase(std::remove(overlays_.begin(), overlays_.end(), ov), overlays_.end());
    if (ov->autoClose) ov->autoClose->cancelled = true;
    syncStage();
    NodeInst* root = ov->doc->root;
    if (root != nullptr && !root->destroyed) destroyNode(root);
    if (ov->backdropId >= 0) {
      if (backend_ != nullptr) backend_->removeNode(ov->backdropId);
      ov->backdropId = -1;
    }
  }

  /** Hardware back (03 § 3.6, P1): `back` on the navigator that navigated most recently. */
  void hardwareBack() {
    if (design_ || rootNav_ == nullptr) return;
    for (const auto& ov : overlays_) {
      if (ov->modal && ov->state != "closing") return;
    }
    std::vector<Navigator*> navs;
    std::function<void(Navigator*)> visit;
    std::function<void(NodeInst*)> walk = [&](NodeInst* n) {
      if (n->nav != nullptr) {
        visit(n->nav);
        return;
      }
      for (NodeInst* c : n->children) walk(c);
    };
    visit = [&](Navigator* nav) {
      navs.push_back(nav);
      if (!nav->stack.empty() && nav->stack.back()->doc->root != nullptr) walk(nav->stack.back()->doc->root);
    };
    visit(rootNav_);
    for (const auto& ov : overlays_) {
      if (ov->state != "closing" && ov->doc->root != nullptr) walk(ov->doc->root);
    }
    std::vector<std::pair<Navigator*, size_t>> ranked;
    for (size_t i = 0; i < navs.size(); i++) ranked.push_back({navs[i], i});
    std::stable_sort(ranked.begin(), ranked.end(), [](const auto& a, const auto& b) {
      return a.first->stamp != b.first->stamp ? a.first->stamp > b.first->stamp : a.second < b.second;
    });
    for (const auto& r : ranked) {
      if (r.first->stack.size() > 1) {
        back(r.first, nullptr, false, r.first->key);
        return;
      }
    }
  }

  /** `snapshot().navigators`: the root navigator, then navigator nodes in tree order. */
  Value navigators() override {
    std::vector<Value> out;
    std::function<void(Navigator*)> visit;
    std::function<void(NodeInst*)> walk = [&](NodeInst* n) {
      if (n->nav != nullptr) {
        visit(n->nav);
        return;
      }
      for (NodeInst* c : n->children) walk(c);
    };
    visit = [&](Navigator* nav) {
      std::vector<Value> stack;
      for (const auto& e : nav->stack) stack.push_back(text(e->doc->path));
      out.push_back(ObjectMaker().set("host", text(nav->key)).set("stack", listOf(stack)).finish());
      for (const auto& e : nav->stack) {
        if (e->doc->root != nullptr) walk(e->doc->root);
      }
    };
    if (rootNav_ != nullptr) {
      visit(rootNav_);
    } else if (doc_ != nullptr) {
      out.push_back(ObjectMaker().set("host", text("root")).set("stack", listOf({text(doc_->path)})).finish());
    }
    for (const auto& ov : overlays_) {
      if (ov->doc->root != nullptr) walk(ov->doc->root);
    }
    return listOf(out);
  }

  Value overlays() override {
    std::vector<Value> out;
    for (const auto& ov : overlays_) {
      out.push_back(ObjectMaker()
                        .set("id", text(ov->id))
                        .set("component", text(ov->component))
                        .set("path", text(ov->doc->path))
                        .finish());
    }
    return listOf(out);
  }

  void resetRoot(const std::string& screenId) override {
    // 08 § 8.3 `navigate` (Play from here): the root navigator shows only `screenId`, at once.
    const Value* src = bundle_->get(screenId);
    if (src == nullptr || bundle_->kindOf(screenId) != DocKindOf::kScreen || !isNodeLike(field(*src, "root"))) {
      error("nav.unknownScreen", "Screen \"" + screenId + "\" not found");
      return;
    }
    if (design_ || rootNav_ == nullptr) {
      rootDocId_ = screenId;
      teardownTree();
      buildRoot();
      reapplyScrubs();
      return;
    }
    // What is open belongs to the screens that go.
    while (!overlays_.empty()) removeOverlay(overlays_.back());
    Navigator* nav = rootNav_;
    std::vector<std::shared_ptr<NavEntry>> old = nav->stack;
    old.insert(old.end(), nav->pending.begin(), nav->pending.end());
    nav->trans = nullptr;
    removeRunningNav(nav);
    nav->pending.clear();
    nav->stack = {buildEntry(nav, screenId, "screen", *src, 0, Value())};
    attachNav(nav);
    for (const auto& e : old) {
      NodeInst* r = e->doc->root;
      if (r != nullptr && !r->destroyed) destroyNode(r);
    }
    const std::string key = "root";
    emit("nav", &key, ObjectMaker().set("name", text("resetRoot")).set("value", text(screenId)).finish());
  }

  // Awaited actions (P1, 03 § 3.3) ---------------------------------------------------------------

  /** Holds the rest of an action list until `started` is over. */
  void holdAwait(const ActionContext& ctx, std::vector<ActionFrame> frames, const Awaited& started) {
    Continuation cont{ctx, std::move(frames)};
    if (started.over && started.over()) {
      queueCompletion(ctx.doc, [this, cont]() { resumeHeld(cont); }, ctx);
      return;
    }
    for (auto& w : awaits_) {
      if (w.key == started.key) {
        w.conts.push_back(cont);
        return;
      }
    }
    awaits_.push_back({started.key, {cont}, started.over, started.host});
  }

  /** Ends the wait for `started`: its continuations resume now (`direct`) or in phase 3. */
  void endAwait(const void* key, bool direct) {
    if (awaits_.empty()) return;
    std::vector<Continuation> conts;
    for (size_t i = 0; i < awaits_.size(); i++) {
      if (awaits_[i].key != key) continue;
      conts = awaits_[i].conts;
      awaits_.erase(awaits_.begin() + static_cast<std::ptrdiff_t>(i));
      break;
    }
    resumeAll(conts, direct);
  }

  void resumeAll(const std::vector<Continuation>& conts, bool direct) {
    for (const Continuation& c : conts) {
      if (direct) resumeHeld(c);
      else queueCompletion(c.ctx.doc, [this, c]() { resumeHeld(c); }, c.ctx);
    }
  }

  /** End of a Play step: waits whose thing ended without a completion event resume next step. */
  void pollAwaits() {
    if (awaits_.empty()) return;
    std::vector<Continuation> over;
    for (size_t i = 0; i < awaits_.size();) {
      if (awaits_[i].over && awaits_[i].over()) {
        over.insert(over.end(), awaits_[i].conts.begin(), awaits_[i].conts.end());
        awaits_.erase(awaits_.begin() + static_cast<std::ptrdiff_t>(i));
      } else {
        i++;
      }
    }
    resumeAll(over, false);
    for (size_t i = 0; i < awaits_.size();) {
      auto& conts = awaits_[i].conts;
      conts.erase(std::remove_if(conts.begin(), conts.end(),
                                 [](const Continuation& c) { return !c.ctx.doc->alive; }),
                  conts.end());
      if (conts.empty()) awaits_.erase(awaits_.begin() + static_cast<std::ptrdiff_t>(i));
      else i++;
    }
  }

  /** Resumes a held continuation; in an inactive screen it waits until the screen shows again. */
  void resumeHeld(const Continuation& cont) {
    DocInst* doc = cont.ctx.doc;
    if (!doc->alive) return;
    for (DocInst* d = doc; d != nullptr; d = d->parentDoc) {
      if (d->nav == nullptr) continue;
      for (const auto& e : d->nav->stack) {
        if (e->doc != d || !e->suspended) continue;
        auto item = std::make_shared<Scheduled>();
        item->kind = Scheduled::kWait;
        item->due = t_;
        item->seq = scheduler_.reserve();
        item->doc = doc;
        item->ctx = cont.ctx;
        item->frames = cont.frames;
        e->suspendedItems.push_back({item, 0});
        return;
      }
    }
    std::vector<ActionFrame> frames = cont.frames;
    runFrames(cont.ctx, frames);
  }

  // ---------------------------------------------------------------------------------------------
  // 3D: assets, model override keys and clips, cameras and views (05 § 5.12, 02 § 2.14)
  // ---------------------------------------------------------------------------------------------

  static bool vec3Of(const Value& v, Vec3* out) {
    if (!v.isList() || v.size() != 3) return false;
    for (uint32_t i = 0; i < 3; i++) {
      if (!v.item(i).isNumber() || !std::isfinite(v.item(i).asNumber())) return false;
    }
    if (out != nullptr) *out = {v.item(0).asNumber(), v.item(1).asNumber(), v.item(2).asNumber()};
    return true;
  }

  static Value vec3Value(const Vec3& v) {
    return listOf({Value::number(v[0]), Value::number(v[1]), Value::number(v[2])});
  }

  static double finite3(const Value& v, double fallback) {
    return v.isNumber() && std::isfinite(v.asNumber()) ? v.asNumber() : fallback;
  }

  static Value matrixValue(const Mat4& m) {
    std::vector<Value> out;
    for (const double x : m) out.push_back(Value::number(x));
    return listOf(out);
  }

  static Value nameOfSource(const Value& source) {
    const Value* name = field(source, "name");
    return name != nullptr && name->isString() ? *name : Value::null();
  }

  // Assets (05 § 5.12) --------------------------------------------------------------------------

  static const char* assetKindName(AssetKind kind) {
    switch (kind) {
      case AssetKind::kImage:
        return "image";
      case AssetKind::kFont:
        return "font";
      case AssetKind::kModel:
        return "model";
      case AssetKind::kEnvironment:
        return "environment";
      case AssetKind::kData:
        return "data";
    }
    return "image";
  }

  void loadAssets() {
    if (backend_ == nullptr || bundle_ == nullptr) return;
    // Data assets are read by the data model (P1 sequences); the rest by the backend. The last
    // entry of a package is the built-in font, which is part of the engine, not of the project.
    const Package& p = bundle_->package();
    for (uint32_t i = 0; i < p.assetCount(); i++) {
      const PackageAsset& a = p.asset(i);
      const std::string id = utf8(p.text(a.id));
      if (a.kind == AssetKind::kData || (a.kind == AssetKind::kFont && id == kBuiltInFontId)) continue;
      requestAsset(id, assetKindName(a.kind));
    }
  }

  /** Only the result of the latest request of each asset (and of this `load`) is applied. */
  void requestAsset(const std::string& id, const std::string& kind) {
    const int generation = generation_;
    const int ticket = ++assetTickets_[id];
    backend_->loadAsset(id, kind, [this, generation, ticket, id, kind](const AssetInfo& info) {
      const auto it = assetTickets_.find(id);
      if (generation == generation_ && it != assetTickets_.end() && it->second == ticket) {
        assetLoaded(id, kind, info);
      }
    });
  }

  void assetLoaded(const std::string& id, const std::string& kind, const AssetInfo& info) {
    assetInfo_[id] = info;
    ObjectMaker detail;
    detail.set("code", text(info.ok ? "asset.loaded" : "asset.failed"))
        .set("id", text(id))
        .set("assetKind", text(kind));
    if (info.hasError) detail.set("error", text(info.error));
    emit("asset", nullptr, detail.finish());
    if (kind == "font") {
      // Measurements may change once a font is there (05 § 5.4.4): see `runLayout`.
      fontsDirty_ = true;
      return;
    }
    if (kind == "model" || kind == "environment") {
      asset3dLoaded(id);
      return;
    }
    // Images with a hug size take the natural size of their asset.
    for (const auto& node : nodes_) {
      NodeInst* n = node.get();
      if (n->destroyed || n->type != "image") continue;
      const Value& source = propValue(n, "source");
      if (!source.isString() || utf8(source) != id) continue;
      const Value& w = propValue(n, "width");
      const Value& h = propValue(n, "height");
      if ((w.isString() && utf8(w) == "hug") || (h.isString() && utf8(h) == "hug")) queueLayout(n);
    }
  }

  /** Natural pixel size of an image node's asset once loaded, else 0 × 0. */
  void imageSize(NodeInst* n, double* w, double* h) {
    *w = 0;
    *h = 0;
    const Value& source = propValue(n, "source");
    if (!source.isString()) return;
    const auto it = assetInfo_.find(utf8(source));
    if (it == assetInfo_.end() || !it->second.ok) return;
    *w = it->second.width;
    *h = it->second.height;
  }

  /** A model or environment asset finished loading. */
  void asset3dLoaded(const std::string& id) {
    for (size_t k = 0; k < nodes_.size(); k++) {
      NodeInst* n = nodes_[k].get();
      if (n->destroyed) continue;
      const Value& asset = propValue(n, "asset");
      if (n->model && asset.isString() && utf8(asset) == id) {
        refreshModel(n);
      } else if (n->type == "scene") {
        const Value& env = propValue(n, "envMap");
        if (env.isString() && utf8(env) == id) markRedrawOf(n->doc);
      }
    }
  }

  // Model override keys (02 § 2.14.2) ------------------------------------------------------------

  /** `material.<name>.<param>` / `part.<name>.<prop>` → family, name, param. */
  static bool splitKeyed(const std::string& prop, std::string* family, std::string* name,
                         std::string* param) {
    const size_t first = prop.find('.');
    const size_t last = prop.rfind('.');
    if (first == std::string::npos || last <= first + 1) return false;
    *family = prop.substr(0, first);
    *name = prop.substr(first + 1, last - first - 1);
    *param = prop.substr(last + 1);
    return true;
  }

  static const Value* namedIn(const Value& info, const char* list, const std::string& name) {
    const Value* items = field(info, list);
    if (items == nullptr || !items->isList()) return nullptr;
    for (uint32_t i = 0; i < items->size(); i++) {
      const Value* n = field(items->item(i), "name");
      if (n != nullptr && n->isString() && utf8(*n) == name) return &items->item(i);
    }
    return nullptr;
  }

  /** The L0 of an override key with a loaded model: the glTF's own value. */
  static Value keyedModelDefault(const Value& info, const std::string& prop) {
    std::string family;
    std::string name;
    std::string param;
    if (!splitKeyed(prop, &family, &name, &param)) return Value::null();
    if (family == "material") {
      const Value* m = namedIn(info, "materials", name);
      if (m == nullptr) return Value::null();
      static const std::set<std::string> params = {"baseColor",         "metallic", "roughness",
                                                   "emissive",          "opacity",  "alphaMode",
                                                   "emissiveIntensity"};
      if (params.count(param) == 0) return Value::null();
      const Value* v = field(*m, param);
      return v == nullptr ? Value::null() : *v;
    }
    if (family == "part") {
      if (namedIn(info, "nodes", name) == nullptr) return Value::null();
      if (param == "visible") return Value::boolean(true);
      if (param == "position" || param == "rotation") return vec3Value({0, 0, 0});
      if (param == "scale") return vec3Value({1, 1, 1});
      return Value::null();
    }
    return Value::null();
  }

  /** True if the loaded model has the material or glTF node an override key names. */
  static bool keyedNameKnown(const Value& info, const std::string& prop) {
    std::string family;
    std::string name;
    std::string param;
    if (!splitKeyed(prop, &family, &name, &param)) return false;
    if (family == "material") return namedIn(info, "materials", name) != nullptr;
    if (family == "part") return namedIn(info, "nodes", name) != nullptr;
    return false;
  }

  /** What a model node's asset contains, once loaded; else null. */
  const Value* modelInfoOf(NodeInst* n) {
    const Value& asset = propValue(n, "asset");
    if (!asset.isString()) return nullptr;
    const auto it = assetInfo_.find(utf8(asset));
    if (it == assetInfo_.end() || !it->second.ok || it->second.model.isNone()) return nullptr;
    return &it->second.model;
  }

  /** Clip durations of a model node (none until its model has loaded, or for unknown clips). */
  DurationOf durationOf(NodeInst* n) {
    const Value* info = modelInfoOf(n);
    const Value copy = info == nullptr ? Value() : *info;
    return [copy](const std::string& name, double* out) {
      if (copy.isNone()) return false;
      const Value* c = namedIn(copy, "clips", name);
      const Value* d = c == nullptr ? nullptr : field(*c, "durationMs");
      if (d == nullptr || !d->isNumber()) return false;
      *out = d->asNumber();
      return true;
    };
  }

  /** The index of a prop; a model gets a slot for a new override key (02 § 2.14.2). */
  int propIndex(NodeInst* n, const std::string& prop) {
    const int i = n->info->indexOf(prop);
    if (i >= 0 || !n->model || keyedPropDef(n->type, prop) == nullptr) return i;
    extendModelTable(n, {prop});
    return n->info->indexOf(prop);
  }

  /** Override keys a model node uses: authored, in state overrides and in animation tracks. */
  std::vector<std::string> modelKeys(NodeInst* n) {
    std::vector<std::string> keys;
    const auto add = [&](const Value* prop) {
      if (prop == nullptr || !prop->isString()) return;
      const std::string p = utf8(*prop);
      if (n->info->indexOf(p) >= 0 || keyedPropDef(n->type, p) == nullptr) return;
      if (std::find(keys.begin(), keys.end(), p) == keys.end()) keys.push_back(p);
    };
    if (const Value* props = field(n->source, "props"); props != nullptr && props->isObject()) {
      for (uint32_t i = 0; i < props->size(); i++) {
        const Value key = props->entry(i).key;
        add(&key);
      }
    }
    const Value& doc = n->doc->source;
    if (const Value* groups = field(doc, "stateGroups"); groups != nullptr && groups->isList()) {
      for (uint32_t g = 0; g < groups->size(); g++) {
        const Value* states = field(groups->item(g), "states");
        if (states == nullptr || !states->isList()) continue;
        for (uint32_t s = 0; s < states->size(); s++) {
          const Value* ovs = field(states->item(s), "overrides");
          if (ovs == nullptr || !ovs->isList()) continue;
          for (uint32_t o = 0; o < ovs->size(); o++) {
            const Value& ov = ovs->item(o);
            const Value* target = field(ov, "target");
            if (ov.isObject() && target != nullptr && target->isString() && utf8(*target) == n->id) {
              add(field(ov, "prop"));
            }
          }
        }
      }
    }
    for (const auto& a : animationsOf(doc)) {
      for (const TrackDef& tr : a->tracks) {
        if (tr.target != n->id) continue;
        const Value p = text(tr.prop);
        add(&p);
      }
    }
    return keys;
  }

  /** Gives a model's new override keys their slots (before its props resolve). */
  void ensureModelKeys(NodeInst* n) {
    // The keys come from the node, its document's states and animations, and the prop table: the
    // same ones give the same keys.
    ModelState& m = *n->model;
    if (m.keysInfo == n->info && m.keysSource.identical(n->source) &&
        m.keysDoc.identical(n->doc->source)) {
      return;
    }
    const std::vector<std::string> keys = modelKeys(n);
    if (!keys.empty()) extendModelTable(n, keys);
    m.keysSource = n->source;
    m.keysDoc = n->doc->source;
    m.keysInfo = n->info;
  }

  std::vector<std::string> keyedNames(const NodeInst* n) {
    std::vector<std::string> out;
    for (const PropDef& d : n->info->defs) {
      if (d.source == PropSource::kKeyed) out.push_back(d.name);
    }
    return out;
  }

  /** Appends override keys to a model's prop table, with the loaded model's values as L0. */
  void extendModelTable(NodeInst* n, const std::vector<std::string>& keys) {
    std::vector<std::string> all = keyedNames(n);
    for (const std::string& k : keys) {
      if (std::find(all.begin(), all.end(), k) == all.end()) all.push_back(k);
    }
    setModelTable(n, all);
    if (const Value* info = modelInfoOf(n)) checkModelNames(n, *info);
  }

  /** Rebuilds a model's prop table for these override keys (indices of kept keys stay). */
  void setModelTable(NodeInst* n, const std::vector<std::string>& keys) {
    const Value* info = modelInfoOf(n);
    const Value infoCopy = info == nullptr ? Value() : *info;
    std::shared_ptr<TypeInfo> table =
        keyedTypeInfo(typeInfo(n->type), keys, [&infoCopy](const PropDef& def) {
          return infoCopy.isNone() ? def.def : keyedModelDefault(infoCopy, def.name);
        });
    n->ownInfo = table;
    n->info = table ? table.get() : &typeInfo(n->type);
    const size_t size = n->info->defs.size();
    const auto grow = [&](std::vector<Resolved>& a) {
      for (size_t i = a.size(); i < size; i++) a.push_back({n->info->defs[i].def, Layer::kDefault});
    };
    grow(n->values);
    grow(n->authored);
    if (n->hasBase) grow(n->base);
    if (!n->prevValues.empty()) grow(n->prevValues);
    dropProps(n);
  }

  /**
   * A model's asset loaded or changed (02 § 2.14.2, 05 § 5.12): override keys take the glTF's
   * own values as L0, names the model lacks are reported, clips get their durations (unknown
   * clips are dropped), and the view draws again.
   */
  void refreshModel(NodeInst* n) {
    ModelState* m = n->model.get();
    if (m == nullptr || n->destroyed) return;
    const std::vector<std::string> keys = keyedNames(n);
    if (!keys.empty()) {
      setModelTable(n, keys);
      reresolve(n);
    }
    if (const Value* info = modelInfoOf(n)) {
      checkModelNames(n, *info);
      for (const std::string& clip : m->clips.settle(durationOf(n))) {
        warnOnce(n->path, "model.unknownClip", "The model has no clip \"" + clip + "\"; it is not played");
      }
    }
    // Override keys are synced again: keys the model lacks are not sent (02 § 2.14.2).
    for (auto it = n->sentProps.begin(); it != n->sentProps.end();) {
      if (it->first.compare(0, 9, "material.") == 0 || it->first.compare(0, 5, "part.") == 0) {
        it = n->sentProps.erase(it);
      } else {
        ++it;
      }
    }
    queueRender(n, true, false);
    if (m->clips.size() > 0 || m->hasSentClips) clipsChanged(n);
    markRedrawOf(n->doc);
  }

  /** Reports override keys whose material or glTF node the model lacks, once. */
  void checkModelNames(NodeInst* n, const Value& info) {
    for (const PropDef& def : n->info->defs) {
      if (def.source != PropSource::kKeyed || keyedNameKnown(info, def.name)) continue;
      std::string family;
      std::string name;
      std::string param;
      splitKeyed(def.name, &family, &name, &param);
      const bool material = family == "material";
      warnOnce(n->path, material ? "model.unknownMaterial" : "model.unknownPart",
               "The model has no " + std::string(material ? "material" : "node") + " \"" + name +
                   "\"; " + def.name + " is ignored",
               &def.name);
    }
  }

  // Clips (03 § 3.3, 05 § 5.12) -------------------------------------------------------------------

  void clipsChanged(NodeInst* n) {
    if (!n->model) return;
    if (std::find(clipModels_.begin(), clipModels_.end(), n) == clipModels_.end()) clipModels_.push_back(n);
    n->model->clipsDirty = true;
    queueRender(n, false, false);
  }

  /** Phase 7: advances the clips of every model (paused in inactive screens, 05 § 5.1). */
  void advanceClips() {
    const std::vector<NodeInst*> list = clipModels_;
    for (NodeInst* n : list) {
      if (n->destroyed || !n->model) {
        clipModels_.erase(std::remove(clipModels_.begin(), clipModels_.end(), n), clipModels_.end());
        continue;
      }
      ModelState& m = *n->model;
      if (inactive(n->doc)) m.clips.hold(t_);
      else m.clips.advance(t_, durationOf(n));
      m.clipsDirty = true;
      queueRender(n, false, false);
      // A model without clips sends its rest pose once more, then leaves the list.
      if (m.clips.size() == 0) {
        clipModels_.erase(std::remove(clipModels_.begin(), clipModels_.end(), n), clipModels_.end());
      }
    }
  }

  Value clips() override {
    std::vector<NodeInst*> models = clipModels_;
    std::stable_sort(models.begin(), models.end(),
                     [](const NodeInst* a, const NodeInst* b) { return a->path < b->path; });
    ObjectMaker out;
    bool any = false;
    for (NodeInst* n : models) {
      if (n->destroyed || !n->model || n->model->clips.size() == 0) continue;
      const DurationOf dur = durationOf(n);
      std::vector<Value> list;
      for (const auto& c : n->model->clips.clips) {
        double d = 0;
        const bool known = dur(c->name, &d);
        list.push_back(ObjectMaker()
                           .set("clip", text(c->name))
                           .set("timeMs", known ? Value::number(clipPosition(*c, d).pos) : Value::null())
                           .set("weight", Value::number(c->weight))
                           .set("finished", Value::boolean(c->finished))
                           .finish());
      }
      out.set(n->path, listOf(list));
      any = true;
    }
    return any ? out.finish() : Value::null();
  }

  /** `playClip` / `stopClip` (03 § 3.3). */
  ActionFail clipAction(const ActionContext& ctx, const Value& a, const std::string& site,
                        Awaited* started) {
    NodeInst* n = nullptr;
    ActionFail f = nodeAt(ctx, field(a, "target"), &n);
    if (f.failed) return f;
    const std::string action = stringField(a, "action");
    ModelState* m = n->model.get();
    if (m == nullptr) return fail(action + " needs a model node target", "action.target");
    const auto num = [&](const char* key, double fallback, double* out) {
      const Value* raw = field(a, key);
      if (raw == nullptr) {
        *out = fallback;
        return ActionFail();
      }
      Value v;
      ActionFail r = arg(ctx, *raw, site + "." + key, "number", &v);
      if (r.failed) return r;
      if (!v.isNumber() || !std::isfinite(v.asNumber()) || v.asNumber() < 0) {
        return fail("\"" + std::string(key) + "\" must be a number \xE2\x89\xA5 0", "action.invalid");
      }
      *out = v.asNumber();
      return ActionFail();
    };
    double fadeMs = 0;
    f = num("fadeMs", 0, &fadeMs);
    if (f.failed) return f;
    const DurationOf dur = durationOf(n);
    if (action == "stopClip") {
      bool hasClip = false;
      std::string clip;
      if (const Value* raw = field(a, "clip")) {
        Value v;
        f = arg(ctx, *raw, site + ".clip", "string", &v);
        if (f.failed) return f;
        if (!v.isString() || v.asText().empty()) return fail("\"clip\" must be a clip name", "action.invalid");
        hasClip = true;
        clip = utf8(v);
      }
      if (m->clips.stop(hasClip ? &clip : nullptr, fadeMs, t_, dur)) clipsChanged(n);
      return {};
    }
    const Value* rawClip = field(a, "clip");
    Value clipValue;
    f = arg(ctx, rawClip == nullptr ? Value() : *rawClip, site + ".clip", "string", &clipValue);
    if (f.failed) return f;
    if (!clipValue.isString() || clipValue.asText().empty()) {
      return fail("playClip needs a clip name", "action.invalid");
    }
    const std::string clip = utf8(clipValue);
    if (const Value* info = modelInfoOf(n); info != nullptr && namedIn(*info, "clips", clip) == nullptr) {
      return fail("The model has no clip \"" + clip + "\"", "model.unknownClip");
    }
    ClipOptions options;
    const Value* loop = field(a, "loop");
    const std::string loopName = loop == nullptr ? "none" : loop->isString() ? utf8(*loop) : "?";
    if (loopName != "none" && loopName != "loop" && loopName != "pingpong") {
      return fail("Invalid \"loop\" " + toJson(*loop), "action.invalid");
    }
    const Value* dir = field(a, "direction");
    const std::string dirName = dir == nullptr ? "forward" : dir->isString() ? utf8(*dir) : "?";
    if (dirName != "forward" && dirName != "reverse") {
      return fail("Invalid \"direction\" " + toJson(*dir), "action.invalid");
    }
    const Value* clamp = field(a, "clampWhenFinished");
    if (clamp != nullptr && !clamp->isBoolean()) {
      return fail("\"clampWhenFinished\" must be a boolean", "action.invalid");
    }
    options.loop = loopName;
    f = num("speed", 1, &options.speed);
    if (f.failed) return f;
    options.reverse = dirName == "reverse";
    options.fadeMs = fadeMs;
    options.clampWhenFinished = clamp == nullptr || clamp->asBoolean();
    m->clips.play(clip, options, t_, dur);
    clipsChanged(n);
    // `await` (P1): until the clip is over: at its end (`loop: none`), stopped (after its
    // fade-out), crossfaded out, dropped by an asset reload, or its model destroyed.
    std::shared_ptr<ClipInst> c;
    for (const auto& x : m->clips.clips) {
      if (x->name == clip) c = x;
    }
    if (!c) return {};
    std::weak_ptr<ClipInst> weak = c;
    *started = {c.get(), [n, weak]() {
                  const auto p = weak.lock();
                  if (n->destroyed || !p || p->finished) return true;
                  const auto& list = n->model->clips.clips;
                  return std::find(list.begin(), list.end(), p) == list.end();
                }, n};
    return {};
  }

  // Views (05 § 5.12) --------------------------------------------------------------------------------

  /** Marks a 3D view for drawing in this step's phase 9: a viewport node, or the root view (null). */
  void markRedraw(NodeInst* n) {
    if (n == nullptr) {
      if (rootView_.id >= 0) redraw_[rootView_.id] = rootView_.doc->path;
      return;
    }
    if (!n->destroyed && n->renderType == "viewport3d") redraw_[n->renderId] = n->path;
  }

  /** Marks the view showing a scene instance. */
  void markRedrawOf(DocInst* doc) {
    if (doc->kind != "scene") return;
    if (doc->host != nullptr) markRedraw(doc->host);
    else if (rootView_.id >= 0 && rootView_.doc == doc) markRedraw(nullptr);
  }

  /** The viewport of a scene instance must recompute its options (camera choice). */
  void touchViewport(DocInst* doc) {
    if (doc->kind != "scene") return;
    NodeInst* host = doc->host;
    if (host != nullptr && host->renderType == "viewport3d") queueRender(host, true, false);
    else if (rootView_.id >= 0 && rootView_.doc == doc) rootView_.dirty = true;
  }

  /**
   * The camera a scene instance is viewed through (02 § 2.6.13): the camera node named `name`,
   * else (`""`, or no such camera, with a warning) the first camera in tree order.
   */
  NodeInst* cameraOf(DocInst* doc, const std::string& name, const std::string& owner) {
    if (!name.empty()) {
      const auto it = doc->byName.find(name);
      if (it != doc->byName.end() && !it->second->destroyed && it->second->type == "camera") {
        return it->second;
      }
      warnOnce(owner, "viewport.unknownCamera",
               "No camera \"" + name + "\" in " + doc->docId + "; the first camera is used");
    }
    std::function<NodeInst*(NodeInst*)> find = [&](NodeInst* n) -> NodeInst* {
      if (n->type == "camera" && !n->destroyed) return n;
      for (NodeInst* c : n->children) {
        if (NodeInst* hit = find(c)) return hit;
      }
      return nullptr;
    };
    return doc->root == nullptr ? nullptr : find(doc->root);
  }

  /** A `viewport3d` `bloom` value (P1) with the defaults filled in, or none. */
  static Value bloomOf(const Value& value) {
    if (!value.isObject()) return Value();
    const Value d = objectDefaults("bloom");
    const auto num = [&](const char* k, double fallback) {
      const Value* dv = d.isObject() ? field(d, k) : nullptr;
      const Value* v = field(value, k);
      return math::max(0, finite3(v == nullptr ? Value() : *v,
                                  finite3(dv == nullptr ? Value() : *dv, fallback)));
    };
    return ObjectMaker()
        .set("strength", Value::number(num("strength", 1)))
        .set("radius", Value::number(math::min(1, num("radius", 0.5))))
        .set("threshold", Value::number(num("threshold", 1)))
        .finish();
  }

  /** The options of a live `viewport3d` node from its props (02 § 2.6.13). */
  Value viewportOptions(NodeInst* n) {
    DocInst* scene = n->children.empty() ? nullptr : n->children[0]->doc;
    const Value& name = propValue(n, "camera");
    NodeInst* camera = scene == nullptr ? nullptr : cameraOf(scene, name.isString() ? utf8(name) : "", n->path);
    const Value& tone = propValue(n, "toneMapping");
    const std::string toneName = tone.isString() ? utf8(tone) : std::string();
    static const std::set<std::string> tones = {"none", "aces", "agx", "neutral"};
    ObjectMaker options;
    options.set("camera", camera == nullptr ? Value::null() : Value::number(camera->renderId))
        .set("transparent", Value::boolean(propValue(n, "transparent").isBoolean() &&
                                           propValue(n, "transparent").asBoolean()))
        .set("renderScale",
             Value::number(math::min(2, math::max(0.25, finite3(propValue(n, "renderScale"), 1)))))
        .set("antialias", Value::boolean(!(propValue(n, "antialias").isBoolean() &&
                                           !propValue(n, "antialias").asBoolean())))
        .set("toneMapping", text(tones.count(toneName) > 0 ? toneName : "aces"))
        .set("exposure", Value::number(finite3(propValue(n, "exposure"), 1)))
        .set("renderMode", text(propValue(n, "renderMode").isString() &&
                                        utf8(propValue(n, "renderMode")) == "continuous"
                                    ? "continuous"
                                    : "onDemand"));
    // 02 § 2.6.13 `bloom` (P1): sent only when on.
    const Value bloom = bloomOf(propValue(n, "bloom"));
    if (!bloom.isNone()) options.set("bloom", bloom);
    return options.finish();
  }

  /** Phase 9: options of the root scene view (design mode), when they changed. */
  void flushRootView() {
    if (rootView_.id < 0 || !rootView_.dirty || backend_ == nullptr) return;
    rootView_.dirty = false;
    NodeInst* camera = cameraOf(rootView_.doc, "", rootView_.doc->path);
    const Value* tone = editorLook_.isObject() ? field(editorLook_, "toneMapping") : nullptr;
    const Value* exposure = editorLook_.isObject() ? field(editorLook_, "exposure") : nullptr;
    const Value* bloom = editorLook_.isObject() ? field(editorLook_, "bloom") : nullptr;
    ObjectMaker options;
    options.set("transparent", Value::boolean(false))
        .set("renderScale", Value::number(1))
        .set("antialias", Value::boolean(true))
        .set("toneMapping", tone != nullptr ? *tone : text("aces"))
        .set("exposure", exposure != nullptr ? *exposure : Value::number(1))
        .set("renderMode", text("onDemand"))
        .set("camera", camera == nullptr ? Value::null() : Value::number(camera->renderId))
        .set("editor", ObjectMaker()
                           .set("camera", editorCameraValue())
                           .set("grid", Value::boolean(editorGrid_))
                           .set("axes", Value::boolean(editorAxes_))
                           .finish());
    if (bloom != nullptr && bloom->isObject()) options.set("bloom", *bloom);
    const Value view = options.finish();
    if (!rootView_.sent.isNone() && jsonEqual(rootView_.sent, view)) return;
    rootView_.sent = view;
    backend_->updateNode(rootView_.id, ObjectMaker().set("viewport", view).finish());
    markRedraw(nullptr);
  }

  /** A 3D node's local transform from its displayed props, or false (the scene root). */
  bool transform3dOf(NodeInst* n, Transform3D* out) {
    const Value& p = propValue(n, "position");
    const Value& r = propValue(n, "rotation");
    const Value& s = propValue(n, "scale");
    if (p.isNone() && r.isNone() && s.isNone()) return false;
    Transform3D t;
    if (!vec3Of(p, &t.position)) t.position = {0, 0, 0};
    if (!vec3Of(r, &t.rotation)) t.rotation = {0, 0, 0};
    if (!vec3Of(s, &t.scale)) t.scale = {1, 1, 1};
    *out = t;
    return true;
  }

  /** World matrix of a 3D node: a camera with a `target` looks at it (its rotation is ignored). */
  Mat4 world3d(NodeInst* n) {
    if (!n->is3d) return kIdentity4;
    const Mat4 parent = n->parent != nullptr && n->parent->is3d ? world3d(n->parent) : kIdentity4;
    Transform3D t;
    if (!transform3dOf(n, &t)) return parent;
    Vec3 target;
    if (n->type == "camera" && vec3Of(propValue(n, "target"), &target)) return lookAtWorld(parent, t, target);
    return multiply4(parent, composeTransform(t));
  }

  /** The editor camera of the root scene view (07 § 7.14). */
  struct EditorCamera {
    Vec3 position{0, 2, 8};
    Vec3 target{0, 0, 0};
    double fov = 45;
    bool hasNear = false;
    double near = 0.1;
    bool hasFar = false;
    double far = 1000;
    bool hasOrtho = false;
    double orthoHeight = 10;
  };

  struct ViewTarget {
    int id = -1;
    DocInst* doc = nullptr;
    double rect[4] = {0, 0, 0, 0};
    /** Root px to NDC: the root view's device size, or a viewport's inverse world transform. */
    bool root = false;
    bool hasInverse = false;
    Matrix2D inverse = kIdentity;
    double width = 0, height = 0;
    NodeInst* camera = nullptr;
    /** The root view's editor camera, if set. */
    const EditorCamera* editor = nullptr;
  };

  bool toNdc(const ViewTarget& t, double px, double py, double* nx, double* ny) {
    if (t.root) {
      if (!(t.width > 0 && t.height > 0)) return false;
      *nx = (px / t.width) * 2 - 1;
      *ny = 1 - (py / t.height) * 2;
      return true;
    }
    if (!t.hasInverse || !(t.width > 0) || !(t.height > 0)) return false;
    const Matrix2D& inv = t.inverse;
    const double lx = inv[0] * px + inv[2] * py + inv[4];
    const double ly = inv[1] * px + inv[3] * py + inv[5];
    *nx = (lx / t.width) * 2 - 1;
    *ny = 1 - (ly / t.height) * 2;
    return true;
  }

  /** The 3D view of the root scene (empty path, or its instance path) or of a viewport3d node. */
  bool viewTarget(const std::string& path, ViewTarget* out) {
    if (rootView_.id >= 0 && (path.empty() || path == rootView_.doc->path)) {
      double w = 0;
      double h = 0;
      deviceSize(&w, &h);
      out->id = rootView_.id;
      out->doc = rootView_.doc;
      out->rect[2] = w;
      out->rect[3] = h;
      out->root = true;
      out->width = w;
      out->height = h;
      out->camera = cameraOf(rootView_.doc, "", rootView_.doc->path);
      out->editor = hasEditorCamera_ ? &editorCamera_ : nullptr;
      return true;
    }
    if (path.empty()) return false;
    const auto it = byPath_.find(path);
    if (it == byPath_.end()) return false;
    NodeInst* n = it->second;
    if (n->renderType != "viewport3d" || n->children.empty()) return false;
    DocInst* scene = n->children[0]->doc;
    const Value quad = getWorldBox(path);
    if (!quad.isList() || !n->hasBox) return false;
    double x0 = quad.item(0).item(0).asNumber();
    double y0 = quad.item(0).item(1).asNumber();
    double x1 = x0;
    double y1 = y0;
    for (uint32_t i = 1; i < quad.size(); i++) {
      x0 = std::min(x0, quad.item(i).item(0).asNumber());
      y0 = std::min(y0, quad.item(i).item(1).asNumber());
      x1 = std::max(x1, quad.item(i).item(0).asNumber());
      y1 = std::max(y1, quad.item(i).item(1).asNumber());
    }
    Matrix2D m = n->hasMatrix ? matrixOf(n) : kIdentity;
    for (NodeInst* p = n->parent; p != nullptr; p = p->parent) {
      if (p->hasMatrix) m = multiply(matrixOf(p), m);
    }
    out->id = n->renderId;
    out->doc = scene;
    out->rect[0] = x0;
    out->rect[1] = y0;
    out->rect[2] = x1 - x0;
    out->rect[3] = y1 - y0;
    out->hasInverse = invert(m, &out->inverse);
    out->width = n->box[2];
    out->height = n->box[3];
    const Value& name = propValue(n, "camera");
    out->camera = cameraOf(scene, name.isString() ? utf8(name) : "", n->path);
    return true;
  }

  /** View and projection of a 3D view: its camera node, else the default camera. */
  bool viewMatrices(const ViewTarget& t, Mat4* view, Mat4* projection) {
    NodeInst* n = nullptr;
    if (t.id != rootView_.id) {
      const auto it = byRenderId_.find(t.id);
      if (it != byRenderId_.end()) n = it->second;
    }
    const double w = n != nullptr && n->hasBox ? n->box[2] : t.rect[2];
    const double h = n != nullptr && n->hasBox ? n->box[3] : t.rect[3];
    const double aspect = w > 0 && h > 0 ? w / h : 1;
    Mat4 world;
    // The editor camera, else the view's camera node, else the default camera.
    NodeInst* cam = t.editor == nullptr ? t.camera : nullptr;
    if (cam == nullptr) {
      const EditorCamera e = t.editor != nullptr ? *t.editor : EditorCamera();
      world = editorCameraWorld(e.position, e.target);
      const double near = e.hasNear ? e.near : 0.1;
      const double far = e.hasFar ? e.far : 1000;
      *projection = e.hasOrtho ? orthographic(e.orthoHeight, aspect, near, far)
                               : perspective(e.fov, aspect, near, far);
    } else {
      world = world3d(cam);
      const double near = finite3(propValue(cam, "near"), 0.1);
      const double far = finite3(propValue(cam, "far"), 1000);
      const Value& projectionName = propValue(cam, "projection");
      *projection = projectionName.isString() && utf8(projectionName) == "orthographic"
                        ? orthographic(finite3(propValue(cam, "orthoHeight"), 10), aspect, near, far)
                        : perspective(finite3(propValue(cam, "fov"), 45), aspect, near, far);
    }
    return invert4(world, view);
  }

  Value getView3d(const std::string& viewportPath) override {
    ensureLayout();
    ViewTarget target;
    if (!viewTarget(viewportPath, &target)) return Value::null();
    Mat4 view;
    Mat4 projection;
    if (!viewMatrices(target, &view, &projection)) return Value::null();
    return ObjectMaker()
        .set("view", matrixValue(view))
        .set("projection", matrixValue(projection))
        .set("viewport", ObjectMaker()
                             .set("x", Value::number(target.rect[0]))
                             .set("y", Value::number(target.rect[1]))
                             .set("width", Value::number(target.rect[2]))
                             .set("height", Value::number(target.rect[3]))
                             .finish())
        .finish();
  }

  /** The 3D view at a root point: the root scene view, else the top-most viewport3d. */
  bool viewAt(double x, double y, ViewTarget* out) {
    if (rootView_.id >= 0) return viewTarget("", out);
    const Value paths = pick(x, y);
    for (uint32_t i = 0; i < paths.size(); i++) {
      const auto it = byPath_.find(utf8(paths.item(i)));
      if (it != byPath_.end() && it->second->renderType == "viewport3d") return viewTarget(it->first, out);
    }
    return false;
  }

  Value pick3d(double x, double y) override {
    ensureLayout();
    std::vector<std::string> out;
    ViewTarget target;
    double nx = 0;
    double ny = 0;
    Mat4 view;
    Mat4 projection;
    Ray3D ray;
    std::vector<Hit3D> hits;
    if (backend_ != nullptr && viewAt(x, y, &target) && toNdc(target, x, y, &nx, &ny) &&
        viewMatrices(target, &view, &projection) && rayFromNdc(view, projection, nx, ny, &ray) &&
        backend_->raycast3d(target.id, ray, &hits)) {
      for (const Hit3D& hit : hits) {
        const auto it = byRenderId_.find(hit.node);
        if (it == byRenderId_.end() || it->second->destroyed) continue;
        const std::string& path = it->second->path;
        std::vector<std::string> add;
        if (hit.hasPart) add.push_back(path + "#" + hit.part);
        add.push_back(path);
        for (const std::string& p : add) {
          if (std::find(out.begin(), out.end(), p) == out.end()) out.push_back(p);
        }
      }
    }
    std::vector<Value> list;
    for (const std::string& p : out) list.push_back(text(p));
    return listOf(list);
  }

  Value getBounds3d(const std::string& nodePath) override {
    const size_t hash = nodePath.find('#');
    const std::string path = hash == std::string::npos ? nodePath : nodePath.substr(0, hash);
    const bool hasPart = hash != std::string::npos;
    const std::string part = hasPart ? nodePath.substr(hash + 1) : std::string();
    const auto it = byPath_.find(path);
    if (it == byPath_.end()) return Value::null();
    NodeInst* n = it->second;
    if (!n->is3d || (hasPart && !n->model) || backend_ == nullptr) return Value::null();
    Bounds3D b;
    if (!backend_->bounds3d(n->renderId, hasPart ? &part : nullptr, &b)) return Value::null();
    return ObjectMaker().set("min", vec3Value(b.min)).set("max", vec3Value(b.max)).finish();
  }

  Value getModelInfo(const std::string& path) override {
    const auto it = byPath_.find(path);
    if (it == byPath_.end() || !it->second->model) return Value::null();
    const Value* info = modelInfoOf(it->second);
    return info == nullptr ? Value::null() : *info;
  }

  // 3D picking and the orbit camera (05 § 5.7.1, 02 § 2.14.3, P1) ---------------------------------

  /** A `model` raises pointer events: `pickable`, a press trigger, or one on a 3D ancestor. */
  bool isPickable(NodeInst* n) {
    if (n->type != "model" || !n->is3d || n->destroyed) return false;
    if (!behavior(n, "pickable").isNone() || impliesPressable(n->source)) return true;
    for (NodeInst* x = n->parent; x != nullptr && x->is3d; x = x->parent) {
      if (impliesPressable(x->source)) return true;
    }
    return false;
  }

  /** True if the scene of a `viewport3d` node has a pickable model. */
  bool pickables(NodeInst* vp) {
    std::function<bool(NodeInst*)> visit = [&](NodeInst* n) {
      if (isPickable(n)) return true;
      for (NodeInst* c : n->children) {
        if (visit(c)) return true;
      }
      return false;
    };
    NodeInst* root = vp->children.empty() ? nullptr : vp->children[0];
    return root != nullptr && root->is3d && visit(root);
  }

  static NodeInst* viewportOf(NodeInst* n) {
    for (NodeInst* x = n; x != nullptr; x = x->parent) {
      if (x->renderType == "viewport3d") return x;
    }
    return nullptr;
  }

  struct RayCast {
    std::vector<Hit3D> hits;
    Vec3 origin = {0, 0, 0};
    Vec3 direction = {0, 0, 1};
    Vec3 eye = {0, 0, 0};
  };

  /** Casts the ray under a root point into a viewport's scene (as drawn). */
  bool raycastAt(NodeInst* vp, double x, double y, RayCast* out) {
    if (backend_ == nullptr || vp->destroyed) return false;
    ViewTarget target;
    if (!viewTarget(vp->path, &target)) return false;
    double nx = 0;
    double ny = 0;
    Mat4 view;
    Mat4 projection;
    Ray3D ray;
    Mat4 world;
    if (!toNdc(target, x, y, &nx, &ny) || !viewMatrices(target, &view, &projection) ||
        !rayFromNdc(view, projection, nx, ny, &ray) || !invert4(view, &world)) {
      return false;
    }
    if (!backend_->raycast3d(target.id, ray, &out->hits)) return false;
    out->origin = ray.origin;
    out->direction = ray.direction;
    out->eye = positionOf(world);
    return true;
  }

  NodeInst* pickModel(NodeInst* vp, double x, double y) override {
    if (design_) return nullptr;
    RayCast r;
    if (!raycastAt(vp, x, y, &r) || r.hits.empty()) return nullptr;
    const auto it = byRenderId_.find(r.hits[0].node);
    return it != byRenderId_.end() && isPickable(it->second) ? it->second : nullptr;
  }

  bool modelUnder(NodeInst* model, double x, double y) override {
    NodeInst* vp = viewportOf(model);
    RayCast r;
    return vp != nullptr && raycastAt(vp, x, y, &r) && !r.hits.empty() &&
           r.hits[0].node == model->renderId;
  }

  /**
   * Payload of a pointer event (03 § 3.1) on a 3D model or a `viewport3d` node: `x`, `y` in the
   * viewport's px; `node`, `part`, `point` and `distance` of the model hit (for a viewport, the
   * nearest one), or null when not hit.
   */
  Value pointer3d(NodeInst* n, double x, double y) override {
    NodeInst* vp = n->is3d ? viewportOf(n) : n->renderType == "viewport3d" ? n : nullptr;
    if (vp == nullptr) return Value();
    double lx = 0;
    double ly = 0;
    Matrix2D m;
    Matrix2D inv;
    if (worldMatrix(vp, &m) && invert(m, &inv)) apply(inv, x, y, &lx, &ly);
    RayCast r;
    const bool cast = raycastAt(vp, x, y, &r);
    const Hit3D* hit = nullptr;
    if (cast) {
      for (const Hit3D& h : r.hits) {
        if (!n->is3d || h.node == n->renderId) {
          hit = &h;
          break;
        }
      }
    }
    NodeInst* model = n->is3d ? n : nullptr;
    if (!n->is3d && hit != nullptr) {
      const auto it = byRenderId_.find(hit->node);
      if (it != byRenderId_.end()) model = it->second;
    }
    ObjectMaker out;
    out.set("x", Value::number(lx)).set("y", Value::number(ly));
    out.set("node", model == nullptr ? Value::null() : nameOfSource(model->source));
    if (hit == nullptr) {
      out.set("part", Value::null()).set("point", Value::null()).set("distance", Value::null());
      return out.finish();
    }
    const double d = hit->distance;
    const Vec3 point = {r.origin[0] + r.direction[0] * d, r.origin[1] + r.direction[1] * d,
                        r.origin[2] + r.direction[2] * d};
    out.set("part", hit->hasPart ? text(hit->part) : Value::null());
    out.set("point", vec3Value(point));
    out.set("distance", Value::number((point[0] - r.eye[0]) * r.direction[0] +
                                      (point[1] - r.eye[1]) * r.direction[1] +
                                      (point[2] - r.eye[2]) * r.direction[2]));
    return out.finish();
  }

  /** The camera a `viewport3d` node views through if it has `orbit` (Play mode), else null. */
  NodeInst* orbitCamera(NodeInst* n) override {
    if (design_ || n->renderType != "viewport3d" || n->destroyed || n->children.empty()) return nullptr;
    DocInst* scene = n->children[0]->doc;
    if (scene == nullptr || scene->kind != "scene") return nullptr;
    const Value& name = propValue(n, "camera");
    NodeInst* cam = cameraOf(scene, name.isString() ? utf8(name) : "", n->path);
    return cam != nullptr && !behavior(cam, "orbit").isNone() ? cam : nullptr;
  }

  OrbitConfig orbitConfig(NodeInst* camera) override {
    const Value cfg = behavior(camera, "orbit");
    return artz::logic::orbitConfig(cfg.isNone() ? ObjectMaker().finish() : cfg);
  }

  /** A camera's pose as the orbit sees it: its displayed values below L4. */
  CameraView cameraView(NodeInst* camera) override {
    const std::vector<Resolved>& base = camera->hasBase ? camera->base : camera->values;
    const auto at = [&](const char* prop) {
      const int i = camera->info->indexOf(prop);
      return i < 0 ? Value() : base[static_cast<size_t>(i)].value;
    };
    CameraView v;
    if (!vec3Of(at("position"), &v.position)) v.position = {0, 0, 0};
    if (!vec3Of(at("target"), &v.target)) v.target = {0, 0, 0};
    const Value projection = at("projection");
    v.hasOrthoHeight = projection.isString() && utf8(projection) == "orthographic";
    v.orthoHeight = v.hasOrthoHeight ? math::max(1e-6, finite3(at("orthoHeight"), 10)) : 0;
    v.fov = finite3(at("fov"), 45);
    return v;
  }

  /**
   * Shows an orbit pose on a camera and holds it (02 § 2.14.3): the props it sets show as runtime
   * values above the state overrides; their running transitions stop. The hold lasts until one of
   * their targets changes or `setProperty`/`resetProperty` writes one of them.
   */
  void holdOrbit(NodeInst* camera, const OrbitPose& pose) override {
    if (camera->destroyed) return;
    if (!camera->orbit) camera->orbit = std::make_unique<OrbitHold>();
    OrbitHold& o = *camera->orbit;
    const std::vector<Resolved> targets = targetsOf(camera);
    std::vector<Resolved> base = camera->hasBase ? camera->base : camera->values;
    const auto set = [&](const char* prop, const Value& value) {
      const int i = camera->info->indexOf(prop);
      if (i < 0) return;
      const bool held = std::any_of(o.held.begin(), o.held.end(),
                                    [i](const std::pair<int, Value>& h) { return h.first == i; });
      if (!held) o.held.push_back({i, targets[static_cast<size_t>(i)].value});
      o.releasing.erase(std::remove(o.releasing.begin(), o.releasing.end(), i), o.releasing.end());
      const auto tr = camera->trans.find(i);
      if (tr != camera->trans.end()) {
        camera->trans.erase(tr);
        if (camera->trans.empty()) removeTransNode(camera);
      }
      Resolved& cur = base[static_cast<size_t>(i)];
      if (cur.layer != Layer::kRuntime || !jsonEqual(cur.value, value)) cur = {value, Layer::kRuntime};
    };
    set("position", vec3Value(pose.position));
    set("target", vec3Value(pose.target));
    if (pose.hasOrthoHeight) set("orthoHeight", Value::number(pose.orthoHeight));
    applyBase(camera, base);
  }

  int orbitGen(NodeInst* camera) override { return camera->orbit ? camera->orbit->gen : 0; }

  /** Lets go of a camera's orbit hold; the next recompose moves its props to their targets. */
  void releaseOrbit(NodeInst* n) {
    OrbitHold* o = n->orbit.get();
    if (o == nullptr || o->held.empty()) return;
    for (const auto& h : o->held) {
      if (std::find(o->releasing.begin(), o->releasing.end(), h.first) == o->releasing.end()) {
        o->releasing.push_back(h.first);
      }
    }
    o->held.clear();
    o->gen++;
  }

  static bool orbitHolds(const NodeInst* n, int i) {
    return n->orbit && std::any_of(n->orbit->held.begin(), n->orbit->held.end(),
                                   [i](const std::pair<int, Value>& h) { return h.first == i; });
  }

  /** Phase 7: `autoRotateSpeed` turns idle orbit cameras by −6·speed degrees per second. */
  void autoRotate() {
    const double dt = stepDt_;
    if (dt <= 0) return;
    const std::vector<NodeInst*> views = viewports_;
    for (NodeInst* v : views) {
      if (v->destroyed || inactive(v->doc) || !enabled(v)) continue;
      NodeInst* cam = orbitCamera(v);
      if (cam == nullptr) continue;
      const OrbitConfig cfg = orbitConfig(cam);
      if (cfg.autoRotateSpeed == 0 || input_.orbitBusy(cam)) continue;
      const int ip = cam->info->indexOf("position");
      const int it = cam->info->indexOf("target");
      if ((ip >= 0 && cam->trans.count(ip) > 0) || (it >= 0 && cam->trans.count(it) > 0)) continue;
      const CameraView view = cameraView(cam);
      OrbitPose pose;
      pose.position = orbitBy(toSpherical(view.position, view.target), view.target,
                              (-6 * cfg.autoRotateSpeed * dt) / 1000, 0, cfg);
      pose.target = view.target;
      pose.hasOrthoHeight = view.hasOrthoHeight;
      pose.orthoHeight = view.orthoHeight;
      holdOrbit(cam, pose);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Motion guides (05 § 5.4.6, P1)
  // ---------------------------------------------------------------------------------------------

  /** True if the node has a `guide`. The root of a document is placed by its host. */
  bool followsGuide(NodeInst* n) {
    return !n->is3d && !n->docRoot && propValue(n, "guide").isString();
  }

  /** The outline a node gives its followers, in its own box, or null. */
  const GuideLine* outlineOf(NodeInst* n) {
    if (!n->hasBox || !isGuideType(n->type)) return nullptr;
    std::vector<Value> parts{Value::number(n->box[2]), Value::number(n->box[3])};
    std::vector<const char*> names;
    if (n->type == "path") names = {"d", "viewBox"};
    else if (n->type == "arc") names = {"startAngle", "endAngle", "thickness"};
    else if (n->type == "rect") names = {"cornerRadius"};
    for (const char* name : names) {
      const Value& v = propValue(n, name);
      parts.push_back(v.isNone() ? Value::null() : v);
    }
    const std::string key = toJson(listOf(parts));
    if (!n->hasOutline || n->outlineKey != key) {
      n->hasOutline = true;
      n->outlineKey = key;
      n->outlineOk = guideLine(n->type, n->box[2], n->box[3],
                               [n](const char* name) { return propValue(n, name); }, &n->outline);
    }
    return n->outlineOk ? &n->outline : nullptr;
  }

  /** Places every node that follows a guide, after what its place depends on. */
  void placeGuided() {
    std::set<NodeInst*> done;
    std::set<NodeInst*> open;
    std::function<bool(NodeInst*)> place = [&](NodeInst* n) -> bool {
      if (done.count(n) > 0) return true;
      if (open.count(n) > 0) return false;
      open.insert(n);
      bool ok = true;
      // What moves the guide, and the node's own parents, first.
      NodeInst* guide = nullptr;
      if (n->doc->alive) {
        const Value& g = propValue(n, "guide");
        const auto it = byPath_.find(n->doc->path + "/" + (g.isString() ? utf8(g) : str(g)));
        if (it != byPath_.end()) guide = it->second;
      }
      for (NodeInst* start : {guide, n->parent}) {
        for (NodeInst* a = start; a != nullptr && a->doc == n->doc; a = a->parent) {
          const bool isGuided = std::find(guided_.begin(), guided_.end(), a) != guided_.end();
          if (a == n || (isGuided && !place(a))) ok = false;
        }
      }
      open.erase(n);
      done.insert(n);
      if (!n->hasBox) return ok;
      if (!ok) warnOnce(n->path, "guide.cycle", "The guide moves with the node that follows it");
      Matrix2D m = kIdentity;
      const bool placed = ok && guide != nullptr && guidedMatrix(n, guide, &m);
      setMatrix(n, placed ? m : ownMatrix(n));
      return ok;
    };
    const std::vector<NodeInst*> list = guided_;
    for (NodeInst* n : list) {
      if (n->destroyed) guided_.erase(std::remove(guided_.begin(), guided_.end(), n), guided_.end());
      else place(n);
    }
    // Their own moves are in: nothing is left to follow.
    guidesDirty_ = false;
  }

  /** The transform from a node to the root node's parent of its document instance. */
  bool inDoc(NodeInst* n, Matrix2D* out) {
    Matrix2D m = kIdentity;
    for (NodeInst* p = n; p != nullptr && p->doc == n->doc; p = p->parent) {
      if (!p->hasMatrix) return false;
      m = multiply(matrixOf(p), m);
    }
    *out = m;
    return true;
  }

  /** A node's local transform on its guide; false when the guide gives it no place. */
  bool guidedMatrix(NodeInst* n, NodeInst* guide, Matrix2D* out) {
    const GuideLine* line = outlineOf(guide);
    NodeInst* parent = n->parent;
    if (line == nullptr || parent == nullptr) return false;
    Matrix2D from;
    Matrix2D to;
    Matrix2D back;
    if (!inDoc(guide, &from) || !inDoc(parent, &to) || !invert(to, &back)) return false;
    const Matrix2D m = multiply(back, from);
    const GuidePoint p = guidePoint(*line, numProp(n, "guideProgress", 0));
    double x = 0;
    double y = 0;
    apply(m, p.x, p.y, &x, &y);
    // The direction in the space of the node's parent.
    const double c = artz::math::cos(p.angle);
    const double s = artz::math::sin(p.angle);
    const double dx = m[0] * c + m[2] * s;
    const double dy = m[1] * c + m[3] * s;
    const double len = std::hypot(dx, dy);
    const double side = numProp(n, "guideOffset", 0);
    if (side != 0 && len > 0) {
      x -= (dy / len) * side;
      y += (dx / len) * side;
    }
    const Value& rotate = propValue(n, "guideRotate");
    const bool turns = !(rotate.isBoolean() && !rotate.asBoolean());
    const double turn = turns && len > 0 ? (artz::math::atan2(dy, dx) * 180) / 3.141592653589793 : 0;
    const double pivotX = numProp(n, "pivotX", 0);
    const double pivotY = numProp(n, "pivotY", 0);
    const double box[4] = {x - pivotX * n->box[2], y - pivotY * n->box[3], n->box[2], n->box[3]};
    *out = localMatrix(box, numProp(n, "rotation", 0) + turn, numProp(n, "scaleX", 1),
                       numProp(n, "scaleY", 1), pivotX, pivotY);
    return true;
  }

  // ---------------------------------------------------------------------------------------------
  // Render sync (09 § 9.4)
  // ---------------------------------------------------------------------------------------------

  void queueRender(NodeInst* n, bool props, bool geom) {
    if (props) n->propsDirty = true;
    if (geom) n->geomDirty = true;
    if (n->renderQueued) return;
    n->renderQueued = true;
    renderQueue_.push_back(n);
  }

  /** Sends what changed on each dirty node to the backend. Returns the `updateNode` count. */
  int flushRender() {
    if (backend_ == nullptr) return 0;
    std::vector<NodeInst*> queue;
    queue.swap(renderQueue_);
    int updates = 0;
    for (NodeInst* n : queue) {
      n->renderQueued = false;
      if (n->destroyed) continue;
      Value update;
      if (diffRender(n, &update)) {
        backend_->updateNode(n->renderId, update);
        updates++;
        // 05 § 5.12 onDemand: a changed scene node, or a resized or reconfigured viewport,
        // draws the view again.
        if (n->is3d) markRedrawOf(n->doc);
        else if (n->renderType == "viewport3d" &&
                 (field(update, "size") != nullptr || field(update, "viewport") != nullptr)) {
          markRedraw(n);
        }
      }
    }
    return updates;
  }

  bool diffRender(NodeInst* n, Value* out) {
    ObjectMaker update;
    bool any = false;
    if (n->propsDirty) {
      n->propsDirty = false;
      ObjectMaker changed;
      bool hasChanged = false;
      const TypeInfo& info = *n->info;
      const Value* modelInfo = n->model ? modelInfoOf(n) : nullptr;
      for (size_t i = 0; i < info.defs.size(); i++) {
        if (info.roles[i] != PropRole::kRender) continue;
        const std::string& name = info.defs[i].name;
        // 02 § 2.14.2: override keys the loaded model does not have are ignored.
        if (modelInfo != nullptr && info.defs[i].source == PropSource::kKeyed) {
          ModelState& m = *n->model;
          if (!m.knownFor.identical(*modelInfo)) {
            m.knownFor = *modelInfo;
            m.known.clear();
          }
          if (m.known.size() < info.defs.size()) m.known.resize(info.defs.size(), -1);
          int8_t& known = m.known[i];
          if (known < 0) known = keyedNameKnown(*modelInfo, name) ? 1 : 0;
          if (known == 0) continue;
        }
        Value value = n->values[i].value;
        // `scrollable` forces `clip: true` (02 § 2.8.3) in Play mode.
        if (name == "clip" && !design_ && hasBehavior(n, "scrollable")) value = Value::boolean(true);
        // Ghost repeater items render at reduced opacity (05 § 5.16).
        if (name == "opacity" && n->opacityFactor != 1 && value.isNumber()) {
          value = Value::number(value.asNumber() * n->opacityFactor);
        }
        if (info.defs[i].source == PropSource::kKeyed) {
          // Keys come and go with the model, so these are kept by name.
          const auto sent = n->sentProps.find(name);
          if (sent != n->sentProps.end() && jsonEqual(sent->second, value)) continue;
          n->sentProps[name] = value;
        } else {
          if (n->sentValues.size() <= i) {
            n->sentValues.resize(info.defs.size());
            n->sentHas.resize(info.defs.size(), 0);
          }
          if (n->sentHas[i] != 0 && jsonEqual(n->sentValues[i], value)) continue;
          n->sentValues[i] = value;
          n->sentHas[i] = 1;
        }
        changed.set(name, value);
        hasChanged = true;
      }
      // 02 § 2.11: text draws with the active locale's font fallback (P1).
      if (n->renderType == "text") {
        if (n->sentFontFallback.isNone() || !jsonEqual(n->sentFontFallback, fontFallback_)) {
          n->sentFontFallback = fontFallback_;
          changed.set("fontFallback", fontFallback_);
          hasChanged = true;
        }
      }
      if (hasChanged) {
        update.set("props", changed.finish());
        any = true;
      }
      if (n->renderType == "viewport3d") {
        const Value options = viewportOptions(n);
        if (n->sentViewport.isNone() || !jsonEqual(n->sentViewport, options)) {
          n->sentViewport = options;
          update.set("viewport", options);
          any = true;
        }
      }
    }
    if (n->model && n->model->clipsDirty) {
      ModelState& m = *n->model;
      m.clipsDirty = false;
      const std::vector<ClipPose> poses = m.clips.poses(durationOf(n));
      const auto same = [&]() {
        if (poses.size() != m.sentClips.size()) return false;
        for (size_t k = 0; k < poses.size(); k++) {
          const ClipPose& a = poses[k];
          const ClipPose& b = m.sentClips[k];
          if (a.clip != b.clip || a.timeMs != b.timeMs || a.weight != b.weight) return false;
        }
        return true;
      };
      if (!m.hasSentClips ? !poses.empty() : !same()) {
        m.hasSentClips = true;
        m.sentClips = poses;
        std::vector<Value> list;
        for (const ClipPose& p : poses) {
          list.push_back(ObjectMaker()
                             .set("clip", text(p.clip))
                             .set("timeMs", Value::number(p.timeMs))
                             .set("weight", Value::number(p.weight))
                             .finish());
        }
        update.set("clips", listOf(list));
        any = true;
      }
    }
    if (n->geomDirty) {
      n->geomDirty = false;
      // 05 § 5.16 / 04 § 4.1: editor-hidden nodes keep their layout but are not drawn.
      const bool visible = isVisibleProp(n) && !(design_ && n->editorHidden);
      if ((visible ? 1 : 0) != n->sentVisible) {
        update.set("visible", Value::boolean(visible));
        n->sentVisible = visible ? 1 : 0;
        any = true;
      }
      Transform3D t3;
      if (n->is3d && transform3dOf(n, &t3)) {
        const Transform3D& s = n->sentTransform3d;
        if (!n->hasSentTransform3d || s.position != t3.position || s.rotation != t3.rotation ||
            s.scale != t3.scale) {
          n->hasSentTransform3d = true;
          n->sentTransform3d = t3;
          update.set("transform3d", ObjectMaker()
                                        .set("position", vec3Value(t3.position))
                                        .set("rotation", vec3Value(t3.rotation))
                                        .set("scale", vec3Value(t3.scale))
                                        .finish());
          any = true;
        }
      }
      if (n->hasBox) {
        if (!n->hasSentSize || n->sentSize[0] != n->box[2] || n->sentSize[1] != n->box[3]) {
          n->hasSentSize = true;
          n->sentSize[0] = n->box[2];
          n->sentSize[1] = n->box[3];
          update.set("size", ObjectMaker()
                                 .set("width", Value::number(n->box[2]))
                                 .set("height", Value::number(n->box[3]))
                                 .finish());
          any = true;
        }
        if (n->hasMatrix &&
            (!n->hasSentTransform || !std::equal(n->matrix, n->matrix + 6, n->sentTransform))) {
          n->hasSentTransform = true;
          std::copy(n->matrix, n->matrix + 6, n->sentTransform);
          std::vector<Value> m;
          for (const double x : n->matrix) m.push_back(Value::number(x));
          update.set("transform", listOf(m));
          any = true;
        }
      }
    }
    if (n->hasLabel && (!n->hasSentLabel || n->label != n->sentLabel)) {
      n->hasSentLabel = true;
      n->sentLabel = n->label;
      update.set("label", text(n->label));
      any = true;
    }
    if (any) *out = update.finish();
    return any;
  }

  /** Picks the font fallback of the active locale (02 § 2.11). */
  void updateFontFallback() {
    std::vector<Value> out;
    const Value* settings = field(bundle_->project(), "settings");
    const Value* table = settings == nullptr ? nullptr : field(*settings, "fontFallback");
    if (table != nullptr && table->isObject() && !locale_.empty()) {
      std::string lower = locale_;
      for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
      const std::string language = lower.substr(0, lower.find('-'));
      const Value* list = field(*table, locale_);
      for (int round = 0; round < 2 && list == nullptr; round++) {
        for (uint32_t i = 0; i < table->size() && list == nullptr; i++) {
          std::string k = utf8(table->entry(i).key);
          for (char& c : k) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
          if (k == (round == 0 ? lower : language)) list = &table->entry(i).value;
        }
      }
      if (list != nullptr && list->isList()) {
        std::vector<std::string> names;
        for (uint32_t i = 0; i < list->size() && names.size() < 16; i++) {
          if (!list->item(i).isString()) continue;
          std::string name = utf8(list->item(i));
          const size_t a = name.find_first_not_of(" \t\n\r");
          const size_t b = name.find_last_not_of(" \t\n\r");
          name = a == std::string::npos ? std::string() : name.substr(a, b - a + 1);
          if (name.empty() || std::find(names.begin(), names.end(), name) != names.end()) continue;
          names.push_back(name);
        }
        for (const std::string& name : names) out.push_back(text(name));
      }
    }
    const Value next = listOf(out);
    if (jsonEqual(next, fontFallback_)) return;
    fontFallback_ = next;
    for (const auto& node : nodes_) {
      NodeInst* n = node.get();
      if (n->destroyed || n->type != "text") continue;
      n->textNatural.valid = false;
      n->textWrapped.valid = false;
      queueLayout(n);
      queueRender(n, true, false);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Layout (05 § 5.4)
  // ---------------------------------------------------------------------------------------------

  void queueLayout(NodeInst* n) {
    // 3D nodes are not laid out (05 § 5.4 is 2D); their viewport is a 2D leaf.
    if (n->layoutQueued || n->is3d) return;
    n->layoutQueued = true;
    layoutQueue_.push_back(n);
  }

  /**
   * The node whose subtree must be laid out again when `n`'s layout inputs change: `n` itself,
   * or its nearest ancestor whose layout does not depend on its children. Null if `n` is not
   * part of the layout (an ancestor is excluded).
   */
  NodeInst* layoutRootOf(NodeInst* n) {
    NodeInst* x = n;
    x->bodyDirty = true;
    for (;;) {
      NodeInst* p = x->parent;
      if (p == nullptr) break;
      if (isStack(p)) {
        if (x->inFlow || x->leftFlow || inFlowOf(x)) {
          x->leftFlow = false;
          syncStack(*this, x);
          stack_.contentChanged(x);
          x = p;
          x->bodyDirty = true;
          continue;
        }
        if (!x->parentFrame) {
          // A new out-of-flow child: its stack lays it out.
          x = p;
          x->bodyDirty = true;
          continue;
        }
        break;
      }
      if (sizedByChildren(*this, p) || isVirtual(p) ||
          (x->docRoot && (p->type == "instance" || p->type == "navigator"))) {
        x = p;
        x->bodyDirty = true;
        continue;
      }
      if (!x->parentFrame) {
        if (p->childFrame && p->hasBox) {
          x->parentFrame = p->childFrame;
          break;
        }
        x = p;
        continue;
      }
      break;
    }
    for (NodeInst* a = x->parent; a != nullptr; a = a->parent) {
      if (!a->hasBox) return nullptr;
    }
    return x;
  }

  /** Layout and the places of nodes on guides are up to date after this (phase 8). */
  void ensureLayout() {
    runLayout();
    if (guidesDirty_) {
      guidesDirty_ = false;
      if (!guided_.empty()) placeGuided();
    }
  }

  void runLayout() {
    if (fontsDirty_) {
      // Fonts finished loading: measurements may change (05 § 5.4.4).
      fontsDirty_ = false;
      forEachLive([this](NodeInst* n) {
        if (n->type != "text") return;
        n->textNatural.valid = false;
        n->textWrapped.valid = false;
        queueLayout(n);
      });
    }
    const std::vector<NodeInst*> tops = topRoots();
    if (tops.empty() || backend_ == nullptr) {
      layoutQueue_.clear();
      return;
    }
    if (layoutQueue_.empty()) return;
    std::vector<NodeInst*> queue;
    queue.swap(layoutQueue_);
    pass = ++layoutPass_;
    // Bring Yoga up to date for every changed node first (structure, styles).
    for (NodeInst* n : queue) {
      if (!n->destroyed && n->layoutQueued) syncStack(*this, n);
    }
    std::vector<NodeInst*> roots;
    for (NodeInst* n : queue) {
      if (n->destroyed || !n->layoutQueued) continue;
      n->layoutQueued = false;
      NodeInst* r = layoutRootOf(n);
      if (r != nullptr && !r->rootMarked) {
        r->rootMarked = true;
        roots.push_back(r);
      }
    }
    std::stable_sort(roots.begin(), roots.end(),
                     [](const NodeInst* a, const NodeInst* b) { return a->depth < b->depth; });
    for (NodeInst* r : roots) {
      r->rootMarked = false;
      if (r->destroyed || r->layoutPass == pass) continue;
      if (r->parent == nullptr) {
        if (std::find(tops.begin(), tops.end(), r) != tops.end()) {
          layoutNode(*this, r, rootFrame(), rootSpec(r->doc));
        }
      } else if (r->parentFrame) {
        layoutNode(*this, r, r->parentFrame, r->rootSpec);
      }
    }
  }

  void deviceSize(double* w, double* h) {
    const Value* dw = field(options_.deviceProfile, "width");
    const Value* dh = field(options_.deviceProfile, "height");
    *w = dw != nullptr && dw->isNumber() ? dw->asNumber() : 0;
    *h = dh != nullptr && dh->isNumber() ? dh->asNumber() : 0;
  }

  /** The frame a document root is laid out in: the device size, with no reference. */
  std::shared_ptr<Frame> rootFrame() {
    auto f = std::make_shared<Frame>();
    deviceSize(&f->h.actual, &f->v.actual);
    return f;
  }

  /** A screen fills the device against its `designSize`; a component shows at its own size. */
  std::shared_ptr<RootSpec> rootSpec(DocInst* doc) {
    if (doc->kind == "component") return nullptr;
    double w = 0;
    double h = 0;
    deviceSize(&w, &h);
    double rw = 0;
    double rh = 0;
    designSize(doc, &rw, &rh);
    auto spec = std::make_shared<RootSpec>();
    spec->h = {true, w, true, rw};
    spec->v = {true, h, true, rh};
    return spec;
  }

  void designSize(DocInst* doc, double* w, double* h) override {
    const Value* ds = field(doc->source, "designSize");
    if (ds != nullptr && ds->isList() && ds->size() == 2 && ds->item(0).isNumber() &&
        ds->item(1).isNumber() && std::isfinite(ds->item(0).asNumber()) &&
        std::isfinite(ds->item(1).asNumber())) {
      *w = ds->item(0).asNumber();
      *h = ds->item(1).asNumber();
      return;
    }
    deviceSize(w, h);
  }

  void setBox(NodeInst* n, const double* box) override {
    if (box == nullptr) {
      if (n->hasBox) {
        beforeNodeChange(n);
        n->hasBox = false;
        n->hasMatrix = false;
        queueRender(n, false, true);
      }
      return;
    }
    if (n->hasBox && n->box[0] == box[0] && n->box[1] == box[1] && n->box[2] == box[2] &&
        n->box[3] == box[3]) {
      return;
    }
    if (!n->hasBox || n->box[2] != box[2] || n->box[3] != box[3]) beforeNodeChange(n);
    for (int i = 0; i < 4; i++) n->box[i] = box[i];
    n->hasBox = true;
    guidesDirty_ = true;
    queueRender(n, false, true);
    updateMatrix(n);
  }

  // ---------------------------------------------------------------------------------------------
  // Transforms and picking (02 § 2.4, 05 § 5.7.1)
  // ---------------------------------------------------------------------------------------------

  static Matrix2D matrixOf(const NodeInst* n) {
    return {n->matrix[0], n->matrix[1], n->matrix[2], n->matrix[3], n->matrix[4], n->matrix[5]};
  }

  bool hasBehavior(const NodeInst* n, const char* name) {
    const Value* b = field(n->source, "behaviors");
    const Value* v = b == nullptr ? nullptr : field(*b, name);
    return v != nullptr && v->isObject();
  }

  /** Recomputes the local transform from the box and the transform props (02 § 2.4). */
  void updateMatrix(NodeInst* n) {
    if (!n->hasBox) return;
    if (followsGuide(n)) {
      // Its place depends on other nodes: `placeGuided` sets it once all of them are known.
      if (std::find(guided_.begin(), guided_.end(), n) == guided_.end()) guided_.push_back(n);
      guidesDirty_ = true;
      if (n->hasMatrix) return;
    } else if (!guided_.empty()) {
      guided_.erase(std::remove(guided_.begin(), guided_.end(), n), guided_.end());
    }
    setMatrix(n, ownMatrix(n));
  }

  void setMatrix(NodeInst* n, const Matrix2D& m) {
    if (n->hasMatrix && std::equal(m.begin(), m.end(), n->matrix)) return;
    std::copy(m.begin(), m.end(), n->matrix);
    n->hasMatrix = true;
    guidesDirty_ = true;
    queueRender(n, false, true);
  }

  Matrix2D ownMatrix(NodeInst* n) {
    Matrix2D m = localMatrix(n->box, numProp(n, "rotation", 0), numProp(n, "scaleX", 1),
                             numProp(n, "scaleY", 1), numProp(n, "pivotX", 0),
                             numProp(n, "pivotY", 0));
    // Children of a scrollable move by its scroll offset (02 § 2.8.3).
    NodeInst* p = n->parent;
    if (p != nullptr && hasBehavior(p, "scrollable")) {
      const double sx = numProp(p, "scrollX", 0);
      const double sy = numProp(p, "scrollY", 0);
      if (sx != 0 || sy != 0) m = {m[0], m[1], m[2], m[3], m[4] - sx, m[5] - sy};
    }
    return placed(n, m);
  }

  /** Whether a paint draws anything: null, `none` and fully clear colors do not. */
  static bool paints(const Value& p) {
    if (p.isNone() || p.isNull()) return false;
    if (!p.isString()) return true;
    const std::string s = utf8(p);
    if (s.empty() || s == "none" || s == "transparent") return false;
    return !(s.size() == 9 && s[0] == '#' && s[7] == '0' && s[8] == '0');
  }

  /** Distance from a point to a line piece. */
  static double toPiece(double px, double py, const GuidePiece& p) {
    const double dx = p.x1 - p.x0, dy = p.y1 - p.y0;
    const double len2 = dx * dx + dy * dy;
    double t = len2 > 0 ? ((px - p.x0) * dx + (py - p.y0) * dy) / len2 : 0;
    t = std::max(0.0, std::min(1.0, t));
    return std::hypot(px - (p.x0 + t * dx), py - (p.y0 + t * dy));
  }

  /**
   * Whether a point of a node's box, in its own space, lies on what the node draws (`pickDrawn`),
   * `tol` design px around lines and edges.
   */
  bool drawnAt(NodeInst* n, double px, double py, double tol) {
    const double w = n->box[2], h = n->box[3];
    const std::string& t = n->type;
    const auto num = [&](const char* name, double d) { return numProp(n, name, d); };
    const bool fill = paints(propValue(n, "fill"));
    const double line = paints(propValue(n, "stroke")) ? std::max(0.0, num("strokeWidth", 0)) : 0;
    if (t == "group") {
      const Value& clip = propValue(n, "clip");
      return fill || line > 0 || (clip.isBoolean() && clip.asBoolean());
    }
    if (t == "rect") {
      if (fill) return true;
      if (line <= 0) return false;
      const double edge = std::min(std::min(px, w - px), std::min(py, h - py));
      return edge <= line + tol;
    }
    if (t == "ellipse") {
      const double rx = w / 2, ry = h / 2;
      if (rx <= 0 || ry <= 0) return false;
      const double dx = px - rx, dy = py - ry;
      // About the distance to the outline in design px: below 0 inside.
      const double edge =
          (std::sqrt(dx * dx / (rx * rx) + dy * dy / (ry * ry)) - 1) * std::min(rx, ry);
      return (fill && edge <= tol) || (line > 0 && std::fabs(edge) <= line / 2 + tol);
    }
    if (t == "arc") {
      const double outer = std::min(w, h) / 2;
      const double ring = std::min(std::max(0.0, num("thickness", 12)), outer);
      const double d = std::hypot(px - w / 2, py - h / 2);
      if (outer <= 0 || d < outer - ring - tol || d > outer + tol) return false;
      const double from = num("startAngle", -135);
      const double turn = std::min(360.0, std::max(-360.0, num("endAngle", 135) - from));
      if (std::fabs(turn) >= 360) return true;
      // 0° at 12 o'clock, clockwise; a round end reaches half the ring further.
      const double at = std::atan2(px - w / 2, -(py - h / 2)) * 180 / 3.141592653589793;
      const Value& cap = propValue(n, "cap");
      const double reach =
          (tol + (cap.isString() && utf8(cap) == "round" ? ring / 2 : 0)) / std::max(d, 1.0) *
          180 / 3.141592653589793;
      const double low = turn >= 0 ? from : from + turn;
      const double rel = std::fmod(std::fmod(at - low + reach, 360.0) + 360.0, 360.0);
      return rel <= std::fabs(turn) + 2 * reach;
    }
    if (t == "path") {
      GuideLine outline;
      if (!guideLine(t, w, h, [&](const char* name) { return propValue(n, name); }, &outline)) {
        return false;
      }
      const auto& pieces = outline.pieces;
      if (line > 0) {
        for (const GuidePiece& p : pieces) {
          if (toPiece(px, py, p) <= line / 2 + tol) return true;
        }
      }
      if (!fill) return false;
      // Inside the filled outline: even-odd crossings, each open sub-path closed as SVG fills it.
      bool inside = false;
      const auto cross = [&](double x0, double y0, double x1, double y1) {
        if ((y0 > py) != (y1 > py) && px < x0 + (py - y0) * (x1 - x0) / (y1 - y0)) inside = !inside;
      };
      size_t start = 0;
      for (size_t i = 0; i <= pieces.size(); i++) {
        const bool broken = i == pieces.size() || (i > start && (pieces[i].x0 != pieces[i - 1].x1 ||
                                                                 pieces[i].y0 != pieces[i - 1].y1));
        if (broken && i > start) {
          for (size_t k = start; k < i; k++) cross(pieces[k].x0, pieces[k].y0, pieces[k].x1, pieces[k].y1);
          cross(pieces[i - 1].x1, pieces[i - 1].y1, pieces[start].x0, pieces[start].y0);
          start = i;
        }
      }
      return inside;
    }
    return true;
  }

  void pickIn(NodeInst* n, const Matrix2D& parentWorld, double x, double y,
              std::vector<std::string>& out, bool drawn = false) {
    if (!n->hasBox || !n->hasMatrix || !isVisibleProp(n)) return;
    if (design_ && n->editorHidden) return;
    // Fully transparent subtrees cannot be seen, so they are not picked.
    if (numProp(n, "opacity", 1) == 0 || n->opacityFactor == 0) return;
    const Matrix2D world = multiply(parentWorld, matrixOf(n));
    Matrix2D inverse;
    const bool inside = invert(world, &inverse) && boxContains(inverse, n->box[2], n->box[3], x, y);
    // Clipped content outside the clip box is not visible, so it cannot be picked (05 § 5.7.1).
    const Value& clip = propValue(n, "clip");
    if (inside || !(clip.isBoolean() && clip.asBoolean())) {
      for (size_t i = n->children.size(); i-- > 0;) pickIn(n->children[i], world, x, y, out, drawn);
    }
    // `hitTest: never` nodes are transparent to picking, like to input (05 § 5.7.1).
    const Value& hit = propValue(n, "hitTest");
    if (!inside || (hit.isString() && utf8(hit) == "never")) return;
    if (drawn) {
      double lx = 0, ly = 0;
      apply(inverse, x, y, &lx, &ly);
      // A few px of the screen around lines, whatever the node's scale.
      const double scale = std::sqrt(std::fabs(world[0] * world[3] - world[1] * world[2]));
      if (!drawnAt(n, lx, ly, 3 / std::max(scale, 1e-6))) return;
    }
    out.push_back(n->path);
  }

  void counted(NodeInst*) override { layoutCount_++; }

  void warn(NodeInst* n, const std::string& code, const std::string& message) override {
    warnOnce(n->path, code, message);
  }

  void notBuilt(const std::string& what) override { notBuilt_.insert(what); }

  StackEngine& stack() override { return stack_; }

  bool unwrappedText(NodeInst* n) {
    const Value& w = propValue(n, "width");
    const Value& wrap = propValue(n, "wrap");
    return (w.isString() && utf8(w) == "hug") || (wrap.isString() && utf8(wrap) == "none");
  }

  double contentWidth(NodeInst* n, bool bounded, double maxWidth) override {
    if (n->type == "text") {
      return measure(n, unwrappedText(n) ? false : bounded, maxWidth).width;
    }
    if (n->type == "image") {
      double w = 0;
      double h = 0;
      imageSize(n, &w, &h);
      return w;
    }
    if (n->type == "path") {
      double w = 0;
      double h = 0;
      pathNaturalSize(propValue(n, "d"), propValue(n, "viewBox"), &w, &h);
      return w;
    }
    if (n->type == "instance") return componentSize(field(n->source, "component"), true);
    return 0;
  }

  double contentHeight(NodeInst* n, double width) override {
    if (n->type == "text") {
      // 05 § 5.4.4: hug width or `wrap: none` → one natural line; else wrap at the width.
      const TextMetrics& m = measure(n, !unwrappedText(n), width);
      const double maxLines = numProp(n, "maxLines", 0);
      if (maxLines > 0 && m.lineCount > maxLines) {
        return maxLines * numProp(n, "fontSize", 0) * numProp(n, "lineHeight", 0);
      }
      return m.height;
    }
    if (n->type == "image") {
      double w = 0;
      double h = 0;
      imageSize(n, &w, &h);
      return h;
    }
    if (n->type == "path") {
      double w = 0;
      double h = 0;
      pathNaturalSize(propValue(n, "d"), propValue(n, "viewBox"), &w, &h);
      return h;
    }
    if (n->type == "instance") return componentSize(field(n->source, "component"), false);
    return 0;
  }

  /** Authored numeric size of a component's root (a recursive instance's placeholder). */
  double componentSize(const Value* componentId, bool horizontal) {
    if (componentId == nullptr || !componentId->isString()) return 0;
    const std::string id = utf8(*componentId);
    const Value* doc = bundle_->get(id);
    if (doc == nullptr || bundle_->kindOf(id) != DocKindOf::kComponent) return 0;
    const Value* root = field(*doc, "root");
    if (root == nullptr || !root->isObject()) return 0;
    const TypeInfo& info = typeInfo("group");
    const Value* props = field(*root, "props");
    const NodeResolution res =
        resolveNodeProps(info, props != nullptr && props->isObject() ? props : nullptr, ctx_,
                         nullptr, nullptr);
    const int i = info.indexOf(horizontal ? "width" : "height");
    const Value& v = res.values[static_cast<size_t>(i)].value;
    return v.isNumber() ? v.asNumber() : 0;
  }

  TextStyle textStyle(NodeInst* n) {
    TextStyle style;
    const Value& family = propValue(n, "fontFamily");
    style.fontFamily = family.isString() ? utf8(family) : std::string("Inter");
    style.fontSize = numProp(n, "fontSize", 0);
    style.fontWeight = numProp(n, "fontWeight", 0);
    const Value& fs = propValue(n, "fontStyle");
    style.fontStyle = fs.isString() && utf8(fs) == "italic" ? "italic" : "normal";
    style.lineHeight = numProp(n, "lineHeight", 0);
    style.letterSpacing = numProp(n, "letterSpacing", 0);
    const Value& tabular = propValue(n, "tabularNumbers");
    style.tabularNumbers = tabular.isBoolean() && tabular.asBoolean();
    for (uint32_t i = 0; i < fontFallback_.size(); i++) {
      style.fallbackFamilies.push_back(utf8(fontFallback_.item(i)));
    }
    return style;
  }

  /** Measures a text node through the backend (05 § 5.4.4), cached per node. */
  const TextMetrics& measure(NodeInst* n, bool bounded, double maxWidth) {
    const TextStyle style = textStyle(n);
    const Value& raw = propValue(n, "text");
    const std::string s = raw.isString() ? utf8(raw) : std::string();
    const std::string key = style.fontFamily + '\n' + numberText(style.fontSize) + '\n' +
                            numberText(style.fontWeight) + '\n' + style.fontStyle + '\n' +
                            numberText(style.lineHeight) + '\n' +
                            numberText(style.letterSpacing) + '\n' +
                            (style.tabularNumbers ? "1" : "0") + '\n' + toJson(fontFallback_) +
                            '\n' + s + '\n' +
                            (bounded ? numberText(maxWidth) : std::string("null"));
    TextCache& cache = bounded ? n->textWrapped : n->textNatural;
    if (cache.valid && cache.key == key) return cache.metrics;
    cache.metrics = backend_->measureText(style, s, maxWidth, bounded);
    cache.key = key;
    cache.valid = true;
    return cache.metrics;
  }

  /** Marks a node as changing (06 § 6.4): Play mode keeps its previous values for this step. */
  void beforeNodeChange(NodeInst* n) {
    epoch_++;
    if (design_) {
      dropProps(n);
      return;
    }
    if (n->stale) return;
    n->stale = true;
    n->prevValues = n->values;
    n->prevFlags[0] = n->pressed;
    n->prevFlags[1] = n->dragging;
    n->prevFlags[2] = n->hovered;
    n->prevFlags[3] = n->focused;
    staleNodes_.push_back(n);
  }

  // ---------------------------------------------------------------------------------------------
  // The editor's own functions (05 § 5.16, 07 § 7.5, 07 § 7.14; create-player.ts)
  // ---------------------------------------------------------------------------------------------

  void pinState(const std::string& instancePath, const std::string& group,
                const Value& state) override {
    // 05 § 5.16: a pinned state is what `state.<group>` reads.
    const std::string key = instancePath + '\0' + group;
    if (state.isString()) {
      pinned_[key] = utf8(state);
    } else {
      pinned_.erase(key);
    }
    const auto it = docsByPath_.find(instancePath);
    if (it == docsByPath_.end() || it->second->root == nullptr) return;
    DocInst* doc = it->second;
    if (computeStates(doc)) refreshStates(doc);
    // A scrub's lead segment starts from the values below L4, which may have changed.
    reapplyScrubs();
  }

  double previewStateTransition(const std::string& instancePath, const std::string& group,
                                const std::string& to) override {
    // 07 § 7.5: pins `to` like `pinState`, but the overrides move with the transition Play
    // would use (05 § 5.5 step 1), as virtual time advances with `step`.
    if (!design_ || bundle_ == nullptr) return 0;
    const auto it = docsByPath_.find(instancePath);
    GroupDef g;
    if (it == docsByPath_.end() || it->second->root == nullptr ||
        !findGroup(it->second->source, group, &g) ||
        std::find(g.states.begin(), g.states.end(), to) == g.states.end()) {
      return 0;
    }
    DocInst* doc = it->second;
    const Value* current = field(doc->states, group);
    const std::string from = current != nullptr && current->isString() ? utf8(*current) : g.initial;
    if (from == to) return 0;
    const TransitionSpec spec = pickTransition(g, from, to);
    pinned_[instancePath + '\0' + group] = to;
    previewing_ = true;
    if (computeStates(doc)) refreshStates(doc);
    previewing_ = false;
    reapplyScrubs();
    return spec.delayMs + spec.durationMs;
  }

  void scrubAnimation(const std::string& instancePath, const std::string& name,
                      const Value& tMs) override {
    // 05 § 5.16: the animation at τ = tMs as L4 on that instance, at once and without events;
    // none clears it. Re-applied after document changes, forgotten by `load`.
    if (!design_ || bundle_ == nullptr) return;
    const std::string key = instancePath + '\0' + name;
    const bool has = tMs.isNumber() && std::isfinite(tMs.asNumber());
    const auto it = std::find_if(scrubs_.begin(), scrubs_.end(),
                                 [&](const ScrubEntry& s) { return s.key == key; });
    if (!has) {
      if (it != scrubs_.end()) scrubs_.erase(it);
    } else if (it != scrubs_.end()) {
      it->tMs = tMs.asNumber();
    } else {
      scrubs_.push_back({key, instancePath, name, tMs.asNumber()});
    }
    const double t = has ? tMs.asNumber() : 0;
    applyScrub(key, instancePath, name, has ? &t : nullptr);
  }

  struct ScrubEntry {
    std::string key;
    std::string path;
    std::string name;
    double tMs = 0;
  };

  void applyScrub(const std::string& key, const std::string& path, const std::string& name,
                  const double* tMs) {
    const auto it = docsByPath_.find(path);
    DocInst* doc = it == docsByPath_.end() ? nullptr : it->second;
    std::shared_ptr<AnimationDef> def = doc == nullptr ? nullptr : findAnimation(doc->source, name);
    if (tMs != nullptr && doc != nullptr && !def) {
      warnOnce(path, "anim.unknown", "No animation \"" + name + "\" in " + doc->docId);
    }
    anim_.scrub(key, doc, def, tMs);
  }

  /** Re-applies the scrubs after a document, state, theme or locale change (design mode). */
  void reapplyScrubs() {
    if (!design_ || scrubs_.empty()) return;
    const std::vector<ScrubEntry> list = scrubs_;
    for (const ScrubEntry& s : list) applyScrub(s.key, s.path, s.name, &s.tMs);
  }

  void setDeviceProfile(const Value& profile) override {
    if (bundle_ == nullptr) return;
    const Value p = profile.isObject() ? profile : ObjectMaker().finish();
    const Value* w = field(p, "width");
    const Value* h = field(p, "height");
    const auto positive = [](const Value* v) {
      return v != nullptr && v->isNumber() && std::isfinite(v->asNumber()) && v->asNumber() > 0;
    };
    if (!positive(w) || !positive(h)) {
      const Value* id = field(p, "id");
      emit("warning", nullptr,
           ObjectMaker()
               .set("code", text("device.invalid"))
               .set("message", text("Device profile " + toJson(id == nullptr ? Value::null() : *id) +
                                    " has no positive size; ignored"))
               .finish());
      return;
    }
    const Value prev = options_.deviceProfile;
    options_.deviceProfile = profile;
    const Value* pw = field(prev, "width");
    const Value* ph = field(prev, "height");
    const bool resized = pw == nullptr || ph == nullptr || !pw->sameAs(*w) || !ph->sameAs(*h);
    if (!sameField(prev, p, "id") || !sameField(prev, p, "class")) {
      const Value* id = field(p, "id");
      const Value* cls = field(p, "class");
      deviceValue_ = ObjectMaker()
                         .set("id", id == nullptr ? Value::null() : *id)
                         .set("class", cls == nullptr ? Value::null() : *cls)
                         .finish();
      refreshAll([](const std::string& d, DocInst*) { return depUnder(d, "device"); });
    }
    if (!resized) return;
    screenValue_ = ObjectMaker().set("width", *w).set("height", *h).finish();
    refreshAll([](const std::string& d, DocInst*) { return depUnder(d, "screen"); });
    relayoutRoot();
    reapplyScrubs();
  }

  /**
   * The device size changed: the stage, overlay backdrops and the root scene view take the new
   * size, and every top-level root is laid out again.
   */
  void relayoutRoot() {
    if (backend_ == nullptr) return;
    double w = 0;
    double h = 0;
    deviceSize(&w, &h);
    const Value size =
        ObjectMaker().set("width", Value::number(w)).set("height", Value::number(h)).finish();
    const Value update = ObjectMaker().set("size", size).finish();
    if (stageId_ >= 0) backend_->updateNode(stageId_, update);
    for (const auto& ov : overlays_) {
      if (ov->backdropId >= 0) backend_->updateNode(ov->backdropId, update);
    }
    if (rootView_.id >= 0) {
      backend_->updateNode(rootView_.id, update);
      markRedraw(nullptr);
    }
    for (NodeInst* root : topRoots()) {
      if (root->destroyed) continue;
      queueLayout(root);
      // An overlay's position (03 § 3.7) depends on the device size even if its box does not.
      updateMatrix(root);
    }
  }

  void reloadAsset(const Package& package, const std::string& id,
                   const std::string& kind) override {
    if (bundle_ == nullptr || backend_ == nullptr) return;
    if (id.empty() || (kind != "image" && kind != "font" && kind != "model" &&
                       kind != "environment" && kind != "data")) {
      error("asset.invalid", "reloadAsset needs an asset with an id, a kind and a url");
      return;
    }
    auto next = std::make_unique<Bundle>();
    std::string problem;
    if (!next->read(package, &problem, bundle_.get())) {
      error("asset.invalid", problem.empty() ? "the package is damaged" : problem);
      return;
    }
    swapBundle(std::move(next));
    // Data assets are read by the data model (P1 sequences), not by the backend.
    if (kind != "data") {
      requestAsset(id, kind);
    } else if (tables_.count(id) > 0) {
      tables_.erase(id);
      readTable(id);
      tableChanged(id);
    }
  }

  /** A CSV was read again after the data was built. */
  void tableChanged(const std::string& id) {
    if (design_) {
      rebuildData();
      refreshAll([](const std::string& d, DocInst*) { return isDataDep(d); });
      return;
    }
    // Play mode: phase 4 of the next step (05 § 5.3).
    if (std::find(tablesReady_.begin(), tablesReady_.end(), id) == tablesReady_.end()) {
      tablesReady_.push_back(id);
    }
  }

  /** Phase 4: sequences of CSVs read since the last step take their samples at `t`. */
  void applyTables() {
    if (tablesReady_.empty()) return;
    std::vector<std::string> ids;
    ids.swap(tablesReady_);
    for (const std::string& id : ids) {
      std::vector<DataWarning> warnings;
      const std::vector<DataChange> changes = model_.tableChanged(id, t_, warnings);
      for (const DataWarning& w : warnings) warnOnce(w.path, w.code, w.message);
      for (const DataChange& c : changes) dataWritten(c.path, c.previous, c.value, false);
    }
  }

  void previewClip(const std::string& nodePath, const std::string& clip) override {
    if (!design_) return;
    const auto it = byPath_.find(nodePath);
    if (it == byPath_.end() || it->second->destroyed || !it->second->model) return;
    NodeInst* n = it->second;
    const DurationOf dur = durationOf(n);
    n->model->clips.stop(nullptr, 0, t_, dur);
    if (!clip.empty()) {
      const Value* info = modelInfoOf(n);
      if (info != nullptr && namedIn(*info, "clips", clip) == nullptr) {
        warnOnce(n->path, "model.unknownClip", "The model has no clip \"" + clip + "\"");
      } else {
        ClipOptions options;
        options.loop = "loop";
        options.speed = 1;
        options.reverse = false;
        options.fadeMs = 0;
        options.clampWhenFinished = true;
        n->model->clips.play(clip, options, t_, dur);
      }
    }
    clipsChanged(n);
  }

  static bool vec3Of(const Value* v, Vec3* out) {
    if (v == nullptr || !v->isList() || v->size() != 3) return false;
    for (uint32_t i = 0; i < 3; i++) {
      const Value& c = v->item(i);
      if (!c.isNumber() || !std::isfinite(c.asNumber())) return false;
      (*out)[i] = c.asNumber();
    }
    return true;
  }

  Value editorCameraValue() const {
    if (!hasEditorCamera_) return Value::null();
    const EditorCamera& c = editorCamera_;
    const auto vec = [](const Vec3& v) {
      return listOf({Value::number(v[0]), Value::number(v[1]), Value::number(v[2])});
    };
    ObjectMaker out;
    out.set("position", vec(c.position)).set("target", vec(c.target)).set("fov", Value::number(c.fov));
    if (c.hasNear) out.set("near", Value::number(c.near));
    if (c.hasFar) out.set("far", Value::number(c.far));
    if (c.hasOrtho) out.set("orthoHeight", Value::number(c.orthoHeight));
    return out.finish();
  }

  void setEditorCamera(const Value& camera) override {
    if (!camera.isObject()) {
      hasEditorCamera_ = false;
    } else {
      EditorCamera c;
      if (!vec3Of(field(camera, "position"), &c.position) ||
          !vec3Of(field(camera, "target"), &c.target)) {
        return;
      }
      c.fov = math::min(179, math::max(1, finite3(fieldOr(camera, "fov"), 45)));
      const Value* near = field(camera, "near");
      if (near != nullptr && finite3(*near, 0) > 0) {
        c.hasNear = true;
        c.near = near->asNumber();
      }
      const Value* far = field(camera, "far");
      if (far != nullptr && finite3(*far, 0) > 0) {
        c.hasFar = true;
        c.far = far->asNumber();
      }
      const Value* ortho = field(camera, "orthoHeight");
      if (ortho != nullptr && ortho->isNumber() && std::isfinite(ortho->asNumber()) &&
          ortho->asNumber() > 0) {
        c.hasOrtho = true;
        c.orthoHeight = ortho->asNumber();
      }
      editorCamera_ = c;
      hasEditorCamera_ = true;
    }
    if (rootView_.id >= 0) rootView_.dirty = true;
  }

  static Value fieldOr(const Value& o, const char* key) {
    const Value* v = field(o, key);
    return v == nullptr ? Value() : *v;
  }

  void setEditorAids(const Value& aids) override {
    if (!aids.isObject()) return;
    const Value* grid = field(aids, "grid");
    const Value* axes = field(aids, "axes");
    if (grid != nullptr && grid->isBoolean()) editorGrid_ = grid->asBoolean();
    if (axes != nullptr && axes->isBoolean()) editorAxes_ = axes->asBoolean();
    if (rootView_.id >= 0) rootView_.dirty = true;
  }

  void setEditorLook(const Value& look) override {
    if (!look.isObject()) {
      editorLook_ = Value();
    } else {
      ObjectMaker next;
      const Value* tone = field(look, "toneMapping");
      if (tone != nullptr && tone->isString()) {
        const std::string t = utf8(*tone);
        if (t == "none" || t == "aces" || t == "agx" || t == "neutral") next.set("toneMapping", *tone);
      }
      const Value* exposure = field(look, "exposure");
      if (exposure != nullptr && exposure->isNumber() && std::isfinite(exposure->asNumber())) {
        next.set("exposure", *exposure);
      }
      const Value* bloom = field(look, "bloom");
      if (bloom != nullptr && !bloom->isNone()) {
        const Value b = bloomOf(*bloom);
        next.set("bloom", b.isNone() ? Value::null() : b);
      }
      editorLook_ = next.finish();
    }
    if (rootView_.id >= 0) rootView_.dirty = true;
  }

  Value getGridTracks(const std::string& nodePath) override {
    ensureLayout();
    const auto it = byPath_.find(nodePath);
    if (it == byPath_.end() || !it->second->hasBox || !isGrid(it->second) ||
        !it->second->hasGridTracks) {
      return Value::null();
    }
    NodeInst* n = it->second;
    const auto tracks = [](const std::vector<std::pair<double, double>>& list) {
      ListBuilder out(static_cast<uint32_t>(list.size()));
      for (const auto& t : list) {
        out.add(ObjectMaker()
                    .set("start", Value::number(t.first))
                    .set("size", Value::number(t.second))
                    .finish());
      }
      return out.finish();
    };
    return ObjectMaker()
        .set("columns", tracks(n->gridColumns))
        .set("rows", tracks(n->gridRows))
        .finish();
  }

  /** The guide node a node follows, with its outline and world transform. */
  bool guideOf(const std::string& nodePath, NodeInst** guide, const GuideLine** line,
               Matrix2D* world) {
    const auto it = byPath_.find(nodePath);
    if (it == byPath_.end()) return false;
    const Value& id = propValue(it->second, "guide");
    if (!id.isString()) return false;
    const auto g = byPath_.find(it->second->doc->path + "/" + utf8(id));
    if (g == byPath_.end()) return false;
    *guide = g->second;
    *line = outlineOf(g->second);
    return *line != nullptr && worldMatrix(g->second, world);
  }

  Value getGuide(const std::string& nodePath) override {
    ensureLayout();
    NodeInst* guide = nullptr;
    const GuideLine* line = nullptr;
    Matrix2D world = kIdentity;
    if (!guideOf(nodePath, &guide, &line, &world)) return Value::null();
    // The line as points, for drawing it in the editor; lines of a path are separate lists.
    std::vector<std::vector<std::pair<double, double>>> lines;
    const GuidePiece* last = nullptr;
    for (const GuidePiece& p : line->pieces) {
      if (last == nullptr || last->x1 != p.x0 || last->y1 != p.y0) lines.push_back({{p.x0, p.y0}});
      lines.back().push_back({p.x1, p.y1});
      last = &p;
    }
    ListBuilder out(static_cast<uint32_t>(lines.size()));
    for (const auto& l : lines) {
      ListBuilder points(static_cast<uint32_t>(l.size()));
      for (const auto& pt : l) {
        double x = 0;
        double y = 0;
        apply(world, pt.first, pt.second, &x, &y);
        points.add(listOf({Value::number(x), Value::number(y)}));
      }
      out.add(points.finish());
    }
    return ObjectMaker()
        .set("path", text(guide->path))
        .set("lines", out.finish())
        .set("closed", Value::boolean(line->closed))
        .set("length", Value::number(line->length))
        .finish();
  }

  double guideNearest(const std::string& nodePath, double px, double py) override {
    ensureLayout();
    NodeInst* guide = nullptr;
    const GuideLine* line = nullptr;
    Matrix2D world = kIdentity;
    Matrix2D back = kIdentity;
    if (!guideOf(nodePath, &guide, &line, &world) || !invert(world, &back)) return 0;
    double x = 0;
    double y = 0;
    apply(back, px, py, &x, &y);
    double best = std::numeric_limits<double>::infinity();
    double at = 0;
    for (const GuidePiece& p : line->pieces) {
      const double dx = p.x1 - p.x0;
      const double dy = p.y1 - p.y0;
      const double k =
          std::min(1.0, std::max(0.0, ((x - p.x0) * dx + (y - p.y0) * dy) / (dx * dx + dy * dy)));
      const double d = std::hypot(p.x0 + dx * k - x, p.y0 + dy * k - y);
      if (d < best - 1e-9) {
        best = d;
        at = p.at + p.length * k;
      }
    }
    return at / line->length;
  }

  Value stats() override {
    double bindings = 0;
    std::function<void(const Value&)> count = [&](const Value& v) {
      if (isBinding(v)) {
        bindings++;
      } else if (v.isObject()) {
        for (uint32_t i = 0; i < v.size(); i++) count(v.entry(i).value);
      }
    };
    forEachLive([&](NodeInst* n) {
      if (const Value* props = field(n->source, "props")) count(*props);
      if (n->docRoot && n->doc->host != nullptr && n->doc->host->type == "instance") {
        if (const Value* params = field(n->doc->host->source, "params")) count(*params);
      }
    });
    return ObjectMaker()
        .set("nodes", Value::number(static_cast<double>(byPath_.size())))
        .set("bindings", Value::number(bindings))
        .set("instances", Value::number(static_cast<double>(docsByPath_.size())))
        .finish();
  }

  Value nodeValues(const std::vector<std::string>& paths) override {
    ObjectMaker out;
    for (const std::string& p : paths) {
      const auto it = byPath_.find(p);
      if (it == byPath_.end()) continue;
      NodeInst* n = it->second;
      ObjectMaker props;
      for (size_t i = 0; i < n->info->defs.size() && i < n->values.size(); i++) {
        const Resolved& r = n->values[i];
        if (r.value.isNone()) continue;
        props.set(n->info->defs[i].name,
                  ObjectMaker().set("value", r.value).set("layer", text(layerName(r.layer))).finish());
      }
      out.set(p, props.finish());
    }
    return out.finish();
  }

  // ---------------------------------------------------------------------------------------------
  // Documents that change while it runs (08 § 8.3; create-player.ts `applyChange`)
  // ---------------------------------------------------------------------------------------------

  ApplyResult patchDoc(const std::string& id, const Value& ops) override {
    ApplyResult r;
    r.fallback = true;
    if (bundle_ == nullptr || !ops.isList() || ops.size() == 0) return r;
    const std::string kind = kindNameOf(bundle_->kindOf(id));
    if (kind != "screen" && kind != "component") return r;
    const Value* current = bundle_->get(id);
    if (current == nullptr) return r;
    const Value prev = *current;
    Value next = prev;
    for (uint32_t i = 0; i < ops.size(); i++) {
      if (!patchLiteralProp(next, ops.item(i), &next)) return r;
    }
    bundle_->replace(id, next);
    r.fallback = false;
    r.ok = true;
    docChanged(id, "hmicraft." + kind);
    if (design_ && id == rootDocId_) r.rebuilt = updateRootDoc(next, prev);
    reapplyScrubs();
    return r;
  }

  /** Whether `v` holds no object with `$bind`, `$t` or `$token` (the packer writes those so). */
  static bool plainLiteral(const Value& v, int depth = 0) {
    if (depth > 64) return false;
    if (v.isList()) {
      for (uint32_t i = 0; i < v.size(); i++) {
        if (!plainLiteral(v.item(i), depth + 1)) return false;
      }
    } else if (v.isObject()) {
      for (uint32_t i = 0; i < v.size(); i++) {
        const std::string key = utf8(v.entry(i).key);
        if (key == "$bind" || key == "$t" || key == "$token") return false;
        if (!plainLiteral(v.entry(i).value, depth + 1)) return false;
      }
    }
    return true;
  }

  /**
   * One JSON Patch op of `patchDoc` on `doc`: the path must lead from `root` through `children`
   * to a node's `props`, and what it puts there be a plain literal. False when it does not fit.
   */
  static bool patchLiteralProp(const Value& doc, const Value& op, Value* out) {
    const std::string kind = stringField(op, "op");
    if (kind != "add" && kind != "remove" && kind != "replace") return false;
    const std::string path = stringField(op, "path");
    std::vector<std::string> parts;
    if (path.empty() || path[0] != '/') return false;
    for (size_t at = 1;;) {
      const size_t end = path.find('/', at);
      std::string part = path.substr(at, end == std::string::npos ? std::string::npos : end - at);
      // RFC 6901: `~1` is `/`, `~0` is `~`.
      std::string decoded;
      for (size_t k = 0; k < part.size(); k++) {
        if (part[k] == '~' && k + 1 < part.size() && (part[k + 1] == '0' || part[k + 1] == '1')) {
          decoded += part[k + 1] == '0' ? '~' : '/';
          k++;
        } else {
          decoded += part[k];
        }
      }
      parts.push_back(decoded);
      if (end == std::string::npos) break;
      at = end + 1;
    }
    // root (children <n>)* props …
    size_t i = 0;
    if (parts.size() < 2 || parts[i++] != "root") return false;
    while (i + 1 < parts.size() && parts[i] == "children") i += 2;
    if (i >= parts.size() || parts[i] != "props") return false;
    // Inside a binding, a token or a translated text: the packer writes those.
    for (size_t k = i + 1; k < parts.size(); k++) {
      if (parts[k] == "$bind" || parts[k] == "$t" || parts[k] == "$token") return false;
    }
    const Value* value = field(op, "value");
    if (kind != "remove" && (value == nullptr || !plainLiteral(*value))) return false;
    return patchAt(doc, parts, 0, kind, kind == "remove" ? Value() : *value, out);
  }

  /** Index `part` of a list of `size` items; `-` (the end) and `size` itself only for `add`. */
  static bool listIndex(const std::string& part, uint32_t size, bool adding, uint32_t* out) {
    if (adding && part == "-") {
      *out = size;
      return true;
    }
    if (part.empty() || part.size() > 9 || (part.size() > 1 && part[0] == '0')) return false;
    uint32_t n = 0;
    for (const char c : part) {
      if (c < '0' || c > '9') return false;
      n = n * 10 + static_cast<uint32_t>(c - '0');
    }
    if (n > size || (n == size && !adding)) return false;
    *out = n;
    return true;
  }

  /** `op` at `parts[i…]` below `v`, as JSON Patch does it, with the rest of `v` kept as it is. */
  static bool patchAt(const Value& v, const std::vector<std::string>& parts, size_t i,
                      const std::string& op, const Value& value, Value* out) {
    const std::string& part = parts[i];
    const bool last = i + 1 == parts.size();
    if (v.isObject()) {
      int found = -1;
      for (uint32_t k = 0; k < v.size(); k++) {
        if (utf8(v.entry(k).key) == part) {
          found = static_cast<int>(k);
          break;
        }
      }
      Value child;
      if (!last) {
        if (found < 0 || !patchAt(v.entry(static_cast<uint32_t>(found)).value, parts, i + 1, op,
                                  value, &child)) {
          return false;
        }
      } else if (found < 0 && op != "add") {
        return false;
      }
      ObjectBuilder b;
      for (uint32_t k = 0; k < v.size(); k++) {
        if (static_cast<int>(k) != found) {
          b.set(v.entry(k).key, v.entry(k).value);
        } else if (!last) {
          b.set(v.entry(k).key, child);
        } else if (op != "remove") {
          b.set(v.entry(k).key, value);
        }
      }
      if (last && found < 0) b.set(text(part), value);
      *out = b.finish();
      return true;
    }
    if (v.isList()) {
      uint32_t at = 0;
      if (!listIndex(part, v.size(), last && op == "add", &at)) return false;
      Value child;
      if (!last && !patchAt(v.item(at), parts, i + 1, op, value, &child)) return false;
      ListBuilder b(v.size() + 1);
      for (uint32_t k = 0; k <= v.size(); k++) {
        if (k == at) {
          if (!last) b.add(child);
          else if (op != "remove") b.add(value);
          if (last && op == "add" && k < v.size()) b.add(v.item(k));
        } else if (k < v.size()) {
          b.add(v.item(k));
        }
      }
      *out = b.finish();
      return true;
    }
    return false;
  }

  ApplyResult applyDocChange(const Package& package, const std::string& op,
                             const std::string& id, const std::string& format) override {
    const ApplyResult r = applyChange(package, op, id, format);
    // 05 § 5.16: scrubbed animations show again on the changed documents.
    if (r.ok) reapplyScrubs();
    return r;
  }

  ApplyResult applyChange(const Package& package, const std::string& op, const std::string& id,
                          const std::string& format) {
    ApplyResult r;
    if (bundle_ == nullptr) {
      r.error = "No bundle loaded";
      return r;
    }
    auto next = std::make_unique<Bundle>();
    std::string problem;
    if (!next->read(package, &problem, bundle_.get())) {
      r.error = problem.empty() ? "the package is damaged" : problem;
      return r;
    }
    const bool project = id == stringField(bundle_->project(), "id");
    Value prev;
    if (project) {
      prev = bundle_->project();
    } else if (const Value* p = bundle_->get(id)) {
      prev = *p;
    }
    swapBundle(std::move(next));
    if (op == "remove") {
      if (project) {
        r.error = "The project document cannot be removed";
        return r;
      }
      docChanged(id, format);
      if (design_ && id == rootDocId_ && doc_ != nullptr) {
        teardownTree();
        error("doc.missing", "Root document \"" + id + "\" was removed");
      }
      r.ok = true;
      return r;
    }
    r.ok = true;
    if (project || format == "hmicraft.project") {
      // 08 § 8.3: a project change is a full restart.
      restart();
      r.rebuilt = true;
      return r;
    }
    docChanged(id, format);
    const Value* doc = bundle_->get(id);
    if (design_ && id == rootDocId_ && doc != nullptr) r.rebuilt = updateRootDoc(*doc, prev);
    return r;
  }

  /**
   * Reads from a new package of the same project (live changes). What was made of the earlier
   * one stays valid: texts and expressions keep their numbers. Data tables point into the
   * package: they point into the new one (the same CSVs; one that is gone fails).
   */
  void swapBundle(std::unique_ptr<Bundle> next) {
    bundle_ = std::move(next);
    ctx_.bundle = bundle_.get();
    ctx_.tokens = &bundle_->tokens();
    const Package& p = bundle_->package();
    for (auto& entry : tables_) {
      TableState& state = entry.second;
      if (state.status != TableState::kReady) continue;
      const PackageAsset* asset = nullptr;
      for (uint32_t i = 0; i < p.assetCount() && asset == nullptr; i++) {
        if (utf8(p.text(p.asset(i).id)) == entry.first) asset = &p.asset(i);
      }
      PackageData data;
      if (asset != nullptr && asset->kind == AssetKind::kData && asset->sectionCount > 0) {
        PackedCursor sections = asset->sections;
        if (p.data(sections.number(), &data) == PackageError::kNone &&
            data.columns == state.table.columns.size()) {
          state.table.rows = data.rows;
          for (uint32_t c = 0; c < data.columns; c++) state.table.values[c] = data.column(c);
          continue;
        }
      }
      state.status = TableState::kFailed;
      state.error = "the CSV file could not be read";
      state.table = DataTable();
    }
  }

  static bool sameField(const Value& a, const Value& b, const char* key) {
    const Value* x = a.isObject() ? field(a, key) : nullptr;
    const Value* y = b.isObject() ? field(b, key) : nullptr;
    if (x == nullptr || y == nullptr) return x == y;
    return x->identical(*y) || jsonEqual(*x, *y);
  }

  static std::string kindNameOf(DocKindOf kind) {
    return kind == DocKindOf::kScreen      ? "screen"
           : kind == DocKindOf::kComponent ? "component"
           : kind == DocKindOf::kScene     ? "scene"
                                           : "";
  }

  /** Updates what depends on a document that was set or removed (not the root document). */
  void docChanged(const std::string& id, const std::string& format) {
    if (format == "hmicraft.tokens" || format == "hmicraft.strings") {
      refreshContext();
      const bool tokens = format == "hmicraft.tokens";
      refreshAll([tokens](const std::string& d, DocInst*) {
        return d == (tokens ? kTokensDep : kStringsDep);
      });
      anim_.contextChanged();
      // Component root sizes (instance placeholders) may use tokens too.
      if (tokens) queuePlaceholderInstances(nullptr);
    } else if (format == "hmicraft.data") {
      rebuildData();
      refreshAll([](const std::string& d, DocInst*) { return isDataDep(d); });
    } else if (format == "hmicraft.component" || format == "hmicraft.screen" ||
               format == "hmicraft.scene3d") {
      updateHosts(id);
    }
  }

  /** Every live node: screens of the root navigator (or the root document), then overlays. */
  void forEachLive(const std::function<void(NodeInst*)>& fn) {
    std::function<void(NodeInst*)> visit;
    const auto visitNav = [&](Navigator* nav) {
      std::vector<std::shared_ptr<NavEntry>> all = nav->stack;
      all.insert(all.end(), nav->pending.begin(), nav->pending.end());
      std::vector<NodeInst*> seen;
      for (const auto& e : all) {
        NodeInst* r = e->doc->root;
        if (r == nullptr || r->destroyed ||
            std::find(seen.begin(), seen.end(), r) != seen.end()) {
          continue;
        }
        seen.push_back(r);
        visit(r);
      }
    };
    visit = [&](NodeInst* n) {
      fn(n);
      if (n->nav != nullptr) {
        visitNav(n->nav);
      } else {
        const std::vector<NodeInst*> kids = n->children;
        for (NodeInst* c : kids) visit(c);
      }
    };
    if (rootNav_ != nullptr) {
      visitNav(rootNav_);
    } else if (doc_ != nullptr && doc_->root != nullptr) {
      visit(doc_->root);
    }
    const auto overlays = overlays_;
    for (const auto& ov : overlays) {
      if (ov->doc->root != nullptr) visit(ov->doc->root);
    }
  }

  /** Queues layout of instance placeholders of a component (or all, for null). */
  void queuePlaceholderInstances(const std::string* componentId) {
    forEachLive([&](NodeInst* n) {
      if (n->type == "instance" && n->renderType == "placeholder" &&
          (componentId == nullptr || stringField(n->source, "component") == *componentId)) {
        queueLayout(n);
      }
    });
  }

  /** A component or screen document changed: every live instance of it updates (02 § 2.9). */
  void updateHosts(const std::string& id) {
    std::vector<NodeInst*> hosts;
    forEachLive([&](NodeInst* n) {
      if (kHostTypes.count(n->type) == 0) return;
      const HostTarget t = hostTarget(n);
      const bool live = n->renderType != "placeholder";
      bool shows = false;
      if (n->nav != nullptr) {
        for (const auto& e : n->nav->stack) shows = shows || e->doc->docId == id;
        for (const auto& e : n->nav->pending) shows = shows || e->doc->docId == id;
      } else {
        for (NodeInst* c : n->children) shows = shows || c->doc->docId == id;
      }
      if (t.id == id || (live && shows)) hosts.push_back(n);
    });
    for (NodeInst* n : hosts) {
      if (n->destroyed) continue;
      const HostTarget t = hostTarget(n);
      const bool live = n->renderType != "placeholder";
      if (n->nav != nullptr && live && t.status == "ok") {
        // A navigator node keeps its stack; its screens of that document are updated (08 § 8.3).
        updateNavDocs(n->nav, id);
        continue;
      }
      bool other = false;
      for (NodeInst* c : n->children) other = other || c->doc->docId != t.id;
      if (t.status != "ok" || !live || other) {
        replaceNode(n);
        continue;
      }
      const std::vector<NodeInst*> kids = n->children;
      for (NodeInst* c : kids) {
        if (!n->destroyed && !c->destroyed) updateHostedDoc(c->doc, *t.doc);
      }
    }
    // Play mode: screens on the root navigator, and overlays of that component.
    if (!design_ && rootNav_ != nullptr) updateNavDocs(rootNav_, id);
    const auto overlays = overlays_;
    for (const auto& ov : overlays) {
      if (ov->component == id) updateOverlayDoc(ov);
    }
    queuePlaceholderInstances(&id);
  }

  /** Applies a new version of a hosted document to one of its instances. */
  void updateHostedDoc(DocInst* doc, const Value& next) {
    NodeInst* host = doc->host;
    if (host == nullptr) return;
    updateDocInstance(doc, next, [this, host]() { replaceNode(host); });
  }

  /**
   * Applies a new version of a document to one of its instances. `rebuild` runs instead when the
   * root node's id or type changed.
   */
  void updateDocInstance(DocInst* doc, const Value& next, const std::function<void()>& rebuild) {
    NodeInst* root = doc->root;
    if (root == nullptr) return;
    const Value* src = field(next, "root");
    if (!isNodeLike(src) || stringField(*src, "id") != root->id ||
        stringField(*src, "type") != root->type) {
      rebuild();
      return;
    }
    const Value prev = doc->source;
    doc->source = next;
    applyDocFields(doc, prev, next, root, *src);
  }

  /** What `updateDocInstance` and `updateRootDoc` share once the root stays. */
  void applyDocFields(DocInst* doc, const Value& prev, const Value& next, NodeInst* root,
                      const Value& src) {
    if (!sameField(prev, next, "params") && computeParams(doc)) refreshParams(doc);
    if (!sameField(prev, next, "stateGroups")) {
      if (computeStates(doc, nullptr, true)) refreshStates(doc);
      // Overrides may have changed without a state change.
      statesChanged(doc, doc->states, true);
    }
    if (!sameField(prev, next, "designSize")) queueLayout(root);
    if (!root->destroyed) diffNode(root, src);
    // 08 § 8.3: running animations continue at the same local time with the new definition.
    anim_.docChanged(doc, !sameField(prev, next, "animations"));
  }

  /** Applies a new version of the root document (design mode). True if it was built again. */
  bool updateRootDoc(const Value& next, const Value& prev) {
    DocInst* doc = doc_;
    NodeInst* root = doc == nullptr ? nullptr : doc->root;
    const Value* src = field(next, "root");
    // The package keeps a document's kind, not its `format` field.
    if (doc == nullptr || root == nullptr || kindNameOf(bundle_->kindOf(rootDocId_)) != doc->kind ||
        !isNodeLike(src) || stringField(*src, "id") != root->id ||
        stringField(*src, "type") != root->type) {
      teardownTree();
      buildRoot();
      return true;
    }
    doc->source = next;
    applyDocFields(doc, prev, next, root, *src);
    return false;
  }

  /** Nodes with names came, went, moved or were renamed: `renewNames` at the next step. */
  void namesChanged(DocInst* doc) {
    doc->namesStale = true;
    namesStale_ = true;
  }

  /**
   * Looks the names of nodes up anew where they changed: the first of each name in tree order, as
   * in a document that was just built. What reads nodes is evaluated again, and the viewport of a
   * scene chooses its camera again (02 § 2.6.13).
   */
  void renewNames() {
    if (!namesStale_) return;
    namesStale_ = false;
    for (const auto& up : docs_) {
      DocInst* d = up.get();
      if (!d->namesStale) continue;
      d->namesStale = false;
      if (!d->alive || d->root == nullptr) continue;
      d->byName.clear();
      d->names.clear();
      nameNodes(d, d->root);
      touchViewport(d);
      propsGen_++;
      epoch_++;
    }
  }

  void nameNodes(DocInst* doc, NodeInst* n) {
    if (n->doc != doc) return;
    const Value* name = field(n->source, "name");
    if (name != nullptr && name->isString()) {
      const std::string nm = utf8(*name);
      if (doc->byName.emplace(nm, n).second) doc->names.push_back(nm);
    }
    for (NodeInst* c : n->children) nameNodes(doc, c);
  }

  /**
   * Updates a live node to a new version of its authored node (same id and type). Parts that
   * did not change are equal and skipped (today's logic: the same object).
   */
  void diffNode(NodeInst* n, const Value& src) {
    const Value old = n->source;
    if (old.identical(src) || jsonEqual(old, src)) return;
    n->source = src;
    if (!sameField(src, old, "name")) namesChanged(n->doc);
    if (!sameField(src, old, "props")) reresolve(n);
    if (n->destroyed) return;
    const Value* editor = field(src, "editor");
    const Value* hiddenField = editor == nullptr ? nullptr : field(*editor, "hidden");
    const bool hidden = hiddenField != nullptr && hiddenField->isBoolean() && hiddenField->asBoolean();
    if (hidden != n->editorHidden) {
      n->editorHidden = hidden;
      queueRender(n, false, true);
    }
    if (n->type == "instance" || n->type == "repeater" || n->type == "viewport3d") {
      const char* target = n->type == "instance"   ? "component"
                           : n->type == "repeater" ? "template"
                                                   : "scene";
      if (!sameField(src, old, target)) {
        replaceNode(n);
        return;
      }
      if (n->renderType != "placeholder") {
        if ((n->type == "instance" || n->type == "viewport3d") &&
            !sameField(src, old, "params")) {
          NodeInst* c = n->children.empty() ? nullptr : n->children[0];
          if (c != nullptr && computeParams(c->doc)) refreshParams(c->doc);
        } else if (n->type == "repeater" &&
                   (!sameField(src, old, "itemParams") || !sameField(src, old, "itemKey"))) {
          reconcileItems(n);
          const std::vector<NodeInst*> kids = n->children;
          for (NodeInst* c : kids) {
            if (!c->destroyed && computeParams(c->doc)) refreshParams(c->doc);
          }
        }
      }
    }
    if (n->renderType == "placeholder") {
      bool has = false;
      const std::string label = labelOf(n, &has);
      if (has != n->hasLabel || label != n->label) {
        n->label = label;
        n->hasLabel = has;
        queueRender(n, false, false);
      }
      if (!sameField(src, old, "component")) queueLayout(n);
    }
    if ((n->type == "group" ||
         (n->is3d && (kContainers3D.count(n->type) > 0 || n->renderType == "group3d"))) &&
        !sameField(src, old, "children")) {
      const Value* list = field(src, "children");
      reconcileChildren(n, list == nullptr ? Value() : *list);
    }
  }

  /**
   * Matches a group's new children list to its live children by node id (05 § 5.17 paths use
   * ids). Kept children are diffed, new ones built, missing ones destroyed; the drawing gets a
   * new children list only if it changed.
   */
  void reconcileChildren(NodeInst* n, const Value& list) {
    std::vector<Value> sources;
    for (uint32_t i = 0; list.isList() && i < list.size(); i++) {
      if (isNodeLike(&list.item(i))) sources.push_back(list.item(i));
    }
    const std::vector<NodeInst*> old = n->children;
    std::set<NodeInst*> used;
    std::map<std::string, NodeInst*> byId;
    bool indexed = false;
    std::vector<NodeInst*> next;
    for (size_t i = 0; i < sources.size(); i++) {
      const Value& src = sources[i];
      const std::string id = stringField(src, "id");
      NodeInst* cand = i < old.size() ? old[i] : nullptr;
      if (cand == nullptr || cand->id != id || used.count(cand) > 0) {
        if (!indexed) {
          indexed = true;
          for (NodeInst* k : old) byId.emplace(k->id, k);
        }
        const auto it = byId.find(id);
        cand = it == byId.end() ? nullptr : it->second;
      }
      if (cand != nullptr && used.count(cand) == 0 && cand->type == stringField(src, "type")) {
        used.insert(cand);
        diffNode(cand, src);
        // diffNode may rebuild a host in place: take the live node at its position.
        const auto live = byPath_.find(cand->path);
        NodeInst* now = live == byPath_.end() ? cand : live->second;
        if (now != cand) used.insert(now);
        next.push_back(now);
      } else {
        NodeInst* created = buildNode(src, n, n->depth + 1, n->doc);
        queueLayout(created);
        next.push_back(created);
      }
    }
    if (next == old) return;
    n->children = next;
    namesChanged(n->doc);
    if (backend_ != nullptr) {
      std::vector<int> ids;
      for (NodeInst* k : next) ids.push_back(k->renderId);
      backend_->setChildren(n->renderId, ids);
    }
    if (n->is3d) {
      // A changed scene tree draws again; tree order decides the default camera.
      markRedrawOf(n->doc);
      touchViewport(n->doc);
    }
    bool removed = false;
    for (NodeInst* k : old) {
      if (used.count(k) > 0 || k->destroyed) continue;
      destroyNode(k);
      removed = true;
    }
    // A stack lays out its children list; a hug group's size depends on its children. A grid
    // places its children in order (05 § 5.4.3): any change of the list re-lays it out.
    if (isStack(n) || isGrid(n) || (removed && sizedByChildren(*this, n))) queueLayout(n);
  }

  /** Applies a changed screen document to its instances on a navigator. */
  void updateNavDocs(Navigator* nav, const std::string& id) {
    const Value* next = bundle_->get(id);
    const std::vector<std::shared_ptr<NavEntry>> stack = nav->stack;
    for (const auto& e : stack) {
      if (e->doc->docId != id || !e->doc->alive) continue;
      if (next == nullptr || kindNameOf(bundle_->kindOf(id)) != e->doc->kind ||
          !isNodeLike(field(*next, "root"))) {
        dropEntry(nav, e);
        continue;
      }
      const Value src = *next;
      updateDocInstance(e->doc, src, [this, nav, e, src]() { rebuildEntry(nav, e, src); });
    }
  }

  /** Rebuilds a screen instance in place (same path and params) when its root node changed. */
  void rebuildEntry(Navigator* nav, const std::shared_ptr<NavEntry>& e, const Value& src) {
    const auto it = std::find(nav->stack.begin(), nav->stack.end(), e);
    if (it == nav->stack.end()) return;
    const int i = static_cast<int>(it - nav->stack.begin());
    std::shared_ptr<NavEntry> fresh =
        buildEntry(nav, e->doc->docId, e->doc->kind, src, i, e->doc->navParams);
    fresh->hasPushed = e->hasPushed;
    fresh->pushed = e->pushed;
    for (auto& s : nav->stack) {
      if (s == e) s = fresh;
    }
    if (nav->trans) finishTransition(nav, true);
    attachNav(nav);
    destroyEntry(nav, e, nullptr);
    if (fresh->doc->root != nullptr) queueLayout(fresh->doc->root);
  }

  /** A screen of a navigator whose document is gone (08 § 8.3). */
  void dropEntry(Navigator* nav, const std::shared_ptr<NavEntry>& e) {
    emit("warning", &e->doc->path,
         ObjectMaker()
             .set("code", text("nav.screenRemoved"))
             .set("message", text("Screen \"" + e->doc->docId +
                                  "\" was removed; it leaves the navigator \"" + nav->key + "\""))
             .finish());
    if (nav->trans) finishTransition(nav, true);
    nav->stack.erase(std::remove(nav->stack.begin(), nav->stack.end(), e), nav->stack.end());
    destroyEntry(nav, e, nullptr);
    if (!nav->stack.empty()) {
      NavEntry& top = *nav->stack.back();
      if (top.suspended) reactivate(top);
      attachNav(nav);
      return;
    }
    // An empty navigator starts over at its initial screen, if it still exists.
    if (nav->host != nullptr) {
      replaceNode(nav->host);
      return;
    }
    const std::string id = rootDocId_;
    const Value* src = id.empty() ? nullptr : bundle_->get(id);
    const std::string kind = src == nullptr ? std::string() : kindNameOf(bundle_->kindOf(id));
    if (src == nullptr || kind.empty() || !isNodeLike(field(*src, "root"))) {
      attachNav(nav);
      doc_ = nullptr;
      error("doc.missing", "Root document \"" + id + "\" not found");
      return;
    }
    nav->stack = {buildEntry(nav, id, kind, *src, 0, Value::null())};
    attachNav(nav);
  }

  /** An overlay whose component changed or was removed. */
  void updateOverlayDoc(const std::shared_ptr<OverlayInst>& ov) {
    const Value* next = bundle_->get(ov->component);
    if (next == nullptr || bundle_->kindOf(ov->component) != DocKindOf::kComponent ||
        !isNodeLike(field(*next, "root"))) {
      emit("warning", &ov->doc->path,
           ObjectMaker()
               .set("code", text("overlay.componentRemoved"))
               .set("message", text("Component \"" + ov->component +
                                    "\" was removed; the overlay \"" + ov->id + "\" is closed"))
               .finish());
      removeOverlay(ov);
      return;
    }
    const Value src = *next;
    updateDocInstance(ov->doc, src, [this, ov, src]() {
      DocInst* doc = newDoc(ov->component, "component", ov->doc->path, nullptr, src, nullptr);
      doc->navParams = ov->doc->navParams;
      doc->overlay = ov.get();
      NodeInst* old = ov->doc->root;
      ov->doc = doc;
      instantiate(doc, *field(src, "root"), nullptr);
      syncStage();
      if (old != nullptr && !old->destroyed) destroyNode(old);
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Steps (05 § 5.3)
  // ---------------------------------------------------------------------------------------------

  FrameStats designStep(double dtMs) {
    const double dt = std::isfinite(dtMs) ? std::min(kMaxDtMs, std::max(0.0, dtMs)) : 0;
    t_ += dt;
    // `time.now` is sampled once per step and changes once per second (06 § 6.4); design mode
    // does not stop it (05 § 5.16).
    const double now = sampleClock();
    const bool ticked = now != now_;
    now_ = now;
    renewNames();
    refreshNodeReaders();
    if (ticked && timeReaders_) refreshTimeReaders();
    // Clip previews (07 § 7.14) play in design mode.
    if (!clipModels_.empty()) advanceClips();
    // Transition previews (07 § 7.5, `previewStateTransition`).
    if (!transNodes_.empty()) advanceTransitions();
    return finishStep();
  }

  FrameStats finishStep() {
    ensureLayout();
    // 02 § 2.6.11 (P1): virtualized repeaters follow scrolling and layout.
    if (!virtualReps_.empty()) settleVirtual();
    // P1: the focus ring follows the focused node (Play mode).
    if (!design_) syncRing(focus_.focused());
    const int layoutNodes = layoutCount_;
    layoutCount_ = 0;
    const int renderUpdates = flushRender();
    flushRootView();
    // 05 § 5.12: `continuous` viewports draw every frame; `onDemand` ones when their scene changed.
    for (NodeInst* v : viewports_) {
      const Value* mode = v->sentViewport.isNone() ? nullptr : field(v->sentViewport, "renderMode");
      if (mode != nullptr && mode->isString() && utf8(*mode) == "continuous" && !inactive(v->doc)) {
        markRedraw(v);
      }
    }
    std::vector<int> redrawIds;
    std::vector<std::string> redrawPaths;
    for (const auto& r : redraw_) {
      redrawIds.push_back(r.first);
      redrawPaths.push_back(r.second);
    }
    redraw_.clear();
    if (backend_ != nullptr) backend_->render(redrawIds);
    // The values of this step become the "previous step" of the next (06 § 6.4).
    std::vector<NodeInst*> stale;
    stale.swap(staleNodes_);
    for (NodeInst* n : stale) {
      n->stale = false;
      n->prevValues.clear();
      dropProps(n);
    }
    FrameStats stats;
    stats.t = t_;
    stats.layoutNodes = layoutNodes;
    stats.renderUpdates = renderUpdates;
    stats.redraw3d = redrawPaths;
    return stats;
  }

  /** Phase 3: due timers, `wait` continuations and delayed calls, in (due, order). */
  void runScheduled() {
    if (scheduler_.size() == 0) return;
    const int passSeq = scheduler_.seq();
    for (;;) {
      std::shared_ptr<Scheduled> item = scheduler_.next(t_, passSeq);
      if (!item) return;
      if (item->kind == Scheduled::kCall) {
        item->run();
      } else if (item->kind == Scheduled::kWait) {
        runFrames(item->ctx, item->frames);
      } else if (item->doc != nullptr) {
        DocInst* doc = item->doc;
        const auto it = doc->timers.find(item->name);
        if (it == doc->timers.end() || it->second != item) continue;
        if (item->repeat) {
          auto again = std::make_shared<Scheduled>(*item);
          doc->timers[item->name] =
              scheduler_.add(item->due + item->delayMs, doc, again, item->seq);
        } else {
          doc->timers.erase(it);
        }
        docEvent(doc, "timer", ObjectMaker().set("name", text(item->name)).finish());
      }
    }
  }

  void restart() {
    teardownTree();
    inputQueue_.clear();
    scheduler_.clear();
    completions_.clear();
    input_.reset();
    focus_.reset();
    derived_.clear();
    derivedSeq_ = 0;
    hasModel_ = false;
    overrideQueue_.clear();
    writeQueue_.clear();
    pendingData_.clear();
    pendingAt_.clear();
    writtenPaths_.clear();
    timeMsDirty_ = false;
    actionCount_ = 0;
    runaway_ = false;
    stepEpoch_ = epoch_;
    readersEpoch_ = epoch_;
    transNodes_.clear();
    if (!design_) {
      t_ = 0;
      paused_ = false;
    }
    applyProjectSettings();
    rebuildData();
    counts_.clear();
    rootDocId_ =
        options_.rootDocId.empty() ? bundle_->projectString("startScreen") : options_.rootDocId;
    buildRoot();
  }

  FrameStats playStep(double dtMs, bool forced) {
    // Phase 1: time.
    const double dt = std::isfinite(dtMs) ? std::min(kMaxDtMs, std::max(0.0, dtMs)) : 0;
    const double scale = forced ? 1 : paused_ ? 0 : timeScale_;

    const double before = t_;
    t_ += dt * scale;
    stepDt_ = t_ - before;
    if (t_ != before && timeMsReaders_) timeMsDirty_ = true;
    const double now = sampleClock();
    if (now != now_) ticked_ = true;
    now_ = now;
    actionCount_ = 0;
    runaway_ = false;
    renewNames();
    stepEpoch_ = epoch_;
    // Phase 2: input, in arrival order (triggers run synchronously). Hit testing needs boxes.
    if (!inputQueue_.empty()) ensureLayout();
    input_.dropDead();
    focus_.dropDead();
    input_.checkLongPress();
    std::vector<Value> queue;
    queue.swap(inputQueue_);
    for (const Value& ev : queue) {
      const std::string type = stringField(ev, "type");
      if (type == "keyDown" || type == "keyUp") {
        const Value* repeat = field(ev, "repeat");
        const Value* shift = field(ev, "shiftKey");
        keyEvent(type, stringField(ev, "key"),
                 repeat != nullptr && repeat->isBoolean() && repeat->asBoolean(),
                 shift != nullptr && shift->isBoolean() && shift->asBoolean());
      } else {
        input_.handle(ev);
      }
    }
    input_.checkLongPress();
    // Phase 3: due timers, waits and completion events.
    runScheduled();
    // Phase 4: data simulation and overrides.
    updateData();
    // Phase 5: reactive update.
    reactive();
    // Phase 6: derived events, until settled.
    settle();
    // Phase 7: animations, prop transitions, scroll physics.
    if (anim_.size() > 0) anim_.advance();
    // glTF clip mixers (05 § 5.3 phase 7, 05 § 5.12).
    if (!clipModels_.empty()) advanceClips();
    if (!transNodes_.empty()) advanceTransitions();
    if (input_.animating()) input_.animate();
    // Orbit auto-rotation (02 § 2.14.3), after the transitions that may still move the camera.
    if (!viewports_.empty()) autoRotate();
    // Page transitions (05 § 5.8) and overlay transitions (03 § 3.7).
    const std::vector<Navigator*> running = runningNavs_;
    for (Navigator* nav : running) presentNav(nav, true);
    const std::vector<std::shared_ptr<OverlayInst>> ovs = overlays_;
    for (const auto& ov : ovs) {
      if (ov->state != "open") presentOverlay(ov, true);
    }
    // Awaited actions (P1) whose thing ended without a completion event.
    pollAwaits();
    // Completion events of this step wait for phase 3 of the next one.
    flushCompletions();
    return finishStep();
  }

  void updateData() {
    if (!hasModel_) return;
    applyTables();
    if (!overrideQueue_.empty()) {
      std::vector<std::pair<std::string, Value>> queue;
      queue.swap(overrideQueue_);
      for (const auto& o : queue) {
        Value before = model_.get(o.first);
        if (before.isNone()) before = Value::null();
        const std::string err = model_.setOverride(o.first, o.second);
        if (!err.empty()) {
          error("data.override", err, &o.first);
          continue;
        }
        Value after = model_.get(o.first);
        if (after.isNone()) after = Value::null();
        dataWritten(o.first, before, after);
      }
    }
    if (!writeQueue_.empty()) {
      std::vector<std::pair<std::string, Value>> queue;
      queue.swap(writeQueue_);
      for (const auto& w : queue) {
        Value before = model_.get(w.first);
        if (before.isNone()) before = Value::null();
        // The other player checked the write: this one has the same data fields.
        Value stored;
        if (!model_.write(w.first, SetDataOp::kSet, &w.second, &stored).empty()) continue;
        Value after = model_.get(w.first);
        if (after.isNone()) after = Value::null();
        dataWritten(w.first, before, after, false);
      }
    }
    applyFeedItems();
    if (simulateChanged_) {
      simulateChanged_ = false;
      can_.simulateAll(options_.simulate, &canOwn_);
      for (const DataChange& c : model_.simulate(options_.simulate, t_)) {
        dataWritten(c.path, c.previous, c.value, false);
      }
    }
    if (model_.hasSignals()) {
      for (const DataChange& c : model_.updateSignals(t_)) {
        dataWritten(c.path, c.previous, c.value, false);
      }
    }
    if (model_.hasSequences()) {
      for (const DataChange& c : model_.updateSequences(t_)) {
        dataWritten(c.path, c.previous, c.value, false);
      }
    }
    if (!can_.empty()) canStep();
  }

  /**
   * Phase 4, CAN (05 § 5.9.1): frames from elsewhere (feeds, the editor, a replay), then the
   * simulated bus, each decoded into its fields; last the values whose time limit is over.
   */
  void canStep() {
    std::vector<std::string> own;
    own.swap(canOwn_);
    for (const std::string& path : own) {
      canChange(path, [&]() { return model_.clearCan(path); });
    }
    std::vector<CanFrame> in;
    std::vector<Value> queued;
    queued.swap(canQueue_);
    if (feedHub_.size() > 0) {
      for (Value& v : feedHub_.takeCan()) queued.push_back(std::move(v));
    }
    for (const Value& v : queued) {
      CanFrame f;
      if (CanBus::frameOf(v, &f)) in.push_back(f);
      else warnOnce("data", "can.invalidFrame", "A CAN frame needs an id and hex data; ignored");
    }
    for (const CanFrame& f : can_.replayDue(t_)) in.push_back(f);
    for (const CanFrame& f : in) {
      can_.heard(f);
      can_.log(t_, 'i', f);
      applyCan(f);
    }
    if (!can_.active()) return;
    std::vector<DataWarning> warnings;
    const auto ownValue = [this](const std::string& path) { return model_.own(path); };
    for (const CanFrame& f : can_.due(t_, ownValue, warnings)) {
      can_.log(t_, 's', f);
      applyCan(f);
    }
    for (const DataWarning& w : warnings) warnOnce(w.path, w.code, w.message);
    for (const CanLoss& l : can_.lost(t_)) {
      canChange(l.path, [&]() { return model_.setCan(l.path, Value::null()); });
      if (!l.heard) continue;
      warnOnce("data." + l.source, "can.silent",
               "CAN message \"" + l.message + "\" did not come for " + numberText(l.timeoutMs) +
                   " ms: its fields have no value until it comes again");
    }
  }

  void applyCan(const CanFrame& frame) {
    for (const CanValue& v : can_.decode(frame, t_)) {
      canChange(v.path, [&]() { return model_.setCan(v.path, v.value); });
    }
  }

  /** Changes what the CAN bus gives a field (`change` answers if it did), and tells its readers. */
  template <class Change>
  void canChange(const std::string& path, const Change& change) {
    Value before = model_.get(path);
    if (before.isNone()) before = Value::null();
    if (!change()) return;
    Value after = model_.get(path);
    if (after.isNone()) after = Value::null();
    dataWritten(path, before, after, false);
  }

  /** Phase 4: values the feeds sent since the last step, as overrides (08 § 8.5). */
  void applyFeedItems() {
    if (feedHub_.size() == 0) return;
    for (const FeedItem& item : feedHub_.take()) {
      const std::string branch = "data." + item.source;
      if (item.path.compare(0, branch.size() + 1, branch + ".") != 0) {
        feedHub_.reject(item, "the path is outside " + branch);
        continue;
      }
      const Value before = model_.get(item.path);
      if (before.isNone()) {
        feedHub_.reject(item, "unknown path");
        continue;
      }
      std::string err;
      if (item.value.isNull()) {
        err = model_.setOverride(item.path, Value());
      } else {
        Value checked;
        err = model_.checkFeedValue(item.path, toValue(item.value), &checked);
        if (err.empty()) err = model_.setOverride(item.path, checked);
      }
      if (!err.empty()) {
        feedHub_.reject(item, err);
        continue;
      }
      Value after = model_.get(item.path);
      if (after.isNone()) after = Value::null();
      dataWritten(item.path, before, after, false);
    }
  }

  void dataWritten(const std::string& path, const Value& previous, const Value& value,
                   bool traced = true) {
    if (previous.identical(value)) return;
    writtenPaths_.push_back(path);
    const auto pending = pendingAt_.emplace(path, pendingData_.size());
    if (pending.second) pendingData_.push_back({path, previous, value});
    else pendingData_[pending.first->second].value = value;
    // Explicit writes only (`setData`, overrides): simulated signals would flood the trace.
    if (traced) {
      emit("data", &path, ObjectMaker().set("value", value).set("previous", previous).finish());
    }
  }

  /** Phase 5 (06 § 6.7): what depends on the data written, `time.ms` and node props. */
  void reactive() {
    if (ticked_) {
      ticked_ = false;
      if (timeReaders_) refreshTimeReaders();
    }
    std::vector<std::string> written;
    written.swap(writtenPaths_);
    const bool timeMs = timeMsDirty_;
    const bool node = nodeReaders_ && stepEpoch_ != readersEpoch_;
    if (written.empty() && !timeMs && !node) return;
    timeMsDirty_ = false;
    if (node) readersEpoch_ = stepEpoch_;
    // A dependency changed when it is a written path, lies above one or below one. Looked up as
    // views into the texts, without copies.
    std::set<std::string, std::less<>> exact(written.begin(), written.end());
    std::set<std::string_view, std::less<>> ancestors;
    for (const std::string& w : exact) {
      for (size_t i = w.find('.'); i != std::string::npos; i = w.find('.', i + 1)) {
        ancestors.insert(std::string_view(w).substr(0, i));
      }
      ancestors.insert(std::string_view(w));
    }
    const auto data = [&](const std::string& dep) {
      const std::string_view d(dep);
      if (ancestors.count(d) > 0) return true;
      for (size_t i = d.find('.'); i != std::string_view::npos; i = d.find('.', i + 1)) {
        if (exact.count(d.substr(0, i)) > 0) return true;
      }
      return false;
    };
    const bool anyData = !written.empty();
    const uint8_t mask = static_cast<uint8_t>((node ? kDepNode : 0) | (timeMs ? kDepTimeMs : 0) |
                                              (anyData ? kDepData : 0));
    refreshAll(
        [&](const std::string& d, DocInst*) {
          return (node && isNodeDep(d)) || (timeMs && isTimeMsDep(d)) ||
                 (anyData && isDataDep(d) && data(d));
        },
        nullptr, mask);
  }

  void queueDerived(const std::string& name, const Value& payload, NodeInst* node, DocInst* doc) {
    Derived d;
    d.rank = derivedRank(name);
    d.seq = derivedSeq_++;
    d.name = name;
    d.payload = payload;
    d.node = node;
    d.doc = doc;
    derived_.push_back(std::move(d));
  }

  std::vector<Derived> takeDerived() {
    for (const PendingData& p : pendingData_) {
      if (!p.previous.identical(p.value)) {
        queueDerived("dataChanged",
                     ObjectMaker()
                         .set("path", text(p.path))
                         .set("value", p.value)
                         .set("previous", p.previous)
                         .finish(),
                     nullptr, nullptr);
      }
    }
    pendingData_.clear();
    pendingAt_.clear();
    std::vector<Derived> batch;
    batch.swap(derived_);
    std::stable_sort(batch.begin(), batch.end(), [](const Derived& a, const Derived& b) {
      return a.rank != b.rank ? a.rank < b.rank : a.seq < b.seq;
    });
    return batch;
  }

  void settle() {
    for (int round = 0;; round++) {
      std::vector<Derived> batch = takeDerived();
      if (batch.empty()) return;
      if (round >= kSettleIterations) {
        derived_ = std::move(batch);
        emit("warning", nullptr,
             ObjectMaker()
                 .set("code", text("loop.unsettled"))
                 .set("message", text("update loop did not settle"))
                 .finish());
        return;
      }
      for (const Derived& ev : batch) dispatchDerived(ev);
      reactive();
    }
  }

  void dispatchDerived(const Derived& ev) {
    if (ev.node != nullptr) {
      bubble(ev.node, ev.name, ev.payload);
    } else if (ev.doc != nullptr) {
      if (ev.name == "created") ev.doc->createdPending = false;
      docEvent(ev.doc, ev.name, ev.payload);
    } else {
      broadcast(ev.name, ev.payload);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Events and triggers (03 § 3.1–3.2)
  // ---------------------------------------------------------------------------------------------

  Value eventDetail(const std::string& name, const Value& payload) {
    ObjectMaker d;
    d.set("name", text(name)).set("payload", payload);
    for (const char* k : {"group", "state", "value", "key"}) {
      if (const Value* v = field(payload, k)) d.set(k, *v);
    }
    return d.finish();
  }

  struct TriggerRun {
    bool handled = false;
    bool bubble = false;
  };

  TriggerRun runTriggers(DocInst* doc, NodeInst* node, const std::string& name,
                         const Value& payload, const std::function<void()>& onMatch) {
    TriggerRun out;
    const Value* raw = field(node != nullptr ? node->source : doc->source, "triggers");
    if (raw == nullptr || !raw->isList()) return out;
    const Value list = *raw;
    const std::string owner = node != nullptr ? node->path : doc->path;
    for (uint32_t i = 0; i < list.size(); i++) {
      const Value& tr = list.item(i);
      if (!tr.isObject() || !filtersMatch(tr, name, payload)) continue;
      const Value* when = field(tr, "when");
      if (when != nullptr && isExpression(*when)) {
        Scope scope;
        scope.doc = doc;
        scope.node = node;
        scope.owner = owner;
        scope.hasEvent = true;
        scope.event = payload;
        const EvalOutcome r =
            evaluate(expressionOf(*when), scope, "triggers." + std::to_string(i) + ".when", nullptr);
        if (!r.ok) {
          emit("error", &owner,
               ObjectMaker()
                   .set("code", text(r.code))
                   .set("message", text("Trigger " + std::to_string(i) + " (" + name +
                                        ") when: " + r.message))
                   .set("prop", text("triggers." + std::to_string(i) + ".when"))
                   .finish(),
               doc, node, true);
          continue;
        }
        if (!isTruthy(r.value)) continue;
      }
      if (!out.handled && onMatch) onMatch();
      out.handled = true;
      const Value* b = field(tr, "bubble");
      if (b != nullptr && b->isBoolean() && b->asBoolean()) out.bubble = true;
      emit("trigger", &owner,
           ObjectMaker().set("name", text(name)).set("index", Value::number(i)).finish());
      ActionContext ctx;
      ctx.doc = doc;
      ctx.node = node;
      ctx.event = payload;
      ctx.owner = owner;
      ctx.trigger = static_cast<int>(i);
      const Value* actions = field(tr, "do");
      if (actions != nullptr && actions->isList()) {
        std::vector<ActionFrame> frames{{*actions, 0, "triggers." + std::to_string(i) + ".do"}};
        runFrames(ctx, frames);
      }
      if ((node != nullptr && node->destroyed) || !doc->alive) break;
    }
    return out;
  }

  void bubble(NodeInst* start, const std::string& name, const Value& payload) {
    if (start->destroyed) return;
    emit("event", &start->path, eventDetail(name, payload));
    Value ev = payload;
    for (NodeInst* n = start; n != nullptr && !n->destroyed;) {
      const TriggerRun r = runTriggers(n->doc, n, name, ev, nullptr);
      if (r.handled && !r.bubble) return;
      NodeInst* p = n->parent;
      if (p != nullptr && n->docRoot && p->type == "repeater" && n->doc->hasItem) {
        ev = withField(withField(ev, "item", n->doc->item.item), "index",
                       Value::number(n->doc->item.index));
      }
      n = p;
    }
  }

  void docEvent(DocInst* doc, const std::string& name, const Value& payload) {
    if (!doc->alive) return;
    runTriggers(doc, nullptr, name, payload,
                [&]() { emit("event", &doc->path, eventDetail(name, payload)); });
  }

  void broadcast(const std::string& name, const Value& payload) {
    bool traced = false;
    const auto trace = [&]() {
      if (traced) return;
      traced = true;
      emit("event", nullptr, eventDetail(name, payload));
    };
    for (DocInst* doc : docOrder()) {
      if (doc->alive) runTriggers(doc, nullptr, name, payload, trace);
    }
  }

  /** `keyDown`/`keyUp` (05 § 5.7.4): every matching trigger of every active instance runs. */
  void keyEvent(const std::string& name, const std::string& key, bool repeat, bool shift) {
    const Value payload =
        ObjectMaker().set("key", text(key)).set("repeat", Value::boolean(repeat)).finish();
    bool matched = false;
    for (DocInst* doc : keyOrder()) {
      if (!doc->alive) continue;
      const TriggerRun r = runTriggers(doc, nullptr, name, payload, [&]() {
        if (!matched) emit("event", nullptr, eventDetail(name, payload));
        matched = true;
      });
      if (r.handled) matched = true;
    }
    if (name != "keyDown" || matched) return;
    if (key == "Escape" || key == "GoBack") {
      if (!repeat) hardwareBack();
      return;
    }
    const std::string move = focusKey(key, shift);
    if (move == "activate") {
      if (!repeat) focus_.activate();
    } else if (!move.empty()) {
      focus_.move(move == "next");
      if (NodeInst* f = focus_.focused()) input_.reveal(f);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Actions (03 § 3.3, 05 § 5.13)
  // ---------------------------------------------------------------------------------------------

  bool admit(const ActionContext& ctx) {
    if (runaway_) return false;
    actionCount_++;
    if (actionCount_ <= kMaxActionsPerStep) return true;
    runaway_ = true;
    emit("error", &ctx.owner,
         ObjectMaker()
             .set("code", text("action.runaway"))
             .set("message", text("More than " + std::to_string(kMaxActionsPerStep) +
                                  " actions in one step; the rest are dropped"))
             .finish(),
         ctx.doc, ctx.node, true);
    return false;
  }

  void runFrames(const ActionContext& ctx, std::vector<ActionFrame>& frames) {
    while (!frames.empty()) {
      ActionFrame& f = frames.back();
      if (f.index >= f.list.size()) {
        frames.pop_back();
        continue;
      }
      const uint32_t i = f.index++;
      const Value a = f.list.item(i);
      const std::string site = f.site + "." + std::to_string(i);
      if (!a.isObject()) continue;
      const Value* disabled = field(a, "disabled");
      if (disabled != nullptr && disabled->isBoolean() && disabled->asBoolean()) continue;
      if (!admit(ctx)) return;
      const std::string name = stringField(a, "action");
      emit("action", &ctx.owner,
           ObjectMaker().set("name", text(name)).set("site", text(site)).finish());
      ActionFail failure;
      if (name == "wait") {
        double ms = 0;
        failure = waitMs(ctx, a, site, &ms);
        if (!failure.failed) {
          auto item = std::make_shared<Scheduled>();
          item->kind = Scheduled::kWait;
          item->ctx = ctx;
          item->frames = frames;
          scheduler_.add(t_ + ms, ctx.doc, item);
          return;
        }
      } else if (name == "if") {
        bool ok = false;
        failure = condition(ctx, field(a, "when"), site + ".when", &ok);
        if (!failure.failed) {
          const Value* sub = field(a, ok ? "then" : "else");
          if (sub != nullptr && sub->isList()) {
            frames.push_back({*sub, 0, site + (ok ? ".then" : ".else")});
          }
          continue;
        }
      } else {
        Awaited started;
        failure = perform(ctx, a, site, &started);
        const Value* awaitField = field(a, "await");
        // P1 `await` (03 § 3.3): the rest of the list waits until what the action started is over.
        if (!failure.failed && started.key != nullptr && awaitField != nullptr &&
            awaitField->isBoolean() && awaitField->asBoolean()) {
          holdAwait(ctx, frames, started);
          return;
        }
      }
      if (failure.failed) actionFailed(ctx, name, site, failure);
    }
  }

  ActionFail waitMs(const ActionContext& ctx, const Value& a, const std::string& site, double* out) {
    const Value* msField = field(a, "ms");
    Value v;
    ActionFail f = arg(ctx, msField == nullptr ? Value() : *msField, site + ".ms", "number", &v);
    if (f.failed) return f;
    if (!v.isNumber()) return fail("\"ms\" must be a number", "action.invalid");
    *out = std::max(0.0, v.asNumber());
    return {};
  }

  ActionFail condition(const ActionContext& ctx, const Value* source, const std::string& site,
                       bool* out) {
    if (source == nullptr || !isExpression(*source)) {
      return fail("\"when\" must be an expression", "action.invalid");
    }
    const EvalOutcome r = evaluate(expressionOf(*source), actionScope(ctx), site, nullptr);
    if (!r.ok) return fail(r.message, r.code);
    *out = isTruthy(r.value);
    return {};
  }

  void actionFailed(const ActionContext& ctx, const std::string& action, const std::string& site,
                    const ActionFail& e) {
    emit("error", &ctx.owner,
         ObjectMaker()
             .set("code", text(e.code))
             .set("message", text((action.empty() ? std::string("Action") : action) +
                                  " failed (trigger " + std::to_string(ctx.trigger) + ", " + site +
                                  "): " + e.message))
             .set("prop", text(site))
             .finish(),
         ctx.doc, ctx.node, true);
  }

  Scope actionScope(const ActionContext& ctx) {
    Scope s;
    s.doc = ctx.doc;
    s.node = ctx.node;
    s.owner = ctx.owner;
    s.hasEvent = true;
    s.event = ctx.event;
    return s;
  }

  /** An action argument (03 § 3.3): a literal, `$token`, `$t` or `$bind`, of a type or any. */
  ActionFail arg(const ActionContext& ctx, const Value& value, const std::string& site,
                 const char* type, Value* out) {
    const Scope scope = actionScope(ctx);
    std::string t = type == nullptr ? std::string() : type;
    if (type == nullptr) {
      if (isBinding(value)) {
        const EvalOutcome r = evaluate(expressionOf(value), scope, site, nullptr);
        if (r.ok) {
          *out = r.value;
          return {};
        }
        if (const Value* fb = field(value, "fallback")) {
          *out = toValue(*fb);
          return {};
        }
        return fail(r.message, r.code);
      }
      if (isTokenRef(value)) {
        Value v;
        const std::string name = stringField(value, "$token");
        if (resolveToken(bundle_->tokens(), name, theme_, &v) != TokenFailure::kNone) {
          return fail("Unknown token \"" + name + "\"", "token.missing");
        }
        *out = toValue(v);
        return {};
      }
      if (!isTranslated(value)) {
        *out = toValue(value);
        return {};
      }
      t = "string";
    }
    PropDef def;
    def.name = site;
    def.type = t;
    def.nullable = true;
    def.def = Value::null();
    def.target = targetOf(t, true, Value(), std::string(), &def.knownType);
    ResolveContext c = ctx_;
    c.bind = [&](int ref, const std::string& s) { return evaluate(ref, scope, s, nullptr); };
    const ValueResolution r = resolveValue(def, value, c);
    if (!r.errors.empty()) return fail(r.errors[0].message, r.errors[0].code);
    if (r.value.isNone()) {
      return fail(r.warnings.empty() ? "Invalid " + t + " value" : r.warnings[0].message,
                  "action.invalidValue");
    }
    *out = toValue(r.value);
    return {};
  }

  /** A string argument that must not be empty. */
  ActionFail strArg(const ActionContext& ctx, const Value& a, const char* key,
                    const std::string& site, std::string* out) {
    const Value* v = field(a, key);
    if (v == nullptr) return fail(std::string("Missing \"") + key + "\"", "action.invalid");
    Value s;
    ActionFail f = arg(ctx, *v, site + "." + key, "string", &s);
    if (f.failed) return f;
    if (!s.isString() || s.asText().empty()) {
      return fail(std::string("\"") + key + "\" must be a non-empty string", "action.invalid");
    }
    *out = utf8(s);
    return {};
  }

  ActionFail perform(const ActionContext& ctx, const Value& a, const std::string& site,
                     Awaited* started) {
    const std::string action = stringField(a, "action");
    if (action == "navigate") return navigateAction(ctx, a, site, started);
    if (action == "back") return backAction(ctx, a);
    if (action == "openOverlay") return openOverlayAction(ctx, a, site, started);
    if (action == "closeOverlay") return closeOverlayAction(ctx, a, site);
    if (action == "playClip" || action == "stopClip") return clipAction(ctx, a, site, started);
    if (action == "setData") {
      const Value* rawPath = field(a, "path");
      std::string path;
      if (rawPath != nullptr && rawPath->isString()) {
        path = utf8(*rawPath);
      } else {
        Value p;
        ActionFail f = arg(ctx, rawPath == nullptr ? Value() : *rawPath, site + ".path", "string", &p);
        if (f.failed) return f;
        path = p.isString() ? utf8(p) : std::string();
      }
      if (path.empty()) return fail("setData needs a data path", "action.invalid");
      const Value* opField = field(a, "op");
      const std::string op = opField == nullptr ? "set" : opField->isString() ? utf8(*opField) : "?";
      SetDataOp kind;
      if (op == "set") kind = SetDataOp::kSet;
      else if (op == "increment") kind = SetDataOp::kIncrement;
      else if (op == "toggle") kind = SetDataOp::kToggle;
      else if (op == "push") kind = SetDataOp::kPush;
      else if (op == "removeAt") kind = SetDataOp::kRemoveAt;
      else return fail("Unknown setData op " + (opField == nullptr ? std::string("undefined") : toJson(*opField)), "action.invalid");
      Value value;
      bool hasValue = false;
      if (const Value* v = field(a, "value")) {
        ActionFail f = arg(ctx, *v, site + ".value", nullptr, &value);
        if (f.failed) return f;
        hasValue = true;
      }
      return setData(path, kind, hasValue ? &value : nullptr);
    }
    if (action == "setState" || action == "cycleState") {
      DocInst* doc = nullptr;
      ActionFail f = docAt(ctx, field(a, "target"), &doc);
      if (f.failed) return f;
      const Value* group = field(a, "group");
      if (group == nullptr || !group->isString() || group->asText().empty()) {
        return fail("Missing \"group\"", "action.invalid");
      }
      if (action == "setState") {
        std::string state;
        f = strArg(ctx, a, "state", site, &state);
        if (f.failed) return f;
        return setState(doc, utf8(*group), &state, false);
      }
      bool reverse = false;
      if (const Value* r = field(a, "reverse")) {
        Value v;
        f = arg(ctx, *r, site + ".reverse", "boolean", &v);
        if (f.failed) return f;
        reverse = v.isBoolean() && v.asBoolean();
      }
      return setState(doc, utf8(*group), nullptr, reverse);
    }
    if (action == "setProperty" || action == "resetProperty") {
      NodeInst* node = nullptr;
      ActionFail f = nodeAt(ctx, field(a, "target"), &node);
      if (f.failed) return f;
      const Value* value = field(a, "value");
      if (action == "setProperty" && value == nullptr) {
        return fail("Missing \"value\"", "action.invalid");
      }
      const Value* prop = field(a, "prop");
      if (prop == nullptr || !prop->isString() || prop->asText().empty()) {
        return fail("Missing \"prop\"", "action.invalid");
      }
      const Value* transition = field(a, "transition");
      const Value tr = transition == nullptr ? Value() : *transition;
      if (action == "setProperty") return setProperty(ctx, node, utf8(*prop), *value, tr, site);
      return resetProperty(node, utf8(*prop), tr);
    }
    if (action == "startTimer") {
      const Value* d = field(a, "delayMs");
      Value delay;
      ActionFail f = arg(ctx, d == nullptr ? Value() : *d, site + ".delayMs", "number", &delay);
      if (f.failed) return f;
      if (!delay.isNumber()) return fail("delayMs must be a number", "action.invalid");
      const Value* name = field(a, "name");
      if (name == nullptr || !name->isString() || name->asText().empty()) {
        return fail("Missing \"name\"", "action.invalid");
      }
      const Value* repeat = field(a, "repeat");
      return startTimer(ctx.doc, utf8(*name), std::max(0.0, delay.asNumber()),
                        repeat != nullptr && repeat->isBoolean() && repeat->asBoolean());
    }
    if (action == "stopTimer") {
      const Value* name = field(a, "name");
      if (name == nullptr || !name->isString() || name->asText().empty()) {
        return fail("Missing \"name\"", "action.invalid");
      }
      const auto it = ctx.doc->timers.find(utf8(*name));
      if (it != ctx.doc->timers.end()) {
        it->second->cancelled = true;
        ctx.doc->timers.erase(it);
      }
      return {};
    }
    if (action == "emit") {
      const Value* event = field(a, "event");
      if (event == nullptr || !event->isString() || event->asText().empty()) {
        return fail("Missing \"event\"", "action.invalid");
      }
      const Value* args = field(a, "args");
      return emitEvent(ctx, utf8(*event), args == nullptr ? Value() : *args, site);
    }
    if (action == "playAnimation" || action == "stopAnimation" || action == "pauseAnimation" ||
        action == "resumeAnimation") {
      return animation(ctx, a, site, started);
    }
    if (action == "focus") {
      NodeInst* node = nullptr;
      ActionFail f = nodeAt(ctx, field(a, "target"), &node);
      if (f.failed) return f;
      return focusNode(node);
    }
    if (action == "setTheme" || action == "setLocale") {

      std::string v;
      ActionFail f = strArg(ctx, a, action == "setTheme" ? "theme" : "locale", site, &v);
      if (f.failed) return f;
      if (action == "setTheme") changeTheme(v);
      else changeLocale(v);
      return {};
    }
    if (action == "log") {
      std::string message;
      if (const Value* m = field(a, "message")) {
        Value v;
        ActionFail f = arg(ctx, *m, site + ".message", "string", &v);
        if (f.failed) return f;
        message = v.isString() ? utf8(v) : std::string();
      }
      const Value* level = field(a, "level");
      const bool warn = level != nullptr && level->isString() && utf8(*level) == "warn";
      log1(warn ? "warn" : "info", message, &ctx.owner, ctx.doc, ctx.node, true);
      return {};
    }
    const Value* name = field(a, "action");
    return fail("Unknown action " + (name == nullptr ? std::string("undefined") : toJson(*name)),
                "action.unknown");
  }

  ActionFail docAt(const ActionContext& ctx, const Value* target, DocInst** out) {
    if (target == nullptr) {
      *out = ctx.doc;
      return {};
    }
    if (target->isString()) {
      const auto it = docsByPath_.find(ctx.doc->path + "/" + utf8(*target));
      if (it != docsByPath_.end()) {
        *out = it->second;
        return {};
      }
    }
    return fail("No instance at target " + toJson(*target), "action.target");
  }

  ActionFail nodeAt(const ActionContext& ctx, const Value* target, NodeInst** out) {
    if (target != nullptr && target->isString()) {
      const auto it = byPath_.find(ctx.doc->path + "/" + utf8(*target));
      if (it != byPath_.end() && !it->second->destroyed) {
        *out = it->second;
        return {};
      }
    }
    return fail("No node at target " +
                    (target == nullptr ? std::string("undefined") : toJson(*target)),
                "action.target");
  }

  ActionFail setState(DocInst* doc, const std::string& group, const std::string* state,
                      bool reverse) {
    GroupDef g;
    if (!findGroup(doc->source, group, &g)) {
      return fail("Unknown state group \"" + group + "\"", "state.unknownGroup");
    }
    if (g.automatic) {
      // 03 § 3.3: ignored, with a warning.
      emit("warning", &doc->path,
           ObjectMaker()
               .set("code", text("state.automatic"))
               .set("message", text("State group \"" + group +
                                    "\" is automatic; setState/cycleState is ignored"))
               .finish());
      return {};
    }
    const Value* cur = field(doc->states, group);
    const std::string current = cur != nullptr && cur->isString() ? utf8(*cur) : g.initial;
    const std::string next = state != nullptr ? *state : cycled(g, current, reverse);
    if (std::find(g.states.begin(), g.states.end(), next) == g.states.end()) {
      return fail("Unknown state \"" + next + "\" in group \"" + group + "\"", "state.unknown");
    }
    // 05 § 5.5 step 6: repeats do nothing.
    if (next == current) return {};
    const Value prev = doc->states;
    doc->states = withField(prev, group, text(next));
    statesChanged(doc, prev, false);
    refreshStates(doc);
    return {};
  }

  /** The cause of a `setProperty`/`resetProperty` with an optional `transition`. */
  static Cause propCause(const std::string& prop, const Value& transition) {
    if (!transition.isObject()) return nullptr;
    const TransitionSpec spec = transitionSpec(transition);
    return [prop, spec](const std::string& p, TransitionSpec* out) {
      if (p != prop) return false;
      *out = spec;
      return true;
    };
  }

  ActionFail setProperty(const ActionContext& ctx, NodeInst* node, const std::string& prop,
                         const Value& value, const Value& transition, const std::string& site) {
    const int i = propIndex(node, prop);
    if (i < 0) {
      return fail("\"" + prop + "\" is not a prop of a " + node->type + " node",
                  "action.unknownProp");
    }
    PropDef def = node->info->defs[static_cast<size_t>(i)];
    def.name = site + ".value";
    const Scope scope = actionScope(ctx);
    ResolveContext c = ctx_;
    c.bind = [this, &scope](int ref, const std::string& s) {
      return evaluate(ref, scope, s, nullptr);
    };
    // 03 § 3.3: the value is evaluated once; L2 holds the literal.
    const ValueResolution r = resolveValue(def, value, c);
    if (!r.errors.empty()) return fail(r.errors[0].message, r.errors[0].code);
    if (r.value.isNone()) {
      return fail(r.warnings.empty() ? "Invalid value for " + node->info->defs[static_cast<size_t>(i)].type +
                                           " prop \"" + prop + "\""
                                     : r.warnings[0].message,
                  "action.invalidValue");
    }
    node->runtime[i] = r.value;
    // 02 § 2.14.3: writing a prop the orbit holds lets the orbit go.
    if (orbitHolds(node, i)) releaseOrbit(node);
    recompose(node, propCause(prop, transition));
    return {};
  }

  ActionFail resetProperty(NodeInst* node, const std::string& prop, const Value& transition) {
    const int i = propIndex(node, prop);
    if (i < 0) {
      return fail("\"" + prop + "\" is not a prop of a " + node->type + " node",
                  "action.unknownProp");
    }
    // 02 § 2.14.3: resetting a prop the orbit holds lets the orbit go (the camera returns to its
    // target, with the transition if one is given).
    const bool held = orbitHolds(node, i);
    if (held) releaseOrbit(node);
    if (!held && node->runtime.count(i) == 0) return {};
    node->runtime.erase(i);
    recompose(node, propCause(prop, transition));
    return {};
  }

  ActionFail startTimer(DocInst* doc, const std::string& name, double delayMs, bool repeat) {
    if (repeat && delayMs <= 0) {
      return fail("A repeating timer needs delayMs > 0", "action.invalid");
    }
    const auto running = doc->timers.find(name);
    if (running != doc->timers.end()) running->second->cancelled = true;
    auto item = std::make_shared<Scheduled>();
    item->kind = Scheduled::kTimer;
    item->name = name;
    item->delayMs = delayMs;
    item->repeat = repeat;
    doc->timers[name] = scheduler_.add(t_ + delayMs, doc, item);
    return {};
  }

  /** `emit` (03 § 3.2): a custom event of a component, raised at its instance node. */
  ActionFail emitEvent(const ActionContext& ctx, const std::string& event, const Value& args,
                       const std::string& site) {
    DocInst* doc = ctx.doc;
    const Value* events = field(doc->source, "events");
    const Value empty = ObjectMaker().finish();
    const Value* decl = nullptr;
    for (uint32_t i = 0; events != nullptr && events->isList() && i < events->size(); i++) {
      const Value& e = events->item(i);
      if (!e.isObject() || !isString(field(e, "name")) || stringField(e, "name") != event) continue;
      const Value* a = field(e, "args");
      decl = a != nullptr && a->isObject() ? a : &empty;
      break;
    }
    if (decl == nullptr) {
      return fail("\"" + event + "\" is not an event of " + doc->docId, "emit.undeclared");
    }
    NodeInst* host = doc->host;
    // An overlay's component has no instance node to raise the event on: it reports through
    // `closeOverlay` results (`overlayClosed`), so the event has no listener and is dropped.
    if (host == nullptr && doc->overlay != nullptr) return {};
    if (host == nullptr) {
      return fail(doc->docId + " is not placed in another document", "emit.noHost");
    }
    ObjectMaker payload;
    for (uint32_t i = 0; i < decl->size(); i++) {
      const std::string name = utf8(decl->entry(i).key);
      const Value& d = decl->entry(i).value;
      const Value* supplied = args.isObject() ? field(args, name) : nullptr;
      if (supplied == nullptr) {
        emit("warning", &ctx.owner,
             ObjectMaker()
                 .set("code", text("emit.missingArg"))
                 .set("message", text("emit " + event + ": missing arg \"" + name + "\""))
                 .finish(),
             ctx.doc, ctx.node, true);
        payload.set(name, Value::null());
        continue;
      }
      const std::string type = stringField(d, "type");
      Value v;
      ActionFail f = arg(ctx, *supplied, site + ".args." + name,
                         isString(field(d, "type")) ? type.c_str() : nullptr, &v);
      if (f.failed) return f;
      payload.set(name, v);
    }
    // 03 § 3.2: custom events start at the instance node in the parent document.
    if (host->type == "repeater" && doc->hasItem) {
      payload.set("item", doc->item.item);
      payload.set("index", Value::number(doc->item.index));
    }
    queueDerived(event, payload.finish(), host, nullptr);
    return {};
  }

  ActionFail setData(const std::string& path, SetDataOp op, const Value* value) {

    if (!hasModel_) return fail("No data in design mode", "data.write");
    Value before = model_.get(path);
    if (before.isNone()) before = Value::null();
    Value written;
    const std::string err = model_.write(path, op, value, &written);
    if (!err.empty()) return fail(err, "data.write");
    Value after = model_.get(path);
    if (after.isNone()) after = Value::null();
    dataWritten(path, before, after);
    // 08 § 8.5: feeds with `sendWrites` get the written value.
    if (feedHub_.size() > 0) feedHub_.write(path, written);
    for (auto& fn : writeListeners_) fn(path, written);
    // 05 § 5.9.1: a field that reads a CAN signal sends its message.
    if (can_.active()) {
      CanFrame frame;
      std::vector<DataWarning> warnings;
      // A field of the message without a value goes out as its own one, not as 0.
      const auto current = [this](const std::string& p) {
        const Value v = model_.get(p);
        return v.isNull() ? model_.own(p) : v;
      };
      if (can_.written(path, t_, current, &frame, warnings)) {
        can_.log(t_, 'o', frame);
        const Value v = CanBus::frameValue(frame);
        if (feedHub_.size() > 0) feedHub_.writeCan(can_.sourceOf(frame), v);
        for (auto& fn : canListeners_) fn(v);
      }
      for (const DataWarning& w : warnings) warnOnce(w.path, w.code, w.message);
    }
    return {};
  }

  // ---------------------------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------------------------

  struct PendingData {
    std::string path;
    Value previous;
    Value value;
  };

  PlayerOptions options_;
  Backend* backend_ = nullptr;
  std::unique_ptr<Bundle> bundle_;
  bool design_ = true;
  std::string theme_;
  std::string locale_;
  std::string defaultLocale_;
  Value localeText_;
  const LocaleData* localeData_ = nullptr;
  ResolveContext ctx_;
  std::string rootDocId_;
  DocInst* doc_ = nullptr;
  std::deque<std::unique_ptr<NodeInst>> nodes_;
  std::deque<std::unique_ptr<DocInst>> docs_;
  std::unordered_map<std::string, NodeInst*> byPath_;
  std::unordered_map<std::string, DocInst*> docsByPath_;
  int nextRenderId_ = 1;
  int stageId_ = -1;
  int nodeSeq_ = 0;
  double t_ = 0;
  double now_ = 0;
  /** `time` of expressions, for `t_` and `now_` as they were when it was made. */
  Value timeValue_;
  double timeValueT_ = 0, timeValueNow_ = 0;
  /** `time.now` moved to a new second in this step (Play mode, phase 5). */
  bool ticked_ = false;
  std::vector<std::function<void(const TraceEntry&)>> listeners_;
  std::vector<std::function<void(const LogEntry&)>> logListeners_;
  std::vector<std::function<void(const std::string&, const Value&)>> writeListeners_;
  /** The messages of `warnOnce` and `errorOnce`, by their places. */
  std::map<std::string, std::set<std::string>> warned_;
  std::unordered_map<std::string, std::string> bindErrors_;
  std::unordered_map<std::string, uint32_t> counts_;
  ExprEvaluator evaluator_;
  int translations_ = 0;
  const std::string* evalOwner_ = nullptr;
  Value data_ = Value::null();
  Value screenValue_;
  Value deviceValue_;
  DataModel model_;
  bool hasModel_ = false;
  bool timeReaders_ = false;
  bool nodeReaders_ = false;
  bool timeMsReaders_ = false;
  bool timeMsDirty_ = false;
  int epoch_ = 0;
  /** `childrenAt`: one list per depth, so that walks need not ask for memory. */
  std::vector<std::unique_ptr<std::vector<NodeInst*>>> walkLists_;
  size_t walkTop_ = 0;
  /** Texts of the names of the expression module (`depName`), for the package loaded. */
  std::vector<std::string> depNames_;
  /** Counts the times a node's `self` object went out of date (`nodesValue`). */
  uint64_t propsGen_ = 0;
  /** A document instance has `namesStale`. */
  bool namesStale_ = false;
  int readersEpoch_ = 0;
  int stepEpoch_ = 0;
  double timeScale_ = 1;
  bool paused_ = false;
  std::vector<Value> inputQueue_;
  std::vector<std::pair<std::string, Value>> overrideQueue_;
  std::vector<std::pair<std::string, Value>> writeQueue_;
  std::vector<Derived> derived_;
  int derivedSeq_ = 0;
  std::vector<PendingData> pendingData_;
  /** Where each path is in `pendingData_`. */
  std::unordered_map<std::string, size_t> pendingAt_;
  std::vector<std::string> writtenPaths_;
  int actionCount_ = 0;
  bool runaway_ = false;
  std::vector<DocInst*> docOrderCache_;
  bool docOrderValid_ = false;
  Scheduler scheduler_;
  // 3D (05 § 5.12).
  std::unordered_map<std::string, AssetInfo> assetInfo_;
  std::unordered_map<std::string, int> assetTickets_;
  int generation_ = 0;
  std::unordered_map<int, NodeInst*> byRenderId_;
  /** `viewport3d` nodes and models with clips, in creation order. */
  std::vector<NodeInst*> viewports_;
  std::vector<NodeInst*> clipModels_;
  /** Views to draw in this step's phase 9: render id → path. */
  std::map<int, std::string> redraw_;
  /** The root scene view of design mode (07 § 7.14): a synthetic `viewport3d` render node. */
  struct RootView {
    int id = -1;
    DocInst* doc = nullptr;
    Value sent;
    bool dirty = false;
  };
  RootView rootView_;
  /** A font finished loading since the last layout. */
  bool fontsDirty_ = false;
  /** Design mode: pinned states by `path\0group` (05 § 5.16) and scrubbed animations. */
  std::map<std::string, std::string> pinned_;
  bool previewing_ = false;
  std::vector<ScrubEntry> scrubs_;
  /** Play mode: CSVs read again since the last step (phase 4). */
  std::vector<std::string> tablesReady_;
  /** The editor camera, aids and look of the root scene view (07 § 7.14); kept across loads. */
  bool hasEditorCamera_ = false;
  EditorCamera editorCamera_;
  bool editorGrid_ = false;
  bool editorAxes_ = false;
  Value editorLook_;
  std::vector<std::shared_ptr<OverlayInst>> overlays_;
  int overlaySeq_ = 0;
  int navSeq_ = 0;
  std::vector<Navigator*> runningNavs_;
  struct Waiting {
    const void* key;
    std::vector<Continuation> conts;
    std::function<bool()> over;
    NodeInst* host;
  };
  std::vector<Waiting> awaits_;
  /** Live nodes with a `guide`, in insertion order. */
  std::vector<NodeInst*> guided_;
  bool guidesDirty_ = false;
  std::vector<std::shared_ptr<Scheduled>> completions_;
  /** Nodes removed since the last `sweep`, and how many make one worth its walk. */
  size_t removedSince_ = 0;
  static constexpr size_t kSweepAfter = 128;
  double stepDt_ = 0;
  Animator anim_{*this};
  InputSystem input_{*this};
  FocusManager focus_{FocusManager::Host{
      [this]() { return focusCandidates(); },
      [this](NodeInst* n, const std::string& name, const Value& p) { bubble(n, name, p); },
      [this](NodeInst* n, const std::string& name, const Value& p) {
        queueDerived(name, p, n, nullptr);
      },
      [this](NodeInst* n, bool value) { setFlag(n, Flag::kFocused, value); }}};
  int ringId_ = -1;
  bool ringShown_ = false;
  std::string ringSent_;
  std::vector<int> stageIds_;
  std::vector<NodeInst*> stageRoots_;
  std::map<std::string, TableState> tables_;
  CanBus can_;
  std::vector<Value> canQueue_;
  /** Fields that show their own value again from the next step on. */
  std::vector<std::string> canOwn_;
  /** `simulate` was called since the last step. */
  bool simulateChanged_ = false;
  std::vector<std::function<void(const Value&)>> canListeners_;
  FeedHub feedHub_{FeedHost{
      [this](const std::string& level, const std::string& code, const std::string& message,
             const FeedStatus& status) {
        const std::string path = "data." + status.source;
        emit("feed", &path,
             ObjectMaker()
                 .set("code", text(code))
                 .set("message", text(message))
                 .set("url", text(status.url))
                 .finish());
        log1(level, message, nullptr, nullptr, nullptr, false);
      },
      [this](const std::string* path, const std::string& code, const std::string& message) {
        emit("warning", path, ObjectMaker().set("code", text(code)).set("message", text(message)).finish());
      }}};
  std::vector<NodeInst*> transNodes_;
  std::vector<NodeInst*> layoutQueue_;
  std::vector<NodeInst*> renderQueue_;
  Value fontFallback_ = ListBuilder(0).finish();
  std::vector<NodeInst*> staleNodes_;
  std::deque<std::unique_ptr<Navigator>> navs_;
  Navigator* rootNav_ = nullptr;
  struct VirtualItems {
    Value items;
    Value keyExpr;
    std::vector<ItemInfo> infos;
  };
  std::vector<NodeInst*> virtualReps_;
  std::unordered_map<NodeInst*, VirtualItems> virtualItems_;
  int layoutPass_ = 0;
  int layoutCount_ = 0;
  StackEngine stack_;
  std::set<std::string> notBuilt_;

  friend class ScopeHost;
};

void ScopeHost::onDependency(const ExprDependency& dependency) {
  if (deps_ == nullptr) return;
  if (dependency.name == ExprDependency::kComputed) {
    deps_->add(utf8(dependency.path));
  } else {
    deps_->addName(dependency.name, player_.depName(dependency.name, dependency.path));
  }
}

bool ScopeHost::rootMember(ExprRoot root, const Value& key, const Value** out) {
  return player_.rootMember(root, scope_, key, out);
}

const Value* ScopeHost::root(ExprRoot root, Text name) {
  static_cast<void>(name);
  return player_.scopeRoot(root, scope_, slot_);
}

Value ScopeHost::translate(const Value& key, const Value& args) {
  return player_.translateCall(key, args);
}

const LocaleData& ScopeHost::locale() { return player_.localeData(); }

double ScopeHost::random(uint32_t callIndex) {
  return player_.randomFor(scope_, site_, callIndex, count_);
}

double ScopeHost::utcOffsetMinutes(double epochMs) { return player_.utcOffset(epochMs); }

}  // namespace

std::unique_ptr<Player> Player::create() { return std::make_unique<PlayerImpl>(); }

}  // namespace artz::logic
