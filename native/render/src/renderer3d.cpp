#include "artz/render/renderer3d.h"

#include <algorithm>
#include <cmath>
#include <map>
#include <string>

#include "dfg_table.h"
#include "artz/environment.h"
#include "models3d.h"
#include "pictures.h"
#include "shaders2d.h"
#include "shaders3d.h"

namespace artz::render {

namespace {

constexpr int kSamples = 4;
constexpr int kBloomLevels = 5;
/** Texture units: reflection table, environment, shadow map, joints, then the maps of a material. */
constexpr GLenum kFirstMap = 4;
constexpr size_t kMaps = static_cast<size_t>(ModelTextureUse::kCount);
/**
 * Point and spot lights (05 § 5.12): one of intensity 1 lights a surface 3 m away like a
 * directional light of intensity 1.
 */
constexpr double kLampDistance = 3;
/** Joints in a row of their texture. */
constexpr int kJointsPerRow = 256;

float f(double v) { return static_cast<float>(v); }

struct Program {
  GLuint id = 0;
  GLint projection, modelView, normalMatrix, firstJoint, shadowMatrix, shadowNormalBias;
  GLint color, emissive, material, specular, normalScale, occlusion, alphaTest, mapX, mapY;
  GLint view, ambient, parallel, lightCount, lights;
  GLint rotation, intensity, levels, shadowBias, shadowTexel;
};

struct GpuEnvironment {
  GLuint levels = 0, background = 0;
  int levelCount = 0;
};

/** One part of a model to draw. */
struct Item {
  const GpuModel* model;
  /** The number of the model: the same order on every computer. */
  uint32_t number;
  uint32_t part;
  MaterialLook surface;
  Matrix4 world;
  /** With a skin: its first joint in the texture, else -1. */
  int firstJoint;
  float order;
  /** How far away its middle is. */
  double depth;
  bool casts, receives;
};

/** What a view looks like at a moment. */
struct Frame {
  Matrix4 projection, camera, view;
  bool parallel = false;
  std::vector<Item> solid, seeThrough;
  std::array<float, 3> ambient{};
  /** Four times four numbers per lamp, as the shader wants them. */
  std::vector<float> lights;
  const GpuEnvironment* environment = nullptr;
  double environmentIntensity = 1;
  Matrix3 environmentRotation{1, 0, 0, 0, 1, 0, 0, 0, 1};
  const Node3D* sun = nullptr;
  Matrix4 sunWorld{};
  /** From the world to the shadow map, and the same for a place seen from the camera. */
  Matrix4 sunView{}, sunProjection{}, shadowFromCamera{};
  int shadowSize = 0;
  double darkness = 0;
  std::vector<Matrix4> joints;
};

struct Target3D {
  GLuint texture = 0, framebuffer = 0;
  int width = 0, height = 0;
};

}  // namespace

// -------------------------------------------------------------------- scene

Node3D& Node3D::add(std::unique_ptr<Node3D> child) {
  child->parent = this;
  children.push_back(std::move(child));
  touch();
  return *children.back();
}

void Node3D::touch() {
  Node3D* n = this;
  while (n->parent != nullptr) n = n->parent;
  n->changed = true;
}

/** What a view draws into. */
struct View3D::Targets {
  double aspect = 0;
  explicit Targets(const Gl& g) : gl(g) {}
  ~Targets() { clear(); }
  Targets(const Targets&) = delete;
  Targets& operator=(const Targets&) = delete;

  void clear() {
    for (GLuint* b : {&color, &depth}) {
      if (*b != 0) gl.DeleteRenderbuffers(1, b);
      *b = 0;
    }
    if (samples != 0) gl.DeleteFramebuffers(1, &samples);
    samples = 0;
    for (Target3D* s : {&light, &picture, &bright}) drop(*s);
    for (auto& level : blurs) {
      for (Target3D& s : level) drop(s);
    }
  }
  void drop(Target3D& s) {
    if (s.texture != 0) gl.DeleteTextures(1, &s.texture);
    if (s.framebuffer != 0) gl.DeleteFramebuffers(1, &s.framebuffer);
    s = {};
  }

  const Gl& gl;
  int width = 0, height = 0;
  bool antialias = false;
  /** With soft edges: several samples per pixel. */
  GLuint samples = 0, color = 0, depth = 0;
  /** The light of the scene, and the finished picture. */
  Target3D light, picture;
  Target3D bright;
  std::array<std::array<Target3D, 2>, kBloomLevels> blurs{};
};

// -------------------------------------------------------------------- renderer

struct Renderer3D::Impl {
  const Gl& gl;
  FrameStats3D stats;
  std::map<unsigned, Program> programs;
  GLuint catcherProgram = 0, lineProgram = 0, backgroundProgram = 0, outputProgram = 0;
  GLuint brightProgram = 0, bloomBlurProgram = 0, bloomSumProgram = 0;
  GLuint reflection = 0, emptyArray = 0, jointTexture = 0;
  int jointRows = 0;
  GLuint gridArray = 0, gridBuffer = 0, axesArray = 0, axesBuffer = 0;
  GLsizei gridCount = 0, axesCount = 0;
  GLuint shadowMap = 0, shadowTarget = 0;
  int shadowSize = 0;
  std::map<unsigned, GLuint> samplers;
  std::vector<std::unique_ptr<GpuModel>> models;
  std::vector<GpuEnvironment> environments;
  PictureStore colorMaps;
  /** Stored light, and what `mixLight` made of it. */
  std::vector<GLuint> lights;
  std::vector<Target3D> lightMaps;
  GLuint lightProgram = 0;
  bool floatTargets = false;

  explicit Impl(const Gl& g) : gl(g), colorMaps(g) {}

  ~Impl() {
    for (const auto& [key, p] : programs) gl.DeleteProgram(p.id);
    for (const GLuint p : {catcherProgram, lineProgram, backgroundProgram, outputProgram,
                           brightProgram, bloomBlurProgram, bloomSumProgram}) {
      if (p != 0) gl.DeleteProgram(p);
    }
    for (const auto& [key, s] : samplers) gl.DeleteSamplers(1, &s);
    for (const GpuEnvironment& e : environments) drop(e);
    if (lightProgram != 0) gl.DeleteProgram(lightProgram);
    for (const GLuint& t : lights) {
      if (t != 0) gl.DeleteTextures(1, &t);
    }
    for (Target3D& t : lightMaps) dropLightMap(t);
    for (const GLuint& t : {reflection, jointTexture, shadowMap}) {
      if (t != 0) gl.DeleteTextures(1, &t);
    }
    for (const GLuint& a : {emptyArray, gridArray, axesArray}) {
      if (a != 0) gl.DeleteVertexArrays(1, &a);
    }
    for (const GLuint& b : {gridBuffer, axesBuffer}) {
      if (b != 0) gl.DeleteBuffers(1, &b);
    }
    if (shadowTarget != 0) gl.DeleteFramebuffers(1, &shadowTarget);
  }

