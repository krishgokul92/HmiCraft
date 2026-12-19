// CAN bits as a DBC numbers them (05 § 5.9.1): reading and writing both byte orders.
#include "can.h"

#include <doctest.h>

#include <array>
#include <cstdint>

using artz::logic::canExtract;
using artz::logic::canInsert;

TEST_CASE("little-endian signals read upward from the start bit") {
  const std::array<uint8_t, 8> d{0x34, 0x12, 0, 0, 0, 0, 0, 0};
  uint64_t raw = 0;
  REQUIRE(canExtract(d.data(), 8, 0, 16, false, &raw));
  CHECK(raw == 0x1234);
  REQUIRE(canExtract(d.data(), 8, 4, 8, false, &raw));
  CHECK(raw == 0x23);
  // Past the frame's bytes: not read.
  CHECK_FALSE(canExtract(d.data(), 2, 8, 16, false, &raw));
}

TEST_CASE("big-endian signals read from their most significant bit in DBC numbering") {
  // Start bit 7 is bit 7 of byte 0; the 12 bits are byte 0 and the high nibble of byte 1.
  const std::array<uint8_t, 8> d{0xAB, 0xC0, 0, 0, 0, 0, 0, 0};
  uint64_t raw = 0;
  REQUIRE(canExtract(d.data(), 8, 7, 12, true, &raw));
  CHECK(raw == 0xABC);
  // A 16-bit big-endian value starting at bit 23 (byte 2, bit 7).
  const std::array<uint8_t, 8> e{0, 0, 0x12, 0x34, 0, 0, 0, 0};
  REQUIRE(canExtract(e.data(), 8, 23, 16, true, &raw));
  CHECK(raw == 0x1234);
}

TEST_CASE("writing then reading gives the same bits, in both byte orders, across byte edges") {
  for (const bool big : {false, true}) {
    for (int start = 0; start < 64; start += 3) {
      for (const int length : {1, 3, 7, 8, 12, 16, 20}) {
        std::array<uint8_t, 8> d{};
        d.fill(0xA5);
        const uint64_t value = 0x9E3779B97F4A7C15ull & ((1ull << length) - 1);
        uint64_t probe = 0;
        if (!canExtract(d.data(), 8, start, length, big, &probe)) continue;
        canInsert(d.data(), 8, start, length, big, value);
        uint64_t back = 0;
        REQUIRE(canExtract(d.data(), 8, start, length, big, &back));
        CHECK_MESSAGE(back == value, "big=" << big << " start=" << start << " length=" << length);
      }
    }
  }
}

TEST_CASE("writing a signal leaves the other bits alone") {
  std::array<uint8_t, 8> d{};
  d.fill(0xFF);
  canInsert(d.data(), 8, 8, 8, false, 0);
  CHECK(d[0] == 0xFF);
  CHECK(d[1] == 0x00);
  CHECK(d[2] == 0xFF);
}
