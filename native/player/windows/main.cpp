/**
 * HmiCraft Player for Windows (Docs/plans/native-engine.md, stage 6): plays a package in a window.
 * It uses the engine only through its C interface (`artz_engine.h`), as a customer's program would.
 * It shows a project as the editor's Play does, with the simulation of the car (05 § 5.9).
 *
 *   HmiCraftPlayer [<package.hcpkg>] [--screen <id>] [--device <id>] [--locale <code>]
 *                  [--theme <name>] [--size <width>x<height>] [--fullscreen] [--feeds] [--quiet]
 *                  [--stats] [--writes] [--frames <n>] [--picture <file.rgba>]
 *                  [--check [--check-out <folder>] | --record-check]
 *
 * Without a package: `project.hcpkg` next to the program, else the only package there. Settings
 * may also stand in `player.cfg` next to the program, one per line (`screen = scr_main`,
 * `device`, `locale`, `theme`, `fullscreen = yes`, `feeds = on`); the command line wins.
 * `--feeds` connects the project's data feeds (WebSockets, 08 § 8.5). F11 shows
 * the whole screen. `--quiet` reports problems only as text and the exit code, without a dialog;
 * `--stats` prints the speed once a second, `--writes` what the project writes to its data and
 * the CAN frames it sends (`can 123 0102…`, the id and bytes in hex; P1, 05 § 5.9.1);
 * `--frames` stops after so many pictures, and
 * `--picture` then keeps the last one (int32 width, int32 height, RGBA rows from the top).
 * `--record-check` draws the frames listed in `check/frames.txt` next to the package and keeps
 * them there as the reference (Deploy of a kit does this); `--check` draws them again and compares
 * (player/common/check.h), with the report in `check-result` or `--check-out`. Both end with 0 on
 * success, 1 if a frame differs, 2 if they could not run.
 */
#include <windows.h>

#include <shellapi.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <string>
#include <vector>

#include "check.h"
#include "gl_window.h"
#include "artz_engine.h"
#include "settings.h"

// Laptops with two graphics chips start programs with these marks on the faster one.
extern "C" {
__declspec(dllexport) unsigned long NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}

namespace {

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

std::string utf8(const std::wstring& s) {
  if (s.empty()) return {};
  const int n = WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0,
                                    nullptr, nullptr);
  std::string out(static_cast<size_t>(n), '\0');
  WideCharToMultiByte(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n, nullptr,
                      nullptr);
  return out;
}

std::wstring wide(const std::string& s) {
  if (s.empty()) return {};
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
  return out;
}

using artz::player::Settings;

fs::path programFolder() {
  wchar_t self[MAX_PATH];
  GetModuleFileNameW(nullptr, self, MAX_PATH);
  return fs::path(self).parent_path();
}

/** The command line as UTF-8, without the program's name. */
std::vector<std::string> commandLine() {
  std::vector<std::string> out;
  int count = 0;
  LPWSTR* args = CommandLineToArgvW(GetCommandLineW(), &count);
  if (args == nullptr) return out;
  for (int i = 1; i < count; i++) out.push_back(utf8(args[i]));
  LocalFree(args);
  return out;
}

/** Speed of the last second. */
struct Meter {
  int frames = 0;
  double logic = 0, logicMost = 0, draw = 0, drawMost = 0, gap = 0, gapMost = 0;
  Clock::time_point since = Clock::now();
};

class Program : public artz::platform::WindowEvents {
 public:
  Settings settings;
  std::unique_ptr<artz::platform::GlWindow> window;
  artz_engine* engine = nullptr;
  Clock::time_point start = Clock::now();
  Clock::time_point last = Clock::now();
  bool first = true;
  long long frame = 0;
  Meter meter;

  void resized(int width, int height, double density) override {
    if (engine != nullptr) artz_resize(engine, width, height, density);
  }
  void pointer(int phase, int id, double x, double y, int kind, int button, int keys) override {
    if (engine != nullptr) artz_pointer(engine, phase, id, x, y, kind, button, keys);
  }
  void wheel(double x, double y, double dx, double dy) override {
    if (engine != nullptr) artz_wheel(engine, x, y, dx, dy);
  }
  void key(bool down, const std::string& name, int keys, bool repeat) override {
    if (name == "F11") {
      if (down && !repeat) window->setFullscreen(!window->fullscreen());
      return;
    }
    if (engine != nullptr) artz_key(engine, down ? 1 : 0, name.c_str(), keys, repeat ? 1 : 0);
  }
  void paint() override { step(); }

