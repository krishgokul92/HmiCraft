import { describe, expect, it } from 'vitest';

import {
  expressionPlaces,
  MAX_VALUE_DEPTH,
  TooDeepError,
  ValueWriter,
  type Json,
} from './documents';
import { ExpressionTable, TextTable } from './tables';
import { readTexts, TestReader } from './test-utils';
import { Writer } from './writer';

/** Writes a document and reads it back: expressions as `{expression: program}` or their error. */
function roundTrip(doc: { [k: string]: Json }): { value: unknown; sources: string[] } {
  const texts = new TextTable();
  const expressions = new ExpressionTable(texts);
  const out = new Writer();
  new ValueWriter(texts, expressions).document(out, doc);
  const names = readTexts(texts.build());
  const r = new TestReader(out.finish());
  const expression = (): unknown => {
    const n = r.v();
    if (n > 0) return n - 1;
    return { code: names[r.v()], message: names[r.v()], start: r.v(), end: r.v() };
  };
  const fields = (into: Record<string, unknown>): Record<string, unknown> => {
    for (let n = r.v(); n > 0; n--) {
      const key = names[r.v()] as string;
      into[key] = value();
    }
    return into;
  };
  const value = (): unknown => {
    const tag = r.u8();
    switch (tag) {
      case 0:
        return null;
      case 1:
      case 2:
        return tag === 2;
      case 3:
        return r.z();
      case 4:
        return r.f64();
      case 5:
        return names[r.v()];
      case 6:
        return Array.from({ length: r.v() }, value);
      case 7:
        return fields({});
      case 8:
        return { expression: expression() };
      case 9:
        return fields({ bind: expression() });
      case 10:
        return { token: names[r.v()] };
      case 11:
        return { key: names[r.v()], args: fields({}) };
      default:
        throw new Error(`tag ${tag}`);
    }
  };
  const result = value();
  expect(r.finished).toBe(true);
  return { value: result, sources: expressions.sources };
}

const screen = (root: Json, more: { [k: string]: Json } = {}): { [k: string]: Json } => ({
  format: 'hmicraft.screen',
  formatVersion: 1,
  editor: { zoom: 2 },
  id: 'scr_a',
  ...more,
  root,
});

describe('documents', () => {
  it('keeps every literal value as it is and leaves out what only the editor needs', () => {
    const literals: Json = [
      0,
      -0,
      1,
      -1,
      2147483647,
      2147483648,
      -2147483648,
      0.1,
      1e300,
      'ä😀\ud800',
      '',
      true,
      false,
      null,
      [],
      {},
      { b: 1, a: [2] },
    ];
    const { value } = roundTrip(screen({ type: 'group', literals }));
    expect(value).toEqual({ id: 'scr_a', root: { type: 'group', literals } });
    const back = (value as { root: { literals: Json[] } }).root.literals;
    expect(Object.is(back[1], -0)).toBe(true);
    expect(Object.keys(back[16] as object)).toEqual(['b', 'a']);
  });

  it('compiles expressions where the runtime evaluates them, equal ones once', () => {
    const { value, sources } = roundTrip(
      screen({
        type: 'text',
        props: {
          text: { $bind: 'data.speed', fallback: '-', smoothMs: 80 },
          color: { $token: 'color.text' },
          label: { $t: 'speed', args: { n: { $bind: 'data.speed' } } },
        },
        triggers: [
          {
            event: 'tap',
            when: 'self.pressed',
            do: [
              {
                action: 'if',
                when: '1 < 2',
                then: [],
                else: [{ action: 'log', message: { $bind: 'theme' } }],
              },
            ],
          },
        ],
      }),
    );
    expect(sources).toEqual(['data.speed', 'self.pressed', '1 < 2', 'theme']);
    expect(value).toMatchObject({
      root: {
        props: {
          text: { bind: 0, fallback: '-', smoothMs: 80 },
          color: { token: 'color.text' },
          label: { key: 'speed', args: { n: { bind: 0 } } },
        },
        triggers: [
          {
            when: { expression: 1 },
            do: [{ action: 'if', when: { expression: 2 }, else: [{ message: { bind: 3 } }] }],
          },
        ],
      },
    });
  });

  it('leaves `when` and `$bind` alone where they are data', () => {
    const { value, sources } = roundTrip(
      screen({
        type: 'rect',
        when: 'not an expression',
        triggers: [
          {
            event: 'tap',
            do: [
              { action: 'setData', path: 'x', value: { when: 'a +', list: [{ $bind: 'b +' }] } },
            ],
          },
        ],
      }),
    );
    expect(sources).toEqual([]);
    expect(value).toMatchObject({
      root: {
        when: 'not an expression',
        triggers: [{ do: [{ value: { when: 'a +', list: [{ $bind: 'b +' }] } }] }],
      },
    });
  });

  it('keeps the error of an expression that does not compile', () => {
    const { value } = roundTrip(screen({ type: 'rect', props: { x: { $bind: '1 +' } } }));
    expect(value).toMatchObject({ root: { props: { x: { bind: { code: 'expr.syntax' } } } } });
  });

  it('finds expressions in states, animations, layers, repeaters and parameters', () => {
    const places = expressionPlaces({
      root: { type: 'repeater', itemKey: 'item.id', itemParams: { a: { $bind: 'item.a' } } },
      params: { p: { type: 'number', default: { $bind: '1' } } },
      stateGroups: [
        {
          states: [{ overrides: [{ target: 'n', prop: 'x', value: { $bind: '2' } }] }],
          auto: [{ when: 'data.on' }],
        },
      ],
      animations: [{ tracks: [{ keys: [{ t: 0, v: { $bind: '3' } }] }] }],
      animationLayers: [{ weight: { $bind: '4' } }],
    });
    expect([...places.bindings].map((b) => (b as { $bind: string }).$bind).sort()).toEqual([
      '1',
      '2',
      '3',
      '4',
      'item.a',
    ]);
    expect([...places.sources.values()]).toEqual([['itemKey'], ['when']]);
  });

  it('refuses values that are nested too deep', () => {
    let deep: Json = 1;
    for (let i = 0; i < MAX_VALUE_DEPTH + 1; i++) deep = [deep];
    expect(() => roundTrip({ deep })).toThrow(TooDeepError);
  });
});
