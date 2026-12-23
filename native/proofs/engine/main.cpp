/**
 * Stage 6a: plays packages with the whole engine, logic and drawing, and writes their pictures.
 *
 *   proof_engine <task.json>...
 *   proof_engine --damage <count> <package>...
 *   proof_engine --speed <package> [<width>x<height>] [<frames>] [--profile]
 *   proof_engine --soak <package> <minutes> [<width>x<height>]
 *
 * `--damage` changes random bytes of each package `count` times (or cuts it short) and plays what
 * still opens for a moment, with random touches: nothing may crash. Build it with `--sanitize` to
 * stop at the first wrong use of memory.
 *
 * `--speed` plays a package in Play mode at a size (default 1920x1080) into a picture off the
 * screen, 60 frames to warm up and then `frames` (default 1200) of 16.67 ms, and waits for the
 * graphics chip after each: it prints the logic's and the drawing's processor time and the whole
 * frame with the chip's work (typical and slow frames, 95 %). `--profile` adds a sampling profile
 * of the frames (build with `--symbols` for names).
 *
 * `--soak` plays a package for `minutes` as fast as it can, with random taps and drags (a frame is
 * 16.67 ms of the project's time), and prints the program's memory every 30 s: what it asked of
 * Windows (private bytes) and what is in use (working set), with the engine's textures. A leak
 * shows as private bytes that keep growing after the first minutes.
 *
 * A task (written by native/tools/engine-golden.mts from a golden fixture):
 *   {package, out, mode, deviceProfile, locale, theme, seed, rootDocId, steps, calls, inputs,
 *    background, resolution, checkerboard, clock, simulate (false: as in a car without values)}
 * `out` gets the picture (int32 width, int32 height, RGBA rows from the top) at the size of the
 * device screen; `out`.json gets the errors and warnings of the project.
 */
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

#include "gl_window.h"
#include "artz/engine/engine.h"
#include "artz/logic/values.h"
// Last: it brings the Windows headers, whose macros the others must not see.
#include "../common/sampler.h"
#include <psapi.h>
#pragma comment(lib, "psapi.lib")

#ifdef ARTZ_FAST_CHIP
// Laptops with two graphics chips start programs with these marks on the faster one.
extern "C" {
__declspec(dllexport) unsigned long NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}
#endif

