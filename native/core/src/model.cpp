/** Checks and reads the section MODL (12 § 12.10). */
#include "artz/model.h"

#include <cmath>
#include <cstring>
#include <type_traits>

#include "artz/math.h"

namespace artz {
namespace {

constexpr char kMagic[4] = {'H', 'C', 'M', 'O'};
constexpr uint32_t kFormatVersion = 1;
constexpr size_t kAlignment = 16;
/** WebGL allows no more than 255 bytes per vertex. */
constexpr uint32_t kMaxStride = 252;

// The records are used where they lie, so their memory layout is the format.
static_assert(sizeof(ModelHeader) == 128, "format");
static_assert(sizeof(ModelNode) == 64, "format");
static_assert(sizeof(ModelMesh) == 16, "format");
static_assert(sizeof(ModelPart) == 40, "format");
static_assert(sizeof(ModelVertexSet) == 48, "format");
static_assert(sizeof(ModelIndexSet) == 16, "format");
static_assert(sizeof(ModelMaterial) == 144, "format");
static_assert(sizeof(ModelTexture) == 36, "format");
static_assert(sizeof(ModelSkin) == 16, "format");
static_assert(sizeof(ModelClip) == 16, "format");
static_assert(sizeof(ModelChannel) == 16, "format");
static_assert(sizeof(ModelTimeline) == 8, "format");
static_assert(std::is_trivially_copyable<ModelHeader>::value, "format");

/** Number types, as `ModelAttribute::type` has them. */
enum : uint8_t { kInt8 = 0, kUint8 = 1, kInt16 = 2, kUint16 = 3, kFloat = 6 };

uint32_t typeSize(uint8_t type) { return type <= kUint8 ? 1 : type <= kUint16 ? 2 : 4; }

constexpr uint32_t bit(uint8_t type) { return 1u << type; }
constexpr uint32_t kAnyType =
    bit(kInt8) | bit(kUint8) | bit(kInt16) | bit(kUint16) | bit(kFloat);
constexpr uint32_t kSignedType = bit(kInt8) | bit(kInt16) | bit(kFloat);
constexpr uint32_t kUnsignedType = bit(kUint8) | bit(kUint16) | bit(kFloat);

/** What each attribute may look like. */
struct AttributeRule {
  uint8_t minSize;
  uint8_t maxSize;
  uint32_t types;
  /** Whole numbers stand for 0 to 1. */
  bool fraction;
};
constexpr AttributeRule kAttributeRules[] = {
    {3, 3, kAnyType, false},      {3, 3, kSignedType, false},  {4, 4, kSignedType, false},
    {2, 2, kAnyType, false},      {2, 2, kAnyType, false},     {3, 4, kUnsignedType, true},
    {4, 4, bit(kUint8) | bit(kUint16), false}, {4, 4, kUnsignedType, true},
};
static_assert(sizeof kAttributeRules / sizeof *kAttributeRules ==
                  static_cast<size_t>(ModelAttributeUse::kCount),
              "one rule per attribute");

/** True if none of `count` numbers is infinite or not a number. */
bool allFinite(const void* numbers, size_t count) {
  // Looks at the bits: this also holds on compilers that assume that there are no such numbers.
  constexpr uint32_t kExponent = 0x7f800000;
  const auto* at = static_cast<const uint8_t*>(numbers);
  bool good = true;
  for (size_t i = 0; i < count; i++) {
    uint32_t bits;
    std::memcpy(&bits, at + i * 4, 4);
    good &= (bits & kExponent) != kExponent;
  }
  return good;
}

template <size_t N>
bool finite(const float (&numbers)[N]) {
  return allFinite(numbers, N);
}

bool finite(float number) { return allFinite(&number, 1); }

bool isBox(const float (&min)[3], const float (&max)[3]) {
  if (!finite(min) || !finite(max)) return false;
  return min[0] <= max[0] && min[1] <= max[1] && min[2] <= max[2];
}

/** `first` to `first + count` lies within `size` items. */
bool inRange(uint32_t first, uint64_t count, uint32_t size) {
  return first <= size && count <= size - first;
}

bool isNumberOrNone(uint32_t number, uint32_t count) {
  return number == kModelNone || number < count;
}

uint64_t alignUp(uint64_t v) { return (v + (kAlignment - 1)) & ~uint64_t{kAlignment - 1}; }

}  // namespace

/** One check of a section. Every function returns false when something is wrong. */
class ModelChecker {
 public:
  ModelChecker(ModelView& model, const uint8_t* bytes, size_t size)
      : m_(model), bytes_(bytes), size_(size) {}

