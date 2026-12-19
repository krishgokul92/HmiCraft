/**
 * Proof that the live tree of the editor (`artz::host::Drawing`) draws what the recordings show.
 *
 *   proof_drawing <changes> <recording.hcr>...
 *
 * Each recording is given to a `Drawing` as the logic gives it: the assets, then every node
 * created, changed, given its children and made the root. Its picture must be the one of the proof
 * player, pixel for pixel. Then the tree is shaken `changes` times: subtrees are taken out and put
 * back or moved, nodes removed and made again, props taken away and sent again, nodes hidden and
 * shown, the root swapped. After each shake, once everything is back, the picture must be the same
 * again. Built with `--sanitize` it also stops at the first wrong use of memory.
 */
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <string>
#include <vector>

#include "common/player.h"
#include "common/scene_loader.h"
#include "gl_window.h"
#include "artz/host/drawing.h"
#include "artz/picture.h"

using artz::host::Json;
using artz::render::Gl;

namespace {

Json number(double v) {
  Json j;
  j.kind = Json::kNumber;
  j.number = v;
  return j;
}

Json text(const std::string& s) {
  Json j;
  j.kind = Json::kString;
  j.string = s;
  return j;
}

Json list(std::vector<Json> items) {
  Json j;
  j.kind = Json::kList;
  j.list = std::move(items);
  return j;
}

Json object(std::vector<std::pair<std::string, Json>> fields) {
  Json j;
  j.kind = Json::kObject;
  j.object = std::move(fields);
  return j;
}

std::string plain(artz::Text t) {
  std::string out;
  for (uint32_t i = 0; i < t.length(); i++) out += static_cast<char>(t[i]);
  return out;
}

/** A text among the settings of an asset. */
std::string setting(const artz::Package& package, const artz::PackageAsset& asset, const char* name) {
  artz::PackedCursor at = asset.settings;
  if (at.tag() != artz::PackedTag::kObject) return "";
  for (uint32_t n = at.number(); n > 0; n--) {
    const bool wanted = plain(package.text(at.number())) == name;
    artz::PackedCursor value = at;
    at.skipValue();
    if (wanted && value.tag() == artz::PackedTag::kText) return plain(package.text(value.number()));
  }
  return "";
}

/** Gives the drawing every asset of the recording's package, as the editor would load them. */
void loadAssets(artz::host::Drawing& d, const artz::Package& package) {
  std::string defaultFamily;
  for (uint32_t i = 0; i < package.assetCount(); i++) {
    const artz::PackageAsset& a = package.asset(i);
    if (a.sectionCount == 0) continue;
    const std::string id = plain(package.text(a.id));
    std::vector<artz::host::Section> sections;
    artz::PackedCursor at = a.sections;
    for (uint32_t k = 0; k < a.sectionCount; k++) {
      const artz::SectionKind kind = a.kind == artz::AssetKind::kModel && k == 0 ? artz::SectionKind::kModel
                                   : a.kind == artz::AssetKind::kEnvironment ? artz::SectionKind::kLight
                                   : a.kind == artz::AssetKind::kFont        ? artz::SectionKind::kFont
                                                                           : artz::SectionKind::kPicture;
      const artz::PackageSection& s = package.section(kind, at.number());
      sections.emplace_back(s.bytes, s.size);
    }
    const artz::host::Section& first = sections.front();
    switch (a.kind) {
      case artz::AssetKind::kFont: {
        const std::string family = setting(package, a, "family");
        d.addFont(family, setting(package, a, "style") == "italic", first.data(), first.size());
        defaultFamily = family;
        break;
      }
      case artz::AssetKind::kImage: {
        double w = 0, h = 0;
        proof::naturalSize(package, a, w, h);
        d.addPicture(id, first.data(), first.size(), w, h);
        break;
      }
      case artz::AssetKind::kModel:
        d.addModel(id, std::move(sections));
        break;
      case artz::AssetKind::kEnvironment:
        d.addEnvironment(id, first.data(), first.size());
        break;
      default:
        break;
    }
  }
  // The built-in font comes last, as in the proof player.
  d.setDefaultFamily(defaultFamily);
  // The recordings are made in the mode of the editor, which shows what is missing.
  d.showMissingImages(true);
}

/** One node of the recording. */
struct Recorded {
  double id = 0;
  std::string type;
  Json update;
  std::vector<double> children;
  double parent = -1;
};

std::vector<Recorded> nodesOf(const Json& root) {
  std::vector<Recorded> out;
  for (const Json& v : root["nodes"].list) {
    Recorded r;
    r.id = v["id"].num(-1);
    r.type = v["type"].str();
    std::vector<std::pair<std::string, Json>> fields;
    for (const char* key :
         {"props", "size", "transform", "visible", "label", "transform3d", "viewport", "clips"}) {
      if (v.has(key)) fields.emplace_back(key, v[key]);
    }
    r.update = object(std::move(fields));
    for (const Json& c : v["children"].list) r.children.push_back(c.num(-1));
    out.push_back(std::move(r));
  }
  for (Recorded& r : out) {
    for (const Recorded& p : out) {
      if (std::find(p.children.begin(), p.children.end(), r.id) != p.children.end()) r.parent = p.id;
    }
  }
  return out;
}

Json childrenList(const std::vector<double>& ids) {
  std::vector<Json> items;
  for (const double id : ids) items.push_back(number(id));
  return list(std::move(items));
}

Json createAll(const std::vector<Recorded>& nodes, double root) {
  std::vector<Json> changes;
  for (const Recorded& n : nodes) {
    changes.push_back(list({number(0), number(n.id), text(n.type)}));
    changes.push_back(list({number(1), number(n.id), n.update}));
  }
  for (const Recorded& n : nodes) {
    if (!n.children.empty()) {
      changes.push_back(list({number(2), number(n.id), childrenList(n.children)}));
    }
  }
  changes.push_back(list({number(4), number(root)}));
  return list(std::move(changes));
}

/** The picture of a drawing as the proof player makes it: screen px, the top row first. */
std::vector<uint8_t> picture(const Gl& gl, artz::host::Drawing& d, const proof::Scene& scene,
                             const std::vector<int64_t>& viewports) {
  const double resolution = scene.resolution;
  const int w = static_cast<int>(std::lround(scene.width * resolution));
  const int h = static_cast<int>(std::lround(scene.height * resolution));
  GLuint texture = 0, framebuffer = 0;
  gl.GenTextures(1, &texture);
  gl.BindTexture(GL_TEXTURE_2D, texture);
  gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, w, h);
  gl.GenFramebuffers(1, &framebuffer);
  gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
  gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
  d.draw(w, h, resolution, viewports, framebuffer);
  std::vector<uint8_t> rows(static_cast<size_t>(w) * static_cast<size_t>(h) * 4);
  gl.PixelStorei(GL_PACK_ALIGNMENT, 1);
  gl.ReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, rows.data());
  gl.DeleteFramebuffers(1, &framebuffer);
  gl.DeleteTextures(1, &texture);
  std::vector<uint8_t> out;
  const auto from = [](int at, int size, int there) {
    return std::min(there - 1, static_cast<int>((at + 0.5) * there / size));
  };
  for (int y = 0; y < scene.height; y++) {
    const int row = h - 1 - from(y, scene.height, h);
    for (int x = 0; x < scene.width; x++) {
      const size_t at = (static_cast<size_t>(row) * static_cast<size_t>(w) +
                         static_cast<size_t>(from(x, scene.width, w))) * 4;
      out.insert(out.end(), rows.begin() + static_cast<std::ptrdiff_t>(at),
                 rows.begin() + static_cast<std::ptrdiff_t>(at + 4));
    }
  }
  return out;
}

