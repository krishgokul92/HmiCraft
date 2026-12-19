/**
 * Number formats, names of days and months, and plural rules (06 § 6.5, 02 § 2.11). Fixed data
 * from CLDR, not the system's, so every platform writes the same text.
 */
#pragma once

#include "artz/text.h"

namespace artz {

struct LocaleData {
  Text tag;
  Text decimal;
  Text group;
  /** Digits before the point from which on they are grouped. */
  uint32_t groupFrom;
  Text am;
  Text pm;
  /** January first. */
  Text months[12];
  Text monthsShort[12];
  /** Sunday first. */
  Text weekdays[7];
  Text weekdaysShort[7];
};

/** The data of a BCP 47 tag: the same tag, else the first of the same language, else en-US. */
const LocaleData& resolveLocale(Text tag);

/** CLDR plural categories, in CLDR's order. */
enum class PluralCategory : uint8_t { kZero, kOne, kTwo, kFew, kMany, kOther };

/** "zero", "one", … */
Text pluralCategoryName(PluralCategory category);

/** Sets of CLDR plural rules, named after the first language that uses them. */
enum class PluralRule : uint8_t {
  kOther, kAm, kFf, kPt, kEn, kIt, kEs, kFr, kSi, kAk, kTzm, kAf, kDa, kIs, kMk, kCeb, kLv, kLag,
  kKsh, kHe, kIu, kShi, kRo, kBs, kGd, kSl, kDsb, kCs, kPl, kBe, kLt, kRu, kBr, kMt, kGa, kGv, kKw,
  kAr, kCy
};

/** The rules of a BCP 47 tag; `kOther` (only "other") for a language without rules. */
PluralRule resolvePluralRule(Text tag);

/** The plural category of a number. NaN and infinities are "other". */
PluralCategory pluralCategory(PluralRule rule, double x);

}  // namespace artz
