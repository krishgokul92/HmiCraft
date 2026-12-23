/**
 * Layout (05 § 5.4), as `packages/runtime-core/src/layout.ts`: absolute layout with constraints,
 * fill, hug and min/max (05 § 5.4.1), and the boxes of hosted document instances. Stacks
 * (05 § 5.4.2), grids (05 § 5.4.3) and virtualized repeaters come with step 5b.
 */
#pragma once
#include <string>

#include "internal.h"
#include "stack.h"

namespace artz::logic {

/** A prop's displayed value, or none for a prop the type does not have. */
const Value& propValue(const NodeInst* n, const char* prop);
double numProp(const NodeInst* n, const char* prop, double fallback);
bool isVisibleProp(const NodeInst* n);
bool isContainerType(const NodeInst* n);
bool isStack(const NodeInst* n);
bool isGrid(const NodeInst* n);
bool isVirtual(const NodeInst* n);
bool isLiveHost(const NodeInst* n);
bool inFlowOf(const NodeInst* n);
void insetsOf(const Value& v, double out[4]);

/** A size on one axis: a number, `hug` or `fill`. */
struct AxisSize {
  enum Kind : uint8_t { kNumber, kHug, kFill } kind = kNumber;
  double value = 0;
};
AxisSize sizeProp(const NodeInst* n, bool horizontal);

/** What layout needs from the player. */
class LayoutEnv {
 public:
  int pass = 0;
  /** Measured content width of a leaf with `width: "hug"`; `maxWidth` bounds wrapping text. */
  virtual double contentWidth(NodeInst* n, bool bounded, double maxWidth) = 0;
  /** Measured content height of a leaf with `height: "hug"`, given its final width. */
  virtual double contentHeight(NodeInst* n, double width) = 0;
  /** Reference size of a screen document instance: its `designSize`, else the device size. */
  virtual void designSize(DocInst* doc, double* w, double* h) = 0;
  /** Stores a layout result (null: excluded). */
  virtual void setBox(NodeInst* n, const double* box) = 0;
  virtual void counted(NodeInst* n) = 0;
  virtual void warn(NodeInst* n, const std::string& code, const std::string& message) = 0;
  /** Something that is not built yet was needed. */
  virtual void notBuilt(const std::string& what) = 0;
  /** The Yoga engine (05 § 5.4.2). */
  virtual StackEngine& stack() = 0;

 protected:
  ~LayoutEnv() = default;
};

/** Lays out a node and its subtree in its parent's frame (05 § 5.4). */
void layoutNode(LayoutEnv& env, NodeInst* n, const std::shared_ptr<Frame>& frame,
                const std::shared_ptr<RootSpec>& root);
/** Brings a queued node's Yoga state up to date. */
void syncStack(LayoutEnv& env, NodeInst* n);

/** True if what `n` holds decides its size on an axis. */
bool sizedByContent(const NodeInst* n, bool horizontal);

/** True if a change to a child of `p` can change `p`'s own layout. */
bool sizedByChildren(LayoutEnv& env, NodeInst* p);

}  // namespace artz::logic
