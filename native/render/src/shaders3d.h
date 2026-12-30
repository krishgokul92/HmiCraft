#pragma once
/**
 * Shaders of the 3D renderer (GLSL ES 3.00).
 *
 * The light formulas, soft shadows, bloom and tone mappings are those of three.js r187, so that projects keep their
 * look (third_party/licenses/three.js.txt):
 *   Copyright © 2010-2026 three.js authors. MIT License.
 */

namespace artz::render::shaders {

/** At most this many lamps shine on a surface; ambient light does not count. */
constexpr int kMostLights = 32;

/**
 * Switches of the surface shaders. `kMap` and the nine after it say which textures there are, in
 * the order of `ModelTextureUse`.
 */
enum SurfaceSwitch : unsigned {
  kMap = 1u << 0,
  kUnlit = 1u << 10,
  kClearcoat = 1u << 11,
  kAlphaTest = 1u << 12,
  kDoubleSided = 1u << 13,
  /** The back of a see-through surface, drawn before its front. */
  kBackSide = 1u << 14,
  /** Not see-through: alpha is 1. */
  kSolid = 1u << 15,
  kTangents = 1u << 16,
  kVertexColor = 1u << 17,
  kSkin = 1u << 18,
  kLights = 1u << 19,
  kShadow = 1u << 20,
  kEnvironment = 1u << 21,
  /** Only its depth, for the shadow map. */
  kDepthOnly = 1u << 22,
};
inline constexpr const char* kSurfaceSwitchNames[] = {
    "MAP_0",       "MAP_1",        "MAP_2",     "MAP_3",      "MAP_4", "MAP_5",
    "MAP_6",       "MAP_7",        "MAP_8",     "MAP_9",      "UNLIT", "CLEARCOAT",
    "ALPHA_TEST",  "DOUBLE_SIDED", "BACK_SIDE", "SOLID",      "TANGENTS", "VERTEX_COLOR",
    "SKIN",        "LIGHTS",       "SHADOW",    "ENVIRONMENT", "DEPTH_ONLY"};

inline constexpr const char* kSurfaceVertex = R"(
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aTangent;
layout(location = 3) in vec2 aUv0;
layout(location = 4) in vec2 aUv1;
layout(location = 5) in vec4 aColor;
layout(location = 6) in vec4 aJoints;
layout(location = 7) in vec4 aWeights;
uniform mat4 uProjection;
uniform mat4 uModelView;
uniform mat3 uNormalMatrix;
uniform highp sampler2D uJoints;         // four texels per joint: from the mesh to the camera
uniform int uFirstJoint;
uniform mat4 uShadowMatrix;              // from the camera to the shadow map
uniform float uShadowNormalBias;
out vec4 vUv;
#ifdef VERTEX_COLOR
out vec4 vColor;
#endif
#ifndef DEPTH_ONLY
out vec3 vNormal;
out vec3 vToCamera;
#ifdef TANGENTS
out vec3 vTangent;
out vec3 vBitangent;
#endif
#ifdef SHADOW
out vec3 vShadowAt;
#endif
#endif

#ifdef SKIN
mat4 joint(float number) {
  int i = int(number) + uFirstJoint;
  ivec2 at = ivec2((i & 255) * 4, i >> 8);
  return mat4(texelFetch(uJoints, at, 0), texelFetch(uJoints, at + ivec2(1, 0), 0),
              texelFetch(uJoints, at + ivec2(2, 0), 0), texelFetch(uJoints, at + ivec2(3, 0), 0));
}
#endif

void main() {
  vUv = vec4(aUv0, aUv1);
#ifdef VERTEX_COLOR
  vColor = aColor;
#endif
#ifdef SKIN
  mat4 modelView = joint(aJoints.x) * aWeights.x + joint(aJoints.y) * aWeights.y
    + joint(aJoints.z) * aWeights.z + joint(aJoints.w) * aWeights.w;
  mat3 normalMatrix = uNormalMatrix * mat3(modelView);
#else
  mat4 modelView = uModelView;
  mat3 normalMatrix = uNormalMatrix;
#endif
  vec4 p = modelView * vec4(aPosition, 1.0);
#ifndef DEPTH_ONLY
  vec3 normal = normalize(normalMatrix * aNormal);
#ifdef BACK_SIDE
  normal = -normal;
#endif
  vNormal = normal;
#ifdef TANGENTS
  vTangent = normalize(mat3(modelView) * aTangent.xyz);
  vBitangent = normalize(cross(normal, vTangent) * aTangent.w);
#ifdef BACK_SIDE
  vBitangent = -vBitangent;
#endif
#endif
  vToCamera = -p.xyz;
#ifdef SHADOW
  vShadowAt = (uShadowMatrix * vec4(p.xyz + normal * uShadowNormalBias, 1.0)).xyz;
#endif
#endif
  gl_Position = uProjection * p;
}
)";

