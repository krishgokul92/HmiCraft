// The C interface of the engine (`artz_engine.h`).
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <memory>
#include <string>
#include <vector>

#include "artz/engine/engine.h"
#include "artz/logic/values.h"
#include "artz_engine.h"

struct artz_engine {
  artz::render::Gl gl;
  std::unique_ptr<artz::engine::Engine> engine;
  artz::engine::Options options;
  std::string error;
  std::string answer;
  /** The window's size in px, from the last `artz_resize`. */
  int width = 0, height = 0;
  std::chrono::steady_clock::time_point start = std::chrono::steady_clock::now();

  double now() const {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start)
        .count();
  }
};

namespace {

std::string createError;

std::string text(const char* s) { return s == nullptr ? std::string() : std::string(s); }

artz::Value fromJson(const char* json, bool* ok) {
  std::string problem;
  const artz::Value v = artz::logic::parseJson(text(json), &problem);
  *ok = !v.isNone();
  return v;
}

artz::engine::PointerKind kindOf(int kind) {
  return kind == ARTZ_TOUCH ? artz::engine::PointerKind::kTouch
         : kind == ARTZ_PEN ? artz::engine::PointerKind::kPen
                          : artz::engine::PointerKind::kMouse;
}

}  // namespace

extern "C" {

artz_engine* artz_create(const artz_options* options) {
  createError.clear();
  if (options == nullptr || options->gl == nullptr) {
    createError = "artz_create needs a function that finds OpenGL ES functions";
    return nullptr;
  }
  auto e = std::make_unique<artz_engine>();
  if (const char* missing = e->gl.load(options->gl)) {
    createError = std::string("the graphics driver lacks ") + missing;
    return nullptr;
  }
  e->engine = artz::engine::Engine::create(e->gl, createError);
  if (e->engine == nullptr) return nullptr;
  e->options.deviceProfile = text(options->device_profile);
  e->options.startScreen = text(options->start_screen);
  e->options.locale = text(options->locale);
  e->options.theme = text(options->theme);
  e->options.seed = options->seed;
  if (options->background != nullptr) e->options.background = options->background;
  e->options.feeds = options->data_feeds != 0;
  if (options->clock_ms > 0) {
    const double fixed = options->clock_ms;
    e->options.clock = [fixed]() { return fixed; };
    e->options.utcOffsetMinutes = [](double) { return 0.0; };
  }
  return e.release();
}

const char* artz_create_error(void) { return createError.c_str(); }

void artz_destroy(artz_engine* engine) { delete engine; }

int artz_load_bytes(artz_engine* engine, const void* bytes, size_t size) {
  if (engine == nullptr) return 0;
  engine->error.clear();
  const auto* b = static_cast<const uint8_t*>(bytes);
  std::vector<uint8_t> copy(b, b + (b == nullptr ? 0 : size));
  return engine->engine->load(std::move(copy), engine->options, engine->error) ? 1 : 0;
}

int artz_load(artz_engine* engine, const char* path) {
  if (engine == nullptr) return 0;
  // The path is UTF-8 (as every text here), also where the system's own paths are not.
  std::ifstream in(std::filesystem::u8path(text(path)), std::ios::binary);
  if (!in) {
    engine->error = "cannot read " + text(path);
    return 0;
  }
  std::vector<uint8_t> bytes((std::istreambuf_iterator<char>(in)), std::istreambuf_iterator<char>());
  engine->error.clear();
  return engine->engine->load(std::move(bytes), engine->options, engine->error) ? 1 : 0;
}

const char* artz_error(const artz_engine* engine) {
  return engine == nullptr ? "no engine" : engine->error.c_str();
}

double artz_width(const artz_engine* engine) { return engine == nullptr ? 0 : engine->engine->width(); }
double artz_height(const artz_engine* engine) {
  return engine == nullptr ? 0 : engine->engine->height();
}

void artz_resize(artz_engine* engine, int width, int height, double density) {
  if (engine == nullptr) return;
  engine->width = width;
  engine->height = height;
  engine->engine->resize(width, height, density);
}

void artz_set_number(artz_engine* engine, const char* path, double value) {
  if (engine == nullptr) return;
  engine->engine->setValue(text(path), std::isfinite(value) ? artz::Value::number(value)
                                                            : artz::Value::null());
}

void artz_set_bool(artz_engine* engine, const char* path, int value) {
  if (engine != nullptr) engine->engine->setValue(text(path), artz::Value::boolean(value != 0));
}

void artz_set_text(artz_engine* engine, const char* path, const char* value) {
  if (engine != nullptr) engine->engine->setValue(text(path), artz::logic::text(text(value)));
}

int artz_set_json(artz_engine* engine, const char* path, const char* json) {
  if (engine == nullptr) return 0;
  bool ok = false;
  const artz::Value v = fromJson(json, &ok);
  if (!ok) return 0;
  engine->engine->setValue(text(path), v);
  return 1;
}

void artz_set_none(artz_engine* engine, const char* path) {
  if (engine != nullptr) engine->engine->setValue(text(path), artz::Value::null());
}

void artz_clear(artz_engine* engine, const char* path) {
  if (engine != nullptr) engine->engine->setValue(text(path), artz::Value());
}

const char* artz_get_json(artz_engine* engine, const char* path) {
  if (engine == nullptr || engine->engine->player() == nullptr) return nullptr;
  const artz::Value v = engine->engine->player()->getData(text(path));
  if (v.isNone()) return nullptr;
  engine->answer = artz::logic::toJson(v);
  return engine->answer.c_str();
}

void artz_on_write(artz_engine* engine, artz_write_function function, void* user) {
  if (engine == nullptr || function == nullptr) return;
  engine->engine->onWrite([function, user](const std::string& path, const artz::Value& value) {
    const std::string json = artz::logic::toJson(value);
    function(user, path.c_str(), json.c_str());
  });
}

void artz_can_frame(artz_engine* engine, unsigned id, int extended, const unsigned char* data,
                  size_t length) {
  if (engine != nullptr) engine->engine->canFrame(id, extended != 0, data, length);
}

void artz_on_can_send(artz_engine* engine, artz_can_function function, void* user) {
  if (engine == nullptr || function == nullptr) return;
  engine->engine->onCanSend(
      [function, user](uint32_t id, bool extended, const uint8_t* data, size_t length) {
        function(user, id, extended ? 1 : 0, data, length);
      });
}

void artz_simulate(artz_engine* engine, int on) {
  if (engine == nullptr) return;
  engine->options.simulate = on != 0;
  engine->engine->simulate(on != 0);
}

void artz_can_simulate(artz_engine* engine, int on) { artz_simulate(engine, on); }

void artz_on_log(artz_engine* engine, artz_log_function function, void* user) {
  if (engine == nullptr || function == nullptr) return;
  engine->engine->onLog([function, user](const artz::logic::LogEntry& entry) {
    const int level = entry.level == "error"  ? ARTZ_ERROR
                      : entry.level == "warn" ? ARTZ_WARNING
                                              : ARTZ_INFO;
    std::string message = entry.message;
    if (entry.hasDocId) {
      message += " [" + entry.docId + (entry.hasNodeId ? " " + entry.nodeId : "") + "]";
    }
    function(user, level, message.c_str());
  });
}

void artz_pointer(artz_engine* engine, int phase, int id, double x, double y, int kind, int button,
                int keys) {
  if (engine == nullptr || phase < ARTZ_DOWN || phase > ARTZ_LEAVE) return;
  engine->engine->pointer(static_cast<artz::engine::Pointer>(phase), id, x, y, kindOf(kind), button,
                          keys, engine->now());
}

void artz_touch(artz_engine* engine, int phase, double x, double y) {
  artz_pointer(engine, phase, 0, x, y, ARTZ_TOUCH, 0, 0);
}

void artz_wheel(artz_engine* engine, double x, double y, double dx, double dy) {
  if (engine != nullptr) engine->engine->wheel(x, y, dx, dy, engine->now());
}

void artz_key(artz_engine* engine, int down, const char* key, int keys, int repeat) {
  if (engine != nullptr) {
    engine->engine->key(down != 0, text(key), keys, repeat != 0, engine->now());
  }
}

void artz_frame(artz_engine* engine, double dt_ms) {
  if (engine != nullptr) engine->engine->frame(dt_ms);
}

void artz_frame_to(artz_engine* engine, double dt_ms, unsigned framebuffer) {
  if (engine != nullptr) engine->engine->frame(dt_ms, framebuffer);
}

void artz_step(artz_engine* engine, double dt_ms) {
  if (engine != nullptr) engine->engine->step(dt_ms);
}

int artz_loading(const artz_engine* engine) {
  return engine != nullptr && engine->engine->loading() ? 1 : 0;
}

size_t artz_picture(artz_engine* engine, unsigned char* rgba, size_t size) {
  if (engine == nullptr || engine->engine->player() == nullptr) return 0;
  const size_t needed =
      static_cast<size_t>(std::max(engine->width, 0)) * static_cast<size_t>(std::max(engine->height, 0)) * 4;
  // A question about the size: nothing is drawn.
  if (rgba == nullptr || size < needed) return needed;
  const std::vector<uint8_t> picture = engine->engine->picture();
  if (picture.size() != needed) return 0;
  std::copy(picture.begin(), picture.end(), rgba);
  return needed;
}

double artz_logic_ms(const artz_engine* engine) {
  return engine == nullptr ? 0 : engine->engine->stats().logicMs;
}

double artz_draw_ms(const artz_engine* engine) {
  return engine == nullptr ? 0 : engine->engine->stats().drawMs;
}

}  // extern "C"
