// The check of a kit and its PNG pictures (player/common/check.h, png.h).
#include <doctest.h>

#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#include <stb_image.h>

#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>

#include "check.h"
#include "png.h"

namespace fs = std::filesystem;
using artz::player::CheckList;

namespace {

std::vector<uint8_t> testPicture(int w, int h) {
  std::vector<uint8_t> rgba(static_cast<size_t>(w) * h * 4);
  uint32_t noise = 12345;
  for (int y = 0; y < h; y++) {
    for (int x = 0; x < w; x++) {
      uint8_t* p = rgba.data() + (static_cast<size_t>(y) * w + x) * 4;
      noise = noise * 1103515245u + 12345u;
      // Gradients, flat areas and some noise, as screens have.
      p[0] = static_cast<uint8_t>(x * 255 / w);
      p[1] = static_cast<uint8_t>(y < h / 2 ? 30 : (noise >> 16) & 0xFF);
      p[2] = static_cast<uint8_t>((x / 8 + y / 8) % 2 == 0 ? 200 : 40);
      p[3] = static_cast<uint8_t>(x % 7 == 0 ? 128 : 255);
    }
  }
  return rgba;
}

}  // namespace

TEST_CASE("PNG: what the writer writes, the reader reads back, and stb_image agrees") {
  for (const auto& [w, h] : std::vector<std::pair<int, int>>{{1, 1}, {37, 5}, {320, 200}}) {
    const std::vector<uint8_t> rgba = testPicture(w, h);
    const std::vector<uint8_t> file = artz::player::encodePng(w, h, rgba.data());
    int rw = 0, rh = 0;
    std::vector<uint8_t> back;
    std::string problem;
    REQUIRE(artz::player::decodePng(file, rw, rh, back, problem));
    CHECK(rw == w);
    CHECK(rh == h);
    CHECK(back == rgba);
    int sw = 0, sh = 0, channels = 0;
    unsigned char* other = stbi_load_from_memory(file.data(), static_cast<int>(file.size()), &sw,
                                                 &sh, &channels, 4);
    REQUIRE(other != nullptr);
    CHECK(std::memcmp(other, rgba.data(), rgba.size()) == 0);
    stbi_image_free(other);
  }
  // A large flat picture packs small.
  std::vector<uint8_t> flat(static_cast<size_t>(1920) * 720 * 4, 17);
  CHECK(artz::player::encodePng(1920, 720, flat.data()).size() < 40000);
}

TEST_CASE("PNG: pictures written by a browser (dynamic codes) read as stb_image reads them") {
  const fs::path golden = fs::path(__FILE__).parent_path().parent_path().parent_path() /
                          "conformance" / "golden";
  int read = 0;
  for (const char* name : {"3d-background", "3d-bloom"}) {
    std::ifstream in(golden / name / "expected.png", std::ios::binary);
    if (!in) continue;
    const std::vector<uint8_t> file((std::istreambuf_iterator<char>(in)),
                                    std::istreambuf_iterator<char>());
    int w = 0, h = 0;
    std::vector<uint8_t> rgba;
    std::string problem;
    REQUIRE_MESSAGE(artz::player::decodePng(file, w, h, rgba, problem), problem);
    int sw = 0, sh = 0, channels = 0;
    unsigned char* other = stbi_load_from_memory(file.data(), static_cast<int>(file.size()), &sw,
                                                 &sh, &channels, 4);
    REQUIRE(other != nullptr);
    CHECK(sw == w);
    CHECK(sh == h);
    CHECK(std::memcmp(other, rgba.data(), rgba.size()) == 0);
    stbi_image_free(other);
    read++;
  }
  CHECK(read == 2);
}

TEST_CASE("PNG: damaged files give a reason, never a crash") {
  const std::vector<uint8_t> rgba = testPicture(40, 30);
  const std::vector<uint8_t> good = artz::player::encodePng(40, 30, rgba.data());
  int w = 0, h = 0;
  std::vector<uint8_t> out;
  std::string problem;
  CHECK_FALSE(artz::player::decodePng({1, 2, 3}, w, h, out, problem));
  CHECK(problem == "not a PNG picture");
  // Every cut and every changed byte: an answer, with a reason when it is no.
  for (size_t cut = 0; cut < good.size(); cut += 7) {
    std::vector<uint8_t> part(good.begin(), good.begin() + static_cast<std::ptrdiff_t>(cut));
    problem.clear();
    CHECK_FALSE(artz::player::decodePng(part, w, h, out, problem));
    CHECK_FALSE(problem.empty());
  }
  for (size_t i = 8; i < good.size(); i++) {
    std::vector<uint8_t> bad = good;
    bad[i] ^= 0x5A;
    problem.clear();
    if (!artz::player::decodePng(bad, w, h, out, problem)) CHECK_FALSE(problem.empty());
  }
  // A zlib stream on its own.
  const std::vector<uint8_t> text = {'h', 'e', 'l', 'l', 'o', ' ', 'h', 'e', 'l', 'l', 'o'};
  const std::vector<uint8_t> z = artz::player::deflateZlib(text.data(), text.size());
  std::vector<uint8_t> back;
  REQUIRE(artz::player::inflateZlib(z.data(), z.size(), back, problem));
  CHECK(back == text);
}

