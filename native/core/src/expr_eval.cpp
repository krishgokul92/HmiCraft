/** The machine that runs checked programs (06 § 6.3, § 6.4, § 6.7). */
#include <cmath>

#include "expr_internal.h"
#include "artz/number.h"

namespace artz {
namespace {

constexpr uint32_t kSegmentSize = 256;
/** Largest integer up to which every integer is a number of its own: 2^53 - 1. */
constexpr double kMaxSafeInteger = 9007199254740991.0;

bool isInteger(double x) { return std::isfinite(x) && x == std::floor(x); }

/**
 * `object[key]` for an object that is not null. Null for a missing element or key. On an error,
 * `*blameKey` tells whether the key is wrong or the object.
 */
ExprErrorCode readIndex(const Value& object, const Value& key, Value* out, bool* blameKey) {
  *blameKey = true;
  const Value* found = nullptr;
  if (object.isList()) {
    if (!key.isNumber()) return ExprErrorCode::kType;
    const double i = key.asNumber();
    if (!isInteger(i)) return ExprErrorCode::kIndex;
    if (i >= 0 && i < object.size()) found = &object.item(static_cast<uint32_t>(i));
  } else if (object.isObject()) {
    if (!key.isString()) return ExprErrorCode::kType;
    found = object.find(key);
  } else {
    *blameKey = false;
    return ExprErrorCode::kType;
  }
  *out = found == nullptr ? Value::null() : *found;
  return ExprErrorCode::kNone;
}

/** `<`, `<=`, `>` and `>=`. NaN compares with nothing. */
bool compare(Op op, const Value& a, const Value& b) {
  if (a.isNumber()) {
    const double x = a.asNumber();
    const double y = b.asNumber();
    return op == Op::kLess          ? x < y
           : op == Op::kLessOrEqual ? x <= y
           : op == Op::kGreater     ? x > y
                                    : x >= y;
  }
  const int order = compareText(a.asText(), b.asText());
  return op == Op::kLess          ? order < 0
         : op == Op::kLessOrEqual ? order <= 0
         : op == Op::kGreater     ? order > 0
                                  : order >= 0;
}

}  // namespace

// ------------------------------------------------------------------ the stack

struct alignas(Value) ExprEvaluator::Segment {
  Segment* next;
  uint32_t capacity;
  uint32_t used;

