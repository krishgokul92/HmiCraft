/**
 * Proof that the native expression engine gives the same results as `@hmicraft/expr`. It repeats
 * the cases that `native/tools/expr-cases.mts` wrote, prints a summary and the first differences,
 * and returns 1 if there is any.
 *
 *   artz_expr_proof <cases.bin> [--mutations <n>]
 *
 * Besides the cases it checks the functions on their own, that evaluations without new texts or
 * lists ask for no memory, that damaged code does no harm, and how long evaluations take.
 */
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "artz/coerce.h"
#include "artz/expr.h"
#include "artz/math.h"
#include "artz/message.h"
#include "artz/number.h"
#include "artz/random.h"
#include "artz/text_case.h"

using artz::Text;
using artz::Value;

// ------------------------------------------------------------------ memory

/** Requests for memory: by the engine, and by anything else in this program. */
static long long engineRequests = 0;
static long long otherRequests = 0;
static long long engineBytes = 0;

static void* countedAllocate(size_t size, void*) {
  engineRequests++;
  engineBytes += static_cast<long long>(size);
  return std::malloc(size);
}
static void countedRelease(void* block, size_t size, void*) {
  engineBytes -= static_cast<long long>(size);
  std::free(block);
}

void* operator new(size_t size) {
  otherRequests++;
  void* block = std::malloc(size == 0 ? 1 : size);
  if (block == nullptr) std::abort();
  return block;
}
void operator delete(void* block) noexcept { std::free(block); }
void operator delete(void* block, size_t) noexcept { std::free(block); }

// ------------------------------------------------------------------ reading the file

namespace {

class File {
 public:
  bool open(const char* path) {
    std::FILE* f = std::fopen(path, "rb");
    if (f == nullptr) return false;
    std::fseek(f, 0, SEEK_END);
    const long size = std::ftell(f);
    std::fseek(f, 0, SEEK_SET);
    data_.resize(static_cast<size_t>(size));
    const bool ok = std::fread(data_.data(), 1, data_.size(), f) == data_.size();
    std::fclose(f);
    return ok;
  }

  const uint8_t* take(size_t size) {
    if (size > data_.size() - at_) {
      std::puts("The file of cases ends too early.");
      std::exit(2);
    }
    at_ += size;
    return data_.data() + at_ - size;
  }
  bool atEnd() const { return at_ == data_.size(); }

  uint8_t u8() { return *take(1); }
  uint32_t u32() {
    uint32_t n;
    std::memcpy(&n, take(4), 4);
    return n;
  }
  double f64() {
    double x;
    std::memcpy(&x, take(8), 8);
    return x;
  }
  std::u16string text() {
    const uint32_t length = u32();
    std::u16string s(length, u'\0');
    if (length > 0) std::memcpy(&s[0], take(size_t{length} * 2), size_t{length} * 2);
    return s;
  }
  Value string() {
    const std::u16string s = text();
    return Value::string(Text(s.data(), static_cast<uint32_t>(s.size())));
  }
  /** Compiled code; `take` keeps it. */
  const uint8_t* code(size_t* size) {
    *size = u32();
    return take(*size);
  }
  Value value() {
    switch (u8()) {
      case 0:
        return Value::null();
      case 1:
        return Value::boolean(false);
      case 2:
        return Value::boolean(true);
      case 3:
        return Value::number(f64());
      case 4:
        return string();
      case 5: {
        const uint32_t n = u32();
        artz::ListBuilder list(n);
        for (uint32_t i = 0; i < n; i++) list.add(value());
        return list.finish();
      }
      case 6: {
        artz::ObjectBuilder object;
        for (uint32_t n = u32(); n > 0; n--) {
          Value key = string();
          Value item = value();
          object.set(std::move(key), std::move(item));
        }
        return object.finish();
      }
      default:
        std::puts("The file of cases has a value of an unknown type.");
        std::exit(2);
    }
  }

