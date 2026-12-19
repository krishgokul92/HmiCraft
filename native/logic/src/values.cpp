#include "artz/logic/values.h"

#include <cmath>
#include <cstdlib>
#include <cstring>

namespace artz::logic {

namespace {

class JsonParser {
 public:
  explicit JsonParser(std::string_view text) : s_(text) {}

  Value parse(std::string* error) {
    Value v = value(0);
    space();
    if (ok_ && at_ != s_.size()) fail("text after the value");
    if (!ok_) {
      if (error != nullptr) *error = error_ + " at " + std::to_string(at_);
      return Value();
    }
    return v;
  }

 private:
  void fail(const char* why) {
    if (ok_) error_ = why;
    ok_ = false;
  }
  void space() {
    while (at_ < s_.size() &&
           (s_[at_] == ' ' || s_[at_] == '\n' || s_[at_] == '\r' || s_[at_] == '\t')) {
      at_++;
    }
  }
  bool take(char c) {
    space();
    if (at_ < s_.size() && s_[at_] == c) {
      at_++;
      return true;
    }
    return false;
  }
  bool word(const char* w) {
    const size_t n = std::strlen(w);
    if (s_.substr(at_, n) != w) return false;
    at_ += n;
    return true;
  }

  Value value(int depth) {
    if (depth > 400) {
      fail("too deep");
      return Value();
    }
    space();
    if (at_ >= s_.size()) {
      fail("unexpected end");
      return Value();
    }
    const char c = s_[at_];
    if (c == '{') {
      at_++;
      ObjectBuilder b;
      if (take('}')) return b.finish();
      do {
        space();
        Value key = string();
        if (!ok_) return Value();
        if (!take(':')) {
          fail("':' expected");
          return Value();
        }
        Value v = value(depth + 1);
        if (!ok_) return Value();
        b.set(std::move(key), std::move(v));
      } while (take(','));
      if (!take('}')) fail("'}' expected");
      return b.finish();
    }
    if (c == '[') {
      at_++;
      std::vector<Value> items;
      if (!take(']')) {
        do {
          items.push_back(value(depth + 1));
          if (!ok_) return Value();
        } while (take(','));
        if (!take(']')) fail("']' expected");
      }
      return listOf(items);
    }
    if (c == '"') return string();
    if (word("true")) return Value::boolean(true);
    if (word("false")) return Value::boolean(false);
    if (word("null")) return Value::null();
    return number();
  }

  Value number() {
    const size_t start = at_;
    if (at_ < s_.size() && s_[at_] == '-') at_++;
    while (at_ < s_.size() && ((s_[at_] >= '0' && s_[at_] <= '9') || s_[at_] == '.' ||
                               s_[at_] == 'e' || s_[at_] == 'E' || s_[at_] == '+' ||
                               s_[at_] == '-')) {
      at_++;
    }
    if (at_ == start) {
      fail("value expected");
      return Value();
    }
    const std::string part(s_.substr(start, at_ - start));
    char* end = nullptr;
    const double x = std::strtod(part.c_str(), &end);
    if (end != part.c_str() + part.size()) fail("bad number");
    return Value::number(x);
  }

  void appendUtf8(std::string& out, uint32_t cp) {
    if (cp < 0x80) {
      out += static_cast<char>(cp);
    } else if (cp < 0x800) {
      out += static_cast<char>(0xc0 | (cp >> 6));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out += static_cast<char>(0xe0 | (cp >> 12));
      out += static_cast<char>(0x80 | ((cp >> 6) & 0x3f));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    } else {
      out += static_cast<char>(0xf0 | (cp >> 18));
      out += static_cast<char>(0x80 | ((cp >> 12) & 0x3f));
      out += static_cast<char>(0x80 | ((cp >> 6) & 0x3f));
      out += static_cast<char>(0x80 | (cp & 0x3f));
    }
  }

  uint32_t hex4() {
    if (at_ + 4 > s_.size()) {
      fail("bad escape");
      return 0;
    }
    uint32_t v = 0;
    for (int i = 0; i < 4; i++) {
      const char c = s_[at_++];
      v <<= 4;
      if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
      else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(c - 'a' + 10);
      else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(c - 'A' + 10);
      else fail("bad escape");
    }
    return v;
  }

  Value string() {
    if (at_ >= s_.size() || s_[at_] != '"') {
      fail("string expected");
      return Value();
    }
    at_++;
    std::string out;
    while (at_ < s_.size() && s_[at_] != '"') {
      const char c = s_[at_++];
      if (c != '\\') {
        out += c;
        continue;
      }
      if (at_ >= s_.size()) break;
      const char e = s_[at_++];
      switch (e) {
        case 'n': out += '\n'; break;
        case 't': out += '\t'; break;
        case 'r': out += '\r'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'u': {
          uint32_t cp = hex4();
          if (cp >= 0xd800 && cp < 0xdc00 && at_ + 1 < s_.size() && s_[at_] == '\\' &&
              s_[at_ + 1] == 'u') {
            const size_t keep = at_;
            at_ += 2;
            const uint32_t low = hex4();
            if (low >= 0xdc00 && low < 0xe000) {
              cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
            } else {
              at_ = keep;
            }
          }
          appendUtf8(out, cp);
          break;
        }
        default: out += e;
      }
    }
    if (at_ >= s_.size()) {
      fail("unterminated string");
      return Value();
    }
    at_++;
    return text(out);
  }

