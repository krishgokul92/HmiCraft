#include "data.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <functional>

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr double kPi = 3.14159265358979323846;

double num(const Value* v, double fallback) {
  return v != nullptr && v->isNumber() && std::isfinite(v->asNumber()) ? v->asNumber() : fallback;
}

int32_t toInt32(double x) {
  if (!std::isfinite(x)) return 0;
  const double t = std::trunc(x);
  const double m = std::fmod(t, 4294967296.0);
  const double u = m < 0 ? m + 4294967296.0 : m;
  return static_cast<int32_t>(static_cast<uint32_t>(u));
}

bool isIndex(const std::string& s) {
  if (s.empty()) return false;
  for (const char c : s) {
    if (c < '0' || c > '9') return false;
  }
  return true;
}

std::vector<const Value*> sortedDocs(const std::vector<Value>& docs) {
  std::vector<const Value*> out;
  for (const Value& d : docs) {
    if (isString(field(d, "name")) && isString(field(d, "id"))) out.push_back(&d);
  }
  std::stable_sort(out.begin(), out.end(), [](const Value* a, const Value* b) {
    return stringField(*a, "id") < stringField(*b, "id");
  });
  return out;
}

Value designFieldValue(const Value& f, const std::string& path, const TableLookup& tables,
                       std::vector<DataWarning>& w);

Value designFieldsValue(const Value* fields, const std::string& path, const TableLookup& tables,
                        std::vector<DataWarning>& w) {
  ObjectBuilder out;
  if (fields != nullptr && fields->isObject()) {
    for (uint32_t i = 0; i < fields->size(); i++) {
      const ObjectEntry& e = fields->entry(i);
      out.set(e.key, designFieldValue(e.value, path + "." + utf8(e.key), tables, w));
    }
  }
  return out.finish();
}

Value designFieldValue(const Value& f, const std::string& path, const TableLookup& tables,
                       std::vector<DataWarning>& w) {
  if (!f.isObject()) {
    w.push_back({"data.invalidField", "Invalid data field at " + path, path});
    return Value::null();
  }
  if (const Value* d = field(f, "designValue")) return toValue(*d);
  const std::string kind = stringField(f, "kind");
  if (kind == "value") {
    const Value* v = field(f, "value");
    return v == nullptr ? Value::null() : toValue(*v);
  }
  if (kind == "object") return designFieldsValue(field(f, "fields"), path, tables, w);
  if (kind == "signal") {
    // 05 § 5.16: signals use (min + max) / 2; `integer` rounds the output (05 § 5.9).
    const double mid = (num(field(f, "min"), 0) + num(field(f, "max"), 1)) / 2;
    const Value* integer = field(f, "integer");
    const bool round = integer != nullptr && integer->isBoolean() && integer->asBoolean();
    return Value::number(round ? roundHalfAway(mid) : mid);
  }
  if (kind == "sequence") {
    // 02 § 2.13: the first sample; null while the CSV loads or when it has none (warned).
    SequenceTrack track;
    if (!sequenceTrackOf(sequenceSpec(f), path, tables, w, &track)) return Value::null();
    return Value::number(track.values[0]);
  }
  w.push_back({"data.invalidField", "Invalid data field at " + path, path});
  return Value::null();
}

bool isColorText(const Value& v) {
  if (!v.isString()) return false;
  const std::string s = utf8(v);
  if (s.empty() || s[0] != '#') return false;
  const size_t n = s.size() - 1;
  if (n != 3 && n != 6 && n != 8) return false;
  for (size_t i = 1; i < s.size(); i++) {
    if (!std::isxdigit(static_cast<unsigned char>(s[i]))) return false;
  }
  return true;
}

bool checkType(const std::string& type, const Value& v, Value* out) {
  *out = v;
  if (type == "number") return v.isNumber();
  if (type == "integer") {
    if (!v.isNumber()) return false;
    *out = Value::number(roundHalfAway(v.asNumber()));
    return true;
  }
  if (type == "boolean") return v.isBoolean();
  if (type == "string") return v.isString() || v.isNull();
  if (type == "color") return isColorText(v) || v.isNull();
  if (type == "list") return v.isList() || v.isNull();
  if (type == "object") return v.isObject() || v.isNull();
  return true;
}

