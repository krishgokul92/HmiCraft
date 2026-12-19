/** Unit tests of the expression engine. `native/proofs/expr` compares it with TypeScript. */
#include <doctest.h>

#include <cmath>
#include <cstdlib>
#include <string>
#include <vector>

#include "artz/expr.h"
#include "artz/message.h"
#include "artz/number.h"
#include "artz/text_case.h"

using artz::ExprErrorCode;
using artz::ExprLoad;
using artz::Text;
using artz::Value;

/** Compiled expressions from expr_samples.cpp. */
struct ExprSample {
  const char* source;
  const char* code;
  int size;
};
extern const ExprSample kExprSamples[];
extern const int kExprSampleCount;

namespace {

std::string utf8(const Value& text) {
  std::string out(artz::writeUtf8(text.asText(), nullptr, 0), ' ');
  artz::writeUtf8(text.asText(), &out[0], out.size());
  return out;
}

std::string json(const Value& value) {
  artz::TextBuilder out;
  artz::appendJson(out, value);
  return utf8(out.finish());
}

Value text(const std::string& s) { return Value::utf8(s.data(), s.size()); }

Value list(std::initializer_list<Value> items) {
  artz::ListBuilder out(static_cast<uint32_t>(items.size()));
  for (const Value& v : items) out.add(v);
  return out.finish();
}

Value object(std::initializer_list<std::pair<const char*, Value>> entries) {
  artz::ObjectBuilder out;
  for (const auto& e : entries) out.set(text(e.first), e.second);
  return out.finish();
}

/** Counts the engine's memory, and refuses to give any after a number of requests. */
struct Memory {
  static Memory& get() {
    static Memory memory;
    return memory;
  }
  long long requests = 0;
  long long blocks = 0;
  long long left = -1;

  static void install() { artz::setAllocator({allocate, release, &get()}); }
  static void* allocate(size_t size, void* user) {
    auto& m = *static_cast<Memory*>(user);
    if (m.left == 0) return nullptr;
    if (m.left > 0) m.left--;
    m.requests++;
    m.blocks++;
    return std::malloc(size);
  }
  static void release(void* block, size_t, void* user) {
    static_cast<Memory*>(user)->blocks--;
    std::free(block);
  }
};

/** Counts memory during a test and checks that all of it was given back. */
struct CountedMemory {
  CountedMemory() { Memory::install(); }
  ~CountedMemory() { CHECK(Memory::get().blocks == 0); }
};

class TestHost : public artz::ExprHost {
 public:
  virtual ~TestHost() = default;

  Value data = object({{"speed", Value::number(88.4)},
                       {"gear", text("D")},
                       {"title", text("Größe")},
                       {"color", text("#34C759")},
                       {"numbers", list({Value::number(1), Value::number(2), Value::number(3.5)})},
                       {"rows",
                        list({object({{"id", Value::number(1)}, {"title", text("One")}}),
                              object({{"id", Value::number(0)}, {"title", text("Two")}})})}});
  Value index = Value::number(1);
  std::string reads;
  bool keepReads = true;

  const Value* root(artz::ExprRoot root, Text) override {
    return root == artz::ExprRoot::kData ? &data : root == artz::ExprRoot::kIndex ? &index : nullptr;
  }
  void onDependency(const artz::ExprDependency& d) override {
    if (!keepReads) return;
    reads += (reads.empty() ? "" : " ") + std::string(d.path.bytes(), d.path.length());
  }
  Value translate(const Value& key, const Value& args) override {
    if (key.asText() != Text("tracks")) return key;
    return artz::formatMessage("{n, plural, one {# track} other {# tracks}} of {name}",
                             artz::PluralRule::kEn, args);
  }
  const artz::LocaleData& locale() override { return artz::resolveLocale("en-US"); }
  double random(uint32_t callIndex) override { return 0.25 * (callIndex + 1); }
  double utcOffsetMinutes(double) override { return 90; }
};

const ExprSample& sample(const std::string& source) {
  for (int i = 0; i < kExprSampleCount; i++) {
    if (kExprSamples[i].source == source) return kExprSamples[i];
  }
  FAIL("no sample: " << source);
  return kExprSamples[0];
}

ExprLoad load(artz::ExprModule& module, const ExprSample& s) {
  return module.load(reinterpret_cast<const uint8_t*>(s.code), static_cast<size_t>(s.size));
}

/** The result of a sample as JSON, or its error with the source it points at. */
std::string run(const std::string& source, artz::ExprHost& host) {
  artz::ExprModule module;
  REQUIRE(load(module, sample(source)) == ExprLoad::kOk);
  artz::ExprEvaluator evaluator;
  Value value;
  artz::ExprError error;
  if (evaluator.evaluate(module, 0, host, &value, &error)) return json(value);
  return std::string(artz::exprErrorName(error.code)) + ": " +
         source.substr(error.start, error.end - error.start);
}

}  // namespace

