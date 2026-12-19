#pragma once
/**
 * Shaders of the 2D renderer (GLSL ES 3.00, the same text for WebGL 2 and OpenGL ES 3.0).
 *
 * Every shape is one quad. Its edges are calculated here from the distance to the shape, so
 * antialiasing does not depend on the graphics chip. All positions are px with y down.
 */

namespace artz::render::shaders {

/**
 * Smooth gradients (05 § 5.11): a noise of less than half a step before the color is rounded to
 * 8 bits. Interleaved gradient noise (Jimenez 2014), another phase per channel. A color that is
 * exactly on a step is never changed.
 */
#define ARTZ_DITHER_GLSL                                                                  \
  "vec3 dither() {\n"                                                                   \
  "  vec3 d = vec3(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)));\n"              \
  "  return fract(52.9829189 * fract(d + vec3(0.0, 0.3373, 0.7131))) - 0.5;\n"          \
  "}\n"

/** Kinds of quads. The numbers are used in the shader. */
enum class Kind { kBox = 0, kEllipse = 1, kArc = 2, kMask = 3, kPicture = 4, kShadow = 5 };

inline constexpr const char* kShapeVertex = R"(#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aMatrix;    // a b c d
layout(location = 1) in vec4 aPlace;     // tx ty, kind, opacity
layout(location = 2) in vec4 aQuad;      // local corners x0 y0 x1 y1
layout(location = 3) in vec4 aShape0;
layout(location = 4) in vec4 aShape1;
layout(location = 5) in vec4 aShape2;
layout(location = 6) in vec4 aShape3;
layout(location = 7) in vec4 aPaint;     // color, or the geometry of a gradient
layout(location = 8) in vec4 aExtra;     // paint kind, row of the gradient, no edges near, 0
uniform vec4 uView;                      // px to clip space: scale xy, offset xy
out vec2 vLocal;                         // the shape's own coordinates
out vec2 vPaintAt;                       // where the paint is looked up
out vec2 vDevice;                        // px
flat out vec4 vInverse;                  // px to the shape's own coordinates: a b c d
flat out vec4 vPlace;
flat out vec4 vShape0;
flat out vec4 vShape1;
flat out vec4 vShape2;
flat out vec4 vShape3;
flat out vec4 vPaint;
flat out vec4 vExtra;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  vec2 p = mix(aQuad.xy, aQuad.zw, corner);
  vec2 device = vec2(aMatrix.x * p.x + aMatrix.z * p.y, aMatrix.y * p.x + aMatrix.w * p.y) + aPlace.xy;
  vLocal = p;
  vPaintAt = p;
  if (aPlace.z == 3.0) {
    // A mask: its quad is in px; aShape0 maps px to the space of the paint, aShape1 the texels.
    vPaintAt = vec2(aShape0.x * p.x + aShape0.z * p.y, aShape0.y * p.x + aShape0.w * p.y) + aShape2.xy;
    vLocal = mix(aShape1.xy, aShape1.zw, corner);
  } else if (aPlace.z == 4.0) {
    vLocal = mix(aShape0.xy, aShape0.zw, corner);
  }
  vDevice = device;
  vInverse = vec4(aMatrix.w, -aMatrix.y, -aMatrix.z, aMatrix.x)
    / (aMatrix.x * aMatrix.w - aMatrix.y * aMatrix.z);
  vPlace = aPlace;
  vShape0 = aShape0;
  vShape1 = aShape1;
  vShape2 = aShape2;
  vShape3 = aShape3;
  vPaint = aPaint;
  vExtra = aExtra;
  gl_Position = vec4(device * uView.xy + uView.zw, 0.0, 1.0);
}
)";

inline constexpr const char* kShapeFragment =
    R"(#version 300 es
