/**
 * Opens a package (12): one file with everything a project needs. The bytes stay where they are,
 * for example in a mapped file, and must outlive the package.
 */
#pragma once

#include "artz/expr.h"
#include "artz/memory.h"
#include "artz/packed.h"

namespace artz {

/** Version of the format that this engine reads. */
constexpr uint32_t kPackageVersion = 1;
/** Where the bytes of a package must start: a multiple of this. */
constexpr size_t kPackageAlignment = 16;
/** Values nest at most this deep. */
constexpr int kMaxPackedNesting = 200;

enum class PackageError : uint8_t {
  kNone,
  /** Something else than a package. */
  kNotAPackage,
  /** Made by another version of the deploy tool. */
  kWrongVersion,
  /** Cut off or changed. */
  kDamaged,
  /** The bytes do not start at a multiple of `kPackageAlignment`. */
  kNotAligned,
  kNoMemory
};

/** A short text for logs. */
const char* packageErrorText(PackageError error);

enum class SectionKind : uint8_t {
  kTexts,
  kCode,
  kDocuments,
  kMessages,
  kAssets,
  kFont,
  kPicture,
  kModel,
  kLight,
  kData
};
constexpr int kSectionKinds = 10;

struct PackageSection {
  const uint8_t* bytes = nullptr;
  size_t size = 0;
  uint64_t hash = 0;
};

enum class DocumentKind : uint8_t { kProject, kScreen, kComponent, kScene3D, kTokens, kData };

struct PackageDocument {
  DocumentKind kind = DocumentKind::kProject;
  /** At the value of the document. */
  PackedCursor value;
  /** The size of the value in bytes. */
  uint32_t size = 0;
};

enum class AssetKind : uint8_t { kImage, kFont, kModel, kEnvironment, kData };

struct PackageAsset {
  /** Number of the text of its id. */
  uint32_t id = 0;
  AssetKind kind = AssetKind::kImage;
  /**
   * Numbers of its sections, within the kind that belongs to the asset. A model has its model
   * first and then its pictures. 0: the file could not be packed.
   */
  uint32_t sectionCount = 0;
  PackedCursor sections;
  /** At the value with its settings. */
  PackedCursor settings;
};

/** A table of recorded data (12.12). The numbers lie in the package, column by column. */
struct PackageData {
  uint32_t rows = 0;
  uint32_t columns = 0;
  /** Two numbers per column; the first is that of the text of its name. */
  const uint32_t* names = nullptr;
  const double* values = nullptr;

  uint32_t columnName(uint32_t column) const { return names[column * 2]; }
  const double* column(uint32_t column) const {
    return values + static_cast<size_t>(column) * rows;
  }
};

class Package {
 public:
  /**
   * Reads the tables and checks everything but the large sections (fonts, pictures, models, light,
   * data), which are checked when they are first used.
   */
  PackageError open(const uint8_t* bytes, size_t size);

  uint32_t textCount() const { return textCount_; }
  Text text(uint32_t number) const;

  const ExprModule& expressions() const { return expressions_; }

  uint32_t documentCount() const { return static_cast<uint32_t>(documents_.size()); }
  const PackageDocument& document(uint32_t i) const { return documents_[i]; }

  uint32_t languageCount() const { return static_cast<uint32_t>(languages_.size()); }
  /** The code of a language, e.g. "de-DE". */
  Text languageCode(uint32_t language) const { return text(languages_[language].code); }
  PluralRule pluralRule(uint32_t language) const { return languages_[language].rule; }
  struct Message {
    /** Number of the text of its key. */
    uint32_t key = 0;
    /** 0, or the number of a text plus 1: what is wrong with its plural block. */
    uint32_t problem = 0;
    PackedCursor parts;
  };
  uint32_t messageCount(uint32_t language) const { return languages_[language].count; }
  const Message& message(uint32_t language, uint32_t i) const {
    return messages_[languages_[language].first + i];
  }
  /** The message of a key, or null when the language does not have it. */
  const Message* findMessage(uint32_t language, Text key) const;

  uint32_t assetCount() const { return static_cast<uint32_t>(assets_.size()); }
  const PackageAsset& asset(uint32_t i) const { return assets_[i]; }

  uint32_t sectionCount(SectionKind kind) const {
    return static_cast<uint32_t>(sections_[static_cast<int>(kind)].size());
  }
  const PackageSection& section(SectionKind kind, uint32_t number) const {
    return sections_[static_cast<int>(kind)][number];
  }
  /** Whether the bytes of a section are still those that were written. Reads all of them. */
  static bool intact(const PackageSection& section);

  /** Reads a section with recorded data. */
  PackageError data(uint32_t number, PackageData* out) const;

 private:
  friend class PackageReader;

  struct Language {
    uint32_t code = 0;
    PluralRule rule = PluralRule::kOther;
    uint32_t first = 0;
    uint32_t count = 0;
    /** Its part of `slots_`, a power of two long. */
    uint32_t firstSlot = 0;
    uint32_t slotMask = 0;
  };

  const uint8_t* textTable_ = nullptr;
  uint32_t textCount_ = 0;
  ExprModule expressions_;
  Array<PackageSection> sections_[kSectionKinds];
  Array<PackageDocument> documents_;
  Array<Language> languages_;
  Array<Message> messages_;
  /** Message number plus 1 by the hash of its key; 0: free. */
  Array<uint32_t> slots_;
  Array<PackageAsset> assets_;
};

}  // namespace artz
