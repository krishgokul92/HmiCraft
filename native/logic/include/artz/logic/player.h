/**
 * The logic of a project: documents, nodes, props, expressions, data, events and actions
 * (05). It follows today's logic (`packages/runtime-core`) part by part, with the same rules,
 * the same order of work per frame and the same error codes. Values of the answers are those of
 * the expression language; paths are instance paths (05 § 5.17), e.g. `root/scr_main@0/n_title`.
 */
#pragma once
#include <functional>
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "artz/package.h"
#include "artz/logic/math3d.h"
#include "artz/value.h"

namespace artz::logic {

/** Where a displayed value comes from (05 § 5.2). */
enum class Layer : uint8_t { kDefault, kAuthored, kRuntime, kState, kAnimation };
const char* layerName(Layer layer);

/** An entry of the trace (05 § 5.14). */
struct TraceEntry {
  double t = 0;
  std::string kind;
  bool hasPath = false;
  std::string path;
  /** An object, or none. */
  Value detail;
};

/** A Console entry (05 § 5.14). */
struct LogEntry {
  std::string level;
  std::string message;
  bool hasDocId = false;
  std::string docId;
  bool hasNodeId = false;
  std::string nodeId;
  double t = 0;
};

struct TextStyle {
  std::string fontFamily;
  double fontWeight = 400;
  std::string fontStyle = "normal";
  double fontSize = 16;
  double lineHeight = 1.2;
  double letterSpacing = 0;
  /** Every digit as wide as the widest one. */
  bool tabularNumbers = false;
  /** The active locale's fallback families (02 § 2.11), before the built-in font. */
  std::vector<std::string> fallbackFamilies;
};

struct TextMetrics {
  double width = 0;
  double height = 0;
  int lineCount = 0;
  std::vector<double> lineWidths;
};

/** What draws the nodes (09 § 9.4). The logic tells it what changed, never how to draw. */
/** What loading an asset gave (05 § 5.12): its model's contents, an image's size. */
struct AssetInfo {
  std::string id;
  bool ok = false;
  bool hasError = false;
  std::string error;
  /** Models: `{materials, nodes, clips, triangles}`, or none. */
  Value model;
  bool hasSize = false;
  double width = 0, height = 0;
};

/** A hit of a ray in a 3D view: the model's render node, the glTF node (part) and the distance. */
struct Hit3D {
  int node = 0;
  bool hasPart = false;
  std::string part;
  double distance = 0;
};

class Backend {
 public:
  virtual ~Backend() = default;
  virtual void createNode(int id, const std::string& type) = 0;
  /** The fields that changed: `props`, `size`, `transform`, `visible`, `label`… */
  virtual void updateNode(int id, const Value& update) = 0;
  virtual void setChildren(int id, const std::vector<int>& children) = 0;
  virtual void removeNode(int id) = 0;
  /** -1: nothing. */
  virtual void setRoot(int id) = 0;
  virtual TextMetrics measureText(const TextStyle& style, const std::string& text, double maxWidth,
                                  bool wrap) = 0;
  /** The end of a frame; `redraw3d` lists the views to draw again. */
  virtual void render(const std::vector<int>& redraw3d) = 0;
  /**
   * Loads an asset (05 § 5.12): `kind` is "image", "font", "model" or "environment". `done` may
   * be called at once or later, between steps.
   */
  virtual void loadAsset(const std::string& id, const std::string& kind,
                         std::function<void(const AssetInfo&)> done) {
    (void)kind;
    AssetInfo info;
    info.id = id;
    info.ok = true;
    done(info);
  }
  /** The models a ray hits in a viewport's scene, nearest first; false if it cannot cast rays. */
  virtual bool raycast3d(int viewport, const Ray3D& ray, std::vector<Hit3D>* hits) {
    (void)viewport;
    (void)ray;
    (void)hits;
    return false;
  }
  /** World bounds of a 3D node or of a model's part; false if unknown. */
  virtual bool bounds3d(int id, const std::string* part, Bounds3D* out) {
    (void)id;
    (void)part;
    (void)out;
    return false;
  }
};

/** What a data feed's connection reports (08 § 8.5). */
class FeedEvents {
 public:
  virtual void message(const std::string& text) = 0;
  /** "connecting", "open" or "closed", with an error text or null. */
  virtual void state(const std::string& state, const std::string* error) = 0;

