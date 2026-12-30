#pragma once
/**
 * What the props of a render node (02 § 2.6, 02 § 2.14.2) mean to the renderers. The logic sends
 * them resolved: tokens, bindings and translations are already values.
 */
#include <functional>
#include <string>
#include <string_view>

#include "artz/host/json.h"
#include "artz/model.h"
#include "artz/render/scene.h"
#include "artz/render/scene3d.h"

namespace artz::host {

/** `#RRGGBB` or `#RRGGBBAA`; anything else gives `fallback`. */
render::Color parseColor(const Json& v, render::Color fallback = {});

/** The 2D render node types, by their names in the logic. */
bool nodeType(std::string_view name, render::NodeType& out);

/**
 * Sets everything that the props and the label of a 2D node decide, as if the node were new. Its
 * box, place, visibility, children and what the renderer keeps of it stay.
 */
void readNode(render::Node& node, render::NodeType type, const Json& props,
              const std::string& label);

/** The 3D render node types, by their names in the logic. */
bool node3DType(std::string_view name, render::Node3DType& out);

/** Sets what the props of a 3D node decide, as `readNode` does. Its transform stays. */
void readNode3D(render::Node3D& node, render::Node3DType type, const Json& props);

/** `transform3d` of an update: position, rotation, scale. */
void readTransform3D(render::Node3D& node, const Json& transform);

/**
 * The settings of a `viewport3d` (its `viewport` options) for its view, except the camera, which
 * is a node. `renderScale` gets their render scale.
 */
void readView(render::View3D& view, double& renderScale, const Json& options);

/**
 * The `material.<name>.<param>` and `part.<name>.<prop>` props of a model, for the names the
 * model has. `colorMap` gives the number of an image for `baseColorMap`, 0 if there is none;
 * `lightMap` that of mixed light for `emissiveMap`, which only programs around the engine use.
 */
void readOverrides(render::Node3D& node, const ModelView& model, const Json& props,
                   const std::function<uint32_t(const std::string&)>& colorMap,
                   const std::function<uint32_t(const std::string&)>& lightMap = nullptr);

/** The clip poses of a model (the `clips` of an update), for the clips the model has. */
void readClips(render::Node3D& node, const ModelView& model, const Json& clips);

}  // namespace artz::host
