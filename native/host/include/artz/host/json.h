#pragma once
/**
 * Values as the logic sends them to the drawing: what JSON can hold. The editor writes them in a
 * small binary form (`readJson`), the same as the recordings of `native/tools/record.ts`.
 */
#include <cstddef>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

namespace artz::host {

struct Json {
  /** `kAbsent`: a prop that is no longer set (only in the changes of the editor). */
  enum Kind { kNull, kBool, kNumber, kString, kList, kObject, kAbsent } kind = kNull;
  bool boolean = false;
  double number = 0;
  std::string string;
  std::vector<Json> list;
  std::vector<std::pair<std::string, Json>> object;

  bool isNull() const { return kind == kNull; }
  /** A field, or null. */
  const Json& operator[](const char* key) const;
  bool has(const char* key) const;
  double num(double fallback = 0) const { return kind == kNumber ? number : fallback; }
  bool flag(bool fallback = false) const { return kind == kBool ? boolean : fallback; }
  std::string str(const char* fallback = "") const { return kind == kString ? string : fallback; }
};

/**
 * Reads values: a count of texts (u32), each as its length (u32) and UTF-8 bytes, then one value.
 * A value is a tag byte: 0 null, 1 false, 2 true, 3 a number (f64), 4 a text (its number, u32),
 * 5 a list (count, values), 6 an object (count, then the number of the key and the value), 7 a
 * prop that is no longer set. All
 * numbers are little-endian. `at` moves past what was read; damaged input gives null and `ok`
 * false, never a crash.
 */
class JsonReader {
 public:
  JsonReader(const uint8_t* bytes, size_t size) : bytes_(bytes), size_(size) {}
  /** The texts, then the value. */
  Json read();
  bool ok() const { return ok_; }
  size_t at() const { return at_; }
  void seek(size_t at) { at_ = at; }
  /** Only the texts. */
  void readTexts();
  /** Only a value, after `readTexts`. */
  Json value(int depth = 0);
  uint32_t u32();

 private:
  bool take(size_t n);
  const uint8_t* bytes_;
  size_t size_;
  size_t at_ = 0;
  bool ok_ = true;
  std::vector<std::string> texts_;
};

}  // namespace artz::host
