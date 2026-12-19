#include "common/player.h"

#include <algorithm>
#include <cmath>

#include "artz/host/nodes.h"
#include "artz/picture.h"

namespace proof {

using namespace artz::render;

Player::~Player() = default;

bool Player::open(const std::vector<uint8_t>& recording, std::string& error) {
  renderer_.reset();
  renderer3d_.reset();
  for (auto* numbers : {&pictures_, &models_, &environments_, &colorMaps_}) numbers->clear();
  scene_ = loadScene(recording, error);
  if (!scene_) return false;
  renderer_ = Renderer2D::create(gl_, scene_->fonts, error);
  if (renderer_ == nullptr) return false;
  loadPictures(*scene_->root);
  if (!scene_->viewports.empty() && !load3d(error)) return false;
  return true;
}

/** Uploads the pictures that images show. */
void Player::loadPictures(Node& node) {
  if (node.type == NodeType::kImage && !node.content.empty()) {
    const artz::PackageAsset* asset = findAsset(*scene_, artz::AssetKind::kImage, node.content);
    artz::Picture info;
    const SectionBytes s = asset == nullptr ? SectionBytes{} : sections(*asset).front();
    if (s.bytes != nullptr && artz::readPicture(s.bytes, s.size, info) == artz::PictureLoad::kOk) {
      uint32_t& picture = pictures_[node.content];
      if (picture == 0) picture = renderer_->addPicture(s.bytes, s.size);
      node.picture = picture;
      node.naturalWidth = info.originalWidth;
      node.naturalHeight = info.originalHeight;
      naturalSize(scene_->package, *asset, node.naturalWidth, node.naturalHeight);
    }
    // The recordings are made in the mode of the editor, which shows what is missing.
    node.missing = node.picture == 0;
  }
  for (const auto& child : node.children) loadPictures(*child);
}


/** The sections of an asset, in their order. A model comes before its pictures. */
std::vector<SectionBytes> Player::sections(const artz::PackageAsset& asset) const {
  std::vector<SectionBytes> out;
  artz::PackedCursor at = asset.sections;
  for (uint32_t i = 0; i < asset.sectionCount; i++) {
    const artz::SectionKind kind = asset.kind == artz::AssetKind::kModel && i == 0
                                     ? artz::SectionKind::kModel
                                 : asset.kind == artz::AssetKind::kEnvironment
                                     ? artz::SectionKind::kLight
                                     : artz::SectionKind::kPicture;
    const artz::PackageSection& s = scene_->package.section(kind, at.number());
    out.push_back({s.bytes, s.size});
  }
  return out;
}

bool Player::load3d(std::string& error) {
  renderer3d_ = Renderer3D::create(gl_, error);
  if (renderer3d_ == nullptr) return false;
  std::vector<Node3DRecord> nodes;
  loadScenes(*scene_, nodes);
  for (const Node3DRecord& n : nodes) dress(n);
  for (const auto& v : scene_->viewports) renderer3d_->prepare(v->view);
  draw3d();
  return true;
}

/** Gives a 3D node its assets, and finds the materials, parts and clips its settings name. */
void Player::dress(const Node3DRecord& record) {
  Node3D& n = *record.node;
  const Value& props = *record.props;
  if (n.type == Node3DType::kScene) {
    const std::string id = props["envMap"].str();
    const artz::PackageAsset* asset = findAsset(*scene_, artz::AssetKind::kEnvironment, id);
    if (asset == nullptr) return;
    uint32_t& number = environments_[id];
    if (number == 0) number = renderer3d_->addEnvironment(sections(*asset).front());
    n.environment = number;
    return;
  }
  if (n.type != Node3DType::kModel) return;
  const std::string id = props["asset"].str();
  const artz::PackageAsset* asset = findAsset(*scene_, artz::AssetKind::kModel, id);
  if (asset == nullptr) return;
  uint32_t& number = models_[id];
  if (number == 0) {
    const auto all = sections(*asset);
    number = renderer3d_->addModel(all[0], all.data() + 1, all.size() - 1);
  }
  n.model = number;
  const artz::ModelView* model = renderer3d_->model(number);
  if (model == nullptr) return;

  artz::host::readOverrides(n, *model, props, [&](const std::string& image) -> uint32_t {
    const artz::PackageAsset* found = findAsset(*scene_, artz::AssetKind::kImage, image);
    if (found == nullptr) return 0;
    uint32_t& map = colorMaps_[image];
    if (map == 0) map = renderer3d_->addColorMap(sections(*found).front());
    return map;
  });
  artz::host::readClips(n, *model, *record.clips);
}

Matrix Player::view() const {
  return {scene_->resolution, 0, 0, scene_->resolution, 0, 0};
}

/** Draws the scenes that changed into their textures. */
void Player::draw3d() {
  stats3d_ = {};
  for (const auto& v : scene_->viewports) {
    Node& n = *v->node;
    if (!(n.width > 0 && n.height > 0)) continue;
    const double scale = v->renderScale * scene_->resolution;
    const auto size = [&](double side) {
      return static_cast<int>(std::clamp(std::round(side * scale), 1.0, 4096.0));
    };
    v->view.aspect = n.width / n.height;
    bool drawn = false;
    n.texture = renderer3d_->draw(v->view, size(n.width), size(n.height), &drawn);
    if (!drawn) continue;
    n.touchDrawing();
    const FrameStats3D& s = renderer3d_->stats();
    stats3d_.drawCalls += s.drawCalls;
    stats3d_.triangles += s.triangles;
    stats3d_.programs += s.programs;
  }
}

std::vector<uint8_t> Player::picture() {
  // A picture with fewer px than the screen is shown enlarged, as a browser does with `pixelated`.
  const double resolution = scene_->resolution;
  const int w = static_cast<int>(std::lround(scene_->width * resolution));
  const int h = static_cast<int>(std::lround(scene_->height * resolution));
  draw3d();
  GLuint texture = 0;
  GLuint framebuffer = 0;
  gl_.GenTextures(1, &texture);
  gl_.BindTexture(GL_TEXTURE_2D, texture);
  gl_.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, w, h);
  gl_.GenFramebuffers(1, &framebuffer);
  gl_.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl_.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  renderer_->draw(*scene_->root, view(), w, h, scene_->background, framebuffer, resolution);

