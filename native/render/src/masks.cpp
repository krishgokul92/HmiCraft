#include "masks.h"

#include <algorithm>
#include <cstring>

namespace artz::render {

namespace {

constexpr int kWidth = 2048;
constexpr int kFirstRows = 512;
/** Below this many texels it does not matter what is kept. */
constexpr size_t kAlwaysKept = size_t{kWidth} * 1024;
/** Masks up to this size stay in one piece. */
constexpr int kOnePiece = 128;
constexpr int kTile = 64;

enum class Cover { kNone, kSome, kAll };

Cover coverOf(const Mask& mask, int x, int y, int w, int h) {
  uint8_t all = 255;
  uint8_t any = 0;
  for (int row = y; row < y + h; row++) {
    const uint8_t* p =
        mask.pixels.data() + static_cast<size_t>(row) * static_cast<size_t>(mask.width) + x;
    for (int i = 0; i < w; i++) {
      all &= p[i];
      any |= p[i];
    }
    if (any != 0 && all != 255) return Cover::kSome;
  }
  return any == 0 ? Cover::kNone : Cover::kAll;
}

}  // namespace

MaskSheet::~MaskSheet() {
  if (texture_ != 0) gl_.DeleteTextures(1, &texture_);
}

void MaskSheet::beginFrame() {
  const bool unused = texels_ > kAlwaysKept && used_ < texels_ / 4;
  // Some rows are left for the masks of a whole new screen. A drawing that fills the texture by
  // itself gains nothing from starting again.
  const bool nearlyFull = rows_ > 0 && rows_ > mostRows_ - mostRows_ / 8 &&
                          used_ < size_t{kWidth} * static_cast<size_t>(rows_) / 2;
  fresh_ = unused || nearlyFull || (missed_ && !fresh_);
  missed_ = false;
  if (fresh_) {
    shelves_.clear();
    free_.clear();
    rows_ = 0;
    texels_ = 0;
    changedFrom_ = changedTo_ = 0;
    epoch_++;
  }
  used_ = 0;
}

void MaskSheet::use(const MaskParts& parts) {
  for (const MaskPart& p : parts) {
    if (!p.solid) used_ += static_cast<size_t>(p.width) * static_cast<size_t>(p.height);
  }
}

void MaskSheet::release(MaskParts& parts) {
  for (const MaskPart& p : parts) {
    if (p.solid) continue;
    free_.push_back({p.x, p.y, p.width, p.height});
    texels_ -= static_cast<size_t>(p.width) * static_cast<size_t>(p.height);
  }
  parts.clear();
}

bool MaskSheet::place(MaskPart& part) {
  const auto area = [](int w, int h) { return static_cast<int64_t>(w) * h; };
  const int64_t needed = area(part.width, part.height);
  size_t found = free_.size();
  for (size_t i = 0; i < free_.size(); i++) {
    const Slot& s = free_[i];
    if (s.width < part.width || s.height < part.height) continue;
    if (area(s.width, s.height) > 2 * needed) continue;
    if (found == free_.size() ||
        area(s.width, s.height) < area(free_[found].width, free_[found].height)) {
      found = i;
    }
  }
  if (found < free_.size()) {
    part.x = free_[found].x;
    part.y = free_[found].y;
    free_[found] = free_.back();
    free_.pop_back();
    return true;
  }
  Shelf* best = nullptr;
  for (Shelf& s : shelves_) {
    if (s.height < part.height || s.height > part.height * 5 / 4 + 4) continue;
    if (s.x + part.width > kWidth) continue;
    if (best == nullptr || s.height < best->height) best = &s;
  }
  if (best == nullptr) {
    if (mostRows_ == 0) {
      GLint most = 0;
      gl_.GetIntegerv(GL_MAX_TEXTURE_SIZE, &most);
      mostRows_ = std::min<int>(most, 8192);
    }
    const int height = (part.height + 3) / 4 * 4;
    if (rows_ + height > mostRows_) {
      missed_ = true;
      return false;
    }
    shelves_.push_back({rows_, height, 0});
    rows_ += height;
    best = &shelves_.back();
  }
  part.x = best->x;
  part.y = best->y;
  best->x += part.width;
  return true;
}

void MaskSheet::add(const Mask& mask, MaskParts& out) {
  out.clear();
  const auto put = [&](int x, int y, int w, int h, Cover cover) {
    MaskPart part;
    part.width = w;
    part.height = h;
    part.left = mask.left + x;
    part.top = mask.top + y;
    part.solid = cover == Cover::kAll;
    if (part.solid) {
      // Next to another one: one wider rectangle.
      if (!out.empty()) {
        MaskPart& before = out.back();
        if (before.solid && before.top == part.top && before.height == h &&
            before.left + before.width == part.left) {
          before.width += w;
          return;
        }
      }
    } else {
      if (w > kWidth || !place(part)) return;
      const size_t bytes = size_t{kWidth} * static_cast<size_t>(rows_);
      if (pixels_.size() < bytes) pixels_.resize(bytes);
      for (int row = 0; row < h; row++) {
        std::memcpy(
            pixels_.data() + static_cast<size_t>(part.y + row) * kWidth + part.x,
            mask.pixels.data() + static_cast<size_t>(y + row) * static_cast<size_t>(mask.width) + x,
            static_cast<size_t>(w));
      }
      if (changedTo_ == changedFrom_) {
        changedFrom_ = part.y;
        changedTo_ = part.y + h;
      } else {
        changedFrom_ = std::min(changedFrom_, part.y);
        changedTo_ = std::max(changedTo_, part.y + h);
      }
      texels_ += static_cast<size_t>(w) * static_cast<size_t>(h);
    }
    out.push_back(part);
  };
  if (mask.width <= 0 || mask.height <= 0) return;
  if (mask.width <= kOnePiece && mask.height <= kOnePiece) {
    put(0, 0, mask.width, mask.height, Cover::kSome);
    return;
  }
  for (int y = 0; y < mask.height; y += kTile) {
    const int h = std::min(kTile, mask.height - y);
    for (int x = 0; x < mask.width; x += kTile) {
      const int w = std::min(kTile, mask.width - x);
      const Cover cover = coverOf(mask, x, y, w, h);
      if (cover != Cover::kNone) put(x, y, w, h, cover);
    }
  }
}

void MaskSheet::upload() {
  if (texture_ != 0 && changedTo_ == changedFrom_) return;
  gl_.ActiveTexture(GL_TEXTURE0);
  gl_.PixelStorei(GL_UNPACK_ALIGNMENT, 1);
  if (texture_ == 0 || rows_ > textureRows_) {
    // Places stay the same in a taller texture.
    if (texture_ != 0) gl_.DeleteTextures(1, &texture_);
    textureRows_ = std::max(textureRows_, kFirstRows);
    while (textureRows_ < rows_) textureRows_ *= 2;
    gl_.GenTextures(1, &texture_);
    gl_.BindTexture(GL_TEXTURE_2D, texture_);
    gl_.TexStorage2D(GL_TEXTURE_2D, 1, GL_R8, kWidth, textureRows_);
    gl_.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    gl_.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    changedFrom_ = 0;
    changedTo_ = rows_;
  } else {
    gl_.BindTexture(GL_TEXTURE_2D, texture_);
  }
  if (changedTo_ > changedFrom_) {
    gl_.TexSubImage2D(GL_TEXTURE_2D, 0, 0, changedFrom_, kWidth, changedTo_ - changedFrom_, GL_RED,
                      GL_UNSIGNED_BYTE, pixels_.data() + static_cast<size_t>(changedFrom_) * kWidth);
  }
  changedFrom_ = changedTo_ = 0;
}

}  // namespace artz::render
