#include "canvas2d.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "shaders2d.h"

namespace artz::render {

namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr int kRampTexels = 1024;
constexpr int kFirstRampRows = 32;
constexpr int kMostRampRows = 2048;
/** Textures kept for the next effect of the same size. */
constexpr size_t kPoolSize = 96;
/** They go when no frame has needed them for this long, and sooner when they are large. */
constexpr uint32_t kSpareFrames = 600;
constexpr uint32_t kSpareFramesOfMuch = 10;
constexpr size_t kMuchSpare = size_t{64} << 20;
/** Where a shadow ends: the rest of a Gaussian is less than half a step of a color. */
constexpr double kShadowReach = 3.25;
/** The standard deviation of one pixel: no blur is sharper than what a pixel can show. */
constexpr double kPixelSigma = 0.29;
/** The inside of a shadow is left out when it is at least this large, px. */
constexpr double kHiddenShadow = 24;
/** From this many px on, the inside of a shape is drawn on its own. */
constexpr double kLargeInside = 64 * 64;
/** A box that touches a round corner of radius 1 with its own corner starts here. */
constexpr double kCornerInset = 0.2929;

float f(double v) { return static_cast<float>(v); }

void set(float* to, double a, double b, double c, double d) {
  to[0] = f(a);
  to[1] = f(b);
  to[2] = f(c);
  to[3] = f(d);
}

/** The IEEE half-float bits of a number between 0 and 1. */
uint16_t halfFloat(float value) {
  if (!(value > 0)) return 0;
  uint32_t bits = 0;
  std::memcpy(&bits, &value, 4);
  const int exponent = static_cast<int>(bits >> 23) - 112;
  if (exponent <= 0) return static_cast<uint16_t>(std::lround(value * 16777216.0f));
  return static_cast<uint16_t>((exponent << 10) + (((bits & 0x7fffff) + 0x1000) >> 13));
}

/**
 * A color of a gradient, premultiplied. Between two stops it is mixed in sRGB without
 * premultiplication, as on a canvas. Of two stops at the same place the later one wins.
 */
Color rampColor(const std::vector<Stop>& stops, float t) {
  size_t hi = 0;
  while (hi < stops.size() && stops[hi].at <= t) hi++;
  const Stop& a = stops[hi > 0 ? hi - 1 : 0];
  const Stop& b = stops[std::min(stops.size() - 1, hi)];
  const float span = b.at - a.at;
  const float k = span > 0 ? std::clamp((t - a.at) / span, 0.0f, 1.0f) : 0.0f;
  const auto mix = [&](float x, float y) { return x + (y - x) * k; };
  const float alpha = mix(a.color.a, b.color.a);
  return {mix(a.color.r, b.color.r) * alpha, mix(a.color.g, b.color.g) * alpha,
          mix(a.color.b, b.color.b) * alpha, alpha};
}

/** Corners of a box that is `by` px larger on every side. Sharp ones stay sharp. */
Corners grown(const Corners& c, double by) {
  Corners out{};
  for (size_t i = 0; i < 4; i++) out[i] = c[i] > 0 ? std::max(0.0, c[i] + by) : 0;
  return out;
}

/** The largest box without edges of a box with round corners, of three simple ones. */
Box insideOf(const Box& b, const Corners& corners) {
  const double r = std::max({corners[0], corners[1], corners[2], corners[3], 0.0});
  const double k = r * kCornerInset;
  Box best;
  double most = 0;
  for (const Box& one : {Box{b.x0 + k, b.y0 + k, b.x1 - k, b.y1 - k},
                         Box{b.x0 + r, b.y0, b.x1 - r, b.y1}, Box{b.x0, b.y0 + r, b.x1, b.y1 - r}}) {
    if (one.empty() || one.width() * one.height() <= most) continue;
    most = one.width() * one.height();
    best = one;
  }
  return best;
}

bool sharp(const Corners& c) {
  return c[0] <= 0 && c[1] <= 0 && c[2] <= 0 && c[3] <= 0;
}

}  // namespace

double scaleOf(const Matrix& m) { return std::sqrt(std::fabs(m.determinant())); }

bool straight(const Matrix& m) { return (m.b == 0 && m.c == 0) || (m.a == 0 && m.d == 0); }

// -------------------------------------------------------------------- boxes

void Box::add(double x, double y) {
  x0 = std::min(x0, x);
  y0 = std::min(y0, y);
  x1 = std::max(x1, x);
  y1 = std::max(y1, y);
}

void Box::add(const Box& b, const Matrix& m) {
  if (b.empty()) return;
  for (const double x : {b.x0, b.x1}) {
    for (const double y : {b.y0, b.y1}) add(m.x(x, y), m.y(x, y));
  }
}

void Box::grow(double by) {
  if (empty()) return;
  x0 -= by;
  y0 -= by;
  x1 += by;
  y1 += by;
}

