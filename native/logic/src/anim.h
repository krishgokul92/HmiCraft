/**
 * Keyframe animations (03 § 3.5, 05 § 5.6), as `packages/runtime-core/src/animations.ts` and
 * `anim-layers.ts`: definitions, timeline position (`loop`, `pingpong`, `repeat`, `direction`),
 * track sampling, fades and layers (`override`, `add`), and the animator, which runs animation
 * instances and keeps layer L4 of the nodes they drive (05 § 5.2).
 */
#pragma once
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "internal.h"
#include "motion.h"

namespace artz::logic {

struct KeyDef {
  int index = 0;
  double t = 0;
  Value v;
  Easing easing;
};

struct TrackDef {
  int index = 0;
  std::string target;
  std::string prop;
  std::vector<KeyDef> keys;
  Easing leadEasing;
};

struct AnimationDef {
  int index = 0;
  std::string name;
  /** The authored entry: two definitions of it are the same if their entries are equal. */
  Value source;
  double durationMs = 0;
  /** "none", "loop" or "pingpong". */
  std::string loop = "none";
  int repeat = 0;
  bool autoplay = false;
  /** "commit" or "release". */
  std::string fill = "commit";
  bool hasLayer = false;
  std::string layer;
  double fadeInMs = 0;
  double fadeOutMs = 0;
  std::vector<TrackDef> tracks;
};

/** The valid animations of a document, in declaration order. */
std::vector<std::shared_ptr<AnimationDef>> animationsOf(const Value& doc);
std::shared_ptr<AnimationDef> findAnimation(const Value& doc, const std::string& name);

struct LayerDef {
  int index = 0;
  std::string name;
  bool add = false;
  Value weight;
};
std::vector<LayerDef> layersOf(const Value& doc);
double weightOf(const Value& v);

/** Where an animation plays: 0 below all layers, else the layer's index + 1. */
struct LayerPlace {
  int rank = 0;
  bool add = false;
  double weight = 1;
};

struct Fade {
  double from = 0;
  double to = 0;
  double ms = 0;
  double elapsed = 0;
  double since = 0;
};

struct AnimInst;

struct ResolvedKey {
  double t = 0;
  Value value;
  Easing easing;
};

struct TrackState {
  AnimInst* anim = nullptr;
  const TrackDef* def = nullptr;
  std::string path;
  NodeInst* node = nullptr;
  int index = -1;
  std::string kind = "switch";
  std::vector<bool> resolvedOk;
  std::vector<ResolvedKey> resolved;
  std::vector<ResolvedKey> keys;
  /** None: not set. */
  Value lead;
  Value value;
};

/** Layer L4 of one prop: the tracks that drive it and the value they blend to. */
struct L4Entry {
  std::vector<std::shared_ptr<TrackState>> tracks;
  Value value;
};

struct AnimInst {
  DocInst* doc = nullptr;
  std::string name;
  /** "play", "scrub" or "transition". */
  std::string kind = "play";
  std::shared_ptr<AnimationDef> def;
  int seq = 0;
  LayerPlace place;
  double share = 1;
  bool hasFade = false;
  Fade fade;
  bool leaving = false;
  std::shared_ptr<AnimInst> until;
  double speed = 1;
  bool reverse = false;
  /** "" for the definition's. */
  std::string loop;
  double tau = 0;
  double since = 0;
  bool paused = false;
  bool suspended = false;
  std::vector<std::shared_ptr<TrackState>> tracks;
  bool done = false;
};

class AnimatorHost {
 public:
  virtual double animNow() = 0;
  virtual NodeInst* nodeAt(const std::string& path) = 0;
  virtual int propIndexOf(NodeInst* n, const std::string& prop) = 0;
  /** A key value for prop `i` of `n`; false drops the key. */
  virtual bool keyValue(AnimInst& a, const TrackDef& track, const KeyDef& key, NodeInst* n, int i,
                        Value* out) = 0;
  /** Where an animation layer of the document is now, or false. */
  virtual bool layerPlace(DocInst* doc, const std::string& name, LayerPlace* out) = 0;
  /** The displayed value, or (without L4) the one below the animations. */
  virtual Value lead(NodeInst* n, int i, bool withL4) = 0;
  virtual void showL4(NodeInst* n, const std::vector<int>& indices) = 0;
  virtual void commit(NodeInst* n, int i, const Value& value) = 0;
  virtual void ended(const std::shared_ptr<AnimInst>& a, bool stopped) = 0;
  virtual void animWarn(const std::string& path, const std::string& code,
                        const std::string& message) = 0;
  virtual bool inactive(DocInst* doc) = 0;

