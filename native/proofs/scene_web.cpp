/** Draws recorded scenes in a browser window, with the same code as scene_windows.cpp. */
#include <emscripten/emscripten.h>
#include <emscripten/html5_webgl.h>

#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

#include "common/player.h"

namespace {

artz::render::Gl gl;
std::unique_ptr<proof::Player> player;
std::vector<uint8_t> pixels;
std::string message;

}  // namespace

extern "C" {

/** Starts WebGL 2 on the canvas `#screen`. Returns null, or what is wrong. */
EMSCRIPTEN_KEEPALIVE const char* proof_start() {
  EmscriptenWebGLContextAttributes a;
  emscripten_webgl_init_context_attributes(&a);
  a.majorVersion = 2;
  a.alpha = false;
  a.depth = false;
  a.stencil = false;
  // Our shaders smooth the edges themselves.
  a.antialias = false;
  a.powerPreference = EM_WEBGL_POWER_PREFERENCE_DEFAULT;
  const EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = emscripten_webgl_create_context("#screen", &a);
  if (context <= 0) return "no WebGL 2";
  emscripten_webgl_make_context_current(context);
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_float");
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_half_float");
  emscripten_webgl_enable_extension(context, "WEBGL_compressed_texture_etc");
  return gl.load(nullptr);
}

EMSCRIPTEN_KEEPALIVE const char* proof_open(const uint8_t* data, int size) {
  player = std::make_unique<proof::Player>(gl);
  message.clear();
  return player->open(std::vector<uint8_t>(data, data + size), message) ? nullptr : message.c_str();
}

EMSCRIPTEN_KEEPALIVE int proof_width() { return player->width(); }
EMSCRIPTEN_KEEPALIVE int proof_height() { return player->height(); }

EMSCRIPTEN_KEEPALIVE const uint8_t* proof_picture() {
  pixels = player->picture();
  return pixels.data();
}

/** `again`: as in `proof::Again`. */
EMSCRIPTEN_KEEPALIVE int proof_frame(int again) {
  return player->frame(static_cast<proof::Again>(again)).drawCalls;
}

/** Milliseconds per frame, with the graphics work finished. */
EMSCRIPTEN_KEEPALIVE double proof_time(int again, int frames) {
  uint8_t one[4];
  const auto finish = [&] { gl.ReadPixels(0, 0, 1, 1, GL_RGBA, GL_UNSIGNED_BYTE, one); };
  finish();
  const double start = emscripten_get_now();
  for (int i = 0; i < frames; i++) player->frame(static_cast<proof::Again>(again));
  finish();
  return (emscripten_get_now() - start) / frames;
}

EMSCRIPTEN_KEEPALIVE int proof_error() { return static_cast<int>(gl.GetError()); }
}
