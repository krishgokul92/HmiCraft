/**
 * Proof that the engine reads from a package exactly what the project says.
 *
 *   artz_package_proof dump <list>              each line of the file: package, tab, output (JSON)
 *   artz_package_proof damage <count> <package>...
 *
 * `dump` writes everything a package holds; native/tools/package-proof.mts compares it with the
 * project. `damage` changes random bytes, with and without correcting the hashes, and uses whatever
 * still opens: nothing may crash.
 */
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

#include "deep.h"
#include "artz/hash.h"
#include "artz/package.h"

using artz::Package;
using artz::PackedCursor;
using artz::PackedPart;
using artz::PackedTag;
using artz::SectionKind;
using artz::Text;
using artz::Value;

namespace {

/** Bytes that start at a multiple of 16, as the engine wants them. */
class Bytes {
 public:
  bool load(const char* path) {
    std::ifstream in(path, std::ios::binary | std::ios::ate);
    if (!in) return false;
    resize(static_cast<size_t>(in.tellg()));
    in.seekg(0);
    in.read(reinterpret_cast<char*>(data()), static_cast<std::streamsize>(size_));
    return static_cast<bool>(in);
  }
  void resize(size_t size) {
    storage_.assign(size / 16 + 1, Block{});
    size_ = size;
  }
  uint8_t* data() { return reinterpret_cast<uint8_t*>(storage_.data()); }
  size_t size() const { return size_; }

 private:
  struct alignas(16) Block {
    uint8_t bytes[16];
  };
  std::vector<Block> storage_;
  size_t size_ = 0;
};

/** Writes JSON in ASCII, so that half surrogate pairs survive. */
class Json {
 public:
  std::string out;

  void text(Text t) {
    out += '"';
    for (uint32_t i = 0; i < t.length(); i++) {
      const char16_t c = t[i];
      if (c == '"' || c == '\\') {
        out += '\\';
        out += static_cast<char>(c);
      } else if (c >= 0x20 && c < 0x7f) {
        out += static_cast<char>(c);
      } else {
        char code[8];
        std::snprintf(code, sizeof code, "\\u%04x", static_cast<unsigned>(c));
        out += code;
      }
    }
    out += '"';
  }
  void number(double x) {
    char buffer[40];
    std::snprintf(buffer, sizeof buffer, "%.17g", x);
    out += buffer;
  }
  void whole(uint64_t x) { out += std::to_string(x); }
  /** A comma before everything but the first. */
  void next(bool& first) {
    if (!first) out += ',';
    first = false;
  }
};

class Dump {
 public:
  Dump(const Package& package, Json& json) : p_(package), j_(json) {}

  void all() {
    j_.out += "{\"documents\":[";
    bool first = true;
    for (uint32_t i = 0; i < p_.documentCount(); i++) {
      j_.next(first);
      j_.out += "{\"kind\":";
      j_.whole(static_cast<uint64_t>(p_.document(i).kind));
      j_.out += ",\"value\":";
      PackedCursor at = p_.document(i).value;
      value(at);
      j_.out += '}';
    }
    j_.out += "],\"languages\":[";
    first = true;
    for (uint32_t l = 0; l < p_.languageCount(); l++) {
      j_.next(first);
      language(l);
    }
    j_.out += "],\"assets\":[";
    first = true;
    for (uint32_t i = 0; i < p_.assetCount(); i++) {
      j_.next(first);
      asset(p_.asset(i));
    }
    j_.out += "],\"data\":[";
    first = true;
    for (uint32_t i = 0; i < p_.sectionCount(SectionKind::kData); i++) {
      j_.next(first);
      data(i);
    }
    j_.out += "],\"sections\":[";
    first = true;
    for (int k = 0; k < artz::kSectionKinds; k++) {
      j_.next(first);
      j_.whole(p_.sectionCount(static_cast<SectionKind>(k)));
    }
    j_.out += "],\"programs\":";
    j_.whole(p_.expressions().programCount());
    j_.out += "}\n";
  }

 private:
  void expression(PackedCursor& at) {
    const artz::PackedExpression e = at.expression();
    if (!e.broken) {
      j_.whole(e.program);
      return;
    }
    j_.out += '[';
    j_.text(p_.text(e.code));
    j_.out += ',';
    j_.text(p_.text(e.message));
    j_.out += ',';
    j_.whole(e.start);
    j_.out += ',';
    j_.whole(e.end);
    j_.out += ']';
  }

  void fields(PackedCursor& at, bool first) {
    for (uint32_t n = at.number(); n > 0; n--) {
      j_.next(first);
      j_.text(p_.text(at.number()));
      j_.out += ':';
      value(at);
    }
  }

