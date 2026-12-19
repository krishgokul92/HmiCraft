/**
 * Runs compiled expressions (06). `packages/deploy/src/expr-code.ts` compiles them and describes
 * the format; there is no parser here. A module is checked completely when it is loaded, so that
 * running it needs no checks of its own.
 */
#pragma once

#include "artz/locale.h"
#include "artz/memory.h"
#include "artz/value.h"

namespace artz {

/** Error codes of an evaluation. `exprErrorName` gives the names that the editor uses. */
enum class ExprErrorCode : uint8_t {
  kNone,
  /** A root name that is not available here (06 § 6.4). */
  kUnknownName,
  /** An operand or argument of the wrong type (06 § 6.3, § 6.5). */
  kType,
  /** A list index that is not an integer. */
  kIndex,
  kDivideByZero,
  /** An argument of the right type that the function does not accept. */
  kArgument,
  /** The result is too long or too deep, or there is no memory for it. */
  kTooDeep,
  /** The host did not answer. */
  kInternal
};

/** "expr.type" and so on. */
const char* exprErrorName(ExprErrorCode code);

struct ExprError {
  ExprErrorCode code = ExprErrorCode::kNone;
  /** Where in the source: UTF-16 units, the end exclusive. */
  uint32_t start = 0;
  uint32_t end = 0;
};

/** Root names (06 § 6.4). */
enum class ExprRoot : uint8_t {
  kData,
  kParam,
  kItem,
  kIndex,
  kSelf,
  kParent,
  kNodes,
  kState,
  kTheme,
  kLocale,
  kScreen,
  kDevice,
  kTime,
  kEvent,
  /** A name that the language does not have. */
  kOther
};

/** Something an evaluation read (06 § 6.7), e.g. `data.vehicle.speed`. */
struct ExprDependency {
  static constexpr uint32_t kComputed = UINT32_MAX;

  /** ASCII. Valid during the call that gets it. */
  Text path;
  /**
   * Number of the path in the names of the module, so that a host can remember what it stands
   * for. `kComputed` for a path that was put together while running (`data.tracks[index]`).
   */
  uint32_t name;
};

/** What the program around the evaluator provides for one evaluation (06 § 6.4). */
class ExprHost {
 public:
  /**
   * The value of a root name, or null when it is not available here. `name` is its text, for
   * `kOther`. The value must stay until the next call of this function.
   */
  virtual const Value* root(ExprRoot root, Text name) = 0;
  /**
   * The member `key` of a root's value, for a host that finds it without making the whole value
   * (`nodes.<name>`). Returns false to have the evaluator look in `root` instead; else `*out` is
   * the member, or null when there is none. It must stay until the next call to the host.
   */
  virtual bool rootMember(ExprRoot root, const Value& key, const Value** out) {
    static_cast<void>(root);
    static_cast<void>(key);
    static_cast<void>(out);
    return false;
  }
  /** Called for everything that is read, also more than once for the same path. */
  virtual void onDependency(const ExprDependency& dependency) { static_cast<void>(dependency); }
  /** `t(key, args)` (02 § 2.11): a string. `formatMessage` fills in the arguments. */
  virtual Value translate(const Value& key, const Value& args) = 0;
  /** The active locale, from `resolveLocale`. */
  virtual const LocaleData& locale() = 0;
  /** One draw for `random()`, from `randomDraw`. Counts the calls within the evaluation. */
  virtual double random(uint32_t callIndex) = 0;
  /** Minutes by which local time is ahead of UTC at a time, e.g. 60 for CET. */
  virtual double utcOffsetMinutes(double epochMs) = 0;

 protected:
  ~ExprHost() = default;
};

enum class ExprLoad : uint8_t { kOk, kDamaged, kWrongVersion, kNoMemory };

/** The expressions of a project, ready to run. */
class ExprModule {
 public:
  /** Reads and checks compiled code. The bytes are not needed afterwards. */
  ExprLoad load(const uint8_t* bytes, size_t size);

  uint32_t programCount() const { return static_cast<uint32_t>(programs_.size()); }
  /** The expression reads nothing that can change (06 § 6.7): one evaluation is enough. */
  bool isConstant(uint32_t program) const { return programs_[program].constant; }
  /** The expression may call `random()`, whose draws count the evaluations of its place. */
  bool usesRandom(uint32_t program) const { return programs_[program].random; }
  /** The length of the program's source, in UTF-16 units. */
  uint32_t sourceLength(uint32_t program) const { return programs_[program].sourceLength; }

  uint32_t nameCount() const { return static_cast<uint32_t>(names_.size()); }
  Text name(uint32_t i) const { return nameTexts_[i]; }

 private:
  friend class ExprEvaluator;
  friend class ExprLoader;

  struct Instruction {
    uint8_t op;
    uint8_t function;
    uint16_t count;
    uint32_t a;
    uint32_t b;
  };
  struct SourceRange {
    uint32_t start;
    uint32_t end;
  };
  struct Program {
    uint32_t firstInstruction;
    uint32_t sourceLength;
    /** Most values on the stack at the same time. */
    uint32_t stackSize;
    bool constant;
    bool random;
  };

  /** Names of roots and members, and dependency paths: as keys, and ready to hand out. */
  Array<Value> names_;
  Array<Text> nameTexts_;
  /** For each name, the root it would be. */
  Array<ExprRoot> roots_;
  Array<Value> constants_;
  Array<Program> programs_;
  /** The instructions of all programs. Each program ends with one of its own (op 0). */
  Buffer<Instruction> code_;
  /** For each instruction, its first source range; only needed for errors. */
  Buffer<uint32_t> firstRange_;
  Buffer<SourceRange> ranges_;
};

/**
 * Evaluates programs. It keeps the memory it needed, so an evaluation that makes no new strings,
 * lists or objects needs none once the evaluator is warm (06 § 6.7). A host may evaluate another
 * expression while it answers.
 */
class ExprEvaluator {
 public:
  ExprEvaluator() : null_(Value::null()) {}
  ~ExprEvaluator();
  ExprEvaluator(const ExprEvaluator&) = delete;
  ExprEvaluator& operator=(const ExprEvaluator&) = delete;

  /**
   * Runs program `program`, a number below `programCount()`. True and the result in `out`, or
   * false and the reason in `error`.
   */
  bool evaluate(const ExprModule& module, uint32_t program, ExprHost& host, Value* out,
                ExprError* error);

 private:
  /** A piece of the stack. Pieces never move, because outer evaluations use them. */
  struct Segment;
  /** A dependency path that is being put together. */
  struct Path {
    uint32_t start;
    /** False after a key that cannot be part of a path. */
    bool open;
  };

  Segment* segmentFor(uint32_t size);
  bool run(const ExprModule& module, const ExprModule::Program& program, ExprHost& host,
           Value* stack, Value* out, ExprError* error);
  bool extendPath(const Value& key);
  void reportPath(ExprHost& host);

  Value null_;
  Segment* first_ = nullptr;
  Segment* current_ = nullptr;
  Buffer<Path> paths_;
  Buffer<char> pathText_;
};

}  // namespace artz
