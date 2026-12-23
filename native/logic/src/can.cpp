#include "can.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <limits>

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

constexpr size_t kLogSize = 500;

double num(const Value* v, double fallback) {
  return v != nullptr && v->isNumber() && std::isfinite(v->asNumber()) ? v->asNumber() : fallback;
}

bool boolOf(const Value* v) { return v != nullptr && v->isBoolean() && v->asBoolean(); }

/** The bytes a DLC allows: 0–8, then the CAN FD steps. */
int frameBytes(int length) {
  static const int kFd[] = {8, 12, 16, 20, 24, 32, 48, 64};
  if (length <= 8) return std::max(0, length);
  for (const int b : kFd) {
    if (length <= b) return b;
  }
  return 64;
}

uint64_t mask(int bits) { return bits >= 64 ? ~0ull : ((1ull << bits) - 1); }

}  // namespace

bool canExtract(const uint8_t* data, int bytes, int start, int length, bool big, uint64_t* raw) {
  if (length < 1 || length > 64 || start < 0) return false;
  uint64_t r = 0;
  if (big) {
    // Motorola: `start` is the most significant bit; DBC numbers bit 7 of byte 0 as 7, and the
    // next more significant byte follows in the frame.
    int pos = start;
    for (int i = 0; i < length; i++) {
      const int byte = pos / 8;
      if (byte >= bytes || pos < 0) return false;
      const int bit = pos % 8;
      r = (r << 1) | ((data[byte] >> bit) & 1u);
      pos = bit == 0 ? pos + 15 : pos - 1;
    }
  } else {
    if (start + length > bytes * 8) return false;
    for (int i = 0; i < length; i++) {
      const int pos = start + i;
      r |= static_cast<uint64_t>((data[pos / 8] >> (pos % 8)) & 1u) << i;
    }
  }
  *raw = r;
  return true;
}

void canInsert(uint8_t* data, int bytes, int start, int length, bool big, uint64_t raw) {
  if (length < 1 || length > 64 || start < 0) return;
  if (big) {
    int pos = start;
    for (int i = length - 1; i >= 0; i--) {
      const int byte = pos / 8;
      if (byte >= bytes || pos < 0) return;
      const int bit = pos % 8;
      const uint8_t m = static_cast<uint8_t>(1u << bit);
      if ((raw >> i) & 1u) data[byte] |= m;
      else data[byte] &= static_cast<uint8_t>(~m);
      pos = bit == 0 ? pos + 15 : pos - 1;
    }
  } else {
    if (start + length > bytes * 8) return;
    for (int i = 0; i < length; i++) {
      const int pos = start + i;
      const uint8_t m = static_cast<uint8_t>(1u << (pos % 8));
      if ((raw >> i) & 1u) data[pos / 8] |= m;
      else data[pos / 8] &= static_cast<uint8_t>(~m);
    }
  }
}