 private:
  std::vector<uint8_t> data_;
  size_t at_ = 0;
};

std::string utf8(Text text) {
  std::string out(artz::writeUtf8(text, nullptr, 0), ' ');
  artz::writeUtf8(text, &out[0], out.size());
  return out;
}

std::string show(const Value& value) {
  if (value.isNone()) return "nothing";
  if (value.isNumber()) {
    char bits[64];
    uint64_t b;
    const double x = value.asNumber();
    std::memcpy(&b, &x, sizeof b);
    std::snprintf(bits, sizeof bits, "%.17g [%016llx]", x, static_cast<unsigned long long>(b));
    return bits;
  }
  artz::TextBuilder out;
  artz::appendJson(out, value);
  std::string s = utf8(out.text());
  if (s.size() > 300) s = s.substr(0, 300) + "…";
  return s;
}

/** The same bits; all NaNs are the same. */
bool sameNumber(double a, double b) {
  return std::memcmp(&a, &b, sizeof a) == 0 || (std::isnan(a) && std::isnan(b));
}

/** The same in every detail, also in the order of keys. */
bool identical(const Value& a, const Value& b) {
  if (a.type() != b.type()) return false;
  if (a.isNumber()) return sameNumber(a.asNumber(), b.asNumber());
  if (!a.isComposite()) return a.sameAs(b) || a.isNone();
  if (a.size() != b.size()) return false;
  for (uint32_t i = 0; i < a.size(); i++) {
    if (a.isList()) {
      if (!identical(a.item(i), b.item(i))) return false;
    } else if (!a.entry(i).key.sameAs(b.entry(i).key) ||
               !identical(a.entry(i).value, b.entry(i).value)) {
      return false;
    }
  }
  return true;
}

// ------------------------------------------------------------------ the host

struct Environment {
  std::string label;
  Value roots;
  /** The values of the known names, as a program around the engine would have them at hand. */
  const Value* known[static_cast<size_t>(artz::ExprRoot::kOther)] = {};
  const artz::LocaleData* locale;
  Value strings;
  artz::PluralRule stringsRule;
  Value seed;
  Value owner;
  Value site;
  double offsets[2];

  void setRoots(Value value) {
    static constexpr Text kNames[] = {"data",   "param", "item",  "index",  "self",
                                      "parent", "nodes", "state", "theme",  "locale",
                                      "screen", "device", "time", "event"};
    roots = std::move(value);
    for (size_t i = 0; i < sizeof known / sizeof *known; i++) {
      known[i] = roots.find(Value::string(kNames[i]));
    }
  }
};

class Host : public artz::ExprHost {
 public:
  virtual ~Host() = default;

  const Environment* env = nullptr;
  uint32_t evaluationCount = 0;
  bool keepDependencies = true;
  std::vector<std::string> dependencies;
  long long reads = 0;

