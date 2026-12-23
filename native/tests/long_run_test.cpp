/**
 * What a display collects while it runs for hours: textures of screens that were left, fonts of
 * texts that change their size, gaps between the masks of moving shapes. The graphics functions
 * here draw nothing; they count the objects that are made and deleted.
 */
#include <doctest.h>

#include <algorithm>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "artz/render/renderer2d.h"
#include "artz/text/layout.h"
#include "masks.h"

using artz::render::Color;
using artz::render::Gl;
using artz::render::Node;
using artz::render::NodeType;
using artz::render::Paint;
using artz::render::Renderer2D;
using artz::text::Face;
using artz::text::FontLibrary;
using artz::text::FontSpec;
using artz::text::Typesetter;

namespace {

// ------------------------------------------------------------------ graphics

std::set<GLuint> textures;
std::set<GLuint> framebuffers;
GLuint nextName = 1;
/** The longest side of all textures made. */
GLsizei longest = 0;

void make(std::set<GLuint>& all, GLsizei n, GLuint* out) {
  for (GLsizei i = 0; i < n; i++) {
    out[i] = nextName++;
    all.insert(out[i]);
  }
}

void remove(std::set<GLuint>& all, GLsizei n, const GLuint* names) {
  for (GLsizei i = 0; i < n; i++) CHECK(all.erase(names[i]) == 1);
}

template <class R, class... A>
void nothing(R(GL_APIENTRY*& f)(A...)) {
  f = [](A...) -> R { return R(); };
}

/** Every function there is, doing nothing, but for those that the renderer needs an answer from. */
Gl counting() {
  textures.clear();
  framebuffers.clear();
  longest = 0;
  Gl gl;
#define X(name) nothing(gl.name);
  ARTZ_GL_FUNCTIONS(X)
#undef X
  gl.GenTextures = [](GLsizei n, GLuint* out) { make(textures, n, out); };
  gl.DeleteTextures = [](GLsizei n, const GLuint* names) { remove(textures, n, names); };
  gl.GenFramebuffers = [](GLsizei n, GLuint* out) { make(framebuffers, n, out); };
  gl.DeleteFramebuffers = [](GLsizei n, const GLuint* names) { remove(framebuffers, n, names); };
  gl.TexStorage2D = [](GLenum, GLsizei, GLenum, GLsizei width, GLsizei height) {
    longest = std::max({longest, width, height});
  };
  gl.CreateShader = [](GLenum) -> GLuint { return nextName++; };
  gl.CreateProgram = []() -> GLuint { return nextName++; };
  gl.GetShaderiv = [](GLuint, GLenum, GLint* out) { *out = 1; };
  gl.GetProgramiv = [](GLuint, GLenum, GLint* out) { *out = 1; };
  gl.GetIntegerv = [](GLenum what, GLint* out) { *out = what == GL_MAX_TEXTURE_SIZE ? 2048 : 0; };
  gl.CheckFramebufferStatus = [](GLenum) -> GLenum { return GL_FRAMEBUFFER_COMPLETE; };
  return gl;
}

// ------------------------------------------------------------------ fonts

void put(std::vector<uint8_t>& out, size_t at, uint32_t value, int bytes) {
  for (int i = 0; i < bytes; i++) {
    out[at + static_cast<size_t>(i)] = static_cast<uint8_t>(value >> (8 * (bytes - 1 - i)));
  }
}

uint32_t get(const std::vector<uint8_t>& in, size_t at, int bytes) {
  uint32_t v = 0;
  for (int i = 0; i < bytes; i++) v = v << 8 | in[at + static_cast<size_t>(i)];
  return v;
}

/** The small test font of the golden pictures, with an axis for the optical size, 14 to 32. */
std::vector<uint8_t> variableFont() {
  const std::filesystem::path file = std::filesystem::path(__FILE__).parent_path().parent_path()
                                         .parent_path() /
                                     "conformance/golden/_shared/fonts/HmcFallbackTest.ttf";
  std::ifstream in(file, std::ios::binary);
  const std::vector<uint8_t> font((std::istreambuf_iterator<char>(in)),
                                  std::istreambuf_iterator<char>());
  REQUIRE(font.size() > 12);

  std::vector<uint8_t> axis(36, 0);
  put(axis, 0, 1, 2);
  put(axis, 4, 16, 2);
  put(axis, 6, 2, 2);
  put(axis, 8, 1, 2);
  put(axis, 10, 20, 2);
  put(axis, 14, 8, 2);
  std::memcpy(axis.data() + 16, "opsz", 4);
  put(axis, 20, 14 << 16, 4);
  put(axis, 24, 14 << 16, 4);
  put(axis, 28, 32 << 16, 4);

  // One more entry in the list of tables, which is sorted by name: the tables move by its size.
  const size_t tables = get(font, 4, 2);
  const size_t listEnd = 12 + tables * 16;
  std::vector<uint8_t> out(font.begin(), font.begin() + 12);
  put(out, 4, static_cast<uint32_t>(tables + 1), 2);
  bool added = false;
  const auto entry = [&](const uint8_t* tag, uint32_t offset, uint32_t length) {
    const size_t at = out.size();
    out.resize(at + 16);
    std::memcpy(out.data() + at, tag, 4);
    put(out, at + 8, offset, 4);
    put(out, at + 12, length, 4);
  };
  const auto addAxis = [&] {
    entry(reinterpret_cast<const uint8_t*>("fvar"), static_cast<uint32_t>(font.size() + 16),
          static_cast<uint32_t>(axis.size()));
    added = true;
  };
  for (size_t i = 0; i < tables; i++) {
    const uint8_t* tag = font.data() + 12 + i * 16;
    if (!added && std::memcmp(tag, "fvar", 4) > 0) addAxis();
    entry(tag, get(font, 12 + i * 16 + 8, 4) + 16, get(font, 12 + i * 16 + 12, 4));
  }
  if (!added) addAxis();
  out.insert(out.end(), font.begin() + static_cast<std::ptrdiff_t>(listEnd), font.end());
  out.insert(out.end(), axis.begin(), axis.end());
  return out;
}

/** A square with every light effect, as a screen of its own. */
std::unique_ptr<Node> glowingScreen(double size) {
  auto screen = std::make_unique<Node>();
  auto ring = std::make_unique<Node>();
  ring->type = NodeType::kRect;
  ring->width = ring->height = size;
  ring->fill = Paint::solid(Color{1, 0, 0, 1});
  ring->glow = 20;
  auto soft = std::make_unique<Node>();
  soft->type = NodeType::kEllipse;
  soft->width = soft->height = size;
  soft->fill = Paint::solid(Color{0, 1, 0, 1});
  soft->blur = 8;
  soft->isolate = true;
  screen->add(std::move(ring));
  screen->add(std::move(soft));
  return screen;
}

}  // namespace

