/**
 * Inside the player: document and node instances (`packages/runtime-core/src/instance.ts`),
 * scopes of expressions (`scope.ts`) and prop resolution (`resolve.ts`).
 */
#pragma once
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

#include "bundle.h"
#include "guide.h"
#include "clips.h"
#include "artz/logic/math3d.h"
#include "motion.h"
#include "artz/logic/player.h"
#include "props.h"
#include "states.h"

namespace artz::logic {

struct Resolved {
  Value value;
  Layer layer = Layer::kDefault;
};

struct DocInst;

/** One axis of the frame a node is laid out in (05 § 5.4.1): actual size and reference size. */
struct AxisFrame {
  /** NaN while the parent hugs and is not measured yet. */
  double actual = 0;
  bool hasRef = false;
  double ref = 0;
};
struct Frame {
  AxisFrame h;
  AxisFrame v;
};
/** A size its host imposes on a document root, with its reference size. */
struct ForcedAxis {
  bool set = false;
  double size = 0;
  bool hasRef = false;
  double ref = 0;
};
struct RootSpec {
  ForcedAxis h;
  ForcedAxis v;
};

struct TextCache {
  bool valid = false;
  std::string key;
  TextMetrics metrics;
};

struct NodeInst;
struct DocInst;
struct Scheduled;
struct L4Entry;
struct AnimInst;

/** A page transition, completed from the defaults (03 § 3.6). */
struct PageTransition {
  std::string kind = "none";
  double durationMs = 0;
  Easing easing;
  std::string outAnimation;
  std::string inAnimation;
  bool explicitDuration = false;
};

/** An entry of a navigator's stack (03 § 3.6). */
struct NavEntry {
  DocInst* doc = nullptr;
  /** The transition it was pushed with (`back` plays it in reverse). */
  bool hasPushed = false;
  PageTransition pushed;
  /** Inactive (pushed over, 05 § 5.1): its timers and waits, with the time they had left. */
  bool suspended = false;
  std::vector<std::pair<std::shared_ptr<Scheduled>, double>> suspendedItems;
};

/** A running page transition (05 § 5.8). */
struct NavTransition {
  PageTransition spec;
  double start = 0;
  std::shared_ptr<NavEntry> inRole;
  std::shared_ptr<NavEntry> outRole;
  bool reverse = false;
  std::shared_ptr<NavEntry> incoming;
  std::shared_ptr<NavEntry> outgoing;
  bool keepOutgoing = false;
  std::vector<std::shared_ptr<NavEntry>> removed;
  std::vector<std::shared_ptr<AnimInst>> driven;
};

/** The root navigator, or the one of a `navigator` (03 § 3.6). */
struct Navigator {
  /** "root", or the navigator node's path. */
  std::string key;
  NodeInst* host = nullptr;
  std::vector<std::shared_ptr<NavEntry>> stack;
  std::shared_ptr<NavTransition> trans;
  /** Screens that left the stack and are still shown or not yet destroyed. */
  std::vector<std::shared_ptr<NavEntry>> pending;
  /** When it last navigated (hardware back). */
  int stamp = 0;
};

/** An open overlay (03 § 3.7). */
struct OverlayInst {
  std::string id;
  std::string component;
  DocInst* doc = nullptr;
  DocInst* opener = nullptr;
  bool modal = true;
  bool hasBackdrop = false;
  std::string backdrop;
  bool dismissOnBackdrop = true;
  /** "center", "top", "bottom", or "xy" with x and y. */
  std::string position = "center";
  double px = 0, py = 0;
  PageTransition spec;
  /** "opening", "open" or "closing". */
  std::string state = "opening";
  double start = 0;
  Value result = Value::null();
  int backdropId = -1;
  std::shared_ptr<Scheduled> autoClose;
};

/** A `model` node's glTF clips and what was sent of them (05 § 5.12). */
struct ModelState {
  ModelClips clips;
  bool hasSentClips = false;
  std::vector<ClipPose> sentClips;
  bool clipsDirty = false;
  /** What the override keys were last found from: the node, its document, its prop table. */
  Value keysSource, keysDoc;
  const TypeInfo* keysInfo = nullptr;
  /** Per prop of the table: does the loaded model (`knownFor`) have the key's name? -1: not yet. */
  Value knownFor;
  std::vector<int8_t> known;
};

/**
 * The orbit pose a camera shows (02 § 2.14.3): props it holds as runtime values, with the target
 * each had when the hold began (a change of target lets the hold go), in the order they were held.
 */
struct OrbitHold {
  std::vector<std::pair<int, Value>> held;
  /** Props let go: they move back with the transition the next change gives. */
  std::vector<int> releasing;
  int gen = 0;
};

struct ItemInfo {
  Value item;
  int index = 0;
  std::string key;
  bool ghost = false;
};

struct NodeInst {
  std::string id;
  std::string type;
  const TypeInfo* info = nullptr;
  /** A model's own prop table, with its override keys (02 § 2.14.2); `info` points into it. */
  std::shared_ptr<TypeInfo> ownInfo;
  /** `model` nodes. */
  std::unique_ptr<ModelState> model;
  /** Cameras an orbit moves. */
  std::unique_ptr<OrbitHold> orbit;
  bool is3d = false;
  std::string renderType;
  int renderId = 0;
  std::string path;
  int depth = 0;
  NodeInst* parent = nullptr;
  DocInst* doc = nullptr;
  bool docRoot = false;
  bool screenRoot = false;
  std::vector<NodeInst*> children;
  Value source;
  /** Displayed values (05 § 5.2), by prop index. */
  std::vector<Resolved> values;
  /** L0/L1 of every prop. */
  std::vector<Resolved> authored;
  /** L3: values of the current state overrides. */
  std::map<int, Resolved> stateVals;
  /** L2: runtime values (`setProperty`). */
  std::map<int, Value> runtime;
  /** Running prop transitions (05 § 5.2), by prop index. */
  std::map<int, std::shared_ptr<PropTransition>> trans;
  /** L4: the animations that drive props (05 § 5.2), by prop index. */
  std::map<int, std::shared_ptr<L4Entry>> l4;
  /** While L4 drives a prop: the values of L0–L3 below it. */
  bool hasBase = false;
  std::vector<Resolved> base;
  /** P1 `smoothMs` (02 § 2.4): the smoothed binding each prop's target comes from. */
  bool smoothable = false;
  std::map<int, Value> smooth;
  int seq = 0;
  bool pressed = false;
  bool dragging = false;
  bool hovered = false;
  bool focused = false;
  bool usesTokens = false;
  bool usesStrings = false;
  /** What the bindings of the node read (06 § 6.7). */
  std::vector<std::string> deps;
  /** Which prop read each of `deps` (`DepRecorder::readers`). */
  std::vector<std::pair<uint32_t, int>> depReaders;
  /** The `DepKind` of each of `deps`. */
  std::vector<uint8_t> depKinds;
  /** Props whose bindings read `time.now`; empty: none. */
  std::vector<int> timeProps;
  double timeNow = 0;
  /** `self` as bindings see it; none until asked. */
  Value propsValue;
  bool editorHidden = false;
  bool hasLabel = false;
  std::string label;
  bool hasBox = false;
  double box[4] = {0, 0, 0, 0};
  /** A grid's tracks after layout: {start, size} in its box. */
  bool hasGridTracks = false;
  std::vector<std::pair<double, double>> gridColumns;
  std::vector<std::pair<double, double>> gridRows;
  /** Local transform (02 § 2.4): `[a, b, c, d, e, f]`. */
  bool hasMatrix = false;
  double matrix[6] = {1, 0, 0, 1, 0, 0};
  /** Render opacity factor: ghost items of an empty repeater (05 § 5.16), page transitions. */
  double opacityFactor = 1;
  /** Placement of a screen or overlay root in a transition: dx, dy, scale, opacity. */
  bool hasPresent = false;
  double present[4] = {0, 0, 1, 1};
  /** A navigator node's navigator. */
  Navigator* nav = nullptr;
  /** The outline it gives its guide followers, cached by box and shape props. */
  bool hasOutline = false;
  bool outlineOk = false;
  std::string outlineKey;
  GuideLine outline;
  /** Render sync (09 § 9.4): what the drawing was told last. */
  bool renderQueued = false;
  bool propsDirty = false;
  bool geomDirty = false;
  /** Render props last sent to the drawing: the model's override keys by name, the others by index. */
  std::unordered_map<std::string, Value> sentProps;
  std::vector<Value> sentValues;
  std::vector<uint8_t> sentHas;
  Value sentFontFallback;
  bool hasSentSize = false;
  double sentSize[2] = {0, 0};
  bool hasSentTransform = false;
  double sentTransform[6] = {1, 0, 0, 1, 0, 0};
  /** -1: not sent; 0: false; 1: true. */
  int sentVisible = -1;
  bool hasSentLabel = false;
  std::string sentLabel;
  bool hasSentTransform3d = false;
  Transform3D sentTransform3d;
  /** `viewport3d` nodes: the options sent last, or none. */
  Value sentViewport;
  /** A virtualized repeater: the number of its items (-1: its live children). */
  int virtualCount = -1;
  /** Layout (05 § 5.4). Frames are shared: a hug parent sets its size after measuring. */
  std::shared_ptr<Frame> parentFrame;
  std::shared_ptr<Frame> childFrame;
  std::shared_ptr<RootSpec> rootSpec;
  int layoutPass = 0;
  /** Yoga (05 § 5.4.2): its node (a `YGNodeRef`), its Yoga parent and children, its direction. */
  void* yoga = nullptr;
  NodeInst* yogaParent = nullptr;
  bool hasYogaKids = false;
  std::vector<NodeInst*> yogaKids;
  /** -1: none; 0: column; 1: row. */
  int yogaRow = -1;
  /** The root of a Yoga tree: when it was calculated last, without which sizes, what is stale. */
  int islandPass = 0;
  bool openWidth = false;
  bool openHeight = false;
  bool staleStarts = false;
  bool bodyDirty = true;
  bool inFlow = false;
  /** It left the flow of its stack since the last layout: the others move up. */
  bool leftFlow = false;
  bool layoutQueued = false;
  bool rootMarked = false;
  TextCache textNatural;
  TextCache textWrapped;
  /** Play mode: the values of the previous step, which `self` and `nodes` read (06 § 6.4). */
  bool stale = false;
  std::vector<Resolved> prevValues;
  bool prevFlags[4] = {false, false, false, false};
  bool destroyed = false;
};

struct DocInst {
  std::string docId;
  /** "screen", "component" or "scene". */
  std::string kind;
  std::string path;
  NodeInst* host = nullptr;
  DocInst* parentDoc = nullptr;
  Value source;
  NodeInst* root = nullptr;
  bool hasItem = false;
  ItemInfo item;
  /** `param` (02 § 2.9): an object. */
  Value params;
  std::vector<std::string> paramDeps;
  /** Which param (its index among the declarations) read each of `paramDeps`. */
  std::vector<std::pair<uint32_t, int>> paramReaders;
  /** The `DepKind` of each of `paramDeps`. */
  std::vector<uint8_t> paramKinds;
  std::vector<std::string> timeParams;
  double paramsTimeNow = 0;
  /** Named nodes, the first of each name, in creation order. */
  std::unordered_map<std::string, NodeInst*> byName;
  std::vector<std::string> names;
  /** Nodes came, went, moved or were renamed since: the next step looks them up anew. */
  bool namesStale = false;
  /** `state` (03 § 3.4): group → state. */
  Value states;
  std::vector<std::string> stateDeps;
  std::vector<std::string> timeGroups;
  double statesTimeNow = 0;
  bool alive = true;
  bool createdPending = false;
  /** `nodes` of expressions (06 § 6.4), as it was when the player's `propsGen_` was `nodesGen`. */
  Value nodesCache;
  uint64_t nodesGen = ~0ull;
  /** Screen params from `navigate.params`, or none. */
  Value navParams;
  /** The navigator whose stack holds this screen, or null. */
  Navigator* nav = nullptr;
  /** The overlay this instance is, or null. */
  OverlayInst* overlay = nullptr;
  /** Overrides of the current states (05 § 5.5). */
  StateOverrides overrides;
  /** Param overrides passed into instances (they may wait for a transition delay). */
  OverrideMap appliedParams;
  /** Running timers by name (03 § 3.3 `startTimer`). */
  std::map<std::string, std::shared_ptr<Scheduled>> timers;
  /** Playing animations by name (05 § 5.6). */
  std::map<std::string, std::shared_ptr<AnimInst>> anims;
  /** Animation layers whose `$bind` weight eases (`smoothMs`): target, from, since, ms, seen. */
  struct LayerRun {
    double target = 1, from = 1, since = 0, ms = 0, seen = 0;
  };
  std::map<std::string, LayerRun> layerRuns;
};

/** Where an action list runs (03 § 3.3). */
struct ActionContext {
  DocInst* doc = nullptr;
  NodeInst* node = nullptr;
  Value event;
  std::string owner;
  int trigger = 0;
};

struct ActionFrame {
  Value list;
  uint32_t index = 0;
  std::string site;
};

/** A timer, a `wait` continuation or a delayed call (phase 3, `scheduler.ts`). */
struct Scheduled {
  enum Kind : uint8_t { kTimer, kWait, kCall } kind = kCall;
  double due = 0;
  int seq = 0;
  DocInst* doc = nullptr;
  bool cancelled = false;
  /** kTimer. */
  std::string name;
  double delayMs = 0;
  bool repeat = false;
  /** kWait. */
  ActionContext ctx;
  std::vector<ActionFrame> frames;
  /**
   * kCall. What `run` points at must be in `doc`, `ctx`, `nav`, `trans` or `overlay`: the player
   * frees what nothing names (`sweep`), and a function does not say what it holds.
   */
  std::function<void()> run;
  Navigator* nav = nullptr;
  std::shared_ptr<NavTransition> trans;
  std::shared_ptr<OverlayInst> overlay;
};

/** Where an expression is evaluated (06 § 6.4). */
struct Scope {
  DocInst* doc = nullptr;
  NodeInst* node = nullptr;
  bool hasItem = false;
  Value item;
  int index = 0;
  std::string owner;
  bool hasEvent = false;
  Value event;
};

/** The result of an evaluation; on failure the error code and where in the source. */
struct EvalOutcome {
  bool ok = false;
  Value value;
  std::string code;
  std::string message;
  uint32_t start = 0;
  uint32_t end = 0;
};

/** What a dependency reads, as a bit (`depKindOf`), so that walks can skip what cannot match. */
enum DepKind : uint8_t {
  kDepData = 1,
  kDepParam = 2,
  kDepState = 4,
  /** `self`, `parent`, `nodes`. */
  kDepNode = 8,
  /** `time` or `time.ms`. */
  kDepTimeMs = 16,
  kDepOther = 32,
  kDepAll = 0xff,
};
uint8_t depKindOf(const std::string& dep);

/**
 * What one resolution reads (06 § 6.7): dependencies, binding sites, sites that read the clock.
 * Each dependency also knows who read it: the prop (or param) being resolved at the time, so a
 * change re-evaluates only the expressions that read it (06 § 6.7).
 */
class DepRecorder {
 public:
  void add(const std::string& path);
  /** A path that is name `name` of the expression module: no text is made to see it again. */
  void addName(uint32_t name, const std::string& path);
  /** Adds `path` as read by `reader` (-1: the node or document as a whole). */
  void addFor(const std::string& path, int reader);
  /**
   * Starts from what an earlier resolution read, without the readers `drop` says are resolved
   * again; `prune` then forgets the paths that no reader reads any more.
   */
  template <typename Drop>
  void seed(std::vector<std::string>&& oldDeps, std::vector<uint8_t>&& oldKinds,
            const std::vector<std::pair<uint32_t, int>>& oldReaders, const Drop& drop) {
    deps = std::move(oldDeps);
    kinds = std::move(oldKinds);
    if (kinds.size() != deps.size()) {
      kinds.clear();
      for (const std::string& d : deps) kinds.push_back(depKindOf(d));
    }
    for (const auto& r : oldReaders) {
      if (r.second < 0 || !drop(r.second)) readers.push_back(r);
    }
  }
  void prune();
  bool begin() {
    const bool outer = readsTime_;
    readsTime_ = false;
    return outer;
  }
  void end(const std::string& site, bool outer) {
    if (readsTime_) timeSites.push_back(site);
    readsTime_ = readsTime_ || outer;
  }
  std::vector<std::string> deps;
  /** The `DepKind` of each of `deps`. */
  std::vector<uint8_t> kinds;
  /** Who read each of `deps`: (index in `deps`, reader); a reader of -1 is the whole. */
  std::vector<std::pair<uint32_t, int>> readers;
  /** The reader being resolved: a prop or param index, -1 for none. */
  int reader = -1;
  std::vector<std::string> bound;
  std::vector<std::string> timeSites;