  const Value* root(artz::ExprRoot root, Text) override {
    // No environment has names that the language does not know.
    return root == artz::ExprRoot::kOther ? nullptr : env->known[static_cast<size_t>(root)];
  }
  void onDependency(const artz::ExprDependency& dependency) override {
    reads++;
    if (keepDependencies) {
      dependencies.emplace_back(dependency.path.bytes(), dependency.path.length());
    }
  }
  Value translate(const Value& key, const Value& args) override {
    const Value* message = env->strings.find(key);
    if (message != nullptr) return artz::formatMessage(message->asText(), env->stringsRule, args);
    artz::TextBuilder out;
    out.append(u'⟦');
    out.append(key.asText());
    out.append(u'⟧');
    return out.finish();
  }
  const artz::LocaleData& locale() override { return *env->locale; }
  double random(uint32_t callIndex) override {
    return artz::randomDraw(env->seed.asText(), env->owner.asText(), env->site.asText(), callIndex,
                          evaluationCount);
  }
  double utcOffsetMinutes(double epochMs) override {
    return env->offsets[std::fmod(std::floor(epochMs / 15778800000.0), 2) == 0 ? 0 : 1];
  }
};

// ------------------------------------------------------------------ comparing

struct Outcome {
  bool ok = false;
  Value value;
  std::string code;
  uint32_t start = 0;
  uint32_t end = 0;
};

Outcome readOutcome(File& file) {
  Outcome o;
  o.ok = file.u8() != 0;
  if (o.ok) {
    o.value = file.value();
  } else {
    o.code = utf8(file.string().asText());
    o.start = file.u32();
    o.end = file.u32();
  }
  return o;
}

bool identical(const Outcome& a, const Outcome& b) {
  if (a.ok != b.ok) return false;
  return a.ok ? identical(a.value, b.value)
              : a.code == b.code && a.start == b.start && a.end == b.end;
}

std::string show(const Outcome& o) {
  if (o.ok) return show(o.value);
  return o.code + " at " + std::to_string(o.start) + "–" + std::to_string(o.end);
}

int problems = 0;

/** Counts a difference and prints the first ones. */
void report(const std::string& what, const std::string& expected, const std::string& got) {
  if (++problems > 25) return;
  std::printf("  DIFFERENT %s\n    TypeScript: %s\n    native:     %s\n", what.c_str(),
              expected.c_str(), got.c_str());
}

Outcome run(artz::ExprEvaluator& evaluator, const artz::ExprModule& module, uint32_t program,
            Host& host) {
  Outcome o;
  artz::ExprError error;
  host.dependencies.clear();
  o.ok = evaluator.evaluate(module, program, host, &o.value, &error);
  if (!o.ok) {
    o.code = artz::exprErrorName(error.code);
    o.start = error.start;
    o.end = error.end;
  }
  return o;
}

std::string join(const std::vector<std::string>& items) {
  std::string out;
  for (const std::string& s : items) out += (out.empty() ? "" : ", ") + s;
  return out;
}

void title(const char* text) { std::printf("\n%s\n", text); }

/** Results that need memory of their own by their nature: new texts, lists and objects. */
bool makesValues(const std::string& feature) {
  static const std::set<std::string> kMakers = {
      "+",        "[list]",   "{object}", "lerp()",  "str()",   "fixed()", "formatNumber()",
      "pad()",    "format()", "upper()",  "lower()", "substr()", "join()", "t()",
      "range()",  "slice()",  "formatTime()", "formatDuration()"};
  return kMakers.count(feature) > 0;
}

// ------------------------------------------------------------------ the parts of the proof

struct Feature {
  std::string name;
  int cases = 0;
  int different = 0;
};

struct Mutant {
  const uint8_t* code;
  size_t size;
  uint32_t env;
};

void checkFunctions(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const std::string name = utf8(file.string().asText());
    const uint32_t minArgs = file.u32();
    const uint32_t maxArgs = file.u32();
    // A program that calls function `i` without arguments: the loader answers with "damaged"
    // unless the number is known and takes none. Counts are checked through calls of every size.
    for (uint32_t args = 0; args < 8; args++) {
      std::vector<uint8_t> code = {'H', 'C', 'E', 'X', 1, 0, 0, 1, 0, 1};
      code.push_back(static_cast<uint8_t>(args + 1));
      for (uint32_t k = 0; k < args; k++) code.push_back(1);
      code.push_back(35);
      code.push_back(static_cast<uint8_t>(i));
      code.push_back(static_cast<uint8_t>(args));
      for (uint32_t k = 0; k < 2 * (args + 1); k++) code.push_back(0);
      artz::ExprModule module;
      const bool accepted = module.load(code.data(), code.size()) == artz::ExprLoad::kOk;
      const bool expected = args >= minArgs && args <= maxArgs;
      if (accepted != expected) {
        report(name + " with " + std::to_string(args) + " arguments", expected ? "yes" : "no",
               accepted ? "yes" : "no");
      }
    }
  }
}

std::vector<Environment> readEnvironments(File& file) {
  std::vector<Environment> environments(file.u32());
  for (Environment& env : environments) {
    env.label = utf8(file.string().asText());
    env.setRoots(file.value());
    env.locale = &artz::resolveLocale(file.string().asText());
    env.strings = file.value();
    env.stringsRule = artz::resolvePluralRule(file.string().asText());
    env.seed = file.string();
    env.owner = file.string();
    env.site = file.string();
    env.offsets[0] = file.f64();
    env.offsets[1] = file.f64();
  }
  return environments;
}

