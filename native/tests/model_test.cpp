/**
 * Unit tests of the model reader (12 § 12.10). The section here is put together by hand from the
 * description of the format; `native/tools/model-compare.mts` compares real models with three.js.
 */
#include <doctest.h>

#include <cmath>
#include <cstddef>
#include <cstring>
#include <functional>
#include <vector>

#include "../proofs/model/walk.h"
#include "artz/model.h"

using artz::kModelNone;
using artz::ModelLoad;
using artz::ModelView;
using artz::Text;

namespace {

/** Two triangles that two joints bend, a clip with every kind of key, two materials. */
struct Content {
  artz::ModelHeader header = {};
  std::vector<artz::ModelNode> nodes;
  std::vector<artz::ModelMesh> meshes;
  std::vector<artz::ModelPart> parts;
  std::vector<artz::ModelVertexSet> vertexSets;
  std::vector<artz::ModelIndexSet> indexSets;
  std::vector<artz::ModelMaterial> materials;
  std::vector<artz::ModelTexture> textures;
  std::vector<artz::ModelSkin> skins;
  std::vector<uint32_t> joints;
  std::vector<artz::ModelClip> clips;
  std::vector<artz::ModelChannel> channels;
  std::vector<artz::ModelTimeline> timelines;
  std::vector<float> numbers;
  /** Count, then place and length of each, then the letters. */
  std::vector<uint32_t> texts;
  std::vector<uint32_t> vertices;
  std::vector<uint16_t> indices;

  Content() {
    const auto node = [](uint32_t name, uint32_t parent, uint32_t mesh, uint32_t skin) {
      return artz::ModelNode{name,         parent, mesh, skin, {0, 0, 0}, {0, 0, 0, 1},
                           {1, 1, 1}, 0,      0};
    };
    // Names: "Car", "Räder", "Car" again for another node, "Drive".
    nodes = {node(0, kModelNone, kModelNone, kModelNone), node(1, 0, 0, 0),
             node(0, 1, 0, kModelNone), node(kModelNone, 2, kModelNone, kModelNone)};
    nodes[1].drawOrder = -2;
    meshes = {{0, 2, 2, 2}};
    parts = {{0, 0, 0, 0, {0, 0, 0}, {1, 1, 0}}, {0, 0, 1, 0, {0, 0, 0}, {1, 1, 0}}};
    // Position as floats, normal as bytes, joints as bytes, weights as 16-bit numbers.
    artz::ModelVertexSet set = {};
    set.count = 3;
    set.stride = 28;
    set.joints = 2;
    set.attributes[0] = {6, 0, 3, 0};
    set.attributes[1] = {0, 1, 3, 12};
    set.attributes[6] = {1, 0, 4, 16};
    set.attributes[7] = {3, 1, 4, 20};
    vertexSets = {set};
    const float places[3][3] = {{0, 0, 0}, {1, 0, 0}, {0, 1, 0}};
    for (uint32_t v = 0; v < 3; v++) {
      uint32_t words[7] = {};
      std::memcpy(words, places[v], 12);
      words[3] = 0x007f0000;  // 0, 0, 127
      words[4] = v == 0 ? 0 : 1;
      words[5] = 0x0000ffff;
      vertices.insert(vertices.end(), words, words + 7);
    }
    indexSets = {{0, 3, 3, 2}};
    indices = {0, 1, 2};
    artz::ModelMaterial material = {};
    material.name = 1;
    material.alphaMode = artz::ModelAlpha::kBlend;
    material.doubleSided = 1;
    material.baseColor[0] = 0.5f;
    material.baseColor[3] = 1;
    for (uint32_t& t : material.textures) t = kModelNone;
    materials = {material, material};
    materials[0].textures[0] = 0;
    materials[1].name = kModelNone;
    textures = {{1,
                 0,
                 artz::ModelWrap::kClamp,
                 artz::ModelWrap::kMirror,
                 artz::ModelFilter::kLinear,
                 artz::ModelFilter::kLinearMipmapLinear,
                 {0, 0, 0},
                 {1, 0, 0, 0, 1, 0}}};
    joints = {2, 3};

    timelines = {{0, 3}, {3, 1}};
    numbers = {0, 1, 3, /* the other timeline */ 2};
    const auto add = [this](std::vector<float> list) {
      const auto first = static_cast<uint32_t>(numbers.size());
      numbers.insert(numbers.end(), list.begin(), list.end());
      return first;
    };
    const uint32_t matrices = add({1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1,
                                   1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1});
    skins = {{0, 2, matrices, 0}};
    using artz::ModelInterpolation;
    using artz::ModelPath;
    const uint32_t line = add({0, 0, 0, 2, 4, 8, 4, 4, -8});
    // A quarter turn about x, and the same again as its negative.
    const float h = std::sqrt(0.5f);
    const uint32_t turn = add({0, 0, 0, 1, h, 0, 0, h, -1, 0, 0, 0});
    const uint32_t one = add({9, 8, 7});
    const uint32_t curve = add({0, 0, 0, 1, 1, 1, 0, 0, 0,   // slope before, value, slope after
                                0, 0, 0, 2, 2, 2, 3, 0, -3,  //
                                0, 3, 0, 0, 0, 0, 0, 0, 0});
    channels = {{1, ModelPath::kPosition, ModelInterpolation::kLinear, 0, 0, line},
                {1, ModelPath::kRotation, ModelInterpolation::kLinear, 0, 0, turn},
                {2, ModelPath::kScale, ModelInterpolation::kStep, 0, 0, line},
                {2, ModelPath::kPosition, ModelInterpolation::kLinear, 0, 1, one},
                {3, ModelPath::kPosition, ModelInterpolation::kCubic, 0, 0, curve}};
    clips = {{2, 3, 0, 5}, {2, 0, 5, 0}};

    // "Car" and "Drive" as bytes, "Räder" in between with two bytes per letter.
    texts = {3, 0, 3 << 1, 4, 5 << 1 | 1, 14, 5 << 1, 0, 0, 0, 0, 0};
    std::memcpy(&texts[7], "Car", 3);
    std::memcpy(reinterpret_cast<char*>(&texts[7]) + 4, u"Räder", 10);
    std::memcpy(reinterpret_cast<char*>(&texts[7]) + 14, "Drive", 5);

    std::memcpy(header.magic, "HCMO", 4);
    header.version = 1;
    header.scale = 2;
    header.triangles = 4;
    header.boxMax[0] = header.boxMax[1] = 1;
    header.shownNodeCount = 3;
    header.pictureCount = 2;
  }

