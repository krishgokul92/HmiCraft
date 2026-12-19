/**
 * Prop metadata of the node types (02 § 2.2, 04 § 4.7), from `packages/schema/props.json` through
 * the generated table: names, types, defaults and how each prop takes part in rendering
 * (`packages/runtime-core/src/resolve.ts`, `typeInfo`).
 */
#pragma once
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

#include "artz/coerce.h"
#include "artz/value.h"

namespace artz::logic {

enum class PropRole : uint8_t { kLayout, kTransform, kTransform3D, kVisible, kRender, kOther };
enum class PropSource : uint8_t { kGroup, kOwn, kBehavior, kKeyed };

struct PropDef {
  std::string name;
  /** `name` as a value, made once: the key of the prop in objects such as `self`. */
  Value key;
  /** The type as props.json names it, e.g. "number". */
  std::string type;
  /** For `coerce`; `knownType` false accepts every value. */
  PropTarget target;
  bool knownType = true;
  bool nullable = false;
  /** The allowed strings of an enum, or none. */
  Value values;
  /** `docKind` of a docRef ("screen", "component", "scene3d"), or "". */
  std::string docKind;
  /** The default (layer L0). */
  Value def;
  /** `min` and `max` of a number prop (animations that add clamp to them). */
  bool hasMin = false;
  double min = 0;
  bool hasMax = false;
  double max = 0;
  std::string interpolation;
  PropSource source = PropSource::kOwn;
  /** Prop group, behavior or keyed family. */
  std::string origin;
};

struct TypeInfo {
  std::string type;
  /** "2d", "3d", or "" for a type that does not exist. */
  std::string dimension;
  std::vector<PropDef> defs;
  std::unordered_map<std::string, int> index;
  std::vector<PropRole> roles;
  std::vector<bool> affectsLayout;
  /** Behaviors that may be put on the type. */
  std::vector<std::string> behaviors;

  int indexOf(const std::string& prop) const {
    const auto it = index.find(prop);
    return it == index.end() ? -1 : it->second;
  }
};

/** Prop metadata of a node type; an empty table for an unknown type. Kept for the program's life. */
const TypeInfo& typeInfo(const std::string& type);
/** "2d" or "3d" for a known node type, else "". */
std::string dimensionOf(const std::string& type);
/** Node types whose own props are not sent as props (hosts, viewports). */
bool isPlaceholderType(const std::string& type);
/** A keyed prop (`material.<name>.<param>`, `part.<name>.<param>`) of a type, or null. */
const PropDef* keyedPropDef(const std::string& type, const std::string& prop);
/**
 * A prop table of `base` plus keyed override props (02 § 2.14.2) appended in the given order after
 * `base.defs`; `defaultOf` gives each one's L0. Null when no key adds a prop.
 */
std::shared_ptr<TypeInfo> keyedTypeInfo(const TypeInfo& base, const std::vector<std::string>& keys,
                                        const std::function<Value(const PropDef&)>& defaultOf);
/** Default fields of an object kind of props.json `objectDefaults`, or none. */
Value objectDefaults(const std::string& name);
/** Default fields of a behavior, or none. */
Value behaviorDefaults(const std::string& name);
/** The type of props.json as `coerce` takes it. */
PropTarget targetOf(const std::string& type, bool nullable, const Value& values,
                    const std::string& docKind, bool* known);

}  // namespace artz::logic
