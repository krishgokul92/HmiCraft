// Plays behavior tests (conformance fixtures) with the engine's logic, for
// `native/tools/conformance.ts`, which packs them, writes a task per fixture and compares what
// this program writes with `expected.json` by the rules of today's runner.
//
//   artz_conformance <list>     each line: <task.json> TAB <result.json>
//
// A task holds the package file, the fixture's options, its script and the questions of its
// checkpoints. The result holds the answers, the whole trace and the Console. Values the player
// does not have are written as {"$undefined": true}.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <functional>
#include <map>
#include <set>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include "../common/sampler.h"
#include "artz/logic/values.h"
#include "artz/logic/math3d.h"
#include "artz/logic/player.h"
#include "artz/package.h"

using artz::Value;
using artz::logic::field;
using artz::logic::ObjectMaker;
using artz::logic::stringField;
using artz::logic::text;
using artz::logic::toJson;
using artz::logic::utf8;

namespace {

/** `measureNullText` of today's test backend: every character is 0.55 em wide. */
class NullBackend final : public artz::logic::Backend {
 public:
  /** One render node as the backend sees it: the sum of all updates. */
  struct Node {
    std::string type;
    std::vector<std::pair<std::string, Value>> props;
    Value size = Value::null();
    Value transform = Value::null();
    bool visible = true;
    Value label = Value::null();
    std::vector<int> children;
    int parent = -1;
    /** 3D nodes: the last local transform; viewports: options; models: clip poses. */
    Value transform3d = Value::null();
    Value viewport = Value::null();
    Value clips = artz::logic::listOf({});
  };

  /**
   * 3D (`NullBackendOptions` of today's test backend): what model assets contain, assets whose
   * load fails, part boxes for picking; asset metas (stats) and URLs by asset id.
   */
  Value models = Value::null();
  Value partBoxes = Value::null();
  std::set<std::string> failAssets;
  Value assetMeta = Value::null();
  /** Asset loads finish later, like promises: `flush` completes them. */
  std::vector<std::function<void()>> pending;
  std::vector<std::vector<int>> renders;

  void flush() {
    while (!pending.empty()) {
      std::vector<std::function<void()>> now;
      now.swap(pending);
      for (auto& f : now) f();
    }
  }

  void loadAsset(const std::string& id, const std::string& kind,
                 std::function<void(const artz::logic::AssetInfo&)> done) override {
    const Value* meta = assetMeta.isObject() ? field(assetMeta, id) : nullptr;
    const Value* url = meta == nullptr ? nullptr : field(*meta, "url");
    artz::logic::AssetInfo info;
    info.id = id;
    if (failAssets.count(id) > 0 || (url != nullptr && url->isString() && failAssets.count(utf8(*url)) > 0)) {
      loaded_.erase(id);
      info.ok = false;
      info.hasError = true;
      info.error = "Load failed (NullRenderBackend)";
    } else {
      loaded_.insert(id);
      info.ok = true;
      if (kind == "model") {
        const Value* listed = models.isObject() ? field(models, id) : nullptr;
        info.model = listed != nullptr ? *listed : modelInfoFromMeta(meta == nullptr ? Value() : *meta);
      }
    }
    pending.push_back([done, info]() { done(info); });
  }

  /** Materials with the glTF defaults, nodes without parents, clips of 1000 ms. */
  static Value modelInfoFromMeta(const Value& meta) {
    const Value* m = meta.isObject() ? field(meta, "meta") : nullptr;
    const Value* stats = m == nullptr ? nullptr : field(*m, "stats");
    const auto names = [&](const char* key) {
      std::vector<std::string> out;
      const Value* list = stats == nullptr ? nullptr : field(*stats, key);
      if (list == nullptr || !list->isList()) return out;
      for (uint32_t i = 0; i < list->size(); i++) {
        if (list->item(i).isString()) out.push_back(utf8(list->item(i)));
      }
      return out;
    };
    std::vector<Value> materials;
    for (const std::string& n : names("materials")) {
      materials.push_back(ObjectMaker()
                              .set("name", text(n))
                              .set("baseColor", text("#FFFFFFFF"))
                              .set("metallic", Value::number(1))
                              .set("roughness", Value::number(1))
                              .set("emissive", text("#000000FF"))
                              .set("emissiveIntensity", Value::number(1))
                              .set("opacity", Value::number(1))
                              .set("alphaMode", text("opaque"))
                              .finish());
    }
    std::vector<Value> nodes;
    for (const std::string& n : names("nodes")) {
      nodes.push_back(ObjectMaker().set("name", text(n)).set("parent", Value::null()).finish());
    }
    std::vector<Value> clips;
    for (const std::string& n : names("clips")) {
      clips.push_back(ObjectMaker().set("name", text(n)).set("durationMs", Value::number(1000)).finish());
    }
    const Value* tri = stats == nullptr ? nullptr : field(*stats, "triangles");
    return ObjectMaker()
        .set("materials", artz::logic::listOf(materials))
        .set("nodes", artz::logic::listOf(nodes))
        .set("clips", artz::logic::listOf(clips))
        .set("triangles", Value::number(tri != nullptr && tri->isNumber() ? tri->asNumber() : 0))
        .finish();
  }

