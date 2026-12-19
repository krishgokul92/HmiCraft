#pragma once
/**
 * Draws a tree of 2D nodes with OpenGL ES 3.0 (05 § 5.11). Shapes are quads whose edges the shader
 * calculates; letters and paths are masks calculated on the processor and kept in a texture.
 */
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

#include "artz/render/gl.h"
#include "artz/render/scene.h"
#include "artz/text/font.h"

namespace artz::render {

struct FrameStats {
  int quads = 0;
  int drawCalls = 0;
  /** Masks and effects made in this frame. */
  int masks = 0;
  int effects = 0;
};

class Renderer2D {
 public:
  /** Null if the shaders do not compile; the reason is in `error`. */
  static std::unique_ptr<Renderer2D> create(const Gl& gl, text::FontLibrary& fonts,
                                            std::string& error);
  ~Renderer2D();

  /**
   * Draws `root` into a framebuffer of width × height px. `view` maps design px to px; `density` px
   * of the screen are one px of the window (05 § 5.4.5). The first row of the picture is the top
   * one, as on a screen.
   */
  FrameStats draw(Node& root, const Matrix& view, int width, int height, Color background,
                  GLuint framebuffer = 0, double density = 1);

  /**
   * Uploads a picture, the `PICT` section of a package (12 § 12.9), for `Node::picture`. 0 if the
   * section is damaged. A million pixels take some milliseconds: do it before it is shown.
   */
  uint32_t addPicture(const uint8_t* section, size_t size);
  /** No node may show it any more. */
  void removePicture(uint32_t picture);

 private:
  struct Impl;
  explicit Renderer2D(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

}  // namespace artz::render
