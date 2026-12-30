#pragma once
/** Models in the graphics memory, and their parts at a moment. */
#include <cstdint>
#include <memory>
#include <vector>

#include "artz/model.h"
#include "artz/render/gl.h"
#include "artz/render/renderer3d.h"
#include "matrix3d.h"

namespace artz::render {

struct GpuModel {
  explicit GpuModel(const Gl& g) : gl(g) {}
  ~GpuModel();
  GpuModel(const GpuModel&) = delete;
  GpuModel& operator=(const GpuModel&) = delete;

  /** False if a section is damaged. */
  bool load(const SectionBytes& model, const SectionBytes* pictures, size_t pictureCount);

  const Gl& gl;
  ModelView view;
  /** One vertex array per part. */
  std::vector<GLuint> arrays;
  std::vector<GLuint> textures;
  GLuint vertices = 0, indices = 0;
};

/** Where the nodes of a model are, and which can be seen. */
struct ModelPose {
  std::vector<Matrix4> worlds;
  std::vector<bool> shown;
};

/**
 * The places of all nodes: their own, changed by the overrides and moved by the clips. `root`: the
 * place of the model in the world.
 */
void poseModel(const ModelView& model, const Node3D& node, const Matrix4& root, ModelPose& out);

/** A material with its overrides. */
struct MaterialLook {
  std::array<float, 4> color;
  std::array<float, 3> emissive;
  float metalness, roughness;
  /** Below this alpha nothing is drawn; 0: all is. */
  float alphaTest;
  bool seeThrough;
  /** In place of the base color texture of the model, or 0. */
  uint32_t colorMap;
  /** In place of its emissive texture, or 0. */
  uint32_t lightMap;
  /** An opening in the picture (`MaterialOverride::window`). */
  bool window;
};

/** The surfaces of all materials of a model. */
void dressModel(const ModelView& model, const Node3D& node, std::vector<MaterialLook>& out);

/** sRGB (0 to 1) to light. */
float toLight(float srgb);

}  // namespace artz::render