TEST_CASE("long run: the light effects of a screen that is left are given back") {
  const Gl gl = counting();
  FontLibrary fonts;
  std::string error;
  std::unique_ptr<Renderer2D> renderer = Renderer2D::create(gl, fonts, error);
  REQUIRE_MESSAGE(renderer != nullptr, error);
  auto top = std::make_unique<Node>();
  size_t first = 0;
  for (int i = 0; i < 2000; i++) {
    top->add(glowingScreen(i % 2 == 0 ? 120 : 200));
    renderer->draw(*top, {}, 640, 480, Color{});
    top->children.clear();
    top->touchEffects();
    renderer->draw(*top, {}, 640, 480, Color{});
    if (i == 20) first = textures.size();
    REQUIRE(textures.size() <= (i < 20 ? size_t{200} : first));
  }
  CHECK(textures.size() > 10);
  // Spare ones wait for a while: a screen that comes back finds them. Then they go.
  for (int i = 0; i < 700; i++) renderer->draw(*top, {}, 640, 480, Color{});
  CHECK(textures.size() < 5);
  CHECK(framebuffers.empty());
}

TEST_CASE("long run: an effect that is switched off gives its texture back") {
  const Gl gl = counting();
  FontLibrary fonts;
  std::string error;
  std::unique_ptr<Renderer2D> renderer = Renderer2D::create(gl, fonts, error);
  REQUIRE_MESSAGE(renderer != nullptr, error);
  auto top = glowingScreen(150);
  renderer->draw(*top, {}, 640, 480, Color{});
  CHECK(framebuffers.size() > 3);
  Node& ring = *top->children[0];
  Node& soft = *top->children[1];
  ring.glow = 0;
  ring.touchEffects();
  soft.blur = 0;
  soft.isolate = false;
  soft.touchEffects();
  for (int i = 0; i < 700; i++) renderer->draw(*top, {}, 640, 480, Color{});
  CHECK(framebuffers.empty());
}

