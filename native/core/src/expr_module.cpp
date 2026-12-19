/** Reads compiled expressions and refuses anything that could not run safely. */
#include <string_view>

#include "expr_internal.h"

namespace artz {
namespace {

constexpr uint8_t kMagic[4] = {'H', 'C', 'E', 'X'};
constexpr uint32_t kFormatVersion = 1;

/** Reads numbers and text from bytes. After a mistake, everything it gives is 0. */
class Reader {
 public:
  Reader(const uint8_t* bytes, size_t size) : at_(bytes), end_(bytes + size) {}

  bool ok() const { return ok_; }
  size_t left() const { return static_cast<size_t>(end_ - at_); }

  /** The next `size` bytes, or null when there are fewer. */
  const uint8_t* take(size_t size) {
    if (!ok_ || size > left()) {
      ok_ = false;
      return nullptr;
    }
    const uint8_t* bytes = at_;
    at_ += size;
    return bytes;
  }

  uint8_t byte() {
    const uint8_t* b = take(1);
    return b == nullptr ? 0 : *b;
  }

  uint32_t number() {
    uint32_t value = 0;
    for (int shift = 0; shift < 35; shift += 7) {
      const uint8_t b = byte();
      // The fifth byte has room for four more bits only.
      if (shift == 28 && b > 0x0f) break;
      value |= static_cast<uint32_t>(b & 0x7f) << shift;
      if ((b & 0x80) == 0) return ok_ ? value : 0;
    }
    ok_ = false;
    return 0;
  }

  int32_t signedNumber() {
    const uint32_t n = number();
    return static_cast<int32_t>((n >> 1) ^ (0u - (n & 1)));
  }

  /** A number of things that take at least one byte each, so it can be trusted for memory. */
  uint32_t count() {
    const uint32_t n = number();
    if (n > left()) ok_ = false;
    return ok_ ? n : 0;
  }

 private:
  const uint8_t* at_;
  const uint8_t* end_;
  bool ok_ = true;
};

ExprRoot rootOf(Text name) {
  static constexpr Text kNames[] = {"data",  "param", "item",   "index",  "self",
                                    "parent", "nodes", "state",  "theme",  "locale",
                                    "screen", "device", "time",  "event"};
  uint8_t i = 0;
  for (const Text& root : kNames) {
    if (name == root) return static_cast<ExprRoot>(i);
    i++;
  }
  return ExprRoot::kOther;
}

}  // namespace

/** One loading of a module. */
class ExprLoader {
 public:
  ExprLoader(ExprModule& module, const uint8_t* bytes, size_t size)
      : module_(module), in_(bytes, size) {}

  ExprLoad load() {
    const uint8_t* magic = in_.take(sizeof kMagic);
    if (magic == nullptr || std::memcmp(magic, kMagic, sizeof kMagic) != 0) {
      return ExprLoad::kDamaged;
    }
    const uint32_t version = in_.number();
    if (!in_.ok()) return ExprLoad::kDamaged;
    if (version != kFormatVersion) return ExprLoad::kWrongVersion;
    const bool good =
        readNames() && readConstants() && readPrograms() && in_.ok() && in_.left() == 0;
    if (noMemory_) return ExprLoad::kNoMemory;
    return good ? ExprLoad::kOk : ExprLoad::kDamaged;
  }

 private:
  using Instruction = ExprModule::Instruction;
  using Program = ExprModule::Program;

  /** What the stack holds before an instruction. */
  struct State {
    int32_t values;
    int32_t paths;
  };
  static constexpr int32_t kUnknown = -1;

  bool outOfMemory() {
    noMemory_ = true;
    return false;
  }

  /** ASCII text with its length before it. */
  bool readAscii(Value* out) {
    const uint32_t length = in_.count();
    const uint8_t* bytes = in_.take(length);
    if (bytes == nullptr || length > kMaxTextLength) return false;
    for (uint32_t i = 0; i < length; i++) {
      if (bytes[i] >= 0x80) return false;
    }
    *out = Value::string(Text(reinterpret_cast<const char*>(bytes), length));
    return !out->isNone() || outOfMemory();
  }