  ModelLoad check() {
    if (reinterpret_cast<uintptr_t>(bytes_) % alignof(uint32_t) != 0) return ModelLoad::kNotAligned;
    if (size_ < sizeof(ModelHeader)) return ModelLoad::kDamaged;
    ModelHeader& h = m_.header_;
    std::memcpy(&h, bytes_, sizeof h);
    if (std::memcmp(h.magic, kMagic, sizeof kMagic) != 0) return ModelLoad::kDamaged;
    if (h.version != kFormatVersion) return ModelLoad::kWrongVersion;
    const bool good = split() && header() && texts() && numbers() && vertexSets() && indexSets() &&
                      materials() && meshes() && skins() && nodes() && clips();
    return good ? ModelLoad::kOk : ModelLoad::kDamaged;
  }

 private:
  /** The next part of the section: `size` bytes at a multiple of 16. */
  const uint8_t* block(uint64_t size) {
    at_ = alignUp(at_);
    const uint64_t start = at_;
    at_ += size;
    return at_ <= size_ ? bytes_ + start : nullptr;
  }

  template <class T>
  bool table(ModelList<T>* out, uint32_t count) {
    const uint8_t* start = block(uint64_t{count} * sizeof(T));
    if (start == nullptr) return false;
    *out = ModelList<T>(reinterpret_cast<const T*>(start), count);
    return true;
  }

  /** Finds the parts of the section. Their sizes must add up to all of it. */
  bool split() {
    const ModelHeader& h = m_.header_;
    at_ = sizeof(ModelHeader);
    if (!table(&m_.nodes_, h.nodeCount) || !table(&m_.meshes_, h.meshCount) ||
        !table(&m_.parts_, h.partCount) || !table(&m_.vertexSets_, h.vertexSetCount) ||
        !table(&m_.indexSets_, h.indexSetCount) || !table(&m_.materials_, h.materialCount) ||
        !table(&m_.textures_, h.textureCount) || !table(&m_.skins_, h.skinCount) ||
        !table(&m_.joints_, h.jointCount) || !table(&m_.clips_, h.clipCount) ||
        !table(&m_.channels_, h.channelCount) || !table(&m_.timelines_, h.timelineCount) ||
        !table(&m_.numbers_, h.numberCount)) {
      return false;
    }
    const uint8_t* text = block(h.textSize);
    if (text == nullptr || h.textSize < 4) return false;
    const auto* words = reinterpret_cast<const uint32_t*>(text);
    if (uint64_t{words[0]} * 8 + 4 > h.textSize) return false;
    m_.texts_ = ModelList<uint32_t>(words + 1, words[0] * 2);
    m_.vertices_ = block(h.vertexSize);
    m_.indices_ = block(h.indexSize);
    return m_.vertices_ != nullptr && m_.indices_ != nullptr && at_ == size_;
  }

  bool header() {
    const ModelHeader& h = m_.header_;
    return finite(h.scale) && h.scale > 0 && isBox(h.boxMin, h.boxMax) &&
           h.shownNodeCount <= h.nodeCount;
  }

  bool texts() {
    const uint32_t count = m_.texts_.size() / 2;
    const uint32_t size = m_.header_.textSize - 4 - count * 8;
    const auto* body = reinterpret_cast<const uint8_t*>(m_.texts_.end());
    for (uint32_t i = 0; i < count; i++) {
      const uint32_t offset = m_.texts_[i * 2];
      const uint32_t length = m_.texts_[i * 2 + 1] >> 1;
      const bool wide = (m_.texts_[i * 2 + 1] & 1) != 0;
      // One after the other: a text that is named twice would have to be read twice.
      if (offset < textEnd_ || !inRange(offset, uint64_t{length} * (wide ? 2 : 1), size)) {
        return false;
      }
      if (wide) {
        if (offset % 2 != 0) return false;
        textEnd_ = offset + length * 2;
        continue;
      }
      for (uint32_t k = 0; k < length; k++) {
        if (body[offset + k] >= 0x80) return false;
      }
      textEnd_ = offset + length;
    }
    return true;
  }

  bool isName(uint32_t number) const { return isNumberOrNone(number, m_.texts_.size() / 2); }

  bool numbers() const {
    if (!allFinite(m_.numbers_.data(), m_.numbers_.size())) return false;
    // The key times, one after the other from the first number on.
    uint32_t next = 0;
    for (const ModelTimeline& t : m_.timelines_) {
      if (t.first != next || t.count == 0 || !inRange(t.first, t.count, m_.numbers_.size())) {
        return false;
      }
      for (uint32_t i = t.first + 1; i < t.first + t.count; i++) {
        if (m_.numbers_[i] < m_.numbers_[i - 1]) return false;
      }
      next = t.first + t.count;
    }
    return true;
  }

