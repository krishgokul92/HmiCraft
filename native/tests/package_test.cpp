#include "artz/package.h"

#include <doctest.h>

#include <cstring>
#include <functional>
#include <string>
#include <vector>

#include "artz/hash.h"

using namespace artz;

namespace {

using Data = std::vector<uint8_t>;

/** Writes the pieces of a section. */
struct Maker {
  Data out;

  Maker& byte(int v) {
    out.push_back(static_cast<uint8_t>(v));
    return *this;
  }
  Maker& number(uint32_t v) {
    for (; v >= 0x80; v >>= 7) byte(static_cast<int>(v & 0x7f) | 0x80);
    return byte(static_cast<int>(v));
  }
  template <class T>
  Maker& raw(T v) {
    const size_t at = out.size();
    out.resize(at + sizeof v);
    std::memcpy(out.data() + at, &v, sizeof v);
    return *this;
  }
  Maker& bytes(const Data& d) {
    out.insert(out.end(), d.begin(), d.end());
    return *this;
  }
};

struct Part {
  std::string kind;
  Data data;
};

Data texts(const std::vector<std::string>& list) {
  Maker head;
  Maker body;
  head.raw(static_cast<uint32_t>(list.size()));
  for (const std::string& t : list) {
    head.raw(static_cast<uint32_t>(body.out.size())).raw(static_cast<uint32_t>(t.size() * 2));
    for (const char c : t) body.byte(c);
  }
  return head.bytes(body.out).out;
}

/** A module without expressions. */
Data noCode() {
  return Maker().byte('H').byte('C').byte('E').byte('X').number(1).number(0).number(0).number(0).out;
}

Data build(const std::vector<Part>& parts) {
  Maker table;
  size_t at = (64 + parts.size() * 32 + 15) / 16 * 16;
  std::vector<size_t> places;
  std::vector<std::pair<std::string, uint32_t>> counts;
  for (const Part& p : parts) {
    uint32_t number = 0;
    for (auto& [kind, count] : counts) {
      if (kind == p.kind) number = count++;
    }
    if (number == 0) counts.emplace_back(p.kind, 1);
    for (const char c : p.kind) table.byte(c);
    table.raw(number)
        .raw(static_cast<uint64_t>(at))
        .raw(static_cast<uint64_t>(p.data.size()))
        .raw(hash64(p.data.data(), p.data.size()));
    places.push_back(at);
    at = (at + p.data.size() + 15) / 16 * 16;
  }
  const size_t size = places.back() + parts.back().data.size();
  Maker head;
  for (const int b : {0x48, 0x43, 0x50, 0x4b, 0x0d, 0x0a, 0x1a, 0x0a}) head.byte(b);
  head.raw(1u).raw(0u).raw(static_cast<uint64_t>(size));
  head.raw(static_cast<uint32_t>(parts.size())).raw(0u);
  head.raw(hash64(table.out.data(), table.out.size())).raw(uint64_t{0}).raw(uint64_t{0});
  head.raw(hash64(head.out.data(), 56));
  head.bytes(table.out);
  for (size_t i = 0; i < parts.size(); i++) {
    head.out.resize(places[i]);
    head.bytes(parts[i].data);
  }
  return head.out;
}

/** A package in memory that starts at a multiple of 16. */
struct Opened {
  Opened(const Data& file, size_t shift = 0) : store(file.size() + 32) {
    const size_t misplaced = reinterpret_cast<uintptr_t>(store.data()) % 16;
    uint8_t* at = store.data() + (16 - misplaced) % 16 + shift;
    std::memcpy(at, file.data(), file.size());
    error = package.open(at, file.size());
  }
  Data store;
  Package package;
  PackageError error = PackageError::kNone;
};

const std::vector<std::string> kTexts = {"id", "prj", "name", "de-DE", "km",
                                         "{n}", "n",  " km",  "font",  "x"};

Data project() {
  // {"id": "prj", "name": [1, -2, 0.5, true, null]}
  Maker value;
  value.byte(7).number(2).number(0).byte(5).number(1).number(2).byte(6).number(5);
  value.byte(3).number(2).byte(3).number(3).byte(4).raw(0.5).byte(2).byte(0);
  return Maker().number(1).byte(0).number(static_cast<uint32_t>(value.out.size())).bytes(value.out).out;
}

Data messages() {
  // de-DE: "km" → "{n}" + " km"
  return Maker().number(1).number(3).number(1).number(4).number(0).number(2)
      .byte(1).number(6).number(5).byte(0).number(7).out;
}

Data assets() {
  // The font "font" with section 0 and the settings {}.
  return Maker().number(1).number(8).byte(1).number(1).number(0).byte(7).number(0).out;
}

std::vector<Part> valid() {
  return {{"TEXT", texts(kTexts)}, {"CODE", noCode()}, {"DOCS", project()},
          {"MSGS", messages()},    {"ASET", assets()}, {"FONT", {1, 2, 3}}};
}

/** The error after `change` was made to one of the sections. */
PackageError after(const char* kind, const std::function<void(Data&)>& change) {
  auto parts = valid();
  for (Part& p : parts) {
    if (p.kind == kind) change(p.data);
  }
  return Opened(build(parts)).error;
}

std::string string(Text t) {
  std::string out(writeUtf8(t, nullptr, 0), ' ');
  writeUtf8(t, out.data(), out.size());
  return out;
}

}  // namespace

