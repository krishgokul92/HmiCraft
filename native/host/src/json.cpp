#include "artz/host/json.h"

#include <cstring>

namespace artz::host {

namespace {

/** Deeper than any tree of the logic: keeps damaged input from using up the stack. */
constexpr int kMaxDepth = 256;

}  // namespace

const Json& Json::operator[](const char* key) const {
  static const Json none;
  for (const auto& [k, v] : object) {
    if (k == key) return v;
  }
  return none;
}

bool Json::has(const char* key) const {
  for (const auto& [k, v] : object) {
    if (k == key) return true;
  }
  return false;
}

bool JsonReader::take(size_t n) {
  if (!ok_ || n > size_ - at_) {
    ok_ = false;
    return false;
  }
  return true;
}

uint32_t JsonReader::u32() {
  if (!take(4)) return 0;
  uint32_t v = 0;
  std::memcpy(&v, bytes_ + at_, 4);
  at_ += 4;
  return v;
}

void JsonReader::readTexts() {
  const uint32_t count = u32();
  // Every text takes at least its length.
  if (count > (size_ - at_) / 4) {
    ok_ = false;
    return;
  }
  texts_.reserve(count);
  for (uint32_t i = 0; i < count && ok_; i++) {
    const uint32_t n = u32();
    if (!take(n)) return;
    texts_.emplace_back(reinterpret_cast<const char*>(bytes_ + at_), n);
    at_ += n;
  }
}

Json JsonReader::value(int depth) {
  Json v;
  if (!take(1) || depth > kMaxDepth) {
    ok_ = false;
    return v;
  }
  const auto text = [&]() -> std::string {
    const uint32_t i = u32();
    if (i >= texts_.size()) {
      ok_ = false;
      return {};
    }
    return texts_[i];
  };
  switch (bytes_[at_++]) {
    case 0:
      break;
    case 1:
      v.kind = Json::kBool;
      break;
    case 2:
      v.kind = Json::kBool;
      v.boolean = true;
      break;
    case 3:
      v.kind = Json::kNumber;
      if (take(8)) {
        std::memcpy(&v.number, bytes_ + at_, 8);
        at_ += 8;
      }
      break;
    case 4:
      v.kind = Json::kString;
      v.string = text();
      break;
    case 5: {
      v.kind = Json::kList;
      const uint32_t n = u32();
      if (n > size_ - at_) {
        ok_ = false;
        break;
      }
      v.list.reserve(n);
      for (uint32_t i = 0; i < n && ok_; i++) v.list.push_back(value(depth + 1));
      break;
    }
    case 6: {
      v.kind = Json::kObject;
      const uint32_t n = u32();
      if (n > size_ - at_) {
        ok_ = false;
        break;
      }
      v.object.reserve(n);
      for (uint32_t i = 0; i < n && ok_; i++) {
        std::string key = text();
        v.object.emplace_back(std::move(key), value(depth + 1));
      }
      break;
    }
    case 7:
      v.kind = Json::kAbsent;
      break;
    default:
      ok_ = false;
      break;
  }
  if (!ok_) return {};
  return v;
}

Json JsonReader::read() {
  readTexts();
  Json v = value();
  return ok_ ? v : Json{};
}

}  // namespace artz::host
