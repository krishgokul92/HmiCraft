// CAN (05 § 5.9.1): bits as a DBC numbers them, the simulated bus, and how long values stand.
#include "can.h"

#include <doctest.h>

#include <array>
#include <cstdint>
#include <string>
#include <vector>

#include "artz/logic/values.h"

using artz::Value;
using artz::logic::CanBus;
using artz::logic::canExtract;
using artz::logic::CanFrame;
using artz::logic::canInsert;
using artz::logic::CanLoss;
using artz::logic::DataWarning;

namespace {

/** Speed in a message that must come every 500 ms, the odometer in one without a limit. */
const char* kCatalog = R"({"id": "ds_v", "name": "v", "fields": {
  "speed": {"kind": "signal", "type": "number", "wave": "constant", "min": 5,
            "can": {"message": "Status", "signal": "Speed"}},
  "gear": {"kind": "value", "type": "integer", "value": 1,
           "can": {"message": "Status", "signal": "Gear"}},
  "odometer": {"kind": "value", "type": "integer", "value": 7,
               "can": {"message": "Odo", "signal": "Km"}}},
  "can": {"messages": [
    {"name": "Status", "id": 291, "length": 2, "cycleMs": 100, "timeoutMs": 500, "signals": [
      {"name": "Speed", "start": 0, "length": 8}, {"name": "Gear", "start": 8, "length": 8}]},
    {"name": "Odo", "id": 292, "length": 1, "cycleMs": 100, "signals": [
      {"name": "Km", "start": 0, "length": 8}]}]}})";

Value json(const std::string& text) {
  std::string error;
  Value out = artz::logic::parseJson(text, &error);
  REQUIRE_MESSAGE(error.empty(), error);
  return out;
}

CanFrame frame(uint32_t id, std::vector<uint8_t> bytes) {
  CanFrame f;
  f.id = id;
  f.length = static_cast<uint8_t>(bytes.size());
  for (size_t i = 0; i < bytes.size(); i++) f.data[i] = bytes[i];
  return f;
}

std::string paths(const std::vector<CanLoss>& losses) {
  std::string out;
  for (const CanLoss& l : losses) out += (out.empty() ? "" : " ") + l.path;
  return out;
}

}  // namespace

TEST_CASE("a value goes when no frame carried it for the time limit of its message") {
  std::vector<DataWarning> warnings;
  CanBus bus;
  bus.build({json(kCatalog)}, false, warnings);
  REQUIRE(warnings.empty());
  // Without the simulated bus there is none before the first frame.
  CHECK(paths(bus.lost(0)) == "data.v.speed data.v.gear");
  CHECK(bus.lost(0).empty());
  const std::vector<artz::logic::CanValue> values = bus.decode(frame(291, {80, 3}), 1000);
  REQUIRE(values.size() == 2);
  CHECK(values[0].value.asNumber() == 80);
  CHECK(bus.lost(1499).empty());
  // A frame too short for the gear keeps only the speed alive.
  CHECK(bus.decode(frame(291, {81}), 1200).size() == 1);
  std::vector<CanLoss> gone = bus.lost(1500);
  CHECK(paths(gone) == "data.v.gear");
  REQUIRE(gone.size() == 1);
  CHECK(gone[0].heard);
  CHECK(gone[0].message == "Status");
  CHECK(gone[0].timeoutMs == 500);
  CHECK(paths(bus.lost(1700)) == "data.v.speed");
  // Told once, and again after the next frame.
  CHECK(bus.lost(9000).empty());
  bus.decode(frame(291, {82, 4}), 9000);
  CHECK(bus.lost(9400).empty());
  CHECK(paths(bus.lost(9500)) == "data.v.speed data.v.gear");
  // A message without a limit keeps its last value.
  bus.decode(frame(292, {8}), 9000);
  CHECK(bus.lost(1e9).empty());
}

TEST_CASE("a value the design writes stands for the time limit too") {
  std::vector<DataWarning> warnings;
  CanBus bus;
  bus.build({json(kCatalog)}, false, warnings);
  bus.lost(0);
  CanFrame sent;
  const auto value = [](const std::string& path) {
    return Value::number(path == "data.v.gear" ? 4 : 60);
  };
  REQUIRE(bus.written("data.v.gear", 100, value, &sent, warnings));
  CHECK(CanBus::hex(sent) == "3c04");
  CHECK(bus.lost(599).empty());
  CHECK(paths(bus.lost(600)) == "data.v.gear");
}

TEST_CASE("the simulated bus stands in for the car until its frames come") {
  std::vector<DataWarning> warnings;
  CanBus bus;
  bus.build({json(kCatalog)}, true, warnings);
  const auto own = [](const std::string&) { return Value::number(5); };
  CHECK(bus.lost(0).empty());
  CHECK(bus.due(0, own, warnings).size() == 2);
  CHECK(bus.lost(5000).empty());
  // The car sends the message: from now on its time limit counts.
  const CanFrame real = frame(291, {80, 3});
  bus.heard(real);
  bus.decode(real, 5000);
  CHECK(bus.due(6000, own, warnings).size() == 1);
  CHECK(paths(bus.lost(6000)) == "data.v.speed data.v.gear");

  // Off: what the simulated bus gave goes, what the car gave stays.
  std::vector<std::string> shown;
  bus.simulateAll(false, &shown);
  CHECK(shown == std::vector<std::string>{"data.v.odometer"});
  CHECK(bus.due(7000, own, warnings).empty());
  // On again: every message, until its frames come.
  shown.clear();
  bus.simulateAll(true, &shown);
  CHECK(shown.size() == 3);
  CHECK(bus.lost(8000).empty());
  CHECK(bus.due(8000, own, warnings).size() == 2);
  // One message silent, as the CAN tab can make it: its time limit counts from its last frame.
  bus.decode(real, 8000);
  shown.clear();
  CHECK(bus.simulate("v", "Status", false, &shown));
  CHECK(shown.empty());
  CHECK(bus.lost(8499).empty());
  CHECK(paths(bus.lost(8500)) == "data.v.speed data.v.gear");
  CHECK(bus.simulate("v", "Status", true, &shown));
  CHECK(shown == std::vector<std::string>{"data.v.speed", "data.v.gear"});
  CHECK(bus.lost(9000).empty());
}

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
