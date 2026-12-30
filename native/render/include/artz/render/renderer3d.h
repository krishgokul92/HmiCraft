#pragma once
/**
 * Draws 3D scenes into textures (05 § 5.12): realistic materials lit by lamps and by an
 * environment, with shadows, soft edges, bloom, tone mapping and the display's color curve.
 */
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "artz/render/gl.h"
#include "artz/render/scene3d.h"

namespace artz::render {

/** Bytes of a section of a package. They must stay as long as the model is used. */
struct SectionBytes {
  const uint8_t* bytes = nullptr;
  size_t size = 0;
};

/** A stored layer of light and its color; above 1 is allowed. */
struct LightLayer {
  /** From `Renderer3D::addLight`. */
  uint32_t light = 0;
  std::array<float, 3> color{1, 1, 1};
};

struct FrameStats3D {
  int drawCalls = 0;
  int64_t triangles = 0;
  /** Shader programs made in this frame: each takes time, so make them ahead (`prepare`). */
  int programs = 0;
};

/** A model that a ray meets. */
struct Hit3D {
  const Node3D* node = nullptr;
  /** The named node of the model that was met, or `kModelNone`. */
  uint32_t part = kModelNone;
  double distance = 0;
};

class Renderer3D {
 public:
  /** Null if the shaders do not compile; the reason is in `error`. */
  static std::unique_ptr<Renderer3D> create(const Gl& gl, std::string& error);
  ~Renderer3D();

  /**
   * Uploads a model: its `MODL` section (12 § 12.10) and the `PICT` sections that belong to it, in
   * their order. 0 if one of them is damaged.
   */
  uint32_t addModel(const SectionBytes& model, const SectionBytes* pictures, size_t pictureCount);
  /** To find its materials, parts and clips; null if there is no such model. */
  const ModelView* model(uint32_t number) const;
  void removeModel(uint32_t number);

  /** Uploads an environment, a `LITE` section (12 § 12.11). 0 if it is damaged. */
  uint32_t addEnvironment(const SectionBytes& light);
  void removeEnvironment(uint32_t number);

  /** Uploads an image for `MaterialOverride::baseColorMap`. 0 if it is damaged. */
  uint32_t addColorMap(const SectionBytes& picture);
  void removeColorMap(uint32_t number);

  /**
   * Uploads light that was calculated ahead: width × height px of 4 bytes, sRGB, the first row at
   * the top of the texture coordinates. 0 without memory or for a size that makes no sense.
   */
  uint32_t addLight(int width, int height, const uint8_t* rgba);
  void removeLight(uint32_t number);
  /**
   * Adds the layers up in one texture for `MaterialOverride::emissiveMap`: into `map`, or a new one
   * for 0. Returns its number, or 0 if it cannot be made.
   */
  uint32_t mixLight(uint32_t map, int width, int height, const std::vector<LightLayer>& layers);
  void removeLightMap(uint32_t number);

  /** Makes the shader programs a view needs, so that its first frame does not have to. */
  void prepare(const View3D& view);

  /**
   * Draws a view with width × height px, unless nothing in it changed, and returns the texture:
   * premultiplied sRGB, the first row at the bottom. It belongs to the view. `drawn` says whether
   * the picture is a new one.
   */
  GLuint draw(View3D& view, int width, int height, bool* drawn = nullptr);
  /** Of the last `draw` that drew something. */
  const FrameStats3D& stats() const;

  /**
   * The models that a ray in the world meets, nearest first: one hit per model and named part, at
   * the distance along `direction`. Hidden models and parts are not met, and one-sided surfaces
   * only from the front.
   */
  std::vector<Hit3D> raycast(const Node3D& scene, const Vector3& origin,
                             const Vector3& direction) const;
  /**
   * The box in the world around a node and those below it, or around one node of a model (`part`)
   * and those below that. Without anything to see, the box is the place of the node.
   */
  void bounds(const Node3D& node, uint32_t part, Vector3& min, Vector3& max) const;

 private:
  struct Impl;
  explicit Renderer3D(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

}  // namespace artz::render
