/**
 * Four floats at once, where the processor can. The functions do exactly what the same lines with
 * single floats do, so the result does not depend on the kind that is used.
 */
#pragma once

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#elif defined(_M_X64) || defined(__SSE2__)
#include <emmintrin.h>
#endif

namespace artz {
namespace prepare {

#if defined(__wasm_simd128__)

struct Four {
  v128_t v;
  static Four load(const float* p) { return {wasm_v128_load(p)}; }
  static Four all(float x) { return {wasm_f32x4_splat(x)}; }
  void store(float* p) const { wasm_v128_store(p, v); }
};
inline Four operator+(Four a, Four b) { return {wasm_f32x4_add(a.v, b.v)}; }
inline Four operator*(Four a, Four b) { return {wasm_f32x4_mul(a.v, b.v)}; }

#elif defined(_M_X64) || defined(__SSE2__)

struct Four {
  __m128 v;
  static Four load(const float* p) { return {_mm_loadu_ps(p)}; }
  static Four all(float x) { return {_mm_set1_ps(x)}; }
  void store(float* p) const { _mm_storeu_ps(p, v); }
};
inline Four operator+(Four a, Four b) { return {_mm_add_ps(a.v, b.v)}; }
inline Four operator*(Four a, Four b) { return {_mm_mul_ps(a.v, b.v)}; }

#else

struct Four {
  float v[4];
  static Four load(const float* p) { return {{p[0], p[1], p[2], p[3]}}; }
  static Four all(float x) { return {{x, x, x, x}}; }
  void store(float* p) const {
    for (int i = 0; i < 4; i++) p[i] = v[i];
  }
};
inline Four operator+(Four a, Four b) {
  return {{a.v[0] + b.v[0], a.v[1] + b.v[1], a.v[2] + b.v[2], a.v[3] + b.v[3]}};
}
inline Four operator*(Four a, Four b) {
  return {{a.v[0] * b.v[0], a.v[1] * b.v[1], a.v[2] * b.v[2], a.v[3] * b.v[3]}};
}

#endif

}  // namespace prepare
}  // namespace artz
