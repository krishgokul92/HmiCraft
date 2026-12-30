#include "artz/host/nodes.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "artz/value.h"

namespace artz::host {

using render::Align;
using render::Blend;
using render::Cap;
using render::Color;
using render::Fit;
using render::Join;
using render::LightKind;
using render::Node;
using render::Node3D;
using render::Node3DType;
using render::NodeType;
using render::Paint;
using render::PathCommand;
using render::SceneBackground;
using render::StrokeAlign;
using render::ToneMapping;
using render::Vector3;

namespace {

int hex(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

Paint parsePaint(const Json& v) {
  Paint p;
  if (v.kind == Json::kString) return Paint::solid(parseColor(v));
  if (v.kind != Json::kObject) return p;
  for (const Json& s : v["stops"].list) {
    p.stops.push_back({static_cast<float>(std::clamp(s["at"].num(), 0.0, 1.0)),
                       parseColor(s["color"])});
  }
  if (p.stops.empty()) return p;
  if (p.stops.size() == 1) return Paint::solid(p.stops.front().color);
  std::stable_sort(p.stops.begin(), p.stops.end(),
                   [](const auto& a, const auto& b) { return a.at < b.at; });
  const std::string type = v["type"].str();
  if (type == "linear") {
    p.kind = Paint::Kind::kLinear;
    p.angle = v["angle"].num(90);
  } else {
    p.kind = type == "radial" ? Paint::Kind::kRadial : Paint::Kind::kConic;
    p.angle = v["startAngle"].num(0);
    const auto& center = v["center"].list;
    if (center.size() >= 2) {
      p.centerX = center[0].num(0.5);
      p.centerY = center[1].num(0.5);
    }
    p.radius = std::max(0.0, v["radius"].num(0.5));
  }
  return p;
}

/** A prop that may be absent (the default) or null (nothing). */
Paint paintProp(const Json& props, const char* name, const char* fallback) {
  if (props.has(name)) return parsePaint(props[name]);
  Json v;
  if (fallback != nullptr) {
    v.kind = Json::kString;
    v.string = fallback;
  }
  return parsePaint(v);
}

Cap parseCap(const std::string& s) {
  return s == "round" ? Cap::kRound : s == "square" ? Cap::kSquare : Cap::kButt;
}

Align parseAlign(const std::string& s) {
  if (s == "center" || s == "middle") return Align::kMiddle;
  if (s == "right" || s == "bottom") return Align::kEnd;
  return Align::kStart;
}

/**
 * `commands`: 0 move, 1 line, 2 quad, 3 cubic, 4 close, each followed by its coordinates, as the
 * deploy tool writes SVG path data.
 */
void readPath(const Json& props, Node& n) {
  const auto& list = props["commands"].list;
  for (size_t i = 0; i < list.size();) {
    PathCommand c;
    const int op = static_cast<int>(list[i++].num(-1));
    if (op < PathCommand::kMove || op > PathCommand::kClose) break;
    c.op = static_cast<PathCommand::Op>(op);
    const auto next = [&] { return i < list.size() ? list[i++].num() : 0; };
    if (c.op == PathCommand::kQuad || c.op == PathCommand::kCubic) {
      c.x1 = next();
      c.y1 = next();
    }
    if (c.op == PathCommand::kCubic) {
      c.x2 = next();
      c.y2 = next();
    }
    if (c.op != PathCommand::kClose) {
      c.x = next();
      c.y = next();
    }
    n.path.push_back(c);
  }
  const auto& vb = props["viewBox"].list;
  for (size_t i = 0; i < 4 && i < vb.size(); i++) n.viewBox[i] = vb[i].num();
  n.trimStart = props["trimStart"].num(0);
  n.trimEnd = props["trimEnd"].num(1);
  const std::string join = props["lineJoin"].str();
  n.join = join == "round" ? Join::kRound : join == "bevel" ? Join::kBevel : Join::kMiter;
  n.cap = parseCap(props["lineCap"].str());
}

/** Numbers and booleans are shown as text. */
std::string contentOf(const Json& v) {
  if (v.kind == Json::kBool) return v.boolean ? "true" : "false";
  if (v.kind != Json::kNumber) return v.str();
  std::string out;
  const artz::Value text = artz::toText(artz::Value::number(v.number));
  for (uint32_t i = 0; i < text.asText().length(); i++) out += static_cast<char>(text.asText()[i]);
  return out;
}

void readText(const Json& props, Node& n) {
  n.content = contentOf(props["text"]);
  auto& in = n.text;
  in.font.family = props["fontFamily"].str("Inter");
  in.font.size = props["fontSize"].num(16);
  in.font.weight = static_cast<int>(props["fontWeight"].num(400));
  in.font.italic = props["fontStyle"].str() == "italic";
  in.font.letterSpacing = props["letterSpacing"].num(0);
  in.font.tabular = props["tabularNumbers"].flag();
  for (const Json& f : props["fontFallback"].list) in.font.fallback.push_back(f.str());
  in.lineHeight = props["lineHeight"].num(1.2);
  in.wrap = props["wrap"].str() != "none";
  in.maxLines = static_cast<int>(props["maxLines"].num(0));
  in.minFontSize = props["minFontSize"].num(8);
  const std::string over = props["overflow"].str();
  in.overflow = over == "clip"       ? artz::text::Overflow::kClip
                : over == "ellipsis" ? artz::text::Overflow::kEllipsis
                : over == "shrink"   ? artz::text::Overflow::kShrink
                                     : artz::text::Overflow::kVisible;
  n.alignH = parseAlign(props["alignH"].str());
  n.alignV = parseAlign(props["alignV"].str());
}

void readImage(const Json& props, Node& n) {
  const std::string fit = props["fit"].str();
  n.fit = fit == "contain" ? Fit::kContain
          : fit == "cover" ? Fit::kCover
          : fit == "none"  ? Fit::kNone
                           : Fit::kStretch;
  if (props["tint"].kind == Json::kString) n.tint = parseColor(props["tint"], n.tint);
  n.smooth = props["smoothing"].flag(true);
  const Json& slices = props["nineSlice"];
  n.nineSlice = slices.kind == Json::kNumber || slices.list.size() == 4;
  if (slices.kind == Json::kNumber) n.slices.fill(slices.number);
  for (size_t i = 0; i < 4 && i < slices.list.size(); i++) n.slices[i] = slices.list[i].num();
  n.content = props["source"].str();
}

Vector3 vector(const Json& v, Vector3 fallback) {
  if (v.list.size() != 3) return fallback;
  return {v.list[0].num(), v.list[1].num(), v.list[2].num()};
}

artz::Text text(const std::string& s) { return artz::Text(s.c_str(), static_cast<uint32_t>(s.size())); }

}  // namespace

Color parseColor(const Json& v, Color fallback) {
  const std::string& s = v.string;
  if (v.kind != Json::kString || (s.size() != 7 && s.size() != 9) || s[0] != '#') return fallback;
  float c[4] = {0, 0, 0, 1};
  for (size_t i = 0; i * 2 + 1 < s.size(); i++) {
    const int hi = hex(s[i * 2 + 1]);
    const int lo = hex(s[i * 2 + 2]);
    if (hi < 0 || lo < 0) return fallback;
    c[i] = static_cast<float>(hi * 16 + lo) / 255.0f;
  }
  return {c[0], c[1], c[2], c[3]};
}

bool nodeType(std::string_view name, NodeType& out) {
  static const std::pair<std::string_view, NodeType> kTypes[] = {
      {"group", NodeType::kGroup},     {"rect", NodeType::kRect},
      {"ellipse", NodeType::kEllipse}, {"arc", NodeType::kArc},
      {"path", NodeType::kPath},       {"text", NodeType::kText},
      {"image", NodeType::kImage},     {"viewport3d", NodeType::kViewport},
      {"placeholder", NodeType::kPlaceholder}};
  for (const auto& [n, t] : kTypes) {
    if (n == name) {
      out = t;
      return true;
    }
  }
  return false;
}

void readNode(Node& node, NodeType type, const Json& props, const std::string& label) {
  Node n;
  n.type = type;
  n.opacity = props["opacity"].num(1);
  const std::string blend = props["blendMode"].str();
  n.blend = blend == "add"        ? Blend::kAdd
            : blend == "multiply" ? Blend::kMultiply
            : blend == "screen"   ? Blend::kScreen
                                  : Blend::kNormal;
  n.isolate = props["isolate"].flag();
  n.stroke = paintProp(props, "stroke", nullptr);
  n.strokeWidth = props["strokeWidth"].num(type == NodeType::kPath ? 1 : 0);
  const std::string align = props["strokeAlign"].str();
  n.strokeAlign = align == "center"    ? StrokeAlign::kCenter
                  : align == "outside" ? StrokeAlign::kOutside
                                       : StrokeAlign::kInside;
  const Json& radius = props["cornerRadius"];
  if (radius.kind == Json::kNumber) n.corners.fill(radius.number);
  for (size_t i = 0; i < 4 && i < radius.list.size(); i++) n.corners[i] = radius.list[i].num();
  n.clip = props["clip"].flag();
  n.glow = std::max(0.0, props["glow"].num(0));
  n.glowStrength = std::max(0.0, props["glowStrength"].num(1));
  n.hasGlowColor = props["glowColor"].kind == Json::kString;
  n.glowColor = parseColor(props["glowColor"]);
  n.blur = std::max(0.0, props["blur"].num(0));

  switch (type) {
    case NodeType::kRect: {
      n.fill = paintProp(props, "fill", "#D9D9D9FF");
      const Json& shadow = props["shadow"];
      if (shadow.kind == Json::kObject) {
        n.shadow.color = parseColor(shadow["color"], {0, 0, 0, 0.25f});
        n.shadow.x = shadow["offsetX"].num();
        n.shadow.y = shadow["offsetY"].num();
        n.shadow.blur = std::max(0.0, shadow["blur"].num());
        n.shadow.spread = shadow["spread"].num();
      }
      break;
    }
    case NodeType::kEllipse:
      n.fill = paintProp(props, "fill", "#D9D9D9FF");
      break;
    case NodeType::kArc:
      n.fill = paintProp(props, "color", "#3D8BFFFF");
      n.startAngle = props["startAngle"].num(-135);
      n.endAngle = props["endAngle"].num(135);
      n.thickness = props["thickness"].num(12);
      n.cap = parseCap(props["cap"].str());
      break;
    case NodeType::kPath:
      n.fill = paintProp(props, "fill", "#000000FF");
      readPath(props, n);
      break;
    case NodeType::kText:
      n.fill = paintProp(props, "color", "#000000FF");
      readText(props, n);
      break;
    case NodeType::kImage:
      readImage(props, n);
      break;
    case NodeType::kPlaceholder:
      n.content = label;
      break;
    case NodeType::kViewport:
      break;
    case NodeType::kGroup:
      n.fill = paintProp(props, "fill", nullptr);
      break;
  }

  // What the props do not decide.
  n.transform = node.transform;
  n.width = node.width;
  n.height = node.height;
  n.visible = node.visible;
  n.texture = node.texture;
  n.parent = node.parent;
  n.children = std::move(node.children);
  n.cache = std::move(node.cache);
  node = std::move(n);
  for (const auto& c : node.children) c->parent = &node;
  node.touchDrawing();
}

bool node3DType(std::string_view name, Node3DType& out) {
  static const std::pair<std::string_view, Node3DType> kTypes[] = {
      {"scene", Node3DType::kScene},   {"group3d", Node3DType::kGroup},
      {"model", Node3DType::kModel},   {"camera", Node3DType::kCamera},
      {"light", Node3DType::kLight}};
  for (const auto& [n, t] : kTypes) {
    if (n == name) {
      out = t;
      return true;
    }
  }
  return false;
}

void readNode3D(Node3D& node, Node3DType type, const Json& p) {
  Node3D n;
  n.type = type;
  n.castShadow = p["castShadow"].flag();
  n.receiveShadow = p["receiveShadow"].flag();
  switch (type) {
    case Node3DType::kScene: {
      n.environmentIntensity = p["envIntensity"].num(1);
      n.environmentRotation = p["envRotation"].num(0);
      const std::string background = p["background"].str("color");
      n.background = background == "environment"   ? SceneBackground::kEnvironment
                     : background == "transparent" ? SceneBackground::kTransparent
                                                   : SceneBackground::kColor;
      n.backgroundColor = parseColor(p["backgroundColor"], n.backgroundColor);
      n.backgroundBlur = p["backgroundBlur"].num(0);
      n.shadowCatcher = p["shadowCatcher"].num(0);
      break;
    }
    case Node3DType::kCamera:
      n.orthographic = p["projection"].str() == "orthographic";
      n.fov = p["fov"].num(45);
      n.near = p["near"].num(0.1);
      n.far = p["far"].num(1000);
      n.orthoHeight = p["orthoHeight"].num(10);
      if (p["target"].list.size() == 3) n.target = vector(p["target"], {});
      break;
    case Node3DType::kLight: {
      const std::string kind = p["kind"].str();
      n.light = kind == "point"     ? LightKind::kPoint
                : kind == "spot"    ? LightKind::kSpot
                : kind == "ambient" ? LightKind::kAmbient
                                    : LightKind::kDirectional;
      n.color = parseColor(p["color"], {1, 1, 1, 1});
      n.intensity = p["intensity"].num(1);
      n.range = p["range"].num(0);
      n.spotAngle = p["spotAngle"].num(30);
      n.penumbra = p["penumbra"].num(0.2);
      n.shadowMapSize = static_cast<int>(p["shadowMapSize"].num(2048));
      n.shadowBias = p["shadowBias"].num(-0.0005);
      n.shadowNormalBias = p["shadowNormalBias"].num(0.02);
      n.shadowExtent = p["shadowExtent"].num(0);
      break;
    }
    case Node3DType::kModel:
    case Node3DType::kGroup:
      break;
  }
  n.position = node.position;
  n.rotation = node.rotation;
  n.scale = node.scale;
  n.visible = node.visible;
  n.parent = node.parent;
  n.children = std::move(node.children);
  node = std::move(n);
  for (const auto& c : node.children) c->parent = &node;
  node.touch();
}

void readTransform3D(Node3D& node, const Json& t) {
  node.position = vector(t["position"], {0, 0, 0});
  node.rotation = vector(t["rotation"], {0, 0, 0});
  node.scale = vector(t["scale"], {1, 1, 1});
  node.touch();
}

void readView(render::View3D& view, double& renderScale, const Json& o) {
  view.transparent = o["transparent"].flag();
  view.antialias = o["antialias"].flag(true);
  const std::string tone = o["toneMapping"].str("aces");
  view.toneMapping = tone == "none"      ? ToneMapping::kNone
                     : tone == "agx"     ? ToneMapping::kAgx
                     : tone == "neutral" ? ToneMapping::kNeutral
                                         : ToneMapping::kAces;
  view.exposure = o["exposure"].num(1);
  view.bloom = {};
  const Json& bloom = o["bloom"];
  if (bloom.kind == Json::kObject) {
    view.bloom = {bloom["strength"].num(0), bloom["radius"].num(0), bloom["threshold"].num(1)};
  }
  renderScale = std::clamp(o["renderScale"].num(1), 0.25, 2.0);
  // Design mode (07 § 7.14): the editor's camera and its helps.
  const Json& editor = o["editor"];
  view.freeCamera.reset();
  view.grid = editor["grid"].flag();
  view.axes = editor["axes"].flag();
  const Json& camera = editor["camera"];
  if (camera.kind == Json::kObject) {
    render::FreeCamera free;
    free.position = vector(camera["position"], free.position);
    free.target = vector(camera["target"], free.target);
    free.fov = camera["fov"].num(free.fov);
    free.near = camera["near"].num(free.near);
    free.far = camera["far"].num(free.far);
    free.orthoHeight = std::max(0.0, camera["orthoHeight"].num(0));
    view.freeCamera = free;
  }
  view.changed = true;
}

void readOverrides(Node3D& n, const ModelView& model, const Json& props,
                   const std::function<uint32_t(const std::string&)>& colorMap,
                   const std::function<uint32_t(const std::string&)>& lightMap) {
  n.materials.clear();
  n.parts.clear();
  for (const auto& [key, v] : props.object) {
    const size_t first = key.find('.');
    const size_t last = key.rfind('.');
    if (first == std::string::npos || last <= first + 1 || v.isNull()) continue;
    const std::string family = key.substr(0, first);
    const std::string name = key.substr(first + 1, last - first - 1);
    const std::string param = key.substr(last + 1);
    if (family == "material") {
      const uint32_t material = model.findMaterial(text(name));
      if (material == artz::kModelNone) continue;
      auto o = std::find_if(n.materials.begin(), n.materials.end(),
                            [&](const render::MaterialOverride& m) { return m.material == material; });
      if (o == n.materials.end()) {
        n.materials.emplace_back();
        o = n.materials.end() - 1;
        o->material = material;
      }
      const float value = static_cast<float>(v.num());
      if (param == "baseColor") o->baseColor = parseColor(v);
      if (param == "metallic") o->metallic = value;
      if (param == "roughness") o->roughness = value;
      if (param == "emissive") o->emissive = parseColor(v);
      if (param == "emissiveIntensity") o->emissiveIntensity = value;
      if (param == "opacity") o->opacity = value;
      if (param == "alphaMode") {
        o->alphaMode = v.str() == "blend"  ? artz::ModelAlpha::kBlend
                       : v.str() == "mask" ? artz::ModelAlpha::kMask
                                           : artz::ModelAlpha::kOpaque;
      }
      if (param == "baseColorMap") o->baseColorMap = colorMap(v.str());
      if (param == "emissiveMap" && lightMap != nullptr) o->emissiveMap = lightMap(v.str());
      if (param == "window") o->window = v.flag(false);
    } else if (family == "part") {
      const uint32_t part = model.findNode(text(name));
      if (part == artz::kModelNone) continue;
      auto o = std::find_if(n.parts.begin(), n.parts.end(),
                            [&](const render::PartOverride& p) { return p.node == part; });
      if (o == n.parts.end()) {
        n.parts.emplace_back();
        o = n.parts.end() - 1;
        o->node = part;
      }
      if (param == "visible") o->visible = v.flag(true);
      if (v.list.size() != 3) continue;
      if (param == "position") o->position = vector(v, {});
      if (param == "rotation") o->rotation = vector(v, {});
      if (param == "scale") o->scale = vector(v, {1, 1, 1});
    }
  }
  n.touch();
}

void readClips(Node3D& n, const ModelView& model, const Json& clips) {
  n.clips.clear();
  for (const Json& c : clips.list) {
    const uint32_t clip = model.findClip(text(c["clip"].str()));
    if (clip == artz::kModelNone) continue;
    n.clips.push_back({clip, c["timeMs"].num() / 1000, c["weight"].num(1)});
  }
  n.touch();
}

}  // namespace artz::host
