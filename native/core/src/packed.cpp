#include "artz/packed.h"

#include "artz/message.h"
#include "artz/package.h"

namespace artz {

PackedExpression PackedCursor::expression() {
  PackedExpression e;
  const uint32_t reference = number();
  if (reference != 0) {
    e.program = reference - 1;
    return e;
  }
  e.broken = true;
  e.code = number();
  e.message = number();
  e.start = number();
  e.end = number();
  return e;
}

void PackedCursor::skipFields() {
  for (uint32_t n = number(); n > 0; n--) {
    number();
    skipValue();
  }
}

void PackedCursor::skipValue() {
  switch (tag()) {
    case PackedTag::kNull:
    case PackedTag::kFalse:
    case PackedTag::kTrue:
      break;
    case PackedTag::kWhole:
    case PackedTag::kText:
    case PackedTag::kToken:
      number();
      break;
    case PackedTag::kNumber:
      real();
      break;
    case PackedTag::kList:
      for (uint32_t n = number(); n > 0; n--) skipValue();
      break;
    case PackedTag::kObject:
      skipFields();
      break;
    case PackedTag::kExpression:
      expression();
      break;
    case PackedTag::kBinding:
      expression();
      skipFields();
      break;
    case PackedTag::kLocalized:
      number();
      skipFields();
      break;
  }
}

void PackedCursor::skipMessage() {
  for (uint32_t n = number(); n > 0; n--) {
    switch (static_cast<PackedPart>(byte())) {
      case PackedPart::kText:
        number();
        break;
      case PackedPart::kPlaceholder:
        number();
        number();
        break;
      case PackedPart::kPlural:
        number();
        number();
        real();
        for (uint32_t cases = number(); cases > 0; cases--) {
          if (byte() == kExactCase) real();
          skipMessage();
        }
        break;
      case PackedPart::kPound:
        break;
    }
  }
}

namespace {

class MessageWriter {
 public:
  MessageWriter(const Package& package, PluralRule rule, const Value& args, TextBuilder& out)
      : package_(package), rule_(rule), args_(args), out_(out) {}

  /** Writes the message at `at`. `pound` is what `#` shows there. */
  bool write(PackedCursor at, Text pound) {
    for (uint32_t n = at.number(); n > 0; n--) {
      switch (static_cast<PackedPart>(at.byte())) {
        case PackedPart::kText:
          out_.append(package_.text(at.number()));
          break;
        case PackedPart::kPlaceholder: {
          const Value* value = argument(at.number());
          const uint32_t written = at.number();
          if (value == nullptr) out_.append(package_.text(written));
          else appendValue(out_, *value);
          break;
        }
        case PackedPart::kPlural:
          if (!plural(at)) return false;
          break;
        case PackedPart::kPound:
          out_.append(pound);
          break;
      }
    }
    return true;
  }

 private:
  const Value* argument(uint32_t name) const {
    return args_.find(Value::string(package_.text(name)));
  }

  /** Writes the case that fits and leaves `at` behind the block. */
  bool plural(PackedCursor& at) {
    const Value* value = argument(at.number());
    const uint32_t written = at.number();
    const double offset = at.real();
    double x = 0;
    const bool counts = value != nullptr && pluralNumber(*value, &x);
    const uint8_t category =
        counts ? static_cast<uint8_t>(pluralCategory(rule_, x - offset)) : uint8_t{0xff};
    // An exact case wins over the category, and the category over "other".
    PackedCursor chosen;
    int best = 0;
    for (uint32_t cases = at.number(); cases > 0; cases--) {
      const uint8_t which = at.byte();
      int fits = 0;
      if (which == kExactCase) fits = at.real() == x && counts ? 3 : 0;
      else if (which == category) fits = 2;
      else if (which == static_cast<uint8_t>(PluralCategory::kOther)) fits = 1;
      if (fits > best) {
        best = fits;
        chosen = at;
      }
      at.skipMessage();
    }
    if (value == nullptr) {
      out_.append(package_.text(written));
      return true;
    }
    const Value shown = counts ? toText(Value::number(x - offset)) : toText(*value);
    return !shown.isNone() && write(chosen, shown.asText());
  }

  const Package& package_;
  PluralRule rule_;
  const Value& args_;
  TextBuilder& out_;
};

}  // namespace

Value formatPacked(const Package& package, PackedCursor message, PluralRule rule,
                   const Value& args) {
  TextBuilder out;
  if (!MessageWriter(package, rule, args, out).write(message, "#")) return Value();
  return out.finish();
}

}  // namespace artz