precision highp float;
precision highp int;
in vec2 vLocal;
in vec2 vPaintAt;
in vec2 vDevice;
flat in vec4 vInverse;
flat in vec4 vPlace;
flat in vec4 vShape0;
flat in vec4 vShape1;
flat in vec4 vShape2;
flat in vec4 vShape3;
flat in vec4 vPaint;
flat in vec4 vExtra;
uniform sampler2D uMask;
uniform sampler2D uGradients;
uniform sampler2D uPicture;
uniform float uGradientRows;
uniform int uClips;
uniform vec4 uClipMatrix[4];             // px to the clip box: a b c d
uniform vec4 uClipPlace[4];              // tx ty, half size
uniform vec4 uClipCorners[4];
out vec4 outColor;
)" ARTZ_DITHER_GLSL R"(
/** How much of a pixel lies inside an edge `d` px away. */
float inside(float d) { return clamp(0.5 - d, 0.0, 1.0); }

/** How many px a step of length 1 along `g` is. `inverse`: px to the space of `g`. */
float pixels(vec4 inverse, vec2 g) {
  return 1.0 / max(length(vec2(g.x * inverse.x + g.y * inverse.y, g.x * inverse.z + g.y * inverse.w)), 1e-9);
}

/**
 * How much of a pixel lies in a box around 0 with a radius per corner (top left, top right, bottom
 * right, bottom left). Also right when the box is turned, stretched or thinner than a pixel.
 */
float boxCoverage(vec2 p, vec2 halfSize, vec4 radii, vec4 inverse) {
  if (min(halfSize.x, halfSize.y) <= 0.0) return 0.0;
  vec2 side = p.x < 0.0 ? radii.xw : radii.yz;
  float r = p.y < 0.0 ? side.x : side.y;
  if (r <= 0.0) {
    vec2 k = vec2(pixels(inverse, vec2(1.0, 0.0)), pixels(inverse, vec2(0.0, 1.0)));
    vec2 at = p * k;
    vec2 edge = halfSize * k;
    vec2 covered = clamp(min(at + 0.5, edge) - max(at - 0.5, -edge), 0.0, 1.0);
    return covered.x * covered.y;
  }
  vec2 q = abs(p) - halfSize + r;
  vec2 g;
  float d;
  if (min(q.x, q.y) > 0.0) {
    float l = length(q);
    g = q / l * sign(p);
    d = l - r;
  } else {
    g = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
    d = max(q.x, q.y) - r;
  }
  float k = pixels(inverse, g);
  return inside(d * k) - inside((d + 2.0 * min(halfSize.x, halfSize.y)) * k);
}

vec2 erf(vec2 x) {
  vec2 a = abs(x);
  vec2 t = 1.0 + (0.278393 + (0.230389 + (0.000972 + 0.078108 * a) * a) * a) * a;
  t *= t;
  return sign(x) * (1.0 - 1.0 / (t * t));
}
vec4 erf(vec4 x) {
  vec4 a = abs(x);
  vec4 t = 1.0 + (0.278393 + (0.230389 + (0.000972 + 0.078108 * a) * a) * a) * a;
  t *= t;
  return sign(x) * (1.0 - 1.0 / (t * t));
}

/**
 * What a blurred box lacks because one corner is round: the blurred space between the corner, which
 * is at 0 with the box to the right and below, and its arc. Where the blur does not see the arc it
 * is the product of two edges; along the arc it is a sum with 8 places (Gauss-Legendre).
 */
float cornerLack(vec2 q, float r, float sigma) {
  if (r <= 0.0 || min(q.x, q.y) < -3.5 * sigma || max(q.x, q.y) > r + 3.5 * sigma) return 0.0;
  float k = 0.70710678 / sigma;
  float w = 3.2 * sigma;
  // The arc: x = r (1 - sin a), y = r (1 - cos a).
  vec4 ends = clamp(1.0 - vec4(q.y - w, q.y + w, q.x + w, q.x - w) / r, 0.0, 1.0);
  vec2 alongY = acos(ends.xy);
  vec2 alongX = asin(ends.zw);
  vec2 e = erf(q * k);
  float lack = 0.25 * (e.x + 1.0) * (e.y - erf(vec2((q.y - r * (1.0 - cos(alongX.x))) * k)).x);
  float from = max(alongY.x, alongX.x);
  float to = min(alongY.y, alongX.y);
  if (to <= from) return lack;
  float middle = 0.5 * (from + to);
  float reach = 0.5 * (to - from);
  const vec4 at = vec4(0.1834346425, 0.5255324099, 0.7966664774, 0.9602898565);
  const vec4 weight = vec4(0.3626837834, 0.3137066459, 0.2223810345, 0.1012285363);
  float sum = 0.0;
  for (float side = -1.0; side < 2.0; side += 2.0) {
    vec4 a = middle + side * reach * at;
    vec4 s = sin(a);
    vec4 dy = (q.y - r * (1.0 - cos(a))) / sigma;
    sum += dot(weight, exp(-0.5 * dy * dy) * (e.x - erf((q.x - r * (1.0 - s)) * k)) * s);
  }
  return lack + sum * 0.5 * reach * r / (sigma * 2.50662827);
}

/** A box around 0, blurred by a Gaussian. */
float blurredBox(vec2 p, vec2 halfSize, vec4 radii, float sigma) {
  vec4 e = erf(vec4(p + halfSize, p - halfSize) * (0.70710678 / sigma));
  vec2 from = p + halfSize;
  vec2 to = halfSize - p;
  return 0.25 * (e.x - e.z) * (e.y - e.w) - cornerLack(from, radii.x, sigma)
    - cornerLack(vec2(to.x, from.y), radii.y, sigma) - cornerLack(to, radii.z, sigma)
    - cornerLack(vec2(from.x, to.y), radii.w, sigma);
}

/** The point of an ellipse around 0 that is closest to `p` (both positive), divided by its radii. */
vec2 closestOnEllipse(vec2 p, vec2 radii) {
  // Each step takes the circle that fits the ellipse best at the last point.
  vec2 t = vec2(0.70710678);
  float focus = radii.x * radii.x - radii.y * radii.y;
  for (int i = 0; i < 4; i++) {
    vec2 middle = vec2(focus, -focus) * t * t * t / radii;
    vec2 from = p - middle;
    float far = length(radii * t - middle) / max(length(from), 1e-9);
    t = normalize(clamp((from * far + middle) / radii, 1e-7, 1.0));
  }
  return t;
}

float shapeCoverage(int kind) {
  if (kind == 0) {
    // Between an outer and an inner box: center, half size, corners of both.
    vec2 p = vLocal - vShape0.xy;
    float c = boxCoverage(p, vShape0.zw, vShape1, vInverse);
    if (vShape2.x > 0.0) c -= boxCoverage(p, vShape2.xy, vShape3, vInverse);
    return max(c, 0.0);
  }
  if (kind == 1) {
    // An ellipse (center, radii), or a line from `x` outside its edge to `y` inside.
    vec2 p = vLocal - vShape0.xy;
    vec2 radii = vShape0.zw;
    if (min(radii.x, radii.y) <= 0.0) return 0.0;
    if (vShape1.x + vShape1.y > 0.0) {
      vec2 t = closestOnEllipse(abs(p), radii);
      float d = length(abs(p) - t * radii);
      if (length(p / radii) < 1.0) d = -d;
      float k = pixels(vInverse, normalize(t / radii) * vec2(p.x < 0.0 ? -1.0 : 1.0, p.y < 0.0 ? -1.0 : 1.0));
      return max(inside((d - vShape1.x) * k) - inside((d + vShape1.y) * k), 0.0);
    }
    vec2 g = p / (radii * radii);
    float k1 = length(g);
    float k0 = length(p / radii);
    // Near the edge this is the distance to it. Deep inside a flat ellipse it would be too large.
    float least = min(radii.x, radii.y);
    float d = k1 > 0.0 ? max(k0 * (k0 - 1.0) / k1, -least) : -least;
    float k = pixels(vInverse, k1 > 0.0 ? g / k1 : vec2(1.0, 0.0));
    return inside(d * k) - inside((d + 2.0 * least) * k);
  }
  if (kind == 5) {
    // A shadow: center and half size, corners, then its blur; the box it is cut out of starts at 0.
    vec2 p = vLocal - vShape0.xy;
    float c = vShape2.x > 0.0 ? blurredBox(p, vShape0.zw, vShape1, vShape2.x)
                              : boxCoverage(p, vShape0.zw, vShape1, vInverse);
    if (vShape2.y > 0.0) c *= 1.0 - boxCoverage(vLocal - vShape2.yz, vShape2.yz, vShape3, vInverse);
    return clamp(c, 0.0, 1.0);
  }
  // A ring: center, radius and half width; half of its sweep; direction of its middle; round caps.
  vec2 q = vLocal - vShape0.xy;
  float radius = vShape0.z;
  float halfWidth = vShape0.w;
  float d = length(q);
  float k = pixels(vInverse, d > 0.0 ? q / d : vec2(1.0, 0.0));
  float ring = inside((d - radius - halfWidth) * k);
  if (radius > halfWidth) ring -= inside((d - radius + halfWidth) * k);
  ring = max(ring, 0.0);
  float sweep = vShape1.x;
  if (sweep >= 3.14159265) return ring;
  vec2 middle = vShape1.yz;
  float beside = q.y * middle.x - q.x * middle.y;
  float turn = beside < 0.0 ? -1.0 : 1.0;
  q = vec2(dot(q, middle), abs(beside));
  vec2 end = vec2(cos(sweep), sin(sweep));
  // The normal of the end, back in the shape's own coordinates.
  vec2 normal = vec2(-end.y, end.x * turn);
  normal = vec2(normal.x * middle.x - normal.y * middle.y, normal.x * middle.y + normal.y * middle.x);
  float c = ring * inside((q.y * end.x - q.x * end.y) * pixels(vInverse, normal));
  if (vShape1.w > 0.5) c = max(c, inside((length(q - end * radius) - halfWidth) * k));
  return c;
}

vec4 paintColor() {
  int kind = int(vExtra.x);
  if (kind == 1) return vPaint;
  float t;
  if (kind == 2) t = dot(vPaintAt - vPaint.xy, vPaint.zw);
  else if (kind == 3) t = length((vPaintAt - vPaint.xy) * vPaint.zw);
  else {
    vec2 q = vPaintAt - vPaint.xy;
    // A pixel exactly at the start belongs to it, however the graphics chip rounds.
    t = fract(atan(q.y, q.x) / 6.28318530718 - vPaint.z + 1e-5);
  }
  // The centers of the first and the last texel are the ends of the gradient.
  t = (clamp(t, 0.0, 1.0) * 1023.0 + 0.5) / 1024.0;
  return textureLod(uGradients, vec2(t, (vExtra.y + 0.5) / uGradientRows), 0.0);
}

void main() {
  int kind = int(vPlace.z);
  // Outside of the branches: a chip that needs them inside may calculate all branches.
  vec2 alongX = dFdx(vLocal);
  vec2 alongY = dFdy(vLocal);
  bool edges = vExtra.z < 0.5;
  vec4 color;
  if (kind == 4) {
    color = textureGrad(uPicture, vLocal, alongX, alongY) * vPaint;
    if (edges && vShape1.z > 0.0) color *= boxCoverage(vPaintAt - vShape1.xy, vShape1.zw, vec4(0.0), vInverse);
  } else {
    float coverage;
    if (!edges) coverage = 1.0;
    else if (kind == 3) coverage = vShape2.z > 0.0 ? 1.0 : texelFetch(uMask, ivec2(vLocal), 0).r;
    else coverage = shapeCoverage(kind);
    color = paintColor() * coverage;
  }
  float seen = vPlace.w;
  for (int i = 0; edges && i < uClips; i++) {
    vec4 m = uClipMatrix[i];
    vec2 p = vec2(m.x * vDevice.x + m.z * vDevice.y, m.y * vDevice.x + m.w * vDevice.y) + uClipPlace[i].xy;
    seen *= boxCoverage(p, uClipPlace[i].zw, uClipCorners[i], m);
  }
  color *= seen;
  // One color needs no grain, only what changes softly.
  if (vExtra.x != 1.0 || kind == 5) color.rgb += dither() * (step(0.0005, color.a + color.r + color.g + color.b) * 0.99 / 255.0);
  outColor = color;
}
)";

