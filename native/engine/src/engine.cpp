#include "artz/engine/engine.h"

#include <algorithm>
#include <charconv>
#include <chrono>
#include <cmath>
#include <cstring>
#include <ctime>
#include <set>
#include <unordered_map>
#include <utility>

#include "bundle.h"
#include "can.h"
#include "feeds.h"
#include "guide.h"
#include "artz/host/nodes.h"
#include "artz/logic/values.h"
#include "artz/math.h"
#include "artz/model.h"
#include "artz/number.h"
#include "artz/package.h"
#include "artz/picture.h"

namespace artz::engine {

namespace {

using host::Json;
using logic::field;
using logic::ObjectMaker;
using logic::text;
using logic::utf8;

/** The font the packer puts last into every package (`packages/deploy/src/pack.ts`). */
constexpr const char* kBuiltInFontId = "default-font";
/** Largest `dt` of one step (05 § 5.3). */
constexpr double kMaxDtMs = 100;

double clampDt(double dt) { return std::isfinite(dt) ? std::min(kMaxDtMs, std::max(0.0, dt)) : 0; }

/** A value of the logic as the drawing reads it. None (a prop no longer set) is `kAbsent`. */
Json toJson(const Value& v, int depth = 0) {
  Json j;
  switch (v.type()) {
    case ValueType::kNone:
      j.kind = Json::kAbsent;
      break;
    case ValueType::kNull:
      break;
    case ValueType::kBoolean:
      j.kind = Json::kBool;
      j.boolean = v.asBoolean();
      break;
    case ValueType::kNumber:
      j.kind = Json::kNumber;
      j.number = v.asNumber();
      break;
    case ValueType::kString:
      j.kind = Json::kString;
      j.string = utf8(v);
      break;
    case ValueType::kList:
      j.kind = Json::kList;
      if (depth > 64) break;
      j.list.reserve(v.size());
      for (uint32_t i = 0; i < v.size(); i++) j.list.push_back(toJson(v.item(i), depth + 1));
      break;
    case ValueType::kObject:
      j.kind = Json::kObject;
      if (depth > 64) break;
      j.object.reserve(v.size());
      for (uint32_t i = 0; i < v.size(); i++) {
        const ObjectEntry& e = v.entry(i);
        j.object.emplace_back(utf8(e.key), toJson(e.value, depth + 1));
      }
      break;
    default:
      break;
  }
  return j;
}

Json number(double x) {
  Json j;
  j.kind = Json::kNumber;
  j.number = x;
  return j;
}

/**
 * Path props as the editor's drawing gets them (`packages/renderer-native/src/path.ts`): `d`
 * becomes `commands` (0 move, 1 line, 2 quad, 3 cubic, 4 close, each with its coordinates), and
 * the view box is always there.
 */
void pathProps(const Value& d, const Value& viewBox, Json& props) {
  const std::vector<logic::PathCommand> commands =
      logic::parsePathData(d.isString() ? utf8(d) : std::string());
  Json list;
  list.kind = Json::kList;
  for (const logic::PathCommand& c : commands) {
    switch (c.op) {
      case 'M':
        list.list.push_back(number(0));
        break;
      case 'L':
        list.list.push_back(number(1));
        break;
      case 'Q':
        list.list.push_back(number(2));
        list.list.push_back(number(c.x1));
        list.list.push_back(number(c.y1));
        break;
      case 'C':
        list.list.push_back(number(3));
        list.list.push_back(number(c.x1));
        list.list.push_back(number(c.y1));
        list.list.push_back(number(c.x2));
        list.list.push_back(number(c.y2));
        break;
      default:
        list.list.push_back(number(4));
        continue;
    }
    list.list.push_back(number(c.x));
    list.list.push_back(number(c.y));
  }
  Json box;
  box.kind = Json::kList;
  double b[4] = {0, 0, 1, 1};
  bool given = viewBox.isList() && viewBox.size() == 4;
  for (uint32_t i = 0; given && i < 4; i++) given = viewBox.item(i).isNumber();
  if (given) {
    for (uint32_t i = 0; i < 4; i++) b[i] = viewBox.item(i).asNumber();
  } else if (!logic::pathBounds(commands, b)) {
    b[0] = 0, b[1] = 0, b[2] = 1, b[3] = 1;
  }
  for (const double x : b) box.list.push_back(number(x));
  const auto set = [&](const char* key, Json value) {
    for (auto& [k, v] : props.object) {
      if (k == key) {
        v = std::move(value);
        return;
      }
    }
    props.object.emplace_back(key, std::move(value));
  };
  props.object.erase(std::remove_if(props.object.begin(), props.object.end(),
                                    [](const auto& e) { return e.first == "d"; }),
                     props.object.end());
  set("commands", std::move(list));
  set("viewBox", std::move(box));
}

/** The device screen in the window (`apps/player/src/fit.ts`), CSS px. */
struct Fit {
  double scale = 1, x = 0, y = 0, width = 1, height = 1;
};

Fit fitDevice(double vw, double vh, double dw, double dh) {
  dw = dw > 0 && std::isfinite(dw) ? dw : 1;
  dh = dh > 0 && std::isfinite(dh) ? dh : 1;
  vw = vw > 0 && std::isfinite(vw) ? vw : dw;
  vh = vh > 0 && std::isfinite(vh) ? vh : dh;
  Fit f;
  f.scale = std::min(vw / dw, vh / dh);
  f.width = std::max(1.0, std::round(dw * f.scale));
  f.height = std::max(1.0, std::round(dh * f.scale));
  f.x = std::floor((vw - f.width) / 2);
  f.y = std::floor((vh - f.height) / 2);
  return f;
}

/** One linear channel (0–1) as an sRGB byte (`packages/renderer-web/src/gltf-info.ts`). */
int srgbByte(double linear) {
  const double c = std::min(1.0, std::max(0.0, std::isfinite(linear) ? linear : 0));
  const double s = c <= 0.0031308 ? 12.92 * c : 1.055 * math::pow(c, 1 / 2.4) - 0.055;
  return static_cast<int>(std::floor(s * 255 + 0.5));
}

std::string hexOf(const float* rgb) {
  static const char digits[] = "0123456789ABCDEF";
  std::string out = "#";
  for (int i = 0; i < 3; i++) {
    const int b = srgbByte(rgb[i]);
    out += digits[b >> 4];
    out += digits[b & 15];
  }
  return out + "FF";
}

/** A number of a model as its file wrote it: the shortest decimal that gives the same float. */
double shortest(float f) {
  if (!std::isfinite(f)) return 0;
  char buffer[32];
  const auto r = std::to_chars(buffer, buffer + sizeof buffer, f);
  double out = f;
  parseDouble(buffer, r.ptr, out);
  return out;
}

std::string nameOf(const ModelView& model, uint32_t number) {
  return number == kModelNone ? std::string() : utf8(model.name(number));
}

/** What a model contains, as the logic expects it (05 § 5.12). */
Value modelInfo(const ModelView& model) {
  std::vector<Value> materials;
  for (const ModelMaterial& m : model.materials()) {
    if (m.name == kModelNone) continue;
    const char* alpha = m.alphaMode == ModelAlpha::kBlend  ? "blend"
                        : m.alphaMode == ModelAlpha::kMask ? "mask"
                                                           : "opaque";
    materials.push_back(ObjectMaker()
                            .set("name", text(nameOf(model, m.name)))
                            .set("baseColor", text(hexOf(m.baseColor)))
                            .set("metallic", Value::number(shortest(m.metallic)))
                            .set("roughness", Value::number(shortest(m.roughness)))
                            .set("emissive", text(hexOf(m.emissive)))
                            .set("emissiveIntensity", Value::number(shortest(m.emissiveStrength)))
                            .set("opacity", Value::number(shortest(m.baseColor[3])))
                            .set("alphaMode", text(alpha))
                            .finish());
  }
  std::vector<Value> nodes;
  const auto all = model.nodes();
  for (uint32_t i = 0; i < all.size(); i++) {
    const ModelNode& n = all[i];
    if (n.name == kModelNone) continue;
    const std::string parent = n.parent == kModelNone || n.parent >= all.size()
                                   ? std::string()
                                   : nameOf(model, all[n.parent].name);
    nodes.push_back(ObjectMaker()
                        .set("name", text(nameOf(model, n.name)))
                        .set("parent", parent.empty() ? Value::null() : text(parent))
                        .finish());
  }
  std::vector<Value> clips;
  for (const ModelClip& c : model.clips()) {
    clips.push_back(ObjectMaker()
                        .set("name", text(nameOf(model, c.name)))
                        .set("durationMs", Value::number(static_cast<double>(c.duration) * 1000))
                        .finish());
  }
  return ObjectMaker()
      .set("materials", logic::listOf(materials))
      .set("nodes", logic::listOf(nodes))
      .set("clips", logic::listOf(clips))
      .set("triangles", Value::number(model.header().triangles))
      .finish();
}

/** A text setting of an asset, or "". */
std::string setting(const Package& package, const PackageAsset& asset, const char* name) {
  PackedCursor at = asset.settings;
  if (at.tag() != PackedTag::kObject) return "";
  for (uint32_t n = at.number(); n > 0; n--) {
    const bool wanted = utf8(package.text(at.number())) == name;
    PackedCursor value = at;
    at.skipValue();
    if (wanted && value.tag() == PackedTag::kText) return utf8(package.text(value.number()));
  }
  return "";
}

/** A number setting of an asset, or 0. */
double numberSetting(const Package& package, const PackageAsset& asset, const char* name) {
  PackedCursor at = asset.settings;
  if (at.tag() != PackedTag::kObject) return 0;
  for (uint32_t n = at.number(); n > 0; n--) {
    const bool wanted = utf8(package.text(at.number())) == name;
    PackedCursor value = at;
    at.skipValue();
    if (!wanted) continue;
    const PackedTag tag = value.tag();
    if (tag == PackedTag::kWhole) return value.signedNumber();
    if (tag == PackedTag::kNumber) return value.real();
    return 0;
  }
  return 0;
}

/** Minutes by which the computer's local time is ahead of UTC at a time. */
double localOffsetMinutes(double epochMs) {
  if (!std::isfinite(epochMs)) return 0;
  const std::time_t t = static_cast<std::time_t>(std::floor(epochMs / 1000));
  std::tm local{}, utc{};
#ifdef _WIN32
  if (localtime_s(&local, &t) != 0 || gmtime_s(&utc, &t) != 0) return 0;
#else
  if (localtime_r(&t, &local) == nullptr || gmtime_r(&t, &utc) == nullptr) return 0;
#endif
  const auto minutes = [](const std::tm& d) {
    // Days from the civil date (proleptic Gregorian), then minutes.
    const int y = d.tm_year + 1900 - (d.tm_mon < 2 ? 1 : 0);
    const int era = (y >= 0 ? y : y - 399) / 400;
    const int yoe = y - era * 400;
    const int m = d.tm_mon + 1;
    const int doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d.tm_mday - 1;
    const int doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    const double days = static_cast<double>(era) * 146097 + doe;
    return days * 1440 + d.tm_hour * 60 + d.tm_min;
  };
  return minutes(local) - minutes(utc);
}

double systemClockMs() {
  using namespace std::chrono;
  return static_cast<double>(
      duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count());
}

double steadyMs() {
  using namespace std::chrono;
  return duration<double, std::milli>(steady_clock::now().time_since_epoch()).count();
}

}  // namespace

// ================================================================================================

struct Engine::Impl : logic::Backend {
  explicit Impl(const render::Gl& g) : gl(g) {}

