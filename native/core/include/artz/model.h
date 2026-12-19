/**
 * 3D models in the form of the package (12 § 12.10). `packages/deploy/src/model.ts` makes them
 * from glTF files. The bytes are used where they lie: vertices and indices can go to the graphics
 * chip as they are, and opening a model asks for no memory. Everything is checked once, when it is
 * opened, so that whoever draws the model needs no checks of its own.
 */
#pragma once

#include <cstddef>
#include <cstdint>

#include "artz/text.h"

namespace artz {

/** A part of the section: items of one kind, one after the other. */
template <class T>
class ModelList {
 public:
  constexpr ModelList() = default;
  constexpr ModelList(const T* items, uint32_t size) : items_(items), size_(size) {}

  uint32_t size() const { return size_; }
  const T& operator[](uint32_t i) const { return items_[i]; }
  const T* data() const { return items_; }
  const T* begin() const { return items_; }
  const T* end() const { return items_ + size_; }
  /** `count` items from `first`, which must exist. */
  ModelList slice(uint32_t first, uint32_t count) const { return {items_ + first, count}; }

 private:
  const T* items_ = nullptr;
  uint32_t size_ = 0;
};

/** In place of a number that refers to nothing. */
constexpr uint32_t kModelNone = UINT32_MAX;

/** Parents come before their children, so one pass from the first to the last gives all places. */
struct ModelNode {
  /** Number of its name, or `kModelNone` for a copy of a mesh, which has none. */
  uint32_t name;
  uint32_t parent;
  uint32_t mesh;
  /** With a skin, the places of the joints bend the mesh, and the node's own place does nothing. */
  uint32_t skin;
  float position[3];
  /** Quaternion x, y, z, w; not always of length 1. */
  float rotation[4];
  float scale[3];
  /** 02 § 2.14.2; also that of the nodes above it. */
  float drawOrder;
  uint32_t reserved;
};

struct ModelMesh {
  uint32_t firstPart;
  uint32_t partCount;
  /** How many joints a skin must have at least. */
  uint32_t joints;
  uint32_t triangles;
};

/** Triangles with one material. */
struct ModelPart {
  uint32_t vertexSet;
  uint32_t indexSet;
  uint32_t material;
  uint32_t reserved;
  /**
   * Around the vertices, before the node's place. Its middle decides the order in which see-through
   * parts are drawn; equally far ones come in the order of their nodes and parts.
   */
  float boxMin[3];
  float boxMax[3];
};

/** What a vertex can have. Missing ones are 0; a missing color is white. */
enum class ModelAttributeUse : uint8_t {
  kPosition,
  /** Missing only with an unlit material. */
  kNormal,
  /** Direction of the texture and, as fourth number, the side of the third axis. */
  kTangent,
  kTexture0,
  kTexture1,
  /** Linear. Multiplied with the base color; without a fourth number, alpha is 1. */
  kColor,
  kJoints,
  /** Add up to 1. */
  kWeights,
  kCount
};

/** Where an attribute lies in a vertex. `type` and `normalized` are for `glVertexAttribPointer`. */
struct ModelAttribute {
  /** Added to 0x1400 (`GL_BYTE`) it is the OpenGL name of the number type. */
  uint8_t type;
  uint8_t normalized;
  /** Numbers per vertex; 0: the vertices do not have this attribute. */
  uint8_t size;
  /** In bytes, a multiple of 4. */
  uint8_t offset;

  uint32_t glType() const { return 0x1400u + type; }
};

struct ModelVertexSet {
  /** In `vertexBytes`, a multiple of 16. */
  uint32_t offset;
  uint32_t count;
  /** Bytes per vertex. */
  uint32_t stride;
  /** The largest joint number and one more. */
  uint32_t joints;
  ModelAttribute attributes[static_cast<size_t>(ModelAttributeUse::kCount)];