 private:
  void note(const std::string& path);
  uint32_t indexOf(const std::string& path);
  void readBy(uint32_t k, int reader);
  /** Names of the expression module seen, with their index in `deps`; the first few only. */
  static constexpr size_t kSeen = 24;
  std::pair<uint32_t, uint32_t> seen_[kSeen];
  size_t seenCount_ = 0;
  bool readsTime_ = false;
};

/** A warning raised while resolving (05 § 5.14). */
struct ResolveWarning {
  std::string code;
  std::string message;
  std::string prop;
};

/** A binding that failed. */
struct BindingError {
  std::string prop;
  std::string code;
  std::string message;
  uint32_t start = 0;
  uint32_t end = 0;
};

/** What resolution reads: tokens, strings, theme, and how bindings evaluate. */
/** Up to two languages, without asking for memory when copied. */
struct Languages {
  int list[2] = {-1, -1};
  uint8_t count = 0;
  const int* begin() const { return list; }
  const int* end() const { return list + count; }
  void clear() { count = 0; }
  void push_back(int language) {
    if (count < 2) list[count++] = language;
  }
};

struct ResolveContext {
  const Bundle* bundle = nullptr;
  const Value* tokens = nullptr;
  std::string theme;
  /** Languages of the package: the active locale, then the default one; -1 for none. */
  Languages strings;
  /** Evaluates the expression `ref` for a site (a prop name or `<prop>.<arg>`). */
  std::function<EvalOutcome(int ref, const std::string& site)> bind;
  /** Where `resolveNodeProps` says which prop it resolves (`DepRecorder::reader`); may be null. */
  int* reader = nullptr;
};

struct NodeResolution {
  std::vector<Resolved> values;
  bool usesTokens = false;
  bool usesStrings = false;
  std::vector<ResolveWarning> warnings;
  std::vector<BindingError> errors;
};

struct ValueResolution {
  /** None when it failed. */
  Value value;
  bool usesTokens = false;
  bool usesStrings = false;
  std::vector<ResolveWarning> warnings;
  std::vector<BindingError> errors;
};

/**
 * Resolves every prop of a node (05 § 5.2, L0–L1), or only `only`: the others come from `base`,
 * which is then moved into the result.
 */
NodeResolution resolveNodeProps(const TypeInfo& info, const Value* props,
                                const ResolveContext& ctx, const std::vector<int>* only,
                                std::vector<Resolved>* base);
/** Resolves one value of any value kind for a typed slot (a param, an action argument). */
ValueResolution resolveValue(const PropDef& def, const Value& authored, const ResolveContext& ctx);
/** True if `value` is a literal the prop accepts (only its shape). */
bool isValidLiteral(const PropDef& def, const Value& value);

/** `resolveToken` (02 § 2.10): `values[theme]`, then `value`; aliases are followed. */
enum class TokenFailure : uint8_t { kNone, kMissing, kCycle, kNoValue };
TokenFailure resolveToken(const Value& tokens, const std::string& name, const std::string& theme,
                          Value* out);

/** Text shown for a translation key that no locale has (02 § 2.11). */
std::string missingTranslation(const std::string& key);

/** The names of the arguments of a packed message, in order of first use. */
std::vector<std::string> messageArguments(const Package& package, PackedCursor message);

/** Token and string pseudo-dependencies. */
extern const char* const kTokensDep;
extern const char* const kStringsDep;

/** True if a dependency path lies under a root name (`data`, `data.a`, not `database`). */
bool depUnder(const std::string& dep, const char* root);

}  // namespace artz::logic