  static bool is3d(const std::string& type) {
    return type == "scene" || type == "group3d" || type == "model" || type == "camera" ||
           type == "light";
  }

  static artz::logic::Vec3 vec3(const Value* v, double fallback) {
    artz::logic::Vec3 out = {fallback, fallback, fallback};
    if (v == nullptr || !v->isList()) return out;
    for (uint32_t i = 0; i < 3 && i < v->size(); i++) out[i] = v->item(i).asNumber();
    return out;
  }

  /** World matrix of a 3D node (identity at the scene root and above). */
  artz::logic::Mat4 worldMatrix(int id) const {
    const auto it = nodes_.find(id);
    if (it == nodes_.end() || !is3d(it->second.type)) return artz::logic::kIdentity4;
    const Node& n = it->second;
    artz::logic::Mat4 local = artz::logic::kIdentity4;
    if (n.transform3d.isObject()) {
      artz::logic::Transform3D t;
      t.position = vec3(field(n.transform3d, "position"), 0);
      t.rotation = vec3(field(n.transform3d, "rotation"), 0);
      t.scale = vec3(field(n.transform3d, "scale"), 1);
      local = artz::logic::composeTransform(t);
    }
    return n.parent < 0 ? local : artz::logic::multiply4(worldMatrix(n.parent), local);
  }

  bool shown(int id) const {
    for (auto it = nodes_.find(id); it != nodes_.end();) {
      if (!it->second.visible) return false;
      if (it->second.parent < 0 || !is3d(it->second.type)) return true;
      it = nodes_.find(it->second.parent);
    }
    return true;
  }

  const Value* prop(const Node& n, const std::string& name) const {
    for (const auto& p : n.props) {
      if (p.first == name) return &p.second;
    }
    return nullptr;
  }

  struct Part {
    std::string name;
    artz::logic::Bounds3D box;
  };

  /** World boxes of a loaded model's visible parts, or false when its asset has none. */
  bool partsOf(int id, std::vector<Part>* out) const {
    const Node& n = nodes_.at(id);
    const Value* asset = prop(n, "asset");
    const Value* boxes = asset == nullptr || !asset->isString() || !partBoxes.isObject()
                             ? nullptr
                             : field(partBoxes, utf8(*asset));
    if (boxes == nullptr) return false;
    std::vector<std::string> names;
    for (uint32_t i = 0; i < boxes->size(); i++) names.push_back(utf8(boxes->entry(i).key));
    std::sort(names.begin(), names.end());
    const artz::logic::Mat4 world = worldMatrix(id);
    for (const std::string& name : names) {
      const Value* visible = prop(n, "part." + name + ".visible");
      if (visible != nullptr && visible->isBoolean() && !visible->asBoolean()) continue;
      const Value* b = field(*boxes, name);
      out->push_back({name, artz::logic::transformBox(world, vec3(field(*b, "min"), 0), vec3(field(*b, "max"), 0))});
    }
    return true;
  }

  /** A model's synthetic geometry: a unit cube (or its part boxes), if its asset loaded. */
  bool modelBox(int id, artz::logic::Bounds3D* out) const {
    const Node& n = nodes_.at(id);
    const Value* asset = prop(n, "asset");
    if (n.type != "model" || asset == nullptr || !asset->isString() || loaded_.count(utf8(*asset)) == 0) {
      return false;
    }
    std::vector<Part> parts;
    if (partsOf(id, &parts)) {
      std::vector<artz::logic::Bounds3D> boxes;
      for (const Part& p : parts) boxes.push_back(p.box);
      return artz::logic::unionBoxes(boxes, out);
    }
    *out = artz::logic::transformBox(worldMatrix(id), {-0.5, -0.5, -0.5}, {0.5, 0.5, 0.5});
    return true;
  }

