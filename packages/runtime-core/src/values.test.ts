import { describe, expect, it } from 'vitest';

import { fillPlaceholders, jsonEqual, resolveToken, str } from './values';

const tokens = {
  'palette.blue': { type: 'color', value: '#3D8BFFFF' },
  'color.accent': { type: 'color', value: { $token: 'palette.blue' } },
  'color.surface': { type: 'color', values: { day: '#FFFFFFFF', night: '#000000FF' } },
  'color.brand': { type: 'color', value: '#222222FF', values: { day: '#111111FF' } },
  'color.themed': { type: 'color', values: { night: { $token: 'color.accent' } }, value: '#0' },
  'loop.a': { type: 'color', value: { $token: 'loop.b' } },
  'loop.b': { type: 'color', value: { $token: 'loop.a' } },
  'loop.self': { type: 'color', value: { $token: 'loop.self' } },
  'broken.empty': { type: 'color' },
};

describe('02.10 token resolution', () => {
  it('02.10 uses values[theme], then value', () => {
    expect(resolveToken(tokens, 'color.surface', 'night')).toEqual({
      ok: true,
      value: '#000000FF',
    });
    expect(resolveToken(tokens, 'color.brand', 'day')).toEqual({ ok: true, value: '#111111FF' });
    expect(resolveToken(tokens, 'color.brand', 'night')).toEqual({ ok: true, value: '#222222FF' });
  });

  it('02.10 follows aliases, per theme', () => {
    expect(resolveToken(tokens, 'color.accent', 'day')).toEqual({ ok: true, value: '#3D8BFFFF' });
    expect(resolveToken(tokens, 'color.themed', 'night')).toEqual({
      ok: true,
      value: '#3D8BFFFF',
    });
  });

  it('02.10 detects alias cycles instead of looping', () => {
    expect(resolveToken(tokens, 'loop.a', 'day')).toEqual({ ok: false, reason: 'cycle' });
    expect(resolveToken(tokens, 'loop.self', 'day')).toEqual({ ok: false, reason: 'cycle' });
  });

  it('02.10 reports missing tokens and tokens without a value', () => {
    expect(resolveToken(tokens, 'nope', 'day')).toEqual({ ok: false, reason: 'missing' });
    expect(resolveToken(tokens, 'broken.empty', 'day')).toEqual({ ok: false, reason: 'noValue' });
    expect(resolveToken(tokens, 'toString', 'day')).toEqual({ ok: false, reason: 'missing' });
  });
});

describe('06 str()', () => {
  it('formats numbers in the shortest round-trip form without exponent', () => {
    expect(str(12)).toBe('12');
    expect(str(-0.5)).toBe('-0.5');
    expect(str(1.5e-7)).toBe('0.00000015');
    expect(str(-2e-10)).toBe('-0.0000000002');
    expect(str(1e21)).toBe('1e+21');
  });

  it('formats booleans, null, lists and objects', () => {
    expect(str(true)).toBe('true');
    expect(str(null)).toBe('');
    expect(str([1, 'a'])).toBe('[1,"a"]');
    expect(str({ a: 1 })).toBe('{"a":1}');
  });
});

describe('02.11 placeholders', () => {
  it('02.11 fills {name} placeholders and keeps unknown ones', () => {
    const args: Record<string, string> = { n: '3' };
    expect(fillPlaceholders('{n} of {m}', (k) => args[k])).toBe('3 of {m}');
  });
});

describe('jsonEqual', () => {
  it('compares JSON values structurally', () => {
    expect(jsonEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] })).toBe(true);
    expect(jsonEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(jsonEqual([1], { 0: 1 })).toBe(false);
    expect(jsonEqual(null, {})).toBe(false);
    expect(jsonEqual(Number.NaN, Number.NaN)).toBe(true);
  });
});
