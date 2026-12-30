/**
 * The logic of the engine for the editor (Docs/plans/native-engine.md, stage 7):
 * `packages/logic-native` drives players through these functions, and each player calls back into
 * JavaScript for what lives there: the drawing (`RenderBackend`), assets, the clock and data feeds
 * (`Module.artzHost`, set by the package).
 *
 * Values cross as JSON text, with `{"$$u":1}` for a missing value and `{"$$n":"NaN"}` (or
 * `Infinity`, `-Infinity`) for numbers JSON cannot hold. Answers are valid until the next call.
 * Texts go to JavaScript with their length: without one, Emscripten keeps them by address.
 */
#include <emscripten/emscripten.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "artz/hash.h"
#include "artz/logic/player.h"
#include "artz/logic/values.h"
#include "artz/package.h"

using artz::Value;
using artz::logic::field;
using artz::logic::ObjectMaker;
using artz::logic::stringField;
using artz::logic::text;
using artz::logic::utf8;

// ------------------------------------------------------------------ calls into JavaScript

EM_JS_DEPS(artz_logic, "$stringToNewUTF8");

EM_JS(void, jsCreateNode, (int p, int id, const char* type, int size),
      { Module.artzHost.createNode(p, id, UTF8ToString(type, size)); });
EM_JS(void, jsUpdateNode, (int p, int id, const char* json, int size),
      { Module.artzHost.updateNode(p, id, UTF8ToString(json, size)); });
EM_JS(void, jsSetChildren, (int p, int id, const int* ids, int count), {
  Module.artzHost.setChildren(p, id, Array.from(HEAP32.subarray(ids >> 2, (ids >> 2) + count)));
});
EM_JS(void, jsRemoveNode, (int p, int id), { Module.artzHost.removeNode(p, id); });
EM_JS(void, jsSetRoot, (int p, int id), { Module.artzHost.setRoot(p, id); });
/** Writes line count, width and the width of each line to `out`; returns how many. */
EM_JS(int, jsMeasureText,
      (int p, const char* style, int styleSize, const char* content, int contentSize,
       double maxWidth, int wrap, double* out, int room),
      {
        const m = Module.artzHost.measureText(p, UTF8ToString(style, styleSize),
                                            UTF8ToString(content, contentSize),
                                            wrap ? maxWidth : null);
        const values = [ m.lineCount, m.width, m.height ].concat(m.lineWidths);
        const n = Math.min(values.length, room);
        for (let i = 0; i < n; i++) HEAPF64[(out >> 3) + i] = values[i];
        return n;
      });
EM_JS(void, jsRender, (int p, const int* ids, int count), {
  Module.artzHost.render(p, Array.from(HEAP32.subarray(ids >> 2, (ids >> 2) + count)));
});
EM_JS(void, jsLoadAsset,
      (int p, int ticket, const char* id, int idSize, const char* kind, int kindSize), {
        Module.artzHost.loadAsset(p, ticket, UTF8ToString(id, idSize), UTF8ToString(kind, kindSize));
      });
/** JSON of the hits, or null where the drawing cannot cast rays. Freed by the caller. */
EM_JS(char*, jsRaycast, (int p, int viewport, const double* ray), {
  const r = Module.artzHost.raycast3d(p, viewport, Array.from(HEAPF64.subarray(ray >> 3, (ray >> 3) + 6)));
  return r === null ? 0 : stringToNewUTF8(r);
});
EM_JS(char*, jsBounds, (int p, int id, const char* part, int partSize, int hasPart), {
  const r = Module.artzHost.bounds3d(p, id, hasPart ? UTF8ToString(part, partSize) : null);
  return r === null ? 0 : stringToNewUTF8(r);
});
EM_JS(double, jsClock, (int p), { return Module.artzHost.clock(p); });
EM_JS(double, jsUtcOffset, (int p, double epochMs), { return Module.artzHost.utcOffset(p, epochMs); });
EM_JS(void, jsTrace, (int p, const char* json, int size),
      { Module.artzHost.trace(p, UTF8ToString(json, size)); });
