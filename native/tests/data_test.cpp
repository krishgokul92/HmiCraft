// The data tree (05 § 5.9): the fields' own values, CAN values over them, overrides over those.
#include "data.h"

#include <doctest.h>

#include <chrono>
#include <map>
#include <string>
#include <vector>

#include "artz/logic/values.h"

using artz::Value;
using artz::logic::DataChange;
using artz::logic::DataModel;
using artz::logic::DataWarning;
using artz::logic::SetDataOp;
using artz::logic::TableLookup;
using artz::logic::toJson;

namespace {

Value json(const std::string& text) {
  std::string error;
  Value out = artz::logic::parseJson(text, &error);
  REQUIRE_MESSAGE(error.empty(), error);
  return out;
}

Value at(const Value& tree, const std::string& path) {
  std::vector<std::string> segs;
  REQUIRE(artz::logic::dataSegments(path, &segs));
  return artz::logic::getIn(tree, segs);
}

/** What a data model must show: its layers, put over each other anew. */
struct Layers {
  using Layer = std::map<std::string, Value>;
  Value base;
  Layer can;
  Layer overrides;

  static Value with(const Value& tree, const std::string& path, const Value& value) {
    std::vector<std::string> segs;
    Value out;
    REQUIRE(artz::logic::dataSegments(path, &segs));
    return artz::logic::setIn(tree, segs, 0, value, &out) ? out : tree;
  }
  Value tree() const {
    Value out = base;
    for (const Layer* layer : {&can, &overrides}) {
      for (const auto& v : *layer) out = with(out, v.first, v.second);
    }
    return out;
  }
};

const char* kCar = R"({"id": "ds_car", "name": "car", "fields": {
  "speed": {"kind": "signal", "type": "number", "wave": "sine", "min": 0, "max": 200},
  "rpm": {"kind": "signal", "type": "number", "wave": "saw", "min": 0, "max": 8000},
  "gear": {"kind": "value", "type": "string", "value": "P"},
  "belt": {"kind": "value", "type": "boolean", "value": false},
  "trips": {"kind": "value", "type": "list", "value": [1, 2, [3, 4]]},
  "lamps": {"kind": "object", "fields": {
    "left": {"kind": "value", "type": "boolean", "value": true},
    "level": {"kind": "value", "type": "number", "value": 4}}},
  "seat": {"kind": "value", "type": "object", "value": {"height": 3, "warm": {"on": true}}}}})";

struct Random {
  uint32_t state;
  uint32_t next(uint32_t below) {
    state = state * 1664525u + 1013904223u;
    return (state >> 8) % below;
  }
  template <class T, size_t N>
  const T& pick(const T (&items)[N]) {
    return items[next(static_cast<uint32_t>(N))];
  }
};

}  // namespace