  bool readNames() {
    const uint32_t count = in_.count();
    if (!module_.names_.create(count) || !module_.nameTexts_.create(count) ||
        !module_.roots_.create(count)) {
      return outOfMemory();
    }
    for (uint32_t i = 0; i < count; i++) {
      if (!readAscii(&module_.names_[i])) return false;
      module_.nameTexts_[i] = module_.names_[i].asText();
      module_.roots_[i] = rootOf(module_.nameTexts_[i]);
    }
    return in_.ok();
  }

  bool readConstants() {
    const uint32_t count = in_.count();
    if (!module_.constants_.create(count)) return outOfMemory();
    for (uint32_t i = 0; i < count; i++) {
      if (!readConstant(i)) return false;
    }
    return in_.ok();
  }

  /** A part of constant `i`, which must be one before it. Null if the number is wrong. */
  const Value* earlierConstant(uint32_t i) {
    const uint32_t number = in_.number();
    if (!in_.ok() || number >= i) return nullptr;
    const Value* part = &module_.constants_[number];
    return part->nesting() < kMaxNesting ? part : nullptr;
  }

  bool readConstant(uint32_t i) {
    Value& value = module_.constants_[i];
    const uint8_t tag = in_.byte();
    switch (tag) {
      case 0:
        value = Value::null();
        break;
      case 1:
      case 2:
        value = Value::boolean(tag == 2);
        break;
      case 3:
        value = Value::number(in_.signedNumber());
        break;
      case 4: {
        const uint8_t* bytes = in_.take(8);
        if (bytes == nullptr) return false;
        uint64_t bits = 0;
        for (int k = 7; k >= 0; k--) bits = (bits << 8) | bytes[k];
        double x;
        std::memcpy(&x, &bits, sizeof x);
        value = Value::number(x);
        break;
      }
      case 5:
        return readAscii(&value);
      case 6: {
        const uint32_t length = in_.count();
        const uint8_t* bytes = length > kMaxTextLength ? nullptr : in_.take(size_t{length} * 2);
        if (bytes == nullptr) return false;
        TextBuilder text;
        for (uint32_t k = 0; k < length; k++) {
          text.append(static_cast<char16_t>(bytes[k * 2] | (bytes[k * 2 + 1] << 8)));
        }
        value = text.finish();
        break;
      }
      case 7: {
        const uint32_t count = in_.count();
        if (!in_.ok() || count > kMaxItems) return false;
        ListBuilder list(count);
        for (uint32_t k = 0; k < count; k++) {
          const Value* item = earlierConstant(i);
          if (item == nullptr) return false;
          list.add(*item);
        }
        value = list.finish();
        break;
      }
      case 8: {
        const uint32_t count = in_.count();
        if (!in_.ok() || count > kMaxItems) return false;
        ObjectBuilder object;
        for (uint32_t k = 0; k < count; k++) {
          const Value* key = earlierConstant(i);
          const Value* item = earlierConstant(i);
          if (key == nullptr || item == nullptr || !key->isString()) return false;
          object.set(*key, *item);
        }
        value = object.finish();
        break;
      }
      default:
        return false;
    }
    // Everything that could be wrong with the data was checked above.
    return !value.isNone() || outOfMemory();
  }

  bool readPrograms() {
    const uint32_t count = in_.count();
    if (!module_.programs_.create(count)) return outOfMemory();
    for (uint32_t i = 0; i < count; i++) {
      if (!readProgram(module_.programs_[i])) return false;
    }
    return in_.ok();
  }