  bool raycast3d(int viewport, const artz::logic::Ray3D& ray, std::vector<artz::logic::Hit3D>* hits) override {
    hits->clear();
    const auto vp = nodes_.find(viewport);
    if (vp == nodes_.end() || vp->second.type != "viewport3d") return true;
    std::function<void(int)> visit = [&](int id) {
      const auto it = nodes_.find(id);
      if (it == nodes_.end() || !it->second.visible) return;
      artz::logic::Bounds3D box;
      if (modelBox(id, &box)) {
        std::vector<Part> parts;
        if (!partsOf(id, &parts)) {
          double d = 0;
          if (artz::logic::rayBox(ray, box, &d)) hits->push_back({id, false, std::string(), d});
        } else {
          for (const Part& p : parts) {
            double d = 0;
            if (artz::logic::rayBox(ray, p.box, &d)) hits->push_back({id, true, p.name, d});
          }
        }
      }
      for (const int c : it->second.children) visit(c);
    };
    for (const int c : vp->second.children) visit(c);
    std::stable_sort(hits->begin(), hits->end(), [](const artz::logic::Hit3D& a, const artz::logic::Hit3D& b) {
      if (a.distance != b.distance) return a.distance < b.distance;
      if (a.node != b.node) return a.node < b.node;
      return (a.hasPart ? a.part : std::string()) < (b.hasPart ? b.part : std::string());
    });
    return true;
  }

  bool bounds3d(int id, const std::string* part, artz::logic::Bounds3D* out) override {
    const auto it = nodes_.find(id);
    if (it == nodes_.end() || !is3d(it->second.type)) return false;
    if (part != nullptr && it->second.type == "model" && shown(id)) {
      std::vector<Part> parts;
      artz::logic::Bounds3D whole;
      if (partsOf(id, &parts) && modelBox(id, &whole)) {
        for (const Part& p : parts) {
          if (p.name == *part) {
            *out = p.box;
            return true;
          }
        }
        return false;
      }
    }
    std::vector<artz::logic::Bounds3D> boxes;
    std::function<void(int)> visit = [&](int n) {
      if (!shown(n)) return;
      artz::logic::Bounds3D box;
      if (modelBox(n, &box)) boxes.push_back(box);
      for (const int c : nodes_.at(n).children) {
        if (nodes_.count(c) > 0) visit(c);
      }
    };
    visit(id);
    if (artz::logic::unionBoxes(boxes, out)) return true;
    const artz::logic::Vec3 p = artz::logic::positionOf(worldMatrix(id));
    out->min = p;
    out->max = p;
    return true;
  }

  void createNode(int id, const std::string& type) override {
    Node n;
    n.type = type;
    nodes_[id] = n;
    created_.push_back(id);
  }
  void updateNode(int id, const Value& update) override {
    auto it = nodes_.find(id);
    if (it == nodes_.end()) return;
    Node& n = it->second;
    if (const Value* props = field(update, "props")) {
      for (uint32_t i = 0; i < props->size(); i++) {
        const std::string key = utf8(props->entry(i).key);
        bool found = false;
        for (auto& p : n.props) {
          if (p.first == key) {
            p.second = props->entry(i).value;
            found = true;
          }
        }
        if (!found) n.props.push_back({key, props->entry(i).value});
      }
    }
    if (const Value* v = field(update, "size")) n.size = *v;
    if (const Value* v = field(update, "transform")) n.transform = *v;
    if (const Value* v = field(update, "visible")) n.visible = v->asBoolean();
    if (const Value* v = field(update, "label")) n.label = *v;
    if (const Value* v = field(update, "transform3d")) n.transform3d = *v;
    if (const Value* v = field(update, "viewport")) n.viewport = *v;
    if (const Value* v = field(update, "clips")) n.clips = *v;
  }
  void setChildren(int id, const std::vector<int>& children) override {
    auto it = nodes_.find(id);
    if (it == nodes_.end()) return;
    for (const int old : it->second.children) {
      auto c = nodes_.find(old);
      if (c != nodes_.end() && c->second.parent == id) c->second.parent = -1;
    }
    for (const int child : children) {
      auto c = nodes_.find(child);
      if (c == nodes_.end()) continue;
      if (c->second.parent >= 0 && c->second.parent != id) {
        auto p = nodes_.find(c->second.parent);
        if (p != nodes_.end()) {
          auto& list = p->second.children;
          list.erase(std::remove(list.begin(), list.end(), child), list.end());
        }
      }
      c->second.parent = id;
    }
    it->second.children = children;
  }
  void removeNode(int id) override {
    auto it = nodes_.find(id);
    if (it == nodes_.end()) return;
    if (it->second.parent >= 0) {
      auto p = nodes_.find(it->second.parent);
      if (p != nodes_.end()) {
        auto& list = p->second.children;
        list.erase(std::remove(list.begin(), list.end(), id), list.end());
      }
    }
    nodes_.erase(it);
  }
  void setRoot(int) override {}
  void render(const std::vector<int>& redraw3d) override { renders.push_back(redraw3d); }

