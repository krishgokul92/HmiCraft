#include "artz/text.h"

#include <cstring>

namespace artz {

bool operator==(Text a, Text b) {
  if (a.length() != b.length()) return false;
  if (a.length() == 0) return true;
  if (a.wide() == b.wide()) {
    const size_t size = a.wide() ? a.length() * sizeof(char16_t) : a.length();
    return std::memcmp(a.wide() ? static_cast<const void*>(a.units()) : a.bytes(),
                       b.wide() ? static_cast<const void*>(b.units()) : b.bytes(), size) == 0;
  }
  for (uint32_t i = 0; i < a.length(); i++) {
    if (a[i] != b[i]) return false;
  }
  return true;
}

int compareText(Text a, Text b) {
  const uint32_t shorter = a.length() < b.length() ? a.length() : b.length();
  for (uint32_t i = 0; i < shorter; i++) {
    if (a[i] != b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length() == b.length() ? 0 : a.length() < b.length() ? -1 : 1;
}

bool Text::hasAt(uint32_t at, Text part) const {
  return at <= length_ && part.length() <= length_ - at && slice(at, at + part.length()) == part;
}

uint32_t Text::find(Text part) const {
  if (part.empty()) return 0;
  if (part.length() > length_) return kNotFound;
  const char16_t first = part[0];
  const uint32_t last = length_ - part.length();
  for (uint32_t i = 0; i <= last; i++) {
    if ((*this)[i] == first && hasAt(i, part)) return i;
  }
  return kNotFound;
}

bool isAscii(Text text) {
  if (!text.wide()) return true;
  for (uint32_t i = 0; i < text.length(); i++) {
    if (text.units()[i] >= 0x80) return false;
  }
  return true;
}

uint32_t hashText(Text text) {
  uint32_t hash = 0x811c9dc5u;
  for (uint32_t i = 0; i < text.length(); i++) hash = (hash ^ text[i]) * 0x01000193u;
  // The low bits choose the place in a table: mix the high ones in.
  return hash ^ (hash >> 15);
}

char32_t codePointAt(Text text, uint32_t at) {
  const char16_t unit = text[at];
  if (unit < 0xd800 || unit > 0xdbff || at + 1 >= text.length()) return unit;
  const char16_t next = text[at + 1];
  if (next < 0xdc00 || next > 0xdfff) return unit;
  return 0x10000u + ((static_cast<char32_t>(unit) - 0xd800u) << 10) + (next - 0xdc00u);
}

size_t writeUtf8(Text text, char* out, size_t capacity) {
  size_t size = 0;
  const auto put = [&](char32_t byte) {
    if (size < capacity) out[size] = static_cast<char>(byte);
    size++;
  };
  for (uint32_t i = 0; i < text.length(); i++) {
    char32_t c = codePointAt(text, i);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd;
    if (c < 0x80) {
      put(c);
    } else if (c < 0x800) {
      put(0xc0 | (c >> 6));
      put(0x80 | (c & 63));
    } else if (c < 0x10000) {
      put(0xe0 | (c >> 12));
      put(0x80 | ((c >> 6) & 63));
      put(0x80 | (c & 63));
    } else {
      put(0xf0 | (c >> 18));
      put(0x80 | ((c >> 12) & 63));
      put(0x80 | ((c >> 6) & 63));
      put(0x80 | (c & 63));
      i++;
    }
  }
  return size;
}

}  // namespace artz
