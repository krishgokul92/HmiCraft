/** Upper and lower case for all of Unicode, independent of the locale (06 § 6.5 `upper`). */
#pragma once

#include "artz/value.h"

namespace artz {

/** Like JavaScript's `toUpperCase`: "ß" becomes "SS". */
Value upperCase(const Value& text);
/** Like JavaScript's `toLowerCase`: a sigma at the end of a word becomes "ς". */
Value lowerCase(const Value& text);

}  // namespace artz