int apart(const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
  if (a.size() != b.size()) return 255;
  int most = 0;
  for (size_t i = 0; i < a.size(); i++) most = std::max(most, std::abs(int{a[i]} - int{b[i]}));
  return most;
}

/** Shakes the tree and puts it back. */
class Shaker {
 public:
  Shaker(uint32_t seed, const std::vector<Recorded>& nodes, double root)
      : random_(seed), nodes_(nodes), root_(root) {}

  /** The changes that shake, and those that put everything back. */
  void make(std::vector<Json>& shake, std::vector<Json>& back) {
    const Recorded& n = nodes_[below(nodes_.size())];
    const Recorded* parent = find(n.parent);
    switch (below(6)) {
      case 0:  // out of its parent, and back
        if (parent == nullptr) break;
        shake.push_back(list({number(2), number(parent->id), childrenList(without(*parent, n.id))}));
        back.push_back(list({number(2), number(parent->id), childrenList(parent->children)}));
        break;
      case 1: {  // to another parent of the same kind, and back
        const Recorded& other = nodes_[below(nodes_.size())];
        if (parent == nullptr || other.id == n.id || other.type != parent->type ||
            other.type == "viewport3d" || below_(other.id, n.id)) {
          break;
        }
        std::vector<double> more = other.children;
        more.push_back(n.id);
        shake.push_back(list({number(2), number(parent->id), childrenList(without(*parent, n.id))}));
        shake.push_back(list({number(2), number(other.id), childrenList(more)}));
        back.push_back(list({number(2), number(other.id), childrenList(other.children)}));
        back.push_back(list({number(2), number(parent->id), childrenList(parent->children)}));
        break;
      }
      case 2:  // removed and made again
        if (!n.children.empty() || n.id == root_) break;
        shake.push_back(list({number(3), number(n.id)}));
        back.push_back(list({number(0), number(n.id), text(n.type)}));
        back.push_back(list({number(1), number(n.id), n.update}));
        if (parent != nullptr) {
          back.push_back(list({number(2), number(parent->id), childrenList(parent->children)}));
        }
        break;
      case 3: {  // a prop taken away, and sent again
        const Json& props = n.update["props"];
        if (props.object.empty()) break;
        const auto& [key, value] = props.object[below(props.object.size())];
        Json gone;
        gone.kind = Json::kAbsent;
        shake.push_back(list({number(1), number(n.id), object({{"props", object({{key, gone}})}})}));
        back.push_back(list({number(1), number(n.id), object({{"props", object({{key, value}})}})}));
        break;
      }
      case 4: {  // hidden and shown
        Json no;
        no.kind = Json::kBool;
        Json yes = no;
        yes.boolean = n.update["visible"].flag(true);
        shake.push_back(list({number(1), number(n.id), object({{"visible", no}})}));
        back.push_back(list({number(1), number(n.id), object({{"visible", yes}})}));
        break;
      }
      default:  // another root for a while
        if (n.type == "viewport3d" || n.type == "scene" || find(n.parent) == nullptr) break;
        shake.push_back(list({number(4), number(-1)}));
        back.push_back(list({number(4), number(root_)}));
        break;
    }
  }

