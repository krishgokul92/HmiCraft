// What HmiCraft Player is asked to do (player/common/settings.h), the same on every system.
#include "settings.h"

#include <doctest.h>

#include <filesystem>
#include <fstream>

using artz::player::Settings;
namespace fs = std::filesystem;

TEST_CASE("the command line: options, sizes, the package, problems") {
  Settings s;
  std::string problem;
  REQUIRE(artz::player::parseArgs({"demo.hcpkg", "--screen", "scr_main", "--size", "800x480",
                                 "--fullscreen", "--feeds", "--demo", "--writes", "--frames", "30"},
                                s, problem));
  CHECK(s.package == "demo.hcpkg");
  CHECK(s.screen == "scr_main");
  CHECK(s.width == 800);
  CHECK(s.height == 480);
  CHECK(s.fullscreen);
  CHECK(s.feeds);
  CHECK(s.demo);
  CHECK(s.writes);
  CHECK(s.frames == 30);
  Settings t;
  // The simulation is never on by itself.
  CHECK_FALSE(t.demo);
  CHECK_FALSE(artz::player::parseArgs({"--size", "big"}, t, problem));
  CHECK(problem == "--size needs <width>x<height>");
  problem.clear();
  CHECK_FALSE(artz::player::parseArgs({"--theme"}, t, problem));
  CHECK(problem == "--theme needs a value");
  problem.clear();
  CHECK_FALSE(artz::player::parseArgs({"--nope"}, t, problem));
  CHECK(problem == "unknown option --nope");
}

TEST_CASE("player.cfg and the package next to the program") {
  const fs::path dir = fs::temp_directory_path() / "hc-player-settings-test";
  fs::remove_all(dir);
  fs::create_directories(dir);
  {
    std::ofstream cfg(dir / "player.cfg");
    cfg << "# Deploy writes this\nscreen = scr_home\r\ntheme=night\nfullscreen = yes\nfeeds = on\n"
           "nonsense\nsize = 800x480\nwrites = on\ndemo = yes\n";
  }
  Settings s;
  artz::player::readConfig(dir / "player.cfg", s);
  CHECK(s.screen == "scr_home");
  CHECK(s.theme == "night");
  CHECK(s.fullscreen);
  CHECK(s.feeds);
  CHECK(s.width == 800);
  CHECK(s.height == 480);
  CHECK(s.writes);
  CHECK(s.demo);
  // The command line wins.
  std::string problem;
  REQUIRE(artz::player::parseArgs({"--screen", "scr_other"}, s, problem));
  CHECK(s.screen == "scr_other");

  CHECK(artz::player::packageIn(dir).empty());
  std::ofstream(dir / "a.hcpkg") << "x";
  CHECK(artz::player::packageIn(dir).filename() == "a.hcpkg");
  std::ofstream(dir / "b.hcpkg") << "x";
  CHECK(artz::player::packageIn(dir).empty());
  std::ofstream(dir / "project.hcpkg") << "x";
  CHECK(artz::player::packageIn(dir).filename() == "project.hcpkg");
  fs::remove_all(dir);
}
