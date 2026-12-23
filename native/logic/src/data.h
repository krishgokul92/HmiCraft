/**
 * The data tree (02 § 2.13, 05 § 5.9): design values (`packages/runtime-core/src/data.ts`) and
 * the data of Play mode with signals, writes and overrides (`simulation.ts`).
 */
#pragma once
#include <functional>
#include <map>
#include <string>
#include <vector>

#include "artz/value.h"

namespace artz::logic {

struct DataWarning {
  std::string code;
  std::string message;
  std::string path;
};

struct DataChange {
  std::string path;
  Value previous;
  Value value;
};

/** A CSV table as the package holds it (12.12): numbers by column, gaps as marked NaNs. */
struct DataTable {
  std::vector<std::string> columns;
  uint32_t rows = 0;
  std::vector<const double*> values;
  /** 0: a number; 1: an empty cell; 2: not a number; 3: the row was bad. */
  int cell(size_t column, uint32_t row, double* out) const;
};

/** A CSV data asset as the player sees it: being read, ready, or failed. */
struct TableState {
  enum Status : uint8_t { kPending, kReady, kFailed } status = kPending;
  std::string error;
  DataTable table;
};
using TableLookup = std::function<const TableState*(const std::string& assetId)>;

/** How a sequence field samples its CSV column (02 § 2.13). */
struct SequenceSpec {
  std::string source;
  std::string column;
  bool hasTimeColumn = false;
  std::string timeColumn;
  double timeScale = 1;
  double sampleMs = 100;
  bool loop = false;
  bool step = false;
};
SequenceSpec sequenceSpec(const Value& def);

struct SequenceTrack {
  std::vector<double> times;
  std::vector<double> values;
  double durationMs = 0;
  double periodMs = 0;
  bool step = false;
  bool wrapToFirst = false;
};
double sampleSequence(const SequenceTrack& track, double t);
/** The track of a sequence, with warnings; false while the CSV loads or when it has none. */
bool sequenceTrackOf(const SequenceSpec& spec, const std::string& path, const TableLookup& tables,
                     std::vector<DataWarning>& warnings, SequenceTrack* out);
/** Asset ids of the CSVs that sequence fields read. */
std::vector<std::string> sequenceSources(const std::vector<Value>& docs);

/** The design-data tree of the data documents (02 § 2.13). */
Value buildDesignData(const std::vector<Value>& docs, const TableLookup& tables,
                      std::vector<DataWarning>& warnings);

/** The segments below `data` of a data path; false for a path that is not one. */
bool dataSegments(const std::string& path, std::vector<std::string>* segs);
/** The value at a path of segments, or none. */
Value getIn(const Value& tree, const std::vector<std::string>& segs, size_t from = 0);
/** A copy of `tree` with the value at the segments replaced; false if the path does not exist. */
bool setIn(const Value& tree, const std::vector<std::string>& segs, size_t from,
           const Value& value, Value* out);
double roundHalfAway(double x);

enum class SetDataOp : uint8_t { kSet, kIncrement, kToggle, kPush, kRemoveAt };

class DataModel {
 public:
  /**
   * `simulated`: signal waves and CSV sequences play; else their fields have no value (null)
   * until something from outside gives them one.
   */
  void build(const std::vector<Value>& docs, uint32_t randomSeed, const TableLookup& tables,
             bool simulated, std::vector<DataWarning>& warnings);
  const Value& tree() const { return effective_; }
  /** The value at a data path, or none. */
  Value get(const std::string& path) const;
  /**
   * A value from outside that stands over the field's own one and the CAN bus's; none clears it,
   * null is "not known". An error message, or "".
   */
  std::string setOverride(const std::string& path, const Value& value);
  /**
   * `setData` (03 § 3.3); an error message, or "". `written` gets the stored value. What an
   * operation starts from (the number to increment, the list to push to) is what the design sees:
   * an override or a CAN value goes before the field's own one.
   */
  std::string write(const std::string& path, SetDataOp op, const Value* arg, Value* written);
  bool hasSignals() const { return !signals_.empty(); }
  std::vector<DataChange> updateSignals(double t);
  bool hasSequences() const { return !sequences_.empty(); }
  std::vector<DataChange> updateSequences(double t);
  /** Turns the waves and sequences on or off at `t`. */
  std::vector<DataChange> simulate(bool on, double t);
  /** A CSV changed (`reloadAsset`): its sequences take the new samples at `t`. */
  std::vector<DataChange> tableChanged(const std::string& assetId, double t,
                                       std::vector<DataWarning>& warnings);
  /** An error message for a value a feed sends to a path, or "" with the value to store. */
  std::string checkFeedValue(const std::string& path, const Value& value, Value* out) const;
  /**
   * A value decoded from a CAN frame (05 § 5.9.1): between the field's own value and the
   * overrides. False when it is the value already there.
   */
  bool setCan(const std::string& path, const Value& value);
  /** The field shows its own value again, not one of the CAN bus. False when it does already. */
  bool clearCan(const std::string& path);
  /** The field's own value at a path (simulation, writes), without CAN values or overrides. */
  Value own(const std::string& path) const;
  std::vector<std::pair<std::string, Value>> overrideEntries() const;

 private:
  /** Values by data path that cover the fields' own ones. */
  using Layer = std::map<std::string, Value, std::less<>>;
  struct Field {
    std::string path;
    std::string kind;
    Value def;
  };
  struct Signal {
    std::string path;
    std::vector<std::string> segs;
    std::string wave;
    double min = 0, max = 1, periodMs = 1000, phase = 0, stepPerSec = 0.5;
    bool integer = false;
    uint32_t seed = 0;
    bool walking = false;
    double walkValue = 0;
    double walkSteps = 0;
    uint32_t walkState = 0;
  };
  struct Sequence {
    std::string path;
    std::vector<std::string> segs;
    SequenceSpec spec;
    bool hasTrack = false;
    SequenceTrack track;
    Value waiting = Value::null();
  };
  Value sequenceValue(const Sequence& s, double t) const;
  Value fieldsValue(const Value& fields, const std::string& path, uint32_t seed,
                    std::vector<DataWarning>& warnings);
  Value fieldValue(const Value& field, const std::string& path, uint32_t seed,
                   std::vector<DataWarning>& warnings);
  double signalValue(Signal& s, double t);
  /** A field's own value changes by itself; adds what the design sees of it to `out`. */
  void change(const std::string& path, const std::vector<std::string>& segs, const Value& value,
              std::vector<DataChange>* out);
  /** The own value at a path changed: shows it to the design, unless something covers it. */
  void show(const std::string& path, const std::vector<std::string>& segs, const Value& value);
  /** Makes `effective_` anew: the slow way, for values that lie inside one another. */
  void reapply();
  /** The field that owns a path, and how many segments deep it is. */
  const Field* owner(const std::vector<std::string>& segs, size_t* depth) const;

  std::map<std::string, Field> fields_;
  std::vector<Signal> signals_;
  std::vector<Sequence> sequences_;
  TableLookup tables_;
  /** The fields' own values. */
  Value base_;
  Layer overrides_;
  Layer can_;
  bool simulated_ = true;
  /** What the design sees: `base_`, over it `can_`, over that `overrides_`. */
  Value effective_;
};

}  // namespace artz::logic