void CanBus::build(const std::vector<Value>& docs, bool simulated,
                   std::vector<DataWarning>& warnings) {
  simulated_ = simulated;
  messages_.clear();
  byId_.clear();
  bindings_.clear();
  byPath_.clear();
  replay_.clear();
  replayAt_ = 0;
  for (const Value& doc : docs) {
    const std::string source = stringField(doc, "name");
    const Value* can = field(doc, "can");
    if (source.empty() || can == nullptr || !can->isObject()) continue;
    const Value* list = field(*can, "messages");
    if (list == nullptr || !list->isList()) continue;
    std::map<std::string, size_t> byName;
    for (uint32_t i = 0; i < list->size(); i++) {
      const Value& mv = list->item(i);
      Message m;
      m.source = source;
      m.name = stringField(mv, "name");
      const double id = num(field(mv, "id"), -1);
      m.extended = boolOf(field(mv, "extended"));
      const double maxId = m.extended ? 0x1FFFFFFF : 0x7FF;
      if (m.name.empty() || id < 0 || id > maxId || std::floor(id) != id) {
        warnings.push_back({"can.invalidMessage",
                            "CAN message \"" + m.name + "\" of data." + source +
                                " has no valid id; ignored",
                            "data." + source});
        continue;
      }
      m.id = static_cast<uint32_t>(id);
      m.length = frameBytes(static_cast<int>(num(field(mv, "length"), 8)));
      m.cycleMs = std::max(0.0, num(field(mv, "cycleMs"), 100));
      m.timeoutMs = std::max(0.0, num(field(mv, "timeoutMs"), 0));
      const Value* sigs = field(mv, "signals");
      for (uint32_t j = 0; sigs != nullptr && sigs->isList() && j < sigs->size(); j++) {
        const Value& sv = sigs->item(j);
        Signal s;
        s.name = stringField(sv, "name");
        s.start = static_cast<int>(num(field(sv, "start"), -1));
        s.length = static_cast<int>(num(field(sv, "length"), 0));
        s.big = stringField(sv, "byteOrder") == "big";
        s.isSigned = boolOf(field(sv, "signed"));
        const std::string vt = stringField(sv, "valueType");
        s.valueType = vt == "float32" ? 1 : vt == "float64" ? 2 : 0;
        s.factor = num(field(sv, "factor"), 1);
        if (s.factor == 0) s.factor = 1;
        s.offset = num(field(sv, "offset"), 0);
        const Value* min = field(sv, "min");
        s.hasMin = min != nullptr && min->isNumber();
        s.min = num(min, 0);
        s.multiplexer = boolOf(field(sv, "multiplexer"));
        const Value* mux = field(sv, "multiplexValue");
        s.multiplexed = mux != nullptr && mux->isNumber();
        s.multiplexValue = static_cast<int64_t>(num(mux, 0));
        const Value* values = field(sv, "values");
        for (uint32_t k = 0; values != nullptr && values->isObject() && k < values->size(); k++) {
          const ObjectEntry& e = values->entry(k);
          s.values.emplace_back(std::strtoll(utf8(e.key).c_str(), nullptr, 10), utf8(e.value));
        }
        uint64_t probe = 0;
        std::array<uint8_t, 64> zero{};
        const bool fits = (s.valueType != 1 || s.length == 32) &&
                          (s.valueType != 2 || s.length == 64) &&
                          canExtract(zero.data(), m.length, s.start, s.length, s.big, &probe);
        if (s.name.empty() || !fits) {
          warnings.push_back({"can.invalidSignal",
                              "CAN signal \"" + s.name + "\" of message " + m.name +
                                  " does not fit its frame; ignored",
                              "data." + source});
          continue;
        }
        if (s.multiplexer) m.multiplexer = static_cast<int>(m.signals.size());
        if (s.multiplexed &&
            std::find(m.multiplexValues.begin(), m.multiplexValues.end(), s.multiplexValue) ==
                m.multiplexValues.end()) {
          m.multiplexValues.push_back(s.multiplexValue);
        }
        m.signals.push_back(std::move(s));
      }
      std::sort(m.multiplexValues.begin(), m.multiplexValues.end());
      const uint64_t k = key(m.id, m.extended);
      if (byId_.count(k) > 0) {
        warnings.push_back({"can.duplicateId",
                            "CAN message \"" + m.name + "\" has the id of another message; ignored",
                            "data." + source});
        continue;
      }
      byName[m.name] = messages_.size();
      byId_[k] = messages_.size();
      messages_.push_back(std::move(m));
    }
    // Fields that read a signal of this document's catalog.
    const std::function<void(const Value&, const std::string&)> walk = [&](const Value& fields,
                                                                         const std::string& path) {
      for (uint32_t i = 0; fields.isObject() && i < fields.size(); i++) {
        const ObjectEntry& e = fields.entry(i);
        const std::string p = path + "." + utf8(e.key);
        const Value& f = e.value;
        const std::string kind = stringField(f, "kind");
        if (kind == "object") {
          const Value* sub = field(f, "fields");
          if (sub != nullptr) walk(*sub, p);
          continue;
        }
        const Value* link = field(f, "can");
        if (link == nullptr || !link->isObject()) continue;
        const std::string msg = stringField(*link, "message");
        const std::string sig = stringField(*link, "signal");
        const auto it = byName.find(msg);
        size_t si = 0;
        bool found = false;
        if (it != byName.end()) {
          const Message& m = messages_[it->second];
          for (; si < m.signals.size(); si++) {
            if (m.signals[si].name == sig) {
              found = true;
              break;
            }
          }
        }
        if (!found) {
          warnings.push_back(
              {"can.unknownSignal", p + " reads CAN signal " + msg + "." + sig + ", which is not in the catalog", p});
          continue;
        }
        Binding b;
        b.path = p;
        b.message = it->second;
        b.signal = si;
        const std::string type = stringField(f, "type");
        b.type = type == "integer" || type == "boolean" || type == "string" ? type : "number";
        byPath_[p] = bindings_.size();
        messages_[it->second].bound.push_back(bindings_.size());
        bindings_.push_back(std::move(b));
      }
    };
    const Value* fields = field(doc, "fields");
    if (fields != nullptr) walk(*fields, "data." + source);
  }
}