  /** Expressions appear as `{"$expression": n}` and `{"$bind": n, …}`. */
  void value(PackedCursor& at) {
    switch (at.tag()) {
      case PackedTag::kNull:
        j_.out += "null";
        break;
      case PackedTag::kFalse:
        j_.out += "false";
        break;
      case PackedTag::kTrue:
        j_.out += "true";
        break;
      case PackedTag::kWhole:
        j_.out += std::to_string(at.signedNumber());
        break;
      case PackedTag::kNumber:
        j_.number(at.real());
        break;
      case PackedTag::kText:
        j_.text(p_.text(at.number()));
        break;
      case PackedTag::kList: {
        j_.out += '[';
        bool first = true;
        for (uint32_t n = at.number(); n > 0; n--) {
          j_.next(first);
          value(at);
        }
        j_.out += ']';
        break;
      }
      case PackedTag::kObject:
        j_.out += '{';
        fields(at, true);
        j_.out += '}';
        break;
      case PackedTag::kExpression:
        j_.out += "{\"$expression\":";
        expression(at);
        j_.out += '}';
        break;
      case PackedTag::kBinding:
        j_.out += "{\"$bind\":";
        expression(at);
        fields(at, false);
        j_.out += '}';
        break;
      case PackedTag::kToken:
        j_.out += "{\"$token\":";
        j_.text(p_.text(at.number()));
        j_.out += '}';
        break;
      case PackedTag::kLocalized:
        j_.out += "{\"$t\":";
        j_.text(p_.text(at.number()));
        j_.out += ",\"args\":{";
        fields(at, true);
        j_.out += "}}";
        break;
    }
  }

  void language(uint32_t l) {
    j_.out += "{\"code\":";
    j_.text(p_.languageCode(l));
    j_.out += ",\"messages\":[";
    bool first = true;
    for (uint32_t i = 0; i < p_.messageCount(l); i++) {
      const Package::Message& m = p_.message(l, i);
      j_.next(first);
      j_.out += "{\"key\":";
      j_.text(p_.text(m.key));
      j_.out += ",\"found\":";
      j_.out += p_.findMessage(l, p_.text(m.key)) == &m ? "true" : "false";
      j_.out += ",\"problem\":";
      if (m.problem == 0) j_.out += "null";
      else j_.text(p_.text(m.problem - 1));
      j_.out += ",\"filled\":[";
      bool firstFilled = true;
      for (const Value& args : proof::sampleArguments(p_, m.parts)) {
        j_.next(firstFilled);
        j_.text(artz::formatPacked(p_, m.parts, p_.pluralRule(l), args).asText());
      }
      j_.out += "]}";
    }
    j_.out += "]}";
  }

  void asset(const artz::PackageAsset& a) {
    j_.out += "{\"id\":";
    j_.text(p_.text(a.id));
    j_.out += ",\"kind\":";
    j_.whole(static_cast<uint64_t>(a.kind));
    j_.out += ",\"sections\":[";
    PackedCursor sections = a.sections;
    bool first = true;
    for (uint32_t i = 0; i < a.sectionCount; i++) {
      j_.next(first);
      j_.whole(sections.number());
    }
    j_.out += "],\"settings\":";
    PackedCursor settings = a.settings;
    value(settings);
    j_.out += '}';
  }

  void data(uint32_t number) {
    artz::PackageData d;
    if (p_.data(number, &d) != artz::PackageError::kNone) {
      j_.out += "null";
      return;
    }
    j_.out += '[';
    bool firstColumn = true;
    for (uint32_t c = 0; c < d.columns; c++) {
      j_.next(firstColumn);
      j_.out += "{\"name\":";
      j_.text(p_.text(d.columnName(c)));
      j_.out += ",\"values\":[";
      bool first = true;
      for (uint32_t r = 0; r < d.rows; r++) {
        j_.next(first);
        uint64_t bits = 0;
        std::memcpy(&bits, &d.column(c)[r], sizeof bits);
        if (std::isnan(d.column(c)[r])) {
          j_.out += "\"gap " + std::to_string(bits - 0x7ff8000000000000ull) + "\"";
        } else {
          j_.number(d.column(c)[r]);
        }
      }
      j_.out += "]}";
    }
    j_.out += ']';
  }

  const Package& p_;
  Json& j_;
};

int dump(const char* listPath) {
  std::ifstream list(listPath);
  std::string line;
  int bad = 0;
  int files = 0;
  double bytes = 0;
  double openMs = 0;
  while (std::getline(list, line)) {
    const size_t tab = line.find('\t');
    if (tab == std::string::npos) continue;
    const std::string in = line.substr(0, tab);
    Bytes file;
    if (!file.load(in.c_str())) {
      std::printf("cannot read %s\n", in.c_str());
      return 2;
    }
    files++;
    bytes += static_cast<double>(file.size());
    const auto start = std::chrono::steady_clock::now();
    auto package = std::make_unique<Package>();
    const artz::PackageError e = package->open(file.data(), file.size());
    openMs += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start)
                  .count();
    if (e != artz::PackageError::kNone) {
      std::printf("%s: %s\n", in.c_str(), artz::packageErrorText(e));
      bad++;
      continue;
    }
    const std::string problem = proof::useEverything(*package);
    if (!problem.empty()) {
      std::printf("%s: %s\n", in.c_str(), problem.c_str());
      bad++;
    }
    Json json;
    Dump(*package, json).all();
    std::ofstream(line.substr(tab + 1), std::ios::binary) << json.out;
  }
  std::printf("%d packages, %.1f MB, opened in %.1f ms together; %d with a problem\n", files,
              bytes / 1e6, openMs, bad);
  return bad == 0 ? 0 : 1;
}

