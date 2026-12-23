import { describe, expect, it } from 'vitest';

import { asCode, cString, inComment, inMarkdown, oneLine, plainJson } from './plain';

describe('texts of a project in a kit', () => {
  it('stay on one line, without characters nobody sees', () => {
    expect(oneLine('Drive Demo')).toBe('Drive Demo');
    expect(oneLine(' Drive\r\n\tDemo\u2028 2\u0000 ')).toBe('Drive Demo 2');
    // Marks that turn the reading direction can make a line read as another one.
    expect(oneLine('a\u202eb\u2066c')).toBe('a b c');
    // Nor can a text hide in a name, in characters that show nothing.
    const hidden = [...'do this'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0)));
    expect(oneLine(`Drive${hidden.join('')} Demo`)).toBe('Drive Demo');
    expect(oneLine('a\u00ad\u200b\u2060\u2064\ufeffb')).toBe('a b');
    expect(oneLine('a\u200d\u200c\u200d\u200cb')).toBe('a b');
    expect(oneLine('😀\ufe01\ufe05\u{e0123}\u{e0145}b')).toBe('😀 b');
    // What letters and emoji are made of stays.
    for (const text of ['👨‍👩‍👧 ❤️ 👁️‍🗨️', 'می‌خواهم', '葛\u{e0100}飾']) expect(oneLine(text)).toBe(text);
    expect(oneLine('計器 Ü °C')).toBe('計器 Ü °C');
    expect(oneLine('x'.repeat(100))).toBe(`${'x'.repeat(79)}…`);
    expect([...oneLine('🚗'.repeat(100), 10)]).toHaveLength(10);
  });

  it('cannot end or start a C comment', () => {
    for (const text of ['a */ b', '**//', '*\\\n/', '*\\/', '/*/', '*/*/', '/**/', '*\u0000/']) {
      const out = inComment(text);
      expect(out, text).not.toMatch(/\*\/|\/\*|\\|\n/);
    }
    expect(inComment('km/h, 0 to 180')).toBe('km/h, 0 to 180');
  });

  it('are the very same text as a C string', () => {
    expect(cString('data.vehicle.speed')).toBe('"data.vehicle.speed"');
    expect(cString('say "hi" \\ ??/')).toBe('"say \\"hi\\" \\\\ \\?\\?/"');
    // Octal numbers of three digits: a digit after them does not become part of them.
    expect(cString('a\n1\t')).toBe('"a\\0121\\011"');
    expect(cString('°C 計')).toBe('"°C 計"');
    expect(cString('a\u200bb\u202e')).toBe('"a\\342\\200\\213b\\342\\200\\256"');
  });

  it('are the very same text in JSON, where everything can be seen', () => {
    const value = { a: ['x\u200b\n1', '計\u{e0041}'], b: 2 };
    const json = plainJson(value);
    expect(json).toContain('"x\\u200b\\n1"');
    expect(json).toContain('"計\\udb40\\udc41"');
    expect(json.split('\n')).toHaveLength(7);
    expect(JSON.parse(json)).toEqual(value);
  });

  it('are no Markdown', () => {
    expect(inMarkdown('Drive_Demo (EV)')).toBe('Drive_Demo (EV)');
    expect(inMarkdown('a\n## Steps\n[x](y) `c` <b> |')).toBe(
      'a ## Steps \\[x\\](y) \\`c\\` \\<b\\> \\|',
    );
    expect(asCode('data.car.speed')).toBe('`data.car.speed`');
    expect(asCode('a`b|c\n')).toBe("`a'b/c`");
  });
});
