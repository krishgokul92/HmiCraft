#pragma once
/**
 * The 2D renderer below the nodes: shapes, masks and pictures as quads, with their clips.
 *
 * Quads are collected until their target is complete and then drawn together, so a graphics chip
 * that works in tiles never has to leave a target half done, and every buffer and texture is
 * written once before it is read.
 */
#include <array>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <memory>
#include <string>
#include <vector>

#include "artz/render/gl.h"
#include "artz/render/renderer2d.h"
#include "artz/render/scene.h"
#include "masks.h"

namespace artz::render {

/** The number of px that a length of 1 takes on average. */
double scaleOf(const Matrix& m);
/** Whether the axes stay horizontal and vertical. */
bool straight(const Matrix& m);

struct Box {
  double x0 = std::numeric_limits<double>::infinity();
  double y0 = std::numeric_limits<double>::infinity();
  double x1 = -std::numeric_limits<double>::infinity();
  double y1 = -std::numeric_limits<double>::infinity();

  bool empty() const { return !(x1 > x0 && y1 > y0); }
  double width() const { return x1 - x0; }
  double height() const { return y1 - y0; }
  void add(double x, double y);
  /** Adds `b` seen through `m`. */
  void add(const Box& b, const Matrix& m);
  void grow(double by);
  /** Keeps what is also in `b`. */
  void cut(const Box& b);
  bool holds(const Box& b) const {
    return b.x0 >= x0 && b.y0 >= y0 && b.x1 <= x1 && b.y1 <= y1;
  }
  bool operator==(const Box& b) const {
    return x0 == b.x0 && y0 == b.y0 && x1 == b.x1 && y1 == b.y1;
  }
};

/** A texture that can be drawn into. Its first row is the top one. */
struct Surface {
  GLuint texture = 0;
  GLuint framebuffer = 0;
  int width = 0;
  int height = 0;
  bool floats = false;
};

/** How a picture is enlarged and made smaller. */
enum class Sampling : uint8_t { kSmooth, kSharp, kTiled };

using Corners = std::array<double, 4>;

/** One quad, as the shader reads it. */
struct Quad {
  float matrix[4];
  float tx, ty, kind, opacity;
  float quad[4];
  float shape0[4];
  float shape1[4];
  float shape2[4];
  float shape3[4];
  float paint[4];
  /** `whole`: 1 where neither the edge of the shape nor a clip is near. */
  float paintKind, row, whole, unused;
};
static_assert(sizeof(Quad) == 9 * 16);

/** The box and the line of a stroke around it: `out` px outside the edge to `in` px inside. */
struct Outline {
  double out = 0, in = 0;
};

class Canvas2D {
 public:
  Canvas2D(const Gl& gl, FrameStats& stats) : gl(gl), stats(stats), masks(gl) {}
  ~Canvas2D();
  Canvas2D(const Canvas2D&) = delete;
  Canvas2D& operator=(const Canvas2D&) = delete;

  bool init(std::string& error);

  const Gl& gl;
  FrameStats& stats;
  MaskSheet masks;

  void beginFrame();

  // ---------------------------------------------------------------- targets

  struct Target {
    GLuint framebuffer = 0;
    int width = 0, height = 0;
    /** The px of the drawing at its upper left corner. */
    double x = 0, y = 0;
    /** The first row of the framebuffer is the lowest one, as on a screen. */
    bool screen = false;
    /** Premultiplied. */
    Color background;
  };
  /** Starts a drawing. What was being drawn waits; its clips do not count here. */
  void enter(const Target& target);
  /** Draws what was collected since `enter` and goes back. */
  void leave();
  /** Where a quad can still be seen, px. */
  const Box& visible() const { return jobs_.back().clips.back().visible; }

  // ---------------------------------------------------------------- clips

  /** Cuts off at a box. False when there are too many round or turned ones at once. */
  bool pushClip(const Matrix& m, double width, double height, const Corners& corners);
  void popClip();
  void setBlend(Blend blend) { blend_ = blend; }
  Blend blend() const { return blend_; }

  // ---------------------------------------------------------------- shapes

