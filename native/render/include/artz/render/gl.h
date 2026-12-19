#pragma once
/**
 * The OpenGL ES 3.0 functions the engine uses, as a table filled by the platform: the same code
 * runs on WebGL 2 (linked by Emscripten) and on drivers that are asked for each function.
 */
#include <GLES3/gl3.h>

namespace artz::render {

#define ARTZ_GL_FUNCTIONS(X)                                                                       \
  X(ActiveTexture) X(AttachShader) X(BindBuffer) X(BindFramebuffer) X(BindRenderbuffer)          \
  X(BindSampler) X(BindTexture) X(BindVertexArray) X(BlendFunc) X(BlendFuncSeparate)             \
  X(BlitFramebuffer) X(BufferData) X(BufferSubData) X(CheckFramebufferStatus) X(Clear)           \
  X(ClearColor) X(ClearDepthf) X(ColorMask) X(CompileShader) X(CompressedTexSubImage2D)          \
  X(CreateProgram) X(CreateShader) X(CullFace) X(DeleteBuffers) X(DeleteFramebuffers)            \
  X(DeleteProgram) X(DeleteRenderbuffers) X(DeleteSamplers) X(DeleteShader) X(DeleteTextures)    \
  X(DeleteVertexArrays) X(DepthFunc) X(DepthMask) X(Disable) X(DrawArrays)                       \
  X(DrawArraysInstanced) X(DrawElements) X(Enable) X(EnableVertexAttribArray) X(Finish)          \
  X(FramebufferRenderbuffer) X(FramebufferTexture2D) X(FrontFace) X(GenBuffers)                  \
  X(GenFramebuffers) X(GenRenderbuffers) X(GenSamplers) X(GenTextures) X(GenVertexArrays)        \
  X(GenerateMipmap) X(GetAttribLocation) X(GetError) X(GetIntegerv) X(GetProgramInfoLog)         \
  X(GetProgramiv) X(GetShaderInfoLog) X(GetShaderiv) X(GetString) X(GetStringi)                  \
  X(GetUniformLocation) X(InvalidateFramebuffer) X(LinkProgram) X(PixelStorei) X(ReadPixels)     \
  X(RenderbufferStorage) X(RenderbufferStorageMultisample) X(SamplerParameteri) X(Scissor)       \
  X(ShaderSource) X(TexImage2D) X(TexParameteri) X(TexStorage2D) X(TexSubImage2D) X(Uniform1f) X(VertexAttrib4f)   \
  X(Uniform1i) X(Uniform2f) X(Uniform3f) X(Uniform3fv) X(Uniform4f) X(Uniform4fv)                \
  X(UniformMatrix3fv) X(UniformMatrix4fv) X(UseProgram) X(VertexAttribDivisor)                   \
  X(VertexAttribPointer) X(Viewport)

struct Gl {
#define X(name) decltype(&::gl##name) name = nullptr;
  ARTZ_GL_FUNCTIONS(X)
#undef X

  /** Fills the table. Returns the name of a missing function, or null. */
  const char* load(void* (*address)(const char* name));
  bool hasExtension(const char* name) const;
};

/** Compiles and links a program; on failure 0, and the log in `error` (at most `size` bytes). */
GLuint linkProgram(const Gl& gl, const char* vertex, const char* fragment, char* error, int size);

}  // namespace artz::render