  /** The section, at a multiple of 16. */
  const std::vector<uint8_t>& build() {
    bytes_.assign(sizeof header, 0);
    header.nodeCount = append(nodes);
    header.meshCount = append(meshes);
    header.partCount = append(parts);
    header.vertexSetCount = append(vertexSets);
    header.indexSetCount = append(indexSets);
    header.materialCount = append(materials);
    header.textureCount = append(textures);
    header.skinCount = append(skins);
    header.jointCount = append(joints);
    header.clipCount = append(clips);
    header.channelCount = append(channels);
    header.timelineCount = append(timelines);
    header.numberCount = append(numbers);
    header.textSize = append(texts) * 4;
    header.vertexSize = append(vertices) * 4;
    header.indexSize = append(indices) * 2;
    std::memcpy(bytes_.data(), &header, sizeof header);
    return bytes_;
  }

 private:
  template <class T>
  uint32_t append(const std::vector<T>& items) {
    bytes_.resize((bytes_.size() + 15) / 16 * 16);
    const size_t at = bytes_.size();
    bytes_.resize(at + items.size() * sizeof(T));
    if (!items.empty()) std::memcpy(&bytes_[at], items.data(), items.size() * sizeof(T));
    return static_cast<uint32_t>(items.size());
  }

  std::vector<uint8_t> bytes_;
};

/** A copy at a multiple of 16. */
struct Aligned {
  struct alignas(16) Piece {
    uint8_t bytes[16];
  };
  std::vector<Piece> pieces;
  size_t size;

  explicit Aligned(const std::vector<uint8_t>& bytes, size_t shift = 0)
      : pieces(bytes.size() / 16 + 2), size(bytes.size()) {
    if (size > 0) std::memcpy(pieces[0].bytes + shift, bytes.data(), size);
  }
  const uint8_t* data() const { return pieces[0].bytes; }
};

ModelLoad open(Content content) {
  const Aligned bytes(content.build());
  ModelView model;
  return model.open(bytes.data(), bytes.size);
}

/** What `open` says after a change. */
ModelLoad after(const std::function<void(Content&)>& change) {
  Content content;
  change(content);
  return open(content);
}

void near(const float* values, std::initializer_list<double> expected) {
  size_t i = 0;
  for (const double e : expected) CHECK(values[i++] == doctest::Approx(e).epsilon(1e-6));
}

}  // namespace

