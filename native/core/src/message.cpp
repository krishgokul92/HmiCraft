#include "artz/message.h"

#include <cmath>

#include "artz/number.h"

namespace artz {
namespace {

bool isDigit(char16_t c) { return c >= '0' && c <= '9'; }
bool isNameStart(char16_t c) {
  return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || c == '_';
}

/** `\s` of JavaScript. */
bool isSpace(char16_t c) {
  return (c >= 9 && c <= 13) || c == 32 || c == 0xa0 || c == 0x1680 ||
         (c >= 0x2000 && c <= 0x200a) || c == 0x2028 || c == 0x2029 || c == 0x202f ||
         c == 0x205f || c == 0x3000 || c == 0xfeff;
}

/** End of a name that starts at `at`, or `at` if there is none. */
uint32_t nameEnd(Text text, uint32_t at) {
  if (at >= text.length() || !isNameStart(text[at])) return at;
  while (at < text.length() && (isNameStart(text[at]) || isDigit(text[at]))) at++;
  return at;
}

uint32_t digitsEnd(Text text, uint32_t at) {
  while (at < text.length() && isDigit(text[at])) at++;
  return at;
}

uint32_t spaceEnd(Text text, uint32_t at) {
  while (at < text.length() && isSpace(text[at])) at++;
  return at;
}

/**
 * End of a number `-?(digits(.digits)?|.digits)(e[+-]?digits)?` that starts at `at`, or `at` if
 * there is none. `openPoint` allows a point without digits after it ("5.").
 */
uint32_t numberEnd(Text text, uint32_t at, bool openPoint) {
  const auto is = [&text](uint32_t i, char16_t c) { return i < text.length() && text[i] == c; };
  uint32_t i = is(at, '-') ? at + 1 : at;
  const uint32_t whole = digitsEnd(text, i);
  if (is(whole, '.')) {
    const uint32_t fraction = digitsEnd(text, whole + 1);
    const bool hasFraction = fraction > whole + 1;
    if (whole == i && !hasFraction) return at;
    i = hasFraction || openPoint ? fraction : whole;
  } else {
    if (whole == i) return at;
    i = whole;
  }
  if (is(i, 'e') || is(i, 'E')) {
    const uint32_t sign = is(i + 1, '+') || is(i + 1, '-') ? i + 2 : i + 1;
    const uint32_t exponent = digitsEnd(text, sign);
    if (exponent > sign) i = exponent;
  }
  return i;
}

/** Reads a message. Without an output it only checks the syntax. */
class MessageReader {
 public:
  MessageReader(Text source, PluralRule rule, const Value& args)
      : source_(source), rule_(rule), args_(args) {}

  bool check() { return parts(false, nullptr, Text(), 0); }
  void write(TextBuilder& out) {
    at_ = 0;
    parts(false, &out, Text(), 0);
  }

  /** Fills only the placeholders. */
  void writePlaceholders(TextBuilder& out) {
    for (at_ = 0; at_ < source_.length() && !out.failed();) {
      if (!placeholder(&out)) out.append(source_[at_++]);
    }
  }

 private:
  bool is(char16_t c) const { return at_ < source_.length() && source_[at_] == c; }
  void skipSpace() { at_ = spaceEnd(source_, at_); }

  /** The argument called `name`, or null. */
  const Value* argument(Text name) const {
    return args_.isObject() ? args_.find(Value::string(name)) : nullptr;
  }

  /** `{name}` at the current position. */
  bool placeholder(TextBuilder* out) {
    if (!is('{')) return false;
    const uint32_t end = nameEnd(source_, at_ + 1);
    if (end == at_ + 1 || end >= source_.length() || source_[end] != '}') return false;
    if (out != nullptr) {
      const Value* value = argument(source_.slice(at_ + 1, end));
      if (value == nullptr) out->append(source_.slice(at_, end + 1));
      else appendValue(*out, *value);
    }
    at_ = end + 1;
    return true;
  }

  /** `{name, plural,` at the current position. */
  bool pluralStart(Text* name) {
    if (!is('{')) return false;
    const uint32_t start = spaceEnd(source_, at_ + 1);
    const uint32_t end = nameEnd(source_, start);
    uint32_t i = spaceEnd(source_, end);
    if (end == start || !source_.hasAt(i, ",")) return false;
    i = spaceEnd(source_, i + 1);
    if (!source_.hasAt(i, "plural")) return false;
    i = spaceEnd(source_, i + 6);
    if (!source_.hasAt(i, ",")) return false;
    *name = source_.slice(start, end);
    at_ = i + 1;
    return true;
  }