const CanBus::Message* CanBus::messageOf(const CanFrame& frame) const {
  const auto it = byId_.find(key(frame.id, frame.extended));
  return it == byId_.end() ? nullptr : &messages_[it->second];
}

std::string CanBus::sourceOf(const CanFrame& frame) const {
  const Message* m = messageOf(frame);
  return m == nullptr ? std::string() : m->source;
}

namespace {

/** The raw value of a signed signal: its bits as two's complement. */
int64_t signedRaw(uint64_t raw, int length) {
  const bool below = length < 64 && ((raw >> (length - 1)) & 1u);
  return static_cast<int64_t>(below ? raw | ~mask(length) : raw);
}

/** The physical value of a raw value. */
double physical(uint64_t raw, int length, bool isSigned, int valueType, double factor,
                double offset) {
  double v;
  if (valueType == 1) {
    const uint32_t bits = static_cast<uint32_t>(raw);
    float f;
    std::memcpy(&f, &bits, sizeof f);
    v = f;
  } else if (valueType == 2) {
    double d;
    std::memcpy(&d, &raw, sizeof d);
    v = d;
  } else if (isSigned) {
    v = static_cast<double>(signedRaw(raw, length));
  } else {
    v = static_cast<double>(raw);
  }
  return v * factor + offset;
}

}  // namespace

std::vector<CanValue> CanBus::decode(const CanFrame& frame, double t) {
  std::vector<CanValue> out;
  const Message* m = messageOf(frame);
  if (m == nullptr || m->bound.empty()) return out;
  bool hasMux = false;
  int64_t mux = 0;
  if (m->multiplexer >= 0) {
    const Signal& s = m->signals[static_cast<size_t>(m->multiplexer)];
    uint64_t raw = 0;
    if (canExtract(frame.data.data(), frame.length, s.start, s.length, s.big, &raw)) {
      hasMux = true;
      mux = static_cast<int64_t>(raw);
    }
  }
  for (const size_t bi : m->bound) {
    Binding& b = bindings_[bi];
    const Signal& s = m->signals[b.signal];
    if (s.multiplexed && (!hasMux || s.multiplexValue != mux)) continue;
    uint64_t raw = 0;
    if (!canExtract(frame.data.data(), frame.length, s.start, s.length, s.big, &raw)) continue;
    b.since = t;
    b.gone = false;
    const double phys = physical(raw, s.length, s.isSigned, s.valueType, s.factor, s.offset);
    Value v;
    if (!std::isfinite(phys)) {
      // "Not a number" in a float signal: the car has no value for it.
      v = Value::null();
    } else if (b.type == "boolean") {
      v = Value::boolean(raw != 0);
    } else if (b.type == "string") {
      // Some files list the bits of a negative value as they are (255 for -1 in 8 bits).
      const int64_t bits = static_cast<int64_t>(raw);
      const int64_t r = s.isSigned ? signedRaw(raw, s.length) : bits;
      std::string name;
      for (const auto& kv : s.values) {
        if (kv.first == r || (kv.first == bits && name.empty())) name = kv.second;
      }
      v = text(name.empty() ? numberText(phys) : name);
    } else if (b.type == "integer") {
      v = Value::number(roundHalfAway(phys));
    } else {
      v = Value::number(phys);
    }
    out.push_back({b.path, v});
  }
  return out;
}

