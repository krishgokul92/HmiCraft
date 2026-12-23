#include "feed.h"

#include <algorithm>
#include <cctype>

#include "artz/logic/values.h"

namespace artz::logic {

namespace {

/**
 * `^wss?:\/\/[^\s\\]+$` without regard to case. Browsers and Windows disagree about the computer
 * that an address with a backslash names.
 */
bool isFeedUrl(const std::string& url) {
  std::string lower = url;
  for (char& c : lower) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  size_t at = 0;
  if (lower.compare(0, 6, "wss://") == 0) at = 6;
  else if (lower.compare(0, 5, "ws://") == 0) at = 5;
  else return false;
  if (at >= url.size()) return false;
  for (size_t i = at; i < url.size(); i++) {
    const unsigned char c = static_cast<unsigned char>(url[i]);
    if (c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v' || c == '\\') {
      return false;
    }
  }
  return true;
}

}  // namespace

Value FeedStatus::toValue() const {
  ObjectMaker m;
  m.set("source", text(source)).set("url", text(url)).set("state", text(state));
  if (hasError) m.set("error", text(error));
  m.set("received", Value::number(received))
      .set("rejected", Value::number(rejected))
      .set("sent", Value::number(sent));
  return m.finish();
}

struct FeedHub::Feed {
  std::string docId;
  std::string source;
  std::string url;
  bool sendWrites = false;
  FeedStatus status;
  std::unique_ptr<FeedConnection> conn;
  std::unique_ptr<Events> events;
  std::set<std::string> warnedPaths;
  std::set<std::string> warnedKinds;
  bool reported = false;
  bool closed = false;
};

class FeedHub::Events final : public FeedEvents {
 public:
  Events(FeedHub& hub, Feed& feed) : hub_(hub), feed_(feed) {}
  void message(const std::string& text) override { hub_.onMessage(feed_, text); }
  void state(const std::string& state, const std::string* error) override {
    hub_.onState(feed_, state, error);
  }