  bool vertexSets() const {
    uint64_t end = 0;
    for (const ModelVertexSet& set : m_.vertexSets_) {
      if (set.offset != alignUp(end) || set.count == 0 || set.stride % 4 != 0 ||
          set.stride > kMaxStride) {
        return false;
      }
      end = set.offset + uint64_t{set.count} * set.stride;
      if (end > m_.header_.vertexSize || !vertexSet(set)) return false;
    }
    return end == m_.header_.vertexSize;
  }

  bool vertexSet(const ModelVertexSet& set) const {
    const uint8_t* vertices = m_.vertices(set);
    for (size_t i = 0; i < static_cast<size_t>(ModelAttributeUse::kCount); i++) {
      const ModelAttribute& a = set.attributes[i];
      const AttributeRule& rule = kAttributeRules[i];
      if (a.size == 0) {
        if (a.type != 0 || a.normalized != 0 || a.offset != 0) return false;
        continue;
      }
      if (a.size < rule.minSize || a.size > rule.maxSize || a.type > kFloat ||
          (rule.types & bit(a.type)) == 0 || a.normalized > 1 || a.offset % 4 != 0 ||
          a.offset + a.size * typeSize(a.type) > set.stride) {
        return false;
      }
      if (a.type == kFloat) {
        if (a.normalized != 0) return false;
        for (uint32_t v = 0; v < set.count; v++) {
          if (!allFinite(vertices + size_t{v} * set.stride + a.offset, a.size)) return false;
        }
      } else if (rule.fraction && a.normalized == 0) {
        return false;
      }
    }
    if (set[ModelAttributeUse::kPosition].size == 0) return false;
    return joints(set, vertices);
  }

  static bool joints(const ModelVertexSet& set, const uint8_t* vertices) {
    const ModelAttribute& a = set[ModelAttributeUse::kJoints];
    if ((a.size == 0) != (set[ModelAttributeUse::kWeights].size == 0)) return false;
    if (a.normalized != 0) return false;
    uint32_t count = 0;
    for (uint32_t v = 0; a.size != 0 && v < set.count; v++) {
      const uint8_t* joint = vertices + size_t{v} * set.stride + a.offset;
      for (uint32_t k = 0; k < 4; k++) {
        uint16_t number = joint[k];
        if (a.type == kUint16) std::memcpy(&number, joint + k * 2, 2);
        if (number >= count) count = number + 1u;
      }
    }
    return set.joints == count;
  }

  bool indexSets() const {
    uint64_t end = 0;
    for (const ModelIndexSet& set : m_.indexSets_) {
      if (set.offset != alignUp(end) || set.count == 0 || set.count % 3 != 0 ||
          (set.size != 2 && set.size != 4)) {
        return false;
      }
      end = set.offset + uint64_t{set.count} * set.size;
      if (end > m_.header_.indexSize) return false;
      uint32_t largest = 0;
      if (set.size == 2) {
        const auto* at = reinterpret_cast<const uint16_t*>(m_.indices(set));
        for (uint32_t i = 0; i < set.count; i++) largest = at[i] > largest ? at[i] : largest;
        // WebGL takes the number 65535 for the start of a new strip.
        if (largest == UINT16_MAX) return false;
      } else {
        const auto* at = reinterpret_cast<const uint32_t*>(m_.indices(set));
        for (uint32_t i = 0; i < set.count; i++) largest = at[i] > largest ? at[i] : largest;
        if (largest == UINT32_MAX) return false;
      }
      if (set.limit != largest + 1) return false;
    }
    return end == m_.header_.indexSize;
  }

  bool materials() const {
    for (const ModelTexture& t : m_.textures_) {
      if (t.picture >= m_.header_.pictureCount || t.coordinates > 1 ||
          t.wrapS > ModelWrap::kMirror || t.wrapT > ModelWrap::kMirror ||
          t.magnify > ModelFilter::kLinear || t.minify > ModelFilter::kLinearMipmapLinear ||
          !finite(t.transform)) {
        return false;
      }
    }
    constexpr size_t kFirst = offsetof(ModelMaterial, baseColor);
    constexpr size_t kEnd = offsetof(ModelMaterial, baseColorSrgb);
    for (const ModelMaterial& m : m_.materials_) {
      const auto* bytes = reinterpret_cast<const uint8_t*>(&m);
      if (!isName(m.name) || m.alphaMode > ModelAlpha::kBlend || m.doubleSided > 1 || m.unlit > 1 ||
          !allFinite(bytes + kFirst, (kEnd - kFirst) / 4)) {
        return false;
      }
      for (const uint32_t t : m.textures) {
        if (!isNumberOrNone(t, m_.textures_.size())) return false;
      }
    }
    return true;
  }

