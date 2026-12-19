#include "artz/locale.h"

#include <cmath>

#include "artz/number.h"
#include "artz/text_case.h"

namespace artz {
namespace {

constexpr LocaleData kLocales[] = {
#include "locale_tables.inc"
};

char16_t lowerAscii(char16_t c) {
  return c >= 'A' && c <= 'Z' ? static_cast<char16_t>(c + ('a' - 'A')) : c;
}

/** Compares with a tag of our tables in any case, except that `text` is in lower case. */
bool isTag(Text text, Text tag) {
  if (text.length() != tag.length()) return false;
  for (uint32_t i = 0; i < text.length(); i++) {
    if (text[i] != lowerAscii(tag[i])) return false;
  }
  return true;
}

uint32_t languageLength(Text tag) {
  uint32_t n = 0;
  while (n < tag.length() && tag[n] != '-' && tag[n] != '_') n++;
  return n;
}

}  // namespace

const LocaleData& resolveLocale(Text tag) {
  // Lower case as in JavaScript: even the sign for Kelvin is a "k".
  const Value lower = lowerCase(Value::string(tag));
  if (lower.isNone()) return kLocales[0];
  const Text text = lower.asText();
  TextBuilder dashed;
  bool replaced = false;
  for (uint32_t i = 0; i < text.length(); i++) {
    const bool replace = !replaced && text[i] == '_';
    dashed.append(replace ? u'-' : text[i]);
    replaced = replaced || replace;
  }
  for (const LocaleData& locale : kLocales) {
    if (isTag(dashed.text(), locale.tag)) return locale;
  }
  const Text language = text.slice(0, languageLength(text));
  for (const LocaleData& locale : kLocales) {
    if (isTag(language, locale.tag.slice(0, languageLength(locale.tag)))) return locale;
  }
  return kLocales[0];
}

// ------------------------------------------------------------------ plural rules

namespace {

struct RuleLanguages {
  PluralRule rule;
  /** Codes in lower case, separated by spaces. */
  Text languages;
};

/** Languages without rules of their own use `kOther`, so they are not listed. */
constexpr RuleLanguages kRuleLanguages[] = {
    {PluralRule::kAm, "am as bn doi fa gu hi kn pcm zu"},
    {PluralRule::kFf, "ff hy kab"},
    {PluralRule::kPt, "pt"},
    {PluralRule::kEn, "ast de en et fi fy gl ia io lij nl sc sv sw ur yi"},
    {PluralRule::kIt, "ca it lld pt-pt scn vec"},
    {PluralRule::kEs, "es"},
    {PluralRule::kFr, "fr"},
    {PluralRule::kSi, "si"},
    {PluralRule::kAk, "ak bho csw guw ln mg nso pa ti wa"},
    {PluralRule::kTzm, "tzm"},
    {PluralRule::kAf,
     "af an asa az bal bem bez bg brx ce cgg chr ckb dv ee el eo eu fo fur gsw ha haw hu jgo jmc "
     "ka kaj kcg kk kkj kl ks ksb ku ky lb lg mas mgo ml mn mr nah nb nd ne nn nnh no nr ny nyn om "
     "or os pap ps rm rof rwk saq sd sdh seh sn so sq ss ssy st syr ta te teo tig tk tn tr ts ug "
     "uz ve vo vun wae xh xog"},
    {PluralRule::kDa, "da"},
    {PluralRule::kIs, "is"},
    {PluralRule::kMk, "mk"},
    {PluralRule::kCeb, "ceb fil tl"},
    {PluralRule::kLv, "lv prg"},
    {PluralRule::kLag, "lag"},
    {PluralRule::kKsh, "blo ksh"},
    {PluralRule::kHe, "he iw"},
    {PluralRule::kIu, "iu naq sat se sma smi smj smn sms"},
    {PluralRule::kShi, "shi"},
    {PluralRule::kRo, "mo ro"},
    {PluralRule::kBs, "bs hr sh sr"},
    {PluralRule::kGd, "gd"},
    {PluralRule::kSl, "sl"},
    {PluralRule::kDsb, "dsb hsb"},
    {PluralRule::kCs, "cs sk"},
    {PluralRule::kPl, "pl"},
    {PluralRule::kBe, "be"},
    {PluralRule::kLt, "lt"},
    {PluralRule::kRu, "ru uk"},
    {PluralRule::kBr, "br"},
    {PluralRule::kMt, "mt"},
    {PluralRule::kGa, "ga"},
    {PluralRule::kGv, "gv"},
    {PluralRule::kKw, "kw"},
    {PluralRule::kAr, "ar ars"},
    {PluralRule::kCy, "cy"}};

/** True if `word` is one of the words of a list separated by spaces. */
bool hasWord(Text list, Text word) {
  for (uint32_t at = 0; at < list.length();) {
    uint32_t end = at;
    while (end < list.length() && list[end] != ' ') end++;
    if (list.slice(at, end) == word) return true;
    at = end + 1;
  }
  return false;
}

const PluralRule* findRule(Text language) {
  for (const RuleLanguages& entry : kRuleLanguages) {
    if (hasWord(entry.languages, language)) return &entry.rule;
  }
  return nullptr;
}

/** CLDR's operands of a number. Its exponent operand is always 0 here. */
struct Operands {
  /** No digits after the point. */
  bool whole;
  /** The digits before the point. Compared only with small numbers. */
  double i;
  /** How many digits after the point, without zeros at the end. */
  int v;
  /** The digits after the point as a number. Compared only with 0 and 1. */
  double f;
  /** The last seven digits of `i` and `f`: enough for every remainder below. */
  int iTail;
  int fTail;

