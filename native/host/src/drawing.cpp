#include "artz/host/drawing.h"

#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>

#include "artz/host/nodes.h"
#include "artz/picture.h"

namespace artz::host {

using render::Node;
using render::Node3D;
using render::Node3DType;
using render::NodeType;

namespace {

constexpr int64_t kNone = -1;
/** The parent of the root: it hangs below `top_`. */
constexpr int64_t kTop = -2;

int64_t idOf(const Json& v) {
  return v.kind == Json::kNumber && std::isfinite(v.number) ? static_cast<int64_t>(v.number)
                                                             : kNone;
}

/** Moves the node out of `from`'s children, or gives null if it is not there. */
template <class T>
std::unique_ptr<T> takeChild(T& from, const T* child) {
  auto& list = from.children;
  for (auto it = list.begin(); it != list.end(); ++it) {
    if (it->get() != child) continue;
    std::unique_ptr<T> out = std::move(*it);
    list.erase(it);
    out->parent = nullptr;
    return out;
  }
  return nullptr;
}

}  // namespace

Section::Section(const uint8_t* bytes, size_t size) : blocks_(size / sizeof(Block) + 1), size_(size) {
  if (size > 0) std::memcpy(blocks_.data(), bytes, size);
}

/** A render node, by its number in the logic. */
struct Drawing::Entry {
  int64_t id = 0;
  bool is3d = false;
  NodeType type = NodeType::kGroup;
  Node3DType type3d = Node3DType::kGroup;
  /** All props as they are now. */
  Json props;
  std::string label;
  /** Model clip poses. */
  Json clips;
  int64_t parent = kNone;
  std::vector<int64_t> children;
  /** The node; `own` holds it while no parent does. */
  Node* node = nullptr;
  std::unique_ptr<Node> own;
  Node3D* node3d = nullptr;
  std::unique_ptr<Node3D> own3d;
  std::unique_ptr<Viewport> viewport;
};

/** What a `viewport3d` shows. */
struct Drawing::Viewport {
  render::View3D view;
  double renderScale = 1;
  int64_t camera = kNone;
  int64_t scene = kNone;
};

Drawing::Drawing(const render::Gl& gl)
    : gl_(gl), typesetter_(fonts_), top_(std::make_unique<Node>()), root_(kNone) {
  auto frame = std::make_unique<Node>();
  frame->type = NodeType::kRect;
  frame->visible = false;
  frame_ = &top_->add(std::move(frame));
}

Drawing::~Drawing() {
  // The nodes below `top_` belong to their entries.
  setRoot(kNone);
}

std::unique_ptr<Drawing> Drawing::create(const render::Gl& gl, std::string& error) {
  std::unique_ptr<Drawing> d(new Drawing(gl));
  if (!d->makeRenderers(error)) return nullptr;
  return d;
}

bool Drawing::makeRenderers(std::string& error) {
  renderer_ = render::Renderer2D::create(gl_, fonts_, error);
  return renderer_ != nullptr;
}

render::Renderer3D* Drawing::renderer3d() {
  if (renderer3d_ == nullptr && !lost_) {
    std::string error;
    renderer3d_ = render::Renderer3D::create(gl_, error);
  }
  return renderer3d_.get();
}

Drawing::Entry* Drawing::find(int64_t id) {
  const auto it = entries_.find(id);
  return it == entries_.end() ? nullptr : &it->second;
}

// ------------------------------------------------------------------ the tree

bool Drawing::apply(const Json& changes) {
  if (changes.kind != Json::kList) return false;
  for (const Json& c : changes.list) {
    if (c.kind != Json::kList || c.list.size() < 2) continue;
    const int op = static_cast<int>(c.list[0].num(-1));
    const int64_t id = idOf(c.list[1]);
    const Json& arg = c.list.size() > 2 ? c.list[2] : c.list[1];
    Entry* e = op == 0 ? nullptr : find(id);
    switch (op) {
      case 0:
        if (id >= 0) create(id, arg.str());
        break;
      case 1:
        if (e != nullptr) update(*e, arg);
        break;
      case 2:
        if (e != nullptr) setChildren(*e, arg);
        break;
      case 3:
        remove(id);
        break;
      case 4:
        setRoot(id);
        break;
      default:
        break;
    }
  }
  return true;
}

void Drawing::createNode(int64_t id, const std::string& type) {
  if (id >= 0) create(id, type);
}

void Drawing::updateNode(int64_t id, const Json& u) {
  if (Entry* e = find(id)) update(*e, u);
}

void Drawing::setChildrenOf(int64_t id, const Json& children) {
  if (Entry* e = find(id)) setChildren(*e, children);
}

void Drawing::removeNode(int64_t id) { remove(id); }

void Drawing::setRootNode(int64_t id) { setRoot(id); }

void Drawing::create(int64_t id, const std::string& type) {
  if (find(id) != nullptr) remove(id);
  Entry e;
  e.id = id;
  e.props.kind = Json::kObject;
  if (nodeType(type, e.type)) {
    e.own = std::make_unique<Node>();
    e.node = e.own.get();
    if (e.type == NodeType::kViewport) {
      e.viewport = std::make_unique<Viewport>();
      viewports_.push_back(id);
    }
  } else if (node3DType(type, e.type3d)) {
    e.is3d = true;
    e.own3d = std::make_unique<Node3D>();
    e.node3d = e.own3d.get();
    ids3d_[e.node3d] = id;
  } else {
    // An unknown type: an empty group, so that its children still have a parent.
    e.own = std::make_unique<Node>();
    e.node = e.own.get();
  }
  Entry& made = entries_.emplace(id, std::move(e)).first->second;
  read(made);
}

void Drawing::update(Entry& e, const Json& u) {
  bool props = false;
  if (u["props"].kind == Json::kObject) {
    for (const auto& change : u["props"].object) {
      const std::string& key = change.first;
      const Json& value = change.second;
      auto& list = e.props.object;
      const auto it = std::find_if(list.begin(), list.end(),
                                   [&](const auto& kv) { return kv.first == key; });
      if (value.kind == Json::kAbsent) {
        if (it != list.end()) list.erase(it);
      } else if (it != list.end()) {
        it->second = value;
      } else {
        list.emplace_back(key, value);
      }
    }
    props = true;
  }
  if (u.has("label")) {
    e.label = u["label"].str();
    props = true;
  }
  if (e.node != nullptr) {
    Node& n = *e.node;
    if (u["size"].kind == Json::kObject) {
      n.width = u["size"]["width"].num();
      n.height = u["size"]["height"].num();
      n.touchDrawing();
    }
    const auto& m = u["transform"].list;
    if (m.size() == 6) {
      n.transform = {m[0].num(1), m[1].num(), m[2].num(), m[3].num(1), m[4].num(), m[5].num()};
      n.touchPlace();
    }
    if (u["visible"].kind == Json::kBool) {
      n.visible = u["visible"].boolean;
      n.touchPlace();
    }
    if (e.viewport != nullptr && u["viewport"].kind == Json::kObject) {
      Viewport& v = *e.viewport;
      readView(v.view, v.renderScale, u["viewport"]);
      v.camera = idOf(u["viewport"]["camera"]);
      n.touchDrawing();
    }
  }
  if (e.node3d != nullptr) {
    if (u["transform3d"].kind == Json::kObject) readTransform3D(*e.node3d, u["transform3d"]);
    if (u["visible"].kind == Json::kBool) {
      e.node3d->visible = u["visible"].boolean;
      e.node3d->touch();
    }
    if (u["clips"].kind == Json::kList) {
      e.clips = u["clips"];
      if (!props) dress(e);
    }
  }
  if (props) read(e);
}

void Drawing::read(Entry& e) {
  if (e.node != nullptr) readNode(*e.node, e.type, e.props, e.label);
  if (e.node3d != nullptr) readNode3D(*e.node3d, e.type3d, e.props);
  dress(e);
}

void Drawing::setChildren(Entry& e, const Json& children) {
  for (const int64_t c : std::vector<int64_t>(e.children)) {
    if (Entry* child = find(c)) detach(*child);
  }
  e.children.clear();
  for (const Json& c : children.list) {
    Entry* child = find(idOf(c));
    if (child != nullptr && child != &e) attach(e, *child);
  }
  if (e.node != nullptr) e.node->touchEffects();
  if (e.node3d != nullptr) e.node3d->touch();
}

void Drawing::attach(Entry& parent, Entry& child) {
  // A node that is its parent's ancestor would make a loop.
  for (int64_t p = parent.id; p >= 0;) {
    if (p == child.id) return;
    const Entry* above = find(p);
    p = above == nullptr ? kNone : above->parent;
  }
  detach(child);
  if (!parent.is3d && !child.is3d && parent.viewport == nullptr) {
    parent.node->add(std::move(child.own));
  } else if (parent.is3d && child.is3d && child.type3d != Node3DType::kScene) {
    parent.node3d->add(std::move(child.own3d));
  } else if (parent.viewport != nullptr && child.is3d && child.type3d == Node3DType::kScene) {
    Viewport& v = *parent.viewport;
    if (Entry* old = find(v.scene)) detach(*old);
    v.scene = child.id;
    v.view.scene = child.node3d;
    v.view.changed = true;
    child.node3d->touch();
  } else {
    return;
  }
  child.parent = parent.id;
  parent.children.push_back(child.id);
}

void Drawing::detach(Entry& child) {
  if (child.parent == kNone) return;
  if (child.parent == kTop) {
    child.own = takeChild(*top_, child.node);
    child.parent = kNone;
    return;
  }
  Entry* parent = find(child.parent);
  child.parent = kNone;
  if (parent == nullptr) return;
  auto& list = parent->children;
  list.erase(std::remove(list.begin(), list.end(), child.id), list.end());
  if (child.node != nullptr && parent->node != nullptr) {
    child.own = takeChild(*parent->node, child.node);
    parent->node->touchEffects();
  } else if (child.node3d != nullptr && parent->viewport != nullptr) {
    parent->viewport->scene = kNone;
    parent->viewport->view.scene = nullptr;
    parent->node->touchDrawing();
  } else if (child.node3d != nullptr && parent->node3d != nullptr) {
    child.own3d = takeChild(*parent->node3d, child.node3d);
    parent->node3d->touch();
  }
}

void Drawing::remove(int64_t id) {
  Entry* e = find(id);
  if (e == nullptr) return;
  if (root_ == id) setRoot(kNone);
  detach(*e);
  // Children that are still there become free nodes of their own.
  for (const int64_t c : std::vector<int64_t>(e->children)) {
    if (Entry* child = find(c)) detach(*child);
  }
  if (e->viewport != nullptr) {
    viewports_.erase(std::remove(viewports_.begin(), viewports_.end(), id), viewports_.end());
  }
  if (e->node3d != nullptr) {
    ids3d_.erase(e->node3d);
    // Viewports that look through it as camera, or at it as scene.
    for (const int64_t v : viewports_) {
      Entry* view = find(v);
      if (view == nullptr) continue;
      if (view->viewport->view.camera == e->node3d) view->viewport->view.camera = nullptr;
      view->viewport->view.changed = true;
    }
  }
  entries_.erase(id);
}

void Drawing::setRoot(int64_t id) {
  if (root_ != kNone) {
    if (Entry* old = find(root_)) detach(*old);
    root_ = kNone;
  }
  Entry* e = find(id);
  if (e == nullptr || e->node == nullptr) return;
  detach(*e);
  if (e->own == nullptr) return;
  top_->add(std::move(e->own));
  e->parent = kTop;
  root_ = id;
}

// ------------------------------------------------------------------ assets

void Drawing::dress(Entry& e) {
  if (e.node != nullptr && e.type == NodeType::kImage) {
    Node& n = *e.node;
    n.picture = 0;
    n.missing = false;
    n.naturalWidth = n.naturalHeight = 0;
    const auto it = pictures_.find(n.content);
    if (it != pictures_.end() && it->second.number != 0) {
      n.picture = it->second.number;
      n.naturalWidth = it->second.naturalWidth;
      n.naturalHeight = it->second.naturalHeight;
    } else if (!n.content.empty()) {
      const auto w = waiting_.find(n.content);
      n.missing = checkerboard_ && (w == waiting_.end() || w->second == AssetState::kFailed);
    }
    n.touchDrawing();
  }
  if (e.node3d == nullptr) return;
  Node3D& n = *e.node3d;
  if (e.type3d == Node3DType::kScene) {
    const auto it = environments_.find(e.props["envMap"].str());
    n.environment = it == environments_.end() ? 0 : it->second.number;
    n.touch();
    return;
  }
  if (e.type3d != Node3DType::kModel) return;
  const auto it = models_.find(e.props["asset"].str());
  n.model = it == models_.end() ? 0 : it->second.number;
  const ModelView* model = n.model == 0 || renderer3d_ == nullptr ? nullptr
                                                                  : renderer3d_->model(n.model);
  if (model == nullptr) {
    n.model = 0;
    n.materials.clear();
    n.parts.clear();
    n.clips.clear();
  } else {
    readOverrides(
        n, *model, e.props, [&](const std::string& image) { return colorMap(image); },
        [&](const std::string& map) {
          const auto known = lightMaps_.find(map);
          return known == lightMaps_.end() ? 0u : known->second;
        });
    readClips(n, *model, e.clips);
  }
  n.touch();
}

void Drawing::dressAll(bool images, bool models, bool scenes) {
  for (auto& [id, e] : entries_) {
    const bool image = e.node != nullptr && e.type == NodeType::kImage;
    const bool model = e.node3d != nullptr && e.type3d == Node3DType::kModel;
    const bool scene = e.node3d != nullptr && e.type3d == Node3DType::kScene;
    if ((images && image) || (models && model) || (scenes && scene)) dress(e);
  }
}

uint32_t Drawing::colorMap(const std::string& id) {
  const auto it = pictures_.find(id);
  if (it == pictures_.end() || renderer3d() == nullptr) return 0;
  Picture& p = it->second;
  if (p.colorMap == 0) p.colorMap = renderer3d_->addColorMap(p.section.bytes());
  return p.colorMap;
}

bool Drawing::addFont(const std::string& family, bool italic, const uint8_t* bytes, size_t size) {
  auto kept = std::make_unique<Section>(bytes, size);
  if (!fonts_.add(family, kept->data(), kept->size(), italic)) return false;
  fontBytes_.push_back(std::move(kept));
  // Texts may now find letters they did not have.
  for (auto& [id, e] : entries_) {
    if (e.node != nullptr && e.type == NodeType::kText) e.node->touchDrawing();
  }
  return true;
}

void Drawing::setDefaultFamily(const std::string& family) { fonts_.setDefaultFamily(family); }

void Drawing::expectAsset(const std::string& id) {
  waiting_[id] = AssetState::kLoading;
  dressAll(true, false, false);
}

void Drawing::failAsset(const std::string& id) {
  waiting_[id] = AssetState::kFailed;
  // A file that cannot be read any more shows nothing of its old content.
  const auto p = pictures_.find(id);
  if (p != pictures_.end()) {
    const Picture old = std::move(p->second);
    pictures_.erase(p);
    dressAll(true, true, false);
    if (renderer_ != nullptr && old.number != 0) renderer_->removePicture(old.number);
    if (renderer3d_ != nullptr && old.colorMap != 0) renderer3d_->removeColorMap(old.colorMap);
  }
  const auto m = models_.find(id);
  if (m != models_.end()) {
    const uint32_t number = m->second.number;
    models_.erase(m);
    dressAll(false, true, false);
    if (renderer3d_ != nullptr && number != 0) renderer3d_->removeModel(number);
  }
  const auto v = environments_.find(id);
  if (v != environments_.end()) {
    const uint32_t number = v->second.number;
    environments_.erase(v);
    dressAll(false, false, true);
    if (renderer3d_ != nullptr && number != 0) renderer3d_->removeEnvironment(number);
  }
  dressAll(true, false, false);
}

void Drawing::showMissingImages(bool checkerboard) {
  checkerboard_ = checkerboard;
  dressAll(true, false, false);
}

bool Drawing::addPicture(const std::string& id, const uint8_t* section, size_t size,
                         double naturalWidth, double naturalHeight) {
  Picture p;
  p.section = Section(section, size);
  artz::Picture info;
  if (artz::readPicture(p.section.data(), p.section.size(), info) != artz::PictureLoad::kOk) {
    failAsset(id);
    return false;
  }
  p.naturalWidth = naturalWidth > 0 ? naturalWidth : info.originalWidth;
  p.naturalHeight = naturalHeight > 0 ? naturalHeight : info.originalHeight;
  if (!lost_) p.number = renderer_->addPicture(p.section.data(), p.section.size());
  Picture old;
  const auto it = pictures_.find(id);
  if (it != pictures_.end()) old = std::move(it->second);
  pictures_[id] = std::move(p);
  waiting_.erase(id);
  dressAll(true, old.colorMap != 0, false);
  if (old.number != 0) renderer_->removePicture(old.number);
  if (old.colorMap != 0 && renderer3d_ != nullptr) renderer3d_->removeColorMap(old.colorMap);
  return true;
}

const ModelView* Drawing::addModel(const std::string& id, std::vector<Section> sections) {
  if (sections.empty() || renderer3d() == nullptr) {
    failAsset(id);
    return nullptr;
  }
  Model m;
  m.sections = std::move(sections);
  std::vector<render::SectionBytes> pictures;
  for (size_t i = 1; i < m.sections.size(); i++) pictures.push_back(m.sections[i].bytes());
  m.number = renderer3d_->addModel(m.sections[0].bytes(), pictures.data(), pictures.size());
  if (m.number == 0) {
    failAsset(id);
    return nullptr;
  }
  const uint32_t number = m.number;
  uint32_t old = 0;
  const auto it = models_.find(id);
  if (it != models_.end()) old = it->second.number;
  models_[id] = std::move(m);
  waiting_.erase(id);
  dressAll(false, true, false);
  if (old != 0) renderer3d_->removeModel(old);
  return renderer3d_->model(number);
}

bool Drawing::addEnvironment(const std::string& id, const uint8_t* section, size_t size) {
  if (renderer3d() == nullptr) return false;
  Environment v;
  v.section = Section(section, size);
  v.number = renderer3d_->addEnvironment(v.section.bytes());
  if (v.number == 0) {
    failAsset(id);
    return false;
  }
  uint32_t old = 0;
  const auto it = environments_.find(id);
  if (it != environments_.end()) old = it->second.number;
  environments_[id] = std::move(v);
  waiting_.erase(id);
  dressAll(false, false, true);
  if (old != 0) renderer3d_->removeEnvironment(old);
  return true;
}

// ------------------------------------------------------------------ stored light

bool Drawing::addLight(const std::string& id, int width, int height, const uint8_t* rgba) {
  if (lost_ || renderer3d() == nullptr) return false;
  removeLight(id);
  const uint32_t number = renderer3d_->addLight(width, height, rgba);
  if (number != 0) lights_[id] = number;
  return number != 0;
}

void Drawing::removeLight(const std::string& id) {
  const auto it = lights_.find(id);
  if (it == lights_.end()) return;
  if (renderer3d_ != nullptr) renderer3d_->removeLight(it->second);
  lights_.erase(it);
}

bool Drawing::mixLight(const std::string& id, int width, int height,
                       const std::vector<LightPart>& parts) {
  if (lost_ || renderer3d() == nullptr) return false;
  std::vector<render::LightLayer> layers;
  for (const LightPart& p : parts) {
    const auto it = lights_.find(p.light);
    if (it != lights_.end()) layers.push_back({it->second, p.color});
  }
  uint32_t& number = lightMaps_[id];
  const uint32_t before = number;
  number = renderer3d_->mixLight(before, width, height, layers);
  if (number != before) {
    dressAll(false, true, false);
  } else {
    for (auto& [node, e] : entries_) {
      if (e.node3d != nullptr && e.type3d == Node3DType::kModel) e.node3d->touch();
    }
  }
  return number != 0;
}

// ------------------------------------------------------------------ text

text::Metrics Drawing::measure(const text::FontSpec& font, std::string_view text,
                               double lineHeight, double maxWidth) {
  return maxWidth < 0 ? typesetter_.measure(font, text, lineHeight)
                      : typesetter_.measure(font, text, lineHeight, maxWidth);
}

// ------------------------------------------------------------------ drawing

void Drawing::setView(double scale, double x, double y) { view_ = {scale, 0, 0, scale, x, y}; }

void Drawing::setPasteboard(render::Color color, bool frame, double width, double height,
                            render::Color frameColor) {
  background_ = color;
  frame_->visible = frame;
  frame_->width = width;
  frame_->height = height;
  frame_->fill = render::Paint::solid(frameColor);
  frame_->touchDrawing();
}

void Drawing::clipToScreen(double width, double height) {
  const bool clip = width > 0 && height > 0;
  top_->type = NodeType::kGroup;
  top_->clip = clip;
  top_->width = clip ? width : 0;
  top_->height = clip ? height : 0;
  top_->touchDrawing();
}

bool Drawing::shown(const Entry& e) const {
  for (const Node* n = e.node; n != nullptr; n = n->parent) {
    if (!n->visible) return false;
    if (n == top_.get()) return true;
  }
  return false;
}

DrawStats Drawing::draw(int width, int height, double resolution,
                        const std::vector<int64_t>& redraw3d, GLuint framebuffer) {
  DrawStats stats;
  stats.nodes = nodeCount();
  if (lost_ || renderer_ == nullptr) return stats;
  for (const int64_t id : redraw3d) {
    if (Entry* e = find(id); e != nullptr && e->viewport != nullptr) e->viewport->view.changed = true;
  }
  for (const int64_t id : viewports_) {
    Entry* e = find(id);
    if (e == nullptr) continue;
    Node& n = *e->node;
    Viewport& v = *e->viewport;
    if (v.view.scene == nullptr || !(n.width > 0 && n.height > 0) || !shown(*e)) continue;
    if (renderer3d() == nullptr) break;
    const Entry* camera = find(v.camera);
    v.view.camera = camera != nullptr && camera->node3d != nullptr &&
                            camera->type3d == Node3DType::kCamera
                        ? camera->node3d
                        : nullptr;
    // The picture is made at the size the view covers on the screen: with the canvas's zoom, the
    // transforms above the view and its own. A picture of its design size, squeezed into a view
    // scaled down, would break up (it is not filtered for that), and stretched over one scaled
    // up or zoomed into, it would blur.
    render::Matrix world = n.transform;
    for (const render::Node* p = n.parent; p != nullptr; p = p->parent) world = p->transform * world;
    world = render::Matrix{resolution, 0, 0, resolution, 0, 0} * view_ * world;
    const auto onScreen = [](double a, double b) {
      const double s = std::hypot(a, b);
      return std::isfinite(s) && s > 0 ? s : 1.0;
    };
    const double sx = onScreen(world.a, world.b) * v.renderScale;
    const double sy = onScreen(world.c, world.d) * v.renderScale;
    const auto side = [](double px) {
      return static_cast<int>(std::clamp(std::round(px), 1.0, 4096.0));
    };
    v.view.aspect = n.width / n.height;
    bool drawn = false;
    n.texture = renderer3d_->draw(v.view, side(n.width * sx), side(n.height * sy), &drawn);
    if (!drawn) continue;
    n.touchDrawing();
    const render::FrameStats3D& s = renderer3d_->stats();
    stats.drawCalls += s.drawCalls;
    stats.triangles += s.triangles;
    stats.viewports3d++;
  }
  const render::Matrix view = render::Matrix{resolution, 0, 0, resolution, 0, 0} * view_;
  const render::FrameStats s =
      renderer_->draw(*top_, view, width, height, background_, framebuffer, resolution);
  stats.drawCalls += s.drawCalls;
  stats.effects = s.effects;
  stats.triangles += s.quads * 2;
  double bytes = 0;
  for (const auto& [id, p] : pictures_) bytes += static_cast<double>(p.section.size());
  for (const auto& [id, m] : models_) {
    for (const Section& s3 : m.sections) bytes += static_cast<double>(s3.size());
  }
  stats.textureMB = bytes / (1024.0 * 1024.0);
  return stats;
}

// ------------------------------------------------------------------ 3D questions

std::vector<ModelHit> Drawing::raycast(int64_t viewport, const render::Vector3& origin,
                                       const render::Vector3& direction) {
  std::vector<ModelHit> out;
  Entry* e = find(viewport);
  if (e == nullptr || e->viewport == nullptr || e->viewport->view.scene == nullptr ||
      renderer3d_ == nullptr) {
    return out;
  }
  for (const render::Hit3D& h : renderer3d_->raycast(*e->viewport->view.scene, origin, direction)) {
    const auto id = ids3d_.find(h.node);
    if (id == ids3d_.end()) continue;
    ModelHit hit;
    hit.node = id->second;
    hit.distance = h.distance;
    const ModelView* model = renderer3d_->model(h.node->model);
    if (model != nullptr && h.part != kModelNone) {
      const artz::Text name = model->name(model->nodes()[h.part].name);
      for (uint32_t i = 0; i < name.length(); i++) hit.part += static_cast<char>(name[i]);
    }
    out.push_back(std::move(hit));
  }
  return out;
}

bool Drawing::bounds(int64_t node, const std::string* part, render::Vector3& min,
                     render::Vector3& max) {
  Entry* e = find(node);
  if (e == nullptr || e->node3d == nullptr) return false;
  uint32_t number = kModelNone;
  if (part != nullptr) {
    const ModelView* model = e->type3d == Node3DType::kModel && renderer3d_ != nullptr
                                 ? renderer3d_->model(e->node3d->model)
                                 : nullptr;
    if (model == nullptr) return false;
    number = model->findNode(artz::Text(part->c_str(), static_cast<uint32_t>(part->size())));
    if (number == kModelNone) return false;
  }
  if (renderer3d() == nullptr) return false;
  renderer3d_->bounds(*e->node3d, number, min, max);
  return true;
}

// ------------------------------------------------------------------ graphics context

void Drawing::forgetCaches() {
  for (auto& [id, e] : entries_) {
    if (e.node != nullptr) {
      e.node->cache.reset();
      e.node->texture = 0;
      e.node->touchDrawing();
    }
    if (e.viewport != nullptr) {
      e.viewport->view.targets.reset();
      e.viewport->view.changed = true;
    }
    if (e.node3d != nullptr) e.node3d->touch();
  }
  top_->cache.reset();
  frame_->cache.reset();
  top_->drawingChanged = top_->pictureChanged = true;
}

void Drawing::lose() {
  if (lost_) return;
  lost_ = true;
  forgetCaches();
  // Its objects are gone with the context: what is deleted now deletes nothing.
  renderer_.reset();
  renderer3d_.reset();
  for (auto& [id, p] : pictures_) p.number = p.colorMap = 0;
  for (auto& [id, m] : models_) m.number = 0;
  for (auto& [id, v] : environments_) v.number = 0;
  lights_.clear();
  lightMaps_.clear();
}

bool Drawing::restore(std::string& error) {
  lost_ = false;
  if (!makeRenderers(error)) {
    lost_ = true;
    return false;
  }
  for (auto& [id, p] : pictures_) p.number = renderer_->addPicture(p.section.data(), p.section.size());
  if (!models_.empty() || !environments_.empty() || !viewports_.empty()) {
    if (renderer3d() == nullptr) {
      error = "the 3D shaders do not compile";
      return false;
    }
    for (auto& [id, m] : models_) {
      std::vector<render::SectionBytes> pictures;
      for (size_t i = 1; i < m.sections.size(); i++) pictures.push_back(m.sections[i].bytes());
      m.number = renderer3d_->addModel(m.sections[0].bytes(), pictures.data(), pictures.size());
    }
    for (auto& [id, v] : environments_) v.number = renderer3d_->addEnvironment(v.section.bytes());
  }
  forgetCaches();
  dressAll(true, true, true);
  return true;
}

}  // namespace artz::host