TEST_CASE("a package gives back its documents") {
  const Opened o(build(valid()));
  REQUIRE(o.error == PackageError::kNone);
  const Package& p = o.package;
  REQUIRE(p.documentCount() == 1);
  CHECK(p.document(0).kind == DocumentKind::kProject);
  PackedCursor at = p.document(0).value;
  REQUIRE(at.tag() == PackedTag::kObject);
  REQUIRE(at.number() == 2);
  CHECK(string(p.text(at.number())) == "id");
  REQUIRE(at.tag() == PackedTag::kText);
  CHECK(string(p.text(at.number())) == "prj");
  CHECK(string(p.text(at.number())) == "name");
  PackedCursor list = at;
  REQUIRE(at.tag() == PackedTag::kList);
  REQUIRE(at.number() == 5);
  REQUIRE(at.tag() == PackedTag::kWhole);
  CHECK(at.signedNumber() == 1);
  REQUIRE(at.tag() == PackedTag::kWhole);
  CHECK(at.signedNumber() == -2);
  REQUIRE(at.tag() == PackedTag::kNumber);
  CHECK(at.real() == 0.5);
  CHECK(at.tag() == PackedTag::kTrue);
  CHECK(at.tag() == PackedTag::kNull);
  list.skipValue();
  CHECK(list.position() == at.position());
}

TEST_CASE("a package gives back its texts and assets") {
  const Opened o(build(valid()));
  const Package& p = o.package;
  REQUIRE(p.languageCount() == 1);
  CHECK(string(p.languageCode(0)) == "de-DE");
  const Package::Message* m = p.findMessage(0, "km");
  REQUIRE(m != nullptr);
  CHECK(p.findMessage(0, "miles") == nullptr);
  ObjectBuilder args;
  args.set(Value::string("n"), Value::number(42));
  const Value filled = formatPacked(p, m->parts, p.pluralRule(0), args.finish());
  CHECK(string(filled.asText()) == "42 km");
  ObjectBuilder none;
  CHECK(string(formatPacked(p, m->parts, p.pluralRule(0), none.finish()).asText()) == "{n} km");

  REQUIRE(p.assetCount() == 1);
  CHECK(string(p.text(p.asset(0).id)) == "font");
  CHECK(p.asset(0).kind == AssetKind::kFont);
  const PackageSection& font = p.section(SectionKind::kFont, 0);
  CHECK(font.size == 3);
  CHECK(Package::intact(font));
}

