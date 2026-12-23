#pragma once
/**
 * The texture with the masks of letters and paths: how much of each pixel they cover.
 *
 * Large masks are cut into tiles. Tiles with nothing in them are left out and covered ones need no
 * texture, so a shape as large as the screen only takes the space of its edges.
 */
#include <cstdint>
#include <vector>

#include "artz/render/gl.h"
#include "raster.h"

namespace artz::render {

/** A rectangle of a mask. */
struct MaskPart {
  /** Its place in the texture. */
  int x = 0, y = 0;
  int width = 0, height = 0;
  /** Its place in the drawing, as in `Mask`. */
  int left = 0, top = 0;
  /** Every pixel is covered; it is not in the texture. */
  bool solid = false;
};

/** A mask in the texture. It belongs to one `epoch` of the sheet. */
using MaskParts = std::vector<MaskPart>;

class MaskSheet {
 public:
  explicit MaskSheet(const Gl& gl) : gl_(gl) {}
  ~MaskSheet();
  MaskSheet(const MaskSheet&) = delete;
  MaskSheet& operator=(const MaskSheet&) = delete;

  /**
   * Forgets everything when there is much and most of it was not used in the last frame, or when
   * the texture gets full: the gaps between masks of changing sizes add up. All masks are then made
   * again: `epoch` is another one.
   */
  void beginFrame();
  uint32_t epoch() const { return epoch_; }

  void add(const Mask& mask, MaskParts& out);
  /** Gives the space of a mask to others and empties it. Its epoch must be the current one. */
  void release(MaskParts& parts);
  /** Says that a mask is drawn in this frame. */
  void use(const MaskParts& parts);

  /** Brings the texture up to date. */
  void upload();
  GLuint texture() const { return texture_; }

 private:
  struct Shelf {
    int y, height, x;
  };
  struct Slot {
    int x, y, width, height;
  };
  bool place(MaskPart& part);

  const Gl& gl_;
  GLuint texture_ = 0;
  /** Rows of the texture there is, and the rows that are needed. */
  int textureRows_ = 0;
  int rows_ = 0;
  int mostRows_ = 0;
  std::vector<uint8_t> pixels_;
  /** Rows that changed since the last upload. */
  int changedFrom_ = 0, changedTo_ = 0;
  std::vector<Shelf> shelves_;
  std::vector<Slot> free_;
  size_t texels_ = 0;
  size_t used_ = 0;
  /** A mask of the last frame found no place. */
  bool missed_ = false;
  /** The last frame began with an empty texture. */
  bool fresh_ = false;
  uint32_t epoch_ = 1;
};

}  // namespace artz::render