  const render::Gl& gl;
  std::unique_ptr<host::Drawing> drawing;
  /** The package's bytes, at a multiple of 16. */
  std::vector<uint8_t> storage;
  Package package;
  bool open = false;
  /** Data feeds; before `player`, which closes its connections when it goes. */
  std::unique_ptr<Feeds> feeds;
  std::unique_ptr<logic::Player> player;
  Options options;
  double designWidth = 0, designHeight = 0;
  int pxWidth = 1, pxHeight = 1;
  double resolution = 1;
  Fit fit;

  /** Assets by id: the package's number. */
  std::unordered_map<std::string, uint32_t> assets;
  /** Answers of asset loads, given before the next step (the logic expects them later). */
  std::vector<std::function<void()>> pending;
  /** Render node types and the path props as the logic sent them. */
  std::unordered_map<int, std::string> types;
  struct PathSource {
    Value d, viewBox;
  };
  std::unordered_map<int, PathSource> paths;
  std::vector<int64_t> redraw;
  std::set<int> activePointers;
  Stats stats;
  std::vector<std::function<void(const std::string&, const Value&)>> writeListeners;
  std::vector<std::function<void(const logic::LogEntry&)>> logListeners;
  std::vector<std::function<void(uint32_t, bool, const uint8_t*, size_t)>> canListeners;
  bool canSimulated = true;

