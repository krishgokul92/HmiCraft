#pragma once
/**
 * What the 3D renderer draws: the nodes of a scene with resolved values (02 § 2.14), and the view
 * of it in a `viewport3d`. Whoever changes something says so with `touch`.
 */
#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <vector>

#include "artz/model.h"
#include "artz/render/scene.h"

namespace artz::render {

using Vector3 = std::array<double, 3>;
/** Columns first, as OpenGL wants it. */
using Matrix4 = std::array<double, 16>;

enum class Node3DType : uint8_t { kScene, kGroup, kModel, kCamera, kLight };
enum class LightKind : uint8_t { kDirectional, kPoint, kSpot, kAmbient };
enum class SceneBackground : uint8_t { kTransparent, kColor, kEnvironment };

/** `material.<name>.<param>` of a model. Absent values are those of the model. */
struct MaterialOverride {
  /** Its number in the model (`ModelView::findMaterial`). */
  uint32_t material = 0;
  std::optional<Color> baseColor;
  std::optional<float> metallic, roughness;
  std::optional<Color> emissive;
  std::optional<float> emissiveIntensity;
  std::optional<float> opacity;
  std::optional<ModelAlpha> alphaMode;
  /** From `Renderer3D::addColorMap`; 0: the one of the model. */
  uint32_t baseColorMap = 0;
  /**
   * From `Renderer3D::mixLight`, in place of the emissive texture of the model, where that one
   * lies; 0: the one of the model.
   */
  uint32_t emissiveMap = 0;
  /**
   * An opening in the picture: where the surface is the nearest one, the picture is see-through,
   * and what the surface mirrors is laid over what lies behind the picture.
   */
  bool window = false;
};

/** `part.<name>.<prop>` of a model, relative to the part's own place. */
struct PartOverride {
  /** Its number in the model (`ModelView::findNode`). */
  uint32_t node = 0;
  std::optional<bool> visible;
  /** Added in the space of the part above. */
  Vector3 position{};
  /** Degrees, after the part's own rotation. */
  Vector3 rotation{};
  Vector3 scale{1, 1, 1};
};

/** A movement of a model at a moment. */
struct ClipPose {
  uint32_t clip = 0;
  /** Seconds. */
  double time = 0;
  /** How much of it shows, 0 to 1. The rest is the model without it. */
  double weight = 1;
};

struct Node3D {
  Node3DType type = Node3DType::kGroup;
  Vector3 position{};
  /** Degrees around x, y, z, in this order. */
  Vector3 rotation{};
  Vector3 scale{1, 1, 1};
  bool visible = true;

  // scene
  /** From `Renderer3D::addEnvironment`; 0: none. */
  uint32_t environment = 0;
  double environmentIntensity = 1;
  /** Degrees around the vertical axis. */
  double environmentRotation = 0;
  SceneBackground background = SceneBackground::kColor;
  Color backgroundColor{32 / 255.0f, 33 / 255.0f, 36 / 255.0f, 1};
  /** 0 to 1. */
  double backgroundBlur = 0;
  /** How dark shadows are on the ground at y = 0, which is itself invisible. */
  double shadowCatcher = 0;

  // model
  /** From `Renderer3D::addModel`; 0: none. */
  uint32_t model = 0;
  bool castShadow = false, receiveShadow = false;
  std::vector<MaterialOverride> materials;
  std::vector<PartOverride> parts;
  std::vector<ClipPose> clips;

  // camera
  bool orthographic = false;
  /** Vertical, degrees. */
  double fov = 45;
  double near = 0.1, far = 1000;
  /** Height of what an orthographic camera sees. */
  double orthoHeight = 10;
  /** In the space of the node above; the camera looks there and `rotation` does not count. */
  std::optional<Vector3> target;

  // light; `castShadow` as for models
  LightKind light = LightKind::kDirectional;
  Color color{1, 1, 1, 1};
  double intensity = 1;
  /** 0: it reaches everywhere. */
  double range = 0;
  /** The whole cone, degrees. */
  double spotAngle = 30;
  double penumbra = 0.2;
  int shadowMapSize = 2048;
  double shadowBias = -0.0005;
  /** Meters. */
  double shadowNormalBias = 0.02;
  /** Width of the square the shadow map covers, meters; 0: fitted to what casts shadows. */
  double shadowExtent = 0;

  Node3D* parent = nullptr;
  std::vector<std::unique_ptr<Node3D>> children;
  Node3D& add(std::unique_ptr<Node3D> child);

  /** Something about the node changed: its scene is drawn again. */
  void touch();
  /** Scenes: something in it changed since it was drawn. */
  bool changed = true;
};

enum class ToneMapping : uint8_t { kNone, kAces, kAgx, kNeutral };

/** A camera that does not belong to the scene (the editor's, 07 § 7.14). */
struct FreeCamera {
  Vector3 position{0, 2, 8};
  Vector3 target{};
  double fov = 45;
  /** Above 0: orthographic. */
  double orthoHeight = 0;
  double near = 0.1, far = 1000;
};

/** The view of a scene in a `viewport3d` (02 § 2.6.13). */
struct View3D {
  Node3D* scene = nullptr;
  /** A camera of the scene. Null: `freeCamera`, or the standard view. */
  const Node3D* camera = nullptr;
  std::optional<FreeCamera> freeCamera;
  /** Width by height of the box that shows it. 0: of the picture, which has whole pixels. */
  double aspect = 0;
  /** No background, whatever the scene says. */
  bool transparent = false;
  bool antialias = true;
  ToneMapping toneMapping = ToneMapping::kAces;
  double exposure = 1;
  struct Bloom {
    /** 0: none. */
    double strength = 0;
    /** 0 to 1. */
    double radius = 0;
    double threshold = 1;
  } bloom;
  /** Helps of the editor: a grid on the ground, and the axes. */
  bool grid = false, axes = false;

  /** The settings above changed since it was drawn. */
  bool changed = true;
  /** Kept by the renderer between frames. */
  struct Targets;
  std::shared_ptr<Targets> targets;
};

}  // namespace artz::render