 protected:
  ~FeedEvents() = default;
};

class FeedConnection {
 public:
  virtual ~FeedConnection() = default;
  virtual void send(const std::string& text) = 0;
  virtual void close() = 0;
};

/** Opens data feeds: WebSockets in a program, a script in tests. */
class FeedTransport {
 public:
  virtual ~FeedTransport() = default;
  /** May report `state` before it returns. Null when it cannot connect at all. */
  virtual std::unique_ptr<FeedConnection> connect(const std::string& url, FeedEvents& events) = 0;
};

struct PlayerOptions {
  /** Play mode, else design mode (05 § 5.16). */
  bool play = false;
  /** `{ id, class, width, height, … }`. */
  Value deviceProfile;
  std::string locale;
  std::string theme;
  /** The session seed of `random()` (06 § 6.5): a number or a string. */
  Value seed = Value::number(0);
  /** The document at the root; "" for the project's start screen. */
  std::string rootDocId;
  Backend* backend = nullptr;
  /** Data feeds (P1); null: none. */
  FeedTransport* feeds = nullptr;
  /**
   * Play mode: the simulation of the car runs from the start (`simulate`): signal waves, CSV
   * sequences and the simulated CAN bus (05 § 5.9).
   */
  bool simulate = true;
  /** Minutes by which local time is ahead of UTC at a time (`formatTime`). */
  std::function<double(double)> utcOffsetMinutes;
  /** Milliseconds since 1970 for `time.now` (06 § 6.4); none: always 0. */
  std::function<double()> clock;
  /**
   * CSV files the host could not give with the package (05 § 5.9), by asset id: `pending` (being
   * read: it comes later with `reloadAsset`), or failed with the reason; `silent` failures are
   * not traced (no reader at all).
   */
  struct TableNote {
    bool pending = false;
    bool silent = false;
    std::string error;
  };
  std::map<std::string, TableNote> tableNotes;
};

/** What a document change did (08 § 8.3). */
struct ApplyResult {
  bool ok = false;
  /** The change could not be applied in place: the root was built again. */
  bool rebuilt = false;
  /** `patchDoc` could not take the change: send it as a package (`applyDocChange`). */
  bool fallback = false;
  std::string error;
};

struct FrameStats {
  double t = 0;
  int layoutNodes = 0;
  int renderUpdates = 0;
  std::vector<std::string> redraw3d;
};

class Player {
 public:
  static std::unique_ptr<Player> create();
  virtual ~Player() = default;

  /** The package must stay open while the player uses it. */
  virtual void load(const Package& package, const PlayerOptions& options) = 0;
  virtual FrameStats step(double dtMs) = 0;
  /** An input event: `{ type, t, … }` (05 § 5.7). Play mode only. */
  virtual void dispatch(const Value& input) = 0;
  /**
   * A value from outside (05 § 5.9), from phase 4 of the next step on. Null: it is not known now;
   * none clears it. Play mode only.
   */
  virtual void setDataOverride(const std::string& path, const Value& value) = 0;
  /**
   * Turns the whole simulation of the car on or off (05 § 5.9), from the next step on. Off, a
   * field that only the simulation feeds has no value (null) until one comes from outside.
   */
  virtual void simulate(bool on) = 0;
  /**
   * A CAN frame from elsewhere (P1, 05 § 5.9.1): `{id, extended?, data}` with hex bytes;
   * decoded in phase 4 of the next step. Play mode only.
   */
  virtual void canFrame(const Value& frame) = 0;
  /** Plays a recording `[{t, id, extended?, data}]` in virtual time; null stops it. */
  virtual void canReplay(const Value& frames, double speed, bool loop) = 0;
  /** Turns the simulated bus on or off for one message; false when there is no such message. */
  virtual bool canSimulate(const std::string& source, const std::string& message, bool on) = 0;
  /** The bus log after log number `since`: `{seq, frames, messages}`; none without a catalog. */
  virtual Value canState(double since) = 0;
  /** Frames the project sends (writes of CAN fields): `{id, extended, data}`. Play mode only. */
  virtual void onCanFrame(std::function<void(const Value& frame)> listener) = 0;
  /** Play controls (08 § 8.3): `{type: "pause" | "resume" | "restart" | "step" | "timeScale"}`. */
  virtual void control(const Value& cmd) = 0;
  virtual void setTheme(const std::string& theme) = 0;
  virtual void setLocale(const std::string& locale) = 0;