  /** Applies `canSimulated` to every message of the loaded project's catalogs. */
  void applyCanSimulate() {
    if (!open) return;
    const Value state = player->canState(1e18);
    const Value* messages = state.isObject() ? logic::field(state, "messages") : nullptr;
    for (uint32_t i = 0; messages != nullptr && i < messages->size(); i++) {
      const Value& m = messages->item(i);
      const Value* source = logic::field(m, "source");
      const Value* name = logic::field(m, "name");
      if (source == nullptr || name == nullptr) continue;
      player->canSimulate(logic::utf8(*source), logic::utf8(*name), canSimulated);
    }
  }

  // -------------------------------------------------------------- the logic's backend

  void createNode(int id, const std::string& type) override {
    types[id] = type;
    drawing->createNode(id, type);
  }

  void updateNode(int id, const Value& update) override {
    Json out;
    out.kind = Json::kObject;
    const Value* props = nullptr;
    for (uint32_t i = 0; i < update.size(); i++) {
      const ObjectEntry& e = update.entry(i);
      const std::string key = utf8(e.key);
      if (key == "props") {
        props = &e.value;
        continue;
      }
      if (e.value.isNone()) continue;
      out.object.emplace_back(key, toJson(e.value));
    }
    if (props != nullptr && props->isObject()) {
      Json p = toJson(*props);
      const auto type = types.find(id);
      if (type != types.end() && type->second == "path") {
        const Value* d = field(*props, "d");
        const Value* box = field(*props, "viewBox");
        if (d != nullptr || box != nullptr) {
          PathSource& kept = paths[id];
          if (d != nullptr) kept.d = *d;
          if (box != nullptr) kept.viewBox = *box;
          pathProps(kept.d, kept.viewBox, p);
        }
      }
      out.object.emplace_back("props", std::move(p));
    }
    drawing->updateNode(id, out);
  }

