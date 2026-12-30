/**
 * The drawing of the engine in the editor (09 § 9.4): `packages/renderer-native` calls these
 * functions from TypeScript. One module instance draws into one canvas.
 *
 * Texts come as UTF-8 bytes with their length. Answers that are not numbers are JSON texts, valid
 * until the next call.
 */
#include <brotli/decode.h>
#include <emscripten/emscripten.h>
#include <emscripten/html5_webgl.h>

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <memory>
#include <string>
#include <string_view>
#include <vector>

#include "artz/host/drawing.h"
#include "artz/host/json.h"
#include "artz/host/nodes.h"
#include "artz/picture.h"

namespace {

artz::render::Gl gl;
EMSCRIPTEN_WEBGL_CONTEXT_HANDLE context = 0;
std::unique_ptr<artz::host::Drawing> drawing;
std::string answer;
std::vector<double> numbers;
std::vector<uint8_t> unpacked;
/** Larger fonts are refused (as `packages/deploy/src/fonts.ts` does). */
constexpr size_t kMostUnpacked = 64 * 1024 * 1024;

std::string text(const char* bytes, int size) {
  return size > 0 ? std::string(bytes, static_cast<size_t>(size)) : std::string();
}

/** A JSON string. */
void quote(std::string& out, std::string_view s) {
  out += '"';
  for (const char c : s) {
    const auto u = static_cast<unsigned char>(c);
    if (c == '"' || c == '\\') {
      out += '\\';
      out += c;
    } else if (u < 0x20) {
      char buffer[8];
      std::snprintf(buffer, sizeof buffer, "\\u%04x", u);
      out += buffer;
    } else {
      out += c;
    }
  }
  out += '"';
}

void number(std::string& out, double v) {
  if (!std::isfinite(v)) {
    out += "0";
    return;
  }
  char buffer[32];
  std::snprintf(buffer, sizeof buffer, "%.17g", v);
  out += buffer;
}

artz::render::Color color(const char* bytes, int size) {
  artz::host::Json v;
  v.kind = artz::host::Json::kString;
  v.string = text(bytes, size);
  return artz::host::parseColor(v, {0, 0, 0, 0});
}

}  // namespace

