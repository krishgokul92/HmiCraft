#include "anim.h"

#include <algorithm>
#include <cmath>
#include <limits>

#include "data.h"
#include "artz/logic/values.h"

namespace artz::logic {

namespace {

bool finiteAtLeast0(const Value* v, double* out) {
  if (v == nullptr || !v->isNumber() || !std::isfinite(v->asNumber()) || v->asNumber() < 0) {
    return false;
  }
  *out = v->asNumber();
  return true;
}

std::string loopModeOf(const Value* v) {
  if (v == nullptr || !v->isString()) return std::string();
  const std::string s = utf8(*v);
  return s == "none" || s == "loop" || s == "pingpong" ? s : std::string();
}

std::string fillOf(const Value* v) {
  if (v == nullptr || !v->isString()) return std::string();
  const std::string s = utf8(*v);
  return s == "commit" || s == "release" ? s : std::string();
}

Easing easingOr(const Value* v) {
  Easing e;
  if (v != nullptr && easingOf(*v, &e)) return e;
  return Easing();
}

bool parseTrack(const Value& raw, int index, TrackDef* out) {
  if (!raw.isObject() || !isString(field(raw, "target")) || !isString(field(raw, "prop"))) {
    return false;
  }
  out->index = index;
  out->target = stringField(raw, "target");
  out->prop = stringField(raw, "prop");
  if (const Value* keys = field(raw, "keys"); keys != nullptr && keys->isList()) {
    for (uint32_t ki = 0; ki < keys->size(); ki++) {
      const Value& k = keys->item(ki);
      const Value* v = field(k, "v");
      double t = 0;
      if (!k.isObject() || v == nullptr || !finiteAtLeast0(field(k, "t"), &t)) continue;
      out->keys.push_back({static_cast<int>(ki), t, *v, easingOr(field(k, "easing"))});
    }
  }
  if (out->keys.empty()) return false;
  // Stable: keys with the same `t` keep their order (the later one wins at that time).
  std::stable_sort(out->keys.begin(), out->keys.end(), [](const KeyDef& a, const KeyDef& b) {
    return a.t < b.t || (a.t == b.t && a.index < b.index);
  });
  out->leadEasing = easingOr(field(raw, "leadEasing"));
  return true;
}

struct Timing {
  double durationMs;
  std::string loop;
  int repeat;
  bool reverse;
};

void timelineAt(const Timing& tm, double tau, double* outPos, bool* outEnded) {
  const double d = tm.durationMs;
  if (d <= 0) {
    *outPos = 0;
    *outEnded = true;
    return;
  }
  const double t = std::max(0.0, tau);
  double pos;
  bool ended;
  if (tm.loop == "none") {
    ended = t >= d;
    pos = std::min(t, d);
  } else {
    const double cycles = tm.repeat > 0 ? tm.repeat : std::numeric_limits<double>::infinity();
    ended = t >= cycles * d;
    double c;
    double u;
    if (ended) {
      c = cycles - 1;
      u = d;
    } else {
      c = std::floor(t / d);
      u = t - c * d;
      if (u >= d) {
        c += 1;
        u = 0;
      } else if (u < 0) {
        u = 0;
      }
    }
    pos = tm.loop == "pingpong" && std::fmod(c, 2) == 1 ? d - u : u;
  }
  *outPos = tm.reverse ? d - pos : pos;
  *outEnded = ended;
}

double tauAt(double durationMs, double pos, bool reverse) {
  const double p = std::min(std::max(0.0, pos), std::max(0.0, durationMs));
  return reverse ? durationMs - p : p;
}

Value mixValues(const std::string& kind, const Value& a, const Value& b, double k) {
  if (kind != "switch") {
    const Value v = interpolate(kind, a, b, k);
    if (!v.isNone()) return v;
  }
  return k >= 1 ? b : a;
}

Value sampleKeys(const std::vector<ResolvedKey>& keys, double pos, const Value& lead,
                 const Easing& leadEasing, const std::string& kind) {
  const ResolvedKey& first = keys[0];
  if (pos < first.t) return mixValues(kind, lead, first.value, leadEasing(pos / first.t));
  size_t i = keys.size() - 1;
  while (i > 0 && keys[i].t > pos) i--;
  const ResolvedKey& a = keys[i];
  if (i + 1 >= keys.size()) return a.value;
  const ResolvedKey& b = keys[i + 1];
  return mixValues(kind, a.value, b.value, a.easing((pos - a.t) / (b.t - a.t)));
}

void fadeAt(const Fade& f, double t, bool frozen, double* share, bool* done) {
  const double e = f.elapsed + (frozen ? 0 : t - f.since);
  if (!(f.ms > 0) || e >= f.ms) {
    *share = f.to;
    *done = true;
    return;
  }
  Easing fade;
  fade.name = "easeInOutCubic";
  *share = f.from + (f.to - f.from) * fade(std::max(0.0, e) / f.ms);
  *done = false;
}

struct Contribution {
  Value value;
  Value first;
  double share;
  int rank;
  bool add;
  double weight;
};

bool isNum(const Value& v) { return v.isNumber() && std::isfinite(v.asNumber()); }

bool numbersOf(const Value& v, uint32_t length, std::vector<double>* out) {
  out->clear();
  if (isNum(v)) {
    out->assign(length, v.asNumber());
    return true;
  }
  if (!v.isList() || v.size() != length) return false;
  for (uint32_t i = 0; i < length; i++) {
    if (!isNum(v.item(i))) return false;
    out->push_back(v.item(i).asNumber());
  }
  return true;
}

Value addOn(const Value& below, const Value& value, const Value& first, double k) {
  if (isNum(below) && isNum(value) && isNum(first)) {
    return Value::number(below.asNumber() + (value.asNumber() - first.asNumber()) * k);
  }
  const Value* list = below.isList() ? &below : value.isList() ? &value : first.isList() ? &first : nullptr;
  if (list == nullptr) return Value();
  std::vector<double> b;
  std::vector<double> v;
  std::vector<double> f;
  if (!numbersOf(below, list->size(), &b) || !numbersOf(value, list->size(), &v) ||
      !numbersOf(first, list->size(), &f)) {
    return Value();
  }
  ListBuilder out(list->size());
  for (size_t i = 0; i < b.size(); i++) out.add(Value::number(b[i] + (v[i] - f[i]) * k));
  return out.finish();
}

bool canAdd(const std::string& kind) {
  return kind == "linear" || kind == "linearRound" || kind == "size" || kind == "perComponent";
}

Value clampTo(const PropDef& def, const Value& v) {
  if (!isNum(v)) return v;
  double out = def.type == "integer" ? roundHalfAway(v.asNumber()) : v.asNumber();
  if (def.hasMin && out < def.min) out = def.min;
  if (def.hasMax && out > def.max) out = def.max;
  return Value::number(out);
}

bool covers(const Contribution& c) { return !c.add && c.weight >= 1 && c.share >= 1; }

Value compose(const std::vector<Contribution>& list, const Value& base, const std::string& kind,
              const PropDef& def) {
  size_t i = list.size() - 1;
  // Below the topmost full contribution of an `override` layer nothing counts.
  while (i > 0 && !covers(list[i])) i--;
  Value v = base;
  bool added = false;
  while (i < list.size()) {
    const int rank = list[i].rank;
    const Value below = v;
    double weight = 1;
    bool over = false;
    for (; i < list.size() && list[i].rank == rank; i++) {
      const Contribution& c = list[i];
      weight = c.weight;
      if (c.add && canAdd(kind)) {
        const Value sum = addOn(v, c.value, c.first, c.share * c.weight);
        if (!sum.isNone()) {
          v = sum;
          added = true;
          continue;
        }
      }
      over = true;
      v = blendOver(kind, v, c.value, c.share);
    }
    if (over) v = blendOver(kind, below, v, weight);
  }
  return added ? clampTo(def, v) : v;
}

bool sameValue(const Value& a, const Value& b) { return a.identical(b) || jsonEqual(a, b); }

bool inEntry(const NodeInst* n, int i, const TrackState* tr) {
  const auto it = n->l4.find(i);
  if (it == n->l4.end()) return false;
  for (const auto& t : it->second->tracks) {
    if (t.get() == tr) return true;
  }
  return false;
}

}  // namespace

Value blendOver(const std::string& kind, const Value& a, const Value& b, double k) {
  if (k >= 1) return b;
  if (k <= 0) return a;
  if (kind != "switch") {
    const Value v = interpolate(kind, a, b, k);
    if (!v.isNone()) return v;
  }
  return k >= 0.5 ? b : a;
}

std::vector<std::shared_ptr<AnimationDef>> animationsOf(const Value& doc) {
  std::vector<std::shared_ptr<AnimationDef>> out;
  const Value* list = field(doc, "animations");
  if (list == nullptr || !list->isList()) return out;
  for (uint32_t index = 0; index < list->size(); index++) {
    const Value& a = list->item(index);
    if (!a.isObject() || !isString(field(a, "name")) || stringField(a, "name").empty()) continue;
    const std::string name = stringField(a, "name");
    // Names are unique in a document (03 § 3.5): the first one wins.
    bool seen = false;
    for (const auto& d : out) seen = seen || d->name == name;
    if (seen) continue;
    auto def = std::make_shared<AnimationDef>();
    def->index = static_cast<int>(index);
    def->name = name;
    def->source = a;
    finiteAtLeast0(field(a, "durationMs"), &def->durationMs);
    const std::string loop = loopModeOf(field(a, "loop"));
    def->loop = loop.empty() ? "none" : loop;
    const Value* repeat = field(a, "repeat");
    def->repeat = repeat != nullptr && repeat->isNumber() && repeat->asNumber() >= 0 &&
                          std::floor(repeat->asNumber()) == repeat->asNumber() &&
                          std::isfinite(repeat->asNumber())
                      ? static_cast<int>(repeat->asNumber())
                      : 0;
    const Value* autoplay = field(a, "autoplay");
    def->autoplay = autoplay != nullptr && autoplay->isBoolean() && autoplay->asBoolean();
    const std::string fill = fillOf(field(a, "fill"));
    def->fill = fill.empty() ? "commit" : fill;
    const Value* layer = field(a, "layer");
    def->hasLayer = layer != nullptr && layer->isString() && !layer->asText().empty();
    if (def->hasLayer) def->layer = utf8(*layer);
    finiteAtLeast0(field(a, "fadeInMs"), &def->fadeInMs);
    finiteAtLeast0(field(a, "fadeOutMs"), &def->fadeOutMs);
    if (const Value* tracks = field(a, "tracks"); tracks != nullptr && tracks->isList()) {
      for (uint32_t ti = 0; ti < tracks->size(); ti++) {
        TrackDef t;
        if (parseTrack(tracks->item(ti), static_cast<int>(ti), &t)) def->tracks.push_back(t);
      }
    }
    out.push_back(def);
  }
  return out;
}

std::shared_ptr<AnimationDef> findAnimation(const Value& doc, const std::string& name) {
  for (const auto& d : animationsOf(doc)) {
    if (d->name == name) return d;
  }
  return nullptr;
}

std::vector<LayerDef> layersOf(const Value& doc) {
  std::vector<LayerDef> out;
  const Value* list = field(doc, "animationLayers");
  if (list == nullptr || !list->isList()) return out;
  for (uint32_t index = 0; index < list->size(); index++) {
    const Value& l = list->item(index);
    if (!l.isObject() || !isString(field(l, "name")) || stringField(l, "name").empty()) continue;
    const std::string name = stringField(l, "name");
    bool seen = false;
    for (const auto& d : out) seen = seen || d.name == name;
    if (seen) continue;
    LayerDef d;
    d.index = static_cast<int>(index);
    d.name = name;
    d.add = stringField(l, "blend") == "add";
    const Value* w = field(l, "weight");
    d.weight = w == nullptr ? Value() : *w;
    out.push_back(d);
  }
  return out;
}

double weightOf(const Value& v) {
  return isNum(v) ? std::min(1.0, std::max(0.0, v.asNumber())) : 1;
}

// Animator ---------------------------------------------------------------------------------------

void Animator::clear() {
  for (const auto& a : list_) a->done = true;
  list_.clear();
  scrubs_.clear();
  dirty_.clear();
}

double Animator::tauOf(const AnimInst& a) {
  return a.paused || a.suspended ? a.tau : a.tau + (host_.animNow() - a.since) * a.speed;
}

void Animator::at(const AnimInst& a, double* pos, bool* ended) {
  timelineAt({a.def->durationMs, a.loop.empty() ? a.def->loop : a.loop, a.def->repeat, a.reverse},
             tauOf(a), pos, ended);
}

void Animator::freeze(AnimInst& a) {
  a.tau = tauOf(a);
  a.since = host_.animNow();
}

LayerPlace Animator::placeOf(const AnimInst& a) {
  LayerPlace place;
  if (a.kind != "play" || !a.def->hasLayer) return place;
  if (!host_.layerPlace(a.doc, a.def->layer, &place)) return LayerPlace();
  return place;
}

void Animator::setFade(AnimInst& a, double to, double ms) {
  a.hasFade = true;
  a.fade = {a.share, to, ms, 0, host_.animNow()};
}

void Animator::markAll(AnimInst& a) {
  for (const auto& tr : a.tracks) {
    NodeInst* n = tr->node;
    if (n != nullptr && !n->destroyed && inEntry(n, tr->index, tr.get())) mark(n, tr->index);
  }
}

bool Animator::blendStep(AnimInst& a) {
  const LayerPlace place = placeOf(a);
  if (place.rank != a.place.rank || place.add != a.place.add || place.weight != a.place.weight) {
    const bool moved = place.rank != a.place.rank;
    a.place = place;
    if (moved) {
      for (const auto& tr : a.tracks) {
        if (tr->node == nullptr) continue;
        const auto it = tr->node->l4.find(tr->index);
        if (it != tr->node->l4.end() && inEntry(tr->node, tr->index, tr.get())) sort(*it->second);
      }
    }
    markAll(a);
  }
  if (a.hasFade) {
    double share = 0;
    bool done = false;
    fadeAt(a.fade, host_.animNow(), a.suspended, &share, &done);
    if (share != a.share) {
      a.share = share;
      markAll(a);
    }
    if (done) a.hasFade = false;
  }
  if (!a.leaving) return true;
  // It stays until the run that replaced it has faded in, or one that replaced that. When an
  // animation starts again and again within its `fadeInMs`, the newest run never gets so far.
  AnimInst* u = nullptr;
  for (AnimInst* next = a.until.get(); next != nullptr; next = next->until.get()) {
    u = next;
    if (u->done || u->share >= 1) return false;
  }
  if (u == nullptr) return a.hasFade;
  if (u->leaving) {
    // What replaced it blends out before it had faded in: they leave together.
    const double ms = u->def->fadeOutMs;
    a.until = nullptr;
    setFade(a, 0, ms);
  }
  return true;
}

void Animator::sort(L4Entry& entry) {
  std::stable_sort(entry.tracks.begin(), entry.tracks.end(),
                   [](const std::shared_ptr<TrackState>& x, const std::shared_ptr<TrackState>& y) {
                     if (x->anim->place.rank != y->anim->place.rank) {
                       return x->anim->place.rank < y->anim->place.rank;
                     }
                     return x->anim->seq < y->anim->seq;
                   });
}

Value Animator::blend(NodeInst* n, int i, L4Entry& entry, const Value& base) {
  std::vector<Contribution> live;
  const TrackState* top = nullptr;
  for (const auto& t : entry.tracks) {
    if (t->value.isNone()) continue;
    live.push_back({t->value, t->keys.empty() ? Value() : t->keys[0].value, t->anim->share,
                    t->anim->place.rank, t->anim->place.add, t->anim->place.weight});
    top = t.get();
  }
  if (top == nullptr) return base;
  if (covers(live.back())) return live.back().value;
  return compose(live, base, top->kind, n->info->defs[static_cast<size_t>(i)]);
}

std::vector<std::shared_ptr<TrackState>> Animator::buildTracks(
    AnimInst& a, const AnimationDef& def, const std::vector<std::shared_ptr<TrackState>>* keep) {
  std::vector<std::shared_ptr<TrackState>> out;
  for (const TrackDef& td : def.tracks) {
    auto tr = std::make_shared<TrackState>();
    tr->anim = &a;
    tr->def = &td;
    tr->path = a.doc->path + "/" + td.target;
    bindTrack(*tr);
    NodeInst* n = tr->node;
    const TrackState* old = nullptr;
    if (keep != nullptr) {
      for (const auto& k : *keep) {
        if (k->def->target == td.target && k->def->prop == td.prop) old = k.get();
      }
    }
    if (old != nullptr && old->node == n && old->index == tr->index) {
      tr->lead = old->lead;
    } else if (n != nullptr && tr->index >= 0) {
      tr->lead = host_.lead(n, tr->index, true);
    }
    out.push_back(tr);
  }
  return out;
}

NodeInst* Animator::bindTrack(TrackState& tr) {
  NodeInst* n = host_.nodeAt(tr.path);
  if (n != nullptr && n->destroyed) n = nullptr;
  tr.node = n;
  tr.index = -1;
  tr.resolved.clear();
  tr.resolvedOk.clear();
  tr.keys.clear();
  if (n == nullptr) {
    host_.animWarn(tr.anim->doc->path, "anim.unknownTarget",
                   "Animation \"" + tr.anim->name + "\": no node \"" + tr.def->target + "\"");
    return nullptr;
  }
  const int i = host_.propIndexOf(n, tr.def->prop);
  if (i < 0) {
    host_.animWarn(n->path, "anim.unknownProp",
                   "Animation \"" + tr.anim->name + "\": \"" + tr.def->prop +
                       "\" is not a prop of a " + n->type + " node");
    return n;
  }
  tr.index = i;
  tr.kind = n->info->defs[static_cast<size_t>(i)].interpolation;
  resolveKeys(tr, false);
  return n;
}

void Animator::resolveKeys(TrackState& tr, bool tokensOnly) {
  NodeInst* n = tr.node;
  if (n == nullptr || tr.index < 0) return;
  const std::vector<ResolvedKey> prev = tr.resolved;
  const std::vector<bool> prevOk = tr.resolvedOk;
  tr.resolved.assign(tr.def->keys.size(), ResolvedKey());
  tr.resolvedOk.assign(tr.def->keys.size(), false);
  for (size_t ki = 0; ki < tr.def->keys.size(); ki++) {
    const KeyDef& k = tr.def->keys[ki];
    if (tokensOnly && isBinding(k.v)) {
      if (ki < prev.size()) {
        tr.resolved[ki] = prev[ki];
        tr.resolvedOk[ki] = prevOk[ki];
      }
      continue;
    }
    Value v;
    if (host_.keyValue(*tr.anim, *tr.def, k, n, tr.index, &v)) {
      tr.resolved[ki] = {k.t, v, k.easing};
      tr.resolvedOk[ki] = true;
    }
  }
  tr.keys.clear();
  for (size_t ki = 0; ki < tr.resolved.size(); ki++) {
    if (tr.resolvedOk[ki]) tr.keys.push_back(tr.resolved[ki]);
  }
}

void Animator::forEachHeld(const std::function<void(NodeInst*, DocInst*)>& fn) const {
  const auto inst = [&](const std::shared_ptr<AnimInst>& a) {
    if (!a) return;
    fn(nullptr, a->doc);
    for (const auto& tr : a->tracks) {
      if (tr) fn(tr->node, nullptr);
    }
  };
  for (const auto& a : list_) inst(a);
  for (const auto& entry : scrubs_) inst(entry.second);
  for (const auto& d : dirty_) fn(d.first, nullptr);
}

NodeInst* Animator::liveNode(TrackState& tr) {
  NodeInst* n = tr.node;
  if (n != nullptr && !n->destroyed) return n;
  NodeInst* found = host_.nodeAt(tr.path);
  if (found == nullptr || found->destroyed) {
    tr.node = nullptr;
    return nullptr;
  }
  const Value lead = tr.lead;
  NodeInst* bound = bindTrack(tr);
  tr.lead = lead.isNone() && bound != nullptr && tr.index >= 0 ? host_.lead(bound, tr.index, true)
                                                               : lead;
  tr.value = Value();
  return tr.node;
}

void Animator::sample(AnimInst& a, double pos) {
  for (const auto& tr : a.tracks) {
    NodeInst* n = liveNode(*tr);
    if (n == nullptr || tr->index < 0 || tr->keys.empty()) continue;
    // Scrubs lead from the displayed value without the animation layer. In an `add` layer the
    // first key is "no change", also before it.
    const Value lead = a.kind == "scrub" ? host_.lead(n, tr->index, false)
                       : a.place.add     ? tr->keys[0].value
                                         : tr->lead;
    const Value v = sampleKeys(tr->keys, pos, lead, tr->def->leadEasing, tr->kind);
    if (v.isNone()) continue;
    const bool shown = inEntry(n, tr->index, tr.get());
    if (shown && !tr->value.isNone() && sameValue(v, tr->value)) continue;
    tr->value = v;
    if (shown) mark(n, tr->index);
    else claim(tr, n);
  }
}

void Animator::claim(const std::shared_ptr<TrackState>& tr, NodeInst* n) {
  auto it = n->l4.find(tr->index);
  if (it == n->l4.end()) {
    auto entry = std::make_shared<L4Entry>();
    entry->tracks.push_back(tr);
    entry->value = tr->value;
    n->l4[tr->index] = entry;
  } else {
    it->second->tracks.push_back(tr);
    sort(*it->second);
  }
  mark(n, tr->index);
}

void Animator::release(const std::shared_ptr<TrackState>& tr) {
  NodeInst* n = tr->node;
  if (n == nullptr || n->destroyed) return;
  const auto it = n->l4.find(tr->index);
  if (it == n->l4.end()) return;
  auto& tracks = it->second->tracks;
  const auto at = std::find(tracks.begin(), tracks.end(), tr);
  if (at == tracks.end()) return;
  tracks.erase(at);
  if (tracks.empty()) n->l4.erase(it);
  mark(n, tr->index);
}

void Animator::mark(NodeInst* n, int i) {
  for (auto& e : dirty_) {
    if (e.first == n) {
      if (std::find(e.second.begin(), e.second.end(), i) == e.second.end()) e.second.push_back(i);
      return;
    }
  }
  dirty_.push_back({n, {i}});
}

void Animator::flush() {
  while (!dirty_.empty()) {
    std::vector<std::pair<NodeInst*, std::vector<int>>> batch;
    batch.swap(dirty_);
    for (const auto& e : batch) {
      NodeInst* n = e.first;
      if (n->destroyed) continue;
      for (const int i : e.second) {
        const auto it = n->l4.find(i);
        if (it != n->l4.end()) {
          it->second->value = blend(n, i, *it->second, host_.lead(n, i, false));
        }
      }
      host_.showL4(n, e.second);
    }
  }
}

std::shared_ptr<AnimInst> Animator::create(DocInst* doc, const std::shared_ptr<AnimationDef>& def,
                                           const std::string& kind,
                                           const std::vector<std::shared_ptr<TrackState>>* keep) {
  auto a = std::make_shared<AnimInst>();
  a->doc = doc;
  a->name = def->name;
  a->kind = kind;
  a->def = def;
  a->seq = nextSeq_++;
  a->since = host_.animNow();
  a->paused = kind != "play";
  a->place = placeOf(*a);
  a->tracks = buildTracks(*a, *def, keep);
  return a;
}

void Animator::remove(const std::shared_ptr<AnimInst>& a) {
  a->done = true;
  list_.erase(std::remove(list_.begin(), list_.end(), a), list_.end());
  if (a->kind == "play") {
    const auto it = a->doc->anims.find(a->name);
    if (it != a->doc->anims.end() && it->second == a) a->doc->anims.erase(it);
  }
}

std::shared_ptr<AnimInst> Animator::play(DocInst* doc, const std::shared_ptr<AnimationDef>& def,
                                         const PlayOptions& opts) {
  const auto found = doc->anims.find(def->name);
  const std::shared_ptr<AnimInst> existing = found == doc->anims.end() ? nullptr : found->second;
  double tau = 0;
  const std::vector<std::shared_ptr<TrackState>>* keep = nullptr;
  if (opts.from == "current" && existing) {
    double pos = 0;
    bool ended = false;
    at(*existing, &pos, &ended);
    tau = tauAt(def->durationMs, pos, opts.reverse);
    keep = &existing->tracks;
  } else if (opts.from == "ms") {
    tau = tauAt(def->durationMs, opts.fromMs, opts.reverse);
  }
  std::shared_ptr<AnimInst> a = create(doc, def, "play", keep);
  a->speed = opts.speed;
  a->reverse = opts.reverse;
  a->loop = opts.loop;
  a->tau = tau;
  a->suspended = host_.inactive(doc);
  if (opts.from == "current" && existing) {
    // It goes on: so does its fade.
    a->share = existing->share;
    a->hasFade = existing->hasFade;
    a->fade = existing->fade;
  } else if (def->fadeInMs > 0) {
    a->share = 0;
    setFade(*a, 1, def->fadeInMs);
  }
  if (existing) {
    if (a->share < 1 && opts.from != "current") {
      // The old run stays below the new one until that has faded in.
      existing->leaving = true;
      existing->until = a;
    } else {
      remove(existing);
      for (const auto& tr : existing->tracks) release(tr);
    }
  }
  list_.push_back(a);
  doc->anims[def->name] = a;
  double pos = 0;
  bool ended = false;
  at(*a, &pos, &ended);
  sample(*a, pos);
  flush();
  return a;
}

void Animator::autoplay(DocInst* doc) {
  for (const auto& def : animationsOf(doc->source)) {
    if (def->autoplay) play(doc, def, PlayOptions());
  }
}

void Animator::finish(const std::shared_ptr<AnimInst>& a, bool stopped, const std::string& fill,
                      bool event) {
  if (fill == "commit" && !a->place.add) {
    const double k = a->share * a->place.weight;
    for (const auto& tr : a->tracks) {
      NodeInst* n = tr->node;
      if (n == nullptr || n->destroyed || tr->index < 0 || tr->value.isNone()) continue;
      // A partial share commits what it showed, so nothing jumps.
      const Value v = k >= 1 ? tr->value
                             : blendOver(tr->kind, host_.lead(n, tr->index, false), tr->value, k);
      host_.commit(n, tr->index, v);
    }
  }
  if (event && a->def->fadeOutMs > 0 && a->share > 0) {
    const auto it = a->doc->anims.find(a->name);
    if (it != a->doc->anims.end() && it->second == a) a->doc->anims.erase(it);
    a->leaving = true;
    setFade(*a, 0, a->def->fadeOutMs);
  } else {
    remove(a);
    for (const auto& tr : a->tracks) release(tr);
  }
  if (event) host_.ended(a, stopped);
  flush();
}

bool Animator::stop(DocInst* doc, const std::string& name, const std::string& fill) {
  const auto it = doc->anims.find(name);
  if (it == doc->anims.end()) return false;
  const std::shared_ptr<AnimInst> a = it->second;
  blendStep(*a);
  double pos = 0;
  bool ended = false;
  at(*a, &pos, &ended);
  sample(*a, pos);
  finish(a, true, fill.empty() ? a->def->fill : fill, true);
  return true;
}

bool Animator::pause(DocInst* doc, const std::string& name) {
  const auto it = doc->anims.find(name);
  if (it == doc->anims.end() || it->second->paused) return false;
  AnimInst& a = *it->second;
  freeze(a);
  a.paused = true;
  double pos = 0;
  bool ended = false;
  at(a, &pos, &ended);
  sample(a, pos);
  flush();
  return true;
}

bool Animator::resume(DocInst* doc, const std::string& name) {
  const auto it = doc->anims.find(name);
  if (it == doc->anims.end() || !it->second->paused) return false;
  it->second->paused = false;
  it->second->since = host_.animNow();
  return true;
}

void Animator::advance() {
  const std::vector<std::shared_ptr<AnimInst>> list = list_;
  for (const auto& a : list) {
    if (a->done || a->kind != "play" || a->suspended) continue;
    if (!blendStep(*a)) {
      remove(a);
      for (const auto& tr : a->tracks) release(tr);
      continue;
    }
    if (a->paused) continue;
    double pos = 0;
    bool ended = false;
    at(*a, &pos, &ended);
    sample(*a, pos);
    if (ended && !a->leaving) finish(a, false, a->def->fill, true);
  }
  flush();
}

void Animator::cancelDoc(DocInst* doc) {
  if (list_.empty()) return;
  const std::vector<std::shared_ptr<AnimInst>> list = list_;
  for (const auto& a : list) {
    if (a->doc != doc) continue;
    remove(a);
    for (const auto& tr : a->tracks) release(tr);
  }
  doc->anims.clear();
}

void Animator::suspend(const std::function<bool(DocInst*)>& pred, bool suspended) {
  for (const auto& a : list_) {
    if (a->kind != "play" || a->suspended == suspended || !pred(a->doc)) continue;
    if (suspended) {
      freeze(*a);
      if (a->hasFade) a->fade.elapsed += host_.animNow() - a->fade.since;
      a->suspended = true;
    } else {
      a->suspended = false;
      a->since = host_.animNow();
      if (a->hasFade) a->fade.since = host_.animNow();
    }
  }
}

void Animator::contextChanged() {
  if (list_.empty()) return;
  const std::vector<std::shared_ptr<AnimInst>> list = list_;
  for (const auto& a : list) {
    if (a->done || a->kind == "scrub") continue;
    for (const auto& tr : a->tracks) resolveKeys(*tr, true);
    for (const auto& tr : a->tracks) tr->value = Value();
    double pos = 0;
    bool ended = false;
    at(*a, &pos, &ended);
    sample(*a, pos);
  }
  flush();
}

void Animator::docChanged(DocInst* doc, bool listChanged) {
  if (list_.empty()) return;
  const std::vector<std::shared_ptr<AnimInst>> list = list_;
  for (const auto& a : list) {
    // Scrubs are applied again by the player after every change.
    if (a->done || a->doc != doc || a->kind == "scrub") continue;
    std::shared_ptr<AnimationDef> def = findAnimation(doc->source, a->name);
    if (!def) {
      finish(a, true, "release", false);
      continue;
    }
    // The old tracks point into the old definition: it stays until they are released.
    const std::shared_ptr<AnimationDef> before = a->def;
    if (listChanged) a->def = def;
    // The animation may have moved to another layer, or its layer may have changed.
    if (a->kind == "play") blendStep(*a);
    double pos = 0;
    bool ended = false;
    if (listChanged) {
      const std::vector<std::shared_ptr<TrackState>> old = a->tracks;
      a->tracks = buildTracks(*a, *a->def, &old);
      at(*a, &pos, &ended);
      sample(*a, pos);
      // Old tracks still on L4 (no new track for that prop) are released.
      for (const auto& tr : old) release(tr);
      continue;
    }
    for (const auto& tr : a->tracks) tr->value = Value();
    at(*a, &pos, &ended);
    sample(*a, pos);
  }
  flush();
}

void Animator::insert(const std::shared_ptr<AnimInst>& a) {
  size_t i = list_.size();
  while (i > 0 && list_[i - 1]->seq > a->seq) i--;
  list_.insert(list_.begin() + static_cast<std::ptrdiff_t>(i), a);
}

void Animator::scrub(const std::string& key, DocInst* doc,
                     const std::shared_ptr<AnimationDef>& def, const double* tMs) {
  const auto found = scrubs_.find(key);
  const std::shared_ptr<AnimInst> existing = found == scrubs_.end() ? nullptr : found->second;
  if (doc == nullptr || !def || tMs == nullptr) {
    if (existing) {
      scrubs_.erase(found);
      remove(existing);
      for (const auto& tr : existing->tracks) release(tr);
      flush();
    }
    return;
  }
  std::shared_ptr<AnimInst> a = existing;
  bool fresh = false;
  if (!a || a->doc != doc || a->done) {
    if (a) {
      remove(a);
      for (const auto& tr : a->tracks) release(tr);
    }
    a = create(doc, def, "scrub", nullptr);
    // A scrub of the same key keeps its place in the L4 order.
    if (existing) a->seq = existing->seq;
    insert(a);
    scrubs_[key] = a;
    fresh = true;
  }
  const std::vector<std::shared_ptr<TrackState>> old = a->tracks;
  // Today's logic keeps one definition per authored list; here equal entries are the same.
  const bool same = a->def == def || (a->def->index == def->index &&
                                      (a->def->source.identical(def->source) ||
                                       jsonEqual(a->def->source, def->source)));
  bool rebuilt = false;
  if (!same) {
    a->def = def;
    a->tracks = buildTracks(*a, *def, nullptr);
    rebuilt = true;
  } else if (!fresh) {
    // Keys may read design data or tokens that changed: resolve them again.
    for (const auto& tr : old) {
      if (liveNode(*tr) != nullptr) resolveKeys(*tr, false);
      tr->value = Value();
    }
  }
  a->tau = std::min(std::max(0.0, std::isfinite(*tMs) ? *tMs : 0.0), a->def->durationMs);
  a->loop = "none";
  double pos = 0;
  bool ended = false;
  at(*a, &pos, &ended);
  sample(*a, pos);
  if (rebuilt) {
    for (const auto& tr : old) release(tr);
  }
  flush();
}

std::shared_ptr<AnimInst> Animator::startDriven(DocInst* doc,
                                                const std::shared_ptr<AnimationDef>& def) {
  std::shared_ptr<AnimInst> a = create(doc, def, "transition", nullptr);
  a->loop = "none";
  list_.push_back(a);
  return a;
}

void Animator::drive(const std::shared_ptr<AnimInst>& a, double pos) {
  if (a->done) return;
  a->tau = std::min(std::max(0.0, pos), a->def->durationMs);
  double p = 0;
  bool ended = false;
  at(*a, &p, &ended);
  sample(*a, p);
  flush();
}

void Animator::release1(const std::shared_ptr<AnimInst>& a) {
  if (a->done) return;
  remove(a);
  for (const auto& tr : a->tracks) release(tr);
  flush();
}

}  // namespace artz::logic