  void setChildren(int id, const std::vector<int>& children) override {
    Json list;
    list.kind = Json::kList;
    list.list.reserve(children.size());
    for (const int c : children) list.list.push_back(number(c));
    drawing->setChildrenOf(id, list);
  }

  void removeNode(int id) override {
    types.erase(id);
    paths.erase(id);
    drawing->removeNode(id);
  }

  void setRoot(int id) override { drawing->setRootNode(id); }

  logic::TextMetrics measureText(const logic::TextStyle& style, const std::string& s,
                                 double maxWidth, bool wrap) override {
    text::FontSpec font;
    font.family = style.fontFamily;
    font.size = style.fontSize;
    font.weight = static_cast<int>(style.fontWeight);
    font.italic = style.fontStyle == "italic";
    font.letterSpacing = style.letterSpacing;
    font.tabular = style.tabularNumbers;
    font.fallback = style.fallbackFamilies;
    const text::Metrics m = drawing->measure(font, s, style.lineHeight, wrap ? maxWidth : -1);
    logic::TextMetrics out;
    out.lineCount = std::max(1, static_cast<int>(m.lines.size()));
    for (const auto& line : m.lines) out.lineWidths.push_back(line.width);
    if (out.lineWidths.empty()) out.lineWidths.push_back(0);
    out.width = m.width;
    out.height = out.lineCount * style.fontSize * style.lineHeight;
    return out;
  }

  void render(const std::vector<int>& redraw3d) override {
    for (const int id : redraw3d) redraw.push_back(id);
  }

  void loadAsset(const std::string& id, const std::string& kind,
                 std::function<void(const logic::AssetInfo&)> done) override {
    drawing->expectAsset(id);
    pending.push_back([this, id, kind, done = std::move(done)]() { done(loadNow(id, kind)); });
  }

  bool raycast3d(int viewport, const logic::Ray3D& ray, std::vector<logic::Hit3D>* hits) override {
    for (const host::ModelHit& h : drawing->raycast(viewport, ray.origin, ray.direction)) {
      logic::Hit3D hit;
      hit.node = static_cast<int>(h.node);
      hit.hasPart = !h.part.empty();
      hit.part = h.part;
      hit.distance = h.distance;
      hits->push_back(std::move(hit));
    }
    return true;
  }

  bool bounds3d(int id, const std::string* part, logic::Bounds3D* out) override {
    render::Vector3 min{}, max{};
    if (!drawing->bounds(id, part, min, max)) return false;
    out->min = min;
    out->max = max;
    return true;
  }

  // -------------------------------------------------------------- assets

  /** The bytes of the asset's sections, in their order (a model first, then its pictures). */
  std::vector<PackageSection> sectionsOf(const PackageAsset& a) const {
    std::vector<PackageSection> out;
    PackedCursor at = a.sections;
    for (uint32_t i = 0; i < a.sectionCount; i++) {
      const SectionKind kind = a.kind == AssetKind::kFont                ? SectionKind::kFont
                               : a.kind == AssetKind::kModel && i == 0   ? SectionKind::kModel
                               : a.kind == AssetKind::kEnvironment       ? SectionKind::kLight
                                                                         : SectionKind::kPicture;
      out.push_back(package.section(kind, at.number()));
    }
    return out;
  }