uint32_t mulberryNext(uint32_t& a) {
  a = a + 0x6d2b79f5u;
  uint32_t t = (a ^ (a >> 15)) * (1u | a);
  t = (t + ((t ^ (t >> 7)) * (61u | t))) ^ t;
  return t ^ (t >> 14);
}

}  // namespace

int DataTable::cell(size_t column, uint32_t row, double* out) const {
  const double v = values[column][row];
  if (!std::isnan(v)) {
    *out = v;
    return 0;
  }
  uint64_t bits = 0;
  std::memcpy(&bits, &v, sizeof bits);
  const uint64_t why = bits - 0x7ff8000000000000ull;
  return why == 1 ? 1 : why == 2 ? 3 : 2;
}

SequenceSpec sequenceSpec(const Value& def) {
  SequenceSpec spec;
  spec.source = stringField(def, "source");
  spec.column = stringField(def, "column");
  const Value* tc = field(def, "timeColumn");
  spec.hasTimeColumn = tc != nullptr && tc->isString() && !tc->asText().empty();
  if (spec.hasTimeColumn) spec.timeColumn = utf8(*tc);
  spec.timeScale = stringField(def, "timeUnit") == "s" ? 1000 : 1;
  const Value* sample = field(def, "sampleMs");
  spec.sampleMs = sample != nullptr && sample->isNumber() && std::isfinite(sample->asNumber()) &&
                          sample->asNumber() > 0
                      ? sample->asNumber()
                      : 100;
  const Value* loop = field(def, "loop");
  spec.loop = loop != nullptr && loop->isBoolean() && loop->asBoolean();
  spec.step = stringField(def, "interpolate") == "step";
  return spec;
}

namespace {

struct TrackBuild {
  bool ok = false;
  std::string error;
  int skipped = 0;
  int invalid = 0;
  int backwards = 0;
};

TrackBuild buildSequenceTrack(const DataTable& table, const SequenceSpec& spec,
                              SequenceTrack* track) {
  TrackBuild b;
  const auto columnOf = [&](const std::string& name) {
    for (size_t i = 0; i < table.columns.size(); i++) {
      if (table.columns[i] == name) return static_cast<int>(i);
    }
    return -1;
  };
  const int vc = columnOf(spec.column);
  if (vc < 0) {
    b.error = "the CSV has no column \"" + spec.column + "\"";
    return b;
  }
  const int tc = spec.hasTimeColumn ? columnOf(spec.timeColumn) : -1;
  if (spec.hasTimeColumn && tc < 0) {
    b.error = "the CSV has no time column \"" + spec.timeColumn + "\"";
    return b;
  }
  double origin = 0;
  if (tc >= 0) {
    for (uint32_t r = 0; r < table.rows; r++) {
      double t = 0;
      if (table.cell(static_cast<size_t>(tc), r, &t) == 0) {
        origin = t;
        break;
      }
    }
  }
  SequenceTrack out;
  for (uint32_t r = 0; r < table.rows; r++) {
    double v = 0;
    const int kind = table.cell(static_cast<size_t>(vc), r, &v);
    if (kind == 3) {
      b.skipped++;
      b.invalid++;
      continue;
    }
    if (kind != 0) {
      b.skipped++;
      if (kind == 2) b.invalid++;
      continue;
    }
    double t = 0;
    if (tc >= 0) {
      double raw = 0;
      const int tk = table.cell(static_cast<size_t>(tc), r, &raw);
      if (tk != 0) {
        b.skipped++;
        if (tk == 2) b.invalid++;
        continue;
      }
      t = (raw - origin) * spec.timeScale;
    } else {
      t = r * spec.sampleMs;
    }
    if (!out.times.empty() && t < out.times.back()) {
      b.skipped++;
      b.backwards++;
      continue;
    }
    out.times.push_back(t);
    out.values.push_back(v);
  }
  if (out.times.empty()) {
    b.error = "column \"" + spec.column + "\" has no numbers";
    return b;
  }
  out.durationMs = out.times.back();
  const double period = !spec.loop ? 0 : tc >= 0 ? out.durationMs : table.rows * spec.sampleMs;
  out.periodMs = period > 0 ? period : 0;
  out.step = spec.step;
  out.wrapToFirst = spec.loop && tc < 0 && !spec.step;
  *track = std::move(out);
  b.ok = true;
  return b;
}

}  // namespace

