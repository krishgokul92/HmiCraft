/**
 * The WebSocket protocol (RFC 6455) for the engine's own feed client (feeds_sockets.cpp), apart
 * from any socket so that it can be tested alone: `ws://` addresses, the opening handshake, and
 * frames. A client masks what it sends; the server's frames come unmasked.
 */
#pragma once
#include <cstdint>
#include <string>
#include <vector>

namespace artz::engine::ws {

/** SHA-1 of `data` (20 bytes): only for the handshake's accept key. */
std::string sha1(const std::string& data);
std::string base64(const std::string& bytes);

struct Address {
  std::string host;
  int port = 80;
  /** Path and query, `/` at least. */
  std::string path = "/";
  bool secure = false;
};

/** Reads `ws://host[:port][/path]` (and `wss://`); false with the reason in `why`. */
bool parseAddress(const std::string& url, Address* out, std::string* why);

/** What the server must answer for `key` (Sec-WebSocket-Accept). */
std::string acceptKey(const std::string& key);

/** The opening request for `key` (16 random bytes in base64). */
std::string request(const Address& address, const std::string& key);

/**
 * Checks the server's answer, its head up to the empty line: status 101, the upgrade, and the
 * accept key. False with the reason in `why`.
 */
bool checkResponse(const std::string& head, const std::string& key, std::string* why);

enum Opcode : uint8_t {
  kContinuation = 0,
  kText = 1,
  kBinary = 2,
  kClose = 8,
  kPing = 9,
  kPong = 10,
};

/** A frame as a client sends it: final, masked with `mask`. */
std::string frame(Opcode opcode, const std::string& payload, uint32_t mask);

/** A whole frame read from the server. */
struct Frame {
  bool fin = true;
  Opcode opcode = kText;
  std::string payload;
};

/** Cuts the bytes the server sends into frames, however they arrive. */
class Reader {
 public:
  /** Adds bytes; the frames now whole are appended to `out`. False for a broken stream. */
  bool add(const char* data, size_t size, std::vector<Frame>* out);

 private:
  std::string pending_;
};

/** Puts fragments back together: the whole messages, and control frames as they come. */
class Messages {
 public:
  struct Message {
    Opcode opcode = kText;
    std::string payload;
  };
  /** False for a fragment without a start, or a new message inside one. */
  bool add(Frame frame, std::vector<Message>* out);

 private:
  bool open_ = false;
  Opcode opcode_ = kText;
  std::string payload_;
};

/** A close frame's payload: the code (or 0) and the reason. */
void closeReason(const std::string& payload, int* code, std::string* reason);

}  // namespace artz::engine::ws
