#pragma once
/** Draws a recorded scene into a picture: the part of the proof that both programs share. */
#include <cstdint>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "common/scene_loader.h"
#include "artz/render/renderer2d.h"
#include "artz/render/renderer3d.h"

namespace proof {

/** What is drawn again although it did not change, to see how long it takes. */
enum class Again { kNothing, kScenes3d, kAll };

class Player {
 public:
  explicit Player(const artz::render::Gl& gl) : gl_(gl) {}
  ~Player();

  bool open(const std::vector<uint8_t>& recording, std::string& error);
  int width() const { return scene_->width; }
  int height() const { return scene_->height; }

  /** Draws into a texture of our own and reads it back: RGBA, the top row first. */
  std::vector<uint8_t> picture();
  /** Draws to the screen, or into another framebuffer. */
  artz::render::FrameStats frame(Again again, GLuint framebuffer = 0);
  const artz::render::FrameStats3D* stats3d() const {
    return renderer3d_ == nullptr ? nullptr : &stats3d_;
  }
  Scene& scene() { return *scene_; }
  artz::render::Renderer3D* renderer3d() { return renderer3d_.get(); }

 private:
  const artz::render::Gl& gl_;
  std::unique_ptr<Scene> scene_;
  std::unique_ptr<artz::render::Renderer2D> renderer_;
  std::unique_ptr<artz::render::Renderer3D> renderer3d_;
  /** Of all viewports together. */
  artz::render::FrameStats3D stats3d_;

  std::vector<artz::render::SectionBytes> sections(const artz::PackageAsset& asset) const;
  bool load3d(std::string& error);
  void dress(const Node3DRecord& record);
  void draw3d();
  void loadPictures(artz::render::Node& node);
  artz::render::Matrix view() const;

  /** Numbers in the renderers by the ids of the assets. */
  std::map<std::string, uint32_t> pictures_, models_, environments_, colorMaps_;
};

}  // namespace proof
