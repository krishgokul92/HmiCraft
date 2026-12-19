/**
 * `formatTime` and `formatDuration` (06 § 6.5). Calendar fields are computed with integer
 * arithmetic (proleptic Gregorian calendar), not `Date` getters or `Intl`, so they are identical
 * on every engine. Names come from the built-in locale tables.
 */
import type { LocaleData } from './locales';

/** Civil date and time of day of a local-time millisecond count. */
export interface CivilTime {
  readonly year: number;
  /** 1–12. */
  readonly month: number;
  /** 1–31. */
  readonly day: number;
  /** 0 = Sunday. */
  readonly weekday: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const MS_PER_DAY = 86_400_000;

/** Splits a local-time epoch millisecond count into calendar fields (H. Hinnant's algorithm). */
export function civilFromMs(localMs: number): CivilTime {
  const days = Math.floor(localMs / MS_PER_DAY);
  const msOfDay = localMs - days * MS_PER_DAY;
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365,
  );
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  const year = yoe + era * 400 + (month <= 2 ? 1 : 0);
  const weekday = (((days + 4) % 7) + 7) % 7;
  const seconds = Math.floor(msOfDay / 1000);
  return {
    year,
    month,
    day,
    weekday,
    hour: Math.floor(seconds / 3600),
    minute: Math.floor(seconds / 60) % 60,
    second: seconds % 60,
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Tokens of `formatTime`, longest first. `M`/`MM` (numeric month) are an addition to the list
 * in 06 § 6.5; every other character is copied literally.
 */
const TIME_TOKENS = [
  'MMMM',
  'dddd',
  'YYYY',
  'MMM',
  'ddd',
  'HH',
  'hh',
  'mm',
  'ss',
  'DD',
  'MM',
  'H',
  'h',
  'D',
  'M',
  'A',
] as const;
type TimeToken = (typeof TIME_TOKENS)[number];

function timeToken(t: CivilTime, token: TimeToken, locale: LocaleData): string {
  const h12 = t.hour % 12 === 0 ? 12 : t.hour % 12;
  switch (token) {
    case 'HH':
      return pad2(t.hour);
    case 'H':
      return String(t.hour);
    case 'hh':
      return pad2(h12);
    case 'h':
      return String(h12);
    case 'mm':
      return pad2(t.minute);
    case 'ss':
      return pad2(t.second);
    case 'A':
      return t.hour < 12 ? locale.am : locale.pm;
    case 'D':
      return String(t.day);
    case 'DD':
      return pad2(t.day);
    case 'ddd':
      return locale.weekdaysShort[t.weekday] ?? '';
    case 'dddd':
      return locale.weekdays[t.weekday] ?? '';
    case 'M':
      return String(t.month);
    case 'MM':
      return pad2(t.month);
    case 'MMM':
      return locale.monthsShort[t.month - 1] ?? '';
    case 'MMMM':
      return locale.months[t.month - 1] ?? '';
    case 'YYYY': {
      const abs = String(Math.abs(t.year)).padStart(4, '0');
      return t.year < 0 ? `-${abs}` : abs;
    }
  }
}

/** Formats local time fields with a `formatTime` pattern. */
export function formatCivil(t: CivilTime, pattern: string, locale: LocaleData): string {
  let out = '';
  let i = 0;
  while (i < pattern.length) {
    const token = TIME_TOKENS.find((tok) => pattern.startsWith(tok, i));
    if (token === undefined) {
      out += pattern[i];
      i++;
    } else {
      out += timeToken(t, token, locale);
      i += token.length;
    }
  }
  return out;
}

const DURATION_TOKENS = ['hh', 'mm', 'ss', 'h', 'm', 's'] as const;

/**
 * `formatDuration(ms, pattern)`. The largest unit present in the pattern carries the total
 * (`m:ss` of 3,725,000 ms is `62:05`); smaller units are remainders. Fractions of a second are
 * truncated. Negative durations get a leading `-`.
 */
export function formatDurationMs(ms: number, pattern: string): string {
  const total = Math.floor(Math.abs(ms) / 1000);
  const hasHours = pattern.includes('h');
  const hasMinutes = pattern.includes('m');
  let rest = total;
  let hours = 0;
  let minutes = 0;
  if (hasHours) {
    hours = Math.floor(rest / 3600);
    rest -= hours * 3600;
  }
  if (hasMinutes) {
    minutes = Math.floor(rest / 60);
    rest -= minutes * 60;
  }
  const seconds = rest;
  let out = ms < 0 && total > 0 ? '-' : '';
  let i = 0;
  while (i < pattern.length) {
    const token = DURATION_TOKENS.find((tok) => pattern.startsWith(tok, i));
    if (token === undefined) {
      out += pattern[i];
      i++;
      continue;
    }
    i += token.length;
    switch (token) {
      case 'hh':
        out += pad2(hours);
        break;
      case 'h':
        out += String(hours);
        break;
      case 'mm':
        out += pad2(minutes);
        break;
      case 'm':
        out += String(minutes);
        break;
      case 'ss':
        out += pad2(seconds);
        break;
      case 's':
        out += String(seconds);
        break;
    }
  }
  return out;
}