void Box::cut(const Box& b) {
  x0 = std::max(x0, b.x0);
  y0 = std::max(y0, b.y0);
  x1 = std::min(x1, b.x1);
  y1 = std::min(y1, b.y1);
}

// -------------------------------------------------------------------- setup

bool Canvas2D::init(std::string& error) {
  char log[2048] = "";
  program_ = linkProgram(gl, shaders::kShapeVertex, shaders::kShapeFragment, log, sizeof log);
  if (program_ == 0) {
    error += log;
    return false;
  }
  const auto uniform = [&](const char* name) { return gl.GetUniformLocation(program_, name); };
  at_.view = uniform("uView");
  at_.clips = uniform("uClips");
  at_.clipMatrix = uniform("uClipMatrix");
  at_.clipPlace = uniform("uClipPlace");
  at_.clipCorners = uniform("uClipCorners");
  at_.rows = uniform("uGradientRows");
  gl.UseProgram(program_);
  gl.Uniform1i(uniform("uMask"), 0);
  gl.Uniform1i(uniform("uGradients"), 1);
  gl.Uniform1i(uniform("uPicture"), 2);

  floatTargets_ =
      gl.hasExtension("GL_EXT_color_buffer_float") || gl.hasExtension("EXT_color_buffer_float") ||
      gl.hasExtension("GL_EXT_color_buffer_half_float") ||
      gl.hasExtension("EXT_color_buffer_half_float");

  gl.GenVertexArrays(1, &emptyArray_);
  gl.GenVertexArrays(1, &quadArray_);
  gl.GenBuffers(1, &quadBuffer_);
  gl.BindVertexArray(quadArray_);
  for (GLuint i = 0; i < 9; i++) {
    gl.EnableVertexAttribArray(i);
    gl.VertexAttribDivisor(i, 1);
  }
  gl.BindVertexArray(0);

  gl.GenSamplers(3, samplers_.data());
  for (size_t i = 0; i < samplers_.size(); i++) {
    const auto option = [&](GLenum name, GLint value) {
      gl.SamplerParameteri(samplers_[i], name, value);
    };
    const Sampling s = static_cast<Sampling>(i);
    const GLint wrap = s == Sampling::kTiled ? GL_REPEAT : GL_CLAMP_TO_EDGE;
    option(GL_TEXTURE_WRAP_S, wrap);
    option(GL_TEXTURE_WRAP_T, wrap);
    option(GL_TEXTURE_MAG_FILTER, s == Sampling::kSmooth ? GL_LINEAR : GL_NEAREST);
    option(GL_TEXTURE_MIN_FILTER,
           s == Sampling::kSmooth ? GL_LINEAR_MIPMAP_LINEAR : GL_NEAREST_MIPMAP_NEAREST);
  }
  return true;
}

Canvas2D::~Canvas2D() {
  for (Spare& s : pool_) destroy(s.surface);
  for (Surface& s : later_) destroy(s);
  for (Surface& s : *abandoned) destroy(s);
  abandoned->clear();
  if (program_ != 0) gl.DeleteProgram(program_);
  if (rampTexture_ != 0) gl.DeleteTextures(1, &rampTexture_);
  if (samplers_[0] != 0) gl.DeleteSamplers(3, samplers_.data());
  if (quadBuffer_ != 0) gl.DeleteBuffers(1, &quadBuffer_);
  if (quadArray_ != 0) gl.DeleteVertexArrays(1, &quadArray_);
  if (emptyArray_ != 0) gl.DeleteVertexArrays(1, &emptyArray_);
}

void Canvas2D::beginFrame() {
  frame_++;
  masks.beginFrame();
  for (const Surface& s : later_) give(s);
  later_.clear();
  for (const Surface& s : *abandoned) give(s);
  abandoned->clear();
  trim();
}

GLuint Canvas2D::makeTexture(GLenum format, int width, int height, GLint filter) {
  GLuint t = 0;
  gl.GenTextures(1, &t);
  gl.BindTexture(GL_TEXTURE_2D, t);
  gl.TexStorage2D(GL_TEXTURE_2D, 1, format, width, height);
  gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, filter);
  gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, filter);
  gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  return t;
}

void Canvas2D::bind(int unit, GLuint texture) {
  gl.ActiveTexture(GL_TEXTURE0 + static_cast<GLenum>(unit));
  gl.BindTexture(GL_TEXTURE_2D, texture);
}

// -------------------------------------------------------------------- surfaces