  bool readProgram(Program& program) {
    const uint32_t flags = in_.number();
    program.constant = (flags & 1) != 0;
    program.random = false;
    program.sourceLength = in_.number();
    program.firstInstruction = static_cast<uint32_t>(module_.code_.size());
    const uint32_t count = in_.count();
    if (!in_.ok() || flags > 1) return false;

    // What the jumps found so far expect at each place.
    landings_.shrink(0);
    State* landings = landings_.extend(size_t{count} + 1);
    if (landings == nullptr) return outOfMemory();
    for (uint32_t i = 0; i <= count; i++) landings[i] = {kUnknown, 0};

    State state = {0, 0};
    bool reachable = true;
    int32_t most = 0;
    for (uint32_t i = 0; i <= count; i++) {
      const State landing = landings[i];
      if (landing.values != kUnknown) {
        if (reachable && (landing.values != state.values || landing.paths != state.paths)) {
          return false;
        }
        state = landing;
        reachable = true;
      }
      if (!reachable) return false;
      if (i == count) break;
      Instruction instruction = {};
      if (!readInstruction(&instruction, &state, landings + i + 1, count - i - 1, &reachable)) {
        return false;
      }
      if (!module_.code_.push(instruction)) return outOfMemory();
      if (instruction.op == static_cast<uint8_t>(Op::kCall) &&
          kExprFunctions[instruction.function].name == std::string_view("random")) {
        program.random = true;
      }
      if (state.values > most) most = state.values;
    }
    // One value is left, and every path was reported.
    if (state.values != 1 || state.paths != 0) return false;
    program.stackSize = static_cast<uint32_t>(most);
    const Instruction end = {};
    if (!module_.code_.push(end)) return outOfMemory();
    return readRanges(program);
  }

  /**
   * Reads one instruction and works out what it does to the stack. `next` is what the jumps
   * expect at the `left` instructions after it and at the end.
   */
  bool readInstruction(Instruction* instruction, State* state, State* next, uint32_t left,
                       bool* reachable) {
    const uint8_t code = in_.byte();
    if (code == 0 || code >= static_cast<uint8_t>(Op::kCount)) return false;
    instruction->op = code;
    const auto take = [state](uint32_t count) {
      if (static_cast<uint32_t>(state->values) < count) return false;
      state->values -= static_cast<int32_t>(count);
      return true;
    };
    // Takes some values and leaves one.
    const auto replace = [&](uint32_t count) {
      if (!take(count)) return false;
      state->values++;
      return true;
    };
    const auto name = [this](uint32_t* number) {
      *number = in_.number();
      return in_.ok() && *number < module_.names_.size();
    };
    // A jump over the next `a` instructions; the stack is then as it is now.
    const auto jump = [&] {
      const uint32_t distance = in_.number();
      if (!in_.ok() || distance > left) return false;
      instruction->a = distance;
      State& landing = next[distance];
      if (landing.values != kUnknown) {
        return landing.values == state->values && landing.paths == state->paths;
      }
      landing = *state;
      return true;
    };

    switch (static_cast<Op>(code)) {
      case Op::kNull:
      case Op::kTrue:
      case Op::kFalse:
        return replace(0);
      case Op::kInteger:
        instruction->a = static_cast<uint32_t>(in_.signedNumber());
        return in_.ok() && replace(0);
      case Op::kConstant:
        instruction->a = in_.number();
        return in_.ok() && instruction->a < module_.constants_.size() && replace(0);
      case Op::kRoot:
        return name(&instruction->a) && name(&instruction->b) && replace(0);
      case Op::kPathBegin:
        state->paths++;
        return name(&instruction->a) && replace(0);
      case Op::kMember:
        return name(&instruction->a) && replace(1);
      case Op::kPathMember:
        return state->paths > 0 && name(&instruction->a) && replace(1);
      case Op::kPathIndex:
        return state->paths > 0 && replace(2);
      case Op::kPathEnd:
        return state->paths-- > 0 && state->values > 0;
      case Op::kJump:
        *reachable = false;
        return jump();
      case Op::kJumpIfFalse:
        return take(1) && jump();
      case Op::kJumpIfNull:
        return state->values > 0 && jump();
      case Op::kAnd:
      case Op::kOr:
      case Op::kCoalesce:
        return state->values > 0 && jump() && take(1);
      case Op::kToBoolean:
      case Op::kNot:
      case Op::kNegate:
        return replace(1);
      case Op::kIndex:
      case Op::kEqual:
      case Op::kNotEqual:
      case Op::kLess:
      case Op::kLessOrEqual:
      case Op::kGreater:
      case Op::kGreaterOrEqual:
      case Op::kAdd:
      case Op::kSubtract:
      case Op::kMultiply:
      case Op::kDivide:
      case Op::kRemainder:
        return replace(2);
      case Op::kList:
        instruction->a = in_.number();
        return in_.ok() && replace(instruction->a);
      case Op::kObject:
        instruction->a = in_.number();
        return in_.ok() && instruction->a < (1u << 30) && replace(instruction->a * 2);
      case Op::kCall: {
        const uint32_t number = in_.number();
        const uint32_t count = in_.number();
        if (!in_.ok() || number >= kExprFunctionCount) return false;
        const ExprFunction& function = kExprFunctions[number];
        if (count < function.minArgs || count > function.maxArgs) return false;
        instruction->function = static_cast<uint8_t>(number);
        instruction->count = static_cast<uint16_t>(count);
        return replace(count);
      }
      case Op::kEnd:
      case Op::kCount:
        break;
    }
    return false;
  }

