// Data feeds on Windows (feeds.h): WebSockets of WinHTTP, which Windows has built in.
#include "feeds.h"

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <cstdlib>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

// Last: the Windows headers' macros must not reach the others.
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <winhttp.h>

namespace artz::engine {

namespace {

constexpr int kFirstDelayMs = 500;
constexpr int kLongestDelayMs = 5000;

std::wstring wide(const std::string& s) {
  if (s.empty()) return std::wstring();
  const int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
  std::wstring out(static_cast<size_t>(n), L'\0');
  MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), out.data(), n);
  return out;
}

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
      : transport_(transport), url_(std::move(url)), events_(events) {}
  ~Link() { close(); }

  void start() { thread_ = std::thread([this] { run(); }); }

  void send(const std::string& text) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (closing_ || socket_ == nullptr) return;
    // Dropped when it fails, like any send while not open.
    WinHttpWebSocketSend(socket_, WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                         const_cast<char*>(text.data()), static_cast<DWORD>(text.size()));
  }

  void close() {
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (closing_) {
        if (!thread_.joinable()) return;
      } else {
        closing_ = true;
        // Closing the handles ends what the thread waits for (a connection, a message).
        for (HINTERNET* h : {&socket_, &request_, &connection_, &session_}) {
          if (*h != nullptr) WinHttpCloseHandle(*h);
          *h = nullptr;
        }
      }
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

  /** Keeps a handle the thread made, unless the link closed meanwhile (then it is closed). */
  bool keep(HINTERNET made, HINTERNET* into) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (closing_) {
      if (made != nullptr) WinHttpCloseHandle(made);
      return false;
    }
    *into = made;
    return made != nullptr;
  }

  /** Closes the handles of one attempt (`close` may have done it already). */
  void drop() {
    std::lock_guard<std::mutex> lock(mutex_);
    for (HINTERNET* h : {&socket_, &request_, &connection_, &session_}) {
      if (*h != nullptr) WinHttpCloseHandle(*h);
      *h = nullptr;
    }
  }

  /** Opens the WebSocket; on failure the reason in `why`. */
  bool open(std::string* why) {
    // WinHTTP reads http(s) addresses: ws(s) is the same with another name.
    std::string url = url_;
    bool secure = false;
    if (url.rfind("ws://", 0) == 0) {
      url = "http://" + url.substr(5);
    } else if (url.rfind("wss://", 0) == 0) {
      url = "https://" + url.substr(6);
      secure = true;
    } else {
      *why = "not a WebSocket address";
      return false;
    }
    const std::wstring w = wide(url);
    URL_COMPONENTS parts{};
    parts.dwStructSize = sizeof parts;
    wchar_t host[256] = {};
    wchar_t path[2048] = {};
    parts.lpszHostName = host;
    parts.dwHostNameLength = static_cast<DWORD>(std::size(host));
    parts.lpszUrlPath = path;
    parts.dwUrlPathLength = static_cast<DWORD>(std::size(path));
    wchar_t extra[2048] = {};
    parts.lpszExtraInfo = extra;
    parts.dwExtraInfoLength = static_cast<DWORD>(std::size(extra));
    if (!WinHttpCrackUrl(w.c_str(), static_cast<DWORD>(w.size()), 0, &parts)) {
      *why = "not a WebSocket address";
      return false;
    }
    const std::wstring target = std::wstring(path) + extra;
    if (!keep(WinHttpOpen(L"HmiCraft Player", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
                          WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0),
              &session_)) {
      *why = "connection failed";
      return false;
    }
    WinHttpSetTimeouts(session_, 5000, 5000, 10000, 10000);
    if (!keep(WinHttpConnect(session_, host, parts.nPort, 0), &connection_)) {
      *why = "connection failed";
      return false;
    }
    if (!keep(WinHttpOpenRequest(connection_, L"GET", target.empty() ? L"/" : target.c_str(),
                                 nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES,
                                 secure ? WINHTTP_FLAG_SECURE : 0),
              &request_)) {
      *why = "connection failed";
      return false;
    }
    if (!WinHttpSetOption(request_, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, nullptr, 0) ||
        !WinHttpSendRequest(request_, WINHTTP_NO_ADDITIONAL_HEADERS, 0, nullptr, 0, 0, 0) ||
        !WinHttpReceiveResponse(request_, nullptr)) {
      *why = "connection failed";
      return false;
    }
    DWORD status = 0;
    DWORD size = sizeof status;
    WinHttpQueryHeaders(request_, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
                        WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX);
    if (status != 101) {
      *why = "connection failed";
      return false;
    }
    HINTERNET socket = WinHttpWebSocketCompleteUpgrade(request_, 0);
    if (!keep(socket, &socket_)) {
      *why = "connection failed";
      return false;
    }
    // Messages may be far apart: no time limit while it listens.
    DWORD forever = 0;
    WinHttpSetOption(socket_, WINHTTP_OPTION_RECEIVE_TIMEOUT, &forever, sizeof forever);
    return true;
  }

  /** Listens until the connection ends; the reason in `why`. */
  void listen(std::string* why) {
    std::vector<char> buffer(64 * 1024);
    std::string message;
    bool binary = false;
    for (;;) {
      HINTERNET socket = nullptr;
      {
        std::lock_guard<std::mutex> lock(mutex_);
        socket = socket_;
      }
      if (socket == nullptr) return;
      DWORD read = 0;
      WINHTTP_WEB_SOCKET_BUFFER_TYPE type{};
      const DWORD error = WinHttpWebSocketReceive(socket, buffer.data(),
                                                  static_cast<DWORD>(buffer.size()), &read, &type);
      if (error == ERROR_WINHTTP_TIMEOUT) continue;
      if (error != NO_ERROR) {
        *why = "connection failed";
        return;
      }
      if (type == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE) {
        USHORT code = 0;
        DWORD bytes = 0;
        std::string text;
        char raw[WINHTTP_WEB_SOCKET_MAX_CLOSE_REASON_LENGTH] = {};
        if (WinHttpWebSocketQueryCloseStatus(socket, &code, raw, sizeof raw, &bytes) ==
            NO_ERROR) {
          text.assign(raw, bytes);
        }
        *why = !text.empty() ? text : "closed (code " + std::to_string(code) + ")";
        return;
      }
      const bool utf8 = type == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE ||
                        type == WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE;
      if (!utf8) binary = true;
      if (!binary) message.append(buffer.data(), read);
      const bool last = type == WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE ||
                        type == WINHTTP_WEB_SOCKET_BINARY_MESSAGE_BUFFER_TYPE;
      if (!last) continue;
      News n;
      n.kind = News::kMessage;
      // A binary message reaches the logic as an empty one (it warns that it is not JSON).
      if (!binary) n.text = std::move(message);
      post(std::move(n));
      message.clear();
      binary = false;
    }
  }

  void run() {
    int delay = kFirstDelayMs;
    bool first = true;
    for (;;) {
      if (!first) state("connecting");
      first = false;
      std::string why;
      if (open(&why)) {
        if (closed()) break;
        delay = kFirstDelayMs;
        state("open");
        listen(&why);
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
  HINTERNET session_ = nullptr;
  HINTERNET connection_ = nullptr;
  HINTERNET request_ = nullptr;
  HINTERNET socket_ = nullptr;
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

std::unique_ptr<Feeds> Feeds::create() {
  // The client the other systems use, for testing it here (native/tools/feeds-check.mts).
  if (const char* which = std::getenv("ARTZ_FEEDS"); which != nullptr && std::string(which) == "sockets")
    return createSocketFeeds();
  return std::make_unique<Transport>();
}

}  // namespace artz::engine