extern "C" {

/**
 * Starts WebGL 2 on the canvas that `selector` names (`specialHTMLTargets`). Returns null, or what
 * is wrong.
 */
EMSCRIPTEN_KEEPALIVE const char* artz_start(const char* selector, int alpha) {
  EmscriptenWebGLContextAttributes a;
  emscripten_webgl_init_context_attributes(&a);
  a.majorVersion = 2;
  a.alpha = alpha != 0;
  a.premultipliedAlpha = true;
  a.depth = false;
  a.stencil = false;
  // The shaders smooth the edges of 2D shapes; 3D views have their own smoothing.
  a.antialias = false;
  a.preserveDrawingBuffer = false;
  a.powerPreference = EM_WEBGL_POWER_PREFERENCE_DEFAULT;
  context = emscripten_webgl_create_context(selector, &a);
  if (context <= 0) return "This browser cannot draw with WebGL 2";
  emscripten_webgl_make_context_current(context);
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_float");
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_half_float");
  emscripten_webgl_enable_extension(context, "WEBGL_compressed_texture_etc");
  if (const char* problem = gl.load(nullptr)) return problem;
  answer.clear();
  drawing = artz::host::Drawing::create(gl, answer);
  return drawing == nullptr ? answer.c_str() : nullptr;
}

/** Changes of the tree: values as `JsonReader` reads them. 0 if they are damaged. */
EMSCRIPTEN_KEEPALIVE int artz_apply(const uint8_t* bytes, int size) {
  artz::host::JsonReader reader(bytes, static_cast<size_t>(size));
  const artz::host::Json changes = reader.read();
  return reader.ok() && drawing->apply(changes) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE int artz_node_count() { return drawing->nodeCount(); }

EMSCRIPTEN_KEEPALIVE int artz_add_font(const char* family, int familySize, int italic,
                                     const uint8_t* bytes, int size) {
  return drawing->addFont(text(family, familySize), italic != 0, bytes, static_cast<size_t>(size))
             ? 1
             : 0;
}

EMSCRIPTEN_KEEPALIVE void artz_default_family(const char* family, int size) {
  drawing->setDefaultFamily(text(family, size));
}

EMSCRIPTEN_KEEPALIVE void artz_expect(const char* id, int size) {
  drawing->expectAsset(text(id, size));
}

EMSCRIPTEN_KEEPALIVE void artz_fail(const char* id, int size) { drawing->failAsset(text(id, size)); }

EMSCRIPTEN_KEEPALIVE void artz_missing_images(int checkerboard) {
  drawing->showMissingImages(checkerboard != 0);
}

/** Returns its width and height in the project, or null if it is damaged. */
EMSCRIPTEN_KEEPALIVE const double* artz_add_picture(const char* id, int idSize,
                                                  const uint8_t* section, int size,
                                                  double naturalWidth, double naturalHeight) {
  artz::Picture info;
  if (artz::readPicture(section, static_cast<size_t>(size), info) != artz::PictureLoad::kOk) {
    drawing->failAsset(text(id, idSize));
    return nullptr;
  }
  if (!drawing->addPicture(text(id, idSize), section, static_cast<size_t>(size), naturalWidth,
                           naturalHeight)) {
    return nullptr;
  }
  numbers.assign({naturalWidth > 0 ? naturalWidth : info.originalWidth,
                  naturalHeight > 0 ? naturalHeight : info.originalHeight});
  return numbers.data();
}

/**
 * A model: `count` sections one after the other, each `sizes[i]` bytes, the `MODL` section first.
 * Returns null if it is damaged, else `{"triangles": n, "clips": [seconds…]}`.
 */
EMSCRIPTEN_KEEPALIVE const char* artz_add_model(const char* id, int idSize, const uint8_t* bytes,
                                              const int* sizes, int count) {
  std::vector<artz::host::Section> sections;
  for (int i = 0; i < count; i++) {
    sections.emplace_back(bytes, static_cast<size_t>(sizes[i]));
    bytes += sizes[i];
  }
  const artz::ModelView* model = drawing->addModel(text(id, idSize), std::move(sections));
  if (model == nullptr) return nullptr;
  answer = "{\"triangles\":";
  number(answer, model->header().triangles);
  answer += ",\"clips\":[";
  for (uint32_t i = 0; i < model->clips().size(); i++) {
    if (i > 0) answer += ',';
    number(answer, model->clips()[i].duration);
  }
  answer += "]}";
  return answer.c_str();
}

EMSCRIPTEN_KEEPALIVE int artz_add_environment(const char* id, int idSize, const uint8_t* section,
                                            int size) {
  return drawing->addEnvironment(text(id, idSize), section, static_cast<size_t>(size)) ? 1 : 0;
}

/** Light calculated ahead (the in-vehicle view): width × height px of 4 bytes, sRGB. */
EMSCRIPTEN_KEEPALIVE int artz_add_light(const char* id, int idSize, int width, int height,
                                      const uint8_t* rgba) {
  emscripten_webgl_make_context_current(context);
  return drawing->addLight(text(id, idSize), width, height, rgba) ? 1 : 0;
}

EMSCRIPTEN_KEEPALIVE void artz_remove_light(const char* id, int idSize) {
  emscripten_webgl_make_context_current(context);
  drawing->removeLight(text(id, idSize));
}

/** Adds layers up to a light map. `lights`: ids separated by line breaks; three numbers for each. */
EMSCRIPTEN_KEEPALIVE int artz_mix_light(const char* id, int idSize, int width, int height,
                                      const char* lights, int lightsSize, const double* colors) {
  std::vector<artz::host::Drawing::LightPart> parts;
  const std::string list = text(lights, lightsSize);
  for (size_t at = 0; at < list.size();) {
    const size_t end = std::min(list.find('\n', at), list.size());
    parts.push_back({list.substr(at, end - at),
                     {static_cast<float>(colors[0]), static_cast<float>(colors[1]),
                      static_cast<float>(colors[2])}});
    colors += 3;
    at = end + 1;
  }
  emscripten_webgl_make_context_current(context);
  return drawing->mixLight(text(id, idSize), width, height, parts) ? 1 : 0;
}

/**
 * Measures a text (05 § 5.4.4). `fallback`: families separated by line breaks. `maxWidth` < 0:
 * no wrapping. Returns the number of lines, the width, then the width of each line.
 */
EMSCRIPTEN_KEEPALIVE const double* artz_measure(const char* family, int familySize, double fontSize,
                                              int weight, int italic, double letterSpacing,
                                              int tabular, const char* fallback, int fallbackSize,
                                              const char* content, int contentSize,
                                              double lineHeight, double maxWidth) {
  artz::text::FontSpec font;
  font.family = text(family, familySize);
  font.size = fontSize;
  font.weight = weight;
  font.italic = italic != 0;
  font.letterSpacing = letterSpacing;
  font.tabular = tabular != 0;
  const std::string list = text(fallback, fallbackSize);
  for (size_t at = 0; at < list.size();) {
    const size_t end = std::min(list.find('\n', at), list.size());
    if (end > at) font.fallback.push_back(list.substr(at, end - at));
    at = end + 1;
  }
  const std::string_view value(content, static_cast<size_t>(std::max(0, contentSize)));
  const artz::text::Metrics m = drawing->measure(font, value, lineHeight, maxWidth);
  numbers.assign({static_cast<double>(m.lines.size()), m.width});
  for (const auto& line : m.lines) numbers.push_back(line.width);
  return numbers.data();
}

EMSCRIPTEN_KEEPALIVE void artz_view(double scale, double x, double y) {
  drawing->setView(scale, x, y);
}

EMSCRIPTEN_KEEPALIVE void artz_pasteboard(const char* background, int backgroundSize, int frame,
                                        double width, double height, const char* frameColor,
                                        int frameColorSize) {
  drawing->setPasteboard(color(background, backgroundSize), frame != 0, width, height,
                         color(frameColor, frameColorSize));
}

/**
 * Draws into the canvas. Returns nodes, draw calls, triangles, 3D views drawn, effects and
 * texture MB.
 */
EMSCRIPTEN_KEEPALIVE const double* artz_draw(int width, int height, double resolution,
                                           const double* redraw, int redrawCount) {
  std::vector<int64_t> again;
  for (int i = 0; i < redrawCount; i++) again.push_back(static_cast<int64_t>(redraw[i]));
  emscripten_webgl_make_context_current(context);
  const artz::host::DrawStats s = drawing->draw(width, height, resolution, again);
  numbers.assign({static_cast<double>(s.nodes), static_cast<double>(s.drawCalls),
                  static_cast<double>(s.triangles), static_cast<double>(s.viewports3d),
                  static_cast<double>(s.effects), s.textureMB});
  return numbers.data();
}

/** `[{"node": id, "part": name or null, "distance": m}…]`, nearest first. */
EMSCRIPTEN_KEEPALIVE const char* artz_raycast(double viewport, double ox, double oy, double oz,
                                            double dx, double dy, double dz) {
  answer = "[";
  bool first = true;
  for (const auto& hit :
       drawing->raycast(static_cast<int64_t>(viewport), {ox, oy, oz}, {dx, dy, dz})) {
    if (!first) answer += ',';
    first = false;
    answer += "{\"node\":";
    number(answer, static_cast<double>(hit.node));
    answer += ",\"part\":";
    if (hit.part.empty()) {
      answer += "null";
    } else {
      quote(answer, hit.part);
    }
    answer += ",\"distance\":";
    number(answer, hit.distance);
    answer += '}';
  }
  answer += ']';
  return answer.c_str();
}

/** Min and max of the box, or null if there is no such node or part. */
EMSCRIPTEN_KEEPALIVE const double* artz_bounds(double node, const char* part, int partSize,
                                             int hasPart) {
  const std::string name = text(part, partSize);
  artz::render::Vector3 min{}, max{};
  if (!drawing->bounds(static_cast<int64_t>(node), hasPart != 0 ? &name : nullptr, min, max)) {
    return nullptr;
  }
  numbers.assign({min[0], min[1], min[2], max[0], max[1], max[2]});
  return numbers.data();
}

EMSCRIPTEN_KEEPALIVE void artz_lose() { drawing->lose(); }

/** After the context came back. Returns null, or what is wrong. */
EMSCRIPTEN_KEEPALIVE const char* artz_restore() {
  emscripten_webgl_make_context_current(context);
  // Extensions go with the old context.
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_float");
  emscripten_webgl_enable_extension(context, "EXT_color_buffer_half_float");
  emscripten_webgl_enable_extension(context, "WEBGL_compressed_texture_etc");
  answer.clear();
  return drawing->restore(answer) ? nullptr : answer.c_str();
}

/** Frees everything; the module is not used any more. */
EMSCRIPTEN_KEEPALIVE void artz_stop() {
  drawing.reset();
  if (context > 0) emscripten_webgl_destroy_context(context);
  context = 0;
}

EMSCRIPTEN_KEEPALIVE int artz_error() { return static_cast<int>(gl.GetError()); }

/**
 * Unpacks brotli data, the tables of a WOFF2 font. Returns their size, or -1 if they are damaged;
 * the bytes are at `artz_unpacked` until the next call.
 */
EMSCRIPTEN_KEEPALIVE int artz_unbrotli(const uint8_t* bytes, int size) {
  unpacked.clear();
  BrotliDecoderState* state = BrotliDecoderCreateInstance(nullptr, nullptr, nullptr);
  if (state == nullptr) return -1;
  size_t inLeft = static_cast<size_t>(std::max(0, size));
  const uint8_t* in = bytes;
  BrotliDecoderResult r = BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT;
  while (r == BROTLI_DECODER_RESULT_NEEDS_MORE_OUTPUT && unpacked.size() < kMostUnpacked) {
    const size_t done = unpacked.size();
    unpacked.resize(std::max<size_t>(done * 2, 1 << 16));
    size_t outLeft = unpacked.size() - done;
    uint8_t* out = unpacked.data() + done;
    r = BrotliDecoderDecompressStream(state, &inLeft, &in, &outLeft, &out, nullptr);
    unpacked.resize(unpacked.size() - outLeft);
  }
  BrotliDecoderDestroyInstance(state);
  if (r != BROTLI_DECODER_RESULT_SUCCESS) {
    unpacked.clear();
    return -1;
  }
  return static_cast<int>(unpacked.size());
}

EMSCRIPTEN_KEEPALIVE const uint8_t* artz_unpacked() { return unpacked.data(); }
}
