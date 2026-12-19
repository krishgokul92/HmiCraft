/**
 * Memory for the engine. All of it comes from one pair of functions, which the customer's program
 * can replace before it creates anything. The engine throws no exceptions: when there is no
 * memory left, the functions here say so, and the caller reports an error.
 */
#pragma once

#include <cstddef>
#include <cstdint>
#include <cstring>
#include <new>
#include <type_traits>
#include <utility>

namespace artz {

struct Allocator {
  /** Returns at least `size` bytes, aligned for any type, or null. */
  void* (*allocate)(size_t size, void* user);
  void (*release)(void* block, size_t size, void* user);
  void* user;
};

/** Replaces `malloc` and `free`. Call it before the engine holds any memory. */
void setAllocator(const Allocator& allocator);

/** Null when there is no memory left. */
void* allocateMemory(size_t size);

/** `size` is the size that was asked for. Null is allowed. */
void releaseMemory(void* block, size_t size);

/** A fixed number of elements, all default-constructed. */
template <class T>
class Array {
 public:
  Array() = default;
  Array(Array&& other) noexcept : items_(other.items_), size_(other.size_) {
    other.items_ = nullptr;
    other.size_ = 0;
  }
  Array& operator=(Array&& other) noexcept {
    std::swap(items_, other.items_);
    std::swap(size_, other.size_);
    return *this;
  }
  Array(const Array&) = delete;
  Array& operator=(const Array&) = delete;
  ~Array() { clear(); }

  /** Replaces the elements by `size` new ones. False when there is no memory. */
  bool create(size_t size) {
    clear();
    if (size == 0) return true;
    if (size > SIZE_MAX / sizeof(T)) return false;
    void* block = allocateMemory(size * sizeof(T));
    if (block == nullptr) return false;
    items_ = static_cast<T*>(block);
    for (size_t i = 0; i < size; i++) new (items_ + i) T();
    size_ = size;
    return true;
  }

  void clear() {
    for (size_t i = size_; i > 0; i--) items_[i - 1].~T();
    releaseMemory(items_, size_ * sizeof(T));
    items_ = nullptr;
    size_ = 0;
  }

  size_t size() const { return size_; }
  T* data() { return items_; }
  const T* data() const { return items_; }
  T& operator[](size_t i) { return items_[i]; }
  const T& operator[](size_t i) const { return items_[i]; }
  T* begin() { return items_; }
  T* end() { return items_ + size_; }
  const T* begin() const { return items_; }
  const T* end() const { return items_ + size_; }

 private:
  T* items_ = nullptr;
  size_t size_ = 0;
};

/**
 * A growing list of plain data. It keeps its memory when it gets shorter, so a buffer that is
 * used again and again stops asking for memory.
 */
template <class T>
class Buffer {
  static_assert(std::is_trivially_copyable<T>::value, "Buffer moves its elements as bytes");

 public:
  Buffer() = default;
  Buffer(const Buffer&) = delete;
  Buffer& operator=(const Buffer&) = delete;
  ~Buffer() { releaseMemory(items_, capacity_ * sizeof(T)); }

  /** Adds `count` uninitialized elements and returns the first, or null without memory. */
  T* extend(size_t count) {
    if (count > capacity_ - size_ && !grow(count)) return nullptr;
    T* first = items_ + size_;
    size_ += count;
    return first;
  }

  bool push(const T& item) {
    T* place = extend(1);
    if (place == nullptr) return false;
    *place = item;
    return true;
  }

  bool append(const T* items, size_t count) {
    if (count == 0) return true;
    T* place = extend(count);
    if (place == nullptr) return false;
    std::memcpy(place, items, count * sizeof(T));
    return true;
  }

  void shrink(size_t size) { size_ = size; }

  size_t size() const { return size_; }
  bool empty() const { return size_ == 0; }
  T* data() { return items_; }
  const T* data() const { return items_; }
  T& operator[](size_t i) { return items_[i]; }
  const T& operator[](size_t i) const { return items_[i]; }
  T& back() { return items_[size_ - 1]; }

 private:
  bool grow(size_t count) {
    if (count > SIZE_MAX / sizeof(T) / 2 - size_) return false;
    size_t capacity = capacity_ * 2 < 16 ? 16 : capacity_ * 2;
    if (capacity < size_ + count) capacity = size_ + count;
    void* block = allocateMemory(capacity * sizeof(T));
    if (block == nullptr) return false;
    if (size_ > 0) std::memcpy(block, items_, size_ * sizeof(T));
    releaseMemory(items_, capacity_ * sizeof(T));
    items_ = static_cast<T*>(block);
    capacity_ = capacity;
    return true;
  }

  T* items_ = nullptr;
  size_t size_ = 0;
  size_t capacity_ = 0;
};

}  // namespace artz