EM_JS(void, jsLog, (int p, const char* json, int size),
      { Module.artzHost.log(p, UTF8ToString(json, size)); });
/** `[path, value]` of what the project writes to its data. */
EM_JS(void, jsWrite, (int p, const char* json, int size),
      { Module.artzHost.write(p, UTF8ToString(json, size)); });
/** False where the player has no data feeds. */
EM_JS(int, jsFeedConnect, (int p, int connection, const char* url, int size),
      { return Module.artzHost.feedConnect(p, connection, UTF8ToString(url, size)) ? 1 : 0; });
EM_JS(void, jsFeedSend, (int p, int connection, const char* message, int size),
      { Module.artzHost.feedSend(p, connection, UTF8ToString(message, size)); });
EM_JS(void, jsFeedClose, (int p, int connection), { Module.artzHost.feedClose(p, connection); });

namespace {

// ------------------------------------------------------------------ JSON with missing values

void quote(std::string& out, std::string_view s) {
  out += '"';
  for (const char c : s) {
    const auto u = static_cast<unsigned char>(c);
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (u < 0x20) {
      char buffer[8];
      std::snprintf(buffer, sizeof buffer, "\\u%04x", u);
      out += buffer;
    } else {
      out += c;
    }
  }
  out += '"';
}

void toJs(std::string& out, const Value& v, int depth = 0) {
  switch (v.type()) {
    case artz::ValueType::kNone:
      out += "{\"$$u\":1}";
      return;
    case artz::ValueType::kNull:
      out += "null";
      return;
    case artz::ValueType::kBoolean:
      out += v.asBoolean() ? "true" : "false";
      return;
    case artz::ValueType::kNumber: {
      const double x = v.asNumber();
      if (std::isnan(x)) out += "{\"$$n\":\"NaN\"}";
      else if (std::isinf(x)) out += x > 0 ? "{\"$$n\":\"Infinity\"}" : "{\"$$n\":\"-Infinity\"}";
      else out += artz::logic::numberText(x);
      return;
    }
    case artz::ValueType::kString:
      quote(out, utf8(v));
      return;
    case artz::ValueType::kList:
      out += '[';
      for (uint32_t i = 0; i < v.size() && depth < 256; i++) {
        if (i > 0) out += ',';
        toJs(out, v.item(i), depth + 1);
      }
      out += ']';
      return;
    case artz::ValueType::kObject:
      out += '{';
      for (uint32_t i = 0; i < v.size() && depth < 256; i++) {
        if (i > 0) out += ',';
        quote(out, utf8(v.entry(i).key));
        out += ':';
        toJs(out, v.entry(i).value, depth + 1);
      }
      out += '}';
      return;
  }
}

std::string toJs(const Value& v) {
  std::string out;
  toJs(out, v);
  return out;
}

/** A value from JavaScript's JSON, with the markers turned back into what they stand for. */
Value fromJs(const Value& v, int depth = 0) {
  if (depth > 256) return v;
  if (v.isObject()) {
    if (v.size() == 1) {
      const std::string key = utf8(v.entry(0).key);
      if (key == "$$u") return Value();
      if (key == "$$n") {
        const std::string n = utf8(v.entry(0).value);
        return Value::number(n == "NaN" ? NAN : n == "-Infinity" ? -INFINITY : INFINITY);
      }
    }
    // An object holds no missing values: such a member is left out, as JSON.stringify does.
    artz::ObjectBuilder out;
    for (uint32_t i = 0; i < v.size(); i++) {
      Value member = fromJs(v.entry(i).value, depth + 1);
      if (!member.isNone()) out.set(v.entry(i).key, std::move(member));
    }
    return out.finish();
  }
  if (v.isList()) {
    artz::ListBuilder out(v.size());
    for (uint32_t i = 0; i < v.size(); i++) {
      const Value item = fromJs(v.item(i), depth + 1);
      // A list cannot hold a missing value; null takes its place, as in JSON.
      out.add(item.isNone() ? Value::null() : item);
    }
    return out.finish();
  }
  return v;
}

Value parseJs(const char* json, int size) {
  std::string error;
  const Value v = artz::logic::parseJson(std::string_view(json, static_cast<size_t>(size)), &error);
  return v.isNone() ? Value() : fromJs(v);
}

std::string answer;

// ------------------------------------------------------------------ a player

class JsBackend final : public artz::logic::Backend {
 public:
  explicit JsBackend(int p) : p_(p) {}