// ------------------------------------------------------------------ values

TEST_CASE("text has UTF-16 units, also when it is stored with one byte each") {
  CountedMemory memory;
  const Value face = text("a😀b");
  CHECK(face.asText().length() == 4);
  const Value first = Value::string(face.asText().slice(0, 2));
  const Value second = Value::string(face.asText().slice(2, 4));
  CHECK(json(first) == "\"a\\ud83d\"");
  CHECK(utf8(first) == "a\xef\xbf\xbd");
  artz::TextBuilder joined;
  joined.append(first.asText());
  joined.append(second.asText());
  CHECK(joined.finish().sameAs(face));

  // A part that is all ASCII is the same value as if it had never been in wide text.
  const Value part = Value::string(face.asText().slice(0, 1));
  CHECK(!part.asText().wide());
  CHECK(part.sameAs(text("a")));
  CHECK(part.sameAs(Value::string("a")));
  CHECK_FALSE(part.sameAs(text("b")));
}

TEST_CASE("short ASCII text needs no memory") {
  CountedMemory memory;
  const long long before = Memory::get().requests;
  const Value short14 = Value::string("12345678901234");
  const Value copy = short14;
  CHECK(copy.sameAs(short14));
  CHECK(Memory::get().requests == before);
  const Value longer = Value::string("123456789012345");
  const Value shared = longer;
  CHECK(shared.sameAs(longer));
  CHECK(Memory::get().requests == before + 1);
}

TEST_CASE("UTF-8 that is not valid becomes U+FFFD, as browsers decode it") {
  CHECK(json(text("\xff")) == "\"\xef\xbf\xbd\"");
  CHECK(json(text("a\xe2\x82")) == "\"a\xef\xbf\xbd\"");
  CHECK(json(text("\xe2\x82z")) == "\"\xef\xbf\xbdz\"");
  CHECK(json(text("\xc0\x80")) == "\"\xef\xbf\xbd\xef\xbf\xbd\"");
  CHECK(json(text("\xed\xa0\x80")) == "\"\xef\xbf\xbd\xef\xbf\xbd\xef\xbf\xbd\"");
  CHECK(json(text("ä€😀")) == "\"ä€😀\"");
}

TEST_CASE("objects list their keys as JavaScript does") {
  CountedMemory memory;
  artz::ObjectBuilder out;
  for (const char* key : {"b", "10", "a", "9", "01", "-1", "4294967294", "4294967295", "0"}) {
    out.set(text(key), Value::string("first"));
  }
  out.set(text("a"), Value::string("second"));
  const Value made = out.finish();
  std::string keys;
  for (uint32_t i = 0; i < made.size(); i++) keys += utf8(made.entry(i).key) + " ";
  CHECK(keys == "0 9 10 4294967294 b a 01 -1 4294967295 ");
  CHECK(utf8(*made.find(text("a"))) == "second");
  CHECK(made.find(text("c")) == nullptr);
}

TEST_CASE("objects with many keys find all of them") {
  CountedMemory memory;
  artz::ObjectBuilder out;
  for (int i = 0; i < 1000; i++) {
    out.set(text("a key called " + std::to_string(i)), Value::number(i));
  }
  const Value made = out.finish();
  REQUIRE(made.size() == 1000);
  for (int i = 0; i < 1000; i++) {
    const Value* found = made.find(text("a key called " + std::to_string(i)));
    REQUIRE(found != nullptr);
    CHECK(found->asNumber() == i);
  }
  CHECK(made.find(text("a key called 1000")) == nullptr);
}

TEST_CASE("values that are nested too deeply are refused") {
  CountedMemory memory;
  Value value = list({});
  for (uint32_t i = 1; i < artz::kMaxNesting; i++) value = list({value});
  CHECK(value.nesting() == artz::kMaxNesting);
  CHECK(list({value}).isNone());
  CHECK(object({{"a", value}}).isNone());
}

