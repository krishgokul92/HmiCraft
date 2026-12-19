/**
 * CLDR plural rules (cardinals) for plural forms in strings (P1, 02 § 2.11). Fixed data, not
 * `Intl.PluralRules`, so every engine picks the same form (05 § 5.15); the tests check the table
 * against the `Intl.PluralRules` of the engine they run on.
 *
 * The rules are CLDR's `plurals.xml` (cardinal) for plain numbers, i.e. the compact-decimal
 * exponent operand `e` is always 0. Operands come from the number's shortest round-trip decimal
 * digits (06 § 6.5 `str`), without rounding: `n` absolute value, `i` integer digits, `v` number of
 * fraction digits, `f` fraction digits as an integer (`t` = `f`, `w` = `v`: a number has no
 * trailing zeros).
 *
 * Lookup of a BCP 47 tag (case-insensitive, `-` or `_`): the exact tag (only `pt-PT` has rules of
 * its own), then its language subtag; a language without rules uses CLDR's root rules (`other`
 * only).
 */
import { decimalOf } from './decimal';

/** CLDR plural categories, in CLDR order. */
export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

export const PLURAL_CATEGORIES: readonly PluralCategory[] = [
  'zero',
  'one',
  'two',
  'few',
  'many',
  'other',
];

/** CLDR operands of a number, with the modulos the rules use. */
interface Operands {
  /** `n` is an integer (no fraction digits). */
  readonly int: boolean;
  /** `i`: the integer digits (approximate beyond 2^53; only compared with small numbers). */
  readonly i: number;
  /** `v`: number of visible fraction digits. */
  readonly v: number;
  /** `f` (= `t`): the fraction digits as an integer. */
  readonly f: number;
  /** `i % m`, exact from the digits. */
  im(m: number): number;
  /** `n % m`: `i % m` for integers, NaN otherwise (never equal to an integer, as in CLDR). */
  nm(m: number): number;
  /** `f % m`, exact from the digits. */
  fm(m: number): number;
  /** `n = k` (integers only). */
  is(...k: number[]): boolean;
}

/** Last up to 7 digits of a digit string, as a number (enough for every modulo CLDR uses). */
function tail(digits: string): number {
  return digits === '' ? 0 : Number(digits.slice(-7));
}

function operandsOf(x: number): Operands {
  const { digits, point } = decimalOf(Math.abs(x));
  const intDigits =
    point <= 0 ? '' : digits.length >= point ? digits.slice(0, point) : digits.padEnd(point, '0');
  const fracDigits =
    point >= digits.length ? '' : point >= 0 ? digits.slice(point) : '0'.repeat(-point) + digits;
  const int = fracDigits === '';
  const i = intDigits === '' ? 0 : Number(intDigits);
  const iTail = tail(intDigits);
  const fTail = tail(fracDigits);
  return {
    int,
    i,
    v: fracDigits.length,
    f: fracDigits === '' ? 0 : Number(fracDigits),
    im: (m) => iTail % m,
    nm: (m) => (int ? iTail % m : NaN),
    fm: (m) => fTail % m,
    is: (...k) => int && k.includes(i),
  };
}

/** `x` in a..b (integers only), like CLDR ranges. */
function inRange(x: number, a: number, b: number): boolean {
  return Number.isInteger(x) && x >= a && x <= b;
}

/** A rule set: the category of a number's operands, and the categories it can give. */
interface RuleSet {
  readonly categories: readonly PluralCategory[];
  readonly select: (o: Operands) => PluralCategory;
}

/** `e = 0 and i != 0 and i % 1000000 = 0 and v = 0` (the `many` of es, fr, it, pt…; e is 0). */
const millions = (o: Operands): boolean => o.v === 0 && o.i !== 0 && o.im(1000000) === 0;

