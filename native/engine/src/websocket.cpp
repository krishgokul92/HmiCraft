// The WebSocket protocol for the engine's own feed client (websocket.h).
#include "websocket.h"

#include <array>
#include <cctype>
#include <cstring>

namespace artz::engine::ws {

namespace {

uint32_t rotl(uint32_t x, int n) { return (x << n) | (x >> (32 - n)); }

std::string lower(std::string s) {
  for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return s;
}

std::string trim(const std::string& s) {
  size_t a = 0;
  size_t b = s.size();
  while (a < b && (s[a] == ' ' || s[a] == '\t')) a++;
  while (b > a && (s[b - 1] == ' ' || s[b - 1] == '\t' || s[b - 1] == '\r')) b--;
  return s.substr(a, b - a);
}

constexpr const char* kGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

}  // namespace

std::string sha1(const std::string& data) {
  uint32_t h[5] = {0x67452301u, 0xEFCDAB89u, 0x98BADCFEu, 0x10325476u, 0xC3D2E1F0u};
  std::string msg = data;
  const uint64_t bits = static_cast<uint64_t>(data.size()) * 8;
  msg.push_back(static_cast<char>(0x80));
  while (msg.size() % 64 != 56) msg.push_back('\0');
  for (int i = 7; i >= 0; i--) msg.push_back(static_cast<char>((bits >> (i * 8)) & 0xff));
  for (size_t at = 0; at < msg.size(); at += 64) {
    uint32_t w[80];
    for (int i = 0; i < 16; i++) {
      const auto* p = reinterpret_cast<const unsigned char*>(msg.data() + at + i * 4);
      w[i] = (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) | (uint32_t(p[2]) << 8) | p[3];
    }
    for (int i = 16; i < 80; i++) w[i] = rotl(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4];
    for (int i = 0; i < 80; i++) {
      uint32_t f, k;
      if (i < 20) {
        f = (b & c) | (~b & d);
        k = 0x5A827999u;
      } else if (i < 40) {
        f = b ^ c ^ d;
        k = 0x6ED9EBA1u;
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d);
        k = 0x8F1BBCDCu;
      } else {
        f = b ^ c ^ d;
        k = 0xCA62C1D6u;
      }
      const uint32_t t = rotl(a, 5) + f + e + k + w[i];
      e = d;
      d = c;
      c = rotl(b, 30);
      b = a;
      a = t;
    }
    h[0] += a;
    h[1] += b;
    h[2] += c;
    h[3] += d;
    h[4] += e;
  }
  std::string out;
  for (const uint32_t v : h) {
    for (int i = 3; i >= 0; i--) out.push_back(static_cast<char>((v >> (i * 8)) & 0xff));
  }
  return out;
}

std::string base64(const std::string& bytes) {
  static const char* kChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string out;
  size_t i = 0;
  for (; i + 2 < bytes.size(); i += 3) {
    const uint32_t n = (uint32_t(uint8_t(bytes[i])) << 16) | (uint32_t(uint8_t(bytes[i + 1])) << 8) |
                       uint8_t(bytes[i + 2]);
    out += kChars[(n >> 18) & 63];
    out += kChars[(n >> 12) & 63];
    out += kChars[(n >> 6) & 63];
    out += kChars[n & 63];
  }
  if (i + 1 == bytes.size()) {
    const uint32_t n = uint32_t(uint8_t(bytes[i])) << 16;
    out += kChars[(n >> 18) & 63];
    out += kChars[(n >> 12) & 63];
    out += "==";
  } else if (i + 2 == bytes.size()) {
    const uint32_t n = (uint32_t(uint8_t(bytes[i])) << 16) | (uint32_t(uint8_t(bytes[i + 1])) << 8);
    out += kChars[(n >> 18) & 63];
    out += kChars[(n >> 12) & 63];
    out += kChars[(n >> 6) & 63];
    out += '=';
  }
  return out;
}

