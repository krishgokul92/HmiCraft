#include "artz/datetime.h"

#include <cmath>

namespace artz {
namespace {

/** Local date and time of day. */
struct CivilTime {
  double year;
  /** 1 to 12. */
  int month;
  int day;
  /** 0 = Sunday. */
  int weekday;
  int hour;
  int minute;
  int second;
};

/** Days to a date of the Gregorian calendar, after Howard Hinnant's algorithm. */
CivilTime civilFromMs(double localMs) {
  constexpr double kMsPerDay = 86400000;
  const double days = std::floor(localMs / kMsPerDay);
  const double msOfDay = localMs - days * kMsPerDay;
  // Years start in March, so that the leap day is the last one; an era has 400 of them.
  const double z = days + 719468;
  const double era = std::floor(z / 146097);
  const int doe = static_cast<int>(z - era * 146097);
  const int yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  const int doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const int mp = (5 * doy + 2) / 153;
  CivilTime t;
  t.day = doy - (153 * mp + 2) / 5 + 1;
  t.month = mp < 10 ? mp + 3 : mp - 9;
  t.year = yoe + era * 400 + (t.month <= 2 ? 1 : 0);
  t.weekday = static_cast<int>(std::fmod(std::fmod(days + 4, 7) + 7, 7));
  const int seconds = static_cast<int>(std::floor(msOfDay / 1000));
  t.hour = seconds / 3600;
  t.minute = seconds / 60 % 60;
  t.second = seconds % 60;
  return t;
}

void appendTwoDigits(TextBuilder& out, double n) {
  if (n < 10) out.append(u'0');
  out.appendNumber(n);
}

/** Length of the token at `at`, the longest one that fits, or 0 if there is none. */
uint32_t tokenLength(Text pattern, uint32_t at) {
  const char16_t c = pattern[at];
  uint32_t same = 1;
  while (same < 4 && at + same < pattern.length() && pattern[at + same] == c) same++;
  switch (c) {
    case 'M':
      return same;
    case 'd':
      return same >= 3 ? same : 0;
    case 'Y':
      return same == 4 ? 4 : 0;
    case 'H':
    case 'h':
    case 'D':
      return same < 2 ? 1 : 2;
    case 'm':
    case 's':
      // One letter alone is no token here, unlike in `formatDuration`.
      return same < 2 ? 0 : 2;
    case 'A':
      return 1;
    default:
      return 0;
  }
}

/** Writes the token that `first` starts and that has `length` letters. */
void appendToken(TextBuilder& out, const CivilTime& t, char16_t first, uint32_t length,
                 const LocaleData& locale) {
  const auto number = [&](int n) {
    if (length == 2) appendTwoDigits(out, n);
    else out.appendNumber(n);
  };
  switch (first) {
    case 'H':
      number(t.hour);
      break;
    case 'h':
      number(t.hour % 12 == 0 ? 12 : t.hour % 12);
      break;
    case 'm':
      number(t.minute);
      break;
    case 's':
      number(t.second);
      break;
    case 'A':
      out.append(t.hour < 12 ? locale.am : locale.pm);
      break;
    case 'D':
      number(t.day);
      break;
    case 'd':
      out.append(length == 4 ? locale.weekdays[t.weekday] : locale.weekdaysShort[t.weekday]);
      break;
    case 'M':
      if (length < 3) number(t.month);
      else out.append(length == 4 ? locale.months[t.month - 1] : locale.monthsShort[t.month - 1]);
      break;
    case 'Y': {
      const double year = std::fabs(t.year);
      if (t.year < 0) out.append(u'-');
      for (double limit = 1000; limit > 1 && year < limit; limit /= 10) out.append(u'0');
      out.appendNumber(year);
      break;
    }
    default:
      break;
  }
}

}  // namespace

Value formatTime(double localMs, Text pattern, const LocaleData& locale) {
  const CivilTime t = civilFromMs(localMs);
  TextBuilder out;
  for (uint32_t i = 0; i < pattern.length() && !out.failed();) {
    const uint32_t length = tokenLength(pattern, i);
    if (length == 0) {
      out.append(pattern[i]);
      i++;
    } else {
      appendToken(out, t, pattern[i], length, locale);
      i += length;
    }
  }
  return out.finish();
}

Value formatDuration(double ms, Text pattern) {
  const double total = std::floor(std::fabs(ms) / 1000);
  // Numbers, not integers: a duration can have more seconds than any integer type holds.
  double rest = total;
  double hours = 0;
  double minutes = 0;
  if (pattern.find("h") != Text::kNotFound) {
    hours = std::floor(rest / 3600);
    rest -= hours * 3600;
  }
  if (pattern.find("m") != Text::kNotFound) {
    minutes = std::floor(rest / 60);
    rest -= minutes * 60;
  }
  TextBuilder out;
  if (ms < 0 && total > 0) out.append(u'-');
  for (uint32_t i = 0; i < pattern.length() && !out.failed(); i++) {
    const char16_t c = pattern[i];
    if (c != 'h' && c != 'm' && c != 's') {
      out.append(c);
      continue;
    }
    const double n = c == 'h' ? hours : c == 'm' ? minutes : rest;
    if (i + 1 < pattern.length() && pattern[i + 1] == c) {
      i++;
      appendTwoDigits(out, n);
    } else {
      out.appendNumber(n);
    }
  }
  return out.finish();
}

}  // namespace artz
