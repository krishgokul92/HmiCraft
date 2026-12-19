#include "artz/memory.h"

#include <cstdlib>

namespace artz {
namespace {

void* allocateDefault(size_t size, void*) { return std::malloc(size); }
void releaseDefault(void* block, size_t, void*) { std::free(block); }

Allocator current = {allocateDefault, releaseDefault, nullptr};

}  // namespace

void setAllocator(const Allocator& allocator) { current = allocator; }

void* allocateMemory(size_t size) { return current.allocate(size == 0 ? 1 : size, current.user); }

void releaseMemory(void* block, size_t size) {
  if (block != nullptr) current.release(block, size == 0 ? 1 : size, current.user);
}

}  // namespace artz