TEST_CASE("model: everything in a section can be read where it lies") {
  Content content;
  const Aligned bytes(content.build());
  ModelView model;
  REQUIRE(model.open(bytes.data(), bytes.size) == ModelLoad::kOk);

  CHECK(model.header().scale == 2);
  CHECK(model.nodes().size() == 4);
  CHECK(model.nodes()[1].drawOrder == -2);
  CHECK(model.name(model.nodes()[0].name) == Text("Car"));
  CHECK(model.name(model.nodes()[1].name) == Text(u"Räder"));
  CHECK(model.name(kModelNone).empty());

  const auto parts = model.partsOf(model.meshes()[model.nodes()[1].mesh]);
  REQUIRE(parts.size() == 2);
  const artz::ModelVertexSet& set = model.vertexSets()[parts[0].vertexSet];
  CHECK(set[artz::ModelAttributeUse::kPosition].glType() == 0x1406);  // GL_FLOAT
  CHECK(set[artz::ModelAttributeUse::kNormal].glType() == 0x1400);    // GL_BYTE
  CHECK(set[artz::ModelAttributeUse::kWeights].glType() == 0x1403);   // GL_UNSIGNED_SHORT
  CHECK(set[artz::ModelAttributeUse::kColor].size == 0);
  float x;
  std::memcpy(&x, model.vertices(set) + set.stride, 4);
  CHECK(x == 1);
  const artz::ModelIndexSet& indices = model.indexSets()[parts[0].indexSet];
  uint16_t last;
  std::memcpy(&last, model.indices(indices) + 4, 2);
  CHECK(last == 2);
  CHECK(model.vertices(set) >= bytes.data());
  CHECK(model.indices(indices) + indices.count * indices.size == bytes.data() + bytes.size);

  const artz::ModelMaterial& material = model.materials()[parts[0].material];
  CHECK(material.alphaMode == artz::ModelAlpha::kBlend);
  CHECK(material.baseColor[0] == 0.5f);
  CHECK(model.textures()[material.textures[0]].wrapT == artz::ModelWrap::kMirror);

  const artz::ModelSkin& skin = model.skins()[0];
  CHECK(model.jointsOf(skin)[1] == 3);
  CHECK(model.matricesOf(skin)[13] == 6);
}

TEST_CASE("model: names find the first item that is shown (02 § 2.14.2)") {
  Content content;
  content.nodes[3].name = 2;
  const Aligned bytes(content.build());
  ModelView model;
  REQUIRE(model.open(bytes.data(), bytes.size) == ModelLoad::kOk);
  CHECK(model.findNode(Text("Car")) == 0);
  CHECK(model.findNode(Text(u"Räder")) == 1);
  // Only there as a joint.
  CHECK(model.findNode(Text("Drive")) == kModelNone);
  CHECK(model.findMaterial(Text(u"Räder")) == 0);
  CHECK(model.findMaterial(Text("")) == kModelNone);
  CHECK(model.findClip(Text("Drive")) == 0);
  CHECK(model.findClip(Text("drive")) == kModelNone);
}

TEST_CASE("model: clips at any time (05 § 5.12)") {
  Content content;
  const Aligned bytes(content.build());
  ModelView model;
  REQUIRE(model.open(bytes.data(), bytes.size) == ModelLoad::kOk);
  const auto channels = model.channelsOf(model.clips()[0]);
  const auto sample = [&](uint32_t channel, double time, std::initializer_list<double> expected) {
    float out[4] = {-1, -1, -1, -1};
    artz::sampleModelChannel(model, channels[channel], time, out);
    near(out, expected);
  };
  // Between keys, at them, and before and after all of them.
  sample(0, 0.5, {1, 2, 4});
  sample(0, 1, {2, 4, 8});
  sample(0, 2, {3, 4, 0});
  sample(0, -5, {0, 0, 0});
  sample(0, 3, {4, 4, -8});
  sample(0, 99, {4, 4, -8});
  // Rotations: the same speed all the way, and the shorter way round.
  sample(1, 0.5, {std::sin(0.39269908169872414), 0, 0, std::cos(0.39269908169872414)});
  float out[4];
  artz::sampleModelChannel(model, channels[1], 2, out);
  CHECK(std::abs(out[0]) == doctest::Approx(std::cos(0.39269908169872414)));
  CHECK(std::abs(out[3]) == doctest::Approx(std::sin(0.39269908169872414)));
  // Steps stay until the next key.
  sample(2, 0.999, {0, 0, 0});
  sample(2, 1, {2, 4, 8});
  sample(2, 2.999, {2, 4, 8});
  // One key.
  sample(3, 0, {9, 8, 7});
  sample(3, 2, {9, 8, 7});
  // Curves: through the keys, and in between with the slopes (a hermite curve).
  sample(4, 0, {1, 1, 1});
  sample(4, 0.5, {1.5, 1.5, 1.5});
  // 2 seconds: half of the two values and an eighth of the slopes times the seconds.
  sample(4, 2, {1 + 3 * 2 / 8.0, 1 - 3 * 2 / 8.0, 1 - 3 * 2 / 8.0});
  sample(4, 3, {0, 0, 0});
}