  const ModelAttribute& operator[](ModelAttributeUse use) const {
    return attributes[static_cast<size_t>(use)];
  }
};

/** Three indices per triangle; the front is where they go round against the clock. */
struct ModelIndexSet {
  /** In `indexBytes`, a multiple of 16. */
  uint32_t offset;
  uint32_t count;
  /** The largest index and one more. */
  uint32_t limit;
  /** Bytes per index: 2 or 4. */
  uint32_t size;
};

enum class ModelAlpha : uint8_t {
  kOpaque,
  /** Leaves out pixels with less alpha than `alphaCutoff`. */
  kMask,
  /** Blended, and does not write depth. */
  kBlend
};

enum class ModelTextureUse : uint8_t {
  kBaseColor,
  /** Roughness in green, metal in blue. */
  kMetallicRoughness,
  kNormal,
  /** In red. */
  kOcclusion,
  kEmissive,
  /** In red. */
  kClearcoat,
  /** In green. */
  kClearcoatRoughness,
  kClearcoatNormal,
  /** In alpha. */
  kSpecular,
  kSpecularColor,
  kCount
};

/** Colors are linear. */
struct ModelMaterial {
  /** `kModelNone` for the material of parts that have none in the file. */
  uint32_t name;
  ModelAlpha alphaMode;
  uint8_t doubleSided;
  uint8_t unlit;
  uint8_t reserved1;
  float baseColor[4];
  float metallic;
  float roughness;
  float emissive[3];
  float emissiveStrength;
  /**
   * For x and y of the normal map. Vertices without tangents get the axes of the texture from its
   * coordinates, where y goes the other way: then y is multiplied with the negative value.
   */
  float normalScale;
  float occlusionStrength;
  float alphaCutoff;
  float clearcoat;
  float clearcoatRoughness;
  float clearcoatNormalScale;
  float ior;
  float specular;
  float specularColor[3];
  /** Base color and emissive as sRGB bytes with alpha 255: where transitions start. */
  uint8_t baseColorSrgb[4];
  uint8_t emissiveSrgb[4];
  uint32_t textures[static_cast<size_t>(ModelTextureUse::kCount)];
  uint32_t reserved2;
};

enum class ModelWrap : uint8_t { kRepeat, kClamp, kMirror };

/** In the order of the OpenGL names from `GL_NEAREST` and `GL_NEAREST_MIPMAP_NEAREST` on. */
enum class ModelFilter : uint8_t {
  kNearest,
  kLinear,
  kNearestMipmapNearest,
  kLinearMipmapNearest,
  kNearestMipmapLinear,
  kLinearMipmapLinear
};

struct ModelTexture {
  /** Which of the pictures that belong to the model (12 § 12.7). */
  uint32_t picture;
  /** 0: `kTexture0`, 1: `kTexture1`. */
  uint8_t coordinates;
  ModelWrap wrapS;
  ModelWrap wrapT;
  ModelFilter magnify;
  ModelFilter minify;
  uint8_t reserved[3];
  /** x' = t0 x + t1 y + t2, y' = t3 x + t4 y + t5. */
  float transform[6];
};

struct ModelSkin {
  uint32_t firstJoint;
  uint32_t jointCount;
  /** First of 16 numbers per joint, columns first: from the mesh to the joint at rest. */
  uint32_t matrices;
  uint32_t reserved;
};

struct ModelClip {
  uint32_t name;
  /** In seconds. */
  float duration;
  uint32_t firstChannel;
  uint32_t channelCount;
};

enum class ModelPath : uint8_t { kPosition, kRotation, kScale };
enum class ModelInterpolation : uint8_t {
  kStep,
  kLinear,
  /** Three values per key: the slope before it, the value, the slope after it. */
  kCubic
};

/** Moves one value of a node. */
struct ModelChannel {
  uint32_t node;
  ModelPath path;
  ModelInterpolation interpolation;
  uint16_t reserved;
  uint32_t timeline;
  /** Its first number: 3 per value, 4 for a rotation. */
  uint32_t values;

  uint32_t size() const { return path == ModelPath::kRotation ? 4 : 3; }
};

/** Key times in seconds, never going back. */
struct ModelTimeline {
  uint32_t first;
  uint32_t count;
};

struct ModelHeader {
  char magic[4];
  uint32_t version;
  /** For the whole model (02 § 2.12, `scale` of the asset). */
  float scale;
  /** Of everything that is shown. */
  uint32_t triangles;
  /** Around everything that is shown, at rest and before `scale`; zeros when nothing is. */
  float boxMin[3];
  float boxMax[3];
  uint32_t nodeCount;
  /** The first ones; the others are only there for skins and clips. */
  uint32_t shownNodeCount;
  uint32_t meshCount;
  uint32_t partCount;
  uint32_t vertexSetCount;
  uint32_t indexSetCount;
  uint32_t materialCount;
  uint32_t textureCount;
  uint32_t pictureCount;
  uint32_t skinCount;
  uint32_t jointCount;
  uint32_t clipCount;
  uint32_t channelCount;
  uint32_t timelineCount;
  uint32_t numberCount;
  uint32_t textSize;
  uint32_t vertexSize;
  uint32_t indexSize;
  uint32_t reserved[4];
};

enum class ModelLoad : uint8_t {
  kOk,
  kDamaged,
  kWrongVersion,
  /** The bytes do not start at a multiple of 4. */
  kNotAligned
};

/** A model in memory that something else owns and keeps. */
class ModelView {
 public:
  /** Checks the whole section. After an error the model is empty. */
  ModelLoad open(const uint8_t* bytes, size_t size);

