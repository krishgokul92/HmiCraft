/**
 * Proof that what the 2D renderer keeps between frames is right.
 *
 *   proof_render_random <recording.hcr> <count> [<first> [<out folder>]]
 *
 * Each number makes a random screen with every kind of node and changes it many times, as bindings
 * and animations do. After some of the changes the same screen is drawn by a new renderer that
 * knows nothing of the past: both pictures must be the same. The fonts and pictures are those of
 * the recording's project. With a folder, the last picture of each number is written there.
 */
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <string>
#include <vector>

#include "common/scene_loader.h"
#include "gl_window.h"
#include "artz/picture.h"
#include "artz/render/renderer2d.h"

using namespace artz::render;

namespace {

constexpr int kWidth = 480;
constexpr int kHeight = 320;
/** Textures of effects keep their size for a while, so their texels may lie elsewhere. */
constexpr int kMostSteps = 3;

struct PictureInfo {
  const artz::PackageSection* section;
  double width, height;
};

class Maker {
 public:
  Maker(uint32_t seed, const std::vector<PictureInfo>& pictures)
      : random_(seed), pictures_(pictures) {}

  double between(double a, double b) { return a + (b - a) * (random_() / 4294967296.0); }
  int below(int n) { return static_cast<int>(random_() % static_cast<uint32_t>(n)); }
  bool chance(int percent) { return below(100) < percent; }

  Color color() {
    const auto part = [&] { return static_cast<float>(below(256)) / 255.0f; };
    return {part(), part(), part(), chance(70) ? 1.0f : part()};
  }

  Paint paint(bool maybeNone = true) {
    Paint p;
    const int kind = below(maybeNone ? 10 : 8);
    if (kind >= 8) return p;
    if (kind < 4) return Paint::solid(color());
    p.kind = kind < 6 ? Paint::Kind::kLinear : kind == 6 ? Paint::Kind::kRadial : Paint::Kind::kConic;
    p.angle = between(0, 360);
    p.centerX = between(0, 1);
    p.centerY = between(0, 1);
    p.radius = between(0.1, 1);
    const int stops = 2 + below(3);
    for (int i = 0; i < stops; i++) {
      p.stops.push_back({static_cast<float>(i) / static_cast<float>(stops - 1), color()});
    }
    return p;
  }

  void place(Node& n) {
    const double angle = chance(30) ? between(0, 6.28) : 0;
    const double sx = chance(20) ? between(0.4, 2) : 1;
    const double sy = chance(20) ? between(0.4, 2) : sx;
    const bool onScreen = n.parent == nullptr || n.parent->parent == nullptr;
    double x = onScreen ? between(-40, kWidth - 60) : between(-20, 120);
    double y = onScreen ? between(-30, kHeight - 40) : between(-20, 80);
    if (chance(60)) {
      x = std::round(x);
      y = std::round(y);
    }
    n.transform = {std::cos(angle) * sx, std::sin(angle) * sx, -std::sin(angle) * sy,
                   std::cos(angle) * sy, x, y};
  }

  void looks(Node& n) {
    n.fill = paint();
    n.stroke = chance(50) ? paint() : Paint{};
    n.strokeWidth = chance(50) ? between(0, 12) : 0;
    n.strokeAlign = static_cast<StrokeAlign>(below(3));
    n.join = static_cast<Join>(below(3));
    n.cap = static_cast<Cap>(below(3));
    for (double& c : n.corners) c = chance(50) ? between(0, 40) : 0;
    n.shadow = {};
    if (n.type == NodeType::kRect && chance(40)) {
      n.shadow = {color(), between(-10, 10), between(-10, 10), between(0, 30), between(-5, 8)};
    }
    if (n.type == NodeType::kArc) {
      n.startAngle = between(-360, 360);
      n.endAngle = between(-360, 360);
      n.thickness = between(0, 40);
    }
    if (n.type == NodeType::kPath) {
      n.path.clear();
      const int points = 2 + below(6);
      for (int i = 0; i < points; i++) {
        PathCommand c;
        c.op = i == 0 ? PathCommand::kMove
                      : static_cast<PathCommand::Op>(PathCommand::kLine + below(3));
        for (double* v : {&c.x, &c.y, &c.x1, &c.y1, &c.x2, &c.y2}) *v = between(0, 100);
        n.path.push_back(c);
      }
      if (chance(50)) n.path.push_back({PathCommand::kClose, 0, 0, 0, 0, 0, 0});
      n.viewBox = {0, 0, 100, 100};
      n.trimStart = chance(30) ? between(0, 0.5) : 0;
      n.trimEnd = chance(30) ? between(0.5, 1) : 1;
    }
    if (n.type == NodeType::kText || n.type == NodeType::kPlaceholder) {
      static const char* const texts[] = {"120", "km/h", "Wheel \xC3\x84\xC3\x96 fjord, 47.5 %",
                                          "Navigation to the next charging station in 12 minutes"};
      n.content = texts[below(4)];
      n.text.font.size = between(8, 60);
      n.text.font.weight = 100 + 100 * below(9);
      n.text.font.italic = chance(20);
      n.text.font.tabular = chance(30);
      n.text.font.letterSpacing = chance(20) ? between(-1, 4) : 0;
      n.text.overflow = static_cast<artz::text::Overflow>(below(4));
      n.alignH = static_cast<Align>(below(3));
      n.alignV = static_cast<Align>(below(3));
    }
    if (n.type == NodeType::kImage) {
      n.missing = pictures_.empty() || chance(10);
      if (!n.missing) {
        const size_t i = static_cast<size_t>(below(static_cast<int>(pictures_.size())));
        n.picture = static_cast<uint32_t>(i) + 1;
        n.naturalWidth = pictures_[i].width;
        n.naturalHeight = pictures_[i].height;
      }
      n.fit = static_cast<Fit>(below(4));
      n.smooth = chance(70);
      n.tint = chance(50) ? Color{1, 1, 1, 1} : color();
      n.nineSlice = chance(30);
      for (double& s : n.slices) s = between(0, 20);
    }
  }

