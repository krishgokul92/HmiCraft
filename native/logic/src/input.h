/**
 * Input in Play mode (05 § 5.7), as `packages/runtime-core/src/input.ts`, `snap.ts` and
 * `focus.ts`: hit testing, press, long press, click and swipe, hover, drag, scroll with inertia,
 * bounce and snapping, the wheel, focus with its ring, and the orbit gestures of 3D views (drag,
 * pinch, wheel, pan, inertia; the pose math is in `orbit.h`).
 */
#pragma once
#include <functional>
#include <string>
#include <utility>
#include <vector>

#include "geometry.h"
#include "internal.h"
#include "orbit.h"

namespace artz::logic {

/** A top-level layer for hit testing: an overlay or a screen of the root navigator. */
struct HitLayer {
  NodeInst* root = nullptr;
  /** A modal backdrop: points that miss `root` hit the backdrop and go no further. */
  bool blocking = false;
  std::function<void()> onBackdropTap;
};

enum class Flag : uint8_t { kPressed, kDragging, kHovered, kFocused };

/** What the input system needs from the player. */
class InputHost {
 public:
  virtual double now() = 0;
  /** Hit-test layers, top-most first. */
  virtual std::vector<HitLayer> layers() = 0;
  /** Input at this node is ignored (a page transition runs in its navigator, 05 § 5.8). */
  virtual bool inputBlocked(NodeInst* n) = 0;
  virtual bool hittable(NodeInst* n) = 0;
  virtual bool clips(NodeInst* n) = 0;
  /** Effective `enabled` (ANDed with ancestors). */
  virtual bool enabled(NodeInst* n) = 0;
  /** Behavior configuration with defaults, or none. */
  virtual Value behavior(NodeInst* n, const char* name) = 0;
  /** Pressable (explicit or implied): its long press time and `swipe`; false if not. */
  virtual bool pressable(NodeInst* n, double* longPressMs, bool* swipe) = 0;
  /** Dispatches a node event now: it starts at `n` and bubbles. */
  virtual void fire(NodeInst* n, const std::string& name, const Value& payload) = 0;
  /** Queues a derived node event for phase 6. */
  virtual void queue(NodeInst* n, const std::string& name, const Value& payload) = 0;
  /** Queues a completion event for phase 3 of the next step. */
  virtual void complete(NodeInst* n, const std::string& name, const Value& payload) = 0;
  /** 3D (step 5h): the model a hit on a viewport targets, or null. */
  virtual NodeInst* pickModel(NodeInst* viewport, double x, double y) = 0;
  virtual bool modelUnder(NodeInst* model, double x, double y) = 0;
  /** The payload of a pointer event on a 3D model or viewport, or none for 2D nodes. */
  virtual Value pointer3d(NodeInst* n, double x, double y) = 0;
  /** The camera an orbiting viewport views through (02 § 2.14.3), or null. */
  virtual NodeInst* orbitCamera(NodeInst* n) = 0;
  virtual OrbitConfig orbitConfig(NodeInst* camera) = 0;
  /** The camera's current pose (displayed values below L4) as the orbit sees it. */
  virtual CameraView cameraView(NodeInst* camera) = 0;
  /** Shows an orbit pose on the camera and holds it there. */
  virtual void holdOrbit(NodeInst* camera, const OrbitPose& pose) = 0;
  /** Changes whenever the camera's orbit hold is released from outside (state change, …). */
  virtual int orbitGen(NodeInst* camera) = 0;
  virtual void setFlag(NodeInst* n, Flag flag, bool value) = 0;
  /** Writes the runtime layer (L2) of a prop, without transition. */
  virtual void setRuntime(NodeInst* n, const char* prop, double value) = 0;
  /** Writes `scrollX` and `scrollY` (L2). */
  virtual void setScroll(NodeInst* n, double scrollX, double scrollY) = 0;
  virtual void clearRuntime(NodeInst* n, const char* prop) = 0;
  virtual void scrollMax(NodeInst* n, double* maxX, double* maxY) = 0;
  /** True if the prop's authored value (L1) is a `$bind`. */
  virtual bool isBound(NodeInst* n, const char* prop) = 0;

