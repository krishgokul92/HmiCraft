/**
 * Environment light for the engine. The filtering is the one of PMREMGenerator in three.js r187
 * (MIT license, copyright 2010-2026 three.js authors, native/third_party/licenses/three.js.txt),
 * so materials look like in today's player. three.js draws it with the graphics chip; here the
 * same sums run on the processor, with the same result on every computer.
 *
 * - The panorama becomes a cube whose side is a quarter of its width, rounded down to a power of
 *   two and at least 256, with four samples per texel. Here it is at most 512, see kMaxSide.
 * - Level 0 is that cube. The next levels gather 256 rays of the GGX distribution each and read
 *   every ray from a smaller version of the cube that fits the width of its cone. The last three
 *   levels weigh all texels of a 16 × 16 version instead.
 * - The background is the panorama on a cube as high as the panorama, here at most 1024.
 */
#include "artz/prepare/environment.h"

#include <algorithm>
#include <cmath>
#include <cstring>

#include "four.h"
#include "artz/environment.h"
#include "artz/math.h"

namespace artz {
namespace prepare {
namespace {

constexpr double kPi = 3.14159265358979323846;
constexpr uint32_t kMinSide = 256;
/**
 * The full detail of a panorama of 2,048 px, in 8 MB of graphics memory. The next size would take
 * 34 MB and, for a panorama of 4,096 px, half a minute of work, to show a little more in surfaces
 * that are flat and perfect mirrors.
 */
constexpr uint32_t kMaxSide = 512;
/** 25 MB: the detail of a panorama of 3,200 px. */
constexpr uint32_t kMaxBackgroundSide = 1024;
/** Larger panoramas are halved first: the cubes cannot show more than this anyway. */
constexpr uint32_t kMaxPanoramaWidth = 4096;
/** Side of the last level. */
constexpr uint32_t kLastSide = 8;
constexpr uint32_t kRays = 256;
constexpr uint32_t kGatherSide = 16;
constexpr uint32_t kGatherLevels = 3;
/** The largest number of RGB9_E5: 511/512 × 2^16. */
constexpr float kLargest = 65408.0f;

struct Vec3 {
  double x, y, z;
};

Vec3 operator+(Vec3 a, Vec3 b) { return {a.x + b.x, a.y + b.y, a.z + b.z}; }
Vec3 operator-(Vec3 a, Vec3 b) { return {a.x - b.x, a.y - b.y, a.z - b.z}; }
Vec3 operator*(Vec3 a, double f) { return {a.x * f, a.y * f, a.z * f}; }
double dot(Vec3 a, Vec3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
Vec3 cross(Vec3 a, Vec3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
Vec3 normalize(Vec3 v) { return v * (1 / std::sqrt(dot(v, v))); }

/** The direction of a point of a face, with s and t from -1 to 1 (OpenGL ES 3.0 § 3.8.10). */
Vec3 faceDirection(uint32_t face, double s, double t) {
  switch (face) {
    case 0:
      return {1, -t, -s};
    case 1:
      return {-1, -t, s};
    case 2:
      return {s, 1, t};
    case 3:
      return {s, -1, -t};
    case 4:
      return {s, -t, 1};
    default:
      return {-s, -t, -1};
  }
}

/** The face that a direction hits, and s and t from 0 to 1 on it. */
struct Place {
  uint32_t face;
  float s, t;
};

Place placeOf(float x, float y, float z) {
  const float ax = std::fabs(x), ay = std::fabs(y), az = std::fabs(z);
  uint32_t face;
  float s, t, depth;
  if (ax >= ay && ax >= az) {
    face = x >= 0 ? 0 : 1;
    s = x >= 0 ? -z : z;
    t = -y;
    depth = ax;
  } else if (ay >= az) {
    face = y >= 0 ? 2 : 3;
    s = x;
    t = y >= 0 ? z : -z;
    depth = ay;
  } else {
    face = z >= 0 ? 4 : 5;
    s = z >= 0 ? x : -x;
    t = -y;
    depth = az;
  }
  const float scale = 0.5f / depth;
  return {face, s * scale + 0.5f, t * scale + 0.5f};
}

// ------------------------------------------------------------------ cubes

/**
 * One level of a cube map, RGBA floats. Each face has a border of one texel from its neighbors,
 * so that filtering across an edge is as simple as inside a face.
 */
class CubeLevel {
 public:
  explicit CubeLevel(uint32_t side)
      : side_(side), stride_(side + 2), data_(size_t{6} * stride_ * stride_ * 4) {}

  uint32_t side() const { return side_; }
  /** x and y from -1 to `side`. */
  float* at(uint32_t face, int x, int y) { return data_.data() + offset(face, x, y); }
  const float* at(uint32_t face, int x, int y) const { return data_.data() + offset(face, x, y); }

  void fillBorders() {
    const int last = static_cast<int>(side_) - 1;
    // A point just outside a face lies on the first texel of the next one.
    const double outside = 1 + 1e-3 / side_;
    const auto copy = [&](uint32_t face, int x, int y, double s, double t) {
      const Vec3 d = faceDirection(face, s, t);
      const Place p =
          placeOf(static_cast<float>(d.x), static_cast<float>(d.y), static_cast<float>(d.z));
      const auto texel = [&](float v) {
        return std::min(std::max(static_cast<int>(v * static_cast<float>(side_)), 0), last);
      };
      std::memcpy(at(face, x, y), at(p.face, texel(p.s), texel(p.t)), 4 * sizeof(float));
    };
    for (uint32_t face = 0; face < 6; face++) {
      for (int i = 0; i <= last; i++) {
        const double along = (2.0 * i + 1) / side_ - 1;
        copy(face, -1, i, -outside, along);
        copy(face, last + 1, i, outside, along);
        copy(face, i, -1, along, -outside);
        copy(face, i, last + 1, along, outside);
      }
    }
    // At a corner three faces meet: there the fourth texel is the average of the three.
    for (uint32_t face = 0; face < 6; face++) {
      for (const int x : {-1, last + 1}) {
        for (const int y : {-1, last + 1}) {
          const int nearX = x < 0 ? 0 : last, nearY = y < 0 ? 0 : last;
          const float* a = at(face, nearX, nearY);
          const float* b = at(face, x, nearY);
          const float* c = at(face, nearX, y);
          for (size_t k = 0; k < 4; k++) at(face, x, y)[k] = (a[k] + b[k] + c[k]) / 3;
        }
      }
    }
  }

  /** The color at a place, filtered between four texels, times `weight`. */
  Four color(const Place& p, float weight) const {
    const float u = p.s * static_cast<float>(side_) + 0.5f;  // 1 more than the texel: never < 0
    const float v = p.t * static_cast<float>(side_) + 0.5f;
    const uint32_t x = std::min(static_cast<uint32_t>(u), side_);
    const uint32_t y = std::min(static_cast<uint32_t>(v), side_);
    const float fx = u - static_cast<float>(x);
    const float fy = v - static_cast<float>(y);
    const float* a = data_.data() + ((size_t{p.face} * stride_ + y) * stride_ + x) * 4;
    const float* b = a + size_t{stride_} * 4;
    const float upper = (1 - fy) * weight, lower = fy * weight;
    return (Four::load(a) * Four::all((1 - fx) * upper) +
            Four::load(a + 4) * Four::all(fx * upper)) +
           (Four::load(b) * Four::all((1 - fx) * lower) +
            Four::load(b + 4) * Four::all(fx * lower));
  }

  /** The next smaller level: averages of four texels. */
  CubeLevel half() const {
    CubeLevel out(side_ / 2);
    const int side = static_cast<int>(out.side_);
    for (uint32_t face = 0; face < 6; face++) {
      for (int y = 0; y < side; y++) {
        for (int x = 0; x < side; x++) {
          const float* a = at(face, x * 2, y * 2);
          const float* b = at(face, x * 2, y * 2 + 1);
          float* to = out.at(face, x, y);
          for (size_t k = 0; k < 4; k++) to[k] = ((a[k] + a[k + 4]) + (b[k] + b[k + 4])) * 0.25f;
        }
      }
    }
    out.fillBorders();
    return out;
  }

 private:
  size_t offset(uint32_t face, int x, int y) const {
    return ((size_t{face} * stride_ + static_cast<size_t>(y + 1)) * stride_ +
            static_cast<size_t>(x + 1)) *
           4;
  }

  uint32_t side_;
  uint32_t stride_;
  std::vector<float> data_;
};

/** Calls `use(face, x, y, direction)` for the center of every texel. */
template <class Use>
void eachTexel(uint32_t side, const Use& use) {
  for (uint32_t face = 0; face < 6; face++) {
    for (uint32_t y = 0; y < side; y++) {
      for (uint32_t x = 0; x < side; x++) {
        const double s = (2.0 * x + 1) / side - 1;
        const double t = (2.0 * y + 1) / side - 1;
        use(face, static_cast<int>(x), static_cast<int>(y), normalize(faceDirection(face, s, t)));
      }
    }
  }
}

// ------------------------------------------------------------------ sources

/** What can be stored. What is not a number is 0. */
float usable(float x) { return x > 0 ? std::min(x, kLargest) : 0; }

/** Half the width and height: averages of four pixels. */
Panorama halved(const Panorama& p) {
  Panorama out;
  out.width = p.width / 2;
  out.height = std::max(p.height / 2, 1u);
  out.channels = p.channels;
  out.data.resize(size_t{out.width} * out.height * out.channels);
  float* to = out.data.data();
  for (uint32_t y = 0; y < out.height; y++) {
    const float* a = p.data.data() + size_t{y} * 2 * p.width * p.channels;
    const float* b = p.height > 1 ? a + size_t{p.width} * p.channels : a;
    for (uint32_t x = 0; x < out.width; x++, a += p.channels * 2, b += p.channels * 2) {
      for (uint32_t c = 0; c < p.channels; c++) {
        const float upper = usable(a[c]) + usable(a[c + p.channels]);
        const float lower = usable(b[c]) + usable(b[c + p.channels]);
        *to++ = (upper + lower) * 0.25f;
      }
    }
  }
  return out;
}

class PanoramaSource {
 public:
  explicit PanoramaSource(const Panorama& p) : p_(p) {}

  /** The side of the environment cube before limits. */
  uint32_t side() const { return p_.width / 4; }
  uint32_t backgroundSide() const { return p_.height; }

  CubeLevel cube(uint32_t side) const {
    CubeLevel out(side);
    // Four samples per texel, more when the cube is limited to fewer texels than it should have.
    uint32_t n = 2;
    while (side * n * 2 <= p_.width / 2) n *= 2;
    const auto direction = [&](uint32_t face, int x, int y) {
      return normalize(faceDirection(face, (2.0 * x + 1) / side - 1, (2.0 * y + 1) / side - 1));
    };
    eachTexel(side, [&](uint32_t face, int x, int y, Vec3 d) {
      // The step to the neighbor is the one in the same pair of texels, as a graphics chip
      // calculates it.
      const Vec3 dx = (direction(face, x ^ 1, y) - d) * ((x & 1) != 0 ? -1 : 1);
      const Vec3 dy = (direction(face, x, y ^ 1) - d) * ((y & 1) != 0 ? -1 : 1);
      float* to = out.at(face, x, y);
      for (uint32_t i = 0; i < n * n; i++) {
        add(normalize(d + dx * ((i % n + 0.5) / n - 0.5) + dy * ((i / n + 0.5) / n - 0.5)), to);
      }
      for (size_t k = 0; k < 3; k++) to[k] /= static_cast<float>(n * n);
    });
    out.fillBorders();
    return out;
  }

  CubeLevel background(uint32_t side) const {
    CubeLevel out(side);
    // One sample per texel, more when the cube is smaller than the panorama.
    const uint32_t n = p_.height > side ? (p_.height + side - 1) / side : 1;
    for (uint32_t face = 0; face < 6; face++) {
      for (uint32_t y = 0; y < side; y++) {
        for (uint32_t x = 0; x < side; x++) {
          float* to = out.at(face, static_cast<int>(x), static_cast<int>(y));
          for (uint32_t i = 0; i < n * n; i++) {
            const double s = (2.0 * (x + (i % n + 0.5) / n)) / side - 1;
            const double t = (2.0 * (y + (i / n + 0.5) / n)) / side - 1;
            add(normalize(faceDirection(face, s, t)), to);
          }
          for (size_t k = 0; k < 3; k++) to[k] /= static_cast<float>(n * n);
        }
      }
    }
    return out;
  }

 private:
  const float* texel(uint32_t x, uint32_t y) const {
    return p_.data.data() + (size_t{y} * p_.width + x) * p_.channels;
  }

  /** Adds the light from a direction, filtered between four texels. Left and right meet. */
  void add(Vec3 d, float* sum) const {
    const double u = (math::atan2(d.z, d.x) / (2 * kPi) + 0.5) * p_.width - 0.5;
    const double flat = std::sqrt(std::max(0.0, 1 - d.y * d.y));
    const double v = (0.5 - math::atan2(d.y, flat) / kPi) * p_.height - 0.5;
    const double left = std::floor(u);
    const double top = std::floor(v);
    const float fx = static_cast<float>(u - left);
    const float fy = static_cast<float>(v - top);
    const int64_t width = p_.width;
    const auto column = [&](double x) {
      return static_cast<uint32_t>((static_cast<int64_t>(x) + width) % width);
    };
    const auto row = [&](double y) {
      return static_cast<uint32_t>(std::min(std::max(y, 0.0), p_.height - 1.0));
    };
    const uint32_t x0 = column(left), x1 = column(left + 1);
    const uint32_t y0 = row(top), y1 = row(top + 1);
    const float *a = texel(x0, y0), *b = texel(x1, y0), *c = texel(x0, y1), *e = texel(x1, y1);
    for (size_t k = 0; k < 3; k++) {
      const float upper = usable(a[k]) * (1 - fx) + usable(b[k]) * fx;
      const float lower = usable(c[k]) * (1 - fx) + usable(e[k]) * fx;
      sum[k] += upper * (1 - fy) + lower * fy;
    }
  }

  const Panorama& p_;
};

/** A level between two sizes of a cube: the two levels around it and where it lies. */
struct Blend {
  uint32_t level;
  float next;
};

Blend blendOf(double level, size_t levels) {
  const double limited = std::min(std::max(level, 0.0), static_cast<double>(levels - 1));
  const double whole = std::floor(limited);
  return {static_cast<uint32_t>(whole), static_cast<float>(limited - whole)};
}

Four colorFrom(const std::vector<CubeLevel>& levels, const Blend& blend, const Place& place,
               float weight) {
  const Four color = levels[blend.level].color(place, weight * (1 - blend.next));
  if (blend.next <= 0) return color;
  return color + levels[blend.level + 1].color(place, weight * blend.next);
}

double log2(double x) { return math::log(x) / math::log(2.0); }

/** Cube map files look at the cube from outside: x is mirrored, as in today's player. */
class CubeSource {
 public:
  explicit CubeSource(const CubePicture& cube) {
    CubeLevel first(cube.side);
    const float* from = cube.data.data();
    for (uint32_t face = 0; face < 6; face++) {
      for (uint32_t y = 0; y < cube.side; y++) {
        for (uint32_t x = 0; x < cube.side; x++, from += cube.channels) {
          float* to = first.at(face, static_cast<int>(x), static_cast<int>(y));
          for (size_t k = 0; k < 3; k++) to[k] = usable(from[k]);
        }
      }
    }
    first.fillBorders();
    levels_.push_back(std::move(first));
    while (levels_.back().side() > 1) levels_.push_back(levels_.back().half());
  }

  uint32_t side() const { return levels_[0].side(); }
  uint32_t backgroundSide() const { return levels_[0].side(); }

  CubeLevel cube(uint32_t side) const {
    CubeLevel out(side);
    const Blend blend =
        blendOf(log2(static_cast<double>(levels_[0].side()) / side), levels_.size());
    eachTexel(side, [&](uint32_t face, int x, int y, Vec3 d) {
      const Place place =
          placeOf(static_cast<float>(-d.x), static_cast<float>(d.y), static_cast<float>(d.z));
      colorFrom(levels_, blend, place, 1).store(out.at(face, x, y));
    });
    out.fillBorders();
    return out;
  }
  CubeLevel background(uint32_t side) const { return cube(side); }

 private:
  std::vector<CubeLevel> levels_;
};

// ------------------------------------------------------------------ filtering

/** A level for a sharp to medium surface: rays of the GGX distribution around the normal. */
CubeLevel gatherRays(const std::vector<CubeLevel>& source, uint32_t side, double roughness) {
  struct Ray {
    float x, y, z;
    float weight;
    Blend blend;
  };
  const double alpha = roughness * roughness;
  const double alpha2 = alpha * alpha;
  // A ray reads the level whose texels cover the same solid angle, half a level blurrier.
  const double bias = log2(source[0].side()) + 0.5 * log2(6 / (kRays * alpha2)) + 0.5;
  std::vector<Ray> rays;
  double total = 0;
  for (uint32_t i = 0; i < kRays; i++) {
    const double a = i / double{kRays};
    uint32_t bits = i;  // The digits of i behind the point, in reverse (van der Corput).
    bits = bits << 16 | bits >> 16;
    bits = (bits & 0x00ff00ffu) << 8 | (bits & 0xff00ff00u) >> 8;
    bits = (bits & 0x0f0f0f0fu) << 4 | (bits & 0xf0f0f0f0u) >> 4;
    bits = (bits & 0x33333333u) << 2 | (bits & 0xccccccccu) >> 2;
    bits = (bits & 0x55555555u) << 1 | (bits & 0xaaaaaaaau) >> 1;
    const double b = bits / 4294967296.0;
    const double inverse = 1 / (1 - a + alpha2 * a);
    const double up = (1 - a - alpha2 * a) * inverse;
    if (up <= 0) continue;
    const double side1 = 2 * alpha * std::sqrt(a * (1 - a)) * inverse;
    const double phi = 2 * kPi * b;
    rays.push_back({static_cast<float>(math::cos(phi) * side1),
                    static_cast<float>(math::sin(phi) * side1), static_cast<float>(up),
                    static_cast<float>(up), blendOf(log2(alpha2 * inverse) + bias, source.size())});
    total += up;
  }
  for (Ray& r : rays) r.weight = static_cast<float>(r.weight / total);

  CubeLevel out(side);
  eachTexel(side, [&](uint32_t face, int x, int y, Vec3 n) {
    const Vec3 up = std::fabs(n.z) < 0.999 ? Vec3{0, 0, 1} : Vec3{1, 0, 0};
    const Vec3 tangent = normalize(cross(up, n));
    const Vec3 bitangent = cross(n, tangent);
    const float t[3] = {static_cast<float>(tangent.x), static_cast<float>(tangent.y),
                        static_cast<float>(tangent.z)};
    const float b[3] = {static_cast<float>(bitangent.x), static_cast<float>(bitangent.y),
                        static_cast<float>(bitangent.z)};
    const float m[3] = {static_cast<float>(n.x), static_cast<float>(n.y), static_cast<float>(n.z)};
    Four sum = Four::all(0);
    for (const Ray& r : rays) {
      const Place place =
          placeOf(m[0] * r.z + t[0] * r.x + b[0] * r.y, m[1] * r.z + t[1] * r.x + b[1] * r.y,
                  m[2] * r.z + t[2] * r.x + b[2] * r.y);
      sum = sum + colorFrom(source, r.blend, place, r.weight);
    }
    sum.store(out.at(face, x, y));
  });
  return out;
}

/** A level for a rough surface: every texel of a small cube, weighted by the GGX distribution. */
CubeLevel gatherTexels(const CubeLevel& source, uint32_t side, double roughness) {
  struct Texel {
    float x, y, z;
    /** 1 / distance from the middle of the cube, and its third power. */
    float inverse, cubed;
    const float* color;
  };
  std::vector<Texel> texels;
  eachTexel(source.side(), [&](uint32_t face, int x, int y, Vec3) {
    const Vec3 d =
        faceDirection(face, (2.0 * x + 1) / source.side() - 1, (2.0 * y + 1) / source.side() - 1);
    const double inverse = 1 / std::sqrt(dot(d, d));
    texels.push_back({static_cast<float>(d.x), static_cast<float>(d.y), static_cast<float>(d.z),
                      static_cast<float>(inverse), static_cast<float>(inverse * inverse * inverse),
                      source.at(face, x, y)});
  });
  const double alpha = roughness * roughness;
  const float alpha2 = static_cast<float>(alpha * alpha);
  CubeLevel out(side);
  eachTexel(side, [&](uint32_t face, int x, int y, Vec3 n) {
    const float nx = static_cast<float>(n.x), ny = static_cast<float>(n.y),
                nz = static_cast<float>(n.z);
    float sum[3] = {};
    float total = 0;
    for (const Texel& t : texels) {
      const float cosine = (nx * t.x + ny * t.y + nz * t.z) * t.inverse;
      if (cosine <= 0) continue;
      const float d = 1 + alpha2 + (alpha2 - 1) * cosine;
      const float weight = cosine * t.cubed / (d * d);
      for (size_t k = 0; k < 3; k++) sum[k] += t.color[k] * weight;
      total += weight;
    }
    for (size_t k = 0; k < 3; k++) out.at(face, x, y)[k] = sum[k] / total;
  });
  return out;
}

// ------------------------------------------------------------------ section

void put32(Bytes& out, uint32_t v) {
  for (int i = 0; i < 4; i++) out.push_back(static_cast<uint8_t>(v >> (i * 8)));
}

void putLevel(Bytes& out, const CubeLevel& level) {
  const int side = static_cast<int>(level.side());
  for (uint32_t face = 0; face < 6; face++) {
    for (int y = 0; y < side; y++) {
      for (int x = 0; x < side; x++) {
        const float* p = level.at(face, x, y);
        put32(out, packRgb9e5(p[0], p[1], p[2]));
      }
    }
  }
}

template <class Source>
Bytes prepare(const Source& source, bool background) {
  uint32_t side = kMinSide;
  while (side * 2 <= source.side() && side < kMaxSide) side *= 2;
  uint32_t levels = 1;
  while (side >> levels >= kLastSide) levels++;
  const uint32_t backgroundSide =
      background ? std::min(source.backgroundSide(), kMaxBackgroundSide) : 0;

  Bytes out;
  const size_t texels = size_t{side} * side * 8 + size_t{backgroundSide} * backgroundSide * 6;
  out.reserve(32 + texels * 4);
  for (const char c : {'H', 'C', 'L', 'I'}) out.push_back(static_cast<uint8_t>(c));
  put32(out, 1 | levels << 16);
  put32(out, side);
  put32(out, backgroundSide);
  for (int i = 0; i < 4; i++) put32(out, 0);

  {
    std::vector<CubeLevel> sharp;
    sharp.push_back(source.cube(side));
    while (sharp.back().side() > 1) sharp.push_back(sharp.back().half());
    putLevel(out, sharp[0]);
    size_t gather = 0;
    while (sharp[gather].side() > kGatherSide) gather++;
    for (uint32_t level = 1; level < levels; level++) {
      const double roughness = 1 - std::sqrt(1 - static_cast<double>(level) / (levels - 1));
      putLevel(out, level + kGatherLevels < levels
                        ? gatherRays(sharp, side >> level, roughness)
                        : gatherTexels(sharp[gather], side >> level, roughness));
    }
  }
  if (backgroundSide > 0) putLevel(out, source.background(backgroundSide));
  return out;
}

}  // namespace

uint32_t packRgb9e5(float r, float g, float b) {
  // OpenGL ES 3.0 § 3.8.3.2: the largest number decides the exponent.
  const float c[3] = {usable(r), usable(g), usable(b)};
  const float most = std::max({c[0], c[1], c[2]});
  uint32_t bits;
  std::memcpy(&bits, &most, sizeof bits);
  // floor(log2(most)) + 16, at least 0. Numbers that small are stored with the exponent 0.
  int exponent = std::max(static_cast<int>(bits >> 23) - 127 + 16, 0);
  const auto scaled = [&](float x) {
    const double step = static_cast<double>(uint64_t{1} << exponent) / 16777216.0;  // 2^(e - 24)
    return static_cast<uint32_t>(x / step + 0.5);
  };
  if (scaled(most) == 512) exponent++;
  return scaled(c[0]) | scaled(c[1]) << 9 | scaled(c[2]) << 18 |
         static_cast<uint32_t>(exponent) << 27;
}

Bytes prepareEnvironment(const Panorama& panorama, bool background) {
  if (panorama.width <= kMaxPanoramaWidth) return prepare(PanoramaSource(panorama), background);
  Panorama smaller = halved(panorama);
  while (smaller.width > kMaxPanoramaWidth) smaller = halved(smaller);
  return prepare(PanoramaSource(smaller), background);
}

Bytes prepareEnvironment(const CubePicture& cube, bool background) {
  return prepare(CubeSource(cube), background);
}

}  // namespace prepare
}  // namespace artz
