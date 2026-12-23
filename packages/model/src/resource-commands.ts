/**
 * Token and string table commands (07 § 7.16). Renames update every reference project-wide in
 * one undo entry: `$token` values (alias tokens included) for tokens; `$t` values (nested `$t`
 * args included) and `t('<key>', …)` calls in expressions for string keys. Deleting leaves the
 * references for validation to report, like deleting a node.
 */
import { applyLeafEdits, renameKeyInPlace } from './draft-utils';
import { findLeafEdits, isExpressionKey, renameStringKeyInExpression } from './expr-rewrite';
import { cloneJson, deepEqual, isJsonObject } from './json';
import type { Command, DraftProject, JsonObject, JsonValue } from './types';

/** Document id and path of the tokens document (02 § 2.1). */
export const TOKENS_DOC = { id: 'tokens', path: 'themes/tokens.json' } as const;

const TOKEN_NAME_RE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;
const STRING_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;
const TOKEN_TYPES = new Set(['color', 'paint', 'number', 'string', 'assetRef']);

/** True for a valid token name: dot-separated segments of letters, digits and `_` (02 § 2.10). */
export function isTokenName(name: string): boolean {
  return TOKEN_NAME_RE.test(name);
}

/** True for a valid translation key: dot-separated identifiers (02 § 2.11). */
export function isStringKey(key: string): boolean {
  return STRING_KEY_RE.test(key);
}

/** Document id of a locale's strings document. */
export function stringsDocId(locale: string): string {
  return `strings:${locale}`;
}

// ---- tokens ----------------------------------------------------------------------------------

function draftTokens(draft: DraftProject): JsonObject | undefined {
  const doc = draft.doc(TOKENS_DOC.id);
  if (doc === undefined) return undefined;
  if (!isJsonObject(doc['tokens'])) doc['tokens'] = {};
  return doc['tokens'] as JsonObject;
}

function baseTokens(draft: DraftProject): JsonObject | undefined {
  const tokens = draft.base.getDoc(TOKENS_DOC.id)?.data['tokens'];
  return isJsonObject(tokens) ? tokens : undefined;
}

/**
 * Adds a token or replaces its definition (`{ type, value?, values?, description? }`, 02 § 2.10).
 * Creates `themes/tokens.json` if the project has none.
 */
export function setToken(name: string, def: JsonObject): Command {
  if (!isTokenName(name)) throw new Error(`"${name}" is not a valid token name`);
  if (typeof def['type'] !== 'string' || !TOKEN_TYPES.has(def['type']))
    throw new Error(`Token type must be one of ${[...TOKEN_TYPES].join(', ')}`);
  return {
    label: `Add token ${name}`,
    run(draft) {
      const existing = baseTokens(draft);
      if (existing !== undefined && Object.hasOwn(existing, name))
        this.label = `Change token ${name}`;
      const tokens = draftTokens(draft);
      if (tokens === undefined) {
        draft.addDoc({
          id: TOKENS_DOC.id,
          kind: 'tokens',
          path: TOKENS_DOC.path,
          data: { format: 'hmicraft.tokens', formatVersion: 1, tokens: { [name]: cloneJson(def) } },
        });
        return;
      }
      if (Object.hasOwn(tokens, name) && deepEqual(tokens[name], def)) return;
      tokens[name] = cloneJson(def);
    },
  };
}

/**
 * Sets a token's value for one theme (`values[theme]`), or its theme-independent `value` when
 * `theme` is null (02 § 2.10). `undefined` removes it; an empty `values` is removed. Pass a
 * `coalesceKey` while a color picker or slider is dragged.
 */
