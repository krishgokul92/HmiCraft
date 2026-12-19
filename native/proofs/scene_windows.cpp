/**
 * Stage 0: draws recorded scenes in a Windows program.
 *   proof_scene <out folder> <scene.hcr>...   writes <scene>.windows.rgba (width, height, pixels)
 *   proof_scene --show <scene.hcr>            shows it in a window
 */
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>

#include "common/player.h"
#include "gl_window.h"

#ifdef PROOF_FAST_GPU
// Laptops with two graphics chips start programs with this mark on the faster one.
extern "C" {
__declspec(dllexport) unsigned long NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}
#endif

namespace {

#ifdef PROOF_FAST_GPU
constexpr const char* kEnding = ".windows2.rgba";
#else
constexpr const char* kEnding = ".windows.rgba";
#endif

std::string nameOf(std::string path) {
  const size_t slash = path.find_last_of("/\\");
  if (slash != std::string::npos) path = path.substr(slash + 1);
  return path.substr(0, path.find(".hcr"));
}

}  // namespace

int main(int argc, char** argv) {
  if (argc < 3) return 2;
  const bool show = std::strcmp(argv[1], "--show") == 0;
  std::string error;
  int width = 640;
  int height = 400;
  if (show) {
    const auto scene = proof::loadScene(proof::readFile(argv[2]), error);
    if (!scene) return 2;
    width = scene->width;
    height = scene->height;
  }
  const auto window =
      artz::platform::GlWindow::create(L"HmiCraft native engine", width, height, show, error);
  if (!window) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  const auto& gl = window->gl();
  std::printf("%s, %s\n", reinterpret_cast<const char*>(gl.GetString(GL_VERSION)),
              reinterpret_cast<const char*>(gl.GetString(GL_RENDERER)));
  for (int i = 2; i < argc; i++) {
    proof::Player player(gl);
    if (!player.open(proof::readFile(argv[i]), error)) {
      std::fprintf(stderr, "%s: %s\n", argv[i], error.c_str());
      return 1;
    }
    if (show) {
      while (window->poll()) {
        player.frame(proof::Again::kNothing);
        window->present(true);
      }
      return 0;
    }
    const std::string out = std::string(argv[1]) + "/" + nameOf(argv[i]) + kEnding;
    const auto pixels = player.picture();
    if (std::FILE* f = std::fopen(out.c_str(), "wb")) {
      const int32_t size[2] = {player.width(), player.height()};
      std::fwrite(size, 4, 2, f);
      std::fwrite(pixels.data(), 1, pixels.size(), f);
      std::fclose(f);
    }
    // Speed: a frame where nothing changed, where the 3D scenes did, and where all of it did. Drawn
    // into a picture of full size, as the window may be smaller.
    GLuint texture = 0;
    GLuint framebuffer = 0;
    gl.GenTextures(1, &texture);
    gl.BindTexture(GL_TEXTURE_2D, texture);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, player.width(), player.height());
    gl.GenFramebuffers(1, &framebuffer);
    gl.BindFramebuffer(GL_FRAMEBUFFER, framebuffer);
    gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, texture, 0);
    const auto time = [&](proof::Again again) {
      const int frames = 120;
      gl.Finish();
      const auto start = std::chrono::steady_clock::now();
      for (int k = 0; k < frames; k++) player.frame(again, framebuffer);
      gl.Finish();
      const std::chrono::duration<double, std::milli> ms = std::chrono::steady_clock::now() - start;
      return ms.count() / frames;
    };
    const auto stats = player.frame(proof::Again::kNothing, framebuffer);
    const double still = time(proof::Again::kNothing);
    const double fresh = time(proof::Again::kAll);
    std::printf("%-24s %d quads, %d draw calls; %.3f ms per frame, %.3f ms when all changes",
                nameOf(argv[i]).c_str(), stats.quads, stats.drawCalls, still, fresh);
    if (player.stats3d() != nullptr) {
      const double moving = time(proof::Again::kScenes3d);
      const auto& s = *player.stats3d();
      std::printf(", %.3f ms when the 3D moves (%d draw calls, %d triangles)", moving, s.drawCalls,
                  static_cast<int>(s.triangles));
    }
    std::printf("\n");
    gl.DeleteFramebuffers(1, &framebuffer);
    gl.DeleteTextures(1, &texture);
    if (const GLenum e = gl.GetError()) {
      std::printf("OpenGL error 0x%x\n", e);
      return 1;
    }
  }
  return 0;
}
