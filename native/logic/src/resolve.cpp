// Prop resolution (05 § 5.2): layer L0 (type default) and layer L1 (literal, `$token`, `$t` or
// `$bind`), as `packages/runtime-core/src/resolve.ts`.
#include <algorithm>
#include <cmath>

#include "artz/packed.h"
#include "internal.h"
#include "artz/logic/values.h"

namespace artz::logic {

const char* const kTokensDep = "$tokens";
const char* const kStringsDep = "$strings";

namespace {

constexpr int kMaxTDepth = 4;
const char* const kDefaultFontToken = "font.default";
const char* const kBundledFontFamily = "Inter";

bool isFiniteNumber(const Value& v) { return v.isNumber() && std::isfinite(v.asNumber()); }

bool isNumberList(const Value& v, uint32_t length) {
  if (!v.isList() || v.size() != length) return false;
  for (uint32_t i = 0; i < length; i++) {
    if (!isFiniteNumber(v.item(i))) return false;
  }
  return true;
}

class Resolution {
 public:
  explicit Resolution(const ResolveContext& ctx) : ctx(ctx) {}

  bool token(const std::string& name, const std::string& prop, Value* out) {
    usesTokens = true;
    const TokenFailure f = resolveToken(*ctx.tokens, name, ctx.theme, out);
    if (f == TokenFailure::kNone) return true;
    warnToken(name, prop, f);
    return false;
  }

  void warnToken(const std::string& name, const std::string& prop, TokenFailure reason) {
    if (reason == TokenFailure::kCycle) {
      warnings.push_back({"token.cycle", "Token alias cycle at \"" + name + "\"", prop});
    } else {
      warnings.push_back({"token.missing", "Unknown token \"" + name + "\"", prop});
    }
  }

  Value translate(const std::string& key, const Value& args, const std::string& prop, int depth) {
    usesStrings = true;
    const Package& p = ctx.bundle->package();
    const Value keyValue = text(key);
    const Package::Message* message = nullptr;
    int language = -1;
    for (const int l : ctx.strings) {
      if (l < 0) continue;
      message = p.findMessage(static_cast<uint32_t>(l), keyValue.asText());
      if (message != nullptr) {
        language = l;
        break;
      }
    }
    if (message == nullptr) {
      warnings.push_back({"string.missing", "Missing string \"" + key + "\"", prop});
      return text(missingTranslation(key));
    }
    if (message->problem != 0) {
      warnings.push_back({"string.plural",
                          "String \"" + key + "\": " + utf8(p.text(message->problem - 1)), prop});
    }
    ObjectBuilder filled;
    if (args.isObject()) {
      for (const std::string& name : messageArguments(p, message->parts)) {
        const Value* arg = field(args, name);
        if (arg == nullptr) continue;
        Value v;
        if (argValue(*arg, prop, depth, name, &v)) filled.set(text(name), v);
      }
    }
    const Value out =
        formatPacked(p, message->parts, p.pluralRule(static_cast<uint32_t>(language)),
                     filled.finish());
    return out.isNone() ? text("") : out;
  }

  /** The value of a `$t` arg, or false to leave its placeholder unfilled. */
  bool argValue(const Value& arg, const std::string& prop, int depth, const std::string& name,
                Value* out) {
    if (isTokenRef(arg)) return token(stringField(arg, "$token"), prop, out);
    if (isTranslated(arg)) {
      if (depth >= kMaxTDepth) return false;
      const Value* a = field(arg, "args");
      *out = translate(stringField(arg, "$t"), a == nullptr ? Value() : *a, prop, depth + 1);
      return true;
    }
    if (isBinding(arg)) {
      if (ctx.bind) {
        const EvalOutcome r = ctx.bind(expressionOf(arg), prop + "." + name);
        if (r.ok) {
          *out = r.value;
          return true;
        }
        bindingError(prop, r.code, r.message, r.start, r.end);
      }
      // In error, the fallback fills the placeholder, else two dashes: nothing is known.
      const Value* fallback = field(arg, "fallback");
      *out = fallback != nullptr ? *fallback : text("--");
      return true;
    }
    *out = arg;
    return true;
  }

  /** Evaluates a binding and assigns its result to a prop type (06 § 6.6). */
  bool bindValue(const PropDef& def, int ref, uint32_t sourceLength, Value* out) {
    if (!ctx.bind) return false;
    const EvalOutcome r = ctx.bind(ref, def.name);
    if (!r.ok) {
      bindingError(def.name, r.code, r.message, r.start, r.end);
      return false;
    }
    if (!def.knownType) {
      *out = r.value;
      return true;
    }
    nothing = (def.type == "text" || def.type == "boolean") && r.value.isNull();
    Value c;
    if (!coerce(r.value, def.target, &c)) {
      // Coercion errors carry no position: widen them to the whole binding.
      bindingError(def.name, "expr.assign",
                   "Cannot assign " + toJson(r.value) + " to a " + def.type + " prop", 0,
                   sourceLength);
      return false;
    }
    *out = c;
    return true;
  }