TEST_CASE("the data the design sees is what its layers give, whatever is written in which order") {
  // The fields, and the values that others can put into them or into parts of them.
  const std::string kCanPaths[] = {"data.car.speed", "data.car.gear", "data.car.belt",
                                   "data.car.lamps.level", "data.car.trips", "data.car.seat"};
  const std::string kPaths[] = {"data.car.speed",       "data.car.rpm",         "data.car.gear",
                                "data.car.belt",        "data.car.trips",       "data.car.trips.0",
                                "data.car.trips.2",     "data.car.trips.2.1",   "data.car.trips.7",
                                "data.car.lamps",       "data.car.lamps.left",  "data.car.lamps.level",
                                "data.car.lamps.other", "data.car.another",     "data.car.seat",
                                "data.car.seat.height", "data.car.seat.warm",   "data.car.seat.warm.on",
                                "data.car",             "data.bus.number",      "data.none.at.all",
                                "data.car.speed-limit"};
  const std::string kFields[] = {"data.car.gear", "data.car.belt", "data.car.trips",
                                 "data.car.lamps.left", "data.car.lamps.level", "data.car.seat",
                                 "data.bus.number"};
  const Value kValues[] = {Value::number(1),
                           Value::number(-0.5),
                           Value::null(),
                           Value::boolean(true),
                           artz::logic::text("D"),
                           artz::logic::text("a text that is longer than fourteen letters"),
                           json("[]"),
                           json("[5, 6, 7]"),
                           json(R"([[1], {"deep": [[2]]}])"),
                           json("{}"),
                           json(R"({"height": 9, "level": 1, "left": false, "speed": 7})")};
  const SetDataOp kOps[] = {SetDataOp::kSet, SetDataOp::kIncrement, SetDataOp::kToggle,
                            SetDataOp::kPush, SetDataOp::kRemoveAt};

  for (uint32_t seed = 1; seed <= 300; seed++) {
    Random random{seed * 7919u};
    std::vector<DataWarning> warnings;
    DataModel model;
    model.build({json(kCar), json(R"({"id": "ds_bus", "name": "bus", "fields":
      {"number": {"kind": "value", "type": "integer", "value": 12}}})")},
                1, TableLookup(), true, warnings);
    REQUIRE(warnings.empty());
    Layers expected;
    expected.base = model.tree();
    // Whoever holds data keeps it as it was, whatever happens to the model afterwards.
    std::vector<std::pair<Value, std::string>> held;
    double t = 0;
    bool simulated = true;
    for (int step = 0; step < 60; step++) {
      std::string what;
      const uint32_t n = random.next(12);
      if (n < 3) {
        const std::string& path = random.pick(kCanPaths);
        const Value& value = random.pick(kValues);
        what = "CAN " + path + " = " + toJson(value);
        const auto old = expected.can.find(path);
        const bool same = old != expected.can.end() && old->second.identical(value);
        CHECK(model.setCan(path, value) == !same);
        expected.can[path] = value;
      } else if (n < 6) {
        const std::string& path = random.pick(kPaths);
        const Value value = random.next(4) == 0 ? Value() : random.pick(kValues);
        what = "override " + path + " = " + (value.isNone() ? "(cleared)" : toJson(value));
        const std::string error = model.setOverride(path, value);
        if (value.isNone()) {
          CHECK(error.empty());
          expected.overrides.erase(path);
        } else {
          std::vector<std::string> segs;
          Value probe;
          artz::logic::dataSegments(path, &segs);
          CHECK(error.empty() == artz::logic::setIn(expected.base, segs, 0, value, &probe));
          if (error.empty()) expected.overrides[path] = value;
        }
      } else if (n < 8) {
        std::string path = random.pick(kFields);
        const std::string field = path;
        if (path == "data.car.trips" && random.next(2) == 0) path += ".1";
        if (path == "data.car.seat" && random.next(2) == 0) path += ".warm.on";
        const Value& value = random.pick(kValues);
        const SetDataOp op = random.pick(kOps);
        what = "write " + path + " " + std::to_string(static_cast<int>(op)) + " " + toJson(value);
        Value written;
        if (model.write(path, op, &value, &written).empty()) {
          expected.base = Layers::with(expected.base, path, written);
          expected.can.erase(field);
        }
      } else if (n < 9) {
        t += 100;
        what = "signals";
        const Value before = expected.tree();
        const std::vector<DataChange> changes = model.updateSignals(t);
        size_t changed = 0;
        for (const char* path : {"data.car.speed", "data.car.rpm"}) {
          expected.base = Layers::with(expected.base, path, model.own(path));
        }
        const Value after = expected.tree();
        for (const char* path : {"data.car.speed", "data.car.rpm"}) {
          if (toJson(at(before, path)) != toJson(at(after, path))) changed++;
        }
        CHECK(changes.size() == changed);
        for (const DataChange& c : changes) {
          CHECK(toJson(c.previous) == toJson(at(before, c.path)));
          CHECK(toJson(c.value) == toJson(at(after, c.path)));
        }
      } else if (n < 10) {
        const std::string& path = random.pick(kCanPaths);
        what = "CAN " + path + " cleared";
        CHECK(model.clearCan(path) == (expected.can.erase(path) > 0));
      } else if (n < 11) {
        simulated = !simulated;
        what = simulated ? "simulation on" : "simulation off";
        const Value before = expected.tree();
        const std::vector<DataChange> changes = model.simulate(simulated, t);
        for (const char* path : {"data.car.speed", "data.car.rpm"}) {
          CHECK(model.own(path).isNumber() == simulated);
          expected.base = Layers::with(expected.base, path, model.own(path));
        }
        const Value after = expected.tree();
        for (const DataChange& c : changes) {
          CHECK(toJson(c.previous) == toJson(at(before, c.path)));
          CHECK(toJson(c.value) == toJson(at(after, c.path)));
        }
        // Nothing moves by itself while it is off.
        if (!simulated) CHECK(model.updateSignals(t + 250).empty());
      } else {
        what = "hold";
        const Value part = random.next(2) == 0 ? model.tree() : model.get(random.pick(kPaths));
        held.emplace_back(part, toJson(part));
      }
      REQUIRE_MESSAGE(toJson(model.tree()) == toJson(expected.tree()),
                      "seed " << seed << ", step " << step << ": " << what);
      for (const auto& h : held) REQUIRE(toJson(h.first) == h.second);
    }
  }
}

