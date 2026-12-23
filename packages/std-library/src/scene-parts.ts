/** Small helpers for the library's scenes. */
import type { JsonObject, JsonValue } from './json';

/** A binding; `fallback` is what shows while the expression has no value. */
export const bind = (expression: string, fallback?: JsonValue): JsonObject =>
  fallback === undefined ? { $bind: expression } : { $bind: expression, fallback };

export const param = (type: string, value: JsonValue, description: string): JsonObject => ({
  type,
  default: value,
  description,
});
