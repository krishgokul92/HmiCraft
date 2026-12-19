/** Reads packages (12) and refuses anything that could not be used safely. */
#include "artz/package.h"

#include <cmath>

#include "artz/hash.h"
#include "artz/message.h"

namespace artz {

namespace {

constexpr uint8_t kSignature[8] = {0x48, 0x43, 0x50, 0x4b, 0x0d, 0x0a, 0x1a, 0x0a};
constexpr size_t kHeaderBytes = 64;
constexpr size_t kEntryBytes = 32;
constexpr uint32_t kMaxSections = 65535;

/** The names of the section kinds, in the order of `SectionKind`. */
constexpr char kKindNames[kSectionKinds][5] = {"TEXT", "CODE", "DOCS", "MSGS", "ASET",
                                               "FONT", "PICT", "MODL", "LITE", "DATA"};
/** Kinds of which there is exactly one; they come first. */
constexpr int kSingleKinds = 5;

constexpr int kDocumentKinds = 6;
constexpr int kAssetKinds = 5;

uint32_t read32(const uint8_t* at) {
  uint32_t v;
  std::memcpy(&v, at, sizeof v);
  return v;
}

uint64_t read64(const uint8_t* at) {
  uint64_t v;
  std::memcpy(&v, at, sizeof v);
  return v;
}

/** Reads numbers from bytes. After a mistake, everything it gives is 0. */
class Reader {
 public:
  explicit Reader(const PackageSection& s) : at_(s.bytes), end_(s.bytes + s.size) {}

  bool ok() const { return ok_; }
  bool finished() const { return ok_ && at_ == end_; }
  size_t left() const { return static_cast<size_t>(end_ - at_); }
  const uint8_t* position() const { return at_; }
  bool fail() {
    ok_ = false;
    return false;
  }

  const uint8_t* take(size_t size) {
    if (!ok_ || size > left()) {
      ok_ = false;
      return nullptr;
    }
    const uint8_t* bytes = at_;
    at_ += size;
    return bytes;
  }
  uint8_t byte() {
    const uint8_t* b = take(1);
    return b == nullptr ? 0 : *b;
  }
  uint32_t number() {
    uint32_t value = 0;
    for (int shift = 0; shift < 35; shift += 7) {
      const uint8_t b = byte();
      // The fifth byte has room for four more bits only.
      if (shift == 28 && b > 0x0f) break;
      value |= static_cast<uint32_t>(b & 0x7f) << shift;
      if ((b & 0x80) == 0) return ok_ ? value : 0;
    }
    ok_ = false;
    return 0;
  }
  double real() {
    const uint8_t* b = take(8);
    double x = 0;
    if (b != nullptr) std::memcpy(&x, b, sizeof x);
    return x;
  }
  /** A number of things that take at least `bytes` each, so it can be trusted for memory. */
  uint32_t count(size_t bytes = 1) {
    const uint32_t n = number();
    if (n > left() / bytes) ok_ = false;
    return ok_ ? n : 0;
  }
  /** A number below `limit`. */
  uint32_t index(uint32_t limit) {
    const uint32_t n = number();
    if (n >= limit) ok_ = false;
    return ok_ ? n : 0;
  }

 private:
  const uint8_t* at_;
  const uint8_t* end_;
  bool ok_ = true;
};

}  // namespace

const char* packageErrorText(PackageError error) {
  switch (error) {
    case PackageError::kNone:
      return "no error";
    case PackageError::kNotAPackage:
      return "not a package";
    case PackageError::kWrongVersion:
      return "a package for another version of the engine";
    case PackageError::kDamaged:
      return "a damaged package";
    case PackageError::kNotAligned:
      return "the package does not start at a multiple of 16 bytes";
    case PackageError::kNoMemory:
      return "not enough memory";
  }
  return "";
}

/** Fills a `Package` while it checks its bytes. */
class PackageReader {
 public:
  PackageReader(Package& out, const uint8_t* bytes, size_t size)
      : out_(out), bytes_(bytes), size_(size) {}

