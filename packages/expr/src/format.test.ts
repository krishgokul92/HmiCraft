import { describe, expect, it } from 'vitest';
import { civilFromMs } from './datetime';
import { FORMAT_LOCALES, resolveLocale } from './index';
import { makeEnv, run, runError } from './test-utils';

// 2026-12-10T14:05:09.750Z, a Thursday.
const T = Date.UTC(2026, 11, 10, 14, 5, 9, 750);

function fmt(pattern: string, locale = 'en-US', ms = T, utcOffsetMinutes = 0): string {
  const env = makeEnv({ ms }, { locale, utcOffsetMinutes });
  return run(`formatTime(ms, '${pattern}')`, env) as string;
}

describe('06.5 formatTime', () => {
  it('06.5 formats every token', () => {
    expect(fmt('YYYY-MM-DD HH:mm:ss')).toBe('2026-12-10 14:05:09');
    expect(fmt('H h hh A')).toBe('14 2 02 PM');
    expect(fmt('D DD M MM')).toBe('10 10 12 12');
    expect(fmt('ddd dddd MMM MMMM')).toBe('Thu Thursday Dec December');
    expect(fmt('h:mm A', 'en-US', Date.UTC(2026, 0, 1, 0, 7))).toBe('12:07 AM');
    expect(fmt('h:mm A', 'en-US', Date.UTC(2026, 0, 1, 12, 0))).toBe('12:00 PM');
  });

  it('06.5 copies everything that is not a token', () => {
    expect(fmt('at HH:mm, YYYY! [x]')).toBe('at 14:05, 2026! [x]');
    expect(fmt('YYYYY')).toBe('2026Y');
    expect(fmt('dd')).toBe('dd');
  });

  it('06.5 names come from the active locale', () => {
    const pattern = 'dddd, D. MMMM YYYY (ddd, MMM) A';
    expect(fmt(pattern, 'de-DE')).toBe('Donnerstag, 10. Dezember 2026 (Do, Dez) PM');
    expect(fmt(pattern, 'fr-FR')).toBe('jeudi, 10. décembre 2026 (jeu., déc.) PM');
    expect(fmt(pattern, 'ja-JP')).toBe('木曜日, 10. 12月 2026 (木, 12月) 午後');
    expect(fmt(pattern, 'zh-CN')).toBe('星期四, 10. 十二月 2026 (周四, 12月) 下午');
    expect(fmt('A', 'ja-JP', Date.UTC(2026, 0, 1, 3))).toBe('午前');
    expect(fmt('A', 'zh-CN', Date.UTC(2026, 0, 1, 3))).toBe('上午');
  });

  it('06.5 uses the host time zone offset', () => {
    expect(fmt('YYYY-MM-DD HH:mm', 'en-US', T, 60)).toBe('2026-12-10 15:05');
    expect(fmt('YYYY-MM-DD HH:mm', 'en-US', T, 600)).toBe('2026-12-11 00:05');
    expect(fmt('YYYY-MM-DD HH:mm', 'en-US', T, -900)).toBe('2026-12-09 23:05');
  });

  it('06.5 handles dates before 1970 and leap days', () => {
    expect(fmt('YYYY-MM-DD HH:mm:ss ddd', 'en-US', Date.UTC(1969, 11, 31, 23, 59, 59))).toBe(
      '1969-12-31 23:59:59 Wed',
    );
    expect(fmt('YYYY-MM-DD ddd', 'en-US', Date.UTC(2024, 1, 29))).toBe('2024-02-29 Thu');
    expect(fmt('YYYY-MM-DD', 'en-US', Date.UTC(2000, 1, 29))).toBe('2000-02-29');
    expect(fmt('YYYY-MM-DD', 'en-US', Date.UTC(1900, 2, 1))).toBe('1900-03-01');
  });

  it('06.5 rejects out-of-range timestamps and wrong types', () => {
    expect(runError("formatTime(9000000000000000, 'HH')").code).toBe('expr.argument');
    expect(runError("formatTime('0', 'HH')").code).toBe('expr.type');
    expect(runError('formatTime(0, 1)').code).toBe('expr.type');
  });

  it('06.5 calendar fields match Date for 5,000 timestamps from 1600 to 2400', () => {
    let seed = 12345;
    const next = (): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return seed / 4294967296;
    };
    const lo = Date.UTC(1600, 0, 1);
    const hi = Date.UTC(2400, 0, 1);
    for (let i = 0; i < 5000; i++) {
      const ms = Math.floor(lo + (hi - lo) * next());
      const d = new Date(ms);
      expect(civilFromMs(ms)).toEqual({
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        weekday: d.getUTCDay(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
      });
    }
  });
});

describe('06.5 locale tables', () => {
  it('06.5 has deterministic tables for en-US, de-DE, fr-FR, ja-JP and zh-CN', () => {
    const tags = FORMAT_LOCALES.map((l) => l.tag);
    for (const tag of ['en-US', 'de-DE', 'fr-FR', 'ja-JP', 'zh-CN']) expect(tags).toContain(tag);
    for (const l of FORMAT_LOCALES) {
      expect(l.months, l.tag).toHaveLength(12);
      expect(l.monthsShort, l.tag).toHaveLength(12);
      expect(l.weekdays, l.tag).toHaveLength(7);
      expect(l.weekdaysShort, l.tag).toHaveLength(7);
    }
  });

  it('06.5 resolves exact tags, then the language, then falls back to en-US', () => {
    expect(resolveLocale('de-DE').tag).toBe('de-DE');
    expect(resolveLocale('DE-de').tag).toBe('de-DE');
    expect(resolveLocale('de_DE').tag).toBe('de-DE');
    expect(resolveLocale('de-AT').tag).toBe('de-DE');
    expect(resolveLocale('en-GB').tag).toBe('en-GB');
    expect(resolveLocale('en-AU').tag).toBe('en-US');
    expect(resolveLocale('fr-CA').tag).toBe('fr-FR');
    expect(resolveLocale('xx-YY').tag).toBe('en-US');
    expect(resolveLocale('').tag).toBe('en-US');
  });

  it('06.5 number separators per locale, including minimum grouping digits', () => {
    const fmtN = (locale: string, source: string): string =>
      run(source, makeEnv({}, { locale })) as string;
    expect(fmtN('ja-JP', 'formatNumber(1234.5, 1)')).toBe('1,234.5');
    expect(fmtN('zh-CN', 'formatNumber(1234.5, 1)')).toBe('1,234.5');
    expect(fmtN('es-ES', 'formatNumber(1234.5, 1)')).toBe('1234,5');
    expect(fmtN('es-ES', 'formatNumber(12345.5, 1)')).toBe('12.345,5');
    expect(fmtN('ru-RU', 'formatNumber(1234)')).toBe('1 234');
    expect(fmtN('xx', 'formatNumber(1234.5, 1)')).toBe('1,234.5');
  });
});
