#include "artz/render/gl.h"

#include <cstring>

namespace artz::render {

const char* Gl::load(void* (*address)(const char* name)) {
#ifdef __EMSCRIPTEN__
  (void)address;
#define X(name) name = &::gl##name;
  ARTZ_GL_FUNCTIONS(X)
#undef X
#else
#define X(name)                                                     \
  name = reinterpret_cast<decltype(name)>(address("gl" #name));     \
  if (name == nullptr) return "gl" #name;
  ARTZ_GL_FUNCTIONS(X)
#undef X
#endif
  return nullptr;
}

bool Gl::hasExtension(const char* name) const {
  GLint count = 0;
  GetIntegerv(GL_NUM_EXTENSIONS, &count);
  for (GLint i = 0; i < count; i++) {
    const char* have = reinterpret_cast<const char*>(GetStringi(GL_EXTENSIONS, static_cast<GLuint>(i)));
    if (have != nullptr && std::strcmp(have, name) == 0) return true;
  }
  return false;
}

namespace {

GLuint compile(const Gl& gl, GLenum type, const char* source, char* error, int size) {
  const GLuint shader = gl.CreateShader(type);
  gl.ShaderSource(shader, 1, &source, nullptr);
  gl.CompileShader(shader);
  GLint ok = 0;
  gl.GetShaderiv(shader, GL_COMPILE_STATUS, &ok);
  if (ok != 0) return shader;
  gl.GetShaderInfoLog(shader, size, nullptr, error);
  gl.DeleteShader(shader);
  return 0;
}

}  // namespace

GLuint linkProgram(const Gl& gl, const char* vertex, const char* fragment, char* error, int size) {
  const GLuint v = compile(gl, GL_VERTEX_SHADER, vertex, error, size);
  if (v == 0) return 0;
  const GLuint f = compile(gl, GL_FRAGMENT_SHADER, fragment, error, size);
  if (f == 0) {
    gl.DeleteShader(v);
    return 0;
  }
  const GLuint program = gl.CreateProgram();
  gl.AttachShader(program, v);
  gl.AttachShader(program, f);
  gl.LinkProgram(program);
  gl.DeleteShader(v);
  gl.DeleteShader(f);
  GLint ok = 0;
  gl.GetProgramiv(program, GL_LINK_STATUS, &ok);
  if (ok != 0) return program;
  gl.GetProgramInfoLog(program, size, nullptr, error);
  gl.DeleteProgram(program);
  return 0;
}

}  // namespace artz::render