/** A quad over the whole target; `vAt` is 0–1. */
inline constexpr const char* kPassVertex = R"(#version 300 es
precision highp float;
out vec2 vAt;
void main() {
  vAt = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
  gl_Position = vec4(vAt * 2.0 - 1.0, 0.0, 1.0);
}
)";

/** One direction of a Gaussian; two texels per fetch (bilinear). Reaches 14 texels. */
inline constexpr const char* kBlurFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
uniform vec4 uStep;                      // one texel along the axis, sigma in texels
out vec4 outColor;
void main() {
  float k = -0.5 / (uStep.z * uStep.z);
  vec4 sum = texture(uTexture, vAt);
  float total = 1.0;
  for (float i = 1.0; i < 14.0; i += 2.0) {
    float w0 = exp(k * i * i);
    float w1 = exp(k * (i + 1.0) * (i + 1.0));
    float w = w0 + w1 + 1e-9;
    vec2 d = uStep.xy * (i + w1 / w);
    sum += (texture(uTexture, vAt + d) + texture(uTexture, vAt - d)) * w;
    total += 2.0 * w;
  }
  outColor = sum / total;
}
)";

/** Averages 2 × 2 texels: the output has half the size, so each fetch lies between four. */
inline constexpr const char* kHalveFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
out vec4 outColor;
void main() { outColor = texture(uTexture, vAt); }
)";

