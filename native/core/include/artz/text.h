/**
 * Text as the expression language sees it (06 § 6.2): a list of UTF-16 code units, so lengths
 * and indexes are those of JavaScript, and a string may hold half of a surrogate pair. Text in
 * which every unit is ASCII, the usual case, takes one byte per unit.
 */
#pragma once

#include <cstddef>
#include <cstdint>

namespace artz {

/** Read-only view of text that something else owns. */
class Text {
 public:
  static constexpr uint32_t kNotFound = UINT32_MAX;

  constexpr Text() = default;
  /** `bytes` must all be below 0x80. */
  constexpr Text(const char* bytes, uint32_t length) : data_(bytes), length_(length) {}
  constexpr Text(const char16_t* units, uint32_t length)
      : data_(units), length_(length), wide_(true) {}
  /** A literal in the source code. */
  template <size_t N>
  constexpr Text(const char (&literal)[N]) : Text(literal, static_cast<uint32_t>(N - 1)) {}
  template <size_t N>
  constexpr Text(const char16_t (&literal)[N]) : Text(literal, static_cast<uint32_t>(N - 1)) {}

  uint32_t length() const { return length_; }
  bool empty() const { return length_ == 0; }
  /** Two bytes per unit. The units may still all be ASCII, e.g. in a slice. */
  bool wide() const { return wide_; }
  const char* bytes() const { return static_cast<const char*>(data_); }
  const char16_t* units() const { return static_cast<const char16_t*>(data_); }

  char16_t operator[](uint32_t i) const {
    return wide_ ? units()[i] : static_cast<char16_t>(static_cast<unsigned char>(bytes()[i]));
  }

  /** Units `start` to `end` (exclusive). Both must be inside the text, in this order. */
  Text slice(uint32_t start, uint32_t end) const {
    return wide_ ? Text(units() + start, end - start) : Text(bytes() + start, end - start);
  }

  /** True if `part` stands at position `at`. */
  bool hasAt(uint32_t at, Text part) const;
  /** Position of the first `part`, or `kNotFound`. An empty part is found at once. */
  uint32_t find(Text part) const;

 private:
  const void* data_ = nullptr;
  uint32_t length_ = 0;
  bool wide_ = false;
};

bool operator==(Text a, Text b);
inline bool operator!=(Text a, Text b) { return !(a == b); }

/** Order by code units: negative, zero or positive. */
int compareText(Text a, Text b);

/** True if every unit is ASCII. */
bool isAscii(Text text);

/** A number from the units, for tables. */
uint32_t hashText(Text text);

/** The code point that starts at `at`, or the unit itself when it is half of a pair alone. */
char32_t codePointAt(Text text, uint32_t at);

/**
 * Writes `text` as UTF-8, without a zero at the end, and returns how many bytes the whole text
 * needs; nothing is written past `capacity`. Half of a surrogate pair becomes U+FFFD.
 */
size_t writeUtf8(Text text, char* out, size_t capacity);

}  // namespace artz
