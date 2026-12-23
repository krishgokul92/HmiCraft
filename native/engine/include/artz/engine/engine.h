#pragma once
/**
 * The engine on a target (Docs/plans/native-engine.md, stage 6): opens a package (12), runs its
 * logic (`native/logic`) and draws it (`native/host`), fitted into a window of any size. Programs
 * use it through the C interface `artz_engine.h`; tests and proofs may use this class directly.
 *
 * Everything runs on the thread of the graphics context.
 */
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <vector>

#include "artz/host/drawing.h"
#include "artz/logic/player.h"
#include "artz/render/gl.h"
#include "artz/value.h"

namespace artz::engine {

/** What to play. Empty texts take what the project decides. */
struct Options {
  /** Play mode (events, actions, data); else design mode, as the canvas shows a document. */
  bool play = true;
  /** The id of a device profile of the project; "" for its active one, else its first. */
  std::string deviceProfile;
  /** Another size of the screen than the device profile's, design px (0: the profile's). */
  double width = 0, height = 0;
  /** The document at the root; "" for the project's start screen. */
  std::string startScreen;
  std::string locale;
  std::string theme;
  double seed = 0;
  /** Missing pictures: a checkerboard (as the editor shows them) or nothing. */
  bool checkerboard = false;
  /** The color around the device screen, `#RRGGBB` or `#RRGGBBAA`. */
  std::string background = "#000000";
  /** Milliseconds since 1970 for `time.now`; none: the computer's clock. */
  std::function<double()> clock;
  /** Minutes by which local time is ahead of UTC; none: the computer's time zone. */
  std::function<double(double)> utcOffsetMinutes;
  /**
   * Connects the project's data feeds (WebSockets, 08 § 8.5), where the engine has WebSockets on
   * the system (Windows); else none.
   */
  bool feeds = false;
  /**
   * The simulation of the editor's Play (05 § 5.9): signal waves, CSV sequences and the simulated
   * CAN bus. Off, as in a car: a field that only the simulation feeds has no value (null) until
   * the program gives it one.
   */
  bool simulate = false;
};

/** What the last frame did. */
struct Stats {
  /** Logic and drawing of the last frame, ms of the processor. */
  double logicMs = 0;
  double drawMs = 0;
  int nodes = 0;
  int drawCalls = 0;
  int64_t triangles = 0;
  int viewports3d = 0;
  double textureMB = 0;
  int layoutNodes = 0;
  int renderUpdates = 0;
};

enum class Pointer { kDown, kMove, kUp, kCancel, kLeave };
enum class PointerKind { kMouse, kTouch, kPen };

/** Keys held with a pointer or key event. */
enum Modifier : int { kShift = 1, kCtrl = 2, kAlt = 4, kMeta = 8 };

class Engine {
 public:
  /** Null if the shaders do not compile on this context; the reason is in `error`. */
  static std::unique_ptr<Engine> create(const render::Gl& gl, std::string& error);
  ~Engine();
  Engine(const Engine&) = delete;
  Engine& operator=(const Engine&) = delete;

  /**
   * Opens a package and starts it. False if it is damaged or has nothing to show; the reason is
   * in `error`, and what played before is gone.
   */
  bool load(std::vector<uint8_t> bytes, const Options& options, std::string& error);
  bool loaded() const;

  /** Size of the device screen, design px. */
  double width() const;
  double height() const;

  /** The window: px, and px per design px at scale 1 (the density of the screen). */
  void resize(int width, int height, double resolution);

  /**
   * Input in window px (05 § 5.7). `t`: ms of a steady clock, the same for all events. Pointers
   * that go down outside the device screen are ignored.
   */
  void pointer(Pointer phase, int id, double x, double y, PointerKind kind, int button,
               int modifiers, double t);
  /** Wheel or touchpad, px of movement in the window. */
  void wheel(double x, double y, double dx, double dy, double t);
  /** A key by its name as browsers give it (`Enter`, `ArrowLeft`, `a`…). */
  void key(bool down, const std::string& key, int modifiers, bool repeat, double t);

  /**
   * A value from outside, as _Live values_ in the editor sets it (05 § 5.9). Null: it is not known
   * now; none clears it.
   */
  void setValue(const std::string& path, const Value& value);
  /** The project wrote to its data: path and value (08 § 8.5). */
  void onWrite(std::function<void(const std::string& path, const Value& value)> listener);
  /** Errors and warnings of the project (05 § 5.14). */
  void onLog(std::function<void(const logic::LogEntry& entry)> listener);

  /**
   * A frame from the car's CAN bus (P1, 05 § 5.9.1), decoded with the project's signal catalog
   * in the next step. `length`: 0–8 bytes, or a CAN FD length up to 64.
   */
  void canFrame(uint32_t id, bool extended, const uint8_t* data, size_t length);
  /** Frames the project sends: writes of values that belong to a CAN signal. */
  void onCanSend(
      std::function<void(uint32_t id, bool extended, const uint8_t* data, size_t length)> listener);
  /** Turns the simulation (`Options::simulate`) of the project that plays on or off. */
  void simulate(bool on);

  /** Logic of one frame (`dt` clamped to 100 ms), then the drawing into `framebuffer`. */
  void frame(double dtMs, GLuint framebuffer = 0);
  /** Only the logic of one frame. */
  void step(double dtMs);
  /** Only the drawing, of what the last step left. */
  void draw(GLuint framebuffer = 0);
  /** True while an asset is still on its way. */
  bool loading() const;
  const Stats& stats() const;

  /**
   * Draws into a picture of the window's size: RGBA, the top row first. Empty when the graphics
   * chip cannot draw a picture that large. For tests and for pictures of a project.
   */
  std::vector<uint8_t> picture();

  /** The logic, for questions about it (values, layout, states). Null before `load`. */
  logic::Player* player();
  host::Drawing& drawing();

  /** The graphics context is gone, with everything in it. */
  void lose();
  /** A new context: everything is uploaded again. False with the reason. */
  bool restore(std::string& error);

 private:
  struct Impl;
  explicit Engine(std::unique_ptr<Impl> impl);
  std::unique_ptr<Impl> impl_;
};

}  // namespace artz::engine