/** Evaluates damaged copies of the code. They may fail or give anything, but not crash. */
void runMutants(const std::vector<Mutant>& originals, const std::vector<Environment>& environments,
                int count) {
  artz::ExprEvaluator evaluator;
  Host host;
  host.keepDependencies = false;
  uint32_t state = 12345;
  const auto random = [&state](uint32_t below) {
    state = state * 1664525u + 1013904223u;
    return static_cast<uint32_t>((static_cast<uint64_t>(state) * below) >> 32);
  };
  int loaded = 0;
  int evaluated = 0;
  const long long bytesBefore = engineBytes;
  {
    artz::ExprModule module;
    for (int i = 0; i < count; i++) {
      const Mutant& original = originals[random(static_cast<uint32_t>(originals.size()))];
      std::vector<uint8_t> code(original.code, original.code + original.size);
      for (uint32_t changes = 1 + random(4); changes > 0; changes--) {
        const uint32_t size = static_cast<uint32_t>(code.size());
        if (size == 0) break;
        // Mostly behind the start, whose first bytes are checked at once.
        const uint32_t at = random(size);
        switch (random(6)) {
          case 0:
            code[at] = static_cast<uint8_t>(random(256));
            break;
          case 1:
            code[at] ^= static_cast<uint8_t>(1u << random(8));
            break;
          case 2:
            code[at] = static_cast<uint8_t>(code[at] + (random(2) == 0 ? 1 : 255));
            break;
          case 3:
            code.erase(code.begin() + at);
            break;
          case 4:
            code.insert(code.begin() + at, static_cast<uint8_t>(random(40)));
            break;
          default:
            if (random(8) == 0) code.resize(at);
            else code[at] = code[random(size)];
        }
      }
      if (module.load(code.data(), code.size()) != artz::ExprLoad::kOk) continue;
      loaded++;
      host.env = &environments[original.env];
      for (uint32_t p = 0; p < module.programCount(); p++) {
        Value value;
        artz::ExprError error;
        if (evaluator.evaluate(module, p, host, &value, &error)) evaluated++;
      }
    }
  }
  std::printf("  %d damaged modules: %d refused, %d ran (%d with a result), no crash\n", count,
              count - loaded, loaded, evaluated);
  // Everything but what the evaluator keeps was given back.
  if (engineBytes - bytesBefore > 200000) {
    report("memory after the damaged modules", "given back",
           std::to_string(engineBytes - bytesBefore));
  }
}

void runCases(File& file, const std::vector<Environment>& environments, int mutations) {
  std::vector<std::string> groups(file.u32());
  for (std::string& g : groups) g = utf8(file.string().asText());
  std::vector<Feature> features(file.u32());
  for (Feature& f : features) f.name = utf8(file.string().asText());

  // All expressions once more, in one module and with their constant parts calculated ahead.
  size_t sharedSize;
  const uint8_t* sharedCode = file.code(&sharedSize);
  artz::ExprModule shared;
  if (shared.load(sharedCode, sharedSize) != artz::ExprLoad::kOk) {
    report("the module with all expressions", "valid", "refused");
    std::exit(1);
  }

  const uint32_t count = file.u32();
  std::vector<int> inGroup(groups.size());
  std::vector<Mutant> mutants;
  artz::ExprEvaluator evaluator;
  Host host;
  int equal = 0;
  int errors = 0;
  int mathDiffers = 0;
  int quiet = 0;
  size_t codeBytes = 0;
  for (uint32_t i = 0; i < count; i++) {
    const Value source = file.string();
    inGroup[file.u8()]++;
    const uint32_t env = file.u32();
    host.env = &environments[env];
    host.evaluationCount = file.u32();
    std::vector<uint32_t> used(file.u32());
    for (uint32_t& f : used) f = file.u32();
    size_t size;
    const uint8_t* code = file.code(&size);
    codeBytes += size;
    if (i % 7 == 0) mutants.push_back({code, size, env});
    const Outcome original = readOutcome(file);
    const bool differs = file.u8() != 0;
    // With the portable sine, cosine and power, if that makes a difference.
    const Outcome expected = differs ? readOutcome(file) : original;
    std::vector<std::string> dependencies(file.u32());
    for (std::string& d : dependencies) d = utf8(file.string().asText());

    const std::string what = utf8(source.asText()) + "  [" + host.env->label + "]";
    bool good = true;
    artz::ExprModule alone;
    if (alone.load(code, size) != artz::ExprLoad::kOk) {
      report(what, "valid code", "refused");
      good = false;
    } else {
      const Outcome got = run(evaluator, alone, 0, host);
      if (!identical(got, expected)) {
        report(what, show(expected), show(got));
        good = false;
      } else if (host.dependencies != dependencies) {
        report(what + " reads", join(dependencies), join(host.dependencies));
        good = false;
      }
    }
    const Outcome got = run(evaluator, shared, i, host);
    if (!identical(got, expected) || host.dependencies != dependencies) {
      report(what + " with constants", show(expected) + " reads " + join(dependencies),
             show(got) + " reads " + join(host.dependencies));
      good = false;
    }

    // Once more, warm: without new texts, lists and objects it must not ask for memory.
    bool makes = false;
    for (const uint32_t f : used) makes = makes || makesValues(features[f].name);
    if (good && !makes) {
      Value value;
      artz::ExprError error;
      host.keepDependencies = false;
      const long long before = engineRequests + otherRequests;
      evaluator.evaluate(alone, 0, host, &value, &error);
      const long long requests = engineRequests + otherRequests - before;
      host.keepDependencies = true;
      quiet++;
      if (requests != 0) report(what + " needs memory", "0", std::to_string(requests));
    }

    if (good) equal++;
    if (!expected.ok) errors++;
    if (differs) mathDiffers++;
    for (const uint32_t f : used) {
      features[f].cases++;
      if (!good) features[f].different++;
    }
  }

  title("Expressions");
  for (size_t g = 0; g < groups.size(); g++) {
    std::printf("  %6d %s\n", inGroup[g], groups[g].c_str());
  }
  std::printf("  %6u cases: %d equal, %d different (%d end with an error)\n", count, equal,
              static_cast<int>(count) - equal, errors);
  std::printf("  %6d of them differ with V8's own sine, cosine or power\n", mathDiffers);
  std::printf("  %6d evaluations without new texts or lists asked for no memory\n", quiet);
  std::printf("  code: %.1f bytes per expression alone, %.1f in one module\n",
              static_cast<double>(codeBytes) / count, static_cast<double>(sharedSize) / count);
  std::printf("  cases (different) with each function and operator:\n");
  int column = 0;
  for (const Feature& f : features) {
    std::printf("  %-17s%6d (%d)%s", f.name.c_str(), f.cases, f.different,
                ++column % 4 == 0 ? "\n" : "");
  }
  std::printf("\n");

  title("Damaged code");
  runMutants(mutants, environments, mutations);
}

