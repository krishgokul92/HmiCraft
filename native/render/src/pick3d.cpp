/**
 * What a ray meets in a scene and how large nodes are (07 § 7.14 picking, 05 § 5.7.1 taps on
 * models), from the vertices of the models as they stand: moved by their clips and parts, bent by
 * their skins.
 */
#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>

#include "artz/render/renderer3d.h"
#include "matrix3d.h"
#include "models3d.h"

namespace artz::render {

namespace {

/** One number of an attribute, as the graphics chip would read it. */
double component(const uint8_t* at, const ModelAttribute& a, int i) {
  const bool normalized = a.normalized != 0;
  switch (a.glType()) {
    case 0x1400: {  // GL_BYTE
      int8_t v;
      std::memcpy(&v, at + i, 1);
      return normalized ? std::max(v / 127.0, -1.0) : v;
    }
    case 0x1401: {  // GL_UNSIGNED_BYTE
      uint8_t v;
      std::memcpy(&v, at + i, 1);
      return normalized ? v / 255.0 : v;
    }
    case 0x1402: {  // GL_SHORT
      int16_t v;
      std::memcpy(&v, at + i * 2, 2);
      return normalized ? std::max(v / 32767.0, -1.0) : v;
    }
    case 0x1403: {  // GL_UNSIGNED_SHORT
      uint16_t v;
      std::memcpy(&v, at + i * 2, 2);
      return normalized ? v / 65535.0 : v;
    }
    case 0x1405: {  // GL_UNSIGNED_INT
      uint32_t v;
      std::memcpy(&v, at + i * 4, 4);
      return v;
    }
    case 0x1406: {  // GL_FLOAT
      float v;
      std::memcpy(&v, at + i * 4, 4);
      return v;
    }
    default:
      return 0;
  }
}

/** An attribute of a vertex; missing numbers are 0. */
std::array<double, 4> attribute(const ModelView& view, const ModelVertexSet& set,
                                ModelAttributeUse use, uint32_t vertex) {
  std::array<double, 4> out{};
  const ModelAttribute& a = set[use];
  const uint8_t* at = view.vertices(set) + size_t{vertex} * set.stride + a.offset;
  for (int i = 0; i < a.size && i < 4; i++) out[static_cast<size_t>(i)] = component(at, a, i);
  return out;
}

uint32_t index(const ModelView& view, const ModelIndexSet& set, uint32_t i) {
  const uint8_t* at = view.indices(set) + size_t{i} * set.size;
  if (set.size == 2) {
    uint16_t v;
    std::memcpy(&v, at, 2);
    return v;
  }
  uint32_t v;
  std::memcpy(&v, at, 4);
  return v;
}

struct Ray {
  Vector3 origin, direction;
};

/** Distance along the ray to a triangle (Möller and Trumbore), or infinity. */
double meet(const Ray& ray, const Vector3& a, const Vector3& b, const Vector3& c, bool bothSides,
            bool mirrored) {
  const Vector3 ab = minus(b, a);
  const Vector3 ac = minus(c, a);
  const Vector3 p = cross(ray.direction, ac);
  const double det = dot(ab, p);
  const double none = std::numeric_limits<double>::infinity();
  // The front is where the corners go round against the clock: seen from the ray, det > 0. A
  // mirroring place turns them round.
  if (std::abs(det) < 1e-12) return none;
  if (!bothSides && ((det < 0) != mirrored)) return none;
  const double inv = 1 / det;
  const Vector3 t = minus(ray.origin, a);
  const double u = dot(t, p) * inv;
  if (u < 0 || u > 1) return none;
  const Vector3 q = cross(t, ab);
  const double v = dot(ray.direction, q) * inv;
  if (v < 0 || u + v > 1) return none;
  const double d = dot(ac, q) * inv;
  return d >= 0 ? d : none;
}

/** Whether the ray meets a box, as far as `limit`. */
bool meetsBox(const Ray& ray, const Vector3& min, const Vector3& max, double limit) {
  double near = 0, far = limit;
  for (size_t k = 0; k < 3; k++) {
    if (std::abs(ray.direction[k]) < 1e-15) {
      if (ray.origin[k] < min[k] || ray.origin[k] > max[k]) return false;
      continue;
    }
    double a = (min[k] - ray.origin[k]) / ray.direction[k];
    double b = (max[k] - ray.origin[k]) / ray.direction[k];
    if (a > b) std::swap(a, b);
    near = std::max(near, a);
    far = std::min(far, b);
    if (near > far) return false;
  }
  return true;
}

struct Box {
  Vector3 min{std::numeric_limits<double>::infinity(), std::numeric_limits<double>::infinity(),
              std::numeric_limits<double>::infinity()};
  Vector3 max{-std::numeric_limits<double>::infinity(), -std::numeric_limits<double>::infinity(),
              -std::numeric_limits<double>::infinity()};
  bool empty() const { return !(min[0] <= max[0]); }
  void add(const Vector3& p) {
    for (size_t k = 0; k < 3; k++) {
      min[k] = std::min(min[k], p[k]);
      max[k] = std::max(max[k], p[k]);
    }
  }
  /** A box around a part, in the space of `world`. */
  void add(const ModelPart& part, const Matrix4& world) {
    for (int i = 0; i < 8; i++) {
      add(place(world, {(i & 1) != 0 ? part.boxMax[0] : part.boxMin[0],
                        (i & 2) != 0 ? part.boxMax[1] : part.boxMin[1],
                        (i & 4) != 0 ? part.boxMax[2] : part.boxMin[2]}));
    }
  }
};

Matrix4 placeOf(const Node3D& n) { return compose(n.position, turn(n.rotation), n.scale); }

/** The node and those above it are shown. */
Matrix4 worldOf(const Node3D& n) {
  Matrix4 m = placeOf(n);
  for (const Node3D* p = n.parent; p != nullptr; p = p->parent) m = multiply(placeOf(*p), m);
  return m;
}

/** From the mesh to the world, per joint of a skin. */
std::vector<Matrix4> jointsOf(const ModelView& view, const ModelNode& node, const ModelPose& pose) {
  std::vector<Matrix4> out;
  if (node.skin == kModelNone) return out;
  const ModelSkin& skin = view.skins()[node.skin];
  const float* rest = view.matricesOf(skin);
  for (const uint32_t j : view.jointsOf(skin)) {
    Matrix4 m{};
    for (size_t k = 0; k < 16; k++) m[k] = rest[k];
    rest += 16;
    out.push_back(multiply(pose.worlds[j], m));
  }
  return out;
}

/** Where a vertex is in the world. */
Vector3 vertexAt(const ModelView& view, const ModelVertexSet& set, uint32_t v,
                 const Matrix4& world, const std::vector<Matrix4>& joints) {
  const auto p = attribute(view, set, ModelAttributeUse::kPosition, v);
  const Vector3 local{p[0], p[1], p[2]};
  if (joints.empty()) return place(world, local);
  const auto j = attribute(view, set, ModelAttributeUse::kJoints, v);
  const auto w = attribute(view, set, ModelAttributeUse::kWeights, v);
  Vector3 out{};
  for (size_t k = 0; k < 4; k++) {
    const size_t joint = static_cast<size_t>(j[k]);
    if (!(w[k] != 0) || joint >= joints.size()) continue;
    const Vector3 q = place(joints[joint], local);
    for (size_t r = 0; r < 3; r++) out[r] += q[r] * w[k];
  }
  return out;
}

/** The named node a part belongs to: its own name, else that of the nearest named one above. */
uint32_t namedNode(const ModelView& view, uint32_t i) {
  const ModelList<ModelNode> nodes = view.nodes();
  for (uint32_t n = i; n != kModelNone && n < nodes.size(); n = nodes[n].parent) {
    if (nodes[n].name != kModelNone) return n;
  }
  return kModelNone;
}

/** Whether model node `i` is `root` or lies below it. */
bool below(const ModelView& view, uint32_t i, uint32_t root) {
  const ModelList<ModelNode> nodes = view.nodes();
  for (uint32_t n = i; n != kModelNone && n < nodes.size(); n = nodes[n].parent) {
    if (n == root) return true;
  }
  return false;
}

}  // namespace

std::vector<Hit3D> Renderer3D::raycast(const Node3D& scene, const Vector3& origin,
                                       const Vector3& direction) const {
  const Ray ray{origin, normalized(direction)};
  std::vector<Hit3D> hits;
  ModelPose pose;
  const auto visit = [&](const auto& self, const Node3D& n, const Matrix4& above) -> void {
    if (!n.visible) return;
    const Matrix4 world = n.type == Node3DType::kScene ? above : multiply(above, placeOf(n));
    const ModelView* view = n.type == Node3DType::kModel ? model(n.model) : nullptr;
    if (view != nullptr) {
      poseModel(*view, n, world, pose);
      for (uint32_t i = 0; i < view->header().shownNodeCount; i++) {
        const ModelNode& node = view->nodes()[i];
        if (node.mesh == kModelNone || !pose.shown[i]) continue;
        const std::vector<Matrix4> joints = jointsOf(*view, node, pose);
        const bool mirrored = joints.empty() && determinant(linear(pose.worlds[i])) < 0;
        double nearest = std::numeric_limits<double>::infinity();
        for (const ModelPart& part : view->partsOf(view->meshes()[node.mesh])) {
          if (joints.empty()) {
            Box box;
            box.add(part, pose.worlds[i]);
            if (!meetsBox(ray, box.min, box.max, nearest)) continue;
          }
          const ModelVertexSet& set = view->vertexSets()[part.vertexSet];
          const ModelIndexSet& indices = view->indexSets()[part.indexSet];
          const bool bothSides = view->materials()[part.material].doubleSided != 0;
          for (uint32_t t = 0; t + 2 < indices.count; t += 3) {
            Vector3 corner[3];
            bool inside = true;
            for (uint32_t k = 0; k < 3; k++) {
              const uint32_t v = index(*view, indices, t + k);
              if (v >= set.count) inside = false;
              if (inside) corner[k] = vertexAt(*view, set, v, pose.worlds[i], joints);
            }
            if (!inside) continue;
            nearest = std::min(nearest,
                               meet(ray, corner[0], corner[1], corner[2], bothSides, mirrored));
          }
        }
        if (nearest == std::numeric_limits<double>::infinity()) continue;
        const uint32_t named = namedNode(*view, i);
        const auto same = std::find_if(hits.begin(), hits.end(), [&](const Hit3D& h) {
          return h.node == &n && h.part == named;
        });
        if (same == hits.end()) {
          hits.push_back({&n, named, nearest});
        } else {
          same->distance = std::min(same->distance, nearest);
        }
      }
    }
    for (const auto& child : n.children) self(self, *child, world);
  };
  visit(visit, scene, identity4());
  std::stable_sort(hits.begin(), hits.end(),
                   [](const Hit3D& a, const Hit3D& b) { return a.distance < b.distance; });
  return hits;
}

void Renderer3D::bounds(const Node3D& node, uint32_t part, Vector3& min, Vector3& max) const {
  Box box;
  ModelPose pose;
  const Matrix4 at = node.type == Node3DType::kScene ? identity4() : worldOf(node);
  const auto visit = [&](const auto& self, const Node3D& n, const Matrix4& world) -> void {
    if (!n.visible) return;
    const ModelView* view = n.type == Node3DType::kModel ? model(n.model) : nullptr;
    if (view != nullptr) {
      poseModel(*view, n, world, pose);
      for (uint32_t i = 0; i < view->header().shownNodeCount; i++) {
        const ModelNode& m = view->nodes()[i];
        if (m.mesh == kModelNone || !pose.shown[i]) continue;
        if (&n == &node && part != kModelNone && !below(*view, i, part)) continue;
        for (const ModelPart& p : view->partsOf(view->meshes()[m.mesh])) box.add(p, pose.worlds[i]);
      }
    }
    if (&n == &node && part != kModelNone) return;
    for (const auto& child : n.children) self(self, *child, multiply(world, placeOf(*child)));
  };
  visit(visit, node, at);
  if (box.empty()) {
    Vector3 where = origin(at);
    const ModelView* view = node.type == Node3DType::kModel ? model(node.model) : nullptr;
    if (view != nullptr && part != kModelNone && part < view->nodes().size()) {
      poseModel(*view, node, at, pose);
      where = origin(pose.worlds[part]);
    }
    min = max = where;
    return;
  }
  min = box.min;
  max = box.max;
}

}  // namespace artz::render