 private:
  FeedHub& hub_;
  Feed& feed_;
};

FeedHub::FeedHub(FeedHost host) : host_(std::move(host)) {}

FeedHub::~FeedHub() { close(); }

void FeedHub::sync(const std::vector<Value>& docs, FeedTransport* transport) {
  struct Wanted {
    std::string docId;
    std::string source;
    std::string url;
    bool sendWrites;
  };
  std::vector<Wanted> wanted;
  if (transport != nullptr) {
    std::vector<const Value*> sorted;
    for (const Value& d : docs) {
      if (isString(field(d, "name")) && isString(field(d, "id"))) sorted.push_back(&d);
    }
    std::stable_sort(sorted.begin(), sorted.end(), [](const Value* a, const Value* b) {
      return stringField(*a, "id") < stringField(*b, "id");
    });
    std::set<std::string> names;
    for (const Value* d : sorted) {
      const std::string name = stringField(*d, "name");
      if (!names.insert(name).second) continue;
      const Value* feed = field(*d, "feed");
      const Value* enabled = feed == nullptr ? nullptr : field(*feed, "enabled");
      if (enabled == nullptr || !enabled->isBoolean() || !enabled->asBoolean()) continue;
      const Value* url = field(*feed, "url");
      if (url == nullptr || !url->isString() || !isFeedUrl(utf8(*url))) continue;
      const Value* sw = field(*feed, "sendWrites");
      wanted.push_back({stringField(*d, "id"), name, utf8(*url),
                        sw != nullptr && sw->isBoolean() && sw->asBoolean()});
    }
  }
  const std::vector<std::string> current = order_;
  for (const std::string& docId : current) {
    const auto it = std::find_if(wanted.begin(), wanted.end(),
                                 [&](const Wanted& w) { return w.docId == docId; });
    if (it == wanted.end() || it->url != feeds_[docId]->url) closeFeed(docId);
  }
  for (const Wanted& w : wanted) {
    const auto f = feeds_.find(w.docId);
    if (f != feeds_.end()) {
      f->second->source = w.source;
      f->second->status.source = w.source;
      f->second->sendWrites = w.sendWrites;
      continue;
    }
    if (transport != nullptr) openFeed(w.docId, w.source, w.url, w.sendWrites, transport);
  }
}

void FeedHub::openFeed(const std::string& docId, const std::string& source, const std::string& url,
                       bool sendWrites, FeedTransport* transport) {
  auto feed = std::make_unique<Feed>();
  feed->docId = docId;
  feed->source = source;
  feed->url = url;
  feed->sendWrites = sendWrites;
  feed->status.source = source;
  feed->status.url = url;
  feed->status.state = "connecting";
  Feed& f = *feed;
  f.events = std::make_unique<Events>(*this, f);
  feeds_[docId] = std::move(feed);
  order_.push_back(docId);
  f.conn = transport->connect(url, *f.events);
  if (!f.conn) {
    const std::string error = "cannot connect";
    onState(f, "closed", &error);
  }
}

void FeedHub::closeFeed(const std::string& docId) {
  const auto it = feeds_.find(docId);
  if (it == feeds_.end()) return;
  std::unique_ptr<Feed> f = std::move(it->second);
  f->closed = true;
  feeds_.erase(it);
  order_.erase(std::remove(order_.begin(), order_.end(), docId), order_.end());
  queue_.erase(std::remove_if(queue_.begin(), queue_.end(),
                              [&](const FeedItem& item) { return item.docId == docId; }),
               queue_.end());
  if (f->conn) f->conn->close();
  f->conn = nullptr;
}

void FeedHub::onState(Feed& f, const std::string& state, const std::string* error) {
  if (f.closed) return;
  const std::string prev = f.status.state;
  f.status.state = state;
  if (state == "open") {
    f.status.hasError = false;
    f.status.error.clear();
  } else if (error != nullptr && !error->empty()) {
    f.status.hasError = true;
    f.status.error = *error;
  }
  if (state == prev) return;
  const std::string name = "Data feed \"" + f.source + "\" (" + f.url + ")";
  if (state == "open") {
    f.reported = true;
    host_.event("info", "feed.open", name + " connected", f.status);
  } else if (state == "closed" && (prev == "open" || !f.reported)) {
    f.reported = true;
    const std::string why = f.status.hasError ? ": " + f.status.error : std::string();
    host_.event("warn", "feed.closed",
                prev == "open" ? name + " disconnected" + why + "; reconnecting"
                               : name + " could not connect" + why + "; retrying",
                f.status);
  }
}

void FeedHub::invalid(Feed& f, const std::string& kind, const std::string& message) {
  if (!f.warnedKinds.insert(kind).second) return;
  const std::string path = "data." + f.source;
  host_.warning(&path, "feed.invalidMessage", "Data feed \"" + f.source + "\": " + message);
}

void FeedHub::onMessage(Feed& f, const std::string& textIn) {
  if (f.closed) return;
  f.status.received++;
  std::string error;
  const Value msg = parseJson(textIn, &error);
  if (msg.isNone()) {
    invalid(f, "json", "a message is not JSON; ignored");
    return;
  }
  if (!msg.isObject()) {
    invalid(f, "shape", "a message is not a JSON object; ignored");
    return;
  }
  const Value* type = field(msg, "type");
  const std::string t = type != nullptr && type->isString() ? utf8(*type) : std::string();
  if (type != nullptr && type->isString() && t == "set") {
    push(f, msg);
    return;
  }
  if (type != nullptr && type->isString() && t == "can") {
    // CAN frames (P1, 08 § 8.5), decoded by the player with the document's catalog.
    const Value* frames = field(msg, "frames");
    if (frames == nullptr || !frames->isList()) {
      invalid(f, "can", "a \"can\" message has no \"frames\" list; ignored");
      return;
    }
    for (uint32_t i = 0; i < frames->size(); i++) {
      const Value& fr = frames->item(i);
      const Value* id = fr.isObject() ? field(fr, "id") : nullptr;
      const Value* data = fr.isObject() ? field(fr, "data") : nullptr;
      if (id == nullptr || !id->isNumber() || data == nullptr || !data->isString()) {
        invalid(f, "canFrame", "a CAN frame needs \"id\" and hex \"data\"; ignored");
        continue;
      }
      canQueue_.push_back(fr);
    }
    return;
  }
  if (type != nullptr && type->isString() && t == "batch") {
    const Value* items = field(msg, "items");
    if (items == nullptr || !items->isList()) {
      invalid(f, "batch", "a \"batch\" message has no \"items\" list; ignored");
      return;
    }
    for (uint32_t i = 0; i < items->size(); i++) {
      if (items->item(i).isObject()) push(f, items->item(i));
      else invalid(f, "item", "a batch item is not an object; ignored");
    }
    return;
  }
  const std::string shown = type == nullptr ? "undefined" : type->isString() ? t : toJson(*type);
  invalid(f, "type:" + shown,
          "messages of type " + (type == nullptr ? std::string("null") : toJson(*type)) +
              " are not understood; ignored");
}

void FeedHub::push(Feed& f, const Value& item) {
  const Value* path = field(item, "path");
  if (path == nullptr || !path->isString() || path->asText().empty()) {
    invalid(f, "path", "an item has no \"path\"; ignored");
    return;
  }
  const Value* value = field(item, "value");
  if (value == nullptr) {
    invalid(f, "value", "an item has no \"value\"; ignored");
    return;
  }
  queue_.push_back({f.docId, f.source, utf8(*path), *value});
}

std::vector<FeedItem> FeedHub::take() {
  std::vector<FeedItem> out;
  out.swap(queue_);
  return out;
}

void FeedHub::reject(const FeedItem& item, const std::string& reason) {
  const auto it = feeds_.find(item.docId);
  if (it == feeds_.end()) return;
  Feed& f = *it->second;
  f.status.rejected++;
  if (!f.warnedPaths.insert(item.path).second) return;
  host_.warning(&item.path, "feed.rejected",
                "Data feed \"" + f.source + "\" sent " + item.path + ": " + reason + "; rejected");
}

std::vector<Value> FeedHub::takeCan() {
  std::vector<Value> out;
  out.swap(canQueue_);
  return out;
}

void FeedHub::writeCan(const std::string& source, const Value& frame) {
  for (const std::string& docId : order_) {
    Feed& f = *feeds_[docId];
    if (!f.sendWrites || !f.conn || f.source != source) continue;
    const std::string message = toJson(ObjectMaker()
                                           .set("type", text("can"))
                                           .set("frames", listOf({frame}))
                                           .finish());
    f.conn->send(message);
    if (f.status.state == "open") f.status.sent++;
  }
}

void FeedHub::write(const std::string& path, const Value& value) {
  for (const std::string& docId : order_) {
    Feed& f = *feeds_[docId];
    if (!f.sendWrites || !f.conn) continue;
    const std::string prefix = "data." + f.source + ".";
    if (path.compare(0, prefix.size(), prefix) != 0) continue;
    const std::string message = toJson(ObjectMaker()
                                           .set("type", text("write"))
                                           .set("path", text(path))
                                           .set("value", value)
                                           .finish());
    f.conn->send(message);
    if (f.status.state == "open") f.status.sent++;
  }
}

Value FeedHub::status() const {
  std::vector<const Feed*> list;
  for (const std::string& docId : order_) list.push_back(feeds_.at(docId).get());
  std::stable_sort(list.begin(), list.end(),
                   [](const Feed* a, const Feed* b) { return a->status.source < b->status.source; });
  std::vector<Value> out;
  for (const Feed* f : list) out.push_back(f->status.toValue());
  return listOf(out);
}

void FeedHub::close() {
  const std::vector<std::string> ids = order_;
  for (const std::string& id : ids) closeFeed(id);
  queue_.clear();
  canQueue_.clear();
}

}  // namespace artz::logic
