#include "props.h"

#include <memory>
#include <set>

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

#include "generated/props_table.inc"

const Value& table() {
  static const Value value = [] {
    std::string text;
    for (const char* part : kPropsTable) text += part;
    std::string error;
    return parseJson(text, &error);
  }();
  return value;
}

const Value* nodeType(const std::string& type) {
  const Value* types = field(table(), "nodeTypes");
  return types == nullptr ? nullptr : field(*types, type);
}

const std::set<std::string> kCommonLayout = {
    "x",        "y",          "width",       "height",         "minWidth",   "minHeight",
    "maxWidth", "maxHeight",  "constraintH", "constraintV",    "grow",       "shrink",
    "alignSelf", "ignoreLayout", "gridColumn", "gridRow", "gridColumnSpan", "gridRowSpan"};
const std::set<std::string> kCommonTransform = {"rotation", "scaleX",        "scaleY",
                                                "pivotX",   "pivotY",        "guide",
                                                "guideProgress", "guideRotate", "guideOffset"};
const std::set<std::string> kTextMeasure = {"text",          "fontFamily", "fontWeight",
                                            "fontStyle",     "fontSize",   "lineHeight",
                                            "letterSpacing", "wrap",       "maxLines",
                                            "tabularNumbers"};
const std::set<std::string> kCommon3DTransform = {"position", "rotation", "scale"};
const std::set<std::string> kPlaceholderTypes = {"instance", "repeater", "navigator",
                                                 "viewport3d"};

PropSource sourceOf(const std::string& s) {
  if (s == "group") return PropSource::kGroup;
  if (s == "behavior") return PropSource::kBehavior;
  if (s == "keyed") return PropSource::kKeyed;
  return PropSource::kOwn;
}

PropRole roleOf(const PropDef& def, bool placeholder) {
  if (def.source == PropSource::kKeyed) {
    return def.origin == "material" || def.origin == "part" ? PropRole::kRender : PropRole::kOther;
  }
  if (def.source == PropSource::kBehavior) return PropRole::kOther;
  if (def.origin == "common3d") {
    if (kCommon3DTransform.count(def.name) > 0) return PropRole::kTransform3D;
    return def.name == "visible" ? PropRole::kVisible : PropRole::kRender;
  }
  if (def.origin == "layoutContainer") return PropRole::kLayout;
  if (def.origin == "common2d") {
    if (kCommonLayout.count(def.name) > 0) return PropRole::kLayout;
    if (kCommonTransform.count(def.name) > 0) return PropRole::kTransform;
    if (def.name == "visible") return PropRole::kVisible;
    return PropRole::kRender;
  }
  if (placeholder) return PropRole::kOther;
  return PropRole::kRender;
}

PropDef readDef(const std::string& name, const Value& d, PropSource source,
                const std::string& origin) {
  PropDef def;
  def.name = name;
  def.key = text(name);
  def.type = stringField(d, "type");
  const Value* nullable = field(d, "nullable");
  def.nullable = nullable != nullptr && nullable->isBoolean() && nullable->asBoolean();
  const Value* values = field(d, "values");
  if (values != nullptr && values->isList()) def.values = *values;
  def.docKind = stringField(d, "docKind");
  if (const Value* mn = field(d, "min"); mn != nullptr && mn->isNumber()) {
    def.hasMin = true;
    def.min = mn->asNumber();
  }
  if (const Value* mx = field(d, "max"); mx != nullptr && mx->isNumber()) {
    def.hasMax = true;
    def.max = mx->asNumber();
  }
  const Value* dflt = field(d, "default");
  def.def = dflt == nullptr ? Value::null() : *dflt;
  def.interpolation = stringField(d, "interpolation", "switch");
  def.source = source;
  def.origin = origin;
  def.target = targetOf(def.type, def.nullable, def.values, def.docKind, &def.knownType);
  return def;
}

std::unique_ptr<TypeInfo> makeInfo(const std::string& type) {
  auto info = std::make_unique<TypeInfo>();
  info->type = type;
  const Value* t = nodeType(type);
  if (t == nullptr) return info;
  info->dimension = stringField(*t, "dimension");
  const bool placeholder = kPlaceholderTypes.count(type) > 0;
  const bool is3d = info->dimension == "3d";
  if (const Value* props = field(*t, "props"); props != nullptr && props->isList()) {
    for (uint32_t i = 0; i < props->size(); i++) {
      const Value& d = props->item(i);
      info->defs.push_back(readDef(stringField(d, "name"), d, sourceOf(stringField(d, "source")),
                                   stringField(d, "origin")));
    }
  }
  if (const Value* b = field(*t, "behaviors"); b != nullptr && b->isList()) {
    for (uint32_t i = 0; i < b->size(); i++) info->behaviors.push_back(utf8(b->item(i)));
  }
  for (size_t i = 0; i < info->defs.size(); i++) {
    const PropDef& d = info->defs[i];
    info->index.emplace(d.name, static_cast<int>(i));
    const PropRole role = roleOf(d, placeholder);
    info->roles.push_back(role);
    info->affectsLayout.push_back(
        !is3d && (role == PropRole::kLayout || role == PropRole::kVisible ||
                  (type == "text" && kTextMeasure.count(d.name) > 0) ||
                  (type == "image" && d.name == "source") ||
                  (type == "path" && (d.name == "d" || d.name == "viewBox"))));
  }
  return info;
}

}  // namespace