  const ModelHeader& header() const { return header_; }
  ModelList<ModelNode> nodes() const { return nodes_; }
  ModelList<ModelMesh> meshes() const { return meshes_; }
  ModelList<ModelPart> parts() const { return parts_; }
  ModelList<ModelVertexSet> vertexSets() const { return vertexSets_; }
  ModelList<ModelIndexSet> indexSets() const { return indexSets_; }
  ModelList<ModelMaterial> materials() const { return materials_; }
  ModelList<ModelTexture> textures() const { return textures_; }
  ModelList<ModelSkin> skins() const { return skins_; }
  ModelList<ModelClip> clips() const { return clips_; }
  ModelList<ModelTimeline> timelines() const { return timelines_; }

  ModelList<ModelPart> partsOf(const ModelMesh& mesh) const {
    return parts_.slice(mesh.firstPart, mesh.partCount);
  }
  /** Places in `nodes()`. */
  ModelList<uint32_t> jointsOf(const ModelSkin& skin) const {
    return joints_.slice(skin.firstJoint, skin.jointCount);
  }
  const float* matricesOf(const ModelSkin& skin) const { return numbers_.data() + skin.matrices; }
  ModelList<ModelChannel> channelsOf(const ModelClip& clip) const {
    return channels_.slice(clip.firstChannel, clip.channelCount);
  }
  ModelList<float> timesOf(const ModelChannel& channel) const {
    const ModelTimeline& t = timelines_[channel.timeline];
    return numbers_.slice(t.first, t.count);
  }
  const float* valuesOf(const ModelChannel& channel) const {
    return numbers_.data() + channel.values;
  }

  /** `count * stride` bytes. */
  const uint8_t* vertices(const ModelVertexSet& set) const { return vertices_ + set.offset; }
  /** `count * size` bytes. */
  const uint8_t* indices(const ModelIndexSet& set) const { return indices_ + set.offset; }

  /** Everything that `ModelVertexSet::offset` counts in, `header().vertexSize` bytes. */
  const uint8_t* vertexBytes() const { return vertices_; }
  /** Everything that `ModelIndexSet::offset` counts in, `header().indexSize` bytes. */
  const uint8_t* indexBytes() const { return indices_; }

  /** A name by its number; empty for `kModelNone`. */
  Text name(uint32_t number) const;

  /** The first shown node with this name (`part.<name>.…` addresses it), or `kModelNone`. */
  uint32_t findNode(Text name) const;
  /** The first material or clip with this name, or `kModelNone`. */
  uint32_t findMaterial(Text name) const;
  uint32_t findClip(Text name) const;

 private:
  friend class ModelChecker;

  ModelHeader header_ = {};
  ModelList<ModelNode> nodes_;
  ModelList<ModelMesh> meshes_;
  ModelList<ModelPart> parts_;
  ModelList<ModelVertexSet> vertexSets_;
  ModelList<ModelIndexSet> indexSets_;
  ModelList<ModelMaterial> materials_;
  ModelList<ModelTexture> textures_;
  ModelList<ModelSkin> skins_;
  ModelList<uint32_t> joints_;
  ModelList<ModelClip> clips_;
  ModelList<ModelChannel> channels_;
  ModelList<ModelTimeline> timelines_;
  ModelList<float> numbers_;
  /** Per text its place and its length, then the texts (12 § 12.3). */
  ModelList<uint32_t> texts_;
  const uint8_t* vertices_ = nullptr;
  const uint8_t* indices_ = nullptr;
};

/**
 * The value of a channel at a time in seconds, `channel.size()` numbers (05 § 5.12). Before the
 * first key and after the last one it stays as it is there. Rotations take the shorter way.
 */
void sampleModelChannel(const ModelView& model, const ModelChannel& channel, double time,
                        float* out);

}  // namespace artz