double sampleSequence(const SequenceTrack& track, double t) {
  const std::vector<double>& times = track.times;
  const std::vector<double>& values = track.values;
  const size_t n = times.size();
  double tau = t > 0 ? t : 0;
  if (track.periodMs > 0) tau -= std::floor(tau / track.periodMs) * track.periodMs;
  if (tau < times[0]) return values[0];
  size_t lo = 0;
  size_t hi = n - 1;
  while (lo < hi) {
    const size_t mid = (lo + hi + 1) >> 1;
    if (times[mid] <= tau) lo = mid;
    else hi = mid - 1;
  }
  const size_t i = lo;
  const double a = values[i];
  if (track.step) return a;
  if (i == n - 1) {
    if (!track.wrapToFirst || n == 1) return a;
    const double ta = times[i];
    const double span = track.periodMs - ta;
    if (!(span > 0)) return a;
    return a + (values[0] - a) * ((tau - ta) / span);
  }
  const double ta = times[i];
  const double tb = times[i + 1];
  if (tb <= ta) return values[i + 1];
  const double b = values[i + 1];
  return a + (b - a) * ((tau - ta) / (tb - ta));
}

bool sequenceTrackOf(const SequenceSpec& spec, const std::string& path, const TableLookup& tables,
                     std::vector<DataWarning>& warnings, SequenceTrack* out) {
  const TableState* state = spec.source.empty() || !tables ? nullptr : tables(spec.source);
  if (state == nullptr) {
    warnings.push_back({"data.sequenceUnavailable",
                        "Sequence " + path + ": there is no CSV asset \"" + spec.source + "\"",
                        path});
    return false;
  }
  if (state->status == TableState::kPending) return false;
  if (state->status == TableState::kFailed) {
    warnings.push_back({"data.sequenceUnavailable", "Sequence " + path + ": " + state->error, path});
    return false;
  }
  const TrackBuild built = buildSequenceTrack(state->table, spec, out);
  if (!built.ok) {
    warnings.push_back({"data.sequenceUnavailable",
                        "Sequence " + path + ": " + (built.error.empty() ? "no samples" : built.error),
                        path});
    return false;
  }
  if (built.invalid > 0 || built.backwards > 0) {
    std::string parts;
    if (built.invalid > 0) parts = std::to_string(built.invalid) + " with a bad row or cell";
    if (built.backwards > 0) {
      parts += (parts.empty() ? "" : " and ") + std::to_string(built.backwards) + " going back in time";
    }
    warnings.push_back({"data.sequenceSkipped", "Sequence " + path + ": skipped " + parts, path});
  }
  return true;
}

std::vector<std::string> sequenceSources(const std::vector<Value>& docs) {
  std::vector<std::string> out;
  std::function<void(const Value*)> visit = [&](const Value* fields) {
    if (fields == nullptr || !fields->isObject()) return;
    for (uint32_t i = 0; i < fields->size(); i++) {
      const Value& f = fields->entry(i).value;
      if (!f.isObject()) continue;
      const std::string kind = stringField(f, "kind");
      if (kind == "object") {
        visit(field(f, "fields"));
      } else if (kind == "sequence" && isString(field(f, "source"))) {
        const std::string s = stringField(f, "source");
        if (std::find(out.begin(), out.end(), s) == out.end()) out.push_back(s);
      }
    }
  };
  for (const Value& d : docs) visit(field(d, "fields"));
  return out;
}

double roundHalfAway(double x) {
  const auto jsRound = [](double y) {
    const double f = std::floor(y);
    return y - f >= 0.5 ? f + 1 : f;
  };
  return x < 0 ? -jsRound(-x) : jsRound(x);
}

Value buildDesignData(const std::vector<Value>& docs, const TableLookup& tables,
                      std::vector<DataWarning>& warnings) {
  ObjectBuilder out;
  std::vector<std::string> names;
  for (const Value* doc : sortedDocs(docs)) {
    const std::string name = stringField(*doc, "name");
    const std::string path = "data." + name;
    if (std::find(names.begin(), names.end(), name) != names.end()) {
      warnings.push_back({"data.duplicateName",
                          "Data source name \"" + name + "\" is used twice; \"" +
                              stringField(*doc, "id") + "\" is ignored",
                          path});
      continue;
    }
    names.push_back(name);
    out.set(text(name), designFieldsValue(field(*doc, "fields"), path, tables, warnings));
  }
  return out.finish();
}