TEST_CASE("model: other versions, places and sizes are refused") {
  Content content;
  const std::vector<uint8_t> bytes = content.build();
  ModelView model;
  const Aligned shifted(bytes, 2);
  CHECK(model.open(shifted.data() + 2, bytes.size()) == ModelLoad::kNotAligned);
  const Aligned moved(bytes, 4);
  CHECK(model.open(moved.data() + 4, bytes.size()) == ModelLoad::kOk);
  CHECK(after([](Content& c) { c.header.version = 2; }) == ModelLoad::kWrongVersion);
  CHECK(after([](Content& c) { c.header.magic[0] = 'h'; }) == ModelLoad::kDamaged);
  const Aligned good(bytes);
  for (size_t size = 0; size < bytes.size(); size++) {
    REQUIRE(model.open(good.data(), size) != ModelLoad::kOk);
  }
  // The space behind the bytes is there, but does not belong to the section.
  CHECK(model.open(good.data(), bytes.size() + 1) == ModelLoad::kDamaged);
  CHECK(model.nodes().size() == 0);
  CHECK(model.open(good.data(), bytes.size()) == ModelLoad::kOk);
}

TEST_CASE("model: everything that a renderer relies on is checked") {
  const float infinite = std::nanf("");
  const std::vector<std::function<void(Content&)>> mistakes = {
      [](Content& c) { c.header.scale = 0; },
      [&](Content& c) { c.header.scale = infinite; },
      [](Content& c) { c.header.boxMin[0] = 2; },
      [](Content& c) { c.header.triangles = 5; },
      [](Content& c) { c.header.shownNodeCount = 5; },
      // Nodes.
      [](Content& c) { c.nodes[0].name = 3; },
      [](Content& c) { c.nodes[1].parent = 1; },
      [](Content& c) { c.nodes[1].parent = 2; },
      [](Content& c) { c.nodes[1].mesh = 1; },
      [](Content& c) { c.nodes[1].skin = 1; },
      [](Content& c) { c.nodes[0].skin = 0; },
      [](Content& c) { c.nodes[3].mesh = 0, c.header.triangles = 6; },
      [&](Content& c) { c.nodes[2].rotation[2] = infinite; },
      [&](Content& c) { c.nodes[2].drawOrder = infinite; },
      // Meshes and parts.
      [](Content& c) { c.meshes[0].firstPart = 1; },
      [](Content& c) { c.meshes[0].partCount = 1; },
      [](Content& c) { c.meshes[0].partCount = 3; },
      [](Content& c) { c.meshes[0].joints = 1; },
      [](Content& c) { c.meshes[0].triangles = 1; },
      [](Content& c) { c.parts[0].vertexSet = 1; },
      [](Content& c) { c.parts[0].indexSet = 1; },
      [](Content& c) { c.parts[1].material = 2; },
      [](Content& c) { c.parts[1].boxMin[1] = 2; },
      // Vertices.
      [](Content& c) { c.vertexSets[0].offset = 16; },
      [](Content& c) { c.vertexSets[0].count = 4; },
      [](Content& c) { c.vertexSets[0].count = 2; },
      [](Content& c) { c.vertexSets[0].stride = 32; },
      [](Content& c) { c.vertexSets[0].stride = 24; },
      [](Content& c) { c.vertexSets[0].joints = 3; },
      [](Content& c) { c.vertexSets[0].attributes[0] = {}; },
      [](Content& c) { c.vertexSets[0].attributes[0].size = 4; },
      [](Content& c) { c.vertexSets[0].attributes[0].type = 5; },
      [](Content& c) { c.vertexSets[0].attributes[0].normalized = 1; },
      [](Content& c) { c.vertexSets[0].attributes[1] = {}; },  // lit, without normals
      [](Content& c) { c.vertexSets[0].attributes[1].offset = 14; },
      [](Content& c) { c.vertexSets[0].attributes[1].type = 1; },
      [](Content& c) { c.vertexSets[0].attributes[6] = {}; },
      [](Content& c) { c.vertexSets[0].attributes[7] = {}; },
      [](Content& c) { c.vertexSets[0].attributes[7].normalized = 0; },
      [](Content& c) { c.vertexSets[0].attributes[7].offset = 24; },
      [](Content& c) { c.vertices[8] = 0x7f800000; },  // a place of infinity
      [](Content& c) { c.vertices.push_back(0); },
      // Indices.
      [](Content& c) { c.indices[1] = 3; },
      [](Content& c) { c.indices[1] = 3, c.indexSets[0].limit = 4; },
      [](Content& c) { c.indices[1] = 0xffff, c.indexSets[0].limit = 0x10000; },
      [](Content& c) { c.indexSets[0].count = 2; },
      [](Content& c) { c.indexSets[0].count = 6; },
      [](Content& c) { c.indexSets[0].size = 3; },
      [](Content& c) { c.indexSets[0].size = 4; },
      // Materials.
      [](Content& c) { c.materials[0].alphaMode = static_cast<artz::ModelAlpha>(3); },
      [](Content& c) { c.materials[0].unlit = 2; },
      [&](Content& c) { c.materials[0].specularColor[2] = infinite; },
      [](Content& c) { c.materials[0].textures[9] = 1; },
      [](Content& c) { c.textures[0].picture = 2; },
      [](Content& c) { c.textures[0].coordinates = 2; },
      [](Content& c) { c.textures[0].minify = static_cast<artz::ModelFilter>(6); },
      [&](Content& c) { c.textures[0].transform[5] = infinite; },
      // Skins.
      [](Content& c) { c.skins[0].jointCount = 1; },
      [](Content& c) { c.skins[0].jointCount = 3; },
      [](Content& c) { c.skins[0].matrices = static_cast<uint32_t>(c.numbers.size()) - 31; },
      [](Content& c) { c.joints[0] = 4; },
      [](Content& c) { c.joints.pop_back(), c.skins[0].jointCount = 1; },
      // Clips.
      [](Content& c) { c.clips[0].channelCount = 6; },
      [](Content& c) { c.clips[1].firstChannel = 4; },
      [](Content& c) { c.clips[0].duration = -1; },
      [](Content& c) { c.channels[0].node = 4; },
      [](Content& c) { c.channels[0].path = static_cast<artz::ModelPath>(3); },
      [](Content& c) { c.channels[0].interpolation = static_cast<artz::ModelInterpolation>(3); },
      [](Content& c) { c.channels[0].timeline = 2; },
      [](Content& c) { c.channels[4].values++; },
      [](Content& c) { c.timelines[1].first = 4; },
      [](Content& c) { c.timelines[1].count = 0; },
      [](Content& c) { c.numbers[1] = 4; },  // later than the key after it
      [&](Content& c) { c.numbers.back() = infinite; },
      // Names.
      [](Content& c) { c.texts[0] = 100; },
      [](Content& c) { c.texts[1] = 100; },
      [](Content& c) { c.texts[3] = 5; },
      [](Content& c) { c.texts[3] = 2; },
      [](Content& c) { c.texts[7] = 0x80; },
  };
  REQUIRE(open(Content()) == ModelLoad::kOk);
  for (size_t i = 0; i < mistakes.size(); i++) {
    CAPTURE(i);
    CHECK(after(mistakes[i]) == ModelLoad::kDamaged);
  }
}

TEST_CASE("model: an unlit part needs no normals") {
  CHECK(after([](Content& c) {
          c.vertexSets[0].attributes[1] = {};
          c.materials[0].unlit = c.materials[1].unlit = 1;
        }) == ModelLoad::kOk);
}

TEST_CASE("model: damaged sections never break anything") {
  Content content;
  const std::vector<uint8_t> bytes = content.build();
  const Aligned good(bytes);
  ModelView model;
  REQUIRE(model.open(good.data(), bytes.size()) == ModelLoad::kOk);
  const size_t tables = proof::tableSize(model, good.data());
  uint64_t sum = 0;
  int opened = 0;
  for (uint32_t seed = 0; seed < 20000; seed++) {
    const Aligned damaged(proof::damage(bytes.data(), bytes.size(), tables, seed));
    if (model.open(damaged.data(), damaged.size) != ModelLoad::kOk) continue;
    opened++;
    sum += proof::walk(model);
  }
  // Some changes are harmless: another color, another name.
  CHECK(opened > 1000);
  CHECK(opened < 15000);
  CHECK(sum != 0);
}
