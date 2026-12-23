/**
 * What HmiCraft Player is asked to do, the same on every system: the command line, `player.cfg`
 * next to the program (as the editor's Deploy writes it), and the package to play. Texts and
 * paths are UTF-8.
 */
#pragma once
#include <filesystem>
#include <string>
#include <vector>

namespace artz::player {

struct Settings {
  /** The package to play; empty: the one next to the program (`packageIn`). */
  std::string package;
  std::string screen, device, locale, theme, picture;
  int width = 0, height = 0;
  bool fullscreen = false;
  bool feeds = false;
  /** `--demo`: a kit's app plays the editor's simulation, with values that are made up. */
  bool demo = false;
  bool quiet = false;
  bool stats = false;
  bool writes = false;
  long long frames = -1;
  /** `--check`: draw the frames of `check/` next to the package and compare (check.h). */
  bool check = false;
  /** `--record-check`: draw them and keep them as the reference (HmiCraft's Deploy). */
  bool recordCheck = false;
  /** Where `--check` writes its report and pictures; empty: `check-result`. */
  std::string checkOut;
};

/**
 * Reads `player.cfg` lines (`screen = scr_main`, `fullscreen = yes`, `feeds = on`,
 * `size = 1920x720`, `writes = on`, `demo = yes`…). A kit's app reads `app.cfg` the same way.
 */
void readConfig(const std::filesystem::path& file, Settings& s);

/** Reads the command line (without the program's name); false with the reason in `problem`. */
bool parseArgs(const std::vector<std::string>& args, Settings& s, std::string& problem);

/** `project.hcpkg` in the folder, else the only package there, else empty. */
std::filesystem::path packageIn(const std::filesystem::path& folder);

/** What `--writes` prints: a write of the project's data, and a CAN frame it sends. */
void printWrite(const char* path, const char* json);
void printCanFrame(unsigned id, bool extended, const unsigned char* data, size_t length);

}  // namespace artz::player