  /** A box or an ellipse, filled up to `less` px inside its edge. */
  void fill(const Matrix& m, double width, double height, const Corners& corners, bool ellipse,
            double less, const Paint& paint, double opacity);
  void stroke(const Matrix& m, double width, double height, const Corners& corners, bool ellipse,
              const Outline& line, const Paint& paint, double opacity);
  /** `cutOut`: there is no shadow below the box itself. Otherwise an opaque box is drawn on it. */
  void shadow(const Matrix& m, double width, double height, const Corners& corners,
              const Shadow& shadow, bool cutOut, double opacity);
  void arc(const Matrix& m, double width, double height, double start, double end,
           double thickness, bool round, const Paint& paint, double opacity);
  /** A mask moved by whole px. `m` and the size of the node: where its paint lies. */
  void mask(const MaskParts& parts, int x, int y, const Matrix& m, double width, double height,
            const Paint& paint, double opacity);
  /**
   * The part `uv` (left, top, right, bottom, 0 to 1) of a texture in `at`. `edge`: the box whose
   * edges are soft, for pictures of several parts.
   */
  void picture(GLuint texture, Sampling sampling, const Matrix& m, const Box& at,
               const std::array<double, 4>& uv, const Box& edge, Color tint, double opacity);
  /** A texture that covers whole px or is transparent at its edges. */
  void surface(GLuint texture, const Matrix& m, const Box& at, double u, double v, Color tint,
               double opacity);

  // ---------------------------------------------------------------- surfaces

  Surface take(int width, int height, bool floats);
  /** The next `take` may use it. */
  void give(const Surface& s);
  /** As `give`, but only in the next frame: collected quads still need it. */
  void giveLater(const Surface& s) {
    if (s.texture != 0) later_.push_back(s);
  }
  /**
   * What keeps surfaces between frames leaves them here when it goes, for example the glow of a
   * screen that was left; the next frame gives them back. Nodes also go while no graphics context
   * is current, so nothing is deleted at that time.
   */
  const std::shared_ptr<std::vector<Surface>> abandoned = std::make_shared<std::vector<Surface>>();
  bool floatTargets() const { return floatTargets_; }

  /** Runs a program over a whole surface. Its textures and uniforms are set. */
  void pass(GLuint program, const Surface& out);
  void bind(int unit, GLuint texture);

 private:
  struct Clip {
    Matrix inverse;
    double halfWidth = 0, halfHeight = 0;
    Corners corners{};
    /** Straight and without round corners: its box in px. */
    bool plain = false;
    Box device;
  };
  static constexpr int kMostClips = 4;
  struct Clips {
    std::array<Clip, kMostClips> list;
    int count = 0;
    Box visible;
    /** Number in `Job::clipStates`, once a quad needs it. */
    size_t state = SIZE_MAX;
  };
  struct Batch {
    size_t first = 0, count = 0;
    /** Number in `Job::clipStates`. */
    size_t clips = 0;
    Blend blend = Blend::kNormal;
    GLuint texture = 0;
    Sampling sampling = Sampling::kSmooth;
  };
  struct Job {
    Target target;
    std::vector<Quad> quads;
    std::vector<Batch> batches;
    std::vector<Clips> clipStates;
    /** The last one counts. */
    std::vector<Clips> clips;
    Blend blendBefore = Blend::kNormal;
  };
  struct Ramp {
    std::vector<Stop> stops;
    uint32_t frame = 0;
  };
  /** A surface that nothing uses, and the frame since when. */
  struct Spare {
    Surface surface;
    uint32_t frame = 0;
  };

  GLuint makeTexture(GLenum format, int width, int height, GLint filter);
  void destroy(Surface& s);
  /** Deletes the spare surfaces that no frame has needed for a while. */
  void trim();
  int rampRow(const std::vector<Stop>& stops);
  void uploadRamps();
  Quad shape(int kind, const Matrix& m, double opacity) const;
  bool setPaint(Quad& q, const Paint& p, double width, double height);
  static void setCorners(Quad& q, const Box& b);
  void push(const Quad& q, GLuint texture = 0, Sampling sampling = Sampling::kSmooth);
  /** What is known of the box `inside` of a shape: covered completely, or not at all. */
  enum class Inside : uint8_t { kWhole, kHollow };
  /** Pushes a large quad in parts, so that edges are only calculated where they are. */
  void pushParts(Quad q, Box inside, Inside what, GLuint texture = 0,
                 Sampling sampling = Sampling::kSmooth);
  void setClips(const Clips& clips);
  void setBlending(Blend blend);

  GLuint program_ = 0;
  struct {
    GLint view, clips, clipMatrix, clipPlace, clipCorners, rows;
  } at_{};
  GLuint quadArray_ = 0, emptyArray_ = 0, quadBuffer_ = 0;
  std::array<GLuint, 3> samplers_{};
  GLuint rampTexture_ = 0;
  int rampTextureRows_ = 0;
  std::vector<Ramp> ramps_;
  std::vector<uint16_t> rampTexels_;
  int rampsFrom_ = 0, rampsTo_ = 0;
  uint32_t frame_ = 1;
  Blend blend_ = Blend::kNormal;
  bool floatTargets_ = false;
  std::vector<Job> jobs_;
  /** Finished ones; their memory is used again. */
  std::vector<Job> spare_;
  /** The one that has waited longest is the first. */
  std::vector<Spare> pool_;
  std::vector<Surface> later_;
};

}  // namespace artz::render