void CanBus::heard(const CanFrame& frame) {
  const auto it = byId_.find(key(frame.id, frame.extended));
  if (it != byId_.end()) messages_[it->second].external = true;
}

std::vector<CanLoss> CanBus::lost(double t) {
  std::vector<CanLoss> out;
  for (Binding& b : bindings_) {
    const Message& m = messages_[b.message];
    if (b.gone || m.timeoutMs <= 0 || standsIn(m) || t - b.since < m.timeoutMs) continue;
    b.gone = true;
    out.push_back({b.path, m.source, m.name, m.timeoutMs, b.since != kNever});
  }
  return out;
}

bool CanBus::encode(const Message& m, const std::function<Value(const std::string&)>& valueOf,
                    bool hasMux, int64_t mux, CanFrame* out,
                    std::vector<DataWarning>& warnings) const {
  out->id = m.id;
  out->extended = m.extended;
  out->length = static_cast<uint8_t>(m.length);
  out->data.fill(0);
  for (size_t si = 0; si < m.signals.size(); si++) {
    const Signal& s = m.signals[si];
    if (s.multiplexed && (!hasMux || s.multiplexValue != mux)) continue;
    // The field that reads the signal, if any.
    const Binding* b = nullptr;
    for (const size_t bi : m.bound) {
      if (bindings_[bi].signal == si) b = &bindings_[bi];
    }
    uint64_t raw = 0;
    bool rawSet = false;
    double phys = s.hasMin ? s.min : 0;
    if (s.multiplexer && hasMux) {
      raw = static_cast<uint64_t>(mux) & mask(s.length);
      rawSet = true;
    } else if (b != nullptr) {
      const Value v = valueOf(b->path);
      if (v.isBoolean()) {
        phys = v.asBoolean() ? 1 : 0;
      } else if (v.isNumber() && std::isfinite(v.asNumber())) {
        phys = v.asNumber();
      } else if (v.isString()) {
        const std::string name = utf8(v);
        bool found = false;
        for (const auto& kv : s.values) {
          if (kv.second == name) {
            raw = static_cast<uint64_t>(kv.first) & mask(s.length);
            found = true;
          }
        }
        if (!found) {
          warnings.push_back({"can.unknownValue",
                              b->path + " is \"" + name + "\", which signal " + m.name + "." +
                                  s.name + " has no value for; sent as 0",
                              b->path});
        }
        rawSet = true;
      }
    }
    if (!rawSet) {
      if (s.valueType == 1) {
        const float f = static_cast<float>((phys - s.offset) / s.factor);
        uint32_t bits;
        std::memcpy(&bits, &f, sizeof bits);
        raw = bits;
      } else if (s.valueType == 2) {
        const double d = (phys - s.offset) / s.factor;
        std::memcpy(&raw, &d, sizeof raw);
      } else {
        double r = roundHalfAway((phys - s.offset) / s.factor);
        if (!std::isfinite(r)) r = 0;
        if (s.isSigned) {
          const double lo = s.length >= 64 ? -9.2233720368547758e18 : -std::ldexp(1.0, s.length - 1);
          const double hi = s.length >= 64 ? 9.2233720368547748e18 : std::ldexp(1.0, s.length - 1) - 1;
          r = std::min(hi, std::max(lo, r));
          raw = static_cast<uint64_t>(static_cast<int64_t>(r)) & mask(s.length);
        } else {
          const double hi = s.length >= 64 ? 1.8446744073709550e19 : std::ldexp(1.0, s.length) - 1;
          r = std::min(hi, std::max(0.0, r));
          raw = static_cast<uint64_t>(r) & mask(s.length);
        }
      }
    }
    canInsert(out->data.data(), m.length, s.start, s.length, s.big, raw);
  }
  return true;
}