/** How much of the sun reaches a place: five soft looks into the shadow map, turned per pixel. */
#define ARTZ_SHADOW_GLSL                                                                          \
  "uniform sampler2DShadow uShadowMap;\n"                                                       \
  "uniform float uShadowBias;\n"                                                                \
  "uniform float uShadowTexel;             // 1 / side of the shadow map\n"                     \
  "float sunlight(vec3 at) {\n"                                                                 \
  "  at.z += uShadowBias;\n"                                                                    \
  "  if (any(lessThan(at.xy, vec2(0.0))) || any(greaterThan(at, vec3(1.0)))) return 1.0;\n"     \
  "  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))))\n" \
  "    * 6.283185307179586;\n"                                                                  \
  "  float sum = 0.0;\n"                                                                        \
  "  for (int i = 0; i < 5; i++) {\n"                                                           \
  "    float angle = float(i) * 2.399963229728653 + turn;\n"                                    \
  "    float r = sqrt((float(i) + 0.5) / 5.0) * 3.0 * uShadowTexel;\n"                          \
  "    sum += texture(uShadowMap, vec3(at.xy + vec2(cos(angle), sin(angle)) * r, at.z));\n"     \
  "  }\n"                                                                                       \
  "  return sum * 0.2;\n"                                                                       \
  "}\n"

inline constexpr const char* kSurfaceFragment = R"(
precision highp sampler2DShadow;
in vec4 vUv;
#ifdef VERTEX_COLOR
in vec4 vColor;
#endif
#ifndef DEPTH_ONLY
in vec3 vNormal;
in vec3 vToCamera;
#ifdef TANGENTS
in vec3 vTangent;
in vec3 vBitangent;
#endif
#ifdef SHADOW
in vec3 vShadowAt;
#endif
#endif
uniform vec4 uColor;
uniform vec3 uEmissive;
uniform vec4 uMaterial;                  // metalness, roughness, clear coat, its roughness
uniform vec4 uSpecular;                  // color of the reflection at a right angle, its strength
uniform vec4 uNormalScale;               // of the normal map and of that of the clear coat
uniform float uOcclusion;
uniform float uAlphaTest;
uniform vec4 uMapX[10];                  // from texture coordinates to each texture; w: which ones
uniform vec4 uMapY[10];
#ifdef MAP_0
uniform sampler2D uMap0;                 // base color
#endif
#ifdef MAP_1
uniform sampler2D uMap1;                 // roughness in green, metalness in blue
#endif
#ifdef MAP_2
uniform sampler2D uMap2;                 // normals
#endif
#ifdef MAP_3
uniform sampler2D uMap3;                 // occlusion in red
#endif
#ifdef MAP_4
uniform sampler2D uMap4;                 // emissive
#endif
#ifdef MAP_5
uniform sampler2D uMap5;                 // clear coat in red
#endif
#ifdef MAP_6
uniform sampler2D uMap6;                 // its roughness in green
#endif
#ifdef MAP_7
uniform sampler2D uMap7;                 // its normals
#endif
#ifdef MAP_8
uniform sampler2D uMap8;                 // strength of the reflection in alpha
#endif
#ifdef MAP_9
uniform sampler2D uMap9;                 // its color
#endif
uniform mat4 uView;
uniform vec3 uAmbient;
uniform bool uParallel;                  // an orthographic camera
uniform int uLightCount;
// Per lamp, seen from the camera: place, 1 if it is a point or spot light; direction to it or of a
// spot light, range; color, cosine of the cone; cosine of its full light, 1 if it casts the shadow.
uniform vec4 uLights[4 * MOST_LIGHTS];
uniform mat3 uEnvironmentRotation;
uniform float uEnvironmentIntensity;
uniform float uEnvironmentLevels;        // number of the roughest level
uniform sampler2D uReflection;           // scale and bias of a reflection, by roughness and angle
uniform samplerCube uEnvironment;
#ifndef DEPTH_ONLY
out vec4 outColor;
#endif