  void light(Node& n) {
    n.glow = chance(15) ? between(1, 60) : 0;
    n.glowStrength = between(0.2, 3);
    n.hasGlowColor = chance(50);
    n.glowColor = color();
    n.blur = chance(8) ? between(0.5, 30) : 0;
  }

  void seen(Node& n) {
    n.opacity = chance(75) ? 1 : between(0.2, 1);
    n.visible = !chance(5);
    n.blend = chance(80) ? Blend::kNormal : static_cast<Blend>(below(4));
    n.isolate = chance(15);
  }

  std::unique_ptr<Node> node(Node* parent, int depth) {
    auto n = std::make_unique<Node>();
    n->parent = parent;
    static constexpr NodeType kTypes[] = {NodeType::kRect, NodeType::kEllipse, NodeType::kArc,
                                          NodeType::kPath, NodeType::kText,    NodeType::kImage,
                                          NodeType::kRect, NodeType::kText,    NodeType::kPlaceholder};
    n->type = depth > 0 && chance(60) ? NodeType::kGroup : kTypes[below(9)];
    size(*n);
    place(*n);
    looks(*n);
    light(*n);
    seen(*n);
    n->clip = chance(60);
    if (n->type == NodeType::kGroup) {
      for (int i = 1 + below(4); i > 0; i--) n->add(node(n.get(), depth - 1));
    }
    return n;
  }

  void size(Node& n) {
    n.width = between(0, 220);
    n.height = between(0, 160);
  }

 private:
  std::mt19937 random_;
  const std::vector<PictureInfo>& pictures_;
};

/** The same node, without anything a renderer keeps. */
std::unique_ptr<Node> copy(const Node& n) {
  auto out = std::make_unique<Node>();
  Node& o = *out;
  o.type = n.type;
  o.transform = n.transform;
  o.width = n.width;
  o.height = n.height;
  o.visible = n.visible;
  o.opacity = n.opacity;
  o.blend = n.blend;
  o.isolate = n.isolate;
  o.fill = n.fill;
  o.stroke = n.stroke;
  o.strokeWidth = n.strokeWidth;
  o.strokeAlign = n.strokeAlign;
  o.corners = n.corners;
  o.clip = n.clip;
  o.shadow = n.shadow;
  o.startAngle = n.startAngle;
  o.endAngle = n.endAngle;
  o.thickness = n.thickness;
  o.cap = n.cap;
  o.path = n.path;
  o.viewBox = n.viewBox;
  o.trimStart = n.trimStart;
  o.trimEnd = n.trimEnd;
  o.join = n.join;
  o.text = n.text;
  o.content = n.content;
  o.alignH = n.alignH;
  o.alignV = n.alignV;
  o.picture = n.picture;
  o.missing = n.missing;
  o.naturalWidth = n.naturalWidth;
  o.naturalHeight = n.naturalHeight;
  o.fit = n.fit;
  o.tint = n.tint;
  o.smooth = n.smooth;
  o.nineSlice = n.nineSlice;
  o.slices = n.slices;
  o.glow = n.glow;
  o.glowStrength = n.glowStrength;
  o.blur = n.blur;
  o.hasGlowColor = n.hasGlowColor;
  o.glowColor = n.glowColor;
  for (const auto& c : n.children) o.add(copy(*c));
  return out;
}

void collect(Node& n, std::vector<Node*>& out) {
  out.push_back(&n);
  for (const auto& c : n.children) collect(*c, out);
}

void change(Node& root, Maker& make) {
  std::vector<Node*> all;
  collect(root, all);
  Node& n = *all[static_cast<size_t>(make.below(static_cast<int>(all.size())))];
  switch (make.below(6)) {
    case 0:
      make.place(n);
      n.touchPlace();
      break;
    case 1:
      make.seen(n);
      n.touchEffects();
      break;
    case 2:
      n.opacity = make.between(0.1, 1);
      n.touchPlace();
      break;
    case 3:
      make.light(n);
      n.touchEffects();
      break;
    case 4:
      make.size(n);
      n.touchDrawing();
      break;
    default:
      make.looks(n);
      n.touchDrawing();
      break;
  }
}

class Screen {
 public:
  Screen(const Gl& gl) : gl_(gl) {
    gl.GenTextures(1, &texture_);
    gl.BindTexture(GL_TEXTURE_2D, texture_);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, kWidth, kHeight);
    gl.GenFramebuffers(1, &framebuffer_);
    gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer_);
    gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture_, 0);
  }
  void draw(Renderer2D& renderer, Node& root, std::vector<uint8_t>& out) {
    renderer.draw(root, Matrix{}, kWidth, kHeight, {0.1f, 0.12f, 0.15f, 1}, framebuffer_);
    out.resize(static_cast<size_t>(kWidth) * kHeight * 4);
    gl_.BindFramebuffer(GL_FRAMEBUFFER, framebuffer_);
    gl_.PixelStorei(GL_PACK_ALIGNMENT, 1);
    gl_.ReadPixels(0, 0, kWidth, kHeight, GL_RGBA, GL_UNSIGNED_BYTE, out.data());
  }

 private:
  const Gl& gl_;
  GLuint texture_ = 0, framebuffer_ = 0;
};

