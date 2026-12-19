#pragma once
/** A window with an OpenGL ES 3.0 context on Windows. */
#include <memory>
#include <string>

#include "artz/render/gl.h"

namespace artz::platform {

/** What a window reports to its program. Positions are px of the window's inside. */
class WindowEvents {
 public:
  virtual ~WindowEvents() = default;
  /** The inside of the window changed size or density (px per px of a 96 dpi screen). */
  virtual void resized(int width, int height, double density) {
    (void)width, (void)height, (void)density;
  }
  /**
   * `phase`: 0 down, 1 move, 2 up, 3 cancel, 4 leave. `kind`: 0 mouse, 1 touch, 2 pen.
   * `button`: 0 main, 1 middle, 2 other. `keys`: 1 Shift, 2 Ctrl, 4 Alt, 8 Windows.
   */
  virtual void pointer(int phase, int id, double x, double y, int kind, int button, int keys) {
    (void)phase, (void)id, (void)x, (void)y, (void)kind, (void)button, (void)keys;
  }
  /** px; positive `dy` scrolls down, as in browsers. */
  virtual void wheel(double x, double y, double dx, double dy) {
    (void)x, (void)y, (void)dx, (void)dy;
  }
  /** A key by its name as browsers give it (`Enter`, `ArrowLeft`, `a`). */
  virtual void key(bool down, const std::string& name, int keys, bool repeat) {
    (void)down, (void)name, (void)keys, (void)repeat;
  }
  /** While the window is moved or sized, the program's loop waits: draw a picture here. */
  virtual void paint() {}
};

class GlWindow {
 public:
  /** Null on failure; the reason is in `error`. A hidden window still has a working context. */
  static std::unique_ptr<GlWindow> create(const wchar_t* title, int width, int height, bool visible,
                                          std::string& error);
  /**
   * A window for a program: its size can change, it follows the density of its screen, and it
   * reports input to `events`, which must outlive it. Hidden until `show`.
   */
  static std::unique_ptr<GlWindow> createForProgram(const wchar_t* title, WindowEvents* events,
                                                    std::string& error);
  ~GlWindow();

  /** An OpenGL ES function of the current context, for programs that load their own table. */
  static void* glFunction(const char* name);
  const render::Gl& gl() const;
  /** Shows what was drawn. `wait`: with the screen's next picture. */
  void present(bool wait);
  /** Handles what the system sends. False once the window was closed. */
  bool poll();
  /** Waits up to `ms` for something from the system (a hidden or minimized window). */
  void wait(int ms);

  /** Shows the window with an inside of `width` × `height` px, in the middle of its screen. */
  void show(int width, int height);
  void setTitle(const wchar_t* title);
  /** The whole screen without a frame, or a normal window again. */
  void setFullscreen(bool on);
  bool fullscreen() const;
  bool minimized() const;
  int width() const;
  int height() const;
  /** px per px of a 96 dpi screen. */
  double density() const;
  /** The part of the screen that windows may use, px. */
  void workArea(int& width, int& height) const;

 private:
  struct Impl;
  explicit GlWindow(std::unique_ptr<Impl> impl);
  static std::unique_ptr<Impl> open(const wchar_t* title, int width, int height,
                                    unsigned long style, WindowEvents* events, std::string& error);
  std::unique_ptr<Impl> impl_;
};

}  // namespace artz::platform
