#include "states.h"

#include <algorithm>

#include "artz/logic/values.h"

namespace artz::logic {

std::vector<GroupDef> groupsOf(const Value& doc) {
  std::vector<GroupDef> out;
  const Value* groups = field(doc, "stateGroups");
  if (groups == nullptr || !groups->isList()) return out;
  for (uint32_t gi = 0; gi < groups->size(); gi++) {
    const Value& g = groups->item(gi);
    if (!g.isObject() || !isString(field(g, "name"))) continue;
    GroupDef def;
    def.index = static_cast<int>(gi);
    def.name = stringField(g, "name");
    if (const Value* states = field(g, "states"); states != nullptr && states->isList()) {
      for (uint32_t s = 0; s < states->size(); s++) {
        const Value* name = field(states->item(s), "name");
        if (name != nullptr && name->isString()) def.states.push_back(utf8(*name));
      }
    }
    def.initial = isString(field(g, "initial"))
                      ? stringField(g, "initial")
                      : (def.states.empty() ? std::string() : def.states[0]);
    def.source = g;
    const Value* autoRules = field(g, "auto");
    def.automatic = autoRules != nullptr && autoRules->isList();
    out.push_back(def);
  }
  return out;
}

bool findGroup(const Value& doc, const std::string& name, GroupDef* out) {
  for (const GroupDef& g : groupsOf(doc)) {
    if (g.name == name) {
      *out = g;
      return true;
    }
  }
  return false;
}

StateOverrides overridesFor(const Value& doc, const Value& states) {
  StateOverrides out;
  const Value* groups = field(doc, "stateGroups");
  if (groups == nullptr || !groups->isList()) return out;
  for (uint32_t gi = 0; gi < groups->size(); gi++) {
    const Value& g = groups->item(gi);
    const Value* list = field(g, "states");
    if (!g.isObject() || !isString(field(g, "name")) || list == nullptr || !list->isList()) continue;
    const Value* current = field(states, stringField(g, "name"));
    for (uint32_t si = 0; si < list->size(); si++) {
      const Value& s = list->item(si);
      const Value* name = field(s, "name");
      const Value* overrides = field(s, "overrides");
      if (!s.isObject() || name == nullptr || current == nullptr || !name->sameAs(*current) ||
          overrides == nullptr || !overrides->isList()) {
        continue;
      }
      for (uint32_t oi = 0; oi < overrides->size(); oi++) {
        const Value& o = overrides->item(oi);
        const Value* target = field(o, "target");
        const Value* value = field(o, "value");
        if (!o.isObject() || target == nullptr || !target->isString() || value == nullptr) continue;
        OverrideRef ref;
        ref.value = *value;
        ref.site = "stateGroups." + std::to_string(gi) + ".states." + std::to_string(si) +
                   ".overrides." + std::to_string(oi);
        ref.group = static_cast<int>(gi);
        const Value* prop = field(o, "prop");
        const Value* param = field(o, "param");
        OverrideMap* map = prop != nullptr && prop->isString()     ? &out.props
                           : param != nullptr && param->isString() ? &out.params
                                                                    : nullptr;
        if (map == nullptr) continue;
        const std::string key = prop != nullptr && prop->isString() ? utf8(*prop) : utf8(*param);
        map->at(utf8(*target)).set(key, ref);
      }
    }
  }
  return out;
}

std::vector<std::string> groupKeys(const GroupDef& group, const std::string& state, bool params) {
  std::vector<std::string> out;
  const Value* states = field(group.source, "states");
  if (states == nullptr || !states->isList()) return out;
  for (uint32_t i = 0; i < states->size(); i++) {
    const Value& s = states->item(i);
    const Value* overrides = field(s, "overrides");
    if (!s.isObject() || stringField(s, "name") != state || !isString(field(s, "name")) ||
        overrides == nullptr || !overrides->isList()) {
      continue;
    }
    for (uint32_t k = 0; k < overrides->size(); k++) {
      const Value& o = overrides->item(k);
      const Value* target = field(o, "target");
      const Value* key = field(o, params ? "param" : "prop");
      if (target == nullptr || !target->isString() || key == nullptr || !key->isString()) continue;
      const std::string entry = utf8(*target) + '\0' + utf8(*key);
      if (std::find(out.begin(), out.end(), entry) == out.end()) out.push_back(entry);
    }
  }
  return out;
}

TransitionSpec pickTransition(const GroupDef& group, const std::string& from, const std::string& to) {
  const Value* rules = field(group.source, "transitions");
  if (rules != nullptr && rules->isList()) {
    for (uint32_t i = 0; i < rules->size(); i++) {
      const Value& r = rules->item(i);
      if (!r.isObject()) continue;
      const Value* f = field(r, "from");
      const Value* t = field(r, "to");
      const auto matches = [](const Value* v, const std::string& s) {
        return v != nullptr && v->isString() && (utf8(*v) == "*" || utf8(*v) == s);
      };
      if (matches(f, from) && matches(t, to)) return transitionSpec(r);
    }
  }
  const Value* t = field(group.source, "transition");
  return transitionSpec(t == nullptr ? Value() : *t);
}

std::string cycled(const GroupDef& group, const std::string& current, bool reverse) {
  const size_t n = group.states.size();
  if (n == 0) return std::string();
  const auto it = std::find(group.states.begin(), group.states.end(), current);
  if (it == group.states.end()) return group.states[0];
  const size_t i = static_cast<size_t>(it - group.states.begin());
  return group.states[(i + (reverse ? n - 1 : 1)) % n];
}

bool sameOverrides(const KeyedRefs* a, const KeyedRefs* b) {
  if (a == b) return true;
  if (a == nullptr || b == nullptr || a->list.size() != b->list.size()) return false;
  for (const auto& e : a->list) {
    const OverrideRef* rb = b->get(e.first);
    if (rb == nullptr || rb->site != e.second.site || !jsonEqual(rb->value, e.second.value)) {
      return false;
    }
  }
  return true;
}

}  // namespace artz::logic