TEST_CASE("recorded data is used where it lies") {
  auto parts = valid();
  Maker data;
  data.raw(2u).raw(2u).raw(9u).raw(0u).raw(2u).raw(0u).raw(1.0).raw(2.0).raw(3.0).raw(4.0);
  parts.push_back({"DATA", data.out});
  Opened o(build(parts));
  REQUIRE(o.error == PackageError::kNone);
  PackageData d;
  REQUIRE(o.package.data(0, &d) == PackageError::kNone);
  CHECK(d.rows == 2);
  CHECK(string(o.package.text(d.columnName(1))) == "name");
  CHECK(d.column(1)[0] == 3.0);

  const auto with = [&](const Data& bytes) {
    parts.back().data = bytes;
    const Opened changed(build(parts));
    REQUIRE(changed.error == PackageError::kNone);
    return changed.package.data(0, &d);
  };
  CHECK(with(Maker().raw(3u).raw(2u).raw(9u).raw(0u).raw(2u).raw(0u).raw(1.0).out) ==
        PackageError::kDamaged);
  CHECK(with(Maker().raw(0u).raw(0xffffffffu).out) == PackageError::kDamaged);
  CHECK(with(Maker().raw(1u).raw(1u).raw(99u).raw(0u).raw(1.0).out) == PackageError::kDamaged);
  CHECK(with(Maker().raw(5u).out) == PackageError::kDamaged);
  CHECK(with(Maker().raw(7u).raw(0u).out) == PackageError::kNone);
}

TEST_CASE("files that are something else, or for another engine, are told apart") {
  const Data file = build(valid());
  CHECK(Opened(Data(100, 'x')).error == PackageError::kNotAPackage);
  CHECK(Opened(Data()).error == PackageError::kNotAPackage);
  Data newer = file;
  newer[8] = 2;
  CHECK(Opened(newer).error == PackageError::kWrongVersion);
  CHECK(Opened(file, 4).error == PackageError::kNotAligned);
}

TEST_CASE("no changed byte of the tables goes unnoticed") {
  const Data file = build(valid());
  size_t fontAt = file.size() - 3;
  for (size_t i = 0; i < file.size(); i++) {
    Data changed = file;
    changed[i] ^= 0x10;
    Opened o(changed);
    // The font is checked when it is used.
    if (i < fontAt) {
      CHECK(o.error != PackageError::kNone);
    } else {
      REQUIRE(o.error == PackageError::kNone);
      CHECK_FALSE(Package::intact(o.package.section(SectionKind::kFont, 0)));
    }
  }
  for (size_t size = 0; size < file.size(); size++) {
    CHECK(Opened(Data(file.begin(), file.begin() + static_cast<std::ptrdiff_t>(size))).error !=
          PackageError::kNone);
  }
}

