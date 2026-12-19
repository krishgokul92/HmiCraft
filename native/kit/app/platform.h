/*
 * The four places of a system (AGENTS.md). Everything else in app/ is the same on every system:
 * the settings, the engine, the frame loop, the check and the signals. A port writes one file
 * that fills in these functions: windows/platform_windows.cpp is a finished one, and
 * platform_template.cpp is the empty one to start from.
 *
 *   1. The display and an OpenGL ES 3.0 context.
 *   2. Touch, keys and changes of the display's size, handed to the engine.
 *   3. Showing a frame.
 *   4. The log.
 *
 * Plain C, so a port may also be written in C.
 */
#ifndef HMI_PLATFORM_H
#define HMI_PLATFORM_H

#include <stddef.h>

#include "artz_engine.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct app_platform app_platform;

/** What the app would like; a car's display may ignore the size and always fill the screen. */
typedef struct app_display_wish {
  /** px; 0: the system decides (usually the whole display). */
  int width, height;
  int fullscreen;
  /**
   * 0: the context is only for pictures off the screen (--record-check, as HmiCraft draws the
   * reference frames); a window may stay hidden. --check shows it, to measure the speed.
   */
  int visible;
  /** UTF-8, for systems with window titles. */
  const char* title;
} app_display_wish;

/* 1. The display and an OpenGL ES 3.0 context ---------------------------------------------- */

/**
 * Opens the display (or a window on it) and an OpenGL ES 3.0 context, current on the calling
 * thread. NULL with the reason in `problem` (UTF-8, cut to `problem_size`).
 */
app_platform* platform_open(const app_display_wish* wish, char* problem, size_t problem_size);
/** An OpenGL ES function of that context by its name, or NULL (for artz_options.gl). */
void* platform_gl_function(const char* name);
/** The size to draw in px, and px per design px (1 on a screen of normal density). */
void platform_size(app_platform* platform, int* width, int* height, double* density);
void platform_close(app_platform* platform);

/* 2. Touch, keys and size changes ---------------------------------------------------------- */

/**
 * Hands what happened since the last call to the engine: artz_pointer or artz_touch, artz_wheel,
 * artz_key, and artz_resize when the size changed. `engine` is NULL while the check draws its frames:
 * then only take the system's events, so the window or app keeps answering. Returns 0 when the app
 * should end.
 */
int platform_events(app_platform* platform, artz_engine* engine);

/* 3. Showing a frame ----------------------------------------------------------------------- */

/** Shows the frame just drawn into framebuffer 0, paced by the display (a swap with vsync). */
void platform_show(app_platform* platform);

/* 4. The log ------------------------------------------------------------------------------- */

/** One line: level ARTZ_INFO, ARTZ_WARNING or ARTZ_ERROR (artz_engine.h). */
void platform_log(int level, const char* message);

#ifdef __cplusplus
}
#endif

#endif /* HMI_PLATFORM_H */
