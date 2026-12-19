#include "bundle.h"

#include "artz/hash.h"

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

Value expressionRef(const PackedExpression& e, const Package& p,
                    std::vector<BrokenExpression>& broken) {
  if (!e.broken) return Value::number(e.program);
  BrokenExpression b;
  b.code = utf8(p.text(e.code));
  b.message = utf8(p.text(e.message));
  b.start = e.start;
  b.end = e.end;
  broken.push_back(b);
  return Value::number(-static_cast<double>(broken.size()));
}

}  // namespace

Value Bundle::fields(PackedCursor& at, int depth, ObjectBuilder& into) {
  for (uint32_t n = at.number(); n > 0; n--) {
    Value key = Value::string(package_->text(at.number()));
    into.set(std::move(key), read(at, depth + 1));
  }
  return Value();
}

Value Bundle::read(PackedCursor& at, int depth) {
  if (depth > kMaxPackedNesting) {
    damaged_ = true;
    return Value::null();
  }
  switch (at.tag()) {
    case PackedTag::kNull:
      return Value::null();
    case PackedTag::kFalse:
      return Value::boolean(false);
    case PackedTag::kTrue:
      return Value::boolean(true);
    case PackedTag::kWhole:
      return Value::number(at.signedNumber());
    case PackedTag::kNumber:
      return Value::number(at.real());
    case PackedTag::kText:
      return Value::string(package_->text(at.number()));
    case PackedTag::kList: {
      const uint32_t count = at.number();
      ListBuilder b(count);
      for (uint32_t i = 0; i < count; i++) b.add(read(at, depth + 1));
      return b.finish();
    }
    case PackedTag::kObject: {
      ObjectBuilder b;
      fields(at, depth, b);
      return b.finish();
    }
    case PackedTag::kExpression: {
      ObjectBuilder b;
      b.set(text("$expression"), expressionRef(at.expression(), *package_, broken_));
      return b.finish();
    }
    case PackedTag::kBinding: {
      ObjectBuilder b;
      b.set(text("$bind"), expressionRef(at.expression(), *package_, broken_));
      fields(at, depth, b);
      return b.finish();
    }
    case PackedTag::kToken: {
      ObjectBuilder b;
      b.set(text("$token"), Value::string(package_->text(at.number())));
      return b.finish();
    }
    case PackedTag::kLocalized: {
      ObjectBuilder b;
      b.set(text("$t"), Value::string(package_->text(at.number())));
      ObjectBuilder args;
      fields(at, depth, args);
      b.set(text("args"), args.finish());
      return b.finish();
    }
  }
  damaged_ = true;
  return Value::null();
}

bool Bundle::read(const Package& package, std::string* error, const Bundle* previous) {
  package_ = &package;
  ObjectBuilder empty;
  tokens_ = empty.finish();
  project_ = tokens_;
  if (previous != nullptr) broken_ = previous->broken_;
  for (uint32_t i = 0; i < package.documentCount(); i++) {
    const PackageDocument& d = package.document(i);
    const uint64_t key = hash64(d.value.position(), d.size);
    Value doc;
    const Known* same = nullptr;
    if (previous != nullptr) {
      const auto it = previous->known_.find(key);
      if (it != previous->known_.end() && it->second.size == d.size && it->second.kind == d.kind) {
        same = &it->second;
      }
    }
    if (same != nullptr) {
      doc = same->value;
    } else {
      PackedCursor at = d.value;
      doc = read(at, 0);
    }
    known_[key] = Known{d.size, d.kind, doc};
    const std::string id = stringField(doc, "id");
    switch (d.kind) {
      case DocumentKind::kProject:
        project_ = doc;
        break;
      case DocumentKind::kTokens:
        if (const Value* t = field(doc, "tokens"); t != nullptr && t->isObject()) tokens_ = *t;
        break;
      case DocumentKind::kData:
        dataDocs_.push_back(doc);
        break;
      case DocumentKind::kScreen:
        kinds_[id] = DocKindOf::kScreen;
        break;
      case DocumentKind::kComponent:
        kinds_[id] = DocKindOf::kComponent;
        break;
      case DocumentKind::kScene3D:
        kinds_[id] = DocKindOf::kScene;
        break;
    }
    if (!id.empty()) docs_[id] = doc;
  }
  if (damaged_ && error != nullptr) *error = "a document nests too deep";
  return !damaged_;
}

const Value* Bundle::get(const std::string& id) const {
  const auto it = docs_.find(id);
  return it == docs_.end() ? nullptr : &it->second;
}

bool Bundle::replace(const std::string& id, Value value) {
  const auto it = docs_.find(id);
  if (it == docs_.end()) return false;
  it->second = std::move(value);
  return true;
}

DocKindOf Bundle::kindOf(const std::string& id) const {
  const auto it = kinds_.find(id);
  return it == kinds_.end() ? DocKindOf::kNone : it->second;
}

std::string Bundle::projectString(const char* key) const { return stringField(project_, key); }

std::vector<std::string> Bundle::projectList(const char* key) const {
  std::vector<std::string> out;
  const Value* list = field(project_, key);
  if (list == nullptr || !list->isList()) return out;
  for (uint32_t i = 0; i < list->size(); i++) {
    if (list->item(i).isString()) out.push_back(utf8(list->item(i)));
  }
  return out;
}

int Bundle::language(const std::string& code) const {
  for (uint32_t i = 0; i < package_->languageCount(); i++) {
    if (utf8(package_->languageCode(i)) == code) return static_cast<int>(i);
  }
  return -1;
}

}  // namespace artz::logic