bool dataSegments(const std::string& path, std::vector<std::string>* segs) {
  segs->clear();
  size_t start = 0;
  std::vector<std::string> all;
  for (;;) {
    const size_t dot = path.find('.', start);
    all.push_back(path.substr(start, dot == std::string::npos ? std::string::npos : dot - start));
    if (dot == std::string::npos) break;
    start = dot + 1;
  }
  if (all[0] != "data") return false;
  for (const std::string& s : all) {
    if (s.empty()) return false;
  }
  segs->assign(all.begin() + 1, all.end());
  return true;
}

namespace {

/** The element of a list or the value of an object that a segment names, or null. */
const Value* partOf(const Value& value, const std::string& segment) {
  if (value.isList()) {
    if (!isIndex(segment)) return nullptr;
    const double index = std::strtod(segment.c_str(), nullptr);
    return index < value.size() ? &value.item(static_cast<uint32_t>(index)) : nullptr;
  }
  return field(value, segment);
}

/** The value at a path of segments, or null. */
const Value* findIn(const Value& tree, const std::vector<std::string>& segs, size_t from = 0) {
  const Value* cur = &tree;
  for (size_t i = from; i < segs.size() && cur != nullptr; i++) cur = partOf(*cur, segs[i]);
  return cur;
}

/** Whether `setIn` finds the place. The last segment can also be a new key of an object. */
bool hasPlace(const Value& tree, const std::vector<std::string>& segs) {
  const Value* cur = &tree;
  for (size_t i = 0; i < segs.size(); i++) {
    const Value* next = partOf(*cur, segs[i]);
    if (next == nullptr) return cur->isObject() && i + 1 == segs.size();
    cur = next;
  }
  return true;
}

/**
 * Puts a value at a path; false if the path does not exist. As a rule a number takes the place of
 * another one: the lists and objects around it stay then, and the cost does not depend on how
 * many fields a data source has.
 */
bool put(Value& tree, const std::vector<std::string>& segs, const Value& value) {
  if (value.isNone()) return false;
  const Value* old = findIn(tree, segs);
  if (old == nullptr || old->nesting() != value.nesting()) {
    Value next;
    if (!setIn(tree, segs, 0, value, &next)) return false;
    tree = next;
    return true;
  }
  Value* at = &tree;
  for (const std::string& s : segs) {
    at = at->own(partOf(*at, s));
    if (at == nullptr) return false;
  }
  *at = value;
  return true;
}

/** Whether a layer has a value for a path, or for something that the path is part of. */
template <class Layer>
bool covers(const Layer& layer, const std::string& path) {
  if (layer.empty()) return false;
  const std::string_view whole(path);
  for (size_t end = whole.size(); end != std::string_view::npos; end = whole.rfind('.', end - 1)) {
    if (layer.find(whole.substr(0, end)) != layer.end()) return true;
    if (end == 0) break;
  }
  return false;
}

/** Whether a layer has a value for a part of what is at a path. */
template <class Layer>
bool coversPart(const Layer& layer, const std::string& path) {
  if (layer.empty()) return false;
  const std::string inside = path + ".";
  const auto next = layer.lower_bound(inside);
  return next != layer.end() && next->first.compare(0, inside.size(), inside) == 0;
}

}  // namespace

Value getIn(const Value& tree, const std::vector<std::string>& segs, size_t from) {
  const Value* found = findIn(tree, segs, from);
  return found == nullptr ? Value() : *found;
}