 protected:
  ~AnimatorHost() = default;
};

struct PlayOptions {
  double speed = 1;
  /** "start", "current", or a position (`fromMs`). */
  std::string from = "start";
  double fromMs = 0;
  bool reverse = false;
  std::string loop;
};

class Animator {
 public:
  explicit Animator(AnimatorHost& host) : host_(host) {}
  size_t size() const { return list_.size(); }
  void clear();
  /** The nodes and document instances its animations still hold (the player's `sweep`). */
  void forEachHeld(const std::function<void(NodeInst*, DocInst*)>& fn) const;
  /** The blended value of an animated prop over the displayed value `base` of L0–L3. */
  Value blend(NodeInst* n, int i, L4Entry& entry, const Value& base);
  std::shared_ptr<AnimInst> play(DocInst* doc, const std::shared_ptr<AnimationDef>& def,
                                 const PlayOptions& opts);
  void autoplay(DocInst* doc);
  bool stop(DocInst* doc, const std::string& name, const std::string& fill);
  bool pause(DocInst* doc, const std::string& name);
  bool resume(DocInst* doc, const std::string& name);
  /** Phase 7: advances the playing instances; natural ends queue `animationEnd`. */
  void advance();
  void cancelDoc(DocInst* doc);
  void suspend(const std::function<bool(DocInst*)>& pred, bool suspended);
  /** Tokens, theme, strings or locale changed: `$token`/`$t` keys resolve again. */
  void contextChanged();
  /**
   * A document changed while it runs (08 § 8.3): its running animations keep their local time,
   * with the new definitions where `listChanged` (tracks of the same target and prop keep their
   * lead values); removed ones stop with `release` and no event.
   */
  void docChanged(DocInst* doc, bool listChanged);
  /**
   * Design mode (05 § 5.16): shows (or, with `def` null or `tMs` none, removes) the scrub `key`,
   * the animation at τ = tMs clamped to [0, D] without looping, as L4 on `doc`. No events.
   */
  void scrub(const std::string& key, DocInst* doc, const std::shared_ptr<AnimationDef>& def,
             const double* tMs);
  void flush();
  /** A custom page transition's animation (step 5g): position set by `drive`. */
  std::shared_ptr<AnimInst> startDriven(DocInst* doc, const std::shared_ptr<AnimationDef>& def);
  void drive(const std::shared_ptr<AnimInst>& a, double pos);
  void release1(const std::shared_ptr<AnimInst>& a);

 private:
  double tauOf(const AnimInst& a);
  void at(const AnimInst& a, double* pos, bool* ended);
  void freeze(AnimInst& a);
  LayerPlace placeOf(const AnimInst& a);
  void setFade(AnimInst& a, double to, double ms);
  void markAll(AnimInst& a);
  bool blendStep(AnimInst& a);
  void sort(L4Entry& entry);
  std::vector<std::shared_ptr<TrackState>> buildTracks(
      AnimInst& a, const AnimationDef& def,
      const std::vector<std::shared_ptr<TrackState>>* keep);
  NodeInst* bindTrack(TrackState& tr);
  void resolveKeys(TrackState& tr, bool tokensOnly);
  NodeInst* liveNode(TrackState& tr);
  void sample(AnimInst& a, double pos);
  void claim(const std::shared_ptr<TrackState>& tr, NodeInst* n);
  void release(const std::shared_ptr<TrackState>& tr);
  void mark(NodeInst* n, int i);
  std::shared_ptr<AnimInst> create(DocInst* doc, const std::shared_ptr<AnimationDef>& def,
                                   const std::string& kind,
                                   const std::vector<std::shared_ptr<TrackState>>* keep);
  void remove(const std::shared_ptr<AnimInst>& a);
  /** Inserts an instance in `seq` order. */
  void insert(const std::shared_ptr<AnimInst>& a);
  void finish(const std::shared_ptr<AnimInst>& a, bool stopped, const std::string& fill,
              bool event);

  AnimatorHost& host_;
  std::vector<std::shared_ptr<AnimInst>> list_;
  int nextSeq_ = 1;
  std::map<std::string, std::shared_ptr<AnimInst>> scrubs_;
  /** L4 changes not shown yet, by node, in insertion order. */
  std::vector<std::pair<NodeInst*, std::vector<int>>> dirty_;
};

/** Blends `b` over `a` by `k` (fades and layer weights). */
Value blendOver(const std::string& kind, const Value& a, const Value& b, double k);

}  // namespace artz::logic
