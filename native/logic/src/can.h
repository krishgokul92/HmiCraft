/**
 * CAN signals (P1, 02 § 2.13.1, 05 § 5.9.1): the catalogs of the data documents, decoding frames
 * into field values and encoding field values into frames as a DBC defines them, the simulated
 * bus, replays and the bus log. One code for the editor (WebAssembly) and every player.
 */
#pragma once
#include <array>
#include <cstdint>
#include <deque>
#include <functional>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <vector>

#include "data.h"
#include "artz/value.h"

namespace artz::logic {

/** A classic or FD frame. */
struct CanFrame {
  uint32_t id = 0;
  bool extended = false;
  uint8_t length = 0;
  std::array<uint8_t, 64> data{};
};

/** A field value a frame gives. */
struct CanValue {
  std::string path;
  Value value;
};

/** A field that has no value from the bus any more. */
struct CanLoss {
  std::string path;
  /** The message that did not come (and its data document's name), and how long it may stay away. */
  std::string source;
  std::string message;
  double timeoutMs = 0;
  /** A frame gave the field a value before. */
  bool heard = false;
};

class CanBus {
 public:
  /**
   * The catalogs of the data documents and the fields that read them. `simulated`: the simulated
   * bus stands in for the car until its frames come.
   */
  void build(const std::vector<Value>& docs, bool simulated, std::vector<DataWarning>& warnings);
  bool empty() const { return messages_.empty(); }
  /** Some field reads a signal: the bus runs. */
  bool active() const { return !bindings_.empty(); }

  /** The field values a frame gives at virtual time `t` (frames of no message give none). */
  std::vector<CanValue> decode(const CanFrame& frame, double t);
  /** A frame from elsewhere: its message is no longer simulated. */
  void heard(const CanFrame& frame);
  /**
   * The fields whose value went by `t`, each once: their message has a time limit (`timeoutMs`),
   * no frame carried them for that long (or none ever did), and the simulated bus does not stand
   * in for the car.
   */
  std::vector<CanLoss> lost(double t);
  /**
   * The simulated frames due at virtual time `t`, encoded from the fields' own values. Each
   * message sends at most one frame per call.
   */
  std::vector<CanFrame> due(double t, const std::function<Value(const std::string&)>& own,
                            std::vector<DataWarning>& warnings);
  /**
   * The frame a write of `path` at `t` sends (false: the path reads no signal). The time limit of
   * the field starts again.
   */
  bool written(const std::string& path, double t,
               const std::function<Value(const std::string&)>& value, CanFrame* out,
               std::vector<DataWarning>& warnings);
  /**
   * Turns the simulated bus on or off for one message. False: no such message. `own` gets the
   * fields that show their own value again until the next frame.
   */
  bool simulate(const std::string& source, const std::string& message, bool on,
                std::vector<std::string>* own);
  /** The same for the whole bus; off, a message of the car keeps what its frames gave. */
  void simulateAll(bool on, std::vector<std::string>* own);
  /** The data document (its name) of the message a frame belongs to, or "". */
  std::string sourceOf(const CanFrame& frame) const;

  /** Logs a frame: `s` simulated, `i` from elsewhere, `o` written. */
  void log(double t, char dir, const CanFrame& frame);
  /** `{seq, frames, messages}` after log number `since` (08 § 8.3 snapshot `can`). */
  Value state(double since) const;

  /** Plays a recording `[{t, id, extended?, data}]` from virtual time `now`; null stops it. */
  void replay(const Value& frames, double speed, bool loop, double now);
  /** The recorded frames due at virtual time `t`. */
  std::vector<CanFrame> replayDue(double t);

  /** Hex bytes (2 digits a byte) into a frame's data; false when it is not hex or too long. */
  static bool parseHex(const std::string& hex, CanFrame* frame);
  static std::string hex(const CanFrame& frame);
  /** A frame from `{id, extended?, data}`; false when it is not one. */
  static bool frameOf(const Value& v, CanFrame* frame);
  static Value frameValue(const CanFrame& frame);

 private:
  struct Signal {
    std::string name;
    int start = 0;
    int length = 1;
    bool big = false;
    bool isSigned = false;
    /** 0 integer, 1 float32, 2 float64. */
    int valueType = 0;
    double factor = 1;
    double offset = 0;
    bool hasMin = false;
    double min = 0;
    bool multiplexer = false;
    bool multiplexed = false;
    int64_t multiplexValue = 0;
    std::vector<std::pair<int64_t, std::string>> values;
  };
  struct Message {
    std::string source;
    std::string name;
    uint32_t id = 0;
    bool extended = false;
    int length = 8;
    double cycleMs = 100;
    /** How long a value stands without a frame, ms; 0: for ever. */
    double timeoutMs = 0;
    std::vector<Signal> signals;
    int multiplexer = -1;
    std::vector<int64_t> multiplexValues;
    /** Indexes into `bindings_`. */
    std::vector<size_t> bound;
    bool external = false;
    bool off = false;
    double next = 0;
    size_t turn = 0;
    uint64_t seen = 0;
  };
  struct Binding {
    std::string path;
    size_t message = 0;
    size_t signal = 0;
    /** The field's type: number, integer, boolean or string. */
    std::string type;
    /** Virtual time of the last frame or write that gave it a value. */
    double since = kNever;
    /** The time limit is over: `lost` told. */
    bool gone = false;
  };

  static constexpr double kNever = -std::numeric_limits<double>::infinity();

  static uint64_t key(uint32_t id, bool extended) {
    return (static_cast<uint64_t>(extended) << 32) | id;
  }
  /** The simulated bus stands in for the car. */
  bool standsIn(const Message& m) const { return simulated_ && !m.external && !m.off; }
  /** Forgets what frames gave the message's fields. */
  void forget(Message& m, std::vector<std::string>* own);
  const Message* messageOf(const CanFrame& frame) const;
  bool encode(const Message& m, const std::function<Value(const std::string&)>& valueOf,
              bool hasMux, int64_t mux, CanFrame* out, std::vector<DataWarning>& warnings) const;

  std::vector<Message> messages_;
  std::map<uint64_t, size_t> byId_;
  std::vector<Binding> bindings_;
  std::map<std::string, size_t> byPath_;
  bool simulated_ = true;

  std::deque<std::pair<uint64_t, std::pair<double, std::pair<char, CanFrame>>>> log_;
  uint64_t seq_ = 0;

  struct Recorded {
    double t = 0;
    CanFrame frame;
  };
  std::vector<Recorded> replay_;
  size_t replayAt_ = 0;
  double replayStart_ = 0;
  double replaySpeed_ = 1;
  bool replayLoop_ = false;
};

/** Bits of a frame as a DBC numbers them (exposed for tests). */
bool canExtract(const uint8_t* data, int bytes, int start, int length, bool big, uint64_t* raw);
void canInsert(uint8_t* data, int bytes, int start, int length, bool big, uint64_t raw);

}  // namespace artz::logic