  /** `{ value, layer }` or none. */
  virtual Value getDisplayedValue(const std::string& path, const std::string& prop) = 0;
  /** `{ x, y, width, height }` or null. */
  virtual Value getLayoutBox(const std::string& path) = 0;
  /** The four corners of a node's box on the screen, `[[x, y], …]`, or null. */
  virtual Value getWorldBox(const std::string& path) = 0;
  /** Paths of the nodes at a point, top-most first (05 § 5.7.1). */
  virtual Value pick(double x, double y) = 0;
  /**
   * As `pick`, but a node counts only where it draws (the editor's canvas, 07 § 7.3): ellipses,
   * arcs and paths by their shape, a line by its width, a shape without fill only on its line, a
   * group only where it fills, strokes or clips. Text, pictures and the rest by their box.
   */
  virtual Value pickDrawn(double x, double y) = 0;
  /** A value of the data tree, or none. */
  virtual Value getData(const std::string& path) = 0;
  /** Null when nothing is shown. */
  virtual Value rootInstancePath() = 0;
  /** The status of every data feed, or none when there are none (08 § 8.5). */
  virtual Value feeds() = 0;
  /** The view and projection of a 3D view (07 § 7.14): `{view, projection, viewport}` or null. */
  virtual Value getView3d(const std::string& viewportPath) = 0;
  /** The 3D nodes (and `path#part`) under a root point, nearest first. */
  virtual Value pick3d(double x, double y) = 0;
  /** `{min, max}` of a 3D node or `path#part`, or null. */
  virtual Value getBounds3d(const std::string& path) = 0;
  /** What a model node's asset contains, once loaded; else null. */
  virtual Value getModelInfo(const std::string& path) = 0;
  /** The clips of every model that has some, by path: `{clip, timeMs, weight, finished}`; or null. */
  virtual Value clips() = 0;
  /** Every live navigator, root first, then navigator nodes in tree order: `[{host, stack}]`. */
  virtual Value navigators() = 0;
  /** Open overlays, bottom first: `[{id, component, path}]`. */
  virtual Value overlays() = 0;
  /** The root navigator shows only this screen, at once (08 § 8.3). */
  virtual void resetRoot(const std::string& screenId) = 0;
  /** Current state of every state group: instance path → group → state. */
  virtual Value states() = 0;
  /** Play controls as they stand: `{paused, timeScale, simulated}` (08 § 8.3 `snapshot`). */
  virtual Value playState() = 0;
  /** Virtual time, ms. */
  virtual double time() = 0;
  /**
   * A document changed while the project runs (08 § 8.3; the editor's live changes). `package`
   * holds every document as it is now, its texts and expressions numbered as in the package
   * before; it must stay open while the player uses it. `op` is "set" or "remove"; `format` is
   * the document's (`hmicraft.screen`…). The running instances follow without starting over.
   */
  virtual ApplyResult applyDocChange(const Package& package, const std::string& op,
                                     const std::string& docId, const std::string& format) = 0;
  /**
   * A quicker way for the most common edits: JSON Patch `ops` (RFC 6902 `add`, `remove`,
   * `replace`) of a screen or component that only change literal values in node props (no
   * `$bind`, `$t` or `$token` in them), applied to the document as the player has it. What did
   * not change stays the same value, so only the changed nodes are looked at. Anything else
   * answers `fallback`: then the change comes as a package.
   */
  virtual ApplyResult patchDoc(const std::string& docId, const Value& ops) = 0;

