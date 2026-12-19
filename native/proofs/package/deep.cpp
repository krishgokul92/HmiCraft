#include "deep.h"

#include <set>

#include "artz/environment.h"
#include "artz/model.h"
#include "artz/picture.h"
#include "artz/text/layout.h"

namespace proof {

using artz::Package;
using artz::PackageSection;
using artz::PackedCursor;
using artz::PackedPart;
using artz::SectionKind;
using artz::Value;

namespace {

/** The names that a message asks for. */
void argumentNames(PackedCursor& at, std::set<uint32_t>& out) {
  for (uint32_t n = at.number(); n > 0; n--) {
    switch (static_cast<PackedPart>(at.byte())) {
      case PackedPart::kText:
        at.number();
        break;
      case PackedPart::kPlaceholder:
        out.insert(at.number());
        at.number();
        break;
      case PackedPart::kPlural:
        out.insert(at.number());
        at.number();
        at.real();
        for (uint32_t cases = at.number(); cases > 0; cases--) {
          if (at.byte() == artz::kExactCase) at.real();
          argumentNames(at, out);
        }
        break;
      case PackedPart::kPound:
        break;
    }
  }
}

/** A host without anything to say: every root is missing or null. */
class EmptyHost final : public artz::ExprHost {
 public:
  explicit EmptyHost(const Package& p) : locale_(artz::resolveLocale("en-US")) {
    static_cast<void>(p);
  }
  const Value* root(artz::ExprRoot, artz::Text) override { return &nothing_; }
  Value translate(const Value& key, const Value&) override { return key; }
  const artz::LocaleData& locale() override { return locale_; }
  double random(uint32_t) override { return 0.5; }
  double utcOffsetMinutes(double) override { return 0; }

 private:
  Value nothing_ = Value::null();
  const artz::LocaleData& locale_;
};

/** Reads a picture and unpacks all its levels. */
std::string usePicture(const PackageSection& s) {
  artz::Picture picture;
  if (artz::readPicture(s.bytes, s.size, picture) != artz::PictureLoad::kOk) return "cannot be read";
  std::vector<uint8_t> pixels;
  for (uint32_t l = 0; l < picture.levelCount; l++) {
    const artz::PictureLevel& level = picture.levels[l];
    if (picture.format != artz::PictureFormat::kExact) continue;
    pixels.resize(static_cast<size_t>(level.width) * level.height * 4);
    if (artz::decodeLevel(picture, l, pixels.data()) != artz::PictureLoad::kOk) {
      return "level " + std::to_string(l) + " cannot be unpacked";
    }
  }
  return {};
}

}  // namespace

std::vector<Value> sampleArguments(const Package& package, PackedCursor message) {
  std::set<uint32_t> names;
  argumentNames(message, names);
  const Value samples[] = {Value::number(0),   Value::number(1),    Value::number(2),
                           Value::number(5),   Value::number(11),   Value::number(21),
                           Value::number(1.5), Value::number(-3),   Value::string("4"),
                           Value::string("x"), Value::null(),       Value::boolean(true)};
  std::vector<Value> out;
  artz::ObjectBuilder none;
  out.push_back(none.finish());
  for (const Value& sample : samples) {
    artz::ObjectBuilder args;
    for (const uint32_t name : names) args.set(Value::string(package.text(name)), sample);
    out.push_back(args.finish());
  }
  return out;
}

std::string useEverything(const Package& p) {
  EmptyHost host(p);
  artz::ExprEvaluator evaluator;
  for (uint32_t i = 0; i < p.expressions().programCount(); i++) {
    Value result;
    artz::ExprError error;
    evaluator.evaluate(p.expressions(), i, host, &result, &error);
  }
  const auto broken = [&](SectionKind kind, const char* name) -> std::string {
    for (uint32_t i = 0; i < p.sectionCount(kind); i++) {
      if (!Package::intact(p.section(kind, i))) {
        return std::string(name) + " " + std::to_string(i) + " is damaged";
      }
    }
    return {};
  };
  for (const auto& [kind, name] : {std::pair<SectionKind, const char*>{SectionKind::kFont, "font"},
                                   {SectionKind::kPicture, "picture"},
                                   {SectionKind::kModel, "model"},
                                   {SectionKind::kLight, "light"}}) {
    const std::string problem = broken(kind, name);
    if (!problem.empty()) return problem;
  }
  for (uint32_t i = 0; i < p.sectionCount(SectionKind::kFont); i++) {
    const PackageSection& s = p.section(SectionKind::kFont, i);
    artz::text::FontLibrary fonts;
    if (!fonts.add("F", s.bytes, s.size)) return "font " + std::to_string(i) + " cannot be read";
    artz::text::Typesetter type(fonts);
    artz::text::FontSpec font;
    font.family = "F";
    type.shape(font, "Speed 120 km/h");
  }
  for (uint32_t i = 0; i < p.sectionCount(SectionKind::kPicture); i++) {
    const std::string problem = usePicture(p.section(SectionKind::kPicture, i));
    if (!problem.empty()) return "picture " + std::to_string(i) + " " + problem;
  }
  for (uint32_t i = 0; i < p.sectionCount(SectionKind::kLight); i++) {
    const PackageSection& s = p.section(SectionKind::kLight, i);
    artz::Environment light;
    if (artz::readEnvironment(s.bytes, s.size, light) != artz::EnvironmentLoad::kOk) {
      return "light " + std::to_string(i) + " cannot be read";
    }
  }
  for (uint32_t i = 0; i < p.assetCount(); i++) {
    const artz::PackageAsset& a = p.asset(i);
    if (a.kind != artz::AssetKind::kModel || a.sectionCount == 0) continue;
    PackedCursor sections = a.sections;
    const PackageSection& s = p.section(SectionKind::kModel, sections.number());
    artz::ModelView model;
    if (model.open(s.bytes, s.size) != artz::ModelLoad::kOk) {
      return "model " + std::to_string(i) + " cannot be read";
    }
    // Its pictures follow in the list of the asset, in the order in which the model counts them.
    if (model.header().pictureCount != a.sectionCount - 1) {
      return "model " + std::to_string(i) + " has another number of pictures";
    }
  }
  for (uint32_t i = 0; i < p.sectionCount(SectionKind::kData); i++) {
    artz::PackageData d;
    if (p.data(i, &d) != artz::PackageError::kNone) return "data " + std::to_string(i) + " is damaged";
  }
  return {};
}

}  // namespace proof
