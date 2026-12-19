#pragma once
/** Turns a recording (native/tools/record.ts) into what the renderers draw. */
#include <memory>
#include <string>
#include <vector>

#include "common/recording.h"
#include "artz/package.h"
#include "artz/render/renderer3d.h"
#include "artz/render/scene.h"
#include "artz/text/font.h"

namespace proof {

struct Scene {
  std::string name;
  /** Size of the screen, px; `resolution` of them are one design px. */
  int width = 0, height = 0;
  double resolution = 1;
  artz::render::Color background;
  std::unique_ptr<artz::render::Node> root;
  artz::text::FontLibrary fonts;
  /** The 3D scenes and the nodes that show them. */
  struct Viewport {
    artz::render::Node* node = nullptr;
    std::unique_ptr<artz::render::Node3D> scene;
    artz::render::View3D view;
    double renderScale = 1;
  };
  std::vector<std::unique_ptr<Viewport>> viewports;
  Recording recording;
  /** The project of the recording: its fonts and pictures. */
  artz::Package package;
};

/** An asset of the package with its sections, or null. */
const artz::PackageAsset* findAsset(const Scene& scene, artz::AssetKind kind, const std::string& id);

/** The size in the project of a picture made from a vector image. Others keep what they have. */
void naturalSize(const artz::Package& package, const artz::PackageAsset& asset, double& width,
                 double& height);


/** The resolved settings of a 3D node, with the ids of its assets and the names of its parts. */
struct Node3DRecord {
  artz::render::Node3D* node;
  const Value* props;
  const Value* clips;
};
/** Builds the 3D scenes; `nodes` gets every node, for what only the renderer can look up. */
void loadScenes(Scene& scene, std::vector<Node3DRecord>& nodes);

/** Null if the bytes are not a recording; the reason is in `error`. */
std::unique_ptr<Scene> loadScene(const std::vector<uint8_t>& bytes, std::string& error);

}  // namespace proof
