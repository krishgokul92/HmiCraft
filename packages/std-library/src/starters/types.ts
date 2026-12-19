import type { JsonObject } from '../json';

/** The documents of a starter template or lesson; `templateFiles` adds the rest of a project. */
export interface StarterContent {
  /** Screen documents; the first is the start screen. */
  screens: JsonObject[];
  /** The project's own components (the standard ones are always added). */
  components?: JsonObject[];
  /** Data source documents. */
  data?: JsonObject[];
  /** en-US strings, besides `app.title`. */
  strings?: Record<string, string>;
  /** More locales and their strings, e.g. `{ 'de-DE': {...} }`. */
  locales?: Record<string, Record<string, string>>;
  /** Tokens added to (or replacing) the standard ones. */
  tokens?: JsonObject;
}