const RULES: Readonly<Record<string, RuleSet>> = {
  other: { categories: ['other'], select: () => 'other' },
  am: {
    categories: ['one', 'other'],
    select: (o) => (o.i === 0 || o.is(1) ? 'one' : 'other'),
  },
  ff: {
    categories: ['one', 'other'],
    select: (o) => (o.i === 0 || o.i === 1 ? 'one' : 'other'),
  },
  pt: {
    categories: ['one', 'many', 'other'],
    select: (o) => (o.i === 0 || o.i === 1 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  en: {
    categories: ['one', 'other'],
    select: (o) => (o.i === 1 && o.v === 0 ? 'one' : 'other'),
  },
  it: {
    categories: ['one', 'many', 'other'],
    select: (o) => (o.i === 1 && o.v === 0 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  es: {
    categories: ['one', 'many', 'other'],
    select: (o) => (o.is(1) ? 'one' : millions(o) ? 'many' : 'other'),
  },
  fr: {
    categories: ['one', 'many', 'other'],
    select: (o) => (o.i === 0 || o.i === 1 ? 'one' : millions(o) ? 'many' : 'other'),
  },
  si: {
    categories: ['one', 'other'],
    select: (o) => (o.is(0, 1) || (o.i === 0 && o.f === 1) ? 'one' : 'other'),
  },
  ak: {
    categories: ['one', 'other'],
    select: (o) => (o.is(0, 1) ? 'one' : 'other'),
  },
  tzm: {
    categories: ['one', 'other'],
    select: (o) => (o.is(0, 1) || (o.int && inRange(o.i, 11, 99)) ? 'one' : 'other'),
  },
  af: {
    categories: ['one', 'other'],
    select: (o) => (o.is(1) ? 'one' : 'other'),
  },
  da: {
    categories: ['one', 'other'],
    select: (o) => (o.is(1) || (o.f !== 0 && (o.i === 0 || o.i === 1)) ? 'one' : 'other'),
  },
  is: {
    categories: ['one', 'other'],
    select: (o) =>
      (o.f === 0 && o.im(10) === 1 && o.im(100) !== 11) || (o.fm(10) === 1 && o.fm(100) !== 11)
        ? 'one'
        : 'other',
  },
  mk: {
    categories: ['one', 'other'],
    select: (o) =>
      (o.v === 0 && o.im(10) === 1 && o.im(100) !== 11) || (o.fm(10) === 1 && o.fm(100) !== 11)
        ? 'one'
        : 'other',
  },
  ceb: {
    categories: ['one', 'other'],
    select: (o) =>
      (o.v === 0 && (o.i === 1 || o.i === 2 || o.i === 3)) ||
      (o.v === 0 && ![4, 6, 9].includes(o.im(10))) ||
      (o.v !== 0 && ![4, 6, 9].includes(o.fm(10)))
        ? 'one'
        : 'other',
  },
  lv: {
    categories: ['zero', 'one', 'other'],
    select: (o) => {
      if (o.nm(10) === 0 || inRange(o.nm(100), 11, 19) || (o.v === 2 && inRange(o.fm(100), 11, 19)))
        return 'zero';
      if (
        (o.nm(10) === 1 && o.nm(100) !== 11) ||
        (o.v === 2 && o.fm(10) === 1 && o.fm(100) !== 11) ||
        (o.v !== 2 && o.fm(10) === 1)
      )
        return 'one';
      return 'other';
    },
  },
  lag: {
    categories: ['zero', 'one', 'other'],
    select: (o) => (o.is(0) ? 'zero' : (o.i === 0 || o.i === 1) && !o.is(0) ? 'one' : 'other'),
  },
  ksh: {
    categories: ['zero', 'one', 'other'],
    select: (o) => (o.is(0) ? 'zero' : o.is(1) ? 'one' : 'other'),
  },
  he: {
    categories: ['one', 'two', 'other'],
    select: (o) =>
      (o.i === 1 && o.v === 0) || (o.i === 0 && o.v !== 0)
        ? 'one'
        : o.i === 2 && o.v === 0
          ? 'two'
          : 'other',
  },
  iu: {
    categories: ['one', 'two', 'other'],
    select: (o) => (o.is(1) ? 'one' : o.is(2) ? 'two' : 'other'),
  },
  shi: {
    categories: ['one', 'few', 'other'],
    select: (o) => (o.i === 0 || o.is(1) ? 'one' : o.int && inRange(o.i, 2, 10) ? 'few' : 'other'),
  },
  ro: {
    categories: ['one', 'few', 'other'],
    select: (o) =>
      o.i === 1 && o.v === 0
        ? 'one'
        : o.v !== 0 || o.is(0) || (!o.is(1) && inRange(o.nm(100), 1, 19))
          ? 'few'
          : 'other',
  },
  bs: {
    categories: ['one', 'few', 'other'],
    select: (o) => {
      if ((o.v === 0 && o.im(10) === 1 && o.im(100) !== 11) || (o.fm(10) === 1 && o.fm(100) !== 11))
        return 'one';
      if (
        (o.v === 0 && inRange(o.im(10), 2, 4) && !inRange(o.im(100), 12, 14)) ||
        (inRange(o.fm(10), 2, 4) && !inRange(o.fm(100), 12, 14))
      )
        return 'few';
      return 'other';
    },
  },
  gd: {
    categories: ['one', 'two', 'few', 'other'],
    select: (o) =>
      o.is(1, 11)
        ? 'one'
        : o.is(2, 12)
          ? 'two'
          : o.int && (inRange(o.i, 3, 10) || inRange(o.i, 13, 19))
            ? 'few'
            : 'other',
  },
  sl: {
    categories: ['one', 'two', 'few', 'other'],
    select: (o) =>
      o.v === 0 && o.im(100) === 1
        ? 'one'
        : o.v === 0 && o.im(100) === 2
          ? 'two'
          : (o.v === 0 && inRange(o.im(100), 3, 4)) || o.v !== 0
            ? 'few'
            : 'other',
  },
  dsb: {
    categories: ['one', 'two', 'few', 'other'],
    select: (o) =>
      (o.v === 0 && o.im(100) === 1) || o.fm(100) === 1
        ? 'one'
        : (o.v === 0 && o.im(100) === 2) || o.fm(100) === 2
          ? 'two'
          : (o.v === 0 && inRange(o.im(100), 3, 4)) || inRange(o.fm(100), 3, 4)
            ? 'few'
            : 'other',
  },
  cs: {
    categories: ['one', 'few', 'many', 'other'],
    select: (o) =>
      o.i === 1 && o.v === 0
        ? 'one'
        : inRange(o.i, 2, 4) && o.v === 0
          ? 'few'
          : o.v !== 0
            ? 'many'
            : 'other',
  },
  pl: {
    categories: ['one', 'few', 'many', 'other'],
    select: (o) => {
      if (o.i === 1 && o.v === 0) return 'one';
      if (o.v === 0 && inRange(o.im(10), 2, 4) && !inRange(o.im(100), 12, 14)) return 'few';
      if (
        (o.v === 0 && o.i !== 1 && inRange(o.im(10), 0, 1)) ||
        (o.v === 0 && inRange(o.im(10), 5, 9)) ||
        (o.v === 0 && inRange(o.im(100), 12, 14))
      )
        return 'many';
      return 'other';
    },
  },
  be: {
    categories: ['one', 'few', 'many', 'other'],
    select: (o) => {
      if (o.nm(10) === 1 && o.nm(100) !== 11) return 'one';
      if (inRange(o.nm(10), 2, 4) && !inRange(o.nm(100), 12, 14)) return 'few';
      if (o.nm(10) === 0 || inRange(o.nm(10), 5, 9) || inRange(o.nm(100), 11, 14)) return 'many';
      return 'other';
    },
  },
  lt: {
    categories: ['one', 'few', 'many', 'other'],
    select: (o) => {
      if (o.nm(10) === 1 && !inRange(o.nm(100), 11, 19)) return 'one';
      if (inRange(o.nm(10), 2, 9) && !inRange(o.nm(100), 11, 19)) return 'few';
      if (o.f !== 0) return 'many';
      return 'other';
    },
  },
  ru: {
    categories: ['one', 'few', 'many', 'other'],
    select: (o) => {
      if (o.v === 0 && o.im(10) === 1 && o.im(100) !== 11) return 'one';
      if (o.v === 0 && inRange(o.im(10), 2, 4) && !inRange(o.im(100), 12, 14)) return 'few';
      if (
        (o.v === 0 && o.im(10) === 0) ||
        (o.v === 0 && inRange(o.im(10), 5, 9)) ||
        (o.v === 0 && inRange(o.im(100), 11, 14))
      )
        return 'many';
      return 'other';
    },
  },
  br: {
    categories: ['one', 'two', 'few', 'many', 'other'],
    select: (o) => {
      const n10 = o.nm(10);
      const n100 = o.nm(100);
      if (n10 === 1 && ![11, 71, 91].includes(n100)) return 'one';
      if (n10 === 2 && ![12, 72, 92].includes(n100)) return 'two';
      if (
        (inRange(n10, 3, 4) || n10 === 9) &&
        !inRange(n100, 10, 19) &&
        !inRange(n100, 70, 79) &&
        !inRange(n100, 90, 99)
      )
        return 'few';
      if (o.int && o.i !== 0 && o.nm(1000000) === 0) return 'many';
      return 'other';
    },
  },
  mt: {
    categories: ['one', 'two', 'few', 'many', 'other'],
    select: (o) =>
      o.is(1)
        ? 'one'
        : o.is(2)
          ? 'two'
          : o.is(0) || inRange(o.nm(100), 3, 10)
            ? 'few'
            : inRange(o.nm(100), 11, 19)
              ? 'many'
              : 'other',
  },
  ga: {
    categories: ['one', 'two', 'few', 'many', 'other'],
    select: (o) =>
      o.is(1)
        ? 'one'
        : o.is(2)
          ? 'two'
          : o.int && inRange(o.i, 3, 6)
            ? 'few'
            : o.int && inRange(o.i, 7, 10)
              ? 'many'
              : 'other',
  },
  gv: {
    categories: ['one', 'two', 'few', 'many', 'other'],
    select: (o) =>
      o.v === 0 && o.im(10) === 1
        ? 'one'
        : o.v === 0 && o.im(10) === 2
          ? 'two'
          : o.v === 0 && [0, 20, 40, 60, 80].includes(o.im(100))
            ? 'few'
            : o.v !== 0
              ? 'many'
              : 'other',
  },
  kw: {
    categories: ['zero', 'one', 'two', 'few', 'many', 'other'],
    select: (o) => {
      if (o.is(0)) return 'zero';
      if (o.is(1)) return 'one';
      const n100 = o.nm(100);
      const n100k = o.nm(100000);
      if (
        [2, 22, 42, 62, 82].includes(n100) ||
        (o.nm(1000) === 0 &&
          (inRange(n100k, 1000, 20000) || [40000, 60000, 80000].includes(n100k))) ||
        (o.int && o.i !== 0 && o.nm(1000000) === 100000)
      )
        return 'two';
      if ([3, 23, 43, 63, 83].includes(n100)) return 'few';
      if (!o.is(1) && [1, 21, 41, 61, 81].includes(n100)) return 'many';
      return 'other';
    },
  },
  ar: {
    categories: ['zero', 'one', 'two', 'few', 'many', 'other'],
    select: (o) =>
      o.is(0)
        ? 'zero'
        : o.is(1)
          ? 'one'
          : o.is(2)
            ? 'two'
            : inRange(o.nm(100), 3, 10)
              ? 'few'
              : inRange(o.nm(100), 11, 99)
                ? 'many'
                : 'other',
  },
  cy: {
    categories: ['zero', 'one', 'two', 'few', 'many', 'other'],
    select: (o) =>
      o.is(0)
        ? 'zero'
        : o.is(1)
          ? 'one'
          : o.is(2)
            ? 'two'
            : o.is(3)
              ? 'few'
              : o.is(6)
                ? 'many'
                : 'other',
  },
};

/** Languages (and `pt-pt`) by rule set; a language listed nowhere uses `other`. */
const LANGUAGES: Readonly<Record<string, string>> = (() => {
  const groups: Record<string, string> = {
    other:
      'bm bo dz hnj id ig ii in ja jbo jv jw kde kea km ko lkt lo ms my nqo osa root sah ses sg su th to tpi vi wo yo yue zh',
    am: 'am as bn doi fa gu hi kn pcm zu',
    ff: 'ff hy kab',
    pt: 'pt',
    en: 'ast de en et fi fy gl ia io lij nl sc sv sw ur yi',
    it: 'ca it lld pt-pt scn vec',
    es: 'es',
    fr: 'fr',
    si: 'si',
    ak: 'ak bho csw guw ln mg nso pa ti wa',
    tzm: 'tzm',
    af:
      'af an asa az bal bem bez bg brx ce cgg chr ckb dv ee el eo eu fo fur gsw ha haw hu jgo jmc ' +
      'ka kaj kcg kk kkj kl ks ksb ku ky lb lg mas mgo ml mn mr nah nb nd ne nn nnh no nr ny nyn om ' +
      'or os pap ps rm rof rwk saq sd sdh seh sn so sq ss ssy st syr ta te teo tig tk tn tr ts ug uz ' +
      've vo vun wae xh xog',
    da: 'da',
    is: 'is',
    mk: 'mk',
    ceb: 'ceb fil tl',
    lv: 'lv prg',
    lag: 'lag',
    ksh: 'blo ksh',
    he: 'he iw',
    iu: 'iu naq sat se sma smi smj smn sms',
    shi: 'shi',
    ro: 'mo ro',
    bs: 'bs hr sh sr',
    gd: 'gd',
    sl: 'sl',
    dsb: 'dsb hsb',
    cs: 'cs sk',
    pl: 'pl',
    be: 'be',
    lt: 'lt',
    ru: 'ru uk',
    br: 'br',
    mt: 'mt',
    ga: 'ga',
    gv: 'gv',
    kw: 'kw',
    ar: 'ar ars',
    cy: 'cy',
  };
  const out: Record<string, string> = {};
  for (const [rule, langs] of Object.entries(groups)) {
    for (const lang of langs.split(' ')) out[lang] = rule;
  }
  return out;
})();

/** The languages (lower case; plus `pt-pt`) that have plural rules here. */
export const PLURAL_LANGUAGES: readonly string[] = Object.keys(LANGUAGES).sort();

function rulesOf(locale: string): RuleSet {
  const tag = locale.toLowerCase().replace(/_/g, '-');
  const exact = Object.hasOwn(LANGUAGES, tag) ? LANGUAGES[tag] : undefined;
  const language = tag.split('-')[0] ?? '';
  const rule =
    exact ?? (Object.hasOwn(LANGUAGES, language) ? LANGUAGES[language] : undefined) ?? 'other';
  return RULES[rule] ?? (RULES['other'] as RuleSet);
}

/** True if the locale's language has plural rules here (else only `other` and `=n` apply). */
export function hasPluralRules(locale: string): boolean {
  const tag = locale.toLowerCase().replace(/_/g, '-');
  return Object.hasOwn(LANGUAGES, tag) || Object.hasOwn(LANGUAGES, tag.split('-')[0] ?? '');
}

/** The CLDR plural category of a number in a locale. Non-finite numbers are `other`. */
export function pluralCategory(locale: string, x: number): PluralCategory {
  if (!Number.isFinite(x)) return 'other';
  return rulesOf(locale).select(operandsOf(x));
}

/** The categories a locale uses (`other` always), in CLDR order. */
export function pluralCategories(locale: string): readonly PluralCategory[] {
  return rulesOf(locale).categories;
}