#if defined(SHADOW) && !defined(DEPTH_ONLY)
)" ARTZ_SHADOW_GLSL R"(
#endif

const float PI = 3.141592653589793;

vec2 at(int use) {
  vec3 uv = vec3(uMapX[use].w > 0.5 ? vUv.zw : vUv.xy, 1.0);
  return vec2(dot(uMapX[use].xyz, uv), dot(uMapY[use].xyz, uv));
}

vec3 toWorld(vec3 v) { return normalize((vec4(v, 0.0) * uView).xyz); }

vec3 environment(vec3 direction, float level) {
  return textureLod(uEnvironment, uEnvironmentRotation * direction, level).rgb * uEnvironmentIntensity;
}

/** The light a surface of this roughness mirrors. */
vec3 mirrored(vec3 toCamera, vec3 normal, float roughness) {
  float r2 = roughness * roughness;
  vec3 direction = normalize(mix(reflect(-toCamera, normal), normal, r2 * r2));
  float r = clamp(roughness, 0.0, 1.0);
  return environment(toWorld(direction), uEnvironmentLevels * r * (2.0 - r));
}

/** Light scattered once and several times between microfacets (Fdez-Aguera 2019). */
void scatter(vec2 dfg, vec3 f0, float f90, out vec3 once, out vec3 more) {
  once = f0 * dfg.x + f90 * dfg.y;
  float lost = 1.0 - (dfg.x + dfg.y);
  vec3 average = f0 + (1.0 - f0) * 0.047619;
  more = once * average / (1.0 - lost * average) * lost;
}

vec3 schlick(vec3 f0, float f90, float c) {
  float fresnel = exp2((-5.55473 * c - 6.98316) * c);
  return f0 * (1.0 - fresnel) + f90 * fresnel;
}

/** The highlight of a lamp (GGX with the height-correlated Smith term). */
vec3 highlight(vec3 toLight, vec3 toCamera, vec3 normal, vec3 f0, float f90, float roughness) {
  float r = max(roughness, 0.045);
  float a2 = r * r * r * r;
  vec3 middle = normalize(toLight + toCamera);
  float nl = clamp(dot(normal, toLight), 0.0, 1.0);
  float nv = clamp(dot(normal, toCamera), 0.0, 1.0);
  float nh = clamp(dot(normal, middle), 0.0, 1.0);
  float vh = clamp(dot(toCamera, middle), 0.0, 1.0);
  float gv = nl * sqrt(a2 + (1.0 - a2) * nv * nv);
  float gl = nv * sqrt(a2 + (1.0 - a2) * nl * nl);
  float visible = 0.5 / max(gv + gl, 1e-6);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return schlick(f0, f90, vh) * (visible * (a2 / (PI * d * d)));
}

#if defined(LIGHTS) && !defined(DEPTH_ONLY)
/** The light of a lamp at this place, and the direction to it. */
vec3 lamp(int i, out vec3 toLight) {
  vec4 place = uLights[i * 4];
  vec4 aim = uLights[i * 4 + 1];
  vec4 color = uLights[i * 4 + 2];
  vec4 more = uLights[i * 4 + 3];
  vec3 light = color.rgb;
  if (place.w < 0.5) {
    toLight = aim.xyz;
  } else {
    vec3 way = place.xyz + vToCamera;
    float far = length(way);
    toLight = normalize(way);
    // A point light is a spot light that shines in all directions.
    if (color.w > -1.5) light *= smoothstep(color.w, more.x, dot(toLight, aim.xyz));
    float falloff = 1.0 / max(far * far, 0.01);
    if (aim.w > 0.0) {
      float q = far / aim.w;
      q *= q;
      float window = clamp(1.0 - q * q, 0.0, 1.0);
      falloff *= window * window;
    }
    light *= falloff;
  }
#ifdef SHADOW
  if (more.y > 0.5) light *= sunlight(vShadowAt);
#endif
  return light;
}
#endif

/** The surface's own axes from how position and texture change between pixels (Schueler). */
mat3 tangentFrame(vec3 position, vec3 n, vec2 uv) {
  vec3 q0 = dFdx(position);
  vec3 q1 = dFdy(position);
  vec2 st0 = dFdx(uv);
  vec2 st1 = dFdy(uv);
  vec3 q1perp = cross(q1, n);
  vec3 q0perp = cross(n, q0);
  vec3 t = q1perp * st0.x + q0perp * st1.x;
  vec3 b = q1perp * st0.y + q0perp * st1.y;
  float size = max(dot(t, t), dot(b, b));
  float scale = size == 0.0 ? 0.0 : inversesqrt(size);
  return mat3(t * scale, b * scale, n);
}

#ifdef DEPTH_ONLY
void main() {
#if defined(ALPHA_TEST) && defined(MAP_0)
  if (texture(uMap0, at(0)).a < uAlphaTest) discard;
#endif
}
#else

/** The normal a normal map bends. */
vec3 bent(vec3 normal, float side, vec3 bump, vec2 scale, vec2 uv) {
#ifdef TANGENTS
  mat3 frame = mat3(normalize(vTangent), normalize(vBitangent), normal);
#else
  mat3 frame = tangentFrame(-vToCamera, normal, uv);
#endif
  frame[0] *= side;
  frame[1] *= side;
  bump = bump * 2.0 - 1.0;
  bump.xy *= scale;
  return normalize(frame * bump);
}

void main() {
  vec4 color = uColor;
#ifdef MAP_0
  color *= texture(uMap0, at(0));
#endif
#ifdef VERTEX_COLOR
  color *= vColor;
#endif
#ifdef ALPHA_TEST
  if (color.a < uAlphaTest) discard;
#endif
#ifdef SOLID
  color.a = 1.0;
#endif
#ifdef UNLIT
  outColor = color;
#else
  vec3 smoothNormal = normalize(vNormal);
  float side = 1.0;
#ifdef DOUBLE_SIDED
  side = gl_FrontFacing ? 1.0 : -1.0;
  smoothNormal *= side;
#endif
  vec3 normal = smoothNormal;
#ifdef MAP_2
  normal = bent(smoothNormal, side, texture(uMap2, at(2)).xyz, uNormalScale.xy, at(2));
#endif

  float metalness = uMaterial.x;
  float rough = uMaterial.y;
#ifdef MAP_1
  vec4 metalRough = texture(uMap1, at(1));
  rough *= metalRough.g;
  metalness *= metalRough.b;
#endif
  vec3 emissive = uEmissive;
#ifdef MAP_4
  emissive *= texture(uMap4, at(4)).rgb;
#endif
  // Where the surface bends within a pixel it looks rougher; without this, highlights flicker.
  vec3 bend = max(abs(dFdx(smoothNormal)), abs(dFdy(smoothNormal)));
  float edge = max(max(bend.x, bend.y), bend.z);
  float roughness = min(max(rough, 0.045) + edge, 1.0);

  vec3 reflection = uSpecular.rgb;
  float strength = uSpecular.w;
#ifdef MAP_9
  reflection *= texture(uMap9, at(9)).rgb;
#endif
#ifdef MAP_8
  strength *= texture(uMap8, at(8)).a;
#endif
  vec3 dielectric = min(reflection, vec3(1.0)) * strength;
  float f90 = mix(strength, 1.0, metalness);
  vec3 blended = mix(dielectric, color.rgb, metalness);
  vec3 matte = color.rgb * (1.0 - metalness);

  vec3 toCamera = uParallel ? vec3(0.0, 0.0, 1.0) : normalize(vToCamera);
  float facing = clamp(dot(normal, toCamera), 0.0, 1.0);
  vec2 dfg = texture(uReflection, vec2(roughness, facing)).rg;

#ifdef CLEARCOAT
  float coat = uMaterial.z;
  float coatRough = uMaterial.w;
#ifdef MAP_5
  coat *= texture(uMap5, at(5)).r;
#endif
#ifdef MAP_6
  coatRough *= texture(uMap6, at(6)).g;
#endif
  coat = clamp(coat, 0.0, 1.0);
  coatRough = min(max(coatRough, 0.045) + edge, 1.0);
  vec3 coatNormal = smoothNormal;
#ifdef MAP_7
  coatNormal = bent(smoothNormal, side, texture(uMap7, at(7)).xyz, uNormalScale.zw, at(7));
#endif
  vec3 coatLight = vec3(0.0);
#endif

  vec3 light = emissive;
#ifdef LIGHTS
  // What is lost between microfacets comes back in the color of the reflection.
  vec3 regained = 1.0 + blended * (1.0 / (dfg.x + dfg.y) - 1.0);
  for (int i = 0; i < uLightCount; i++) {
    vec3 toLight;
    vec3 arriving = lamp(i, toLight);
#ifdef CLEARCOAT
    coatLight += arriving * clamp(dot(coatNormal, toLight), 0.0, 1.0)
      * highlight(toLight, toCamera, coatNormal, vec3(0.04), 1.0, coatRough);
#endif
    arriving *= clamp(dot(normal, toLight), 0.0, 1.0);
    vec3 middle = normalize(toLight + toCamera);
    vec3 mirror = schlick(dielectric, f90, clamp(dot(toCamera, middle), 0.0, 1.0));
    light += arriving * (highlight(toLight, toCamera, normal, blended, f90, roughness) * regained
      + matte / PI * (1.0 - mirror));
  }
#endif

  // From all around.
  vec3 onceDielectric;
  vec3 moreDielectric;
  scatter(dfg, dielectric, f90, onceDielectric, moreDielectric);
  vec3 left = matte * (1.0 - onceDielectric - moreDielectric);
  vec3 diffuse = left * uAmbient / PI;
  vec3 mirrors = vec3(0.0);
#ifdef ENVIRONMENT
  vec3 onceMetal;
  vec3 moreMetal;
  scatter(dfg, color.rgb, f90, onceMetal, moreMetal);
  // The roughest level holds the light from everywhere.
  vec3 around = environment(toWorld(normal), uEnvironmentLevels);
  diffuse += left * around;
  mirrors = mirrored(toCamera, normal, roughness) * mix(onceDielectric, onceMetal, metalness)
    + mix(moreDielectric, moreMetal, metalness) * around;
#endif
#ifdef CLEARCOAT
  vec3 coatMirrors = vec3(0.0);
  float coatFacing = clamp(dot(coatNormal, toCamera), 0.0, 1.0);
#ifdef ENVIRONMENT
  vec2 coatDfg = texture(uReflection, vec2(coatRough, coatFacing)).rg;
  coatMirrors = mirrored(toCamera, coatNormal, coatRough) * (0.04 * coatDfg.x + coatDfg.y);
#endif
#endif
#ifdef MAP_3
  float open = (texture(uMap3, at(3)).r - 1.0) * uOcclusion + 1.0;
  diffuse *= open;
  mirrors *= clamp(pow(facing + open, exp2(-16.0 * roughness - 1.0)) - 1.0 + open, 0.0, 1.0);
#ifdef CLEARCOAT
  coatMirrors *= open;
#endif
#endif
  light += diffuse + mirrors;
#ifdef CLEARCOAT
  light = light * (1.0 - coat * schlick(vec3(0.04), 1.0, coatFacing)) + (coatLight + coatMirrors) * coat;
#endif
  outColor = vec4(light, color.a);
#endif
}
#endif
)";