Surface Canvas2D::take(int width, int height, bool floats) {
  floats = floats && floatTargets_;
  // The one that was given last: what is not needed any more gets old and goes.
  for (size_t i = pool_.size(); i-- > 0;) {
    const Surface s = pool_[i].surface;
    if (s.width == width && s.height == height && s.floats == floats) {
      pool_.erase(pool_.begin() + static_cast<std::ptrdiff_t>(i));
      return s;
    }
  }
  Surface s{0, 0, width, height, floats};
  gl.ActiveTexture(GL_TEXTURE0);
  s.texture = makeTexture(floats ? GL_RGBA16F : GL_RGBA8, width, height, GL_LINEAR);
  gl.GenFramebuffers(1, &s.framebuffer);
  gl.BindFramebuffer(GL_FRAMEBUFFER, s.framebuffer);
  gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, s.texture, 0);
  return s;
}

void Canvas2D::give(const Surface& s) {
  if (s.texture == 0) return;
  pool_.push_back({s, frame_});
  if (pool_.size() > kPoolSize) {
    destroy(pool_.front().surface);
    pool_.erase(pool_.begin());
  }
}

void Canvas2D::trim() {
  const auto bytesOf = [](const Surface& s) {
    return static_cast<size_t>(s.width) * static_cast<size_t>(s.height) * (s.floats ? 8 : 4);
  };
  size_t bytes = 0;
  for (const Spare& s : pool_) bytes += bytesOf(s.surface);
  size_t gone = 0;
  for (; gone < pool_.size(); gone++) {
    Spare& s = pool_[gone];
    if (frame_ - s.frame <= (bytes > kMuchSpare ? kSpareFramesOfMuch : kSpareFrames)) break;
    bytes -= bytesOf(s.surface);
    destroy(s.surface);
  }
  pool_.erase(pool_.begin(), pool_.begin() + static_cast<std::ptrdiff_t>(gone));
}

void Canvas2D::destroy(Surface& s) {
  if (s.texture != 0) gl.DeleteTextures(1, &s.texture);
  if (s.framebuffer != 0) gl.DeleteFramebuffers(1, &s.framebuffer);
  s = Surface{};
}

void Canvas2D::pass(GLuint program, const Surface& out) {
  gl.BindFramebuffer(GL_FRAMEBUFFER, out.framebuffer);
  gl.Viewport(0, 0, out.width, out.height);
  gl.Disable(GL_BLEND);
  gl.UseProgram(program);
  gl.BindVertexArray(emptyArray_);
  gl.DrawArrays(GL_TRIANGLE_STRIP, 0, 4);
  gl.BindVertexArray(0);
  stats.drawCalls++;
}

// -------------------------------------------------------------------- gradients

int Canvas2D::rampRow(const std::vector<Stop>& stops) {
  size_t free = ramps_.size();
  for (size_t i = 0; i < ramps_.size(); i++) {
    if (ramps_[i].stops == stops) {
      ramps_[i].frame = frame_;
      return static_cast<int>(i);
    }
    // Quads of this frame may still need a row; older ones are done.
    if (free == ramps_.size() && ramps_[i].frame != frame_) free = i;
  }
  const bool full = ramps_.size() >= static_cast<size_t>(std::max(rampTextureRows_, kFirstRampRows));
  if (!full || (free == ramps_.size() && ramps_.size() < kMostRampRows)) {
    free = ramps_.size();
    ramps_.emplace_back();
    rampTexels_.resize(ramps_.size() * kRampTexels * 4);
  } else if (free == ramps_.size()) {
    free = 0;
  }
  ramps_[free] = {stops, frame_};
  uint16_t* texel = rampTexels_.data() + free * kRampTexels * 4;
  for (int i = 0; i < kRampTexels; i++, texel += 4) {
    const Color c = rampColor(stops, static_cast<float>(i) / (kRampTexels - 1));
    texel[0] = halfFloat(c.r);
    texel[1] = halfFloat(c.g);
    texel[2] = halfFloat(c.b);
    texel[3] = halfFloat(c.a);
  }
  const int row = static_cast<int>(free);
  if (rampsFrom_ == rampsTo_) {
    rampsFrom_ = row;
    rampsTo_ = row + 1;
  } else {
    rampsFrom_ = std::min(rampsFrom_, row);
    rampsTo_ = std::max(rampsTo_, row + 1);
  }
  return row;
}

void Canvas2D::uploadRamps() {
  const int rows = static_cast<int>(ramps_.size());
  if (rampTexture_ != 0 && rampsFrom_ == rampsTo_) return;
  gl.ActiveTexture(GL_TEXTURE0);
  if (rampTexture_ == 0 || rows > rampTextureRows_) {
    if (rampTexture_ != 0) gl.DeleteTextures(1, &rampTexture_);
    rampTextureRows_ = std::max(rampTextureRows_, kFirstRampRows);
    while (rampTextureRows_ < rows) rampTextureRows_ *= 2;
    rampTexture_ = makeTexture(GL_RGBA16F, kRampTexels, rampTextureRows_, GL_LINEAR);
    rampsFrom_ = 0;
    rampsTo_ = rows;
  } else {
    gl.BindTexture(GL_TEXTURE_2D, rampTexture_);
  }
  if (rampsTo_ > rampsFrom_) {
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
    gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, rampsFrom_, kRampTexels, rampsTo_ - rampsFrom_, GL_RGBA,
                     GL_HALF_FLOAT,
                     rampTexels_.data() + static_cast<size_t>(rampsFrom_) * kRampTexels * 4);
  }
  rampsFrom_ = rampsTo_ = 0;
}

