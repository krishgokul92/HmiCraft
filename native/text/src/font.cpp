#include "artz/text/font.h"

#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_MULTIPLE_MASTERS_H

#include <hb-ot.h>
#include <hb.h>

#include <algorithm>
#include <cmath>

namespace artz::text {

namespace {

constexpr hb_tag_t kWeight = HB_TAG('w', 'g', 'h', 't');
constexpr hb_tag_t kOpticalSize = HB_TAG('o', 'p', 's', 'z');

/** Finer than font units, so that adjusted kerning is not rounded. */
constexpr int kShaperScale = 64;

/** The specs whose faces the library keeps, more than the texts of a screen use. */
constexpr size_t kMostChains = 128;

}  // namespace

Face::~Face() {
  if (shaper_ != nullptr) hb_font_destroy(shaper_);
  if (outlines_ != nullptr) FT_Done_Face(outlines_);
}

bool Face::hasGlyph(char32_t c) const {
  hb_codepoint_t glyph = 0;
  return hb_font_get_nominal_glyph(shaper_, c, &glyph) != 0;
}

struct FontLibrary::FaceKey {
  double size;
  int weight;
  bool slanted;
  std::weak_ptr<const Face> face;
};

struct FontLibrary::File {
  std::string family;
  const uint8_t* data = nullptr;
  size_t bytes = 0;
  bool italic = false;
  hb_face_t* face = nullptr;
  std::vector<hb_ot_var_axis_info_t> axes;
  std::vector<FaceKey> faces;

  ~File() {
    if (face != nullptr) hb_face_destroy(face);
  }
};

struct FontLibrary::Chain {
  FontSpec spec;
  std::vector<std::shared_ptr<const Face>> faces;
  /** The last question for it. */
  uint64_t asked = 0;
};

FontLibrary::FontLibrary() {
  FT_Library library = nullptr;
  if (FT_Init_FreeType(&library) == 0) {
    freetype_ = std::shared_ptr<FT_LibraryRec_>(library, [](FT_Library l) { FT_Done_FreeType(l); });
  }
}

FontLibrary::~FontLibrary() = default;

bool FontLibrary::add(std::string_view family, const uint8_t* data, size_t size, bool italic) {
  hb_blob_t* blob = hb_blob_create(reinterpret_cast<const char*>(data), static_cast<unsigned>(size),
                                   HB_MEMORY_MODE_READONLY, nullptr, nullptr);
  hb_face_t* face = hb_face_create(blob, 0);
  hb_blob_destroy(blob);
  if (hb_face_get_glyph_count(face) == 0) {
    hb_face_destroy(face);
    return false;
  }
  auto file = std::make_unique<File>();
  file->family = family;
  file->data = data;
  file->bytes = size;
  file->italic = italic;
  file->face = face;
  unsigned count = hb_ot_var_get_axis_count(face);
  file->axes.resize(count);
  hb_ot_var_get_axis_infos(face, 0, &count, file->axes.data());
  files_.push_back(std::move(file));
  chains_.clear();
  if (defaultFamily_.empty()) defaultFamily_ = family;
  return true;
}

std::shared_ptr<const Face> FontLibrary::face(File& file, double size, int weight, bool italic) {
  const bool slanted = italic && !file.italic;
  // The axes decide: texts of 40 px and 48 px share a face when the optical size ends at 32.
  double optical = 0;
  double heavy = 0;
  for (const auto& axis : file.axes) {
    const auto clamp = [&](double v) {
      return std::min<double>(axis.max_value, std::max<double>(axis.min_value, v));
    };
    if (axis.tag == kOpticalSize) optical = clamp(size);
    if (axis.tag == kWeight) heavy = clamp(weight);
  }
  const int weightKey = static_cast<int>(heavy);
  for (const FaceKey& k : file.faces) {
    if (k.size != optical || k.weight != weightKey || k.slanted != slanted) continue;
    if (std::shared_ptr<const Face> held = k.face.lock()) return held;
  }

  std::shared_ptr<Face> face(new Face());
  face->freetype_ = freetype_;
  face->id_ = nextId_++;
  face->slanted_ = slanted;
  face->unitsPerEm_ = static_cast<int>(hb_face_get_upem(file.face));
  face->shaper_ = hb_font_create(file.face);
  hb_ot_font_set_funcs(face->shaper_);
  const int scale = face->unitsPerEm_ * kShaperScale;
  hb_font_set_scale(face->shaper_, scale, scale);
  if (freetype_ == nullptr ||
      FT_New_Memory_Face(freetype_.get(), file.data, static_cast<FT_Long>(file.bytes), 0,
                         &face->outlines_) != 0) {
    return nullptr;
  }
  if (!file.axes.empty()) {
    std::vector<hb_variation_t> variations;
    std::vector<FT_Fixed> coords;
    for (const auto& axis : file.axes) {
      double value = axis.default_value;
      if (axis.tag == kOpticalSize) value = optical;
      if (axis.tag == kWeight) value = heavy;
      variations.push_back({axis.tag, static_cast<float>(value)});
      coords.push_back(static_cast<FT_Fixed>(std::lround(value * 65536)));
    }
    hb_font_set_variations(face->shaper_, variations.data(),
                           static_cast<unsigned>(variations.size()));
    FT_Set_Var_Design_Coordinates(face->outlines_, static_cast<FT_UInt>(coords.size()),
                                  coords.data());
  }
  file.faces.erase(std::remove_if(file.faces.begin(), file.faces.end(),
                                  [](const FaceKey& k) { return k.face.expired(); }),
                   file.faces.end());
  file.faces.push_back({optical, weightKey, slanted, face});
  return face;
}

size_t FontLibrary::faceCount() const {
  size_t count = 0;
  for (const auto& f : files_) {
    count += static_cast<size_t>(std::count_if(f->faces.begin(), f->faces.end(),
                                               [](const FaceKey& k) { return !k.face.expired(); }));
  }
  return count;
}

const std::vector<std::shared_ptr<const Face>>& FontLibrary::faces(const FontSpec& spec) {
  asked_++;
  for (const auto& c : chains_) {
    if (c->spec.size == spec.size && c->spec.weight == spec.weight &&
        c->spec.italic == spec.italic && c->spec.family == spec.family &&
        c->spec.fallback == spec.fallback) {
      c->asked = asked_;
      return c->faces;
    }
  }
  auto chain = std::make_unique<Chain>();
  chain->spec = spec;
  chain->asked = asked_;
  std::vector<std::string_view> families{spec.family};
  families.insert(families.end(), spec.fallback.begin(), spec.fallback.end());
  families.push_back(defaultFamily_);
  for (std::string_view family : families) {
    File* best = nullptr;
    for (const auto& f : files_) {
      if (f->family != family) continue;
      if (best == nullptr || (f->italic == spec.italic && best->italic != spec.italic)) {
        best = f.get();
      }
    }
    if (best == nullptr) continue;
    std::shared_ptr<const Face> found = face(*best, spec.size, spec.weight, spec.italic);
    if (found != nullptr &&
        std::find(chain->faces.begin(), chain->faces.end(), found) == chain->faces.end()) {
      chain->faces.push_back(std::move(found));
    }
  }
  if (chains_.size() >= kMostChains) {
    // The new one takes the place of the one that was not used for longest.
    auto& oldest = *std::min_element(
        chains_.begin(), chains_.end(),
        [](const auto& a, const auto& b) { return a->asked < b->asked; });
    oldest = std::move(chain);
    return oldest->faces;
  }
  chains_.push_back(std::move(chain));
  return chains_.back()->faces;
}

}  // namespace artz::text