  logic::AssetInfo loadNow(const std::string& id, const std::string& kind) {
    logic::AssetInfo info;
    info.id = id;
    const auto failed = [&](const std::string& why) {
      drawing->failAsset(id);
      info.ok = false;
      info.hasError = true;
      info.error = why;
      return info;
    };
    const auto it = assets.find(id);
    if (it == assets.end()) return failed("the package has no asset " + id);
    const PackageAsset& a = package.asset(it->second);
    if (a.sectionCount == 0) return failed("the file could not be packed");
    const std::vector<PackageSection> s = sectionsOf(a);
    if (kind == "font") {
      std::string family = setting(package, a, "family");
      if (family.empty()) family = id;
      if (!drawing->addFont(family, setting(package, a, "style") == "italic", s[0].bytes,
                            s[0].size)) {
        return failed("the font cannot be read");
      }
      info.ok = true;
      return info;
    }
    if (kind == "image") {
      Picture picture;
      if (readPicture(s[0].bytes, s[0].size, picture) != PictureLoad::kOk) {
        return failed("the picture is damaged");
      }
      const double w = numberSetting(package, a, "naturalWidth");
      const double h = numberSetting(package, a, "naturalHeight");
      if (!drawing->addPicture(id, s[0].bytes, s[0].size, w, h)) {
        return failed("the picture is damaged");
      }
      info.ok = true;
      info.hasSize = true;
      info.width = w > 0 ? w : picture.originalWidth;
      info.height = h > 0 ? h : picture.originalHeight;
      return info;
    }
    if (kind == "model") {
      std::vector<host::Section> sections;
      for (const PackageSection& p : s) sections.emplace_back(p.bytes, p.size);
      const ModelView* model = drawing->addModel(id, std::move(sections));
      if (model == nullptr) return failed("the model is damaged");
      info.ok = true;
      info.model = modelInfo(*model);
      return info;
    }
    if (kind == "environment") {
      if (!drawing->addEnvironment(id, s[0].bytes, s[0].size)) {
        return failed("the environment is damaged");
      }
      info.ok = true;
      return info;
    }
    return failed("unknown asset kind " + kind);
  }

  void pump() {
    for (int round = 0; round < 16 && !pending.empty(); round++) {
      std::vector<std::function<void()>> now;
      now.swap(pending);
      for (auto& f : now) f();
    }
  }

  // -------------------------------------------------------------- window

  void place() {
    if (drawing == nullptr) return;
    // A window of 490 px at density 0.6125 is 800 design px, not 799.9999999999999.
    const auto css = [&](int px) { return std::round(px / resolution * 1e6) / 1e6; };
    fit = fitDevice(css(pxWidth), css(pxHeight), designWidth, designHeight);
    drawing->setView(fit.scale, fit.x, fit.y);
  }