  /** The live nodes of a render node type, in creation order. */
  Value live(const std::string& type) const {
    std::vector<Value> out;
    for (const int id : created_) {
      auto it = nodes_.find(id);
      if (it == nodes_.end() || it->second.type != type) continue;
      const Node& n = it->second;
      ObjectMaker props;
      for (const auto& p : n.props) props.set(p.first, p.second);
      std::vector<Value> children;
      for (const int c : n.children) children.push_back(Value::number(c));
      out.push_back(ObjectMaker()
                        .set("id", Value::number(id))
                        .set("type", text(n.type))
                        .set("props", props.finish())
                        .set("size", n.size)
                        .set("transform", n.transform)
                        .set("visible", Value::boolean(n.visible))
                        .set("label", n.label)
                        .set("children", artz::logic::listOf(children))
                        .set("parent", n.parent < 0 ? Value::null() : Value::number(n.parent))
                        .set("transform3d", n.transform3d)
                        .set("viewport", n.viewport)
                        .set("clips", n.clips)
                        .finish());
    }
    return artz::logic::listOf(out);
  }

  artz::logic::TextMetrics measureText(const artz::logic::TextStyle& style, const std::string& s,
                                     double maxWidth, bool wrap) override {
    const double advance = 0.55 * style.fontSize + style.letterSpacing;
    const bool limited = wrap && !std::isnan(maxWidth);
    const double limit = limited ? std::max(0.0, maxWidth) : 0;
    std::vector<int> lines;
    size_t start = 0;
    for (;;) {
      const size_t nl = s.find('\n', start);
      const std::string paragraph =
          s.substr(start, nl == std::string::npos ? std::string::npos : nl - start);
      if (!limited) lines.push_back(chars(paragraph));
      else wrapParagraph(paragraph, limit, advance, lines);
      if (nl == std::string::npos) break;
      start = nl + 1;
    }
    artz::logic::TextMetrics m;
    m.lineCount = static_cast<int>(lines.size());
    for (const int c : lines) {
      m.lineWidths.push_back(c * advance);
      m.width = std::max(m.width, c * advance);
    }
    m.height = lines.size() * style.fontSize * style.lineHeight;
    return m;
  }

 private:
  std::map<int, Node> nodes_;
  std::vector<int> created_;
  std::set<std::string> loaded_;

  static int chars(const std::string& s) {
    int n = 0;
    for (const char c : s) {
      if ((static_cast<unsigned char>(c) & 0xc0) != 0x80) n++;
    }
    return n;
  }

  static void wrapParagraph(const std::string& paragraph, double maxWidth, double advance,
                            std::vector<int>& out) {
    const double eps = 1e-9;
    const auto fits = [&](int n) { return n * advance <= maxWidth + eps; };
    int line = -1;
    size_t start = 0;
    for (;;) {
      const size_t sp = paragraph.find(' ', start);
      const int len =
          chars(paragraph.substr(start, sp == std::string::npos ? std::string::npos : sp - start));
      const int candidate = line < 0 ? len : line + 1 + len;
      if (fits(candidate)) {
        line = candidate;
      } else {
        if (line >= 0) out.push_back(line);
        if (fits(len)) {
          line = len;
        } else {
          const int perLine =
              std::max(1, static_cast<int>(std::floor((maxWidth + eps) / advance)));
          int rest = len;
          while (rest > perLine) {
            out.push_back(perLine);
            rest -= perLine;
          }
          line = rest;
        }
      }
      if (sp == std::string::npos) break;
      start = sp + 1;
    }
    out.push_back(line < 0 ? 0 : line);
  }
};

/** Scripted feeds (P1): a connection opens at once; the script sends messages and states. */
class ScriptedFeeds final : public artz::logic::FeedTransport {
 public:
  struct Conn {
    artz::logic::FeedEvents* events = nullptr;
    std::vector<std::string> sent;
    bool closed = false;
  };
  class Connection final : public artz::logic::FeedConnection {
   public:
    explicit Connection(Conn& c) : c_(c) {}
    void send(const std::string& text) override {
      if (!c_.closed) c_.sent.push_back(text);
    }
    void close() override { c_.closed = true; }

   private:
    Conn& c_;
  };

  std::unique_ptr<artz::logic::FeedConnection> connect(const std::string& url,
                                                     artz::logic::FeedEvents& events) override {
    auto c = std::make_unique<Conn>();
    c->events = &events;
    Conn& ref = *c;
    connections[url] = std::move(c);
    events.state("open", nullptr);
    return std::make_unique<Connection>(ref);
  }

