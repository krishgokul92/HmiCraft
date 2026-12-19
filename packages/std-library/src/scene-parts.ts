/** Small helpers for the library's scenes. */
import type { JsonObject, JsonValue } from './json';

export const bind = (expression: string): JsonObject => ({ $bind: expression });

export const param = (type: string, value: JsonValue, description: string): JsonObject => ({
  type,
  default: value,
  description,
});