export function setTokenValue(
  name: string,
  theme: string | null,
  value: JsonValue | undefined,
  opts: { coalesceKey?: string } = {},
): Command {
  const cmd: Command = {
    label: `Change token ${name}`,
    run(draft) {
      const tokens = draftTokens(draft);
      const def = tokens?.[name];
      if (!isJsonObject(def)) throw new Error(`No token "${name}"`);
      if (theme === null) {
        if (value === undefined) {
          if (Object.hasOwn(def, 'value')) delete def['value'];
        } else if (!Object.hasOwn(def, 'value') || !deepEqual(def['value'], value))
          def['value'] = cloneJson(value);
        return;
      }
      const values = isJsonObject(def['values']) ? def['values'] : undefined;
      if (value === undefined) {
        if (values === undefined || !Object.hasOwn(values, theme)) return;
        delete values[theme];
        if (Object.keys(values).length === 0) delete def['values'];
        return;
      }
      if (values === undefined) def['values'] = { [theme]: cloneJson(value) };
      else if (!Object.hasOwn(values, theme) || !deepEqual(values[theme], value))
        values[theme] = cloneJson(value);
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

/**
 * Renames a token, keeping its place in the file, and updates every `{"$token": from}` in the
 * project (alias tokens, props, params, overrides, keyframes, action arguments, gradient stops).
 */
export function renameToken(from: string, to: string): Command {
  if (!isTokenName(to)) throw new Error(`"${to}" is not a valid token name`);
  return {
    label: `Rename token ${from} to ${to}`,
    run(draft) {
      const base = baseTokens(draft);
      if (base === undefined || !Object.hasOwn(base, from)) throw new Error(`No token "${from}"`);
      if (from === to) return;
      if (Object.hasOwn(base, to)) throw new Error(`Token "${to}" already exists`);
      for (const doc of draft.base.listDocs()) {
        const edits = findLeafEdits(doc.data, (v, k) =>
          k === '$token' && v === from ? to : undefined,
        );
        if (edits.length > 0) applyLeafEdits(draft.doc(doc.id) as JsonObject, edits);
      }
      const tokens = draftTokens(draft);
      if (tokens !== undefined) renameKeyInPlace(tokens, from, to);
    },
  };
}

/** Deletes a token. References to it are left for validation to report (`ref.unknownToken`). */
export function deleteToken(name: string): Command {
  return {
    label: `Delete token ${name}`,
    run(draft) {
      const tokens = draftTokens(draft);
      if (tokens === undefined || !Object.hasOwn(tokens, name))
        throw new Error(`No token "${name}"`);
      delete tokens[name];
    },
  };
}

// ---- strings ---------------------------------------------------------------------------------

/** Every locale of the project plus every locale that has a strings document. */
function allLocales(draft: DraftProject): { locales: string[]; defaultLocale: string | undefined } {
  const project = draft.base.listDocs('project')[0]?.data;
  const locales = new Set<string>();
  const listed = project?.['locales'];
  if (Array.isArray(listed)) for (const l of listed) if (typeof l === 'string') locales.add(l);
  for (const doc of draft.base.listDocs('strings')) {
    const l = doc.data['locale'];
    if (typeof l === 'string') locales.add(l);
  }
  const def = project?.['defaultLocale'];
  return { locales: [...locales], defaultLocale: typeof def === 'string' ? def : undefined };
}

/** The file of a locale's translations (04 § 4.1). */
export function stringsPath(locale: string): string {
  return `locales/${locale}.strings.json`;
}

/** The draft `strings` map of a locale, creating `locales/<locale>.strings.json` if needed. */
function draftStrings(
  draft: DraftProject,
  locale: string,
  create: boolean,
): JsonObject | undefined {
  const id = stringsDocId(locale);
  let doc = draft.doc(id);
  if (doc === undefined) {
    if (!create) return undefined;
    draft.addDoc({
      id,
      kind: 'strings',
      path: stringsPath(locale),
      data: { format: 'hmicraft.strings', formatVersion: 1, locale, strings: {} },
    });
    doc = draft.doc(id) as JsonObject;
  }
  if (!isJsonObject(doc['strings'])) doc['strings'] = {};
  return doc['strings'] as JsonObject;
}

function baseStrings(draft: DraftProject, locale: string): JsonObject | undefined {
  const strings = draft.base.getDoc(stringsDocId(locale))?.data['strings'];
  return isJsonObject(strings) ? strings : undefined;
}

/**
 * Sets one translation (`undefined` removes it). Creates the locale's strings document if it
 * does not exist. Pass a `coalesceKey` while a cell is being typed in.
 */
export function setString(
  locale: string,
  key: string,
  value: string | undefined,
  opts: { coalesceKey?: string } = {},
): Command {
  if (!isStringKey(key)) throw new Error(`"${key}" is not a valid translation key`);
  const cmd: Command = {
    label: value === undefined ? `Remove ${key} (${locale})` : `Change ${key} (${locale})`,
    run(draft) {
      const strings = draftStrings(draft, locale, value !== undefined);
      if (strings === undefined) return;
      if (value === undefined) {
        if (Object.hasOwn(strings, key)) delete strings[key];
      } else if (strings[key] !== value) strings[key] = value;
    },
  };
  if (opts.coalesceKey !== undefined) cmd.coalesceKey = opts.coalesceKey;
  return cmd;
}

/**
 * Adds `key` to every locale (or to `only` those) where it is missing: `defaultText` in the
 * default locale, `""` elsewhere (reported as a missing translation until filled). Existing
 * translations are kept; missing strings documents are created. A locale whose file cannot be read
 * is left out: once repaired, that file shows the key as missing.
 */
export function addKeyToLocales(
  draft: DraftProject,
  key: string,
  defaultText: string,
  only?: readonly string[],
): void {
  const { locales, defaultLocale } = allLocales(draft);
  for (const locale of locales) {
    if (only !== undefined && !only.includes(locale)) continue;
    const base = baseStrings(draft, locale);
    if (base !== undefined && Object.hasOwn(base, key)) continue;
    if (locale !== defaultLocale && draft.base.unreadable(stringsPath(locale)) !== undefined)
      continue;
    const strings = draftStrings(draft, locale, true) as JsonObject;
    strings[key] = locale === defaultLocale ? defaultText : '';
  }
}

/**
 * Adds a translation key to every locale file (07 § 7.16): `defaultLocaleText` in the default
 * locale, `""` in the others (the lint rule reports them as missing until translated). Throws if
 * the default locale already has the key.
 */
export function addStringKey(key: string, defaultLocaleText: string): Command {
  if (!isStringKey(key)) throw new Error(`"${key}" is not a valid translation key`);
  return {
    label: `Add string key ${key}`,
    run(draft) {
      const { defaultLocale } = allLocales(draft);
      if (defaultLocale === undefined) throw new Error('The project has no default locale');
      const existing = baseStrings(draft, defaultLocale);
      if (existing !== undefined && Object.hasOwn(existing, key))
        throw new Error(`String key "${key}" already exists`);
      addKeyToLocales(draft, key, defaultLocaleText);
    },
  };
}

/**
 * Renames a translation key in every locale file (keeping its place) and updates every `$t`
 * reference and every `t('<key>', …)` call in expressions.
 */
export function renameStringKey(from: string, to: string): Command {
  if (!isStringKey(to)) throw new Error(`"${to}" is not a valid translation key`);
  return {
    label: `Rename string key ${from} to ${to}`,
    run(draft) {
      if (from === to) return;
      const docs = draft.base.listDocs('strings');
      const maps = docs.map((d) => d.data['strings']).filter(isJsonObject);
      if (!maps.some((m) => Object.hasOwn(m, from))) throw new Error(`No string key "${from}"`);
      if (maps.some((m) => Object.hasOwn(m, to)))
        throw new Error(`String key "${to}" already exists`);
      for (const doc of draft.base.listDocs()) {
        if (doc.kind === 'strings' || doc.kind === 'asset') continue;
        const edits = findLeafEdits(doc.data, (v, k) => {
          if (k === '$t') return v === from ? to : undefined;
          return isExpressionKey(k) ? renameStringKeyInExpression(v, from, to) : undefined;
        });
        if (edits.length > 0) applyLeafEdits(draft.doc(doc.id) as JsonObject, edits);
      }
      for (const doc of docs) {
        const strings = draft.doc(doc.id)?.['strings'];
        if (isJsonObject(strings)) renameKeyInPlace(strings, from, to);
      }
    },
  };
}

/** Deletes a translation key from every locale file. References are left for validation. */
export function deleteStringKey(key: string): Command {
  return {
    label: `Delete string key ${key}`,
    run(draft) {
      for (const doc of draft.base.listDocs('strings')) {
        const strings = draft.doc(doc.id)?.['strings'];
        if (isJsonObject(strings) && Object.hasOwn(strings, key)) delete strings[key];
      }
    },
  };
}

// ---- locales and themes ----------------------------------------------------------------------

const LOCALE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const THEME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** True for a locale code the project format accepts (BCP 47 tag, e.g. `de-DE`; 02 § 2.11). */
export function isLocaleCode(code: string): boolean {
  return LOCALE_RE.test(code);
}

/** The draft project document (to edit `locales`, `themes` and their defaults). */
function draftProject(draft: DraftProject): JsonObject {
  const base = draft.base.listDocs('project')[0];
  const doc = base === undefined ? undefined : draft.doc(base.id);
  if (doc === undefined) throw new Error('The project has no project document');
  return doc;
}

function stringList(v: JsonValue | undefined): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Adds a locale (02 § 2.11, 07 § 7.16): appends it to `project.locales` and creates its empty
 * `locales/<locale>.strings.json`, so every key shows as a missing translation until filled.
 */
export function addLocale(locale: string): Command {
  if (!isLocaleCode(locale)) throw new Error(`"${locale}" is not a locale code (e.g. de-DE)`);
  return {
    label: `Add locale ${locale}`,
    run(draft) {
      const project = draftProject(draft);
      const locales = stringList(project['locales']);
      if (locales.includes(locale)) throw new Error(`The project already has locale "${locale}"`);
      project['locales'] = [...locales, locale];
      draftStrings(draft, locale, true);
    },
  };
}

/**
 * Removes a locale: drops it from `project.locales` and deletes its strings document (the file
 * goes to the trash on save). The default locale cannot be removed. `setLocale` actions naming it
 * are left for validation to report.
 */
export function removeLocale(locale: string): Command {
  return {
    label: `Remove locale ${locale}`,
    run(draft) {
      const project = draftProject(draft);
      const locales = stringList(project['locales']);
      if (!locales.includes(locale)) throw new Error(`The project has no locale "${locale}"`);
      if (project['defaultLocale'] === locale)
        throw new Error(`"${locale}" is the default locale; choose another default first`);
      project['locales'] = locales.filter((l) => l !== locale);
      if (draft.base.getDoc(stringsDocId(locale)) !== undefined)
        draft.removeDoc(stringsDocId(locale));
    },
  };
}

/** Makes one of the project's locales the default (the source language of the string table). */
export function setDefaultLocale(locale: string): Command {
  return {
    label: `Default locale ${locale}`,
    run(draft) {
      const project = draftProject(draft);
      if (!stringList(project['locales']).includes(locale))
        throw new Error(`The project has no locale "${locale}"`);
      project['defaultLocale'] = locale;
    },
  };
}

/**
 * Adds a theme (02 § 2.10): appends it to `project.themes` and starts it as a copy of `copyFrom`
 * (default: the default theme): every token with a value for that theme gets the same value for
 * the new one, so every token resolves in the new theme at once. Tokens with only a `value` need
 * nothing.
 */
export function addTheme(name: string, copyFrom?: string): Command {
  if (!THEME_RE.test(name)) throw new Error(`"${name}" is not a valid theme name`);
  return {
    label: `Add theme ${name}`,
    run(draft) {
      const project = draftProject(draft);
      const themes = stringList(project['themes']);
      if (themes.includes(name)) throw new Error(`The project already has theme "${name}"`);
      const from = copyFrom ?? project['defaultTheme'];
      if (copyFrom !== undefined && !themes.includes(copyFrom))
        throw new Error(`The project has no theme "${copyFrom}"`);
      project['themes'] = [...themes, name];
      const base = baseTokens(draft);
      if (base === undefined || typeof from !== 'string') return;
      for (const [token, def] of Object.entries(base)) {
        if (!isJsonObject(def) || !isJsonObject(def['values'])) continue;
        const value = def['values'][from];
        if (value === undefined || Object.hasOwn(def['values'], name)) continue;
        const tokens = draftTokens(draft) as JsonObject;
        ((tokens[token] as JsonObject)['values'] as JsonObject)[name] = cloneJson(value);
      }
    },
  };
}

/**
 * Removes a theme: drops it from `project.themes` and every token's per-theme value for it. The
 * default theme cannot be removed. `setTheme` actions naming it are left for validation.
 */
export function removeTheme(name: string): Command {
  return {
    label: `Remove theme ${name}`,
    run(draft) {
      const project = draftProject(draft);
      const themes = stringList(project['themes']);
      if (!themes.includes(name)) throw new Error(`The project has no theme "${name}"`);
      if (project['defaultTheme'] === name)
        throw new Error(`"${name}" is the default theme; choose another default first`);
      project['themes'] = themes.filter((t) => t !== name);
      const base = baseTokens(draft);
      if (base === undefined) return;
      for (const [token, def] of Object.entries(base)) {
        if (
          !isJsonObject(def) ||
          !isJsonObject(def['values']) ||
          !Object.hasOwn(def['values'], name)
        )
          continue;
        const tokens = draftTokens(draft) as JsonObject;
        const values = (tokens[token] as JsonObject)['values'] as JsonObject;
        delete values[name];
        if (Object.keys(values).length === 0) delete (tokens[token] as JsonObject)['values'];
      }
    },
  };
}

/** Makes one of the project's themes the default (the theme Play starts in). */
export function setDefaultTheme(name: string): Command {
  return {
    label: `Default theme ${name}`,
    run(draft) {
      const project = draftProject(draft);
      if (!stringList(project['themes']).includes(name))
        throw new Error(`The project has no theme "${name}"`);
      project['defaultTheme'] = name;
    },
  };
}
