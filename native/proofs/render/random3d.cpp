/**
 * Proof that what the 3D renderer keeps between frames is right.
 *
 *   proof_render_random3d <changes> <recording.hcr>...
 *
 * Changes the scenes of each recording many times, as bindings and animations do. After each
 * change the same scenes are also drawn by a renderer that has to draw everything again, and after
 * every tenth by a new one that knows nothing of the past: all pictures must be the same.
 */
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <string>
#include <vector>

#include "common/player.h"
#include "gl_window.h"

using namespace artz::render;

namespace {

class Changer {
 public:
  explicit Changer(uint32_t seed) : random_(seed) {}

  void change(proof::Scene& scene) {
    if (scene.viewports.empty()) return;
    auto& v = *scene.viewports[below(scene.viewports.size())];
    if (below(4) == 0) {
      view(v);
      return;
    }
    std::vector<Node3D*> nodes;
    gather(*v.view.scene, nodes);
    Node3D& n = *nodes[below(nodes.size())];
    switch (below(8)) {
      case 0: n.visible = below(4) != 0; break;
      case 1: n.scale = {between(0.6, 1.4), between(0.6, 1.4), between(0.6, 1.4)}; break;
      case 2: n.position[below(3)] += between(-0.5, 0.5); break;
      case 3: n.rotation[below(3)] += between(-40, 40); break;
      default: own(n); break;
    }
    n.touch();
  }

 private:
  uint32_t below(size_t n) { return static_cast<uint32_t>(random_() % n); }
  double between(double a, double b) { return a + (b - a) * (random_() / 4294967296.0); }
  Color color() {
    const auto part = [&] { return static_cast<float>(between(0, 1)); };
    return {part(), part(), part(), 1};
  }

  static void gather(Node3D& n, std::vector<Node3D*>& out) {
    out.push_back(&n);
    for (const auto& c : n.children) gather(*c, out);
  }

  void view(proof::Scene::Viewport& v) {
    View3D& o = v.view;
    switch (below(8)) {
      case 0: o.transparent = !o.transparent; break;
      case 1: o.antialias = !o.antialias; break;
      case 2: o.toneMapping = static_cast<ToneMapping>(below(4)); break;
      case 3: o.exposure = between(0.5, 2); break;
      case 4: o.bloom = {below(2) == 0 ? 0 : between(0.3, 1.5), between(0, 1), between(0.4, 1.1)}; break;
      case 5: o.grid = !o.grid; break;
      case 6: o.axes = !o.axes; break;
      default:
        v.renderScale = between(0.3, 1.6);
        break;
    }
    o.changed = true;
  }

  void own(Node3D& n) {
    switch (n.type) {
      case Node3DType::kScene:
        switch (below(5)) {
          case 0: n.background = static_cast<SceneBackground>(below(3)); break;
          case 1: n.backgroundBlur = between(0, 1); break;
          case 2: n.environmentRotation = between(-180, 180); break;
          case 3: n.shadowCatcher = below(3) == 0 ? 0 : between(0.2, 1); break;
          default: n.environmentIntensity = between(0.2, 2); break;
        }
        break;
      case Node3DType::kModel: model(n); break;
      case Node3DType::kCamera:
        if (below(4) == 0) n.orthographic = !n.orthographic;
        n.fov = between(20, 80);
        n.orthoHeight = between(3, 8);
        break;
      case Node3DType::kLight:
        switch (below(6)) {
          case 0: n.light = static_cast<LightKind>(below(4)); break;
          case 1: n.color = color(); break;
          case 2: n.castShadow = !n.castShadow; break;
          case 3: n.shadowMapSize = 256 << below(4); break;
          case 4: n.range = between(0, 10); break;
          default: n.intensity = between(0, 3); break;
        }
        break;
      case Node3DType::kGroup: break;
    }
  }

  void model(Node3D& n) {
    switch (below(5)) {
      case 0: n.castShadow = !n.castShadow; break;
      case 1: n.receiveShadow = !n.receiveShadow; break;
      case 2: {
        if (n.materials.empty() || below(3) == 0) {
          n.materials.emplace_back();
          n.materials.back().material = below(4);
        }
        MaterialOverride& m = n.materials[below(n.materials.size())];
        switch (below(5)) {
          case 0: m.baseColor = color(); break;
          case 1: m.roughness = static_cast<float>(between(0, 1)); break;
          case 2: m.emissive = color(); break;
          case 3: m.alphaMode = static_cast<artz::ModelAlpha>(below(3)); break;
          default: m.opacity = static_cast<float>(between(0, 1)); break;
        }
        break;
      }
      case 3: {
        n.parts.emplace_back();
        n.parts.back().node = below(6);
        n.parts.back().rotation = {between(-50, 50), between(-50, 50), 0};
        if (below(4) == 0) n.parts.back().visible = false;
        break;
      }
      default:
        if (below(3) == 0) {
          n.clips.clear();
        } else {
          n.clips.push_back({below(2), between(0, 2), between(0.2, 1)});
        }
        break;
    }
  }

  std::mt19937 random_;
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
  int compared = 0;
  int wrong = 0;
  for (int file = 2; file < argc; file++) {
    const std::vector<uint8_t> recording = proof::readFile(argv[file]);
    proof::Player kept(gl);
    if (!kept.open(recording, error)) {
      std::fprintf(stderr, "%s: %s\n", argv[file], error.c_str());
      return 1;
    }
    proof::Player all(gl);
    if (!all.open(recording, error)) return 1;
    const uint32_t seed = static_cast<uint32_t>(file) * 1000;
    const auto differs = [&](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b,
                             const char* other, int step) {
      compared++;
      int most = 0;
      for (size_t i = 0; i < a.size(); i++) most = std::max(most, std::abs(int{a[i]} - int{b[i]}));
      if (most == 0) return false;
      wrong++;
      std::printf("%s, step %d, %s: %d of 255 steps apart\n", argv[file], step, other, most);
      return true;
    };
    for (int step = 1; step <= changes; step++) {
      const uint32_t number = seed + static_cast<uint32_t>(step);
      Changer(number).change(kept.scene());
      const std::vector<uint8_t> picture = kept.picture();
      Changer(number).change(all.scene());
      for (const auto& v : all.scene().viewports) {
        v->view.targets.reset();
        v->view.changed = true;
      }
      if (differs(picture, all.picture(), "everything again", step)) break;
      if (step % 10 != 0) continue;
      proof::Player fresh(gl);
      if (!fresh.open(recording, error)) return 1;
      for (int i = 1; i <= step; i++) {
        Changer(seed + static_cast<uint32_t>(i)).change(fresh.scene());
      }
      if (differs(picture, fresh.picture(), "a new renderer", step)) break;
    }
    if (const GLenum e = gl.GetError()) {
      std::printf("%s: OpenGL error 0x%x\n", argv[file], e);
      wrong++;
    }
  }
  std::printf("%d recordings, %d pictures compared, %d wrong\n", argc - 2, compared, wrong);
  return wrong == 0 ? 0 : 1;
}
