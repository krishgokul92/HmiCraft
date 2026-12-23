// The app on every system (app.h).
#include "app.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <string>
#include <vector>

#include "check.h"
#include "hmi_project.h"
#include "platform.h"
#include "settings.h"
#include "signals.h"

namespace {

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;
using artz::player::Settings;

double msSince(Clock::time_point t) {
  return std::chrono::duration<double, std::milli>(Clock::now() - t).count();
}

void log(int level, const std::string& line) { platform_log(level, line.c_str()); }

void onLog(void*, int level, const char* message) { platform_log(level, message); }

/** The package: on the command line, else HMIKIT_PACKAGE in `data/` or the current folder. */
std::string findPackage(const std::string& given) {
  if (!given.empty()) return given;
  for (const fs::path& dir : {fs::path("data"), fs::path(".")}) {
    std::error_code ec;
    const fs::path file = dir / HMIKIT_PACKAGE;
    if (fs::exists(file, ec)) return file.u8string();
  }
  return {};
}

artz_options engineOptions(const Settings& s) {
  artz_options o{};
  o.gl = platform_gl_function;
  o.device_profile = s.device.c_str();
  o.start_screen = s.screen.c_str();
  o.locale = s.locale.c_str();
  o.theme = s.theme.c_str();
  o.background = "#000000";
  o.data_feeds = s.feeds ? 1 : 0;
  return o;
}

std::string format(const char* pattern, double a, double b = 0, double c = 0, double d = 0,
                   double e = 0, double f = 0) {
  char buffer[320];
  std::snprintf(buffer, sizeof buffer, pattern, a, b, c, d, e, f);
  return buffer;
}

/**
 * The speed on this system, for the check's report: from the start of an engine to its first
 * picture on the display, then 120 frames as the app runs them.
 */
void measureSpeed(app_platform* platform, const Settings& s, std::vector<std::string>& lines) {
  const Clock::time_point start = Clock::now();
  const artz_options options = engineOptions(s);
  artz_engine* engine = artz_create(&options);
  if (engine == nullptr) return;
  // The simulation gives the HMI as much to do as a car does.
  artz_simulate(engine, 1);
  if (artz_load(engine, s.package.c_str()) == 0) {
    artz_destroy(engine);
    return;
  }
  int width = 0, height = 0;
  double density = 1;
  platform_size(platform, &width, &height, &density);
  artz_resize(engine, width, height, density);
  double first = 0, logic = 0, logicMost = 0, draw = 0, drawMost = 0, gapMost = 0;
  Clock::time_point last = Clock::now();
  const int frames = 120;
  for (int i = 0; i <= frames; i++) {
    platform_events(platform, engine);
    const double dt = msSince(last);
    last = Clock::now();
    artz_frame(engine, i == 0 ? 0 : dt);
    platform_show(platform);
    if (i == 0) {
      first = msSince(start);
      continue;
    }
    logic += artz_logic_ms(engine);
    logicMost = std::max(logicMost, artz_logic_ms(engine));
    draw += artz_draw_ms(engine);
    drawMost = std::max(drawMost, artz_draw_ms(engine));
    gapMost = std::max(gapMost, dt);
  }
  artz_destroy(engine);
  lines.push_back(format("Speed here at %.0f x %.0f px: the first picture %.0f ms after the start; "
                         "per frame, logic %.2f ms (most %.2f) and drawing %.2f ms",
                         width, height, first, logic / frames, logicMost, draw / frames) +
                  format(" (most %.2f); the longest gap between frames %.1f ms.", drawMost,
                         gapMost));
#if (defined(__GNUC__) && !defined(__OPTIMIZE__)) || (defined(_MSC_VER) && !defined(NDEBUG))
  lines.push_back("This program was built without optimization, so its speed says nothing about "
                  "the product. Build it with CMAKE_BUILD_TYPE=Release.");
#endif
}

int check(app_platform* platform, const Settings& s) {
  const fs::path out = s.checkOut.empty() ? fs::path("check-result") : fs::u8path(s.checkOut);
  // The system's events go on while the frames are drawn: a window that answers, a looper.
  const artz::player::CheckIdle idle = [platform]() { platform_events(platform, nullptr); };
  artz::player::CheckResult r =
      s.recordCheck ? artz::player::recordCheck(platform_gl_function, s.package, idle)
                    : artz::player::runCheck(platform_gl_function, s.package, out, idle);
  if (s.check && r.status != 2) measureSpeed(platform, s, r.lines);
  for (const std::string& line : r.lines) log(r.status == 2 ? ARTZ_ERROR : ARTZ_INFO, line);
  if (s.check && !artz::player::writeReport(out, r.lines)) {
    log(ARTZ_ERROR, "The report cannot be written to " + out.u8string() + ".");
    return 2;
  }
  return r.status;
}

}  // namespace

