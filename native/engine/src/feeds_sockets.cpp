// Data feeds on plain sockets (feeds.h): the engine's own WebSocket client (websocket.h), for
// every system but Windows (a kit's QNX, Android or other build); on Windows it is chosen with
// ARTZ_FEEDS=sockets, for tests. Plain `ws://`
// only: `wss://` needs a TLS library, which the engine does not have yet.
#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <random>
#include <string>
#include <thread>
#include <vector>

#include "feeds.h"
#include "websocket.h"

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <fcntl.h>
#include <netdb.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#include <cerrno>
#ifndef MSG_NOSIGNAL
// Systems without it (macOS) use SO_NOSIGPIPE on the socket instead (setSendTimeout).
#define MSG_NOSIGNAL 0
#endif
#endif

namespace artz::engine {

namespace {

constexpr int kFirstDelayMs = 500;
constexpr int kLongestDelayMs = 5000;
/** How long a connection and its handshake may take. */
constexpr int kOpenMs = 5000;
/** How often a waiting thread looks whether its link was closed. */
constexpr int kSliceMs = 100;
/**
 * How long a send may wait for a server that stops reading; then the connection counts as broken
 * and is made again, so the frame loop never waits longer than this.
 */
constexpr int kSendMs = 2000;

// ---------------------------------------------------------------- sockets of the system

#ifdef _WIN32
using Socket = SOCKET;
const Socket kNoSocket = INVALID_SOCKET;
void closeSocket(Socket s) { closesocket(s); }
bool inProgress() {
  const int e = WSAGetLastError();
  return e == WSAEWOULDBLOCK || e == WSAEINPROGRESS;
}
void setBlocking(Socket s, bool on) {
  u_long nonBlocking = on ? 0 : 1;
  ioctlsocket(s, FIONBIO, &nonBlocking);
}
int sendSome(Socket s, const char* data, size_t size) {
  return ::send(s, data, static_cast<int>(std::min<size_t>(size, 1 << 20)), 0);
}
void setSendTimeout(Socket s, int ms) {
  const DWORD limit = static_cast<DWORD>(ms);
  setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, reinterpret_cast<const char*>(&limit), sizeof limit);
}
/** 1 ready, 0 not yet, -1 failed. */
int waitFor(Socket s, bool write, int ms) {
  fd_set set;
  FD_ZERO(&set);
  FD_SET(s, &set);
  fd_set failed;
  FD_ZERO(&failed);
  FD_SET(s, &failed);
  timeval tv{ms / 1000, (ms % 1000) * 1000};
  const int r = select(0, write ? nullptr : &set, write ? &set : nullptr, &failed, &tv);
  if (r < 0 || FD_ISSET(s, &failed)) return -1;
  return r > 0 ? 1 : 0;
}
void startSockets() {
  static const bool started = [] {
    WSADATA data;
    return WSAStartup(MAKEWORD(2, 2), &data) == 0;
  }();
  (void)started;
}
#else
using Socket = int;
const Socket kNoSocket = -1;
void closeSocket(Socket s) { ::close(s); }
bool inProgress() { return errno == EINPROGRESS || errno == EWOULDBLOCK; }
void setBlocking(Socket s, bool on) {
  const int flags = fcntl(s, F_GETFL, 0);
  fcntl(s, F_SETFL, on ? (flags & ~O_NONBLOCK) : (flags | O_NONBLOCK));
}
int sendSome(Socket s, const char* data, size_t size) {
  // No SIGPIPE for a peer that went away: the send fails instead.
  return static_cast<int>(::send(s, data, size, MSG_NOSIGNAL));
}
void setSendTimeout(Socket s, int ms) {
  timeval limit{ms / 1000, (ms % 1000) * 1000};
  setsockopt(s, SOL_SOCKET, SO_SNDTIMEO, &limit, sizeof limit);
#ifdef SO_NOSIGPIPE
  int one = 1;
  setsockopt(s, SOL_SOCKET, SO_NOSIGPIPE, &one, sizeof one);
#endif
}
int waitFor(Socket s, bool write, int ms) {
  pollfd p{s, static_cast<short>(write ? POLLOUT : POLLIN), 0};
  const int r = poll(&p, 1, ms);
  if (r < 0) return errno == EINTR ? 0 : -1;
  if (r == 0) return 0;
  // A closed or broken connection still has its last bytes to read.
  if (!write && (p.revents & (POLLIN | POLLHUP))) return 1;
  if (p.revents & (POLLERR | POLLNVAL | POLLHUP)) return -1;
  return 1;
}
void startSockets() {}
#endif

/** What a connection heard, for `pump`. */
struct News {
  enum Kind { kState, kMessage } kind = kState;
  std::string text;
  bool hasError = false;
  std::string error;
};

class Transport;

/** One feed's connection: a thread that connects, listens and connects again. */
class Link : public std::enable_shared_from_this<Link> {
 public:
  Link(Transport& transport, std::string url, logic::FeedEvents& events)
      : transport_(transport), url_(std::move(url)), events_(events), random_(std::random_device{}()) {}
  ~Link() { close(); }