  PackageError read() {
    PackageError e = table();
    if (e != PackageError::kNone) return e;
    for (int k = 0; k < kSingleKinds; k++) {
      if (out_.sections_[k].size() != 1) return PackageError::kDamaged;
      if (!Package::intact(out_.sections_[k][0])) return PackageError::kDamaged;
    }
    if (!texts()) return PackageError::kDamaged;
    const PackageSection& code = single(SectionKind::kCode);
    switch (out_.expressions_.load(code.bytes, code.size)) {
      case ExprLoad::kOk:
        break;
      case ExprLoad::kNoMemory:
        return PackageError::kNoMemory;
      default:
        return PackageError::kDamaged;
    }
    for (bool (PackageReader::*part)() :
         {&PackageReader::documents, &PackageReader::messages, &PackageReader::assets}) {
      if (!(this->*part)()) {
        return noMemory_ ? PackageError::kNoMemory : PackageError::kDamaged;
      }
    }
    return PackageError::kNone;
  }

 private:
  const PackageSection& single(SectionKind kind) const {
    return out_.sections_[static_cast<int>(kind)][0];
  }

  template <class T>
  bool create(Array<T>& array, size_t size) {
    if (array.create(size)) return true;
    noMemory_ = true;
    return false;
  }

  /** The header and the list of sections (12.2). */
  PackageError table() {
    if (size_ < sizeof kSignature || std::memcmp(bytes_, kSignature, sizeof kSignature) != 0) {
      return PackageError::kNotAPackage;
    }
    if (size_ < kHeaderBytes) return PackageError::kDamaged;
    if (read32(bytes_ + 8) != kPackageVersion) return PackageError::kWrongVersion;
    const uint32_t count = read32(bytes_ + 24);
    if (hash64(bytes_, 56) != read64(bytes_ + 56) || read64(bytes_ + 16) != size_ ||
        read32(bytes_ + 12) != 0 || read32(bytes_ + 28) != 0 || read64(bytes_ + 40) != 0 ||
        read64(bytes_ + 48) != 0 || count > kMaxSections ||
        count > (size_ - kHeaderBytes) / kEntryBytes) {
      return PackageError::kDamaged;
    }
    const uint8_t* entries = bytes_ + kHeaderBytes;
    if (hash64(entries, count * kEntryBytes) != read64(bytes_ + 32)) return PackageError::kDamaged;

    uint32_t counts[kSectionKinds] = {};
    for (uint32_t i = 0; i < count; i++) {
      const int kind = kindOf(entries + i * kEntryBytes);
      // Within a kind, the sections are numbered in their order.
      if (kind < 0 || read32(entries + i * kEntryBytes + 4) != counts[kind]) {
        return PackageError::kDamaged;
      }
      counts[kind]++;
    }
    for (int k = 0; k < kSectionKinds; k++) {
      if (!out_.sections_[k].create(counts[k])) return PackageError::kNoMemory;
    }
    size_t end = kHeaderBytes + count * kEntryBytes;
    for (uint32_t i = 0; i < count; i++) {
      const uint8_t* entry = entries + i * kEntryBytes;
      const uint64_t offset = read64(entry + 8);
      const uint64_t bytes = read64(entry + 16);
      const size_t start = (end + kPackageAlignment - 1) / kPackageAlignment * kPackageAlignment;
      if (offset != start || offset > size_ || bytes > size_ - offset) return PackageError::kDamaged;
      if (!zeros(end, start)) return PackageError::kDamaged;
      PackageSection& s = out_.sections_[kindOf(entry)][read32(entry + 4)];
      s.bytes = bytes_ + offset;
      s.size = static_cast<size_t>(bytes);
      s.hash = read64(entry + 24);
      end = start + s.size;
    }
    return end == size_ ? PackageError::kNone : PackageError::kDamaged;
  }

