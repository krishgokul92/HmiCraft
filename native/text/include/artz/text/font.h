#pragma once
/**
 * Fonts: variable and static TrueType/OpenType files, one face per setting of their axes.
 *
 * Shaping is HarfBuzz with its own OpenType functions; FreeType only turns outlines into pixels.
 * Nothing is hinted, so letters keep their shape and place at every size and on every system.
 */
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

struct hb_font_t;
struct FT_FaceRec_;
struct FT_LibraryRec_;

namespace artz::text {

/** Everything that selects a font and sets its size. */
struct FontSpec {
  std::string family;
  double size = 16;
  int weight = 400;
  bool italic = false;
  double letterSpacing = 0;
  /** Every digit takes the width of the widest one. */
  bool tabular = false;
  /** Families to try for characters `family` lacks, in order. */
  std::vector<std::string> fallback;
};

/** One font file at one setting of its axes. */
class Face {
 public:
  ~Face();
  Face(const Face&) = delete;
  Face& operator=(const Face&) = delete;

  hb_font_t* shaper() const { return shaper_; }
  FT_FaceRec_* outlines() const { return outlines_; }
  int unitsPerEm() const { return unitsPerEm_; }
  /** The file has no italic: letters are slanted when drawn and measured. */
  bool slanted() const { return slanted_; }
  bool hasGlyph(char32_t c) const;
  /** A small number that is different for every face (key of the glyph store). */
  uint32_t id() const { return id_; }

 private:
  friend class FontLibrary;
  Face() = default;
  hb_font_t* shaper_ = nullptr;
  FT_FaceRec_* outlines_ = nullptr;
  int unitsPerEm_ = 1000;
  bool slanted_ = false;
  uint32_t id_ = 0;
};

/** x' = x + kSlant · y for fonts without an italic. */
inline constexpr double kSlant = 0.25;

/** The fonts of a project. The bytes given to `add` must outlive the library. */
class FontLibrary {
 public:
  FontLibrary();
  ~FontLibrary();
  FontLibrary(const FontLibrary&) = delete;
  FontLibrary& operator=(const FontLibrary&) = delete;

  /** Adds a font file. False if it cannot be read. */
  bool add(std::string_view family, const uint8_t* data, size_t size, bool italic = false);

  /** The family used when a text names none, or one that is missing. */
  void setDefaultFamily(std::string_view family) { defaultFamily_ = family; }

  /**
   * Faces for a spec, in the order they are tried per character: its family, its fallbacks, the
   * default family. Variable fonts get the weight, and the optical size that fits the text size.
   */
  const std::vector<const Face*>& faces(const FontSpec& spec);

 private:
  struct File;
  struct FaceKey;
  struct Chain;
  const Face* face(File& file, double size, int weight, bool italic);

  FT_LibraryRec_* freetype_ = nullptr;
  std::vector<std::unique_ptr<File>> files_;
  std::vector<std::unique_ptr<Chain>> chains_;
  std::string defaultFamily_;
  uint32_t nextId_ = 1;
};

}  // namespace artz::text