TEST_CASE("without the simulation a simulated field has no value until one comes from outside") {
  std::vector<DataWarning> warnings;
  DataModel model;
  model.build({json(kCar)}, 1, TableLookup(), false, warnings);
  CHECK(model.get("data.car.speed").isNull());
  CHECK(model.get("data.car.rpm").isNull());
  // What the project itself holds is there.
  CHECK(toJson(model.get("data.car.gear")) == "\"P\"");
  CHECK(model.updateSignals(500).empty());
  CHECK(model.setOverride("data.car.speed", Value::number(88)).empty());
  CHECK(model.get("data.car.speed").asNumber() == 88);
  // Not known any more is not the same as never set: a field with a start value has none then.
  CHECK(model.setOverride("data.car.gear", Value::null()).empty());
  CHECK(model.get("data.car.gear").isNull());
  CHECK(model.setOverride("data.car.gear", Value()).empty());
  CHECK(toJson(model.get("data.car.gear")) == "\"P\"");
}

TEST_CASE("an increment starts from the value shown, not from the start value under it") {
  std::vector<DataWarning> warnings;
  DataModel model;
  model.build({json(kCar)}, 1, TableLookup(), true, warnings);
  const Value one = Value::number(1);
  Value written;
  // From a CAN frame.
  model.setCan("data.car.lamps.level", Value::number(9));
  REQUIRE(model.write("data.car.lamps.level", SetDataOp::kIncrement, &one, &written).empty());
  CHECK(written.asNumber() == 10);
  CHECK(model.get("data.car.lamps.level").asNumber() == 10);
  // From the program around the engine, whose value stays until it sends another one.
  model.setOverride("data.car.belt", Value::boolean(true));
  REQUIRE(model.write("data.car.belt", SetDataOp::kToggle, nullptr, &written).empty());
  CHECK_FALSE(written.asBoolean());
  CHECK(model.get("data.car.belt").asBoolean());
  // A value that is not known cannot be counted on.
  model.setCan("data.car.lamps.level", Value::null());
  CHECK_FALSE(model.write("data.car.lamps.level", SetDataOp::kIncrement, &one, &written).empty());
  CHECK(model.get("data.car.lamps.level").isNull());
}

TEST_CASE("many values in one frame cost each about the same") {
  // As a car sends them: every signal of a large flat data source is new in every frame.
  const int count = 2000;
  std::string fields;
  std::vector<std::string> paths;
  for (int i = 0; i < count; i++) {
    const std::string name = "signal" + std::to_string(i);
    fields += (i == 0 ? "\"" : ", \"") + name +
              "\": {\"kind\": \"value\", \"type\": \"number\", \"value\": 0}";
    paths.push_back("data.car." + name);
  }
  std::vector<DataWarning> warnings;
  DataModel model;
  model.build({json("{\"id\": \"ds_car\", \"name\": \"car\", \"fields\": {" + fields + "}}")}, 1,
              TableLookup(), true, warnings);
  const auto start = std::chrono::steady_clock::now();
  for (int frame = 1; frame <= 20; frame++) {
    for (int i = 0; i < count; i++) {
      if (i % 2 == 0) model.setCan(paths[i], Value::number(frame + i));
      else model.setOverride(paths[i], Value::number(frame + i));
    }
  }
  const std::chrono::duration<double> spent = std::chrono::steady_clock::now() - start;
  CHECK(model.get(paths[0]).asNumber() == 20);
  CHECK(model.get(paths[count - 1]).asNumber() == 20 + count - 1);
  // About 0.03 s; with a new tree for each value it was hours.
  CHECK(spent.count() < 5);
}