  bool meshes() const {
    for (const ModelPart& p : m_.parts_) {
      if (p.vertexSet >= m_.vertexSets_.size() || p.indexSet >= m_.indexSets_.size() ||
          p.material >= m_.materials_.size() || !isBox(p.boxMin, p.boxMax) ||
          m_.indexSets_[p.indexSet].limit > m_.vertexSets_[p.vertexSet].count) {
        return false;
      }
      // Light needs to know where the surface faces.
      const ModelVertexSet& set = m_.vertexSets_[p.vertexSet];
      if (m_.materials_[p.material].unlit == 0 && set[ModelAttributeUse::kNormal].size == 0) {
        return false;
      }
    }
    uint32_t next = 0;
    for (const ModelMesh& mesh : m_.meshes_) {
      if (mesh.firstPart != next || !inRange(next, mesh.partCount, m_.parts_.size())) return false;
      next += mesh.partCount;
      uint32_t joints = 0;
      uint64_t triangles = 0;
      for (const ModelPart& p : m_.partsOf(mesh)) {
        const uint32_t own = m_.vertexSets_[p.vertexSet].joints;
        joints = own > joints ? own : joints;
        triangles += m_.indexSets_[p.indexSet].count / 3;
      }
      if (mesh.joints != joints || mesh.triangles != triangles) return false;
    }
    return next == m_.parts_.size();
  }

  bool skins() const {
    uint32_t next = 0;
    for (const ModelSkin& s : m_.skins_) {
      if (s.firstJoint != next || !inRange(next, s.jointCount, m_.joints_.size()) ||
          !inRange(s.matrices, uint64_t{s.jointCount} * 16, m_.numbers_.size())) {
        return false;
      }
      next += s.jointCount;
    }
    for (const uint32_t joint : m_.joints_) {
      if (joint >= m_.nodes_.size()) return false;
    }
    return next == m_.joints_.size();
  }

  bool nodes() const {
    uint64_t triangles = 0;
    for (uint32_t i = 0; i < m_.nodes_.size(); i++) {
      const ModelNode& n = m_.nodes_[i];
      if (!isName(n.name) || (n.parent != kModelNone && n.parent >= i) || !finite(n.position) ||
          !finite(n.rotation) || !finite(n.scale) || !finite(n.drawOrder)) {
        return false;
      }
      if (n.mesh == kModelNone) {
        if (n.skin != kModelNone) return false;
        continue;
      }
      if (i >= m_.header_.shownNodeCount || n.mesh >= m_.meshes_.size()) return false;
      const ModelMesh& mesh = m_.meshes_[n.mesh];
      triangles += mesh.triangles;
      if (n.skin == kModelNone) continue;
      if (n.skin >= m_.skins_.size() || m_.skins_[n.skin].jointCount < mesh.joints) return false;
    }
    return m_.header_.triangles == triangles;
  }

  bool clips() const {
    uint32_t next = 0;
    for (const ModelClip& c : m_.clips_) {
      if (!isName(c.name) || !finite(c.duration) || c.duration < 0 || c.firstChannel != next ||
          !inRange(next, c.channelCount, m_.channels_.size())) {
        return false;
      }
      next += c.channelCount;
    }
    for (const ModelChannel& c : m_.channels_) {
      if (c.node >= m_.nodes_.size() || c.path > ModelPath::kScale ||
          c.interpolation > ModelInterpolation::kCubic || c.timeline >= m_.timelines_.size()) {
        return false;
      }
      const uint64_t perKey = c.size() * (c.interpolation == ModelInterpolation::kCubic ? 3u : 1u);
      if (!inRange(c.values, m_.timelines_[c.timeline].count * perKey, m_.numbers_.size())) {
        return false;
      }
    }
    return next == m_.channels_.size();
  }