  void createNode(int id, const std::string& type) override {
    jsCreateNode(p_, id, type.data(), static_cast<int>(type.size()));
  }
  void updateNode(int id, const Value& update) override {
    const std::string json = toJs(update);
    jsUpdateNode(p_, id, json.data(), static_cast<int>(json.size()));
  }
  void setChildren(int id, const std::vector<int>& children) override {
    jsSetChildren(p_, id, children.data(), static_cast<int>(children.size()));
  }
  void removeNode(int id) override { jsRemoveNode(p_, id); }
  void setRoot(int id) override { jsSetRoot(p_, id); }

  artz::logic::TextMetrics measureText(const artz::logic::TextStyle& s, const std::string& content,
                                     double maxWidth, bool wrap) override {
    std::vector<Value> fallback;
    for (const std::string& f : s.fallbackFamilies) fallback.push_back(text(f));
    const std::string style = toJs(ObjectMaker()
                                       .set("fontFamily", text(s.fontFamily))
                                       .set("fontSize", Value::number(s.fontSize))
                                       .set("fontWeight", Value::number(s.fontWeight))
                                       .set("fontStyle", text(s.fontStyle))
                                       .set("lineHeight", Value::number(s.lineHeight))
                                       .set("letterSpacing", Value::number(s.letterSpacing))
                                       .set("tabularNumbers", Value::boolean(s.tabularNumbers))
                                       .set("fallbackFamilies", artz::logic::listOf(fallback))
                                       .finish());
    double out[1024];
    const int n = jsMeasureText(p_, style.data(), static_cast<int>(style.size()), content.data(),
                                static_cast<int>(content.size()), maxWidth, wrap ? 1 : 0, out,
                                1024);
    artz::logic::TextMetrics m;
    if (n < 3) return m;
    m.lineCount = static_cast<int>(out[0]);
    m.width = out[1];
    m.height = out[2];
    for (int i = 3; i < n; i++) m.lineWidths.push_back(out[i]);
    return m;
  }

  void render(const std::vector<int>& redraw3d) override {
    jsRender(p_, redraw3d.data(), static_cast<int>(redraw3d.size()));
  }

  void loadAsset(const std::string& id, const std::string& kind,
                 std::function<void(const artz::logic::AssetInfo&)> done) override {
    const int ticket = ++tickets_;
    pending_[ticket] = std::move(done);
    jsLoadAsset(p_, ticket, id.data(), static_cast<int>(id.size()), kind.data(),
                static_cast<int>(kind.size()));
  }

  /** The drawing answered an asset load. */
  void assetDone(int ticket, const Value& info) {
    const auto it = pending_.find(ticket);
    if (it == pending_.end()) return;
    std::function<void(const artz::logic::AssetInfo&)> done = std::move(it->second);
    pending_.erase(it);
    artz::logic::AssetInfo a;
    a.id = stringField(info, "id");
    const Value* ok = field(info, "ok");
    a.ok = ok != nullptr && ok->isBoolean() && ok->asBoolean();
    if (const Value* e = field(info, "error"); e != nullptr && e->isString()) {
      a.hasError = true;
      a.error = utf8(*e);
    }
    if (const Value* m = field(info, "model"); m != nullptr && m->isObject()) a.model = *m;
    const Value* w = field(info, "width");
    const Value* h = field(info, "height");
    if (w != nullptr && w->isNumber() && h != nullptr && h->isNumber()) {
      a.hasSize = true;
      a.width = w->asNumber();
      a.height = h->asNumber();
    }
    done(a);
  }