/** The ground that shows nothing but the shadow on it: a square around the origin, at y = 0. */
inline constexpr const char* kCatcherVertex = R"(#version 300 es
precision highp float;
uniform mat4 uProjection;
uniform mat4 uView;
uniform mat4 uShadowMatrix;
uniform float uShadowNormalBias;
out vec3 vShadowAt;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 1000.0 - 500.0;
  vec4 p = uView * vec4(corner.x, 0.0, -corner.y, 1.0);
  vShadowAt = (uShadowMatrix * vec4(p.xyz + mat3(uView) * vec3(0.0, uShadowNormalBias, 0.0), 1.0)).xyz;
  gl_Position = uProjection * p;
}
)";

inline constexpr const char* kCatcherFragment = R"(#version 300 es
precision highp float;
precision highp sampler2DShadow;
in vec3 vShadowAt;
uniform float uDarkness;
out vec4 outColor;
)" ARTZ_SHADOW_GLSL R"(
void main() { outColor = vec4(0.0, 0.0, 0.0, uDarkness * (1.0 - sunlight(vShadowAt))); }
)";

/** Helps of the editor. */
inline constexpr const char* kLineVertex = R"(#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aColor;
uniform mat4 uProjection;
uniform mat4 uView;
out vec3 vColor;
void main() {
  vColor = aColor;
  gl_Position = uProjection * (uView * vec4(aPosition, 1.0));
}
)";

