/**
 * Texts of the string tables (02 § 2.11): `{name}` placeholders and plural forms, such as
 * `{n, plural, one {# track} other {# tracks}}`. A program that answers `t()` uses it.
 */
#pragma once

#include "artz/locale.h"
#include "artz/value.h"

namespace artz {

/** Plural blocks inside plural blocks beyond this depth make a message invalid. */
constexpr int kMaxPluralNesting = 64;

/**
 * Fills a message. `args` is an object; a placeholder or plural block whose argument is missing
 * stays as written. `rule` belongs to the language of the message. If the plural syntax is wrong,
 * only `{name}` placeholders are filled and the rest stays as written.
 */
Value formatMessage(Text message, PluralRule rule, const Value& args);

/**
 * The number a plural block selects with: a finite number, or a string that holds a decimal one.
 * False for anything else.
 */
bool pluralNumber(const Value& value, double* x);

}  // namespace artz
