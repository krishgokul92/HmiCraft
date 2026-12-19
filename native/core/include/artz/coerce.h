/** Assigning the result of an expression to a property (06 § 6.6). */
#pragma once

#include "artz/value.h"

namespace artz {

/** Property types (02 § 2.2). */
enum class PropType : uint8_t {
  kNumber,
  kInteger,
  kBoolean,
  kString,
  kText,
  kColor,
  kPaint,
  kVec2,
  kVec3,
  kCorners,
  kInsets,
  kSize,
  kEnum,
  kAssetRef,
  kDocRef,
  kList,
  kObject
};

enum class DocKind : uint8_t { kAny, kScreen, kComponent, kScene3d };

/** What a property accepts. */
struct PropTarget {
  PropType type = PropType::kNumber;
  /** Null is a valid value. */
  bool nullable = false;
  /** For `kDocRef`: the kind of document the id must name. */
  DocKind docKind = DocKind::kAny;
  /** For `kEnum`: a list of the allowed strings. None accepts any string. */
  Value values;
};

/**
 * The value as the property stores it: integers rounded, colors as `#RRGGBBAA`, and so on. False
 * if the property does not accept it (`expr.assign`); `out` is then left alone.
 */
bool coerce(const Value& value, const PropTarget& target, Value* out);

}  // namespace artz