 protected:
  ~InputHost() = default;
};

/** The world transform of a node, or false if it or an ancestor is not laid out. */
bool worldMatrix(const NodeInst* n, Matrix2D* out);

/** Snap points of one axis (02 § 2.8.3): a regular interval, or a sorted list. */
struct SnapPoints {
  bool interval = false;
  double step = 0;
  double max = 0;
  std::vector<double> points;
};

class InputSystem {
 public:
  explicit InputSystem(InputHost& host) : host_(host) {}
  void reset();
  NodeInst* hovered() const { return hoverNode_; }
  bool animating() const { return !anims_.empty(); }
  /** The top-most hittable node at a point, or null. */
  NodeInst* hitTest(double x, double y);
  void checkLongPress();
  /** A pointer or wheel event: `{type, x, y, t, pointerId?, pointerType?, button?, dx?, dy?}`. */
  void handle(const Value& ev);
  void dropDead();
  /** Phase 7: scroll physics. */
  void animate();
  /** Scrolls the scrollable ancestors of `n` so it is in view (focus). */
  void reveal(NodeInst* n);
  /** True while a gesture or inertia moves this camera's orbit (auto-rotation waits). */
  bool orbitBusy(NodeInst* camera);
  /** The nodes a gesture, a scroll animation or the hover still hold (the player's `sweep`). */
  void forEachHeld(const std::function<void(NodeInst*)>& fn) const;

 private:
  struct Sample {
    double x, y, t;
  };
  struct Owner {
    /** 0: none; 1: drag; 2: scroll; 3: orbit (`node` is the viewport). */
    int kind = 0;
    NodeInst* node = nullptr;
    bool move = false;
    std::string axis;
    double min = 0, max = 1, step = 0;
    bool bounds = true;
    bool clampOverscroll = false;
    bool inertia = true;
    Value snap;
    double startX = 0, startY = 0;
    /** Orbit: the camera, the anchor (root px), the pose there and its hold generation. */
    NodeInst* camera = nullptr;
    double ax = 0, ay = 0;
    CameraView start;
    int gen = 0;
    /** P1 mouse pan: the drag pans instead of orbiting. */
    bool pan = false;
  };
  /** A second pointer on an orbiting viewport: pinch zoom and (with `enablePan`) pan. */
  struct Pinch {
    double id = 0;
    double x = 0, y = 0;
    double x1 = 0, y1 = 0, x2 = 0, y2 = 0;
    CameraView start;
    int gen = 0;
  };
  struct Gesture {
    double pointerId = 1;
    double x0 = 0, y0 = 0, x = 0, y = 0;
    std::vector<Sample> samples;
    bool inert = false;
    bool hasBackdrop = false;
    HitLayer backdrop;
    NodeInst* pressable = nullptr;
    bool pressed = false;
    std::vector<NodeInst*> candidates;
    Owner owner;
    bool slopPassed = false;
    double longDue = 0;
    bool longFired = false;
    /** The nearest viewport in the chain whose camera orbits, or null. */
    NodeInst* orbitVp = nullptr;
    bool hasPinch = false;
    Pinch pinch;
    /** P1 mouse pan requested (secondary/middle button, or Shift/Ctrl/Meta at the down). */
    bool pan = false;
  };
  struct Glide {
    bool active = false;
    double v = 0;
    double tEnd = 0;
  };
  struct Anim {
    enum Kind : uint8_t { kInertia, kSpring, kGlide, kWheelIdle, kOrbit } kind = kInertia;
    double t0 = 0;
    double o[2] = {0, 0};
    double v[2] = {0, 0};
    double tEnd = 0;
    bool bounce = false;
    double from[2] = {0, 0};
    double to[2] = {0, 0};
    Glide g[2];
    double due = 0;
    double dir[2] = {0, 0};
    /** Orbit inertia (keyed by the camera): the pose at the release, view height, generation. */
    CameraView start;
    double h = 0;
    int gen = 0;
  };

