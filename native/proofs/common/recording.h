#pragma once
/** Reads the recordings of native/tools/recording.ts. Only for the proofs: the input is trusted. */
#include <cstddef>
#include <cstdint>
#include <string>
#include <utility>
#include <vector>

#include "artz/host/json.h"

namespace proof {

using Value = artz::host::Json;

/** Bytes that start at a multiple of 16, as packages must. */
class Bytes {
 public:
  void assign(const uint8_t* from, size_t size);
  const uint8_t* data() const { return reinterpret_cast<const uint8_t*>(blocks_.data()); }
  size_t size() const { return size_; }
  const uint8_t* begin() const { return data(); }
  const uint8_t* end() const { return data() + size_; }

 private:
  struct alignas(16) Block {
    uint8_t bytes[16];
  };
  std::vector<Block> blocks_;
  size_t size_ = 0;
};

struct File {
  std::string name;
  Bytes data;
};

struct Recording {
  Value root;
  std::vector<File> files;

  /** Null if there is no such file. */
  const Bytes* file(const std::string& name) const;
};

std::vector<uint8_t> readFile(const char* path);
Recording parseRecording(const std::vector<uint8_t>& bytes);

}  // namespace proof