std::vector<CanFrame> CanBus::due(double t, const std::function<Value(const std::string&)>& own,
                                  std::vector<DataWarning>& warnings) {
  std::vector<CanFrame> out;
  for (Message& m : messages_) {
    if (m.bound.empty() || !standsIn(m) || m.cycleMs <= 0 || m.next > t) continue;
    const bool hasMux = m.multiplexer >= 0 && !m.multiplexValues.empty();
    const int64_t mux = hasMux ? m.multiplexValues[m.turn % m.multiplexValues.size()] : 0;
    CanFrame f;
    encode(m, own, hasMux, mux, &f, warnings);
    out.push_back(f);
    m.turn++;
    m.next += m.cycleMs;
    // A late step sends once, not every missed cycle.
    if (m.next <= t) m.next = t + m.cycleMs;
  }
  return out;
}

bool CanBus::written(const std::string& path, double t,
                     const std::function<Value(const std::string&)>& value, CanFrame* out,
                     std::vector<DataWarning>& warnings) {
  const auto it = byPath_.find(path);
  if (it == byPath_.end()) return false;
  Binding& b = bindings_[it->second];
  b.since = t;
  b.gone = false;
  const Message& m = messages_[b.message];
  const Signal& s = m.signals[b.signal];
  const bool hasMux = m.multiplexer >= 0 && !m.multiplexValues.empty();
  const int64_t mux = s.multiplexed ? s.multiplexValue : hasMux ? m.multiplexValues[0] : 0;
  return encode(m, value, hasMux, mux, out, warnings);
}

void CanBus::forget(Message& m, std::vector<std::string>* own) {
  for (const size_t bi : m.bound) {
    Binding& b = bindings_[bi];
    b.since = kNever;
    b.gone = false;
    own->push_back(b.path);
  }
}

bool CanBus::simulate(const std::string& source, const std::string& message, bool on,
                      std::vector<std::string>* own) {
  for (Message& m : messages_) {
    if (m.source != source || m.name != message) continue;
    m.off = !on;
    if (on) {
      // Frames that still come from elsewhere end the simulation again.
      m.external = false;
      forget(m, own);
    }
    return true;
  }
  return false;
}

void CanBus::simulateAll(bool on, std::vector<std::string>* own) {
  if (simulated_ == on) return;
  simulated_ = on;
  for (Message& m : messages_) {
    if (m.external && !on) continue;
    m.external = false;
    forget(m, own);
  }
}

void CanBus::log(double t, char dir, const CanFrame& frame) {
  const auto it = byId_.find(key(frame.id, frame.extended));
  if (it != byId_.end()) messages_[it->second].seen++;
  log_.push_back({++seq_, {t, {dir, frame}}});
  while (log_.size() > kLogSize) log_.pop_front();
}

Value CanBus::state(double since) const {
  std::vector<Value> frames;
  for (const auto& e : log_) {
    if (static_cast<double>(e.first) <= since) continue;
    const CanFrame& f = e.second.second.second;
    const char dir = e.second.second.first;
    frames.push_back(ObjectMaker()
                         .set("seq", Value::number(static_cast<double>(e.first)))
                         .set("t", Value::number(e.second.first))
                         .set("dir", text(dir == 's' ? "sim" : dir == 'o' ? "out" : "in"))
                         .set("id", Value::number(f.id))
                         .set("extended", Value::boolean(f.extended))
                         .set("data", text(hex(f)))
                         .finish());
  }
  std::vector<Value> messages;
  for (const Message& m : messages_) {
    const bool silent = std::any_of(m.bound.begin(), m.bound.end(),
                                    [this](size_t bi) { return bindings_[bi].gone; });
    messages.push_back(ObjectMaker()
                           .set("source", text(m.source))
                           .set("name", text(m.name))
                           .set("id", Value::number(m.id))
                           .set("simulated", Value::boolean(!m.bound.empty() && standsIn(m) &&
                                                            m.cycleMs > 0))
                           .set("silent", Value::boolean(silent))
                           .set("frames", Value::number(static_cast<double>(m.seen)))
                           .finish());
  }
  return ObjectMaker()
      .set("seq", Value::number(static_cast<double>(seq_)))
      .set("frames", listOf(frames))
      .set("messages", listOf(messages))
      .finish();
}

