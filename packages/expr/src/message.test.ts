import { describe, expect, it } from 'vitest';

import { formatMessage, hasPluralForms, parseMessage } from './message';
import { valueToString } from './values';
import type { Value } from './api';

const fmt = (template: string, locale: string, args: Record<string, unknown>): string =>
  formatMessage(
    template,
    locale,
    (name) => (Object.hasOwn(args, name) ? { value: args[name] } : undefined),
    (v) => valueToString(v as Value),
  );

describe('02.11 string templates: placeholders', () => {
  it('fills {name} and keeps missing ones and other braces as written', () => {
    expect(fmt('{n} of {m}', 'en-US', { n: 3 })).toBe('3 of {m}');
    expect(fmt('{ n } {1} {n', 'en-US', { n: 3 })).toBe('{ n } {1} {n');
    expect(fmt('no args', 'en-US', {})).toBe('no args');
    expect(fmt('#1 {n}', 'en-US', { n: true })).toBe('#1 true');
  });
});

describe('02.11 plural forms', () => {
  const tracks = '{n, plural, one {# track} other {# tracks}}';

  it('selects the CLDR category of the locale', () => {
    expect(fmt(tracks, 'en-US', { n: 1 })).toBe('1 track');
    expect(fmt(tracks, 'en-US', { n: 0 })).toBe('0 tracks');
    expect(fmt(tracks, 'en-US', { n: 2.5 })).toBe('2.5 tracks');
    expect(fmt('{n, plural, one {# Titel} other {# Titel}}', 'de-DE', { n: 1 })).toBe('1 Titel');
    const ru = '{n, plural, one {# трек} few {# трека} many {# треков} other {# трека}}';
    expect(fmt(ru, 'ru-RU', { n: 1 })).toBe('1 трек');
    expect(fmt(ru, 'ru-RU', { n: 3 })).toBe('3 трека');
    expect(fmt(ru, 'ru-RU', { n: 11 })).toBe('11 треков');
    expect(fmt(ru, 'ru-RU', { n: 1.5 })).toBe('1.5 трека');
  });

  it('exact cases win over categories; offset shifts the category and #', () => {
    const t = '{n, plural, =0 {no tracks} =1 {just one} one {# track} other {# tracks}}';
    expect(fmt(t, 'en-US', { n: 0 })).toBe('no tracks');
    expect(fmt(t, 'en-US', { n: 1 })).toBe('just one');
    expect(fmt(t, 'en-US', { n: 7 })).toBe('7 tracks');
    const guests =
      '{n, plural, offset:1 =0 {nobody} =1 {{host}} one {{host} and # other} other {{host} and # others}}';
    expect(fmt(guests, 'en-US', { n: 1, host: 'Ann' })).toBe('Ann');
    expect(fmt(guests, 'en-US', { n: 2, host: 'Ann' })).toBe('Ann and 1 other');
    expect(fmt(guests, 'en-US', { n: 5, host: 'Ann' })).toBe('Ann and 4 others');
  });

  it('nests placeholders and plurals; # belongs to the innermost plural', () => {
    const t =
      '{a, plural, one {# album, {b, plural, one {# song} other {# songs}}} other {# albums}}';
    expect(fmt(t, 'en-US', { a: 1, b: 3 })).toBe('1 album, 3 songs');
    expect(fmt(t, 'en-US', { a: 2, b: 3 })).toBe('2 albums');
    expect(fmt('{n, plural, other {# {unit}}}', 'en-US', { n: 3, unit: 'km' })).toBe('3 km');
  });

  it('accepts decimal strings; other values select "other"', () => {
    expect(fmt(tracks, 'en-US', { n: '1' })).toBe('1 track');
    expect(fmt(tracks, 'en-US', { n: ' 1.0 ' })).toBe('1 track');
    expect(fmt(tracks, 'en-US', { n: 'many' })).toBe('many tracks');
    expect(fmt(tracks, 'en-US', { n: null })).toBe(' tracks');
    expect(fmt(tracks, 'en-US', { n: true })).toBe('true tracks');
  });

  it('keeps a plural block whose arg is missing as written', () => {
    expect(fmt(`${tracks}!`, 'en-US', {})).toBe(`${tracks}!`);
  });

  it('reports malformed plural blocks and then only fills placeholders', () => {
    const bad = [
      '{n, plural, one {# track}}',
      '{n, plural, one {# track} other {# tracks}',
      '{n, plural, one # track other {x}}',
      '{n, plural, single {x} other {y}}',
      '{n, plural, one {x} one {y} other {z}}',
      '{n, plural, =x {x} other {y}}',
      '{n, plural, offset:x other {y}}',
      '{n, plural, other {unclosed}',
    ];
    for (const t of bad) {
      const p = parseMessage(t);
      expect(p.ok, t).toBe(false);
      if (!p.ok) expect(p.start).toBeGreaterThanOrEqual(0);
    }
    expect(fmt('{n, plural, one {#}} for {who}', 'en-US', { n: 1, who: 'you' })).toBe(
      '{n, plural, one {#}} for you',
    );
  });

  it('literal braces inside a case must balance; select is not supported (literal)', () => {
    expect(fmt('{n, plural, other {a { b } c}}', 'en-US', { n: 2 })).toBe('a { b } c');
    expect(fmt('{g, select, a {x} other {y}}', 'en-US', { g: 'a' })).toBe(
      '{g, select, a {x} other {y}}',
    );
    expect(hasPluralForms('{n,plural,other{x}}')).toBe(true);
    expect(hasPluralForms('{n} items')).toBe(false);
  });
});