  std::vector<uint8_t> rows(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
  gl_.PixelStorei(GL_PACK_ALIGNMENT, 1);
  gl_.ReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, rows.data());
  gl_.DeleteFramebuffers(1, &framebuffer);
  gl_.DeleteTextures(1, &texture);

  std::vector<uint8_t> out;
  out.reserve(static_cast<size_t>(scene_->width) * static_cast<size_t>(scene_->height) * 4);
  const auto from = [](int at, int size, int there) {
    return std::min(there - 1, static_cast<int>((at + 0.5) * there / size));
  };
  for (int y = 0; y < scene_->height; y++) {
    const int row = h - 1 - from(y, scene_->height, h);
    for (int x = 0; x < scene_->width; x++) {
      const size_t at = (static_cast<size_t>(row) * static_cast<size_t>(w) +
                         static_cast<size_t>(from(x, scene_->width, w))) * 4;
      out.insert(out.end(), rows.begin() + static_cast<std::ptrdiff_t>(at),
                 rows.begin() + static_cast<std::ptrdiff_t>(at + 4));
    }
  }
  return out;
}

namespace {

void markAll(Node& n) {
  n.drawingChanged = n.pictureChanged = true;
  for (const auto& c : n.children) markAll(*c);
}

}  // namespace

FrameStats Player::frame(Again again, GLuint framebuffer) {
  if (again == Again::kAll) markAll(*scene_->root);
  if (again != Again::kNothing) {
    for (const auto& v : scene_->viewports) v->view.changed = true;
  }
  draw3d();
  return renderer_->draw(*scene_->root, Matrix{}, scene_->width, scene_->height,
                         scene_->background, framebuffer);
}

}  // namespace proof
