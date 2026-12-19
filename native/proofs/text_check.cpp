/**
 * Stage 0: are texts as wide as in today's engine, and do they break at the same places?
 *   proof_text <texts.hcr> [limit px]
 */
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <utility>
#include <vector>

#include "common/recording.h"
#include "artz/text/layout.h"

int main(int argc, char** argv) {
  if (argc < 2) return 2;
  const double limit = argc > 2 ? std::atof(argv[2]) : 0.1;
  const proof::Recording rec = proof::parseRecording(proof::readFile(argv[1]));
  artz::text::FontLibrary fonts;
  for (const auto& f : rec.files) fonts.add("Inter", f.data.data(), f.data.size());
  artz::text::Typesetter type(fonts);

  size_t breaks = 0;
  uint64_t check = 1469598103934665603ull;
  std::vector<std::pair<double, std::string>> worst;
  double sum = 0;
  std::vector<double> all;
  const auto& samples = rec.root["samples"].list;
  for (const auto& s : samples) {
    const auto& style = s["style"];
    artz::text::FontSpec font;
    font.family = style["fontFamily"].str();
    font.size = style["fontSize"].num();
    font.weight = static_cast<int>(style["fontWeight"].num());
    font.italic = style["fontStyle"].str() == "italic";
    font.letterSpacing = style["letterSpacing"].num();
    font.tabular = style["tabularNumbers"].flag();
    const std::string text = s["text"].str();
    const auto m = s["maxWidth"].isNull() ? type.measure(font, text, 1.2)
                                          : type.measure(font, text, 1.2, s["maxWidth"].num());
    const auto& expected = s["expected"]["lineWidths"].list;
    if (expected.size() != m.lines.size()) {
      if (breaks++ < 5) {
        std::printf("lines: %zu, today %zu: \"%s\" %g px\n", m.lines.size(), expected.size(),
                    text.c_str(), font.size);
      }
      continue;
    }
    for (size_t i = 0; i < expected.size(); i++) {
      const double d = m.lines[i].width - expected[i].number;
      uint64_t bits = 0;
      std::memcpy(&bits, &m.lines[i].width, 8);
      check = (check ^ bits) * 1099511628211ull;
      sum += std::fabs(d);
      all.push_back(std::fabs(d));
      if (std::fabs(d) > limit) {
        char line[512];
        std::snprintf(line, sizeof line,
                      "%+.3f px (%.3f, today %.3f) %g px, weight %d%s%s, spacing %g: \"%s\"", d,
                      m.lines[i].width, expected[i].number, font.size, font.weight,
                      font.italic ? ", italic" : "", font.tabular ? ", tabular" : "",
                      font.letterSpacing, m.lines[i].text.c_str());
        worst.emplace_back(std::fabs(d), line);
      }
    }
  }
  if (all.empty()) return 2;
  // One number for all widths: equal in two builds means every bit is equal.
  std::printf("check number of all widths: %016llx\n", static_cast<unsigned long long>(check));
  std::sort(worst.rbegin(), worst.rend());
  for (size_t i = 0; i < worst.size() && i < 25; i++) std::printf("%s\n", worst[i].second.c_str());
  std::sort(all.begin(), all.end());
  std::printf(
      "%zu texts, %zu lines; other line breaks: %zu; over %g px: %zu; mean %.4f, median %.4f, "
      "worst %.3f px\n",
      samples.size(), all.size(), breaks, limit, worst.size(), sum / static_cast<double>(all.size()),
      all[all.size() / 2], all.back());
  return breaks == 0 && worst.empty() ? 0 : 1;
}