std::string checkNumbers(File& file) {
  uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const double x = file.f64();
    const Value expected = file.string();
    const Value got = artz::toText(Value::number(x));
    if (!identical(got, expected)) {
      report("str(" + show(Value::number(x)) + ")", show(expected), show(got));
    }
  }
  std::string summary = std::to_string(count) + " numbers as text";
  count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const double x = file.f64();
    const int places = static_cast<int>(file.f64());
    const double expected = file.f64();
    const double got = artz::roundNumber(x, places);
    if (!sameNumber(got, expected)) {
      report("round(" + show(Value::number(x)) + ", " + std::to_string(places) + ")",
             show(Value::number(expected)), show(Value::number(got)));
    }
    const double y = file.f64();
    const Value fixedText = file.string();
    const int digits = std::abs(places);
    artz::FixedNumber parts;
    artz::splitFixed(y, digits, &parts);
    const std::string text = (parts.negative ? "-" : "") +
                             std::string(parts.whole, parts.wholeLength) + "." +
                             std::string(parts.fraction, static_cast<size_t>(digits));
    if (text != utf8(fixedText.asText())) {
      report("fixed(" + show(Value::number(y)) + ", " + std::to_string(digits) + ")",
             utf8(fixedText.asText()), text);
    }
  }
  return summary + ", " + std::to_string(count) + " rounded";
}

/** Distance in units of the last digit. */
double unitsApart(double a, double b) {
  if (sameNumber(a, b)) return 0;
  if (std::isnan(a) || std::isnan(b) || (a < 0) != (b < 0)) return INFINITY;
  int64_t x;
  int64_t y;
  std::memcpy(&x, &a, sizeof x);
  std::memcpy(&y, &b, sizeof y);
  return std::fabs(static_cast<double>(x - y));
}