  void start() { thread_ = std::thread([this] { run(); }); }

  void send(const std::string& text) {
    std::lock_guard<std::mutex> lock(mutex_);
    // Dropped while not open, like the other transports.
    if (closing_ || socket_ == kNoSocket || !open_) return;
    sendFrame(ws::kText, text);
  }

  void close() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      closing_ = true;
    }
    wake_.notify_all();
    if (thread_.joinable() && thread_.get_id() != std::this_thread::get_id()) thread_.join();
  }

  /** Called by `pump` with what the thread posted, while the link is still wanted. */
  void deliver(const News& news) {
    if (closed()) return;
    if (news.kind == News::kMessage) {
      events_.message(news.text);
    } else {
      events_.state(news.text, news.hasError ? &news.error : nullptr);
    }
  }

  bool closed() {
    std::lock_guard<std::mutex> lock(mutex_);
    return closing_;
  }

 private:
  void post(News news);
  void state(const std::string& s, const std::string* error = nullptr) {
    News n;
    n.text = s;
    if (error != nullptr) {
      n.hasError = true;
      n.error = *error;
    }
    post(std::move(n));
  }

  /** Waits `ms`, or less when the link closes. False when it closed. */
  bool wait(int ms) {
    std::unique_lock<std::mutex> lock(mutex_);
    wake_.wait_for(lock, std::chrono::milliseconds(ms), [this] { return closing_; });
    return !closing_;
  }

  /** Sends a whole frame; the caller holds `mutex_`. */
  bool sendFrame(ws::Opcode opcode, const std::string& payload) {
    const std::string bytes = ws::frame(opcode, payload, static_cast<uint32_t>(random_()));
    size_t at = 0;
    while (at < bytes.size()) {
      const int n = sendSome(socket_, bytes.data() + at, bytes.size() - at);
      if (n <= 0) return false;
      at += static_cast<size_t>(n);
    }
    return true;
  }

  /** Closes the socket of one attempt; only this thread does. */
  void drop() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (socket_ != kNoSocket) closeSocket(socket_);
    socket_ = kNoSocket;
    open_ = false;
  }

  /**
   * Connects to one of the host's addresses within `kOpenMs`. Looking up a host name cannot be
   * cut short: with a name the system cannot resolve, closing the link (the app's end, a new
   * package) waits until the system gives up. The desk mode should use IP addresses.
   */
  bool connectTo(const ws::Address& address, std::string* why) {
    addrinfo hints{};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    addrinfo* found = nullptr;
    if (getaddrinfo(address.host.c_str(), std::to_string(address.port).c_str(), &hints, &found) !=
            0 ||
        found == nullptr) {
      *why = "connection failed";
      return false;
    }
    bool ok = false;
    for (addrinfo* a = found; a != nullptr && !ok && !closed(); a = a->ai_next) {
      const Socket s = ::socket(a->ai_family, a->ai_socktype, a->ai_protocol);
      if (s == kNoSocket) continue;
      setBlocking(s, false);
      bool connected = ::connect(s, a->ai_addr, static_cast<int>(a->ai_addrlen)) == 0;
      if (!connected && inProgress()) {
        for (int waited = 0; waited < kOpenMs && !closed(); waited += kSliceMs) {
          const int r = waitFor(s, true, kSliceMs);
          if (r == 0) continue;
          int error = 0;
          socklen_t size = sizeof error;
          getsockopt(s, SOL_SOCKET, SO_ERROR, reinterpret_cast<char*>(&error), &size);
          connected = r > 0 && error == 0;
          break;
        }
      }
      if (!connected) {
        closeSocket(s);
        continue;
      }
      setBlocking(s, true);
      setSendTimeout(s, kSendMs);
      int one = 1;
      setsockopt(s, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&one), sizeof one);
      std::lock_guard<std::mutex> lock(mutex_);
      if (closing_) {
        closeSocket(s);
        break;
      }
      socket_ = s;
      ok = true;
    }
    freeaddrinfo(found);
    if (!ok) *why = "connection failed";
    return ok;
  }

  /** Reads what is there, waiting up to `ms`: bytes, 0 for none yet, -1 when it ended. */
  int readSome(char* buffer, size_t size, int ms) {
    Socket s;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      s = socket_;
    }
    if (s == kNoSocket) return -1;
    const int ready = waitFor(s, false, ms);
    if (ready <= 0) return ready;
    const int n = static_cast<int>(::recv(s, buffer, static_cast<int>(size), 0));
    return n > 0 ? n : -1;
  }

  /** Opens the WebSocket; bytes after the server's answer stay in `rest`. */
  bool open(std::string* why, std::string* rest) {
    ws::Address address;
    if (!ws::parseAddress(url_, &address, why)) return false;
    if (address.secure) {
      *why = "wss:// is not supported by this player yet; use ws://";
      return false;
    }
    if (!connectTo(address, why)) return false;
    std::string key(16, '\0');
    for (char& c : key) c = static_cast<char>(random_() & 0xff);
    key = ws::base64(key);
    {
      std::lock_guard<std::mutex> lock(mutex_);
      const std::string req = ws::request(address, key);
      size_t at = 0;
      while (at < req.size()) {
        const int n = sendSome(socket_, req.data() + at, req.size() - at);
        if (n <= 0) {
          *why = "connection failed";
          return false;
        }
        at += static_cast<size_t>(n);
      }
    }
    std::string head;
    char buffer[4096];
    for (int waited = 0; head.find("\r\n\r\n") == std::string::npos; waited += kSliceMs) {
      if (closed()) return false;
      if (waited >= kOpenMs || head.size() > 16384) {
        *why = "connection failed";
        return false;
      }
      const int n = readSome(buffer, sizeof buffer, kSliceMs);
      if (n < 0) {
        *why = "connection failed";
        return false;
      }
      head.append(buffer, static_cast<size_t>(n));
    }
    const size_t end = head.find("\r\n\r\n") + 4;
    *rest = head.substr(end);
    head.resize(end);
    if (!ws::checkResponse(head, key, why)) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    open_ = true;
    return true;
  }

  /** Listens until the connection ends; the reason in `why`. */
  void listen(std::string rest, std::string* why) {
    ws::Reader reader;
    ws::Messages messages;
    std::vector<char> buffer(64 * 1024);
    std::vector<ws::Frame> frames;
    std::vector<ws::Messages::Message> whole;
    std::string bytes = std::move(rest);
    for (;;) {
      frames.clear();
      whole.clear();
      if (!bytes.empty() && !reader.add(bytes.data(), bytes.size(), &frames)) {
        *why = "connection failed";
        return;
      }
      bytes.clear();
      for (ws::Frame& f : frames) {
        if (!messages.add(std::move(f), &whole)) {
          *why = "connection failed";
          return;
        }
      }
      for (ws::Messages::Message& m : whole) {
        if (m.opcode == ws::kPing) {
          std::lock_guard<std::mutex> lock(mutex_);
          sendFrame(ws::kPong, m.payload);
        } else if (m.opcode == ws::kClose) {
          int code = 0;
          std::string reason;
          ws::closeReason(m.payload, &code, &reason);
          {
            std::lock_guard<std::mutex> lock(mutex_);
            sendFrame(ws::kClose, m.payload.substr(0, 2));
          }
          *why = !reason.empty() ? reason : "closed (code " + std::to_string(code) + ")";
          return;
        } else if (m.opcode == ws::kText || m.opcode == ws::kBinary) {
          News n;
          n.kind = News::kMessage;
          // A binary message reaches the logic as an empty one (it warns that it is not JSON).
          if (m.opcode == ws::kText) n.text = std::move(m.payload);
          post(std::move(n));
        }
      }
      for (;;) {
        if (closed()) {
          std::lock_guard<std::mutex> lock(mutex_);
          // 1001: going away.
          sendFrame(ws::kClose, std::string("\x03\xE9", 2));
          return;
        }
        const int n = readSome(buffer.data(), buffer.size(), kSliceMs);
        if (n < 0) {
          *why = "connection failed";
          return;
        }
        if (n > 0) {
          bytes.assign(buffer.data(), static_cast<size_t>(n));
          break;
        }
      }
    }
  }

  void run() {
    int delay = kFirstDelayMs;
    bool first = true;
    for (;;) {
      if (!first) state("connecting");
      first = false;
      std::string why;
      std::string rest;
      if (open(&why, &rest)) {
        if (closed()) {
          drop();
          break;
        }
        delay = kFirstDelayMs;
        state("open");
        listen(std::move(rest), &why);
      }
      drop();
      if (closed()) break;
      state("closed", &why);
      const int now = delay;
      delay = std::min(kLongestDelayMs, delay * 2);
      if (!wait(now)) break;
    }
  }

  Transport& transport_;
  const std::string url_;
  logic::FeedEvents& events_;
  std::thread thread_;
  std::mutex mutex_;
  std::condition_variable wake_;
  bool closing_ = false;
  bool open_ = false;
  Socket socket_ = kNoSocket;
  std::mt19937 random_;
};

