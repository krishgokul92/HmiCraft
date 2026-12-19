/**
 * glTF clips of a model node (03 § 3.3 `playClip`/`stopClip`, 05 § 5.12), as
 * `packages/runtime-core/src/clips.ts` plays them: each clip has a play time that advances with
 * virtual time × speed, a weight that fades in or out, and loop modes.
 */
#pragma once
#include <functional>
#include <memory>
#include <string>
#include <vector>

namespace artz::logic {

struct ClipOptions {
  /** "none", "loop" or "pingpong". */
  std::string loop = "none";
  double speed = 1;
  bool reverse = false;
  double fadeMs = 0;
  bool clampWhenFinished = true;
};

struct ClipFade {
  double from = 0, to = 0, elapsed = 0, duration = 0;
};

struct ClipInst {
  std::string name;
  ClipOptions options;
  /** Play time since the clip (re)started, ms (× speed). */
  double tau = 0;
  /** Where it (re)started in the clip; none: its start (or its end, reversed). */
  bool hasStartPos = false;
  double startPos = 0;
  /** Virtual time it was last advanced to. */
  double at = 0;
  double weight = 1;
  bool hasFade = false;
  ClipFade fade;
  bool stopping = false;
  bool finished = false;
};

/** A clip's duration in ms, or false while the model is not loaded or lacks the clip. */
using DurationOf = std::function<bool(const std::string&, double*)>;

struct ClipPosition {
  double pos = 0;
  bool ended = false;
};

ClipPosition clipPosition(const ClipInst& c, double d);

/** What a model sends to draw: a clip at a time with a weight. */
struct ClipPose {
  std::string clip;
  double timeMs = 0;
  double weight = 1;
};

class ModelClips {
 public:
  /** Clips that play or fade, oldest first. Shared: `await` keeps a clip it waits for. */
  std::vector<std::shared_ptr<ClipInst>> clips;

  void play(const std::string& name, const ClipOptions& options, double now, const DurationOf& durationOf);
  /** `name` empty: every clip. True if a clip was affected. */
  bool stop(const std::string* name, double fadeMs, double now, const DurationOf& durationOf);
  void advance(double now, const DurationOf& durationOf);
  /** Keeps every clip where it is (an inactive screen). */
  void hold(double now);
  /** After the model (re)loaded: drops clips it lacks (their names), ends finished ones. */
  std::vector<std::string> settle(const DurationOf& durationOf);
  std::vector<ClipPose> poses(const DurationOf& durationOf) const;
  size_t size() const { return clips.size(); }

 private:
  void end(const std::shared_ptr<ClipInst>& c);
  void remove(const std::shared_ptr<ClipInst>& c);
};

}  // namespace artz::logic
