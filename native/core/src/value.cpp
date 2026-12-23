#include "artz/value.h"

#include <algorithm>
#include <cmath>

#include "artz/number.h"

namespace artz {

// Shared blocks: a header, then the content. The first field is always the number of users.

struct Value::StringBlock {
  uint32_t users;
  uint32_t length;
  /** Made when it is first needed; 0 = not yet. */
  uint32_t hash;
  bool wide;

  char* bytes() { return reinterpret_cast<char*>(this + 1); }
  char16_t* units() { return reinterpret_cast<char16_t*>(this + 1); }
  size_t size() const { return sizeof(StringBlock) + size_t{length} * (wide ? 2 : 1); }
};

struct Value::ListBlock {
  uint32_t users;
  uint32_t count;
  uint32_t nesting;
  uint32_t capacity;

  Value* items() { return reinterpret_cast<Value*>(this + 1); }
  size_t size() const { return sizeof(ListBlock) + size_t{capacity} * sizeof(Value); }
};

struct Value::ObjectBlock {
  uint32_t users;
  uint32_t count;
  uint32_t nesting;
  uint32_t slotCount;

  ObjectEntry* entries() { return reinterpret_cast<ObjectEntry*>(this + 1); }
  uint32_t* slots() { return reinterpret_cast<uint32_t*>(entries() + count); }
  size_t size() const {
    return sizeof(ObjectBlock) + size_t{count} * sizeof(ObjectEntry) +
           size_t{slotCount} * sizeof(uint32_t);
  }
};

namespace {

constexpr uint32_t kNoEntry = UINT32_MAX;
/** Up to this many keys are compared one by one, which is faster than a table. */
constexpr uint32_t kFewKeys = 8;

/** Size of the table for `count` keys: a power of two, at most half full. */
uint32_t slotCountFor(uint32_t count) {
  if (count <= kFewKeys) return 0;
  uint32_t size = 32;
  while (size < count * 2) size *= 2;
  return size;
}

void addSlot(uint32_t* slots, uint32_t slotCount, uint32_t hash, uint32_t entry) {
  uint32_t at = hash & (slotCount - 1);
  while (slots[at] != kNoEntry) at = (at + 1) & (slotCount - 1);
  slots[at] = entry;
}

/** A key that is a whole number below 2^32 - 1 in its plain form: "0", "17", not "017". */
bool isWholeNumberKey(Text key, uint32_t* number) {
  if (key.empty() || key.length() > 10 || key.wide()) return false;
  if (key[0] == '0' && key.length() > 1) return false;
  uint64_t n = 0;
  for (uint32_t i = 0; i < key.length(); i++) {
    if (key[i] < '0' || key[i] > '9') return false;
    n = n * 10 + (key[i] - '0');
  }
  *number = static_cast<uint32_t>(n);
  return n < UINT32_MAX;
}

}  // namespace

// ------------------------------------------------------------------ Value

Value Value::inlineText(Text ascii) {
  unsigned char bytes[2 + kShortText] = {static_cast<unsigned char>(ValueType::kString),
                                         static_cast<unsigned char>(ascii.length())};
  for (uint32_t i = 0; i < ascii.length(); i++) {
    bytes[2 + i] = static_cast<unsigned char>(ascii[i]);
  }
  uint64_t words[2];
  std::memcpy(words, bytes, sizeof words);
  return Value(words[0], words[1]);
}

Value Value::string(Text text) {
  const bool wide = !isAscii(text);
  if (!wide && text.length() <= kShortText) return inlineText(text);
  if (text.length() > kMaxTextLength) return Value();
  const size_t size = sizeof(StringBlock) + size_t{text.length()} * (wide ? 2 : 1);
  auto* block = static_cast<StringBlock*>(allocateMemory(size));
  if (block == nullptr) return Value();
  block->users = 1;
  block->length = text.length();
  block->hash = 0;
  block->wide = wide;
  if (wide) {
    std::memcpy(block->units(), text.units(), size_t{text.length()} * 2);
  } else if (!text.wide()) {
    std::memcpy(block->bytes(), text.bytes(), text.length());
  } else {
    for (uint32_t i = 0; i < text.length(); i++) block->bytes()[i] = static_cast<char>(text[i]);
  }
  return Value(ValueType::kString, block);
}

Value Value::utf8(const char* bytes, size_t size) {
  size_t ascii = 0;
  while (ascii < size && static_cast<unsigned char>(bytes[ascii]) < 0x80) ascii++;
  if (ascii == size) {
    if (size > kMaxTextLength) return Value();
    return string(Text(bytes, static_cast<uint32_t>(size)));
  }
  TextBuilder out;
  size_t i = 0;
  while (i < size && !out.failed()) {
    const unsigned char lead = static_cast<unsigned char>(bytes[i++]);
    if (lead < 0x80) {
      out.append(static_cast<char16_t>(lead));
      continue;
    }
    // How many bytes follow, and the limits of the first of them: they rule out forms that are
    // longer than needed, halves of surrogate pairs and numbers above U+10FFFF.
    const int more = lead >= 0xc2 && lead <= 0xdf   ? 1
                     : lead >= 0xe0 && lead <= 0xef ? 2
                     : lead >= 0xf0 && lead <= 0xf4 ? 3
                                                    : 0;
    unsigned char low = lead == 0xe0 ? 0xa0 : lead == 0xf0 ? 0x90 : 0x80;
    unsigned char high = lead == 0xed ? 0x9f : lead == 0xf4 ? 0x8f : 0xbf;
    char32_t c = more == 1 ? lead & 0x1fu : more == 2 ? lead & 0x0fu : lead & 0x07u;
    int read = 0;
    while (read < more && i < size) {
      const unsigned char next = static_cast<unsigned char>(bytes[i]);
      if (next < low || next > high) break;
      c = (c << 6) | (next & 0x3fu);
      low = 0x80;
      high = 0xbf;
      i++;
      read++;
    }
    out.append(more > 0 && read == more ? c : char32_t{0xfffd});
  }
  return out.finish();
}

void Value::destroyBlock() {
  switch (type()) {
    case ValueType::kString: {
      auto* string = block<StringBlock>();
      releaseMemory(string, string->size());
      break;
    }
    case ValueType::kList: {
      auto* list = block<ListBlock>();
      for (uint32_t i = 0; i < list->count; i++) list->items()[i].~Value();
      releaseMemory(list, list->size());
      break;
    }
    case ValueType::kObject: {
      auto* object = block<ObjectBlock>();
      for (uint32_t i = 0; i < object->count; i++) object->entries()[i].~ObjectEntry();
      releaseMemory(object, object->size());
      break;
    }
    default:
      break;
  }
}

bool Value::copyBlock() {
  if (isList()) {
    auto* from = block<ListBlock>();
    void* memory = allocateMemory(from->size());
    if (memory == nullptr) return false;
    auto* to = new (memory) ListBlock{1, from->count, from->nesting, from->capacity};
    for (uint32_t i = 0; i < from->count; i++) new (to->items() + i) Value(from->items()[i]);
    *this = Value(ValueType::kList, to);
    return true;
  }
  auto* from = block<ObjectBlock>();
  void* memory = allocateMemory(from->size());
  if (memory == nullptr) return false;
  auto* to = new (memory) ObjectBlock{1, from->count, from->nesting, from->slotCount};
  for (uint32_t i = 0; i < from->count; i++) {
    new (to->entries() + i) ObjectEntry(from->entries()[i]);
  }
  std::memcpy(to->slots(), from->slots(), size_t{from->slotCount} * sizeof(uint32_t));
  *this = Value(ValueType::kObject, to);
  return true;
}

Value* Value::own(const Value* part) {
  // The copy has everything in the same places.
  const auto place = reinterpret_cast<uintptr_t>(part) - static_cast<uintptr_t>(payload_);
  if (*users() > 1 && !copyBlock()) return nullptr;
  return reinterpret_cast<Value*>(static_cast<uintptr_t>(payload_) + place);
}

Text Value::asText() const {
  if (!shared()) return Text(reinterpret_cast<const char*>(this) + 2, (head_ >> 8) & 0xff);
  auto* string = block<StringBlock>();
  return string->wide ? Text(string->units(), string->length)
                      : Text(string->bytes(), string->length);
}

uint32_t Value::size() const {
  return isList() ? block<ListBlock>()->count : block<ObjectBlock>()->count;
}

const Value* Value::items() const { return block<ListBlock>()->items(); }

const Value& Value::item(uint32_t i) const { return items()[i]; }

const ObjectEntry& Value::entry(uint32_t i) const { return block<ObjectBlock>()->entries()[i]; }

uint32_t Value::nesting() const {
  if (isList()) return block<ListBlock>()->nesting;
  if (isObject()) return block<ObjectBlock>()->nesting;
  return 0;
}

bool Value::sameText(const Value& other) const {
  // Every text has one form only, so a short one never equals a shared one.
  if (head_ == other.head_ && payload_ == other.payload_) return true;
  return shared() && other.shared() && asText() == other.asText();
}

uint32_t Value::hash() const {
  if (!shared()) return hashText(asText());
  auto* string = block<StringBlock>();
  if (string->hash == 0) string->hash = hashText(asText());
  return string->hash;
}

const Value* Value::find(const Value& key) const {
  auto* object = block<ObjectBlock>();
  const ObjectEntry* entries = object->entries();
  if (object->slotCount == 0) {
    for (uint32_t i = 0; i < object->count; i++) {
      if (entries[i].key.sameText(key)) return &entries[i].value;
    }
    return nullptr;
  }
  const uint32_t* slots = object->slots();
  for (uint32_t at = key.hash();; at++) {
    const uint32_t entry = slots[at & (object->slotCount - 1)];
    if (entry == kNoEntry) return nullptr;
    if (entries[entry].key.sameText(key)) return &entries[entry].value;
  }
}

const Value* Value::find(Text key) const {
  auto* object = block<ObjectBlock>();
  const ObjectEntry* entries = object->entries();
  if (object->slotCount == 0) {
    for (uint32_t i = 0; i < object->count; i++) {
      if (entries[i].key.asText() == key) return &entries[i].value;
    }
    return nullptr;
  }
  // `hash` of a string is `hashText` of its text.
  const uint32_t* slots = object->slots();
  for (uint32_t at = hashText(key);; at++) {
    const uint32_t entry = slots[at & (object->slotCount - 1)];
    if (entry == kNoEntry) return nullptr;
    if (entries[entry].key.asText() == key) return &entries[entry].value;
  }
}

bool Value::sameAs(const Value& other) const {
  if (type() != other.type()) return false;
  switch (type()) {
    case ValueType::kBoolean:
      return asBoolean() == other.asBoolean();
    case ValueType::kNumber:
      return asNumber() == other.asNumber();
    case ValueType::kString:
      return sameText(other);
    default:
      return isNull();
  }
}

// ------------------------------------------------------------------ ListBuilder

ListBuilder::ListBuilder(uint32_t capacity) : block_(nullptr), capacity_(capacity), failed_(false) {
  if (capacity <= kMaxItems) {
    void* memory = allocateMemory(sizeof(Value::ListBlock) + size_t{capacity} * sizeof(Value));
    if (memory != nullptr) block_ = new (memory) Value::ListBlock{1, 0, 1, capacity};
  }
  failed_ = block_ == nullptr;
}

ListBuilder::~ListBuilder() {
  // Makes the unfinished list an ordinary one, which then goes.
  if (block_ != nullptr) Value list(ValueType::kList, block_);
}

void ListBuilder::add(Value value) {
  if (failed_) return;
  if (value.isNone() || block_->count == capacity_ || value.nesting() >= kMaxNesting) {
    failed_ = true;
    return;
  }
  if (value.nesting() >= block_->nesting) block_->nesting = value.nesting() + 1;
  new (block_->items() + block_->count) Value(std::move(value));
  block_->count++;
}

Value ListBuilder::finish() {
  if (failed_) return Value();
  Value list(ValueType::kList, block_);
  block_ = nullptr;
  failed_ = true;
  return list;
}

// ------------------------------------------------------------------ ObjectBuilder

ObjectBuilder::~ObjectBuilder() {
  for (uint32_t i = 0; i < count_; i++) entries_[i].~ObjectEntry();
  releaseMemory(entries_, size_t{capacity_} * sizeof(ObjectEntry));
}

bool ObjectBuilder::grow() {
  const uint32_t capacity = capacity_ == 0 ? 4 : capacity_ * 2;
  if (capacity > kMaxItems) return false;
  void* memory = allocateMemory(size_t{capacity} * sizeof(ObjectEntry));
  if (memory == nullptr) return false;
  auto* entries = static_cast<ObjectEntry*>(memory);
  for (uint32_t i = 0; i < count_; i++) {
    new (entries + i) ObjectEntry(std::move(entries_[i]));
    entries_[i].~ObjectEntry();
  }
  releaseMemory(entries_, size_t{capacity_} * sizeof(ObjectEntry));
  entries_ = entries;
  capacity_ = capacity;
  if (!slots_.create(slotCountFor(capacity))) return false;
  const uint32_t slotCount = static_cast<uint32_t>(slots_.size());
  for (uint32_t& slot : slots_) slot = kNoEntry;
  for (uint32_t i = 0; slotCount > 0 && i < count_; i++) {
    addSlot(slots_.data(), slotCount, entries_[i].key.hash(), i);
  }
  return true;
}

void ObjectBuilder::set(Value key, Value value) {
  if (failed_) return;
  if (!key.isString() || value.isNone() || value.nesting() >= kMaxNesting) {
    failed_ = true;
    return;
  }
  const uint32_t slotCount = static_cast<uint32_t>(slots_.size());
  if (slotCount == 0) {
    for (uint32_t i = 0; i < count_; i++) {
      if (!entries_[i].key.sameText(key)) continue;
      entries_[i].value = std::move(value);
      return;
    }
  } else {
    for (uint32_t at = key.hash();; at++) {
      const uint32_t entry = slots_[at & (slotCount - 1)];
      if (entry == kNoEntry) break;
      if (!entries_[entry].key.sameText(key)) continue;
      entries_[entry].value = std::move(value);
      return;
    }
  }
  if (count_ == capacity_ && !grow()) {
    failed_ = true;
    return;
  }
  new (entries_ + count_) ObjectEntry{std::move(key), std::move(value)};
  if (slots_.size() > 0) {
    addSlot(slots_.data(), static_cast<uint32_t>(slots_.size()), entries_[count_].key.hash(),
            count_);
  }
  count_++;
}

Value ObjectBuilder::finish() {
  if (failed_) return Value();
  failed_ = true;

  // Keys that are whole numbers come first, by size.
  struct NumberedKey {
    uint32_t number;
    uint32_t entry;
  };
  Buffer<NumberedKey> numbered;
  uint32_t number;
  for (uint32_t i = 0; i < count_; i++) {
    if (isWholeNumberKey(entries_[i].key.asText(), &number) && !numbered.push({number, i})) {
      return Value();
    }
  }
  std::sort(numbered.data(), numbered.data() + numbered.size(),
            [](const NumberedKey& a, const NumberedKey& b) { return a.number < b.number; });

  const uint32_t slotCount = slotCountFor(count_);
  void* memory = allocateMemory(sizeof(Value::ObjectBlock) + size_t{count_} * sizeof(ObjectEntry) +
                                size_t{slotCount} * sizeof(uint32_t));
  if (memory == nullptr) return Value();
  auto* block = new (memory) Value::ObjectBlock{1, count_, 1, slotCount};
  uint32_t* slots = block->slots();
  for (uint32_t i = 0; i < slotCount; i++) slots[i] = kNoEntry;
  uint32_t added = 0;
  const auto add = [&](ObjectEntry& from) {
    if (from.value.nesting() >= block->nesting) block->nesting = from.value.nesting() + 1;
    auto* entry = new (block->entries() + added) ObjectEntry(std::move(from));
    if (slotCount > 0) addSlot(slots, slotCount, entry->key.hash(), added);
    added++;
  };
  for (size_t i = 0; i < numbered.size(); i++) add(entries_[numbered[i].entry]);
  for (uint32_t i = 0; added < count_; i++) {
    if (!entries_[i].key.isNone()) add(entries_[i]);
  }
  return Value(ValueType::kObject, block);
}

// ------------------------------------------------------------------ TextBuilder

TextBuilder::~TextBuilder() {
  if (data_ != small_) releaseMemory(data_, capacity_);
}

bool TextBuilder::move(size_t capacity, bool toWide) {
  const bool same = capacity <= capacity_;
  char* to = data_;
  if (!same) {
    to = static_cast<char*>(allocateMemory(capacity));
    if (to == nullptr) return false;
  }
  if (toWide && !wide_) {
    // From the end, because both may be the same place.
    auto* units = reinterpret_cast<char16_t*>(to);
    for (uint32_t i = length_; i > 0; i--) {
      units[i - 1] = static_cast<unsigned char>(data_[i - 1]);
    }
    wide_ = true;
  } else if (!same) {
    std::memcpy(to, data_, size_t{length_} * (wide_ ? 2 : 1));
  }
  if (!same) {
    if (data_ != small_) releaseMemory(data_, capacity_);
    data_ = to;
    capacity_ = capacity;
  }
  return true;
}

bool TextBuilder::reserve(uint32_t count) {
  if (failed_) return false;
  if (count > kMaxTextLength - length_) {
    failed_ = true;
    return false;
  }
  const size_t need = size_t{length_ + count} * (wide_ ? 2 : 1);
  if (need > capacity_ && !move(need > capacity_ * 2 ? need : capacity_ * 2, wide_)) failed_ = true;
  return !failed_;
}

bool TextBuilder::widen() {
  if (failed_) return false;
  const size_t need = size_t{length_} * 2;
  if (!wide_ && !move(need > capacity_ ? need * 2 : capacity_, true)) failed_ = true;
  return !failed_;
}

void TextBuilder::append(Text text) {
  if (!wide_ && !isAscii(text) && !widen()) return;
  if (!reserve(text.length()) || text.empty()) return;
  if (!wide_ && !text.wide()) {
    std::memcpy(data_ + length_, text.bytes(), text.length());
  } else if (wide_ && text.wide()) {
    std::memcpy(data_ + size_t{length_} * 2, text.units(), size_t{text.length()} * 2);
  } else if (wide_) {
    auto* units = reinterpret_cast<char16_t*>(data_) + length_;
    for (uint32_t i = 0; i < text.length(); i++) units[i] = text[i];
  } else {
    for (uint32_t i = 0; i < text.length(); i++) data_[length_ + i] = static_cast<char>(text[i]);
  }
  length_ += text.length();
}

void TextBuilder::append(char16_t unit) { append(Text(&unit, 1)); }

void TextBuilder::append(char32_t codePoint) {
  if (codePoint < 0x10000) {
    append(static_cast<char16_t>(codePoint));
    return;
  }
  const char16_t pair[2] = {static_cast<char16_t>(0xd800 + ((codePoint - 0x10000) >> 10)),
                            static_cast<char16_t>(0xdc00 + ((codePoint - 0x10000) & 0x3ff))};
  append(Text(pair, 2));
}

void TextBuilder::appendNumber(double x) {
  char digits[kMaxNumberText];
  append(Text(digits, writeNumber(x, digits)));
}

Text TextBuilder::text() const {
  return wide_ ? Text(reinterpret_cast<const char16_t*>(data_), length_) : Text(data_, length_);
}

Value TextBuilder::finish() const { return failed_ ? Value() : Value::string(text()); }

// ------------------------------------------------------------------ meaning of values

Text typeName(ValueType type) {
  switch (type) {
    case ValueType::kNumber:
      return "number";
    case ValueType::kString:
      return "string";
    case ValueType::kBoolean:
      return "boolean";
    case ValueType::kList:
      return "list";
    case ValueType::kObject:
      return "object";
    default:
      return "null";
  }
}

Value toText(const Value& value) {
  if (value.isString()) return value;
  if (value.isNumber()) {
    char digits[kMaxNumberText];
    return Value::string(Text(digits, writeNumber(value.asNumber(), digits)));
  }
  TextBuilder out;
  appendValue(out, value);
  return out.finish();
}

void appendValue(TextBuilder& out, const Value& value) {
  switch (value.type()) {
    case ValueType::kString:
      out.append(value.asText());
      break;
    case ValueType::kNumber:
      out.appendNumber(value.asNumber());
      break;
    case ValueType::kBoolean:
      out.append(value.asBoolean() ? Text("true") : Text("false"));
      break;
    case ValueType::kList:
    case ValueType::kObject:
      appendJson(out, value);
      break;
    default:
      break;
  }
}

namespace {

/** As `JSON.stringify` writes strings: half of a surrogate pair as an escape. */
void appendJsonText(TextBuilder& out, Text text) {
  static constexpr char kHex[] = "0123456789abcdef";
  const auto escape = [&](char16_t c) {
    const char code[6] = {'\\', 'u', kHex[c >> 12], kHex[(c >> 8) & 15], kHex[(c >> 4) & 15],
                          kHex[c & 15]};
    out.append(Text(code, 6));
  };
  out.append(Text("\""));
  for (uint32_t i = 0; i < text.length() && !out.failed(); i++) {
    const char16_t c = text[i];
    switch (c) {
      case '"':
        out.append(Text("\\\""));
        break;
      case '\\':
        out.append(Text("\\\\"));
        break;
      case '\b':
        out.append(Text("\\b"));
        break;
      case '\f':
        out.append(Text("\\f"));
        break;
      case '\n':
        out.append(Text("\\n"));
        break;
      case '\r':
        out.append(Text("\\r"));
        break;
      case '\t':
        out.append(Text("\\t"));
        break;
      default:
        if (c < 0x20) {
          escape(c);
        } else if (c >= 0xd800 && c <= 0xdfff) {
          if (codePointAt(text, i) > 0xffff) {
            out.append(text.slice(i, i + 2));
            i++;
          } else {
            escape(c);
          }
        } else {
          out.append(c);
        }
    }
  }
  out.append(Text("\""));
}

}  // namespace

void appendJson(TextBuilder& out, const Value& value) {
  switch (value.type()) {
    case ValueType::kString:
      appendJsonText(out, value.asText());
      break;
    case ValueType::kNumber:
      if (std::isfinite(value.asNumber())) out.appendNumber(value.asNumber());
      else out.append(Text("null"));
      break;
    case ValueType::kBoolean:
      appendValue(out, value);
      break;
    case ValueType::kList:
      out.append(Text("["));
      for (uint32_t i = 0; i < value.size() && !out.failed(); i++) {
        if (i > 0) out.append(Text(","));
        appendJson(out, value.item(i));
      }
      out.append(Text("]"));
      break;
    case ValueType::kObject:
      out.append(Text("{"));
      for (uint32_t i = 0; i < value.size() && !out.failed(); i++) {
        if (i > 0) out.append(Text(","));
        appendJsonText(out, value.entry(i).key.asText());
        out.append(Text(":"));
        appendJson(out, value.entry(i).value);
      }
      out.append(Text("}"));
      break;
    default:
      out.append(Text("null"));
  }
}

}  // namespace artz
