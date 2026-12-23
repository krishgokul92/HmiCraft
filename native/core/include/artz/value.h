/**
 * Values of the expression language (06 § 6.2): null, boolean, number, string, list and object.
 * Colors are strings and vectors are lists. Values never change once they are made (`own` is for
 * the owner of a large one, who replaces parts of it); copies of long strings, lists and objects
 * share their content and count its users. The count is not protected: all values of an engine
 * belong to one thread.
 */
#pragma once

#include <cstdint>
#include <cstring>
#include <utility>

#include "artz/memory.h"
#include "artz/text.h"

#if defined(__BYTE_ORDER__) && __BYTE_ORDER__ != __ORDER_LITTLE_ENDIAN__
#error "Short strings stand in the bytes of a word: this layout is for little-endian processors."
#endif

namespace artz {

enum class ValueType : uint8_t {
  /**
   * Not a value of the language. An empty place, or the answer of a function that ran out of
   * memory or over one of the limits below.
   */
  kNone,
  kNull,
  kBoolean,
  kNumber,
  kString,
  kList,
  kObject
};

/** Longest string, in UTF-16 units. A longer result is an error (`expr.tooDeep`). */
constexpr uint32_t kMaxTextLength = 1u << 24;
/** Most elements of a list and keys of an object. */
constexpr uint32_t kMaxItems = 1u << 24;
/** How deep lists and objects can be nested, so that functions over them need little stack. */
constexpr uint32_t kMaxNesting = 200;

struct ObjectEntry;

class Value {
 public:
  Value() : head_(0), payload_(0) {}
  Value(const Value& other) : head_(other.head_), payload_(other.payload_) {
    if (shared()) ++*users();
  }
  Value(Value&& other) noexcept : head_(other.head_), payload_(other.payload_) { other.head_ = 0; }
  Value& operator=(const Value& other) {
    Value copy(other);
    swap(copy);
    return *this;
  }
  Value& operator=(Value&& other) noexcept {
    swap(other);
    return *this;
  }
  ~Value() {
    if (shared()) removeUser();
  }

  static Value null() { return Value(static_cast<uint64_t>(ValueType::kNull), 0); }
  static Value boolean(bool b) {
    return Value(static_cast<uint64_t>(ValueType::kBoolean) | (b ? 1u << 8 : 0u), 0);
  }
  static Value number(double x) {
    uint64_t bits;
    std::memcpy(&bits, &x, sizeof bits);
    return Value(static_cast<uint64_t>(ValueType::kNumber), bits);
  }
  /** A copy of `text`. None when it is too long or there is no memory. */
  static Value string(Text text);
  /** Bytes that are not valid UTF-8 become U+FFFD. */
  static Value utf8(const char* bytes, size_t size);

  ValueType type() const { return static_cast<ValueType>(head_ & kTypeMask); }
  bool isNone() const { return head_ == 0; }
  bool isNull() const { return type() == ValueType::kNull; }
  bool isBoolean() const { return type() == ValueType::kBoolean; }
  bool isNumber() const { return type() == ValueType::kNumber; }
  bool isString() const { return type() == ValueType::kString; }
  bool isList() const { return type() == ValueType::kList; }
  bool isObject() const { return type() == ValueType::kObject; }
  /** A list or an object, which `==` refuses to compare (06 § 6.3). */
  bool isComposite() const { return type() >= ValueType::kList; }

  // The functions below need a value of the right type.

  bool asBoolean() const { return (head_ >> 8) != 0; }
  double asNumber() const {
    double x;
    std::memcpy(&x, &payload_, sizeof x);
    return x;
  }
  /** Valid as long as this very value stays where it is. */
  Text asText() const;

  /** Number of elements of a list or keys of an object. */
  uint32_t size() const;
  /** Element `i` of a list. */
  const Value& item(uint32_t i) const;
  const Value* items() const;
  /**
   * Entry `i` of an object, in the order in which JavaScript lists keys: keys that are whole
   * numbers below 2^32 - 1 first, by size, then the others as they were added.
   */
  const ObjectEntry& entry(uint32_t i) const;
  /** The value of a key, or null when the object does not have it. `key` is a string. */
  const Value* find(const Value& key) const;
  /** The same for a key that is no value yet: nothing is made to look it up. */
  const Value* find(Text key) const;

  /** 0 for anything but lists and objects, 1 for a list without lists and objects… */
  uint32_t nesting() const;

  /**
   * To put another value in the place of `part`, an element of this list or a value of this
   * object, without making the list or object anew: the place to write to. What others hold stays
   * as it is, so while they share the content this value first gets a copy of its own. The new
   * value must be nested as deeply as the old one. Null when there is no memory.
   */
  Value* own(const Value* part);

  /** `===` of JavaScript, for values that are not composite. */
  bool sameAs(const Value& other) const;
  /** `===` of JavaScript for all values: lists and objects only when they are the same one. */
  bool identical(const Value& other) const {
    return isComposite() ? head_ == other.head_ && payload_ == other.payload_ : sameAs(other);
  }