bool setIn(const Value& tree, const std::vector<std::string>& segs, size_t from,
           const Value& value, Value* out) {
  if (from == segs.size()) {
    *out = value;
    return true;
  }
  const std::string& head = segs[from];
  if (tree.isList()) {
    if (!isIndex(head)) return false;
    const double index = std::strtod(head.c_str(), nullptr);
    if (index >= tree.size()) return false;
    const uint32_t at = static_cast<uint32_t>(index);
    Value child;
    if (!setIn(tree.item(at), segs, from + 1, value, &child)) return false;
    ListBuilder b(tree.size());
    for (uint32_t i = 0; i < tree.size(); i++) b.add(i == at ? child : tree.item(i));
    *out = b.finish();
    return true;
  }
  if (tree.isObject()) {
    const Value* existing = field(tree, head);
    if (existing == nullptr && from + 1 < segs.size()) return false;
    Value child;
    if (!setIn(existing == nullptr ? Value::null() : *existing, segs, from + 1, value, &child)) {
      return false;
    }
    *out = withField(tree, head, child);
    return true;
  }
  return false;
}

void DataModel::build(const std::vector<Value>& docs, uint32_t randomSeed,
                      const TableLookup& tables, bool simulated,
                      std::vector<DataWarning>& warnings) {
  simulated_ = simulated;
  fields_.clear();
  overrides_.clear();
  can_.clear();
  signals_.clear();
  sequences_.clear();
  tables_ = tables;
  ObjectBuilder out;
  std::vector<std::string> names;
  for (const Value* doc : sortedDocs(docs)) {
    const std::string name = stringField(*doc, "name");
    const std::string path = "data." + name;
    if (std::find(names.begin(), names.end(), name) != names.end()) {
      warnings.push_back({"data.duplicateName",
                          "Data source name \"" + name + "\" is used twice; \"" +
                              stringField(*doc, "id") + "\" is ignored",
                          path});
      continue;
    }
    names.push_back(name);
    const Value* f = field(*doc, "fields");
    out.set(text(name), fieldsValue(f == nullptr ? Value() : *f, path, randomSeed, warnings));
  }
  std::stable_sort(signals_.begin(), signals_.end(),
                   [](const Signal& a, const Signal& b) { return a.path < b.path; });
  std::stable_sort(sequences_.begin(), sequences_.end(),
                   [](const Sequence& a, const Sequence& b) { return a.path < b.path; });
  base_ = out.finish();
  if (simulated_) {
    for (Signal& s : signals_) put(base_, s.segs, Value::number(signalValue(s, 0)));
    for (const Sequence& s : sequences_) put(base_, s.segs, sequenceValue(s, 0));
  }
  effective_ = base_;
}

Value DataModel::fieldsValue(const Value& fields, const std::string& path, uint32_t seed,
                             std::vector<DataWarning>& warnings) {
  ObjectBuilder out;
  if (fields.isObject()) {
    for (uint32_t i = 0; i < fields.size(); i++) {
      const ObjectEntry& e = fields.entry(i);
      out.set(e.key, fieldValue(e.value, path + "." + utf8(e.key), seed, warnings));
    }
  }
  return out.finish();
}

Value DataModel::fieldValue(const Value& f, const std::string& path, uint32_t seed,
                            std::vector<DataWarning>& warnings) {
  if (!f.isObject()) {
    warnings.push_back({"data.invalidField", "Invalid data field at " + path, path});
    return Value::null();
  }
  const std::string kind = stringField(f, "kind");
  if (kind == "value") {
    fields_[path] = {path, kind, f};
    const Value* v = field(f, "value");
    return v == nullptr ? Value::null() : toValue(*v);
  }
  if (kind == "object") {
    fields_[path] = {path, kind, f};
    const Value* sub = field(f, "fields");
    return fieldsValue(sub == nullptr ? Value() : *sub, path, seed, warnings);
  }
  if (kind == "signal") {
    fields_[path] = {path, kind, f};
    Signal s;
    s.path = path;
    dataSegments(path, &s.segs);
    s.min = num(field(f, "min"), 0);
    s.max = num(field(f, "max"), 1);
    const double period = num(field(f, "periodMs"), 1000);
    s.periodMs = period > 0 ? period : 1000;
    s.wave = stringField(f, "wave", "constant");
    s.phase = num(field(f, "phase"), 0);
    const Value* integer = field(f, "integer");
    s.integer = integer != nullptr && integer->isBoolean() && integer->asBoolean();
    s.stepPerSec = num(field(f, "stepPerSec"), (s.max - s.min) / 2);
    s.seed = static_cast<uint32_t>(toInt32(num(field(f, "seed"), 0)) ^ static_cast<int32_t>(seed));
    if (s.wave == "randomWalk") {
      s.walking = true;
      s.walkValue = (s.min + s.max) / 2;
      s.walkState = s.seed;
    }
    signals_.push_back(s);
    return Value::null();
  }
  if (kind == "sequence") {
    // P1 (05 § 5.9): samples of a CSV column at virtual time t.
    fields_[path] = {path, kind, f};
    Sequence q;
    q.path = path;
    dataSegments(path, &q.segs);
    q.spec = sequenceSpec(f);
    const TableState* state = tables_ ? tables_(q.spec.source) : nullptr;
    const bool loading = state != nullptr && state->status == TableState::kPending;
    q.hasTrack = sequenceTrackOf(q.spec, path, tables_, warnings, &q.track);
    const Value* design = field(f, "designValue");
    q.waiting = loading && design != nullptr ? toValue(*design) : Value::null();
    sequences_.push_back(std::move(q));
    return Value::null();
  }
  warnings.push_back({"data.invalidField", "Invalid data field at " + path, path});
  return Value::null();
}

