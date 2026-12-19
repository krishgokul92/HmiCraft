/**
 * The engine's data feeds (P1, 08 § 8.5): a WebSocket client per feed that the logic opens, as
 * the player page's `apps/player/src/feeds.ts`. The connections run on threads of their own;
 * what they hear reaches the logic in `pump`, on the thread that runs it, before each step.
 *
 * - Reconnects with backoff: 0.5 s after the first failure, doubling up to 5 s; an open resets it.
 * - States `connecting`, `open`, and `closed` with the reason while it waits to try again.
 * - Text messages are passed on; binary ones as an empty message (the logic warns that it is not
 *   JSON). Sends while not open are dropped.
 */
#pragma once
#include <memory>

#include "artz/logic/player.h"

namespace artz::engine {

class Feeds : public logic::FeedTransport {
 public:
  /** Null where the engine has no WebSockets on this system yet. */
  static std::unique_ptr<Feeds> create();
  /** Gives the logic what the connections heard since the last call. */
  virtual void pump() = 0;
};

/**
 * The engine's own WebSocket client on plain sockets (feeds_sockets.cpp): what `create` gives on
 * every system but Windows (QNX, Android and others, in a kit), and on Windows with the
 * environment variable ARTZ_FEEDS=sockets (tests).
 */
std::unique_ptr<Feeds> createSocketFeeds();

}  // namespace artz::engine
