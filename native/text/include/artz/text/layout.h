#pragma once
/**
 * Lines of text (05 § 5.4.4): shaping, widths, line breaks and overflow. Measuring and drawing use
 * the same shaped lines, so what fits when measured fits when drawn.
 */
#include <cstdint>
#include <limits>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "artz/text/font.h"

namespace artz::text {

struct PlacedGlyph {
  /** One of the faces of its line. */
  const Face* face;
  uint32_t glyph;
  /** From the start of the line and its baseline, px, y down. */
  float x;
  float y;
};

/** One line, shaped. */
struct Line {
  std::string text;
  std::vector<PlacedGlyph> glyphs;
  /** Holds the faces its glyphs are from. */
  std::vector<std::shared_ptr<const Face>> faces;
  /**
   * Width in px: the larger of the sum of the advances and the width of the ink, plus letter
   * spacing between characters (none after the last one).
   */
  double width = 0;
};

struct Metrics {
  std::vector<Line> lines;
  double width = 0;
  double height = 0;
};

/**
 * The ascent and descent the font itself names, in whole px as browsers count them: where a line
 * sits in its line box (05 § 5.4.4).
 */
struct FontHeight {
  double ascent = 0;
  double descent = 0;
};

enum class Overflow { kVisible, kClip, kEllipsis, kShrink };

struct BlockInput {
  std::string_view text;
  double width = 0;
  double height = 0;
  FontSpec font;
  /** Multiplier of the font size. */
  double lineHeight = 1.2;
  bool wrap = true;
  Overflow overflow = Overflow::kVisible;
  /** 0: no limit. */
  int maxLines = 0;
  double minFontSize = 8;
};

struct Block {
  std::vector<Line> lines;
  double fontSize = 0;
  double lineHeightPx = 0;
  bool truncated = false;
};

class Typesetter {
 public:
  explicit Typesetter(FontLibrary& fonts);
  ~Typesetter();

  Line shape(const FontSpec& font, std::string_view text);
  double width(const FontSpec& font, std::string_view text);
  /** Breaks at `maxWidth` (infinite: only at line breaks in the text). */
  Metrics measure(const FontSpec& font, std::string_view text, double lineHeight,
                  double maxWidth = std::numeric_limits<double>::infinity());
  Block block(const BlockInput& input);
  FontHeight fontHeight(const FontSpec& font);

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace artz::text