void CanBus::replay(const Value& frames, double speed, bool loop, double now) {
  replay_.clear();
  replayAt_ = 0;
  if (!frames.isList()) return;
  for (uint32_t i = 0; i < frames.size(); i++) {
    Recorded r;
    if (!frameOf(frames.item(i), &r.frame)) continue;
    r.t = std::max(0.0, num(field(frames.item(i), "t"), 0));
    replay_.push_back(r);
  }
  std::stable_sort(replay_.begin(), replay_.end(),
                   [](const Recorded& a, const Recorded& b) { return a.t < b.t; });
  replayStart_ = now;
  replaySpeed_ = speed > 0 && std::isfinite(speed) ? speed : 1;
  replayLoop_ = loop;
}

std::vector<CanFrame> CanBus::replayDue(double t) {
  std::vector<CanFrame> out;
  if (replay_.empty()) return out;
  for (int guard = 0; guard < 2; guard++) {
    const double elapsed = (t - replayStart_) * replaySpeed_;
    while (replayAt_ < replay_.size() && replay_[replayAt_].t <= elapsed) {
      out.push_back(replay_[replayAt_].frame);
      replayAt_++;
    }
    if (replayAt_ < replay_.size()) break;
    const double length = replay_.back().t;
    if (!replayLoop_ || length <= 0) {
      replay_.clear();
      break;
    }
    // Loop: the recording starts again where its time ran out.
    replayStart_ += length / replaySpeed_;
    replayAt_ = 0;
  }
  return out;
}

bool CanBus::parseHex(const std::string& hexText, CanFrame* frame) {
  std::string h;
  for (const char c : hexText) {
    if (c != ' ' && c != ':' && c != '-') h.push_back(c);
  }
  if (h.size() % 2 != 0 || h.size() > 128) return false;
  const auto digit = [](char c) -> int {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
  };
  frame->data.fill(0);
  for (size_t i = 0; i < h.size(); i += 2) {
    const int a = digit(h[i]);
    const int b = digit(h[i + 1]);
    if (a < 0 || b < 0) return false;
    frame->data[i / 2] = static_cast<uint8_t>(a * 16 + b);
  }
  frame->length = static_cast<uint8_t>(h.size() / 2);
  return true;
}

std::string CanBus::hex(const CanFrame& frame) {
  static const char kDigits[] = "0123456789abcdef";
  std::string out;
  for (int i = 0; i < frame.length; i++) {
    out.push_back(kDigits[frame.data[static_cast<size_t>(i)] >> 4]);
    out.push_back(kDigits[frame.data[static_cast<size_t>(i)] & 15]);
  }
  return out;
}

bool CanBus::frameOf(const Value& v, CanFrame* frame) {
  if (!v.isObject()) return false;
  const double id = num(field(v, "id"), -1);
  frame->extended = boolOf(field(v, "extended"));
  if (id < 0 || id > (frame->extended ? 0x1FFFFFFF : 0x7FF) || std::floor(id) != id) return false;
  frame->id = static_cast<uint32_t>(id);
  const Value* data = field(v, "data");
  return data != nullptr && data->isString() && parseHex(utf8(*data), frame);
}

Value CanBus::frameValue(const CanFrame& frame) {
  return ObjectMaker()
      .set("id", Value::number(frame.id))
      .set("data", text(hex(frame)))
      .set("extended", Value::boolean(frame.extended))
      .finish();
}

}  // namespace artz::logic