  bool init(std::string& error) {
    char log[2048] = "";
    const auto link = [&](GLuint& to, const char* vertex, const char* fragment) {
      to = linkProgram(gl, vertex, fragment, log, sizeof log);
      if (to == 0) error += log;
      return to != 0;
    };
    if (!link(catcherProgram, shaders::kCatcherVertex, shaders::kCatcherFragment) ||
        !link(lineProgram, shaders::kLineVertex, shaders::kLineFragment) ||
        !link(backgroundProgram, shaders::kBackgroundVertex, shaders::kBackgroundFragment) ||
        !link(outputProgram, shaders::kPassVertex, shaders::kOutputFragment) ||
        !link(brightProgram, shaders::kPassVertex, shaders::kBrightFragment) ||
        !link(bloomBlurProgram, shaders::kPassVertex, shaders::kBloomBlurFragment) ||
        !link(bloomSumProgram, shaders::kPassVertex, shaders::kBloomSumFragment)) {
      return false;
    }
    floatTargets =
        gl.hasExtension("GL_EXT_color_buffer_float") || gl.hasExtension("EXT_color_buffer_float") ||
        gl.hasExtension("GL_EXT_color_buffer_half_float") ||
        gl.hasExtension("EXT_color_buffer_half_float");
    gl.GenVertexArrays(1, &emptyArray);
    gl.GenTextures(1, &reflection);
    bind(0, GL_TEXTURE_2D, reflection);
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 1);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RG16F, 16, 16);
    gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 16, 16, GL_RG, GL_HALF_FLOAT, kDfgTable);
    sampling(GL_TEXTURE_2D, GL_LINEAR);
    return true;
  }

  GLint at(GLuint program, const char* name) const { return gl.GetUniformLocation(program, name); }

  void bind(GLenum unit, GLenum kind, GLuint texture) {
    gl.ActiveTexture(GL_TEXTURE0 + unit);
    gl.BindTexture(kind, texture);
  }

  void sampling(GLenum target, GLint minify) {
    gl.TexParameteri(target, GL_TEXTURE_MIN_FILTER, minify);
    gl.TexParameteri(target, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    gl.TexParameteri(target, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    gl.TexParameteri(target, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  }

  void matrix(GLint where, const Matrix4& m) {
    gl.UniformMatrix4fv(where, 1, GL_FALSE, floats(m).data());
  }
  void matrix(GLint where, const Matrix3& m) {
    std::array<float, 9> v{};
    std::transform(m.begin(), m.end(), v.begin(), f);
    gl.UniformMatrix3fv(where, 1, GL_FALSE, v.data());
  }

  // ------------------------------------------------------------------ environments

  void drop(const GpuEnvironment& e) {
    if (e.levels != 0) gl.DeleteTextures(1, &e.levels);
    if (e.background != 0) gl.DeleteTextures(1, &e.background);
  }

  GLuint cube(const uint8_t* const* levels, int count, int side) {
    GLuint t = 0;
    gl.GenTextures(1, &t);
    bind(0, GL_TEXTURE_CUBE_MAP, t);
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
    gl.TexStorage2D(GL_TEXTURE_CUBE_MAP, count, GL_RGB9_E5, side, side);
    for (int l = 0; l < count; l++) {
      const int s = side >> l;
      for (GLenum face = 0; face < 6; face++) {
        gl.TexSubImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X + face, l, 0, 0, s, s, GL_RGB,
                         GL_UNSIGNED_INT_5_9_9_9_REV,
                         levels[l] + size_t{face} * static_cast<size_t>(s) * static_cast<size_t>(s) * 4);
      }
    }
    sampling(GL_TEXTURE_CUBE_MAP, count > 1 ? GL_LINEAR_MIPMAP_LINEAR : GL_LINEAR);
    return t;
  }

  uint32_t addEnvironment(const SectionBytes& light) {
    Environment e;
    if (readEnvironment(light.bytes, light.size, e) != EnvironmentLoad::kOk) return 0;
    GpuEnvironment out;
    out.levelCount = static_cast<int>(e.levelCount);
    out.levels = cube(e.levels, out.levelCount, static_cast<int>(e.side));
    if (e.background != nullptr) {
      out.background = cube(&e.background, 1, static_cast<int>(e.backgroundSide));
    }
    environments.push_back(out);
    return static_cast<uint32_t>(environments.size());
  }

  // ------------------------------------------------------------------ stored light

  void dropLightMap(Target3D& t) {
    if (t.texture != 0) gl.DeleteTextures(1, &t.texture);
    if (t.framebuffer != 0) gl.DeleteFramebuffers(1, &t.framebuffer);
    t = {};
  }

  /** A free place in a list whose numbers start at 1. */
  template <class T, class Free>
  static uint32_t keep(std::vector<T>& list, T value, Free free) {
    const auto it = std::find_if(list.begin(), list.end(), free);
    if (it != list.end()) {
      *it = value;
      return static_cast<uint32_t>(it - list.begin()) + 1;
    }
    list.push_back(value);
    return static_cast<uint32_t>(list.size());
  }

  bool fits(int w, int h) const {
    GLint most = 0;
    gl.GetIntegerv(GL_MAX_TEXTURE_SIZE, &most);
    return w > 0 && h > 0 && w <= most && h <= most;
  }

  uint32_t addLight(int w, int h, const uint8_t* rgba) {
    if (rgba == nullptr || !fits(w, h)) return 0;
    GLuint t = 0;
    gl.GenTextures(1, &t);
    bind(0, GL_TEXTURE_2D, t);
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_SRGB8_ALPHA8, w, h);
    gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, w, h, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    sampling(GL_TEXTURE_2D, GL_LINEAR);
    return keep(lights, t, [](GLuint x) { return x == 0; });
  }

  uint32_t mixLight(uint32_t map, int w, int h, const std::vector<LightLayer>& layers) {
    if (!fits(w, h)) return 0;
    if (lightProgram == 0) {
      char log[2048] = "";
      lightProgram = linkProgram(gl, shaders::kPassVertex, shaders::kLightLayerFragment, log,
                                 sizeof log);
      if (lightProgram == 0) return 0;
    }
    if (map > lightMaps.size() || (map > 0 && lightMaps[map - 1].texture == 0)) map = 0;
    if (map > 0 && (lightMaps[map - 1].width != w || lightMaps[map - 1].height != h)) {
      dropLightMap(lightMaps[map - 1]);
    }
    if (map == 0 || lightMaps[map - 1].texture == 0) {
      Target3D t{0, 0, w, h};
      int levels = 1;
      while ((std::max(w, h) >> levels) != 0) levels++;
      gl.GenTextures(1, &t.texture);
      bind(0, GL_TEXTURE_2D, t.texture);
      // Bright light lines and dark corners at once: 8 bits would show steps in the dark.
      gl.TexStorage2D(GL_TEXTURE_2D, levels, floatTargets ? GL_R11F_G11F_B10F : GL_SRGB8_ALPHA8, w,
                      h);
      sampling(GL_TEXTURE_2D, GL_LINEAR_MIPMAP_LINEAR);
      gl.GenFramebuffers(1, &t.framebuffer);
      gl.BindFramebuffer(GL_FRAMEBUFFER, t.framebuffer);
      gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, t.texture, 0);
      if (map > 0) lightMaps[map - 1] = t;
      else map = keep(lightMaps, t, [](const Target3D& x) { return x.texture == 0; });
    }
    const Target3D& t = lightMaps[map - 1];
    gl.Disable(GL_SCISSOR_TEST);
    gl.Disable(GL_DEPTH_TEST);
    gl.Disable(GL_CULL_FACE);
    gl.ColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
    gl.BindFramebuffer(GL_FRAMEBUFFER, t.framebuffer);
    gl.ClearColor(0, 0, 0, 1);
    gl.Clear(GL_COLOR_BUFFER_BIT);
    gl.Enable(GL_BLEND);
    gl.BlendFunc(GL_ONE, GL_ONE);
    gl.UseProgram(lightProgram);
    gl.Uniform1i(at(lightProgram, "uTexture"), 0);
    const GLint color = at(lightProgram, "uColor");
    for (const LightLayer& l : layers) {
      if (l.light == 0 || l.light > lights.size() || lights[l.light - 1] == 0) continue;
      gl.Uniform3f(color, l.color[0], l.color[1], l.color[2]);
      bind(0, GL_TEXTURE_2D, lights[l.light - 1]);
      pass(lightProgram, t);
    }
    gl.Disable(GL_BLEND);
    bind(0, GL_TEXTURE_2D, t.texture);
    gl.GenerateMipmap(GL_TEXTURE_2D);
    gl.BindFramebuffer(GL_FRAMEBUFFER, 0);
    return map;
  }

  // ------------------------------------------------------------------ programs

  const Program* program(unsigned key) {
    const auto found = programs.find(key);
    if (found != programs.end()) return found->second.id != 0 ? &found->second : nullptr;
    std::string head = "#version 300 es\nprecision highp float;\nprecision highp int;\n";
    head += "#define MOST_LIGHTS " + std::to_string(shaders::kMostLights) + "\n";
    for (size_t i = 0; i < std::size(shaders::kSurfaceSwitchNames); i++) {
      if ((key & (1u << i)) != 0) {
        head += std::string("#define ") + shaders::kSurfaceSwitchNames[i] + "\n";
      }
    }
    char log[2048] = "";
    Program p{};
    p.id = linkProgram(gl, (head + shaders::kSurfaceVertex).c_str(),
                       (head + shaders::kSurfaceFragment).c_str(), log, sizeof log);
    stats.programs++;
    if (p.id != 0) {
      const auto u = [&](const char* name) { return at(p.id, name); };
      p.projection = u("uProjection");
      p.modelView = u("uModelView");
      p.normalMatrix = u("uNormalMatrix");
      p.firstJoint = u("uFirstJoint");
      p.shadowMatrix = u("uShadowMatrix");
      p.shadowNormalBias = u("uShadowNormalBias");
      p.color = u("uColor");
      p.emissive = u("uEmissive");
      p.material = u("uMaterial");
      p.specular = u("uSpecular");
      p.normalScale = u("uNormalScale");
      p.occlusion = u("uOcclusion");
      p.alphaTest = u("uAlphaTest");
      p.mapX = u("uMapX");
      p.mapY = u("uMapY");
      p.view = u("uView");
      p.ambient = u("uAmbient");
      p.parallel = u("uParallel");
      p.lightCount = u("uLightCount");
      p.lights = u("uLights");
      p.rotation = u("uEnvironmentRotation");
      p.intensity = u("uEnvironmentIntensity");
      p.levels = u("uEnvironmentLevels");
      p.shadowBias = u("uShadowBias");
      p.shadowTexel = u("uShadowTexel");
      gl.UseProgram(p.id);
      gl.Uniform1i(u("uReflection"), 0);
      gl.Uniform1i(u("uEnvironment"), 1);
      gl.Uniform1i(u("uShadowMap"), 2);
      gl.Uniform1i(u("uJoints"), 3);
      for (size_t i = 0; i < kMaps; i++) {
        const std::string name = "uMap" + std::to_string(i);
        gl.Uniform1i(u(name.c_str()), static_cast<GLint>(kFirstMap + i));
      }
    } else {
      failure = log;
    }
    programs.emplace(key, p);
    return program(key);
  }
  /** Why the last program could not be made. */
  std::string failure;

  // ------------------------------------------------------------------ the scene at a moment

  /** Walks over everything that can be seen. */
  void collect(const Node3D& n, const Matrix4& above, const View3D& view, Frame& out,
               ModelPose& pose, std::vector<MaterialLook>& surfaces) {
    const bool isView = &n == view.camera;
    if (!n.visible && !isView) {
      // A hidden camera, or one in a hidden group, still shows the scene.
      if (view.camera != nullptr) findCamera(n, above, view, out);
      return;
    }
    const Matrix4 world = n.type == Node3DType::kScene
                              ? above
                              : multiply(above, compose(n.position, turn(n.rotation), n.scale));
    switch (n.type) {
      case Node3DType::kModel:
        if (n.model > 0 && n.model <= models.size() && models[n.model - 1] != nullptr) {
          addModel(*models[n.model - 1], n, world, out, pose, surfaces);
        }
        break;
      case Node3DType::kLight:
        addLight(n, world, out);
        break;
      case Node3DType::kCamera:
        if (isView) out.camera = cameraPlace(n, above, world);
        break;
      default:
        break;
    }
    for (const auto& child : n.children) collect(*child, world, view, out, pose, surfaces);
  }

  static void findCamera(const Node3D& n, const Matrix4& above, const View3D& view, Frame& out) {
    const Matrix4 world = multiply(above, compose(n.position, turn(n.rotation), n.scale));
    if (&n == view.camera) out.camera = cameraPlace(n, above, world);
    for (const auto& child : n.children) findCamera(*child, world, view, out);
  }

  /** The place of a camera, without any scaling of the groups above. */
  static Matrix4 cameraPlace(const Node3D& n, const Matrix4& above, Matrix4 world) {
    if (n.target) return looking(origin(world), place(above, *n.target));
    const double mirror = determinant(linear(world)) < 0 ? -1 : 1;
    for (size_t c = 0; c < 3; c++) {
      const Vector3 axis = normalized({world[c * 4], world[c * 4 + 1], world[c * 4 + 2]});
      for (size_t r = 0; r < 3; r++) world[c * 4 + r] = axis[r] * (c == 0 ? mirror : 1);
    }
    return world;
  }

  static void addLight(const Node3D& n, const Matrix4& world, Frame& out) {
    const double intensity = std::max(0.0, n.intensity);
    const double k = n.light == LightKind::kPoint || n.light == LightKind::kSpot
                         ? intensity * kLampDistance * kLampDistance
                         : intensity;
    const float color[3] = {toLight(n.color.r) * f(k), toLight(n.color.g) * f(k),
                            toLight(n.color.b) * f(k)};
    if (n.light == LightKind::kAmbient) {
      for (size_t i = 0; i < 3; i++) out.ambient[i] += color[i];
      return;
    }
    const bool directional = n.light == LightKind::kDirectional;
    const bool casts = directional && n.castShadow && out.sun == nullptr;
    if (casts) {
      out.sun = &n;
      out.sunWorld = world;
    }
    if (out.lights.size() >= static_cast<size_t>(shaders::kMostLights) * 16) return;
    // Places and directions are still those of the world: the camera may come later.
    const Vector3 from = origin(world);
    const Vector3 toIt = normalized(minus(from, place(world, {0, 0, -1})));
    const double half = std::clamp(n.spotAngle / 2, 0.0, 90.0);
    const bool spot = n.light == LightKind::kSpot;
    const float values[16] = {f(from[0]),
                              f(from[1]),
                              f(from[2]),
                              directional ? 0.0f : 1.0f,
                              f(toIt[0]),
                              f(toIt[1]),
                              f(toIt[2]),
                              f(std::max(0.0, n.range)),
                              color[0],
                              color[1],
                              color[2],
                              spot ? f(math::cosDegrees(half)) : -2.0f,
                              f(math::cosDegrees(half * (1 - std::clamp(n.penumbra, 0.0, 1.0)))),
                              casts ? 1.0f : 0.0f,
                              0,
                              0};
    out.lights.insert(out.lights.end(), std::begin(values), std::end(values));
  }

  static void addModel(const GpuModel& model, const Node3D& n, const Matrix4& world, Frame& out,
                       ModelPose& pose, std::vector<MaterialLook>& surfaces) {
    const ModelView& view = model.view;
    poseModel(view, n, world, pose);
    dressModel(view, n, surfaces);
    for (uint32_t i = 0; i < view.header().shownNodeCount; i++) {
      const ModelNode& node = view.nodes()[i];
      if (node.mesh == kModelNone || !pose.shown[i]) continue;
      int firstJoint = -1;
      if (node.skin != kModelNone) {
        firstJoint = static_cast<int>(out.joints.size());
        const ModelSkin& skin = view.skins()[node.skin];
        const float* rest = view.matricesOf(skin);
        for (const uint32_t j : view.jointsOf(skin)) {
          Matrix4 m{};
          for (size_t k = 0; k < 16; k++) m[k] = rest[k];
          rest += 16;
          out.joints.push_back(multiply(pose.worlds[j], m));
        }
      }
      const ModelMesh& mesh = view.meshes()[node.mesh];
      for (uint32_t k = mesh.firstPart; k < mesh.firstPart + mesh.partCount; k++) {
        const ModelMaterial& material = view.materials()[view.parts()[k].material];
        // What takes no part in lighting neither casts nor receives shadows.
        const bool lit = material.unlit == 0;
        const MaterialLook& s = surfaces[view.parts()[k].material];
        (s.seeThrough ? out.seeThrough : out.solid)
            .push_back({&model, n.model, k, s, pose.worlds[i], firstJoint, node.drawOrder, 0,
                        n.castShadow && lit, n.receiveShadow && lit});
      }
    }
  }

  static Box3 boxOf(const Item& item) {
    const ModelPart& p = item.model->view.parts()[item.part];
    Box3 box;
    box.add({p.boxMin[0], p.boxMin[1], p.boxMin[2]});
    box.add({p.boxMax[0], p.boxMax[1], p.boxMax[2]});
    return box;
  }

  Frame look(const View3D& view, double aspect) {
    Frame out;
    const Node3D& scene = *view.scene;
    FreeCamera free = view.freeCamera.value_or(FreeCamera{});
    out.camera = looking(free.position, free.target);
    ModelPose pose;
    std::vector<MaterialLook> surfaces;
    const bool own = view.camera != nullptr && !view.freeCamera;
    View3D through = {};
    through.camera = own ? view.camera : nullptr;
    collect(scene, identity4(), through, out, pose, surfaces);
    if (own) {
      free.fov = view.camera->fov;
      free.near = view.camera->near;
      free.far = view.camera->far;
      free.orthoHeight = view.camera->orthographic ? view.camera->orthoHeight : 0;
    }
    const double near = own ? std::max(1e-6, free.near) : free.near;
    const double far = own ? std::max(near * 1.0001, free.far) : free.far;
    out.parallel = own ? view.camera->orthographic : free.orthoHeight > 0;
    if (out.parallel) {
      const double half = free.orthoHeight / 2;
      out.projection = orthographic(-half * aspect, half * aspect, -half, half, near, far);
    } else {
      out.projection = perspective(std::clamp(free.fov, 1.0, 179.0), aspect, near, far);
    }
    out.view = inverse(out.camera);

    for (size_t i = 0; i < out.lights.size(); i += 16) {
      float* l = &out.lights[i];
      const Vector3 p = place(out.view, {l[0], l[1], l[2]});
      const Vector3 d = direction(out.view, {l[4], l[5], l[6]});
      for (size_t k = 0; k < 3; k++) {
        l[k] = f(p[k]);
        l[4 + k] = f(d[k]);
      }
    }

    if (scene.environment > 0 && scene.environment <= environments.size() &&
        environments[scene.environment - 1].levels != 0) {
      out.environment = &environments[scene.environment - 1];
      out.environmentIntensity = scene.environmentIntensity;
      const double c = math::cosDegrees(scene.environmentRotation);
      const double s = math::sinDegrees(scene.environmentRotation);
      // From the world back to the surroundings as they are in the file.
      out.environmentRotation = {c, 0, s, 0, 1, 0, -s, 0, c};
    }
    const Matrix4 seen = multiply(out.projection, out.view);
    for (auto* list : {&out.solid, &out.seeThrough}) {
      for (Item& item : *list) {
        const Box3 box = boxOf(item);
        const Vector3 middle = place(
            item.world, {(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2,
                         (box.min[2] + box.max[2]) / 2});
        item.depth = place(seen, middle)[2];
      }
    }
    // Solid parts by material, so that little changes between them; see-through ones from far to
    // near. An order of their own comes first.
    std::stable_sort(out.solid.begin(), out.solid.end(), [](const Item& a, const Item& b) {
      if (a.order != b.order) return a.order < b.order;
      if (a.number != b.number) return a.number < b.number;
      const uint32_t ma = a.model->view.parts()[a.part].material;
      const uint32_t mb = b.model->view.parts()[b.part].material;
      return ma != mb ? ma < mb : a.depth < b.depth;
    });
    std::stable_sort(out.seeThrough.begin(), out.seeThrough.end(),
                     [](const Item& a, const Item& b) {
                       return a.order != b.order ? a.order < b.order : a.depth > b.depth;
                     });
    out.darkness = out.sun != nullptr ? std::clamp(scene.shadowCatcher, 0.0, 1.0) : 0;
    if (out.sun != nullptr) fitShadow(out);
    return out;
  }

  /**
   * Places the camera of the shadow map: across what casts shadows (or a square of a given size
   * around the light), deep enough for what they fall on.
   */
  static void fitShadow(Frame& out) {
    const Node3D& sun = *out.sun;
    const Vector3 from = origin(out.sunWorld);
    const Vector3 to = place(out.sunWorld, {0, 0, -1});
    const Matrix4 camera = looking(from, to);
    const Vector3 along = normalized(minus(to, from));
    out.sunView = inverse(camera);
    Box3 casters, receivers;
    for (const auto* list : {&out.solid, &out.seeThrough}) {
      for (const Item& item : *list) {
        if (!item.casts && !item.receives) continue;
        const Box3 box = boxOf(item).moved(item.world);
        for (size_t i = 0; i < 8; i++) {
          const Vector3 p = box.corner(i);
          (item.casts ? casters : receivers).add(place(out.sunView, p));
          // The ground takes the shadow where the light goes on to y = 0.
          if (item.casts && out.darkness > 0 && along[1] < -1e-6 && p[1] > 0) {
            const double k = -p[1] / along[1];
            receivers.add(place(out.sunView,
                                {p[0] + along[0] * k, p[1] + along[1] * k, p[2] + along[2] * k}));
          }
        }
      }
    }
    double x0 = -5, x1 = 5, y0 = -5, y1 = 5, near = 0.5, far = 500;
    if (!casters.empty()) {
      double z0 = casters.min[2];
      double z1 = casters.max[2];
      if (!receivers.empty()) {
        z0 = std::min(z0, receivers.min[2]);
        z1 = std::max(z1, receivers.max[2]);
      }
      if (sun.shadowExtent > 0) {
        x0 = y0 = -sun.shadowExtent / 2;
        x1 = y1 = sun.shadowExtent / 2;
      } else {
        const double m = std::max(casters.max[0] - casters.min[0],
                                  casters.max[1] - casters.min[1]) * 0.02 + 1e-3;
        x0 = casters.min[0] - m;
        x1 = casters.max[0] + m;
        y0 = casters.min[1] - m;
        y1 = casters.max[1] + m;
      }
      const double dz = (z1 - z0) * 0.01 + 0.01;
      near = -(z1 + dz);
      far = -(z0 - dz);
    }
    out.sunProjection = orthographic(x0, x1, y0, y1, near, far);
    const Matrix4 toTexture{0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1};
    out.shadowFromCamera = multiply(
        multiply(toTexture, out.sunProjection), multiply(out.sunView, out.camera));
    const int wanted = std::clamp(sun.shadowMapSize, 256, 4096);
    out.shadowSize = 256;
    while (out.shadowSize * 2 <= wanted) out.shadowSize *= 2;
  }

  // ------------------------------------------------------------------ targets

  Target3D surface(GLenum format, int w, int h) {
    Target3D s{0, 0, w, h};
    gl.GenTextures(1, &s.texture);
    bind(0, GL_TEXTURE_2D, s.texture);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, format, w, h);
    sampling(GL_TEXTURE_2D, GL_LINEAR);
    gl.GenFramebuffers(1, &s.framebuffer);
    gl.BindFramebuffer(GL_FRAMEBUFFER, s.framebuffer);
    gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, s.texture, 0);
    return s;
  }

  /** True if the targets are new ones. */
  bool ensureTargets(View3D& view, int w, int h) {
    if (view.targets == nullptr) view.targets = std::make_shared<View3D::Targets>(gl);
    View3D::Targets& t = *view.targets;
    if (t.width == w && t.height == h && t.antialias == view.antialias) return false;
    t.clear();
    t.width = w;
    t.height = h;
    t.antialias = view.antialias;
    const GLenum format = floatTargets ? GL_RGBA16F : GL_RGBA8;
    t.light = surface(format, w, h);
    t.picture = surface(GL_RGBA8, w, h);
    gl.GenRenderbuffers(1, &t.depth);
    gl.BindRenderbuffer(GL_RENDERBUFFER, t.depth);
    if (!view.antialias) {
      gl.RenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, w, h);
      gl.BindFramebuffer(GL_FRAMEBUFFER, t.light.framebuffer);
      gl.FramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, t.depth);
      return true;
    }
    gl.RenderbufferStorageMultisample(GL_RENDERBUFFER, kSamples, GL_DEPTH_COMPONENT24, w, h);
    gl.GenRenderbuffers(1, &t.color);
    gl.BindRenderbuffer(GL_RENDERBUFFER, t.color);
    gl.RenderbufferStorageMultisample(GL_RENDERBUFFER, kSamples, format, w, h);
    gl.GenFramebuffers(1, &t.samples);
    gl.BindFramebuffer(GL_FRAMEBUFFER, t.samples);
    gl.FramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER, t.color);
    gl.FramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, t.depth);
    return true;
  }

  void ensureShadowMap(int size) {
    if (shadowSize == size) return;
    shadowSize = size;
    if (shadowMap != 0) gl.DeleteTextures(1, &shadowMap);
    if (shadowTarget == 0) gl.GenFramebuffers(1, &shadowTarget);
    gl.GenTextures(1, &shadowMap);
    bind(2, GL_TEXTURE_2D, shadowMap);
    gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_DEPTH_COMPONENT24, size, size);
    sampling(GL_TEXTURE_2D, GL_LINEAR);
    gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_MODE, GL_COMPARE_REF_TO_TEXTURE);
    gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
    gl.BindFramebuffer(GL_FRAMEBUFFER, shadowTarget);
    gl.FramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, shadowMap, 0);
  }

  /** All joints, as they are seen through `view`. */
  void uploadJoints(const std::vector<Matrix4>& joints, const Matrix4& view) {
    if (joints.empty()) return;
    const int rows = (static_cast<int>(joints.size()) + kJointsPerRow - 1) / kJointsPerRow;
    std::vector<float> texels(static_cast<size_t>(rows) * kJointsPerRow * 16);
    for (size_t i = 0; i < joints.size(); i++) {
      const auto m = floats(multiply(view, joints[i]));
      std::copy(m.begin(), m.end(), texels.begin() + static_cast<std::ptrdiff_t>(i * 16));
    }
    if (rows > jointRows) {
      if (jointTexture != 0) gl.DeleteTextures(1, &jointTexture);
      gl.GenTextures(1, &jointTexture);
      bind(3, GL_TEXTURE_2D, jointTexture);
      gl.TexStorage2D(GL_TEXTURE_2D, 1, GL_RGBA32F, kJointsPerRow * 4, rows);
      gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
      gl.TexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
      jointRows = rows;
    }
    bind(3, GL_TEXTURE_2D, jointTexture);
    gl.PixelStorei(GL_UNPACK_ALIGNMENT, 4);
    gl.TexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, kJointsPerRow * 4, rows, GL_RGBA, GL_FLOAT,
                     texels.data());
  }

  // ------------------------------------------------------------------ parts

  /** The switches of the shader for a part. */
  static unsigned switches(const Item& item, const Frame& frame, bool depthOnly) {
    const ModelView& view = item.model->view;
    const ModelPart& part = view.parts()[item.part];
    const ModelMaterial& m = view.materials()[part.material];
    const ModelVertexSet& set = view.vertexSets()[part.vertexSet];
    const MaterialLook& s = item.surface;
    const bool colorMap = s.colorMap != 0 || m.textures[0] != kModelNone;
    unsigned key = item.firstJoint >= 0 ? shaders::kSkin : 0;
    if (s.alphaTest > 0) key |= shaders::kAlphaTest;
    if (depthOnly) {
      if (s.alphaTest > 0 && colorMap) key |= shaders::kMap;
      return key | shaders::kDepthOnly;
    }
    if (colorMap) key |= shaders::kMap;
    if (set[ModelAttributeUse::kColor].size != 0) key |= shaders::kVertexColor;
    if (!s.seeThrough && !s.window) key |= shaders::kSolid;
    if (m.unlit != 0) return key | shaders::kUnlit;
    const bool coat = m.clearcoat > 0;
    for (size_t i = 1; i < kMaps; i++) {
      if (m.textures[i] == kModelNone) continue;
      const auto use = static_cast<ModelTextureUse>(i);
      if (!coat && (use == ModelTextureUse::kClearcoat ||
                    use == ModelTextureUse::kClearcoatRoughness ||
                    use == ModelTextureUse::kClearcoatNormal)) {
        continue;
      }
      key |= shaders::kMap << i;
    }
    if (coat) key |= shaders::kClearcoat;
    if (m.doubleSided != 0) key |= shaders::kDoubleSided;
    if (set[ModelAttributeUse::kTangent].size != 0) key |= shaders::kTangents;
    if (!frame.lights.empty()) key |= shaders::kLights;
    if (frame.sun != nullptr && item.receives) key |= shaders::kShadow;
    if (frame.environment != nullptr) key |= shaders::kEnvironment;
    return key;
  }

  GLuint sampler(ModelWrap s, ModelWrap t, ModelFilter magnify, ModelFilter minify) {
    const unsigned key = static_cast<unsigned>(s) | static_cast<unsigned>(t) << 2 |
                         static_cast<unsigned>(magnify) << 4 | static_cast<unsigned>(minify) << 7;
    GLuint& out = samplers[key];
    if (out != 0) return out;
    const auto wrap = [](ModelWrap w) {
      return w == ModelWrap::kRepeat  ? GL_REPEAT
             : w == ModelWrap::kClamp ? GL_CLAMP_TO_EDGE
                                      : GL_MIRRORED_REPEAT;
    };
    const auto filter = [](ModelFilter x) {
      const int i = static_cast<int>(x);
      return i < 2 ? GL_NEAREST + i : GL_NEAREST_MIPMAP_NEAREST + i - 2;
    };
    gl.GenSamplers(1, &out);
    gl.SamplerParameteri(out, GL_TEXTURE_WRAP_S, wrap(s));
    gl.SamplerParameteri(out, GL_TEXTURE_WRAP_T, wrap(t));
    gl.SamplerParameteri(out, GL_TEXTURE_MAG_FILTER, filter(magnify));
    gl.SamplerParameteri(out, GL_TEXTURE_MIN_FILTER, filter(minify));
    return out;
  }

  /** Binds the textures of a part and says where they lie. */
  void bindMaps(const Program& p, const Item& item, unsigned key) {
    const GpuModel& model = *item.model;
    const ModelMaterial& m =
        model.view.materials()[model.view.parts()[item.part].material];
    std::array<float, kMaps * 4> x{}, y{};
    for (size_t i = 0; i < kMaps; i++) {
      if ((key & (shaders::kMap << i)) == 0) continue;
      const GLenum unit = kFirstMap + static_cast<GLenum>(i);
      if (i == 0 && item.surface.colorMap != 0) {
        bind(unit, GL_TEXTURE_2D, colorMaps.texture(item.surface.colorMap));
        gl.BindSampler(unit, sampler(ModelWrap::kClamp, ModelWrap::kClamp, ModelFilter::kLinear,
                                     ModelFilter::kLinearMipmapLinear));
        x[0] = y[1] = 1;
        continue;
      }
      const ModelTexture& t = model.view.textures()[m.textures[i]];
      const uint32_t light = i == static_cast<size_t>(ModelTextureUse::kEmissive)
                                 ? item.surface.lightMap
                                 : 0;
      const bool mixed = light > 0 && light <= lightMaps.size() && lightMaps[light - 1].texture != 0;
      bind(unit, GL_TEXTURE_2D, mixed ? lightMaps[light - 1].texture : model.textures[t.picture]);
      gl.BindSampler(unit, sampler(t.wrapS, t.wrapT, t.magnify, t.minify));
      for (size_t k = 0; k < 3; k++) {
        x[i * 4 + k] = t.transform[k];
        y[i * 4 + k] = t.transform[3 + k];
      }
      x[i * 4 + 3] = t.coordinates;
    }
    gl.Uniform4fv(p.mapX, static_cast<GLsizei>(kMaps), x.data());
    gl.Uniform4fv(p.mapY, static_cast<GLsizei>(kMaps), y.data());
  }

  /** Attributes that the vertices do not have are the same for all of them. */
  void defaults() {
    for (GLuint i = 1; i < static_cast<GLuint>(ModelAttributeUse::kCount); i++) {
      const bool color = i == static_cast<GLuint>(ModelAttributeUse::kColor);
      gl.VertexAttrib4f(i, color, color, color, 1);
    }
  }

  void triangles(const Item& item) {
    const ModelView& view = item.model->view;
    const ModelIndexSet& set = view.indexSets()[view.parts()[item.part].indexSet];
    gl.BindVertexArray(item.model->arrays[item.part]);
    gl.DrawElements(GL_TRIANGLES, static_cast<GLsizei>(set.count),
                    set.size == 2 ? GL_UNSIGNED_SHORT : GL_UNSIGNED_INT,
                    reinterpret_cast<const void*>(static_cast<uintptr_t>(set.offset)));
    stats.drawCalls++;
    stats.triangles += set.count / 3;
  }

  /** Whether no part of a box can be seen. */
  static bool outside(const Item& item, const Matrix4& modelViewProjection) {
    if (item.firstJoint >= 0) return false;
    const Box3 box = boxOf(item);
    int beyond[6] = {};
    const Matrix4& m = modelViewProjection;
    for (size_t i = 0; i < 8; i++) {
      const Vector3 p = box.corner(i);
      double c[4];
      for (size_t r = 0; r < 4; r++) c[r] = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
      for (size_t k = 0; k < 3; k++) {
        if (c[k] < -c[3]) beyond[k * 2]++;
        if (c[k] > c[3]) beyond[k * 2 + 1]++;
      }
    }
    return std::any_of(std::begin(beyond), std::end(beyond), [](int n) { return n == 8; });
  }

  void drawShadows(const Frame& frame) {
    ensureShadowMap(frame.shadowSize);
    uploadJoints(frame.joints, frame.sunView);
    gl.BindFramebuffer(GL_FRAMEBUFFER, shadowTarget);
    gl.Viewport(0, 0, frame.shadowSize, frame.shadowSize);
    gl.DepthMask(GL_TRUE);
    gl.ClearDepthf(1);
    gl.Clear(GL_DEPTH_BUFFER_BIT);
    gl.Enable(GL_DEPTH_TEST);
    gl.DepthFunc(GL_LEQUAL);
    gl.Disable(GL_BLEND);
    for (const auto* list : {&frame.solid, &frame.seeThrough}) {
      for (const Item& item : *list) {
        if (!item.casts) continue;
        const Matrix4 modelView = multiply(frame.sunView, item.world);
        if (outside(item, multiply(frame.sunProjection, modelView))) continue;
        const unsigned key = switches(item, frame, true);
        const Program* p = program(key);
        if (p == nullptr) continue;
        gl.UseProgram(p->id);
        matrix(p->projection, frame.sunProjection);
        if (item.firstJoint >= 0) gl.Uniform1i(p->firstJoint, item.firstJoint);
        else matrix(p->modelView, modelView);
        if ((key & shaders::kAlphaTest) != 0) {
          gl.Uniform1f(p->alphaTest, item.surface.alphaTest);
          bindMaps(*p, item, key);
        }
        // The far side casts the shadow, so the near one is not darkened by itself.
        const ModelView& view = item.model->view;
        const bool both = view.materials()[view.parts()[item.part].material].doubleSided != 0;
        cull(both ? 0 : GL_FRONT, item.world);
        triangles(item);
      }
    }
  }

  /** `side`: what is left out, or 0. A mirrored part has its front where others have their back. */
  void cull(GLenum side, const Matrix4& world) {
    if (side == 0) {
      gl.Disable(GL_CULL_FACE);
    } else {
      gl.Enable(GL_CULL_FACE);
      gl.CullFace(side);
    }
    gl.FrontFace(determinant(linear(world)) < 0 ? GL_CW : GL_CCW);
  }

  void drawItem(const Item& item, const Frame& frame) {
    const Matrix4 modelView = multiply(frame.view, item.world);
    if (outside(item, multiply(frame.projection, modelView))) return;
    const GpuModel& model = *item.model;
    const ModelPart& part = model.view.parts()[item.part];
    const ModelMaterial& m = model.view.materials()[part.material];
    const unsigned key = switches(item, frame, false);
    if (item.surface.seeThrough) {
      gl.Enable(GL_BLEND);
      gl.BlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    } else {
      gl.Disable(GL_BLEND);
    }
    gl.DepthMask(item.surface.seeThrough ? GL_FALSE : GL_TRUE);
    if (m.doubleSided == 0) {
      drawSide(item, frame, key, modelView, GL_BACK);
    } else if (!item.surface.seeThrough) {
      drawSide(item, frame, key, modelView, 0);
    } else {
      // Both sides of a see-through surface are seen: the far one first.
      const unsigned one = key & ~static_cast<unsigned>(shaders::kDoubleSided);
      drawSide(item, frame, one | shaders::kBackSide, modelView, GL_FRONT);
      drawSide(item, frame, one, modelView, GL_BACK);
    }
  }

  void drawSide(const Item& item, const Frame& frame, unsigned key, const Matrix4& modelView,
                GLenum culled) {
    const Program* p = program(key);
    if (p == nullptr) return;
    const ModelView& view = item.model->view;
    const ModelPart& part = view.parts()[item.part];
    const ModelMaterial& m = view.materials()[part.material];
    const MaterialLook& s = item.surface;
    gl.UseProgram(p->id);
    matrix(p->projection, frame.projection);
    const Matrix3 i = inverse(linear(modelView));
    const Matrix3 normals{i[0], i[3], i[6], i[1], i[4], i[7], i[2], i[5], i[8]};
    if (item.firstJoint >= 0) {
      // The joints contain the place of the model: a normal only needs what its scale changes.
      gl.Uniform1i(p->firstJoint, item.firstJoint);
      matrix(p->normalMatrix, multiply(normals, i));
    } else {
      matrix(p->modelView, modelView);
      matrix(p->normalMatrix, normals);
    }
    gl.Uniform4f(p->color, s.color[0], s.color[1], s.color[2], s.color[3]);
    if ((key & shaders::kAlphaTest) != 0) gl.Uniform1f(p->alphaTest, s.alphaTest);
    bindMaps(*p, item, key);
    if ((key & shaders::kUnlit) == 0) {
      gl.Uniform3f(p->emissive, s.emissive[0], s.emissive[1], s.emissive[2]);
      gl.Uniform4f(p->material, s.metalness, s.roughness, m.clearcoat, m.clearcoatRoughness);
      const float r = (m.ior - 1) / (m.ior + 1);
      gl.Uniform4f(p->specular, r * r * m.specularColor[0], r * r * m.specularColor[1],
                   r * r * m.specularColor[2], m.specular);
      // Seen from behind, a surface is bent the other way.
      const float x = (key & shaders::kBackSide) != 0 ? -1.0f : 1.0f;
      const float y = (key & shaders::kTangents) != 0 ? x : -x;
      gl.Uniform4f(p->normalScale, m.normalScale * x, m.normalScale * y, m.clearcoatNormalScale * x,
                   m.clearcoatNormalScale * y);
      gl.Uniform1f(p->occlusion, m.occlusionStrength);
      matrix(p->view, frame.view);
      gl.Uniform3f(p->ambient, frame.ambient[0], frame.ambient[1], frame.ambient[2]);
      gl.Uniform1i(p->parallel, frame.parallel ? 1 : 0);
      if ((key & shaders::kLights) != 0) {
        const GLsizei count = static_cast<GLsizei>(frame.lights.size() / 16);
        gl.Uniform1i(p->lightCount, count);
        gl.Uniform4fv(p->lights, count * 4, frame.lights.data());
      }
      if ((key & shaders::kShadow) != 0) {
        matrix(p->shadowMatrix, frame.shadowFromCamera);
        gl.Uniform1f(p->shadowNormalBias, f(std::max(0.0, frame.sun->shadowNormalBias)));
        gl.Uniform1f(p->shadowBias, f(frame.sun->shadowBias));
        gl.Uniform1f(p->shadowTexel, 1.0f / static_cast<float>(frame.shadowSize));
      }
      if ((key & shaders::kEnvironment) != 0) {
        matrix(p->rotation, frame.environmentRotation);
        gl.Uniform1f(p->intensity, f(frame.environmentIntensity));
        gl.Uniform1f(p->levels, static_cast<float>(frame.environment->levelCount - 1));
      }
    }
    cull(culled, item.world);
    triangles(item);
  }

  // ------------------------------------------------------------------ around the parts

  void drawBackground(const View3D& view, const Frame& frame) {
    const Node3D& scene = *view.scene;
    // Parallel rays would all meet the same point of the surroundings: there are none to see then.
    if (view.transparent || scene.background != SceneBackground::kEnvironment ||
        frame.environment == nullptr || frame.parallel) {
      return;
    }
    const GpuEnvironment& e = *frame.environment;
    const double blur = std::clamp(scene.backgroundBlur, 0.0, 1.0);
    const bool sharp = blur <= 0 && e.background != 0;
    gl.Disable(GL_DEPTH_TEST);
    gl.Disable(GL_BLEND);
    gl.Disable(GL_CULL_FACE);
    const GLuint p = backgroundProgram;
    gl.UseProgram(p);
    matrix(at(p, "uProjection"), frame.projection);
    matrix(at(p, "uCamera"), linear(frame.camera));
    matrix(at(p, "uRotation"), frame.environmentRotation);
    gl.Uniform1f(at(p, "uIntensity"), f(frame.environmentIntensity));
    gl.Uniform1f(at(p, "uLevel"), sharp ? -1.0f : f((e.levelCount - 1) * blur * (2 - blur)));
    gl.Uniform1i(at(p, "uBackground"), 1);
    bind(1, GL_TEXTURE_CUBE_MAP, sharp ? e.background : e.levels);
    gl.BindVertexArray(emptyArray);
    gl.DrawArrays(GL_TRIANGLES, 0, 3);
    stats.drawCalls++;
  }

  void drawCatcher(const Frame& frame) {
    const GLuint p = catcherProgram;
    gl.UseProgram(p);
    matrix(at(p, "uProjection"), frame.projection);
    matrix(at(p, "uView"), frame.view);
    matrix(at(p, "uShadowMatrix"), frame.shadowFromCamera);
    gl.Uniform1f(at(p, "uShadowNormalBias"), f(std::max(0.0, frame.sun->shadowNormalBias)));
    gl.Uniform1f(at(p, "uShadowBias"), f(frame.sun->shadowBias));
    gl.Uniform1f(at(p, "uShadowTexel"), 1.0f / static_cast<float>(frame.shadowSize));
    gl.Uniform1f(at(p, "uDarkness"), f(frame.darkness));
    gl.Uniform1i(at(p, "uShadowMap"), 2);
    gl.Enable(GL_BLEND);
    gl.BlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    gl.DepthMask(GL_FALSE);
    cull(GL_BACK, identity4());
    gl.BindVertexArray(emptyArray);
    gl.DrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    stats.drawCalls++;
  }

  void lines(const std::vector<float>& values, GLuint& array, GLuint& buffer, GLsizei& count) {
    gl.GenVertexArrays(1, &array);
    gl.GenBuffers(1, &buffer);
    gl.BindVertexArray(array);
    gl.BindBuffer(GL_ARRAY_BUFFER, buffer);
    gl.BufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(values.size() * 4), values.data(),
                  GL_STATIC_DRAW);
    for (GLuint i = 0; i < 2; i++) {
      gl.EnableVertexAttribArray(i);
      gl.VertexAttribPointer(i, 3, GL_FLOAT, GL_FALSE, 24,
                             reinterpret_cast<const void*>(static_cast<uintptr_t>(i) * 12));
    }
    count = static_cast<GLsizei>(values.size() / 6);
  }

  /** A grid of 20 × 20 m on the ground, and lines along the axes in front of everything. */
  void drawHelps(const View3D& view, const Frame& frame) {
    if (!view.grid && !view.axes) return;
    std::vector<float> v;
    const auto point = [&](float x, float y, float z, const std::array<float, 3>& c) {
      v.insert(v.end(), {x, y, z, c[0], c[1], c[2]});
    };
    if (view.grid && gridArray == 0) {
      const auto gray = [](int r, int g, int b) {
        return std::array<float, 3>{toLight(static_cast<float>(r) / 255),
                                    toLight(static_cast<float>(g) / 255),
                                    toLight(static_cast<float>(b) / 255)};
      };
      const auto middle = gray(0x6b, 0x72, 0x80);
      const auto other = gray(0x3a, 0x3f, 0x47);
      for (int i = -10; i <= 10; i++) {
        const auto& c = i == 0 ? middle : other;
        const float k = static_cast<float>(i);
        point(-10, 0, k, c);
        point(10, 0, k, c);
        point(k, 0, -10, c);
        point(k, 0, 10, c);
      }
      lines(v, gridArray, gridBuffer, gridCount);
    }
    if (view.axes && axesArray == 0) {
      v.clear();
      const std::array<float, 3> x{0.9f, 0.3f, 0.3f}, y{0.4f, 0.85f, 0.4f}, z{0.3f, 0.5f, 1};
      point(-10, 0, 0, x);
      point(10, 0, 0, x);
      point(0, 0, 0, y);
      point(0, 2, 0, y);
      point(0, 0, -10, z);
      point(0, 0, 10, z);
      lines(v, axesArray, axesBuffer, axesCount);
    }
    gl.UseProgram(lineProgram);
    matrix(at(lineProgram, "uProjection"), frame.projection);
    matrix(at(lineProgram, "uView"), frame.view);
    gl.Disable(GL_BLEND);
    gl.DepthMask(GL_TRUE);
    if (view.grid) {
      gl.BindVertexArray(gridArray);
      gl.DrawArrays(GL_LINES, 0, gridCount);
    }
    if (view.axes) {
      gl.Disable(GL_DEPTH_TEST);
      gl.BindVertexArray(axesArray);
      gl.DrawArrays(GL_LINES, 0, axesCount);
      gl.Enable(GL_DEPTH_TEST);
    }
    stats.drawCalls += (view.grid ? 1 : 0) + (view.axes ? 1 : 0);
  }

  // ------------------------------------------------------------------ after the scene

  void pass(GLuint p, const Target3D& out) {
    gl.BindFramebuffer(GL_FRAMEBUFFER, out.framebuffer);
    gl.Viewport(0, 0, out.width, out.height);
    gl.UseProgram(p);
    gl.BindVertexArray(emptyArray);
    gl.DrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    stats.drawCalls++;
  }

  /** The glow of everything brighter than the threshold, or 0 without bloom. */
  GLuint bloom(const View3D& view, View3D::Targets& t, double exposure) {
    const View3D::Bloom& b = view.bloom;
    if (!(b.strength > 0) || !(exposure > 0)) return 0;
    const GLenum format = floatTargets ? GL_RGBA16F : GL_RGBA8;
    if (t.bright.texture == 0) {
      const auto half = [](int v) { return std::max(1, static_cast<int>(std::lround(v / 2.0))); };
      int w = half(t.width);
      int h = half(t.height);
      t.bright = surface(format, w, h);
      for (auto& level : t.blurs) {
        for (Target3D& s : level) s = surface(format, w, h);
        w = half(w);
        h = half(h);
      }
    }
    gl.Disable(GL_BLEND);
    gl.UseProgram(brightProgram);
    gl.Uniform1i(at(brightProgram, "uTexture"), 0);
    // The threshold is meant for the exposed picture.
    gl.Uniform1f(at(brightProgram, "uThreshold"), f(std::max(0.0, b.threshold) / exposure));
    bind(0, GL_TEXTURE_2D, t.light.texture);
    pass(brightProgram, t.bright);

    constexpr float kReach[kBloomLevels] = {6, 10, 14, 18, 22};
    GLuint input = t.bright.texture;
    const GLint step = at(bloomBlurProgram, "uStep");
    const GLint reach = at(bloomBlurProgram, "uReach");
    gl.UseProgram(bloomBlurProgram);
    gl.Uniform1i(at(bloomBlurProgram, "uTexture"), 0);
    for (size_t i = 0; i < t.blurs.size(); i++) {
      auto& [across, down] = t.blurs[i];
      gl.UseProgram(bloomBlurProgram);
      gl.Uniform1f(reach, kReach[i]);
      gl.Uniform2f(step, 1.0f / static_cast<float>(across.width), 0);
      bind(0, GL_TEXTURE_2D, input);
      pass(bloomBlurProgram, across);
      gl.Uniform2f(step, 0, 1.0f / static_cast<float>(across.height));
      bind(0, GL_TEXTURE_2D, across.texture);
      pass(bloomBlurProgram, down);
      input = down.texture;
    }
    gl.UseProgram(bloomSumProgram);
    for (size_t i = 0; i < t.blurs.size(); i++) {
      const std::string name = "uLevel" + std::to_string(i);
      gl.Uniform1i(at(bloomSumProgram, name.c_str()), static_cast<GLint>(i));
      bind(static_cast<GLenum>(i), GL_TEXTURE_2D, t.blurs[i][1].texture);
    }
    gl.Uniform1f(at(bloomSumProgram, "uStrength"), f(b.strength));
    gl.Uniform1f(at(bloomSumProgram, "uRadius"), f(std::clamp(b.radius, 0.0, 1.0)));
    pass(bloomSumProgram, t.blurs[0][0]);
    return t.blurs[0][0].texture;
  }

  void drawOutput(const View3D& view, const View3D::Targets& t, GLuint glow, double exposure) {
    gl.BindFramebuffer(GL_FRAMEBUFFER, t.picture.framebuffer);
    Color back{};
    if (view.scene != nullptr && !view.transparent &&
        view.scene->background == SceneBackground::kColor) {
      back = view.scene->backgroundColor;
    }
    gl.ClearColor(back.r * back.a, back.g * back.a, back.b * back.a, back.a);
    gl.Clear(GL_COLOR_BUFFER_BIT);
    gl.Enable(GL_BLEND);
    gl.BlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    const GLuint p = outputProgram;
    gl.UseProgram(p);
    gl.Uniform1i(at(p, "uLight"), 0);
    gl.Uniform1i(at(p, "uBloom"), 1);
    gl.Uniform1i(at(p, "uHasBloom"), glow != 0 ? 1 : 0);
    gl.Uniform1f(at(p, "uExposure"), f(exposure));
    gl.Uniform1i(at(p, "uTone"), static_cast<GLint>(view.toneMapping));
    bind(1, GL_TEXTURE_2D, glow);
    bind(0, GL_TEXTURE_2D, t.light.texture);
    pass(p, t.picture);
  }

  // ------------------------------------------------------------------ a view

  void prepare(const View3D& view) {
    if (view.scene == nullptr) return;
    const Frame frame = look(view, 1);
    for (const auto* list : {&frame.solid, &frame.seeThrough}) {
      for (const Item& item : *list) {
        const unsigned key = switches(item, frame, false);
        if (item.surface.seeThrough && (key & shaders::kDoubleSided) != 0) {
          const unsigned one = key & ~static_cast<unsigned>(shaders::kDoubleSided);
          program(one | shaders::kBackSide);
          program(one);
        } else {
          program(key);
        }
        if (item.casts && frame.sun != nullptr) program(switches(item, frame, true));
      }
    }
  }

  GLuint draw(View3D& view, int w, int h, bool* drawn) {
    const bool fresh = ensureTargets(view, w, h);
    View3D::Targets& t = *view.targets;
    const double aspect = view.aspect > 0 ? view.aspect : static_cast<double>(w) / h;
    const bool changed = fresh || view.changed || t.aspect != aspect ||
                         (view.scene != nullptr && view.scene->changed);
    t.aspect = aspect;
    if (drawn != nullptr) *drawn = changed;
    if (!changed) return t.picture.texture;
    view.changed = false;
    if (view.scene != nullptr) view.scene->changed = false;
    stats = {};

    gl.Disable(GL_SCISSOR_TEST);
    defaults();
    if (view.scene != nullptr) {
      const Frame frame = look(view, aspect);
      if (frame.sun != nullptr) drawShadows(frame);
      begin(t);
      drawBackground(view, frame);
      drawScene(view, frame);
    } else {
      begin(t);
    }
    gl.DepthMask(GL_TRUE);
    gl.Disable(GL_DEPTH_TEST);
    gl.Disable(GL_CULL_FACE);
    gl.FrontFace(GL_CCW);
    for (size_t i = 0; i < kMaps; i++) gl.BindSampler(kFirstMap + static_cast<GLuint>(i), 0);
    if (t.samples != 0) {
      gl.BindFramebuffer(GL_READ_FRAMEBUFFER, t.samples);
      gl.BindFramebuffer(GL_DRAW_FRAMEBUFFER, t.light.framebuffer);
      gl.BlitFramebuffer(0, 0, w, h, 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
      const GLenum done[] = {GL_COLOR_ATTACHMENT0, GL_DEPTH_ATTACHMENT};
      gl.InvalidateFramebuffer(GL_READ_FRAMEBUFFER, 2, done);
    }
    const double exposure = std::max(0.0, view.exposure);
    const GLuint glow = bloom(view, t, exposure);
    drawOutput(view, t, glow, exposure);
    gl.BindVertexArray(0);
    return t.picture.texture;
  }

  void begin(const View3D::Targets& t) {
    gl.BindFramebuffer(GL_FRAMEBUFFER, t.samples != 0 ? t.samples : t.light.framebuffer);
    gl.Viewport(0, 0, t.width, t.height);
    gl.DepthMask(GL_TRUE);
    gl.ClearColor(0, 0, 0, 0);
    gl.ClearDepthf(1);
    gl.Clear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
  }

  void drawScene(const View3D& view, const Frame& frame) {
    uploadJoints(frame.joints, frame.view);
    gl.Enable(GL_DEPTH_TEST);
    gl.DepthFunc(GL_LEQUAL);
    bind(0, GL_TEXTURE_2D, reflection);
    if (frame.environment != nullptr) bind(1, GL_TEXTURE_CUBE_MAP, frame.environment->levels);
    if (frame.sun != nullptr) bind(2, GL_TEXTURE_2D, shadowMap);
    for (const Item& item : frame.solid) drawItem(item, frame);
    drawHelps(view, frame);
    // The ground with the shadows is one of the see-through things, around the origin.
    bool ground = frame.darkness > 0;
    const double depth = place(multiply(frame.projection, frame.view), {0, 0, 0})[2];
    for (const Item& item : frame.seeThrough) {
      if (ground && (item.order > 0 || (item.order == 0 && item.depth < depth))) {
        ground = false;
        drawCatcher(frame);
      }
      drawItem(item, frame);
    }
    if (ground) drawCatcher(frame);
  }
};

