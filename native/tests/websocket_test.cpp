// The WebSocket protocol of the engine's own feed client (engine/src/websocket.h), against the
// examples of RFC 6455 and FIPS 180 (SHA-1).
#include "websocket.h"

#include <doctest.h>

#include <string>
#include <vector>

using namespace artz::engine;

namespace {

std::string hex(const std::string& bytes) {
  static const char* d = "0123456789abcdef";
  std::string out;
  for (const char c : bytes) {
    out += d[(static_cast<unsigned char>(c) >> 4) & 15];
    out += d[static_cast<unsigned char>(c) & 15];
  }
  return out;
}

std::string bytes(std::initializer_list<int> list) {
  std::string out;
  for (const int b : list) out.push_back(static_cast<char>(b));
  return out;
}

}  // namespace

TEST_CASE("SHA-1 and base64 give the known values") {
  CHECK(hex(ws::sha1("abc")) == "a9993e364706816aba3e25717850c26c9cd0d89d");
  CHECK(hex(ws::sha1("")) == "da39a3ee5e6b4b0d3255bfef95601890afd80709");
  CHECK(hex(ws::sha1(std::string(1000, 'a'))) == "291e9a6c66994949b57ba5e650361e98fc36b1ba");
  CHECK(ws::base64("") == "");
  CHECK(ws::base64("f") == "Zg==");
  CHECK(ws::base64("fo") == "Zm8=");
  CHECK(ws::base64("foo") == "Zm9v");
  CHECK(ws::base64("foobar") == "Zm9vYmFy");
}

TEST_CASE("the handshake's accept key is RFC 6455's example") {
  CHECK(ws::acceptKey("dGhlIHNhbXBsZSBub25jZQ==") == "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
  std::string why;
  const std::string ok =
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
      "Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n";
  CHECK(ws::checkResponse(ok, "dGhlIHNhbXBsZSBub25jZQ==", &why));
  // Header names in any case.
  CHECK(ws::checkResponse(
      "HTTP/1.1 101 OK\r\nupgrade: WebSocket\r\nsec-websocket-accept:s3pPLMBiTxaQ9kYGzzhZRbK+xOo=\r\n\r\n",
      "dGhlIHNhbXBsZSBub25jZQ==", &why));
  CHECK_FALSE(ws::checkResponse("HTTP/1.1 404 Not Found\r\n\r\n", "dGhlIHNhbXBsZSBub25jZQ==", &why));
  CHECK_FALSE(ws::checkResponse(ok, "another key", &why));
  CHECK(why == "connection failed");
}

TEST_CASE("addresses: host, port, path; wss is recognized") {
  ws::Address a;
  std::string why;
  REQUIRE(ws::parseAddress("ws://127.0.0.1:9100", &a, &why));
  CHECK(a.host == "127.0.0.1");
  CHECK(a.port == 9100);
  CHECK(a.path == "/");
  CHECK_FALSE(a.secure);
  REQUIRE(ws::parseAddress("ws://car.local/feed?x=1#top", &a, &why));
  CHECK(a.host == "car.local");
  CHECK(a.port == 80);
  CHECK(a.path == "/feed?x=1");
  REQUIRE(ws::parseAddress("ws://host?x=1", &a, &why));
  CHECK(a.path == "/?x=1");
  REQUIRE(ws::parseAddress("ws://[::1]:8080/p", &a, &why));
  CHECK(a.host == "::1");
  CHECK(a.port == 8080);
  REQUIRE(ws::parseAddress("wss://example.com/s", &a, &why));
  CHECK(a.secure);
  CHECK(a.port == 443);
  CHECK_FALSE(ws::parseAddress("http://x", &a, &why));
  CHECK_FALSE(ws::parseAddress("ws://:80", &a, &why));
  CHECK_FALSE(ws::parseAddress("ws://x:99999", &a, &why));
  CHECK_FALSE(ws::parseAddress("ws://x:8a", &a, &why));
  CHECK(why == "not a WebSocket address");
  CHECK(ws::request(*(&a), "k").find("Host: example.com\r\n") != std::string::npos);
}

TEST_CASE("frames: RFC 6455's masked Hello, and long lengths") {
  CHECK(hex(ws::frame(ws::kText, "Hello", 0x37fa213d)) == "818537fa213d7f9f4d5158");
  const std::string mid = ws::frame(ws::kBinary, std::string(256, 'x'), 0);
  CHECK(hex(mid.substr(0, 4)) == "82fe0100");
  const std::string big = ws::frame(ws::kText, std::string(65536, 'x'), 0);
  CHECK(hex(big.substr(0, 10)) == "81ff0000000000010000");
}

TEST_CASE("the reader cuts frames however the bytes arrive") {
  // RFC 6455: an unmasked "Hello", then the same in two fragments, then a ping.
  const std::string stream = bytes({0x81, 0x05, 'H', 'e', 'l', 'l', 'o', 0x01, 0x03, 'H', 'e', 'l',
                                    0x89, 0x00, 0x80, 0x02, 'l', 'o'});
  for (size_t step : {size_t(1), size_t(3), stream.size()}) {
    ws::Reader reader;
    ws::Messages messages;
    std::vector<ws::Frame> frames;
    for (size_t at = 0; at < stream.size(); at += step) {
      REQUIRE(reader.add(stream.data() + at, std::min(step, stream.size() - at), &frames));
    }
    std::vector<ws::Messages::Message> out;
    for (ws::Frame& f : frames) REQUIRE(messages.add(std::move(f), &out));
    REQUIRE(out.size() == 3);
    CHECK(out[0].opcode == ws::kText);
    CHECK(out[0].payload == "Hello");
    // The ping comes between the fragments, and before the message they make.
    CHECK(out[1].opcode == ws::kPing);
    CHECK(out[2].payload == "Hello");
  }
}

TEST_CASE("long frames from the server, close reasons, and broken streams") {
  ws::Reader reader;
  std::vector<ws::Frame> frames;
  std::string long126 = bytes({0x81, 126, 0x01, 0x00}) + std::string(256, 'a');
  REQUIRE(reader.add(long126.data(), long126.size(), &frames));
  REQUIRE(frames.size() == 1);
  CHECK(frames[0].payload.size() == 256);
  int code = 0;
  std::string reason;
  ws::closeReason(bytes({0x03, 0xe8}) + "bye", &code, &reason);
  CHECK(code == 1000);
  CHECK(reason == "bye");
  ws::closeReason("", &code, &reason);
  CHECK(code == 0);
  // Reserved bits, an unknown opcode, a long control frame.
  ws::Reader bad;
  CHECK_FALSE(bad.add(bytes({0xc1, 0x00}).data(), 2, &frames));
  ws::Reader bad2;
  CHECK_FALSE(bad2.add(bytes({0x83, 0x00}).data(), 2, &frames));
  ws::Reader bad3;
  const std::string ping = bytes({0x89, 126, 0x00, 0x80}) + std::string(128, 'p');
  CHECK_FALSE(bad3.add(ping.data(), ping.size(), &frames));
  // A continuation without a start.
  ws::Messages messages;
  std::vector<ws::Messages::Message> out;
  ws::Frame cont;
  cont.opcode = ws::kContinuation;
  CHECK_FALSE(messages.add(cont, &out));
}
