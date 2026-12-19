#include "artz/hash.h"

#include <doctest.h>

#include <cstring>
#include <vector>

namespace {

uint64_t hashOf(const char* text) { return artz::hash64(text, std::strlen(text)); }

}  // namespace

TEST_CASE("hash64 gives the known values of XXH64 with seed 0") {
  CHECK(artz::hash64(nullptr, 0) == 0xef46db3751d8e999u);
  CHECK(hashOf("a") == 0xd24ec4f1a98c6e5bu);
  CHECK(hashOf("as") == 0x1c330fb2d66be179u);
  CHECK(hashOf("asd") == 0x631c37ce72a97393u);
  CHECK(hashOf("asdf") == 0x415872f599cea71eu);
  CHECK(hashOf("abc") == 0x44bc2cf5ad770999u);
  // 39 and 63 bytes: the four running sums and every kind of rest.
  CHECK(hashOf("Nobody inspects the spammish repetition") == 0xfbcea83c8a378bf1u);
  CHECK(hashOf("Call me Ishmael. Some years ago--never mind how long precisely-") ==
        0x02a2e85470d6fd96u);
}

TEST_CASE("hash64 does not depend on the address of the data") {
  std::vector<uint8_t> bytes(300 + 8);
  for (size_t i = 0; i < 300; i++) bytes[i] = static_cast<uint8_t>(i * 7);
  const uint64_t expected = artz::hash64(bytes.data(), 300);
  for (size_t shift = 1; shift < 8; shift++) {
    std::memmove(bytes.data() + shift, bytes.data() + shift - 1, 300);
    CHECK(artz::hash64(bytes.data() + shift, 300) == expected);
  }
}
