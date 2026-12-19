/** The standard token set (02 § 2.10). */
import { describe, expect, it } from 'vitest';

import { isJsonObject } from './json';
import { STD_THEMES, stdTokens, stdTokensDocument } from './tokens';

const COLOR = /^#[0-9A-F]{8}$/;

describe('standard tokens', () => {
  const tokens = stdTokens();

  it('has the roles the components rely on', () => {
    for (const name of [
      'color.surface',
      'color.surfaceRaised',
      'color.onSurface',
      'color.onSurfaceMuted',
      'color.accent',
      'color.onAccent',
      'color.track',
      'color.danger',
      'color.warning',
      'color.success',
      'color.divider',
      'color.scrim',
      'radius.m',
      'space.m',
      'font.size.m',
      'font.default',
    ]) {
      expect(Object.keys(tokens)).toContain(name);
    }
    expect(tokens['font.default']).toMatchObject({ type: 'string', value: 'Inter' });
  });

  it('gives every color a day and a night value in canonical form', () => {
    for (const [name, def] of Object.entries(tokens)) {
      if (!isJsonObject(def) || def['type'] !== 'color') continue;
      const values = def['values'];
      expect(isJsonObject(values), name).toBe(true);
      if (!isJsonObject(values)) continue;
      expect(Object.keys(values).sort(), name).toEqual([...STD_THEMES].sort());
      for (const v of Object.values(values)) expect(v, name).toMatch(COLOR);
    }
  });

  it('keeps sizes theme-independent numbers', () => {
    for (const [name, def] of Object.entries(tokens)) {
      if (!/^(radius|space|font\.size|opacity)\./.test(name)) continue;
      expect(def, name).toMatchObject({ type: 'number' });
      expect(typeof (def as { value: unknown }).value, name).toBe('number');
    }
  });

  it('returns fresh copies', () => {
    const a = stdTokens();
    a['color.accent'] = null;
    expect(stdTokens()['color.accent']).not.toBeNull();
    expect(stdTokensDocument()).toMatchObject({ format: 'hmicraft.tokens', formatVersion: 1 });
  });
});