Renderer3D::Renderer3D(std::unique_ptr<Impl> impl) : impl_(std::move(impl)) {}
Renderer3D::~Renderer3D() = default;

std::unique_ptr<Renderer3D> Renderer3D::create(const Gl& gl, std::string& error) {
  auto impl = std::make_unique<Impl>(gl);
  if (!impl->init(error)) return nullptr;
  return std::unique_ptr<Renderer3D>(new Renderer3D(std::move(impl)));
}

uint32_t Renderer3D::addModel(const SectionBytes& model, const SectionBytes* pictures,
                              size_t pictureCount) {
  auto made = std::make_unique<GpuModel>(impl_->gl);
  if (!made->load(model, pictures, pictureCount)) return 0;
  impl_->models.push_back(std::move(made));
  return static_cast<uint32_t>(impl_->models.size());
}

const ModelView* Renderer3D::model(uint32_t number) const {
  if (number == 0 || number > impl_->models.size()) return nullptr;
  const auto& m = impl_->models[number - 1];
  return m == nullptr ? nullptr : &m->view;
}

void Renderer3D::removeModel(uint32_t number) {
  if (number > 0 && number <= impl_->models.size()) impl_->models[number - 1] = nullptr;
}

uint32_t Renderer3D::addEnvironment(const SectionBytes& light) {
  return impl_->addEnvironment(light);
}