  /** `feedMessage` and `feedState` calls; a problem text, or "". */
  std::string call(const std::string& name, const Value& args, int step) {
    const std::string url = args.isList() && args.size() > 0 ? utf8(args.item(0)) : std::string();
    const auto it = connections.find(url);
    if (it == connections.end() || it->second->closed) {
      return name + " before step " + std::to_string(step) + ": no open feed " + url;
    }
    if (name == "feedMessage") {
      const Value msg = args.size() > 1 ? args.item(1) : Value::null();
      it->second->events->message(msg.isString() ? utf8(msg) : toJson(msg));
    } else {
      const std::string state = args.size() > 1 ? utf8(args.item(1)) : std::string();
      const std::string error = args.size() > 2 ? utf8(args.item(2)) : std::string();
      it->second->events->state(state, args.size() > 2 ? &error : nullptr);
    }
    return std::string();
  }

  std::map<std::string, std::unique_ptr<Conn>> connections;
};

std::string readFile(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  std::ostringstream s;
  s << in.rdbuf();
  return s.str();
}

/** Bytes that start at a multiple of 16, as packages need. */
struct AlignedBytes {
  std::vector<uint8_t> storage;
  uint8_t* data = nullptr;
  size_t size = 0;
  bool load(const std::string& path) {
    const std::string bytes = readFile(path);
    if (bytes.empty()) return false;
    storage.resize(bytes.size() + artz::kPackageAlignment);
    const uintptr_t at = reinterpret_cast<uintptr_t>(storage.data());
    const size_t pad = (artz::kPackageAlignment - at % artz::kPackageAlignment) % artz::kPackageAlignment;
    data = storage.data() + pad;
    size = bytes.size();
    std::memcpy(data, bytes.data(), size);
    return true;
  }
};

Value orUndefined(const Value& v) {
  return v.isNone() ? ObjectMaker().set("$undefined", Value::boolean(true)).finish() : v;
}

double num(const Value* v, double fallback) {
  return v != nullptr && v->isNumber() ? v->asNumber() : fallback;
}

std::string run(const std::string& taskPath) {
  std::string error;
  const Value task = artz::logic::parseJson(readFile(taskPath), &error);
  if (task.isNone()) return "task: " + error;
  AlignedBytes bytes;
  if (!bytes.load(stringField(task, "package"))) return "cannot read the package";
  artz::Package package;
  const artz::PackageError opened = package.open(bytes.data, bytes.size);
  if (opened != artz::PackageError::kNone) return artz::packageErrorText(opened);

  NullBackend backend;
  if (const Value* b = field(task, "backend"); b != nullptr && b->isObject()) {
    if (const Value* m = field(*b, "models")) backend.models = *m;
    if (const Value* p = field(*b, "partBoxes")) backend.partBoxes = *p;
    if (const Value* f = field(*b, "failAssets"); f != nullptr && f->isList()) {
      for (uint32_t i = 0; i < f->size(); i++) backend.failAssets.insert(utf8(f->item(i)));
    }
  }
  if (const Value* a = field(task, "assets")) backend.assetMeta = *a;
  ScriptedFeeds feeds;
  std::unique_ptr<artz::logic::Player> player = artz::logic::Player::create();
  std::vector<Value> trace;
  std::vector<Value> logs;
  std::vector<Value> unsupported;
  std::vector<Value> problems;
  player->onTrace([&](const artz::logic::TraceEntry& e) {
    ObjectMaker m;
    m.set("t", Value::number(e.t)).set("kind", text(e.kind));
    if (e.hasPath) m.set("path", text(e.path));
    if (!e.detail.isNone()) m.set("detail", e.detail);
    trace.push_back(m.finish());
  });
  player->onLog([&](const artz::logic::LogEntry& e) {
    ObjectMaker m;
    m.set("t", Value::number(e.t)).set("level", text(e.level)).set("message", text(e.message));
    if (e.hasDocId) m.set("docId", text(e.docId));
    if (e.hasNodeId) m.set("nodeId", text(e.nodeId));
    logs.push_back(m.finish());
  });

  artz::logic::PlayerOptions options;
  options.play = stringField(task, "mode") == "play";
  if (const Value* d = field(task, "deviceProfile")) options.deviceProfile = *d;
  options.locale = stringField(task, "locale");
  options.theme = stringField(task, "theme");
  if (const Value* s = field(task, "seed")) options.seed = *s;
  options.rootDocId = stringField(task, "rootDocId");
  options.backend = &backend;
  options.feeds = &feeds;
  options.utcOffsetMinutes = [](double) { return 0.0; };
  player->load(package, options);
  // Asset loads settle before the first checkpoint, like the runner's `flushAsync`.
  backend.flush();
  artz::logic::FrameStats frame;
  bool stepped = false;

  const Value empty = artz::ListBuilder(0).finish();
  const Value* stepsField = field(task, "steps");
  const Value* inputsField = field(task, "inputs");
  const Value* callsField = field(task, "calls");
  const Value* changesField = field(task, "changes");
  const Value* checkpointsField = field(task, "checkpoints");
  const Value& steps = stepsField != nullptr ? *stepsField : empty;
  const Value& inputs = inputsField != nullptr ? *inputsField : empty;
  const Value& calls = callsField != nullptr ? *callsField : empty;
  const Value& changes = changesField != nullptr ? *changesField : empty;
  const Value& checkpoints = checkpointsField != nullptr ? *checkpointsField : empty;

  std::vector<Value> answers;
  const auto checkpointsAt = [&](int step) {
    for (uint32_t c = 0; c < checkpoints.size(); c++) {
      const Value& cp = checkpoints.item(c);
      if (num(field(cp, "afterStep"), -1) != step) continue;
      ObjectMaker a;
      a.set("afterStep", Value::number(step));
      if (field(cp, "rootInstancePath") != nullptr) a.set("rootInstancePath", player->rootInstancePath());
      if (const Value* layout = field(cp, "layout")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < layout->size(); i++) {
          const std::string path = utf8(layout->entry(i).key);
          m.set(path, player->getLayoutBox(path));
        }
        a.set("layout", m.finish());
      }
      if (const Value* values = field(cp, "values")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < values->size(); i++) {
          const std::string path = utf8(values->entry(i).key);
          const Value& props = values->entry(i).value;
          ObjectMaker p;
          for (uint32_t j = 0; j < props.size(); j++) {
            const std::string prop = utf8(props.entry(j).key);
            p.set(prop, orUndefined(player->getDisplayedValue(path, prop)));
          }
          m.set(path, p.finish());
        }
        a.set("values", m.finish());
      }
      if (const Value* data = field(cp, "data")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < data->size(); i++) {
          const std::string path = utf8(data->entry(i).key);
          m.set(path, orUndefined(player->getData(path)));
        }
        a.set("data", m.finish());
      }
      if (field(cp, "states") != nullptr) a.set("states", player->states());
      if (const Value* boxes = field(cp, "worldBoxes")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < boxes->size(); i++) {
          const std::string path = utf8(boxes->entry(i).key);
          m.set(path, player->getWorldBox(path));
        }
        a.set("worldBoxes", m.finish());
      }
      if (const Value* picks = field(cp, "pick")) {
        std::vector<Value> list;
        for (uint32_t i = 0; i < picks->size(); i++) {
          const Value* at = field(picks->item(i), "at");
          const double x = at != nullptr && at->size() == 2 ? num(&at->item(0), 0) : 0;
          const double y = at != nullptr && at->size() == 2 ? num(&at->item(1), 0) : 0;
          list.push_back(player->pick(x, y));
        }
        a.set("pick", artz::logic::listOf(list));
      }
      if (const Value* want = field(cp, "backend")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < want->size(); i++) {
          const std::string type = utf8(want->entry(i).key);
          m.set(type, backend.live(type));
        }
        a.set("backend", m.finish());
      }
      if (field(cp, "feeds") != nullptr) {
        const Value f = player->feeds();
        a.set("feeds", f.isNone() ? Value::null() : f);
      }
      if (const Value* want = field(cp, "can")) {
        // P1 (05 § 5.9.1): the bus log as `{t, dir, id, data}`, and the messages' flags.
        const Value can = player->canState(0);
        ObjectMaker canOut;
        if (field(*want, "frames") != nullptr) {
          std::vector<Value> frames;
          const Value* list = can.isNone() ? nullptr : field(can, "frames");
          for (uint32_t i = 0; list != nullptr && i < list->size(); i++) {
            const Value& f = list->item(i);
            frames.push_back(ObjectMaker()
                                 .set("t", *field(f, "t"))
                                 .set("dir", *field(f, "dir"))
                                 .set("id", *field(f, "id"))
                                 .set("data", *field(f, "data"))
                                 .finish());
          }
          canOut.set("frames", artz::logic::listOf(frames));
        }
        for (const char* flag : {"simulated", "silent"}) {
          if (field(*want, flag) == nullptr) continue;
          ObjectMaker s;
          const Value* list = can.isNone() ? nullptr : field(can, "messages");
          for (uint32_t i = 0; list != nullptr && i < list->size(); i++) {
            const Value& m = list->item(i);
            s.set(utf8(*field(m, "source")) + "." + utf8(*field(m, "name")), *field(m, flag));
          }
          canOut.set(flag, s.finish());
        }
        a.set("can", canOut.finish());
      }
      if (const Value* writes = field(cp, "feedWrites")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < writes->size(); i++) {
          const std::string url = utf8(writes->entry(i).key);
          std::vector<Value> sent;
          const auto it = feeds.connections.find(url);
          if (it != feeds.connections.end()) {
            for (const std::string& s : it->second->sent) {
              std::string e;
              sent.push_back(artz::logic::parseJson(s, &e));
            }
          }
          m.set(url, artz::logic::listOf(sent));
        }
        a.set("feedWrites", m.finish());
      }
      if (field(cp, "navigators") != nullptr) a.set("navigators", player->navigators());
      if (field(cp, "overlays") != nullptr) a.set("overlays", player->overlays());
      if (field(cp, "redraw3d") != nullptr) {
        std::vector<Value> paths;
        if (stepped) {
          for (const std::string& p : frame.redraw3d) paths.push_back(text(p));
        }
        a.set("redraw3d", artz::logic::listOf(paths));
      }
      if (field(cp, "clips") != nullptr) a.set("clips", player->clips());
      if (const Value* q = field(cp, "bounds3d")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < q->size(); i++) {
          const std::string path = utf8(q->entry(i).key);
          m.set(path, player->getBounds3d(path));
        }
        a.set("bounds3d", m.finish());
      }
      if (const Value* picks = field(cp, "pick3d")) {
        std::vector<Value> list;
        for (uint32_t i = 0; i < picks->size(); i++) {
          const Value* at = field(picks->item(i), "at");
          const double x = at != nullptr && at->size() == 2 ? num(&at->item(0), 0) : 0;
          const double y = at != nullptr && at->size() == 2 ? num(&at->item(1), 0) : 0;
          list.push_back(player->pick3d(x, y));
        }
        a.set("pick3d", artz::logic::listOf(list));
      }
      if (const Value* q = field(cp, "view3d")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < q->size(); i++) {
          const std::string path = utf8(q->entry(i).key);
          m.set(path, player->getView3d(path));
        }
        a.set("view3d", m.finish());
      }
      if (const Value* q = field(cp, "modelInfo")) {
        ObjectMaker m;
        for (uint32_t i = 0; i < q->size(); i++) {
          const std::string path = utf8(q->entry(i).key);
          m.set(path, player->getModelInfo(path));
        }
        a.set("modelInfo", m.finish());
      }
      answers.push_back(a.finish());
    }
  };

  checkpointsAt(0);
  double t = 0;
  for (uint32_t i = 0; i < steps.size(); i++) {
    const double before = static_cast<double>(i) + 1;
    for (uint32_t c = 0; c < changes.size(); c++) {
      if (num(field(changes.item(c), "beforeStep"), -1) == before) {
        unsupported.push_back(text("document changes"));
      }
    }
    for (uint32_t c = 0; c < calls.size(); c++) {
      const Value& call = calls.item(c);
      if (num(field(call, "beforeStep"), -1) != before) continue;
      const std::string name = stringField(call, "call");
      const Value* args = field(call, "args");
      const Value arg0 = args != nullptr && args->isList() && args->size() > 0 ? args->item(0) : Value();
      const Value arg1 = args != nullptr && args->isList() && args->size() > 1 ? args->item(1) : Value();
      // Null clears an override (05 § 5.9).
      if (name == "setDataOverride") player->setDataOverride(utf8(arg0), arg1.isNull() ? Value() : arg1);
      else if (name == "setTheme") player->setTheme(utf8(arg0));
      else if (name == "setLocale") player->setLocale(utf8(arg0));
      else if (name == "control") player->control(arg0);
      else if (name == "resetRoot") player->resetRoot(utf8(arg0));
      else if (name == "simulate") player->simulate(arg0.isBoolean() && arg0.asBoolean());
      else if (name == "canFrame") player->canFrame(arg0);
      else if (name == "canReplay") {
        const Value arg2 = args != nullptr && args->isList() && args->size() > 2 ? args->item(2) : Value();
        player->canReplay(arg0, arg1.isNumber() ? arg1.asNumber() : 1,
                          arg2.isBoolean() && arg2.asBoolean());
      } else if (name == "canSimulate") {
        const Value arg2 = args != nullptr && args->isList() && args->size() > 2 ? args->item(2) : Value();
        player->canSimulate(utf8(arg0), utf8(arg1), arg2.isBoolean() && arg2.asBoolean());
      }
      else if (name == "feedMessage" || name == "feedState") {
        const std::string problem =
            feeds.call(name, args == nullptr ? Value() : *args, static_cast<int>(before));
        if (!problem.empty()) problems.push_back(text(problem));
      }
      else unsupported.push_back(text("call " + name));
    }
    const double dt = num(&steps.item(i), 0);
    for (uint32_t k = 0; k < inputs.size(); k++) {
      const double it = num(field(inputs.item(k), "t"), 0);
      if ((i == 0 || it > t) && it <= t + dt) player->dispatch(inputs.item(k));
    }
    t += dt;
    frame = player->step(dt);
    stepped = true;
    // The views a step redraws are the ones its render call lists (05 § 5.12).
    const size_t listed = backend.renders.empty() ? 0 : backend.renders.back().size();
    if (listed != frame.redraw3d.size()) {
      problems.push_back(text("step " + std::to_string(i + 1) + ": redraw3d and render differ"));
    }
    checkpointsAt(static_cast<int>(i) + 1);
  }

  for (const std::string& missing : player->missingFeatures()) unsupported.push_back(text(missing));
  ObjectMaker result;
  result.set("checkpoints", artz::logic::listOf(answers));
  result.set("trace", artz::logic::listOf(trace));
  result.set("logs", artz::logic::listOf(logs));
  result.set("unsupported", artz::logic::listOf(unsupported));
  result.set("problems", artz::logic::listOf(problems));
  return toJson(result.finish());
}

}  // namespace