void checkMath(File& file) {
  // Over the bits of all results: two platforms that print the same one calculate the same.
  uint64_t checksum = 14695981039346656037ull;
  for (uint32_t n = file.u32(); n > 0; n--) {
    const std::string name = utf8(file.string().asText());
    const bool tangent = name.compare(0, 3, "tan") == 0;
    const uint32_t count = file.u32();
    uint32_t different = 0;
    double most = 0;
    for (uint32_t i = 0; i < count; i++) {
      const double x = file.f64();
      const double y = file.f64();
      const double expected = file.f64();
      const double got = name.compare(0, 3, "sin") == 0   ? artz::math::sin(x)
                         : name.compare(0, 3, "cos") == 0 ? artz::math::cos(x)
                         : tangent                        ? artz::math::sin(x) / artz::math::cos(x)
                         : name == "atan"                 ? artz::math::atan(x)
                         : name == "atan2"                ? artz::math::atan2(x, y)
                         : name == "exp"                  ? artz::math::exp(x)
                         : name == "log"                  ? artz::math::log(x)
                         : name == "pow"                  ? artz::math::pow(x, y)
                                                          : artz::math::cbrt(x);
      uint64_t bits = 0;
      if (!std::isnan(got)) std::memcpy(&bits, &got, sizeof bits);
      checksum = (checksum ^ bits) * 1099511628211ull;
      const double apart = unitsApart(got, expected);
      if (apart == 0) continue;
      different++;
      if (apart > most) most = apart;
      // The tangent divides a sine by a cosine, so it can be off by one unit of each.
      if (apart > (tangent ? 3 : 1)) {
        report(name + "(" + show(Value::number(x)) + ", " + show(Value::number(y)) + ")",
               show(Value::number(expected)), show(Value::number(got)));
      }
    }
    std::printf("  %-20s %7u values, %5u differ (%.3f %%), at most by %.0f in the last digit\n",
                name.c_str(), count, different, 100.0 * different / count, most);
  }
  std::printf("  checksum of the native results above: %016llx\n",
              static_cast<unsigned long long>(checksum));
}

std::string checkCase(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value text = file.string();
    const Value upper = file.string();
    const Value lower = file.string();
    const Value gotUpper = artz::upperCase(text);
    const Value gotLower = artz::lowerCase(text);
    if (!identical(gotUpper, upper)) report("upper " + show(text), show(upper), show(gotUpper));
    if (!identical(gotLower, lower)) report("lower " + show(text), show(lower), show(gotLower));
  }
  return std::to_string(count) + " texts in upper and lower case";
}

std::string checkRandom(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value text = file.string();
    const uint32_t hash = file.u32();
    if (artz::fnv1a32(text.asText()) != hash) {
      report("fnv1a32 " + show(text), std::to_string(hash),
             std::to_string(artz::fnv1a32(text.asText())));
    }
    const uint32_t seed = file.u32();
    const double first = file.f64();
    if (artz::mulberry32(seed) != first) {
      report("mulberry32 " + std::to_string(seed), std::to_string(first),
             std::to_string(artz::mulberry32(seed)));
    }
    const Value owner = file.string();
    const Value site = file.string();
    const uint32_t index = file.u32();
    const uint32_t evaluations = file.u32();
    const double draw = file.f64();
    const double got =
        artz::randomDraw(text.asText(), owner.asText(), site.asText(), index, evaluations);
    if (got != draw) report("randomDraw " + show(text), std::to_string(draw), std::to_string(got));
  }
  return std::to_string(count) + " hashes and random draws";
}

std::string checkLocales(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value tag = file.string();
    const std::string expected = utf8(file.string().asText());
    const std::string got = utf8(artz::resolveLocale(tag.asText()).tag);
    if (got != expected) report("locale " + show(tag), expected, got);
  }
  const uint32_t languages = file.u32();
  uint32_t numbers = 0;
  for (uint32_t i = 0; i < languages; i++) {
    const Value tag = file.string();
    const artz::PluralRule rule = artz::resolvePluralRule(tag.asText());
    numbers = file.u32();
    for (uint32_t k = 0; k < numbers; k++) {
      const double x = file.f64();
      const auto expected = static_cast<artz::PluralCategory>(file.u8());
      const artz::PluralCategory got = artz::pluralCategory(rule, x);
      if (got != expected) {
        report("plural " + show(tag) + " " + show(Value::number(x)),
               utf8(artz::pluralCategoryName(expected)), utf8(artz::pluralCategoryName(got)));
      }
    }
  }
  return std::to_string(count) + " locales, " + std::to_string(languages) + " languages with " +
         std::to_string(numbers) + " plural forms each";
}

std::string checkMessages(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value message = file.string();
    const Value locale = file.string();
    const Value args = file.value();
    const Value expected = file.string();
    const Value got =
        artz::formatMessage(message.asText(), artz::resolvePluralRule(locale.asText()), args);
    if (!identical(got, expected)) {
      report("message " + show(message) + " " + show(locale) + " " + show(args), show(expected),
             show(got));
    }
  }
  return std::to_string(count) + " messages";
}