double DataModel::signalValue(Signal& s, double t) {
  const double min = s.min;
  const double max = s.max;
  const double x = t / s.periodMs + s.phase;
  const double p = x - std::floor(x);
  double v;
  if (s.wave == "sine") {
    v = min + (max - min) * (0.5 - 0.5 * std::cos(2 * kPi * p));
  } else if (s.wave == "triangle") {
    v = min + (max - min) * (1 - std::fabs(2 * p - 1));
  } else if (s.wave == "saw") {
    v = min + (max - min) * p;
  } else if (s.wave == "square") {
    v = p < 0.5 ? min : max;
  } else if (s.wave == "ramp") {
    v = min + (max - min) * std::min(1.0, std::max(0.0, t / s.periodMs));
  } else if (s.wave == "randomWalk") {
    const double target = std::floor((t * 60) / 1000);
    while (s.walkSteps < target) {
      s.walkSteps++;
      const double r = mulberryNext(s.walkState) / 4294967296.0;
      s.walkValue += ((2 * r - 1) * s.stepPerSec) / 60;
      s.walkValue = std::min(max, std::max(min, s.walkValue));
    }
    v = s.walkValue;
  } else {
    v = min;
  }
  return s.integer ? roundHalfAway(v) : v;
}

void DataModel::reapply() {
  Value tree = base_;
  std::vector<std::string> segs;
  // CAN values (05 § 5.9.1) first: the overrides win over them.
  for (const Layer* layer : {&can_, &overrides_}) {
    for (const auto& v : *layer) {
      if (dataSegments(v.first, &segs)) put(tree, segs, v.second);
    }
  }
  effective_ = tree;
}

void DataModel::show(const std::string& path, const std::vector<std::string>& segs,
                     const Value& value) {
  if (coversPart(overrides_, path) || coversPart(can_, path)) reapply();
  else if (!covers(overrides_, path) && !covers(can_, path)) put(effective_, segs, value);
}

void DataModel::change(const std::string& path, const std::vector<std::string>& segs,
                       const Value& value, std::vector<DataChange>* out) {
  const Value* own = findIn(base_, segs);
  if (own == nullptr || own->identical(value)) return;
  Value previous = getIn(effective_, segs);
  put(base_, segs, value);
  show(path, segs, value);
  Value now = getIn(effective_, segs);
  if (previous.isNone()) previous = Value::null();
  if (now.isNone()) now = Value::null();
  if (!previous.identical(now)) out->push_back({path, previous, now});
}

bool DataModel::setCan(const std::string& path, const Value& value) {
  Value& stored = can_[path];
  if (stored.identical(value)) return false;
  stored = value;
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs)) return true;
  if (coversPart(overrides_, path)) reapply();
  else if (!covers(overrides_, path)) put(effective_, segs, value);
  return true;
}

bool DataModel::clearCan(const std::string& path) {
  if (can_.erase(path) == 0) return false;
  std::vector<std::string> segs;
  if (dataSegments(path, &segs)) show(path, segs, getIn(base_, segs));
  return true;
}

Value DataModel::own(const std::string& path) const {
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs)) return Value();
  return getIn(base_, segs);
}

