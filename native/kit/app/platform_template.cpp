// The four places of a new system (platform.h, AGENTS.md). Fill them in for the system, build,
// and run the app with --check. windows/platform_windows.cpp is a finished example to compare
// with.
//
// On most systems the display and the context come through EGL: eglGetDisplay (or
// eglGetPlatformDisplay), eglInitialize, eglChooseConfig with EGL_RENDERABLE_TYPE =
// EGL_OPENGL_ES3_BIT, eglCreateWindowSurface on the system's own window or display surface,
// eglCreateContext with EGL_CONTEXT_CLIENT_VERSION = 3, eglMakeCurrent; eglGetProcAddress finds
// the functions, eglSwapBuffers with eglSwapInterval 1 shows a frame. The window, the display
// surface and the input events are the system's own. AGENTS.md names them for QNX and Android.

#error "Fill in the four places of app/platform_template.cpp for your system (see AGENTS.md), then delete this line."

#include <cstdio>

#include "platform.h"

struct app_platform {
  // The system's display or window, its EGL display, surface and context, and the size in px.
  int width = 0, height = 0;
  double density = 1;
};

// 1. The display and an OpenGL ES 3.0 context ----------------------------------------------

app_platform* platform_open(const app_display_wish* wish, char* problem, size_t problem_size) {
  (void)wish;
  // Open the display (or a window on it) at wish->width x wish->height, or the whole display when
  // they are 0; create an OpenGL ES 3.0 context on it and make it current on this thread.
  std::snprintf(problem, problem_size, "the display is not filled in yet");
  return nullptr;
}

void* platform_gl_function(const char* name) {
  (void)name;
  // For EGL: return reinterpret_cast<void*>(eglGetProcAddress(name)); and where that gives NULL
  // for core functions, look them up in the system's OpenGL ES library.
  return nullptr;
}

void platform_size(app_platform* platform, int* width, int* height, double* density) {
  *width = platform->width;
  *height = platform->height;
  *density = platform->density;
}

void platform_close(app_platform* platform) {
  // Release the context, the surface and the display.
  delete platform;
}

// 2. Touch, keys and size changes -----------------------------------------------------------

int platform_events(app_platform* platform, artz_engine* engine) {
  (void)platform;
  (void)engine;
  // Take the system's events without waiting, and hand them on when engine is not NULL:
  //   touch:  artz_pointer(engine, ARTZ_DOWN / ARTZ_MOVE / ARTZ_UP / ARTZ_CANCEL, finger id, x, y,
  //           ARTZ_TOUCH, 0, 0), x and y in px from the display's top left corner;
  //   keys:   artz_key(engine, 1 or 0, "Enter" / "ArrowLeft" / "a"…, held keys, repeat);
  //   size:   artz_resize(engine, width, height, density) when the display's size changes.
  // Return 0 when the system asks the app to end.
  return 1;
}

// 3. Showing a frame -------------------------------------------------------------------------

void platform_show(app_platform* platform) {
  (void)platform;
  // Swap the buffers, paced by the display (for EGL: eglSwapInterval 1 once, then
  // eglSwapBuffers).
}

// 4. The log ---------------------------------------------------------------------------------

void platform_log(int level, const char* message) {
  // Send the line to the system's log; standard error is the fallback.
  std::fprintf(stderr, "%s%s\n", level == ARTZ_ERROR ? "error: " : level == ARTZ_WARNING ? "warning: " : "",
               message);
}