  bool raycast3d(int viewport, const artz::logic::Ray3D& ray,
                 std::vector<artz::logic::Hit3D>* hits) override {
    const double r[6] = {ray.origin[0],    ray.origin[1],    ray.origin[2],
                         ray.direction[0], ray.direction[1], ray.direction[2]};
    char* json = jsRaycast(p_, viewport, r);
    if (json == nullptr) return false;
    const Value list = parseJs(json, static_cast<int>(std::strlen(json)));
    std::free(json);
    for (uint32_t i = 0; list.isList() && i < list.size(); i++) {
      const Value& h = list.item(i);
      artz::logic::Hit3D hit;
      const Value* node = field(h, "node");
      const Value* part = field(h, "part");
      const Value* distance = field(h, "distance");
      hit.node = node != nullptr && node->isNumber() ? static_cast<int>(node->asNumber()) : 0;
      hit.hasPart = part != nullptr && part->isString();
      if (hit.hasPart) hit.part = utf8(*part);
      hit.distance = distance != nullptr && distance->isNumber() ? distance->asNumber() : 0;
      hits->push_back(hit);
    }
    return true;
  }

  bool bounds3d(int id, const std::string* part, artz::logic::Bounds3D* out) override {
    char* json = jsBounds(p_, id, part == nullptr ? "" : part->data(),
                          part == nullptr ? 0 : static_cast<int>(part->size()), part != nullptr);
    if (json == nullptr) return false;
    const Value b = parseJs(json, static_cast<int>(std::strlen(json)));
    std::free(json);
    const Value* min = field(b, "min");
    const Value* max = field(b, "max");
    if (min == nullptr || max == nullptr || !min->isList() || !max->isList() ||
        min->size() != 3 || max->size() != 3) {
      return false;
    }
    for (uint32_t i = 0; i < 3; i++) {
      out->min[i] = min->item(i).isNumber() ? min->item(i).asNumber() : 0;
      out->max[i] = max->item(i).isNumber() ? max->item(i).asNumber() : 0;
    }
    return true;
  }

 private:
  int p_;
  int tickets_ = 0;
  std::map<int, std::function<void(const artz::logic::AssetInfo&)>> pending_;
};

class JsFeeds final : public artz::logic::FeedTransport {
 public:
  explicit JsFeeds(int p) : p_(p) {}

  class Connection final : public artz::logic::FeedConnection {
   public:
    Connection(JsFeeds& owner, int id) : owner_(owner), id_(id) {}
    ~Connection() override { owner_.events_.erase(id_); }
    void send(const std::string& message) override {
      jsFeedSend(owner_.p_, id_, message.data(), static_cast<int>(message.size()));
    }
    void close() override { jsFeedClose(owner_.p_, id_); }

   private:
    JsFeeds& owner_;
    int id_;
  };

  std::unique_ptr<artz::logic::FeedConnection> connect(const std::string& url,
                                                     artz::logic::FeedEvents& events) override {
    const int id = ++connections_;
    events_[id] = &events;
    auto connection = std::make_unique<Connection>(*this, id);
    if (jsFeedConnect(p_, id, url.data(), static_cast<int>(url.size())) == 0) return nullptr;
    return connection;
  }

  void message(int id, const std::string& text) {
    const auto it = events_.find(id);
    if (it != events_.end()) it->second->message(text);
  }

  void state(int id, const std::string& state, const std::string* error) {
    const auto it = events_.find(id);
    if (it != events_.end()) it->second->state(state, error);
  }