 private:
  uint32_t below(size_t n) { return static_cast<uint32_t>(random_() % std::max<size_t>(n, 1)); }

  const Recorded* find(double id) const {
    for (const Recorded& r : nodes_) {
      if (r.id == id) return &r;
    }
    return nullptr;
  }

  /** Whether `id` lies below `top` (moving `top` there would make a loop). */
  bool below_(double id, double top) const {
    for (const Recorded* r = find(id); r != nullptr; r = find(r->parent)) {
      if (r->id == top) return true;
    }
    return false;
  }

  static std::vector<double> without(const Recorded& parent, double id) {
    std::vector<double> out;
    for (const double c : parent.children) {
      if (c != id) out.push_back(c);
    }
    return out;
  }

  std::mt19937 random_;
  const std::vector<Recorded>& nodes_;
  double root_;
};

}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  std::string error;
  const auto window = artz::platform::GlWindow::create(L"HmiCraft", 64, 64, false, error);
  if (!window) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  const Gl& gl = window->gl();
  const int changes = std::atoi(argv[1]);
  int compared = 0, wrong = 0;
  for (int file = 2; file < argc; file++) {
    const std::vector<uint8_t> recording = proof::readFile(argv[file]);
    proof::Player player(gl);
    if (!player.open(recording, error)) {
      std::fprintf(stderr, "%s: %s\n", argv[file], error.c_str());
      return 1;
    }
    const std::vector<uint8_t> expected = player.picture();
    const proof::Scene& scene = player.scene();
    const Json& root = scene.recording.root;
    const std::vector<Recorded> nodes = nodesOf(root);
    std::vector<int64_t> viewports;
    for (const Recorded& n : nodes) {
      if (n.type == "viewport3d") viewports.push_back(static_cast<int64_t>(n.id));
    }

    auto drawing = artz::host::Drawing::create(gl, error);
    if (drawing == nullptr) {
      std::fprintf(stderr, "%s\n", error.c_str());
      return 1;
    }
    loadAssets(*drawing, scene.package);
    drawing->setView(1, 0, 0);
    drawing->setPasteboard(scene.background, false, 0, 0, {});
    drawing->apply(createAll(nodes, root["root"].num(-1)));
    const auto check = [&](const char* what, int step) {
      compared++;
      const int most = apart(expected, picture(gl, *drawing, scene, viewports));
      if (most == 0) return true;
      wrong++;
      std::printf("%s, %s %d: %d of 255 steps apart\n", argv[file], what, step, most);
      return false;
    };
    if (!check("as recorded", 0)) continue;
    for (int step = 1; step <= changes; step++) {
      std::vector<Json> shake, back;
      Shaker(static_cast<uint32_t>(file) * 7919u + static_cast<uint32_t>(step), nodes,
             root["root"].num(-1))
          .make(shake, back);
      if (shake.empty()) continue;
      drawing->apply(list(shake));
      picture(gl, *drawing, scene, viewports);
      drawing->apply(list(back));
      if (!check("after shake", step)) break;
    }
    // Everything removed, in an order that does not care for parents, and made again.
    std::vector<Json> gone;
    for (const Recorded& n : nodes) gone.push_back(list({number(3), number(n.id)}));
    drawing->apply(list(gone));
    picture(gl, *drawing, scene, viewports);
    drawing->apply(createAll(nodes, root["root"].num(-1)));
    check("made again", 0);
    // The graphics context lost and back.
    drawing->lose();
    if (!drawing->restore(error)) {
      std::printf("%s: restore: %s\n", argv[file], error.c_str());
      wrong++;
    } else {
      check("after a lost context", 0);
    }
    if (const GLenum e = gl.GetError()) {
      std::printf("%s: OpenGL error 0x%x\n", argv[file], e);
      wrong++;
    }
  }
  std::printf("%d recordings, %d pictures compared, %d wrong\n", argc - 2, compared, wrong);
  return wrong == 0 ? 0 : 1;
}