  int im(int m) const { return iTail % m; }
  /** The remainder of the number itself; -1, which no rule asks for, if it is not whole. */
  int nm(int m) const { return whole ? iTail % m : -1; }
  int fm(int m) const { return fTail % m; }
  bool is(int k) const { return whole && i == k; }
  bool between(int a, int b) const { return whole && i >= a && i <= b; }
  bool plain(int k) const { return i == k && v == 0; }
  bool millions() const { return v == 0 && i != 0 && im(1000000) == 0; }
};

Operands operandsOf(double x) {
  const Decimal decimal = decimalOf(x);
  Operands o = {};
  for (int at = 0; at < decimal.point; at++) {
    const int digit = at < decimal.count ? decimal.digits[at] - '0' : 0;
    o.i = o.i * 10 + digit;
    o.iTail = (o.iTail * 10 + digit) % 10000000;
  }
  o.v = decimal.count > decimal.point ? decimal.count - decimal.point : 0;
  for (int at = decimal.count - o.v; at < decimal.count; at++) {
    const int digit = at >= 0 ? decimal.digits[at] - '0' : 0;
    o.f = o.f * 10 + digit;
    o.fTail = (o.fTail * 10 + digit) % 10000000;
  }
  o.whole = o.v == 0;
  return o;
}

bool in(int x, int a, int b) { return x >= a && x <= b; }

template <class... Rest>
bool oneOf(int x, Rest... values) {
  return ((x == values) || ...);
}

}  // namespace

Text pluralCategoryName(PluralCategory category) {
  static constexpr Text kNames[] = {"zero", "one", "two", "few", "many", "other"};
  return kNames[static_cast<int>(category)];
}

PluralRule resolvePluralRule(Text tag) {
  const Value lower = lowerCase(Value::string(tag));
  if (lower.isNone()) return PluralRule::kOther;
  const Text given = lower.asText();
  TextBuilder dashed;
  for (uint32_t i = 0; i < given.length(); i++) {
    dashed.append(given[i] == '_' ? u'-' : given[i]);
  }
  const Text text = dashed.text();
  const PluralRule* rule = findRule(text);
  if (rule == nullptr) rule = findRule(text.slice(0, languageLength(text)));
  return rule == nullptr ? PluralRule::kOther : *rule;
}

PluralCategory pluralCategory(PluralRule rule, double x) {
  constexpr PluralCategory zero = PluralCategory::kZero;
  constexpr PluralCategory one = PluralCategory::kOne;
  constexpr PluralCategory two = PluralCategory::kTwo;
  constexpr PluralCategory few = PluralCategory::kFew;
  constexpr PluralCategory many = PluralCategory::kMany;
  constexpr PluralCategory other = PluralCategory::kOther;
  if (!std::isfinite(x)) return other;
  const Operands o = operandsOf(x);
  switch (rule) {
    case PluralRule::kOther:
      return other;
    case PluralRule::kAm:
      return o.i == 0 || o.is(1) ? one : other;
    case PluralRule::kFf:
      return o.i == 0 || o.i == 1 ? one : other;
    case PluralRule::kPt:
    case PluralRule::kFr:
      return o.i == 0 || o.i == 1 ? one : o.millions() ? many : other;
    case PluralRule::kEn:
      return o.plain(1) ? one : other;
    case PluralRule::kIt:
      return o.plain(1) ? one : o.millions() ? many : other;
    case PluralRule::kEs:
      return o.is(1) ? one : o.millions() ? many : other;
    case PluralRule::kSi:
      return o.is(0) || o.is(1) || (o.i == 0 && o.f == 1) ? one : other;
    case PluralRule::kAk:
      return o.is(0) || o.is(1) ? one : other;
    case PluralRule::kTzm:
      return o.is(0) || o.is(1) || o.between(11, 99) ? one : other;
    case PluralRule::kAf:
      return o.is(1) ? one : other;
    case PluralRule::kDa:
      return o.is(1) || (o.f != 0 && (o.i == 0 || o.i == 1)) ? one : other;
    case PluralRule::kIs:
      return (o.f == 0 && o.im(10) == 1 && o.im(100) != 11) ||
                     (o.fm(10) == 1 && o.fm(100) != 11)
                 ? one
                 : other;
    case PluralRule::kMk:
      return (o.v == 0 && o.im(10) == 1 && o.im(100) != 11) ||
                     (o.fm(10) == 1 && o.fm(100) != 11)
                 ? one
                 : other;
    case PluralRule::kCeb:
      return (o.v == 0 && (o.i == 1 || o.i == 2 || o.i == 3)) ||
                     (o.v == 0 && !oneOf(o.im(10), 4, 6, 9)) ||
                     (o.v != 0 && !oneOf(o.fm(10), 4, 6, 9))
                 ? one
                 : other;
    case PluralRule::kLv:
      if (o.nm(10) == 0 || in(o.nm(100), 11, 19) || (o.v == 2 && in(o.fm(100), 11, 19))) {
        return zero;
      }
      if ((o.nm(10) == 1 && o.nm(100) != 11) ||
          (o.v == 2 && o.fm(10) == 1 && o.fm(100) != 11) || (o.v != 2 && o.fm(10) == 1)) {
        return one;
      }
      return other;
    case PluralRule::kLag:
      return o.is(0) ? zero : o.i == 0 || o.i == 1 ? one : other;
    case PluralRule::kKsh:
      return o.is(0) ? zero : o.is(1) ? one : other;
    case PluralRule::kHe:
      return o.plain(1) || (o.i == 0 && o.v != 0) ? one : o.plain(2) ? two : other;
    case PluralRule::kIu:
      return o.is(1) ? one : o.is(2) ? two : other;
    case PluralRule::kShi:
      return o.i == 0 || o.is(1) ? one : o.between(2, 10) ? few : other;
    case PluralRule::kRo:
      if (o.plain(1)) return one;
      return o.v != 0 || o.is(0) || (!o.is(1) && in(o.nm(100), 1, 19)) ? few : other;
    case PluralRule::kBs:
      if ((o.v == 0 && o.im(10) == 1 && o.im(100) != 11) ||
          (o.fm(10) == 1 && o.fm(100) != 11)) {
        return one;
      }
      if ((o.v == 0 && in(o.im(10), 2, 4) && !in(o.im(100), 12, 14)) ||
          (in(o.fm(10), 2, 4) && !in(o.fm(100), 12, 14))) {
        return few;
      }
      return other;
    case PluralRule::kGd:
      if (o.is(1) || o.is(11)) return one;
      if (o.is(2) || o.is(12)) return two;
      return o.between(3, 10) || o.between(13, 19) ? few : other;
    case PluralRule::kSl:
      if (o.v == 0 && o.im(100) == 1) return one;
      if (o.v == 0 && o.im(100) == 2) return two;
      return o.v != 0 || in(o.im(100), 3, 4) ? few : other;
    case PluralRule::kDsb:
      if ((o.v == 0 && o.im(100) == 1) || o.fm(100) == 1) return one;
      if ((o.v == 0 && o.im(100) == 2) || o.fm(100) == 2) return two;
      return (o.v == 0 && in(o.im(100), 3, 4)) || in(o.fm(100), 3, 4) ? few : other;
    case PluralRule::kCs:
      if (o.plain(1)) return one;
      return o.v != 0 ? many : o.i >= 2 && o.i <= 4 ? few : other;
    case PluralRule::kPl:
      if (o.plain(1)) return one;
      if (o.v != 0) return other;
      return in(o.im(10), 2, 4) && !in(o.im(100), 12, 14) ? few : many;
    case PluralRule::kBe:
      if (o.nm(10) == 1 && o.nm(100) != 11) return one;
      if (in(o.nm(10), 2, 4) && !in(o.nm(100), 12, 14)) return few;
      return o.whole ? many : other;
    case PluralRule::kLt:
      if (o.nm(10) == 1 && !in(o.nm(100), 11, 19)) return one;
      if (in(o.nm(10), 2, 9) && !in(o.nm(100), 11, 19)) return few;
      return o.f != 0 ? many : other;
    case PluralRule::kRu:
      if (o.v != 0) return other;
      if (o.im(10) == 1 && o.im(100) != 11) return one;
      return in(o.im(10), 2, 4) && !in(o.im(100), 12, 14) ? few : many;
    case PluralRule::kBr: {
      const int n10 = o.nm(10);
      const int n100 = o.nm(100);
      if (n10 == 1 && !oneOf(n100, 11, 71, 91)) return one;
      if (n10 == 2 && !oneOf(n100, 12, 72, 92)) return two;
      if ((in(n10, 3, 4) || n10 == 9) && !in(n100, 10, 19) && !in(n100, 70, 79) &&
          !in(n100, 90, 99)) {
        return few;
      }
      return o.millions() ? many : other;
    }
    case PluralRule::kMt:
      if (o.is(1)) return one;
      if (o.is(2)) return two;
      if (o.is(0) || in(o.nm(100), 3, 10)) return few;
      return in(o.nm(100), 11, 19) ? many : other;
    case PluralRule::kGa:
      if (o.is(1)) return one;
      if (o.is(2)) return two;
      return o.between(3, 6) ? few : o.between(7, 10) ? many : other;
    case PluralRule::kGv:
      if (o.v != 0) return many;
      if (o.im(10) == 1) return one;
      if (o.im(10) == 2) return two;
      return oneOf(o.im(100), 0, 20, 40, 60, 80) ? few : other;
    case PluralRule::kKw: {
      if (o.is(0)) return zero;
      if (o.is(1)) return one;
      const int n100 = o.nm(100);
      const int n100000 = o.nm(100000);
      if (oneOf(n100, 2, 22, 42, 62, 82) ||
          (o.nm(1000) == 0 &&
           (in(n100000, 1000, 20000) || oneOf(n100000, 40000, 60000, 80000))) ||
          (o.whole && o.i != 0 && o.nm(1000000) == 100000)) {
        return two;
      }
      if (oneOf(n100, 3, 23, 43, 63, 83)) return few;
      return oneOf(n100, 1, 21, 41, 61, 81) ? many : other;
    }
    case PluralRule::kAr:
      if (o.is(0)) return zero;
      if (o.is(1)) return one;
      if (o.is(2)) return two;
      return in(o.nm(100), 3, 10) ? few : in(o.nm(100), 11, 99) ? many : other;
    case PluralRule::kCy:
      if (o.is(0)) return zero;
      if (o.is(1)) return one;
      if (o.is(2)) return two;
      return o.is(3) ? few : o.is(6) ? many : other;
  }
  return other;
}

}  // namespace artz