  /** Parts of the logic a project needed that are not built yet (stage 5 is under way). */
  // The editor's own functions (design mode, 05 § 5.16, 07 § 7.5, 07 § 7.14) ---------------------

  /** Pins a state group of an instance to `state` (none: unpins). */
  virtual void pinState(const std::string& instancePath, const std::string& group,
                        const Value& state) = 0;
  /** Pins `to` with the transition Play would use; answers its length in ms (0: none). */
  virtual double previewStateTransition(const std::string& instancePath, const std::string& group,
                                        const std::string& to) = 0;
  /** Shows an animation of an instance at `tMs` (none: removes it). */
  virtual void scrubAnimation(const std::string& instancePath, const std::string& name,
                              const Value& tMs) = 0;
  /** A new device profile: `screen.*` and `device.*` read it, the root is laid out again. */
  virtual void setDeviceProfile(const Value& profile) = 0;
  /**
   * An asset changed (`reloadAsset`): `package` holds the assets (and data tables) as they now
   * are, from the same packer; it must stay open while the player uses it. `kind` empty: invalid.
   */
  virtual void reloadAsset(const Package& package, const std::string& id,
                           const std::string& kind) = 0;
  /** A CSV read again or at last (`reloadAsset` of a data asset): what the host found. */
  virtual void noteTable(const std::string& id, const PlayerOptions::TableNote* note) = 0;
  /** Takes the tree down and out of the drawing (before the player is destroyed). */
  virtual void dispose() = 0;
  /** Plays a clip of a placed model in a loop (empty: stops its clips). */
  virtual void previewClip(const std::string& nodePath, const std::string& clip) = 0;
  /** The editor camera of the root scene view: `{position, target, fov, near?, far?,
   * orthoHeight?}`, or null for the scene's own camera. */
  virtual void setEditorCamera(const Value& camera) = 0;
  /** `{grid?, axes?}` of the root scene view. */
  virtual void setEditorAids(const Value& aids) = 0;
  /** `{toneMapping?, exposure?, bloom?}` of the root scene view, or null. */
  virtual void setEditorLook(const Value& look) = 0;
  /** `{columns, rows}` of a laid-out grid, each `[{start, size}]`; null otherwise. */
  virtual Value getGridTracks(const std::string& nodePath) = 0;
  /** The guide a node follows: `{path, lines, closed, length}` in root px; null if none. */
  virtual Value getGuide(const std::string& nodePath) = 0;
  /** The progress (0–1) on the guide of `nodePath` nearest the root point (x, y). */
  virtual double guideNearest(const std::string& nodePath, double x, double y) = 0;
  /** `{nodes, bindings, instances}`. */
  virtual Value stats() = 0;
  /** `{path: {prop: {value, layer}}}` of the nodes at `paths` (snapshot `includeValues`). */
  virtual Value nodeValues(const std::vector<std::string>& paths) = 0;

  virtual std::vector<std::string> missingFeatures() = 0;

  virtual void onTrace(std::function<void(const TraceEntry&)> listener) = 0;
  virtual void onLog(std::function<void(const LogEntry&)> listener) = 0;
  /**
   * What the project writes to its data (actions `setData`), as a data feed with `sendWrites`
   * learns it (08 § 8.5): the path and the written value. Play mode only.
   */
  virtual void onWrite(std::function<void(const std::string& path, const Value& value)> listener) = 0;
  /**
   * What another player of the same project wrote (`onWrite`), e.g. that of the center screen of
   * the same vehicle: written in phase 4 of the next step as if this project had done it, but not
   * told to its own listeners, feeds and bus again. Play mode only.
   */
  virtual void writeData(const std::string& path, const Value& value) = 0;
};

}  // namespace artz::logic
