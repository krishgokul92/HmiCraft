#include "artz/text_case.h"

#include <algorithm>
#include <iterator>

namespace artz {
namespace {

/** `count` characters from `first` on, `step` apart, whose other case is `delta` further. */
struct CaseRun {
  char32_t first;
  int32_t delta;
  uint16_t count;
  uint16_t step;
};

/** A character that becomes several; unused units are 0. */
struct SpecialCase {
  char32_t from;
  char16_t to[3];
};

struct CodeRange {
  char32_t first;
  char32_t last;
};

#include "text_case_tables.inc"

constexpr char32_t kSigma = 0x03a3;
constexpr char32_t kSmallSigma = 0x03c3;
constexpr char32_t kFinalSigma = 0x03c2;

template <size_t N>
char32_t mapped(const CaseRun (&runs)[N], char32_t c) {
  const CaseRun* next = std::upper_bound(std::begin(runs), std::end(runs), c,
                                         [](char32_t x, const CaseRun& r) { return x < r.first; });
  if (next == std::begin(runs)) return c;
  const CaseRun& run = *(next - 1);
  const char32_t distance = c - run.first;
  if (distance % run.step != 0 || distance / run.step >= run.count) return c;
  return static_cast<char32_t>(static_cast<int32_t>(c) + run.delta);
}

template <size_t N>
const SpecialCase* special(const SpecialCase (&cases)[N], char32_t c) {
  const SpecialCase* found =
      std::lower_bound(std::begin(cases), std::end(cases), c,
                       [](const SpecialCase& s, char32_t x) { return s.from < x; });
  return found != std::end(cases) && found->from == c ? found : nullptr;
}

template <size_t N>
bool inRanges(const CodeRange (&ranges)[N], char32_t c) {
  const CodeRange* found =
      std::lower_bound(std::begin(ranges), std::end(ranges), c,
                       [](const CodeRange& r, char32_t x) { return r.last < x; });
  return found != std::end(ranges) && found->first <= c;
}

/** The character that ends before position `end`. */
char32_t codePointBefore(Text text, uint32_t end) {
  if (end >= 2 && codePointAt(text, end - 2) > 0xffff) return codePointAt(text, end - 2);
  return text[end - 1];
}

/** The sigma at `at` ends a word: a letter stands before it and none after it. */
bool endsWord(Text text, uint32_t at) {
  bool letterBefore = false;
  for (uint32_t i = at; i > 0;) {
    const char32_t c = codePointBefore(text, i);
    i -= c > 0xffff ? 2 : 1;
    if (inRanges(kCaseIgnorable, c)) continue;
    letterBefore = inRanges(kCased, c);
    break;
  }
  if (!letterBefore) return false;
  for (uint32_t i = at + 1; i < text.length();) {
    const char32_t c = codePointAt(text, i);
    i += c > 0xffff ? 2 : 1;
    if (!inRanges(kCaseIgnorable, c)) return !inRanges(kCased, c);
  }
  return true;
}

template <size_t Runs, size_t Specials>
Value convert(const Value& value, char32_t firstAscii, int32_t asciiDelta,
              const CaseRun (&runs)[Runs], const SpecialCase (&specials)[Specials]) {
  const Text text = value.asText();
  TextBuilder out;
  for (uint32_t i = 0; i < text.length() && !out.failed(); i++) {
    const uint32_t at = i;
    const char32_t c = codePointAt(text, at);
    if (c > 0xffff) i++;
    if (c < 0x80) {
      const bool other = c >= firstAscii && c < firstAscii + 26;
      out.append(static_cast<char16_t>(static_cast<int32_t>(c) + (other ? asciiDelta : 0)));
    } else if (const SpecialCase* s = special(specials, c)) {
      for (const char16_t unit : s->to) {
        if (unit != 0) out.append(unit);
      }
    } else {
      const char32_t to = mapped(runs, c);
      const bool finalSigma = c == kSigma && to == kSmallSigma && endsWord(text, at);
      out.append(finalSigma ? kFinalSigma : to);
    }
  }
  return out.finish();
}

}  // namespace

Value upperCase(const Value& text) {
  return convert(text, U'a', 'A' - 'a', kUpperRuns, kUpperSpecial);
}

Value lowerCase(const Value& text) {
  return convert(text, U'A', 'a' - 'A', kLowerRuns, kLowerSpecial);
}

}  // namespace artz
