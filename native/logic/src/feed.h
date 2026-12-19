/**
 * External data feeds (P1, 08 § 8.5), as `packages/runtime-core/src/feed.ts`: one connection per
 * data document with an enabled `feed`; messages `{type: "set", path, value}` and
 * `{type: "batch", items}` queue values that phase 4 applies as overrides.
 */
#pragma once
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "artz/logic/player.h"

namespace artz::logic {

struct FeedStatus {
  std::string source;
  std::string url;
  std::string state;
  bool hasError = false;
  std::string error;
  int received = 0;
  int rejected = 0;
  int sent = 0;
  Value toValue() const;
};

struct FeedItem {
  std::string docId;
  std::string source;
  std::string path;
  Value value;
};

/** How the feeds report to the trace and the Console. */
struct FeedHost {
  std::function<void(const std::string& level, const std::string& code, const std::string& message,
                     const FeedStatus& status)>
      event;
  std::function<void(const std::string* path, const std::string& code, const std::string& message)>
      warning;
};

class FeedHub {
 public:
  explicit FeedHub(FeedHost host);
  ~FeedHub();
  size_t size() const { return feeds_.size(); }
  /** Opens, keeps or closes connections for the data documents. */
  void sync(const std::vector<Value>& docs, FeedTransport* transport);
  std::vector<FeedItem> take();
  /** CAN frames the feeds sent (`{type: "can"}`, 08 § 8.5): `{id, extended?, data}` each. */
  std::vector<Value> takeCan();
  void reject(const FeedItem& item, const std::string& reason);
  /** `sendWrites` feeds get a written value. */
  void write(const std::string& path, const Value& value);
  /** `sendWrites` feeds of the data document named `source` get a frame the project sent. */
  void writeCan(const std::string& source, const Value& frame);
  /** Every feed's status, by source name. */
  Value status() const;
  void close();

 private:
  struct Feed;
  class Events;
  void openFeed(const std::string& docId, const std::string& source, const std::string& url,
                bool sendWrites, FeedTransport* transport);
  void closeFeed(const std::string& docId);
  void onState(Feed& f, const std::string& state, const std::string* error);
  void onMessage(Feed& f, const std::string& text);
  void invalid(Feed& f, const std::string& kind, const std::string& message);
  void push(Feed& f, const Value& item);

  FeedHost host_;
  std::map<std::string, std::unique_ptr<Feed>> feeds_;
  /** Insertion order of `feeds_`, as JavaScript maps keep it. */
  std::vector<std::string> order_;
  std::vector<FeedItem> queue_;
  std::vector<Value> canQueue_;
};

}  // namespace artz::logic
