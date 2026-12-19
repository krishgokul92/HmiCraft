// No data feeds (feeds.h): the editor's WebAssembly, whose page connects the feeds itself, and a
// kit built with ARTZ_FEEDS=OFF for a system without sockets.
#include "feeds.h"

namespace artz::engine {

std::unique_ptr<Feeds> Feeds::create() { return nullptr; }

}  // namespace artz::engine
