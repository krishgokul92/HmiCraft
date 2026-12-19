/**
 * Reads models in the form of the package (12 § 12.10).
 *
 *   proof_model dump <out folder> <model.modl>...   what the engine sees, as JSON for
 *                                                   tools/model-compare.mts
 *   proof_model damage <count> <model.modl>...      opens that many damaged copies of each
 *   proof_model bundle <file>                       opens the sections of tools/model-damage.mts
 */
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "common/recording.h"
#include "artz/memory.h"
#include "artz/model.h"
#include "model/walk.h"

namespace {

using artz::ModelAttributeUse;
using artz::ModelView;

/** Columns first. */
struct Matrix {
  double m[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
};

Matrix multiply(const Matrix& a, const Matrix& b) {
  Matrix out;
  for (int c = 0; c < 4; c++) {
    for (int r = 0; r < 4; r++) {
      double sum = 0;
      for (int k = 0; k < 4; k++) sum += a.m[k * 4 + r] * b.m[c * 4 + k];
      out.m[c * 4 + r] = sum;
    }
  }
  return out;
}

struct Pose {
  float position[3];
  float rotation[4];
  float scale[3];
};

Matrix compose(const Pose& p) {
  const double x = p.rotation[0], y = p.rotation[1], z = p.rotation[2], w = p.rotation[3];
  const double sx = p.scale[0], sy = p.scale[1], sz = p.scale[2];
  Matrix out;
  double* m = out.m;
  m[0] = (1 - 2 * (y * y + z * z)) * sx;
  m[1] = 2 * (x * y + w * z) * sx;
  m[2] = 2 * (x * z - w * y) * sx;
  m[4] = 2 * (x * y - w * z) * sy;
  m[5] = (1 - 2 * (x * x + z * z)) * sy;
  m[6] = 2 * (y * z + w * x) * sy;
  m[8] = 2 * (x * z + w * y) * sz;
  m[9] = 2 * (y * z - w * x) * sz;
  m[10] = (1 - 2 * (x * x + y * y)) * sz;
  for (int k = 0; k < 3; k++) m[12 + k] = p.position[k];
  return out;
}

/** Writes JSON. */
class Json {
 public:
  explicit Json(std::FILE* file) : file_(file) {}

  void open(char c) {
    separate();
    std::fputc(c, file_);
    first_ = true;
  }
  void close(char c) {
    std::fputc(c, file_);
    first_ = false;
  }
  void key(const char* name) {
    separate();
    std::fprintf(file_, "\"%s\":", name);
    first_ = true;
  }
  void number(double v) {
    separate();
    std::fprintf(file_, "%.17g", v);
  }
  void text(artz::Text t) {
    separate();
    std::fputc('"', file_);
    for (uint32_t i = 0; i < t.length(); i++) std::fprintf(file_, "\\u%04x", t[i]);
    std::fputc('"', file_);
  }
  void none() {
    separate();
    std::fputs("null", file_);
  }

  void field(const char* name, double v) {
    key(name);
    number(v);
  }
  template <class T>
  void field(const char* name, const T* list, size_t count) {
    key(name);
    open('[');
    for (size_t i = 0; i < count; i++) number(static_cast<double>(list[i]));
    close(']');
  }

 private:
  void separate() {
    if (!first_) std::fputc(',', file_);
    first_ = false;
  }

