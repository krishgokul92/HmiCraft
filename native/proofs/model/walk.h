#pragma once
/**
 * Reads everything in a model the way a renderer does, without any check: whatever `open` let
 * through must be safe to use. And damages sections, always in the same way for the same seed.
 */
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <vector>

#include "artz/model.h"

namespace proof {

/** A number from all bytes that were read, so that nothing is left out by the compiler. */
inline uint64_t walk(const artz::ModelView& model) {
  uint64_t sum = 0;
  const auto add = [&sum](const void* data, size_t size) {
    const auto* bytes = static_cast<const uint8_t*>(data);
    for (size_t i = 0; i < size; i++) sum = sum * 31 + bytes[i];
  };
  const auto name = [&](uint32_t number) {
    const artz::Text text = model.name(number);
    for (uint32_t i = 0; i < text.length(); i++) sum = sum * 31 + text[i];
  };
  for (const auto& node : model.nodes()) {
    name(node.name);
    if (node.parent != artz::kModelNone) add(&model.nodes()[node.parent], sizeof node);
    if (node.mesh == artz::kModelNone) continue;
    const auto& mesh = model.meshes()[node.mesh];
    sum += model.partsOf(mesh).size();
    if (node.skin != artz::kModelNone) sum += model.skins()[node.skin].jointCount - mesh.joints;
  }
  for (const auto& part : model.parts()) {
    const auto& vertices = model.vertexSets()[part.vertexSet];
    const auto& indices = model.indexSets()[part.indexSet];
    const uint8_t* at = model.indices(indices);
    for (uint32_t i = 0; i < indices.count; i++) {
      uint32_t index = 0;
      std::memcpy(&index, at + size_t{i} * indices.size, indices.size);
      const uint8_t* vertex = model.vertices(vertices) + size_t{index} * vertices.stride;
      add(vertex, vertices.stride);
    }
    for (const uint32_t t : model.materials()[part.material].textures) {
      if (t != artz::kModelNone) add(&model.textures()[t], sizeof(artz::ModelTexture));
    }
  }
  for (const auto& material : model.materials()) name(material.name);
  for (const auto& skin : model.skins()) {
    for (const uint32_t joint : model.jointsOf(skin)) add(&model.nodes()[joint], 4);
    add(model.matricesOf(skin), size_t{skin.jointCount} * 64);
  }
  for (const auto& clip : model.clips()) {
    name(clip.name);
    for (const auto& channel : model.channelsOf(clip)) {
      sum += model.nodes()[channel.node].mesh;
      for (int i = -1; i <= 8; i++) {
        float value[4] = {};
        artz::sampleModelChannel(model, channel, double{clip.duration} * i / 7, value);
        add(value, sizeof value);
      }
    }
  }
  return sum;
}

/** Numbers that look random; the same for the same seed. */
class Random {
 public:
  explicit Random(uint32_t seed) : state_(seed * 2654435769u + 1) {}
  uint32_t next() {
    state_ ^= state_ << 13;
    state_ ^= state_ >> 17;
    state_ ^= state_ << 5;
    return state_;
  }
  /** Below `limit`. */
  size_t below(size_t limit) { return limit == 0 ? 0 : next() % limit; }

 private:
  uint32_t state_;
};

/**
 * A damaged copy. Most changes hit the tables at the start: what follows is mostly vertices, where
 * any number is right.
 */
inline std::vector<uint8_t> damage(const uint8_t* bytes, size_t size, size_t tables,
                                   uint32_t seed) {
  Random random(seed);
  std::vector<uint8_t> out(bytes, bytes + size);
  const uint32_t kinds = random.next();
  if (kinds % 16 == 0) {
    out.resize(random.below(size + 1));
    return out;
  }
  if (kinds % 16 == 1) {
    out.resize(size + 1 + random.below(64));
    return out;
  }
  static const uint32_t kNumbers[] = {0,          1,          2,          3,          4,
                                      0x7f,       0xff,       0xffff,     0x10000,    0x7fffffff,
                                      0x80000000, 0xffffffff, 0xfffffffe, 0x7f800000, 0x7fc00000,
                                      0xbf800000};
  const size_t changes = 1 + random.below(3);
  for (size_t i = 0; i < changes && size >= 4; i++) {
    const uint32_t where = random.next() % 8;
    const size_t limit = where == 0 ? size : where < 4 ? std::min<size_t>(size, 128) : tables;
    const size_t place = random.below(std::min(limit, size - 3));
    if (random.next() % 2 == 0) {
      out[place] = static_cast<uint8_t>(random.next());
      continue;
    }
    uint32_t number = 0;
    const size_t at = place / 4 * 4;
    std::memcpy(&number, &out[at], 4);
    const uint32_t how = random.next() % 3;
    number = how == 0 ? kNumbers[random.below(sizeof kNumbers / 4)]
             : how == 1 ? number + 1 - 2 * (random.next() & 1)
                        : random.next();
    std::memcpy(&out[at], &number, 4);
  }
  return out;
}

/** Where the vertices of a section start; before them are the tables. */
inline size_t tableSize(const artz::ModelView& model, const uint8_t* bytes) {
  if (model.vertexSets().size() == 0) return sizeof(artz::ModelHeader);
  return static_cast<size_t>(model.vertices(model.vertexSets()[0]) - bytes);
}

}  // namespace proof
