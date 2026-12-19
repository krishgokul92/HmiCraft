/**
 * The documents of a package as values (`packages/runtime-core/src/bundle-index.ts`). Expressions
 * become `{"$bind": n, …}` and `{"$expression": n}` with the number of their program; a broken
 * expression has a negative number, `-1 - i` for `broken[i]`.
 */
#pragma once
#include <string>
#include <unordered_map>
#include <vector>

#include "artz/package.h"
#include "artz/value.h"

namespace artz::logic {

enum class DocKindOf : uint8_t { kNone, kScreen, kComponent, kScene };

struct BrokenExpression {
  std::string code;
  std::string message;
  uint32_t start = 0;
  uint32_t end = 0;
};

class Bundle {
 public:
  /**
   * Reads every document of an open package, which must outlive the bundle. With `previous`, a
   * bundle of an earlier package of the same packer (live changes): documents whose bytes did not
   * change keep their values (the same, `identical`), and broken expressions keep their numbers.
   */
  bool read(const Package& package, std::string* error, const Bundle* previous = nullptr);

  const Package& package() const { return *package_; }
  const Value& project() const { return project_; }
  /** A document by id, or null. */
  const Value* get(const std::string& id) const;
  /** Gives a document a changed value (`Player::patchDoc`); false if there is no such one. */
  bool replace(const std::string& id, Value value);
  DocKindOf kindOf(const std::string& id) const;
  /** The data documents, in package order. */
  const std::vector<Value>& dataDocs() const { return dataDocs_; }
  /** The `tokens` object of the tokens document, or an empty object. */
  const Value& tokens() const { return tokens_; }
  const std::vector<BrokenExpression>& broken() const { return broken_; }
  /** A string field of the project, or "". */
  std::string projectString(const char* key) const;
  /** A list of strings of the project. */
  std::vector<std::string> projectList(const char* key) const;
  /** The number of the language of a locale in the package, or -1. */
  int language(const std::string& code) const;

 private:
  Value read(PackedCursor& at, int depth);
  Value fields(PackedCursor& at, int depth, ObjectBuilder& into);

  const Package* package_ = nullptr;
  Value project_;
  Value tokens_;
  std::unordered_map<std::string, Value> docs_;
  std::unordered_map<std::string, DocKindOf> kinds_;
  std::vector<Value> dataDocs_;
  std::vector<BrokenExpression> broken_;
  /** Each document's value by the hash of its bytes, for the next package's `read`. */
  struct Known {
    uint32_t size = 0;
    DocumentKind kind = DocumentKind::kProject;
    Value value;
  };
  std::unordered_map<uint64_t, Known> known_;
  bool damaged_ = false;
};

}  // namespace artz::logic