/** A small generator, the same on every run. */
struct Random {
  uint64_t state;
  uint32_t next(uint32_t below) {
    state = state * 6364136223846793005ull + 1442695040888963407ull;
    return static_cast<uint32_t>((state >> 33) % below);
  }
};

void write64(uint8_t* at, uint64_t v) { std::memcpy(at, &v, 8); }
uint64_t read64(const uint8_t* at) {
  uint64_t v;
  std::memcpy(&v, at, 8);
  return v;
}

/** Makes the hashes fit the damaged bytes, as somebody would who means harm. */
void correctHashes(uint8_t* bytes, size_t size) {
  if (size < 64) return;
  uint32_t count = 0;
  std::memcpy(&count, bytes + 24, 4);
  if (count > (size - 64) / 32) return;
  for (uint32_t i = 0; i < count; i++) {
    uint8_t* entry = bytes + 64 + static_cast<size_t>(i) * 32;
    const uint64_t offset = read64(entry + 8);
    const uint64_t length = read64(entry + 16);
    if (offset <= size && length <= size - offset) {
      write64(entry + 24, artz::hash64(bytes + offset, static_cast<size_t>(length)));
    }
  }
  write64(bytes + 32, artz::hash64(bytes + 64, static_cast<size_t>(count) * 32));
  write64(bytes + 56, artz::hash64(bytes, 56));
}

int damage(int count, int files, char** paths) {
  Random random{20261214};
  int refused = 0;
  int opened = 0;
  int accepted = 0;
  std::vector<Bytes> originals(static_cast<size_t>(files));
  for (int i = 0; i < files; i++) {
    if (!originals[static_cast<size_t>(i)].load(paths[i])) return 2;
  }
  Bytes copy;
  for (int n = 0; n < count; n++) {
    Bytes& original = originals[random.next(static_cast<uint32_t>(files))];
    size_t size = original.size();
    const bool corrected = n % 2 == 1;
    // Some files are cut off.
    if (random.next(10) == 0) size = random.next(static_cast<uint32_t>(size) + 1);
    copy.resize(size);
    std::memcpy(copy.data(), original.data(), size);
    // Most changes hit the tables at the start, where they do the most; the others the large
    // sections behind them (the sixth entry of the list is the first of those).
    uint64_t dense = original.size();
    if (original.size() > 64 + 6 * 32) dense = read64(original.data() + 64 + 5 * 32 + 8);
    const uint32_t changes = 1 + random.next(6);
    bool changed = size != original.size();
    for (uint32_t c = 0; c < changes && size > 0; c++) {
      const uint32_t reach =
          static_cast<uint32_t>(random.next(5) == 0 || dense > size || dense == 0 ? size : dense);
      const uint32_t at = random.next(reach);
      const uint8_t before = copy.data()[at];
      switch (random.next(4)) {
        case 0:
          copy.data()[at] = static_cast<uint8_t>(random.next(256));
          break;
        case 1:
          copy.data()[at] ^= static_cast<uint8_t>(1u << random.next(8));
          break;
        case 2:
          copy.data()[at] = 0xff;
          break;
        default:
          copy.data()[at] = copy.data()[random.next(reach)];
      }
      changed = changed || copy.data()[at] != before;
    }
    if (corrected) correctHashes(copy.data(), size);
    auto package = std::make_unique<Package>();
    if (package->open(copy.data(), size) != artz::PackageError::kNone) {
      refused++;
      continue;
    }
    opened++;
    Json json;
    Dump(*package, json).all();
    const std::string problem = proof::useEverything(*package);
    if (!problem.empty()) refused++;
    else if (changed && !corrected) {
      std::printf("change %d was not noticed\n", n);
      accepted++;
    }
  }
  std::printf("%d damaged packages: %d opened, %d refused when opened or used, no crash\n", count,
              opened, refused);
  return accepted == 0 ? 0 : 1;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc >= 3 && std::strcmp(argv[1], "dump") == 0) return dump(argv[2]);
  if (argc >= 4 && std::strcmp(argv[1], "damage") == 0) {
    return damage(std::atoi(argv[2]), argc - 3, argv + 3);
  }
  std::printf("usage: artz_package_proof dump <list> | damage <count> <package>...\n");
  return 2;
}