  /**
   * Text, placeholders and plural blocks up to the end, or up to the `}` that ends a plural case.
   * `number` is what `#` shows there. False if the syntax is wrong.
   */
  bool parts(bool inCase, TextBuilder* out, Text number, int depth) {
    uint32_t written = at_;
    const auto flush = [&] {
      if (out != nullptr) out->append(source_.slice(written, at_));
      written = at_;
    };
    // Open braces that are ordinary text.
    uint32_t braces = 0;
    while (at_ < source_.length()) {
      const char16_t c = source_[at_];
      if (c == '{') {
        flush();
        const uint32_t start = at_;
        if (placeholder(out)) {
          written = at_;
          continue;
        }
        Text name;
        if (pluralStart(&name)) {
          if (!plural(start, name, out, depth + 1)) return false;
          written = at_;
          continue;
        }
        if (inCase) braces++;
      } else if (c == '}' && inCase) {
        if (braces == 0) break;
        braces--;
      } else if (c == '#' && inCase && braces == 0) {
        flush();
        if (out != nullptr) out->append(number);
        written = ++at_;
        continue;
      }
      at_++;
    }
    flush();
    return true;
  }

  /** The rest of a plural block, which starts at `start`. */
  bool plural(uint32_t start, Text name, TextBuilder* out, int depth) {
    constexpr uint32_t kNone = UINT32_MAX;
    if (depth > kMaxPluralNesting) return false;
    double offset = 0;
    skipSpace();
    if (source_.hasAt(at_, "offset:")) {
      at_ += 7;
      skipSpace();
      if (!number(&offset)) return false;
    }
    const Value* value = out == nullptr ? nullptr : argument(name);
    double x = 0;
    const bool counts = value != nullptr && pluralNumber(*value, &x);

    // Where the messages of the cases start: those for a category, and the one for exactly `x`.
    uint32_t bodies[6] = {kNone, kNone, kNone, kNone, kNone, kNone};
    uint32_t exact = kNone;
    Buffer<double> exactCases;
    for (;;) {
      skipSpace();
      if (at_ >= source_.length()) return false;
      if (is('}')) break;
      uint32_t* body = nullptr;
      if (is('=')) {
        at_++;
        double k;
        if (!number(&k)) return false;
        for (size_t i = 0; i < exactCases.size(); i++) {
          if (exactCases[i] == k) return false;
        }
        if (!exactCases.push(k)) return false;
        if (counts && k == x) body = &exact;
      } else {
        const uint32_t end = nameEnd(source_, at_);
        for (int i = 0; i < 6; i++) {
          const Text category = pluralCategoryName(static_cast<PluralCategory>(i));
          if (source_.slice(at_, end) == category) body = &bodies[i];
        }
        if (body == nullptr || *body != kNone) return false;
        at_ = end;
      }
      skipSpace();
      if (!is('{')) return false;
      at_++;
      if (body != nullptr) *body = at_;
      if (!parts(true, nullptr, Text(), depth) || !is('}')) return false;
      at_++;
    }
    at_++;
    const uint32_t other = bodies[static_cast<int>(PluralCategory::kOther)];
    if (other == kNone) return false;
    if (out == nullptr) return true;

    if (value == nullptr) {
      out->append(source_.slice(start, at_));
      return true;
    }
    uint32_t chosen = exact;
    if (chosen == kNone && counts) {
      chosen = bodies[static_cast<int>(pluralCategory(rule_, x - offset))];
    }
    if (chosen == kNone) chosen = other;
    const Value shown = counts ? toText(Value::number(x - offset)) : toText(*value);
    if (shown.isNone()) return false;
    const uint32_t end = at_;
    at_ = chosen;
    const bool ok = parts(true, out, shown.asText(), depth);
    at_ = end;
    return ok;
  }

  bool number(double* x) {
    const uint32_t end = numberEnd(source_, at_, false);
    if (end == at_) return false;
    *x = parseNumber(source_.slice(at_, end));
    at_ = end;
    return std::isfinite(*x);
  }

  Text source_;
  PluralRule rule_;
  const Value& args_;
  uint32_t at_ = 0;
};

}  // namespace

bool pluralNumber(const Value& value, double* x) {
  if (value.isNumber()) {
    *x = value.asNumber();
  } else if (value.isString()) {
    const Text text = value.asText();
    const uint32_t start = spaceEnd(text, 0);
    const uint32_t end = numberEnd(text, start, true);
    if (end == start || spaceEnd(text, end) != text.length()) return false;
    *x = parseNumber(text.slice(start, end));
  } else {
    return false;
  }
  return std::isfinite(*x);
}

Value formatMessage(Text message, PluralRule rule, const Value& args) {
  TextBuilder out;
  MessageReader reader(message, rule, args);
  // Without a comma there is no plural block, so there is nothing to check.
  if (message.find(",") == Text::kNotFound || reader.check()) reader.write(out);
  else reader.writePlaceholders(out);
  return out.finish();
}

}  // namespace artz
