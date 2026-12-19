import { describe, expect, it } from 'vitest';

import {
  PLURAL_LANGUAGES,
  hasPluralRules,
  pluralCategories,
  pluralCategory,
  type PluralCategory,
} from './plural';

/** Integers 0–250, round thousands and millions, and decimals with at most 3 digits. */
const SAMPLES: readonly number[] = [
  ...Array.from({ length: 251 }, (_, i) => i),
  1000,
  1001,
  2000,
  10000,
  20000,
  21000,
  100000,
  101000,
  1000000,
  1000001,
  2000000,
  3000000,
  0.1,
  0.2,
  0.5,
  1.1,
  1.5,
  2.1,
  2.5,
  3.25,
  5.5,
  10.1,
  11.11,
  12.5,
  21.3,
  101.1,
  0.01,
  0.11,
  0.21,
  1.01,
  1.02,
  1.12,
  2.03,
  3.04,
  7.11,
  0.001,
];

/**
 * 02 § 2.11 plural forms use fixed CLDR data (05 § 5.15). This checks the table against the
 * engine's ICU (`Intl.PluralRules`) for every language both know. Intl rounds to 3 fraction
 * digits, so the samples have at most 3.
 */
describe('02.11 plural rules match CLDR (Intl.PluralRules)', () => {
  const known = PLURAL_LANGUAGES.filter(
    (lang) => lang !== 'root' && Intl.PluralRules.supportedLocalesOf([lang]).length > 0,
  );

  it('the engine knows most of the table', () => {
    expect(known.length).toBeGreaterThan(100);
  });

  for (const lang of known) {
    it(lang, () => {
      const intl = new Intl.PluralRules(lang);
      const mismatches: string[] = [];
      for (const x of SAMPLES) {
        const want = intl.select(x);
        const got = pluralCategory(lang, x);
        if (want !== got) mismatches.push(`${x}: ${got} (Intl: ${want})`);
      }
      expect(mismatches).toEqual([]);
      const used = new Set<string>(intl.resolvedOptions().pluralCategories);
      expect(new Set<string>(pluralCategories(lang))).toEqual(used);
    });
  }
});

describe('02.11 plural rules: lookup and operands', () => {
  const cat = (locale: string, x: number): PluralCategory => pluralCategory(locale, x);

  it('looks up the exact tag, then the language, else root', () => {
    expect(cat('en-US', 1)).toBe('one');
    expect(cat('de-DE', 1)).toBe('one');
    expect(cat('de_AT', 2)).toBe('other');
    // pt-PT has rules of its own: 0 is "other" there, "one" in pt-BR.
    expect(cat('pt-BR', 0)).toBe('one');
    expect(cat('pt-PT', 0)).toBe('other');
    expect(cat('ja-JP', 1)).toBe('other');
    expect(hasPluralRules('ja-JP')).toBe(true);
    expect(hasPluralRules('xx-YY')).toBe(false);
    expect(cat('xx-YY', 1)).toBe('other');
    expect(pluralCategories('xx')).toEqual(['other']);
  });

  it('uses the absolute value and the visible fraction digits', () => {
    expect(cat('en-US', -1)).toBe('one');
    expect(cat('en-US', 1.5)).toBe('other');
    expect(cat('ru-RU', 21)).toBe('one');
    expect(cat('ru-RU', 22)).toBe('few');
    expect(cat('ru-RU', 25)).toBe('many');
    expect(cat('ru-RU', 1.5)).toBe('other');
    expect(cat('fr-FR', 1.5)).toBe('one');
    expect(cat('fr-FR', 1000000)).toBe('many');
    expect(cat('pl-PL', 112)).toBe('many');
    expect(cat('ar', 103)).toBe('few');
    // Beyond 2^53 the modulos still come from the exact digits.
    expect(cat('ru-RU', 1e21 + 0)).toBe('many');
    // Tiny numbers have many fraction digits (no rounding, unlike Intl).
    expect(cat('lt', 0.0000001)).toBe('many');
    expect(cat('en-US', Number.NaN)).toBe('other');
  });
});