bool parseAddress(const std::string& url, Address* out, std::string* why) {
  std::string rest;
  if (url.rfind("ws://", 0) == 0) {
    rest = url.substr(5);
    out->secure = false;
    out->port = 80;
  } else if (url.rfind("wss://", 0) == 0) {
    rest = url.substr(6);
    out->secure = true;
    out->port = 443;
  } else {
    *why = "not a WebSocket address";
    return false;
  }
  const size_t slash = rest.find_first_of("/?#");
  std::string authority = rest.substr(0, slash);
  std::string path = slash == std::string::npos ? "/" : rest.substr(slash);
  if (const size_t hash = path.find('#'); hash != std::string::npos) path.resize(hash);
  if (path.empty() || path[0] == '?') path = "/" + path;
  if (const size_t at = authority.rfind('@'); at != std::string::npos) authority.erase(0, at + 1);
  std::string host = authority;
  if (!authority.empty() && authority[0] == '[') {
    // [IPv6]:port
    const size_t close = authority.find(']');
    if (close == std::string::npos) {
      *why = "not a WebSocket address";
      return false;
    }
    host = authority.substr(1, close - 1);
    if (close + 1 < authority.size()) {
      if (authority[close + 1] != ':') {
        *why = "not a WebSocket address";
        return false;
      }
      authority = authority.substr(close + 2);
    } else {
      authority.clear();
    }
    if (!authority.empty()) {
      if (authority.size() > 5) {
        *why = "not a WebSocket address";
        return false;
      }
      for (const char c : authority) {
        if (!std::isdigit(static_cast<unsigned char>(c))) {
          *why = "not a WebSocket address";
          return false;
        }
      }
      out->port = std::stoi(authority);
    }
  } else if (const size_t colon = authority.rfind(':'); colon != std::string::npos) {
    host = authority.substr(0, colon);
    const std::string port = authority.substr(colon + 1);
    if (port.empty() || port.size() > 5) {
      *why = "not a WebSocket address";
      return false;
    }
    for (const char c : port) {
      if (!std::isdigit(static_cast<unsigned char>(c))) {
        *why = "not a WebSocket address";
        return false;
      }
    }
    out->port = std::stoi(port);
  }
  if (host.empty() || out->port < 1 || out->port > 65535) {
    *why = "not a WebSocket address";
    return false;
  }
  out->host = host;
  out->path = path;
  return true;
}

std::string acceptKey(const std::string& key) { return base64(sha1(key + kGuid)); }

std::string request(const Address& address, const std::string& key) {
  const bool ipv6 = address.host.find(':') != std::string::npos;
  std::string host = ipv6 ? "[" + address.host + "]" : address.host;
  if (address.port != (address.secure ? 443 : 80)) host += ":" + std::to_string(address.port);
  return "GET " + address.path +
         " HTTP/1.1\r\n"
         "Host: " +
         host +
         "\r\n"
         "Upgrade: websocket\r\n"
         "Connection: Upgrade\r\n"
         "Sec-WebSocket-Key: " +
         key +
         "\r\n"
         "Sec-WebSocket-Version: 13\r\n"
         "User-Agent: HmiCraft Player\r\n"
         "\r\n";
}

bool checkResponse(const std::string& head, const std::string& key, std::string* why) {
  size_t end = head.find("\r\n");
  const std::string status = head.substr(0, end);
  // "HTTP/1.1 101 Switching Protocols"
  const size_t space = status.find(' ');
  if (status.rfind("HTTP/", 0) != 0 || space == std::string::npos ||
      status.compare(space + 1, 3, "101") != 0) {
    *why = "connection failed";
    return false;
  }
  bool upgrade = false;
  bool accepted = false;
  size_t at = end == std::string::npos ? head.size() : end + 2;
  while (at < head.size()) {
    end = head.find("\r\n", at);
    const std::string line = head.substr(at, end == std::string::npos ? std::string::npos : end - at);
    at = end == std::string::npos ? head.size() : end + 2;
    const size_t colon = line.find(':');
    if (colon == std::string::npos) continue;
    const std::string name = lower(trim(line.substr(0, colon)));
    const std::string value = trim(line.substr(colon + 1));
    if (name == "upgrade" && lower(value) == "websocket") upgrade = true;
    if (name == "sec-websocket-accept" && value == acceptKey(key)) accepted = true;
  }
  if (!upgrade || !accepted) {
    *why = "connection failed";
    return false;
  }
  return true;
}