std::unique_ptr<Renderer2D> create(const Gl& gl, artz::text::FontLibrary& fonts,
                                   const std::vector<PictureInfo>& pictures) {
  std::string error;
  auto r = Renderer2D::create(gl, fonts, error);
  if (r == nullptr) {
    std::fprintf(stderr, "%s\n", error.c_str());
    std::exit(1);
  }
  for (const PictureInfo& p : pictures) r->addPicture(p.section->bytes, p.section->size);
  return r;
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  std::string error;
  const auto scene = proof::loadScene(proof::readFile(argv[1]), error);
  if (!scene) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  const auto window = artz::platform::GlWindow::create(L"HmiCraft", 64, 64, false, error);
  if (!window) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  const Gl& gl = window->gl();
  std::vector<PictureInfo> pictures;
  const artz::Package& package = scene->package;
  for (uint32_t i = 0; i < package.sectionCount(artz::SectionKind::kPicture); i++) {
    const artz::PackageSection& s = package.section(artz::SectionKind::kPicture, i);
    artz::Picture info;
    if (artz::readPicture(s.bytes, s.size, info) != artz::PictureLoad::kOk) return 1;
    pictures.push_back({&s, double(info.originalWidth), double(info.originalHeight)});
  }

  const int count = std::atoi(argv[2]);
  const int first = argc > 3 ? std::atoi(argv[3]) : 0;
  Screen screen(gl);
  std::vector<uint8_t> kept, fresh;
  int wrong = 0;
  int compared = 0;
  int largest = 0;
  // One renderer for all: what it keeps of one screen must not disturb the next.
  const auto renderer = create(gl, scene->fonts, pictures);
  for (int seed = first; seed < first + count; seed++) {
    Maker make(static_cast<uint32_t>(seed), pictures);
    Node root;
    root.width = kWidth;
    root.height = kHeight;
    for (int i = 6 + make.below(8); i > 0; i--) root.add(make.node(&root, 5));
    bool same = true;
    for (int step = 0; step < 12 && same; step++) {
      for (int i = make.below(4); i > 0; i--) change(root, make);
      screen.draw(*renderer, root, kept);
      if (step % 4 != 3) continue;
      const auto other = copy(root);
      screen.draw(*create(gl, scene->fonts, pictures), *other, fresh);
      compared++;
      int most = 0;
      for (size_t i = 0; i < kept.size(); i++) {
        most = std::max(most, std::abs(int{kept[i]} - int{fresh[i]}));
      }
      largest = std::max(largest, most);
      if (most > kMostSteps) {
        same = false;
        wrong++;
        std::printf("number %d, step %d: %d of 255 steps apart\n", seed, step, most);
      }
    }
    if (const GLenum e = gl.GetError()) {
      std::printf("number %d: OpenGL error 0x%x\n", seed, e);
      wrong++;
    }
    if (argc > 4) {
      for (const auto& [name, pixels] :
           {std::pair<const char*, const std::vector<uint8_t>&>{"kept", kept}, {"fresh", fresh}}) {
        if (name[0] == 'f' && same) continue;
        const std::string path =
            std::string(argv[4]) + "/random" + std::to_string(seed) + "." + name + ".rgba";
        if (std::FILE* f = std::fopen(path.c_str(), "wb")) {
          const int32_t size[2] = {kWidth, kHeight};
          std::fwrite(size, 4, 2, f);
          std::fwrite(pixels.data(), 1, pixels.size(), f);
          std::fclose(f);
        }
      }
    }
  }
  std::printf("%d screens, %d pictures compared, %d wrong, largest difference %d of 255 steps\n",
              count, compared, wrong, largest);
  return wrong == 0 ? 0 : 1;
}
