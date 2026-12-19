/**
 * Compares our ETC2 decoder with the one of a graphics driver: random blocks, which use all modes,
 * and pictures written by our encoder.
 *
 *   proof_prepare_gpu [picture.png]...
 */
#include <windows.h>

#include <cstdio>
#include <cstring>
#include <string>

#include "common/recording.h"
#include "gl_window.h"
#include "artz/prepare/decode.h"
#include "artz/prepare/etc2.h"

#ifdef PROOF_FAST_GPU
// Laptops with two graphics chips start programs with this mark on the faster one.
extern "C" {
__declspec(dllexport) unsigned long NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}
#endif

namespace {

using artz::prepare::Bytes;
using artz::prepare::Pixels;

using CompressedTexImage2D = void(APIENTRY*)(GLenum, GLint, GLenum, GLsizei, GLsizei, GLint,
                                             GLsizei, const void*);

constexpr const char* kVertex = R"(#version 300 es
void main() {
  gl_Position = vec4(float(gl_VertexID % 2) * 4.0 - 1.0, float(gl_VertexID / 2) * 4.0 - 1.0, 0, 1);
})";
constexpr const char* kFragment = R"(#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uPicture;
out vec4 color;
void main() { color = texelFetch(uPicture, ivec2(gl_FragCoord.xy), 0); })";

class Gpu {
 public:
  explicit Gpu(const artz::render::Gl& gl) : gl_(gl) {
    upload_ = reinterpret_cast<CompressedTexImage2D>(
        reinterpret_cast<void*>(wglGetProcAddress("glCompressedTexImage2D")));
    char log[1024];
    program_ = artz::render::linkProgram(gl, kVertex, kFragment, log, sizeof log);
  }
  bool ready() const { return upload_ != nullptr && program_ != 0; }

  Pixels decode(const Bytes& blocks, uint32_t width, uint32_t height, bool alpha) {
    const GLsizei w = static_cast<GLsizei>(width), h = static_cast<GLsizei>(height);
    GLuint textures[2], frame, array;
    gl_.GenVertexArrays(1, &array);
    gl_.BindVertexArray(array);
    gl_.GenTextures(2, textures);
    gl_.ActiveTexture(GL_TEXTURE0);
    gl_.BindTexture(GL_TEXTURE_2D, textures[1]);
    gl_.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA8, w, h);
    gl_.GenFramebuffers(1, &frame);
    gl_.BindFramebuffer(GL_FRAMEBUFFER, frame);
    gl_.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, textures[1], 0);
    gl_.BindTexture(GL_TEXTURE_2D, textures[0]);
    upload_(GL_TEXTURE_2D, 0, alpha ? GL_COMPRESSED_RGBA8_ETC2_EAC : GL_COMPRESSED_RGB8_ETC2, w, h,
            0, static_cast<GLsizei>(blocks.size()), blocks.data());
    gl_.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    gl_.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAX_LEVEL, 0);
    gl_.UseProgram(program_);
    gl_.Viewport(0, 0, w, h);
    gl_.Disable(GL_BLEND);
    gl_.DrawArrays(GL_TRIANGLES, 0, 3);
    Pixels out;
    out.width = width;
    out.height = height;
    out.data.resize(size_t{width} * height * 4);
    gl_.ReadPixels(0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, out.data.data());
    gl_.DeleteFramebuffers(1, &frame);
    gl_.DeleteTextures(2, textures);
    gl_.DeleteVertexArrays(1, &array);
    if (const GLenum e = gl_.GetError()) std::printf("OpenGL error 0x%x\n", e);
    return out;
  }

 private:
  const artz::render::Gl& gl_;
  CompressedTexImage2D upload_ = nullptr;
  GLuint program_ = 0;
};

/** Prints how many pixels differ. True if none does. */
bool compare(const char* name, Gpu& gpu, const Bytes& blocks, uint32_t width, uint32_t height,
             bool alpha) {
  const Pixels ours = artz::prepare::decodeEtc2(blocks, width, height, alpha);
  const Pixels driver = gpu.decode(blocks, width, height, alpha);
  size_t different = 0;
  int largest = 0;
  for (size_t i = 0; i < ours.data.size(); i += 4) {
    int most = 0;
    for (size_t c = 0; c < 4; c++) {
      const int d = ours.data[i + c] - driver.data[i + c];
      most = d > most ? d : (-d > most ? -d : most);
    }
    if (most > 0) different++;
    if (most > largest) largest = most;
  }
  std::printf("%-32s %5u x %-5u %s %zu pixels differ, largest difference %d\n", name, width, height,
              alpha ? "RGBA" : "RGB ", different, largest);
  return different == 0;
}

}  // namespace

int main(int argc, char** argv) {
  std::string error;
  const auto window = artz::platform::GlWindow::create(L"ETC2", 64, 64, false, error);
  if (!window) {
    std::fprintf(stderr, "%s\n", error.c_str());
    return 1;
  }
  const auto& gl = window->gl();
  std::printf("%s, %s\n", reinterpret_cast<const char*>(gl.GetString(GL_VERSION)),
              reinterpret_cast<const char*>(gl.GetString(GL_RENDERER)));
  Gpu gpu(gl);
  if (!gpu.ready()) return 1;
  bool same = true;

  Bytes random(512 * 512);  // 1024 x 512 pixels with alpha, twice as many without
  uint64_t state = 1;
  for (uint8_t& b : random) {
    state = state * 6364136223846793005u + 1442695040888963407u;
    b = static_cast<uint8_t>(state >> 56);
  }
  same &= compare("random blocks", gpu, random, 1024, 512, false);
  same &= compare("random blocks", gpu, random, 512, 512, true);
  for (int i = 1; i < argc; i++) {
    const auto file = proof::readFile(argv[i]);
    const auto picture = artz::prepare::decodePicture(file.data(), file.size());
    if (!picture.error.empty()) {
      std::printf("%s: %s\n", argv[i], picture.error.c_str());
      continue;
    }
    const Pixels& p = picture.pixels;
    for (const bool alpha : {false, true}) {
      std::string name = argv[i];
      name = name.substr(name.find_last_of("/\\") + 1);
      same &= compare(name.c_str(), gpu, artz::prepare::encodeEtc2(p, {alpha, true, false}), p.width,
                      p.height, alpha);
    }
  }
  return same ? 0 : 1;
}
