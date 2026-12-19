#pragma once
/** Textures of the pictures in a package (12 § 12.9). */
#include <cstddef>
#include <cstdint>
#include <vector>

#include "artz/render/gl.h"

namespace artz::render {

enum class PictureUse : uint8_t {
  /** 2D: colors are blended as the numbers they are. */
  kDrawing,
  /** Textures of models: colors become light. */
  kMaterial,
  /** An image of the project as a texture of a model. */
  kColorMap
};

/** A texture from a `PICT` section, or 0 if it is damaged or there is no memory. */
GLuint uploadPicture(const Gl& gl, const uint8_t* section, size_t size, PictureUse use);

/** Textures by number. */
class PictureStore {
 public:
  explicit PictureStore(const Gl& gl) : gl_(gl) {}
  ~PictureStore();
  PictureStore(const PictureStore&) = delete;
  PictureStore& operator=(const PictureStore&) = delete;

  /** Uploads a `PICT` section. Its number, or 0 if it is damaged or there is no memory. */
  uint32_t add(const uint8_t* section, size_t size, PictureUse use = PictureUse::kDrawing);
  void remove(uint32_t picture);
  /** 0: there is no such picture. */
  GLuint texture(uint32_t picture) const {
    return picture > 0 && picture <= textures_.size() ? textures_[picture - 1] : 0;
  }

 private:
  const Gl& gl_;
  std::vector<GLuint> textures_;
};

}  // namespace artz::render
