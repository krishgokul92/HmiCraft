/** `formatTime` and `formatDuration` (06 § 6.5), with calendar arithmetic of our own. */
#pragma once

#include "artz/locale.h"
#include "artz/value.h"

namespace artz {

/**
 * Writes a local time, in milliseconds since 1970 and at most ±1e16. Tokens: HH H hh h mm ss A D
 * DD ddd dddd M MM MMM MMMM YYYY; everything else is copied.
 */
Value formatTime(double localMs, Text pattern, const LocaleData& locale);

/** Tokens: h hh m mm s ss. The largest unit in the pattern carries the total. `ms` is finite. */
Value formatDuration(double ms, Text pattern);

}  // namespace artz