int app_run(int argc, char** argv) {
  // argv[0] is the program; a system's own entry point may pass no arguments at all.
  std::vector<std::string> args;
  for (int i = 1; argv != nullptr && i < argc; i++) {
    if (argv[i] != nullptr) args.emplace_back(argv[i]);
  }
  Settings s;
  std::string problem;
  if (!artz::player::parseArgs(args, s, problem)) {
    log(ARTZ_ERROR, problem);
    return 2;
  }
  // app.cfg next to the package, as Deploy writes it; the command line wins.
  const std::string package = findPackage(s.package);
  if (package.empty()) {
    log(ARTZ_ERROR, std::string("Which package? Name it on the command line, or put ") +
                      HMIKIT_PACKAGE + " in data/ or in the current folder.");
    return 2;
  }
  s = Settings{};
  artz::player::readConfig(fs::u8path(package).parent_path() / "app.cfg", s);
  artz::player::parseArgs(args, s, problem);
  s.package = package;
  if (s.stats || s.quiet || !s.picture.empty()) {
    log(ARTZ_WARNING, "--stats, --quiet and --picture are HmiCraft Player's; this app ignores them "
                    "(--check reports the speed).");
  }

  app_display_wish wish{};
  wish.width = s.width;
  wish.height = s.height;
  wish.fullscreen = s.fullscreen ? 1 : 0;
  wish.visible = s.recordCheck ? 0 : 1;
  wish.title = HMIKIT_NAME;
  char why[512] = "";
  app_platform* platform = platform_open(&wish, why, sizeof why);
  if (platform == nullptr) {
    log(ARTZ_ERROR, std::string("This system cannot show the HMI: ") + why);
    return 2;
  }
  if (s.check || s.recordCheck) {
    const int status = check(platform, s);
    platform_close(platform);
    return status;
  }

  const Clock::time_point start = Clock::now();
  const artz_options options = engineOptions(s);
  artz_engine* engine = artz_create(&options);
  if (engine == nullptr) {
    log(ARTZ_ERROR, std::string("The engine cannot start: ") + artz_create_error());
    platform_close(platform);
    return 2;
  }
  artz_on_log(engine, onLog, nullptr);
  // Off, the HMI shows only what the car gives it (signals.cpp).
  artz_simulate(engine, s.demo ? 1 : 0);
  if (s.demo) {
    log(ARTZ_WARNING, "--demo: the simulation of the editor is on. Values that the car does not "
                    "give are made up.");
  }
  if (artz_load(engine, s.package.c_str()) == 0) {
    log(ARTZ_ERROR, "The package " + s.package + " cannot be played: " + artz_error(engine));
    artz_destroy(engine);
    platform_close(platform);
    return 2;
  }
  int width = 0, height = 0;
  double density = 1;
  platform_size(platform, &width, &height, &density);
  artz_resize(engine, width, height, density);
  signals_start(engine, s.writes);

  Clock::time_point last = Clock::now();
  long long frame = 0;
  while (platform_events(platform, engine) != 0) {
    signals_poll(engine);
    const double dt = msSince(last);
    last = Clock::now();
    artz_frame(engine, frame == 0 ? 0 : dt);
    platform_show(platform);
    if (frame == 0) log(ARTZ_INFO, format("The first picture %.0f ms after the start.", msSince(start)));
    frame++;
    if (s.frames >= 0 && frame >= s.frames) break;
  }
  signals_stop(engine);
  artz_destroy(engine);
  platform_close(platform);
  return 0;
}
