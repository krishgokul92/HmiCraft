#pragma once
/**
 * The drawing part of a player (09 § 9.4): the tree of render nodes that the logic keeps up to date
 * (created, changed, ordered and removed by number), the assets they show, and the pictures made of
 * them. The editor uses it through WebAssembly (`native/web/editor.cpp`).
 */
#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include "artz/host/json.h"
#include "artz/render/gl.h"
#include "artz/render/renderer2d.h"
#include "artz/render/renderer3d.h"
#include "artz/text/font.h"
#include "artz/text/layout.h"

namespace artz::host {

/** What the last `draw` did. */
struct DrawStats {
  int nodes = 0;
  int drawCalls = 0;
  int64_t triangles = 0;
  /** Viewports whose scene was drawn again. */
  int viewports3d = 0;
  /** Glows, blurs and isolated groups made again. */
  int effects = 0;
  /** Pictures, models and environments, estimated, MB. */
  double textureMB = 0;
};

/** A model that a ray meets in a viewport's scene. */
struct ModelHit {
  int64_t node = 0;
  /** Name of the glTF node, empty for none. */
  std::string part;
  double distance = 0;
};

/** Bytes that start at a multiple of 16, as sections of a package must. */
class Section {
 public:
  Section() = default;
  Section(const uint8_t* bytes, size_t size);
  const uint8_t* data() const { return reinterpret_cast<const uint8_t*>(blocks_.data()); }
  size_t size() const { return size_; }
  render::SectionBytes bytes() const { return {data(), size_}; }

 private:
  struct alignas(16) Block {
    uint8_t bytes[16];
  };
  std::vector<Block> blocks_;
  size_t size_ = 0;
};

class Drawing {
 public:
  /** Null if the shaders do not compile; the reason is in `error`. */
  static std::unique_ptr<Drawing> create(const render::Gl& gl, std::string& error);
  ~Drawing();
  Drawing(const Drawing&) = delete;
  Drawing& operator=(const Drawing&) = delete;

  /**
   * Changes of the tree, in order (09 § 9.4 `RenderBackend`). Each is a list: `[0, id, type]`
   * creates a node, `[1, id, update]` changes it (the fields of `RenderNodeUpdate`), `[2, id,
   * [children]]` sets its children in drawing order, `[3, id]` removes it, `[4, id]` makes it the
   * root (-1: none). Changes that make no sense (unknown numbers, a 2D node below a 3D one) are left
   * out. False if `changes` is not a list.
   */
  bool apply(const Json& changes);
  /** The same changes one by one, for a logic in the same program. */
  void createNode(int64_t id, const std::string& type);
  void updateNode(int64_t id, const Json& update);
  void setChildrenOf(int64_t id, const Json& children);
  void removeNode(int64_t id);
  void setRootNode(int64_t id);
  int nodeCount() const { return static_cast<int>(entries_.size()); }

  // -------------------------------------------------------------- assets

  /** A font file (TrueType or OpenType). False if it cannot be read. */
  bool addFont(const std::string& family, bool italic, const uint8_t* bytes, size_t size);
  /** For texts whose family is missing and for letters no other font has (05 § 5.14). */
  void setDefaultFamily(const std::string& family);
  /** An asset is on its way: until it comes, nothing shows in its place. */
  void expectAsset(const std::string& id);
  /** An asset cannot be loaded: images show `missingImages` in its place. */
  void failAsset(const std::string& id);
  /** Missing images: a checkerboard (design, 05 § 5.14) or nothing. */
  void showMissingImages(bool checkerboard);
  /**
   * A picture, a `PICT` section (12 § 12.9), with its size in the project. Replaces one with the
   * same id. False if it is damaged.
   */
  bool addPicture(const std::string& id, const uint8_t* section, size_t size, double naturalWidth,
                  double naturalHeight);
  /** A model: its `MODL` section and its `PICT` sections. Null if one is damaged. */
  const ModelView* addModel(const std::string& id, std::vector<Section> sections);
  /** An environment, a `LITE` section (12 § 12.11). False if it is damaged. */
  bool addEnvironment(const std::string& id, const uint8_t* section, size_t size);

  // -------------------------------------------------------------- stored light