TEST_CASE("text has a largest length") {
  CountedMemory memory;
  artz::TextBuilder out;
  const std::string part(1 << 20, 'x');
  for (int i = 0; i < 16; i++) out.append(Text(part.data(), 1 << 20));
  CHECK_FALSE(out.failed());
  CHECK_FALSE(out.finish().isNone());
  out.append(u'x');
  CHECK(out.failed());
  CHECK(out.finish().isNone());
}

// ------------------------------------------------------------------ numbers and text

TEST_CASE("numbers as text") {
  const auto str = [](double x) { return utf8(artz::toText(Value::number(x))); };
  CHECK(str(0.1 + 0.2) == "0.30000000000000004");
  CHECK(str(-0.0) == "0");
  CHECK(str(1e21) == "1e+21");
  CHECK(str(123456789012345680000.0) == "123456789012345680000");
  CHECK(str(-1.5e-7) == "-0.00000015");
  CHECK(str(5e-324).size() == 326);
  CHECK(str(-1.7976931348623157e308) == "-1.7976931348623157e+308");
  CHECK(str(std::nan("")) == "NaN");
  CHECK(artz::parseNumber("-12.5e2") == -1250);
  CHECK(artz::parseNumber("1e999") == HUGE_VAL);
  CHECK(artz::parseNumber("0.001e-999") == 0);
  CHECK(artz::parseNumber(Text("5e-324")) == 5e-324);
}

TEST_CASE("upper and lower case") {
  CHECK(utf8(artz::upperCase(text("straße ﬁn ǆ"))) == "STRASSE FIN Ǆ");
  CHECK(utf8(artz::lowerCase(text("ΟΔΟΣ ΣΑΣ. Σ"))) == "οδος σας. σ");
}

// ------------------------------------------------------------------ expressions

TEST_CASE("06.7 results, errors and what was read") {
  CountedMemory memory;
  TestHost host;
  CHECK(run("data.rows[data.rows[0].id].value ?? -1", host) == "-1");
  CHECK(host.reads == "data.rows.0.id data.rows.1.value");
  CHECK(run("t('tracks', {n: index, name: data.title})", host) == "\"1 track of Größe\"");
  CHECK(run("upper(data.title) + lower('ΑΣ ΟΔΟΣ')", host) == "\"GRÖSSEας οδος\"");
  CHECK(run("format('{0} of {1}: {2}', index, count(data.rows), data.rows[0])", host) ==
        "\"1 of 2: {\\\"id\\\":1,\\\"title\\\":\\\"One\\\"}\"");
  CHECK(run("formatTime(0, 'HH:mm')", host) == "\"01:30\"");
  CHECK(run("1 / (index - 1)", host) == "expr.divideByZero: index - 1");
  CHECK(run("data.title.x", host) == "expr.type: x");
  CHECK(run("data.numbers[0.5]", host) == "expr.index: 0.5");
  host.reads.clear();
  // What was read before a mistake counts, too.
  CHECK(run("data.rows[nobody].title + data.rows[index][t('key')]", host) ==
        "expr.unknownName: nobody");
  CHECK(host.reads == "data.rows");
}

TEST_CASE("06.7 evaluating without new text and lists asks for no memory once warm") {
  CountedMemory memory;
  TestHost host;
  host.keepReads = false;
  artz::ExprEvaluator evaluator;
  Value value;
  artz::ExprError error;
  int checked = 0;
  // The samples before the empty one make no text longer than 14 characters, and no lists.
  for (int i = 0; kExprSamples[i].code != nullptr; i++) {
    CAPTURE(kExprSamples[i].source);
    artz::ExprModule module;
    REQUIRE(load(module, kExprSamples[i]) == ExprLoad::kOk);
    evaluator.evaluate(module, 0, host, &value, &error);
    const long long before = Memory::get().requests;
    for (int k = 0; k < 1000; k++) evaluator.evaluate(module, 0, host, &value, &error);
    CHECK(Memory::get().requests == before);
    checked++;
  }
  CHECK(checked > 10);
}

