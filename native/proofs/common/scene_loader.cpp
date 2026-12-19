#include "common/scene_loader.h"

#include <algorithm>
#include <cmath>

#include "artz/host/nodes.h"

namespace proof {

using artz::render::Node;
using artz::render::NodeType;

namespace {

const Value* findNode(const Value& all, double id) {
  const Value* found = nullptr;
  for (const Value& v : all.list) {
    if (v["id"].num(-1) == id) found = &v;
  }
  return found;
}

std::unique_ptr<Node> build(Scene& scene, const Value& all, double id) {
  const Value* found = findNode(all, id);
  if (found == nullptr) return nullptr;
  const Value& v = *found;
  NodeType type = NodeType::kGroup;
  artz::host::nodeType(v["type"].str(), type);
  auto n = std::make_unique<Node>();
  const auto& m = v["transform"].list;
  if (m.size() == 6) {
    n->transform = {m[0].number, m[1].number, m[2].number, m[3].number, m[4].number, m[5].number};
  }
  n->width = v["size"]["width"].num();
  n->height = v["size"]["height"].num();
  n->visible = v["visible"].flag(true);
  artz::host::readNode(*n, type, v["props"], v["label"].str());
  if (type == NodeType::kViewport) {
    n->content = std::to_string(static_cast<long long>(id));
    auto viewport = std::make_unique<Scene::Viewport>();
    viewport->node = n.get();
    scene.viewports.push_back(std::move(viewport));
    return n;
  }
  for (const Value& c : v["children"].list) {
    if (auto child = build(scene, all, c.num(-1))) n->add(std::move(child));
  }
  return n;
}

}  // namespace

namespace {

std::string plain(artz::Text t) {
  std::string out;
  for (uint32_t i = 0; i < t.length(); i++) out += static_cast<char>(t[i]);
  return out;
}

/** A text among the settings of an asset. */
std::string setting(const artz::Package& package, const artz::PackageAsset& asset, const char* name) {
  artz::PackedCursor at = asset.settings;
  if (at.tag() != artz::PackedTag::kObject) return "";
  for (uint32_t n = at.number(); n > 0; n--) {
    const bool wanted = plain(package.text(at.number())) == name;
    artz::PackedCursor value = at;
    at.skipValue();
    if (wanted && value.tag() == artz::PackedTag::kText) return plain(package.text(value.number()));
  }
  return "";
}

}  // namespace

void naturalSize(const artz::Package& package, const artz::PackageAsset& asset, double& width,
                 double& height) {
  artz::PackedCursor at = asset.settings;
  if (at.tag() != artz::PackedTag::kObject) return;
  for (uint32_t n = at.number(); n > 0; n--) {
    const std::string name = plain(package.text(at.number()));
    artz::PackedCursor value = at;
    at.skipValue();
    double* const to = name == "naturalWidth" ? &width : name == "naturalHeight" ? &height : nullptr;
    if (to == nullptr) continue;
    const artz::PackedTag tag = value.tag();
    if (tag == artz::PackedTag::kWhole) *to = value.signedNumber();
    if (tag == artz::PackedTag::kNumber) *to = value.real();
  }
}

const artz::PackageAsset* findAsset(const Scene& scene, artz::AssetKind kind, const std::string& id) {
  const artz::Package& package = scene.package;
  for (uint32_t i = 0; i < package.assetCount(); i++) {
    const artz::PackageAsset& a = package.asset(i);
    if (a.kind == kind && a.sectionCount > 0 && plain(package.text(a.id)) == id) return &a;
  }
  return nullptr;
}

namespace {

using artz::render::Node3D;
using artz::render::Node3DType;

std::unique_ptr<Node3D> build3d(const Value& all, double id, std::vector<Node3DRecord>& nodes,
                                std::vector<std::pair<double, Node3D*>>& ids) {
  const Value* found = findNode(all, id);
  if (found == nullptr) return nullptr;
  const Value& v = *found;
  const Value& p = v["props"];
  Node3DType type = Node3DType::kGroup;
  artz::host::node3DType(v["type"].str(), type);
  auto n = std::make_unique<Node3D>();
  artz::host::readTransform3D(*n, v["transform3d"]);
  n->visible = v["visible"].flag(true);
  artz::host::readNode3D(*n, type, p);
  nodes.push_back({n.get(), &p, &v["clips"]});
  ids.emplace_back(id, n.get());
  for (const Value& c : v["children"].list) {
    if (auto child = build3d(all, c.num(-1), nodes, ids)) n->add(std::move(child));
  }
  return n;
}

}  // namespace

void loadScenes(Scene& scene, std::vector<Node3DRecord>& nodes) {
  const Value& all = scene.recording.root["nodes"];
  for (const auto& viewport : scene.viewports) {
    // `build` left the number of the node in its content.
    const Value& v = *findNode(all, std::stod(viewport->node->content));
    std::vector<std::pair<double, Node3D*>> ids;
    if (!v["children"].list.empty()) {
      viewport->scene = build3d(all, v["children"].list[0].num(-1), nodes, ids);
    }
    artz::render::View3D& view = viewport->view;
    const Value& o = v["viewport"];
    view.scene = viewport->scene.get();
    for (const auto& [id, node] : ids) {
      if (o["camera"].kind == Value::kNumber && id == o["camera"].number) view.camera = node;
    }
    artz::host::readView(view, viewport->renderScale, o);
  }
}

std::unique_ptr<Scene> loadScene(const std::vector<uint8_t>& bytes, std::string& error) {
  auto scene = std::make_unique<Scene>();
  scene->recording = parseRecording(bytes);
  const Value& root = scene->recording.root;
  if (root.isNull()) {
    error = "not a recording";
    return nullptr;
  }
  scene->name = root["name"].str();
  scene->width = static_cast<int>(root["width"].num());
  scene->height = static_cast<int>(root["height"].num());
  scene->resolution = root["resolution"].num(1);
  scene->background = parseColor(root["background"], {0, 0, 0, 1});
  const Bytes* packed = scene->recording.file("package");
  if (packed == nullptr) {
    error = "the recording has no package";
    return nullptr;
  }
  const artz::PackageError problem = scene->package.open(packed->data(), packed->size());
  if (problem != artz::PackageError::kNone) {
    error = artz::packageErrorText(problem);
    return nullptr;
  }
  const artz::Package& package = scene->package;
  for (uint32_t i = 0; i < package.assetCount(); i++) {
    const artz::PackageAsset& a = package.asset(i);
    if (a.kind != artz::AssetKind::kFont || a.sectionCount == 0) continue;
    artz::PackedCursor sections = a.sections;
    const artz::PackageSection& font = package.section(artz::SectionKind::kFont, sections.number());
    const std::string family = setting(package, a, "family");
    scene->fonts.add(family, font.bytes, font.size, setting(package, a, "style") == "italic");
    // The built-in font comes last.
    scene->fonts.setDefaultFamily(family);
  }
  scene->root = build(*scene, root["nodes"], root["root"].num(-1));
  if (!scene->root) {
    error = "the recording is empty";
    return nullptr;
  }
  return scene;
}

}  // namespace proof
