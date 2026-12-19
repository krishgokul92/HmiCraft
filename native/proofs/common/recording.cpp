#include "common/recording.h"

#include <cstdio>
#include <cstring>

namespace proof {

void Bytes::assign(const uint8_t* from, size_t size) {
  blocks_.resize(size / sizeof(Block) + 1);
  size_ = size;
  std::memcpy(blocks_.data(), from, size);
}

const Bytes* Recording::file(const std::string& name) const {
  for (const File& f : files) {
    if (f.name == name) return &f.data;
  }
  return nullptr;
}

std::vector<uint8_t> readFile(const char* path) {
  std::vector<uint8_t> out;
  std::FILE* f = std::fopen(path, "rb");
  if (f == nullptr) {
    std::fprintf(stderr, "cannot open %s\n", path);
    return out;
  }
  std::fseek(f, 0, SEEK_END);
  out.resize(static_cast<size_t>(std::ftell(f)));
  std::fseek(f, 0, SEEK_SET);
  if (std::fread(out.data(), 1, out.size(), f) != out.size()) out.clear();
  std::fclose(f);
  return out;
}

namespace {

struct Reader {
  const std::vector<uint8_t>& b;
  size_t at = 8;
  std::vector<std::string> strings;

  uint32_t u32() {
    uint32_t v = 0;
    std::memcpy(&v, b.data() + at, 4);
    at += 4;
    return v;
  }

  Value value() {
    Value v;
    switch (b[at++]) {
      case 1:
        v.kind = Value::kBool;
        break;
      case 2:
        v.kind = Value::kBool;
        v.boolean = true;
        break;
      case 3:
        v.kind = Value::kNumber;
        std::memcpy(&v.number, b.data() + at, 8);
        at += 8;
        break;
      case 4:
        v.kind = Value::kString;
        v.string = strings[u32()];
        break;
      case 5: {
        v.kind = Value::kList;
        const uint32_t n = u32();
        for (uint32_t i = 0; i < n; i++) v.list.push_back(value());
        break;
      }
      case 6: {
        v.kind = Value::kObject;
        const uint32_t n = u32();
        for (uint32_t i = 0; i < n; i++) {
          std::string key = strings[u32()];
          v.object.emplace_back(std::move(key), value());
        }
        break;
      }
      default:
        break;
    }
    return v;
  }
};

}  // namespace

Recording parseRecording(const std::vector<uint8_t>& bytes) {
  Recording out;
  if (bytes.size() < 12 || std::memcmp(bytes.data(), "HCREC001", 8) != 0) return out;
  Reader r{bytes, 8, {}};
  const uint32_t strings = r.u32();
  for (uint32_t i = 0; i < strings; i++) {
    const uint32_t n = r.u32();
    r.strings.emplace_back(reinterpret_cast<const char*>(bytes.data() + r.at), n);
    r.at += n;
  }
  out.root = r.value();
  const uint32_t files = r.u32();
  for (uint32_t i = 0; i < files; i++) {
    File f;
    f.name = r.strings[r.u32()];
    const uint32_t n = r.u32();
    r.at = (r.at + 7) / 8 * 8;
    f.data.assign(bytes.data() + r.at, n);
    r.at += n;
    out.files.push_back(std::move(f));
  }
  return out;
}

}  // namespace proof