// -------------------------------------------------------------------- targets

void Canvas2D::enter(const Target& target) {
  if (spare_.empty()) {
    jobs_.emplace_back();
  } else {
    jobs_.push_back(std::move(spare_.back()));
    spare_.pop_back();
  }
  Job& job = jobs_.back();
  job.target = target;
  job.quads.clear();
  job.batches.clear();
  job.clipStates.clear();
  job.clips.clear();
  Clips all;
  all.visible = {target.x, target.y, target.x + target.width, target.y + target.height};
  job.clips.push_back(all);
  job.blendBefore = blend_;
  blend_ = Blend::kNormal;
}

void Canvas2D::leave() {
  Job job = std::move(jobs_.back());
  jobs_.pop_back();
  blend_ = job.blendBefore;
  const Target& t = job.target;
  masks.upload();
  uploadRamps();
  gl.BindFramebuffer(GL_FRAMEBUFFER, t.framebuffer);
  gl.Viewport(0, 0, t.width, t.height);
  gl.ClearColor(t.background.r, t.background.g, t.background.b, t.background.a);
  gl.Clear(GL_COLOR_BUFFER_BIT);
  if (!job.quads.empty()) {
    gl.Enable(GL_BLEND);
    gl.UseProgram(program_);
    // Screens show the first row at the top; our own textures keep it at 0.
    const double sx = 2.0 / t.width;
    const double sy = (t.screen ? -2.0 : 2.0) / t.height;
    gl.Uniform4f(at_.view, f(sx), f(sy), f(-1 - t.x * sx), f((t.screen ? 1 : -1) - t.y * sy));
    gl.Uniform1f(at_.rows, static_cast<float>(rampTextureRows_));
    bind(0, masks.texture());
    bind(1, rampTexture_);
    gl.BindVertexArray(quadArray_);
    gl.BindBuffer(GL_ARRAY_BUFFER, quadBuffer_);
    gl.BufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(job.quads.size() * sizeof(Quad)),
                  job.quads.data(), GL_STREAM_DRAW);
    size_t clips = SIZE_MAX;
    for (const Batch& b : job.batches) {
      if (b.clips != clips) {
        clips = b.clips;
        setClips(job.clipStates[clips]);
      }
      setBlending(b.blend);
      bind(2, b.texture);
      gl.BindSampler(2, samplers_[static_cast<size_t>(b.sampling)]);
      for (GLuint i = 0; i < 9; i++) {
        gl.VertexAttribPointer(
            i, 4, GL_FLOAT, GL_FALSE, sizeof(Quad),
            reinterpret_cast<const void*>(static_cast<uintptr_t>(b.first * sizeof(Quad) + i * 16)));
      }
      gl.DrawArraysInstanced(GL_TRIANGLE_STRIP, 0, 4, static_cast<GLsizei>(b.count));
      stats.drawCalls++;
    }
    gl.BindSampler(2, 0);
    gl.BindVertexArray(0);
    setBlending(Blend::kNormal);
    stats.quads += static_cast<int>(job.quads.size());
  }
  spare_.push_back(std::move(job));
}