  void swap(Value& other) noexcept {
    std::swap(head_, other.head_);
    std::swap(payload_, other.payload_);
  }

 private:
  friend class ListBuilder;
  friend class ObjectBuilder;
  struct StringBlock;
  struct ListBlock;
  struct ObjectBlock;

  // Two words, always written and read as such: the processor is slow at reading a word that was
  // just written in pieces. The lowest byte of the head is the type, with the top bit set when
  // the payload points to a shared block. The byte above it is the boolean, or the length of a
  // short ASCII string, which stands in the other 14 bytes. Most strings of a screen are short.
  static constexpr uint64_t kShared = 0x80;
  static constexpr uint64_t kTypeMask = 0x7f;
  static constexpr uint32_t kShortText = 14;

  Value(uint64_t head, uint64_t payload) : head_(head), payload_(payload) {}
  Value(ValueType type, void* block)
      : head_(static_cast<uint64_t>(type) | kShared),
        payload_(static_cast<uint64_t>(reinterpret_cast<uintptr_t>(block))) {}

  bool shared() const { return (head_ & kShared) != 0; }
  template <class Block>
  Block* block() const {
    return reinterpret_cast<Block*>(static_cast<uintptr_t>(payload_));
  }
  /** Every shared block starts with the number of its users. */
  uint32_t* users() const { return block<uint32_t>(); }
  void removeUser() {
    if (--*users() == 0) destroyBlock();
  }
  void destroyBlock();
  /** Replaces the block of a list or object by a copy that has no other users. */
  bool copyBlock();
  static Value inlineText(Text ascii);
  bool sameText(const Value& other) const;
  uint32_t hash() const;

  uint64_t head_;
  uint64_t payload_;
};

static_assert(sizeof(Value) == 16, "values are copied a lot");

struct ObjectEntry {
  Value key;
  Value value;
};

/** Makes a list. */
class ListBuilder {
 public:
  /** `capacity` is the number of elements that will be added at most. */
  explicit ListBuilder(uint32_t capacity);
  ~ListBuilder();
  ListBuilder(const ListBuilder&) = delete;
  ListBuilder& operator=(const ListBuilder&) = delete;

  void add(Value value);
  /** The list, or none when memory or a limit was not enough or an element was none. */
  Value finish();

 private:
  Value::ListBlock* block_;
  uint32_t capacity_;
  bool failed_;
};

/** Makes an object. Setting a key again replaces its value, and the key keeps its place. */
class ObjectBuilder {
 public:
  ObjectBuilder() = default;
  ~ObjectBuilder();
  ObjectBuilder(const ObjectBuilder&) = delete;
  ObjectBuilder& operator=(const ObjectBuilder&) = delete;

  /** `key` must be a string. */
  void set(Value key, Value value);
  /** The object, or none, as for lists. */
  Value finish();

 private:
  bool grow();

  ObjectEntry* entries_ = nullptr;
  uint32_t count_ = 0;
  uint32_t capacity_ = 0;
  /** Places of the entries by the hash of their key, once there are more than a few. */
  Array<uint32_t> slots_;
  bool failed_ = false;
};

/** Makes a string piece by piece. Short results need no memory of their own. */
class TextBuilder {
 public:
  TextBuilder() = default;
  ~TextBuilder();
  TextBuilder(const TextBuilder&) = delete;
  TextBuilder& operator=(const TextBuilder&) = delete;

  void append(Text text);
  void append(char16_t unit);
  void append(char32_t codePoint);
  /** The number as `str()` writes it (06 § 6.5). */
  void appendNumber(double x);

  uint32_t length() const { return length_; }
  /** Too long, or out of memory: adding more does nothing. */
  bool failed() const { return failed_; }
  /** What was added so far. Valid until something is added. */
  Text text() const;
  Value finish() const;

 private:
  /** Makes room for `count` more units. */
  bool reserve(uint32_t count);
  bool widen();
  bool move(size_t capacity, bool toWide);

  alignas(8) char small_[256];
  char* data_ = small_;
  size_t capacity_ = sizeof small_;
  uint32_t length_ = 0;
  bool wide_ = false;
  bool failed_ = false;
};

/** Truthiness (06 § 6.2): false, null, 0, NaN and "" are falsy. */
inline bool isTruthy(const Value& value) {
  switch (value.type()) {
    case ValueType::kBoolean:
      return value.asBoolean();
    case ValueType::kNumber: {
      const double x = value.asNumber();
      // NaN does not equal itself.
      return x != 0 && x == x;
    }
    case ValueType::kString:
      return !value.asText().empty();
    default:
      return value.isComposite();
  }
}

/** `typeOf(x)` (06 § 6.5). */
Text typeName(ValueType type);

/** `str(x)` (06 § 6.5). */
Value toText(const Value& value);
void appendValue(TextBuilder& out, const Value& value);
/** JSON; numbers as `str()` writes them, and null for those that are not finite. */
void appendJson(TextBuilder& out, const Value& value);

}  // namespace artz
