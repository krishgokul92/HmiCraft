#include "models3d.h"

#include <cmath>

#include "pictures.h"

namespace artz::render {

namespace {

/** A node's own place, in parts that clips move one by one. */
struct Place {
  Vector3 position;
  Quaternion rotation;
  Vector3 scale;
};

/** What the clips make of one value: they are mixed by their weights. */
struct Moved {
  std::array<double, 4> value{};
  double weight = 0;
};

}  // namespace

float toLight(float srgb) {
  return srgb <= 0.04045f ? srgb / 12.92f : std::pow((srgb + 0.055f) / 1.055f, 2.4f);
}

GpuModel::~GpuModel() {
  for (const GLuint& a : arrays) gl.DeleteVertexArrays(1, &a);
  for (const GLuint& t : textures) {
    if (t != 0) gl.DeleteTextures(1, &t);
  }
  if (vertices != 0) gl.DeleteBuffers(1, &vertices);
  if (indices != 0) gl.DeleteBuffers(1, &indices);
}

bool GpuModel::load(const SectionBytes& model, const SectionBytes* pictures, size_t pictureCount) {
  if (view.open(model.bytes, model.size) != ModelLoad::kOk) return false;
  if (view.header().pictureCount != pictureCount) return false;
  for (size_t i = 0; i < pictureCount; i++) {
    textures.push_back(
        uploadPicture(gl, pictures[i].bytes, pictures[i].size, PictureUse::kMaterial));
    if (textures.back() == 0) return false;
  }
  gl.GenBuffers(1, &vertices);
  gl.BindBuffer(GL_ARRAY_BUFFER, vertices);
  gl.BufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(view.header().vertexSize),
                view.vertexBytes(), GL_STATIC_DRAW);
  gl.GenBuffers(1, &indices);
  bool filled = false;
  for (const ModelPart& part : view.parts()) {
    GLuint array = 0;
    gl.GenVertexArrays(1, &array);
    arrays.push_back(array);
    gl.BindVertexArray(array);
    gl.BindBuffer(GL_ELEMENT_ARRAY_BUFFER, indices);
    if (!filled) {
      gl.BufferData(GL_ELEMENT_ARRAY_BUFFER, static_cast<GLsizeiptr>(view.header().indexSize),
                    view.indexBytes(), GL_STATIC_DRAW);
      filled = true;
    }
    const ModelVertexSet& set = view.vertexSets()[part.vertexSet];
    for (GLuint use = 0; use < static_cast<GLuint>(ModelAttributeUse::kCount); use++) {
      const ModelAttribute& a = set.attributes[use];
      if (a.size == 0) continue;
      gl.EnableVertexAttribArray(use);
      gl.VertexAttribPointer(
          use, a.size, a.glType(), a.normalized != 0 ? GL_TRUE : GL_FALSE,
          static_cast<GLsizei>(set.stride),
          reinterpret_cast<const void*>(static_cast<uintptr_t>(set.offset) + a.offset));
    }
  }
  gl.BindVertexArray(0);
  return true;
}