void Canvas2D::setBlending(Blend blend) {
  switch (blend) {
    case Blend::kNormal:
      gl.BlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
      break;
    case Blend::kAdd:
      gl.BlendFunc(GL_ONE, GL_ONE);
      break;
    case Blend::kMultiply:
      gl.BlendFuncSeparate(GL_DST_COLOR, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
      break;
    case Blend::kScreen:
      gl.BlendFuncSeparate(GL_ONE, GL_ONE_MINUS_SRC_COLOR, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
      break;
  }
}

// -------------------------------------------------------------------- clips

bool Canvas2D::pushClip(const Matrix& m, double width, double height, const Corners& corners) {
  Job& job = jobs_.back();
  Clips next = job.clips.back();
  Clip clip;
  clip.device.add(Box{0, 0, width, height}, m);
  clip.plain = straight(m) && sharp(corners);
  if (clip.plain && clip.device.holds(next.visible)) {
    // Nothing that can be seen is cut off.
    job.clips.push_back(next);
    return true;
  }
  if (clip.plain) {
    // Two upright boxes are one.
    for (int i = 0; i < next.count; i++) {
      if (!next.list[static_cast<size_t>(i)].plain) continue;
      clip.device.cut(next.list[static_cast<size_t>(i)].device);
      next.list[static_cast<size_t>(i)] = next.list[static_cast<size_t>(next.count - 1)];
      next.count--;
      break;
    }
    const Box& d = clip.device;
    clip.halfWidth = std::max(0.0, d.width() / 2);
    clip.halfHeight = std::max(0.0, d.height() / 2);
    clip.inverse = {1, 0, 0, 1, -(d.x0 + d.x1) / 2, -(d.y0 + d.y1) / 2};
  } else {
    clip.inverse = m.inverse();
    clip.halfWidth = width / 2;
    clip.halfHeight = height / 2;
    clip.inverse.tx -= clip.halfWidth;
    clip.inverse.ty -= clip.halfHeight;
    clip.corners = corners;
  }
  if (next.count == kMostClips) return false;
  next.list[static_cast<size_t>(next.count++)] = clip;
  // Pixels that are partly inside count.
  Box seen = clip.device;
  seen.grow(1);
  next.visible.cut(seen);
  next.state = SIZE_MAX;
  job.clips.push_back(next);
  return true;
}

void Canvas2D::popClip() { jobs_.back().clips.pop_back(); }

void Canvas2D::setClips(const Clips& clips) {
  gl.Uniform1i(at_.clips, clips.count);
  if (clips.count == 0) return;
  float matrix[kMostClips * 4], place[kMostClips * 4], corners[kMostClips * 4];
  for (int i = 0; i < clips.count; i++) {
    const Clip& c = clips.list[static_cast<size_t>(i)];
    set(matrix + i * 4, c.inverse.a, c.inverse.b, c.inverse.c, c.inverse.d);
    set(place + i * 4, c.inverse.tx, c.inverse.ty, c.halfWidth, c.halfHeight);
    set(corners + i * 4, c.corners[0], c.corners[1], c.corners[2], c.corners[3]);
  }
  gl.Uniform4fv(at_.clipMatrix, clips.count, matrix);
  gl.Uniform4fv(at_.clipPlace, clips.count, place);
  gl.Uniform4fv(at_.clipCorners, clips.count, corners);
}

// -------------------------------------------------------------------- quads

void Canvas2D::push(const Quad& q, GLuint texture, Sampling sampling) {
  Job& job = jobs_.back();
  Clips& clips = job.clips.back();
  const Box& visible = clips.visible;
  Box covered;
  for (const float x : {q.quad[0], q.quad[2]}) {
    for (const float y : {q.quad[1], q.quad[3]}) {
      covered.add(q.matrix[0] * x + q.matrix[2] * y + q.tx, q.matrix[1] * x + q.matrix[3] * y + q.ty);
    }
  }
  if (!(covered.x1 > visible.x0 && covered.x0 < visible.x1 && covered.y1 > visible.y0 &&
        covered.y0 < visible.y1)) {
    return;
  }
  if (clips.state == SIZE_MAX) {
    clips.state = job.clipStates.size();
    job.clipStates.push_back(clips);
  }
  Batch* last = job.batches.empty() ? nullptr : &job.batches.back();
  if (last != nullptr && last->clips == clips.state && last->blend == blend_ &&
      (texture == 0 || last->texture == 0 ||
       (last->texture == texture && last->sampling == sampling))) {
    last->count++;
    if (texture != 0) {
      last->texture = texture;
      last->sampling = sampling;
    }
  } else {
    job.batches.push_back({job.quads.size(), 1, clips.state, blend_, texture, sampling});
  }
  job.quads.push_back(q);
}

void Canvas2D::pushParts(Quad q, Box inside, Inside what, GLuint texture, Sampling sampling) {
  const Matrix m{q.matrix[0], q.matrix[1], q.matrix[2], q.matrix[3], q.tx, q.ty};
  if (!straight(m) || inside.empty()) {
    push(q, texture, sampling);
    return;
  }
  const double rx = 1 / std::max(std::hypot(m.a, m.b), 1e-9);
  const double ry = 1 / std::max(std::hypot(m.c, m.d), 1e-9);
  // Edges are soft for half a px.
  inside.x0 += rx;
  inside.y0 += ry;
  inside.x1 -= rx;
  inside.y1 -= ry;
  const Clips& clips = jobs_.back().clips.back();
  const Matrix back = m.inverse();
  const auto cut = [&](Box device) {
    Box local;
    if (!device.empty()) local.add(device, back);
    inside.cut(local);
  };
  if (what == Inside::kWhole) {
    for (int i = 0; i < clips.count; i++) {
      const Clip& c = clips.list[static_cast<size_t>(i)];
      if (!straight(c.inverse)) {
        push(q, texture, sampling);
        return;
      }
      const double round = *std::max_element(c.corners.begin(), c.corners.end());
      Box device = c.device;
      device.grow(-1 - kCornerInset * std::max(0.0, round) / std::max(scaleOf(c.inverse), 1e-9));
      cut(device);
    }
  }
  inside.cut({q.quad[0], q.quad[1], q.quad[2], q.quad[3]});
  cut(clips.visible);
  if (inside.empty() || inside.width() * inside.height() < kLargeInside * rx * ry) {
    push(q, texture, sampling);
    return;
  }
  const std::array<float, 4> all{q.quad[0], q.quad[1], q.quad[2], q.quad[3]};
  const std::array<float, 4> uv{q.shape0[0], q.shape0[1], q.shape0[2], q.shape0[3]};
  const bool picture = q.kind == static_cast<float>(shaders::Kind::kPicture);
  const auto part = [&](float x0, float y0, float x1, float y1) {
    if (!(x1 > x0 && y1 > y0)) return;
    q.quad[0] = x0;
    q.quad[1] = y0;
    q.quad[2] = x1;
    q.quad[3] = y1;
    if (picture) {
      const auto at = [&](float v, size_t axis) {
        const double k = (double{v} - all[axis]) / (double{all[axis + 2]} - all[axis]);
        return f(uv[axis] + (double{uv[axis + 2]} - uv[axis]) * k);
      };
      q.shape0[0] = at(x0, 0);
      q.shape0[1] = at(y0, 1);
      q.shape0[2] = at(x1, 0);
      q.shape0[3] = at(y1, 1);
    }
    push(q, texture, sampling);
  };
  const float x0 = f(inside.x0), y0 = f(inside.y0), x1 = f(inside.x1), y1 = f(inside.y1);
  part(all[0], all[1], all[2], y0);
  part(all[0], y0, x0, y1);
  part(x1, y0, all[2], y1);
  part(all[0], y1, all[2], all[3]);
  if (what == Inside::kHollow) return;
  q.whole = 1;
  part(x0, y0, x1, y1);
}

Quad Canvas2D::shape(int kind, const Matrix& m, double opacity) const {
  Quad q{};
  set(q.matrix, m.a, m.b, m.c, m.d);
  q.tx = f(m.tx);
  q.ty = f(m.ty);
  q.kind = static_cast<float>(kind);
  q.opacity = f(opacity);
  return q;
}

/** The corners of the quad: the shape and one px around it for its soft edge. */
void Canvas2D::setCorners(Quad& q, const Box& b) {
  const auto room = [](float x, float y) {
    const double scale = std::sqrt(static_cast<double>(x) * x + static_cast<double>(y) * y);
    return scale > 0 ? 1 / scale : 0;
  };
  // Along each side of the shape; what is turned or leaning needs no more.
  const double rx = room(q.matrix[0], q.matrix[1]);
  const double ry = room(q.matrix[2], q.matrix[3]);
  set(q.quad, b.x0 - rx, b.y0 - ry, b.x1 + rx, b.y1 + ry);
}

/** The paint for a box of width × height. False if there is nothing to paint. */
bool Canvas2D::setPaint(Quad& q, const Paint& p, double w, double h) {
  if (p.kind == Paint::Kind::kNone || !(q.opacity > 0)) return false;
  if (p.kind == Paint::Kind::kSolid) {
    q.paintKind = 1;
    const Color& c = p.color;
    set(q.paint, c.r * c.a, c.g * c.a, c.b * c.a, c.a);
    return c.a > 0;
  }
  if (p.kind == Paint::Kind::kLinear) {
    // Through the center, just long enough for the corners to lie at 0 and 1, as in CSS.
    const double angle = p.angle * kPi / 180;
    const double dx = std::cos(angle);
    const double dy = std::sin(angle);
    const double half = (std::fabs(w * dx) + std::fabs(h * dy)) / 2;
    if (!(half > 0)) return false;
    q.paintKind = 2;
    set(q.paint, w / 2 - dx * half, h / 2 - dy * half, dx / (2 * half), dy / (2 * half));
  } else if (p.kind == Paint::Kind::kRadial) {
    const double rx = p.radius * w;
    const double ry = p.radius * h;
    if (!(rx > 0 && ry > 0)) return false;
    q.paintKind = 3;
    set(q.paint, p.centerX * w, p.centerY * h, 1 / rx, 1 / ry);
  } else {
    q.paintKind = 4;
    set(q.paint, p.centerX * w, p.centerY * h, (p.angle - 90) / 360, 0);
  }
  q.row = static_cast<float>(rampRow(p.stops));
  return true;
}

// -------------------------------------------------------------------- shapes

void Canvas2D::fill(const Matrix& m, double w, double h, const Corners& corners, bool ellipse,
                    double less, const Paint& with, double opacity) {
  Quad q = shape(static_cast<int>(ellipse ? shaders::Kind::kEllipse : shaders::Kind::kBox), m,
                 opacity);
  if (!setPaint(q, with, w, h)) return;
  setCorners(q, {0, 0, w, h});
  set(q.shape0, w / 2, h / 2, w / 2 - less, h / 2 - less);
  Box inside;
  if (ellipse) {
    inside = {0, 0, w, h};
    inside.x0 += less + kCornerInset * (w / 2 - less);
    inside.y0 += less + kCornerInset * (h / 2 - less);
    inside.x1 = w - inside.x0;
    inside.y1 = h - inside.y0;
  } else {
    const Corners c = grown(corners, -less);
    set(q.shape1, c[0], c[1], c[2], c[3]);
    inside = insideOf({less, less, w - less, h - less}, c);
  }
  pushParts(q, inside, Inside::kWhole);
}

void Canvas2D::stroke(const Matrix& m, double w, double h, const Corners& corners, bool ellipse,
                      const Outline& line, const Paint& with, double opacity) {
  if (!(line.out + line.in > 0)) return;
  Quad q = shape(static_cast<int>(ellipse ? shaders::Kind::kEllipse : shaders::Kind::kBox), m,
                 opacity);
  if (!setPaint(q, with, w, h)) return;
  setCorners(q, {-line.out, -line.out, w + line.out, h + line.out});
  Box hollow;
  if (ellipse) {
    set(q.shape0, w / 2, h / 2, w / 2, h / 2);
    // Where the line meets itself in the middle, nothing is left open.
    set(q.shape1, line.out, line.in < std::min(w, h) / 2 ? line.in : w + h, 0, 0);
    // A circle that touches the line where it is closest to the middle.
    const double half = (std::min(w, h) / 2 - line.in) * (1 - kCornerInset);
    if (half > 0) hollow = {w / 2 - half, h / 2 - half, w / 2 + half, h / 2 + half};
  } else {
    const Corners outer = grown(corners, line.out);
    const Corners inner = grown(corners, -line.in);
    set(q.shape0, w / 2, h / 2, w / 2 + line.out, h / 2 + line.out);
    set(q.shape1, outer[0], outer[1], outer[2], outer[3]);
    const double iw = w / 2 - line.in;
    const double ih = h / 2 - line.in;
    if (iw > 0 && ih > 0) {
      set(q.shape2, iw, ih, 0, 0);
      hollow = insideOf({line.in, line.in, w - line.in, h - line.in}, inner);
    }
    set(q.shape3, inner[0], inner[1], inner[2], inner[3]);
  }
  pushParts(q, hollow, Inside::kHollow);
}

void Canvas2D::shadow(const Matrix& m, double w, double h, const Corners& corners,
                      const Shadow& s, bool cutOut, double opacity) {
  const double bw = w + 2 * s.spread;
  const double bh = h + 2 * s.spread;
  if (!(bw > 0 && bh > 0)) return;
  Quad q = shape(static_cast<int>(shaders::Kind::kShadow), m, opacity);
  if (!setPaint(q, Paint::solid(s.color), w, h)) return;
  Corners c = grown(corners, s.spread);
  for (double& v : c) v = std::min(v, std::min(bw, bh) / 2);
  set(q.shape0, w / 2 + s.x, h / 2 + s.y, bw / 2, bh / 2);
  set(q.shape1, c[0], c[1], c[2], c[3]);
  double sigma = 0;
  if (s.blur > 0) {
    const double pixel = kPixelSigma / std::max(scaleOf(m), 1e-9);
    sigma = std::sqrt(s.blur * s.blur / 4 + pixel * pixel);
  }
  if (cutOut) {
    set(q.shape2, sigma, w / 2, h / 2, 0);
    set(q.shape3, corners[0], corners[1], corners[2], corners[3]);
  } else {
    q.shape2[0] = f(sigma);
  }
  Box all{s.x - s.spread, s.y - s.spread, w + s.x + s.spread, h + s.y + s.spread};
  all.grow(kShadowReach * sigma);
  setCorners(q, all);
  // Where nothing of it is seen below the box itself, four strips around that are less to draw.
  const double round = std::max({corners[0], corners[1], corners[2], corners[3]});
  const double edge = round * 0.3 + 1 / std::max(scaleOf(m), 1e-9);
  const Box hidden{edge, edge, w - edge, h - edge};
  const double least = kHiddenShadow / std::max(scaleOf(m), 1e-9);
  const Box whole{q.quad[0], q.quad[1], q.quad[2], q.quad[3]};
  const bool unseen = cutOut || (opacity >= 1 && blend_ == Blend::kNormal);
  if (!unseen || !straight(m) || !whole.holds(hidden) || hidden.width() < least ||
      hidden.height() < least) {
    push(q);
    return;
  }
  const auto strip = [&](double x0, double y0, double x1, double y1) {
    set(q.quad, x0, y0, x1, y1);
    push(q);
  };
  strip(whole.x0, whole.y0, whole.x1, hidden.y0);
  strip(whole.x0, hidden.y0, hidden.x0, hidden.y1);
  strip(hidden.x1, hidden.y0, whole.x1, hidden.y1);
  strip(whole.x0, hidden.y1, whole.x1, whole.y1);
}

void Canvas2D::arc(const Matrix& m, double w, double h, double start, double end, double thickness,
                   bool round, const Paint& with, double opacity) {
  const double outer = std::min(w, h) / 2;
  const double thick = std::min(std::max(0.0, thickness), outer);
  const double sweep = end - start;
  if (!(outer > 0) || !(thick > 0) || sweep == 0 || !std::isfinite(sweep)) return;
  Quad q = shape(static_cast<int>(shaders::Kind::kArc), m, opacity);
  if (!setPaint(q, with, w, h)) return;
  const double cx = w / 2;
  const double cy = h / 2;
  // Round ends reach no further out than the ring.
  Box all{cx - outer, cy - outer, cx + outer, cy + outer};
  if (std::fabs(sweep) < 360) {
    // Only as far as the arc goes: its ends, and where it is furthest to a side.
    const double from = std::min(start, end);
    const double to = std::max(start, end);
    Box reach;
    const auto add = [&](double degrees) {
      const double a = (degrees - 90) * kPi / 180;
      for (const double r : {outer - thick, outer}) {
        reach.add(cx + r * std::cos(a), cy + r * std::sin(a));
      }
    };
    add(from);
    add(to);
    for (double side = std::ceil(from / 90) * 90; side < to; side += 90) add(side);
    if (round) reach.grow(thick / 2);
    all.cut(reach);
  }
  setCorners(q, all);
  set(q.shape0, cx, cy, outer - thick / 2, thick / 2);
  const double middle = ((start + end) / 2 - 90) * kPi / 180;
  set(q.shape1, std::fabs(sweep) >= 360 ? 4 : std::fabs(sweep) / 2 * kPi / 180, std::cos(middle),
      std::sin(middle), round ? 1 : 0);
  const double half = (outer - thick) * (1 - kCornerInset);
  pushParts(q, half > 0 ? Box{cx - half, cy - half, cx + half, cy + half} : Box{},
            Inside::kHollow);
}

void Canvas2D::mask(const MaskParts& parts, int x, int y, const Matrix& m, double w, double h,
                    const Paint& with, double opacity) {
  if (parts.empty()) return;
  Quad q = shape(static_cast<int>(shaders::Kind::kMask), Matrix{}, opacity);
  if (!setPaint(q, with, w, h)) return;
  masks.use(parts);
  const Matrix inv = m.inverse();
  set(q.shape0, inv.a, inv.b, inv.c, inv.d);
  for (const MaskPart& p : parts) {
    const double left = p.left + x;
    const double top = p.top + y;
    set(q.quad, left, top, left + p.width, top + p.height);
    set(q.shape1, p.x, p.y, p.x + p.width, p.y + p.height);
    set(q.shape2, inv.tx, inv.ty, p.solid ? 1 : 0, 0);
    push(q);
  }
}

void Canvas2D::picture(GLuint texture, Sampling sampling, const Matrix& m, const Box& at,
                       const std::array<double, 4>& uv, const Box& edge, Color tint,
                       double opacity) {
  if (texture == 0 || at.empty() || !(tint.a * opacity > 0)) return;
  Quad q = shape(static_cast<int>(shaders::Kind::kPicture), m, opacity);
  set(q.paint, tint.r * tint.a, tint.g * tint.a, tint.b * tint.a, tint.a);
  // Outer edges get room to be soft, and the picture goes on there.
  setCorners(q, at);
  if (at.x0 > edge.x0) q.quad[0] = f(at.x0);
  if (at.y0 > edge.y0) q.quad[1] = f(at.y0);
  if (at.x1 < edge.x1) q.quad[2] = f(at.x1);
  if (at.y1 < edge.y1) q.quad[3] = f(at.y1);
  const double ku = (uv[2] - uv[0]) / at.width();
  const double kv = (uv[3] - uv[1]) / at.height();
  set(q.shape0, uv[0] + (q.quad[0] - at.x0) * ku, uv[1] + (q.quad[1] - at.y0) * kv,
      uv[2] + (q.quad[2] - at.x1) * ku, uv[3] + (q.quad[3] - at.y1) * kv);
  set(q.shape1, (edge.x0 + edge.x1) / 2, (edge.y0 + edge.y1) / 2, edge.width() / 2,
      edge.height() / 2);
  pushParts(q, edge, Inside::kWhole, texture, sampling);
}

void Canvas2D::surface(GLuint texture, const Matrix& m, const Box& at, double u, double v,
                       Color tint, double opacity) {
  if (texture == 0 || at.empty() || !(opacity > 0)) return;
  Quad q = shape(static_cast<int>(shaders::Kind::kPicture), m, opacity);
  set(q.paint, tint.r * tint.a, tint.g * tint.a, tint.b * tint.a, tint.a);
  set(q.quad, at.x0, at.y0, at.x1, at.y1);
  set(q.shape0, 0, 0, u, v);
  pushParts(q, at, Inside::kWhole, texture);
}

}  // namespace artz::render
