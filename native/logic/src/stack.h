/**
 * Stack layout through Yoga (05 § 5.4.2), as `packages/runtime-core/src/stack.ts`: only stack
 * containers and their children have Yoga nodes; nested stacks share one Yoga tree (an island);
 * every other child is a Yoga leaf with a measure function. Yoga computes in 32-bit floats and
 * rounds nothing (05 § 5.4.5).
 */
#pragma once
#include <functional>
#include <optional>
#include <unordered_map>

#include "internal.h"

namespace artz::logic {

/** What the stack engine needs from the rest of layout during one pass. */
class StackHooks {
 public:
  /** "number", "hug" or "fill" with the number (02 § 2.6.10: hug instances take their root's). */
  virtual void effectiveSize(NodeInst* n, bool h, int* kind, double* value) = 0;
  /** Content size of a Yoga leaf: known sizes, and an upper bound for wrapping text. */
  virtual void measureLeaf(NodeInst* n, std::optional<double> w, std::optional<double> h,
                           std::optional<double> availW, double* outW, double* outH) = 0;
  virtual void layoutLeafBody(NodeInst* n, double width, double height) = 0;
  /** Lays out an `ignoreLayout` child absolutely inside the stack's box. */
  virtual void layoutOutOfFlow(NodeInst* n, const std::shared_ptr<Frame>& frame) = 0;
  virtual void clear(NodeInst* n) = 0;
  virtual void visit(NodeInst* n, const std::shared_ptr<Frame>& frame) = 0;
  virtual void setBox(NodeInst* n, const double* box) = 0;
  virtual std::optional<double> childRef(NodeInst* n, bool h) = 0;
  virtual bool refsChanged(NodeInst* n) = 0;
  /** The number of the layout pass. */
  virtual int pass() = 0;

 protected:
  ~StackHooks() = default;
};

class StackEngine {
 public:
  StackEngine();
  ~StackEngine();
  StackEngine(const StackEngine&) = delete;
  StackEngine& operator=(const StackEngine&) = delete;

  /** Content size of an island root for known sizes (none: hug); leaves it laid out. */
  void measure(NodeInst* n, std::optional<double> w, std::optional<double> h, StackHooks& hooks,
               double* outW, double* outH);
  /** Lays out an island root's children for its final size and reads back what changed. */
  void body(NodeInst* n, double w, double h, StackHooks& hooks);
  /** Brings a queued node's Yoga state up to date. */
  void sync(NodeInst* n, StackHooks& hooks);
  /** Marks a measured leaf dirty because its content changed. */
  void contentChanged(NodeInst* n);
  /** Frees a node's Yoga node and detaches it from its Yoga parent. */
  void release(NodeInst* n);
  /** Forgets what it keeps of nodes that `gone` says are about to be freed. */
  void forget(const std::function<bool(NodeInst*)>& gone);
  /** Frees every Yoga node (a new load). */
  void reset();

  /** The measure function of every leaf. */
  static void measureLeafCallback(void* node, float width, int widthMode, float height,
                                  int heightMode, float* outWidth, float* outHeight);

 private:
  struct StyleValue {
    /** 0: a number; 1: auto; 2: unset. */
    int kind = 2;
    double v = 0;
    bool operator==(const StyleValue& o) const { return kind == o.kind && (kind != 0 || v == o.v); }
  };
  static constexpr int kStyleKeys = 20;
  struct Styles {
    bool set[kStyleKeys] = {};
    StyleValue value[kStyleKeys];
    int shape = -1;
  };

  bool ensureCreated(NodeInst* n);
  void applyStyle(NodeInst* n);
  void put(NodeInst* n, int key, StyleValue v);
  void applyContainerStyle(NodeInst* n);
  void applyMemberStyle(NodeInst* n, bool row);
  void syncKids(NodeInst* c);
  void setRootSize(NodeInst* n, std::optional<double> w, std::optional<double> h);
  void calculate(NodeInst* n, std::optional<double> w, std::optional<double> h);
  void forgetStarts(NodeInst* c);
  int shapeOf(NodeInst* n);
  void readKids(NodeInst* c, double w, double h);
  void measureLeaf(NodeInst* n, float w, int wm, float h, int hm, float* outW, float* outH);

  void* config_ = nullptr;
  StackHooks* hooks_ = nullptr;
  NodeInst* lastMeasured_ = nullptr;
  std::unordered_map<NodeInst*, bool> measured_;
  std::unordered_map<NodeInst*, Styles> styles_;
  std::vector<NodeInst*> live_;
  /** Leaves with children that were measured since the last `body`. */
  std::vector<NodeInst*> tried_;

  friend struct StackScope;
};

}  // namespace artz::logic