/**
 * `--speed <task.json>`: the logic alone (on the stand-in drawing of the tests) plays a project in
 * Play mode, 60 frames to warm up, then `frames` of 16.67 ms. The task: `{package, deviceProfile,
 * locale, theme, frames}`. Prints the milliseconds of each step as JSON
 * (native/tools/logic-speed.mts). With `--profile` after the task, a sampling profile of the frames
 * goes to the error output (build with `--symbols` for names).
 */
int speed(const std::string& taskPath, bool profile) {
  std::string error;
  const Value task = artz::logic::parseJson(readFile(taskPath), &error);
  if (task.isNone()) return 1;
  AlignedBytes bytes;
  if (!bytes.load(stringField(task, "package"))) return 1;
  artz::Package package;
  if (package.open(bytes.data, bytes.size) != artz::PackageError::kNone) return 1;
  const int frames = static_cast<int>(num(field(task, "frames"), 600));
  NullBackend backend;
  auto player = artz::logic::Player::create();
  artz::logic::PlayerOptions options;
  options.play = true;
  if (const Value* d = field(task, "deviceProfile")) options.deviceProfile = *d;
  options.locale = stringField(task, "locale");
  options.theme = stringField(task, "theme");
  options.backend = &backend;
  options.utcOffsetMinutes = [](double) { return 0.0; };
  options.clock = []() { return 1768470060000.0; };
  player->load(package, options);
  backend.flush();
  std::string out = "[";
  proof::Sampler sampler;
  // Cycles the thread itself ran (Windows): not changed by other programs on the computer.
  std::vector<double> cycles;
  for (int i = 0; i < 60 + frames; i++) {
    if (profile && i == 60) sampler.start();
#ifdef _WIN32
    ULONG64 c0 = 0;
    QueryThreadCycleTime(GetCurrentThread(), &c0);
#endif
    const auto start = std::chrono::steady_clock::now();
    player->step(1000.0 / 60);
    const double ms =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
#ifdef _WIN32
    ULONG64 c1 = 0;
    QueryThreadCycleTime(GetCurrentThread(), &c1);
    if (i >= 60) cycles.push_back(static_cast<double>(c1 - c0));
#endif
    backend.flush();
    if (i < 60) continue;
    if (out.size() > 1) out += ',';
    char buffer[32];
    std::snprintf(buffer, sizeof buffer, "%.5f", ms);
    out += buffer;
  }
  std::printf("%s]\n", out.c_str());
  if (!cycles.empty()) {
    std::sort(cycles.begin(), cycles.end());
    std::fprintf(stderr, "cycles per frame: typical %.0f, slow frames (95 %%) %.0f\n",
                 cycles[cycles.size() / 2], cycles[cycles.size() * 95 / 100]);
  }
  if (profile) {
    sampler.stop();
    sampler.report(45);
  }
  return 0;
}

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "usage: artz_conformance <list> | --speed <task.json>\n");
    return 2;
  }
  if (std::string(argv[1]) == "--speed" && argc >= 3) {
    return speed(argv[2], argc >= 4 && std::string(argv[3]) == "--profile");
  }
  std::ifstream list(argv[1]);
  std::string line;
  int failed = 0;
  while (std::getline(list, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    const size_t tab = line.find('\t');
    if (tab == std::string::npos) continue;
    const std::string out = run(line.substr(0, tab));
    std::ofstream file(line.substr(tab + 1), std::ios::binary);
    if (!out.empty() && out[0] == '{') {
      file << out;
    } else {
      file << "{\"error\":" << toJson(text(out)) << "}";
      failed++;
    }
  }
  return failed == 0 ? 0 : 1;
}
