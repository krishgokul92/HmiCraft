#include "artz/random.h"

#include "artz/number.h"

namespace artz {
namespace {

constexpr uint32_t kHashStart = 0x811c9dc5u;

/** Continues a hash with the UTF-8 form of `text`. */
uint32_t hashUtf8(uint32_t hash, Text text) {
  for (uint32_t i = 0; i < text.length();) {
    const uint32_t next = i + (codePointAt(text, i) > 0xffff ? 2 : 1);
    char bytes[4];
    const size_t size = writeUtf8(text.slice(i, next), bytes, sizeof bytes);
    for (size_t k = 0; k < size; k++) {
      hash = (hash ^ static_cast<unsigned char>(bytes[k])) * 0x01000193u;
    }
    i = next;
  }
  return hash;
}

uint32_t hashNumber(uint32_t hash, uint32_t n) {
  char digits[kMaxNumberText];
  const uint32_t length = writeNumber(n, digits);
  return hashUtf8(hash, Text(digits, length));
}

}  // namespace

uint32_t fnv1a32(Text text) { return hashUtf8(kHashStart, text); }

double mulberry32(uint32_t seed) {
  const uint32_t a = seed + 0x6d2b79f5u;
  uint32_t t = (a ^ (a >> 15)) * (1u | a);
  t = (t + (t ^ (t >> 7)) * (61u | t)) ^ t;
  return static_cast<double>(t ^ (t >> 14)) / 4294967296.0;
}

double randomDraw(Text sessionSeed, Text ownerPath, Text site, uint32_t callIndex,
                  uint32_t evaluationCount) {
  // The hash of "seed|path|site|index|count", without making that string.
  uint32_t hash = hashUtf8(kHashStart, sessionSeed);
  hash = hashUtf8(hashUtf8(hash, "|"), ownerPath);
  hash = hashUtf8(hashUtf8(hash, "|"), site);
  hash = hashNumber(hashUtf8(hash, "|"), callIndex);
  hash = hashNumber(hashUtf8(hash, "|"), evaluationCount);
  return mulberry32(hash);
}

}  // namespace artz