  /** How many source ranges belong to an instruction. */
  static uint32_t rangeCount(const Instruction& instruction) {
    switch (static_cast<Op>(instruction.op)) {
      case Op::kRoot:
      case Op::kMember:
      case Op::kPathBegin:
      case Op::kPathMember:
      case Op::kNegate:
      case Op::kEqual:
      case Op::kNotEqual:
      case Op::kLess:
      case Op::kLessOrEqual:
      case Op::kGreater:
      case Op::kGreaterOrEqual:
      case Op::kAdd:
      case Op::kSubtract:
      case Op::kMultiply:
        return 1;
      case Op::kIndex:
      case Op::kPathIndex:
      case Op::kDivide:
      case Op::kRemainder:
        return 2;
      case Op::kCall:
        return 1u + instruction.count;
      default:
        return 0;
    }
  }

  bool readRanges(const Program& program) {
    uint32_t previous = 0;
    for (size_t i = program.firstInstruction; i < module_.code_.size(); i++) {
      if (!module_.firstRange_.push(static_cast<uint32_t>(module_.ranges_.size()))) {
        return outOfMemory();
      }
      for (uint32_t k = rangeCount(module_.code_[i]); k > 0; k--) {
        // Below zero wraps around and is then too large.
        const uint32_t start = previous + static_cast<uint32_t>(in_.signedNumber());
        const uint32_t length = in_.number();
        if (!in_.ok() || start > program.sourceLength || length > program.sourceLength - start) {
          return false;
        }
        if (!module_.ranges_.push({start, start + length})) return outOfMemory();
        previous = start;
      }
    }
    return true;
  }

  ExprModule& module_;
  Reader in_;
  Buffer<State> landings_;
  bool noMemory_ = false;
};

ExprLoad ExprModule::load(const uint8_t* bytes, size_t size) {
  const auto clear = [this] {
    names_.clear();
    nameTexts_.clear();
    roots_.clear();
    constants_.clear();
    programs_.clear();
    code_.shrink(0);
    firstRange_.shrink(0);
    ranges_.shrink(0);
  };
  clear();
  const ExprLoad result = ExprLoader(*this, bytes, size).load();
  if (result != ExprLoad::kOk) clear();
  return result;
}

const char* exprErrorName(ExprErrorCode code) {
  switch (code) {
    case ExprErrorCode::kNone:
      return "";
    case ExprErrorCode::kUnknownName:
      return "expr.unknownName";
    case ExprErrorCode::kType:
      return "expr.type";
    case ExprErrorCode::kIndex:
      return "expr.index";
    case ExprErrorCode::kDivideByZero:
      return "expr.divideByZero";
    case ExprErrorCode::kArgument:
      return "expr.argument";
    case ExprErrorCode::kTooDeep:
      return "expr.tooDeep";
    case ExprErrorCode::kInternal:
      break;
  }
  return "expr.internal";
}

}  // namespace artz
