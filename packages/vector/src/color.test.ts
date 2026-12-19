import { describe, expect, it } from 'vitest';

import { colorToCss, colorToHex8, parseColor, rgbaChannels } from './color';

describe('parseColor', () => {
  it('parses #RRGGBBAA into rgb and alpha', () => {
    expect(parseColor('#3D8BFFFF')).toEqual({ rgb: 0x3d8bff, alpha: 1 });
    expect(parseColor('#00000000')).toEqual({ rgb: 0, alpha: 0 });
    const half = parseColor('#FF000080');
    expect(half?.rgb).toBe(0xff0000);
    expect(half?.alpha).toBeCloseTo(128 / 255, 10);
  });

  it('accepts #RRGGBB as opaque and is case-insensitive', () => {
    expect(parseColor('#1b1e24')).toEqual({ rgb: 0x1b1e24, alpha: 1 });
    expect(parseColor('  #ABCDEF ')).toEqual({ rgb: 0xabcdef, alpha: 1 });
  });

  it('rejects everything else', () => {
    for (const v of [
      '#FFF',
      '#FFFFFFF',
      'red',
      'rgb(0,0,0)',
      '',
      null,
      undefined,
      12,
      { $token: 'c' },
    ]) {
      expect(parseColor(v)).toBeNull();
    }
  });
});

describe('color formatting', () => {
  it('splits channels and formats CSS and hex', () => {
    const c = { rgb: 0x102030, alpha: 0.5 };
    expect(rgbaChannels(c)).toEqual({ r: 16, g: 32, b: 48, a: 0.5 });
    expect(colorToCss(c)).toBe('rgba(16, 32, 48, 0.5)');
    expect(colorToHex8(c)).toBe('#10203080');
    expect(colorToHex8({ rgb: 0xffffff, alpha: 1 })).toBe('#FFFFFFFF');
  });

  it('round-trips through parseColor', () => {
    for (const hex of ['#00000000', '#FFFFFFFF', '#3D8BFF80', '#0B0F16FF']) {
      expect(colorToHex8(parseColor(hex)!)).toBe(hex);
    }
  });
});