 private:
  int p_;
  int connections_ = 0;
  std::map<int, artz::logic::FeedEvents*> events_;
};

struct Slot {
  explicit Slot(int p) : backend(p), feeds(p) {}
  // Members go in reverse order: the player first, while what it uses still exists.
  JsBackend backend;
  JsFeeds feeds;
  /** The package's bytes at a multiple of 16, and the package; the newest last. */
  std::vector<std::unique_ptr<std::vector<uint8_t>>> storage;
  std::unique_ptr<artz::Package> package;
  std::unique_ptr<artz::logic::Player> player;
};

std::map<int, std::unique_ptr<Slot>> slots;
int nextSlot = 0;

Slot* slotOf(int p) {
  const auto it = slots.find(p);
  return it == slots.end() ? nullptr : it->second.get();
}

/** Copies a package to memory of its own, at a multiple of 16. Null if it is damaged. */
std::unique_ptr<artz::Package> openPackage(Slot& s, const uint8_t* bytes, int size,
                                         std::string& error) {
  auto storage = std::make_unique<std::vector<uint8_t>>(static_cast<size_t>(size) +
                                                        artz::kPackageAlignment);
  const uintptr_t at = reinterpret_cast<uintptr_t>(storage->data());
  const size_t pad = (artz::kPackageAlignment - at % artz::kPackageAlignment) % artz::kPackageAlignment;
  std::memcpy(storage->data() + pad, bytes, static_cast<size_t>(size));
  auto package = std::make_unique<artz::Package>();
  const artz::PackageError problem = package->open(storage->data() + pad, static_cast<size_t>(size));
  if (problem != artz::PackageError::kNone) {
    error = artz::packageErrorText(problem);
    return nullptr;
  }
  s.storage.push_back(std::move(storage));
  return package;
}

/** `{pending, silent, error}` of a CSV the host could not give with the package. */
artz::logic::PlayerOptions::TableNote tableNote(const Value& v) {
  artz::logic::PlayerOptions::TableNote note;
  const Value* pending = field(v, "pending");
  const Value* silent = field(v, "silent");
  note.pending = pending != nullptr && pending->isBoolean() && pending->asBoolean();
  note.silent = silent != nullptr && silent->isBoolean() && silent->asBoolean();
  note.error = stringField(v, "error");
  return note;
}

const char* give(const Value& v) {
  answer = toJs(v);
  return answer.c_str();
}

}  // namespace