/**
 * Adds three blurs to light: color without coverage. The light saturates, 1 - e^(-x): a strong glow
 * reaches the color of the shape and spreads further out, but never gets brighter than the shape.
 * The wide blurs are enlarged smoothly (B-spline).
 */
inline constexpr const char* kGlowFragment =
    R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
uniform sampler2D uWide;
uniform sampler2D uWidest;
uniform vec4 uSizes;
uniform float uStrength;
uniform float uOwnColor;
uniform float uDither;
out vec4 outColor;
)" ARTZ_DITHER_GLSL R"(
vec4 smoothTexture(sampler2D t, vec2 uv, vec2 size) {
  vec2 p = uv * size - 0.5;
  vec2 f = fract(p);
  p -= f;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = 2.0 / 3.0 - f2 + 0.5 * f3;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1;
  vec2 g1 = w2 + w3;
  vec2 a = (p - 0.5 + w1 / g0) / size;
  vec2 b = (p + 1.5 + w3 / g1) / size;
  return (texture(t, a) * g0.x + texture(t, vec2(b.x, a.y)) * g1.x) * g0.y
    + (texture(t, vec2(a.x, b.y)) * g0.x + texture(t, b) * g1.x) * g1.y;
}
void main() {
  vec4 c = texture(uTexture, vAt) + smoothTexture(uWide, vAt, uSizes.xy)
    + smoothTexture(uWidest, vAt, uSizes.zw);
  float light = 1.0 - exp(-c.a * uStrength);
  vec3 color = mix(vec3(1.0), c.rgb / max(c.a, 1e-5), uOwnColor);
  outColor = vec4(color * light, 0.0);
  outColor.rgb += uDither * dither() * step(0.002, c.a) / 255.0;
}
)";

}  // namespace artz::render::shaders
