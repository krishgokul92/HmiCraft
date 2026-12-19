/**
 * State groups (03 § 3.4), as `packages/runtime-core/src/states.ts`: the overrides of the current
 * states, the transition of a state change, and the scheduler of timers, waits and delayed calls
 * (`scheduler.ts`).
 */
#pragma once
#include <functional>
#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "artz/value.h"
#include "motion.h"

namespace artz::logic {

/** An override of the current state of a group. */
struct OverrideRef {
  Value value;
  /** `stateGroups.<g>.states.<s>.overrides.<o>`. */
  std::string site;
  int group = 0;
};

/** Key → override, in insertion order; setting a key again keeps its place. */
struct KeyedRefs {
  std::vector<std::pair<std::string, OverrideRef>> list;
  const OverrideRef* get(const std::string& key) const {
    for (const auto& e : list) {
      if (e.first == key) return &e.second;
    }
    return nullptr;
  }
  void set(const std::string& key, const OverrideRef& ref) {
    for (auto& e : list) {
      if (e.first == key) {
        e.second = ref;
        return;
      }
    }
    list.emplace_back(key, ref);
  }
};

/** Node id → its overrides, in insertion order. */
struct OverrideMap {
  std::vector<std::pair<std::string, KeyedRefs>> list;
  const KeyedRefs* get(const std::string& id) const {
    for (const auto& e : list) {
      if (e.first == id) return &e.second;
    }
    return nullptr;
  }
  KeyedRefs& at(const std::string& id) {
    for (auto& e : list) {
      if (e.first == id) return e.second;
    }
    list.emplace_back(id, KeyedRefs());
    return list.back().second;
  }
  void erase(const std::string& id) {
    for (size_t i = 0; i < list.size(); i++) {
      if (list[i].first == id) {
        list.erase(list.begin() + static_cast<std::ptrdiff_t>(i));
        return;
      }
    }
  }
  bool empty() const { return list.empty(); }
};

struct StateOverrides {
  OverrideMap props;
  OverrideMap params;
};

struct GroupDef {
  int index = 0;
  std::string name;
  std::string initial;
  std::vector<std::string> states;
  Value source;
  bool automatic = false;
};

std::vector<GroupDef> groupsOf(const Value& doc);
bool findGroup(const Value& doc, const std::string& name, GroupDef* out);
StateOverrides overridesFor(const Value& doc, const Value& states);
/** `target \0 prop` (or param) keys a state of a group overrides. */
std::vector<std::string> groupKeys(const GroupDef& group, const std::string& state, bool params);
TransitionSpec pickTransition(const GroupDef& group, const std::string& from, const std::string& to);
/** The next (or previous) state of a group; "" when it has none. */
std::string cycled(const GroupDef& group, const std::string& current, bool reverse);
/** True if two override sets of one node are the same (sites and authored values). */
bool sameOverrides(const KeyedRefs* a, const KeyedRefs* b);

}  // namespace artz::logic
