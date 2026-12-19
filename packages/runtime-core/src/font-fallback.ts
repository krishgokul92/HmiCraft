/**
 * Per-locale font fallback (02 § 2.11, P1): `project.settings.fontFallback` maps a locale to
 * font families that text of that locale falls back to, for characters its own `fontFamily`
 * lacks (e.g. CJK), before the bundled default font.
 */

/** Most fallback families used for one locale. */
export const MAX_FALLBACK_FAMILIES = 16;

function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * The fallback families for `locale` from a project document: the entry whose key is the
 * locale, else one whose key equals it ignoring case, else one for its primary language subtag
 * (`ja` for `ja-JP`). Names are trimmed; empty and repeated names are dropped. `[]` if none.
 */
export function fontFallbackFor(
  project: Readonly<Record<string, unknown>>,
  locale: string,
): readonly string[] {
  const settings = project['settings'];
  const table = isRecord(settings) ? settings['fontFallback'] : undefined;
  if (!isRecord(table) || locale === '') return [];
  const lower = locale.toLowerCase();
  const language = lower.split('-')[0] ?? lower;
  const keys = Object.keys(table);
  const key =
    (Object.hasOwn(table, locale) ? locale : undefined) ??
    keys.find((k) => k.toLowerCase() === lower) ??
    keys.find((k) => k.toLowerCase() === language);
  const list = key === undefined ? undefined : table[key];
  if (!Array.isArray(list)) return [];
  const out: string[] = [];
  for (const f of list) {
    if (typeof f !== 'string') continue;
    const name = f.trim();
    if (name === '' || out.includes(name)) continue;
    out.push(name);
    if (out.length >= MAX_FALLBACK_FAMILIES) break;
  }
  return out;
}
