/**
 * The values inside a package (12 § 12.5, § 12.6): documents, settings and messages. They stay as
 * they are in the file; a cursor walks over them. `Package::open` has checked every byte before a
 * cursor is given out, so the cursor needs no checks of its own.
 */
#pragma once

#include "artz/locale.h"
#include "artz/value.h"

namespace artz {

enum class PackedTag : uint8_t {
  kNull,
  kFalse,
  kTrue,
  /** `signedNumber()` follows. */
  kWhole,
  /** `real()` follows. */
  kNumber,
  /** The number of a text. */
  kText,
  /** A count and as many values. */
  kList,
  /** A count and as many pairs: the number of the key's text, and a value. */
  kObject,
  /** A field that is an expression: `expression()` follows. */
  kExpression,
  /** `{"$bind": …}`: `expression()`, then the other fields as for an object. */
  kBinding,
  /** `{"$token": …}`: the number of its name. */
  kToken,
  /** `{"$t": …}`: the number of its key, then the arguments as for an object. */
  kLocalized
};

/** Parts of a message. */
enum class PackedPart : uint8_t {
  /** The number of a text. */
  kText,
  /** The number of the name, and of the text that stands there when the value is missing. */
  kPlaceholder,
  /**
   * As for a placeholder, then `real()` offset, a count of cases, and for each case a category
   * (`kExactCase`: then `real()` value) and a message.
   */
  kPlural,
  kPound
};
constexpr uint8_t kExactCase = 6;

/** An expression in a document. */
struct PackedExpression {
  /** It does not compile: evaluating it gives this error every time. */
  bool broken = false;
  /** Its number in the module. */
  uint32_t program = 0;
  /** Broken: numbers of the texts of its code and message, and where in the source. */
  uint32_t code = 0, message = 0, start = 0, end = 0;
};

class PackedCursor {
 public:
  PackedCursor() = default;
  explicit PackedCursor(const uint8_t* at) : at_(at) {}

  const uint8_t* position() const { return at_; }

  uint8_t byte() { return *at_++; }
  PackedTag tag() { return static_cast<PackedTag>(byte()); }
  uint32_t number() {
    uint32_t value = 0;
    for (int shift = 0;; shift += 7) {
      const uint8_t b = byte();
      value |= static_cast<uint32_t>(b & 0x7f) << shift;
      if ((b & 0x80) == 0) return value;
    }
  }
  int32_t signedNumber() {
    const uint32_t n = number();
    return static_cast<int32_t>((n >> 1) ^ (0u - (n & 1)));
  }
  double real() {
    double x;
    std::memcpy(&x, at_, sizeof x);
    at_ += sizeof x;
    return x;
  }
  PackedExpression expression();
  /** Goes past a value, with its tag. */
  void skipValue();
  /** Goes past a message. */
  void skipMessage();

 private:
  void skipFields();

  const uint8_t* at_ = nullptr;
};

class Package;

/**
 * Fills a message of a package, as `formatMessage` does with its source. `rule` belongs to the
 * language of the message. None when there is no memory.
 */
Value formatPacked(const Package& package, PackedCursor message, PluralRule rule,
                   const Value& args);

}  // namespace artz