  /** Places above the used ones hold nothing, not even an empty value. */
  Value* values() { return reinterpret_cast<Value*>(this + 1); }
  size_t size() const { return sizeof(Segment) + size_t{capacity} * sizeof(Value); }
};

ExprEvaluator::~ExprEvaluator() {
  while (first_ != nullptr) {
    Segment* next = first_->next;
    releaseMemory(first_, first_->size());
    first_ = next;
  }
}

/** A segment with room for `size` values: the current one, the one after it, or a new one. */
ExprEvaluator::Segment* ExprEvaluator::segmentFor(uint32_t size) {
  if (current_ != nullptr && current_->capacity - current_->used >= size) return current_;
  Segment** place = current_ == nullptr ? &first_ : &current_->next;
  if (*place != nullptr && (*place)->capacity >= size) return *place;
  const uint32_t capacity = size > kSegmentSize ? size : kSegmentSize;
  void* memory = allocateMemory(sizeof(Segment) + size_t{capacity} * sizeof(Value));
  if (memory == nullptr) return nullptr;
  *place = new (memory) Segment{*place, capacity, 0};
  return *place;
}

bool ExprEvaluator::evaluate(const ExprModule& module, uint32_t program, ExprHost& host, Value* out,
                             ExprError* error) {
  const ExprModule::Program& p = module.programs_[program];
  Segment* const outer = current_;
  Segment* const segment = segmentFor(p.stackSize);
  if (segment == nullptr) {
    *error = {ExprErrorCode::kTooDeep, 0, p.sourceLength};
    return false;
  }
  Value* stack = segment->values() + segment->used;
  segment->used += p.stackSize;
  current_ = segment;
  const bool ok = run(module, p, host, stack, out, error);
  segment->used -= p.stackSize;
  current_ = outer;
  return ok;
}

// ------------------------------------------------------------------ computed paths

/** Adds a key to the current path, if it can be part of one (02 § 2.13). */
bool ExprEvaluator::extendPath(const Value& key) {
  Path& path = paths_.back();
  if (!path.open) return true;
  char digits[kMaxNumberText];
  Text segment;
  if (key.isNumber()) {
    const double i = key.asNumber();
    if (isInteger(i) && i >= 0 && i <= kMaxSafeInteger) {
      segment = Text(digits, writeNumber(i, digits));
    }
  } else if (key.isString()) {
    segment = key.asText();
    for (uint32_t i = 0; i < segment.length(); i++) {
      const char16_t c = segment[i];
      const bool ok = (c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') ||
                      c == '_';
      if (!ok) {
        segment = Text();
        break;
      }
    }
  }
  if (segment.empty()) {
    path.open = false;
    return true;
  }
  return pathText_.push('.') && pathText_.append(segment.bytes(), segment.length());
}

/** Reports the innermost path and forgets it. */
void ExprEvaluator::reportPath(ExprHost& host) {
  const uint32_t start = paths_.back().start;
  const uint32_t length = static_cast<uint32_t>(pathText_.size()) - start;
  host.onDependency({Text(pathText_.data() + start, length), ExprDependency::kComputed});
  paths_.shrink(paths_.size() - 1);
  pathText_.shrink(start);
}

// ------------------------------------------------------------------ running

bool ExprEvaluator::run(const ExprModule& module, const ExprModule::Program& program,
                        ExprHost& host, Value* stack, Value* out, ExprError* error) {
  using Instruction = ExprModule::Instruction;
  const Instruction* const code = module.code_.data();
  const Instruction* at = code + program.firstInstruction;
  /** The place after the last value. Places from here on hold nothing. */
  Value* top = stack;
  const size_t outerPaths = paths_.size();
  uint32_t randomIndex = 0;
  // Set before `goto failed`: the code, and which of the source ranges of the instruction.
  ExprErrorCode failure = ExprErrorCode::kNone;
  uint32_t range = 0;

  const auto push = [&top](auto&& value) {
    new (top++) Value(std::forward<decltype(value)>(value));
  };
  const auto drop = [&top] { (--top)->~Value(); };
  // Puts a number, which needs no care, in place of one that is there.
  const auto setNumber = [](Value* place, double x) { new (place) Value(Value::number(x)); };

  for (;; at++) {
    const Op op = static_cast<Op>(at->op);
    switch (op) {
      case Op::kEnd:
        *out = std::move(top[-1]);
        drop();
        return true;

      case Op::kNull:
        push(Value::null());
        break;
      case Op::kTrue:
      case Op::kFalse:
        push(Value::boolean(op == Op::kTrue));
        break;
      case Op::kInteger:
        push(Value::number(static_cast<int32_t>(at->a)));
        break;
      case Op::kConstant:
        push(module.constants_[at->a]);
        break;

      case Op::kRoot: {
        const Value* value = nullptr;
        // A host may find the first member itself (`nodes.<name>`).
        const Value* member = nullptr;
        const bool found = static_cast<Op>(at[1].op) == Op::kMember &&
                           host.rootMember(module.roots_[at->a], module.names_[at[1].a], &member);
        if (!found) {
          value = host.root(module.roots_[at->a], module.nameTexts_[at->a]);
          if (value == nullptr || value->isNone()) {
            failure = ExprErrorCode::kUnknownName;
            goto failed;
          }
        }
        host.onDependency({module.nameTexts_[at->b], at->b});
        if (found) {
          at++;
          value = member != nullptr ? member : &null_;
        }
        // Walks through the members that follow without copying what is on the way.
        while (static_cast<Op>(at[1].op) == Op::kMember) {
          at++;
          if (value->isObject()) {
            value = value->find(module.names_[at->a]);
            if (value == nullptr) value = &null_;
          } else if (!value->isNull()) {
            failure = ExprErrorCode::kType;
            goto failed;
          }
        }
        push(*value);
        break;
      }

      case Op::kPathBegin: {
        const Value* value = host.root(module.roots_[at->a], module.nameTexts_[at->a]);
        if (value == nullptr || value->isNone()) {
          failure = ExprErrorCode::kUnknownName;
          goto failed;
        }
        push(*value);
        const Text name = module.nameTexts_[at->a];
        const uint32_t start = static_cast<uint32_t>(pathText_.size());
        if (!pathText_.append(name.bytes(), name.length()) || !paths_.push({start, true})) {
          pathText_.shrink(start);
          goto tooLarge;
        }
        break;
      }

      case Op::kMember:
      case Op::kPathMember: {
        Value& object = top[-1];
        if (object.isNull()) break;
        const Value& key = module.names_[at->a];
        if (op == Op::kPathMember && !extendPath(key)) goto tooLarge;
        if (!object.isObject()) {
          failure = ExprErrorCode::kType;
          goto failed;
        }
        const Value* found = object.find(key);
        // Copied first: the object may be all that keeps it.
        Value value = found == nullptr ? Value::null() : *found;
        object = std::move(value);
        break;
      }

      case Op::kIndex:
      case Op::kPathIndex: {
        Value& object = top[-2];
        if (!object.isNull()) {
          if (op == Op::kPathIndex && !extendPath(top[-1])) goto tooLarge;
          Value value;
          bool blameKey;
          failure = readIndex(object, top[-1], &value, &blameKey);
          if (failure != ExprErrorCode::kNone) {
            range = blameKey ? 1 : 0;
            goto failed;
          }
          object = std::move(value);
        }
        drop();
        break;
      }

      case Op::kPathEnd:
        reportPath(host);
        break;

      case Op::kJump:
        at += at->a;
        break;
      case Op::kJumpIfFalse: {
        const bool truthy = isTruthy(top[-1]);
        drop();
        if (!truthy) at += at->a;
        break;
      }
      case Op::kJumpIfNull:
        if (top[-1].isNull()) at += at->a;
        break;
      case Op::kAnd:
      case Op::kOr: {
        const bool truthy = isTruthy(top[-1]);
        drop();
        if (truthy == (op == Op::kOr)) {
          push(Value::boolean(truthy));
          at += at->a;
        }
        break;
      }
      case Op::kCoalesce:
        if (top[-1].isNull()) drop();
        else at += at->a;
        break;

      case Op::kToBoolean:
        top[-1] = Value::boolean(isTruthy(top[-1]));
        break;
      case Op::kNot:
        top[-1] = Value::boolean(!isTruthy(top[-1]));
        break;
      case Op::kNegate:
        if (!top[-1].isNumber()) {
          failure = ExprErrorCode::kType;
          goto failed;
        }
        setNumber(top - 1, -top[-1].asNumber());
        break;

      case Op::kEqual:
      case Op::kNotEqual: {
        if (top[-2].isComposite() || top[-1].isComposite()) {
          failure = ExprErrorCode::kType;
          goto failed;
        }
        const bool same = top[-2].sameAs(top[-1]);
        drop();
        top[-1] = Value::boolean(same == (op == Op::kEqual));
        break;
      }

      case Op::kLess:
      case Op::kLessOrEqual:
      case Op::kGreater:
      case Op::kGreaterOrEqual: {
        const Value& a = top[-2];
        const Value& b = top[-1];
        if (!(a.isNumber() && b.isNumber()) && !(a.isString() && b.isString())) {
          failure = ExprErrorCode::kType;
          goto failed;
        }
        const bool result = compare(op, a, b);
        drop();
        top[-1] = Value::boolean(result);
        break;
      }

      case Op::kAdd:
        if (top[-2].isString() || top[-1].isString()) {
          TextBuilder text;
          appendValue(text, top[-2]);
          appendValue(text, top[-1]);
          Value joined = text.finish();
          if (joined.isNone()) goto tooLarge;
          drop();
          top[-1] = std::move(joined);
          break;
        }
        [[fallthrough]];
      case Op::kSubtract:
      case Op::kMultiply:
      case Op::kDivide:
      case Op::kRemainder: {
        if (!top[-2].isNumber() || !top[-1].isNumber()) {
          failure = ExprErrorCode::kType;
          goto failed;
        }
        const double a = top[-2].asNumber();
        const double b = top[-1].asNumber();
        if (b == 0 && (op == Op::kDivide || op == Op::kRemainder)) {
          failure = ExprErrorCode::kDivideByZero;
          range = 1;
          goto failed;
        }
        top--;
        setNumber(top - 1, op == Op::kAdd        ? a + b
                           : op == Op::kSubtract ? a - b
                           : op == Op::kMultiply ? a * b
                           : op == Op::kDivide   ? a / b
                                                 : std::fmod(a, b));
        break;
      }

      case Op::kList: {
        ListBuilder list(at->a);
        Value* first = top - at->a;
        for (uint32_t i = 0; i < at->a; i++) list.add(std::move(first[i]));
        for (uint32_t i = 0; i < at->a; i++) drop();
        Value value = list.finish();
        if (value.isNone()) goto tooLarge;
        push(std::move(value));
        break;
      }

      case Op::kObject: {
        ObjectBuilder object;
        Value* first = top - at->a * 2;
        for (uint32_t i = 0; i < at->a; i++) {
          object.set(std::move(first[i * 2]), std::move(first[i * 2 + 1]));
        }
        for (uint32_t i = 0; i < at->a * 2; i++) drop();
        Value value = object.finish();
        if (value.isNone()) goto tooLarge;
        push(std::move(value));
        break;
      }

      case Op::kCall: {
        ExprCall call{top - at->count, at->count, host, randomIndex, Value()};
        if (!kExprFunctions[at->function].run(call)) {
          failure = call.code;
          if (call.blame == ExprCall::kWholeSource) goto wholeSource;
          range = call.blame == ExprCall::kWholeCall ? 0 : call.blame + 1;
          goto failed;
        }
        if (call.result.isNone()) goto tooLarge;
        for (uint32_t i = 0; i < at->count; i++) drop();
        push(std::move(call.result));
        break;
      }

      case Op::kCount:
        break;
    }
  }

tooLarge:
  failure = ExprErrorCode::kTooDeep;
wholeSource:
  *error = {failure, 0, program.sourceLength};
  goto unwind;

failed: {
  const ExprModule::SourceRange& source =
      module.ranges_[module.firstRange_[static_cast<size_t>(at - code)] + range];
  *error = {failure, source.start, source.end};
}

unwind:
  // What was read before the failure counts too: the next result depends on it.
  while (paths_.size() > outerPaths) reportPath(host);
  while (top > stack) drop();
  return false;
}

}  // namespace artz