  ModelView& m_;
  const uint8_t* bytes_;
  uint64_t size_;
  uint64_t at_ = 0;
  uint32_t textEnd_ = 0;
};

ModelLoad ModelView::open(const uint8_t* bytes, size_t size) {
  *this = ModelView();
  const ModelLoad result = ModelChecker(*this, bytes, size).check();
  if (result != ModelLoad::kOk) *this = ModelView();
  return result;
}

Text ModelView::name(uint32_t number) const {
  if (number == kModelNone) return Text();
  const auto* body = reinterpret_cast<const uint8_t*>(texts_.end()) + texts_[number * 2];
  const uint32_t length = texts_[number * 2 + 1];
  if ((length & 1) != 0) return Text(reinterpret_cast<const char16_t*>(body), length >> 1);
  return Text(reinterpret_cast<const char*>(body), length >> 1);
}

uint32_t ModelView::findNode(Text name) const {
  for (uint32_t i = 0; i < header_.shownNodeCount; i++) {
    if (nodes_[i].name != kModelNone && this->name(nodes_[i].name) == name) return i;
  }
  return kModelNone;
}

uint32_t ModelView::findMaterial(Text name) const {
  for (uint32_t i = 0; i < materials_.size(); i++) {
    if (materials_[i].name != kModelNone && this->name(materials_[i].name) == name) return i;
  }
  return kModelNone;
}

uint32_t ModelView::findClip(Text name) const {
  for (uint32_t i = 0; i < clips_.size(); i++) {
    if (this->name(clips_[i].name) == name) return i;
  }
  return kModelNone;
}

// ------------------------------------------------------------------ clips

namespace {

/** Between two rotations along the shorter arc, at the same speed all the way. */
void turn(const float* from, const float* to, double t, float* out) {
  double cosine = 0;
  for (int k = 0; k < 4; k++) cosine += double{from[k]} * to[k];
  const double side = cosine < 0 ? -1 : 1;
  cosine *= side;
  double a = 1 - t;
  double b = t;
  if (cosine < 0.9995) {
    const double sine = std::sqrt(1 - cosine * cosine);
    const double angle = math::atan2(sine, cosine);
    a = math::sin(a * angle) / sine;
    b = math::sin(b * angle) / sine;
  }
  double mixed[4];
  double square = 0;
  for (int k = 0; k < 4; k++) {
    mixed[k] = from[k] * a + side * to[k] * b;
    square += mixed[k] * mixed[k];
  }
  // For nearly the same rotations a straight line is exact enough; it only gets too short.
  const double scale = cosine < 0.9995 || square <= 0 ? 1 : 1 / std::sqrt(square);
  for (int k = 0; k < 4; k++) out[k] = static_cast<float>(mixed[k] * scale);
}

/** The curve through two values with a slope at each. `span`: seconds between them. */
void curve(const float* from, const float* to, uint32_t size, double t, double span, float* out) {
  const double t2 = t * t;
  const double t3 = t2 * t;
  const double end = 3 * t2 - 2 * t3;
  const double slopeEnd = t3 - t2;
  const double slopeStart = slopeEnd - t2 + t;
  // Per key: the slope before it, the value, the slope after it.
  for (uint32_t k = 0; k < size; k++) {
    const double start = from[size + k];
    const double leaving = from[size * 2 + k] * span;
    const double arriving = to[k] * span;
    out[k] = static_cast<float>((1 - end) * start + slopeStart * leaving + end * to[size + k] +
                                slopeEnd * arriving);
  }
}

}  // namespace

void sampleModelChannel(const ModelView& model, const ModelChannel& channel, double time,
                        float* out) {
  const ModelList<float> times = model.timesOf(channel);
  const uint32_t size = channel.size();
  const bool cubic = channel.interpolation == ModelInterpolation::kCubic;
  const uint32_t perKey = cubic ? size * 3 : size;
  const float* values = model.valuesOf(channel);
  // The first key after `time`.
  uint32_t next = 0;
  uint32_t end = times.size();
  while (next < end) {
    const uint32_t middle = next + (end - next) / 2;
    if (time < times[middle]) end = middle;
    else next = middle + 1;
  }
  const bool outside = next == 0 || next == times.size();
  const uint32_t key = next == 0 ? 0 : next - 1;
  const float* from = values + size_t{key} * perKey;
  if (outside || channel.interpolation == ModelInterpolation::kStep) {
    std::memcpy(out, cubic ? from + size : from, size * sizeof(float));
    return;
  }
  const float* to = from + perKey;
  const double span = double{times[next]} - times[key];
  const double t = (time - times[key]) / span;
  if (cubic) {
    curve(from, to, size, t, span, out);
    if (size < 4) return;
    double square = 0;
    for (uint32_t k = 0; k < 4; k++) square += double{out[k]} * out[k];
    const double scale = square > 0 ? 1 / std::sqrt(square) : 0;
    for (uint32_t k = 0; k < 4; k++) out[k] = static_cast<float>(out[k] * scale);
    if (square <= 0) out[3] = 1;
  } else if (size == 4) {
    turn(from, to, t, out);
  } else {
    for (uint32_t k = 0; k < size; k++) {
      out[k] = static_cast<float>(from[k] * (1 - t) + to[k] * t);
    }
  }
}

}  // namespace artz