  std::string_view s_;
  size_t at_ = 0;
  bool ok_ = true;
  std::string error_;
};

}  // namespace

Value parseJson(std::string_view text, std::string* error) { return JsonParser(text).parse(error); }

std::string toJson(const Value& value) {
  TextBuilder b;
  appendJson(b, value);
  return utf8(b.text());
}

Value text(std::string_view s) { return Value::utf8(s.data(), s.size()); }

std::string utf8(Text t) {
  if (!t.wide()) {
    // Latin-1.
    bool ascii = true;
    for (uint32_t i = 0; i < t.length() && ascii; i++) ascii = static_cast<unsigned char>(t.bytes()[i]) < 0x80;
    if (ascii) return std::string(t.bytes(), t.length());
  }
  std::string out(static_cast<size_t>(t.length()) * 3 + 4, '\0');
  const size_t n = writeUtf8(t, out.data(), out.size());
  out.resize(n);
  return out;
}

std::string utf8(const Value& value) { return value.isString() ? utf8(value.asText()) : std::string(); }

const Value* field(const Value& object, std::string_view key) {
  if (!object.isObject()) return nullptr;
  // Keys of the logic are ASCII: looked up as they are, without making a value of them.
  for (const char c : key) {
    if (static_cast<unsigned char>(c) >= 0x80) return object.find(text(key));
  }
  return object.find(Text(key.data(), static_cast<uint32_t>(key.size())));
}

std::string stringField(const Value& object, std::string_view key, std::string_view fallback) {
  const Value* v = field(object, key);
  return v != nullptr && v->isString() ? utf8(*v) : std::string(fallback);
}

bool isString(const Value* value) { return value != nullptr && value->isString(); }

bool isTokenRef(const Value& v) { return isString(field(v, "$token")); }
bool isTranslated(const Value& v) { return isString(field(v, "$t")); }
bool isBinding(const Value& v) {
  const Value* b = field(v, "$bind");
  return b != nullptr && b->isNumber();
}
bool isExpression(const Value& v) {
  const Value* b = field(v, "$expression");
  return b != nullptr && b->isNumber() && v.size() == 1;
}
int expressionOf(const Value& v) {
  const Value* b = field(v, "$bind");
  if (b == nullptr) b = field(v, "$expression");
  return b != nullptr && b->isNumber() ? static_cast<int>(b->asNumber()) : -1;
}

bool jsonEqual(const Value& a, const Value& b) {
  if (a.type() != b.type()) return false;
  switch (a.type()) {
    case ValueType::kNumber: {
      const double x = a.asNumber();
      const double y = b.asNumber();
      return x == y || (std::isnan(x) && std::isnan(y));
    }
    case ValueType::kList: {
      if (a.size() != b.size()) return false;
      for (uint32_t i = 0; i < a.size(); i++) {
        if (!jsonEqual(a.item(i), b.item(i))) return false;
      }
      return true;
    }
    case ValueType::kObject: {
      if (a.identical(b)) return true;
      if (a.size() != b.size()) return false;
      for (uint32_t i = 0; i < a.size(); i++) {
        const ObjectEntry& e = a.entry(i);
        const Value* other = b.find(e.key);
        if (other == nullptr || !jsonEqual(e.value, *other)) return false;
      }
      return true;
    }
    default:
      return a.sameAs(b);
  }
}

Value listOf(const std::vector<Value>& items) {
  ListBuilder b(static_cast<uint32_t>(items.size()));
  for (const Value& v : items) b.add(v);
  return b.finish();
}

Value withField(const Value& object, std::string_view key, Value value) {
  ObjectBuilder b;
  if (object.isObject()) {
    for (uint32_t i = 0; i < object.size(); i++) b.set(object.entry(i).key, object.entry(i).value);
  }
  b.set(text(key), std::move(value));
  return b.finish();
}

Value toValue(const Value& v) {
  switch (v.type()) {
    case ValueType::kNumber:
      return std::isfinite(v.asNumber()) ? v : Value::null();
    case ValueType::kList: {
      bool same = true;
      for (uint32_t i = 0; i < v.size() && same; i++) {
        const Value& x = v.item(i);
        same = !(x.isNumber() && !std::isfinite(x.asNumber())) && !x.isComposite();
      }
      if (same) return v;
      ListBuilder b(v.size());
      for (uint32_t i = 0; i < v.size(); i++) b.add(toValue(v.item(i)));
      return b.finish();
    }
    case ValueType::kObject: {
      ObjectBuilder b;
      for (uint32_t i = 0; i < v.size(); i++) b.set(v.entry(i).key, toValue(v.entry(i).value));
      return b.finish();
    }
    case ValueType::kNone:
      return Value::null();
    default:
      return v;
  }
}

std::string str(const Value& v) {
  if (v.isNone() || v.isNull()) return std::string();
  const Value t = toText(v);
  return utf8(t);
}

std::string numberText(double x) {
  if (std::isnan(x)) return "NaN";
  if (std::isinf(x)) return x > 0 ? "Infinity" : "-Infinity";
  return str(Value::number(x));
}

}  // namespace artz::logic
