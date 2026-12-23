// What HmiCraft Player is asked to do (settings.h).
#include "settings.h"

#include <cstdio>
#include <cstdlib>
#include <fstream>

namespace artz::player {

namespace fs = std::filesystem;

namespace {

std::string trim(const std::string& v) {
  const size_t a = v.find_first_not_of(" \t\r");
  const size_t b = v.find_last_not_of(" \t\r");
  return a == std::string::npos ? std::string() : v.substr(a, b - a + 1);
}

bool yes(const std::string& v) { return v == "yes" || v == "true" || v == "1" || v == "on"; }

}  // namespace

void readConfig(const fs::path& file, Settings& s) {
  std::ifstream in(file);
  std::string line;
  while (std::getline(in, line)) {
    if (line.empty() || line[0] == '#') continue;
    const size_t eq = line.find('=');
    if (eq == std::string::npos) continue;
    const std::string key = trim(line.substr(0, eq));
    const std::string value = trim(line.substr(eq + 1));
    if (key == "screen") s.screen = value;
    else if (key == "device") s.device = value;
    else if (key == "locale") s.locale = value;
    else if (key == "theme") s.theme = value;
    else if (key == "fullscreen") s.fullscreen = yes(value);
    else if (key == "feeds") s.feeds = yes(value);
    else if (key == "demo") s.demo = yes(value);
    else if (key == "size") {
      int w = 0, h = 0;
      if (std::sscanf(value.c_str(), "%dx%d", &w, &h) == 2 && w > 0 && h > 0) {
        s.width = w;
        s.height = h;
      }
    } else if (key == "writes") s.writes = yes(value);
  }
}

bool parseArgs(const std::vector<std::string>& args, Settings& s, std::string& problem) {
  for (size_t i = 0; i < args.size(); i++) {
    const std::string& a = args[i];
    const auto next = [&]() -> std::string {
      if (i + 1 >= args.size()) {
        problem = a + " needs a value";
        return {};
      }
      return args[++i];
    };
    if (a == "--screen") s.screen = next();
    else if (a == "--device") s.device = next();
    else if (a == "--locale") s.locale = next();
    else if (a == "--theme") s.theme = next();
    else if (a == "--picture") s.picture = next();
    else if (a == "--frames") s.frames = std::atoll(next().c_str());
    else if (a == "--size") {
      const std::string v = next();
      if (problem.empty() &&
          (std::sscanf(v.c_str(), "%dx%d", &s.width, &s.height) != 2 || s.width <= 0 ||
           s.height <= 0)) {
        problem = "--size needs <width>x<height>";
      }
    } else if (a == "--fullscreen") s.fullscreen = true;
    else if (a == "--feeds") s.feeds = true;
    else if (a == "--demo") s.demo = true;
    else if (a == "--quiet") s.quiet = true;
    else if (a == "--stats") s.stats = true;
    else if (a == "--writes") s.writes = true;
    else if (a == "--check") s.check = true;
    else if (a == "--record-check") s.recordCheck = true;
    else if (a == "--check-out") s.checkOut = next();
    else if (!a.empty() && a[0] == '-') problem = "unknown option " + a;
    else s.package = a;
    if (!problem.empty()) return false;
  }
  return true;
}

fs::path packageIn(const fs::path& folder) {
  std::error_code ec;
  if (fs::exists(folder / "project.hcpkg", ec)) return folder / "project.hcpkg";
  std::vector<fs::path> found;
  for (const auto& entry : fs::directory_iterator(folder, ec)) {
    if (entry.path().extension() == ".hcpkg") found.push_back(entry.path());
  }
  return found.size() == 1 ? found[0] : fs::path();
}

void printWrite(const char* path, const char* json) {
  std::printf("write %s = %s\n", path, json);
  // At once: a program that reads them through a pipe wants each when it happens.
  std::fflush(stdout);
}

void printCanFrame(unsigned id, bool extended, const unsigned char* data, size_t length) {
  std::printf(extended ? "can %08X " : "can %03X ", id);
  for (size_t i = 0; i < length; i++) std::printf("%02X", data[i]);
  std::printf("\n");
  std::fflush(stdout);
}

}  // namespace artz::player