void Renderer3D::removeEnvironment(uint32_t number) {
  if (number == 0 || number > impl_->environments.size()) return;
  impl_->drop(impl_->environments[number - 1]);
  impl_->environments[number - 1] = {};
}

uint32_t Renderer3D::addColorMap(const SectionBytes& picture) {
  return impl_->colorMaps.add(picture.bytes, picture.size, PictureUse::kColorMap);
}

void Renderer3D::removeColorMap(uint32_t number) { impl_->colorMaps.remove(number); }

uint32_t Renderer3D::addLight(int width, int height, const uint8_t* rgba) {
  return impl_->addLight(width, height, rgba);
}

void Renderer3D::removeLight(uint32_t number) {
  if (number == 0 || number > impl_->lights.size()) return;
  GLuint& t = impl_->lights[number - 1];
  if (t != 0) impl_->gl.DeleteTextures(1, &t);
  t = 0;
}

uint32_t Renderer3D::mixLight(uint32_t map, int width, int height,
                              const std::vector<LightLayer>& layers) {
  return impl_->mixLight(map, width, height, layers);
}

void Renderer3D::removeLightMap(uint32_t number) {
  if (number > 0 && number <= impl_->lightMaps.size()) {
    impl_->dropLightMap(impl_->lightMaps[number - 1]);
  }
}

void Renderer3D::prepare(const View3D& view) { impl_->prepare(view); }

GLuint Renderer3D::draw(View3D& view, int width, int height, bool* drawn) {
  return impl_->draw(view, width, height, drawn);
}

const FrameStats3D& Renderer3D::stats() const { return impl_->stats; }

}  // namespace artz::render