std::string frame(Opcode opcode, const std::string& payload, uint32_t mask) {
  std::string out;
  out.push_back(static_cast<char>(0x80 | opcode));
  const uint64_t n = payload.size();
  if (n < 126) {
    out.push_back(static_cast<char>(0x80 | n));
  } else if (n <= 0xffff) {
    out.push_back(static_cast<char>(0x80 | 126));
    out.push_back(static_cast<char>((n >> 8) & 0xff));
    out.push_back(static_cast<char>(n & 0xff));
  } else {
    out.push_back(static_cast<char>(0x80 | 127));
    for (int i = 7; i >= 0; i--) out.push_back(static_cast<char>((n >> (i * 8)) & 0xff));
  }
  const std::array<uint8_t, 4> m = {uint8_t(mask >> 24), uint8_t(mask >> 16), uint8_t(mask >> 8),
                                    uint8_t(mask)};
  for (const uint8_t b : m) out.push_back(static_cast<char>(b));
  for (size_t i = 0; i < payload.size(); i++) {
    out.push_back(static_cast<char>(static_cast<uint8_t>(payload[i]) ^ m[i % 4]));
  }
  return out;
}

bool Reader::add(const char* data, size_t size, std::vector<Frame>* out) {
  pending_.append(data, size);
  for (;;) {
    const auto* p = reinterpret_cast<const uint8_t*>(pending_.data());
    const size_t have = pending_.size();
    if (have < 2) return true;
    const bool fin = (p[0] & 0x80) != 0;
    if ((p[0] & 0x70) != 0) return false;  // no extensions were asked for
    const uint8_t opcode = p[0] & 0x0f;
    const bool masked = (p[1] & 0x80) != 0;
    uint64_t n = p[1] & 0x7f;
    size_t at = 2;
    if (n == 126) {
      if (have < 4) return true;
      n = (uint64_t(p[2]) << 8) | p[3];
      at = 4;
    } else if (n == 127) {
      if (have < 10) return true;
      n = 0;
      for (int i = 0; i < 8; i++) n = (n << 8) | p[2 + i];
      at = 10;
      if (n > (uint64_t(1) << 31)) return false;  // more than a feed ever sends
    }
    if (opcode >= kClose && (n > 125 || !fin)) return false;
    uint8_t m[4] = {0, 0, 0, 0};
    if (masked) {
      if (have < at + 4) return true;
      std::memcpy(m, p + at, 4);
      at += 4;
    }
    if (have < at + n) return true;
    Frame f;
    f.fin = fin;
    f.opcode = static_cast<Opcode>(opcode);
    f.payload.assign(pending_, at, static_cast<size_t>(n));
    if (masked) {
      for (size_t i = 0; i < f.payload.size(); i++) f.payload[i] = static_cast<char>(f.payload[i] ^ m[i % 4]);
    }
    if (opcode != kContinuation && opcode != kText && opcode != kBinary && opcode != kClose &&
        opcode != kPing && opcode != kPong) {
      return false;
    }
    out->push_back(std::move(f));
    pending_.erase(0, at + static_cast<size_t>(n));
  }
}

bool Messages::add(Frame frame, std::vector<Message>* out) {
  if (frame.opcode >= kClose) {
    out->push_back({frame.opcode, std::move(frame.payload)});
    return true;
  }
  if (frame.opcode == kContinuation) {
    if (!open_) return false;
    payload_ += frame.payload;
  } else {
    if (open_) return false;
    open_ = true;
    opcode_ = frame.opcode;
    payload_ = std::move(frame.payload);
  }
  if (frame.fin) {
    open_ = false;
    out->push_back({opcode_, std::move(payload_)});
    payload_.clear();
  }
  return true;
}

void closeReason(const std::string& payload, int* code, std::string* reason) {
  *code = 0;
  reason->clear();
  if (payload.size() >= 2) {
    *code = (uint8_t(payload[0]) << 8) | uint8_t(payload[1]);
    reason->assign(payload, 2, std::string::npos);
  }
}

}  // namespace artz::engine::ws