  bool inside(double x, double y) const {
    return x >= fit.x && y >= fit.y && x < fit.x + fit.width && y < fit.y + fit.height;
  }
};

// ================================================================================================

Engine::Engine(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}

Engine::~Engine() {
  if (impl_ == nullptr) return;
  // The logic tells the drawing what goes; the package outlives both.
  impl_->player.reset();
  impl_->drawing.reset();
}

std::unique_ptr<Engine> Engine::create(const render::Gl& gl, std::string& error) {
  auto impl = std::make_unique<Impl>(gl);
  impl->drawing = host::Drawing::create(gl, error);
  if (impl->drawing == nullptr) return nullptr;
  return std::unique_ptr<Engine>(new Engine(std::move(impl)));
}

bool Engine::load(std::vector<uint8_t> bytes, const Options& options, std::string& error) {
  Impl& e = *impl_;
  e.player.reset();
  e.feeds.reset();
  e.open = false;
  e.pending.clear();
  e.types.clear();
  e.paths.clear();
  e.redraw.clear();
  e.activePointers.clear();
  e.assets.clear();
  e.drawing = host::Drawing::create(e.gl, error);
  if (e.drawing == nullptr) return false;

  e.storage.assign(bytes.size() + kPackageAlignment, 0);
  const uintptr_t at = reinterpret_cast<uintptr_t>(e.storage.data());
  const size_t pad = (kPackageAlignment - at % kPackageAlignment) % kPackageAlignment;
  if (!bytes.empty()) std::memcpy(e.storage.data() + pad, bytes.data(), bytes.size());
  bytes = {};
  const PackageError problem = e.package.open(e.storage.data() + pad, e.storage.size() - kPackageAlignment);
  if (problem != PackageError::kNone) {
    error = packageErrorText(problem);
    return false;
  }
  logic::Bundle bundle;
  if (!bundle.read(e.package, &error)) return false;
  const Value& project = bundle.project();

  // The device profile, locale and theme, as the editor's Play and the web export choose them:
  // the one asked for, else the project's active one, else its first.
  const Value* profiles = field(project, "deviceProfiles");
  Value device;
  const std::string active = bundle.projectString("activeDeviceProfile");
  const std::string wanted = options.deviceProfile.empty() ? active : options.deviceProfile;
  if (profiles != nullptr && profiles->isList()) {
    for (uint32_t i = 0; i < profiles->size() && device.isNone(); i++) {
      const Value& p = profiles->item(i);
      if (logic::stringField(p, "id") == wanted) device = p;
    }
    if (device.isNone() && options.deviceProfile.empty() && profiles->size() > 0) {
      device = profiles->item(0);
    }
  }
  if (device.isNone()) {
    error = options.deviceProfile.empty()
                ? "The project has no device profile"
                : "The project has no device profile \"" + options.deviceProfile + "\"";
    return false;
  }
  if (options.width > 0 && options.height > 0) {
    // As the editor draws each document at its own size.
    device = logic::withField(device, "width", Value::number(options.width));
    device = logic::withField(device, "height", Value::number(options.height));
  }
  const Value* w = field(device, "width");
  const Value* h = field(device, "height");
  e.designWidth = w != nullptr && w->isNumber() ? w->asNumber() : 0;
  e.designHeight = h != nullptr && h->isNumber() ? h->asNumber() : 0;
  if (!(e.designWidth > 0) || !(e.designHeight > 0)) {
    error = "The device profile has no size";
    return false;
  }

  for (uint32_t i = 0; i < e.package.assetCount(); i++) {
    const PackageAsset& a = e.package.asset(i);
    if (a.kind == AssetKind::kData) continue;
    e.assets.emplace(utf8(e.package.text(a.id)), i);
  }
  // The built-in font is part of the engine, not of the project (05 § 5.14).
  const auto builtIn = e.assets.find(kBuiltInFontId);
  if (builtIn != e.assets.end()) {
    const PackageAsset& a = e.package.asset(builtIn->second);
    if (a.kind == AssetKind::kFont && a.sectionCount > 0) {
      const PackageSection s = e.sectionsOf(a)[0];
      std::string family = setting(e.package, a, "family");
      if (family.empty()) family = "Inter";
      if (e.drawing->addFont(family, false, s.bytes, s.size)) e.drawing->setDefaultFamily(family);
    }
  }

  e.options = options;
  e.drawing->showMissingImages(options.checkerboard);
  host::Json background;
  background.kind = Json::kString;
  background.string = options.background;
  e.drawing->setPasteboard(host::parseColor(background, {0, 0, 0, 1}), false, 0, 0, {});
  e.drawing->clipToScreen(e.designWidth, e.designHeight);
  e.place();

  logic::PlayerOptions po;
  po.play = options.play;
  po.deviceProfile = device;
  const std::string defaultLocale = bundle.projectString("defaultLocale");
  po.locale = !options.locale.empty()    ? options.locale
              : !defaultLocale.empty()   ? defaultLocale
                                         : std::string("en-US");
  const std::string defaultTheme = bundle.projectString("defaultTheme");
  po.theme = !options.theme.empty() ? options.theme : !defaultTheme.empty() ? defaultTheme : "day";
  po.seed = Value::number(options.seed);
  po.rootDocId = options.startScreen;
  po.backend = &e;
  po.clock = options.clock ? options.clock : systemClockMs;
  po.utcOffsetMinutes = options.utcOffsetMinutes ? options.utcOffsetMinutes : localOffsetMinutes;
  if (options.feeds) {
    e.feeds = Feeds::create();
    po.feeds = e.feeds.get();
  }
  e.player = logic::Player::create();
  e.player->onLog([this](const logic::LogEntry& entry) {
    for (auto& fn : impl_->logListeners) fn(entry);
  });
  e.player->onWrite([this](const std::string& path, const Value& value) {
    for (auto& fn : impl_->writeListeners) fn(path, value);
  });
  e.player->onCanFrame([this](const Value& v) {
    if (impl_->canListeners.empty()) return;
    logic::CanFrame frame;
    if (!logic::CanBus::frameOf(v, &frame)) return;
    for (auto& fn : impl_->canListeners) fn(frame.id, frame.extended, frame.data.data(), frame.length);
  });
  e.player->load(e.package, po);
  e.open = true;
  if (options.feeds && e.feeds == nullptr) {
    // A build without sockets (a kit configured with ARTZ_FEEDS=OFF): say so, once.
    logic::LogEntry entry;
    entry.level = "warn";
    entry.message = "This engine was built without data feeds: the project's feeds stay off.";
    for (auto& fn : impl_->logListeners) fn(entry);
  }
  if (!e.canSimulated) e.applyCanSimulate();
  e.pump();
  return true;
}

bool Engine::loaded() const { return impl_->open; }
double Engine::width() const { return impl_->designWidth; }
double Engine::height() const { return impl_->designHeight; }

void Engine::resize(int width, int height, double resolution) {
  Impl& e = *impl_;
  e.pxWidth = std::max(1, width);
  e.pxHeight = std::max(1, height);
  e.resolution = resolution > 0 && std::isfinite(resolution) ? resolution : 1;
  e.place();
}

void Engine::pointer(Pointer phase, int id, double x, double y, PointerKind kind, int button,
                     int modifiers, double t) {
  Impl& e = *impl_;
  if (!e.open) return;
  const double vx = x / e.resolution;
  const double vy = y / e.resolution;
  const char* pointerType = kind == PointerKind::kTouch ? "touch"
                            : kind == PointerKind::kPen ? "pen"
                                                        : "mouse";
  const auto leave = [&]() {
    e.player->dispatch(ObjectMaker()
                           .set("type", text("pointerLeave"))
                           .set("t", Value::number(t))
                           .set("pointerId", Value::number(id))
                           .finish());
  };
  const auto send = [&](const char* type, bool down) {
    ObjectMaker ev;
    ev.set("type", text(type))
        .set("x", Value::number((vx - e.fit.x) / e.fit.scale))
        .set("y", Value::number((vy - e.fit.y) / e.fit.scale))
        .set("t", Value::number(t))
        .set("pointerId", Value::number(id))
        .set("pointerType", text(pointerType));
    if (down) {
      if (button > 0) ev.set("button", Value::number(button));
      if ((modifiers & kShift) != 0) ev.set("shiftKey", Value::boolean(true));
      if ((modifiers & kCtrl) != 0) ev.set("ctrlKey", Value::boolean(true));
      if ((modifiers & kAlt) != 0) ev.set("altKey", Value::boolean(true));
      if ((modifiers & kMeta) != 0) ev.set("metaKey", Value::boolean(true));
    }
    e.player->dispatch(ev.finish());
  };
  // As the web player does (`apps/player/src/dom-shell.ts`).
  switch (phase) {
    case Pointer::kDown:
      if (button > 2 || !e.inside(vx, vy)) return;
      e.activePointers.insert(id);
      send("pointerDown", true);
      return;
    case Pointer::kMove:
      if (e.activePointers.count(id) == 0 && !e.inside(vx, vy)) {
        // A mouse moving onto the bars beside the screen leaves the prototype.
        if (kind != PointerKind::kTouch && e.activePointers.empty()) leave();
        return;
      }
      send("pointerMove", false);
      return;
    case Pointer::kUp:
    case Pointer::kCancel:
      if (e.activePointers.erase(id) == 0) return;
      send(phase == Pointer::kUp ? "pointerUp" : "pointerCancel", false);
      return;
    case Pointer::kLeave:
      if (kind == PointerKind::kTouch || !e.activePointers.empty()) return;
      leave();
      return;
  }
}

void Engine::wheel(double x, double y, double dx, double dy, double t) {
  Impl& e = *impl_;
  if (!e.open) return;
  const double vx = x / e.resolution;
  const double vy = y / e.resolution;
  if (!e.inside(vx, vy)) return;
  e.player->dispatch(ObjectMaker()
                         .set("type", text("wheel"))
                         .set("x", Value::number((vx - e.fit.x) / e.fit.scale))
                         .set("y", Value::number((vy - e.fit.y) / e.fit.scale))
                         .set("dx", Value::number(dx / e.resolution / e.fit.scale))
                         .set("dy", Value::number(dy / e.resolution / e.fit.scale))
                         .set("t", Value::number(t))
                         .finish());
}

void Engine::key(bool down, const std::string& key, int modifiers, bool repeat, double t) {
  Impl& e = *impl_;
  if (!e.open) return;
  ObjectMaker ev;
  ev.set("type", text(down ? "keyDown" : "keyUp")).set("key", text(key)).set("t", Value::number(t));
  if ((modifiers & kShift) != 0) ev.set("shiftKey", Value::boolean(true));
  if ((modifiers & kCtrl) != 0) ev.set("ctrlKey", Value::boolean(true));
  if ((modifiers & kAlt) != 0) ev.set("altKey", Value::boolean(true));
  if ((modifiers & kMeta) != 0) ev.set("metaKey", Value::boolean(true));
  if (down && repeat) ev.set("repeat", Value::boolean(true));
  e.player->dispatch(ev.finish());
}

void Engine::setValue(const std::string& path, const Value& value) {
  if (impl_->open) impl_->player->setDataOverride(path, value.isNone() ? Value::null() : value);
}

void Engine::onWrite(std::function<void(const std::string&, const Value&)> listener) {
  impl_->writeListeners.push_back(std::move(listener));
}

void Engine::onLog(std::function<void(const logic::LogEntry&)> listener) {
  impl_->logListeners.push_back(std::move(listener));
}

void Engine::canFrame(uint32_t id, bool extended, const uint8_t* data, size_t length) {
  if (!impl_->open || length > 64 || (length > 0 && data == nullptr)) return;
  logic::CanFrame frame;
  frame.id = id;
  frame.extended = extended;
  frame.length = static_cast<uint8_t>(length);
  if (length > 0) std::memcpy(frame.data.data(), data, length);
  impl_->player->canFrame(logic::CanBus::frameValue(frame));
}

void Engine::onCanSend(std::function<void(uint32_t, bool, const uint8_t*, size_t)> listener) {
  impl_->canListeners.push_back(std::move(listener));
}

void Engine::canSimulate(bool on) {
  impl_->canSimulated = on;
  impl_->applyCanSimulate();
}

void Engine::step(double dtMs) {
  Impl& e = *impl_;
  if (!e.open) return;
  const double t0 = steadyMs();
  e.pump();
  // What the feeds heard comes before the step, which applies it (phase 4).
  if (e.feeds != nullptr) e.feeds->pump();
  const logic::FrameStats s = e.player->step(clampDt(dtMs));
  e.pump();
  e.stats.logicMs = steadyMs() - t0;
  e.stats.layoutNodes = s.layoutNodes;
  e.stats.renderUpdates = s.renderUpdates;
}

void Engine::draw(GLuint framebuffer) {
  Impl& e = *impl_;
  const double t0 = steadyMs();
  const host::DrawStats s = e.drawing->draw(e.pxWidth, e.pxHeight, e.resolution, e.redraw, framebuffer);
  e.redraw.clear();
  e.stats.drawMs = steadyMs() - t0;
  e.stats.nodes = s.nodes;
  e.stats.drawCalls = s.drawCalls;
  e.stats.triangles = s.triangles;
  e.stats.viewports3d = s.viewports3d;
  e.stats.textureMB = s.textureMB;
}

void Engine::frame(double dtMs, GLuint framebuffer) {
  step(dtMs);
  draw(framebuffer);
}

bool Engine::loading() const { return !impl_->pending.empty(); }
const Stats& Engine::stats() const { return impl_->stats; }

std::vector<uint8_t> Engine::picture() {
  Impl& e = *impl_;
  const render::Gl& gl = e.gl;
  const int w = e.pxWidth, h = e.pxHeight;
  // Larger than the graphics chip draws: no picture, rather than one of zeros.
  GLint most = 0;
  gl.GetIntegerv(GL_MAX_TEXTURE_SIZE, &most);
  if (w <= 0 || h <= 0 || w > most || h > most) return {};
  GLuint texture = 0, framebuffer = 0;
  gl.GenTextures(1, &texture);
  gl.BindTexture(GL_TEXTURE_2D, texture);
  gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, w, h);
  gl.GenFramebuffers(1, &framebuffer);
  gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  if (gl.CheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) {
    gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
    gl.DeleteFramebuffers(1, &framebuffer);
    gl.DeleteTextures(1, &texture);
    return {};
  }
  draw(framebuffer);
  std::vector<uint8_t> rows(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
  gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl.PixelStorei(GL_PACK_ALIGNMENT, 1);
  gl.ReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, rows.data());
  gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
  gl.DeleteFramebuffers(1, &framebuffer);
  gl.DeleteTextures(1, &texture);
  // OpenGL's first row is the bottom one.
  std::vector<uint8_t> out(rows.size());
  const size_t stride = static_cast<size_t>(w) * 4;
  for (int y = 0; y < h; y++) {
    std::memcpy(out.data() + static_cast<size_t>(y) * stride,
                rows.data() + static_cast<size_t>(h - 1 - y) * stride, stride);
  }
  return out;
}

logic::Player* Engine::player() { return impl_->player.get(); }
host::Drawing& Engine::drawing() { return *impl_->drawing; }

void Engine::lose() { impl_->drawing->lose(); }

bool Engine::restore(std::string& error) { return impl_->drawing->restore(error); }

}  // namespace artz::engine