TEST_CASE("zlib: stored blocks, and damaged streams without a checksum in front of them") {
  // "abc" in one stored block: header, BFINAL 1 and BTYPE 00, LEN 3, NLEN, the bytes, Adler-32.
  const std::vector<uint8_t> stored = {0x78, 0x01, 0x01, 0x03, 0x00, 0xFC, 0xFF,
                                       'a',  'b',  'c',  0x02, 0x4D, 0x01, 0x27};
  std::vector<uint8_t> out;
  std::string problem;
  REQUIRE_MESSAGE(artz::player::inflateZlib(stored.data(), stored.size(), out, problem), problem);
  CHECK(std::string(out.begin(), out.end()) == "abc");
  // Wrong NLEN, a wrong checksum, an unknown block type: each a reason, never a crash.
  std::vector<uint8_t> bad = stored;
  bad[5] = 0x00;
  CHECK_FALSE(artz::player::inflateZlib(bad.data(), bad.size(), out, problem));
  bad = stored;
  bad[13] ^= 1;
  CHECK_FALSE(artz::player::inflateZlib(bad.data(), bad.size(), out, problem));
  CHECK(problem == "the compressed data is damaged (checksum)");
  bad = stored;
  bad[2] = 0x07;  // BTYPE 11
  CHECK_FALSE(artz::player::inflateZlib(bad.data(), bad.size(), out, problem));
  // Every byte of a longer stream changed, and every cut: an answer each time.
  std::vector<uint8_t> data(5000);
  for (size_t i = 0; i < data.size(); i++) data[i] = static_cast<uint8_t>((i * 7) % 61);
  const std::vector<uint8_t> z = artz::player::deflateZlib(data.data(), data.size());
  for (size_t i = 2; i < z.size(); i++) {
    for (const uint8_t flip : {uint8_t{0x01}, uint8_t{0x80}, uint8_t{0xFF}}) {
      std::vector<uint8_t> changed = z;
      changed[i] ^= flip;
      problem.clear();
      if (!artz::player::inflateZlib(changed.data(), changed.size(), out, problem)) {
        CHECK_FALSE(problem.empty());
      }
    }
  }
  for (size_t cut = 0; cut < z.size(); cut++) {
    CHECK_FALSE(artz::player::inflateZlib(z.data(), cut, out, problem));
  }
}

TEST_CASE("frames.txt: settings, frames, defaults and mistakes") {
  CheckList list;
  std::string problem;
  REQUIRE(artz::player::parseCheckList("# made by HmiCraft\r\nclock 1768470060000\nstep 20\n"
                                     "device dp_center\ntheme night\nlocale de-DE\n\n"
                                     "frame home scr_home 1920 1080 1 90\n"
                                     "frame media-library scr_lib 800 480 1.5 0\n",
                                     list, problem));
  CHECK(list.clockMs == 1768470060000.0);
  CHECK(list.stepMs == 20);
  CHECK(list.device == "dp_center");
  CHECK(list.theme == "night");
  CHECK(list.locale == "de-DE");
  REQUIRE(list.frames.size() == 2);
  CHECK(list.frames[1].name == "media-library");
  CHECK(list.frames[1].density == 1.5);
  // Without limits: the default ones.
  REQUIRE(list.limits.size() == 2);
  CHECK(list.limits[0].step == 4);
  CHECK(list.limits[1].percent == doctest::Approx(0.2));

  CHECK_FALSE(artz::player::parseCheckList("frame a b 10 10 1 0\nfame x\n", list, problem));
  CHECK(problem == "frames.txt, line 2: unknown setting fame");
  CHECK_FALSE(artz::player::parseCheckList("frame ../x b 10 10 1 0\n", list, problem));
  CHECK(problem == "frames.txt, line 1: a frame's name has only letters, digits, - and _");
  CHECK_FALSE(artz::player::parseCheckList("frame a b 10 10 1 0\nframe a c 5 5 1 0\n", list, problem));
  CHECK(problem == "frames.txt, line 2: two frames are called a");
  CHECK_FALSE(artz::player::parseCheckList("limit 4\n", list, problem));
  CHECK_FALSE(artz::player::parseCheckList("clock 5\n", list, problem));
  CHECK(problem == "frames.txt lists no frames");
}

TEST_CASE("comparing pictures: within the limits, beyond them, and the difference picture") {
  CheckList list;
  std::string problem;
  REQUIRE(artz::player::parseCheckList("limit 4 2\nlimit 16 0.5\nframe a s 10 10 1 0\n", list,
                                     problem));
  std::vector<uint8_t> a(10 * 10 * 4, 100), b = a;
  auto same = artz::player::comparePictures(list, a.data(), b.data(), 100, nullptr);
  CHECK(same.pass);
  CHECK(same.most == 0);
  // One pixel of 100 (1 %) 10 apart: within 2 % beyond 4, and none beyond 16.
  b[0] = 110;
  auto small = artz::player::comparePictures(list, a.data(), b.data(), 100, nullptr);
  CHECK(small.pass);
  CHECK(small.most == 10);
  CHECK(small.percents[0] == doctest::Approx(1.0));
  CHECK(small.percents[1] == doctest::Approx(0.0));
  // The same pixel 40 apart: 1 % beyond 16 is more than 0.5 %.
  b[0] = 140;
  std::vector<uint8_t> difference;
  auto big = artz::player::comparePictures(list, a.data(), b.data(), 100, &difference);
  CHECK_FALSE(big.pass);
  REQUIRE(difference.size() == a.size());
  CHECK(difference[0] == 255);
  CHECK(difference[1] == 0);
  CHECK(difference[4] == difference[5]);
}
