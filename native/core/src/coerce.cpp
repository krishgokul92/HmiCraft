#include "artz/coerce.h"

#include <cmath>

#include "artz/color.h"
#include "artz/number.h"

namespace artz {
namespace {

bool isFinite(const Value& v) { return v.isNumber() && std::isfinite(v.asNumber()); }

bool isNumberList(const Value& v, uint32_t length) {
  if (!v.isList() || v.size() != length) return false;
  for (uint32_t i = 0; i < length; i++) {
    if (!isFinite(v.item(i))) return false;
  }
  return true;
}

bool isText(const Value& v, Text text) { return v.isString() && v.asText() == text; }

bool coerceColor(const Value& v, Value* out) {
  Rgba color;
  if (!v.isString() || !parseColor(v.asText(), &color)) return false;
  *out = formatColor(color);
  return true;
}

/** `prefix` and 1 to 32 letters and digits. */
bool isId(const Value& v, Text prefix) {
  if (!v.isString() || !v.asText().hasAt(0, prefix)) return false;
  const Text text = v.asText();
  const uint32_t length = text.length() - prefix.length();
  if (length < 1 || length > 32) return false;
  for (uint32_t i = prefix.length(); i < text.length(); i++) {
    const char16_t c = text[i];
    const bool ok = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
    if (!ok) return false;
  }
  return true;
}

bool isDocId(const Value& v, DocKind kind) {
  const bool any = kind == DocKind::kAny;
  return ((any || kind == DocKind::kScreen) && isId(v, "scr_")) ||
         ((any || kind == DocKind::kComponent) && isId(v, "cmp_")) ||
         ((any || kind == DocKind::kScene3d) && isId(v, "s3d_"));
}

struct GradientKeys {
  Text type;
  /** In the order in which the result has them. */
  Text keys[4];
  int count;
};

constexpr GradientKeys kGradients[] = {
    {"linear", {"type", "angle", "stops"}, 3},
    {"radial", {"type", "center", "radius", "stops"}, 4},
    {"conic", {"type", "center", "startAngle", "stops"}, 4},
};

/** Checks a gradient (02 § 2.6.2) and normalizes the colors of its stops. */
bool coerceGradient(const Value& v, Value* out) {
  const Value* type = v.find(Value::string("type"));
  const GradientKeys* gradient = nullptr;
  for (const GradientKeys& candidate : kGradients) {
    if (type != nullptr && isText(*type, candidate.type)) gradient = &candidate;
  }
  if (gradient == nullptr) return false;
  for (uint32_t i = 0; i < v.size(); i++) {
    const Text key = v.entry(i).key.asText();
    const Value& value = v.entry(i).value;
    bool known = false;
    for (int k = 0; k < gradient->count; k++) known = known || key == gradient->keys[k];
    if (!known) return false;
    if ((key == "angle" || key == "startAngle") && !isFinite(value)) return false;
    if (key == "center" && !isNumberList(value, 2)) return false;
    if (key == "radius" && !(isFinite(value) && value.asNumber() >= 0)) return false;
  }
  const Value* stops = v.find(Value::string("stops"));
  if (stops == nullptr || !stops->isList() || stops->size() < 2) return false;
  ListBuilder newStops(stops->size());
  for (uint32_t i = 0; i < stops->size(); i++) {
    const Value& stop = stops->item(i);
    if (!stop.isObject() || stop.size() != 2) return false;
    const Value* at = stop.find(Value::string("at"));
    const Value* color = stop.find(Value::string("color"));
    if (at == nullptr || color == nullptr) return false;
    if (!isFinite(*at) || at->asNumber() < 0 || at->asNumber() > 1) return false;
    Value normalized;
    if (!coerceColor(*color, &normalized)) return false;
    ObjectBuilder newStop;
    newStop.set(Value::string("at"), *at);
    newStop.set(Value::string("color"), std::move(normalized));
    newStops.add(newStop.finish());
  }
  ObjectBuilder result;
  for (int k = 0; k < gradient->count; k++) {
    const Value key = Value::string(gradient->keys[k]);
    if (gradient->keys[k] == "stops") result.set(key, newStops.finish());
    else if (const Value* value = v.find(key)) result.set(key, *value);
  }
  Value made = result.finish();
  if (made.isNone()) return false;
  *out = std::move(made);
  return true;
}

}  // namespace

bool coerce(const Value& value, const PropTarget& target, Value* out) {
  const auto accept = [&](bool ok) {
    if (ok) *out = value;
    return ok;
  };
  if (value.isNull() && target.nullable) return accept(true);
  switch (target.type) {
    case PropType::kNumber:
      if (!isFinite(value)) return false;
      // Adding zero turns -0 into 0.
      *out = Value::number(value.asNumber() + 0.0);
      return true;
    case PropType::kInteger:
      if (!isFinite(value)) return false;
      *out = Value::number(roundNumber(value.asNumber(), 0));
      return true;
    case PropType::kBoolean:
      *out = Value::boolean(isTruthy(value));
      return true;
    case PropType::kString:
    case PropType::kText: {
      Value text = toText(value);
      if (text.isNone()) return false;
      *out = std::move(text);
      return true;
    }
    case PropType::kColor:
      return coerceColor(value, out);
    case PropType::kPaint:
      return value.isObject() ? coerceGradient(value, out) : coerceColor(value, out);
    case PropType::kVec2:
      return accept(isNumberList(value, 2));
    case PropType::kVec3:
      return accept(isNumberList(value, 3));
    case PropType::kCorners:
    case PropType::kInsets:
      return accept(isFinite(value) || isNumberList(value, 4));
    case PropType::kSize:
      return accept(isFinite(value) || isText(value, "hug") || isText(value, "fill"));
    case PropType::kEnum: {
      if (!value.isString()) return false;
      if (!target.values.isList()) return accept(true);
      for (uint32_t i = 0; i < target.values.size(); i++) {
        if (target.values.item(i).sameAs(value)) return accept(true);
      }
      return false;
    }
    case PropType::kAssetRef:
      return accept(isId(value, "ast_"));
    case PropType::kDocRef:
      return accept(isDocId(value, target.docKind));
    case PropType::kList:
      return accept(value.isList());
    case PropType::kObject:
      return accept(value.isObject());
  }
  return false;
}

}  // namespace artz
