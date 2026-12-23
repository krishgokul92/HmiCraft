/**
 * The check of a kit (Docs/plans/deployment-and-can.md § 3.5). HmiCraft draws reference frames
 * of the project when it deploys (`record`); the app on the target draws the same frames and
 * compares them (`check`). Both draw with the engine through its C interface, from the package,
 * with a fixed clock, so a difference comes from the target's graphics, not from the project.
 *
 * The frames are listed in `check/frames.txt` next to the package:
 *
 *   clock 1768470060000          ms since 1970 that `time.now` shows, local time as UTC
 *   step 16.666666666666668      ms of one logic step
 *   device dp_center             the device profile, theme and language (optional)
 *   theme night
 *   locale en-US
 *   limit 4 2                    at most 2 % of the pixels more than 4 of 255 apart
 *   limit 16 0.2                 and at most 0.2 % more than 16 apart
 *   square 16 32 8               and in no square of 16 x 16 pixels more than 8 pixels more than
 *                                32 apart: a warning lamp or a digit is small for a whole
 *                                screen, but not for its square. Holds for the frames after it.
 *   frame home scr_home 1920 1080 1 90
 *                                name, screen, width, height, density, logic steps before it
 */
#pragma once
#include <cstdint>
#include <filesystem>
#include <functional>
#include <string>
#include <vector>

#include "artz_engine.h"

namespace artz::player {

struct CheckLimit {
  /** Steps of 255 by which a pixel's channel may differ. */
  int step = 0;
  /** Share of the pixels, %, that may differ by more. */
  double percent = 0;
};

/** How much may differ in one place: the limit of every square of a picture, wherever it lies. */
struct CheckSquare {
  /** The side of the square, pixels. */
  int size = 16;
  int step = 64;
  /** Pixels of a square that may differ by more than `step`. Default: room for the edges of 3D. */
  int pixels = 32;
};

struct CheckFrame {
  /** Letters, digits, `-` and `_`: the name of its picture. */
  std::string name;
  std::string screen;
  int width = 0, height = 0;
  double density = 1;
  int steps = 0;
  CheckSquare square;
};

struct CheckList {
  double clockMs = 1768470060000.0;
  double stepMs = 1000.0 / 60;
  std::string device, theme, locale;
  std::vector<CheckLimit> limits;
  std::vector<CheckFrame> frames;
};

/** Reads `frames.txt`; false with the reason (and its line) in `problem`. */
bool parseCheckList(const std::string& text, CheckList& list, std::string& problem);

/** How two pictures of the same size differ. */
struct Comparison {
  /** The largest difference of a channel, 0 to 255. */
  int most = 0;
  /** For each limit: the share of the pixels that differ by more than its step, %. */
  std::vector<double> percents;
  /** The square with the most pixels beyond the frame's `square.step`: how many, and where. */
  int squarePixels = 0, squareX = 0, squareY = 0;
  bool pass = false;
};

/**
 * Compares two pictures of the frame's size. `difference`, if given: the reference dimmed, with
 * red where a pixel is beyond the first limit, and a yellow frame around a square beyond its own.
 */
Comparison comparePictures(const CheckList& list, const CheckFrame& frame, const uint8_t* reference,
                           const uint8_t* drawn, std::vector<uint8_t>* difference);

/**
 * Called now and then while frames are drawn, so the app can take its system's events (a window
 * that answers, an Android looper that runs). May be empty.
 */
using CheckIdle = std::function<void()>;

/**
 * Draws one frame with an engine of its own, from the package at `package` (UTF-8): RGBA, the top
 * row first. An OpenGL ES 3.0 context must be current; `gl` finds its functions.
 */
bool drawCheckFrame(artz_gl_function gl, const std::string& package, const CheckList& list,
                    const CheckFrame& frame, std::vector<uint8_t>& rgba, std::string& problem,
                    const CheckIdle& idle = {});

/** What a check or a recording did: its lines for the report, and how it ended. */
struct CheckResult {
  /** 0: all frames pass (or were recorded); 1: a frame differs; 2: the check could not run. */
  int status = 2;
  std::vector<std::string> lines;
};

/**
 * Draws the frames of `<package folder>/check/frames.txt` and writes them there as
 * `<name>.png`: what HmiCraft does when it deploys a kit.
 */
CheckResult recordCheck(artz_gl_function gl, const std::string& package, const CheckIdle& idle = {});

/**
 * Draws the frames again and compares them with the pictures in `<package folder>/check`. Writes
 * the frames drawn here to `out` as `<name>.png`, and `<name>.difference.png` for those that
 * differ beyond the limits; a folder it cannot write to makes the check fail to run (status 2).
 */
CheckResult runCheck(artz_gl_function gl, const std::string& package,
                     const std::filesystem::path& out, const CheckIdle& idle = {});

/** Writes the lines to `<out>/report.txt`. */
bool writeReport(const std::filesystem::path& out, const std::vector<std::string>& lines);

}  // namespace artz::player