TEST_CASE("sections that say something impossible are refused, even with the right hash") {
  const auto refused = [](const char* kind, const std::function<void(Data&)>& change) {
    CHECK(after(kind, change) == PackageError::kDamaged);
  };
  CHECK(after("TEXT", [](Data&) {}) == PackageError::kNone);
  SUBCASE("texts") {
    refused("TEXT", [](Data& d) { d[0] = 200; });
    refused("TEXT", [](Data& d) { d[4] = 250; });
    refused("TEXT", [](Data& d) { d.back() = 0x80; });
    refused("TEXT", [](Data& d) { d.resize(3); });
  }
  SUBCASE("documents") {
    refused("DOCS", [](Data& d) { d = {0}; });
    refused("DOCS", [](Data& d) { d[1] = 1; });
    refused("DOCS", [](Data& d) { d[2]--; });
    refused("DOCS", [](Data& d) { d.push_back(0); });
    // A list that contains itself only by claiming to be longer than the file.
    refused("DOCS", [](Data& d) { d = Maker().number(1).byte(0).number(3).byte(6).number(400).out; });
    // Tags that do not exist, and a text that does not.
    refused("DOCS", [](Data& d) { d = Maker().number(1).byte(0).number(1).byte(12).out; });
    refused("DOCS", [](Data& d) { d = Maker().number(1).byte(0).number(2).byte(5).number(99).out; });
    // Infinity is not a number of JSON.
    refused("DOCS", [](Data& d) {
      d = Maker().number(1).byte(0).number(9).byte(4).raw(uint64_t{0x7ff0000000000000}).out;
    });
    // An expression that does not exist.
    refused("DOCS", [](Data& d) { d = Maker().number(1).byte(0).number(2).byte(8).number(1).out; });
    const auto nested = [](int depth) {
      return [depth](Data& d) {
        Maker value;
        for (int i = 0; i < depth; i++) value.byte(6).number(1);
        value.byte(0);
        d = Maker().number(1).byte(0).number(static_cast<uint32_t>(value.out.size())).bytes(value.out).out;
      };
    };
    CHECK(after("DOCS", nested(kMaxPackedNesting)) == PackageError::kNone);
    refused("DOCS", nested(kMaxPackedNesting + 1));
  }
  SUBCASE("messages") {
    refused("MSGS", [](Data& d) { d[1] = 99; });
    refused("MSGS", [](Data& d) { d[6] = 4; });
    refused("MSGS", [](Data& d) { d.pop_back(); });
    // A plural block without "other".
    const auto plural = [](int category) {
      return [category](Data& d) {
        d = Maker().number(1).number(3).number(1).number(4).number(0).number(1).byte(2)
                .number(6).number(5).raw(0.0).number(1).byte(category).number(0).out;
      };
    };
    CHECK(after("MSGS", plural(5)) == PackageError::kNone);
    refused("MSGS", plural(1));
    refused("MSGS", plural(7));
  }
  SUBCASE("assets") {
    refused("ASET", [](Data& d) { d[2] = 9; });
    refused("ASET", [](Data& d) { d[4] = 1; });
    refused("ASET", [](Data& d) { d[3] = 2; });
  }
  SUBCASE("the list of sections") {
    auto parts = valid();
    parts.push_back(parts[2]);
    CHECK(Opened(build(parts)).error == PackageError::kDamaged);
    parts = valid();
    parts.erase(parts.begin() + 3);
    CHECK(Opened(build(parts)).error == PackageError::kDamaged);
    parts = valid();
    parts.back().kind = "WHAT";
    CHECK(Opened(build(parts)).error == PackageError::kDamaged);
  }
}

TEST_CASE("a plural block picks its case") {
  auto parts = valid();
  // "{n, plural, offset:1 =3 {#!} one {one} other {#}}" written as "{n}".
  parts[3].data = Maker().number(1).number(3).number(1).number(4).number(0).number(1).byte(2)
                      .number(6).number(5).raw(1.0).number(3)
                      .byte(6).raw(3.0).number(2).byte(3).byte(0).number(9)
                      .byte(1).number(1).byte(0).number(1)
                      .byte(5).number(1).byte(3).out;
  const Opened o(build(parts));
  REQUIRE(o.error == PackageError::kNone);
  const Package& p = o.package;
  const auto fill = [&](Value n) {
    ObjectBuilder args;
    args.set(Value::string("n"), std::move(n));
    return string(formatPacked(p, p.message(0, 0).parts, p.pluralRule(0), args.finish()).asText());
  };
  CHECK(fill(Value::number(3)) == "2x");
  CHECK(fill(Value::number(2)) == "prj");
  CHECK(fill(Value::number(9)) == "8");
  CHECK(fill(Value::string("3")) == "2x");
  CHECK(fill(Value::string("many")) == "many");
  ObjectBuilder none;
  CHECK(string(formatPacked(p, p.message(0, 0).parts, p.pluralRule(0), none.finish()).asText()) ==
        "{n}");
}