std::string checkCoerce(File& file) {
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value value = file.value();
    artz::PropTarget target;
    target.type = static_cast<artz::PropType>(file.u8());
    target.nullable = file.u8() != 0;
    target.docKind = static_cast<artz::DocKind>(file.u8());
    target.values = file.value();
    const bool ok = file.u8() != 0;
    const Value expected = ok ? file.value() : Value();
    Value got;
    const bool gotOk = artz::coerce(value, target, &got);
    if (gotOk != ok || !identical(got, expected)) {
      report("coerce " + show(value) + " to type " + std::to_string(static_cast<int>(target.type)),
             show(expected), show(got));
    }
  }
  return std::to_string(count) + " assignments to properties";
}

void measureSpeed(File& file) {
  Environment env;
  env.setRoots(file.value());
  env.strings = file.value();
  env.locale = &artz::resolveLocale("en-US");
  env.stringsRule = artz::resolvePluralRule("en-US");
  env.seed = env.owner = env.site = Value::string("x");
  env.offsets[0] = env.offsets[1] = 60;
  artz::ExprEvaluator evaluator;
  Host host;
  host.env = &env;
  host.keepDependencies = false;
  std::printf("  TypeScript   native   requests for memory\n");
  double sums[2] = {0, 0};
  const uint32_t count = file.u32();
  for (uint32_t i = 0; i < count; i++) {
    const Value source = file.string();
    const double typescript = file.f64();
    size_t size;
    const uint8_t* code = file.code(&size);
    artz::ExprModule module;
    if (module.load(code, size) != artz::ExprLoad::kOk) report(show(source), "valid", "refused");
    Value value;
    artz::ExprError error;
    constexpr int kRounds = 20000;
    double best = 1e9;
    long long requests = 0;
    for (int r = 0; r < 30; r++) {
      const long long before = engineRequests + otherRequests;
      const auto start = std::chrono::steady_clock::now();
      for (int k = 0; k < kRounds; k++) evaluator.evaluate(module, 0, host, &value, &error);
      const std::chrono::duration<double, std::nano> time =
          std::chrono::steady_clock::now() - start;
      requests = engineRequests + otherRequests - before;
      if (time.count() / kRounds < best) best = time.count() / kRounds;
    }
    sums[0] += typescript;
    sums[1] += best;
    std::printf("  %7.0f ns %6.0f ns %4.0f   %s\n", typescript, best,
                static_cast<double>(requests) / kRounds, utf8(source.asText()).c_str());
  }
  std::printf("  %7.0f ns %6.0f ns        average\n", sums[0] / count, sums[1] / count);
}

}  // namespace

int main(int argc, char** argv) {
  const char* path = nullptr;
  int mutations = 20000;
  for (int i = 1; i < argc; i++) {
    if (std::strcmp(argv[i], "--mutations") == 0 && i + 1 < argc) mutations = std::atoi(argv[++i]);
    else path = argv[i];
  }
  if (path == nullptr) {
    std::puts("Usage: artz_expr_proof <cases.bin> [--mutations <n>]");
    return 2;
  }
  artz::setAllocator({countedAllocate, countedRelease, nullptr});
  {
    File file;
    if (!file.open(path)) {
      std::printf("Cannot read %s. Make it with native/tools/expr-cases.mts.\n", path);
      return 2;
    }
    if (utf8(file.string().asText()) != "HmiCraft expression cases" || file.u32() != 1) {
      std::puts("This is not a file of cases for this program.");
      return 2;
    }
    checkFunctions(file);
    const std::vector<Environment> environments = readEnvironments(file);
    runCases(file, environments, mutations);

    title("Functions on their own");
    const std::string numbers = checkNumbers(file);
    checkMath(file);
    std::printf("  %s\n", numbers.c_str());
    for (const auto check : {checkCase, checkRandom, checkLocales, checkMessages, checkCoerce}) {
      std::printf("  %s\n", check(file).c_str());
    }

    title("Time for one evaluation");
    measureSpeed(file);
    if (!file.atEnd()) report("the file", "read to its end", "not");
  }
  if (engineBytes != 0) report("memory at the end", "0 bytes", std::to_string(engineBytes));

  if (problems == 0) std::puts("\nEverything is equal.");
  else std::printf("\n%d differences.\n", problems);
  return problems == 0 ? 0 : 1;
}