inline constexpr const char* kLineFragment = R"(#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() { outColor = vec4(vColor, 1.0); }
)";

/** The environment behind the scene: a triangle over the whole target, looked through. */
inline constexpr const char* kBackgroundVertex = R"(#version 300 es
precision highp float;
uniform mat4 uProjection;
uniform mat3 uCamera;
out vec3 vDirection;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  vec3 view = vec3((p.x + uProjection[2].x) / uProjection[0].x, (p.y + uProjection[2].y) / uProjection[1].y, -1.0);
  vDirection = uCamera * view;
  gl_Position = vec4(p, 0.0, 1.0);
}
)";

inline constexpr const char* kBackgroundFragment = R"(#version 300 es
precision highp float;
in vec3 vDirection;
uniform samplerCube uBackground;
uniform mat3 uRotation;
uniform float uIntensity;
uniform float uLevel;                    // below 0: sharp
out vec4 outColor;
void main() {
  vec3 at = uRotation * vDirection;
  vec3 light = uLevel < 0.0 ? texture(uBackground, at).rgb : textureLod(uBackground, at, uLevel).rgb;
  outColor = vec4(light * uIntensity, 1.0);
}
)";

// Bloom (02 § 2.6.13): the light above a threshold, blurred at five sizes and added up.

/** Of each pixel the light above the threshold, beginning softly half below it. */
inline constexpr const char* kBrightFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
uniform float uThreshold;
out vec4 outColor;
void main() {
  vec3 c = texture(uTexture, vAt).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float knee = max(uThreshold * 0.5, 1e-4);
  float soft = clamp(l - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee);
  outColor = vec4(c * max(soft, l - uThreshold) / max(l, 1e-4), 1.0);
}
)";

