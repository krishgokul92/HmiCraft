#include "artz/text/layout.h"

#include <hb.h>

#include <algorithm>
#include <cmath>

namespace artz::text {

namespace {

/** Tolerance when a line is compared with the space it has: layout values are not rounded. */
constexpr double kWrapEpsilon = 0.01;
constexpr double kShrinkStep = 0.5;
/** The box of a letter in whole pixels: room on both sides. */
constexpr double kRoomX = 0.25;
constexpr std::string_view kEllipsis = "\xE2\x80\xA6";

char32_t decode(std::string_view s, size_t& i) {
  const auto at = [&](size_t k) { return static_cast<unsigned char>(s[k]); };
  const unsigned char c = at(i);
  int more = c < 0x80 ? 0 : c < 0xE0 ? 1 : c < 0xF0 ? 2 : 3;
  char32_t v = more == 0 ? c : more == 1 ? c & 0x1Fu : more == 2 ? c & 0x0Fu : c & 0x07u;
  i++;
  for (; more > 0 && i < s.size() && (at(i) & 0xC0) == 0x80; more--, i++) {
    v = (v << 6) | (at(i) & 0x3Fu);
  }
  return v;
}

/** True for characters that belong to the one before them (accents, joiners, skin tones). */
bool continues(char32_t c) {
  if (c < 0x300) return false;
  if (c == 0x200D || (c >= 0xFE00 && c <= 0xFE0F) || (c >= 0x1F3FB && c <= 0x1F3FF)) return true;
  switch (hb_unicode_general_category(hb_unicode_funcs_get_default(), c)) {
    case HB_UNICODE_GENERAL_CATEGORY_NON_SPACING_MARK:
    case HB_UNICODE_GENERAL_CATEGORY_ENCLOSING_MARK:
    case HB_UNICODE_GENERAL_CATEGORY_SPACING_MARK:
      return true;
    default:
      return false;
  }
}

/** Byte offsets where user-perceived characters start, and the end of the text. */
std::vector<size_t> characters(std::string_view s) {
  std::vector<size_t> out;
  bool joined = false;
  for (size_t i = 0; i < s.size();) {
    const size_t start = i;
    const char32_t c = decode(s, i);
    if (out.empty() || (!continues(c) && !joined)) out.push_back(start);
    joined = c == 0x200D;
  }
  out.push_back(s.size());
  return out;
}

bool isSpace(char c) { return c == ' ' || c == '\t'; }

std::string_view trimEnd(std::string_view s) {
  while (!s.empty() && isSpace(s.back())) s.remove_suffix(1);
  return s;
}

/** Largest k in [lo, hi] with ok(k), where ok is true and then false; lo - 1 if there is none. */
template <typename Ok>
int lastTrue(int lo, int hi, Ok ok) {
  int best = lo - 1;
  while (lo <= hi) {
    const int mid = (lo + hi) / 2;
    if (ok(mid)) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

}  // namespace

struct Typesetter::Impl {
  FontLibrary& fonts;
  hb_buffer_t* buffer = hb_buffer_create();

  explicit Impl(FontLibrary& f) : fonts(f) {}
  ~Impl() { hb_buffer_destroy(buffer); }

  struct Run {
    double advance = 0;
    double inkLeft = std::numeric_limits<double>::infinity();
    double inkRight = -std::numeric_limits<double>::infinity();
  };

  /**
   * Shapes `text` word by word: a space never changes the distance to its neighbors, so the width
   * of a word does not depend on what stands next to it.
   */
  void run(const FontSpec& font, std::string_view text, Run& r, std::vector<PlacedGlyph>* out) {
    const auto& faces = fonts.faces(font);
    if (faces.empty()) return;
    for (size_t i = 0; i < text.size();) {
      size_t end = i + 1;
      if (isSpace(text[i])) {
        word(font, faces, " ", r, out);
      } else {
        while (end < text.size() && !isSpace(text[end])) end++;
        word(font, faces, text.substr(i, end - i), r, out);
      }
      i = end;
    }
  }

  /** Shapes a word, each character with the first face that has it. */
  void word(const FontSpec& font, const std::vector<std::shared_ptr<const Face>>& faces,
            std::string_view text, Run& r, std::vector<PlacedGlyph>* out) {
    size_t start = 0;
    const Face* current = nullptr;
    const auto flush = [&](size_t end) {
      if (current != nullptr && end > start) shapeRun(font, *current, text, start, end, r, out);
      start = end;
    };
    for (size_t i = 0; i < text.size();) {
      const size_t at = i;
      const char32_t c = decode(text, i);
      if (current != nullptr && continues(c)) continue;
      const Face* face = faces.front().get();
      for (const auto& f : faces) {
        if (f->hasGlyph(c)) {
          face = f.get();
          break;
        }
      }
      if (face != current) {
        flush(at);
        current = face;
      }
    }
    flush(text.size());
  }

  void shapeRun(const FontSpec& font, const Face& face, std::string_view text, size_t start,
                size_t end, Run& r, std::vector<PlacedGlyph>* out) {
    hb_buffer_clear_contents(buffer);
    hb_buffer_add_utf8(buffer, text.data(), static_cast<int>(text.size()),
                       static_cast<unsigned>(start), static_cast<int>(end - start));
    hb_buffer_guess_segment_properties(buffer);
    hb_shape(face.shaper(), buffer, nullptr, 0);
    unsigned count = 0;
    const hb_glyph_info_t* info = hb_buffer_get_glyph_infos(buffer, &count);
    const hb_glyph_position_t* pos = hb_buffer_get_glyph_positions(buffer, &count);
    int scaleX = 0;
    int scaleY = 0;
    hb_font_get_scale(face.shaper(), &scaleX, &scaleY);
    const double k = font.size / scaleX;
    for (unsigned i = 0; i < count; i++) {
      const double x = r.advance + pos[i].x_offset * k;
      const double y = -pos[i].y_offset * k;
      hb_glyph_extents_t box;
      if (hb_font_get_glyph_extents(face.shaper(), info[i].codepoint, &box) != 0 &&
          box.width != 0) {
        // The box of each letter counts in whole pixels, with room for its place between two
        // pixels. Browsers do the same, so texts keep the width and the line breaks they had.
        double left = box.x_bearing * k;
        double right = (box.x_bearing + box.width) * k;
        if (face.slanted()) slantedBox(face, info[i].codepoint, k, left, right);
        r.inkLeft = std::min(r.inkLeft, x + std::floor(left - kRoomX));
        r.inkRight = std::max(r.inkRight, x + std::ceil(right + kRoomX));
      }
      if (out != nullptr) {
        out->push_back({&face, info[i].codepoint, static_cast<float>(x), static_cast<float>(y)});
      }
      r.advance += pos[i].x_advance * k;
    }
  }

  /** Left and right of a slanted letter: from its outline, the slanted box would be too wide. */
  static void slantedBox(const Face& face, uint32_t glyph, double k, double& left, double& right) {
    struct Box {
      double left = std::numeric_limits<double>::infinity();
      double right = -std::numeric_limits<double>::infinity();
      void add(float x, float y) {
        const double at = x + kSlant * y;
        left = std::min(left, at);
        right = std::max(right, at);
      }
    };
    static hb_draw_funcs_t* const draw = [] {
      hb_draw_funcs_t* d = hb_draw_funcs_create();
      hb_draw_funcs_set_move_to_func(
          d,
          [](hb_draw_funcs_t*, void* b, hb_draw_state_t*, float x, float y, void*) {
            static_cast<Box*>(b)->add(x, y);
          },
          nullptr, nullptr);
      hb_draw_funcs_set_line_to_func(
          d,
          [](hb_draw_funcs_t*, void* b, hb_draw_state_t*, float x, float y, void*) {
            static_cast<Box*>(b)->add(x, y);
          },
          nullptr, nullptr);
      hb_draw_funcs_set_quadratic_to_func(
          d,
          [](hb_draw_funcs_t*, void* b, hb_draw_state_t*, float cx, float cy, float x, float y,
             void*) {
            static_cast<Box*>(b)->add(cx, cy);
            static_cast<Box*>(b)->add(x, y);
          },
          nullptr, nullptr);
      hb_draw_funcs_make_immutable(d);
      return d;
    }();
    Box box;
    hb_font_draw_glyph(face.shaper(), glyph, draw, &box);
    if (box.right < box.left) return;
    left = box.left * k;
    right = box.right * k;
  }

  /** The widest digit ('0' if all are equal). */
  char widestDigit(FontSpec font) {
    font.tabular = false;
    font.letterSpacing = 0;
    char best = '0';
    double width = -1;
    for (char d = '0'; d <= '9'; d++) {
      const double w = line(font, std::string_view(&d, 1), false).width;
      if (w > width + 1e-9) {
        best = d;
        width = w;
      }
    }
    return best;
  }

  Line line(const FontSpec& font, std::string_view text, bool place) {
    Line out;
    out.text = text;
    if (text.empty() || !(font.size > 0)) return out;
    std::string digits;
    if (font.tabular) {
      const char widest = widestDigit(font);
      digits = text;
      for (char& c : digits) {
        if (c >= '0' && c <= '9') c = widest;
      }
    }
    const std::string_view measured = font.tabular ? std::string_view(digits) : text;
    const bool single = font.tabular || font.letterSpacing != 0;
    if (place) out.faces = fonts.faces(font);
    Run r;
    run(font, measured, r, place && !single ? &out.glyphs : nullptr);
    const auto chars = characters(text);
    const double spacing = static_cast<double>(chars.size() - 2) * font.letterSpacing;
    const double ink = r.inkRight > r.inkLeft ? r.inkRight - r.inkLeft : 0;
    out.width = r.advance > 0 ? std::max(r.advance, ink) + spacing : ink;
    if (place && single) placeSingly(font, text, measured, chars, r.advance, out);
    return out;
  }

  /**
   * Character by character: the place of each comes from the width of what follows it, so kerning
   * stays; tabular digits are centered in their cells.
   */
  void placeSingly(const FontSpec& font, std::string_view text, std::string_view measured,
                   const std::vector<size_t>& chars, double whole, Line& out) {
    for (size_t i = 0; i + 1 < chars.size(); i++) {
      const std::string_view one = text.substr(chars[i], chars[i + 1] - chars[i]);
      Run rest;
      run(font, measured.substr(chars[i]), rest, nullptr);
      double x = whole - rest.advance + static_cast<double>(i) * font.letterSpacing;
      Run glyph;
      const size_t first = out.glyphs.size();
      run(font, one, glyph, &out.glyphs);
      if (font.tabular && one.size() == 1 && one[0] >= '0' && one[0] <= '9') {
        Run cell;
        run(font, measured.substr(chars[i], 1), cell, nullptr);
        x += (cell.advance - glyph.advance) / 2;
      }
      for (size_t g = first; g < out.glyphs.size(); g++) {
        out.glyphs[g].x += static_cast<float>(x);
      }
    }
  }

  void wrapParagraph(const FontSpec& font, std::string_view p, double limit,
                     std::vector<std::string>& out) {
    const auto fits = [&](std::string_view s) { return line(font, s, false).width <= limit; };
    std::string current;
    size_t i = 0;
    while (i < p.size()) {
      size_t end = i;
      while (end < p.size() && isSpace(p[end]) == isSpace(p[i])) end++;
      const std::string_view token = p.substr(i, end - i);
      i = end;
      if (isSpace(token[0])) {
        // Spaces never cause a break; at the end of a line they hang (are trimmed).
        current += token;
        continue;
      }
      const std::string candidate = current + std::string(token);
      if (fits(trimEnd(candidate))) {
        current = candidate;
        continue;
      }
      const std::string_view done = trimEnd(current);
      if (!done.empty()) out.emplace_back(done);
      current.clear();
      // A word wider than the line breaks between characters, at least one per line.
      std::string_view word = token;
      while (!word.empty()) {
        if (fits(word)) {
          current = word;
          break;
        }
        const auto chars = characters(word);
        const int n = static_cast<int>(chars.size()) - 1;
        const int k = std::max(1, lastTrue(1, n, [&](int m) {
                                 return fits(word.substr(0, chars[static_cast<size_t>(m)]));
                               }));
        if (k >= n) {
          current = word;
          break;
        }
        out.emplace_back(word.substr(0, chars[static_cast<size_t>(k)]));
        word = word.substr(chars[static_cast<size_t>(k)]);
      }
    }
    out.emplace_back(trimEnd(current));
  }

  std::vector<std::string> breakLines(const FontSpec& font, std::string_view text,
                                      double maxWidth) {
    std::vector<std::string> out;
    const double limit = std::max(0.0, maxWidth) + kWrapEpsilon;
    size_t start = 0;
    for (size_t i = 0;; i++) {
      if (i < text.size() && text[i] != '\n' && text[i] != '\r') continue;
      const std::string_view p = text.substr(start, i - start);
      if (std::isinf(maxWidth)) {
        out.emplace_back(p);
      } else {
        wrapParagraph(font, p, limit, out);
      }
      if (i >= text.size()) break;
      if (text[i] == '\r' && i + 1 < text.size() && text[i + 1] == '\n') i++;
      start = i + 1;
    }
    return out;
  }

  std::string ellipsize(const FontSpec& font, const std::string& s, double maxWidth, bool force) {
    const double limit = std::max(0.0, maxWidth) + kWrapEpsilon;
    if (!force && line(font, s, false).width <= limit) return s;
    const auto chars = characters(s);
    const auto cut = [&](int k) {
      return std::string(trimEnd(std::string_view(s).substr(0, chars[static_cast<size_t>(k)]))) +
             std::string(kEllipsis);
    };
    const int k = lastTrue(1, static_cast<int>(chars.size()) - 1,
                           [&](int n) { return line(font, cut(n), false).width <= limit; });
    return k >= 1 ? cut(k) : std::string(kEllipsis);
  }
};

Typesetter::Typesetter(FontLibrary& fonts) : impl_(std::make_unique<Impl>(fonts)) {}
Typesetter::~Typesetter() = default;

Line Typesetter::shape(const FontSpec& font, std::string_view text) {
  return impl_->line(font, text, true);
}

double Typesetter::width(const FontSpec& font, std::string_view text) {
  return impl_->line(font, text, false).width;
}

Metrics Typesetter::measure(const FontSpec& font, std::string_view text, double lineHeight,
                            double maxWidth) {
  Metrics m;
  for (const std::string& s : impl_->breakLines(font, text, maxWidth)) {
    m.lines.push_back(impl_->line(font, s, false));
    m.width = std::max(m.width, m.lines.back().width);
  }
  m.height = static_cast<double>(m.lines.size()) * font.size * lineHeight;
  return m;
}

Block Typesetter::block(const BlockInput& in) {
  Impl& t = *impl_;
  const double wrapWidth = in.wrap ? in.width : std::numeric_limits<double>::infinity();
  FontSpec font = in.font;
  font.size = std::max(0.0, font.size);
  if (in.overflow == Overflow::kShrink) {
    const double smallest = std::max(0.0, std::min(in.minFontSize, font.size));
    const int steps = static_cast<int>(std::floor((font.size - smallest) / kShrinkStep + 1e-9));
    const double full = font.size;
    const auto fits = [&](int k) {
      FontSpec f = font;
      f.size = full - k * kShrinkStep;
      const auto lines = t.breakLines(f, in.text, wrapWidth);
      if (in.maxLines > 0 && lines.size() > static_cast<size_t>(in.maxLines)) return false;
      if (static_cast<double>(lines.size()) * f.size * in.lineHeight > in.height + kWrapEpsilon) {
        return false;
      }
      return std::all_of(lines.begin(), lines.end(), [&](const std::string& s) {
        return t.line(f, s, false).width <= in.width + kWrapEpsilon;
      });
    };
    if (!fits(0)) {
      const int lastMiss = lastTrue(1, steps, [&](int k) { return !fits(k); });
      font.size = full - std::min(steps, std::max(1, lastMiss + 1)) * kShrinkStep;
    }
  }
  Block b;
  b.fontSize = font.size;
  b.lineHeightPx = font.size * in.lineHeight;
  auto lines = t.breakLines(font, in.text, wrapWidth);
  double allowed = in.maxLines > 0 ? in.maxLines : std::numeric_limits<double>::infinity();
  if (in.overflow == Overflow::kEllipsis && b.lineHeightPx > 0) {
    const double room = std::floor((in.height + kWrapEpsilon) / b.lineHeightPx);
    allowed = std::min(allowed, std::max(1.0, room));
  }
  b.truncated = static_cast<double>(lines.size()) > allowed;
  if (b.truncated) lines.resize(static_cast<size_t>(allowed));
  for (size_t i = 0; i < lines.size(); i++) {
    if (in.overflow == Overflow::kEllipsis) {
      lines[i] = t.ellipsize(font, lines[i], in.width, b.truncated && i + 1 == lines.size());
    }
    b.lines.push_back(t.line(font, lines[i], true));
  }
  return b;
}

FontHeight Typesetter::fontHeight(const FontSpec& font) {
  const auto& faces = impl_->fonts.faces(font);
  if (faces.empty()) return {};
  hb_font_t* shaper = faces.front()->shaper();
  hb_font_extents_t extents;
  if (hb_font_get_h_extents(shaper, &extents) == 0) return {};
  int scaleX = 0;
  int scaleY = 0;
  hb_font_get_scale(shaper, &scaleX, &scaleY);
  const double k = font.size / scaleY;
  return {std::round(extents.ascender * k), std::round(-extents.descender * k)};
}

}  // namespace artz::text