  static int kindOf(const uint8_t* entry) {
    for (int k = 0; k < kSectionKinds; k++) {
      if (std::memcmp(entry, kKindNames[k], 4) == 0) return k;
    }
    return -1;
  }

  bool zeros(size_t from, size_t to) const {
    for (size_t i = from; i < to; i++) {
      if (bytes_[i] != 0) return false;
    }
    return true;
  }

  /** 12.3 */
  bool texts() {
    const PackageSection& s = single(SectionKind::kTexts);
    if (s.size < 4) return false;
    const uint32_t count = read32(s.bytes);
    if (count > (s.size - 4) / 8) return false;
    const size_t body = 4 + static_cast<size_t>(count) * 8;
    for (uint32_t i = 0; i < count; i++) {
      const size_t offset = read32(s.bytes + 4 + static_cast<size_t>(i) * 8);
      const uint32_t head = read32(s.bytes + 8 + static_cast<size_t>(i) * 8);
      const uint32_t length = head >> 1;
      const bool wide = (head & 1) != 0;
      const size_t size = wide ? static_cast<size_t>(length) * 2 : length;
      if (length > kMaxTextLength || offset > s.size - body || size > s.size - body - offset ||
          (wide && offset % 2 != 0)) {
        return false;
      }
      for (size_t k = 0; !wide && k < size; k++) {
        if (s.bytes[body + offset + k] >= 0x80) return false;
      }
    }
    out_.textTable_ = s.bytes;
    out_.textCount_ = count;
    return true;
  }

  void expression(Reader& r) {
    const uint32_t reference = r.number();
    if (reference != 0) {
      if (reference > out_.expressions_.programCount()) r.fail();
      return;
    }
    r.index(out_.textCount_);
    r.index(out_.textCount_);
    const uint32_t start = r.number();
    if (r.number() < start) r.fail();
  }

  void fields(Reader& r, int depth) {
    const uint32_t count = r.count(2);
    for (uint32_t i = 0; i < count && r.ok(); i++) {
      r.index(out_.textCount_);
      value(r, depth + 1);
    }
  }

  /** 12.5 */
  void value(Reader& r, int depth) {
    if (depth > kMaxPackedNesting) {
      r.fail();
      return;
    }
    switch (static_cast<PackedTag>(r.byte())) {
      case PackedTag::kNull:
      case PackedTag::kFalse:
      case PackedTag::kTrue:
        break;
      case PackedTag::kWhole:
        r.number();
        break;
      case PackedTag::kNumber:
        // JSON has no other numbers.
        if (!std::isfinite(r.real())) r.fail();
        break;
      case PackedTag::kText:
      case PackedTag::kToken:
        r.index(out_.textCount_);
        break;
      case PackedTag::kList: {
        const uint32_t count = r.count();
        for (uint32_t i = 0; i < count && r.ok(); i++) value(r, depth + 1);
        break;
      }
      case PackedTag::kObject:
        fields(r, depth);
        break;
      case PackedTag::kExpression:
        expression(r);
        break;
      case PackedTag::kBinding:
        expression(r);
        fields(r, depth);
        break;
      case PackedTag::kLocalized:
        r.index(out_.textCount_);
        fields(r, depth);
        break;
      default:
        r.fail();
    }
  }

  bool documents() {
    Reader r(single(SectionKind::kDocuments));
    const uint32_t count = r.count(3);
    if (count == 0 || !create(out_.documents_, count)) return false;
    for (uint32_t i = 0; i < count; i++) {
      PackageDocument& d = out_.documents_[i];
      const uint8_t kind = r.byte();
      // The project is the first document, and there is only one.
      if (kind >= kDocumentKinds || (kind == 0) != (i == 0)) return false;
      d.kind = static_cast<DocumentKind>(kind);
      const uint32_t size = r.count();
      if (!r.ok()) return false;
      const uint8_t* start = r.position();
      d.value = PackedCursor(start);
      d.size = size;
      value(r, 0);
      if (!r.ok() || static_cast<size_t>(r.position() - start) != size) return false;
    }
    return r.finished();
  }