  std::FILE* file_;
  bool first_ = true;
};

/** The numbers of an attribute, as a shader gets them. */
std::vector<double> read(const ModelView& model, const artz::ModelVertexSet& set,
                         ModelAttributeUse use) {
  const artz::ModelAttribute& a = set[use];
  std::vector<double> out;
  for (uint32_t v = 0; v < set.count; v++) {
    const uint8_t* at = model.vertices(set) + size_t{v} * set.stride + a.offset;
    for (uint32_t k = 0; k < a.size; k++) {
      double number = 0;
      double most = 1;
      const auto load = [&](auto sample, double largest) {
        std::memcpy(&sample, at + k * sizeof sample, sizeof sample);
        number = static_cast<double>(sample);
        most = largest;
      };
      switch (a.glType()) {
        case 0x1400:
          load(int8_t{}, 127);
          break;
        case 0x1401:
          load(uint8_t{}, 255);
          break;
        case 0x1402:
          load(int16_t{}, 32767);
          break;
        case 0x1403:
          load(uint16_t{}, 65535);
          break;
        default:
          load(float{}, 1);
          break;
      }
      out.push_back(a.normalized != 0 ? std::fmax(number / most, -1) : number);
    }
  }
  return out;
}

std::vector<uint32_t> readIndices(const ModelView& model, const artz::ModelIndexSet& set) {
  std::vector<uint32_t> out(set.count);
  for (uint32_t i = 0; i < set.count; i++) {
    std::memcpy(&out[i], model.indices(set) + size_t{i} * set.size, set.size);
  }
  return out;
}

std::vector<Pose> restPose(const ModelView& model) {
  std::vector<Pose> out;
  for (const auto& n : model.nodes()) {
    Pose p;
    std::memcpy(p.position, n.position, sizeof p.position);
    std::memcpy(p.rotation, n.rotation, sizeof p.rotation);
    std::memcpy(p.scale, n.scale, sizeof p.scale);
    out.push_back(p);
  }
  return out;
}

std::vector<Matrix> worldsOf(const ModelView& model, const std::vector<Pose>& poses) {
  std::vector<Matrix> out;
  for (uint32_t i = 0; i < model.nodes().size(); i++) {
    const uint32_t parent = model.nodes()[i].parent;
    const Matrix own = compose(poses[i]);
    out.push_back(parent == artz::kModelNone ? own : multiply(out[parent], own));
  }
  return out;
}

/** Where the vertices of every shown part are in the world, one list per node and part. */
void dumpPose(Json& json, const ModelView& model, const std::vector<Pose>& poses) {
  const std::vector<Matrix> worlds = worldsOf(model, poses);
  json.key("worlds");
  json.open('[');
  for (uint32_t i = 0; i < model.header().shownNodeCount; i++) {
    json.open('[');
    for (const double v : worlds[i].m) json.number(v);
    json.close(']');
  }
  json.close(']');
  json.key("positions");
  json.open('[');
  for (uint32_t i = 0; i < model.nodes().size(); i++) {
    const auto& node = model.nodes()[i];
    if (node.mesh == artz::kModelNone) continue;
    for (const auto& part : model.partsOf(model.meshes()[node.mesh])) {
      const auto& set = model.vertexSets()[part.vertexSet];
      const std::vector<double> at = read(model, set, ModelAttributeUse::kPosition);
      const std::vector<double> joints = read(model, set, ModelAttributeUse::kJoints);
      const std::vector<double> weights = read(model, set, ModelAttributeUse::kWeights);
      const bool bent = node.skin != artz::kModelNone && !joints.empty();
      std::vector<Matrix> bones;
      if (bent) {
        const auto& skin = model.skins()[node.skin];
        const auto list = model.jointsOf(skin);
        for (uint32_t k = 0; k < list.size(); k++) {
          Matrix rest;
          for (int c = 0; c < 16; c++) rest.m[c] = model.matricesOf(skin)[k * 16 + c];
          bones.push_back(multiply(worlds[list[k]], rest));
        }
      }
      json.open('[');
      for (size_t v = 0; v < set.count; v++) {
        double sum[3] = {};
        for (size_t k = 0; k < (bent ? 4u : 1u); k++) {
          const Matrix& m = bent ? bones[static_cast<size_t>(joints[v * 4 + k])] : worlds[i];
          const double weight = bent ? weights[v * 4 + k] : 1;
          for (size_t r = 0; r < 3; r++) {
            sum[r] += weight * (m.m[r] * at[v * 3] + m.m[4 + r] * at[v * 3 + 1] +
                                m.m[8 + r] * at[v * 3 + 2] + m.m[12 + r]);
          }
        }
        for (const double s : sum) json.number(s);
      }
      json.close(']');
    }
  }
  json.close(']');
}

void dumpClips(Json& json, const ModelView& model) {
  json.key("clips");
  json.open('[');
  for (const auto& clip : model.clips()) {
    json.open('{');
    json.key("name");
    json.text(model.name(clip.name));
    json.field("duration", clip.duration);
    json.key("poses");
    json.open('[');
    // Also exactly at the start and the end, and a little outside.
    for (const double t : {-0.1, 0.0, 0.13, 0.25, 0.5, 0.61, 0.875, 1.0, 1.1}) {
      const double time = t * clip.duration;
      std::vector<Pose> poses = restPose(model);
      for (const auto& channel : model.channelsOf(clip)) {
        Pose& p = poses[channel.node];
        float* out = channel.path == artz::ModelPath::kPosition   ? p.position
                     : channel.path == artz::ModelPath::kRotation ? p.rotation
                                                                : p.scale;
        artz::sampleModelChannel(model, channel, time, out);
      }
      json.open('{');
      json.field("time", time);
      dumpPose(json, model, poses);
      json.close('}');
    }
    json.close(']');
    json.close('}');
  }
  json.close(']');
}

void dumpMaterials(Json& json, const ModelView& model) {
  json.key("materials");
  json.open('[');
  for (const auto& m : model.materials()) {
    json.open('{');
    json.key("name");
    if (m.name == artz::kModelNone) json.none();
    else json.text(model.name(m.name));
    json.field("alphaMode", static_cast<double>(m.alphaMode));
    json.field("doubleSided", m.doubleSided);
    json.field("unlit", m.unlit);
    json.field("baseColor", m.baseColor, 4);
    json.field("metallic", m.metallic);
    json.field("roughness", m.roughness);
    json.field("emissive", m.emissive, 3);
    json.field("emissiveStrength", m.emissiveStrength);
    json.field("normalScale", m.normalScale);
    json.field("occlusionStrength", m.occlusionStrength);
    json.field("alphaCutoff", m.alphaCutoff);
    json.field("clearcoat", m.clearcoat);
    json.field("clearcoatRoughness", m.clearcoatRoughness);
    json.field("clearcoatNormalScale", m.clearcoatNormalScale);
    json.field("ior", m.ior);
    json.field("specular", m.specular);
    json.field("specularColor", m.specularColor, 3);
    json.field("baseColorSrgb", m.baseColorSrgb, 4);
    json.field("emissiveSrgb", m.emissiveSrgb, 4);
    json.key("textures");
    json.open('[');
    for (const uint32_t number : m.textures) {
      if (number == artz::kModelNone) {
        json.none();
        continue;
      }
      const artz::ModelTexture& t = model.textures()[number];
      json.open('{');
      json.field("picture", t.picture);
      json.field("coordinates", t.coordinates);
      json.field("wrapS", static_cast<double>(t.wrapS));
      json.field("wrapT", static_cast<double>(t.wrapT));
      json.field("magnify", static_cast<double>(t.magnify));
      json.field("minify", static_cast<double>(t.minify));
      json.field("transform", t.transform, 6);
      json.close('}');
    }
    json.close(']');
    json.close('}');
  }
  json.close(']');
}

void dump(Json& json, const ModelView& model) {
  const artz::ModelHeader& h = model.header();
  json.open('{');
  json.field("scale", h.scale);
  json.field("triangles", h.triangles);
  json.field("boxMin", h.boxMin, 3);
  json.field("boxMax", h.boxMax, 3);
  json.field("pictures", h.pictureCount);
  json.field("shown", h.shownNodeCount);
  json.key("nodes");
  json.open('[');
  for (const auto& n : model.nodes()) {
    json.open('{');
    json.key("name");
    if (n.name == artz::kModelNone) json.none();
    else json.text(model.name(n.name));
    json.field("parent", n.parent == artz::kModelNone ? -1 : static_cast<double>(n.parent));
    json.field("mesh", n.mesh == artz::kModelNone ? -1 : static_cast<double>(n.mesh));
    json.field("skin", n.skin == artz::kModelNone ? -1 : static_cast<double>(n.skin));
    json.field("drawOrder", n.drawOrder);
    json.close('}');
  }
  json.close(']');
  json.key("meshes");
  json.open('[');
  for (const auto& mesh : model.meshes()) {
    json.open('[');
    for (const auto& part : model.partsOf(mesh)) {
      json.number(static_cast<double>(&part - model.parts().data()));
    }
    json.close(']');
  }
  json.close(']');
  json.key("parts");
  json.open('[');
  static const char* const kNames[] = {"position", "normal", "tangent", "uv",
                                       "uv1",      "color",  "joints",  "weights"};
  for (const auto& part : model.parts()) {
    const auto& set = model.vertexSets()[part.vertexSet];
    json.open('{');
    json.field("material", part.material);
    json.field("boxMin", part.boxMin, 3);
    json.field("boxMax", part.boxMax, 3);
    json.field("stride", set.stride);
    const std::vector<uint32_t> indices = readIndices(model, model.indexSets()[part.indexSet]);
    json.field("indices", indices.data(), indices.size());
    for (size_t i = 0; i < static_cast<size_t>(ModelAttributeUse::kCount); i++) {
      if (set.attributes[i].size == 0) continue;
      const std::vector<double> numbers = read(model, set, static_cast<ModelAttributeUse>(i));
      json.field(kNames[i], numbers.data(), numbers.size());
    }
    json.close('}');
  }
  json.close(']');
  dumpMaterials(json, model);
  json.key("rest");
  json.open('{');
  dumpPose(json, model, restPose(model));
  json.close('}');
  dumpClips(json, model);
  json.close('}');
}

/** A block with exactly these bytes, so that a tool finds reads past the end. */
class Block {
 public:
  explicit Block(const std::vector<uint8_t>& bytes)
      : data_(static_cast<uint8_t*>(std::malloc(bytes.size()))), size_(bytes.size()) {
    if (size_ > 0) std::memcpy(data_, bytes.data(), size_);
  }
  ~Block() { std::free(data_); }
  Block(const Block&) = delete;
  Block& operator=(const Block&) = delete;
  const uint8_t* data() const { return data_; }
  size_t size() const { return size_; }