namespace {

using artz::Value;
using artz::logic::field;
using artz::logic::stringField;

std::vector<uint8_t> readFile(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  return {std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()};
}

double num(const Value* v, double fallback) {
  return v != nullptr && v->isNumber() ? v->asNumber() : fallback;
}

/** The host calls of a fixture (`tools/golden/page/main.ts`). False for one we do not know. */
bool call(artz::logic::Player& player, const std::string& name, const Value& args) {
  const auto arg = [&](uint32_t i) {
    return args.isList() && i < args.size() ? args.item(i) : Value::null();
  };
  if (name == "setDataOverride") {
    // Null clears an override (05 § 5.9).
    player.setDataOverride(artz::logic::str(arg(0)), arg(1).isNull() ? artz::Value() : arg(1));
  } else if (name == "setTheme") {
    player.setTheme(artz::logic::str(arg(0)));
  } else if (name == "setLocale") {
    player.setLocale(artz::logic::str(arg(0)));
  } else if (name == "control") {
    player.control(arg(0));
  } else if (name == "resetRoot") {
    player.resetRoot(artz::logic::str(arg(0)));
  } else {
    return false;
  }
  return true;
}

std::string run(artz::engine::Engine& engine, const std::string& taskPath) {
  std::string error;
  const std::vector<uint8_t> taskBytes = readFile(taskPath);
  const Value task = artz::logic::parseJson(
      std::string_view(reinterpret_cast<const char*>(taskBytes.data()), taskBytes.size()), &error);
  if (task.isNone()) return "task: " + error;
  std::vector<uint8_t> package = readFile(stringField(task, "package"));
  if (package.empty()) return "cannot read the package";

  artz::engine::Options options;
  options.play = stringField(task, "mode") == "play";
  const Value* simulate = field(task, "simulate");
  options.simulate = simulate == nullptr || !simulate->isBoolean() || simulate->asBoolean();
  options.deviceProfile = stringField(task, "deviceProfile");
  options.width = num(field(task, "width"), 0);
  options.height = num(field(task, "height"), 0);
  options.locale = stringField(task, "locale");
  options.theme = stringField(task, "theme");
  options.seed = num(field(task, "seed"), 0);
  options.startScreen = stringField(task, "rootDocId");
  options.background = stringField(task, "background", "#000000");
  options.checkerboard = stringField(task, "missingImage", "checkerboard") == "checkerboard";
  const double clock = num(field(task, "clock"), 0);
  options.clock = [clock]() { return clock; };
  options.utcOffsetMinutes = [](double) { return 0.0; };

  std::vector<std::string> log;
  engine.onLog([&log](const artz::logic::LogEntry& e) { log.push_back(e.level + ": " + e.message); });
  if (!engine.load(std::move(package), options, error)) return error;
  const double resolution = num(field(task, "resolution"), 1);
  const int width = static_cast<int>(engine.width());
  const int height = static_cast<int>(engine.height());
  const int pw = std::max(1, static_cast<int>(std::lround(width * resolution)));
  const int ph = std::max(1, static_cast<int>(std::lround(height * resolution)));
  engine.resize(pw, ph, resolution);

  artz::logic::Player& player = *engine.player();
  const auto settle = [&]() {
    for (int round = 0; round < 100; round++) {
      engine.step(0);
      if (!engine.loading()) return;
    }
  };
  settle();
  const Value* steps = field(task, "steps");
  const Value* calls = field(task, "calls");
  const Value* inputs = field(task, "inputs");
  for (uint32_t i = 0; steps != nullptr && steps->isList() && i < steps->size(); i++) {
    for (uint32_t c = 0; calls != nullptr && calls->isList() && c < calls->size(); c++) {
      const Value& e = calls->item(c);
      if (num(field(e, "beforeStep"), 0) != i + 1) continue;
      const Value* args = field(e, "args");
      if (!call(player, stringField(e, "call"), args == nullptr ? Value() : *args)) {
        return "unknown host call " + stringField(e, "call");
      }
    }
    for (uint32_t k = 0; inputs != nullptr && inputs->isList() && k < inputs->size(); k++) {
      const Value& e = inputs->item(k);
      if (num(field(e, "beforeStep"), 0) != i + 1) continue;
      if (const Value* ev = field(e, "event")) player.dispatch(*ev);
    }
    engine.step(num(&steps->item(i), 0));
  }
  settle();
  engine.step(0);

  // A picture with fewer px than the screen is shown enlarged, as a browser does with `pixelated`.
  const std::vector<uint8_t> rows = engine.picture();
  std::vector<uint8_t> out;
  out.reserve(static_cast<size_t>(width) * static_cast<size_t>(height) * 4);
  const auto from = [](int at, int size, int there) {
    return std::min(there - 1, static_cast<int>((at + 0.5) * there / size));
  };
  for (int y = 0; y < height; y++) {
    const int row = from(y, height, ph);
    for (int x = 0; x < width; x++) {
      const size_t at =
          (static_cast<size_t>(row) * static_cast<size_t>(pw) + static_cast<size_t>(from(x, width, pw))) * 4;
      out.insert(out.end(), rows.begin() + static_cast<std::ptrdiff_t>(at),
                 rows.begin() + static_cast<std::ptrdiff_t>(at + 4));
    }
  }
  const std::string target = stringField(task, "out");
  if (pw != width || ph != height) {
    // The picture as drawn, before it is enlarged.
    if (std::FILE* f = std::fopen((target + ".drawn").c_str(), "wb")) {
      const int32_t size[2] = {pw, ph};
      std::fwrite(size, 4, 2, f);
      std::fwrite(rows.data(), 1, rows.size(), f);
      std::fclose(f);
    }
  }
  if (std::FILE* f = std::fopen(target.c_str(), "wb")) {
    const int32_t size[2] = {width, height};
    std::fwrite(size, 4, 2, f);
    std::fwrite(out.data(), 1, out.size(), f);
    std::fclose(f);
  } else {
    return "cannot write " + target;
  }
  std::vector<Value> lines;
  for (const std::string& l : log) lines.push_back(artz::logic::text(l));
  const std::string report = artz::logic::toJson(
      artz::logic::ObjectMaker()
          .set("log", artz::logic::listOf(lines))
          .set("logicMs", Value::number(engine.stats().logicMs))
          .set("drawMs", Value::number(engine.stats().drawMs))
          .finish());
  if (std::FILE* f = std::fopen((target + ".json").c_str(), "wb")) {
    std::fwrite(report.data(), 1, report.size(), f);
    std::fclose(f);
  }
  return "";
}

/** Small and fast random numbers, the same in every run. */
struct Random {
  uint64_t state;
  uint64_t next() {
    state ^= state << 13;
    state ^= state >> 7;
    state ^= state << 17;
    return state;
  }
  size_t below(size_t n) { return n == 0 ? 0 : static_cast<size_t>(next() % n); }
  double unit() { return static_cast<double>(next() >> 11) / 9007199254740992.0; }
};

int damage(const artz::render::Gl& gl, int count, int first, int argc, char** argv) {
  Random random{0x9E3779B97F4A7C15ull};
  int opened = 0, refused = 0;
  for (int a = first; a < argc; a++) {
    const std::vector<uint8_t> original = readFile(argv[a]);
    if (original.empty()) {
      std::printf("%s: cannot read\n", argv[a]);
      return 1;
    }
    for (int k = 0; k < count; k++) {
      std::vector<uint8_t> bytes = original;
      const size_t kind = random.below(4);
      if (kind == 0) {
        bytes.resize(random.below(bytes.size()));
      } else {
        // A few bytes, or a run of them, anywhere; most often in the first part, where the tables are.
        const size_t changes = 1 + random.below(kind == 1 ? 4 : 64);
        const size_t span = kind == 3 ? std::min<size_t>(bytes.size(), 4096) : bytes.size();
        for (size_t c = 0; c < changes; c++) {
          bytes[random.below(span)] = static_cast<uint8_t>(random.next());
        }
      }
      std::string error;
      const auto started = std::chrono::steady_clock::now();
      std::fprintf(stderr, "%s %d\n", argv[a], k);
      auto engine = artz::engine::Engine::create(gl, error);
      if (!engine) {
        std::printf("%s\n", error.c_str());
        return 1;
      }
      artz::engine::Options options;
      options.simulate = true;
      options.clock = []() { return 0.0; };
      options.utcOffsetMinutes = [](double) { return 0.0; };
      if (!engine->load(std::move(bytes), options, error)) {
        refused++;
        continue;
      }
      opened++;
      engine->resize(320, 200, 1);
      for (int f = 0; f < 20; f++) {
        const double x = random.unit() * 320, y = random.unit() * 200;
        const auto phase = static_cast<artz::engine::Pointer>(random.below(3));
        engine->pointer(phase, 1, x, y, artz::engine::PointerKind::kTouch, 0, 0, f * 16.0);
        engine->frame(16);
      }
      engine->picture();
      const double s =
          std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
      if (s > 2) std::printf("%s: change %d took %.1f s\n", argv[a], k, s);
    }
    std::printf("%s: %d played, %d refused\n", argv[a], opened, refused);
    std::fflush(stdout);
    opened = refused = 0;
  }
  return 0;
}

/** `--soak`: memory over a long run (see the top of this file). */
int soak(const artz::render::Gl& gl, int argc, char** argv) {
  if (argc < 4) return 2;
  std::vector<uint8_t> package = readFile(argv[2]);
  if (package.empty()) {
    std::fprintf(stderr, "cannot read %s\n", argv[2]);
    return 1;
  }
  const double minutes = std::atof(argv[3]);
  int width = 1280, height = 720;
  if (argc >= 5) std::sscanf(argv[4], "%dx%d", &width, &height);
  std::string error;
  auto engine = artz::engine::Engine::create(gl, error);
  if (!engine) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  artz::engine::Options options;
  options.play = true;
  options.simulate = true;
  if (!engine->load(std::move(package), options, error)) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  engine->resize(width, height, 1);
  GLuint texture = 0, framebuffer = 0;
  gl.GenTextures(1, &texture);
  gl.BindTexture(GL_TEXTURE_2D, texture);
  gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, width, height);
  gl.GenFramebuffers(1, &framebuffer);
  gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  Random random{0x2545F4914F6CDD1Dull};
  const auto start = std::chrono::steady_clock::now();
  const auto elapsed = [&]() {
    return std::chrono::duration<double>(std::chrono::steady_clock::now() - start).count();
  };
  double nextReport = 0;
  long long frames = 0;
  double t = 0;
  // A tap: down and up a few frames later; sometimes a drag in between.
  int touchLeft = 0;
  double tx = 0, ty = 0;
  // ARTZ_SOAK_TAPS=0: no taps, to tell what grows with them from what grows anyway.
  const char* tapsEnv = std::getenv("ARTZ_SOAK_TAPS");
  const bool taps = tapsEnv == nullptr || std::string(tapsEnv) != "0";
  std::printf("minutes,frames,private MB,working set MB,textures MB,nodes\n");
  for (;;) {
    const double s = elapsed();
    if (s >= nextReport) {
      PROCESS_MEMORY_COUNTERS_EX m{};
      GetProcessMemoryInfo(GetCurrentProcess(), reinterpret_cast<PROCESS_MEMORY_COUNTERS*>(&m),
                           sizeof m);
      std::printf("%.1f,%lld,%.1f,%.1f,%.1f,%d\n", s / 60, frames,
                  static_cast<double>(m.PrivateUsage) / 1048576.0,
                  static_cast<double>(m.WorkingSetSize) / 1048576.0, engine->stats().textureMB,
                  engine->stats().nodes);
      std::fflush(stdout);
      nextReport += 30;
      if (s >= minutes * 60) break;
    }
    if (taps && touchLeft == 0 && random.below(20) == 0) {
      tx = random.unit() * width;
      ty = random.unit() * height;
      touchLeft = 2 + static_cast<int>(random.below(20));
      engine->pointer(artz::engine::Pointer::kDown, 1, tx, ty, artz::engine::PointerKind::kTouch, 0, 0, t);
    } else if (touchLeft > 1) {
      if (random.below(3) == 0) {
        tx += (random.unit() - 0.5) * 40;
        ty += (random.unit() - 0.5) * 40;
        engine->pointer(artz::engine::Pointer::kMove, 1, tx, ty, artz::engine::PointerKind::kTouch, 0, 0, t);
      }
      touchLeft--;
    } else if (touchLeft == 1) {
      engine->pointer(artz::engine::Pointer::kUp, 1, tx, ty, artz::engine::PointerKind::kTouch, 0, 0, t);
      touchLeft = 0;
    }
    engine->frame(1000.0 / 60, framebuffer);
    t += 1000.0 / 60;
    frames++;
    // The chip keeps up, as with a screen; without it frames would pile up in the driver.
    if (frames % 8 == 0) gl.Finish();
  }
  gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
  gl.DeleteFramebuffers(1, &framebuffer);
  gl.DeleteTextures(1, &texture);
  return 0;
}