  /** 12.6 */
  void message(Reader& r, int depth) {
    if (depth > kMaxPluralNesting) {
      r.fail();
      return;
    }
    const uint32_t count = r.count();
    for (uint32_t i = 0; i < count && r.ok(); i++) {
      switch (static_cast<PackedPart>(r.byte())) {
        case PackedPart::kText:
          r.index(out_.textCount_);
          break;
        case PackedPart::kPlaceholder:
          r.index(out_.textCount_);
          r.index(out_.textCount_);
          break;
        case PackedPart::kPlural: {
          r.index(out_.textCount_);
          r.index(out_.textCount_);
          if (!std::isfinite(r.real())) r.fail();
          const uint32_t cases = r.count(2);
          bool hasOther = false;
          for (uint32_t k = 0; k < cases && r.ok(); k++) {
            const uint8_t which = r.byte();
            if (which > kExactCase) r.fail();
            if (which == kExactCase && !std::isfinite(r.real())) r.fail();
            hasOther = hasOther || which == static_cast<uint8_t>(PluralCategory::kOther);
            message(r, depth + 1);
          }
          if (!hasOther) r.fail();
          break;
        }
        case PackedPart::kPound:
          break;
        default:
          r.fail();
      }
    }
  }

  bool messages() {
    // Twice over the section: to count, then to fill.
    uint32_t total = 0;
    uint32_t slots = 0;
    uint32_t languages = 0;
    for (const bool fill : {false, true}) {
      Reader r(single(SectionKind::kMessages));
      languages = r.count(2);
      if (fill && (!create(out_.languages_, languages) || !create(out_.messages_, total) ||
                   !create(out_.slots_, slots))) {
        return false;
      }
      total = slots = 0;
      for (uint32_t l = 0; l < languages && r.ok(); l++) {
        Package::Language language;
        language.code = r.index(out_.textCount_);
        language.count = r.count(3);
        language.first = total;
        uint32_t room = 4;
        while (room < language.count * 2) room *= 2;
        language.firstSlot = slots;
        language.slotMask = room - 1;
        total += language.count;
        slots += room;
        if (fill) {
          language.rule = resolvePluralRule(out_.text(language.code));
          out_.languages_[l] = language;
        }
        for (uint32_t i = 0; i < language.count && r.ok(); i++) {
          Package::Message m;
          m.key = r.index(out_.textCount_);
          m.problem = r.index(out_.textCount_ + 1);
          m.parts = PackedCursor(r.position());
          message(r, 0);
          if (fill) {
            out_.messages_[language.first + i] = m;
            remember(language, m.key, language.first + i);
          }
        }
      }
      if (!r.finished()) return false;
    }
    return true;
  }

  /** Puts a message into the table of its language. The first one of equal keys stays. */
  void remember(const Package::Language& language, uint32_t key, uint32_t number) {
    const Text text = out_.text(key);
    for (uint32_t i = hashText(text);; i++) {
      uint32_t& slot = out_.slots_[language.firstSlot + (i & language.slotMask)];
      if (slot == 0) {
        slot = number + 1;
        return;
      }
      if (out_.text(out_.messages_[slot - 1].key) == text) return;
    }
  }