  /** One picture: the logic for the time since the last one, the drawing, then showing it. */
  void step() {
    if (engine == nullptr) return;
    const Clock::time_point now = Clock::now();
    const double dt = std::chrono::duration<double, std::milli>(now - last).count();
    last = now;
    artz_frame(engine, dt);
    if (frame + 1 == settings.frames && !settings.picture.empty()) keepPicture();
    window->present(true);
    frame++;
    if (first) {
      first = false;
      if (settings.stats) {
        const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
        std::printf("first picture after %.0f ms\n", ms);
      }
    }
    if (!settings.stats) return;
    Meter& m = meter;
    m.frames++;
    m.logic += artz_logic_ms(engine);
    m.logicMost = std::max(m.logicMost, artz_logic_ms(engine));
    m.draw += artz_draw_ms(engine);
    m.drawMost = std::max(m.drawMost, artz_draw_ms(engine));
    if (m.frames > 1) {
      m.gap += dt;
      m.gapMost = std::max(m.gapMost, dt);
    }
    const double second = std::chrono::duration<double>(now - m.since).count();
    if (second >= 1) {
      std::printf(
          "%d pictures/s, logic %.2f ms (most %.2f), drawing %.2f ms (most %.2f), longest gap "
          "%.1f ms\n",
          static_cast<int>(std::lround(m.frames / second)), m.logic / m.frames, m.logicMost,
          m.draw / m.frames, m.drawMost, m.gapMost);
      std::fflush(stdout);
      m = Meter{};
      m.since = now;
    }
  }

  /** The picture just drawn, before it is shown. */
  void keepPicture() {
    const artz::render::Gl& gl = window->gl();
    const int w = window->width(), h = window->height();
    std::vector<uint8_t> rows(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
    gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
    gl.PixelStorei(GL_PACK_ALIGNMENT, 1);
    gl.ReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, rows.data());
    if (std::FILE* f = std::fopen(settings.picture.c_str(), "wb")) {
      const int32_t size[2] = {w, h};
      std::fwrite(size, 4, 2, f);
      for (int y = h - 1; y >= 0; y--) {
        std::fwrite(rows.data() + static_cast<size_t>(y) * static_cast<size_t>(w) * 4, 1,
                    static_cast<size_t>(w) * 4, f);
      }
      std::fclose(f);
    }
  }
};

/** 1, or 2 for a check that could not run (1 would mean a frame differs); no dialog for checks. */
int fail(const Settings& s, const std::string& message) {
  std::fprintf(stderr, "%s\n", message.c_str());
  const bool checking = s.check || s.recordCheck;
  if (!s.quiet && !checking) {
    MessageBoxW(nullptr, wide(message).c_str(), L"HmiCraft Player", MB_OK | MB_ICONERROR);
  }
  return checking ? 2 : 1;
}

void onLog(void*, int level, const char* message) {
  if (level == ARTZ_INFO) return;
  std::fprintf(stderr, "%s: %s\n", level == ARTZ_ERROR ? "error" : "warning", message);
}

void onWrite(void*, const char* path, const char* json) { artz::player::printWrite(path, json); }

void onCanSend(void*, unsigned id, int extended, const unsigned char* data, size_t length) {
  artz::player::printCanFrame(id, extended != 0, data, length);
}

}  // namespace