extern "C" {

/** A new player; its number names it in every call. */
EMSCRIPTEN_KEEPALIVE int artz_logic_create() {
  const int p = ++nextSlot;
  auto slot = std::make_unique<Slot>(p);
  slot->player = artz::logic::Player::create();
  Slot* s = slot.get();
  s->player->onTrace([p](const artz::logic::TraceEntry& e) {
    ObjectMaker entry;
    entry.set("t", Value::number(e.t)).set("kind", text(e.kind));
    if (e.hasPath) entry.set("path", text(e.path));
    if (!e.detail.isNone()) entry.set("detail", e.detail);
    const std::string json = toJs(entry.finish());
    jsTrace(p, json.data(), static_cast<int>(json.size()));
  });
  s->player->onLog([p](const artz::logic::LogEntry& e) {
    ObjectMaker entry;
    entry.set("level", text(e.level)).set("message", text(e.message));
    if (e.hasDocId) entry.set("docId", text(e.docId));
    if (e.hasNodeId) entry.set("nodeId", text(e.nodeId));
    entry.set("t", Value::number(e.t));
    const std::string json = toJs(entry.finish());
    jsLog(p, json.data(), static_cast<int>(json.size()));
  });
  s->player->onWrite([p](const std::string& path, const Value& value) {
    const std::string json = toJs(artz::logic::listOf({text(path), value}));
    jsWrite(p, json.data(), static_cast<int>(json.size()));
  });
  slots[p] = std::move(slot);
  return p;
}

EMSCRIPTEN_KEEPALIVE void artz_logic_destroy(int p) { slots.erase(p); }

/**
 * Loads a package. `options`: `{play, deviceProfile, locale, theme, seed, rootDocId, clock,
 * utcOffset, feeds}`, where the last three say whether JavaScript answers them. Returns null, or
 * what is wrong.
 */
EMSCRIPTEN_KEEPALIVE const char* artz_logic_load(int p, const uint8_t* bytes, int size,
                                               const char* options, int optionsSize) {
  Slot* s = slotOf(p);
  if (s == nullptr) return "no such player";
  std::string error;
  std::unique_ptr<artz::Package> package = openPackage(*s, bytes, size, error);
  if (package == nullptr) {
    answer = error;
    return answer.c_str();
  }
  const Value o = parseJs(options, optionsSize);
  artz::logic::PlayerOptions po;
  const Value* play = field(o, "play");
  po.play = play != nullptr && play->isBoolean() && play->asBoolean();
  if (const Value* d = field(o, "deviceProfile")) po.deviceProfile = *d;
  po.locale = stringField(o, "locale");
  po.theme = stringField(o, "theme");
  if (const Value* seed = field(o, "seed")) po.seed = *seed;
  po.rootDocId = stringField(o, "rootDocId");
  po.backend = &s->backend;
  const auto flag = [&](const char* name) {
    const Value* v = field(o, name);
    return v != nullptr && v->isBoolean() && v->asBoolean();
  };
  if (flag("feeds")) po.feeds = &s->feeds;
  const Value* simulate = field(o, "simulate");
  po.simulate = simulate == nullptr || !simulate->isBoolean() || simulate->asBoolean();
  if (flag("clock")) po.clock = [p]() { return jsClock(p); };
  if (flag("utcOffset")) po.utcOffsetMinutes = [p](double epochMs) { return jsUtcOffset(p, epochMs); };
  // CSV files that are being read, or could not be read: `{id: {pending, silent, error}}`.
  if (const Value* tables = field(o, "tables"); tables != nullptr && tables->isObject()) {
    for (uint32_t i = 0; i < tables->size(); i++) {
      po.tableNotes[utf8(tables->entry(i).key)] = tableNote(tables->entry(i).value);
    }
  }
  s->player->load(*package, po);
  // What played before is gone: only the newest package stays.
  s->package = std::move(package);
  s->storage.erase(s->storage.begin(), s->storage.end() - 1);
  return nullptr;
}

/**
 * A document changed while it runs: `bytes` is a package of every document as it now is (from the
 * same `DocumentPacker`), `change` is `{op, id, format}`; or, for `reloadAsset`, `{op: "asset",
 * id, kind}` with the assets as they now are. Answers `{ok, rebuilt, error}`.
 */
EMSCRIPTEN_KEEPALIVE const char* artz_logic_change(int p, const uint8_t* bytes, int size,
                                                 const char* change, int changeSize) {
  Slot* s = slotOf(p);
  if (s == nullptr) return give(Value());
  std::string error;
  std::unique_ptr<artz::Package> package = openPackage(*s, bytes, size, error);
  if (package == nullptr) {
    return give(ObjectMaker()
                    .set("ok", Value::boolean(false))
                    .set("rebuilt", Value::boolean(false))
                    .set("error", text(error))
                    .finish());
  }
  const Value c = parseJs(change, changeSize);
  const std::string op = stringField(c, "op");
  artz::logic::ApplyResult r;
  if (op == "asset") {
    // `reloadAsset`: the package holds the assets (and CSVs) as they now are; `table` says why a
    // CSV is not in it.
    const std::string id = stringField(c, "id");
    if (stringField(c, "kind") == "data") {
      const Value* table = field(c, "table");
      const artz::logic::PlayerOptions::TableNote note =
          table != nullptr && table->isObject() ? tableNote(*table)
                                                : artz::logic::PlayerOptions::TableNote();
      s->player->noteTable(id, table != nullptr && table->isObject() ? &note : nullptr);
    }
    s->player->reloadAsset(*package, id, stringField(c, "kind"));
    r.ok = true;
  } else {
    r = s->player->applyDocChange(*package, op, stringField(c, "id"), stringField(c, "format"));
  }
  // The newest package is the one the player reads now; the earlier ones go.
  s->package = std::move(package);
  s->storage.erase(s->storage.begin(), s->storage.end() - 1);
  ObjectMaker out;
  out.set("ok", Value::boolean(r.ok)).set("rebuilt", Value::boolean(r.rebuilt));
  if (!r.error.empty()) out.set("error", text(r.error));
  return give(out.finish());
}

/** One step: `{t, layoutNodes, renderUpdates, redraw3d}`. */
EMSCRIPTEN_KEEPALIVE const char* artz_logic_step(int p, double dtMs) {
  Slot* s = slotOf(p);
  if (s == nullptr) return "null";
  const artz::logic::FrameStats f = s->player->step(dtMs);
  std::vector<Value> redraw;
  for (const std::string& r : f.redraw3d) redraw.push_back(text(r));
  return give(ObjectMaker()
                  .set("t", Value::number(f.t))
                  .set("layoutNodes", Value::number(f.layoutNodes))
                  .set("renderUpdates", Value::number(f.renderUpdates))
                  .set("redraw3d", artz::logic::listOf(redraw))
                  .finish());
}

/**
 * Every other call, as a JSON list `[name, arguments…]`; answers JSON. Unknown names answer
 * `{"$$u":1}`.
 */
EMSCRIPTEN_KEEPALIVE const char* artz_logic_call(int p, const char* json, int size) {
  Slot* s = slotOf(p);
  const Value call = parseJs(json, size);
  if (s == nullptr || !call.isList() || call.size() == 0) return give(Value());
  artz::logic::Player& player = *s->player;
  const std::string name = utf8(call.item(0));
  const auto arg = [&](uint32_t i) { return i < call.size() ? call.item(i) : Value(); };
  const auto str = [&](uint32_t i) { return utf8(arg(i)); };
  const auto num = [&](uint32_t i) {
    const Value v = arg(i);
    return v.isNumber() ? v.asNumber() : 0.0;
  };
  if (name == "patchDoc") {
    const artz::logic::ApplyResult r = player.patchDoc(str(1), arg(2));
    ObjectMaker out;
    out.set("ok", Value::boolean(r.ok)).set("rebuilt", Value::boolean(r.rebuilt));
    if (r.fallback) out.set("fallback", Value::boolean(true));
    if (!r.error.empty()) out.set("error", text(r.error));
    return give(out.finish());
  } else if (name == "dispatch") {
    player.dispatch(arg(1));
  } else if (name == "setDataOverride") {
    // Null clears (05 § 5.9).
    player.setDataOverride(str(1), arg(2).isNull() ? Value() : arg(2));
  } else if (name == "writeData") {
    player.writeData(str(1), arg(2));
  } else if (name == "canFrame") {
    player.canFrame(arg(1));
  } else if (name == "canReplay") {
    player.canReplay(arg(1), arg(2).isNumber() ? num(2) : 1, arg(3).isBoolean() && arg(3).asBoolean());
  } else if (name == "simulate") {
    player.simulate(arg(1).isBoolean() && arg(1).asBoolean());
  } else if (name == "canSimulate") {
    return give(Value::boolean(player.canSimulate(str(1), str(2), arg(3).isBoolean() && arg(3).asBoolean())));
  } else if (name == "control") {
    player.control(arg(1));
  } else if (name == "setTheme") {
    player.setTheme(str(1));
  } else if (name == "setLocale") {
    player.setLocale(str(1));
  } else if (name == "resetRoot") {
    player.resetRoot(str(1));
  } else if (name == "getDisplayedValue") {
    return give(player.getDisplayedValue(str(1), str(2)));
  } else if (name == "getLayoutBox") {
    return give(player.getLayoutBox(str(1)));
  } else if (name == "getWorldBox") {
    return give(player.getWorldBox(str(1)));
  } else if (name == "pick") {
    return give(player.pick(num(1), num(2)));
  } else if (name == "pickDrawn") {
    return give(player.pickDrawn(num(1), num(2)));
  } else if (name == "getData") {
    return give(player.getData(str(1)));
  } else if (name == "rootInstancePath") {
    return give(player.rootInstancePath());
  } else if (name == "snapshot") {
    ObjectMaker out;
    out.set("navigators", player.navigators())
        .set("overlays", player.overlays())
        .set("states", player.states());
    const Value play = player.playState();
    const Value* paused = field(play, "paused");
    // While paused, time runs at 0 (today's logic).
    const bool isPaused = paused != nullptr && paused->isBoolean() && paused->asBoolean();
    out.set("t", Value::number(player.time()))
        .set("paused", *paused)
        .set("timeScale", isPaused ? Value::number(0) : *field(play, "timeScale"))
        .set("simulated", *field(play, "simulated"))
        .set("theme", *field(play, "theme"))
        .set("locale", *field(play, "locale"));
    const Value clips = player.clips();
    if (!clips.isNone() && !clips.isNull()) out.set("clips", clips);
    const Value feeds = player.feeds();
    if (!feeds.isNone()) out.set("feeds", feeds);
    // `includeValues`: the displayed props of those nodes.
    const Value include = arg(1);
    if (include.isList()) {
      std::vector<std::string> paths;
      for (uint32_t i = 0; i < include.size(); i++) {
        if (include.item(i).isString()) paths.push_back(utf8(include.item(i)));
      }
      out.set("values", player.nodeValues(paths));
    }
    // `includeCan` (P1): the CAN bus log after that number.
    if (arg(2).isNumber()) {
      const Value can = player.canState(num(2));
      if (!can.isNone()) out.set("can", can);
    }
    return give(out.finish());
  } else if (name == "dispose") {
    player.dispose();
  } else if (name == "pinState") {
    player.pinState(str(1), str(2), arg(3));
  } else if (name == "previewStateTransition") {
    return give(Value::number(player.previewStateTransition(str(1), str(2), str(3))));
  } else if (name == "scrubAnimation") {
    player.scrubAnimation(str(1), str(2), arg(3));
  } else if (name == "setDeviceProfile") {
    player.setDeviceProfile(arg(1));
  } else if (name == "previewClip") {
    player.previewClip(str(1), arg(2).isString() ? str(2) : std::string());
  } else if (name == "setEditorCamera") {
    player.setEditorCamera(arg(1));
  } else if (name == "setEditorAids") {
    player.setEditorAids(arg(1));
  } else if (name == "setEditorLook") {
    player.setEditorLook(arg(1));
  } else if (name == "getGridTracks") {
    return give(player.getGridTracks(str(1)));
  } else if (name == "getGuide") {
    return give(player.getGuide(str(1)));
  } else if (name == "guideNearest") {
    return give(Value::number(player.guideNearest(str(1), num(2), num(3))));
  } else if (name == "stats") {
    return give(player.stats());
  } else if (name == "getView3d") {
    return give(player.getView3d(str(1)));
  } else if (name == "pick3d") {
    return give(player.pick3d(num(1), num(2)));
  } else if (name == "getBounds3d") {
    return give(player.getBounds3d(str(1)));
  } else if (name == "getModelInfo") {
    return give(player.getModelInfo(str(1)));
  } else if (name == "missingFeatures") {
    std::vector<Value> out;
    for (const std::string& f : player.missingFeatures()) out.push_back(text(f));
    return give(artz::logic::listOf(out));
  } else if (name == "assetDone") {
    s->backend.assetDone(static_cast<int>(num(1)), arg(2));
  } else if (name == "feedMessage") {
    s->feeds.message(static_cast<int>(num(1)), str(2));
  } else if (name == "feedState") {
    const Value e = arg(3);
    const std::string error = e.isString() ? utf8(e) : std::string();
    s->feeds.state(static_cast<int>(num(1)), str(2), e.isString() ? &error : nullptr);
  }
  return give(Value());
}

/** The 64-bit hash of bytes, as packages check their sections: low and high 32 bits. */
EMSCRIPTEN_KEEPALIVE const double* artz_logic_hash(const uint8_t* bytes, int size) {
  static double out[2];
  const uint64_t h = artz::hash64(bytes, static_cast<size_t>(size));
  out[0] = static_cast<double>(h & 0xffffffffu);
  out[1] = static_cast<double>(h >> 32);
  return out;
}

}  // extern "C"
