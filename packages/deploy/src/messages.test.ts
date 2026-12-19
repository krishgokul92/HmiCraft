import { describe, expect, it } from 'vitest';

import { writeMessages } from './messages';
import { TextTable } from './tables';
import { readTexts, TestReader } from './test-utils';
import { Writer } from './writer';

function pack(strings: Record<string, string>): {
  parts: Record<string, unknown>;
  problems: unknown;
} {
  const texts = new TextTable();
  const out = new Writer();
  const problems = writeMessages(out, [{ locale: 'en-US', strings }], texts);
  const names = readTexts(texts.build());
  const r = new TestReader(out.finish());
  const message = (): unknown[] =>
    Array.from({ length: r.v() }, () => {
      switch (r.u8()) {
        case 0:
          return names[r.v()];
        case 1:
          return { arg: names[r.v()], raw: names[r.v()] };
        case 2: {
          const head = { plural: names[r.v()], raw: names[r.v()], offset: r.f64() };
          const cases = Array.from({ length: r.v() }, () => {
            const which = r.u8();
            return [
              which === 6 ? r.f64() : ['zero', 'one', 'two', 'few', 'many', 'other'][which],
              message(),
            ];
          });
          return { ...head, cases };
        }
        default:
          return '#';
      }
    });
  expect(r.v()).toBe(1);
  expect(names[r.v()]).toBe('en-US');
  const parts: Record<string, unknown> = {};
  for (let n = r.v(); n > 0; n--) {
    const key = names[r.v()] as string;
    r.v();
    parts[key] = message();
  }
  expect(r.finished).toBe(true);
  return { parts, problems };
}

describe('messages', () => {
  it('splits texts into words and placeholders', () => {
    expect(pack({ a: 'Plain', b: '{n} km, {n}', c: '' }).parts).toEqual({
      a: ['Plain'],
      b: [{ arg: 'n', raw: '{n}' }, ' km, ', { arg: 'n', raw: '{n}' }],
      c: [],
    });
  });

  it('prepares plural blocks', () => {
    const raw = '{n, plural, offset:1 =0 {none} one {# track} other {# of {total}}}';
    expect(pack({ a: raw }).parts).toEqual({
      a: [
        {
          plural: 'n',
          raw,
          offset: 1,
          cases: [
            [0, ['none']],
            ['one', ['#', ' track']],
            ['other', ['#', ' of ', { arg: 'total', raw: '{total}' }]],
          ],
        },
      ],
    });
  });

  it('keeps the placeholders of a text whose plural block is wrong, and says what is wrong', () => {
    const { parts, problems } = pack({ a: '{x}: {n, plural, one {1}}' });
    expect(parts['a']).toEqual([{ arg: 'x', raw: '{x}' }, ': {n, plural, one {1}}']);
    expect(problems).toEqual([
      { locale: 'en-US', key: 'a', message: 'The plural block of "n" needs an "other" case' },
    ]);
  });

  it('refuses plural blocks nested deeper than the engine goes', () => {
    let text = 'x';
    for (let i = 0; i < 65; i++) text = `{n, plural, other {${text}}}`;
    expect(pack({ a: text }).problems).toMatchObject([{ message: expect.stringMatching(/deep/) }]);
  });
});