PropTarget targetOf(const std::string& type, bool nullable, const Value& values,
                    const std::string& docKind, bool* known) {
  PropTarget t;
  t.nullable = nullable;
  *known = true;
  if (type == "number") t.type = PropType::kNumber;
  else if (type == "integer") t.type = PropType::kInteger;
  else if (type == "boolean") t.type = PropType::kBoolean;
  else if (type == "string") t.type = PropType::kString;
  else if (type == "text") t.type = PropType::kText;
  else if (type == "color") t.type = PropType::kColor;
  else if (type == "paint") t.type = PropType::kPaint;
  else if (type == "vec2") t.type = PropType::kVec2;
  else if (type == "vec3") t.type = PropType::kVec3;
  else if (type == "corners") t.type = PropType::kCorners;
  else if (type == "insets") t.type = PropType::kInsets;
  else if (type == "size") t.type = PropType::kSize;
  else if (type == "enum") t.type = PropType::kEnum;
  else if (type == "assetRef") t.type = PropType::kAssetRef;
  else if (type == "docRef") t.type = PropType::kDocRef;
  else if (type == "list") t.type = PropType::kList;
  else if (type == "object") t.type = PropType::kObject;
  else *known = false;
  if (t.type == PropType::kEnum && values.isList()) t.values = values;
  if (docKind == "screen") t.docKind = DocKind::kScreen;
  else if (docKind == "component") t.docKind = DocKind::kComponent;
  else if (docKind == "scene3d") t.docKind = DocKind::kScene3d;
  return t;
}

const TypeInfo& typeInfo(const std::string& type) {
  static std::unordered_map<std::string, std::unique_ptr<TypeInfo>> cache;
  auto it = cache.find(type);
  if (it != cache.end()) return *it->second;
  auto info = makeInfo(type);
  const TypeInfo& out = *info;
  cache.emplace(type, std::move(info));
  return out;
}

std::string dimensionOf(const std::string& type) {
  const Value* t = nodeType(type);
  return t == nullptr ? std::string() : stringField(*t, "dimension");
}

bool isPlaceholderType(const std::string& type) { return kPlaceholderTypes.count(type) > 0; }

const PropDef* keyedPropDef(const std::string& type, const std::string& prop) {
  static std::unordered_map<std::string, std::unique_ptr<PropDef>> cache;
  const std::string cacheKey = type + '\n' + prop;
  auto it = cache.find(cacheKey);
  if (it != cache.end()) return it->second.get();
  const PropDef* out = nullptr;
  const Value* t = nodeType(type);
  const Value* keyed = t == nullptr ? nullptr : field(*t, "keyed");
  if (keyed != nullptr && keyed->isList()) {
    for (uint32_t i = 0; i < keyed->size() && out == nullptr; i++) {
      const Value& family = keyed->item(i);
      const std::string prefix = stringField(family, "prefix");
      if (prop.compare(0, prefix.size() + 1, prefix + ".") != 0) continue;
      const size_t lastDot = prop.rfind('.');
      if (lastDot <= prefix.size() + 1) continue;
      const std::string param = prop.substr(lastDot + 1);
      const Value* params = field(family, "params");
      const Value* d = params == nullptr ? nullptr : field(*params, param);
      if (d == nullptr) continue;
      auto def = std::make_unique<PropDef>(
          readDef(prop, *d, PropSource::kKeyed, stringField(family, "family")));
      out = def.get();
      cache.emplace(cacheKey, std::move(def));
    }
  }
  if (out == nullptr) cache.emplace(cacheKey, nullptr);
  return out;
}

std::shared_ptr<TypeInfo> keyedTypeInfo(const TypeInfo& base, const std::vector<std::string>& keys,
                                        const std::function<Value(const PropDef&)>& defaultOf) {
  std::vector<PropDef> extra;
  for (const std::string& key : keys) {
    if (base.index.count(key) > 0) continue;
    const PropDef* def = keyedPropDef(base.type, key);
    if (def == nullptr) continue;
    PropDef copy = *def;
    copy.def = defaultOf(*def);
    extra.push_back(copy);
  }
  if (extra.empty()) return nullptr;
  auto info = std::make_shared<TypeInfo>(base);
  for (PropDef& def : extra) {
    info->index.emplace(def.name, static_cast<int>(info->defs.size()));
    info->roles.push_back(roleOf(def, false));
    info->affectsLayout.push_back(false);
    info->defs.push_back(std::move(def));
  }
  return info;
}

Value objectDefaults(const std::string& name) {
  const Value* all = field(table(), "objectDefaults");
  const Value* v = all == nullptr ? nullptr : field(*all, name);
  return v == nullptr ? Value() : *v;
}

Value behaviorDefaults(const std::string& name) {
  const Value* all = field(table(), "behaviors");
  const Value* b = all == nullptr ? nullptr : field(*all, name);
  const Value* d = b == nullptr ? nullptr : field(*b, "defaults");
  return d == nullptr ? Value() : *d;
}

}  // namespace artz::logic