TEST_CASE("the light effects of large and thin shapes fit into the largest texture") {
  const Gl gl = counting();
  FontLibrary fonts;
  std::string error;
  std::unique_ptr<Renderer2D> renderer = Renderer2D::create(gl, fonts, error);
  REQUIRE_MESSAGE(renderer != nullptr, error);
  auto top = glowingScreen(150);
  Node& ring = *top->children[0];
  Node& soft = *top->children[1];
  for (double softness = 1; softness < 1000; softness *= 1.3) {
    for (double w = 5; w < 6000; w *= 1.7) {
      for (double h = 5; h < 6000; h *= 1.7) {
        ring.width = soft.width = w;
        ring.height = soft.height = h;
        ring.glow = soft.blur = softness;
        for (Node* n : {&ring, &soft}) {
          n->touchDrawing();
          n->touchEffects();
        }
        renderer->draw(*top, {}, 640, 480, Color{});
      }
    }
  }
  CHECK(longest > 2000);
  CHECK(longest <= 2048);
}

TEST_CASE("long run: the renderer leaves no texture behind, whoever goes first") {
  const Gl gl = counting();
  FontLibrary fonts;
  std::string error;
  std::unique_ptr<Renderer2D> renderer = Renderer2D::create(gl, fonts, error);
  REQUIRE_MESSAGE(renderer != nullptr, error);
  auto top = glowingScreen(150);
  renderer->draw(*top, {}, 640, 480, Color{});
  top.reset();
  renderer.reset();
  CHECK(textures.empty());
  CHECK(framebuffers.empty());

  // Nodes that outlive it have nothing to give back any more.
  renderer = Renderer2D::create(gl, fonts, error);
  top = glowingScreen(150);
  renderer->draw(*top, {}, 640, 480, Color{});
  renderer.reset();
  top.reset();
}

TEST_CASE("long run: a text that changes its size in every frame does not collect fonts") {
  const std::vector<uint8_t> bytes = variableFont();
  FontLibrary fonts;
  REQUIRE(fonts.add("Test", bytes.data(), bytes.size()));
  Typesetter type(fonts);
  FontSpec spec;
  spec.family = "Test";
  spec.size = 20;
  const artz::text::Line shown = type.shape(spec, "A");
  REQUIRE(shown.glyphs.size() == 1);
  REQUIRE(shown.faces.size() == 1);
  CHECK(shown.glyphs[0].face == shown.faces[0].get());
  const uint32_t id = shown.faces[0]->id();

  spec.size = 21;
  type.width(spec, "A");
  CHECK(fonts.faceCount() == 2);  // the axis is there: another size is another face
  for (int i = 0; i < 5000; i++) {
    spec.size = 14 + 18.0 * i / 5000;
    CHECK(type.width(spec, "A") > 0);
  }
  CHECK(fonts.faceCount() <= 130);

  // What a text on the screen holds is still the same face.
  spec.size = 20;
  CHECK(fonts.faces(spec).at(0)->id() == id);
  CHECK(shown.faces[0]->hasGlyph(U'A'));
}

TEST_CASE("long run: a font may be held longer than its library") {
  const std::vector<uint8_t> bytes = variableFont();
  std::shared_ptr<const Face> held;
  {
    FontLibrary fonts;
    REQUIRE(fonts.add("Test", bytes.data(), bytes.size()));
    FontSpec spec;
    spec.family = "Test";
    held = fonts.faces(spec).at(0);
  }
  CHECK(held->hasGlyph(U'A'));
  held.reset();
}

TEST_CASE("long run: masks that change their size all the time never fill the texture") {
  const Gl gl = counting();
  artz::render::MaskSheet sheet(gl);
  constexpr size_t kShapes = 60;
  std::vector<artz::render::MaskParts> shown(kShapes);
  std::vector<uint32_t> epochs(kShapes, 0);
  uint32_t random = 1;
  int lost = 0;
  for (int frame = 0; frame < 20000; frame++) {
    sheet.beginFrame();
    for (size_t i = 0; i < kShapes; i++) {
      // Some of them move; after a new start all are made again.
      random = random * 1664525u + 1013904223u;
      if (epochs[i] == sheet.epoch() && random % 8 != 0) {
        sheet.use(shown[i]);
        continue;
      }
      if (epochs[i] == sheet.epoch()) sheet.release(shown[i]);
      artz::render::Mask mask;
      mask.width = 10 + static_cast<int>((random >> 8) % 118);
      mask.height = 10 + static_cast<int>((random >> 16) % 118);
      mask.pixels.assign(static_cast<size_t>(mask.width) * static_cast<size_t>(mask.height), 128);
      sheet.add(mask, shown[i]);
      epochs[i] = sheet.epoch();
      if (shown[i].size() != 1) lost++;
      sheet.use(shown[i]);
    }
    sheet.upload();
  }
  CHECK(lost == 0);
  // Starting again takes time: it is rare.
  CHECK(sheet.epoch() < 200);
}