/** `--speed`: logic, drawing and whole frames of a package (see the top of this file). */
int speed(const artz::render::Gl& gl, int argc, char** argv) {
  std::vector<uint8_t> package = readFile(argv[2]);
  if (package.empty()) {
    std::fprintf(stderr, "cannot read %s\n", argv[2]);
    return 1;
  }
  int width = 1920, height = 1080, frames = 1200;
  bool profile = false;
  for (int a = 3; a < argc; a++) {
    const std::string arg = argv[a];
    if (arg == "--profile") profile = true;
    else if (arg.find('x') != std::string::npos) std::sscanf(arg.c_str(), "%dx%d", &width, &height);
    else frames = std::max(1, std::atoi(arg.c_str()));
  }
  std::string error;
  auto engine = artz::engine::Engine::create(gl, error);
  if (!engine) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  artz::engine::Options options;
  options.play = true;
  options.simulate = true;
  options.width = width;
  options.height = height;
  options.clock = []() { return 1768470060000.0; };
  options.utcOffsetMinutes = [](double) { return 0.0; };
  if (!engine->load(std::move(package), options, error)) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  engine->resize(width, height, 1);
  for (int round = 0; round < 200 && engine->loading(); round++) engine->step(0);
  // A picture off the screen of the full size, as a window's would be.
  GLuint texture = 0, framebuffer = 0;
  gl.GenTextures(1, &texture);
  gl.BindTexture(GL_TEXTURE_2D, texture);
  gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, width, height);
  gl.GenFramebuffers(1, &framebuffer);
  gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  std::vector<double> logic, draw, whole;
  proof::Sampler sampler;
  for (int i = 0; i < 60 + frames; i++) {
    if (profile && i == 60) sampler.start();
    const auto t0 = std::chrono::steady_clock::now();
    engine->frame(1000.0 / 60, framebuffer);
    gl.Finish();
    const double ms =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
    if (i < 60) continue;
    logic.push_back(engine->stats().logicMs);
    draw.push_back(engine->stats().drawMs);
    whole.push_back(ms);
  }
  if (profile) sampler.stop();
  // ARTZ_SLOW=<ms>: the frames whose drawing took longer, to see a pattern.
  if (const char* slow = std::getenv("ARTZ_SLOW")) {
    const double limit = std::atof(slow);
    for (size_t f = 0; f < draw.size(); f++) {
      if (draw[f] > limit) std::fprintf(stderr, "frame %zu: logic %.2f, drawing %.2f, whole %.2f\n", f, logic[f], draw[f], whole[f]);
    }
  }
  const auto at = [](std::vector<double> v, double q) {
    std::sort(v.begin(), v.end());
    return v[std::min(v.size() - 1, static_cast<size_t>(q * static_cast<double>(v.size())))];
  };
  const artz::engine::Stats& s = engine->stats();
  std::printf("%dx%d, %d frames: logic %.2f ms (95 %% %.2f), drawing %.2f ms (95 %% %.2f), "
              "whole frame with the chip %.2f ms (95 %% %.2f, most %.2f); %d nodes, %d draw calls, "
              "%lld triangles\n",
              width, height, frames, at(logic, 0.5), at(logic, 0.95), at(draw, 0.5), at(draw, 0.95),
              at(whole, 0.5), at(whole, 0.95), at(whole, 1.0), s.nodes, s.drawCalls,
              static_cast<long long>(s.triangles));
  if (profile) sampler.report(45);
  gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
  gl.DeleteFramebuffers(1, &framebuffer);
  gl.DeleteTextures(1, &texture);
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) {
    std::fprintf(stderr, "Usage: proof_engine <task.json>...\n");
    return 2;
  }
  std::string error;
  const auto window = artz::platform::GlWindow::create(L"HmiCraft engine", 64, 64, false, error);
  if (!window) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  if (std::string(argv[1]) == "--soak") return soak(window->gl(), argc, argv);
  if (std::string(argv[1]) == "--speed") {
    if (argc < 3) return 2;
    return speed(window->gl(), argc, argv);
  }
  if (std::string(argv[1]) == "--damage") {
    if (argc < 4) return 2;
    return damage(window->gl(), std::atoi(argv[2]), 3, argc, argv);
  }
  int failed = 0;
  for (int i = 1; i < argc; i++) {
    // A new engine per task, as a program that starts.
    auto engine = artz::engine::Engine::create(window->gl(), error);
    if (!engine) {
      std::fprintf(stderr, "%s\n", error.c_str());
      return 1;
    }
    const std::string problem = run(*engine, argv[i]);
    if (!problem.empty()) {
      std::printf("%s: %s\n", argv[i], problem.c_str());
      failed++;
    }
  }
  return failed == 0 ? 0 : 1;
}
