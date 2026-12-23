// The check of a kit (check.h).
#include "check.h"

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <sstream>
#include <thread>

#include "png.h"

namespace artz::player {

namespace fs = std::filesystem;

namespace {

using Clock = std::chrono::steady_clock;

bool plainName(const std::string& name) {
  if (name.empty()) return false;
  for (const char c : name) {
    const bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
                    c == '-' || c == '_';
    if (!ok) return false;
  }
  return true;
}

std::string format(const char* pattern, double a, double b = 0, double c = 0, double d = 0) {
  char buffer[256];
  std::snprintf(buffer, sizeof buffer, pattern, a, b, c, d);
  return buffer;
}

bool readFile(const fs::path& path, std::vector<uint8_t>& bytes) {
  std::ifstream in(path, std::ios::binary);
  if (!in) return false;
  bytes.assign(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
  return true;
}

bool writeFile(const fs::path& path, const std::vector<uint8_t>& bytes) {
  std::ofstream out(path, std::ios::binary);
  out.write(reinterpret_cast<const char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()));
  return static_cast<bool>(out);
}

fs::path checkFolder(const std::string& package) {
  return fs::u8path(package).parent_path() / "check";
}

bool readList(const std::string& package, CheckList& list, std::string& problem) {
  std::vector<uint8_t> bytes;
  const fs::path file = checkFolder(package) / "frames.txt";
  if (!readFile(file, bytes)) {
    problem = "cannot read " + file.u8string();
    return false;
  }
  return parseCheckList(std::string(bytes.begin(), bytes.end()), list, problem);
}

void onLog(void* user, int level, const char* message) {
  if (level == ARTZ_INFO) return;
  auto* notes = static_cast<std::vector<std::string>*>(user);
  if (notes->size() < 20) {
    notes->push_back(std::string(level == ARTZ_ERROR ? "error: " : "warning: ") + message);
  }
}

/** Lets the engine take the pictures, fonts and models it loaded; false after 15 s. */
bool waitLoaded(artz_engine* engine, const CheckIdle& idle) {
  const Clock::time_point until = Clock::now() + std::chrono::seconds(15);
  while (artz_loading(engine) != 0) {
    if (Clock::now() > until) return false;
    artz_step(engine, 0);
    if (idle) idle();
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
  }
  return true;
}

std::string limitsText(const CheckList& list) {
  std::string out;
  for (const CheckLimit& l : list.limits) {
    if (!out.empty()) out += ", ";
    out += format("at most %g %% of the pixels more than %g of 255 apart", l.percent, l.step);
  }
  return out;
}

/** The square with the most pixels that are more than `step` apart, wherever it lies. */
void worstSquare(const std::vector<uint8_t>& apart, int width, int height, const CheckSquare& square,
                 Comparison& c) {
  const int w = std::min(square.size, width), h = std::min(square.size, height);
  if (w <= 0 || h <= 0) return;
  const auto beyond = [&](int x, int y) {
    return apart[static_cast<size_t>(y) * width + x] > square.step ? 1 : 0;
  };
  // The pixels beyond the step in the `h` rows that end at `y`, column by column.
  std::vector<int> columns(static_cast<size_t>(width), 0);
  for (int y = 0; y < height; y++) {
    int inside = 0;
    for (int x = 0; x < width; x++) {
      int& column = columns[static_cast<size_t>(x)];
      column += beyond(x, y);
      if (y >= h) column -= beyond(x, y - h);
      inside += column;
      if (x >= w) inside -= columns[static_cast<size_t>(x - w)];
      if (y >= h - 1 && x >= w - 1 && inside > c.squarePixels) {
        c.squarePixels = inside;
        c.squareX = x - w + 1;
        c.squareY = y - h + 1;
      }
    }
  }
}

/** A yellow frame, two pixels wide, around a square with some room, so that it is easy to find. */
void markSquare(std::vector<uint8_t>& picture, int width, int height, const Comparison& c, int size) {
  const int room = 6;
  const int x0 = c.squareX - room, y0 = c.squareY - room;
  const int x1 = c.squareX + size + room, y1 = c.squareY + size + room;
  for (int y = std::max(0, y0); y < std::min(height, y1); y++) {
    for (int x = std::max(0, x0); x < std::min(width, x1); x++) {
      if (x >= x0 + 2 && x < x1 - 2 && y >= y0 + 2 && y < y1 - 2) continue;
      uint8_t* p = picture.data() + (static_cast<size_t>(y) * width + x) * 4;
      p[0] = 255;
      p[1] = 220;
      p[2] = 0;
    }
  }
}

}  // namespace

bool parseCheckList(const std::string& text, CheckList& list, std::string& problem) {
  list = CheckList{};
  std::istringstream lines(text);
  std::string line;
  int number = 0;
  CheckSquare square;
  const auto bad = [&](const std::string& why) {
    problem = "frames.txt, line " + std::to_string(number) + ": " + why;
    return false;
  };
  while (std::getline(lines, line)) {
    number++;
    if (!line.empty() && line.back() == '\r') line.pop_back();
    std::istringstream words(line);
    std::string key;
    if (!(words >> key) || key[0] == '#') continue;
    if (key == "clock") {
      if (!(words >> list.clockMs) || list.clockMs <= 0) return bad("clock needs ms since 1970");
    } else if (key == "step") {
      if (!(words >> list.stepMs) || list.stepMs <= 0 || list.stepMs > 100) {
        return bad("step needs ms between 0 and 100");
      }
    } else if (key == "device") {
      std::getline(words >> std::ws, list.device);
    } else if (key == "theme") {
      std::getline(words >> std::ws, list.theme);
    } else if (key == "locale") {
      std::getline(words >> std::ws, list.locale);
    } else if (key == "limit") {
      CheckLimit l;
      if (!(words >> l.step >> l.percent) || l.step < 0 || l.step > 255 || l.percent < 0 ||
          l.percent > 100) {
        return bad("limit needs a step of 0 to 255 and a share of 0 to 100 %");
      }
      list.limits.push_back(l);
    } else if (key == "square") {
      if (!(words >> square.size >> square.step >> square.pixels) || square.size < 1 ||
          square.size > 1024 || square.step < 0 || square.step > 255 || square.pixels < 0) {
        return bad("square needs a side of 1 to 1024 pixels, a step of 0 to 255 and a number of pixels");
      }
    } else if (key == "frame") {
      CheckFrame f;
      f.square = square;
      if (!(words >> f.name >> f.screen >> f.width >> f.height >> f.density >> f.steps)) {
        return bad("frame needs a name, screen, width, height, density and steps");
      }
      if (!plainName(f.name)) return bad("a frame's name has only letters, digits, - and _");
      if (f.width <= 0 || f.height <= 0 || f.width > 8192 || f.height > 8192 || f.density <= 0 ||
          f.steps < 0) {
        return bad("the size, density or steps of " + f.name + " are out of range");
      }
      for (const CheckFrame& other : list.frames) {
        if (other.name == f.name) return bad("two frames are called " + f.name);
      }
      list.frames.push_back(f);
    } else {
      return bad("unknown setting " + key);
    }
  }
  if (list.limits.empty()) list.limits = {{4, 2}, {16, 0.2}};
  if (list.frames.empty()) {
    problem = "frames.txt lists no frames";
    return false;
  }
  return true;
}

Comparison comparePictures(const CheckList& list, const CheckFrame& frame, const uint8_t* reference,
                           const uint8_t* drawn, std::vector<uint8_t>* difference) {
  Comparison c;
  const size_t pixels = static_cast<size_t>(frame.width) * static_cast<size_t>(frame.height);
  std::vector<uint8_t> apart(pixels);
  std::vector<size_t> beyond(list.limits.size(), 0);
  if (difference != nullptr) difference->assign(pixels * 4, 255);
  const int first = list.limits.empty() ? 0 : list.limits.front().step;
  for (size_t i = 0; i < pixels; i++) {
    const uint8_t* a = reference + i * 4;
    const uint8_t* b = drawn + i * 4;
    int most = 0;
    for (int k = 0; k < 4; k++) most = std::max(most, a[k] > b[k] ? a[k] - b[k] : b[k] - a[k]);
    c.most = std::max(c.most, most);
    apart[i] = static_cast<uint8_t>(most);
    for (size_t l = 0; l < list.limits.size(); l++) {
      if (most > list.limits[l].step) beyond[l]++;
    }
    if (difference != nullptr) {
      uint8_t* d = difference->data() + i * 4;
      if (most > first) {
        d[0] = 255;
        d[1] = 0;
        d[2] = 0;
      } else {
        const uint8_t grey = static_cast<uint8_t>((a[0] + a[1] + a[2]) / 9);
        d[0] = d[1] = d[2] = grey;
      }
    }
  }
  c.pass = true;
  for (size_t l = 0; l < list.limits.size(); l++) {
    const double percent =
        pixels == 0 ? 0 : 100.0 * static_cast<double>(beyond[l]) / static_cast<double>(pixels);
    c.percents.push_back(percent);
    if (percent > list.limits[l].percent + 1e-9) c.pass = false;
  }
  worstSquare(apart, frame.width, frame.height, frame.square, c);
  if (c.squarePixels > frame.square.pixels) {
    c.pass = false;
    if (difference != nullptr) markSquare(*difference, frame.width, frame.height, c, frame.square.size);
  }
  return c;
}

bool drawCheckFrame(artz_gl_function gl, const std::string& package, const CheckList& list,
                    const CheckFrame& frame, std::vector<uint8_t>& rgba, std::string& problem,
                    const CheckIdle& idle) {
  artz_options options{};
  options.gl = gl;
  options.device_profile = list.device.c_str();
  options.start_screen = frame.screen.c_str();
  options.locale = list.locale.c_str();
  options.theme = list.theme.c_str();
  options.background = "#000000";
  options.clock_ms = list.clockMs;
  artz_engine* engine = artz_create(&options);
  if (engine == nullptr) {
    problem = std::string("the engine cannot start: ") + artz_create_error();
    return false;
  }
  std::vector<std::string> notes;
  artz_on_log(engine, onLog, &notes);
  // The frames show the project with values, as the editor's Play does.
  artz_simulate(engine, 1);
  bool ok = artz_load(engine, package.c_str()) != 0;
  if (!ok) problem = std::string("the package cannot be played: ") + artz_error(engine);
  if (ok) {
    artz_resize(engine, frame.width, frame.height, frame.density);
    ok = waitLoaded(engine, idle);
    for (int i = 0; ok && i < frame.steps; i++) {
      artz_step(engine, list.stepMs);
      if (idle && i % 10 == 9) idle();
    }
    ok = ok && waitLoaded(engine, idle);
    if (!ok) problem = "pictures or models of the project were still loading after 15 s";
  }
  if (ok) {
    rgba.assign(static_cast<size_t>(frame.width) * static_cast<size_t>(frame.height) * 4, 0);
    if (artz_picture(engine, rgba.data(), rgba.size()) != rgba.size()) {
      ok = false;
      problem = "the graphics chip cannot draw a frame of " + std::to_string(frame.width) + " x " +
                std::to_string(frame.height) + " px";
    }
  }
  artz_destroy(engine);
  if (!ok && !notes.empty()) problem += " (" + notes.front() + ")";
  return ok;
}

CheckResult recordCheck(artz_gl_function gl, const std::string& package, const CheckIdle& idle) {
  CheckResult r;
  CheckList list;
  std::string problem;
  if (!readList(package, list, problem)) {
    r.lines.push_back(problem);
    return r;
  }
  const fs::path folder = checkFolder(package);
  for (const CheckFrame& f : list.frames) {
    std::vector<uint8_t> rgba;
    if (!drawCheckFrame(gl, package, list, f, rgba, problem, idle)) {
      r.lines.push_back(f.name + ": " + problem);
      return r;
    }
    if (!writeFile(folder / (f.name + ".png"), encodePng(f.width, f.height, rgba.data()))) {
      r.lines.push_back(f.name + ": cannot write its picture");
      return r;
    }
    r.lines.push_back("recorded " + f.name);
  }
  r.status = 0;
  return r;
}

CheckResult runCheck(artz_gl_function gl, const std::string& package, const fs::path& out,
                     const CheckIdle& idle) {
  CheckResult r;
  CheckList list;
  std::string problem;
  if (!readList(package, list, problem)) {
    r.lines.push_back("The check cannot run: " + problem);
    return r;
  }
  std::error_code ec;
  fs::create_directories(out, ec);
  if (!writeReport(out, {"The check is running."})) {
    r.lines.push_back("The check cannot run: it cannot write to " + out.u8string() +
                      " (choose a folder with --check-out)");
    return r;
  }
  const fs::path folder = checkFolder(package);
  r.lines.push_back("Check of " + fs::u8path(package).filename().u8string() + ": " +
                    std::to_string(list.frames.size()) + " frames; " + limitsText(list) + ".");
  int differ = 0, failed = 0;
  for (const CheckFrame& f : list.frames) {
    problem.clear();
    if (idle) idle();
    std::vector<uint8_t> file, reference, drawn;
    int width = 0, height = 0;
    if (!readFile(folder / (f.name + ".png"), file) ||
        !decodePng(file, width, height, reference, problem)) {
      r.lines.push_back("CANNOT " + f.name + ": its reference picture cannot be read" +
                        (problem.empty() ? std::string() : " (" + problem + ")"));
      failed++;
      continue;
    }
    const Clock::time_point start = Clock::now();
    if (!drawCheckFrame(gl, package, list, f, drawn, problem, idle)) {
      r.lines.push_back("CANNOT " + f.name + ": " + problem);
      failed++;
      continue;
    }
    const double ms = std::chrono::duration<double, std::milli>(Clock::now() - start).count();
    if (!writeFile(out / (f.name + ".png"), encodePng(f.width, f.height, drawn.data()))) {
      r.lines.push_back("CANNOT " + f.name + ": its picture cannot be written to " + out.u8string());
      failed++;
      continue;
    }
    if (width != f.width || height != f.height) {
      r.lines.push_back("FAIL " + f.name + ": the reference is " + std::to_string(width) + " x " +
                        std::to_string(height) + " px, the frame " + std::to_string(f.width) +
                        " x " + std::to_string(f.height));
      differ++;
      continue;
    }
    std::vector<uint8_t> difference;
    const Comparison c = comparePictures(list, f, reference.data(), drawn.data(), &difference);
    std::string line = (c.pass ? "PASS " : "FAIL ") + f.name + ": the largest difference " +
                       std::to_string(c.most) + " of 255";
    for (size_t l = 0; l < c.percents.size(); l++) {
      line += format("; %.3f %% beyond %g", c.percents[l], list.limits[l].step);
    }
    line += format("; in one square of %g px, %g pixels beyond %g (at most %g)", f.square.size,
                   c.squarePixels, f.square.step, f.square.pixels);
    if (c.squarePixels > f.square.pixels) line += format(", at x %g, y %g", c.squareX, c.squareY);
    line += format("; ready in %.0f ms (start, package, logic steps, drawing)", ms);
    r.lines.push_back(line);
    if (!c.pass) {
      differ++;
      if (!writeFile(out / (f.name + ".difference.png"), encodePng(width, height, difference.data()))) {
        r.lines.push_back("(its difference picture cannot be written)");
      }
    }
  }
  if (failed > 0) {
    r.status = 2;
    r.lines.push_back("Result: the check could not draw or read " + std::to_string(failed) +
                      " of " + std::to_string(list.frames.size()) + " frames.");
  } else if (differ > 0) {
    r.status = 1;
    r.lines.push_back("Result: " + std::to_string(differ) + " of " +
                      std::to_string(list.frames.size()) +
                      " frames differ beyond the limits. Their pictures and differences are in " +
                      out.u8string() + ".");
  } else {
    r.status = 0;
    r.lines.push_back("Result: pass. The pictures drawn here are in " + out.u8string() + ".");
  }
  return r;
}

bool writeReport(const fs::path& out, const std::vector<std::string>& lines) {
  std::error_code ec;
  fs::create_directories(out, ec);
  std::ofstream file(out / "report.txt", std::ios::binary);
  for (const std::string& line : lines) file << line << '\n';
  return static_cast<bool>(file);
}

}  // namespace artz::player
