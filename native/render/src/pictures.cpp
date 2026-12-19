#include "pictures.h"

#include <algorithm>

#include "artz/memory.h"
#include "artz/picture.h"

namespace artz::render {

PictureStore::~PictureStore() {
  for (const GLuint& t : textures_) {
    if (t != 0) gl_.DeleteTextures(1, &t);
  }
}

namespace {

/** Every OpenGL ES 3.0 knows the format; in browsers it depends on the graphics chip. */
bool readsEtc2(const Gl& gl) {
#ifdef __EMSCRIPTEN__
  return gl.hasExtension("WEBGL_compressed_texture_etc");
#else
  static_cast<void>(gl);
  return true;
#endif
}

GLenum formatOf(const Picture& p, PictureUse use, bool compressed) {
  const bool light = use != PictureUse::kDrawing && p.color;
  if (!compressed) return light ? GL_SRGB8_ALPHA8 : GL_RGBA8;
  if (p.format == PictureFormat::kEtc2Alpha) {
    return light ? GL_COMPRESSED_SRGB8_ALPHA8_ETC2_EAC : GL_COMPRESSED_RGBA8_ETC2_EAC;
  }
  return light ? GL_COMPRESSED_SRGB8_ETC2 : GL_COMPRESSED_RGB8_ETC2;
}

/** Takes the alpha out of the colors again. */
void divideByAlpha(uint8_t* pixels, size_t count) {
  for (size_t i = 0; i < count; i++, pixels += 4) {
    const unsigned a = pixels[3];
    if (a == 0 || a == 255) continue;
    for (size_t c = 0; c < 3; c++) {
      pixels[c] = static_cast<uint8_t>(std::min(255u, (pixels[c] * 255u + a / 2) / a));
    }
  }
}

}  // namespace

GLuint uploadPicture(const Gl& gl, const uint8_t* section, size_t size, PictureUse use) {
  Picture p;
  if (readPicture(section, size, p) != PictureLoad::kOk) return 0;
  GLint most = 0;
  gl.GetIntegerv(GL_MAX_TEXTURE_SIZE, &most);
  if (p.width > static_cast<uint32_t>(most) || p.height > static_cast<uint32_t>(most)) return 0;
  // An image made for drawing has no smaller levels and its colors are multiplied by alpha.
  const bool convert = use == PictureUse::kColorMap;
  const bool compressed = p.format != PictureFormat::kExact && !convert && readsEtc2(gl);
  const GLenum format = formatOf(p, use, compressed);
  Array<uint8_t> pixels;
  if (!compressed && !pixels.create(size_t{p.width} * p.height * 4)) return 0;

  uint32_t levels = p.levelCount;
  if (convert) {
    levels = 1;
    while ((std::max(p.width, p.height) >> levels) != 0) levels++;
  }
  GLuint texture = 0;
  gl.GenTextures(1, &texture);
  gl.ActiveTexture(GL_TEXTURE0);
  gl.BindTexture(GL_TEXTURE_2D, texture);
  gl.TexStorage2D(GL_TEXTURE_2D, static_cast<GLsizei>(levels), format,
                  static_cast<GLsizei>(p.width), static_cast<GLsizei>(p.height));
  gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
  for (uint32_t i = 0; i < (convert ? 1 : p.levelCount); i++) {
    const PictureLevel& level = p.levels[i];
    const GLint number = static_cast<GLint>(i);
    const GLsizei width = static_cast<GLsizei>(level.width);
    const GLsizei height = static_cast<GLsizei>(level.height);
    if (compressed) {
      gl.CompressedTexSubImage2D(GL_TEXTURE_2D, number, 0, 0, width, height, format,
                                 static_cast<GLsizei>(level.size), level.data);
      continue;
    }
    if (decodeLevel(p, i, pixels.data()) != PictureLoad::kOk) {
      gl.DeleteTextures(1, &texture);
      return 0;
    }
    if (convert && p.premultiplied) {
      divideByAlpha(pixels.data(), size_t{level.width} * level.height);
    }
    gl.TexSubImage2D(GL_TEXTURE_2D, number, 0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE,
                     pixels.data());
  }
  if (convert) gl.GenerateMipmap(GL_TEXTURE_2D);
  return texture;
}

uint32_t PictureStore::add(const uint8_t* section, size_t size, PictureUse use) {
  const GLuint texture = uploadPicture(gl_, section, size, use);
  if (texture == 0) return 0;
  const auto free = std::find(textures_.begin(), textures_.end(), 0u);
  if (free != textures_.end()) {
    *free = texture;
    return static_cast<uint32_t>(free - textures_.begin()) + 1;
  }
  textures_.push_back(texture);
  return static_cast<uint32_t>(textures_.size());
}

void PictureStore::remove(uint32_t picture) {
  if (texture(picture) == 0) return;
  gl_.DeleteTextures(1, &textures_[picture - 1]);
  textures_[picture - 1] = 0;
}

}  // namespace artz::render
