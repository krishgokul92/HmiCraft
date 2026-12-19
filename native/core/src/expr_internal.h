/** What the files of the expression engine share. */
#pragma once

#include "artz/expr.h"

namespace artz {

/** Instructions; `packages/deploy/src/expr-code.ts` explains them. */
enum class Op : uint8_t {
  /** Ends every program. Not in the file. */
  kEnd,
  kNull,
  kTrue,
  kFalse,
  kInteger,
  kConstant,
  kRoot,
  kMember,
  kIndex,
  kPathBegin,
  kPathMember,
  kPathIndex,
  kPathEnd,
  kJump,
  kJumpIfFalse,
  kJumpIfNull,
  kAnd,
  kOr,
  kCoalesce,
  kToBoolean,
  kNot,
  kNegate,
  kEqual,
  kNotEqual,
  kLess,
  kLessOrEqual,
  kGreater,
  kGreaterOrEqual,
  kAdd,
  kSubtract,
  kMultiply,
  kDivide,
  kRemainder,
  kList,
  kObject,
  kCall,
  kCount
};

/** A call of a built-in function: its arguments, and what came of it. */
struct ExprCall {
  static constexpr uint32_t kWholeCall = UINT32_MAX;
  static constexpr uint32_t kWholeSource = UINT32_MAX - 1;

  const Value* args;
  uint32_t count;
  ExprHost& host;
  /** Calls of `random()` so far in this evaluation. */
  uint32_t& randomIndex;

  /** None after a successful call means that the result was too large. */
  Value result;
  ExprErrorCode code = ExprErrorCode::kNone;
  /** The argument to blame, or one of the two above. */
  uint32_t blame = kWholeCall;

  /** Always false, so that functions can end with it. */
  bool fail(ExprErrorCode why, uint32_t argument = kWholeCall) {
    code = why;
    blame = argument;
    return false;
  }
};

struct ExprFunction {
  const char* name;
  uint16_t minArgs;
  uint16_t maxArgs;
  /** False when the call failed. */
  bool (*run)(ExprCall& call);
};

/** The built-in functions (06 § 6.5) by their number in the code. */
extern const ExprFunction kExprFunctions[];
extern const uint32_t kExprFunctionCount;

}  // namespace artz