/** What `FeedConnection` the logic holds: the link, closed when it is let go. */
class Connection : public logic::FeedConnection {
 public:
  explicit Connection(std::shared_ptr<Link> link) : link_(std::move(link)) {}
  ~Connection() override { link_->close(); }
  void send(const std::string& text) override { link_->send(text); }
  void close() override { link_->close(); }

 private:
  std::shared_ptr<Link> link_;
};

class Transport final : public Feeds {
 public:
  Transport() { startSockets(); }
  ~Transport() override {
    // The logic closed its connections before; what they posted goes.
    std::lock_guard<std::mutex> lock(mutex_);
    news_.clear();
  }

  std::unique_ptr<logic::FeedConnection> connect(const std::string& url,
                                                 logic::FeedEvents& events) override {
    auto link = std::make_shared<Link>(*this, url, events);
    events.state("connecting", nullptr);
    link->start();
    return std::make_unique<Connection>(link);
  }

  void pump() override {
    std::vector<std::pair<std::shared_ptr<Link>, News>> now;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      now.swap(news_);
    }
    for (auto& [link, news] : now) link->deliver(news);
  }

  void post(std::shared_ptr<Link> link, News news) {
    std::lock_guard<std::mutex> lock(mutex_);
    news_.emplace_back(std::move(link), std::move(news));
  }

 private:
  std::mutex mutex_;
  std::vector<std::pair<std::shared_ptr<Link>, News>> news_;
};

void Link::post(News news) {
  // The link lives while a connection holds it; the news keep it until `pump` has seen them.
  transport_.post(shared_from_this(), std::move(news));
}

}  // namespace

std::unique_ptr<Feeds> createSocketFeeds() { return std::make_unique<Transport>(); }

#ifndef _WIN32
std::unique_ptr<Feeds> Feeds::create() { return createSocketFeeds(); }
#endif

}  // namespace artz::engine