  /** A hit: a node, a modal backdrop (the layer), or nothing. */
  NodeInst* hit(double x, double y, bool* onBackdrop, HitLayer* backdrop);
  NodeInst* hitIn(NodeInst* n, const Matrix2D& parentWorld, double x, double y);
  void hoverAt(double x, double y);
  void setHover(NodeInst* target);
  void fireAt(NodeInst* n, const std::string& name, double x, double y);
  void down(double pointerId, double x, double y, double t, double button, bool modifier);
  void secondaryDown(double pointerId, double x, double y, double t, NodeInst* hit);
  void secondPointer(Gesture& g, const std::string& type, double id, double x, double y);
  Owner beginOrbit(NodeInst* vp, NodeInst* camera, double ax, double ay, bool pan);
  void reanchor(Gesture& g, Owner& o);
  static double viewHeight(const NodeInst* vp) { return vp->hasBox ? vp->box[3] : 0; }
  void applyOrbit(Gesture& g, Owner& o);
  void applyPinch(Gesture& g, Owner& o, Pinch& p);
  void restartPinch(Gesture& g, Owner& o, Pinch& p);
  void orbitInertia(NodeInst* camera, Anim& a);
  void releaseOrbit(Gesture& g, Owner& o, double t, bool cancelled);
  void move(Gesture& g, double x, double y, double t);
  void cancelPress(Gesture& g);
  bool claim(Gesture& g, NodeInst* c, char dir);
  void applyDrag(Gesture& g, Owner& o);
  void applyScroll(Gesture& g, Owner& o);
  void setScroll(NodeInst* n, double sx, double sy);
  void velocity(const Gesture& g, double tUp, double* vx, double* vy);
  void up(Gesture& g, double t, bool cancelled);
  void releaseScroll(Owner& o, double vx, double vy);
  void wheel(double x, double y, double dx, double dy);
  double bounceStop(const double o[2], const double v[2], const double max[2], NodeInst* n,
                    double tEnd);
  void snapsOf(NodeInst* n, const Value& snap, const std::string& axis, SnapPoints* x, bool* hasX,
               SnapPoints* y, bool* hasY);
  void glideTo(NodeInst* n, const double from[2], const double to[2], int end);
  void spring(NodeInst* n, Anim& a);
  void inertia(NodeInst* n, Anim& a);
  void glide(NodeInst* n, Anim& a);
  void wheelSettle(NodeInst* n, Anim& a);

  Anim* animOf(NodeInst* n);
  void setAnim(NodeInst* n, const Anim& a);
  void eraseAnim(NodeInst* n);

  InputHost& host_;
  bool hasGesture_ = false;
  Gesture gesture_;
  /** Scroll animations, in insertion order. */
  std::vector<std::pair<NodeInst*, Anim>> anims_;
  NodeInst* hoverNode_ = nullptr;
};

/** Focus (P1, 05 § 5.7.5). */
class FocusManager {
 public:
  struct Host {
    std::function<std::vector<NodeInst*>()> candidates;
    std::function<void(NodeInst*, const std::string&, const Value&)> fire;
    std::function<void(NodeInst*, const std::string&, const Value&)> queue;
    std::function<void(NodeInst*, bool)> setFocused;
  };
  explicit FocusManager(Host host) : host_(std::move(host)) {}
  NodeInst* focused();
  void reset() { node_ = nullptr; }
  void move(bool next);
  void set(NodeInst* n, bool queued);
  void activate();
  void dropDead() {
    if (node_ != nullptr && node_->destroyed) node_ = nullptr;
  }
  /** The focused node, as held (the player's `sweep`). */
  NodeInst* held() const { return node_; }

 private:
  Host host_;
  NodeInst* node_ = nullptr;
};

/** `"next"`, `"prev"`, `"activate"` or "" for a key (05 § 5.7.5). */
std::string focusKey(const std::string& key, bool shift);

}  // namespace artz::logic