/** One direction of a Gaussian that reaches `uReach` texels, three standard deviations. */
inline constexpr const char* kBloomBlurFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
uniform vec2 uStep;                      // one texel along the axis
uniform float uReach;
out vec4 outColor;
float weight(float i) {
  if (i >= uReach) return 0.0;
  float sigma = uReach / 3.0;
  return 0.39894 * exp(-0.5 * i * i / (sigma * sigma)) / sigma;
}
void main() {
  vec3 sum = texture(uTexture, vAt).rgb * weight(0.0);
  for (float i = 1.0; i < uReach; i += 2.0) {
    // Two texels in one look.
    float a = weight(i);
    float b = weight(i + 1.0);
    float w = a + b;
    vec2 d = uStep * ((i * a + (i + 1.0) * b) / w);
    sum += (texture(uTexture, vAt + d).rgb + texture(uTexture, vAt - d).rgb) * w;
  }
  outColor = vec4(sum, 1.0);
}
)";

inline constexpr const char* kBloomSumFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uLevel0;
uniform sampler2D uLevel1;
uniform sampler2D uLevel2;
uniform sampler2D uLevel3;
uniform sampler2D uLevel4;
uniform float uStrength;
uniform float uRadius;
out vec4 outColor;
/** A small radius favors the small blurs, a large one the large ones. */
float share(float s) { return mix(s, 1.2 - s, uRadius); }
void main() {
  vec3 sum = share(1.0) * texture(uLevel0, vAt).rgb + share(0.8) * texture(uLevel1, vAt).rgb
    + share(0.6) * texture(uLevel2, vAt).rgb + share(0.4) * texture(uLevel3, vAt).rgb
    + share(0.2) * texture(uLevel4, vAt).rgb;
  outColor = vec4(3.0 * uStrength * sum, 1.0);
}
)";