int WINAPI wWinMain(HINSTANCE, HINSTANCE, PWSTR, int) {
  // Text goes where the starting program wants it, else to the console it was started from.
  const HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
  if ((out == nullptr || out == INVALID_HANDLE_VALUE) && AttachConsole(ATTACH_PARENT_PROCESS) != FALSE) {
    std::FILE* ignored = nullptr;
    freopen_s(&ignored, "CONOUT$", "w", stdout);
    freopen_s(&ignored, "CONOUT$", "w", stderr);
  }
  Program p;
  std::string problem;
  // `player.cfg` next to the program, as Deploy › Windows writes it; the command line wins.
  artz::player::readConfig(programFolder() / L"player.cfg", p.settings);
  if (!artz::player::parseArgs(commandLine(), p.settings, problem)) return fail(p.settings, problem);
  Settings& s = p.settings;
  if (s.package.empty()) s.package = utf8(artz::player::packageIn(programFolder()).wstring());
  if (s.package.empty()) {
    return fail(s, "Which package should be played? Put project.hcpkg next to the program, or "
                   "name the package on the command line.");
  }

  std::string error;
  if (s.check || s.recordCheck) {
    // Pictures off the screen: a hidden window is enough for a graphics context.
    auto hidden = artz::platform::GlWindow::create(L"HmiCraft check", 64, 64, false, error);
    if (!hidden) {
      std::fprintf(stderr, "This computer cannot draw the frames: %s\n", error.c_str());
      return 2;
    }
    const fs::path results =
        s.checkOut.empty() ? fs::path(L"check-result") : fs::u8path(s.checkOut);
    const artz::player::CheckResult r =
        s.recordCheck ? artz::player::recordCheck(artz::platform::GlWindow::glFunction, s.package)
                      : artz::player::runCheck(artz::platform::GlWindow::glFunction, s.package, results);
    for (const std::string& line : r.lines) {
      std::fprintf(r.status == 2 ? stderr : stdout, "%s\n", line.c_str());
    }
    if (s.check && !artz::player::writeReport(results, r.lines)) {
      std::fprintf(stderr, "The report cannot be written to %s.\n", results.u8string().c_str());
      return 2;
    }
    return r.status;
  }
  const std::wstring name = fs::path(wide(s.package)).stem().wstring();
  p.window = artz::platform::GlWindow::createForProgram((name + L" - HmiCraft Player").c_str(), &p,
                                                      error);
  if (!p.window) return fail(s, "This computer cannot show the project: " + error);

  artz_options options{};
  options.gl = artz::platform::GlWindow::glFunction;
  options.device_profile = s.device.c_str();
  options.start_screen = s.screen.c_str();
  options.locale = s.locale.c_str();
  options.theme = s.theme.c_str();
  options.background = "#000000";
  options.data_feeds = s.feeds ? 1 : 0;
  artz_engine* engine = artz_create(&options);
  if (engine == nullptr) {
    return fail(s, std::string("This computer cannot show the project: ") + artz_create_error());
  }
  artz_on_log(engine, onLog, nullptr);
  artz_simulate(engine, 1);
  if (s.writes) {
    artz_on_write(engine, onWrite, nullptr);
    artz_on_can_send(engine, onCanSend, nullptr);
  }
  if (artz_load(engine, s.package.c_str()) == 0) {
    const std::string why = artz_error(engine);
    artz_destroy(engine);
    return fail(s, "The package " + s.package + " cannot be played: " + why);
  }
  p.engine = engine;

  // The device screen at its size, unless the screen is too small for it.
  int width = s.width, height = s.height;
  if (width <= 0 || height <= 0) {
    const double density = p.window->density();
    int areaWidth = 0, areaHeight = 0;
    p.window->workArea(areaWidth, areaHeight);
    const double w = artz_width(engine) * density;
    const double h = artz_height(engine) * density;
    const double scale = std::min({1.0, 0.92 * areaWidth / w, 0.92 * areaHeight / h});
    width = std::max(1, static_cast<int>(std::lround(w * scale)));
    height = std::max(1, static_cast<int>(std::lround(h * scale)));
  }
  p.window->show(width, height);
  if (s.fullscreen) p.window->setFullscreen(true);
  artz_resize(engine, p.window->width(), p.window->height(), p.window->density());
  p.last = Clock::now();

  while (p.window->poll()) {
    if (p.window->minimized()) {
      // Time goes on, but nothing is drawn.
      p.window->wait(50);
      const Clock::time_point now = Clock::now();
      artz_step(engine, std::chrono::duration<double, std::milli>(now - p.last).count());
      p.last = now;
      continue;
    }
    p.step();
    if (s.frames >= 0 && p.frame >= s.frames) break;
  }
  p.engine = nullptr;
  artz_destroy(engine);
  return 0;
}