  void bindingError(const std::string& prop, const std::string& code, const std::string& message,
                    uint32_t start, uint32_t end) {
    errors.push_back({prop, code, message, start, end});
  }

  /** Replaces `$token` stop colors inside a gradient (02 § 2.6.2). False on failure. */
  bool paint(const Value& value, const std::string& prop, Value* out) {
    const Value* stops = field(value, "stops");
    if (stops == nullptr || !stops->isList()) {
      *out = value;
      return true;
    }
    bool failed = false;
    bool changed = false;
    ListBuilder list(stops->size());
    for (uint32_t i = 0; i < stops->size(); i++) {
      const Value& stop = stops->item(i);
      const Value* color = field(stop, "color");
      if (color == nullptr || !isTokenRef(*color)) {
        list.add(stop);
        continue;
      }
      Value c;
      if (!token(stringField(*color, "$token"), prop, &c)) {
        failed = true;
        list.add(stop);
        continue;
      }
      changed = true;
      list.add(withField(stop, "color", c));
    }
    if (failed) return false;
    *out = changed ? withField(value, "stops", list.finish()) : value;
    return true;
  }

  const ResolveContext& ctx;
  /** The binding read last gave `null` to a text or a yes/no. */
  bool nothing = false;
  bool usesTokens = false;
  bool usesStrings = false;
  std::vector<ResolveWarning> warnings;
  std::vector<BindingError> errors;
};

uint32_t sourceLengthOf(const Value& binding, const ResolveContext& ctx) {
  // Coercion errors cover the whole expression: the length of its source, as compiled.
  const int ref = expressionOf(binding);
  if (ref < 0 || ctx.bundle == nullptr) return 0;
  const ExprModule& code = ctx.bundle->package().expressions();
  return static_cast<uint32_t>(ref) < code.programCount() ? code.sourceLength(static_cast<uint32_t>(ref))
                                                          : 0;
}

/** `visible`, also of a part of a 3D model. */
bool isCondition(const PropDef& def) {
  const std::string& n = def.name;
  return n == "visible" || (n.size() > 8 && n.compare(n.size() - 8, 8, ".visible") == 0 &&
                            def.type == "boolean");
}

/** The result of `resolveOne`: false keeps the fallback. */
bool resolveOne(Resolution& r, const PropDef& def, const Value& authored, Resolved* out) {
  Value value;
  if (isTokenRef(authored)) {
    if (!r.token(stringField(authored, "$token"), def.name, &value)) return false;
  } else if (isTranslated(authored)) {
    if (def.type != "text" && def.type != "string") {
      r.warnings.push_back({"value.invalid", "$t is only valid for text and string props",
                            def.name});
      return false;
    }
    const Value* args = field(authored, "args");
    value = r.translate(stringField(authored, "$t"), args == nullptr ? Value() : *args, def.name,
                        0);
  } else if (isBinding(authored)) {
    Value bound;
    const bool ok =
        r.bindValue(def, expressionOf(authored), sourceLengthOf(authored, r.ctx), &bound);
    const Value* fallback = field(authored, "fallback");
    // 06 § 6.6: `null` is an empty text or a no, or the `fallback` if there is one.
    const bool instead = ok && r.nothing && fallback != nullptr;
    if (ok && !instead && isValidLiteral(def, bound)) {
      *out = {bound, Layer::kAuthored};
      return true;
    }
    if (ok && !instead) {
      r.bindingError(def.name, "expr.assign",
                     "Cannot assign " + toJson(bound) + " to a " + def.type + " prop", 0,
                     sourceLengthOf(authored, r.ctx));
    }
    // 02 § 2.3: while the expression errors use `fallback`, else L0.
    if (fallback != nullptr) {
      value = *fallback;
    } else if (isCondition(def)) {
      // 05 § 5.2: a condition that cannot be decided is not met. What it shows may be a warning.
      value = Value::boolean(false);
    } else {
      return false;
    }
  } else {
    value = authored;
  }
  if (def.type == "paint") {
    Value painted;
    if (!r.paint(value, def.name, &painted)) return false;
    value = painted;
  }
  if (!isValidLiteral(def, value)) {
    r.warnings.push_back({"value.invalid",
                          "Invalid value " + toJson(value) + " for " + def.type + " prop \"" +
                              def.name + "\"",
                          def.name});
    return false;
  }
  *out = {value, Layer::kAuthored};
  return true;
}

void argumentNamesOf(const Package& package, PackedCursor& at, std::vector<std::string>& out) {
  const auto note = [&](uint32_t name) {
    const std::string n = utf8(package.text(name));
    for (const std::string& seen : out) {
      if (seen == n) return;
    }
    out.push_back(n);
  };
  for (uint32_t n = at.number(); n > 0; n--) {
    switch (static_cast<PackedPart>(at.byte())) {
      case PackedPart::kText:
        at.number();
        break;
      case PackedPart::kPlaceholder:
        note(at.number());
        at.number();
        break;
      case PackedPart::kPlural:
        note(at.number());
        at.number();
        at.real();
        for (uint32_t cases = at.number(); cases > 0; cases--) {
          if (at.byte() == kExactCase) at.real();
          argumentNamesOf(package, at, out);
        }
        break;
      case PackedPart::kPound:
        break;
    }
  }
}

}  // namespace

std::vector<std::string> messageArguments(const Package& package, PackedCursor message) {
  std::vector<std::string> out;
  argumentNamesOf(package, message, out);
  return out;
}

std::string missingTranslation(const std::string& key) { return "⟦" + key + "⟧"; }

bool depUnder(const std::string& dep, const char* root) {
  const size_t n = std::char_traits<char>::length(root);
  return dep.compare(0, n, root) == 0 && (dep.size() == n || dep[n] == '.');
}

uint8_t depKindOf(const std::string& d) {
  if (depUnder(d, "data")) return kDepData;
  if (depUnder(d, "param")) return kDepParam;
  if (depUnder(d, "state")) return kDepState;
  if (depUnder(d, "self") || depUnder(d, "parent") || depUnder(d, "nodes")) return kDepNode;
  if (d == "time" || depUnder(d, "time.ms")) return kDepTimeMs;
  return kDepOther;
}

uint32_t DepRecorder::indexOf(const std::string& path) {
  // A node reads few paths: a look through them is quicker than a set.
  const auto it = std::find(deps.begin(), deps.end(), path);
  if (it != deps.end()) return static_cast<uint32_t>(it - deps.begin());
  deps.push_back(path);
  kinds.push_back(depKindOf(path));
  return static_cast<uint32_t>(deps.size() - 1);
}

void DepRecorder::readBy(uint32_t k, int who) {
  for (const auto& r : readers) {
    if (r.first == k && r.second == who) return;
  }
  readers.emplace_back(k, who);
}

void DepRecorder::add(const std::string& path) { addFor(path, reader); }

void DepRecorder::prune() {
  // Mostly every path still has a reader: then there is nothing to do.
  bool all = true;
  for (uint32_t k = 0; k < deps.size() && all; k++) {
    bool read = false;
    for (const auto& r : readers) {
      if (r.first == k) {
        read = true;
        break;
      }
    }
    all = read;
  }
  if (all) return;
  std::vector<int> to(deps.size(), -1);
  for (const auto& r : readers) to[r.first] = 0;
  uint32_t kept = 0;
  for (size_t k = 0; k < deps.size(); k++) {
    if (to[k] < 0) continue;
    to[k] = static_cast<int>(kept);
    if (kept != k) {
      deps[kept] = std::move(deps[k]);
      kinds[kept] = kinds[k];
    }
    kept++;
  }
  if (kept == deps.size()) return;
  deps.resize(kept);
  kinds.resize(kept);
  for (auto& r : readers) r.first = static_cast<uint32_t>(to[r.first]);
  // The names seen point into the old order.
  seenCount_ = 0;
}

void DepRecorder::addFor(const std::string& path, int who) {
  readBy(indexOf(path), who);
  note(path);
}

void DepRecorder::addName(uint32_t name, const std::string& path) {
  for (size_t j = 0; j < seenCount_; j++) {
    if (seen_[j].first == name) {
      readBy(seen_[j].second, reader);
      note(path);
      return;
    }
  }
  const uint32_t k = indexOf(path);
  if (seenCount_ < kSeen) seen_[seenCount_++] = {name, k};
  readBy(k, reader);
  note(path);
}

void DepRecorder::note(const std::string& path) {
  if (path == "time" || depUnder(path, "time.now")) readsTime_ = true;
}

TokenFailure resolveToken(const Value& tokens, const std::string& name, const std::string& theme,
                          Value* out) {
  std::vector<std::string> seen;
  std::string current = name;
  for (;;) {
    for (const std::string& s : seen) {
      if (s == current) return TokenFailure::kCycle;
    }
    seen.push_back(current);
    const Value* def = field(tokens, current);
    if (def == nullptr || !def->isObject()) return TokenFailure::kMissing;
    const Value* values = field(*def, "values");
    const Value* themed = values == nullptr ? nullptr : field(*values, theme);
    const Value* value = themed != nullptr ? themed : field(*def, "value");
    if (value == nullptr) return TokenFailure::kNoValue;
    if (!isTokenRef(*value)) {
      *out = *value;
      return TokenFailure::kNone;
    }
    current = stringField(*value, "$token");
  }
}

bool isValidLiteral(const PropDef& def, const Value& value) {
  if (value.isNull()) return def.nullable;
  if (value.isNone()) return false;
  const std::string& t = def.type;
  if (t == "number" || t == "integer") return isFiniteNumber(value);
  if (t == "boolean") return value.isBoolean();
  if (t == "string" || t == "text" || t == "color" || t == "assetRef" || t == "docRef") {
    return value.isString();
  }
  if (t == "enum") {
    if (!value.isString()) return false;
    if (!def.values.isList()) return true;
    for (uint32_t i = 0; i < def.values.size(); i++) {
      if (def.values.item(i).sameAs(value)) return true;
    }
    return false;
  }
  if (t == "size") {
    if (isFiniteNumber(value)) return true;
    if (!value.isString()) return false;
    const std::string s = utf8(value);
    return s == "hug" || s == "fill";
  }
  if (t == "paint") return value.isString() || value.isObject();
  if (t == "vec2") return isNumberList(value, 2);
  if (t == "vec3") return isNumberList(value, 3);
  if (t == "corners" || t == "insets") return isFiniteNumber(value) || isNumberList(value, 4);
  if (t == "list") return value.isList();
  if (t == "object") return value.isObject();
  return true;
}

NodeResolution resolveNodeProps(const TypeInfo& info, const Value* props,
                                const ResolveContext& ctx, const std::vector<int>* only,
                                std::vector<Resolved>* base) {
  Resolution r(ctx);
  const auto readerIs = [&ctx](int i) {
    if (ctx.reader != nullptr) *ctx.reader = i;
  };
  const auto at = [&](int i) -> Resolved {
    readerIs(i);
    const PropDef& def = info.defs[static_cast<size_t>(i)];
    const Resolved fallback{def.def, Layer::kDefault};
    const Value* authored = props == nullptr ? nullptr : field(*props, def.name);
    if (authored == nullptr) return fallback;
    Resolved out;
    return resolveOne(r, def, *authored, &out) ? out : fallback;
  };
  NodeResolution res;
  if (only == nullptr) {
    // Every prop at its default, then those the node sets, in the order of the definitions (the
    // order in which bindings run and report).
    res.values.reserve(info.defs.size());
    for (const PropDef& def : info.defs) res.values.push_back({def.def, Layer::kDefault});
    if (props != nullptr && props->size() > 0) {
      std::vector<std::pair<int, const Value*>> set;
      set.reserve(props->size());
      for (uint32_t k = 0; k < props->size(); k++) {
        const ObjectEntry& e = props->entry(k);
        const int i = info.indexOf(utf8(e.key));
        if (i >= 0) set.push_back({i, &e.value});
      }
      std::sort(set.begin(), set.end());
      for (const auto& [i, authored] : set) {
        readerIs(i);
        Resolved out;
        if (resolveOne(r, info.defs[static_cast<size_t>(i)], *authored, &out)) {
          res.values[static_cast<size_t>(i)] = out;
        }
      }
    }
  } else {
    res.values = std::move(*base);
    for (const int i : *only) res.values[static_cast<size_t>(i)] = at(i);
  }
  readerIs(-1);
  if (info.type == "text") {
    const int i = info.indexOf("fontFamily");
    if (i >= 0) {
      Resolved& ff = res.values[static_cast<size_t>(i)];
      bool listed = only == nullptr;
      if (only != nullptr) {
        for (const int j : *only) listed = listed || j == i;
      }
      if (ff.value.isNull() && listed) {
        // 02 § 2.6.9: `fontFamily: null` is the token `font.default`, else the bundled family.
        r.usesTokens = true;
        Value family;
        const bool ok = resolveToken(*ctx.tokens, kDefaultFontToken, ctx.theme, &family) ==
                            TokenFailure::kNone &&
                        family.isString();
        ff.value = ok ? family : text(kBundledFontFamily);
      }
    }
  }
  res.usesTokens = r.usesTokens;
  res.usesStrings = r.usesStrings;
  res.warnings = std::move(r.warnings);
  res.errors = std::move(r.errors);
  return res;
}

ValueResolution resolveValue(const PropDef& def, const Value& authored, const ResolveContext& ctx) {
  Resolution r(ctx);
  ValueResolution out;
  Resolved resolved;
  if (resolveOne(r, def, authored, &resolved)) out.value = resolved.value;
  out.usesTokens = r.usesTokens;
  out.usesStrings = r.usesStrings;
  out.warnings = std::move(r.warnings);
  out.errors = std::move(r.errors);
  return out;
}

}  // namespace artz::logic