TEST_CASE("a host may evaluate another expression while it answers") {
  struct NestedHost : TestHost {
    artz::ExprEvaluator* evaluator = nullptr;
    artz::ExprModule inner;
    int depth = 0;
    Value translate(const Value& key, const Value& args) override {
      if (depth == 100) return TestHost::translate(key, args);
      depth++;
      Value value;
      artz::ExprError error;
      CHECK(evaluator->evaluate(inner, 0, *this, &value, &error));
      depth--;
      return value;
    }
  };
  CountedMemory memory;
  NestedHost host;
  host.keepReads = false;
  artz::ExprEvaluator evaluator;
  host.evaluator = &evaluator;
  REQUIRE(load(host.inner, sample("t('tracks', {n: index, name: data.title})")) == ExprLoad::kOk);
  Value value;
  artz::ExprError error;
  REQUIRE(evaluator.evaluate(host.inner, 0, host, &value, &error));
  CHECK(utf8(value) == "1 track of Größe");
}

// ------------------------------------------------------------------ trouble

TEST_CASE("running out of memory is an error, not a crash") {
  Memory& memory = Memory::get();
  Memory::install();
  {
    TestHost host;
    host.keepReads = false;
    for (int i = 0; i < kExprSampleCount; i++) {
      if (kExprSamples[i].code == nullptr) continue;
      CAPTURE(kExprSamples[i].source);
      bool complete = false;
      for (int allowed = 0; !complete; allowed++) {
        REQUIRE(allowed < 1000);
        const long long before = memory.blocks;
        {
          artz::ExprModule module;
          artz::ExprEvaluator evaluator;
          memory.left = allowed;
          const ExprLoad loaded = load(module, kExprSamples[i]);
          CHECK((loaded == ExprLoad::kOk || loaded == ExprLoad::kNoMemory));
          if (loaded == ExprLoad::kOk) {
            Value value;
            artz::ExprError error;
            evaluator.evaluate(module, 0, host, &value, &error);
            // Memory was enough when some is left.
            complete = memory.left > 0;
          }
          memory.left = -1;
        }
        CHECK(memory.blocks == before);
      }
    }
  }
  CHECK(memory.blocks == 0);
}

TEST_CASE("code of another version, cut off or with something behind it is refused") {
  artz::ExprModule module;
  for (int i = 0; i < kExprSampleCount; i++) {
    const ExprSample& s = kExprSamples[i];
    if (s.code == nullptr) continue;
    std::vector<uint8_t> code(s.code, s.code + s.size);
    for (size_t size = 0; size < code.size(); size++) {
      CHECK(module.load(code.data(), size) == ExprLoad::kDamaged);
      CHECK(module.programCount() == 0);
    }
    code.push_back(0);
    CHECK(module.load(code.data(), code.size()) == ExprLoad::kDamaged);
    code.pop_back();
    code[4]++;
    CHECK(module.load(code.data(), code.size()) == ExprLoad::kWrongVersion);
  }
}

TEST_CASE("damaged code does no harm") {
  CountedMemory memory;
  TestHost host;
  host.keepReads = false;
  artz::ExprEvaluator evaluator;
  artz::ExprModule module;
  uint32_t state = 1;
  const auto random = [&state](size_t below) {
    state = state * 1664525u + 1013904223u;
    return static_cast<size_t>((static_cast<uint64_t>(state) * below) >> 32);
  };
  int ran = 0;
  for (int round = 0; round < 20000; round++) {
    const ExprSample& s = kExprSamples[random(static_cast<size_t>(kExprSampleCount))];
    if (s.code == nullptr) continue;
    std::vector<uint8_t> code(s.code, s.code + s.size);
    for (size_t changes = 1 + random(3); changes > 0; changes--) {
      const size_t at = 5 + random(code.size() - 5);
      switch (random(4)) {
        case 0:
          code[at] = static_cast<uint8_t>(random(256));
          break;
        case 1:
          code[at] = static_cast<uint8_t>(random(40));
          break;
        case 2:
          code[at] = static_cast<uint8_t>(code[at] + 1);
          break;
        default:
          code[at] = code[5 + random(code.size() - 5)];
      }
    }
    if (module.load(code.data(), code.size()) != ExprLoad::kOk) continue;
    Value value;
    artz::ExprError error;
    for (uint32_t p = 0; p < module.programCount(); p++) {
      if (!evaluator.evaluate(module, p, host, &value, &error)) CHECK(error.start <= error.end);
    }
    ran++;
  }
  CHECK(ran > 1000);
}