 private:
  uint8_t* data_;
  size_t size_;
};

std::string nameOf(const std::string& path) {
  const size_t slash = path.find_last_of("/\\");
  return path.substr(slash == std::string::npos ? 0 : slash + 1);
}

/** Every section in the file must be right. */
int openBundle(const char* path) {
  const std::vector<uint8_t> bytes = proof::readFile(path);
  uint64_t sum = 0;
  int count = 0;
  for (size_t at = 0; at + 16 <= bytes.size(); count++) {
    uint32_t size;
    std::memcpy(&size, &bytes[at], 4);
    const auto start = bytes.begin() + static_cast<std::ptrdiff_t>(at + 16);
    const Block section(std::vector<uint8_t>(start, start + static_cast<std::ptrdiff_t>(size)));
    ModelView model;
    const artz::ModelLoad result = model.open(section.data(), section.size());
    if (result != artz::ModelLoad::kOk) {
      std::printf("section %d: error %d\n", count, static_cast<int>(result));
      return 1;
    }
    sum += proof::walk(model);
    at += 16 + (size_t{size} + 15) / 16 * 16;
  }
  std::printf("%d sections, all right (%llx)\n", count, static_cast<unsigned long long>(sum));
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc == 3 && std::strcmp(argv[1], "bundle") == 0) return openBundle(argv[2]);
  if (argc < 4) return 2;
  const bool dumping = std::strcmp(argv[1], "dump") == 0;
  const int count = dumping ? 0 : std::atoi(argv[2]);
  long long refused = 0;
  long long opened = 0;
  double slowest = 0;
  uint64_t sum = 0;
  for (int i = 3; i < argc; i++) {
    const std::vector<uint8_t> bytes = proof::readFile(argv[i]);
    const Block file(bytes);
    ModelView model;
    const artz::ModelLoad result = model.open(file.data(), file.size());
    if (result != artz::ModelLoad::kOk) {
      std::printf("%s: error %d\n", argv[i], static_cast<int>(result));
      return 1;
    }
    sum += proof::walk(model);
    if (dumping) {
      const std::string out = std::string(argv[2]) + "/" + nameOf(argv[i]) + ".json";
      std::FILE* f = std::fopen(out.c_str(), "wb");
      if (f == nullptr) return 1;
      Json json(f);
      dump(json, model);
      std::fclose(f);
      const auto start = std::chrono::steady_clock::now();
      for (int k = 0; k < 20; k++) {
        sum += static_cast<uint64_t>(model.open(file.data(), file.size()));
      }
      const std::chrono::duration<double, std::milli> ms = std::chrono::steady_clock::now() - start;
      std::printf("%-44s %8zu bytes, checked in %.3f ms\n", nameOf(argv[i]).c_str(), bytes.size(),
                  ms.count() / 20);
      continue;
    }
    const size_t tables = proof::tableSize(model, file.data());
    for (int k = 0; k < count; k++) {
      const auto seed = static_cast<uint32_t>(k + i * 1000003);
      const Block damaged(proof::damage(bytes.data(), bytes.size(), tables, seed));
      ModelView copy;
      const auto begin = std::chrono::steady_clock::now();
      if (copy.open(damaged.data(), damaged.size()) == artz::ModelLoad::kOk) {
        opened++;
        sum += proof::walk(copy);
      } else {
        refused++;
      }
      const std::chrono::duration<double, std::milli> t = std::chrono::steady_clock::now() - begin;
      if (t.count() > slowest) slowest = t.count();
    }
  }
  if (!dumping) {
    std::printf("%lld damaged copies: %lld refused, %lld still right and read completely; "
                "slowest %.1f ms (%llx)\n",
                refused + opened, refused, opened, slowest, static_cast<unsigned long long>(sum));
  }
  return 0;
}