Value DataModel::get(const std::string& path) const {
  if (path == "data") return effective_;
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs)) return Value();
  return getIn(effective_, segs);
}

std::string DataModel::setOverride(const std::string& path, const Value& value) {
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs) || segs.empty()) return "Invalid data path \"" + path + "\"";
  if (value.isNone()) {
    if (overrides_.erase(path) == 0) return std::string();
    // What was under it shows again: the CAN value of the field, or its own one.
    const auto can = can_.find(path);
    const bool hasCan = can != can_.end();
    const Value under = hasCan ? can->second : getIn(base_, segs);
    if (under.isNone() || covers(overrides_, path) || coversPart(overrides_, path) ||
        coversPart(can_, path) || (!hasCan && covers(can_, path))) {
      reapply();
    } else {
      put(effective_, segs, under);
    }
    return std::string();
  }
  if (!hasPlace(base_, segs)) return "Unknown data path \"" + path + "\"";
  overrides_[path] = value;
  // New keys of an object keep one order, whichever came first.
  if (coversPart(overrides_, path) || findIn(effective_, segs) == nullptr) reapply();
  else put(effective_, segs, value);
  return std::string();
}

const DataModel::Field* DataModel::owner(const std::vector<std::string>& segs,
                                         size_t* depth) const {
  if (segs.size() < 2) return nullptr;
  std::string path = "data." + segs[0];
  for (size_t i = 1; i < segs.size(); i++) {
    path += "." + segs[i];
    const auto it = fields_.find(path);
    if (it == fields_.end()) return nullptr;
    if (it->second.kind != "object") {
      *depth = i + 1;
      return &it->second;
    }
  }
  const auto it = fields_.find(path);
  if (it == fields_.end()) return nullptr;
  *depth = segs.size();
  return &it->second;
}

std::string DataModel::write(const std::string& path, SetDataOp op, const Value* arg,
                             Value* written) {
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs) || segs.empty()) return "Invalid data path \"" + path + "\"";
  size_t depth = 0;
  const Field* f = owner(segs, &depth);
  if (f == nullptr) return "Unknown data path \"" + path + "\"";
  if (f->kind != "value") {
    return f->path + " is a " + f->kind + " field and cannot be written";
  }
  const Value* writable = field(f->def, "writable");
  if (writable != nullptr && writable->isBoolean() && !writable->asBoolean()) {
    return f->path + " is not writable";
  }
  const Value current = getIn(effective_, segs);
  if (current.isNone() || getIn(base_, segs).isNone()) return "Unknown data path \"" + path + "\"";
  Value next;
  switch (op) {
    case SetDataOp::kSet:
      next = arg == nullptr ? Value::null() : *arg;
      break;
    case SetDataOp::kIncrement: {
      const Value by = arg == nullptr || arg->isNull() ? Value::number(1) : *arg;
      if (!current.isNumber() || !by.isNumber()) return "increment needs numbers at \"" + path + "\"";
      next = Value::number(current.asNumber() + by.asNumber());
      break;
    }
    case SetDataOp::kToggle:
      if (!current.isBoolean()) return "toggle needs a boolean at \"" + path + "\"";
      next = Value::boolean(!current.asBoolean());
      break;
    case SetDataOp::kPush: {
      if (!current.isList()) return "push needs a list at \"" + path + "\"";
      ListBuilder b(current.size() + 1);
      for (uint32_t i = 0; i < current.size(); i++) b.add(current.item(i));
      b.add(arg == nullptr ? Value::null() : *arg);
      next = b.finish();
      break;
    }
    case SetDataOp::kRemoveAt: {
      if (!current.isList()) return "removeAt needs a list at \"" + path + "\"";
      const bool ok = arg != nullptr && arg->isNumber() &&
                      std::floor(arg->asNumber()) == arg->asNumber() && arg->asNumber() >= 0 &&
                      arg->asNumber() < current.size();
      if (!ok) {
        return "removeAt: invalid index " + (arg == nullptr ? std::string("undefined") : toJson(*arg)) +
               " at \"" + path + "\"";
      }
      const uint32_t drop = static_cast<uint32_t>(arg->asNumber());
      ListBuilder b(current.size() - 1);
      for (uint32_t i = 0; i < current.size(); i++) {
        if (i != drop) b.add(current.item(i));
      }
      next = b.finish();
      break;
    }
  }
  if (depth == segs.size()) {
    Value checked;
    const std::string type = stringField(f->def, "type");
    if (!checkType(type, next, &checked)) {
      return "Cannot write " + toJson(next) + " to " + type + " field " + f->path;
    }
    next = checked;
  }
  if (!put(base_, segs, next)) return "Unknown data path \"" + path + "\"";
  // A written CAN field shows the write until the next frame (05 § 5.9.1).
  if (can_.erase(f->path) > 0) {
    segs.resize(depth);
    show(f->path, segs, getIn(base_, segs));
  } else {
    show(path, segs, next);
  }
  *written = next;
  return std::string();
}