  /** 12.7 */
  bool assets() {
    Reader r(single(SectionKind::kAssets));
    const uint32_t count = r.count(4);
    if (!create(out_.assets_, count)) return false;
    for (uint32_t i = 0; i < count && r.ok(); i++) {
      PackageAsset& a = out_.assets_[i];
      a.id = r.index(out_.textCount_);
      const uint8_t kind = r.byte();
      if (kind >= kAssetKinds) return false;
      a.kind = static_cast<AssetKind>(kind);
      a.sectionCount = r.count();
      a.sections = PackedCursor(r.position());
      if (a.sectionCount > 1 && a.kind != AssetKind::kModel) return false;
      for (uint32_t s = 0; s < a.sectionCount && r.ok(); s++) {
        r.index(out_.sectionCount(sectionKindOf(a.kind, s)));
      }
      a.settings = PackedCursor(r.position());
      value(r, 0);
    }
    return r.finished();
  }

  /** The kind of the `s`-th section of an asset. */
  static SectionKind sectionKindOf(AssetKind kind, uint32_t s) {
    switch (kind) {
      case AssetKind::kImage:
        return SectionKind::kPicture;
      case AssetKind::kFont:
        return SectionKind::kFont;
      case AssetKind::kModel:
        return s == 0 ? SectionKind::kModel : SectionKind::kPicture;
      case AssetKind::kEnvironment:
        return SectionKind::kLight;
      case AssetKind::kData:
        break;
    }
    return SectionKind::kData;
  }

  Package& out_;
  const uint8_t* bytes_;
  size_t size_;
  bool noMemory_ = false;
};

PackageError Package::open(const uint8_t* bytes, size_t size) {
  if (reinterpret_cast<uintptr_t>(bytes) % kPackageAlignment != 0) return PackageError::kNotAligned;
  return PackageReader(*this, bytes, size).read();
}

Text Package::text(uint32_t number) const {
  const uint8_t* entry = textTable_ + 4 + static_cast<size_t>(number) * 8;
  const uint8_t* body = textTable_ + 4 + static_cast<size_t>(textCount_) * 8;
  const uint8_t* at = body + read32(entry);
  const uint32_t head = read32(entry + 4);
  if ((head & 1) == 0) return Text(reinterpret_cast<const char*>(at), head >> 1);
  return Text(reinterpret_cast<const char16_t*>(at), head >> 1);
}

const Package::Message* Package::findMessage(uint32_t language, Text key) const {
  const Language& l = languages_[language];
  for (uint32_t i = hashText(key);; i++) {
    const uint32_t slot = slots_[l.firstSlot + (i & l.slotMask)];
    if (slot == 0) return nullptr;
    const Message& m = messages_[slot - 1];
    if (text(m.key) == key) return &m;
  }
}

bool Package::intact(const PackageSection& section) {
  return hash64(section.bytes, section.size) == section.hash;
}

PackageError Package::data(uint32_t number, PackageData* out) const {
  const PackageSection& s = section(SectionKind::kData, number);
  if (!intact(s) || s.size < 8) return PackageError::kDamaged;
  const uint32_t rows = read32(s.bytes);
  const uint32_t columns = read32(s.bytes + 4);
  // Row and column numbers are below 2^32, so nothing overflows in 64 bits before it is compared.
  const uint64_t names = static_cast<uint64_t>(columns) * 8;
  if (names > s.size - 8) return PackageError::kDamaged;
  const uint64_t left = s.size - 8 - names;
  if (left % 8 != 0 || (columns == 0 ? left != 0 : left / 8 / columns != rows) ||
      static_cast<uint64_t>(rows) * columns * 8 != left) {
    return PackageError::kDamaged;
  }
  for (uint32_t c = 0; c < columns; c++) {
    const uint8_t* entry = s.bytes + 8 + static_cast<size_t>(c) * 8;
    if (read32(entry) >= textCount_ || read32(entry + 4) != 0) return PackageError::kDamaged;
  }
  out->rows = rows;
  out->columns = columns;
  // Sections start at a multiple of 16, so the numbers lie where the processor wants them.
  out->names = reinterpret_cast<const uint32_t*>(s.bytes + 8);
  out->values = reinterpret_cast<const double*>(s.bytes + 8 + names);
  return PackageError::kNone;
}

}  // namespace artz