void poseModel(const ModelView& model, const Node3D& node, const Matrix4& root, ModelPose& out) {
  const ModelList<ModelNode> nodes = model.nodes();
  std::vector<Place> places(nodes.size());
  std::vector<bool> visible(nodes.size(), true);
  for (uint32_t i = 0; i < nodes.size(); i++) {
    const ModelNode& n = nodes[i];
    places[i] = {{n.position[0], n.position[1], n.position[2]},
                 {n.rotation[0], n.rotation[1], n.rotation[2], n.rotation[3]},
                 {n.scale[0], n.scale[1], n.scale[2]}};
  }
  for (const PartOverride& o : node.parts) {
    if (o.node >= nodes.size()) continue;
    Place& p = places[o.node];
    for (size_t k = 0; k < 3; k++) {
      p.position[k] += o.position[k];
      p.scale[k] *= o.scale[k];
    }
    p.rotation = multiply(p.rotation, turn(o.rotation));
    if (o.visible) visible[o.node] = *o.visible;
  }

  // Clips replace the values they move. With less than full weight, the rest shows through.
  std::vector<Moved> moved;
  for (const ClipPose& pose : node.clips) {
    if (pose.clip >= model.clips().size() || !(pose.weight > 0)) continue;
    if (moved.empty()) moved.resize(size_t{nodes.size()} * 3);
    for (const ModelChannel& channel : model.channelsOf(model.clips()[pose.clip])) {
      float value[4] = {};
      sampleModelChannel(model, channel, pose.time, value);
      Moved& m = moved[size_t{channel.node} * 3 + static_cast<size_t>(channel.path)];
      m.weight += pose.weight;
      const double share = pose.weight / m.weight;
      const std::array<double, 4> next{value[0], value[1], value[2], value[3]};
      if (share >= 1) {
        m.value = next;
      } else if (channel.path == ModelPath::kRotation) {
        m.value = blend(m.value, next, share);
      } else {
        for (size_t k = 0; k < 3; k++) m.value[k] += (next[k] - m.value[k]) * share;
      }
    }
  }
  for (size_t i = 0; i < moved.size(); i++) {
    const Moved& m = moved[i];
    if (!(m.weight > 0)) continue;
    Place& p = places[i / 3];
    const double share = std::min(1.0, m.weight);
    if (static_cast<ModelPath>(i % 3) == ModelPath::kRotation) {
      p.rotation = share >= 1 ? m.value : blend(p.rotation, m.value, share);
    } else {
      Vector3& v = static_cast<ModelPath>(i % 3) == ModelPath::kPosition ? p.position : p.scale;
      for (size_t k = 0; k < 3; k++) v[k] += (m.value[k] - v[k]) * share;
    }
  }

  const double s = model.header().scale;
  const Matrix4 base = multiply(root, {s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1});
  out.worlds.resize(nodes.size());
  out.shown.assign(nodes.size(), false);
  for (uint32_t i = 0; i < nodes.size(); i++) {
    const uint32_t above = nodes[i].parent;
    const Place& p = places[i];
    out.worlds[i] = multiply(above == kModelNone ? base : out.worlds[above],
                             compose(p.position, p.rotation, p.scale));
    out.shown[i] = visible[i] && i < model.header().shownNodeCount &&
                   (above == kModelNone || out.shown[above]);
  }
}

void dressModel(const ModelView& model, const Node3D& node, std::vector<MaterialLook>& out) {
  out.clear();
  for (uint32_t i = 0; i < model.materials().size(); i++) {
    const ModelMaterial& m = model.materials()[i];
    MaterialLook s{};
    for (size_t k = 0; k < 4; k++) s.color[k] = m.baseColor[k];
    std::array<float, 3> emissive{m.emissive[0], m.emissive[1], m.emissive[2]};
    float strength = m.emissiveStrength;
    s.metalness = m.metallic;
    s.roughness = m.roughness;
    ModelAlpha alpha = m.alphaMode;
    float cutoff = m.alphaCutoff;
    for (const MaterialOverride& o : node.materials) {
      if (o.material != i) continue;
      float opacity = m.baseColor[3];
      if (o.baseColor) {
        s.color = {toLight(o.baseColor->r), toLight(o.baseColor->g), toLight(o.baseColor->b), 1};
        opacity *= o.baseColor->a;
      }
      // An opacity of its own replaces that of the model, but not the alpha of the color.
      if (o.opacity) opacity = std::clamp(*o.opacity, 0.0f, 1.0f) * (o.baseColor ? o.baseColor->a : 1);
      s.color[3] = opacity;
      if (o.metallic) s.metalness = *o.metallic;
      if (o.roughness) s.roughness = *o.roughness;
      if (o.emissive) {
        emissive = {toLight(o.emissive->r), toLight(o.emissive->g), toLight(o.emissive->b)};
      }
      if (o.emissiveIntensity) strength = *o.emissiveIntensity;
      if (o.alphaMode) {
        alpha = *o.alphaMode;
        cutoff = 0.5f;
      }
      s.colorMap = o.baseColorMap;
      s.lightMap = o.emissiveMap;
      s.window = o.window;
    }
    for (size_t k = 0; k < 3; k++) s.emissive[k] = emissive[k] * strength;
    s.seeThrough = alpha == ModelAlpha::kBlend;
    s.alphaTest = alpha == ModelAlpha::kMask ? cutoff : 0;
    if (s.window) {
      s.color[3] = 0;
      s.seeThrough = false;
      s.alphaTest = 0;
    }
    out.push_back(s);
  }
}

}  // namespace artz::render