std::vector<DataChange> DataModel::updateSignals(double t) {
  std::vector<DataChange> out;
  if (!simulated_) return out;
  for (Signal& s : signals_) change(s.path, s.segs, Value::number(signalValue(s, t)), &out);
  return out;
}

Value DataModel::sequenceValue(const Sequence& s, double t) const {
  return s.hasTrack ? Value::number(sampleSequence(s.track, t)) : s.waiting;
}

std::vector<DataChange> DataModel::updateSequences(double t) {
  std::vector<DataChange> out;
  if (!simulated_) return out;
  for (const Sequence& s : sequences_) {
    if (s.hasTrack) change(s.path, s.segs, sequenceValue(s, t), &out);
  }
  return out;
}

std::vector<DataChange> DataModel::simulate(bool on, double t) {
  std::vector<DataChange> out;
  simulated_ = on;
  for (Signal& s : signals_) {
    change(s.path, s.segs, on ? Value::number(signalValue(s, t)) : Value::null(), &out);
  }
  for (const Sequence& s : sequences_) {
    change(s.path, s.segs, on ? sequenceValue(s, t) : Value::null(), &out);
  }
  return out;
}

std::vector<DataChange> DataModel::tableChanged(const std::string& assetId, double t,
                                               std::vector<DataWarning>& warnings) {
  std::vector<DataChange> out;
  for (Sequence& s : sequences_) {
    if (s.spec.source != assetId) continue;
    s.hasTrack = sequenceTrackOf(s.spec, s.path, tables_, warnings, &s.track);
    s.waiting = Value::null();
    if (simulated_) change(s.path, s.segs, sequenceValue(s, t), &out);
  }
  return out;
}

std::string DataModel::checkFeedValue(const std::string& path, const Value& value,
                                      Value* out) const {
  std::vector<std::string> segs;
  if (!dataSegments(path, &segs) || segs.size() < 2) return "not a field path";
  size_t depth = 0;
  const Field* f = owner(segs, &depth);
  if (f == nullptr) return "unknown path";
  if (depth == segs.size()) {
    if (f->kind == "object") return "an object field cannot be replaced whole; send its fields";
    if (f->kind == "signal" || f->kind == "sequence") {
      if (!value.isNumber()) return "a " + f->kind + " needs a number";
      *out = value;
      return std::string();
    }
    const std::string type = stringField(f->def, "type");
    Value checked;
    if (!checkType(type, value, &checked)) {
      return "not a " + (isString(field(f->def, "type")) ? type : std::string("undefined"));
    }
    *out = checked;
    return std::string();
  }
  if (f->kind != "value") return "unknown path";
  const Value current = getIn(base_, segs);
  if (current.isNone()) return "unknown path";
  const auto kindOf = [](const Value& v) -> std::string {
    if (v.isNull()) return "null";
    if (v.isList()) return "list";
    if (v.isObject()) return "object";
    if (v.isNumber()) return "number";
    if (v.isString()) return "string";
    if (v.isBoolean()) return "boolean";
    return "undefined";
  };
  if (!current.isNull() && !value.isNull() && kindOf(current) != kindOf(value)) {
    return "a " + kindOf(value) + " cannot replace a " + kindOf(current);
  }
  *out = value;
  return std::string();
}

std::vector<std::pair<std::string, Value>> DataModel::overrideEntries() const {
  return std::vector<std::pair<std::string, Value>>(overrides_.begin(), overrides_.end());
}

}  // namespace artz::logic
