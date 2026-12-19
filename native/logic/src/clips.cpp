#include "clips.h"

#include <algorithm>
#include <cmath>

namespace artz::logic {

ClipPosition clipPosition(const ClipInst& c, double d) {
  if (!(d > 0)) return {0, c.options.loop == "none"};
  const double dir = c.options.reverse ? -1 : 1;
  const double start = c.hasStartPos ? c.startPos : c.options.reverse ? d : 0;
  const double x = start + dir * c.tau;
  if (c.options.loop == "loop") return {std::fmod(std::fmod(x, d) + d, d), false};
  if (c.options.loop == "pingpong") {
    const double period = 2 * d;
    const double m = std::fmod(std::fmod(x, period) + period, period);
    return {m <= d ? m : period - m, false};
  }
  if (x >= d) return {d, dir > 0};
  if (x <= 0) return {0, dir < 0};
  return {x, false};
}

void ModelClips::remove(const std::shared_ptr<ClipInst>& c) {
  clips.erase(std::remove(clips.begin(), clips.end(), c), clips.end());
}

void ModelClips::play(const std::string& name, const ClipOptions& options, double now,
                      const DurationOf& durationOf) {
  advance(now, durationOf);
  std::shared_ptr<ClipInst> existing;
  for (const auto& c : clips) {
    if (c->name == name) {
      existing = c;
      break;
    }
  }
  const double fade = options.fadeMs > 0 ? options.fadeMs : 0;
  if (fade > 0) {
    for (const auto& c : clips) {
      if (c == existing) continue;
      c->stopping = true;
      c->hasFade = true;
      c->fade = {c->weight, 0, 0, fade};
    }
  }
  if (existing) {
    double d = 0;
    const bool known = durationOf(name, &d);
    const double startPos = known ? clipPosition(*existing, d).pos : 0;
    existing->options = options;
    existing->tau = 0;
    existing->hasStartPos = known;
    existing->startPos = startPos;
    existing->finished = false;
    existing->stopping = false;
    existing->hasFade = fade > 0 && existing->weight < 1;
    if (existing->hasFade) existing->fade = {existing->weight, 1, 0, fade};
    if (fade == 0) existing->weight = 1;
    remove(existing);
    clips.push_back(existing);
    return;
  }
  auto c = std::make_shared<ClipInst>();
  c->name = name;
  c->options = options;
  c->at = now;
  c->weight = fade > 0 ? 0 : 1;
  c->hasFade = fade > 0;
  if (fade > 0) c->fade = {0, 1, 0, fade};
  clips.push_back(c);
}

bool ModelClips::stop(const std::string* name, double fadeMs, double now, const DurationOf& durationOf) {
  advance(now, durationOf);
  bool changed = false;
  const std::vector<std::shared_ptr<ClipInst>> list = clips;
  for (const auto& c : list) {
    if (name != nullptr && c->name != *name) continue;
    changed = true;
    if (fadeMs > 0 && c->weight > 0) {
      c->stopping = true;
      c->hasFade = true;
      c->fade = {c->weight, 0, 0, fadeMs};
    } else {
      remove(c);
    }
  }
  return changed;
}

void ModelClips::advance(double now, const DurationOf& durationOf) {
  const std::vector<std::shared_ptr<ClipInst>> list = clips;
  for (const auto& c : list) {
    const double dt = now - c->at;
    c->at = now;
    if (dt <= 0) continue;
    if (c->hasFade) {
      c->fade.elapsed += dt;
      const double k = c->fade.duration > 0 ? std::min(1.0, c->fade.elapsed / c->fade.duration) : 1;
      c->weight = c->fade.from + (c->fade.to - c->fade.from) * k;
      if (k >= 1) {
        c->weight = c->fade.to;
        c->hasFade = false;
        if (c->stopping) {
          remove(c);
          continue;
        }
      }
    }
    if (c->finished) continue;
    c->tau += dt * c->options.speed;
    double d = 0;
    if (durationOf(c->name, &d) && clipPosition(*c, d).ended) end(c);
  }
}

void ModelClips::hold(double now) {
  for (const auto& c : clips) c->at = now;
}

void ModelClips::end(const std::shared_ptr<ClipInst>& c) {
  if (c->options.clampWhenFinished) c->finished = true;
  else remove(c);
}

std::vector<std::string> ModelClips::settle(const DurationOf& durationOf) {
  std::vector<std::string> dropped;
  const std::vector<std::shared_ptr<ClipInst>> list = clips;
  for (const auto& c : list) {
    double d = 0;
    if (!durationOf(c->name, &d)) {
      dropped.push_back(c->name);
      remove(c);
    } else if (!c->finished && clipPosition(*c, d).ended) {
      end(c);
    }
  }
  return dropped;
}

std::vector<ClipPose> ModelClips::poses(const DurationOf& durationOf) const {
  std::vector<ClipPose> out;
  for (const auto& c : clips) {
    double d = 0;
    if (!durationOf(c->name, &d) || c->weight <= 0) continue;
    out.push_back({c->name, clipPosition(*c, d).pos, c->weight});
  }
  return out;
}

}  // namespace artz::logic
