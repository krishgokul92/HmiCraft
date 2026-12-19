/**
 * Helpers for values of the logic: reading and writing JSON, UTF-8 texts, fields of objects and
 * the equality rules of today's logic (`packages/runtime-core/src/values.ts`).
 */
#pragma once
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "artz/value.h"

namespace artz::logic {

/** A value from JSON text; none and `error` set when the text is not JSON. */
Value parseJson(std::string_view text, std::string* error);
/** JSON text; numbers as `str()` writes them, not finite ones as null. */
std::string toJson(const Value& value);

/** A string value. */
Value text(std::string_view utf8);
/** The UTF-8 bytes of a string value, or "" for anything else. */
std::string utf8(const Value& value);
std::string utf8(Text text);

/** A field of an object, or null for anything else and for a missing key. */
const Value* field(const Value& object, std::string_view key);
/** `Object.hasOwn`. */
inline bool has(const Value& object, std::string_view key) {
  return field(object, key) != nullptr;
}
/** A string field, or `fallback`. */
std::string stringField(const Value& object, std::string_view key,
                        std::string_view fallback = {});
bool isString(const Value* value);

/** `isPlainObject`, `isTokenRef`, `isTranslated`, `isBinding` of values.ts. */
inline bool isObject(const Value& v) { return v.isObject(); }
bool isTokenRef(const Value& v);
bool isTranslated(const Value& v);
/** A binding as the package holds it: `{"$bind": <expression>, …}`. */
bool isBinding(const Value& v);
/** A field that is an expression: `{"$expression": <expression>}`. */
bool isExpression(const Value& v);
/** The number of the expression of a binding or expression field. */
int expressionOf(const Value& v);

/** `jsonEqual`: lists by element, objects by key, NaN equals NaN. */
bool jsonEqual(const Value& a, const Value& b);

/** Makes objects with the keys in the order they are set. */
class ObjectMaker {
 public:
  ObjectMaker& set(std::string_view key, Value value) {
    builder_.set(text(key), std::move(value));
    return *this;
  }
  ObjectMaker& set(Value key, Value value) {
    builder_.set(std::move(key), std::move(value));
    return *this;
  }
  Value finish() { return builder_.finish(); }

 private:
  ObjectBuilder builder_;
};

/** A list of values. */
Value listOf(const std::vector<Value>& items);
/** A copy of an object with one key set (a new key goes last). */
Value withField(const Value& object, std::string_view key, Value value);
/** `toValue` of data.ts: numbers that are not finite become null. */
Value toValue(const Value& v);

/** `str(x)`: what text shows of a value. */
std::string str(const Value& v);
/** A number as JavaScript writes it with `String(x)`. */
std::string numberText(double x);

}  // namespace artz::logic