  /** A layer for `mixLight`, by the id of `addLight`; its color may be above 1. */
  struct LightPart {
    std::string light;
    std::array<float, 3> color{1, 1, 1};
  };
  /** Light calculated ahead: width × height px of 4 bytes, sRGB. Replaces one with the same id. */
  bool addLight(const std::string& id, int width, int height, const uint8_t* rgba);
  void removeLight(const std::string& id);
  /**
   * Adds layers up to the light map `id`, which models take with `material.<name>.emissiveMap`.
   * Not kept when the graphics context is lost.
   */
  bool mixLight(const std::string& id, int width, int height, const std::vector<LightPart>& parts);

  // -------------------------------------------------------------- text

  /** Measures as text nodes are drawn (05 § 5.4.4). `maxWidth` < 0: one line per line break. */
  text::Metrics measure(const text::FontSpec& font, std::string_view text, double lineHeight,
                        double maxWidth);

  // -------------------------------------------------------------- drawing

  /** Screen (CSS px) = design · scale + (x, y). */
  void setView(double scale, double x, double y);
  /** The color around the design, and a device frame of a size and color under the root. */
  void setPasteboard(render::Color color, bool frame, double width, double height,
                     render::Color frameColor);
  /**
   * Cuts off what lies outside the device screen, width × height design px from the origin, as a
   * player's canvas does. 0: nothing is cut off (the editor's canvas).
   */
  void clipToScreen(double width, double height);
  /**
   * Draws into a framebuffer of width × height px, `resolution` of them per CSS px. The viewports
   * of `redraw3d` draw their scene again even if nothing in it seems changed.
   */
  DrawStats draw(int width, int height, double resolution, const std::vector<int64_t>& redraw3d,
                 GLuint framebuffer = 0);

  /** The models a ray (world space) meets in the scene of a viewport, nearest first. */
  std::vector<ModelHit> raycast(int64_t viewport, const render::Vector3& origin,
                                const render::Vector3& direction);
  /** The world box of a 3D node, or of one of its glTF nodes. False if there is no such node. */
  bool bounds(int64_t node, const std::string* part, render::Vector3& min, render::Vector3& max);

  // -------------------------------------------------------------- graphics context

  /** The graphics context is gone, with everything in it. */
  void lose();
  /** A new context: everything is uploaded again. False if the shaders do not compile. */
  bool restore(std::string& error);

 private:
  struct Entry;
  struct Viewport;
  struct Picture {
    Section section;
    double naturalWidth = 0, naturalHeight = 0;
    uint32_t number = 0;
    /** For `material.*.baseColorMap`; made when a model asks for it. */
    uint32_t colorMap = 0;
  };
  struct Model {
    std::vector<Section> sections;
    uint32_t number = 0;
  };
  struct Environment {
    Section section;
    uint32_t number = 0;
  };
  enum class AssetState { kLoading, kFailed };

  explicit Drawing(const render::Gl& gl);
  bool makeRenderers(std::string& error);
  render::Renderer3D* renderer3d();

  Entry* find(int64_t id);
  void create(int64_t id, const std::string& type);
  void update(Entry& e, const Json& update);
  void setChildren(Entry& e, const Json& children);
  void remove(int64_t id);
  void setRoot(int64_t id);
  void attach(Entry& parent, Entry& child);
  void detach(Entry& child);
  /** Reads the props again and gives the node its assets. */
  void read(Entry& e);
  void dress(Entry& e);
  void dressAll(bool images, bool models, bool scenes);
  uint32_t colorMap(const std::string& id);
  bool shown(const Entry& e) const;
  void forgetCaches();

  const render::Gl& gl_;
  text::FontLibrary fonts_;
  std::vector<std::unique_ptr<Section>> fontBytes_;
  text::Typesetter typesetter_;
  std::unique_ptr<render::Renderer2D> renderer_;
  std::unique_ptr<render::Renderer3D> renderer3d_;

  std::unordered_map<int64_t, Entry> entries_;
  std::unordered_map<const render::Node3D*, int64_t> ids3d_;
  std::vector<int64_t> viewports_;
  /** Holds the device frame and the root. */
  std::unique_ptr<render::Node> top_;
  render::Node* frame_ = nullptr;
  int64_t root_;

  std::unordered_map<std::string, Picture> pictures_;
  std::unordered_map<std::string, Model> models_;
  std::unordered_map<std::string, Environment> environments_;
  /** Stored light and light maps: numbers of the 3D renderer. */
  std::unordered_map<std::string, uint32_t> lights_, lightMaps_;
  std::unordered_map<std::string, AssetState> waiting_;
  bool checkerboard_ = false;

  render::Matrix view_;
  render::Color background_;
  bool lost_ = false;
};

}  // namespace artz::host