/** One layer of stored light, in a color of its own (`Renderer3D::mixLight`). */
inline constexpr const char* kLightLayerFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uTexture;
uniform vec3 uColor;
out vec4 outColor;
void main() { outColor = vec4(texture(uTexture, vAt).rgb * uColor, 1.0); }
)";

/** Light to display colors: exposure, tone mapping, sRGB, premultiplied. */
inline constexpr const char* kOutputFragment = R"(#version 300 es
precision highp float;
in vec2 vAt;
uniform sampler2D uLight;
uniform sampler2D uBloom;
uniform bool uHasBloom;
uniform float uExposure;
uniform int uTone;
out vec4 outColor;

vec3 aces(vec3 c) {
  // Stephen Hill's fit of the ACES curves, brightened for lit rooms.
  const mat3 toAces = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 fromAces = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = toAces * (c / 0.6);
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(fromAces * (a / b), 0.0, 1.0);
}

vec3 agx(vec3 c) {
  const mat3 toWide = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956);
  const mat3 fromWide = mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
  const mat3 inset = mat3(0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588,
    0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859);
  const mat3 outset = mat3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323,
    1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);
  c = inset * (toWide * c);
  c = clamp((log2(max(c, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0.0, 1.0);
  vec3 x2 = c * c;
  vec3 x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
  c = pow(max(vec3(0.0), outset * c), vec3(2.2));
  return clamp(fromWide * c, 0.0, 1.0);
}

vec3 neutral(vec3 c) {
  const float start = 0.8 - 0.04;
  float x = min(c.r, min(c.g, c.b));
  c -= x < 0.08 ? x - 6.25 * x * x : 0.04;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return c;
  const float d = 1.0 - start;
  float newPeak = 1.0 - d * d / (peak + d - start);
  c *= newPeak / peak;
  float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
  return mix(c, vec3(newPeak), g);
}

/** Light to a color of the display. */
vec3 shown(vec3 rgb) {
  rgb *= uExposure;
  if (uTone == 1) rgb = aces(rgb);
  else if (uTone == 2) rgb = agx(rgb);
  else if (uTone == 3) rgb = neutral(rgb);
  rgb = clamp(rgb, 0.0, 1.0);
  return mix(pow(rgb, vec3(0.41666)) * 1.055 - 0.055, rgb * 12.92, vec3(lessThanEqual(rgb, vec3(0.0031308))));
}

void main() {
  vec4 c = texture(uLight, vAt);
  float a = clamp(c.a, 0.0, 1.0);
  vec3 rgb = a > 0.0 ? c.rgb / a : vec3(0.0);
  if (uHasBloom) {
    // Where the scene is see-through, the glow is added to what lies behind.
    vec3 bloom = texture(uBloom, vAt).rgb;
    vec3 glow = max(shown(bloom) - shown(vec3(0.0)), 0.0);
    outColor = vec4(shown(rgb + bloom) * a + glow * (1.0 - a), a);
  } else if (a == 0.0 && c.r + c.g + c.b > 0.0) {
    // An opening: what its surface mirrors brightens what lies behind the picture.
    vec3 mirror = shown(c.rgb);
    outColor = vec4(mirror, max(mirror.r, max(mirror.g, mirror.b)));
  } else {
    outColor = vec4(shown(rgb) * a, a);
  }
}
)";

}  // namespace artz::render::shaders
